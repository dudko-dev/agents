//! The agent's session context ([`ContextStore`], `config.memory`) on the storage ports, and the
//! conversations the gateway's file store kept, read from where they are.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde_json::Value;

use super::{Id, Limit, Owner, PageRequest, SessionPort, StorageError, legacy_id};
use crate::error::{Error, Result};
use crate::memory::store::{ContextStore, StoredMessage};

/// What marks a conversation file as moved into the ports: an empty file beside it.
const MOVED: &str = "json.moved";

/// A [`ContextStore`] over a backend's `session.*` operations, for one owner: an item per
/// message.
///
/// ```
/// # use std::sync::Arc;
/// # use dudko_agent::storage::{MemoryStorage, Owner, PortContextStore};
/// # use dudko_agent::{AgentConfig, ContextStore};
/// # fn demo(config: &mut AgentConfig) {
/// let store = Arc::new(MemoryStorage::new());
/// config.memory = Some(Arc::new(PortContextStore::new(store, Owner::local())));
/// # }
/// ```
///
/// A session id is kept as the contract keeps an older key ([`legacy_id`]): as it is, unless it
/// breaks the rules of an id.
pub struct PortContextStore<B: ?Sized> {
    backend: Arc<B>,
    owner: Owner,
    files: Option<PathBuf>,
    /// Held over every operation while there are files: a move reads, then writes.
    moving: tokio::sync::Mutex<()>,
}

impl<B: SessionPort + ?Sized> PortContextStore<B> {
    pub fn new(backend: Arc<B>, owner: Owner) -> Self {
        Self {
            backend,
            owner,
            files: None,
            moving: tokio::sync::Mutex::new(()),
        }
    }

    /// Also read the conversations a file store kept in `dir`, one `<session>.json` each: the
    /// gateway's file store has them in `<its directory>/memory`.
    ///
    /// A session the backend holds nothing of is read from its file. The first message added to
    /// it brings the whole conversation into the backend; from then on the file is not read
    /// again. The file stays as it was (an empty `<session>.json.moved` beside it says it was
    /// moved), so it still holds the conversation: delete the directory when you no longer need
    /// it. [`clear`](ContextStore::clear) removes a session's file too.
    ///
    /// One process may move a directory's sessions at a time.
    pub fn with_files(mut self, dir: impl Into<PathBuf>) -> Self {
        self.files = Some(dir.into());
        self
    }

    /// Where the session's file is, with a directory to look in. Only an id the file store gave
    /// a file to names one: no other reaches the disk.
    fn path(&self, session_id: &str) -> Option<PathBuf> {
        let plain = (1..=64).contains(&session_id.len())
            && session_id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
        let dir = self.files.as_ref().filter(|_| plain)?;
        Some(dir.join(format!("{session_id}.json")))
    }

    /// What the session's file holds, when it has one that was not moved.
    async fn unmoved(&self, session_id: &str) -> Result<Option<Vec<StoredMessage>>> {
        let Some(path) = self.path(session_id) else {
            return Ok(None);
        };
        if exists(&path.with_extension(MOVED), session_id).await? {
            return Ok(None);
        }
        match tokio::fs::read_to_string(&path).await {
            Ok(text) => serde_json::from_str(&text)
                .map(Some)
                .map_err(|e| failed(session_id, e)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(failed(session_id, e)),
        }
    }

    /// Say that the backend has the session from now on.
    async fn mark_moved(&self, session_id: &str) -> Result<()> {
        if let Some(path) = self.path(session_id)
            && exists(&path, session_id).await?
        {
            tokio::fs::write(path.with_extension(MOVED), b"")
                .await
                .map_err(|e| failed(session_id, e))?;
        }
        Ok(())
    }

    async fn stored(&self, id: &Id) -> Result<Vec<Value>> {
        let mut items = Vec::new();
        let mut page = PageRequest::first(Limit::MAX);
        loop {
            let found = self
                .backend
                .read_session(&self.owner, id, None, page.clone())
                .await
                .map_err(kept)?;
            items.extend(found.items.into_iter().map(|item| item.json));
            match found.next {
                Some(next) => page.cursor = Some(next),
                None => return Ok(items),
            }
        }
    }

    async fn holds_nothing(&self, id: &Id) -> Result<bool> {
        let first = PageRequest::first(Limit::new(1).map_err(kept)?);
        let found = self
            .backend
            .read_session(&self.owner, id, None, first)
            .await
            .map_err(kept)?;
        Ok(found.items.is_empty())
    }

    async fn hold(&self) -> Option<tokio::sync::MutexGuard<'_, ()>> {
        match self.files {
            Some(_) => Some(self.moving.lock().await),
            None => None,
        }
    }
}

#[async_trait::async_trait]
impl<B: SessionPort + ?Sized> ContextStore for PortContextStore<B> {
    async fn load(&self, session_id: &str) -> Result<Vec<StoredMessage>> {
        let id = key(session_id)?;
        let _one = self.hold().await;
        let items = self.stored(&id).await?;
        if items.is_empty()
            && let Some(old) = self.unmoved(session_id).await?
        {
            return Ok(old);
        }
        Ok(items.iter().filter_map(message).collect())
    }

    async fn append(&self, session_id: &str, message: StoredMessage) -> Result<()> {
        let id = key(session_id)?;
        let _one = self.hold().await;
        let old = match self.unmoved(session_id).await? {
            Some(old) if self.holds_nothing(&id).await? => Some(old),
            _ => None,
        };
        match old {
            // The file's conversation and the message, in one write.
            Some(mut all) => {
                all.push(message);
                self.backend
                    .replace_session(&self.owner, &id, items(&all)?)
                    .await
                    .map_err(kept)?;
            }
            None => {
                self.backend
                    .append_session(&self.owner, &id, items(&[message])?)
                    .await
                    .map_err(kept)?;
            }
        }
        self.mark_moved(session_id).await
    }

    async fn replace(&self, session_id: &str, messages: Vec<StoredMessage>) -> Result<()> {
        let id = key(session_id)?;
        let _one = self.hold().await;
        let items = items(&messages)?;
        // Every write is followed by the mark, so a failure between the two leaves the file
        // and an empty session, or the new conversation. One case needs the mark first: an
        // empty session says nothing about its file, and one that holds messages is being
        // emptied.
        if items.is_empty() && !self.holds_nothing(&id).await? {
            self.mark_moved(session_id).await?;
        }
        self.backend
            .replace_session(&self.owner, &id, items)
            .await
            .map_err(kept)?;
        self.mark_moved(session_id).await
    }

    async fn clear(&self, session_id: &str) -> Result<()> {
        let id = key(session_id)?;
        let _one = self.hold().await;
        // The file first, and it before its mark: a failure on the way leaves a session that can
        // be cleared again, never a file that would be read once the session is gone.
        if let Some(path) = self.path(session_id) {
            let mark = path.with_extension(MOVED);
            for path in [path, mark] {
                match tokio::fs::remove_file(&path).await {
                    Ok(()) => {}
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                    Err(e) => return Err(failed(session_id, e)),
                }
            }
        }
        self.backend
            .delete_session(&self.owner, &id)
            .await
            .map_err(kept)?;
        Ok(())
    }
}

async fn exists(path: &Path, session_id: &str) -> Result<bool> {
    tokio::fs::try_exists(path)
        .await
        .map_err(|e| failed(session_id, e))
}

fn key(session_id: &str) -> Result<Id> {
    Id::new(legacy_id(session_id)).map_err(kept)
}

fn kept(error: StorageError) -> Error {
    Error::msg(format!("context store: {error}"))
}

fn failed(session_id: &str, error: impl std::fmt::Display) -> Error {
    Error::msg(format!("context store: the file of {session_id}: {error}"))
}

fn items(messages: &[StoredMessage]) -> Result<Vec<Value>> {
    messages
        .iter()
        .map(|m| serde_json::to_value(m).map_err(|e| Error::msg(format!("context store: {e}"))))
        .collect()
}

/// An item as a message; what is not one (another writer's item) is left out.
fn message(item: &Value) -> Option<StoredMessage> {
    let text = |field| item.get(field)?.as_str().map(str::to_string);
    Some(StoredMessage {
        role: text("role")?,
        content: text("content")?,
        // A JavaScript writer's time may carry a fraction.
        ts: item.get("ts").and_then(|ts| {
            ts.as_u64()
                .or_else(|| ts.as_f64().filter(|t| *t >= 0.0).map(|t| t as u64))
        }),
    })
}
