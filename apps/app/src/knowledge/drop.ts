import { isFrozen } from '../state/other-tabs.ts'
import { STORAGE } from '../storage.ts'

/**
 * "Search my files and chats" turned off: the index is no longer kept on this device. This tab's
 * index is stopped (its worker ended) and the database deleted; another tab's worker closes its
 * connection on the deletion (`db.ts`) and stops too. A light module: Settings imports it without
 * the index itself.
 */

let running: { stop(): void } | undefined

/** The index of this page (`app.ts`), so that switching off stops it first. */
export const registerIndex = (index: { stop(): void }): void => {
  running = index
}

export const dropKnowledgeIndex = (): Promise<void> => {
  running?.stop()
  if (isFrozen() || typeof indexedDB === 'undefined') return Promise.resolve()
  return new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(STORAGE.knowledge)
    req.onsuccess = () => resolve()
    req.onerror = () => resolve()
    // Another tab's connection closes on the deletion's `versionchange`; the deletion waits in line.
    req.onblocked = () => resolve()
  })
}

/**
 * "Search by meaning" turned off: its vectors are no longer kept on this device - in every case,
 * also in a tab whose index never started (Settings opened first) and whatever another tab is
 * doing. The page's index drops them through its worker when it runs (`setSemantic(undefined)`);
 * this clears them in the database directly too: the `vectors` store emptied and the model they
 * were of forgotten, in one transaction - so a tab still on that has a batch in flight finds no
 * model and writes nothing (`db.ts`' `putVectors`). The database is never made by this: one that
 * is not there (or of the version before the vectors) is left as it is.
 */
export const dropKnowledgeVectors = (): Promise<void> => {
  if (isFrozen() || typeof indexedDB === 'undefined') return Promise.resolve()
  return new Promise((resolve) => {
    let req: IDBOpenDBRequest
    try {
      // No version: the database as it is - opening never upgrades it.
      req = indexedDB.open(STORAGE.knowledge)
    } catch {
      return resolve()
    }
    // There was none: not made by this (the open's own transaction is aborted).
    req.onupgradeneeded = () => req.transaction?.abort()
    req.onerror = () => resolve()
    req.onblocked = () => resolve()
    req.onsuccess = () => {
      const db = req.result
      // Another tab's deletion or upgrade is never held up by this connection.
      db.onversionchange = () => db.close()
      if (!db.objectStoreNames.contains('vectors') || !db.objectStoreNames.contains('meta')) {
        db.close()
        return resolve()
      }
      try {
        const t = db.transaction(['meta', 'vectors'], 'readwrite')
        t.objectStore('vectors').clear()
        t.objectStore('meta').delete('vectors')
        t.oncomplete =
          t.onerror =
          t.onabort =
            () => {
              db.close()
              resolve()
            }
      } catch {
        db.close()
        resolve()
      }
    }
  })
}
