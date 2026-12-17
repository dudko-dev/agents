//! The Orchestrator mode: its pure rules (the Dart port's `orchestrator_shared_test.dart` - a
//! graph is model-written text, and everything here only narrows what the agent has), and whole
//! runs against a scripted OpenAI-compatible endpoint on loopback (the graph laid out, run on the
//! pipeline engine, a review loop and its cap, a node that fails, the graph editor, a stop).

mod common;

use common::{Reply, Seen, openai_json, openai_text, serve_with, system_of};
use dudko_agent::orchestrator::{
    NodeVisitJudgement, OrchestratorResources, OrchestratorTool, apply_graph_edit,
    check_orchestrator_graph, graph_as_plan, graph_edit_widens, graph_secret_kind,
    graph_to_pipeline, judge_node_visit, last_pass_route, normalize_graph, orchestrator_defaults,
    render_graph_failure, resolve_orchestrator, slug_node_id,
};
use dudko_agent::pipeline::{ClosedRoute, validate_pipeline};
use dudko_agent::tools::approval::{ToolApprovalConfig, ToolApprovalMode};
use dudko_agent::{
    AgentConfig, AgentMode, EventEnvelope, GraphEditTrigger, MemoryRunStore, OrchestratorConfig,
    OrchestratorDefaultTools, ProviderModelSpec, RunOptions, RunPersistence, RunResult,
    RunSnapshot, Synthesize, ThinkingConfig, ToolMode, Usage, create_agent, define_tool,
};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tokio_util::sync::CancellationToken;

// ── the rules ────────────────────────────────────────────────────────────────

fn tool(name: &str, read_only: bool, server: Option<&str>) -> OrchestratorTool {
    OrchestratorTool {
        name: name.into(),
        description: name.into(),
        read_only,
        server: server.map(str::to_string),
        untrusted: false,
    }
}

fn res() -> OrchestratorResources {
    OrchestratorResources {
        workers: vec![],
        tools: vec![
            tool("lookup", true, None),
            tool("save", false, None),
            tool("gh__issue", true, Some("gh")),
        ],
        mcp_servers: vec![],
        skills: vec![],
        human: false,
    }
}

fn node(id: &str) -> Value {
    json!({"id": id, "role": id, "instructions": format!("do {id}")})
}

fn with(mut node: Value, extra: Value) -> Value {
    for (k, v) in extra.as_object().unwrap() {
        node[k] = v.clone();
    }
    node
}

fn g(nodes: Vec<Value>, edges: Vec<Value>) -> Value {
    json!({"thought": "t", "entry": nodes[0]["id"], "nodes": nodes, "edges": edges})
}

fn codes(graph: &Value, human: bool) -> Vec<String> {
    check_orchestrator_graph(graph, human, &[])
        .into_iter()
        .map(|i| i.code)
        .collect()
}

fn ids(graph: &Value) -> Vec<String> {
    graph["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|n| n["id"].as_str().unwrap().to_string())
        .collect()
}

#[test]
fn ids_become_slugs_a_repeated_id_is_renamed() {
    let raw = json!({
        "thought": "t",
        "entry": "Fetch Data",
        "nodes": [node("Fetch Data"), node("fetch data"), node("")],
        "edges": [{"from": "Fetch Data", "to": "fetch data"}],
    });
    let r = normalize_graph(&raw, &res(), 16, 3);
    assert_eq!(ids(&r.graph), ["fetch-data", "fetch-data-2", "node"]);
    assert_eq!(r.graph["entry"], "fetch-data");
    assert_eq!(
        r.graph["edges"],
        json!([{"from": "fetch-data", "to": "fetch-data-2"}])
    );
    assert!(r.warnings.iter().any(|w| w.contains("used twice")));
    assert_eq!(slug_node_id(Some(&json!("  ÜBER  ---  x  "))), "ber-x");
    assert_eq!(slug_node_id(Some(&json!("a".repeat(80)))).len(), 40);
}

#[test]
fn names_the_agent_does_not_have_are_dropped_and_the_caps_hold() {
    let raw = g(
        vec![
            with(node("a"), json!({"tools": ["lookup", "rm_rf"]})),
            node("b"),
            node("c"),
        ],
        vec![
            json!({"from": "a", "to": "b"}),
            json!({"from": "b", "to": "c"}),
        ],
    );
    let r = normalize_graph(&raw, &res(), 2, 3);
    // At most max_nodes nodes; an edge to the rest is dropped.
    assert_eq!(ids(&r.graph), ["a", "b"]);
    assert_eq!(r.graph["edges"], json!([{"from": "a", "to": "b"}]));
    assert_eq!(r.graph["nodes"][0]["tools"], json!(["lookup"]));
    assert!(
        r.warnings
            .iter()
            .any(|w| w.contains("only the first 2 are kept"))
    );
    assert!(r.warnings.iter().any(|w| w.contains("rm_rf")));
    // The graph's own visits are clamped to the setting.
    let mut asked = raw.clone();
    asked["maxNodeVisits"] = json!(99);
    let clamped = normalize_graph(&asked, &res(), 16, 3);
    let definition = graph_to_pipeline(&clamped.graph, 3, 48);
    assert_eq!(definition["limits"]["maxNodeVisits"], 3);
    assert_eq!(definition["limits"]["maxRuns"], 48);
    assert_eq!(definition["limits"]["onLimit"], "stop");
    assert!(validate_pipeline(&definition).ok());
}

#[test]
fn the_checks_a_graph_must_pass() {
    assert_eq!(
        codes(&g(vec![node("a"), node("b")], vec![]), false),
        ["unreachable"]
    );
    assert!(
        codes(
            &g(
                vec![node("a"), node("b")],
                vec![json!({"from": "a", "to": "b"})]
            ),
            false
        )
        .is_empty()
    );
    let round = g(
        vec![
            node("a"),
            with(node("b"), json!({"routes": [{"label": "x"}]})),
        ],
        vec![
            json!({"from": "a", "to": "b"}),
            json!({"from": "b", "to": "a", "when": "route", "label": "x"}),
        ],
    );
    assert!(codes(&round, false).contains(&"no-terminal".to_string()));
    let human = g(vec![with(node("h"), json!({"kind": "human"}))], vec![]);
    assert_eq!(codes(&human, false), ["human"]);
    assert!(codes(&human, true).is_empty());
}

#[test]
fn a_secret_in_a_role_instructions_or_the_thought_is_refused() {
    // Built at run time: no key-shaped literal in the sources.
    let key = format!("sk-{}", "A1b2C3d4E5f6G7h8I9j0");
    let in_instructions = g(
        vec![with(
            node("a"),
            json!({"instructions": format!("use {key}")}),
        )],
        vec![],
    );
    assert_eq!(codes(&in_instructions, false), ["secret"]);
    let in_role = g(
        vec![with(node("a"), json!({"role": "password=hunter22hunter"}))],
        vec![],
    );
    assert_eq!(codes(&in_role, false), ["secret"]);
    let mut in_thought = g(vec![node("a")], vec![]);
    in_thought["thought"] = json!(format!("token: {key}"));
    assert_eq!(codes(&in_thought, false), ["secret"]);
    assert_eq!(
        graph_secret_kind(&format!("-----BEGIN RSA {} KEY-----", "PRIVATE")),
        Some("private-key")
    );
    assert_eq!(
        graph_secret_kind("Write chapter_12_section_3 of the report"),
        None
    );
    assert_eq!(
        graph_secret_kind("aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dF3h"),
        Some("random-token")
    );
}

#[test]
fn settings_defaults_and_bounds() {
    let d = resolve_orchestrator(None).unwrap();
    assert_eq!(d, orchestrator_defaults());
    assert_eq!(
        (
            d.max_nodes,
            d.max_total_nodes,
            d.max_edits,
            d.max_node_visits
        ),
        (16, 32, 8, 3)
    );
    assert_eq!((d.max_runs, d.max_concurrent), (48, 3));
    assert_eq!(
        d.revise_on,
        [
            GraphEditTrigger::Failure,
            GraphEditTrigger::Review,
            GraphEditTrigger::Message
        ]
    );
    let refused = |config: OrchestratorConfig, part: &str| {
        let err = resolve_orchestrator(Some(&config)).unwrap_err().to_string();
        assert!(err.contains(part), "{err}");
    };
    let c = OrchestratorConfig::default;
    refused(
        OrchestratorConfig {
            max_node_visits: Some(11),
            ..c()
        },
        "<= 10",
    );
    refused(
        OrchestratorConfig {
            max_nodes: Some(0),
            ..c()
        },
        ">= 1",
    );
    refused(
        OrchestratorConfig {
            max_nodes: Some(65),
            ..c()
        },
        "<= 64",
    );
    refused(
        OrchestratorConfig {
            max_total_nodes: Some(129),
            ..c()
        },
        "<= 128",
    );
    refused(
        OrchestratorConfig {
            max_edits: Some(33),
            ..c()
        },
        "<= 32",
    );
    refused(
        OrchestratorConfig {
            max_runs: Some(201),
            ..c()
        },
        "<= 200",
    );
    refused(
        OrchestratorConfig {
            max_concurrent: Some(17),
            ..c()
        },
        "<= 16",
    );
    refused(
        OrchestratorConfig {
            max_nodes: Some(20),
            max_total_nodes: Some(10),
            ..c()
        },
        "at least",
    );
    refused(
        OrchestratorConfig {
            node_budget_share: Some(0.0),
            ..c()
        },
        "above 0",
    );
    refused(
        OrchestratorConfig {
            node_budget_share: Some(1.5),
            ..c()
        },
        "at most 1",
    );
    let wide = resolve_orchestrator(Some(&OrchestratorConfig {
        max_nodes: Some(40),
        ..c()
    }));
    assert_eq!(wide.unwrap().max_total_nodes, 40);
    let never = resolve_orchestrator(Some(&OrchestratorConfig {
        revise_on: Some(vec![]),
        ..c()
    }));
    assert!(never.unwrap().revise_on.is_empty());
}

fn review_node() -> Value {
    json!({
        "id": "critic",
        "routes": [{"label": "approve"}, {"label": "revise"}],
        "settings": {"orchestrator": {"kind": "review"}},
    })
}

fn loop_edges() -> Vec<Value> {
    vec![
        json!({"from": "score", "to": "critic", "when": {"kind": "always"}}),
        json!({"from": "critic", "to": "score", "when": {"kind": "route", "label": "revise"}}),
        json!({"from": "critic", "to": "assemble", "when": {"kind": "route", "label": "approve"}}),
    ]
}

#[test]
fn a_reviewer_on_its_last_visit_or_with_the_way_back_closed_goes_on() {
    let (review, edges) = (review_node(), loop_edges());
    let at = |route: Option<&str>, visit: u32, closed: &[&str], edges: &[Value]| {
        let closed: Vec<ClosedRoute> = closed
            .iter()
            .map(|l| ClosedRoute {
                label: l.to_string(),
                to: vec![],
            })
            .collect();
        last_pass_route(&review, route, visit, Some(3), Some(&closed), edges)
    };
    assert!(at(Some("revise"), 2, &[], &edges).is_none());
    assert!(at(None, 2, &[], &edges).is_none());
    assert!(at(Some("approve"), 3, &[], &edges).is_none());
    assert_eq!(at(Some("revise"), 3, &[], &edges).unwrap().route, "approve");
    assert!(
        at(None, 3, &[], &edges)
            .unwrap()
            .reason
            .contains("no route")
    );
    let closed = at(Some("revise"), 2, &["revise"], &edges).unwrap();
    assert_eq!(closed.route, "approve");
    assert!(closed.reason.contains("way back is closed"));
    // Not a review node, or no single way on: the route stands.
    let mut plain = review.clone();
    plain["settings"] = json!({});
    assert!(last_pass_route(&plain, Some("revise"), 3, Some(3), None, &edges).is_none());
    assert!(at(Some("revise"), 3, &[], &edges[..2]).is_none());
}

#[test]
fn a_blocker_of_one_sentence_fails_a_node_a_substantive_answer_is_partial() {
    match judge_node_visit(Some((false, "x")), "the answer") {
        NodeVisitJudgement::Text { text, partial } => {
            assert_eq!((text.as_str(), partial), ("the answer", None))
        }
        other => panic!("{other:?}"),
    }
    match judge_node_visit(Some((true, "the data is gone")), "the data is gone") {
        NodeVisitJudgement::Error(why) => {
            assert!(why.contains("could not do its job: the data is gone"))
        }
        other => panic!("{other:?}"),
    }
    let long = format!("**Итог**\n{}", "| a | b |\n".repeat(60));
    match judge_node_visit(Some((true, &long)), &long) {
        NodeVisitJudgement::Text { text, partial } => {
            assert_eq!(partial, Some("blocked"));
            assert!(text.starts_with("**Итог**"));
        }
        other => panic!("{other:?}"),
    }
    let cut = "[cut off: this step's output reached the output limit]";
    assert!(matches!(
        judge_node_visit(Some((true, cut)), ""),
        NodeVisitJudgement::Error(_)
    ));
}

#[test]
fn a_graph_that_did_not_finish_says_which_node_why_and_what_never_ran() {
    let text = render_graph_failure(
        &json!({"nodes": [
            {"id": "score", "name": "Scores"},
            {"id": "assemble", "name": "Builds the table"},
            {"id": "collect"},
        ]}),
        &["collect".to_string(), "score".to_string()],
        "Pipeline node \"score\" failed (visit 3): the node could not do its job: no data",
        Some("score"),
        Some(3),
        Some("the node could not do its job: no data"),
    );
    assert!(text.contains("THE GRAPH DID NOT FINISH"));
    assert!(text.contains(
        "Node \"Scores\" (score) failed on its visit 3: the node could not do its job: no data"
    ));
    assert!(
        text.contains("Never run, so nothing they make was made: \"Builds the table\" (assemble).")
    );
}

#[test]
fn an_edit_never_touches_a_node_that_ran_and_keeps_to_the_node_cap() {
    let graph = g(
        vec![node("a"), node("b")],
        vec![json!({"from": "a", "to": "b"})],
    );
    let visited = HashMap::from([("a".to_string(), 1u32)]);
    let frozen = apply_graph_edit(
        &graph,
        &[json!({"op": "update_node", "id": "a", "node": {"instructions": "other"}})],
        &visited,
        &res(),
        32,
        3,
    );
    assert!(!frozen.issues.is_empty(), "a node that ran is frozen");
    let added = apply_graph_edit(
        &graph,
        &[
            json!({"op": "add_node", "node": node("c")}),
            json!({"op": "add_edge", "from": ["b"], "to": "c"}),
        ],
        &visited,
        &res(),
        32,
        3,
    );
    assert!(added.issues.is_empty(), "{:?}", added.issues);
    assert_eq!(ids(&added.graph), ["a", "b", "c"]);
    // max_total_nodes: the graph and what an edit adds, together.
    let full = apply_graph_edit(
        &graph,
        &[json!({"op": "add_node", "node": node("c")})],
        &visited,
        &res(),
        2,
        3,
    );
    assert!(!full.issues.is_empty(), "the node cap holds");
    // Visits never above the ceiling of the settings.
    let visits = apply_graph_edit(
        &graph,
        &[json!({"op": "set_visits", "visits": 9})],
        &visited,
        &res(),
        32,
        3,
    );
    assert!(
        !visits.issues.is_empty() || visits.graph["maxNodeVisits"].as_u64().unwrap_or(0) <= 3,
        "visits at most the ceiling"
    );
}

#[test]
fn an_edit_that_gives_a_node_a_tool_that_writes_widens_the_run() {
    let before = g(
        vec![node("a"), node("b")],
        vec![json!({"from": "a", "to": "b"})],
    );
    let mut after = before.clone();
    after["nodes"][1]["tools"] = json!(["save"]);
    let widens = graph_edit_widens(
        &before,
        &after,
        &[],
        &res(),
        3,
        OrchestratorDefaultTools::ReadOnly,
    );
    assert!(!widens.is_empty());
    let mut reads = before.clone();
    reads["nodes"][1]["tools"] = json!(["lookup"]);
    let same = graph_edit_widens(
        &before,
        &reads,
        &[],
        &res(),
        3,
        OrchestratorDefaultTools::ReadOnly,
    );
    assert!(same.is_empty(), "{same:?}");
}

#[test]
fn a_graph_as_the_plan_a_client_shows() {
    let plan = graph_as_plan(&g(vec![node("a"), node("b")], vec![]));
    assert_eq!(plan.thought, "t");
    assert_eq!(plan.steps[1].id, "b");
    assert_eq!(plan.steps[1].expected_outcome.as_deref(), Some("do b"));
}

// ── whole runs ───────────────────────────────────────────────────────────────

fn say(seen: &Seen, text: &str) -> Reply {
    if seen.body["stream"] == json!(true) {
        openai_text(text)
    } else {
        openai_json(text)
    }
}

fn user_of(seen: &Seen) -> String {
    seen.body["messages"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|m| m["role"] == "user")
        .map(|m| m["content"].to_string())
        .collect::<Vec<_>>()
        .join("\n")
}

fn review_graph() -> Value {
    json!({
        "thought": "Draft, review, build.",
        "entry": "draft",
        "nodes": [
            {"id": "draft", "role": "Writes the draft", "instructions": "Write a draft."},
            {"id": "review", "role": "Reviews the draft", "instructions": "Review it.",
             "kind": "review", "routes": [{"label": "approve"}, {"label": "revise"}]},
            {"id": "build", "role": "Builds the page", "instructions": "Build the page."},
        ],
        "edges": [
            {"from": "draft", "to": "review"},
            {"from": "review", "to": "draft", "when": "route", "label": "revise"},
            {"from": "review", "to": "build", "when": "route", "label": "approve"},
        ],
    })
}

/// What the scripted model says in each role of a graph run.
#[derive(Clone)]
struct Script {
    graph: Value,
    /// A node's answer, by its id.
    node: Arc<dyn Fn(&str) -> Reply + Send + Sync>,
    route: &'static str,
    editor: Value,
}

impl Default for Script {
    fn default() -> Self {
        Script {
            graph: review_graph(),
            node: Arc::new(|id| openai_text(&format!("{id} done"))),
            route: "approve",
            editor: json!({"mode": "keep", "reason": "fine"}),
        }
    }
}

async fn scripted(script: Script) -> (common::Server, AgentConfig) {
    let server = serve_with(move |_, seen| {
        let system = system_of(seen);
        if system.contains("You are the Orchestrator") {
            openai_json(&script.graph.to_string())
        } else if system.contains("You are the Graph Editor") {
            openai_json(&script.editor.to_string())
        } else if system.contains("You are the Router") {
            openai_json(&json!({"route": script.route, "reason": "it says so"}).to_string())
        } else if system.contains("You are the EXECUTOR") {
            let user = user_of(seen);
            let id = ["draft", "review", "build"]
                .into_iter()
                .find(|id| user.contains(&format!("You are the node \\\"{id}\\\"")))
                .unwrap_or("?");
            (script.node)(id)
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
    (server, config)
}

async fn run_with(config: AgentConfig, options: RunOptions) -> (RunResult, Vec<Value>) {
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = events.clone();
    let agent = create_agent(config).await.unwrap();
    let result = agent
        .run(
            "Write a page about otters.",
            RunOptions {
                on_event: Some(Arc::new(move |e: &EventEnvelope| {
                    log.lock().unwrap().push(serde_json::to_value(e).unwrap())
                })),
                ..options
            },
        )
        .await
        .unwrap();
    let events = events.lock().unwrap().clone();
    (result, events)
}

fn of<'a>(events: &'a [Value], kind: &str) -> Vec<&'a Value> {
    events.iter().filter(|e| e["type"] == kind).collect()
}

fn visits(events: &[Value]) -> Vec<String> {
    of(events, "pipeline.node.started")
        .iter()
        .map(|e| format!("{}#{}", e["nodeId"].as_str().unwrap(), e["visit"]))
        .collect()
}

#[tokio::test]
async fn a_graph_is_laid_out_and_run_each_node_a_helper_of_the_run() {
    let (server, mut config) = scripted(Script::default()).await;
    config.synthesize = Synthesize::Auto;
    let (result, events) = run_with(config, RunOptions::default()).await;
    assert_eq!(visits(&events), ["draft#1", "review#1", "build#1"]);
    // One terminal visit, `synthesize: auto`: its answer is the run's.
    assert_eq!(result.final_text, "build done");
    assert!(
        !server
            .requests()
            .iter()
            .any(|r| system_of(r).contains("You are the SYNTHESIZER"))
    );
    let kinds: Vec<&str> = events
        .iter()
        .map(|e| e["type"].as_str().unwrap())
        .filter(|k| !matches!(*k, "usage" | "subagent.event" | "plan.step-added"))
        .collect();
    assert_eq!(
        kinds[..8],
        [
            "run.start",
            "orchestrator.graph",
            "plan.created",
            "pipeline.started",
            "pipeline.node.started",
            "subagent.start",
            "subagent.complete",
            "pipeline.node.finished",
        ]
    );
    assert_eq!(kinds[kinds.len() - 2..], ["pipeline.finished", "final"]);
    let graph = of(&events, "orchestrator.graph")[0];
    assert_eq!(
        (&graph["version"], &graph["maxEdits"]),
        (&json!(1), &json!(8))
    );
    assert_eq!(graph["definition"]["name"], "orchestrator");
    // A node's own events carry the node and its visit; the engine's are the node's by field.
    let start = of(&events, "subagent.start")[0];
    assert_eq!(
        (&start["name"], &start["nodeId"], &start["visit"]),
        (&json!("draft"), &json!("draft"), &json!(1))
    );
    assert_eq!(
        (&start["depth"], &start["dynamic"]),
        (&json!(1), &json!(true))
    );
    assert!(
        of(&events, "subagent.event")
            .iter()
            .all(|e| e["nodeId"].is_string())
    );
    assert!(
        of(&events, "usage")
            .iter()
            .all(|e| e.get("nodeId").is_none())
    );
    let finished = of(&events, "pipeline.node.finished");
    assert_eq!(
        (&finished[1]["route"], &finished[1]["reason"]),
        (&json!("approve"), &json!("it says so"))
    );
    // The trace: a step per visit; the usage: every call of the run, the nodes' included.
    let steps: Vec<&str> = result.trace.iter().map(|t| t.step.id.as_str()).collect();
    assert_eq!(steps, ["draft#1", "review#1", "build#1"]);
    let mut sum = Usage::default();
    for e in of(&events, "usage") {
        sum.add(&serde_json::from_value(e["usage"].clone()).unwrap());
    }
    assert_eq!(result.usage, sum);
    // Planner + three nodes + the route call.
    assert_eq!(result.usage.total_tokens, 15 * 5);
    let phases: Vec<&str> = of(&events, "usage")
        .iter()
        .map(|e| e["phase"].as_str().unwrap())
        .collect();
    assert_eq!(
        phases,
        ["plan", "subagent", "subagent", "replan", "subagent"]
    );
}

#[tokio::test]
async fn a_review_loop_ends_at_the_visit_cap_and_goes_on() {
    let (_server, mut config) = scripted(Script {
        route: "revise",
        ..Default::default()
    })
    .await;
    config.orchestrator = Some(OrchestratorConfig {
        max_node_visits: Some(2),
        ..Default::default()
    });
    let (result, events) = run_with(config, RunOptions::default()).await;
    assert_eq!(
        visits(&events),
        ["draft#1", "review#1", "draft#2", "review#2", "build#1"]
    );
    let finished = of(&events, "pipeline.node.finished");
    assert_eq!(finished[1]["route"], "revise");
    // The reviewer's last pass takes its way on, whatever it asked for.
    assert_eq!(finished[3]["route"], "approve");
    assert_ne!(finished[3]["reason"], "it says so");
    assert!(of(&events, "pipeline.node.skipped").is_empty());
    assert!(of(&events, "error").is_empty());
    assert_eq!(result.trace.len(), 5);
    // The editor was asked when the reviewer sent the work back (and kept the graph).
    assert!(of(&events, "orchestrator.edit").is_empty());
}

#[tokio::test]
async fn the_graphs_run_cap_stops_it() {
    let (_server, mut config) = scripted(Script {
        route: "revise",
        ..Default::default()
    })
    .await;
    config.orchestrator = Some(OrchestratorConfig {
        max_runs: Some(3),
        revise_on: Some(vec![]),
        ..Default::default()
    });
    let (_result, events) = run_with(config, RunOptions::default()).await;
    assert_eq!(visits(&events), ["draft#1", "review#1", "draft#2"]);
    assert_eq!(of(&events, "pipeline.finished")[0]["stoppedBy"], "maxRuns");
    assert_eq!(of(&events, "pipeline.node.skipped")[0]["reason"], "maxRuns");
}

fn failing_build() -> Arc<dyn Fn(&str) -> Reply + Send + Sync> {
    Arc::new(|id| match id {
        "build" => openai_text("[BLOCKER] the data is gone"),
        other => openai_text(&format!("{other} done")),
    })
}

#[tokio::test]
async fn a_node_that_fails_ends_the_graph_not_the_run() {
    let (server, config) = scripted(Script {
        node: failing_build(),
        ..Default::default()
    })
    .await;
    let (result, events) = run_with(config, RunOptions::default()).await;
    let error = of(&events, "subagent.error")[0];
    assert!(
        error["error"]
            .as_str()
            .unwrap()
            .contains("the node could not do its job")
    );
    assert_eq!(
        (&error["nodeId"], &error["visit"]),
        (&json!("build"), &json!(1))
    );
    let finished = of(&events, "pipeline.node.finished");
    assert!(finished[2]["failed"].is_string());
    assert_eq!(of(&events, "pipeline.node.failed")[0]["nodeId"], "build");
    let failure = of(&events, "error")[0];
    assert_eq!(failure["phase"], "execute");
    assert!(
        failure["error"]
            .as_str()
            .unwrap()
            .starts_with("Pipeline node \"build\" failed (visit 1): ")
    );
    assert!(of(&events, "pipeline.finished").is_empty());
    // The editor was asked (and kept the graph); the answer is written from what was done.
    let requests = server.requests();
    assert_eq!(
        requests
            .iter()
            .filter(|r| system_of(r).contains("You are the Graph Editor"))
            .count(),
        1
    );
    let synth = requests
        .iter()
        .find(|r| system_of(r).contains("You are the SYNTHESIZER"))
        .unwrap();
    assert!(user_of(synth).contains("THE GRAPH DID NOT FINISH"));
    assert_eq!(result.final_text, "the final answer");
    assert!(result.trace.last().unwrap().blocked);
    assert!(!result.stopped);
}

#[tokio::test]
async fn the_editor_may_finish_the_run_and_is_never_asked_without_a_trigger() {
    let finish = json!({"mode": "finish", "reason": "enough"});
    let (_server, config) = scripted(Script {
        node: failing_build(),
        editor: finish.clone(),
        ..Default::default()
    })
    .await;
    let (_result, events) = run_with(config, RunOptions::default()).await;
    let edit = of(&events, "orchestrator.edit")[0];
    assert_eq!(
        (&edit["mode"], &edit["status"], &edit["trigger"]),
        (&json!("finish"), &json!("applied"), &json!("failure"))
    );
    assert!(of(&events, "error").is_empty());
    assert_eq!(of(&events, "pipeline.finished").len(), 1);

    // `revise_on: []`: the graph never changes while it runs, and the editor costs nothing.
    let (server, mut config) = scripted(Script {
        node: failing_build(),
        editor: finish,
        ..Default::default()
    })
    .await;
    config.orchestrator = Some(OrchestratorConfig {
        revise_on: Some(vec![]),
        ..Default::default()
    });
    let (_result, events) = run_with(config, RunOptions::default()).await;
    assert!(of(&events, "orchestrator.edit").is_empty());
    assert_eq!(of(&events, "error").len(), 1);
    assert!(
        !server
            .requests()
            .iter()
            .any(|r| system_of(r).contains("You are the Graph Editor"))
    );
}

fn add_writer() -> Value {
    json!({"mode": "edit", "reason": "save it too", "ops": [
        {"op": "add_node", "node": {"id": "store", "role": "Stores it", "instructions": "Save the page.", "tools": ["save"]}},
        {"op": "add_edge", "from": ["build"], "to": "store"},
    ]})
}

fn with_save(mut config: AgentConfig) -> AgentConfig {
    config.tools.insert(
        "save".into(),
        define_tool(
            "Save a page",
            json!({"type": "object", "properties": {}}),
            |_, _| async { Ok(json!("saved")) },
        ),
    );
    config
}

#[tokio::test]
async fn an_edit_that_widens_the_run_passes_the_consent_gate_first() {
    // The reviewer sends the work back once: the editor is asked, and adds a node that writes.
    let script = || Script {
        route: "revise",
        editor: add_writer(),
        ..Default::default()
    };
    let settings = || {
        Some(OrchestratorConfig {
            max_edits: Some(1),
            ..Default::default()
        })
    };

    // Read-only: the edit is refused, and the graph goes on as it was.
    let (_server, config) = scripted(script()).await;
    let mut config = with_save(config);
    config.orchestrator = settings();
    config.tool_approval = Some(ToolApprovalConfig {
        mode: ToolApprovalMode::ReadOnly,
        ..Default::default()
    });
    let (_result, events) = run_with(config, RunOptions::default()).await;
    let edits = of(&events, "orchestrator.edit");
    assert_eq!(edits[0]["status"], "pending-approval");
    assert!(edits[0]["widens"].as_array().is_some_and(|w| !w.is_empty()));
    assert_eq!(edits[1]["status"], "refused");
    assert!(
        edits[1]["issues"][0]
            .as_str()
            .unwrap()
            .starts_with("the edit was not allowed")
    );
    let resolved = of(&events, "tool.approval-resolved");
    assert_eq!(
        (&resolved[0]["name"], &resolved[0]["approved"]),
        (&json!("orchestrator.edit"), &json!(false))
    );
    assert!(of(&events, "pipeline.revised").is_empty());
    assert!(!visits(&events).iter().any(|v| v.starts_with("store")));

    // Autopilot: applied - the new node runs, and `max_edits: 1` means the editor is not asked again.
    let (server, config) = scripted(script()).await;
    let mut config = with_save(config);
    config.orchestrator = settings();
    config.tool_approval = Some(ToolApprovalConfig {
        mode: ToolApprovalMode::Autopilot,
        ..Default::default()
    });
    let (_result, events) = run_with(config, RunOptions::default()).await;
    let edits = of(&events, "orchestrator.edit");
    assert_eq!(edits.last().unwrap()["status"], "applied");
    assert_eq!(of(&events, "pipeline.revised")[0]["version"], 2);
    assert!(visits(&events).contains(&"store#1".to_string()));
    let asked = server
        .requests()
        .iter()
        .filter(|r| system_of(r).contains("You are the Graph Editor"))
        .count();
    assert_eq!(asked, 1, "max_edits");
}

#[tokio::test]
async fn a_stop_ends_the_graph_and_the_run() {
    let cancel = CancellationToken::new();
    let stop = cancel.clone();
    let node: Arc<dyn Fn(&str) -> Reply + Send + Sync> = Arc::new(move |id| {
        if id == "review" {
            stop.cancel();
            return Reply::hang();
        }
        openai_text(&format!("{id} done"))
    });
    let (_server, config) = scripted(Script {
        node,
        ..Default::default()
    })
    .await;
    let (result, events) = run_with(
        config,
        RunOptions {
            cancel: Some(cancel),
            ..Default::default()
        },
    )
    .await;
    assert!(result.stopped);
    assert_eq!(events.last().unwrap()["type"], "stopped");
    assert_eq!(visits(&events), ["draft#1", "review#1"]);
    assert!(of(&events, "final").is_empty());
    assert!(of(&events, "error").is_empty());
    // The visit that finished is in the trace all the same.
    assert_eq!(result.trace.len(), 1);
}

#[tokio::test]
async fn a_graph_that_cannot_run_falls_back_to_the_plan_mode() {
    let broken = json!({
        "thought": "t",
        "entry": "a",
        "nodes": [{"id": "a", "role": "A", "instructions": "do a"}, {"id": "b", "role": "B", "instructions": "do b"}],
        "edges": [],
    });
    let (server, config) = scripted(Script {
        graph: broken,
        ..Default::default()
    })
    .await;
    let (_result, events) = run_with(config, RunOptions::default()).await;
    let fallback = of(&events, "orchestrator.fallback")[0];
    assert_eq!(
        fallback["reason"],
        "the graph could not run, even after a repair"
    );
    assert!(!fallback["issues"].as_array().unwrap().is_empty());
    assert!(of(&events, "orchestrator.graph").is_empty());
    assert!(of(&events, "pipeline.started").is_empty());
    // Asked once, and once for a repair.
    let asked = server
        .requests()
        .iter()
        .filter(|r| system_of(r).contains("You are the Orchestrator"))
        .count();
    assert_eq!(asked, 2);
}

#[tokio::test]
async fn the_runs_thinking_is_its_nodes_and_a_helper_never_orchestrates() {
    let (server, mut config) = scripted(Script::default()).await;
    config.model = ProviderModelSpec::new("openai-compatible", "gpt-5")
        .base_url(format!("{}/v1", server.url))
        .api_key("test")
        .into();
    let options = RunOptions {
        thinking: Some(ThinkingConfig::level("high")),
        ..Default::default()
    };
    let (_result, events) = run_with(config, options).await;
    assert_eq!(visits(&events).len(), 3);
    let requests = server.requests();
    let nodes: Vec<&Seen> = requests
        .iter()
        .filter(|r| system_of(r).contains("You are the EXECUTOR"))
        .collect();
    assert_eq!(nodes.len(), 3);
    assert!(
        nodes.iter().all(|r| r.body["reasoning_effort"] == "high"),
        "{}",
        nodes[0].body
    );
    // One graph: no node laid out a graph of its own.
    let laid = requests
        .iter()
        .filter(|r| system_of(r).contains("You are the Orchestrator"))
        .count();
    assert_eq!(laid, 1);
}

#[tokio::test]
async fn the_plan_mode_is_untouched_and_a_run_may_choose_the_graph() {
    let (server, mut config) = scripted(Script::default()).await;
    config.mode = AgentMode::Plan;
    let options = RunOptions {
        mode: Some(AgentMode::Orchestrator),
        ..Default::default()
    };
    let (_result, events) = run_with(config, options).await;
    assert_eq!(of(&events, "orchestrator.graph").len(), 1);
    assert_eq!(
        server
            .requests()
            .iter()
            .filter(|r| system_of(r).contains("You are the PLANNER"))
            .count(),
        0
    );
}

#[tokio::test]
async fn at_most_max_concurrent_nodes_run_at_once() {
    let fan = json!({
        "thought": "Two parts, then nothing.",
        "entry": "draft",
        "nodes": [
            {"id": "draft", "role": "Splits", "instructions": "Split the work."},
            {"id": "review", "role": "Part one", "instructions": "Do part one."},
            {"id": "build", "role": "Part two", "instructions": "Do part two."},
        ],
        "edges": [{"from": "draft", "to": "review"}, {"from": "draft", "to": "build"}],
    });
    let order = |events: &[Value]| -> Vec<String> {
        events
            .iter()
            .filter(|e| e["type"] == "subagent.start" || e["type"] == "subagent.complete")
            .skip(2)
            .map(|e| e["type"].as_str().unwrap().to_string())
            .collect()
    };
    let (_server, mut config) = scripted(Script {
        graph: fan.clone(),
        ..Default::default()
    })
    .await;
    config.orchestrator = Some(OrchestratorConfig {
        max_concurrent: Some(1),
        ..Default::default()
    });
    let (_result, events) = run_with(config, RunOptions::default()).await;
    assert_eq!(
        order(&events),
        [
            "subagent.start",
            "subagent.complete",
            "subagent.start",
            "subagent.complete"
        ]
    );
    // Without the cap the two parts of the wave start together.
    let (_server, config) = scripted(Script {
        graph: fan,
        ..Default::default()
    })
    .await;
    let (_result, events) = run_with(config, RunOptions::default()).await;
    assert_eq!(order(&events)[..2], ["subagent.start", "subagent.start"]);
}

// ── persistence ──────────────────────────────────────────────────────────────

/// A store that keeps every write: the hook and the snapshot.
#[derive(Default)]
struct Recording {
    inner: MemoryRunStore,
    writes: Mutex<Vec<(&'static str, Value)>>,
}

impl Recording {
    fn write(&self, hook: &'static str, s: &RunSnapshot) -> dudko_agent::Result<()> {
        self.writes.lock().unwrap().push((hook, s.to_json()));
        self.inner.put(&s.run_id, s.to_json());
        Ok(())
    }
}

#[async_trait::async_trait]
impl RunPersistence for Recording {
    async fn on_run_start(&self, s: &RunSnapshot) -> dudko_agent::Result<()> {
        self.write("start", s)
    }
    async fn on_step_complete(&self, s: &RunSnapshot) -> dudko_agent::Result<()> {
        self.write("step", s)
    }
    async fn on_run_complete(&self, s: &RunSnapshot) -> dudko_agent::Result<()> {
        self.write("complete", s)
    }
    async fn load_run(&self, run_id: &str) -> dudko_agent::Result<Option<RunSnapshot>> {
        self.inner.load_run(run_id).await
    }
}

#[tokio::test]
async fn guard_a_graphs_node_writes_no_record_of_its_own() {
    let (_server, mut config) = scripted(Script::default()).await;
    let store = Arc::new(Recording::default());
    config.persistence = Some(store.clone());
    let (result, events) = run_with(config, RunOptions::default()).await;
    // Three nodes ran, each a whole run of its own ...
    assert_eq!(visits(&events), ["draft#1", "review#1", "build#1"]);
    assert_eq!(of(&events, "subagent.complete").len(), 3);
    // ... and the store holds one run: the one the host started. Every write is its record,
    // with its goal - never a node's task under a node's id.
    let writes = store.writes.lock().unwrap().clone();
    let hooks: Vec<&str> = writes.iter().map(|w| w.0).collect();
    assert_eq!(hooks.first(), Some(&"start"), "{hooks:?}");
    assert_eq!(hooks.last(), Some(&"complete"), "{hooks:?}");
    assert_eq!(hooks.iter().filter(|h| **h == "start").count(), 1);
    assert_eq!(hooks.iter().filter(|h| **h == "complete").count(), 1);
    for (hook, snapshot) in &writes {
        assert_eq!(snapshot["runId"], result.run_id.as_str(), "{hook}");
        assert_eq!(snapshot["goal"], "Write a page about otters.", "{hook}");
    }
    assert_eq!(store.inner.run_ids(), vec![result.run_id.clone()]);
}

#[tokio::test]
async fn guard_a_graph_names_only_the_agents_skills_and_a_node_is_told_to_load_them() {
    let mut graph = review_graph();
    graph["nodes"][0]["skills"] = json!(["house-style", "made-up"]);
    let (server, mut config) = scripted(Script {
        graph,
        ..Default::default()
    })
    .await;
    config.skills = vec![dudko_agent::skills::Skill::new(
        "house-style",
        "How we write pages.",
        "Short sentences.",
    )];
    let (_result, events) = run_with(config, RunOptions::default()).await;
    assert_eq!(visits(&events), ["draft#1", "review#1", "build#1"]);
    let requests = server.requests();
    // The catalogue lists the agent's skills.
    let planner = requests
        .iter()
        .find(|r| system_of(r).contains("You are the Orchestrator"))
        .unwrap();
    assert!(
        planner.body["messages"]
            .to_string()
            .contains("- house-style: How we write pages."),
    );
    // The node is told to load the one the agent has; a name it has not is dropped.
    let draft = requests
        .iter()
        .find(|r| {
            system_of(r).contains("You are the EXECUTOR")
                && user_of(r).contains("You are the node \\\"draft\\\"")
        })
        .unwrap();
    let told = draft.body["messages"].to_string();
    assert!(told.contains("Load these skills before you start (load_skill): house-style."));
    assert!(!told.contains("made-up"));
}

fn tool_names(seen: &Seen) -> Vec<String> {
    seen.body["tools"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|t| t["function"]["name"].as_str().map(str::to_string))
        .collect()
}

fn tool_results_of(seen: &Seen) -> Vec<String> {
    seen.body["messages"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|m| m["role"] == "tool")
        .map(|m| m["content"].to_string())
        .collect()
}

#[tokio::test]
async fn guard_a_node_is_given_the_runs_skills_the_hosts_and_a_lesson_it_holds() {
    use dudko_agent::{LearningConfig, MemorySkillStore, SkillStore};
    let graph = json!({
        "thought": "Write it in the house style.",
        "entry": "write",
        "nodes": [{
            "id": "write", "role": "Writes", "instructions": "Write it.",
            "skills": ["house-style", "deploy-notes", "no-such-skill"],
        }],
        "edges": [],
    });
    let server = serve_with(move |_, seen| {
        let system = system_of(seen);
        if system.contains("You are the Orchestrator") {
            openai_json(&graph.to_string())
        } else if system.contains("You are the Graph Editor") {
            openai_json(&json!({"mode": "keep", "reason": "fine"}).to_string())
        } else if system.contains("You are the EXECUTOR")
            && user_of(seen).contains("You are the node \\\"write\\\"")
        {
            // The node loads both skills, one a round, then answers.
            match tool_results_of(seen).len() {
                0 => common::openai_tool_call("load_skill", json!({"name": "house-style"})),
                1 => common::openai_tool_call("load_skill", json!({"name": "deploy-notes"})),
                _ => openai_text("written"),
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
    config.skills = vec![dudko_agent::skills::Skill::new(
        "house-style",
        "The house style",
        "HOST-BODY",
    )];
    let lessons = Arc::new(MemorySkillStore::new());
    lessons
        .save(dudko_agent::skills::Skill::new(
            "deploy-notes",
            "How we deploy",
            "LESSON-BODY",
        ))
        .await
        .unwrap();
    config.learning = Some(LearningConfig {
        store: Some(lessons),
        ..Default::default()
    });
    let (_result, events) = run_with(config, RunOptions::default()).await;
    let requests = server.requests();
    // The graph's planner is told the run's skills, the lesson among them.
    let planner = requests
        .iter()
        .find(|r| system_of(r).contains("You are the Orchestrator"))
        .unwrap()
        .body["messages"]
        .to_string();
    assert!(
        planner.contains("- house-style: The house style"),
        "{planner}"
    );
    assert!(
        planner.contains("- deploy-notes: How we deploy"),
        "{planner}"
    );
    // Known names kept, an unknown one dropped.
    let drawn = &of(&events, "orchestrator.graph")[0]["graph"];
    assert_eq!(
        drawn["nodes"][0]["skills"],
        json!(["house-style", "deploy-notes"])
    );
    // The node is told to load them, has load_skill, and loading gives it their text.
    let node: Vec<&Seen> = requests
        .iter()
        .filter(|r| {
            system_of(r).contains("You are the EXECUTOR")
                && user_of(r).contains("You are the node \\\"write\\\"")
        })
        .collect();
    assert!(node.len() >= 3, "{}", node.len());
    assert!(
        user_of(node[0]).contains(
            "Load these skills before you start (load_skill): house-style, deploy-notes."
        )
    );
    assert!(tool_names(node[0]).contains(&"load_skill".to_string()));
    let results = tool_results_of(node.last().unwrap()).join("\n");
    assert!(results.contains("HOST-BODY"), "{results}");
    assert!(results.contains("LESSON-BODY"), "{results}");
    // The node never writes lessons of its own.
    assert!(!tool_names(node[0]).contains(&"save_skill".to_string()));
}
