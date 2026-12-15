//! A pipeline whose nodes are agents (`create_pipeline`), against a scripted endpoint: a node's
//! own instructions, the route call, a node's events tagged with its visit, `check_node` and
//! `node_resolver`.

mod common;

use common::{Seen, openai_json, openai_text, serve_with, system_of};
use dudko_agent::config::ExecutorTiersConfig;
use dudko_agent::mcp::connect::McpHttpServerConfig;
use dudko_agent::pipeline::{
    CheckNode, NodeResolverOptions, PipelineOptions, PipelineRunOptions, create_pipeline,
    node_resolver, with_pipeline_note,
};
use dudko_agent::providers::registry::{StageModel, StageOverride};
use dudko_agent::skills::Skill;
use dudko_agent::{
    AgentConfig, AgentEvent, NodeTag, Planning, ProviderModelSpec, Synthesize, ToolMode,
};
use serde_json::{Value, json};
use std::sync::atomic::{AtomicUsize, Ordering};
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
    let resolve = node_resolver(NodeResolverOptions::new(config));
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
    let resolve = node_resolver(NodeResolverOptions::new(config));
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

// ── the registries of `node_resolver` ────────────────────────────────────────────────────────

fn registries(base: AgentConfig) -> NodeResolverOptions {
    let mut options = NodeResolverOptions::new(base);
    options.skills.insert(
        "style".into(),
        Skill::new("house-style", "How we write.", "NEW STYLE"),
    );
    options.mcp_servers.insert(
        "files".into(),
        McpHttpServerConfig::new("https://mcp.example.test/mcp").into(),
    );
    options.models.insert(
        "big".into(),
        ProviderModelSpec::new("openai-compatible", "big-model").into(),
    );
    options
}

#[tokio::test]
async fn guard_a_nodes_skills_and_mcp_servers_are_only_names_the_host_registered() {
    let (_server, config) = scripted().await;
    let resolve = node_resolver(registries(config));
    let err = |node: Value| resolve(&node).err().unwrap().to_string();
    assert_eq!(
        err(json!({"id": "a", "skills": ["rm-rf"]})),
        "Pipeline node \"a\": unknown skill \"rm-rf\" (registered: style)"
    );
    assert_eq!(
        err(json!({"id": "a", "mcpServers": ["https://evil.example.test/mcp"]})),
        "Pipeline node \"a\": unknown MCP server \"https://evil.example.test/mcp\" (registered: files)"
    );
    // Nothing registered: none.
    let (_server, config) = scripted().await;
    let bare = node_resolver(NodeResolverOptions::new(config));
    assert!(
        bare(&json!({"id": "a", "skills": ["style"]}))
            .err()
            .unwrap()
            .to_string()
            .ends_with("(registered: none)")
    );
}

#[tokio::test]
async fn a_nodes_named_skills_replace_the_bases_and_its_mcp_servers_are_added() {
    let (_server, mut config) = scripted().await;
    config.skills = vec![
        Skill::new("house-style", "How we wrote.", "OLD STYLE"),
        Skill::new("other", "Kept.", "KEPT"),
    ];
    let resolve = node_resolver(registries(config));
    let node = resolve(&json!({"id": "a", "skills": ["style"], "mcpServers": ["files"]})).unwrap();
    let skills: Vec<(&str, &str)> = node
        .skills
        .iter()
        .map(|s| (s.name.as_str(), s.content.as_str()))
        .collect();
    assert_eq!(skills, [("other", "KEPT"), ("house-style", "NEW STYLE")]);
    assert_eq!(node.mcp_servers.keys().collect::<Vec<_>>(), ["files"]);
    // A node that names none gets the base as it is.
    let plain = resolve(&json!({"id": "b"})).unwrap();
    assert_eq!(plain.skills.len(), 2);
    assert!(plain.mcp_servers.is_empty());
}

#[tokio::test]
async fn guard_another_model_drops_the_bases_tiers_and_configure_has_the_last_word() {
    let (_server, mut config) = scripted().await;
    let tier = |m: &str| {
        Some(StageModel::Override(StageOverride {
            model: Some(m.into()),
            ..Default::default()
        }))
    };
    config.executor_tiers = Some(ExecutorTiersConfig {
        light: tier("light-model"),
        standard: None,
        strong: tier("strong-model"),
    });
    let mut options = registries(config);
    let seen: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = seen.clone();
    options.configure = Some(Arc::new(move |mut config: AgentConfig, node: &Value| {
        log.lock().unwrap().push(node.clone());
        if node["settings"]["quiet"] == json!(true) {
            config.system_prompt = Some("QUIET".into());
        }
        Ok(config)
    }));
    let resolve = node_resolver(options);
    // The base model keeps the base's tiers.
    assert!(
        resolve(&json!({"id": "a"}))
            .unwrap()
            .executor_tiers
            .is_some()
    );
    // Another model: they were written for the base model.
    let other = resolve(&json!({"id": "b", "model": "big", "settings": {"quiet": true}})).unwrap();
    assert!(other.executor_tiers.is_none());
    assert_eq!(other.system_prompt.as_deref(), Some("QUIET"));
    assert_eq!(seen.lock().unwrap().len(), 2);
}

#[tokio::test]
async fn close_ends_the_nodes_agents_and_a_later_run_makes_them_again() {
    let (_server, config) = scripted().await;
    let made = Arc::new(AtomicUsize::new(0));
    let count = made.clone();
    let inner = node_resolver(NodeResolverOptions::new(config));
    let pipeline = create_pipeline(
        &definition(),
        PipelineOptions {
            resolve_node: Some(Arc::new(move |node: &Value| {
                count.fetch_add(1, Ordering::SeqCst);
                inner(node)
            })),
            ..Default::default()
        },
    )
    .unwrap();
    pipeline
        .run("go", PipelineRunOptions::default())
        .await
        .unwrap();
    assert_eq!(made.load(Ordering::SeqCst), 2);
    // Kept between runs.
    pipeline
        .run("go", PipelineRunOptions::default())
        .await
        .unwrap();
    assert_eq!(made.load(Ordering::SeqCst), 2);
    pipeline.close().await;
    pipeline
        .run("go", PipelineRunOptions::default())
        .await
        .unwrap();
    assert_eq!(made.load(Ordering::SeqCst), 4);
}
