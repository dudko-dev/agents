import { openDB, type IDBPDatabase } from 'idb'

export interface AgentWebDBOptions {
  /** Database name (default 'agent-web'). Use a distinct name to isolate apps. */
  dbName?: string
  /**
   * The schema version to open the database at, at least this package's own (`3`). Without it the
   * database is opened at the version it is at, and upgraded only when it is below `3` or does not
   * exist: a host that never sets it is never moved to a version it cannot go back from.
   *
   * For an app that moves its data out of the database and wants every older copy of itself shut
   * out of what it left (an older copy opens at its own, lower, version and gets `VersionError`):
   * the stores of this package are the same at every version from `3`, an upgrade only adds what
   * is missing.
   *
   * The version a page asks for is the version of the page, for each name, until it is reloaded:
   * the openers of that page that name none use it too - also after the database was deleted or the
   * connection closed, so what comes back is not left at `3`. A connection opened without one at a
   * lower version is closed (the package's operations on it finish first) and the database opened
   * again at this one. A second, different, version of one name is refused. A version the database
   * is already above fails with `VersionError`.
   */
  version?: number
}

export const KEYS_STORE = 'keys'
export const SECRETS_STORE = 'secrets'
export const SESSIONS_STORE = 'sessions'
export const FILES_STORE = 'files'
export const RUNS_STORE = 'runs'

// v1: keys, secrets, sessions. v2: + files (the virtual file system). v3: + runs (checkpoints).
const DB_VERSION = 3

const STORES = [KEYS_STORE, SECRETS_STORE, SESSIONS_STORE, FILES_STORE, RUNS_STORE]

/** A connection of the page to one database. */
interface Connection {
  /** The version it was opened for; none: whatever the database is at. */
  readonly version: number | undefined
  db: Promise<IDBPDatabase>
  /** The open database, once it is. */
  open?: IDBPDatabase
  /** Operations of this package using it: a move of the page to a version waits for them. */
  users: number
  readonly waiting: (() => void)[]
}

let cache = new Map<string, Connection>()
/** The version the page asked for, by name: kept for its life, whatever becomes of a connection. */
let asked = new Map<string, number>()
/** Databases closed under us (another tab's delete or upgrade, the browser): not used again. */
const lost = new WeakSet<IDBPDatabase>()

/** Open `name` at `version` (none: as it is) with every store of this package, or fail. */
const openAt = async (name: string, version: number | undefined): Promise<IDBPDatabase> => {
  let db: IDBPDatabase | undefined
  db = await openDB(name, version, {
    upgrade(upgrading) {
      // Idempotent by store: an existing v1 database gains only what it lacks.
      for (const store of STORES) {
        if (!upgrading.objectStoreNames.contains(store)) upgrading.createObjectStore(store)
      }
    },
    // Another connection (another tab, or this one) deletes or upgrades the database: let it.
    blocking(_current, _next, event) {
      if (db) lost.add(db)
      ;(event.target as IDBDatabase).close()
    },
    // Closed by the browser, not by us.
    terminated() {
      if (db) lost.add(db)
    },
  })
  const missing = STORES.filter((store) => !db.objectStoreNames.contains(store))
  if (missing.length > 0) {
    db.close()
    throw new Error(
      `"${name}" is at version ${db.version} without the object stores this package needs ` +
        `(${missing.join(', ')}): it is not a database of this package`,
    )
  }
  return db
}

/**
 * `name` at `version`; with none, at the version it is at - this package's own when it is below
 * that or absent. A database above it is opened as it is: never upgraded, never written.
 */
const openVersion = async (name: string, version: number | undefined): Promise<IDBPDatabase> => {
  if (version !== undefined) return openAt(name, version)
  for (;;) {
    try {
      return await openAt(name, DB_VERSION)
    } catch (err) {
      if ((err as { name?: string }).name !== 'VersionError') throw err
    }
    const db = await openAt(name, undefined)
    if (db.version >= DB_VERSION) return db
    // Deleted between the two opens, and made again (at 1) by the second: once more.
    db.close()
  }
}

/** When no operation of this package is using `c`. */
const idle = (c: Connection): Promise<void> =>
  c.users === 0 ? Promise.resolve() : new Promise((done) => c.waiting.push(done))

const release = (c: Connection): void => {
  c.users -= 1
  if (c.users === 0) for (const done of c.waiting.splice(0)) done()
}

/**
 * The page now has a version for a database it holds a connection to that was opened without one:
 * that very connection when the database is at that version; else it is closed - once this
 * package's operations on it are done; its transactions finish before the upgrade starts - and the
 * database opened at the version.
 */
const move = async (name: string, from: Connection, version: number): Promise<IDBPDatabase> => {
  const db = await from.db.catch(() => undefined)
  if (db && !lost.has(db)) {
    if (db.version === version) return db
    await idle(from)
    db.close()
  }
  return openVersion(name, version)
}

/** The connection an opener of `name` that asks for `version` (or none) is to use. */
const connectionFor = (name: string, version: number | undefined): Connection => {
  if (version !== undefined) {
    const earlier = asked.get(name)
    if (earlier !== undefined && earlier !== version) {
      throw new Error(
        `this page asked for version ${earlier} of "${name}", not ${version}: ` +
          'a page uses one version of a database',
      )
    }
    asked.set(name, version)
  }
  const wanted = asked.get(name)
  let held = cache.get(name)
  if (held?.open && lost.has(held.open)) held = undefined
  if (held && held.version === wanted) return held
  const opening =
    held && wanted !== undefined ? move(name, held, wanted) : openVersion(name, wanted)
  const c: Connection = { version: wanted, users: 0, waiting: [], db: opening }
  c.db = opening.then((db) => (c.open = db))
  cache.set(name, c)
  // A failed open (private mode, storage denied) must not stay cached, or
  // every later call would replay the same rejection forever.
  c.db.catch(() => {
    if (cache.get(name) === c) cache.delete(name)
  })
  return c
}

/** `version` as given, or the error that says why it is none. */
const checked = (name: string, version: number | undefined): number | undefined => {
  if (version === undefined) return undefined
  if (Number.isSafeInteger(version) && version >= DB_VERSION) return version
  throw new RangeError(
    `the version of "${name}" must be a whole number of at least ${DB_VERSION}, ` +
      `not ${JSON.stringify(version) ?? String(version)}`,
  )
}

/**
 * The page's connection for `opts`, counted as in use (`release` it) - the one that took its place
 * while it was being opened, if one did.
 */
const acquire = async (opts: AgentWebDBOptions): Promise<[Connection, IDBPDatabase]> => {
  const name = opts.dbName ?? 'agent-web'
  let c = connectionFor(name, checked(name, opts.version))
  for (;;) {
    let db: IDBPDatabase | undefined
    let failure: unknown
    try {
      db = await c.db
    } catch (err) {
      failure = err
    }
    const now = cache.get(name)
    if (now && now !== c) {
      c = now
      continue
    }
    if (!db) throw failure
    c.users += 1
    return [c, db]
  }
}

/**
 * The single owner of the IndexedDB database. Every persistent store — the
 * non-extractable crypto key, encrypted secrets, and session transcripts —
 * lives under ONE database name + version. Centralising `openDB` here prevents
 * the classic bug where two modules open the same DB name with different store
 * sets and the second call throws a VersionError.
 *
 * One connection per name, shared by every store of the page - and never in another tab's way:
 * when another connection asks to delete or upgrade the database (`versionchange`: another tab's
 * `indexedDB.deleteDatabase`, or an upgrade there), this one is closed at once, so that request
 * goes ahead instead of waiting (blocked) for this tab to close. The browser lets the
 * transactions already under way finish first. A connection the browser closed by itself (site
 * data cleared, storage gone) is let go too. Either way the next use opens the database again:
 * after a deletion that is a NEW, EMPTY database (every store of this package starts from
 * nothing - no key, no secret, no session, no file); after an upgrade, the database at its new
 * version - unless the page asked for one (`version`), which a newer database refuses
 * (`VersionError`) until the page is reloaded with a copy that asks for more.
 *
 * Take the handle again for each operation: one kept across awaits can be closed - by another
 * tab's delete or upgrade, or by this page moving to a `version`.
 */
export const openAgentWebDB = async (opts: AgentWebDBOptions = {}): Promise<IDBPDatabase> => {
  const [c, db] = await acquire(opts)
  release(c)
  return db
}

/**
 * One operation of a store of this package: `f` runs on the page's connection, which a move of the
 * page to a `version` does not close under it. `f` must not open the database itself (the move
 * would wait for `f`, and `f` for the move).
 */
export const withAgentWebDB = async <T>(
  opts: AgentWebDBOptions,
  f: (db: IDBPDatabase) => Promise<T>,
): Promise<T> => {
  const [c, db] = await acquire(opts)
  try {
    return await f(db)
  } finally {
    release(c)
  }
}

/** Test hook: a page loaded anew (no connection cached, no version asked for). */
export const _resetDBCache = (): void => {
  cache = new Map()
  asked = new Map()
}
