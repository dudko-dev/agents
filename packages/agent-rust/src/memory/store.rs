//! Where a session's messages live between runs (`memory/store.ts`). [`MemoryStore`] keeps them
//! in the process; a host gives its own [`ContextStore`] for anything durable.

use crate::error::Result;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Mutex;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StoredMessage {
    /// `user` | `assistant` | `system`
    pub role: String,
    pub content: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ts: Option<u64>,
}

impl StoredMessage {
    pub fn new(role: impl Into<String>, content: impl Into<String>) -> Self {
        StoredMessage {
            role: role.into(),
            content: content.into(),
            ts: None,
        }
    }
}

#[async_trait::async_trait]
pub trait ContextStore: Send + Sync {
    async fn load(&self, session_id: &str) -> Result<Vec<StoredMessage>>;
    async fn append(&self, session_id: &str, message: StoredMessage) -> Result<()>;
    async fn replace(&self, session_id: &str, messages: Vec<StoredMessage>) -> Result<()>;
    async fn clear(&self, session_id: &str) -> Result<()>;
}

/// Messages kept in memory, per session.
#[derive(Debug, Default)]
pub struct MemoryStore(Mutex<HashMap<String, Vec<StoredMessage>>>);

impl MemoryStore {
    pub fn new() -> Self {
        Self::default()
    }
}

#[async_trait::async_trait]
impl ContextStore for MemoryStore {
    async fn load(&self, session_id: &str) -> Result<Vec<StoredMessage>> {
        Ok(self
            .0
            .lock()
            .unwrap()
            .get(session_id)
            .cloned()
            .unwrap_or_default())
    }
    async fn append(&self, session_id: &str, message: StoredMessage) -> Result<()> {
        self.0
            .lock()
            .unwrap()
            .entry(session_id.to_string())
            .or_default()
            .push(message);
        Ok(())
    }
    async fn replace(&self, session_id: &str, messages: Vec<StoredMessage>) -> Result<()> {
        self.0
            .lock()
            .unwrap()
            .insert(session_id.to_string(), messages);
        Ok(())
    }
    async fn clear(&self, session_id: &str) -> Result<()> {
        self.0.lock().unwrap().remove(session_id);
        Ok(())
    }
}
