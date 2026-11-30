import { modelsStore } from '../models/store.ts'
import { DATABASES, STORAGE, tellOtherTabs } from '../storage.ts'
import { freeze } from './other-tabs.ts'

const deleteDatabase = (name: string): Promise<void> =>
  new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(name)
    req.onsuccess = () => resolve()
    req.onerror = () => resolve()
    // The libraries' connections (the core's vault, memory and files, the chats) close on the
    // `versionchange` this sends, here and in every other tab, so those deletions go through at
    // once. The app's models connection stays open in this page (frozen, it does not start
    // again) until the reload below, and in another tab until it starts again (`models-db.ts`,
    // or the notice): that deletion waits in line. A tab going away writes nothing meanwhile
    // (`isFrozen`: the settings, the MCP list, the model records, the saved chats).
    req.onblocked = () => resolve()
  })

const clearPrefixed = (store: Storage) => {
  for (const key of Object.keys(store)) if (key.startsWith(STORAGE.prefix)) store.removeItem(key)
}

/**
 * "Delete everything on this device": every key (the vault), every chat and the agent's memory,
 * the model lists, the files and knowledge databases, the settings, the app's caches and its
 * service worker - the app's own names only (`storage.ts`), nothing of the demo on this origin.
 * The page then reloads, empty.
 *
 * Other tabs of the app share all of it, and each holds some of it in memory: they are told once
 * everything here has been done or asked for (the Web Storage cleared, every deletion in line),
 * and start again (`state/other-tabs.ts`) - so no tab writes back what was deleted. This tab
 * writes nothing of its own from the first step (`freeze`).
 */
export const deleteEverything = async (): Promise<void> => {
  freeze()
  modelsStore.reset()
  try {
    clearPrefixed(localStorage)
    clearPrefixed(sessionStorage)
  } catch {
    /* no Web Storage here */
  }
  await Promise.all(DATABASES.map(deleteDatabase))
  try {
    const { stopWorker } = await import('../local/client.ts')
    stopWorker()
    // The app's shell, and the models downloaded "On this device" (`local/cache.ts`).
    for (const name of await caches.keys())
      if (name.startsWith(STORAGE.shellCache) || name.startsWith(STORAGE.localModels))
        await caches.delete(name)
    const reg = await navigator.serviceWorker?.getRegistration(import.meta.env.BASE_URL)
    await reg?.unregister()
  } catch {
    /* no caches or worker here */
  }
  tellOtherTabs('wiped')
  window.location.replace(import.meta.env.BASE_URL)
}
