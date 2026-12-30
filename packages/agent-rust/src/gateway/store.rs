//! Where a gateway keeps what must outlive its process: each session's state (the reducer's
//! record: the inbox, the turns, a parked turn and its answers, the items), its event streams
//! (the session's own and each static subagent child's), and what the agent itself keeps - its
//! runs' snapshots and call journal (a parked or interrupted turn is resumed from them) and the
//! conversations (`config.memory`). The swarm keeps the same in Postgres, a Durable Object,
//! Firestore or DynamoDB; [`FileGatewayStore`] keeps it in a directory of this machine.
//!
//! A store is written in the order the session changed (one writer task per gateway) and read
//! once, when the gateway opens ([`super::Gateway::open`]). Every path it makes is built from ids
//! the gateway checked (`[A-Za-z0-9_-]`, a run id of at most 128 of them): an id that is not one
//! is refused, never turned into a path.

use super::rules::{Cursor, format_cursor, is_id, parse_cursor};
use crate::agent::{JournalEntry, RunJournal};
use crate::agent::{RunPersistence, RunSnapshot, assert_safe_run_id};
use crate::error::{Error, Result};
use crate::memory::store::{ContextStore, StoredMessage};
use async_trait::async_trait;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::Arc;

/// One session as a store gives it back: its state (as the gateway wrote it) and its streams'
/// rows, oldest first. `stream` `None` is the session's own; `Some(item)` a child's.
#[derive(Debug, Clone, Default)]
pub struct StoredSession {
    pub id: String,
    pub state: Value,
    pub rows: Vec<StoredRow>,
}

/// One event of a stream, as it was written.
#[derive(Debug, Clone, PartialEq)]
pub struct StoredRow {
    pub stream: Option<String>,
    pub cursor: Cursor,
    pub event: String,
}

/// A gateway's durable store. The gateway writes through it in order and reads it once.
#[async_trait]
pub trait GatewayStore: Send + Sync {
    /// Every session there is.
    async fn load_sessions(&self) -> Result<Vec<StoredSession>>;
    /// The session's state, whole (it replaces the one before).
    async fn save_session(&self, session_id: &str, state: &Value) -> Result<()>;
    /// One more event of a stream of the session.
    async fn append_event(&self, session_id: &str, row: &StoredRow) -> Result<()>;
    /// Everything of one session deleted. The gateway itself deletes none - a session that makes
    /// room in memory stays here; this is for a host's own retention.
    async fn remove_session(&self, session_id: &str) -> Result<()>;
    /// A stream of the session holds exactly `rows` from now on (the gateway keeps the newest
    /// only, bounded; the rows it dropped need not be kept). A store that keeps no more than it
    /// is told may leave this as it is: the default does nothing.
    async fn rewrite_stream(
        &self,
        session_id: &str,
        stream: Option<&str>,
        rows: &[StoredRow],
    ) -> Result<()> {
        let _ = (session_id, stream, rows);
        Ok(())
    }
    /// One session as [`GatewayStore::load_sessions`] gives it: one that left memory to make
    /// room is read back with this. The default finds it among them all - a store that keeps
    /// many sessions should read the one.
    async fn load_session(&self, session_id: &str) -> Result<Option<StoredSession>> {
        let mut all = self.load_sessions().await?;
        Ok(all
            .iter()
            .position(|s| s.id == session_id)
            .map(|i| all.swap_remove(i)))
    }
    /// The agent's runs: snapshots and the call journal (a store without a journal cannot park).
    fn runs(&self) -> Arc<dyn RunPersistence>;
    /// The conversations (`config.memory`), by session id.
    fn memory(&self) -> Arc<dyn ContextStore>;
}

fn checked_session(id: &str) -> Result<&str> {
    if is_id(id) {
        Ok(id)
    } else {
        Err(Error::Config(format!("not a session id: {id:?}")))
    }
}

/// A store in a directory:
///
/// ```text
/// <dir>/sessions/<session>/state.json         the session's state
/// <dir>/sessions/<session>/events.jsonl       its stream, a line per event
/// <dir>/sessions/<session>/<item>.jsonl       a child's stream
/// <dir>/runs/<run>.json, <dir>/runs/<run>.journal.jsonl   the agent's runs
/// <dir>/memory/<session>.json                 the conversation
/// ```
///
/// Directories `0700`, files `0600` (Unix); a whole file is written to a temporary name and
/// renamed. One process at a time: nothing here locks the directory against another.
pub struct FileGatewayStore {
    dir: PathBuf,
    runs: Arc<FileRunStore>,
    memory: Arc<FileMemory>,
}

impl FileGatewayStore {
    /// A store in `dir` (made when it is not there).
    pub fn new(dir: impl Into<PathBuf>) -> Result<Self> {
        let dir: PathBuf = dir.into();
        for sub in ["sessions", "runs", "memory"] {
            make_dir(&dir.join(sub))?;
        }
        make_dir(&dir)?;
        Ok(FileGatewayStore {
            runs: Arc::new(FileRunStore {
                dir: dir.join("runs"),
            }),
            memory: Arc::new(FileMemory {
                dir: dir.join("memory"),
                lock: tokio::sync::Mutex::new(()),
            }),
            dir,
        })
    }

    fn session_dir(&self, id: &str) -> Result<PathBuf> {
        Ok(self.dir.join("sessions").join(checked_session(id)?))
    }
}

fn io(what: &str, path: &Path, err: std::io::Error) -> Error {
    Error::msg(format!(
        "gateway store: cannot {what} {}: {err}",
        path.display()
    ))
}

fn make_dir(path: &Path) -> Result<()> {
    std::fs::create_dir_all(path).map_err(|e| io("make", path, e))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o700))
            .map_err(|e| io("protect", path, e))?;
    }
    Ok(())
}

/// The writes of one file, numbered as they were asked for, and the newest in place.
#[derive(Default)]
struct FileOrder {
    asked: std::sync::atomic::AtomicU64,
    placed: std::sync::Mutex<u64>,
}

/// The files being written now, by path: of every store of this process, since a gateway opened
/// on a directory may meet the last one still writing.
static WRITING: std::sync::LazyLock<
    std::sync::Mutex<std::collections::HashMap<PathBuf, Arc<FileOrder>>>,
> = std::sync::LazyLock::new(Default::default);

/// One write's place among the writes of its file. A caller that gives up on a write (a stopped
/// run does) leaves it going in its thread: an older text must not replace a newer one then.
struct WriteTurn {
    path: PathBuf,
    order: Arc<FileOrder>,
    n: u64,
}

impl WriteTurn {
    fn take(path: &Path) -> Self {
        let order = WRITING
            .lock()
            .unwrap()
            .entry(path.to_path_buf())
            .or_default()
            .clone();
        let n = order
            .asked
            .fetch_add(1, std::sync::atomic::Ordering::SeqCst)
            + 1;
        WriteTurn {
            path: path.to_path_buf(),
            order,
            n,
        }
    }

    /// To a temporary name, then renamed. The name is this write's own: with one name for a
    /// path, two writers of it took each other's file away, and one failed.
    fn write(&self, text: &str) -> std::io::Result<()> {
        use std::io::Write;
        let name = format!("{}.tmp", uuid::Uuid::new_v4().simple());
        let tmp = self.path.with_extension(name);
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let written = (|| {
            let mut file = options.open(&tmp)?;
            file.write_all(text.as_bytes())?;
            file.sync_all()?;
            drop(file);
            let mut placed = self.order.placed.lock().unwrap();
            if *placed > self.n {
                return std::fs::remove_file(&tmp);
            }
            std::fs::rename(&tmp, &self.path)?;
            *placed = self.n;
            Ok(())
        })();
        if written.is_err() {
            let _ = std::fs::remove_file(&tmp);
        }
        written
    }
}

impl Drop for WriteTurn {
    fn drop(&mut self) {
        let mut writing = WRITING.lock().unwrap();
        // This write's and the map's own: nobody else writes the file.
        if Arc::strong_count(&self.order) == 2 {
            writing.remove(&self.path);
        }
    }
}

/// Write a file whole, never over a newer text of it.
async fn write_whole(path: &Path, text: &str) -> Result<()> {
    let (turn, text) = (WriteTurn::take(path), text.to_string());
    tokio::task::spawn_blocking(move || turn.write(&text))
        .await
        .map_err(|e| Error::msg(format!("gateway store: {e}")))?
        .map_err(|e| io("write", path, e))
}

async fn append_line(path: &Path, line: &str) -> Result<()> {
    let (path2, line) = (path.to_path_buf(), format!("{line}\n"));
    tokio::task::spawn_blocking(move || -> std::io::Result<()> {
        use std::io::Write;
        use std::io::{Read, Seek, SeekFrom};
        let mut options = std::fs::OpenOptions::new();
        options.read(true).append(true).create(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&path2)?;
        // A line an earlier write left cut short is closed first: else this one would go on
        // it, and be lost with it.
        let mut last = *b"\n";
        if file.seek(SeekFrom::End(0))? > 0 {
            file.seek(SeekFrom::End(-1))?;
            file.read_exact(&mut last)?;
        }
        if last != *b"\n" {
            file.write_all(b"\n")?;
        }
        file.write_all(line.as_bytes())?;
        file.sync_data()
    })
    .await
    .map_err(|e| Error::msg(format!("gateway store: {e}")))?
    .map_err(|e| io("append to", path, e))
}

async fn read_text(path: &Path) -> Result<Option<String>> {
    match tokio::fs::read_to_string(path).await {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(io("read", path, e)),
    }
}

/// The rows of one stream file. A line that cannot be read (a write cut short by a crash: the
/// last one) is skipped.
fn rows_of(text: &str, stream: Option<&str>) -> Vec<StoredRow> {
    text.lines()
        .filter_map(|line| {
            let v: Value = serde_json::from_str(line).ok()?;
            let cursor = parse_cursor(v["cursor"].as_str()).ok()?;
            Some(StoredRow {
                stream: stream.map(str::to_string),
                cursor,
                event: v.get("event")?.to_string(),
            })
        })
        .collect()
}

/// A child stream's key: an item id (never `events` or `state`), or a pipeline node visit's
/// `<item>/<node>/<visit>` (ids and a visit number 1-999).
fn stream_key_ok(key: &str) -> bool {
    let parts: Vec<&str> = key.split('/').collect();
    let item_ok = |i: &str| is_id(i) && i != "events" && i != "state";
    match parts.as_slice() {
        [item] => item_ok(item),
        [item, node, visit] => {
            item_ok(item)
                && is_id(node)
                && (1..=3).contains(&visit.len())
                && !visit.starts_with('0')
                && visit.bytes().all(|b| b.is_ascii_digit())
        }
        _ => false,
    }
}

/// The file of a stream: `events.jsonl` for the session's own, `<item>.jsonl` for a child's,
/// `<item>.<node>.<visit>.jsonl` for a node visit's (no id has a dot).
fn stream_file(stream: Option<&str>) -> Result<String> {
    match stream {
        None => Ok("events.jsonl".to_string()),
        Some(key) if stream_key_ok(key) => Ok(format!("{}.jsonl", key.replace('/', "."))),
        Some(key) => Err(Error::Config(format!("not a stream of a session: {key:?}"))),
    }
}

fn line_of(row: &StoredRow) -> Result<String> {
    let event: Value = serde_json::from_str(&row.event)
        .map_err(|e| Error::msg(format!("gateway store: an event that is not JSON: {e}")))?;
    Ok(json!({"cursor": format_cursor(row.cursor), "event": event}).to_string())
}

#[async_trait]
impl GatewayStore for FileGatewayStore {
    async fn load_sessions(&self) -> Result<Vec<StoredSession>> {
        let root = self.dir.join("sessions");
        let mut out = vec![];
        let mut dir = tokio::fs::read_dir(&root)
            .await
            .map_err(|e| io("list", &root, e))?;
        while let Some(entry) = dir.next_entry().await.map_err(|e| io("list", &root, e))? {
            let Some(id) = entry.file_name().to_str().map(str::to_string) else {
                continue;
            };
            // Only what the gateway itself could have written.
            if !is_id(&id) {
                continue;
            }
            out.extend(self.load_session(&id).await?);
        }
        Ok(out)
    }

    async fn load_session(&self, session_id: &str) -> Result<Option<StoredSession>> {
        let path = self.session_dir(session_id)?;
        let Some(text) = read_text(&path.join("state.json")).await? else {
            return Ok(None);
        };
        let state: Value = serde_json::from_str(&text)
            .map_err(|e| Error::msg(format!("gateway store: session {session_id}: {e}")))?;
        let mut rows = vec![];
        let mut files = tokio::fs::read_dir(&path)
            .await
            .map_err(|e| io("list", &path, e))?;
        while let Some(file) = files.next_entry().await.map_err(|e| io("list", &path, e))? {
            let name = file.file_name().to_string_lossy().to_string();
            let Some(stem) = name.strip_suffix(".jsonl") else {
                continue;
            };
            let key = stem.replace('.', "/");
            let stream = match stem {
                "events" => None,
                _ if stream_key_ok(&key) => Some(key.as_str()),
                _ => continue,
            };
            if let Some(text) = read_text(&file.path()).await? {
                rows.extend(rows_of(&text, stream));
            }
        }
        Ok(Some(StoredSession {
            id: session_id.to_string(),
            state,
            rows,
        }))
    }

    async fn save_session(&self, session_id: &str, state: &Value) -> Result<()> {
        let dir = self.session_dir(session_id)?;
        make_dir(&dir)?;
        write_whole(&dir.join("state.json"), &state.to_string()).await
    }

    async fn append_event(&self, session_id: &str, row: &StoredRow) -> Result<()> {
        let dir = self.session_dir(session_id)?;
        let file = stream_file(row.stream.as_deref())?;
        make_dir(&dir)?;
        append_line(&dir.join(file), &line_of(row)?).await
    }

    async fn rewrite_stream(
        &self,
        session_id: &str,
        stream: Option<&str>,
        rows: &[StoredRow],
    ) -> Result<()> {
        let dir = self.session_dir(session_id)?;
        let file = stream_file(stream)?;
        make_dir(&dir)?;
        let mut text = String::new();
        for row in rows {
            text.push_str(&line_of(row)?);
            text.push('\n');
        }
        // Whole, renamed into place: a crash leaves the old file or the new one.
        write_whole(&dir.join(file), &text).await
    }

    async fn remove_session(&self, session_id: &str) -> Result<()> {
        let dir = self.session_dir(session_id)?;
        // A child's conversation is `<session>-<item>`, its stream says it was there.
        match tokio::fs::read_dir(&dir).await {
            Ok(mut files) => {
                while let Some(file) = files.next_entry().await.map_err(|e| io("list", &dir, e))? {
                    let name = file.file_name().to_string_lossy().to_string();
                    let Some(stem) = name.strip_suffix(".jsonl").filter(|s| *s != "events") else {
                        continue;
                    };
                    let item = stem.split('.').next().unwrap_or(stem);
                    let child = format!("{session_id}-{item}");
                    // (An id this store could not have kept a conversation under, or that is
                    // another session's, is left.)
                    if is_id(&child) && !self.session_dir(&child)?.exists() {
                        self.memory.clear(&child).await?;
                    }
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(io("list", &dir, e)),
        }
        match tokio::fs::remove_dir_all(&dir).await {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(io("remove", &dir, e)),
        }
        self.memory.clear(session_id).await
    }

    fn runs(&self) -> Arc<dyn RunPersistence> {
        self.runs.clone()
    }

    fn memory(&self) -> Arc<dyn ContextStore> {
        self.memory.clone()
    }
}

/// The agent's runs in a directory: `<run>.json` (the last snapshot) and `<run>.journal.jsonl`
/// (the call journal, a line per entry).
pub struct FileRunStore {
    dir: PathBuf,
}

impl FileRunStore {
    fn path(&self, run_id: &str, suffix: &str) -> Result<PathBuf> {
        assert_safe_run_id(run_id, "runId")?;
        Ok(self.dir.join(format!("{run_id}{suffix}")))
    }

    async fn keep(&self, snapshot: &RunSnapshot) -> Result<()> {
        write_whole(
            &self.path(&snapshot.run_id, ".json")?,
            &snapshot.to_json().to_string(),
        )
        .await
    }
}

/// The sessions' runs, without the messages that still wait in a run's queue: a session keeps its
/// own (`steering`) and puts what a run did not take back in its inbox, so a run resumed after a
/// restart must not have them too.
pub(super) struct OwnQueue(pub Arc<dyn RunPersistence>);

impl OwnQueue {
    fn without_queue(snapshot: &RunSnapshot) -> std::borrow::Cow<'_, RunSnapshot> {
        let mut snapshot = std::borrow::Cow::Borrowed(snapshot);
        let graph = snapshot.orchestrator.as_ref();
        if graph.is_some_and(|o| o.get("queued").is_some()) {
            let own = snapshot.to_mut();
            let queued = own
                .orchestrator
                .as_mut()
                .and_then(|o| o.as_object_mut()?.remove("queued"))
                .and_then(|q| Some(q.as_array()?.len()))
                .unwrap_or(0);
            let kept = own.user_updates.take().unwrap_or_default();
            let kept = kept[..kept.len().saturating_sub(queued)].to_vec();
            own.user_updates = (!kept.is_empty()).then_some(kept);
        }
        snapshot
    }
}

#[async_trait]
impl RunPersistence for OwnQueue {
    async fn on_run_start(&self, snapshot: &RunSnapshot) -> Result<()> {
        self.0.on_run_start(&Self::without_queue(snapshot)).await
    }
    async fn on_step_complete(&self, snapshot: &RunSnapshot) -> Result<()> {
        self.0
            .on_step_complete(&Self::without_queue(snapshot))
            .await
    }
    async fn on_run_complete(&self, snapshot: &RunSnapshot) -> Result<()> {
        self.0.on_run_complete(snapshot).await
    }
    async fn on_run_resume(&self, snapshot: &RunSnapshot) -> Result<()> {
        self.0.on_run_resume(snapshot).await
    }
    async fn on_run_park(&self, snapshot: &RunSnapshot) -> Result<()> {
        self.0.on_run_park(snapshot).await
    }
    async fn load_run(&self, run_id: &str) -> Result<Option<RunSnapshot>> {
        self.0.load_run(run_id).await
    }
    fn journal(&self) -> Option<Arc<dyn RunJournal>> {
        self.0.journal()
    }
}

#[async_trait]
impl RunPersistence for FileRunStore {
    async fn on_run_start(&self, snapshot: &RunSnapshot) -> Result<()> {
        self.keep(snapshot).await
    }
    async fn on_step_complete(&self, snapshot: &RunSnapshot) -> Result<()> {
        self.keep(snapshot).await
    }
    async fn on_run_complete(&self, snapshot: &RunSnapshot) -> Result<()> {
        self.keep(snapshot).await
    }
    async fn load_run(&self, run_id: &str) -> Result<Option<RunSnapshot>> {
        match read_text(&self.path(run_id, ".json")?).await? {
            None => Ok(None),
            Some(text) => {
                let raw: Value = serde_json::from_str(&text)
                    .map_err(|e| Error::msg(format!("gateway store: run {run_id}: {e}")))?;
                RunSnapshot::from_json(&raw).map(Some)
            }
        }
    }
    fn journal(&self) -> Option<Arc<dyn RunJournal>> {
        Some(Arc::new(FileRunJournal {
            dir: self.dir.clone(),
        }))
    }
}

struct FileRunJournal {
    dir: PathBuf,
}

#[async_trait]
impl RunJournal for FileRunJournal {
    async fn append(&self, run_id: &str, entry: &JournalEntry) -> Result<()> {
        assert_safe_run_id(run_id, "runId")?;
        append_line(
            &self.dir.join(format!("{run_id}.journal.jsonl")),
            &entry.to_json().to_string(),
        )
        .await
    }
    async fn load(&self, run_id: &str) -> Result<Vec<Value>> {
        assert_safe_run_id(run_id, "runId")?;
        let path = self.dir.join(format!("{run_id}.journal.jsonl"));
        let Some(text) = read_text(&path).await? else {
            return Ok(vec![]);
        };
        // A line a crash cut short is the last one: the entries before it stand.
        Ok(text
            .lines()
            .filter_map(|l| serde_json::from_str(l).ok())
            .collect())
    }
}

/// The conversations: a file per session, read, changed and written whole, one at a time.
struct FileMemory {
    dir: PathBuf,
    lock: tokio::sync::Mutex<()>,
}

impl FileMemory {
    fn path(&self, session_id: &str) -> Result<PathBuf> {
        Ok(self
            .dir
            .join(format!("{}.json", checked_session(session_id)?)))
    }

    async fn read(&self, session_id: &str) -> Result<Vec<StoredMessage>> {
        match read_text(&self.path(session_id)?).await? {
            None => Ok(vec![]),
            Some(text) => serde_json::from_str(&text)
                .map_err(|e| Error::msg(format!("gateway store: memory {session_id}: {e}"))),
        }
    }

    async fn write(&self, session_id: &str, messages: &[StoredMessage]) -> Result<()> {
        let text = serde_json::to_string(messages).map_err(|e| Error::msg(e.to_string()))?;
        write_whole(&self.path(session_id)?, &text).await
    }
}

#[async_trait]
impl ContextStore for FileMemory {
    async fn load(&self, session_id: &str) -> Result<Vec<StoredMessage>> {
        let _one = self.lock.lock().await;
        self.read(session_id).await
    }
    async fn append(&self, session_id: &str, message: StoredMessage) -> Result<()> {
        let _one = self.lock.lock().await;
        let mut all = self.read(session_id).await?;
        all.push(message);
        self.write(session_id, &all).await
    }
    async fn replace(&self, session_id: &str, messages: Vec<StoredMessage>) -> Result<()> {
        let _one = self.lock.lock().await;
        self.write(session_id, &messages).await
    }
    async fn clear(&self, session_id: &str) -> Result<()> {
        let _one = self.lock.lock().await;
        match tokio::fs::remove_file(self.path(session_id)?).await {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(Error::msg(format!(
                "gateway store: memory {session_id}: {e}"
            ))),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(tag: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "dudko-agent-store-{tag}-{}",
            crate::util::random_uuid()
        ))
    }

    #[test]
    fn guard_a_late_write_never_replaces_a_newer_one() {
        let dir = dir("late");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("run.json");
        let (old, newer) = (WriteTurn::take(&path), WriteTurn::take(&path));
        newer.write("cancelled").unwrap();
        drop(newer);
        old.write("executing").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "cancelled");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        // Written in order, the last one stays; and nothing is kept of a file nobody writes.
        drop(old);
        WriteTurn::take(&path).write("again").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "again");
        assert!(!WRITING.lock().unwrap().contains_key(&path));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn guard_a_runs_record_never_has_what_waits_in_the_sessions_queue() {
        let snapshot: RunSnapshot = serde_json::from_value(serde_json::json!({
            "runId": "r", "status": "executing", "input": "Go.",
            "plan": {"thought": "", "steps": []}, "remaining": [], "trace": [],
            "userUpdates": [
                {"text": "taken", "reconciled": true},
                {"text": "waits", "reconciled": false},
            ],
            "orchestrator": {"graph": {}, "definition": {}, "visits": [], "queued": [{}]},
        }))
        .unwrap();
        for hook in ["start", "step"] {
            let inner = Arc::new(crate::agent::MemoryRunStore::default());
            let store = OwnQueue(inner.clone());
            match hook {
                "start" => store.on_run_start(&snapshot).await.unwrap(),
                _ => store.on_step_complete(&snapshot).await.unwrap(),
            }
            let kept = store.load_run("r").await.unwrap().unwrap();
            let said: Vec<_> = kept
                .user_updates
                .iter()
                .flatten()
                .map(|u| &u.text)
                .collect();
            assert_eq!(said, ["taken"], "{hook}");
            assert!(kept.orchestrator.unwrap().get("queued").is_none(), "{hook}");
        }
    }

    fn row(stream: Option<&str>) -> StoredRow {
        StoredRow {
            stream: stream.map(str::to_string),
            cursor: (1, 0, 0),
            event: json!({"type": "turn.started"}).to_string(),
        }
    }

    #[tokio::test]
    async fn guard_the_file_store_takes_only_ids_for_names() {
        let root = dir("names");
        let store = FileGatewayStore::new(&root).unwrap();
        for bad in ["../x", "a/b", "", ".", "..", "a b", &"x".repeat(65)] {
            assert!(
                store.save_session(bad, &json!({})).await.is_err(),
                "{bad:?}"
            );
            assert!(
                store.append_event(bad, &row(None)).await.is_err(),
                "{bad:?}"
            );
            assert!(store.remove_session(bad).await.is_err(), "{bad:?}");
            assert!(store.memory().load(bad).await.is_err(), "{bad:?}");
        }
        // A child's stream never takes the session's own file, nor a name that is not an id.
        // A node visit's is `<item>/<node>/<visit>`: ids and a number 1-999, nothing else.
        for item in [
            "events",
            "state",
            "../../runs/x",
            "a.b",
            "a/b",
            "a/b/0",
            "a/b/01",
            "a/b/1000",
            "a/b/x",
            "a/../1",
            "a/b/c/1",
            "events/b/1",
            "a//1",
        ] {
            assert!(
                store.append_event("s-1", &row(Some(item))).await.is_err(),
                "{item:?}"
            );
        }
        // A run's id is checked as the core checks it.
        let runs = store.runs();
        assert!(runs.load_run("../sessions/s-1/state").await.is_err());
        assert!(runs.journal().unwrap().load("../x").await.is_err());
        // Nothing was written outside the store.
        let mut names: Vec<String> = std::fs::read_dir(&root)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
            .collect();
        names.sort();
        assert_eq!(names, ["memory", "runs", "sessions"]);
        assert_eq!(std::fs::read_dir(root.join("sessions")).unwrap().count(), 0);
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[tokio::test]
    async fn guard_a_store_loads_only_what_the_gateway_could_have_written() {
        let root = dir("load");
        let store = FileGatewayStore::new(&root).unwrap();
        store
            .save_session("s-1", &json!({"turn": 1}))
            .await
            .unwrap();
        store.append_event("s-1", &row(None)).await.unwrap();
        store
            .append_event("s-1", &row(Some("item-1")))
            .await
            .unwrap();
        store
            .append_event("s-1", &row(Some("item-1/draft/2")))
            .await
            .unwrap();
        assert!(root.join("sessions/s-1/item-1.draft.2.jsonl").exists());
        // A line a crash cut short, a file and a directory that are not the gateway's.
        let s1 = root.join("sessions/s-1");
        let mut text = std::fs::read_to_string(s1.join("events.jsonl")).unwrap();
        text.push_str("{\"cursor\":\"2:0");
        std::fs::write(s1.join("events.jsonl"), text).unwrap();
        let valid = "{\"cursor\":\"1:0:1\",\"event\":{\"type\":\"x\"}}\n";
        std::fs::write(s1.join("not an id.jsonl"), valid).unwrap();
        std::fs::write(s1.join("item-1.draft.jsonl"), valid).unwrap();
        std::fs::write(s1.join("item-1.draft.0.jsonl"), valid).unwrap();
        std::fs::create_dir_all(root.join("sessions/not an id")).unwrap();
        std::fs::write(root.join("sessions/not an id/state.json"), "{}").unwrap();
        let loaded = store.load_sessions().await.unwrap();
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].id, "s-1");
        assert_eq!(loaded[0].state, json!({"turn": 1}));
        let mut streams: Vec<Option<String>> =
            loaded[0].rows.iter().map(|r| r.stream.clone()).collect();
        streams.sort();
        assert_eq!(
            streams,
            [
                None,
                Some("item-1".to_string()),
                Some("item-1/draft/2".to_string())
            ]
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode(&s1), 0o700);
            assert_eq!(mode(&s1.join("state.json")), 0o600);
            assert_eq!(mode(&s1.join("item-1.jsonl")), 0o600);
        }
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[tokio::test]
    async fn guard_two_writers_of_one_file_do_not_take_each_others_away() {
        let dir = std::env::temp_dir().join(format!(
            "dudko-agent-write-{}",
            uuid::Uuid::new_v4().simple()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("run.json");
        for _ in 0..20 {
            let texts: Vec<String> = (0..8).map(|n| n.to_string().repeat(20_000)).collect();
            for r in futures::future::join_all(texts.iter().map(|t| write_whole(&path, t))).await {
                r.unwrap();
            }
            // One of them, whole.
            assert!(texts.contains(&std::fs::read_to_string(&path).unwrap()));
        }
        // Nothing is left beside it.
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn an_event_written_after_a_line_cut_short_is_kept() {
        let root = dir("torn");
        let store = FileGatewayStore::new(&root).unwrap();
        store.save_session("s-1", &json!({})).await.unwrap();
        store.append_event("s-1", &row(None)).await.unwrap();
        // A write that failed half-way (a full disk), then the same event again.
        let file = root.join("sessions/s-1/events.jsonl");
        let mut text = std::fs::read_to_string(&file).unwrap();
        text.push_str("{\"cursor\":\"1.0.1\",\"ev");
        std::fs::write(&file, text).unwrap();
        let next = StoredRow {
            cursor: (1, 0, 1),
            ..row(None)
        };
        store.append_event("s-1", &next).await.unwrap();
        let read = store.load_session("s-1").await.unwrap().unwrap();
        let cursors: Vec<_> = read.rows.iter().map(|r| r.cursor).collect();
        assert_eq!(cursors, [(1, 0, 0), (1, 0, 1)]);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn a_removed_session_takes_its_children_s_conversations_along() {
        let root = dir("children");
        let store = FileGatewayStore::new(&root).unwrap();
        // `s1-other` is a session of its own that reads like a child's id of `s1`.
        for id in ["s1", "s1-other"] {
            store.save_session(id, &json!({})).await.unwrap();
        }
        for stream in ["p_1", "other", "p_2/node/1"] {
            store.append_event("s1", &row(Some(stream))).await.unwrap();
        }
        let memory = store.memory();
        for id in ["s1", "s1-p_1", "s1-p_2", "s1-other"] {
            memory
                .append(id, StoredMessage::new("user", "said"))
                .await
                .unwrap();
        }
        store.remove_session("s1").await.unwrap();
        for id in ["s1", "s1-p_1", "s1-p_2"] {
            assert!(memory.load(id).await.unwrap().is_empty(), "{id}");
        }
        assert_eq!(memory.load("s1-other").await.unwrap().len(), 1);
        let _ = std::fs::remove_dir_all(&root);
    }
}
