//! Google Gemini (`generateContent` / `streamGenerateContent`). Tool schemas go through
//! [`to_gemini_schema`] (Gemini takes an OpenAPI subset); thinking is a level or a budget, by
//! model (`reasoning.rs`).

use crate::error::{Error, Result};
use crate::llm::model::{
    CallOptions, ContentPart, FinishReason, LanguageModel, ModelResponse, ModelToolCall,
    PartStream, Role, StreamPart, StreamRetry, ToolChoice, ToolContentPart,
};
use crate::loop_types::Usage;
use crate::providers::http_util::{
    HttpSettings, compact, post_json, read_json, sse_events, u64_of,
};
use crate::providers::reasoning::resolve_google_thinking;
use futures::StreamExt;
use serde_json::{Map, Value, json};

/// A JSON Schema as Gemini takes it: no `$schema` / `additionalProperties` / `default` /
/// `examples`, a nullable type as `nullable`, `const` as a one-value `enum`, `oneOf` as `anyOf`.
pub fn to_gemini_schema(schema: &Value) -> Value {
    let Value::Object(s) = schema else {
        return schema.clone();
    };
    let mut out = Map::new();
    for (key, value) in s {
        match key.as_str() {
            "$schema" | "additionalProperties" | "$id" | "default" | "examples" => {}
            "properties" => {
                let props: Map<String, Value> = value
                    .as_object()
                    .into_iter()
                    .flatten()
                    .map(|(k, v)| (k.clone(), to_gemini_schema(v)))
                    .collect();
                out.insert("properties".into(), Value::Object(props));
            }
            "items" => {
                out.insert("items".into(), to_gemini_schema(value));
            }
            "anyOf" | "oneOf" => {
                let any: Vec<Value> = value
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(to_gemini_schema)
                    .collect();
                out.insert("anyOf".into(), Value::Array(any));
            }
            "type" => match value {
                Value::Array(types) => {
                    let first = types.iter().find(|t| *t != "null").cloned();
                    out.insert("type".into(), first.unwrap_or(json!("string")));
                    if types.iter().any(|t| t == "null") {
                        out.insert("nullable".into(), json!(true));
                    }
                }
                other => {
                    out.insert("type".into(), other.clone());
                }
            },
            "const" => {
                out.insert("enum".into(), json!([value]));
            }
            _ => {
                out.insert(key.clone(), value.clone());
            }
        }
    }
    Value::Object(out)
}

fn empty_object_schema(s: &Value) -> bool {
    s.get("type").and_then(Value::as_str) == Some("object")
        && s.get("properties")
            .and_then(Value::as_object)
            .is_none_or(|p| p.is_empty())
}

pub struct GoogleModel {
    pub model_id: String,
    pub api_key: Option<String>,
    pub base_url: String,
    pub headers: Vec<(String, String)>,
    pub http: HttpSettings,
}

impl GoogleModel {
    pub fn new(model_id: impl Into<String>) -> Self {
        GoogleModel {
            model_id: model_id.into(),
            api_key: None,
            base_url: "https://generativelanguage.googleapis.com/v1beta".into(),
            headers: vec![],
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
        let mut out = vec![];
        if let Some(key) = self.api_key.as_deref().filter(|k| !k.is_empty()) {
            out.push(("x-goog-api-key".to_string(), key.to_string()));
        }
        out.extend(self.headers.iter().cloned());
        out.extend(o.headers.iter().cloned());
        out
    }

    fn url(&self, method: &str) -> String {
        let path = if self.model_id.contains('/') {
            self.model_id.clone()
        } else {
            format!("models/{}", self.model_id)
        };
        format!("{}/{path}:{method}", self.base_url)
    }

    /// The request body of one call (the same for a streamed one).
    pub fn request_body(&self, o: &CallOptions) -> Value {
        let empty = Map::new();
        let google = o
            .provider_options
            .get("google")
            .and_then(Value::as_object)
            .unwrap_or(&empty);
        let thinking = google.get("thinkingConfig").and_then(Value::as_object);
        let named = thinking
            .is_some_and(|t| t.contains_key("thinkingBudget") || t.contains_key("thinkingLevel"));
        let mut thinking_config = if named {
            Map::new()
        } else {
            resolve_google_thinking(o.reasoning.as_deref(), &self.model_id).unwrap_or_default()
        };
        thinking_config.extend(thinking.cloned().unwrap_or_default());
        let tools = if o.tools.is_empty() {
            Value::Null
        } else {
            let decls: Vec<Value> = o
                .tools
                .iter()
                .map(|t| {
                    compact(json!({
                        "name": t.name,
                        "description": t.description,
                        "parameters": if empty_object_schema(&t.input_schema) {
                            Value::Null
                        } else {
                            to_gemini_schema(&t.input_schema)
                        },
                    }))
                })
                .collect();
            json!([{"functionDeclarations": decls}])
        };
        let tool_config = match (&o.tool_choice, o.tools.is_empty()) {
            (Some(choice), false) => json!({"functionCallingConfig": match choice {
                ToolChoice::Auto => json!({"mode": "AUTO"}),
                ToolChoice::None => json!({"mode": "NONE"}),
                ToolChoice::Required => json!({"mode": "ANY"}),
                ToolChoice::Tool(name) => json!({"mode": "ANY", "allowedFunctionNames": [name]}),
            }}),
            _ => Value::Null,
        };
        let rf = o.response_format.as_ref();
        let mut body = Map::new();
        body.insert(
            "contents".into(),
            Value::Array(contents(
                o,
                crate::providers::reasoning::google_function_response_parts(&self.model_id),
            )),
        );
        body.insert(
            "systemInstruction".into(),
            match o.system.as_deref().filter(|s| !s.is_empty()) {
                Some(s) => json!({"parts": [{"text": s}]}),
                None => Value::Null,
            },
        );
        body.insert("tools".into(), tools);
        body.insert("toolConfig".into(), tool_config);
        body.insert(
            "generationConfig".into(),
            compact(json!({
                "maxOutputTokens": o.max_output_tokens,
                "temperature": o.temperature,
                "responseMimeType": rf.map(|_| "application/json"),
                "responseSchema": rf.map(|f| to_gemini_schema(&f.schema)),
                "thinkingConfig": if thinking_config.is_empty() { Value::Null } else { Value::Object(thinking_config) },
            })),
        );
        for (k, v) in google {
            if k != "thinkingConfig" {
                body.insert(k.clone(), v.clone());
            }
        }
        compact(Value::Object(body))
    }
}

static GOOGLE_FILES_URL: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
    regex::Regex::new(r"^https://generativelanguage\.googleapis\.com/v1beta/files/.*$").unwrap()
});

/// A `data:<type>;base64,<data>` URL as its parts.
fn base64_data_url(url: &str) -> Option<(&str, &str)> {
    let rest = url.strip_prefix("data:")?;
    let (head, data) = rest.split_once(',')?;
    let media_type = head.strip_suffix(";base64")?;
    Some((media_type, data))
}

/// A tool result's `content` parts as Gemini's function response (`@ai-sdk/google`'s
/// `appendToolResultParts` / `appendLegacyToolResultParts`): on a model that takes files in a
/// function response they go into its `parts`, the text into `response.content`; on any other
/// a picture follows the response as a part of its own. A part neither can carry is written as
/// JSON text (as the SDK does); a base64 file without a full media type gets its subtype from
/// its bytes, and is left out when none matches (where the SDK throws).
fn tool_content_parts(
    tool_name: &str,
    parts: &[ToolContentPart],
    files_inside: bool,
) -> Vec<Value> {
    use crate::llm::model::ToolFileData;
    use crate::providers::{is_full_media_type, resolve_full_media_type, top_level_media_type};
    let mut out = vec![];
    if files_inside {
        let (mut files, mut texts) = (vec![], vec![]);
        for part in parts {
            match part {
                ToolContentPart::Text(t) => texts.push(t.clone()),
                ToolContentPart::File {
                    media_type, data, ..
                } => match data {
                    ToolFileData::Base64(b64) => {
                        if let Some(full) = resolve_full_media_type(media_type, data) {
                            files.push(json!({
                                "inlineData": {"mimeType": full, "data": b64},
                            }))
                        }
                    }
                    ToolFileData::Url(url) => match base64_data_url(url) {
                        Some((mime, data)) => files.push(json!({
                            "inlineData": {"mimeType": mime, "data": data},
                        })),
                        None if is_full_media_type(media_type)
                            && GOOGLE_FILES_URL.is_match(url) =>
                        {
                            files.push(json!({
                                "fileData": {"mimeType": media_type, "fileUri": url},
                            }))
                        }
                        None => texts.push(part.to_value().to_string()),
                    },
                },
            }
        }
        let mut response = json!({
            "functionResponse": {
                "name": tool_name,
                "response": {
                    "name": tool_name,
                    "content": if texts.is_empty() {
                        "Tool executed successfully.".to_string()
                    } else {
                        texts.join("\n")
                    },
                },
            },
        });
        if !files.is_empty() {
            response["functionResponse"]["parts"] = Value::Array(files);
        }
        out.push(response);
        return out;
    }
    for part in parts {
        match part {
            ToolContentPart::Text(t) => out.push(json!({
                "functionResponse": {
                    "name": tool_name,
                    "response": {"name": tool_name, "content": t},
                },
            })),
            ToolContentPart::File {
                media_type,
                data: data @ ToolFileData::Base64(b64),
                ..
            } => {
                let Some(full) = resolve_full_media_type(media_type, data) else {
                    continue;
                };
                let what = if top_level_media_type(&full) == "image" {
                    "image"
                } else {
                    "file"
                };
                out.push(json!({"inlineData": {"mimeType": full, "data": b64}}));
                out.push(json!({
                    "text": format!("Tool executed successfully and returned this {what} as a response"),
                }));
            }
            other => out.push(json!({"text": other.to_value().to_string()})),
        }
    }
    out
}

fn contents(o: &CallOptions, files_inside: bool) -> Vec<Value> {
    let mut out: Vec<(&str, Vec<Value>)> = vec![];
    for m in &o.messages {
        let role = if m.role == Role::Assistant {
            "model"
        } else {
            "user"
        };
        let parts: Vec<Value> = m
            .content
            .iter()
            .flat_map(|p| match (m.role, p) {
                (
                    Role::Tool,
                    ContentPart::ToolResult {
                        tool_name, output, ..
                    },
                ) if output.kind == crate::llm::model::OutputKind::Content => tool_content_parts(
                    tool_name,
                    &output.content_parts().unwrap_or_default(),
                    files_inside,
                ),
                _ => one_part(m.role, p).into_iter().collect(),
            })
            .collect();
        if parts.is_empty() {
            continue;
        }
        match out.last_mut() {
            Some((last, content)) if *last == role => content.extend(parts),
            _ => out.push((role, parts)),
        }
    }
    out.into_iter()
        .map(|(role, parts)| json!({"role": role, "parts": parts}))
        .collect()
}

/// One part of a message as Gemini's part, or `None` when it has none.
fn one_part(role: Role, p: &ContentPart) -> Option<Value> {
    match (role, p) {
        (Role::System | Role::User, ContentPart::Text(t)) => Some(json!({"text": t})),
        (
            Role::System | Role::User,
            ContentPart::File {
                data,
                url,
                media_type,
                ..
            },
        ) => Some(match url {
            Some(url) => json!({"fileData": {"mimeType": media_type, "fileUri": url}}),
            None => {
                json!({"inlineData": {"mimeType": media_type, "data": data.clone().unwrap_or_default()}})
            }
        }),
        (Role::Assistant, ContentPart::Text(t)) if !t.is_empty() => Some(json!({"text": t})),
        (
            Role::Assistant,
            ContentPart::ToolCall {
                tool_name,
                input,
                signature,
                ..
            },
        ) => {
            let args = if input.is_null() {
                json!({})
            } else {
                input.clone()
            };
            Some(compact(json!({
                "functionCall": {"name": tool_name, "args": args},
                "thoughtSignature": signature,
            })))
        }
        (
            Role::Tool,
            ContentPart::ToolResult {
                tool_name, output, ..
            },
        ) => Some(json!({
            "functionResponse": {
                "name": tool_name,
                "response": {"name": tool_name, "content": output.value},
            },
        })),
        _ => None,
    }
}

fn map_finish(r: Option<&str>, has_tool_calls: bool) -> FinishReason {
    match r {
        Some("STOP") if has_tool_calls => FinishReason::ToolCalls,
        Some("STOP") => FinishReason::Stop,
        Some("MAX_TOKENS") => FinishReason::Length,
        Some("SAFETY" | "RECITATION" | "BLOCKLIST" | "PROHIBITED_CONTENT" | "SPII") => {
            FinishReason::ContentFilter
        }
        Some("MALFORMED_FUNCTION_CALL") => FinishReason::Error,
        None => FinishReason::Unknown,
        Some(_) => FinishReason::Other,
    }
}

fn usage_of(u: Option<&Value>) -> Usage {
    let Some(m) = u.filter(|u| u.is_object()) else {
        return Usage::default();
    };
    let input = u64_of(m.get("promptTokenCount"));
    let thoughts = u64_of(m.get("thoughtsTokenCount"));
    let output = u64_of(m.get("candidatesTokenCount")) + thoughts;
    Usage {
        input_tokens: input,
        output_tokens: output,
        total_tokens: m
            .get("totalTokenCount")
            .and_then(Value::as_u64)
            .unwrap_or(input + output),
        reasoning_tokens: thoughts,
        cached_input_tokens: u64_of(m.get("cachedContentTokenCount")),
        ..Default::default()
    }
}

struct Candidate {
    text: String,
    reasoning: String,
    calls: Vec<ModelToolCall>,
    finish: Option<String>,
}

fn read_candidate(j: &Value, call_seq: usize) -> Candidate {
    let cand = j.pointer("/candidates/0").cloned().unwrap_or(Value::Null);
    let mut out = Candidate {
        text: String::new(),
        reasoning: String::new(),
        calls: vec![],
        finish: cand
            .get("finishReason")
            .and_then(Value::as_str)
            .map(str::to_string),
    };
    for part in cand
        .pointer("/content/parts")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        if let Some(fc) = part.get("functionCall").filter(|f| !f.is_null()) {
            out.calls.push(ModelToolCall {
                tool_call_id: fc.get("id").and_then(Value::as_str).map_or_else(
                    || format!("call_{}", call_seq + out.calls.len()),
                    str::to_string,
                ),
                tool_name: fc
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string(),
                input_text: fc.get("args").cloned().unwrap_or(json!({})).to_string(),
                signature: part
                    .get("thoughtSignature")
                    .and_then(Value::as_str)
                    .map(str::to_string),
            });
        } else if let Some(text) = part.get("text").and_then(Value::as_str) {
            if part.get("thought") == Some(&Value::Bool(true)) {
                out.reasoning.push_str(text);
            } else {
                out.text.push_str(text);
            }
        }
    }
    out
}

/// The HTTP status an error inside a stream stands for, so that it is treated as the same answer
/// before the stream would be: Google's `code` is that number, `status` its name.
fn stream_error_status(error: &Value) -> Option<u16> {
    let code = error.get("code").and_then(Value::as_u64);
    if let Some(n) = code.filter(|n| (400..600).contains(n)) {
        return u16::try_from(n).ok();
    }
    Some(match error.get("status")?.as_str()? {
        "INVALID_ARGUMENT" | "FAILED_PRECONDITION" | "OUT_OF_RANGE" => 400,
        "UNAUTHENTICATED" => 401,
        "PERMISSION_DENIED" => 403,
        "NOT_FOUND" => 404,
        "ALREADY_EXISTS" | "ABORTED" => 409,
        "RESOURCE_EXHAUSTED" => 429,
        "INTERNAL" | "UNKNOWN" => 500,
        "UNIMPLEMENTED" => 501,
        "UNAVAILABLE" => 503,
        "DEADLINE_EXCEEDED" => 504,
        _ => return None,
    })
}

#[async_trait::async_trait]
impl LanguageModel for GoogleModel {
    fn provider(&self) -> &str {
        "google.generative-ai"
    }

    fn model_id(&self) -> &str {
        &self.model_id
    }

    fn stream_retry(&self) -> Option<StreamRetry> {
        Some(StreamRetry::of(&self.http))
    }

    async fn do_generate(&self, o: CallOptions) -> Result<ModelResponse> {
        let url = self.url("generateContent");
        let res = post_json(
            &self.http,
            &url,
            &self.request_headers(&o),
            &self.request_body(&o),
            &o.cancel,
        )
        .await?;
        let j = read_json(res).await?;
        let c = read_candidate(&j, 0);
        Ok(ModelResponse {
            finish_reason: map_finish(c.finish.as_deref(), !c.calls.is_empty()),
            text: c.text,
            reasoning: c.reasoning,
            reasoning_signature: None,
            tool_calls: c.calls,
            usage: usage_of(j.get("usageMetadata")),
        })
    }

    async fn do_stream(&self, o: CallOptions) -> Result<PartStream> {
        let url = self.url("streamGenerateContent?alt=sse");
        let res = post_json(
            &self.http,
            &url,
            &self.request_headers(&o),
            &self.request_body(&o),
            &o.cancel,
        )
        .await?;
        let stream = async_stream::try_stream! {
            let mut usage = Usage::default();
            let mut finish: Option<String> = None;
            let mut calls = 0usize;
            let events = sse_events(res);
            futures::pin_mut!(events);
            while let Some(ev) = events.next().await {
                let ev = ev?;
                let Ok(j) = serde_json::from_str::<Value>(&ev.data) else { continue };
                if let Some(e) = j.get("error").filter(|e| !e.is_null()) {
                    Err(Error::Api {
                        message: e.get("message").and_then(Value::as_str).map_or_else(|| ev.data.clone(), str::to_string),
                        status: stream_error_status(e),
                        body: Some(ev.data.clone()),
                        url: url.clone(),
                    })?;
                }
                if j.get("usageMetadata").is_some_and(|u| !u.is_null()) {
                    usage = usage_of(j.get("usageMetadata"));
                }
                let c = read_candidate(&j, calls);
                if !c.reasoning.is_empty() {
                    yield StreamPart::ReasoningDelta(c.reasoning);
                }
                if !c.text.is_empty() {
                    yield StreamPart::TextDelta(c.text);
                }
                for call in c.calls {
                    calls += 1;
                    yield StreamPart::ToolCall(call);
                }
                if c.finish.is_some() {
                    finish = c.finish;
                }
            }
            yield StreamPart::Finish { finish_reason: map_finish(finish.as_deref(), calls > 0), usage };
        };
        Ok(stream.boxed())
    }
}
