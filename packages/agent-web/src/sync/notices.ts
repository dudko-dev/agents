import { currentTab, hubOf, isRecord, scopeOf, SYNC_ID_RE, SYNC_VERSION, type Tab } from './tab.js'

/**
 * Change notices: after a write to IndexedDB COMMITS, the store that made it tells the other tabs
 * of the origin "this changed" - never what it changed to. A notice carries the kind of store, the
 * operation and at most a name (a path, a session id); never a value, a file's content, a message,
 * a key. A tab that hears one reads the store again if it shows that data.
 *
 * One channel per database name (`dbName`), so two apps on one origin with different databases
 * never hear each other. A tab does not hear its own notices. Nothing is sent from an in-memory
 * store (nothing is shared), and nothing anywhere without BroadcastChannel.
 */

/**
 * The stores that announce their writes:
 * - `credentials` - `VaultCredentialStore` (an API key stored or removed). No `key`.
 * - `oauth` - `VaultOAuthStorage` (an MCP server's OAuth record). No `key`.
 * - `files` - `VirtualFileSystem`: `key` = the path, `namespace` = the file system's namespace.
 * - `session` - `IndexedDBStore` (the agent's memory): `key` = the session id.
 * - `runs` - `IndexedDBRunStore` (checkpoints): `key` = the run id.
 * - `skills` - `VfsSkillStore` (the agent's lessons): `key` = the lesson's name, `namespace` =
 *   the store's folder.
 * - `chats` - the React package's `ChatHistoryStore`: `key` = the chat id.
 * - `host` - a store of the host's own that is none of the above (`postStorageChange`): `key` =
 *   which record, `namespace` = which of the host's stores - names the host chose, never a value.
 */
export type StorageChangeKind =
  'credentials' | 'oauth' | 'files' | 'session' | 'runs' | 'skills' | 'chats' | 'host'

/** `put` = written (created or replaced), `delete` = one removed, `clear` = all of them removed. */
export type StorageChangeOp = 'put' | 'delete' | 'clear'

export interface StorageChange {
  kind: StorageChangeKind
  op: StorageChangeOp
  /** Which one (see `StorageChangeKind`); absent for `clear` and for the kinds that carry none. */
  key?: string
  /** `files`: the file system's namespace; `skills`: the store's folder; `host`: which store. */
  namespace?: string
}

export const STORAGE_CHANGE_KINDS: readonly StorageChangeKind[] = [
  'credentials',
  'oauth',
  'files',
  'session',
  'runs',
  'skills',
  'chats',
  'host',
]
const OPS: readonly StorageChangeOp[] = ['put', 'delete', 'clear']
// A notice names, it does not describe: a path, an id. Longer is not a name.
export const MAX_NOTICE_KEY_CHARS = 1024
export const MAX_NOTICE_NAMESPACE_CHARS = 256
// The kinds whose name is withheld (see docs/security.md): a vault id may be an MCP server's URL
// with its query string, and a listener re-reads what it shows anyway.
const KEYLESS: ReadonlySet<StorageChangeKind> = new Set(['credentials', 'oauth'])

/** The channel a database's notices go out on. */
export const storageChannelName = (dbName: string): string =>
  `@dudko.dev/agent-web/storage:${scopeOf(dbName)}`

const nameOk = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max

/**
 * What a message on the channel says, or undefined when it is not a notice of this shape. The
 * channel is open to every page of the origin, so a message is checked before anyone reads it:
 * a known kind and op, a name of bounded length or none (none at all for the keyless kinds), and
 * nothing else is passed on.
 */
export const storageChangeOf = (data: unknown): StorageChange | undefined => {
  if (!isRecord(data) || data.v !== SYNC_VERSION || data.t !== 'change') return undefined
  if (typeof data.from !== 'string' || !SYNC_ID_RE.test(data.from)) return undefined
  const kind = data.kind as StorageChangeKind
  const op = data.op as StorageChangeOp
  if (!STORAGE_CHANGE_KINDS.includes(kind) || !OPS.includes(op)) return undefined
  if (data.key !== undefined && (KEYLESS.has(kind) || !nameOk(data.key, MAX_NOTICE_KEY_CHARS))) {
    return undefined
  }
  if (data.ns !== undefined && !nameOk(data.ns, MAX_NOTICE_NAMESPACE_CHARS)) return undefined
  return {
    kind,
    op,
    ...(data.key !== undefined ? { key: data.key as string } : {}),
    ...(data.ns !== undefined ? { namespace: data.ns as string } : {}),
  }
}

/** Post a notice from `tab` (a store passes the tab it was made in). */
export const postStorageChangeFrom = (
  tab: Tab,
  dbName: string | undefined,
  change: StorageChange,
): void => {
  if (!dbName) return
  const message = {
    v: SYNC_VERSION,
    t: 'change',
    from: tab.id,
    kind: change.kind,
    op: change.op,
    ...(change.key !== undefined && !KEYLESS.has(change.kind) ? { key: change.key } : {}),
    ...(change.namespace !== undefined ? { ns: change.namespace } : {}),
  }
  // What a listener would refuse is not sent: a store with a bad name says nothing.
  if (!storageChangeOf(message)) return
  hubOf(tab, storageChannelName(dbName))?.post(message)
}

/**
 * Tell the other tabs that a store in database `dbName` changed - for a store of your own on
 * IndexedDB (the built-in ones post their own): one of the built-in kinds when it keeps that kind
 * of thing, `host` for anything else (`namespace` names which of your stores, `key` which record).
 * Call it AFTER the write committed. Never put a value in it: a notice says which, not what. A
 * no-op without `dbName` or BroadcastChannel; a notice of the wrong shape is dropped.
 */
export const postStorageChange = (dbName: string | undefined, change: StorageChange): void =>
  postStorageChangeFrom(currentTab(), dbName, change)

/**
 * Hear the OTHER tabs' notices for database `dbName` (default database of the built-in stores:
 * `'agent-web'`; the React package's chat history: `'agent-web-react'`). This tab's own writes
 * are not reported - you made them. Returns the unsubscribe. A no-op (and a no-op unsubscribe)
 * without `dbName` or BroadcastChannel.
 */
export const onStorageChange = (
  dbName: string | undefined,
  listener: (change: StorageChange) => void,
): (() => void) => {
  if (!dbName) return () => undefined
  const tab = currentTab()
  const hub = hubOf(tab, storageChannelName(dbName))
  if (!hub) return () => undefined
  // The tab's one channel for the name never delivers to itself: its own posts do not come back.
  return hub.listen((data) => {
    const change = storageChangeOf(data)
    if (change) listener(change)
  })
}
