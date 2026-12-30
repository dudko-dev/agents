//! A fetch that is safe to hand to a model: the port of the Node core's `safe-fetch.ts`.
//!
//! What it defends against: a model (or text it was shown) steering a request at something the
//! operator never meant to expose - cloud metadata, localhost services, the internal network -
//! or at a host that is not on the operator's list. The checks are on the path of the request
//! itself, not a pre-flight that could be raced:
//!
//!  - DNS is resolved by OUR lookup, called by the connector inside the connect (reqwest's
//!    `dns_resolver`). The addresses that were judged are the addresses that are connected to, so
//!    a name that resolves to a public address for a check and to 127.0.0.1 for the connect (DNS
//!    rebinding) has nowhere to hide. A name with ANY unacceptable address is refused whole (fail
//!    closed). No proxy from the environment is used: a proxy would resolve the name itself.
//!  - Every redirect hop goes through the same checks again, and may not downgrade https.
//!  - Special-purpose ranges are refused by default: loopback, private, link-local (cloud
//!    metadata included), CGNAT, multicast, reserved, documentation; IPv4 hidden inside IPv6
//!    (mapped, NAT64, 6to4, compatible) is unwrapped and judged as the IPv4 it is.
//!  - Cloud metadata endpoints and never-routable ranges stay refused even when private networks
//!    are allowed.
//!  - Bounded: scheme, port, method, redirects, time (one limit over the headers AND the body),
//!    and the size of what is read AFTER decompression (a small gzip cannot unpack into the
//!    whole heap).
//!
//! Two options the operator switches on. `site_headers`: access set up for one exact host, sent
//! with a request to it over https, never after a redirect, and hidden in an answer that repeats
//! it (`site_keys`). `ask`: a public https site off the allow list may be put to a person; this
//! module says which addresses are a question (`site_to_ask`) - the asking is the tool's.
//!
//! What it does not do: it is not a sandbox for what the fetched TEXT says - that is still data
//! the model reads. A host that is allowed is trusted to be reached.

use crate::tools::site_consent::EgressSite;
use crate::tools::site_keys::{
    EgressSiteHeaders, SITE_WRITE_METHODS, SITE_WRITE_UNKNOWN, SiteKeys, SiteMaskStream,
    SiteMasker, SiteRead, SiteSecret, create_site_masker, resolve_site_keys, site_secrets,
};
use futures::future::BoxFuture;
use regex::Regex;
use std::collections::HashSet;
use std::io::Write;
use std::net::{IpAddr, Ipv6Addr, SocketAddr};
use std::str::FromStr;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;
use tokio::time::Instant;
use tokio_util::sync::CancellationToken;
use url::Url;

/// Why a request was refused or failed (`EgressErrorCode`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum EgressErrorCode {
    Disabled,
    BadUrl,
    BadProtocol,
    BadPort,
    BadMethod,
    CredentialsInUrl,
    DeniedHost,
    NotAllowedHost,
    DeniedAddress,
    Dns,
    BadRedirect,
    TooManyRedirects,
    TooLarge,
    Timeout,
    /// A call that cannot be made as asked (`method`, `body`, `contentType`).
    BadRequest,
    /// A site's headers could not be read, or `site_headers` cannot work as configured.
    SiteHeaders,
    /// A request with a site's headers failed on the way: nothing the transport said is kept.
    Network,
}

impl EgressErrorCode {
    /// The code as the Node core spells it (`denied-address`, …).
    pub fn as_str(self) -> &'static str {
        match self {
            EgressErrorCode::Disabled => "disabled",
            EgressErrorCode::BadUrl => "bad-url",
            EgressErrorCode::BadProtocol => "bad-protocol",
            EgressErrorCode::BadPort => "bad-port",
            EgressErrorCode::BadMethod => "bad-method",
            EgressErrorCode::CredentialsInUrl => "credentials-in-url",
            EgressErrorCode::DeniedHost => "denied-host",
            EgressErrorCode::NotAllowedHost => "not-allowed-host",
            EgressErrorCode::DeniedAddress => "denied-address",
            EgressErrorCode::Dns => "dns",
            EgressErrorCode::BadRedirect => "bad-redirect",
            EgressErrorCode::TooManyRedirects => "too-many-redirects",
            EgressErrorCode::TooLarge => "too-large",
            EgressErrorCode::Timeout => "timeout",
            EgressErrorCode::BadRequest => "bad-request",
            EgressErrorCode::SiteHeaders => "site-headers",
            EgressErrorCode::Network => "network",
        }
    }
}

/// Every refusal, with a message the model can read and act on (`EgressError`).
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("{message}")]
pub struct EgressError {
    pub code: EgressErrorCode,
    pub message: String,
}

impl EgressError {
    pub fn new(code: EgressErrorCode, message: impl Into<String>) -> Self {
        EgressError {
            code,
            message: message.into(),
        }
    }
}

/// What a safe fetch fails with: a refusal of the policy, the caller's stop, or the network.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum FetchError {
    #[error("{0}")]
    Egress(EgressError),
    /// The caller's cancel token fired.
    #[error("This operation was aborted")]
    Aborted,
    /// The connection, TLS or the body's encoding failed.
    #[error("{0}")]
    Transport(String),
}

impl FetchError {
    pub fn egress(&self) -> Option<&EgressError> {
        match self {
            FetchError::Egress(e) => Some(e),
            _ => None,
        }
    }

    /// The refusal's code, when it is one.
    pub fn code(&self) -> Option<EgressErrorCode> {
        self.egress().map(|e| e.code)
    }
}

impl From<EgressError> for FetchError {
    fn from(e: EgressError) -> Self {
        FetchError::Egress(e)
    }
}

impl From<FetchError> for crate::error::Error {
    fn from(e: FetchError) -> Self {
        match e {
            FetchError::Aborted => crate::error::Error::aborted(),
            other => crate::error::Error::Other(other.to_string()),
        }
    }
}

fn denied(code: EgressErrorCode, message: impl Into<String>) -> EgressError {
    EgressError::new(code, message)
}

/// One address a name resolved to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedAddress {
    pub address: String,
    /// 4 or 6.
    pub family: u8,
}

/// A resolver: the seam for tests and for a resolver of your own (DoH, split-horizon). An `Err`
/// is a failure to resolve.
pub type EgressLookup =
    Arc<dyn Fn(String) -> BoxFuture<'static, Result<Vec<ResolvedAddress>, String>> + Send + Sync>;

/// A scheme the policy may allow.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum EgressProtocol {
    Https,
    Http,
}

impl EgressProtocol {
    pub fn as_str(self) -> &'static str {
        match self {
            EgressProtocol::Https => "https",
            EgressProtocol::Http => "http",
        }
    }
}

/// What the model's requests may reach (`IEgressPolicy`). `Default` is the Node core's `{}`:
/// any public host over https on 443, GET and HEAD.
#[derive(Clone, Default)]
pub struct EgressPolicy {
    /// Hosts the agent may reach. Empty = any host that passes the other checks. Patterns:
    /// `example.com` (that host only), `*.example.com` (its subdomains, not the apex), an IP or a
    /// CIDR (`203.0.113.7`, `198.51.100.0/24`) for IP-literal URLs.
    pub allow: Vec<String>,
    /// Always refused; wins over `allow`. Same patterns. An IP / CIDR here is also checked
    /// against what a NAME resolves to.
    pub deny: Vec<String>,
    /// Let requests reach private, loopback and link-local addresses. Cloud metadata endpoints
    /// and never-routable ranges stay refused regardless.
    pub allow_private_network: bool,
    /// Default `[Https]`.
    pub protocols: Vec<EgressProtocol>,
    /// Default `[443]` (and 80 once http is allowed).
    pub ports: Vec<u16>,
    /// Default `["GET", "HEAD"]`.
    pub methods: Vec<String>,
    /// Default 3.
    pub max_redirects: Option<u32>,
    /// Cap on the (decompressed) body, in bytes. Default 2 000 000.
    pub max_response_bytes: Option<u64>,
    /// The whole request, headers and body. Default 15 000.
    pub timeout_ms: Option<u64>,
    /// Extra CA certificates to trust (PEM), for a server behind an internal CA. Certificate
    /// verification is never switched off.
    pub ca: Vec<String>,
    /// The resolver; default the system's (all addresses).
    pub lookup: Option<EgressLookup>,
    /// Access set up for a site: headers the library sends to one exact public host, over https
    /// on port 443, and the model never sees (`siteHeaders`). The host is allowed by it, and
    /// written to (POST, PUT, PATCH, DELETE) only with `write`.
    pub site_headers: Vec<EgressSiteHeaders>,
    /// Put a public https site off `allow` to the person instead of refusing it (`ask`): the
    /// question is `ToolApprovalRequest::site`. Only with a non-empty `allow`.
    pub ask: bool,
    /// Told the host of a site a person answered "Always" for (`onAllowHost`). It is allowed for
    /// the life of the agent's tool; keeping it longer is the app's.
    pub on_allow_host: Option<Arc<dyn Fn(&str) + Send + Sync>>,
}

impl std::fmt::Debug for EgressPolicy {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("EgressPolicy")
            .field("allow", &self.allow)
            .field("deny", &self.deny)
            .field("allow_private_network", &self.allow_private_network)
            .field("protocols", &self.protocols)
            .field("ports", &self.ports)
            .field("methods", &self.methods)
            .field("max_redirects", &self.max_redirects)
            .field("max_response_bytes", &self.max_response_bytes)
            .field("timeout_ms", &self.timeout_ms)
            .field("ca", &self.ca.len())
            .field("lookup", &self.lookup.is_some())
            .field("site_headers", &self.site_headers)
            .field("ask", &self.ask)
            .field("on_allow_host", &self.on_allow_host.is_some())
            .finish()
    }
}

/// The policy with its defaults filled in.
#[derive(Clone)]
pub struct ResolvedEgressPolicy {
    pub allow: Vec<String>,
    pub deny: Vec<String>,
    pub allow_private_network: bool,
    pub protocols: Vec<EgressProtocol>,
    pub ports: Vec<u16>,
    pub methods: Vec<String>,
    pub max_redirects: u32,
    pub max_response_bytes: u64,
    pub timeout_ms: u64,
    pub ca: Vec<String>,
    pub lookup: EgressLookup,
    /// `ask` with a non-empty `allow`.
    pub ask: bool,
    pub(crate) sites: Vec<SiteKeys>,
    /// Why the policy cannot work as configured: every request is refused with it.
    pub(crate) invalid: Option<String>,
}

impl std::fmt::Debug for ResolvedEgressPolicy {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ResolvedEgressPolicy")
            .field("allow", &self.allow)
            .field("deny", &self.deny)
            .field("allow_private_network", &self.allow_private_network)
            .field("protocols", &self.protocols)
            .field("ports", &self.ports)
            .field("methods", &self.methods)
            .field("max_redirects", &self.max_redirects)
            .field("max_response_bytes", &self.max_response_bytes)
            .field("timeout_ms", &self.timeout_ms)
            .field("ask", &self.ask)
            .field(
                "sites",
                &self.sites.iter().map(|s| &s.host).collect::<Vec<_>>(),
            )
            .finish_non_exhaustive()
    }
}

pub const DEFAULT_MAX_RESPONSE_BYTES: u64 = 2_000_000;

fn system_lookup() -> EgressLookup {
    Arc::new(|host: String| {
        Box::pin(async move {
            let found = tokio::net::lookup_host((host.as_str(), 0))
                .await
                .map_err(|e| format!("getaddrinfo failed for {host}: {e}"))?;
            Ok(found
                .map(|a| ResolvedAddress {
                    address: a.ip().to_string(),
                    family: if a.is_ipv6() { 6 } else { 4 },
                })
                .collect())
        })
    })
}

fn unique<T: Clone + Eq + std::hash::Hash>(items: &[T]) -> Vec<T> {
    let mut seen = HashSet::new();
    items
        .iter()
        .filter(|x| seen.insert((*x).clone()))
        .cloned()
        .collect()
}

/// Fill in the defaults (`resolveEgressPolicy`).
pub fn resolve_egress_policy(policy: &EgressPolicy) -> ResolvedEgressPolicy {
    let protocols = if policy.protocols.is_empty() {
        vec![EgressProtocol::Https]
    } else {
        unique(&policy.protocols)
    };
    let ports = if !policy.ports.is_empty() {
        unique(&policy.ports)
    } else if protocols.contains(&EgressProtocol::Http) {
        vec![443, 80]
    } else {
        vec![443]
    };
    let methods = if policy.methods.is_empty() {
        vec!["GET".to_string(), "HEAD".to_string()]
    } else {
        policy.methods.clone()
    };
    let allow: Vec<String> = policy
        .allow
        .iter()
        .map(|p| normalize_pattern(p))
        .filter(|p| !p.is_empty())
        .collect();
    let (sites, invalid) = match resolve_site_keys(&policy.site_headers) {
        Ok(sites) if !sites.is_empty()
            && !(protocols.contains(&EgressProtocol::Https) && ports.contains(&443)) =>
        {
            (
                vec![],
                Some("egress.siteHeaders needs https on port 443, which the `protocols` or `ports` of the policy leave out".to_string()),
            )
        }
        Ok(sites) => (sites, None),
        Err(why) => (vec![], Some(why)),
    };
    ResolvedEgressPolicy {
        ask: policy.ask && !allow.is_empty(),
        sites,
        invalid,
        allow,
        deny: policy
            .deny
            .iter()
            .map(|p| normalize_pattern(p))
            .filter(|p| !p.is_empty())
            .collect(),
        allow_private_network: policy.allow_private_network,
        protocols,
        ports,
        methods: methods.iter().map(|m| m.to_uppercase()).collect(),
        max_redirects: policy.max_redirects.unwrap_or(3),
        max_response_bytes: policy
            .max_response_bytes
            .unwrap_or(DEFAULT_MAX_RESPONSE_BYTES)
            .max(1),
        timeout_ms: policy.timeout_ms.unwrap_or(15_000).max(1),
        ca: policy.ca.clone(),
        lookup: policy.lookup.clone().unwrap_or_else(system_lookup),
    }
}

/// Fails when the policy cannot work as configured (`site_headers`): what the cores' resolving
/// throws.
pub(crate) fn check_egress_policy(policy: &EgressPolicy) -> Result<(), String> {
    resolve_egress_policy(policy).invalid.map_or(Ok(()), Err)
}

/// The site whose headers a request to `url` carries: https, port 443, that very host.
pub(crate) fn site_keys_of<'a>(
    url: &Url,
    policy: &'a ResolvedEgressPolicy,
) -> Option<&'a SiteKeys> {
    if url.scheme() != "https" || url.port().is_some() {
        return None;
    }
    let host = normalize_host(url.host_str()?);
    policy.sites.iter().find(|s| s.host == host)
}

// ── addresses ────────────────────────────────────────────────────────────────

fn parse_v4(s: &str) -> Option<Vec<u8>> {
    let parts: Vec<&str> = s.split('.').collect();
    if parts.len() != 4 {
        return None;
    }
    let mut out = Vec::with_capacity(4);
    for p in parts {
        // Canonical only: "010" may mean 8 to some parsers and 10 to others.
        let canonical = p == "0"
            || (!p.is_empty()
                && p.len() <= 3
                && p.bytes().all(|b| b.is_ascii_digit())
                && !p.starts_with('0'));
        if !canonical {
            return None;
        }
        let n: u16 = p.parse().ok()?;
        if n > 255 {
            return None;
        }
        out.push(n as u8);
    }
    Some(out)
}

fn parse_v6(s: &str) -> Option<Vec<u8>> {
    if s.contains('%') {
        return None;
    }
    // An IPv4 tail must be canonical, as an IPv4 address on its own.
    if let Some(last) = s.rsplit(':').next()
        && last.contains('.')
        && parse_v4(last).is_none()
    {
        return None;
    }
    Ipv6Addr::from_str(s).ok().map(|a| a.octets().to_vec())
}

/// An IP address as its family and bytes; `None` for anything that is not a canonical one.
pub fn parse_ip(s: &str) -> Option<(u8, Vec<u8>)> {
    if let Some(v4) = parse_v4(s) {
        return Some((4, v4));
    }
    parse_v6(s).map(|v6| (6, v6))
}

fn in_range(bytes: &[u8], base: &[u8], bits: u32) -> bool {
    let mut bits = bits as i64;
    let mut i = 0;
    while i < base.len() && bits > 0 {
        let mask: u8 = if bits >= 8 {
            0xff
        } else {
            ((0xffu32 << (8 - bits)) & 0xff) as u8
        };
        if bytes.get(i).copied().unwrap_or(0) & mask != base[i] & mask {
            return false;
        }
        i += 1;
        bits -= 8;
    }
    true
}

fn range(cidr: &str) -> (Vec<u8>, u32) {
    let (ip, bits) = cidr.split_once('/').unwrap_or((cidr, ""));
    let (_, bytes) = parse_ip(ip).expect("a range of the table");
    let whole = if bytes.len() == 4 { 32 } else { 128 };
    (bytes, bits.parse().unwrap_or(whole))
}

// Refused whatever the policy says: never a legitimate destination for a model's request.
const NEVER_V4: [&str; 10] = [
    "0.0.0.0/8",          // "this network"
    "100.100.100.200/32", // Alibaba Cloud metadata
    "169.254.169.254/32", // AWS / GCP / Azure / OpenStack metadata
    "192.0.0.0/24",       // IETF protocol assignments (192.0.0.192 is Oracle metadata)
    "192.0.2.0/24",       // documentation
    "192.88.99.0/24",     // 6to4 relay anycast
    "198.51.100.0/24",    // documentation
    "203.0.113.0/24",     // documentation
    "224.0.0.0/4",        // multicast
    "240.0.0.0/4",        // reserved + broadcast
];
// Refused unless private networks are allowed.
const PRIVATE_V4: [&str; 7] = [
    "10.0.0.0/8",
    "100.64.0.0/10",  // carrier-grade NAT
    "127.0.0.0/8",    // loopback
    "169.254.0.0/16", // link-local
    "172.16.0.0/12",
    "192.168.0.0/16",
    "198.18.0.0/15", // benchmarking
];
const NEVER_V6: [&str; 6] = [
    "::/128",            // unspecified
    "100::/64",          // discard-only
    "2001:db8::/32",     // documentation
    "fd00:ec2::254/128", // AWS IPv6 metadata
    "ff00::/8",          // multicast
    "64:ff9b:1::/48",    // local-use NAT64
];
const PRIVATE_V6: [&str; 4] = [
    "::1/128",   // loopback
    "fc00::/7",  // unique local
    "fe80::/10", // link-local
    "fec0::/10", // site-local (deprecated)
];

fn in_any(bytes: &[u8], table: &[&str]) -> bool {
    table.iter().any(|cidr| {
        let (base, bits) = range(cidr);
        in_range(bytes, &base, bits)
    })
}

/// How an address is judged.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AddressClass {
    Public,
    /// Reachable only when the operator allows private networks.
    Private,
    /// Never reachable.
    Never,
}

/// Judge one address. IPv4 hidden in IPv6 is judged as that IPv4 - a mapped 127.0.0.1 is still
/// loopback.
pub fn classify_address(address: &str) -> AddressClass {
    let Some((family, b)) = parse_ip(address) else {
        return AddressClass::Never;
    };
    if family == 4 {
        if in_any(&b, &NEVER_V4) {
            return AddressClass::Never;
        }
        return if in_any(&b, &PRIVATE_V4) {
            AddressClass::Private
        } else {
            AddressClass::Public
        };
    }
    let embedded = |offset: usize| {
        let v4: Vec<String> = b[offset..offset + 4].iter().map(u8::to_string).collect();
        classify_address(&v4.join("."))
    };
    // "::" is unspecified and "::1" loopback - not IPv4-compatible addresses.
    if b[..15].iter().all(|x| *x == 0) && b[15] <= 1 {
        return if b[15] == 1 {
            AddressClass::Private
        } else {
            AddressClass::Never
        };
    }
    // ::ffff:a.b.c.d (mapped) and ::a.b.c.d (compatible)
    let (mapped, _) = range("::ffff:0:0/96");
    let (compatible, _) = range("::/96");
    if in_range(&b, &mapped, 96) || in_range(&b, &compatible, 96) {
        return embedded(12);
    }
    // 64:ff9b::/96 (NAT64): the gateway reaches the embedded IPv4.
    let (nat64, _) = range("64:ff9b::/96");
    if in_range(&b, &nat64, 96) {
        return embedded(12);
    }
    // 2002::/16 (6to4): the IPv4 is bytes 2..5.
    if b[0] == 0x20 && b[1] == 0x02 {
        return embedded(2);
    }
    let (teredo, teredo_bits) = range("2001::/32");
    if in_range(&b, &teredo, teredo_bits) {
        return AddressClass::Never; // tunnels with an obfuscated IPv4 inside
    }
    if in_any(&b, &NEVER_V6) {
        return AddressClass::Never;
    }
    if in_any(&b, &PRIVATE_V6) {
        return AddressClass::Private;
    }
    // Only global unicast is a destination; anything else is unassigned or special.
    let (global, global_bits) = range("2000::/3");
    if in_range(&b, &global, global_bits) {
        AddressClass::Public
    } else {
        AddressClass::Never
    }
}

// ── patterns ─────────────────────────────────────────────────────────────────

/// A host as it is compared: trimmed, lower-case, without brackets or trailing dots.
pub fn normalize_host(host: &str) -> String {
    let h = host.trim().to_lowercase();
    let h = h.strip_prefix('[').unwrap_or(&h);
    let h = h.strip_suffix(']').unwrap_or(h);
    h.trim_end_matches('.').to_string()
}

fn normalize_pattern(p: &str) -> String {
    let s = p.trim().to_lowercase();
    match s.strip_prefix("*.") {
        Some(rest) => format!("*.{}", normalize_host(rest)),
        None => normalize_host(&s),
    }
}

fn strip_cidr_bits(p: &str) -> &str {
    if let Some((base, bits)) = p.rsplit_once('/')
        && !bits.is_empty()
        && bits.bytes().all(|b| b.is_ascii_digit())
    {
        return base;
    }
    p
}

fn is_address_pattern(p: &str) -> bool {
    p.contains('/') || parse_ip(strip_cidr_bits(p)).is_some()
}

// The prefix as the Node core reads it (`Number(bits)`): a prefix that is not a positive number
// leaves nothing to compare, so the range is everything of its family.
fn prefix_bits(bits: Option<&str>, whole: u32) -> u32 {
    match bits {
        None => whole,
        Some(b) => match b.trim().parse::<f64>() {
            Ok(n) if n > 0.0 => n.min(u32::MAX as f64) as u32,
            _ => 0,
        },
    }
}

fn address_matches(address: &str, pattern: &str) -> bool {
    let mut parts = pattern.split('/');
    let base = parts.next().unwrap_or("");
    let bits = parts.next();
    let (Some((family, bytes)), Some((range_family, range_bytes))) =
        (parse_ip(address), parse_ip(base))
    else {
        return false;
    };
    if family != range_family {
        return false;
    }
    let whole = if range_family == 4 { 32 } else { 128 };
    in_range(&bytes, &range_bytes, prefix_bits(bits, whole))
}

/// Does `host` (a name or an IP literal) match `pattern`?
pub fn host_matches(host: &str, pattern: &str) -> bool {
    let h = normalize_host(host);
    let p = normalize_pattern(pattern);
    if is_address_pattern(&p) {
        return parse_ip(&h).is_some() && address_matches(&h, &p);
    }
    if let Some(apex) = p.strip_prefix("*.") {
        return h.len() > apex.len() + 1 && h.ends_with(&format!(".{apex}"));
    }
    h == p
}

// ── checks ───────────────────────────────────────────────────────────────────

fn assert_address(
    address: &str,
    policy: &ResolvedEgressPolicy,
    host: &str,
) -> Result<(), EgressError> {
    let class = classify_address(address);
    if class == AddressClass::Never
        || (class == AddressClass::Private && !policy.allow_private_network)
    {
        return Err(denied(
            EgressErrorCode::DeniedAddress,
            format!(
                "egress denied: {host} is, or resolves to, a non-public address ({})",
                if class == AddressClass::Never {
                    "reserved or metadata range"
                } else {
                    "private network"
                }
            ),
        ));
    }
    for p in &policy.deny {
        if is_address_pattern(p) && address_matches(address, p) {
            return Err(denied(
                EgressErrorCode::DeniedAddress,
                format!("egress denied: {host} resolves to a denied address"),
            ));
        }
    }
    Ok(())
}

/// Everything decidable from the URL alone (`checkEgressUrl`). Resolved addresses are judged by
/// the lookup, at connect.
pub fn check_egress_url(
    url: &Url,
    policy: &ResolvedEgressPolicy,
    method: &str,
) -> Result<(), EgressError> {
    // A site set up with headers is allowed by that, and is written to only when it says so,
    // whatever `methods` holds.
    let site = site_keys_of(url, policy);
    let asked = method.to_uppercase();
    let permitted = match site {
        Some(site) if SITE_WRITE_METHODS.contains(&asked.as_str()) => site.write,
        _ => policy.methods.contains(&asked),
    };
    if !permitted {
        return Err(denied(
            EgressErrorCode::BadMethod,
            format!("egress denied: method {method} is not allowed"),
        ));
    }
    let protocol = match url.scheme() {
        "https" => EgressProtocol::Https,
        "http" => EgressProtocol::Http,
        other => {
            return Err(denied(
                EgressErrorCode::BadProtocol,
                format!("egress denied: only http(s) URLs, not {other}:"),
            ));
        }
    };
    if !policy.protocols.contains(&protocol) {
        let allowed: Vec<&str> = policy.protocols.iter().map(|p| p.as_str()).collect();
        return Err(denied(
            EgressErrorCode::BadProtocol,
            format!(
                "egress denied: {} is not allowed (allowed: {})",
                protocol.as_str(),
                allowed.join(", ")
            ),
        ));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(denied(
            EgressErrorCode::CredentialsInUrl,
            "egress denied: credentials inside a URL are not allowed",
        ));
    }
    let port = url.port_or_known_default().unwrap_or(match protocol {
        EgressProtocol::Https => 443,
        EgressProtocol::Http => 80,
    });
    if !policy.ports.contains(&port) {
        let allowed: Vec<String> = policy.ports.iter().map(u16::to_string).collect();
        return Err(denied(
            EgressErrorCode::BadPort,
            format!(
                "egress denied: port {port} is not allowed (allowed: {})",
                allowed.join(", ")
            ),
        ));
    }
    let host = normalize_host(url.host_str().unwrap_or(""));
    if host.is_empty() {
        return Err(denied(
            EgressErrorCode::BadUrl,
            "egress denied: the URL has no host",
        ));
    }
    for p in &policy.deny {
        if host_matches(&host, p) {
            return Err(denied(
                EgressErrorCode::DeniedHost,
                format!("egress denied: {host} is on the deny list"),
            ));
        }
    }
    if site.is_none()
        && !policy.allow.is_empty()
        && !policy.allow.iter().any(|p| host_matches(&host, p))
    {
        return Err(denied(
            EgressErrorCode::NotAllowedHost,
            format!("egress denied: {host} is not on the allow list"),
        ));
    }
    // An IP literal never reaches the lookup, so it is judged here.
    if parse_ip(&host).is_some() {
        assert_address(&host, policy, &host)?;
    } else if IpAddr::from_str(&host).is_ok() {
        return Err(denied(
            EgressErrorCode::BadUrl,
            format!("egress denied: {host} is not a canonical IP address"),
        ));
    }
    Ok(())
}

// A name of plain letters, digits, hyphens, underscores and dots, with at least one dot: what a
// person can read and judge.
static PLAIN_NAME: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[a-z0-9_-]+(\.[a-z0-9_-]+)+$").unwrap());
// Names of hosts inside a network, whatever they resolve to.
static INTERNAL_NAME: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\.(localhost|local|internal|intranet|lan|home|corp|home\.arpa)$").unwrap()
});
// The longest name DNS carries.
const NAME_MAX_CHARS: usize = 253;

/// The question `ask` puts for `input`, or `None` when there is none: a host that is allowed
/// already, or an address that is refused whatever a person says - not https, credentials in it,
/// a port or method the policy does not permit, a denied host, a private, loopback, link-local or
/// metadata address or an internal name (also where private networks are allowed). Nothing is
/// looked up before the yes: a name that turns out to resolve to a non-public address is refused
/// at the connection.
pub(crate) fn site_to_ask(input: &str, policy: &ResolvedEgressPolicy) -> Option<EgressSite> {
    if !policy.ask {
        return None;
    }
    let mut url = Url::parse(input).ok()?;
    let host = normalize_host(url.host_str().unwrap_or(""));
    if url.scheme() != "https" || policy.allow.iter().any(|p| host_matches(&host, p)) {
        return None;
    }
    // A site with access set up is never a question: the configuration has answered it.
    if policy.sites.iter().any(|s| s.host == host) {
        return None;
    }
    let strict = ResolvedEgressPolicy {
        allow: vec![],
        allow_private_network: false,
        ..policy.clone()
    };
    check_egress_url(&url, &strict, "GET").ok()?;
    if parse_ip(&host).is_none()
        && (host.len() > NAME_MAX_CHARS
            || !PLAIN_NAME.is_match(&host)
            || INTERNAL_NAME.is_match(&host))
    {
        return None;
    }
    url.set_fragment(None);
    Some(EgressSite {
        host,
        url: url.to_string(),
    })
}

/// With `ask`: a redirect that stopped at a host off the allow list - where it led, and how many
/// hops it took to get there.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct OffList {
    pub(crate) url: String,
    pub(crate) hops: u32,
}

/// A redirect may move between hosts (each hop is checked again) but never from https to http.
pub fn check_redirect(from: &Url, to: &Url) -> Result<(), EgressError> {
    if from.scheme() == "https" && to.scheme() == "http" {
        return Err(denied(
            EgressErrorCode::BadProtocol,
            "egress denied: a redirect may not downgrade https to http",
        ));
    }
    Ok(())
}

// The resolver the connector connects with. See the header: validation and connect use the same
// answer. A refusal is kept in `refusal` (the connector's error wraps it out of reach).
struct GuardedResolver {
    policy: Arc<ResolvedEgressPolicy>,
    refusal: Arc<Mutex<Option<EgressError>>>,
}

enum Judged {
    Refused(EgressError),
    Failed(String),
}

// The tests' way to a TLS server on loopback: a site is a public name on port 443, so what the
// lookup says is judged as ever, and then the connection of that name goes here instead.
#[cfg(test)]
pub(crate) static TEST_DIAL: LazyLock<Mutex<std::collections::HashMap<String, SocketAddr>>> =
    LazyLock::new(Mutex::default);

// The lookup and the judgement of every address it gave.
async fn judge_name(policy: &ResolvedEgressPolicy, host: &str) -> Result<Vec<SocketAddr>, Judged> {
    let found = (policy.lookup)(host.to_string())
        .await
        .map_err(Judged::Failed)?;
    if found.is_empty() {
        return Err(Judged::Refused(denied(
            EgressErrorCode::Dns,
            format!("egress failed: {host} did not resolve"),
        )));
    }
    // Fail closed: one bad address condemns the name.
    for a in &found {
        assert_address(&a.address, policy, host).map_err(Judged::Refused)?;
    }
    #[cfg(test)]
    if let Some(dial) = TEST_DIAL.lock().unwrap().get(host) {
        return Ok(vec![*dial]);
    }
    // Every address passed `parse_ip`, so each is an `IpAddr` too.
    Ok(found
        .iter()
        .filter_map(|a| IpAddr::from_str(&a.address).ok())
        .map(|ip| SocketAddr::new(ip, 0))
        .collect())
}

impl reqwest::dns::Resolve for GuardedResolver {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let (policy, refusal) = (self.policy.clone(), self.refusal.clone());
        let host = normalize_host(name.as_str());
        Box::pin(async move {
            match judge_name(&policy, &host).await {
                Ok(addrs) => {
                    let addrs: reqwest::dns::Addrs = Box::new(addrs.into_iter());
                    Ok(addrs)
                }
                Err(Judged::Refused(refused)) => {
                    *refusal.lock().unwrap() = Some(refused.clone());
                    Err(Box::new(refused) as Box<dyn std::error::Error + Send + Sync>)
                }
                Err(Judged::Failed(failed)) => Err(failed.into()),
            }
        })
    }
}

// ── the request ──────────────────────────────────────────────────────────────

const REDIRECT: [u16; 5] = [301, 302, 303, 307, 308];
const HOP_BY_HOP: [&str; 10] = [
    "connection",
    "content-length",
    "host",
    "keep-alive",
    "proxy-authorization",
    "proxy-connection",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
];
const CROSS_ORIGIN_STRIP: [&str; 3] = ["authorization", "cookie", "proxy-authorization"];

/// What `redirect` asks: follow (each hop judged), hand the 3xx back, or refuse it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum RedirectMode {
    #[default]
    Follow,
    Manual,
    Error,
}

/// A request's options (`RequestInit`).
#[derive(Debug, Clone, Default)]
pub struct FetchInit {
    /// Default GET.
    pub method: Option<String>,
    pub headers: Vec<(String, String)>,
    pub body: Option<Vec<u8>>,
    /// The caller's stop.
    pub cancel: Option<CancellationToken>,
    pub redirect: RedirectMode,
}

fn headers_of(init: &[(String, String)]) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = vec![];
    for (key, value) in init {
        let key = key.to_lowercase();
        if HOP_BY_HOP.contains(&key.as_str()) {
            continue;
        }
        match out.iter_mut().find(|(k, _)| *k == key) {
            Some(slot) => slot.1 = format!("{}, {value}", slot.1),
            None => out.push((key, value.clone())),
        }
    }
    out
}

// A sink that counts what the decoder writes and refuses past the cap: a bomb stops at the cap,
// not at the end of its output.
#[derive(Default)]
struct CapState {
    out: Vec<u8>,
    seen: u64,
    max: u64,
    over: bool,
}

#[derive(Clone)]
struct CappedSink(Arc<Mutex<CapState>>);

impl Write for CappedSink {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        let mut s = self.0.lock().unwrap();
        s.seen += buf.len() as u64;
        if s.seen > s.max {
            s.over = true;
            return Err(std::io::Error::other("the response is too large"));
        }
        s.out.extend_from_slice(buf);
        Ok(buf.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

enum Decoder {
    Identity,
    Gzip(flate2::write::GzDecoder<CappedSink>),
    Deflate(flate2::write::ZlibDecoder<CappedSink>),
    Brotli(Box<brotli_decompressor::DecompressorWriter<CappedSink>>),
}

impl Decoder {
    fn of(encoding: &str, sink: &CappedSink) -> Decoder {
        match encoding {
            "gzip" | "x-gzip" => Decoder::Gzip(flate2::write::GzDecoder::new(sink.clone())),
            "deflate" => Decoder::Deflate(flate2::write::ZlibDecoder::new(sink.clone())),
            "br" => Decoder::Brotli(Box::new(brotli_decompressor::DecompressorWriter::new(
                sink.clone(),
                16 * 1024,
            ))),
            _ => Decoder::Identity,
        }
    }

    fn write(&mut self, sink: &mut CappedSink, chunk: &[u8]) -> std::io::Result<()> {
        match self {
            Decoder::Identity => sink.write_all(chunk),
            Decoder::Gzip(d) => d.write_all(chunk),
            Decoder::Deflate(d) => d.write_all(chunk),
            Decoder::Brotli(d) => d.write_all(chunk),
        }
    }

    fn finish(&mut self) -> std::io::Result<()> {
        match self {
            Decoder::Identity => Ok(()),
            Decoder::Gzip(d) => d.try_finish(),
            Decoder::Deflate(d) => d.try_finish(),
            Decoder::Brotli(d) => d
                .close()
                .map_err(|e| std::io::Error::other(format!("brotli: {e:?}"))),
        }
    }
}

/// A response of the safe fetch. Its body is read under the same time limit as the headers,
/// decoded, and capped after decoding.
pub struct SafeResponse {
    status: u16,
    status_text: String,
    headers: Vec<(String, String)>,
    url: String,
    inner: Option<reqwest::Response>,
    decoder: Decoder,
    sink: CappedSink,
    finished: bool,
    max: u64,
    deadline: Instant,
    timeout_ms: u64,
    cancel: Option<CancellationToken>,
    /// Set on an answer to a request that carried a site's headers.
    masked: Option<Box<Masked>>,
}

// Whatever repeats a value of the site's keys is hidden before anyone reads it.
struct Masked {
    masker: Option<SiteMasker>,
    stream: Option<SiteMaskStream>,
    content_type: String,
    /// What ends the error of a write whose answer is lost.
    unsure: &'static str,
}

impl std::fmt::Debug for SafeResponse {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SafeResponse")
            .field("status", &self.status)
            .field("url", &self.url)
            .finish_non_exhaustive()
    }
}

impl SafeResponse {
    /// A response a host's own fetch made (`WebFetchOptions::fetch`), its body whole and
    /// already decoded. Header names are taken lower-case.
    pub fn from_parts(
        status: u16,
        url: impl Into<String>,
        headers: Vec<(String, String)>,
        body: Vec<u8>,
    ) -> Self {
        let seen = body.len() as u64;
        SafeResponse {
            status,
            status_text: String::new(),
            headers: headers
                .into_iter()
                .map(|(k, v)| (k.to_lowercase(), v))
                .collect(),
            url: url.into(),
            inner: None,
            decoder: Decoder::Identity,
            sink: CappedSink(Arc::new(Mutex::new(CapState {
                out: body,
                seen,
                max: u64::MAX,
                over: false,
            }))),
            finished: false,
            max: u64::MAX,
            deadline: Instant::now() + Duration::from_secs(24 * 3600),
            timeout_ms: 0,
            cancel: None,
            masked: None,
        }
    }

    pub fn status(&self) -> u16 {
        self.status
    }

    pub fn status_text(&self) -> &str {
        &self.status_text
    }

    /// 200-299.
    pub fn ok(&self) -> bool {
        (200..300).contains(&self.status)
    }

    /// The final URL (after redirects).
    pub fn url(&self) -> &str {
        &self.url
    }

    /// The headers, names lower-case; without `content-encoding` and `content-length` (the body
    /// is already decoded, and of another length).
    pub fn headers(&self) -> &[(String, String)] {
        &self.headers
    }

    /// One header's values, joined with `, ` (as `Headers.get`).
    pub fn header(&self, name: &str) -> Option<String> {
        let name = name.to_lowercase();
        let values: Vec<&str> = self
            .headers
            .iter()
            .filter(|(k, _)| *k == name)
            .map(|(_, v)| v.as_str())
            .collect();
        (!values.is_empty()).then(|| values.join(", "))
    }

    fn drain(&self) -> Vec<u8> {
        std::mem::take(&mut self.sink.0.lock().unwrap().out)
    }

    /// Of a masked answer, for `web_fetch` alone: the masker, for what it derives from the
    /// answer, and the type as the server said it - what the answer is does not depend on what
    /// was hidden in it.
    pub(crate) fn masked_answer(&self) -> Option<(Option<SiteMasker>, String)> {
        self.masked
            .as_ref()
            .map(|m| (m.masker.clone(), m.content_type.clone()))
    }

    // A body that breaks off says nothing the transport said.
    fn failure(&self, e: FetchError) -> FetchError {
        let Some(masked) = &self.masked else { return e };
        let unsure = masked.unsure;
        let (code, message) = match e {
            FetchError::Aborted => return FetchError::Aborted,
            FetchError::Egress(e) if e.code == EgressErrorCode::Timeout => {
                (e.code, format!("{}{unsure}", e.message))
            }
            FetchError::Egress(e) if e.code == EgressErrorCode::TooLarge => {
                (e.code, format!("{}{unsure}", e.message))
            }
            _ => (
                EgressErrorCode::Network,
                format!("egress failed: the answer broke off{unsure}"),
            ),
        };
        FetchError::Egress(denied(code, message))
    }

    fn decode_error(&self, e: std::io::Error) -> FetchError {
        if self.sink.0.lock().unwrap().over {
            FetchError::Egress(denied(
                EgressErrorCode::TooLarge,
                format!(
                    "egress failed: the response is larger than {} bytes",
                    self.max
                ),
            ))
        } else {
            FetchError::Transport(format!("the response body could not be decoded: {e}"))
        }
    }

    /// The next piece of the decoded body; `None` at its end.
    pub async fn chunk(&mut self) -> Result<Option<Vec<u8>>, FetchError> {
        loop {
            let settled = match self.decoded_chunk().await {
                Ok(settled) => settled,
                Err(e) => return Err(self.failure(e)),
            };
            let Some(stream) = self.masked.as_mut().and_then(|m| m.stream.as_mut()) else {
                return Ok(settled);
            };
            let out = match &settled {
                Some(bytes) => stream.push(bytes),
                None => stream.end(),
            };
            if settled.is_none() {
                self.masked.as_mut().unwrap().stream = None;
            }
            if !out.is_empty() {
                return Ok(Some(out));
            }
            if settled.is_none() {
                return Ok(None);
            }
        }
    }

    async fn decoded_chunk(&mut self) -> Result<Option<Vec<u8>>, FetchError> {
        loop {
            if self.finished {
                return Ok(None);
            }
            let Some(inner) = self.inner.as_mut() else {
                self.finished = true;
                self.decoder.finish().map_err(|e| self.decode_error(e))?;
                let rest = self.drain();
                return Ok((!rest.is_empty()).then_some(rest));
            };
            let cancel = self.cancel.clone().unwrap_or_default();
            let next = tokio::select! {
                biased;
                _ = cancel.cancelled() => {
                    self.close();
                    return Err(FetchError::Aborted);
                }
                _ = tokio::time::sleep_until(self.deadline) => {
                    self.close();
                    return Err(FetchError::Egress(denied(
                        EgressErrorCode::Timeout,
                        format!("egress failed: no complete answer within {} ms", self.timeout_ms),
                    )));
                }
                next = inner.chunk() => next,
            };
            match next {
                Ok(Some(bytes)) => {
                    let mut sink = self.sink.clone();
                    if let Err(e) = self.decoder.write(&mut sink, &bytes) {
                        let err = self.decode_error(e);
                        self.close();
                        return Err(err);
                    }
                    let out = self.drain();
                    if !out.is_empty() {
                        return Ok(Some(out));
                    }
                }
                Ok(None) => {
                    self.inner = None;
                }
                Err(e) => {
                    self.close();
                    return Err(FetchError::Transport(error_chain(&e)));
                }
            }
        }
    }

    /// The whole decoded body.
    pub async fn bytes(mut self) -> Result<Vec<u8>, FetchError> {
        let mut out = vec![];
        while let Some(chunk) = self.chunk().await? {
            out.extend_from_slice(&chunk);
        }
        Ok(out)
    }

    /// The whole decoded body as UTF-8 (invalid sequences replaced).
    pub async fn text(self) -> Result<String, FetchError> {
        Ok(String::from_utf8_lossy(&self.bytes().await?).into_owned())
    }

    /// Stop reading: the connection is closed.
    pub fn close(&mut self) {
        self.inner = None;
        self.finished = true;
        // What is held back may be the start of a value: it is never given out after a stop.
        if let Some(masked) = &mut self.masked {
            masked.stream = None;
        }
    }
}

fn error_chain(e: &dyn std::error::Error) -> String {
    let mut text = e.to_string();
    let mut source = e.source();
    while let Some(s) = source {
        let part = s.to_string();
        if !text.contains(&part) {
            text.push_str(": ");
            text.push_str(&part);
        }
        source = s.source();
    }
    text
}

/// A fetch bound to a policy (`createSafeFetch`).
#[derive(Clone)]
pub struct SafeFetch {
    policy: Arc<ResolvedEgressPolicy>,
}

impl std::fmt::Debug for SafeFetch {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SafeFetch")
            .field("policy", &self.policy)
            .finish()
    }
}

/// A fetch bound to `policy`.
pub fn create_safe_fetch(policy: &EgressPolicy) -> SafeFetch {
    SafeFetch::new(policy)
}

impl SafeFetch {
    pub fn new(policy: &EgressPolicy) -> Self {
        SafeFetch {
            policy: Arc::new(resolve_egress_policy(policy)),
        }
    }

    /// The policy it fetches under.
    pub fn policy(&self) -> &ResolvedEgressPolicy {
        &self.policy
    }

    fn client(
        &self,
        refusal: &Arc<Mutex<Option<EgressError>>>,
    ) -> Result<reqwest::Client, FetchError> {
        let mut builder = reqwest::Client::builder()
            // A proxy would resolve the name itself: the address judged would not be the one
            // connected to.
            .no_proxy()
            // Every hop is judged here, not followed by the client.
            .redirect(reqwest::redirect::Policy::none())
            // A new connection per request: nothing is reused across a policy decision.
            .pool_max_idle_per_host(0)
            .dns_resolver(Arc::new(GuardedResolver {
                policy: self.policy.clone(),
                refusal: refusal.clone(),
            }));
        for pem in &self.policy.ca {
            for cert in reqwest::Certificate::from_pem_bundle(pem.as_bytes())
                .map_err(|e| FetchError::Transport(format!("the CA certificate is not PEM: {e}")))?
            {
                builder = builder.add_root_certificate(cert);
            }
        }
        builder
            .build()
            .map_err(|e| FetchError::Transport(error_chain(&e)))
    }

    /// Fetch `input` under the policy.
    pub async fn fetch(&self, input: &str, init: FetchInit) -> Result<SafeResponse, FetchError> {
        self.fetch_hop(input, init).await.map_err(|(e, _)| e)
    }

    /// [`SafeFetch::fetch`], saying with `ask` where a redirect off the allow list stopped.
    pub(crate) async fn fetch_hop(
        &self,
        input: &str,
        init: FetchInit,
    ) -> Result<SafeResponse, (FetchError, Option<OffList>)> {
        let mut off = None;
        match self.run(input, init, &mut off).await {
            Ok(res) => Ok(res),
            Err(e) => Err((e, off)),
        }
    }

    async fn run(
        &self,
        input: &str,
        init: FetchInit,
        off: &mut Option<OffList>,
    ) -> Result<SafeResponse, FetchError> {
        let p = self.policy.clone();
        if let Some(why) = &p.invalid {
            return Err(denied(EgressErrorCode::SiteHeaders, why.clone()).into());
        }
        let mut url = Url::parse(input).map_err(|_| {
            let shown: String = input.chars().take(80).collect();
            denied(
                EgressErrorCode::BadUrl,
                format!("egress denied: \"{shown}\" is not a URL"),
            )
        })?;
        let mut method = init
            .method
            .clone()
            .unwrap_or_else(|| "GET".into())
            .to_uppercase();
        let mut headers = headers_of(&init.headers);
        let mut body = init.body.clone();
        let deadline = Instant::now() + Duration::from_millis(p.timeout_ms);
        let cancel = init.cancel.clone();
        let refusal: Arc<Mutex<Option<EgressError>>> = Arc::default();
        let client = self.client(&refusal)?;
        let mut hop: u32 = 0;
        loop {
            if let Err(e) = check_egress_url(&url, &p, &method) {
                if p.ask && hop > 0 && e.code == EgressErrorCode::NotAllowedHost {
                    *off = Some(OffList {
                        url: url.to_string(),
                        hops: hop,
                    });
                }
                return Err(e.into());
            }
            // The site whose headers this request carries: that of the address asked for, never
            // of one a redirect led to. They are read after every check of the address, for this
            // one request; what the name resolves to is judged by the lookup, before a byte of
            // them is written.
            let site = (hop == 0).then(|| site_keys_of(&url, &p)).flatten();
            let mut secrets = vec![];
            // A write whose answer is lost may have been made: the error says so.
            let mut unsure = "";
            if let Some(site) = site {
                if SITE_WRITE_METHODS.contains(&method.as_str()) {
                    unsure = SITE_WRITE_UNKNOWN;
                }
                let list = tokio::select! {
                    biased;
                    list = site.read(cancel.as_ref()) => list,
                    _ = tokio::time::sleep_until(deadline) => {
                        return Err(denied(
                            EgressErrorCode::Timeout,
                            format!(
                                "egress failed: the access headers set up for {} were not ready within {} ms",
                                site.host, p.timeout_ms
                            ),
                        )
                        .into());
                    }
                };
                let list = match list {
                    Ok(list) => list,
                    Err(SiteRead::Aborted) => return Err(FetchError::Aborted),
                    Err(SiteRead::Unreadable(why)) => {
                        return Err(denied(
                            EgressErrorCode::SiteHeaders,
                            format!("egress failed: {why}"),
                        )
                        .into());
                    }
                };
                for (name, value) in &list {
                    let name = name.to_lowercase();
                    headers.retain(|(k, _)| *k != name);
                    headers.push((name, value.clone()));
                }
                // Said for every method: without it a DELETE's body has no end the server can see.
                if let Some(body) = &body {
                    headers.push(("content-length".into(), body.len().to_string()));
                }
                secrets = site_secrets(&list);
            }
            let sent = self
                .send_once(
                    &client,
                    &url,
                    &method,
                    &headers,
                    body.clone(),
                    deadline,
                    cancel.as_ref(),
                    &refusal,
                )
                .await;
            let res = match sent {
                Ok(res) => res,
                Err(FetchError::Egress(e)) if e.code == EgressErrorCode::Timeout => {
                    return Err(denied(e.code, format!("{}{unsure}", e.message)).into());
                }
                // With a site's headers in the request, nothing the transport says comes back.
                Err(FetchError::Transport(_)) if site.is_some() => {
                    return Err(denied(
                        EgressErrorCode::Network,
                        format!("egress failed: the request did not complete{unsure}"),
                    )
                    .into());
                }
                Err(e) => return Err(e),
            };
            let status = res.status().as_u16();
            if let Some(site) = site {
                if (300..400).contains(&status) && status != 304 {
                    return Err(denied(
                        EgressErrorCode::BadRedirect,
                        format!(
                            "egress denied: {} redirected, and a request that carries a site's access headers is never followed - use the final URL directly{unsure}",
                            site.host
                        ),
                    )
                    .into());
                }
                let encoding = res
                    .headers()
                    .get_all(reqwest::header::CONTENT_ENCODING)
                    .iter()
                    .map(|v| String::from_utf8_lossy(v.as_bytes()).trim().to_lowercase())
                    .collect::<Vec<_>>()
                    .join(", ");
                if !READABLE_ENCODINGS.contains(&encoding.as_str()) {
                    return Err(denied(
                        EgressErrorCode::Network,
                        format!(
                            "egress failed: the answer is encoded in a way that cannot be searched for the site's keys{unsure}"
                        ),
                    )
                    .into());
                }
                return match to_response(res, &method, &url, &p, deadline, cancel) {
                    Ok(res) => Ok(masked(res, &secrets, unsure)),
                    Err(FetchError::Egress(e)) => {
                        Err(denied(e.code, format!("{}{unsure}", e.message)).into())
                    }
                    Err(e) => Err(e),
                };
            }
            let location = res
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .map(str::to_string);
            if REDIRECT.contains(&status)
                && let Some(location) = location.filter(|l| !l.is_empty())
                && init.redirect != RedirectMode::Manual
            {
                drop(res);
                if init.redirect == RedirectMode::Error {
                    return Err(denied(
                        EgressErrorCode::BadRedirect,
                        "egress denied: the server redirected and redirects are off",
                    )
                    .into());
                }
                if hop >= p.max_redirects {
                    return Err(denied(
                        EgressErrorCode::TooManyRedirects,
                        format!("egress failed: more than {} redirects", p.max_redirects),
                    )
                    .into());
                }
                let next = url.join(&location).map_err(|_| {
                    denied(
                        EgressErrorCode::BadRedirect,
                        "egress failed: the redirect target is not a URL",
                    )
                })?;
                check_redirect(&url, &next)?;
                if next.origin() != url.origin() {
                    headers.retain(|(k, _)| !CROSS_ORIGIN_STRIP.contains(&k.as_str()));
                }
                if status == 303 || ((status == 301 || status == 302) && method == "POST") {
                    method = "GET".into();
                    body = None;
                }
                url = next;
                hop += 1;
                continue;
            }
            return to_response(res, &method, &url, &p, deadline, cancel);
        }
    }

    #[allow(clippy::too_many_arguments)]
    async fn send_once(
        &self,
        client: &reqwest::Client,
        url: &Url,
        method: &str,
        headers: &[(String, String)],
        body: Option<Vec<u8>>,
        deadline: Instant,
        cancel: Option<&CancellationToken>,
        refusal: &Arc<Mutex<Option<EgressError>>>,
    ) -> Result<reqwest::Response, FetchError> {
        let method = reqwest::Method::from_bytes(method.as_bytes())
            .map_err(|_| FetchError::Transport(format!("{method} is not an HTTP method")))?;
        let mut req = client.request(method, url.clone());
        if !headers.iter().any(|(k, _)| k == "accept-encoding") {
            req = req.header("accept-encoding", "identity");
        }
        for (k, v) in headers {
            req = req.header(k, v);
        }
        if let Some(body) = body {
            req = req.body(body);
        }
        let cancel = cancel.cloned().unwrap_or_default();
        *refusal.lock().unwrap() = None;
        let sent = tokio::select! {
            biased;
            _ = cancel.cancelled() => return Err(FetchError::Aborted),
            _ = tokio::time::sleep_until(deadline) => {
                return Err(denied(
                    EgressErrorCode::Timeout,
                    format!("egress failed: no complete answer within {} ms", self.policy.timeout_ms),
                )
                .into());
            }
            sent = req.send() => sent,
        };
        sent.map_err(|e| match refusal.lock().unwrap().take() {
            Some(refused) => FetchError::Egress(refused),
            None => FetchError::Transport(error_chain(&e)),
        })
    }
}

// What `Decoder::of` can undo. An answer encoded any other way cannot be searched for a value.
const READABLE_ENCODINGS: [&str; 6] = ["", "identity", "gzip", "x-gzip", "deflate", "br"];

// An answer to a request that carried a site's headers. Whatever repeats a value is hidden before
// anyone reads it - body and headers - and a body that breaks off says nothing the transport
// said. The status text is the code's standard phrase (`to_response`), never the server's words.
fn masked(mut res: SafeResponse, secrets: &[SiteSecret], unsure: &'static str) -> SafeResponse {
    let masker = create_site_masker(secrets);
    let hide = |value: &str| {
        masker
            .as_ref()
            .map_or_else(|| value.to_string(), |m| m.text(value))
    };
    let content_type = res.header("content-type").unwrap_or_default();
    // A header's name comes lower-cased: one that spells a value is left out.
    let spells = |name: &str| {
        secrets.iter().any(|s| {
            let low = s.bytes.to_ascii_lowercase();
            name.as_bytes().windows(low.len()).any(|w| w == low)
        })
    };
    res.headers = res
        .headers
        .iter()
        .filter(|(name, _)| !spells(name))
        .map(|(name, value)| (name.clone(), hide(value)))
        .collect();
    let stream = masker.as_ref().map(SiteMasker::stream);
    res.masked = Some(Box::new(Masked {
        stream,
        masker,
        content_type,
        unsure,
    }));
    res
}

fn to_response(
    res: reqwest::Response,
    method: &str,
    url: &Url,
    policy: &ResolvedEgressPolicy,
    deadline: Instant,
    cancel: Option<CancellationToken>,
) -> Result<SafeResponse, FetchError> {
    let status = res.status().as_u16();
    let status_text = res.status().canonical_reason().unwrap_or("").to_string();
    let mut headers = vec![];
    for (key, value) in res.headers() {
        // The body below is already decoded and of a different length.
        if key == reqwest::header::CONTENT_ENCODING || key == reqwest::header::CONTENT_LENGTH {
            continue;
        }
        headers.push((
            key.as_str().to_string(),
            String::from_utf8_lossy(value.as_bytes()).into_owned(),
        ));
    }
    let encoding = res
        .headers()
        .get(reqwest::header::CONTENT_ENCODING)
        .map(|v| String::from_utf8_lossy(v.as_bytes()).trim().to_lowercase());
    let declared = res
        .headers()
        .get(reqwest::header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.trim().parse::<f64>().ok());
    if let Some(declared) = declared
        && declared > policy.max_response_bytes as f64
        && encoding.as_deref().is_none_or(str::is_empty)
    {
        drop(res);
        return Err(denied(
            EgressErrorCode::TooLarge,
            format!(
                "egress failed: the response is larger than {} bytes",
                policy.max_response_bytes
            ),
        )
        .into());
    }
    let no_body = method == "HEAD" || matches!(status, 204 | 205 | 304);
    let sink = CappedSink(Arc::new(Mutex::new(CapState {
        max: policy.max_response_bytes,
        ..CapState::default()
    })));
    let decoder = Decoder::of(encoding.as_deref().unwrap_or(""), &sink);
    Ok(SafeResponse {
        status,
        status_text,
        headers,
        url: url.to_string(),
        inner: (!no_body).then_some(res),
        decoder,
        sink,
        finished: false,
        max: policy.max_response_bytes,
        deadline,
        timeout_ms: policy.timeout_ms,
        cancel,
        masked: None,
    })
}
