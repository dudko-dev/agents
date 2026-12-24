// The physical schema (version 1) and the migrator that brings a database to the version this code
// knows. The statements are those of the Dart backend (packages/agent-store-sqlite-dart,
// lib/src/schema.dart), character for character: one file opens in both, and
// tests/store-sqlite-schema.test.ts holds the two to each other. The tables follow
// spec/model.schema.json of the contract (`x-column` names the column of each field).
import { text, type Db } from './driver.ts'
import { ErrorCode, SCHEMA_VERSION, StorageError } from './ports.ts'

// Types are only TEXT, INTEGER, REAL and BLOB; JSON is text; time is whole milliseconds. Bytes of
// blobs are files beside the database, the tables are for the collector (`blobs`, `blob_refs`).

// skills, lessons and memory facts are one shape in three tables.
const record = (table: string): string => `CREATE TABLE ${table} (
  owner_id   TEXT    NOT NULL,
  id         TEXT    NOT NULL,
  json       TEXT    NOT NULL,
  legacy_key TEXT,
  change_seq INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  PRIMARY KEY (owner_id, id)
) STRICT`

export const SCHEMA_V1: readonly string[] = [
  `CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT`,
  // The owner's counter of changes (`change_seq`) and the current model of its vectors.
  `CREATE TABLE owner_state (
  owner_id      TEXT    NOT NULL PRIMARY KEY,
  change_seq    INTEGER NOT NULL,
  vectors_model TEXT
) STRICT`,
  `CREATE TABLE chats (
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
) STRICT`,
  `CREATE INDEX chats_recent
  ON chats (owner_id, content_at DESC, created_at DESC, id)
  WHERE deleted_at IS NULL`,
  `CREATE TABLE messages (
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
) STRICT`,
  `CREATE INDEX messages_order
  ON messages (owner_id, chat_id, ord, msg_id)
  WHERE deleted_at IS NULL`,
  `CREATE TABLE session_messages (
  owner_id   TEXT    NOT NULL,
  session_id TEXT    NOT NULL,
  seq        INTEGER NOT NULL,
  json       TEXT    NOT NULL,
  PRIMARY KEY (owner_id, session_id, seq)
) STRICT`,
  `CREATE TABLE runs (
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
) STRICT`,
  `CREATE INDEX runs_resumable
  ON runs (owner_id, updated_at DESC, run_id)
  WHERE resumable = 1 AND deleted_at IS NULL`,
  `CREATE TABLE run_journal (
  owner_id TEXT    NOT NULL,
  run_id   TEXT    NOT NULL,
  entry_id TEXT    NOT NULL,
  n        INTEGER NOT NULL,
  json     TEXT    NOT NULL,
  PRIMARY KEY (owner_id, run_id, entry_id)
) STRICT`,
  `CREATE UNIQUE INDEX run_journal_n ON run_journal (owner_id, run_id, n)`,
  `CREATE TABLE files (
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
) STRICT`,
  `CREATE TABLE blobs (
  owner_id     TEXT    NOT NULL,
  sha256       TEXT    NOT NULL,
  size         INTEGER NOT NULL,
  complete     INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL,
  last_touched INTEGER NOT NULL,
  PRIMARY KEY (owner_id, sha256)
) STRICT`,
  `CREATE TABLE blob_refs (
  owner_id TEXT NOT NULL,
  sha256   TEXT NOT NULL,
  ref_kind TEXT NOT NULL,
  ref_id   TEXT NOT NULL,
  PRIMARY KEY (owner_id, sha256, ref_kind, ref_id)
) STRICT`,
  record('skills'),
  record('lessons'),
  record('memory_facts'),
  `CREATE TABLE kv (
  owner_id   TEXT    NOT NULL,
  ns         TEXT    NOT NULL,
  key        TEXT    NOT NULL,
  json       TEXT    NOT NULL,
  legacy_key TEXT,
  change_seq INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  PRIMARY KEY (owner_id, ns, key)
) STRICT`,
  `CREATE TABLE search_docs (
  owner_id TEXT NOT NULL,
  key      TEXT NOT NULL,
  kind     TEXT NOT NULL,
  stamp    TEXT NOT NULL,
  PRIMARY KEY (owner_id, key)
) STRICT`,
  `CREATE TABLE search_chunks (
  owner_id  TEXT    NOT NULL,
  doc       TEXT    NOT NULL,
  n         INTEGER NOT NULL,
  text      TEXT    NOT NULL,
  terms     TEXT    NOT NULL,
  text_hash TEXT    NOT NULL,
  PRIMARY KEY (owner_id, doc, n)
) STRICT`,
  `CREATE TABLE vectors (
  owner_id  TEXT    NOT NULL,
  model     TEXT    NOT NULL,
  text_hash TEXT    NOT NULL,
  dim       INTEGER NOT NULL,
  vec       BLOB    NOT NULL,
  PRIMARY KEY (owner_id, model, text_hash)
) STRICT`,
  `CREATE TABLE import_state (
  store    TEXT    NOT NULL PRIMARY KEY,
  last_key TEXT,
  done     INTEGER NOT NULL DEFAULT 0
) STRICT`,
]

/** One step of the migrator: the statements that take a store from `from` to `from + 1`. */
export interface Migration {
  from: number
  statements: readonly string[]
}

// Version 1 is the creation of a store, not a step: a later release appends `{ from: 1, ... }` here
// and raises SCHEMA_VERSION.
export const MIGRATIONS: readonly Migration[] = []

/** The refusal of a store of a newer schema than `known`. */
export const tooNew = (found: number, known: number): StorageError =>
  new StorageError(
    ErrorCode.schemaTooNew,
    `the store is at schema version ${found}; this code knows up to ${known}`,
  )

const hasTable = (db: Db, name: string): boolean =>
  db.get(`SELECT 1 AS one FROM sqlite_master WHERE type = 'table' AND name = ?`, name) !== undefined

const metaVersion = (db: Db): number | undefined => {
  if (!hasTable(db, 'meta')) return undefined
  const row = db.get(`SELECT ${text('value')} FROM meta WHERE key = 'schema_version'`)
  if (row === undefined) return undefined
  const value = String(row.value)
  if (!/^[0-9]{1,9}$/.test(value)) {
    throw new StorageError(
      ErrorCode.storeUnusable,
      'meta.schema_version is not a number: the database is corrupt, or not a store this code made',
    )
  }
  return Number(value)
}

export const userVersion = (db: Db): number => Number(db.pragma('user_version'))

// No table has a row.
const holdsNothing = (db: Db): boolean => {
  const tables = db.all(
    `SELECT ${text('name')} FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`,
  )
  for (const t of tables) {
    const name = String(t.name).replaceAll('"', '""')
    if (db.get(`SELECT 1 AS one FROM "${name}" LIMIT 1`) !== undefined) return false
  }
  return true
}

// A pragma takes no parameter; `v` is a whole number.
const setVersion = (db: Db, v: number): void => {
  db.run(
    `INSERT INTO meta (key, value) VALUES ('schema_version', ?) ` +
      'ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    String(v),
  )
  db.exec(`PRAGMA user_version = ${v}`)
}

export interface MigratorOptions {
  /** The version this code knows. */
  target?: number
  /** The statements that create a store at version 1. */
  create?: readonly string[]
  /** The steps from version n to n + 1. */
  steps?: readonly Migration[]
  /** How a writing transaction is begun (it may wait for another process). */
  begin?: () => Promise<void>
}

/**
 * Refuses (`schema_too_new`) a store whose `meta` says a newer release wrote it, with nothing but
 * reads: no transaction, no lock, nothing written. The opener calls it before it sets WAL.
 */
export const refuseNewer = (db: Db, target: number = SCHEMA_VERSION): void => {
  const have = metaVersion(db) ?? 0
  if (have > target) throw tooNew(have, target)
}

/**
 * Opens the store's schema: creates it on an empty database, migrates an older one, refuses
 * (`schema_too_new`) one written by a newer release. Safe to run from several processes at once:
 * each decision is taken inside `BEGIN IMMEDIATE`.
 *
 * The version is kept twice, and the two are written together: `meta.schema_version` and SQLite's
 * own `user_version` in the file header. The header one is what can be read without opening the
 * database and what every write re-checks under its lock.
 */
export const migrate = async (db: Db, options: MigratorOptions = {}): Promise<void> => {
  const target = options.target ?? SCHEMA_VERSION
  const create = options.create ?? SCHEMA_V1
  const steps = options.steps ?? MIGRATIONS
  const inTx = async (body: () => void): Promise<void> => {
    if (options.begin) await options.begin()
    else db.exec('BEGIN IMMEDIATE')
    try {
      body()
      db.exec('COMMIT')
    } catch (e) {
      db.rollback()
      throw e
    }
  }

  await inTx(() => {
    const have = metaVersion(db)
    const stamped = userVersion(db)
    const seen = Math.max(stamped, have ?? 0)
    if (seen > target) throw tooNew(seen, target)
    if (have === undefined) {
      if (!hasTable(db, 'meta')) {
        for (const sql of create) db.exec(sql)
      } else if (!holdsNothing(db)) {
        // A store with data and no version says nothing about which schema the data is in.
        // Stamping it as version 1 would be a guess; an emptied store has nothing to guess about.
        throw new StorageError(
          ErrorCode.storeUnusable,
          'the database has a meta table with no schema_version row and holds data: it is ' +
            'corrupt, or not a store this code made',
        )
      }
      setVersion(db, 1)
    } else if (stamped !== have) {
      // Written before the header carried the version: the two are made to agree.
      db.exec(`PRAGMA user_version = ${have}`)
    }
  })
  // Each step is its own transaction: one that fails leaves the store at the version before.
  for (let done = false; !done;) {
    await inTx(() => {
      const v = metaVersion(db)!
      if (v >= target) {
        done = true
        return
      }
      const step = steps.filter((s) => s.from === v)
      if (step.length !== 1) {
        throw new StorageError(ErrorCode.storeUnusable, `no migration from schema version ${v}`)
      }
      for (const sql of step[0]!.statements) db.exec(sql)
      setVersion(db, v + 1)
    })
  }
}
