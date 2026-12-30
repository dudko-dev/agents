//! Run persistence (`agent/persistence.ts`): checkpoints a run so that an app that is killed, a
//! crash or a closed window does not lose the work already done. The same hook names as the
//! other cores, as the methods of one trait a host's store implements.
//!
//! WHAT A CHECKPOINT IS. One is written when the plan is in hand (`on_run_start`) and again at
//! the end of every iteration of the step loop (`on_step_complete`), so it always names a
//! boundary: the steps finished so far, the steps still to run, and the counters. Resuming picks
//! up exactly there - the planner does not run again and a finished step is not repeated.
//!
//! WHAT IT IS NOT. A step that was in flight when the app died is NOT checkpointed - it runs
//! again from its start. For a read that is free; for a write it may apply twice, so a tool with
//! side effects should be idempotent (or the host should keep the consent gate on). A run
//! stopped or failed in the middle of a step closes with the run at that step's start (the step
//! still in `remaining`, not counted in `iterations`).
//!
//! Persistence is observability, not a correctness boundary: a hook that fails is reported as a
//! warning and the run carries on. The one exception is `on_run_resume`: a resume whose attempt
//! cannot be put on record is refused (see [`record_resume`]).
//!
//! What a store returns is NOT trusted: a snapshot is read back through [`RunSnapshot::from_json`]
//! and checked by [`resolve_resume`] before a run continues from it.

use super::journal::{MemoryRunJournal, RunJournal};
use crate::error::{Error, Result};
use crate::loop_types::{Plan, PlanStep, StepResult, Usage};
use async_trait::async_trait;
use regex::Regex;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex};

/// `Executing` and `Waiting` are the non-terminal statuses the runtime writes. `Waiting`: the
/// run parked (`persistence.journal`) and waits for `parked.items`; resume it with `answers`.
/// `Failed` and `Cancelled` can still be resumed (a stopped run is not a lost one), `Complete`
/// cannot.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RunStatus {
    Executing,
    Waiting,
    Complete,
    Failed,
    Cancelled,
}

impl RunStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            RunStatus::Executing => "executing",
            RunStatus::Waiting => "waiting",
            RunStatus::Complete => "complete",
            RunStatus::Failed => "failed",
            RunStatus::Cancelled => "cancelled",
        }
    }
}

/// What the user said while the run was going, and whether the replanner weighed it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UserUpdate {
    pub text: String,
    #[serde(default)]
    pub reconciled: bool,
}

/// One turn of the conversation a run was given.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConversationTurn {
    /// `user` | `assistant` | `system`
    pub role: String,
    pub content: String,
}

fn default_session() -> String {
    "default".into()
}

/// Read as given: an attempt that is not a whole number is kept as `-1`, which
/// [`resolve_resume`] refuses - never silently repaired.
fn attempt_as_given<'de, D: Deserializer<'de>>(d: D) -> std::result::Result<Option<i64>, D::Error> {
    Ok(match Value::deserialize(d)? {
        Value::Null => None,
        v => Some(v.as_i64().unwrap_or(-1)),
    })
}

/// Everything needed to continue a run from the end of an iteration. Its JSON is the TypeScript
/// object (camelCase, optional fields left out): a snapshot one core wrote reads in another.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunSnapshot {
    pub run_id: String,
    /// Milliseconds since the epoch.
    #[serde(default)]
    pub started_at: u64,
    pub status: RunStatus,
    /// The goal as first given: a resumed run uses THIS one, whatever `run()` is passed.
    #[serde(default)]
    pub goal: String,
    #[serde(default = "default_session")]
    pub session_id: String,
    /// The conversation the run's prompts carry. Written only by a run with a call journal (a
    /// replayed call must be asked with the same prompt); a resume uses it when it is there.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub history: Option<Vec<ConversationTurn>>,
    /// The plan as first created (a `revise` later changes `remaining`, not this).
    pub plan: Plan,
    pub remaining: Vec<PlanStep>,
    pub trace: Vec<StepResult>,
    /// The Orchestrator mode's part (`IOrchestratorSnapshot`): the graph and the definition the
    /// engine runs, the visits that finished in the order they did, the applied edits
    /// (`versions`, and `revisions` - what the engine was handed at which wave) and the last wave
    /// boundary passed (`wave`). A resume answers the visits from here and hands the edits again
    /// at the same waves; it runs the rest.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub orchestrator: Option<Value>,
    #[serde(default)]
    pub done: Vec<String>,
    #[serde(default)]
    pub findings: Vec<String>,
    /// The writes of failed steps the plan was revised after: each call's digest and its
    /// result. The same call made again is answered from here (`tiers::StepWrites`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub held_writes: Option<Vec<(String, Value)>>,
    #[serde(default)]
    pub usage: Usage,
    /// Steps executed so far (`max_iterations` counts these - across a crash).
    #[serde(default)]
    pub iterations: u32,
    #[serde(default)]
    pub revisions: u32,
    /// Tool calls counted so far (`max_tool_calls`).
    #[serde(default)]
    pub tool_calls: u32,
    /// Tool calls that went through: `RunResult::applied`.
    #[serde(default)]
    pub applied: u32,
    #[serde(default)]
    pub skills: Vec<String>,
    /// Tools activated through `find_tools`, in order.
    #[serde(default)]
    pub discovered: Vec<String>,
    #[serde(default)]
    pub attachments: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub user_updates: Option<Vec<UserUpdate>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub escalations: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subagents_spawned: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub questions_asked: Option<u32>,
    /// The page context the run was started with (or the last one a delivered message sent),
    /// cleaned: a resume shows the stages the same.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page_context: Option<crate::page_context::CleanPageContext>,
    /// The attempt that wrote the snapshot: 1 for the run as first started, one more per resume.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "attempt_as_given"
    )]
    pub attempt: Option<i64>,
    /// With `config.run_lease`: the owner whose run wrote it (a store can refuse a write of
    /// anyone else - fencing).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lease_owner: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub completed_at: Option<u64>,
    /// Status `waiting`: what the run waits for. The rest of the snapshot is the run as it stood
    /// at the start of the step that parked: a resume replays that step from the journal.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parked: Option<super::journal::ParkedRun>,
}

impl RunSnapshot {
    /// The snapshot as a store keeps it.
    pub fn to_json(&self) -> Value {
        serde_json::to_value(self).unwrap_or(Value::Null)
    }

    /// A snapshot read back from a store. An error on a shape it cannot read: what a store
    /// returns is not trusted.
    pub fn from_json(raw: &Value) -> Result<RunSnapshot> {
        let snapshot: RunSnapshot = serde_json::from_value(raw.clone())
            .map_err(|e| Error::msg(format!("not a run snapshot: {e}")))?;
        if let Some(o) = &snapshot.orchestrator {
            if !o.get("graph").is_some_and(Value::is_object)
                || !o.get("definition").is_some_and(Value::is_object)
            {
                return Err(Error::msg(
                    "not a run snapshot: its orchestrator part has no graph",
                ));
            }
            let readable = o.get("visits").and_then(Value::as_array).is_some_and(|v| {
                v.iter().all(|v| {
                    v.get("nodeId").is_some_and(Value::is_string)
                        && v.get("visit").is_some_and(|n| n.is_i64() || n.is_u64())
                })
            });
            if !readable {
                return Err(Error::msg(
                    "not a run snapshot: its orchestrator visits are not readable",
                ));
            }
            // A resume hands the recorded edits to the engine again by their wave: one it cannot
            // place is not guessed at.
            let int = |v: &Value, key: &str| v.get(key).is_some_and(|n| n.is_i64() || n.is_u64());
            let edits = ["versions", "revisions"]
                .iter()
                .all(|key| match o.get(*key) {
                    None | Some(Value::Null) => true,
                    Some(Value::Array(list)) => list.iter().all(|e| {
                        int(e, "version")
                            && (*key == "versions" || int(e, "atWave"))
                            && (*key == "revisions" || e.get("graph").is_some_and(Value::is_object))
                    }),
                    Some(_) => false,
                });
            if !edits || !o.get("wave").is_none_or(|w| w.is_null() || w.is_i64()) {
                return Err(Error::msg(
                    "not a run snapshot: its orchestrator edits are not readable",
                ));
            }
        }
        Ok(snapshot)
    }
}

/// `config.persistence`: the store of a host. Every hook but `load_run` has a default that
/// does nothing; `on_run_resume` falls back to `on_step_complete`.
///
/// A run writes its snapshots one after another, each one whole. **A store must keep the last one
/// it was handed**: a stopped run does not wait for a checkpoint still being written - it gives
/// the write a second, then drops its future and writes the closing record. So a store whose
/// write goes on once its future is dropped (`spawn_blocking`, a spawned task, a request already
/// sent) must see to it that this older snapshot never replaces the newer one: number the writes
/// as they come, or make them one at a time.
#[async_trait]
pub trait RunPersistence: Send + Sync {
    /// The plan is in hand and the loop is about to start. Not called again on resume.
    async fn on_run_start(&self, _snapshot: &RunSnapshot) -> Result<()> {
        Ok(())
    }

    /// An iteration finished: a checkpoint to resume from.
    async fn on_step_complete(&self, _snapshot: &RunSnapshot) -> Result<()> {
        Ok(())
    }

    /// The run resolved: `complete`, `failed` or `cancelled` (it was stopped).
    async fn on_run_complete(&self, _snapshot: &RunSnapshot) -> Result<()> {
        Ok(())
    }

    /// A resume is starting: the loaded snapshot with the NEW `attempt` (status `executing`),
    /// written before the resumed run emits anything. NOT best-effort: an error fails the
    /// resume.
    async fn on_run_resume(&self, snapshot: &RunSnapshot) -> Result<()> {
        self.on_step_complete(snapshot).await
    }

    /// The run parked: the snapshot with status `waiting` and `parked`. Falls back to
    /// `on_step_complete`. NOT best-effort: an error fails the run - a park that is not on
    /// record could not be resumed with its answers.
    async fn on_run_park(&self, snapshot: &RunSnapshot) -> Result<()> {
        self.on_step_complete(snapshot).await
    }

    /// What `RunOptions::resume_from_run_id` reads. `None` when there is none.
    async fn load_run(&self, run_id: &str) -> Result<Option<RunSnapshot>>;

    /// The call journal (the Node core's `persistence.journal`): every language-model response
    /// and every tool result of a run, appended as it happens, so that a resume REPLAYS the
    /// step a crash or a stop interrupted instead of running it again. `None` (the default): a
    /// resumed run repeats that step from its start. See `agent/journal.rs`.
    fn journal(&self) -> Option<Arc<dyn RunJournal>> {
        None
    }
}

/// A store in memory: the last snapshot of every run, kept as JSON and read back through
/// [`RunSnapshot::from_json`] (as a store on disk would).
#[derive(Default)]
pub struct MemoryRunStore {
    runs: Mutex<HashMap<String, Value>>,
    journal: Option<Arc<MemoryRunJournal>>,
}

impl MemoryRunStore {
    pub fn new() -> Self {
        Self::default()
    }

    /// A store that also keeps the call journal of its runs.
    pub fn with_journal() -> Self {
        MemoryRunStore {
            runs: Mutex::default(),
            journal: Some(Arc::new(MemoryRunJournal::new())),
        }
    }

    /// The store's journal, when it keeps one.
    pub fn run_journal(&self) -> Option<&Arc<MemoryRunJournal>> {
        self.journal.as_ref()
    }

    /// The last snapshot of a run, as stored.
    pub fn get(&self, run_id: &str) -> Option<Value> {
        self.runs.lock().unwrap().get(run_id).cloned()
    }

    /// Put a snapshot's JSON under its run id (what a host restoring from elsewhere does).
    pub fn put(&self, run_id: &str, snapshot: Value) {
        self.runs
            .lock()
            .unwrap()
            .insert(run_id.to_string(), snapshot);
    }

    pub fn remove(&self, run_id: &str) -> bool {
        self.runs.lock().unwrap().remove(run_id).is_some()
    }

    /// The ids of the runs on record.
    pub fn run_ids(&self) -> Vec<String> {
        let mut ids: Vec<String> = self.runs.lock().unwrap().keys().cloned().collect();
        ids.sort();
        ids
    }

    fn save(&self, snapshot: &RunSnapshot) -> Result<()> {
        self.put(&snapshot.run_id, snapshot.to_json());
        Ok(())
    }
}

#[async_trait]
impl RunPersistence for MemoryRunStore {
    async fn on_run_start(&self, snapshot: &RunSnapshot) -> Result<()> {
        self.save(snapshot)
    }

    async fn on_step_complete(&self, snapshot: &RunSnapshot) -> Result<()> {
        self.save(snapshot)
    }

    async fn on_run_complete(&self, snapshot: &RunSnapshot) -> Result<()> {
        self.save(snapshot)
    }

    async fn load_run(&self, run_id: &str) -> Result<Option<RunSnapshot>> {
        self.get(run_id)
            .map(|raw| RunSnapshot::from_json(&raw))
            .transpose()
    }

    fn journal(&self) -> Option<Arc<dyn RunJournal>> {
        self.journal.clone().map(|j| j as Arc<dyn RunJournal>)
    }
}

static SAFE_RUN_ID: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[A-Za-z0-9_-]{1,128}$").unwrap());

/// A run id is 1-128 letters, digits, `_` or `-`: it names a record in a host's store (a file,
/// a key, a row), so nothing that could be a path or a query gets through.
pub fn assert_safe_run_id(run_id: &str, label: &str) -> Result<()> {
    if SAFE_RUN_ID.is_match(run_id) {
        Ok(())
    } else {
        Err(Error::Config(format!(
            "{label} must be 1-128 characters of letters, digits, \"_\" or \"-\""
        )))
    }
}

/// Load and validate the snapshot a `resume_from_run_id` names.
pub async fn resolve_resume(
    persistence: Option<&dyn RunPersistence>,
    resume_from_run_id: Option<&str>,
) -> Result<Option<RunSnapshot>> {
    let Some(id) = resume_from_run_id else {
        return Ok(None);
    };
    assert_safe_run_id(id, "resumeFromRunId")?;
    let Some(persistence) = persistence else {
        return Err(Error::msg(
            "resumeFromRunId requires `persistence.loadRun` to be implemented",
        ));
    };
    let Some(snapshot) = persistence.load_run(id).await? else {
        return Err(Error::msg(format!(
            "No persisted run found for runId \"{id}\""
        )));
    };
    assert_safe_run_id(&snapshot.run_id, "snapshot.runId")?;
    if snapshot.run_id != id {
        return Err(Error::msg(format!(
            "Persistence returned runId \"{}\" for resumeFromRunId \"{id}\"; refusing to resume on mismatch",
            snapshot.run_id
        )));
    }
    if snapshot.status == RunStatus::Complete {
        return Err(Error::msg(format!(
            "Run \"{id}\" is already complete; nothing to resume"
        )));
    }
    if snapshot.remaining.is_empty() && snapshot.orchestrator.is_none() {
        return Err(Error::msg(format!(
            "Run \"{id}\" has no steps left to run (status=\"{}\"); nothing to resume",
            snapshot.status.as_str()
        )));
    }
    if let Some(attempt) = snapshot.attempt
        && !(1..=i64::from(u32::MAX) - 1).contains(&attempt)
    {
        return Err(Error::msg(format!(
            "Run \"{id}\" has an invalid attempt ({attempt}); it must be a positive integer"
        )));
    }
    Ok(Some(snapshot))
}

/// The id a caller gives a fresh run: refused with `resume_from_run_id`, refused when the store
/// has a snapshot for it (resume that run instead). `None` when none was given.
pub async fn resolve_run_id(
    persistence: Option<&dyn RunPersistence>,
    run_id: Option<&str>,
    resume_from_run_id: Option<&str>,
) -> Result<Option<String>> {
    let Some(run_id) = run_id else {
        return Ok(None);
    };
    if resume_from_run_id.is_some() {
        return Err(Error::Config(
            "runId names a fresh run and cannot be combined with resumeFromRunId: a resume keeps the id of the run it resumes".into(),
        ));
    }
    assert_safe_run_id(run_id, "runId")?;
    if let Some(persistence) = persistence
        && let Some(snapshot) = persistence.load_run(run_id).await?
    {
        return Err(Error::msg(format!(
            "Run \"{run_id}\" already exists (status \"{}\"); resume it with resumeFromRunId instead of starting it again",
            snapshot.status.as_str()
        )));
    }
    // A run under that id began and stopped before its first snapshot: its journal would mix
    // with this run's. A store that cannot say is not a "no": the error is the caller's.
    if let Some(journal) = persistence.and_then(|p| p.journal()) {
        let entries = journal.load(run_id).await?;
        if !entries.is_empty() {
            return Err(Error::msg(format!(
                "Run \"{run_id}\" already has a call journal ({} entries) but no snapshot: it stopped before its plan was saved and cannot be resumed; clear its journal, or start the run under another id",
                entries.len()
            )));
        }
    }
    Ok(Some(run_id.to_string()))
}

/// The attempt a resume of `snapshot` runs as: one more than the attempt that wrote it.
pub fn resume_attempt_of(snapshot: &RunSnapshot) -> u32 {
    u32::try_from(snapshot.attempt.unwrap_or(1))
        .unwrap_or(1)
        .saturating_add(1)
}

/// A resume starts: its attempt goes on record BEFORE any of its events (`on_run_resume`, which
/// falls back to `on_step_complete`). An error when the store cannot record it: a crash before
/// the attempt's first checkpoint must not let the next resume reuse the number.
pub async fn record_resume(
    persistence: &dyn RunPersistence,
    resumed: &RunSnapshot,
    attempt: u32,
) -> Result<()> {
    let mut record = resumed.clone();
    record.status = RunStatus::Executing;
    record.attempt = Some(i64::from(attempt));
    record.text = None;
    record.error = None;
    record.completed_at = None;
    // What a parked run waited for is the journal's to know from here (its answers go on
    // record).
    record.parked = None;
    persistence.on_run_resume(&record).await.map_err(|err| {
        Error::msg(format!(
            "persistence.onRunResume threw while recording attempt {attempt} of run {}; the resume was refused: {err}",
            resumed.run_id
        ))
    })
}
