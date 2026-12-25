//! OAuth records kept in a file between processes (the Node core's `FileOAuthStore`): one JSON
//! object, key to value, the keys being the providers' own - each under its server's namespace
//! ([`crate::mcp::mcp_oauth_namespace`]), so a file shared by several servers never hands one
//! server's token to another.
//!
//! A token is a bearer credential: whoever can read the file can act as the user. So the file
//! is written with mode 0600 in a directory made with mode 0700 (Unix), and every write goes
//! through a temporary file and a rename - a reader never sees a half-written store (and so
//! never starts a new authorization for nothing), and a crash in the middle of a write loses
//! no token.
//!
//! Writes through every store of one file take turns in this process, and each reads the file
//! again inside its turn. Two PROCESSES sharing one file can still lose an update (both read,
//! both write, the later wins): give each its own path when they authorize different servers at
//! the same time.
//!
//! A file that cannot be read, or whose text is not JSON, may hold tokens: the call fails and the
//! file is left as it is.

use crate::mcp::oauth::McpOAuthStorage;
use crate::mcp::transport::McpError;
use async_trait::async_trait;
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::io::{ErrorKind, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError, Weak};

/// The mode of the store's file (Unix): its owner only.
pub const MCP_OAUTH_FILE_MODE: u32 = 0o600;
/// The mode of a directory made for the store (Unix).
pub const MCP_OAUTH_DIR_MODE: u32 = 0o700;

/// OAuth records in a JSON file. See the module's notes.
pub struct FileOAuthStorage {
    path: Arc<PathBuf>,
}

static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

/// One read-modify-write at a time per file, over every store of it: each provider may make its
/// own, and two writes at once would drop one of them.
static TURNS: Mutex<BTreeMap<PathBuf, Weak<Mutex<()>>>> = Mutex::new(BTreeMap::new());

fn turn_of(file: PathBuf) -> Arc<Mutex<()>> {
    let mut turns = TURNS.lock().unwrap_or_else(PoisonError::into_inner);
    turns.retain(|_, turn| turn.strong_count() > 0);
    if let Some(turn) = turns.get(&file).and_then(Weak::upgrade) {
        return turn;
    }
    let turn = Arc::default();
    turns.insert(file, Arc::downgrade(&turn));
    turn
}

/// The name two spellings of one file share: absolute, `.` and `..` taken out by the letters, as
/// Node's `path.resolve` does (links are not followed).
fn resolved(path: &Path) -> PathBuf {
    let absolute = std::path::absolute(path).unwrap_or_else(|_| path.to_path_buf());
    let mut out = PathBuf::new();
    for part in absolute.components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other),
        }
    }
    out
}

fn failed(what: &str, e: std::io::Error) -> McpError {
    // The kind only: a path may name a user, and nothing of the store's content is ever said.
    McpError::Auth(format!(
        "MCP OAuth storage: could not {what} ({})",
        e.kind()
    ))
}

/// Everything stored. A file that is not there is an empty store. One that cannot be read, or
/// whose text is not JSON, is an error, so that no write replaces the tokens it may hold. One
/// that holds nothing to lose (blank, or JSON that is not an object) reads as empty - as in the
/// Node core, where a file holding `null` must not fail every call forever.
fn read_all(path: &Path) -> Result<Map<String, Value>, McpError> {
    let text = match std::fs::read_to_string(path) {
        Ok(text) => text,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Map::new()),
        Err(e) => return Err(failed("read the file", e)),
    };
    if text.trim().is_empty() {
        return Ok(Map::new());
    }
    match serde_json::from_str::<Value>(&text) {
        Ok(Value::Object(all)) => Ok(all),
        Ok(_) => Ok(Map::new()),
        // The parser's message is not passed on: it may quote the text.
        Err(_) => Err(McpError::Auth(
            "MCP OAuth storage: the file is not JSON; it is left as it is".into(),
        )),
    }
}

fn write_all(path: &Path, all: &Map<String, Value>) -> Result<(), McpError> {
    if let Some(dir) = path.parent().filter(|d| !d.as_os_str().is_empty()) {
        let mut builder = std::fs::DirBuilder::new();
        builder.recursive(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(MCP_OAUTH_DIR_MODE);
        }
        builder
            .create(dir)
            .map_err(|e| failed("make its directory", e))?;
    }
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(format!(
        ".{}.{}.tmp",
        std::process::id(),
        TEMP_SEQ.fetch_add(1, Ordering::Relaxed)
    ));
    let tmp = path.with_file_name(name);
    // Whatever is at the temporary name (a leftover, a link somebody put there) is not written
    // through: it is removed, and the file is made anew - or the write fails.
    let _ = std::fs::remove_file(&tmp);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(MCP_OAUTH_FILE_MODE);
    }
    let written = (|| {
        let mut file = options.open(&tmp)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            // The process's umask can only narrow a mode; said again, it cannot widen one.
            file.set_permissions(std::fs::Permissions::from_mode(MCP_OAUTH_FILE_MODE))?;
        }
        let text = serde_json::to_string_pretty(&Value::Object(all.clone()))?;
        file.write_all(text.as_bytes())?;
        file.sync_all()?;
        // Atomic on POSIX: a reader sees the old file or the new one, never a part of either.
        std::fs::rename(&tmp, path)
    })();
    if let Err(e) = written {
        let _ = std::fs::remove_file(&tmp);
        return Err(failed("write the file", e));
    }
    Ok(())
}

impl FileOAuthStorage {
    /// A store at `path`. Nothing is read or made until it is used.
    pub fn new(path: impl Into<PathBuf>) -> Self {
        FileOAuthStorage {
            path: Arc::new(path.into()),
        }
    }

    /// The Node core's default place, `~/.agent/mcp-oauth.json` (`None` without a home
    /// directory in the environment).
    pub fn default_path() -> Option<PathBuf> {
        let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"))?;
        Some(PathBuf::from(home).join(".agent").join("mcp-oauth.json"))
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    async fn turn<T: Send + 'static>(
        &self,
        work: impl FnOnce(&Path) -> Result<T, McpError> + Send + 'static,
    ) -> Result<T, McpError> {
        let turn = turn_of(resolved(&self.path));
        let path = self.path.clone();
        // Taken on the blocking thread: a caller that is dropped does not give it up while the
        // write goes on.
        tokio::task::spawn_blocking(move || {
            let _turn = turn.lock().unwrap_or_else(PoisonError::into_inner);
            work(&path)
        })
        .await
        .map_err(|_| McpError::Auth("MCP OAuth storage: the file task failed".into()))?
    }
}

// Never the path's content, and no value: the path alone.
impl std::fmt::Debug for FileOAuthStorage {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("FileOAuthStorage")
            .field("path", &self.path)
            .finish()
    }
}

#[async_trait]
impl McpOAuthStorage for FileOAuthStorage {
    fn location(&self) -> Option<String> {
        Some(format!("file:{}", resolved(&self.path).display()))
    }

    async fn get(&self, key: &str) -> Result<Option<String>, McpError> {
        let key = key.to_string();
        self.turn(move |path| {
            Ok(read_all(path)?
                .get(&key)
                .and_then(Value::as_str)
                .map(str::to_string))
        })
        .await
    }

    async fn set(&self, key: &str, value: &str) -> Result<(), McpError> {
        let (key, value) = (key.to_string(), value.to_string());
        self.turn(move |path| {
            let mut all = read_all(path)?;
            all.insert(key, Value::String(value));
            write_all(path, &all)
        })
        .await
    }

    async fn delete(&self, key: &str) -> Result<(), McpError> {
        let key = key.to_string();
        self.turn(move |path| {
            let mut all = read_all(path)?;
            if all.remove(&key).is_none() {
                return Ok(());
            }
            write_all(path, &all)
        })
        .await
    }
}
