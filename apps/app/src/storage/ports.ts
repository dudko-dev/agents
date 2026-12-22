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
import { legacyId, webLocksAvailable, withWebLock } from '@dudko.dev/agent-store-indexeddb'
import { tellStoreChange } from '../storage.ts'

/** What every store of this directory is given: one `call` per operation of the ports. */
export interface PortBackend {
  call(op: string, args: Record<string, unknown>): Promise<unknown>
}

/** The most items a page of a listing holds (`PAGE_MAX` of the contract). */
export const PAGE = 500

export type PlainObject = Record<string, unknown>

export const asObject = (v: unknown): PlainObject | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as PlainObject) : null

/**
 * Whether a call failed because the backend does not know the operation: the contract it was built
 * with has none of that name (`validate`), or has it and the backend did not write it.
 */
export const unknownOp = (e: unknown, op: string): boolean => {
  const { code, message } = (e ?? {}) as { code?: unknown; message?: unknown }
  if (code !== 'invalid_argument') return false
  return message === `not implemented: ${op}` || message === `no such operation: ${op}`
}

/**
 * The key rule: the id a backend holds for the key the host uses (`legacyId`: the key itself when
 * it is a valid id, else a deterministic one), and the key itself as `legacyKey` where the two
 * differ - the rule the move of the previous release's data (`.../move/ids.ts`) uses too, so a
 * migrated record and one these stores write agree on the id of a key.
 */
export const keyOf = (key: string): { id: string; legacyKey?: string } => {
  const id = legacyId(key)
  return id === key ? { id } : { id, legacyKey: key }
}

/**
 * The calls of one store in the order they were made. Encoding a value can wait for a Blob's bytes,
 * so a later call must not overtake an earlier one on its way to the backend: IndexedDB kept them
 * in order (a put clones at once, a read after it sees it), and so does this.
 */
export const inOrder = (): (<T>(job: () => Promise<T>) => Promise<T>) => {
  let last: Promise<unknown> = Promise.resolve()
  return <T>(job: () => Promise<T>): Promise<T> => {
    const out = last.then(job)
    last = out.catch(() => undefined)
    return out
  }
}

/**
 * The order of a store whose reads need not wait for each other: writes one after the other in the
 * order they were made, a read after the writes made before it.
 */
export const turns = () => {
  const write = inOrder()
  return {
    write,
    read: <T>(job: () => Promise<T>): Promise<T> => write(async () => undefined).then(job),
  }
}

/** One `job` at a time under `name`, across the tabs (without Web Locks: no order but the caller's). */
export const locked = async <T>(name: string, job: () => Promise<T>): Promise<T> =>
  webLocksAvailable() ? ((await withWebLock(name, job)) as T) : job()

/** Every item of a listing, a page at a time. */
export const readAllPages = async (
  backend: PortBackend,
  op: string,
  args: Record<string, unknown>,
): Promise<PlainObject[]> => {
  const out: PlainObject[] = []
  let cursor: string | undefined
  do {
    const page = asObject(
      await backend.call(op, { ...args, limit: PAGE, ...(cursor === undefined ? {} : { cursor }) }),
    )
    const items = page?.items
    if (Array.isArray(items)) for (const item of items) out.push(item as PlainObject)
    cursor = typeof page?.next === 'string' ? page.next : undefined
  } while (cursor !== undefined)
  return out
}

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
