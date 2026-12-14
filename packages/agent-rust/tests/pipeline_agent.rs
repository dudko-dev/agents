//! A pipeline whose nodes are agents (`create_pipeline`), against a scripted endpoint: a node's
//! own instructions, the route call, a node's events tagged with its visit, `check_node` and
//! `node_resolver`.

mod common;

use common::{Seen, openai_json, openai_text, serve_with, system_of};
use dudko_agent::pipeline::{
    CheckNode, NodeResolverOptions, PipelineOptions, PipelineRunOptions, create_pipeline,
    node_resolver, with_pipeline_note,
};
use dudko_agent::{
    AgentConfig, AgentEvent, NodeTag, Planning, ProviderModelSpec, Synthesize, ToolMode,
};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

fn definition() -> Value {
    json!({
        "version": 1,
        "entry": "write",
        "nodes": [
            {"id": "write", "instructions": "You write.", "routes": [{"label": "ship"}, {"label": "drop"}]},
            {"id": "ship", "instructions": "You ship."},
            {"id": "drop"},
        ],
        "edges": [
            {"from": "write", "to": "ship", "when": {"kind": "route", "label": "ship"}},
            {"from": "write", "to": "drop", "when": {"kind": "route", "label": "drop"}},
        ],
    })
}

async fn scripted() -> (common::Server, AgentConfig) {
    let server = serve_with(move |_, seen: &Seen| {
        let system = system_of(seen);
        if system.contains("You are the Router") {
            openai_json(&json!({"route": "ship", "reason": "ready"}).to_string())
        } else if system.contains("You ship.") {
            openai_text("shipped")
        } else {
            openai_text("written")
        }
    })
    .await;
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", server.url))
            .api_key("test"),
    );
    config.tool_mode = ToolMode::Native;
    config.planning = Planning::Off;
    config.synthesize = Synthesize::Auto;
    (server, config)
}

type Seen2 = Arc<Mutex<Vec<(Value, Option<NodeTag>)>>>;

fn collect() -> (Seen2, PipelineRunOptions) {
    let events: Seen2 = Arc::default();
    let log = events.clone();
    let options = PipelineRunOptions {
        on_event: Some(Arc::new(move |e: &AgentEvent, tag: Option<&NodeTag>| {
            log.lock()
                .unwrap()
                .push((serde_json::to_value(e).unwrap(), tag.cloned()))
        })),
        ..Default::default()
    };
    (events, options)
}

#[tokio::test]
async fn each_node_is_an_agent_and_the_route_call_picks_the_way() {
    let (server, config) = scripted().await;
    let resolve = node_resolver(NodeResolverOptions {
        base: config,
        models: HashMap::new(),
        tools: HashMap::new(),
    });
    let pipeline = create_pipeline(
        &definition(),
        PipelineOptions {
            resolve_node: Some(resolve),
            ..Default::default()
        },
    )
    .unwrap();
    let (events, options) = collect();
    let result = pipeline.run("the request", options).await.unwrap();
    assert_eq!(result.text, "shipped");
    assert_eq!(result.runs, 2);
    // Two node runs and one route call.
    assert_eq!(result.usage.total_tokens, 45);
    let events = events.lock().unwrap();
    let finished: Vec<&Value> = events
        .iter()
        .map(|e| &e.0)
        .filter(|e| e["type"] == "pipeline.node.finished")
        .collect();
    assert_eq!(
        (&finished[0]["route"], &finished[0]["reason"]),
        (&json!("ship"), &json!("ready"))
    );
    assert_eq!(finished[0]["usage"]["totalTokens"], 30);
    // The engine's events carry no tag; a node's own carry its node and visit.
    for (event, tag) in events.iter() {
        let own = event["type"].as_str().unwrap().starts_with("pipeline.");
        assert_eq!(tag.is_none(), own, "{event}");
    }
    assert!(events.iter().any(|(e, tag)| {
        e["type"] == "final"
            && tag
                .as_ref()
                .is_some_and(|t| t.node_id == "ship" && t.visit == 1)
    }));
    // A node's instructions are its agent's system prompt.
    let requests = server.requests();
    assert!(requests.iter().any(|r| system_of(r).contains("You write.")));
    assert_eq!(requests.len(), 3);
}

#[tokio::test]
async fn a_check_that_finds_problems_asks_the_node_again_then_notes_them() {
    let (server, config) = scripted().await;
    let base = config.clone();
    let check: CheckNode = Arc::new(|node, _, _| {
        Box::pin(async move {
            Ok(if node["id"] == "ship" {
                vec!["  no file\n was written ".to_string()]
            } else {
                vec![]
            })
        })
    });
    let pipeline = create_pipeline(
        &definition(),
        PipelineOptions {
            resolve_node: Some(Arc::new(move |_| Ok(base.clone()))),
            check_node: Some(check),
            check_retries: Some(1),
            ..Default::default()
        },
    )
    .unwrap();
    let (events, options) = collect();
    let result = pipeline.run("the request", options).await.unwrap();
    let events = events.lock().unwrap();
    let checked: Vec<&Value> = events
        .iter()
        .map(|e| &e.0)
        .filter(|e| e["type"] == "pipeline.node.checked")
        .collect();
    assert_eq!(checked.len(), 2);
    assert_eq!(checked[0]["problems"], json!(["no file was written"]));
    assert_eq!(
        (&checked[0]["retrying"], &checked[1]["retrying"]),
        (&json!(true), &json!(false))
    );
    assert!(result.text.contains("[Checked after this step - NOT done"));
    // write, the route call, ship, ship again.
    assert_eq!(server.requests().len(), 4);
}

#[tokio::test]
async fn a_name_no_registry_has_and_a_pipeline_without_a_runner_are_refused() {
    let (_server, config) = scripted().await;
    let resolve = node_resolver(NodeResolverOptions {
        base: config,
        models: HashMap::new(),
        tools: HashMap::new(),
    });
    let err = resolve(&json!({"id": "a", "model": "big"}))
        .err()
        .unwrap()
        .to_string();
    assert_eq!(
        err,
        "Pipeline node \"a\": unknown model \"big\" (registered: none)"
    );
    let err = resolve(&json!({"id": "a", "tools": ["files"]}))
        .err()
        .unwrap()
        .to_string();
    assert_eq!(
        err,
        "Pipeline node \"a\": unknown tool group \"files\" (registered: none)"
    );
    let none = create_pipeline(&definition(), PipelineOptions::default())
        .err()
        .unwrap();
    assert_eq!(
        none.to_string(),
        "createPipeline needs `resolveNode` (or `runNode`)"
    );
    let bad = create_pipeline(&json!({"version": 2}), PipelineOptions::default())
        .err()
        .unwrap();
    assert!(bad.to_string().starts_with("Invalid pipeline: "));
    assert_eq!(with_pipeline_note("do it", "  "), "do it");
    assert!(with_pipeline_note("do it", "be brief").ends_with("for this step:\nbe brief"));
}
