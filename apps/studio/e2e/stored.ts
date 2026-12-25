// The rows of the Studio's storage (`agent-studio-store`), read where the page keeps them: the
// live ones of one of its stores.
import type { Page } from '@playwright/test'

export const storedRows = (page: Page, table: string): Promise<Record<string, unknown>[]> =>
  page.evaluate(
    (name) =>
      new Promise<Record<string, unknown>[]>((resolve, reject) => {
        const req = indexedDB.open('agent-studio-store')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const all = db.transaction(name, 'readonly').objectStore(name).getAll()
          all.onsuccess = () => {
            resolve((all.result as Record<string, unknown>[]).filter((r) => r.deleted_at == null))
            db.close()
          }
          all.onerror = () => reject(all.error)
        }
      }),
    table,
  )
