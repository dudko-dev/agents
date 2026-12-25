// The core's file system on the storage ports (`PortVfsStore`) and the entries of its files: in the
// IndexedDB store's package, where another host of the store takes them from too.
export {
  PortVfsStore,
  putEntry,
  readEntry,
  splitKey,
  turnsOf,
} from '@dudko.dev/agent-store-indexeddb/vfs'
export type { PortVfsStoreOptions } from '@dudko.dev/agent-store-indexeddb/vfs'
