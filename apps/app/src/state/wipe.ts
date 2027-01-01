import { host } from '#app-host'
import { modelsStore } from '../models/store.ts'
import { DATABASES, isOwnKey, STORAGE, tellOtherTabs } from '../storage.ts'
import { freeze } from './other-tabs.ts'
import { isWorking, until } from './work.ts'

/** How long a step of the deletion is waited for before the person is told it is not done. */
const DELETE_WAIT_MS = 10_000

/** Whether the browser still has the database; one that cannot say is taken to have it. */
const stillThere = async (name: string): Promise<boolean> => {
  try {
    return (await indexedDB.databases()).some((database) => database.name === name)
  } catch {
    return true
  }
}

/**
 * Resolves once the database is gone, never otherwise. `blocked` is not listened to: it says the
 * deletion waits, not that it is done, and Firefox does not always say it (`models-db.ts`). A page
 * that is left while a deletion still waits may lose it (Firefox drops the request).
 */
const deleteDatabase = (name: string): Promise<void> =>
  new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(name)
    req.onsuccess = () => resolve()
    req.onerror = (event) => {
      event.preventDefault()
      // Refused where there is nothing (a private window with no IndexedDB to write): gone.
      void stillThere(name).then((there) => {
        if (!there) resolve()
      })
    }
  })

/** Whether `work` ends within `DELETE_WAIT_MS`. */
const inTime = (work: Promise<unknown>): Promise<boolean> => {
  let done = false
  void work.then(() => (done = true))
  return until(() => done, DELETE_WAIT_MS)
}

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

/** The app's caches (`deleteAppCaches`) and its service worker: its offline copy. */
const deleteOffline = async (): Promise<void> => {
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
}

/**
 * "Delete everything on this device": every key (the vault), every chat and the agent's memory,
 * the model lists, the files and knowledge databases, the settings, the app's caches (both
 * features' models downloaded to the device too: `deleteAppCaches`) and its service worker - the
 * app's own names only (`storage.ts`), nothing of the demo on this origin.
 * The page then reloads, empty.
 *
 * Other tabs of the app share all of it, and each holds some of it in memory: they are told once
 * everything here has been asked for (the Web Storage cleared, every deletion in line), and start
 * again (`state/other-tabs.ts`) - which also lets go of what they hold, so no tab writes back what
 * was deleted. This tab writes nothing of its own from the first step (`freeze`, which also stops
 * every answer).
 *
 * The page reloads only once everything is gone. Where that takes longer than `DELETE_WAIT_MS` (a
 * tab that does not let go of a database), `held` is called, for the person to be told; the
 * deletion stays asked for and finishes as soon as it can, and asking again does no harm.
 */
export const deleteEverything = async (held?: () => void): Promise<void> => {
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
  // All at once: every later open of these databases, in any tab, waits behind its deletion.
  const databases = DATABASES.map(deleteDatabase)
  const offline = deleteOffline()
  await inTime(offline)
  tellOtherTabs('wiped')
  const everything = Promise.all([offline, ...databases])
  if (!(await inTime(everything))) {
    console.warn('[app] not everything is deleted yet: a tab may still hold it')
    held?.()
    await everything
  }
  // Where the host has no paths (the extension's panel: one page, at `app/index.html`), the page
  // itself is loaded again: its folder is not a page there, the browser shows an error for it.
  window.location.replace(host.features.paths ? import.meta.env.BASE_URL : location.pathname)
}
