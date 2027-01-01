//! Each provider's request body and stream parsing, the retry rule and cancellation - against a
//! scripted server on loopback.

mod common;

use common::{Reply, openai_text, serve};
use dudko_agent::llm::generate::{GenerateOptions, stream_text};
use dudko_agent::llm::model::{
    CallOptions, ContentPart, FinishReason, JsonResponseFormat, LanguageModel, ModelMessage,
    ModelResponse, OutputKind, Role, ToolChoice, ToolResultOutput, ToolSpec,
};
use dudko_agent::llm::tool_loop::{NoObserver, ToolLoopOptions, run_tool_loop};
use dudko_agent::providers::http_util::{
    HttpSettings, MAX_SSE_EVENT_BYTES, SseEvent, SseParser, retry_delay,
};
use dudko_agent::tools::tool::ToolSet;
use dudko_agent::{AnthropicModel, Error, GoogleModel, OpenAICompatibleModel, define_tool};
use serde_json::{Value, json};
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};
use tokio_util::sync::CancellationToken;

fn fast() -> HttpSettings {
    HttpSettings {
        retry_base_ms: 1,
        ..Default::default()
    }
}

fn weather_tool() -> ToolSpec {
    ToolSpec {
        name: "get_weather".into(),
        description: "Weather of a city".into(),
        input_schema: json!({"type": "object", "properties": {"city": {"type": "string"}}, "required": ["city"]}),
    }
}

/// A conversation with a tool call and its result in it.
fn conversation() -> CallOptions {
    CallOptions {
        system: Some("Be brief.".into()),
        cache_system: true,
        messages: vec![
            ModelMessage::user("Weather in Oslo?"),
            ModelMessage {
                role: Role::Assistant,
                content: vec![
                    ContentPart::Text("Looking.".into()),
                    ContentPart::ToolCall {
                        tool_call_id: "call_1".into(),
                        tool_name: "get_weather".into(),
                        input: json!({"city": "Oslo"}),
                        signature: None,
                    },
                ],
            },
            ModelMessage {
                role: Role::Tool,
                content: vec![ContentPart::ToolResult {
                    tool_call_id: "call_1".into(),
                    tool_name: "get_weather".into(),
                    output: ToolResultOutput {
                        kind: OutputKind::Json,
                        value: json!({"temp": 3}),
                    },
                }],
            },
        ],
        tools: vec![weather_tool()],
        tool_choice: Some(ToolChoice::Auto),
        max_output_tokens: Some(256),
        temperature: Some(0.2),
        ..Default::default()
    }
}

// ── OpenAI-compatible ────────────────────────────────────────────────────────────────────────

#[tokio::test]
async fn openai_request_body_and_stream() {
    let server = serve(vec![Reply::openai_sse(&[
        json!({"choices": [{"index": 0, "delta": {"role": "assistant", "content": "It is "}}]}),
        json!({"choices": [{"index": 0, "delta": {"reasoning_content": "hm"}}]}),
        json!({"choices": [{"index": 0, "delta": {"content": "cold."}}]}),
        json!({"choices": [{"index": 0, "delta": {"tool_calls": [
            {"index": 0, "id": "call_9", "type": "function", "function": {"name": "get_weather", "arguments": "{\"ci"}}
        ]}}]}),
        json!({"choices": [{"index": 0, "delta": {"tool_calls": [
            {"index": 0, "function": {"arguments": "ty\":\"Bergen\"}"}}
        ]}}]}),
        json!({"choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}]}),
        json!({"choices": [], "usage": {"prompt_tokens": 21, "completion_tokens": 7, "total_tokens": 28,
            "prompt_tokens_details": {"cached_tokens": 4}, "completion_tokens_details": {"reasoning_tokens": 2}}}),
    ])])
    .await;
    let model = OpenAICompatibleModel::named("local", "m1", format!("{}/v1", server.url))
        .api_key("test-key")
        .http(fast());
    assert_eq!(model.provider(), "local.chat");
    let out = streamed(&model, conversation()).await;
    assert_eq!(out.text, "It is cold.");
    assert_eq!(out.reasoning, "hm");
    assert_eq!(out.finish_reason, FinishReason::ToolCalls);
    assert_eq!(out.tool_calls.len(), 1);
    assert_eq!(out.tool_calls[0].tool_call_id, "call_9");
    assert_eq!(out.tool_calls[0].tool_name, "get_weather");
    assert_eq!(out.tool_calls[0].input_text, "{\"city\":\"Bergen\"}");
    assert_eq!(
        (
            out.usage.input_tokens,
            out.usage.output_tokens,
            out.usage.total_tokens
        ),
        (21, 7, 28)
    );
    assert_eq!(
        (out.usage.cached_input_tokens, out.usage.reasoning_tokens),
        (4, 2)
    );

    let seen = &server.requests()[0];
    assert_eq!(seen.path, "/v1/chat/completions");
    assert_eq!(seen.header("authorization"), Some("Bearer test-key"));
    assert_eq!(
        seen.body,
        json!({
            "model": "m1",
            "max_tokens": 256,
            "temperature": 0.2,
            "messages": [
                {"role": "system", "content": "Be brief."},
                {"role": "user", "content": "Weather in Oslo?"},
                {"role": "assistant", "content": "Looking.", "tool_calls": [
                    {"id": "call_1", "type": "function", "function": {"name": "get_weather", "arguments": "{\"city\":\"Oslo\"}"}}
                ]},
                {"role": "tool", "tool_call_id": "call_1", "content": "{\"temp\":3}"},
            ],
            "tools": [{"type": "function", "function": {
                "name": "get_weather", "description": "Weather of a city",
                "parameters": {"type": "object", "properties": {"city": {"type": "string"}}, "required": ["city"]},
            }}],
            "tool_choice": "auto",
            "stream": true,
            "stream_options": {"include_usage": true},
        })
    );
}

#[tokio::test]
async fn openai_structured_output_and_reasoning_effort() {
    let server = serve(vec![common::openai_json("{\"ok\":true}")]).await;
    let model = OpenAICompatibleModel::new("m1", &server.url).http(fast());
    let out = model
        .do_generate(CallOptions {
            messages: vec![ModelMessage::user("go")],
            response_format: Some(JsonResponseFormat {
                schema: json!({"type": "object"}),
                name: "plan".into(),
                description: None,
            }),
            reasoning: Some("low".into()),
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(out.text, "{\"ok\":true}");
    assert_eq!(out.usage.total_tokens, 15);
    let seen = &server.requests()[0];
    assert_eq!(seen.header("authorization"), None, "no key, no header");
    assert_eq!(
        seen.body,
        json!({
            "model": "m1",
            "reasoning_effort": "low",
            "response_format": {"type": "json_schema", "json_schema": {"schema": {"type": "object"}, "name": "plan"}},
            "messages": [{"role": "user", "content": "go"}],
        })
    );
}

// ── Anthropic ────────────────────────────────────────────────────────────────────────────────

#[tokio::test]
async fn anthropic_request_body_and_stream() {
    let server = serve(vec![Reply::sse(&[
        json!({"type": "message_start", "message": {"usage": {"input_tokens": 30, "cache_read_input_tokens": 5, "cache_creation_input_tokens": 2}}}),
        json!({"type": "content_block_start", "index": 0, "content_block": {"type": "thinking", "thinking": ""}}),
        json!({"type": "content_block_delta", "index": 0, "delta": {"type": "thinking_delta", "thinking": "hm"}}),
        json!({"type": "content_block_delta", "index": 0, "delta": {"type": "signature_delta", "signature": "sig"}}),
        json!({"type": "content_block_stop", "index": 0}),
        json!({"type": "content_block_start", "index": 1, "content_block": {"type": "text", "text": ""}}),
        json!({"type": "content_block_delta", "index": 1, "delta": {"type": "text_delta", "text": "Cold."}}),
        json!({"type": "content_block_stop", "index": 1}),
        json!({"type": "content_block_start", "index": 2, "content_block": {"type": "tool_use", "id": "toolu_1", "name": "get_weather", "input": {}}}),
        json!({"type": "content_block_delta", "index": 2, "delta": {"type": "input_json_delta", "partial_json": "{\"city\":"}}),
        json!({"type": "content_block_delta", "index": 2, "delta": {"type": "input_json_delta", "partial_json": "\"Bergen\"}"}}),
        json!({"type": "content_block_stop", "index": 2}),
        json!({"type": "message_delta", "delta": {"stop_reason": "tool_use"}, "usage": {"output_tokens": 9}}),
        json!({"type": "message_stop"}),
    ])])
    .await;
    let model = AnthropicModel::new("claude-test")
        .api_key("test-key")
        .base_url(format!("{}/v1", server.url))
        .http(fast());
    let mut call = conversation();
    call.reasoning = Some("low".into());
    let out = streamed(&model, call).await;
    assert_eq!(out.text, "Cold.");
    assert_eq!(out.reasoning, "hm");
    assert_eq!(out.reasoning_signature.as_deref(), Some("sig"));
    assert_eq!(out.finish_reason, FinishReason::ToolCalls);
    assert_eq!(out.tool_calls[0].tool_call_id, "toolu_1");
    assert_eq!(out.tool_calls[0].input_text, "{\"city\":\"Bergen\"}");
    assert_eq!(out.usage.output_tokens, 9);
    assert_eq!(out.usage.cached_input_tokens, 5);
    assert_eq!(out.usage.cache_write_tokens, 2);

    let seen = &server.requests()[0];
    assert_eq!(seen.path, "/v1/messages");
    assert_eq!(seen.header("x-api-key"), Some("test-key"));
    assert_eq!(seen.header("anthropic-version"), Some("2023-06-01"));
    let budget = seen.body["thinking"]["budget_tokens"].as_u64().unwrap();
    assert!(budget >= 1024, "a thinking level becomes a budget");
    assert_eq!(
        seen.body["max_tokens"],
        json!(256 + budget),
        "the budget is on top of the output cap"
    );
    assert_eq!(
        seen.body.get("temperature"),
        None,
        "no temperature while thinking"
    );
    assert_eq!(seen.body["thinking"]["type"], "enabled");
    assert_eq!(
        seen.body["system"],
        json!([{"type": "text", "text": "Be brief.", "cache_control": {"type": "ephemeral"}}])
    );
    assert_eq!(
        seen.body["messages"],
        json!([
            {"role": "user", "content": [{"type": "text", "text": "Weather in Oslo?"}]},
            {"role": "assistant", "content": [
                {"type": "text", "text": "Looking."},
                {"type": "tool_use", "id": "call_1", "name": "get_weather", "input": {"city": "Oslo"}},
            ]},
            {"role": "user", "content": [
                {"type": "tool_result", "tool_use_id": "call_1", "content": "{\"temp\":3}"},
            ]},
        ])
    );
    assert_eq!(
        seen.body["tools"],
        json!([{"name": "get_weather", "description": "Weather of a city",
            "input_schema": {"type": "object", "properties": {"city": {"type": "string"}}, "required": ["city"]}}])
    );
    assert_eq!(
        seen.body.get("tool_choice"),
        None,
        "auto is the API's default"
    );
    assert_eq!(seen.body["stream"], true);
}

#[tokio::test]
async fn anthropic_structured_output_is_a_forced_tool() {
    let server = serve(vec![Reply::sse(&[
        json!({"type": "message_start", "message": {"usage": {"input_tokens": 3}}}),
        json!({"type": "content_block_start", "index": 0, "content_block": {"type": "tool_use", "id": "t", "name": "json", "input": {}}}),
        json!({"type": "content_block_delta", "index": 0, "delta": {"type": "input_json_delta", "partial_json": "{\"ok\":true}"}}),
        json!({"type": "content_block_stop", "index": 0}),
        json!({"type": "message_delta", "delta": {"stop_reason": "tool_use"}, "usage": {"output_tokens": 4}}),
    ])])
    .await;
    let model = AnthropicModel::new("claude-test")
        .base_url(&server.url)
        .http(fast());
    let out = streamed(
        &model,
        CallOptions {
            messages: vec![ModelMessage::user("go")],
            response_format: Some(JsonResponseFormat {
                schema: json!({"type": "object"}),
                name: "plan".into(),
                description: None,
            }),
            ..Default::default()
        },
    )
    .await;
    assert_eq!(out.text, "{\"ok\":true}", "the tool's input is the object");
    assert!(out.tool_calls.is_empty());
    assert_eq!(out.finish_reason, FinishReason::Stop);
    let body = &server.requests()[0].body;
    assert_eq!(body["tool_choice"], json!({"type": "tool", "name": "json"}));
    assert_eq!(body["tools"][0]["input_schema"], json!({"type": "object"}));
}

// ── Google Gemini ────────────────────────────────────────────────────────────────────────────

#[tokio::test]
async fn google_request_body_and_stream() {
    let server = serve(vec![Reply::sse(&[
        json!({"candidates": [{"content": {"parts": [{"text": "thinking", "thought": true}]}}]}),
        json!({"candidates": [{"content": {"parts": [{"text": "Cold."}]}}]}),
        json!({"candidates": [{"content": {"parts": [{"functionCall": {"name": "get_weather", "args": {"city": "Bergen"}}}]}, "finishReason": "STOP"}],
            "usageMetadata": {"promptTokenCount": 12, "candidatesTokenCount": 6, "totalTokenCount": 20, "thoughtsTokenCount": 2, "cachedContentTokenCount": 1}}),
    ])])
    .await;
    let model = GoogleModel::new("gemini-test")
        .api_key("test-key")
        .base_url(format!("{}/v1beta", server.url))
        .http(fast());
    let out = streamed(&model, conversation()).await;
    assert_eq!(out.text, "Cold.");
    assert_eq!(out.reasoning, "thinking");
    assert_eq!(
        out.finish_reason,
        FinishReason::ToolCalls,
        "a function call is a tool-calls finish"
    );
    assert_eq!(out.tool_calls[0].tool_name, "get_weather");
    assert_eq!(
        serde_json::from_str::<Value>(&out.tool_calls[0].input_text).unwrap(),
        json!({"city": "Bergen"})
    );
    assert_eq!(out.usage.input_tokens, 12);
    assert_eq!(out.usage.total_tokens, 20);
    assert_eq!(out.usage.reasoning_tokens, 2);

    let seen = &server.requests()[0];
    assert_eq!(
        seen.path,
        "/v1beta/models/gemini-test:streamGenerateContent?alt=sse"
    );
    assert_eq!(seen.header("x-goog-api-key"), Some("test-key"));
    assert_eq!(
        seen.body["systemInstruction"],
        json!({"parts": [{"text": "Be brief."}]})
    );
    assert_eq!(
        seen.body["contents"],
        json!([
            {"role": "user", "parts": [{"text": "Weather in Oslo?"}]},
            {"role": "model", "parts": [
                {"text": "Looking."},
                {"functionCall": {"name": "get_weather", "args": {"city": "Oslo"}}},
            ]},
            {"role": "user", "parts": [
                {"functionResponse": {"name": "get_weather", "response": {"name": "get_weather", "content": {"temp": 3}}}},
            ]},
        ])
    );
    assert_eq!(
        seen.body["tools"],
        json!([{"functionDeclarations": [{"name": "get_weather", "description": "Weather of a city",
            "parameters": {"type": "object", "properties": {"city": {"type": "string"}}, "required": ["city"]}}]}])
    );
    assert_eq!(seen.body["generationConfig"]["maxOutputTokens"], 256);
    assert_eq!(seen.body["generationConfig"]["temperature"], 0.2);
}

#[tokio::test]
async fn anthropic_and_google_whole_replies() {
    let server = serve(vec![Reply::json(
        200,
        json!({
            "content": [{"type": "text", "text": "Paris."}],
            "stop_reason": "max_tokens",
            "usage": {"input_tokens": 8, "output_tokens": 2},
        }),
    )])
    .await;
    let model = AnthropicModel::new("claude-test")
        .base_url(&server.url)
        .http(fast());
    let out = model
        .do_generate(CallOptions {
            messages: vec![ModelMessage::user("go")],
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(
        (out.text.as_str(), out.finish_reason),
        ("Paris.", FinishReason::Length)
    );
    assert_eq!(
        (
            out.usage.input_tokens,
            out.usage.output_tokens,
            out.usage.total_tokens
        ),
        (8, 2, 10)
    );
    assert_eq!(server.requests()[0].body.get("stream"), None);

    let server = serve(vec![Reply::json(
        200,
        json!({
            "candidates": [{"content": {"parts": [{"text": "Paris."}]}, "finishReason": "MAX_TOKENS"}],
            "usageMetadata": {"promptTokenCount": 8, "candidatesTokenCount": 2, "totalTokenCount": 10},
        }),
    )])
    .await;
    let model = GoogleModel::new("gemini-test")
        .base_url(&server.url)
        .http(fast());
    let out = model
        .do_generate(CallOptions {
            messages: vec![ModelMessage::user("go")],
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(
        (out.text.as_str(), out.finish_reason),
        ("Paris.", FinishReason::Length)
    );
    assert_eq!(
        server.requests()[0].path,
        "/models/gemini-test:generateContent"
    );
}

// ── the retry rule ───────────────────────────────────────────────────────────────────────────

async fn attempts(statuses: &[u16]) -> (usize, Result<String, Error>) {
    let replies = statuses
        .iter()
        .map(|s| {
            if *s == 200 {
                openai_text("ok")
            } else {
                Reply::json(*s, json!({"error": {"message": format!("status {s}")}}))
            }
        })
        .collect();
    let server = serve(replies).await;
    let model = OpenAICompatibleModel::new("m1", &server.url).http(fast());
    let out = model
        .do_generate(CallOptions {
            messages: vec![ModelMessage::user("go")],
            ..Default::default()
        })
        .await;
    // do_generate of this provider is not streamed; ask the stream too for a 200.
    (server.requests().len(), out.map(|r| r.text))
}

#[tokio::test]
async fn retries_408_409_429_and_5xx_then_succeeds() {
    for status in [408u16, 409, 429, 500, 502, 503] {
        let server = serve(vec![
            Reply::json(status, json!({"error": {"message": "again"}})),
            common::openai_json("ok"),
        ])
        .await;
        let model = OpenAICompatibleModel::new("m1", &server.url).http(fast());
        let out = model
            .do_generate(CallOptions {
                messages: vec![ModelMessage::user("go")],
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(out.text, "ok", "status {status} is retried");
        assert_eq!(server.requests().len(), 2, "status {status}: one retry");
    }
}

#[tokio::test]
async fn gives_up_after_max_retries_and_keeps_the_last_error() {
    let (n, out) = attempts(&[500, 500, 500, 500]).await;
    assert_eq!(n, 3, "the first try and two retries");
    match out.unwrap_err() {
        Error::Api {
            status, message, ..
        } => {
            assert_eq!(status, Some(500));
            assert_eq!(message, "status 500");
        }
        other => panic!("unexpected {other:?}"),
    }
}

#[tokio::test]
async fn does_not_retry_a_client_error() {
    for status in [400u16, 401, 403, 404, 422] {
        let (n, out) = attempts(&[status, 200]).await;
        assert_eq!(n, 1, "status {status} is final");
        assert!(matches!(out, Err(Error::Api { status: Some(s), .. }) if s == status));
    }
}

#[test]
fn retry_delay_reads_the_servers_headers() {
    let mut h = reqwest::header::HeaderMap::new();
    assert_eq!(retry_delay(None, 0, 2000).as_millis(), 2000);
    assert_eq!(
        retry_delay(None, 2, 2000).as_millis(),
        8000,
        "exponential backoff"
    );
    h.insert("retry-after", "3".parse().unwrap());
    assert_eq!(retry_delay(Some(&h), 0, 2000).as_millis(), 3000);
    h.insert("retry-after-ms", "150".parse().unwrap());
    assert_eq!(
        retry_delay(Some(&h), 0, 2000).as_millis(),
        150,
        "the ms header wins"
    );
    let mut far = reqwest::header::HeaderMap::new();
    far.insert("retry-after", "3600".parse().unwrap());
    assert_eq!(
        retry_delay(Some(&far), 1, 2000).as_millis(),
        4000,
        "an hour is not waited for"
    );
}

#[tokio::test]
async fn guard_a_model_call_follows_no_redirect() {
    // The address a redirect names is never asked.
    let elsewhere = serve(vec![common::openai_json("taken")]).await;
    for status in [301u16, 302, 303, 307, 308] {
        let location = format!("{}/v1/messages?token=in-the-query", elsewhere.url);
        let server = serve(vec![
            Reply::json(status, json!({})).header("location", &location),
        ])
        .await;
        let model = AnthropicModel::new("claude-test")
            .base_url(&server.url)
            .api_key("sk-very-secret")
            .http(fast());
        let err = model
            .do_generate(CallOptions {
                messages: vec![ModelMessage::user("go")],
                ..Default::default()
            })
            .await
            .unwrap_err();
        let shown = err.to_string();
        assert!(
            shown.contains(&format!("redirect (HTTP {status})")),
            "{shown}"
        );
        assert!(
            shown.contains(&format!("{}/v1/messages", elsewhere.url)),
            "{shown}"
        );
        assert!(
            !shown.contains("in-the-query") && !shown.contains("sk-very-secret"),
            "{shown}"
        );
        assert!(!err.is_retryable(), "{status}");
        assert_eq!(server.requests().len(), 1);
    }
    assert!(elsewhere.requests().is_empty());
}

// ── cancellation ─────────────────────────────────────────────────────────────────────────────

#[tokio::test]
async fn a_cancelled_call_ends_at_once() {
    let server = serve(vec![Reply::hang()]).await;
    let model = OpenAICompatibleModel::new("m1", &server.url).http(fast());
    let cancel = CancellationToken::new();
    let stop = cancel.clone();
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        stop.cancel();
    });
    let started = std::time::Instant::now();
    let out = model
        .do_generate(CallOptions {
            messages: vec![ModelMessage::user("go")],
            cancel,
            ..Default::default()
        })
        .await;
    assert!(out.unwrap_err().is_abort());
    assert!(started.elapsed().as_secs() < 5);
}

#[test]
fn a_spec_never_prints_its_key() {
    let spec = dudko_agent::ProviderModelSpec::new("openai", "gpt-test").api_key("sk-very-secret");
    let shown = format!("{spec:?}");
    assert!(!shown.contains("sk-very-secret"), "{shown}");
}

/// One reply through the model's STREAM, collected.
async fn streamed(model: &dyn LanguageModel, o: CallOptions) -> ModelResponse {
    use futures::StreamExt;
    let mut stream = model.do_stream(o).await.unwrap();
    let mut out = ModelResponse::default();
    while let Some(part) = stream.next().await {
        out.push(part.unwrap());
    }
    out
}

// ── A picture a tool returns (`ToolResultOutput::content`) ─────────────────────────────────────

/// The weather conversation, the tool answering with a text, a picture, a file whose type is a
/// wildcard and whose bytes match no signature (left out), a wildcard one whose bytes are a GIF
/// (its subtype sniffed, as the AI SDK's `resolveFullMediaType` does), a picture by URL and a PDF.
fn conversation_with_a_picture() -> CallOptions {
    use dudko_agent::llm::model::{ToolContentPart, ToolFileData};
    let mut call = conversation();
    call.messages[2] = ModelMessage {
        role: Role::Tool,
        content: vec![ContentPart::ToolResult {
            tool_call_id: "call_1".into(),
            tool_name: "get_weather".into(),
            output: ToolResultOutput::content(vec![
                ToolContentPart::Text("The radar:".into()),
                ToolContentPart::image("iVBORw0KGgo=", "image/png"),
                ToolContentPart::File {
                    media_type: "image/*".into(),
                    data: ToolFileData::Base64("AAAA".into()),
                    filename: None,
                },
                ToolContentPart::File {
                    media_type: "image/*".into(),
                    data: ToolFileData::Base64("R0lGODlhAQABAAAAACw=".into()),
                    filename: None,
                },
                ToolContentPart::File {
                    media_type: "image/png".into(),
                    data: ToolFileData::Url("https://example.com/radar.png".into()),
                    filename: None,
                },
                ToolContentPart::File {
                    media_type: "application/pdf".into(),
                    data: ToolFileData::Base64("JVBERi0=".into()),
                    filename: Some("report.pdf".into()),
                },
            ]),
        }],
    };
    call
}

#[tokio::test]
async fn anthropic_a_tool_result_with_a_picture_is_a_content_array() {
    let server = serve(vec![Reply::sse(&[
        json!({"type": "message_start", "message": {"usage": {"input_tokens": 1, "output_tokens": 0}}}),
        json!({"type": "message_delta", "delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": 1}}),
        json!({"type": "message_stop"}),
    ])])
    .await;
    let model = AnthropicModel::new("claude-test")
        .api_key("test-key")
        .base_url(format!("{}/v1", server.url))
        .http(fast());
    streamed(&model, conversation_with_a_picture()).await;
    let seen = &server.requests()[0];
    assert_eq!(
        seen.body["messages"][2],
        json!({"role": "user", "content": [
            {"type": "tool_result", "tool_use_id": "call_1", "content": [
                {"type": "text", "text": "The radar:"},
                {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": "iVBORw0KGgo="}},
                {"type": "image", "source": {"type": "base64", "media_type": "image/gif", "data": "R0lGODlhAQABAAAAACw="}},
                {"type": "image", "source": {"type": "url", "url": "https://example.com/radar.png"}},
                {"type": "document", "source": {"type": "base64", "media_type": "application/pdf", "data": "JVBERi0="}},
            ]},
        ]})
    );
}

#[tokio::test]
async fn google_a_tool_result_with_a_picture_rides_inside_the_function_response_on_gemini_3() {
    let server = serve(vec![
        Reply::sse(&[
            json!({"candidates": [{"content": {"parts": [{"text": "ok"}]}, "finishReason": "STOP"}]}),
        ]),
        Reply::sse(&[
            json!({"candidates": [{"content": {"parts": [{"text": "ok"}]}, "finishReason": "STOP"}]}),
        ]),
    ])
    .await;
    // A model whose functionResponse takes parts (the AI SDK's table: multimodal-responses).
    let model = GoogleModel::new("gemini-3-pro-preview")
        .api_key("test-key")
        .base_url(format!("{}/v1beta", server.url))
        .http(fast());
    streamed(&model, conversation_with_a_picture()).await;
    let seen = &server.requests()[0];
    assert_eq!(
        seen.body["contents"][2],
        json!({"role": "user", "parts": [
            {"functionResponse": {
                "name": "get_weather",
                "response": {"name": "get_weather", "content": "The radar:\n{\"type\":\"file\",\"mediaType\":\"image/png\",\"data\":{\"type\":\"url\",\"url\":\"https://example.com/radar.png\"}}"},
                "parts": [
                    {"inlineData": {"mimeType": "image/png", "data": "iVBORw0KGgo="}},
                    {"inlineData": {"mimeType": "image/gif", "data": "R0lGODlhAQABAAAAACw="}},
                    {"inlineData": {"mimeType": "application/pdf", "data": "JVBERi0="}},
                ],
            }},
        ]})
    );
    // An older model: the legacy layout, the picture as a part after its function response.
    let model = GoogleModel::new("gemini-2.5-flash")
        .api_key("test-key")
        .base_url(format!("{}/v1beta", server.url))
        .http(fast());
    streamed(&model, conversation_with_a_picture()).await;
    let seen = &server.requests()[1];
    assert_eq!(
        seen.body["contents"][2],
        json!({"role": "user", "parts": [
            {"functionResponse": {"name": "get_weather", "response": {"name": "get_weather", "content": "The radar:"}}},
            {"inlineData": {"mimeType": "image/png", "data": "iVBORw0KGgo="}},
            {"text": "Tool executed successfully and returned this image as a response"},
            {"inlineData": {"mimeType": "image/gif", "data": "R0lGODlhAQABAAAAACw="}},
            {"text": "Tool executed successfully and returned this image as a response"},
            {"text": "{\"type\":\"file\",\"mediaType\":\"image/png\",\"data\":{\"type\":\"url\",\"url\":\"https://example.com/radar.png\"}}"},
            {"inlineData": {"mimeType": "application/pdf", "data": "JVBERi0="}},
            {"text": "Tool executed successfully and returned this file as a response"},
        ]})
    );
}

#[test]
fn google_the_function_response_parts_table_and_its_rule() {
    use dudko_agent::providers::reasoning::google_function_response_parts as parts;
    assert!(parts("gemini-3-pro-preview"));
    assert!(parts("gemini-flash-latest"));
    assert!(!parts("gemini-2.5-flash"));
    assert!(!parts("gemma-3-27b-it"));
    // Not in the table: the rule (a Gemini past 2.x).
    assert!(parts("gemini-9-ultra"));
    assert!(!parts("gemini-1.5-pro-002"));
    assert!(!parts("gemini-2.0-flash-exp-01"));
    assert!(!parts("some-other-model"));
}

#[tokio::test]
async fn openai_a_tool_result_with_a_picture_is_its_json_text() {
    let server = serve(vec![openai_text("ok")]).await;
    let model = OpenAICompatibleModel::named("local", "m1", format!("{}/v1", server.url))
        .api_key("test-key")
        .http(fast());
    streamed(&model, conversation_with_a_picture()).await;
    let seen = &server.requests()[0];
    let content = seen.body["messages"][3]["content"].as_str().unwrap();
    let parts: Value = serde_json::from_str(content).unwrap();
    assert_eq!(parts[0], json!({"type": "text", "text": "The radar:"}));
    assert_eq!(parts[1]["mediaType"], "image/png");
}

// ── a stream that fails after the 200 ────────────────────────────────────────────────────────

fn openai_at(server: &common::Server, http: HttpSettings) -> OpenAICompatibleModel {
    OpenAICompatibleModel::new("m1", &server.url).http(http)
}

/// A stream that breaks off before it said anything.
fn broken() -> Reply {
    Reply::sse(&[json!({"choices": [{"index": 0, "delta": {"role": "assistant"}}]})]).cut()
}

fn prompt() -> GenerateOptions {
    GenerateOptions {
        prompt: Some("go".into()),
        ..Default::default()
    }
}

#[tokio::test]
async fn a_round_whose_stream_broke_is_asked_again_and_no_tool_runs_twice() {
    let server = serve(vec![
        common::openai_tool_call("note", json!({})),
        broken(),
        openai_text("done"),
    ])
    .await;
    let runs = Arc::new(AtomicU32::new(0));
    let counted = runs.clone();
    let mut tools = ToolSet::new();
    tools.insert(
        "note".into(),
        define_tool(
            "Write a note.",
            json!({"type": "object"}),
            move |_input, _ctx| {
                counted.fetch_add(1, Ordering::SeqCst);
                async { Ok(json!("written")) }
            },
        ),
    );
    let out = run_tool_loop(
        &openai_at(&server, fast()),
        ToolLoopOptions::new("go", &tools),
        &mut NoObserver,
    )
    .await
    .unwrap();
    assert_eq!(
        (out.text.as_str(), runs.load(Ordering::SeqCst)),
        ("done", 1)
    );
    let requests = server.requests();
    assert_eq!(requests.len(), 3);
    assert_eq!(
        requests[1].body, requests[2].body,
        "the same round, the round before it included"
    );
}

#[tokio::test]
async fn a_stream_that_keeps_breaking_gets_max_retries_more_requests() {
    let server = serve(vec![broken()]).await;
    let out = stream_text(&openai_at(&server, fast()), &prompt(), &mut |_| {}).await;
    assert!(
        matches!(out, Err(Error::Api { status: None, .. })),
        "{out:?}"
    );
    assert_eq!(server.requests().len(), 3, "the first try and two retries");
}

#[tokio::test]
async fn a_stream_that_broke_after_a_delta_is_not_asked_again() {
    for part in ["content", "reasoning_content"] {
        let cut =
            || Reply::sse(&[json!({"choices": [{"index": 0, "delta": {part: "Par"}}]})]).cut();
        let server = serve(vec![cut(), cut(), openai_text("Paris.")]).await;
        let model = openai_at(&server, fast());
        let mut seen = 0;
        let out = stream_text(&model, &prompt(), &mut |_| seen += 1).await;
        assert!(out.is_err(), "{part}");
        assert_eq!((seen, server.requests().len()), (1, 1), "{part}");

        let tools = ToolSet::new();
        let out = run_tool_loop(&model, ToolLoopOptions::new("go", &tools), &mut NoObserver).await;
        assert!(out.is_err(), "{part}");
        assert_eq!(server.requests().len(), 2, "{part}");
    }
}

#[tokio::test]
async fn a_stop_during_the_wait_for_a_retry_ends_at_once() {
    let server = serve(vec![broken()]).await;
    let slow = HttpSettings {
        retry_base_ms: 600_000,
        ..Default::default()
    };
    let model = openai_at(&server, slow);
    let stop = CancellationToken::new();
    let options = GenerateOptions {
        cancel: stop.clone(),
        ..prompt()
    };
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        stop.cancel();
    });
    let out = tokio::time::timeout(
        std::time::Duration::from_secs(10),
        stream_text(&model, &options, &mut |_| {}),
    )
    .await
    .expect("the stop ends the wait");
    assert!(matches!(out, Err(Error::Aborted(_))), "{out:?}");
    assert_eq!(server.requests().len(), 1);
}

#[tokio::test]
async fn an_error_event_of_a_stream_is_retried_or_not_by_what_it_says() {
    let anthropic = |kind: &str| {
        Reply::sse(&[
            json!({"type": "message_start", "message": {"usage": {}}}),
            json!({"type": "error", "error": {"type": kind, "message": "no"}}),
        ])
    };
    let anthropic_ok = Reply::sse(&[
        json!({"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": "ok"}}),
        json!({"type": "message_delta", "delta": {"stop_reason": "end_turn"}}),
    ]);
    let openai = |error: Value| Reply::sse(&[json!({"error": error})]);
    let google = |error: Value| Reply::sse(&[json!({"error": error})]);
    let google_ok = Reply::sse(&[
        json!({"candidates": [{"content": {"parts": [{"text": "ok"}]}, "finishReason": "STOP"}]}),
    ]);
    // (the provider, the failed reply, the reply after it, the status the event stands for)
    let cases = [
        (
            "anthropic",
            anthropic("overloaded_error"),
            anthropic_ok.clone(),
            Some(529),
        ),
        (
            "anthropic",
            anthropic("api_error"),
            anthropic_ok.clone(),
            Some(500),
        ),
        (
            "anthropic",
            anthropic("something_new"),
            anthropic_ok.clone(),
            None,
        ),
        (
            "anthropic",
            anthropic("invalid_request_error"),
            anthropic_ok.clone(),
            Some(400),
        ),
        (
            "anthropic",
            anthropic("authentication_error"),
            anthropic_ok.clone(),
            Some(401),
        ),
        (
            "openai",
            openai(json!({"message": "no", "type": "server_error"})),
            openai_text("ok"),
            Some(500),
        ),
        (
            "openai",
            openai(json!({"message": "no", "code": 502})),
            openai_text("ok"),
            Some(502),
        ),
        (
            "openai",
            openai(json!({"message": "no"})),
            openai_text("ok"),
            None,
        ),
        (
            "openai",
            openai(json!({"message": "no", "type": "invalid_request_error"})),
            openai_text("ok"),
            Some(400),
        ),
        (
            "openai",
            openai(json!({"message": "no", "code": "invalid_api_key"})),
            openai_text("ok"),
            Some(401),
        ),
        (
            "google",
            google(json!({"message": "no", "code": 503, "status": "UNAVAILABLE"})),
            google_ok.clone(),
            Some(503),
        ),
        (
            "google",
            google(json!({"message": "no", "status": "RESOURCE_EXHAUSTED"})),
            google_ok.clone(),
            Some(429),
        ),
        (
            "google",
            google(json!({"message": "no", "status": "INVALID_ARGUMENT"})),
            google_ok.clone(),
            Some(400),
        ),
        (
            "google",
            google(json!({"message": "no", "code": 403})),
            google_ok.clone(),
            Some(403),
        ),
    ];
    for (provider, failed, then, status) in cases {
        let body = failed.body.clone();
        let server = serve(vec![failed, then]).await;
        let model: Box<dyn LanguageModel> = match provider {
            "anthropic" => Box::new(
                AnthropicModel::new("claude-test")
                    .api_key("test-key")
                    .base_url(format!("{}/v1", server.url))
                    .http(fast()),
            ),
            "google" => Box::new(
                GoogleModel::new("gemini-test")
                    .api_key("test-key")
                    .base_url(format!("{}/v1beta", server.url))
                    .http(fast()),
            ),
            _ => Box::new(openai_at(&server, fast())),
        };
        let out = stream_text(&*model, &prompt(), &mut |_| {}).await;
        let again = status.is_none_or(|s| s == 429 || s >= 500);
        assert_eq!(server.requests().len(), if again { 2 } else { 1 }, "{body}");
        match out {
            Ok(r) => assert!(again && r.text == "ok", "{body}: {}", r.text),
            Err(Error::Api { status: s, .. }) => assert!(!again && s == status, "{body}: {s:?}"),
            Err(other) => panic!("{body}: {other:?}"),
        }
    }
}

/// What the AI SDK's packages send (`@ai-sdk/deepseek` 3.0.105,
/// `@ai-sdk/openai-compatible` 3.0.112).
#[test]
fn a_thinking_level_in_each_providers_request() {
    const LEVELS: [Option<&str>; 9] = [
        None,
        Some("provider-default"),
        Some("none"),
        Some("minimal"),
        Some("low"),
        Some("medium"),
        Some("high"),
        Some("xhigh"),
        Some("max"),
    ];
    // The thinking fields of the request at each of `LEVELS`.
    let sent = |provider: &str, options: Option<Value>| -> Vec<Value> {
        LEVELS
            .iter()
            .map(|level| {
                let mut call = CallOptions {
                    messages: vec![ModelMessage::user("x")],
                    reasoning: level.map(str::to_string),
                    ..Default::default()
                };
                if let Some(options) = &options {
                    call.provider_options
                        .insert(provider.to_string(), options.clone());
                }
                let body = OpenAICompatibleModel::named(provider, "m1", "http://127.0.0.1:1/v1")
                    .request_body(&call, false)
                    .unwrap();
                let fields = body
                    .as_object()
                    .unwrap()
                    .iter()
                    .filter(|(k, _)| *k == "reasoning_effort" || *k == "thinking")
                    .map(|(k, v)| (k.clone(), v.clone()));
                Value::Object(fields.collect())
            })
            .collect()
    };
    let nothing = || json!({});
    let off = || json!({"thinking": {"type": "disabled"}});
    let on = |effort: &str| json!({"thinking": {"type": "enabled"}, "reasoning_effort": effort});
    let effort = |level: &str| json!({"reasoning_effort": level});

    assert_eq!(
        sent("deepseek", None),
        [
            nothing(),
            nothing(),
            off(),
            on("low"),
            on("low"),
            on("low"),
            on("high"),
            on("high"),
            on("max"),
        ]
    );
    // The call's own options win over the level (at `low`).
    let own = |options: Value| sent("deepseek", Some(options))[4].clone();
    assert_eq!(own(json!({"reasoningEffort": "medium"})), on("high"));
    assert_eq!(own(json!({"reasoningEffort": "xhigh"})), on("max"));
    assert_eq!(own(json!({"thinking": {"type": "adaptive"}})), on("low"));
    // The level `none` names no effort, even with thinking forced on.
    assert_eq!(
        sent("deepseek", Some(json!({"thinking": {"type": "enabled"}})))[2],
        json!({"thinking": {"type": "enabled"}})
    );
    assert_eq!(
        own(json!({"thinking": {"type": "disabled"}, "reasoningEffort": "high"})),
        off()
    );

    // An endpoint of your own: the level as it is, `none` included.
    let as_it_is: Vec<Value> = LEVELS
        .iter()
        .map(|level| match level {
            None | Some("provider-default") => nothing(),
            Some(level) => effort(level),
        })
        .collect();
    assert_eq!(sent("local", None), as_it_is);
    assert_eq!(
        sent("local", Some(json!({"reasoningEffort": "own"}))),
        vec![effort("own"); LEVELS.len()]
    );
    // xAI: nothing for `none`.
    let mut xai = as_it_is;
    xai[2] = nothing();
    assert_eq!(sent("xai", None), xai);
}

// ── OpenAI's reasoning models ────────────────────────────────────────────────────────────────

#[test]
fn an_openai_reasoning_model_gets_max_completion_tokens_and_a_temperature_only_where_it_takes_one()
{
    let body = |provider: &str, id: &str, level: Option<&str>| {
        OpenAICompatibleModel::named(provider, id, "http://127.0.0.1:1/v1")
            .request_body(
                &CallOptions {
                    messages: vec![ModelMessage::user("x")],
                    max_output_tokens: Some(100),
                    temperature: Some(0.2),
                    reasoning: level.map(str::to_string),
                    ..Default::default()
                },
                false,
            )
            .unwrap()
    };
    let sent = |b: &Value| {
        (
            b.get("max_tokens").and_then(Value::as_u64),
            b.get("max_completion_tokens").and_then(Value::as_u64),
            b.get("temperature").and_then(Value::as_f64),
        )
    };
    let reasoning = (None, Some(100), None);
    for id in [
        "gpt-5.4-mini",
        "gpt-5",
        "o4-mini",
        "gpt-5-2099-01-01",
        "gpt-7",
    ] {
        assert_eq!(sent(&body("openai", id, None)), reasoning, "{id}");
    }
    assert_eq!(sent(&body("openai", "gpt-5.2", Some("high"))), reasoning);
    // Reasoning off: the models that sample then take the temperature, no other one does.
    let off = body("openai", "gpt-5.2", Some("none"));
    assert_eq!(off["reasoning_effort"], "none");
    assert_eq!(sent(&off), (None, Some(100), Some(0.2)));
    assert_eq!(sent(&body("openai", "gpt-5", Some("none"))), reasoning);
    for id in ["gpt-4o", "gpt-4.1-mini", "gpt-5-chat-latest", "my-model"] {
        assert_eq!(
            sent(&body("openai", id, None)),
            (Some(100), None, Some(0.2)),
            "{id}"
        );
    }
    for id in [
        "gpt-4o-search-preview",
        "gpt-4o-mini-search-preview-2025-03-11",
    ] {
        assert_eq!(
            sent(&body("openai", id, None)),
            (Some(100), None, None),
            "{id}"
        );
    }
    for provider in ["xai", "openrouter", "openai-compatible"] {
        assert_eq!(
            sent(&body(provider, "gpt-5", None)),
            (Some(100), None, Some(0.2)),
            "{provider}"
        );
    }
}

// ── the bound of a stream's line and event ────────────────────────────────────────────────────

/// Feed `head`, `times` copies of `piece` and `tail` to a parser; its events and whether it
/// refused.
fn parsed(head: &[u8], piece: &[u8], times: usize, tail: &[u8]) -> (Vec<SseEvent>, bool) {
    let mut parser = SseParser::new();
    let mut events = parser.push(head);
    for _ in 0..times {
        events.extend(parser.push(piece));
    }
    events.extend(parser.push(tail));
    events.extend(parser.finish());
    (events, parser.refused())
}

#[test]
fn a_24_mib_event_passes_and_a_line_or_an_event_past_the_bound_is_refused() {
    let mib = vec![b'a'; 1 << 20];
    let (events, refused) = parsed(b"data: ", &mib, 24, b"\n\n");
    assert!(!refused);
    assert_eq!((events.len(), events[0].data.len()), (1, 24 << 20));
    let past = MAX_SSE_EVENT_BYTES / mib.len() + 1;
    // A line that does not end: refused while it arrives, not when it is over.
    let mut parser = SseParser::new();
    parser.push(b"data: ");
    for _ in 0..past {
        parser.push(&mib);
    }
    assert!(parser.refused());
    assert!(parser.push(b"\n\ndata: after\n\n").is_empty());
    assert!(parser.finish().is_empty());
    // An event that does not end, of lines that each do.
    let mut line = b"data: ".to_vec();
    line.extend(&mib);
    line.push(b'\n');
    let (events, refused) = parsed(b"", &line, past, b"\n");
    assert!(refused && events.is_empty(), "{}", events.len());
}

#[tokio::test]
async fn a_reply_past_the_bound_fails_and_is_not_asked_for_again() {
    let mut endless = Reply::sse(&[]);
    endless.body = format!("data: {}", "a".repeat(MAX_SSE_EVENT_BYTES + (1 << 20)));
    let server = serve(vec![endless]).await;
    let err = stream_text(&openai_at(&server, fast()), &prompt(), &mut |_| {})
        .await
        .unwrap_err();
    assert!(err.to_string().contains("larger than"), "{err}");
    assert_eq!(server.requests().len(), 1);
}
