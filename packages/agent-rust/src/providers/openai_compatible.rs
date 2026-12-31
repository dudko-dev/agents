//! Chat Completions (`/chat/completions`): OpenAI itself and everything that speaks its API -
//! OpenRouter, xAI, DeepSeek, Ollama, LM Studio, llama.cpp, vLLM.

use crate::error::{Error, Result};
use crate::llm::model::{
    CallOptions, ContentPart, FinishReason, LanguageModel, ModelResponse, ModelToolCall,
    PartStream, Role, StreamPart, StreamRetry, ToolChoice,
};
use crate::loop_types::Usage;
use crate::providers::http_util::{
    HttpSettings, compact, post_json, read_json, sse_events, u64_of,
};
use crate::providers::reasoning::{
    openai_chat_takes_temperature, openai_reasoning_efforts, resolve_deepseek_reasoning,
    resolve_openai_chat_reasoning_effort,
};
use futures::StreamExt;
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;

pub struct OpenAICompatibleModel {
    pub model_id: String,
    pub base_url: String,
    pub api_key: Option<String>,
    pub headers: Vec<(String, String)>,
    /// `openai` gets OpenAI's per-model reasoning rules; any other name is taken as it is.
    pub provider_name: String,
    pub http: HttpSettings,
    provider: String,
}

impl OpenAICompatibleModel {
    pub fn new(model_id: impl Into<String>, base_url: impl Into<String>) -> Self {
        Self::named("openai-compatible", model_id, base_url)
    }

    pub fn named(
        provider_name: impl Into<String>,
        model_id: impl Into<String>,
        base_url: impl Into<String>,
    ) -> Self {
        let provider_name = provider_name.into();
        OpenAICompatibleModel {
            model_id: model_id.into(),
            base_url: base_url.into().trim_end_matches('/').to_string(),
            api_key: None,
            headers: vec![],
            provider: format!("{provider_name}.chat"),
            provider_name,
            http: HttpSettings::default(),
        }
    }

    pub fn api_key(mut self, key: impl Into<String>) -> Self {
        self.api_key = Some(key.into());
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
        let mut out = vec![];
        if let Some(key) = self.api_key.as_deref().filter(|k| !k.is_empty()) {
            out.push(("authorization".to_string(), format!("Bearer {key}")));
        }
        out.extend(self.headers.iter().cloned());
        out.extend(o.headers.iter().cloned());
        out
    }

    /// The request body of one call.
    pub fn request_body(&self, o: &CallOptions, stream: bool) -> Result<Value> {
        let empty = Map::new();
        let opts = o
            .provider_options
            .get(&self.provider_name)
            .or_else(|| o.provider_options.get("openai"))
            .and_then(Value::as_object)
            .unwrap_or(&empty);
        let own = opts.get("reasoningEffort").and_then(Value::as_str);
        let reasoning = o.reasoning.as_deref();
        let level = reasoning.filter(|r| *r != "provider-default");
        let mut thinking = None;
        let effort = match self.provider_name.as_str() {
            "openai" => resolve_openai_chat_reasoning_effort(
                &self.model_id,
                reasoning,
                own,
                !o.tools.is_empty(),
            )?,
            "deepseek" => {
                let sent = resolve_deepseek_reasoning(reasoning, own, opts.get("thinking"));
                thinking = sent.thinking;
                sent.effort
            }
            // xAI's SDK asks through its Responses API: no Chat Completions rule to copy.
            "xai" => own.or(level.filter(|l| *l != "none")).map(str::to_string),
            // `@ai-sdk/openai-compatible`: the level as it is, `none` included.
            _ => own.or(level).map(str::to_string),
        };
        // OpenAI's reasoning models take the output cap as `max_completion_tokens` and refuse
        // `max_tokens`, and a temperature only where the model takes one (the AI SDK's rules).
        // Another endpoint is sent both as they are.
        let openai = self.provider_name == "openai";
        let cap = if openai && openai_reasoning_efforts(&self.model_id).is_some() {
            "max_completion_tokens"
        } else {
            "max_tokens"
        };
        let temperature = o.temperature.filter(|_| {
            !openai || openai_chat_takes_temperature(&self.model_id, effort.as_deref())
        });
        let mut body = Map::new();
        body.insert("model".into(), json!(self.model_id));
        body.insert(cap.into(), json!(o.max_output_tokens));
        body.insert("temperature".into(), json!(temperature));
        body.insert("reasoning_effort".into(), json!(effort));
        body.insert(
            "thinking".into(),
            json!(thinking.map(|t| json!({"type": t}))),
        );
        if let Some(f) = &o.response_format {
            body.insert(
                "response_format".into(),
                json!({
                    "type": "json_schema",
                    "json_schema": compact(json!({
                        "schema": f.schema, "name": f.name, "description": f.description,
                    })),
                }),
            );
        }
        body.insert("messages".into(), Value::Array(messages(o)));
        if !o.tools.is_empty() {
            let tools: Vec<Value> = o
                .tools
                .iter()
                .map(|t| {
                    json!({"type": "function", "function": {
                        "name": t.name, "description": t.description, "parameters": t.input_schema,
                    }})
                })
                .collect();
            body.insert("tools".into(), Value::Array(tools));
            body.insert(
                "tool_choice".into(),
                match &o.tool_choice {
                    None => Value::Null,
                    Some(ToolChoice::Auto) => json!("auto"),
                    Some(ToolChoice::None) => json!("none"),
                    Some(ToolChoice::Required) => json!("required"),
                    Some(ToolChoice::Tool(name)) => {
                        json!({"type": "function", "function": {"name": name}})
                    }
                },
            );
        }
        if stream {
            body.insert("stream".into(), json!(true));
            body.insert("stream_options".into(), json!({"include_usage": true}));
        }
        for (k, v) in opts {
            if k == "promptCacheKey" {
                // OpenAI's own API only: another endpoint may refuse a field it does not know.
                if self.provider_name == "openai" {
                    body.insert("prompt_cache_key".into(), v.clone());
                }
            } else if k != "reasoningEffort"
                && k != "reasoningSummary"
                && !(k == "thinking" && self.provider_name == "deepseek")
            {
                body.insert(k.clone(), v.clone());
            }
        }
        Ok(compact(Value::Object(body)))
    }

    fn url(&self) -> String {
        format!("{}/chat/completions", self.base_url)
    }
}

fn file_part(
    data: &Option<String>,
    url: &Option<String>,
    media_type: &str,
    name: &Option<String>,
) -> Value {
    let url = url.clone().unwrap_or_else(|| {
        format!(
            "data:{media_type};base64,{}",
            data.clone().unwrap_or_default()
        )
    });
    if media_type.starts_with("image/") {
        json!({"type": "image_url", "image_url": {"url": url}})
    } else {
        json!({"type": "file", "file": compact(json!({"filename": name, "file_data": url}))})
    }
}

fn messages(o: &CallOptions) -> Vec<Value> {
    let mut out = vec![];
    if let Some(system) = o.system.as_deref().filter(|s| !s.is_empty()) {
        out.push(json!({"role": "system", "content": system}));
    }
    for m in &o.messages {
        let text = || -> String {
            m.content
                .iter()
                .filter_map(|p| {
                    if let ContentPart::Text(t) = p {
                        Some(t.as_str())
                    } else {
                        None
                    }
                })
                .collect()
        };
        match m.role {
            Role::System => out.push(json!({"role": "system", "content": text()})),
            Role::User => {
                if let [ContentPart::Text(t)] = m.content.as_slice() {
                    out.push(json!({"role": "user", "content": t}));
                    continue;
                }
                let parts: Vec<Value> = m
                    .content
                    .iter()
                    .filter_map(|p| match p {
                        ContentPart::Text(t) => Some(json!({"type": "text", "text": t})),
                        ContentPart::File {
                            data,
                            url,
                            media_type,
                            name,
                        } => Some(file_part(data, url, media_type, name)),
                        _ => None,
                    })
                    .collect();
                out.push(json!({"role": "user", "content": parts}));
            }
            Role::Assistant => {
                let calls: Vec<Value> = m
                    .content
                    .iter()
                    .filter_map(|p| match p {
                        ContentPart::ToolCall {
                            tool_call_id,
                            tool_name,
                            input,
                            ..
                        } => Some(json!({
                            "id": tool_call_id,
                            "type": "function",
                            "function": {"name": tool_name, "arguments": input.to_string()},
                        })),
                        _ => None,
                    })
                    .collect();
                out.push(compact(json!({
                    "role": "assistant",
                    "content": text(),
                    "tool_calls": if calls.is_empty() { Value::Null } else { Value::Array(calls) },
                })));
            }
            Role::Tool => {
                for p in &m.content {
                    if let ContentPart::ToolResult {
                        tool_call_id,
                        output,
                        ..
                    } = p
                    {
                        out.push(json!({
                            "role": "tool", "tool_call_id": tool_call_id, "content": output.text(),
                        }));
                    }
                }
            }
        }
    }
    out
}

fn map_finish(r: Option<&Value>) -> FinishReason {
    match r.and_then(Value::as_str) {
        Some("stop") => FinishReason::Stop,
        Some("length") => FinishReason::Length,
        Some("content_filter") => FinishReason::ContentFilter,
        Some("function_call" | "tool_calls") => FinishReason::ToolCalls,
        None => FinishReason::Unknown,
        Some(_) => FinishReason::Other,
    }
}

fn usage_of(u: Option<&Value>) -> Usage {
    let Some(m) = u.filter(|u| u.is_object()) else {
        return Usage::default();
    };
    let input = u64_of(m.get("prompt_tokens"));
    let output = u64_of(m.get("completion_tokens"));
    Usage {
        input_tokens: input,
        output_tokens: output,
        total_tokens: m
            .get("total_tokens")
            .and_then(Value::as_f64)
            .map_or(input + output, |t| t as u64),
        reasoning_tokens: u64_of(
            m.get("completion_tokens_details")
                .and_then(|d| d.get("reasoning_tokens")),
        ),
        cached_input_tokens: u64_of(
            m.get("prompt_tokens_details")
                .and_then(|d| d.get("cached_tokens")),
        ),
        ..Default::default()
    }
}

fn str_of(v: Option<&Value>) -> Option<String> {
    v.and_then(Value::as_str).map(str::to_string)
}

/// The HTTP status an error inside a stream stands for, so that it is treated as the same answer
/// before the stream would be (asked again or not, an auth failure or not): a number in `code`
/// or `status` (gateways send one), else the name in `code` or `type`. `None`: not known here.
fn stream_error_status(error: &Value) -> Option<u16> {
    let number = |key: &str| {
        let v = error.get(key)?;
        let n = v.as_u64().or_else(|| v.as_str()?.parse().ok())?;
        u16::try_from(n).ok().filter(|n| (400..600).contains(n))
    };
    let named = |key: &str| {
        Some(match error.get(key)?.as_str()? {
            "invalid_request_error" | "context_length_exceeded" => 400,
            "authentication_error" | "invalid_api_key" => 401,
            "permission_error" => 403,
            "not_found_error" | "model_not_found" => 404,
            "rate_limit_error" | "rate_limit_exceeded" | "insufficient_quota" => 429,
            "server_error" | "api_error" => 500,
            "overloaded_error" => 529,
            _ => return None,
        })
    };
    number("code")
        .or_else(|| number("status"))
        .or_else(|| named("code"))
        .or_else(|| named("type"))
}

#[async_trait::async_trait]
impl LanguageModel for OpenAICompatibleModel {
    fn provider(&self) -> &str {
        &self.provider
    }

    fn model_id(&self) -> &str {
        &self.model_id
    }

    fn stream_retry(&self) -> Option<StreamRetry> {
        Some(StreamRetry::of(&self.http))
    }

    async fn do_generate(&self, o: CallOptions) -> Result<ModelResponse> {
        let body = self.request_body(&o, false)?;
        let res = post_json(
            &self.http,
            &self.url(),
            &self.request_headers(&o),
            &body,
            &o.cancel,
        )
        .await?;
        let j = read_json(res).await?;
        let choice = j
            .get("choices")
            .and_then(|c| c.get(0))
            .cloned()
            .unwrap_or(Value::Null);
        let msg = choice.get("message").cloned().unwrap_or(Value::Null);
        let tool_calls = msg
            .get("tool_calls")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .enumerate()
            .map(|(i, c)| ModelToolCall {
                tool_call_id: str_of(c.get("id")).unwrap_or_else(|| format!("call_{i}")),
                tool_name: str_of(c.pointer("/function/name")).unwrap_or_default(),
                input_text: str_of(c.pointer("/function/arguments")).unwrap_or_default(),
                signature: None,
            })
            .collect();
        Ok(ModelResponse {
            text: str_of(msg.get("content")).unwrap_or_default(),
            reasoning: str_of(msg.get("reasoning_content"))
                .or_else(|| str_of(msg.get("reasoning")))
                .unwrap_or_default(),
            reasoning_signature: None,
            tool_calls,
            finish_reason: map_finish(choice.get("finish_reason").filter(|v| !v.is_null())),
            usage: usage_of(j.get("usage")),
        })
    }

    async fn do_stream(&self, o: CallOptions) -> Result<PartStream> {
        let body = self.request_body(&o, true)?;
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
            let mut calls: BTreeMap<u64, (String, String, String)> = BTreeMap::new();
            let mut finish = FinishReason::Unknown;
            let mut usage = Usage::default();
            let events = sse_events(res);
            futures::pin_mut!(events);
            while let Some(ev) = events.next().await {
                let ev = ev?;
                if ev.data == "[DONE]" {
                    break;
                }
                let Ok(chunk) = serde_json::from_str::<Value>(&ev.data) else { continue };
                if let Some(e) = chunk.get("error").filter(|e| !e.is_null()) {
                    Err(Error::Api {
                        message: str_of(e.get("message")).unwrap_or_else(|| ev.data.clone()),
                        status: stream_error_status(e),
                        body: Some(ev.data.clone()),
                        url: url.clone(),
                    })?;
                }
                if chunk.get("usage").is_some_and(|u| !u.is_null()) {
                    usage = usage_of(chunk.get("usage"));
                }
                for choice in chunk.get("choices").and_then(Value::as_array).into_iter().flatten() {
                    let delta = choice.get("delta").cloned().unwrap_or(Value::Null);
                    let reasoning = delta.get("reasoning_content").or_else(|| delta.get("reasoning"));
                    if let Some(r) = reasoning.and_then(Value::as_str).filter(|r| !r.is_empty()) {
                        yield StreamPart::ReasoningDelta(r.to_string());
                    }
                    if let Some(c) = delta.get("content").and_then(Value::as_str).filter(|c| !c.is_empty()) {
                        yield StreamPart::TextDelta(c.to_string());
                    }
                    for tc in delta.get("tool_calls").and_then(Value::as_array).into_iter().flatten() {
                        let index = tc.get("index").and_then(Value::as_u64).unwrap_or(calls.len() as u64);
                        let args = str_of(tc.pointer("/function/arguments"));
                        match calls.get_mut(&index) {
                            Some(known) => known.2.push_str(&args.unwrap_or_default()),
                            None => {
                                calls.insert(index, (
                                    str_of(tc.get("id")).unwrap_or_else(|| format!("call_{index}")),
                                    str_of(tc.pointer("/function/name")).unwrap_or_default(),
                                    args.unwrap_or_default(),
                                ));
                            }
                        }
                    }
                    if choice.get("finish_reason").is_some_and(|f| !f.is_null()) {
                        finish = map_finish(choice.get("finish_reason"));
                    }
                }
            }
            for (_, (id, name, args)) in calls {
                yield StreamPart::ToolCall(ModelToolCall {
                    tool_call_id: id, tool_name: name, input_text: args, signature: None,
                });
            }
            yield StreamPart::Finish { finish_reason: finish, usage };
        };
        Ok(stream.boxed())
    }
}
