// @dudko.dev/agent-store-indexeddb: the storage contract (packages/agent-protocol/storage) on
// IndexedDB. The public surface: the store, its signals, Web Locks as a function, and what the
// contract defines (error, notice, constants).
export { IndexedDbStorage } from './store.ts'
export type { Existence, OpenOptions, RemoteNotice } from './store.ts'
export type { DetachReason, StoreDetached } from './detached.ts'
export { withWebLock, webLocksAvailable } from './locks.ts'
export type { WebLockOptions } from './locks.ts'
export {
  BLOB_GRACE_MS,
  DEFAULT_OWNER,
  ErrorCode,
  ID_MAX_CHARS,
  INLINE_MAX_BYTES,
  PAGE_DEFAULT,
  PAGE_MAX,
  SCHEMA_VERSION,
  STORAGE_PROTOCOL_VERSION,
  StorageError,
  compareCodePoints,
  legacyId,
  refId,
  storedBase64ToBytes,
} from './ports.ts'
export type { Json, StorageBackend, StorageNotice } from './ports.ts'
export { base64ToBytes, bytesToBase64 } from './ports.ts'
export { putBlob } from './put-blob.ts'
// What a host's own stores over `call` share with `./vfs`.
export { asObject, inOrder, keyOf, readAllPages, turns } from './calls.ts'
export type { PlainObject, PortBackend } from './calls.ts'
export { canResume } from './resumable.ts'
export { encodeCopy, encodeStored, plain, unplain } from './encoding.ts'
// The rule for the ids of a chat's messages, for whatever saves a chat as the move wrote it.
export { breaksIdRules, generatedMessageId, uniqueMessageIds } from './move/ids.ts'
export type { Plain } from './encoding.ts'
export { PACKAGE_VERSION } from './version.ts'
