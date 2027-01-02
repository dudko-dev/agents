//! A small virtual file system - the agent's (and the person's) workspace: attachments the person
//! adds, reports the agent writes. A port of the Dart port's `files/vfs.dart` (the browser core's
//! `files/vfs.ts`): the same paths (POSIX-like, always absolute, a "directory" is a prefix), the
//! same records and limits. Where it keeps the files is a [`VfsStore`]: in memory by default
//! ([`MemoryVfsStore`]); a host gives one of its own (a database, a directory) to keep them.

use crate::error::{Error, Result};
use crate::undo::UndoWorkspace;
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as B64;
use futures::future::BoxFuture;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::{Arc, LazyLock, Mutex, PoisonError, Weak};
use tokio::sync::{OwnedRwLockWriteGuard, oneshot};
use tokio_util::sync::CancellationToken;

/// A file of the workspace (`VirtualFile`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VirtualFile {
    pub path: String,
    /// Text, or base64 for binary content (see `encoding`).
    pub content: String,
    /// `utf8` | `base64`
    pub encoding: String,
    pub mime_type: String,
    /// Size of the decoded content in bytes.
    pub size: u64,
    pub updated_at: u64,
}

impl VirtualFile {
    /// The listing entry (no content).
    pub fn info(&self) -> VirtualFileInfo {
        VirtualFileInfo {
            path: self.path.clone(),
            encoding: self.encoding.clone(),
            mime_type: self.mime_type.clone(),
            size: self.size,
            updated_at: self.updated_at,
        }
    }

    /// The decoded bytes (a base64 file that does not decode gives none).
    pub fn bytes(&self) -> Vec<u8> {
        if self.encoding == "base64" {
            B64.decode(self.content.as_bytes()).unwrap_or_default()
        } else {
            self.content.as_bytes().to_vec()
        }
    }

    /// The text (a base64 file decoded as UTF-8, malformed bytes replaced).
    pub fn text(&self) -> String {
        if self.encoding == "base64" {
            String::from_utf8_lossy(&self.bytes()).into_owned()
        } else {
            self.content.clone()
        }
    }
}

/// A listing entry (`VirtualFileInfo`): a file without its content.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VirtualFileInfo {
    pub path: String,
    pub encoding: String,
    pub mime_type: String,
    pub size: u64,
    pub updated_at: u64,
}

/// Where a file system keeps its files: one record per key (`<namespace>:<path>`).
pub trait VfsStore: Send + Sync {
    fn get(&self, key: &str) -> BoxFuture<'_, Result<Option<VirtualFile>>>;
    fn put(&self, key: &str, file: VirtualFile) -> BoxFuture<'_, Result<()>>;
    fn delete(&self, key: &str) -> BoxFuture<'_, Result<()>>;
    /// Whether the files are this object's own, held nowhere else: two such stores are then
    /// certainly two sets of files, which an undo's report tells apart. [`MemoryVfsStore`] only.
    #[doc(hidden)]
    fn own_files(&self) -> bool {
        false
    }
    /// Every file whose key starts with `prefix`.
    fn all(&self, prefix: &str) -> BoxFuture<'_, Result<Vec<VirtualFile>>>;
}

/// Files in memory (tests, a private session).
#[derive(Debug, Default)]
pub struct MemoryVfsStore {
    files: Mutex<BTreeMap<String, VirtualFile>>,
}

impl MemoryVfsStore {
    pub fn new() -> Self {
        Self::default()
    }
}

impl VfsStore for MemoryVfsStore {
    fn own_files(&self) -> bool {
        true
    }
    fn get(&self, key: &str) -> BoxFuture<'_, Result<Option<VirtualFile>>> {
        let found = self.files.lock().unwrap().get(key).cloned();
        Box::pin(async move { Ok(found) })
    }
    fn put(&self, key: &str, file: VirtualFile) -> BoxFuture<'_, Result<()>> {
        self.files.lock().unwrap().insert(key.to_string(), file);
        Box::pin(async { Ok(()) })
    }
    fn delete(&self, key: &str) -> BoxFuture<'_, Result<()>> {
        self.files.lock().unwrap().remove(key);
        Box::pin(async { Ok(()) })
    }
    fn all(&self, prefix: &str) -> BoxFuture<'_, Result<Vec<VirtualFile>>> {
        let found = self
            .files
            .lock()
            .unwrap()
            .iter()
            .filter(|(k, _)| k.starts_with(prefix))
            .map(|(_, f)| f.clone())
            .collect();
        Box::pin(async move { Ok(found) })
    }
}

const MIME: [(&str, &str); 18] = [
    ("txt", "text/plain"),
    ("md", "text/markdown"),
    ("json", "application/json"),
    ("csv", "text/csv"),
    ("html", "text/html"),
    ("css", "text/css"),
    ("js", "text/javascript"),
    ("ts", "text/typescript"),
    ("svg", "image/svg+xml"),
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("gif", "image/gif"),
    ("webp", "image/webp"),
    ("pdf", "application/pdf"),
    ("xml", "application/xml"),
    ("yaml", "text/yaml"),
    ("yml", "text/yaml"),
];

/// A best-effort MIME type from a file name.
pub fn mime_from_path(path: &str) -> String {
    let ext = path.rsplit('.').next().unwrap_or("").to_lowercase();
    MIME.iter()
        .find(|(e, _)| *e == ext)
        .map_or("application/octet-stream", |(_, m)| m)
        .to_string()
}

/// True for MIME types the agent can read as text.
pub fn is_text_mime(mime: &str) -> bool {
    mime.starts_with("text/")
        || ["json", "xml", "yaml", "javascript", "typescript", "svg"]
            .iter()
            .any(|m| mime.contains(m))
}

/// Normalise a path: absolute, forward slashes, no "." / ".." / empty segments. `Err` on a path
/// that escapes the root, or names nothing.
pub fn normalize_path(input: &str) -> std::result::Result<String, String> {
    let replaced = input.replace('\\', "/");
    let mut parts: Vec<&str> = vec![];
    for seg in replaced.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                if parts.pop().is_none() {
                    return Err(format!("path \"{input}\" escapes the root"));
                }
            }
            s => parts.push(s),
        }
    }
    if parts.is_empty() {
        return Err("a file path is required".into());
    }
    Ok(format!("/{}", parts.join("/")))
}

fn byte_length(content: &str, encoding: &str) -> u64 {
    if encoding == "base64" {
        (content.trim_end_matches('=').len() as u64 * 3) / 4
    } else {
        content.len() as u64
    }
}

/// The paths as a listing orders them (case folded first, then the code units).
pub fn compare_paths(a: &str, b: &str) -> std::cmp::Ordering {
    let fold = |s: &str| s.to_lowercase().encode_utf16().collect::<Vec<_>>();
    fold(a)
        .cmp(&fold(b))
        .then_with(|| a.encode_utf16().cmp(b.encode_utf16()))
}

/// What a write is given (`write`'s `content`): text (or base64 with `encoding: base64`), or
/// bytes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VfsContent {
    Text(String),
    Bytes(Vec<u8>),
}

impl From<&str> for VfsContent {
    fn from(s: &str) -> Self {
        VfsContent::Text(s.to_string())
    }
}

impl From<String> for VfsContent {
    fn from(s: String) -> Self {
        VfsContent::Text(s)
    }
}

impl From<Vec<u8>> for VfsContent {
    fn from(b: Vec<u8>) -> Self {
        VfsContent::Bytes(b)
    }
}

/// The workspace (`VirtualFileSystem`).
pub struct VirtualFileSystem {
    store: Arc<dyn VfsStore>,
    namespace: String,
    max_file_bytes: u64,
    now: Arc<dyn Fn() -> u64 + Send + Sync>,
}

/// What is kept of one workspace - a store and a namespace - for its undos: the turns of its
/// files and what was put back. It exists only while a journal holds a way back in it, or a change
/// kept for one is being made: with none, a write does nothing but write. The turns of a skill
/// store's lessons are kept the same way (`learning`).
pub(crate) struct Workspace {
    id: (usize, String),
    /// One lane per path that is being changed.
    turns: Mutex<HashMap<String, Arc<Lane>>>,
    /// The versions the undos put back.
    put_back: Mutex<PutBack>,
}

/// The workspaces somebody watches, by their store and namespace. Two stores are two workspaces,
/// whatever they hold.
static WORKSPACES: LazyLock<Mutex<HashMap<(usize, String), Weak<Workspace>>>> =
    LazyLock::new(Mutex::default);

/// Who has the turn of one path, and who is next. Nothing is ever queued at `held` to have it
/// alone: one that is would hold up all who come after it, and a change nothing is kept of is not
/// to wait for one that only waits.
#[derive(Default)]
struct Lane {
    /// Changes nothing is kept of share it; a kept one and an undo have it alone.
    held: Arc<tokio::sync::RwLock<()>>,
    /// Kept changes and undos, first come, first served: who holds this is the next of them.
    next: tokio::sync::Mutex<()>,
    /// Where the next of them is told that the path is its.
    asked: Mutex<Option<oneshot::Sender<OwnedRwLockWriteGuard<()>>>>,
}

impl Lane {
    /// The path by itself: at once where nobody holds it, else from the last that lets it go.
    async fn alone(&self) -> Held {
        let _next = self.next.lock().await;
        let (tell, told) = oneshot::channel();
        *self.asked.lock().unwrap() = Some(tell);
        self.hand_over();
        Held::Alone(told.await.expect("only the next one asks for the path"))
    }

    /// Give the path to who asks for it, where nobody holds it: called by who lets it go.
    fn hand_over(&self) {
        // A wait given up takes nothing: what it is sent comes back, and is let go after the lock.
        let _refused = {
            let mut asked = self.asked.lock().unwrap();
            if asked.is_none() {
                return;
            }
            let Ok(held) = self.held.clone().try_write_owned() else {
                return;
            };
            asked.take().map(|tell| tell.send(held))
        };
    }
}

impl Drop for Workspace {
    fn drop(&mut self) {
        let mut all = WORKSPACES.lock().unwrap_or_else(PoisonError::into_inner);
        // Not the one that has taken its place meanwhile.
        if all.get(&self.id).is_some_and(|w| w.strong_count() == 0) {
            all.remove(&self.id);
        }
    }
}

impl Workspace {
    /// The one of `id`, where somebody watches it.
    fn watched(id: &(usize, String)) -> Option<Arc<Workspace>> {
        let all = WORKSPACES.lock().unwrap();
        all.get(id).and_then(Weak::upgrade)
    }

    /// The one of `id`, kept for as long as what this gives back is held.
    pub(crate) fn watch(id: (usize, String)) -> Arc<Workspace> {
        let mut all = WORKSPACES.lock().unwrap();
        if let Some(workspace) = all.get(&id).and_then(Weak::upgrade) {
            return workspace;
        }
        let workspace = Arc::new(Workspace {
            id: id.clone(),
            turns: Mutex::default(),
            put_back: Mutex::default(),
        });
        all.insert(id, Arc::downgrade(&workspace));
        workspace
    }

    /// A turn at `name` in the one of `id`: a file's path, or a lesson's name in the "workspace"
    /// of its store. A change that is not kept, where nobody watches, takes nothing.
    pub(crate) async fn turn(id: (usize, String), name: String, kept: bool) -> Option<Turn> {
        let workspace = if kept {
            Workspace::watch(id)
        } else {
            Workspace::watched(&id)?
        };
        let (mut turn, lane) = workspace.place(name);
        turn.held = Some(if kept {
            lane.alone().await
        } else {
            Held::Shared(lane.held.clone().read_owned().await)
        });
        Some(turn)
    }

    /// The turn of an undo at `name`, by itself, in its place among the kept changes. `stop`
    /// cancelled: the place is left, and what the turn was for is then not made.
    pub(crate) async fn turn_when_free(
        id: (usize, String),
        name: String,
        stop: &CancellationToken,
    ) -> Result<Turn> {
        let (mut turn, lane) = Workspace::watch(id).place(name);
        turn.held = Some(tokio::select! {
            biased;
            () = stop.cancelled() => return Err(Error::aborted()),
            held = lane.alone() => held,
        });
        Ok(turn)
    }

    /// The turn that is to hold `name`, and its lane. The turn is made before it holds anything,
    /// and dropped after the other use of the lane: one that is given up leaves nothing behind.
    fn place(self: Arc<Self>, name: String) -> (Turn, Arc<Lane>) {
        let lane = self
            .turns
            .lock()
            .unwrap()
            .entry(name.clone())
            .or_default()
            .clone();
        let turn = Turn {
            held: None,
            lane: Some(lane.clone()),
            workspace: self,
            path: name,
        };
        (turn, lane)
    }
}

/// The most versions put back that a workspace remembers.
const MAX_PUT_BACK: usize = 10_000;

/// One version of a file as put back: the record and what it holds.
fn version_of(file: &VirtualFile) -> String {
    let holds = Sha256::digest(file.content.as_bytes());
    format!("{}\n{}\n{holds:x}", file.path, file.encoding)
}

/// A version an undo put back has a new time: by that time and what it is ([`version_of`]), the
/// times it had before. It only answers whether a text is exactly one an undo wrote.
#[derive(Default)]
struct PutBack(HashMap<(u64, String), HashSet<u64>>);

impl PutBack {
    /// The version `of` written at `was` is now the one written at `now`. Past `max`, the one
    /// written longest ago is forgotten: an earlier change of it is then left as changed.
    fn note(&mut self, of: String, now: u64, was: u64, max: usize) {
        // The version it is put back from is gone: what it had been goes on with the new one.
        let mut times = self.0.remove(&(was, of.clone())).unwrap_or_default();
        times.insert(was);
        let version = (now, of);
        if self.0.len() >= max && !self.0.contains_key(&version) {
            let oldest = self.0.keys().min_by_key(|(at, _)| *at).cloned();
            if let Some(oldest) = oldest {
                self.0.remove(&oldest);
            }
        }
        self.0.entry(version).or_default().extend(times);
    }

    /// Is the version `of` written at `now` the one written at `at`, put back?
    fn holds(&self, of: String, now: u64, at: u64) -> bool {
        self.0.get(&(now, of)).is_some_and(|was| was.contains(&at))
    }
}

/// A change's turn at a path ([`VirtualFileSystem::turn`]): held while it is made. The last one
/// of a path forgets it, so that nothing is left of a write.
pub(crate) struct Turn {
    held: Option<Held>,
    lane: Option<Arc<Lane>>,
    workspace: Arc<Workspace>,
    path: String,
}

enum Held {
    /// With others of its kind: nothing of it is kept for an undo.
    Shared(#[allow(dead_code)] tokio::sync::OwnedRwLockReadGuard<()>),
    /// By itself.
    Alone(#[allow(dead_code)] OwnedRwLockWriteGuard<()>),
}

impl Drop for Turn {
    fn drop(&mut self) {
        self.held = None;
        // Handed over here and now: nothing that comes after gets in before who is next.
        if let Some(lane) = self.lane.take() {
            lane.hand_over();
        }
        let mut turns = self.workspace.turns.lock().unwrap();
        // Who else holds it or waits for it has a clone of its own.
        if turns
            .get(&self.path)
            .is_some_and(|lane| Arc::strong_count(lane) == 1)
        {
            turns.remove(&self.path);
        }
    }
}

impl std::fmt::Debug for VirtualFileSystem {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("VirtualFileSystem")
            .field("namespace", &self.namespace)
            .field("max_file_bytes", &self.max_file_bytes)
            .finish_non_exhaustive()
    }
}

impl Default for VirtualFileSystem {
    fn default() -> Self {
        Self::new()
    }
}

impl VirtualFileSystem {
    /// Files in memory, namespace `default`, at most 10 MiB a file.
    pub fn new() -> Self {
        VirtualFileSystem {
            store: Arc::new(MemoryVfsStore::new()),
            namespace: "default".into(),
            max_file_bytes: 10 * 1024 * 1024,
            now: Arc::new(crate::util::now_ms),
        }
    }

    /// Keep the files in `store`.
    pub fn with_store(mut self, store: Arc<dyn VfsStore>) -> Self {
        self.store = store;
        self
    }

    /// Isolates several file systems in one store.
    pub fn with_namespace(mut self, namespace: impl Into<String>) -> Self {
        self.namespace = namespace.into();
        self
    }

    /// The largest file it takes, in bytes.
    pub fn with_max_file_bytes(mut self, max: u64) -> Self {
        self.max_file_bytes = max;
        self
    }

    /// The clock of `updated_at` (ms).
    pub fn with_clock(mut self, now: impl Fn() -> u64 + Send + Sync + 'static) -> Self {
        self.now = Arc::new(now);
        self
    }

    pub fn namespace(&self) -> &str {
        &self.namespace
    }

    pub fn max_file_bytes(&self) -> u64 {
        self.max_file_bytes
    }

    fn key(&self, path: &str) -> String {
        format!("{}:{path}", self.namespace)
    }

    /// Write a file: text (or base64 with `encoding: Some("base64")`) or bytes. The MIME type is
    /// guessed from the name when not given.
    pub async fn write(
        &self,
        path: &str,
        content: impl Into<VfsContent>,
        mime_type: Option<&str>,
        encoding: Option<&str>,
    ) -> Result<VirtualFileInfo> {
        let p = normalize_path(path).map_err(Error::Other)?;
        let (text, enc, size) = match content.into() {
            VfsContent::Bytes(b) => {
                let size = b.len() as u64;
                (B64.encode(b), "base64".to_string(), size)
            }
            VfsContent::Text(t) => {
                let enc = if encoding == Some("base64") {
                    "base64"
                } else {
                    "utf8"
                };
                let size = byte_length(&t, enc);
                (t, enc.to_string(), size)
            }
        };
        if size > self.max_file_bytes {
            return Err(Error::Other(format!(
                "\"{p}\" is {size} bytes; the limit is {}",
                self.max_file_bytes
            )));
        }
        let file = VirtualFile {
            path: p.clone(),
            content: text,
            encoding: enc,
            mime_type: mime_type.map_or_else(|| mime_from_path(&p), str::to_string),
            size,
            updated_at: (self.now)(),
        };
        let info = file.info();
        self.store.put(&self.key(&p), file).await?;
        Ok(info)
    }

    pub async fn read(&self, path: &str) -> Result<Option<VirtualFile>> {
        let p = normalize_path(path).map_err(Error::Other)?;
        self.store.get(&self.key(&p)).await
    }

    /// Which store the files are in.
    fn store_id(&self) -> usize {
        Arc::as_ptr(&self.store).cast::<()>() as usize
    }

    /// Which thing a file is, for an undo: the same path of another workspace is another.
    pub(crate) fn thing_key(&self, path: &str) -> String {
        let (store, namespace) = (self.store_id(), &self.namespace);
        format!("{store:x}:{}:{namespace}{path}", namespace.len())
    }

    fn workspace_id(&self) -> (usize, String) {
        (self.store_id(), self.namespace.clone())
    }

    /// What is known of where the files are, to tell apart two that certainly are not one.
    pub(crate) fn known_workspace(&self) -> UndoWorkspace {
        let own = self.store.own_files();
        UndoWorkspace {
            backend: own.then(|| format!("memory:{:x}", self.store_id())),
            namespace: Some(self.namespace.clone()),
        }
    }

    /// This workspace, where somebody watches it.
    fn watched(&self) -> Option<Arc<Workspace>> {
        Workspace::watched(&self.workspace_id())
    }

    /// Watch this workspace, for as long as what this gives back is held.
    pub(crate) fn watch(&self) -> Arc<Workspace> {
        Workspace::watch(self.workspace_id())
    }

    /// Changes of one file of the workspace - the file tools', a program's and an undo's - wait
    /// for each other where one of them is kept for an undo (`kept`): hold what this gives back
    /// while you change it. A kept one waits for every change that is going, and kept ones and
    /// undos take their turns in the order they ask; any other waits only for one that has its
    /// turn, never for one still waiting. A change that is not kept, in a workspace no journal
    /// watches, takes nothing: `None`, as for a path the file system refuses itself.
    pub(crate) async fn turn(&self, path: &str, kept: bool) -> Option<Turn> {
        let path = normalize_path(path).ok()?;
        Workspace::turn(self.workspace_id(), path, kept).await
    }

    /// The turn of an undo at `path` ([`Workspace::turn_when_free`]). `None`: a path the file
    /// system refuses itself.
    pub(crate) async fn turn_when_free(
        &self,
        path: &str,
        stop: &CancellationToken,
    ) -> Result<Option<Turn>> {
        let Ok(path) = normalize_path(path) else {
            return Ok(None);
        };
        let turn = Workspace::turn_when_free(self.workspace_id(), path, stop).await?;
        Ok(Some(turn))
    }

    /// `file`, just written, is the version that was written at `was`.
    pub(crate) fn note_put_back(&self, file: &VirtualFile, was: u64) {
        let Some(workspace) = self.watched() else {
            return;
        };
        let mut put_back = workspace.put_back.lock().unwrap();
        put_back.note(version_of(file), file.updated_at, was, MAX_PUT_BACK);
    }

    /// Is `file` the one written at `at`, or that version put back?
    pub(crate) fn was_written_at(&self, file: &VirtualFile, at: u64) -> bool {
        if file.updated_at == at {
            return true;
        }
        let Some(workspace) = self.watched() else {
            return false;
        };
        let put_back = workspace.put_back.lock().unwrap();
        put_back.holds(version_of(file), file.updated_at, at)
    }

    /// Delete a file: `true` when it was there.
    pub async fn delete(&self, path: &str) -> Result<bool> {
        let p = normalize_path(path).map_err(Error::Other)?;
        let key = self.key(&p);
        let existed = self.store.get(&key).await?.is_some();
        self.store.delete(&key).await?;
        Ok(existed)
    }

    /// Files under a prefix (`/` = all), sorted by path.
    pub async fn list(&self, prefix: &str) -> Result<Vec<VirtualFileInfo>> {
        let dir = if prefix == "/" {
            "/".to_string()
        } else {
            format!("{}/", normalize_path(prefix).map_err(Error::Other)?)
        };
        let files = self.store.all(&format!("{}:", self.namespace)).await?;
        let mut out: Vec<VirtualFileInfo> = files
            .iter()
            .filter(|f| dir == "/" || f.path.starts_with(&dir))
            .map(VirtualFile::info)
            .collect();
        out.sort_by(|a, b| compare_paths(&a.path, &b.path));
        Ok(out)
    }

    /// Remove every file (of this namespace).
    pub async fn clear(&self) -> Result<()> {
        for f in self.list("/").await? {
            self.delete(&f.path).await?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    /// The turns held in the file system's workspace; `None`: nobody watches it.
    fn held(vfs: &VirtualFileSystem) -> Option<usize> {
        vfs.watched().map(|w| w.turns.lock().unwrap().len())
    }

    /// Is there anything of the file system's workspace at all?
    fn known(vfs: &VirtualFileSystem) -> bool {
        WORKSPACES.lock().unwrap().contains_key(&vfs.workspace_id())
    }

    /// With no journal a change takes no lock and leaves nothing: as without the feature.
    #[tokio::test]
    async fn guard_with_no_journal_a_change_takes_nothing() {
        let vfs = VirtualFileSystem::new();
        assert!(vfs.turn("/a.txt", false).await.is_none());
        assert!(!known(&vfs));
    }

    #[tokio::test]
    async fn guard_nothing_is_left_of_a_workspace_nobody_watches() {
        let store: Arc<dyn VfsStore> = Arc::new(MemoryVfsStore::new());
        let one = VirtualFileSystem::new().with_store(store.clone());
        let two = VirtualFileSystem::new().with_store(store);
        let watching = one.watch();
        // The same store and namespace are the same workspace.
        assert!(Arc::ptr_eq(&watching, &two.watch()));
        let turn = two.turn("/a.txt", false).await;
        drop(watching);
        assert_eq!(held(&one), Some(1));
        drop(turn);
        assert!(!known(&one));
    }

    /// A version put back again is still every version it had been. Another one put back is
    /// nothing of what the one before it had been, and takes nothing from it: it can come again.
    #[test]
    fn guard_a_put_back_version_is_what_it_had_been() {
        let vfs = VirtualFileSystem::new();
        let _watching = vfs.watch();
        let written = |updated_at| VirtualFile {
            path: "/a.txt".into(),
            content: String::new(),
            encoding: "utf8".into(),
            mime_type: "text/plain".into(),
            size: 0,
            updated_at,
        };
        vfs.note_put_back(&written(3), 1);
        vfs.note_put_back(&written(5), 3);
        assert!(vfs.was_written_at(&written(5), 1) && vfs.was_written_at(&written(5), 3));
        vfs.note_put_back(&written(9), 7);
        assert!(vfs.was_written_at(&written(9), 7));
        assert!(!vfs.was_written_at(&written(9), 1));
        assert!(vfs.was_written_at(&written(5), 1) && vfs.was_written_at(&written(5), 3));
        // The one before that is put back again: still all it had been.
        vfs.note_put_back(&written(11), 5);
        assert!(
            [1, 3, 5]
                .iter()
                .all(|at| vfs.was_written_at(&written(11), *at))
        );
        assert!(!vfs.was_written_at(&written(11), 7));
    }

    /// What was put back is known by what it holds too: other words under the same path and time
    /// are not what an undo wrote.
    #[test]
    fn guard_other_words_of_the_same_moment_are_nothing_that_was_put_back() {
        let vfs = VirtualFileSystem::new();
        let _watching = vfs.watch();
        let written = |content: &str, encoding: &str| VirtualFile {
            path: "/a.txt".into(),
            content: content.into(),
            encoding: encoding.into(),
            mime_type: "text/plain".into(),
            size: 0,
            updated_at: 5,
        };
        vfs.note_put_back(&written("put back", "utf8"), 1);
        assert!(vfs.was_written_at(&written("put back", "utf8"), 1));
        assert!(!vfs.was_written_at(&written("the person's", "utf8"), 1));
        assert!(!vfs.was_written_at(&written("put back", "base64"), 1));
    }

    #[test]
    fn guard_only_so_many_versions_put_back_are_remembered() {
        let mut put_back = PutBack::default();
        let path = |n: u64| format!("/{n}");
        for n in 1..=3 {
            put_back.note(path(n), 10 + n, n, 2);
        }
        assert_eq!(put_back.0.len(), 2);
        // The one written longest ago is the one forgotten.
        assert!(!put_back.holds(path(1), 11, 1));
        assert!(put_back.holds(path(2), 12, 2) && put_back.holds(path(3), 13, 3));
        // Put back again and again, one file stays one version that knows all it has been.
        put_back.note(path(3), 20, 13, 2);
        put_back.note(path(3), 30, 20, 2);
        assert_eq!(put_back.0.len(), 2);
        assert!(
            [3, 13, 20]
                .into_iter()
                .all(|at| put_back.holds(path(3), 30, at))
        );
        assert!(put_back.holds(path(2), 12, 2));
    }

    #[test]
    fn guard_a_workspace_that_ends_takes_no_other_with_it() {
        let vfs = VirtualFileSystem::new();
        let old = vfs.watch();
        // What another thread can do between the last holder's leaving and the workspace's end.
        WORKSPACES.lock().unwrap().remove(&vfs.workspace_id());
        let new = vfs.watch();
        drop(old);
        assert!(vfs.watched().is_some_and(|w| Arc::ptr_eq(&w, &new)));
    }

    #[tokio::test]
    async fn guard_no_path_is_remembered_once_nobody_changes_it() {
        let (vfs, path) = (VirtualFileSystem::new(), "/a.txt");
        let _watching = vfs.watch();
        for kept in [false, true] {
            let turn = vfs.turn(path, kept).await;
            assert_eq!(held(&vfs), Some(1));
            drop(turn);
            assert_eq!(held(&vfs), Some(0));
        }
        let (one, two) = (vfs.turn(path, false).await, vfs.turn(path, false).await);
        drop(one);
        assert_eq!(held(&vfs), Some(1));
        drop(two);
        assert_eq!(held(&vfs), Some(0));
    }

    /// The path stays one and the same lock while a change of it waits its turn.
    #[tokio::test]
    async fn guard_a_path_someone_waits_for_is_not_forgotten() {
        let (vfs, path) = (Arc::new(VirtualFileSystem::new()), "/a.txt");
        let _watching = vfs.watch();
        let first = vfs.turn(path, false).await;
        let kept = tokio::spawn({
            let vfs = vfs.clone();
            async move { vfs.turn(path, true).await }
        });
        tokio::time::sleep(Duration::from_millis(20)).await;
        drop(first);
        let kept = kept.await.unwrap();
        // Alone: nobody else changes the file meanwhile.
        let late = tokio::time::timeout(Duration::from_millis(50), vfs.turn(path, false)).await;
        assert!(late.is_err());
        drop(kept);
        assert!(vfs.turn(path, false).await.is_some());
        assert_eq!(held(&vfs), Some(0));
    }

    /// An undo that waits holds up nothing that is not kept, takes its turn once nobody holds the
    /// path, and one given up leaves no path behind.
    #[tokio::test]
    async fn guard_an_undo_that_waits_holds_up_no_change_that_is_not_kept() {
        let (vfs, path) = (VirtualFileSystem::new(), "/a.txt");
        let _watching = vfs.watch();
        let stop = CancellationToken::new();
        let first = vfs.turn(path, false).await;
        let mut undo = Box::pin(vfs.turn_when_free(path, &stop));
        assert!(futures::poll!(undo.as_mut()).is_pending());
        // A change that nothing is kept of goes on beside the first.
        let beside = tokio::time::timeout(Duration::from_millis(100), vfs.turn(path, false));
        assert!(beside.await.is_ok_and(|turn| turn.is_some()));
        drop(first);
        assert!(undo.await.unwrap().is_some());
        assert_eq!(held(&vfs), Some(0));
        // Stopped: not taken, free as it is.
        stop.cancel();
        assert!(vfs.turn_when_free(path, &stop).await.is_err());
        assert_eq!(held(&vfs), Some(0));
        // Given up while somebody holds it.
        let first = vfs.turn(path, false).await;
        let stop = CancellationToken::new();
        let mut undo = Box::pin(vfs.turn_when_free(path, &stop));
        assert!(futures::poll!(undo.as_mut()).is_pending());
        stop.cancel();
        assert!(undo.await.is_err());
        drop(first);
        assert_eq!(held(&vfs), Some(0));
    }

    /// A kept change that only waits holds up none that is not kept, and takes its turn after
    /// them, before an undo that asked later.
    #[tokio::test]
    async fn guard_a_kept_change_that_only_waits_holds_up_no_other() {
        let (vfs, path) = (VirtualFileSystem::new(), "/a.txt");
        let _watching = vfs.watch();
        let first = vfs.turn(path, false).await;
        let mut kept = Box::pin(vfs.turn(path, true));
        assert!(futures::poll!(kept.as_mut()).is_pending());
        let beside = tokio::time::timeout(Duration::from_millis(100), vfs.turn(path, false));
        let beside = beside.await.expect("held up by a change that only waits");
        drop(first);
        assert!(futures::poll!(kept.as_mut()).is_pending());
        // The undo came after the kept change: free as the path becomes, it is not the undo's.
        let stop = CancellationToken::new();
        let mut undo = Box::pin(vfs.turn_when_free(path, &stop));
        assert!(futures::poll!(undo.as_mut()).is_pending());
        drop(beside);
        assert!(futures::poll!(undo.as_mut()).is_pending());
        let kept = kept.await.unwrap();
        drop(kept);
        assert!(undo.await.unwrap().is_some());
        assert_eq!(held(&vfs), Some(0));
    }

    /// The path goes to who is next the moment it is let go: changes that are not kept, one after
    /// another, cannot keep a kept one waiting.
    #[tokio::test]
    async fn guard_a_kept_change_is_next_the_moment_the_path_is_let_go() {
        let (vfs, path) = (VirtualFileSystem::new(), "/a.txt");
        let _watching = vfs.watch();
        let first = vfs.turn(path, false).await;
        let mut kept = Box::pin(vfs.turn(path, true));
        assert!(futures::poll!(kept.as_mut()).is_pending());
        drop(first);
        // The very next change, with nothing run in between.
        let mut next = Box::pin(vfs.turn(path, false));
        assert!(futures::poll!(next.as_mut()).is_pending());
        drop(kept.await);
        assert!(next.await.is_some());
        assert_eq!(held(&vfs), Some(0));
    }

    /// An undo and a kept change take their turns in the order they ask.
    #[tokio::test]
    async fn guard_an_undo_and_a_kept_change_go_in_the_order_they_ask() {
        let (vfs, path) = (VirtualFileSystem::new(), "/a.txt");
        let _watching = vfs.watch();
        let stop = CancellationToken::new();
        let first = vfs.turn(path, false).await;
        let mut undo = Box::pin(vfs.turn_when_free(path, &stop));
        assert!(futures::poll!(undo.as_mut()).is_pending());
        let mut kept = Box::pin(vfs.turn(path, true));
        assert!(futures::poll!(kept.as_mut()).is_pending());
        drop(first);
        let undo = undo.await.unwrap();
        assert!(futures::poll!(kept.as_mut()).is_pending());
        drop(undo);
        drop(kept.await);
        assert_eq!(held(&vfs), Some(0));
    }

    /// A stopped run drops a change that waits: also one that was just given the turn.
    #[tokio::test]
    async fn guard_a_wait_given_up_leaves_no_path_behind() {
        let (vfs, path) = (VirtualFileSystem::new(), "/a.txt");
        let _watching = vfs.watch();
        let first = vfs.turn(path, false).await;
        let mut waiting = Box::pin(vfs.turn(path, true));
        assert!(futures::poll!(waiting.as_mut()).is_pending());
        drop(first);
        drop(waiting);
        assert_eq!(held(&vfs), Some(0));
        // Handed the path and dropped without taking it, with another behind: it goes on to that.
        let first = vfs.turn(path, false).await;
        let (mut one, mut two) = (
            Box::pin(vfs.turn(path, true)),
            Box::pin(vfs.turn(path, true)),
        );
        assert!(futures::poll!(one.as_mut()).is_pending());
        assert!(futures::poll!(two.as_mut()).is_pending());
        drop(first);
        drop(one);
        let two = tokio::time::timeout(Duration::from_millis(100), two).await;
        drop(two.expect("the path was lost with a wait given up"));
        assert_eq!(held(&vfs), Some(0));
        // An undo given up while it is next leaves that place to who is behind it.
        let first = vfs.turn(path, false).await;
        let stop = CancellationToken::new();
        let mut undo = Box::pin(vfs.turn_when_free(path, &stop));
        let mut kept = Box::pin(vfs.turn(path, true));
        assert!(futures::poll!(undo.as_mut()).is_pending());
        assert!(futures::poll!(kept.as_mut()).is_pending());
        stop.cancel();
        assert!(undo.await.is_err());
        drop(first);
        let kept = tokio::time::timeout(Duration::from_millis(100), kept).await;
        drop(kept.expect("the place of an undo given up was not left"));
        assert_eq!(held(&vfs), Some(0));
    }
}
