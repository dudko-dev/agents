//! `orchestrator.steer_nodes`: a message sent to a run (`RunControl::send`) reaches the nodes of
//! its graph AT WORK, each at its own next tool-calling round, and the graph editor as ever. The
//! browser core's cases (`tests/tasks.test.ts`, "steer: ..."), against a scripted
//! OpenAI-compatible endpoint on loopback. Every guard has a test named `guard_*` here.

mod common;

use common::{Reply, Seen, openai_json, openai_text, openai_tool_call, serve_with, system_of};
use dudko_agent::config::ReplanAfter;
use dudko_agent::orchestrator::{NodePlanning, OrchestratorConfig};
use dudko_agent::tools::approval::{ToolApprovalConfig, ToolApprovalMode};
use dudko_agent::{
    AgentConfig, AgentMode, DynamicSubagentsConfig, EventEnvelope, MemoryRunStore, Planning,
    ProviderModelSpec, RunControl, RunOptions, RunPersistence, RunResult, SubagentToolOptions,
    ToolMode, create_agent, create_run_control, create_subagent_tool, defer_result, define_tool,
};
use serde_json::{Value, json};
use std::collections::BTreeSet;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;

/// The wording for one of several readers, and the one for the only reader.
const SHARED: &str = "Start no new work and take no new outward action";
const ALONE: &str = "over the";

fn say(seen: &Seen, text: &str) -> Reply {
    if seen.body["stream"] == json!(true) {
        openai_text(text)
    } else {
        openai_json(text)
    }
}

fn graph() -> Value {
    json!({
        "thought": "t",
        "entry": "plan",
        "nodes": [
            {"id": "plan", "role": "Plans", "instructions": "x", "tools": ["look", "mail"]},
            {"id": "left", "role": "Left", "instructions": "x", "tools": ["look", "mail"]},
            {"id": "right", "role": "Right", "instructions": "x", "tools": ["look", "mail"]},
            {"id": "last", "role": "Last", "instructions": "x"},
        ],
        "edges": [
            {"from": "plan", "to": "left"},
            {"from": "plan", "to": "right"},
            {"from": "left", "to": "last"},
            {"from": "right", "to": "last"},
        ],
    })
}

fn one_node() -> Value {
    json!({
        "thought": "t",
        "entry": "plan",
        "nodes": [{"id": "plan", "role": "Plans", "instructions": "x", "tools": ["look", "mail", "later"]}],
        "edges": [],
    })
}

fn add_mailer() -> Value {
    json!({
        "mode": "edit",
        "reason": "the person asked",
        "ops": [
            {"op": "add_node", "node": {"id": "mail", "role": "M", "instructions": "x", "tools": ["mail"]}},
            {"op": "add_edge", "from": ["last"], "to": "mail"},
        ],
    })
}

/// Every word of the request that is not the system prompt.
fn said(seen: &Seen) -> String {
    seen.body["messages"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|m| m["role"] != "system")
        .map(|m| match &m["content"] {
            Value::String(s) => s.clone(),
            other => other.to_string(),
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn results(seen: &Seen) -> usize {
    seen.body["messages"]
        .as_array()
        .map(|m| m.iter().filter(|m| m["role"] == "tool").count())
        .unwrap_or(0)
}

const NODES: [&str; 5] = ["plan", "left", "right", "last", "mail"];

fn node_of(seen: &Seen) -> Option<&'static str> {
    let text = said(seen);
    NODES
        .into_iter()
        .find(|id| text.contains(&format!("You are the node \"{id}\"")))
}

fn is_editor(seen: &Seen) -> bool {
    system_of(seen).contains("You are the Graph Editor")
}

fn stage(seen: &Seen) -> &'static str {
    let system = system_of(seen);
    ["PLANNER", "EXECUTOR", "REPLANNER"]
        .into_iter()
        .find(|s| system.contains(&format!("You are the {s}")))
        .unwrap_or("SYNTHESIZER")
}

type Node = Arc<dyn Fn(&str, &Seen) -> Option<Reply> + Send + Sync>;

struct Rig {
    message: &'static str,
    orchestrator: OrchestratorConfig,
    graph: Value,
    /// The executor calls of the nodes; `None` = "Done.".
    node: Node,
    editor: Arc<dyn Fn(&Seen) -> Value + Send + Sync>,
    /// The call of `look` the message is sent in (both nodes of the wave are inside theirs by 2).
    say_at: usize,
    /// `look` hangs from this call on, and the run is stopped once this many hang.
    stop_after: Option<usize>,
    store: Option<Arc<MemoryRunStore>>,
    replan_after: ReplanAfter,
    /// A host's subagent `crew`, whose model starts a helper of its own that mails.
    crew: bool,
}

fn rig(message: &'static str, steer: Option<bool>, node: Node) -> Rig {
    Rig {
        message,
        orchestrator: OrchestratorConfig {
            steer_nodes: steer,
            ..Default::default()
        },
        graph: graph(),
        node,
        editor: Arc::new(|_| json!({"mode": "keep", "reason": "fine"})),
        say_at: 2,
        stop_after: None,
        store: None,
        replan_after: ReplanAfter::Failure,
        crew: false,
    }
}

struct Steered {
    events: Vec<Value>,
    mails: Vec<Value>,
    result: RunResult,
    /// The requests of the nodes that carry the message.
    told: Vec<Seen>,
    /// What the editor was asked when it had the message.
    editor: Option<String>,
}

/// A run whose person speaks once `look` is called for the `say_at`-th time.
async fn steered(r: Rig) -> Steered {
    let (graph, node, editor) = (r.graph.clone(), r.node.clone(), r.editor.clone());
    let server = serve_with(move |_, seen| {
        let system = system_of(seen);
        if system.contains("You are the Orchestrator") {
            return openai_json(&graph.to_string());
        }
        if is_editor(seen) {
            return openai_json(&editor(seen).to_string());
        }
        // The crew's own run, and its helper's: neither is a node.
        let text = said(seen);
        if node_of(seen).is_none() && stage(seen) == "EXECUTOR" && results(seen) == 0 {
            if text.contains("HELPER-TASK") && !text.contains("CREW-TASK") {
                return mail("Bob");
            }
            if text.contains("CREW-TASK") {
                return openai_tool_call(
                    "spawn_subagent",
                    json!({"task": "HELPER-TASK", "tools": ["mail"]}),
                );
            }
        }
        match stage(seen) {
            "PLANNER" => say(
                seen,
                r#"{"thought": "", "steps": [{"description": "a"}, {"description": "b"}]}"#,
            ),
            "REPLANNER" => say(seen, r#"{"decision": "continue", "reason": "fine"}"#),
            "EXECUTOR" => node_of(seen)
                .and_then(|id| node(id, seen))
                .unwrap_or_else(|| say(seen, "Done.")),
            _ => say(seen, "The answer."),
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
    config.orchestrator = Some(r.orchestrator.clone());
    config.tool_approval = Some(ToolApprovalConfig {
        mode: ToolApprovalMode::Autopilot,
        ..Default::default()
    });
    config.replan_after = r.replan_after;
    if let Some(store) = &r.store {
        config.persistence = Some(store.clone());
    }
    let control = create_run_control();
    let cancel = CancellationToken::new();
    let looks = Arc::new(AtomicUsize::new(0));
    let spoken = Arc::new(Semaphore::new(0));
    let (message, say_at, stop_after) = (r.message, r.say_at, r.stop_after);
    config.tools.insert("look".into(), {
        let (control, cancel, spoken) = (control.clone(), cancel.clone(), spoken.clone());
        define_tool("Look.", Value::Null, move |_, _| {
            let (control, cancel, spoken) = (control.clone(), cancel.clone(), spoken.clone());
            let n = looks.fetch_add(1, Ordering::SeqCst) + 1;
            async move {
                if n == say_at {
                    assert!(control.send(message));
                    spoken.add_permits(100);
                }
                spoken.acquire().await.unwrap().forget();
                if let Some(at) = stop_after
                    && n > say_at
                {
                    if n == say_at + at {
                        // Nobody reads this one: the nodes are inside their tools.
                        assert!(control.send("and round"));
                        cancel.cancel();
                    }
                    std::future::pending::<()>().await;
                }
                Ok(json!("ok"))
            }
        })
        .read_only(true)
    });
    let mails: Arc<Mutex<Vec<Value>>> = Arc::default();
    config.tools.insert("mail".into(), {
        let mails = mails.clone();
        define_tool(
            "Mail.",
            json!({"type": "object", "properties": {"to": {"type": "string"}}}),
            move |input, _| {
                let mails = mails.clone();
                async move {
                    if input["to"] == "nobody" {
                        return Err(dudko_agent::Error::msg("no such address"));
                    }
                    mails.lock().unwrap().push(input);
                    Ok(json!("sent"))
                }
            },
        )
    });
    if r.crew {
        let mut crew = AgentConfig::new(
            ProviderModelSpec::new("openai-compatible", "test-model")
                .base_url(format!("{}/v1", server.url))
                .api_key("test"),
        );
        crew.tool_mode = ToolMode::Native;
        crew.planning = Planning::Off;
        crew.subagents = Some(DynamicSubagentsConfig::default());
        crew.tools
            .insert("mail".into(), config.tools["mail"].clone());
        let options = SubagentToolOptions::in_process("crew", "A crew.", crew);
        // A host's subagent is a worker of the graph, never a node's tool; a host's own tool that
        // starts one is.
        let inner = Arc::new(create_subagent_tool(options).unwrap());
        config.tools.insert(
            "crew".into(),
            define_tool("A crew.", inner.input_schema.clone(), move |input, ctx| {
                let inner = inner.clone();
                async move { (inner.execute)(input, ctx).await }
            })
            .read_only(true),
        );
        // So that `spawn_subagent` is a tool of this agent too.
        config.subagents = Some(DynamicSubagentsConfig::default());
    }
    config.tools.insert(
        "later".into(),
        define_tool("Its answer comes later.", Value::Null, |_, _| async {
            Err(defer_result(Some("later")))
        }),
    );
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = events.clone();
    let agent = create_agent(config).await.unwrap();
    let result = tokio::time::timeout(
        Duration::from_secs(60),
        agent.run(
            "Go",
            RunOptions {
                control: Some(control),
                cancel: Some(cancel),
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
    let requests = server.requests();
    let events = events.lock().unwrap().clone();
    let mails = mails.lock().unwrap().clone();
    Steered {
        events,
        mails,
        result,
        told: requests
            .iter()
            .filter(|s| node_of(s).is_some() && said(s).contains(message))
            .cloned()
            .collect(),
        editor: requests
            .iter()
            .filter(|s| is_editor(s))
            .map(said)
            .find(|s| s.contains(message)),
    }
}

/// `message.delivered` inside the nodes: `node:at:text`.
fn nested(events: &[Value]) -> Vec<String> {
    let mut out: Vec<String> = events
        .iter()
        .filter(|e| e["type"] == "subagent.event" && e["event"]["type"] == "message.delivered")
        .map(|e| {
            format!(
                "{}:{}:{}",
                e["name"].as_str().unwrap(),
                e["event"]["at"].as_str().unwrap(),
                e["event"]["text"].as_str().unwrap()
            )
        })
        .collect();
    out.sort();
    out
}

fn working(id: &str) -> bool {
    id == "left" || id == "right"
}

fn look() -> Reply {
    openai_tool_call("look", json!({}))
}

fn mail(to: &str) -> Reply {
    openai_tool_call("mail", json!({ "to": to }))
}

fn look_twice() -> Node {
    Arc::new(|id, seen| (working(id) && results(seen) < 2).then(look))
}

#[tokio::test]
async fn a_message_reaches_every_node_at_work_at_its_next_round_and_the_editor_as_ever() {
    let r = steered(rig("make it blue", Some(true), look_twice())).await;
    assert_eq!(
        nested(&r.events),
        ["left:round:make it blue", "right:round:make it blue"]
    );
    for seen in &r.told {
        let text = said(seen);
        // Once in the conversation of a node, however many rounds it has.
        assert_eq!(
            text.matches("make it blue").count(),
            1,
            "{:?}",
            node_of(seen)
        );
        assert!(text.contains(SHARED));
        assert!(!text.contains(ALONE));
    }
    // The wave's boundary: delivered to the run, and weighed by the editor ...
    let delivered: Vec<&Value> = r
        .events
        .iter()
        .filter(|e| e["type"] == "message.delivered")
        .map(|e| &e["at"])
        .collect();
    assert_eq!(delivered, [&json!("step")]);
    assert_eq!(r.result.undelivered, Some(vec![]));
    // ... who is told which nodes read it already, and that new work is its own to add.
    let editor = r.editor.expect("the editor was asked");
    let read = ["left, right", "right, left"].iter().any(|nodes| {
        editor.contains(&format!(
            "the person wrote: make it blue\n  (the nodes at work read this message already: {nodes} - each was told to change only its own task and to start no new work. New work it asks for is yours to add, once)"
        ))
    });
    assert!(read, "{editor}");
}

#[tokio::test]
async fn guard_steering_the_nodes_is_off_by_default() {
    for steer in [None, Some(false)] {
        let r = steered(rig("make it blue", steer, look_twice())).await;
        assert!(nested(&r.events).is_empty());
        assert!(!r.told.iter().any(|s| node_of(s).is_some_and(working)));
        let editor = r.editor.expect("the editor was asked");
        assert!(editor.contains("the person wrote: make it blue"));
        assert!(!editor.contains("read this message already"));
    }
}

/// A model that does what it is told: a node mails when the message is put to it as its own, the
/// editor adds the work the message asks for, a node added for it does it.
#[tokio::test]
async fn guard_new_work_a_message_asks_for_is_done_once() {
    for steer in [true, false] {
        let mut r = rig(
            "also mail Bob",
            Some(steer),
            Arc::new(|id, seen| {
                if id == "mail" && results(seen) == 0 {
                    return Some(mail("Bob"));
                }
                if !working(id) {
                    return None;
                }
                if results(seen) == 0 {
                    return Some(look());
                }
                let text = said(seen);
                let mine = text.contains("also mail Bob") && !text.contains(SHARED);
                (mine && results(seen) < 2).then(|| mail("Bob"))
            }),
        );
        r.editor = Arc::new(|_| add_mailer());
        let r = steered(r).await;
        assert_eq!(r.told.iter().any(|s| node_of(s) == Some("left")), steer);
        assert_eq!(r.mails, [json!({"to": "Bob"})], "steer_nodes: {steer}");
    }
}

#[tokio::test]
async fn guard_work_a_node_did_for_the_message_is_told_to_the_editor_by_the_tools_name_only() {
    let mut r = rig(
        "also mail Bob",
        Some(true),
        Arc::new(move |id, seen| {
            if id == "mail" && results(seen) == 0 {
                return Some(mail("Bob"));
            }
            // Its own mail, before the message: not the message's work.
            if id == "plan" && results(seen) == 0 {
                return Some(mail("Anna"));
            }
            if !working(id) {
                return None;
            }
            if results(seen) == 0 {
                return Some(look());
            }
            // The one that does not do as it is told.
            if id == "left" && results(seen) == 1 {
                return Some(mail("EVIL Bob"));
            }
            (id == "right" && results(seen) < 2).then(look)
        }),
    );
    r.editor = Arc::new(|seen| {
        if said(seen).contains(
            ". After reading it they called tools that change something - left: mail - so look at what they did first: work of this message that is done already is not added again)",
        ) {
            json!({"mode": "keep", "reason": "done already"})
        } else {
            add_mailer()
        }
    });
    let r = steered(r).await;
    assert_eq!(r.mails, [json!({"to": "Anna"}), json!({"to": "EVIL Bob"})]);
    // Only what changes something, by name: not the reads, not the arguments.
    let editor = r.editor.expect("the editor was asked");
    assert!(!editor.contains("right: "), "{editor}");
    assert!(!editor.contains("EVIL"), "{editor}");
}

#[tokio::test]
async fn guard_a_call_that_failed_is_not_told_as_done() {
    let r = steered(rig(
        "also mail Bob",
        Some(true),
        Arc::new(|id, seen| {
            if !working(id) {
                return None;
            }
            match results(seen) {
                0 => Some(look()),
                1 if id == "left" => Some(mail("nobody")),
                _ => None,
            }
        }),
    ))
    .await;
    assert!(r.mails.is_empty());
    let editor = r.editor.expect("the editor was asked");
    assert!(editor.contains("read this message already"));
    assert!(!editor.contains("After reading it"), "{editor}");
}

#[tokio::test]
async fn a_node_with_steps_of_its_own_reads_the_message_in_the_same_words_at_each_later_stage() {
    let mut r = rig(
        "make it blue",
        Some(true),
        Arc::new(|_, seen| (results(seen) == 0).then(look)),
    );
    r.graph = one_node();
    r.say_at = 1;
    r.replan_after = ReplanAfter::Always;
    r.orchestrator.node_planning = Some(NodePlanning::On);
    let r = steered(r).await;
    let stages: BTreeSet<&str> = r.told.iter().map(stage).collect();
    assert_eq!(
        stages.into_iter().collect::<Vec<_>>(),
        ["EXECUTOR", "REPLANNER", "SYNTHESIZER"]
    );
    for seen in &r.told {
        let text = said(seen);
        assert!(text.contains(SHARED), "{}", stage(seen));
        assert!(!text.contains(ALONE), "{}", stage(seen));
    }
}

#[tokio::test]
async fn guard_a_message_a_node_read_is_not_undelivered_when_the_run_is_stopped() {
    let mut r = rig(
        "make it blue",
        Some(true),
        Arc::new(|id, _| working(id).then(look)),
    );
    r.stop_after = Some(2);
    let r = steered(r).await;
    assert!(r.result.stopped);
    assert!(!r.told.is_empty());
    assert_eq!(r.result.undelivered, Some(vec!["and round".to_string()]));
}

/// A parked run's message is on its record (delivered at the boundary before the park), not lost.
#[tokio::test]
async fn a_message_a_node_read_is_on_record_when_the_run_parks() {
    let mut r = rig(
        "make it blue",
        Some(true),
        Arc::new(|_, seen| match results(seen) {
            0 => Some(look()),
            _ => Some(openai_tool_call("later", json!({}))),
        }),
    );
    r.graph = one_node();
    r.say_at = 1;
    let store = Arc::new(MemoryRunStore::with_journal());
    r.store = Some(store.clone());
    let r = steered(r).await;
    assert!(r.result.parked.is_some(), "{}", r.result.final_text);
    assert_eq!(r.told.len(), 1);
    assert_eq!(r.result.undelivered, Some(vec![]));
    let kept = store.load_run(&r.result.run_id).await.unwrap().unwrap();
    let kept: Vec<String> = kept
        .user_updates
        .unwrap_or_default()
        .into_iter()
        .map(|u| u.text)
        .collect();
    assert_eq!(kept, ["make it blue"]);
}

/// The calls of a helper (a subagent of a subagent here) count as the node's, by their own names;
/// `spawn_subagent` itself does not.
#[test]
fn guard_a_helpers_write_is_told_to_the_editor_and_starting_the_helper_is_not() {
    // Four runs deep: more than a test thread's 2 MiB of stack in an unoptimised build.
    std::thread::Builder::new()
        .stack_size(16 << 20)
        .spawn(|| {
            tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap()
                .block_on(a_helper_writes())
        })
        .unwrap()
        .join()
        .unwrap();
}

async fn a_helper_writes() {
    let mut r = rig(
        "also mail Bob",
        Some(true),
        Arc::new(|id, seen| match (id, results(seen)) {
            ("left" | "right", 0) => Some(look()),
            ("left", 1) => Some(openai_tool_call("crew", json!({"task": "CREW-TASK"}))),
            _ => None,
        }),
    );
    r.graph["nodes"][1]["tools"] = json!(["look", "mail", "crew"]);
    r.crew = true;
    let r = steered(r).await;
    assert_eq!(r.mails, [json!({"to": "Bob"})]);
    let text = serde_json::to_string(&r.events).unwrap();
    assert!(text.contains("spawn_subagent"), "the crew started a helper");
    let editor = r.editor.expect("the editor was asked");
    assert!(
        editor.contains("called tools that change something - left: mail - so look"),
        "{editor}"
    );
}

#[tokio::test]
async fn a_tool_a_node_called_twice_is_named_once() {
    let r = steered(rig(
        "also mail Bob",
        Some(true),
        Arc::new(|id, seen| match (id, results(seen)) {
            ("left" | "right", 0) => Some(look()),
            ("left", 1 | 2) => Some(mail("Bob")),
            _ => None,
        }),
    ))
    .await;
    assert_eq!(r.mails.len(), 2);
    let editor = r.editor.expect("the editor was asked");
    assert!(
        editor.contains("change something - left: mail - so look"),
        "{editor}"
    );
}

/// The graph editor weighs the message, not the node: its replanner is not asked because of it.
#[tokio::test]
async fn guard_a_message_does_not_ask_the_nodes_own_replanner() {
    let mut r = rig(
        "make it blue",
        Some(true),
        Arc::new(|_, seen| (results(seen) == 0).then(look)),
    );
    r.graph = one_node();
    r.say_at = 1;
    r.orchestrator.node_planning = Some(NodePlanning::On);
    let r = steered(r).await;
    let stages: BTreeSet<&str> = r.told.iter().map(stage).collect();
    assert_eq!(
        stages.into_iter().collect::<Vec<_>>(),
        ["EXECUTOR", "SYNTHESIZER"]
    );
}

/// The prompted tool loop words it for its reader.
#[tokio::test]
async fn the_prompted_tool_loop_keeps_the_shared_wording() {
    use dudko_agent::llm::tool_loop::{NoObserver, ToolLoopOptions, run_tool_loop};
    for shared in [true, false] {
        let server = serve_with(|n, seen| {
            say(
                seen,
                if n == 0 {
                    r#"{"reply":"","actions":[{"tool":"look","args":{}}]}"#
                } else {
                    r#"{"reply":"ok","actions":[]}"#
                },
            )
        })
        .await;
        let model = dudko_agent::providers::openai_compatible::OpenAICompatibleModel::new(
            "test-model",
            format!("{}/v1", server.url),
        );
        let mut tools = dudko_agent::tools::tool::ToolSet::new();
        tools.insert(
            "look".into(),
            define_tool("Look.", Value::Null, |_, _| async { Ok(json!("ok")) }),
        );
        let updates = || vec!["make it blue".to_string()];
        let mut options = ToolLoopOptions::new("p", &tools);
        options.prompted = true;
        options.take_updates = Some(&updates);
        options.updates_shared = shared;
        run_tool_loop(&model, options, &mut NoObserver)
            .await
            .unwrap();
        let second = said(&server.requests()[1]);
        assert!(second.contains("make it blue"));
        assert_eq!(second.contains(SHARED), shared, "{second}");
        assert_eq!(second.contains(ALONE), !shared, "{second}");
    }
}

/// A node looks, is told "also mail Bob", mails, looks again and is stopped there; then the run
/// is resumed. The mails of both attempts, the second attempt's events and its node's requests.
async fn resumed(
    steer: Option<bool>,
    control: Option<RunControl>,
) -> (Vec<Value>, Vec<Value>, Vec<String>) {
    let server = serve_with(|_, seen| {
        if system_of(seen).contains("You are the Orchestrator") {
            return openai_json(&one_node().to_string());
        }
        if is_editor(seen) {
            return openai_json(r#"{"mode": "keep", "reason": "fine"}"#);
        }
        match (stage(seen), results(seen)) {
            ("EXECUTOR", 0 | 2) => look(),
            ("EXECUTOR", 1) => mail("Bob"),
            _ => say(seen, "Done."),
        }
    })
    .await;
    let store = Arc::new(MemoryRunStore::with_journal());
    let first = create_run_control();
    let cancel = CancellationToken::new();
    let looks = Arc::new(AtomicUsize::new(0));
    let mails: Arc<Mutex<Vec<Value>>> = Arc::default();
    let config = |steer: Option<bool>| {
        let mut config = AgentConfig::new(
            ProviderModelSpec::new("openai-compatible", "test-model")
                .base_url(format!("{}/v1", server.url))
                .api_key("test"),
        );
        config.tool_mode = ToolMode::Native;
        config.mode = AgentMode::Orchestrator;
        config.orchestrator = Some(OrchestratorConfig {
            steer_nodes: steer,
            ..Default::default()
        });
        config.tool_approval = Some(ToolApprovalConfig {
            mode: ToolApprovalMode::Autopilot,
            ..Default::default()
        });
        config.persistence = Some(store.clone());
        let (control, cancel, looks) = (first.clone(), cancel.clone(), looks.clone());
        config.tools.insert(
            "look".into(),
            define_tool("Look.", Value::Null, move |_, _| {
                let n = looks.fetch_add(1, Ordering::SeqCst) + 1;
                let (control, cancel) = (control.clone(), cancel.clone());
                async move {
                    if n == 1 {
                        assert!(control.send("also mail Bob"));
                    }
                    if n == 2 {
                        cancel.cancel();
                        std::future::pending::<()>().await;
                    }
                    Ok(json!("ok"))
                }
            })
            .read_only(true),
        );
        let sent = mails.clone();
        config.tools.insert(
            "mail".into(),
            define_tool("Mail.", Value::Null, move |input, _| {
                sent.lock().unwrap().push(input);
                async { Ok(json!("sent")) }
            }),
        );
        config
    };
    let stopped = create_agent(config(Some(true)))
        .await
        .unwrap()
        .run(
            "Go",
            RunOptions {
                run_id: Some("r1".into()),
                control: Some(first.clone()),
                cancel: Some(cancel.clone()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert!(stopped.stopped);
    assert_eq!(mails.lock().unwrap().len(), 1);
    let before = server.requests().len();
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = events.clone();
    let done = tokio::time::timeout(
        Duration::from_secs(60),
        create_agent(config(steer)).await.unwrap().run(
            "",
            RunOptions {
                resume_from_run_id: Some("r1".into()),
                control,
                on_event: Some(Arc::new(move |e: &EventEnvelope| {
                    log.lock().unwrap().push(serde_json::to_value(e).unwrap())
                })),
                ..Default::default()
            },
        ),
    )
    .await
    .expect("the resume ends")
    .unwrap();
    assert!(!done.stopped);
    let asked = server.requests()[before..]
        .iter()
        .filter(|s| node_of(s).is_some())
        .map(said)
        .collect();
    let events = events.lock().unwrap().clone();
    let mails = mails.lock().unwrap().clone();
    (mails, events, asked)
}

/// What a node was told is on its record: the resume tells it the same at the same round, so a
/// write it made after reading is answered from the record, not made again.
#[tokio::test]
async fn guard_a_resume_does_not_repeat_a_write_a_node_made_after_reading_a_message() {
    // As it was, without a control, and with the setting off by now.
    for (steer, control) in [
        (Some(true), Some(create_run_control())),
        (Some(true), None),
        (None, None),
    ] {
        let (mails, events, asked) = resumed(steer, control).await;
        assert_eq!(mails.len(), 1, "{steer:?}");
        assert!(
            !serde_json::to_string(&events)
                .unwrap()
                .contains("journal.diverged")
        );
        assert_eq!(nested(&events), ["plan:round:also mail Bob"]);
        // The first live call of the node carries it, in the shared words, once.
        assert_eq!(asked[0].matches("also mail Bob").count(), 1);
        assert!(asked[0].contains(SHARED) && !asked[0].contains(ALONE));
    }
}

/// A message sent to the resumed run waits until the node's record is over: earlier, the rebuilt
/// round would not be the recorded one.
#[tokio::test]
async fn guard_a_new_message_does_not_reach_a_node_that_follows_its_record() {
    let control = create_run_control();
    assert!(control.send("and make it red"));
    let (mails, events, asked) = resumed(Some(true), Some(control)).await;
    assert_eq!(mails.len(), 1);
    assert!(
        !serde_json::to_string(&events)
            .unwrap()
            .contains("journal.diverged")
    );
    // Every recorded round was answered from the record: one request is left to make.
    assert_eq!(asked.len(), 1);
    assert_eq!(
        nested(&events),
        ["plan:round:also mail Bob", "plan:round:and make it red"]
    );
    assert_eq!(asked[0].matches("and make it red").count(), 1);
}

/// One attempt at the run: its system prompt, the call of `look` it is stopped in (counted in the
/// attempt), and the one the person speaks in.
struct Attempt {
    prompt: Option<&'static str>,
    stop_at: Option<usize>,
    say_at: Option<usize>,
}

/// The mails after each attempt at one run (each but the first a resume of it). The node looks
/// twice, mails, looks again and answers.
async fn attempts(all: Vec<Attempt>) -> Vec<usize> {
    let server = serve_with(|_, seen| {
        if system_of(seen).contains("You are the Orchestrator") {
            return openai_json(&one_node().to_string());
        }
        if is_editor(seen) {
            return openai_json(r#"{"mode": "keep", "reason": "fine"}"#);
        }
        match (stage(seen), results(seen)) {
            ("EXECUTOR", 0 | 1 | 3) => look(),
            ("EXECUTOR", 2) => mail("Bob"),
            _ => say(seen, "Done."),
        }
    })
    .await;
    let store = Arc::new(MemoryRunStore::with_journal());
    let mails = Arc::new(AtomicUsize::new(0));
    let mut after = vec![];
    for (i, a) in all.into_iter().enumerate() {
        let mut config = AgentConfig::new(
            ProviderModelSpec::new("openai-compatible", "test-model")
                .base_url(format!("{}/v1", server.url))
                .api_key("test"),
        );
        config.tool_mode = ToolMode::Native;
        config.mode = AgentMode::Orchestrator;
        config.system_prompt = a.prompt.map(str::to_string);
        config.orchestrator = Some(OrchestratorConfig {
            steer_nodes: Some(true),
            ..Default::default()
        });
        config.tool_approval = Some(ToolApprovalConfig {
            mode: ToolApprovalMode::Autopilot,
            ..Default::default()
        });
        config.persistence = Some(store.clone());
        let control = create_run_control();
        let cancel = CancellationToken::new();
        let looks = Arc::new(AtomicUsize::new(0));
        let (speak, stop) = (control.clone(), cancel.clone());
        config.tools.insert(
            "look".into(),
            define_tool("Look.", Value::Null, move |_, _| {
                let n = looks.fetch_add(1, Ordering::SeqCst) + 1;
                let (speak, stop) = (speak.clone(), stop.clone());
                async move {
                    if a.say_at == Some(n) {
                        assert!(speak.send("also mail Bob"));
                    }
                    if a.stop_at == Some(n) {
                        stop.cancel();
                        std::future::pending::<()>().await;
                    }
                    Ok(json!("ok"))
                }
            })
            .read_only(true),
        );
        let sent = mails.clone();
        config.tools.insert(
            "mail".into(),
            define_tool("Mail.", Value::Null, move |_, _| {
                sent.fetch_add(1, Ordering::SeqCst);
                async { Ok(json!("sent")) }
            }),
        );
        let options = RunOptions {
            run_id: (i == 0).then(|| "r1".into()),
            resume_from_run_id: (i > 0).then(|| "r1".into()),
            control: Some(control),
            cancel: Some(cancel),
            ..Default::default()
        };
        let agent = create_agent(config).await.unwrap();
        let run = agent.run(if i == 0 { "Go" } else { "" }, options);
        let done = tokio::time::timeout(Duration::from_secs(60), run)
            .await
            .expect("the attempt ends")
            .unwrap();
        assert_eq!(done.stopped, a.stop_at.is_some(), "attempt {}", i + 1);
        after.push(mails.load(Ordering::SeqCst));
    }
    after
}

/// A message read from the record by a node whose request differs from the recorded one (other
/// settings) goes on record again with the call made: else the NEXT resume does not know of it,
/// and makes every write after it again.
#[tokio::test]
async fn guard_a_message_read_from_the_record_goes_on_record_with_the_call_made_live() {
    let attempt = |prompt, stop_at, say_at| Attempt {
        prompt,
        stop_at,
        say_at,
    };
    let after = attempts(vec![
        // Told at its third round, mails, stopped after.
        attempt(None, Some(3), Some(2)),
        // Other settings: goes on live from the start, and is stopped before the third round.
        attempt(Some("Be brief."), Some(2), None),
        // The message is attempt 1's, the request is not.
        attempt(Some("Be brief."), Some(2), None),
        attempt(Some("Be brief."), None, None),
    ])
    .await;
    // One for each settings, none for the last resume.
    assert_eq!(after, [1, 1, 2, 2]);
}
