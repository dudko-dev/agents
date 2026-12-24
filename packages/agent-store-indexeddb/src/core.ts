// The engine: one IndexedDB database and every operation of the ports over it.
//
// Rules of the engine, each held by a test:
//  - a call is ONE transaction over the object stores it names (writes `readwrite`, reads
//    `readonly`): it changes everything or nothing, and IndexedDB runs two writers whose stores
//    overlap one after the other, so the read-merge-write of a chat saved from two tabs cannot
//    interleave;
//  - nothing inside a transaction waits for anything that is not an IndexedDB request (a
//    transaction whose request callback has nothing queued commits);
//  - a notice goes out after the transaction COMPLETED, never for a failed or empty call;
//  - a store whose schema is newer than the code is refused, and refuses every call but the
//    opening; a connection that hears another tab upgrade the database closes itself.
import { bindingOf, decodeCursor, encodeCursor } from './cursor.ts'
import type { StoreDetached, DetachReason } from './detached.ts'
import {
  type Database,
  type RawTx,
  DatabaseListUnavailable,
  domError,
  idbError,
  openDatabase,
  versionOf,
} from './idb.ts'
import { keyOfParts, top, type KeyPart } from './keys.ts'
import { opsOfBlobs } from './ops-blobs.ts'
import { opsOfChats } from './ops-chats.ts'
import { opsOfRecords } from './ops-records.ts'
import { opsOfSearch } from './ops-search.ts'
import {
  ErrorCode,
  DEFAULT_OWNER,
  PAGE_DEFAULT,
  PAGE_MAX,
  SCHEMA_VERSION,
  StorageError,
  legacyId,
  type StorageNotice,
} from './ports.ts'
import {
  PK_PROPERTY,
  indexProperty,
  rowFromStored,
  rowToStored,
  table,
  tableDefs,
  type Row,
  type TableDef,
} from './tables.ts'
import { blanked, SYNCED } from './tombstone.ts'
import {
  anyMarks,
  dropMarks,
  heldMarks,
  heldReleases,
  holdMarks,
  holdReleases,
  keepReleases,
  type Kept,
  type Mark,
  type Release,
} from './full.ts'
import { intactBlob, lensOf, type Args, type Op } from './op.ts'
import { ArgsValidator, requireArgs } from './validate.ts'

/** How the engine is opened. */
export interface StoreOptions {
  /**
   * The backend's clock, whole milliseconds. `updatedAt`, `deletedAt` and the blob grace come from
   * it; tests set their own.
   */
  clock?: () => number
  /**
   * Keep the notices of committed calls in `StoreCore.notices` until someone takes them (the
   * conformance harness does; a production store hands them to `onNotices` only).
   */
  recordNotices?: boolean
  /**
   * Told when the opening has to wait for another connection that does not close (a tab of an
   * older release): see `openDatabase`. The opening is neither failed nor given a time limit.
   */
  onBlocked?: () => void
  /**
   * Tests only: the IndexedDB version to open at, above the schema's, which is what an upgrade by a
   * newer release looks like to the older one. Undefined: the schema's own.
   */
  idbVersion?: number
}

type RangeOpts = {
  lower: KeyPart[]
  upper: KeyPart[]
  lowerOpen?: boolean
  upperOpen?: boolean
  index?: string
}

/** A key range, or null when it holds nothing (lower above upper: `fromOrd` past `toOrd`). */
const rangeOf = (o: RangeOpts): IDBKeyRange | null => {
  try {
    return IDBKeyRange.bound(
      keyOfParts(o.lower),
      keyOfParts(o.upper),
      o.lowerOpen ?? false,
      o.upperOpen ?? true,
    )
  } catch (e) {
    if (domError(e)?.name === 'DataError') return null
    throw e
  }
}

/** Tombstones one transaction writes from the marks of a delete on a full store. */
const MARK_BATCH = 200

/** How old the last touch of released bytes has to be for a delete on a full store to take them. */
const FREE_AFTER_MS = 60_000

/** The most blobs one refused write takes; and the most it looks at of each of its two sources. */
const ROOM_TAKES = 100
const ROOM_LOOKS = 500

/** How long nobody must have touched an unreferenced blob for a refused write to take it. */
const ROOM_UNTOUCHED_MS = 3_600_000

/** Every string in `value` that has the shape of a blob's name. */
const hashesIn = (value: unknown, into = new Set<string>()): Set<string> => {
  if (typeof value === 'string') {
    if (value.length === 64 && /^[0-9a-f]{64}$/.test(value)) into.add(value)
  } else if (value !== null && typeof value === 'object') {
    for (const v of Object.values(value)) hashesIn(v, into)
  }
  return into
}

/** The browser refused a transaction for lack of room. */
const isFull = (e: unknown): boolean =>
  e instanceof StorageError && e.code === ErrorCode.quotaExceeded

/** The most chats whose number of messages is remembered. */
export const COUNTS_MAX = 256

/**
 * How many live messages a chat had at a `changeSeq`. Every write of a message moves its chat's
 * counter, and a counter does not come round while the database is open: a header read with the
 * same number is the same state. In memory, for one connection; the least lately asked goes first.
 * A call puts here only what it knows once it has committed: a number of a transaction that was
 * rolled back is given to another state.
 */
export class Counts {
  readonly max = COUNTS_MAX
  readonly #held = new Map<string, { changeSeq: number; count: number }>()

  get size(): number {
    return this.#held.size
  }

  get(chat: string, changeSeq: number): number | undefined {
    const had = this.#held.get(chat)
    if (had?.changeSeq !== changeSeq) return undefined
    this.#held.delete(chat)
    this.#held.set(chat, had)
    return had.count
  }

  set(chat: string, changeSeq: number, count: number): void {
    this.#held.delete(chat)
    this.#held.set(chat, { changeSeq, count })
    if (this.#held.size > this.max) this.#held.delete(this.#held.keys().next().value!)
  }

  delete(chat: string): void {
    this.#held.delete(chat)
  }

  clear(): void {
    this.#held.clear()
  }
}

/**
 * One call's transaction: the rows it reads and writes, the rows it counts (a test can arm a crash
 * at a row), and the notices it will send once it has completed.
 */
export class Tx {
  writes = 0
  fired = false
  readonly pending: StorageNotice[] = []
  /** Run once the transaction has committed, and only then. */
  readonly committed: (() => void)[] = []
  /** In a transaction that may only remove (full.ts): what it did not write; else null. */
  kept: Kept | null = null
  /** What a delete released and did not take, by owner and hash. */
  readonly released = new Map<string, Release>()
  readonly raw: RawTx
  readonly #crashAt: number | null

  constructor(raw: RawTx, crashAt: number | null) {
    this.raw = raw
    this.#crashAt = crashAt
  }

  /** A row is about to be written: the armed crash fires here (the call is rolled back). */
  tick(rows = 1): void {
    for (let i = 0; i < rows; i += 1) {
      if (this.#crashAt !== null && this.writes === this.#crashAt) {
        this.fired = true
        throw new StorageError(ErrorCode.crashed, `simulated crash before row ${this.writes + 1}`)
      }
      this.writes += 1
    }
  }

  notice(n: StorageNotice): void {
    this.pending.push(n)
  }

  #source(t: TableDef, index?: string) {
    const s = this.raw.objectStore(t.name)
    return index === undefined ? s : s.index(index)
  }

  /** The row with the primary key `pk` (the parts of the key columns, in order), or null. */
  async get(t: TableDef, pk: KeyPart[]): Promise<Row | null> {
    const v = (await this.raw.objectStore(t.name).get(keyOfParts(pk) as IDBValidKey)) as
      Record<string, unknown> | undefined
    return v === undefined ? null : rowFromStored(t, v)
  }

  /**
   * Writes (inserts or replaces) a row. Does not count it: the operation calls `tick` where the
   * reference counts a row.
   */
  async put(t: TableDef, r: Row): Promise<void> {
    if (this.kept !== null) return this.#keepBack(t, r, false)
    await this.raw.objectStore(t.name).put(rowToStored(t, r))
  }

  /** `put` of a tombstone made now: kept back, it gets its change number when it is written. */
  async bury(t: TableDef, r: Row): Promise<void> {
    if (this.kept !== null) return this.#keepBack(t, r, true)
    await this.put(t, r)
  }

  /**
   * A write a delete makes, in a transaction that may only remove: a tombstone's row goes now and
   * the tombstone is kept back as a mark. The owner's counter is taken again when it is written.
   */
  async #keepBack(t: TableDef, r: Row, stamp: boolean): Promise<void> {
    const kept = this.kept!
    if ((SYNCED as readonly string[]).includes(t.name) && r.deleted_at != null) {
      kept.marks.push({ table: t.name, row: r, stamp })
      await this.del(
        t,
        t.pk.map((column) => r[column] as KeyPart),
      )
    } else if (t.name === 'chats') {
      kept.headers.push(r)
    } else if (t.name === 'blobs') {
      kept.touches.push(r)
    } else if (t.name !== 'owner_state') {
      throw new Error(`${t.name}: not a write that a delete makes`)
    }
  }

  async del(t: TableDef, pk: KeyPart[]): Promise<void> {
    await this.raw.objectStore(t.name).delete(keyOfParts(pk) as IDBValidKey)
  }

  /** Removes every row whose primary key starts with `prefix` (no row is counted). */
  async delPrefix(t: TableDef, prefix: KeyPart[]): Promise<void> {
    const range = rangeOf({ lower: prefix, upper: [...prefix, top], upperOpen: true })
    if (range === null) return
    await this.raw.objectStore(t.name).delete(range)
  }

  async clear(t: TableDef): Promise<void> {
    await this.raw.objectStore(t.name).clear()
  }

  /**
   * The rows of `t` (of its index `index`, else by primary key) between `lower` and `upper` (key
   * parts), in key order or the reverse, the first `limit` that pass `where`.
   */
  async scan(
    t: TableDef,
    o: RangeOpts & { desc?: boolean; limit?: number; where?: (r: Row) => boolean },
  ): Promise<Row[]> {
    const range = rangeOf(o)
    if (range === null || o.limit === 0) return []
    const source = this.#source(t, o.index)
    // One request for what is wanted whole; a cursor for what is filtered or reversed.
    if (!o.desc && !o.where) {
      const all = (await (o.limit === undefined
        ? source.getAll(range)
        : source.getAll(range, o.limit))) as Record<string, unknown>[]
      return all.map((v) => rowFromStored(t, v))
    }
    const out: Row[] = []
    let c = await source.openCursor(range, o.desc ? 'prev' : 'next')
    while (c) {
      const row = rowFromStored(t, c.value as Record<string, unknown>)
      if (!o.where || o.where(row)) {
        out.push(row)
        if (o.limit !== undefined && out.length >= o.limit) break
      }
      c = await c.continue()
    }
    return out
  }

  /** How many rows are in the range (the index's, or the primary key's). */
  async count(t: TableDef, o: RangeOpts): Promise<number> {
    const range = rangeOf(o)
    if (range === null) return 0
    return await this.#source(t, o.index).count(range)
  }

  /** The first row of a range, or null. */
  async first(t: TableDef, o: RangeOpts & { desc?: boolean }): Promise<Row | null> {
    const rows = await this.scan(t, { ...o, limit: 1 })
    return rows[0] ?? null
  }

  /**
   * Walks the rows of a range one at a time, in key order, until `visit` answers false: for what
   * is too big to hold whole (the parts of a blob).
   */
  async forEach(t: TableDef, o: RangeOpts, visit: (r: Row) => boolean): Promise<void> {
    const range = rangeOf(o)
    if (range === null) return
    let c = await this.#source(t, o.index).openCursor(range, 'next')
    while (c) {
      if (!visit(rowFromStored(t, c.value as Record<string, unknown>))) break
      c = await c.continue()
    }
  }

  /** All rows of the primary key's prefix `prefix`, in key order. */
  prefixRows(
    t: TableDef,
    prefix: KeyPart[],
    o: { index?: string; where?: (r: Row) => boolean } = {},
  ): Promise<Row[]> {
    return this.scan(t, { ...o, lower: prefix, upper: [...prefix, top] })
  }
}

const wallClock = (): number => Date.now()

export interface PageSpec {
  types: string
  t: TableDef
  index?: string
  lower: KeyPart[]
  upper: KeyPart[]
  /** Turns the sort key a cursor holds into the key to continue after. */
  seek?: (after: (string | number)[]) => KeyPart[]
  /** Drops rows (tombstones). */
  where?: (r: Row) => boolean
  item: (r: Row) => unknown
  keyOf: (r: Row) => (string | number)[]
}

export class StoreCore {
  /** The database's name in IndexedDB. */
  readonly name: string
  readonly options: StoreOptions
  readonly clock: () => number
  static readonly validator = new ArgsValidator()

  #db: Database | null = null

  /** Armed by a test: the next writing call dies before writing its row `crashAt + 1`. */
  crashAt: number | null = null

  /**
   * Armed by a test: the next writing call is rolled back after its body ran, just before the
   * transaction would have committed (what the browser does when the commit itself fails: the
   * quota, a disk error). The call fails, and nothing of it is written or told.
   */
  abortBeforeCommit = false

  /** Armed by a test: run between the transaction that only removes and the one of the marks. */
  afterRemoveOnly: (() => void) | null = null

  /** The notices of committed calls, until someone takes them (only with `recordNotices`). */
  readonly notices: StorageNotice[] = []

  /** Told the notices of every call that committed and wrote. */
  onNotices: ((notices: StorageNotice[]) => void) | null = null

  /** Told once, when the database is taken from under this store (until it is opened again). */
  onDetached: ((detached: StoreDetached) => void) | null = null

  /** Why this store cannot be used any more, or null while it can (or has never been). */
  detached: StoreDetached | null = null

  /**
   * Set when the database cannot be used (written by a newer release, or not a store this code can
   * open): every call but the opening is refused, with `refusedCode`.
   */
  refused: string | null = null
  refusedCode: string = ErrorCode.schemaTooNew

  /** The conformance harness keeps a handle on a refused store, to load another one over it. */
  #keepRefused = false

  readonly #ops = new Map<string, Op>()

  /** What this connection knows of the chats' numbers of messages. */
  readonly counts = new Counts()
  /** How many times this connection has made room for a refused write. */
  #roomMade = 0

  private constructor(name: string, options: StoreOptions) {
    this.name = name
    this.options = options
    this.clock = options.clock ?? wallClock
  }

  /**
   * Opens (creating it if need be) the database `name`. A database of a newer schema than this
   * code knows is `schema_too_new`.
   */
  static async open(name: string, options: StoreOptions = {}): Promise<StoreCore> {
    const core = new StoreCore(name, options)
    core.#register()
    try {
      await core.#openDb()
    } catch (e) {
      core.#closeDb()
      throw e
    }
    return core
  }

  /**
   * Like `open`, but a refused opening keeps the store (in the refused state): what the
   * conformance harness needs to load another store over it.
   */
  static async openForConformance(name: string, options: StoreOptions = {}): Promise<StoreCore> {
    const core = new StoreCore(name, options)
    core.#keepRefused = true
    core.#register()
    try {
      await core.#openDb()
    } catch (e) {
      if (!(e instanceof StorageError) || e.code !== ErrorCode.schemaTooNew || core.#db === null) {
        throw e
      }
    }
    return core
  }

  #register(): void {
    for (const group of [opsOfChats, opsOfBlobs, opsOfRecords, opsOfSearch]) {
      for (const [name, op] of Object.entries(group(this))) this.#ops.set(name, op)
    }
  }

  // ---- opening

  async #openDb(): Promise<void> {
    // Another database may be behind the name by now, its counters begun again.
    this.counts.clear()
    this.refused = null
    this.refusedCode = ErrorCode.schemaTooNew
    this.detached = null
    try {
      let db: Database
      try {
        db = await openDatabase(this.name, this.options.idbVersion ?? SCHEMA_VERSION, upgrade, {
          blocked: this.options.onBlocked,
          // Another tab or window wants to upgrade (or delete) the database: this connection gets
          // out of its way, and the store refuses everything until it is opened again.
          blocking: (to) => {
            this.#detach(
              to === null ? 'deleted' : 'upgradedElsewhere',
              to === null ? ErrorCode.storeUnusable : ErrorCode.schemaTooNew,
              to === null
                ? 'the database was deleted'
                : `the database is being upgraded to version ${to} by another tab or window`,
            )
            this.#closeDb()
          },
          // The browser closed the connection (the person cleared the site's data, the disk
          // failed).
          terminated: () => {
            this.#detach(
              'closedByBrowser',
              ErrorCode.storeUnusable,
              'the browser closed the database',
            )
            this.#closeDb()
          },
        })
      } catch (e) {
        if (!(e instanceof StorageError) || e.code !== ErrorCode.schemaTooNew) throw e
        // The database is at a version above this code's: the browser refused to open it as an
        // older one. Say which, if the browser can say (it cannot where it has no list of
        // databases: the refusal stands without the number).
        let found: number | null = null
        try {
          found = await versionOf(this.name)
        } catch (err) {
          if (!(err instanceof DatabaseListUnavailable)) throw err
        }
        throw tooNew(found, SCHEMA_VERSION)
      }
      this.#db = db
      await this.#checkVersion()
      // Before anything is read: what was deleted on a full store has its tombstone again.
      await this.finishMarks()
      heldReleases(this.name, this.now())
    } catch (e) {
      if (e instanceof StorageError) {
        this.refused = e.message
        this.refusedCode = e.code
        if (!this.#keepRefused) this.#closeDb()
      }
      throw e
    }
  }

  /**
   * The database was taken from under this store: it refuses every call but the opening from now
   * on, with `code`, and the host is told (once: the first cause stands).
   */
  #detach(reason: DetachReason, code: string, message: string): void {
    if (this.detached !== null) return
    this.refused = message
    this.refusedCode = code
    const d: StoreDetached = { reason, code, message }
    this.detached = d
    try {
      this.onDetached?.(d)
    } catch {
      // a listener's failure is the listener's
    }
  }

  /**
   * Reads `meta`: a newer version is refused, a missing one is a store with nothing in it (what a
   * test's `load {}` leaves: it is made version 1) or a store that says nothing about which schema
   * its data is in (unusable: stamping it would be a guess).
   */
  async #checkVersion(): Promise<void> {
    const v = await this.#run(['meta'], false, (tx) => this.#version(tx), false)
    if (v === null) {
      await this.#run(
        tableDefs.map((t) => t.name),
        true,
        async (tx) => {
          for (const t of tableDefs) {
            const n = await tx.count(t, { lower: [], upper: [top] })
            if (n > 0 && t.name !== 'meta') {
              throw new StorageError(
                ErrorCode.storeUnusable,
                'the database has no schema_version row and holds data: it is corrupt, or not a ' +
                  'store this code made',
              )
            }
          }
          await tx.put(table('meta'), { key: 'schema_version', value: '1' })
        },
        false,
      )
      return
    }
    if (v > SCHEMA_VERSION) throw tooNew(v, SCHEMA_VERSION)
  }

  async #version(tx: Tx): Promise<number | null> {
    const row = await tx.get(table('meta'), ['schema_version'])
    if (row === null) return null
    const n = Number.parseInt(row.value as string, 10)
    return Number.isNaN(n) ? null : n
  }

  #closeDb(): void {
    try {
      this.#db?.close()
    } catch {
      // already closed
    }
    this.#db = null
  }

  /** Closes the store and opens it again over the same database: what a restart does. */
  async reopen(): Promise<void> {
    this.#closeDb()
    this.crashAt = null
    await this.#openDb()
  }

  async close(): Promise<void> {
    this.#closeDb()
  }

  get isOpen(): boolean {
    return this.#db !== null
  }

  /** Tests only: the connection, to look at what the browser sees. */
  get rawDatabase(): Database | null {
    return this.#db
  }

  now(): number {
    return this.clock()
  }

  // ---- calls

  static ownerOf(a: Args): string {
    const o = a.owner
    return typeof o === 'string' ? o : DEFAULT_OWNER
  }

  /** One operation of `spec/ports.json`: `args` are checked against the contract first. */
  async call(op: string, args: Args): Promise<unknown> {
    requireArgs(StoreCore.validator, op, args)
    if (this.refused !== null && op !== 'store.reopen') {
      throw new StorageError(this.refusedCode, this.refused)
    }
    switch (op) {
      case 'store.info':
        return this.#run(['meta'], false, async (tx) => ({
          schemaVersion: await this.#version(tx),
        }))
      case 'store.reopen':
        await this.reopen()
        return {}
    }
    const def = this.#ops.get(op)
    if (!def) throw new StorageError(ErrorCode.invalidArgument, `not implemented: ${op}`)
    const owner = StoreCore.ownerOf(args)
    // Every write stamps (`owner_state`) and re-checks the schema (`meta`).
    const stores = def.write
      ? [...new Set([...def.stores, 'meta', 'owner_state'])]
      : [...def.stores]
    const body = (tx: Tx) => def.run(tx, args, owner)
    const run = async () => {
      let released: Release[] = []
      const result = await this.#run(stores, def.write, async (tx) => {
        const r = await body(tx)
        released = [...tx.released.values()]
        return r
      })
      holdReleases(this.name, released)
      if (op === 'blobs.collect') heldReleases(this.name, this.now())
      return result
    }
    const attempt = async () => {
      if (!def.frees) {
        // A key made again has to find its tombstone, and the spelling it holds, not the gap a
        // delete on a full store left.
        if (def.write && anyMarks(this.name)) await this.finishMarks()
        return run()
      }
      let result: unknown
      try {
        result = await run()
      } catch (e) {
        if (!isFull(e)) throw e
        return this.#removeOnly(stores, body, e)
      }
      // There is room: what an earlier delete on a full store could not write goes in now.
      await this.finishMarks()
      return result
    }
    // The scrub is nobody's request: refused, it waits for the next opening.
    if (!def.write || op === 'tombstones.scrub') return attempt()
    const before = this.#roomMade
    try {
      return await attempt()
    } catch (e) {
      if (!isFull(e)) throw e
      // Made here, or for a call refused beside this one: worth one more try.
      const made = await this.#makeRoom(owner, args).catch(() => false)
      if (!made && before === this.#roomMade) throw e
      return attempt()
    }
  }

  /**
   * A write was refused for lack of room: bytes nothing references go, in one transaction that only
   * removes. First what deletes released (full.ts), where nothing has touched it since and it was
   * put a minute ago or more; then what nobody has touched for an hour. Never a hash the refused
   * call names. Answers whether anything went.
   */
  async #makeRoom(owner: string, args: Args): Promise<boolean> {
    const named = hashesIn(args)
    const now = this.now()
    const listed = heldReleases(this.name, now)
    const releases = listed
      .flatMap((entry) => entry.releases)
      .filter((r) => r.owner === owner && !named.has(r.sha256))
      .sort((a, b) => a.put - b.put)
      .slice(0, ROOM_LOOKS)
    /** Releases there is nothing more to wait for. */
    const done = new Set<Release>()
    let taken = 0
    await this.#run(['meta', 'blobs', 'blob_parts', 'blob_refs'], true, async (tx) => {
      const blobs = table('blobs')
      const held = async (sha: string) =>
        (await tx.count(table('blob_refs'), {
          lower: [owner, sha],
          upper: [owner, sha, top],
        })) > 0
      const take = async (sha: string) => {
        await tx.delPrefix(table('blob_parts'), [owner, sha])
        await tx.del(blobs, [owner, sha])
        taken += 1
      }
      for (const release of releases) {
        if (taken === ROOM_TAKES) return
        const blob = await tx.get(blobs, [owner, release.sha256])
        const used = blob === null || (blob.last_touched as number) > release.at
        if (used || (await held(release.sha256))) {
          done.add(release)
        } else if (now - release.put >= FREE_AFTER_MS) {
          await take(release.sha256)
          done.add(release)
        }
      }
      // Newest first: the oldest of the untouched are what has been referred to for long, and from
      // that end they would use up the looks before an unreferenced one is reached.
      const untouched = await tx.scan(blobs, {
        index: 'touched',
        lower: [owner],
        upper: [owner, now - ROOM_UNTOUCHED_MS],
        desc: true,
        limit: ROOM_LOOKS,
      })
      for (const blob of untouched) {
        if (taken === ROOM_TAKES) return
        const sha = blob.sha256 as string
        if (!named.has(sha) && !(await held(sha))) await take(sha)
      }
    })
    for (const { key, releases } of listed) {
      const left = releases.filter((r) => !done.has(r))
      if (left.length < releases.length) keepReleases(this.name, key, left)
    }
    if (taken > 0) this.#roomMade += 1
    return taken > 0
  }

  // ---- a full store (full.ts)

  /**
   * A delete the browser refused for lack of room, made again removing only. The marks of its
   * tombstones are held before the transaction commits and dropped if it does not, so what was
   * deleted is either whole or gone with its marks held; then they are written, if there is room
   * now. Where the marks cannot be held the delete fails as it did.
   */
  async #removeOnly(
    stores: string[],
    body: (tx: Tx) => Promise<unknown>,
    refused: unknown,
  ): Promise<unknown> {
    let key: string | null = null
    let counters: [string, number][] = []
    let kept: Kept = { marks: [], headers: [], touches: [] }
    let released: Release[] = []
    let result: unknown
    try {
      result = await this.#run(stores, true, async (tx) => {
        tx.kept = { marks: [], headers: [], touches: [] }
        const r = await body(tx)
        kept = tx.kept
        released = [...tx.released.values()]
        if (kept.marks.length > 0) {
          counters = await this.#counters(tx, kept.marks)
          key = holdMarks(this.name, counters, kept.marks)
          if (key === null) throw refused
        }
        return r
      })
    } catch (e) {
      if (key !== null) dropMarks(key)
      throw isFull(e) ? refused : e
    }
    this.afterRemoveOnly?.()
    holdReleases(this.name, released)
    if (key !== null) {
      // No room yet: the marks stay, and the next opening or delete writes them.
      await this.#writeMarks(key, counters, kept.marks, kept).catch(() => {})
    }
    return result
  }

  /** Each owner's change counter, as this transaction found it (it writes none). */
  async #counters(tx: Tx, marks: Mark[]): Promise<[string, number][]> {
    const out: [string, number][] = []
    for (const owner of new Set(marks.map((m) => m.row.owner_id as string))) {
      out.push([owner, await this.#counter(tx, owner)])
    }
    return out
  }

  async #counter(tx: Tx, owner: string): Promise<number> {
    const row = await tx.get(table('owner_state'), [owner])
    return (row?.change_seq as number | null | undefined) ?? 0
  }

  /**
   * Writes the tombstones of the marks under `key`, a batch a transaction, and drops the entry. A
   * mark writes only where no row has its key: the delete did not commit, or the person has made
   * the same key again since - either way the row stays and the mark goes. `now` is what the call
   * that made the marks also has to write.
   */
  async #writeMarks(
    key: string,
    counters: [string, number][],
    marks: Mark[],
    now?: Kept,
  ): Promise<void> {
    const stores = [...SYNCED, 'blobs', 'meta', 'owner_state']
    for (let from = 0; from === 0 || from < marks.length; from += MARK_BATCH) {
      await this.#run(stores, true, async (tx) => {
        // Another database under this name (deleted, and made again): its counter began again.
        for (const [owner, at] of counters) if ((await this.#counter(tx, owner)) < at) return
        const sequences = new Map<string, Awaited<ReturnType<StoreCore['sequence']>>>()
        const sequenceOf = async (owner: string) => {
          let s = sequences.get(owner)
          if (!s) sequences.set(owner, (s = await this.sequence(tx, owner)))
          return s
        }
        for (const mark of marks.slice(from, from + MARK_BATCH)) {
          const t = table(mark.table)
          const pk = t.pk.map((column) => mark.row[column] as KeyPart)
          if ((await tx.get(t, pk)) !== null) continue
          const owner = mark.row.owner_id as string
          const row = mark.stamp
            ? { ...mark.row, change_seq: (await sequenceOf(owner)).stamp().seq }
            : mark.row
          tx.tick()
          await tx.put(t, row)
        }
        if (now && from + MARK_BATCH >= marks.length) {
          for (const header of now.headers) {
            const t = table('chats')
            const owner = header.owner_id as string
            const chat = await tx.get(t, [owner, header.id as string])
            if (chat === null || chat.deleted_at != null) continue
            chat.content_at = Math.max(chat.content_at as number, header.content_at as number)
            chat.change_seq = (await sequenceOf(owner)).stamp().seq
            chat.updated_at = header.updated_at
            await tx.put(t, chat)
          }
          for (const touch of now.touches) {
            const t = table('blobs')
            const blob = await tx.get(t, [touch.owner_id as string, touch.sha256 as string])
            if (blob === null) continue
            if ((touch.last_touched as number) <= (blob.last_touched as number)) continue
            await tx.put(t, { ...blob, last_touched: touch.last_touched })
          }
        }
        for (const s of sequences.values()) await s.save()
      })
    }
    dropMarks(key)
  }

  /**
   * Writes the tombstones that deletes on a full store left as marks, as far as there is room.
   * Never fails: what cannot be written stays for the next time.
   */
  async finishMarks(): Promise<void> {
    for (const { key, counters, marks } of heldMarks(this.name)) {
      await this.#writeMarks(key, counters, marks).catch(() => {})
    }
  }

  /**
   * Runs `body` as one transaction over `stores`: committed when it returns and the browser says
   * the transaction completed, rolled back when it throws. `checkSchema` is false only for the
   * opening's own checks and the conformance harness's load, which writes the very version a test
   * wants to see refused.
   */
  async #run<T>(
    stores: string[],
    write: boolean,
    body: (tx: Tx) => Promise<T>,
    checkSchema = true,
  ): Promise<T> {
    const db = this.#db
    if (db === null) {
      throw new StorageError(
        this.refused !== null ? this.refusedCode : ErrorCode.storeUnusable,
        this.refused ?? 'the store is closed',
      )
    }
    let raw: RawTx
    try {
      raw = db.transaction(stores, write ? 'readwrite' : 'readonly') as unknown as RawTx
    } catch (e) {
      // The connection was closed under us (another tab upgraded or deleted the database).
      throw this.refused !== null ? new StorageError(this.refusedCode, this.refused) : idbError(e)
    }
    // The failure of the transaction is reported to whoever awaits `done`; this keeps a failure
    // nobody awaits (the body threw first) from being an unhandled rejection.
    const done = raw.done
    done.catch(() => undefined)
    const tx = new Tx(raw, write ? this.crashAt : null)
    try {
      if (write && checkSchema) await this.#requireKnownSchema(tx)
      const result = await body(tx)
      if (write && this.abortBeforeCommit) {
        this.abortBeforeCommit = false
        raw.abort()
      }
      try {
        await done
      } catch (e) {
        throw idbError(e, 'the transaction aborted')
      }
      for (const then of tx.committed) then()
      if (write && tx.writes > 0 && tx.pending.length > 0) {
        // The call has committed: nothing that fails from here on may make it look failed.
        if (this.options.recordNotices) this.notices.push(...tx.pending)
        try {
          this.onNotices?.([...tx.pending])
        } catch {
          // a listener's failure is the listener's
        }
      }
      return result
    } catch (e) {
      try {
        raw.abort()
      } catch {
        // already finished or aborting
      }
      try {
        await done
      } catch {
        // the rollback of a failure already being reported
      }
      throw e instanceof StorageError ? e : idbError(e)
    } finally {
      // The armed crash is used up by the first call that writes (died or not).
      if (write && this.crashAt !== null && (tx.writes > 0 || tx.fired)) this.crashAt = null
    }
  }

  /** Runs `body` as a transaction of its own (a test's load, a dump), outside the call table. */
  inTx<T>(
    stores: string[],
    body: (tx: Tx) => Promise<T>,
    o: { write?: boolean; checkSchema?: boolean } = {},
  ): Promise<T> {
    return this.#run(stores, o.write ?? false, body, o.checkSchema ?? true)
  }

  /**
   * Under the write transaction: has another tab moved the store past the schema this code knows
   * since it was opened? Then nothing is written (`schema_too_new`, the call rolled back) and the
   * store refuses everything until it is opened again.
   */
  async #requireKnownSchema(tx: Tx): Promise<void> {
    const v = await this.#version(tx)
    if (v !== null && v > SCHEMA_VERSION) {
      const e = tooNew(v, SCHEMA_VERSION)
      this.#detach('newerSchema', e.code, e.message)
      throw e
    }
  }

  // ---- the rules every operation shares

  /** The owner's next change number; a failed call rolls it back with the rest. */
  async nextSeq(tx: Tx, owner: string): Promise<number> {
    const t = table('owner_state')
    const row = await tx.get(t, [owner])
    const seq = ((row?.change_seq as number | null | undefined) ?? 0) + 1
    await tx.put(t, { owner_id: owner, change_seq: seq, vectors_model: row?.vectors_model ?? null })
    return seq
  }

  /**
   * `stamp` for many rows of one call: the counter is read once and written once, by `save`, which
   * the call must make when it has stamped its rows - and before anything else stamps.
   */
  async sequence(tx: Tx, owner: string) {
    const t = table('owner_state')
    const row = await tx.get(t, [owner])
    const start = (row?.change_seq as number | null | undefined) ?? 0
    let seq = start
    return {
      stamp: (): { seq: number; at: number } => ({ seq: (seq += 1), at: this.now() }),
      save: async (): Promise<void> => {
        if (seq === start) return
        const vectors_model = row?.vectors_model ?? null
        await tx.put(t, { owner_id: owner, change_seq: seq, vectors_model })
      },
    }
  }

  /** What a write stamps on a synced row. */
  async stamp(tx: Tx, owner: string): Promise<{ seq: number; at: number }> {
    return { seq: await this.nextSeq(tx, owner), at: this.now() }
  }

  /**
   * A write that names the key the old store had sets it; one that does not leaves what the row
   * has, so a later ordinary write cannot lose the original key.
   */
  legacyOf(prev: unknown, a: Args, key: string): string | null {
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

  /**
   * A blob row whose parts are what its manifest says: the lengths add up to the size, and there
   * are as many part rows as the manifest has lengths (a count of keys, no bytes are read).
   */
  async wholeBlob(tx: Tx, r: Row): Promise<boolean> {
    if (!intactBlob(r)) return false
    const owner = r.owner_id as string
    const sha = r.sha256 as string
    const n = await tx.count(table('blob_parts'), { lower: [owner, sha], upper: [owner, sha, top] })
    return n === lensOf(r)!.length
  }

  /** A complete blob: its row says complete and its parts are what the row says. */
  async completeBlob(tx: Tx, owner: string, sha: string): Promise<boolean> {
    const r = await tx.get(table('blobs'), [owner, sha])
    return r !== null && r.complete === 1 && (await this.wholeBlob(tx, r))
  }

  async requireBlob(tx: Tx, owner: string, sha: string): Promise<void> {
    if (!(await this.completeBlob(tx, owner, sha))) {
      throw new StorageError(ErrorCode.blobMissing, `no complete blob ${sha}`)
    }
  }

  /** The bytes were used now: the collector's grace counts from the last time. */
  async touchBlob(tx: Tx, owner: string, sha: string): Promise<number | null> {
    const t = table('blobs')
    const b = await tx.get(t, [owner, sha])
    if (b === null) return null
    tx.tick()
    const at = this.now()
    if (at > b.last_touched) b.last_touched = at
    await tx.put(t, b)
    return b.last_touched as number
  }

  /** Makes `holder`'s references exactly `want` (sha256 names); each must be a complete blob. */
  async setRefs(
    tx: Tx,
    owner: string,
    kind: string,
    holder: string,
    want: string[],
    check = true,
  ): Promise<void> {
    if (check) {
      for (const sha of want) await this.requireBlob(tx, owner, sha)
    }
    const refs = table('blob_refs')
    const have = await this.holderRefs(tx, owner, kind, holder)
    for (const sha of have) {
      if (!want.includes(sha)) {
        tx.tick()
        await tx.del(refs, [owner, sha, kind, holder])
        await this.touchBlob(tx, owner, sha)
      }
    }
    for (const sha of want) {
      if (!have.includes(sha)) {
        tx.tick()
        await tx.put(refs, { owner_id: owner, sha256: sha, ref_kind: kind, ref_id: holder })
      }
    }
  }

  /** The hashes `holder` references, in code-point order. */
  async holderRefs(tx: Tx, owner: string, kind: string, holder: string): Promise<string[]> {
    const rows = await tx.prefixRows(table('blob_refs'), [owner, kind, holder], { index: 'holder' })
    return rows.map((r) => r.sha256 as string)
  }

  /**
   * The hashes each holder whose id starts with `prefix` references, by holder, in one read: for an
   * operation that asks about many holders at once (the messages of a chat).
   */
  async refsUnder(
    tx: Tx,
    owner: string,
    kind: string,
    prefix: string,
  ): Promise<Map<string, string[]>> {
    const rows = await tx.scan(table('blob_refs'), {
      index: 'holder',
      lower: [owner, kind, prefix],
      // The first string past every one that starts with `prefix`.
      upper: [
        owner,
        kind,
        prefix.slice(0, -1) + String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1),
      ],
      upperOpen: true,
    })
    const out = new Map<string, string[]>()
    for (const r of rows) {
      const holder = r.ref_id as string
      const held = out.get(holder)
      if (held) held.push(r.sha256 as string)
      else out.set(holder, [r.sha256 as string])
    }
    return out
  }

  /**
   * Releases every reference `holder` held. A delete says when the holder was last written: on a
   * full store the bytes then go with it (`#freeBlob`); otherwise the collector takes them after
   * the grace.
   */
  async dropRefs(
    tx: Tx,
    owner: string,
    kind: string,
    holder: string,
    writtenAt?: number,
  ): Promise<void> {
    for (const sha of await this.holderRefs(tx, owner, kind, holder)) {
      tx.tick()
      await tx.del(table('blob_refs'), [owner, sha, kind, holder])
      const full = tx.kept !== null && writtenAt !== undefined
      if (full && (await this.#freeBlob(tx, owner, sha, writtenAt))) {
        // Another holder of this delete may have listed them.
        tx.released.delete(`${owner}/${sha}`)
        continue
      }
      if (writtenAt === undefined) await this.touchBlob(tx, owner, sha)
      else await this.#release(tx, owner, sha)
    }
  }

  /**
   * Touches the bytes a delete releases, and notes them for a write that finds no room later: when
   * they were put, and when they were released.
   */
  async #release(tx: Tx, owner: string, sha: string): Promise<void> {
    const b = await tx.get(table('blobs'), [owner, sha])
    const at = await this.touchBlob(tx, owner, sha)
    if (b === null || at === null) return
    const name = `${owner}/${sha}`
    const put = tx.released.get(name)?.put ?? (b.last_touched as number)
    tx.released.set(name, { owner, sha256: sha, put, at })
  }

  /**
   * The one exception to the grace, on a full store only: the bytes a delete has just released go
   * in its own transaction, if nothing else references them, nothing has touched them since their
   * holder was written, and that touch is a minute old. Bytes stored a moment ago may be about to
   * be referenced by a write that has not run yet (another tab's): the collector takes those.
   */
  async #freeBlob(tx: Tx, owner: string, sha: string, writtenAt: number): Promise<boolean> {
    const held = await tx.count(table('blob_refs'), {
      lower: [owner, sha],
      upper: [owner, sha, top],
    })
    if (held > 0) return false
    const blob = await tx.get(table('blobs'), [owner, sha])
    if (blob === null) return false
    const touched = blob.last_touched as number
    if (touched > writtenAt || this.now() - touched < FREE_AFTER_MS) return false
    await tx.delPrefix(table('blob_parts'), [owner, sha])
    await tx.del(table('blobs'), [owner, sha])
    return true
  }

  /**
   * Marks a row deleted: a fresh change number, `deletedAt` now, and nothing left of what it held,
   * in the one write (tombstone.ts).
   */
  async tombstone(tx: Tx, tableName: string, pk: KeyPart[], owner: string): Promise<void> {
    const t = table(tableName)
    const s = await this.stamp(tx, owner)
    tx.tick()
    const row = await tx.get(t, pk)
    if (row === null) return
    row.change_seq = s.seq
    row.updated_at = s.at
    row.deleted_at = s.at
    await tx.bury(t, blanked(tableName, row))
  }

  /**
   * A chat's header after its content changed. `contentAt` only moves forward: a window whose
   * clock is behind cannot put a chat back.
   */
  async touchChat(tx: Tx, owner: string, chatId: string, contentAt: number): Promise<void> {
    const s = await this.stamp(tx, owner)
    tx.tick()
    const t = table('chats')
    const row = await tx.get(t, [owner, chatId])
    if (row === null) return
    if (contentAt > row.content_at) row.content_at = contentAt
    row.change_seq = s.seq
    row.updated_at = s.at
    await tx.put(t, row)
  }

  // ---- paging

  /**
   * One keyset page of the rows of a table between `lower` and `upper` (key parts). `seek` turns
   * the sort key a cursor holds into the key to continue after (the index may keep a number
   * negated); `where` drops rows (tombstones); the page's size comes from `limit`.
   */
  async page(
    tx: Tx,
    op: string,
    a: Args,
    owner: string,
    spec: PageSpec,
  ): Promise<{ items: unknown[]; next?: string }> {
    const rawLimit = a.limit
    const limit = rawLimit == null ? PAGE_DEFAULT : Math.trunc(rawLimit as number)
    if (limit < 1 || limit > PAGE_MAX) {
      throw new StorageError(ErrorCode.invalidArgument, `limit must be 1..${PAGE_MAX}`)
    }
    const bind = bindingOf(a, owner)
    let from = spec.lower
    let open = false
    const cursor = a.cursor
    if (typeof cursor === 'string') {
      const after = decodeCursor(op, bind, spec.types, cursor)
      from = spec.seek!(after)
      open = true
    }
    const rows = await tx.scan(spec.t, {
      index: spec.index,
      lower: from,
      upper: spec.upper,
      lowerOpen: open,
      limit: limit + 1,
      where: spec.where,
    })
    const more = rows.length > limit
    const shown = more ? rows.slice(0, limit) : rows
    const out: { items: unknown[]; next?: string } = { items: shown.map((r) => spec.item(r)) }
    if (more) out.next = encodeCursor(op, bind, spec.keyOf(shown[shown.length - 1]!))
    return out
  }
}

/** The refusal of a store of a newer schema than `known`. */
export const tooNew = (found: number | null, known: number): StorageError =>
  new StorageError(
    ErrorCode.schemaTooNew,
    found === null
      ? `the store is at a schema version above this code's; this code knows up to ${known}`
      : `the store is at schema version ${found}; this code knows up to ${known}`,
  )

/**
 * The migrator: brings the object stores to this code's version, in the `versionchange`
 * transaction (so it is one step: a failure leaves the database as it was).
 */
const upgrade = (db: Database, tx: RawTx, old: number): void => {
  if (old < 1) {
    for (const t of tableDefs) {
      const s = db.createObjectStore(t.name, { keyPath: PK_PROPERTY })
      for (const ix of t.indexes) s.createIndex(ix.name, indexProperty(ix))
    }
    tx.objectStore('meta')
      .put(rowToStored(table('meta'), { key: 'schema_version', value: '1' }))
      .catch(() => undefined)
  }
  // Version n+1: `if (old < n + 1) { ... }` here, and `SCHEMA_VERSION` raised in ports.ts.
}
