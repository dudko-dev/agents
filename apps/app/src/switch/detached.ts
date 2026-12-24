// The new store taken from under the page (`IndexedDbStorage.onDetached`). It refuses every call
// from then on, so nothing more is written to it, and it is never opened again here. What is left
// is what the page says and does - as the build without the switch does when another tab deletes
// or upgrades a database it holds.
import type { StoreDetached } from '@dudko.dev/agent-store-indexeddb'

/** How often a page that waits to be loaded again looks whether it can. */
export const LOOK_MS = 1000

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
  /** True the first time it is asked in this tab. */
  once(): boolean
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
          // Once: a browser that closes it again and again must not make the page go round.
          if (page.once()) page.startAgain('updated')
          return
        }
        // Not before a page loaded now would be the out-of-date one: loaded while the upgrade
        // still runs, the start would wait for it and then find a store it cannot open.
        // Asked twice whether it may: the answer took time.
        if ((await page.outdated()) && page.mayReload()) return page.startAgain('updated')
      }
      page.later(() => void look())
    }
    void look()
  }
  store.onDetached(gone)
  if (store.detached) gone(store.detached)
}
