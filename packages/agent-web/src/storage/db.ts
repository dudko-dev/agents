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
   * is already above fails with `VersionError`; the connection the page holds is left as it is, and
   * a version that did not open is not remembered.
   *
   * The move closes the connection a handle from `openAgentWebDB` was taken on: a handle kept
   * across awaits is dead after it - take it again for each operation.
   */
  version?: number
  /**
   * Called when the upgrade an open needs is held back: another connection to the database - a tab
   * still running something that does not close on `versionchange` - is in the way. The open goes
   * on waiting and finishes once that connection closes; meanwhile every call on the database
   * waits, and a page can say "close the other windows". Once for each wait.
   */
  onBlocked?: () => void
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
/**
 * The version the page asked for, by name: once it has been had (`opened`), kept for the life of
 * the page, whatever becomes of a connection. One that did not open is forgotten.
 */
let asked = new Map<string, { readonly version: number; opened: boolean }>()
/** The `onBlocked` of the openers now waiting, by name (how many wait with each). */
let listeners = new Map<string, Map<() => void, number>>()
/** The names whose open is held back at the moment. */
let heldBack = new Set<string>()
/** Databases closed under us (another tab's delete or upgrade, the browser): not used again. */
const lost = new WeakSet<IDBPDatabase>()

/** A listener of a host's: what it throws is its own, never the open's. */
const tell = (listener: () => void): void => {
  try {
    listener()
  } catch (err) {
    console.warn('[agent-web] onBlocked threw:', err)
  }
}

/** `listener` hears of a held-back open of `name` while its opener waits - at once, if one is. */
const listen = (name: string, listener: () => void): (() => void) => {
  const of = listeners.get(name) ?? new Map<() => void, number>()
  listeners.set(name, of)
  const waiting = of.get(listener) ?? 0
  of.set(listener, waiting + 1)
  if (waiting === 0 && heldBack.has(name)) tell(listener)
  return () => {
    const left = (of.get(listener) ?? 1) - 1
    if (left > 0) of.set(listener, left)
    else of.delete(listener)
  }
}

/** Open `name` at `version` (none: as it is) with every store of this package, or fail. */
const openAt = async (name: string, version: number | undefined): Promise<IDBPDatabase> => {
  let db: IDBPDatabase | undefined
  try {
    db = await openDB(name, version, {
      upgrade(upgrading) {
        // Idempotent by store: an existing v1 database gains only what it lacks.
        for (const store of STORES) {
          if (!upgrading.objectStoreNames.contains(store)) upgrading.createObjectStore(store)
        }
      },
      // A connection of another's does not close: the upgrade waits for it.
      blocked() {
        heldBack.add(name)
        for (const listener of [...(listeners.get(name)?.keys() ?? [])]) tell(listener)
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
  } finally {
    heldBack.delete(name)
  }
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

/** As IndexedDB refuses a version below the database's, for one the page can see is below. */
const above = (name: string, open: number, asked: number): DOMException =>
  new DOMException(
    `"${name}" is open at version ${open}, above the version ${asked} asked for`,
    'VersionError',
  )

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
    if (db.version > version) throw above(name, db.version, version)
    await idle(from)
    lost.add(db)
    db.close()
  }
  return openVersion(name, version)
}

/** The connection an opener of `name` that asks for `version` (or none) is to use. */
const connectionFor = (name: string, version: number | undefined): Connection => {
  let held = cache.get(name)
  if (held?.open && lost.has(held.open)) held = undefined
  if (version !== undefined) {
    const pin = asked.get(name)
    if (pin && pin.version !== version) {
      throw new Error(
        `this page asked for version ${pin.version} of "${name}", not ${version}: ` +
          'a page uses one version of a database',
      )
    }
    // The page already has the database above it: refused, and nothing of the page changes.
    if (held?.open && held.open.version > version) throw above(name, held.open.version, version)
    if (!pin) asked.set(name, { version, opened: false })
  }
  const wanted = asked.get(name)?.version
  if (held && held.version === wanted) return held
  const from = held
  const opening =
    from && wanted !== undefined ? move(name, from, wanted) : openVersion(name, wanted)
  const c: Connection = { version: wanted, users: 0, waiting: [], db: opening }
  c.db = opening.then((db) => {
    const pin = asked.get(name)
    if (pin && pin.version === wanted) pin.opened = true
    return (c.open = db)
  })
  cache.set(name, c)
  // A failed open (private mode, storage denied) must not stay cached, or
  // every later call would replay the same rejection forever.
  c.db.catch(() => {
    // Nor is a version that never opened the page's.
    const pin = asked.get(name)
    if (pin && pin.version === wanted && !pin.opened) asked.delete(name)
    if (cache.get(name) !== c) return
    // What a move started from is still the page's, unless the move closed it.
    if (from?.open && !lost.has(from.open)) cache.set(name, from)
    else cache.delete(name)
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
  const version = checked(name, opts.version)
  const unlisten = opts.onBlocked ? listen(name, opts.onBlocked) : undefined
  try {
    let c = connectionFor(name, version)
    for (;;) {
      let db: IDBPDatabase
      try {
        db = await c.db
      } catch (err) {
        // The failure of a version the caller asked for is its own. One that asked for none goes on
        // with what the page has now: another opener's version that did not open is forgotten.
        const now = cache.get(name)
        const forgotten = c.version !== undefined && asked.get(name)?.version !== c.version
        if (version === undefined && ((now && now !== c) || forgotten)) {
          c = connectionFor(name, undefined)
          continue
        }
        throw err
      }
      const now = cache.get(name)
      if (now && now !== c) {
        c = now
        continue
      }
      c.users += 1
      return [c, db]
    }
  } finally {
    unlisten?.()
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
  listeners = new Map()
  heldBack = new Set()
}
