// The engine: one SQLite database in WAL mode plus a directory of blob files, and the rules every
// operation of the ports shares. Synchronous: `node:sqlite` is. What may have to WAIT for another
// process - the write lock, the opening - is left to the caller (store.ts), which waits without
// blocking the event loop.
//
// Rules of the engine, each held by a test:
//  - WAL and a busy timeout (waited for from timers), so several processes can use one database;
//  - every writing call is one transaction that starts with BEGIN IMMEDIATE (a deferred one that
//    must upgrade to a writer can be refused at once, without waiting, by another process);
//  - a call changes everything or nothing: an error rolls the transaction back, and the files of
//    blobs are written after the rows, inside the transaction's lock, before its commit;
//  - a store of a newer schema is refused before it is opened for writing, and a write re-checks the
//    schema version under its lock (another process may have migrated since this one opened).
import { mkdirSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import { BlobFiles } from './blob-files.ts'
import { bindingOf, decodeCursor, encodeCursor } from './cursor.ts'
import { Db, isBusy, loadSqlite, needsWriter, text, type Row, type Value } from './driver.ts'
import {
  DEFAULT_OWNER,
  ErrorCode,
  PAGE_DEFAULT,
  PAGE_MAX,
  SCHEMA_VERSION,
  StorageError,
  legacyId,
  refId,
  type StorageNotice,
} from './ports.ts'
import { migrate, refuseNewer, tooNew, userVersion } from './schema.ts'
import { columns } from './tables.ts'
import { blankSet, type SyncedTable } from './tombstone.ts'
import { blobOps } from './ops-blobs.ts'
import { chatOps } from './ops-chats.ts'
import { recordOps } from './ops-records.ts'
import { searchOps } from './ops-search.ts'
import { requireArgs } from './validate.ts'

export type Args = Record<string, unknown>
export type ReadOp = (a: Args, owner: string) => unknown
export type WriteOp = (tx: Tx, a: Args, owner: string) => unknown

export interface OpGroup {
  reads: Record<string, ReadOp>
  writes: Record<string, WriteOp>
}

/** The write lock is another connection's right now: nothing was done, try again. */
export class Busy extends Error {
  constructor() {
    super('the database is locked by another process')
    this.name = 'Busy'
  }
}

export interface CoreOptions {
  /** How long a statement, or a write, waits for another process's lock before it fails. */
  busyTimeoutMs: number
  /** The clock, whole milliseconds: `updatedAt`, `deletedAt` and the blob grace come from it. */
  clock: () => number
  /** Where the bytes of blobs go. */
  blobDir: string
}

/**
 * One writing call: counts the rows it writes (a test can arm a crash at a row), collects the
 * notices it will send and the file work to do once its rows are in.
 */
export class Tx {
  writes = 0
  fired = false
  readonly pending: StorageNotice[] = []
  readonly afterRows: (() => void)[] = []
  readonly afterCommit: (() => void)[] = []
  readonly crashAt: number | undefined

  constructor(crashAt?: number) {
    this.crashAt = crashAt
  }

  /** `rows` rows are about to be written: the armed crash fires here. */
  tick(rows: number = 1): void {
    for (let i = 0; i < rows; i += 1) {
      if (this.crashAt !== undefined && this.writes === this.crashAt) {
        this.fired = true
        throw new StorageError(ErrorCode.crashed, `simulated crash before row ${this.writes + 1}`)
      }
      this.writes += 1
    }
  }

  notice(n: StorageNotice): void {
    this.pending.push(n)
  }
}

export interface PageSpec {
  /** The table the key columns are of. */
  table: string
  /** `n` (a number) or `s` (a string) for each part of the sort key. */
  types: string
  /** The sort key's columns, in order. */
  keys: readonly string[]
  /** The descending ones. */
  desc?: readonly boolean[]
  /** A SELECT ending in a WHERE clause; `params` are its parameters. */
  select: string
  params: readonly Value[]
  item: (r: Row) => unknown
  keyOf: (r: Row) => (string | number)[]
}

export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

/**
 * `attempt` again while it answers Busy, without blocking, until `until`: the busy timeout from
 * now, or from when the caller asked, for work that waited its turn. It is tried once in any case.
 */
export const whileBusy = async <T>(
  busyTimeoutMs: number,
  attempt: () => T,
  until: number = performance.now() + busyTimeoutMs,
): Promise<Awaited<T>> => {
  for (let wait = 1; ; wait = Math.min(wait * 2, 25)) {
    try {
      return await attempt()
    } catch (e) {
      if (!(e instanceof Busy) && !isBusy(e)) throw e
      if (performance.now() >= until) {
        throw new StorageError(
          ErrorCode.internal,
          `the database stayed locked by another process for ${busyTimeoutMs} ms`,
        )
      }
      await sleep(wait)
    }
  }
}

export class StoreCore {
  readonly path: string
  readonly options: CoreOptions
  readonly blobs: BlobFiles
  #db: Db | undefined
  readonly #reads: Record<string, ReadOp> = {}
  readonly #writes: Record<string, WriteOp> = {}

  /** Armed by a test: the next writing call dies before writing its row `crashAt + 1`. */
  crashAt: number | undefined

  /** The notices of committed calls, until someone takes them. */
  readonly notices: StorageNotice[] = []

  /**
   * Set when the database cannot be used (written by a newer release, or an opening of it failed):
   * every call but the opening is refused with it.
   */
  #refused: StorageError | undefined

  private constructor(path: string, options: CoreOptions) {
    this.path = path
    this.options = options
    this.blobs = new BlobFiles(options.blobDir)
    for (const group of [chatOps(this), blobOps(this), recordOps(this), searchOps(this)]) {
      Object.assign(this.#reads, group.reads)
      Object.assign(this.#writes, group.writes)
    }
  }

  get db(): Db {
    if (this.#db === undefined) {
      throw this.#refused ?? new StorageError(ErrorCode.storeUnusable, 'the store is closed')
    }
    return this.#db
  }

  /**
   * Opens (creating it if need be) the database at `path`. A database of a newer schema than this
   * code knows is `schema_too_new`. With `keepRefused` such a store is answered anyway, in the
   * refused state: what the conformance harness needs to load another store over it.
   */
  static async open(
    path: string,
    options: CoreOptions,
    keepRefused: boolean = false,
  ): Promise<StoreCore> {
    const core = new StoreCore(path, options)
    try {
      await core.#openDb(keepRefused)
    } catch (e) {
      if (keepRefused && e instanceof StorageError && e.code === ErrorCode.schemaTooNew) return core
      core.#closeDb()
      throw e
    }
    return core
  }

  async #openDb(keepRefused: boolean): Promise<void> {
    // Before anything is touched: a Node without node:sqlite is told so.
    const sqlite = loadSqlite()
    const { busyTimeoutMs } = this.options
    this.#refused = undefined
    const connect = (): Db => {
      const db = new Db(new sqlite.DatabaseSync(this.path))
      this.#db = db
      // No waiting inside SQLite, ever: it would block the event loop. A lock another process
      // holds is answered at once, and `whileBusy` waits from timers for the busy timeout.
      db.exec('PRAGMA busy_timeout = 0')
      // What a delete or an overwrite frees is filled with zeros, also the pages a large value had
      // to itself (`FAST` would leave those as they were). A setting of the connection.
      db.exec('PRAGMA secure_delete = ON')
      return db
    }
    try {
      mkdirSync(dirname(this.path), { recursive: true })
      // A store a newer release wrote is refused before anything is written to it: its version is
      // read through a connection that cannot write, and again, still without a write or a lock,
      // through the one this store keeps. Setting WAL, or migrating, comes after.
      await this.#refuseNewerReadOnly(sqlite)
      const db = connect()
      await whileBusy(busyTimeoutMs, () => refuseNewer(db))
      // The change of a new file takes its read lock up to an exclusive one, and SQLite refuses
      // that at once when another process is writing to it, as one that opens the same new store
      // at the same moment is (no busy timeout would help: waiting there could be a deadlock). The
      // wait is here, with no lock held between two tries.
      const mode = await whileBusy(busyTimeoutMs, () => db.pragma('journal_mode = WAL'))
      if (String(mode).toLowerCase() !== 'wal') {
        // The rules of the engine (several processes, readers beside a writer) hold only in WAL.
        throw new StorageError(
          ErrorCode.storeUnusable,
          `the database cannot be put in WAL mode (it answered "${mode}"): is ${this.path} on a ` +
            'file system that supports it (not a network share)?',
        )
      }
      await migrate(db, { begin: () => whileBusy(busyTimeoutMs, () => this.#begin()) })
    } catch (e) {
      const error =
        e instanceof StorageError
          ? e
          : new StorageError(
              ErrorCode.storeUnusable,
              `the database ${this.path} cannot be opened: ${(e as Error).message}`,
              { cause: e },
            )
      // Whatever it failed of, this is not a store to read or write until an opening succeeds.
      this.#refused = error
      if (keepRefused && this.#db === undefined) {
        try {
          connect()
        } catch {
          this.#closeDb()
        }
      }
      throw error
    }
  }

  // Refuses (`schema_too_new`) a store a newer release wrote, through a read-only connection: one
  // that could write would recover the WAL such a release left, and checkpoint it when it closes.
  // The file is never opened by any other means: on POSIX, closing any descriptor of a file drops
  // every lock the PROCESS holds on it, those of another store open on it here too, and the next
  // process to close would then delete a WAL that is in use. SQLite keeps a descriptor it closes
  // open for as long as the process holds a lock on the file.
  async #refuseNewerReadOnly(sqlite: ReturnType<typeof loadSqlite>): Promise<void> {
    if (!statSync(this.path, { throwIfNoEntry: false })?.size) return
    let db: Db | undefined
    try {
      const reader = new Db(new sqlite.DatabaseSync(this.path, { readOnly: true }))
      db = reader
      reader.exec('PRAGMA busy_timeout = 0')
      await whileBusy(this.options.busyTimeoutMs, () => {
        const stamped = userVersion(reader)
        if (stamped > SCHEMA_VERSION) throw tooNew(stamped, SCHEMA_VERSION)
        refuseNewer(reader)
      })
    } catch (e) {
      // What only a writer can do first (roll back the journal of a write a crash cut) says
      // nothing about the version: the ordinary opening goes on, and checks again.
      if (!needsWriter(e)) throw e
    } finally {
      db?.close()
    }
  }

  #closeDb(): void {
    try {
      this.#db?.close()
    } catch {
      // already closed
    }
    this.#db = undefined
  }

  /** Closes the store and opens it again over the same files: what a restart does. */
  async reopen(): Promise<void> {
    this.#closeDb()
    this.crashAt = undefined
    await this.#openDb(true)
  }

  close(): void {
    this.truncateWal()
    this.#closeDb()
  }

  /**
   * Moves what the WAL holds into the database and cuts it to nothing: it has pages as they were
   * before a delete or an overwrite. Nobody is waited for, and it answers false when another
   * connection was in the way: try again later. A database a newer release has moved on is left as
   * it is.
   */
  truncateWal(): boolean {
    const db = this.#db
    // A refused store is not read either: reading would take up its WAL, and closing move it.
    if (db === undefined || this.#refused !== undefined) return true
    try {
      if (userVersion(db) > SCHEMA_VERSION) return true
      // With no busy timeout it does not wait for a reader, which would hold every writer up.
      return Number(db.pragma('wal_checkpoint(TRUNCATE)')) === 0
    } catch {
      return false
    }
  }

  // ---- calls

  /**
   * One operation of `spec/ports.json`: the arguments are checked against the contract first.
   * Throws `Busy`, with nothing done, when another process holds the write lock.
   * `store.reopen` answers a promise.
   */
  call(op: string, args: Args): unknown {
    requireArgs(op, args)
    if (this.#refused !== undefined && op !== 'store.reopen') throw this.#refused
    switch (op) {
      case 'store.info': {
        const row = this.db.get(`SELECT ${text('value')} FROM meta WHERE key = 'schema_version'`)
        return { schemaVersion: Number(row!.value) }
      }
      case 'store.reopen':
        return this.reopen().then(() => ({}))
    }
    const owner = typeof args.owner === 'string' ? args.owner : DEFAULT_OWNER
    const read = this.#reads[op]
    if (read !== undefined) return this.#read(() => read(args, owner))
    const write = this.#writes[op]
    if (write === undefined) {
      throw new StorageError(ErrorCode.invalidArgument, `not implemented: ${op}`)
    }
    return this.#write(write, args, owner)
  }

  // A read in a transaction sees one state of the database, whatever another process commits.
  #read<T>(body: () => T): T {
    this.db.exec('BEGIN')
    try {
      return body()
    } finally {
      try {
        this.db.exec('COMMIT')
      } catch {
        this.db.rollback()
      }
    }
  }

  // `BEGIN IMMEDIATE` that does not sit on another process's lock: a taken lock is `Busy`.
  #begin(): void {
    try {
      this.db.exec('BEGIN IMMEDIATE')
    } catch (e) {
      if (isBusy(e)) throw new Busy()
      throw e
    }
  }

  // A writing call: the rows, the files, COMMIT; any error is a rollback and nothing remains.
  #write(op: WriteOp, a: Args, owner: string): unknown {
    const tx = new Tx(this.crashAt)
    this.#begin()
    try {
      this.#requireKnownSchema()
      const result = op(tx, a, owner)
      for (const work of tx.afterRows) work()
      this.db.exec('COMMIT')
      if (tx.writes > 0) this.notices.push(...tx.pending)
      // The call has committed: nothing that fails from here on may make it look failed. What an
      // afterCommit step could not do is left for the next collection to do again.
      for (const work of tx.afterCommit) {
        try {
          work()
        } catch {
          // Left for the next collection.
        }
      }
      return result
    } catch (e) {
      this.db.rollback()
      throw e
    } finally {
      // The armed crash is used up by the first call that writes (died or not).
      if (this.crashAt !== undefined && (tx.writes > 0 || tx.fired)) this.crashAt = undefined
    }
  }

  // Under the write lock: has another process moved the store past the schema this code knows
  // since it was opened? Then nothing is written (`schema_too_new`) and the store refuses
  // everything until it is opened again.
  #requireKnownSchema(): void {
    const v = userVersion(this.db)
    if (v > SCHEMA_VERSION) {
      this.#refused = tooNew(v, SCHEMA_VERSION)
      throw this.#refused
    }
  }

  /**
   * Runs `body` as one writing transaction of its own (the collector's file sweep, a test's load),
   * outside the call table. `Busy` when another process holds the lock. `checkSchema` is false only
   * for the conformance harness's load, which writes the very version a test wants refused.
   */
  inWriteTx<T>(body: (tx: Tx) => T, checkSchema: boolean = true): T {
    const tx = new Tx()
    this.#begin()
    try {
      if (checkSchema) this.#requireKnownSchema()
      const result = body(tx)
      for (const work of tx.afterRows) work()
      this.db.exec('COMMIT')
      return result
    } catch (e) {
      this.db.rollback()
      throw e
    }
  }

  /**
   * Removes the files of blobs `owner` has no row for (what a crash left between a file and its
   * commit, and what a collection removed the rows of) and the temporary files a crash left. Each
   * one is judged inside the write lock, where no writer can be between its file and its commit. A
   * blob that cannot be dealt with (a file in use, the lock taken) is left for the next collection.
   */
  sweepOrphans(owner: string): void {
    for (const sha of this.blobs.blobsOf(owner)) {
      try {
        this.inWriteTx(() => {
          const row = this.db.get(
            'SELECT 1 AS one FROM blobs WHERE owner_id = ? AND sha256 = ?',
            owner,
            sha,
          )
          if (row === undefined) this.blobs.deleteBlob(owner, sha)
          else this.blobs.removeTemps(owner, sha)
        })
      } catch {
        // Left for the next collection.
      }
    }
  }

  // ---- the rules every operation shares

  now(): number {
    return this.options.clock()
  }

  /** The owner's next change number; a failed call rolls it back with the rest. */
  nextSeq(owner: string): number {
    const row = this.db.get(
      'INSERT INTO owner_state (owner_id, change_seq) VALUES (?, 1) ' +
        'ON CONFLICT (owner_id) DO UPDATE SET change_seq = change_seq + 1 RETURNING change_seq',
      owner,
    )
    return Number(row!.change_seq)
  }

  /** What a write stamps on a synced row. */
  stamp(owner: string): { seq: number; at: number } {
    return { seq: this.nextSeq(owner), at: this.now() }
  }

  /**
   * A write that names the key the old store had sets it; one that does not leaves what the row
   * has, so a later ordinary write cannot lose the original key.
   */
  legacyOf(prev: Value | undefined, a: Args, key: string): string | null {
    const given = a.legacyKey
    if (typeof given === 'string') {
      if (legacyId(given) !== key) {
        throw new StorageError(
          ErrorCode.invalidArgument,
          `${key} is not the id of the legacy key given`,
        )
      }
      return given
    }
    return (prev as string | null | undefined) ?? null
  }

  /** A complete blob whose files are there: the row says so, and the parts on disk agree. */
  completeBlob(owner: string, sha: string): boolean {
    const row = this.db.get(
      'SELECT size FROM blobs WHERE owner_id = ? AND sha256 = ? AND complete = 1',
      owner,
      sha,
    )
    return row !== undefined && this.blobs.intact(owner, sha, Number(row.size))
  }

  requireBlob(owner: string, sha: string): void {
    if (!this.completeBlob(owner, sha)) {
      throw new StorageError(ErrorCode.blobMissing, `no complete blob ${sha}`)
    }
  }

  /** The bytes were used now: the collector's grace counts from the last time. */
  touchBlob(tx: Tx, owner: string, sha: string): void {
    const row = this.db.get(
      'SELECT 1 AS one FROM blobs WHERE owner_id = ? AND sha256 = ?',
      owner,
      sha,
    )
    if (row === undefined) return
    tx.tick()
    this.db.run(
      'UPDATE blobs SET last_touched = MAX(last_touched, ?) WHERE owner_id = ? AND sha256 = ?',
      this.now(),
      owner,
      sha,
    )
  }

  /** The bytes a holder (a message, a file) refers to. */
  refsOf(owner: string, kind: 'file' | 'message', holder: string): string[] {
    return this.db
      .all(
        `SELECT ${text('sha256')} FROM blob_refs WHERE owner_id = ? AND ref_kind = ? ` +
          'AND ref_id = ? ORDER BY blob_refs.sha256',
        owner,
        kind,
        holder,
      )
      .map((r) => String(r.sha256))
  }

  /**
   * `refsOf` of every message of the chat that holds anything, by holder, in one read:
   * `blob_refs` has no index by holder (the schema is shared with the other stores), so each read
   * by holder goes through all of the owner's references.
   */
  messageRefs(owner: string, chatId: string): Map<string, string[]> {
    // A holder is `<chat>/<message>`, the parts encoded: '0' is what follows '/'.
    const chat = refId(chatId)
    const out = new Map<string, string[]>()
    for (const r of this.db.all(
      `SELECT ${text('ref_id')}, ${text('sha256')} FROM blob_refs WHERE owner_id = ? ` +
        "AND ref_kind = 'message' AND ref_id >= ? AND ref_id < ? ORDER BY blob_refs.sha256",
      owner,
      `${chat}/`,
      `${chat}0`,
    )) {
      const holder = String(r.ref_id)
      const held = out.get(holder)
      if (held === undefined) out.set(holder, [String(r.sha256)])
      else held.push(String(r.sha256))
    }
    return out
  }

  /**
   * Makes `holder`'s references exactly `want` (sha256 names); each must be a complete blob.
   * `have` is what it holds now, when the caller has read it.
   */
  setRefs(
    tx: Tx,
    owner: string,
    kind: 'file' | 'message',
    holder: string,
    want: string[],
    have?: string[],
  ): void {
    for (const sha of want) this.requireBlob(owner, sha)
    have ??= this.refsOf(owner, kind, holder)
    for (const sha of have) {
      if (want.includes(sha)) continue
      this.#dropRef(tx, owner, kind, holder, sha)
    }
    for (const sha of new Set(want)) {
      if (have.includes(sha)) continue
      tx.tick()
      this.db.run(
        'INSERT INTO blob_refs (owner_id, sha256, ref_kind, ref_id) VALUES (?, ?, ?, ?)',
        owner,
        sha,
        kind,
        holder,
      )
    }
  }

  /** Releases every reference `holder` held (`have`, when the caller has read them). */
  dropRefs(tx: Tx, owner: string, kind: 'file' | 'message', holder: string, have?: string[]): void {
    for (const sha of have ?? this.refsOf(owner, kind, holder)) {
      this.#dropRef(tx, owner, kind, holder, sha)
    }
  }

  #dropRef(tx: Tx, owner: string, kind: string, holder: string, sha: string): void {
    tx.tick()
    this.db.run(
      'DELETE FROM blob_refs WHERE owner_id = ? AND sha256 = ? AND ref_kind = ? AND ref_id = ?',
      owner,
      sha,
      kind,
      holder,
    )
    this.touchBlob(tx, owner, sha)
  }

  /**
   * Marks a row deleted: a fresh change number, `deletedAt` now, and nothing left of what it held,
   * in the one statement (tombstone.ts).
   */
  tombstone(tx: Tx, table: SyncedTable, where: string, params: Value[], owner: string): void {
    const s = this.stamp(owner)
    tx.tick()
    this.db.run(
      `UPDATE ${table} SET change_seq = ?, updated_at = ?, deleted_at = ?, ${blankSet(table)} ` +
        `WHERE ${where}`,
      s.seq,
      s.at,
      s.at,
      ...params,
    )
  }

  /** A chat's header after its content changed. `contentAt` only moves forward. */
  touchChat(tx: Tx, owner: string, chatId: string, contentAt: number): void {
    const s = this.stamp(owner)
    tx.tick()
    this.db.run(
      'UPDATE chats SET content_at = MAX(content_at, ?), change_seq = ?, updated_at = ? ' +
        'WHERE owner_id = ? AND id = ?',
      contentAt,
      s.seq,
      s.at,
      owner,
      chatId,
    )
  }

  /** A row by its whole primary key, live or a tombstone; every column of the model. */
  row(table: string, where: string, ...params: Value[]): Row | undefined {
    return this.db.get(`SELECT ${columns(table)} FROM ${table} WHERE ${where}`, ...params)
  }

  // ---- paging

  /** One keyset page: the cursor's condition, the order and the limit added to `spec.select`. */
  page(op: string, a: Args, owner: string, spec: PageSpec): { items: unknown[]; next?: string } {
    const limit = a.limit === undefined ? PAGE_DEFAULT : Number(a.limit)
    if (!Number.isInteger(limit) || limit < 1 || limit > PAGE_MAX) {
      throw new StorageError(ErrorCode.invalidArgument, `limit must be 1..${PAGE_MAX}`)
    }
    const desc = (i: number): boolean => spec.desc?.[i] ?? false
    // Named with the table: a bare name in ORDER BY would be the result's converted column, and no
    // index would be used.
    const key = (i: number): string => `${spec.table}.${spec.keys[i]}`
    const bind = bindingOf(a, owner)
    let sql = spec.select
    const params: Value[] = [...spec.params]
    if (typeof a.cursor === 'string') {
      const after = decodeCursor(op, bind, spec.types, a.cursor)
      const parts = spec.keys.map((_, i) => {
        const same = spec.keys.slice(0, i).map((__, j) => `${key(j)} = ?`)
        params.push(...after.slice(0, i), after[i]!)
        return `(${[...same, `${key(i)} ${desc(i) ? '<' : '>'} ?`].join(' AND ')})`
      })
      sql += ` AND (${parts.join(' OR ')})`
    }
    sql += ` ORDER BY ${spec.keys.map((_, i) => `${key(i)}${desc(i) ? ' DESC' : ''}`).join(', ')}`
    sql += ' LIMIT ?'
    params.push(limit + 1)
    const rows = this.db.all(sql, ...params)
    const more = rows.length > limit
    const shown = more ? rows.slice(0, limit) : rows
    return {
      items: shown.map(spec.item),
      ...(more ? { next: encodeCursor(op, bind, spec.keyOf(shown[shown.length - 1]!)) } : {}),
    }
  }
}
