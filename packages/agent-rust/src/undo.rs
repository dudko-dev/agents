//! Undoing what a task did (the cores' `task-undo-shared.ts`): the journal of a run's changes and
//! the words of the answer. A task is what the host runs with one [`TaskUndoJournal`]
//! (`RunOptions::undo`); this crate has no task board and no dispatcher.
//!
//! A SECURITY BOUNDARY. A task's changes are put back in the reverse order, and only its own:
//!
//!  - a tool says BEFORE a call whether it can be undone ([`with_undo`]), and saves what that
//!    takes before it changes anything ([`ToolUndo::record`]). A call of any other tool that may
//!    change something is counted as one that cannot be undone;
//!  - what is there now is compared with what the task left. Changed since, by the person or by
//!    another task: left as it is, and said;
//!  - the saved versions live in memory only, limited in size, number and time. They are in no
//!    event, log, checkpoint or answer: a report has names and counts;
//!  - nothing is undone twice, a step that fails does not hold up the others, and once an undo has
//!    begun the task can change nothing more.
//!
//! `tests/undo.rs` has a test per guard (`guard_*`).

use crate::error::{Error, Result};
use crate::tools::approval::CanUndo;
use crate::tools::tool::{AgentTool, ToolCallContext};
use futures::FutureExt;
use futures::future::BoxFuture;
use serde::Serialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::panic::AssertUnwindSafe;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::Duration;
use tokio::sync::watch;
use tokio::time::Instant;
use tokio_util::sync::CancellationToken;

/// What the model reads of a call that comes after an undo of its task.
const UNDONE: &str = "This task was undone: it can change nothing more.";
/// What the model reads when a change allowed as one that can be undone can no longer be kept.
pub(crate) const NOT_KEPT: &str = "Nothing was done: the change was allowed as one that can be undone, and it no longer can be. Call the tool again to have it decided anew.";

/// Lost changes named; the others count under the last name.
const LOST_NAMED: usize = 200;
/// The longest name of a tool a report says.
const LABEL_CHARS: usize = 64;

const DEFAULT_MAX_TASK_CHARS: usize = 8_000_000;
const DEFAULT_MAX_CHARS: usize = 24_000_000;
const DEFAULT_MAX_CHANGES: usize = 200;
const DEFAULT_MAX_AGE_MS: u64 = 24 * 60 * 60 * 1000;
const DEFAULT_WAIT_MS: u64 = 10_000;

/// The kind of thing a change was made to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum TaskUndoKind {
    File,
    Lesson,
    Setting,
    Action,
    Other,
}

/// What a change was made to. The name may be a model's (a file's path): text to show, as data.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize)]
pub struct TaskUndoItem {
    pub kind: TaskUndoKind,
    pub name: String,
}

/// What came of putting one change back. `Already`: it is as it was before the task, nothing to
/// do; `Changed`: something else changed it since, left as it is; `Unavailable`: its place is
/// gone.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UndoOutcome {
    Undone,
    Already,
    Changed,
    Unavailable,
}

/// The way back of one change: compare what is there now with what the change left, and put the
/// version before back - only when they are the same. An `Err` is a step that failed: a later
/// undo tries it again.
pub type UndoFn = Arc<dyn Fn() -> BoxFuture<'static, Result<UndoOutcome>> + Send + Sync>;

/// A change a tool is about to make: [`ToolUndo::record`] takes it before it is made.
#[derive(Clone)]
pub struct UndoableChange {
    pub item: TaskUndoItem,
    /// Characters held to undo it (the version before and what it is compared with), counted as
    /// the other cores count them: UTF-16 units.
    pub size: usize,
    /// The tool whose consent this change needed, where it is not the call's own (a program's
    /// write of a file).
    pub under: Option<String>,
    /// `None`: there is no way back, and the change is counted as one that cannot be undone.
    pub undo: Option<UndoFn>,
}

impl std::fmt::Debug for UndoableChange {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("UndoableChange")
            .field("item", &self.item)
            .field("size", &self.size)
            .field("under", &self.under)
            .field("undo", &self.undo.is_some())
            .finish()
    }
}

impl UndoableChange {
    /// A change with its way back.
    pub fn new<F, Fut>(kind: TaskUndoKind, name: impl Into<String>, size: usize, undo: F) -> Self
    where
        F: Fn() -> Fut + Send + Sync + 'static,
        Fut: Future<Output = Result<UndoOutcome>> + Send + 'static,
    {
        UndoableChange {
            item: TaskUndoItem {
                kind,
                name: name.into(),
            },
            size,
            under: None,
            undo: Some(Arc::new(move || undo().boxed())),
        }
    }

    /// A change with no way back: it is named among those no earlier version is kept of.
    pub fn lost(kind: TaskUndoKind, name: impl Into<String>) -> Self {
        UndoableChange {
            item: TaskUndoItem {
                kind,
                name: name.into(),
            },
            size: 0,
            under: None,
            undo: None,
        }
    }
}

/// Whether saved versions of a size fit the task's journal now.
#[derive(Clone)]
pub struct UndoRoom(Arc<Journal>);

impl UndoRoom {
    pub fn fits(&self, size: usize) -> bool {
        self.0.sweep_all();
        self.0.fits(&self.0.state.lock().unwrap(), size)
    }
}

/// Is a call with this input one that can be undone? Asked before it is made, and only when a
/// person is about to be asked to allow it.
pub type UndoCheck = Arc<dyn Fn(Value, UndoRoom) -> BoxFuture<'static, bool> + Send + Sync>;

/// Mark a tool whose calls can be undone (`withUndo`). It promises to record every change it
/// makes ([`tool_undo_of`], [`ToolUndo::record`]) before it makes it: what it does not record is
/// taken as not done. `check` says before a call whether that call can be undone; a check that
/// cannot tell says `false`.
pub fn with_undo<F, Fut>(mut tool: AgentTool, check: F) -> AgentTool
where
    F: Fn(Value, UndoRoom) -> Fut + Send + Sync + 'static,
    Fut: Future<Output = bool> + Send + 'static,
{
    tool.undo_check = Some(Arc::new(move |input, room| check(input, room).boxed()));
    tool
}

/// Where a tool marked with [`with_undo`] records its changes (`toolUndoOf`): `None` when nothing
/// is kept - the run has no journal, or the call only reads.
pub fn tool_undo_of(ctx: &ToolCallContext) -> Option<ToolUndo> {
    ctx.run.as_ref().and_then(|run| run.undo.clone())
}

/// What a tool marked with [`with_undo`] tells of its changes, in one call of it.
#[derive(Clone)]
pub struct ToolUndo {
    call: Arc<CallUndo>,
    under: Option<String>,
}

impl ToolUndo {
    /// Whether saved versions of this many characters fit now.
    pub fn fits(&self, size: usize) -> bool {
        UndoRoom(self.call.journal.clone()).fits(size)
    }

    /// Tell of one change, BEFORE it is made. Without a way back, or when it does not fit, it is
    /// counted as one that cannot be undone. Fails - and then nothing must be done - once the
    /// task was undone, and when a person allowed the call having been told that it can be undone
    /// and it no longer can.
    pub fn record(&self, change: UndoableChange) -> Result<()> {
        self.record_told(change, None)
    }

    /// [`ToolUndo::record`] for a change that was asked about on its own (`told`: as one that
    /// can be undone).
    pub(crate) fn record_told(&self, change: UndoableChange, told: Option<bool>) -> Result<()> {
        self.call.record(
            change,
            self.under.as_deref(),
            told.unwrap_or(self.call.told),
        )
    }

    /// The same, its changes needing the consent of `tool` too.
    #[cfg(feature = "sandbox")]
    pub(crate) fn under(&self, tool: &str) -> ToolUndo {
        ToolUndo {
            call: self.call.clone(),
            under: Some(tool.to_string()),
        }
    }
}

/// The limits of what is kept to undo tasks. Every one given is 1 or more.
#[derive(Debug, Clone, Default)]
pub struct TaskUndoOptions {
    /// Characters of saved versions held for one task (default 8 000 000).
    pub max_task_chars: Option<usize>,
    /// The same for all tasks of the desk (default 24 000 000).
    pub max_chars: Option<usize>,
    /// Changes of one task that can be undone (default 200); later ones cannot.
    pub max_changes: Option<usize>,
    /// How long a saved version is held (ms, default 24 hours).
    pub max_age_ms: Option<u64>,
    /// How long an undo waits for a run or a call that is still going (ms, default 10 000).
    pub wait_ms: Option<u64>,
}

/// What cannot be undone, by tool.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TaskUndoIrreversible {
    /// The tool, where it may be named (never a tool of an MCP server).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool: Option<String>,
    /// Calls that were made.
    pub calls: u64,
    /// Of these: failed or without an answer. They may have taken effect all the same.
    pub unsure: u64,
}

/// What an undo of a task would do: for the host's consent card.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskUndoPlan {
    /// What it would try to put back, each once, the last changed first.
    pub items: Vec<TaskUndoItem>,
    /// The names of the tools that made those changes: for the consent rules, never for a model.
    pub tools: Vec<String>,
    /// What cannot be undone, by tool.
    pub irreversible: Vec<TaskUndoIrreversible>,
    /// Changes whose saved version was not kept (too large, too many) or is no longer (too old).
    pub lost: Vec<TaskUndoItem>,
    /// How far the journal had got: an undo given the plan takes back nothing newer.
    pub up_to: u64,
}

/// What an undo did. Built from what was found and done, by no model.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct TaskUndoReport {
    /// Put back now.
    pub undone: Vec<TaskUndoItem>,
    /// As it was before the task already.
    pub already: Vec<TaskUndoItem>,
    /// Put back only in part: it is not as it was before the task, nor as the task left it.
    pub partly: Vec<TaskUndoItem>,
    /// Changed since by the person or another task: left as it is.
    pub changed: Vec<TaskUndoItem>,
    /// Its place is gone, or no longer takes the earlier value.
    pub unavailable: Vec<TaskUndoItem>,
    /// Putting it back failed; another undo tries again.
    pub failed: Vec<TaskUndoItem>,
    /// A call that changes it has not ended yet: not touched; another undo tries again.
    pub busy: Vec<TaskUndoItem>,
    pub lost: Vec<TaskUndoItem>,
    pub irreversible: Vec<TaskUndoIrreversible>,
    /// Changes an earlier undo of this task had put back: not touched again.
    pub before: u64,
}

/// Once a task was undone: changes put back, and those that were not.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct TaskUndone {
    pub undone: u64,
    pub left: u64,
}

struct Limits {
    max_task_chars: usize,
    max_chars: usize,
    max_changes: usize,
    max_age: Duration,
    wait: Duration,
}

/// The limits, and the room the tasks of a desk share.
struct Budget {
    limits: Limits,
    chars: AtomicUsize,
    /// Changes kept so far by all tasks of the desk: what tells which change came later.
    order: AtomicU64,
}

impl Budget {
    fn reserve(&self, size: usize) -> bool {
        self.chars
            .fetch_update(Ordering::SeqCst, Ordering::SeqCst, |used| {
                used.checked_add(size)
                    .filter(|all| *all <= self.limits.max_chars)
            })
            .is_ok()
    }
}

struct Desk {
    budget: Arc<Budget>,
    journals: Mutex<HashMap<String, Arc<Journal>>>,
    /// The task that lets go of versions as they expire is running.
    watching: AtomicBool,
}

impl Desk {
    fn all(&self) -> Vec<Arc<Journal>> {
        self.journals.lock().unwrap().values().cloned().collect()
    }

    fn of(&self, id: &str) -> Option<Arc<Journal>> {
        self.sweep();
        self.journals.lock().unwrap().get(id).cloned()
    }

    /// Let go of every version held longer than `max_age_ms`.
    fn sweep(&self) {
        for journal in self.all() {
            journal.sweep();
        }
    }

    fn next_expiry(&self) -> Option<Instant> {
        self.all()
            .iter()
            .filter_map(|j| j.state.lock().unwrap().changes.first().map(|c| c.at))
            .min()
            .and_then(|at| at.checked_add(self.budget.limits.max_age))
    }

    /// Versions are let go of when they expire, not only when the desk is next used.
    fn watch_expiry(self: &Arc<Self>) {
        let Ok(runtime) = tokio::runtime::Handle::try_current() else {
            return;
        };
        if self.watching.swap(true, Ordering::SeqCst) {
            return;
        }
        let desk = Arc::downgrade(self);
        runtime.spawn(async move {
            loop {
                let next = {
                    let Some(desk) = desk.upgrade() else { return };
                    desk.sweep();
                    desk.next_expiry()
                };
                match next {
                    Some(at) => tokio::time::sleep_until(at).await,
                    None => break,
                }
            }
            if let Some(desk) = desk.upgrade() {
                desk.watching.store(false, Ordering::SeqCst);
                // A change recorded in between found the watch still on.
                if desk.next_expiry().is_some() {
                    desk.watch_expiry();
                }
            }
        });
    }
}

struct Change {
    item: TaskUndoItem,
    tool: String,
    under: Option<String>,
    /// The call that made it.
    call: Option<u64>,
    size: usize,
    at: Instant,
    undo: UndoFn,
    /// Its number among the changes of the task, from 1.
    n: u64,
    /// The same among the changes of all tasks of the desk.
    order: u64,
}

struct Fixed {
    tool: String,
    label: Option<String>,
    calls: u64,
    unsure: u64,
}

#[derive(Default)]
struct State {
    /// In the order they were made: those that can still be undone.
    changes: Vec<Change>,
    lost: Vec<TaskUndoItem>,
    /// Every thing with a version that is not kept, past the ones named too.
    gone: HashSet<TaskUndoItem>,
    fixed: Vec<Fixed>,
    /// The calls that change something and have not ended.
    open: HashSet<u64>,
    next_call: u64,
    /// The runs going under this journal, by a number of their own.
    runs: HashMap<u64, CancellationToken>,
    next_run: u64,
    /// The calls (their places in the run's call journal) this journal saw made.
    seen: HashSet<String>,
    chars: usize,
    /// Changes recorded in all.
    recorded: u64,
    /// Put back by the undos so far.
    undone: u64,
    /// Found as before the task already: nothing to put back, and not counted as put back.
    as_before: u64,
    closed: bool,
    /// Nothing is saved any more (`forget_undo`).
    forgotten: bool,
    /// The change being put back right now.
    putting: Option<u64>,
    /// The undo going on.
    going: Option<watch::Receiver<Option<TaskUndoReport>>>,
}

impl State {
    fn lose(&mut self, item: TaskUndoItem) {
        self.gone.insert(item.clone());
        if self.lost.len() < LOST_NAMED {
            self.lost.push(item);
        } else {
            self.lost[LOST_NAMED - 1] = TaskUndoItem {
                kind: TaskUndoKind::Other,
                name: "others".into(),
            };
        }
    }

    fn fixed_mut(&mut self, tool: &str, label: Option<&str>) -> &mut Fixed {
        let at = match self.fixed.iter().position(|f| f.tool == tool) {
            Some(at) => at,
            None => {
                self.fixed.push(Fixed {
                    tool: tool.to_string(),
                    label: label.map(str::to_string),
                    calls: 0,
                    unsure: 0,
                });
                self.fixed.len() - 1
            }
        };
        &mut self.fixed[at]
    }

    fn irreversible(&self) -> Vec<TaskUndoIrreversible> {
        let mut out: Vec<TaskUndoIrreversible> = vec![];
        for f in &self.fixed {
            match out.iter_mut().find(|t| t.tool == f.label) {
                Some(entry) => {
                    entry.calls += f.calls;
                    entry.unsure += f.unsure;
                }
                None => out.push(TaskUndoIrreversible {
                    tool: f.label.clone(),
                    calls: f.calls,
                    unsure: f.unsure,
                }),
            }
        }
        out
    }
}

/// The journal of one task.
struct Journal {
    budget: Arc<Budget>,
    desk: Weak<Desk>,
    state: Mutex<State>,
    /// Bumped when a call or a run ends.
    ended: watch::Sender<u64>,
}

impl Journal {
    fn fits(&self, st: &State, size: usize) -> bool {
        let limits = &self.budget.limits;
        !st.closed
            && !st.forgotten
            && st.changes.len() < limits.max_changes
            && st.chars.saturating_add(size) <= limits.max_task_chars
            && self
                .budget
                .chars
                .load(Ordering::SeqCst)
                .saturating_add(size)
                <= limits.max_chars
    }

    /// Let go of the saved version at `at`.
    fn release(&self, st: &mut State, at: usize) -> Change {
        let change = st.changes.remove(at);
        st.chars -= change.size;
        self.budget.chars.fetch_sub(change.size, Ordering::SeqCst);
        change
    }

    /// Let go of a version for good and name it, unless it is just being put back.
    fn give_up(&self, st: &mut State, at: usize) {
        let change = self.release(st, at);
        if st.putting != Some(change.n) {
            st.lose(change.item);
        }
    }

    fn sweep(&self) {
        let max_age = self.budget.limits.max_age;
        let mut st = self.state.lock().unwrap();
        while st
            .changes
            .first()
            .is_some_and(|c| c.at.elapsed() >= max_age)
        {
            self.give_up(&mut st, 0);
        }
    }

    /// Of this journal, and of the others that share its room.
    fn sweep_all(&self) {
        match self.desk.upgrade() {
            Some(desk) => desk.sweep(),
            None => self.sweep(),
        }
    }

    fn forget(&self) {
        let mut st = self.state.lock().unwrap();
        st.forgotten = true;
        while !st.changes.is_empty() {
            self.give_up(&mut st, 0);
        }
    }

    /// Whether a later change of another task still holds this thing: what looks as before now
    /// may be that change's doing, and undoing it brings this one back. A setting and an app
    /// action tell of this themselves (their names here are labels).
    fn changed_later(&self, order: u64, item: &TaskUndoItem) -> bool {
        if matches!(item.kind, TaskUndoKind::Setting | TaskUndoKind::Action) {
            return false;
        }
        let Some(desk) = self.desk.upgrade() else {
            return false;
        };
        desk.all()
            .iter()
            .filter(|other| !std::ptr::eq(Arc::as_ptr(other), self))
            .any(|other| {
                let st = other.state.lock().unwrap();
                st.changes
                    .iter()
                    .any(|c| c.order > order && c.item == *item)
            })
    }

    fn bump(&self) {
        self.ended.send_modify(|n| *n = n.wrapping_add(1));
    }

    /// Until no run and no call that changes something is going, at most `wait_ms`.
    async fn settled(&self) {
        let deadline = Instant::now().checked_add(self.budget.limits.wait);
        let mut ended = self.ended.subscribe();
        loop {
            {
                let st = self.state.lock().unwrap();
                if st.runs.is_empty() && st.open.is_empty() {
                    return;
                }
            }
            let next = ended.changed();
            let came = match deadline {
                Some(at) => tokio::time::timeout_at(at, next).await.is_ok(),
                None => {
                    let _ = next.await;
                    true
                }
            };
            if !came {
                return;
            }
        }
    }

    async fn undo_all(&self, up_to: u64) -> TaskUndoReport {
        let before = self.state.lock().unwrap().undone;
        self.settled().await;
        // What a call still going may yet write, or wrote after the plan was read, is not put
        // back, nor are its earlier versions.
        let (busy, order) = {
            let st = self.state.lock().unwrap();
            let busy: Vec<TaskUndoItem> = st
                .changes
                .iter()
                .filter(|c| c.call.is_some_and(|id| st.open.contains(&id)) || c.n > up_to)
                .map(|c| c.item.clone())
                .collect();
            let order: Vec<u64> = st.changes.iter().rev().map(|c| c.n).collect();
            (busy, order)
        };
        let mut undone = vec![];
        let mut already = vec![];
        let mut changed = vec![];
        let mut unavailable = vec![];
        let mut failed = vec![];
        for n in order {
            let (item, made, undo) = {
                let mut st = self.state.lock().unwrap();
                // Let go of meanwhile (expired, forgotten).
                let Some(c) = st.changes.iter().find(|c| c.n == n) else {
                    continue;
                };
                // With a version that is not kept (let go of meanwhile too), an older or a newer
                // one is no way back: the thing is left as it is.
                if busy.contains(&c.item) || st.gone.contains(&c.item) {
                    continue;
                }
                let found = (c.item.clone(), c.order, c.undo.clone());
                st.putting = Some(n);
                found
            };
            let how = AssertUnwindSafe(async { undo().await })
                .catch_unwind()
                .await;
            // What looks as before only because of a later task is not final: the version
            // stays, and a later undo judges it again.
            let held =
                matches!(how, Ok(Ok(UndoOutcome::Already))) && self.changed_later(made, &item);
            let mut st = self.state.lock().unwrap();
            st.putting = None;
            let (list, back) = match how {
                Ok(Ok(UndoOutcome::Undone)) => (&mut undone, Some(true)),
                Ok(Ok(UndoOutcome::Already)) if !held => (&mut already, Some(false)),
                Ok(Ok(UndoOutcome::Already | UndoOutcome::Changed)) => (&mut changed, None),
                Ok(Ok(UndoOutcome::Unavailable)) => (&mut unavailable, None),
                Ok(Err(_)) | Err(_) => (&mut failed, None),
            };
            list.push(item);
            let Some(put_back) = back else { continue };
            if put_back {
                st.undone += 1;
            } else {
                st.as_before += 1;
            }
            if let Some(at) = st.changes.iter().position(|c| c.n == n) {
                self.release(&mut st, at);
            }
        }
        // One thing changed several times is told of once: as put back in part where one step
        // was put back and another was not, else by the worst that came of it.
        let st = self.state.lock().unwrap();
        let worse: HashSet<&TaskUndoItem> = busy
            .iter()
            .chain(&failed)
            .chain(&changed)
            .chain(&unavailable)
            .chain(&st.lost)
            .collect();
        let mut told: HashSet<TaskUndoItem> = HashSet::new();
        let mut pick = |items: &[TaskUndoItem]| -> Vec<TaskUndoItem> {
            items
                .iter()
                .filter(|item| told.insert((*item).clone()))
                .cloned()
                .collect()
        };
        let in_part: Vec<TaskUndoItem> = undone
            .iter()
            .filter(|item| worse.contains(item))
            .cloned()
            .collect();
        let partly = pick(&in_part);
        let busy = pick(&busy);
        let failed = pick(&failed);
        let changed = pick(&changed);
        let unavailable = pick(&unavailable);
        let lost = pick(&st.lost);
        TaskUndoReport {
            undone: pick(&undone),
            already: pick(&already),
            partly,
            changed,
            unavailable,
            failed,
            busy,
            lost,
            irreversible: st.irreversible(),
            before,
        }
    }
}

/// One call that may change something.
struct CallUndo {
    journal: Arc<Journal>,
    tool: String,
    /// The person allowed the call having been told that it can be undone.
    told: bool,
    /// It is counted as one that cannot be undone (its tool is not marked).
    counted: bool,
    state: Mutex<CallState>,
}

struct CallState {
    open: Option<u64>,
    over: bool,
}

impl CallUndo {
    /// The number this call is open under, while it is not over.
    fn going(call: &mut CallState, st: &mut State) -> Option<u64> {
        if call.open.is_none() && !call.over {
            st.next_call += 1;
            st.open.insert(st.next_call);
            call.open = Some(st.next_call);
        }
        call.open
    }

    fn record(&self, change: UndoableChange, under: Option<&str>, told: bool) -> Result<()> {
        let journal = &self.journal;
        journal.sweep_all();
        let UndoableChange {
            item,
            size,
            under: own,
            undo,
        } = change;
        let mut call = self.state.lock().unwrap();
        let mut st = journal.state.lock().unwrap();
        if st.closed {
            return Err(Error::msg(UNDONE));
        }
        if let Some(undo) = undo
            && journal.fits(&st, size)
            && journal.budget.reserve(size)
        {
            let open = Self::going(&mut call, &mut st);
            st.recorded += 1;
            let n = st.recorded;
            st.chars += size;
            st.changes.push(Change {
                item,
                tool: self.tool.clone(),
                under: under.map(str::to_string).or(own),
                call: open,
                size,
                at: Instant::now(),
                undo,
                n,
                order: journal.budget.order.fetch_add(1, Ordering::SeqCst),
            });
            drop(st);
            drop(call);
            if let Some(desk) = journal.desk.upgrade() {
                desk.watch_expiry();
            }
            return Ok(());
        }
        if told {
            return Err(Error::msg(NOT_KEPT));
        }
        st.recorded += 1;
        st.lose(item);
        Ok(())
    }

    /// The call is over: `done`, or it failed or never answered and may have taken effect.
    fn end(&self, done: bool) {
        let mut call = self.state.lock().unwrap();
        if call.over {
            return;
        }
        call.over = true;
        let mut st = self.journal.state.lock().unwrap();
        if let Some(open) = call.open {
            st.open.remove(&open);
        }
        if self.counted
            && done
            && let Some(f) = st.fixed.iter_mut().find(|f| f.tool == self.tool)
        {
            f.unsure = f.unsure.saturating_sub(1);
        }
        drop(st);
        self.journal.bump();
    }
}

/// A call from its start to its end: one that is dropped on the way (the run was stopped) ended
/// without an answer.
pub(crate) struct OpenUndo(Arc<CallUndo>);

impl OpenUndo {
    pub(crate) fn handle(&self) -> ToolUndo {
        ToolUndo {
            call: self.0.clone(),
            under: None,
        }
    }

    pub(crate) fn end(self, done: bool) {
        self.0.end(done);
    }
}

impl Drop for OpenUndo {
    fn drop(&mut self) {
        self.0.end(false);
    }
}

/// A run going under a journal: an undo stops it and waits for it to be dropped.
pub(crate) struct RunningUndo {
    journal: Arc<Journal>,
    n: u64,
}

impl Drop for RunningUndo {
    fn drop(&mut self) {
        self.journal.state.lock().unwrap().runs.remove(&self.n);
        self.journal.bump();
    }
}

/// The name a report may say for a tool: never a tool of an MCP server (its name is the
/// server's), the part before `__`, and only a plain short word.
pub(crate) fn tool_label(name: &str, tool: &AgentTool) -> Option<String> {
    if tool.mcp.is_some() {
        return None;
    }
    let label = name.split("__").next().unwrap_or_default();
    let plain = !label.is_empty()
        && label.len() <= LABEL_CHARS
        && label
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b));
    plain.then(|| label.to_string())
}

/// The journal of one task's changes: hand it to the task's run (`RunOptions::undo`). Cheap to
/// clone; every clone is the same journal, and a resume of the task's run takes the same one.
#[derive(Clone)]
pub struct TaskUndoJournal(Arc<Journal>);

impl std::fmt::Debug for TaskUndoJournal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("TaskUndoJournal").finish_non_exhaustive()
    }
}

impl TaskUndoJournal {
    /// Asks `check` whether a call with `input` can be undone; a check that panics says no.
    pub(crate) fn asking(&self, check: UndoCheck, input: Value) -> CanUndo {
        let room = UndoRoom(self.0.clone());
        Arc::new(move || {
            let (check, room, input) = (check.clone(), room.clone(), input.clone());
            AssertUnwindSafe(async move { check(input, room).await })
                .catch_unwind()
                .map(|said| said.unwrap_or(false))
                .boxed()
        })
    }

    /// A run of the task goes on under this token until the guard is dropped.
    pub(crate) fn running(&self, cancel: CancellationToken) -> RunningUndo {
        let mut st = self.0.state.lock().unwrap();
        // An undone task does not go on.
        if st.closed {
            cancel.cancel();
        }
        st.next_run += 1;
        let n = st.next_run;
        st.runs.insert(n, cancel);
        RunningUndo {
            journal: self.0.clone(),
            n,
        }
    }

    /// A call that may change something is about to run. `declared`: its tool is marked with
    /// [`with_undo`]. `key`: its place in the run's call journal. Fails once an undo of the task
    /// has begun.
    pub(crate) fn begin(
        &self,
        tool: &str,
        label: Option<&str>,
        declared: bool,
        told: bool,
        key: Option<&str>,
    ) -> Result<OpenUndo> {
        let mut st = self.0.state.lock().unwrap();
        if st.closed {
            return Err(Error::msg(UNDONE));
        }
        // Run again by a resume of the run: it is one call.
        let again = key.is_some_and(|k| !st.seen.insert(k.to_string()));
        let counted = !declared && !again;
        if counted {
            // Until its end is told, a call may or may not have taken effect.
            let f = st.fixed_mut(tool, label);
            f.calls += 1;
            f.unsure += 1;
        }
        let mut call = CallState {
            open: None,
            over: false,
        };
        if declared {
            CallUndo::going(&mut call, &mut st);
        }
        drop(st);
        Ok(OpenUndo(Arc::new(CallUndo {
            journal: self.0.clone(),
            tool: tool.to_string(),
            told,
            counted,
            state: Mutex::new(call),
        })))
    }

    /// A call answered from the run's call journal on a resume. One this journal never saw made
    /// (an earlier process made it) cannot be undone from here.
    pub(crate) fn replayed(&self, key: &str, tool: &str, label: Option<&str>, failed: bool) {
        let mut st = self.0.state.lock().unwrap();
        if st.seen.insert(key.to_string()) {
            let f = st.fixed_mut(tool, label);
            f.calls += 1;
            f.unsure += u64::from(failed);
        }
    }
}

/// The journals of a host's tasks and the room they share: what a task board does for undo in
/// the other cores.
#[derive(Clone)]
pub struct UndoDesk(Arc<Desk>);

impl std::fmt::Debug for UndoDesk {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("UndoDesk").finish_non_exhaustive()
    }
}

/// A desk with these limits (`createUndoDesk`).
pub fn create_undo_desk(options: TaskUndoOptions) -> Result<UndoDesk> {
    fn limit<T: PartialEq + Default>(name: &str, given: Option<T>, default: T) -> Result<T> {
        match given {
            Some(n) if n == T::default() => Err(Error::Config(format!(
                "create_undo_desk: undo.{name} must be 1 or more, got: 0"
            ))),
            Some(n) => Ok(n),
            None => Ok(default),
        }
    }
    let limits = Limits {
        max_task_chars: limit(
            "max_task_chars",
            options.max_task_chars,
            DEFAULT_MAX_TASK_CHARS,
        )?,
        max_chars: limit("max_chars", options.max_chars, DEFAULT_MAX_CHARS)?,
        max_changes: limit("max_changes", options.max_changes, DEFAULT_MAX_CHANGES)?,
        max_age: Duration::from_millis(limit(
            "max_age_ms",
            options.max_age_ms,
            DEFAULT_MAX_AGE_MS,
        )?),
        wait: Duration::from_millis(limit("wait_ms", options.wait_ms, DEFAULT_WAIT_MS)?),
    };
    Ok(UndoDesk(Arc::new(Desk {
        budget: Arc::new(Budget {
            limits,
            chars: AtomicUsize::new(0),
            order: AtomicU64::new(0),
        }),
        journals: Mutex::default(),
        watching: AtomicBool::new(false),
    })))
}

impl UndoDesk {
    /// The journal of a new task. An id opened again starts a new journal, and what the one
    /// before kept is let go of.
    pub fn open(&self, id: &str) -> TaskUndoJournal {
        let journal = Arc::new(Journal {
            budget: self.0.budget.clone(),
            desk: Arc::downgrade(&self.0),
            state: Mutex::default(),
            ended: watch::channel(0).0,
        });
        let old = self
            .0
            .journals
            .lock()
            .unwrap()
            .insert(id.to_string(), journal.clone());
        if let Some(old) = old {
            old.forget();
        }
        TaskUndoJournal(journal)
    }

    /// What [`UndoDesk::undo`] would try, for a consent card (`undoable`). `None`: no such task.
    pub fn undoable(&self, id: &str) -> Option<TaskUndoPlan> {
        let journal = self.0.of(id)?;
        let st = journal.state.lock().unwrap();
        // A thing with a version that was not kept is left as it is by the undo: not offered.
        let newest: Vec<&Change> = st
            .changes
            .iter()
            .rev()
            .filter(|c| !st.gone.contains(&c.item))
            .collect();
        let mut items: Vec<TaskUndoItem> = vec![];
        let mut tools: Vec<String> = vec![];
        for c in newest {
            if !items.contains(&c.item) {
                items.push(c.item.clone());
            }
            for tool in std::iter::once(&c.tool).chain(c.under.as_ref()) {
                if !tools.contains(tool) {
                    tools.push(tool.clone());
                }
            }
        }
        let mut lost: Vec<TaskUndoItem> = vec![];
        for item in &st.lost {
            if !lost.contains(item) {
                lost.push(item.clone());
            }
        }
        Some(TaskUndoPlan {
            items,
            tools,
            irreversible: st.irreversible(),
            lost,
            up_to: st.recorded,
        })
    }

    /// Put back what the task changed, the last change first; a run of it that still goes is
    /// stopped first and waited for (at most `wait_ms`). Only its own changes: what the person or
    /// another task changed since is left as it is and reported. A second undo does nothing
    /// twice, and one asked while it goes on gets the same answer. Nobody is asked here: ask the
    /// person first, and give the plan you showed them ([`UndoDesk::undoable`]) - what was
    /// written since is then left, and said so. `None`: no such task.
    pub async fn undo(&self, id: &str, plan: Option<&TaskUndoPlan>) -> Option<TaskUndoReport> {
        let journal = self.0.of(id)?;
        let up_to = plan.map_or(u64::MAX, |p| p.up_to);
        let mut answer = {
            let mut st = journal.state.lock().unwrap();
            st.closed = true;
            for run in st.runs.values() {
                run.cancel();
            }
            match &st.going {
                Some(answer) => answer.clone(),
                None => {
                    let (told, answer) = watch::channel(None);
                    st.going = Some(answer.clone());
                    let journal = journal.clone();
                    // A task of its own: a caller that stops waiting leaves nothing half done.
                    tokio::spawn(async move {
                        let report = journal.undo_all(up_to).await;
                        journal.state.lock().unwrap().going = None;
                        told.send_replace(Some(report));
                    });
                    answer
                }
            }
        };
        answer.wait_for(Option::is_some).await.ok()?.clone()
    }

    /// Set once an undo of the task was made.
    pub fn undone(&self, id: &str) -> Option<TaskUndone> {
        let journal = self.0.of(id)?;
        let st = journal.state.lock().unwrap();
        if st.undone == 0 && !(st.closed && st.going.is_none()) {
            return None;
        }
        let calls: u64 = st.fixed.iter().map(|f| f.calls).sum();
        let left = st.recorded.saturating_sub(st.undone + st.as_before) + calls;
        (st.undone + left > 0).then_some(TaskUndone {
            undone: st.undone,
            left,
        })
    }

    /// Let go of the versions kept to undo a task (every task's, with `None`) and keep none for
    /// it from now on (`forgetUndo`): call it when the chat the task belongs to is deleted.
    pub fn forget_undo(&self, id: Option<&str>) {
        let journals: Vec<Arc<Journal>> = match id {
            Some(id) => self.0.of(id).into_iter().collect(),
            None => self.0.all(),
        };
        for journal in journals {
            journal.forget();
        }
    }

    /// The host no longer has the task: its journal is forgotten and removed.
    pub fn drop_task(&self, id: &str) {
        let journal = self.0.journals.lock().unwrap().remove(id);
        if let Some(journal) = journal {
            journal.forget();
        }
    }
}

// ── words ──

fn plural(n: u64, word: &str) -> String {
    format!("{n} {word}{}", if n == 1 { "" } else { "s" })
}

/// What an undo did, in words from a template: names are left to [`TaskUndoReport`].
pub fn render_task_undo(report: &TaskUndoReport) -> String {
    let things = |list: &[TaskUndoItem]| plural(list.len() as u64, "thing");
    let calls: u64 = report.irreversible.iter().map(|t| t.calls).sum();
    let unsure: u64 = report.irreversible.iter().map(|t| t.unsure).sum();
    let names: Vec<&str> = report
        .irreversible
        .iter()
        .filter_map(|t| t.tool.as_deref())
        .collect();
    let shown = &names[..names.len().min(3)];
    let more = report.irreversible.len() > shown.len();
    let by = if shown.is_empty() {
        String::new()
    } else {
        format!(
            " ({}{})",
            shown.join(", "),
            if more { " and more" } else { "" }
        )
    };
    let mut parts: Vec<String> = vec![];
    let mut say = |list: &[TaskUndoItem], text: &dyn Fn(String) -> String| {
        if !list.is_empty() {
            parts.push(text(things(list)));
        }
    };
    say(&report.undone, &|n| {
        format!("Put back as before the task: {n}.")
    });
    say(&report.already, &|n| {
        format!("As before the task already: {n}.")
    });
    say(&report.partly, &|n| {
        format!(
            "Put back only in part, so not as it was before the task (the rest had been changed since, or could not be put back): {n}."
        )
    });
    say(&report.changed, &|n| {
        format!(
            "Not put back, because it is not as the task left it (changed since, or its write failed): {n}, left as it is now."
        )
    });
    say(&report.busy, &|n| {
        format!(
            "Still being written, or written just now, so not put back yet: {n}. Ask again in a moment."
        )
    });
    say(&report.failed, &|n| {
        format!("Could not be put back, an error: {n}.")
    });
    say(&report.unavailable, &|n| {
        format!(
            "Could not be put back, its place is gone or takes the earlier value no longer: {n}."
        )
    });
    say(&report.lost, &|n| {
        format!("Cannot be put back, no earlier version is kept: {n}.")
    });
    if calls > 0 {
        let may = if unsure > 0 {
            format!(", of which {unsure} failed or never answered and may have taken effect")
        } else {
            String::new()
        };
        parts.push(format!(
            "Cannot be undone: {}{by}{may}.",
            plural(calls, "call")
        ));
    }
    let none = report.undone.is_empty() && report.already.is_empty() && report.partly.is_empty();
    if report.before > 0 {
        let earlier = format!(
            "An earlier undo had put back {}: not touched again.",
            plural(report.before, "change")
        );
        if none {
            parts.splice(0..0, ["Nothing more was put back.".to_string(), earlier]);
        } else {
            parts.push(earlier);
        }
        return parts.join(" ");
    }
    if parts.is_empty() {
        return "Nothing was put back: there is nothing to put back.".into();
    }
    if none {
        parts.insert(0, "Nothing was put back.".into());
    }
    parts.join(" ")
}

/// After the summary of a task that was undone.
pub fn render_task_undone(undone: &TaskUndone) -> String {
    let left = if undone.left > 0 {
        format!(", {} not", undone.left)
    } else {
        String::new()
    };
    format!(
        "Undone since: {} put back{left}.",
        plural(undone.undone, "change")
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tools::tool::define_tool;
    use serde_json::json;
    use std::sync::atomic::AtomicU32;
    use tokio::sync::Notify;

    fn desk(options: TaskUndoOptions) -> UndoDesk {
        create_undo_desk(options).unwrap()
    }

    /// A way back that counts how often it was taken.
    fn back(name: &str, size: usize, taken: &Arc<AtomicU32>) -> UndoableChange {
        let taken = taken.clone();
        UndoableChange::new(TaskUndoKind::File, name, size, move || {
            taken.fetch_add(1, Ordering::SeqCst);
            async { Ok(UndoOutcome::Undone) }
        })
    }

    /// One whole call of a marked tool that makes one change.
    fn call(journal: &TaskUndoJournal, change: UndoableChange) -> Result<()> {
        let open = journal.begin("fs_write", Some("fs_write"), true, false, None)?;
        let told = open.handle().record(change);
        open.end(told.is_ok());
        told
    }

    fn names(items: &[TaskUndoItem]) -> Vec<&str> {
        items.iter().map(|i| i.name.as_str()).collect()
    }

    fn room(journal: &TaskUndoJournal) -> UndoRoom {
        UndoRoom(journal.0.clone())
    }

    fn held(desk: &UndoDesk) -> usize {
        desk.0.budget.chars.load(Ordering::SeqCst)
    }

    #[test]
    fn guard_a_limit_of_zero_is_refused() {
        let zero = [
            TaskUndoOptions {
                max_task_chars: Some(0),
                ..Default::default()
            },
            TaskUndoOptions {
                max_chars: Some(0),
                ..Default::default()
            },
            TaskUndoOptions {
                max_changes: Some(0),
                ..Default::default()
            },
            TaskUndoOptions {
                max_age_ms: Some(0),
                ..Default::default()
            },
            TaskUndoOptions {
                wait_ms: Some(0),
                ..Default::default()
            },
        ];
        for options in zero {
            assert!(create_undo_desk(options).is_err());
        }
    }

    #[tokio::test(start_paused = true)]
    async fn guard_a_version_held_too_long_is_let_go() {
        let desk = desk(TaskUndoOptions {
            max_age_ms: Some(1000),
            ..Default::default()
        });
        let taken = Arc::new(AtomicU32::new(0));
        let journal = desk.open("t");
        call(&journal, back("/a", 10, &taken)).unwrap();
        tokio::time::advance(Duration::from_millis(999)).await;
        assert_eq!(names(&desk.undoable("t").unwrap().items), ["/a"]);
        tokio::time::advance(Duration::from_millis(1)).await;
        let plan = desk.undoable("t").unwrap();
        assert!(plan.items.is_empty());
        assert_eq!(names(&plan.lost), ["/a"]);
        let report = desk.undo("t", None).await.unwrap();
        assert_eq!(names(&report.lost), ["/a"]);
        assert!(report.undone.is_empty());
        assert_eq!(taken.load(Ordering::SeqCst), 0);
    }

    #[tokio::test(start_paused = true)]
    async fn guard_an_expired_version_is_freed_with_nobody_asking() {
        let desk = desk(TaskUndoOptions {
            max_age_ms: Some(1000),
            ..Default::default()
        });
        let taken = Arc::new(AtomicU32::new(0));
        call(&desk.open("t"), back("/a", 10, &taken)).unwrap();
        assert_eq!(held(&desk), 10);
        // Nothing of the desk is touched: the watch lets go by itself.
        tokio::time::sleep(Duration::from_millis(1500)).await;
        assert_eq!(held(&desk), 0);
        // And it starts again for what comes later.
        call(&desk.open("u"), back("/b", 7, &taken)).unwrap();
        tokio::time::sleep(Duration::from_millis(1500)).await;
        assert_eq!(held(&desk), 0);
    }

    #[test]
    fn guard_the_room_of_the_tasks_is_shared_and_given_back() {
        let desk = desk(TaskUndoOptions {
            max_task_chars: Some(60),
            max_chars: Some(100),
            ..Default::default()
        });
        let taken = Arc::new(AtomicU32::new(0));
        let (a, b) = (desk.open("a"), desk.open("b"));
        call(&a, back("/a", 60, &taken)).unwrap();
        // Over the task's room.
        call(&a, back("/a2", 1, &taken)).unwrap();
        assert_eq!(names(&desk.undoable("a").unwrap().lost), ["/a2"]);
        assert!(room(&b).fits(40));
        assert!(!room(&b).fits(41), "the tasks share max_chars");
        call(&b, back("/b", 41, &taken)).unwrap();
        assert_eq!(names(&desk.undoable("b").unwrap().lost), ["/b"]);
        assert_eq!(held(&desk), 60);
        desk.drop_task("a");
        assert_eq!(held(&desk), 0);
        assert!(desk.undoable("a").is_none());
        // Opened again, the old journal is let go of and keeps nothing more.
        let c = desk.open("c");
        call(&c, back("/c", 50, &taken)).unwrap();
        desk.open("c");
        assert_eq!(held(&desk), 0);
        call(&c, back("/c2", 5, &taken)).unwrap();
        assert_eq!(held(&desk), 0, "the replaced journal takes nothing");
    }

    #[tokio::test]
    async fn guard_changes_past_the_cap_are_lost_and_their_names_capped() {
        let desk = desk(TaskUndoOptions {
            max_changes: Some(1),
            ..Default::default()
        });
        let taken = Arc::new(AtomicU32::new(0));
        let journal = desk.open("t");
        for n in 0..LOST_NAMED + 5 {
            call(&journal, back(&format!("/{n}"), 1, &taken)).unwrap();
        }
        let report = desk.undo("t", None).await.unwrap();
        assert_eq!(names(&report.undone), ["/0"]);
        assert_eq!(report.lost.len(), LOST_NAMED);
        assert_eq!(
            report.lost.last().unwrap(),
            &TaskUndoItem {
                kind: TaskUndoKind::Other,
                name: "others".into()
            }
        );
    }

    /// With a version that is not kept, an older or a newer one is no way back.
    #[tokio::test]
    async fn guard_a_thing_with_a_lost_version_is_left_as_it_is() {
        let desk = desk(TaskUndoOptions {
            max_task_chars: Some(10),
            max_changes: Some(LOST_NAMED + 10),
            ..Default::default()
        });
        let taken = Arc::new(AtomicU32::new(0));
        let journal = desk.open("t");
        call(&journal, back("/a", 5, &taken)).unwrap();
        call(&journal, back("/a", 50, &taken)).unwrap();
        call(&journal, back("/b", 5, &taken)).unwrap();
        assert_eq!(names(&desk.undoable("t").unwrap().items), ["/b"]);
        let report = desk.undo("t", None).await.unwrap();
        assert_eq!(names(&report.undone), ["/b"]);
        assert_eq!(names(&report.lost), ["/a"]);
        assert_eq!(taken.load(Ordering::SeqCst), 1);
    }

    /// Past the names a report keeps, a thing with a lost version is still left.
    #[tokio::test]
    async fn guard_a_lost_version_past_the_named_ones_is_still_known() {
        let desk = desk(TaskUndoOptions {
            max_task_chars: Some(10),
            ..Default::default()
        });
        let taken = Arc::new(AtomicU32::new(0));
        let journal = desk.open("t");
        call(&journal, back("/kept", 5, &taken)).unwrap();
        for n in 0..LOST_NAMED + 1 {
            call(&journal, back(&format!("/{n}"), 50, &taken)).unwrap();
        }
        call(&journal, back("/kept", 50, &taken)).unwrap();
        let report = desk.undo("t", None).await.unwrap();
        assert!(report.undone.is_empty());
        assert_eq!(taken.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn guard_a_call_still_writing_is_not_put_back_yet() {
        let desk = desk(TaskUndoOptions {
            wait_ms: Some(20),
            ..Default::default()
        });
        let taken = Arc::new(AtomicU32::new(0));
        let journal = desk.open("t");
        call(&journal, back("/a", 1, &taken)).unwrap();
        let open = journal
            .begin("fs_write", Some("fs_write"), true, false, None)
            .unwrap();
        open.handle().record(back("/a", 1, &taken)).unwrap();
        let report = desk.undo("t", None).await.unwrap();
        assert_eq!(names(&report.busy), ["/a"]);
        assert!(report.undone.is_empty());
        assert_eq!(
            taken.load(Ordering::SeqCst),
            0,
            "no earlier version of it either"
        );
        open.end(true);
        let report = desk.undo("t", None).await.unwrap();
        assert_eq!(names(&report.undone), ["/a"]);
        assert_eq!(taken.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn guard_what_was_written_after_the_plan_is_left() {
        let desk = desk(TaskUndoOptions::default());
        let taken = Arc::new(AtomicU32::new(0));
        let journal = desk.open("t");
        call(&journal, back("/a", 1, &taken)).unwrap();
        let plan = desk.undoable("t").unwrap();
        call(&journal, back("/b", 1, &taken)).unwrap();
        let report = desk.undo("t", Some(&plan)).await.unwrap();
        assert_eq!(names(&report.undone), ["/a"]);
        assert_eq!(names(&report.busy), ["/b"]);
    }

    #[test]
    fn guard_a_dropped_call_is_over_and_unsure() {
        let desk = desk(TaskUndoOptions::default());
        let journal = desk.open("t");
        // One of an unmarked tool, and one of a marked one, which an undo waits for.
        for declared in [false, true] {
            drop(
                journal
                    .begin("send", Some("send"), declared, false, None)
                    .unwrap(),
            );
        }
        let st = journal.0.state.lock().unwrap();
        assert!(st.open.is_empty());
        assert_eq!((st.fixed[0].calls, st.fixed[0].unsure), (1, 1));
    }

    #[tokio::test]
    async fn guard_an_undone_task_takes_nothing_more() {
        let desk = desk(TaskUndoOptions::default());
        let taken = Arc::new(AtomicU32::new(0));
        let journal = desk.open("t");
        let going = journal
            .begin("fs_write", Some("fs_write"), true, false, None)
            .unwrap();
        desk.undo("u", None).await;
        let handle = going.handle();
        // The undo waits for the call, which can change nothing any more.
        let undoing = {
            let desk = desk.clone();
            tokio::spawn(async move { desk.undo("t", None).await })
        };
        tokio::task::yield_now().await;
        let refused = handle.record(back("/a", 1, &taken)).unwrap_err();
        assert_eq!(refused.to_string(), UNDONE);
        going.end(false);
        undoing.await.unwrap().unwrap();
        for declared in [true, false] {
            let refused = journal
                .begin("fs_write", None, declared, false, None)
                .err()
                .expect("no call begins");
            assert_eq!(refused.to_string(), UNDONE);
        }
    }

    #[tokio::test]
    async fn guard_a_run_going_is_stopped_and_waited_for() {
        let desk = desk(TaskUndoOptions::default());
        let journal = desk.open("t");
        let taken = Arc::new(AtomicU32::new(0));
        call(&journal, back("/a", 1, &taken)).unwrap();
        let cancel = CancellationToken::new();
        let running = journal.running(cancel.clone());
        let undoing = {
            let desk = desk.clone();
            tokio::spawn(async move { desk.undo("t", None).await })
        };
        cancel.cancelled().await;
        tokio::time::sleep(Duration::from_millis(30)).await;
        assert_eq!(taken.load(Ordering::SeqCst), 0, "not before the run ended");
        assert!(desk.undone("t").is_none(), "an undo still going is no undo");
        drop(running);
        assert_eq!(names(&undoing.await.unwrap().unwrap().undone), ["/a"]);
        // A run that starts on an undone task is stopped at once.
        let late = CancellationToken::new();
        let _late = journal.running(late.clone());
        assert!(late.is_cancelled());
    }

    #[tokio::test]
    async fn guard_undos_asked_together_put_back_once() {
        let desk = desk(TaskUndoOptions::default());
        let gate = Arc::new(Notify::new());
        let taken = Arc::new(AtomicU32::new(0));
        let journal = desk.open("t");
        let (wait, count) = (gate.clone(), taken.clone());
        call(
            &journal,
            UndoableChange::new(TaskUndoKind::File, "/a", 1, move || {
                count.fetch_add(1, Ordering::SeqCst);
                let wait = wait.clone();
                async move {
                    wait.notified().await;
                    Ok(UndoOutcome::Undone)
                }
            }),
        )
        .unwrap();
        let ask = || {
            let desk = desk.clone();
            tokio::spawn(async move { desk.undo("t", None).await.unwrap() })
        };
        let (first, second) = (ask(), ask());
        tokio::time::sleep(Duration::from_millis(20)).await;
        gate.notify_one();
        let (first, second) = (first.await.unwrap(), second.await.unwrap());
        assert_eq!(first, second);
        assert_eq!(taken.load(Ordering::SeqCst), 1);
        let third = desk.undo("t", None).await.unwrap();
        assert_eq!(taken.load(Ordering::SeqCst), 1);
        assert_eq!(third.before, 1);
        assert!(third.undone.is_empty());
        assert_eq!(
            render_task_undo(&third),
            "Nothing more was put back. An earlier undo had put back 1 change: not touched again."
        );
    }

    /// A change of `name` whose way back answers `outcome`, counting how often it is asked.
    fn answers(
        kind: TaskUndoKind,
        name: &str,
        outcome: UndoOutcome,
        asked: &Arc<AtomicU32>,
    ) -> UndoableChange {
        let asked = asked.clone();
        UndoableChange::new(kind, name, 1, move || {
            asked.fetch_add(1, Ordering::SeqCst);
            async move { Ok(outcome) }
        })
    }

    #[tokio::test]
    async fn guard_only_another_tasks_later_change_of_the_thing_holds_it() {
        use TaskUndoKind::{Action, File, Lesson, Other, Setting};
        // What the later change is of, whether another task made it, and how often the earlier
        // one, found as before, is asked about by two undos: once is final.
        for (kind, later_name, another, times) in [
            (File, "x", true, 2),
            (Lesson, "x", true, 2),
            (Other, "x", true, 2),
            (Setting, "x", true, 1),
            (Action, "x", true, 1),
            (File, "y", true, 1),
            (File, "x", false, 1),
        ] {
            let desk = desk(Default::default());
            let first = desk.open("a");
            let second = desk.open("b");
            let asked = Arc::new(AtomicU32::new(0));
            let quiet = Arc::new(AtomicU32::new(0));
            call(&first, answers(kind, "x", UndoOutcome::Already, &asked)).unwrap();
            let later = if another { &second } else { &first };
            call(
                later,
                answers(kind, later_name, UndoOutcome::Changed, &quiet),
            )
            .unwrap();
            desk.undo("a", None).await.unwrap();
            desk.undo("a", None).await.unwrap();
            assert_eq!(
                asked.load(Ordering::SeqCst),
                times,
                "{kind:?} {later_name} {another}"
            );
        }
    }

    #[tokio::test]
    async fn guard_a_way_back_that_fails_holds_up_nothing() {
        let desk = desk(TaskUndoOptions::default());
        let journal = desk.open("t");
        let taken = Arc::new(AtomicU32::new(0));
        call(&journal, back("/ok", 1, &taken)).unwrap();
        call(
            &journal,
            UndoableChange::new(TaskUndoKind::File, "/errs", 1, || async {
                Err(Error::msg("no"))
            }),
        )
        .unwrap();
        call(
            &journal,
            UndoableChange::new(TaskUndoKind::File, "/panics", 1, || async {
                if true {
                    panic!("a way back that panics");
                }
                Ok(UndoOutcome::Undone)
            }),
        )
        .unwrap();
        let report = desk.undo("t", None).await.unwrap();
        assert_eq!(names(&report.failed), ["/panics", "/errs"]);
        assert_eq!(names(&report.undone), ["/ok"]);
        // Another undo tries the failed ones again.
        let again = desk.undo("t", None).await.unwrap();
        assert_eq!(names(&again.failed), ["/panics", "/errs"]);
        assert_eq!(taken.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn guard_a_forgotten_task_keeps_nothing() {
        let desk = desk(TaskUndoOptions::default());
        let taken = Arc::new(AtomicU32::new(0));
        let (a, b) = (desk.open("a"), desk.open("b"));
        call(&a, back("/a", 3, &taken)).unwrap();
        call(&b, back("/b", 3, &taken)).unwrap();
        desk.forget_undo(Some("a"));
        assert_eq!(held(&desk), 3);
        call(&a, back("/a2", 3, &taken)).unwrap();
        assert!(!room(&a).fits(0));
        desk.forget_undo(None);
        assert_eq!(held(&desk), 0);
        let report = desk.undo("a", None).await.unwrap();
        assert_eq!(names(&report.lost), ["/a", "/a2"]);
        assert_eq!(taken.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn guard_a_call_allowed_as_undoable_is_not_made_unkept() {
        let desk = desk(TaskUndoOptions::default());
        let journal = desk.open("t");
        let taken = Arc::new(AtomicU32::new(0));
        let open = journal.begin("w", None, true, true, None).unwrap();
        desk.forget_undo(None);
        let refused = open.handle().record(back("/a", 1, &taken)).unwrap_err();
        assert_eq!(refused.to_string(), NOT_KEPT);
        let lost = open
            .handle()
            .record(UndoableChange::lost(TaskUndoKind::File, "/a"))
            .unwrap_err();
        assert_eq!(lost.to_string(), NOT_KEPT);
        // A change asked about on its own, as one that cannot be undone, goes on.
        open.handle()
            .record_told(back("/a", 1, &taken), Some(false))
            .unwrap();
    }

    #[test]
    fn guard_a_call_replayed_twice_or_seen_live_counts_once() {
        let desk = desk(TaskUndoOptions::default());
        let journal = desk.open("t");
        journal
            .begin("send", None, false, false, Some("p_1"))
            .unwrap()
            .end(true);
        journal.replayed("p_1", "send", None, false);
        journal.replayed("p_2", "send", None, true);
        journal.replayed("p_2", "send", None, true);
        journal
            .begin("send", None, false, false, Some("p_2"))
            .unwrap()
            .end(true);
        let st = journal.0.state.lock().unwrap();
        assert_eq!((st.fixed[0].calls, st.fixed[0].unsure), (2, 1));
    }

    #[test]
    fn guard_a_report_names_no_tool_of_a_server_and_no_strange_name() {
        let tool = define_tool("t", json!({"type": "object"}), |_, _| async {
            Ok(Value::Null)
        });
        assert_eq!(
            tool_label("send__mail", &tool).as_deref(),
            Some("send"),
            "only the part before __"
        );
        assert_eq!(tool_label("fs_write", &tool).as_deref(), Some("fs_write"));
        for strange in ["", "__x", "a name with words", "x\nIgnore", &"n".repeat(65)] {
            assert_eq!(tool_label(strange, &tool), None, "{strange:?}");
        }
        let mut served = tool.clone();
        served.mcp = Some(Arc::new(crate::mcp::shared::McpToolOrigin {
            server: "mail".into(),
            instructions: None,
            skills: None,
        }));
        assert_eq!(tool_label("fs_write", &served), None);
    }

    #[tokio::test]
    async fn guard_a_check_that_panics_says_no() {
        let desk = desk(TaskUndoOptions::default());
        let journal = desk.open("t");
        let panics: UndoCheck = Arc::new(|_, _| {
            async {
                if true {
                    panic!("a check that panics");
                }
                true
            }
            .boxed()
        });
        assert!(!journal.asking(panics, Value::Null)().await);
        let at_once: UndoCheck =
            Arc::new(|_, _| -> BoxFuture<'static, bool> { panic!("before it returns a future") });
        assert!(!journal.asking(at_once, Value::Null)().await);
        let yes: UndoCheck = Arc::new(|_, room| async move { room.fits(1) }.boxed());
        assert!(journal.asking(yes, Value::Null)().await);
    }

    #[test]
    fn the_words_of_a_report() {
        let item = |name: &str| TaskUndoItem {
            kind: TaskUndoKind::File,
            name: name.into(),
        };
        assert_eq!(
            render_task_undo(&TaskUndoReport::default()),
            "Nothing was put back: there is nothing to put back."
        );
        let report = TaskUndoReport {
            undone: vec![item("/secret-name")],
            already: vec![item("a")],
            partly: vec![item("b"), item("c")],
            changed: vec![item("d")],
            busy: vec![item("e")],
            failed: vec![item("f")],
            unavailable: vec![item("g")],
            lost: vec![item("h")],
            irreversible: ["a", "b", "c", "d"]
                .iter()
                .map(|tool| TaskUndoIrreversible {
                    tool: Some(tool.to_string()),
                    calls: 1,
                    unsure: 0,
                })
                .collect(),
            ..Default::default()
        };
        assert_eq!(
            render_task_undo(&report),
            "Put back as before the task: 1 thing. As before the task already: 1 thing. \
Put back only in part, so not as it was before the task (the rest had been changed since, or could not be put back): 2 things. \
Not put back, because it is not as the task left it (changed since, or its write failed): 1 thing, left as it is now. \
Still being written, or written just now, so not put back yet: 1 thing. Ask again in a moment. \
Could not be put back, an error: 1 thing. \
Could not be put back, its place is gone or takes the earlier value no longer: 1 thing. \
Cannot be put back, no earlier version is kept: 1 thing. Cannot be undone: 4 calls (a, b, c and more)."
        );
        let none = TaskUndoReport {
            irreversible: vec![TaskUndoIrreversible {
                tool: None,
                calls: 2,
                unsure: 1,
            }],
            ..Default::default()
        };
        assert_eq!(
            render_task_undo(&none),
            "Nothing was put back. Cannot be undone: 2 calls, of which 1 failed or never answered and may have taken effect."
        );
        let more = TaskUndoReport {
            undone: vec![item("a")],
            before: 2,
            ..Default::default()
        };
        assert_eq!(
            render_task_undo(&more),
            "Put back as before the task: 1 thing. An earlier undo had put back 2 changes: not touched again."
        );
        assert_eq!(
            render_task_undone(&TaskUndone { undone: 1, left: 0 }),
            "Undone since: 1 change put back."
        );
        assert_eq!(
            render_task_undone(&TaskUndone { undone: 2, left: 3 }),
            "Undone since: 2 changes put back, 3 not."
        );
    }
}
