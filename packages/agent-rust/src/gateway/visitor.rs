//! Visitor credentials (swarm-shared's `visitor.ts`): many end users of ONE website talking to
//! the gateway directly (a chat widget on a public page), each seeing only the sessions they
//! started.
//!
//! THE TOKEN (format v1). The website and the gateway share a secret; the website signs, the
//! gateway checks. Five fields joined by dots - none of them can hold a dot:
//!
//! ```text
//! v1.<userId>.<sessionId>.<expiresAt>.<mac>
//! ```
//!
//! `userId` is `[A-Za-z0-9_-]{1,64}`; `sessionId` empty or the same alphabet (the token then
//! reaches that session only, and `POST /sessions` with it starts the session under that id);
//! `expiresAt` seconds since the epoch, decimal, no leading zero; `mac` the base64url (no
//! padding, 43 characters, canonical: its last character one of `AEIMQUYcgkosw048`) of
//! HMAC-SHA256(secret, the token without its last dot and mac).
//!
//! The gateway takes it as `Authorization: Bearer <token>`, or - on an event stream only, since
//! a browser's EventSource sends no header - as `?access_token=`, and then only a token bound to
//! one session that expires within [`QUERY_TOKEN_MAX_SECONDS`] (a URL ends up in logs). It is
//! refused when a field is malformed, the mac is not a configured secret's (every secret
//! compared, in constant time), it expired more than the clock skew ago, or it expires further
//! ahead than the maximum lifetime (plus the skew).
//!
//! THE ANONYMOUS COOKIE: a site with no backend lets the gateway name its visitors. `POST
//! /sessions` without a credential gets a fresh random user id in a cookie (`HttpOnly; Secure;
//! SameSite; Path=/`, a `__Host-` name unless explicitly waived) whose value has the token's shape
//! with its own tag - `v1a.<userId>..<expiresAt>.<mac>` - so a token is never taken as a cookie or
//! a cookie as a token. A cookie that fails any check counts as none; a request authenticated by
//! it from an Origin that is neither listed nor the gateway's own is refused (403).

use super::rules::{HttpError, ParkedKind};
use crate::error::{Error, Result};
use async_trait::async_trait;
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, Mutex};
use subtle::ConstantTimeEq;

pub const VISITOR_TAG: &str = "v1";
pub const ANONYMOUS_TAG: &str = "v1a";
pub const DEFAULT_MAX_LIFETIME_SECONDS: u64 = 3600;
pub const DEFAULT_CLOCK_SKEW_SECONDS: u64 = 60;
pub const MAX_CLOCK_SKEW_SECONDS: u64 = 300;
pub const DEFAULT_COOKIE_NAME: &str = "__Host-swarm-visitor";
pub const DEFAULT_COOKIE_TTL_SECONDS: u64 = 30 * 86_400;
/// The cookie name prefix a browser binds to this exact host: a sibling host cannot plant it.
pub const HOST_COOKIE_PREFIX: &str = "__Host-";
/// A token in a URL must be bound to one session and expire this soon.
pub const QUERY_TOKEN_MAX_SECONDS: u64 = 300;
pub const VISITOR_SECRET_MIN_CHARS: usize = 32;

/// A token bucket: its size (a burst) and how many come back per second.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RateRule {
    pub capacity: f64,
    pub refill_per_second: f64,
}

/// `SameSite` of the anonymous cookie.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum SameSite {
    #[default]
    Strict,
    Lax,
    None,
}

impl SameSite {
    fn as_str(self) -> &'static str {
        match self {
            SameSite::Strict => "Strict",
            SameSite::Lax => "Lax",
            SameSite::None => "None",
        }
    }
}

/// The gateway names visitors itself (a site without a backend).
#[derive(Debug, Clone, Default)]
pub struct AnonymousVisitors {
    /// Default `__Host-swarm-visitor`; must start with `__Host-` unless
    /// `allow_non_host_cookie_name`.
    pub cookie_name: Option<String>,
    /// Default 30 days; at least 60 s.
    pub ttl_seconds: Option<u64>,
    pub same_site: SameSite,
    /// A name without `__Host-`: a cookie a sibling host can plant. Only for a gateway that knows
    /// no sibling host can set cookies for its domain.
    pub allow_non_host_cookie_name: bool,
}

/// The visitors' writes that can make the model work (create, message, answer): per user, per
/// client address (an IPv6 address by its /64), per network (an IPv6 address by its /48), and
/// across all visitors (`global`, and `global_per_day`: a day's budget as a bucket that refills
/// over a day). The first three are the caller's own and are taken before the host's admission
/// (`GatewayBuilder::admit`); the two all visitors share only for a request it accepted. Over a
/// rule: 429 with `Retry-After`.
#[derive(Debug, Clone, Default)]
pub struct VisitorRates {
    pub per_user: Option<RateRule>,
    pub per_ip: Option<RateRule>,
    pub per_network: Option<RateRule>,
    pub global: Option<RateRule>,
    pub global_per_day: Option<u64>,
}

/// The client's address for the per-address rules, from what the platform vouches for (the
/// socket a connection came from - `serve` hands it over -, a trusted proxy's header), never
/// from a header any client can set. `None` for the function: those rules are not applied.
pub type ClientIpOf =
    Arc<dyn Fn(&axum::http::HeaderMap, Option<SocketAddr>) -> Option<String> + Send + Sync>;

/// `GatewayAuth::Visitor`: the end users of one website.
#[derive(Clone, Default)]
pub struct VisitorAuth {
    /// Signs the anonymous cookies and checks every credential (at least 32 characters).
    pub secret: String,
    /// Still accepted (never used to sign): the secrets being rotated out.
    pub previous_secrets: Vec<String>,
    /// Operator access next to the visitors: these bearer tokens reach every session. Never
    /// `v1.`-prefixed.
    pub operator_tokens: Vec<String>,
    pub max_lifetime_seconds: Option<u64>,
    pub clock_skew_seconds: Option<u64>,
    pub anonymous: Option<AnonymousVisitors>,
    /// A visitor's message is at most this long (and never longer than the gateway's
    /// `message_max_chars`).
    pub message_max_chars: Option<usize>,
    /// Whether a visitor's message may ask for a thinking level (`thinking`): a higher one costs
    /// the operator more per turn. Default no - the field is ignored and the agent's
    /// configuration decides. An operator's is always taken.
    pub allow_thinking: bool,
    /// Which parked items a visitor may answer, by kind. Default none: an approval gates a tool
    /// call the visitor's own message asked for, and a `tool` answer IS a tool's output (an
    /// `ask_user` answer is one) - both are the operator's unless listed here.
    pub answer_kinds: Vec<ParkedKind>,
    pub rate: VisitorRates,
    pub client_ip: Option<ClientIpOf>,
}

impl std::fmt::Debug for VisitorAuth {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // Never a secret or a token.
        f.debug_struct("VisitorAuth")
            .field("secrets", &(1 + self.previous_secrets.len()))
            .field("operator_tokens", &self.operator_tokens.len())
            .field("max_lifetime_seconds", &self.max_lifetime_seconds)
            .field("clock_skew_seconds", &self.clock_skew_seconds)
            .field("anonymous", &self.anonymous)
            .field("message_max_chars", &self.message_max_chars)
            .field("allow_thinking", &self.allow_thinking)
            .field("answer_kinds", &self.answer_kinds)
            .field("rate", &self.rate)
            .field("client_ip", &self.client_ip.is_some())
            .finish()
    }
}

/// Who is calling.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Principal {
    Operator,
    Visitor {
        user_id: String,
        session_id: Option<String>,
        /// `true`: by the anonymous cookie; `false`: by a token.
        by_cookie: bool,
    },
}

/// A credential's claims.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VisitorClaims {
    pub user_id: String,
    pub session_id: Option<String>,
    pub expires_at: u64,
}

/// Why a credential is refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VisitorRefusal {
    Malformed,
    Signature,
    Expired,
    Lifetime,
}

pub fn is_visitor_id(text: &str) -> bool {
    (1..=64).contains(&text.len())
        && text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn is_expires(text: &str) -> bool {
    (1..=12).contains(&text.len())
        && text.bytes().all(|b| b.is_ascii_digit())
        && !text.starts_with('0')
}

fn is_mac(text: &str) -> bool {
    text.len() == 43
        && text
            .bytes()
            .take(42)
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        && text.ends_with(|c: char| "AEIMQUYcgkosw048".contains(c))
}

fn mac_of(secret: &str, text: &str) -> [u8; 32] {
    let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, secret.as_bytes());
    let tag = ring::hmac::sign(&key, text.as_bytes());
    let mut out = [0u8; 32];
    out.copy_from_slice(tag.as_ref());
    out
}

fn body_of(tag: &str, c: &VisitorClaims) -> String {
    format!(
        "{tag}.{}.{}.{}",
        c.user_id,
        c.session_id.as_deref().unwrap_or(""),
        c.expires_at
    )
}

fn check_claims(c: &VisitorClaims) -> Result<()> {
    if !is_visitor_id(&c.user_id) {
        return Err(Error::Config(
            "userId must match [A-Za-z0-9_-]{1,64}".into(),
        ));
    }
    if c.session_id.as_deref().is_some_and(|s| !is_visitor_id(s)) {
        return Err(Error::Config(
            "sessionId must match [A-Za-z0-9_-]{1,64}".into(),
        ));
    }
    if !is_expires(&c.expires_at.to_string()) {
        return Err(Error::Config(
            "expiresAt must be a positive integer (seconds since the epoch)".into(),
        ));
    }
    Ok(())
}

/// What a website's backend runs to give a visitor a token (any language does the same).
pub fn sign_visitor_token(secret: &str, claims: &VisitorClaims) -> Result<String> {
    check_claims(claims)?;
    let body = body_of(VISITOR_TAG, claims);
    Ok(format!(
        "{body}.{}",
        URL_SAFE_NO_PAD.encode(mac_of(secret, &body))
    ))
}

pub fn sign_anonymous_cookie(secret: &str, user_id: &str, expires_at: u64) -> Result<String> {
    let claims = VisitorClaims {
        user_id: user_id.into(),
        session_id: None,
        expires_at,
    };
    check_claims(&claims)?;
    let body = body_of(ANONYMOUS_TAG, &claims);
    Ok(format!(
        "{body}.{}",
        URL_SAFE_NO_PAD.encode(mac_of(secret, &body))
    ))
}

pub struct VerifyOptions<'a> {
    pub secrets: &'a [String],
    pub now_seconds: u64,
    pub max_lifetime_seconds: u64,
    pub clock_skew_seconds: u64,
}

/// A credential's claims, or why it is refused. `tag`: [`VISITOR_TAG`] for a token,
/// [`ANONYMOUS_TAG`] for a cookie - the other kind is malformed here.
pub fn verify_visitor_credential(
    value: &str,
    tag: &str,
    o: &VerifyOptions<'_>,
) -> std::result::Result<VisitorClaims, VisitorRefusal> {
    let parts: Vec<&str> = value.split('.').collect();
    let [t, user_id, session_id, exp, mac] = parts[..] else {
        return Err(VisitorRefusal::Malformed);
    };
    if t != tag
        || !is_visitor_id(user_id)
        || (!session_id.is_empty() && (tag == ANONYMOUS_TAG || !is_visitor_id(session_id)))
        || !is_expires(exp)
        || !is_mac(mac)
    {
        return Err(VisitorRefusal::Malformed);
    }
    let Ok(given) = URL_SAFE_NO_PAD.decode(mac) else {
        return Err(VisitorRefusal::Malformed);
    };
    let body = format!("{t}.{user_id}.{session_id}.{exp}");
    // Every secret is tried, so the time does not tell which one matched.
    let mut matched = subtle::Choice::from(0);
    for secret in o.secrets {
        matched |= mac_of(secret, &body).as_slice().ct_eq(&given);
    }
    if !bool::from(matched) {
        return Err(VisitorRefusal::Signature);
    }
    let expires_at: u64 = exp.parse().map_err(|_| VisitorRefusal::Malformed)?;
    if o.now_seconds > expires_at.saturating_add(o.clock_skew_seconds) {
        return Err(VisitorRefusal::Expired);
    }
    if expires_at.saturating_sub(o.now_seconds) > o.max_lifetime_seconds + o.clock_skew_seconds {
        return Err(VisitorRefusal::Lifetime);
    }
    Ok(VisitorClaims {
        user_id: user_id.into(),
        session_id: (!session_id.is_empty()).then(|| session_id.to_string()),
        expires_at,
    })
}

/// The one value of a cookie in a `Cookie` header; `None` when absent or sent more than once (a
/// second one may be planted by a sibling host: neither is trusted).
pub fn cookie_value(header: Option<&str>, name: &str) -> Option<String> {
    let mut found = header?
        .split(';')
        .filter_map(|part| part.split_once('='))
        .filter(|(k, _)| k.trim() == name)
        .map(|(_, v)| v.trim().to_string());
    let one = found.next()?;
    found.next().is_none().then_some(one)
}

pub fn set_cookie_header(name: &str, value: &str, max_age: u64, same_site: SameSite) -> String {
    format!(
        "{name}={value}; Max-Age={max_age}; Path=/; HttpOnly; Secure; SameSite={}",
        same_site.as_str()
    )
}

/// The anonymous cookie's settings, checked.
#[derive(Debug, Clone)]
pub struct AnonymousSettings {
    pub cookie_name: String,
    pub ttl_seconds: u64,
    pub same_site: SameSite,
}

/// The settings with their defaults, checked (a construction error, never a request's).
#[derive(Clone)]
pub struct VisitorSettings {
    pub secrets: Vec<String>,
    pub signing_secret: String,
    pub operator_tokens: Vec<String>,
    pub max_lifetime_seconds: u64,
    pub clock_skew_seconds: u64,
    pub anonymous: Option<AnonymousSettings>,
    pub message_max_chars: Option<usize>,
    pub allow_thinking: bool,
    pub answer_kinds: Vec<ParkedKind>,
    pub rates: Vec<(RateScope, RateRule)>,
    pub client_ip: Option<ClientIpOf>,
}

/// Which bucket a rule fills.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RateScope {
    User,
    Ip,
    Network,
    Global,
    GlobalDay,
}

fn check_rule(name: &str, r: Option<RateRule>) -> Result<()> {
    match r {
        Some(r) if !(r.capacity >= 1.0 && r.refill_per_second > 0.0) => Err(Error::Config(
            format!("visitor rate {name}: capacity >= 1 and refill_per_second > 0"),
        )),
        _ => Ok(()),
    }
}

/// A day's budget as a bucket: `per_day` at once, refilled at `per_day` per 86 400 s.
pub fn daily_rule(per_day: u64) -> RateRule {
    RateRule {
        capacity: per_day as f64,
        refill_per_second: per_day as f64 / 86_400.0,
    }
}

impl VisitorSettings {
    pub fn new(a: &VisitorAuth) -> Result<Self> {
        let mut secrets = vec![a.secret.clone()];
        secrets.extend(a.previous_secrets.iter().cloned());
        if secrets
            .iter()
            .any(|s| s.chars().count() < VISITOR_SECRET_MIN_CHARS)
        {
            return Err(Error::Config(format!(
                "a visitor secret must be at least {VISITOR_SECRET_MIN_CHARS} characters"
            )));
        }
        if a.operator_tokens
            .iter()
            .any(|t| t.is_empty() || t.starts_with(&format!("{VISITOR_TAG}.")))
        {
            return Err(Error::Config(
                "an operator token must not be empty or start with \"v1.\"".into(),
            ));
        }
        let max_lifetime_seconds = a
            .max_lifetime_seconds
            .unwrap_or(DEFAULT_MAX_LIFETIME_SECONDS);
        let clock_skew_seconds = a.clock_skew_seconds.unwrap_or(DEFAULT_CLOCK_SKEW_SECONDS);
        if max_lifetime_seconds < 1 {
            return Err(Error::Config(
                "max_lifetime_seconds must be at least 1".into(),
            ));
        }
        if clock_skew_seconds > MAX_CLOCK_SKEW_SECONDS {
            return Err(Error::Config(format!(
                "clock_skew_seconds must be 0..{MAX_CLOCK_SKEW_SECONDS}"
            )));
        }
        let r = &a.rate;
        check_rule("per_user", r.per_user)?;
        check_rule("per_ip", r.per_ip)?;
        check_rule("per_network", r.per_network)?;
        check_rule("global", r.global)?;
        if r.global_per_day == Some(0) {
            return Err(Error::Config(
                "visitor rate global_per_day: a whole number >= 1".into(),
            ));
        }
        let mut answer_kinds = vec![];
        for k in &a.answer_kinds {
            if !answer_kinds.contains(k) {
                answer_kinds.push(*k);
            }
        }
        let anonymous = match &a.anonymous {
            None => None,
            Some(anon) => {
                let cookie_name = anon
                    .cookie_name
                    .clone()
                    .unwrap_or_else(|| DEFAULT_COOKIE_NAME.into());
                if !is_visitor_id(&cookie_name) {
                    return Err(Error::Config(
                        "the cookie name must match [A-Za-z0-9_-]{1,64}".into(),
                    ));
                }
                if !cookie_name.starts_with(HOST_COOKIE_PREFIX) && !anon.allow_non_host_cookie_name
                {
                    return Err(Error::Config(format!(
                        "the cookie name must start with \"{HOST_COOKIE_PREFIX}\" (a sibling host could plant one without it); allow_non_host_cookie_name waives this"
                    )));
                }
                let ttl_seconds = anon.ttl_seconds.unwrap_or(DEFAULT_COOKIE_TTL_SECONDS);
                if ttl_seconds < 60 {
                    return Err(Error::Config(
                        "the cookie lifetime must be at least 60 seconds".into(),
                    ));
                }
                Some(AnonymousSettings {
                    cookie_name,
                    ttl_seconds,
                    same_site: anon.same_site,
                })
            }
        };
        // The narrowest bucket first: a request refused for the user spends nothing of the
        // address, one refused for the address nothing of the network, and so on.
        let rates = [
            (RateScope::User, r.per_user),
            (RateScope::Ip, r.per_ip),
            (RateScope::Network, r.per_network),
            (RateScope::Global, r.global),
            (RateScope::GlobalDay, r.global_per_day.map(daily_rule)),
        ]
        .into_iter()
        .filter_map(|(scope, rule)| rule.map(|rule| (scope, rule)))
        .collect();
        Ok(VisitorSettings {
            secrets,
            signing_secret: a.secret.clone(),
            operator_tokens: a.operator_tokens.clone(),
            max_lifetime_seconds,
            clock_skew_seconds,
            anonymous,
            message_max_chars: a.message_max_chars,
            allow_thinking: a.allow_thinking,
            answer_kinds,
            rates,
            client_ip: a.client_ip.clone(),
        })
    }

    pub fn verify_options(&self, now_seconds: u64) -> VerifyOptions<'_> {
        VerifyOptions {
            secrets: &self.secrets,
            now_seconds,
            max_lifetime_seconds: self.max_lifetime_seconds,
            clock_skew_seconds: self.clock_skew_seconds,
        }
    }

    /// The buckets a visitor's write takes a token of, in order.
    pub fn buckets(&self, user_id: &str, ip: Option<&str>) -> Vec<(String, RateRule)> {
        let mut out = vec![];
        for (scope, rule) in &self.rates {
            let key = match scope {
                RateScope::User => Some(format!("user:{user_id}")),
                RateScope::Ip => ip.map(|ip| format!("ip:{}", ip_key_of(ip))),
                // An IPv4 address is its own network: that bucket would only repeat the
                // address'.
                RateScope::Network => ip
                    .filter(|ip| network_key_of(ip) != ip_key_of(ip))
                    .map(|ip| format!("net:{}", network_key_of(ip))),
                RateScope::Global => Some("all:minute".into()),
                RateScope::GlobalDay => Some("all:day".into()),
            };
            if let Some(key) = key {
                out.push((key, *rule));
            }
        }
        out
    }
}

// ── the rate limits ──────────────────────────────────────────────────────

/// One try at a bucket: `Ok(())` (a token taken) or how long until there is one.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum RateDecision {
    Ok,
    Wait { retry_after_ms: u64 },
}

/// Where the buckets live. A platform with several gateway processes keeps them where every one
/// sees them; the default ([`MemoryRateLimiter`]) is this process's memory. An `Err` refuses the
/// request (503): never an open door.
#[async_trait]
pub trait RateLimiter: Send + Sync {
    async fn take(&self, key: &str, rule: RateRule) -> Result<RateDecision>;
}

struct Bucket {
    tokens: f64,
    at: u64,
    rule: RateRule,
}

/// Token buckets in memory: at most `max_keys` (the least recently used goes first); a bucket
/// that has refilled to its capacity is the same as none and is dropped (a sweep at most every
/// `sweep_ms`), so visitors who come once leave nothing behind.
pub struct MemoryRateLimiter {
    now: Arc<dyn Fn() -> u64 + Send + Sync>,
    max_keys: usize,
    sweep_ms: u64,
    state: Mutex<(indexmap::IndexMap<String, Bucket>, u64)>,
}

impl Default for MemoryRateLimiter {
    fn default() -> Self {
        Self::with_clock(Arc::new(crate::util::now_ms), 10_000, 60_000)
    }
}

impl MemoryRateLimiter {
    pub fn with_clock(
        now: Arc<dyn Fn() -> u64 + Send + Sync>,
        max_keys: usize,
        sweep_ms: u64,
    ) -> Self {
        let start = now();
        MemoryRateLimiter {
            now,
            max_keys,
            sweep_ms,
            state: Mutex::new((indexmap::IndexMap::new(), start)),
        }
    }

    pub fn size(&self) -> usize {
        self.state.lock().unwrap().0.len()
    }

    fn take_now(&self, key: &str, rule: RateRule) -> RateDecision {
        let t = (self.now)();
        let mut guard = self.state.lock().unwrap();
        let (buckets, swept) = &mut *guard;
        let full_at = |b: &Bucket| {
            b.at as f64 + (b.rule.capacity - b.tokens) / b.rule.refill_per_second * 1000.0
        };
        if t.saturating_sub(*swept) >= self.sweep_ms {
            *swept = t;
            buckets.retain(|_, b| full_at(b) > t as f64);
        }
        let b = buckets.shift_remove(key).unwrap_or(Bucket {
            tokens: rule.capacity,
            at: t,
            rule,
        });
        let tokens = rule
            .capacity
            .min(b.tokens + (t.saturating_sub(b.at) as f64 / 1000.0) * rule.refill_per_second);
        let decision = if tokens >= 1.0 {
            RateDecision::Ok
        } else {
            RateDecision::Wait {
                retry_after_ms: ((1.0 - tokens) / rule.refill_per_second * 1000.0).ceil() as u64,
            }
        };
        buckets.insert(
            key.to_string(),
            Bucket {
                tokens: if decision == RateDecision::Ok {
                    tokens - 1.0
                } else {
                    tokens
                },
                at: t.max(b.at),
                rule,
            },
        );
        if buckets.len() > self.max_keys {
            buckets.shift_remove_index(0);
        }
        decision
    }
}

#[async_trait]
impl RateLimiter for MemoryRateLimiter {
    async fn take(&self, key: &str, rule: RateRule) -> Result<RateDecision> {
        Ok(self.take_now(key, rule))
    }
}

/// A client address as the limits read it: an IPv4 address (an IPv4-mapped IPv6 one unwrapped),
/// an IPv6 address' groups, or anything else as text (bounded).
enum Address {
    V4(String),
    V6([u16; 8]),
    Other(String),
}

fn address_of(ip: &str) -> Address {
    let v = ip.trim().to_ascii_lowercase();
    let mut s = v.as_str();
    if let Some(inner) = s.strip_prefix('[').and_then(|x| x.strip_suffix(']')) {
        s = inner;
    }
    if let Some(at) = s.find('%') {
        s = &s[..at];
    }
    match s.parse::<IpAddr>() {
        Ok(IpAddr::V4(a)) if s == v => Address::V4(a.to_string()),
        Ok(IpAddr::V6(a)) => match a.to_ipv4_mapped() {
            Some(v4) => Address::V4(v4.to_string()),
            None => Address::V6(a.segments()),
        },
        _ => Address::Other(v.chars().take(64).collect()),
    }
}

fn prefix_of(g: &[u16; 8], groups: usize, bits: u32) -> String {
    let head: Vec<String> = g[..groups].iter().map(|x| format!("{x:x}")).collect();
    format!("{}::/{bits}", head.join(":"))
}

fn is_loopback6(g: &[u16; 8]) -> bool {
    g[..7].iter().all(|x| *x == 0) && g[7] == 1
}

/// The client's address as a bucket key: IPv4 as is, IPv6 by its /64, `::1` as itself.
pub fn ip_key_of(ip: &str) -> String {
    match address_of(ip) {
        Address::V4(a) | Address::Other(a) => a,
        Address::V6(g) if is_loopback6(&g) => "::1".into(),
        Address::V6(g) => prefix_of(&g, 4, 64),
    }
}

/// The client's network as a bucket key: IPv6 by its /48, otherwise the same as [`ip_key_of`].
pub fn network_key_of(ip: &str) -> String {
    match address_of(ip) {
        Address::V6(g) if !is_loopback6(&g) => prefix_of(&g, 3, 48),
        _ => ip_key_of(ip),
    }
}

pub fn too_many_requests(retry_after_ms: u64) -> HttpError {
    HttpError::new(429, "rate_limited", "too many messages: try again later").header(
        "retry-after",
        retry_after_ms.div_ceil(1000).max(1).to_string(),
    )
}

pub fn not_your_session(session_id: &str) -> HttpError {
    HttpError::not_found(format!("no session {session_id}"))
}

pub fn answer_not_allowed(kind: Option<ParkedKind>) -> HttpError {
    HttpError::new(
        403,
        "answer_not_allowed",
        match kind {
            Some(kind) => format!(
                "a visitor may not answer an item of kind \"{}\": the operator answers it",
                kind.as_str()
            ),
            None => "a visitor may not answer parked items: the operator answers them".into(),
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECRET: &str = "a-test-secret-that-is-long-enough-0001";
    const OLD: &str = "an-older-test-secret-long-enough-0002";

    fn claims(session: Option<&str>, expires_at: u64) -> VisitorClaims {
        VisitorClaims {
            user_id: "user-1".into(),
            session_id: session.map(str::to_string),
            expires_at,
        }
    }

    fn options(secrets: &[String], now: u64) -> VerifyOptions<'_> {
        VerifyOptions {
            secrets,
            now_seconds: now,
            max_lifetime_seconds: 3600,
            clock_skew_seconds: 60,
        }
    }

    const NOW: u64 = 1_800_000_000;

    #[test]
    fn guard_a_token_is_checked_field_by_field() {
        let secrets = vec![SECRET.to_string()];
        let o = options(&secrets, NOW);
        let token = sign_visitor_token(SECRET, &claims(Some("s-1"), NOW + 600)).unwrap();
        assert_eq!(
            verify_visitor_credential(&token, VISITOR_TAG, &o).unwrap(),
            claims(Some("s-1"), NOW + 600)
        );
        let mac = token.rsplit('.').next().unwrap().to_string();
        // The same 256 bits with a low bit set in the last character's 2 unused bits: a lenient
        // decoder would read the very mac out of it.
        const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
        let last = ALPHABET
            .iter()
            .position(|&c| c == mac.as_bytes()[42])
            .unwrap();
        let sibling = format!("{}{}", &mac[..42], ALPHABET[last + 1] as char);
        let malformed = [
            token.replacen(&mac, &sibling, 1),
            token.replacen("v1.", "v2.", 1),
            format!("{token}.x"),
            token.replacen("user-1", "user 1", 1),
            token.replacen("s-1", "s.1", 1),
            token.replacen(&format!("{}", NOW + 600), &format!("0{}", NOW + 600), 1),
            token.replacen(&mac, &mac[..42], 1),
            // A mac whose last character carries bits a decoder ignores: not canonical.
            token.replacen(&mac, &format!("{}B", &mac[..42]), 1),
        ];
        for bad in &malformed {
            assert_eq!(
                verify_visitor_credential(bad, VISITOR_TAG, &o),
                Err(VisitorRefusal::Malformed),
                "{bad}"
            );
        }
        // A token is no cookie, and a cookie no token.
        assert_eq!(
            verify_visitor_credential(&token, ANONYMOUS_TAG, &o),
            Err(VisitorRefusal::Malformed)
        );
        let cookie = sign_anonymous_cookie(SECRET, "user-1", NOW + 600).unwrap();
        assert_eq!(
            verify_visitor_credential(&cookie, VISITOR_TAG, &o),
            Err(VisitorRefusal::Malformed)
        );
        // An anonymous credential binds no session.
        let bound = cookie.replacen("user-1..", "user-1.s-1.", 1);
        assert_eq!(
            verify_visitor_credential(&bound, ANONYMOUS_TAG, &o),
            Err(VisitorRefusal::Malformed)
        );
        // Another field changed: the mac is not the secret's.
        let forged = token.replacen("user-1", "user-2", 1);
        assert_eq!(
            verify_visitor_credential(&forged, VISITOR_TAG, &o),
            Err(VisitorRefusal::Signature)
        );
        let other = sign_visitor_token(
            "someone-elses-secret-that-is-long-0003",
            &claims(None, NOW + 600),
        )
        .unwrap();
        assert_eq!(
            verify_visitor_credential(&other, VISITOR_TAG, &o),
            Err(VisitorRefusal::Signature)
        );
    }

    #[test]
    fn guard_every_secret_of_a_rotation_is_accepted() {
        let secrets = vec![SECRET.to_string(), OLD.to_string()];
        let o = options(&secrets, NOW);
        for secret in [SECRET, OLD] {
            let token = sign_visitor_token(secret, &claims(None, NOW + 60)).unwrap();
            assert!(
                verify_visitor_credential(&token, VISITOR_TAG, &o).is_ok(),
                "{secret}"
            );
        }
    }

    #[test]
    fn guard_a_token_expires_and_lives_no_longer_than_the_maximum() {
        let secrets = vec![SECRET.to_string()];
        let o = options(&secrets, NOW);
        let at = |exp: u64| {
            verify_visitor_credential(
                &sign_visitor_token(SECRET, &claims(None, exp)).unwrap(),
                VISITOR_TAG,
                &o,
            )
        };
        // The skew both ways.
        assert!(at(NOW - 60).is_ok());
        assert_eq!(at(NOW - 61), Err(VisitorRefusal::Expired));
        assert!(at(NOW + 3600 + 60).is_ok());
        assert_eq!(at(NOW + 3600 + 61), Err(VisitorRefusal::Lifetime));
    }

    #[test]
    fn guard_a_cookie_sent_twice_counts_as_none() {
        assert_eq!(
            cookie_value(Some("a=1; __Host-v=x; b=2"), "__Host-v"),
            Some("x".into())
        );
        assert_eq!(
            cookie_value(Some("__Host-v=x; __Host-v=y"), "__Host-v"),
            None
        );
        assert_eq!(cookie_value(None, "__Host-v"), None);
        assert_eq!(
            set_cookie_header("__Host-v", "x", 60, SameSite::Strict),
            "__Host-v=x; Max-Age=60; Path=/; HttpOnly; Secure; SameSite=Strict"
        );
    }

    fn auth() -> VisitorAuth {
        VisitorAuth {
            secret: SECRET.into(),
            ..VisitorAuth::default()
        }
    }

    #[test]
    fn guard_the_settings_that_cannot_be_safe_are_refused() {
        assert!(VisitorSettings::new(&auth()).is_ok());
        let refused = |a: VisitorAuth| VisitorSettings::new(&a).is_err();
        assert!(refused(VisitorAuth {
            secret: "short".into(),
            ..auth()
        }));
        assert!(refused(VisitorAuth {
            previous_secrets: vec!["short".into()],
            ..auth()
        }));
        assert!(refused(VisitorAuth {
            operator_tokens: vec!["v1.looks-like-a-token".into()],
            ..auth()
        }));
        assert!(refused(VisitorAuth {
            operator_tokens: vec![String::new()],
            ..auth()
        }));
        assert!(refused(VisitorAuth {
            clock_skew_seconds: Some(301),
            ..auth()
        }));
        assert!(refused(VisitorAuth {
            max_lifetime_seconds: Some(0),
            ..auth()
        }));
        assert!(refused(VisitorAuth {
            anonymous: Some(AnonymousVisitors {
                cookie_name: Some("visitor".into()),
                ..AnonymousVisitors::default()
            }),
            ..auth()
        }));
        assert!(!refused(VisitorAuth {
            anonymous: Some(AnonymousVisitors {
                cookie_name: Some("visitor".into()),
                allow_non_host_cookie_name: true,
                ..AnonymousVisitors::default()
            }),
            ..auth()
        }));
        assert!(refused(VisitorAuth {
            anonymous: Some(AnonymousVisitors {
                ttl_seconds: Some(59),
                ..AnonymousVisitors::default()
            }),
            ..auth()
        }));
        assert!(refused(VisitorAuth {
            rate: VisitorRates {
                per_user: Some(RateRule {
                    capacity: 0.5,
                    refill_per_second: 1.0
                }),
                ..VisitorRates::default()
            },
            ..auth()
        }));
        assert!(refused(VisitorAuth {
            rate: VisitorRates {
                global_per_day: Some(0),
                ..VisitorRates::default()
            },
            ..auth()
        }));
        // The settings print no secret.
        let printed = format!(
            "{:?}",
            VisitorAuth {
                operator_tokens: vec!["operator-token-xyz".into()],
                ..auth()
            }
        );
        assert!(!printed.contains(SECRET) && !printed.contains("operator-token-xyz"));
    }

    #[test]
    fn guard_an_address_is_keyed_by_its_host_and_network() {
        assert_eq!(ip_key_of("203.0.113.7"), "203.0.113.7");
        // A dual-stack socket's IPv4 client is that IPv4 address.
        assert_eq!(ip_key_of("::ffff:203.0.113.7"), "203.0.113.7");
        assert_eq!(network_key_of("::ffff:203.0.113.7"), "203.0.113.7");
        assert_eq!(ip_key_of("2001:db8:1:2:3:4:5:6"), "2001:db8:1:2::/64");
        assert_eq!(ip_key_of("[2001:db8:1:2::9]"), "2001:db8:1:2::/64");
        assert_eq!(ip_key_of("2001:db8:1:2::9%eth0"), "2001:db8:1:2::/64");
        assert_eq!(network_key_of("2001:db8:1:2::9"), "2001:db8:1::/48");
        assert_eq!(ip_key_of("::1"), "::1");
        assert_eq!(network_key_of("::1"), "::1");
        assert_eq!(network_key_of("203.0.113.7"), "203.0.113.7");
        assert_eq!(ip_key_of(&"x".repeat(100)).len(), 64);
        // The network bucket only for an address that has a wider network.
        let s = VisitorSettings::new(&VisitorAuth {
            rate: VisitorRates {
                per_user: Some(RateRule {
                    capacity: 1.0,
                    refill_per_second: 1.0,
                }),
                per_ip: Some(RateRule {
                    capacity: 1.0,
                    refill_per_second: 1.0,
                }),
                per_network: Some(RateRule {
                    capacity: 1.0,
                    refill_per_second: 1.0,
                }),
                global: Some(RateRule {
                    capacity: 1.0,
                    refill_per_second: 1.0,
                }),
                global_per_day: Some(100),
            },
            ..auth()
        })
        .unwrap();
        let keys = |ip: Option<&str>| -> Vec<String> {
            s.buckets("u", ip).into_iter().map(|(k, _)| k).collect()
        };
        assert_eq!(
            keys(Some("203.0.113.7")),
            ["user:u", "ip:203.0.113.7", "all:minute", "all:day"]
        );
        assert_eq!(
            keys(Some("2001:db8:1:2::9")),
            [
                "user:u",
                "ip:2001:db8:1:2::/64",
                "net:2001:db8:1::/48",
                "all:minute",
                "all:day"
            ]
        );
        assert_eq!(keys(None), ["user:u", "all:minute", "all:day"]);
    }

    #[test]
    fn guard_a_bucket_refills_and_the_limiter_forgets_what_it_need_not_keep() {
        let clock = Arc::new(std::sync::atomic::AtomicU64::new(1_000_000));
        let c = clock.clone();
        let limiter = MemoryRateLimiter::with_clock(
            Arc::new(move || c.load(std::sync::atomic::Ordering::SeqCst)),
            3,
            60_000,
        );
        let rule = RateRule {
            capacity: 2.0,
            refill_per_second: 0.5,
        };
        assert_eq!(limiter.take_now("a", rule), RateDecision::Ok);
        assert_eq!(limiter.take_now("a", rule), RateDecision::Ok);
        assert_eq!(
            limiter.take_now("a", rule),
            RateDecision::Wait {
                retry_after_ms: 2000
            }
        );
        clock.fetch_add(2000, std::sync::atomic::Ordering::SeqCst);
        assert_eq!(limiter.take_now("a", rule), RateDecision::Ok);
        // At most three buckets: the least recently used goes.
        for k in ["b", "c", "d"] {
            limiter.take_now(k, rule);
        }
        assert_eq!(limiter.size(), 3);
        // Refilled to capacity: the same as none, swept.
        clock.fetch_add(120_000, std::sync::atomic::Ordering::SeqCst);
        limiter.take_now("e", rule);
        assert_eq!(limiter.size(), 1);
        assert_eq!(
            too_many_requests(1).headers,
            [("retry-after", "1".to_string())]
        );
        assert_eq!(
            too_many_requests(1500).headers,
            [("retry-after", "2".to_string())]
        );
    }
}
