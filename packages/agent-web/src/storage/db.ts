import { openDB, type IDBPDatabase } from 'idb'

export interface AgentWebDBOptions {
  /** Database name (default 'agent-web'). Use a distinct name to isolate apps. */
  dbName?: string
}

export const KEYS_STORE = 'keys'
export const SECRETS_STORE = 'secrets'
export const SESSIONS_STORE = 'sessions'
export const FILES_STORE = 'files'
export const RUNS_STORE = 'runs'

// v1: keys, secrets, sessions. v2: + files (the virtual file system). v3: + runs (checkpoints).
const DB_VERSION = 3

let cache = new Map<string, Promise<IDBPDatabase>>()

/**
 * The single owner of the IndexedDB database. Every persistent store — the
 * non-extractable crypto key, encrypted secrets, and session transcripts —
 * lives under ONE database name + version. Centralising `openDB` here prevents
 * the classic bug where two modules open the same DB name with different store
 * sets and the second call throws a VersionError.
 *
 * One connection per name, shared by every store of the page - and never in another tab's way:
 * when another connection asks to delete or upgrade the database (`versionchange`: another tab's
 * `indexedDB.deleteDatabase`, or a newer copy of this package), this one is closed at once, so
 * that request goes ahead instead of waiting (blocked) for this tab to close. The browser lets the
 * transactions already under way finish first. A connection the browser closed by itself (site
 * data cleared, storage gone) is let go too. Either way the next use opens the database again:
 * after a deletion that is a NEW, EMPTY database at this version (every store of this package
 * starts from nothing - no key, no secret, no session, no file); after an upgrade by a newer copy,
 * the open fails with a `VersionError` until the page is reloaded with that copy.
 */
export const openAgentWebDB = (opts: AgentWebDBOptions = {}): Promise<IDBPDatabase> => {
  const name = opts.dbName ?? 'agent-web'
  let p = cache.get(name)
  if (!p) {
    const opened: Promise<IDBPDatabase> = openDB(name, DB_VERSION, {
      upgrade(db) {
        // Idempotent by store: an existing v1 database gains only what it lacks.
        if (!db.objectStoreNames.contains(KEYS_STORE)) db.createObjectStore(KEYS_STORE)
        if (!db.objectStoreNames.contains(SECRETS_STORE)) db.createObjectStore(SECRETS_STORE)
        if (!db.objectStoreNames.contains(SESSIONS_STORE)) db.createObjectStore(SESSIONS_STORE)
        if (!db.objectStoreNames.contains(FILES_STORE)) db.createObjectStore(FILES_STORE)
        if (!db.objectStoreNames.contains(RUNS_STORE)) db.createObjectStore(RUNS_STORE)
      },
      // Another connection (another tab, or this one) deletes or upgrades the database: let it.
      blocking(_current, _next, event) {
        forget(name, opened)
        ;(event.target as IDBDatabase).close()
      },
      // Closed by the browser, not by us: a dead connection must not stay cached.
      terminated() {
        forget(name, opened)
      },
    })
    p = opened
    cache.set(name, p)
    // A failed open (private mode, storage denied) must not stay cached, or
    // every later call would replay the same rejection forever.
    p.catch(() => forget(name, opened))
  }
  return p
}

/** Drop `name`'s cached connection - only if it is still `p` (a newer one stays). */
const forget = (name: string, p: Promise<IDBPDatabase>): void => {
  if (cache.get(name) === p) cache.delete(name)
}

/** Test hook: drop cached connections so a fresh (e.g. fake-indexeddb) DB is opened. */
export const _resetDBCache = (): void => {
  cache = new Map()
}
