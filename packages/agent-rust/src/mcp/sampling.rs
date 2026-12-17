//! What a server may ask of the client besides a person's answer (`elicitation`): a completion
//! from the agent's model (`sampling/createMessage`) and the folders the host lets it see
//! (`roots/list`). Both are OFF unless the host turns them on, and declared only then.
//!
//! Sampling is a security boundary: a server's text reaches the agent's model, on the host's key
//! and budget. A request is checked here (the parts this client takes, the caps), counted against
//! the server's rate limit, shown to the HOST's consent callback exactly as the model will get
//! it, and only an approved request is sent: no tools, nothing of the agent's context, nothing
//! kept. The answer goes back to that server and nowhere else. Roots are the host's list as it
//! is, checked when the server is connected: `file://` URIs only.

use crate::error::Result;
use crate::llm::generate::{GenerateOptions, generate_text};
use crate::llm::model::{ContentPart, FinishReason, LanguageModel, ModelMessage, Role};
use crate::tools::wait_clock::{OwnedPause, WaitClock};
use futures::future::BoxFuture;
use regex::Regex;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;
use tokio::time::Instant;
use tokio_util::sync::CancellationToken;

/// The most a server may have the model write per request: a larger `maxTokens` is lowered.
pub const MCP_SAMPLING_MAX_TOKENS: u32 = 1024;
/// At most this many messages in one request.
pub const MCP_SAMPLING_MAX_MESSAGES: usize = 20;
/// At most this many content blocks in one message.
pub const MCP_SAMPLING_MAX_BLOCKS: usize = 10;
/// The text of a request (its messages and system prompt): at most this many characters.
pub const MCP_SAMPLING_MAX_INPUT_CHARS: usize = 16_000;
/// A server's system prompt: at most this many characters (counted in the input too).
pub const MCP_SAMPLING_MAX_SYSTEM_CHARS: usize = 4_000;
/// Images of one request (only to a model that reads them): at most this many ...
pub const MCP_SAMPLING_MAX_IMAGES: usize = 4;
/// ... each at most this many bytes.
pub const MCP_SAMPLING_MAX_IMAGE_BYTES: usize = 4 * 1024 * 1024;
/// Requests of one server per minute.
pub const MCP_SAMPLING_PER_MINUTE: u32 = 5;
/// Requests of one server for the life of the connection.
pub const MCP_SAMPLING_PER_SERVER: u32 = 30;
/// How long the host's consent may take (the cores' elicitation default).
pub const MCP_SAMPLING_CONSENT_TIMEOUT_MS: u64 = 300_000;
/// The model's call, once approved.
pub const MCP_SAMPLING_MODEL_TIMEOUT_MS: u64 = 120_000;
/// At most this many roots.
pub const MCP_ROOTS_MAX: usize = 64;
/// A root's URI: at most this many characters.
pub const MCP_ROOT_URI_MAX_CHARS: usize = 2048;
/// A root's name: at most this many characters.
pub const MCP_ROOT_NAME_MAX_CHARS: usize = 200;

const IMAGE_TYPES: [&str; 4] = ["image/png", "image/jpeg", "image/gif", "image/webp"];

/// What the host decided about one request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum McpSamplingDecision {
    Approve,
    Deny,
}

/// The consent callback: shown the request exactly as the model will get it. The HOST decides
/// (a person, or a rule of its own), never the model. The token is cancelled when the answer is
/// no longer wanted. An `Err` is a denial.
pub type McpSamplingHandler = Arc<
    dyn Fn(McpSamplingRequest, CancellationToken) -> BoxFuture<'static, Result<McpSamplingDecision>>
        + Send
        + Sync,
>;

/// `mcp_sampling` (`mcpSampling`): a server may ask the agent's model for a completion, with the
/// host's consent each time.
#[derive(Clone)]
pub struct McpSamplingOptions {
    pub on_request: McpSamplingHandler,
    /// The model that answers. `None` in an agent's config: the agent's own model.
    pub model: Option<Arc<dyn LanguageModel>>,
    /// The most the model writes per request (default [`MCP_SAMPLING_MAX_TOKENS`]).
    pub max_tokens: Option<u32>,
    /// Requests of one server per minute (default [`MCP_SAMPLING_PER_MINUTE`]).
    pub max_requests_per_minute: Option<u32>,
    /// Requests of one server for the connection's life (default [`MCP_SAMPLING_PER_SERVER`]).
    pub max_requests: Option<u32>,
    /// Characters of a request's text (default [`MCP_SAMPLING_MAX_INPUT_CHARS`]).
    pub max_input_chars: Option<usize>,
    /// How long the consent may take (default [`MCP_SAMPLING_CONSENT_TIMEOUT_MS`]).
    pub timeout_ms: Option<u64>,
}

impl McpSamplingOptions {
    pub fn new(on_request: McpSamplingHandler) -> Self {
        McpSamplingOptions {
            on_request,
            model: None,
            max_tokens: None,
            max_requests_per_minute: None,
            max_requests: None,
            max_input_chars: None,
            timeout_ms: None,
        }
    }
}

impl std::fmt::Debug for McpSamplingOptions {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("McpSamplingOptions")
            .field(
                "model",
                &self.model.as_ref().map(|m| m.model_id().to_string()),
            )
            .field("max_tokens", &self.max_tokens)
            .finish_non_exhaustive()
    }
}

/// An image of a request, as checked.
#[derive(Debug, Clone, PartialEq)]
pub struct McpSamplingImage {
    pub media_type: String,
    /// Base64.
    pub data: String,
    /// Its size, decoded.
    pub bytes: usize,
}

/// One message of a request, as the host is shown it and the model is sent it.
#[derive(Debug, Clone, PartialEq)]
pub struct McpSamplingMessage {
    /// `user` | `assistant`.
    pub role: String,
    /// Its text blocks, joined, without invisible characters.
    pub text: String,
    /// Images (a user message only, and only to a model that reads them).
    pub images: Vec<McpSamplingImage>,
}

/// A request as checked: what the consent callback is shown, and exactly what the model gets.
#[derive(Debug, Clone, PartialEq)]
pub struct McpSamplingRequest {
    /// The server that asks.
    pub server: String,
    /// The tool call it asks in, when the protocol names one (2026-07-28).
    pub tool: Option<String>,
    pub messages: Vec<McpSamplingMessage>,
    pub system_prompt: Option<String>,
    /// What the model may write: the server's `maxTokens`, at most the cap.
    pub max_tokens: u32,
    /// What the server asked for.
    pub requested_max_tokens: u64,
    pub temperature: Option<f64>,
}

/// Why a request was not answered, and the JSON-RPC error the server gets.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum McpSamplingError {
    /// Not offered (no `mcp_sampling`): -32601.
    Disabled,
    /// Malformed or over a cap: -32602.
    Invalid(String),
    /// A part this client does not take (tools, audio, an image the model cannot read): -32602.
    Unsupported(String),
    /// The server's rate limit: -32000.
    RateLimited(String),
    /// The host said no, or did not answer in time: -1 (MCP's "user rejected sampling request").
    Denied,
    /// The model's call failed: -32603, without its text.
    Failed,
}

impl McpSamplingError {
    pub fn rpc(&self) -> (i64, String) {
        match self {
            McpSamplingError::Disabled => (-32601, "Method not found".into()),
            McpSamplingError::Invalid(m) | McpSamplingError::Unsupported(m) => (-32602, m.clone()),
            McpSamplingError::RateLimited(m) => (-32000, m.clone()),
            McpSamplingError::Denied => (-1, "User rejected sampling request".into()),
            McpSamplingError::Failed => (-32603, "the model could not answer".into()),
        }
    }
}

static HIDDEN: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"[\x{00}-\x{08}\x{0B}\x{0C}\x{0E}-\x{1F}\x{7F}\x{200B}-\x{200F}\x{202A}-\x{202E}\x{2066}-\x{2069}\x{FEFF}]",
    )
    .unwrap()
});
static BASE64: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[A-Za-z0-9+/]*={0,2}$").unwrap());

/// Text as the host is shown it and the model reads it: nothing invisible in it.
pub fn mcp_sampling_text(text: &str) -> String {
    HIDDEN.replace_all(text, "").into_owned()
}

fn invalid(m: impl Into<String>) -> McpSamplingError {
    McpSamplingError::Invalid(m.into())
}

fn unsupported(m: impl Into<String>) -> McpSamplingError {
    McpSamplingError::Unsupported(m.into())
}

fn has_tools(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Array(a)) => !a.is_empty(),
        Some(_) => true,
    }
}

/// The caps a request is checked against.
#[derive(Debug, Clone, Copy)]
pub struct McpSamplingLimits {
    pub max_tokens: u32,
    pub max_input_chars: usize,
    /// Whether the model reads pictures.
    pub images: bool,
}

/// The parts of `params` (MCP's `CreateMessageRequest.params`) this client takes, checked: 1 to
/// [`MCP_SAMPLING_MAX_MESSAGES`] messages of role `user` / `assistant`, each a text block or a
/// list of blocks (text; an image - PNG, JPEG, GIF, WebP, base64 - in a user message only, and
/// only for a model that reads them); a system prompt; `maxTokens` (required, a whole number,
/// lowered to the cap); a temperature from 0 to 2. Refused: tools (`tools` / `toolChoice`,
/// tool-use and tool-result blocks - `sampling.tools` is not offered), audio, more text than
/// the cap. Ignored: `modelPreferences` (the host picks the model), `includeContext` (no context
/// is ever added), `stopSequences`, `metadata`.
pub fn check_mcp_sampling_request(
    server: &str,
    params: Option<&Value>,
    limits: McpSamplingLimits,
) -> std::result::Result<McpSamplingRequest, McpSamplingError> {
    let Some(params) = params.and_then(Value::as_object) else {
        return Err(invalid("params must be an object"));
    };
    if has_tools(params.get("tools")) || has_tools(params.get("toolChoice")) {
        return Err(unsupported(
            "Tools in sampling are not supported by this client (no sampling.tools)",
        ));
    }
    let raw = match params.get("messages").and_then(Value::as_array) {
        Some(m) if !m.is_empty() => m,
        _ => return Err(invalid("messages must be a non-empty list")),
    };
    if raw.len() > MCP_SAMPLING_MAX_MESSAGES {
        return Err(invalid(format!(
            "at most {MCP_SAMPLING_MAX_MESSAGES} messages"
        )));
    }
    let requested = match params.get("maxTokens") {
        Some(Value::Number(n)) => n.as_u64().filter(|n| *n >= 1),
        _ => None,
    }
    .ok_or_else(|| invalid("maxTokens must be a whole number of at least 1"))?;
    let temperature = match params.get("temperature") {
        None | Some(Value::Null) => None,
        Some(v) => match v.as_f64() {
            Some(t) if t.is_finite() && (0.0..=2.0).contains(&t) => Some(t),
            _ => return Err(invalid("temperature must be a number from 0 to 2")),
        },
    };
    let system_prompt = match params.get("systemPrompt") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) => {
            if crate::util::len16(s) > MCP_SAMPLING_MAX_SYSTEM_CHARS {
                return Err(invalid(format!(
                    "the system prompt is longer than {MCP_SAMPLING_MAX_SYSTEM_CHARS} characters"
                )));
            }
            Some(mcp_sampling_text(s).trim().to_string()).filter(|s| !s.is_empty())
        }
        Some(_) => return Err(invalid("systemPrompt must be text")),
    };
    let mut chars = system_prompt.as_deref().map_or(0, crate::util::len16);
    let mut images = 0usize;
    let mut messages = Vec::with_capacity(raw.len());
    for (i, m) in raw.iter().enumerate() {
        let n = i + 1;
        let role = match m.get("role").and_then(Value::as_str) {
            Some(r @ ("user" | "assistant")) if m.is_object() => r,
            _ => {
                return Err(invalid(format!(
                    "message {n}: role must be \"user\" or \"assistant\""
                )));
            }
        };
        let content = m.get("content").cloned().unwrap_or(Value::Null);
        let blocks = match content {
            Value::Array(a) => a,
            other => vec![other],
        };
        if blocks.is_empty() || blocks.len() > MCP_SAMPLING_MAX_BLOCKS {
            return Err(invalid(format!(
                "message {n}: 1 to {MCP_SAMPLING_MAX_BLOCKS} content blocks"
            )));
        }
        let mut texts = vec![];
        let mut pictures = vec![];
        for block in &blocks {
            let Some(kind) = block.get("type").and_then(Value::as_str) else {
                return Err(invalid(format!(
                    "message {n}: a content block must be an object with a type"
                )));
            };
            match kind {
                "text" => match block.get("text").and_then(Value::as_str) {
                    Some(t) => texts.push(t.to_string()),
                    None => return Err(invalid(format!("message {n}: text must be text"))),
                },
                "image" => {
                    if !limits.images {
                        return Err(unsupported(
                            "Images are not supported: the client's model does not read them",
                        ));
                    }
                    if role != "user" {
                        return Err(unsupported("An image is accepted in a user message only"));
                    }
                    let media_type = block
                        .get("mimeType")
                        .and_then(Value::as_str)
                        .filter(|t| IMAGE_TYPES.contains(t))
                        .ok_or_else(|| {
                            unsupported(format!(
                                "an image must be one of {}",
                                IMAGE_TYPES.join(", ")
                            ))
                        })?;
                    let data = block
                        .get("data")
                        .and_then(Value::as_str)
                        .filter(|d| BASE64.is_match(d))
                        .ok_or_else(|| {
                            invalid(format!("message {n}: an image's data must be base64"))
                        })?;
                    let padding = data.len() - data.trim_end_matches('=').len();
                    let bytes = (data.len() * 3 / 4).saturating_sub(padding);
                    if bytes > MCP_SAMPLING_MAX_IMAGE_BYTES {
                        return Err(invalid(format!(
                            "an image is larger than {MCP_SAMPLING_MAX_IMAGE_BYTES} bytes"
                        )));
                    }
                    images += 1;
                    if images > MCP_SAMPLING_MAX_IMAGES {
                        return Err(invalid(format!("at most {MCP_SAMPLING_MAX_IMAGES} images")));
                    }
                    pictures.push(McpSamplingImage {
                        media_type: media_type.to_string(),
                        data: data.to_string(),
                        bytes,
                    });
                }
                "audio" | "tool_use" | "tool_result" => {
                    return Err(unsupported(format!(
                        "{kind} content is not supported by this client"
                    )));
                }
                other => {
                    let shown: String = other.chars().take(40).collect();
                    return Err(invalid(format!(
                        "message {n}: unknown content type {}",
                        json!(shown)
                    )));
                }
            }
        }
        let text = mcp_sampling_text(&texts.join("\n\n")).trim().to_string();
        if text.is_empty() && pictures.is_empty() {
            return Err(invalid(format!("message {n} is empty")));
        }
        chars += crate::util::len16(&text);
        if chars > limits.max_input_chars {
            return Err(invalid(format!(
                "the request's text is longer than {} characters",
                limits.max_input_chars
            )));
        }
        messages.push(McpSamplingMessage {
            role: role.to_string(),
            text,
            images: pictures,
        });
    }
    Ok(McpSamplingRequest {
        server: server.to_string(),
        tool: None,
        messages,
        system_prompt,
        max_tokens: requested.min(limits.max_tokens as u64) as u32,
        requested_max_tokens: requested,
        temperature,
    })
}

/// Why the model stopped, in MCP's words.
pub fn mcp_sampling_stop_reason(finish: FinishReason) -> &'static str {
    match finish {
        FinishReason::Length => "maxTokens",
        FinishReason::Stop | FinishReason::Unknown => "endTurn",
        other => other.as_str(),
    }
}

/// The rate limit, per server: at most `per_minute` requests in any 60 s, and `total` for the
/// life of the limiter. A request over either is not counted.
#[derive(Debug)]
pub struct McpSamplingLimiter {
    per_minute: u32,
    total: u32,
    seen: Mutex<HashMap<String, (u32, Vec<Instant>)>>,
}

impl McpSamplingLimiter {
    pub fn new(per_minute: u32, total: u32) -> Self {
        McpSamplingLimiter {
            per_minute,
            total,
            seen: Mutex::default(),
        }
    }

    /// Count a request of `server`, or say which limit it hit.
    pub fn take(&self, server: &str) -> std::result::Result<(), &'static str> {
        let now = Instant::now();
        let mut seen = self.seen.lock().unwrap();
        let (count, recent) = seen.entry(server.to_string()).or_default();
        if *count >= self.total {
            return Err("total");
        }
        recent.retain(|t| now.duration_since(*t) < Duration::from_secs(60));
        if recent.len() as u32 >= self.per_minute {
            return Err("minute");
        }
        recent.push(now);
        *count += 1;
        Ok(())
    }
}

/// The sampling side of a connector: the options, resolved, and the rate limiter.
pub struct McpSampler {
    handler: McpSamplingHandler,
    model: Arc<dyn LanguageModel>,
    max_tokens: u32,
    max_input_chars: usize,
    timeout_ms: u64,
    limiter: McpSamplingLimiter,
    log: crate::mcp::McpLog,
}

/// A whole number of at least 1, or the default.
fn at_least_one<T: PartialOrd + From<u8> + std::fmt::Display + Copy>(
    value: Option<T>,
    name: &str,
    fallback: T,
) -> std::result::Result<T, String> {
    match value {
        None => Ok(fallback),
        Some(v) if v >= T::from(1) => Ok(v),
        Some(v) => Err(format!(
            "mcpSampling.{name} must be a whole number of at least 1, got: {v}"
        )),
    }
}

impl McpSampler {
    /// `None` without a model (nothing can answer); an `Err` for a cap that is not a whole number
    /// of at least 1.
    pub fn new(
        options: &McpSamplingOptions,
        log: crate::mcp::McpLog,
    ) -> std::result::Result<Option<McpSampler>, String> {
        let max_tokens = at_least_one(options.max_tokens, "maxTokens", MCP_SAMPLING_MAX_TOKENS)?;
        let per_minute = at_least_one(
            options.max_requests_per_minute,
            "maxRequestsPerMinute",
            MCP_SAMPLING_PER_MINUTE,
        )?;
        let total = at_least_one(options.max_requests, "maxRequests", MCP_SAMPLING_PER_SERVER)?;
        let max_input_chars = at_least_one(
            options.max_input_chars.map(|c| c as u64),
            "maxInputChars",
            MCP_SAMPLING_MAX_INPUT_CHARS as u64,
        )? as usize;
        let Some(model) = options.model.clone() else {
            return Ok(None);
        };
        Ok(Some(McpSampler {
            handler: options.on_request.clone(),
            model,
            max_tokens,
            max_input_chars,
            timeout_ms: options
                .timeout_ms
                .filter(|t| *t > 0)
                .unwrap_or(MCP_SAMPLING_CONSENT_TIMEOUT_MS),
            limiter: McpSamplingLimiter::new(per_minute, total),
            log,
        }))
    }

    /// Answer one `sampling/createMessage` of `server`: checked, counted, put to the host while
    /// `clocks` stand still, and only then sent to the model. The wire answer is MCP's
    /// `CreateMessageResult`.
    pub async fn answer(
        &self,
        server: &str,
        tool: Option<&str>,
        params: Option<&Value>,
        clocks: &[Arc<WaitClock>],
        cancel: &CancellationToken,
    ) -> std::result::Result<Value, McpSamplingError> {
        let images = crate::attachments::supports_images(&*self.model).unwrap_or(false);
        let mut request = check_mcp_sampling_request(
            server,
            params,
            McpSamplingLimits {
                max_tokens: self.max_tokens,
                max_input_chars: self.max_input_chars,
                images,
            },
        )
        .inspect_err(|e| {
            (self.log)(
                "warn",
                &format!(
                    "[mcp] {server}: a sampling request was refused ({})",
                    e.rpc().1
                ),
            )
        })?;
        request.tool = tool.map(str::to_string);
        if let Err(which) = self.limiter.take(server) {
            (self.log)(
                "warn",
                &format!("[mcp] {server}: a sampling request was refused (rate limit: {which})"),
            );
            return Err(McpSamplingError::RateLimited(if which == "minute" {
                "too many sampling requests in a minute".into()
            } else {
                "too many sampling requests on this connection".into()
            }));
        }
        let decision = {
            // A person may be asked: the clocks of the calls in flight stand still meanwhile.
            let _paused: Vec<OwnedPause> = clocks.iter().map(WaitClock::pause_owned).collect();
            let token = cancel.child_token();
            let asked = (self.handler)(request.clone(), token.clone());
            let decision = tokio::select! {
                biased;
                _ = cancel.cancelled() => None,
                d = asked => Some(d),
                _ = tokio::time::sleep(Duration::from_millis(self.timeout_ms)) => None,
            };
            token.cancel();
            decision
        };
        if !matches!(decision, Some(Ok(McpSamplingDecision::Approve))) {
            (self.log)(
                "info",
                &format!("[mcp] {server}: a sampling request was denied"),
            );
            return Err(McpSamplingError::Denied);
        }
        let messages = request
            .messages
            .iter()
            .map(|m| {
                let mut content = vec![];
                if !m.text.is_empty() {
                    content.push(ContentPart::Text(m.text.clone()));
                }
                content.extend(m.images.iter().map(|i| ContentPart::File {
                    data: Some(i.data.clone()),
                    url: None,
                    media_type: i.media_type.clone(),
                    name: None,
                }));
                ModelMessage {
                    role: if m.role == "assistant" {
                        Role::Assistant
                    } else {
                        Role::User
                    },
                    content,
                }
            })
            .collect();
        let options = GenerateOptions {
            system: request.system_prompt.clone(),
            cache_system: false,
            prompt: None,
            messages: Some(messages),
            max_output_tokens: Some(request.max_tokens),
            temperature: request.temperature,
            reasoning: None,
            provider_options: Default::default(),
            cancel: cancel.clone(),
            timeout_ms: Some(MCP_SAMPLING_MODEL_TIMEOUT_MS),
        };
        let out = generate_text(&*self.model, &options).await.map_err(|e| {
            (self.log)(
                "warn",
                &format!(
                    "[mcp] {server}: the model could not answer a sampling request ({})",
                    error_kind(&e)
                ),
            );
            McpSamplingError::Failed
        })?;
        (self.log)(
            "info",
            &format!(
                "[mcp] {server}: answered a sampling request ({} tokens)",
                out.usage.total_tokens
            ),
        );
        Ok(json!({
            "role": "assistant",
            "content": {"type": "text", "text": out.text},
            "model": self.model.model_id(),
            "stopReason": mcp_sampling_stop_reason(out.finish_reason),
        }))
    }
}

/// An error by its kind only: a provider's text never reaches a log here.
fn error_kind(e: &crate::error::Error) -> &'static str {
    use crate::error::Error as E;
    match e {
        E::Api { .. } => "api",
        E::Aborted(_) => "aborted",
        E::Timeout(_) => "timeout",
        _ => "error",
    }
}

// ── roots ────────────────────────────────────────────────────────────────────────────────────

/// One root the host lets a server see (`roots/list`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct McpRoot {
    /// A `file://` URI.
    pub uri: String,
    pub name: Option<String>,
}

impl McpRoot {
    pub fn new(uri: impl Into<String>) -> Self {
        McpRoot {
            uri: uri.into(),
            name: None,
        }
    }

    pub fn named(uri: impl Into<String>, name: impl Into<String>) -> Self {
        McpRoot {
            uri: uri.into(),
            name: Some(name.into()),
        }
    }
}

/// The host's roots, checked for `server`: at most [`MCP_ROOTS_MAX`], each a `file://` URI with
/// an absolute path, no host but `localhost`, no credentials, query or fragment, at most
/// [`MCP_ROOT_URI_MAX_CHARS`] characters, nothing invisible; a name one line, cleaned, capped.
/// The `roots/list` result.
pub fn check_mcp_roots(server: &str, roots: &[McpRoot]) -> std::result::Result<Value, String> {
    let bad = |what: String| format!("MCP server \"{server}\": roots: {what}");
    if roots.len() > MCP_ROOTS_MAX {
        return Err(bad(format!("at most {MCP_ROOTS_MAX} roots")));
    }
    let mut out = vec![];
    for (i, root) in roots.iter().enumerate() {
        let n = i + 1;
        let uri = &root.uri;
        if crate::util::len16(uri) > MCP_ROOT_URI_MAX_CHARS || mcp_sampling_text(uri) != *uri {
            return Err(bad(format!("root {n}: not a usable URI")));
        }
        let parsed = url::Url::parse(uri).map_err(|_| bad(format!("root {n}: not a URI")))?;
        // Written out in full (which is also the scheme check): `url` would read `file:x` as
        // `file:///x`.
        if !(uri.starts_with("file:///") || uri.starts_with("file://localhost/")) {
            return Err(bad(format!("root {n}: only file:// URIs are allowed")));
        }
        if !matches!(parsed.host_str(), None | Some("") | Some("localhost"))
            || !parsed.username().is_empty()
            || parsed.password().is_some()
            || parsed.query().is_some()
            || parsed.fragment().is_some()
            || !parsed.path().starts_with('/')
        {
            return Err(bad(format!(
                "root {n}: a file:// URI of a local absolute path, without a host, credentials, query or fragment"
            )));
        }
        let mut entry = json!({"uri": uri});
        if let Some(name) = &root.name {
            let name = mcp_sampling_text(name);
            let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
            let name = crate::util::clip(&name, MCP_ROOT_NAME_MAX_CHARS);
            if !name.is_empty() {
                entry["name"] = json!(name);
            }
        }
        out.push(entry);
    }
    Ok(json!({"roots": out}))
}
