// What a start finds of the data of before the storage ports, only by reading: nothing here creates
// a database, raises a version or writes a record.
import { OLD_DATABASES, STEPS, isHalfMade } from '@dudko.dev/agent-store-indexeddb/move'
import { BUILT_IN_VERSIONS, STORAGE, storageKey } from '../storage.ts'
import type { OldData } from './decide.ts'

/** The database as it is, or null where there is none: an open that would create it is aborted. */
const openIfThere = (name: string): Promise<IDBDatabase | null> =>
  new Promise((resolve, reject) => {
    const req = indexedDB.open(name)
    let absent = false
    req.onupgradeneeded = () => {
      absent = true
      req.transaction?.abort()
    }
    req.onsuccess = () => {
      const db = req.result
      // Never in the way of a move, here or in another tab.
      db.onversionchange = () => db.close()
      resolve(db)
    }
    req.onerror = (event) => {
      if (!absent) return reject(req.error)
      event.preventDefault()
      resolve(null)
    }
  })

const asked = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })

const count = async (db: IDBDatabase, store: string): Promise<number> =>
  db.objectStoreNames.contains(store)
    ? asked(db.transaction(store, 'readonly').objectStore(store).count())
    : 0

/** The newest `updatedAt` of a store's records; 0 where there is none. */
const newest = async (db: IDBDatabase, store: string): Promise<number> => {
  if (!db.objectStoreNames.contains(store)) return 0
  return new Promise((resolve, reject) => {
    let at = 0
    const req = db.transaction(store, 'readonly').objectStore(store).openCursor()
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const cursor = req.result
      if (!cursor) return resolve(at)
      const value = (cursor.value as { updatedAt?: unknown } | null)?.updatedAt
      if (typeof value === 'number' && Number.isFinite(value) && value > at) at = value
      cursor.continue()
    }
  })
}

/** The databases the move raises, with the version it raises each to. */
const OLD = Object.entries(OLD_DATABASES)

export interface OldFound {
  data: OldData
  /** The version of each old database that is there. */
  versions: Record<string, number>
  /** A provider key in the vault, or the app's settings in `localStorage`. */
  left: boolean
  /** The databases at the raised version that lack a store of theirs. */
  halfMade: string[]
}

/**
 * `countRecords`: false where the new store holds the move's marker. `decide` asks whether the old
 * stores have records only without it (what was lost), and a count of thousands takes its time at
 * every start.
 */
export const probeOld = async ({ countRecords = true } = {}): Promise<OldFound> => {
  const versions: Record<string, number> = {}
  let records = false
  let keys = false
  const halfMade: string[] = []
  for (const [name] of OLD) {
    const db = await openIfThere(name)
    if (!db) continue
    try {
      versions[name] = db.version
      if (isHalfMade(name, db.version, db.objectStoreNames)) halfMade.push(name)
      for (const step of STEPS) {
        if (records || !countRecords) break
        if (step.database === name) records = (await count(db, step.store)) > 0
      }
      // The vault's secrets stay where they are: counted, never read.
      if (name === STORAGE.core) keys = (await count(db, 'secrets')) > 0
    } finally {
      db.close()
    }
  }
  const raisedTo: Readonly<Record<string, number>> = OLD_DATABASES
  const found = Object.entries(versions)
  return {
    data: {
      raised: found.some(([name, version]) => version >= raisedTo[name]!),
      previous: found.some(([name, version]) => version < raisedTo[name]!),
      records,
    },
    versions,
    left: keys || localStorage.getItem(storageKey('settings')) !== null,
    halfMade,
  }
}

/** When the newest chat or file of the old copy was last changed: for the question about it. */
export const newestOfOld = async (): Promise<number | undefined> => {
  let at = 0
  for (const [name, store] of [
    [STORAGE.chats, 'chats'],
    [STORAGE.files, 'files'],
  ] as const) {
    const db = await openIfThere(name)
    if (!db) continue
    try {
      at = Math.max(at, await newest(db, store))
    } finally {
      db.close()
    }
  }
  return at > 0 ? at : undefined
}

/** The old databases a move raised, by what this build knows them at. */
export const raisedAmong = (versions: Readonly<Record<string, number>>): string[] =>
  Object.entries(versions)
    .filter(([name, version]) => version === (BUILT_IN_VERSIONS[name] ?? 0) + 1)
    .map(([name]) => name)
