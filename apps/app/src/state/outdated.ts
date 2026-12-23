/**
 * A page older than the data on the device: a newer build has raised a database of the app, and
 * this one is refused it (`VersionError`). Such a page reads nothing - started as usual it would
 * show the first run, as if the data were gone - so it shows that it is out of date instead
 * (`ui/OutdatedPage.tsx`), and opens nothing.
 */
import { BUILT_IN_VERSIONS, storageKey } from '../storage.ts'

/** How long a database is asked before the page goes on without its answer. */
const ANSWER_MS = 3000

/**
 * Whether `name` answers `VersionError` to `version`. Nothing is made and nothing is upgraded: an
 * open that would do either is aborted.
 */
const refuses = (name: string, version: number): Promise<boolean> =>
  new Promise((resolve) => {
    const limit = setTimeout(() => resolve(false), ANSWER_MS)
    const answer = (is: boolean) => {
      clearTimeout(limit)
      resolve(is)
    }
    try {
      const request = indexedDB.open(name, version)
      request.onupgradeneeded = () => request.transaction?.abort()
      request.onsuccess = () => {
        request.result.close()
        answer(false)
      }
      request.onerror = (event) => {
        event.preventDefault()
        answer(request.error?.name === 'VersionError')
      }
      // Held up by another page: it is not above this build's number, then.
      request.onblocked = () => answer(false)
    } catch {
      answer(false)
    }
  })

/** Whether a database of the app is above what this build knows. Asked before anything opens one. */
export const pageOutdated = async (): Promise<boolean> => {
  if (typeof indexedDB === 'undefined') return false
  const answers = await Promise.all(
    Object.entries(BUILT_IN_VERSIONS).map(([name, version]) => refuses(name, version)),
  )
  return answers.includes(true)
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
