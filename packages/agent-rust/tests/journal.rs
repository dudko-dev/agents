//! The call journal: a resumed run replays the calls the interrupted step had already made
//! instead of making them again. Against a scripted OpenAI-compatible endpoint on loopback.
//! Every `guard_*` test has a mutation check.

mod common;

use async_trait::async_trait;
use common::{Reply, Seen, openai_json, openai_text, openai_tool_call, serve_with, system_of};
use dudko_agent::{
    AgentConfig, EventEnvelope, JournalEntry, MemoryRunJournal, MemoryRunStore, Planning,
    ProviderModelSpec, RunJournal, RunOptions, RunPersistence, RunResult, RunSnapshot, Synthesize,
    ToolMode, create_agent, define_tool,
};
use serde_json::{Value, json};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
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

/// One step that calls `note` and then answers. While `hang` is set the model never answers
/// the request that carries the tool's result: the run is stopped there, with the call made.
/// `live` is the number of tool results in every request the model really got.
struct Script {
    server: common::Server,
    hang: Arc<AtomicBool>,
    live: Arc<Mutex<Vec<usize>>>,
    notes: Arc<AtomicU32>,
}

async fn script() -> Script {
    let hang = Arc::new(AtomicBool::new(false));
    let live: Arc<Mutex<Vec<usize>>> = Arc::default();
    let (h, l) = (hang.clone(), live.clone());
    let server = serve_with(move |_, seen| {
        if !system_of(seen).contains("You are the EXECUTOR") {
            return say(seen, "the final answer");
        }
        let results = tool_results(seen);
        l.lock().unwrap().push(results);
        if results == 0 {
            openai_tool_call("note", json!({"text": "hi"}))
        } else if h.load(Ordering::SeqCst) {
            Reply::hang()
        } else {
            say(seen, "the note is written")
        }
    })
    .await;
    Script {
        server,
        hang,
        live,
        notes: Arc::default(),
    }
}

impl Script {
    fn config(&self, store: Arc<dyn RunPersistence>) -> AgentConfig {
        let mut config = AgentConfig::new(
            ProviderModelSpec::new("openai-compatible", "test-model")
                .base_url(format!("{}/v1", self.server.url))
                .api_key("test"),
        );
        config.tool_mode = ToolMode::Native;
        config.planning = Planning::Off;
        config.synthesize = Synthesize::Off;
        config.replan = false;
        config.persistence = Some(store);
        let notes = self.notes.clone();
        config.tools.insert(
            "note".into(),
            define_tool(
                "Write a note.",
                json!({"type": "object", "properties": {"text": {"type": "string"}}}),
                move |_input, _ctx| {
                    let n = notes.fetch_add(1, Ordering::SeqCst) + 1;
                    async move { Ok(json!({"written": n})) }
                },
            ),
        );
        config
    }

    /// Run until the model holds the request that carries the note's result, then stop.
    async fn stopped_after_the_call(&self, store: Arc<dyn RunPersistence>) -> RunResult {
        self.hang.store(true, Ordering::SeqCst);
        let agent = create_agent(self.config(store)).await.unwrap();
        let cancel = CancellationToken::new();
        let (stopper, live) = (cancel.clone(), self.live.clone());
        tokio::spawn(async move {
            while live.lock().unwrap().len() < 2 {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            stopper.cancel();
        });
        let result = tokio::time::timeout(
            Duration::from_secs(20),
            agent.run(
                "write the note",
                RunOptions {
                    cancel: Some(cancel),
                    run_id: Some("run-J".into()),
                    ..Default::default()
                },
            ),
        )
        .await
        .expect("the run stops")
        .unwrap();
        self.hang.store(false, Ordering::SeqCst);
        self.live.lock().unwrap().clear();
        assert!(result.stopped);
        assert_eq!(self.notes.load(Ordering::SeqCst), 1);
        result
    }

    async fn resume(&self, store: Arc<dyn RunPersistence>) -> (RunResult, Vec<Value>) {
        let (result, events) = self.try_resume(store, None).await;
        (result.unwrap(), events)
    }

    async fn try_resume(
        &self,
        store: Arc<dyn RunPersistence>,
        warnings: Option<Arc<Mutex<Vec<String>>>>,
    ) -> (dudko_agent::Result<RunResult>, Vec<Value>) {
        let mut config = self.config(store);
        if let Some(w) = warnings {
            config.on_warning = Some(Arc::new(move |m: &str| w.lock().unwrap().push(m.into())));
        }
        let agent = create_agent(config).await.unwrap();
        let events: Arc<Mutex<Vec<Value>>> = Arc::default();
        let log = events.clone();
        let result = tokio::time::timeout(
            Duration::from_secs(20),
            agent.run(
                "",
                RunOptions {
                    resume_from_run_id: Some("run-J".into()),
                    on_event: Some(Arc::new(move |e: &EventEnvelope| {
                        log.lock().unwrap().push(serde_json::to_value(e).unwrap())
                    })),
                    ..Default::default()
                },
            ),
        )
        .await
        .expect("the resume ends");
        let events = events.lock().unwrap().clone();
        (result, events)
    }
}

fn of<'a>(events: &'a [Value], kind: &str) -> Vec<&'a Value> {
    events.iter().filter(|e| e["type"] == kind).collect()
}

fn journal_of(store: &MemoryRunStore) -> Arc<MemoryRunJournal> {
    store.run_journal().unwrap().clone()
}

/// Change the one entry of `kind` in the journal of run-J.
fn tamper(journal: &MemoryRunJournal, kind: &str, change: impl Fn(&mut Value)) {
    let mut entries = journal.entries("run-J");
    let mut changed = 0;
    for e in entries.iter_mut().filter(|e| e["kind"] == kind) {
        change(e);
        changed += 1;
    }
    assert_eq!(changed, 1, "{entries:?}");
    journal.put("run-J", entries);
}

// ── the record ───────────────────────────────────────────────────────────

#[tokio::test]
async fn a_stopped_run_leaves_its_calls_on_record_and_the_step_s_start_as_its_snapshot() {
    let s = script().await;
    let store = Arc::new(MemoryRunStore::with_journal());
    s.stopped_after_the_call(store.clone()).await;

    let entries = journal_of(&store).entries("run-J");
    let brief: Vec<(String, String)> = entries
        .iter()
        .map(|e| {
            (
                e["kind"].as_str().unwrap().to_string(),
                e["position"].as_str().unwrap().to_string(),
            )
        })
        .collect();
    assert_eq!(
        brief,
        [
            ("model".into(), "1.0".into()),
            ("tool".into(), "1.0.t0".into())
        ],
        "{entries:?}"
    );
    let (model, tool) = (&entries[0], &entries[1]);
    assert_eq!(model["stage"], "executor");
    assert_eq!(model["attempt"], 1);
    assert_eq!(model["response"]["content"][0]["type"], "tool-call");
    assert_eq!(model["response"]["content"][0]["toolName"], "note");
    assert_eq!(model["usage"]["totalTokens"], 15);
    assert_eq!(tool["parent"], model["id"]);
    assert_eq!(tool["tool"], "note");
    assert_eq!(tool["ok"], true);
    assert_eq!(tool["output"], json!({"written": 1}));
    // Every entry reads back as the typed entry.
    for e in &entries {
        serde_json::from_value::<JournalEntry>(e.clone()).unwrap();
    }

    // The snapshot is the run as the step began: the step still to run, nothing of it counted.
    let snapshot = store.get("run-J").unwrap();
    assert_eq!(snapshot["status"], "cancelled");
    assert_eq!(snapshot["remaining"].as_array().unwrap().len(), 1);
    assert_eq!(snapshot["iterations"], 0);
    assert_eq!(snapshot["toolCalls"], 0);
    assert_eq!(snapshot["usage"]["totalTokens"], 0);
    assert_eq!(snapshot["history"], json!([]));
}

#[tokio::test]
async fn a_run_without_a_journal_writes_no_history_and_calls_the_tool_again() {
    let s = script().await;
    let store = Arc::new(MemoryRunStore::new());
    s.stopped_after_the_call(store.clone()).await;
    assert!(store.get("run-J").unwrap().get("history").is_none());
    let (result, events) = s.resume(store).await;
    assert_eq!(result.final_text, "the note is written");
    // The step ran again from its start: the note was written twice.
    assert_eq!(s.notes.load(Ordering::SeqCst), 2);
    assert_eq!(*s.live.lock().unwrap(), [0, 1]);
    assert!(of(&events, "journal.diverged").is_empty());
}

// ── the replay ───────────────────────────────────────────────────────────

#[tokio::test]
async fn guard_a_resumed_run_does_not_call_again_a_tool_the_interrupted_step_called() {
    let s = script().await;
    let store = Arc::new(MemoryRunStore::with_journal());
    s.stopped_after_the_call(store.clone()).await;

    let (result, events) = s.resume(store.clone()).await;
    assert_eq!(result.final_text, "the note is written");
    assert!(!result.stopped);
    // The tool did not run again ...
    assert_eq!(s.notes.load(Ordering::SeqCst), 1);
    // ... and the model was not asked again for the reply that called it: the one request of
    // the resume carries the recorded result.
    assert_eq!(*s.live.lock().unwrap(), [1]);
    let asked = s.server.requests();
    let last = asked.last().unwrap().body["messages"].to_string();
    assert!(last.contains(r#"written\":1"#), "{last}");
    // The step's trace has the call, with the result on record.
    assert_eq!(result.trace.len(), 1);
    assert_eq!(result.trace[0].tool_calls.len(), 1);
    assert_eq!(result.trace[0].tool_calls[0].output, json!({"written": 1}));
    assert!(of(&events, "journal.diverged").is_empty());
    assert!(events.iter().all(|e| e["attempt"] == 2));
    // What the replayed call cost is in the run's total, and is not announced as spent again.
    assert_eq!(result.usage.total_tokens, 30);
    let announced: u64 = of(&events, "usage")
        .iter()
        .map(|e| e["usage"]["totalTokens"].as_u64().unwrap())
        .sum();
    assert_eq!(announced, 15);
    // The journal has the resumed attempt's own call after the first attempt's two.
    let entries = journal_of(&store).entries("run-J");
    let brief: Vec<(i64, &str)> = entries
        .iter()
        .map(|e| {
            (
                e["attempt"].as_i64().unwrap(),
                e["position"].as_str().unwrap(),
            )
        })
        .collect();
    assert_eq!(brief, [(1, "1.0"), (1, "1.0.t0"), (2, "1.1")]);
}

#[tokio::test]
async fn guard_a_replayed_call_counts_against_the_run_s_tool_budget() {
    let s = script().await;
    let store = Arc::new(MemoryRunStore::with_journal());
    s.stopped_after_the_call(store.clone()).await;
    assert_eq!(store.get("run-J").unwrap()["toolCalls"], 0);
    s.resume(store.clone()).await;
    assert_eq!(s.notes.load(Ordering::SeqCst), 1);
    let closed = store.get("run-J").unwrap();
    assert_eq!(closed["status"], "complete");
    assert_eq!(closed["toolCalls"], 1);
}

#[tokio::test]
async fn guard_a_call_that_is_not_the_one_on_record_runs_live_and_says_so() {
    let s = script().await;
    let store = Arc::new(MemoryRunStore::with_journal());
    s.stopped_after_the_call(store.clone()).await;
    // The record is of a call with other arguments.
    tamper(&journal_of(&store), "tool", |e| {
        e["hash"] = json!("0000");
        e["output"] = json!({"written": "FROM THE RECORD"});
    });

    let (result, events) = s.resume(store).await;
    assert_eq!(result.final_text, "the note is written");
    assert_eq!(s.notes.load(Ordering::SeqCst), 2, "the call ran live");
    assert_eq!(result.trace[0].tool_calls[0].output, json!({"written": 2}));
    let diverged = of(&events, "journal.diverged");
    assert_eq!(diverged.len(), 1, "{events:?}");
    assert_eq!(diverged[0]["position"], "1.0.t0");
    assert_eq!(diverged[0]["kind"], "tool");
}

#[tokio::test]
async fn guard_a_model_reply_recorded_for_another_request_is_not_replayed() {
    let s = script().await;
    let store = Arc::new(MemoryRunStore::with_journal());
    s.stopped_after_the_call(store.clone()).await;
    tamper(&journal_of(&store), "model", |e| e["hash"] = json!("0000"));

    let (result, events) = s.resume(store).await;
    assert_eq!(result.final_text, "the note is written");
    // The model was asked again from the step's start, and the run went on live from there.
    assert_eq!(*s.live.lock().unwrap(), [0, 1]);
    assert_eq!(s.notes.load(Ordering::SeqCst), 2);
    let diverged = of(&events, "journal.diverged");
    assert_eq!(diverged.len(), 1, "{events:?}");
    assert_eq!(
        (
            &diverged[0]["position"],
            &diverged[0]["kind"],
            &diverged[0]["stage"]
        ),
        (&json!("1.0"), &json!("model"), &json!("executor"))
    );
}

#[tokio::test]
async fn guard_a_result_recorded_under_another_reply_is_not_replayed() {
    let s = script().await;
    let store = Arc::new(MemoryRunStore::with_journal());
    s.stopped_after_the_call(store.clone()).await;
    // Same position, same tool, same arguments - but the reply that asked for it is another.
    tamper(&journal_of(&store), "tool", |e| {
        e["parent"] = json!("a1:model:9.9");
        e["output"] = json!({"written": "FROM THE RECORD"});
    });
    let (result, _) = s.resume(store).await;
    assert_eq!(s.notes.load(Ordering::SeqCst), 2, "the call ran live");
    assert_eq!(result.trace[0].tool_calls[0].output, json!({"written": 2}));
}

#[tokio::test]
async fn entries_that_are_not_understood_are_left_out_with_a_warning() {
    let s = script().await;
    let store = Arc::new(MemoryRunStore::with_journal());
    s.stopped_after_the_call(store.clone()).await;
    let journal = journal_of(&store);
    let mut entries = journal.entries("run-J");
    entries.push(json!({"kind": "answer", "position": "1.0.t0", "value": 1}));
    entries.push(json!("not an entry"));
    journal.put("run-J", entries);
    let warnings: Arc<Mutex<Vec<String>>> = Arc::default();
    let (result, _) = s.try_resume(store, Some(warnings.clone())).await;
    assert_eq!(result.unwrap().final_text, "the note is written");
    assert_eq!(s.notes.load(Ordering::SeqCst), 1);
    let warnings = warnings.lock().unwrap();
    assert!(
        warnings
            .iter()
            .any(|w| w.contains("[journal] 2 entries of run run-J not understood")),
        "{warnings:?}"
    );
}

// ── a journal that fails ─────────────────────────────────────────────────

/// A store whose journal can be told to fail.
#[derive(Default)]
struct Failing {
    inner: MemoryRunStore,
    journal: Arc<FailingJournal>,
    fail_start: AtomicBool,
    resumes: AtomicU32,
}

#[derive(Default)]
struct FailingJournal {
    inner: MemoryRunJournal,
    /// Fail the append of an entry of this kind.
    fail_append: Mutex<Option<&'static str>>,
    fail_load: AtomicBool,
}

#[async_trait]
impl RunJournal for FailingJournal {
    async fn append(&self, run_id: &str, entry: &JournalEntry) -> dudko_agent::Result<()> {
        let kind = entry.kind();
        if *self.fail_append.lock().unwrap() == Some(kind) {
            return Err(dudko_agent::Error::msg("the disk is full"));
        }
        self.inner.append(run_id, entry).await
    }
    async fn load(&self, run_id: &str) -> dudko_agent::Result<Vec<Value>> {
        if self.fail_load.load(Ordering::SeqCst) {
            return Err(dudko_agent::Error::msg("the journal is offline"));
        }
        self.inner.load(run_id).await
    }
}

#[async_trait]
impl RunPersistence for Failing {
    async fn on_run_start(&self, s: &RunSnapshot) -> dudko_agent::Result<()> {
        if self.fail_start.load(Ordering::SeqCst) {
            return Err(dudko_agent::Error::msg("the store is read-only"));
        }
        self.inner.on_run_start(s).await
    }
    async fn on_step_complete(&self, s: &RunSnapshot) -> dudko_agent::Result<()> {
        self.inner.on_step_complete(s).await
    }
    async fn on_run_complete(&self, s: &RunSnapshot) -> dudko_agent::Result<()> {
        self.inner.on_run_complete(s).await
    }
    async fn on_run_resume(&self, s: &RunSnapshot) -> dudko_agent::Result<()> {
        self.resumes.fetch_add(1, Ordering::SeqCst);
        self.inner.on_step_complete(s).await
    }
    async fn load_run(&self, run_id: &str) -> dudko_agent::Result<Option<RunSnapshot>> {
        self.inner.load_run(run_id).await
    }
    fn journal(&self) -> Option<Arc<dyn RunJournal>> {
        Some(self.journal.clone())
    }
}

async fn fresh(
    s: &Script,
    store: Arc<Failing>,
    cancel: &CancellationToken,
) -> (RunResult, Vec<Value>) {
    let agent = create_agent(s.config(store)).await.unwrap();
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = events.clone();
    let result = tokio::time::timeout(
        Duration::from_secs(20),
        agent.run(
            "write the note",
            RunOptions {
                cancel: Some(cancel.clone()),
                run_id: Some("run-J".into()),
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
    let events = events.lock().unwrap().clone();
    (result, events)
}

#[tokio::test]
async fn guard_a_model_reply_that_cannot_be_recorded_ends_the_run_before_its_tool_runs() {
    let s = script().await;
    let store = Arc::new(Failing::default());
    *store.journal.fail_append.lock().unwrap() = Some("model");
    let cancel = CancellationToken::new();
    let (result, events) = fresh(&s, store.clone(), &cancel).await;

    // The reply asked for the note; it was not on record, so the note was never written.
    assert_eq!(s.notes.load(Ordering::SeqCst), 0);
    assert_eq!(*s.live.lock().unwrap(), [0]);
    // A failure, not a stop - and the host's own token is untouched.
    assert!(!result.stopped);
    assert!(!cancel.is_cancelled());
    assert!(of(&events, "stopped").is_empty());
    let errors = of(&events, "error");
    assert_eq!(errors.len(), 1, "{events:?}");
    assert!(
        errors[0]["error"]
            .as_str()
            .unwrap()
            .contains("the disk is full"),
        "{errors:?}"
    );
    assert!(result.final_text.contains("persistence.journal.append"));
    assert_eq!(store.inner.get("run-J").unwrap()["status"], "failed");
}

#[tokio::test]
async fn guard_a_tool_result_that_cannot_be_recorded_never_reaches_the_model() {
    let s = script().await;
    let store = Arc::new(Failing::default());
    *store.journal.fail_append.lock().unwrap() = Some("tool");
    let cancel = CancellationToken::new();
    let (result, events) = fresh(&s, store.clone(), &cancel).await;

    assert_eq!(s.notes.load(Ordering::SeqCst), 1);
    // The model was not asked again with a result the journal does not hold.
    assert_eq!(*s.live.lock().unwrap(), [0]);
    assert!(!result.stopped);
    assert!(of(&events, "final").is_empty());
    assert!(
        result.final_text.contains("the disk is full"),
        "{}",
        result.final_text
    );
    assert_eq!(store.inner.get("run-J").unwrap()["status"], "failed");
}

#[tokio::test]
async fn guard_a_journaled_run_does_not_go_on_without_its_first_snapshot() {
    let s = script().await;
    let store = Arc::new(Failing::default());
    store.fail_start.store(true, Ordering::SeqCst);
    let (result, events) = fresh(&s, store.clone(), &CancellationToken::new()).await;
    // No call was made that nobody could replay.
    assert!(s.live.lock().unwrap().is_empty());
    assert_eq!(s.notes.load(Ordering::SeqCst), 0);
    assert!(store.journal.inner.entries("run-J").is_empty());
    assert!(
        result.final_text.contains("persistence.onRunStart"),
        "{}",
        result.final_text
    );
    assert_eq!(of(&events, "error").len(), 1);
}

#[tokio::test]
async fn guard_a_journal_that_cannot_be_read_refuses_the_resume() {
    let s = script().await;
    let store = Arc::new(Failing::default());
    s.stopped_after_the_call(store.clone()).await;
    store.journal.fail_load.store(true, Ordering::SeqCst);

    let (result, events) = s.try_resume(store.clone(), None).await;
    let message = result
        .err()
        .map(|e| e.to_string())
        .unwrap_or_else(|| panic!("the resume is refused"));
    assert!(
        message.contains("persistence.journal.load threw for run run-J; the resume was refused"),
        "{message}"
    );
    assert!(message.contains("the journal is offline"));
    // Nothing started: no event, no attempt on record, no call.
    assert!(events.is_empty());
    assert_eq!(store.resumes.load(Ordering::SeqCst), 0);
    assert!(
        store
            .inner
            .get("run-J")
            .unwrap()
            .get("attempt")
            .is_none_or(|a| a == 1)
    );
    assert!(s.live.lock().unwrap().is_empty());
    assert_eq!(s.notes.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn guard_a_run_id_with_a_journal_and_no_snapshot_is_not_started_again() {
    let s = script().await;
    let store = Arc::new(Failing::default());
    // A run under this id made a call and died before its first snapshot.
    store
        .journal
        .inner
        .put("run-J", vec![json!({"kind": "model", "position": "0.0"})]);
    let agent = create_agent(s.config(store.clone())).await.unwrap();
    let error = agent
        .run(
            "write the note",
            RunOptions {
                run_id: Some("run-J".into()),
                ..Default::default()
            },
        )
        .await
        .err()
        .map(|e| e.to_string())
        .unwrap_or_else(|| panic!("the run is refused"));
    assert!(
        error.contains("Run \"run-J\" already has a call journal (1 entries) but no snapshot"),
        "{error}"
    );
    assert!(s.live.lock().unwrap().is_empty());
    assert_eq!(store.journal.inner.entries("run-J").len(), 1);

    // A store whose journal cannot say is not a "no".
    store.journal.inner.clear("run-J");
    store.journal.fail_load.store(true, Ordering::SeqCst);
    let error = agent
        .run(
            "write the note",
            RunOptions {
                run_id: Some("run-J".into()),
                ..Default::default()
            },
        )
        .await
        .err()
        .map(|e| e.to_string())
        .unwrap_or_else(|| panic!("the run is refused"));
    assert!(error.contains("the journal is offline"), "{error}");
    assert!(s.live.lock().unwrap().is_empty());
}

// ── a helper ─────────────────────────────────────────────────────────────

/// A journal that keeps every entry with the run id it was appended under.
#[derive(Default)]
struct Tagged {
    inner: MemoryRunStore,
    appended: Mutex<Vec<(String, Value)>>,
}

#[async_trait]
impl RunJournal for Tagged {
    async fn append(&self, run_id: &str, entry: &JournalEntry) -> dudko_agent::Result<()> {
        self.appended
            .lock()
            .unwrap()
            .push((run_id.to_string(), entry.to_json()));
        Ok(())
    }
    async fn load(&self, _run_id: &str) -> dudko_agent::Result<Vec<Value>> {
        Ok(vec![])
    }
}

struct TaggedStore(Arc<Tagged>);

#[async_trait]
impl RunPersistence for TaggedStore {
    async fn on_run_start(&self, s: &RunSnapshot) -> dudko_agent::Result<()> {
        self.0.inner.on_run_start(s).await
    }
    async fn on_step_complete(&self, s: &RunSnapshot) -> dudko_agent::Result<()> {
        self.0.inner.on_step_complete(s).await
    }
    async fn on_run_complete(&self, s: &RunSnapshot) -> dudko_agent::Result<()> {
        self.0.inner.on_run_complete(s).await
    }
    async fn load_run(&self, run_id: &str) -> dudko_agent::Result<Option<RunSnapshot>> {
        self.0.inner.load_run(run_id).await
    }
    fn journal(&self) -> Option<Arc<dyn RunJournal>> {
        Some(self.0.clone())
    }
}

#[tokio::test]
async fn guard_a_helpers_calls_go_into_the_runs_journal_under_its_call() {
    // The run's one step hands a task to a helper; the helper calls `note` and answers.
    let server = serve_with(|_, seen| {
        let text = seen.body["messages"].to_string();
        let helper = text.contains("HELPER-TASK") && !text.contains("PARENT-GOAL");
        let system = system_of(seen);
        if system.contains("You are the PLANNER") {
            say(seen, r#"{"reply": "", "plan": ["one step"]}"#)
        } else if system.contains("You are the EXECUTOR") {
            match (helper, tool_results(seen)) {
                (true, 0) => openai_tool_call("note", json!({"text": "from the helper"})),
                (true, _) => say(seen, "HELPER-STEP the note is written"),
                (false, 0) => openai_tool_call(
                    "spawn_subagent",
                    json!({"task": "HELPER-TASK: write the note", "tools": ["note"]}),
                ),
                (false, _) => say(seen, "the helper wrote it"),
            }
        } else if system.contains("You are the REPLANNER") {
            say(seen, r#"{"decision": "continue", "reason": "fine"}"#)
        } else {
            say(
                seen,
                if helper {
                    "HELPER-SAYS done"
                } else {
                    "the final answer"
                },
            )
        }
    })
    .await;
    let journal = Arc::new(Tagged::default());
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", server.url))
            .api_key("test"),
    );
    config.tool_mode = ToolMode::Native;
    config.persistence = Some(Arc::new(TaggedStore(journal.clone())));
    config.subagents = Some(dudko_agent::DynamicSubagentsConfig::default());
    let notes = Arc::new(AtomicU32::new(0));
    let count = notes.clone();
    config.tools.insert(
        "note".into(),
        define_tool(
            "Write a note.",
            json!({"type": "object", "properties": {"text": {"type": "string"}}}),
            move |_input, _ctx| {
                count.fetch_add(1, Ordering::SeqCst);
                async { Ok(json!({"written": true})) }
            },
        ),
    );
    let agent = create_agent(config).await.unwrap();
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = events.clone();
    let result = agent
        .run(
            "PARENT-GOAL: tidy up",
            RunOptions {
                run_id: Some("run-H".into()),
                on_event: Some(Arc::new(move |e: &EventEnvelope| {
                    log.lock().unwrap().push(serde_json::to_value(e).unwrap())
                })),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let events = events.lock().unwrap().clone();
    // The helper ran a whole run of its own, and made its call ...
    assert_eq!(
        of(&events, "subagent.complete").len(),
        1,
        "{}",
        result.final_text
    );
    assert_eq!(notes.load(Ordering::SeqCst), 1);
    // ... and the journal has them, under the parent's id and the helper's call
    // (`<call>/c0/`): a resume replays the helper's run instead of making its calls again. The
    // helper's own call is not recorded: it runs again, and its run replays.
    let appended = journal.appended.lock().unwrap().clone();
    assert!(!appended.is_empty());
    for (run_id, entry) in &appended {
        assert_eq!(run_id, "run-H", "{entry}");
        assert_ne!(entry["tool"], "spawn_subagent", "{entry}");
        if entry["tool"] == "note" {
            assert!(
                entry["position"].as_str().unwrap().contains("/c0/"),
                "{entry}"
            );
        }
    }
    assert!(appended.iter().any(|e| e.1["tool"] == "note"));
    // Every model call of the run is there, the helper's included - nothing more.
    let models = appended.iter().filter(|e| e.1["kind"] == "model").count();
    assert_eq!(models, server.requests().len());
    assert_eq!(journal.inner.run_ids(), vec!["run-H".to_string()]);
}

// ── resume, a broken stream and a failed step ────────────────────────────

/// Run until the executor's request number `hang_at` (never answered), then stop; resume.
/// `executor(n)` answers the n-th request (from 0) the executor really made.
async fn stopped_then_resumed(
    hang_at: usize,
    revise: bool,
    executor: impl Fn(usize) -> Reply + Send + Sync + 'static,
) -> (common::Server, RunResult, Arc<AtomicU32>) {
    let asked = Arc::new(AtomicU32::new(0));
    let replans = AtomicU32::new(0);
    let count = asked.clone();
    let server = serve_with(move |_, seen| {
        let system = system_of(seen);
        if system.contains("You are the PLANNER") {
            say(
                seen,
                r#"{"thought": "", "steps": [{"description": "send the mail"}]}"#,
            )
        } else if system.contains("You are the EXECUTOR") {
            let n = count.fetch_add(1, Ordering::SeqCst) as usize;
            if n == hang_at {
                Reply::hang()
            } else {
                executor(n)
            }
        } else if system.contains("You are the REPLANNER") {
            if revise && replans.fetch_add(1, Ordering::SeqCst) == 0 {
                say(
                    seen,
                    r#"{"decision": "revise", "reason": "again", "plan": ["send it"]}"#,
                )
            } else {
                say(seen, r#"{"decision": "continue", "reason": "fine"}"#)
            }
        } else {
            say(seen, "the final answer")
        }
    })
    .await;
    let notes: Arc<AtomicU32> = Arc::default();
    let store = Arc::new(MemoryRunStore::with_journal());
    let config = |notes: Arc<AtomicU32>| {
        let mut config = AgentConfig::new(
            ProviderModelSpec::new("openai-compatible", "test-model")
                .base_url(format!("{}/v1", server.url))
                .api_key("test"),
        );
        config.tool_mode = ToolMode::Native;
        config.synthesize = Synthesize::Off;
        config.persistence = Some(store.clone());
        config.tools.insert(
            "note".into(),
            define_tool(
                "Write a note.",
                json!({"type": "object", "properties": {"text": {"type": "string"}}}),
                move |_input, _ctx| {
                    let n = notes.fetch_add(1, Ordering::SeqCst) + 1;
                    async move { Ok(json!({"written": n})) }
                },
            ),
        );
        config
    };
    let cancel = CancellationToken::new();
    let (stopper, made) = (cancel.clone(), asked.clone());
    tokio::spawn(async move {
        while made.load(Ordering::SeqCst) as usize <= hang_at {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        stopper.cancel();
    });
    let first = create_agent(config(notes.clone()))
        .await
        .unwrap()
        .run(
            "send it",
            RunOptions {
                cancel: Some(cancel),
                run_id: Some("run-J".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert!(first.stopped);
    let resumed = tokio::time::timeout(
        Duration::from_secs(20),
        create_agent(config(notes.clone())).await.unwrap().run(
            "",
            RunOptions {
                resume_from_run_id: Some("run-J".into()),
                ..Default::default()
            },
        ),
    )
    .await
    .expect("the resume ends")
    .unwrap();
    (server, resumed, notes)
}

#[tokio::test]
async fn a_resume_after_a_retried_round_replays_both_rounds_and_asks_for_neither() {
    // A call, a broken stream, its retry with a second call, then the stop.
    let (server, result, notes) = stopped_then_resumed(3, false, |n| match n {
        0 => openai_tool_call("note", json!({"text": "one"})),
        1 => Reply::sse(&[json!({"choices": []})]).cut(),
        2 => openai_tool_call("note", json!({"text": "two"})),
        _ => openai_text("done"),
    })
    .await;
    assert!(!result.stopped);
    assert_eq!(
        notes.load(Ordering::SeqCst),
        2,
        "neither note is written again"
    );
    let executor: Vec<usize> = server
        .requests()
        .iter()
        .filter(|r| system_of(r).contains("You are the EXECUTOR"))
        .map(tool_results)
        .collect();
    assert_eq!(
        executor,
        [0, 1, 1, 2, 2],
        "only the third round is asked again"
    );
    assert_eq!(result.trace[0].tool_calls.len(), 2);
}

#[tokio::test]
async fn a_resume_still_holds_what_a_failed_step_wrote() {
    // The step writes and fails; the step that replaces it is stopped before its call.
    let (_server, result, notes) = stopped_then_resumed(2, true, |n| match n {
        0 | 3 => openai_tool_call("note", json!({"text": "hi"})),
        1 => Reply::json(400, json!({"error": {"message": "no"}})),
        _ => openai_text("done"),
    })
    .await;
    assert!(!result.stopped);
    assert_eq!(notes.load(Ordering::SeqCst), 1, "{:?}", result.trace);
    let output = result.trace[1].tool_calls[0].output.to_string();
    assert!(output.contains("[not run again"), "{output}");
}
