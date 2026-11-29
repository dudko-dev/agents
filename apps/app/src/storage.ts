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

/** What another tab of the app can change under this one. */
export type SharedScope = 'credentials' | 'chats' | 'models' | 'settings'

/**
 * The secrets of a person's MCP server in the vault (`STORAGE.core`): its header values, as one
 * encrypted record. (Its OAuth tokens are the core's own records there, by the server's URL.)
 */
export const mcpHeadersRef = (serverId: string): string => `app:mcp:${serverId}:headers`

/**
 * Where the app's hooks hear that another tab changed something. Cross-tab sync (change notices
 * over BroadcastChannel, a session lock, a live view of a run in another tab) belongs to the
 * libraries and is being added there; until the app is wired to it, another tab's change shows
 * on the next load, and this returns no subscription.
 */
export const onOtherTabChange = (_scope: SharedScope, _listener: () => void): (() => void) => {
  return () => {}
}
