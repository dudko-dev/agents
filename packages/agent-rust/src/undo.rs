//! Undoing what a task did (the cores' `task-undo-shared.ts`): the journal of a run's changes and
//! the words of the answer. A task is what the host runs with one [`TaskUndoJournal`]
//! (`RunOptions::undo`); this crate has no task board and no dispatcher.
//!
//! A SECURITY BOUNDARY. A task's changes are put back in the reverse order, and only its own:
//!
//!  - a tool says BEFORE a call whether it can be undone ([`with_undo`]), and saves what that
//!    takes before it changes anything ([`ToolUndo::record`]). A call of any other tool that may
//!    change something is counted as one that cannot be undone;
//!  - a change that was not made is not undone, and one that may not have been made is never
//!    acted on ([`UndoRecord::settle`]);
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
use std::any::Any;
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::panic::AssertUnwindSafe;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, PoisonError, Weak};
use std::time::{Duration, SystemTime};
use tokio::sync::watch;
use tokio::time::Instant;
use tokio_util::sync::CancellationToken;

/// What the model reads of a call that comes after an undo of its task.
const UNDONE: &str = "This task was undone: it can change nothing more.";
/// What the model reads when a change allowed as one that can be undone can no longer be kept.
pub(crate) const NOT_KEPT: &str = "Nothing was done: the change was allowed as one that can be undone, and it no longer can be. Call the tool again to have it decided anew.";
/// The journal's name for the failure of a call refused so before it made any change. Only the
/// run's wrapper writes it: a tool's own failure is journaled under its error's name, whatever it
/// says.
pub(crate) const NOT_KEPT_ERROR: &str = "UndoNotKeptError";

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
pub type UndoFn =
    Arc<dyn Fn(CancellationToken) -> BoxFuture<'static, Result<UndoOutcome>> + Send + Sync>;

/// How a recorded change came out. `Unknown`: it may have taken effect - told as that, never
/// undone.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UndoMade {
    Made,
    NotMade,
    Unknown,
}

/// This change taken together with `earlier`, the task's last one of the same thing, where
/// nothing came between the two: one way back, from before the earlier one to after this one.
/// `None`: it does not go on from it.
pub type UndoJoin = Arc<dyn Fn(&UndoableChange) -> Option<UndoableChange> + Send + Sync>;

/// The tools a host's rules refuse: what takes one of them is not put back.
pub type UndoDenies = Arc<dyn Fn(&str) -> bool + Send + Sync>;

/// What is known of the workspace a file is in, for one that two keys may both stand for (a file
/// reached through two objects). A part that cannot be known is left out.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct UndoWorkspace {
    /// The memory store that holds it.
    pub backend: Option<String>,
    /// What is put before a path there.
    pub namespace: Option<String>,
}

impl UndoWorkspace {
    /// Two parts of a workspace are the same wherever one of them is not known.
    fn may_be(&self, other: &UndoWorkspace) -> bool {
        let same = |a: &Option<String>, b: &Option<String>| a.is_none() || b.is_none() || a == b;
        same(&self.backend, &other.backend) && same(&self.namespace, &other.namespace)
    }
}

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
    /// The tool whose work the way back does, where the rules may treat it apart (a file that
    /// was made is deleted again): an undo needs its consent too, and one the rules refuse is
    /// not offered.
    pub inverse: Option<String>,
    /// Which thing this is, where the name does not tell (an action and its input). Never shown.
    pub key: Option<String>,
    /// Set by the file tools. Two things of one kind and name that have it, in workspaces that
    /// may be one, are told as one where something of them is put back and something is not.
    /// Without it a thing is told apart by its `key` alone. Never shown.
    pub workspace: Option<UndoWorkspace>,
    /// `None`: there is no way back, and the change is counted as one that cannot be undone.
    pub undo: Option<UndoFn>,
    /// Consecutive changes of one thing kept as one version.
    pub join: Option<UndoJoin>,
    /// What a later change's `join` reads of this one ([`UndoableChange::data`]).
    data: Option<Arc<dyn Any + Send + Sync>>,
}

impl std::fmt::Debug for UndoableChange {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("UndoableChange")
            .field("item", &self.item)
            .field("size", &self.size)
            .field("under", &self.under)
            .field("inverse", &self.inverse)
            .field("undo", &self.undo.is_some())
            .field("join", &self.join.is_some())
            .finish()
    }
}

impl UndoableChange {
    /// A change with its way back. The token it is given is cancelled when the undo stops
    /// waiting for it ([`TaskUndoOptions::wait_ms`]): one still waiting for something of its
    /// own then does nothing and returns [`Error::aborted`](crate::Error::aborted), which is no
    /// failure; one at work goes on - the next undo asks after it and starts no second one.
    pub fn new<F, Fut>(kind: TaskUndoKind, name: impl Into<String>, size: usize, undo: F) -> Self
    where
        F: Fn(CancellationToken) -> Fut + Send + Sync + 'static,
        Fut: Future<Output = Result<UndoOutcome>> + Send + 'static,
    {
        UndoableChange {
            undo: Some(Arc::new(move |gave_up| undo(gave_up).boxed())),
            size,
            ..Self::lost(kind, name)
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
            inverse: None,
            key: None,
            workspace: None,
            undo: None,
            join: None,
            data: None,
        }
    }

    /// With the tool whose work the way back does ([`UndoableChange::inverse`]).
    pub fn with_inverse(mut self, tool: impl Into<String>) -> Self {
        self.inverse = Some(tool.into());
        self
    }

    /// With what tells it apart from another thing of the same name.
    pub fn with_key(mut self, key: impl Into<String>) -> Self {
        self.key = Some(key.into());
        self
    }

    /// With what is known of the workspace it is in ([`UndoableChange::workspace`]).
    pub fn with_workspace(mut self, workspace: UndoWorkspace) -> Self {
        self.workspace = Some(workspace);
        self
    }

    /// With a way to be kept as one with the task's earlier change of the thing: `data` is what
    /// a later change's `join` reads of this one.
    pub fn joining<T, F>(mut self, data: T, join: F) -> Self
    where
        T: Any + Send + Sync,
        F: Fn(&UndoableChange) -> Option<UndoableChange> + Send + Sync + 'static,
    {
        self.data = Some(Arc::new(data));
        self.join = Some(Arc::new(join));
        self
    }

    /// What [`UndoableChange::joining`] was given.
    pub fn data<T: Any>(&self) -> Option<&T> {
        self.data.as_deref()?.downcast_ref()
    }

    fn thing(&self) -> Thing {
        Thing {
            item: self.item.clone(),
            workspace: self.workspace.clone(),
            id: (
                self.item.kind,
                self.key.clone().unwrap_or_else(|| self.item.name.clone()),
            ),
        }
    }
}

/// Whether saved versions of a size fit the task's journal now.
#[derive(Clone)]
pub struct UndoRoom {
    journal: Arc<Journal>,
    /// The tools the run's rules refuse.
    denies: Option<UndoDenies>,
    /// The names the file tools of the call are mounted under.
    pub(crate) files: Option<FileToolNames>,
}

impl UndoRoom {
    fn of(journal: Arc<Journal>) -> Self {
        UndoRoom {
            journal,
            denies: None,
            files: None,
        }
    }

    /// Whether saved versions of this many characters fit now, as the way back of the thing
    /// `record` will be told of by this kind and name: one with a version that was let go takes
    /// no more. For a thing with a key, or a way back the rules may refuse, ask
    /// [`UndoRoom::fits_of`].
    pub fn fits(&self, size: usize, kind: TaskUndoKind, name: &str) -> bool {
        self.fits_of(size, &UndoableChange::lost(kind, name))
    }

    /// Whether they fit as the way back of `change`. A thing with a version that was let go
    /// takes no more, a change that goes on from the last one is judged by what the two hold
    /// together, and one whose `inverse` the run's rules refuse cannot be undone.
    pub fn fits_of(&self, size: usize, change: &UndoableChange) -> bool {
        let Some(place) = self.journal.place(size, Some(change)) else {
            return false;
        };
        !self
            .denies
            .as_ref()
            .is_some_and(|denies| place.needs.iter().any(|tool| refuses(denies, tool)))
    }
}

/// Whether the rules refuse the tool. One of the host's that panics refuses it, and the panic
/// goes no further: it is asked under a journal's lock.
fn refuses(denies: &UndoDenies, tool: &str) -> bool {
    std::panic::catch_unwind(AssertUnwindSafe(|| denies(tool))).unwrap_or(true)
}

/// The names the run's rules know the file tools by: what putting a change back takes.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct FileToolNames {
    pub(crate) write: Option<String>,
    pub(crate) delete: Option<String>,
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
    /// Whether saved versions of this many characters fit now ([`UndoRoom::fits`]).
    pub fn fits(&self, size: usize, kind: TaskUndoKind, name: &str) -> bool {
        UndoRoom::of(self.call.journal.clone()).fits(size, kind, name)
    }

    /// The same for the way back of `change` ([`UndoRoom::fits_of`]).
    pub fn fits_of(&self, size: usize, change: &UndoableChange) -> bool {
        UndoRoom::of(self.call.journal.clone()).fits_of(size, change)
    }

    /// Tell of one change, BEFORE it is made. Without a way back, or when it does not fit, it is
    /// counted as one that cannot be undone. Fails - and then nothing must be done - once the
    /// task was undone, and when a person allowed the call having been told that it can be undone
    /// and it no longer can. Say what came of the change ([`UndoRecord::settle`]).
    pub fn record(&self, change: UndoableChange) -> Result<UndoRecord> {
        self.record_told(change, None)
    }

    /// [`ToolUndo::record`] for a change that was asked about on its own (`told`: as one that
    /// can be undone).
    pub(crate) fn record_told(
        &self,
        change: UndoableChange,
        told: Option<bool>,
    ) -> Result<UndoRecord> {
        let n = self.call.record(
            change,
            self.under.as_deref(),
            told.unwrap_or(self.call.told),
        )?;
        Ok(UndoRecord {
            call: self.call.clone(),
            n,
        })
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

/// What a tool says of a change it has recorded, once it knows.
pub struct UndoRecord {
    call: Arc<CallUndo>,
    n: u64,
}

impl std::fmt::Debug for UndoRecord {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("UndoRecord").finish_non_exhaustive()
    }
}

impl UndoRecord {
    /// The first word counts. Without one: made when the call ends well, not known when it
    /// fails.
    pub fn settle(&self, how: UndoMade) {
        let mut call = self.call.state.lock().unwrap();
        self.call.settle(&mut call, self.n, how);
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
    /// How long an undo waits for what is still going - a run or a call of the task, another
    /// write of a thing, its own way back - before it says so (ms, default 10 000). The runs and
    /// calls are waited for together, and then each way back for that long at most.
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
    /// What it would put back only in part: something of it stays, as the rules refuse what it
    /// takes or its earlier version is not kept. Also what was changed two ways that may be one
    /// file (two store objects): where they are one, only one of them can go back, and where
    /// they are two, both do. In none of the other lists: offer the undo when `items` or this is
    /// not empty.
    pub partly: Vec<TaskUndoItem>,
    /// The names of the tools that made those changes: for the consent rules, never for a model.
    pub tools: Vec<String>,
    /// What cannot be undone, by tool.
    pub irreversible: Vec<TaskUndoIrreversible>,
    /// Changes whose saved version was not kept (too large, too many) or is no longer (too old).
    pub lost: Vec<TaskUndoItem>,
    /// Things the rules do not let it put back.
    pub denied: Vec<TaskUndoItem>,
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
    /// The rules do not allow what it takes: not touched.
    pub denied: Vec<TaskUndoItem>,
    /// A call that changes it has not ended yet: not touched; another undo tries again.
    pub busy: Vec<TaskUndoItem>,
    /// Something of a `partly` thing was still being written: another undo in a moment may do
    /// more.
    #[serde(rename = "askAgain", skip_serializing_if = "std::ops::Not::not")]
    pub ask_again: bool,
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
    /// Take `holds` characters in the place of `freed` of them.
    fn reserve(&self, freed: usize, holds: usize) -> bool {
        self.chars
            .fetch_update(Ordering::SeqCst, Ordering::SeqCst, |used| {
                used.saturating_sub(freed)
                    .checked_add(holds)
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
            .filter_map(|j| {
                let st = j.state.lock().unwrap();
                st.changes.iter().map(|c| c.at.mono).min()
            })
            .min()
            .and_then(|at| at.checked_add(self.budget.limits.max_age))
    }

    /// Versions are let go of when they expire, not only when the desk is next used. The sleep is
    /// on the monotonic clock: where a computer slept it wakes late, and what expired meanwhile
    /// is let go of on the desk's next use, which judges by both clocks before anything else.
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

/// A journal or a run still held lets go of its versions with the desk: nothing could undo from
/// them any more, and nothing would expire them.
impl Drop for Desk {
    fn drop(&mut self) {
        let journals = self
            .journals
            .get_mut()
            .unwrap_or_else(PoisonError::into_inner);
        for journal in journals.values() {
            journal.forget();
        }
    }
}

/// A thing with its identity: its name, or the key that tells two things of one name apart.
#[derive(Debug, Clone)]
struct Thing {
    item: TaskUndoItem,
    id: ThingId,
    workspace: Option<UndoWorkspace>,
}

type ThingId = (TaskUndoKind, String);

impl Thing {
    /// Whether the two are told of as one where something of them is put back and something is
    /// not: one identity, or one kind and name in workspaces that may be one. Nothing may be said
    /// to be as before the task where part of it was left; two that cannot be one are each told
    /// of.
    fn told_as_one(&self, other: &Thing) -> bool {
        self.id == other.id
            || self.item == other.item
                && matches!(
                    (&self.workspace, &other.workspace),
                    (Some(a), Some(b)) if a.may_be(b)
                )
    }

    fn among(&self, things: &[Thing]) -> bool {
        things.iter().any(|thing| thing.told_as_one(self))
    }
}

/// Each once, by what is told as one with one already taken.
fn once_told<'a>(things: impl Iterator<Item = &'a Thing>) -> Vec<Thing> {
    let mut taken: Vec<Thing> = vec![];
    for thing in things {
        if !thing.among(&taken) {
            taken.push(thing.clone());
        }
    }
    taken
}

fn items_of(things: &[Thing]) -> Vec<TaskUndoItem> {
    things.iter().map(|t| t.item.clone()).collect()
}

struct Change {
    thing: Thing,
    /// The tools whose consent an undo of it needs.
    tools: Vec<String>,
    /// The call that made it.
    call: Option<u64>,
    size: usize,
    at: Recorded,
    /// What was recorded, with its way back, for a later change of the thing to go on from.
    source: UndoableChange,
    undo: UndoFn,
    /// The way back that was started and has not been heard of.
    running: Option<Running>,
    /// Its number among the changes of the task, from 1.
    n: u64,
    /// The same among the changes of all tasks of the desk.
    order: u64,
}

/// What a way back that was started came to.
#[derive(Clone, Copy)]
enum Came {
    Back(UndoOutcome),
    /// It left, with nothing made, because the undo stopped waiting: the next one starts it anew.
    Left,
    Failed,
}

/// A way back at work, on a task of its own: it goes on when no undo waits for it any longer,
/// and none is started twice.
#[derive(Clone)]
struct Running {
    /// `None` while it goes on.
    came: watch::Receiver<Option<Came>>,
    /// Cancelled once an undo stops waiting for it.
    gave_up: CancellationToken,
}

impl Running {
    fn start(undo: UndoFn) -> Running {
        let (told, came) = watch::channel(None);
        let gave_up = CancellationToken::new();
        let stop = gave_up.clone();
        tokio::spawn(async move {
            let back = AssertUnwindSafe(async { undo(stop.clone()).await })
                .catch_unwind()
                .await;
            told.send_replace(Some(match back {
                Ok(Ok(how)) => Came::Back(how),
                Ok(Err(error)) if stop.is_cancelled() && error.is_abort() => Came::Left,
                _ => Came::Failed,
            }));
        });
        Running { came, gave_up }
    }

    /// Over with nothing put back or judged: not one to ask after. Nor is one that went with
    /// the runtime it ran on, so that no word of it is to come.
    fn over(&self) -> bool {
        // Asked first: once nobody is left to tell, what is there is all there will be.
        let gone = self.came.has_changed().is_err();
        match *self.came.borrow() {
            Some(Came::Back(_)) => false,
            Some(Came::Failed | Came::Left) => true,
            None => gone,
        }
    }
}

/// When a version was recorded, on both clocks: the monotonic one may not count the time a host
/// was suspended, and the wall clock can be set back.
#[derive(Clone, Copy)]
struct Recorded {
    mono: Instant,
    wall: SystemTime,
}

impl Recorded {
    fn now() -> Self {
        Recorded {
            mono: Instant::now(),
            wall: SystemTime::now(),
        }
    }

    /// By either clock.
    fn held_for(&self, age: Duration) -> bool {
        self.mono.elapsed() >= age || self.wall.elapsed().is_ok_and(|held| held >= age)
    }
}

/// A change whose outcome has not been said.
enum Unsettled {
    /// A kept one, with the earlier one it took the place of: that one holds again where this
    /// one was not made.
    Kept(Option<Box<Change>>),
    /// One with no version kept: its thing is lost once it is known to be made.
    Awaiting { thing: Thing, call: Option<u64> },
}

/// A call that waits for its result from outside the run: what of it is not settled yet.
struct Parked {
    tool: String,
    label: Option<String>,
    counted: bool,
    doubted: bool,
    /// The numbers of the changes it recorded, and the things they are of.
    mine: Vec<u64>,
    things: Vec<ThingId>,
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
    /// By the change's number.
    unsettled: HashMap<u64, Unsettled>,
    lost: Vec<Thing>,
    /// Every thing with a version that is not kept, past the ones named too.
    gone: HashSet<ThingId>,
    fixed: Vec<Fixed>,
    /// The calls that change something and have not ended.
    open: HashSet<u64>,
    next_call: u64,
    /// The runs going under this journal, by a number of their own.
    runs: HashMap<u64, CancellationToken>,
    next_run: u64,
    /// The calls (their places in the run's call journal) this journal saw made.
    seen: HashSet<String>,
    /// Those of them that wait for their result.
    parked: HashMap<String, Parked>,
    chars: usize,
    /// Changes recorded in all.
    recorded: u64,
    /// Of these: not made, not known to be, or taken together with a later one.
    voided: u64,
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
    /// `call` goes on from the one that waited: its changes are this call's now.
    fn resume(&mut self, call: &mut CallState, parked: Parked) {
        call.doubted = parked.doubted;
        for c in &mut self.changes {
            if parked.mine.contains(&c.n) {
                c.call = call.open;
            }
        }
        for (n, u) in &mut self.unsettled {
            if parked.mine.contains(n)
                && let Unsettled::Awaiting { call: of, .. } = u
            {
                *of = call.open;
            }
        }
        call.mine = parked.mine;
    }

    /// Whether a change of the thing with no version kept may still have been made.
    fn waiting(&self, id: &ThingId) -> bool {
        self.unsettled
            .values()
            .any(|u| matches!(u, Unsettled::Awaiting { thing, .. } if thing.id == *id))
    }

    /// The things of a change with no version kept that nothing will say the outcome of: its
    /// call is over, or waited for an answer that no run can bring any more.
    fn unsettleable(&self) -> Vec<Thing> {
        let mut things: Vec<(u64, &Thing)> = self
            .unsettled
            .iter()
            .filter_map(|(n, u)| match u {
                Unsettled::Awaiting { thing, call }
                    if !call.is_some_and(|id| self.open.contains(&id))
                        && !self.parked.values().any(|p| p.mine.contains(n)) =>
                {
                    Some((*n, thing))
                }
                _ => None,
            })
            .collect();
        things.sort_by_key(|(n, _)| *n);
        things.into_iter().map(|(_, thing)| thing.clone()).collect()
    }

    /// Every thing of which a version is not kept: its older ones are no way back.
    fn without_version(&self) -> Vec<Thing> {
        self.lost
            .iter()
            .cloned()
            .chain(self.unsettleable())
            .collect()
    }

    /// The changes the rules do not let it put back, by number: one that takes a refused tool,
    /// and every earlier one of its thing, which is reached only through it. Later ones go back.
    fn refused(&self, denies: Option<&UndoDenies>) -> HashSet<u64> {
        let Some(denies) = denies else {
            return HashSet::new();
        };
        let mut blocked: HashSet<&ThingId> = HashSet::new();
        let mut refused = HashSet::new();
        for c in self.changes.iter().rev() {
            if blocked.contains(&c.thing.id) || c.tools.iter().any(|tool| refuses(denies, tool)) {
                blocked.insert(&c.thing.id);
                refused.insert(c.n);
            }
        }
        refused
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

/// How a change of a size would be kept.
struct Place {
    /// The change taken together with the task's last one of the thing, and that one's number.
    joined: Option<(UndoableChange, u64)>,
    size: usize,
    /// The tools an undo of it would need besides the call's own.
    needs: Vec<String>,
}

impl Journal {
    /// `None`: it does not fit. Takes the journal's lock, and calls the change's `join`
    /// without it.
    fn place(&self, size: usize, of: Option<&UndoableChange>) -> Option<Place> {
        // What is too old is let go first: the watch waits on the monotonic clock, which is
        // late where a computer slept.
        self.sweep_all();
        let thing = of.map(UndoableChange::thing);
        let last = match (of, &thing) {
            (Some(of), Some(thing)) => {
                let st = self.state.lock().unwrap();
                st.changes
                    .iter()
                    .rev()
                    .find(|c| c.thing.id == thing.id)
                    .filter(|c| of.join.is_some() && !st.unsettled.contains_key(&c.n))
                    .map(|c| (c.n, c.source.clone()))
            }
            _ => None,
        };
        let joined = last.and_then(|(n, source)| {
            let join = of?.join.as_ref()?;
            join(&source).map(|joined| (joined, n))
        });
        let st = self.state.lock().unwrap();
        self.place_in(&st, size, of, thing.as_ref(), joined)
    }

    fn place_in(
        &self,
        st: &State,
        size: usize,
        of: Option<&UndoableChange>,
        thing: Option<&Thing>,
        joined: Option<(UndoableChange, u64)>,
    ) -> Option<Place> {
        if st.closed || st.forgotten {
            return None;
        }
        // With a version of the thing that is not kept, no later one is a way back.
        if thing.is_some_and(|t| st.gone.contains(&t.id) || st.waiting(&t.id)) {
            return None;
        }
        // Only while the change joined with is still the thing's last one.
        let joined = joined.filter(|(_, n)| {
            let last = st
                .changes
                .iter()
                .rev()
                .find(|c| thing.is_some_and(|t| c.thing.id == t.id));
            last.is_some_and(|c| c.n == *n)
        });
        let replaced = joined
            .as_ref()
            .and_then(|(_, n)| st.changes.iter().find(|c| c.n == *n));
        let holds = joined.as_ref().map_or(size, |(j, _)| j.size);
        let freed = replaced.map_or(0, |c| c.size);
        let limits = &self.budget.limits;
        let count = st.changes.len() - usize::from(replaced.is_some());
        let fits = count < limits.max_changes
            && (st.chars - freed).saturating_add(holds) <= limits.max_task_chars
            && (self
                .budget
                .chars
                .load(Ordering::SeqCst)
                .saturating_sub(freed))
            .saturating_add(holds)
                <= limits.max_chars;
        if !fits {
            return None;
        }
        let inverse = joined
            .as_ref()
            .map(|(j, _)| j.inverse.clone())
            .unwrap_or_else(|| of.and_then(|of| of.inverse.clone()));
        let needs = inverse
            .into_iter()
            .chain(replaced.into_iter().flat_map(|c| c.tools.clone()))
            .collect();
        Some(Place {
            joined,
            size: holds,
            needs,
        })
    }

    /// Let go of the saved version at `at`.
    fn release(&self, st: &mut State, at: usize) -> Change {
        let change = st.changes.remove(at);
        st.chars -= change.size;
        self.budget.chars.fetch_sub(change.size, Ordering::SeqCst);
        // The earlier version it took the place of can hold no more.
        if let Some(Unsettled::Kept(earlier)) = st.unsettled.get_mut(&change.n) {
            *earlier = None;
        }
        change
    }

    /// Keep `change` at `at`.
    fn hold(&self, st: &mut State, at: usize, change: Change) {
        st.chars += change.size;
        st.changes.insert(at, change);
    }

    /// A version of the thing is not kept: its other versions are no way back any more.
    fn lose(&self, st: &mut State, thing: Thing) {
        let first = st.gone.insert(thing.id.clone());
        while let Some(at) = st.changes.iter().position(|c| c.thing.id == thing.id) {
            self.release(st, at);
        }
        if !first {
            return;
        }
        if st.lost.len() < LOST_NAMED {
            st.lost.push(thing);
        } else {
            let name = String::from("others");
            st.lost[LOST_NAMED - 1] = Thing {
                workspace: None,
                id: (TaskUndoKind::Other, name.clone()),
                item: TaskUndoItem {
                    kind: TaskUndoKind::Other,
                    name,
                },
            };
        }
    }

    /// Let go of a version for good and name it, unless it is just being put back.
    fn give_up(&self, st: &mut State, at: usize) {
        let change = self.release(st, at);
        if st.putting != Some(change.n) {
            self.lose(st, change.thing);
        }
    }

    fn sweep(&self) {
        let max_age = self.budget.limits.max_age;
        let mut st = self.state.lock().unwrap();
        while let Some(at) = st.changes.iter().position(|c| c.at.held_for(max_age)) {
            self.give_up(&mut st, at);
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
        // Also called as the desk is dropped: a lock a panic left behind is no reason for another.
        let mut st = self.state.lock().unwrap_or_else(PoisonError::into_inner);
        st.forgotten = true;
        while !st.changes.is_empty() {
            self.give_up(&mut st, 0);
        }
    }

    /// Whether a later change of another task still holds this thing, or one that may be it:
    /// what looks as before now may be that change's doing, and undoing it brings this one back.
    /// Of every kind: nothing but the desk need know of the other task.
    fn changed_later(&self, order: u64, thing: &Thing) -> bool {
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
                    .any(|c| c.order > order && c.thing.told_as_one(thing))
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

    async fn undo_all(&self, up_to: u64, denies: Option<UndoDenies>) -> TaskUndoReport {
        let before = self.state.lock().unwrap().undone;
        self.settled().await;
        // What a call still going may yet write, or wrote after the plan was read, is not put
        // back, nor are its earlier versions.
        let (mut busy, refused, order) = {
            let mut st = self.state.lock().unwrap();
            let going = |call: &Option<u64>| call.is_some_and(|id| st.open.contains(&id));
            // A call that waits for its result may yet change, from outside, what it recorded.
            let waits = |n: &u64| st.parked.values().any(|p| p.mine.contains(n));
            let waited = |id: &ThingId| st.parked.values().any(|p| p.things.contains(id));
            let awaited = st.unsettled.iter().filter_map(|(n, u)| match u {
                Unsettled::Awaiting { thing, call } if going(call) || waits(n) => Some(thing),
                _ => None,
            });
            let busy: Vec<Thing> = st
                .changes
                .iter()
                .filter(|c| going(&c.call) || c.n > up_to || waited(&c.thing.id))
                .map(|c| &c.thing)
                .chain(awaited)
                .cloned()
                .collect();
            let order: Vec<u64> = st.changes.iter().rev().map(|c| c.n).collect();
            // No run goes on under an undone task, so no answer reaches a call that waits: this
            // undo leaves what it recorded, and the next one puts it back.
            st.parked.clear();
            (busy, st.refused(denies.as_ref()), order)
        };
        let mut undone = vec![];
        let mut already = vec![];
        let mut changed = vec![];
        let mut unavailable = vec![];
        let mut failed = vec![];
        let mut denied = vec![];
        for n in order {
            let (thing, made, mut running) = {
                let mut st = self.state.lock().unwrap();
                // Let go of meanwhile (expired, forgotten), with every other version of its
                // thing: left as it is.
                let Some(at) = st.changes.iter().position(|c| c.n == n) else {
                    continue;
                };
                let c = &st.changes[at];
                // Nor what has a change with no version that may still have been made.
                if busy.iter().any(|thing| thing.id == c.thing.id) || st.waiting(&c.thing.id) {
                    continue;
                }
                if refused.contains(&c.n) {
                    denied.push(c.thing.clone());
                    continue;
                }
                let (thing, made) = (c.thing.clone(), c.order);
                // One that an earlier undo stopped waiting for is asked after, not started
                // again - unless it has failed or left since.
                let running = match &c.running {
                    Some(running) if !running.over() => running.clone(),
                    _ => Running::start(c.undo.clone()),
                };
                st.changes[at].running = Some(running.clone());
                st.putting = Some(n);
                (thing, made, running)
            };
            let wait = self.budget.limits.wait;
            let came = tokio::time::timeout(wait, running.came.wait_for(Option::is_some))
                .await
                // Nobody left to say: the runtime it ran on went, and the next undo starts it anew.
                .map(|came| came.ok().and_then(|came| *came).unwrap_or(Came::Left));
            let how = match came {
                Ok(Came::Back(how)) => Some(how),
                Ok(Came::Failed) => None,
                // Still going, or it left because an earlier undo stopped waiting: not put back
                // yet, and so neither are the earlier versions of the thing.
                Ok(Came::Left) | Err(_) => {
                    running.gave_up.cancel();
                    self.state.lock().unwrap().putting = None;
                    busy.push(thing);
                    continue;
                }
            };
            // What looks as before only because of a later task is not final: the version
            // stays, and a later undo judges it again.
            let held = how == Some(UndoOutcome::Already) && self.changed_later(made, &thing);
            let mut st = self.state.lock().unwrap();
            st.putting = None;
            if let Some(c) = st.changes.iter_mut().find(|c| c.n == n) {
                c.running = None;
            }
            // Not final either while a newer step of what may be the same thing is still to go,
            // which may change it: this one keeps its version and says nothing, the other does.
            let to_go = [&busy, &failed, &denied]
                .iter()
                .any(|list| thing.among(list));
            if how == Some(UndoOutcome::Already) && !held && to_go {
                continue;
            }
            let (list, back) = match how {
                Some(UndoOutcome::Undone) => (&mut undone, Some(true)),
                Some(UndoOutcome::Already) if !held => (&mut already, Some(false)),
                Some(UndoOutcome::Already | UndoOutcome::Changed) => (&mut changed, None),
                Some(UndoOutcome::Unavailable) => (&mut unavailable, None),
                None => (&mut failed, None),
            };
            list.push(thing);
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
        // was put back and another was not, else by the worst that came of it. What the rules
        // keep back comes after what went wrong: it hides no change and no failure.
        let st = self.state.lock().unwrap();
        let without = st.without_version();
        let worse: Vec<Thing> = [&busy, &failed, &changed, &unavailable, &denied, &without]
            .into_iter()
            .flatten()
            .cloned()
            .collect();
        let partly = once_told(undone.iter().filter(|t| t.among(&worse)));
        let ask_again = partly.iter().any(|t| t.among(&busy));
        let mut told: Vec<Thing> = vec![];
        let mut pick = |things: &[Thing], one: fn(&Thing, &Thing) -> bool| {
            let mut out = vec![];
            for thing in things {
                if !thing.among(&partly) && !told.iter().any(|t| one(t, thing)) {
                    out.push(thing.item.clone());
                    told.push(thing.clone());
                }
            }
            out
        };
        // What stays is told once for all that may be one file, however many ways it was
        // changed. What went back is told for each.
        let stays: fn(&Thing, &Thing) -> bool = Thing::told_as_one;
        let went: fn(&Thing, &Thing) -> bool = |a, b| a.id == b.id;
        // Not "as before" where something else of the same file was left.
        already.retain(|t| !t.among(&worse));
        let busy = pick(&busy, stays);
        let failed = pick(&failed, stays);
        let changed = pick(&changed, stays);
        let unavailable = pick(&unavailable, stays);
        let denied = pick(&denied, stays);
        let lost = pick(&without, stays);
        TaskUndoReport {
            undone: pick(&undone, went),
            already: pick(&already, went),
            partly: items_of(&partly),
            changed,
            unavailable,
            failed,
            denied,
            busy,
            ask_again,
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
    label: Option<String>,
    /// The person allowed the call having been told that it can be undone.
    told: bool,
    /// It is counted as one that cannot be undone (its tool is not marked).
    counted: bool,
    state: Mutex<CallState>,
}

#[derive(Default)]
struct CallState {
    open: Option<u64>,
    over: bool,
    /// A change of it may have taken effect: the call is told of as that.
    doubted: bool,
    /// The numbers of the changes it recorded.
    mine: Vec<u64>,
    /// A change was refused as one that could no longer be kept.
    refused: bool,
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

    /// The change's number among the task's.
    fn record(&self, change: UndoableChange, under: Option<&str>, told: bool) -> Result<u64> {
        let journal = &self.journal;
        journal.sweep_all();
        // The join is the tool's code: called before a lock is taken.
        let place = match (&change.undo, change.size) {
            (Some(_), size) => journal.place(size, Some(&change)),
            (None, _) => None,
        };
        let thing = change.thing();
        let mut call = self.state.lock().unwrap();
        let mut st = journal.state.lock().unwrap();
        if st.closed {
            return Err(Error::msg(UNDONE));
        }
        // Judged again under the lock that keeps it.
        let place = place.and_then(|p| {
            journal.place_in(&st, change.size, Some(&change), Some(&thing), p.joined)
        });
        if let Some(place) = place {
            let (source, replaced) = match place.joined {
                Some((joined, n)) => (joined, st.changes.iter().position(|c| c.n == n)),
                None => (change.clone(), None),
            };
            // Only a new change is asked to join. What is kept holds no way to, and with it no
            // version between the first and the last.
            let mut source = source;
            source.join = None;
            let freed = replaced.map_or(0, |at| st.changes[at].size);
            if let Some(undo) = source.undo.clone()
                && journal.budget.reserve(freed, place.size)
            {
                let open = Self::going(&mut call, &mut st);
                st.recorded += 1;
                let n = st.recorded;
                let replaced = replaced.map(|at| {
                    let earlier = st.changes.remove(at);
                    st.chars -= earlier.size;
                    st.voided += 1;
                    earlier
                });
                let mut tools = vec![self.tool.clone()];
                let also = under
                    .map(str::to_string)
                    .or_else(|| change.under.clone())
                    .into_iter()
                    .chain(source.inverse.clone())
                    .chain(replaced.iter().flat_map(|c| c.tools.clone()));
                for tool in also {
                    if !tools.contains(&tool) {
                        tools.push(tool);
                    }
                }
                let entry = Change {
                    thing,
                    tools,
                    call: open,
                    size: place.size,
                    // The age of the oldest version it holds.
                    at: replaced.as_ref().map_or_else(Recorded::now, |c| c.at),
                    source,
                    undo,
                    running: None,
                    n,
                    order: journal.budget.order.fetch_add(1, Ordering::SeqCst),
                };
                let end = st.changes.len();
                journal.hold(&mut st, end, entry);
                st.unsettled
                    .insert(n, Unsettled::Kept(replaced.map(Box::new)));
                call.mine.push(n);
                drop(st);
                drop(call);
                if let Some(desk) = journal.desk.upgrade() {
                    desk.watch_expiry();
                }
                return Ok(n);
            }
        }
        if told {
            call.refused = true;
            return Err(Error::msg(NOT_KEPT));
        }
        let open = Self::going(&mut call, &mut st);
        st.recorded += 1;
        let n = st.recorded;
        st.unsettled
            .insert(n, Unsettled::Awaiting { thing, call: open });
        call.mine.push(n);
        Ok(n)
    }

    /// What came of the change `n`: the first word counts.
    fn settle(&self, call: &mut CallState, n: u64, how: UndoMade) {
        let journal = &self.journal;
        let mut st = journal.state.lock().unwrap();
        match st.unsettled.remove(&n) {
            None => return,
            Some(Unsettled::Awaiting { thing, .. }) => {
                if how == UndoMade::Made {
                    journal.lose(&mut st, thing);
                }
            }
            Some(Unsettled::Kept(earlier)) => {
                if how != UndoMade::Made
                    && let Some(at) = st.changes.iter().position(|c| c.n == n)
                {
                    journal.release(&mut st, at);
                    // It was not made after all: the earlier way back holds as it did.
                    if let Some(earlier) = earlier {
                        journal
                            .budget
                            .chars
                            .fetch_add(earlier.size, Ordering::SeqCst);
                        journal.hold(&mut st, at, *earlier);
                        st.voided -= 1;
                    }
                }
            }
        }
        if how == UndoMade::Made {
            return;
        }
        st.voided += 1;
        if how == UndoMade::Unknown && !call.doubted {
            call.doubted = true;
            if !self.counted {
                let f = st.fixed_mut(&self.tool, self.label.as_deref());
                f.calls += 1;
                f.unsure += 1;
            }
        }
    }

    /// The call is not over: its result comes later, from outside the run. What it changed
    /// waits for that, and no undo waits for the call.
    fn park(&self, key: &str) {
        let mut call = self.state.lock().unwrap();
        if call.over {
            return;
        }
        call.over = true;
        let mine = std::mem::take(&mut call.mine);
        let mut st = self.journal.state.lock().unwrap();
        if let Some(open) = call.open {
            st.open.remove(&open);
        }
        let things = st
            .changes
            .iter()
            .filter(|c| mine.contains(&c.n))
            .map(|c| c.thing.id.clone())
            .collect();
        st.parked.insert(
            key.to_string(),
            Parked {
                tool: self.tool.clone(),
                label: self.label.clone(),
                counted: self.counted,
                doubted: call.doubted,
                mine,
                things,
            },
        );
        drop(st);
        self.journal.bump();
    }

    /// The call is over: `done`, or it failed or never answered and may have taken effect.
    fn end(&self, done: bool) {
        let mut call = self.state.lock().unwrap();
        if call.over {
            return;
        }
        let how = if done {
            UndoMade::Made
        } else {
            UndoMade::Unknown
        };
        for n in std::mem::take(&mut call.mine) {
            self.settle(&mut call, n, how);
        }
        call.over = true;
        let mut st = self.journal.state.lock().unwrap();
        if let Some(open) = call.open {
            st.open.remove(&open);
        }
        if self.counted
            && done
            && !call.doubted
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

    /// A change was refused as one that could no longer be kept, and none was recorded before
    /// it: the call made nothing.
    pub(crate) fn refused_unmade(&self) -> bool {
        let call = self.0.state.lock().unwrap();
        call.refused && call.mine.is_empty()
    }

    pub(crate) fn end(self, done: bool) {
        self.0.end(done);
    }

    /// `key`: the call's place in the run's call journal, where its result will be answered.
    pub(crate) fn park(self, key: &str) {
        self.0.park(key);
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
    /// `denies`: the tools the run's rules refuse; `files`: what the file tools of the call are
    /// mounted under.
    pub(crate) fn asking(
        &self,
        check: UndoCheck,
        input: Value,
        denies: Option<UndoDenies>,
        files: Option<FileToolNames>,
    ) -> CanUndo {
        let room = UndoRoom {
            journal: self.0.clone(),
            denies,
            files,
        };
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
        // Made again by a resume, it is waited for no longer.
        let parked = key.and_then(|k| st.parked.remove(k));
        // Run again by a resume of the run: it is one call.
        let again = key.is_some_and(|k| !st.seen.insert(k.to_string()));
        let counted = !declared && !again;
        if counted {
            // Until its end is told, a call may or may not have taken effect.
            let f = st.fixed_mut(tool, label);
            f.calls += 1;
            f.unsure += 1;
        }
        let mut call = CallState::default();
        let mut counted = counted;
        if declared {
            CallUndo::going(&mut call, &mut st);
        }
        // The one that waited goes on: what it was counted as and recorded is this call's.
        if let Some(parked) = parked {
            counted = parked.counted;
            st.resume(&mut call, parked);
        }
        drop(st);
        Ok(OpenUndo(Arc::new(CallUndo {
            journal: self.0.clone(),
            tool: tool.to_string(),
            label: label.map(str::to_string),
            told,
            counted,
            state: Mutex::new(call),
        })))
    }

    /// A call answered from the run's call journal on a resume - `done`: well or not; `None`:
    /// it waits for its result still. One that waited and is answered is settled. One this
    /// journal never saw made (an earlier process made it) cannot be undone from here.
    pub(crate) fn replayed(&self, key: &str, tool: &str, label: Option<&str>, done: Option<bool>) {
        let mut st = self.0.state.lock().unwrap();
        if let Some(done) = done
            && let Some(parked) = st.parked.remove(key)
        {
            let mut call = CallState::default();
            let counted = parked.counted;
            let (tool, label) = (parked.tool.clone(), parked.label.clone());
            st.resume(&mut call, parked);
            drop(st);
            CallUndo {
                journal: self.0.clone(),
                tool,
                label,
                told: false,
                counted,
                state: Mutex::new(call),
            }
            .end(done);
            return;
        }
        if st.seen.insert(key.to_string()) {
            let f = st.fixed_mut(tool, label);
            f.calls += 1;
            f.unsure += u64::from(done != Some(true));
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
    /// The journal of a task: a new one for an id the desk does not hold, else the one it holds,
    /// with what that kept - and undone or forgotten, if it was. [`UndoDesk::drop_task`] first,
    /// to start a task over.
    pub fn open(&self, id: &str) -> TaskUndoJournal {
        let mut journals = self.0.journals.lock().unwrap();
        let journal = journals.entry(id.to_string()).or_insert_with(|| {
            Arc::new(Journal {
                budget: self.0.budget.clone(),
                desk: Arc::downgrade(&self.0),
                state: Mutex::default(),
                ended: watch::channel(0).0,
            })
        });
        TaskUndoJournal(journal.clone())
    }

    /// What [`UndoDesk::undo`] would try, for a consent card (`undoable`). `denies`: the tools
    /// your rules refuse - what takes one of them is listed as `denied`, or as `partly` where
    /// later changes of the same thing still go back. `None`: no such task.
    pub fn undoable(&self, id: &str, denies: Option<&UndoDenies>) -> Option<TaskUndoPlan> {
        let journal = self.0.of(id)?;
        let st = journal.state.lock().unwrap();
        let refused = st.refused(denies);
        // A thing with a change that did not fit, its outcome not yet known, is not offered.
        let (offered, kept): (Vec<&Change>, Vec<&Change>) = st
            .changes
            .iter()
            .rev()
            .filter(|c| !st.waiting(&c.thing.id))
            .partition(|c| !refused.contains(&c.n));
        // What is offered while something of it stays goes back only in part - and what is
        // offered two ways that may be one file: where they are one, only one of them can.
        let without = st.without_version();
        let left: Vec<Thing> = kept
            .iter()
            .map(|c| &c.thing)
            .chain(&without)
            .cloned()
            .collect();
        let two_ways = |t: &Thing| {
            let mut others = offered.iter().map(|c| &c.thing).filter(|o| o.id != t.id);
            others.any(|o| o.told_as_one(t))
        };
        let partly = once_told(
            offered
                .iter()
                .map(|c| &c.thing)
                .filter(|t| t.among(&left) || two_ways(t)),
        );
        // Each thing in one list, once: what goes back for each way it was changed, what does
        // not once for all that may be one file.
        let mut seen: Vec<Thing> = vec![];
        let mut rest = |things: Vec<&Thing>, one: fn(&Thing, &Thing) -> bool| {
            let mut out = vec![];
            for thing in things {
                if !thing.among(&partly) && !seen.iter().any(|t| one(t, thing)) {
                    out.push(thing.item.clone());
                    seen.push(thing.clone());
                }
            }
            out
        };
        let items = rest(offered.iter().map(|c| &c.thing).collect(), |a, b| {
            a.id == b.id
        });
        let denied = rest(kept.iter().map(|c| &c.thing).collect(), Thing::told_as_one);
        let lost = rest(without.iter().collect(), Thing::told_as_one);
        let mut tools: Vec<String> = vec![];
        for tool in offered.iter().flat_map(|c| &c.tools) {
            if !tools.contains(tool) {
                tools.push(tool.clone());
            }
        }
        Some(TaskUndoPlan {
            items,
            partly: items_of(&partly),
            tools,
            irreversible: st.irreversible(),
            lost,
            denied,
            up_to: st.recorded,
        })
    }

    /// Put back what the task changed, the last change first; a run of it that still goes is
    /// stopped first and waited for (at most `wait_ms`). A thing whose way back does not end
    /// within `wait_ms` is `busy`, and the rest is put back. Only its own changes: what the
    /// person or another task changed since is left as it is and reported. A second undo does
    /// nothing twice, and one asked while it goes on gets the same answer. Nobody is asked here: ask the
    /// person first, and give the plan you showed them ([`UndoDesk::undoable`]) - what was
    /// written since is then left, and said so. `denies` as in `undoable`: left alone and
    /// reported. `None`: no such task.
    pub async fn undo(
        &self,
        id: &str,
        plan: Option<&TaskUndoPlan>,
        denies: Option<&UndoDenies>,
    ) -> Option<TaskUndoReport> {
        let journal = self.0.of(id)?;
        let up_to = plan.map_or(u64::MAX, |p| p.up_to);
        let mut answer = {
            let mut st = journal.state.lock().unwrap();
            st.closed = true;
            for run in st.runs.values() {
                run.cancel();
            }
            match &st.going {
                // Not one whose runtime went with it: it tells nothing any more.
                Some(answer) if answer.has_changed().is_ok() => answer.clone(),
                _ => {
                    let (told, answer) = watch::channel(None);
                    st.going = Some(answer.clone());
                    let (journal, denies) = (journal.clone(), denies.cloned());
                    // A task of its own: a caller that stops waiting leaves nothing half done.
                    // It holds the desk, whose end would let go of the versions still to go back.
                    let desk = self.0.clone();
                    tokio::spawn(async move {
                        let _desk = desk;
                        let report = journal.undo_all(up_to, denies).await;
                        journal.state.lock().unwrap().going = None;
                        told.send_replace(Some(report));
                    });
                    answer
                }
            }
        };
        answer.wait_for(Option::is_some).await.ok()?.clone()
    }

    /// Set once an undo of the task put something back: with nothing put back it was not
    /// undone.
    pub fn undone(&self, id: &str) -> Option<TaskUndone> {
        let journal = self.0.of(id)?;
        let st = journal.state.lock().unwrap();
        if st.undone == 0 {
            return None;
        }
        let calls: u64 = st.fixed.iter().map(|f| f.calls).sum();
        let left = st
            .recorded
            .saturating_sub(st.voided + st.undone + st.as_before)
            + calls;
        Some(TaskUndone {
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
    let again = if report.ask_again {
        " Part of it is still being written: ask again in a moment."
    } else {
        ""
    };
    say(&report.partly, &|n| {
        format!(
            "Put back only in part, so not as it was before the task (the rest had been changed since, is not allowed by the rules here, or could not be put back): {n}.{again}"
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
    say(&report.denied, &|n| {
        format!("Not put back, the rules here do not allow what it takes: {n}.")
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
        UndoableChange::new(TaskUndoKind::File, name, size, move |_gave_up| {
            taken.fetch_add(1, Ordering::SeqCst);
            async { Ok(UndoOutcome::Undone) }
        })
    }

    /// One whole call of a marked tool that makes one change.
    fn call(journal: &TaskUndoJournal, change: UndoableChange) -> Result<()> {
        let open = journal.begin("fs_write", Some("fs_write"), true, false, None)?;
        let told = open.handle().record(change).map(drop);
        open.end(told.is_ok());
        told
    }

    fn names(items: &[TaskUndoItem]) -> Vec<&str> {
        items.iter().map(|i| i.name.as_str()).collect()
    }

    fn room(journal: &TaskUndoJournal) -> UndoRoom {
        UndoRoom::of(journal.0.clone())
    }

    fn held(desk: &UndoDesk) -> usize {
        desk.0.budget.chars.load(Ordering::SeqCst)
    }

    #[test]
    fn guard_fits_is_judged_for_the_thing_asked_about() {
        let desk = desk(TaskUndoOptions {
            max_task_chars: Some(10),
            ..Default::default()
        });
        let taken = Arc::new(AtomicU32::new(0));
        let journal = desk.open("t");
        // Too large: every version of it is let go.
        call(&journal, back("/gone", 11, &taken)).unwrap();
        assert!(!room(&journal).fits(1, TaskUndoKind::File, "/gone"));
        assert!(room(&journal).fits(1, TaskUndoKind::File, "/other"));
        assert!(room(&journal).fits(1, TaskUndoKind::Lesson, "/gone"));
        let open = journal
            .begin("fs_write", Some("fs_write"), true, false, None)
            .unwrap();
        assert!(!open.handle().fits(1, TaskUndoKind::File, "/gone"));
        open.end(true);
    }

    #[test]
    fn guard_a_kept_change_holds_no_way_to_join() {
        let desk = desk(TaskUndoOptions::default());
        let journal = desk.open("t");
        // What a join reads of the versions between lives in the way to join.
        let held = [Arc::new(()), Arc::new(())];
        let joining = |held: Arc<()>| {
            let nothing = |_| async { Ok(UndoOutcome::Undone) };
            UndoableChange::new(TaskUndoKind::File, "/a", 1, nothing).joining((), move |_| {
                let held = held.clone();
                Some(
                    UndoableChange::new(TaskUndoKind::File, "/a", 1, nothing).joining(
                        (),
                        move |_| {
                            let _held = &held;
                            None
                        },
                    ),
                )
            })
        };
        call(&journal, joining(held[0].clone())).unwrap();
        assert_eq!(Arc::strong_count(&held[0]), 1, "the first change's");
        call(&journal, joining(held[1].clone())).unwrap();
        assert_eq!(Arc::strong_count(&held[1]), 1, "the joined change's");
    }

    #[tokio::test]
    async fn guard_a_desk_nothing_holds_takes_its_versions_with_it() {
        let desk = desk(TaskUndoOptions::default());
        let journal = desk.open("t");
        let version = Arc::new(());
        let held = version.clone();
        let change = UndoableChange::new(TaskUndoKind::File, "/a", 1, move |_gave_up| {
            let _held = &held;
            async { Ok(UndoOutcome::Undone) }
        });
        call(&journal, change).unwrap();
        // The watch for expiry is on, and holds nothing while it waits.
        tokio::task::yield_now().await;
        assert_eq!(Arc::strong_count(&version), 2);
        drop(journal);
        drop(desk);
        assert_eq!(Arc::strong_count(&version), 1);
    }

    /// A host may keep a task's journal, and a run may still hold it, after the desk is gone:
    /// nothing could undo from it, and nothing would expire it.
    #[tokio::test]
    async fn guard_a_desk_dropped_lets_go_of_what_a_held_journal_kept() {
        let desk = desk(TaskUndoOptions::default());
        let journal = desk.open("t");
        let version = Arc::new(());
        let held = version.clone();
        let change = UndoableChange::new(TaskUndoKind::File, "/a", 1, move |_gave_up| {
            let _held = &held;
            async { Ok(UndoOutcome::Undone) }
        });
        call(&journal, change).unwrap();
        tokio::task::yield_now().await;
        drop(desk);
        assert_eq!(Arc::strong_count(&version), 1);
        // And nothing more is kept through the handle.
        let taken = Arc::new(AtomicU32::new(0));
        assert!(!room(&journal).fits(1, TaskUndoKind::File, "/b"));
        call(&journal, back("/b", 1, &taken)).unwrap();
        assert!(journal.0.state.lock().unwrap().changes.is_empty());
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
        assert_eq!(names(&desk.undoable("t", None).unwrap().items), ["/a"]);
        tokio::time::advance(Duration::from_millis(1)).await;
        // Nothing more of it is said to be undoable.
        assert!(!room(&journal).fits(1, TaskUndoKind::File, "/a"));
        assert!(room(&journal).fits(1, TaskUndoKind::File, "/b"));
        let plan = desk.undoable("t", None).unwrap();
        assert!(plan.items.is_empty());
        assert_eq!(names(&plan.lost), ["/a"]);
        let report = desk.undo("t", None, None).await.unwrap();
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

    /// A host that slept: the monotonic clock stood still, the day went on.
    #[tokio::test(start_paused = true)]
    async fn guard_the_day_counts_the_time_a_host_slept() {
        let desk = desk(TaskUndoOptions {
            max_age_ms: Some(50),
            ..Default::default()
        });
        let taken = Arc::new(AtomicU32::new(0));
        call(&desk.open("t"), back("/a", 10, &taken)).unwrap();
        // Only the wall clock moves.
        std::thread::sleep(Duration::from_millis(100));
        let plan = desk.undoable("t", None).unwrap();
        assert!(plan.items.is_empty(), "{plan:?}");
        assert_eq!(names(&plan.lost), ["/a"]);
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
        assert_eq!(names(&desk.undoable("a", None).unwrap().lost), ["/a2"]);
        assert!(room(&b).fits(40, TaskUndoKind::File, "/new"));
        assert!(
            !room(&b).fits(41, TaskUndoKind::File, "/new"),
            "the tasks share max_chars"
        );
        call(&b, back("/b", 41, &taken)).unwrap();
        assert_eq!(names(&desk.undoable("b", None).unwrap().lost), ["/b"]);
        assert_eq!(held(&desk), 60);
        desk.drop_task("a");
        assert_eq!(held(&desk), 0);
        assert!(desk.undoable("a", None).is_none());
        // Dropped and opened anew, the old handle keeps nothing more.
        let c = desk.open("c");
        call(&c, back("/c", 50, &taken)).unwrap();
        desk.drop_task("c");
        desk.open("c");
        call(&c, back("/c2", 5, &taken)).unwrap();
        assert_eq!(held(&desk), 0, "a dropped journal takes nothing");
    }

    #[tokio::test]
    async fn guard_an_id_opened_again_is_the_same_journal() {
        let desk = desk(TaskUndoOptions::default());
        let taken = Arc::new(AtomicU32::new(0));
        let first = desk.open("t");
        call(&first, back("/a", 10, &taken)).unwrap();
        let run = first.running(CancellationToken::new());
        let again = desk.open("t");
        call(&again, back("/b", 5, &taken)).unwrap();
        // What was kept is there still, and a run on the first handle is the task's.
        let plan = desk.undoable("t", None).unwrap();
        assert_eq!(names(&plan.items), ["/b", "/a"]);
        assert!(plan.lost.is_empty());
        assert_eq!(held(&desk), 15);
        drop(run);
        desk.undo("t", None, None).await.unwrap();
        // An undone task stays undone, and a forgotten one forgotten.
        assert!(
            desk.open("t")
                .begin("fs_write", Some("fs_write"), true, false, None)
                .is_err()
        );
        desk.forget_undo(Some("u"));
        desk.open("v");
        desk.forget_undo(Some("v"));
        call(&desk.open("v"), back("/c", 1, &taken)).unwrap();
        assert_eq!(held(&desk), 0);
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
        let report = desk.undo("t", None, None).await.unwrap();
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
        assert_eq!(names(&desk.undoable("t", None).unwrap().items), ["/b"]);
        let report = desk.undo("t", None, None).await.unwrap();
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
        // A later version that fits is no way back either, though its name was not kept.
        call(&journal, back("/kept", 1, &taken)).unwrap();
        let report = desk.undo("t", None, None).await.unwrap();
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
        let report = desk.undo("t", None, None).await.unwrap();
        assert_eq!(names(&report.busy), ["/a"]);
        assert!(report.undone.is_empty());
        assert_eq!(
            taken.load(Ordering::SeqCst),
            0,
            "no earlier version of it either"
        );
        open.end(true);
        let report = desk.undo("t", None, None).await.unwrap();
        assert_eq!(names(&report.undone), ["/a"]);
        assert_eq!(taken.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn guard_what_was_written_after_the_plan_is_left() {
        let desk = desk(TaskUndoOptions::default());
        let taken = Arc::new(AtomicU32::new(0));
        let journal = desk.open("t");
        call(&journal, back("/a", 1, &taken)).unwrap();
        let plan = desk.undoable("t", None).unwrap();
        call(&journal, back("/b", 1, &taken)).unwrap();
        let report = desk.undo("t", Some(&plan), None).await.unwrap();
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
        desk.undo("u", None, None).await;
        let handle = going.handle();
        // The undo waits for the call, which can change nothing any more.
        let undoing = {
            let desk = desk.clone();
            tokio::spawn(async move { desk.undo("t", None, None).await })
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
            tokio::spawn(async move { desk.undo("t", None, None).await })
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
            UndoableChange::new(TaskUndoKind::File, "/a", 1, move |_gave_up| {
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
            tokio::spawn(async move { desk.undo("t", None, None).await.unwrap() })
        };
        let (first, second) = (ask(), ask());
        tokio::time::sleep(Duration::from_millis(20)).await;
        gate.notify_one();
        let (first, second) = (first.await.unwrap(), second.await.unwrap());
        assert_eq!(first, second);
        assert_eq!(taken.load(Ordering::SeqCst), 1);
        let third = desk.undo("t", None, None).await.unwrap();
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
        UndoableChange::new(kind, name, 1, move |_gave_up| {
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
            (Setting, "x", true, 2),
            (Action, "x", true, 2),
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
            desk.undo("a", None, None).await.unwrap();
            desk.undo("a", None, None).await.unwrap();
            assert_eq!(
                asked.load(Ordering::SeqCst),
                times,
                "{kind:?} {later_name} {another}"
            );
        }
    }

    /// A host's setting, with no history of its own behind it: only the desk knows that a later
    /// task changed it too.
    #[tokio::test]
    async fn guard_a_setting_a_later_task_changed_back_is_not_let_go_of() {
        let value = Arc::new(Mutex::new("dark"));
        let set = |to: &'static str| {
            let before = std::mem::replace(&mut *value.lock().unwrap(), to);
            let value = value.clone();
            UndoableChange::new(TaskUndoKind::Setting, "theme", 1, move |_gave_up| {
                let value = value.clone();
                async move {
                    let mut now = value.lock().unwrap();
                    Ok(match *now {
                        v if v == before => UndoOutcome::Already,
                        v if v == to => {
                            *now = before;
                            UndoOutcome::Undone
                        }
                        _ => UndoOutcome::Changed,
                    })
                }
            })
        };
        let desk = desk(Default::default());
        let (a, b) = (desk.open("a"), desk.open("b"));
        call(&a, set("light")).unwrap();
        call(&b, set("dark")).unwrap();
        // It looks as before the first task, which is the second's doing.
        let report = desk.undo("a", None, None).await.unwrap();
        assert_eq!(names(&report.changed), ["theme"], "{report:?}");
        assert!(report.already.is_empty());
        desk.undo("b", None, None).await.unwrap();
        assert_eq!(*value.lock().unwrap(), "light");
        desk.undo("a", None, None).await.unwrap();
        assert_eq!(*value.lock().unwrap(), "dark");
    }

    /// A way back that waits to be let go and then answers, or fails. Counts how often it was
    /// started and keeps the token of the last one.
    #[derive(Clone, Default)]
    struct Slow {
        started: Arc<AtomicU32>,
        release: Arc<Notify>,
        fails: Arc<AtomicBool>,
        panics: Arc<AtomicBool>,
        token: Arc<Mutex<Option<CancellationToken>>>,
    }

    impl Slow {
        fn change(&self, name: &str) -> UndoableChange {
            let slow = self.clone();
            UndoableChange::new(TaskUndoKind::File, name, 1, move |gave_up| {
                let slow = slow.clone();
                async move {
                    slow.started.fetch_add(1, Ordering::SeqCst);
                    *slow.token.lock().unwrap() = Some(gave_up);
                    slow.release.notified().await;
                    if slow.panics.swap(false, Ordering::SeqCst) {
                        panic!("a way back that panics late");
                    }
                    match slow.fails.swap(false, Ordering::SeqCst) {
                        true => Err(Error::msg("the app is gone")),
                        false => Ok(UndoOutcome::Undone),
                    }
                }
            })
        }

        fn started(&self) -> u32 {
            self.started.load(Ordering::SeqCst)
        }
    }

    fn waits(ms: u64) -> UndoDesk {
        desk(TaskUndoOptions {
            wait_ms: Some(ms),
            ..Default::default()
        })
    }

    async fn asked(desk: &UndoDesk) -> TaskUndoReport {
        tokio::time::timeout(Duration::from_secs(10), desk.undo("t", None, None))
            .await
            .expect("the undo returns")
            .unwrap()
    }

    #[tokio::test]
    async fn guard_a_way_back_that_does_not_return_is_busy_and_not_started_twice() {
        let desk = waits(30);
        let journal = desk.open("t");
        let (taken, slow) = (Arc::new(AtomicU32::new(0)), Slow::default());
        call(&journal, back("/a", 1, &taken)).unwrap();
        call(&journal, back("/slow", 1, &taken)).unwrap();
        call(&journal, slow.change("/slow")).unwrap();
        call(&journal, back("/b", 1, &taken)).unwrap();
        let first = asked(&desk).await;
        assert_eq!(names(&first.busy), ["/slow"]);
        assert_eq!(names(&first.undone), ["/b", "/a"]);
        // The earlier change of the thing waits for the later one.
        assert_eq!(taken.load(Ordering::SeqCst), 2);
        assert!(slow.token.lock().unwrap().as_ref().unwrap().is_cancelled());
        assert!(render_task_undo(&first).contains("not put back yet: 1 thing"));
        let second = asked(&desk).await;
        assert_eq!(names(&second.busy), ["/slow"]);
        assert_eq!(slow.started(), 1);
        // It ends with nobody waiting: the next undo says what came of it, and goes on.
        slow.release.notify_one();
        tokio::time::sleep(Duration::from_millis(20)).await;
        let third = asked(&desk).await;
        assert_eq!(names(&third.undone), ["/slow"]);
        assert!(third.busy.is_empty(), "{third:?}");
        assert_eq!(slow.started(), 1);
        assert_eq!(taken.load(Ordering::SeqCst), 3);
        assert_eq!(held(&desk), 0);
    }

    #[tokio::test]
    async fn guard_a_way_back_that_failed_late_is_started_anew() {
        for panics in [false, true] {
            let desk = waits(30);
            let journal = desk.open("t");
            let slow = Slow::default();
            call(&journal, slow.change("/slow")).unwrap();
            assert_eq!(names(&asked(&desk).await.busy), ["/slow"]);
            let how = if panics { &slow.panics } else { &slow.fails };
            how.store(true, Ordering::SeqCst);
            slow.release.notify_one();
            tokio::time::sleep(Duration::from_millis(20)).await;
            slow.release.notify_one();
            assert_eq!(names(&asked(&desk).await.undone), ["/slow"], "{panics}");
            assert_eq!(slow.started(), 2);
        }
    }

    /// A way back that left because the undo stopped waiting is no failure: asked after while
    /// it still ends, its thing is busy, and the next undo starts it anew. One that says it was
    /// aborted with nobody having given up on it did fail.
    #[tokio::test]
    async fn guard_a_way_back_that_was_left_is_busy_and_not_failed() {
        let desk = waits(30);
        let journal = desk.open("t");
        let started = Arc::new(AtomicU32::new(0));
        let count = started.clone();
        let left = UndoableChange::new(TaskUndoKind::File, "/a", 1, move |gave_up| {
            let n = count.fetch_add(1, Ordering::SeqCst);
            async move {
                if n > 0 {
                    return Ok(UndoOutcome::Undone);
                }
                gave_up.cancelled().await;
                // It takes a moment to end.
                tokio::time::sleep(Duration::from_millis(10)).await;
                Err(Error::aborted())
            }
        });
        let aborted = UndoableChange::new(TaskUndoKind::File, "/b", 1, |_gave_up| async {
            Err(Error::aborted())
        });
        call(&journal, aborted).unwrap();
        call(&journal, left).unwrap();
        let first = asked(&desk).await;
        assert_eq!(names(&first.busy), ["/a"]);
        assert_eq!(names(&first.failed), ["/b"]);
        let second = asked(&desk).await;
        assert_eq!(names(&second.busy), ["/a"], "{second:?}");
        assert_eq!(names(&second.failed), ["/b"]);
        assert_eq!(names(&asked(&desk).await.undone), ["/a"]);
        assert_eq!(started.load(Ordering::SeqCst), 2);
    }

    fn runtime() -> tokio::runtime::Runtime {
        let mut builder = tokio::runtime::Builder::new_current_thread();
        builder.enable_all().build().unwrap()
    }

    /// A way back, and an undo, that went with the runtime they ran on will say nothing: the
    /// next undo starts anew.
    #[test]
    fn guard_what_went_with_its_runtime_is_started_anew() {
        // A way back left at work; and an undo dropped while it waits for one.
        for undo_too in [false, true] {
            let desk = Arc::new(waits(if undo_too { 5_000 } else { 30 }));
            let journal = desk.open("t");
            let slow = Slow::default();
            call(&journal, slow.change("/slow")).unwrap();
            let first = runtime();
            first.block_on(async {
                if !undo_too {
                    assert_eq!(names(&asked(&desk).await.busy), ["/slow"]);
                    return;
                }
                let going = desk.clone();
                tokio::spawn(async move { going.undo("t", None, None).await });
                while slow.started() == 0 {
                    tokio::task::yield_now().await;
                }
            });
            drop(first);
            slow.release.notify_one();
            let report = runtime().block_on(asked(&desk));
            assert_eq!(names(&report.undone), ["/slow"], "{undo_too}: {report:?}");
            assert_eq!(slow.started(), 2, "{undo_too}");
        }
    }

    /// A runtime that goes while an undo waits for a way back left on it: not one that failed.
    #[test]
    fn guard_a_way_back_that_goes_with_its_runtime_under_a_waiting_undo_is_busy() {
        let desk = waits(1_000);
        let journal = desk.open("t");
        let slow = Slow::default();
        call(&journal, slow.change("/slow")).unwrap();
        let first = runtime();
        first.block_on(async { assert_eq!(names(&asked(&desk).await.busy), ["/slow"]) });
        let later = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(100));
            drop(first);
        });
        let second = runtime();
        let report = second.block_on(asked(&desk));
        later.join().unwrap();
        assert!(report.failed.is_empty(), "{report:?}");
        assert_eq!(names(&report.busy), ["/slow"], "{report:?}");
        slow.release.notify_one();
        assert_eq!(names(&second.block_on(asked(&desk)).undone), ["/slow"]);
        assert_eq!(slow.started(), 2);
    }

    /// A way back already waited for again says what came of it, a failure too.
    #[tokio::test]
    async fn guard_a_way_back_that_fails_while_waited_for_again_is_told_as_failed() {
        let desk = waits(500);
        let journal = desk.open("t");
        let slow = Slow::default();
        call(&journal, slow.change("/slow")).unwrap();
        assert_eq!(names(&asked(&desk).await.busy), ["/slow"]);
        slow.fails.store(true, Ordering::SeqCst);
        let release = slow.release.clone();
        let later = tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(100)).await;
            release.notify_one();
        });
        assert_eq!(names(&asked(&desk).await.failed), ["/slow"]);
        later.await.unwrap();
        assert_eq!(slow.started(), 1);
        // And the one after starts it anew.
        slow.release.notify_one();
        assert_eq!(names(&asked(&desk).await.undone), ["/slow"]);
        assert_eq!(slow.started(), 2);
    }

    /// One step of the thing named `n`, known by `key`: two keys are two identities that are
    /// told as one.
    fn known(change: UndoableChange, key: &str) -> UndoableChange {
        let workspace = UndoWorkspace {
            backend: None,
            namespace: Some("p".into()),
        };
        change.with_key(key).with_workspace(workspace)
    }

    /// The older step: it puts `v0` back, and finds nothing to do while that is there.
    fn older(there: &Arc<Mutex<&'static str>>) -> UndoableChange {
        let there = there.clone();
        UndoableChange::new(TaskUndoKind::File, "n", 1, move |_gave_up| {
            let there = there.clone();
            async move {
                Ok(match std::mem::replace(&mut *there.lock().unwrap(), "v0") {
                    "v0" => UndoOutcome::Already,
                    _ => UndoOutcome::Undone,
                })
            }
        })
    }

    #[tokio::test]
    async fn guard_a_step_that_looks_as_before_is_not_final_while_a_newer_one_is_to_go() {
        for (first_key, second_key) in [("n", "n"), ("one", "two")] {
            for how in ["late", "failed", "refused"] {
                let case = format!("{how}: {first_key}, {second_key}");
                let desk = waits(30);
                let journal = desk.open("t");
                let there = Arc::new(Mutex::new("v0"));
                let newer = Slow::default();
                call(&journal, known(older(&there), first_key)).unwrap();
                let change = known(newer.change("n"), second_key).with_inverse("deleting");
                call(&journal, change).unwrap();
                if how == "failed" {
                    newer.fails.store(true, Ordering::SeqCst);
                    newer.release.notify_one();
                }
                let denies: UndoDenies = Arc::new(|tool| tool == "deleting");
                let denies = (how == "refused").then_some(&denies);
                let first = desk.undo("t", None, denies).await.unwrap();
                let left = match how {
                    "late" => &first.busy,
                    "failed" => &first.failed,
                    _ => &first.denied,
                };
                assert_eq!(names(left), ["n"], "{case}: {first:?}");
                assert_eq!(first.already, [], "{case}");
                // The newer one goes through now, and leaves something to take back.
                *there.lock().unwrap() = "v1";
                newer.release.notify_one();
                let second = asked(&desk).await;
                assert!(!second.undone.is_empty(), "{case}: {second:?}");
                assert_eq!(*there.lock().unwrap(), "v0", "{case}");
            }
        }
    }

    #[tokio::test]
    async fn guard_a_step_that_looks_as_before_is_not_final_while_another_is_being_written() {
        for (first_key, second_key) in [("n", "n"), ("one", "two")] {
            let desk = waits(1);
            let journal = desk.open("t");
            let there = Arc::new(Mutex::new("v0"));
            call(&journal, known(older(&there), first_key)).unwrap();
            let going = journal
                .begin("fs_write", Some("fs_write"), true, false, None)
                .unwrap();
            let newer = Slow::default();
            let change = known(newer.change("n"), second_key);
            going.handle().record(change).map(drop).unwrap();
            let first = asked(&desk).await;
            assert_eq!(names(&first.busy), ["n"], "{first_key}: {first:?}");
            assert_eq!(first.already, [], "{first_key}");
            going.end(true);
            *there.lock().unwrap() = "v1";
            newer.release.notify_one();
            let second = asked(&desk).await;
            assert!(!second.undone.is_empty(), "{first_key}: {second:?}");
            assert_eq!(*there.lock().unwrap(), "v0", "{first_key}");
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
            UndoableChange::new(TaskUndoKind::File, "/errs", 1, |_gave_up| async {
                Err(Error::msg("no"))
            }),
        )
        .unwrap();
        call(
            &journal,
            UndoableChange::new(TaskUndoKind::File, "/panics", 1, |_gave_up| async {
                if true {
                    panic!("a way back that panics");
                }
                Ok(UndoOutcome::Undone)
            }),
        )
        .unwrap();
        let report = desk.undo("t", None, None).await.unwrap();
        assert_eq!(names(&report.failed), ["/panics", "/errs"]);
        assert_eq!(names(&report.undone), ["/ok"]);
        // Another undo tries the failed ones again.
        let again = desk.undo("t", None, None).await.unwrap();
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
        assert!(!room(&a).fits(0, TaskUndoKind::File, "/new"));
        desk.forget_undo(None);
        assert_eq!(held(&desk), 0);
        let report = desk.undo("a", None, None).await.unwrap();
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
        journal.replayed("p_1", "send", None, Some(true));
        journal.replayed("p_2", "send", None, None);
        journal.replayed("p_2", "send", None, Some(false));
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
        assert!(!journal.asking(panics, Value::Null, None, None)().await);
        let at_once: UndoCheck =
            Arc::new(|_, _| -> BoxFuture<'static, bool> { panic!("before it returns a future") });
        assert!(!journal.asking(at_once, Value::Null, None, None)().await);
        let yes: UndoCheck =
            Arc::new(|_, room| async move { room.fits(1, TaskUndoKind::File, "/new") }.boxed());
        assert!(journal.asking(yes, Value::Null, None, None)().await);
    }

    /// A change of `name` that goes on from the one before it: together they hold both.
    fn joinable(name: &str, size: usize, taken: &Arc<AtomicU32>) -> UndoableChange {
        let (of, count) = (name.to_string(), taken.clone());
        back(name, size, taken).joining(size, move |earlier| {
            let before = *earlier.data::<usize>()?;
            Some(joinable(&of, before + size, &count))
        })
    }

    fn open(journal: &TaskUndoJournal, tool: &str) -> OpenUndo {
        journal.begin(tool, Some(tool), true, false, None).unwrap()
    }

    #[tokio::test]
    async fn guard_changes_joined_take_the_room_of_one() {
        let desk = desk(TaskUndoOptions {
            max_changes: Some(1),
            max_task_chars: Some(10),
            max_chars: Some(10),
            ..Default::default()
        });
        let taken = Arc::new(AtomicU32::new(0));
        let journal = desk.open("t");
        call(&journal, joinable("/a", 4, &taken)).unwrap();
        call(&journal, joinable("/a", 4, &taken)).unwrap();
        assert_eq!(held(&desk), 8);
        let report = desk.undo("t", None, None).await.unwrap();
        assert_eq!(names(&report.undone), ["/a"]);
        assert!(report.lost.is_empty(), "{report:?}");
        assert_eq!(taken.load(Ordering::SeqCst), 1);
        assert_eq!(held(&desk), 0);
    }

    #[test]
    fn guard_a_change_not_made_gives_the_earlier_one_back() {
        let desk = desk(TaskUndoOptions::default());
        let taken = Arc::new(AtomicU32::new(0));
        let journal = desk.open("t");
        call(&journal, joinable("/a", 4, &taken)).unwrap();
        let going = open(&journal, "fs_write");
        let record = going.handle().record(joinable("/a", 3, &taken)).unwrap();
        assert_eq!(held(&desk), 7, "one version holds both");
        record.settle(UndoMade::NotMade);
        // The first word counts.
        record.settle(UndoMade::NotMade);
        record.settle(UndoMade::Made);
        going.end(true);
        assert_eq!(held(&desk), 4);
        let st = journal.0.state.lock().unwrap();
        assert_eq!((st.changes.len(), st.recorded, st.voided), (1, 2, 1));
    }

    /// While the last change of a thing may yet turn out not made, nothing is joined with it.
    #[test]
    fn guard_an_unsettled_change_is_not_joined_with() {
        let desk = desk(TaskUndoOptions::default());
        let taken = Arc::new(AtomicU32::new(0));
        let journal = desk.open("t");
        let (first, second) = (open(&journal, "fs_write"), open(&journal, "fs_write"));
        first.handle().record(joinable("/a", 4, &taken)).unwrap();
        second.handle().record(joinable("/a", 3, &taken)).unwrap();
        assert_eq!(journal.0.state.lock().unwrap().changes.len(), 2);
        first.end(true);
        second.end(true);
    }

    /// A change recorded between the join and the keeping of it parts the two.
    #[test]
    fn guard_a_join_holds_only_with_the_last_change_of_the_thing() {
        let desk = desk(TaskUndoOptions::default());
        let taken = Arc::new(AtomicU32::new(0));
        let journal = desk.open("t");
        call(&journal, joinable("/a", 1, &taken)).unwrap();
        let (other, count) = (journal.clone(), taken.clone());
        let late = back("/a", 1, &taken).joining(1_usize, move |_| {
            call(&other, back("/a", 1, &count)).unwrap();
            Some(joinable("/a", 2, &count))
        });
        call(&journal, late).unwrap();
        assert_eq!(journal.0.state.lock().unwrap().changes.len(), 3);
    }

    #[test]
    fn guard_an_unsettled_change_of_a_failed_call_is_not_undone() {
        let desk = desk(TaskUndoOptions::default());
        let taken = Arc::new(AtomicU32::new(0));
        let journal = desk.open("t");
        let going = open(&journal, "fs_write");
        going.handle().record(back("/a", 1, &taken)).unwrap();
        going.end(false);
        let plan = desk.undoable("t", None).unwrap();
        assert!(plan.items.is_empty(), "{plan:?}");
        assert_eq!(
            (plan.irreversible[0].calls, plan.irreversible[0].unsure),
            (1, 1)
        );
    }

    #[tokio::test(start_paused = true)]
    async fn guard_a_joined_version_is_as_old_as_its_oldest() {
        let desk = desk(TaskUndoOptions {
            max_age_ms: Some(1000),
            ..Default::default()
        });
        let taken = Arc::new(AtomicU32::new(0));
        let step = || tokio::time::sleep(Duration::from_millis(100));
        call(&desk.open("u"), back("/z", 100, &taken)).unwrap();
        let journal = desk.open("t");
        step().await;
        call(&journal, joinable("/a", 1, &taken)).unwrap();
        step().await;
        call(&journal, back("/b", 10, &taken)).unwrap();
        step().await;
        call(&journal, joinable("/a", 1, &taken)).unwrap();
        assert_eq!(held(&desk), 112);
        // Past the age of the first /a, not of /b: freed with nobody asking.
        tokio::time::sleep(Duration::from_millis(850)).await;
        assert_eq!(held(&desk), 10);
        assert_eq!(names(&desk.undoable("t", None).unwrap().lost), ["/a"]);
    }

    #[tokio::test]
    async fn guard_a_thing_whose_unkept_change_may_yet_be_made_is_not_offered() {
        let desk = desk(TaskUndoOptions {
            max_task_chars: Some(10),
            ..Default::default()
        });
        let taken = Arc::new(AtomicU32::new(0));
        let journal = desk.open("t");
        let items = || desk.undoable("t", None).unwrap().items;
        call(&journal, back("/a", 5, &taken)).unwrap();
        let going = open(&journal, "fs_write");
        let record = going.handle().record(back("/a", 50, &taken)).unwrap();
        assert!(items().is_empty());
        assert!(!room(&journal).fits_of(1, &back("/a", 1, &taken)));
        assert!(room(&journal).fits_of(1, &back("/b", 1, &taken)));
        // It was not made: the version before is a way back again.
        record.settle(UndoMade::NotMade);
        assert_eq!(names(&items()), ["/a"]);
        going.end(true);
        // Made: the thing is lost, and takes no later version.
        call(&journal, back("/a", 50, &taken)).unwrap();
        assert!(items().is_empty());
        assert_eq!(names(&desk.undoable("t", None).unwrap().lost), ["/a"]);
        assert!(!room(&journal).fits_of(1, &back("/a", 1, &taken)));
        // Named once, however often it is written again.
        call(&journal, back("/a", 1, &taken)).unwrap();
        assert_eq!(names(&desk.undoable("t", None).unwrap().lost), ["/a"]);
    }

    /// A thing written again and again once it is lost takes one place among the names, so it
    /// crowds out no other.
    #[tokio::test]
    async fn guard_a_lost_thing_takes_one_place_among_the_names() {
        let desk = desk(TaskUndoOptions {
            max_task_chars: Some(10),
            ..Default::default()
        });
        let taken = Arc::new(AtomicU32::new(0));
        let journal = desk.open("t");
        for _ in 0..LOST_NAMED {
            call(&journal, back("/a", 50, &taken)).unwrap();
        }
        call(&journal, back("/b", 50, &taken)).unwrap();
        assert_eq!(names(&desk.undoable("t", None).unwrap().lost), ["/a", "/b"]);
    }

    #[tokio::test]
    async fn guard_a_part_still_being_written_is_asked_for_again() {
        let desk = desk(TaskUndoOptions {
            wait_ms: Some(20),
            ..Default::default()
        });
        let taken = Arc::new(AtomicU32::new(0));
        // One file reached two ways, as far as anything tells.
        let reached = |key: &str| {
            let workspace = UndoWorkspace {
                backend: None,
                namespace: Some("default".into()),
            };
            back("/a", 1, &taken)
                .with_key(key)
                .with_workspace(workspace)
        };
        let journal = desk.open("t");
        call(&journal, reached("one")).unwrap();
        let going = open(&journal, "fs_write");
        going.handle().record(reached("two")).unwrap();
        let report = desk.undo("t", None, None).await.unwrap();
        assert_eq!(names(&report.partly), ["/a"], "{report:?}");
        assert!(report.ask_again, "{report:?}");
        let said = render_task_undo(&report);
        assert!(
            said.contains("Part of it is still being written: ask again in a moment."),
            "{said}"
        );
        let wire = serde_json::to_value(&report).unwrap();
        assert_eq!(wire["askAgain"], json!(true));
        // A part that stays for another reason is no reason to ask again.
        let journal = desk.open("u");
        call(&journal, reached("one")).unwrap();
        call(
            &journal,
            UndoableChange::lost(TaskUndoKind::File, "/a")
                .with_key("two")
                .with_workspace(UndoWorkspace::default()),
        )
        .unwrap();
        let report = desk.undo("u", None, None).await.unwrap();
        assert_eq!(names(&report.partly), ["/a"], "{report:?}");
        assert!(!report.ask_again, "{report:?}");
        assert!(!render_task_undo(&report).contains("ask again"));
        assert!(
            serde_json::to_value(&report)
                .unwrap()
                .get("askAgain")
                .is_none()
        );
    }

    #[tokio::test]
    async fn guard_a_call_still_making_an_unkept_change_is_reported_busy() {
        let desk = desk(TaskUndoOptions {
            max_task_chars: Some(10),
            wait_ms: Some(20),
            ..Default::default()
        });
        let taken = Arc::new(AtomicU32::new(0));
        let journal = desk.open("t");
        let going = open(&journal, "fs_write");
        going.handle().record(back("/big", 50, &taken)).unwrap();
        let report = desk.undo("t", None, None).await.unwrap();
        assert_eq!(names(&report.busy), ["/big"]);
        assert!(report.lost.is_empty());
        going.end(true);
        let report = desk.undo("t", None, None).await.unwrap();
        assert_eq!(names(&report.lost), ["/big"]);
    }

    /// Undo two changes of one thing, the earlier of which the rules refuse.
    async fn refused_then(later: fn() -> Result<UndoOutcome>) -> TaskUndoReport {
        let desk = desk(TaskUndoOptions::default());
        let taken = Arc::new(AtomicU32::new(0));
        let journal = desk.open("t");
        call(&journal, back("/a", 1, &taken).with_inverse("danger")).unwrap();
        let change = UndoableChange::new(TaskUndoKind::File, "/a", 1, move |_gave_up| async move {
            later()
        });
        call(&journal, change).unwrap();
        let denies: UndoDenies = Arc::new(|tool| tool == "danger");
        desk.undo("t", None, Some(&denies)).await.unwrap()
    }

    #[tokio::test]
    async fn guard_a_partly_refused_thing_is_told_of_once() {
        let report = refused_then(|| Ok(UndoOutcome::Undone)).await;
        assert_eq!(names(&report.partly), ["/a"], "{report:?}");
        assert!(
            report.denied.is_empty() && report.undone.is_empty(),
            "{report:?}"
        );
    }

    #[tokio::test]
    async fn guard_a_refusal_hides_no_change_and_no_failure() {
        let report = refused_then(|| Ok(UndoOutcome::Changed)).await;
        assert_eq!(names(&report.changed), ["/a"], "{report:?}");
        assert!(report.denied.is_empty(), "{report:?}");
        let report = refused_then(|| Ok(UndoOutcome::Unavailable)).await;
        assert_eq!(names(&report.unavailable), ["/a"], "{report:?}");
        assert!(report.denied.is_empty(), "{report:?}");
        let report = refused_then(|| Err(Error::msg("gone"))).await;
        assert_eq!(names(&report.failed), ["/a"], "{report:?}");
        assert!(report.denied.is_empty(), "{report:?}");
    }

    /// A call that waits may have recorded what no way back is kept of.
    #[tokio::test]
    async fn guard_a_waiting_call_that_kept_nothing_is_still_busy() {
        let desk = desk(TaskUndoOptions {
            max_task_chars: Some(10),
            ..Default::default()
        });
        let taken = Arc::new(AtomicU32::new(0));
        let journal = desk.open("t");
        let open = journal
            .begin("send", None, true, false, Some("p_1"))
            .unwrap();
        open.handle().record(back("/big", 11, &taken)).unwrap();
        open.park("p_1");
        let report = desk.undo("t", None, None).await.unwrap();
        assert_eq!(names(&report.busy), ["/big"], "{report:?}");
        // No run can answer the call now: nothing will say what came of the change.
        assert_eq!(names(&desk.undoable("t", None).unwrap().lost), ["/big"]);
        let report = desk.undo("t", None, None).await.unwrap();
        assert_eq!(names(&report.lost), ["/big"], "{report:?}");
        assert!(report.busy.is_empty(), "{report:?}");
    }

    /// An older version of the thing is not put in the place of one that was not kept, once
    /// nothing can settle whether that change was made.
    #[tokio::test]
    async fn guard_no_older_version_takes_the_place_of_one_nothing_can_settle() {
        let desk = desk(TaskUndoOptions {
            max_task_chars: Some(10),
            ..Default::default()
        });
        let taken = Arc::new(AtomicU32::new(0));
        let journal = desk.open("t");
        let made = open(&journal, "send");
        made.handle().record(back("/x", 1, &taken)).unwrap();
        made.end(true);
        let parked = journal
            .begin("send", None, true, false, Some("p_1"))
            .unwrap();
        parked.handle().record(back("/x", 11, &taken)).unwrap();
        parked.park("p_1");
        for _ in 0..2 {
            desk.undo("t", None, None).await.unwrap();
        }
        assert_eq!(taken.load(Ordering::SeqCst), 0);
        assert_eq!(names(&desk.undoable("t", None).unwrap().lost), ["/x"]);
        assert!(desk.undoable("t", None).unwrap().items.is_empty());
    }

    /// While its call is at work, or waits for an answer a run can still bring, a change with no
    /// version is not yet lost.
    #[test]
    fn guard_a_change_that_may_still_be_settled_is_not_yet_lost() {
        let desk = desk(TaskUndoOptions {
            max_task_chars: Some(10),
            ..Default::default()
        });
        let taken = Arc::new(AtomicU32::new(0));
        let journal = desk.open("t");
        let going = open(&journal, "send");
        going.handle().record(back("/a", 11, &taken)).unwrap();
        let parked = journal
            .begin("send", None, true, false, Some("p_1"))
            .unwrap();
        parked.handle().record(back("/b", 11, &taken)).unwrap();
        parked.park("p_1");
        assert!(desk.undoable("t", None).unwrap().lost.is_empty());
        going.end(true);
        assert_eq!(names(&desk.undoable("t", None).unwrap().lost), ["/a"]);
        journal.replayed("p_1", "send", None, Some(true));
        assert_eq!(names(&desk.undoable("t", None).unwrap().lost), ["/a", "/b"]);
    }

    /// Dropping a desk never panics, whatever state a panic left a journal's lock in.
    #[test]
    fn guard_a_desk_with_a_poisoned_journal_is_let_go_without_a_panic() {
        let desk = desk(TaskUndoOptions::default());
        let journal = desk.open("t");
        let held = journal.0.clone();
        let poisoned = std::thread::spawn(move || {
            let _state = held.state.lock().unwrap();
            panic!("while holding the journal");
        });
        assert!(poisoned.join().is_err());
        let held = desk.0.clone();
        let poisoned = std::thread::spawn(move || {
            let _journals = held.journals.lock().unwrap();
            panic!("while holding the journals");
        });
        assert!(poisoned.join().is_err());
        drop(desk);
    }

    /// One call, doubted before it waited and failing after, is one that may have taken effect.
    #[test]
    fn guard_a_call_doubted_before_it_waited_is_counted_once() {
        let desk = desk(TaskUndoOptions::default());
        let taken = Arc::new(AtomicU32::new(0));
        let journal = desk.open("t");
        let open = journal
            .begin("send", None, true, false, Some("p_1"))
            .unwrap();
        let record = open.handle().record(back("/a", 1, &taken)).unwrap();
        open.handle().record(back("/b", 1, &taken)).unwrap();
        record.settle(UndoMade::Unknown);
        open.park("p_1");
        journal.replayed("p_1", "send", None, Some(false));
        let st = journal.0.state.lock().unwrap();
        assert_eq!((st.fixed[0].calls, st.fixed[0].unsure), (1, 1));
    }

    #[test]
    fn guard_a_way_back_that_takes_a_refused_tool_does_not_fit() {
        let desk = desk(TaskUndoOptions::default());
        let taken = Arc::new(AtomicU32::new(0));
        let journal = desk.open("t");
        let going = open(&journal, "danger");
        going.handle().record(joinable("/a", 1, &taken)).unwrap();
        going.end(true);
        let mut refusing = room(&journal);
        refusing.denies = Some(Arc::new(|tool| tool == "danger"));
        assert!(!refusing.fits_of(1, &back("/n", 1, &taken).with_inverse("danger")));
        assert!(refusing.fits_of(1, &back("/n", 1, &taken).with_inverse("safe")));
        // Joined with the earlier change, it takes what that one takes.
        assert!(!refusing.fits_of(1, &joinable("/a", 1, &taken)));
        assert!(refusing.fits_of(1, &back("/a", 1, &taken)));
    }

    #[test]
    fn guard_a_call_in_doubt_is_counted_once_and_stays_unsure() {
        for declared in [true, false] {
            let desk = desk(TaskUndoOptions::default());
            let taken = Arc::new(AtomicU32::new(0));
            let journal = desk.open("t");
            let going = journal
                .begin("w", Some("w"), declared, false, None)
                .unwrap();
            for name in ["/a", "/b"] {
                let record = going.handle().record(back(name, 1, &taken)).unwrap();
                record.settle(UndoMade::Unknown);
            }
            going.end(true);
            assert_eq!(held(&desk), 0, "nothing of it is kept");
            let st = journal.0.state.lock().unwrap();
            assert_eq!((st.fixed[0].calls, st.fixed[0].unsure), (1, 1));
        }
    }

    #[test]
    fn guard_two_things_of_one_name_are_told_apart_by_their_key() {
        use TaskUndoKind::{File, Lesson, Other};
        // Only things of one kind that say their workspaces are told as one, where something of
        // them stays.
        let cases = [
            (Other, Other, false, true),
            (File, File, false, true),
            (File, File, true, false),
            (File, Lesson, true, true),
        ];
        for (first, second, workspaces, apart) in cases {
            let desk = desk(TaskUndoOptions {
                max_task_chars: Some(10),
                ..Default::default()
            });
            let journal = desk.open("t");
            for (kind, key, size) in [(first, "1", 50), (second, "2", 1)] {
                let mut change = UndoableChange::new(kind, "add", size, |_gave_up| async {
                    Ok(UndoOutcome::Undone)
                });
                change = change.with_key(key);
                if workspaces {
                    change = change.with_workspace(UndoWorkspace::default());
                }
                call(&journal, change).unwrap();
            }
            let plan = desk.undoable("t", None).unwrap();
            let (items, lost, partly) = if apart {
                (vec!["add"], vec!["add"], vec![])
            } else {
                (vec![], vec![], vec!["add"])
            };
            let what = (first, second, workspaces);
            assert_eq!(names(&plan.items), items, "{what:?}");
            assert_eq!(names(&plan.lost), lost, "{what:?}");
            assert_eq!(names(&plan.partly), partly, "{what:?}");
        }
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
Put back only in part, so not as it was before the task (the rest had been changed since, is not allowed by the rules here, or could not be put back): 2 things. \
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
