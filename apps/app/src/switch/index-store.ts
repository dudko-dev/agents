// The index worker's store on the storage ports: its own connection to the app's store (the page's
// is in another realm), the documents and chunks in a database of their own, the vectors behind
// the ports (`storage/vectors.ts`).
import { IndexedDbStorage } from '@dudko.dev/agent-store-indexeddb'
import { IdbKnowledgeStore } from '../knowledge/db.ts'
import { OPEN_AT, STORAGE } from '../storage.ts'
import { PortKnowledgeStore } from '../storage/vectors.ts'

export const portIndexStore = async (onClosed: () => void): Promise<PortKnowledgeStore> => {
  const backend = await IndexedDbStorage.open(STORAGE.store, { broadcast: false })
  const disk = new IdbKnowledgeStore(onClosed, STORAGE.search, () => OPEN_AT.knowledge)
  return new PortKnowledgeStore(disk, backend)
}
