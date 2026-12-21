import { openAgentWebDB, SESSIONS_STORE } from '../storage/db.js'
import { postStorageChangeFrom } from '../sync/notices.js'
import { currentTab, type Tab } from '../sync/tab.js'
import type { ContextStore, StoredMessage } from './store.js'

export interface IndexedDBStoreOptions {
  /** Database name, forwarded to the shared IDB owner (default 'agent-web'). */
  dbName?: string
  /** The schema version to open the database at (default: the package's own - see `AgentWebDBOptions`). */
  version?: number
}

/**
 * IndexedDB-backed transcript store — one record (message array) per session,
 * in the shared `sessions` object store (see storage/db.ts). Also exposes
 * session utilities: list and delete.
 *
 * Shared by every tab of the origin: a run of a session holds the session's lock while it goes
 * (`sessionLock`), and each committed write tells the other tabs which session changed (a
 * `session` notice, see `onStorageChange`).
 */
export class IndexedDBStore implements ContextStore {
  /** The database it lives in - and the name its tabs share it under (`sessionLock`, notices). */
  readonly dbName: string
  private readonly version?: number
  private readonly tab: Tab

  constructor(opts: IndexedDBStoreOptions = {}) {
    this.dbName = opts.dbName ?? 'agent-web'
    this.version = opts.version
    this.tab = currentTab()
  }

  async load(sessionId: string): Promise<StoredMessage[]> {
    const db = await openAgentWebDB({ dbName: this.dbName, version: this.version })
    const value = (await db.get(SESSIONS_STORE, sessionId)) as StoredMessage[] | undefined
    return Array.isArray(value) ? value : []
  }

  async replace(sessionId: string, messages: StoredMessage[]): Promise<void> {
    const db = await openAgentWebDB({ dbName: this.dbName, version: this.version })
    // idb's write shortcut resolves once the transaction has COMMITTED: the notice comes after.
    await db.put(SESSIONS_STORE, messages, sessionId)
    postStorageChangeFrom(this.tab, this.dbName, { kind: 'session', op: 'put', key: sessionId })
  }

  /**
   * Read the session and write it with `message` added in ONE readwrite transaction: two appends
   * (a message the user sent during a run, written without waiting, and the answer after it)
   * cannot both read the same transcript and drop each other's message. They land in the order
   * they were made.
   */
  async append(sessionId: string, message: StoredMessage): Promise<void> {
    const db = await openAgentWebDB({ dbName: this.dbName, version: this.version })
    const tx = db.transaction(SESSIONS_STORE, 'readwrite')
    const stored = (await tx.store.get(sessionId)) as StoredMessage[] | undefined
    await tx.store.put([...(Array.isArray(stored) ? stored : []), message], sessionId)
    await tx.done
    postStorageChangeFrom(this.tab, this.dbName, { kind: 'session', op: 'put', key: sessionId })
  }

  async clear(sessionId: string): Promise<void> {
    const db = await openAgentWebDB({ dbName: this.dbName, version: this.version })
    await db.delete(SESSIONS_STORE, sessionId)
    postStorageChangeFrom(this.tab, this.dbName, { kind: 'session', op: 'delete', key: sessionId })
  }

  /** List all stored session ids. */
  async listSessions(): Promise<string[]> {
    const db = await openAgentWebDB({ dbName: this.dbName, version: this.version })
    return (await db.getAllKeys(SESSIONS_STORE)).map(String)
  }
}
