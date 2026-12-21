import { FILES_STORE, openAgentWebDB } from '../storage/db.js'
import type { VirtualFile } from './vfs.js'

/**
 * Where a file system keeps its files: one record per key, `<namespace>:<path>` (the file system
 * builds the key; a store treats it as an opaque string). The Dart and Rust cores have the same
 * four-method seam (`VfsStore`), and the same key.
 *
 * A store does no work of the file system's: no path is normalized, no size judged, no listener
 * told. `get` answers the file as it was written, or `undefined`; `delete` of a key that is not
 * there is not an error; `all` answers every file whose key starts with the prefix, in no order
 * (the file system sorts them).
 *
 * A store the origin's tabs SHARE sets `dbName`: the file system then tells the other tabs which
 * file changed (a `files` notice, see `onStorageChange`) once `put` or `delete` has settled - the
 * name is the one those notices go out under. Without it (an in-memory store) nothing is told.
 */
export interface VfsStore {
  /** The database the tabs share, and the name the `files` notices go out under. */
  readonly dbName?: string
  get(key: string): Promise<VirtualFile | undefined>
  put(key: string, file: VirtualFile): Promise<void>
  delete(key: string): Promise<void>
  /** Every file whose key starts with `prefix` (`<namespace>:<path prefix>`). */
  all(prefix: string): Promise<VirtualFile[]>
}

/** Files in memory (tests, private mode): what `VirtualFileSystem({ memory: true })` uses. */
export class MemoryVfsStore implements VfsStore {
  private readonly files = new Map<string, VirtualFile>()

  async get(key: string): Promise<VirtualFile | undefined> {
    return this.files.get(key)
  }
  async put(key: string, file: VirtualFile): Promise<void> {
    this.files.set(key, file)
  }
  async delete(key: string): Promise<void> {
    this.files.delete(key)
  }
  async all(prefix: string): Promise<VirtualFile[]> {
    return [...this.files].filter(([key]) => key.startsWith(prefix)).map(([, file]) => file)
  }
}

export interface IndexedDBVfsStoreOptions {
  /** IndexedDB database name, forwarded to the shared owner (default 'agent-web'). */
  dbName?: string
  /** The schema version to open the database at (default: the package's own - see `AgentWebDBOptions`). */
  version?: number
}

/**
 * Files in the shared IndexedDB database's `files` store (see storage/db.ts): what a
 * `VirtualFileSystem` uses by default.
 */
export class IndexedDBVfsStore implements VfsStore {
  readonly dbName: string
  private readonly version?: number

  constructor(opts: IndexedDBVfsStoreOptions = {}) {
    this.dbName = opts.dbName ?? 'agent-web'
    this.version = opts.version
  }

  private open() {
    return openAgentWebDB({ dbName: this.dbName, version: this.version })
  }

  async get(key: string): Promise<VirtualFile | undefined> {
    const db = await this.open()
    return (await db.get(FILES_STORE, key)) as VirtualFile | undefined
  }

  async put(key: string, file: VirtualFile): Promise<void> {
    const db = await this.open()
    await db.put(FILES_STORE, file, key)
  }

  async delete(key: string): Promise<void> {
    const db = await this.open()
    await db.delete(FILES_STORE, key)
  }

  async all(prefix: string): Promise<VirtualFile[]> {
    const db = await this.open()
    return (await db.getAll(
      FILES_STORE,
      IDBKeyRange.bound(prefix, `${prefix}\uffff`),
    )) as VirtualFile[]
  }
}
