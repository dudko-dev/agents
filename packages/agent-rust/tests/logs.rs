//! The Node core's stage messages this crate emits as `log` events: the planner's hard cap
//! (also a warning) and where a resume continues from. Against a scripted OpenAI-compatible
//! endpoint.

mod common;

use common::{Reply, Seen, openai_json, openai_text, serve_with, system_of};
use dudko_agent::{
    AgentConfig, EventEnvelope, MemoryRunStore, Planning, ProviderModelSpec, RunOptions,
    RunPersistence, Synthesize, ToolMode, create_agent,
};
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

async fn run(config: AgentConfig, options: RunOptions) -> Vec<Value> {
    let agent = create_agent(config).await.unwrap();
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = events.clone();
    let options = RunOptions {
        on_event: Some(Arc::new(move |e: &EventEnvelope| {
            log.lock().unwrap().push(serde_json::to_value(e).unwrap())
        })),
        ..options
    };
    tokio::time::timeout(
        Duration::from_secs(20),
        agent.run("do four things", options),
    )
    .await
    .expect("the run ends")
    .unwrap();
    events.lock().unwrap().clone()
}

fn logs(events: &[Value]) -> Vec<(String, String)> {
    events
        .iter()
        .filter(|e| e["type"] == "log")
        .map(|e| {
            (
                e["level"].as_str().unwrap().to_string(),
                e["message"].as_str().unwrap().to_string(),
            )
        })
        .collect()
}

#[tokio::test]
async fn a_plan_over_the_hard_cap_is_cut_and_says_so_as_a_log_event_and_a_warning() {
    let server = serve_with(|_, seen| {
        let system = system_of(seen);
        if system.contains("You are the PLANNER") {
            say(
                seen,
                r#"{"reply": "", "plan": ["one", "two", "three", "four"]}"#,
            )
        } else if system.contains("You are the REPLANNER") {
            say(seen, r#"{"decision": "continue", "reason": "fine"}"#)
        } else {
            say(seen, "done")
        }
    })
    .await;
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", server.url))
            .api_key("test"),
    );
    config.tool_mode = ToolMode::Native;
    config.planning = Planning::On;
    config.synthesize = Synthesize::Off;
    config.replan = false;
    config.max_plan_steps = Some(2);
    let warned: Arc<Mutex<Vec<String>>> = Arc::default();
    let w = warned.clone();
    config.on_warning = Some(Arc::new(move |m: &str| w.lock().unwrap().push(m.into())));
    let events = run(config, RunOptions::default()).await;
    let message = "[plan] model returned 4 steps; truncated to hard cap 2".to_string();
    assert!(
        logs(&events).contains(&("warn".into(), message.clone())),
        "{:?}",
        logs(&events)
    );
    assert!(warned.lock().unwrap().contains(&message));
}

#[tokio::test]
async fn a_resume_says_where_it_continues_from() {
    let server = serve_with(|_, seen| say(seen, "done")).await;
    let store = Arc::new(MemoryRunStore::new());
    store.put(
        "run-L",
        json!({
            "runId": "run-L",
            "status": "failed",
            "goal": "g",
            "plan": {"thought": "", "steps": [{"id": "s1", "description": "s"}]},
            "remaining": [{"id": "s1", "description": "s"}],
            "trace": [],
            "iterations": 0,
            "revisions": 0,
        }),
    );
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", server.url))
            .api_key("test"),
    );
    config.synthesize = Synthesize::Off;
    config.replan = false;
    config.persistence = Some(store as Arc<dyn RunPersistence>);
    let events = run(
        config,
        RunOptions {
            resume_from_run_id: Some("run-L".into()),
            ..Default::default()
        },
    )
    .await;
    assert!(
        logs(&events).contains(&(
            "info".into(),
            "[resume] continuing run run-L from step 0/1 (iterations=0, revisions=0)".into()
        )),
        "{:?}",
        logs(&events)
    );
}
