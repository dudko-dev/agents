//! [`PostgresStorage`]: the storage ports in Postgres, for a server that many owners and several
//! processes share. Behind the cargo feature `storage-postgres`.
//!
//! - One operation of the contract is one transaction. An owner's writes take an advisory lock,
//!   so they are one at a time and their `changeSeq` has no gaps; reads see one snapshot. A
//!   serialization failure or a deadlock runs the transaction again.
//! - Owners are kept apart by row level security on every table, forced, with the owner set for
//!   one transaction only. The application connects as a role that owns nothing; what goes over
//!   all owners (migrations, the scrub, import state) goes through the maintenance connection
//!   ([`PostgresMaintenance`]).
//! - The bytes of blobs are in a [`ByteStore`], the catalogue of them in the database.
//! - Vectors are in pgvector tables where the extension is installed, else as bytes.

mod bytes;
mod chats;
mod conn;
mod files;
mod hooks;
mod records;
mod runs;
mod s3;
mod schema;
mod search;
mod store;
mod text;

pub use bytes::{ByteStore, ByteStoreError, FsByteStore, ObjectName};
pub use s3::{S3ByteStore, S3Options};

use super::conformance::CrashPoint;
use super::keys::past_prefix;
use super::{
    BlobHash, Clock, ErrorCode, Limit, Millis, Notice, Notifier, Owner, SCHEMA_VERSION, Stamp,
    StorageError, StorageResult, ref_id,
};
use crate::LoggerSink;
use conn::{Begin, Mode, Param, Pool, Tx, column};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fmt::{self, Write};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};
use text::{corrupt, dec};
use tokio::sync::{OwnedMutexGuard, broadcast};
use tokio_postgres::types::Type;

/// Times a transaction is run again after a serialization failure or a deadlock.
const RETRIES: u32 = 8;

/// The default schema of the tables.
pub const DEFAULT_SCHEMA: &str = "agent_storage";

/// How vectors are kept.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum VectorStorage {
    /// In a pgvector table per model and dimension when the extension `vector` is installed in
    /// the database and the maintenance connection is there to make the table; else as bytes.
    #[default]
    Auto,
    /// As bytes, whatever is installed.
    Bytes,
}

/// What a [`PostgresStorage`] is opened with.
#[derive(Clone)]
pub struct PostgresOptions {
    /// The schema of the tables (`a-z`, `0-9`, `_`): [`DEFAULT_SCHEMA`].
    pub schema: String,
    /// Connections of the application's role at once, at most (10).
    pub max_connections: usize,
    /// How long an operation waits for one of them to be free before it fails (30 s);
    /// [`Duration::MAX`]: as long as it takes. A write first waits for the owner's writes before
    /// it, which this does not count.
    pub connection_wait: Duration,
    pub vectors: VectorStorage,
    /// pgvector tables at most (32): one per model and dimension, and past this the vectors of a
    /// new one are kept as bytes. A model's name is whatever an owner's app says it is.
    pub max_vector_tables: usize,
    /// How long an operation waits for a lock in the database before it fails (30 s).
    pub lock_timeout: Duration,
    /// Where the bytes of blobs are kept.
    pub bytes: Arc<dyn ByteStore>,
    /// What rows are stamped with.
    pub clock: Clock,
    /// Where a failure goes that no operation returns: the collector's, in the byte store.
    pub logger: Option<LoggerSink>,
}

impl fmt::Debug for PostgresOptions {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("PostgresOptions")
            .field("schema", &self.schema)
            .field("max_connections", &self.max_connections)
            .field("connection_wait", &self.connection_wait)
            .field("vectors", &self.vectors)
            .field("max_vector_tables", &self.max_vector_tables)
            .field("lock_timeout", &self.lock_timeout)
            .field("bytes", &self.bytes)
            .finish_non_exhaustive()
    }
}

impl PostgresOptions {
    pub fn new(bytes: Arc<dyn ByteStore>) -> Self {
        Self {
            schema: DEFAULT_SCHEMA.into(),
            max_connections: 10,
            connection_wait: conn::CONNECTION_WAIT,
            vectors: VectorStorage::Auto,
            max_vector_tables: 32,
            lock_timeout: Duration::from_secs(30),
            bytes,
            clock: Clock::system(),
            logger: None,
        }
    }
}

/// The way in that goes over all owners: a connection as the role that owns the schema. It
/// migrates, scrubs the tombstones of every owner and keeps the state of an import. A server
/// that does none of that while it runs does not need to hold it.
#[derive(Clone)]
pub struct PostgresMaintenance {
    pool: Arc<Pool>,
    schema: String,
}

impl fmt::Debug for PostgresMaintenance {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "PostgresMaintenance({})", self.schema)
    }
}

impl PostgresMaintenance {
    /// `url` is a `postgres://` URL or a `key=value` string, of the role that owns (or will own)
    /// the schema.
    pub async fn connect(url: &str, schema: &str) -> StorageResult<Self> {
        Self::connect_waiting(url, schema, conn::CONNECTION_WAIT).await
    }

    async fn connect_waiting(url: &str, schema: &str, wait: Duration) -> StorageResult<Self> {
        schema::check_name(schema)?;
        Ok(Self {
            pool: Pool::open(url, 2, wait, "maintenance").await?,
            schema: schema.into(),
        })
    }

    /// Make the schema, or bring it up to date, and grant `app_role` what the application needs.
    /// Safe to run from several processes at once. `schema_too_new` for a schema of a newer
    /// version, which is left as it is.
    pub async fn migrate(&self, app_role: &str) -> StorageResult<()> {
        schema::migrate(&self.pool, &self.schema, app_role).await
    }

    /// Close the connections.
    pub fn close(&self) {
        self.pool.close();
    }
}

/// The storage ports in Postgres. Cheap to share behind an `Arc`.
pub struct PostgresStorage {
    pool: Arc<Pool>,
    schema: String,
    app_role: String,
    bytes: Arc<dyn ByteStore>,
    /// The store's own id, the first segment of every object's path.
    store_id: String,
    clock: Clock,
    logger: Option<LoggerSink>,
    crash: CrashPoint,
    notifier: Notifier,
    /// The notices of one owner, for those who listen for one.
    listeners: Mutex<HashMap<String, broadcast::Sender<Notice>>>,
    /// Where one owner's writes wait in this process, BEFORE they take a connection: many at
    /// once of one owner would otherwise take them all and wait there for each other.
    writers: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    lock_timeout: Duration,
    maintenance: Option<PostgresMaintenance>,
    /// pgvector's schema, quoted, when vectors go into its tables.
    pgvector: Option<String>,
    /// The vector tables known to be there.
    spaces: Mutex<HashSet<String>>,
    /// The tables that could not be made, and when.
    no_space: Mutex<HashMap<String, Instant>>,
    max_vector_tables: usize,
    /// Why the last reopening was refused: so is every operation until one is not.
    refused: Mutex<Option<String>>,
}

impl fmt::Debug for PostgresStorage {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "PostgresStorage({})", self.schema)
    }
}

async fn pause(attempt: u32) {
    tokio::time::sleep(Duration::from_millis(1 << attempt.min(8))).await;
}

/// Run `$body` (which uses `$tx`) in a transaction of `$mode`, again after a serialization
/// failure or a deadlock. A body must be able to run twice.
macro_rules! transact {
    ($store:expr, $mode:expr, |$tx:ident| $body:expr) => {{
        let mut attempt = 0;
        loop {
            let mut $tx = $store.begin($mode).await?;
            let result = $body;
            if let Some(done) = $store.finish($tx, result, &mut attempt).await {
                break done;
            }
        }
    }};
}
pub(crate) use transact;

impl PostgresStorage {
    /// Open a schema that is migrated already, as the application's role. Refuses a role that row
    /// level security does not hold: a superuser, one with `BYPASSRLS`, the maintenance role or
    /// an owner of the tables.
    pub async fn connect(url: &str, options: PostgresOptions) -> StorageResult<Self> {
        schema::check_name(&options.schema)?;
        let pool = Pool::open(
            url,
            options.max_connections,
            options.connection_wait,
            "application",
        )
        .await?;
        Self::with_pool(pool, options).await
    }

    /// [`connect`](Self::connect) after making or migrating the schema through the maintenance
    /// connection, which the store keeps for the scrub, the import state and new vector tables.
    pub async fn open(
        url: &str,
        maintenance_url: &str,
        options: PostgresOptions,
    ) -> StorageResult<Self> {
        schema::check_name(&options.schema)?;
        let pool = Pool::open(
            url,
            options.max_connections,
            options.connection_wait,
            "application",
        )
        .await?;
        let wait = options.connection_wait;
        let maintenance =
            PostgresMaintenance::connect_waiting(maintenance_url, &options.schema, wait).await?;
        let role = current_role(&pool, &options.schema).await?;
        maintenance.migrate(&role).await?;
        Ok(Self::with_pool(pool, options)
            .await?
            .with_maintenance(maintenance))
    }

    async fn with_pool(pool: Arc<Pool>, options: PostgresOptions) -> StorageResult<Self> {
        let mut tx = Tx::begin(
            &pool,
            Begin {
                mode: Mode::Read(""),
                schema: &options.schema,
                rows: CrashPoint::default().operation(),
                clock: &options.clock,
                lock_timeout: Some(options.lock_timeout),
                knows: None,
            },
        )
        .await?;
        let checked = async {
            let role = schema::check_app_role(&mut tx, &options.schema).await?;
            let row = tx
                .one(
                    "read the schema version",
                    "SELECT (SELECT value FROM meta WHERE key = 'schema_version'), \
                     (SELECT value FROM meta WHERE key = 'store_id')",
                    &[],
                )
                .await?;
            let version: Option<String> = column(&row, 0)?;
            conn::refuse_newer(version.as_deref(), SCHEMA_VERSION)?;
            schema::check_migrated(&mut tx, &options.schema).await?;
            let store_id = column::<Option<String>>(&row, 1)?
                .ok_or_else(|| corrupt("a store without an id: migrate it"))?;
            let pgvector = match options.vectors {
                VectorStorage::Auto => schema::vector_extension(&mut tx).await?,
                VectorStorage::Bytes => None,
            };
            Ok::<_, StorageError>((role, pgvector, store_id))
        }
        .await;
        let (app_role, pgvector, store_id) = match checked {
            Ok(found) => {
                tx.commit().await?;
                found
            }
            Err(e) => {
                tx.rollback().await;
                return Err(e);
            }
        };
        Ok(Self {
            pool,
            schema: options.schema,
            app_role,
            bytes: options.bytes,
            clock: options.clock,
            logger: options.logger,
            crash: CrashPoint::default(),
            notifier: Notifier::default(),
            listeners: Mutex::default(),
            writers: Mutex::default(),
            lock_timeout: options.lock_timeout,
            store_id,
            maintenance: None,
            pgvector: pgvector.map(|extension| schema::quoted(&extension)),
            spaces: Mutex::default(),
            no_space: Mutex::default(),
            max_vector_tables: options.max_vector_tables,
            refused: Mutex::default(),
        })
    }

    /// For the crate's tests: the owner each idle connection of the application's pool is left
    /// with - none, as long as a transaction sets it for itself only.
    #[doc(hidden)]
    pub async fn idle_owner_settings(&self) -> StorageResult<Vec<String>> {
        self.pool.idle_owners().await
    }

    fn set_refused(&self, why: Option<String>) {
        *self.refused.lock().unwrap_or_else(PoisonError::into_inner) = why;
    }

    fn check_open(&self) -> StorageResult<()> {
        match &*self.refused.lock().unwrap_or_else(PoisonError::into_inner) {
            Some(why) => Err(StorageError::new(ErrorCode::SchemaTooNew, why.clone())),
            None => Ok(()),
        }
    }

    /// Give the store the maintenance connection (of the same database and schema).
    pub fn with_maintenance(mut self, maintenance: PostgresMaintenance) -> Self {
        self.maintenance = Some(maintenance);
        self
    }

    fn maintenance(&self) -> StorageResult<&PostgresMaintenance> {
        self.maintenance
            .as_ref()
            .filter(|m| m.schema == self.schema)
            .ok_or_else(|| {
                StorageError::internal(
                    "postgres: this needs the maintenance connection, which the store was not \
                     given",
                )
            })
    }

    /// Only writes meet the armed crash.
    fn operation(&self, mode: Mode<'_>) -> super::conformance::CrashRows {
        match mode {
            Mode::Read(_) => CrashPoint::default().operation(),
            Mode::Write(_) | Mode::Maintenance => self.crash.operation(),
        }
    }

    /// The owner's turn to write, among this process's writes.
    async fn turn(&self, owner: &str) -> OwnedMutexGuard<()> {
        let queue = {
            let mut writers = self.writers.lock().unwrap_or_else(PoisonError::into_inner);
            if !writers.contains_key(owner) {
                // Only the queues somebody holds or waits at are kept.
                writers.retain(|_, queue| Arc::strong_count(queue) > 1);
            }
            writers.entry(owner.into()).or_default().clone()
        };
        queue.lock_owned().await
    }

    async fn begin(&self, mode: Mode<'_>) -> StorageResult<Tx> {
        self.check_open()?;
        let mut turn = match mode {
            Mode::Write(owner) => Some(self.turn(owner).await),
            Mode::Read(_) | Mode::Maintenance => None,
        };
        let mut attempt = 0;
        loop {
            let begin = Begin {
                mode,
                schema: &self.schema,
                rows: self.operation(mode),
                clock: &self.clock,
                lock_timeout: match mode {
                    Mode::Read(_) | Mode::Write(_) => Some(self.lock_timeout),
                    // A migration may wait for another server's as long as that takes.
                    Mode::Maintenance => None,
                },
                knows: Some(SCHEMA_VERSION),
            };
            let pool = match mode {
                Mode::Maintenance => &self.maintenance()?.pool,
                Mode::Read(_) | Mode::Write(_) => &self.pool,
            };
            match Tx::begin(pool, begin).await {
                Ok(mut tx) => {
                    tx.turn = turn.take();
                    return Ok(tx);
                }
                Err(refused) if refused.retry && attempt < RETRIES => {
                    attempt += 1;
                    pause(attempt).await;
                }
                Err(refused) => return Err(refused.error),
            }
        }
    }

    /// Commit or roll back; `None`: run the transaction again. The notices of a transaction that
    /// wrote go out after it committed.
    async fn finish<T>(
        &self,
        mut tx: Tx,
        result: StorageResult<T>,
        attempt: &mut u32,
    ) -> Option<StorageResult<T>> {
        let result = match result {
            Ok(value) => tx.commit().await.map(|()| value),
            Err(e) => {
                tx.rollback().await;
                Err(e)
            }
        };
        if result.is_err() && tx.retry && *attempt < RETRIES {
            *attempt += 1;
            pause(*attempt).await;
            return None;
        }
        self.crash.finish(&tx.rows);
        if result.is_ok() && tx.rows.written() > 0 {
            self.tell(tx.owner.as_deref(), &tx.notices);
            self.notifier.send(std::mem::take(&mut tx.notices));
        }
        Some(result)
    }
}

impl PostgresStorage {
    /// The notices of one owner's writes through this store. [`notices`](super::StorePort::notices)
    /// carries every owner's, and a notice names no owner: hand THIS one to who acts for a person.
    pub fn notices_for(&self, owner: &Owner) -> broadcast::Receiver<Notice> {
        let mut listeners = self
            .listeners
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        listeners.retain(|_, sender| sender.receiver_count() > 0);
        listeners
            .entry(owner.as_str().into())
            .or_insert_with(|| broadcast::channel(1024).0)
            .subscribe()
    }

    fn tell(&self, owner: Option<&str>, notices: &[Notice]) {
        let listeners = self
            .listeners
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if let Some(sender) = owner.and_then(|owner| listeners.get(owner)) {
            for notice in notices {
                // An error says nobody listens any more.
                let _ = sender.send(notice.clone());
            }
        }
    }
}

/// The role a connection runs as.
async fn current_role(pool: &Arc<Pool>, schema: &str) -> StorageResult<String> {
    let mut tx = Tx::begin(
        pool,
        Begin {
            mode: Mode::Read(""),
            schema,
            rows: CrashPoint::default().operation(),
            clock: &Clock::system(),
            lock_timeout: None,
            knows: None,
        },
    )
    .await?;
    let row = tx
        .one("read the role", "SELECT current_user::text", &[])
        .await;
    tx.rollback().await;
    column(&row?, 0)
}

// ---- what the ports share

/// A name as the index of its list holds it: its first [`schema::LISTED_CHARS`] characters.
fn head(name: &str) -> &str {
    name.char_indices()
        .nth(schema::LISTED_CHARS)
        .map_or(name, |(at, _)| &name[..at])
}

/// Where a page of a list in the order of a name lies, as the list's index is searched: by the
/// name's [`head`] (the column `<name>_p`) and then the name, which is the order of the name.
struct Listed {
    /// The name the page starts at, and its head.
    from: String,
    from_head: String,
    /// Whether the page starts after it.
    after: bool,
    /// No name of the prefix has a head past this one.
    to_head: Option<String>,
    limit: i64,
}

impl Listed {
    /// The names that start with `prefix` (all of them for an empty one), after the cursor's
    /// name `after`: at most one more than the page holds.
    fn new(after: Option<String>, prefix: &str, limit: Limit) -> Self {
        let (from, after) = match after {
            Some(after) if after.as_str() >= prefix => (after, true),
            _ => (prefix.to_string(), false),
        };
        let to_head = past_prefix(prefix).map(|past| head(&past).to_string());
        Self {
            from_head: head(&from).to_string(),
            from,
            after,
            to_head,
            limit: i64::from(limit.get()) + 1,
        }
    }

    /// `sql`, a query with conditions, narrowed to the page and ordered; `then` orders the rows
    /// of one name. The parameters of [`Self::params`] come after `params`.
    fn query<'a>(
        &'a self,
        sql: &str,
        mut params: Vec<Param<'a>>,
        name: &str,
        then: &str,
    ) -> (String, Vec<Param<'a>>) {
        let n = params.len();
        let past = if self.after { ">" } else { ">=" };
        let mut sql = format!(
            "{sql} AND ({name}_p, {name}) {past} (${}, ${})",
            n + 1,
            n + 2
        );
        params.push((&self.from_head, Type::TEXT));
        params.push((&self.from, Type::TEXT));
        if let Some(to) = &self.to_head {
            params.push((to, Type::TEXT));
            let _ = write!(sql, " AND {name}_p <= ${}", params.len());
        }
        params.push((&self.limit, Type::INT8));
        let _ = write!(
            sql,
            " ORDER BY {name}_p, {name}{then} LIMIT ${}",
            params.len()
        );
        (sql, params)
    }
}

/// A number of a `bigint` column that is never negative.
fn count(value: i64) -> StorageResult<u64> {
    u64::try_from(value).map_err(|_| corrupt("a negative number"))
}

/// A number a caller names, as `bigint` (the largest for one past it: no row is that far).
fn bigint(value: u64) -> i64 {
    i64::try_from(value).unwrap_or(i64::MAX)
}

fn millis(row: &tokio_postgres::Row, index: usize) -> StorageResult<Millis> {
    Ok(Millis::clamped(column(row, index)?))
}

fn text(row: &tokio_postgres::Row, index: usize) -> StorageResult<String> {
    dec(column(row, index)?)
}

fn optional_text(row: &tokio_postgres::Row, index: usize) -> StorageResult<Option<String>> {
    column::<Option<String>>(row, index)?.map(dec).transpose()
}

fn number(row: &tokio_postgres::Row, index: usize) -> StorageResult<u64> {
    count(column(row, index)?)
}

/// The owner as the byte store names it.
fn owner_key(owner: &str) -> String {
    let mut key = String::with_capacity(64);
    for byte in Sha256::digest(owner.as_bytes()) {
        let _ = write!(key, "{byte:02x}");
    }
    key
}

/// The owner's next `changeSeq`, or the first of the next `n` (`n` at least 1).
async fn reserve(tx: &mut Tx, owner: &str, n: usize) -> StorageResult<u64> {
    let row = tx
        .one(
            "take a change number",
            "INSERT INTO owner_state AS s (owner_id, change_seq) VALUES ($1, $2) \
             ON CONFLICT (owner_id) DO UPDATE SET change_seq = s.change_seq + EXCLUDED.change_seq \
             RETURNING change_seq - $2 + 1",
            &[(&owner, Type::TEXT), (&bigint(n as u64), Type::INT8)],
        )
        .await?;
    number(&row, 0)
}

async fn stamp(tx: &mut Tx, owner: &str) -> StorageResult<Stamp> {
    Ok(Stamp {
        change_seq: reserve(tx, owner, 1).await?,
        updated_at: tx.now,
    })
}

/// Use renews `lastTouched`, which never goes back.
async fn touch_blob(tx: &mut Tx, owner: &str, sha256: &str) -> StorageResult<()> {
    let n = tx
        .exec(
            "touch a blob",
            "UPDATE blobs SET last_touched = GREATEST(last_touched, $3) \
             WHERE owner_id = $1 AND sha256 = $2",
            &[
                (&owner, Type::TEXT),
                (&sha256, Type::TEXT),
                (&tx.now.get(), Type::INT8),
            ],
        )
        .await?;
    tx.wrote(n)
}

/// A part of a blob as the catalogue names it.
struct Part {
    idx: u64,
    size: u64,
    object: String,
}

async fn parts(tx: &mut Tx, owner: &str, sha256: &str) -> StorageResult<Vec<Part>> {
    let rows = tx
        .query(
            "list the parts",
            "SELECT idx, size, object FROM blob_parts WHERE owner_id = $1 AND sha256 = $2 \
             ORDER BY idx",
            &[(&owner, Type::TEXT), (&sha256, Type::TEXT)],
        )
        .await?;
    rows.iter()
        .map(|row| {
            Ok(Part {
                idx: number(row, 0)?,
                size: number(row, 1)?,
                object: column(row, 2)?,
            })
        })
        .collect()
}

fn byte_error(error: ByteStoreError) -> StorageError {
    StorageError::internal(error.0)
}

impl PostgresStorage {
    fn object(&self, owner: &str, sha256: &str, name: &str) -> ObjectName {
        ObjectName {
            store: self.store_id.clone(),
            owner: owner_key(owner),
            sha256: sha256.into(),
            name: name.into(),
        }
    }

    /// Whether the objects of a complete blob are all there, with their sizes.
    async fn intact(
        &self,
        owner: &str,
        sha256: &str,
        size: u64,
        parts: &[Part],
    ) -> StorageResult<bool> {
        // The rows alone say whether the parts can make up the blob.
        let mut total = 0;
        for (at, part) in parts.iter().enumerate() {
            if part.idx != at as u64 {
                return Ok(false);
            }
            total += part.size;
        }
        if total != size {
            return Ok(false);
        }
        match parts {
            [] => Ok(true),
            // One object is asked for by its name, several by one listing of the blob's.
            [part] => {
                let object = self.object(owner, sha256, &part.object);
                let found = self.bytes.size(&object).await.map_err(byte_error)?;
                Ok(found == Some(part.size))
            }
            _ => {
                let found = self
                    .bytes
                    .sizes(&self.store_id, &owner_key(owner), sha256)
                    .await
                    .map_err(byte_error)?;
                Ok(parts
                    .iter()
                    .all(|part| found.get(&part.object) == Some(&part.size)))
            }
        }
    }
}

/// The first of these (in their order) the catalogue has no complete blob of: `blob_missing`.
/// The byte store is not asked here: its bytes are checked when a blob is committed and read.
async fn require_blobs(tx: &mut Tx, owner: &str, wanted: &BTreeSet<BlobHash>) -> StorageResult<()> {
    if wanted.is_empty() {
        return Ok(());
    }
    let names: Vec<&str> = wanted.iter().map(BlobHash::as_str).collect();
    let rows = tx
        .query(
            "look for blobs",
            "SELECT sha256 FROM blobs WHERE owner_id = $1 AND complete AND sha256 = ANY($2)",
            &[(&owner, Type::TEXT), (&names, Type::TEXT_ARRAY)],
        )
        .await?;
    let complete = rows
        .iter()
        .map(|row| column(row, 0))
        .collect::<StorageResult<HashSet<String>>>()?;
    match names.iter().find(|name| !complete.contains(**name)) {
        Some(missing) => Err(StorageError::blob_missing(missing)),
        None => Ok(()),
    }
}

async fn remove_ref(
    tx: &mut Tx,
    owner: &str,
    sha256: &str,
    kind: &str,
    holder: &str,
) -> StorageResult<()> {
    let n = tx
        .exec(
            "release a blob",
            "DELETE FROM blob_refs WHERE owner_id = $1 AND sha256 = $2 AND ref_kind = $3 \
             AND ref_id_k = name_key($4)",
            &[
                (&owner, Type::TEXT),
                (&sha256, Type::TEXT),
                (&kind, Type::TEXT),
                (&holder, Type::TEXT),
            ],
        )
        .await?;
    tx.wrote(n)?;
    touch_blob(tx, owner, sha256).await
}

/// What each of the holders of one kind holds.
async fn held(
    tx: &mut Tx,
    owner: &str,
    kind: &str,
    holders: &[String],
) -> StorageResult<BTreeMap<String, BTreeSet<String>>> {
    let rows = tx
        .query(
            "read what is held",
            "SELECT ref_id, sha256 FROM blob_refs WHERE owner_id = $1 AND ref_kind = $2 \
             AND ref_id_k IN (SELECT name_key(h) FROM unnest($3::text[]) AS t(h))",
            &[
                (&owner, Type::TEXT),
                (&kind, Type::TEXT),
                (&holders, Type::TEXT_ARRAY),
            ],
        )
        .await?;
    let mut held: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    for row in &rows {
        held.entry(column(row, 0)?)
            .or_default()
            .insert(column(row, 1)?);
    }
    Ok(held)
}

/// Make each holder's references exactly what is wanted. The blobs are checked already.
async fn set_refs(
    tx: &mut Tx,
    owner: &str,
    kind: &str,
    wanted: &[(String, BTreeSet<BlobHash>)],
) -> StorageResult<()> {
    if wanted.is_empty() {
        return Ok(());
    }
    let holders: Vec<String> = wanted.iter().map(|(holder, _)| holder.clone()).collect();
    let mut have = held(tx, owner, kind, &holders).await?;
    for (holder, want) in wanted {
        let have = have.remove(holder).unwrap_or_default();
        for sha256 in &have {
            if !want.iter().any(|w| w.as_str() == sha256) {
                remove_ref(tx, owner, sha256, kind, holder).await?;
            }
        }
        for sha256 in want.iter().filter(|w| !have.contains(w.as_str())) {
            let n = tx
                .exec(
                    "hold a blob",
                    "INSERT INTO blob_refs (owner_id, sha256, ref_kind, ref_id) \
                     VALUES ($1, $2, $3, $4)",
                    &[
                        (&owner, Type::TEXT),
                        (&sha256.as_str(), Type::TEXT),
                        (&kind, Type::TEXT),
                        (&holder.as_str(), Type::TEXT),
                    ],
                )
                .await?;
            tx.wrote(n)?;
        }
    }
    Ok(())
}

/// Release everything the holders hold.
async fn drop_refs(tx: &mut Tx, owner: &str, kind: &str, holders: &[String]) -> StorageResult<()> {
    let have = held(tx, owner, kind, holders).await?;
    for holder in holders {
        for sha256 in have.get(holder).into_iter().flatten() {
            remove_ref(tx, owner, sha256, kind, holder).await?;
        }
    }
    Ok(())
}

fn message_holder(chat_id: &str, msg_id: &str) -> String {
    ref_id(&[chat_id, msg_id])
}

fn not_found(what: impl Into<String>) -> StorageError {
    StorageError::new(ErrorCode::NotFound, what)
}
