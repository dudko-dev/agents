// The app's stores on the storage ports (`packages/agent-protocol/storage`, the contract every
// platform's store implements; `@dudko.dev/agent-store-indexeddb` is the browser's): the
// counterparts of the stores of the core (`agent-web`) and the chat history (`agent-web-ui`) that
// keep the data in IndexedDB databases of their own, and of the app's notes, model records and
// settings (the last from localStorage). UNWIRED: nothing in the app imports this
// directory yet; the switch is a change of its own (stage 4b), and what each class here does the
// old one did not is listed in the pull request that added it.
//
// The one thing they depend on is the structural backend: `call(op, args)`, an operation of
// `spec/ports.json` and its arguments. Any backend of the contract is one (the IndexedDB store, the
// reference in memory, a test double that fails when it is told to).
//
// A value goes into a JSON column in ONE encoding, the move's (`encodeStored` to write, `unplain`
// to read: `@dudko.dev/agent-store-indexeddb`), so that what was moved and what these stores write
// read back alike: a `Date`, a `Map`, binary data, a `Blob` come back as what they were.
import { webLocksAvailable, withWebLock } from '@dudko.dev/agent-store-indexeddb'
import { tellStoreChange } from '../storage.ts'

// What a store over `call(op, args)` needs whatever the host - what it is given (`PortBackend`), the
// key rule, the order of its calls, paged listings - is the store package's: its `./vfs` uses it too.
export {
  PAGE_MAX as PAGE,
  asObject,
  inOrder,
  keyOf,
  readAllPages,
  turns,
} from '@dudko.dev/agent-store-indexeddb'
export type { PlainObject, PortBackend } from '@dudko.dev/agent-store-indexeddb'

/**
 * Whether a call failed because the backend does not know the operation: the contract it was built
 * with has none of that name (`validate`), or has it and the backend did not write it.
 */
export const unknownOp = (e: unknown, op: string): boolean => {
  const { code, message } = (e ?? {}) as { code?: unknown; message?: unknown }
  if (code !== 'invalid_argument') return false
  return message === `not implemented: ${op}` || message === `no such operation: ${op}`
}

/** One `job` at a time under `name`, across the tabs (without Web Locks: no order but the caller's). */
export const locked = async <T>(name: string, job: () => Promise<T>): Promise<T> =>
  webLocksAvailable() ? ((await withWebLock(name, job)) as T) : job()

/**
 * Tell the app's other tabs which record changed, on the core's channel for `dbName`: what the old
 * stores post after a write COMMITS, and under the name the session watchers and locks go by.
 * Without a `dbName` nothing is sent - a store of one tab alone. The backend of the IndexedDB store
 * broadcasts notices of its own on another channel (`onRemoteNotice`): a host that listens on one
 * of the two opens the store with `broadcast: false`.
 */
export const announce = (
  dbName: string | undefined,
  kind: 'session' | 'runs' | 'chats',
  op: 'put' | 'delete' | 'clear',
  key?: string,
): void => tellStoreChange(dbName, { kind, op, ...(key === undefined ? {} : { key }) })
