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
// version nothing else would make it. One found at the new version already without a store gets no
// upgrade to make it in: with no record at all it is made again, with records it is refused
// (`openWhole`).
//
// Nothing here ever writes a record, and nothing reads a store the move does not name: the key and
// the secrets of `agent-app` (`keys`, `secrets`) are never opened by a transaction of the move.
import { deleteDatabase, openDatabase, type Database, type OpenHooks } from '../idb.ts'
import { materialize } from './canonical.ts'
import { OLD_DATABASES } from './plan.ts'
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

/** A database of the old layout that holds records and lacks a store: nothing of it is changed. */
export class MoveHalfMade extends Error {
  readonly database: string
  readonly missing: readonly string[]
  constructor(database: string, missing: readonly string[]) {
    super(
      `the old database "${database}" holds records and lacks ${missing.join(', ')}: nothing of it was changed`,
    )
    this.name = 'MoveHalfMade'
    this.database = database
    this.missing = missing
  }
}

const raisedVersions: Readonly<Record<string, number>> = OLD_DATABASES

/** The stores of `name`'s layout that `db` lacks. */
const lacking = (name: string, db: Database): string[] => {
  const schemas: Readonly<Record<string, object>> = OLD_SCHEMAS
  return Object.keys(schemas[name] ?? {}).filter((store) => !db.objectStoreNames.contains(store))
}

const recordsIn = async (db: Database): Promise<number> => {
  let records = 0
  for (const store of [...db.objectStoreNames]) records += await db.count(store)
  return records
}

/**
 * The database `name` at `version`, with every store of its layout: the upgrade makes the ones it
 * lacks. At the raised version already and lacking one there is no upgrade to make it in: a
 * database with no record at all is made again, one with records is refused (`MoveHalfMade`).
 */
export const openWhole = async (
  name: string,
  version: number,
  hooks: OpenHooks = {},
  created?: () => void,
): Promise<Database> => {
  const open = () =>
    openDatabase(
      name,
      version,
      (upgrading, _tx, oldVersion) => {
        if (oldVersion === 0) created?.()
        complete(name, upgrading)
      },
      hooks,
    )
  const db = await open()
  const raised = raisedVersions[name]
  const missing = raised !== undefined && version >= raised ? lacking(name, db) : []
  if (missing.length === 0) return db
  let records: number
  try {
    records = await recordsIn(db)
  } finally {
    db.close()
  }
  if (records > 0) throw new MoveHalfMade(name, missing)
  await deleteDatabase(name, hooks.blocked)
  return open()
}

/** Whether a database at the raised version is one `openWhole` would have to make or refuse. */
export const isHalfMade = (name: string, version: number, stores: DOMStringList): boolean => {
  const raised = raisedVersions[name]
  const schemas: Readonly<Record<string, object>> = OLD_SCHEMAS
  if (raised === undefined || version !== raised) return false
  return Object.keys(schemas[name] ?? {}).some((store) => !stores.contains(store))
}

/**
 * The old databases named in `versions` (name to the version it is at) raised as the move raises
 * them, with their stores; one at the raised version already is only looked at, and mended where
 * it can be. None is made that was not named, and one above the raised version is left.
 */
export const raiseOldDatabases = async (
  versions: Readonly<Record<string, number>>,
  blocked?: (database: string) => void,
): Promise<void> => {
  for (const [name, version] of Object.entries(versions)) {
    const raised = raisedVersions[name]
    if (raised === undefined || version > raised) continue
    ;(await openWhole(name, raised, { blocked: () => blocked?.(name) })).close()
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
  /** An open that waited has gone through. */
  unblocked?: (database: string) => void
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
   * Open every database in `versions` at its version, one after the other (`openWhole`). A database
   * that is already at a HIGHER version fails the open (`schema_too_new`): the move does not read
   * what it cannot name.
   */
  static async open(versions: Readonly<Record<string, number>>, hooks: SourceHooks = {}) {
    const source = new IdbSource(hooks)
    try {
      for (const [name, version] of Object.entries(versions)) {
        let waited = false
        const db = await openWhole(
          name,
          version,
          {
            blocked: () => {
              waited = true
              hooks.blocked?.(name)
            },
            // A newer build (or a delete) asks for the database: let it go, and stop.
            blocking: () => source.#let(name),
            terminated: () => source.#let(name),
          },
          () => source.created.add(name),
        )
        source.#connections.set(name, db)
        if (waited) hooks.unblocked?.(name)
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
