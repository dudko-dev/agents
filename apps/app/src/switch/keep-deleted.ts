// A database of before the storage ports that exists when the page takes its side and is deleted
// afterwards was deleted by "Delete everything" elsewhere. Until that notice reloads the page, the
// next use of it would make an empty one anew at the raised version - which the next start reads
// as "what was here is gone". So from then on no opener of this page can make one.
import { STORAGE } from '../storage.ts'

/** The search index is deleted and made again by its own switch, in the same page. */
const MADE_AGAIN: readonly string[] = [STORAGE.knowledge]

/** An open that would CREATE one of `names` fails instead, for every opener of the page. */
export const keepDeleted = (names: Iterable<string>, factory: IDBFactory = indexedDB): void => {
  const kept = new Set([...names].filter((name) => !MADE_AGAIN.includes(name)))
  if (kept.size === 0) return
  const open = factory.open.bind(factory)
  factory.open = (name: string, version?: number): IDBOpenDBRequest => {
    const request = version === undefined ? open(name) : open(name, version)
    if (kept.has(name))
      // Added before the opener's own, which then does not run: nothing of the database is made.
      request.addEventListener('upgradeneeded', (event) => {
        if ((event as IDBVersionChangeEvent).oldVersion !== 0) return
        event.stopImmediatePropagation()
        request.transaction?.abort()
      })
    return request
  }
}
