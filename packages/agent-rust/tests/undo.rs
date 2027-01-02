//! Undoing what a task did, through whole runs against a scripted endpoint on loopback: the
//! workspace files, the consent gate, lessons, helpers and graph nodes, subagents of the host's,
//! a resume, and `run_js`. The journal's own rules are tested in `src/undo.rs`.

mod common;

use common::{Reply, Seen, openai_json, openai_text, openai_tool_call, serve_with, system_of};
use dudko_agent::files::{
    FileToolsOptions, MemoryVfsStore, VfsStore, VirtualFile, VirtualFileSystem, create_file_tools,
};
use dudko_agent::skills::{SkillFile, SkillOrigin};
use dudko_agent::tools::approval::{
    ToolApprovalConfig, ToolApprovalMode, ToolPermission, ToolRules,
};
use dudko_agent::{
    AgentConfig, AgentMode, AgentTool, DynamicSubagentsConfig, Error, EventEnvelope, JournalEntry,
    LearningConfig, MemoryRunStore, MemorySkillStore, Planning, ProviderModelSpec, RunJournal,
    RunOptions, RunPersistence, RunResult, RunSnapshot, Skill, SkillStore, SubagentIsolation,
    SubagentToolOptions, Synthesize, TaskUndoItem, TaskUndoJournal, TaskUndoKind, TaskUndoOptions,
    TaskUndoReport, ToolApprovalDecision, ToolMode, UndoDenies, UndoDesk, UndoMade, UndoOutcome,
    UndoableChange, create_agent, create_subagent_tool, create_undo_desk, defer_result,
    define_tool, render_task_undo, tool_undo_of, with_undo,
};
use futures::FutureExt;
use futures::future::BoxFuture;
use serde_json::{Value, json};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::Notify;
use tokio_util::sync::CancellationToken;

// ── the scripted model ──

fn two_calls(a: (&str, Value), b: (&str, Value)) -> Reply {
    let call = |index: u32, (name, args): (&str, Value)| {
        json!({"index": index, "id": format!("call_{index}"), "type": "function",
            "function": {"name": name, "arguments": args.to_string()}})
    };
    Reply::openai_sse(&[
        json!({"choices": [{"index": 0, "delta": {"role": "assistant",
            "tool_calls": [call(0, a), call(1, b)]}}]}),
        json!({"choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}]}),
        json!({"choices": [], "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15}}),
    ])
}

fn say(seen: &Seen, text: &str) -> Reply {
    if seen.body["stream"] == json!(true) {
        openai_text(text)
    } else {
        openai_json(text)
    }
}

/// How many tool results the request already carries.
fn tool_results(seen: &Seen) -> usize {
    seen.body["messages"]
        .as_array()
        .map(|m| m.iter().filter(|m| m["role"] == "tool").count())
        .unwrap_or(0)
}

type Calls = Vec<(&'static str, Value)>;

/// A model that makes the calls one at a time and then answers. With `hang`, it never answers
/// after the last call.
async fn scripted(calls: Calls, hang: Arc<AtomicBool>) -> (common::Server, AgentConfig) {
    let server = serve_with(move |_, seen| match calls.get(tool_results(seen)) {
        Some((name, args)) => openai_tool_call(name, args.clone()),
        None if hang.load(Ordering::SeqCst) => Reply::hang(),
        None => say(seen, "done"),
    })
    .await;
    let config = config_of(&server);
    (server, config)
}

fn config_of(server: &common::Server) -> AgentConfig {
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", server.url))
            .api_key("test"),
    );
    config.tool_mode = ToolMode::Native;
    config.planning = Planning::Off;
    config.synthesize = Synthesize::Off;
    config.replan = false;
    config
}

// ── the workspace ──

/// A store whose reads or writes can be made to fail, and whose next write can be held open.
#[derive(Default)]
struct Flaky {
    inner: MemoryVfsStore,
    gets: AtomicBool,
    puts: AtomicBool,
    torn: AtomicBool,
    garbled: AtomicBool,
    dels: AtomicBool,
    torn_dels: AtomicBool,
    /// The read this many reads from now finds nothing.
    vanish: AtomicU32,
    hold: AtomicBool,
    held: Notify,
    go: Notify,
    /// Right after the next write, somebody else writes this text, a second later.
    then: Mutex<Option<String>>,
    /// The text of every write that was held or made as asked, once it reached the files.
    written: Mutex<Vec<String>>,
}

impl VfsStore for Flaky {
    fn get(&self, key: &str) -> BoxFuture<'_, dudko_agent::Result<Option<VirtualFile>>> {
        if self.gets.swap(false, Ordering::SeqCst) {
            return async { Err(Error::msg("the store cannot read")) }.boxed();
        }
        if self.vanish.load(Ordering::SeqCst) > 0 && self.vanish.fetch_sub(1, Ordering::SeqCst) == 1
        {
            return async { Ok(None) }.boxed();
        }
        self.inner.get(key)
    }
    fn put(&self, key: &str, file: VirtualFile) -> BoxFuture<'_, dudko_agent::Result<()>> {
        if self.puts.load(Ordering::SeqCst) {
            return async { Err(Error::msg("the store cannot write")) }.boxed();
        }
        if self.garbled.swap(false, Ordering::SeqCst) {
            let key = key.to_string();
            let mut half = file;
            half.content.truncate(half.content.len() / 2);
            return async move {
                self.inner.put(&key, half).await?;
                Err(Error::msg("the store failed half-way"))
            }
            .boxed();
        }
        if self.torn.swap(false, Ordering::SeqCst) {
            let key = key.to_string();
            return async move {
                self.inner.put(&key, file).await?;
                Err(Error::msg("the store failed after writing"))
            }
            .boxed();
        }
        if self.hold.swap(false, Ordering::SeqCst) {
            let key = key.to_string();
            return async move {
                self.held.notify_one();
                self.go.notified().await;
                self.written.lock().unwrap().push(file.text());
                self.inner.put(&key, file).await
            }
            .boxed();
        }
        if let Some(text) = self.then.lock().unwrap().take() {
            let key = key.to_string();
            let mut other = file.clone();
            other.updated_at += 1_000;
            other.content = text;
            return async move {
                self.inner.put(&key, file).await?;
                self.inner.put(&key, other).await
            }
            .boxed();
        }
        self.written.lock().unwrap().push(file.text());
        self.inner.put(key, file)
    }
    fn delete(&self, key: &str) -> BoxFuture<'_, dudko_agent::Result<()>> {
        if self.hold.swap(false, Ordering::SeqCst) {
            let key = key.to_string();
            return async move {
                self.held.notify_one();
                self.go.notified().await;
                self.inner.delete(&key).await
            }
            .boxed();
        }
        if self.dels.swap(false, Ordering::SeqCst) {
            return async { Err(Error::msg("the store cannot delete")) }.boxed();
        }
        if self.torn_dels.swap(false, Ordering::SeqCst) {
            let key = key.to_string();
            return async move {
                self.inner.delete(&key).await?;
                Err(Error::msg("the store failed after deleting"))
            }
            .boxed();
        }
        self.inner.delete(key)
    }
    fn all(&self, prefix: &str) -> BoxFuture<'_, dudko_agent::Result<Vec<VirtualFile>>> {
        self.inner.all(prefix)
    }
}

/// A workspace whose clock moves on with every write, over a store that can fail.
fn workspace() -> (Arc<VirtualFileSystem>, Arc<Flaky>) {
    let store = Arc::new(Flaky::default());
    let time = AtomicU64::new(1);
    let vfs = VirtualFileSystem::new()
        .with_store(store.clone())
        .with_clock(move || time.fetch_add(1, Ordering::SeqCst));
    (Arc::new(vfs), store)
}

async fn put(vfs: &VirtualFileSystem, path: &str, text: &str) {
    vfs.write(path, text, None, None).await.unwrap();
}

async fn text_of(vfs: &VirtualFileSystem, path: &str) -> Option<String> {
    vfs.read(path).await.unwrap().map(|f| f.text())
}

fn mount(config: &mut AgentConfig, vfs: &Arc<VirtualFileSystem>) {
    for (name, tool) in create_file_tools(vfs.clone(), &FileToolsOptions::default()) {
        config.tools.insert(name, tool);
    }
}

fn write(path: &str, content: &str) -> (&'static str, Value) {
    ("fs_write", json!({"path": path, "content": content}))
}

fn delete(path: &str) -> (&'static str, Value) {
    ("fs_delete", json!({"path": path}))
}

// ── runs ──

fn desk() -> UndoDesk {
    create_undo_desk(TaskUndoOptions::default()).unwrap()
}

async fn run_with(config: AgentConfig, options: RunOptions) -> (RunResult, Vec<Value>) {
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = events.clone();
    let agent = create_agent(config).await.unwrap();
    let result = tokio::time::timeout(
        Duration::from_secs(20),
        agent.run(
            "do it",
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

async fn run(config: AgentConfig, journal: Option<TaskUndoJournal>) -> (RunResult, Vec<Value>) {
    run_with(
        config,
        RunOptions {
            undo: journal,
            ..Default::default()
        },
    )
    .await
}

/// The calls of one task over the workspace.
async fn task(desk: &UndoDesk, id: &str, vfs: &Arc<VirtualFileSystem>, calls: Calls) {
    let (_server, mut config) = scripted(calls, Arc::default()).await;
    mount(&mut config, vfs);
    run(config, Some(desk.open(id))).await;
}

/// A run that makes `calls` over `vfs` on `journal`.
async fn run_calls(
    vfs: &Arc<VirtualFileSystem>,
    journal: TaskUndoJournal,
    calls: Vec<(&'static str, Value)>,
) {
    let (_server, mut config) = scripted(calls, Arc::default()).await;
    mount(&mut config, vfs);
    run(config, Some(journal)).await;
}

async fn undo(desk: &UndoDesk, id: &str) -> TaskUndoReport {
    desk.undo(id, None, None).await.expect("the task")
}

fn names(items: &[TaskUndoItem]) -> Vec<&str> {
    items.iter().map(|i| i.name.as_str()).collect()
}

fn of<'a>(events: &'a [Value], kind: &str) -> Vec<&'a Value> {
    events.iter().filter(|e| e["type"] == kind).collect()
}

/// The failed results of the run's calls.
fn errors(events: &[Value]) -> String {
    of(events, "step.tool-result")
        .iter()
        .filter(|e| e["ok"] == json!(false))
        .map(|e| e["output"].to_string())
        .collect()
}

// ── approval ──

type Asked = Arc<Mutex<Vec<(String, bool)>>>;

/// Every change is asked about; `on` runs before the answer, which is `yes`.
fn asks(config: &mut AgentConfig, yes: bool, on: impl Fn(&str) + Send + Sync + 'static) -> Asked {
    let asked: Asked = Arc::default();
    let log = asked.clone();
    config.tool_approval = Some(ToolApprovalConfig {
        mode: ToolApprovalMode::AskWrites,
        rules: ToolRules::new(),
        on_request: Some(Arc::new(move |req, _cancel| {
            log.lock()
                .unwrap()
                .push((req.tool_name.clone(), req.undoable));
            on(&req.tool_name);
            async move {
                Ok(if yes {
                    ToolApprovalDecision::allow()
                } else {
                    ToolApprovalDecision {
                        approved: false,
                        reason: None,
                        remember: false,
                        park: false,
                    }
                })
            }
            .boxed()
        })),
        timeout_ms: None,
    });
    asked
}

// ── files ──

#[tokio::test]
async fn guard_undo_puts_back_what_the_task_changed_and_nothing_else() {
    let (vfs, _) = workspace();
    put(&vfs, "/keep.txt", "the person's").await;
    put(&vfs, "/a.txt", "old A").await;
    put(&vfs, "/d.txt", "to delete").await;
    let desk = desk();
    task(
        &desk,
        "t",
        &vfs,
        vec![
            write("/a.txt", "new A"),
            write("/b.txt", "made"),
            (
                "fs_write",
                json!({"path": "/a.txt", "content": " and more", "append": true}),
            ),
            delete("/d.txt"),
        ],
    )
    .await;
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "new A and more");
    let plan = desk.undoable("t", None).unwrap();
    assert_eq!(names(&plan.items), ["/d.txt", "/a.txt", "/b.txt"]);
    assert_eq!(plan.tools, ["fs_delete", "fs_write"]);
    assert!(plan.irreversible.is_empty() && plan.lost.is_empty());
    assert!(desk.undone("t").is_none());

    let report = desk.undo("t", Some(&plan), None).await.unwrap();
    assert_eq!(names(&report.undone), ["/d.txt", "/a.txt", "/b.txt"]);
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "old A");
    assert_eq!(text_of(&vfs, "/d.txt").await.unwrap(), "to delete");
    assert_eq!(text_of(&vfs, "/b.txt").await, None);
    assert_eq!(text_of(&vfs, "/keep.txt").await.unwrap(), "the person's");
    assert_eq!(
        render_task_undo(&report),
        "Put back as before the task: 3 things."
    );
    // The two writes of /a.txt were one version.
    let undone = desk.undone("t").unwrap();
    assert_eq!((undone.undone, undone.left), (3, 0));
}

#[tokio::test]
async fn guard_what_changed_since_is_left_and_said() {
    let (vfs, _) = workspace();
    put(&vfs, "/a.txt", "old").await;
    put(&vfs, "/d.txt", "deleted by the task").await;
    put(&vfs, "/w.txt", "before").await;
    let desk = desk();
    task(
        &desk,
        "t",
        &vfs,
        vec![
            write("/a.txt", "the task's"),
            write("/b.txt", "the task's"),
            delete("/d.txt"),
            write("/w.txt", "same words"),
        ],
    )
    .await;
    put(&vfs, "/a.txt", "the person's").await;
    vfs.delete("/b.txt").await.unwrap();
    put(&vfs, "/d.txt", "made again").await;
    // The same words, written by somebody else: not the task's.
    put(&vfs, "/w.txt", "same words").await;
    let report = undo(&desk, "t").await;
    assert_eq!(names(&report.changed), ["/w.txt", "/d.txt", "/a.txt"]);
    assert_eq!(names(&report.already), ["/b.txt"]);
    assert!(report.undone.is_empty());
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "the person's");
    assert_eq!(text_of(&vfs, "/d.txt").await.unwrap(), "made again");
    assert_eq!(text_of(&vfs, "/w.txt").await.unwrap(), "same words");
}

#[tokio::test]
async fn guard_a_file_the_person_deleted_after_the_task_wrote_it_is_not_made_again() {
    let (vfs, _) = workspace();
    put(&vfs, "/a.txt", "old").await;
    let desk = desk();
    task(&desk, "t", &vfs, vec![write("/a.txt", "new")]).await;
    vfs.delete("/a.txt").await.unwrap();
    let report = undo(&desk, "t").await;
    assert_eq!(names(&report.changed), ["/a.txt"]);
    assert_eq!(text_of(&vfs, "/a.txt").await, None);
}

#[tokio::test]
async fn guard_two_tasks_of_one_file_keep_each_others_work() {
    let (vfs, _) = workspace();
    put(&vfs, "/a.txt", "original").await;
    let desk = desk();
    task(&desk, "one", &vfs, vec![write("/a.txt", "one")]).await;
    task(&desk, "two", &vfs, vec![write("/a.txt", "two")]).await;
    assert_eq!(names(&undo(&desk, "one").await.changed), ["/a.txt"]);
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "two");
    assert_eq!(names(&undo(&desk, "two").await.undone), ["/a.txt"]);
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "one");
    // The version the second put back is the one the first wrote: its undo goes on from it.
    assert_eq!(names(&undo(&desk, "one").await.undone), ["/a.txt"]);
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "original");
}

#[tokio::test]
async fn guard_an_edit_between_two_writes_leaves_the_file_put_back_in_part() {
    let (vfs, _) = workspace();
    put(&vfs, "/a.txt", "original").await;
    let (_server, mut config) = scripted(
        vec![
            write("/a.txt", "first"),
            ("edit", json!({})),
            write("/a.txt", "second"),
        ],
        Arc::default(),
    )
    .await;
    mount(&mut config, &vfs);
    let between = vfs.clone();
    config.tools.insert(
        "edit".into(),
        define_tool(
            "The person edits.",
            json!({"type": "object"}),
            move |_, _| {
                let vfs = between.clone();
                async move {
                    put(&vfs, "/a.txt", "the person's").await;
                    Ok(json!({}))
                }
            },
        )
        .read_only(true),
    );
    let desk = desk();
    run(config, Some(desk.open("t"))).await;
    let report = undo(&desk, "t").await;
    assert_eq!(names(&report.partly), ["/a.txt"]);
    assert!(report.undone.is_empty() && report.changed.is_empty());
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "the person's");
}

#[tokio::test]
async fn guard_a_write_that_failed_is_never_taken_for_the_tasks() {
    let (vfs, store) = workspace();
    put(&vfs, "/a.txt", "old").await;
    store.puts.store(true, Ordering::SeqCst);
    let desk = desk();
    task(&desk, "t", &vfs, vec![write("/a.txt", "the words")]).await;
    store.puts.store(false, Ordering::SeqCst);
    put(&vfs, "/a.txt", "the words").await;
    let report = undo(&desk, "t").await;
    assert_eq!(report, TaskUndoReport::default(), "nothing was made");
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "the words");
}

#[tokio::test]
async fn guard_a_write_that_reported_an_error_but_holds_its_text_is_put_back() {
    let (vfs, store) = workspace();
    put(&vfs, "/a.txt", "old").await;
    store.torn.store(true, Ordering::SeqCst);
    let desk = desk();
    task(&desk, "t", &vfs, vec![write("/a.txt", "the words")]).await;
    let report = undo(&desk, "t").await;
    assert_eq!(names(&report.undone), ["/a.txt"]);
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "old");
}

#[tokio::test]
async fn guard_a_write_of_an_unknown_outcome_is_told_and_never_undone() {
    let (vfs, store) = workspace();
    put(&vfs, "/a.txt", "old").await;
    store.garbled.store(true, Ordering::SeqCst);
    let desk = desk();
    task(&desk, "t", &vfs, vec![write("/a.txt", "the words")]).await;
    let report = undo(&desk, "t").await;
    assert_eq!(
        render_task_undo(&report),
        "Nothing was put back. Cannot be undone: 1 call (fs_write), of which 1 failed or never answered and may have taken effect."
    );
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "the ");
}

#[tokio::test]
async fn guard_a_deletion_that_failed_is_never_taken_as_made() {
    // Still there: nothing was made. Gone: it may have been the person, so not known.
    for (torn, irreversible) in [(false, 0), (true, 1)] {
        let (vfs, store) = workspace();
        put(&vfs, "/a.txt", "old").await;
        let failing = if torn { &store.torn_dels } else { &store.dels };
        failing.store(true, Ordering::SeqCst);
        let desk = desk();
        task(&desk, "t", &vfs, vec![delete("/a.txt")]).await;
        failing.store(false, Ordering::SeqCst);
        if !torn {
            assert_eq!(text_of(&vfs, "/a.txt").await.as_deref(), Some("old"));
            // The person then does the same by hand: theirs is not taken back.
            assert!(vfs.delete("/a.txt").await.unwrap());
        }
        let report = undo(&desk, "t").await;
        assert!(
            report.undone.is_empty() && report.changed.is_empty(),
            "{report:?}"
        );
        assert_eq!(report.irreversible.len(), irreversible, "torn: {torn}");
        assert_eq!(text_of(&vfs, "/a.txt").await, None, "torn: {torn}");
    }
}

/// A write that fails after another one of the same file: the earlier way back holds as it did.
#[tokio::test]
async fn guard_a_write_not_made_leaves_the_one_before_it_to_be_undone() {
    let (vfs, store) = workspace();
    put(&vfs, "/a.txt", "old").await;
    let desk = desk();
    let journal = desk.open("t");
    let first = vec![write("/a.txt", "one")];
    run_calls(&vfs, journal.clone(), first).await;
    store.puts.store(true, Ordering::SeqCst);
    run_calls(&vfs, journal, vec![write("/a.txt", "two")]).await;
    store.puts.store(false, Ordering::SeqCst);
    let plan = desk.undoable("t", None).unwrap();
    assert_eq!(names(&plan.items), ["/a.txt"]);
    let report = undo(&desk, "t").await;
    assert_eq!(names(&report.undone), ["/a.txt"]);
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "old");
    let undone = desk.undone("t").unwrap();
    assert_eq!((undone.undone, undone.left), (1, 0));
}

/// Writes of one file with nothing between them are one version: they take the room of one,
/// and go back together.
#[tokio::test]
async fn guard_writes_with_nothing_between_are_one_version() {
    let (vfs, _) = workspace();
    put(&vfs, "/a.txt", "old").await;
    let desk = create_undo_desk(TaskUndoOptions {
        max_changes: Some(1),
        max_task_chars: Some(8),
        ..Default::default()
    })
    .unwrap();
    let journal = desk.open("t");
    // Each alone takes six or eight characters: three of them are kept in the room of one.
    run_calls(
        &vfs,
        journal,
        vec![
            write("/a.txt", "one"),
            write("/a.txt", "two"),
            write("/a.txt", "three"),
        ],
    )
    .await;
    let report = undo(&desk, "t").await;
    assert!(report.lost.is_empty(), "{report:?}");
    assert_eq!(names(&report.undone), ["/a.txt"]);
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "old");
    let undone = desk.undone("t").unwrap();
    assert_eq!((undone.undone, undone.left), (1, 0));
}

/// The same words written by somebody else between two writes of the task's: theirs stay.
#[tokio::test]
async fn guard_a_rewrite_by_somebody_else_parts_two_versions() {
    let (vfs, _) = workspace();
    put(&vfs, "/a.txt", "old").await;
    let desk = desk();
    let journal = desk.open("t");
    run_calls(&vfs, journal.clone(), vec![write("/a.txt", "A")]).await;
    put(&vfs, "/a.txt", "A").await;
    run_calls(&vfs, journal, vec![write("/a.txt", "B")]).await;
    let report = undo(&desk, "t").await;
    assert_eq!(names(&report.partly), ["/a.txt"]);
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "A");
}

/// A clock that does not move between two writes: the text still tells them apart.
#[tokio::test]
async fn guard_other_words_written_in_the_same_moment_are_left() {
    let vfs = Arc::new(VirtualFileSystem::new().with_clock(|| 7));
    put(&vfs, "/a.txt", "old").await;
    let desk = desk();
    task(&desk, "t", &vfs, vec![write("/a.txt", "the task's")]).await;
    put(&vfs, "/a.txt", "the person's").await;
    assert_eq!(names(&undo(&desk, "t").await.changed), ["/a.txt"]);
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "the person's");
}

/// A version an undo put back counts as the one it was put back from, and as no other.
#[tokio::test]
async fn guard_a_version_put_back_stands_only_for_the_one_it_was() {
    let (vfs, _) = workspace();
    put(&vfs, "/a.txt", "original").await;
    let desk = desk();
    task(&desk, "one", &vfs, vec![write("/a.txt", "X")]).await;
    task(&desk, "two", &vfs, vec![write("/a.txt", "Y")]).await;
    // What "one" wrote is put back, at a new time.
    assert_eq!(names(&undo(&desk, "two").await.undone), ["/a.txt"]);
    // The person writes the same words: theirs.
    put(&vfs, "/a.txt", "X").await;
    // A third task writes over them, and its undo puts the person's version back.
    task(&desk, "three", &vfs, vec![write("/a.txt", "Z")]).await;
    assert_eq!(names(&undo(&desk, "three").await.undone), ["/a.txt"]);
    assert_eq!(names(&undo(&desk, "one").await.changed), ["/a.txt"]);
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "X");
}

#[tokio::test]
async fn guard_the_same_words_written_after_a_put_back_are_not_the_tasks() {
    let (vfs, _) = workspace();
    put(&vfs, "/a.txt", "original").await;
    let desk = desk();
    task(&desk, "one", &vfs, vec![write("/a.txt", "X")]).await;
    task(&desk, "two", &vfs, vec![write("/a.txt", "Y")]).await;
    assert_eq!(names(&undo(&desk, "two").await.undone), ["/a.txt"]);
    put(&vfs, "/a.txt", "X").await;
    assert_eq!(names(&undo(&desk, "one").await.changed), ["/a.txt"]);
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "X");
}

#[tokio::test]
async fn guard_a_file_that_cannot_be_read_before_has_no_way_back() {
    let (vfs, store) = workspace();
    put(&vfs, "/a.txt", "old").await;
    let desk = desk();
    // The read before the change fails; the write goes through.
    store.gets.store(true, Ordering::SeqCst);
    task(&desk, "t", &vfs, vec![write("/a.txt", "new")]).await;
    let report = undo(&desk, "t").await;
    assert_eq!(names(&report.lost), ["/a.txt"]);
    assert!(report.undone.is_empty());
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "new");
}

/// Two workspaces over `/a.md`: the file tools of `fs_` and of `docs_`.
fn mount_two(config: &mut AgentConfig, one: &Arc<VirtualFileSystem>, two: &Arc<VirtualFileSystem>) {
    mount(config, one);
    let options = FileToolsOptions {
        prefix: "docs_".into(),
        ..Default::default()
    };
    for (name, tool) in create_file_tools(two.clone(), &options) {
        config.tools.insert(name, tool);
    }
}

async fn run_two(
    one: &Arc<VirtualFileSystem>,
    two: &Arc<VirtualFileSystem>,
    journal: Option<TaskUndoJournal>,
    calls: Calls,
) {
    let (_server, mut config) = scripted(calls, Arc::default()).await;
    mount_two(&mut config, one, two);
    run(config, journal).await;
}

fn docs_write(content: &str) -> (&'static str, Value) {
    ("docs_write", json!({"path": "/a.md", "content": content}))
}

#[tokio::test]
async fn guard_one_path_in_two_workspaces_is_two_files() {
    let store = Arc::new(MemoryVfsStore::new());
    let shared = || VirtualFileSystem::new().with_store(store.clone());
    for (how, one, two) in [
        (
            "two stores",
            VirtualFileSystem::new(),
            VirtualFileSystem::new(),
        ),
        (
            "two namespaces of one store",
            shared(),
            shared().with_namespace("docs"),
        ),
    ] {
        let (one, two) = (Arc::new(one), Arc::new(two));
        put(&one, "/a.md", "of the first").await;
        let desk = desk();
        let calls = vec![delete("/a.md"), docs_write("of the second")];
        run_two(&one, &two, Some(desk.open("t")), calls).await;
        let plan = desk.undoable("t", None).unwrap();
        assert_eq!(names(&plan.items), ["/a.md", "/a.md"], "{how}");
        let report = undo(&desk, "t").await;
        assert_eq!(names(&report.undone), ["/a.md", "/a.md"], "{how}");
        assert_eq!(
            text_of(&one, "/a.md").await.as_deref(),
            Some("of the first"),
            "{how}"
        );
        assert_eq!(text_of(&two, "/a.md").await, None, "{how}");
    }
}

/// Two file systems over one store and namespace, each writing after the other by the clock.
fn twice() -> (Arc<VirtualFileSystem>, Arc<VirtualFileSystem>) {
    let store = Arc::new(MemoryVfsStore::new());
    let time = Arc::new(AtomicU64::new(1));
    let one = || {
        let time = time.clone();
        let vfs = VirtualFileSystem::new()
            .with_store(store.clone())
            .with_clock(move || time.fetch_add(1, Ordering::SeqCst));
        Arc::new(vfs)
    };
    (one(), one())
}

#[tokio::test]
async fn guard_one_workspace_reached_twice_is_one_file() {
    let (one, two) = twice();
    put(&one, "/a.md", "old").await;
    let desk = desk();
    let calls = vec![write("/a.md", "new"), docs_write("newer")];
    run_two(&one, &two, Some(desk.open("t")), calls).await;
    let plan = desk.undoable("t", None).unwrap();
    assert_eq!(names(&plan.items), ["/a.md"]);
    assert_eq!(names(&undo(&desk, "t").await.undone), ["/a.md"]);
    assert_eq!(text_of(&one, "/a.md").await.as_deref(), Some("old"));
}

#[tokio::test]
async fn guard_what_was_put_back_through_one_counts_through_the_other() {
    let (one, two) = twice();
    put(&one, "/a.md", "old").await;
    let desk = desk();
    let first = vec![write("/a.md", "first")];
    run_two(&one, &two, Some(desk.open("first")), first).await;
    let second = vec![docs_write("second")];
    run_two(&one, &two, Some(desk.open("second")), second).await;
    assert_eq!(names(&undo(&desk, "second").await.undone), ["/a.md"]);
    // What the second undo put back is still the version the first task left.
    assert_eq!(names(&undo(&desk, "first").await.undone), ["/a.md"]);
    assert_eq!(text_of(&one, "/a.md").await.as_deref(), Some("old"));
}

/// What is known of one version an undo put back stands, whatever other one is put back after it.
#[tokio::test]
async fn guard_a_later_put_back_leaves_what_an_earlier_one_knew() {
    let (vfs, _) = twice();
    put(&vfs, "/a.md", "v0").await;
    let desk = desk();
    for (id, text) in [("a", "v1"), ("b", "v2")] {
        task(&desk, id, &vfs, vec![write("/a.md", text)]).await;
    }
    assert_eq!(names(&undo(&desk, "b").await.undone), ["/a.md"]);
    for (id, text) in [("c", "v3"), ("d", "v4")] {
        task(&desk, id, &vfs, vec![write("/a.md", text)]).await;
    }
    for id in ["d", "c", "a"] {
        let report = undo(&desk, id).await;
        assert_eq!(names(&report.undone), ["/a.md"], "{id}: {report:?}");
    }
    assert_eq!(text_of(&vfs, "/a.md").await.as_deref(), Some("v0"));
}

/// A store object of its own over somebody else's files.
struct Over(Arc<dyn VfsStore>);

impl VfsStore for Over {
    fn get(&self, key: &str) -> BoxFuture<'_, dudko_agent::Result<Option<VirtualFile>>> {
        self.0.get(key)
    }
    fn put(&self, key: &str, file: VirtualFile) -> BoxFuture<'_, dudko_agent::Result<()>> {
        self.0.put(key, file)
    }
    fn delete(&self, key: &str) -> BoxFuture<'_, dudko_agent::Result<()>> {
        self.0.delete(key)
    }
    fn all(&self, prefix: &str) -> BoxFuture<'_, dudko_agent::Result<Vec<VirtualFile>>> {
        self.0.all(prefix)
    }
}

/// Two file systems over the same files that nothing tells to be one, so two workspaces: a store
/// object each, as where a host makes its store for every run.
fn two_ways() -> (Arc<VirtualFileSystem>, Arc<VirtualFileSystem>) {
    let backing: Arc<dyn VfsStore> = Arc::new(MemoryVfsStore::new());
    let time = Arc::new(AtomicU64::new(1));
    let one = || {
        let time = time.clone();
        let vfs = VirtualFileSystem::new()
            .with_store(Arc::new(Over(backing.clone())))
            .with_clock(move || time.fetch_add(1, Ordering::SeqCst));
        Arc::new(vfs)
    };
    (one(), one())
}

#[tokio::test]
async fn guard_a_file_written_through_two_stores_goes_back_in_part_and_says_so() {
    let (one, two) = two_ways();
    put(&one, "/a.md", "v0").await;
    let desk = desk();
    let calls = vec![write("/a.md", "v1"), docs_write("v2")];
    run_two(&one, &two, Some(desk.open("t")), calls).await;
    // Nor does the plan offer it whole, or twice.
    let plan = desk.undoable("t", None).unwrap();
    assert_eq!(names(&plan.partly), ["/a.md"], "{plan:?}");
    assert!(plan.items.is_empty(), "{plan:?}");
    let report = undo(&desk, "t").await;
    // The later change goes back. What put it back was the other workspace's doing, as far as the
    // earlier one can tell: it is left.
    assert_eq!(text_of(&one, "/a.md").await.as_deref(), Some("v1"));
    assert_eq!(names(&report.partly), ["/a.md"], "{report:?}");
    assert!(
        report.undone.is_empty() && report.changed.is_empty(),
        "{report:?}"
    );
}

/// A task writes `v1` through one and `v2` through the other, the person writing `between` before
/// the second write and `after` after it.
async fn written_through_both(
    between: Option<&str>,
    after: Option<&str>,
) -> (TaskUndoReport, Option<String>) {
    let (one, two) = two_ways();
    put(&one, "/a.md", "v0").await;
    let desk = desk();
    let journal = desk.open("t");
    let first = vec![write("/a.md", "v1")];
    run_two(&one, &two, Some(journal.clone()), first).await;
    if let Some(text) = between {
        put(&one, "/a.md", text).await;
    }
    run_two(&one, &two, Some(journal), vec![docs_write("v2")]).await;
    if let Some(text) = after {
        put(&one, "/a.md", text).await;
    }
    let report = undo(&desk, "t").await;
    (report, text_of(&one, "/a.md").await)
}

#[tokio::test]
async fn guard_a_path_not_all_of_which_went_back_is_named_once_as_in_part() {
    let (report, left) = written_through_both(Some("by the person"), None).await;
    assert_eq!(left.as_deref(), Some("by the person"));
    assert_eq!(names(&report.partly), ["/a.md"], "{report:?}");
    assert!(
        report.undone.is_empty() && report.already.is_empty() && report.changed.is_empty(),
        "{report:?}"
    );
}

#[tokio::test]
async fn guard_nothing_is_said_to_be_as_before_where_the_file_is_not() {
    // The text between the task's two writes: as it was before the second, not before the task.
    let (report, left) = written_through_both(None, Some("v1")).await;
    assert_eq!(left.as_deref(), Some("v1"));
    assert_eq!(names(&report.changed), ["/a.md"], "{report:?}");
    assert!(
        report.undone.is_empty() && report.already.is_empty() && report.partly.is_empty(),
        "{report:?}"
    );
}

#[tokio::test]
async fn guard_a_plan_offers_what_goes_back_in_part_as_that() {
    // The task creates the file, then writes over what the person put there: taking back the
    // creation takes the deletion, which is refused.
    let (vfs, _) = workspace();
    let desk = desk();
    let journal = desk.open("t");
    run_calls(&vfs, journal.clone(), vec![write("/n.md", "one")]).await;
    put(&vfs, "/n.md", "by the person").await;
    run_calls(&vfs, journal, vec![write("/n.md", "two")]).await;
    let denies: UndoDenies = Arc::new(|tool| tool == "fs_delete");
    let plan = desk.undoable("t", Some(&denies)).unwrap();
    assert_eq!(names(&plan.partly), ["/n.md"], "{plan:?}");
    assert!(
        plan.items.is_empty() && plan.denied.is_empty() && plan.lost.is_empty(),
        "{plan:?}"
    );
    assert_eq!(plan.tools, ["fs_write"]);
}

#[tokio::test]
async fn guard_a_path_not_kept_under_one_identity_is_not_offered_whole_under_another() {
    let (one, two) = two_ways();
    let desk = create_undo_desk(TaskUndoOptions {
        max_task_chars: Some(20),
        ..Default::default()
    })
    .unwrap();
    // A small version under one identity, one too long to keep under the other.
    let calls = vec![docs_write("y"), write("/a.md", &"x".repeat(30))];
    run_two(&one, &two, Some(desk.open("t")), calls).await;
    let plan = desk.undoable("t", None).unwrap();
    assert_eq!(names(&plan.partly), ["/a.md"], "{plan:?}");
    assert!(plan.items.is_empty() && plan.lost.is_empty(), "{plan:?}");
    // Two files of one path, in two stores, one not kept and one put back: reported as in part.
    let (one, _) = workspace();
    let (two, _) = workspace();
    let calls = vec![write("/a.md", &"x".repeat(30)), docs_write("y")];
    run_two(&one, &two, Some(desk.open("u")), calls).await;
    let report = undo(&desk, "u").await;
    assert_eq!(names(&report.partly), ["/a.md"], "{report:?}");
    assert!(
        report.undone.is_empty() && report.lost.is_empty(),
        "{report:?}"
    );
}

#[tokio::test]
async fn guard_a_file_that_stays_is_named_in_one_list_only() {
    let (one, two) = two_ways();
    let desk = create_undo_desk(TaskUndoOptions {
        max_task_chars: Some(20),
        ..Default::default()
    })
    .unwrap();
    let calls = vec![docs_write("y"), write("/a.md", &"x".repeat(30))];
    run_two(&one, &two, Some(desk.open("t")), calls).await;
    // Refused under one identity and not kept under the other.
    let denies: UndoDenies = Arc::new(|_| true);
    let plan = desk.undoable("t", Some(&denies)).unwrap();
    assert_eq!(names(&plan.denied), ["/a.md"], "{plan:?}");
    assert!(plan.lost.is_empty() && plan.partly.is_empty(), "{plan:?}");
    // Changed under one and not kept under the other.
    put(&one, "/a.md", "by the person").await;
    let report = undo(&desk, "t").await;
    assert_eq!(names(&report.changed), ["/a.md"], "{report:?}");
    assert!(report.lost.is_empty(), "{report:?}");
}

#[tokio::test]
async fn a_change_under_one_store_is_left_as_changed_once_a_later_task_was_undone_under_another() {
    let (one, two) = two_ways();
    put(&one, "/a.md", "v0").await;
    let desk = desk();
    run_two(&one, &two, Some(desk.open("a")), vec![write("/a.md", "v1")]).await;
    run_two(&one, &two, Some(desk.open("b")), vec![docs_write("v2")]).await;
    assert_eq!(names(&undo(&desk, "b").await.undone), ["/a.md"]);
    let report = undo(&desk, "a").await;
    assert_eq!(names(&report.changed), ["/a.md"], "{report:?}");
    assert!(report.partly.is_empty(), "{report:?}");
    assert_eq!(text_of(&one, "/a.md").await.as_deref(), Some("v1"));
}

/// Two file systems that cannot be one: two memory stores, and two namespaces of one.
fn apart() -> [(&'static str, Arc<VirtualFileSystem>, Arc<VirtualFileSystem>); 2] {
    let store = Arc::new(MemoryVfsStore::new());
    let shared = || VirtualFileSystem::new().with_store(store.clone());
    [
        (
            "two stores",
            Arc::new(VirtualFileSystem::new()),
            Arc::new(VirtualFileSystem::new()),
        ),
        (
            "two namespaces of one store",
            Arc::new(shared()),
            Arc::new(shared().with_namespace("docs")),
        ),
    ]
}

#[tokio::test]
async fn guard_two_files_that_cannot_be_one_are_each_told() {
    for (how, one, two) in apart() {
        put(&one, "/a.md", "v0").await;
        let desk = desk();
        let calls = vec![write("/a.md", "v1"), docs_write("of the second")];
        run_two(&one, &two, Some(desk.open("t")), calls).await;
        put(&two, "/a.md", "by the person").await;
        let report = undo(&desk, "t").await;
        assert_eq!(names(&report.undone), ["/a.md"], "{how}: {report:?}");
        assert_eq!(names(&report.changed), ["/a.md"], "{how}: {report:?}");
        assert!(report.partly.is_empty(), "{how}: {report:?}");
        assert_eq!(text_of(&one, "/a.md").await.as_deref(), Some("v0"), "{how}");
    }
    // Nor is one of them that is not kept a part of what the other offers.
    for (how, one, two) in apart() {
        let desk = create_undo_desk(TaskUndoOptions {
            max_task_chars: Some(20),
            ..Default::default()
        })
        .unwrap();
        let calls = vec![write("/a.md", &"x".repeat(30)), docs_write("y")];
        run_two(&one, &two, Some(desk.open("t")), calls).await;
        let plan = desk.undoable("t", None).unwrap();
        assert_eq!(names(&plan.items), ["/a.md"], "{how}: {plan:?}");
        assert_eq!(names(&plan.lost), ["/a.md"], "{how}: {plan:?}");
        assert!(plan.partly.is_empty(), "{how}: {plan:?}");
    }
}

/// Nothing is known of a store of the host's own, or of a file it could not read: it may be the
/// same file, and nothing is said to be as before the task where that one stays.
#[tokio::test]
async fn guard_a_file_of_a_store_nothing_is_known_of_may_be_any_other() {
    // Through a memory store itself, and through a store object over it.
    let backing = Arc::new(MemoryVfsStore::new());
    let one = Arc::new(VirtualFileSystem::new().with_store(backing.clone()));
    let two = VirtualFileSystem::new().with_store(Arc::new(Over(backing)));
    let two = Arc::new(two);
    put(&one, "/a.md", "v0").await;
    let shared = desk();
    let calls = vec![write("/a.md", "v1"), docs_write("v2")];
    run_two(&one, &two, Some(shared.open("t")), calls).await;
    let report = undo(&shared, "t").await;
    assert_eq!(names(&report.partly), ["/a.md"], "{report:?}");
    assert!(
        report.undone.is_empty() && report.changed.is_empty(),
        "{report:?}"
    );
    // A version not read beforehand is of its workspace too.
    let (one, store) = workspace();
    let (two, _) = workspace();
    store.gets.store(true, Ordering::SeqCst);
    let desk = desk();
    let calls = vec![write("/a.md", "y"), docs_write("z")];
    run_two(&one, &two, Some(desk.open("t")), calls).await;
    let plan = desk.undoable("t", None).unwrap();
    assert_eq!(names(&plan.partly), ["/a.md"], "{plan:?}");
    assert!(plan.items.is_empty() && plan.lost.is_empty(), "{plan:?}");
}

#[tokio::test]
async fn guard_as_before_is_not_final_where_a_later_task_may_have_reached_the_file_another_way() {
    let (one, two) = two_ways();
    put(&one, "/a.md", "v0").await;
    let shared = desk();
    let first = vec![write("/a.md", "v1")];
    run_two(&one, &two, Some(shared.open("first")), first).await;
    let second = vec![docs_write("v0")];
    run_two(&one, &two, Some(shared.open("second")), second).await;
    // It looks as before the first task only because of the second one.
    let report = undo(&shared, "first").await;
    assert_eq!(names(&report.changed), ["/a.md"], "{report:?}");
    assert!(report.already.is_empty(), "{report:?}");
    // A later task's file that cannot be this one holds nothing.
    let (one, two) = (
        Arc::new(VirtualFileSystem::new()),
        Arc::new(VirtualFileSystem::new()),
    );
    put(&one, "/a.md", "v0").await;
    let desk = desk();
    let first = vec![write("/a.md", "v1")];
    run_two(&one, &two, Some(desk.open("first")), first).await;
    put(&one, "/a.md", "v0").await;
    let second = vec![docs_write("of the second")];
    run_two(&one, &two, Some(desk.open("second")), second).await;
    assert_eq!(names(&undo(&desk, "first").await.already), ["/a.md"]);
}

#[tokio::test]
async fn guard_a_file_once_unreadable_before_a_write_is_offered_no_way_back() {
    let (vfs, store) = workspace();
    let desk = desk();
    store.gets.store(true, Ordering::SeqCst);
    task(
        &desk,
        "t",
        &vfs,
        vec![write("/a.txt", "first"), write("/a.txt", "second")],
    )
    .await;
    let report = undo(&desk, "t").await;
    assert!(report.undone.is_empty(), "{report:?}");
    assert_eq!(names(&report.lost), ["/a.txt"]);
    assert_eq!(text_of(&vfs, "/a.txt").await.as_deref(), Some("second"));
}

/// Changes of one file made with no journal, through two sets of tools, do not wait for each
/// other: not where nothing watches the workspace, as without the feature, and not where a journal
/// holds a way back there, as only a change kept for an undo is made alone.
#[tokio::test]
async fn guard_with_no_journal_a_write_that_hangs_holds_up_no_other() {
    for watched in [false, true] {
        let (vfs, store) = workspace();
        let desk = desk();
        if watched {
            task(&desk, "t", &vfs, vec![write("/a.md", "kept")]).await;
        }
        let (server, mut config) = scripted(vec![write("/a.md", "stuck")], Arc::default()).await;
        mount(&mut config, &vfs);
        store.hold.store(true, Ordering::SeqCst);
        let stuck = tokio::spawn(run(config, None));
        store.held.notified().await;
        let other = vec![docs_write("other")];
        let done = tokio::time::timeout(Duration::from_secs(10), run_two(&vfs, &vfs, None, other));
        done.await.expect("the other write waited");
        assert_eq!(text_of(&vfs, "/a.md").await.as_deref(), Some("other"));
        assert!(!server.requests().is_empty());
        stuck.abort();
    }
}

#[tokio::test]
async fn guard_no_path_leaves_the_workspace() {
    let (vfs, _) = workspace();
    let desk = desk();
    task(
        &desk,
        "t",
        &vfs,
        vec![
            write("/docs/../a.txt", "inside"),
            write("/../outside.txt", "no"),
            write("docs/../../outside.txt", "no"),
            delete("/../a.txt"),
        ],
    )
    .await;
    let plan = desk.undoable("t", None).unwrap();
    assert_eq!(names(&plan.items), ["/a.txt"]);
    assert_eq!(names(&undo(&desk, "t").await.undone), ["/a.txt"]);
    assert!(vfs.list("/").await.unwrap().is_empty());
}

#[tokio::test]
async fn guard_a_deletion_of_nothing_is_nothing() {
    let (vfs, _) = workspace();
    let desk = desk();
    task(&desk, "t", &vfs, vec![delete("/none.txt")]).await;
    let report = undo(&desk, "t").await;
    assert_eq!(
        render_task_undo(&report),
        "Nothing was put back: there is nothing to put back."
    );
    assert!(desk.undone("t").is_none());
}

/// Allowed as undoable, and by the time it runs there is nothing to delete and no way back to
/// keep: the answer is that nothing was deleted, not a refusal.
#[tokio::test]
async fn guard_a_deletion_of_nothing_is_never_refused_for_want_of_a_way_back() {
    let (vfs, _) = workspace();
    put(&vfs, "/a.txt", "old").await;
    let (_server, mut config) = scripted(vec![delete("/a.txt")], Arc::default()).await;
    mount(&mut config, &vfs);
    let desk = desk();
    let (files, forgetting) = (vfs.clone(), desk.clone());
    let asked = asks(&mut config, true, move |_| {
        assert!(futures::executor::block_on(files.delete("/a.txt")).unwrap());
        forgetting.forget_undo(Some("t"));
    });
    let (_, events) = run(config, Some(desk.open("t"))).await;
    assert_eq!(*asked.lock().unwrap(), [("fs_delete".to_string(), true)]);
    let results = of(&events, "step.tool-result");
    assert!(
        results[0].to_string().contains(r#""deleted":false"#),
        "{results:?}"
    );
}

#[tokio::test]
async fn guard_without_a_journal_nothing_is_kept_and_nothing_a_model_reads_differs() {
    let mut seen: Vec<(Vec<Value>, Vec<Value>)> = vec![];
    let desk = desk();
    for journal in [None, Some(desk.open("t"))] {
        let (vfs, _) = workspace();
        let (server, mut config) = scripted(
            vec![write("/a.txt", "new"), ("save_skill", lesson("a-lesson"))],
            Arc::default(),
        )
        .await;
        mount(&mut config, &vfs);
        config.learning = Some(LearningConfig::default());
        let (_, events) = run(config, journal).await;
        let bodies = server.requests().into_iter().map(|r| r.body).collect();
        let kinds = events.iter().map(|e| e["type"].clone()).collect();
        seen.push((bodies, kinds));
    }
    assert_eq!(seen[0], seen[1]);
    assert!(!seen[0].0.iter().any(|b| b.to_string().contains("undo")));
    assert!(desk.undoable("never-opened", None).is_none());
    assert!(desk.undo("never-opened", None, None).await.is_none());
}

/// A write that hangs in one store holds up nothing of another, whatever the paths and the
/// namespaces are: not a write of a task that keeps an undo, not that undo, and not a write with
/// no journal behind them.
#[tokio::test]
async fn guard_a_store_that_hangs_holds_up_no_other_store() {
    for hung_is_kept in [false, true] {
        let (a, store) = workspace();
        let (b, _) = workspace();
        let (c, _) = workspace();
        put(&b, "/report.md", "old").await;
        let desk = desk();
        let (_server_a, mut config) =
            scripted(vec![write("/report.md", "of a")], Arc::default()).await;
        mount(&mut config, &a);
        store.hold.store(true, Ordering::SeqCst);
        let journal = hung_is_kept.then(|| desk.open("a"));
        let stuck = tokio::spawn(run(config, journal));
        store.held.notified().await;

        let (server_b, mut config) =
            scripted(vec![write("/report.md", "of b")], Arc::default()).await;
        mount(&mut config, &b);
        let kept = tokio::spawn(run(config, Some(desk.open("b"))));
        // Its change has been made, or is waiting for a turn.
        while server_b.requests().is_empty() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        tokio::time::sleep(Duration::from_millis(200)).await;

        let (_server_c, mut config) =
            scripted(vec![write("/report.md", "of c")], Arc::default()).await;
        mount(&mut config, &c);
        let within = Duration::from_secs(10);
        tokio::time::timeout(within, run(config, None))
            .await
            .expect("a write with no journal waited");
        assert_eq!(text_of(&c, "/report.md").await.as_deref(), Some("of c"));
        tokio::time::timeout(within, kept)
            .await
            .expect("a kept write waited")
            .unwrap();
        let report = tokio::time::timeout(within, undo(&desk, "b"))
            .await
            .expect("an undo waited");
        assert_eq!(names(&report.undone), ["/report.md"]);
        assert_eq!(text_of(&b, "/report.md").await.as_deref(), Some("old"));
        stuck.abort();
    }
}

/// What an undo remembers of a version it put back is its own workspace's: another, whose clock
/// says the same times, keeps what the person wrote again.
#[tokio::test]
async fn guard_what_was_put_back_in_one_workspace_says_nothing_of_another() {
    let (a, _) = workspace();
    let (b, _) = workspace();
    let desk = desk();
    put(&a, "/a.md", "old").await;
    task(&desk, "first", &a, vec![write("/a.md", "same")]).await;
    task(&desk, "second", &a, vec![write("/a.md", "more")]).await;
    assert_eq!(names(&undo(&desk, "second").await.undone), ["/a.md"]);

    put(&b, "/a.md", "old").await;
    task(&desk, "b", &b, vec![write("/a.md", "same")]).await;
    // By the clock, what the first workspace had put back.
    put(&b, "/a.md", "other").await;
    put(&b, "/a.md", "same").await;
    let report = undo(&desk, "b").await;
    assert_eq!(names(&report.changed), ["/a.md"], "{report:?}");
    assert_eq!(text_of(&b, "/a.md").await.as_deref(), Some("same"));
}

/// The desk is let go while an undo of it goes on and nobody waits for the answer any more: the
/// undo is still carried out to its end.
#[tokio::test]
async fn guard_an_undo_is_carried_out_when_the_desk_is_let_go() {
    let (vfs, store) = workspace();
    put(&vfs, "/a.txt", "old").await;
    put(&vfs, "/b.txt", "old").await;
    let desk = desk();
    let calls = vec![write("/a.txt", "new"), write("/b.txt", "new")];
    task(&desk, "t", &vfs, calls).await;
    // The first thing put back hangs in the store.
    store.hold.store(true, Ordering::SeqCst);
    {
        let undoing = desk.undo("t", None, None);
        tokio::pin!(undoing);
        tokio::select! {
            _ = &mut undoing => panic!("the store holds it"),
            _ = store.held.notified() => {}
        }
    }
    drop(desk);
    store.go.notify_one();
    let back = async {
        while text_of(&vfs, "/a.txt").await.as_deref() != Some("old")
            || text_of(&vfs, "/b.txt").await.as_deref() != Some("old")
        {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    };
    tokio::time::timeout(Duration::from_secs(10), back)
        .await
        .expect("both are put back");
}

/// A rule of the host's that panics refuses what it was asked about, and leaves nothing broken.
#[tokio::test]
async fn guard_a_rule_that_panics_refuses_and_breaks_nothing() {
    let (vfs, _) = workspace();
    put(&vfs, "/a.txt", "old").await;
    let desk = desk();
    task(&desk, "t", &vfs, vec![write("/a.txt", "new")]).await;
    let denies: UndoDenies = Arc::new(|_| panic!("the host's rules"));
    let plan = desk.undoable("t", Some(&denies)).unwrap();
    assert_eq!(names(&plan.denied), ["/a.txt"], "{plan:?}");
    let report = desk
        .undo("t", None, Some(&denies))
        .await
        .expect("an answer");
    assert_eq!(names(&report.denied), ["/a.txt"], "{report:?}");
    assert_eq!(names(&undo(&desk, "t").await.undone), ["/a.txt"]);
}

#[tokio::test]
async fn guard_the_saved_versions_go_nowhere() {
    let (vfs, _) = workspace();
    put(&vfs, "/a.txt", "MARKER-OF-THE-OLD-TEXT").await;
    let desk = desk();
    let (server, mut config) = scripted(vec![write("/a.txt", "new")], Arc::default()).await;
    mount(&mut config, &vfs);
    let (result, events) = run(config, Some(desk.open("t"))).await;
    let plan = desk.undoable("t", None).unwrap();
    let report = undo(&desk, "t").await;
    assert_eq!(names(&report.undone), ["/a.txt"]);
    let everything = format!(
        "{}{}{:?}{:?}{}{}{:?}",
        Value::Array(events),
        server
            .requests()
            .iter()
            .map(|r| r.body.to_string())
            .collect::<String>(),
        result.trace,
        result.action_record,
        serde_json::to_string(&plan).unwrap(),
        serde_json::to_string(&report).unwrap(),
        desk,
    );
    assert!(!everything.contains("MARKER-OF-THE-OLD-TEXT"));
}

#[tokio::test]
async fn guard_a_running_task_is_stopped_before_it_is_undone() {
    let (vfs, _) = workspace();
    put(&vfs, "/a.txt", "old").await;
    let hang = Arc::new(AtomicBool::new(true));
    let (server, mut config) = scripted(vec![write("/a.txt", "new")], hang).await;
    mount(&mut config, &vfs);
    let desk = desk();
    let journal = desk.open("t");
    let host = CancellationToken::new();
    let running = tokio::spawn(run_with(
        config,
        RunOptions {
            undo: Some(journal),
            cancel: Some(host.clone()),
            ..Default::default()
        },
    ));
    while server.requests().len() < 2 {
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    let report = tokio::time::timeout(Duration::from_secs(5), undo(&desk, "t"))
        .await
        .expect("the undo stops the run itself");
    assert_eq!(names(&report.undone), ["/a.txt"]);
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "old");
    let (result, _) = running.await.unwrap();
    assert!(result.stopped);
    assert!(!host.is_cancelled(), "the host's token is its own");

    // And it does not go on.
    let (_server, mut config) = scripted(vec![write("/a.txt", "again")], Arc::default()).await;
    mount(&mut config, &vfs);
    let (result, _) = run(config, Some(desk.open("x"))).await;
    assert!(!result.stopped);
    put(&vfs, "/a.txt", "old").await;
    let journal = desk.open("u");
    undo(&desk, "u").await;
    let (_server, mut config) = scripted(vec![write("/a.txt", "again")], Arc::default()).await;
    mount(&mut config, &vfs);
    let (result, _) = run(config, Some(journal)).await;
    assert!(result.stopped);
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "old");
}

/// A change made while an undo puts the file back comes after it: the undo never writes over it.
#[tokio::test]
async fn guard_a_change_made_while_the_file_is_put_back_comes_after_it() {
    let calls = || {
        vec![
            write("/a.txt", "theirs"),
            delete("/a.txt"),
            #[cfg(feature = "sandbox")]
            (
                "run_js",
                json!({"code": "await fs.writeFile('/a.txt', 'theirs'); 1"}),
            ),
        ]
    };
    let cases = calls()
        .into_iter()
        .zip([Some("theirs"), None, Some("theirs")]);
    let through = ["the same", "another over the store"];
    for ((call, left), how) in cases.flat_map(|case| through.map(|how| (case.clone(), how))) {
        let (vfs, store) = workspace();
        put(&vfs, "/a.txt", "old").await;
        let desk = desk();
        task(&desk, "t", &vfs, vec![write("/a.txt", "new")]).await;
        let (server, mut config) = scripted(vec![call.clone()], Arc::default()).await;
        let reached = if how == "the same" {
            vfs.clone()
        } else {
            let time = AtomicU64::new(1000);
            let second = VirtualFileSystem::new()
                .with_store(store.clone())
                .with_clock(move || time.fetch_add(1, Ordering::SeqCst));
            Arc::new(second)
        };
        mount(&mut config, &reached);
        #[cfg(feature = "sandbox")]
        {
            config.sandbox = Some(Default::default());
        }
        store.hold.store(true, Ordering::SeqCst);
        let undoing = {
            let desk = desk.clone();
            tokio::spawn(async move { undo(&desk, "t").await })
        };
        store.held.notified().await;
        let other = tokio::spawn(run(config, None));
        // The other run reaches its change, which has to wait for the file's turn.
        while server.requests().is_empty() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        tokio::time::sleep(Duration::from_millis(300)).await;
        store.go.notify_one();
        assert_eq!(names(&undoing.await.unwrap().undone), ["/a.txt"]);
        other.await.unwrap();
        assert_eq!(
            text_of(&vfs, "/a.txt").await.as_deref(),
            left,
            "{call:?}, {how}"
        );
    }
}

/// An undo waits for a change of the file that is going, one with no journal too.
#[tokio::test]
async fn guard_an_undo_waits_for_a_write_that_is_going() {
    let (vfs, store) = workspace();
    put(&vfs, "/a.txt", "old").await;
    let desk = desk();
    task(&desk, "t", &vfs, vec![write("/a.txt", "new")]).await;
    let (_server, mut config) = scripted(vec![write("/a.txt", "theirs")], Arc::default()).await;
    mount(&mut config, &vfs);
    store.hold.store(true, Ordering::SeqCst);
    let going = tokio::spawn(run(config, None));
    store.held.notified().await;
    let undoing = desk.undo("t", None, None);
    tokio::pin!(undoing);
    let early = tokio::time::timeout(Duration::from_millis(300), &mut undoing).await;
    assert!(early.is_err(), "the undo did not wait: {early:?}");
    store.go.notify_one();
    going.await.unwrap();
    // The write came first: the file is not as the task left it.
    let report = undoing.await.expect("the task");
    assert_eq!(names(&report.changed), ["/a.txt"], "{report:?}");
    assert_eq!(text_of(&vfs, "/a.txt").await.as_deref(), Some("theirs"));
}

/// Two changes of one file kept for an undo run one after the other: each reads the version the
/// one before it left.
#[tokio::test]
async fn guard_two_changes_kept_for_an_undo_wait_for_each_other() {
    let script = || {
        (
            "run_js",
            json!({"code": "await fs.writeFile('/a.md', 'program'); 1"}),
        )
    };
    let docs_delete = || ("docs_delete", json!({"path": "/a.md"}));
    let mut pairs = vec![
        (write("/a.md", "one"), docs_write("two")),
        (delete("/a.md"), docs_delete()),
    ];
    if cfg!(feature = "sandbox") {
        pairs.push((script(), script()));
    }
    for (first, second) in pairs {
        let (vfs, store) = workspace();
        put(&vfs, "/a.md", "old").await;
        let desk = desk();
        let journal = desk.open("t");
        let start = async |call: (&'static str, Value)| {
            let (server, mut config) = scripted(vec![call], Arc::default()).await;
            mount_two(&mut config, &vfs, &vfs);
            #[cfg(feature = "sandbox")]
            {
                config.sandbox = Some(Default::default());
            }
            (server, tokio::spawn(run(config, Some(journal.clone()))))
        };
        store.hold.store(true, Ordering::SeqCst);
        let (_held_server, held) = start(first.clone()).await;
        store.held.notified().await;
        let (server, other) = start(second).await;
        while server.requests().is_empty() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        tokio::time::sleep(Duration::from_millis(300)).await;
        store.go.notify_one();
        held.await.unwrap();
        other.await.unwrap();
        let report = undo(&desk, "t").await;
        assert_eq!(names(&report.undone), ["/a.md"], "{first:?}");
        assert!(report.partly.is_empty(), "{first:?}: {report:?}");
        assert_eq!(
            text_of(&vfs, "/a.md").await.as_deref(),
            Some("old"),
            "{first:?}"
        );
        // The second deletion found nothing to delete: one change, not two.
        if first.0 == "fs_delete" {
            assert_eq!(report.before, 0);
            assert!(report.already.is_empty(), "{report:?}");
            let found = server.requests()[1].body.to_string();
            assert!(found.contains("\\\"deleted\\\":false"), "{found}");
        }
    }
}

// ── tools of the host's ──

fn host_tool(fails: bool) -> AgentTool {
    define_tool(
        "Send something.",
        json!({"type": "object"}),
        move |_, _| async move {
            if fails {
                Err(Error::msg("the server said no"))
            } else {
                Ok(json!({"sent": true}))
            }
        },
    )
}

#[tokio::test]
async fn guard_a_call_of_an_unmarked_tool_is_counted_as_one_that_cannot_be_undone() {
    let (_server, mut config) = scripted(
        vec![
            ("send", json!({})),
            ("boom", json!({})),
            ("peek", json!({})),
        ],
        Arc::default(),
    )
    .await;
    config.tools.insert("send".into(), host_tool(false));
    config.tools.insert("boom".into(), host_tool(true));
    config
        .tools
        .insert("peek".into(), host_tool(false).read_only(true));
    let desk = desk();
    run(config, Some(desk.open("t"))).await;
    let report = undo(&desk, "t").await;
    assert_eq!(
        render_task_undo(&report),
        "Nothing was put back. Cannot be undone: 2 calls (send, boom), of which 1 failed or never answered and may have taken effect."
    );
    assert!(desk.undone("t").is_none(), "nothing was put back");
}

#[tokio::test]
async fn guard_a_tool_of_the_hosts_records_what_it_changes() {
    let board = Arc::new(Mutex::new(vec!["the person's card".to_string()]));
    let (_server, mut config) = scripted(
        vec![("add_card", json!({"title": "the task's"}))],
        Arc::default(),
    )
    .await;
    let cards = board.clone();
    let add = define_tool(
        "Add a card.",
        json!({"type": "object", "properties": {"title": {"type": "string"}}}),
        move |input: Value, ctx| {
            let cards = cards.clone();
            async move {
                let title = input["title"].as_str().unwrap_or_default().to_string();
                if let Some(undo) = tool_undo_of(&ctx) {
                    let (cards, title) = (cards.clone(), title.clone());
                    undo.record(UndoableChange::new(
                        TaskUndoKind::Action,
                        title.clone(),
                        title.len(),
                        move |_gave_up| {
                            let (cards, title) = (cards.clone(), title.clone());
                            async move {
                                cards.lock().unwrap().retain(|c| *c != title);
                                Ok(UndoOutcome::Undone)
                            }
                        },
                    ))?;
                }
                cards.lock().unwrap().push(title);
                Ok(json!({}))
            }
        },
    );
    config
        .tools
        .insert("add_card".into(), with_undo(add, |_, _| async { true }));
    let asked = asks(&mut config, true, |_| {});
    let desk = desk();
    run(config, Some(desk.open("t"))).await;
    assert_eq!(*asked.lock().unwrap(), [("add_card".to_string(), true)]);
    assert_eq!(board.lock().unwrap().len(), 2);
    let report = undo(&desk, "t").await;
    assert_eq!(names(&report.undone), ["the task's"]);
    assert_eq!(*board.lock().unwrap(), ["the person's card"]);
}

// ── consent ──

#[tokio::test]
async fn guard_a_request_says_undoable_only_when_the_call_can_be() {
    let calls = || {
        vec![
            write("/a.txt", "short"),
            write("/big.txt", "far too long for the journal"),
            delete("/big-before.txt"),
            ("send", json!({})),
        ]
    };
    for (with_journal, expected) in [(true, [true, false, false, false]), (false, [false; 4])] {
        let (vfs, _) = workspace();
        put(&vfs, "/big-before.txt", "a file too long to keep").await;
        let (_server, mut config) = scripted(calls(), Arc::default()).await;
        mount(&mut config, &vfs);
        config.tools.insert("send".into(), host_tool(false));
        let asked = asks(&mut config, true, |_| {});
        let desk = create_undo_desk(TaskUndoOptions {
            max_task_chars: Some(12),
            ..Default::default()
        })
        .unwrap();
        let (_, events) = run(config, with_journal.then(|| desk.open("t"))).await;
        let said: Vec<bool> = asked.lock().unwrap().iter().map(|a| a.1).collect();
        assert_eq!(said, expected, "journal: {with_journal}");
        let told: Vec<bool> = of(&events, "tool.approval-requested")
            .iter()
            .map(|e| match e.get("undoable") {
                Some(v) => {
                    assert_eq!(v, &json!(true), "only a clear yes is said");
                    true
                }
                None => false,
            })
            .collect();
        assert_eq!(told, expected);
    }
}

/// A thing with a version that was let go - past the count of changes, or too large - is not
/// called undoable again, also where there is room, and the report says which.
#[tokio::test]
async fn guard_a_thing_whose_version_was_let_go_is_not_called_undoable_again() {
    let (vfs, _) = workspace();
    let long = "far too long for the journal";
    let (_server, mut config) = scripted(
        vec![
            write("/b.txt", "1"),
            write("/c.txt", "1"),
            // Past the two changes it keeps.
            write("/a.txt", "1"),
            // Too large: the version it had goes too, which frees the room of one.
            write("/c.txt", long),
            write("/a.txt", "2"),
            write("/d.txt", "1"),
        ],
        Arc::default(),
    )
    .await;
    config.max_steps_per_task = Some(8);
    mount(&mut config, &vfs);
    let asked = asks(&mut config, true, |_| {});
    let desk = create_undo_desk(TaskUndoOptions {
        max_changes: Some(2),
        max_task_chars: Some(12),
        ..Default::default()
    })
    .unwrap();
    run(config, Some(desk.open("t"))).await;
    let said: Vec<bool> = asked.lock().unwrap().iter().map(|a| a.1).collect();
    assert_eq!(said, [true, true, false, false, false, true]);
    let report = undo(&desk, "t").await;
    assert_eq!(names(&report.undone), ["/d.txt", "/b.txt"]);
    assert_eq!(names(&report.lost), ["/a.txt", "/c.txt"]);
    assert_eq!(text_of(&vfs, "/a.txt").await.as_deref(), Some("2"));
    assert_eq!(text_of(&vfs, "/c.txt").await.as_deref(), Some(long));
}

/// Appends are one version, card after card: a file built up by them stays undoable.
#[tokio::test]
async fn guard_a_file_written_in_many_appends_stays_undoable() {
    let (vfs, _) = workspace();
    put(&vfs, "/log.txt", "start").await;
    let append = (
        "fs_write",
        json!({"path": "/log.txt", "content": "x", "append": true}),
    );
    let (_server, mut config) = scripted(vec![append; 6], Arc::default()).await;
    config.max_steps_per_task = Some(8);
    mount(&mut config, &vfs);
    let asked = asks(&mut config, true, |_| {});
    // Room for the first and the last version, and for one change.
    let desk = create_undo_desk(TaskUndoOptions {
        max_changes: Some(1),
        max_task_chars: Some(16),
        ..Default::default()
    })
    .unwrap();
    run(config, Some(desk.open("t"))).await;
    let said: Vec<bool> = asked.lock().unwrap().iter().map(|a| a.1).collect();
    assert_eq!(said, [true; 6]);
    assert_eq!(text_of(&vfs, "/log.txt").await.unwrap(), "startxxxxxx");
    let report = undo(&desk, "t").await;
    assert!(report.lost.is_empty(), "{report:?}");
    assert_eq!(names(&report.undone), ["/log.txt"]);
    assert_eq!(text_of(&vfs, "/log.txt").await.unwrap(), "start");
}

#[tokio::test]
async fn guard_an_append_that_does_not_fit_twice_is_not_called_undoable() {
    let (vfs, _) = workspace();
    put(&vfs, "/a.txt", "0123456789").await;
    let (_server, mut config) = scripted(
        vec![(
            "fs_write",
            json!({"path": "/a.txt", "content": "x", "append": true}),
        )],
        Arc::default(),
    )
    .await;
    mount(&mut config, &vfs);
    let asked = asks(&mut config, true, |_| {});
    let desk = create_undo_desk(TaskUndoOptions {
        max_task_chars: Some(15),
        ..Default::default()
    })
    .unwrap();
    run(config, Some(desk.open("t"))).await;
    assert_eq!(*asked.lock().unwrap(), [("fs_write".to_string(), false)]);
}

#[tokio::test]
async fn guard_a_call_allowed_as_undoable_does_nothing_once_it_cannot_be() {
    let (vfs, _) = workspace();
    put(&vfs, "/a.txt", "old").await;
    let desk = desk();
    let journal = desk.open("t");
    let (_server, mut config) = scripted(
        vec![write("/a.txt", "new"), delete("/a.txt")],
        Arc::default(),
    )
    .await;
    mount(&mut config, &vfs);
    // Between the card and the answer the task's versions are let go of.
    let forget = desk.clone();
    let first = AtomicBool::new(true);
    let asked = asks(&mut config, true, move |_| {
        if first.swap(false, Ordering::SeqCst) {
            forget.forget_undo(Some("t"));
        }
    });
    let (_, events) = run(config, Some(journal)).await;
    assert_eq!(
        *asked.lock().unwrap(),
        [
            ("fs_write".to_string(), true),
            // Asked as one that cannot be: allowed, it is made.
            ("fs_delete".to_string(), false)
        ]
    );
    assert!(errors(&events).contains("Nothing was done"), "{events:?}");
    assert_eq!(of(&events, "file.written").len(), 0);
    assert_eq!(of(&events, "file.deleted").len(), 1);
}

#[tokio::test]
async fn guard_a_file_that_cannot_be_read_is_not_called_undoable() {
    let (vfs, store) = workspace();
    put(&vfs, "/a.txt", "old").await;
    let (_server, mut config) = scripted(vec![write("/a.txt", "new")], Arc::default()).await;
    mount(&mut config, &vfs);
    let asked = asks(&mut config, true, |_| {});
    // The read that asks whether the write can be undone fails.
    store.gets.store(true, Ordering::SeqCst);
    let desk = desk();
    run(config, Some(desk.open("t"))).await;
    assert_eq!(*asked.lock().unwrap(), [("fs_write".to_string(), false)]);
}

#[tokio::test]
async fn guard_what_looks_as_before_only_by_a_later_task_is_judged_again() {
    let (vfs, _) = workspace();
    put(&vfs, "/w.txt", "before").await;
    let desk = desk();
    // The first task makes a file and rewrites one; the second takes both back by hand.
    let made = vec![write("/f.txt", "new"), write("/w.txt", "after")];
    task(&desk, "first", &vfs, made).await;
    let back = vec![delete("/f.txt"), write("/w.txt", "before")];
    task(&desk, "second", &vfs, back).await;
    let report = undo(&desk, "first").await;
    assert_eq!(names(&report.changed), ["/w.txt", "/f.txt"]);
    assert!(report.already.is_empty(), "{report:?}");
    let plan = desk.undoable("first", None).unwrap();
    assert_eq!(names(&plan.items), ["/w.txt", "/f.txt"]);

    undo(&desk, "second").await;
    assert_eq!(text_of(&vfs, "/f.txt").await.as_deref(), Some("new"));
    assert_eq!(text_of(&vfs, "/w.txt").await.as_deref(), Some("after"));
    let report = undo(&desk, "first").await;
    assert_eq!(names(&report.undone), ["/w.txt", "/f.txt"]);
    assert_eq!(text_of(&vfs, "/f.txt").await, None);
    assert_eq!(text_of(&vfs, "/w.txt").await.as_deref(), Some("before"));
}

#[tokio::test]
async fn guard_an_earlier_tasks_change_holds_nothing_of_a_later_one() {
    let (vfs, _) = workspace();
    let desk = desk();
    task(&desk, "first", &vfs, vec![write("/f.txt", "one")]).await;
    task(&desk, "second", &vfs, vec![write("/f.txt", "two")]).await;
    // The person puts the words back themselves.
    put(&vfs, "/f.txt", "one").await;
    let report = undo(&desk, "second").await;
    assert_eq!(names(&report.already), ["/f.txt"]);
    assert!(
        desk.undoable("second", None).unwrap().items.is_empty(),
        "final"
    );
}

#[tokio::test]
async fn guard_a_call_the_person_refused_is_not_on_the_journal() {
    let (_server, mut config) = scripted(vec![("send", json!({}))], Arc::default()).await;
    config.tools.insert("send".into(), host_tool(false));
    let asked = asks(&mut config, false, |_| {});
    let desk = desk();
    run(config, Some(desk.open("t"))).await;
    assert_eq!(asked.lock().unwrap().len(), 1);
    let plan = desk.undoable("t", None).unwrap();
    assert!(plan.irreversible.is_empty(), "{plan:?}");
}

#[tokio::test]
async fn guard_a_call_that_only_reads_is_not_called_undoable() {
    let (_server, mut config) = scripted(vec![("peek", json!({}))], Arc::default()).await;
    config.tools.insert(
        "peek".into(),
        with_undo(host_tool(false).read_only(true), |_, _| async { true }),
    );
    let asked = asks(&mut config, true, |_| {});
    config.tool_approval.as_mut().unwrap().mode = ToolApprovalMode::AskAll;
    let desk = desk();
    run(config, Some(desk.open("t"))).await;
    assert_eq!(*asked.lock().unwrap(), [("peek".to_string(), false)]);
}

// ── lessons ──

fn lesson(name: &str) -> Value {
    json!({
        "name": name,
        "description": format!("when {name} is needed"),
        "instructions": format!("the steps of {name}, the ones that worked"),
    })
}

async fn stored(store: &MemorySkillStore) -> Vec<Skill> {
    let mut all = store.list().await.unwrap();
    all.sort_by(|a, b| a.name.cmp(&b.name));
    all
}

fn learned(store: Arc<dyn SkillStore>) -> LearningConfig {
    LearningConfig {
        store: Some(store),
        ..Default::default()
    }
}

/// A store with the lessons `old-one` and `gone-one`.
async fn two_lessons() -> Arc<MemorySkillStore> {
    let store = Arc::new(MemorySkillStore::new());
    for name in ["old-one", "gone-one"] {
        let value = lesson(name);
        store
            .save(Skill {
                name: name.into(),
                description: value["description"].as_str().unwrap().into(),
                content: value["instructions"].as_str().unwrap().into(),
                origin: None,
                files: vec![],
            })
            .await
            .unwrap();
    }
    store
}

#[tokio::test]
async fn guard_lessons_written_rewritten_and_forgotten_are_put_back() {
    let store = two_lessons().await;
    let before = stored(&store).await;
    let mut rewritten = lesson("old-one");
    rewritten["instructions"] = json!("another way that also worked well");
    let (server, mut config) = scripted(
        vec![
            ("save_skill", lesson("new-one")),
            ("save_skill", rewritten),
            ("forget_skill", json!({"name": "gone-one"})),
        ],
        Arc::default(),
    )
    .await;
    config.learning = Some(learned(store.clone()));
    let agent = create_agent(config).await.unwrap();
    let desk = desk();
    agent
        .run(
            "learn",
            RunOptions {
                undo: Some(desk.open("t")),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(stored(&store).await.len(), 2);
    let plan = desk.undoable("t", None).unwrap();
    assert_eq!(names(&plan.items), ["gone-one", "old-one", "new-one"]);
    assert!(plan.items.iter().all(|i| i.kind == TaskUndoKind::Lesson));
    assert_eq!(plan.tools, ["forget_skill", "save_skill"]);

    let report = undo(&desk, "t").await;
    assert_eq!(names(&report.undone), ["gone-one", "old-one", "new-one"]);
    let after = stored(&store).await;
    assert_eq!(
        after
            .iter()
            .map(|s| (&s.name, &s.content))
            .collect::<Vec<_>>(),
        before
            .iter()
            .map(|s| (&s.name, &s.content))
            .collect::<Vec<_>>()
    );
    // The agent's own list is put back too: its next run offers the old lessons.
    let seen = server.requests().len();
    agent.run("look", RunOptions::default()).await.unwrap();
    let next = server.requests()[seen].body.to_string();
    assert!(next.contains("when gone-one is needed"));
    assert!(!next.contains("when new-one is needed"));
}

/// A store of the host's own: what its `remove` takes with it is known only from what it says.
struct Own {
    inner: Arc<MemorySkillStore>,
    says: bool,
}

#[async_trait::async_trait]
impl SkillStore for Own {
    async fn list(&self) -> dudko_agent::Result<Vec<Skill>> {
        self.inner.list().await
    }
    async fn save(&self, skill: Skill) -> dudko_agent::Result<()> {
        self.inner.save(skill).await
    }
    async fn remove(&self, name: &str) -> dudko_agent::Result<bool> {
        self.inner.remove(name).await
    }
    fn removes_only_what_it_saved(&self) -> bool {
        self.says
    }
}

#[tokio::test]
async fn guard_a_new_or_forgotten_lesson_of_a_hosts_store_is_undone_only_when_the_store_says() {
    for says in [false, true] {
        let inner = two_lessons().await;
        // `forget_skill` takes only a lesson the agent learned.
        for mut skill in stored(&inner).await {
            skill.origin = Some(SkillOrigin {
                kind: "learned".into(),
                at: 1,
                revision: 1,
                run_id: None,
                sources: None,
                fetched: None,
            });
            inner.save(skill).await.unwrap();
        }
        let mut rewritten = lesson("old-one");
        rewritten["instructions"] = json!("another way that also worked well");
        let calls = vec![
            ("save_skill", lesson("new-one")),
            ("forget_skill", json!({"name": "gone-one"})),
            ("save_skill", rewritten),
        ];
        let (_server, mut config) = scripted(calls, Arc::default()).await;
        config.learning = Some(learned(Arc::new(Own {
            inner: inner.clone(),
            says,
        })));
        let asked = asks(&mut config, true, |_| {});
        let desk = desk();
        run(config, Some(desk.open("t"))).await;
        let told: Vec<bool> = asked.lock().unwrap().iter().map(|a| a.1).collect();
        // Writing over a lesson takes no `remove`: that is undoable with any store.
        assert_eq!(told, [says, says, true], "says: {says}");
        let report = undo(&desk, "t").await;
        if says {
            assert_eq!(names(&report.undone), ["old-one", "gone-one", "new-one"]);
            assert!(report.lost.is_empty(), "{report:?}");
        } else {
            assert_eq!(names(&report.undone), ["old-one"]);
            assert_eq!(names(&report.lost), ["new-one", "gone-one"]);
            assert!(lesson_text(&inner, "new-one").await.is_some());
            assert_eq!(lesson_text(&inner, "gone-one").await, None);
        }
    }
}

#[tokio::test]
async fn guard_a_refused_change_of_a_lesson_keeps_back_the_ones_before_it() {
    let store = two_lessons().await;
    let mut anew = lesson("one");
    anew["instructions"] = json!("the steps written anew, which also worked");
    let calls = vec![("save_skill", lesson("one")), ("save_skill", anew)];
    let (_server, mut config) = scripted(calls, Arc::default()).await;
    config.learning = Some(learned(store.clone()));
    let asked = asks(&mut config, true, |_| {});
    deny(&mut config, "forget_skill");
    let desk = desk();
    run(config, Some(desk.open("t"))).await;
    // A new lesson is forgotten again, which the rules refuse; writing over it is taken back.
    let told: Vec<bool> = asked.lock().unwrap().iter().map(|a| a.1).collect();
    assert_eq!(told, [false, true]);
    let no_forget = refusing("forget_skill");
    let report = desk.undo("t", None, Some(&no_forget)).await.unwrap();
    assert_eq!(names(&report.partly), ["one"]);
    assert!(report.denied.is_empty(), "{report:?}");
    assert_eq!(
        lesson_text(&store, "one").await.unwrap(),
        "the steps of one, the ones that worked"
    );
}

#[tokio::test]
async fn guard_a_lesson_somebody_else_wrote_since_is_left() {
    let store = two_lessons().await;
    let (_server, mut config) =
        scripted(vec![("save_skill", lesson("new-one"))], Arc::default()).await;
    config.learning = Some(learned(store.clone()));
    let desk = desk();
    run(config, Some(desk.open("t"))).await;
    let mut theirs = stored(&store)
        .await
        .into_iter()
        .find(|s| s.name == "new-one")
        .unwrap();
    theirs.description = "when somebody else needs it".into();
    store.save(theirs.clone()).await.unwrap();
    let report = undo(&desk, "t").await;
    assert_eq!(names(&report.changed), ["new-one"]);
    assert!(stored(&store).await.contains(&theirs));

    // The same words, written again by somebody else: not the task's writing.
    let (_server, mut config) =
        scripted(vec![("save_skill", lesson("again-one"))], Arc::default()).await;
    config.learning = Some(learned(store.clone()));
    run(config, Some(desk.open("u"))).await;
    let mut theirs = stored(&store)
        .await
        .into_iter()
        .find(|s| s.name == "again-one")
        .unwrap();
    theirs.origin.as_mut().unwrap().revision += 1;
    store.save(theirs.clone()).await.unwrap();
    assert_eq!(names(&undo(&desk, "u").await.changed), ["again-one"]);
    assert!(stored(&store).await.contains(&theirs));

    // Other words under the same record of their writing.
    let (_server, mut config) =
        scripted(vec![("save_skill", lesson("last-one"))], Arc::default()).await;
    config.learning = Some(learned(store.clone()));
    run(config, Some(desk.open("v"))).await;
    let mut theirs = stored(&store)
        .await
        .into_iter()
        .find(|s| s.name == "last-one")
        .unwrap();
    theirs.content = "words the person corrected by hand".into();
    store.save(theirs.clone()).await.unwrap();
    assert_eq!(names(&undo(&desk, "v").await.changed), ["last-one"]);
    assert!(stored(&store).await.contains(&theirs));
}

/// A notebook that cannot be listed after it was opened.
struct Unlisted {
    inner: Arc<MemorySkillStore>,
    listed: AtomicU32,
}

#[async_trait::async_trait]
impl SkillStore for Unlisted {
    async fn list(&self) -> dudko_agent::Result<Vec<Skill>> {
        if self.listed.fetch_add(1, Ordering::SeqCst) > 0 {
            return Err(Error::msg("the notebook cannot be read"));
        }
        self.inner.list().await
    }
    async fn save(&self, skill: Skill) -> dudko_agent::Result<()> {
        self.inner.save(skill).await
    }
    async fn remove(&self, name: &str) -> dudko_agent::Result<bool> {
        self.inner.remove(name).await
    }
}

#[tokio::test]
async fn guard_a_lesson_with_no_version_to_go_back_to_is_lost() {
    let inner = two_lessons().await;
    let (_server, mut config) =
        scripted(vec![("save_skill", lesson("old-one"))], Arc::default()).await;
    config.learning = Some(learned(Arc::new(Unlisted {
        inner: inner.clone(),
        listed: AtomicU32::new(0),
    })));
    let desk = desk();
    run(config, Some(desk.open("t"))).await;
    let report = undo(&desk, "t").await;
    assert_eq!(names(&report.lost), ["old-one"]);
    assert!(report.undone.is_empty());
    assert_eq!(stored(&inner).await.len(), 2, "nothing is removed");
}

/// A notebook whose next `save` waits to be let go.
#[derive(Default)]
struct Held {
    inner: MemorySkillStore,
    hold: AtomicBool,
    held: Notify,
    go: Notify,
}

#[async_trait::async_trait]
impl SkillStore for Held {
    async fn list(&self) -> dudko_agent::Result<Vec<Skill>> {
        self.inner.list().await
    }
    async fn save(&self, skill: Skill) -> dudko_agent::Result<()> {
        if self.hold.swap(false, Ordering::SeqCst) {
            self.held.notify_one();
            self.go.notified().await;
        }
        self.inner.save(skill).await
    }
    async fn remove(&self, name: &str) -> dudko_agent::Result<bool> {
        self.inner.remove(name).await
    }
    fn removes_only_what_it_saved(&self) -> bool {
        true
    }
}

/// A run that rewrites the lesson `name` to say `steps`.
async fn rewrite(
    store: Arc<dyn SkillStore>,
    name: &str,
    steps: &str,
    journal: Option<TaskUndoJournal>,
) {
    let mut call = lesson(name);
    call["instructions"] = json!(steps);
    let (_server, mut config) = scripted(vec![("save_skill", call)], Arc::default()).await;
    config.learning = Some(learned(store));
    run(config, journal).await;
}

async fn steps_of(store: &Held, name: &str) -> String {
    let all = store.list().await.unwrap();
    all.into_iter().find(|s| s.name == name).unwrap().content
}

const FIRST: &str = "the first way that worked well";
const SECOND: &str = "the second way that worked too";

/// Give `work` a while to end: it does where nothing makes it wait.
async fn awhile<T>(work: &mut tokio::task::JoinHandle<T>) -> bool {
    tokio::time::timeout(Duration::from_millis(500), work)
        .await
        .is_ok()
}

#[tokio::test]
async fn guard_an_undo_of_a_lesson_writes_over_no_save_it_did_not_see() {
    let store = Arc::new(Held::default());
    rewrite(store.clone(), "one", FIRST, None).await;
    let desk = Arc::new(desk());
    rewrite(store.clone(), "one", SECOND, Some(desk.open("t"))).await;
    // The undo has read the lesson and is writing the earlier one.
    store.hold.store(true, Ordering::SeqCst);
    let going = desk.clone();
    let undoing = tokio::spawn(async move { undo(&going, "t").await });
    store.held.notified().await;
    let since = "what somebody wrote meanwhile";
    let mut other = tokio::spawn(rewrite(store.clone(), "one", since, None));
    let ended = awhile(&mut other).await;
    store.go.notify_one();
    undoing.await.unwrap();
    if !ended {
        other.await.unwrap();
    }
    assert_eq!(steps_of(&store, "one").await, since);
}

#[tokio::test]
async fn guard_an_undo_of_a_lesson_brings_back_none_forgotten_meanwhile() {
    let store = Arc::new(Held::default());
    rewrite(store.clone(), "one", FIRST, None).await;
    let desk = Arc::new(desk());
    rewrite(store.clone(), "one", SECOND, Some(desk.open("t"))).await;
    let call = ("forget_skill", json!({"name": "one"}));
    let (_server, mut config) = scripted(vec![call], Arc::default()).await;
    config.learning = Some(learned(store.clone()));
    store.hold.store(true, Ordering::SeqCst);
    let going = desk.clone();
    let undoing = tokio::spawn(async move { undo(&going, "t").await });
    store.held.notified().await;
    let mut other = tokio::spawn(run(config, None));
    let ended = awhile(&mut other).await;
    store.go.notify_one();
    undoing.await.unwrap();
    if !ended {
        other.await.unwrap();
    }
    assert!(store.list().await.unwrap().is_empty());
}

#[tokio::test]
async fn guard_an_undo_of_a_lesson_waits_for_a_save_that_is_going() {
    let store = Arc::new(Held::default());
    rewrite(store.clone(), "one", FIRST, None).await;
    let desk = Arc::new(desk());
    rewrite(store.clone(), "one", SECOND, Some(desk.open("t"))).await;
    // Somebody's save, made without a journal, has not ended.
    store.hold.store(true, Ordering::SeqCst);
    let since = "what somebody wrote meanwhile";
    let other = tokio::spawn(rewrite(store.clone(), "one", since, None));
    store.held.notified().await;
    let going = desk.clone();
    let mut undoing = tokio::spawn(async move { undo(&going, "t").await });
    let ended = awhile(&mut undoing).await;
    assert!(!ended, "the undo did not wait");
    store.go.notify_one();
    other.await.unwrap();
    let report = undoing.await.unwrap();
    assert_eq!(names(&report.changed), ["one"], "{report:?}");
    assert_eq!(steps_of(&store, "one").await, since);
}

#[tokio::test]
async fn guard_what_a_lesson_was_before_is_read_in_its_turn() {
    let store = Arc::new(Held::default());
    rewrite(store.clone(), "one", "as it was before both", None).await;
    let desk = desk();
    store.hold.store(true, Ordering::SeqCst);
    let first = tokio::spawn(rewrite(store.clone(), "one", FIRST, Some(desk.open("a"))));
    store.held.notified().await;
    let mut second = tokio::spawn(rewrite(store.clone(), "one", SECOND, Some(desk.open("b"))));
    let ended = awhile(&mut second).await;
    store.go.notify_one();
    first.await.unwrap();
    if !ended {
        second.await.unwrap();
    }
    assert_eq!(steps_of(&store, "one").await, SECOND);
    assert_eq!(names(&undo(&desk, "b").await.undone), ["one"]);
    assert_eq!(steps_of(&store, "one").await, FIRST);
    assert_eq!(names(&undo(&desk, "a").await.undone), ["one"]);
    assert_eq!(steps_of(&store, "one").await, "as it was before both");
}

#[tokio::test]
async fn guard_with_no_journal_a_lesson_save_that_hangs_holds_up_no_other() {
    for watched in [false, true] {
        let store = Arc::new(Held::default());
        rewrite(store.clone(), "one", FIRST, None).await;
        let desk = desk();
        if watched {
            rewrite(store.clone(), "one", SECOND, Some(desk.open("t"))).await;
        }
        store.hold.store(true, Ordering::SeqCst);
        let stuck = tokio::spawn(rewrite(
            store.clone(),
            "one",
            "what the stuck one would write",
            None,
        ));
        store.held.notified().await;
        let since = "what the other one wrote";
        let done = rewrite(store.clone(), "one", since, None);
        let done = tokio::time::timeout(Duration::from_secs(10), done).await;
        done.expect("the other save waited");
        assert_eq!(steps_of(&store, "one").await, since);
        stuck.abort();
    }
}

#[tokio::test]
async fn guard_a_lesson_of_one_store_holds_up_none_of_another() {
    let (one, two) = (Arc::new(Held::default()), Arc::new(Held::default()));
    let desk = desk();
    one.hold.store(true, Ordering::SeqCst);
    let stuck = tokio::spawn(rewrite(one.clone(), "one", FIRST, Some(desk.open("a"))));
    one.held.notified().await;
    let done = rewrite(two.clone(), "one", SECOND, Some(desk.open("b")));
    let done = tokio::time::timeout(Duration::from_secs(10), done).await;
    done.expect("the other store waited");
    assert_eq!(steps_of(&two, "one").await, SECOND);
    stuck.abort();
}

// ── helpers, graph nodes, subagents of the host's ──

#[tokio::test]
async fn guard_what_a_helper_changes_is_the_tasks() {
    let (vfs, _) = workspace();
    let server = serve_with(|_, seen| {
        let text = seen.body["messages"].to_string();
        let helper = text.contains("HELPER-TASK") && !text.contains("do it");
        match (helper, tool_results(seen)) {
            (false, 0) => openai_tool_call(
                "spawn_subagent",
                json!({"task": "HELPER-TASK", "tools": ["fs_write"]}),
            ),
            (true, 0) => openai_tool_call("fs_write", json!({"path": "/h.txt", "content": "x"})),
            _ => say(seen, "done"),
        }
    })
    .await;
    let mut config = config_of(&server);
    mount(&mut config, &vfs);
    config.subagents = Some(DynamicSubagentsConfig::default());
    let desk = desk();
    run(config, Some(desk.open("t"))).await;
    assert!(text_of(&vfs, "/h.txt").await.is_some());
    let report = undo(&desk, "t").await;
    assert_eq!(names(&report.undone), ["/h.txt"]);
    assert!(report.irreversible.is_empty(), "spawning changes nothing");
    assert_eq!(text_of(&vfs, "/h.txt").await, None);
}

#[tokio::test]
async fn guard_what_a_graph_node_changes_is_the_tasks() {
    let (vfs, _) = workspace();
    let server = serve_with(|_, seen| {
        let system = system_of(seen);
        if system.contains("You are the Orchestrator") {
            openai_json(
                &json!({"thought": "t", "entry": "a", "edges": [],
                        "nodes": [{"id": "a", "role": "writer", "instructions": "write the file", "tools": ["fs_write"]}]})
                .to_string(),
            )
        } else if system.contains("You are the Graph Editor") {
            openai_json(&json!({"mode": "keep", "reason": "fine"}).to_string())
        } else if system.contains("You are the EXECUTOR") && tool_results(seen) == 0 {
            openai_tool_call("fs_write", json!({"path": "/n.txt", "content": "x"}))
        } else {
            say(seen, "done")
        }
    })
    .await;
    let mut config = config_of(&server);
    config.planning = Planning::default();
    config.mode = AgentMode::Orchestrator;
    mount(&mut config, &vfs);
    let desk = desk();
    run(config, Some(desk.open("t"))).await;
    assert!(text_of(&vfs, "/n.txt").await.is_some());
    let report = undo(&desk, "t").await;
    assert_eq!(names(&report.undone), ["/n.txt"]);
    assert_eq!(text_of(&vfs, "/n.txt").await, None);
}

#[tokio::test]
async fn guard_what_a_subagent_of_the_hosts_changes_is_not_called_undoable() {
    let (vfs, _) = workspace();
    let child = serve_with(|_, seen| match tool_results(seen) {
        0 => openai_tool_call("fs_write", json!({"path": "/c.txt", "content": "x"})),
        _ => say(seen, "done"),
    })
    .await;
    let (_server, mut config) = scripted(
        vec![("ask_child", json!({"task": "write"}))],
        Arc::default(),
    )
    .await;
    let mut child_config = config_of(&child);
    mount(&mut child_config, &vfs);
    let child_asked = asks(&mut child_config, true, |_| {});
    let tool = create_subagent_tool(SubagentToolOptions::in_process(
        "child",
        "Ask the child.",
        child_config,
    ))
    .unwrap();
    config.tools.insert("ask_child".into(), tool);
    let desk = desk();
    run(config, Some(desk.open("t"))).await;
    assert_eq!(
        *child_asked.lock().unwrap(),
        [("fs_write".to_string(), false)]
    );
    assert!(text_of(&vfs, "/c.txt").await.is_some());
    let report = undo(&desk, "t").await;
    assert!(report.undone.is_empty());
    assert_eq!(report.irreversible.len(), 1);
    assert_eq!(report.irreversible[0].tool.as_deref(), Some("ask_child"));
    assert!(text_of(&vfs, "/c.txt").await.is_some());
}

#[tokio::test]
async fn guard_a_host_tool_a_worker_child_calls_records_nothing_on_the_tasks_journal() {
    let child = serve_with(|_, seen| match tool_results(seen) {
        0 => openai_tool_call("note", json!({})),
        _ => say(seen, "done"),
    })
    .await;
    let (_server, mut config) =
        scripted(vec![("ask_child", json!({"task": "note"}))], Arc::default()).await;
    let mut options = SubagentToolOptions::worker("child", "Ask the child.", config_of(&child));
    let kept: Arc<Mutex<Vec<bool>>> = Arc::default();
    let seen = kept.clone();
    let note = define_tool("Note.", json!({"type": "object"}), move |_, ctx| {
        let seen = seen.clone();
        async move {
            seen.lock().unwrap().push(tool_undo_of(&ctx).is_some());
            Ok(json!({}))
        }
    });
    if let SubagentIsolation::Worker { tools, .. } = &mut options.isolation {
        *tools = Some([("note".to_string(), note)].into_iter().collect());
    }
    config
        .tools
        .insert("ask_child".into(), create_subagent_tool(options).unwrap());
    let desk = desk();
    run(config, Some(desk.open("t"))).await;
    assert_eq!(*kept.lock().unwrap(), [false]);
    let report = undo(&desk, "t").await;
    assert_eq!(report.irreversible[0].tool.as_deref(), Some("ask_child"));
}

// ── a resume ──

/// A run that is stopped while the model holds its `requests`th request.
async fn stopped_after(
    requests: usize,
    server: &common::Server,
    config: AgentConfig,
    journal: Option<TaskUndoJournal>,
) {
    let cancel = CancellationToken::new();
    let stopper = cancel.clone();
    let running = run_with(
        config,
        RunOptions {
            undo: journal,
            cancel: Some(cancel),
            run_id: Some("run-U".into()),
            ..Default::default()
        },
    );
    let stop = async {
        while server.requests().len() < requests {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        stopper.cancel();
    };
    let ((result, _), ()) = tokio::join!(running, stop);
    assert!(result.stopped);
}

async fn resume(config: AgentConfig, journal: TaskUndoJournal) -> Vec<Value> {
    run_with(
        config,
        RunOptions {
            undo: Some(journal),
            resume_from_run_id: Some("run-U".into()),
            ..Default::default()
        },
    )
    .await
    .1
}

#[tokio::test]
async fn guard_a_call_replayed_on_a_resume_is_counted_only_where_it_cannot_be_undone() {
    for same_journal in [true, false] {
        let (vfs, _) = workspace();
        put(&vfs, "/a.txt", "old").await;
        let store = Arc::new(MemoryRunStore::with_journal());
        let hang = Arc::new(AtomicBool::new(true));
        let (server, mut config) = scripted(
            vec![
                write("/a.txt", "new"),
                ("fs_read", json!({"path": "/a.txt"})),
            ],
            hang.clone(),
        )
        .await;
        mount(&mut config, &vfs);
        config.persistence = Some(store.clone());
        let desk = desk();
        let first = desk.open("t");
        stopped_after(3, &server, config.clone(), Some(first.clone())).await;
        hang.store(false, Ordering::SeqCst);
        let (journal, id) = if same_journal {
            (first, "t")
        } else {
            (desk.open("later"), "later")
        };
        resume(config, journal).await;
        let report = undo(&desk, id).await;
        if same_journal {
            assert_eq!(names(&report.undone), ["/a.txt"]);
            assert!(report.irreversible.is_empty(), "one call, not two");
        } else {
            assert!(report.undone.is_empty());
            assert_eq!(report.irreversible.len(), 1);
            assert_eq!(
                (report.irreversible[0].calls, report.irreversible[0].unsure),
                (1, 0)
            );
        }
    }
}

#[tokio::test]
async fn guard_a_refused_call_replayed_on_a_resume_is_not_counted() {
    let store = Arc::new(MemoryRunStore::with_journal());
    let hang = Arc::new(AtomicBool::new(true));
    let (server, mut config) = scripted(vec![("send", json!({}))], hang.clone()).await;
    config.tools.insert("send".into(), host_tool(false));
    config.persistence = Some(store.clone());
    asks(&mut config, false, |_| {});
    stopped_after(2, &server, config.clone(), None).await;
    hang.store(false, Ordering::SeqCst);
    let desk = desk();
    resume(config, desk.open("t")).await;
    let plan = desk.undoable("t", None).unwrap();
    assert!(plan.irreversible.is_empty(), "{plan:?}");
}

/// A call refused because it could no longer be undone did nothing: a later resume with a journal
/// does not count it.
#[tokio::test]
async fn guard_a_call_refused_as_not_kept_is_not_counted_on_a_later_resume() {
    let (vfs, _) = workspace();
    put(&vfs, "/a.txt", "old").await;
    let store = Arc::new(MemoryRunStore::with_journal());
    let hang = Arc::new(AtomicBool::new(true));
    let (server, mut config) = scripted(vec![write("/a.txt", "new")], hang.clone()).await;
    mount(&mut config, &vfs);
    config.persistence = Some(store.clone());
    config.tool_approval = Some(ToolApprovalConfig {
        mode: ToolApprovalMode::AskWrites,
        rules: ToolRules::new(),
        on_request: Some(Arc::new(|_, _| {
            async {
                Ok(ToolApprovalDecision {
                    approved: false,
                    reason: None,
                    remember: false,
                    park: true,
                })
            }
            .boxed()
        })),
        timeout_ms: None,
    });
    let desk = desk();
    let (parked, _) = run_with(
        config.clone(),
        RunOptions {
            undo: Some(desk.open("t")),
            run_id: Some("run-U".into()),
            ..Default::default()
        },
    )
    .await;
    let item = serde_json::to_value(&parked.parked.expect("the run waits").items[0]).unwrap();
    assert_eq!(item["request"]["undoable"], json!(true), "{item}");
    let id = item["id"].as_str().unwrap().to_string();
    // Answered on a resume with no journal: refused, and on record as that.
    let cancel = CancellationToken::new();
    let stopper = cancel.clone();
    let answered = run_with(
        config.clone(),
        RunOptions {
            resume_from_run_id: Some("run-U".into()),
            answers: Some([(id, json!({"approved": true}))].into()),
            cancel: Some(cancel),
            ..Default::default()
        },
    );
    let stop = async {
        while server.requests().len() < 2 {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        stopper.cancel();
    };
    let ((result, events), ()) = tokio::join!(answered, stop);
    assert!(result.stopped);
    assert!(errors(&events).contains("Nothing was done"), "{events:?}");
    hang.store(false, Ordering::SeqCst);
    resume(config, desk.open("later")).await;
    let plan = desk.undoable("later", None).unwrap();
    assert!(plan.irreversible.is_empty(), "{plan:?}");
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "old");
}

/// The words a call is refused with where it can no longer be undone.
const REFUSAL: &str = "Nothing was done: the change was allowed as one that can be undone, and it \
                       no longer can be. Call the tool again to have it decided anew.";

/// A tool of two changes, the second with no way back, so refused where the call was allowed as
/// one that can be undone. `first`: the other one is recorded and made before it.
fn two_changes(first: bool) -> AgentTool {
    let tool = define_tool(
        "Change two things.",
        json!({"type": "object"}),
        move |_, ctx| async move {
            let undo = tool_undo_of(&ctx).expect("a journal");
            if first {
                let back = |_| async { Ok(UndoOutcome::Undone) };
                let change = UndoableChange::new(TaskUndoKind::Setting, "one", 1, back);
                undo.record(change)?.settle(UndoMade::Made);
            }
            undo.record(UndoableChange::lost(TaskUndoKind::Setting, "two"))?;
            Ok(json!("done"))
        },
    );
    with_undo(tool, |_, _| async { true })
}

/// A tool whose own failure reads like the refusal.
fn says_the_same() -> AgentTool {
    let tool = define_tool("Change.", json!({"type": "object"}), |_, _| async {
        Err::<Value, _>(Error::msg(REFUSAL))
    });
    with_undo(tool, |_, _| async { true })
}

/// Only a call that is known to have made nothing is left out on a resume with another journal.
#[tokio::test]
async fn guard_only_a_refusal_before_any_change_is_not_counted_on_a_resume() {
    for (how, tool, counted) in [
        ("refused at once", two_changes(false), false),
        ("refused after a change", two_changes(true), true),
        ("its own words", says_the_same(), true),
    ] {
        let store = Arc::new(MemoryRunStore::with_journal());
        let hang = Arc::new(AtomicBool::new(true));
        let (server, mut config) = scripted(vec![("change", json!({}))], hang.clone()).await;
        config.tools.insert("change".into(), tool);
        config.persistence = Some(store.clone());
        let asked = asks(&mut config, true, |_| {});
        let desk = desk();
        stopped_after(2, &server, config.clone(), Some(desk.open("t"))).await;
        assert_eq!(
            *asked.lock().unwrap(),
            [("change".to_string(), true)],
            "{how}"
        );
        hang.store(false, Ordering::SeqCst);
        let events = resume(config, desk.open("later")).await;
        assert!(
            errors(&events).contains("Nothing was done"),
            "{how}: {events:?}"
        );
        let plan = desk.undoable("later", None).unwrap();
        let calls: Vec<(u64, u64)> = plan
            .irreversible
            .iter()
            .map(|i| (i.calls, i.unsure))
            .collect();
        let expected: &[(u64, u64)] = if counted { &[(1, 1)] } else { &[] };
        assert_eq!(calls, expected, "{how}: {plan:?}");
    }
}

/// What the card said holds for the answer that comes with a resume.
#[tokio::test]
async fn guard_a_parked_card_that_said_undoable_keeps_its_word() {
    let (vfs, _) = workspace();
    put(&vfs, "/a.txt", "old").await;
    let store = Arc::new(MemoryRunStore::with_journal());
    let (_server, mut config) = scripted(vec![write("/a.txt", "new")], Arc::default()).await;
    mount(&mut config, &vfs);
    config.persistence = Some(store.clone());
    config.tool_approval = Some(ToolApprovalConfig {
        mode: ToolApprovalMode::AskWrites,
        rules: ToolRules::new(),
        on_request: Some(Arc::new(|_, _| {
            async {
                Ok(ToolApprovalDecision {
                    approved: false,
                    reason: None,
                    remember: false,
                    park: true,
                })
            }
            .boxed()
        })),
        timeout_ms: None,
    });
    let desk = desk();
    let journal = desk.open("t");
    let (parked, _) = run_with(
        config.clone(),
        RunOptions {
            undo: Some(journal.clone()),
            run_id: Some("run-U".into()),
            ..Default::default()
        },
    )
    .await;
    let waiting = parked.parked.expect("the run waits");
    let item = serde_json::to_value(&waiting.items[0]).unwrap();
    assert_eq!(item["request"]["undoable"], json!(true), "{item}");
    let id = item["id"].as_str().unwrap().to_string();
    desk.forget_undo(Some("t"));
    let (_, events) = run_with(
        config,
        RunOptions {
            undo: Some(journal),
            resume_from_run_id: Some("run-U".into()),
            answers: Some([(id, json!({"approved": true}))].into()),
            ..Default::default()
        },
    )
    .await;
    // The request is emitted again, saying what the card said.
    assert_eq!(requested(&events), [true], "{events:?}");
    assert!(errors(&events).contains("Nothing was done"), "{events:?}");
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "old");
}

// ── a card's word ──

/// Every question of `config` parks the run.
fn parks(config: &mut AgentConfig) {
    config.tool_approval = Some(ToolApprovalConfig {
        mode: ToolApprovalMode::AskWrites,
        rules: ToolRules::new(),
        on_request: Some(Arc::new(|_, _| {
            async {
                Ok(ToolApprovalDecision {
                    approved: false,
                    reason: None,
                    remember: false,
                    park: true,
                })
            }
            .boxed()
        })),
        timeout_ms: None,
    });
}

/// Run until it parks: the ids and the cards waiting, by the path each is about.
async fn parked_on(config: AgentConfig, journal: TaskUndoJournal) -> Vec<(String, Value)> {
    // Boxed, here and in `resumed_with`: a helper's run inside a run is deep for a test's
    // thread in a debug build, and these frames come on top.
    let (result, _) = Box::pin(run_with(
        config,
        RunOptions {
            undo: Some(journal),
            run_id: Some("run-U".into()),
            ..Default::default()
        },
    ))
    .await;
    let mut out: Vec<(String, Value)> = result
        .parked
        .expect("the run waits")
        .items
        .iter()
        .map(|item| serde_json::to_value(item).unwrap())
        .map(|item| {
            let id = item["id"].as_str().unwrap().to_string();
            (id, item["request"].clone())
        })
        .collect();
    out.sort_by_key(|(_, card)| card["input"]["path"].to_string());
    out
}

async fn resumed_with(
    config: AgentConfig,
    journal: Option<TaskUndoJournal>,
    answers: Vec<(String, Value)>,
) -> Vec<Value> {
    Box::pin(run_with(
        config,
        RunOptions {
            undo: journal,
            resume_from_run_id: Some("run-U".into()),
            answers: (!answers.is_empty()).then(|| answers.into_iter().collect()),
            ..Default::default()
        },
    ))
    .await
    .1
}

/// The journals live in memory: after a restart there may be none, and what a person approved
/// as undoable is then not done at all.
#[tokio::test]
async fn guard_a_card_that_said_undoable_is_not_acted_on_without_a_journal() {
    let (vfs, _) = workspace();
    put(&vfs, "/a.txt", "old").await;
    let (_server, mut config) = scripted(vec![write("/a.txt", "new")], Arc::default()).await;
    mount(&mut config, &vfs);
    config.persistence = Some(Arc::new(MemoryRunStore::with_journal()));
    parks(&mut config);
    let cards = parked_on(config.clone(), desk().open("t")).await;
    assert_eq!(cards[0].1["undoable"], json!(true));
    let events = resumed_with(config, None, vec![(cards[0].0.clone(), json!(true))]).await;
    assert!(errors(&events).contains("Nothing was done"), "{events:?}");
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "old");
}

/// An "always allow" given with a resume lets the other parked call through unasked: what its
/// own card said holds all the same.
#[tokio::test]
async fn guard_a_card_that_said_undoable_holds_for_a_call_let_through_unasked() {
    let (vfs, _) = workspace();
    put(&vfs, "/a.txt", "old").await;
    put(&vfs, "/b.txt", "old").await;
    let server = serve_with(move |_, seen| match tool_results(seen) {
        0 => two_calls(write("/a.txt", "new"), write("/b.txt", "new")),
        _ => say(seen, "done"),
    })
    .await;
    let mut config = config_of(&server);
    mount(&mut config, &vfs);
    config.persistence = Some(Arc::new(MemoryRunStore::with_journal()));
    parks(&mut config);
    let cards = parked_on(config.clone(), desk().open("t")).await;
    assert_eq!(cards.len(), 2);
    let answers = vec![
        (
            cards[0].0.clone(),
            json!({"approved": true, "remember": true}),
        ),
        (cards[1].0.clone(), json!(true)),
    ];
    resumed_with(config, None, answers).await;
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "old");
    assert_eq!(text_of(&vfs, "/b.txt").await.unwrap(), "old");
}

/// A run store whose host stops right after an answer is on record.
struct StopsAtTheAnswer {
    store: Arc<MemoryRunStore>,
    stop: Arc<AtomicBool>,
}

struct StoppingJournal {
    journal: Arc<dyn RunJournal>,
    stop: Arc<AtomicBool>,
}

#[async_trait::async_trait]
impl RunJournal for StoppingJournal {
    async fn append(&self, run_id: &str, entry: &JournalEntry) -> dudko_agent::Result<()> {
        self.journal.append(run_id, entry).await?;
        if matches!(entry, JournalEntry::Answer(_)) && self.stop.swap(false, Ordering::SeqCst) {
            return Err(Error::msg("the host stopped here"));
        }
        Ok(())
    }
    async fn load(&self, run_id: &str) -> dudko_agent::Result<Vec<Value>> {
        self.journal.load(run_id).await
    }
}

#[async_trait::async_trait]
impl RunPersistence for StopsAtTheAnswer {
    async fn on_run_start(&self, snapshot: &RunSnapshot) -> dudko_agent::Result<()> {
        self.store.on_run_start(snapshot).await
    }
    async fn on_step_complete(&self, snapshot: &RunSnapshot) -> dudko_agent::Result<()> {
        self.store.on_step_complete(snapshot).await
    }
    async fn on_run_complete(&self, snapshot: &RunSnapshot) -> dudko_agent::Result<()> {
        self.store.on_run_complete(snapshot).await
    }
    async fn load_run(&self, run_id: &str) -> dudko_agent::Result<Option<RunSnapshot>> {
        self.store.load_run(run_id).await
    }
    fn journal(&self) -> Option<Arc<dyn RunJournal>> {
        Some(Arc::new(StoppingJournal {
            journal: self.store.journal()?,
            stop: self.stop.clone(),
        }))
    }
}

/// The answer is on record and the write was not made yet: a resume holds to what the card of
/// then said, whatever can be kept now.
#[tokio::test]
async fn guard_an_answer_on_record_keeps_the_word_of_its_card() {
    // With no journal or one that keeps nothing more of the task; asked again about nothing,
    // because the answer is on record or because the resumed run lets the call through.
    for (forgotten, unasked) in [(false, false), (true, false), (false, true), (true, true)] {
        let (vfs, _) = workspace();
        put(&vfs, "/a.txt", "old").await;
        let (_server, mut config) = scripted(vec![write("/a.txt", "new")], Arc::default()).await;
        mount(&mut config, &vfs);
        config.persistence = Some(Arc::new(StopsAtTheAnswer {
            store: Arc::new(MemoryRunStore::with_journal()),
            stop: Arc::new(AtomicBool::new(true)),
        }));
        let asked = asks(&mut config, true, |_| {});
        let desk = desk();
        run_with(
            config.clone(),
            RunOptions {
                undo: Some(desk.open("t")),
                run_id: Some("run-U".into()),
                ..Default::default()
            },
        )
        .await;
        assert_eq!(*asked.lock().unwrap(), [("fs_write".to_string(), true)]);
        assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "old");
        let journal = forgotten.then(|| {
            let journal = desk.open("later");
            desk.forget_undo(Some("later"));
            journal
        });
        if unasked {
            config.tool_approval = None;
        }
        let events = resumed_with(config, journal, vec![]).await;
        assert_eq!(asked.lock().unwrap().len(), 1, "nobody is asked again");
        if !unasked {
            assert_eq!(requested(&events), [true], "{events:?}");
        }
        assert!(errors(&events).contains("Nothing was done"), "{events:?}");
        assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "old");
    }
}

/// What each consent request of a run said of undoing its call.
fn requested(events: &[Value]) -> Vec<bool> {
    events
        .iter()
        .filter(|e| e["type"] == "tool.approval-requested")
        .map(|e| e["undoable"] == json!(true))
        .collect()
}

// ── a result that comes later ──

/// A card's title, set by a marked tool that records how to put it back and then hands the
/// work to someone outside the run.
fn set_title_later(title: &Arc<Mutex<&'static str>>) -> AgentTool {
    let title = title.clone();
    let set = define_tool(
        "Set the title.",
        json!({"type": "object"}),
        move |_, ctx| {
            let title = title.clone();
            async move {
                let undo = tool_undo_of(&ctx).expect("under a journal");
                let (of, before) = (title.clone(), *title.lock().unwrap());
                let record = undo.record(UndoableChange::new(
                    TaskUndoKind::Other,
                    "title",
                    1,
                    move |_gave_up| {
                        let of = of.clone();
                        async move {
                            *of.lock().unwrap() = before;
                            Ok(UndoOutcome::Undone)
                        }
                    },
                ))?;
                *title.lock().unwrap() = "new";
                drop(record);
                Err::<Value, _>(defer_result(Some("the queue answers")))
            }
        },
    );
    with_undo(set, |_, _| async { true })
}

#[tokio::test]
async fn guard_a_deferred_call_is_settled_when_its_answer_is_in() {
    for (answer, unsure) in [(json!({"output": "sent"}), 0), (json!({"error": "no"}), 1)] {
        let store = Arc::new(MemoryRunStore::with_journal());
        let (_server, mut config) = scripted(vec![("send", json!({}))], Arc::default()).await;
        config.tools.insert(
            "send".into(),
            define_tool("Send.", json!({"type": "object"}), |_, _| async {
                Err::<Value, _>(defer_result(None))
            }),
        );
        config.persistence = Some(store.clone());
        let desk = desk();
        let cards = parked_on(config.clone(), desk.open("t")).await;
        // While it waits it may or may not have taken effect.
        let waiting = desk.undoable("t", None).unwrap().irreversible;
        assert_eq!((waiting[0].calls, waiting[0].unsure), (1, 1));
        resumed_with(
            config,
            Some(desk.open("t")),
            vec![(cards[0].0.clone(), answer)],
        )
        .await;
        let after = desk.undoable("t", None).unwrap().irreversible;
        assert_eq!((after[0].calls, after[0].unsure), (1, unsure));
    }
}

#[tokio::test]
async fn guard_the_way_back_of_a_deferred_call_waits_for_its_answer() {
    let title = Arc::new(Mutex::new("old"));
    let store = Arc::new(MemoryRunStore::with_journal());
    let (_server, mut config) = scripted(vec![("title", json!({}))], Arc::default()).await;
    config.tools.insert("title".into(), set_title_later(&title));
    config.persistence = Some(store.clone());
    let desk = desk();
    let cards = parked_on(config.clone(), desk.open("t")).await;
    assert_eq!(names(&desk.undoable("t", None).unwrap().items), ["title"]);
    resumed_with(
        config,
        Some(desk.open("t")),
        vec![(cards[0].0.clone(), json!({"output": "set"}))],
    )
    .await;
    let report = undo(&desk, "t").await;
    assert_eq!(names(&report.undone), ["title"], "{report:?}");
    assert!(report.irreversible.is_empty());
    assert_eq!(*title.lock().unwrap(), "old");
}

/// What the call has not answered may be changing still: that undo leaves it. No run goes on
/// under an undone task, so no answer will come, and the next undo puts it back.
#[tokio::test]
async fn guard_a_change_of_a_call_still_waiting_is_not_put_back_yet() {
    let title = Arc::new(Mutex::new("old"));
    let store = Arc::new(MemoryRunStore::with_journal());
    let (_server, mut config) = scripted(vec![("title", json!({}))], Arc::default()).await;
    config.tools.insert("title".into(), set_title_later(&title));
    config.persistence = Some(store.clone());
    let desk = desk();
    parked_on(config, desk.open("t")).await;
    let report = undo(&desk, "t").await;
    assert_eq!(names(&report.busy), ["title"], "{report:?}");
    assert!(report.undone.is_empty());
    assert_eq!(*title.lock().unwrap(), "new");
    let report = undo(&desk, "t").await;
    assert_eq!(names(&report.undone), ["title"], "{report:?}");
    assert_eq!(*title.lock().unwrap(), "old");
}

/// An answer to one of two waiting calls leaves the other one waiting.
#[tokio::test]
async fn guard_a_call_a_resume_did_not_answer_waits_on() {
    let title = Arc::new(Mutex::new("old"));
    let server = serve_with(|_, seen| match tool_results(seen) {
        0 => two_calls(("title", json!({})), ("send", json!({}))),
        _ => say(seen, "done"),
    })
    .await;
    let mut config = config_of(&server);
    config.tools.insert("title".into(), set_title_later(&title));
    config.tools.insert(
        "send".into(),
        define_tool("Send.", json!({"type": "object"}), |_, _| async {
            Err::<Value, _>(defer_result(Some("the mail answers")))
        }),
    );
    config.persistence = Some(Arc::new(MemoryRunStore::with_journal()));
    let desk = desk();
    let (result, _) = run_with(
        config.clone(),
        RunOptions {
            undo: Some(desk.open("t")),
            run_id: Some("run-U".into()),
            ..Default::default()
        },
    )
    .await;
    let items: Vec<Value> = result
        .parked
        .expect("the run waits")
        .items
        .iter()
        .map(|item| serde_json::to_value(item).unwrap())
        .collect();
    assert_eq!(items.len(), 2, "{items:?}");
    let send = items
        .iter()
        .find(|item| item.to_string().contains("the mail answers"))
        .expect("the send waits");
    let id = send["id"].as_str().unwrap().to_string();
    resumed_with(
        config,
        Some(desk.open("t")),
        vec![(id, json!({"output": "sent"}))],
    )
    .await;
    let report = undo(&desk, "t").await;
    assert_eq!(names(&report.busy), ["title"], "{report:?}");
    assert_eq!(*title.lock().unwrap(), "new");
}

/// A helper's question parks the run above it: the call that started it is made again on the
/// resume and ends then.
#[tokio::test]
async fn guard_a_call_whose_helper_parked_is_settled_when_it_ends() {
    let server = serve_with(|_, seen| {
        let helper = seen.body.to_string().contains("HELPER");
        match tool_results(seen) {
            0 if helper => openai_tool_call("wait_for_bob", json!({})),
            0 => openai_tool_call("worker", json!({"task": "HELPER: ask Bob"})),
            _ => say(seen, "done"),
        }
    })
    .await;
    let mut child = config_of(&server);
    child.tools.insert(
        "wait_for_bob".into(),
        define_tool("Ask Bob.", json!({"type": "object"}), |_, _| async {
            Err::<Value, _>(defer_result(None))
        })
        .read_only(true),
    );
    let worker = create_subagent_tool(SubagentToolOptions::in_process(
        "worker",
        "Does work.",
        child,
    ))
    .unwrap();
    let mut config = config_of(&server);
    config.tools.insert("worker".into(), worker);
    config.persistence = Some(Arc::new(MemoryRunStore::with_journal()));
    let desk = desk();
    let cards = parked_on(config.clone(), desk.open("t")).await;
    resumed_with(
        config,
        Some(desk.open("t")),
        vec![(cards[0].0.clone(), json!({"output": "yes"}))],
    )
    .await;
    let after = desk.undoable("t", None).unwrap().irreversible;
    assert_eq!(after.len(), 1, "{after:?}");
    assert_eq!((after[0].calls, after[0].unsure), (1, 0));
}

// ── run_js ──

#[cfg(feature = "sandbox")]
mod sandbox {
    use super::*;
    use dudko_agent::sandbox::SandboxConfig;

    fn run_js(code: &str) -> (&'static str, Value) {
        ("run_js", json!({"code": code}))
    }

    #[tokio::test]
    async fn guard_what_run_js_writes_is_recorded_write_by_write() {
        let (vfs, _) = workspace();
        put(&vfs, "/a.txt", "old").await;
        let (_server, mut config) = scripted(
            vec![run_js(
                "await fs.writeFile('/a.txt', 'from js'); await fs.writeFile('/b.txt', 'made'); 1",
            )],
            Arc::default(),
        )
        .await;
        mount(&mut config, &vfs);
        config.sandbox = Some(SandboxConfig::default());
        let asked = asks(&mut config, true, |_| {});
        let desk = desk();
        run(config, Some(desk.open("t"))).await;
        // The program as a whole is never called undoable; each of its writes, under the file
        // tool's consent, is.
        assert_eq!(
            *asked.lock().unwrap(),
            [
                ("run_js".to_string(), false),
                ("fs_write".to_string(), true),
                ("fs_write".to_string(), true)
            ]
        );
        let plan = desk.undoable("t", None).unwrap();
        assert_eq!(names(&plan.items), ["/b.txt", "/a.txt"]);
        // /b.txt is new: putting it back deletes it.
        assert_eq!(plan.tools, ["run_js", "fs_write", "fs_delete"]);
        assert!(plan.irreversible.is_empty());
        let report = undo(&desk, "t").await;
        assert_eq!(names(&report.undone), ["/b.txt", "/a.txt"]);
        assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "old");
        assert_eq!(text_of(&vfs, "/b.txt").await, None);
    }

    #[tokio::test]
    async fn guard_a_write_of_run_js_allowed_as_undoable_is_not_made_unkept() {
        let (vfs, _) = workspace();
        put(&vfs, "/a.txt", "old").await;
        let desk = desk();
        let journal = desk.open("t");
        let (_server, mut config) = scripted(
            vec![run_js("await fs.writeFile('/a.txt', 'from js'); 1")],
            Arc::default(),
        )
        .await;
        mount(&mut config, &vfs);
        config.sandbox = Some(SandboxConfig::default());
        let forget = desk.clone();
        asks(&mut config, true, move |tool| {
            if tool == "fs_write" {
                forget.forget_undo(Some("t"));
            }
        });
        run(config, Some(journal)).await;
        assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "old");
    }
}

// ── what the way back takes ──

fn refusing(tool: &'static str) -> UndoDenies {
    Arc::new(move |name: &str| name == tool)
}

fn deny(config: &mut AgentConfig, tool: &str) {
    let approval = config.tool_approval.as_mut().expect("asks() first");
    approval.rules.insert(tool.into(), ToolPermission::Deny);
}

#[tokio::test]
async fn guard_what_the_rules_refuse_is_not_put_back() {
    let (vfs, _) = workspace();
    put(&vfs, "/old.txt", "old").await;
    let desk = desk();
    let calls = vec![write("/old.txt", "x"), write("/new.txt", "made")];
    task(&desk, "t", &vfs, calls).await;
    // A file that was not there is put back by deleting it.
    let no_delete = refusing("fs_delete");
    let plan = desk.undoable("t", Some(&no_delete)).unwrap();
    assert_eq!(names(&plan.items), ["/old.txt"]);
    assert_eq!(names(&plan.denied), ["/new.txt"]);
    assert_eq!(plan.tools, ["fs_write"]);
    let report = desk.undo("t", Some(&plan), Some(&no_delete)).await.unwrap();
    assert_eq!(names(&report.undone), ["/old.txt"]);
    assert_eq!(names(&report.denied), ["/new.txt"]);
    assert_eq!(
        render_task_undo(&report),
        "Put back as before the task: 1 thing. Not put back, the rules here do not allow what it takes: 1 thing."
    );
    assert_eq!(text_of(&vfs, "/new.txt").await.as_deref(), Some("made"));
    // With the rules changed, what was left is still there to be put back.
    assert_eq!(names(&undo(&desk, "t").await.undone), ["/new.txt"]);
    assert_eq!(text_of(&vfs, "/new.txt").await, None);
}

#[tokio::test]
async fn guard_a_deleted_file_is_not_written_back_where_writing_is_refused() {
    let (vfs, _) = workspace();
    put(&vfs, "/gone.txt", "old").await;
    let desk = desk();
    task(&desk, "t", &vfs, vec![delete("/gone.txt")]).await;
    let no_write = refusing("fs_write");
    let report = desk.undo("t", None, Some(&no_write)).await.unwrap();
    assert_eq!(names(&report.denied), ["/gone.txt"]);
    assert_eq!(text_of(&vfs, "/gone.txt").await, None);
}

/// One version made of several steps takes what each of them took.
#[tokio::test]
async fn guard_a_joined_version_takes_what_its_steps_took() {
    let (vfs, _) = workspace();
    put(&vfs, "/d.txt", "old").await;
    let desk = desk();
    let calls = vec![delete("/d.txt"), write("/d.txt", "new")];
    task(&desk, "t", &vfs, calls).await;
    let plan = desk.undoable("t", Some(&refusing("fs_delete"))).unwrap();
    assert_eq!(names(&plan.denied), ["/d.txt"]);
    assert_eq!(names(&undo(&desk, "t").await.undone), ["/d.txt"]);
    assert_eq!(text_of(&vfs, "/d.txt").await.as_deref(), Some("old"));
}

/// A file the person removed between the read and the delete is not the task's to bring back.
#[tokio::test]
async fn guard_a_deletion_that_found_nothing_is_not_undone() {
    let (vfs, store) = workspace();
    put(&vfs, "/a.txt", "old").await;
    let (_server, mut config) = scripted(vec![delete("/a.txt")], Arc::default()).await;
    mount(&mut config, &vfs);
    let desk = desk();
    // The read before the change finds the file, the delete's own does not.
    store.vanish.store(2, Ordering::SeqCst);
    run(config, Some(desk.open("t"))).await;
    assert_eq!(undo(&desk, "t").await, TaskUndoReport::default());
    assert_eq!(text_of(&vfs, "/a.txt").await, None);
}

/// What the rules refuse to put back keeps back itself and the changes before it, which are
/// reached only through it; the later ones go back, and the thing is said to be put back in part.
#[tokio::test]
async fn guard_a_change_the_rules_refuse_keeps_back_the_ones_before_it_not_those_after() {
    let (vfs, _) = workspace();
    let desk = desk();
    let journal = desk.open("t");
    // The first write makes the file, so its way back deletes; the person writes in between.
    run_calls(&vfs, journal.clone(), vec![write("/c.txt", "A")]).await;
    put(&vfs, "/c.txt", "the person's").await;
    run_calls(&vfs, journal, vec![write("/c.txt", "B")]).await;
    let no_delete = refusing("fs_delete");
    let plan = desk.undoable("t", Some(&no_delete)).unwrap();
    // Offered once, as what goes back only in part.
    assert_eq!(names(&plan.partly), ["/c.txt"]);
    assert!(plan.items.is_empty() && plan.denied.is_empty(), "{plan:?}");
    assert_eq!(plan.tools, ["fs_write"]);
    let report = desk.undo("t", None, Some(&no_delete)).await.unwrap();
    assert!(report.undone.is_empty(), "{report:?}");
    assert_eq!(names(&report.partly), ["/c.txt"]);
    assert!(report.denied.is_empty(), "{report:?}");
    assert_eq!(
        text_of(&vfs, "/c.txt").await.as_deref(),
        Some("the person's")
    );
}

#[tokio::test]
async fn guard_a_refused_last_change_keeps_back_everything_before_it() {
    let (vfs, _) = workspace();
    put(&vfs, "/c.txt", "old").await;
    let desk = desk();
    let journal = desk.open("t");
    run_calls(&vfs, journal.clone(), vec![write("/c.txt", "new")]).await;
    // Written in between, so the two are not one version.
    put(&vfs, "/c.txt", "the person's").await;
    run_calls(&vfs, journal, vec![delete("/c.txt")]).await;
    // The deletion takes its own tool; the write before it is reached only through it.
    let no_delete = refusing("fs_delete");
    let plan = desk.undoable("t", Some(&no_delete)).unwrap();
    assert!(plan.items.is_empty() && plan.tools.is_empty(), "{plan:?}");
    assert_eq!(names(&plan.denied), ["/c.txt"]);
    let report = desk.undo("t", None, Some(&no_delete)).await.unwrap();
    assert!(
        report.undone.is_empty() && report.partly.is_empty(),
        "{report:?}"
    );
    assert_eq!(names(&report.denied), ["/c.txt"]);
    assert_eq!(text_of(&vfs, "/c.txt").await, None);
}

#[tokio::test]
async fn guard_a_call_whose_way_back_the_rules_refuse_is_not_called_undoable() {
    // Under the names the file tools are made with, with a prefix, and mounted under others.
    for (prefix, writes, deletes) in [
        ("fs_", "fs_write", "fs_delete"),
        ("notes_", "notes_write", "notes_delete"),
        ("fs_", "fs_write", "remove"),
    ] {
        let (vfs, _) = workspace();
        put(&vfs, "/old.txt", "old").await;
        let (_server, mut config) = scripted(
            vec![
                (writes, json!({"path": "/new.txt", "content": "x"})),
                (writes, json!({"path": "/old.txt", "content": "x"})),
            ],
            Arc::default(),
        )
        .await;
        let options = FileToolsOptions {
            prefix: prefix.into(),
            ..Default::default()
        };
        for (name, tool) in create_file_tools(vfs.clone(), &options) {
            let name = if name.ends_with("delete") {
                deletes.to_string()
            } else {
                name
            };
            config.tools.insert(name, tool);
        }
        let asked = asks(&mut config, true, |_| {});
        deny(&mut config, deletes);
        let desk = desk();
        run(config, Some(desk.open("t"))).await;
        // A new file takes a deletion to go back; one that was there takes a write.
        assert_eq!(
            *asked.lock().unwrap(),
            [(writes.to_string(), false), (writes.to_string(), true)],
            "{deletes}"
        );
        // The same names go on the record of what was written.
        let refused: UndoDenies = Arc::new(move |tool: &str| tool == deletes);
        let plan = desk.undoable("t", Some(&refused)).unwrap();
        assert_eq!(names(&plan.denied), ["/new.txt"], "{deletes}");
    }
}

#[tokio::test]
async fn guard_a_lesson_whose_way_back_the_rules_refuse_is_not_called_undoable() {
    let store = two_lessons().await;
    let (_server, mut config) = scripted(
        vec![
            ("save_skill", lesson("new-one")),
            ("save_skill", lesson("old-one")),
        ],
        Arc::default(),
    )
    .await;
    config.learning = Some(learned(store.clone()));
    let asked = asks(&mut config, true, |_| {});
    deny(&mut config, "forget_skill");
    let desk = desk();
    run(config, Some(desk.open("t"))).await;
    assert_eq!(
        *asked.lock().unwrap(),
        [
            ("save_skill".to_string(), false),
            ("save_skill".to_string(), true)
        ]
    );
    let plan = desk.undoable("t", Some(&refusing("forget_skill"))).unwrap();
    assert_eq!(names(&plan.items), ["old-one"]);
    assert_eq!(names(&plan.denied), ["new-one"]);
}

// ── a notebook that fails ──

#[derive(Clone, Copy, PartialEq)]
enum Fault {
    None,
    SaveRefused,
    SaveFailsAfter,
    SaveGarbled,
    RemoveRefused,
    RemoveFailsAfter,
    RemoveSaysNothing,
    DropsOrigin,
    KeepsFiles,
}

struct Faulty {
    inner: Arc<MemorySkillStore>,
    fault: Fault,
}

#[async_trait::async_trait]
impl SkillStore for Faulty {
    fn removes_only_what_it_saved(&self) -> bool {
        true
    }
    async fn list(&self) -> dudko_agent::Result<Vec<Skill>> {
        self.inner.list().await
    }
    async fn save(&self, mut skill: Skill) -> dudko_agent::Result<()> {
        match self.fault {
            Fault::SaveRefused => return Err(Error::msg("no room")),
            Fault::SaveGarbled => skill.content = "half of the words, and no more".into(),
            Fault::DropsOrigin => skill.origin = None,
            Fault::KeepsFiles => {
                let kept = self.inner.list().await?;
                if let Some(old) = kept.into_iter().find(|s| s.name == skill.name) {
                    skill.files = old.files;
                }
            }
            _ => {}
        }
        self.inner.save(skill).await?;
        match self.fault {
            Fault::SaveFailsAfter | Fault::SaveGarbled => Err(Error::msg("the answer was lost")),
            _ => Ok(()),
        }
    }
    async fn remove(&self, name: &str) -> dudko_agent::Result<bool> {
        match self.fault {
            Fault::RemoveRefused => Err(Error::msg("locked")),
            Fault::RemoveFailsAfter => {
                self.inner.remove(name).await?;
                Err(Error::msg("the answer was lost"))
            }
            Fault::RemoveSaysNothing => Ok(false),
            _ => self.inner.remove(name).await,
        }
    }
}

/// One task that makes `calls` over the notebook of `two_lessons`, whose lesson `gone-one` was
/// written in this session (`forget_skill` takes only those).
async fn over_a_faulty_notebook(fault: Fault, calls: Calls) -> (UndoDesk, Arc<MemorySkillStore>) {
    let inner = two_lessons().await;
    let (_server, mut config) = scripted(calls, Arc::default()).await;
    config.learning = Some(learned(Arc::new(Faulty {
        inner: inner.clone(),
        fault,
    })));
    let desk = desk();
    run(config, Some(desk.open("t"))).await;
    (desk, inner)
}

async fn lesson_text(store: &MemorySkillStore, name: &str) -> Option<String> {
    let all = stored(store).await;
    all.into_iter().find(|s| s.name == name).map(|s| s.content)
}

#[tokio::test]
async fn guard_what_the_notebook_did_with_a_change_is_what_is_undone() {
    let save = || vec![("save_skill", lesson("new-one"))];
    // Not written at all: nothing of the task's.
    let (desk, _) = over_a_faulty_notebook(Fault::SaveRefused, save()).await;
    assert_eq!(undo(&desk, "t").await, TaskUndoReport::default());

    // Written although it said otherwise: forgotten again.
    let (desk, store) = over_a_faulty_notebook(Fault::SaveFailsAfter, save()).await;
    assert_eq!(names(&undo(&desk, "t").await.undone), ["new-one"]);
    assert_eq!(lesson_text(&store, "new-one").await, None);

    // Something else is there now: told, never acted on.
    let (desk, store) = over_a_faulty_notebook(Fault::SaveGarbled, save()).await;
    let report = undo(&desk, "t").await;
    assert!(report.undone.is_empty(), "{report:?}");
    assert_eq!(report.irreversible[0].unsure, 1);
    assert!(lesson_text(&store, "new-one").await.is_some());

    // A store that keeps no record of the writing still has the task's words.
    let (desk, store) = over_a_faulty_notebook(Fault::DropsOrigin, save()).await;
    assert_eq!(names(&undo(&desk, "t").await.undone), ["new-one"]);
    assert_eq!(lesson_text(&store, "new-one").await, None);
}

#[tokio::test]
async fn guard_a_removal_that_was_not_made_or_not_known_is_not_undone() {
    // `forget_skill` takes only a lesson the agent learned: write it first, then forget it.
    let calls = || {
        vec![
            ("save_skill", lesson("mine-one")),
            ("forget_skill", json!({"name": "mine-one"})),
        ]
    };
    // It is still there: the write stays the task's change, and that is what goes back.
    for fault in [Fault::RemoveRefused, Fault::RemoveSaysNothing] {
        let (desk, store) = over_a_faulty_notebook(fault, calls()).await;
        let report = undo(&desk, "t").await;
        assert!(report.irreversible.is_empty(), "{report:?}");
        // The undo's own removal meets the same fault.
        if fault == Fault::RemoveRefused {
            assert_eq!(names(&report.failed), ["mine-one"]);
        }
        assert!(lesson_text(&store, "mine-one").await.is_some());
        // Removed by somebody else afterwards: not brought back.
        let (desk, store) = over_a_faulty_notebook(fault, calls()).await;
        store.remove("mine-one").await.unwrap();
        let report = undo(&desk, "t").await;
        assert!(report.irreversible.is_empty(), "{report:?}");
        assert_eq!(lesson_text(&store, "mine-one").await, None, "{report:?}");
    }
    // Gone, and nobody can say by whom: not brought back.
    let (desk, store) = over_a_faulty_notebook(Fault::RemoveFailsAfter, calls()).await;
    let report = undo(&desk, "t").await;
    assert_eq!(report.irreversible[0].tool.as_deref(), Some("forget_skill"));
    assert_eq!(report.irreversible[0].unsure, 1);
    assert_eq!(lesson_text(&store, "mine-one").await, None);
}

#[tokio::test]
async fn guard_a_lessons_files_come_back_with_it() {
    let file = SkillFile {
        path: "steps.md".into(),
        content: "the steps".into(),
    };
    for fault in [Fault::None, Fault::KeepsFiles] {
        let inner = two_lessons().await;
        let mut with_files = stored(&inner)
            .await
            .into_iter()
            .find(|s| s.name == "old-one")
            .unwrap();
        with_files.files = vec![file.clone()];
        inner.save(with_files.clone()).await.unwrap();
        let (_server, mut config) =
            scripted(vec![("save_skill", lesson("old-one"))], Arc::default()).await;
        config.learning = Some(learned(Arc::new(Faulty {
            inner: inner.clone(),
            fault,
        })));
        let desk = desk();
        run(config, Some(desk.open("t"))).await;
        assert_eq!(names(&undo(&desk, "t").await.undone), ["old-one"]);
        assert!(stored(&inner).await.contains(&with_files));
    }
}

#[tokio::test]
async fn guard_a_lesson_whose_files_changed_since_is_left() {
    let store = two_lessons().await;
    let (_server, mut config) =
        scripted(vec![("save_skill", lesson("new-one"))], Arc::default()).await;
    config.learning = Some(learned(store.clone()));
    let desk = desk();
    run(config, Some(desk.open("t"))).await;
    let mut theirs = stored(&store)
        .await
        .into_iter()
        .find(|s| s.name == "new-one")
        .unwrap();
    theirs.files = vec![SkillFile {
        path: "mine.md".into(),
        content: "added by hand".into(),
    }];
    store.save(theirs.clone()).await.unwrap();
    assert_eq!(names(&undo(&desk, "t").await.changed), ["new-one"]);
    assert!(stored(&store).await.contains(&theirs));
}

#[cfg(feature = "sandbox")]
#[tokio::test]
async fn guard_a_program_write_whose_way_back_the_rules_refuse_is_not_called_undoable() {
    let (vfs, _) = workspace();
    put(&vfs, "/old.txt", "old").await;
    let code = "await fs.writeFile('/new.txt', 'x'); await fs.writeFile('/old.txt', 'x'); 1";
    let (_server, mut config) =
        scripted(vec![("run_js", json!({"code": code}))], Arc::default()).await;
    mount(&mut config, &vfs);
    config.sandbox = Some(dudko_agent::sandbox::SandboxConfig::default());
    let asked = asks(&mut config, true, |_| {});
    deny(&mut config, "fs_delete");
    let desk = desk();
    run(config, Some(desk.open("t"))).await;
    assert_eq!(
        *asked.lock().unwrap(),
        [
            ("run_js".to_string(), false),
            ("fs_write".to_string(), false),
            ("fs_write".to_string(), true)
        ]
    );
    let plan = desk.undoable("t", Some(&refusing("fs_delete"))).unwrap();
    assert_eq!(names(&plan.denied), ["/new.txt"]);
    assert_eq!(names(&plan.items), ["/old.txt"]);
}

fn waiting_little() -> Arc<UndoDesk> {
    let options = TaskUndoOptions {
        wait_ms: Some(200),
        ..Default::default()
    };
    Arc::new(create_undo_desk(options).unwrap())
}

/// An undo that stopped waiting for a file's turn reports it busy, puts the rest back and writes
/// nothing later.
#[tokio::test]
async fn guard_a_way_back_that_left_its_turn_is_busy_and_never_made_later() {
    let (vfs, store) = workspace();
    put(&vfs, "/a.txt", "old").await;
    put(&vfs, "/b.txt", "old").await;
    let desk = waiting_little();
    let calls = vec![write("/a.txt", "new"), write("/b.txt", "new")];
    task(&desk, "t", &vfs, calls).await;
    // Somebody's write of one of the files does not end.
    let (_server, mut config) = scripted(vec![write("/b.txt", "theirs")], Arc::default()).await;
    mount(&mut config, &vfs);
    store.hold.store(true, Ordering::SeqCst);
    let going = tokio::spawn(run(config, None));
    store.held.notified().await;
    let within = Duration::from_secs(10);
    let report = tokio::time::timeout(within, undo(&desk, "t"))
        .await
        .expect("the undo returns");
    assert_eq!(names(&report.busy), ["/b.txt"], "{report:?}");
    assert_eq!(names(&report.undone), ["/a.txt"]);
    // That write is given up with nothing made, and the turn is free.
    going.abort();
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(text_of(&vfs, "/b.txt").await.as_deref(), Some("new"));
    assert_eq!(names(&undo(&desk, "t").await.undone), ["/b.txt"]);
    assert_eq!(text_of(&vfs, "/b.txt").await.as_deref(), Some("old"));
}

#[tokio::test]
async fn guard_a_lesson_still_being_written_is_busy_and_never_put_back_later() {
    let store = Arc::new(Held::default());
    let desk = waiting_little();
    rewrite(store.clone(), "one", FIRST, Some(desk.open("t"))).await;
    rewrite(store.clone(), "two", FIRST, Some(desk.open("t"))).await;
    store.hold.store(true, Ordering::SeqCst);
    let going = tokio::spawn(rewrite(store.clone(), "one", SECOND, None));
    store.held.notified().await;
    let within = Duration::from_secs(10);
    let report = tokio::time::timeout(within, undo(&desk, "t"))
        .await
        .expect("the undo returns");
    assert_eq!(names(&report.busy), ["one"], "{report:?}");
    assert_eq!(names(&report.undone), ["two"]);
    going.abort();
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(steps_of(&store, "one").await, FIRST);
    assert_eq!(names(&undo(&desk, "t").await.undone), ["one"]);
    assert!(store.list().await.unwrap().is_empty());
}

fn waiting_for(ms: u64) -> Arc<UndoDesk> {
    let options = TaskUndoOptions {
        wait_ms: Some(ms),
        ..Default::default()
    };
    Arc::new(create_undo_desk(options).unwrap())
}

fn undo_meanwhile(desk: &Arc<UndoDesk>) -> tokio::task::JoinHandle<TaskUndoReport> {
    let desk = desk.clone();
    tokio::spawn(async move { undo(&desk, "t").await })
}

/// Well under what the undo of these tests waits.
const SOON: Duration = Duration::from_millis(600);

/// An undo that waits for a turn holds up nobody: not the rest of the task, not an undo asked
/// right after, and not a run with no journal - neither while it waits nor once it gave up.
#[tokio::test]
async fn guard_an_undo_waiting_for_a_lesson_holds_up_nobody() {
    let (vfs, _) = workspace();
    put(&vfs, "/a.txt", "old").await;
    let store = Arc::new(Held::default());
    let desk = waiting_for(1_500);
    task(&desk, "t", &vfs, vec![write("/a.txt", "new")]).await;
    rewrite(store.clone(), "tip", FIRST, Some(desk.open("t"))).await;
    // Another run's save of that lesson does not end.
    store.hold.store(true, Ordering::SeqCst);
    let hanging = tokio::spawn(rewrite(store.clone(), "tip", SECOND, None));
    store.held.notified().await;
    let going = undo_meanwhile(&desk);
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(!going.is_finished());
    let save = |store: Arc<dyn SkillStore>| {
        tokio::time::timeout(SOON, rewrite(store, "tip", SECOND, None))
    };
    save(store.clone())
        .await
        .expect("a save is not held up by a waiting undo");
    // Nor one of another store, of the same name.
    let other: Arc<dyn SkillStore> = Arc::new(MemorySkillStore::default());
    save(other).await.expect("another store takes no turn");
    let report = going.await.unwrap();
    assert_eq!(names(&report.busy), ["tip"], "{report:?}");
    assert_eq!(names(&report.undone), ["/a.txt"]);
    assert_eq!(text_of(&vfs, "/a.txt").await.as_deref(), Some("old"));
    let again = undo(&desk, "t").await;
    assert_eq!(names(&again.busy), ["tip"], "{again:?}");
    assert!(again.failed.is_empty(), "{again:?}");
    save(store.clone())
        .await
        .expect("a save is not held up by an undo that gave up");
    hanging.abort();
    // Those saves are somebody else's: the lesson is left.
    assert_eq!(names(&undo(&desk, "t").await.changed), ["tip"]);
}

#[tokio::test]
async fn guard_an_undo_waiting_for_a_file_holds_up_nobody() {
    let (vfs, store) = workspace();
    put(&vfs, "/a.txt", "old").await;
    let desk = waiting_for(1_500);
    task(&desk, "t", &vfs, vec![write("/a.txt", "new")]).await;
    let theirs = |text: &'static str| {
        let vfs = vfs.clone();
        async move {
            let (_server, mut config) = scripted(vec![write("/a.txt", text)], Arc::default()).await;
            mount(&mut config, &vfs);
            run(config, None).await;
        }
    };
    // Another run's write of that file does not end.
    store.hold.store(true, Ordering::SeqCst);
    let hanging = tokio::spawn(theirs("slow"));
    store.held.notified().await;
    let going = undo_meanwhile(&desk);
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(!going.is_finished());
    tokio::time::timeout(SOON, theirs("fast"))
        .await
        .expect("a write is not held up by a waiting undo");
    let report = going.await.unwrap();
    assert_eq!(names(&report.busy), ["/a.txt"], "{report:?}");
    let again = undo(&desk, "t").await;
    assert_eq!(names(&again.busy), ["/a.txt"], "{again:?}");
    assert!(again.failed.is_empty(), "{again:?}");
    tokio::time::timeout(SOON, theirs("faster"))
        .await
        .expect("a write is not held up by an undo that gave up");
    hanging.abort();
    assert_eq!(names(&undo(&desk, "t").await.changed), ["/a.txt"]);
    assert_eq!(text_of(&vfs, "/a.txt").await.as_deref(), Some("faster"));
}

/// A run that was stopped while its change waited for an undo never makes it.
#[tokio::test]
async fn guard_a_change_waiting_for_an_undo_is_not_made_once_its_run_is_stopped() {
    let calls = vec![
        write("/a.txt", "theirs"),
        delete("/a.txt"),
        #[cfg(feature = "sandbox")]
        (
            "run_js",
            json!({"code": "await fs.writeFile('/a.txt', 'theirs'); 1"}),
        ),
    ];
    for call in calls {
        let (vfs, store) = workspace();
        put(&vfs, "/a.txt", "old").await;
        let desk = desk();
        task(&desk, "t", &vfs, vec![write("/a.txt", "new")]).await;
        let (server, mut config) = scripted(vec![call.clone()], Arc::default()).await;
        mount(&mut config, &vfs);
        #[cfg(feature = "sandbox")]
        {
            config.sandbox = Some(Default::default());
        }
        store.hold.store(true, Ordering::SeqCst);
        let undoing = {
            let desk = desk.clone();
            tokio::spawn(async move { undo(&desk, "t").await })
        };
        store.held.notified().await;
        stop_while_it_waits(server, config).await;
        store.go.notify_one();
        assert_eq!(names(&undoing.await.unwrap().undone), ["/a.txt"]);
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert_eq!(
            text_of(&vfs, "/a.txt").await.as_deref(),
            Some("old"),
            "{call:?}"
        );
    }
}

#[tokio::test]
async fn guard_a_lesson_change_waiting_for_an_undo_is_not_made_once_its_run_is_stopped() {
    let mut save = lesson("one");
    save["instructions"] = json!("what somebody wrote meanwhile");
    for call in [
        ("save_skill", save),
        ("forget_skill", json!({"name": "one"})),
    ] {
        let store = Arc::new(Held::default());
        rewrite(store.clone(), "one", FIRST, None).await;
        let desk = Arc::new(desk());
        rewrite(store.clone(), "one", SECOND, Some(desk.open("t"))).await;
        let (server, mut config) = scripted(vec![call.clone()], Arc::default()).await;
        config.learning = Some(learned(store.clone()));
        store.hold.store(true, Ordering::SeqCst);
        let undoing = {
            let desk = desk.clone();
            tokio::spawn(async move { undo(&desk, "t").await })
        };
        store.held.notified().await;
        stop_while_it_waits(server, config).await;
        store.go.notify_one();
        assert_eq!(names(&undoing.await.unwrap().undone), ["one"]);
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert_eq!(steps_of(&store, "one").await, FIRST, "{call:?}");
    }
}

/// A run without a journal, stopped once its one change has had the time to start waiting.
async fn stop_while_it_waits(server: common::Server, config: AgentConfig) {
    let stop = CancellationToken::new();
    let options = RunOptions {
        cancel: Some(stop.clone()),
        ..Default::default()
    };
    let running = tokio::spawn(run_with(config, options));
    while server.requests().is_empty() {
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(!running.is_finished(), "the change did not wait");
    stop.cancel();
    let (result, _) = tokio::time::timeout(Duration::from_secs(10), running)
        .await
        .expect("a stop ends the wait")
        .unwrap();
    assert!(result.stopped);
}

/// A version put back twice is still every version it was: v0, T1, T2, undo T2, T3, undo T3,
/// undo T1 ends at v0.
#[tokio::test]
async fn guard_a_version_put_back_twice_is_still_every_version_it_was() {
    let (vfs, _) = workspace();
    put(&vfs, "/a.txt", "v0").await;
    let desk = desk();
    task(&desk, "one", &vfs, vec![write("/a.txt", "v1")]).await;
    task(&desk, "two", &vfs, vec![write("/a.txt", "v2")]).await;
    assert_eq!(names(&undo(&desk, "two").await.undone), ["/a.txt"]);
    task(&desk, "three", &vfs, vec![write("/a.txt", "v3")]).await;
    assert_eq!(names(&undo(&desk, "three").await.undone), ["/a.txt"]);
    assert_eq!(names(&undo(&desk, "one").await.undone), ["/a.txt"]);
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "v0");
}

/// A store that stamps a file with a time of its own, as one over a storage port does: what the
/// file system answered a write with is not the time that is kept.
#[derive(Default)]
struct Stamping {
    inner: MemoryVfsStore,
    at: AtomicU64,
    put_ms: u64,
}

impl VfsStore for Stamping {
    fn get(&self, key: &str) -> BoxFuture<'_, dudko_agent::Result<Option<VirtualFile>>> {
        self.inner.get(key)
    }
    fn put(&self, key: &str, mut file: VirtualFile) -> BoxFuture<'_, dudko_agent::Result<()>> {
        let key = key.to_string();
        async move {
            if self.put_ms > 0 {
                tokio::time::sleep(Duration::from_millis(self.put_ms)).await;
            }
            file.updated_at = 7 * (1 + self.at.fetch_add(1, Ordering::SeqCst));
            self.inner.put(&key, file).await
        }
        .boxed()
    }
    fn delete(&self, key: &str) -> BoxFuture<'_, dudko_agent::Result<()>> {
        self.inner.delete(key)
    }
    fn all(&self, prefix: &str) -> BoxFuture<'_, dudko_agent::Result<Vec<VirtualFile>>> {
        self.inner.all(prefix)
    }
}

/// A workspace over such a store, with `a.txt` there already.
async fn stamped(put_ms: u64) -> Arc<VirtualFileSystem> {
    let store = Arc::new(Stamping {
        put_ms,
        ..Default::default()
    });
    let vfs = Arc::new(VirtualFileSystem::new().with_store(store));
    put(&vfs, "/a.txt", "v0").await;
    vfs
}

#[tokio::test]
async fn guard_over_a_store_that_stamps_its_own_time_what_a_task_wrote_is_put_back() {
    for put_ms in [0, 3] {
        let (vfs, desk) = (stamped(put_ms).await, desk());
        task(&desk, "t", &vfs, vec![write("/a.txt", "v1")]).await;
        let report = undo(&desk, "t").await;
        assert_eq!(names(&report.undone), ["/a.txt"], "{put_ms}: {report:?}");
        assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "v0");
    }
}

#[tokio::test]
async fn guard_over_a_store_that_stamps_its_own_time_writes_one_after_another_are_one_change() {
    for put_ms in [0, 3] {
        let (vfs, desk) = (stamped(put_ms).await, desk());
        let add = json!({"path": "/a.txt", "content": "+", "append": true});
        let calls = vec![write("/a.txt", "v1"), ("fs_write", add)];
        task(&desk, "t", &vfs, calls).await;
        let report = undo(&desk, "t").await;
        assert_eq!(names(&report.undone), ["/a.txt"], "{put_ms}: {report:?}");
        assert!(report.changed.is_empty(), "{put_ms}: {report:?}");
        assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "v0");
    }
}

#[tokio::test]
async fn guard_over_a_store_that_stamps_its_own_time_an_earlier_change_goes_back_after_a_later_one()
{
    for put_ms in [0, 3] {
        let (vfs, desk) = (stamped(put_ms).await, desk());
        task(&desk, "one", &vfs, vec![write("/a.txt", "v1")]).await;
        task(&desk, "two", &vfs, vec![write("/a.txt", "v2")]).await;
        assert_eq!(names(&undo(&desk, "two").await.undone), ["/a.txt"]);
        assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "v1");
        let report = undo(&desk, "one").await;
        assert_eq!(names(&report.undone), ["/a.txt"], "{put_ms}: {report:?}");
        assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "v0");
    }
}

/// A clock that does not move: only what is read back tells a write that was overtaken.
#[tokio::test]
async fn guard_a_write_overtaken_before_it_was_seen_is_not_taken_for_what_is_there() {
    let store = Arc::new(Flaky::default());
    let vfs = VirtualFileSystem::new()
        .with_store(store.clone())
        .with_clock(|| 7);
    let vfs = Arc::new(vfs);
    put(&vfs, "/a.txt", "old").await;
    let desk = desk();
    *store.then.lock().unwrap() = Some("overtaken".into());
    task(&desk, "t", &vfs, vec![write("/a.txt", "new")]).await;
    // The same words, by the person.
    put(&vfs, "/a.txt", "new").await;
    assert_eq!(names(&undo(&desk, "t").await.changed), ["/a.txt"]);
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "new");
}

/// The lesson's case of "a kept write that is only waiting" (`hung_store`).
#[tokio::test]
async fn guard_a_run_without_undo_is_not_held_by_a_lesson_save_that_is_only_waiting() {
    let store = Arc::new(Held::default());
    rewrite(store.clone(), "one", FIRST, None).await;
    let desk = desk();
    // A task holds a way back in the store: its changes take turns from here on.
    rewrite(store.clone(), "two", FIRST, Some(desk.open("t"))).await;
    store.hold.store(true, Ordering::SeqCst);
    let hung = tokio::spawn(rewrite(
        store.clone(),
        "one",
        "a third way, and this save of it hangs",
        None,
    ));
    store.held.notified().await;
    let journal = desk.open("u");
    let mut queued = tokio::spawn(rewrite(store.clone(), "one", SECOND, Some(journal)));
    assert!(!awhile(&mut queued).await, "the task's save did not wait");
    let third = rewrite(
        store.clone(),
        "one",
        "a fourth way, whose save goes at once",
        None,
    );
    let third = tokio::time::timeout(Duration::from_secs(5), third);
    third.await.expect("the run without undo waited");
    store.go.notify_one();
    hung.await.unwrap();
    queued.await.unwrap();
    assert_eq!(steps_of(&store, "one").await, SECOND);
}

/// A store that hangs, and what an undo, a task and a run without undo do meanwhile. The browser,
/// Node and Dart cores have the same table under the same names (in their task undo tests).
mod hung_store {
    use super::*;

    const WITHIN: Duration = Duration::from_secs(5);

    async fn ends<T>(work: impl Future<Output = T>, what: &str) -> T {
        let done = tokio::time::timeout(WITHIN, work).await;
        done.unwrap_or_else(|_| panic!("{what} waited"))
    }

    /// A run with no journal that writes `content` to `path`.
    async fn plain(vfs: Arc<VirtualFileSystem>, path: &'static str, content: &'static str) {
        let (_server, mut config) = scripted(vec![write(path, content)], Arc::default()).await;
        mount(&mut config, &vfs);
        run(config, None).await;
    }

    type Going = (
        common::Server,
        tokio::task::JoinHandle<(RunResult, Vec<Value>)>,
    );

    /// A run of `/a.md = content` that is going, once the model has been asked and it has had the
    /// time to start waiting for its turn; with the server it goes on asking.
    async fn started(
        vfs: &Arc<VirtualFileSystem>,
        content: &'static str,
        options: RunOptions,
    ) -> Going {
        let (server, mut config) = scripted(vec![write("/a.md", content)], Arc::default()).await;
        mount(&mut config, vfs);
        let mut running = tokio::spawn(run_with(config, options));
        while server.requests().is_empty() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert!(!awhile(&mut running).await, "{content} did not wait");
        (server, running)
    }

    /// A write of `/a.md` that hangs: the run that makes it.
    async fn hang(store: &Flaky, vfs: &Arc<VirtualFileSystem>) -> tokio::task::JoinHandle<()> {
        store.hold.store(true, Ordering::SeqCst);
        let hung = tokio::spawn(plain(vfs.clone(), "/a.md", "hung"));
        ends(store.held.notified(), "the hung write").await;
        hung
    }

    /// A task `t` that wrote a new `/b.md` and then `/a.md` over `v0`, on a desk that waits `ms`.
    async fn done(ms: u64) -> (Arc<UndoDesk>, Arc<VirtualFileSystem>, Arc<Flaky>) {
        let (vfs, store) = workspace();
        put(&vfs, "/a.md", "v0").await;
        let desk = waiting_for(ms);
        let calls = vec![write("/b.md", "new"), write("/a.md", "v1")];
        task(&desk, "t", &vfs, calls).await;
        (desk, vfs, store)
    }

    #[tokio::test]
    async fn another_runs_write_of_the_file() {
        let (desk, vfs, store) = done(200).await;
        let hung = hang(&store, &vfs).await;
        let report = ends(undo(&desk, "t"), "the undo").await;
        assert_eq!(names(&report.busy), ["/a.md"], "{report:?}");
        assert_eq!(names(&report.undone), ["/b.md"]);
        // Given up with nothing made.
        hung.abort();
        let _ = hung.await;
        let report = ends(undo(&desk, "t"), "the second undo").await;
        assert_eq!(names(&report.undone), ["/a.md"], "{report:?}");
        assert_eq!(text_of(&vfs, "/a.md").await.as_deref(), Some("v0"));
    }

    #[tokio::test]
    async fn another_runs_save_of_a_lesson() {
        let store = Arc::new(Held::default());
        rewrite(store.clone(), "one", FIRST, None).await;
        let desk = waiting_for(200);
        rewrite(store.clone(), "two", FIRST, Some(desk.open("t"))).await;
        rewrite(store.clone(), "one", SECOND, Some(desk.open("t"))).await;
        store.hold.store(true, Ordering::SeqCst);
        let hung = tokio::spawn(rewrite(
            store.clone(),
            "one",
            "a third way, and this save of it hangs",
            None,
        ));
        ends(store.held.notified(), "the hung save").await;
        let report = ends(undo(&desk, "t"), "the undo").await;
        assert_eq!(names(&report.busy), ["one"], "{report:?}");
        assert_eq!(names(&report.undone), ["two"]);
        hung.abort();
        let _ = hung.await;
        let report = ends(undo(&desk, "t"), "the second undo").await;
        assert_eq!(names(&report.undone), ["one"], "{report:?}");
        assert_eq!(steps_of(&store, "one").await, FIRST);
    }

    #[tokio::test]
    async fn the_undos_own_way_back() {
        let (desk, vfs, store) = done(200).await;
        store.hold.store(true, Ordering::SeqCst);
        let report = ends(undo(&desk, "t"), "the undo").await;
        assert_eq!(names(&report.busy), ["/a.md"], "{report:?}");
        assert_eq!(names(&report.undone), ["/b.md"]);
        ends(store.held.notified(), "the way back's write").await;
        // The way back holds the turn of its file: a later write of it waits, others go on.
        let mut later = tokio::spawn(plain(vfs.clone(), "/a.md", "later"));
        assert!(
            !awhile(&mut later).await,
            "a write of the file did not wait"
        );
        ends(plain(vfs.clone(), "/c.md", "c"), "a write of another file").await;
        store.go.notify_one();
        ends(later, "the later write").await.unwrap();
        assert_eq!(text_of(&vfs, "/a.md").await.as_deref(), Some("later"));
    }

    #[tokio::test]
    async fn a_run_without_undo_in_another_workspace_never_waits() {
        let (desk, vfs, store) = done(1_500).await;
        let notes = Arc::new(Held::default());
        // Boxed: so many runs in one future overflow the test's stack.
        Box::pin(rewrite(notes.clone(), "one", FIRST, None)).await;
        Box::pin(rewrite(notes.clone(), "one", SECOND, Some(desk.open("t")))).await;
        let hung = hang(&store, &vfs).await;
        notes.hold.store(true, Ordering::SeqCst);
        let saving = tokio::spawn(rewrite(
            notes.clone(),
            "one",
            "a third way, and this save of it hangs",
            None,
        ));
        ends(notes.held.notified(), "the hung save").await;
        let going = undo_meanwhile(&desk);
        // A workspace and a store of lessons whose changes are kept for an undo too.
        let (other, _) = workspace();
        Box::pin(task(&desk, "o", &other, vec![write("/a.md", "kept")])).await;
        let own = Arc::new(Held::default());
        Box::pin(rewrite(own.clone(), "one", FIRST, Some(desk.open("o")))).await;
        ends(
            Box::pin(plain(other.clone(), "/a.md", "other")),
            "the other run",
        )
        .await;
        assert_eq!(text_of(&other, "/a.md").await.as_deref(), Some("other"));
        let saved = Box::pin(rewrite(own.clone(), "one", SECOND, None));
        ends(saved, "the other save").await;
        assert_eq!(steps_of(&own, "one").await, SECOND);
        hung.abort();
        saving.abort();
        ends(going, "the undo").await.unwrap();
    }

    #[tokio::test]
    async fn a_run_without_undo_is_not_held_by_an_undo_that_is_only_waiting() {
        let (desk, vfs, store) = done(3_000).await;
        let hung = hang(&store, &vfs).await;
        let going = undo_meanwhile(&desk);
        tokio::time::sleep(Duration::from_millis(100)).await;
        ends(plain(vfs.clone(), "/a.md", "third"), "the run without undo").await;
        assert!(!going.is_finished());
        assert_eq!(text_of(&vfs, "/a.md").await.as_deref(), Some("third"));
        // The undo still waits for the first write, and then finds the file another's.
        store.go.notify_one();
        hung.await.unwrap();
        let report = ends(going, "the undo").await.unwrap();
        assert_eq!(names(&report.changed), ["/a.md"], "{report:?}");
        assert_eq!(text_of(&vfs, "/a.md").await.as_deref(), Some("hung"));
    }

    #[tokio::test]
    async fn a_run_without_undo_is_not_held_by_a_kept_write_that_is_only_waiting() {
        let (desk, vfs, store) = done(2_000).await;
        let hung = hang(&store, &vfs).await;
        let options = RunOptions {
            undo: Some(desk.open("u")),
            ..Default::default()
        };
        let (_model, queued) = started(&vfs, "kept", options).await;
        ends(plain(vfs.clone(), "/a.md", "third"), "the run without undo").await;
        assert_eq!(text_of(&vfs, "/a.md").await.as_deref(), Some("third"));
        // The task's write comes after every write it was behind, and is recorded as such.
        store.go.notify_one();
        hung.await.unwrap();
        ends(queued, "the task").await.unwrap();
        assert_eq!(text_of(&vfs, "/a.md").await.as_deref(), Some("kept"));
        assert_eq!(names(&undo(&desk, "u").await.undone), ["/a.md"]);
        assert_eq!(text_of(&vfs, "/a.md").await.as_deref(), Some("hung"));
    }

    #[tokio::test]
    async fn one_set_of_file_tools_a_run_without_undo_is_not_held_by_a_kept_write_that_is_only_waiting()
     {
        let (desk, vfs, store) = done(2_000).await;
        // Other tools hold the turn of the file.
        let hung = hang(&store, &vfs).await;
        let set = create_file_tools(vfs.clone(), &FileToolsOptions::default());
        let writing = async |content: &str| {
            let (server, mut config) =
                scripted(vec![write("/a.md", content)], Arc::default()).await;
            config.tools.extend(set.clone());
            (server, config)
        };
        // The one set both of these use: the task's write waits for its turn, the other goes.
        let (model, config) = writing("kept").await;
        let options = RunOptions {
            undo: Some(desk.open("u")),
            ..Default::default()
        };
        let mut queued = tokio::spawn(run_with(config, options));
        while model.requests().is_empty() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert!(!awhile(&mut queued).await, "the task's write did not wait");
        let (_other, config) = writing("third").await;
        ends(run(config, None), "the run without undo").await;
        assert_eq!(text_of(&vfs, "/a.md").await.as_deref(), Some("third"));
        store.go.notify_one();
        hung.await.unwrap();
        ends(queued, "the task").await.unwrap();
        assert_eq!(text_of(&vfs, "/a.md").await.as_deref(), Some("kept"));
    }

    #[tokio::test]
    async fn a_waiter_that_gives_up_leaves_the_queue() {
        let (desk, vfs, store) = done(200).await;
        let hung = hang(&store, &vfs).await;
        let report = ends(undo(&desk, "t"), "the undo").await;
        assert_eq!(names(&report.busy), ["/a.md"], "{report:?}");
        hung.abort();
        let _ = hung.await;
        // Nothing is left in the queue in front of these.
        ends(plain(vfs.clone(), "/a.md", "v1"), "a run without undo").await;
        ends(task(&desk, "u", &vfs, vec![write("/a.md", "v1")]), "a task").await;
        let report = ends(undo(&desk, "t"), "the next undo").await;
        assert_eq!(names(&report.changed), ["/a.md"], "{report:?}");
    }

    #[tokio::test]
    async fn a_stop_while_it_waits_and_nothing_is_written_later() {
        let (desk, vfs, store) = done(200).await;
        let written = || std::mem::take(&mut *store.written.lock().unwrap());
        written();
        store.hold.store(true, Ordering::SeqCst);
        let report = ends(undo(&desk, "t"), "the undo").await;
        assert_eq!(names(&report.busy), ["/a.md"], "{report:?}");
        ends(store.held.notified(), "the way back's write").await;
        // A task and a run without undo, both waiting behind the way back.
        let stop = CancellationToken::new();
        let options = |journal| RunOptions {
            undo: journal,
            cancel: Some(stop.clone()),
            ..Default::default()
        };
        let (_one, of_a_task) = started(&vfs, "of a task", options(Some(desk.open("u")))).await;
        let (_two, of_a_run) = started(&vfs, "of a run", options(None)).await;
        stop.cancel();
        ends(of_a_task, "the task").await.unwrap();
        ends(of_a_run, "the run").await.unwrap();
        store.go.notify_one();
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert_eq!(written(), ["v0"]);
        assert_eq!(text_of(&vfs, "/a.md").await.as_deref(), Some("v0"));
        // An undo that stopped waiting for its turn writes nothing later either.
        task(&desk, "v", &vfs, vec![write("/a.md", "v2")]).await;
        let hung = hang(&store, &vfs).await;
        let report = ends(undo(&desk, "v"), "the undo").await;
        assert_eq!(names(&report.busy), ["/a.md"], "{report:?}");
        hung.abort();
        let _ = hung.await;
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert_eq!(written(), ["v2"]);
        assert_eq!(text_of(&vfs, "/a.md").await.as_deref(), Some("v2"));
    }

    #[tokio::test]
    async fn undo_run_is_never_called_twice() {
        let release = Arc::new(Notify::new());
        let runs = Arc::new(AtomicU32::new(0));
        let (_server, mut config) = scripted(vec![("add_tag", json!({}))], Arc::default()).await;
        let (go, count) = (release.clone(), runs.clone());
        let add = define_tool("Add a tag.", json!({"type": "object"}), move |_, ctx| {
            let (go, count) = (go.clone(), count.clone());
            async move {
                let undo = tool_undo_of(&ctx).expect("a journal");
                undo.record(UndoableChange::new(
                    TaskUndoKind::Action,
                    "Add a tag",
                    1,
                    move |_gave_up| {
                        let (go, count) = (go.clone(), count.clone());
                        async move {
                            count.fetch_add(1, Ordering::SeqCst);
                            go.notified().await;
                            Ok(UndoOutcome::Undone)
                        }
                    },
                ))?;
                Ok(json!("done"))
            }
        });
        config
            .tools
            .insert("add_tag".into(), with_undo(add, |_, _| async { true }));
        let desk = waiting_for(200);
        run(config, Some(desk.open("t"))).await;
        for attempt in ["the first", "the second"] {
            let report = ends(undo(&desk, "t"), attempt).await;
            assert_eq!(names(&report.busy), ["Add a tag"], "{report:?}");
        }
        assert_eq!(runs.load(Ordering::SeqCst), 1);
        release.notify_one();
        let report = ends(undo(&desk, "t"), "the third").await;
        assert_eq!(names(&report.undone), ["Add a tag"], "{report:?}");
        assert_eq!(runs.load(Ordering::SeqCst), 1);
    }
}
