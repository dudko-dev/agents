//! The storage layer's ports, as the contract in `packages/agent-protocol/storage` has them: one
//! logical model (chats and their messages, the agent's session context, runs, a file catalogue,
//! a byte store, skills, lessons, memory facts, settings, the search index and its vectors) and
//! the operations on it, for an embedded database and a server one alike.
//!
//! - [`StorageBackend`] is what a backend implements: the port traits, one per group of
//!   operations. Every method that touches a person's data takes their [`Owner`] first; a device
//!   uses [`Owner::local`]. Each method's doc names the contract's operation.
//! - A name ([`Id`], [`Ns`], [`Owner`], [`BlobHash`]) and a time ([`Millis`]) are checked when
//!   they are made, so a backend never meets one the contract refuses.
//! - What backends share is here, so that each does it the same way: the rules of saving a chat
//!   another window may have saved ([`plan_save`], [`plan_patch`]), keyset cursors ([`Keyset`]),
//!   the text that names who holds a blob ([`ref_id`]), ids for keys of an older store
//!   ([`legacy_id`]), the clock and the change notices. The limits on arguments that no type holds
//!   are in [`checks`]: a backend calls them.
//! - [`PortContextStore`] is the agent's session context (`config.memory`) on these ports.
//! - [`search`] is what reads the search index and its vectors: the words, the pieces and the
//!   ranking.
//! - [`MemoryStorage`] is a backend in memory; [`conformance`] puts any backend through the
//!   contract's shared scenarios. `postgres::PostgresStorage` (cargo feature `storage-postgres`)
//!   is the backend for a server.
//!
//! The rules themselves - what is one transaction, what a tombstone keeps, how lists are ordered -
//! are the contract's README; a backend is right when its scenarios pass.

pub mod checks;
mod clock;
pub mod conformance;
mod context;
mod cursor;
mod error;
mod keys;
mod memory;
mod merge;
mod ports;
#[cfg(feature = "storage-postgres")]
pub mod postgres;
pub mod rows;
pub mod search;
#[cfg(feature = "storage-sqlite")]
pub mod sqlite;
mod types;

pub use clock::Clock;
pub use context::PortContextStore;
pub use cursor::Keyset;
pub use error::{ErrorCode, StorageError, StorageResult};
pub use keys::{legacy_id, ref_id};
pub use memory::MemoryStorage;
pub use merge::{
    ChatView, HeaderWrite, Merged, MessageWrite, PatchPlan, Placed, SavePlan, StoredChat,
    StoredMessage, chat_title, json_eq, merge_chat, place_ords, plan_patch, plan_save,
};
pub use ports::{
    BlobPort, ChatPort, FilePort, MessagePort, Notifier, RecordPort, RunPort, SearchIndexPort,
    SessionPort, SettingsPort, StorageBackend, StorePort, VectorPort,
};
pub use types::*;
