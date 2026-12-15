//! The resume of an Orchestrator-mode run (its recorded visits and edits replayed, the rest run)
//! and a subagent the host defined as a graph node's worker - against a scripted
//! OpenAI-compatible endpoint on loopback. Every guard has a test named `guard_*` here.

mod common;

use async_trait::async_trait;
use common::{Reply, Seen, Server, openai_json, openai_text, serve_with, system_of};
use dudko_agent::orchestrator::{GraphEditTrigger, OrchestratorConfig};
use dudko_agent::tools::approval::{ToolApprovalConfig, ToolApprovalMode};
use dudko_agent::{
    AgentConfig, AgentMode, EventEnvelope, MemoryRunStore, Planning, ProviderModelSpec,
    RemoteSubagentDispatch, RemoteSubagentResult, RunOptions, RunPersistence, RunResult,
    RunSnapshot, SubagentProfile, SubagentToolOptions, ToolMode, create_agent,
    create_subagent_tool,
};
use futures::FutureExt;
use serde_json::{Value, json};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio_util::sync::CancellationToken;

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

const NODES: [&str; 5] = ["draft", "review", "build", "store", "note"];

/// The node a request works for, by the role it was given.
fn node_of(seen: &Seen) -> Option<&'static str> {
    let user = user_of(seen);
    NODES
        .into_iter()
        .find(|id| user.contains(&format!("You are the node \\\"{id}\\\"")))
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

/// A node's answer: `None` hangs (the test stops the run there).
type NodeReply = Arc<dyn Fn(&str) -> Option<String> + Send + Sync>;

#[derive(Clone)]
struct Script {
    graph: Value,
    node: NodeReply,
    route: &'static str,
    editor: Value,
}

impl Default for Script {
    fn default() -> Self {
        Script {
            graph: review_graph(),
            node: Arc::new(|id| Some(format!("{id} done"))),
            route: "approve",
            editor: json!({"mode": "keep", "reason": "fine"}),
        }
    }
}

async fn scripted(script: Script) -> (Server, AgentConfig) {
    let server = serve_with(move |_, seen| {
        let system = system_of(seen);
        if system.contains("You are the Orchestrator") {
            openai_json(&script.graph.to_string())
        } else if system.contains("You are the Graph Editor") {
            openai_json(&script.editor.to_string())
        } else if system.contains("You are the Router") {
            openai_json(&json!({"route": script.route, "reason": "it says so"}).to_string())
        } else if system.contains("You are the EXECUTOR") {
            match (script.node)(node_of(seen).unwrap_or("?")) {
                Some(text) => openai_text(&text),
                None => Reply::hang(),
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
    (server, config)
}

/// A store that records every checkpoint it was handed.
#[derive(Default)]
struct Recording {
    inner: MemoryRunStore,
    steps: Mutex<Vec<Value>>,
}

#[async_trait]
impl RunPersistence for Recording {
    async fn on_run_start(&self, s: &RunSnapshot) -> dudko_agent::Result<()> {
        self.inner.on_run_start(s).await
    }
    async fn on_step_complete(&self, s: &RunSnapshot) -> dudko_agent::Result<()> {
        self.steps.lock().unwrap().push(s.to_json());
        self.inner.on_step_complete(s).await
    }
    async fn on_run_complete(&self, s: &RunSnapshot) -> dudko_agent::Result<()> {
        self.inner.on_run_complete(s).await
    }
    async fn load_run(&self, id: &str) -> dudko_agent::Result<Option<RunSnapshot>> {
        self.inner.load_run(id).await
    }
}

async fn run_with(config: AgentConfig, options: RunOptions) -> (RunResult, Vec<Value>) {
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = events.clone();
    let agent = create_agent(config).await.unwrap();
    let result = tokio::time::timeout(
        Duration::from_secs(60),
        agent.run(
            "Write a page about otters.",
            RunOptions {
                on_event: Some(Arc::new(move |e: &EventEnvelope| {
                    log.lock().unwrap().push(serde_json::to_value(e).unwrap())
                })),
                ..options
            },
        ),
    )
    .await
    .expect("the run ends")
    .unwrap();
    let events = events.lock().unwrap().clone();
    (result, events)
}

fn of<'a>(events: &'a [Value], kind: &str) -> Vec<&'a Value> {
    events.iter().filter(|e| e["type"] == kind).collect()
}

fn names(events: &[Value], kind: &str, key: &str) -> Vec<String> {
    of(events, kind)
        .iter()
        .map(|e| e[key].as_str().unwrap_or_default().to_string())
        .collect()
}

/// How many requests (from the `from`-th on) a role or a node was asked in.
fn asked(server: &Server, from: usize, what: &str) -> usize {
    server.requests()[from..]
        .iter()
        .filter(|r| match what {
            "editor" => system_of(r).contains("You are the Graph Editor"),
            "router" => system_of(r).contains("You are the Router"),
            "orchestrator" => system_of(r).contains("You are the Orchestrator"),
            node => system_of(r).contains("You are the EXECUTOR") && node_of(r) == Some(node),
        })
        .count()
}

/// A node that hangs on its first call while `armed` (the run is stopped there), then answers.
fn stop_at(node: &'static str, stop: CancellationToken) -> NodeReply {
    let armed = Arc::new(AtomicBool::new(true));
    Arc::new(move |id| {
        if id == node && armed.swap(false, Ordering::SeqCst) {
            stop.cancel();
            return None;
        }
        Some(format!("{id} done"))
    })
}

fn resume(id: &str) -> RunOptions {
    RunOptions {
        resume_from_run_id: Some(id.into()),
        ..Default::default()
    }
}

#[tokio::test]
async fn guard_a_resumed_graph_runs_no_recorded_visit_again() {
    let stop = CancellationToken::new();
    let (server, mut config) = scripted(Script {
        node: stop_at("review", stop.clone()),
        ..Default::default()
    })
    .await;
    let store = Arc::new(Recording::default());
    config.persistence = Some(store.clone());
    let (first, _) = run_with(
        config.clone(),
        RunOptions {
            run_id: Some("graph-1".into()),
            cancel: Some(stop),
            ..Default::default()
        },
    )
    .await;
    assert!(first.stopped);
    // The finished visit was a checkpoint of its own, before the graph went on.
    let steps = store.steps.lock().unwrap().clone();
    assert_eq!(steps.len(), 1);
    assert_eq!(steps[0]["orchestrator"]["visits"][0]["nodeId"], "draft");
    assert_eq!(steps[0]["iterations"], 1);
    let closing = store.inner.get("graph-1").unwrap();
    assert_eq!(closing["status"], "cancelled");
    assert_eq!(
        closing["orchestrator"]["visits"],
        json!([{"nodeId": "draft", "visit": 1, "text": "draft done"}])
    );
    assert_eq!(closing["trace"].as_array().unwrap().len(), 1);

    let before = server.requests().len();
    let (resumed, events) = run_with(config, resume("graph-1")).await;
    // The planner is not asked again, and the visit on record does not run again.
    assert_eq!(asked(&server, before, "orchestrator"), 0);
    assert_eq!(asked(&server, before, "draft"), 0);
    assert_eq!(asked(&server, before, "review"), 1);
    assert_eq!(asked(&server, before, "build"), 1);
    assert_eq!(
        names(&events, "subagent.start", "name"),
        ["review", "build"]
    );
    // The engine sees every visit, the recorded one answered from the record.
    let started: Vec<String> = of(&events, "pipeline.node.started")
        .iter()
        .map(|e| format!("{}#{}", e["nodeId"].as_str().unwrap(), e["visit"]))
        .collect();
    assert_eq!(started, ["draft#1", "review#1", "build#1"]);
    assert_eq!(of(&events, "orchestrator.graph").len(), 1);
    let steps: Vec<&str> = resumed.trace.iter().map(|t| t.step.id.as_str()).collect();
    assert_eq!(steps, ["draft#1", "review#1", "build#1"]);
    assert_eq!(resumed.final_text, "the final answer");
    let done = store.inner.get("graph-1").unwrap();
    assert_eq!(done["status"], "complete");
    assert_eq!(done["attempt"], 2);
    assert_eq!(done["orchestrator"]["visits"].as_array().unwrap().len(), 3);
}

fn add_store() -> Value {
    json!({"mode": "edit", "reason": "store it too", "ops": [
        {"op": "add_node", "node": {"id": "store", "role": "Stores it", "instructions": "Store the page."}},
        {"op": "add_edge", "from": ["build"], "to": "store"},
    ]})
}

#[tokio::test]
async fn guard_a_resumed_graph_replays_its_edits_and_never_asks_the_editor_again() {
    // The reviewer sends the work back: the editor adds a node after `build`. The run is
    // stopped in that node's first visit.
    let stop = CancellationToken::new();
    let (server, mut config) = scripted(Script {
        node: stop_at("store", stop.clone()),
        route: "revise",
        editor: add_store(),
        ..Default::default()
    })
    .await;
    let store = Arc::new(MemoryRunStore::new());
    config.persistence = Some(store.clone());
    config.orchestrator = Some(OrchestratorConfig {
        max_edits: Some(1),
        ..Default::default()
    });
    let (first, events) = run_with(
        config.clone(),
        RunOptions {
            run_id: Some("graph-2".into()),
            cancel: Some(stop),
            ..Default::default()
        },
    )
    .await;
    assert!(first.stopped);
    assert_eq!(names(&events, "orchestrator.edit", "status"), ["applied"]);
    let closing = store.get("graph-2").unwrap();
    let o = &closing["orchestrator"];
    assert_eq!(o["versions"][0]["version"], 2);
    assert_eq!(o["versions"][0]["trigger"], "review");
    assert_eq!(o["revisions"][0]["version"], 2);
    let at = o["revisions"][0]["atWave"].as_i64().unwrap();
    assert!(o["revisions"][0]["definition"]["nodes"].is_array());
    assert!(o["wave"].as_i64().unwrap() >= at);
    let recorded = o["visits"].as_array().unwrap().len();

    let before = server.requests().len();
    let (resumed, events) = run_with(config, resume("graph-2")).await;
    // The edit is handed to the engine again at its wave; nobody is asked again.
    assert_eq!(asked(&server, before, "editor"), 0);
    assert_eq!(asked(&server, before, "router"), 0);
    for node in ["draft", "review", "build"] {
        assert_eq!(asked(&server, before, node), 0, "{node}");
    }
    assert_eq!(asked(&server, before, "store"), 1);
    let edit = of(&events, "orchestrator.edit");
    assert_eq!(edit.len(), 1);
    assert_eq!(
        (&edit[0]["status"], &edit[0]["version"], &edit[0]["trigger"]),
        (&json!("applied"), &json!(2), &json!("review"))
    );
    assert_eq!(of(&events, "pipeline.revised")[0]["version"], 2);
    assert_eq!(names(&events, "subagent.start", "name"), ["store"]);
    assert_eq!(resumed.trace.len(), recorded + 1);
    assert_eq!(resumed.trace.last().unwrap().step.id, "store#1");
    assert_eq!(resumed.final_text, "the final answer");
}

#[tokio::test]
async fn guard_a_graphs_record_that_cannot_be_read_refuses_the_resume() {
    let (_server, mut config) = scripted(Script::default()).await;
    let store = Arc::new(MemoryRunStore::new());
    config.persistence = Some(store.clone());
    let (_, _) = run_with(
        config.clone(),
        RunOptions {
            run_id: Some("graph-3".into()),
            ..Default::default()
        },
    )
    .await;
    let mut record = store.get("graph-3").unwrap();
    record["status"] = json!("cancelled");
    record["orchestrator"]["revisions"] = json!([{"version": 2}]);
    store.put("graph-3", record);
    let agent = create_agent(config).await.unwrap();
    let err = agent.run("", resume("graph-3")).await.unwrap_err();
    assert!(
        err.to_string()
            .contains("orchestrator edits are not readable")
    );
}

// ── a subagent the host defined, as a node's worker ─────────────────────────

fn one_node(worker: &str) -> Value {
    json!({
        "thought": "One writer.",
        "entry": "draft",
        "nodes": [{"id": "draft", "role": "Writes the draft", "instructions": "Write a draft.", "worker": worker}],
        "edges": [],
    })
}

fn writer(config: &AgentConfig) -> dudko_agent::AgentTool {
    let mut child = config.clone();
    child.mode = AgentMode::Plan;
    child.planning = Planning::Off;
    let mut options = SubagentToolOptions::in_process("writer", "Writes things", child);
    options.profiles.insert(
        "fast".into(),
        SubagentProfile {
            description: "the quick one".into(),
            apply: None,
        },
    );
    create_subagent_tool(options).unwrap()
}

#[tokio::test]
async fn a_node_runs_on_a_subagent_the_host_defined() {
    let (server, mut config) = scripted(Script {
        graph: one_node("writer:fast"),
        ..Default::default()
    })
    .await;
    let tool = writer(&config);
    config.tools.insert("writer".into(), tool);
    config.tool_approval = Some(ToolApprovalConfig {
        mode: ToolApprovalMode::Autopilot,
        ..Default::default()
    });
    let (result, events) = run_with(config, RunOptions::default()).await;
    // The catalogue lists the tool and each profile as workers, never as a tool.
    let catalogue = server
        .requests()
        .into_iter()
        .find(|r| system_of(r).contains("You are the Orchestrator"))
        .map(|r| system_of(&r))
        .unwrap();
    let workers = catalogue.split("TOOLS (").next().unwrap();
    assert!(workers.contains("- writer: Writes things"), "{catalogue}");
    assert!(
        workers.contains("- writer:fast: the quick one"),
        "{catalogue}"
    );
    assert!(
        !catalogue
            .split("TOOLS (")
            .nth(1)
            .unwrap()
            .contains("- writer")
    );
    // The node is the tool's call: its child got the node's role, under the profile.
    let start = of(&events, "subagent.start");
    assert_eq!(start.len(), 1);
    assert_eq!(
        (&start[0]["name"], &start[0]["profile"]),
        (&json!("writer"), &json!("fast"))
    );
    assert!(
        start[0]["task"]
            .as_str()
            .unwrap()
            .contains("You are the node \"draft\"")
    );
    assert_eq!(result.trace.len(), 1);
    assert!(!result.trace[0].blocked);
    assert_eq!(result.trace[0].step.id, "draft#1");
}

#[tokio::test]
async fn guard_a_node_on_a_subagent_worker_passes_the_runs_consent_gate() {
    let (server, mut config) = scripted(Script {
        graph: one_node("writer"),
        ..Default::default()
    })
    .await;
    let tool = writer(&config);
    config.tools.insert("writer".into(), tool);
    config.tool_approval = Some(ToolApprovalConfig {
        mode: ToolApprovalMode::ReadOnly,
        ..Default::default()
    });
    let (result, events) = run_with(config, RunOptions::default()).await;
    let resolved = of(&events, "tool.approval-resolved");
    assert_eq!(
        (&resolved[0]["name"], &resolved[0]["approved"]),
        (&json!("writer"), &json!(false))
    );
    // Refused: no child started, and the visit failed.
    assert!(of(&events, "subagent.start").is_empty());
    assert_eq!(asked(&server, 0, "draft"), 0);
    assert!(result.trace[0].blocked);
}

fn remote_scout() -> dudko_agent::AgentTool {
    let dispatch: RemoteSubagentDispatch = Arc::new(|_, _| {
        async {
            Ok(RemoteSubagentResult {
                text: "found it".into(),
                usage: None,
            })
        }
        .boxed()
    });
    let mut options = SubagentToolOptions::remote("scout", "Looks things up elsewhere", dispatch);
    options.read_only = true;
    create_subagent_tool(options).unwrap()
}

fn add_note() -> Value {
    json!({"mode": "edit", "reason": "add a note", "ops": [
        {"op": "add_node", "node": {"id": "note", "role": "Notes it", "instructions": "Note it."}},
        {"op": "add_edge", "from": ["build"], "to": "note"},
    ]})
}

#[tokio::test]
async fn guard_a_remote_workers_answer_taints_the_next_edit() {
    let graph = |worker: Option<&str>| {
        let mut g = review_graph();
        if let Some(worker) = worker {
            g["nodes"][0]["worker"] = json!(worker);
        }
        g
    };
    let run = |worker: Option<&'static str>| async move {
        let (_server, mut config) = scripted(Script {
            graph: graph(worker),
            route: "revise",
            editor: add_note(),
            ..Default::default()
        })
        .await;
        config.tools.insert("scout".into(), remote_scout());
        config.orchestrator = Some(OrchestratorConfig {
            max_edits: Some(1),
            ..Default::default()
        });
        config.tool_approval = Some(ToolApprovalConfig {
            mode: ToolApprovalMode::ReadOnly,
            ..Default::default()
        });
        run_with(config, RunOptions::default()).await.1
    };
    // The draft on the run's own model: the edit widens nothing and follows nothing untrusted.
    let events = run(None).await;
    assert_eq!(names(&events, "orchestrator.edit", "status"), ["applied"]);
    // The draft on a remote worker: what it answered is untrusted, so the edit after it is
    // asked about (and refused, read-only).
    let events = run(Some("scout")).await;
    // (A refused edit uses none of `max_edits`: the next sending back asks again, as tainted.)
    let edits = of(&events, "orchestrator.edit");
    let statuses = names(&events, "orchestrator.edit", "status");
    assert_eq!(statuses[..2], ["pending-approval", "refused"]);
    assert!(!statuses.iter().any(|s| s == "applied"));
    assert_eq!(edits[0]["tainted"], true);
    assert!(edits[0].get("widens").is_none());
}

#[tokio::test]
async fn guard_a_replayed_visit_keeps_what_it_followed_untrusted() {
    // The draft ran on a remote worker before the stop; resumed, the draft does not run again,
    // and the edit the editor makes after the review (asked at every wave) is still tainted by it.
    let stop = CancellationToken::new();
    let mut graph = review_graph();
    graph["nodes"][0]["worker"] = json!("scout");
    let (_server, mut config) = scripted(Script {
        graph,
        node: stop_at("review", stop.clone()),
        route: "approve",
        editor: add_note(),
    })
    .await;
    config.tools.insert("scout".into(), remote_scout());
    config.persistence = Some(Arc::new(MemoryRunStore::new()));
    config.orchestrator = Some(OrchestratorConfig {
        revise_on: Some(vec![GraphEditTrigger::Wave]),
        ..Default::default()
    });
    config.tool_approval = Some(ToolApprovalConfig {
        mode: ToolApprovalMode::ReadOnly,
        ..Default::default()
    });
    let (first, _) = run_with(
        config.clone(),
        RunOptions {
            run_id: Some("graph-4".into()),
            cancel: Some(stop),
            ..Default::default()
        },
    )
    .await;
    assert!(first.stopped);
    let (_, events) = run_with(config, resume("graph-4")).await;
    assert!(
        of(&events, "subagent.start").is_empty()
            || of(&events, "subagent.start")
                .iter()
                .all(|e| e["name"] != "scout")
    );
    assert!(!names(&events, "tool.approval-requested", "name").contains(&"scout".to_string()));
    let edits = of(&events, "orchestrator.edit");
    assert_eq!(edits[0]["status"], "pending-approval");
    assert_eq!(edits[0]["tainted"], true);
    assert!(edits[0].get("widens").is_none());
}
