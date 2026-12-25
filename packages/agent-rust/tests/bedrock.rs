//! Amazon Bedrock (Converse): SigV4 against AWS's own test suite, the request and the reply,
//! the binary event stream, and the guards that keep AWS credentials out of what is sent and
//! printed. Loopback only; every credential here is AWS's documented example or a made-up
//! marker, never a real one.

mod common;

use common::{Reply, serve};
use dudko_agent::llm::model::{
    CallOptions, ContentPart, FinishReason, JsonResponseFormat, LanguageModel, ModelMessage,
    OutputKind, Role, StreamPart, ToolChoice, ToolContentPart, ToolFileData, ToolResultOutput,
    ToolSpec,
};
use dudko_agent::providers::aws_credentials::EnvReader;
use dudko_agent::providers::bedrock::{
    EventStreamDecoder, amz_date, bedrock_auth_of, encode_event_message, sign_v4,
};
use dudko_agent::providers::http_util::HttpSettings;
use dudko_agent::providers::registry::{build_model, call_provider_options};
use dudko_agent::{AwsCredentials, BedrockAuth, BedrockModel, ModelRef, ProviderModelSpec};
use futures::StreamExt;
use serde_json::{Map, Value, json};
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

const EXAMPLE_KEY_ID: &str = "AKIDEXAMPLE";
const EXAMPLE_SECRET: &str = "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY";
// Markers, not credentials: a test fails if one of them is found in what went out.
const SECRET_MARKER: &str = "SECRET-MARKER-never-on-the-wire";
const TOKEN_MARKER: &str = "SESSION-MARKER-token";

fn example() -> AwsCredentials {
    AwsCredentials {
        access_key_id: EXAMPLE_KEY_ID.into(),
        secret_access_key: EXAMPLE_SECRET.into(),
        session_token: None,
    }
}

fn http() -> HttpSettings {
    HttpSettings {
        max_retries: 0,
        ..Default::default()
    }
}

fn signature_of(headers: &[(String, String)]) -> String {
    let auth = &headers
        .iter()
        .find(|(k, _)| k == "authorization")
        .unwrap()
        .1;
    auth.rsplit("Signature=").next().unwrap().to_string()
}

#[test]
fn sign_v4_matches_aws_test_suite_get_and_post_vanilla() {
    let host = vec![("host".to_string(), "example.amazonaws.com".to_string())];
    let get = sign_v4(
        "GET",
        "/",
        "",
        &host,
        b"",
        "us-east-1",
        "service",
        &example(),
        "20150830T123600Z",
    );
    assert_eq!(
        signature_of(&get),
        "5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31"
    );
    let auth = &get.iter().find(|(k, _)| k == "authorization").unwrap().1;
    assert_eq!(
        auth,
        "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31"
    );
    let post = sign_v4(
        "POST",
        "/",
        "",
        &host,
        b"",
        "us-east-1",
        "service",
        &example(),
        "20150830T123600Z",
    );
    assert_eq!(
        signature_of(&post),
        "5da7c1a2acd57cee7505fc6676e4e544621c30862966e37dddb68e92efbe5d6b"
    );
    assert!(
        post.iter()
            .any(|(k, v)| k == "x-amz-date" && v == "20150830T123600Z")
    );
}

#[test]
fn sign_v4_encodes_a_model_path_twice_and_signs_the_session_token() {
    // The model id's `:` is `%3A` on the wire and `%253A` in the canonical request (a service
    // other than S3). The expected value was computed independently from the SigV4 spec.
    let creds = AwsCredentials {
        session_token: Some("SESSIONTOKEN".into()),
        ..example()
    };
    let out = sign_v4(
        "POST",
        "/model/anthropic.claude-3-haiku-20240307-v1%3A0/converse",
        "",
        &[
            (
                "host".into(),
                "bedrock-runtime.us-east-1.amazonaws.com".into(),
            ),
            ("content-type".into(), "application/json".into()),
        ],
        br#"{"messages":[]}"#,
        "us-east-1",
        "bedrock",
        &creds,
        "20150830T123600Z",
    );
    assert_eq!(
        signature_of(&out),
        "5ef463fd4fa22a4d1f7f6d07e0ffe7018c266beca1196454aeffcc62e81657eb"
    );
    assert!(
        out.iter()
            .any(|(k, v)| k == "x-amz-security-token" && v == "SESSIONTOKEN")
    );
    let auth = &out.iter().find(|(k, _)| k == "authorization").unwrap().1;
    assert!(auth.contains("SignedHeaders=content-type;host;x-amz-date;x-amz-security-token"));
}

#[test]
fn amz_date_formats_a_moment() {
    let at = std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_440_938_160);
    assert_eq!(amz_date(at), "20150830T123600Z");
    let leap = std::time::UNIX_EPOCH + std::time::Duration::from_secs(951_782_400);
    assert_eq!(amz_date(leap), "20000229T000000Z");
}

fn sigv4_model(url: &str) -> BedrockModel {
    BedrockModel::new(
        "anthropic.claude-3-haiku-20240307-v1:0",
        "us-east-1",
        BedrockAuth::SigV4(AwsCredentials {
            access_key_id: "AKIDMARKER".into(),
            secret_access_key: SECRET_MARKER.into(),
            session_token: Some(TOKEN_MARKER.into()),
        }),
    )
    .base_url(url)
    .http(http())
}

fn converse_reply() -> Reply {
    Reply::json(
        200,
        json!({
            "output": {"message": {"role": "assistant", "content": [
                {"reasoningContent": {"reasoningText": {"text": "thinking", "signature": "sig-1"}}},
                {"text": "Hello"},
                {"toolUse": {"toolUseId": "tu-1", "name": "lookup", "input": {"q": "x"}}},
            ]}},
            "stopReason": "tool_use",
            "usage": {"inputTokens": 10, "outputTokens": 5, "totalTokens": 15,
                      "cacheReadInputTokens": 3, "cacheWriteInputTokens": 2},
        }),
    )
}

#[tokio::test]
async fn guard_secret_access_key_is_never_sent_and_the_signature_verifies() {
    let server = serve(vec![converse_reply()]).await;
    let model = sigv4_model(&server.url);
    let o = CallOptions {
        messages: vec![ModelMessage::user("hi")],
        ..Default::default()
    };
    model.do_generate(o).await.unwrap();
    let seen = &server.requests()[0];
    assert_eq!(
        seen.path,
        "/model/anthropic.claude-3-haiku-20240307-v1%3A0/converse"
    );
    let everything = format!(
        "{} {:?} {}",
        seen.path,
        seen.headers,
        String::from_utf8_lossy(&seen.raw)
    );
    assert!(
        !everything.contains(SECRET_MARKER),
        "the secret went out: {everything}"
    );
    let auth = seen.header("authorization").unwrap();
    let date = seen.header("x-amz-date").unwrap();
    assert!(auth.starts_with(&format!(
        "AWS4-HMAC-SHA256 Credential=AKIDMARKER/{}/us-east-1/bedrock/aws4_request, ",
        &date[..8]
    )));
    assert_eq!(seen.header("x-amz-security-token"), Some(TOKEN_MARKER));
    // The signature is over what arrived: the same request signed again gives the same value.
    let host = server.url.trim_start_matches("http://").to_string();
    let again = sign_v4(
        "POST",
        &seen.path,
        "",
        &[
            ("host".into(), host),
            ("content-type".into(), "application/json".into()),
        ],
        &seen.raw,
        "us-east-1",
        "bedrock",
        &AwsCredentials {
            access_key_id: "AKIDMARKER".into(),
            secret_access_key: SECRET_MARKER.into(),
            session_token: Some(TOKEN_MARKER.into()),
        },
        date,
    );
    assert_eq!(
        auth,
        again.iter().find(|(k, _)| k == "authorization").unwrap().1
    );
}

#[test]
fn guard_debug_never_prints_a_secret_or_a_key() {
    let model = sigv4_model("http://127.0.0.1:1");
    let printed = format!("{model:?}");
    assert!(!printed.contains(SECRET_MARKER), "{printed}");
    assert!(!printed.contains(TOKEN_MARKER), "{printed}");
    assert!(printed.contains("AKIDMARKER"));
    let keyed = BedrockModel::new("m", "us-east-1", BedrockAuth::ApiKey("KEY-MARKER".into()));
    assert!(!format!("{keyed:?}").contains("KEY-MARKER"));
}

#[tokio::test]
async fn guard_factory_options_never_reach_a_call_or_the_wire() {
    let server = serve(vec![converse_reply()]).await;
    let mut options = Map::new();
    options.insert("region".into(), json!("eu-west-1"));
    options.insert("accessKeyId".into(), json!("AKIDMARKER"));
    options.insert("secretAccessKey".into(), json!(SECRET_MARKER));
    options.insert("sessionToken".into(), json!(TOKEN_MARKER));
    options.insert(
        "bedrock".into(),
        json!({"additionalModelRequestFields": {"top_k": 5}}),
    );
    let spec = ProviderModelSpec {
        provider_options: options,
        ..ProviderModelSpec::new("amazon-bedrock", "amazon.nova-lite-v1:0").base_url(&server.url)
    };
    // What every call of the model carries: the namespaced options, no factory option.
    let laid = call_provider_options(&spec);
    assert_eq!(laid.keys().collect::<Vec<_>>(), ["bedrock"]);
    let warn = |_: &str| {};
    let model = build_model(&ModelRef::Spec(spec), None, "test", &http(), &warn)
        .await
        .unwrap();
    assert_eq!(model.provider(), "amazon-bedrock");
    model
        .do_generate(CallOptions {
            messages: vec![ModelMessage::user("hi")],
            ..Default::default()
        })
        .await
        .unwrap();
    let seen = &server.requests()[0];
    let body = String::from_utf8_lossy(&seen.raw).to_string();
    assert!(
        !body.contains(SECRET_MARKER) && !body.contains("AKIDMARKER"),
        "{body}"
    );
    assert!(!format!("{:?}", seen.headers).contains(SECRET_MARKER));
    // The namespaced options still reach the request; the region signs it.
    assert_eq!(seen.body["additionalModelRequestFields"]["top_k"], 5);
    assert!(
        seen.header("authorization")
            .unwrap()
            .contains("/eu-west-1/bedrock/aws4_request")
    );
}

#[tokio::test]
async fn an_api_key_goes_as_a_bearer_token_and_no_signature() {
    let server = serve(vec![converse_reply()]).await;
    let model = BedrockModel::new(
        "amazon.nova-lite-v1:0",
        "us-east-1",
        BedrockAuth::ApiKey("bedrock-api-key-marker".into()),
    )
    .base_url(&server.url)
    .http(http());
    model
        .do_generate(CallOptions {
            messages: vec![ModelMessage::user("hi")],
            ..Default::default()
        })
        .await
        .unwrap();
    let seen = &server.requests()[0];
    assert_eq!(
        seen.header("authorization"),
        Some("Bearer bedrock-api-key-marker")
    );
    assert_eq!(seen.header("x-amz-date"), None);
}

#[test]
fn credentials_come_from_options_then_the_environment() {
    let none: EnvReader = Arc::new(|_: &str| None);
    let err = bedrock_auth_of(&Map::new(), Some("k".into()), &none).unwrap_err();
    assert!(err.to_string().contains("no region"), "{err}");

    let env: EnvReader = Arc::new(|v: &str| match v {
        "AWS_REGION" => Some("us-west-2".to_string()),
        "AWS_ACCESS_KEY_ID" => Some("AKIDENV".to_string()),
        "AWS_SECRET_ACCESS_KEY" => Some("secret-env".to_string()),
        _ => None,
    });
    let (region, auth) = bedrock_auth_of(&Map::new(), None, &env).unwrap();
    assert_eq!(region, "us-west-2");
    match auth {
        BedrockAuth::SigV4(c) => {
            assert_eq!(c.access_key_id, "AKIDENV");
            assert_eq!(c.session_token, None);
        }
        other => panic!("{other:?}"),
    }
    // An API key wins over AWS credentials; options win over the environment.
    let mut options = Map::new();
    options.insert("region".into(), json!("eu-central-1"));
    let (region, auth) = bedrock_auth_of(&options, Some("api-key".into()), &env).unwrap();
    assert_eq!(region, "eu-central-1");
    assert!(matches!(auth, BedrockAuth::ApiKey(k) if k == "api-key"));

    let region_only: EnvReader =
        Arc::new(|v: &str| (v == "AWS_REGION").then(|| "us-east-1".to_string()));
    let err = bedrock_auth_of(&Map::new(), None, &region_only).unwrap_err();
    assert!(err.to_string().contains("no credentials"), "{err}");
    let bearer: EnvReader = Arc::new(|v: &str| match v {
        "AWS_REGION" => Some("us-east-1".to_string()),
        "AWS_BEARER_TOKEN_BEDROCK" => Some("env-bearer".to_string()),
        _ => None,
    });
    let (_, auth) = bedrock_auth_of(&Map::new(), None, &bearer).unwrap();
    assert!(matches!(auth, BedrockAuth::ApiKey(k) if k == "env-bearer"));
}

#[test]
fn the_request_body_is_converse_shaped() {
    let model = BedrockModel::new(
        "anthropic.claude-sonnet-4-v1:0",
        "us-east-1",
        BedrockAuth::ApiKey("k".into()),
    );
    let o = CallOptions {
        system: Some("be brief".into()),
        messages: vec![
            ModelMessage {
                role: Role::User,
                content: vec![
                    ContentPart::Text("look".into()),
                    ContentPart::File {
                        data: Some("iVBORw0KGgo=".into()),
                        url: None,
                        media_type: "image/png".into(),
                        name: None,
                    },
                    ContentPart::File {
                        data: Some("JVBERi0=".into()),
                        url: None,
                        media_type: "application/pdf".into(),
                        name: None,
                    },
                ],
            },
            ModelMessage {
                role: Role::Assistant,
                content: vec![
                    ContentPart::Reasoning {
                        text: "hmm".into(),
                        signature: Some("sig".into()),
                    },
                    ContentPart::ToolCall {
                        tool_call_id: "tu-1".into(),
                        tool_name: "lookup".into(),
                        input: json!({"q": 1}),
                        signature: None,
                    },
                ],
            },
            ModelMessage {
                role: Role::Tool,
                content: vec![ContentPart::ToolResult {
                    tool_call_id: "tu-1".into(),
                    tool_name: "lookup".into(),
                    output: ToolResultOutput {
                        kind: OutputKind::ErrorText,
                        value: json!("failed"),
                    },
                }],
            },
            ModelMessage {
                role: Role::Tool,
                content: vec![ContentPart::ToolResult {
                    tool_call_id: "tu-2".into(),
                    tool_name: "shot".into(),
                    output: ToolResultOutput::content(vec![
                        ToolContentPart::Text("a picture".into()),
                        ToolContentPart::File {
                            media_type: "image/jpeg".into(),
                            data: ToolFileData::Base64("/9j/".into()),
                            filename: None,
                        },
                    ]),
                }],
            },
        ],
        tools: vec![ToolSpec {
            name: "lookup".into(),
            description: "Look up".into(),
            input_schema: json!({"type": "object"}),
        }],
        tool_choice: Some(ToolChoice::Required),
        temperature: Some(0.3),
        max_output_tokens: Some(1000),
        reasoning: Some("low".into()),
        ..Default::default()
    };
    let body = model.request_body(&o);
    assert_eq!(body["system"], json!([{"text": "be brief"}]));
    let messages = body["messages"].as_array().unwrap();
    // Tool results are user turns; consecutive ones merge into one.
    assert_eq!(messages.len(), 3);
    assert_eq!(messages[0]["role"], "user");
    assert_eq!(
        messages[0]["content"][1],
        json!({"image": {"format": "png", "source": {"bytes": "iVBORw0KGgo="}}})
    );
    assert_eq!(
        messages[0]["content"][2],
        json!({"document": {"format": "pdf", "name": "document-1", "source": {"bytes": "JVBERi0="}}})
    );
    assert_eq!(
        messages[1]["content"][0],
        json!({"reasoningContent": {"reasoningText": {"text": "hmm", "signature": "sig"}}})
    );
    assert_eq!(
        messages[1]["content"][1],
        json!({"toolUse": {"toolUseId": "tu-1", "name": "lookup", "input": {"q": 1}}})
    );
    assert_eq!(
        messages[2]["content"][0],
        json!({"toolResult": {"toolUseId": "tu-1", "content": [{"text": "failed"}], "status": "error"}})
    );
    assert_eq!(
        messages[2]["content"][1],
        json!({"toolResult": {"toolUseId": "tu-2", "content": [
            {"text": "a picture"},
            {"image": {"format": "jpeg", "source": {"bytes": "/9j/"}}},
        ]}})
    );
    assert_eq!(
        body["toolConfig"],
        json!({"tools": [{"toolSpec": {"name": "lookup", "description": "Look up",
            "inputSchema": {"json": {"type": "object"}}}}], "toolChoice": {"any": {}}})
    );
    // A thinking level on an Anthropic model: Anthropic's budget, no temperature, room for both.
    assert_eq!(
        body["additionalModelRequestFields"]["thinking"],
        json!({"type": "enabled", "budget_tokens": 2048})
    );
    assert_eq!(body["inferenceConfig"], json!({"maxTokens": 3048}));
}

#[test]
fn structured_output_is_a_forced_json_tool_and_tool_choice_none_sends_no_tools() {
    let model = BedrockModel::new(
        "amazon.nova-lite-v1:0",
        "us-east-1",
        BedrockAuth::ApiKey("k".into()),
    );
    let o = CallOptions {
        messages: vec![ModelMessage::user("x")],
        response_format: Some(JsonResponseFormat {
            schema: json!({"type": "object"}),
            name: "answer".into(),
            description: None,
        }),
        temperature: Some(0.0),
        reasoning: Some("high".into()),
        ..Default::default()
    };
    let body = model.request_body(&o);
    assert_eq!(
        body["toolConfig"]["toolChoice"],
        json!({"tool": {"name": "json"}})
    );
    assert_eq!(body["toolConfig"]["tools"][0]["toolSpec"]["name"], "json");
    // Not an Anthropic model: a level is not turned into Anthropic's thinking.
    assert!(body.get("additionalModelRequestFields").is_none());
    assert_eq!(body["inferenceConfig"], json!({"temperature": 0.0}));

    let none = CallOptions {
        messages: vec![ModelMessage::user("x")],
        tools: vec![ToolSpec {
            name: "t".into(),
            description: "d".into(),
            input_schema: json!({}),
        }],
        tool_choice: Some(ToolChoice::None),
        ..Default::default()
    };
    assert!(model.request_body(&none).get("toolConfig").is_none());
}

#[tokio::test]
async fn converse_reply_is_read_into_text_reasoning_tool_calls_and_usage() {
    let server = serve(vec![converse_reply()]).await;
    let r = sigv4_model(&server.url)
        .do_generate(CallOptions {
            messages: vec![ModelMessage::user("hi")],
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(r.text, "Hello");
    assert_eq!(r.reasoning, "thinking");
    assert_eq!(r.reasoning_signature.as_deref(), Some("sig-1"));
    assert_eq!(r.tool_calls.len(), 1);
    assert_eq!(r.tool_calls[0].tool_call_id, "tu-1");
    assert_eq!(r.tool_calls[0].input_text, r#"{"q":"x"}"#);
    assert_eq!(r.finish_reason, FinishReason::ToolCalls);
    assert_eq!(r.usage.input_tokens, 15);
    assert_eq!(r.usage.cached_input_tokens, 3);
    assert_eq!(r.usage.cache_write_tokens, 2);
    assert_eq!(r.usage.output_tokens, 5);
}

#[tokio::test]
async fn an_error_status_is_an_api_error_with_the_service_message() {
    let server = serve(vec![Reply::json(
        400,
        json!({"message": "The provided model identifier is invalid."}),
    )])
    .await;
    let err = sigv4_model(&server.url)
        .do_generate(CallOptions {
            messages: vec![ModelMessage::user("hi")],
            ..Default::default()
        })
        .await
        .unwrap_err();
    let text = err.to_string();
    assert!(text.contains("model identifier is invalid"), "{text}");
    assert!(!text.contains(SECRET_MARKER));
}

fn event(kind: &str, payload: Value) -> Vec<u8> {
    encode_event_message(
        &[
            (":event-type", kind),
            (":content-type", "application/json"),
            (":message-type", "event"),
        ],
        payload.to_string().as_bytes(),
    )
}

#[test]
fn the_decoder_takes_any_chunking_and_refuses_a_bad_checksum() {
    let mut bytes = event("messageStart", json!({"role": "assistant"}));
    bytes.extend(event(
        "contentBlockDelta",
        json!({"contentBlockIndex": 0, "delta": {"text": "Hi"}}),
    ));
    let mut d = EventStreamDecoder::new();
    let mut got = vec![];
    for b in &bytes {
        got.extend(d.push(std::slice::from_ref(b)).unwrap());
    }
    assert_eq!(got.len(), 2);
    assert_eq!(got[1].headers[":event-type"], "contentBlockDelta");
    assert_eq!(
        serde_json::from_slice::<Value>(&got[1].payload).unwrap()["delta"]["text"],
        "Hi"
    );

    let mut broken = event("messageStop", json!({"stopReason": "end_turn"}));
    let at = broken.len() - 6;
    broken[at] ^= 0xFF;
    let err = EventStreamDecoder::new().push(&broken).unwrap_err();
    assert!(err.to_string().contains("checksum"), "{err}");

    let mut prelude = event("messageStop", json!({}));
    prelude[2] ^= 0x01;
    assert!(EventStreamDecoder::new().push(&prelude).is_err());
}

/// A loopback server that answers every request with `body` (binary) and keeps the requests.
async fn serve_bytes(body: Vec<u8>) -> (String, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let seen: Arc<Mutex<Vec<String>>> = Arc::default();
    let log = seen.clone();
    tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
            let (body, log) = (body.clone(), log.clone());
            tokio::spawn(async move {
                let mut buf = vec![];
                let mut chunk = [0u8; 8192];
                loop {
                    let n = socket.read(&mut chunk).await.unwrap_or(0);
                    if n == 0 {
                        return;
                    }
                    buf.extend_from_slice(&chunk[..n]);
                    let text = String::from_utf8_lossy(&buf).to_string();
                    if let Some(at) = text.find("\r\n\r\n") {
                        let length = text[..at]
                            .lines()
                            .filter_map(|l| l.split_once(':'))
                            .find(|(k, _)| k.eq_ignore_ascii_case("content-length"))
                            .and_then(|(_, v)| v.trim().parse::<usize>().ok())
                            .unwrap_or(0);
                        if buf.len() >= at + 4 + length {
                            log.lock().unwrap().push(text);
                            break;
                        }
                    }
                }
                let head = format!(
                    "HTTP/1.1 200 OK\r\ncontent-type: application/vnd.amazon.eventstream\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                    body.len()
                );
                let _ = socket.write_all(head.as_bytes()).await;
                let _ = socket.write_all(&body).await;
                let _ = socket.shutdown().await;
            });
        }
    });
    (url, seen)
}

async fn parts_of(model: &BedrockModel, o: CallOptions) -> Vec<StreamPart> {
    let mut s = model.do_stream(o).await.unwrap();
    let mut out = vec![];
    while let Some(p) = s.next().await {
        out.push(p.unwrap());
    }
    out
}

#[tokio::test]
async fn converse_stream_yields_text_reasoning_a_tool_call_and_the_finish() {
    let mut body = event("messageStart", json!({"role": "assistant"}));
    for e in [
        (
            "contentBlockDelta",
            json!({"contentBlockIndex": 0, "delta": {"reasoningContent": {"text": "let me see"}}}),
        ),
        (
            "contentBlockDelta",
            json!({"contentBlockIndex": 0, "delta": {"reasoningContent": {"signature": "sig-9"}}}),
        ),
        (
            "contentBlockDelta",
            json!({"contentBlockIndex": 1, "delta": {"text": "Hel"}}),
        ),
        (
            "contentBlockDelta",
            json!({"contentBlockIndex": 1, "delta": {"text": "lo"}}),
        ),
        (
            "contentBlockStart",
            json!({"contentBlockIndex": 2, "start": {"toolUse": {"toolUseId": "tu-7", "name": "lookup"}}}),
        ),
        (
            "contentBlockDelta",
            json!({"contentBlockIndex": 2, "delta": {"toolUse": {"input": "{\"q\":"}}}),
        ),
        (
            "contentBlockDelta",
            json!({"contentBlockIndex": 2, "delta": {"toolUse": {"input": "\"x\"}"}}}),
        ),
        ("contentBlockStop", json!({"contentBlockIndex": 2})),
        ("messageStop", json!({"stopReason": "tool_use"})),
        (
            "metadata",
            json!({"usage": {"inputTokens": 7, "outputTokens": 4, "totalTokens": 11}}),
        ),
    ] {
        body.extend(event(e.0, e.1));
    }
    let (url, seen) = serve_bytes(body).await;
    let parts = parts_of(
        &sigv4_model(&url),
        CallOptions {
            messages: vec![ModelMessage::user("hi")],
            ..Default::default()
        },
    )
    .await;
    assert!(
        seen.lock().unwrap()[0]
            .starts_with("POST /model/anthropic.claude-3-haiku-20240307-v1%3A0/converse-stream ")
    );
    let text: String = parts
        .iter()
        .filter_map(|p| match p {
            StreamPart::TextDelta(t) => Some(t.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(text, "Hello");
    assert!(
        parts
            .iter()
            .any(|p| matches!(p, StreamPart::ReasoningDelta(t) if t == "let me see"))
    );
    assert!(
        parts
            .iter()
            .any(|p| matches!(p, StreamPart::ReasoningSignature(s) if s == "sig-9"))
    );
    let call = parts
        .iter()
        .find_map(|p| match p {
            StreamPart::ToolCall(c) => Some(c.clone()),
            _ => None,
        })
        .unwrap();
    assert_eq!(call.tool_call_id, "tu-7");
    assert_eq!(call.input_text, r#"{"q":"x"}"#);
    match parts.last().unwrap() {
        StreamPart::Finish {
            finish_reason,
            usage,
        } => {
            assert_eq!(*finish_reason, FinishReason::ToolCalls);
            assert_eq!(usage.input_tokens, 7);
            assert_eq!(usage.output_tokens, 4);
        }
        other => panic!("{other:?}"),
    }
}

#[tokio::test]
async fn a_streamed_json_tool_is_the_text_and_an_exception_frame_is_an_error() {
    let mut body = vec![];
    for e in [
        (
            "contentBlockStart",
            json!({"contentBlockIndex": 0, "start": {"toolUse": {"toolUseId": "j", "name": "json"}}}),
        ),
        (
            "contentBlockDelta",
            json!({"contentBlockIndex": 0, "delta": {"toolUse": {"input": "{\"a\":1}"}}}),
        ),
        ("contentBlockStop", json!({"contentBlockIndex": 0})),
        ("messageStop", json!({"stopReason": "tool_use"})),
    ] {
        body.extend(event(e.0, e.1));
    }
    let (url, _) = serve_bytes(body).await;
    let o = CallOptions {
        messages: vec![ModelMessage::user("x")],
        response_format: Some(JsonResponseFormat {
            schema: json!({"type": "object"}),
            name: "a".into(),
            description: None,
        }),
        ..Default::default()
    };
    let parts = parts_of(&sigv4_model(&url), o).await;
    assert!(matches!(&parts[0], StreamPart::TextDelta(t) if t == r#"{"a":1}"#));
    assert!(!parts.iter().any(|p| matches!(p, StreamPart::ToolCall(_))));
    assert!(matches!(
        parts.last().unwrap(),
        StreamPart::Finish {
            finish_reason: FinishReason::Stop,
            ..
        }
    ));

    let exception = encode_event_message(
        &[
            (":exception-type", "throttlingException"),
            (":content-type", "application/json"),
            (":message-type", "exception"),
        ],
        br#"{"message":"Too many requests"}"#,
    );
    let (url, _) = serve_bytes(exception).await;
    let mut s = sigv4_model(&url)
        .do_stream(CallOptions {
            messages: vec![ModelMessage::user("x")],
            ..Default::default()
        })
        .await
        .unwrap();
    let err = loop {
        match s.next().await {
            Some(Err(e)) => break e,
            Some(Ok(_)) => continue,
            None => panic!("no error"),
        }
    };
    assert!(
        err.to_string()
            .contains("throttlingException: Too many requests"),
        "{err}"
    );
    // The status the exception stands for: what says whether the call is made again.
    assert!(
        matches!(
            err,
            dudko_agent::Error::Api {
                status: Some(429),
                ..
            }
        ),
        "{err:?}"
    );
    assert!(err.is_retryable());

    let refused = encode_event_message(
        &[
            (":exception-type", "validationException"),
            (":message-type", "exception"),
        ],
        br#"{"message":"Bad input"}"#,
    );
    let (url, _) = serve_bytes(refused).await;
    let err = sigv4_model(&url)
        .do_stream(CallOptions {
            messages: vec![ModelMessage::user("x")],
            ..Default::default()
        })
        .await
        .unwrap()
        .next()
        .await
        .expect("a frame")
        .unwrap_err();
    assert!(!err.is_retryable(), "{err:?}");
}

#[test]
fn an_s3_location_goes_as_s3location_and_a_web_address_not_at_all() {
    let model = BedrockModel::new("m", "us-east-1", BedrockAuth::ApiKey("k".into()));
    let file = |url: &str, mt: &str| ContentPart::File {
        data: None,
        url: Some(url.into()),
        media_type: mt.into(),
        name: None,
    };
    let o = CallOptions {
        messages: vec![
            ModelMessage {
                role: Role::User,
                content: vec![
                    ContentPart::Text("look".into()),
                    file("s3://bucket/cat.png", "image/png"),
                    file("s3://bucket/report.pdf", "application/pdf"),
                    file("https://example.com/dog.png", "image/png"),
                ],
            },
            ModelMessage {
                role: Role::Assistant,
                content: vec![ContentPart::ToolCall {
                    tool_call_id: "tu-1".into(),
                    tool_name: "shot".into(),
                    input: json!({}),
                    signature: None,
                }],
            },
            ModelMessage {
                role: Role::Tool,
                content: vec![ContentPart::ToolResult {
                    tool_call_id: "tu-1".into(),
                    tool_name: "shot".into(),
                    output: ToolResultOutput::content(vec![
                        ToolContentPart::File {
                            media_type: "image/jpeg".into(),
                            data: ToolFileData::Url("s3://bucket/shot.jpg".into()),
                            filename: None,
                        },
                        ToolContentPart::File {
                            media_type: "image/jpeg".into(),
                            data: ToolFileData::Url("https://example.com/shot.jpg".into()),
                            filename: None,
                        },
                    ]),
                }],
            },
        ],
        ..Default::default()
    };
    let body = model.request_body(&o);
    let user = &body["messages"][0]["content"];
    assert_eq!(
        user,
        &json!([
            {"text": "look"},
            {"image": {"format": "png", "source": {"s3Location": {"uri": "s3://bucket/cat.png"}}}},
            {"document": {"format": "pdf", "name": "document-1",
                          "source": {"s3Location": {"uri": "s3://bucket/report.pdf"}}}},
        ])
    );
    assert_eq!(
        body["messages"][2]["content"][0]["toolResult"]["content"],
        json!([{"image": {"format": "jpeg", "source": {"s3Location": {"uri": "s3://bucket/shot.jpg"}}}}])
    );
}
