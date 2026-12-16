//! Run persistence (snapshots, the checks of a resume) and `RunControl` (a message into a
//! running loop, one helper stopped), against a scripted OpenAI-compatible endpoint on loopback.
//! The checks of a resume are a guard: each `guard_*` test has a mutation check.

mod common;

use async_trait::async_trait;
use common::{Reply, Seen, openai_json, openai_text, openai_tool_call, serve_with, system_of};
use dudko_agent::agent::{
    assert_safe_run_id, record_resume, resolve_resume, resolve_run_id, resume_attempt_of,
};
use dudko_agent::{
    AgentConfig, DynamicSubagentsConfig, EventEnvelope, MemoryRunStore, ProviderModelSpec,
    RunControl, RunOptions, RunPersistence, RunResult, RunSnapshot, RunStatus, ToolMode,
    create_agent, create_run_control, define_tool,
};
use serde_json::{Value, json};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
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

fn tool_results(seen: &Seen) -> usize {
    seen.body["messages"]
        .as_array()
        .map(|m| m.iter().filter(|m| m["role"] == "tool").count())
        .unwrap_or(0)
}

fn config_for(server: &common::Server) -> AgentConfig {
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", server.url))
            .api_key("test"),
    );
    config.tool_mode = ToolMode::Native;
    config
}

fn snapshot(id: &str, patch: Value) -> Value {
    let mut raw = json!({
        "runId": id,
        "startedAt": 1,
        "status": "cancelled",
        "goal": "g",
        "sessionId": "s",
        "plan": {"thought": "", "steps": [{"id": "s1", "description": "one"}]},
        "remaining": [{"id": "s1", "description": "one"}],
        "trace": [],
        "done": [],
        "findings": [],
        "usage": {"inputTokens": 0, "outputTokens": 0, "totalTokens": 0, "reasoningTokens": 0, "cachedInputTokens": 0, "cacheWriteTokens": 0},
        "iterations": 0,
        "revisions": 0,
        "toolCalls": 0,
        "applied": 0,
        "skills": [],
        "discovered": [],
        "attachments": 0,
    });
    for (k, v) in patch.as_object().unwrap() {
        if v.is_null() {
            raw.as_object_mut().unwrap().remove(k);
        } else {
            raw[k] = v.clone();
        }
    }
    raw
}

async fn refused(store: &MemoryRunStore, id: &str) -> String {
    resolve_resume(Some(store), Some(id))
        .await
        .unwrap_err()
        .to_string()
}

// ── the checks of a resume ───────────────────────────────────────────────

#[test]
fn guard_a_run_id_names_a_record_and_nothing_else() {
    for ok in ["a", "run_1-B", &"x".repeat(128)] {
        assert!(assert_safe_run_id(ok, "runId").is_ok(), "{ok}");
    }
    for bad in [
        "",
        "../etc",
        "a/b",
        "a b",
        "a.b",
        "a\n",
        "ö",
        "a;drop",
        &"x".repeat(129),
    ] {
        let err = assert_safe_run_id(bad, "runId").unwrap_err().to_string();
        assert!(
            err.contains("runId must be 1-128 characters"),
            "{bad}: {err}"
        );
    }
}

#[tokio::test]
async fn guard_a_resume_is_refused_unless_the_snapshot_can_be_continued() {
    let store = MemoryRunStore::new();
    assert!(resolve_resume(Some(&store), None).await.unwrap().is_none());
    // An id that could be a path never reaches the store.
    assert!(
        refused(&store, "../x")
            .await
            .contains("resumeFromRunId must be")
    );
    assert!(
        resolve_resume(None, Some("r1"))
            .await
            .unwrap_err()
            .to_string()
            .contains("requires `persistence.loadRun`")
    );
    assert!(
        refused(&store, "r1")
            .await
            .contains("No persisted run found")
    );

    store.put("r1", snapshot("other", json!({})));
    assert!(
        refused(&store, "r1")
            .await
            .contains("refusing to resume on mismatch")
    );
    store.put("r1", snapshot("r1", json!({"status": "complete"})));
    assert!(refused(&store, "r1").await.contains("already complete"));
    store.put("r1", snapshot("r1", json!({"remaining": []})));
    assert!(refused(&store, "r1").await.contains("no steps left to run"));
    // A graph's run has no steps left by the plan's count: its visits are what is left.
    store.put(
        "r1",
        snapshot(
            "r1",
            json!({"remaining": [], "orchestrator": {"graph": {}, "definition": {}, "visits": []}}),
        ),
    );
    assert!(
        resolve_resume(Some(&store), Some("r1"))
            .await
            .unwrap()
            .is_some()
    );
    for attempt in [
        json!(0),
        json!(-3),
        json!(1.5),
        json!("2"),
        json!(4294967295u64),
    ] {
        store.put("r1", snapshot("r1", json!({"attempt": attempt})));
        assert!(
            refused(&store, "r1").await.contains("invalid attempt"),
            "{attempt}"
        );
    }
    // A snapshot that is not one is an error, never a fresh run.
    store.put("r1", json!({"runId": "r1"}));
    assert!(refused(&store, "r1").await.contains("not a run snapshot"));
    store.put("r1", snapshot("r1", json!({"status": "paused"})));
    assert!(refused(&store, "r1").await.contains("not a run snapshot"));

    for status in ["cancelled", "failed", "executing"] {
        store.put(
            "r1",
            snapshot("r1", json!({"status": status, "attempt": 3})),
        );
        let ok = resolve_resume(Some(&store), Some("r1"))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(ok.status.as_str(), status);
        assert_eq!(resume_attempt_of(&ok), 4);
    }
    store.put("r1", snapshot("r1", json!({})));
    let first = resolve_resume(Some(&store), Some("r1"))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(resume_attempt_of(&first), 2);
}

#[tokio::test]
async fn guard_a_fresh_run_id_is_safe_new_and_never_with_a_resume() {
    let store = MemoryRunStore::new();
    assert_eq!(
        resolve_run_id(Some(&store), None, None).await.unwrap(),
        None
    );
    assert_eq!(
        resolve_run_id(Some(&store), Some("new-1"), None)
            .await
            .unwrap(),
        Some("new-1".to_string())
    );
    assert_eq!(
        resolve_run_id(None, Some("new-1"), None).await.unwrap(),
        Some("new-1".to_string())
    );
    let err = |r| async move {
        match r {
            Ok(_) => String::new(),
            Err::<Option<String>, dudko_agent::Error>(e) => e.to_string(),
        }
    };
    assert!(
        err(resolve_run_id(Some(&store), Some("a/b"), None).await)
            .await
            .contains("runId must be")
    );
    assert!(
        err(resolve_run_id(Some(&store), Some("a"), Some("b")).await)
            .await
            .contains("cannot be combined with resumeFromRunId")
    );
    store.put("taken", snapshot("taken", json!({"status": "failed"})));
    let taken = err(resolve_run_id(Some(&store), Some("taken"), None).await).await;
    assert!(
        taken.contains("already exists (status \"failed\")"),
        "{taken}"
    );
}

#[test]
fn a_snapshot_is_the_typescript_object_and_reads_back() {
    let raw = snapshot(
        "r1",
        json!({
            "userUpdates": [{"text": "hi", "reconciled": true}],
            "attempt": 2,
            "subagentsSpawned": 1,
            "questionsAsked": 2,
            "text": "t",
            "error": "e",
            "completedAt": 9,
        }),
    );
    let s = RunSnapshot::from_json(&raw).unwrap();
    assert_eq!(s.status, RunStatus::Cancelled);
    assert_eq!(s.attempt, Some(2));
    assert_eq!(s.user_updates.as_ref().unwrap()[0].text, "hi");
    assert_eq!(s.to_json(), raw);
    // Optional parts are left out, not written as null.
    let plain = RunSnapshot::from_json(&snapshot("r1", json!({})))
        .unwrap()
        .to_json();
    for key in [
        "attempt",
        "userUpdates",
        "text",
        "error",
        "completedAt",
        "orchestrator",
    ] {
        assert!(plain.get(key).is_none(), "{key}");
    }
    assert!(RunSnapshot::from_json(&json!([])).is_err());
    assert!(RunSnapshot::from_json(&snapshot("r1", json!({"orchestrator": 5}))).is_err());
}

#[test]
fn guard_a_graphs_record_is_read_only_when_a_resume_can_place_it() {
    let graph = |patch: Value| {
        let mut o = json!({"graph": {}, "definition": {}, "visits": [{"nodeId": "a", "visit": 1, "text": "x"}]});
        for (k, v) in patch.as_object().unwrap() {
            o[k] = v.clone();
        }
        RunSnapshot::from_json(&snapshot("r1", json!({"orchestrator": o})))
    };
    let full = json!({
        "versions": [{"version": 2, "graph": {}, "ops": [], "reason": "r", "atWave": 1}],
        "revisions": [{"atWave": 1, "version": 2, "definition": {}}],
        "wave": 1,
    });
    let read = graph(full.clone()).unwrap();
    // As the Node core writes it, read back the same.
    assert_eq!(
        read.orchestrator.as_ref().unwrap()["revisions"],
        full["revisions"]
    );
    assert!(graph(json!({})).is_ok());
    for bad in [
        json!({"graph": null}),
        json!({"definition": []}),
        json!({"visits": {}}),
        json!({"visits": [{"nodeId": 1, "visit": 1}]}),
        json!({"visits": [{"nodeId": "a", "visit": "1"}]}),
        json!({"revisions": [{"version": 2}]}),
        json!({"revisions": [{"atWave": "1", "version": 2}]}),
        json!({"revisions": {}}),
        json!({"versions": [{"graph": {}}]}),
        json!({"versions": [{"version": 2}]}),
        json!({"wave": "1"}),
    ] {
        let err = graph(bad.clone()).unwrap_err().to_string();
        assert!(err.contains("not a run snapshot"), "{bad}: {err}");
    }
}

// ── whole runs ───────────────────────────────────────────────────────────

/// A store that records every write, and can be told to fail.
#[derive(Default)]
struct Recording {
    inner: MemoryRunStore,
    writes: Mutex<Vec<(String, Value)>>,
    fail_writes: AtomicBool,
    fail_resume: AtomicBool,
}

impl Recording {
    fn write(&self, hook: &str, s: &RunSnapshot) -> dudko_agent::Result<()> {
        if self.fail_writes.load(Ordering::SeqCst) {
            return Err(dudko_agent::Error::msg("the disk is full"));
        }
        self.writes.lock().unwrap().push((hook.into(), s.to_json()));
        self.inner.put(&s.run_id, s.to_json());
        Ok(())
    }

    fn hooks(&self) -> Vec<String> {
        self.writes
            .lock()
            .unwrap()
            .iter()
            .map(|w| w.0.clone())
            .collect()
    }

    fn take(&self) -> Vec<(String, Value)> {
        std::mem::take(&mut *self.writes.lock().unwrap())
    }
}

#[async_trait]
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
    async fn on_run_resume(&self, s: &RunSnapshot) -> dudko_agent::Result<()> {
        if self.fail_resume.load(Ordering::SeqCst) {
            return Err(dudko_agent::Error::msg("the store is read-only"));
        }
        self.write("resume", s)
    }
    async fn load_run(&self, run_id: &str) -> dudko_agent::Result<Option<RunSnapshot>> {
        self.inner.load_run(run_id).await
    }
}

/// A model that plans two steps; the executor hangs on its `hang_at`-th call while `hang` is
/// set. `executor` collects the executor's user prompts.
struct TwoSteps {
    server: common::Server,
    hang: Arc<AtomicBool>,
    executor: Arc<Mutex<Vec<String>>>,
    planner: Arc<AtomicUsize>,
}

async fn two_steps() -> TwoSteps {
    let hang = Arc::new(AtomicBool::new(false));
    let executor: Arc<Mutex<Vec<String>>> = Arc::default();
    let planner = Arc::new(AtomicUsize::new(0));
    let (h, e, p) = (hang.clone(), executor.clone(), planner.clone());
    let server = serve_with(move |_, seen| {
        let system = system_of(seen);
        if system.contains("You are the PLANNER") {
            p.fetch_add(1, Ordering::SeqCst);
            // The planner asks for its plan through the provider's structured output first (the
            // tool mode is native): the reply is that schema's object. Answering in the prompted
            // shape made that call fail its schema and the planner ask again in words - a second
            // request with the same role.
            if seen.body.get("response_format").is_some() {
                say(
                    seen,
                    r#"{"thought": "", "steps": [{"description": "step ONE"}, {"description": "step TWO"}]}"#,
                )
            } else {
                say(seen, r#"{"reply": "", "plan": ["step ONE", "step TWO"]}"#)
            }
        } else if system.contains("You are the EXECUTOR") {
            let mut calls = e.lock().unwrap();
            calls.push(seen.body["messages"].to_string());
            if calls.len() >= 2 && h.load(Ordering::SeqCst) {
                Reply::hang()
            } else {
                say(seen, &format!("result {}", calls.len()))
            }
        } else if system.contains("You are the REPLANNER") {
            say(seen, r#"{"decision": "continue", "reason": "fine"}"#)
        } else {
            say(seen, "the final answer")
        }
    })
    .await;
    TwoSteps {
        server,
        hang,
        executor,
        planner,
    }
}

type Events = Arc<Mutex<Vec<Value>>>;

fn options(events: &Events) -> RunOptions {
    let log = events.clone();
    RunOptions {
        on_event: Some(Arc::new(move |e: &EventEnvelope| {
            log.lock().unwrap().push(serde_json::to_value(e).unwrap())
        })),
        ..Default::default()
    }
}

fn of<'a>(events: &'a [Value], kind: &str) -> Vec<&'a Value> {
    events.iter().filter(|e| e["type"] == kind).collect()
}

/// Run until the second step is in flight, then stop.
async fn stopped_in_step_two(t: &TwoSteps, store: Arc<Recording>) -> RunResult {
    t.hang.store(true, Ordering::SeqCst);
    let mut config = config_for(&t.server);
    config.persistence = Some(store);
    let agent = create_agent(config).await.unwrap();
    let cancel = CancellationToken::new();
    let stopper = cancel.clone();
    let seen = t.executor.clone();
    tokio::spawn(async move {
        while seen.lock().unwrap().len() < 2 {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        stopper.cancel();
    });
    let events: Events = Arc::default();
    let result = tokio::time::timeout(
        Duration::from_secs(20),
        agent.run(
            "the goal",
            RunOptions {
                cancel: Some(cancel),
                run_id: Some("run-A".into()),
                ..options(&events)
            },
        ),
    )
    .await
    .expect("the run stops")
    .unwrap();
    t.hang.store(false, Ordering::SeqCst);
    result
}

#[tokio::test]
async fn a_stopped_run_is_resumed_from_its_checkpoint_and_runs_only_what_is_left() {
    let t = two_steps().await;
    let store = Arc::new(Recording::default());
    let first = stopped_in_step_two(&t, store.clone()).await;
    assert!(first.stopped);
    assert_eq!(first.run_id, "run-A");
    assert_eq!(store.hooks(), ["start", "step", "complete"]);
    let saved = store.inner.get("run-A").unwrap();
    assert_eq!(saved["status"], "cancelled");
    assert_eq!(saved["goal"], "the goal");
    assert_eq!(saved["trace"].as_array().unwrap().len(), 1);
    // The step that was in flight is still to do.
    let left: Vec<&str> = saved["remaining"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["description"].as_str().unwrap())
        .collect();
    assert_eq!(left, ["step TWO"]);
    assert!(saved.get("attempt").is_none() || saved["attempt"] == 1);
    store.take();

    let mut config = config_for(&t.server);
    config.persistence = Some(store.clone());
    let agent = create_agent(config).await.unwrap();
    let events: Events = Arc::default();
    let before = t.executor.lock().unwrap().len();
    // The fresh run asked the planner exactly once.
    assert_eq!(t.planner.load(Ordering::SeqCst), 1);
    let result = agent
        .run(
            "ignored: the goal is the checkpoint's",
            RunOptions {
                resume_from_run_id: Some("run-A".into()),
                ..options(&events)
            },
        )
        .await
        .unwrap();
    assert!(!result.stopped);
    assert_eq!(result.run_id, "run-A");
    assert_eq!(result.goal, "the goal");
    assert_eq!(result.final_text, "the final answer");
    assert_eq!(result.trace.len(), 2);
    // The planner did not run again, and the finished step was not repeated.
    let events = events.lock().unwrap().clone();
    let kinds: Vec<&str> = events.iter().map(|e| e["type"].as_str().unwrap()).collect();
    assert_eq!(t.planner.load(Ordering::SeqCst), 1, "{kinds:?}");
    assert!(!kinds.contains(&"retry"), "{kinds:?}");
    let calls = t.executor.lock().unwrap().clone();
    assert_eq!(calls.len() - before, 1);
    assert!(calls.last().unwrap().contains("step TWO"));

    let start = of(&events, "run.start")[0];
    assert_eq!(start["runId"], "run-A");
    assert_eq!(
        start["resumed"],
        json!({"completedSteps": 1, "remainingSteps": 1})
    );
    assert!(
        events.iter().all(|e| e["attempt"] == 2),
        "every event is attempt 2"
    );
    assert_eq!(of(&events, "step.start").len(), 1);
    assert!(of(&events, "plan.created").is_empty() || of(&events, "plan.created").len() == 1);

    // The attempt went on record before anything else, then the step, then the end.
    let writes = store.take();
    let hooks: Vec<&str> = writes.iter().map(|w| w.0.as_str()).collect();
    assert_eq!(hooks, ["resume", "step", "complete"]);
    assert_eq!(writes[0].1["attempt"], 2);
    assert_eq!(writes[0].1["status"], "executing");
    assert!(writes[0].1.get("text").is_none());
    let last = &writes[2].1;
    assert_eq!(last["status"], "complete");
    assert_eq!(last["attempt"], 2);
    assert_eq!(last["text"], "the final answer");
    assert!(last["remaining"].as_array().unwrap().is_empty());

    // A finished run is not resumed again.
    let again = agent
        .run(
            "x",
            RunOptions {
                resume_from_run_id: Some("run-A".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap_err();
    assert!(again.to_string().contains("already complete"), "{again}");
}

#[tokio::test]
async fn guard_a_resume_whose_attempt_cannot_be_recorded_does_not_start() {
    let t = two_steps().await;
    let store = Arc::new(Recording::default());
    stopped_in_step_two(&t, store.clone()).await;
    store.take();
    store.fail_resume.store(true, Ordering::SeqCst);

    let mut config = config_for(&t.server);
    config.persistence = Some(store.clone());
    let agent = create_agent(config).await.unwrap();
    let events: Events = Arc::default();
    let requests = t.server.requests().len();
    let err = agent
        .run(
            "x",
            RunOptions {
                resume_from_run_id: Some("run-A".into()),
                ..options(&events)
            },
        )
        .await
        .unwrap_err()
        .to_string();
    assert!(err.contains("the resume was refused"), "{err}");
    assert!(err.contains("attempt 2 of run run-A"), "{err}");
    // Nothing happened: no event, no call to the model, no write.
    assert!(events.lock().unwrap().is_empty());
    assert_eq!(t.server.requests().len(), requests);
    assert!(store.take().is_empty());
    assert_eq!(store.inner.get("run-A").unwrap()["status"], "cancelled");

    // record_resume itself: the record it writes is the open attempt.
    store.fail_resume.store(false, Ordering::SeqCst);
    let loaded = store.load_run("run-A").await.unwrap().unwrap();
    record_resume(&*store, &loaded, 2).await.unwrap();
    let written = store.take();
    assert_eq!(written[0].0, "resume");
    assert_eq!(written[0].1["status"], "executing");
    assert_eq!(written[0].1["attempt"], 2);
    assert!(written[0].1.get("completedAt").is_none());
}

#[tokio::test]
async fn guard_a_run_id_that_is_unsafe_or_taken_starts_nothing() {
    let t = two_steps().await;
    let store = Arc::new(Recording::default());
    let mut config = config_for(&t.server);
    config.persistence = Some(store.clone());
    let agent = create_agent(config).await.unwrap();
    let run = |id: &str, resume: Option<&str>| {
        let events: Events = Arc::default();
        let opts = RunOptions {
            run_id: Some(id.into()),
            resume_from_run_id: resume.map(Into::into),
            ..options(&events)
        };
        let agent = &agent;
        async move {
            let out = agent.run("g", opts).await;
            (out, events.lock().unwrap().len())
        }
    };
    let (bad, emitted) = run("../../etc/passwd", None).await;
    assert!(bad.unwrap_err().to_string().contains("runId must be"));
    assert_eq!(emitted, 0);
    let (both, _) = run("a", Some("b")).await;
    assert!(both.unwrap_err().to_string().contains("cannot be combined"));
    assert_eq!(t.server.requests().len(), 0);

    let (ok, _) = run("mine", None).await;
    assert_eq!(ok.unwrap().run_id, "mine");
    let requests = t.server.requests().len();
    let (taken, emitted) = run("mine", None).await;
    assert!(taken.unwrap_err().to_string().contains("already exists"));
    assert_eq!((emitted, t.server.requests().len()), (0, requests));
}

#[tokio::test]
async fn a_store_that_fails_does_not_end_the_run() {
    let t = two_steps().await;
    let store = Arc::new(Recording::default());
    store.fail_writes.store(true, Ordering::SeqCst);
    let mut config = config_for(&t.server);
    config.persistence = Some(store.clone());
    let warnings: Arc<Mutex<Vec<String>>> = Arc::default();
    let sink = warnings.clone();
    config.on_warning = Some(Arc::new(move |message: &str| {
        sink.lock().unwrap().push(message.to_string())
    }));
    let agent = create_agent(config).await.unwrap();
    let result = agent.run("g", RunOptions::default()).await.unwrap();
    assert_eq!(result.final_text, "the final answer");
    assert_eq!(result.trace.len(), 2);
    let warnings = warnings.lock().unwrap().join("\n");
    for hook in ["onRunStart", "onStepComplete", "onRunComplete"] {
        assert!(
            warnings.contains(&format!("[persistence] {hook} threw")),
            "{hook}: {warnings}"
        );
    }
}

#[tokio::test]
async fn a_fresh_run_writes_start_a_checkpoint_per_step_and_the_end() {
    let t = two_steps().await;
    let store = Arc::new(Recording::default());
    let mut config = config_for(&t.server);
    config.persistence = Some(store.clone());
    let agent = create_agent(config).await.unwrap();
    let result = agent.run("g", RunOptions::default()).await.unwrap();
    let writes = store.take();
    let hooks: Vec<&str> = writes.iter().map(|w| w.0.as_str()).collect();
    assert_eq!(hooks, ["start", "step", "step", "complete"]);
    assert!(
        writes
            .iter()
            .all(|w| w.1["runId"] == result.run_id.as_str())
    );
    assert_eq!(writes[0].1["status"], "executing");
    assert_eq!(writes[0].1["remaining"].as_array().unwrap().len(), 2);
    assert_eq!(writes[1].1["remaining"].as_array().unwrap().len(), 1);
    assert_eq!(writes[1].1["trace"].as_array().unwrap().len(), 1);
    assert_eq!(writes[3].1["status"], "complete");
    assert!(writes[3].1["completedAt"].is_u64());
    // What a store keeps is what `load_run` reads back.
    let loaded = store.load_run(&result.run_id).await.unwrap().unwrap();
    assert_eq!(loaded.to_json(), writes[3].1);
}

// ── RunControl ───────────────────────────────────────────────────────────

struct Steered {
    result: RunResult,
    events: Vec<Value>,
    replanner: Vec<String>,
    executor: Vec<String>,
    control: RunControl,
}

/// One planned step whose executor calls `note` and then answers. `when` says what to send at
/// which moment of the run.
async fn steered(when: &'static str) -> Steered {
    let control = create_run_control();
    let replanner: Arc<Mutex<Vec<String>>> = Arc::default();
    let executor: Arc<Mutex<Vec<String>>> = Arc::default();
    let (c, r, x) = (control.clone(), replanner.clone(), executor.clone());
    let server = serve_with(move |_, seen| {
        let system = system_of(seen);
        if system.contains("You are the PLANNER") {
            say(seen, r#"{"reply": "", "plan": ["do the work"]}"#)
        } else if system.contains("You are the EXECUTOR") {
            x.lock().unwrap().push(seen.body["messages"].to_string());
            if tool_results(seen) == 0 {
                openai_tool_call("note", json!({"text": "a"}))
            } else {
                if when == "step" || when == "final" {
                    assert!(c.send("  also the BLUE one  "));
                }
                say(seen, "done")
            }
        } else if system.contains("You are the REPLANNER") {
            r.lock().unwrap().push(seen.body["messages"].to_string());
            if when == "final" {
                assert!(c.send("add the GREEN one"));
            }
            say(seen, r#"{"decision": "continue", "reason": "fine"}"#)
        } else {
            if when == "late" {
                assert!(c.send("too LATE"));
            }
            say(seen, "the final answer")
        }
    })
    .await;
    let mut config = config_for(&server);
    let in_tool = control.clone();
    config.tools.insert(
        "note".into(),
        define_tool(
            "Write a note.",
            json!({"type": "object", "properties": {"text": {"type": "string"}}}),
            move |_input, _ctx| {
                if when == "round" {
                    assert!(in_tool.send("use the RED one"));
                }
                async { Ok(json!("written")) }
            },
        ),
    );
    let agent = create_agent(config).await.unwrap();
    let events: Events = Arc::default();
    let result = agent
        .run(
            "do it",
            RunOptions {
                control: Some(control.clone()),
                ..options(&events)
            },
        )
        .await
        .unwrap();
    let events = events.lock().unwrap().clone();
    Steered {
        result,
        events,
        replanner: replanner.lock().unwrap().clone(),
        executor: executor.lock().unwrap().clone(),
        control,
    }
}

fn delivered(events: &[Value]) -> Vec<(String, String)> {
    of(events, "message.delivered")
        .iter()
        .map(|e| {
            (
                e["text"].as_str().unwrap().to_string(),
                e["at"].as_str().unwrap().to_string(),
            )
        })
        .collect()
}

#[tokio::test]
async fn a_message_sent_while_a_tool_runs_reaches_the_executor_at_the_next_round() {
    let s = steered("round").await;
    assert_eq!(
        delivered(&s.events),
        [("use the RED one".to_string(), "round".to_string())]
    );
    let queued = of(&s.events, "message.queued");
    assert_eq!(queued.len(), 1);
    assert_eq!(queued[0]["id"], of(&s.events, "message.delivered")[0]["id"]);
    // The executor's next call carries it; its first did not.
    assert!(!s.executor[0].contains("use the RED one"));
    assert!(s.executor[1].contains("use the RED one"));
    // The replanner weighs it, and says the person caused the decision.
    assert!(s.replanner[0].contains("use the RED one"));
    let decision = of(&s.events, "replan.decision")[0];
    assert_eq!(decision["byUser"], true);
    assert_eq!(decision["cause"], "user-message");
    assert_eq!(s.result.undelivered, Some(vec![]));
}

#[tokio::test]
async fn a_message_sent_as_a_step_ends_is_delivered_at_the_step_boundary() {
    let s = steered("step").await;
    // Trimmed, and delivered where the step ended.
    assert_eq!(
        delivered(&s.events),
        [("also the BLUE one".to_string(), "step".to_string())]
    );
    assert!(s.replanner[0].contains("also the BLUE one"));
    assert_eq!(of(&s.events, "replan.decision")[0]["cause"], "user-message");
}

#[tokio::test]
async fn a_message_sent_after_the_last_step_is_delivered_before_the_answer() {
    let s = steered("final").await;
    // The first message made the replanner run; the one sent while it decided came after the
    // last step, so it reaches the synthesizer.
    assert_eq!(
        delivered(&s.events),
        [
            ("also the BLUE one".to_string(), "step".to_string()),
            ("add the GREEN one".to_string(), "final".to_string())
        ]
    );
    let requests = s.result.undelivered.clone();
    assert_eq!(requests, Some(vec![]));
}

#[tokio::test]
async fn a_message_that_came_too_late_is_handed_back_and_a_finished_run_takes_none() {
    let s = steered("late").await;
    assert!(delivered(&s.events).is_empty());
    assert_eq!(of(&s.events, "message.queued").len(), 1);
    assert_eq!(s.result.undelivered, Some(vec!["too LATE".to_string()]));
    // The run is over: nothing to deliver a message to.
    assert!(!s.control.send("anyone there?"));
    assert_eq!(s.control.pending(), ["too LATE"]);
    assert!(!create_run_control().send("   "));
}

#[tokio::test]
async fn a_delivered_message_is_in_the_snapshot_and_a_resume_still_knows_it() {
    let control = create_run_control();
    let hang = Arc::new(AtomicBool::new(true));
    let executor: Arc<Mutex<Vec<String>>> = Arc::default();
    let (c, h, x) = (control.clone(), hang.clone(), executor.clone());
    let server = serve_with(move |_, seen| {
        let system = system_of(seen);
        if system.contains("You are the PLANNER") {
            say(seen, r#"{"reply": "", "plan": ["step ONE", "step TWO"]}"#)
        } else if system.contains("You are the EXECUTOR") {
            let mut calls = x.lock().unwrap();
            calls.push(seen.body["messages"].to_string());
            if calls.len() == 1 {
                c.send("prefer the RED one");
            }
            if calls.len() >= 2 && h.load(Ordering::SeqCst) {
                Reply::hang()
            } else {
                say(seen, "ok")
            }
        } else if system.contains("You are the REPLANNER") {
            say(seen, r#"{"decision": "continue", "reason": "fine"}"#)
        } else {
            say(seen, "the final answer")
        }
    })
    .await;
    let store = Arc::new(Recording::default());
    let mut config = config_for(&server);
    config.persistence = Some(store.clone());
    let agent = create_agent(config).await.unwrap();
    let cancel = CancellationToken::new();
    let (stopper, seen) = (cancel.clone(), executor.clone());
    tokio::spawn(async move {
        while seen.lock().unwrap().len() < 2 {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        stopper.cancel();
    });
    let first = agent
        .run(
            "g",
            RunOptions {
                cancel: Some(cancel),
                control: Some(control),
                run_id: Some("run-M".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert!(first.stopped);
    let saved = store.inner.get("run-M").unwrap();
    assert_eq!(
        saved["userUpdates"],
        json!([{"text": "prefer the RED one", "reconciled": true}])
    );
    hang.store(false, Ordering::SeqCst);
    let before = executor.lock().unwrap().len();
    let result = agent
        .run(
            "x",
            RunOptions {
                resume_from_run_id: Some("run-M".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert!(!result.stopped);
    // The resumed step still works under what the person said in the first attempt.
    assert!(executor.lock().unwrap()[before].contains("prefer the RED one"));
}

#[tokio::test]
async fn one_helper_is_stopped_the_run_goes_on_and_a_helper_writes_no_checkpoint() {
    let server = serve_with(|_, seen| {
        let text = seen.body["messages"].to_string();
        // The helper sees its task and nothing of the parent's request: it never finishes.
        if text.contains("HELPER-TASK") && !text.contains("PARENT-GOAL") {
            return Reply::hang();
        }
        let system = system_of(seen);
        if system.contains("You are the PLANNER") {
            say(seen, r#"{"reply": "", "plan": ["delegate it"]}"#)
        } else if system.contains("You are the EXECUTOR") {
            if tool_results(seen) == 0 {
                openai_tool_call(
                    "spawn_subagent",
                    json!({"task": "HELPER-TASK: count the files"}),
                )
            } else {
                say(seen, "went on without the helper")
            }
        } else if system.contains("You are the REPLANNER") {
            say(seen, r#"{"decision": "continue", "reason": "fine"}"#)
        } else {
            say(seen, "the final answer")
        }
    })
    .await;
    let store = Arc::new(Recording::default());
    let mut config = config_for(&server);
    config.subagents = Some(DynamicSubagentsConfig::default());
    config.persistence = Some(store.clone());
    let agent = create_agent(config).await.unwrap();
    let control = create_run_control();
    assert!(control.subagents().is_empty());
    assert!(!control.stop_subagent("nobody"));

    let watcher = control.clone();
    let stopper = tokio::spawn(async move {
        loop {
            if let Some(helper) = watcher.subagents().first().cloned() {
                // Let the helper get to its (hanging) model call.
                tokio::time::sleep(Duration::from_millis(150)).await;
                assert!(!watcher.stop_subagent("not-this-one"));
                assert!(watcher.stop_subagent(&helper.id));
                return helper;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    });
    let events: Events = Arc::default();
    let result = tokio::time::timeout(
        Duration::from_secs(30),
        agent.run(
            "PARENT-GOAL: tidy up",
            RunOptions {
                control: Some(control.clone()),
                ..options(&events)
            },
        ),
    )
    .await
    .expect("stopping the helper lets the run go on")
    .unwrap();
    let helper = stopper.await.unwrap();
    assert!(helper.dynamic);
    assert!(helper.task.contains("HELPER-TASK"));

    // The run itself was not stopped: it finished with its own answer.
    assert!(!result.stopped);
    assert_eq!(result.final_text, "the final answer");
    let events = events.lock().unwrap().clone();
    assert!(of(&events, "stopped").is_empty());
    let error = of(&events, "subagent.error")[0];
    assert_eq!(error["id"], helper.id.as_str());
    assert_eq!(error["stopped"], true);
    // The parent's model is told what happened, as the tool's failure.
    let told = server
        .requests()
        .iter()
        .map(|r| r.body["messages"].to_string())
        .any(|m| m.contains("the helper was stopped by the user"));
    assert!(told);
    // Nobody is left to stop.
    assert!(control.subagents().is_empty());
    assert!(!control.stop_subagent(&helper.id));

    // Every write is the parent's run: a helper has no record of its own.
    let writes = store.take();
    assert!(!writes.is_empty());
    assert!(
        writes
            .iter()
            .all(|w| w.1["runId"] == result.run_id.as_str())
    );
    assert_eq!(store.inner.run_ids(), vec![result.run_id.clone()]);
    assert_eq!(writes.last().unwrap().1["subagentsSpawned"], 1);
}

#[tokio::test]
async fn guard_a_helper_that_finishes_writes_no_record_of_its_own() {
    let server = serve_with(|_, seen| {
        let text = seen.body["messages"].to_string();
        let helper = text.contains("HELPER-TASK") && !text.contains("PARENT-GOAL");
        let system = system_of(seen);
        if system.contains("You are the PLANNER") {
            say(seen, r#"{"reply": "", "plan": ["one step"]}"#)
        } else if system.contains("You are the EXECUTOR") {
            if helper {
                say(seen, "three files")
            } else if tool_results(seen) == 0 {
                openai_tool_call(
                    "spawn_subagent",
                    json!({"task": "HELPER-TASK: count the files"}),
                )
            } else {
                say(seen, "the helper counted three")
            }
        } else if system.contains("You are the REPLANNER") {
            say(seen, r#"{"decision": "continue", "reason": "fine"}"#)
        } else {
            say(
                seen,
                if helper {
                    "three files"
                } else {
                    "the final answer"
                },
            )
        }
    })
    .await;
    let store = Arc::new(Recording::default());
    let mut config = config_for(&server);
    config.subagents = Some(DynamicSubagentsConfig::default());
    config.persistence = Some(store.clone());
    let agent = create_agent(config).await.unwrap();
    let events: Events = Arc::default();
    let result = agent
        .run("PARENT-GOAL: tidy up", options(&events))
        .await
        .unwrap();
    let events = events.lock().unwrap().clone();
    // The helper ran a whole run of its own ...
    assert_eq!(
        of(&events, "subagent.complete").len(),
        1,
        "{}",
        result.final_text
    );
    // ... and the store holds the parent's run only.
    let writes = store.take();
    assert!(
        writes
            .iter()
            .all(|w| w.1["runId"] == result.run_id.as_str())
    );
    assert!(writes.iter().all(|w| w.1["goal"] == "PARENT-GOAL: tidy up"));
    assert_eq!(store.inner.run_ids(), vec![result.run_id.clone()]);
}
