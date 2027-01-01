//! A small virtual file system - the agent's (and the person's) workspace: attachments the person
//! adds, reports the agent writes. A port of the Dart port's `files/vfs.dart` (the browser core's
//! `files/vfs.ts`): the same paths (POSIX-like, always absolute, a "directory" is a prefix), the
//! same records and limits. Where it keeps the files is a [`VfsStore`]: in memory by default
//! ([`MemoryVfsStore`]); a host gives one of its own (a database, a directory) to keep them.

use crate::error::{Error, Result};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as B64;
use futures::future::BoxFuture;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::{Arc, LazyLock, Mutex, OnceLock, Weak};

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
    /// What is kept of its workspace, once something asked for it.
    workspace: OnceLock<Arc<Workspace>>,
}

/// What the file tools and an undo keep of one workspace: two file systems over one store and
/// namespace are the same files, and share it.
#[derive(Default)]
struct Workspace {
    /// One turn per path that is being changed.
    turns: Mutex<HashMap<String, Arc<tokio::sync::RwLock<()>>>>,
    /// A version an undo put back has a new time: the times it had before.
    put_back: Mutex<HashMap<String, PutBack>>,
}

/// The workspaces some file system holds, by their store and namespace.
static WORKSPACES: LazyLock<Mutex<HashMap<(usize, String), Weak<Workspace>>>> =
    LazyLock::new(Mutex::default);

struct PutBack {
    now: u64,
    was: HashSet<u64>,
}

/// A change's turn at a path ([`VirtualFileSystem::turn`]): held while it is made. The last one
/// of a path forgets it, so that nothing is left of a write.
pub(crate) struct Turn {
    held: Option<Held>,
    workspace: Arc<Workspace>,
    path: String,
}

enum Held {
    /// With others of its kind: nothing of it is kept for an undo.
    Shared(#[allow(dead_code)] tokio::sync::OwnedRwLockReadGuard<()>),
    /// By itself.
    Alone(#[allow(dead_code)] tokio::sync::OwnedRwLockWriteGuard<()>),
}

impl Drop for Turn {
    fn drop(&mut self) {
        self.held = None;
        let mut turns = self.workspace.turns.lock().unwrap();
        // Who else holds it or waits for it has a clone of its own.
        if turns
            .get(&self.path)
            .is_some_and(|turn| Arc::strong_count(turn) == 1)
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
            workspace: OnceLock::new(),
        }
    }

    /// Keep the files in `store`.
    pub fn with_store(mut self, store: Arc<dyn VfsStore>) -> Self {
        self.store = store;
        self.workspace = OnceLock::new();
        self
    }

    /// Isolates several file systems in one store.
    pub fn with_namespace(mut self, namespace: impl Into<String>) -> Self {
        self.namespace = namespace.into();
        self.workspace = OnceLock::new();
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

    fn workspace(&self) -> &Arc<Workspace> {
        self.workspace.get_or_init(|| {
            let mut all = WORKSPACES.lock().unwrap();
            all.retain(|_, workspace| workspace.strong_count() > 0);
            let key = (self.store_id(), self.namespace.clone());
            if let Some(workspace) = all.get(&key).and_then(Weak::upgrade) {
                return workspace;
            }
            let workspace = Arc::default();
            all.insert(key, Arc::downgrade(&workspace));
            workspace
        })
    }

    /// Which thing a file is, for an undo: the same path of another workspace is another.
    pub(crate) fn thing_key(&self, path: &str) -> String {
        let (store, namespace) = (self.store_id(), &self.namespace);
        format!("{store:x}:{}:{namespace}{path}", namespace.len())
    }

    /// Changes of one file of the workspace - the file tools', a program's and an undo's - wait
    /// for each other where one of them is kept for an undo (`kept`): hold what this gives back
    /// while you change it. With none such at work, a change starts at once. `None` for a path
    /// the file system refuses itself.
    pub(crate) async fn turn(&self, path: &str, kept: bool) -> Option<Turn> {
        let key = normalize_path(path).ok()?;
        let workspace = self.workspace().clone();
        let turn = workspace
            .turns
            .lock()
            .unwrap()
            .entry(key.clone())
            .or_default()
            .clone();
        let held = Some(if kept {
            Held::Alone(turn.write_owned().await)
        } else {
            Held::Shared(turn.read_owned().await)
        });
        Some(Turn {
            held,
            workspace,
            path: key,
        })
    }

    /// `file`, just written, is the version that was written at `was`.
    pub(crate) fn note_put_back(&self, file: &VirtualFile, was: u64) {
        let mut paths = self.workspace().put_back.lock().unwrap();
        let known = paths.entry(file.path.clone()).or_insert_with(|| PutBack {
            now: file.updated_at,
            was: HashSet::new(),
        });
        // Not the version put back last: what that one had been says nothing of this one.
        if known.now != was {
            known.was.clear();
        }
        known.now = file.updated_at;
        known.was.insert(was);
    }

    /// Is `file` the one written at `at`, or that version put back?
    pub(crate) fn was_written_at(&self, file: &VirtualFile, at: u64) -> bool {
        file.updated_at == at
            || self
                .workspace()
                .put_back
                .lock()
                .unwrap()
                .get(&file.path)
                .is_some_and(|k| k.now == file.updated_at && k.was.contains(&at))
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

    fn held(vfs: &VirtualFileSystem) -> usize {
        vfs.workspace().turns.lock().unwrap().len()
    }

    /// With undo off every write takes a turn too: nothing is left of it.
    #[tokio::test]
    async fn guard_no_path_is_remembered_once_nobody_changes_it() {
        let vfs = VirtualFileSystem::new();
        for kept in [false, true] {
            let turn = vfs.turn("/a.txt", kept).await;
            assert_eq!(held(&vfs), 1);
            drop(turn);
            assert_eq!(held(&vfs), 0);
        }
        let (one, two) = (
            vfs.turn("/a.txt", false).await,
            vfs.turn("/a.txt", false).await,
        );
        drop(one);
        assert_eq!(held(&vfs), 1);
        drop(two);
        assert_eq!(held(&vfs), 0);
    }

    /// The path stays one and the same lock while a change of it waits its turn.
    #[tokio::test]
    async fn guard_a_path_someone_waits_for_is_not_forgotten() {
        let vfs = Arc::new(VirtualFileSystem::new());
        let first = vfs.turn("/a.txt", false).await;
        let kept = tokio::spawn({
            let vfs = vfs.clone();
            async move { vfs.turn("/a.txt", true).await }
        });
        tokio::time::sleep(Duration::from_millis(20)).await;
        drop(first);
        let kept = kept.await.unwrap();
        // Alone: nobody else changes the file meanwhile.
        let late = tokio::time::timeout(Duration::from_millis(50), vfs.turn("/a.txt", false)).await;
        assert!(late.is_err());
        drop(kept);
        assert!(vfs.turn("/a.txt", false).await.is_some());
        assert_eq!(held(&vfs), 0);
    }
}
