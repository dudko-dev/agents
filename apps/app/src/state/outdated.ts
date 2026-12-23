/**
 * A page older than the data on the device: a newer build has raised a database of the app, and
 * this one is refused it (`VersionError`). Such a page reads nothing - started as usual it would
 * show the first run, as if the data were gone - so it shows that it is out of date instead
 * (`ui/OutdatedPage.tsx`), and the app is not started.
 *
 * NOTHING is opened at a version here. An open that asks for an upgrade, held up by another tab,
 * stands in line before the app's own - which then never hears that it is held up.
 */
import { BUILT_IN_VERSIONS, STORAGE, storageKey } from '../storage.ts'

/** How long the browser is asked before the start goes on without an answer. */
const ANSWER_MS = 500

/** `answer`, or `otherwise` when it does not come in time. */
const soon = <T>(answer: Promise<T>, otherwise: T): Promise<T> =>
  new Promise((resolve, reject) => {
    const limit = setTimeout(() => resolve(otherwise), ANSWER_MS)
    answer.then(resolve, reject).finally(() => clearTimeout(limit))
  })

/**
 * The core database's version, where the browser cannot list its databases: an open WITHOUT a
 * version, which upgrades nothing; one that would make the database is aborted. This one database
 * says enough: the move raises it first of all (`OLD_DATABASES`), so while it is at this build's
 * number none has been raised.
 */
const coreVersion = (): Promise<number> =>
  new Promise((resolve) => {
    try {
      const request = indexedDB.open(STORAGE.core)
      request.onupgradeneeded = () => request.transaction?.abort()
      request.onsuccess = () => {
        resolve(request.result.version)
        request.result.close()
      }
      request.onerror = (event) => {
        event.preventDefault()
        resolve(0)
      }
    } catch {
      resolve(0)
    }
  })

/**
 * Whether a database of the app is above what this build knows: it would refuse this build's open.
 * Asked before anything opens one.
 */
export const pageOutdated = async (
  known: Readonly<Record<string, number>> = BUILT_IN_VERSIONS,
): Promise<boolean> => {
  if (typeof indexedDB === 'undefined') return false
  try {
    const all = await soon(indexedDB.databases(), [])
    return all.some(({ name = '', version = 0 }) => version > (known[name] ?? Infinity))
  } catch {
    // No `databases()` here, or it failed.
    return (await soon(coreVersion(), 0)) > known[STORAGE.core]!
  }
}

// "Reload" was pressed here: kept for this tab, so that a page that comes back just as old says
// what else to do. Nothing else is written by a page that is out of date.
const RELOADED = storageKey('outdated-reloaded')

export const reloadedForIt = (): boolean => {
  try {
    return sessionStorage.getItem(RELOADED) === '1'
  } catch {
    return false
  }
}

export const noteReload = (done: boolean): void => {
  try {
    if (done) sessionStorage.setItem(RELOADED, '1')
    else sessionStorage.removeItem(RELOADED)
  } catch {
    /* no Web Storage here: the page says the first thing again */
  }
}
