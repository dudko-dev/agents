import type { IDBPDatabase } from 'idb'
import { SESSIONS_STORE, withAgentWebDB } from '../storage/db.js'
import { postStorageChangeFrom } from '../sync/notices.js'
import { currentTab, type Tab } from '../sync/tab.js'
import type { ContextStore, StoredMessage } from './store.js'

export interface IndexedDBStoreOptions {
  /** Database name, forwarded to the shared IDB owner (default 'agent-web'). */
  dbName?: string
  /** The schema version to open the database at (see `AgentWebDBOptions.version`). */
  version?: number
  /** Told when an upgrade is held back (see `AgentWebDBOptions.onBlocked`). */
  onBlocked?: () => void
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
  private readonly onBlocked?: () => void
  private readonly tab: Tab

  constructor(opts: IndexedDBStoreOptions = {}) {
    this.dbName = opts.dbName ?? 'agent-web'
    this.version = opts.version
    this.onBlocked = opts.onBlocked
    this.tab = currentTab()
  }

  /** One operation on the database (`withAgentWebDB`). */
  private use<T>(f: (db: IDBPDatabase) => Promise<T>): Promise<T> {
    const { dbName, version, onBlocked } = this
    return withAgentWebDB({ dbName, version, onBlocked }, f)
  }

  async load(sessionId: string): Promise<StoredMessage[]> {
    const value = (await this.use((db) => db.get(SESSIONS_STORE, sessionId))) as
      StoredMessage[] | undefined
    return Array.isArray(value) ? value : []
  }

  async replace(sessionId: string, messages: StoredMessage[]): Promise<void> {
    // idb's write shortcut resolves once the transaction has COMMITTED: the notice comes after.
    await this.use((db) => db.put(SESSIONS_STORE, messages, sessionId))
    postStorageChangeFrom(this.tab, this.dbName, { kind: 'session', op: 'put', key: sessionId })
  }

  /**
   * Read the session and write it with `message` added in ONE readwrite transaction: two appends
   * (a message the user sent during a run, written without waiting, and the answer after it)
   * cannot both read the same transcript and drop each other's message. They land in the order
   * they were made.
   */
  async append(sessionId: string, message: StoredMessage): Promise<void> {
    await this.use(async (db) => {
      const tx = db.transaction(SESSIONS_STORE, 'readwrite')
      const stored = (await tx.store.get(sessionId)) as StoredMessage[] | undefined
      await tx.store.put([...(Array.isArray(stored) ? stored : []), message], sessionId)
      await tx.done
    })
    postStorageChangeFrom(this.tab, this.dbName, { kind: 'session', op: 'put', key: sessionId })
  }

  async clear(sessionId: string): Promise<void> {
    await this.use((db) => db.delete(SESSIONS_STORE, sessionId))
    postStorageChangeFrom(this.tab, this.dbName, { kind: 'session', op: 'delete', key: sessionId })
  }

  /** List all stored session ids. */
  async listSessions(): Promise<string[]> {
    return this.use(async (db) => (await db.getAllKeys(SESSIONS_STORE)).map(String))
  }
}
