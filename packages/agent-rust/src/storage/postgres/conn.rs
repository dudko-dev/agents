//! Connections to Postgres (TLS as the gateway's store uses it), a small pool, and one
//! transaction. No error here carries a connection string, a password, a parameter, a row or the
//! server's message (it may quote a value): an operation and an SQLSTATE only.

use super::super::conformance::CrashRows;
use super::super::{
    Clock, ErrorCode, Millis, Notice, NoticeKind, NoticeOp, StorageError, StorageResult,
};
use super::text::corrupt;
use std::str::FromStr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;
use tokio::sync::{OwnedMutexGuard, OwnedSemaphorePermit, Semaphore};
use tokio_postgres::types::{FromSqlOwned, ToSql, Type};
use tokio_postgres::{Client, Config, Row, error::SqlState};
use tokio_postgres_rustls::MakeRustlsConnect;

/// The session setting the row level security policies read: whose rows a transaction sees.
pub(super) const OWNER_SETTING: &str = "agent_storage.owner";

/// The first key of the advisory lock an owner's writes take (the second is a hash of the
/// owner). Two-key locks are apart from the one-key lock the gateway's store takes.
const OWNER_LOCKS: i32 = 0x7361_6731;
/// The first key of the advisory lock of migrations and of new vector tables.
pub(super) const SCHEMA_LOCKS: i32 = 0x7361_6732;
/// The time a connection may take, unless the connection string says another.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// How long a piece of work waits for a connection of its pool to be free, by default.
pub(super) const CONNECTION_WAIT: Duration = Duration::from_secs(30);

/// A query's parameter with its type: typed queries need no statement prepared on the server,
/// so they cost one round trip and work behind a transaction pooler.
pub(super) type Param<'a> = (&'a (dyn ToSql + Sync), Type);

pub(super) fn db_error(op: &str, error: &tokio_postgres::Error) -> StorageError {
    let why = match error.code() {
        Some(code) => format!("SQLSTATE {}", code.code()),
        None if error.is_closed() => "the connection is closed".into(),
        None => "no answer".into(),
    };
    StorageError::internal(format!("postgres: {op} failed ({why})"))
}

/// Errors after which the same transaction may be run again.
fn retryable(error: &tokio_postgres::Error) -> bool {
    error.code().is_some_and(|code| {
        *code == SqlState::T_R_SERIALIZATION_FAILURE || *code == SqlState::T_R_DEADLOCK_DETECTED
    })
}

fn tls() -> StorageResult<MakeRustlsConnect> {
    let mut roots = rustls::RootCertStore::empty();
    for cert in rustls_native_certs::load_native_certs().certs {
        // A certificate the store cannot read is left out, as the HTTP client does.
        let _ = roots.add(cert);
    }
    // ring, as reqwest's TLS in this crate: aws-lc-rs would add a C and CMake build.
    #[allow(deprecated)]
    let provider = rustls::crypto::ring::default_provider();
    let config = rustls::ClientConfig::builder_with_provider(Arc::new(provider))
        .with_safe_default_protocol_versions()
        .map_err(|_| StorageError::internal("postgres: no TLS protocol version"))?
        .with_root_certificates(roots)
        .with_no_client_auth();
    Ok(MakeRustlsConnect::new(config))
}

/// The connections to one database as one role.
pub(super) struct Pool {
    config: Config,
    /// For the whole of a connection, not the socket's alone as the driver's own.
    connect_timeout: Duration,
    tls: MakeRustlsConnect,
    idle: Mutex<Vec<Client>>,
    permits: Arc<Semaphore>,
    /// How long [`Pool::lease`] waits for a permit.
    wait: Duration,
    closed: AtomicBool,
}

impl Pool {
    /// Connects once, so that a wrong address or password shows now. `name` says which
    /// connection string is meant in an error.
    pub async fn open(
        url: &str,
        max: usize,
        wait: Duration,
        name: &str,
    ) -> StorageResult<Arc<Pool>> {
        let config = Config::from_str(url).map_err(|_| {
            StorageError::invalid(format!("the {name} connection string does not parse"))
        })?;
        let pool = Arc::new(Pool {
            connect_timeout: connect_timeout(&config),
            config,
            tls: tls()?,
            idle: Mutex::default(),
            permits: Arc::new(Semaphore::new(max.max(1))),
            wait,
            closed: AtomicBool::new(false),
        });
        let mut lease = pool.lease().await?;
        lease.reusable = true;
        drop(lease);
        Ok(pool)
    }

    fn idle(&self) -> std::sync::MutexGuard<'_, Vec<Client>> {
        self.idle.lock().unwrap_or_else(PoisonError::into_inner)
    }

    async fn connect(&self) -> StorageResult<Client> {
        let connecting = self.config.connect(self.tls.clone());
        let (client, connection) = tokio::time::timeout(self.connect_timeout, connecting)
            .await
            .map_err(|_| StorageError::internal("postgres: connect failed (no answer in time)"))?
            .map_err(|e| db_error("connect", &e))?;
        tokio::spawn(async move {
            // The client sees the end of it: every later query fails.
            let _ = connection.await;
        });
        Ok(client)
    }

    fn check_open(&self) -> StorageResult<()> {
        if self.closed.load(Ordering::SeqCst) {
            Err(StorageError::internal("postgres: the store is closed"))
        } else {
            Ok(())
        }
    }

    /// A connection for one piece of work. It goes back to the pool only when marked
    /// [`Lease::reusable`]: one dropped half way through a transaction is closed, and the server
    /// rolls its transaction back.
    pub async fn lease(self: &Arc<Self>) -> StorageResult<Lease> {
        self.check_open()?;
        let permit = tokio::time::timeout(self.wait, self.permits.clone().acquire_owned())
            .await
            .map_err(|_| StorageError::internal("postgres: no connection was free in time"))?
            .map_err(|_| StorageError::internal("postgres: the store is closed"))?;
        self.check_open()?;
        let idle = loop {
            match self.idle().pop() {
                Some(client) if client.is_closed() => continue,
                other => break other,
            }
        };
        let (client, pooled) = match idle {
            Some(client) => (client, true),
            None => (self.connect().await?, false),
        };
        Ok(Lease {
            client: Some(client),
            pool: self.clone(),
            pooled,
            reusable: false,
            _permit: permit,
        })
    }

    pub fn close(&self) {
        self.closed.store(true, Ordering::SeqCst);
        self.idle().clear();
    }

    /// Drop the idle connections: the next piece of work connects again.
    pub fn forget_idle(&self) {
        self.idle().clear();
    }

    /// The owner setting each idle connection is left with, asked outside any transaction.
    pub async fn idle_owners(&self) -> StorageResult<Vec<String>> {
        let clients: Vec<Client> = std::mem::take(&mut *self.idle());
        let mut owners = Vec::new();
        for client in &clients {
            let row = client
                .query_one(
                    &format!("SELECT current_setting('{OWNER_SETTING}', true)"),
                    &[],
                )
                .await
                .map_err(|e| db_error("read the owner setting", &e))?;
            owners.push(column::<Option<String>>(&row, 0)?.unwrap_or_default());
        }
        self.idle().extend(clients);
        Ok(owners)
    }
}

fn connect_timeout(config: &Config) -> Duration {
    config
        .get_connect_timeout()
        .copied()
        .unwrap_or(CONNECT_TIMEOUT)
}

pub(super) struct Lease {
    client: Option<Client>,
    pool: Arc<Pool>,
    /// It had been idle in the pool: the server may have closed it since.
    pub pooled: bool,
    pub reusable: bool,
    _permit: OwnedSemaphorePermit,
}

impl Lease {
    pub fn client(&self) -> StorageResult<&Client> {
        self.client
            .as_ref()
            .ok_or_else(|| StorageError::internal("postgres: no connection"))
    }
}

impl Drop for Lease {
    fn drop(&mut self) {
        if let Some(client) = self.client.take()
            && self.reusable
            && !client.is_closed()
            && !self.pool.closed.load(Ordering::SeqCst)
        {
            self.pool.idle().push(client);
        }
    }
}

/// Who a transaction works for and what it may do.
#[derive(Clone, Copy)]
pub(super) enum Mode<'a> {
    /// Reads of one owner's rows, all from one snapshot.
    Read(&'a str),
    /// A write of one owner's rows: their writes are one at a time.
    Write(&'a str),
    /// The maintenance connection, over all owners.
    Maintenance,
}

/// One transaction.
pub(super) struct Tx {
    lease: Lease,
    /// The rows of the model written so far (the conformance hooks' crash).
    pub rows: CrashRows,
    pub notices: Vec<Notice>,
    pub now: Millis,
    /// A statement failed in a way that running the transaction again may not.
    pub retry: bool,
    /// Whose rows a write is of: its notices are theirs.
    pub owner: Option<String>,
    /// The owner's turn among this process's writes, held until the transaction is dropped.
    pub turn: Option<OwnedMutexGuard<()>>,
}

/// A transaction that did not open, and whether opening it again may.
pub(super) struct NotBegun {
    pub error: StorageError,
    pub retry: bool,
}

impl From<NotBegun> for StorageError {
    fn from(not_begun: NotBegun) -> Self {
        not_begun.error
    }
}

impl From<StorageError> for NotBegun {
    fn from(error: StorageError) -> Self {
        NotBegun {
            error,
            retry: false,
        }
    }
}

/// What a transaction is opened with.
pub(super) struct Begin<'a> {
    pub mode: Mode<'a>,
    /// The schema, checked by [`schema::check_name`](super::schema::check_name).
    pub schema: &'a str,
    pub rows: CrashRows,
    /// Read once the transaction has what it waits for, so that a later write is not stamped
    /// with an earlier time.
    pub clock: &'a Clock,
    /// How long a statement waits for a lock. `None`: as the server says.
    pub lock_timeout: Option<Duration>,
    /// The newest schema this code knows; a database past it is refused. `None`: not looked at.
    pub knows: Option<u32>,
}

impl Tx {
    /// Take a connection and start: the schema's search path and the owner are set for THIS
    /// transaction only, so a pooled connection carries neither over.
    pub async fn begin(pool: &Arc<Pool>, begin: Begin<'_>) -> Result<Tx, NotBegun> {
        let start = match begin.mode {
            Mode::Read(_) => "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
            Mode::Write(_) | Mode::Maintenance => "BEGIN ISOLATION LEVEL READ COMMITTED",
        };
        let lease = loop {
            let lease = pool.lease().await?;
            match lease.client()?.batch_execute(start).await {
                Ok(()) => break lease,
                // An idle connection the server has dropped since: take another.
                Err(_) if lease.pooled => continue,
                Err(e) => return Err(db_error("begin", &e).into()),
            }
        };
        let Begin {
            mode,
            schema,
            rows,
            clock,
            lock_timeout,
            knows,
        } = begin;
        let mut tx = Tx {
            lease,
            rows,
            notices: Vec::new(),
            now: Millis::ZERO,
            retry: false,
            owner: match mode {
                Mode::Write(owner) => Some(owner.into()),
                Mode::Read(_) | Mode::Maintenance => None,
            },
            turn: None,
        };
        match tx.set_up(mode, schema, lock_timeout, knows).await {
            Ok(()) => {
                tx.now = clock.now();
                Ok(tx)
            }
            Err(error) => Err(NotBegun {
                error,
                retry: tx.retry,
            }),
        }
    }

    async fn set_up(
        &mut self,
        mode: Mode<'_>,
        schema: &str,
        lock_timeout: Option<Duration>,
        knows: Option<u32>,
    ) -> StorageResult<()> {
        let path = format!("\"{schema}\", pg_temp");
        let owner = match mode {
            Mode::Read(owner) | Mode::Write(owner) => owner,
            Mode::Maintenance => "",
        };
        // `meta` by its full name: the search path set here is not yet in force when the
        // statement is read.
        let setup = format!(
            "SELECT set_config('search_path', $1, true), set_config('{OWNER_SETTING}', $2, true), \
             {version}{timeout}",
            version = match knows {
                Some(_) =>
                    format!("(SELECT value FROM \"{schema}\".meta WHERE key = 'schema_version')"),
                None => "NULL::text".into(),
            },
            // At least 1: 0 would be no limit at all.
            timeout = lock_timeout.map_or_else(String::new, |t| format!(
                ", set_config('lock_timeout', '{}ms', true)",
                t.as_millis().clamp(1, i32::MAX as u128)
            )),
        );
        let row = self
            .one(
                "set up",
                &setup,
                &[(&path, Type::TEXT), (&owner, Type::TEXT)],
            )
            .await?;
        if let Mode::Write(owner) = mode {
            self.lock_owner(owner).await?;
        }
        if let Some(knows) = knows {
            let version: Option<String> = column(&row, 2)?;
            refuse_newer(version.as_deref(), knows)?;
        }
        Ok(())
    }

    /// Wait until no other transaction writes this owner's rows, and keep it so until the end.
    pub async fn lock_owner(&mut self, owner: &str) -> StorageResult<()> {
        self.exec(
            "lock",
            "SELECT pg_advisory_xact_lock($1, hashtext($2))",
            &[(&OWNER_LOCKS, Type::INT4), (&owner, Type::TEXT)],
        )
        .await
        .map(drop)
    }

    fn fail(&mut self, op: &str, error: &tokio_postgres::Error) -> StorageError {
        self.retry |= retryable(error);
        db_error(op, error)
    }

    pub async fn query(
        &mut self,
        op: &str,
        sql: &str,
        params: &[Param<'_>],
    ) -> StorageResult<Vec<Row>> {
        let result = self.lease.client()?.query_typed(sql, params).await;
        result.map_err(|e| self.fail(op, &e))
    }

    /// The first row, if any.
    pub async fn opt(
        &mut self,
        op: &str,
        sql: &str,
        params: &[Param<'_>],
    ) -> StorageResult<Option<Row>> {
        Ok(self.query(op, sql, params).await?.into_iter().next())
    }

    pub async fn one(&mut self, op: &str, sql: &str, params: &[Param<'_>]) -> StorageResult<Row> {
        self.opt(op, sql, params)
            .await?
            .ok_or_else(|| StorageError::internal(format!("postgres: {op} answered nothing")))
    }

    /// How many rows the statement wrote.
    pub async fn exec(&mut self, op: &str, sql: &str, params: &[Param<'_>]) -> StorageResult<u64> {
        let result = self.lease.client()?.execute_typed(sql, params).await;
        result.map_err(|e| self.fail(op, &e))
    }

    /// Run statements without parameters (DDL).
    pub async fn batch(&mut self, op: &str, sql: &str) -> StorageResult<()> {
        let result = self.lease.client()?.batch_execute(sql).await;
        result.map_err(|e| self.fail(op, &e))
    }

    /// Count `n` rows of the model as written (or removed): where an armed crash strikes.
    pub fn wrote(&mut self, n: u64) -> StorageResult<()> {
        for _ in 0..n {
            self.rows.row()?;
        }
        Ok(())
    }

    pub fn notice(&mut self, kind: NoticeKind, op: NoticeOp, key: &str) {
        self.notices.push(Notice::new(kind, op, key));
    }

    pub async fn commit(&mut self) -> StorageResult<()> {
        self.batch("commit", "COMMIT").await?;
        self.lease.reusable = true;
        Ok(())
    }

    pub async fn rollback(&mut self) {
        let done = match self.lease.client() {
            Ok(client) => client.batch_execute("ROLLBACK").await.is_ok(),
            Err(_) => false,
        };
        self.lease.reusable = done;
    }
}

/// A column of a row.
pub(super) fn column<T: FromSqlOwned>(row: &Row, index: usize) -> StorageResult<T> {
    row.try_get(index).map_err(|_| corrupt("a column"))
}

pub(super) fn refuse_newer(version: Option<&str>, knows: u32) -> StorageResult<()> {
    let version = version.ok_or_else(|| corrupt("no schema version"))?;
    match version.parse::<u64>() {
        Ok(v) if v <= u64::from(knows) => Ok(()),
        Ok(v) => Err(StorageError::new(
            ErrorCode::SchemaTooNew,
            format!("schema {v} is newer than {knows}"),
        )),
        Err(_) => Err(corrupt("a schema version")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_connection_has_a_time_limit_unless_the_string_sets_one() {
        let of = |url: &str| connect_timeout(&Config::from_str(url).unwrap());
        assert_eq!(of("postgres://u@localhost/db"), CONNECT_TIMEOUT);
        let set = of("postgres://u@localhost/db?connect_timeout=3");
        assert_eq!(set, Duration::from_secs(3));
    }
}
