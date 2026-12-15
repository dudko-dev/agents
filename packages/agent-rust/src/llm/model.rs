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

/// A model. Implement `do_stream`; `do_generate` collects it unless the provider has a cheaper way.
#[async_trait::async_trait]
pub trait LanguageModel: Send + Sync {
    /// The provider's name, e.g. `openai.chat`.
    fn provider(&self) -> &str;
    fn model_id(&self) -> &str;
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
