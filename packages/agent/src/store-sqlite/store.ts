// The store a host holds: the ports as `call(op, args)`, promises, and notices after commit.
//
// `node:sqlite` is synchronous, so a call runs on the event loop and blocks it for as long as the
// database takes (docs: how long). What does NOT block is the wait for another process: a write
// that finds the lock taken goes into a queue and is tried again from a timer, and the calls made
// meanwhile wait behind it, so calls run in the order they were made.
import { resolve } from 'node:path'
import { Busy, StoreCore, whileBusy, type Args } from './core.ts'
import { ErrorCode, StorageError, type StorageBackend, type StorageNotice } from './ports.ts'

export interface SqliteStoreOptions {
  /** The database file. It and its directory are created when they are not there. */
  path: string
  /** Where the bytes of blobs go (default `<path>-blobs`). */
  blobDir?: string
  /**
   * How long a call waits for another process's lock before it fails with `internal`
   * (default 15000 ms).
   */
  busyTimeoutMs?: number
  /** The clock, whole milliseconds (default `Date.now`): `updatedAt` and the blob grace. */
  clock?: () => number
}

export interface SqliteStore extends StorageBackend {
  /** One operation of the storage contract (`chats.put`, `messages.saveChat`, ...). */
  call<T = unknown>(op: string, args?: Record<string, unknown>): Promise<T>
  /** Called after each write of THIS store commits; returns the way to stop. */
  onNotice(listener: (notice: StorageNotice) => void): () => void
  /** Waits for the calls in flight, then closes the database. Further calls are refused. */
  close(): Promise<void>
}

export interface MaintenanceOptions {
  /** How long after the last call the WAL is cut to nothing; `false`: only at close. */
  walTruncateMs?: number | false
  /** How long after opening old tombstones are scrubbed; `false`: never. */
  scrubAfterMs?: number | false
}

const WAL_TRUNCATE_MS = 2000
const SCRUB_AFTER_MS = 3000
const SCRUB_BATCH = 500

const closed = (): StorageError => new StorageError(ErrorCode.storeUnusable, 'the store is closed')

/** A failure that is not one of the contract's: the database's, or the file system's. */
const asStorageError = (e: unknown): StorageError =>
  e instanceof StorageError
    ? e
    : new StorageError(ErrorCode.internal, (e as Error).message ?? String(e), { cause: e })

export class Store implements SqliteStore {
  readonly core: StoreCore
  readonly #maintenance: MaintenanceOptions
  readonly #listeners = new Set<(notice: StorageNotice) => void>()
  /** Settles when the last queued call has; undefined while nothing waits. */
  #tail: Promise<void> | undefined
  #closing: Promise<void> | undefined
  #truncate: NodeJS.Timeout | undefined
  #scrub: NodeJS.Timeout | undefined

  constructor(core: StoreCore, maintenance: MaintenanceOptions = {}) {
    this.core = core
    this.#maintenance = maintenance
    const after = maintenance.scrubAfterMs ?? SCRUB_AFTER_MS
    if (after !== false) {
      this.#scrub = setTimeout(() => void this.#scrubAll(), after)
      this.#scrub.unref()
    }
    this.#armTruncate()
  }

  call<T = unknown>(op: string, args: Record<string, unknown> = {}): Promise<T> {
    if (this.#closing !== undefined) return Promise.reject(closed())
    // What crosses the contract is JSON: an `undefined` property is an absent one, a Date is its
    // text. A copy too, so a queued call keeps what it was given.
    let clean: Args
    try {
      clean = JSON.parse(JSON.stringify(args)) as Args
    } catch (e) {
      return Promise.reject(
        new StorageError(
          ErrorCode.invalidArgument,
          `the arguments are not JSON: ${(e as Error).message}`,
        ),
      )
    }
    // From now, not from the turn of a call that has to wait behind others.
    const until = performance.now() + this.core.options.busyTimeoutMs
    // `store.reopen` closes the database for a moment: nothing may run beside it.
    if (this.#tail === undefined && op !== 'store.reopen') {
      try {
        return Promise.resolve(this.#run(op, clean) as T)
      } catch (e) {
        if (!(e instanceof Busy)) return Promise.reject(asStorageError(e))
      }
    }
    return this.#enqueue(async () => {
      try {
        const { busyTimeoutMs } = this.core.options
        return (await whileBusy(busyTimeoutMs, () => this.#run(op, clean), until)) as T
      } catch (e) {
        throw asStorageError(e)
      }
    })
  }

  onNotice(listener: (notice: StorageNotice) => void): () => void {
    this.#listeners.add(listener)
    return () => void this.#listeners.delete(listener)
  }

  close(): Promise<void> {
    this.#closing ??= (async () => {
      clearTimeout(this.#truncate)
      clearTimeout(this.#scrub)
      await this.#tail
      this.core.close()
      this.#listeners.clear()
    })()
    return this.#closing
  }

  // One attempt, on the spot.
  #run(op: string, args: Args): unknown {
    try {
      return this.core.call(op, args)
    } finally {
      this.#deliver()
      this.#armTruncate()
    }
  }

  #enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = (this.#tail ?? Promise.resolve()).then(work)
    const tail = result.then(
      () => {},
      () => {},
    )
    this.#tail = tail
    void tail.then(() => {
      if (this.#tail === tail) this.#tail = undefined
    })
    return result
  }

  #deliver(): void {
    for (const notice of this.core.notices.splice(0)) {
      for (const listener of this.#listeners) {
        try {
          listener(notice)
        } catch {
          // A listener's own error is not the write's.
        }
      }
    }
  }

  // The WAL holds pages as they were before a delete: cut it once the store is quiet.
  #armTruncate(): void {
    const after = this.#maintenance.walTruncateMs ?? WAL_TRUNCATE_MS
    if (after === false || this.#closing !== undefined) return
    clearTimeout(this.#truncate)
    this.#truncate = setTimeout(() => {
      // A reader in the way: try again later.
      if (!this.core.truncateWal()) this.#armTruncate()
    }, after)
    this.#truncate.unref()
  }

  // What a tombstone of an earlier release still holds, a batch at a time, yielding between them.
  async #scrubAll(): Promise<void> {
    let cursor: string | undefined
    try {
      do {
        const done = await this.call<{ next?: string }>('tombstones.scrub', {
          limit: SCRUB_BATCH,
          cursor,
        })
        cursor = done.next
        await new Promise((r) => setImmediate(r))
      } while (cursor !== undefined && this.#closing === undefined)
    } catch {
      // The next opening tries again.
    }
  }
}

/** The options with their defaults. */
export const coreOptions = (options: SqliteStoreOptions) => {
  if (typeof options?.path !== 'string' || options.path === '' || options.path === ':memory:') {
    throw new StorageError(ErrorCode.invalidArgument, 'path must name a database file')
  }
  const path = resolve(options.path)
  return {
    path,
    options: {
      busyTimeoutMs: options.busyTimeoutMs ?? 15_000,
      clock: options.clock ?? Date.now,
      blobDir: resolve(options.blobDir ?? `${path}-blobs`),
    },
  }
}

/**
 * Opens the SQLite store at `options.path`, creating it if need be. A file written by a newer
 * release is refused (`schema_too_new`) and not touched.
 */
export const openSqliteStore = async (options: SqliteStoreOptions): Promise<SqliteStore> => {
  const { path, options: core } = coreOptions(options)
  try {
    return new Store(await StoreCore.open(path, core))
  } catch (e) {
    throw asStorageError(e)
  }
}
