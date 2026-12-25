//! A store several gateway processes share (the swarm's Postgres behind a stateless gateway):
//! what a [`GatewayStore`] keeps, plus what lets more than one process serve the same sessions.
//!
//! - **A session lease.** One process at a time HOLDS a session: it runs its turns and children
//!   and is the only one that writes it. The lease lives in the store (its clock, never a
//!   process's), runs out after [`SharedGatewayStore::lease_ttl_ms`] unless renewed, and is
//!   FENCED: each take raises the session's fence, and every write of the holder is refused once
//!   the fence it took is not the session's any more ([`SharedGatewayStore::holds`] says so) - a
//!   late writer that lost the session writes nothing.
//! - **Reads from anywhere.** A process that does not hold a session serves its state view and
//!   its streams from the store ([`SharedGatewayStore::read_session`],
//!   [`SharedGatewayStore::read_rows`]), woken by [`SharedGatewayStore::changes`].
//! - **Writes go to the holder.** A message, an answer or a stop for a session another live
//!   process holds is a COMMAND in the store ([`SharedGatewayStore::send_command`]): the holder
//!   takes it ([`SharedGatewayStore::take_commands`]), applies it as if it came to it, and puts its
//!   answer back ([`SharedGatewayStore::answer_command`]). A session nobody holds (its holder
//!   crashed, or let it go) is TAKEN by the process that needs it, and a sweep takes the ones
//!   that have work to go on with ([`SharedGatewayStore::unheld_sessions`]).
//! - **Runs under a lease too** ([`SharedGatewayStore::run_lease`], the core's
//!   `config.run_lease`): one process at a time runs a run; a run whose lease is lost is stopped
//!   and writes nothing more.
//!
//! The gateway checks who may call, owns the session and spends a visitor's rate before anything
//! goes to the store: a command is applied by the holder only to a session it holds.

use super::rules::Cursor;
use super::store::{GatewayStore, StoredRow, StoredSession};
use crate::error::Result;
use crate::run_lease::RunLease;
use async_trait::async_trait;
use serde_json::Value;
use std::sync::Arc;
use tokio::sync::watch;

/// How often a holder renews its leases: a third of their life.
pub(crate) fn renew_every_ms(ttl_ms: u64) -> u64 {
    (ttl_ms / 3).max(100)
}

/// What taking a session gave.
#[derive(Debug, Clone)]
pub enum TakenSession {
    /// This process holds it now: the session as the store has it.
    Taken(StoredSession),
    /// Another live process holds it.
    Held,
    /// There is no such session.
    Missing,
}

/// A session as a process that does not hold it reads it.
#[derive(Debug, Clone)]
pub struct SessionRecord {
    /// The visitor who started it (`None`: an operator, or no auth).
    pub owner: Option<String>,
    /// Its state, as the holder last wrote it.
    pub state: Value,
}

/// A write for a session, sent to its holder.
#[derive(Debug, Clone)]
pub struct SessionCommand {
    pub id: String,
    pub session_id: String,
    pub body: Value,
}

/// A store that several gateway processes share (see the module).
#[async_trait]
pub trait SharedGatewayStore: GatewayStore {
    /// This process, as the leases name it.
    fn holder(&self) -> String;
    /// How long a lease holds without a renew (the session's; a run's holds half of it).
    fn lease_ttl_ms(&self) -> u64;
    /// Whether this process holds the session now, as far as it knows (a write the store
    /// refused, or a renew it lost, says it does not).
    fn holds(&self, session_id: &str) -> bool;
    /// A new session, held by this process from the start. `Ok(false)`: the id is taken.
    async fn create_session(
        &self,
        session_id: &str,
        owner: Option<&str>,
        state: &Value,
    ) -> Result<bool>;
    /// Take a session nobody holds (none, or a lease that ran out): its fence goes up.
    async fn take_session(&self, session_id: &str) -> Result<TakenSession>;
    /// Renew every lease this process holds; the ids it lost come back.
    async fn renew_sessions(&self) -> Result<Vec<String>>;
    /// Give a session up (only while still holding it).
    async fn release_session(&self, session_id: &str) -> Result<()>;
    /// A session as the store has it, for a process that does not hold it.
    async fn read_session(&self, session_id: &str) -> Result<Option<SessionRecord>>;
    /// A stream's rows after `after`, oldest first, at most `limit`.
    async fn read_rows(
        &self,
        session_id: &str,
        stream: Option<&str>,
        after: Cursor,
        limit: usize,
    ) -> Result<Vec<StoredRow>>;
    /// Sessions nobody holds that have work to go on with (a turn or a child that was running,
    /// messages waiting), at most `limit`.
    async fn unheld_sessions(&self, limit: usize) -> Result<Vec<String>>;
    /// A write for the session's holder; its id. Refused when too many wait already.
    async fn send_command(&self, session_id: &str, body: &Value, ttl_ms: u64) -> Result<String>;
    /// The commands waiting for these sessions (ones this process holds), oldest first.
    async fn take_commands(
        &self,
        session_ids: &[String],
        limit: usize,
    ) -> Result<Vec<SessionCommand>>;
    /// The answer to a command.
    async fn answer_command(&self, command_id: &str, reply: &Value) -> Result<()>;
    /// A command's answer once there is one (read once: then it is gone).
    async fn command_reply(&self, command_id: &str) -> Result<Option<Value>>;
    /// Bumped whenever something may have changed: an event, a command, an answer (or the
    /// store's notifications were lost and everything should look again).
    fn changes(&self) -> watch::Receiver<u64>;
    /// [`SharedGatewayStore::changes`] for one session: a new event of it, the answer to a
    /// command for it. What its streams, and a write sent to its holder, wait on. The default
    /// wakes for every session's.
    fn session_changes(&self, session_id: &str) -> watch::Receiver<u64> {
        let _ = session_id;
        self.changes()
    }
    /// [`SharedGatewayStore::changes`] for commands alone: what the holder waits on. The
    /// default wakes for everything.
    fn command_changes(&self) -> watch::Receiver<u64> {
        self.changes()
    }
    /// The runs' lease (`config.run_lease` of the gateway's agents).
    fn run_lease(&self) -> Arc<dyn RunLease>;
    /// Housekeeping (commands nobody read, rate buckets that refilled): now and then.
    async fn sweep(&self) -> Result<()> {
        Ok(())
    }
}
