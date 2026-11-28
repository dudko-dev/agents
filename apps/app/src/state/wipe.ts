import { modelsStore } from '../models/store.ts'
import { DATABASES, STORAGE } from '../storage.ts'

const deleteDatabase = (name: string): Promise<void> =>
  new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(name)
    req.onsuccess = () => resolve()
    req.onerror = () => resolve()
    // Still open in this page (the core's vault, the chats): the deletion waits in line and
    // happens as the page closes them - on the reload below, before anything opens them again.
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
 */
export const deleteEverything = async (): Promise<void> => {
  modelsStore.reset()
  await Promise.all(DATABASES.map(deleteDatabase))
  try {
    clearPrefixed(localStorage)
    clearPrefixed(sessionStorage)
  } catch {
    /* no Web Storage here */
  }
  try {
    for (const name of await caches.keys())
      if (name.startsWith(STORAGE.shellCache)) await caches.delete(name)
    const reg = await navigator.serviceWorker?.getRegistration(import.meta.env.BASE_URL)
    await reg?.unregister()
  } catch {
    /* no caches or worker here */
  }
  window.location.replace(import.meta.env.BASE_URL)
}
