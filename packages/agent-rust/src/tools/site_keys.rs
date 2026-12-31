//! A site's own headers (`egress.siteHeaders`): access a host has set up for one site, sent by
//! the library and never seen by the model. The port of the cores' `site-keys.ts`: what a
//! configuration may say, what a write may look like, and the masking of an answer that repeats
//! a value. `safe_fetch` decides which request gets the headers; `approval` asks about writes.
//! A security boundary: every rule here has a test in `site_tests.rs`.

use base64::Engine;
use base64::engine::DecodePaddingMode;
use base64::engine::general_purpose::{
    GeneralPurpose, GeneralPurposeConfig, STANDARD, STANDARD_NO_PAD,
};
use futures::FutureExt;
use futures::future::BoxFuture;
use indexmap::IndexMap;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::panic::AssertUnwindSafe;
use std::sync::{Arc, LazyLock};
use tokio_util::sync::CancellationToken;

/// Header names and values, in the order they are sent.
pub(crate) type SiteHeaderList = Vec<(String, String)>;

/// A function that gives a site's headers when a request needs them. What it fails with is never
/// shown: it may hold the key.
pub type SiteHeadersFn = Arc<
    dyn Fn() -> BoxFuture<'static, std::result::Result<Vec<(String, String)>, String>>
        + Send
        + Sync,
>;

/// Where a site's headers come from (`SiteHeadersSource`). `Debug` shows no name and no value.
#[derive(Clone)]
pub enum SiteHeadersSource {
    /// The names and values themselves.
    Fixed(Vec<(String, String)>),
    /// Called for each request (and for a write's approval card, for the names), so a key can
    /// stay in the app's own vault.
    Read(SiteHeadersFn),
}

impl std::fmt::Debug for SiteHeadersSource {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            SiteHeadersSource::Fixed(list) => write!(f, "Fixed({} hidden)", list.len()),
            SiteHeadersSource::Read(_) => f.write_str("Read(<fn>)"),
        }
    }
}

/// One entry of `egress.site_headers` (`IEgressSiteHeaders`).
#[derive(Clone)]
pub struct EgressSiteHeaders {
    /// One exact public host name, e.g. `api.example.com`: https, port 443.
    pub host: String,
    /// What is sent with every request to it.
    pub headers: SiteHeadersSource,
    /// POST, PUT, PATCH and DELETE are permitted for this host (default false: it is only read).
    pub write: bool,
}

impl std::fmt::Debug for EgressSiteHeaders {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // Only what has the shape of a host: a key put in the wrong field is not printed.
        let host = if shown_host(&self.host) {
            self.host.as_str()
        } else {
            "<not a host>"
        };
        f.debug_struct("EgressSiteHeaders")
            .field("host", &host)
            .field("headers", &self.headers)
            .field("write", &self.write)
            .finish()
    }
}

/// What a write is, for the card that asks about it (`EgressSiteWrite`). Header NAMES only,
/// never a value.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EgressSiteWrite {
    pub method: String,
    /// The full address that would be requested (no fragment).
    pub url: String,
    pub host: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub body: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content_type: Option<String>,
    /// The headers that hold a key.
    pub headers: Vec<String>,
}

pub(crate) const SITE_WRITE_METHODS: [&str; 4] = ["POST", "PUT", "PATCH", "DELETE"];
/// The largest body of a write, in bytes of UTF-8.
pub(crate) const SITE_BODY_MAX_BYTES: usize = 100_000;
/// The kinds of body a write may name, and the `content-type` each is sent as.
pub(crate) const SITE_CONTENT_TYPES: [(&str, &str); 3] = [
    ("json", "application/json"),
    ("text", "text/plain; charset=utf-8"),
    ("form", "application/x-www-form-urlencoded"),
];
/// The shortest value that is masked in an answer. A shorter one ("1", "v3", "2024-01") is sent
/// but not looked for: it would shred the page, and it is no secret worth the name.
const SITE_SECRET_MIN_CHARS: usize = 8;
/// What stands where a value was.
pub(crate) const SITE_MASK: &str = "[hidden]";
// No server takes a longer value, and more headers are not one site's access.
const SITE_HEADER_MAX_CHARS: usize = 8192;
const SITE_HEADERS_MAX: usize = 20;
// Headers whose values are public by their meaning: they are sent, and not looked for in an
// answer - looked for, "application/json" or a version's date would shred it. With them: "If-*"
// and names ending in "-version". Any other name is taken to hold a key: when unsure, hide.
const PUBLIC_HEADERS: [&str; 6] = [
    "accept",
    "accept-language",
    "cache-control",
    "pragma",
    "prefer",
    "range",
];

fn holds_key(name: &str) -> bool {
    let low = name.to_ascii_lowercase();
    !(PUBLIC_HEADERS.contains(&low.as_str()) || low.starts_with("if-") || low.ends_with("-version"))
}

/// The names a write's card shows: of the headers that hold a key.
pub(crate) fn site_key_names(headers: &[(String, String)]) -> Vec<String> {
    headers
        .iter()
        .filter(|(name, _)| holds_key(name))
        .map(|(name, _)| name.clone())
        .collect()
}

// ── the configuration ────────────────────────────────────────────────────────

static HOST_LABEL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$").unwrap());
static INTERNAL_NAME: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\.(?:localhost|local|internal|intranet|lan|home|corp|home\.arpa)$").unwrap()
});
static HOST_SHAPE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[A-Za-z0-9*-]+(?:\.[A-Za-z0-9*-]+)+\.?$").unwrap());

// Echoed in an error only when it has the shape of a host name: a key put in the wrong field by
// mistake is not printed back.
fn shown_host(value: &str) -> bool {
    (1..=100).contains(&value.len()) && HOST_SHAPE.is_match(value)
}

fn site_host(value: &str, at: &str) -> std::result::Result<String, String> {
    let bad = |why: &str| {
        let shown = if shown_host(value) {
            format!(" \"{value}\"")
        } else {
            String::new()
        };
        Err(format!("{at}.host{shown} {why}"))
    };
    if value.is_empty() {
        return bad("is missing: one exact host name");
    }
    if value.bytes().any(|b| !(0x21..=0x7e).contains(&b)) {
        return bad(
            "has spaces or non-ASCII characters (write an international name as \"xn--...\")",
        );
    }
    if value.contains("://") {
        return bad("is a URL: give the host alone, e.g. \"api.example.com\"");
    }
    if value.contains('*') {
        return bad("is a pattern: one exact host only");
    }
    if value.contains('/') {
        return bad("has \"/\": neither a URL nor an address range is a host");
    }
    if value.contains('@') {
        return bad("has \"@\": no user name belongs in a host");
    }
    if value.contains(':') {
        return bad("has \":\": no port (a site is https, port 443) and no IP address");
    }
    let lower = value.to_ascii_lowercase();
    let host = lower.strip_suffix('.').unwrap_or(&lower);
    let labels: Vec<&str> = host.split('.').collect();
    if host.len() > 253 || !labels.iter().all(|l| HOST_LABEL.is_match(l)) {
        return bad("is not a host name");
    }
    if labels.len() < 2 || INTERNAL_NAME.is_match(host) {
        return bad("is an internal name: a site is a public host");
    }
    // Every way of writing an IPv4 address ends in a number.
    if !labels[labels.len() - 1].starts_with(|c: char| c.is_ascii_lowercase()) {
        return bad("is an IP address or a number: a site is a named public host");
    }
    let read = url::Url::parse(&format!("https://{host}/")).ok();
    if read.as_ref().and_then(|u| u.host_str()) != Some(host) {
        return bad("is not a name a URL can carry");
    }
    Ok(host.to_string())
}

static HEADER_NAME: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,100}$").unwrap());
// Dropped by a browser, or changing what the request is: its identity, its framing, its method.
const REFUSED_HEADERS: [&str; 30] = [
    "accept-charset",
    "accept-encoding",
    "connection",
    "content-encoding",
    "content-length",
    "content-type",
    "cookie",
    "cookie2",
    "date",
    "dnt",
    "expect",
    "forwarded",
    "host",
    "http2-settings",
    "keep-alive",
    "origin",
    "permissions-policy",
    "referer",
    "set-cookie",
    "set-cookie2",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
    "user-agent",
    "via",
    "x-http-method",
    "x-http-method-override",
    "x-method-override",
    "x-real-ip",
];
const REFUSED_PREFIXES: [&str; 4] = ["access-control-", "proxy-", "sec-", "x-forwarded-"];
// A name is printed in an error only without digits: keys have them, header names rarely.
static SHOWN_NAME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[A-Za-z-]{1,40}$").unwrap());

/// The one place header names and values are judged. Fails without repeating a value.
pub(crate) fn check_site_headers(
    list: &[(String, String)],
    at: &str,
) -> std::result::Result<SiteHeaderList, String> {
    if list.is_empty() || list.len() > SITE_HEADERS_MAX {
        return Err(format!(
            "{at}.headers needs 1 to {SITE_HEADERS_MAX} headers"
        ));
    }
    let mut seen = HashSet::new();
    let mut out = Vec::with_capacity(list.len());
    for (i, (name, raw)) in list.iter().enumerate() {
        let which = if SHOWN_NAME.is_match(name) {
            format!("\"{name}\"")
        } else {
            format!("number {}", i + 1)
        };
        if !HEADER_NAME.is_match(name) {
            return Err(format!(
                "{at}.headers: header {which} has a name that is not a header name"
            ));
        }
        let low = name.to_ascii_lowercase();
        let prefix = REFUSED_PREFIXES.iter().find(|p| low.starts_with(**p));
        if prefix.is_some() || REFUSED_HEADERS.contains(&low.as_str()) {
            let shown = prefix.map_or_else(|| low.clone(), |p| format!("{p}*"));
            return Err(format!(
                "{at}.headers: a \"{shown}\" header cannot be set (a browser drops it, or it changes what the request is)"
            ));
        }
        if !seen.insert(low) {
            return Err(format!("{at}.headers: header {which} is given twice"));
        }
        // Printable ASCII, space and tab: no CR, LF, NUL or other control character.
        if !raw
            .bytes()
            .all(|b| b == b'\t' || (0x20..=0x7e).contains(&b))
        {
            return Err(format!(
                "{at}.headers: the value of header {which} must be a string of printable ASCII, with no line break or other control character"
            ));
        }
        let value = raw.trim_matches([' ', '\t']);
        if value.is_empty() || value.len() > SITE_HEADER_MAX_CHARS {
            return Err(format!(
                "{at}.headers: the value of header {which} is empty or longer than {SITE_HEADER_MAX_CHARS} characters"
            ));
        }
        out.push((name.clone(), value.to_string()));
    }
    Ok(out)
}

/// One configured site. The values are reachable only through [`SiteKeys::read`].
#[derive(Clone)]
pub(crate) struct SiteKeys {
    pub(crate) host: String,
    pub(crate) write: bool,
    source: SiteHeadersSource,
}

/// Why a site's headers were not read.
pub(crate) enum SiteRead {
    /// The caller's stop.
    Aborted,
    /// Nothing of what the function failed with is in it.
    Unreadable(String),
}

impl SiteKeys {
    /// The headers to send now, checked and trimmed.
    pub(crate) async fn read(
        &self,
        cancel: Option<&CancellationToken>,
    ) -> std::result::Result<SiteHeaderList, SiteRead> {
        let read = match &self.source {
            SiteHeadersSource::Fixed(list) => return Ok(list.clone()),
            SiteHeadersSource::Read(read) => read.clone(),
        };
        let unreadable = || {
            SiteRead::Unreadable(format!(
                "the access headers set up for {} could not be read. Do not retry; tell the user.",
                self.host
            ))
        };
        let cancel = cancel.cloned().unwrap_or_default();
        // A panic of the function is its failure too, and its message is not passed on.
        let made = AssertUnwindSafe(async move { read().await }).catch_unwind();
        let made = tokio::select! {
            biased;
            _ = cancel.cancelled() => return Err(SiteRead::Aborted),
            made = made => made,
        };
        match made {
            Ok(Ok(list)) => {
                check_site_headers(&list, "egress.siteHeaders").map_err(|_| unreadable())
            }
            _ => Err(unreadable()),
        }
    }
}

/// Check `egress.siteHeaders` when the policy is resolved: whatever cannot work is refused here,
/// never dropped. A fixed value is checked now; a function's on every call.
pub(crate) fn resolve_site_keys(
    list: &[EgressSiteHeaders],
) -> std::result::Result<Vec<SiteKeys>, String> {
    let mut seen = HashSet::new();
    let mut out = Vec::with_capacity(list.len());
    for (i, entry) in list.iter().enumerate() {
        let at = format!("egress.siteHeaders[{i}]");
        let host = site_host(&entry.host, &at)?;
        if !seen.insert(host.clone()) {
            return Err(format!("{at}.host \"{host}\" is configured twice"));
        }
        let source = match &entry.headers {
            SiteHeadersSource::Fixed(list) => {
                SiteHeadersSource::Fixed(check_site_headers(list, &at)?)
            }
            read => read.clone(),
        };
        out.push(SiteKeys {
            host,
            write: entry.write,
            source,
        });
    }
    Ok(out)
}

// ── writes ───────────────────────────────────────────────────────────────────

/// The method a call's input asks for, `GET` without one; `None` for anything else.
pub(crate) fn site_method_of(input: &Value) -> Option<String> {
    let given = match input.get("method") {
        None | Some(Value::Null) => return Some("GET".into()),
        Some(v) => v.as_str()?.to_uppercase(),
    };
    (given == "GET" || SITE_WRITE_METHODS.contains(&given.as_str())).then_some(given)
}

/// What a call's input asks to send.
#[derive(Debug)]
pub(crate) struct SiteRequestPlan {
    pub(crate) method: String,
    pub(crate) body: Option<String>,
    pub(crate) content_type: Option<&'static str>,
}

/// Judged here for the consent gate and for the request.
pub(crate) fn plan_site_request(input: &Value) -> std::result::Result<SiteRequestPlan, String> {
    let method = site_method_of(input)
        .ok_or_else(|| "method must be GET, POST, PUT, PATCH or DELETE".to_string())?;
    let bare = |method: String| SiteRequestPlan {
        method,
        body: None,
        content_type: None,
    };
    let body = match input.get("body") {
        None | Some(Value::Null) => return Ok(bare(method)),
        // Some models fill every field: an empty string is no body for a GET.
        Some(Value::String(s)) if method == "GET" && s.is_empty() => return Ok(bare(method)),
        Some(body) => body,
    };
    if method == "GET" {
        return Err("a GET has no body".into());
    }
    let Some(body) = body.as_str() else {
        return Err("body must be a string".into());
    };
    if body.len() > SITE_BODY_MAX_BYTES {
        return Err(format!("body is larger than {SITE_BODY_MAX_BYTES} bytes"));
    }
    let kind = match input.get("contentType") {
        None | Some(Value::Null) => Some("json"),
        Some(v) => v.as_str(),
    };
    let content_type = SITE_CONTENT_TYPES
        .iter()
        .find(|(name, _)| Some(*name) == kind)
        .map(|(_, sent)| *sent)
        .ok_or_else(|| "contentType must be \"json\", \"text\" or \"form\"".to_string())?;
    Ok(SiteRequestPlan {
        method,
        body: Some(body.to_string()),
        content_type: Some(content_type),
    })
}

/// Whether a call asks a tool that only reads for more than that: a method other than GET, or a
/// body. An empty field is none (some models fill every field).
pub(crate) fn asks_to_write(input: &Value) -> bool {
    let absent = |v: Option<&Value>| match v {
        None | Some(Value::Null) => true,
        Some(Value::String(s)) => s.is_empty(),
        Some(_) => false,
    };
    let method = input.get("method");
    let get = method
        .and_then(Value::as_str)
        .is_some_and(|m| m.eq_ignore_ascii_case("GET"));
    !absent(input.get("body")) || !(absent(method) || get)
}

/// The refusal of such a call.
pub(crate) const SITE_READ_ONLY: &str =
    "egress denied: this tool only reads here (a GET with no body) - nothing was sent or changed";

/// What "Always" for a write is remembered under: this host's writes, and nothing else.
pub(crate) fn site_write_grant(host: &str) -> String {
    format!("web_fetch\u{0}write\u{0}{host}")
}

/// Added to the error of a write whose outcome cannot be known.
pub(crate) const SITE_WRITE_UNKNOWN: &str =
    ". The request may have taken effect: check before sending it again.";

/// What the tool's description says of the sites (run-stable: the configuration alone).
pub(crate) fn site_description(sites: &[(&str, bool)]) -> String {
    let hosts = |write: bool| {
        sites
            .iter()
            .filter(|(_, w)| *w == write)
            .map(|(h, _)| *h)
            .collect::<Vec<_>>()
            .join(", ")
    };
    let (written, read) = (hosts(true), hosts(false));
    let mut out = String::from(
        "Access is set up (over https) for these sites, and it is added to each request to them for you: never ask for a key, and never put one in an address or a body. ",
    );
    if !written.is_empty() {
        out.push_str(&format!(
            "You can read and write (method POST, PUT, PATCH or DELETE, with body and contentType): {written}. "
        ));
    }
    if !read.is_empty() {
        out.push_str(&format!("Reading only (GET): {read}. "));
    }
    out.push_str("A request to one of them that is redirected is not followed. ");
    out
}

// ── masking ──────────────────────────────────────────────────────────────────

/// A byte string to look for, and how much of its start is enough to hide at the very end.
#[derive(Clone)]
pub(crate) struct SiteSecret {
    pub(crate) bytes: Vec<u8>,
    partial: usize,
}

const PARTIAL_MIN: usize = 4;
// The words before a credential in a header value. For `Authorization` any first word is one.
static SCHEME: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(?:bearer|basic|token|key|apikey|api-key|bot|ssws|splunk|geniekey)[ \t]+")
        .unwrap()
});
static AUTH_SCHEME: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[A-Za-z][A-Za-z0-9._-]*[ \t]+").unwrap());

// `atob`: padding optional, white space passed over.
const LOOSE: GeneralPurpose = GeneralPurpose::new(
    &base64::alphabet::STANDARD,
    GeneralPurposeConfig::new()
        .with_decode_padding_mode(DecodePaddingMode::Indifferent)
        .with_decode_allow_trailing_bits(true),
);

fn percent_encoded(bytes: &[u8], upper: bool) -> Vec<u8> {
    // As `encodeURIComponent` over one character per byte.
    let mut out = Vec::with_capacity(bytes.len());
    let mut utf8 = [0u8; 4];
    for &b in bytes {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b);
            continue;
        }
        for byte in (b as char).encode_utf8(&mut utf8).bytes() {
            let hex = if upper {
                format!("%{byte:02X}")
            } else {
                format!("%{byte:02x}")
            };
            out.extend_from_slice(hex.as_bytes());
        }
    }
    out
}

fn replaced(bytes: &[u8], from: &[u8], to: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i..].starts_with(from) {
            out.extend_from_slice(to);
            i += from.len();
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    out
}

// The encodings written most often, looked for as they are: reading through them alone misses one
// whose first characters an earlier "%" or "\" takes.
fn written(bytes: &[u8]) -> [Vec<u8>; 5] {
    let url = percent_encoded(bytes, true);
    let mut json = Vec::with_capacity(bytes.len());
    for &b in bytes {
        match b {
            b'"' => json.extend_from_slice(b"\\\""),
            b'\\' => json.extend_from_slice(b"\\\\"),
            8 => json.extend_from_slice(b"\\b"),
            9 => json.extend_from_slice(b"\\t"),
            10 => json.extend_from_slice(b"\\n"),
            12 => json.extend_from_slice(b"\\f"),
            13 => json.extend_from_slice(b"\\r"),
            0..32 => json.extend_from_slice(format!("\\u{b:04x}").as_bytes()),
            _ => json.push(b),
        }
    }
    [
        url.clone(),
        percent_encoded(bytes, false),
        replaced(&url, b"%20", b"+"),
        json.clone(),
        replaced(&json, b"/", b"\\/"),
    ]
}

/// Every form of the keys' values that is looked for: the value, the value without its
/// "Bearer "/"Basic "/"Token " (or other) word, a Basic credential decoded, and the base64 of
/// each - also as a part of a longer encoded string, at each of the three alignments - and the
/// usual URL-encoded and JSON-escaped forms; unusual ones are found by reading the answer through
/// those codings.
pub(crate) fn site_secrets(headers: &[(String, String)]) -> Vec<SiteSecret> {
    let mut found: IndexMap<Vec<u8>, usize> = IndexMap::new();
    let mut add = |bytes: Vec<u8>, partial: usize| {
        if bytes.len() < SITE_SECRET_MIN_CHARS {
            return;
        }
        let kept = found.entry(bytes).or_insert(partial);
        *kept = partial.min(*kept);
    };
    let mut with_base64 = |bytes: &[u8], partial: usize| {
        if bytes.len() < SITE_SECRET_MIN_CHARS {
            return;
        }
        add(bytes.to_vec(), partial);
        for form in written(bytes) {
            add(form, partial);
        }
        let mut forms = vec![STANDARD_NO_PAD.encode(bytes).into_bytes()];
        // Inside a longer string the value starts 0, 1 or 2 bytes into a group of three: the
        // characters that depend on the value alone.
        for skip in 0..3usize {
            let mut shifted = vec![0u8; skip];
            shifted.extend_from_slice(bytes);
            let all = STANDARD.encode(&shifted).into_bytes();
            let from = (skip * 4).div_ceil(3);
            let to = (skip + bytes.len()) * 4 / 3;
            forms.push(all[from..to].to_vec());
        }
        for form in forms {
            let safe = replaced(&replaced(&form, b"+", b"-"), b"/", b"_");
            add(form, PARTIAL_MIN);
            add(safe, PARTIAL_MIN);
        }
    };
    for (name, value) in headers.iter().filter(|(name, _)| holds_key(name)) {
        let scheme = if name.eq_ignore_ascii_case("authorization") {
            &AUTH_SCHEME
        } else {
            &SCHEME
        };
        let word = scheme.find(value).map(|m| m.as_str());
        with_base64(
            value.as_bytes(),
            word.map_or(PARTIAL_MIN, |w| w.len() + PARTIAL_MIN),
        );
        let Some(word) = word else { continue };
        let rest = value[word.len()..].trim_matches([' ', '\t']);
        with_base64(rest.as_bytes(), PARTIAL_MIN);
        if !word.to_ascii_lowercase().starts_with("basic") {
            continue;
        }
        let packed: String = rest.chars().filter(|c| !c.is_ascii_whitespace()).collect();
        if let Ok(pair) = LOOSE.decode(packed) {
            with_base64(&pair, PARTIAL_MIN);
            if let Some(colon) = pair.iter().position(|b| *b == b':') {
                with_base64(&pair[..colon], PARTIAL_MIN);
                with_base64(&pair[colon + 1..], PARTIAL_MIN);
            }
        }
    }
    found
        .into_iter()
        .map(|(bytes, partial)| SiteSecret { bytes, partial })
        .collect()
}

// The longest run of bytes one symbol may be read from, "&#x0000061;" and the like.
const SYMBOL_BYTES: usize = 12;

// Aho-Corasick over the secrets.
struct Automaton {
    next: Vec<HashMap<u8, usize>>,
    fail: Vec<usize>,
    /// The longest secret that ends in this state.
    whole: Vec<usize>,
    /// The longest beginning of one worth hiding at the very end.
    begun: Vec<usize>,
    longest: usize,
    spaced: bool,
}

impl Automaton {
    fn step(&self, from: usize, c: u8) -> usize {
        let mut state = from;
        loop {
            if let Some(to) = self.next[state].get(&c) {
                return *to;
            }
            if state == 0 {
                return 0;
            }
            state = self.fail[state];
        }
    }
}

// Where the readings put what they find: first byte of the answer -> last byte to hide.
#[derive(Default)]
struct Covers {
    ranges: BTreeMap<usize, usize>,
    hit: bool,
}

impl Covers {
    fn cover(&mut self, start: usize, end: usize) {
        self.hit = true;
        let last = self.ranges.entry(start).or_insert(end);
        *last = end.max(*last);
    }
}

// One reading's place in the automaton, and where in the answer its symbols began.
struct Matcher {
    state: usize,
    count: usize,
    starts: Vec<usize>,
}

impl Matcher {
    // A symbol read from the answer, with the bytes of the answer it was read from.
    fn symbol(&mut self, a: &Automaton, covers: &mut Covers, c: u8, start: usize, end: usize) {
        self.state = a.step(self.state, c);
        self.starts[self.count % a.longest] = start;
        let length = a.whole[self.state];
        if length > 0 {
            covers.cover(self.starts[(self.count + 1 - length) % a.longest], end);
        }
        self.count += 1;
    }
}

// One way of reading the answer, byte by byte.
enum Coding {
    Plain,
    Percent,
    Json,
    Entity,
    /// Bytes left out: the zeros of UTF-16, the backslashes of a string escaped more than once.
    Skipping(u8),
}

// An escape left unfinished at the very end is not read at all: what was begun before it is then
// hidden to the end.
struct Reading {
    coding: Coding,
    held: Vec<u8>,
    from: usize,
    run: usize,
    m: Matcher,
}

fn named_entity(name: &[u8]) -> Option<u64> {
    Some(match name {
        b"amp" => 38,
        b"lt" => 60,
        b"gt" => 62,
        b"quot" => 34,
        b"apos" => 39,
        b"plus" => 43,
        b"sol" => 47,
        b"equals" => 61,
        b"lowbar" => 95,
        b"period" => 46,
        _ => return None,
    })
}

fn digits(text: &[u8], radix: u32) -> Option<u64> {
    if text.is_empty() {
        return None;
    }
    text.iter().try_fold(0u64, |n, b| {
        let d = (*b as char).to_digit(radix)?;
        Some(
            n.saturating_mul(u64::from(radix))
                .saturating_add(u64::from(d)),
        )
    })
}

impl Reading {
    fn new(coding: Coding, longest: usize) -> Self {
        Reading {
            coding,
            held: vec![],
            from: 0,
            run: 0,
            m: Matcher {
                state: 0,
                count: 0,
                starts: vec![0; longest],
            },
        }
    }

    fn code_point(&mut self, a: &Automaton, c: &mut Covers, code: u64, start: usize, end: usize) {
        if code < 0x80 {
            return self.m.symbol(a, c, code as u8, start, end);
        }
        let ch = u32::try_from(code)
            .ok()
            .and_then(char::from_u32)
            .unwrap_or('\u{FFFD}');
        let mut utf8 = [0u8; 4];
        for byte in ch.encode_utf8(&mut utf8).bytes() {
            self.m.symbol(a, c, byte, start, end);
        }
    }

    // What was held was no escape: read as it stands.
    fn flush(&mut self, a: &Automaton, c: &mut Covers) {
        for (i, byte) in std::mem::take(&mut self.held).into_iter().enumerate() {
            self.m.symbol(a, c, byte, self.from + i, self.from + i);
        }
    }

    fn push(&mut self, a: &Automaton, c: &mut Covers, byte: u8, at: usize) {
        match self.coding {
            Coding::Plain => self.m.symbol(a, c, byte, at, at),
            Coding::Skipping(skipped) => {
                if byte != skipped {
                    self.run = 0;
                    self.m.symbol(a, c, byte, at, at);
                } else {
                    self.run += 1;
                    // Eight in a row are no coding of a key: what was begun is let go.
                    if self.run == 8 {
                        self.m.state = 0;
                    }
                }
            }
            Coding::Percent => {
                if self.held.is_empty() {
                    if byte == b'%' {
                        self.held.push(byte);
                        self.from = at;
                    } else {
                        let read = if a.spaced && byte == b'+' { b' ' } else { byte };
                        self.m.symbol(a, c, read, at, at);
                    }
                } else if !byte.is_ascii_hexdigit() {
                    self.flush(a, c);
                    self.push(a, c, byte, at);
                } else {
                    self.held.push(byte);
                    if self.held.len() == 3 {
                        let read = digits(&self.held[1..], 16).unwrap_or(0) as u8;
                        self.held.clear();
                        self.m.symbol(a, c, read, self.from, at);
                    }
                }
            }
            Coding::Json => {
                if self.held.is_empty() {
                    if byte == b'\\' {
                        self.held.push(byte);
                        self.from = at;
                    } else {
                        self.m.symbol(a, c, byte, at, at);
                    }
                } else if self.held.len() == 1 {
                    let escaped = match byte {
                        b'"' | b'/' | b'\\' => Some(byte),
                        b'b' => Some(8),
                        b'f' => Some(12),
                        b'n' => Some(10),
                        b'r' => Some(13),
                        b't' => Some(9),
                        _ => None,
                    };
                    if byte == b'u' {
                        self.held.push(byte);
                    } else if let Some(read) = escaped {
                        self.held.clear();
                        self.m.symbol(a, c, read, self.from, at);
                    } else {
                        self.flush(a, c);
                        self.push(a, c, byte, at);
                    }
                } else if !byte.is_ascii_hexdigit() {
                    self.flush(a, c);
                    self.push(a, c, byte, at);
                } else {
                    self.held.push(byte);
                    if self.held.len() == 6 {
                        let code = digits(&self.held[2..], 16).unwrap_or(0);
                        self.held.clear();
                        self.code_point(a, c, code, self.from, at);
                    }
                }
            }
            Coding::Entity => {
                if self.held.is_empty() {
                    if byte == b'&' {
                        self.held.push(byte);
                        self.from = at;
                    } else {
                        self.m.symbol(a, c, byte, at, at);
                    }
                    return;
                }
                if byte == b';' {
                    let name = &self.held[1..];
                    let code = match name {
                        [b'#', b'x' | b'X', hex @ ..] => digits(hex, 16),
                        [b'#', decimal @ ..] => digits(decimal, 10),
                        _ => named_entity(name),
                    };
                    if let Some(code) = code.filter(|code| *code < 0x11_0000) {
                        self.held.clear();
                        self.code_point(a, c, code, self.from, at);
                        return;
                    }
                }
                let in_name = byte == b'#' || byte.is_ascii_alphanumeric();
                if !in_name || self.held.len() >= SYMBOL_BYTES - 1 {
                    self.flush(a, c);
                    self.push(a, c, byte, at);
                } else {
                    self.held.push(byte);
                }
            }
        }
    }
}

/// Hide the secrets in an answer, as bytes or as text: the values as they are, and read through
/// percent-encoding, JSON escapes, HTML entities, UTF-16 zeros and repeated backslashes, also
/// when split across chunks. One automaton over all of them, so the time is linear in the size of
/// the answer whatever it holds.
#[derive(Clone)]
pub(crate) struct SiteMasker {
    automaton: Arc<Automaton>,
}

/// `None` when there is nothing to look for.
pub(crate) fn create_site_masker(secrets: &[SiteSecret]) -> Option<SiteMasker> {
    if secrets.is_empty() {
        return None;
    }
    let mut a = Automaton {
        next: vec![HashMap::new()],
        fail: vec![0],
        whole: vec![0],
        begun: vec![0],
        longest: secrets.iter().map(|s| s.bytes.len()).max().unwrap_or(1),
        spaced: secrets.iter().any(|s| s.bytes.contains(&b' ')),
    };
    for SiteSecret { bytes, partial } in secrets {
        let mut state = 0;
        for (i, c) in bytes.iter().enumerate() {
            state = match a.next[state].get(c) {
                Some(to) => *to,
                None => {
                    let to = a.next.len();
                    a.next.push(HashMap::new());
                    a.fail.push(0);
                    a.whole.push(0);
                    a.begun.push(0);
                    a.next[state].insert(*c, to);
                    to
                }
            };
            if i + 1 >= *partial && i + 1 < bytes.len() {
                a.begun[state] = i + 1;
            }
        }
        a.whole[state] = bytes.len();
    }
    let mut queue: Vec<usize> = a.next[0].values().copied().collect();
    let mut i = 0;
    while i < queue.len() {
        let state = queue[i];
        i += 1;
        let edges: Vec<(u8, usize)> = a.next[state].iter().map(|(c, to)| (*c, *to)).collect();
        for (c, to) in edges {
            a.fail[to] = a.step(a.fail[state], c);
            queue.push(to);
        }
        let fail = a.fail[state];
        if a.whole[state] == 0 {
            a.whole[state] = a.whole[fail];
        }
        if a.begun[state] == 0 {
            a.begun[state] = a.begun[fail];
        }
    }
    Some(SiteMasker {
        automaton: Arc::new(a),
    })
}

/// The masking of one body, chunk by chunk.
pub(crate) struct SiteMaskStream {
    automaton: Arc<Automaton>,
    readings: Vec<Reading>,
    covers: Covers,
    buffer: Vec<u8>,
    /// The position of `buffer[0]` in the answer.
    base: usize,
    /// The position of the next byte.
    at: usize,
    /// One past the last byte to hide.
    covered: usize,
    inside: bool,
}

impl SiteMaskStream {
    /// The bytes that are settled; the end of what was given is held until more arrives.
    pub(crate) fn push(&mut self, chunk: &[u8]) -> Vec<u8> {
        self.buffer.extend_from_slice(chunk);
        for &byte in chunk {
            for reading in &mut self.readings {
                reading.push(&self.automaton, &mut self.covers, byte, self.at);
            }
            self.at += 1;
        }
        // Nothing before this many bytes from the end can still become part of a match. Released
        // in large pieces: moving what is held costs as much as it is long.
        let hold = self.automaton.longest * SYMBOL_BYTES + SYMBOL_BYTES;
        if self.buffer.len() >= hold * 2 {
            self.release(self.at - hold)
        } else {
            vec![]
        }
    }

    /// The rest. A value begun at the very end is hidden too.
    pub(crate) fn end(&mut self) -> Vec<u8> {
        for reading in &self.readings {
            let length = self.automaton.begun[reading.m.state];
            if length > 0 {
                let start = reading.m.starts[(reading.m.count - length) % self.automaton.longest];
                self.covers.cover(start, self.at - 1);
            }
        }
        self.release(self.at)
    }

    // Everything before `limit` is settled.
    fn release(&mut self, limit: usize) -> Vec<u8> {
        let count = limit.saturating_sub(self.base);
        let mut out = Vec::with_capacity(count);
        for (i, byte) in self.buffer.drain(..count).enumerate() {
            let position = self.base + i;
            if let Some(end) = self.covers.ranges.remove(&position) {
                self.covered = self.covered.max(end + 1);
            }
            if position < self.covered {
                if !self.inside {
                    out.extend_from_slice(SITE_MASK.as_bytes());
                    self.inside = true;
                }
            } else {
                out.push(byte);
                self.inside = false;
            }
        }
        self.base += count;
        out
    }
}

impl SiteMasker {
    pub(crate) fn stream(&self) -> SiteMaskStream {
        let longest = self.automaton.longest;
        SiteMaskStream {
            automaton: self.automaton.clone(),
            readings: [
                Coding::Plain,
                Coding::Percent,
                Coding::Json,
                Coding::Entity,
                Coding::Skipping(0),
                Coding::Skipping(b'\\'),
            ]
            .into_iter()
            .map(|coding| Reading::new(coding, longest))
            .collect(),
            covers: Covers::default(),
            buffer: vec![],
            base: 0,
            at: 0,
            covered: 0,
            inside: false,
        }
    }

    pub(crate) fn text(&self, value: &str) -> String {
        let mut stream = self.stream();
        let mut out = stream.push(value.as_bytes());
        out.extend(stream.end());
        if !stream.covers.hit {
            return value.to_string();
        }
        String::from_utf8_lossy(&out).into_owned()
    }
}
