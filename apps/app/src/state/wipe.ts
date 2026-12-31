import { host } from '#app-host'
import { modelsStore } from '../models/store.ts'
import { DATABASES, isOwnKey, STORAGE, tellOtherTabs } from '../storage.ts'
import { freeze } from './other-tabs.ts'
import { isWorking, until } from './work.ts'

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
  for (const key of Object.keys(store)) if (isOwnKey(key)) store.removeItem(key)
}

/**
 * The app's caches deleted, every one of them: its shell, the models downloaded "Chat on this
 * device" (`STORAGE.deviceChatModels`, `device-chat/cache.ts`) and those of search by meaning and
 * speech to text on the device (`STORAGE.deviceModels`, `device-models/`). The chat's worker is stopped
 * FIRST (a download in flight would write its files again), in a step of its own: its module is a
 * lazy chunk, and when it cannot be loaded (offline, or a build deployed since) no worker of it
 * runs in this page - the deletion goes on all the same.
 */
export const deleteAppCaches = async (
  cs: Pick<CacheStorage, 'keys' | 'delete'> | undefined,
  stopOnDevice: () => Promise<void>,
): Promise<void> => {
  try {
    await stopOnDevice()
  } catch {
    /* its chunk did not load: nothing of it runs here */
  }
  if (!cs) return
  try {
    for (const name of await cs.keys())
      if (
        name.startsWith(STORAGE.shellCache) ||
        name.startsWith(STORAGE.deviceChatModels) ||
        name === STORAGE.deviceModels
      )
        await cs.delete(name)
  } catch {
    /* no Cache Storage here */
  }
}

/**
 * "Delete everything on this device": every key (the vault), every chat and the agent's memory,
 * the model lists, the files and knowledge databases, the settings, the app's caches (both
 * features' models downloaded to the device too: `deleteAppCaches`) and its service worker - the
 * app's own names only (`storage.ts`), nothing of the demo on this origin.
 * The page then reloads, empty.
 *
 * Other tabs of the app share all of it, and each holds some of it in memory: they are told once
 * everything here has been done or asked for (the Web Storage cleared, every deletion in line),
 * and start again (`state/other-tabs.ts`) - so no tab writes back what was deleted. This tab
 * writes nothing of its own from the first step (`freeze`, which also stops every answer).
 */
export const deleteEverything = async (): Promise<void> => {
  freeze()
  modelsStore.reset()
  // Every answer was stopped (`freeze`): waited for, so that none ends into the empty databases.
  await until(() => !isWorking(), 5_000)
  try {
    clearPrefixed(localStorage)
    clearPrefixed(sessionStorage)
  } catch {
    /* no Web Storage here */
  }
  await Promise.all(DATABASES.map(deleteDatabase))
  await deleteAppCaches(typeof caches === 'undefined' ? undefined : caches, async () => {
    // "Chat on this device"'s worker, where the host has it (`AppHost.deviceChat`).
    const load = host.deviceChat?.load
    if (load) (await load()).stopWorker()
  })
  try {
    const reg = await navigator.serviceWorker?.getRegistration(import.meta.env.BASE_URL)
    await reg?.unregister()
  } catch {
    /* no service worker here */
  }
  tellOtherTabs('wiped')
  // Where the host has no paths (the extension's panel: one page, at `app/index.html`), the page
  // itself is loaded again: its folder is not a page there, the browser shows an error for it.
  window.location.replace(host.features.paths ? import.meta.env.BASE_URL : location.pathname)
}
