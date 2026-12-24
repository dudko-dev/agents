// `@dudko.dev/agent/store-sqlite`: the storage contract (chats, sessions, runs, files, blobs,
// skills, lessons, memory, settings, the search index and vectors) in one SQLite file, on Node's
// built-in `node:sqlite`. Needs Node 22.13 or newer; the main entry of the package never loads it.
export { PortContextStore } from './context-store.ts'
export { SQLITE_STORE_MIN_NODE } from './driver.ts'
export {
  DEFAULT_OWNER,
  ErrorCode,
  SCHEMA_VERSION,
  STORAGE_PROTOCOL_VERSION,
  StorageError,
  legacyId,
  type StorageBackend,
  type StorageNotice,
} from './ports.ts'
export { openSqliteStore, type SqliteStore, type SqliteStoreOptions } from './store.ts'
