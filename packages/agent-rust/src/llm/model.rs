//! THE seam: everything the agent needs from a model. A provider implements [`LanguageModel`];
//! the loop never sees HTTP. The shapes follow the AI SDK's `LanguageModel` (what the TypeScript
//! cores are built on), cut to what the agent uses.

use crate::error::Result;
use crate::loop_types::Usage;
use futures::StreamExt;
use futures::stream::BoxStream;
use serde_json::{Map, Value};
use tokio_util::sync::CancellationToken;

/// How a tool's result is shown to the model.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OutputKind {
    Text,
    Json,
    ErrorText,
    ErrorJson,
    /// Parts: text and files / pictures (the AI SDK's `{ type: 'content' }`): `value` is the
    /// array of parts in the SDK's shape - see [`ToolContentPart`].
    Content,
}

impl OutputKind {
    /// The AI SDK's name of the kind (`text`, `json`, `error-text`, `error-json`, `content`).
    pub fn as_str(self) -> &'static str {
        match self {
            OutputKind::Text => "text",
            OutputKind::Json => "json",
            OutputKind::ErrorText => "error-text",
            OutputKind::ErrorJson => "error-json",
            OutputKind::Content => "content",
        }
    }

    /// The kind an SDK name names.
    pub fn from_name(name: &str) -> Option<OutputKind> {
        Some(match name {
            "text" => OutputKind::Text,
            "json" => OutputKind::Json,
            "error-text" => OutputKind::ErrorText,
            "error-json" => OutputKind::ErrorJson,
            "content" => OutputKind::Content,
            _ => return None,
        })
    }
}

/// One part of a tool result shown as content: text, or a file (a picture, a PDF) the model
/// reads - what a tool's `to_model_output` returns to show the model a picture it made or read.
#[derive(Debug, Clone, PartialEq)]
pub enum ToolContentPart {
    Text(String),
    File {
        /// A full media type (`image/png`): nothing is detected from the bytes here.
        media_type: String,
        data: ToolFileData,
        filename: Option<String>,
    },
}

/// What a file part of a tool result carries.
#[derive(Debug, Clone, PartialEq)]
pub enum ToolFileData {
    /// The bytes, base64 (no `data:` prefix).
    Base64(String),
    /// A URL the provider reads (this crate fetches nothing).
    Url(String),
}

impl ToolContentPart {
    /// A picture as base64.
    pub fn image(base64: impl Into<String>, media_type: impl Into<String>) -> Self {
        ToolContentPart::File {
            media_type: media_type.into(),
            data: ToolFileData::Base64(base64.into()),
            filename: None,
        }
    }

    /// The part in the AI SDK's shape (`{type:'text',text}`, `{type:'file',mediaType,data:{type:
    /// 'data'|'url',...},filename?}`).
    pub fn to_value(&self) -> Value {
        match self {
            ToolContentPart::Text(text) => serde_json::json!({"type": "text", "text": text}),
            ToolContentPart::File {
                media_type,
                data,
                filename,
            } => {
                let mut o = Map::new();
                o.insert("type".into(), "file".into());
                o.insert("mediaType".into(), media_type.clone().into());
                o.insert(
                    "data".into(),
                    match data {
                        ToolFileData::Base64(d) => serde_json::json!({"type": "data", "data": d}),
                        ToolFileData::Url(u) => serde_json::json!({"type": "url", "url": u}),
                    },
                );
                if let Some(f) = filename {
                    o.insert("filename".into(), f.clone().into());
                }
                Value::Object(o)
            }
        }
    }

    /// A part read back from the SDK's shape; `None` for anything else.
    pub fn from_value(v: &Value) -> Option<ToolContentPart> {
        match v.get("type")?.as_str()? {
            "text" => Some(ToolContentPart::Text(v.get("text")?.as_str()?.to_string())),
            "file" => {
                let data = v.get("data")?;
                let data = match data.get("type")?.as_str()? {
                    "data" => ToolFileData::Base64(data.get("data")?.as_str()?.to_string()),
                    "url" => ToolFileData::Url(data.get("url")?.as_str()?.to_string()),
                    _ => return None,
                };
                Some(ToolContentPart::File {
                    media_type: v.get("mediaType")?.as_str()?.to_string(),
                    data,
                    filename: v
                        .get("filename")
                        .and_then(Value::as_str)
                        .map(str::to_string),
                })
            }
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct ToolResultOutput {
    pub kind: OutputKind,
    pub value: Value,
}

impl ToolResultOutput {
    /// The result as the text a provider without typed results sends.
    pub fn text(&self) -> String {
        crate::util::value_text(&self.value)
    }

    pub fn is_error(&self) -> bool {
        matches!(self.kind, OutputKind::ErrorText | OutputKind::ErrorJson)
    }

    /// A result shown as parts: text and files / pictures.
    pub fn content(parts: Vec<ToolContentPart>) -> Self {
        ToolResultOutput {
            kind: OutputKind::Content,
            value: Value::Array(parts.iter().map(ToolContentPart::to_value).collect()),
        }
    }

    /// The parts of a `content` result (a part of another shape is left out); `None` for any
    /// other kind.
    pub fn content_parts(&self) -> Option<Vec<ToolContentPart>> {
        if self.kind != OutputKind::Content {
            return None;
        }
        Some(
            self.value
                .as_array()
                .map(|a| a.iter().filter_map(ToolContentPart::from_value).collect())
                .unwrap_or_default(),
        )
    }

    /// The result as the journal keeps it: `{type, value}`.
    pub fn to_record(&self) -> Value {
        serde_json::json!({"type": self.kind.as_str(), "value": self.value})
    }

    /// A result the journal kept (`{type, value}`); `None` when it is not one.
    pub fn from_record(v: &Value) -> Option<ToolResultOutput> {
        Some(ToolResultOutput {
            kind: OutputKind::from_name(v.get("type")?.as_str()?)?,
            value: v.get("value").cloned().unwrap_or(Value::Null),
        })
    }
}

/// One part of a message.
#[derive(Debug, Clone, PartialEq)]
pub enum ContentPart {
    Text(String),
    /// A file or picture: base64 `data` or a `url`.
    File {
        data: Option<String>,
        url: Option<String>,
        media_type: String,
        name: Option<String>,
    },
    Reasoning {
        text: String,
        signature: Option<String>,
    },
    ToolCall {
        tool_call_id: String,
        tool_name: String,
        input: Value,
        signature: Option<String>,
    },
    ToolResult {
        tool_call_id: String,
        tool_name: String,
        output: ToolResultOutput,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    System,
    User,
    Assistant,
    Tool,
}

impl Role {
    pub fn as_str(self) -> &'static str {
        match self {
            Role::System => "system",
            Role::User => "user",
            Role::Assistant => "assistant",
            Role::Tool => "tool",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct ModelMessage {
    pub role: Role,
    pub content: Vec<ContentPart>,
}

impl ModelMessage {
    pub fn user(text: impl Into<String>) -> Self {
        ModelMessage {
            role: Role::User,
            content: vec![ContentPart::Text(text.into())],
        }
    }
}

/// A tool as the model is told about it.
#[derive(Debug, Clone, PartialEq)]
pub struct ToolSpec {
    pub name: String,
    pub description: String,
    pub input_schema: Value,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ToolChoice {
    Auto,
    None,
    Required,
    Tool(String),
}

/// Structured output: the reply must be a JSON object of this schema.
#[derive(Debug, Clone, PartialEq)]
pub struct JsonResponseFormat {
    pub schema: Value,
    pub name: String,
    pub description: Option<String>,
}

/// One call to a model.
#[derive(Debug, Clone, Default)]
pub struct CallOptions {
    pub system: Option<String>,
    /// Mark the system prompt as a cache breakpoint where the provider has them.
    pub cache_system: bool,
    /// Mark the LAST message as a cache breakpoint (the rolling breakpoint of a tool loop: every
    /// round re-sends the rounds before it, and reads them from the cache).
    pub cache_last_message: bool,
    pub messages: Vec<ModelMessage>,
    pub tools: Vec<ToolSpec>,
    pub tool_choice: Option<ToolChoice>,
    pub response_format: Option<JsonResponseFormat>,
    pub max_output_tokens: Option<u32>,
    pub temperature: Option<f64>,
    /// A portable thinking level: `none` | `minimal` | `low` | `medium` | `high` | `xhigh` | `max`.
    pub reasoning: Option<String>,
    /// Per-provider options, keyed by provider (`openai`, `anthropic`, `google`).
    pub provider_options: Map<String, Value>,
    /// Cancels the call.
    pub cancel: CancellationToken,
    pub headers: Vec<(String, String)>,
}

/// Why a model stopped.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FinishReason {
    Stop,
    Length,
    ToolCalls,
    ContentFilter,
    Error,
    Other,
    Unknown,
}

impl FinishReason {
    pub fn as_str(self) -> &'static str {
        match self {
            FinishReason::Stop => "stop",
            FinishReason::Length => "length",
            FinishReason::ToolCalls => "tool-calls",
            FinishReason::ContentFilter => "content-filter",
            FinishReason::Error => "error",
            FinishReason::Other => "other",
            FinishReason::Unknown => "unknown",
        }
    }
}

/// A tool call a model made: the arguments as the JSON text it wrote.
#[derive(Debug, Clone, PartialEq)]
pub struct ModelToolCall {
    pub tool_call_id: String,
    pub tool_name: String,
    pub input_text: String,
    pub signature: Option<String>,
}

/// One part of a streamed reply.
#[derive(Debug, Clone, PartialEq)]
pub enum StreamPart {
    TextDelta(String),
    ReasoningDelta(String),
    ReasoningSignature(String),
    ToolCall(ModelToolCall),
    Finish {
        finish_reason: FinishReason,
        usage: Usage,
    },
}

/// A whole reply.
#[derive(Debug, Clone, PartialEq)]
pub struct ModelResponse {
    pub text: String,
    pub reasoning: String,
    pub reasoning_signature: Option<String>,
    pub tool_calls: Vec<ModelToolCall>,
    pub finish_reason: FinishReason,
    pub usage: Usage,
}

impl Default for ModelResponse {
    fn default() -> Self {
        ModelResponse {
            text: String::new(),
            reasoning: String::new(),
            reasoning_signature: None,
            tool_calls: vec![],
            finish_reason: FinishReason::Unknown,
            usage: Usage::default(),
        }
    }
}

impl ModelResponse {
    /// Fold one stream part into the reply.
    pub fn push(&mut self, part: StreamPart) {
        match part {
            StreamPart::TextDelta(d) => self.text.push_str(&d),
            StreamPart::ReasoningDelta(d) => self.reasoning.push_str(&d),
            StreamPart::ReasoningSignature(s) => self.reasoning_signature = Some(s),
            StreamPart::ToolCall(c) => self.tool_calls.push(c),
            StreamPart::Finish {
                finish_reason,
                usage,
            } => {
                self.finish_reason = finish_reason;
                self.usage = usage;
            }
        }
    }
}

pub type PartStream = BoxStream<'static, Result<StreamPart>>;

/// How a reply whose stream failed is asked for again: the same request, `max_retries` more
/// times at most, after `base_ms`, doubled per retry (the built-in providers' `max_retries` and
/// `retry_base_ms`). `post_json` covers a request the API refused; this covers one it accepted
/// and then broke off.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StreamRetry {
    pub max_retries: u32,
    pub base_ms: u64,
}

impl StreamRetry {
    /// The budget and delays of `http`'s own retries.
    pub(crate) fn of(http: &crate::providers::http_util::HttpSettings) -> Self {
        StreamRetry {
            max_retries: http.max_retries,
            base_ms: http.retry_base_ms,
        }
    }
}

/// A model. Implement `do_stream`; `do_generate` collects it unless the provider has a cheaper way.
#[async_trait::async_trait]
pub trait LanguageModel: Send + Sync {
    /// The provider's name, e.g. `openai.chat`.
    fn provider(&self) -> &str;
    fn model_id(&self) -> &str;
    /// The window the model works with, in tokens, when it knows it (a model on the device, a
    /// local server the host built it for); `None`: unknown - the host states the run's window
    /// in `compaction`. A known window bounds the run's, and sizes the output cap of the tier
    /// the model is (the browser core's `contextWindowOf`).
    fn context_window_tokens(&self) -> Option<u64> {
        None
    }
    /// Whether, and how often, the tool loop and `stream_text` ask again for a reply whose
    /// stream failed before anything of it was handed on. `None` (the default): never. A model
    /// that wraps another forwards it.
    fn stream_retry(&self) -> Option<StreamRetry> {
        None
    }
    async fn do_stream(&self, options: CallOptions) -> Result<PartStream>;
    async fn do_generate(&self, options: CallOptions) -> Result<ModelResponse> {
        let mut stream = self.do_stream(options).await?;
        let mut out = ModelResponse::default();
        while let Some(part) = stream.next().await {
            out.push(part?);
        }
        Ok(out)
    }
}

/// A label for a model in messages: `gpt-4o (openai.chat)`.
pub fn model_label(model: &dyn LanguageModel) -> String {
    if model.provider().is_empty() {
        model.model_id().to_string()
    } else {
        format!("{} ({})", model.model_id(), model.provider())
    }
}
