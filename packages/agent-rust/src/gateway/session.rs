//! A session of the gateway: its inbox, its turns, a turn that PARKS on a person and goes on
//! with the answers, the static subagent calls a parked turn waits for (each a child run on a
//! stream of its own), and its event streams. One lock per session, never held across an await:
//! the single writer of everything the session is - swarm-shared's `session-state.ts` reducer
//! (accept a message, an answer, a stop; take a turn; finish it; start and finish children) with
//! the turn's run in this process.
//!
//! A turn is one `Agent::run`. A question of the approval gate or `ask_user` PARKS it (the core's
//! journal): the run ends with its items, the session records them and waits for their answers;
//! once every item is answered the turn goes on as a resume of the same run (`resume_from_run_id`
//! with `answers`), under its next attempt. A call of a static subagent parks the same way, and the
//! session starts the child itself: the child's answer is the call's result.
//!
//! What must outlive the process is written to the gateway's store (`store.rs`) in the order it
//! changed: the state after every change of it, every event of every stream. A gateway that
//! opens on a store finds its sessions as they were: a parked turn still waits, and a turn (or a
//! child) that was running is planned again from its run's snapshot - as the swarm's `planTurn`
//! does: resumed, reported parked, done, or started afresh under its next run id.

use super::common::Common;
use super::rules::{
    Cursor, HttpError, Incoming, ParkedKind, TURN_END_ATTEMPT, TURN_START_ATTEMPT, answer_kind_of,
    answer_problem,
};
use super::store::{StoredRow, StoredSession};
use super::visitor::answer_not_allowed;
use crate::agent::{
    Agent, ParkedItem, ParkedRun, RunControl, RunOptions, RunPersistence, RunResult, RunSnapshot,
    RunStatus, create_run_control,
};
use crate::error::{Error, Result};
use crate::events::{AgentEvent, EventEnvelope};
use crate::loop_types::Usage;
use crate::memory::action_record::neutralize_action_records;
use crate::memory::store::ContextStore;
use crate::thinking::ThinkingConfig;
use crate::util::now_ms;
use futures::future::BoxFuture;
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{mpsc, oneshot, watch};
use tokio_util::sync::CancellationToken;

/// A stream's stored copy is rewritten only past twice this many rows (or twice what is kept).
pub(crate) const COMPACT_MIN_ROWS: usize = 32;
/// Ids of accepted messages kept to refuse a repeat.
const SEEN_KEPT: usize = 200;
/// Turn records kept in the state.
const TURNS_KEPT: usize = 20;
/// Items (answered or cancelled) kept to answer a late or repeated answer exactly.
pub(crate) const ITEMS_KEPT: usize = 256;
/// Answers held for a running turn before their item is on record.
pub(crate) const HELD_MAX: usize = 16;
/// A subagent child's answer at most (the swarm's `SUBAGENT_TEXT_MAX_CHARS`).
pub(crate) const SUBAGENT_TEXT_MAX_CHARS: usize = 32_000;
/// Where the child markers go in a turn's order (swarm-shared's): the parked attempt's slot,
/// `subagent.started` from this seq on, every later marker from SEQ + SPAN on.
pub(crate) const SUBAGENT_MARKER_SEQ: u32 = 1_073_741_824;
pub(crate) const SUBAGENT_MARKER_SPAN: u32 = 1_048_576;

/// The limits of a session.
#[derive(Debug, Clone, Copy)]
pub(crate) struct SessionLimits {
    pub max_queued_messages: usize,
    pub history_max_chars: usize,
    /// A stream's log: rows at most, and their JSON's bytes at most.
    pub max_events: usize,
    pub max_event_bytes: usize,
    /// Static subagent calls: started per round of a turn, and per session.
    pub subagents_per_round: usize,
    pub subagents_per_session: usize,
    /// A child whose run parks waits for the person (swarm's `CHILD_ASK=park`); otherwise its
    /// questions were refused inside it, and a park fails it.
    pub child_ask_park: bool,
    /// Pipeline calls: started per round of a turn, and per session.
    pub pipelines_per_round: usize,
    pub pipelines_per_session: usize,
    /// A session with nothing to do ends after this long (0: never).
    pub idle_timeout_ms: u64,
    /// The attempts of one turn (at least 1).
    pub max_turn_attempts: u32,
}

/// A pipeline's answer (and a node's text), at most (swarm-shared's `PIPELINE_TEXT_MAX_CHARS`).
pub(crate) const PIPELINE_TEXT_MAX_CHARS: usize = 32_000;
/// A pipeline's error, as its item's answer carries it (`PIPELINE_ERROR_MAX_CHARS`).
pub(crate) const PIPELINE_ERROR_MAX_CHARS: usize = 2_000;

/// A pipeline call's id for a client (swarm-shared's `pipelineWorkflowIdOf`).
pub(crate) fn pipeline_workflow_id(session: &str, run_id: &str, item: &str) -> String {
    format!("pipeline-{session}-{run_id}-{item}")
}

/// The request id an orchestrated turn's graph goes by (`graph-<turn>`, swarm-shared's
/// `graphItemIdOf`): its visits' streams are under it.
pub(crate) fn graph_item(turn: u32) -> String {
    format!("graph-{turn}")
}

/// The workflow id of an orchestrated turn's graph (swarm-shared's `graphWorkflowIdOf`); a
/// visit's is `<graph>.<node>.<visit>` (`pipelineNodeWorkflowIdOf`).
pub(crate) fn graph_workflow_id(session: &str, turn: u32) -> String {
    format!("graph-{session}-{turn}")
}

pub(crate) fn is_graph_item(item: &str) -> bool {
    item.strip_prefix("graph-").is_some_and(|n| {
        !n.is_empty() && !n.starts_with('0') && n.bytes().all(|b| b.is_ascii_digit())
    })
}

/// A node visit's stream key in the session (`<item>/<node>/<visit>`).
pub(crate) fn visit_stream(item: &str, node: &str, visit: u32) -> String {
    format!("{item}/{node}/{visit}")
}

/// How a pipeline's node gets its agent: by pipeline and node id.
pub(crate) type NodeAgentOf =
    Arc<dyn Fn(String, String) -> BoxFuture<'static, Result<Arc<Agent>>> + Send + Sync>;

/// A write to the store, in the order the session changed.
pub(crate) enum Write {
    State(String, Value),
    Row(String, StoredRow),
    /// A stream's stored copy rewritten to exactly these rows (the ones kept).
    Compact(String, Option<String>, Vec<StoredRow>),
    /// A shared store: the session's lease given up (after everything written before it).
    Release(String),
    Barrier(oneshot::Sender<()>),
}

impl Write {
    pub(crate) fn session_id(&self) -> Option<&str> {
        match self {
            Write::State(id, _)
            | Write::Row(id, _)
            | Write::Compact(id, ..)
            | Write::Release(id) => Some(id),
            Write::Barrier(_) => None,
        }
    }
}

/// What one attempt of a turn may still dispatch of one kind of child (swarm's
/// `ITurnInput.subagents` / `.pipelines`): per round (an attempt parks at its first round that
/// dispatches, so the attempt's count is the round's) and per session.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct Budget {
    pub per_round: usize,
    pub remaining: usize,
    pub dispatched: usize,
}

/// The budgets of the turn attempts running now, by run id: what a static subagent's (or a
/// pipeline's) dispatch reads when the model calls it.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct TurnBudget {
    pub subagents: Budget,
    pub pipelines: Budget,
}

pub(crate) type Budgets = Arc<Mutex<HashMap<String, TurnBudget>>>;

/// A call of a static subagent (`pipeline: false`) or a pipeline, as its dispatch takes it:
/// counted against the run's budget, or the refusal the model reads (swarm's
/// `subagentDispatch` / `pipelineDispatch`).
pub(crate) fn take_dispatch(
    budgets: &Budgets,
    run_id: Option<&str>,
    pipeline: bool,
    name: &str,
) -> std::result::Result<(), String> {
    let what = if pipeline { "pipeline" } else { "subagent" };
    let mut budgets = budgets.lock().unwrap();
    let Some(budget) = run_id.and_then(|id| budgets.get_mut(id)) else {
        return Err(format!(
            "{what} \"{name}\" can only be called from a turn of a session"
        ));
    };
    let b = if pipeline {
        &mut budget.pipelines
    } else {
        &mut budget.subagents
    };
    if b.dispatched >= b.per_round {
        return Err(format!(
            "{what} \"{name}\" refused: at most {} {what} calls in one round - make fewer calls at once",
            b.per_round
        ));
    }
    if b.dispatched >= b.remaining {
        return Err(format!(
            "{what} \"{name}\" refused: this session may start no more {what} calls - carry on without it"
        ));
    }
    b.dispatched += 1;
    Ok(())
}

/// Whether a session's stored state has work to go on with when nobody holds it (a shared
/// store's sweep takes such a session): a turn on record as running, messages waiting, or a
/// parked turn whose children were started.
#[cfg_attr(not(feature = "gateway-postgres"), allow(dead_code))]
pub(crate) fn state_is_busy(state: &Value) -> bool {
    if state.get("ended") == Some(&Value::Bool(true)) {
        return false;
    }
    let running = state.get("running").is_some_and(|r| !r.is_null());
    let inbox = state
        .get("inbox")
        .and_then(Value::as_array)
        .is_some_and(|a| !a.is_empty());
    let children = state
        .get("parked")
        .and_then(|p| p.get("children"))
        .and_then(Value::as_array)
        .is_some_and(|a| !a.is_empty());
    running || inbox || children
}

/// How a session gets the agent of a turn, and a subagent's.
pub(crate) type AgentOf =
    Arc<dyn Fn(Option<String>) -> BoxFuture<'static, Result<Arc<Agent>>> + Send + Sync>;

/// What every session of a gateway shares.
#[derive(Clone)]
pub(crate) struct Env {
    /// `None`: the session's agent; `Some(name)`: that static subagent's.
    pub agent_of: AgentOf,
    /// The static subagents' names (a parked call of one is a child the session starts).
    pub subagents: HashSet<String>,
    /// The agents' runs (snapshots and journal): a turn after a restart is planned from them.
    pub runs: Arc<dyn RunPersistence>,
    /// The store's writer; `None`: nothing outlives the process.
    pub persist: Option<mpsc::UnboundedSender<Write>>,
    pub limits: SessionLimits,
    /// The turn attempts' dispatch budgets.
    pub budgets: Budgets,
    /// The conversations (each agent's `memory`: `None` the session's, `Some(name)` a static
    /// subagent's), by the run's session id.
    pub memories: HashMap<Option<String>, Arc<dyn ContextStore>>,
    /// The pipelines, by name: their graphs (a parked call of one is a child the session starts).
    pub pipelines: HashMap<String, Arc<crate::pipeline::PipelinePlan>>,
    pub node_agent_of: NodeAgentOf,
    /// A shared store: a run whose lease this process could not take, or lost, means the
    /// session is (or may be) another process's - this one gives it up (`lose`), interrupted,
    /// and writes nothing more of it.
    pub lose: Option<LoseSession>,
    /// Runs and conversations in the storage ports: it is told whose each id is.
    pub common: Option<Arc<Common>>,
}

/// What a session that lost a run's lease calls (by its id).
pub(crate) type LoseSession = Arc<dyn Fn(&str) + Send + Sync>;

/// A run's lease was not taken, or was lost: on a shared store the session is given up.
fn lease_lost<T>(result: &Result<T>) -> bool {
    matches!(result, Err(Error::RunLease { .. }))
}

impl Env {
    fn durable(&self) -> bool {
        self.persist.is_some()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Message {
    id: String,
    text: String,
    at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    thinking: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    context: Option<Map<String, Value>>,
}

/// Who answered an item: the client, or the static subagent child the session started.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum By {
    Client,
    Subagent,
    Pipeline,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Answer {
    value: Map<String, Value>,
    by: By,
    at: u64,
}

/// A call of a static subagent, read from its parked item (swarm's `subagentCallOf`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SubagentCall {
    pub name: String,
    pub task: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub profile: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    request_id: String,
    kind: ParkedKind,
    question: Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    subagent: Option<SubagentCall>,
    /// A pipeline's call (`name`, `task`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pipeline: Option<SubagentCall>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Parked {
    turn: u32,
    run_id: String,
    run_no: u32,
    requests: Vec<Request>,
    input: String,
    message_ids: Vec<String>,
    started_at: u64,
    /// The steered messages the run took before it parked: the resumed run has them.
    #[serde(default)]
    steered: Vec<Message>,
    /// The parked attempt's slot in the turn's order (the child markers go there).
    turn_attempt: u32,
    /// The run's attempt base in the turn's order ([`RunningRec::attempt_base`]).
    #[serde(default, skip_serializing_if = "is_zero")]
    attempt_base: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    thinking: Option<String>,
    /// The requests a child was started for, in start order, and how many markers came after.
    #[serde(default)]
    children: Vec<String>,
    #[serde(default)]
    ended: u32,
    /// The children that wait for a person now.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    waiting: Vec<ChildWaiting>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum ItemState {
    Pending,
    Answered,
    Cancelled,
}

/// An item a parked turn waits for, as the answers route looks it up (swarm's parked row).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Row {
    pub kind: ParkedKind,
    pub turn: u32,
    pub run_id: String,
    pub state: ItemState,
    pub by: By,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subagent: Option<SubagentCall>,
    /// An item of a child's run (the child waits for it; swarm's `IParkedOwner`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub owner: Option<ChildOwner>,
}

/// The child an item belongs to: the parent turn's item it answers, and its workflow id.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ChildOwner {
    pub item_id: String,
    pub workflow_id: String,
}

/// A child's wait for a person (swarm-shared's `IChildWait`): what its parked run waits for,
/// the answers it has, whether it is over.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChildWait {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    parked: Option<ChildParked>,
    #[serde(default, with = "pairs")]
    answers: IndexMap<String, Answer>,
    #[serde(default)]
    closed: bool,
    #[serde(default)]
    parks: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChildParked {
    run_id: String,
    requests: Vec<Request>,
    since: u64,
}

/// A child of the parked turn that waits for a person, as the session's view shows it
/// (swarm-shared's `IChildWaiting`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChildWaiting {
    item_id: String,
    kind: String,
    name: String,
    workflow_id: String,
    run_id: String,
    requests: Vec<Request>,
    since: u64,
    events: String,
}

/// What an accepted answer was: its kind, whether it is held for an item to come, and the child
/// that takes it (the 202's `child`).
#[derive(Debug)]
pub(crate) struct Accepted202 {
    pub kind: ParkedKind,
    pub held: bool,
    pub child: Option<Value>,
}

/// What a restored session was in the middle of ([`Session::unfinished`]).
pub(crate) struct Unfinished {
    running: Option<RunningRec>,
    /// Subagent calls and pipeline calls of a parked turn that have no answer yet.
    children: Vec<(String, SubagentCall)>,
    pipelines: Vec<(String, SubagentCall)>,
}

/// What a running turn's run is: a fresh run or the resume of a parked or interrupted one.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RunningRec {
    turn: u32,
    message_ids: Vec<String>,
    started_at: u64,
    input: String,
    run_id: String,
    run_no: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    thinking: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    context: Option<Map<String, Value>>,
    /// The answers this run resumes with (`None`: not a resume of a park).
    #[serde(default, skip_serializing_if = "Option::is_none", with = "pairs_opt")]
    answers: Option<IndexMap<String, Map<String, Value>>>,
    /// A resume (of a park, or after a restart): the run is on record.
    #[serde(default)]
    resume: bool,
    #[serde(default = "one")]
    attempt: u32,
    /// Added to the run's own attempt numbers in the turn's order: the attempts the turn's
    /// earlier runs took (a run started again after a failure numbers its attempts from 1).
    #[serde(default, skip_serializing_if = "is_zero")]
    attempt_base: u32,
    /// Steered messages from before a park: already the run's.
    #[serde(default)]
    steered_before: Vec<Message>,
    /// Steered messages offered to this run, in order, and the ids it took - as its events say:
    /// a message is out of the session's hands only once a snapshot of the run has it, so what
    /// a run that goes on (or failed) really has is read from there ([`RunningRec::settle`]).
    #[serde(default)]
    steering: Vec<Message>,
    #[serde(default)]
    delivered: Vec<String>,
    /// The turn's graph, once the Orchestrator laid one out (the swarm's `pipeline` child
    /// `graph-<session>-<turn>`): its version and the visits at work.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    graph: Option<GraphChild>,
    #[serde(skip)]
    live: Option<Live>,
}

/// An orchestrated turn's graph as the session's child: the version its visits run on, and the
/// visits started and not ended (each a child of the graph, its own stream).
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct GraphChild {
    version: u32,
    #[serde(default)]
    open: Vec<OpenVisit>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct OpenVisit {
    node: String,
    visit: u32,
    from: Vec<String>,
}

fn one() -> u32 {
    1
}

fn is_zero(n: &u32) -> bool {
    *n == 0
}

/// What only the process has of a running turn.
#[derive(Clone)]
struct Live {
    cancel: CancellationToken,
    control: RunControl,
    /// Steered ids, until the run's `message.queued` names each.
    awaiting_queued: VecDeque<String>,
    /// The run's own id of a steered message -> the client's.
    by_control: HashMap<String, String>,
    /// The run's own `error` event of phase `run`: the turn failed.
    failed: Option<String>,
}

/// One stream's log in memory: bounded, the newest kept.
#[derive(Default)]
struct Log {
    rows: VecDeque<(Cursor, Arc<str>)>,
    bytes: usize,
    /// Rows in the store's copy of the stream (an appended file keeps the ones the bound
    /// dropped here): once they are twice what is kept, the store's copy is rewritten.
    stored: usize,
}

/// The parked turn, while `item`'s child is still to be started for it: waited for, not
/// answered and not at work already. What a recovery read may no longer be so - a stop or an
/// answer came in between.
fn parked_for_child<'a>(s: &'a State, item: &str) -> Option<&'a Parked> {
    s.parked.as_ref().filter(|p| {
        p.children.iter().any(|c| c == item)
            && !s.answers.contains_key(item)
            && !s.children.contains_key(item)
    })
}

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct State {
    /// When the session last had something to do (a message, an answer, a turn or a child that
    /// ended): its idle time counts from here.
    #[serde(default)]
    active_at: u64,
    turn: u32,
    inbox: Vec<Message>,
    seen: VecDeque<String>,
    dropped: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    running: Option<RunningRec>,
    stopping: bool,
    ending: bool,
    ended: bool,
    history: Vec<(String, String)>,
    turns: Vec<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    parked: Option<Parked>,
    /// Answers: to the parked turn's requests, and those held while a turn runs.
    #[serde(default, with = "pairs")]
    answers: IndexMap<String, Answer>,
    #[serde(default, with = "pairs")]
    items: IndexMap<String, Row>,
    #[serde(default)]
    subagents_started: usize,
    #[serde(default)]
    pipelines_started: usize,
    /// The finished node visits of each running pipeline call: a restart replays them.
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    pipeline_visits: HashMap<String, Vec<Value>>,
    /// The children's waits for a person, by the parent item.
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    child_waits: HashMap<String, ChildWait>,
    /// The visitor who started the session (`None`: an operator, or no auth).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    owner: Option<String>,
    #[serde(skip)]
    logs: HashMap<Option<String>, Log>,
    /// The children running now, by item: their stop.
    #[serde(skip)]
    children: HashMap<String, CancellationToken>,
    /// A waiting child's wake-up: an answer came.
    #[serde(skip)]
    child_wakes: HashMap<String, Arc<tokio::sync::Notify>>,
    /// The gateway is shutting down: what runs is interrupted, not stopped.
    #[serde(skip)]
    closing: bool,
    /// This process gave this copy of the session up: a write that still has it is refused.
    #[serde(skip)]
    retired: bool,
    /// The run number of each child started again after a restart (absent: its first run).
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    child_runs: HashMap<String, u32>,
}

/// Nothing runs or waits in it: it may leave memory to make room.
fn idle(s: &State) -> bool {
    s.ended
        || (s.running.is_none()
            && s.parked.is_none()
            && s.inbox.is_empty()
            && s.children.is_empty())
}

/// What became of a message.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Accepted {
    Queued,
    Steered,
    Duplicate,
    Full,
}

pub(crate) struct Session {
    pub id: String,
    env: Arc<Env>,
    state: Mutex<State>,
    /// Bumped on every new row: what an event stream waits on.
    rows: watch::Sender<u64>,
    /// Cancelled once this copy of the session is closed: its event streams end, and their
    /// clients connect again with their cursor.
    closed: CancellationToken,
}

fn ended(id: &str) -> HttpError {
    HttpError::new(409, "session_ended", format!("session {id} has ended"))
}

/// What a turn's run came to.
enum Outcome {
    Completed {
        text: String,
        usage: Usage,
    },
    Parked(ParkedRun),
    Stopped(Option<Usage>),
    Failed(String),
    /// The gateway shut down under it: nothing is recorded, a later open plans it again.
    Interrupted,
}

/// How a turn (or a child) on record goes on after a restart: swarm's `planTurn`.
enum Plan {
    Fresh,
    Resume,
    Done(Outcome),
}

/// How a run starts.
struct Start {
    run_id: String,
    resume: bool,
    input: String,
    context: Option<Map<String, Value>>,
    thinking: Option<String>,
    answers: Option<HashMap<String, Value>>,
}

/// A child's stream id (a static subagent's run in its own stream: `<session>/<item>`).
pub(crate) fn subagent_workflow_id(session: &str, run_id: &str, item: &str) -> String {
    format!("subagent-{session}-{run_id}-{item}")
}

/// A child's run id: from the session and the item (stable over attempts and restarts).
fn child_run_id(session: &str, item: &str, run_no: u32) -> String {
    let base = format!("sub-{session}-{item}");
    let base: String = base.chars().take(120).collect();
    if run_no <= 1 {
        base
    } else {
        format!("{base}-{run_no}")
    }
}

fn turn_run_id(session: &str, turn: u32, run_no: u32) -> String {
    if run_no <= 1 {
        format!("run-{session}-{turn}")
    } else {
        format!("run-{session}-{turn}-{run_no}")
    }
}

impl Session {
    pub fn new(id: String, env: Arc<Env>, owner: Option<String>) -> Arc<Self> {
        let session = Arc::new(Session {
            id,
            env,
            state: Mutex::new(State {
                owner,
                active_at: now_ms(),
                ..State::default()
            }),
            rows: watch::channel(0).0,
            closed: CancellationToken::new(),
        });
        session.save(&session.state.lock().unwrap());
        session
    }

    /// A session as a store gave it back. Its turn and children are not started here
    /// ([`Session::recover`]).
    pub fn restore(stored: StoredSession, env: Arc<Env>) -> Result<Arc<Self>> {
        let mut state: State = serde_json::from_value(stored.state)
            .map_err(|e| Error::msg(format!("gateway store: session {}: {e}", stored.id)))?;
        let mut rows = stored.rows;
        rows.sort_by(|a, b| (&a.stream, a.cursor).cmp(&(&b.stream, b.cursor)));
        let session = Arc::new(Session {
            id: stored.id,
            env,
            state: Mutex::new(State::default()),
            rows: watch::channel(0).0,
            closed: CancellationToken::new(),
        });
        for row in rows {
            let log = state.logs.entry(row.stream.clone()).or_default();
            log.stored += 1;
            if log.rows.back().is_some_and(|r| r.0 >= row.cursor) {
                continue;
            }
            let json: Arc<str> = row.event.into();
            log.bytes += json.len();
            log.rows.push_back((row.cursor, json));
            session.bound(log);
        }
        let streams: Vec<Option<String>> = state.logs.keys().cloned().collect();
        for stream in streams {
            session.compact(&mut state, stream.as_deref());
        }
        *session.state.lock().unwrap() = state;
        Ok(session)
    }

    /// A new session's state as a store keeps it (before anything happened in it).
    pub fn initial_state(owner: Option<String>) -> Value {
        serde_json::to_value(State {
            owner,
            active_at: now_ms(),
            ..State::default()
        })
        .unwrap_or_default()
    }

    /// Whether a turn or a child runs in this process now.
    pub fn is_live(&self) -> bool {
        let s = self.state.lock().unwrap();
        s.running.as_ref().is_some_and(|r| r.live.is_some()) || !s.children.is_empty()
    }

    /// Whether `item` is a pipeline call of this session (a pipeline answers it).
    pub fn has_pipeline_item(&self, item: &str) -> bool {
        self.state
            .lock()
            .unwrap()
            .items
            .get(item)
            .is_some_and(|row| row.by == By::Pipeline)
    }

    /// Say whose the run `id` is, before the core is handed it
    /// ([`GatewayBuilder::storage`](super::GatewayBuilder::storage)).
    fn claim_run(&self, id: &str) {
        if let Some(common) = &self.env.common {
            common.claim_run(id, &self.id, self.owner().as_deref());
        }
    }

    /// Say whose the conversation `id` is, likewise.
    pub fn claim_conversation(&self, id: &str) {
        if let Some(common) = &self.env.common {
            common.claim_conversation(id, &self.id, self.owner().as_deref());
        }
    }

    /// The visitor who started the session.
    pub fn owner(&self) -> Option<String> {
        self.state.lock().unwrap().owner.clone()
    }

    fn save(&self, s: &State) {
        if let (Some(tx), Ok(state)) = (&self.env.persist, serde_json::to_value(s)) {
            let _ = tx.send(Write::State(self.id.clone(), state));
        }
    }

    fn bound(&self, log: &mut Log) {
        // The log is bounded: the oldest rows go first, the newest always stays.
        while log.rows.len() > 1
            && (log.rows.len() > self.env.limits.max_events
                || log.bytes > self.env.limits.max_event_bytes)
        {
            let Some((_, json)) = log.rows.pop_front() else {
                break;
            };
            log.bytes -= json.len();
        }
    }

    fn append_to(&self, s: &mut State, stream: Option<&str>, cursor: Cursor, event: &Value) {
        let log = s.logs.entry(stream.map(str::to_string)).or_default();
        // A cursor is written once: a frame is never served twice.
        let at = log.rows.partition_point(|r| r.0 < cursor);
        if log.rows.get(at).is_some_and(|r| r.0 == cursor) {
            return;
        }
        let json: Arc<str> = event.to_string().into();
        log.bytes += json.len();
        log.rows.insert(at, (cursor, json.clone()));
        log.stored += 1;
        self.bound(log);
        if let Some(tx) = &self.env.persist {
            let _ = tx.send(Write::Row(
                self.id.clone(),
                StoredRow {
                    stream: stream.map(str::to_string),
                    cursor,
                    event: json.to_string(),
                },
            ));
        }
        self.compact(s, stream);
        self.rows.send_modify(|n| *n += 1);
    }

    /// The store's copy of a stream holds every row ever written; the log keeps the newest
    /// only. Once the copy holds twice what is kept (and more than a few), it is rewritten to the
    /// rows kept - in the writer's order, so a row appended after this is in the file after it.
    fn compact(&self, s: &mut State, stream: Option<&str>) {
        let Some(tx) = &self.env.persist else {
            return;
        };
        let Some(log) = s.logs.get_mut(&stream.map(str::to_string)) else {
            return;
        };
        if log.stored <= 2 * log.rows.len().max(COMPACT_MIN_ROWS) {
            return;
        }
        let rows = log
            .rows
            .iter()
            .map(|(cursor, json)| StoredRow {
                stream: stream.map(str::to_string),
                cursor: *cursor,
                event: json.to_string(),
            })
            .collect();
        log.stored = log.rows.len();
        let _ = tx.send(Write::Compact(
            self.id.clone(),
            stream.map(str::to_string),
            rows,
        ));
    }

    fn append(&self, s: &mut State, cursor: Cursor, event: &Value) {
        self.append_to(s, None, cursor, event);
    }

    /// The rows of a stream after `after`, at most `limit`. A cursor older than the kept rows
    /// gets them from the oldest one: every stored row after the cursor, and no word about the
    /// rest.
    pub fn rows_after(
        &self,
        stream: Option<&str>,
        after: Cursor,
        limit: usize,
    ) -> Vec<(Cursor, Arc<str>)> {
        let s = self.state.lock().unwrap();
        let Some(log) = s.logs.get(&stream.map(str::to_string)) else {
            return vec![];
        };
        let from = log.rows.partition_point(|r| r.0 <= after);
        log.rows.iter().skip(from).take(limit).cloned().collect()
    }

    pub fn subscribe(&self) -> watch::Receiver<u64> {
        self.rows.subscribe()
    }

    /// `None` while something runs or waits in it. Else where it stands among the sessions
    /// that may leave memory to make room - `(streamed, not ended, last active)`, the smallest
    /// goes first: those nobody streams, the ended ones and then the longest idle, and only
    /// then streamed ones (a stream closed for room comes back and reads its session in again).
    pub fn spare_rank(&self) -> Option<(bool, bool, u64)> {
        let s = self.state.lock().unwrap();
        idle(&s).then(|| (self.rows.receiver_count() > 0, !s.ended, s.active_at))
    }

    /// [`Session::retire`], only when nothing runs or waits in it - decided under the lock a
    /// write takes, so no write is accepted into a copy that leaves.
    pub fn retire_if_idle(&self) -> bool {
        {
            let mut s = self.state.lock().unwrap();
            if !idle(&s) {
                return false;
            }
            s.retired = true;
        }
        self.close();
        true
    }

    /// This process gives this copy up: it is closed, and a write that still has it is refused.
    pub fn retire(&self) {
        self.state.lock().unwrap().retired = true;
        self.close();
    }

    pub fn is_retired(&self) -> bool {
        self.state.lock().unwrap().retired
    }

    /// Cancelled once this copy is closed.
    pub fn closed(&self) -> &CancellationToken {
        &self.closed
    }

    /// The item `request_id` of this session, as the answers route sees it.
    pub fn item(&self, request_id: &str) -> Option<Row> {
        self.state.lock().unwrap().items.get(request_id).cloned()
    }

    // ── the routes ──

    pub fn accept_message(
        self: &Arc<Self>,
        m: Incoming,
        steer: bool,
    ) -> std::result::Result<Accepted, HttpError> {
        let message = Message {
            id: m.id,
            text: m.text,
            at: now_ms(),
            thinking: m.thinking,
            context: m.context,
        };
        let offered = {
            let mut s = self.state.lock().unwrap();
            if s.retired {
                return Err(super::unavailable());
            }
            if s.ended || s.ending {
                return Err(ended(&self.id));
            }
            if s.seen.contains(&message.id) {
                return Ok(Accepted::Duplicate);
            }
            let waiting = s.inbox.len() + s.running.as_ref().map_or(0, |r| r.steering.len());
            if waiting >= self.env.limits.max_queued_messages {
                s.dropped += 1;
                self.save(&s);
                return Ok(Accepted::Full);
            }
            s.active_at = now_ms();
            s.seen.push_back(message.id.clone());
            while s.seen.len() > SEEN_KEPT {
                s.seen.pop_front();
            }
            // Into the RUNNING turn only: never one being stopped, never a turn to come.
            let stopping = s.stopping;
            let offered = match s.running.as_mut().filter(|_| steer && !stopping) {
                Some(running) => match running.live.as_mut() {
                    Some(live) => {
                        running.steering.push(message.clone());
                        live.awaiting_queued.push_back(message.id.clone());
                        Some(live.control.clone())
                    }
                    None => {
                        s.inbox.push(message.clone());
                        None
                    }
                },
                None => {
                    s.inbox.push(message.clone());
                    None
                }
            };
            self.save(&s);
            offered
        };
        // Outside the lock: the control announces the message through the turn's event sink.
        if let Some(control) = offered {
            let sent = match &message.context {
                Some(context) => {
                    control.send_with_context(&message.text, &Value::Object(context.clone()))
                }
                None => control.send(&message.text),
            };
            if sent {
                return Ok(Accepted::Steered);
            }
            self.not_steered(message);
        }
        Ok(Accepted::Queued)
    }

    /// A message offered to a run that was over already: an ordinary message after all. A turn
    /// that ended in between has put it back in the queue itself (or dropped it, stopped): only
    /// a message still offered is queued here.
    fn not_steered(&self, message: Message) {
        let mut s = self.state.lock().unwrap();
        let Some(running) = s.running.as_mut() else {
            return;
        };
        let offered = running.steering.len();
        running.steering.retain(|x| x.id != message.id);
        if running.steering.len() == offered {
            return;
        }
        if let Some(live) = running.live.as_mut() {
            live.awaiting_queued.retain(|x| *x != message.id);
        }
        s.inbox.push(message);
        self.save(&s);
    }

    /// The client's answer to an item. `Ok(held)`: taken - `held` when its item is not on
    /// record yet (a turn runs; the answer is checked against the item when the turn parks).
    ///
    /// `allowed`: the kinds the caller may answer (`None`: every kind - an operator); an item of
    /// another kind is refused (403) before anything else is told about it.
    pub fn accept_answer(
        self: &Arc<Self>,
        request_id: &str,
        value: Map<String, Value>,
        allowed: Option<&[ParkedKind]>,
    ) -> std::result::Result<Accepted202, HttpError> {
        let refused = |kind: ParkedKind| allowed.is_some_and(|kinds| !kinds.contains(&kind));
        let mut s = self.state.lock().unwrap();
        if s.retired {
            return Err(super::unavailable());
        }
        let missing = || {
            HttpError::not_found(format!(
                "no parked turn of session {} waits for {request_id}",
                self.id
            ))
        };
        let invalid = |problem: String| HttpError::new(400, "invalid_answer", problem);
        if let Some(row) = s.items.get(request_id).cloned() {
            if row.state == ItemState::Cancelled {
                return Err(missing());
            }
            if refused(row.kind) {
                return Err(answer_not_allowed(Some(row.kind)));
            }
            match row.state {
                ItemState::Cancelled => return Err(missing()),
                ItemState::Answered => {
                    return Err(HttpError::new(
                        409,
                        "already_answered",
                        format!("{request_id} is answered already"),
                    ));
                }
                ItemState::Pending => {}
            }
            if row.by == By::Subagent {
                return Err(HttpError::new(
                    409,
                    "answered_by_subagent",
                    format!("a subagent answers {request_id}; stop the turn to give up on it"),
                ));
            }
            if row.by == By::Pipeline {
                return Err(HttpError::new(
                    409,
                    "answered_by_pipeline",
                    format!("a pipeline answers {request_id}; stop the turn to give up on it"),
                ));
            }
            if let Some(owner) = &row.owner {
                return self.answer_child(s, request_id, &row, owner, value);
            }
            // A pending item is a request of the parked turn: anything else is none.
            let open = s.parked.as_ref().is_some_and(|p| {
                p.run_id == row.run_id && p.requests.iter().any(|r| r.request_id == request_id)
            });
            if !open {
                return Err(missing());
            }
            if let Some(problem) = answer_problem(row.kind, &value) {
                return Err(invalid(problem));
            }
            s.answers.insert(
                request_id.to_string(),
                Answer {
                    value,
                    by: By::Client,
                    at: now_ms(),
                },
            );
            if let Some(item) = s.items.get_mut(request_id) {
                item.state = ItemState::Answered;
            }
            s.active_at = now_ms();
            self.save(&s);
            drop(s);
            self.pump();
            return Ok(Accepted202 {
                kind: row.kind,
                held: false,
                child: None,
            });
        }
        if s.ended {
            return Err(ended(&self.id));
        }
        // No item of that id. While a turn RUNS the event naming an item can reach the client
        // before the item is on record: the answer is held for the turn, and checked against the
        // real item when the turn parks.
        if s.running.is_none() {
            return Err(missing());
        }
        let kind = answer_kind_of(&value).ok_or_else(|| {
            invalid(
                "an answer is { \"approved\": true | false, \"reason\"?: \"...\" } or { \"output\": <JSON> } / { \"error\": \"...\" }"
                    .into(),
            )
        })?;
        if refused(kind) {
            return Err(answer_not_allowed(Some(kind)));
        }
        if let Some(problem) = answer_problem(kind, &value) {
            return Err(invalid(problem));
        }
        let held = s
            .answers
            .keys()
            .filter(|id| !s.items.contains_key(*id))
            .count();
        if held >= HELD_MAX && !s.answers.contains_key(request_id) {
            return Err(missing());
        }
        s.answers.insert(
            request_id.to_string(),
            Answer {
                value,
                by: By::Client,
                at: now_ms(),
            },
        );
        self.save(&s);
        Ok(Accepted202 {
            kind,
            held: true,
            child: None,
        })
    }

    /// An answer to an item of a child's run (swarm's `answerChild` + `acceptChildAnswer`): only
    /// for a child of THIS session's parked turn that is not over and waits for this very item;
    /// anything else is unknown.
    fn answer_child(
        &self,
        mut s: std::sync::MutexGuard<'_, State>,
        request_id: &str,
        row: &Row,
        owner: &ChildOwner,
        value: Map<String, Value>,
    ) -> std::result::Result<Accepted202, HttpError> {
        let missing = || {
            HttpError::not_found(format!(
                "no parked turn of session {} waits for {request_id}",
                self.id
            ))
        };
        let parent_open = s.parked.as_ref().is_some_and(|p| {
            p.children.contains(&owner.item_id)
                && owner.workflow_id == subagent_workflow_id(&self.id, &p.run_id, &owner.item_id)
        }) && !s.answers.contains_key(&owner.item_id);
        let waits = s.child_waits.get(&owner.item_id).is_some_and(|w| {
            !w.closed
                && w.parked.as_ref().is_some_and(|p| {
                    p.run_id == row.run_id && p.requests.iter().any(|r| r.request_id == request_id)
                })
        });
        if !parent_open || !waits {
            return Err(missing());
        }
        if let Some(problem) = answer_problem(row.kind, &value) {
            return Err(HttpError::new(400, "invalid_answer", problem));
        }
        let answer = Answer {
            value,
            by: By::Client,
            at: now_ms(),
        };
        if let Some(w) = s.child_waits.get_mut(&owner.item_id) {
            w.answers.insert(request_id.to_string(), answer);
        }
        if let Some(item) = s.items.get_mut(request_id) {
            item.state = ItemState::Answered;
        }
        self.save(&s);
        if let Some(wake) = s.child_wakes.get(&owner.item_id) {
            wake.notify_one();
        }
        Ok(Accepted202 {
            kind: row.kind,
            held: false,
            child: Some(json!({"itemId": owner.item_id, "workflowId": owner.workflow_id})),
        })
    }

    pub fn accept_stop(self: &Arc<Self>, end: bool) -> std::result::Result<(), HttpError> {
        {
            let mut s = self.state.lock().unwrap();
            if s.retired {
                return Err(super::unavailable());
            }
            if s.ended {
                return Err(ended(&self.id));
            }
            s.inbox.clear();
            if end {
                s.ending = true;
            }
            if let Some(running) = &s.running {
                if let Some(live) = &running.live {
                    live.cancel.cancel();
                }
                s.stopping = true;
            }
            // A parked turn ends as stopped: what it waited for is over with it.
            if let Some(parked) = s.parked.take() {
                for id in parked.requests.iter().map(|r| &r.request_id) {
                    s.answers.shift_remove(id);
                    if let Some(token) = s.children.remove(id) {
                        token.cancel();
                    }
                }
                let steered: Vec<String> = parked.steered.iter().map(|m| m.id.clone()).collect();
                let mut record = json!({
                    "turn": parked.turn,
                    "status": "stopped",
                    "messageIds": parked.message_ids,
                    "startedAt": parked.started_at,
                    "endedAt": now_ms(),
                    "runId": parked.run_id,
                });
                let mut end = json!({"type": "turn.ended", "turn": parked.turn, "status": "stopped", "runId": parked.run_id});
                if !steered.is_empty() {
                    record["steered"] = json!(steered);
                    end["steered"] = json!(steered);
                }
                record_turn(&mut s, record);
                Self::cancel_items(&mut s, parked.turn);
                self.append(&mut s, (parked.turn, TURN_END_ATTEMPT, 0), &end);
            }
            self.save(&s);
        }
        self.pump();
        Ok(())
    }

    fn cancel_items(s: &mut State, turn: u32) {
        for item in s.items.values_mut().filter(|i| i.turn == turn) {
            if item.state == ItemState::Pending {
                item.state = ItemState::Cancelled;
            }
        }
    }

    /// The session's state as the API shows it (swarm-shared's `view`).
    pub fn view(&self) -> std::result::Result<Value, HttpError> {
        let s = self.state.lock().unwrap();
        if s.ended {
            return Err(ended(&self.id));
        }
        let status = match (&s.running, &s.parked) {
            (Some(_), _) if s.stopping => "stopping",
            (Some(_), _) => "running",
            (None, Some(_)) => "parked",
            (None, None) => "idle",
        };
        let mut view = json!({
            "sessionId": self.id,
            "status": status,
            "turn": s.turn,
            "queued": s.inbox.iter().map(|m| json!({"id": m.id, "at": m.at})).collect::<Vec<_>>(),
            "dropped": s.dropped,
            "history": s.history.iter().map(|(role, content)| json!({"role": role, "content": content})).collect::<Vec<_>>(),
            "turns": s.turns,
        });
        if let Some(r) = &s.running {
            view["running"] = json!({
                "turn": r.turn,
                "messageIds": r.message_ids,
                "startedAt": r.started_at,
            });
            let steering: Vec<Value> = r
                .steering
                .iter()
                .filter(|m| !r.delivered.contains(&m.id))
                .map(|m| json!({"id": m.id, "at": m.at}))
                .collect();
            if !steering.is_empty() {
                view["steering"] = json!(steering);
            }
        }
        if let Some(p) = &s.parked {
            view["parked"] = json!({
                "turn": p.turn,
                "runId": p.run_id,
                "requests": p.requests.iter().map(|r| {
                    let mut out = json!({
                        "requestId": r.request_id,
                        "kind": r.kind.as_str(),
                        "question": r.question,
                    });
                    if let Some(call) = &r.subagent {
                        out["subagent"] = json!(call);
                    }
                    if let Some(call) = &r.pipeline {
                        out["pipeline"] = json!(call);
                    }
                    out
                }).collect::<Vec<_>>(),
                "answered": p.requests.iter().filter(|r| s.answers.contains_key(&r.request_id)).map(|r| r.request_id.clone()).collect::<Vec<_>>(),
            });
            if !p.waiting.is_empty() {
                view["parked"]["waiting"] = json!(p.waiting);
            }
        }
        if s.subagents_started > 0 {
            view["subagentsStarted"] = json!(s.subagents_started);
        }
        if s.pipelines_started > 0 {
            view["pipelinesStarted"] = json!(s.pipelines_started);
        }
        Ok(view)
    }

    /// The static subagent calls of the session (GET /sessions/:id/subagents).
    pub fn subagents(&self) -> Vec<Value> {
        let s = self.state.lock().unwrap();
        s.items
            .iter()
            .filter(|(_, row)| row.by == By::Subagent)
            .map(|(id, row)| {
                let mut out = json!({
                    "itemId": id,
                    "turn": row.turn,
                    "runId": row.run_id,
                    "state": row.state,
                    "workflowId": subagent_workflow_id(&self.id, &row.run_id, id),
                    "events": format!("/sessions/{}/subagents/{id}/events", self.id),
                });
                if let Some(call) = &row.subagent {
                    out["name"] = json!(call.name);
                    out["task"] = json!(call.task);
                    if let Some(profile) = &call.profile {
                        out["profile"] = json!(profile);
                    }
                }
                out
            })
            .collect()
    }

    /// Whether `item` is a static subagent call of this session (its stream is served).
    pub fn has_child(&self, item: &str) -> bool {
        self.state
            .lock()
            .unwrap()
            .items
            .get(item)
            .is_some_and(|row| row.by == By::Subagent)
    }

    // ── turns ──

    /// Start what there is to start: children of the parked turn, the parked turn's resume
    /// once every item has its answer, else the next turn; end the session when it is to end.
    pub fn pump(self: &Arc<Self>) {
        self.start_children();
        let start = {
            let mut s = self.state.lock().unwrap();
            if s.running.is_some() || s.ended || s.closing {
                return;
            }
            if let Some(parked) = &s.parked {
                let ready = parked
                    .requests
                    .iter()
                    .all(|r| s.answers.contains_key(&r.request_id));
                if !ready {
                    return;
                }
                let parked = s.parked.take().unwrap_or_else(|| unreachable!());
                let mut answers = IndexMap::new();
                for r in &parked.requests {
                    if let Some(a) = s.answers.shift_remove(&r.request_id) {
                        answers.insert(r.request_id.clone(), a.value);
                    }
                }
                s.running = Some(RunningRec {
                    turn: parked.turn,
                    message_ids: parked.message_ids,
                    started_at: parked.started_at,
                    input: parked.input,
                    run_id: parked.run_id,
                    run_no: parked.run_no,
                    thinking: parked.thinking,
                    context: None,
                    answers: Some(answers),
                    resume: true,
                    attempt: parked.turn_attempt,
                    attempt_base: parked.attempt_base,
                    steered_before: parked.steered,
                    steering: vec![],
                    delivered: vec![],
                    graph: None,
                    live: None,
                });
                s.stopping = false;
            } else if s.ending {
                s.ended = true;
                s.inbox.clear();
                self.save(&s);
                return;
            } else if s.inbox.is_empty() {
                return;
            } else {
                let batch: Vec<Message> = s.inbox.drain(..).collect();
                s.turn += 1;
                let turn = s.turn;
                let input = batch
                    .iter()
                    .map(|m| m.text.as_str())
                    .collect::<Vec<_>>()
                    .join("\n\n");
                let message_ids: Vec<String> = batch.iter().map(|m| m.id.clone()).collect();
                // Several queued messages, one turn: the latest message's thinking wins, and
                // only the latest context is shown (what the person looks at now).
                let thinking = batch.iter().rev().find_map(|m| m.thinking.clone());
                let context = batch.iter().rev().find_map(|m| m.context.clone());
                s.running = Some(RunningRec {
                    turn,
                    message_ids,
                    started_at: now_ms(),
                    input,
                    run_id: turn_run_id(&self.id, turn, 1),
                    run_no: 1,
                    thinking,
                    context,
                    answers: None,
                    resume: false,
                    attempt: 1,
                    attempt_base: 0,
                    steered_before: vec![],
                    steering: vec![],
                    delivered: vec![],
                    graph: None,
                    live: None,
                });
                s.stopping = false;
            }
            self.begin(&mut s)
        };
        self.spawn_turn(start, None);
    }

    /// The running record's turn begins in this process: its marker, its live parts.
    fn begin(&self, s: &mut State) -> (u32, Start, CancellationToken, RunControl) {
        let (cancel, control) = (CancellationToken::new(), create_run_control());
        let (started, pipelines) = (s.subagents_started, s.pipelines_started);
        let r = s.running.as_mut().unwrap_or_else(|| unreachable!());
        r.live = Some(Live {
            cancel: cancel.clone(),
            control: control.clone(),
            awaiting_queued: VecDeque::new(),
            by_control: HashMap::new(),
            failed: None,
        });
        let turn = r.turn;
        let limits = self.env.limits;
        self.env.budgets.lock().unwrap().insert(
            r.run_id.clone(),
            TurnBudget {
                subagents: Budget {
                    per_round: limits.subagents_per_round,
                    remaining: limits.subagents_per_session.saturating_sub(started),
                    dispatched: 0,
                },
                pipelines: Budget {
                    per_round: limits.pipelines_per_round,
                    remaining: limits.pipelines_per_session.saturating_sub(pipelines),
                    dispatched: 0,
                },
            },
        );
        let start = Start {
            run_id: r.run_id.clone(),
            resume: r.resume,
            input: r.input.clone(),
            context: r.context.clone(),
            thinking: r.thinking.clone(),
            answers: r.answers.as_ref().map(|a| {
                a.iter()
                    .map(|(k, v)| (k.clone(), Value::Object(v.clone())))
                    .collect()
            }),
        };
        let started = json!({"messageIds": r.message_ids, "input": r.input, "type": "turn.started", "turn": turn});
        self.append(s, (turn, TURN_START_ATTEMPT, 0), &started);
        self.save(s);
        (turn, start, cancel, control)
    }

    fn spawn_turn(
        self: &Arc<Self>,
        (turn, start, cancel, control): (u32, Start, CancellationToken, RunControl),
        plan: Option<Plan>,
    ) {
        let session = self.clone();
        tokio::spawn(async move {
            let (mut start, mut plan, mut tries) = (start, plan, 1u32);
            let outcome = loop {
                let (outcome, final_failure) = match plan.take() {
                    Some(Plan::Done(outcome)) => (outcome, true),
                    _ => {
                        let result = session
                            .run(None, turn, &start, cancel.clone(), Some(control.clone()))
                            .await;
                        let final_failure = match &result {
                            Ok(r) => r.failed_final,
                            Err(e) => e.is_final(),
                        };
                        let outcome = session.outcome_of(turn, result, cancel.is_cancelled());
                        (outcome, final_failure)
                    }
                };
                let retry = matches!(outcome, Outcome::Failed(_))
                    && !final_failure
                    && tries < session.env.limits.max_turn_attempts
                    && !cancel.is_cancelled();
                if !retry {
                    break outcome;
                }
                // Temporal's retry policy in the swarm: 1 s, doubled, at most 30 s.
                let delay = (1_000u64 << (tries - 1).min(5)).min(30_000);
                tokio::select! {
                    _ = cancel.cancelled() => {
                        break session.outcome_of(turn, Err(Error::aborted()), true);
                    }
                    _ = tokio::time::sleep(Duration::from_millis(delay)) => {}
                }
                tries += 1;
                match session.next_attempt(turn, &start.run_id).await {
                    Some((next, next_plan)) => {
                        start = next;
                        plan = next_plan;
                    }
                    None => break outcome,
                }
            };
            if matches!(outcome, Outcome::Failed(_)) {
                session.settle_failed(turn).await;
            }
            session.finish_turn(turn, outcome);
            session.pump();
        });
    }

    /// A turn that failed keeps the messages its run's record has: any other is the next turn.
    async fn settle_failed(&self, turn: u32) {
        let run_id = {
            let s = self.state.lock().unwrap();
            match s.running.as_ref().filter(|r| r.turn == turn) {
                Some(r) => r.run_id.clone(),
                None => return,
            }
        };
        let record = self.env.runs.load_run(&run_id).await.ok().flatten();
        let taken = record.as_ref().map(messages_of).unwrap_or_default();
        let mut s = self.state.lock().unwrap();
        if let Some(r) = s.running.as_mut().filter(|r| r.turn == turn) {
            r.settle(taken);
        }
    }

    /// The next attempt of a turn whose run failed: its run resumed from its snapshot, or -
    /// with nothing of it to resume - a fresh run under the turn's next run id, its attempts
    /// after the earlier run's in the turn's order. `None`: the turn is not running any more.
    async fn next_attempt(&self, turn: u32, run_id: &str) -> Option<(Start, Option<Plan>)> {
        let (plan, taken) = self.plan_as(run_id, false, false, true).await;
        let input = {
            let s = self.state.lock().unwrap();
            s.running.as_ref().filter(|r| r.turn == turn)?.input.clone()
        };
        if matches!(plan, Plan::Fresh) {
            self.forget_unanswered(None, &self.id, &input).await;
        }
        let mut s = self.state.lock().unwrap();
        let r = s.running.as_mut().filter(|r| r.turn == turn)?;
        if let Some(live) = r.live.as_mut() {
            live.failed = None;
        }
        r.settle(taken);
        match &plan {
            Plan::Fresh => {
                r.run_no += 1;
                r.run_id = turn_run_id(&self.id, r.turn, r.run_no);
                r.attempt_base = r.attempt;
                r.resume = false;
                r.answers = None;
            }
            Plan::Resume => {
                r.resume = true;
                r.answers = None;
            }
            Plan::Done(_) => {}
        }
        let start = Start {
            run_id: r.run_id.clone(),
            resume: r.resume,
            input: r.input.clone(),
            context: r.context.clone(),
            thinking: r.thinking.clone(),
            answers: None,
        };
        let limits = self.env.limits;
        let (started, pipelines) = (s.subagents_started, s.pipelines_started);
        // The new run's dispatch budget: what the session has left.
        let mut budgets = self.env.budgets.lock().unwrap();
        budgets.remove(run_id);
        budgets.insert(
            start.run_id.clone(),
            TurnBudget {
                subagents: Budget {
                    per_round: limits.subagents_per_round,
                    remaining: limits.subagents_per_session.saturating_sub(started),
                    dispatched: 0,
                },
                pipelines: Budget {
                    per_round: limits.pipelines_per_round,
                    remaining: limits.pipelines_per_session.saturating_sub(pipelines),
                    dispatched: 0,
                },
            },
        );
        drop(budgets);
        self.save(&s);
        Some((start, Some(plan)))
    }

    async fn run(
        self: &Arc<Self>,
        child: Option<String>,
        turn: u32,
        start: &Start,
        cancel: CancellationToken,
        control: Option<RunControl>,
    ) -> Result<RunResult> {
        let name = match &child {
            None => None,
            Some(item) => self
                .item(item)
                .and_then(|r| r.subagent)
                .map(|c| c.name)
                .or_else(|| Some(String::new())),
        };
        let agent = (self.env.agent_of)(name).await?;
        let on_event = {
            let (session, run_id, child) = (self.clone(), start.run_id.clone(), child.clone());
            Arc::new(move |e: &EventEnvelope| match &child {
                None => session.record(turn, &run_id, e),
                Some(item) => session.record_child(item, &run_id, e),
            })
        };
        let session_id = match &child {
            None => self.id.clone(),
            Some(item) => format!("{}-{item}", self.id),
        };
        self.claim_conversation(&session_id);
        self.claim_run(&start.run_id);
        let options = RunOptions {
            on_event: Some(on_event),
            cancel: Some(cancel),
            session_id: Some(session_id),
            control,
            thinking: start.thinking.clone().map(ThinkingConfig::level),
            ..Default::default()
        };
        if start.resume {
            agent
                .run(
                    "",
                    RunOptions {
                        resume_from_run_id: Some(start.run_id.clone()),
                        answers: start.answers.clone(),
                        ..options
                    },
                )
                .await
        } else {
            agent
                .run(
                    &start.input,
                    RunOptions {
                        run_id: Some(start.run_id.clone()),
                        context: start.context.clone().map(Value::Object),
                        ..options
                    },
                )
                .await
        }
    }

    fn outcome_of(&self, turn: u32, result: Result<RunResult>, stop_asked: bool) -> Outcome {
        let s = self.state.lock().unwrap();
        let failed = s
            .running
            .as_ref()
            .filter(|r| r.turn == turn)
            .and_then(|r| r.live.as_ref())
            .and_then(|l| l.failed.clone());
        let user_stop = stop_asked && s.stopping;
        let interrupted = stop_asked && s.closing && !s.stopping && self.env.durable();
        drop(s);
        if lease_lost(&result)
            && let Some(lose) = &self.env.lose
        {
            lose(&self.id);
            return Outcome::Interrupted;
        }
        match result {
            _ if interrupted => Outcome::Interrupted,
            Ok(r) if r.parked.is_some() && !user_stop => {
                Outcome::Parked(r.parked.unwrap_or_else(|| unreachable!()))
            }
            Ok(r) if r.stopped || (stop_asked && failed.is_some()) => {
                Outcome::Stopped(Some(r.usage))
            }
            Ok(r) => match failed {
                Some(why) => Outcome::Failed(why),
                None => Outcome::Completed {
                    text: r.final_text,
                    usage: r.usage,
                },
            },
            Err(_) if stop_asked => Outcome::Stopped(None),
            Err(err) => Outcome::Failed(err.to_string()),
        }
    }

    /// One event of the turn's run, into the session's log: tagged with its run, and - for a
    /// steered message - with the id the client sent.
    fn record(&self, turn: u32, run_id: &str, envelope: &EventEnvelope) {
        let Ok(mut event) = serde_json::to_value(envelope) else {
            return;
        };
        let mut s = self.state.lock().unwrap();
        let Some(running) = s.running.as_mut().filter(|r| r.turn == turn) else {
            return;
        };
        event["runId"] = json!(run_id);
        let attempt = running.attempt_base + envelope.attempt;
        running.attempt = attempt;
        let own_id = event["id"].as_str().map(str::to_string);
        let queued = (event["type"] == "message.queued")
            .then(|| running.queued_id(event["text"].as_str().unwrap_or_default()))
            .flatten();
        if let Some(live) = running.live.as_mut() {
            match (event["type"].as_str(), own_id) {
                (Some("message.queued"), Some(id)) => {
                    if let Some(message_id) = queued {
                        event["messageId"] = json!(message_id);
                        live.by_control.insert(id, message_id);
                    }
                }
                (Some("message.delivered"), Some(id)) => {
                    if let Some(message_id) = live.by_control.get(&id).cloned() {
                        event["messageId"] = json!(message_id);
                        running.delivered.push(message_id);
                    }
                }
                (Some("error"), _) if event["phase"] == "run" => {
                    live.failed = Some(event["error"].as_str().unwrap_or("the run failed").into());
                }
                _ => {}
            }
        }
        let kind = event["type"].as_str().unwrap_or_default().to_string();
        if kind == "orchestrator.graph" && running.graph.is_none() {
            running.graph = Some(GraphChild {
                version: event["version"].as_u64().unwrap_or(1) as u32,
                open: vec![],
            });
        }
        // The turn's graph is a child of the session (swarm's `pipeline` workflow
        // `graph-<session>-<turn>`), each node visit a child of the graph with a stream of its
        // own (`/pipelines/graph-<turn>/nodes/<node>/<visit>/events`): its `turn.started`, its
        // run's events, its `turn.ended`. The visit's run is on its stream only, as the swarm's
        // visit workflow writes it; the session's stream has the graph's own events.
        let mut visit_writes: Vec<(String, Cursor, Value)> = vec![];
        let mut on_session = true;
        if let Some(graph) = running.graph.as_mut() {
            let item = graph_item(turn);
            let workflow = graph_workflow_id(&self.id, turn);
            let node = event["nodeId"].as_str().unwrap_or_default().to_string();
            let visit = event["visit"].as_u64().unwrap_or(0) as u32;
            let started = |graph: &GraphChild, open: &OpenVisit, input: Option<&str>| {
                let mut body = json!({
                    "type": "turn.started",
                    "turn": 1,
                    "pipeline": "orchestrator",
                    "nodeId": open.node,
                    "visit": open.visit,
                    "from": open.from,
                    "parent": {"sessionId": self.id, "turn": turn},
                    "itemId": item,
                    "workflowId": format!("{workflow}.{}.{}", open.node, open.visit),
                    "version": graph.version,
                });
                if let Some(input) = input {
                    body["input"] = json!(crate::util::clip(input, PIPELINE_TEXT_MAX_CHARS));
                }
                (
                    visit_stream(&item, &open.node, open.visit),
                    (1, TURN_START_ATTEMPT, 0),
                    body,
                )
            };
            match kind.as_str() {
                "pipeline.revised" => {
                    graph.version = event["version"].as_u64().unwrap_or(1) as u32;
                }
                "pipeline.node.started" => {
                    event["workflowId"] = json!(format!("{workflow}.{node}.{visit}"));
                    event["events"] = json!(format!(
                        "/sessions/{}/pipelines/{item}/nodes/{node}/{visit}/events",
                        self.id
                    ));
                    if !graph
                        .open
                        .iter()
                        .any(|o| o.node == node && o.visit == visit)
                    {
                        let from = event["from"]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .filter_map(|f| f.as_str().map(str::to_string))
                            .collect();
                        graph.open.push(OpenVisit { node, visit, from });
                    }
                }
                "pipeline.node.finished" | "pipeline.node.failed" => {
                    if let Some(at) = graph
                        .open
                        .iter()
                        .position(|o| o.node == node && o.visit == visit)
                    {
                        let open = graph.open.remove(at);
                        // Its `turn.started` if its run wrote none (a cursor is written once).
                        visit_writes.push(started(graph, &open, None));
                        let failed = event["error"]
                            .as_str()
                            .or_else(|| event["failed"].as_str())
                            .map(str::to_string);
                        let mut end = json!({"type": "turn.ended", "turn": 1});
                        match failed {
                            Some(error) => {
                                end["status"] = json!("failed");
                                end["error"] = json!(error);
                            }
                            None => {
                                end["status"] = json!("completed");
                                end["text"] = event["text"].clone();
                                for key in ["usage", "route"] {
                                    if !event[key].is_null() {
                                        end[key] = event[key].clone();
                                    }
                                }
                            }
                        }
                        visit_writes.push((
                            visit_stream(&item, &open.node, open.visit),
                            (1, TURN_END_ATTEMPT, 0),
                            end,
                        ));
                    }
                }
                "subagent.event" => {
                    if let (Some(node), Some(visit), Some(seq)) = (
                        envelope.node_id.as_deref(),
                        envelope.visit,
                        event["event"]["seq"].as_u64(),
                    ) {
                        on_session = false;
                        let inner = event["event"].clone();
                        if inner["type"] == "run.start"
                            && let Some(open) = graph
                                .open
                                .iter()
                                .find(|o| o.node == node && o.visit == visit)
                        {
                            visit_writes.push(started(graph, open, inner["goal"].as_str()));
                        }
                        visit_writes.push((
                            visit_stream(&item, node, visit),
                            (1, attempt, seq as u32),
                            inner,
                        ));
                    }
                }
                _ => {}
            }
            if kind.starts_with("pipeline.") {
                event["runId"] = json!(item);
            }
        }
        if on_session {
            self.append(&mut s, (turn, attempt, envelope.seq as u32), &event);
        }
        for (stream, cursor, event) in visit_writes {
            self.append_to(&mut s, Some(&stream), cursor, &event);
        }
    }

    /// The visits of a turn's graph still at work when the turn ended: each one's stream ends
    /// `stopped` (the swarm's stop cancels the graph, and with it its visits).
    fn close_graph(&self, s: &mut State, turn: u32, graph: &GraphChild) {
        let item = graph_item(turn);
        let workflow = graph_workflow_id(&self.id, turn);
        for open in &graph.open {
            let stream = visit_stream(&item, &open.node, open.visit);
            let started = json!({
                "type": "turn.started",
                "turn": 1,
                "pipeline": "orchestrator",
                "nodeId": open.node,
                "visit": open.visit,
                "from": open.from,
                "parent": {"sessionId": self.id, "turn": turn},
                "itemId": item,
                "workflowId": format!("{workflow}.{}.{}", open.node, open.visit),
                "version": graph.version,
            });
            self.append_to(s, Some(&stream), (1, TURN_START_ATTEMPT, 0), &started);
            let end = json!({"type": "turn.ended", "turn": 1, "status": "stopped"});
            self.append_to(s, Some(&stream), (1, TURN_END_ATTEMPT, 0), &end);
        }
    }

    fn finish_turn(&self, turn: u32, outcome: Outcome) {
        let mut s = self.state.lock().unwrap();
        s.active_at = now_ms();
        if let Some(r) = s.running.as_ref().filter(|r| r.turn == turn) {
            self.env.budgets.lock().unwrap().remove(&r.run_id);
        }
        if matches!(outcome, Outcome::Interrupted) {
            // On record as running: the next open of the store plans the turn again.
            if let Some(r) = s.running.as_mut() {
                r.live = None;
            }
            return;
        }
        let Some(mut running) = s.running.take().filter(|r| r.turn == turn) else {
            return;
        };
        let stopping = s.stopping;
        s.stopping = false;
        // The steered messages the run took stay with the turn; the rest become ordinary
        // messages, in place - or are dropped with a stopped turn.
        let (taken, left): (Vec<Message>, Vec<Message>) = std::mem::take(&mut running.steering)
            .into_iter()
            .partition(|m| running.delivered.contains(&m.id));
        let mut steered_all = running.steered_before.clone();
        steered_all.extend(taken);
        let stopped = matches!(outcome, Outcome::Stopped(_)) || stopping;
        if !stopped {
            s.inbox.splice(0..0, left);
        }
        let steered: Vec<String> = steered_all.iter().map(|m| m.id.clone()).collect();
        if let Outcome::Parked(parked) = &outcome
            && !stopping
        {
            self.park(&mut s, running.clone_rec(), parked, steered_all, steered);
            return;
        }
        // Nothing waits for this turn's items any more.
        Self::cancel_items(&mut s, turn);
        let (status, text, error, usage) = match outcome {
            Outcome::Completed { text, usage } => ("completed", Some(text), None, Some(usage)),
            Outcome::Stopped(usage) => ("stopped", None, None, usage),
            Outcome::Parked(_) => ("stopped", None, None, None),
            Outcome::Failed(error) => ("failed", None, Some(error), None),
            Outcome::Interrupted => unreachable!("handled above"),
        };
        if status == "completed" {
            let mut said = vec![running.input.clone()];
            said.extend(steered_all.iter().map(|m| m.text.clone()));
            s.history.push(("user".into(), said.join("\n\n")));
            s.history
                .push(("assistant".into(), text.clone().unwrap_or_default()));
            let size = |h: &[(String, String)]| h.iter().map(|t| t.1.len()).sum::<usize>();
            while s.history.len() > 2 && size(&s.history) > self.env.limits.history_max_chars {
                s.history.drain(0..2);
            }
        }
        let mut record = json!({
            "turn": turn,
            "status": status,
            "messageIds": running.message_ids,
            "startedAt": running.started_at,
            "endedAt": now_ms(),
        });
        let mut end = json!({"type": "turn.ended", "turn": turn, "status": status});
        let mut both = |key: &str, value: Value| {
            record[key] = value.clone();
            end[key] = value;
        };
        if let Some(graph) = &running.graph {
            self.close_graph(&mut s, turn, graph);
        }
        if status != "failed" {
            // An orchestrated turn's answer is its graph's (swarm's `graphTurnOutcomeOf`).
            match &running.graph {
                Some(_) => {
                    both("runId", json!(graph_workflow_id(&self.id, turn)));
                    both("attempt", json!(1));
                }
                None => {
                    both("runId", json!(running.run_id));
                    both("attempt", json!(running.attempt));
                }
            }
        }
        if let Some(text) = text {
            both("text", json!(text));
        }
        if let Some(error) = error {
            both("error", json!(error));
        }
        if let (Some(usage), true) = (usage, status != "failed") {
            both("usage", json!(usage));
        }
        if !steered.is_empty() {
            both("steered", json!(steered));
        }
        record_turn(&mut s, record);
        self.append(&mut s, (turn, TURN_END_ATTEMPT, 0), &end);
        self.save(&s);
    }

    /// The turn parked: its items on record, the answers that came early kept where they fit.
    fn park(
        &self,
        s: &mut State,
        running: RunningRec,
        parked: &ParkedRun,
        steered_all: Vec<Message>,
        steered: Vec<String>,
    ) {
        let requests: Vec<Request> = parked
            .items
            .iter()
            .map(|item| self.request_of(item))
            .collect();
        for r in &requests {
            let by = if r.subagent.is_some() {
                By::Subagent
            } else if r.pipeline.is_some() {
                By::Pipeline
            } else {
                By::Client
            };
            // An answer that came before the item: taken only if it is the client's to give and
            // fits an item of this kind (it was checked by its own shape, which the client chose).
            let early = s.answers.get(&r.request_id).is_some_and(|a| {
                by == By::Client
                    && a.by == By::Client
                    && answer_kind_of(&a.value) == Some(r.kind)
                    && answer_problem(r.kind, &a.value).is_none()
            });
            if !early {
                s.answers.shift_remove(&r.request_id);
            }
            s.items.insert(
                r.request_id.clone(),
                Row {
                    kind: r.kind,
                    turn: running.turn,
                    run_id: running.run_id.clone(),
                    state: if early {
                        ItemState::Answered
                    } else {
                        ItemState::Pending
                    },
                    by,
                    subagent: r.subagent.clone().or_else(|| r.pipeline.clone()),
                    owner: None,
                },
            );
        }
        // Answers held for ids this park did not name answer nothing.
        let open: HashSet<&str> = requests.iter().map(|r| r.request_id.as_str()).collect();
        s.answers.retain(|id, _| open.contains(id.as_str()));
        while s.items.len() > ITEMS_KEPT {
            let Some(old) = s
                .items
                .iter()
                .position(|(_, i)| i.state != ItemState::Pending)
            else {
                break;
            };
            s.items.shift_remove_index(old);
        }
        record_turn(
            s,
            json!({
                "turn": running.turn,
                "status": "parked",
                "messageIds": running.message_ids,
                "startedAt": running.started_at,
                "runId": running.run_id,
                "attempt": running.attempt,
            })
            .as_object()
            .map(|o| {
                let mut o = o.clone();
                if !steered.is_empty() {
                    o.insert("steered".into(), json!(steered));
                }
                Value::Object(o)
            })
            .unwrap_or_default(),
        );
        s.parked = Some(Parked {
            turn: running.turn,
            run_id: running.run_id,
            run_no: running.run_no,
            requests,
            input: running.input,
            message_ids: running.message_ids,
            started_at: running.started_at,
            steered: steered_all,
            turn_attempt: running.attempt,
            attempt_base: running.attempt_base,
            thinking: running.thinking,
            children: vec![],
            ended: 0,
            waiting: vec![],
        });
        self.save(s);
    }

    /// A parked item as a request (swarm's `requestsOf`): a tool item of a static subagent
    /// whose input has a `task` is that subagent's call.
    fn request_of(&self, item: &ParkedItem) -> Request {
        let mut question = serde_json::to_value(item).unwrap_or_default();
        if let Some(o) = question.as_object_mut() {
            o.remove("id");
            o.remove("kind");
        }
        let subagent = match item {
            ParkedItem::Tool {
                tool_name, input, ..
            } if self.env.subagents.contains(tool_name) => {
                input["task"].as_str().map(|task| SubagentCall {
                    name: tool_name.clone(),
                    task: task.to_string(),
                    profile: input["profile"].as_str().map(str::to_string),
                })
            }
            _ => None,
        };
        let pipeline = match item {
            ParkedItem::Tool {
                tool_name, input, ..
            } if self.env.pipelines.contains_key(tool_name) => {
                input["task"].as_str().map(|task| SubagentCall {
                    name: tool_name.clone(),
                    task: task.to_string(),
                    profile: None,
                })
            }
            _ => None,
        };
        Request {
            request_id: item.id().to_string(),
            pipeline,
            kind: match item {
                ParkedItem::Approval { .. } => ParkedKind::Approval,
                ParkedItem::Tool { .. } => ParkedKind::Tool,
            },
            question,
            subagent,
        }
    }

    // ── children ──

    /// The children the parked turn needs: one per subagent call that has no answer and no
    /// child yet - within the caps per round and per session; a call beyond them is answered at
    /// once with an error the model reads (no child starts). Swarm-shared's `startChildren`.
    fn start_children(self: &Arc<Self>) {
        let starts = {
            let mut s = self.state.lock().unwrap();
            if s.closing || s.running.is_some() {
                return;
            }
            let Some(parked) = s.parked.clone() else {
                return;
            };
            let mut starts = vec![];
            let mut changed = false;
            let (mut subagents_now, mut pipelines_now) = (0, 0);
            let mut children = parked.children.clone();
            for r in &parked.requests {
                let (call, pipeline) = match (&r.subagent, &r.pipeline) {
                    (Some(call), _) => (call, false),
                    (None, Some(call)) => (call, true),
                    (None, None) => continue,
                };
                if s.answers.contains_key(&r.request_id) || children.contains(&r.request_id) {
                    continue;
                }
                let limits = &self.env.limits;
                let (what, this_round, per_round, started, per_session) = if pipeline {
                    (
                        "pipeline",
                        pipelines_now,
                        limits.pipelines_per_round,
                        s.pipelines_started,
                        limits.pipelines_per_session,
                    )
                } else {
                    (
                        "subagent",
                        subagents_now,
                        limits.subagents_per_round,
                        s.subagents_started,
                        limits.subagents_per_session,
                    )
                };
                let refused = if this_round >= per_round {
                    Some(format!("at most {per_round} {what} calls in one round"))
                } else if started >= per_session {
                    Some(format!("at most {per_session} {what} calls in one session"))
                } else {
                    None
                };
                if let Some(why) = refused {
                    s.answers.insert(
                        r.request_id.clone(),
                        Answer {
                            value:
                                json!({"error": format!("{what} \"{}\" refused: {why}", call.name)})
                                    .as_object()
                                    .cloned()
                                    .unwrap_or_default(),
                            by: if pipeline { By::Pipeline } else { By::Subagent },
                            at: now_ms(),
                        },
                    );
                    if let Some(row) = s.items.get_mut(&r.request_id) {
                        row.state = ItemState::Answered;
                    }
                    changed = true;
                    continue;
                }
                children.push(r.request_id.clone());
                let seq = SUBAGENT_MARKER_SEQ + children.len() as u32 - 1;
                let body = if pipeline {
                    pipelines_now += 1;
                    s.pipelines_started += 1;
                    json!({
                        "type": "pipeline.call.started",
                        "itemId": r.request_id,
                        "name": call.name,
                        "task": call.task,
                        "workflowId": pipeline_workflow_id(&self.id, &parked.run_id, &r.request_id),
                        "events": format!("/sessions/{}/pipelines/{}/events", self.id, r.request_id),
                        "turn": parked.turn,
                    })
                } else {
                    subagents_now += 1;
                    s.subagents_started += 1;
                    let mut body = json!({
                        "type": "subagent.started",
                        "itemId": r.request_id,
                        "name": call.name,
                        "task": call.task,
                        "workflowId": subagent_workflow_id(&self.id, &parked.run_id, &r.request_id),
                        "events": format!("/sessions/{}/subagents/{}/events", self.id, r.request_id),
                        "turn": parked.turn,
                    });
                    if let Some(profile) = &call.profile {
                        body["profile"] = json!(profile);
                    }
                    body
                };
                self.append(&mut s, (parked.turn, parked.turn_attempt, seq), &body);
                starts.push((r.request_id.clone(), call.clone(), pipeline));
            }
            if let Some(p) = s.parked.as_mut() {
                p.children = children;
            }
            if changed || !starts.is_empty() {
                self.save(&s);
            }
            starts
        };
        for (item, call, pipeline) in starts {
            if pipeline {
                self.spawn_pipeline(item, call);
            } else {
                self.spawn_child(item, call, 1, None);
            }
        }
    }

    // ── pipelines ──

    /// A pipeline call as a child (swarm's `pipeline` workflow): the core's graph engine runs
    /// the graph, each node visit an agent run on a stream of its own; the engine's events go
    /// into the call's own stream. A visit that finished is on record: after a restart the graph
    /// runs again and those visits are answered from the record, not run again.
    fn spawn_pipeline(self: &Arc<Self>, item: String, call: SubagentCall) {
        let Some(plan) = self.env.pipelines.get(&call.name).cloned() else {
            return;
        };
        let cancel = CancellationToken::new();
        let workflow_id = {
            let mut s = self.state.lock().unwrap();
            let Some(p) = parked_for_child(&s, &item) else {
                return;
            };
            let workflow_id = pipeline_workflow_id(&self.id, &p.run_id, &item);
            s.children.insert(item.clone(), cancel.clone());
            workflow_id
        };
        let session = self.clone();
        tokio::spawn(async move {
            let tally: Arc<Mutex<(u32, Usage)>> = Arc::default();
            let runner = Arc::new(GatewayNodes {
                session: session.clone(),
                item: item.clone(),
                pipeline: call.name.clone(),
                tally: tally.clone(),
            });
            // After a restart the engine's frames go on after the ones already served.
            let seq = Arc::new(std::sync::atomic::AtomicU32::new(
                session.last_cursor(&item).2,
            ));
            let on_event = {
                let (session, item, workflow_id) =
                    (session.clone(), item.clone(), workflow_id.clone());
                Arc::new(
                    move |event: &AgentEvent, tag: Option<&crate::events::NodeTag>| {
                        if tag.is_some() {
                            return;
                        }
                        let Ok(mut value) = serde_json::to_value(event) else {
                            return;
                        };
                        if let AgentEvent::PipelineNodeStarted { node_id, visit, .. } = event {
                            value["workflowId"] = json!(format!("{workflow_id}.{node_id}.{visit}"));
                            value["events"] = json!(format!(
                                "/sessions/{}/pipelines/{item}/nodes/{node_id}/{visit}/events",
                                session.id
                            ));
                        }
                        let n = seq.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
                        let mut s = session.state.lock().unwrap();
                        if !s.children.contains_key(&item) {
                            return;
                        }
                        session.append_to(&mut s, Some(&item), (1, 1, n), &value);
                    },
                )
            };
            let result = crate::pipeline::run_pipeline_graph(
                plan,
                runner,
                crate::pipeline::PipelineRunSettings {
                    input: call.task.clone(),
                    cancel: Some(cancel.clone()),
                    on_event: Some(on_event),
                    on_abort: crate::pipeline::OnAbort::Reject,
                    start: None,
                    revise: None,
                },
            )
            .await;
            let (runs, usage) = *tally.lock().unwrap();
            let closing = session.state.lock().unwrap().closing;
            let outcome = match result {
                _ if cancel.is_cancelled() && closing && session.env.durable() => None,
                Ok(r) => Some(PipelineOutcome::Completed {
                    text: crate::util::clip(&r.text, PIPELINE_TEXT_MAX_CHARS),
                    stopped_by: r
                        .stopped_by
                        .filter(|w| w == "maxRuns" || w == "maxNodeVisits"),
                    runs: r.runs,
                    usage,
                }),
                Err(_) if cancel.is_cancelled() => Some(PipelineOutcome::Stopped { runs, usage }),
                Err(err) => {
                    let at = match &err {
                        crate::pipeline::PipelineError::Node { node_id, visit, .. } => {
                            Some((node_id.clone(), *visit))
                        }
                        _ => None,
                    };
                    Some(PipelineOutcome::Failed {
                        error: crate::util::clip(&err.to_string(), PIPELINE_ERROR_MAX_CHARS),
                        at,
                        runs,
                        usage,
                    })
                }
            };
            if let Some(outcome) = outcome {
                session.pipeline_finished(&item, &call, outcome);
            }
            session.pump();
        });
    }

    /// The last cursor of a child stream below its end frame: where a run of it after a restart
    /// goes on writing (a cursor is written once, so the rerun's frames must come after it).
    fn last_cursor(&self, stream: &str) -> Cursor {
        let s = self.state.lock().unwrap();
        s.logs
            .get(&Some(stream.to_string()))
            .and_then(|log| log.rows.iter().rev().find(|r| r.0.1 < TURN_END_ATTEMPT))
            .map(|r| r.0)
            .unwrap_or((0, 0, 0))
    }

    /// A node visit that finished on an earlier run of this pipeline call.
    fn recorded_visit(&self, item: &str, node: &str, visit: u32) -> Option<Value> {
        let s = self.state.lock().unwrap();
        s.pipeline_visits
            .get(item)?
            .iter()
            .find(|v| v["nodeId"] == node && v["visit"] == visit)
            .cloned()
    }

    fn record_visit(&self, item: &str, record: Value) {
        let mut s = self.state.lock().unwrap();
        if !s.children.contains_key(item) {
            return;
        }
        s.pipeline_visits
            .entry(item.to_string())
            .or_default()
            .push(record);
        self.save(&s);
    }

    /// One event of a node visit's run (or its start / end), into the visit's own stream - while
    /// the call runs; its end frame (`last`) also after a stop gave up on the call.
    fn record_visit_event(
        &self,
        item: &str,
        stream: &str,
        cursor: Cursor,
        event: &Value,
        last: bool,
    ) {
        let mut s = self.state.lock().unwrap();
        if !last && !s.children.contains_key(item) {
            return;
        }
        self.append_to(&mut s, Some(stream), cursor, event);
    }

    /// A pipeline call is over: its outcome answers its item, `pipeline.call.ended` goes into
    /// the parent's stream (swarm-shared's `pipelineFinished`).
    fn pipeline_finished(&self, item: &str, call: &SubagentCall, outcome: PipelineOutcome) {
        let mut s = self.state.lock().unwrap();
        s.active_at = now_ms();
        s.children.remove(item);
        s.pipeline_visits.remove(item);
        let name = &call.name;
        let (status, value, mut marker) = match &outcome {
            PipelineOutcome::Completed {
                text,
                stopped_by,
                runs,
                ..
            } => {
                let output = match stopped_by {
                    Some(by) => format!(
                        "{text}\n\n[pipeline \"{name}\" was cut short by its {by} limit after {runs} node runs: this is the output of its last finished step]"
                    ),
                    None => text.clone(),
                };
                let mut marker = json!({"text": text});
                if let Some(by) = stopped_by {
                    marker["stoppedBy"] = json!(by);
                }
                ("completed", json!({"output": output}), marker)
            }
            PipelineOutcome::Stopped { .. } => (
                "stopped",
                json!({"error": format!("pipeline \"{name}\" was stopped before it answered")}),
                json!({}),
            ),
            PipelineOutcome::Failed { error, at, .. } => {
                let mut marker = json!({"error": error});
                if let Some((node, visit)) = at {
                    marker["nodeId"] = json!(node);
                    marker["visit"] = json!(visit);
                }
                (
                    "failed",
                    json!({"error": format!("pipeline \"{name}\" failed: {error}")}),
                    marker,
                )
            }
        };
        let (runs, usage) = match &outcome {
            PipelineOutcome::Completed { runs, usage, .. }
            | PipelineOutcome::Stopped { runs, usage }
            | PipelineOutcome::Failed { runs, usage, .. } => (*runs, *usage),
        };
        let Some(parked) = s.parked.as_ref() else {
            self.save(&s);
            return;
        };
        let is_child = parked.children.iter().any(|c| c == item)
            && parked
                .requests
                .iter()
                .any(|r| r.request_id == item && r.pipeline.is_some());
        if !is_child || s.answers.contains_key(item) {
            self.save(&s);
            return;
        }
        let (turn, slot, n) = (parked.turn, parked.turn_attempt, parked.ended);
        s.answers.insert(
            item.to_string(),
            Answer {
                value: value.as_object().cloned().unwrap_or_default(),
                by: By::Pipeline,
                at: now_ms(),
            },
        );
        if let Some(row) = s.items.get_mut(item) {
            row.state = ItemState::Answered;
        }
        if let Some(p) = s.parked.as_mut() {
            p.ended += 1;
        }
        marker["type"] = json!("pipeline.call.ended");
        marker["itemId"] = json!(item);
        marker["name"] = json!(name);
        marker["status"] = json!(status);
        marker["runs"] = json!(runs);
        marker["usage"] = json!(usage);
        marker["turn"] = json!(turn);
        self.append(
            &mut s,
            (turn, slot, SUBAGENT_MARKER_SEQ + SUBAGENT_MARKER_SPAN + n),
            &marker,
        );
        self.save(&s);
    }

    /// The pipeline calls of the session (GET /sessions/:id/pipelines).
    pub fn pipelines(&self) -> Vec<Value> {
        let s = self.state.lock().unwrap();
        s.items
            .iter()
            .filter(|(_, row)| row.by == By::Pipeline)
            .map(|(id, row)| {
                let mut out = json!({
                    "itemId": id,
                    "turn": row.turn,
                    "runId": row.run_id,
                    "state": row.state,
                    "workflowId": pipeline_workflow_id(&self.id, &row.run_id, id),
                    "events": format!("/sessions/{}/pipelines/{id}/events", self.id),
                });
                if let Some(call) = &row.subagent {
                    out["name"] = json!(call.name);
                    out["task"] = json!(call.task);
                }
                out
            })
            .collect()
    }

    /// Whether `item` is a pipeline call of this session and `stream` one of its streams: its
    /// own (`None`), or a node visit's that was started.
    pub fn has_pipeline_stream(&self, item: &str, visit: Option<(&str, u32)>) -> bool {
        let s = self.state.lock().unwrap();
        // An orchestrated turn's graph: only its visits' streams, and only those it wrote.
        if is_graph_item(item) {
            return visit
                .is_some_and(|(node, n)| s.logs.contains_key(&Some(visit_stream(item, node, n))));
        }
        if !s.items.get(item).is_some_and(|row| row.by == By::Pipeline) {
            return false;
        }
        match visit {
            None => true,
            Some((node, n)) => s.logs.contains_key(&Some(visit_stream(item, node, n))),
        }
    }

    fn spawn_child(
        self: &Arc<Self>,
        item: String,
        call: SubagentCall,
        run_no: u32,
        plan: Option<Plan>,
    ) {
        let cancel = CancellationToken::new();
        let wake = Arc::new(tokio::sync::Notify::new());
        {
            let mut s = self.state.lock().unwrap();
            let Some(p) = parked_for_child(&s, &item) else {
                return;
            };
            let parent = (p.turn, p.run_id.clone());
            s.children.insert(item.clone(), cancel.clone());
            // On record before the run starts: a later restart plans THIS run.
            if run_no > 1 {
                s.child_runs.insert(item.clone(), run_no);
            }
            s.child_wakes.insert(item.clone(), wake.clone());
            // The child's own stream: its turn.started (written once).
            let started = json!({
                "type": "turn.started",
                "turn": 1,
                "input": call.task,
                "name": call.name,
                "parent": {"sessionId": self.id, "turn": parent.0, "runId": parent.1},
                "itemId": item,
            });
            self.append_to(&mut s, Some(&item), (1, TURN_START_ATTEMPT, 0), &started);
            if run_no > 1 {
                self.save(&s);
            }
        }
        let session = self.clone();
        tokio::spawn(async move {
            let run_id = child_run_id(&session.id, &item, run_no);
            let park = session.env.limits.child_ask_park;
            let mut start = Start {
                run_id: run_id.clone(),
                resume: matches!(plan, Some(Plan::Resume)),
                input: call.task.clone(),
                context: None,
                thinking: None,
                answers: None,
            };
            let mut plan = plan;
            let outcome = loop {
                let result = match plan.take() {
                    // Parked before a restart: it waits again (its items are on record).
                    Some(Plan::Done(Outcome::Parked(parked))) if park => Ok(Some(parked)),
                    Some(Plan::Done(outcome)) => Err(outcome),
                    _ => {
                        let result = session
                            .run(Some(item.clone()), 1, &start, cancel.clone(), None)
                            .await;
                        if lease_lost(&result)
                            && let Some(lose) = &session.env.lose
                        {
                            lose(&session.id);
                        }
                        let interrupted =
                            cancel.is_cancelled() && session.state.lock().unwrap().closing;
                        match result {
                            _ if interrupted && session.env.durable() => Err(Outcome::Interrupted),
                            Ok(r) if r.parked.is_some() && park => Ok(r.parked),
                            Ok(r) if r.parked.is_some() => Err(Outcome::Failed(
                                "the subagent stopped to wait for an answer, and nobody can give one inside a subagent here".into(),
                            )),
                            Ok(r) if r.stopped => Err(Outcome::Stopped(Some(r.usage))),
                            Ok(r) => Err(Outcome::Completed {
                                text: r.final_text,
                                usage: r.usage,
                            }),
                            Err(_) if cancel.is_cancelled() => Err(Outcome::Stopped(None)),
                            Err(err) => Err(Outcome::Failed(err.to_string())),
                        }
                    }
                };
                let parked = match result {
                    Err(outcome) => break outcome,
                    Ok(parked) => parked,
                };
                if let Some(parked) = &parked {
                    // Normally on record from its `run.parked` already: a no-op then.
                    session.child_parked(&item, &run_id, &parked.items);
                }
                // It waits for the person: every item answered, then the SAME run goes on.
                let answers = loop {
                    if let Some(answers) = session.child_ready(&item, &call, &run_id) {
                        break Some(answers);
                    }
                    tokio::select! {
                        _ = cancel.cancelled() => break None,
                        _ = wake.notified() => {}
                    }
                };
                let Some(answers) = answers else {
                    let closing = session.state.lock().unwrap().closing;
                    break if closing && session.env.durable() {
                        Outcome::Interrupted
                    } else {
                        Outcome::Stopped(None)
                    };
                };
                start = Start {
                    run_id: run_id.clone(),
                    resume: true,
                    input: call.task.clone(),
                    context: None,
                    thinking: None,
                    answers: Some(answers),
                };
            };
            session.child_finished(&item, &call, &run_id, outcome);
            session.pump();
        });
    }

    /// A child's run parked (swarm's `childParked` + `childPark`): its items go on record as the
    /// session's, owned by the child - the person answers them through the same route as the
    /// turn's own -, and the turn's stream says it waits (`subagent.waiting`). Only for a child of
    /// the parked turn that has not answered; a park already on record is not recorded again.
    fn child_parked(&self, item: &str, run_id: &str, items: &[ParkedItem]) {
        let mut s = self.state.lock().unwrap();
        self.child_parked_in(&mut s, item, run_id, items);
    }

    fn child_parked_in(&self, s: &mut State, item: &str, run_id: &str, items: &[ParkedItem]) {
        let Some(parked) = s.parked.as_ref() else {
            return;
        };
        let Some(call) = parked
            .requests
            .iter()
            .find(|r| r.request_id == item)
            .and_then(|r| r.subagent.clone())
        else {
            return;
        };
        if !parked.children.iter().any(|c| c == item) || s.answers.contains_key(item) {
            return;
        }
        let (turn, parent_run) = (parked.turn, parked.run_id.clone());
        let requests: Vec<Request> = items
            .iter()
            .map(|i| Request {
                subagent: None,
                pipeline: None,
                ..self.request_of(i)
            })
            .collect();
        if requests.is_empty() {
            return;
        }
        let wait = s.child_waits.entry(item.to_string()).or_default();
        if wait.closed
            || wait.parked.as_ref().is_some_and(|p| {
                p.run_id == run_id
                    && p.requests
                        .iter()
                        .map(|r| &r.request_id)
                        .eq(requests.iter().map(|r| &r.request_id))
            })
        {
            return;
        }
        let since = now_ms();
        wait.parks += 1;
        // An answer kept from before is kept only where it fits its item.
        wait.answers.retain(|id, a| {
            requests.iter().any(|r| {
                &r.request_id == id
                    && a.by == By::Client
                    && answer_problem(r.kind, &a.value).is_none()
            })
        });
        let early: Vec<String> = wait.answers.keys().cloned().collect();
        wait.parked = Some(ChildParked {
            run_id: run_id.to_string(),
            requests: requests.clone(),
            since,
        });
        let workflow_id = subagent_workflow_id(&self.id, &parent_run, item);
        for r in &requests {
            s.items.insert(
                r.request_id.clone(),
                Row {
                    kind: r.kind,
                    turn,
                    run_id: run_id.to_string(),
                    state: if early.contains(&r.request_id) {
                        ItemState::Answered
                    } else {
                        ItemState::Pending
                    },
                    by: By::Client,
                    subagent: None,
                    owner: Some(ChildOwner {
                        item_id: item.to_string(),
                        workflow_id: workflow_id.clone(),
                    }),
                },
            );
        }
        let events = format!("/sessions/{}/subagents/{item}/events", self.id);
        let entry = ChildWaiting {
            item_id: item.to_string(),
            kind: "subagent".into(),
            name: call.name.clone(),
            workflow_id: workflow_id.clone(),
            run_id: run_id.to_string(),
            requests: requests.clone(),
            since,
            events: events.clone(),
        };
        let Some(p) = s.parked.as_mut() else {
            return;
        };
        match p.waiting.iter().position(|w| w.workflow_id == workflow_id) {
            Some(at) => p.waiting[at] = entry,
            None => p.waiting.push(entry),
        }
        let (slot, n) = (p.turn_attempt, p.ended);
        p.ended += 1;
        let marker = json!({
            "type": "subagent.waiting",
            "itemId": item,
            "name": call.name,
            "workflowId": workflow_id,
            "runId": run_id,
            "requests": requests.iter().map(|r| {
                let mut out = json!({"requestId": r.request_id, "kind": r.kind.as_str()});
                let name = r.question.get("request").and_then(|q| q.get("toolName")).or_else(|| r.question.get("toolName"));
                if let Some(name) = name.filter(|n| n.is_string()) {
                    out["toolName"] = name.clone();
                }
                out
            }).collect::<Vec<_>>(),
            "events": events,
            "turn": turn,
        });
        self.append(
            s,
            (turn, slot, SUBAGENT_MARKER_SEQ + SUBAGENT_MARKER_SPAN + n),
            &marker,
        );
        self.save(s);
    }

    /// The answers a waiting child resumes with, once EVERY item it waits for has one
    /// (`childReady` + `takeChildAnswers`): the turn's stream says it goes on
    /// (`subagent.resumed`). `None` while it still waits.
    fn child_ready(
        &self,
        item: &str,
        call: &SubagentCall,
        run_id: &str,
    ) -> Option<HashMap<String, Value>> {
        let mut s = self.state.lock().unwrap();
        let wait = s.child_waits.get_mut(item)?;
        let parked = wait.parked.as_ref()?;
        if wait.closed
            || !parked
                .requests
                .iter()
                .all(|r| wait.answers.contains_key(&r.request_id))
        {
            return None;
        }
        let parked = wait.parked.take()?;
        let mut answers = HashMap::new();
        let mut answered = vec![];
        for r in &parked.requests {
            if let Some(a) = wait.answers.shift_remove(&r.request_id) {
                answers.insert(r.request_id.clone(), Value::Object(a.value));
                answered.push(r.request_id.clone());
            }
        }
        if let Some(p) = s.parked.as_mut() {
            let workflow_id = subagent_workflow_id(&self.id, &p.run_id, item);
            if let Some(at) = p.waiting.iter().position(|w| w.workflow_id == workflow_id) {
                p.waiting.remove(at);
                let (turn, slot, n) = (p.turn, p.turn_attempt, p.ended);
                p.ended += 1;
                let marker = json!({
                    "type": "subagent.resumed",
                    "itemId": item,
                    "name": call.name,
                    "workflowId": workflow_id,
                    "runId": run_id,
                    "answered": answered,
                    "turn": turn,
                });
                self.append(
                    &mut s,
                    (turn, slot, SUBAGENT_MARKER_SEQ + SUBAGENT_MARKER_SPAN + n),
                    &marker,
                );
            }
        }
        self.save(&s);
        Some(answers)
    }

    /// One event of a child's run, into the child's own stream.
    fn record_child(&self, item: &str, run_id: &str, envelope: &EventEnvelope) {
        let Ok(mut event) = serde_json::to_value(envelope) else {
            return;
        };
        event["runId"] = json!(run_id);
        let mut s = self.state.lock().unwrap();
        if !s.children.contains_key(item) {
            return;
        }
        self.append_to(
            &mut s,
            Some(item),
            (1, envelope.attempt, envelope.seq as u32),
            &event,
        );
        // The items go on record as the event that names them is written: a client that saw
        // it finds them.
        if let AgentEvent::RunParked { items, .. } = &envelope.event
            && self.env.limits.child_ask_park
        {
            self.child_parked_in(&mut s, item, run_id, items);
        }
    }

    /// A child is over: its outcome answers its item, `subagent.ended` goes into the parent's
    /// stream and `turn.ended` into the child's. Nothing changes for a child of a park that is
    /// over (stopped) or an item answered already. Swarm-shared's `childFinished`.
    fn child_finished(&self, item: &str, call: &SubagentCall, run_id: &str, outcome: Outcome) {
        let mut s = self.state.lock().unwrap();
        s.active_at = now_ms();
        if matches!(outcome, Outcome::Interrupted) {
            return;
        }
        s.children.remove(item);
        s.child_wakes.remove(item);
        s.child_runs.remove(item);
        // Whatever it waited for is closed with it.
        if let Some(w) = s.child_waits.get_mut(item) {
            w.closed = true;
            w.parked = None;
            w.answers.clear();
        }
        for row in s.items.values_mut() {
            if row.owner.as_ref().is_some_and(|o| o.item_id == item)
                && row.state == ItemState::Pending
            {
                row.state = ItemState::Cancelled;
            }
        }
        if let Some(p) = s.parked.as_mut() {
            p.waiting.retain(|w| w.item_id != item);
        }
        let (status, value, text, error, usage) = match outcome {
            Outcome::Completed { text, usage } => {
                let text: String = text.chars().take(SUBAGENT_TEXT_MAX_CHARS).collect();
                (
                    "completed",
                    json!({"output": text}),
                    Some(text),
                    None,
                    Some(usage),
                )
            }
            Outcome::Stopped(_) | Outcome::Parked(_) => (
                "stopped",
                json!({"error": "the subagent was stopped before it answered"}),
                None,
                None,
                None,
            ),
            Outcome::Failed(error) => (
                "failed",
                json!({"error": format!("the subagent failed: {error}")}),
                None,
                Some(error),
                None,
            ),
            Outcome::Interrupted => unreachable!("handled above"),
        };
        let mut end = json!({"type": "turn.ended", "turn": 1, "status": status});
        if status != "failed" {
            end["runId"] = json!(run_id);
        }
        if let Some(text) = &text {
            end["text"] = json!(text);
        }
        if let Some(error) = &error {
            end["error"] = json!(error);
        }
        self.append_to(&mut s, Some(item), (1, TURN_END_ATTEMPT, 0), &end);
        let Some(parked) = s.parked.as_ref() else {
            self.save(&s);
            return;
        };
        let is_child = parked.children.iter().any(|c| c == item)
            && parked
                .requests
                .iter()
                .any(|r| r.request_id == item && r.subagent.is_some());
        if !is_child || s.answers.contains_key(item) {
            self.save(&s);
            return;
        }
        let (turn, slot, n) = (parked.turn, parked.turn_attempt, parked.ended);
        s.answers.insert(
            item.to_string(),
            Answer {
                value: value.as_object().cloned().unwrap_or_default(),
                by: By::Subagent,
                at: now_ms(),
            },
        );
        if let Some(row) = s.items.get_mut(item) {
            row.state = ItemState::Answered;
        }
        if let Some(p) = s.parked.as_mut() {
            p.ended += 1;
        }
        let mut marker = json!({
            "type": "subagent.ended",
            "itemId": item,
            "name": call.name,
            "status": status,
            "turn": turn,
        });
        if let (Some(text), Some(usage)) = (&text, &usage) {
            marker["text"] = json!(text);
            marker["usage"] = json!(usage);
        }
        if let Some(error) = &error {
            marker["error"] = json!(error);
        }
        if status != "failed" {
            marker["runId"] = json!(run_id);
        }
        self.append(
            &mut s,
            (turn, slot, SUBAGENT_MARKER_SEQ + SUBAGENT_MARKER_SPAN + n),
            &marker,
        );
        self.save(&s);
    }

    // ── a restart ──

    /// What a restored session has to go on with. Read before anything can write to it: a
    /// turn a write starts afterwards (a message, an answer that resumes a parked turn) is not
    /// one to recover, and recovering it would run it twice.
    pub fn unfinished(&self) -> Unfinished {
        let s = self.state.lock().unwrap();
        let waiting = |r: &&Request| {
            s.parked
                .as_ref()
                .is_some_and(|p| p.children.contains(&r.request_id))
                && !s.answers.contains_key(&r.request_id)
        };
        let requests = || s.parked.iter().flat_map(|p| p.requests.iter());
        Unfinished {
            running: s.running.clone_rec_opt(),
            children: requests()
                .filter(waiting)
                .filter_map(|r| r.subagent.clone().map(|c| (r.request_id.clone(), c)))
                .collect(),
            pipelines: requests()
                .filter(waiting)
                .filter_map(|r| r.pipeline.clone().map(|c| (r.request_id.clone(), c)))
                .collect(),
        }
    }

    /// A session read back from the store goes on: a turn that was running is planned again
    /// from its run's snapshot, and so is every child of a parked turn that had not answered.
    pub fn recover(self: &Arc<Self>, left: Unfinished) {
        let Unfinished {
            running,
            children,
            pipelines,
        } = left;
        let session = self.clone();
        tokio::spawn(async move {
            // A pipeline call goes on: its graph runs again, its finished visits from the record.
            for (item, call) in pipelines {
                session.spawn_pipeline(item, call);
            }
            if let Some(rec) = running {
                let stopping = session.state.lock().unwrap().stopping;
                let (plan, taken) = session
                    .plan_as(&rec.run_id, stopping, rec.answers.is_some(), false)
                    .await;
                if matches!(plan, Plan::Fresh) {
                    session
                        .forget_unanswered(None, &session.id, &rec.input)
                        .await;
                }
                let begun = {
                    let mut s = session.state.lock().unwrap();
                    let Some(r) = s.running.as_mut() else {
                        return;
                    };
                    match &plan {
                        Plan::Fresh => {
                            r.run_no += 1;
                            r.run_id = turn_run_id(&session.id, r.turn, r.run_no);
                            r.resume = false;
                            r.answers = None;
                            r.attempt_base = r.attempt;
                        }
                        Plan::Resume => r.resume = true,
                        Plan::Done(_) => {}
                    }
                    // Steered messages the run's record does not have go back to the queue:
                    // the run that was offered them is gone.
                    r.settle(taken);
                    let delivered = r.delivered.clone();
                    let mut left: Vec<Message> = vec![];
                    r.steering.retain(|m| {
                        let keep = delivered.contains(&m.id);
                        if !keep {
                            left.push(m.clone());
                        }
                        keep
                    });
                    s.inbox.splice(0..0, left);
                    session.begin(&mut s)
                };
                session.spawn_turn(begun, Some(plan));
            }
            for (item, call) in children {
                let run_no = session
                    .state
                    .lock()
                    .unwrap()
                    .child_runs
                    .get(&item)
                    .copied()
                    .unwrap_or(1);
                let run_id = child_run_id(&session.id, &item, run_no);
                let plan = session.plan(&run_id, false, false).await;
                let plan = match plan {
                    Plan::Done(Outcome::Parked(_)) if !session.env.limits.child_ask_park => Plan::Done(Outcome::Failed(
                        "the subagent stopped to wait for an answer, and nobody can give one inside a subagent here".into(),
                    )),
                    p => p,
                };
                if matches!(plan, Plan::Fresh) {
                    let memory_session = format!("{}-{item}", session.id);
                    session
                        .forget_unanswered(Some(&call.name), &memory_session, &call.task)
                        .await;
                }
                match plan {
                    Plan::Fresh => session.spawn_child(item, call, run_no + 1, Some(Plan::Fresh)),
                    plan => session.spawn_child(item, call, run_no, Some(plan)),
                }
            }
            session.pump();
        });
    }

    /// A run that a restart cut off before anything of it was on record may already have told
    /// the conversation the person's message (the core remembers it as a run starts): the fresh
    /// run under the next run id tells it again. So the first copy is taken back - only when it
    /// is the conversation's LAST message, the user's, and this very input.
    async fn forget_unanswered(&self, agent: Option<&str>, memory_session: &str, input: &str) {
        let Some(memory) = self.env.memories.get(&agent.map(str::to_string)) else {
            return;
        };
        self.claim_conversation(memory_session);
        let Ok(mut messages) = memory.load(memory_session).await else {
            return;
        };
        let said = neutralize_action_records(input);
        if !said.is_empty()
            && messages
                .last()
                .is_some_and(|m| m.role == "user" && m.content.starts_with(&said))
        {
            messages.pop();
            let _ = memory.replace(memory_session, messages).await;
        }
    }

    /// How a run on record goes on (swarm's `planTurn`): no snapshot, or one with nothing left
    /// to run, starts afresh; a finished one is its outcome; a parked one is parked again
    /// unless the turn had its answers; a stopped one is stopped when the person stopped it (a
    /// shutdown is not a stop: it is resumed); anything else is resumed.
    async fn plan(&self, run_id: &str, stop_asked: bool, has_answers: bool) -> Plan {
        self.plan_as(run_id, stop_asked, has_answers, false).await.0
    }

    /// [`Session::plan`]; with `retry` (another attempt of a turn whose run failed) a failed
    /// run on record is resumed like an interrupted one, as the swarm's `planTurn` does. And
    /// the messages of the person the run goes on with ([`RunningRec::settle`]): none when it
    /// starts afresh.
    async fn plan_as(
        &self,
        run_id: &str,
        stop_asked: bool,
        has_answers: bool,
        retry: bool,
    ) -> (Plan, Vec<String>) {
        self.claim_run(run_id);
        let snapshot = match self.env.runs.load_run(run_id).await {
            Ok(Some(s)) => s,
            Ok(None) => return (Plan::Fresh, vec![]),
            Err(e) => return (Plan::Done(Outcome::Failed(e.to_string())), vec![]),
        };
        let taken = messages_of(&snapshot);
        let plan = match snapshot.status {
            RunStatus::Complete => Plan::Done(Outcome::Completed {
                text: snapshot.text.unwrap_or_default(),
                usage: snapshot.usage,
            }),
            RunStatus::Failed if !retry => Plan::Done(Outcome::Failed(
                snapshot.error.unwrap_or_else(|| "the run failed".into()),
            )),
            RunStatus::Cancelled if stop_asked => {
                Plan::Done(Outcome::Stopped(Some(snapshot.usage)))
            }
            RunStatus::Waiting if !has_answers => match snapshot.parked {
                Some(parked) => Plan::Done(Outcome::Parked(parked)),
                None => Plan::Fresh,
            },
            _ if snapshot.remaining.is_empty() && snapshot.orchestrator.is_none() => Plan::Fresh,
            _ => Plan::Resume,
        };
        match plan {
            Plan::Fresh => (plan, vec![]),
            // A graph that goes on past a wave does not ask its editor about it again: what the
            // wave took and nobody decided about (`steer_nodes`) is not the run's.
            Plan::Resume if snapshot.orchestrator.is_some() => {
                let updates = snapshot.user_updates.into_iter().flatten();
                let decided = updates.filter(|u| u.reconciled).map(|u| u.text);
                (plan, decided.collect())
            }
            plan => (plan, taken),
        }
    }

    /// [`Session::watch_idle`]'s end, at once: a session read back past its idle time.
    pub fn end_if_overdue(self: &Arc<Self>) {
        let idle = self.env.limits.idle_timeout_ms;
        let overdue = {
            let s = self.state.lock().unwrap();
            idle > 0
                && !s.ended
                && s.running.is_none()
                && s.children.is_empty()
                && s.active_at.saturating_add(idle) <= now_ms()
        };
        if overdue {
            let _ = self.accept_stop(true);
        }
    }

    /// End the session once it has had nothing to do for `idle_timeout_ms` (swarm's
    /// `SESSION_IDLE_TIMEOUT_MS`): never while a turn or a child runs; a turn that waits for a
    /// person then ends as stopped, as `end` does. Nothing with a timeout of 0.
    pub fn watch_idle(self: &Arc<Self>) {
        let idle = self.env.limits.idle_timeout_ms;
        if idle == 0 {
            return;
        }
        let weak = Arc::downgrade(self);
        tokio::spawn(async move {
            loop {
                let wait = {
                    let Some(session) = weak.upgrade() else {
                        return;
                    };
                    let s = session.state.lock().unwrap();
                    if s.ended || s.closing {
                        return;
                    }
                    if s.running.is_some() || !s.children.is_empty() {
                        // Busy: what ends it touches `active_at`, so look again a timeout later.
                        Some(idle)
                    } else {
                        let due = s.active_at.saturating_add(idle);
                        let now = now_ms();
                        (now < due).then(|| due - now)
                    }
                };
                match wait {
                    Some(ms) => tokio::time::sleep(Duration::from_millis(ms.max(5))).await,
                    None => {
                        if let Some(session) = weak.upgrade() {
                            let _ = session.accept_stop(true);
                        }
                        return;
                    }
                }
            }
        });
    }

    /// Stop what runs (the gateway closes). With a store, nothing of the session changes: what
    /// runs is interrupted, and the next open plans it again. Without one, the session ends.
    pub fn close(&self) {
        let mut s = self.state.lock().unwrap();
        s.closing = true;
        if !self.env.durable() {
            s.ending = true;
            s.inbox.clear();
            if s.running.is_some() {
                s.stopping = true;
            }
        }
        if let Some(live) = s.running.as_ref().and_then(|r| r.live.as_ref()) {
            live.cancel.cancel();
        }
        for token in s.children.values() {
            token.cancel();
        }
        self.closed.cancel();
    }
}

/// An ordered map as a list of `[key, value]` pairs (the order is kept).
mod pairs {
    use indexmap::IndexMap;
    use serde::{Deserialize, Deserializer, Serialize, Serializer};

    pub fn serialize<T: Serialize, S: Serializer>(
        map: &IndexMap<String, T>,
        s: S,
    ) -> Result<S::Ok, S::Error> {
        s.collect_seq(map.iter())
    }

    pub fn deserialize<'de, T: Deserialize<'de>, D: Deserializer<'de>>(
        d: D,
    ) -> Result<IndexMap<String, T>, D::Error> {
        Ok(Vec::<(String, T)>::deserialize(d)?.into_iter().collect())
    }
}

mod pairs_opt {
    use indexmap::IndexMap;
    use serde::{Deserialize, Deserializer, Serialize, Serializer};

    pub fn serialize<T: Serialize, S: Serializer>(
        map: &Option<IndexMap<String, T>>,
        s: S,
    ) -> Result<S::Ok, S::Error> {
        match map {
            Some(map) => s.collect_seq(map.iter()),
            None => s.serialize_none(),
        }
    }

    pub fn deserialize<'de, T: Deserialize<'de>, D: Deserializer<'de>>(
        d: D,
    ) -> Result<Option<IndexMap<String, T>>, D::Error> {
        Ok(Option::<Vec<(String, T)>>::deserialize(d)?.map(|v| v.into_iter().collect()))
    }
}

fn record_turn(s: &mut State, record: Value) {
    let turn = record["turn"].as_u64();
    match s.turns.iter().position(|t| t["turn"].as_u64() == turn) {
        Some(i) => s.turns[i] = record,
        None => s.turns.push(record),
    }
    if s.turns.len() > TURNS_KEPT {
        let extra = s.turns.len() - TURNS_KEPT;
        s.turns.drain(0..extra);
    }
}

impl RunningRec {
    fn clone_rec(&self) -> RunningRec {
        RunningRec {
            live: None,
            ..self.clone()
        }
    }
}

trait CloneRecOpt {
    fn clone_rec_opt(&self) -> Option<RunningRec>;
}

impl RunningRec {
    /// Which steered message the run's `message.queued` names: by its text, since two sent at
    /// once may reach the control the other way round.
    fn queued_id(&mut self, text: &str) -> Option<String> {
        let (live, steering) = (self.live.as_mut()?, &self.steering);
        let same = |id: &String| {
            let sent = steering.iter().find(|m| m.id == *id);
            sent.is_some_and(|m| m.text.trim() == text)
        };
        let at = live.awaiting_queued.iter().position(same)?;
        live.awaiting_queued.remove(at)
    }

    /// `on_record`: the messages the run's snapshot has. Those are the run's; any other it was
    /// offered - one it was told in a model call no snapshot followed - is the session's again.
    /// Told by their texts: a snapshot has no ids.
    fn settle(&mut self, mut on_record: Vec<String>) {
        let mut has = |m: &Message| {
            let at = on_record.iter().position(|text| text == m.text.trim());
            at.map(|at| on_record.remove(at)).is_some()
        };
        let before = std::mem::take(&mut self.steered_before);
        let (before, lost): (Vec<_>, Vec<_>) = before.into_iter().partition(&mut has);
        self.steered_before = before;
        self.steering.splice(0..0, lost);
        let taken = self.steering.iter().filter(|m| has(m));
        self.delivered = taken.map(|m| m.id.clone()).collect();
    }
}

impl CloneRecOpt for Option<RunningRec> {
    fn clone_rec_opt(&self) -> Option<RunningRec> {
        self.as_ref().map(RunningRec::clone_rec)
    }
}

/// The messages of the person a run's snapshot has taken. (Those that wait in a graph's queue are
/// the session's, never on it: `store::OwnQueue`.)
fn messages_of(snapshot: &RunSnapshot) -> Vec<String> {
    let updates = snapshot.user_updates.iter().flatten();
    updates.map(|u| u.text.clone()).collect()
}

/// What a pipeline call came to.
enum PipelineOutcome {
    Completed {
        text: String,
        stopped_by: Option<String>,
        runs: u32,
        usage: Usage,
    },
    Stopped {
        runs: u32,
        usage: Usage,
    },
    Failed {
        error: String,
        at: Option<(String, u32)>,
        runs: u32,
        usage: Usage,
    },
}

/// The node visits of one pipeline call (swarm's `pipelineNode` children): a visit on record is
/// answered from it; any other runs the node's agent on the visit's own stream, and goes on
/// record once it answered.
struct GatewayNodes {
    session: Arc<Session>,
    item: String,
    pipeline: String,
    /// The visits started, and what the finished ones spent.
    tally: Arc<Mutex<(u32, Usage)>>,
}

/// A node visit's `turn.ended`, written once.
struct VisitEnd {
    session: Arc<Session>,
    item: String,
    stream: String,
    done: bool,
}

impl VisitEnd {
    fn end(&mut self, status: &str, extra: Value) {
        if std::mem::replace(&mut self.done, true) {
            return;
        }
        if self.session.state.lock().unwrap().closing {
            return;
        }
        let mut end = json!({"type": "turn.ended", "turn": 1, "status": status});
        if let (Some(end), Some(extra)) = (end.as_object_mut(), extra.as_object()) {
            end.extend(extra.clone());
        }
        self.session.record_visit_event(
            &self.item,
            &self.stream,
            (1, TURN_END_ATTEMPT, 0),
            &end,
            true,
        );
    }
}

impl Drop for VisitEnd {
    fn drop(&mut self) {
        self.end("stopped", json!({}));
    }
}

#[async_trait::async_trait]
impl crate::pipeline::PipelineNodeRunner for GatewayNodes {
    async fn run_node(
        &self,
        node: &Value,
        input: crate::pipeline::PipelineNodeInput,
        ctx: crate::pipeline::PipelineNodeContext,
    ) -> Result<crate::pipeline::PipelineNodeOutput> {
        let node_id = node["id"].as_str().unwrap_or_default().to_string();
        let visit = input.visit;
        self.tally.lock().unwrap().0 += 1;
        if let Some(done) = self.session.recorded_visit(&self.item, &node_id, visit) {
            let usage: Usage = serde_json::from_value(done["usage"].clone()).unwrap_or_default();
            self.tally.lock().unwrap().1.add(&usage);
            return Ok(crate::pipeline::PipelineNodeOutput {
                text: done["text"].as_str().unwrap_or_default().to_string(),
                usage: Some(usage),
                route: done["route"].as_str().map(str::to_string),
                reason: done["reason"].as_str().map(str::to_string),
                failed: None,
            });
        }
        let stream = visit_stream(&self.item, &node_id, visit);
        let request = crate::pipeline::render_pipeline_node_input(&input);
        let session = &self.session;
        session.record_visit_event(
            &self.item,
            &stream,
            (1, TURN_START_ATTEMPT, 0),
            &json!({
                "type": "turn.started",
                "turn": 1,
                "input": request,
                "name": self.pipeline,
                "itemId": self.item,
                "nodeId": node_id,
                "visit": visit,
            }),
            false,
        );
        // The visit's end frame: written once, also when the engine gives up on the visit (a
        // stop drops its future) - never on a shutdown, after which the visit runs again.
        let mut end = VisitEnd {
            session: session.clone(),
            item: self.item.clone(),
            stream: stream.clone(),
            done: false,
        };
        // A visit run again after a restart writes its attempts after the earlier run's.
        let base = session.last_cursor(&stream).1;
        let ran = async {
            let agent = (session.env.node_agent_of)(self.pipeline.clone(), node_id.clone()).await?;
            // The visit's run on the gateway's runs: one a restart cut short resumes from its
            // own journal (swarm's visit workflow), its recorded calls not made again.
            let claim = |id: &str| session.claim_run(id);
            let (run_id, resume) = visit_run(
                &*session.env.runs,
                &claim,
                &session.id,
                &self.item,
                &node_id,
                visit,
            )
            .await?;
            let failure: Arc<Mutex<Option<String>>> = Arc::default();
            let on_event = {
                let (session, item, stream, seen) = (
                    session.clone(),
                    self.item.clone(),
                    stream.clone(),
                    failure.clone(),
                );
                Arc::new(move |e: &EventEnvelope| {
                    if let AgentEvent::Error { phase, error, .. } = &e.event
                        && phase == "run"
                    {
                        *seen.lock().unwrap() = Some(error.clone());
                    }
                    if let Ok(event) = serde_json::to_value(e) {
                        session.record_visit_event(
                            &item,
                            &stream,
                            (1, base + e.attempt, e.seq as u32),
                            &event,
                            false,
                        );
                    }
                })
            };
            let result = agent
                .run(
                    &request,
                    RunOptions {
                        cancel: Some(ctx.cancel.clone()),
                        on_event: Some(on_event),
                        run_id: (!resume).then(|| run_id.clone()),
                        resume_from_run_id: resume.then(|| run_id.clone()),
                        ..Default::default()
                    },
                )
                .await;
            if lease_lost(&result)
                && let Some(lose) = &session.env.lose
            {
                lose(&session.id);
            }
            let result = result?;
            if result.stopped || ctx.cancel.is_cancelled() {
                return Err(Error::msg("the visit was stopped before it answered"));
            }
            if result.parked.is_some() {
                return Err(Error::msg(
                    "the node stopped to wait for an answer, and nobody can give one inside a pipeline here",
                ));
            }
            if let Some(why) = failure.lock().unwrap().take() {
                return Err(Error::msg(why));
            }
            let mut usage = result.usage;
            let text = crate::util::clip(&result.final_text, PIPELINE_TEXT_MAX_CHARS);
            let (mut route, mut reason) = (None, None);
            if !crate::pipeline::definition::labels_of(node).is_empty() {
                let picked = crate::pipeline::pick_pipeline_route(
                    node,
                    &text,
                    &agent,
                    &ctx.cancel,
                    Some(&input),
                    None,
                )
                .await?;
                usage.add(&picked.usage);
                reason = picked.route.as_ref().and(picked.reason);
                route = picked.route;
            }
            Ok(crate::pipeline::PipelineNodeOutput {
                text,
                usage: Some(usage),
                route,
                reason,
                failed: None,
            })
        }
        .await;
        match ran {
            Ok(output) => {
                let usage = output.usage.unwrap_or_default();
                self.tally.lock().unwrap().1.add(&usage);
                let mut record = json!({
                    "nodeId": node_id,
                    "visit": visit,
                    "text": output.text,
                    "usage": usage,
                });
                if let Some(route) = &output.route {
                    record["route"] = json!(route);
                }
                if let Some(reason) = &output.reason {
                    record["reason"] = json!(reason);
                }
                // On record before the engine hears of it: a restart from here replays it.
                session.record_visit(&self.item, record);
                end.end("completed", json!({"text": output.text}));
                Ok(output)
            }
            Err(err) => {
                if ctx.cancel.is_cancelled() {
                    end.end("stopped", json!({}));
                    Err(Error::msg("the visit was stopped before it answered"))
                } else {
                    end.end("failed", json!({"error": err.to_string()}));
                    Err(err)
                }
            }
        }
    }
}

/// A pipeline node visit's run: the latest run of the visit that a restart left unfinished is
/// resumed; otherwise a fresh run under the visit's next free id. The id is the visit's own
/// (`pv-<session>-<item>-<node>-<visit>`), a digest of it when that would be too long.
async fn visit_run(
    runs: &dyn RunPersistence,
    claim: &(dyn Fn(&str) + Send + Sync),
    session: &str,
    item: &str,
    node: &str,
    visit: u32,
) -> Result<(String, bool)> {
    let mut base = format!("pv-{session}-{item}-{node}-{visit}");
    if base.len() > 100 {
        let digest = ring::digest::digest(&ring::digest::SHA256, base.as_bytes());
        let hex: String = digest.as_ref()[..16]
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        base = format!("pv-{hex}");
    }
    for k in 1u32..=100 {
        let id = if k == 1 {
            base.clone()
        } else {
            format!("{base}-{k}")
        };
        claim(&id);
        let Some(snapshot) = runs.load_run(&id).await? else {
            return Ok((id, false));
        };
        let unfinished = matches!(snapshot.status, RunStatus::Executing | RunStatus::Cancelled)
            && (!snapshot.remaining.is_empty() || snapshot.orchestrator.is_some());
        if unfinished {
            return Ok((id, true));
        }
    }
    Err(Error::msg("the visit has been run too many times"))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Two messages sent at once may reach the run the other way round, one text may be sent
    /// twice, and what a run took before it parked is lost with a run that starts afresh.
    #[test]
    fn guard_a_message_is_the_runs_only_when_its_record_has_it() {
        let message = |id: &str, text: &str| Message {
            id: id.into(),
            text: text.into(),
            at: 0,
            thinking: None,
            context: None,
        };
        let settled = |on_record: &[&str]| {
            let mut r: RunningRec = serde_json::from_value(json!({
                "turn": 1, "messageIds": [], "startedAt": 0, "input": "x", "runId": "r", "runNo": 1,
                "delivered": ["a", "b"],
            }))
            .unwrap();
            r.steered_before = vec![message("p", "parked")];
            r.steering = vec![
                message("a", "one "),
                message("b", "two"),
                message("c", "two"),
            ];
            r.settle(on_record.iter().map(|t| t.to_string()).collect());
            let ids = |all: &[Message]| all.iter().map(|m| m.id.clone()).collect::<Vec<_>>();
            (ids(&r.steered_before), ids(&r.steering), r.delivered)
        };
        let of = |a: &[&str], b: &[&str], c: &[&str]| {
            let own = |x: &[&str]| x.iter().map(|t| t.to_string()).collect::<Vec<_>>();
            (own(a), own(b), own(c))
        };
        let all = ["a", "b", "c"];
        assert_eq!(settled(&["parked", "two"]), of(&["p"], &all, &["b"]));
        assert_eq!(
            settled(&["parked", "two", "two", "one"]),
            of(&["p"], &all, &all)
        );
        assert_eq!(settled(&[]), of(&[], &["p", "a", "b", "c"], &[]));
    }

    #[test]
    fn guard_a_queued_message_is_known_by_its_text_whatever_the_order() {
        let mut r: RunningRec = serde_json::from_value(json!({
            "turn": 1, "messageIds": [], "startedAt": 0, "input": "x", "runId": "r", "runNo": 1,
            "steering": [{"id": "a", "text": " one", "at": 0}, {"id": "b", "text": "two", "at": 0}],
        }))
        .unwrap();
        r.live = Some(Live {
            cancel: CancellationToken::new(),
            control: create_run_control(),
            awaiting_queued: ["a".to_string(), "b".to_string()].into(),
            by_control: HashMap::new(),
            failed: None,
        });
        assert_eq!(r.queued_id("three"), None);
        assert_eq!(r.queued_id("two").as_deref(), Some("b"));
        assert_eq!(r.queued_id("one").as_deref(), Some("a"));
        assert_eq!(r.queued_id("one"), None);
    }

    use crate::agent::{MemoryRunStore, ParkedItem, ParkedRun};
    use futures::FutureExt;

    fn session() -> Arc<Session> {
        session_with(HashMap::new())
    }

    fn session_with(
        pipelines: HashMap<String, Arc<crate::pipeline::PipelinePlan>>,
    ) -> Arc<Session> {
        let env = Env {
            agent_of: Arc::new(|_| {
                async { Err(Error::Config("no agent in these tests".into())) }.boxed()
            }),
            subagents: HashSet::from(["research".to_string()]),
            runs: Arc::new(MemoryRunStore::with_journal()),
            persist: None,
            budgets: Arc::default(),
            memories: HashMap::new(),
            limits: SessionLimits {
                max_queued_messages: 8,
                history_max_chars: 10_000,
                max_events: 100,
                max_event_bytes: 100_000,
                subagents_per_round: 4,
                subagents_per_session: 50,
                child_ask_park: true,
                pipelines_per_round: 2,
                pipelines_per_session: 20,
                idle_timeout_ms: 0,
                max_turn_attempts: 1,
            },
            pipelines,
            lose: None,
            common: None,
            node_agent_of: Arc::new(|_, _| {
                async { Err(Error::Config("no agent in these tests".into())) }.boxed()
            }),
        };
        Session::new("s-1".into(), Arc::new(env), None)
    }

    fn running(turn: u32) -> RunningRec {
        serde_json::from_value(json!({
            "turn": turn, "messageIds": ["m"], "startedAt": 1, "input": "hi",
            "runId": format!("run-s-1-{turn}"), "runNo": 1,
        }))
        .unwrap()
    }

    fn approval(id: &str) -> ParkedItem {
        ParkedItem::Approval {
            id: id.into(),
            request: json!({"toolName": "write_note", "input": {}}),
        }
    }

    fn park(session: &Session, turn: u32, items: Vec<ParkedItem>) {
        let mut s = session.state.lock().unwrap();
        let parked = ParkedRun {
            run_id: format!("run-s-1-{turn}"),
            items,
            at: 1,
        };
        session.park(&mut s, running(turn), &parked, vec![], vec![]);
    }

    fn answer(v: Value) -> Map<String, Value> {
        v.as_object().unwrap().clone()
    }

    fn with_running_turn(session: &Session) {
        session.state.lock().unwrap().running = Some(running(1));
    }

    #[test]
    fn guard_a_held_answer_of_the_wrong_kind_is_dropped_when_the_turn_parks() {
        let s = session();
        with_running_turn(&s);
        // Held while the turn runs: checked by its own shape only.
        let a = s
            .accept_answer("a-1", answer(json!({"output": {"x": 1}})), None)
            .unwrap();
        assert_eq!((a.kind, a.held), (ParkedKind::Tool, true));
        s.accept_answer("a-2", answer(json!({"approved": true})), None)
            .unwrap();
        park(&s, 1, vec![approval("a-1"), approval("a-2")]);
        let st = s.state.lock().unwrap();
        // The tool-shaped answer to an approval answers nothing; the approval one is taken.
        assert_eq!(st.items["a-1"].state, ItemState::Pending);
        assert!(!st.answers.contains_key("a-1"));
        assert_eq!(st.items["a-2"].state, ItemState::Answered);
    }

    #[test]
    fn guard_an_early_answer_never_answers_a_subagent_s_call() {
        let s = session();
        with_running_turn(&s);
        s.accept_answer("t-1", answer(json!({"output": "mine"})), None)
            .unwrap();
        park(
            &s,
            1,
            vec![ParkedItem::Tool {
                id: "t-1".into(),
                tool_name: "research".into(),
                input: json!({"task": "look it up"}),
                note: None,
                step: None,
                subagent: None,
            }],
        );
        let st = s.state.lock().unwrap();
        assert_eq!(st.items["t-1"].by, By::Subagent);
        assert_eq!(st.items["t-1"].state, ItemState::Pending);
        assert!(!st.answers.contains_key("t-1"));
    }

    #[test]
    fn guard_at_most_sixteen_answers_are_held() {
        let s = session();
        with_running_turn(&s);
        for i in 0..HELD_MAX {
            s.accept_answer(&format!("h-{i}"), answer(json!({"approved": true})), None)
                .unwrap();
        }
        let refused = s
            .accept_answer("h-more", answer(json!({"approved": true})), None)
            .unwrap_err();
        assert_eq!(refused.status, 404);
        // The same id again replaces its own answer: no new place taken.
        s.accept_answer("h-0", answer(json!({"approved": false})), None)
            .unwrap();
        // Held answers the park does not name are dropped with it.
        park(&s, 1, vec![approval("h-3")]);
        let st = s.state.lock().unwrap();
        assert_eq!(st.answers.len(), 1);
        assert!(st.answers.contains_key("h-3"));
    }

    #[test]
    fn guard_an_item_takes_an_answer_only_while_its_turn_is_parked_on_it() {
        let s = session();
        park(&s, 1, vec![approval("a-1")]);
        // The item is still pending, but no parked turn names it (its turn went on).
        s.state.lock().unwrap().parked = None;
        let refused = s
            .accept_answer("a-1", answer(json!({"approved": true})), None)
            .unwrap_err();
        assert_eq!(refused.status, 404);
        assert!(s.state.lock().unwrap().answers.is_empty());
    }

    /// A recovery reads what was waited for before the session can be written to; a stop or
    /// an answer in between makes that stale.
    #[tokio::test]
    async fn guard_a_child_is_started_only_while_its_turn_still_waits_for_it() {
        let definition = json!({"version": 1, "entry": "a", "nodes": [{"id": "a"}], "edges": []});
        let plan = Arc::new(crate::pipeline::prepare_pipeline(&definition).unwrap());
        for pipeline in [false, true] {
            let s = session_with(HashMap::from([("flow".to_string(), plan.clone())]));
            let call = SubagentCall {
                name: if pipeline { "flow" } else { "research" }.into(),
                task: "look it up".into(),
                profile: None,
            };
            let spawn = |s: &Arc<Session>| {
                if pipeline {
                    s.spawn_pipeline("t-1".into(), call.clone());
                } else {
                    s.spawn_child("t-1".into(), call.clone(), 1, None);
                }
            };
            let waits_for = |ids: &[&str]| {
                let mut st = s.state.lock().unwrap();
                st.parked.as_mut().unwrap().children = ids.iter().map(|i| i.to_string()).collect();
            };
            let at_work = || s.state.lock().unwrap().children.get("t-1").cloned();
            with_running_turn(&s);
            park(&s, 1, vec![approval("a-1")]);
            // Another turn's park: it does not wait for this one.
            spawn(&s);
            assert!(at_work().is_none(), "pipeline: {pipeline}");
            // Answered in between.
            waits_for(&["t-1"]);
            let held = Answer {
                value: answer(json!({"output": "done"})),
                by: By::Subagent,
                at: 1,
            };
            s.state.lock().unwrap().answers.insert("t-1".into(), held);
            spawn(&s);
            assert!(at_work().is_none(), "pipeline: {pipeline}");
            s.state.lock().unwrap().answers.clear();
            // At work already: its token stays the one that stops it.
            let mine = CancellationToken::new();
            s.state
                .lock()
                .unwrap()
                .children
                .insert("t-1".into(), mine.clone());
            spawn(&s);
            mine.cancel();
            assert!(at_work().unwrap().is_cancelled(), "pipeline: {pipeline}");
            // Waited for: started.
            s.state.lock().unwrap().children.clear();
            spawn(&s);
            assert!(!at_work().unwrap().is_cancelled(), "pipeline: {pipeline}");
        }
    }

    #[test]
    fn guard_no_answer_is_held_without_a_running_turn() {
        let s = session();
        let refused = s
            .accept_answer("x", answer(json!({"approved": true})), None)
            .unwrap_err();
        assert_eq!(refused.status, 404);
    }

    #[test]
    fn guard_the_items_kept_are_bounded_and_a_waiting_one_is_never_dropped() {
        let s = session();
        park(&s, 1, vec![approval("first")]);
        for turn in 2..(ITEMS_KEPT as u32 + 40) {
            let id = format!("i-{turn}");
            park(&s, turn, vec![approval(&id)]);
            s.state.lock().unwrap().items[&id].state = ItemState::Answered;
        }
        let st = s.state.lock().unwrap();
        assert!(st.items.len() <= ITEMS_KEPT, "{}", st.items.len());
        assert_eq!(st.items["first"].state, ItemState::Pending);
        assert!(!st.items.contains_key("i-2"));
    }

    #[test]
    fn guard_a_dispatch_is_counted_against_its_turns_round_and_session() {
        let budgets: Budgets = Arc::default();
        assert_eq!(
            take_dispatch(&budgets, None, false, "research").unwrap_err(),
            "subagent \"research\" can only be called from a turn of a session"
        );
        assert!(take_dispatch(&budgets, Some("r-unknown"), true, "p").is_err());
        budgets.lock().unwrap().insert(
            "r-1".into(),
            TurnBudget {
                subagents: Budget {
                    per_round: 2,
                    remaining: 5,
                    dispatched: 0,
                },
                pipelines: Budget {
                    per_round: 3,
                    remaining: 1,
                    dispatched: 0,
                },
            },
        );
        assert!(take_dispatch(&budgets, Some("r-1"), false, "research").is_ok());
        assert!(take_dispatch(&budgets, Some("r-1"), false, "research").is_ok());
        assert_eq!(
            take_dispatch(&budgets, Some("r-1"), false, "research").unwrap_err(),
            "subagent \"research\" refused: at most 2 subagent calls in one round - make fewer calls at once"
        );
        // The kinds are counted apart; the session's remainder binds before the round's.
        assert!(take_dispatch(&budgets, Some("r-1"), true, "flow").is_ok());
        assert_eq!(
            take_dispatch(&budgets, Some("r-1"), true, "flow").unwrap_err(),
            "pipeline \"flow\" refused: this session may start no more pipeline calls - carry on without it"
        );
    }

    /// A session whose parked turn's `research` call (`c-1`) runs a child that parked on two
    /// approvals (`q-1`, `q-2`).
    fn child_waits() -> Arc<Session> {
        let s = session();
        park(
            &s,
            1,
            vec![ParkedItem::Tool {
                id: "c-1".into(),
                tool_name: "research".into(),
                input: json!({"task": "look it up"}),
                note: None,
                step: None,
                subagent: None,
            }],
        );
        s.state.lock().unwrap().parked.as_mut().unwrap().children = vec!["c-1".into()];
        s.child_parked("c-1", "sub-s-1-c-1", &[approval("q-1"), approval("q-2")]);
        s
    }

    fn call() -> SubagentCall {
        SubagentCall {
            name: "research".into(),
            task: "look it up".into(),
            profile: None,
        }
    }

    #[test]
    fn guard_a_child_goes_on_only_once_every_item_it_waits_for_has_its_answer() {
        let s = child_waits();
        let a = s
            .accept_answer("q-1", answer(json!({"approved": true})), None)
            .unwrap();
        assert_eq!(a.child.unwrap()["itemId"], "c-1");
        assert!(s.child_ready("c-1", &call(), "sub-s-1-c-1").is_none());
        s.accept_answer("q-2", answer(json!({"approved": false})), None)
            .unwrap();
        let answers = s.child_ready("c-1", &call(), "sub-s-1-c-1").unwrap();
        assert_eq!(answers.len(), 2);
        // Taken once: the child runs again, it waits for nothing.
        assert!(s.child_ready("c-1", &call(), "sub-s-1-c-1").is_none());
        assert!(
            s.state
                .lock()
                .unwrap()
                .parked
                .as_ref()
                .unwrap()
                .waiting
                .is_empty()
        );
    }

    #[test]
    fn guard_a_child_s_item_is_answered_only_while_that_child_of_the_parked_turn_waits() {
        let ok = |s: &Arc<Session>| {
            s.accept_answer("q-1", answer(json!({"approved": true})), None)
                .map(|a| a.kind)
        };
        // Not a child of the parked turn (any more).
        let s = child_waits();
        s.state
            .lock()
            .unwrap()
            .parked
            .as_mut()
            .unwrap()
            .children
            .clear();
        assert_eq!(ok(&s).unwrap_err().status, 404);
        // The call is answered already (the child is over for the turn).
        let s = child_waits();
        s.state.lock().unwrap().answers.insert(
            "c-1".into(),
            Answer {
                value: answer(json!({"output": "done"})),
                by: By::Subagent,
                at: 1,
            },
        );
        assert_eq!(ok(&s).unwrap_err().status, 404);
        // The child is over.
        let s = child_waits();
        s.state
            .lock()
            .unwrap()
            .child_waits
            .get_mut("c-1")
            .unwrap()
            .closed = true;
        assert_eq!(ok(&s).unwrap_err().status, 404);
        // The item names another child than the one the session started.
        let s = child_waits();
        s.state
            .lock()
            .unwrap()
            .items
            .get_mut("q-1")
            .unwrap()
            .owner
            .as_mut()
            .unwrap()
            .workflow_id = "subagent-s-1-other-c-1".into();
        assert_eq!(ok(&s).unwrap_err().status, 404);
        // The child does not wait for it (another run of it parked).
        let s = child_waits();
        s.state
            .lock()
            .unwrap()
            .child_waits
            .get_mut("c-1")
            .unwrap()
            .parked
            .as_mut()
            .unwrap()
            .run_id = "sub-s-1-c-1-2".into();
        assert_eq!(ok(&s).unwrap_err().status, 404);
        // And a child's item is never held as an early answer of the turn.
        let s = child_waits();
        assert_eq!(ok(&s).unwrap(), ParkedKind::Approval);
        assert!(!s.state.lock().unwrap().answers.contains_key("q-1"));
    }

    #[test]
    fn a_steered_message_the_turn_s_end_already_queued_is_not_queued_again() {
        let s = session();
        with_running_turn(&s);
        let message: Message =
            serde_json::from_value(json!({"id": "m-2", "text": "also this", "at": 1})).unwrap();
        // Offered to the run; the turn ends before the run's control answers that it is over.
        {
            let mut st = s.state.lock().unwrap();
            st.running.as_mut().unwrap().steering.push(message.clone());
        }
        let completed = Outcome::Completed {
            text: "done".into(),
            usage: Usage::default(),
        };
        s.finish_turn(1, completed);
        s.not_steered(message);
        let st = s.state.lock().unwrap();
        let queued: Vec<&str> = st.inbox.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(queued, ["m-2"]);
    }

    #[test]
    fn guard_a_session_that_left_memory_takes_no_write() {
        let message = || Incoming {
            id: "m".into(),
            text: "hi".into(),
            thinking: None,
            context: None,
        };
        let s = session();
        with_running_turn(&s);
        assert!(!s.retire_if_idle());
        assert!(!s.is_retired() && !s.closed().is_cancelled());
        let s = session();
        assert!(s.retire_if_idle());
        assert!(s.closed().is_cancelled());
        assert_eq!(s.accept_message(message(), false).unwrap_err().status, 503);
        assert_eq!(s.accept_stop(false).unwrap_err().status, 503);
        let approved = answer(json!({"approved": true}));
        assert_eq!(
            s.accept_answer("a-1", approved, None).unwrap_err().status,
            503
        );
    }

    /// The runs a session asks for, none of them on record.
    #[derive(Default)]
    struct Asked(Mutex<Vec<String>>);

    #[async_trait::async_trait]
    impl RunPersistence for Asked {
        async fn on_run_start(&self, _: &crate::agent::RunSnapshot) -> Result<()> {
            Ok(())
        }
        async fn on_step_complete(&self, _: &crate::agent::RunSnapshot) -> Result<()> {
            Ok(())
        }
        async fn on_run_complete(&self, _: &crate::agent::RunSnapshot) -> Result<()> {
            Ok(())
        }
        async fn load_run(&self, run_id: &str) -> Result<Option<crate::agent::RunSnapshot>> {
            self.0.lock().unwrap().push(run_id.to_string());
            Ok(None)
        }
    }

    #[tokio::test]
    async fn a_child_started_again_after_two_restarts_takes_a_run_id_of_its_own() {
        // A session with a parked subagent call, as a store gives it back.
        let first = session();
        with_running_turn(&first);
        let call = ParkedItem::Tool {
            id: "t-1".into(),
            tool_name: "research".into(),
            input: json!({"task": "look it up"}),
            note: None,
            step: None,
            subagent: None,
        };
        park(&first, 1, vec![call]);
        let mut state = {
            let mut st = first.state.lock().unwrap();
            st.running = None;
            st.parked.as_mut().unwrap().children = vec!["t-1".into()];
            serde_json::to_value(&*st).unwrap()
        };
        let mut asked_of = vec![];
        for _restart in 0..2 {
            let runs = Arc::new(Asked::default());
            let (persist, mut writes) = mpsc::unbounded_channel();
            let mut env = (*first.env).clone();
            env.runs = runs.clone();
            env.persist = Some(persist);
            // The child's agent never comes: the child stays at work.
            env.agent_of = Arc::new(|_| std::future::pending().boxed());
            let stored = StoredSession {
                id: "s-1".into(),
                state: state.clone(),
                rows: vec![],
            };
            let s = Session::restore(stored, Arc::new(env)).unwrap();
            s.recover(s.unfinished());
            tokio::time::sleep(Duration::from_millis(200)).await;
            while let Ok(write) = writes.try_recv() {
                if let Write::State(_, saved) = write {
                    state = saved;
                }
            }
            asked_of.push(runs.0.lock().unwrap().clone());
        }
        assert_eq!(asked_of[0], ["sub-s-1-t-1"]);
        // The second restart plans the run the first one started, not the first run again.
        assert_eq!(asked_of[1], ["sub-s-1-t-1-2"]);
    }
}
