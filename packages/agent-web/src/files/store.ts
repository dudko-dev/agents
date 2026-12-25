import type { IDBPDatabase } from 'idb'
import { FILES_STORE, withAgentWebDB } from '../storage/db.js'
import type { VirtualFile, VirtualFileInfo } from './vfs.js'

/**
 * Where a file system keeps its files: one record per key, `<namespace>:<path>` (the file system
 * builds the key; a store treats it as an opaque string). The Dart and Rust cores have the same
 * four-method seam (`VfsStore`), and the same key; `infos` is this package's alone.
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
  /**
   * Optional: `all` without the contents, for a store that can list its files without reading
   * them. The same files, in no order, each as `all` answers it less `content`.
   * `VirtualFileSystem.list` asks this when it is there, and `all` otherwise.
   * `IndexedDBVfsStore` has it (a subclass that changes `all` is still the one asked);
   * `MemoryVfsStore`, which holds its contents anyway, does not.
   */
  infos?(prefix: string): Promise<VirtualFileInfo[]>
}

/**
 * `delete` of the shipped memory store that says whether the entry was there, in one step: not
 * part of `VfsStore` (whose `delete` answers nothing, as in the Dart and Rust cores) and not
 * exported from the package.
 */
export let takeFromMemory: (store: MemoryVfsStore, key: string) => boolean

/** Files in memory (tests, private mode): what `VirtualFileSystem({ memory: true })` uses. */
export class MemoryVfsStore implements VfsStore {
  private readonly files = new Map<string, VirtualFile>()

  static {
    takeFromMemory = (store, key) => store.files.delete(key)
  }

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
  /** The schema version to open the database at (see `AgentWebDBOptions.version`). */
  version?: number
  /** Told when an upgrade is held back (see `AgentWebDBOptions.onBlocked`). */
  onBlocked?: () => void
}

/**
 * Files in the shared IndexedDB database's `files` store (see storage/db.ts): what a
 * `VirtualFileSystem` uses by default.
 */
export class IndexedDBVfsStore implements VfsStore {
  readonly dbName: string
  private readonly version?: number
  private readonly onBlocked?: () => void

  constructor(opts: IndexedDBVfsStoreOptions = {}) {
    this.dbName = opts.dbName ?? 'agent-web'
    this.version = opts.version
    this.onBlocked = opts.onBlocked
  }

  /** One operation on the database (`withAgentWebDB`). */
  private use<T>(f: (db: IDBPDatabase) => Promise<T>): Promise<T> {
    const { dbName, version, onBlocked } = this
    return withAgentWebDB({ dbName, version, onBlocked }, f)
  }

  async get(key: string): Promise<VirtualFile | undefined> {
    return (await this.use((db) => db.get(FILES_STORE, key))) as VirtualFile | undefined
  }

  async put(key: string, file: VirtualFile): Promise<void> {
    await this.use((db) => db.put(FILES_STORE, file, key))
  }

  async delete(key: string): Promise<void> {
    await this.use((db) => db.delete(FILES_STORE, key))
  }

  async all(prefix: string): Promise<VirtualFile[]> {
    const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`)
    return (await this.use((db) => db.getAll(FILES_STORE, range))) as VirtualFile[]
  }

  /**
   * The files under a prefix less their contents. A record holds its content, so each is still
   * read from the database, but one at a time and only its other fields are kept: not every
   * file's content at once, as `all` holds them.
   */
  async infos(prefix: string): Promise<VirtualFileInfo[]> {
    // A store with an `all` of its own says there what its files are.
    if (this.all !== IndexedDBVfsStore.prototype.all) {
      return (await this.all(prefix)).map(({ content: _drop, ...info }) => info)
    }
    const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`)
    return this.use(async (db) => {
      const out: VirtualFileInfo[] = []
      let at = await db.transaction(FILES_STORE).store.openCursor(range)
      for (; at; at = await at.continue()) {
        const { content: _drop, ...info } = at.value as VirtualFile
        out.push(info)
      }
      return out
    })
  }
}
