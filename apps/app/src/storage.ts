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
  /**
   * The search index over the person's files and chats (`knowledge/`: opened in its Web Worker
   * only): its own database - an index can be built again, so it is never in a backup.
   */
  knowledge: 'agent-app-knowledge',
  /**
   * The documents and chunks of the same index once the app keeps its data on the storage ports
   * (their vectors are then behind the ports: `storage/vectors.ts`): a database of its own, not
   * opened yet - `knowledge` is shut out for good by the move.
   */
  search: 'agent-app-search',
  /**
   * The app's data behind the storage ports (`@dudko.dev/agent-store-indexeddb`), where the move
   * takes what the databases above hold - not opened yet.
   */
  store: 'agent-app-store',
  /**
   * The assistant's own notes, kept from one chat to the next (Settings → Memory,
   * `memory/store.ts`): about the person, their work and projects, decisions, preferences. A
   * database of its own: "Forget everything" there clears this one and the lessons and nothing
   * else, and a backup carries it as data. (Named before the notes were more than facts about
   * the person: the name stays - an install's notes are in it.)
   */
  memory: 'agent-app-memory',
  /**
   * The assistant's lessons - its notebook (the core's `learning`, `memory/lesson-store.ts`): the
   * core's `VfsSkillStore` on a file system of its own, NOT the workspace - the model's file tools,
   * the Files panel, the search index and "Download all" never reach it. A backup carries it as
   * data, like the notes.
   */
  lessons: 'agent-app-lessons',
  /**
   * The person's own skills (the core's file system, one folder per skill): a database of its
   * own, so neither the files nor the keys are touched when a skill is.
   */
  skills: 'agent-app-skills',
  /**
   * The clips of the person's own voices (Settings → Voice, "A voice of your own",
   * `voice-clone/clips.ts`): kept ONLY when the person chose to keep one, deleted with its voice.
   * A database of its own - never the workspace (the model's file tools, the Files panel and the
   * index never reach a voice), never in a backup.
   */
  voices: 'agent-app-voices',
  /**
   * The models downloaded "Chat on this device" (`device-chat/`): WebLLM's Cache Storage, whose fixed
   * names (`webllm/model`, `webllm/config`, `webllm/wasm`) its worker sees under this prefix
   * (`device-chat/gate.ts`' `namespacedCaches`) - weights of gigabytes, never in a backup; removing
   * that provider deletes every cache of this prefix, and so does "Delete everything". Not a prefix
   * of `deviceModels` (search by meaning, speech to text), nor it of this: removing the one never
   * deletes the other's models.
   */
  deviceChatModels: 'agent-app-device-chat-',
  /**
   * The models downloaded to run on this device (`device-models/`: Search by meaning, speech to text):
   * one Cache Storage cache, its entries keyed by the files' Hugging Face addresses - the
   * download writes it (`device-models/download.ts`), transformers.js reads it (`env.cacheKey`), "Delete
   * the downloaded model" and "Delete everything" delete from it. Never in a backup (downloaded
   * again). Not under `shellCache`'s prefix: the service worker never touches it.
   */
  deviceModels: 'agent-app-device-models',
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
  STORAGE.search,
  STORAGE.skills,
  STORAGE.memory,
  STORAGE.lessons,
  STORAGE.voices,
  STORAGE.store,
] as const

/**
 * The number the app opens each database at, where it opens it itself (`state/models-db.ts`,
 * `memory/store.ts`, `voice-clone/clips.ts`, `knowledge/db.ts`, and `knowledge/drop.ts` before it
 * deletes the index). Frozen: nothing assigns it. A
 * database the move has raised refuses these (`VersionError`) - that is what shuts a window of
 * this build out of the old data after the switch.
 */
export const OPEN_AT = Object.freeze({ models: 1, memory: 1, voices: 1, knowledge: 2 })

/**
 * The version this build knows each of the app's databases at: what it opens itself (`OPEN_AT`)
 * and what the packages open (the core's four, the chat history's). One found above it was written
 * by a newer build (`state/outdated.ts`). Held to what the opens really make
 * (`tests/outdated.test.ts`): a number too low here would say of a healthy device that it is newer.
 * The databases of the storage ports (`STORAGE.store`, `STORAGE.search`) are not opened by this
 * build: the one that opens them adds them.
 */
export const BUILT_IN_VERSIONS: Readonly<Record<string, number>> = Object.freeze({
  [STORAGE.core]: 3,
  [STORAGE.files]: 3,
  [STORAGE.lessons]: 3,
  [STORAGE.skills]: 3,
  [STORAGE.chats]: 1,
  [STORAGE.models]: OPEN_AT.models,
  [STORAGE.memory]: OPEN_AT.memory,
  [STORAGE.voices]: OPEN_AT.voices,
  [STORAGE.knowledge]: OPEN_AT.knowledge,
})

/** A localStorage / sessionStorage key of the app. */
export const storageKey = (name: string): string => `${STORAGE.prefix}${name}`

/**
 * Whether a localStorage / sessionStorage key is the app's: what "delete everything" removes. The
 * storage ports' backend holds keys there under its own prefix, with the database's name: a delete
 * on a full store keeps what it removed (a file's path among them) until the store has room.
 */
export const isOwnKey = (key: string): boolean =>
  key.startsWith(STORAGE.prefix) || key.startsWith(`dudko-agent-store:${STORAGE.store}:`)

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
 * The values of a site's headers in the vault (`state/site-keys.ts`): one encrypted record, by
 * the site's host.
 */
export const siteKeyRef = (host: string): string => `app:site:${host}:headers`

/**
 * What another tab of the app can change under this one, and what this tab does about it:
 * - `credentials` - a provider's key stored or removed (the core's `credentials` notice of its
 *   `VaultCredentialStore`, `STORAGE.core`): the connected providers are listed again, nothing
 *   decrypted for that;
 * - `oauth` - an MCP server's sign-in (the core's `oauth` notice, `STORAGE.core`);
 * - `models` - a listing or a model choice (the app's own `host` notice, `STORAGE.models`);
 * - `files` - the workspace (the core's `files` notice, `STORAGE.files`);
 * - `skills` - the person's skills (the core's `files` notice of their file system, `STORAGE.skills`);
 * - `memory` - the assistant's notes (the app's own `host` notice, `STORAGE.memory`);
 * - `lessons` - the assistant's lessons (the core's `skills` notice of their `VfsSkillStore` and
 *   the `files` notice of its file system, `STORAGE.lessons`; the React package's `useAgent`
 *   hears the `skills` one too, and reads the agent's lessons again);
 * - `chats` - a saved chat written or deleted (the React package's `chats` notice,
 *   `STORAGE.chats`): the search index reads the chat list again (`knowledge/service.ts`) - the
 *   chat screen itself follows through `useChatHistory`;
 * - `settings`, `mcp` - a localStorage key of `SHARED_KEYS` (the browser's `storage` event);
 * - `wiped`, `restored` - "Delete everything", or a backup restored, in another tab (the app's
 *   `host` notice of the device, `STORAGE.core`): this tab cannot follow that piece by piece, so it
 *   starts again (`state/other-tabs.ts`).
 * The open chat and the agent's memory are not here: the React package's `useChatHistory` and
 * `useAgent` follow them (`STORAGE.chats`, `STORAGE.core`), with a run of another tab watched live.
 */
export type SharedScope =
  | 'credentials'
  | 'oauth'
  | 'models'
  | 'files'
  | 'skills'
  | 'memory'
  | 'lessons'
  | 'chats'
  | 'settings'
  | 'mcp'
  | 'wiped'
  | 'restored'

/** The app's own `host` notices: which of its stores (`namespace`), on which database's channel. */
export const HOST_NOTICES = {
  /** The model listings and the choices kept with them (`state/models-db.ts`). */
  models: { dbName: STORAGE.models, namespace: 'models' },
  /** The assistant's notes (`memory/store.ts`). */
  memory: { dbName: STORAGE.memory, namespace: 'memory' },
  /** Everything of the app on this device: deleted (`clear`) or restored from a backup (`put`). */
  device: { dbName: STORAGE.core, namespace: 'device' },
  /** A tab on the old data is about to try the move again (`switch/`): the others let go of it. */
  letGo: { dbName: STORAGE.core, namespace: 'let-go' },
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
  memory: { dbName: STORAGE.memory, accept: (c) => isHost(c, HOST_NOTICES.memory) },
  // The core's `VfsSkillStore` (`skills`: a lesson saved or forgotten) and its file system
  // (`files`: what an Undo could bring back) - both of the lessons' own database.
  lessons: {
    dbName: STORAGE.lessons,
    accept: (c) => c.kind === 'skills' || c.kind === 'files',
  },
  files: { dbName: STORAGE.files, accept: (c) => c.kind === 'files' },
  skills: { dbName: STORAGE.skills, accept: (c) => c.kind === 'files' },
  chats: { dbName: STORAGE.chats, accept: (c) => c.kind === 'chats' },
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
 * - `models`: a listing or a choice written (the app's `host` notice: which store);
 * - `memory`: a note saved, changed or forgotten (the same: which store - never which note);
 * - `wiped` / `restored`: "Delete everything" or a restore has done its writes (`host`, the device).
 * A provider's key stored or removed is told by the core's own `VaultCredentialStore`
 * (`state/vault.ts`): its `credentials` notice, which carries no name at all. A lesson saved or
 * forgotten is told by the core's own `VfsSkillStore` (its `skills` notice: which lesson).
 */
export const tellOtherTabs = (
  what: 'models' | 'memory' | 'wiped' | 'restored',
  op: 'put' | 'delete' = 'put',
): void => {
  const notice =
    what === 'models'
      ? HOST_NOTICES.models
      : what === 'memory'
        ? HOST_NOTICES.memory
        : HOST_NOTICES.device
  postStorageChange(notice.dbName, {
    kind: 'host',
    op: what === 'wiped' ? 'clear' : what === 'restored' ? 'put' : op,
    namespace: notice.namespace,
  })
}

/** Ask the other tabs on the old data to let go of it: this one is about to try the move again. */
export const askToLetGo = (): void => {
  const { dbName, namespace } = HOST_NOTICES.letGo
  postStorageChange(dbName, { kind: 'host', op: 'put', namespace })
}

/** Another tab asks this one to let go of the old data. Returns the unsubscribe. */
export const onAskedToLetGo = (listener: () => void): (() => void) =>
  onStorageChange(HOST_NOTICES.letGo.dbName, (change) => {
    if (isHost(change, HOST_NOTICES.letGo)) listener()
  })

/**
 * The notice a store on the storage ports (`src/storage/`) posts once a write committed: the one
 * the store it stands for posted - the core's `session`, `runs` or `chats` - under the name the
 * tabs share the store by. Without a name nothing is sent.
 */
export const tellStoreChange = (dbName: string | undefined, change: StorageChange): void =>
  postStorageChange(dbName, change)

/** The `host` notice of the settings a store on the ports keeps (`storage/settings.ts`). */
export const tellStoreSettings = (dbName: string | undefined): void =>
  tellStoreChange(dbName, { kind: 'host', op: 'put', namespace: 'settings' })

/** Another tab changed the settings kept under `dbName`. Returns the unsubscribe. */
export const onStoreSettings = (dbName: string, listener: () => void): (() => void) =>
  onStorageChange(dbName, (change) => {
    if (change.kind === 'host' && change.namespace === 'settings') listener()
  })
