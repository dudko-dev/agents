//! Anthropic's Messages API (`/v1/messages`). Structured output is a forced call of a tool
//! named `json`, whose arguments are the reply; thinking is a token budget.

use crate::error::{Error, Result};
use crate::llm::model::{
    CallOptions, ContentPart, FinishReason, LanguageModel, ModelResponse, ModelToolCall,
    PartStream, Role, StreamPart, StreamRetry, ToolChoice,
};
use crate::loop_types::Usage;
use crate::providers::http_util::{
    HttpSettings, compact, post_json, read_json, sse_events, u64_of,
};
use futures::StreamExt;
use serde_json::{Map, Value, json};
use std::collections::HashMap;

const JSON_TOOL: &str = "json";

/// The thinking budget of a portable level.
pub fn anthropic_level_budget(level: &str) -> Option<u32> {
    Some(match level {
        "minimal" => 1024,
        "low" => 2048,
        "medium" => 8192,
        "high" => 16384,
        "xhigh" => 32768,
        "max" => 49152,
        _ => return None,
    })
}

pub struct AnthropicModel {
    pub model_id: String,
    pub api_key: Option<String>,
    pub base_url: String,
    pub headers: Vec<(String, String)>,
    /// `max_tokens` of a call that names no output cap (the API requires one).
    pub default_max_tokens: u32,
    pub http: HttpSettings,
}

impl AnthropicModel {
    pub fn new(model_id: impl Into<String>) -> Self {
        AnthropicModel {
            model_id: model_id.into(),
            api_key: None,
            base_url: "https://api.anthropic.com/v1".into(),
            headers: vec![],
            default_max_tokens: 4096,
            http: HttpSettings::default(),
        }
    }

    pub fn api_key(mut self, key: impl Into<String>) -> Self {
        self.api_key = Some(key.into());
        self
    }

    pub fn base_url(mut self, url: impl Into<String>) -> Self {
        self.base_url = url.into().trim_end_matches('/').to_string();
        self
    }

    pub fn headers(mut self, headers: Vec<(String, String)>) -> Self {
        self.headers = headers;
        self
    }

    pub fn http(mut self, http: HttpSettings) -> Self {
        self.http = http;
        self
    }

    fn request_headers(&self, o: &CallOptions) -> Vec<(String, String)> {
        let mut out = vec![("anthropic-version".to_string(), "2023-06-01".to_string())];
        if let Some(key) = self.api_key.as_deref().filter(|k| !k.is_empty()) {
            out.push(("x-api-key".to_string(), key.to_string()));
        }
        out.extend(self.headers.iter().cloned());
        out.extend(o.headers.iter().cloned());
        out
    }

    fn thinking_budget(o: &CallOptions) -> Option<u32> {
        let t = o
            .provider_options
            .get("anthropic")
            .and_then(|a| a.get("thinking"));
        if let Some(t) = t.filter(|t| t.get("type").and_then(Value::as_str) == Some("enabled")) {
            return t
                .get("budgetTokens")
                .or_else(|| t.get("budget_tokens"))
                .and_then(Value::as_u64)
                .map(|b| b as u32);
        }
        anthropic_level_budget(o.reasoning.as_deref()?)
    }

    /// The request body of one call.
    pub fn request_body(&self, o: &CallOptions, stream: bool) -> Value {
        let budget = Self::thinking_budget(o);
        let mut tools: Vec<Value> = o
            .tools
            .iter()
            .map(|t| json!({"name": t.name, "description": t.description, "input_schema": t.input_schema}))
            .collect();
        if let Some(f) = &o.response_format {
            tools.push(json!({
                "name": JSON_TOOL,
                "description": "Respond with a JSON object.",
                "input_schema": f.schema,
            }));
        }
        let tool_choice = if o.response_format.is_some() {
            json!({"type": "tool", "name": JSON_TOOL})
        } else if tools.is_empty() {
            Value::Null
        } else {
            match &o.tool_choice {
                None | Some(ToolChoice::Auto) => Value::Null,
                Some(ToolChoice::Required) => json!({"type": "any"}),
                Some(ToolChoice::None) => json!({"type": "none"}),
                Some(ToolChoice::Tool(name)) => json!({"type": "tool", "name": name}),
            }
        };
        // The breakpoint: `{type: ephemeral}`, or the caller's own (`anthropic.cacheControl`,
        // which carries a `ttl`).
        let breakpoint = o
            .provider_options
            .get("anthropic")
            .and_then(|a| a.get("cacheControl"))
            .filter(|c| c.is_object())
            .cloned()
            .unwrap_or_else(|| json!({"type": "ephemeral"}));
        let system = match o.system.as_deref().filter(|s| !s.is_empty()) {
            None => Value::Null,
            Some(s) => json!([compact(json!({
                "type": "text",
                "text": s,
                "cache_control": if o.cache_system { breakpoint.clone() } else { Value::Null },
            }))]),
        };
        let mut messages = messages(o);
        // The rolling breakpoint of a tool loop: on the last block of the newest message, so a
        // round reads every round before it from the cache. A request holds two at most.
        if o.cache_last_message
            && let Some(block) = messages
                .last_mut()
                .and_then(|m| m.get_mut("content"))
                .and_then(Value::as_array_mut)
                .and_then(|c| c.last_mut())
                .and_then(Value::as_object_mut)
            && block.get("type").and_then(Value::as_str) != Some("thinking")
        {
            block.insert("cache_control".into(), breakpoint);
        }
        let mut body = Map::new();
        body.insert("model".into(), json!(self.model_id));
        body.insert(
            "max_tokens".into(),
            json!(o.max_output_tokens.unwrap_or(self.default_max_tokens) + budget.unwrap_or(0)),
        );
        body.insert(
            "temperature".into(),
            if budget.is_some() {
                Value::Null
            } else {
                json!(o.temperature)
            },
        );
        body.insert(
            "thinking".into(),
            budget.map_or(
                Value::Null,
                |b| json!({"type": "enabled", "budget_tokens": b}),
            ),
        );
        body.insert("system".into(), system);
        body.insert("messages".into(), Value::Array(messages));
        body.insert(
            "tools".into(),
            if tools.is_empty() {
                Value::Null
            } else {
                Value::Array(tools)
            },
        );
        body.insert("tool_choice".into(), tool_choice);
        if stream {
            body.insert("stream".into(), json!(true));
        }
        if let Some(extra) = o
            .provider_options
            .get("anthropic")
            .and_then(Value::as_object)
        {
            for (k, v) in extra {
                if k != "thinking" && k != "cacheControl" {
                    body.insert(k.clone(), v.clone());
                }
            }
        }
        compact(Value::Object(body))
    }

    fn url(&self) -> String {
        format!("{}/messages", self.base_url)
    }
}

fn messages(o: &CallOptions) -> Vec<Value> {
    let mut out: Vec<(Role, Vec<Value>)> = vec![];
    let mut push = |role: Role, blocks: Vec<Value>| {
        if blocks.is_empty() {
            return;
        }
        match out.last_mut() {
            Some((last, content)) if *last == role => content.extend(blocks),
            _ => out.push((role, blocks)),
        }
    };
    for m in &o.messages {
        let blocks: Vec<Value> = m
            .content
            .iter()
            .filter_map(|p| match (m.role, p) {
                (Role::System | Role::User, ContentPart::Text(t)) => Some(json!({"type": "text", "text": t})),
                (Role::User, ContentPart::File { data, url, media_type, .. }) => {
                    let kind = if media_type.starts_with("image/") { "image" } else { "document" };
                    let source = match url {
                        Some(url) => json!({"type": "url", "url": url}),
                        None => json!({"type": "base64", "media_type": media_type, "data": data.clone().unwrap_or_default()}),
                    };
                    Some(json!({"type": kind, "source": source}))
                }
                (Role::Assistant, ContentPart::Reasoning { text, signature: Some(sig) }) => {
                    Some(json!({"type": "thinking", "thinking": text, "signature": sig}))
                }
                (Role::Assistant, ContentPart::Text(t)) if !t.is_empty() => {
                    Some(json!({"type": "text", "text": t}))
                }
                (Role::Assistant, ContentPart::ToolCall { tool_call_id, tool_name, input, .. }) => {
                    let input = if input.is_null() { json!({}) } else { input.clone() };
                    Some(json!({"type": "tool_use", "id": tool_call_id, "name": tool_name, "input": input}))
                }
                (Role::Tool, ContentPart::ToolResult { tool_call_id, output, .. }) => Some(compact(json!({
                    "type": "tool_result",
                    "tool_use_id": tool_call_id,
                    // Parts: text, and a picture the model sees (the tool's `to_model_output`).
                    "content": match output.content_parts() {
                        Some(parts) => Value::Array(super::anthropic_tool_content(&parts)),
                        None => Value::String(output.text()),
                    },
                    "is_error": if output.is_error() { json!(true) } else { Value::Null },
                }))),
                _ => None,
            })
            .collect();
        push(
            if m.role == Role::Assistant {
                Role::Assistant
            } else {
                Role::User
            },
            blocks,
        );
    }
    out.into_iter()
        .map(|(role, content)| json!({"role": role.as_str(), "content": content}))
        .collect()
}

fn map_finish(r: Option<&str>, json: bool) -> FinishReason {
    match r {
        Some("end_turn" | "stop_sequence" | "pause_turn") => FinishReason::Stop,
        Some("max_tokens" | "model_context_window_exceeded") => FinishReason::Length,
        Some("tool_use") if json => FinishReason::Stop,
        Some("tool_use") => FinishReason::ToolCalls,
        Some("refusal") => FinishReason::ContentFilter,
        None => FinishReason::Unknown,
        Some(_) => FinishReason::Other,
    }
}

fn usage_of(u: Option<&Value>, output: Option<u64>) -> Usage {
    let Some(u) = u.filter(|u| u.is_object()) else {
        return Usage::default();
    };
    let write = u64_of(u.get("cache_creation_input_tokens"));
    let read = u64_of(u.get("cache_read_input_tokens"));
    let input = u64_of(u.get("input_tokens")) + write + read;
    let output = output.unwrap_or_else(|| u64_of(u.get("output_tokens")));
    Usage {
        input_tokens: input,
        output_tokens: output,
        total_tokens: input + output,
        cached_input_tokens: read,
        cache_write_tokens: write,
        ..Default::default()
    }
}

fn s(v: Option<&Value>) -> String {
    v.and_then(Value::as_str).unwrap_or_default().to_string()
}

/// The HTTP status an `error` event of a stream stands for, so that it is treated as the same
/// answer before the stream would be (asked again or not, an auth failure or not). `None`: a
/// type that is not known here.
fn stream_error_status(event: &Value) -> Option<u16> {
    Some(match event.pointer("/error/type")?.as_str()? {
        "invalid_request_error" => 400,
        "authentication_error" => 401,
        "billing_error" => 402,
        "permission_error" => 403,
        "not_found_error" => 404,
        "request_too_large" => 413,
        "rate_limit_error" => 429,
        "api_error" => 500,
        "timeout_error" => 504,
        "overloaded_error" => 529,
        _ => return None,
    })
}

#[async_trait::async_trait]
impl LanguageModel for AnthropicModel {
    fn provider(&self) -> &str {
        "anthropic.messages"
    }

    fn model_id(&self) -> &str {
        &self.model_id
    }

    fn stream_retry(&self) -> Option<StreamRetry> {
        Some(StreamRetry::of(&self.http))
    }

    async fn do_generate(&self, o: CallOptions) -> Result<ModelResponse> {
        let json = o.response_format.is_some();
        let body = self.request_body(&o, false);
        let res = post_json(
            &self.http,
            &self.url(),
            &self.request_headers(&o),
            &body,
            &o.cancel,
        )
        .await?;
        let j = read_json(res).await?;
        let mut out = ModelResponse::default();
        for block in j
            .get("content")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            match block.get("type").and_then(Value::as_str) {
                Some("text") => out.text.push_str(&s(block.get("text"))),
                Some("thinking") => {
                    out.reasoning.push_str(&s(block.get("thinking")));
                    out.reasoning_signature = block
                        .get("signature")
                        .and_then(Value::as_str)
                        .map(str::to_string);
                }
                Some("tool_use") => {
                    let input = block
                        .get("input")
                        .cloned()
                        .unwrap_or(Value::Null)
                        .to_string();
                    if json && block.get("name").and_then(Value::as_str) == Some(JSON_TOOL) {
                        out.text.push_str(&input);
                    } else {
                        out.tool_calls.push(ModelToolCall {
                            tool_call_id: s(block.get("id")),
                            tool_name: s(block.get("name")),
                            input_text: input,
                            signature: None,
                        });
                    }
                }
                _ => {}
            }
        }
        out.finish_reason = map_finish(j.get("stop_reason").and_then(Value::as_str), json);
        out.usage = usage_of(j.get("usage"), None);
        Ok(out)
    }

    async fn do_stream(&self, o: CallOptions) -> Result<PartStream> {
        let json = o.response_format.is_some();
        let body = self.request_body(&o, true);
        let url = self.url();
        let res = post_json(
            &self.http,
            &url,
            &self.request_headers(&o),
            &body,
            &o.cancel,
        )
        .await?;
        let stream = async_stream::try_stream! {
            // index -> (type, id, name, input)
            let mut blocks: HashMap<u64, (String, Option<String>, String, String)> = HashMap::new();
            let mut start_usage: Option<Value> = None;
            let mut output = 0u64;
            let mut finish = FinishReason::Unknown;
            let events = sse_events(res);
            futures::pin_mut!(events);
            while let Some(ev) = events.next().await {
                let ev = ev?;
                let Ok(d) = serde_json::from_str::<Value>(&ev.data) else { continue };
                let index = d.get("index").and_then(Value::as_u64).unwrap_or(0);
                match d.get("type").and_then(Value::as_str) {
                    Some("error") => {
                        Err(Error::Api {
                            message: d.pointer("/error/message").and_then(Value::as_str).map_or_else(|| ev.data.clone(), str::to_string),
                            status: stream_error_status(&d),
                            body: Some(ev.data.clone()),
                            url: url.clone(),
                        })?;
                    }
                    Some("message_start") => {
                        start_usage = d.pointer("/message/usage").cloned();
                        output = u64_of(start_usage.as_ref().and_then(|u| u.get("output_tokens")));
                    }
                    Some("content_block_start") => {
                        let b = d.get("content_block").cloned().unwrap_or(Value::Null);
                        let kind = s(b.get("type"));
                        let text = s(b.get("text"));
                        blocks.insert(index, (
                            kind.clone(),
                            b.get("id").and_then(Value::as_str).map(str::to_string),
                            s(b.get("name")),
                            String::new(),
                        ));
                        if kind == "text" && !text.is_empty() {
                            yield StreamPart::TextDelta(text);
                        }
                    }
                    Some("content_block_delta") => {
                        let delta = d.get("delta").cloned().unwrap_or(Value::Null);
                        match delta.get("type").and_then(Value::as_str) {
                            Some("text_delta") => yield StreamPart::TextDelta(s(delta.get("text"))),
                            Some("thinking_delta") => yield StreamPart::ReasoningDelta(s(delta.get("thinking"))),
                            Some("signature_delta") => yield StreamPart::ReasoningSignature(s(delta.get("signature"))),
                            Some("input_json_delta") => {
                                let part = s(delta.get("partial_json"));
                                let is_json = json && blocks.get(&index).is_some_and(|b| b.2 == JSON_TOOL);
                                if is_json {
                                    if !part.is_empty() {
                                        yield StreamPart::TextDelta(part);
                                    }
                                } else if let Some(block) = blocks.get_mut(&index) {
                                    block.3.push_str(&part);
                                }
                            }
                            _ => {}
                        }
                    }
                    Some("content_block_stop") => {
                        if let Some((kind, id, name, input)) = blocks.get(&index)
                            && kind == "tool_use"
                            && !(json && name == JSON_TOOL)
                        {
                            yield StreamPart::ToolCall(ModelToolCall {
                                tool_call_id: id.clone().unwrap_or_else(|| format!("toolu_{index}")),
                                tool_name: name.clone(),
                                input_text: if input.is_empty() { "{}".into() } else { input.clone() },
                                signature: None,
                            });
                        }
                    }
                    Some("message_delta") => {
                        if let Some(r) = d.pointer("/delta/stop_reason").and_then(Value::as_str) {
                            finish = map_finish(Some(r), json);
                        }
                        if let Some(n) = d.pointer("/usage/output_tokens").and_then(Value::as_u64) {
                            output = n;
                        }
                    }
                    _ => {}
                }
            }
            yield StreamPart::Finish { finish_reason: finish, usage: usage_of(start_usage.as_ref(), Some(output)) };
        };
        Ok(stream.boxed())
    }
}
