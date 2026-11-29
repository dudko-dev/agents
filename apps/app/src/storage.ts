import { onStorageChange, postStorageChange, type StorageChange } from '@dudko.dev/agent-web'

/**
 * Every place the app keeps something in the browser, named here and nowhere else. The app shares
 * its origin (agent.dudko.dev) with the demo at /demo/, so it shares every IndexedDB database,
 * localStorage key and BroadcastChannel with it: all of the app's are its own, under these names
 * (`tests/storage.test.ts` checks that every store the app opens is opened with one of them).
 */
export const STORAGE = {
  /** The core's IndexedDB (`dbName` of its vault, memory sessions, run store and file system). */
  core: 'agent-app',
  /** The React package's saved chats (`ChatHistoryStore`). */
  chats: 'agent-app-chats',
  /** The app's cache of the providers' model listings and the user's model choices. */
  models: 'agent-app-models',
  /**
   * The person's files (the files phase): a database of its own, not opened yet - so "clear my
   * files" deletes this one and never touches the keys in `core`.
   */
  files: 'agent-app-files',
  /** The local knowledge index (the memory / RAG phase): its own database too, not opened yet. */
  knowledge: 'agent-app-knowledge',
  /**
   * The person's own skills (the core's file system, one folder per skill): a database of its
   * own, so neither the files nor the keys are touched when a skill is.
   */
  skills: 'agent-app-skills',
  /** The service worker's Cache Storage (one cache per build: this, then the build's hash). */
  shellCache: 'agent-app-shell-',
  /** localStorage / sessionStorage keys. */
  prefix: 'agent-app:',
} as const

/** Every IndexedDB database the app has or will have (the "delete everything" of Settings). */
export const DATABASES = [
  STORAGE.core,
  STORAGE.chats,
  STORAGE.models,
  STORAGE.files,
  STORAGE.knowledge,
  STORAGE.skills,
] as const

/** A localStorage / sessionStorage key of the app. */
export const storageKey = (name: string): string => `${STORAGE.prefix}${name}`

/** The localStorage keys another tab's write is followed on (the browser's `storage` event). */
export const SHARED_KEYS = {
  /** `state/settings.ts`: what the person chose that is not a secret. */
  settings: 'settings',
  /** `mcp/records.ts`: the person's MCP servers (names, addresses, header NAMES). */
  mcp: 'mcp-servers',
} as const

/**
 * The secrets of a person's MCP server in the vault (`STORAGE.core`): its header values, as one
 * encrypted record. (Its OAuth tokens are the core's own records there, by the server's URL.)
 */
export const mcpHeadersRef = (serverId: string): string => `app:mcp:${serverId}:headers`

/**
 * What another tab of the app can change under this one, and what this tab does about it:
 * - `credentials` - a provider's key stored or removed (the core's `credentials` notice of the
 *   vault, `STORAGE.core`): the connected providers are listed again, nothing decrypted for that;
 * - `oauth` - an MCP server's sign-in (the core's `oauth` notice, `STORAGE.core`);
 * - `models` - a listing or a model choice (the app's own `host` notice, `STORAGE.models`);
 * - `files` - the workspace (the core's `files` notice, `STORAGE.files`);
 * - `skills` - the person's skills (the core's `files` notice of their file system, `STORAGE.skills`);
 * - `settings`, `mcp` - a localStorage key of `SHARED_KEYS` (the browser's `storage` event);
 * - `wiped`, `restored` - "Delete everything", or a backup restored, in another tab (the app's
 *   `host` notice of the device, `STORAGE.core`): this tab cannot follow that piece by piece, so it
 *   starts again (`state/other-tabs.ts`).
 * The saved chats and the agent's memory are not here: the React package's `useChatHistory` and
 * `useAgent` follow them (`STORAGE.chats`, `STORAGE.core`), with a run of another tab watched live.
 */
export type SharedScope =
  | 'credentials'
  | 'oauth'
  | 'models'
  | 'files'
  | 'skills'
  | 'settings'
  | 'mcp'
  | 'wiped'
  | 'restored'

/** The app's own `host` notices: which of its stores (`namespace`), on which database's channel. */
export const HOST_NOTICES = {
  /** The model listings and the choices kept with them (`state/models-db.ts`). */
  models: { dbName: STORAGE.models, namespace: 'models' },
  /** Everything of the app on this device: deleted (`clear`) or restored from a backup (`put`). */
  device: { dbName: STORAGE.core, namespace: 'device' },
} as const

const isHost = (c: StorageChange, notice: (typeof HOST_NOTICES)[keyof typeof HOST_NOTICES]) =>
  c.kind === 'host' && c.namespace === notice.namespace

/** Which database's notices a scope hears, and which of them are its. */
const NOTICES: Partial<
  Record<SharedScope, { dbName: string; accept: (c: StorageChange) => boolean; now?: true }>
> = {
  credentials: { dbName: STORAGE.core, accept: (c) => c.kind === 'credentials' },
  oauth: { dbName: STORAGE.core, accept: (c) => c.kind === 'oauth' },
  models: { dbName: STORAGE.models, accept: (c) => isHost(c, HOST_NOTICES.models) },
  files: { dbName: STORAGE.files, accept: (c) => c.kind === 'files' },
  skills: { dbName: STORAGE.skills, accept: (c) => c.kind === 'files' },
  wiped: {
    dbName: STORAGE.core,
    accept: (c) => isHost(c, HOST_NOTICES.device) && c.op === 'clear',
    now: true,
  },
  restored: {
    dbName: STORAGE.core,
    accept: (c) => isHost(c, HOST_NOTICES.device) && c.op === 'put',
    now: true,
  },
}
const WEB_STORAGE: Partial<Record<SharedScope, string>> = {
  settings: storageKey(SHARED_KEYS.settings),
  mcp: storageKey(SHARED_KEYS.mcp),
}

/** A burst of notices (a file per tool call, a skill's files) is one call, this long after the last. */
export const SETTLE_MS = 100

/**
 * Hear another tab's change of `scope` (see `SharedScope`). The listener is told THAT it changed,
 * nothing else: a notice is somebody else's message (any page of the origin can post one), so
 * nothing is taken from it - the listener reads its own store again, which checks what it reads
 * as on any read. A burst is one call (`SETTLE_MS`); `wiped` / `restored` are at once. This tab's
 * own writes are not heard. Returns the unsubscribe; a no-op without BroadcastChannel (a notice)
 * or a window (a `storage` event).
 */
export const onOtherTabChange = (scope: SharedScope, listener: () => void): (() => void) => {
  const notice = NOTICES[scope]
  if (notice) {
    let timer: ReturnType<typeof setTimeout> | undefined
    const later = () => {
      if (notice.now) return listener()
      clearTimeout(timer)
      timer = setTimeout(() => listener(), SETTLE_MS)
    }
    const off = onStorageChange(notice.dbName, (change) => {
      if (notice.accept(change)) later()
    })
    return () => {
      clearTimeout(timer)
      off()
    }
  }
  const key = WEB_STORAGE[scope]
  if (!key || typeof window === 'undefined') return () => {}
  // `key === null`: the whole of localStorage was cleared (by any page of the origin).
  const onStorage = (e: StorageEvent) => {
    if (e.key === key || e.key === null) listener()
  }
  window.addEventListener('storage', onStorage)
  return () => window.removeEventListener('storage', onStorage)
}

/**
 * Tell the other tabs that a store of the app changed, after the write committed - names only,
 * never a key or a value:
 * - `credentials`: a provider's key stored or removed in the vault (`state/vault.ts` writes it
 *   through the core's `IndexedDBVault`, so the app posts the core's own `credentials` notice for
 *   it - which carries no name at all);
 * - `models`: a listing or a choice written (the app's `host` notice: which store);
 * - `wiped` / `restored`: "Delete everything" or a restore has done its writes (`host`, the device).
 */
export const tellOtherTabs = (
  what: 'credentials' | 'models' | 'wiped' | 'restored',
  op: 'put' | 'delete' = 'put',
): void => {
  if (what === 'credentials') return postStorageChange(STORAGE.core, { kind: 'credentials', op })
  const notice = what === 'models' ? HOST_NOTICES.models : HOST_NOTICES.device
  postStorageChange(notice.dbName, {
    kind: 'host',
    op: what === 'wiped' ? 'clear' : what === 'restored' ? 'put' : op,
    namespace: notice.namespace,
  })
}
