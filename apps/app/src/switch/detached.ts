// The new store taken from under the page (`IndexedDbStorage.onDetached`). It refuses every call
// from then on, so nothing more is written to it, and it is never opened again here. What is left
// is what the page says and does - as the build without the switch does when another tab deletes
// or upgrades a database it holds.
import type { StoreDetached } from '@dudko.dev/agent-store-indexeddb'

/** How often a page that waits to be loaded again looks whether it can. */
export const LOOK_MS = 1000

/** A browser that closes the database again and again reloads the page this often at most. */
export const CLOSED_RELOAD_MS = 5 * 60_000

/**
 * True when no reload for a closed database was noted in the last `CLOSED_RELOAD_MS`; this one
 * is noted then. `notes`: the tab's sessionStorage, which the reload keeps. Without a note (no
 * Web Storage) a second reload could not be told from the first: never.
 */
export const reloadTurn = (
  notes: () => Pick<Storage, 'getItem' | 'setItem'>,
  key: string,
  now: number,
): boolean => {
  try {
    const store = notes()
    // Either way from now: a clock set back does not hold the note for longer than the window.
    if (Math.abs(now - Number(store.getItem(key))) < CLOSED_RELOAD_MS) return false
    store.setItem(key, String(now))
    return true
  } catch {
    return false
  }
}

export interface Detachable {
  readonly detached: StoreDetached | null
  onDetached(listener: (detached: StoreDetached) => void): () => void
}

export interface DetachedPage {
  /** `state/other-tabs.ts`: frozen and loaded again. */
  startAgain(what: 'wiped' | 'updated'): void
  /** Nothing of the person's would be lost to a reload now (`state/reload-safety.ts`). */
  mayReload(): boolean
  /** A page loaded now would find itself older than the data (`state/outdated.ts`). */
  outdated(): Promise<boolean>
  later(act: () => void): void
  /** A reload for a database the browser closed may be made now (`reloadTurn`). */
  turn(): boolean
}

export const followDetached = (store: Detachable, page: DetachedPage): void => {
  let told = false
  const gone = ({ reason }: StoreDetached) => {
    if (told) return
    told = true
    // Deleted, by the person: at once, and said - as the other tab's notice does.
    if (reason === 'deleted') return page.startAgain('wiped')
    // A newer release has the data, or the browser closed the connection: what only this window
    // has stays on screen (a chat that cannot be saved any more is one of it), and the page is
    // loaded again once that loses nothing.
    const look = async () => {
      if (page.mayReload()) {
        if (reason === 'closedByBrowser') {
          // A browser that closes it again and again must not make the page go round: not more
          // often than `CLOSED_RELOAD_MS`, and looked at again until it may.
          if (page.turn()) return page.startAgain('updated')
        }
        // Not before a page loaded now would be the out-of-date one: loaded while the upgrade
        // still runs, the start would wait for it and then find a store it cannot open.
        // Asked twice whether it may: the answer took time.
        else if ((await page.outdated()) && page.mayReload()) return page.startAgain('updated')
      }
      page.later(() => void look())
    }
    void look()
  }
  store.onDetached(gone)
  if (store.detached) gone(store.detached)
}
