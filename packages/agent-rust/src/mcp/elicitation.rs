//! MCP elicitation (`mcp/elicitation.ts`, by way of the Dart port's `mcp/elicitation.dart`): a
//! server asks the user for input in the middle of a tool call, the HOST answers through a
//! callback, and the call goes on. The limits, what a request must look like before a host sees
//! it, what an answer must look like before a server sees it, the one function that asks, and
//! the two ways a tool call with questions is driven (`elicitation/create` requests on the 2025
//! revisions, `input_required` results on 2026-07-28). The same caps, rules and sentences.
//!
//! A consent boundary. The server's text is third-party data: cleaned and capped here, shown only
//! to the host's callback and in the `mcp.elicitation-requested` event, never put into a prompt.
//! The answer goes to the server that asked and nowhere else: nothing here logs, emits or returns
//! a value the user entered - events and errors carry field NAMES only. A link (URL mode) is
//! only handed to the host: nothing here fetches or opens it.

use crate::events::{AgentEvent, SubagentRef};
use crate::loop_types::PlanStep;
use crate::mcp::transport::{McpError, McpLog};
use crate::tools::wait_clock::WaitClock;
use crate::util::{len16, random_uuid, take16};
use futures::future::BoxFuture;
use regex::Regex;
use serde::Serialize;
use serde_json::{Map, Value, json};
use std::num::NonZeroU32;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;
use tokio_util::sync::CancellationToken;

type Json = Map<String, Value>;

// ── limits ───────────────────────────────────────────────────────────────

pub const MCP_ELICITATION_TIMEOUT_MS: u64 = 300_000;
pub const MCP_ELICITATION_TIMEOUT_MAX_MS: u64 = 2_147_483_647;
pub const MCP_ELICITATION_MAX_PER_TOOL_CALL: u32 = 5;
pub const MCP_ELICITATION_MAX_PER_RUN: u32 = 20;
pub const MCP_ELICITATION_MESSAGE_MAX_CHARS: usize = 2000;
pub const MCP_ELICITATION_LABEL_MAX_CHARS: usize = 200;
pub const MCP_ELICITATION_DESCRIPTION_MAX_CHARS: usize = 500;
pub const MCP_ELICITATION_MAX_FIELDS: usize = 50;
pub const MCP_ELICITATION_MAX_OPTIONS: usize = 100;
pub const MCP_ELICITATION_NAME_MAX_CHARS: usize = 200;
pub const MCP_ELICITATION_URL_MAX_CHARS: usize = 2048;
pub const MCP_ELICITATION_VALUE_MAX_CHARS: usize = 10_000;
pub const MCP_ELICITATION_TRUNCATED: &str = "... [truncated]";
pub const MCP_INPUT_REQUIRED_MAX_ROUNDS: usize = 10;
pub const MCP_INPUT_REQUIRED_PACING_MS: u64 = 250;
pub const MCP_TOOL_CALL_TIMEOUT_MS: u64 = 60_000;

// ── types ────────────────────────────────────────────────────────────────

/// How a server asks: a form to fill in, or a link to open.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum McpElicitationMode {
    Form,
    Url,
}

impl McpElicitationMode {
    pub fn as_str(self) -> &'static str {
        match self {
            McpElicitationMode::Form => "form",
            McpElicitationMode::Url => "url",
        }
    }
}

/// What the host's callback is given. Every string in it is third-party text.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpElicitationRequest {
    pub id: String,
    pub server: String,
    /// The tool as the model called it.
    pub tool: String,
    pub mode: McpElicitationMode,
    pub message: String,
    /// Form mode: the form after [`normalize_mcp_elicitation_schema`] - `{ type: 'object',
    /// properties, required? }`, each field of the flat subset.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub requested_schema: Option<Value>,
    /// URL mode: the link, only handed over - nothing here fetches or opens it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub elicitation_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub run_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subagent: Option<SubagentRef>,
}

/// The host's answer: `Accept` with the form's values (form mode) or nothing (URL mode),
/// `Decline`, or `Cancel`. A decline or a cancel is a real answer: it goes to the server as it
/// is, and the call goes on.
#[derive(Debug, Clone, PartialEq)]
pub enum McpElicitationResult {
    Accept(Option<Value>),
    Decline,
    Cancel,
}

/// `on_elicitation`: the host decides, never the model. The token is cancelled when the answer
/// is no longer wanted (the run stopped, the time ran out). An `Err` is the host failing to ask:
/// the question is cancelled and the call fails, naming only the kind of the error.
pub type McpElicitationHandler = Arc<
    dyn Fn(
            McpElicitationRequest,
            CancellationToken,
        ) -> BoxFuture<'static, crate::error::Result<McpElicitationResult>>
        + Send
        + Sync,
>;

/// The `elicitation` settings beside `on_elicitation`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct McpElicitationOptions {
    /// Default 300 000. `0` (or more than 2^31 - 1) = no limit of its own.
    pub timeout_ms: Option<u64>,
    /// Default 5.
    pub max_per_tool_call: Option<NonZeroU32>,
    /// Default 20.
    pub max_per_run: Option<NonZeroU32>,
    /// Also accept URL mode (a link to open). Default false: only forms are declared.
    pub url: bool,
    /// Let a helper's call ask too. Default false: its question is cancelled unasked.
    pub subagents: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct McpResolvedElicitationOptions {
    /// 0 = no limit.
    pub timeout_ms: u64,
    pub max_per_tool_call: u32,
    pub max_per_run: u32,
    pub url: bool,
    pub subagents: bool,
}

/// The settings with their defaults.
pub fn resolve_mcp_elicitation_options(
    raw: Option<&McpElicitationOptions>,
) -> McpResolvedElicitationOptions {
    let timeout = raw
        .and_then(|r| r.timeout_ms)
        .unwrap_or(MCP_ELICITATION_TIMEOUT_MS);
    McpResolvedElicitationOptions {
        timeout_ms: if timeout > MCP_ELICITATION_TIMEOUT_MAX_MS {
            0
        } else {
            timeout
        },
        max_per_tool_call: raw
            .and_then(|r| r.max_per_tool_call)
            .map_or(MCP_ELICITATION_MAX_PER_TOOL_CALL, NonZeroU32::get),
        max_per_run: raw
            .and_then(|r| r.max_per_run)
            .map_or(MCP_ELICITATION_MAX_PER_RUN, NonZeroU32::get),
        url: raw.is_some_and(|r| r.url),
        subagents: raw.is_some_and(|r| r.subagents),
    }
}

/// The `elicitation` capability a client with a handler declares.
pub fn mcp_elicitation_capability(options: &McpResolvedElicitationOptions) -> Value {
    if options.url {
        json!({"form": {}, "url": {}})
    } else {
        json!({"form": {}})
    }
}

// ── the request, before a host sees it ───────────────────────────────────

static INVISIBLE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"[\x{00}-\x{08}\x{0B}-\x{1F}\x{7F}-\x{9F}\x{200B}-\x{200F}\x{202A}-\x{202E}\x{2060}-\x{2069}\x{FEFF}]",
    )
    .unwrap()
});
static CRLF: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\r\n?").unwrap());
static SPACES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+").unwrap());

/// Third-party text as a host may show it: a string, invisible characters removed, capped.
pub fn clean_mcp_elicitation_text(raw: Option<&Value>, max: usize) -> String {
    let Some(raw) = raw.and_then(Value::as_str) else {
        return String::new();
    };
    let text = CRLF.replace_all(raw, "\n");
    let text = INVISIBLE.replace_all(&text, "");
    let text = text.trim();
    if len16(text) > max {
        format!("{}{MCP_ELICITATION_TRUNCATED}", take16(text, max))
    } else {
        text.to_string()
    }
}

fn clean_str(raw: &str, max: usize) -> String {
    clean_mcp_elicitation_text(Some(&Value::String(raw.to_string())), max)
}

fn is_verbatim(v: Option<&Value>) -> bool {
    v.and_then(Value::as_str).is_some_and(|s| {
        !s.is_empty()
            && len16(s) <= MCP_ELICITATION_NAME_MAX_CHARS
            && !INVISIBLE.is_match(s)
            && !s.contains(['\r', '\n', '\t'])
    })
}

const UNSAFE_NAMES: [&str; 3] = ["__proto__", "constructor", "prototype"];

fn field_label(name: &str) -> String {
    let clean = clean_str(name, 64);
    Value::String(SPACES.replace_all(&clean, " ").into_owned()).to_string()
}

fn label(raw: Option<&Value>, max: usize) -> Option<String> {
    Some(clean_mcp_elicitation_text(raw, max)).filter(|t| !t.is_empty())
}

/// `Ok(None)`: absent; `Err(())`: not a whole number >= 0.
fn count(src: &Json, key: &str) -> Result<Option<u64>, ()> {
    match src.get(key) {
        None => Ok(None),
        Some(v) => match v.as_f64() {
            Some(n) if n >= 0.0 && n.fract() == 0.0 && n <= 9e15 => Ok(Some(n as u64)),
            _ => Err(()),
        },
    }
}

fn plain_options(raw: Option<&Value>) -> Option<Vec<String>> {
    let list = raw?.as_array()?;
    if list.is_empty()
        || list.len() > MCP_ELICITATION_MAX_OPTIONS
        || !list.iter().all(|o| is_verbatim(Some(o)))
    {
        return None;
    }
    Some(
        list.iter()
            .map(|o| o.as_str().unwrap_or_default().to_string())
            .collect(),
    )
}

fn titled_options(raw: Option<&Value>) -> Option<Vec<Value>> {
    let list = raw?.as_array()?;
    if list.is_empty() || list.len() > MCP_ELICITATION_MAX_OPTIONS {
        return None;
    }
    let mut out = vec![];
    for o in list {
        let o = o.as_object()?;
        if !is_verbatim(o.get("const")) {
            return None;
        }
        let value = o["const"].as_str().unwrap_or_default();
        let title = label(o.get("title"), MCP_ELICITATION_LABEL_MAX_CHARS)
            .unwrap_or_else(|| value.to_string());
        out.push(json!({"const": value, "title": title}));
    }
    Some(out)
}

const FORMATS: [&str; 4] = ["email", "uri", "date", "date-time"];

fn js_type_of(v: Option<&Value>) -> &'static str {
    match v {
        None | Some(Value::Null) => "undefined",
        Some(Value::Bool(_)) => "boolean",
        Some(Value::Number(_)) => "number",
        Some(Value::String(_)) => "string",
        _ => "object",
    }
}

fn normalize_field(name: &str, raw_field: &Value) -> Result<Json, String> {
    let at = format!("field {}", field_label(name));
    let Some(raw) = raw_field.as_object() else {
        return Err(format!("{at} is not a schema"));
    };
    let kind = raw.get("type").and_then(Value::as_str).unwrap_or_default();
    if !["string", "number", "integer", "boolean", "array"].contains(&kind) {
        let shown = match raw.get("type") {
            Some(Value::String(s)) => s.as_str(),
            other => js_type_of(other),
        };
        return Err(format!(
            "{at} has an unsupported type ({}); a form may hold only strings, numbers, booleans and selects",
            clean_str(shown, 20)
        ));
    }
    if raw.contains_key("properties") || raw.contains_key("additionalProperties") {
        return Err(format!("{at} is a nested object; a form is flat"));
    }
    let mut field = Json::new();
    field.insert("type".into(), json!(kind));
    if let Some(title) = label(raw.get("title"), MCP_ELICITATION_LABEL_MAX_CHARS) {
        field.insert("title".into(), json!(title));
    }
    if let Some(d) = label(
        raw.get("description"),
        MCP_ELICITATION_DESCRIPTION_MAX_CHARS,
    ) {
        field.insert("description".into(), json!(d));
    }
    match kind {
        "string" => {
            if raw.contains_key("enum") && raw.contains_key("oneOf") {
                return Err(format!("{at} has both \"enum\" and \"oneOf\""));
            }
            if raw.contains_key("enum") {
                let options = plain_options(raw.get("enum"))
                    .ok_or_else(|| format!("{at} has options that cannot be shown"))?;
                if let Some(names) = raw.get("enumNames").and_then(Value::as_array)
                    && names.len() == options.len()
                {
                    let names: Vec<String> = names
                        .iter()
                        .zip(&options)
                        .map(|(n, o)| {
                            label(Some(n), MCP_ELICITATION_LABEL_MAX_CHARS)
                                .unwrap_or_else(|| o.clone())
                        })
                        .collect();
                    field.insert("enum".into(), json!(options));
                    field.insert("enumNames".into(), json!(names));
                } else {
                    field.insert("enum".into(), json!(options));
                }
            } else if raw.contains_key("oneOf") {
                let options = titled_options(raw.get("oneOf"))
                    .ok_or_else(|| format!("{at} has options that cannot be shown"))?;
                field.insert("oneOf".into(), Value::Array(options));
            } else {
                let (Ok(min), Ok(max)) = (count(raw, "minLength"), count(raw, "maxLength")) else {
                    return Err(format!(
                        "{at} has a length limit that is not a whole number"
                    ));
                };
                if let Some(min) = min {
                    field.insert("minLength".into(), json!(min));
                }
                if let Some(max) = max {
                    field.insert("maxLength".into(), json!(max));
                }
                if let Some(f) = raw.get("format") {
                    match f.as_str().filter(|f| FORMATS.contains(f)) {
                        Some(f) => field.insert("format".into(), json!(f)),
                        None => return Err(format!("{at} has an unsupported format")),
                    };
                }
            }
        }
        "number" | "integer" => {
            for key in ["minimum", "maximum"] {
                let Some(bound) = raw.get(key) else { continue };
                if !bound.is_number() {
                    return Err(format!("{at} has a bound that is not a number"));
                }
                field.insert(key.into(), bound.clone());
            }
        }
        "array" => {
            let flat = || format!("{at} is a list of something other than options; a form is flat");
            let Some(items) = raw
                .get("items")
                .and_then(Value::as_object)
                .filter(|i| !i.contains_key("properties"))
            else {
                return Err(flat());
            };
            if items.contains_key("enum") && !items.contains_key("anyOf") {
                let options = plain_options(items.get("enum"))
                    .filter(|_| items.get("type").is_none_or(|t| t == "string"))
                    .ok_or_else(|| format!("{at} has options that cannot be shown"))?;
                field.insert("items".into(), json!({"type": "string", "enum": options}));
            } else if items.contains_key("anyOf") && !items.contains_key("enum") {
                let options = titled_options(items.get("anyOf"))
                    .ok_or_else(|| format!("{at} has options that cannot be shown"))?;
                field.insert("items".into(), json!({"anyOf": options}));
            } else {
                return Err(flat());
            }
            let (Ok(min), Ok(max)) = (count(raw, "minItems"), count(raw, "maxItems")) else {
                return Err(format!("{at} has a size limit that is not a whole number"));
            };
            if let Some(min) = min {
                field.insert("minItems".into(), json!(min));
            }
            if let Some(max) = max {
                field.insert("maxItems".into(), json!(max));
            }
        }
        _ => {}
    }
    // A default the field itself would refuse is left out, not shown.
    if let Some(d) = raw.get("default").filter(|d| !d.is_null())
        && check_mcp_elicitation_value(name, &field, d).is_none()
    {
        field.insert("default".into(), d.clone());
    }
    Ok(field)
}

/// The form a server asked for, reduced to what a form may be (a flat object of strings,
/// numbers, booleans and selects), or refused with a reason.
pub fn normalize_mcp_elicitation_schema(raw: Option<&Value>) -> Result<Value, String> {
    let not_a_form = "the form is not an object with properties";
    let raw = raw
        .and_then(Value::as_object)
        .filter(|r| r.get("type").and_then(Value::as_str) == Some("object"))
        .ok_or(not_a_form)?;
    let props = raw
        .get("properties")
        .and_then(Value::as_object)
        .ok_or(not_a_form)?;
    if props.len() > MCP_ELICITATION_MAX_FIELDS {
        return Err(format!(
            "the form has more than {MCP_ELICITATION_MAX_FIELDS} fields"
        ));
    }
    let mut properties = Json::new();
    for (name, field) in props {
        if !is_verbatim(Some(&json!(name))) || UNSAFE_NAMES.contains(&name.as_str()) {
            return Err(format!(
                "the form has a field name that cannot be used ({})",
                field_label(name)
            ));
        }
        properties.insert(name.clone(), Value::Object(normalize_field(name, field)?));
    }
    let mut required: Vec<String> = vec![];
    if let Some(req) = raw.get("required") {
        let req = req
            .as_array()
            .ok_or("the form's \"required\" is not a list")?;
        for name in req {
            let name = name
                .as_str()
                .filter(|n| properties.contains_key(*n))
                .ok_or("the form requires a field it does not have")?;
            if !required.iter().any(|r| r == name) {
                required.push(name.to_string());
            }
        }
    }
    let mut schema = Json::new();
    schema.insert("type".into(), json!("object"));
    schema.insert("properties".into(), Value::Object(properties));
    if !required.is_empty() {
        schema.insert("required".into(), json!(required));
    }
    Ok(Value::Object(schema))
}

const LOOPBACK_HOSTS: [&str; 4] = ["localhost", "127.0.0.1", "[::1]", "::1"];

/// A link a server wants the user to open, or why it is refused: https (http on a loopback
/// host), no credentials, nothing invisible. Never fetched or opened here.
pub fn check_mcp_elicitation_url(raw: Option<&Value>) -> Result<String, String> {
    let raw = raw
        .and_then(Value::as_str)
        .filter(|r| !r.is_empty() && len16(r) <= MCP_ELICITATION_URL_MAX_CHARS)
        .ok_or("the link is missing or too long")?;
    if INVISIBLE.is_match(raw) || raw.chars().any(char::is_whitespace) {
        return Err("the link contains characters that cannot be shown".into());
    }
    let parsed = url::Url::parse(raw)
        .ok()
        .filter(|u| u.host_str().is_some_and(|h| !h.is_empty()))
        .ok_or("the link is not a valid URL")?;
    let host = parsed.host_str().unwrap_or_default();
    if parsed.scheme() != "https" && !(parsed.scheme() == "http" && LOOPBACK_HOSTS.contains(&host))
    {
        return Err("only https links are accepted (http on a loopback host)".into());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("the link carries credentials".into());
    }
    Ok(parsed.to_string())
}

enum Parsed {
    Form {
        message: String,
        schema: Value,
    },
    Url {
        message: String,
        url: String,
        elicitation_id: Option<String>,
    },
}

fn parse_params(
    params: Option<&Value>,
    options: &McpResolvedElicitationOptions,
) -> Result<Parsed, (&'static str, String)> {
    let bad = |reason: &'static str, detail: &str| Err((reason, detail.to_string()));
    let Some(params) = params.and_then(Value::as_object) else {
        return bad("invalid-request", "the request has no parameters");
    };
    let mode = match params.get("mode") {
        None | Some(Value::Null) => "form",
        Some(Value::String(m)) if m == "form" || m == "url" => m.as_str(),
        _ => return bad("unsupported-mode", "the mode is neither form nor url"),
    };
    if !params.get("message").is_some_and(Value::is_string) {
        return bad("invalid-request", "the request has no message");
    }
    let message =
        clean_mcp_elicitation_text(params.get("message"), MCP_ELICITATION_MESSAGE_MAX_CHARS);
    if mode == "url" {
        if !options.url {
            return bad(
                "unsupported-mode",
                "URL mode was not offered (elicitation.url)",
            );
        }
        let url = check_mcp_elicitation_url(params.get("url")).map_err(|d| ("insecure-url", d))?;
        return Ok(Parsed::Url {
            message,
            url,
            elicitation_id: label(params.get("elicitationId"), MCP_ELICITATION_NAME_MAX_CHARS),
        });
    }
    let schema = normalize_mcp_elicitation_schema(params.get("requestedSchema"))
        .map_err(|d| ("unsupported-schema", d))?;
    Ok(Parsed::Form { message, schema })
}

// ── the answer, before a server sees it ──────────────────────────────────

fn strings(v: Option<&Value>) -> Option<Vec<&str>> {
    Some(v?.as_array()?.iter().filter_map(Value::as_str).collect())
}

fn consts(v: Option<&Value>) -> Option<Vec<&str>> {
    Some(
        v?.as_array()?
            .iter()
            .filter_map(|o| o.get("const").and_then(Value::as_str))
            .collect(),
    )
}

static EMAIL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[^@\s]+@[^@\s]+$").unwrap());
static DATE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(\d{4})-(\d{2})-(\d{2})$").unwrap());
static DATE_TIME: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})?$",
    )
    .unwrap()
});

fn in_range(c: &regex::Captures<'_>, group: usize, min: u32, max: u32) -> bool {
    c.get(group)
        .is_none_or(|m| m.as_str().parse().is_ok_and(|n: u32| n >= min && n <= max))
}

fn valid_format(format: Option<&str>, value: &str) -> bool {
    match format {
        Some("email") => EMAIL.is_match(value),
        Some("uri") => url::Url::parse(value).is_ok(),
        Some("date") => DATE
            .captures(value)
            .is_some_and(|c| in_range(&c, 2, 1, 12) && in_range(&c, 3, 1, 31)),
        Some("date-time") => DATE_TIME.captures(value).is_some_and(|c| {
            in_range(&c, 2, 1, 12)
                && in_range(&c, 3, 1, 31)
                && in_range(&c, 4, 0, 23)
                && in_range(&c, 5, 0, 59)
                && in_range(&c, 6, 0, 59)
        }),
        _ => true,
    }
}

/// Why a value does not fit its (normalized) field, or `None` when it does. Never quotes the
/// value.
pub fn check_mcp_elicitation_value(name: &str, field: &Json, value: &Value) -> Option<String> {
    let at = format!("field {}", field_label(name));
    let num = |key: &str| field.get(key).and_then(Value::as_f64);
    match field.get("type").and_then(Value::as_str) {
        Some("string") => {
            let Some(text) = value.as_str() else {
                return Some(format!("{at} must be a text"));
            };
            if let Some(options) = strings(field.get("enum")).or_else(|| consts(field.get("oneOf")))
            {
                return (!options.contains(&text))
                    .then(|| format!("{at} is not one of the options"));
            }
            let length = len16(text) as f64;
            if length > num("maxLength").unwrap_or(MCP_ELICITATION_VALUE_MAX_CHARS as f64) {
                return Some(format!("{at} is too long"));
            }
            if num("minLength").is_some_and(|min| length < min) {
                return Some(format!("{at} is too short"));
            }
            let format = field.get("format").and_then(Value::as_str);
            (!valid_format(format, text))
                .then(|| format!("{at} is not a valid {}", format.unwrap_or("text")))
        }
        Some(kind @ ("number" | "integer")) => {
            let Some(n) = value.as_f64().filter(|_| value.is_number()) else {
                return Some(format!("{at} must be a number"));
            };
            if kind == "integer" && n.fract() != 0.0 {
                return Some(format!("{at} must be a whole number"));
            }
            if num("minimum").is_some_and(|min| n < min) {
                return Some(format!("{at} is below the minimum"));
            }
            num("maximum")
                .is_some_and(|max| n > max)
                .then(|| format!("{at} is above the maximum"))
        }
        Some("boolean") => (!value.is_boolean()).then(|| format!("{at} must be true or false")),
        Some("array") => {
            let items = field.get("items");
            let options = strings(items.and_then(|i| i.get("enum")))
                .or_else(|| consts(items.and_then(|i| i.get("anyOf"))))
                .unwrap_or_default();
            let Some(list) = value.as_array().filter(|l| l.iter().all(Value::is_string)) else {
                return Some(format!("{at} must be a list of options"));
            };
            if !list
                .iter()
                .all(|i| options.contains(&i.as_str().unwrap_or_default()))
            {
                return Some(format!(
                    "{at} holds something that is not one of the options"
                ));
            }
            let size = list.len() as f64;
            if num("minItems").is_some_and(|min| size < min) {
                return Some(format!("{at} has too few selected"));
            }
            (num("maxItems").is_some_and(|max| size > max)
                || list.len() > MCP_ELICITATION_MAX_OPTIONS)
                .then(|| format!("{at} has too many selected"))
        }
        _ => None,
    }
}

/// An accepted form checked against the schema it answers: every value of its field's type and
/// within its limits, every required field there, NO field the form did not ask for. A fresh
/// object of the form's own fields; a refusal names the field and the rule, never the value.
pub fn validate_mcp_elicitation_content(
    schema: &Value,
    content: Option<&Value>,
) -> Result<Json, String> {
    let empty = Json::new();
    let given = match content {
        None | Some(Value::Null) => &empty,
        Some(Value::Object(o)) => o,
        Some(_) => return Err("the answer is not an object of field values".into()),
    };
    let properties = schema
        .get("properties")
        .and_then(Value::as_object)
        .unwrap_or(&empty);
    if let Some(name) = given.keys().find(|k| !properties.contains_key(*k)) {
        return Err(format!("{} is not a field of the form", field_label(name)));
    }
    let required = strings(schema.get("required")).unwrap_or_default();
    let mut value = Json::new();
    for (name, field) in properties {
        let Some(answered) = given.get(name).filter(|v| !v.is_null()) else {
            if required.contains(&name.as_str()) {
                return Err(format!("field {} is required", field_label(name)));
            }
            continue;
        };
        let field = field.as_object().unwrap_or(&empty);
        if let Some(problem) = check_mcp_elicitation_value(name, field, answered) {
            return Err(problem);
        }
        value.insert(name.clone(), answered.clone());
    }
    Ok(value)
}

// ── asking ───────────────────────────────────────────────────────────────

/// One tool call, as far as its questions are concerned.
pub struct McpElicitationCall {
    pub server: String,
    /// The tool as the model called it.
    pub tool: String,
    /// Cancelled when the call is over for its caller (the run stopped, the call's own time
    /// ran out).
    pub cancel: CancellationToken,
    pub emit: Option<Arc<dyn Fn(AgentEvent) + Send + Sync>>,
    pub run_id: Option<String>,
    pub step: Option<PlanStep>,
    pub subagent: Option<SubagentRef>,
    /// The questions asked in this run so far (one count per run the host started).
    pub run: Arc<AtomicU32>,
    /// The run's clock: it stands still while a person is asked.
    pub clock: Option<Arc<WaitClock>>,
    asked: AtomicU32,
    /// Set by the first answer nobody decided: the call then FAILS with this text.
    failure: Mutex<Option<String>>,
    /// The call's own clock (2025 revisions): it stands still while a person is asked.
    own_clock: Option<Arc<WaitClock>>,
}

impl McpElicitationCall {
    pub fn new(
        server: impl Into<String>,
        tool: impl Into<String>,
        cancel: CancellationToken,
        run: Arc<AtomicU32>,
    ) -> Self {
        McpElicitationCall {
            server: server.into(),
            tool: tool.into(),
            cancel,
            emit: None,
            run_id: None,
            step: None,
            subagent: None,
            run,
            clock: None,
            asked: AtomicU32::new(0),
            failure: Mutex::new(None),
            own_clock: None,
        }
    }

    /// What the call fails with, once one of its questions was answered without the host.
    pub fn failure(&self) -> Option<String> {
        self.failure.lock().unwrap().clone()
    }

    fn fail(&self, text: String) {
        self.failure.lock().unwrap().get_or_insert(text);
    }

    fn emit(&self, event: AgentEvent) {
        if let Some(emit) = &self.emit {
            emit(event)
        }
    }
}

pub struct McpElicitationDeps {
    pub handler: McpElicitationHandler,
    pub options: McpResolvedElicitationOptions,
    pub log: McpLog,
}

/// What a tool call fails with when one of its questions was answered without the host deciding.
pub fn mcp_elicitation_failure(
    tool: &str,
    reason: &str,
    options: &McpResolvedElicitationOptions,
    detail: Option<&str>,
) -> String {
    let why = match reason {
        "unsupported-schema" => format!(
            "the form it sent cannot be shown ({})",
            detail.unwrap_or("unsupported schema")
        ),
        "unsupported-mode" => format!(
            "it asked in a way this client does not offer ({})",
            detail.unwrap_or("unsupported mode")
        ),
        "insecure-url" => format!(
            "the link it sent was refused ({})",
            detail.unwrap_or("not https")
        ),
        "invalid-request" => format!(
            "its request was malformed ({})",
            detail.unwrap_or("invalid")
        ),
        "subagent" => "a helper is not allowed to ask the user (elicitation.subagents); the question was not shown".to_string(),
        "cap-per-call" => format!(
            "it had already asked {} time(s) in this call (elicitation.maxPerToolCall)",
            options.max_per_tool_call
        ),
        "cap-per-run" => format!(
            "{} question(s) were already asked in this run (elicitation.maxPerRun)",
            options.max_per_run
        ),
        "handler-error" => {
            "the host could not ask the user (its elicitation handler failed)".to_string()
        }
        "timeout" => format!(
            "nobody answered within {} ms (elicitation.timeoutMs)",
            options.timeout_ms
        ),
        "invalid-answer" => format!(
            "the answer did not fit the form ({}) and was not sent",
            detail.unwrap_or("invalid")
        ),
        "aborted" => "the run was stopped".to_string(),
        "step-timeout" => {
            "the tool call's time limit ended before the question was answered".to_string()
        }
        "after-failure" => "an earlier question of the same call had already failed".to_string(),
        _ => "no tool call was in progress".to_string(),
    };
    format!(
        "MCP tool \"{tool}\" did not finish: the server asked the user for input, and {why}. The call was not repeated; do not call the tool again only because of this."
    )
}

const DECLINING: [&str; 4] = [
    "unsupported-schema",
    "unsupported-mode",
    "insecure-url",
    "invalid-request",
];

/// A question on its way to a person: when the future that asks is dropped (the step ended)
/// before anybody answered, the event stream still says how it ended.
struct Asking<'a> {
    call: &'a McpElicitationCall,
    id: String,
    open: bool,
}

impl Asking<'_> {
    fn answered(
        &mut self,
        action: &str,
        automatic: bool,
        reason: Option<&str>,
        fields: Option<Vec<String>>,
    ) {
        self.open = false;
        self.call.emit(AgentEvent::McpElicitationAnswered {
            id: self.id.clone(),
            server: self.call.server.clone(),
            tool: self.call.tool.clone(),
            action: action.to_string(),
            automatic,
            reason: reason.map(str::to_string),
            fields,
        });
    }
}

impl Drop for Asking<'_> {
    fn drop(&mut self) {
        if self.open {
            self.answered("cancel", true, Some("aborted"), None);
        }
    }
}

/// Answer one `elicitation/create` on behalf of a tool call: the host's callback only when
/// every guard passes, its answer checked against the form. In every other case the answer is
/// made here and the call's failure is set. An `Err` only when the call's token was cancelled.
/// The wire answer is `{ action, content? }`.
pub async fn answer_mcp_elicitation(
    deps: &McpElicitationDeps,
    call: &McpElicitationCall,
    params: Option<&Value>,
) -> Result<Value, McpError> {
    let options = &deps.options;
    let id = random_uuid();
    let place = format!("[mcp] {}: elicitation during {}", call.server, call.tool);
    let mut asking = Asking {
        call,
        id: id.clone(),
        open: false,
    };
    macro_rules! refuse {
        ($reason:expr, $detail:expr) => {{
            let (reason, detail): (&str, Option<&str>) = ($reason, $detail);
            let action = if DECLINING.contains(&reason) {
                "decline"
            } else {
                "cancel"
            };
            call.fail(mcp_elicitation_failure(
                &call.tool, reason, options, detail,
            ));
            (deps.log)(
                "warn",
                &format!(
                    "{place} answered \"{action}\" automatically - {reason}{}",
                    detail.map(|d| format!(": {d}")).unwrap_or_default()
                ),
            );
            asking.answered(action, true, Some(reason), None);
            return Ok(json!({"action": action}));
        }};
    }

    if call.failure().is_some() {
        refuse!("after-failure", None);
    }
    let parsed = match parse_params(params, options) {
        Ok(p) => p,
        Err((reason, detail)) => refuse!(reason, Some(&detail)),
    };
    if call.subagent.is_some() && !options.subagents {
        refuse!("subagent", None);
    }
    if call.asked.load(Ordering::SeqCst) >= options.max_per_tool_call {
        refuse!("cap-per-call", None);
    }
    if call.run.load(Ordering::SeqCst) >= options.max_per_run {
        refuse!("cap-per-run", None);
    }
    if call.cancel.is_cancelled() {
        asking.answered("cancel", true, Some("aborted"), None);
        return Err(McpError::aborted());
    }
    call.asked.fetch_add(1, Ordering::SeqCst);
    call.run.fetch_add(1, Ordering::SeqCst);

    let (mode, message, schema, url, elicitation_id) = match parsed {
        Parsed::Form { message, schema } => {
            (McpElicitationMode::Form, message, Some(schema), None, None)
        }
        Parsed::Url {
            message,
            url,
            elicitation_id,
        } => (
            McpElicitationMode::Url,
            message,
            None,
            Some(url),
            elicitation_id,
        ),
    };
    let request = McpElicitationRequest {
        id: id.clone(),
        server: call.server.clone(),
        tool: call.tool.clone(),
        mode,
        message,
        requested_schema: schema.clone(),
        url,
        elicitation_id,
        run_id: call.run_id.clone(),
        subagent: call.subagent.clone(),
    };
    asking.open = true;
    call.emit(AgentEvent::McpElicitationRequested {
        id,
        server: request.server.clone(),
        tool: request.tool.clone(),
        mode: mode.as_str().to_string(),
        message: request.message.clone(),
        requested_schema: request.requested_schema.clone(),
        url: request.url.clone(),
        step: call.step.clone(),
        subagent: call.subagent.clone(),
    });

    enum Outcome {
        Answer(crate::error::Result<McpElicitationResult>),
        Timeout,
        Aborted,
    }
    let outcome = {
        // Both clocks stand still while a person is asked; the host's token is cancelled once
        // the answer is no longer wanted, however this ends.
        let _own = call.own_clock.as_ref().map(WaitClock::pause_owned);
        let _run = call.clock.as_ref().map(WaitClock::pause_owned);
        let wanted = CancellationToken::new();
        let _unwanted = wanted.clone().drop_guard();
        let limit = async {
            if options.timeout_ms > 0 {
                tokio::time::sleep(Duration::from_millis(options.timeout_ms)).await
            } else {
                futures::future::pending().await
            }
        };
        tokio::select! {
            biased;
            _ = call.cancel.cancelled() => Outcome::Aborted,
            r = (deps.handler)(request, wanted.clone()) => Outcome::Answer(r),
            _ = limit => Outcome::Timeout,
        }
    };
    let result = match outcome {
        Outcome::Aborted => {
            call.fail(mcp_elicitation_failure(
                &call.tool, "aborted", options, None,
            ));
            asking.answered("cancel", true, Some("aborted"), None);
            return Err(McpError::aborted());
        }
        Outcome::Timeout => refuse!("timeout", None),
        // The handler's message is the host's own text and may quote what the user typed: only
        // the kind of error is said.
        Outcome::Answer(Err(e)) => refuse!("handler-error", Some(e.name())),
        Outcome::Answer(Ok(r)) => r,
    };
    let content = match result {
        McpElicitationResult::Decline => {
            asking.answered("decline", false, None, None);
            return Ok(json!({"action": "decline"}));
        }
        McpElicitationResult::Cancel => {
            asking.answered("cancel", false, None, None);
            return Ok(json!({"action": "cancel"}));
        }
        McpElicitationResult::Accept(content) => content,
    };
    let Some(schema) = schema else {
        asking.answered("accept", false, None, None);
        return Ok(json!({"action": "accept"}));
    };
    match validate_mcp_elicitation_content(&schema, content.as_ref()) {
        Err(why) => refuse!("invalid-answer", Some(&why)),
        Ok(value) => {
            asking.answered("accept", false, None, Some(value.keys().cloned().collect()));
            Ok(json!({"action": "accept", "content": value}))
        }
    }
}

// ── driving a tool call ──────────────────────────────────────────────────

/// One request of a tool call, as the connector sends it.
#[derive(Clone, Default)]
pub struct McpToolCallLeg {
    pub cancel: Option<CancellationToken>,
    /// 2026-07-28, after an `input_required` answer: what to add to the original params.
    pub retry: Option<Json>,
    /// 2025 revisions: the request's own deadline is replaced by the session's pausable one.
    pub own_timeout: bool,
}

pub fn mcp_input_request_unsupported_message(tool_name: &str, method: Option<&str>) -> String {
    format!(
        "MCP tool \"{tool_name}\" did not finish: the server asked for input this client does not provide ({}; only elicitation is answered). The call was not repeated.",
        clean_str(method.unwrap_or("a malformed request"), 60)
    )
}

pub fn mcp_input_required_rounds_message(tool_name: &str) -> String {
    format!(
        "MCP tool \"{tool_name}\" did not finish: the server still asked for input after {MCP_INPUT_REQUIRED_MAX_ROUNDS} rounds. The call was not repeated."
    )
}

pub fn mcp_tool_call_timeout_message(tool_name: &str) -> String {
    format!(
        "MCP tool \"{tool_name}\" timed out after {MCP_TOOL_CALL_TIMEOUT_MS} ms (not counting the time its questions waited for the user)."
    )
}

/// What a session is told of a call.
#[derive(Clone, Default)]
pub struct McpElicitationCallInfo {
    /// The tool's name as the model called it.
    pub tool: String,
    /// Its own name on the server.
    pub tool_name: String,
    pub cancel: Option<CancellationToken>,
    pub emit: Option<Arc<dyn Fn(AgentEvent) + Send + Sync>>,
    pub run_id: Option<String>,
    pub step: Option<PlanStep>,
    pub subagent: Option<SubagentRef>,
    /// The run's count; absent outside a run (the call counts alone).
    pub run: Option<Arc<AtomicU32>>,
    /// The run's clock, stopped while a person is asked.
    pub clock: Option<Arc<WaitClock>>,
}

/// How a session sends one request of a tool call.
pub type McpToolCallSend<'a> =
    &'a (dyn Fn(McpToolCallLeg) -> BoxFuture<'a, Result<Json, McpError>> + Send + Sync);

/// The elicitation side of one connection to one server. On the 2025 revisions the calls run
/// one at a time (a server's question names no call); a call's own clock
/// ([`MCP_TOOL_CALL_TIMEOUT_MS`]) stops while a question waits. On 2026-07-28 each
/// `input_required` is answered and the call sent again with the answers and the server's
/// `requestState`, byte for byte; after an automatic answer nothing is sent again.
pub struct McpElicitationSession {
    server: String,
    deps: McpElicitationDeps,
    current: Mutex<Option<Arc<McpElicitationCall>>>,
    queue: tokio::sync::Mutex<()>,
    /// Whether `elicitation/create` is answered (false: the session is there for the other
    /// requests only, and a server's question is refused like any request not offered).
    elicit: bool,
    /// The other requests this client answers (`sampling/createMessage`, `roots/list`).
    others: Option<McpServerRequests>,
}

/// Where a server's request lands: the call in flight (if any), the clocks that stand still
/// while it is answered, and the token that ends it.
#[derive(Clone, Default)]
pub struct McpServerRequestScope {
    /// The tool as the model called it, when a call is in flight.
    pub tool: Option<String>,
    /// The clocks of the call in flight: the run's, and on 2025 the call's own.
    pub clocks: Vec<Arc<WaitClock>>,
    pub cancel: CancellationToken,
}

/// The answerer of a server's requests besides elicitation: `method`, `params`, the scope -
/// a result, or a JSON-RPC error.
pub type McpServerRequestAnswer = Arc<
    dyn Fn(
            String,
            Option<Value>,
            McpServerRequestScope,
        ) -> BoxFuture<'static, std::result::Result<Value, (i64, String)>>
        + Send
        + Sync,
>;

/// The methods a session answers besides elicitation, and how.
#[derive(Clone)]
pub struct McpServerRequests {
    pub methods: Vec<String>,
    pub answer: McpServerRequestAnswer,
}

/// The text a call fails with when the client refused a server's request inside it
/// (2026-07-28): nothing is sent again.
pub fn mcp_input_request_refused_message(tool_name: &str, method: &str, why: &str) -> String {
    format!(
        "MCP tool \"{tool_name}\" did not finish: the client refused the server's {} ({}). The call was not repeated.",
        clean_str(method, 60),
        clean_str(why, 200)
    )
}

/// Ends the 2025 call in flight when its future is dropped: no question of it is asked later.
struct InFlight<'a> {
    session: &'a McpElicitationSession,
    call: Arc<McpElicitationCall>,
}

impl Drop for InFlight<'_> {
    fn drop(&mut self) {
        self.call.cancel.cancel();
        let mut current = self.session.current.lock().unwrap();
        if current.as_ref().is_some_and(|c| Arc::ptr_eq(c, &self.call)) {
            *current = None;
        }
    }
}

impl McpElicitationSession {
    pub fn new(server: impl Into<String>, deps: McpElicitationDeps) -> Self {
        McpElicitationSession {
            server: server.into(),
            deps,
            current: Mutex::new(None),
            queue: tokio::sync::Mutex::new(()),
            elicit: true,
            others: None,
        }
    }

    /// Answer `others`' methods too; `elicit: false` refuses `elicitation/create` (it is not
    /// declared then).
    pub fn with_server_requests(mut self, elicit: bool, others: Option<McpServerRequests>) -> Self {
        self.elicit = elicit;
        self.others = others;
        self
    }

    /// Whether `elicitation/create` is answered.
    pub fn elicits(&self) -> bool {
        self.elicit
    }

    /// The other requests this session answers.
    pub fn server_requests(&self) -> Option<&McpServerRequests> {
        self.others.as_ref()
    }

    /// The scope of a request that names no call (2025 revisions): the call in flight, whose
    /// clocks stand still while it is answered; with none, `idle` ends it.
    pub fn current_scope(&self, idle: &CancellationToken) -> McpServerRequestScope {
        match self.current.lock().unwrap().clone() {
            Some(call) => McpServerRequestScope {
                tool: Some(call.tool.clone()),
                clocks: call.clock.iter().chain(&call.own_clock).cloned().collect(),
                cancel: call.cancel.clone(),
            },
            None => McpServerRequestScope {
                tool: None,
                clocks: vec![],
                cancel: idle.child_token(),
            },
        }
    }

    pub fn capability(&self) -> Value {
        mcp_elicitation_capability(&self.deps.options)
    }

    fn new_call(
        &self,
        info: &McpElicitationCallInfo,
        cancel: CancellationToken,
    ) -> McpElicitationCall {
        let mut call = McpElicitationCall::new(
            self.server.clone(),
            info.tool.clone(),
            cancel,
            info.run.clone().unwrap_or_default(),
        );
        call.emit = info.emit.clone();
        call.run_id = info.run_id.clone();
        call.step = info.step.clone();
        call.subagent = info.subagent.clone();
        call.clock = info.clock.clone();
        call
    }

    /// 2025 revisions: answer the server's `elicitation/create` for the call in flight.
    pub async fn on_request(&self, params: Option<&Value>) -> Result<Value, McpError> {
        let call = self.current.lock().unwrap().clone();
        let Some(call) = call else {
            (self.deps.log)(
                "warn",
                &format!(
                    "[mcp] {}: the server asked the user for input while no tool call was in progress; cancelled",
                    self.server
                ),
            );
            return Ok(json!({"action": "cancel"}));
        };
        let failed_before = call.failure().is_some();
        let answer = answer_mcp_elicitation(&self.deps, &call, params).await;
        if failed_before {
            // A server that keeps asking after a failed question: the call ends here.
            call.cancel.cancel();
        }
        answer
    }

    /// Make one tool call through `send`. `modern`: the connection speaks 2026-07-28.
    pub async fn call(
        &self,
        modern: bool,
        info: McpElicitationCallInfo,
        send: McpToolCallSend<'_>,
    ) -> Result<Json, McpError> {
        if modern {
            self.call_modern(info, send).await
        } else {
            self.call_legacy(info, send).await
        }
    }

    async fn call_legacy(
        &self,
        info: McpElicitationCallInfo,
        send: McpToolCallSend<'_>,
    ) -> Result<Json, McpError> {
        let outer = info.cancel.clone().unwrap_or_default();
        let _turn = tokio::select! {
            biased;
            _ = outer.cancelled() => return Err(McpError::aborted()),
            turn = self.queue.lock() => turn,
        };
        if outer.is_cancelled() {
            return Err(McpError::aborted());
        }
        let own = Arc::new(WaitClock::new());
        let mut call = self.new_call(&info, outer.child_token());
        call.own_clock = Some(own.clone());
        let call = Arc::new(call);
        *self.current.lock().unwrap() = Some(call.clone());
        let in_flight = InFlight {
            session: self,
            call: call.clone(),
        };
        let leg = McpToolCallLeg {
            cancel: Some(call.cancel.clone()),
            retry: None,
            own_timeout: true,
        };
        let sent = tokio::select! {
            biased;
            r = send(leg) => r,
            _ = own.sleep(MCP_TOOL_CALL_TIMEOUT_MS) => {
                Err(McpError::Elicitation(mcp_tool_call_timeout_message(&info.tool_name)))
            }
        };
        drop(in_flight);
        if outer.is_cancelled() {
            return Err(McpError::aborted());
        }
        if let Some(failure) = call.failure() {
            return Err(McpError::Elicitation(failure));
        }
        sent
    }

    async fn call_modern(
        &self,
        info: McpElicitationCallInfo,
        send: McpToolCallSend<'_>,
    ) -> Result<Json, McpError> {
        let cancel = info.cancel.clone().unwrap_or_default();
        let call = self.new_call(&info, cancel.clone());
        let mut retry: Option<Json> = None;
        for round in 0.. {
            let result = send(McpToolCallLeg {
                cancel: info.cancel.clone(),
                retry: retry.take(),
                own_timeout: false,
            })
            .await?;
            if result.get("resultType").and_then(Value::as_str) != Some("input_required") {
                return Ok(result);
            }
            if round >= MCP_INPUT_REQUIRED_MAX_ROUNDS {
                return Err(McpError::Elicitation(mcp_input_required_rounds_message(
                    &info.tool_name,
                )));
            }
            let empty = Json::new();
            let requests = result
                .get("inputRequests")
                .and_then(Value::as_object)
                .unwrap_or(&empty);
            let state = result.get("requestState").and_then(Value::as_str);
            if requests.is_empty() && state.is_none() {
                return Err(McpError::Elicitation(
                    mcp_input_request_unsupported_message(
                        &info.tool_name,
                        Some("an empty input_required result"),
                    ),
                ));
            }
            // Only what this client offers is answered: anything else among the requests fails
            // the call before a single one is answered.
            for entry in requests.values() {
                let method = entry.get("method").and_then(Value::as_str);
                let offered = match method {
                    Some("elicitation/create") => self.elicit,
                    Some(m) => self
                        .others
                        .as_ref()
                        .is_some_and(|o| o.methods.iter().any(|x| x == m)),
                    None => false,
                };
                if !entry.is_object() || !offered {
                    return Err(McpError::Elicitation(
                        mcp_input_request_unsupported_message(&info.tool_name, method),
                    ));
                }
            }
            let mut responses = Json::new();
            for (key, entry) in requests {
                let method = entry.get("method").and_then(Value::as_str).unwrap_or("");
                if method != "elicitation/create"
                    && let Some(others) = &self.others
                {
                    let scope = McpServerRequestScope {
                        tool: Some(info.tool.clone()),
                        clocks: call.clock.iter().cloned().collect(),
                        cancel: cancel.child_token(),
                    };
                    let answered =
                        (others.answer)(method.to_string(), entry.get("params").cloned(), scope)
                            .await;
                    if cancel.is_cancelled() {
                        return Err(McpError::aborted());
                    }
                    match answered {
                        Ok(answer) => {
                            responses.insert(key.clone(), answer);
                            continue;
                        }
                        Err((_, why)) => {
                            return Err(McpError::Elicitation(mcp_input_request_refused_message(
                                &info.tool_name,
                                method,
                                &why,
                            )));
                        }
                    }
                }
                let answer = answer_mcp_elicitation(&self.deps, &call, entry.get("params")).await?;
                // After an automatic answer nothing is sent again.
                if let Some(failure) = call.failure() {
                    return Err(McpError::Elicitation(failure));
                }
                responses.insert(key.clone(), answer);
            }
            if requests.is_empty() {
                tokio::select! {
                    biased;
                    _ = cancel.cancelled() => return Err(McpError::aborted()),
                    _ = tokio::time::sleep(Duration::from_millis(MCP_INPUT_REQUIRED_PACING_MS)) => {}
                }
            }
            let mut next = Json::new();
            if !requests.is_empty() {
                next.insert("inputResponses".into(), Value::Object(responses));
            }
            if let Some(state) = state {
                next.insert("requestState".into(), json!(state));
            }
            retry = Some(next);
        }
        unreachable!()
    }
}
