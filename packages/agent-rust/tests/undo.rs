//! Undoing what a task did, through whole runs against a scripted endpoint on loopback: the
//! workspace files, the consent gate, lessons, helpers and graph nodes, subagents of the host's,
//! a resume, and `run_js`. The journal's own rules are tested in `src/undo.rs`.

mod common;

use common::{Reply, Seen, openai_json, openai_text, openai_tool_call, serve_with, system_of};
use dudko_agent::files::{
    FileToolsOptions, MemoryVfsStore, VfsStore, VirtualFile, VirtualFileSystem, create_file_tools,
};
use dudko_agent::tools::approval::{ToolApprovalConfig, ToolApprovalMode, ToolRules};
use dudko_agent::{
    AgentConfig, AgentMode, AgentTool, DynamicSubagentsConfig, Error, EventEnvelope,
    LearningConfig, MemoryRunStore, MemorySkillStore, Planning, ProviderModelSpec, RunOptions,
    RunResult, Skill, SkillStore, SubagentIsolation, SubagentToolOptions, Synthesize, TaskUndoItem,
    TaskUndoJournal, TaskUndoKind, TaskUndoOptions, TaskUndoReport, ToolApprovalDecision, ToolMode,
    UndoDesk, UndoOutcome, UndoableChange, create_agent, create_subagent_tool, create_undo_desk,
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
    hold: AtomicBool,
    held: Notify,
    go: Notify,
}

impl VfsStore for Flaky {
    fn get(&self, key: &str) -> BoxFuture<'_, dudko_agent::Result<Option<VirtualFile>>> {
        if self.gets.swap(false, Ordering::SeqCst) {
            return async { Err(Error::msg("the store cannot read")) }.boxed();
        }
        self.inner.get(key)
    }
    fn put(&self, key: &str, file: VirtualFile) -> BoxFuture<'_, dudko_agent::Result<()>> {
        if self.puts.load(Ordering::SeqCst) {
            return async { Err(Error::msg("the store cannot write")) }.boxed();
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
                self.inner.put(&key, file).await
            }
            .boxed();
        }
        self.inner.put(key, file)
    }
    fn delete(&self, key: &str) -> BoxFuture<'_, dudko_agent::Result<()>> {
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

async fn undo(desk: &UndoDesk, id: &str) -> TaskUndoReport {
    desk.undo(id, None).await.expect("the task")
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
    let plan = desk.undoable("t").unwrap();
    assert_eq!(names(&plan.items), ["/d.txt", "/a.txt", "/b.txt"]);
    assert_eq!(plan.tools, ["fs_delete", "fs_write"]);
    assert!(plan.irreversible.is_empty() && plan.lost.is_empty());
    assert!(desk.undone("t").is_none());

    let report = desk.undo("t", Some(&plan)).await.unwrap();
    assert_eq!(names(&report.undone), ["/d.txt", "/a.txt", "/b.txt"]);
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "old A");
    assert_eq!(text_of(&vfs, "/d.txt").await.unwrap(), "to delete");
    assert_eq!(text_of(&vfs, "/b.txt").await, None);
    assert_eq!(text_of(&vfs, "/keep.txt").await.unwrap(), "the person's");
    assert_eq!(
        render_task_undo(&report),
        "Put back as before the task: 3 things."
    );
    let undone = desk.undone("t").unwrap();
    assert_eq!((undone.undone, undone.left), (4, 0));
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
    assert_eq!(names(&report.changed), ["/a.txt"]);
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "the words");
}

#[tokio::test]
async fn guard_a_write_that_reported_an_error_is_not_undone() {
    let (vfs, store) = workspace();
    put(&vfs, "/a.txt", "old").await;
    store.torn.store(true, Ordering::SeqCst);
    let desk = desk();
    task(&desk, "t", &vfs, vec![write("/a.txt", "the words")]).await;
    let report = undo(&desk, "t").await;
    assert_eq!(names(&report.changed), ["/a.txt"]);
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "the words");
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
    let plan = desk.undoable("t").unwrap();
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
    assert!(desk.undoable("never-opened").is_none());
    assert!(desk.undo("never-opened", None).await.is_none());
}

#[tokio::test]
async fn guard_the_saved_versions_go_nowhere() {
    let (vfs, _) = workspace();
    put(&vfs, "/a.txt", "MARKER-OF-THE-OLD-TEXT").await;
    let desk = desk();
    let (server, mut config) = scripted(vec![write("/a.txt", "new")], Arc::default()).await;
    mount(&mut config, &vfs);
    let (result, events) = run(config, Some(desk.open("t"))).await;
    let plan = desk.undoable("t").unwrap();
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
    for (call, left) in calls()
        .into_iter()
        .zip([Some("theirs"), None, Some("theirs")])
    {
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
        let other = tokio::spawn(run(config, None));
        // The other run reaches its change, which has to wait for the file's turn.
        while server.requests().is_empty() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        tokio::time::sleep(Duration::from_millis(300)).await;
        store.go.notify_one();
        assert_eq!(names(&undoing.await.unwrap().undone), ["/a.txt"]);
        other.await.unwrap();
        assert_eq!(text_of(&vfs, "/a.txt").await.as_deref(), left, "{call:?}");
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
    let undone = desk.undone("t").unwrap();
    assert_eq!((undone.undone, undone.left), (0, 2));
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
                        move || {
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
    let plan = desk.undoable("first").unwrap();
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
    assert!(desk.undoable("second").unwrap().items.is_empty(), "final");
}

#[tokio::test]
async fn guard_a_call_the_person_refused_is_not_on_the_journal() {
    let (_server, mut config) = scripted(vec![("send", json!({}))], Arc::default()).await;
    config.tools.insert("send".into(), host_tool(false));
    let asked = asks(&mut config, false, |_| {});
    let desk = desk();
    run(config, Some(desk.open("t"))).await;
    assert_eq!(asked.lock().unwrap().len(), 1);
    let plan = desk.undoable("t").unwrap();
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
    let plan = desk.undoable("t").unwrap();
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
    let plan = desk.undoable("t").unwrap();
    assert!(plan.irreversible.is_empty(), "{plan:?}");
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
    assert!(errors(&events).contains("Nothing was done"), "{events:?}");
    assert_eq!(text_of(&vfs, "/a.txt").await.unwrap(), "old");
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
        let plan = desk.undoable("t").unwrap();
        assert_eq!(names(&plan.items), ["/b.txt", "/a.txt"]);
        assert_eq!(plan.tools, ["run_js", "fs_write"]);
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
