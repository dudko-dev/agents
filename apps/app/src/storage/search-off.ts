// "Search my files and chats", or "Search by meaning", turned off on the storage ports: what is
// kept for it is deleted - by what is STORED, not by what this page holds: a change that could not
// be written is not made for the device, and the next start would build again (and pay again for)
// what was deleted on its word.
import { STORAGE } from '../storage.ts'
import type { PortBackend } from './ports.ts'
import type { PortSettings } from './settings.ts'
import { forgetVectors } from './vectors.ts'

const remove = (name: string): Promise<void> =>
  new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(name)
    // Another tab's worker closes its connection on the deletion's `versionchange`.
    req.onsuccess = req.onerror = req.onblocked = () => resolve()
  })

export const portSearchOff = (
  backend: PortBackend,
  settings: Pick<PortSettings, 'storedSettings'>,
) => ({
  /** The whole search: the index's database and the vectors. */
  async index(): Promise<void> {
    if ((await settings.storedSettings())?.localSearch !== false) return
    await remove(STORAGE.search)
    await forgetVectors(backend)
  },
  /** Search by meaning: its vectors. */
  async vectors(): Promise<void> {
    if ((await settings.storedSettings())?.semanticSearch !== false) return
    await forgetVectors(backend)
  },
})
