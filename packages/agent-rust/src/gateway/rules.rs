//! The gateway's rules as pure functions (swarm-shared's `http.ts`, `cursor.ts`, `answers.ts`
//! and the route table of `gateway.ts`): which route a request names, what a body may be, the
//! bearer check, the event cursor, the answer checks per kind. No I/O here.

use regex::Regex;
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::sync::LazyLock;
use subtle::{Choice, ConstantTimeEq};

/// The protocol this API speaks (agent-protocol's `info.version`): the header of every answer
/// and `protocolVersion` of the session's state.
pub const PROTOCOL_VERSION: &str = "1";
pub const PROTOCOL_VERSION_HEADER: &str = "agent-protocol-version";

/// An answer that is an error: `{ "error": { "code", "message" } }` with its status. An empty
/// `code` is an answer of the HTTP server itself - a status and no body ([`HttpError::request_timeout`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HttpError {
    pub status: u16,
    pub code: &'static str,
    pub message: String,
    pub headers: Vec<(&'static str, String)>,
}

impl HttpError {
    pub fn new(status: u16, code: &'static str, message: impl Into<String>) -> Self {
        HttpError {
            status,
            code,
            message: message.into(),
            headers: vec![],
        }
    }

    pub fn header(mut self, name: &'static str, value: impl Into<String>) -> Self {
        self.headers.push((name, value.into()));
        self
    }

    /// A failure of the gateway itself: it names nothing.
    pub fn internal() -> Self {
        Self::new(500, "internal", "internal error")
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new(404, "not_found", message)
    }

    /// A request that did not arrive in time: `408 Request Timeout`, `connection: close` and
    /// no body. The protocol's error codes have none for it, and the reference gateway's HTTP
    /// server (node:http's `headersTimeout` / `requestTimeout`) answers exactly this.
    pub fn request_timeout() -> Self {
        Self::new(408, "", "").header("connection", "close")
    }
}

/// An id in a route or a body: 1-64 letters, digits, `_` or `-`. Nothing that could be a path.
pub fn is_id(text: &str) -> bool {
    (1..=64).contains(&text.len())
        && text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// The routes of the API.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Route {
    Healthz,
    Readyz,
    Create,
    State(String),
    Message(String),
    Answer(String, String),
    Stop(String),
    Events(String),
    Subagents(String),
    Pipelines(String),
    /// A static subagent child's own stream: the session and the item.
    SubagentEvents(String, String),
    /// A pipeline call's own stream (the session, the item), or one node visit's (and the node
    /// and the visit).
    PipelineEvents(String, String, Option<(String, u32)>),
}

impl Route {
    /// The session the route names.
    pub fn session_id(&self) -> Option<&str> {
        match self {
            Route::Healthz | Route::Readyz | Route::Create => None,
            Route::State(id)
            | Route::Message(id)
            | Route::Answer(id, _)
            | Route::Stop(id)
            | Route::Events(id)
            | Route::Subagents(id)
            | Route::Pipelines(id)
            | Route::SubagentEvents(id, _)
            | Route::PipelineEvents(id, ..) => Some(id),
        }
    }

    /// An event stream (a session's, a child's, a pipeline's).
    pub fn is_stream(&self) -> bool {
        matches!(
            self,
            Route::Events(_) | Route::SubagentEvents(..) | Route::PipelineEvents(..)
        )
    }
}

/// A node visit's number in a route: 1-999.
fn is_visit(text: &str) -> bool {
    (1..=3).contains(&text.len())
        && text.bytes().all(|b| b.is_ascii_digit())
        && !text.starts_with('0')
}

/// The route `method` + `path` name. The path is taken as sent (never decoded): an id that is
/// not an id - an encoded one included - is a route that does not exist.
pub fn match_route(method: &str, path: &str) -> Result<Route, HttpError> {
    let missing = || HttpError::not_found("no such route");
    let rest = path.strip_prefix('/').ok_or_else(missing)?;
    let segments: Vec<&str> = rest.split('/').collect();
    if segments.iter().any(|s| s.is_empty()) {
        return Err(missing());
    }
    let id = |s: &str| s.to_string();
    // (the route's method, the ids it names, the route)
    let (allowed, ids, route): (&str, Vec<&str>, Route) = match segments.as_slice() {
        ["healthz"] => ("GET", vec![], Route::Healthz),
        ["readyz"] => ("GET", vec![], Route::Readyz),
        ["sessions"] => ("POST", vec![], Route::Create),
        ["sessions", s] => ("GET", vec![*s], Route::State(id(s))),
        ["sessions", s, "messages"] => ("POST", vec![*s], Route::Message(id(s))),
        ["sessions", s, "answers", r] => ("POST", vec![*s, *r], Route::Answer(id(s), id(r))),
        ["sessions", s, "stop"] => ("POST", vec![*s], Route::Stop(id(s))),
        ["sessions", s, "events"] => ("GET", vec![*s], Route::Events(id(s))),
        ["sessions", s, "subagents"] => ("GET", vec![*s], Route::Subagents(id(s))),
        ["sessions", s, "pipelines"] => ("GET", vec![*s], Route::Pipelines(id(s))),
        ["sessions", s, "subagents", item, "events"] => (
            "GET",
            vec![*s, *item],
            Route::SubagentEvents(id(s), id(item)),
        ),
        ["sessions", s, "pipelines", item, "events"] => (
            "GET",
            vec![*s, *item],
            Route::PipelineEvents(id(s), id(item), None),
        ),
        [
            "sessions",
            s,
            "pipelines",
            item,
            "nodes",
            node,
            visit,
            "events",
        ] => {
            if !is_visit(visit) && method == "GET" {
                return Err(missing());
            }
            (
                "GET",
                vec![*s, *item, *node],
                Route::PipelineEvents(
                    id(s),
                    id(item),
                    Some((id(node), visit.parse().unwrap_or(0))),
                ),
            )
        }
        _ => return Err(missing()),
    };
    if method != allowed {
        return Err(
            HttpError::new(405, "method_not_allowed", "method not allowed")
                .header("allow", allowed),
        );
    }
    if !ids.iter().all(|i| is_id(i)) {
        return Err(missing());
    }
    Ok(route)
}

// ── bodies ───────────────────────────────────────────────────────────────

pub fn body_too_large(max_bytes: usize) -> HttpError {
    HttpError::new(
        413,
        "body_too_large",
        format!("the body is limited to {max_bytes} bytes"),
    )
}

/// The body as JSON. Empty: `None`. Anything but `application/json`: 415. Not JSON (a byte
/// order mark included): 400.
pub fn parse_body(content_type: Option<&str>, bytes: &[u8]) -> Result<Option<Value>, HttpError> {
    if bytes.is_empty() {
        return Ok(None);
    }
    let kind = content_type
        .unwrap_or("")
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    if kind != "application/json" {
        return Err(HttpError::new(
            415,
            "unsupported_media_type",
            "send the body as application/json",
        ));
    }
    serde_json::from_slice(bytes)
        .map(Some)
        .map_err(|_| HttpError::new(400, "invalid_json", "the body is not valid JSON"))
}

pub fn object_body(body: Option<Value>, required: bool) -> Result<Map<String, Value>, HttpError> {
    match body {
        None if !required => Ok(Map::new()),
        Some(Value::Object(map)) => Ok(map),
        _ => Err(HttpError::new(
            400,
            "invalid_body",
            "the body must be a JSON object",
        )),
    }
}

pub const THINKING_LEVELS: [&str; 7] = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];

/// A message as a route took it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Incoming {
    pub id: String,
    pub text: String,
    pub thinking: Option<String>,
    /// The page context it carries, as the gateway took it (`context_of`).
    pub context: Option<Map<String, Value>>,
}

/// A message's `thinking`: absent, or one of the levels. Anything else is refused, never ignored.
pub fn thinking_of(body: &Map<String, Value>) -> Result<Option<String>, HttpError> {
    match body.get("thinking") {
        None => Ok(None),
        Some(Value::String(level)) if THINKING_LEVELS.contains(&level.as_str()) => {
            Ok(Some(level.clone()))
        }
        Some(_) => Err(HttpError::new(
            400,
            "invalid_thinking",
            format!("\"thinking\" must be one of {}", THINKING_LEVELS.join(", ")),
        )),
    }
}

/// The message in `body[field]`: a non-blank string of at most `max_chars` (UTF-16 units, as
/// the other gateways count), with its id (the body's, or `new_id()`).
pub fn message_of(
    body: &Map<String, Value>,
    field: &str,
    max_chars: usize,
    new_id: impl FnOnce() -> String,
) -> Result<Incoming, HttpError> {
    let text = match body.get(field) {
        Some(Value::String(text)) if !text.trim().is_empty() => text.clone(),
        _ => {
            return Err(HttpError::new(
                400,
                "invalid_message",
                format!("\"{field}\" must be a non-empty string"),
            ));
        }
    };
    if text.encode_utf16().count() > max_chars {
        return Err(HttpError::new(
            413,
            "message_too_long",
            format!("a message is limited to {max_chars} characters"),
        ));
    }
    let id = match body.get("id") {
        None => new_id(),
        Some(Value::String(id)) if is_id(id) => id.clone(),
        Some(_) => {
            return Err(HttpError::new(
                400,
                "invalid_id",
                "\"id\" must match ^[A-Za-z0-9_-]{1,64}$",
            ));
        }
    };
    Ok(Incoming {
        id,
        text,
        thinking: thinking_of(body)?,
        context: None,
    })
}

/// A message's `steer`: absent or a boolean.
pub fn steer_of(body: &Map<String, Value>) -> Result<bool, HttpError> {
    match body.get("steer") {
        None | Some(Value::Bool(false)) => Ok(false),
        Some(Value::Bool(true)) => Ok(true),
        Some(_) => Err(HttpError::new(
            400,
            "invalid_steer",
            "\"steer\" must be a boolean",
        )),
    }
}

// ── the bearer check ─────────────────────────────────────────────────────

/// Equal bytes, compared in a time that depends on the length only (`subtle`'s comparison:
/// no branch on the bytes, and written so the compiler does not put one back).
pub fn constant_time_equal(a: &[u8], b: &[u8]) -> bool {
    a.ct_eq(b).into()
}

static BEARER: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^Bearer[ ]+([^ ]+)[ ]*$").unwrap());

/// The token of an `Authorization: Bearer <token>` header, or `None` when it is not one.
pub fn bearer_token(header: &str) -> Option<String> {
    BEARER
        .captures(header)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string())
}

/// `Authorization: Bearer <token>` against every configured token (more than one: rotation).
/// The SHA-256 digests make the comparison independent of the tokens' lengths; every token is
/// compared, so the time does not tell which one matched either.
pub struct BearerCheck(Vec<[u8; 32]>);

impl BearerCheck {
    pub fn new(tokens: &[String]) -> Self {
        BearerCheck(
            tokens
                .iter()
                .map(|t| Sha256::digest(t.as_bytes()).into())
                .collect(),
        )
    }

    pub fn check(&self, header: Option<&str>) -> bool {
        let given = header.and_then(|h| BEARER.captures(h));
        let token = given
            .as_ref()
            .and_then(|c| c.get(1))
            .map_or("", |m| m.as_str());
        let digest: [u8; 32] = Sha256::digest(token.as_bytes()).into();
        // Every token is compared, and the results are joined without a branch.
        let mut ok = Choice::from(0);
        for known in &self.0 {
            ok |= known.ct_eq(&digest);
        }
        given.is_some() && bool::from(ok)
    }
}

// ── the cursor ───────────────────────────────────────────────────────────

/// `<turn>:<attempt>:<seq>`: where an event is in a session's stream. Ordered as a tuple.
pub type Cursor = (u32, u32, u32);

pub const CURSOR_PART_MAX: u32 = 2_147_483_647;
pub const CURSOR_MAX_CHARS: usize = 40;
/// The attempt slot of `turn.started` (before every attempt) and of `turn.ended` (after).
pub const TURN_START_ATTEMPT: u32 = 0;
pub const TURN_END_ATTEMPT: u32 = CURSOR_PART_MAX;

pub fn format_cursor(c: Cursor) -> String {
    format!("{}:{}:{}", c.0, c.1, c.2)
}

/// The cursor a client sent (`Last-Event-ID`, `?after=`). Absent or blank: the start.
pub fn parse_cursor(raw: Option<&str>) -> Result<Cursor, String> {
    let text = raw.unwrap_or("").trim();
    if text.is_empty() {
        return Ok((0, 0, 0));
    }
    if text.chars().count() > CURSOR_MAX_CHARS {
        return Err(format!("a cursor is at most {CURSOR_MAX_CHARS} characters"));
    }
    let shape = "a cursor is <turn>:<attempt>:<seq>, three non-negative integers";
    let parts: Vec<&str> = text.split(':').collect();
    let well_formed = |p: &&str| {
        (1..=10).contains(&p.len())
            && p.bytes().all(|b| b.is_ascii_digit())
            && (*p == "0" || !p.starts_with('0'))
    };
    if parts.len() != 3 || !parts.iter().all(well_formed) {
        return Err(shape.into());
    }
    let mut out = [0u32; 3];
    for (i, p) in parts.iter().enumerate() {
        match p.parse::<u64>() {
            Ok(n) if n <= u64::from(CURSOR_PART_MAX) => out[i] = n as u32,
            _ => {
                return Err(format!(
                    "each part of a cursor is at most {CURSOR_PART_MAX}"
                ));
            }
        }
    }
    Ok((out[0], out[1], out[2]))
}

// ── answers ──────────────────────────────────────────────────────────────

/// What a turn can wait for a person on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ParkedKind {
    Approval,
    Tool,
}

impl ParkedKind {
    pub fn as_str(self) -> &'static str {
        match self {
            ParkedKind::Approval => "approval",
            ParkedKind::Tool => "tool",
        }
    }
}

pub const ANSWER_REASON_CHARS: usize = 2_000;
pub const ANSWER_ERROR_CHARS: usize = 4_000;
pub const ANSWER_OUTPUT_CHARS: usize = 1_000_000;
pub const ANSWER_OUTPUT_DEPTH: usize = 64;

fn chars(text: &str) -> usize {
    text.encode_utf16().count()
}

fn too_deep(v: &Value, depth: usize) -> bool {
    if depth > ANSWER_OUTPUT_DEPTH {
        return true;
    }
    match v {
        Value::Array(a) => a.iter().any(|x| too_deep(x, depth + 1)),
        Value::Object(o) => o.values().any(|x| too_deep(x, depth + 1)),
        _ => false,
    }
}

/// The kind an answer's shape says it is for (an answer held before its item is on record).
pub fn answer_kind_of(value: &Map<String, Value>) -> Option<ParkedKind> {
    if value.contains_key("approved") {
        Some(ParkedKind::Approval)
    } else if value.contains_key("output") || value.contains_key("error") {
        Some(ParkedKind::Tool)
    } else {
        None
    }
}

/// What is wrong with `value` as the answer to an item of `kind`, or `None`.
pub fn answer_problem(kind: ParkedKind, a: &Map<String, Value>) -> Option<String> {
    match kind {
        ParkedKind::Approval => {
            let shape = "an approval is { \"approved\": true | false, \"reason\"?: \"...\" }";
            if a.contains_key("remember") {
                return Some(format!(
                    "{shape}: \"remember\" is not supported here (every call is decided on its own)"
                ));
            }
            if !matches!(a.get("approved"), Some(Value::Bool(_)))
                || a.keys().any(|k| k != "approved" && k != "reason")
            {
                return Some(shape.into());
            }
            match a.get("reason") {
                None => None,
                Some(Value::String(r)) if chars(r) > ANSWER_REASON_CHARS => Some(format!(
                    "\"reason\" is limited to {ANSWER_REASON_CHARS} characters"
                )),
                Some(Value::String(_)) => None,
                Some(_) => Some(shape.into()),
            }
        }
        ParkedKind::Tool => {
            let shape =
                "a tool result is { \"output\": <JSON> } or { \"error\": \"<what failed>\" }";
            if a.len() != 1 {
                return Some(shape.into());
            }
            if let Some(error) = a.get("error") {
                return match error {
                    Value::String(e) if e.trim().is_empty() => Some(shape.into()),
                    Value::String(e) if chars(e) > ANSWER_ERROR_CHARS => Some(format!(
                        "\"error\" is limited to {ANSWER_ERROR_CHARS} characters"
                    )),
                    Value::String(_) => None,
                    _ => Some(shape.into()),
                };
            }
            let Some(output) = a.get("output") else {
                return Some(shape.into());
            };
            if too_deep(output, 0) {
                return Some(format!(
                    "{shape}: its output is not usable (it is nested deeper than {ANSWER_OUTPUT_DEPTH} levels)"
                ));
            }
            let size = chars(&output.to_string());
            (size > ANSWER_OUTPUT_CHARS).then(|| {
                format!(
                    "\"output\" is limited to {ANSWER_OUTPUT_CHARS} characters as JSON (got {size})"
                )
            })
        }
    }
}

// ── where the server may listen ──────────────────────────────────────────

/// A gateway without a bearer token answers anyone who can reach it: it may listen on a
/// loopback address only.
pub fn check_bind(ip: std::net::IpAddr, has_token: bool) -> Result<(), String> {
    if ip.is_loopback() || has_token {
        Ok(())
    } else {
        Err(format!(
            "refusing to listen on {ip} without a bearer token: a gateway with no auth listens on loopback only"
        ))
    }
}
