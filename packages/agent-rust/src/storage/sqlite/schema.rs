//! The tables of schema version 1 and the migrator. The statements are the Dart store's
//! (`packages/agent-store-sqlite-dart`, `lib/src/schema.dart`) character for character, so that
//! one file opens in both; `tests/storage_sqlite.rs` compares the two texts. A change of schema is
//! a NEW version with its step here and there, never an edit of these.

use super::super::error::{ErrorCode, StorageError, StorageResult};
use super::super::types::SCHEMA_VERSION;
use rusqlite::{Connection, OptionalExtension, Transaction, TransactionBehavior};

pub(super) const SCHEMA_V1: &[&str] = &[
    r#"CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT"#,
    r#"CREATE TABLE owner_state (
  owner_id      TEXT    NOT NULL PRIMARY KEY,
  change_seq    INTEGER NOT NULL,
  vectors_model TEXT
) STRICT"#,
    r#"CREATE TABLE chats (
  owner_id   TEXT    NOT NULL,
  id         TEXT    NOT NULL,
  title      TEXT    NOT NULL,
  created_at INTEGER NOT NULL,
  content_at INTEGER NOT NULL,
  usage_json TEXT,
  source     TEXT,
  legacy_key TEXT,
  change_seq INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  PRIMARY KEY (owner_id, id)
) STRICT"#,
    r#"CREATE INDEX chats_recent
  ON chats (owner_id, content_at DESC, created_at DESC, id)
  WHERE deleted_at IS NULL"#,
    r#"CREATE TABLE messages (
  owner_id   TEXT    NOT NULL,
  chat_id    TEXT    NOT NULL,
  msg_id     TEXT    NOT NULL,
  ord        REAL    NOT NULL,
  json       TEXT    NOT NULL,
  legacy_key TEXT,
  change_seq INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  PRIMARY KEY (owner_id, chat_id, msg_id)
) STRICT"#,
    r#"CREATE INDEX messages_order
  ON messages (owner_id, chat_id, ord, msg_id)
  WHERE deleted_at IS NULL"#,
    r#"CREATE TABLE session_messages (
  owner_id   TEXT    NOT NULL,
  session_id TEXT    NOT NULL,
  seq        INTEGER NOT NULL,
  json       TEXT    NOT NULL,
  PRIMARY KEY (owner_id, session_id, seq)
) STRICT"#,
    r#"CREATE TABLE runs (
  owner_id      TEXT    NOT NULL,
  run_id        TEXT    NOT NULL,
  session_id    TEXT,
  status        TEXT    NOT NULL,
  resumable     INTEGER NOT NULL,
  snapshot_json TEXT    NOT NULL,
  legacy_key    TEXT,
  change_seq    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  deleted_at    INTEGER,
  PRIMARY KEY (owner_id, run_id)
) STRICT"#,
    r#"CREATE INDEX runs_resumable
  ON runs (owner_id, updated_at DESC, run_id)
  WHERE resumable = 1 AND deleted_at IS NULL"#,
    r#"CREATE TABLE run_journal (
  owner_id TEXT    NOT NULL,
  run_id   TEXT    NOT NULL,
  entry_id TEXT    NOT NULL,
  n        INTEGER NOT NULL,
  json     TEXT    NOT NULL,
  PRIMARY KEY (owner_id, run_id, entry_id)
) STRICT"#,
    r#"CREATE UNIQUE INDEX run_journal_n ON run_journal (owner_id, run_id, n)"#,
    r#"CREATE TABLE files (
  owner_id   TEXT    NOT NULL,
  ns         TEXT    NOT NULL,
  path       TEXT    NOT NULL,
  size       INTEGER NOT NULL,
  mime       TEXT,
  encoding   TEXT    NOT NULL,
  sha256     TEXT,
  inline     BLOB,
  legacy_key TEXT,
  change_seq INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  PRIMARY KEY (owner_id, ns, path),
  CHECK ((sha256 IS NULL) <> (inline IS NULL))
) STRICT"#,
    r#"CREATE TABLE blobs (
  owner_id     TEXT    NOT NULL,
  sha256       TEXT    NOT NULL,
  size         INTEGER NOT NULL,
  complete     INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL,
  last_touched INTEGER NOT NULL,
  PRIMARY KEY (owner_id, sha256)
) STRICT"#,
    r#"CREATE TABLE blob_refs (
  owner_id TEXT NOT NULL,
  sha256   TEXT NOT NULL,
  ref_kind TEXT NOT NULL,
  ref_id   TEXT NOT NULL,
  PRIMARY KEY (owner_id, sha256, ref_kind, ref_id)
) STRICT"#,
    r#"CREATE TABLE skills (
  owner_id   TEXT    NOT NULL,
  id         TEXT    NOT NULL,
  json       TEXT    NOT NULL,
  legacy_key TEXT,
  change_seq INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  PRIMARY KEY (owner_id, id)
) STRICT"#,
    r#"CREATE TABLE lessons (
  owner_id   TEXT    NOT NULL,
  id         TEXT    NOT NULL,
  json       TEXT    NOT NULL,
  legacy_key TEXT,
  change_seq INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  PRIMARY KEY (owner_id, id)
) STRICT"#,
    r#"CREATE TABLE memory_facts (
  owner_id   TEXT    NOT NULL,
  id         TEXT    NOT NULL,
  json       TEXT    NOT NULL,
  legacy_key TEXT,
  change_seq INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  PRIMARY KEY (owner_id, id)
) STRICT"#,
    r#"CREATE TABLE kv (
  owner_id   TEXT    NOT NULL,
  ns         TEXT    NOT NULL,
  key        TEXT    NOT NULL,
  json       TEXT    NOT NULL,
  legacy_key TEXT,
  change_seq INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  PRIMARY KEY (owner_id, ns, key)
) STRICT"#,
    r#"CREATE TABLE search_docs (
  owner_id TEXT NOT NULL,
  key      TEXT NOT NULL,
  kind     TEXT NOT NULL,
  stamp    TEXT NOT NULL,
  PRIMARY KEY (owner_id, key)
) STRICT"#,
    r#"CREATE TABLE search_chunks (
  owner_id  TEXT    NOT NULL,
  doc       TEXT    NOT NULL,
  n         INTEGER NOT NULL,
  text      TEXT    NOT NULL,
  terms     TEXT    NOT NULL,
  text_hash TEXT    NOT NULL,
  PRIMARY KEY (owner_id, doc, n)
) STRICT"#,
    r#"CREATE TABLE vectors (
  owner_id  TEXT    NOT NULL,
  model     TEXT    NOT NULL,
  text_hash TEXT    NOT NULL,
  dim       INTEGER NOT NULL,
  vec       BLOB    NOT NULL,
  PRIMARY KEY (owner_id, model, text_hash)
) STRICT"#,
    r#"CREATE TABLE import_state (
  store    TEXT    NOT NULL PRIMARY KEY,
  last_key TEXT,
  done     INTEGER NOT NULL DEFAULT 0
) STRICT"#,
];

/// The statements that take a store from one version to the next: `STEPS[0]` from 1 to 2.
/// Version 1 is the creation of a store, not a step.
const STEPS: &[&[&str]] = &[];

pub(super) fn too_new(found: i64) -> StorageError {
    StorageError::new(
        ErrorCode::SchemaTooNew,
        format!("the store is at schema version {found}; this code knows up to {SCHEMA_VERSION}"),
    )
}

/// The version SQLite's header carries (`PRAGMA user_version`).
pub(super) fn user_version(db: &Connection) -> StorageResult<i64> {
    Ok(db.query_row("PRAGMA user_version", [], |r| r.get(0))?)
}

fn has_table(db: &Connection, name: &str) -> StorageResult<bool> {
    let found = db
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1",
            [name],
            |_| Ok(()),
        )
        .optional()?;
    Ok(found.is_some())
}

/// `meta.schema_version`, if the database has it.
pub(super) fn meta_version(db: &Connection) -> StorageResult<Option<i64>> {
    if !has_table(db, "meta")? {
        return Ok(None);
    }
    let text: Option<String> = db
        .query_row(
            "SELECT value FROM meta WHERE key = 'schema_version'",
            [],
            |r| r.get(0),
        )
        .optional()?;
    text.map(|t| {
        t.parse()
            .map_err(|_| StorageError::internal(format!("meta.schema_version is {t:?}")))
    })
    .transpose()
}

/// No table has a row.
fn holds_nothing(db: &Connection) -> StorageResult<bool> {
    let mut names = db.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    )?;
    let names: Vec<String> = names
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    for name in names {
        let quoted = name.replace('"', "\"\"");
        let row = db
            .query_row(&format!("SELECT 1 FROM \"{quoted}\" LIMIT 1"), [], |_| {
                Ok(())
            })
            .optional()?;
        if row.is_some() {
            return Ok(false);
        }
    }
    Ok(true)
}

/// A pragma takes no parameter; `v` is a number.
fn set_user_version(db: &Connection, v: i64) -> StorageResult<()> {
    db.execute_batch(&format!("PRAGMA user_version = {v}"))?;
    Ok(())
}

fn set_version(db: &Connection, v: i64) -> StorageResult<()> {
    db.execute(
        "INSERT INTO meta (key, value) VALUES ('schema_version', ?1) \
         ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        [v.to_string()],
    )?;
    set_user_version(db, v)
}

fn immediate(db: &mut Connection) -> StorageResult<Transaction<'_>> {
    Ok(db.transaction_with_behavior(TransactionBehavior::Immediate)?)
}

/// Open the store's schema: create it on an empty database, migrate an older one, refuse
/// (`schema_too_new`) one a newer release wrote. Safe from several processes at once: each
/// decision is taken inside `BEGIN IMMEDIATE`. The version is kept twice and written together:
/// `meta.schema_version`, and the header's `user_version`, which can be read without opening the
/// database and which every write re-reads under its lock.
pub(super) fn migrate(db: &mut Connection) -> StorageResult<()> {
    let target = i64::from(SCHEMA_VERSION);
    let tx = immediate(db)?;
    let have = meta_version(&tx)?;
    let stamped = user_version(&tx)?;
    let seen = stamped.max(have.unwrap_or(0));
    if seen > target {
        return Err(too_new(seen));
    }
    match have {
        None => {
            if !has_table(&tx, "meta")? {
                for sql in SCHEMA_V1 {
                    tx.execute_batch(sql)?;
                }
            } else if !holds_nothing(&tx)? {
                // Data with no version says nothing about which schema it is in: stamping it
                // as version 1 would be a guess. An emptied store (a test's load) has nothing
                // to guess about.
                return Err(StorageError::internal(
                    "the database has a meta table with no schema_version row and holds data: \
                     it is corrupt, or not a store this code made",
                ));
            }
            set_version(&tx, 1)?;
        }
        // Written before the header carried the version: the two are made to agree.
        Some(have) if have != stamped => set_user_version(&tx, have)?,
        Some(_) => {}
    }
    tx.commit()?;
    // Each step is its own transaction: one that fails leaves the store at the version before.
    loop {
        let tx = immediate(db)?;
        let version = meta_version(&tx)?.unwrap_or(1);
        if version >= target {
            return Ok(());
        }
        let step = usize::try_from(version - 1)
            .ok()
            .and_then(|i| STEPS.get(i))
            .ok_or_else(|| {
                StorageError::internal(format!("no migration from schema version {version}"))
            })?;
        for sql in *step {
            tx.execute_batch(sql)?;
        }
        set_version(&tx, version + 1)?;
        tx.commit()?;
    }
}
