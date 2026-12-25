//! [`PostgresGatewayStore`]: the gateway's store in Postgres, shared by every gateway process
//! that connects to it (the swarm keeps its sessions, runs and rate buckets in Postgres too).
//! Behind the cargo feature `gateway-postgres`.
//!
//! ```text
//! agent_gateway_sessions     a session: its owner, its state, its lease (holder, fence, expiry)
//! agent_gateway_events       every stream's rows, by (session, stream, cursor)
//! agent_gateway_runs         the agent's run snapshots
//! agent_gateway_journal      the call journal, a row per entry
//! agent_gateway_run_leases   the runs' leases (`config.run_lease`)
//! agent_gateway_memory       the conversations
//! agent_gateway_commands     writes sent to a session's holder, and their answers
//! agent_gateway_buckets      the visitors' rate buckets
//! ```
//!
//! The tables are made when the store connects (`CREATE TABLE IF NOT EXISTS`, under an advisory
//! lock). Every lease is judged by the database's clock, never a process's. Every write of a
//! session is fenced in the same statement (the session's holder and fence must still be this
//! process's), and a refused one says the session is lost. Errors name the operation and the
//! database's SQLSTATE only: never the connection string, a password, a parameter or a row.
//! `NOTIFY agent_gateway` wakes the other processes' streams and command loops.

use super::rules::{Cursor, is_id};
use super::session::state_is_busy;
use super::shared::{SessionCommand, SessionRecord, SharedGatewayStore, TakenSession};
use super::store::{GatewayStore, StoredRow, StoredSession};
use super::visitor::{RateDecision, RateLimiter, RateRule};
use crate::agent::{JournalEntry, RunJournal, RunPersistence, RunSnapshot, assert_safe_run_id};
use crate::error::{Error, Result};
use crate::memory::store::{ContextStore, StoredMessage};
use crate::run_lease::{RunLease, RunLeaseOptions};
use async_trait::async_trait;
use futures::StreamExt;
use serde_json::Value;
use std::collections::HashMap;
use std::str::FromStr;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::watch;
use tokio_postgres::{AsyncMessage, Client, Config};
use tokio_postgres_rustls::MakeRustlsConnect;
use tokio_util::sync::CancellationToken;

/// The notification channel.
const CHANNEL: &str = "agent_gateway";
/// A command's body (and its answer) at most: a request body is 64 KiB at most by default.
pub const COMMAND_MAX_BYTES: usize = 256 * 1024;
/// Commands waiting for one session at most; more are refused.
pub const COMMANDS_PER_SESSION: i64 = 64;
/// A key of the conversations' or the rate buckets' at most.
const KEY_MAX_CHARS: usize = 200;
/// The default session lease.
pub const DEFAULT_LEASE_TTL_MS: u64 = 30_000;

const SCHEMA: &str = r#"
SELECT pg_advisory_xact_lock(7243120931);
CREATE TABLE IF NOT EXISTS agent_gateway_sessions (
  session_id text PRIMARY KEY,
  owner      text,
  state      text NOT NULL,
  ended      boolean NOT NULL DEFAULT false,
  busy       boolean NOT NULL DEFAULT false,
  holder     text,
  fence      bigint NOT NULL DEFAULT 0,
  expires_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS agent_gateway_sessions_unheld
  ON agent_gateway_sessions (updated_at) WHERE NOT ended AND busy;
CREATE TABLE IF NOT EXISTS agent_gateway_events (
  session_id text NOT NULL,
  stream     text NOT NULL,
  turn       bigint NOT NULL,
  attempt    bigint NOT NULL,
  seq        bigint NOT NULL,
  event      text NOT NULL,
  PRIMARY KEY (session_id, stream, turn, attempt, seq)
);
CREATE TABLE IF NOT EXISTS agent_gateway_runs (
  run_id     text PRIMARY KEY,
  snapshot   text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS agent_gateway_journal (
  run_id text NOT NULL,
  n      bigserial,
  entry  text NOT NULL,
  PRIMARY KEY (run_id, n)
);
CREATE TABLE IF NOT EXISTS agent_gateway_run_leases (
  run_id     text PRIMARY KEY,
  owner      text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS agent_gateway_memory (
  session_id text PRIMARY KEY,
  messages   jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS agent_gateway_commands (
  id         bigserial PRIMARY KEY,
  session_id text NOT NULL,
  body       text NOT NULL,
  reply      text,
  taken      boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS agent_gateway_commands_waiting
  ON agent_gateway_commands (session_id, id) WHERE NOT taken;
CREATE TABLE IF NOT EXISTS agent_gateway_buckets (
  key        text PRIMARY KEY,
  tokens     double precision NOT NULL,
  updated_at timestamptz NOT NULL,
  full_at    timestamptz NOT NULL,
  taken      boolean NOT NULL
);
"#;

/// An error of the store: the operation and what kind of failure, never what was sent (a
/// connection string, a password, a row) or the server's message (it may quote a value).
fn pg_error(op: &str, err: &tokio_postgres::Error) -> Error {
    let what = match err.as_db_error() {
        Some(db) => format!("database error {}", db.code().code()),
        None if err.is_closed() => "the connection is closed".to_string(),
        None => "the database cannot be reached".to_string(),
    };
    Error::msg(format!("gateway store (postgres): {op}: {what}"))
}

fn store_error(op: &str, what: &str) -> Error {
    Error::msg(format!("gateway store (postgres): {op}: {what}"))
}

fn checked_session(id: &str) -> Result<&str> {
    if is_id(id) {
        Ok(id)
    } else {
        Err(Error::Config("not a session id".into()))
    }
}

/// A child stream's key, as the file store takes it: an item, or `<item>/<node>/<visit>`.
fn stream_key(stream: Option<&str>) -> Result<String> {
    let Some(key) = stream else {
        return Ok(String::new());
    };
    let parts: Vec<&str> = key.split('/').collect();
    let ok = match parts.as_slice() {
        [item] => is_id(item),
        [item, node, visit] => {
            is_id(item)
                && is_id(node)
                && (1..=3).contains(&visit.len())
                && !visit.starts_with('0')
                && visit.bytes().all(|b| b.is_ascii_digit())
        }
        _ => false,
    };
    if ok {
        Ok(key.to_string())
    } else {
        Err(Error::Config("not a stream of a session".into()))
    }
}

fn bounded_key(key: &str) -> Result<&str> {
    if key.is_empty() || key.chars().count() > KEY_MAX_CHARS {
        return Err(Error::Config("a key must be 1-200 characters".into()));
    }
    Ok(key)
}

fn secs(ms: u64) -> f64 {
    ms as f64 / 1000.0
}

/// One connection, made again when it is lost.
struct Pg {
    config: Config,
    tls: MakeRustlsConnect,
    client: tokio::sync::Mutex<Option<Arc<Client>>>,
    closing: CancellationToken,
}

impl Pg {
    async fn connect(&self) -> Result<(Client, tokio_postgres::Connection<_Socket, _Tls>)> {
        self.config
            .connect(self.tls.clone())
            .await
            .map_err(|e| pg_error("connect", &e))
    }

    async fn client(&self) -> Result<Arc<Client>> {
        let mut slot = self.client.lock().await;
        if let Some(client) = slot.as_ref()
            && !client.is_closed()
        {
            return Ok(client.clone());
        }
        let (client, connection) = self.connect().await?;
        let closing = self.closing.clone();
        tokio::spawn(async move {
            tokio::select! {
                _ = connection => {}
                _ = closing.cancelled() => {}
            }
        });
        let client = Arc::new(client);
        *slot = Some(client.clone());
        Ok(client)
    }

    async fn execute(
        &self,
        op: &str,
        sql: &str,
        params: &[&(dyn tokio_postgres::types::ToSql + Sync)],
    ) -> Result<u64> {
        let client = self.client().await?;
        client
            .execute(sql, params)
            .await
            .map_err(|e| pg_error(op, &e))
    }

    async fn query(
        &self,
        op: &str,
        sql: &str,
        params: &[&(dyn tokio_postgres::types::ToSql + Sync)],
    ) -> Result<Vec<tokio_postgres::Row>> {
        let client = self.client().await?;
        client
            .query(sql, params)
            .await
            .map_err(|e| pg_error(op, &e))
    }
}

type _Socket = tokio_postgres::Socket;
type _Tls = <MakeRustlsConnect as tokio_postgres::tls::MakeTlsConnect<_Socket>>::Stream;

/// TLS through rustls with the system's roots: used when the server offers it (`sslmode`
/// `prefer`, the default) and required with `sslmode=require` in the connection string.
fn tls() -> Result<MakeRustlsConnect> {
    let mut roots = rustls::RootCertStore::empty();
    for cert in rustls_native_certs::load_native_certs().certs {
        let _ = roots.add(cert);
    }
    // ring, as reqwest's TLS in this crate: aws-lc-rs (post-quantum key exchange) would add a
    // C and CMake build.
    #[allow(deprecated)]
    let provider = rustls::crypto::ring::default_provider();
    let config = rustls::ClientConfig::builder_with_provider(Arc::new(provider))
        .with_safe_default_protocol_versions()
        .map_err(|_| store_error("tls", "no protocol version"))?
        .with_root_certificates(roots)
        .with_no_client_auth();
    Ok(MakeRustlsConnect::new(config))
}

struct Inner {
    pg: Pg,
    holder: String,
    ttl_ms: u64,
    /// The fence this process took for each session it holds.
    fences: Mutex<HashMap<String, i64>>,
    /// Any notification.
    changes: watch::Sender<u64>,
    /// A command for a session this process holds.
    commands: watch::Sender<u64>,
    /// Per session, while something waits on it.
    sessions: Mutex<HashMap<String, watch::Sender<u64>>>,
}

impl Inner {
    /// A notification's payload: `e:<session>` (an event, or it ended), `c:<session>` (a
    /// command), `r:<session>` (a command's answer). One that names no session - a gateway of
    /// the version before sends `e`, `c`, `r` alone - wakes everything.
    fn wake(&self, payload: &str) {
        match payload.split_once(':') {
            Some(("c", id)) => {
                if self.fences.lock().unwrap().contains_key(id) {
                    self.commands.send_modify(|n| *n += 1);
                }
                self.changes.send_modify(|n| *n += 1);
            }
            Some(("e" | "r", id)) => {
                if let Some(tx) = self.sessions.lock().unwrap().get(id) {
                    tx.send_modify(|n| *n += 1);
                }
                self.changes.send_modify(|n| *n += 1);
            }
            _ => self.wake_all(),
        }
    }

    fn wake_all(&self) {
        self.changes.send_modify(|n| *n += 1);
        self.commands.send_modify(|n| *n += 1);
        for tx in self.sessions.lock().unwrap().values() {
            tx.send_modify(|n| *n += 1);
        }
    }

    fn fence(&self, session_id: &str) -> Result<i64> {
        self.fences
            .lock()
            .unwrap()
            .get(session_id)
            .copied()
            .ok_or_else(|| store_error("write", "this process does not hold the session"))
    }

    fn lost(&self, session_id: &str) -> Error {
        self.fences.lock().unwrap().remove(session_id);
        store_error("write", "the session's lease is lost")
    }
}

/// The gateway's store in Postgres, shared by every process that connects to it (see the
/// module). Each value is one process to the leases: make one per process.
pub struct PostgresGatewayStore {
    inner: Arc<Inner>,
}

impl std::fmt::Debug for PostgresGatewayStore {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // Never the connection string.
        f.debug_struct("PostgresGatewayStore")
            .field("holder", &self.inner.holder)
            .field("lease_ttl_ms", &self.inner.ttl_ms)
            .finish()
    }
}

impl Drop for PostgresGatewayStore {
    fn drop(&mut self) {
        self.inner.pg.closing.cancel();
    }
}

impl PostgresGatewayStore {
    /// The lease of `id` given up, if it is still this process's under `fence`.
    async fn release(&self, id: &str, fence: i64) -> Result<()> {
        self.inner
            .pg
            .execute(
                "release a session",
                "UPDATE agent_gateway_sessions SET holder = NULL, expires_at = NULL \
                 WHERE session_id = $1 AND holder = $2 AND fence = $3",
                &[&id, &self.inner.holder, &fence],
            )
            .await?;
        Ok(())
    }

    /// A session just taken, as the store has it.
    async fn read_taken(&self, id: &str, state: &str) -> Result<StoredSession> {
        let state: Value = serde_json::from_str(state)
            .map_err(|_| store_error("take a session", "its state is not JSON"))?;
        let rows = self
            .inner
            .pg
            .query(
                "read a session's streams",
                "SELECT stream, turn, attempt, seq, event FROM agent_gateway_events \
                 WHERE session_id = $1 ORDER BY stream, turn, attempt, seq",
                &[&id],
            )
            .await?;
        Ok(StoredSession {
            id: id.to_string(),
            state,
            rows: rows.iter().filter_map(stored_row).collect(),
        })
    }

    /// Connect (a `postgres://` URL or a `key=value` string), make the tables when they are
    /// not there, and listen for the other processes' notifications. Leases of
    /// [`DEFAULT_LEASE_TTL_MS`].
    pub async fn connect(url: &str) -> Result<Self> {
        Self::connect_with(url, DEFAULT_LEASE_TTL_MS).await
    }

    /// [`PostgresGatewayStore::connect`] with leases of `lease_ttl_ms` (1 000 to 600 000).
    pub async fn connect_with(url: &str, lease_ttl_ms: u64) -> Result<Self> {
        if !(1_000..=600_000).contains(&lease_ttl_ms) {
            return Err(Error::Config(
                "the gateway store's lease must be 1000 to 600000 ms".into(),
            ));
        }
        let config = Config::from_str(url)
            .map_err(|_| Error::Config("not a valid Postgres connection string".into()))?;
        let pg = Pg {
            config,
            tls: tls()?,
            client: tokio::sync::Mutex::new(None),
            closing: CancellationToken::new(),
        };
        let client = pg.client().await?;
        client
            .batch_execute(&format!("BEGIN;{SCHEMA}COMMIT;"))
            .await
            .map_err(|e| pg_error("make the tables", &e))?;
        let inner = Arc::new(Inner {
            pg,
            holder: format!("gw-{}", crate::util::random_uuid()),
            ttl_ms: lease_ttl_ms,
            fences: Mutex::default(),
            changes: watch::channel(0).0,
            commands: watch::channel(0).0,
            sessions: Mutex::default(),
        });
        listen(Arc::downgrade(&inner), inner.pg.closing.clone());
        Ok(PostgresGatewayStore { inner })
    }

    /// The visitors' rate buckets in the same database: every process draws from the same
    /// buckets ([`super::GatewayBuilder::rate_limiter`]).
    pub fn rate_limiter(&self) -> Arc<dyn RateLimiter> {
        Arc::new(PostgresRateLimiter(self.inner.clone()))
    }
}

/// `LISTEN agent_gateway` on a connection of its own; a notification wakes what its payload
/// names ([`Inner::wake`]). A lost connection is made again (1 s, doubled to 30 s), and
/// everything is woken after it: what was notified while it was down was missed.
fn listen(inner: std::sync::Weak<Inner>, closing: CancellationToken) {
    tokio::spawn(async move {
        let mut backoff = 1_000u64;
        loop {
            let connected = match inner.upgrade() {
                Some(i) => i.pg.connect().await,
                None => return,
            };
            if let Ok((client, mut connection)) = connected {
                let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
                let drive = tokio::spawn(async move {
                    let mut messages =
                        futures::stream::poll_fn(move |cx| connection.poll_message(cx));
                    while let Some(Ok(message)) = messages.next().await {
                        if let AsyncMessage::Notification(n) = message
                            && tx.send(n.payload().to_string()).is_err()
                        {
                            return;
                        }
                    }
                });
                if client
                    .batch_execute(&format!("LISTEN {CHANNEL}"))
                    .await
                    .is_ok()
                {
                    backoff = 1_000;
                    if let Some(i) = inner.upgrade() {
                        i.wake_all();
                    }
                    loop {
                        tokio::select! {
                            got = rx.recv() => match (got, inner.upgrade()) {
                                (Some(payload), Some(i)) => i.wake(&payload),
                                _ => break,
                            },
                            _ = closing.cancelled() => {
                                drive.abort();
                                return;
                            }
                        }
                    }
                }
                drive.abort();
            }
            if let Some(i) = inner.upgrade() {
                i.wake_all();
            }
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_millis(backoff)) => {}
                _ = closing.cancelled() => return,
            }
            backoff = (backoff * 2).min(30_000);
        }
    });
}

#[async_trait]
impl GatewayStore for PostgresGatewayStore {
    /// A shared store is not read whole: a process takes the sessions it needs.
    async fn load_sessions(&self) -> Result<Vec<StoredSession>> {
        Ok(vec![])
    }

    async fn save_session(&self, session_id: &str, state: &Value) -> Result<()> {
        let id = checked_session(session_id)?;
        let fence = self.inner.fence(id)?;
        let ended = state.get("ended") == Some(&Value::Bool(true));
        let busy = state_is_busy(state);
        let n = self
            .inner
            .pg
            .execute(
                "save a session",
                "UPDATE agent_gateway_sessions SET state = $4, ended = $5, busy = $6, updated_at = now() \
                 WHERE session_id = $1 AND holder = $2 AND fence = $3",
                &[&id, &self.inner.holder, &fence, &state.to_string(), &ended, &busy],
            )
            .await?;
        if n != 1 {
            return Err(self.inner.lost(id));
        }
        if ended {
            // The streams other processes serve end now; a missed one finds out by asking.
            let _ = self
                .inner
                .pg
                .query(
                    "announce an end",
                    "SELECT pg_notify('agent_gateway', 'e:' || $1::text)",
                    &[&id],
                )
                .await;
        }
        Ok(())
    }

    async fn append_event(&self, session_id: &str, row: &StoredRow) -> Result<()> {
        let id = checked_session(session_id)?;
        let stream = stream_key(row.stream.as_deref())?;
        let fence = self.inner.fence(id)?;
        let (turn, attempt, seq) = (
            i64::from(row.cursor.0),
            i64::from(row.cursor.1),
            i64::from(row.cursor.2),
        );
        let rows = self
            .inner
            .pg
            .query(
                "append an event",
                "WITH ok AS (SELECT session_id FROM agent_gateway_sessions \
                   WHERE session_id = $1 AND holder = $2 AND fence = $3), \
                 ins AS (INSERT INTO agent_gateway_events (session_id, stream, turn, attempt, seq, event) \
                   SELECT session_id, $4, $5, $6, $7, $8 FROM ok ON CONFLICT DO NOTHING) \
                 SELECT pg_notify('agent_gateway', 'e:' || session_id) FROM ok",
                &[&id, &self.inner.holder, &fence, &stream, &turn, &attempt, &seq, &row.event],
            )
            .await?;
        if rows.len() == 1 {
            Ok(())
        } else {
            Err(self.inner.lost(id))
        }
    }

    async fn rewrite_stream(
        &self,
        session_id: &str,
        stream: Option<&str>,
        rows: &[StoredRow],
    ) -> Result<()> {
        let id = checked_session(session_id)?;
        let key = stream_key(stream)?;
        let fence = self.inner.fence(id)?;
        // The log keeps the newest rows: the store's copy keeps the rows from the oldest kept on.
        let (turn, attempt, seq) = match rows.iter().map(|r| r.cursor).min() {
            Some(c) => (i64::from(c.0), i64::from(c.1), i64::from(c.2)),
            None => (i64::MAX, i64::MAX, i64::MAX),
        };
        let held = self
            .inner
            .pg
            .query(
                "compact a stream",
                "WITH ok AS (SELECT session_id FROM agent_gateway_sessions \
                   WHERE session_id = $1 AND holder = $2 AND fence = $3), \
                 del AS (DELETE FROM agent_gateway_events WHERE session_id IN (SELECT session_id FROM ok) \
                   AND stream = $4 AND (turn, attempt, seq) < ($5, $6, $7)) \
                 SELECT 1 FROM ok",
                &[&id, &self.inner.holder, &fence, &key, &turn, &attempt, &seq],
            )
            .await?;
        if held.len() == 1 {
            Ok(())
        } else {
            Err(self.inner.lost(id))
        }
    }

    async fn remove_session(&self, session_id: &str) -> Result<()> {
        let id = checked_session(session_id)?;
        let fence = self.inner.fence(id)?;
        let held = self
            .inner
            .pg
            .query(
                "remove a session",
                "WITH ok AS (DELETE FROM agent_gateway_sessions \
                   WHERE session_id = $1 AND holder = $2 AND fence = $3 RETURNING session_id), \
                 e AS (DELETE FROM agent_gateway_events WHERE session_id IN (SELECT session_id FROM ok) \
                   RETURNING stream), \
                 children AS (SELECT DISTINCT $1 || '-' || split_part(stream, '/', 1) AS id \
                   FROM e WHERE stream <> ''), \
                 m AS (DELETE FROM agent_gateway_memory WHERE session_id IN (SELECT session_id FROM ok) \
                   OR (session_id IN (SELECT id FROM children) AND NOT EXISTS (SELECT 1 \
                     FROM agent_gateway_sessions o WHERE o.session_id = agent_gateway_memory.session_id))), \
                 c AS (DELETE FROM agent_gateway_commands WHERE session_id IN (SELECT session_id FROM ok)) \
                 SELECT 1 FROM ok",
                &[&id, &self.inner.holder, &fence],
            )
            .await?;
        self.inner.fences.lock().unwrap().remove(id);
        if held.len() == 1 {
            Ok(())
        } else {
            Err(store_error("write", "the session's lease is lost"))
        }
    }

    fn runs(&self) -> Arc<dyn RunPersistence> {
        Arc::new(PgRuns(self.inner.clone()))
    }

    fn memory(&self) -> Arc<dyn ContextStore> {
        Arc::new(PgMemory(self.inner.clone()))
    }
}

#[async_trait]
impl SharedGatewayStore for PostgresGatewayStore {
    fn holder(&self) -> String {
        self.inner.holder.clone()
    }

    fn lease_ttl_ms(&self) -> u64 {
        self.inner.ttl_ms
    }

    fn holds(&self, session_id: &str) -> bool {
        self.inner.fences.lock().unwrap().contains_key(session_id)
    }

    async fn create_session(
        &self,
        session_id: &str,
        owner: Option<&str>,
        state: &Value,
    ) -> Result<bool> {
        let id = checked_session(session_id)?;
        let rows = self
            .inner
            .pg
            .query(
                "create a session",
                "INSERT INTO agent_gateway_sessions (session_id, owner, state, holder, fence, expires_at) \
                 VALUES ($1, $2, $3, $4, 1, now() + make_interval(secs => $5)) \
                 ON CONFLICT DO NOTHING RETURNING fence",
                &[
                    &id,
                    &owner,
                    &state.to_string(),
                    &self.inner.holder,
                    &secs(self.inner.ttl_ms),
                ],
            )
            .await?;
        let Some(row) = rows.first() else {
            return Ok(false);
        };
        self.inner
            .fences
            .lock()
            .unwrap()
            .insert(id.to_string(), row.get::<_, i64>(0));
        Ok(true)
    }

    async fn take_session(&self, session_id: &str) -> Result<TakenSession> {
        let id = checked_session(session_id)?;
        let rows = self
            .inner
            .pg
            .query(
                "take a session",
                "UPDATE agent_gateway_sessions SET holder = $2, fence = fence + 1, \
                   expires_at = now() + make_interval(secs => $3) \
                 WHERE session_id = $1 AND (holder IS NULL OR expires_at IS NULL OR expires_at < now()) \
                 RETURNING fence, state",
                &[&id, &self.inner.holder, &secs(self.inner.ttl_ms)],
            )
            .await?;
        let Some(row) = rows.first() else {
            let there = self
                .inner
                .pg
                .query(
                    "take a session",
                    "SELECT 1 FROM agent_gateway_sessions WHERE session_id = $1",
                    &[&id],
                )
                .await?;
            return Ok(if there.is_empty() {
                TakenSession::Missing
            } else {
                TakenSession::Held
            });
        };
        let fence: i64 = row.get(0);
        let state: String = row.get(1);
        // Read whole BEFORE the fence is kept: a fence on record is renewed for ever, so a
        // session must not be on record that the gateway did not get.
        match self.read_taken(id, &state).await {
            Ok(stored) => {
                self.inner
                    .fences
                    .lock()
                    .unwrap()
                    .insert(id.to_string(), fence);
                Ok(TakenSession::Taken(stored))
            }
            Err(e) => {
                // Given up at once; a release that fails too leaves it to run out.
                let _ = self.release(id, fence).await;
                Err(e)
            }
        }
    }

    async fn renew_sessions(&self) -> Result<Vec<String>> {
        let held: Vec<(String, i64)> = self
            .inner
            .fences
            .lock()
            .unwrap()
            .iter()
            .map(|(k, v)| (k.clone(), *v))
            .collect();
        if held.is_empty() {
            return Ok(vec![]);
        }
        let ids: Vec<String> = held.iter().map(|h| h.0.clone()).collect();
        let fences: Vec<i64> = held.iter().map(|h| h.1).collect();
        let rows = self
            .inner
            .pg
            .query(
                "renew the leases",
                "UPDATE agent_gateway_sessions s SET expires_at = now() + make_interval(secs => $4) \
                 FROM unnest($2::text[], $3::bigint[]) AS h(id, fence) \
                 WHERE s.session_id = h.id AND s.holder = $1 AND s.fence = h.fence \
                 RETURNING s.session_id",
                &[&self.inner.holder, &ids, &fences, &secs(self.inner.ttl_ms)],
            )
            .await?;
        let renewed: std::collections::HashSet<String> =
            rows.iter().map(|r| r.get::<_, String>(0)).collect();
        let mut fences = self.inner.fences.lock().unwrap();
        let lost: Vec<String> = ids.into_iter().filter(|id| !renewed.contains(id)).collect();
        for id in &lost {
            // Only the fence that was asked about: a session taken again since is kept.
            if fences.get(id) == held.iter().find(|h| &h.0 == id).map(|h| &h.1) {
                fences.remove(id);
            }
        }
        Ok(lost)
    }

    async fn release_session(&self, session_id: &str) -> Result<()> {
        let id = checked_session(session_id)?;
        let Some(fence) = self.inner.fences.lock().unwrap().remove(id) else {
            return Ok(());
        };
        self.release(id, fence).await
    }

    async fn read_session(&self, session_id: &str) -> Result<Option<SessionRecord>> {
        let id = checked_session(session_id)?;
        let rows = self
            .inner
            .pg
            .query(
                "read a session",
                "SELECT owner, state FROM agent_gateway_sessions WHERE session_id = $1",
                &[&id],
            )
            .await?;
        let Some(row) = rows.first() else {
            return Ok(None);
        };
        let state: String = row.get(1);
        Ok(Some(SessionRecord {
            owner: row.get(0),
            state: serde_json::from_str(&state)
                .map_err(|_| store_error("read a session", "its state is not JSON"))?,
        }))
    }

    async fn read_rows(
        &self,
        session_id: &str,
        stream: Option<&str>,
        after: Cursor,
        limit: usize,
    ) -> Result<Vec<StoredRow>> {
        let id = checked_session(session_id)?;
        let key = stream_key(stream)?;
        let limit = limit.clamp(1, 1000) as i64;
        let rows = self
            .inner
            .pg
            .query(
                "read a stream",
                "SELECT stream, turn, attempt, seq, event FROM agent_gateway_events \
                 WHERE session_id = $1 AND stream = $2 AND (turn, attempt, seq) > ($3, $4, $5) \
                 ORDER BY turn, attempt, seq LIMIT $6",
                &[
                    &id,
                    &key,
                    &i64::from(after.0),
                    &i64::from(after.1),
                    &i64::from(after.2),
                    &limit,
                ],
            )
            .await?;
        Ok(rows.iter().filter_map(stored_row).collect())
    }

    async fn unheld_sessions(&self, limit: usize) -> Result<Vec<String>> {
        let rows = self
            .inner
            .pg
            .query(
                "find sessions nobody holds",
                "SELECT session_id FROM agent_gateway_sessions WHERE NOT ended AND busy \
                 AND (holder IS NULL OR expires_at IS NULL OR expires_at < now()) \
                 ORDER BY updated_at LIMIT $1",
                &[&(limit.clamp(1, 1000) as i64)],
            )
            .await?;
        Ok(rows.iter().map(|r| r.get(0)).collect())
    }

    async fn send_command(&self, session_id: &str, body: &Value, ttl_ms: u64) -> Result<String> {
        let id = checked_session(session_id)?;
        let body = body.to_string();
        if body.len() > COMMAND_MAX_BYTES {
            return Err(store_error("send a command", "too large"));
        }
        let rows = self
            .inner
            .pg
            .query(
                "send a command",
                "WITH ins AS (INSERT INTO agent_gateway_commands (session_id, body, expires_at) \
                   SELECT $1, $2, now() + make_interval(secs => $3) \
                   WHERE (SELECT count(*) FROM agent_gateway_commands \
                          WHERE session_id = $1 AND NOT taken AND expires_at > now()) < $4 \
                   RETURNING id, session_id) \
                 SELECT id, pg_notify('agent_gateway', 'c:' || session_id) FROM ins",
                &[&id, &body, &secs(ttl_ms), &COMMANDS_PER_SESSION],
            )
            .await?;
        rows.first()
            .map(|r| r.get::<_, i64>(0).to_string())
            .ok_or_else(|| store_error("send a command", "too many wait for the session"))
    }

    async fn take_commands(
        &self,
        session_ids: &[String],
        limit: usize,
    ) -> Result<Vec<SessionCommand>> {
        if session_ids.is_empty() {
            return Ok(vec![]);
        }
        let rows = self
            .inner
            .pg
            .query(
                "take commands",
                "UPDATE agent_gateway_commands SET taken = true WHERE id IN ( \
                   SELECT c.id FROM agent_gateway_commands c JOIN agent_gateway_sessions s \
                     ON s.session_id = c.session_id AND s.holder = $2 \
                   WHERE NOT c.taken AND c.expires_at > now() AND c.session_id = ANY($1) \
                   ORDER BY c.id LIMIT $3 FOR UPDATE OF c SKIP LOCKED) \
                 RETURNING id, session_id, body",
                &[
                    &session_ids,
                    &self.inner.holder,
                    &(limit.clamp(1, 1000) as i64),
                ],
            )
            .await?;
        let mut out: Vec<(i64, SessionCommand)> = rows
            .iter()
            .filter_map(|r| {
                let id: i64 = r.get(0);
                let body: String = r.get(2);
                Some((
                    id,
                    SessionCommand {
                        id: id.to_string(),
                        session_id: r.get(1),
                        body: serde_json::from_str(&body).ok()?,
                    },
                ))
            })
            .collect();
        out.sort_by_key(|(id, _)| *id);
        Ok(out.into_iter().map(|(_, c)| c).collect())
    }

    async fn answer_command(&self, command_id: &str, reply: &Value) -> Result<()> {
        let id: i64 = command_id
            .parse()
            .map_err(|_| Error::Config("not a command id".into()))?;
        let reply = reply.to_string();
        if reply.len() > COMMAND_MAX_BYTES {
            return Err(store_error("answer a command", "too large"));
        }
        self.inner
            .pg
            .query(
                "answer a command",
                "WITH u AS (UPDATE agent_gateway_commands SET reply = $2 WHERE id = $1 \
                   RETURNING session_id) \
                 SELECT pg_notify('agent_gateway', 'r:' || session_id) FROM u",
                &[&id, &reply],
            )
            .await?;
        Ok(())
    }

    async fn command_reply(&self, command_id: &str) -> Result<Option<Value>> {
        let id: i64 = command_id
            .parse()
            .map_err(|_| Error::Config("not a command id".into()))?;
        let rows = self
            .inner
            .pg
            .query(
                "read a command's answer",
                "DELETE FROM agent_gateway_commands WHERE id = $1 AND reply IS NOT NULL RETURNING reply",
                &[&id],
            )
            .await?;
        Ok(rows
            .first()
            .and_then(|r| serde_json::from_str(&r.get::<_, String>(0)).ok()))
    }

    fn changes(&self) -> watch::Receiver<u64> {
        self.inner.changes.subscribe()
    }

    fn session_changes(&self, session_id: &str) -> watch::Receiver<u64> {
        let mut sessions = self.inner.sessions.lock().unwrap();
        sessions.retain(|_, tx| tx.receiver_count() > 0);
        sessions
            .entry(session_id.to_string())
            .or_insert_with(|| watch::channel(0).0)
            .subscribe()
    }

    fn command_changes(&self) -> watch::Receiver<u64> {
        self.inner.commands.subscribe()
    }

    fn run_lease(&self) -> Arc<dyn RunLease> {
        Arc::new(PgRunLease(self.inner.clone()))
    }

    async fn sweep(&self) -> Result<()> {
        self.inner
            .pg
            .execute(
                "sweep",
                "DELETE FROM agent_gateway_commands WHERE expires_at < now() - interval '1 minute'",
                &[],
            )
            .await?;
        self.inner
            .pg
            .execute(
                "sweep",
                "DELETE FROM agent_gateway_buckets WHERE full_at < now()",
                &[],
            )
            .await?;
        self.inner
            .pg
            .execute(
                "sweep",
                "DELETE FROM agent_gateway_run_leases WHERE expires_at < now() - interval '1 hour'",
                &[],
            )
            .await?;
        Ok(())
    }
}

fn stored_row(r: &tokio_postgres::Row) -> Option<StoredRow> {
    let stream: String = r.get(0);
    let cursor = (
        u32::try_from(r.get::<_, i64>(1)).ok()?,
        u32::try_from(r.get::<_, i64>(2)).ok()?,
        u32::try_from(r.get::<_, i64>(3)).ok()?,
    );
    Some(StoredRow {
        stream: (!stream.is_empty()).then_some(stream),
        cursor,
        event: r.get(4),
    })
}

/// The runs' snapshots and journal.
struct PgRuns(Arc<Inner>);

impl PgRuns {
    async fn keep(&self, snapshot: &RunSnapshot) -> Result<()> {
        assert_safe_run_id(&snapshot.run_id, "runId")?;
        self.0
            .pg
            .execute(
                "save a run",
                "INSERT INTO agent_gateway_runs (run_id, snapshot) VALUES ($1, $2) \
                 ON CONFLICT (run_id) DO UPDATE SET snapshot = $2, updated_at = now()",
                &[&snapshot.run_id, &snapshot.to_json().to_string()],
            )
            .await?;
        Ok(())
    }
}

#[async_trait]
impl RunPersistence for PgRuns {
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
        assert_safe_run_id(run_id, "runId")?;
        let rows = self
            .0
            .pg
            .query(
                "read a run",
                "SELECT snapshot FROM agent_gateway_runs WHERE run_id = $1",
                &[&run_id],
            )
            .await?;
        let Some(row) = rows.first() else {
            return Ok(None);
        };
        let raw: Value = serde_json::from_str(&row.get::<_, String>(0))
            .map_err(|_| store_error("read a run", "its snapshot is not JSON"))?;
        RunSnapshot::from_json(&raw).map(Some)
    }
    fn journal(&self) -> Option<Arc<dyn RunJournal>> {
        Some(Arc::new(PgJournal(self.0.clone())))
    }
}

struct PgJournal(Arc<Inner>);

#[async_trait]
impl RunJournal for PgJournal {
    async fn append(&self, run_id: &str, entry: &JournalEntry) -> Result<()> {
        assert_safe_run_id(run_id, "runId")?;
        self.0
            .pg
            .execute(
                "append to a journal",
                "INSERT INTO agent_gateway_journal (run_id, entry) VALUES ($1, $2)",
                &[&run_id, &entry.to_json().to_string()],
            )
            .await?;
        Ok(())
    }
    async fn load(&self, run_id: &str) -> Result<Vec<Value>> {
        assert_safe_run_id(run_id, "runId")?;
        let rows = self
            .0
            .pg
            .query(
                "read a journal",
                "SELECT entry FROM agent_gateway_journal WHERE run_id = $1 ORDER BY n",
                &[&run_id],
            )
            .await?;
        rows.iter()
            .map(|r| {
                serde_json::from_str(&r.get::<_, String>(0))
                    .map_err(|_| store_error("read a journal", "an entry is not JSON"))
            })
            .collect()
    }
}

/// The runs' leases: one owner at a time, judged by the database's clock.
struct PgRunLease(Arc<Inner>);

#[async_trait]
impl RunLease for PgRunLease {
    async fn acquire(&self, run_id: &str, options: &RunLeaseOptions) -> Result<bool> {
        assert_safe_run_id(run_id, "runId")?;
        let rows = self
            .0
            .pg
            .query(
                "take a run's lease",
                "INSERT INTO agent_gateway_run_leases AS l (run_id, owner, expires_at) \
                 VALUES ($1, $2, now() + make_interval(secs => $3)) \
                 ON CONFLICT (run_id) DO UPDATE SET owner = $2, expires_at = now() + make_interval(secs => $3) \
                 WHERE l.expires_at < now() OR l.owner = $2 RETURNING 1",
                &[&run_id, &options.owner, &secs(options.ttl_ms)],
            )
            .await?;
        Ok(rows.len() == 1)
    }
    async fn renew(&self, run_id: &str, options: &RunLeaseOptions) -> Result<bool> {
        assert_safe_run_id(run_id, "runId")?;
        let n = self
            .0
            .pg
            .execute(
                "renew a run's lease",
                "UPDATE agent_gateway_run_leases SET expires_at = now() + make_interval(secs => $3) \
                 WHERE run_id = $1 AND owner = $2",
                &[&run_id, &options.owner, &secs(options.ttl_ms)],
            )
            .await?;
        Ok(n == 1)
    }
    async fn release(&self, run_id: &str, owner: &str) -> Result<()> {
        assert_safe_run_id(run_id, "runId")?;
        self.0
            .pg
            .execute(
                "release a run's lease",
                "DELETE FROM agent_gateway_run_leases WHERE run_id = $1 AND owner = $2",
                &[&run_id, &owner],
            )
            .await?;
        Ok(())
    }
    /// Half the session's: a holder that crashed loses its runs before its sessions run out.
    fn ttl_ms(&self) -> Option<u64> {
        Some((self.0.ttl_ms / 2).max(1_000))
    }
    fn owner(&self) -> Option<String> {
        Some(self.0.holder.clone())
    }
}

/// The conversations, a JSON array per session.
struct PgMemory(Arc<Inner>);

#[async_trait]
impl ContextStore for PgMemory {
    async fn load(&self, session_id: &str) -> Result<Vec<StoredMessage>> {
        let id = bounded_key(session_id)?;
        let rows = self
            .0
            .pg
            .query(
                "read a conversation",
                "SELECT messages::text FROM agent_gateway_memory WHERE session_id = $1",
                &[&id],
            )
            .await?;
        match rows.first() {
            None => Ok(vec![]),
            Some(r) => serde_json::from_str(&r.get::<_, String>(0))
                .map_err(|_| store_error("read a conversation", "it is not JSON")),
        }
    }
    async fn append(&self, session_id: &str, message: StoredMessage) -> Result<()> {
        let id = bounded_key(session_id)?;
        let text = serde_json::to_string(&message).map_err(|e| Error::msg(e.to_string()))?;
        self.0
            .pg
            .execute(
                "append to a conversation",
                "INSERT INTO agent_gateway_memory AS m (session_id, messages) \
                 VALUES ($1, jsonb_build_array($2::text::jsonb)) \
                 ON CONFLICT (session_id) DO UPDATE SET messages = m.messages || jsonb_build_array($2::text::jsonb)",
                &[&id, &text],
            )
            .await?;
        Ok(())
    }
    async fn replace(&self, session_id: &str, messages: Vec<StoredMessage>) -> Result<()> {
        let id = bounded_key(session_id)?;
        let text = serde_json::to_string(&messages).map_err(|e| Error::msg(e.to_string()))?;
        self.0
            .pg
            .execute(
                "write a conversation",
                "INSERT INTO agent_gateway_memory (session_id, messages) VALUES ($1, $2::text::jsonb) \
                 ON CONFLICT (session_id) DO UPDATE SET messages = $2::text::jsonb",
                &[&id, &text],
            )
            .await?;
        Ok(())
    }
    async fn clear(&self, session_id: &str) -> Result<()> {
        let id = bounded_key(session_id)?;
        self.0
            .pg
            .execute(
                "clear a conversation",
                "DELETE FROM agent_gateway_memory WHERE session_id = $1",
                &[&id],
            )
            .await?;
        Ok(())
    }
}

/// The visitors' rate buckets in Postgres: one statement per take, under the row's lock,
/// refilled by the database's clock (swarm's `limiter.ts`, the same token bucket).
pub struct PostgresRateLimiter(Arc<Inner>);

#[async_trait]
impl RateLimiter for PostgresRateLimiter {
    async fn take(&self, key: &str, rule: RateRule) -> Result<RateDecision> {
        let key: String = key.chars().take(KEY_MAX_CHARS).collect();
        if key.is_empty()
            || !rule.refill_per_second.is_finite()
            || rule.refill_per_second <= 0.0
            || !rule.capacity.is_finite()
            || rule.capacity < 1.0
        {
            return Err(store_error("take a token", "not a usable rule"));
        }
        let rows = self
            .0
            .pg
            .query(
                "take a token",
                "WITH r AS (SELECT $2::float8 AS cap, $3::float8 AS refill, clock_timestamp() AS t) \
                 INSERT INTO agent_gateway_buckets AS b (key, tokens, updated_at, full_at, taken) \
                 SELECT $1, r.cap - 1, r.t, r.t + make_interval(secs => 1 / r.refill), true FROM r \
                 ON CONFLICT (key) DO UPDATE SET \
                   tokens = (SELECT CASE WHEN f.v >= 1 THEN f.v - 1 ELSE f.v END FROM \
                     (SELECT LEAST(r.cap, b.tokens + GREATEST(0, EXTRACT(EPOCH FROM r.t - b.updated_at)) * r.refill) AS v FROM r) f), \
                   taken = (SELECT f.v >= 1 FROM \
                     (SELECT LEAST(r.cap, b.tokens + GREATEST(0, EXTRACT(EPOCH FROM r.t - b.updated_at)) * r.refill) AS v FROM r) f), \
                   updated_at = (SELECT GREATEST(r.t, b.updated_at) FROM r), \
                   full_at = (SELECT GREATEST(r.t, b.updated_at) + make_interval(secs => (r.cap - f.w) / r.refill) FROM r, \
                     (SELECT CASE WHEN g.v >= 1 THEN g.v - 1 ELSE g.v END AS w FROM \
                       (SELECT LEAST(r2.cap, b.tokens + GREATEST(0, EXTRACT(EPOCH FROM r2.t - b.updated_at)) * r2.refill) AS v FROM r r2) g) f) \
                 RETURNING tokens, taken",
                &[&key, &rule.capacity, &rule.refill_per_second],
            )
            .await?;
        let row = rows
            .first()
            .ok_or_else(|| store_error("take a token", "no bucket"))?;
        let (tokens, taken): (f64, bool) = (row.get(0), row.get(1));
        Ok(if taken {
            RateDecision::Ok
        } else {
            RateDecision::Wait {
                retry_after_ms: ((1.0 - tokens) / rule.refill_per_second * 1000.0)
                    .ceil()
                    .max(1.0) as u64,
            }
        })
    }
}
