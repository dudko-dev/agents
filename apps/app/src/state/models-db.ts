import type { Tier } from '../models/families.ts'
import { REMOVED_PROVIDERS, type Listing, type ProviderId } from '../providers/types.ts'
import { STORAGE } from '../storage.ts'

/** What is kept per provider: its listing (with the time it was read) and the user's own picks. */
export interface ModelsRecord {
  provider: ProviderId
  listing: Listing
  overrides: Partial<Record<Tier, string>>
  /** The person's own image model (absent: the app picks one from the listing). */
  imageModel?: string
}

const DB = STORAGE.models
const STORE = 'models'

let opened: Promise<IDBDatabase> | undefined
const memory = new Map<ProviderId, ModelsRecord>()

const open = (): Promise<IDBDatabase> => {
  opened ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'provider' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  return opened
}

const tx = async <T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> => {
  const db = await open()
  return new Promise<T>((resolve, reject) => {
    const req = run(db.transaction(STORE, mode).objectStore(STORE))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

/** The record of a provider (IndexedDB; in memory where the browser has none, e.g. some private modes). */
export const getModels = async (provider: ProviderId): Promise<ModelsRecord | undefined> => {
  try {
    return (
      (await tx('readonly', (s) => s.get(provider) as IDBRequest<ModelsRecord | undefined>)) ??
      undefined
    )
  } catch {
    return memory.get(provider)
  }
}

export const putModels = async (record: ModelsRecord): Promise<void> => {
  memory.set(record.provider, record)
  try {
    await tx('readwrite', (s) => s.put(record))
  } catch {
    /* kept in memory */
  }
}

export const deleteModels = async (provider: ProviderId): Promise<void> => {
  memory.delete(provider)
  try {
    await tx('readwrite', (s) => s.delete(provider))
  } catch {
    /* nothing stored */
  }
}

/** The model lists and choices of providers the app no longer offers: removed. */
export const deleteRemovedModels = async (): Promise<void> => {
  try {
    // An install that never kept a model list has no database: none is made to delete from.
    const known = await indexedDB.databases?.()
    if (known && !known.some((db) => db.name === DB)) return
    for (const provider of REMOVED_PROVIDERS) await tx('readwrite', (s) => s.delete(provider))
  } catch {
    /* nothing stored */
  }
}
