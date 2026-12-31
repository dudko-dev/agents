import type { Tier } from '../models/families.ts'
import { REMOVED_PROVIDERS, type Listing, type ProviderId } from '../providers/types.ts'
import { STORAGE, tellOtherTabs } from '../storage.ts'
import { openVersion } from './versions.ts'
import { isFrozen, startAgain } from './other-tabs.ts'
import { portSide } from './side.ts'

/** What is kept per provider: its listing (with the time it was read) and the user's own picks. */
export interface ModelsRecord {
  provider: ProviderId
  listing: Listing
  overrides: Partial<Record<Tier, string>>
  /** The person's own image model (absent: the app picks one from the listing). */
  imageModel?: string
  /**
   * Listed models a run could not use and Auto leaves out: retired, no such model
   * (`ProviderDef.isGone`), or behind a licence the person has not accepted (`isGated`). Kept as
   * long as the listing names them; a disconnected provider forgets them.
   */
  gone?: string[]
}

const DB = STORAGE.models
const STORE = 'models'

let opened: Promise<IDBDatabase> | undefined
const memory = new Map<ProviderId, ModelsRecord>()

const open = (): Promise<IDBDatabase> => {
  opened ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, openVersion(STORAGE.models))
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE))
        req.result.createObjectStore(STORE, { keyPath: 'provider' })
    }
    req.onsuccess = () => {
      const db = req.result
      // Another tab, or this one ("Delete everything": `newVersion` null), deletes this database,
      // or a newer copy of the app upgrades it. Closed in every case: a connection that stays
      // holds that up, and Firefox then may not even say so (no `blocked` where another tab closes
      // its own after this one stayed), which left the deletion waiting for ever.
      db.onversionchange = (event) => {
        db.close()
        // Going away: the closed connection stays the page's one, so nothing here opens the
        // database - and makes it - again.
        if (isFrozen()) return
        // What this page holds is older than the device now: it starts again - also where the
        // other tab's notice cannot arrive (no BroadcastChannel).
        opened = undefined
        startAgain(event.newVersion === null ? 'wiped' : 'updated')
      }
      resolve(db)
    }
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
    const t = db.transaction(STORE, mode)
    const req = run(t.objectStore(STORE))
    let result: T
    req.onsuccess = () => {
      result = req.result
      // A read has its answer; a write is done once its transaction COMMITTED (then another
      // tab is told, and reads what was written).
      if (mode === 'readonly') resolve(result)
    }
    req.onerror = () => reject(req.error)
    t.oncomplete = () => resolve(result)
    t.onabort = () => reject(t.error ?? new Error('aborted'))
  })
}

/** The record of a provider (IndexedDB; in memory where the browser has none, e.g. some private modes). */
export const getModels = async (provider: ProviderId): Promise<ModelsRecord | undefined> => {
  const ports = portSide()
  if (ports) return ports.models.getModels(provider)
  try {
    return (
      (await tx('readonly', (s) => s.get(provider) as IDBRequest<ModelsRecord | undefined>)) ??
      undefined
    )
  } catch {
    return memory.get(provider)
  }
}

/**
 * Store a provider's record, and tell the other tabs a record changed (which store - never which
 * provider, never the record). Nothing is written by a tab that is going away (`isFrozen`).
 */
export const putModels = async (record: ModelsRecord): Promise<void> => {
  const ports = portSide()
  if (ports) return ports.models.putModels(record)
  if (isFrozen()) return
  memory.set(record.provider, record)
  try {
    await tx('readwrite', (s) => s.put(record))
    tellOtherTabs('models')
  } catch {
    /* kept in memory */
  }
}

export const deleteModels = async (provider: ProviderId): Promise<void> => {
  const ports = portSide()
  if (ports) return ports.models.deleteModels(provider)
  if (isFrozen()) return
  memory.delete(provider)
  try {
    await tx('readwrite', (s) => s.delete(provider))
    tellOtherTabs('models', 'delete')
  } catch {
    /* nothing stored */
  }
}

/** The model lists and choices of providers the app no longer offers: removed. */
export const deleteRemovedModels = async (): Promise<void> => {
  const ports = portSide()
  if (ports) return ports.models.deleteRemovedModels()
  try {
    // An install that never kept a model list has no database: none is made to delete from.
    const known = await indexedDB.databases?.()
    if (known && !known.some((db) => db.name === DB)) return
    for (const provider of REMOVED_PROVIDERS) await tx('readwrite', (s) => s.delete(provider))
  } catch {
    /* nothing stored */
  }
}
