// IndexedDB through `idb` (Jake Archibald's promise wrapper, ISC): the few things the engine needs
// in one place.
//
// The rule of the whole package, made here: a transaction lives only as long as requests are issued
// from the callbacks of the ones before it (the microtasks after a callback count), so nothing
// inside a transaction may wait for anything but an IndexedDB request. `idb`'s promises are
// requests completed from their own `success` / `error` events and nothing else, so awaiting them
// is safe; awaiting anything else (a `fetch`, a timer, `crypto.subtle`) inside a call is not, which
// is why the SHA-256 of a blob is a synchronous one (sha256.ts).
import { deleteDB, openDB, type IDBPDatabase, type IDBPTransaction } from 'idb'
import { ErrorCode, StorageError } from './ports.ts'

export type Database = IDBPDatabase<unknown>
// Typed as a writable one: the engine only calls a write on a transaction it opened `readwrite`,
// and a `readonly` one is the same object with the writes refused by the browser.
export type RawTx = IDBPTransaction<unknown, string[], 'readwrite'>

/** The database factory of the page, or `store_unusable` where there is none. */
export const idbFactory = (): IDBFactory => {
  const factory = (globalThis as { indexedDB?: IDBFactory }).indexedDB
  if (!factory) throw new StorageError(ErrorCode.storeUnusable, 'this browser has no IndexedDB')
  return factory
}

/** The `name` and `message` of what was thrown, when it is a JS error (a `DOMException`). */
export const domError = (e: unknown): { name: string; message: string } | null => {
  try {
    if (typeof e === 'object' && e !== null && typeof (e as { name?: unknown }).name === 'string') {
      const o = e as { name: string; message?: unknown }
      return { name: o.name, message: typeof o.message === 'string' ? o.message : '' }
    }
  } catch {
    // an object whose properties throw: not one we can read
  }
  return null
}

/** The text of whatever was thrown, for a message: never throws, whatever the value is. */
export const describe = (e: unknown): string => {
  try {
    if (e instanceof Error) return e.message
    return String(e)
  } catch {
    return 'an error that cannot be turned into text'
  }
}

/** A failure of IndexedDB as the error of this package. */
export const idbError = (cause: unknown, what?: string): StorageError => {
  if (cause instanceof StorageError) return cause
  const dom = domError(cause)
  const prefix = what === undefined ? '' : `${what}: `
  if (dom === null) return new StorageError(ErrorCode.internal, `${prefix}${describe(cause)}`)
  if (dom.name === 'QuotaExceededError') {
    return new StorageError(
      ErrorCode.quotaExceeded,
      `${prefix}the browser has no room left: ${dom.message}`,
    )
  }
  if (dom.name === 'VersionError') {
    return new StorageError(
      ErrorCode.schemaTooNew,
      `${prefix}the database is newer: ${dom.message}`,
    )
  }
  return new StorageError(ErrorCode.internal, `${prefix}${dom.name}: ${dom.message}`)
}

export interface OpenHooks {
  /**
   * Told when another connection (a tab of an older release, which does not close at
   * `versionchange`) keeps an upgrade waiting. The open is not failed, and no time limit is put on
   * it: it goes through the moment that connection closes, so what a host does with the call is its
   * own (tell the person to close the other windows, and go on waiting).
   */
  blocked?: () => void
  /**
   * Told when another tab asks for a newer version of the database, or to delete it, while this
   * connection is open (`versionchange`): `to` is the version asked for, null for a delete. The
   * connection must be closed for it to go ahead.
   */
  blocking?: (to: number | null) => void
  /** Told when the browser closed the connection by itself (site data cleared, disk failure). */
  terminated?: () => void
}

/**
 * Opens (creating, upgrading) the database `name` at `version`. `upgrade` runs in the
 * `versionchange` transaction with the version the database had (0: new); when it throws, the
 * upgrade is rolled back and the open fails with its cause.
 */
export const openDatabase = async (
  name: string,
  version: number,
  upgrade: (db: Database, tx: RawTx, oldVersion: number) => void,
  hooks: OpenHooks = {},
): Promise<Database> => {
  let failure: { error: unknown } | null = null
  try {
    return await openDB(name, version, {
      upgrade(db, oldVersion, _newVersion, tx) {
        try {
          upgrade(db, tx as unknown as RawTx, oldVersion)
        } catch (error) {
          failure = { error }
          try {
            tx.abort()
          } catch {
            // already aborting
          }
        }
      },
      blocked: () => hooks.blocked?.(),
      blocking: (_current, blockedVersion) => hooks.blocking?.(blockedVersion),
      terminated: () => hooks.terminated?.(),
    })
  } catch (error) {
    throw idbError(failure !== null ? (failure as { error: unknown }).error : error, `open ${name}`)
  }
}

/** The browser cannot list its databases: `indexedDB.databases()` is missing or failed. */
export class DatabaseListUnavailable extends Error {
  readonly cause: unknown
  constructor(cause: unknown) {
    super(`the browser cannot list its databases: ${describe(cause)}`)
    this.name = 'DatabaseListUnavailable'
    this.cause = cause
  }
}

/**
 * The version of an existing database (the newer one a refused opening found), or null if there
 * is none. Asks the browser for its list of databases, so it never creates or upgrades anything.
 *
 * Throws `DatabaseListUnavailable` where the browser cannot list: "I cannot tell" is not "there is
 * none", and a caller that treats the two alike takes a database it could not see for one it is
 * free to make.
 */
export const versionOf = async (name: string): Promise<number | null> => {
  const factory = idbFactory()
  let infos: IDBDatabaseInfo[]
  try {
    if (typeof factory.databases !== 'function') throw new Error('indexedDB.databases is missing')
    infos = await factory.databases()
  } catch (e) {
    throw new DatabaseListUnavailable(e)
  }
  for (const info of infos) {
    if (info.name === name) return info.version ?? 0
  }
  return null
}

/**
 * Deletes the database `name`. Waits for the other connections to close (each of ours does when
 * it hears `versionchange`); `blocked` is told when something keeps it waiting.
 */
export const deleteDatabase = async (name: string, blocked?: () => void): Promise<void> => {
  try {
    idbFactory()
    await deleteDB(name, { blocked: () => blocked?.() })
  } catch (e) {
    throw idbError(e, `delete ${name}`)
  }
}
