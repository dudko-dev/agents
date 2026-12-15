//! Steering a running graph: `PipelineControl` (messages to the node agents at work),
//! `before_node` (a pause before each visit, its note under the request), and an
//! Orchestrator-mode run's `RunControl` (the `message` edit trigger). Every guard has a test named
//! `guard_*` here.

mod common;

use common::{Reply, Seen, openai_json, openai_text, openai_tool_call, serve_with, system_of};
use dudko_agent::pipeline::{
    NodeResolverOptions, PipelineBeforeNode, PipelineOptions, PipelineRunOptions,
    PipelineVisitStart, create_pipeline, create_pipeline_control, node_resolver,
};
use dudko_agent::{
    AgentConfig, AgentEvent, AgentMode, EventEnvelope, NodeTag, OrchestratorConfig,
    ProviderModelSpec, RunOptions, ToolMode, create_agent, create_run_control, define_tool,
};
use futures::FutureExt;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::Notify;
use tokio_util::sync::CancellationToken;

fn say(seen: &Seen, text: &str) -> Reply {
    if seen.body["stream"] == json!(true) {
        openai_text(text)
    } else {
        openai_json(text)
    }
}

fn tool_results(seen: &Seen) -> usize {
    seen.body["messages"]
        .as_array()
        .map(|m| m.iter().filter(|m| m["role"] == "tool").count())
        .unwrap_or(0)
}

fn definition() -> Value {
    json!({
        "version": 1,
        "entry": "slow",
        "nodes": [
            {"id": "slow", "instructions": "You wait.", "tools": ["work"]},
            {"id": "next", "instructions": "You finish."},
        ],
        "edges": [{"from": "slow", "to": "next"}],
    })
}

/// Node `slow` calls `work` (which waits for `gate`), then answers; node `next` answers.
async fn scripted(gate: Arc<Notify>) -> (common::Server, NodeResolverOptions) {
    let server = serve_with(|_, seen| {
        let system = system_of(seen);
        if system.contains("You are the PLANNER") {
            say(seen, r#"{"thought": "", "steps": [{"description": "go"}]}"#)
        } else if system.contains("You are the REPLANNER") {
            say(seen, r#"{"decision": "continue", "reason": "fine"}"#)
        } else if system.contains("You are the EXECUTOR")
            && system.contains("You wait.")
            && tool_results(seen) == 0
        {
            openai_tool_call("work", json!({}))
        } else {
            say(seen, "node answer")
        }
    })
    .await;
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", server.url))
            .api_key("test"),
    );
    config.tool_mode = ToolMode::Native;
    let mut work = dudko_agent::tools::tool::ToolSet::new();
    work.insert(
        "work".into(),
        define_tool("Do the work.", Value::Null, move |_, _| {
            let gate = gate.clone();
            async move {
                gate.notified().await;
                Ok(json!("worked"))
            }
        })
        .read_only(true),
    );
    let mut tools = HashMap::new();
    tools.insert("work".to_string(), work);
    (
        server,
        NodeResolverOptions {
            base: config,
            models: HashMap::new(),
            tools,
        },
    )
}

type Log = Arc<Mutex<Vec<(Value, Option<NodeTag>)>>>;

fn logging(log: &Log) -> Arc<dyn Fn(&AgentEvent, Option<&NodeTag>) + Send + Sync> {
    let log = log.clone();
    Arc::new(move |e: &AgentEvent, tag: Option<&NodeTag>| {
        log.lock()
            .unwrap()
            .push((serde_json::to_value(e).unwrap(), tag.cloned()))
    })
}

#[tokio::test]
async fn guard_a_message_reaches_only_the_visits_at_work_and_only_the_node_named() {
    let gate = Arc::new(Notify::new());
    let (server, resolver) = scripted(gate.clone()).await;
    let pipeline = create_pipeline(
        &definition(),
        PipelineOptions {
            resolve_node: Some(node_resolver(resolver)),
            ..Default::default()
        },
    )
    .unwrap();
    let control = create_pipeline_control();
    // Nobody at work yet: nothing takes it.
    assert!(!control.send("too early", None));
    assert!(control.active().is_empty());
    let log: Log = Arc::default();
    let steer = control.clone();
    let release = gate.clone();
    let sender = tokio::spawn(async move {
        loop {
            if steer.active() == ["slow"] {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert!(!steer.send("for another node", Some("next")));
        assert!(!steer.send("   ", None));
        assert!(steer.send("PERSON-NOTE: keep it short", Some("slow")));
        release.notify_one();
    });
    let result = tokio::time::timeout(
        Duration::from_secs(30),
        pipeline.run(
            "the request",
            PipelineRunOptions {
                on_event: Some(logging(&log)),
                control: Some(control.clone()),
                ..Default::default()
            },
        ),
    )
    .await
    .expect("the run ends")
    .unwrap();
    sender.await.unwrap();
    assert_eq!(result.text, "node answer");
    let log = log.lock().unwrap();
    let delivered: Vec<&(Value, Option<NodeTag>)> = log
        .iter()
        .filter(|(e, _)| e["type"] == "message.delivered")
        .collect();
    assert_eq!(delivered.len(), 1);
    assert_eq!(delivered[0].0["text"], "PERSON-NOTE: keep it short");
    assert_eq!(delivered[0].1.as_ref().unwrap().node_id, "slow");
    // The node's agent heard it: a later call of that node carries it.
    assert!(
        server
            .requests()
            .iter()
            .any(|r| r.body["messages"].to_string().contains("PERSON-NOTE"))
    );
    assert!(
        !Value::Array(log.iter().map(|(e, _)| e.clone()).collect())
            .to_string()
            .contains("for another node")
    );
    // The run is over: nothing at work, nothing taken.
    assert!(control.active().is_empty());
    assert!(!control.send("too late", None));
}

#[tokio::test]
async fn guard_before_node_is_asked_before_every_visit_and_its_note_goes_under_the_request() {
    let gate = Arc::new(Notify::new());
    gate.notify_one();
    let (server, resolver) = scripted(gate).await;
    let pipeline = create_pipeline(
        &definition(),
        PipelineOptions {
            resolve_node: Some(node_resolver(resolver)),
            ..Default::default()
        },
    )
    .unwrap();
    let asked: Arc<Mutex<Vec<PipelineVisitStart>>> = Arc::default();
    let seen = asked.clone();
    let before: PipelineBeforeNode =
        Arc::new(move |visit, _| {
            seen.lock().unwrap().push(visit.clone());
            async move {
                Ok((visit.node_id == "next")
                    .then(|| "  NOTE-FOR-NEXT: use the blue one  ".to_string()))
            }
            .boxed()
        });
    pipeline
        .run(
            "the request",
            PipelineRunOptions {
                before_node: Some(before),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let asked = asked.lock().unwrap().clone();
    assert_eq!(
        asked,
        vec![
            PipelineVisitStart {
                node_id: "slow".into(),
                visit: 1
            },
            PipelineVisitStart {
                node_id: "next".into(),
                visit: 1
            },
        ]
    );
    let requests = server.requests();
    let of_node = |instructions: &str| -> Vec<String> {
        requests
            .iter()
            .filter(|r| system_of(r).contains(instructions))
            .map(|r| r.body["messages"].to_string())
            .collect()
    };
    let note = "A note from the person running the pipeline, for this step:\\nNOTE-FOR-NEXT: use the blue one";
    assert!(of_node("You finish.").iter().any(|m| m.contains(note)));
    assert!(
        !of_node("You wait.")
            .iter()
            .any(|m| m.contains("NOTE-FOR-NEXT"))
    );
}

#[tokio::test]
async fn guard_before_node_failing_fails_the_node_and_a_stop_ends_its_wait() {
    let gate = Arc::new(Notify::new());
    gate.notify_one();
    let (server, resolver) = scripted(gate).await;
    let pipeline = create_pipeline(
        &definition(),
        PipelineOptions {
            resolve_node: Some(node_resolver(resolver)),
            ..Default::default()
        },
    )
    .unwrap();
    let refuse: PipelineBeforeNode =
        Arc::new(|_, _| async { Err(dudko_agent::Error::msg("the person said no")) }.boxed());
    let err = pipeline
        .run(
            "the request",
            PipelineRunOptions {
                before_node: Some(refuse),
                ..Default::default()
            },
        )
        .await
        .unwrap_err();
    assert!(err.to_string().contains("the person said no"), "{err}");
    // No node ran.
    assert!(server.requests().is_empty());

    // A pause that never ends is ended by the run's stop.
    let hang: PipelineBeforeNode = Arc::new(|_, _| futures::future::pending().boxed());
    let cancel = CancellationToken::new();
    let stop = cancel.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(50)).await;
        stop.cancel();
    });
    let result = tokio::time::timeout(
        Duration::from_secs(10),
        pipeline.run(
            "the request",
            PipelineRunOptions {
                before_node: Some(hang),
                cancel: Some(cancel),
                ..Default::default()
            },
        ),
    )
    .await
    .expect("a stop ends the wait");
    assert_eq!(result.unwrap().stopped_by.as_deref(), Some("aborted"));
    assert!(server.requests().is_empty());
}

#[tokio::test]
async fn guard_a_message_to_an_orchestrated_run_is_delivered_at_a_waves_end_and_asks_the_editor() {
    let gate = Arc::new(Notify::new());
    let graph = json!({
        "thought": "Two nodes.",
        "entry": "draft",
        "nodes": [
            {"id": "draft", "role": "Drafts", "instructions": "Draft it.", "tools": ["work"]},
            {"id": "build", "role": "Builds", "instructions": "Build it."},
        ],
        "edges": [{"from": "draft", "to": "build"}],
    });
    let server = serve_with(move |_, seen| {
        let system = system_of(seen);
        let user = seen.body["messages"].to_string();
        if system.contains("You are the Orchestrator") {
            openai_json(&graph.to_string())
        } else if system.contains("You are the Graph Editor") {
            openai_json(r#"{"mode": "keep", "reason": "noted"}"#)
        } else if system.contains("You are the EXECUTOR") {
            if user.contains("You are the node \\\"draft\\\"") && tool_results(seen) == 0 {
                openai_tool_call("work", json!({}))
            } else {
                say(seen, "node done")
            }
        } else {
            say(seen, "the final answer")
        }
    })
    .await;
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", server.url))
            .api_key("test"),
    );
    config.tool_mode = ToolMode::Native;
    config.mode = AgentMode::Orchestrator;
    config.orchestrator = Some(OrchestratorConfig::default());
    let wait = gate.clone();
    config.tools.insert(
        "work".into(),
        define_tool("Do the work.", Value::Null, move |_, _| {
            let wait = wait.clone();
            async move {
                wait.notified().await;
                Ok(json!("worked"))
            }
        })
        .read_only(true),
    );
    let agent = create_agent(config).await.unwrap();
    let control = create_run_control();
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = events.clone();
    let steer = control.clone();
    let seen = events.clone();
    let sender = tokio::spawn(async move {
        loop {
            let started = seen
                .lock()
                .unwrap()
                .iter()
                .any(|e| e["type"] == "pipeline.node.started");
            if started {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert!(steer.send("MAKE IT SHORTER"));
        gate.notify_one();
    });
    tokio::time::timeout(
        Duration::from_secs(30),
        agent.run(
            "Write a page about otters.",
            RunOptions {
                control: Some(control),
                on_event: Some(Arc::new(move |e: &EventEnvelope| {
                    log.lock().unwrap().push(serde_json::to_value(e).unwrap())
                })),
                ..Default::default()
            },
        ),
    )
    .await
    .expect("the run ends")
    .unwrap();
    sender.await.unwrap();
    let events = events.lock().unwrap().clone();
    let delivered: Vec<&Value> = events
        .iter()
        .filter(|e| e["type"] == "message.delivered")
        .collect();
    assert_eq!(delivered.len(), 1);
    assert_eq!(delivered[0]["text"], "MAKE IT SHORTER");
    assert_eq!(delivered[0]["at"], "step");
    // The editor was asked because the person wrote, and was told what they wrote.
    let editor: Vec<String> = server
        .requests()
        .iter()
        .filter(|r| system_of(r).contains("You are the Graph Editor"))
        .map(|r| r.body["messages"].to_string())
        .collect();
    assert_eq!(editor.len(), 1);
    assert!(
        editor[0].contains("the person wrote: MAKE IT SHORTER"),
        "{}",
        editor[0]
    );
    assert!(editor[0].contains("message"));
}
