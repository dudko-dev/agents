import { modelsStore } from '../models/store.ts'
import { DATABASES, STORAGE, tellOtherTabs } from '../storage.ts'
import { freeze } from './other-tabs.ts'

const deleteDatabase = (name: string): Promise<void> =>
  new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(name)
    req.onsuccess = () => resolve()
    req.onerror = () => resolve()
    // Still open in this page (the core's vault, the chats) or in another tab: the deletion
    // waits in line and happens as they close them - this page on the reload below, another tab
    // when it starts again on the notice. What either opens after that is opened after it.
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
    for (const name of await caches.keys())
      if (name.startsWith(STORAGE.shellCache)) await caches.delete(name)
    const reg = await navigator.serviceWorker?.getRegistration(import.meta.env.BASE_URL)
    await reg?.unregister()
  } catch {
    /* no caches or worker here */
  }
  tellOtherTabs('wiped')
  window.location.replace(import.meta.env.BASE_URL)
}
