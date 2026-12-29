//! Opening the database, its transactions and what every operation shares. All of it runs on the
//! store's one thread.

use super::super::conformance::{CrashPoint, CrashRows};
use super::super::keys::past_prefix;
use super::super::rows::RefKind;
use super::super::*;
use super::blob_files::BlobFiles;
use super::schema;
use rusqlite::types::{Type, Value as Sql};
use rusqlite::{
    Connection, ErrorCode as SqliteCode, OpenFlags, OptionalExtension, Params, Row,
    TransactionBehavior, params_from_iter,
};
use serde::Deserialize as _;
use serde_json::Value;
use std::collections::{BTreeSet, HashMap};
use std::fs::File;
use std::io::{ErrorKind, Read};
use std::path::{Path, PathBuf};
use std::sync::{PoisonError, RwLock};
use std::time::{Duration, Instant};

/// Closing any descriptor of a file drops every POSIX lock the whole process holds on it, so
/// the database file is opened beside SQLite only while no connection of this process has it:
/// openings and closings share this lock, and the read of the header takes it alone.
pub(super) static OPENINGS: RwLock<()> = RwLock::new(());

/// What a call whose time is up still waits for another process.
const LAST_TRY: Duration = Duration::from_millis(100);

impl From<rusqlite::Error> for StorageError {
    fn from(e: rusqlite::Error) -> Self {
        StorageError::internal(format!("sqlite: {e}"))
    }
}

pub(super) fn io_error(e: std::io::Error) -> StorageError {
    StorageError::internal(format!("a storage file: {e}"))
}

pub(super) fn closed() -> StorageError {
    StorageError::internal("the store is closed")
}

enum State {
    Open(Connection),
    /// A newer release wrote the store: every operation is refused.
    Refused(StorageError),
    Closed,
}

fn open_connection(state: &mut State) -> StorageResult<&mut Connection> {
    match state {
        State::Open(db) => Ok(db),
        State::Refused(why) => Err(why.clone()),
        State::Closed => Err(closed()),
    }
}

/// The store on its thread.
pub(super) struct Core {
    state: State,
    path: PathBuf,
    pub files: BlobFiles,
    busy: Duration,
    clock: Clock,
    crash: CrashPoint,
    notifier: Notifier,
    /// When the call that is being run was made.
    pub made: Instant,
}

/// How long the call may still wait for another process: its busy timeout counts from when it
/// was made, so the calls behind one that waited do not each wait as long again.
fn wait(made: Instant, busy: Duration) -> Duration {
    (made + busy)
        .saturating_duration_since(Instant::now())
        .max(LAST_TRY.min(busy))
}

/// Whether there is a log beside the database: a connection has it open, or one did not close
/// it. Without one the header is the whole truth, and no connection has the file open.
fn has_log(path: &Path) -> StorageResult<bool> {
    // SQLite names them after a link's target.
    let path = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    for suffix in ["-shm", "-wal"] {
        let mut file = path.as_os_str().to_owned();
        file.push(suffix);
        if PathBuf::from(file).try_exists().map_err(io_error)? {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Refuse a newer store that nobody has open from the file's header, before SQLite opens it:
/// nothing of it is touched, not even to make a log beside it.
fn refuse_newer_unopened(path: &Path) -> StorageResult<()> {
    if has_log(path)? {
        return Ok(());
    }
    let _alone = OPENINGS.write().unwrap_or_else(PoisonError::into_inner);
    // Looked at again: an opening that was under way has made its log by now.
    if has_log(path)? {
        return Ok(());
    }
    refuse_newer_header(path)
}

/// The same for a store with a log, which may be open in this process: only SQLite may open it.
/// A reader reads the log too, and never folds it into the file. Under [`OPENINGS`].
fn refuse_newer_logged(path: &Path, busy: Duration) -> StorageResult<()> {
    if !has_log(path)? {
        return Ok(());
    }
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let version = Connection::open_with_flags(path, flags)
        .map_err(StorageError::from)
        .and_then(|db| {
            db.busy_timeout(busy)?;
            schema::user_version(&db)
        });
    match version {
        Ok(v) if v > i64::from(SCHEMA_VERSION) => Err(schema::too_new(v)),
        // What keeps it from being read is met again by the opening, which checks once more.
        _ => Ok(()),
    }
}

/// The version in the file's header, read without SQLite. Only while this process has no
/// connection to the file ([`OPENINGS`]).
fn refuse_newer_header(path: &Path) -> StorageResult<()> {
    let mut file = match File::open(path) {
        Ok(file) => file,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(io_error(e)),
    };
    let mut header = [0u8; 100];
    match file.read_exact(&mut header) {
        Ok(()) => {}
        Err(e) if e.kind() == ErrorKind::UnexpectedEof => return Ok(()),
        Err(e) => return Err(io_error(e)),
    }
    if header[..16] != *b"SQLite format 3\0" {
        return Ok(());
    }
    let version = i32::from_be_bytes([header[60], header[61], header[62], header[63]]);
    if i64::from(version) > i64::from(SCHEMA_VERSION) {
        return Err(schema::too_new(version.into()));
    }
    Ok(())
}

fn connect(path: &Path, busy: Duration) -> StorageResult<Connection> {
    refuse_newer_unopened(path)?;
    // Held until the connection has the file: from then on its log says so.
    let _opening = OPENINGS.read().unwrap_or_else(PoisonError::into_inner);
    refuse_newer_logged(path, busy)?;
    let flags = OpenFlags::SQLITE_OPEN_READ_WRITE
        | OpenFlags::SQLITE_OPEN_CREATE
        | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let mut db = Connection::open_with_flags(path, flags)?;
    // First: everything after may meet another process's lock.
    db.busy_timeout(busy)?;
    // What a delete or an overwrite frees is filled with zeros.
    db.execute_batch("PRAGMA secure_delete = ON")?;
    // A commit is on the disk when it returns, also in WAL mode.
    db.execute_batch("PRAGMA synchronous = FULL")?;
    // Refuse a newer store before WAL mode or any lock: it is left exactly as it was.
    let version = schema::meta_version(&db)?.unwrap_or(0);
    if version > i64::from(SCHEMA_VERSION) {
        return Err(schema::too_new(version));
    }
    // Changing the journal mode does not wait on the busy handler in every case.
    let deadline = Instant::now() + busy;
    loop {
        match db.query_row("PRAGMA journal_mode = WAL", [], |r| r.get::<_, String>(0)) {
            Ok(mode) if mode.eq_ignore_ascii_case("wal") => break,
            Ok(mode) => {
                return Err(StorageError::internal(format!(
                    "the database cannot be put in WAL mode (it stays in {mode} mode)"
                )));
            }
            Err(e)
                if e.sqlite_error_code() == Some(SqliteCode::DatabaseBusy)
                    && Instant::now() < deadline =>
            {
                std::thread::sleep(Duration::from_millis(10));
            }
            Err(e) => return Err(e.into()),
        }
    }
    schema::migrate(&mut db)?;
    Ok(db)
}

impl Core {
    pub fn open(
        path: PathBuf,
        blob_dir: PathBuf,
        busy: Duration,
        clock: Clock,
        crash: CrashPoint,
        notifier: Notifier,
    ) -> StorageResult<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(io_error)?;
        }
        let db = connect(&path, busy)?;
        Ok(Self {
            state: State::Open(db),
            path,
            files: BlobFiles::new(blob_dir),
            busy,
            clock,
            crash,
            notifier,
            made: Instant::now(),
        })
    }

    /// `store.reopen` of the conformance hooks.
    pub fn reopen(&mut self) -> StorageResult<()> {
        self.close();
        self.crash.disarm();
        match connect(&self.path, self.busy) {
            Ok(db) => {
                self.state = State::Open(db);
                Ok(())
            }
            Err(e) => {
                self.state = State::Refused(e.clone());
                Err(e)
            }
        }
    }

    /// Another connection to the file, for the conformance hooks: they work whatever state the
    /// store is in.
    pub fn second_connection(&self) -> StorageResult<Connection> {
        let flags = OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX;
        let db = Connection::open_with_flags(&self.path, flags)?;
        db.busy_timeout(self.busy)?;
        db.execute_batch("PRAGMA secure_delete = ON")?;
        Ok(db)
    }

    /// Empty the write-ahead log, so that what was deleted does not stay in it. Waits for nobody:
    /// `false` means another connection was in the way.
    pub fn truncate_wal(&mut self) -> bool {
        let State::Open(db) = &self.state else {
            return true;
        };
        // A store a newer release migrated is left to it.
        match schema::user_version(db) {
            Ok(v) if v > i64::from(SCHEMA_VERSION) => return true,
            Ok(_) => {}
            Err(_) => return false,
        }
        if db.busy_timeout(Duration::ZERO).is_err() {
            return false;
        }
        let busy = db.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| {
            r.get::<_, i64>(0)
        });
        let restored = db.busy_timeout(self.busy);
        restored.is_ok() && matches!(busy, Ok(0))
    }

    pub fn close(&mut self) {
        self.truncate_wal();
        self.leave(State::Closed);
    }

    /// Let the connection go. The last one removes `-shm` while it still holds its locks.
    fn leave(&mut self, state: State) {
        let _closing = OPENINGS.read().unwrap_or_else(PoisonError::into_inner);
        self.state = state;
    }

    /// One reading transaction: a snapshot, and never the write lock.
    pub fn read<T>(
        &mut self,
        f: impl FnOnce(&Connection, &BlobFiles) -> StorageResult<T>,
    ) -> StorageResult<T> {
        let db = open_connection(&mut self.state)?;
        db.busy_timeout(wait(self.made, self.busy))?;
        let tx = db.transaction()?;
        let value = f(&tx, &self.files)?;
        tx.commit()?;
        Ok(value)
    }

    /// One writing operation: `BEGIN IMMEDIATE`, so a second writer waits at the start and not
    /// half way. Notices go out once it has committed; a failure rolls everything back.
    pub fn write<T>(
        &mut self,
        f: impl FnOnce(&mut Tx<'_>) -> StorageResult<T>,
    ) -> StorageResult<T> {
        let rows = self.crash.operation();
        let db = open_connection(&mut self.state)?;
        db.busy_timeout(wait(self.made, self.busy))?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        // Another process may have migrated the store since it was opened.
        let version = schema::user_version(&tx)?;
        if version > i64::from(SCHEMA_VERSION) {
            drop(tx);
            let why = schema::too_new(version);
            self.leave(State::Refused(why.clone()));
            return Err(why);
        }
        let mut operation = Tx {
            db: &tx,
            files: &self.files,
            rows,
            notices: Vec::new(),
            now: self.clock.now(),
            sweep: None,
        };
        let result = f(&mut operation);
        let Tx {
            rows,
            notices,
            sweep,
            ..
        } = operation;
        self.crash.finish(&rows);
        let value = result?;
        tx.commit()?;
        if rows.written() > 0 {
            self.notifier.send(notices);
        }
        if let Some(owner) = sweep {
            self.sweep_orphans(&owner);
        }
        Ok(value)
    }

    /// Remove the directories of blobs that have no row (a crash between the files and the
    /// commit, a collection's leftovers) and temporary files. Never fails: what stays is met again
    /// by the next collection.
    fn sweep_orphans(&mut self, owner: &str) {
        for sha256 in self.files.blobs_of(owner) {
            let _ = self.sweep_one(owner, &sha256);
        }
    }

    fn sweep_one(&mut self, owner: &str, sha256: &str) -> StorageResult<()> {
        let db = open_connection(&mut self.state)?;
        // Under the write lock: no upload of this blob is between its files and its row.
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        if schema::user_version(&tx)? > i64::from(SCHEMA_VERSION) {
            return Ok(());
        }
        let row = tx
            .query_row(
                "SELECT 1 FROM blobs WHERE owner_id = ?1 AND sha256 = ?2",
                [owner, sha256],
                |_| Ok(()),
            )
            .optional()?;
        if row.is_none() {
            self.files.delete_blob(owner, sha256)?;
        } else {
            self.files.remove_temps(owner, sha256)?;
        }
        tx.commit()?;
        Ok(())
    }
}

/// A table whose deleted rows stay as tombstones.
pub(super) struct Synced {
    pub table: &'static str,
    /// The primary key; `owner_id` first.
    pub key: &'static [&'static str],
    /// The `SET` of a tombstone: every column but the key and the sync fields, empty.
    pub blank: &'static str,
    /// True where a tombstone still holds something.
    pub held: &'static str,
}

pub(super) const CHATS: Synced = Synced {
    table: "chats",
    key: &["owner_id", "id"],
    blank: "title = '', created_at = 0, content_at = 0, usage_json = NULL, source = NULL",
    held: "title <> '' OR created_at <> 0 OR content_at <> 0 OR usage_json IS NOT NULL \
           OR source IS NOT NULL",
};
pub(super) const MESSAGES: Synced = Synced {
    table: "messages",
    key: &["owner_id", "chat_id", "msg_id"],
    blank: "ord = 0, json = 'null'",
    held: "ord <> 0 OR json <> 'null'",
};
pub(super) const RUNS: Synced = Synced {
    table: "runs",
    key: &["owner_id", "run_id"],
    blank: "session_id = NULL, status = '', resumable = 0, snapshot_json = 'null'",
    held: "session_id IS NOT NULL OR status <> '' OR resumable <> 0 OR snapshot_json <> 'null'",
};
pub(super) const FILES: Synced = Synced {
    table: "files",
    key: &["owner_id", "ns", "path"],
    blank: "size = 0, mime = NULL, encoding = 'utf8', sha256 = NULL, inline = x''",
    held: "size <> 0 OR mime IS NOT NULL OR encoding <> 'utf8' OR sha256 IS NOT NULL \
           OR inline IS NOT x''",
};
pub(super) const SKILLS: Synced = record_table("skills");
pub(super) const LESSONS: Synced = record_table("lessons");
pub(super) const MEMORY_FACTS: Synced = record_table("memory_facts");
pub(super) const KV: Synced = Synced {
    table: "kv",
    key: &["owner_id", "ns", "key"],
    blank: "json = 'null'",
    held: "json <> 'null'",
};

const fn record_table(table: &'static str) -> Synced {
    Synced {
        table,
        key: &["owner_id", "id"],
        blank: "json = 'null'",
        held: "json <> 'null'",
    }
}

/// The synced tables, in the order the scrub and the purge walk them.
pub(super) const SYNCED: [&Synced; 8] = [
    &CHATS,
    &MESSAGES,
    &RUNS,
    &FILES,
    &SKILLS,
    &LESSONS,
    &MEMORY_FACTS,
    &KV,
];

impl Synced {
    /// `key1 = ? AND key2 = ? ...`
    pub fn by_key(&self) -> String {
        self.key
            .iter()
            .map(|column| format!("{column} = ?"))
            .collect::<Vec<_>>()
            .join(" AND ")
    }
}

/// A value as its column's text. Its depth is the operation's to check (`checks::json`).
pub(super) fn to_text(value: &Value) -> StorageResult<String> {
    serde_json::to_string(value).map_err(|e| StorageError::internal(e.to_string()))
}

/// A column of JSON text.
pub(super) fn json_at(row: &Row<'_>, i: usize) -> rusqlite::Result<Value> {
    let text: String = row.get(i)?;
    parse(&text)
        .or_else(|e| parse(&without_lone_surrogates(&text)).map_err(|_| e))
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(i, Type::Text, Box::new(e)))
}

/// JSON nested up to [`checks::MAX_DEPTH`], past `serde_json`'s own limit of 127.
fn parse(text: &str) -> serde_json::Result<Value> {
    // Parsing goes down a level of the stack for each level of the text.
    if deeper_than(text, checks::MAX_DEPTH) {
        return Err(serde::de::Error::custom("nested too deep to be read"));
    }
    let mut parser = serde_json::Deserializer::from_str(text);
    parser.disable_recursion_limit();
    let value = Value::deserialize(&mut parser)?;
    parser.end()?;
    Ok(value)
}

/// Whether arrays and objects open more than `max` levels deep, outside the text's strings.
fn deeper_than(text: &str, max: usize) -> bool {
    let (mut depth, mut in_string, mut escaped) = (0usize, false, false);
    for byte in text.bytes() {
        match byte {
            _ if escaped => escaped = false,
            b'\\' if in_string => escaped = true,
            b'"' => in_string = !in_string,
            b'[' | b'{' if !in_string => {
                depth += 1;
                if depth > max {
                    return true;
                }
            }
            b']' | b'}' if !in_string => depth = depth.saturating_sub(1),
            _ => {}
        }
    }
    false
}

/// JSON text with each escape of half a surrogate pair as that of U+FFFD. Dart and JavaScript
/// write such escapes (a string cut inside an emoji); a Rust string cannot hold what they stand
/// for, and one of them would fail every list with its row.
fn without_lone_surrogates(text: &str) -> String {
    let bytes = text.as_bytes();
    // The unit of the `\uXXXX` at `at`, if one is there.
    let unit = |at: usize| -> Option<u16> {
        let digits = bytes.get(at..at + 6)?.strip_prefix(b"\\u")?;
        u16::from_str_radix(std::str::from_utf8(digits).ok()?, 16).ok()
    };
    let mut out = bytes.to_vec();
    let mut at = 0;
    while at < bytes.len() {
        // A backslash is only ever inside a string, where it starts an escape.
        if bytes[at] != b'\\' {
            at += 1;
            continue;
        }
        match unit(at) {
            Some(0xd800..=0xdbff) if matches!(unit(at + 6), Some(0xdc00..=0xdfff)) => at += 12,
            Some(0xd800..=0xdfff) => {
                out[at..at + 6].copy_from_slice(b"\\ufffd");
                at += 6;
            }
            Some(_) => at += 6,
            // `\\`, `\"` and the like: the second character starts nothing.
            None => at += 2,
        }
    }
    String::from_utf8(out).unwrap_or_else(|_| text.to_string())
}

/// A time column.
pub(super) fn millis_at(row: &Row<'_>, i: usize) -> rusqlite::Result<Millis> {
    row.get(i).map(Millis::clamped)
}

/// A count or a number that is never negative.
pub(super) fn number_at(row: &Row<'_>, i: usize) -> rusqlite::Result<u64> {
    let n: i64 = row.get(i)?;
    u64::try_from(n).map_err(|_| rusqlite::Error::IntegralValueOutOfRange(i, n))
}

/// A number as SQLite holds it.
pub(super) fn integer(what: &str, n: u64) -> StorageResult<i64> {
    i64::try_from(n).map_err(|_| StorageError::invalid(format!("{what} is too large")))
}

/// Every row a statement answers.
pub(super) fn all<T>(
    db: &Connection,
    sql: &str,
    params: impl Params,
    map: impl FnMut(&Row<'_>) -> rusqlite::Result<T>,
) -> StorageResult<Vec<T>> {
    let mut statement = db.prepare_cached(sql)?;
    let rows = statement.query_map(params, map)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// The first row a statement answers, if it answers one.
pub(super) fn one<T>(
    db: &Connection,
    sql: &str,
    params: impl Params,
    map: impl FnOnce(&Row<'_>) -> rusqlite::Result<T>,
) -> StorageResult<Option<T>> {
    let mut statement = db.prepare_cached(sql)?;
    Ok(statement.query_row(params, map).optional()?)
}

/// A list's query: the conditions that select its rows, then where the page starts.
pub(super) struct Query {
    sql: String,
    params: Vec<Sql>,
}

impl Query {
    /// `select` ends with a `WHERE` condition; `params` are the ones it takes, in order.
    pub fn new(select: &str, params: Vec<Sql>) -> Self {
        Self {
            sql: select.into(),
            params,
        }
    }

    pub fn and(&mut self, condition: &str, params: impl IntoIterator<Item = Sql>) {
        self.sql.push_str(" AND ");
        self.sql.push_str(condition);
        self.params.extend(params);
    }

    /// The rows in `order`, one more than the page holds: it says whether another page is left.
    pub fn page<T>(
        mut self,
        db: &Connection,
        order: &str,
        limit: Limit,
        map: impl FnMut(&Row<'_>) -> rusqlite::Result<T>,
    ) -> StorageResult<Vec<T>> {
        self.sql.push_str(" ORDER BY ");
        self.sql.push_str(order);
        self.sql.push_str(" LIMIT ?");
        self.params.push(Sql::Integer(i64::from(limit.get()) + 1));
        all(db, &self.sql, params_from_iter(self.params), map)
    }
}

pub(super) fn text(s: &str) -> Sql {
    Sql::Text(s.to_string())
}

/// The rows whose column starts with `prefix`, as a range in code point order (never `LIKE`).
pub(super) fn prefixed(query: &mut Query, column: &str, prefix: &str) {
    if prefix.is_empty() {
        return;
    }
    query.and(&format!("{column} >= ?"), [text(prefix)]);
    if let Some(upper) = past_prefix(prefix) {
        query.and(&format!("{column} < ?"), [Sql::Text(upper)]);
    }
}

/// One writing transaction.
pub(super) struct Tx<'a> {
    pub db: &'a Connection,
    pub files: &'a BlobFiles,
    pub rows: CrashRows,
    pub notices: Vec<Notice>,
    pub now: Millis,
    /// Sweep this owner's blob directories once the transaction has committed.
    pub sweep: Option<String>,
}

impl Tx<'_> {
    /// Write one row of a table of the model, counted.
    pub fn write_row(&mut self, sql: &str, params: impl Params) -> StorageResult<()> {
        self.rows.row()?;
        self.db.prepare_cached(sql)?.execute(params)?;
        Ok(())
    }

    /// The owner's next `changeSeq`, and now.
    pub fn stamp(&mut self, owner: &str) -> StorageResult<Stamp> {
        let change_seq = self
            .db
            .prepare_cached(
                "INSERT INTO owner_state (owner_id, change_seq) VALUES (?1, 1) \
                 ON CONFLICT (owner_id) DO UPDATE SET change_seq = change_seq + 1 \
                 RETURNING change_seq",
            )?
            .query_row([owner], |r| number_at(r, 0))?;
        Ok(Stamp {
            change_seq,
            updated_at: self.now,
        })
    }

    pub fn notice(&mut self, kind: NoticeKind, op: NoticeOp, key: &str) {
        self.notices.push(Notice::new(kind, op, key));
    }

    /// Mark a live row deleted and blank it, in one write.
    pub fn tombstone(&mut self, table: &Synced, key: &[&str]) -> StorageResult<()> {
        let stamp = self.stamp(key[0])?;
        let sql = format!(
            "UPDATE {} SET {}, change_seq = ?, updated_at = ?, deleted_at = ? WHERE {}",
            table.table,
            table.blank,
            table.by_key()
        );
        let mut params = vec![
            Sql::Integer(integer("changeSeq", stamp.change_seq)?),
            Sql::Integer(stamp.updated_at.get()),
            Sql::Integer(stamp.updated_at.get()),
        ];
        params.extend(key.iter().map(|k| text(k)));
        self.write_row(&sql, params_from_iter(params))
    }

    /// The column `legacy_key` of the row with this key, live or a tombstone.
    pub fn legacy_of(&self, table: &Synced, key: &[&str]) -> StorageResult<Option<String>> {
        let sql = format!(
            "SELECT legacy_key FROM {} WHERE {}",
            table.table,
            table.by_key()
        );
        Ok(one(self.db, &sql, params_from_iter(key), |r| {
            r.get::<_, Option<String>>(0)
        })?
        .flatten())
    }

    /// Whether the row with this key is there and not a tombstone.
    pub fn is_live(&self, table: &Synced, key: &[&str]) -> StorageResult<bool> {
        let sql = format!(
            "SELECT 1 FROM {} WHERE {} AND deleted_at IS NULL",
            table.table,
            table.by_key()
        );
        Ok(one(self.db, &sql, params_from_iter(key), |_| Ok(()))?.is_some())
    }

    pub fn touch_blob(&mut self, owner: &str, sha256: &str) -> StorageResult<()> {
        let there = one(
            self.db,
            "SELECT 1 FROM blobs WHERE owner_id = ?1 AND sha256 = ?2",
            [owner, sha256],
            |_| Ok(()),
        )?;
        if there.is_none() {
            return Ok(());
        }
        // `lastTouched` never goes back.
        self.write_row(
            "UPDATE blobs SET last_touched = MAX(last_touched, ?3) \
             WHERE owner_id = ?1 AND sha256 = ?2",
            rusqlite::params![owner, sha256, self.now.get()],
        )
    }

    /// The blobs a holder has now, in order.
    pub fn holder_refs(
        &self,
        owner: &str,
        kind: RefKind,
        holder: &str,
    ) -> StorageResult<Vec<String>> {
        holder_refs(self.db, owner, kind, holder)
    }

    fn remove_ref(
        &mut self,
        owner: &str,
        sha256: &str,
        kind: RefKind,
        holder: &str,
    ) -> StorageResult<()> {
        self.write_row(
            "DELETE FROM blob_refs \
             WHERE owner_id = ?1 AND sha256 = ?2 AND ref_kind = ?3 AND ref_id = ?4",
            [owner, sha256, ref_kind(kind), holder],
        )?;
        self.touch_blob(owner, sha256)
    }

    /// Make the holder's references exactly `want`, each a complete blob.
    pub fn set_refs(
        &mut self,
        owner: &str,
        kind: RefKind,
        holder: &str,
        want: &BTreeSet<BlobHash>,
    ) -> StorageResult<()> {
        let have = self.holder_refs(owner, kind, holder)?;
        self.replace_refs(owner, kind, holder, &have.into_iter().collect(), want)
    }

    /// [`set_refs`](Self::set_refs) of a holder whose references `have` were read already.
    pub fn replace_refs(
        &mut self,
        owner: &str,
        kind: RefKind,
        holder: &str,
        have: &BTreeSet<String>,
        want: &BTreeSet<BlobHash>,
    ) -> StorageResult<()> {
        for sha256 in want {
            if complete_blob(self.db, self.files, owner, sha256.as_str())?.is_none() {
                return Err(StorageError::blob_missing(sha256.as_str()));
            }
        }
        for sha256 in have {
            if !want.iter().any(|w| w.as_str() == sha256) {
                self.remove_ref(owner, sha256, kind, holder)?;
            }
        }
        for sha256 in want {
            if !have.contains(sha256.as_str()) {
                self.write_row(
                    "INSERT INTO blob_refs (owner_id, sha256, ref_kind, ref_id) \
                     VALUES (?1, ?2, ?3, ?4)",
                    [owner, sha256.as_str(), ref_kind(kind), holder],
                )?;
            }
        }
        Ok(())
    }

    pub fn drop_refs(&mut self, owner: &str, kind: RefKind, holder: &str) -> StorageResult<()> {
        let have = self.holder_refs(owner, kind, holder)?;
        self.release_refs(owner, kind, holder, &have.into_iter().collect())
    }

    /// [`drop_refs`](Self::drop_refs) of a holder whose references `have` were read already.
    pub fn release_refs(
        &mut self,
        owner: &str,
        kind: RefKind,
        holder: &str,
        have: &BTreeSet<String>,
    ) -> StorageResult<()> {
        for sha256 in have {
            self.remove_ref(owner, sha256, kind, holder)?;
        }
        Ok(())
    }
}

/// What each message of a chat holds, by its holder name, in one walk of the owner's references:
/// `blob_refs` has no index by holder, so asking for each message walks them all again.
pub(super) fn chat_refs(
    db: &Connection,
    owner: &str,
    chat_id: &str,
) -> StorageResult<HashMap<String, BTreeSet<String>>> {
    // The holder names of the chat are those that start with its id and `/`; `0` follows `/`.
    let from = ref_id(&[chat_id, ""]);
    let to = format!("{}0", ref_id(&[chat_id]));
    let rows: Vec<(String, String)> = all(
        db,
        "SELECT ref_id, sha256 FROM blob_refs \
         WHERE owner_id = ?1 AND ref_kind = ?2 AND ref_id >= ?3 AND ref_id < ?4",
        [owner, ref_kind(RefKind::Message), &from, &to],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let mut held: HashMap<String, BTreeSet<String>> = HashMap::new();
    for (holder, sha256) in rows {
        held.entry(holder).or_default().insert(sha256);
    }
    Ok(held)
}

pub(super) fn ref_kind(kind: RefKind) -> &'static str {
    match kind {
        RefKind::File => "file",
        RefKind::Message => "message",
    }
}

pub(super) fn holder_refs(
    db: &Connection,
    owner: &str,
    kind: RefKind,
    holder: &str,
) -> StorageResult<Vec<String>> {
    all(
        db,
        "SELECT sha256 FROM blob_refs \
         WHERE owner_id = ?1 AND ref_kind = ?2 AND ref_id = ?3 ORDER BY sha256",
        [owner, ref_kind(kind), holder],
        |r| r.get(0),
    )
}

/// The size of a blob that is complete AND whose files are all there.
pub(super) fn complete_blob(
    db: &Connection,
    files: &BlobFiles,
    owner: &str,
    sha256: &str,
) -> StorageResult<Option<u64>> {
    let size = one(
        db,
        "SELECT size FROM blobs WHERE owner_id = ?1 AND sha256 = ?2 AND complete = 1",
        [owner, sha256],
        |r| number_at(r, 0),
    )?;
    Ok(match size {
        Some(size) if files.intact(owner, sha256, size)? => Some(size),
        _ => None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What no other program can see of the store's own connection.
    #[test]
    fn guard_a_connection_keeps_its_settings() {
        let dir = std::env::temp_dir().join(format!("dudko-db-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let db = connect(&dir.join("store.db"), Duration::from_millis(1234)).unwrap();
        let pragma = |name: &str| -> i64 {
            db.query_row(&format!("PRAGMA {name}"), [], |r| r.get(0))
                .unwrap()
        };
        assert_eq!(pragma("secure_delete"), 1);
        assert_eq!(pragma("synchronous"), 2);
        assert_eq!(pragma("busy_timeout"), 1234);
        drop(db);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn half_a_surrogate_pair_is_read_as_the_replacement_character() {
        for (stored, read) in [
            (r#""cut \ud83d""#, "cut \u{fffd}"),
            (r#""\udc00 tail""#, "\u{fffd} tail"),
            (r#""\ud83d\ud83d\ude00""#, "\u{fffd}\u{1f600}"),
            (r#""\ud83d\ude00 \u00e9""#, "\u{1f600} \u{e9}"),
            // Escaped backslashes before the same letters are text, not an escape.
            (r#""\\ud83d""#, "\\ud83d"),
            (r#""\\\ud83d""#, "\\\u{fffd}"),
            (r#""\"\ud800""#, "\"\u{fffd}"),
        ] {
            let got: String = serde_json::from_str(&without_lone_surrogates(stored)).unwrap();
            assert_eq!(got, read, "{stored}");
        }
        // What is no JSON stays none, without a panic.
        for text in ["\\", "\"\\", "\"\\u", "\"\\ud8", "\"\\\u{e9}"] {
            assert!(serde_json::from_str::<Value>(&without_lone_surrogates(text)).is_err());
        }
    }

    /// An upload in another process is between its files and its row while it holds the write
    /// lock: a sweep that did not take it would delete the files.
    #[test]
    fn guard_a_sweep_takes_the_write_lock() {
        let dir = std::env::temp_dir().join(format!("dudko-sweep-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut core = Core::open(
            dir.join("store.db"),
            dir.join("blobs"),
            Duration::from_millis(50),
            Clock::system(),
            CrashPoint::default(),
            Notifier::default(),
        )
        .unwrap();
        let sha256 = "ab".repeat(32);
        let other = Connection::open(dir.join("store.db")).unwrap();
        other.execute_batch("BEGIN IMMEDIATE").unwrap();
        core.files
            .write_part("local", &sha256, 0, b"upload")
            .unwrap();
        assert!(core.sweep_one("local", &sha256).is_err());
        assert_eq!(core.files.parts("local", &sha256).unwrap().len(), 1);
        drop(other);
        drop(core);
        std::fs::remove_dir_all(dir).unwrap();
    }

    /// Parsing recurses: a text far deeper than any store takes is turned away before it.
    #[test]
    fn guard_a_text_too_deep_is_not_parsed() {
        let nested = |depth| format!("{}{}", "[".repeat(depth), "]".repeat(depth));
        assert!(parse(&nested(checks::MAX_DEPTH + 1)).is_err());
        assert!(parse(&nested(1_000_000)).is_err());
        // Brackets in a string are text, and an escaped quote does not end it.
        let text = format!(r#"["\"{}"]"#, "[".repeat(checks::MAX_DEPTH));
        assert!(parse(&text).is_ok());
        assert!(parse("[] []").is_err());
    }
}

#[cfg(test)]
mod openings {
    use super::*;
    use std::sync::mpsc;

    const BUSY: Duration = Duration::from_secs(5);

    fn run<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> mpsc::Receiver<T> {
        let (done, waiting) = mpsc::channel();
        std::thread::spawn(move || done.send(f()));
        waiting
    }

    /// A store made and closed, so that it has no log.
    fn made() -> (PathBuf, PathBuf) {
        let dir = std::env::temp_dir().join(format!("dudko-openings-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("store.db");
        drop(connect(&path, BUSY).unwrap());
        assert!(!has_log(&path).unwrap());
        (dir, path)
    }

    fn still_waiting<T>(it: &mpsc::Receiver<T>) -> bool {
        it.recv_timeout(Duration::from_millis(200)).is_err()
    }

    /// The reader of the header, and the openings and closings of this process, keep out of each
    /// other's way.
    #[test]
    fn guard_the_header_is_read_alone_and_openings_and_closings_wait_for_it() {
        let (dir, path) = made();
        // An opening is under way: the header waits.
        let opening = OPENINGS.read().unwrap();
        let read = {
            let path = path.clone();
            run(move || refuse_newer_unopened(&path))
        };
        assert!(still_waiting(&read));
        drop(opening);
        read.recv_timeout(BUSY).unwrap().unwrap();

        // The header is being read: an opening waits, and so does a closing.
        let mut first = Core::open(
            path.clone(),
            dir.join("blobs"),
            BUSY,
            Clock::system(),
            CrashPoint::default(),
            Notifier::default(),
        )
        .unwrap();
        let reading = OPENINGS.write().unwrap();
        let second = {
            let path = path.clone();
            run(move || connect(&path, BUSY).map(drop))
        };
        assert!(still_waiting(&second));
        let closing = run(move || first.close());
        assert!(still_waiting(&closing));
        drop(reading);
        second.recv_timeout(BUSY).unwrap().unwrap();
        closing.recv_timeout(BUSY).unwrap();
        std::fs::remove_dir_all(dir).unwrap();
    }

    /// An opening that finishes while the header waits its turn: the header is left alone, or its
    /// reader would take the new connection's locks.
    #[cfg(target_os = "linux")]
    #[test]
    fn guard_an_opening_made_while_the_header_waits_keeps_its_lock() {
        use std::os::unix::fs::MetadataExt;

        let (dir, path) = made();
        let file = std::fs::metadata(&path).unwrap();
        // By descriptor: `/proc/locks` is read in parts, and a lock let go meanwhile on any file
        // can hide one that is held.
        let locked = || {
            std::fs::read_dir("/proc/self/fd")
                .unwrap()
                .flatten()
                .filter(|fd| {
                    std::fs::metadata(fd.path())
                        .is_ok_and(|open| (open.dev(), open.ino()) == (file.dev(), file.ino()))
                })
                .filter_map(|fd| {
                    let info = Path::new("/proc/self/fdinfo").join(fd.file_name());
                    std::fs::read_to_string(info).ok()
                })
                .any(|info| info.lines().any(|line| line.starts_with("lock:")))
        };
        let opening = OPENINGS.read().unwrap();
        let read = {
            let path = path.clone();
            run(move || refuse_newer_unopened(&path))
        };
        assert!(still_waiting(&read));
        let db = Connection::open(&path).unwrap();
        schema::user_version(&db).unwrap();
        assert!(locked());
        drop(opening);
        read.recv_timeout(BUSY).unwrap().unwrap();
        assert!(locked());
        drop(db);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn guard_a_call_waits_from_when_it_was_made_and_at_least_a_moment() {
        let long_ago = Instant::now() - Duration::from_secs(60);
        assert_eq!(wait(long_ago, BUSY), LAST_TRY);
        assert_eq!(wait(long_ago, Duration::from_millis(7)).as_millis(), 7);
        assert_eq!(wait(long_ago, Duration::ZERO), Duration::ZERO);
        assert!(wait(Instant::now(), BUSY) > BUSY / 2);
    }
}
