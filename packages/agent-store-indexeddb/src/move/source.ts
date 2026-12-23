// The old data as the move reads it: the nine IndexedDB databases of the previous release and the
// localStorage keys beside them.
//
// Opening an old database is how the previous release is shut out of it: every database is opened
// at the version the NEXT release uses (`plan.ts`), which is higher than the one the previous
// release opens, so from then on its code gets a `VersionError` instead of data - and the tabs of it
// that are open are told at once (`versionchange`: the previous release closes its connection and
// starts over). The upgrade deletes no store and touches no record. A database that was not there
// is made empty, at that version, for the same reason: a tab of the previous release that has not
// written yet must not be able to start writing into a database this move will never look at again.
// A store the app's code expects and a database lacks is made empty (`OLD_SCHEMAS`): at the new
// version nothing else would make it.
//
// Nothing here ever writes a record, and nothing reads a store the move does not name: the key and
// the secrets of `agent-app` (`keys`, `secrets`) are never opened by a transaction of the move.
import { openDatabase, type Database } from '../idb.ts'
import { materialize } from './canonical.ts'
import { OLD_SCHEMAS, type OldStoreShape } from './schemas.ts'

/** Make the stores of `name`'s layout that `db` lacks: in its upgrade. */
const complete = (name: string, db: Database): void => {
  const schemas: Readonly<Record<string, Readonly<Record<string, OldStoreShape>>>> = OLD_SCHEMAS
  for (const [store, { keyPath, index }] of Object.entries(schemas[name] ?? {})) {
    if (db.objectStoreNames.contains(store)) continue
    const made = db.createObjectStore(store, keyPath === undefined ? undefined : { keyPath })
    if (index !== undefined) made.createIndex(index, index)
  }
}

/** A store of old records, read one at a time. */
export interface OldStore {
  /** Every key, in the order the old store keeps them. */
  keys(): Promise<IDBValidKey[]>
  /** One record (a `Blob` in it is read into plain data: `canonical.ts`), or undefined. */
  get(key: IDBValidKey): Promise<unknown>
}

/** What the host is told while the old databases are opened. */
export interface SourceHooks {
  /** An old database's upgrade waits: another connection (a tab of an older build) keeps it. */
  blocked?: (database: string) => void
  /**
   * An old database's connection of the move was closed from outside (a "Delete everything" in
   * another tab, the browser): the move cannot go on, and what it moved so far stands.
   */
  detached?: (database: string) => void
}

/** The move lost a connection to an old database: it stops (it is resumable). */
export class MoveDetached extends Error {
  readonly database: string
  constructor(database: string) {
    super(`the connection to the old database "${database}" was closed from outside`)
    this.name = 'MoveDetached'
    this.database = database
  }
}

class IdbOldStore implements OldStore {
  readonly #source: IdbSource
  readonly #database: string
  readonly #store: string

  constructor(source: IdbSource, database: string, store: string) {
    this.#source = source
    this.#database = database
    this.#store = store
  }

  async keys(): Promise<IDBValidKey[]> {
    return this.#source.use(this.#database, (db) => db.getAllKeys(this.#store))
  }

  async get(key: IDBValidKey): Promise<unknown> {
    const value = await this.#source.use(this.#database, (db) => db.get(this.#store, key))
    return materialize(value)
  }
}

/** The old IndexedDB databases, opened at the versions of the next release. */
export class IdbSource {
  readonly #connections = new Map<string, Database>()
  readonly #hooks: SourceHooks
  #lost: string | null = null
  /** Databases that were not there before: made empty. */
  readonly created = new Set<string>()

  private constructor(hooks: SourceHooks) {
    this.#hooks = hooks
  }

  /**
   * Open every database in `versions` at its version, one after the other. A database that is
   * already at a HIGHER version fails the open (`schema_too_new`): the move does not read what it
   * cannot name.
   */
  static async open(versions: Readonly<Record<string, number>>, hooks: SourceHooks = {}) {
    const source = new IdbSource(hooks)
    try {
      for (const [name, version] of Object.entries(versions)) {
        const db = await openDatabase(
          name,
          version,
          (upgrading, _tx, oldVersion) => {
            if (oldVersion === 0) source.created.add(name)
            complete(name, upgrading)
          },
          {
            blocked: () => hooks.blocked?.(name),
            // A newer build (or a delete) asks for the database: let it go, and stop.
            blocking: () => source.#let(name),
            terminated: () => source.#let(name),
          },
        )
        source.#connections.set(name, db)
      }
    } catch (error) {
      source.close()
      throw error
    }
    return source
  }

  #let(name: string): void {
    const db = this.#connections.get(name)
    this.#connections.delete(name)
    try {
      db?.close()
    } catch {
      // already closed
    }
    this.#lost ??= name
    this.#hooks.detached?.(name)
  }

  /** The database a connection was lost to, if any. */
  get lost(): string | null {
    return this.#lost
  }

  /** Throws `MoveDetached` once a connection was lost. */
  check(): void {
    if (this.#lost !== null) throw new MoveDetached(this.#lost)
  }

  async use<T>(database: string, body: (db: Database) => Promise<T>): Promise<T> {
    this.check()
    const db = this.#connections.get(database)
    if (!db) throw new MoveDetached(database)
    try {
      return await body(db)
    } catch (error) {
      // A connection closed under the call reads as a lost one, not as a failed read.
      this.check()
      throw error
    }
  }

  /** The store `store` of `database`, or null when the database has no such store. */
  store(database: string, store: string): OldStore | null {
    this.check()
    const db = this.#connections.get(database)
    if (!db || !db.objectStoreNames.contains(store)) return null
    return new IdbOldStore(this, database, store)
  }

  /** The names of the stores `database` has. */
  stores(database: string): string[] {
    this.check()
    const db = this.#connections.get(database)
    return db ? [...db.objectStoreNames] : []
  }

  close(): void {
    for (const db of this.#connections.values()) {
      try {
        db.close()
      } catch {
        // already closed
      }
    }
    this.#connections.clear()
  }
}

/** Some `localStorage` keys as a store of old records (text values). */
export class LocalOldStore implements OldStore {
  readonly #storage: Storage
  readonly #names: readonly string[]

  constructor(storage: Storage, names: readonly string[]) {
    this.#storage = storage
    this.#names = names
  }

  /** The names that are set. A read that throws fails the move: "cannot tell" is never "none". */
  async keys(): Promise<IDBValidKey[]> {
    return this.#names.filter((name) => this.#storage.getItem(name) !== null)
  }

  async get(key: IDBValidKey): Promise<unknown> {
    return this.#storage.getItem(String(key)) ?? undefined
  }
}
