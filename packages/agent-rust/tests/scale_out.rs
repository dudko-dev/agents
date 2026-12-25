//! The scale-out hooks: `config.run_lease` (one worker at a time owns a run) and
//! `config.shared_limits` (every language-model call asks the host first), and the compaction
//! summaries in the call journal. Against a scripted OpenAI-compatible endpoint on loopback.
//! Every `guard_*` test has a mutation check.

mod common;

use async_trait::async_trait;
use common::{Reply, Seen, openai_json, openai_text, openai_tool_call, serve_with, system_of};
use dudko_agent::subagent::tool::{SubagentToolOptions, create_subagent_tool};
use dudko_agent::{
    AgentConfig, CompactionConfig, ContextStore, Error, EventEnvelope, MemoryRunStore, MemoryStore,
    ModelCall, Planning, ProviderModelSpec, RunLease, RunLeaseOptions, RunOptions, RunPersistence,
    SharedLimits, StoredMessage, Synthesize, ToolMode, Usage, create_agent, define_tool,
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

fn spec(server: &common::Server, model: &str) -> ProviderModelSpec {
    ProviderModelSpec::new("openai-compatible", model)
        .base_url(format!("{}/v1", server.url))
        .api_key("test")
}

fn of<'a>(events: &'a [Value], kind: &str) -> Vec<&'a Value> {
    events.iter().filter(|e| e["type"] == kind).collect()
}

/// A one-step run: the executor answers at once, or - with `slow` - calls `wait` first, a tool
/// that sleeps until the run is stopped (or 5 s).
fn config_on(server: &common::Server) -> AgentConfig {
    let mut config = AgentConfig::new(spec(server, "test-model"));
    config.tool_mode = ToolMode::Native;
    config.planning = Planning::Off;
    config.synthesize = Synthesize::Off;
    config.replan = false;
    config
}

async fn plain_server() -> common::Server {
    serve_with(|_, seen| say(seen, "the answer")).await
}

/// The executor calls `wait` once, then answers.
async fn waiting_server() -> common::Server {
    serve_with(|_, seen| {
        let results = seen.body["messages"]
            .as_array()
            .map(|m| m.iter().filter(|m| m["role"] == "tool").count())
            .unwrap_or(0);
        if system_of(seen).contains("You are the EXECUTOR") && results == 0 {
            openai_tool_call("wait", json!({}))
        } else {
            say(seen, "the answer")
        }
    })
    .await
}

/// `wait`: sleeps `ms`, or until its call is stopped; `stopped` says which.
fn wait_tool(ms: u64, stopped: Arc<AtomicBool>) -> dudko_agent::AgentTool {
    let mut tool = define_tool(
        "Wait a moment.",
        json!({"type": "object", "properties": {}}),
        move |_input, ctx| {
            let stopped = stopped.clone();
            async move {
                tokio::select! {
                    _ = tokio::time::sleep(Duration::from_millis(ms)) => {}
                    _ = ctx.cancel.cancelled() => stopped.store(true, Ordering::SeqCst),
                }
                Ok(json!("waited"))
            }
        },
    );
    tool.read_only = true;
    tool
}

async fn run_logged(
    agent: &dudko_agent::Agent,
    options: RunOptions,
) -> (dudko_agent::Result<dudko_agent::RunResult>, Vec<Value>) {
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = events.clone();
    let result = tokio::time::timeout(
        Duration::from_secs(20),
        agent.run(
            "do the task",
            RunOptions {
                on_event: Some(Arc::new(move |e: &EventEnvelope| {
                    log.lock().unwrap().push(serde_json::to_value(e).unwrap())
                })),
                ..options
            },
        ),
    )
    .await
    .expect("the run ends");
    let events = events.lock().unwrap().clone();
    (result, events)
}

// ── the run lease ────────────────────────────────────────────────────────────────────────────

#[derive(Clone, Copy, PartialEq)]
enum Answer {
    Yes,
    No,
    Fail,
    Never,
}

struct TestLease {
    acquire: Answer,
    /// The renews answer `Yes` this many times, then `renew`.
    renew_ok: u32,
    renew: Answer,
    ttl_ms: Option<u64>,
    owner: Option<String>,
    acquired: Mutex<Vec<(String, RunLeaseOptions)>>,
    renewed: AtomicU32,
    released: Mutex<Vec<(String, String)>>,
}

impl TestLease {
    fn new(acquire: Answer, renew: Answer) -> Self {
        TestLease {
            acquire,
            renew_ok: 0,
            renew,
            ttl_ms: Some(1_000),
            owner: None,
            acquired: Mutex::default(),
            renewed: AtomicU32::new(0),
            released: Mutex::default(),
        }
    }
}

async fn answer(a: Answer) -> dudko_agent::Result<bool> {
    match a {
        Answer::Yes => Ok(true),
        Answer::No => Ok(false),
        Answer::Fail => Err(Error::msg("the lease store is down")),
        Answer::Never => std::future::pending().await,
    }
}

#[async_trait]
impl RunLease for TestLease {
    async fn acquire(&self, run_id: &str, options: &RunLeaseOptions) -> dudko_agent::Result<bool> {
        self.acquired
            .lock()
            .unwrap()
            .push((run_id.to_string(), options.clone()));
        answer(self.acquire).await
    }

    async fn renew(&self, _run_id: &str, _options: &RunLeaseOptions) -> dudko_agent::Result<bool> {
        let n = self.renewed.fetch_add(1, Ordering::SeqCst);
        if n < self.renew_ok {
            return Ok(true);
        }
        answer(self.renew).await
    }

    async fn release(&self, run_id: &str, owner: &str) -> dudko_agent::Result<()> {
        self.released
            .lock()
            .unwrap()
            .push((run_id.to_string(), owner.to_string()));
        Ok(())
    }

    fn ttl_ms(&self) -> Option<u64> {
        self.ttl_ms
    }

    fn owner(&self) -> Option<String> {
        self.owner.clone()
    }
}

fn lease_error(err: &Error) -> (bool, String) {
    match err {
        Error::RunLease { lost, reason, .. } => (*lost, reason.clone()),
        other => panic!("not a lease error: {other:?}"),
    }
}

#[tokio::test]
async fn a_held_lease_is_renewed_named_in_every_snapshot_and_released() {
    let server = waiting_server().await;
    let lease = Arc::new(TestLease {
        owner: Some("worker-7".into()),
        ..TestLease::new(Answer::Yes, Answer::Yes)
    });
    let store = Arc::new(MemoryRunStore::new());
    let mut config = config_on(&server);
    config.run_lease = Some(lease.clone());
    config.persistence = Some(store.clone());
    config
        .tools
        .insert("wait".into(), wait_tool(900, Arc::default()));
    let agent = create_agent(config).await.unwrap();
    assert_eq!(agent.lease_owner().as_deref(), Some("worker-7"));
    let (result, events) = run_logged(&agent, RunOptions::default()).await;
    let result = result.unwrap();
    assert_eq!(result.final_text, "the answer");
    let acquired = lease.acquired.lock().unwrap().clone();
    assert_eq!(acquired.len(), 1);
    assert_eq!(acquired[0].0, result.run_id);
    assert_eq!(
        acquired[0].1,
        RunLeaseOptions {
            owner: "worker-7".into(),
            ttl_ms: 1_000
        }
    );
    // Renewed every ttl / 3 while the step waited.
    assert!(lease.renewed.load(Ordering::SeqCst) >= 2);
    assert_eq!(
        lease.released.lock().unwrap().clone(),
        vec![(result.run_id.clone(), "worker-7".to_string())]
    );
    let snapshot = store.get(&result.run_id).unwrap();
    assert_eq!(snapshot["leaseOwner"], "worker-7");
    assert_eq!(snapshot["status"], "complete");
    assert!(of(&events, "lease.lost").is_empty());
    // A random owner per agent when the host names none, the same for every run.
    let mut config = config_on(&server);
    config.run_lease = Some(Arc::new(TestLease::new(Answer::Yes, Answer::Yes)));
    let agent = create_agent(config).await.unwrap();
    let owner = agent.lease_owner().unwrap();
    assert!(owner.starts_with("agent-"), "{owner}");
    assert_eq!(agent.lease_owner().unwrap(), owner);
    let none = create_agent(config_on(&server)).await.unwrap();
    assert_eq!(none.lease_owner(), None);
}

#[tokio::test]
async fn guard_a_lease_that_is_not_taken_runs_nothing_and_writes_nothing() {
    for (acquire, reason) in [(Answer::No, "refused"), (Answer::Fail, "error")] {
        let server = plain_server().await;
        let lease = Arc::new(TestLease::new(acquire, Answer::Yes));
        let store = Arc::new(MemoryRunStore::new());
        let mut config = config_on(&server);
        config.run_lease = Some(lease.clone());
        config.persistence = Some(store.clone());
        let agent = create_agent(config).await.unwrap();
        let (result, events) = run_logged(
            &agent,
            RunOptions {
                run_id: Some("run-L".into()),
                ..Default::default()
            },
        )
        .await;
        let err = result.unwrap_err();
        assert_eq!(lease_error(&err), (false, reason.to_string()));
        assert!(err.to_string().contains("could not be acquired"), "{err}");
        assert!(events.is_empty(), "{events:?}");
        assert!(server.requests().is_empty());
        assert!(store.get("run-L").is_none());
        // Nothing to give up: it was never held.
        assert!(lease.released.lock().unwrap().is_empty());
    }
}

#[tokio::test]
async fn guard_a_lost_lease_stops_the_run_and_nothing_more_is_written() {
    for (renew, reason) in [(Answer::No, "refused"), (Answer::Fail, "error")] {
        let server = waiting_server().await;
        let lease = Arc::new(TestLease::new(Answer::Yes, renew));
        let store = Arc::new(MemoryRunStore::new());
        let stopped = Arc::new(AtomicBool::new(false));
        let mut config = config_on(&server);
        config.run_lease = Some(lease.clone());
        config.persistence = Some(store.clone());
        config
            .tools
            .insert("wait".into(), wait_tool(5_000, stopped.clone()));
        let agent = create_agent(config).await.unwrap();
        let started = std::time::Instant::now();
        let (result, events) = run_logged(
            &agent,
            RunOptions {
                run_id: Some("run-L".into()),
                ..Default::default()
            },
        )
        .await;
        let err = result.unwrap_err();
        assert_eq!(lease_error(&err), (true, reason.to_string()));
        assert!(err.to_string().contains("the lease was lost"), "{err}");
        // Stopped at once, its tool's call included - not after the tool's five seconds.
        assert!(started.elapsed() < Duration::from_secs(3));
        let lost = of(&events, "lease.lost");
        assert_eq!(lost.len(), 1);
        assert_eq!(lost[0]["reason"], reason);
        assert_eq!(lost[0]["owner"], agent.lease_owner().unwrap());
        assert_eq!(lost[0].get("error").is_some(), reason == "error");
        // The run's record is as it stood when the lease was lost: no closing snapshot.
        let snapshot = store.get("run-L").unwrap();
        assert_eq!(snapshot["status"], "executing");
        // A lost lease is not ours to give up.
        assert!(lease.released.lock().unwrap().is_empty());
    }
}

#[tokio::test]
async fn guard_a_run_given_up_on_stops_renewing_and_gives_the_lease_up() {
    let server = waiting_server().await;
    let lease = Arc::new(TestLease::new(Answer::Yes, Answer::Yes));
    let mut config = config_on(&server);
    config.run_lease = Some(lease.clone());
    config
        .tools
        .insert("wait".into(), wait_tool(10_000, Arc::default()));
    let agent = create_agent(config).await.unwrap();
    // The host drops the run's future while its tool still works: nothing was cancelled.
    let run = agent.run(
        "do the task",
        RunOptions {
            run_id: Some("run-D".into()),
            ..Default::default()
        },
    );
    assert!(
        tokio::time::timeout(Duration::from_millis(900), run)
            .await
            .is_err()
    );
    tokio::time::sleep(Duration::from_millis(100)).await;
    let renewed = lease.renewed.load(Ordering::SeqCst);
    assert!(renewed >= 1);
    assert_eq!(
        lease
            .released
            .lock()
            .unwrap()
            .iter()
            .map(|(run, _)| run.as_str())
            .collect::<Vec<_>>(),
        ["run-D"]
    );
    tokio::time::sleep(Duration::from_millis(900)).await;
    assert_eq!(lease.renewed.load(Ordering::SeqCst), renewed);
}

#[tokio::test]
async fn guard_a_renew_that_never_answers_loses_the_lease_when_it_runs_out() {
    let server = waiting_server().await;
    let lease = Arc::new(TestLease::new(Answer::Yes, Answer::Never));
    let stopped = Arc::new(AtomicBool::new(false));
    let mut config = config_on(&server);
    config.run_lease = Some(lease.clone());
    config
        .tools
        .insert("wait".into(), wait_tool(5_000, stopped.clone()));
    let agent = create_agent(config).await.unwrap();
    let started = std::time::Instant::now();
    let (result, events) = run_logged(&agent, RunOptions::default()).await;
    let err = result.unwrap_err();
    assert_eq!(lease_error(&err), (true, "expired".to_string()));
    // Lost when the lease ran out (ttl after it was taken), not when the tool ended.
    let took = started.elapsed();
    assert!(took >= Duration::from_millis(900), "{took:?}");
    assert!(took < Duration::from_secs(3), "{took:?}");
    assert_eq!(of(&events, "lease.lost")[0]["reason"], "expired");
}

#[tokio::test]
async fn a_run_whose_lease_is_lost_appends_nothing_after_it() {
    // Lost while the step waits: the tool's result is never appended.
    let server = waiting_server().await;
    let lease = Arc::new(TestLease::new(Answer::Yes, Answer::No));
    let store = Arc::new(MemoryRunStore::with_journal());
    let mut config = config_on(&server);
    config.run_lease = Some(lease.clone());
    config.persistence = Some(store.clone());
    config
        .tools
        .insert("wait".into(), wait_tool(5_000, Arc::default()));
    let agent = create_agent(config).await.unwrap();
    let (result, _) = run_logged(
        &agent,
        RunOptions {
            run_id: Some("run-J".into()),
            ..Default::default()
        },
    )
    .await;
    assert!(result.is_err());
    let entries = store.run_journal().unwrap().entries("run-J");
    // The reply that asked for the call is on record; nothing after the loss is.
    assert!(entries.iter().any(|e| e["kind"] == "model"));
    assert!(!entries.iter().any(|e| e["kind"] == "tool"), "{entries:?}");
}

#[tokio::test]
async fn guard_a_lease_that_cannot_work_is_refused_at_create_agent() {
    let server = plain_server().await;
    let cases: Vec<(Option<u64>, Option<String>, &str)> = vec![
        (Some(999), None, "runLease.ttlMs"),
        (Some(2_147_483_648), None, "runLease.ttlMs"),
        (Some(1_000), Some("   ".into()), "runLease.owner"),
        (Some(1_000), Some("o".repeat(257)), "runLease.owner"),
    ];
    for (ttl_ms, owner, named) in cases {
        let mut config = config_on(&server);
        config.run_lease = Some(Arc::new(TestLease {
            ttl_ms,
            owner,
            ..TestLease::new(Answer::Yes, Answer::Yes)
        }));
        let Err(err) = create_agent(config).await else {
            panic!("refused")
        };
        assert!(matches!(err, Error::Config(_)), "{err:?}");
        assert!(err.to_string().contains(named), "{err}");
    }
    // The bounds themselves are allowed.
    for (ttl_ms, owner) in [
        (Some(1_000), Some("o".repeat(256))),
        (Some(2_147_483_647), None),
        (None, None),
    ] {
        let mut config = config_on(&server);
        config.run_lease = Some(Arc::new(TestLease {
            ttl_ms,
            owner,
            ..TestLease::new(Answer::Yes, Answer::Yes)
        }));
        assert!(create_agent(config).await.is_ok());
    }
}

/// A parent whose executor delegates to an in-process subagent once, then answers.
async fn delegating_server() -> common::Server {
    serve_with(|_, seen| {
        let results = seen.body["messages"]
            .as_array()
            .map(|m| m.iter().filter(|m| m["role"] == "tool").count())
            .unwrap_or(0);
        if system_of(seen).contains("You are the EXECUTOR") && results == 0 {
            openai_tool_call("researcher", json!({"task": "look it up"}))
        } else {
            say(seen, "the answer")
        }
    })
    .await
}

#[tokio::test]
async fn guard_an_in_process_subagent_runs_under_its_callers_lease() {
    let (parent, child) = (delegating_server().await, plain_server().await);
    let lease = Arc::new(TestLease::new(Answer::Yes, Answer::Yes));
    // The host gave the child the same lease (a copy of its own config): it is dropped.
    let mut child_config = config_on(&child);
    child_config.run_lease = Some(lease.clone());
    let mut tool = create_subagent_tool(SubagentToolOptions::in_process(
        "researcher",
        "Looks things up.",
        child_config,
    ))
    .unwrap();
    tool.read_only = true;
    let mut config = config_on(&parent);
    config.run_lease = Some(lease.clone());
    config.tools.insert("researcher".into(), tool);
    let agent = create_agent(config).await.unwrap();
    let (result, _) = run_logged(&agent, RunOptions::default()).await;
    let result = result.unwrap();
    assert_eq!(result.final_text, "the answer");
    assert!(!child.requests().is_empty(), "the child ran");
    // Taken once - by the run the host started - and given up once.
    let acquired = lease.acquired.lock().unwrap().clone();
    assert_eq!(acquired.len(), 1, "{:?}", acquired);
    assert_eq!(acquired[0].0, result.run_id);
    assert_eq!(lease.released.lock().unwrap().len(), 1);
}

// ── shared limits ────────────────────────────────────────────────────────────────────────────

#[derive(Default)]
struct Limits {
    refuse: bool,
    /// Held this long before a call goes.
    wait_ms: u64,
    before: Mutex<Vec<ModelCall>>,
    after: Mutex<Vec<(ModelCall, Usage, bool)>>,
}

#[async_trait]
impl SharedLimits for Limits {
    async fn before_model_call(
        &self,
        call: &ModelCall,
        _cancel: &CancellationToken,
    ) -> dudko_agent::Result<()> {
        self.before.lock().unwrap().push(call.clone());
        if self.wait_ms > 0 {
            tokio::time::sleep(Duration::from_millis(self.wait_ms)).await;
        }
        if self.refuse {
            return Err(Error::msg("the tenant's budget is spent"));
        }
        Ok(())
    }

    async fn after_model_call(
        &self,
        call: &ModelCall,
        usage: &Usage,
        ok: bool,
    ) -> dudko_agent::Result<()> {
        self.after.lock().unwrap().push((call.clone(), *usage, ok));
        Ok(())
    }
}

/// Every stage: a plan of one step, a replan, the answer.
async fn staged_server() -> common::Server {
    serve_with(|_, seen| {
        let system = system_of(seen);
        if system.contains("You are the PLANNER") {
            say(
                seen,
                r#"{"thought": "", "steps": [{"description": "answer"}]}"#,
            )
        } else if system.contains("You are the REPLANNER") {
            say(seen, r#"{"decision": "continue", "reason": "fine"}"#)
        } else if system.contains("You are the EXECUTOR") {
            say(seen, "worked on it")
        } else {
            say(seen, "the final answer")
        }
    })
    .await
}

async fn settle_after(limits: &Limits, count: usize) {
    for _ in 0..200 {
        if limits.after.lock().unwrap().len() >= count {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
}

#[tokio::test]
async fn every_stage_asks_before_its_call_and_is_told_what_it_used() {
    let server = staged_server().await;
    let limits = Arc::new(Limits::default());
    let mut config = AgentConfig::new(spec(&server, "test-model"));
    config.tool_mode = ToolMode::Native;
    config.shared_limits = Some(limits.clone());
    let agent = create_agent(config).await.unwrap();
    let (result, _) = run_logged(&agent, RunOptions::default()).await;
    let result = result.unwrap();
    assert_eq!(result.final_text, "the final answer");
    let before = limits.before.lock().unwrap().clone();
    let stages: Vec<&str> = before.iter().map(|c| c.stage.as_str()).collect();
    assert!(stages.contains(&"planner"), "{stages:?}");
    assert!(stages.contains(&"executor"), "{stages:?}");
    assert!(stages.contains(&"synthesizer"), "{stages:?}");
    // One question per request the provider got.
    assert_eq!(before.len(), server.requests().len());
    for call in &before {
        assert_eq!(call.run_id.as_deref(), Some(result.run_id.as_str()));
        assert_eq!(call.model_id, "test-model");
        assert!(call.estimated_input_tokens.unwrap() > 0);
    }
    settle_after(&limits, before.len()).await;
    let after = limits.after.lock().unwrap().clone();
    assert_eq!(after.len(), before.len());
    assert!(after.iter().all(|(_, _, ok)| *ok));
}

#[tokio::test]
async fn guard_a_refused_call_is_never_sent_and_never_retried() {
    let server = plain_server().await;
    let limits = Arc::new(Limits {
        refuse: true,
        ..Default::default()
    });
    let mut config = config_on(&server);
    config.shared_limits = Some(limits.clone());
    let agent = create_agent(config).await.unwrap();
    let (result, events) = run_logged(&agent, RunOptions::default()).await;
    let result = result.unwrap();
    assert!(server.requests().is_empty(), "nothing reached the provider");
    // Asked once: a refusal is not retried.
    assert_eq!(limits.before.lock().unwrap().len(), 1);
    let error = events
        .iter()
        .find(|e| e["type"] == "step.complete" || e["type"] == "error")
        .map(|e| e.to_string())
        .unwrap_or_default();
    assert!(
        error.contains("refused by sharedLimits.beforeModelCall")
            || result
                .final_text
                .contains("refused by sharedLimits.beforeModelCall"),
        "{events:?}"
    );
    // A call that was never let through is never reported as ended.
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert!(limits.after.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_call_waits_for_its_turn() {
    let server = plain_server().await;
    let limits = Arc::new(Limits {
        wait_ms: 300,
        ..Default::default()
    });
    let mut config = config_on(&server);
    config.shared_limits = Some(limits.clone());
    let agent = create_agent(config).await.unwrap();
    let started = std::time::Instant::now();
    let (result, _) = run_logged(&agent, RunOptions::default()).await;
    assert_eq!(result.unwrap().final_text, "the answer");
    assert!(started.elapsed() >= Duration::from_millis(300));
}

#[tokio::test]
async fn guard_an_in_process_subagent_is_spent_for_the_run_the_host_started() {
    let (parent, child) = (delegating_server().await, plain_server().await);
    let limits = Arc::new(Limits::default());
    // The child's own agent has no hooks: it asks the calling run's.
    let mut child_config = AgentConfig::new(spec(&child, "child-model"));
    child_config.tool_mode = ToolMode::Native;
    child_config.planning = Planning::Off;
    child_config.synthesize = Synthesize::Off;
    child_config.replan = false;
    let mut tool = create_subagent_tool(SubagentToolOptions::in_process(
        "researcher",
        "Looks things up.",
        child_config,
    ))
    .unwrap();
    tool.read_only = true;
    let mut config = config_on(&parent);
    config.shared_limits = Some(limits.clone());
    config.tools.insert("researcher".into(), tool);
    let agent = create_agent(config).await.unwrap();
    let (result, _) = run_logged(&agent, RunOptions::default()).await;
    let result = result.unwrap();
    let before = limits.before.lock().unwrap().clone();
    let child_calls: Vec<&ModelCall> = before
        .iter()
        .filter(|c| c.model_id == "child-model")
        .collect();
    assert_eq!(child_calls.len(), child.requests().len());
    assert!(!child_calls.is_empty());
    // Every call - the child's too - carries the root run's id.
    assert!(
        before
            .iter()
            .all(|c| c.run_id.as_deref() == Some(result.run_id.as_str())),
        "{before:?}"
    );
}

// ── the journal: compaction calls, replays and the hooks ─────────────────────────────────────

/// A run whose stored conversation is over the threshold: the history is summarised first.
async fn compacting_config(server: &common::Server, store: Arc<dyn RunPersistence>) -> AgentConfig {
    let memory = Arc::new(MemoryStore::new());
    for i in 0..8 {
        memory
            .append(
                "s",
                StoredMessage::new(
                    if i % 2 == 0 { "user" } else { "assistant" },
                    format!("turn {i}: {}", "words ".repeat(400)),
                ),
            )
            .await
            .unwrap();
    }
    let mut config = config_on(server);
    config.memory = Some(memory);
    config.session_id = Some("s".into());
    config.compaction = Some(CompactionConfig {
        context_window_tokens: Some(8_000),
        threshold_tokens: Some(2_500),
        keep_recent_turns: Some(2),
        ..Default::default()
    });
    config.persistence = Some(store);
    config
}

#[tokio::test]
async fn a_compaction_summary_is_in_the_journal_and_asks_the_shared_limits() {
    let server = serve_with(|_, seen| {
        if system_of(seen).contains("You are the EXECUTOR") {
            say(seen, "the answer")
        } else {
            say(seen, "a summary of the earlier turns")
        }
    })
    .await;
    let store = Arc::new(MemoryRunStore::with_journal());
    let limits = Arc::new(Limits::default());
    let mut config = compacting_config(&server, store.clone()).await;
    config.shared_limits = Some(limits.clone());
    let agent = create_agent(config).await.unwrap();
    let (result, events) = run_logged(
        &agent,
        RunOptions {
            run_id: Some("run-C".into()),
            ..Default::default()
        },
    )
    .await;
    assert_eq!(result.unwrap().final_text, "the answer");
    assert!(!of(&events, "context.compacted").is_empty(), "{events:?}");
    let entries = store.run_journal().unwrap().entries("run-C");
    assert!(
        entries
            .iter()
            .any(|e| e["kind"] == "model" && e["stage"] == "compaction"),
        "{entries:?}"
    );
    assert!(
        limits
            .before
            .lock()
            .unwrap()
            .iter()
            .any(|c| c.stage == "compaction")
    );
}

/// One step that calls `note`, then answers; `hang` holds the request with the note's result.
#[tokio::test]
async fn guard_a_replayed_call_never_reaches_the_shared_limits() {
    let hang = Arc::new(AtomicBool::new(true));
    let live: Arc<Mutex<Vec<usize>>> = Arc::default();
    let (h, l) = (hang.clone(), live.clone());
    let server = serve_with(move |_, seen| {
        let results = seen.body["messages"]
            .as_array()
            .map(|m| m.iter().filter(|m| m["role"] == "tool").count())
            .unwrap_or(0);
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
    let store = Arc::new(MemoryRunStore::with_journal());
    let make = |limits: Arc<Limits>| {
        let mut config = config_on(&server);
        config.persistence = Some(store.clone() as Arc<dyn RunPersistence>);
        config.shared_limits = Some(limits);
        config.tools.insert(
            "note".into(),
            define_tool(
                "Write a note.",
                json!({"type": "object", "properties": {"text": {"type": "string"}}}),
                |_input, _ctx| async move { Ok(json!({"written": true})) },
            ),
        );
        config
    };
    // The first attempt: the call is made, the run is stopped while the model holds the
    // request with its result.
    let first = Arc::new(Limits::default());
    let agent = create_agent(make(first.clone())).await.unwrap();
    let cancel = CancellationToken::new();
    let (stopper, seen) = (cancel.clone(), live.clone());
    tokio::spawn(async move {
        while seen.lock().unwrap().len() < 2 {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        stopper.cancel();
    });
    let (result, _) = run_logged(
        &agent,
        RunOptions {
            cancel: Some(cancel),
            run_id: Some("run-R".into()),
            ..Default::default()
        },
    )
    .await;
    assert!(result.unwrap().stopped);
    hang.store(false, Ordering::SeqCst);
    live.lock().unwrap().clear();
    // The resume replays the first reply from the journal: only the live call asks.
    let second = Arc::new(Limits::default());
    let agent = create_agent(make(second.clone())).await.unwrap();
    let (result, events) = run_logged(
        &agent,
        RunOptions {
            resume_from_run_id: Some("run-R".into()),
            ..Default::default()
        },
    )
    .await;
    assert_eq!(result.unwrap().final_text, "the note is written");
    assert!(of(&events, "journal.diverged").is_empty(), "{events:?}");
    assert_eq!(live.lock().unwrap().clone(), vec![1]);
    let asked = second.before.lock().unwrap().clone();
    assert_eq!(asked.len(), 1, "{asked:?}");
    assert_eq!(asked[0].run_id.as_deref(), Some("run-R"));
}

#[test]
fn guard_a_refused_call_and_a_lost_lease_never_escalate_to_a_stronger_tier() {
    use dudko_agent::tiers::is_escalatable_error;
    assert!(!is_escalatable_error(&Error::ModelCallRefused(
        "the executor call to m was refused by sharedLimits.beforeModelCall: no".into()
    )));
    assert!(!is_escalatable_error(&Error::RunLease {
        message: "run \"r\": the lease was lost".into(),
        run_id: "r".into(),
        owner: "o".into(),
        lost: true,
        reason: "refused".into(),
    }));
    assert_eq!(
        Error::ModelCallRefused(String::new()).name(),
        "ModelCallRefusedError"
    );
}

#[tokio::test]
async fn guard_a_worker_subagent_asks_the_calling_runs_limits_over_its_channel() {
    let (parent, child) = (delegating_server().await, plain_server().await);
    let limits = Arc::new(Limits::default());
    // The child's agent runs in a worker: the calling run's hooks are asked over the channel.
    let lease = Arc::new(TestLease::new(Answer::Yes, Answer::Yes));
    let mut child_config = config_on(&child);
    child_config.model = spec(&child, "child-model").into();
    child_config.run_lease = Some(lease.clone());
    let mut tool = create_subagent_tool(SubagentToolOptions::worker(
        "researcher",
        "Looks things up.",
        child_config,
    ))
    .unwrap();
    tool.read_only = true;
    let mut config = config_on(&parent);
    config.shared_limits = Some(limits.clone());
    config.run_lease = Some(lease.clone());
    config.tools.insert("researcher".into(), tool);
    let agent = create_agent(config).await.unwrap();
    let (result, _) = run_logged(&agent, RunOptions::default()).await;
    let result = result.unwrap();
    assert_eq!(result.final_text, "the answer");
    let before = limits.before.lock().unwrap().clone();
    let child_calls: Vec<&ModelCall> = before
        .iter()
        .filter(|c| c.model_id == "child-model")
        .collect();
    assert_eq!(child_calls.len(), child.requests().len());
    assert!(!child_calls.is_empty());
    // Every call - the child's too - carries the root run's id, and each ended was told.
    assert!(
        before
            .iter()
            .all(|c| c.run_id.as_deref() == Some(result.run_id.as_str())),
        "{before:?}"
    );
    for _ in 0..50 {
        if limits.after.lock().unwrap().len() >= before.len() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let after = limits.after.lock().unwrap().clone();
    assert!(
        after
            .iter()
            .filter(|(c, _, ok)| c.model_id == "child-model" && *ok)
            .all(|(c, _, _)| c.run_id.as_deref() == Some(result.run_id.as_str()))
    );
    assert_eq!(
        after
            .iter()
            .filter(|(c, _, _)| c.model_id == "child-model")
            .count(),
        child_calls.len()
    );
    // The lease was taken once, by the run the host started: the child's copy was dropped.
    assert_eq!(lease.acquired.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn guard_a_worker_subagents_call_the_calling_runs_limits_refuse_is_never_sent() {
    let (parent, child) = (delegating_server().await, plain_server().await);
    struct RefuseChild;
    #[async_trait]
    impl SharedLimits for RefuseChild {
        async fn before_model_call(
            &self,
            call: &ModelCall,
            _cancel: &CancellationToken,
        ) -> dudko_agent::Result<()> {
            if call.model_id == "child-model" {
                return Err(Error::msg("the tenant's budget is spent"));
            }
            Ok(())
        }
    }
    let limits = Arc::new(RefuseChild);
    let mut child_config = config_on(&child);
    child_config.model = spec(&child, "child-model").into();
    let mut tool = create_subagent_tool(SubagentToolOptions::worker(
        "researcher",
        "Looks things up.",
        child_config,
    ))
    .unwrap();
    tool.read_only = true;
    let mut config = config_on(&parent);
    config.shared_limits = Some(limits.clone());
    config.tools.insert("researcher".into(), tool);
    let agent = create_agent(config).await.unwrap();
    let (_, events) = run_logged(&agent, RunOptions::default()).await;
    assert!(child.requests().is_empty(), "a refused call is never sent");
    // The refusal reached the child's step, and its events came back to the calling run.
    assert!(
        of(&events, "subagent.event").iter().any(|e| e["event"]
            .to_string()
            .contains("refused by sharedLimits.beforeModelCall: the tenant's budget is spent")),
        "{events:?}"
    );
}

/// A hook that takes its time, as one that writes to a database does.
struct SlowEnds(std::sync::Mutex<(usize, usize)>);

#[async_trait::async_trait]
impl SharedLimits for SlowEnds {
    async fn before_model_call(
        &self,
        call: &ModelCall,
        _cancel: &CancellationToken,
    ) -> dudko_agent::Result<()> {
        if call.model_id == "child-model" {
            self.0.lock().unwrap().0 += 1;
        }
        Ok(())
    }

    async fn after_model_call(
        &self,
        call: &ModelCall,
        _usage: &Usage,
        _ok: bool,
    ) -> dudko_agent::Result<()> {
        tokio::time::sleep(Duration::from_millis(50)).await;
        if call.model_id == "child-model" {
            self.0.lock().unwrap().1 += 1;
        }
        Ok(())
    }
}

#[tokio::test]
async fn guard_the_end_of_a_worker_subagents_last_call_is_told_after_the_child_is_done() {
    for _ in 0..10 {
        let (parent, child) = (delegating_server().await, plain_server().await);
        let limits = Arc::new(SlowEnds(Default::default()));
        let mut child_config = config_on(&child);
        child_config.model = spec(&child, "child-model").into();
        let tool = create_subagent_tool(SubagentToolOptions::worker(
            "researcher",
            "Looks things up.",
            child_config,
        ))
        .unwrap();
        let mut config = config_on(&parent);
        config.shared_limits = Some(limits.clone());
        config.tools.insert("researcher".into(), tool);
        let agent = create_agent(config).await.unwrap();
        run_logged(&agent, RunOptions::default()).await.0.unwrap();
        let mut seen = (0, 0);
        for _ in 0..100 {
            seen = *limits.0.lock().unwrap();
            if seen.0 > 0 && seen.0 == seen.1 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert!(seen.0 > 0);
        assert_eq!(seen.0, seen.1, "asked, told");
    }
}
