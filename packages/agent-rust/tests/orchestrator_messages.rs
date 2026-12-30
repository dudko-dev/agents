//! The person's messages and the graph editor (`orchestrator.revise_on`): decided first, then
//! delivered. A message leaves the queue only with the editor's decision, once the checkpoint that
//! holds it is written. The browser core's cases (`tests/orchestrator.test.ts`, "messages: ..."),
//! against a scripted OpenAI-compatible endpoint on loopback, and what only this core has: a graph
//! node that parks the run, and the call journal of a graph.

mod common;

use async_trait::async_trait;
use common::{Reply, Seen, openai_json, openai_text, openai_tool_call, serve_with, system_of};
use dudko_agent::agent::RunJournal;
use dudko_agent::orchestrator::{GraphEditTrigger, OrchestratorConfig};
use dudko_agent::tools::approval::{ToolApprovalConfig, ToolApprovalDecision, ToolApprovalMode};
use dudko_agent::{
    AgentConfig, AgentMode, ContextStore, EventEnvelope, MemoryRunStore, MemoryStore,
    PageContextConfig, Planning, ProviderModelSpec, RunControl, RunOptions, RunPersistence,
    RunResult, RunSnapshot, SubagentToolOptions, Synthesize, ToolMode, create_agent,
    create_run_control, create_subagent_tool, defer_result, define_tool,
};
use futures::FutureExt;
use futures::future::BoxFuture;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio_util::sync::CancellationToken;

const SAID: &str = "make it blue";

fn node(id: &str, tools: &[&str]) -> Value {
    json!({"id": id, "role": id, "instructions": format!("Do {id}."), "tools": tools})
}

/// `build`, then `ship`; `build` has the tools named.
fn build(tools: &[&str]) -> Value {
    json!({
        "thought": "Build, then ship.",
        "entry": "build",
        "nodes": [node("build", tools), node("ship", &[])],
        "edges": [{"from": "build", "to": "ship"}],
    })
}

fn keep() -> Value {
    json!({"mode": "keep", "reason": "fine"})
}

fn fixer(tools: &[&str]) -> Value {
    json!({
        "mode": "edit",
        "reason": "fix it first",
        "ops": [
            {"op": "add_node", "node": node("fixer", tools)},
            {"op": "add_edge", "from": ["fixer"], "to": "ship"},
            {"op": "enqueue", "id": "fixer", "from": ["build"]},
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

/// Who a request is for: `orchestrator`, `editor`, `node:<id>` or `answer`.
fn call_of(seen: &Seen) -> String {
    let system = system_of(seen);
    if system.contains("You are the Orchestrator") {
        return "orchestrator".into();
    }
    if system.contains("You are the Graph Editor") {
        return "editor".into();
    }
    let text = said(seen);
    match text.split("You are the node \"").nth(1) {
        Some(rest) => format!("node:{}", rest.split('"').next().unwrap()),
        None => "answer".into(),
    }
}

/// What the test can reach while the run goes.
#[derive(Clone)]
struct Hand {
    control: RunControl,
    cancel: CancellationToken,
    events: Arc<Mutex<Vec<Value>>>,
}

impl Hand {
    fn delivered(&self) -> usize {
        of(&self.events.lock().unwrap(), "message.delivered").len()
    }
}

fn of(events: &[Value], kind: &str) -> Vec<Value> {
    events
        .iter()
        .filter(|e| e["type"] == kind)
        .cloned()
        .collect()
}

/// The editor's `n`-th answer (1, 2, ...); `None`: its call fails.
type Editor = Arc<dyn Fn(usize, &Hand) -> Option<Value> + Send + Sync>;
/// What a node answers; `None`: "<node> done.".
type NodeReply = Arc<dyn Fn(&str, &Seen, &Hand) -> Option<Reply> + Send + Sync>;
type OnWrite = Arc<dyn Fn(Value, Hand) -> BoxFuture<'static, ()> + Send + Sync>;
type OnEvent = Arc<dyn Fn(&Value, &Hand) + Send + Sync>;

/// A store that keeps every checkpoint, and lets the test act while one is written.
#[derive(Default)]
struct Store {
    inner: MemoryRunStore,
    started: Mutex<Value>,
    writes: Mutex<Vec<Value>>,
    acting: Mutex<Option<(OnWrite, Hand)>>,
}

impl Store {
    fn journaled() -> Arc<Self> {
        Arc::new(Store {
            inner: MemoryRunStore::with_journal(),
            ..Default::default()
        })
    }
}

#[async_trait]
impl RunPersistence for Store {
    async fn on_run_start(&self, s: &RunSnapshot) -> dudko_agent::Result<()> {
        *self.started.lock().unwrap() = s.to_json();
        self.inner.on_run_start(s).await
    }
    async fn on_step_complete(&self, s: &RunSnapshot) -> dudko_agent::Result<()> {
        self.writes.lock().unwrap().push(s.to_json());
        let acting = self.acting.lock().unwrap().clone();
        if let Some((act, hand)) = acting {
            act(s.to_json(), hand).await;
        }
        self.inner.on_step_complete(s).await
    }
    async fn on_run_complete(&self, s: &RunSnapshot) -> dudko_agent::Result<()> {
        self.inner.on_run_complete(s).await
    }
    async fn load_run(&self, id: &str) -> dudko_agent::Result<Option<RunSnapshot>> {
        self.inner.load_run(id).await
    }
    fn journal(&self) -> Option<Arc<dyn RunJournal>> {
        self.inner.journal()
    }
}

#[derive(Clone)]
struct Talk {
    graph: Value,
    /// The message is sent as this node first works.
    during: Option<&'static str>,
    editor: Editor,
    node: NodeReply,
    on_write: Option<OnWrite>,
    on_event: Option<OnEvent>,
    orchestrator: OrchestratorConfig,
    synthesize: Synthesize,
    approval: ToolApprovalConfig,
    store: Arc<Store>,
    persisted: bool,
    /// Run without the host's control.
    alone: bool,
    memory: Option<Arc<MemoryStore>>,
    /// A resume of the run on record in `store`, given what the stopped one left undelivered.
    resume: bool,
    say: Vec<String>,
    answers: Option<HashMap<String, Value>>,
    /// A store of the test's own in place of `store`, and what stops the run.
    host: Option<(Arc<dyn RunPersistence>, CancellationToken)>,
}

impl Default for Talk {
    fn default() -> Self {
        Talk {
            graph: build(&[]),
            during: Some("build"),
            editor: Arc::new(|_, _| Some(keep())),
            node: Arc::new(|_, _, _| None),
            on_write: None,
            on_event: None,
            orchestrator: OrchestratorConfig::default(),
            synthesize: Synthesize::On,
            approval: ToolApprovalConfig {
                mode: ToolApprovalMode::Autopilot,
                ..Default::default()
            },
            store: Arc::default(),
            persisted: true,
            alone: false,
            memory: None,
            resume: false,
            say: vec![],
            answers: None,
            host: None,
        }
    }
}

struct Told {
    requests: Vec<Seen>,
    calls: Vec<String>,
    events: Vec<Value>,
    result: RunResult,
    delivered: Vec<String>,
}

impl Told {
    fn undelivered(&self) -> Vec<String> {
        self.result.undelivered.clone().unwrap_or_default()
    }
    /// How many of the editor's calls were told `text`.
    fn editors(&self, text: &str) -> usize {
        self.requests
            .iter()
            .filter(|r| {
                call_of(r) == "editor" && said(r).contains(&format!("the person wrote: {text}"))
            })
            .count()
    }
    fn count(&self, call: &str) -> usize {
        self.calls.iter().filter(|c| *c == call).count()
    }
}

const RUN: &str = "r1";

async fn talk(t: Talk) -> Told {
    let hand = Hand {
        control: create_run_control(),
        cancel: t.host.as_ref().map(|h| h.1.clone()).unwrap_or_default(),
        events: Arc::default(),
    };
    let (asked, sent) = (AtomicUsize::new(0), AtomicUsize::new(0));
    let server = {
        let (hand, t) = (hand.clone(), t.clone());
        serve_with(move |_, seen| {
            let reply = |text: &str| {
                if seen.body["stream"] == json!(true) {
                    openai_text(text)
                } else {
                    openai_json(text)
                }
            };
            let call = call_of(seen);
            match call.as_str() {
                "orchestrator" => return openai_json(&t.graph.to_string()),
                "editor" => {
                    let n = asked.fetch_add(1, Ordering::SeqCst) + 1;
                    return match (t.editor)(n, &hand) {
                        Some(answer) => openai_json(&answer.to_string()),
                        None => Reply::json(401, json!({"error": {"message": "down"}})),
                    };
                }
                _ => {}
            }
            let Some(id) = call.strip_prefix("node:") else {
                return reply("The answer.");
            };
            if t.during == Some(id) && sent.fetch_add(1, Ordering::SeqCst) == 0 {
                assert!(hand.control.send(SAID));
            }
            (t.node)(id, seen, &hand).unwrap_or_else(|| reply(&format!("{id} done.")))
        })
        .await
    };
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", server.url))
            .api_key("test"),
    );
    config.tool_mode = ToolMode::Native;
    config.mode = AgentMode::Orchestrator;
    config.synthesize = t.synthesize;
    config.orchestrator = Some(t.orchestrator.clone());
    config.tool_approval = Some(t.approval.clone());
    if t.persisted {
        config.persistence = Some(t.store.clone());
    }
    config.page_context = Some(PageContextConfig {
        exclude: Some(vec!["token".into()]),
        ..Default::default()
    });
    if let Some((host, _)) = &t.host {
        config.persistence = Some(host.clone());
    }
    if let Some(memory) = &t.memory {
        config.memory = Some(memory.clone());
    }
    config.tools.insert(
        "mail".into(),
        define_tool("Mail.", Value::Null, |_, _| async { Ok(json!("sent")) }),
    );
    let later = define_tool("Its answer comes later.", Value::Null, |_, _| async {
        Err(defer_result(Some("later")))
    });
    config.tools.insert("later".into(), later.clone());
    // A worker the host defined: a node may name it.
    let mut crew = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", server.url))
            .api_key("test"),
    );
    crew.tool_mode = ToolMode::Native;
    crew.planning = Planning::Off;
    crew.synthesize = Synthesize::Off;
    crew.tools.insert("later".into(), later);
    config.tools.insert(
        "crew".into(),
        create_subagent_tool(SubagentToolOptions::in_process("crew", "A crew.", crew)).unwrap(),
    );
    *t.store.acting.lock().unwrap() = t.on_write.clone().map(|act| (act, hand.clone()));
    for text in &t.say {
        hand.control.send(text);
    }
    let on_event = {
        let (hand, act) = (hand.clone(), t.on_event.clone());
        Arc::new(move |e: &EventEnvelope| {
            let e = serde_json::to_value(e).unwrap();
            hand.events.lock().unwrap().push(e.clone());
            if let Some(act) = &act {
                act(&e, &hand);
            }
        })
    };
    let agent = create_agent(config).await.unwrap();
    let options = RunOptions {
        run_id: (!t.resume).then(|| RUN.to_string()),
        resume_from_run_id: t.resume.then(|| RUN.to_string()),
        answers: t.answers.clone(),
        control: (!t.alone).then(|| hand.control.clone()),
        cancel: Some(hand.cancel.clone()),
        on_event: Some(on_event),
        ..Default::default()
    };
    let input = if t.resume { "" } else { "Build it." };
    let result = tokio::time::timeout(Duration::from_secs(60), agent.run(input, options))
        .await
        .expect("the run ends")
        .unwrap();
    let requests = server.requests();
    let events = hand.events.lock().unwrap().clone();
    Told {
        calls: requests.iter().map(call_of).collect(),
        delivered: of(&events, "message.delivered")
            .iter()
            .map(|e| {
                format!(
                    "{}:{}",
                    e["at"].as_str().unwrap(),
                    e["text"].as_str().unwrap()
                )
            })
            .collect(),
        requests,
        events,
        result,
    }
}

/// The run on record in `store`, resumed: given what the first one left undelivered.
fn again(store: &Arc<Store>, first: &Told) -> Talk {
    Talk {
        during: None,
        store: store.clone(),
        resume: true,
        say: first.undelivered(),
        ..Default::default()
    }
}

/// `answers` for everything the run waits for.
fn answers(first: &Told, answer: Value) -> Option<HashMap<String, Value>> {
    let parked = first.result.parked.as_ref().expect("the run parked");
    Some(
        parked
            .items
            .iter()
            .map(|i| (i.id().to_string(), answer.clone()))
            .collect(),
    )
}

fn on_record(store: &Store) -> Value {
    store.inner.get(RUN).unwrap()
}

/// Whether a checkpoint has a message the run took (not one that still waits).
fn taken(s: &Value) -> bool {
    let count = |v: &Value| v.as_array().map_or(0, Vec::len);
    count(&s["userUpdates"]) > count(&s["orchestrator"]["queued"])
}

/// `n` nodes in a row: `build`, `n1`, ...
fn chain(n: usize) -> Value {
    let ids: Vec<String> = (0..n)
        .map(|i| {
            if i == 0 {
                "build".into()
            } else {
                format!("n{i}")
            }
        })
        .collect();
    json!({
        "thought": "t",
        "entry": "build",
        "nodes": ids.iter().map(|id| node(id, &[])).collect::<Vec<_>>(),
        "edges": ids.windows(2).map(|w| json!({"from": w[0], "to": w[1]})).collect::<Vec<_>>(),
    })
}

fn when(kind: &'static str) -> OnEvent {
    Arc::new(move |e, hand| {
        if e["type"] == kind {
            hand.cancel.cancel();
        }
    })
}

/// Stops the run as the editor's `n`-th answer is charged: it is in hand, and not acted on.
fn at_answer(n: usize) -> OnEvent {
    let seen = AtomicUsize::new(0);
    Arc::new(move |e, hand| {
        if e["type"] == "usage"
            && e["phase"] == "replan"
            && seen.fetch_add(1, Ordering::SeqCst) + 1 == n
        {
            hand.cancel.cancel();
        }
    })
}

#[tokio::test]
async fn a_stop_during_the_editors_call_leaves_the_message_undelivered_and_the_resume_asks_the_editor()
 {
    let store: Arc<Store> = Arc::default();
    let first = talk(Talk {
        store: store.clone(),
        editor: Arc::new(|_, hand| {
            hand.cancel.cancel();
            Some(keep())
        }),
        ..Default::default()
    })
    .await;
    assert!(first.result.stopped);
    assert_eq!(first.editors(SAID), 1);
    assert_eq!(first.delivered, [""; 0]);
    assert_eq!(first.undelivered(), [SAID]);
    let at = on_record(&store);
    assert_eq!(at["status"], "cancelled");
    assert_eq!(at["userUpdates"], Value::Null);
    assert_eq!(at["orchestrator"]["wave"], Value::Null, "not passed");
    let second = talk(again(&store, &first)).await;
    assert_eq!(second.editors(SAID), 1);
    assert_eq!(second.calls, ["editor", "node:ship", "answer"]);
    assert_eq!(second.delivered, [format!("step:{SAID}")]);
    assert_eq!(second.undelivered(), [""; 0]);
}

#[tokio::test]
async fn guard_an_answer_in_hand_as_the_run_stops_decides_nothing() {
    for editor in [keep(), fixer(&[])] {
        let store: Arc<Store> = Arc::default();
        let r = talk(Talk {
            store: store.clone(),
            editor: Arc::new(move |_, _| Some(editor.clone())),
            on_event: Some(at_answer(1)),
            ..Default::default()
        })
        .await;
        assert!(r.result.stopped);
        assert_eq!(r.delivered, [""; 0]);
        assert_eq!(r.undelivered(), [SAID]);
        assert_eq!(on_record(&store)["orchestrator"]["wave"], Value::Null);
        assert!(of(&r.events, "orchestrator.edit").is_empty());
    }
}

#[tokio::test]
async fn guard_an_edit_that_waits_for_the_approval_and_is_stopped_decides_nothing_and_a_no_decides()
{
    let ask = |approved: bool, stop_at: Option<&'static str>| {
        talk(Talk {
            editor: Arc::new(|n, _| Some(if n == 1 { fixer(&["mail"]) } else { keep() })),
            on_event: stop_at.map(when),
            approval: ToolApprovalConfig {
                mode: ToolApprovalMode::AskWrites,
                on_request: Some(Arc::new(move |_, _| {
                    async move {
                        Ok(if approved {
                            ToolApprovalDecision::allow()
                        } else {
                            ToolApprovalDecision::deny("not now")
                        })
                    }
                    .boxed()
                })),
                ..Default::default()
            },
            ..Default::default()
        })
    };
    let no = ask(false, None).await;
    assert_eq!(no.editors(SAID), 1);
    assert_eq!(no.delivered, [format!("step:{SAID}")]);
    for stop_at in ["tool.approval-requested", "tool.approval-resolved"] {
        let r = ask(true, Some(stop_at)).await;
        assert!(r.result.stopped, "{stop_at}");
        assert_eq!(r.undelivered(), [SAID], "{stop_at}");
        assert_eq!(r.delivered, [""; 0], "{stop_at}");
        assert_eq!(of(&r.events, "orchestrator.edit").len(), 1, "{stop_at}");
    }
}

#[tokio::test]
async fn an_editor_that_fails_decided_nothing_and_the_next_boundary_asks_again() {
    let store: Arc<Store> = Arc::default();
    let r = talk(Talk {
        store: store.clone(),
        editor: Arc::new(|n, _| (n > 1).then(keep)),
        ..Default::default()
    })
    .await;
    let failed = of(&r.events, "error");
    assert_eq!(failed.iter().filter(|e| e["phase"] == "replan").count(), 1);
    assert_eq!(r.editors(SAID), 2);
    assert_eq!(
        r.calls[r.calls.len() - 4..],
        ["editor", "node:ship", "editor", "answer"]
    );
    assert_eq!(r.delivered, [format!("step:{SAID}")]);
    // The graph went on past the first boundary: a resume replays it and asks at the second only.
    let at = store
        .writes
        .lock()
        .unwrap()
        .iter()
        .find(|s| s["orchestrator"]["visits"].as_array().unwrap().len() == 2)
        .cloned()
        .unwrap();
    store.inner.put(RUN, at);
    let second = talk(again(&store, &r)).await;
    assert_eq!(second.calls, ["editor", "answer"]);
    assert!(said(&second.requests[0]).contains("ship done."));
}

#[tokio::test]
async fn an_editor_that_fails_at_the_last_wave_leaves_the_message_to_the_answer_or_undelivered() {
    let last = |synthesize| {
        talk(Talk {
            during: Some("ship"),
            editor: Arc::new(|_, _| None),
            synthesize,
            ..Default::default()
        })
    };
    let told = last(Synthesize::On).await;
    assert_eq!(told.editors(SAID), 1);
    assert_eq!(told.delivered, [format!("final:{SAID}")]);
    assert!(said(told.requests.last().unwrap()).contains(SAID));
    let alone = last(Synthesize::Off).await;
    assert_eq!(alone.delivered, [""; 0]);
    assert_eq!(alone.undelivered(), [SAID]);
}

#[tokio::test]
async fn with_nobody_to_ask_the_message_is_kept_for_the_answer_else_undelivered() {
    let only = |on: GraphEditTrigger| OrchestratorConfig {
        revise_on: Some(vec![on]),
        ..Default::default()
    };
    let no_edits = OrchestratorConfig {
        max_edits: Some(0),
        ..Default::default()
    };
    for orchestrator in [only(GraphEditTrigger::Failure), no_edits] {
        let ask = |synthesize, store: &Arc<Store>| {
            talk(Talk {
                orchestrator: orchestrator.clone(),
                synthesize,
                store: store.clone(),
                ..Default::default()
            })
        };
        let told = ask(Synthesize::On, &Arc::default()).await;
        assert_eq!(told.count("editor"), 0);
        assert_eq!(told.delivered, [format!("final:{SAID}")]);
        let store: Arc<Store> = Arc::default();
        let alone = ask(Synthesize::Off, &store).await;
        assert_eq!(alone.delivered, [""; 0]);
        assert_eq!(alone.undelivered(), [SAID]);
        assert_eq!(on_record(&store)["orchestrator"]["wave"], json!(2));
    }
    // Asked for another reason, without the message: it is not weighed.
    let other = talk(Talk {
        orchestrator: only(GraphEditTrigger::Wave),
        ..Default::default()
    })
    .await;
    assert_eq!((other.editors(SAID), other.count("editor")), (0, 2));
    assert_eq!(other.delivered, [format!("final:{SAID}")]);
}

#[tokio::test]
async fn guard_delivered_only_once_the_decision_is_on_record_and_the_snapshot_is_written() {
    for (answer, revisions) in [
        (keep(), 0),
        (json!({"mode": "finish", "reason": "enough"}), 1),
        (
            json!({"mode": "edit", "reason": "nothing in it", "ops": []}),
            0,
        ),
        (fixer(&[]), 1),
    ] {
        // What each write held, and how many messages were said to be delivered by its end.
        let writes: Arc<Mutex<Vec<Value>>> = Arc::default();
        let kept = writes.clone();
        let said = answer.clone();
        let r = talk(Talk {
            editor: Arc::new(move |_, _| Some(said.clone())),
            on_write: Some(Arc::new(move |s, hand| {
                let kept = kept.clone();
                async move {
                    if !taken(&s) {
                        return;
                    }
                    tokio::time::sleep(Duration::from_millis(5)).await;
                    let graph = &s["orchestrator"];
                    kept.lock().unwrap().push(json!({
                        "visits": graph["visits"].as_array().unwrap().len(),
                        "wave": graph["wave"],
                        "revisions": graph["revisions"].as_array().unwrap().len(),
                        "userUpdates": s["userUpdates"],
                        "delivered": hand.delivered(),
                    }));
                }
                .boxed()
            })),
            ..Default::default()
        })
        .await;
        assert_eq!(
            writes.lock().unwrap().first(),
            Some(&json!({
                "visits": 1,
                "wave": 1,
                "revisions": revisions,
                "userUpdates": [{"text": SAID, "reconciled": true}],
                "delivered": 0,
            })),
            "{answer}"
        );
        assert_eq!(r.delivered, [format!("step:{SAID}")]);
        assert_eq!(r.undelivered(), [""; 0]);
    }
}

#[tokio::test]
async fn a_stop_during_that_write_keeps_the_decision_and_says_that_the_message_is_delivered() {
    let store: Arc<Store> = Arc::default();
    let r = talk(Talk {
        store: store.clone(),
        on_write: Some(Arc::new(|s, hand| {
            async move {
                if !taken(&s) {
                    return;
                }
                hand.cancel.cancel();
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
            .boxed()
        })),
        ..Default::default()
    })
    .await;
    assert!(r.result.stopped);
    assert_eq!(r.undelivered(), [""; 0]);
    let at = |kind: &str| r.events.iter().position(|e| e["type"] == kind);
    assert!(at("message.delivered").unwrap() < at("pipeline.finished").unwrap());
    assert!(at("pipeline.finished").unwrap() < at("stopped").unwrap());
    let kept = on_record(&store);
    assert_eq!(kept["orchestrator"]["wave"], json!(1));
    assert_eq!(kept["userUpdates"][0]["text"], SAID);
}

#[tokio::test]
async fn a_decided_wave_is_not_asked_again_on_resume() {
    let store: Arc<Store> = Arc::default();
    let first = talk(Talk {
        store: store.clone(),
        ..Default::default()
    })
    .await;
    assert_eq!(first.editors(SAID), 1);
    let at = store
        .writes
        .lock()
        .unwrap()
        .iter()
        .find(|s| taken(s))
        .cloned()
        .unwrap();
    assert_eq!(at["orchestrator"]["visits"].as_array().unwrap().len(), 1);
    store.inner.put(RUN, at);
    let second = talk(again(&store, &first)).await;
    assert_eq!(second.calls, ["node:ship", "answer"]);
    assert_eq!(second.delivered, [""; 0]);
    assert!(said(second.requests.last().unwrap()).contains(SAID));
}

#[tokio::test]
async fn guard_a_message_sent_while_the_editor_thinks_waits_for_the_next_boundary() {
    let r = talk(Talk {
        editor: Arc::new(|n, hand| {
            if n == 1 {
                hand.control.send("and round");
            }
            Some(keep())
        }),
        ..Default::default()
    })
    .await;
    assert_eq!((r.editors(SAID), r.editors("and round")), (1, 1));
    assert_eq!(
        r.delivered,
        [format!("step:{SAID}"), "step:and round".to_string()]
    );
}

#[tokio::test]
async fn guard_a_snapshot_write_that_never_ends_does_not_hold_a_stop() {
    for steer in [None, Some(true)] {
        let store: Arc<Store> = Arc::default();
        let r = talk(Talk {
            store: store.clone(),
            editor: Arc::new(|_, _| Some(fixer(&[]))),
            on_write: Some(Arc::new(|s, hand| {
                async move {
                    if taken(&s) {
                        hand.cancel.cancel();
                        std::future::pending::<()>().await;
                    }
                }
                .boxed()
            })),
            orchestrator: OrchestratorConfig {
                steer_nodes: steer,
                ..Default::default()
            },
            ..Default::default()
        })
        .await;
        assert!(r.result.stopped);
        assert_eq!(r.delivered, [format!("step:{SAID}")]);
        assert_eq!(r.undelivered(), [""; 0]);
        let at = on_record(&store);
        assert_eq!(at["status"], "cancelled");
        assert_eq!(at["orchestrator"]["wave"], json!(1));
        assert_eq!(at["orchestrator"]["revisions"].as_array().unwrap().len(), 1);
        assert_eq!(at["userUpdates"].as_array().unwrap().len(), 1);
    }
}

#[tokio::test]
async fn a_visit_that_ended_as_the_run_was_stopped_in_another_one_s_write_is_on_record() {
    let store: Arc<Store> = Arc::default();
    let left = ["a", "b", "c"];
    let visits_of = |s: &Value| s["orchestrator"]["visits"].as_array().map_or(0, Vec::len);
    let r = talk(Talk {
        during: None,
        store: store.clone(),
        graph: json!({
            "thought": "t",
            "entry": "build",
            "nodes": [node("build", &[]), node("a", &[]), node("b", &[]), node("c", &[])],
            "edges": left.map(|to| json!({"from": "build", "to": to})),
        }),
        on_write: Some(Arc::new(move |s, hand| {
            async move {
                match visits_of(&s) {
                    // The other two end meanwhile.
                    2 => tokio::time::sleep(Duration::from_millis(300)).await,
                    3 if s["status"] == "executing" => {
                        hand.cancel.cancel();
                        std::future::pending::<()>().await;
                    }
                    _ => {}
                }
            }
            .boxed()
        })),
        ..Default::default()
    })
    .await;
    assert!(r.result.stopped);
    assert_eq!(visits_of(&on_record(&store)), 4);
}

#[tokio::test]
async fn guard_a_run_cut_off_before_the_decision_has_the_message_on_its_checkpoint_queued() {
    let store: Arc<Store> = Arc::default();
    let first = talk(Talk {
        store: store.clone(),
        editor: Arc::new(|_, _| None),
        ..Default::default()
    })
    .await;
    let writes = store.writes.lock().unwrap().clone();
    // As a crash leaves it: a checkpoint of a run at work, before the editor and after it failed.
    let left: [(usize, &[&str]); 2] = [
        (1, &["editor", "node:ship", "answer"]),
        (2, &["editor", "answer"]),
    ];
    for (visits, calls) in left {
        let at = writes
            .iter()
            .find(|s| s["orchestrator"]["visits"].as_array().unwrap().len() == visits)
            .unwrap();
        assert_eq!(
            at["userUpdates"],
            json!([{"text": SAID, "reconciled": false}])
        );
        assert_eq!(at["orchestrator"]["queued"], json!([{}]));
        // Resumed without a control, it is heard all the same; it comes before what is sent since.
        for (say, alone) in [(vec![], true), (vec!["and round".to_string()], false)] {
            store.inner.put(RUN, at.clone());
            let second = talk(Talk {
                say: say.clone(),
                alone,
                ..again(&store, &first)
            })
            .await;
            assert_eq!(second.calls, calls);
            assert_eq!(second.editors(SAID), 1);
            let all: Vec<String> = [SAID.to_string()].into_iter().chain(say).collect();
            let queued = of(&second.events, "message.queued");
            let queued: Vec<&str> = queued.iter().map(|e| e["text"].as_str().unwrap()).collect();
            assert_eq!(queued, all);
            assert_eq!(
                second.delivered,
                all.iter().map(|t| format!("step:{t}")).collect::<Vec<_>>()
            );
            let last = on_record(&store);
            assert_eq!(
                last["userUpdates"],
                json!(
                    all.iter()
                        .map(|t| json!({"text": t, "reconciled": true}))
                        .collect::<Vec<_>>()
                )
            );
            assert_eq!(last["orchestrator"]["queued"], Value::Null);
        }
    }
    // A run that ended hands it back: its record has no queue.
    let last: Arc<Store> = Arc::default();
    let alone = talk(Talk {
        during: Some("ship"),
        editor: Arc::new(|_, _| None),
        synthesize: Synthesize::Off,
        store: last.clone(),
        ..Default::default()
    })
    .await;
    assert_eq!(alone.undelivered(), [SAID]);
    assert_eq!(on_record(&last)["userUpdates"], Value::Null);
    assert_eq!(on_record(&last)["orchestrator"]["queued"], Value::Null);
}

/// A store whose write goes on once its future is dropped, as one in a thread of its own does -
/// and is slow.
struct Detached {
    inner: Arc<MemoryRunStore>,
    cancel: CancellationToken,
    /// Stopped as the checkpoint with this many visits is being written.
    visits: usize,
}

#[async_trait::async_trait]
impl RunPersistence for Detached {
    async fn on_step_complete(&self, s: &RunSnapshot) -> dudko_agent::Result<()> {
        let (store, s) = (self.inner.clone(), s.to_json());
        let visits = s["orchestrator"]["visits"].as_array().map_or(0, Vec::len);
        if visits < self.visits {
            store.put(RUN, s);
            return Ok(());
        }
        self.cancel.cancel();
        let write = tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(150)).await;
            store.put(RUN, s);
        });
        write.await.unwrap();
        Ok(())
    }
    async fn on_run_complete(&self, s: &RunSnapshot) -> dudko_agent::Result<()> {
        self.inner.on_run_complete(s).await
    }
    async fn on_run_park(&self, s: &RunSnapshot) -> dudko_agent::Result<()> {
        self.inner.on_run_park(s).await
    }
    async fn load_run(&self, id: &str) -> dudko_agent::Result<Option<RunSnapshot>> {
        self.inner.load_run(id).await
    }
    fn journal(&self) -> Option<Arc<dyn RunJournal>> {
        self.inner.journal()
    }
}

fn detached(
    inner: &Arc<MemoryRunStore>,
    cancel: &CancellationToken,
    visits: usize,
) -> Arc<dyn RunPersistence> {
    let (inner, cancel) = (inner.clone(), cancel.clone());
    Arc::new(Detached {
        inner,
        cancel,
        visits,
    })
}

/// A node of the wave waits for a person's answer as the run is stopped in the write of another
/// one's visit: the run is stopped, not parked - it does not come to the boundary it would park
/// at -, and the late checkpoint does not replace that record.
#[tokio::test]
async fn guard_a_stop_in_a_checkpoint_beside_a_node_that_waits_never_parks_the_run() {
    let records = Arc::new(MemoryRunStore::with_journal());
    let cancel = CancellationToken::new();
    let r = talk(Talk {
        during: None,
        graph: json!({
            "thought": "t",
            "entry": "build",
            "nodes": [node("build", &[]), node("left", &["later"]), node("right", &[])],
            "edges": [{"from": "build", "to": "left"}, {"from": "build", "to": "right"}],
        }),
        // The other one ends once this one waits.
        node: Arc::new(|id, seen, _| match id {
            "left" if results(seen) == 0 => Some(openai_tool_call("later", json!({}))),
            "right" => Some(openai_text("right done.").late(300)),
            _ => None,
        }),
        host: Some((detached(&records, &cancel, 2), cancel)),
        ..Default::default()
    })
    .await;
    let journal = records.journal().unwrap().load(RUN).await.unwrap();
    let journal = serde_json::to_string(&journal).unwrap();
    assert!(journal.contains("\"pending\""), "the node waits: {journal}");
    assert!(r.result.stopped && r.result.parked.is_none());
    tokio::time::sleep(Duration::from_millis(400)).await;
    assert_eq!(records.get(RUN).unwrap()["status"], "cancelled");
}

#[tokio::test]
async fn guard_a_checkpoint_a_stop_went_past_never_replaces_the_closing_record() {
    let (records, cancel): (Arc<MemoryRunStore>, _) = (Arc::default(), CancellationToken::new());
    let r = talk(Talk {
        host: Some((detached(&records, &cancel, 0), cancel)),
        ..Default::default()
    })
    .await;
    assert!(r.result.stopped);
    tokio::time::sleep(Duration::from_millis(400)).await;
    let last = records.get(RUN).unwrap();
    assert_eq!(last["status"], "cancelled");
    assert_eq!(last["orchestrator"]["queued"], Value::Null);
    assert_eq!(r.undelivered(), [SAID]);
}

#[tokio::test]
async fn guard_a_checkpoint_with_a_decided_and_a_waiting_message_gives_back_the_waiting_one() {
    let store: Arc<Store> = Arc::default();
    let first = talk(Talk {
        graph: chain(3),
        store: store.clone(),
        node: Arc::new(|id, _, hand| {
            if id == "n1" {
                hand.control.send("and round");
            }
            None
        }),
        ..Default::default()
    })
    .await;
    let writes = store.writes.lock().unwrap().clone();
    let both = json!([
        {"text": SAID, "reconciled": true},
        {"text": "and round", "reconciled": false},
    ]);
    let at = writes.iter().find(|s| s["userUpdates"] == both).unwrap();
    assert_eq!(at["orchestrator"]["queued"], json!([{}]));
    store.inner.put(RUN, at.clone());
    let second = talk(Talk {
        alone: true,
        ..again(&store, &first)
    })
    .await;
    assert_eq!(second.delivered, ["step:and round"]);
    assert_eq!((second.editors(SAID), second.editors("and round")), (0, 1));
    let all = json!([
        {"text": SAID, "reconciled": true},
        {"text": "and round", "reconciled": true},
    ]);
    assert_eq!(on_record(&store)["userUpdates"], all);
}

#[tokio::test]
async fn a_message_beside_a_failed_node_is_decided_when_the_editor_keeps_the_graph() {
    let r = talk(Talk {
        node: Arc::new(|id, _, _| {
            (id == "build").then(|| Reply::json(401, json!({"error": {"message": "no"}})))
        }),
        ..Default::default()
    })
    .await;
    assert_eq!(r.editors(SAID), 1);
    assert_eq!(r.delivered, [format!("step:{SAID}")]);
    assert_eq!(r.undelivered(), [""; 0]);
}

#[tokio::test]
async fn guard_a_message_sent_before_the_graph_starts_is_on_the_first_record_too() {
    let store: Arc<Store> = Arc::default();
    let before = |store: &Arc<Store>, steer_nodes: bool| Talk {
        during: None,
        say: vec![SAID.into()],
        store: store.clone(),
        orchestrator: OrchestratorConfig {
            steer_nodes: Some(steer_nodes),
            ..Default::default()
        },
        ..Default::default()
    };
    let first = talk(before(&store, false)).await;
    let at = store.started.lock().unwrap().clone();
    assert_eq!(
        at["userUpdates"],
        json!([{"text": SAID, "reconciled": false}])
    );
    assert_eq!(at["orchestrator"]["queued"], json!([{}]));
    store.inner.put(RUN, at);
    let second = talk(Talk {
        alone: true,
        ..again(&store, &first)
    })
    .await;
    assert_eq!(second.delivered, [format!("step:{SAID}")]);
    assert_eq!(second.editors(SAID), 1);
    // The nodes read them with `steer_nodes`: no queue on record, as before.
    let steered: Arc<Store> = Arc::default();
    talk(before(&steered, true)).await;
    let mut all = steered.writes.lock().unwrap().clone();
    all.push(steered.started.lock().unwrap().clone());
    for s in all {
        assert_eq!(s["orchestrator"]["queued"], Value::Null);
    }
}

#[tokio::test]
async fn an_editor_that_failed_twice_in_a_row_is_not_asked_about_messages_again() {
    let off = talk(Talk {
        graph: chain(5),
        editor: Arc::new(|_, _| None),
        ..Default::default()
    })
    .await;
    assert_eq!(off.editors(SAID), 2);
    assert_eq!(off.delivered, [format!("final:{SAID}")]);
    // An answer in between starts the count again.
    let r = talk(Talk {
        graph: chain(5),
        editor: Arc::new(|n, hand| {
            if n == 2 {
                hand.control.send("and round");
            }
            (n == 2).then(keep)
        }),
        ..Default::default()
    })
    .await;
    assert_eq!((r.editors(SAID), r.editors("and round")), (2, 2));
    assert_eq!(
        r.delivered,
        [format!("step:{SAID}"), "final:and round".to_string()]
    );
}

#[tokio::test]
async fn a_call_made_for_another_reason_takes_the_message_with_it_after_two_failures() {
    let r = talk(Talk {
        graph: chain(5),
        editor: Arc::new(|n, _| (n == 3).then(keep)),
        orchestrator: OrchestratorConfig {
            revise_on: Some(vec![GraphEditTrigger::Message, GraphEditTrigger::Wave]),
            ..Default::default()
        },
        ..Default::default()
    })
    .await;
    assert_eq!(r.editors(SAID), 3);
    assert_eq!(r.delivered, [format!("step:{SAID}")]);
}

#[tokio::test]
async fn no_edits_left_is_said_once_a_run() {
    let r = talk(Talk {
        graph: chain(4),
        orchestrator: OrchestratorConfig {
            max_edits: Some(0),
            ..Default::default()
        },
        ..Default::default()
    })
    .await;
    let said = of(&r.events, "log")
        .iter()
        .filter(|e| e.to_string().contains("no edits left"))
        .count();
    assert_eq!(said, 1);
}

#[tokio::test]
async fn several_messages_and_a_failed_node_are_weighed_in_one_call() {
    let once = AtomicUsize::new(0);
    let r = talk(Talk {
        editor: Arc::new(|n, _| Some(if n == 1 { fixer(&[]) } else { keep() })),
        node: Arc::new(move |id, _, hand| {
            (id == "build").then(|| {
                if once.fetch_add(1, Ordering::SeqCst) == 0 {
                    hand.control.send("and round");
                }
                Reply::json(401, json!({"error": {"message": "no"}}))
            })
        }),
        ..Default::default()
    })
    .await;
    let asked = said(r.requests.iter().find(|q| call_of(q) == "editor").unwrap());
    for event in ["node \"build\" (visit 1) failed", SAID, "and round"] {
        assert!(asked.contains(event), "{event}");
    }
    assert_eq!(of(&r.events, "orchestrator.edit")[0]["trigger"], "failure");
    assert_eq!(
        r.delivered,
        [format!("step:{SAID}"), "step:and round".to_string()]
    );
}

#[tokio::test]
async fn a_decided_message_keeps_its_page_context_and_is_in_the_conversation() {
    let memory = Arc::new(MemoryStore::new());
    let store: Arc<Store> = Arc::default();
    let r = talk(Talk {
        during: None,
        store: store.clone(),
        memory: Some(memory.clone()),
        node: Arc::new(|id, _, hand| {
            if id == "build" {
                let page = json!({"page": "the shop", "token": "hush"});
                assert!(hand.control.send_with_context(SAID, &page));
            }
            None
        }),
        ..Default::default()
    })
    .await;
    assert_eq!(r.delivered, [format!("step:{SAID}")]);
    let pages = of(&r.events, "page.context");
    assert_eq!(pages[0]["keys"], json!(["page"]));
    // One still queued keeps it too, on the checkpoint and after it.
    let writes = store.writes.lock().unwrap().clone();
    let at = writes
        .iter()
        .find(|s| s["orchestrator"]["queued"].is_array());
    let at = at.unwrap().clone();
    assert_eq!(
        at["orchestrator"]["queued"],
        json!([{"context": {"page": "the shop"}}])
    );
    // Without the keys the config keeps out.
    assert!(!json!(writes).to_string().contains("hush"));
    assert!(
        on_record(&store)["pageContext"]
            .to_string()
            .contains("the shop")
    );
    let kept = memory.load("default").await.unwrap();
    assert!(
        kept.iter()
            .any(|m| m.role == "user" && m.content.contains(SAID))
    );
    store.inner.put(RUN, at);
    let second = talk(again(&store, &r)).await;
    assert_eq!(second.delivered, [format!("step:{SAID}")]);
    let pages = of(&second.events, "page.context");
    assert_eq!(pages[0]["keys"], json!(["page"]));
}

#[tokio::test]
async fn a_decided_message_is_delivered_without_persistence_too() {
    let r = talk(Talk {
        persisted: false,
        ..Default::default()
    })
    .await;
    assert_eq!(r.delivered, [format!("step:{SAID}")]);
    assert_eq!(r.undelivered(), [""; 0]);
}

#[tokio::test]
async fn with_steer_nodes_the_message_is_taken_before_the_editor_is_asked_as_before() {
    let r = talk(Talk {
        editor: Arc::new(|_, hand| {
            hand.cancel.cancel();
            Some(keep())
        }),
        orchestrator: OrchestratorConfig {
            steer_nodes: Some(true),
            ..Default::default()
        },
        ..Default::default()
    })
    .await;
    assert!(r.result.stopped);
    assert_eq!(r.delivered, [format!("step:{SAID}")]);
    assert_eq!(r.undelivered(), [""; 0]);
    let r = talk(Talk {
        editor: Arc::new(|_, _| Some(fixer(&[]))),
        orchestrator: OrchestratorConfig {
            steer_nodes: Some(true),
            ..Default::default()
        },
        ..Default::default()
    })
    .await;
    let at = |kind: &str| r.events.iter().position(|e| e["type"] == kind).unwrap();
    assert!(at("message.delivered") < at("orchestrator.edit"));
}

// ── a node that parks the run ───────────────────────────────────────────────────────────────────

/// `id` calls `tool` once, then says it is done.
fn calls(id: &'static str, tool: &'static str) -> NodeReply {
    Arc::new(move |at, seen, _| {
        (at == id && results(seen) == 0).then(|| openai_tool_call(tool, json!({})))
    })
}

#[tokio::test]
async fn guard_a_node_that_parks_is_no_finished_visit_its_model_is_asked_again_then_the_editor() {
    let store = Store::journaled();
    let first = talk(Talk {
        graph: build(&["later"]),
        node: calls("build", "later"),
        store: store.clone(),
        ..Default::default()
    })
    .await;
    assert!(first.result.parked.is_some());
    assert_eq!(first.calls, ["orchestrator", "node:build"]);
    assert_eq!(first.delivered, [""; 0]);
    assert_eq!(first.undelivered(), [SAID]);
    for kind in ["pipeline.node.finished", "pipeline.node.failed"] {
        assert!(of(&first.events, kind).is_empty(), "{kind}");
    }
    let at = on_record(&store);
    assert_eq!(at["status"], "waiting");
    assert_eq!(at["orchestrator"]["visits"], json!([]));
    assert_eq!(at["orchestrator"]["wave"], Value::Null);
    assert_eq!(at["userUpdates"], Value::Null);
    let second = talk(Talk {
        node: calls("build", "later"),
        answers: answers(&first, json!({"output": "THE LATER ANSWER"})),
        ..again(&store, &first)
    })
    .await;
    assert_eq!(
        second.calls,
        ["node:build", "editor", "node:ship", "answer"]
    );
    assert!(
        second.requests[0]
            .body
            .to_string()
            .contains("THE LATER ANSWER")
    );
    assert_eq!(second.editors(SAID), 1);
    assert_eq!(second.delivered, [format!("step:{SAID}")]);
    assert_eq!(second.undelivered(), [""; 0]);
    let visits = &on_record(&store)["orchestrator"]["visits"];
    assert_eq!(visits[0]["text"], "build done.");
    // Every call is counted once (15 tokens each), the parked visit's too.
    let made = first.requests.len() + second.requests.len();
    assert_eq!(second.result.usage.total_tokens, 15 * made as u64);
}

#[tokio::test]
async fn a_node_that_parks_lets_its_wave_end_and_starts_nothing_after_it() {
    let store = Store::journaled();
    // Nobody would ask the editor: the graph must not go on without the answer.
    let orchestrator = OrchestratorConfig {
        revise_on: Some(vec![GraphEditTrigger::Failure]),
        max_concurrent: Some(1),
        ..Default::default()
    };
    let graph = json!({
        "thought": "t",
        "entry": "build",
        "nodes": [node("build", &[]), node("left", &["later"]), node("right", &[]), node("ship", &[])],
        "edges": [
            {"from": "build", "to": "left"}, {"from": "build", "to": "right"},
            {"from": "left", "to": "ship"}, {"from": "right", "to": "ship"},
        ],
    });
    let first = talk(Talk {
        during: None,
        graph,
        node: calls("left", "later"),
        orchestrator: orchestrator.clone(),
        store: store.clone(),
        ..Default::default()
    })
    .await;
    assert!(first.result.parked.is_some());
    assert_eq!(
        (first.count("node:right"), first.count("node:ship")),
        (1, 0)
    );
    let visits = on_record(&store)["orchestrator"]["visits"].clone();
    let ids: Vec<&str> = visits
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v["nodeId"].as_str().unwrap())
        .collect();
    assert_eq!(ids, ["build", "right"]);
    let second = talk(Talk {
        node: calls("left", "later"),
        orchestrator,
        answers: answers(&first, json!({"output": "fine"})),
        ..again(&store, &first)
    })
    .await;
    assert_eq!(second.calls, ["node:left", "node:ship", "answer"]);
}

#[tokio::test]
async fn a_node_whose_question_waits_for_a_person_outside_the_run_parks_the_same_way() {
    let store = Store::journaled();
    let approval = ToolApprovalConfig {
        mode: ToolApprovalMode::AskWrites,
        on_request: Some(Arc::new(|_, _| {
            async { Ok(ToolApprovalDecision::park()) }.boxed()
        })),
        ..Default::default()
    };
    let first = talk(Talk {
        graph: build(&["mail"]),
        node: calls("build", "mail"),
        approval: approval.clone(),
        store: store.clone(),
        ..Default::default()
    })
    .await;
    assert_eq!(first.undelivered(), [SAID]);
    let second = talk(Talk {
        node: calls("build", "mail"),
        approval,
        answers: answers(&first, json!({"approved": true})),
        ..again(&store, &first)
    })
    .await;
    assert_eq!(
        second.calls,
        ["node:build", "editor", "node:ship", "answer"]
    );
    assert_eq!(second.delivered, [format!("step:{SAID}")]);
}

#[tokio::test]
async fn a_worker_the_host_defined_that_parks_on_a_node_is_resumed_with_its_answer() {
    let store = Store::journaled();
    let mut graph = build(&[]);
    graph["nodes"][1]["worker"] = json!("crew");
    let first = talk(Talk {
        graph,
        node: calls("ship", "later"),
        store: store.clone(),
        ..Default::default()
    })
    .await;
    assert_eq!(first.delivered, [format!("step:{SAID}")]);
    let second = talk(Talk {
        node: calls("ship", "later"),
        answers: answers(&first, json!({"output": "THE LATER ANSWER"})),
        ..again(&store, &first)
    })
    .await;
    assert!(second.result.parked.is_none());
    assert_eq!(second.calls, ["node:ship", "answer"]);
    assert!(
        second.requests[0]
            .body
            .to_string()
            .contains("THE LATER ANSWER")
    );
    let visits = &on_record(&store)["orchestrator"]["visits"];
    assert_eq!(visits[1]["text"], "ship done.");
}

// ── the call journal ────────────────────────────────────────────────────────────────────────────

#[tokio::test]
async fn guard_the_editors_answer_on_record_is_replayed_to_the_same_decision_delivered_once() {
    // At the first boundary, or at one after decisions that are on record already.
    for earlier in 0..3 {
        let store = Store::journaled();
        let ids = ["build", "ship", "third", "last"];
        let ids = &ids[..earlier + 2];
        let graph = json!({
            "thought": "t",
            "entry": "build",
            "nodes": ids.iter().map(|id| node(id, &[])).collect::<Vec<_>>(),
            "edges": ids.windows(2).map(|w| json!({"from": w[0], "to": w[1]})).collect::<Vec<_>>(),
        });
        let said = ["make it blue", "and round", "and big"][earlier];
        let at = earlier + 1;
        let first = talk(Talk {
            graph,
            store: store.clone(),
            editor: Arc::new(move |n, _| Some(if n == at { fixer(&[]) } else { keep() })),
            node: Arc::new(move |id, _, hand| {
                match id {
                    "ship" if earlier > 0 => hand.control.send("and round"),
                    "third" if earlier > 1 => hand.control.send("and big"),
                    _ => true,
                };
                None
            }),
            on_event: Some(at_answer(at)),
            ..Default::default()
        })
        .await;
        assert!(first.result.stopped);
        assert_eq!(first.undelivered(), [said]);
        let r = talk(Talk {
            node: Arc::new(|id, _, hand| {
                if id == "fixer" {
                    hand.control.send("one more");
                }
                None
            }),
            ..again(&store, &first)
        })
        .await;
        assert_eq!(r.editors(said), 0, "answered from the record");
        assert!(of(&r.events, "journal.diverged").is_empty());
        assert_eq!(r.count("node:fixer"), 1);
        // The next call is asked, after the one on record.
        assert_eq!((r.count("editor"), r.editors("one more")), (1, 1));
        assert_eq!(
            r.delivered,
            [format!("step:{said}"), "step:one more".into()]
        );
        assert_eq!(r.undelivered(), [""; 0]);
    }
}

#[tokio::test]
async fn a_run_stopped_after_the_decision_keeps_it_and_the_visits_before_it() {
    let store = Store::journaled();
    let first = talk(Talk {
        store: store.clone(),
        editor: Arc::new(|n, _| Some(if n == 1 { fixer(&[]) } else { keep() })),
        node: Arc::new(|id, _, hand| {
            if id == "fixer" {
                hand.cancel.cancel();
            }
            None
        }),
        ..Default::default()
    })
    .await;
    assert!(first.result.stopped);
    assert_eq!(first.delivered, [format!("step:{SAID}")]);
    let second = talk(again(&store, &first)).await;
    assert_eq!(second.calls, ["node:fixer", "node:ship", "answer"]);
    assert_eq!(second.delivered, [""; 0]);
}
