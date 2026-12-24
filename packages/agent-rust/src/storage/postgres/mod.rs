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
mod limits;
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
use super::{
    BlobHash, Clock, ErrorCode, Millis, Notifier, SCHEMA_VERSION, Stamp, StorageError,
    StorageResult, ref_id,
};
use conn::{Begin, Mode, Pool, Tx, column};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::fmt::{self, Write};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;
use text::{corrupt, dec};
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
#[derive(Clone, Debug)]
pub struct PostgresOptions {
    /// The schema of the tables (`a-z`, `0-9`, `_`): [`DEFAULT_SCHEMA`].
    pub schema: String,
    /// Connections of the application's role at once, at most (10).
    pub max_connections: usize,
    pub vectors: VectorStorage,
    /// pgvector tables at most (32): one per model and dimension, and past this the vectors of a
    /// new one are kept as bytes. A model's name is whatever an owner's app says it is.
    pub max_vector_tables: usize,
    /// Where the bytes of blobs are kept.
    pub bytes: Arc<dyn ByteStore>,
    /// What rows are stamped with.
    pub clock: Clock,
}

impl PostgresOptions {
    pub fn new(bytes: Arc<dyn ByteStore>) -> Self {
        Self {
            schema: DEFAULT_SCHEMA.into(),
            max_connections: 10,
            vectors: VectorStorage::Auto,
            max_vector_tables: 32,
            bytes,
            clock: Clock::system(),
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
        schema::check_name(schema)?;
        Ok(Self {
            pool: Pool::open(url, 2, "maintenance").await?,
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
    clock: Clock,
    crash: CrashPoint,
    notifier: Notifier,
    maintenance: Option<PostgresMaintenance>,
    /// pgvector's schema, quoted, when vectors go into its tables.
    pgvector: Option<String>,
    /// The vector tables known to be there.
    spaces: Mutex<HashSet<String>>,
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
        let pool = Pool::open(url, options.max_connections, "application").await?;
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
        let pool = Pool::open(url, options.max_connections, "application").await?;
        let maintenance = PostgresMaintenance::connect(maintenance_url, &options.schema).await?;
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
                now: Millis::ZERO,
                knows: None,
            },
        )
        .await?;
        let checked = async {
            let role = schema::check_app_role(&mut tx, &options.schema).await?;
            let row = tx
                .one(
                    "read the schema version",
                    "SELECT value FROM meta WHERE key = 'schema_version'",
                    &[],
                )
                .await?;
            conn::refuse_newer(Some(&column::<String>(&row, 0)?), SCHEMA_VERSION)?;
            let pgvector = match options.vectors {
                VectorStorage::Auto => schema::vector_extension(&mut tx).await?,
                VectorStorage::Bytes => None,
            };
            Ok::<_, StorageError>((role, pgvector))
        }
        .await;
        let (app_role, pgvector) = match checked {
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
            crash: CrashPoint::default(),
            notifier: Notifier::default(),
            maintenance: None,
            pgvector: pgvector.map(|extension| schema::quoted(&extension)),
            spaces: Mutex::default(),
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

    async fn begin(&self, mode: Mode<'_>) -> StorageResult<Tx> {
        self.check_open()?;
        let mut attempt = 0;
        loop {
            let begin = Begin {
                mode,
                schema: &self.schema,
                rows: self.operation(mode),
                now: self.clock.now(),
                knows: Some(SCHEMA_VERSION),
            };
            let pool = match mode {
                Mode::Maintenance => &self.maintenance()?.pool,
                Mode::Read(_) | Mode::Write(_) => &self.pool,
            };
            match Tx::begin(pool, begin).await {
                Ok(tx) => return Ok(tx),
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
            self.notifier.send(tx.notices);
        }
        Some(result)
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
            now: Millis::ZERO,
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
        let found = self
            .bytes
            .sizes(&owner_key(owner), sha256)
            .await
            .map_err(byte_error)?;
        let mut total = 0;
        for (at, part) in parts.iter().enumerate() {
            if part.idx != at as u64 || found.get(&part.object) != Some(&part.size) {
                return Ok(false);
            }
            total += part.size;
        }
        Ok(total == size)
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
