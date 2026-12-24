// The public store: the engine (`StoreCore`) behind the ports, with the notices of its commits told
// to the other tabs on a BroadcastChannel.
import { StoreCore } from './core.ts'
import type { StoreDetached } from './detached.ts'
import { dropAllHeld } from './full.ts'
import { deleteDatabase, versionOf } from './idb.ts'
import type { StorageBackend, StorageNotice } from './ports.ts'

/** A change another tab or window told this one of (see `IndexedDbStorage.onRemoteNotice`). */
export interface RemoteNotice {
  /** The instance that wrote it (an id of that `IndexedDbStorage`, not of a person). */
  from: string
  notice: StorageNotice
}

/**
 * Whether a database is there, as far as the browser can say: `yes` when the browser's list of
 * databases has it, `no` when the browser listed its databases and it is not among them, `unknown`
 * when the browser cannot list them (`indexedDB.databases()` is missing in Firefox before 126, the
 * ESR 115, or failed), so the answer is not "no". The way to find out is to open it and look at
 * what is in it; what must not be done is to take it for absent.
 */
export type Existence = 'yes' | 'no' | 'unknown'

export interface OpenOptions {
  /**
   * The clock of `updatedAt` and of the blob grace (milliseconds; tests set their own). Default:
   * the wall clock.
   */
  clock?: () => number
  /**
   * Whether this instance tells other tabs of its commits and hears theirs (on a BroadcastChannel
   * named `dudko-agent-store:<databaseName>`). Default: yes where the browser has one.
   */
  broadcast?: boolean
  /** This instance's id on the channel (default: a random one). */
  instanceId?: string
  /**
   * Told when the opening has to wait because a tab of an OLDER release holds the database open and
   * does not close it (it ignores `versionchange`): the host says "close the other windows of the
   * app". It is a signal, not a failure: the opening is not given a time limit and goes through the
   * moment that tab lets go. It is only ever told when this code has to upgrade the database, which
   * the current schema (version 1) never does; it is here for the release that does.
   */
  onBlocked?: () => void
  /** For tests: the IndexedDB version to open at, above the schema's. */
  idbVersion?: number
  /**
   * How long after the opening the store blanks what old tombstones still hold
   * (`scrubTombstones`), in milliseconds, so that it is not in the way of the first screen; `false`
   * for not at all. Default: 3000.
   */
  scrubAfter?: number | false
}

/** Rows one transaction of the scrub looks at: what reads of the app wait behind. */
const SCRUB_BATCH = 100

type Listener<T> = (value: T) => void

const newInstanceId = (): string => {
  const random = (globalThis as { crypto?: Crypto }).crypto
  if (random && typeof random.randomUUID === 'function') return random.randomUUID()
  return `${Date.now().toString(36)}-${Math.floor(Math.random() * 2 ** 30).toString(36)}`
}

const openChannel = (databaseName: string): BroadcastChannel | null =>
  typeof BroadcastChannel === 'function'
    ? new BroadcastChannel(`dudko-agent-store:${databaseName}`)
    : null

const noticeOf = (raw: unknown): StorageNotice | null => {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  if (typeof r.kind !== 'string' || typeof r.op !== 'string') return null
  const n: StorageNotice = {
    kind: r.kind as StorageNotice['kind'],
    op: r.op as StorageNotice['op'],
  }
  if (typeof r.key === 'string') n.key = r.key
  if (typeof r.namespace === 'string') n.namespace = r.namespace
  return n
}

/**
 * The store: an IndexedDB database behind the ports.
 *
 * Many tabs, windows and instances may open one database: a call is one transaction, and IndexedDB
 * runs the writers of overlapping stores one after the other. What one writes the others hear of on
 * `onRemoteNotice` (kind, operation, key: never a value).
 */
export class IndexedDbStorage implements StorageBackend {
  /** The IndexedDB database's name. */
  readonly databaseName: string
  /** This instance's id on the channel: what `RemoteNotice.from` names in other instances. */
  readonly instanceId: string

  readonly #core: StoreCore
  readonly #channel: BroadcastChannel | null
  readonly #own = new Set<Listener<StorageNotice>>()
  readonly #remote = new Set<Listener<RemoteNotice>>()
  readonly #detachedListeners = new Set<Listener<StoreDetached>>()
  #closed = false
  #scrub: ReturnType<typeof setTimeout> | undefined

  private constructor(
    core: StoreCore,
    databaseName: string,
    instanceId: string,
    channel: BroadcastChannel | null,
  ) {
    this.#core = core
    this.databaseName = databaseName
    this.instanceId = instanceId
    this.#channel = channel
    core.onNotices = (notices) => this.#committed(notices)
    core.onDetached = (d) => this.#gone(d)
    if (channel) channel.onmessage = (e: MessageEvent) => this.#heard(e.data)
  }

  /**
   * Opens (creating) the database `databaseName`. A database of a newer schema than this code is
   * `schema_too_new`; a database whose data this code cannot tell the schema of, `store_unusable`.
   */
  static async open(databaseName: string, options: OpenOptions = {}): Promise<IndexedDbStorage> {
    const core = await StoreCore.open(databaseName, {
      clock: options.clock,
      onBlocked: options.onBlocked,
      idbVersion: options.idbVersion,
    })
    const store = new IndexedDbStorage(
      core,
      databaseName,
      options.instanceId ?? newInstanceId(),
      options.broadcast === false ? null : openChannel(databaseName),
    )
    const after = options.scrubAfter ?? 3000
    if (after !== false) store.#scrubLater(after)
    return store
  }

  #scrubLater(after: number): void {
    this.#scrub = setTimeout(() => {
      // A store that was closed, taken away or full meanwhile: the next opening goes on.
      this.scrubTombstones().catch(() => {})
    }, after)
  }

  /**
   * Blanks what tombstones still hold - rows deleted before a delete blanked them, or by an older
   * build open beside this one - and removes the sessions left beside a deleted chat, with
   * `tombstones.scrub`, a batch a transaction and a turn of the event loop between them. Answers
   * how many rows it blanked or removed. `open` runs it once, after
   * `scrubAfter`; stopped anywhere, the next run does what is left. It writes rows, so a full store
   * refuses it (`quota_exceeded`): it is not made again removing only, as a delete is.
   */
  async scrubTombstones(): Promise<number> {
    let blanked = 0
    let cursor: string | undefined
    while (!this.#closed) {
      const args = cursor === undefined ? { limit: SCRUB_BATCH } : { limit: SCRUB_BATCH, cursor }
      const r = (await this.#core.call('tombstones.scrub', args)) as {
        scrubbed: number
        next?: string
      }
      blanked += r.scrubbed
      cursor = r.next
      if (cursor === undefined) break
      await new Promise((go) => setTimeout(go, 0))
    }
    return blanked
  }

  /**
   * Deletes the database `databaseName` and everything in it, with the marks of deletes on a full
   * store that localStorage holds for it. Every connection to it, in any tab, closes (the
   * instances of this page are refused from then on); the answer comes when the browser has deleted
   * it. `blocked` is told if something keeps it waiting.
   */
  static async deleteDatabase(databaseName: string, blocked?: () => void): Promise<void> {
    dropAllHeld(databaseName)
    await deleteDatabase(databaseName, blocked)
    dropAllHeld(databaseName)
  }

  /**
   * Whether a database named `databaseName` exists, by the browser's list of databases
   * (`indexedDB.databases()`). A browser that cannot list them answers `unknown`, never `no`: a
   * caller that has to decide on "it is not there" (a fresh install) opens it and looks at what is
   * in it instead.
   */
  static async exists(databaseName: string): Promise<Existence> {
    try {
      return (await versionOf(databaseName)) !== null ? 'yes' : 'no'
    } catch {
      // No list (DatabaseListUnavailable), or no IndexedDB at all: nothing was seen.
      return 'unknown'
    }
  }

  #gone(d: StoreDetached): void {
    if (this.#closed) return
    for (const l of [...this.#detachedListeners]) {
      try {
        l(d)
      } catch {
        // a listener's failure is the listener's
      }
    }
  }

  #committed(notices: StorageNotice[]): void {
    if (this.#closed) return
    for (const n of notices) {
      for (const l of [...this.#own]) {
        try {
          l(n)
        } catch {
          // a listener's failure is the listener's
        }
      }
    }
    try {
      this.#channel?.postMessage({ v: 1, from: this.instanceId, notices })
    } catch {
      // A closed channel: nobody to tell.
    }
  }

  #heard(data: unknown): void {
    if (this.#closed) return
    if (typeof data !== 'object' || data === null) return
    const m = data as { v?: unknown; from?: unknown; notices?: unknown }
    if (m.v !== 1 || typeof m.from !== 'string' || !Array.isArray(m.notices)) return
    if (m.from === this.instanceId) return
    for (const raw of m.notices) {
      const notice = noticeOf(raw)
      if (notice === null) continue
      for (const l of [...this.#remote]) {
        try {
          l({ from: m.from, notice })
        } catch {
          // a listener's failure is the listener's
        }
      }
    }
  }

  /**
   * Told once when the database is taken from under this instance: another tab or window is
   * upgrading it (a newer release), or deleting it ("Delete everything"), the browser closed the
   * connection, or a write found a newer schema in it. The instance's connection is closed and every
   * call after fails with `StoreDetached.code`. A host shows its reload screen on this at once,
   * instead of failing on the next save. A listener added after the event does not get it: read
   * `detached`. Returns the function that removes the listener.
   */
  onDetached(listener: Listener<StoreDetached>): () => void {
    this.#detachedListeners.add(listener)
    return () => this.#detachedListeners.delete(listener)
  }

  /**
   * Why this instance cannot be used any more, or null while it can. Set the moment `onDetached`
   * fires.
   */
  get detached(): StoreDetached | null {
    return this.#core.detached
  }

  /** The changes this instance committed, one per notice of a call that wrote. */
  onNotice(listener: Listener<StorageNotice>): () => void {
    this.#own.add(listener)
    return () => this.#own.delete(listener)
  }

  /**
   * The changes other instances committed (other tabs and windows of the origin, and other
   * instances in this page), as they were told on the channel.
   */
  onRemoteNotice(listener: Listener<RemoteNotice>): () => void {
    this.#remote.add(listener)
    return () => this.#remote.delete(listener)
  }

  call(op: string, args: Record<string, unknown> = {}): Promise<unknown> {
    if (this.#closed) return Promise.reject(new Error('the storage is closed'))
    return this.#core.call(op, args)
  }

  async close(): Promise<void> {
    if (this.#closed) return
    this.#closed = true
    clearTimeout(this.#scrub)
    if (this.#channel) {
      this.#channel.onmessage = null
      this.#channel.close()
    }
    this.#own.clear()
    this.#remote.clear()
    this.#detachedListeners.clear()
    await this.#core.close()
  }
}
