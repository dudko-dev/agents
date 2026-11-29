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
