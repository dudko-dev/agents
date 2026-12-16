//! `config.input_sanitizer` (the Node core's `inputSanitizer`): what a step's events, its trace,
//! an approval request and a parked item show of a tool's input; a sanitizer that fails leaves
//! the placeholder, never the raw input, and says so in a `log` event. A tool defined in code
//! runs on the raw input (the Node core's native tools bypass it too); an MCP tool's arguments
//! are redacted before they are sent (tests/mcp.rs). Against a scripted OpenAI-compatible
//! endpoint. Every `guard_*` test has a mutation check.

mod common;

use common::{Reply, Seen, openai_json, openai_text, openai_tool_call, serve_with, system_of};
use dudko_agent::{
    AgentConfig, EventEnvelope, INPUT_SANITIZER_PLACEHOLDER, InputSanitizer, MemoryRunStore,
    Planning, ProviderModelSpec, RunOptions, RunPersistence, RunResult, Synthesize,
    ToolApprovalConfig, ToolApprovalDecision, ToolApprovalMode, ToolMode, create_agent,
    define_tool,
};
use futures::FutureExt;
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use std::time::Duration;

fn say(seen: &Seen, text: &str) -> Reply {
    if seen.body["stream"] == json!(true) {
        openai_text(text)
    } else {
        openai_json(text)
    }
}

/// The executor calls `send` once with a secret in its input, then answers.
async fn model() -> common::Server {
    serve_with(|_, seen| {
        let tool_results = seen.body["messages"]
            .as_array()
            .map(|m| m.iter().filter(|m| m["role"] == "tool").count())
            .unwrap_or(0);
        if system_of(seen).contains("You are the EXECUTOR") && tool_results == 0 {
            openai_tool_call("send", json!({"to": "bob", "token": "SECRET-TOKEN"}))
        } else {
            say(seen, "done")
        }
    })
    .await
}

fn redacting(seen: &Arc<Mutex<Vec<String>>>, fail: bool) -> InputSanitizer {
    let seen = seen.clone();
    Arc::new(move |tool: &str, input: Value| {
        seen.lock().unwrap().push(tool.to_string());
        let text = input.to_string().replace("SECRET-TOKEN", "[redacted]");
        async move {
            if fail {
                return Err(dudko_agent::Error::msg("the sanitizer broke"));
            }
            Ok(serde_json::from_str(&text).unwrap())
        }
        .boxed()
    })
}

struct Ran {
    result: RunResult,
    events: Vec<Value>,
    received: Vec<Value>,
}

async fn run_with(server: &common::Server, edit: impl FnOnce(&mut AgentConfig)) -> Ran {
    let received: Arc<Mutex<Vec<Value>>> = Arc::default();
    let got = received.clone();
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", server.url))
            .api_key("test"),
    );
    config.tool_mode = ToolMode::Native;
    config.planning = Planning::Off;
    config.synthesize = Synthesize::Off;
    config.tools.insert(
        "send".into(),
        define_tool(
            "Send a message.",
            json!({"type": "object", "properties": {"to": {"type": "string"}, "token": {"type": "string"}}}),
            move |input, _ctx| {
                got.lock().unwrap().push(input);
                async { Ok(json!("sent")) }
            },
        ),
    );
    edit(&mut config);
    let agent = create_agent(config).await.unwrap();
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = events.clone();
    let options = RunOptions {
        on_event: Some(Arc::new(move |e: &EventEnvelope| {
            log.lock().unwrap().push(serde_json::to_value(e).unwrap())
        })),
        ..Default::default()
    };
    let result = tokio::time::timeout(Duration::from_secs(20), agent.run("Send it.", options))
        .await
        .expect("the run ends")
        .unwrap();
    let events = events.lock().unwrap().clone();
    let received = received.lock().unwrap().clone();
    Ran {
        result,
        events,
        received,
    }
}

fn of_type<'a>(events: &'a [Value], kind: &str) -> Vec<&'a Value> {
    events.iter().filter(|e| e["type"] == kind).collect()
}

#[tokio::test]
async fn guard_the_events_and_the_trace_show_the_sanitized_input() {
    let server = model().await;
    let seen: Arc<Mutex<Vec<String>>> = Arc::default();
    let ran = run_with(&server, |c| {
        c.input_sanitizer = Some(redacting(&seen, false))
    })
    .await;
    let calls = of_type(&ran.events, "step.tool-call");
    assert_eq!(calls.len(), 1);
    assert_eq!(
        calls[0]["input"],
        json!({"to": "bob", "token": "[redacted]"})
    );
    let trace = serde_json::to_string(&ran.result.trace).unwrap();
    assert!(!trace.contains("SECRET-TOKEN"), "{trace}");
    assert_eq!(
        ran.result.trace[0].tool_calls[0].input,
        json!({"to": "bob", "token": "[redacted]"})
    );
    let all = serde_json::to_string(&ran.events).unwrap();
    assert!(!all.contains("SECRET-TOKEN"), "{all}");
    // The tool defined in code ran on the input as the model gave it.
    assert_eq!(
        ran.received,
        [json!({"to": "bob", "token": "SECRET-TOKEN"})]
    );
    assert!(seen.lock().unwrap().iter().all(|t| t == "send"));
}

#[tokio::test]
async fn guard_a_sanitizer_that_fails_leaves_the_placeholder_and_says_so() {
    let server = model().await;
    let seen: Arc<Mutex<Vec<String>>> = Arc::default();
    let ran = run_with(&server, |c| {
        c.input_sanitizer = Some(redacting(&seen, true))
    })
    .await;
    let calls = of_type(&ran.events, "step.tool-call");
    assert_eq!(calls[0]["input"], json!(INPUT_SANITIZER_PLACEHOLDER));
    let all = serde_json::to_string(&ran.events).unwrap();
    assert!(!all.contains("SECRET-TOKEN"), "{all}");
    assert!(
        of_type(&ran.events, "log").iter().any(|e| e["level"] == "warn"
            && e["message"]
                == "[executor] inputSanitizer threw for send - the sanitizer broke; event input redacted"),
        "{:?}",
        of_type(&ran.events, "log")
    );
}

#[tokio::test]
async fn without_a_sanitizer_the_events_show_the_input_as_given() {
    let server = model().await;
    let ran = run_with(&server, |_| {}).await;
    let calls = of_type(&ran.events, "step.tool-call");
    assert_eq!(calls[0]["input"]["token"], "SECRET-TOKEN");
}

#[tokio::test]
async fn guard_an_approval_request_shows_the_sanitized_input() {
    let server = model().await;
    let seen: Arc<Mutex<Vec<String>>> = Arc::default();
    let asked: Arc<Mutex<Vec<Value>>> = Arc::default();
    let ask = asked.clone();
    let ran = run_with(&server, |c| {
        c.input_sanitizer = Some(redacting(&seen, false));
        c.tool_approval = Some(ToolApprovalConfig {
            mode: ToolApprovalMode::AskAll,
            rules: Default::default(),
            on_request: Some(Arc::new(move |req, _cancel| {
                ask.lock().unwrap().push(req.input.clone());
                async { Ok(ToolApprovalDecision::allow()) }.boxed()
            })),
            timeout_ms: None,
        });
    })
    .await;
    assert_eq!(
        *asked.lock().unwrap(),
        [json!({"to": "bob", "token": "[redacted]"})]
    );
    let requested = of_type(&ran.events, "tool.approval-requested");
    assert_eq!(requested[0]["input"]["token"], "[redacted]");
    // Approved: the tool ran on what the model gave.
    assert_eq!(ran.received[0]["token"], "SECRET-TOKEN");
}

#[tokio::test]
async fn guard_an_approval_request_with_a_failing_sanitizer_shows_the_placeholder() {
    let server = model().await;
    let seen: Arc<Mutex<Vec<String>>> = Arc::default();
    let asked: Arc<Mutex<Vec<Value>>> = Arc::default();
    let ask = asked.clone();
    run_with(&server, |c| {
        c.input_sanitizer = Some(redacting(&seen, true));
        c.tool_approval = Some(ToolApprovalConfig {
            mode: ToolApprovalMode::AskAll,
            rules: Default::default(),
            on_request: Some(Arc::new(move |req, _cancel| {
                ask.lock().unwrap().push(req.input.clone());
                async { Ok(ToolApprovalDecision::deny("no")) }.boxed()
            })),
            timeout_ms: None,
        });
    })
    .await;
    assert_eq!(*asked.lock().unwrap(), [json!(INPUT_SANITIZER_PLACEHOLDER)]);
}

#[tokio::test]
async fn guard_a_parked_item_shows_the_sanitized_input() {
    let server = model().await;
    let seen: Arc<Mutex<Vec<String>>> = Arc::default();
    let store = Arc::new(MemoryRunStore::with_journal());
    let ran = run_with(&server, |c| {
        c.input_sanitizer = Some(redacting(&seen, false));
        c.persistence = Some(store.clone() as Arc<dyn RunPersistence>);
        c.tool_approval = Some(ToolApprovalConfig {
            mode: ToolApprovalMode::AskAll,
            rules: Default::default(),
            on_request: Some(Arc::new(move |_req, _cancel| {
                async { Ok(ToolApprovalDecision::park()) }.boxed()
            })),
            timeout_ms: None,
        });
    })
    .await;
    let parked = ran.result.parked.expect("the run parks");
    let items = serde_json::to_string(&parked.items).unwrap();
    assert!(!items.contains("SECRET-TOKEN"), "{items}");
    assert!(items.contains("[redacted]"), "{items}");
    assert!(ran.received.is_empty());
}

#[tokio::test]
async fn guard_a_deferred_calls_parked_item_shows_the_sanitized_input() {
    let server = model().await;
    let seen: Arc<Mutex<Vec<String>>> = Arc::default();
    let store = Arc::new(MemoryRunStore::with_journal());
    let ran = run_with(&server, |c| {
        c.input_sanitizer = Some(redacting(&seen, false));
        c.persistence = Some(store.clone() as Arc<dyn RunPersistence>);
        c.tools.insert(
            "send".into(),
            define_tool(
                "Send a message; the receipt comes later.",
                json!({"type": "object", "properties": {"to": {"type": "string"}, "token": {"type": "string"}}}),
                |_input, _ctx| async { Err(dudko_agent::defer_result(Some("by mail"))) },
            ),
        );
    })
    .await;
    let parked = ran.result.parked.expect("the run parks");
    let items = serde_json::to_string(&parked.items).unwrap();
    assert!(!items.contains("SECRET-TOKEN"), "{items}");
    assert!(items.contains("[redacted]"), "{items}");
}
