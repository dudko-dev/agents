// The in-browser mode's store: pipelines, their versions and the runs, on THIS device - IndexedDB,
// a database of its own (`agent-studio-local`; the vault keeps `agent-studio`). Nothing here goes
// over the network. A version is a document of the ui package's definition format, checked by its
// validator before it is written (a secret VALUE is refused, as an executor refuses it), and never
// changed after: a new save is a new version, and a run names the version it ran. A run keeps its
// final canvas state (the ui package's `PipelineUiState`, as JSON) so the history shows it again.
// Raw IndexedDB with the factory injectable: tests/local-store.test.ts runs it on fake-indexeddb.
import {
  validatePipelineDocument,
  type PipelineDocument,
  type PipelineFormatIssue,
} from '@dudko.dev/agent-web-ui/pipeline-format'
import type { PipelineUiState } from '@dudko.dev/agent-web-ui/pipeline'
import { isPipelineId } from './routes.ts'

export const LOCAL_DB = 'agent-studio-local'
// 2: the workspace's files after each node visit (snapshots, their contents by hash in blobs).
// 3: every pipeline has an `id` of its own (a UUID, its address `/studio/pipeline/<id>`): given to
// the pipelines an older Studio saved when the database is opened (`migratePipelineIds`), and to
// a new pipeline at its first save; looked up by the `id` index.
// 4: runs by age (`[pipeline, createdAt]`): the oldest are pruned by their keys, no run read.
export const DB_VERSION = 4
/** Runs kept per pipeline; the oldest go first. */
export const RUNS_KEPT = 50

export interface LocalPipeline {
  name: string
  /**
   * The pipeline's own id: a UUID given at its first save (or by the migration to version 3),
   * kept for every version after. Its address is `/studio/pipeline/<id>/v/<n>` (`routes.ts`).
   */
  id: string
  title?: string
  description?: string
  latestVersion: number
  createdAt: number
  updatedAt: number
}

export interface LocalVersion {
  name: string
  version: number
  createdAt: number
  document: PipelineDocument
}

export interface LocalVersionSummary {
  version: number
  createdAt: number
  title?: string
  nodes: number
}

/**
 * `interrupted`: the page went away while it ran (a reload, a closed tab) - a run in this browser
 * lives as long as the page does. `limit`: it ended at a limit of the pipeline - a node's visits
 * or the node runs - with what it had.
 */
export type LocalRunStatus = 'running' | 'done' | 'failed' | 'cancelled' | 'interrupted' | 'limit'

export interface LocalRun {
  runId: string
  pipeline: string
  version: number
  input: string
  status: LocalRunStatus
  createdAt: number
  updatedAt: number
  endedAt?: number
  /** Which model ran it (a label, never a key). */
  model?: string
  text?: string
  error?: string
  failedNode?: string
  /** The canvas: written after every node visit, and when the run ended. */
  state?: PipelineUiState
  /** Started at a node of an earlier run (Run again from …). */
  startedAt?: { nodeId: string; fromRun: string }
}

/** A file of a snapshot: where it was, and its content's hash (the content is in `blobs`). */
export interface SnapshotFile {
  path: string
  size: number
  mimeType: string
  updatedAt: number
  hash: string
}

/**
 * The workspace's files at one point of a run: `seq` 0 when it started, then after each node
 * visit (`nodeId`, `visit`), in the order the visits finished.
 */
export interface LocalSnapshot {
  runId: string
  seq: number
  nodeId?: string
  visit?: number
  at: number
  files: SnapshotFile[]
}

export interface SnapshotInput {
  runId: string
  seq: number
  nodeId?: string
  visit?: number
  /**
   * A file with its content, or - unchanged since a snapshot of this run, which keeps the content
   * in `blobs` - that snapshot's entry for it.
   */
  files: (
    | SnapshotFile
    | {
        path: string
        content: string
        encoding: 'utf8' | 'base64'
        mimeType: string
        size: number
        updatedAt: number
      }
  )[]
}

export interface StoredBlob {
  hash: string
  content: string
  encoding: 'utf8' | 'base64'
  mimeType: string
}

/** SHA-256 of a file's content and encoding, hex - the key of its blob. */
export const contentHash = async (content: string, encoding: string): Promise<string> => {
  const bytes = new TextEncoder().encode(`${encoding}:${content}`)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** What a save wrote: the pipeline (its name and id) and the version's number. */
export interface SavedVersion {
  name: string
  version: number
  id: string
}

export class LocalStoreError extends Error {
  readonly issues: PipelineFormatIssue[]
  constructor(message: string, issues: PipelineFormatIssue[] = []) {
    super(message)
    this.name = 'LocalStoreError'
    this.issues = issues
  }
}

const done = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })

const committed = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'))
  })

export interface LocalStoreOptions {
  /** The IndexedDB factory (default: the browser's). */
  indexedDB?: IDBFactory
  dbName?: string
  now?: () => number
  /** A new pipeline's id (default: `crypto.randomUUID()`). */
  newId?: () => string
  /** Open at this version, above the store's own: the move raises the database (move.ts). */
  version?: number
  /** An upgrade waits for a connection of another tab that does not close. */
  onBlocked?: () => void
}

/**
 * Version 3's migration, inside the upgrade's own transaction: every pipeline without an `id` gets
 * one, a pipeline that has one keeps it (so running it twice changes nothing), and the `id` index
 * is made once. Answers how many pipelines it gave an id.
 */
export const migratePipelineIds = (tx: IDBTransaction, newId: () => string): Promise<number> =>
  new Promise((resolve, reject) => {
    const store = tx.objectStore('pipelines')
    if (!store.indexNames.contains('id')) store.createIndex('id', 'id', { unique: true })
    let given = 0
    const cursor = store.openCursor()
    cursor.onerror = () => reject(cursor.error)
    cursor.onsuccess = () => {
      const at = cursor.result
      if (!at) return resolve(given)
      const record = at.value as Partial<LocalPipeline>
      if (typeof record.id !== 'string' || record.id === '') {
        at.update({ ...record, id: newId() })
        given++
      }
      at.continue()
    }
  })

export class LocalStudioStore {
  private readonly factory: IDBFactory | undefined
  private readonly dbName: string
  private readonly now: () => number
  private readonly newId: () => string
  private readonly openVersion: number | undefined
  private readonly onBlocked: (() => void) | undefined
  private db: Promise<IDBDatabase> | undefined

  constructor(o: LocalStoreOptions = {}) {
    this.factory = o.indexedDB ?? (globalThis as { indexedDB?: IDBFactory }).indexedDB
    this.dbName = o.dbName ?? LOCAL_DB
    this.now = o.now ?? Date.now
    this.newId = o.newId ?? (() => globalThis.crypto.randomUUID())
    this.openVersion = o.version
    this.onBlocked = o.onBlocked
  }

  private open(): Promise<IDBDatabase> {
    if (!this.db) {
      const factory = this.factory
      if (!factory) return Promise.reject(new LocalStoreError('This browser keeps no IndexedDB.'))
      this.db = this.openAt(factory, this.openVersion ?? DB_VERSION).catch((e: unknown) => {
        // The move raised the database (to shut out older builds) and did not finish: the data is
        // as this code knows it, so it is opened at the version it has.
        if (this.openVersion === undefined && (e as DOMException | null)?.name === 'VersionError') {
          return this.openAt(factory, undefined)
        }
        throw e
      })
      this.db.catch(() => (this.db = undefined))
    }
    return this.db
  }

  private openAt(factory: IDBFactory, version: number | undefined): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const r =
        version === undefined ? factory.open(this.dbName) : factory.open(this.dbName, version)
      r.onblocked = () => this.onBlocked?.()
      r.onupgradeneeded = () => {
        const db = r.result
        if (!db.objectStoreNames.contains('pipelines'))
          db.createObjectStore('pipelines', { keyPath: 'name' })
        if (!db.objectStoreNames.contains('versions'))
          db.createObjectStore('versions', { keyPath: ['name', 'version'] })
        if (!db.objectStoreNames.contains('runs')) {
          const runs = db.createObjectStore('runs', { keyPath: 'runId' })
          runs.createIndex('pipeline', 'pipeline')
        }
        if (!db.objectStoreNames.contains('snapshots')) {
          const snapshots = db.createObjectStore('snapshots', { keyPath: ['runId', 'seq'] })
          snapshots.createIndex('run', 'runId')
        }
        if (!db.objectStoreNames.contains('blobs'))
          db.createObjectStore('blobs', { keyPath: 'hash' })
        // The upgrade's transaction: a failure aborts it, and the database stays as it was.
        if (r.transaction) {
          const runs = r.transaction.objectStore('runs')
          if (!runs.indexNames.contains('age')) runs.createIndex('age', ['pipeline', 'createdAt'])
          void migratePipelineIds(r.transaction, this.newId).catch(() => {})
        }
      }
      r.onsuccess = () => {
        // A newer Studio in another tab upgrades the database: this tab lets go of it (its
        // next use opens it again, upgraded) rather than holding the other one up.
        r.result.onversionchange = () => {
          r.result.close()
          this.db = undefined
        }
        resolve(r.result)
      }
      r.onerror = () => reject(r.error)
    })
  }

  close(): void {
    void this.db?.then((d) => d.close()).catch(() => {})
    this.db = undefined
  }

  /** The pipelines, the last changed first. */
  async pipelines(): Promise<LocalPipeline[]> {
    const db = await this.open()
    const all = await done(
      db.transaction('pipelines').objectStore('pipelines').getAll() as IDBRequest<LocalPipeline[]>,
    )
    return all.sort((a, b) => b.updatedAt - a.updatedAt)
  }

  async pipeline(name: string): Promise<LocalPipeline | undefined> {
    const db = await this.open()
    return done(
      db.transaction('pipelines').objectStore('pipelines').get(name) as IDBRequest<
        LocalPipeline | undefined
      >,
    )
  }

  /** The pipeline whose id is `id` (a UUID - anything else finds nothing, nothing read). */
  async pipelineById(id: string): Promise<LocalPipeline | undefined> {
    if (!isPipelineId(id)) return undefined
    const db = await this.open()
    return done(
      db.transaction('pipelines').objectStore('pipelines').index('id').get(id) as IDBRequest<
        LocalPipeline | undefined
      >,
    )
  }

  /** A pipeline's versions, the newest first. */
  async versions(name: string): Promise<LocalVersionSummary[]> {
    const db = await this.open()
    const range = IDBKeyRange.bound([name, 0], [name, Number.MAX_SAFE_INTEGER])
    const all = await done(
      db.transaction('versions').objectStore('versions').getAll(range) as IDBRequest<
        LocalVersion[]
      >,
    )
    return all
      .map((v) => ({
        version: v.version,
        createdAt: v.createdAt,
        nodes: v.document.nodes.length,
        ...(v.document.title ? { title: v.document.title } : {}),
      }))
      .sort((a, b) => b.version - a.version)
  }

  async version(name: string, version: number): Promise<LocalVersion | undefined> {
    const db = await this.open()
    return done(
      db.transaction('versions').objectStore('versions').get([name, version]) as IDBRequest<
        LocalVersion | undefined
      >,
    )
  }

  /**
   * Save a document as the next version of its pipeline (v1 for a new name). Refused - nothing
   * written - when the format's validator refuses it (a secret value among them).
   */
  async save(input: PipelineDocument): Promise<SavedVersion> {
    return this.write(input, false)
  }

  /**
   * Save a document as a NEW pipeline - never a version of one already here: its name, or the
   * first free one after it (`name-2`, `name-3`, …), in the same transaction. A graph handed from
   * the app is saved so (two handoffs of `graph-v1` are two pipelines).
   */
  async saveAsNew(input: PipelineDocument): Promise<SavedVersion> {
    return this.write(input, true)
  }

  private async write(input: PipelineDocument, asNew: boolean): Promise<SavedVersion> {
    const checked = validatePipelineDocument(input)
    if (!checked.ok) throw new LocalStoreError('The definition is not valid.', checked.errors)
    let document = checked.document
    const db = await this.open()
    const tx = db.transaction(['pipelines', 'versions'], 'readwrite')
    const pipelines = tx.objectStore('pipelines')
    const at = this.now()
    if (asNew) {
      const taken = new Set((await done(pipelines.getAllKeys())) as string[])
      let name = document.name
      for (let i = 2; taken.has(name); i++) name = `${document.name}-${i}`
      if (name !== document.name) {
        const renamed = validatePipelineDocument({ ...document, name })
        if (!renamed.ok) throw new LocalStoreError('The definition is not valid.', renamed.errors)
        document = renamed.document
      }
    }
    const before = await done(pipelines.get(document.name) as IDBRequest<LocalPipeline | undefined>)
    const id = before?.id || this.newId()
    const version = (before?.latestVersion ?? 0) + 1
    tx.objectStore('versions').put({
      name: document.name,
      version,
      createdAt: at,
      document,
    } satisfies LocalVersion)
    pipelines.put({
      name: document.name,
      id,
      ...(document.title ? { title: document.title } : {}),
      ...(document.description ? { description: document.description } : {}),
      latestVersion: version,
      createdAt: before?.createdAt ?? at,
      updatedAt: at,
    } satisfies LocalPipeline)
    await committed(tx)
    return { name: document.name, version, id }
  }

  /** A pipeline, every version of it and its runs. */
  async remove(name: string): Promise<void> {
    const db = await this.open()
    const tx = db.transaction(['pipelines', 'versions', 'runs', 'snapshots'], 'readwrite')
    tx.objectStore('pipelines').delete(name)
    tx.objectStore('versions').delete(IDBKeyRange.bound([name, 0], [name, Number.MAX_SAFE_INTEGER]))
    const runs = tx.objectStore('runs')
    const keys = await done(runs.index('pipeline').getAllKeys(name))
    for (const k of keys) {
      runs.delete(k)
      tx.objectStore('snapshots').delete(IDBKeyRange.bound([k, 0], [k, Number.MAX_SAFE_INTEGER]))
    }
    await committed(tx)
    await this.collectBlobs()
  }

  /** Write a snapshot of the workspace; contents go to `blobs` once per distinct content. */
  async putSnapshot(input: SnapshotInput): Promise<LocalSnapshot> {
    const hashed = await Promise.all(
      input.files.map(async (f) => ({
        f,
        hash: 'hash' in f ? f.hash : await contentHash(f.content, f.encoding),
      })),
    )
    const snapshot: LocalSnapshot = {
      runId: input.runId,
      seq: input.seq,
      ...(input.nodeId !== undefined ? { nodeId: input.nodeId } : {}),
      ...(input.visit !== undefined ? { visit: input.visit } : {}),
      at: this.now(),
      files: hashed.map(({ f, hash }) => ({
        path: f.path,
        size: f.size,
        mimeType: f.mimeType,
        updatedAt: f.updatedAt,
        hash,
      })),
    }
    const db = await this.open()
    const tx = db.transaction(['snapshots', 'blobs'], 'readwrite')
    const blobs = tx.objectStore('blobs')
    await Promise.all(
      hashed.map(async ({ f, hash }) => {
        // A content that is there already is not written again (asked by its key alone).
        if ('hash' in f || (await done(blobs.getKey(hash))) !== undefined) return
        blobs.put({
          hash,
          content: f.content,
          encoding: f.encoding,
          mimeType: f.mimeType,
        } satisfies StoredBlob)
      }),
    )
    tx.objectStore('snapshots').put(snapshot)
    await committed(tx)
    return snapshot
  }

  /** A run's snapshots, in order. */
  async snapshots(runId: string): Promise<LocalSnapshot[]> {
    const db = await this.open()
    const all = (await done(
      db.transaction('snapshots').objectStore('snapshots').index('run').getAll(runId),
    )) as LocalSnapshot[]
    return all.sort((a, b) => a.seq - b.seq)
  }

  async blob(hash: string): Promise<StoredBlob | undefined> {
    const db = await this.open()
    return done(
      db.transaction('blobs').objectStore('blobs').get(hash) as IDBRequest<StoredBlob | undefined>,
    )
  }

  /** Delete the contents no snapshot names any more. */
  async collectBlobs(): Promise<number> {
    const db = await this.open()
    const tx = db.transaction(['snapshots', 'blobs'], 'readwrite')
    const all = (await done(tx.objectStore('snapshots').getAll())) as LocalSnapshot[]
    const used = new Set(all.flatMap((s) => s.files.map((f) => f.hash)))
    const blobs = tx.objectStore('blobs')
    const keys = (await done(blobs.getAllKeys())) as string[]
    let n = 0
    for (const k of keys) {
      if (!used.has(k)) {
        blobs.delete(k)
        n++
      }
    }
    await committed(tx)
    return n
  }

  /** A pipeline's runs, the newest first. */
  async runs(name: string): Promise<LocalRun[]> {
    const db = await this.open()
    const all = await done(
      db.transaction('runs').objectStore('runs').index('pipeline').getAll(name) as IDBRequest<
        LocalRun[]
      >,
    )
    return all.sort((a, b) => b.createdAt - a.createdAt)
  }

  async run(runId: string): Promise<LocalRun | undefined> {
    const db = await this.open()
    return done(
      db.transaction('runs').objectStore('runs').get(runId) as IDBRequest<LocalRun | undefined>,
    )
  }

  /** Write a run (a new one, or its end); the pipeline keeps its newest {@link RUNS_KEPT}. */
  async putRun(run: LocalRun): Promise<void> {
    // Structured clone takes no functions or proxies: the state goes in as plain JSON.
    const record: LocalRun = JSON.parse(JSON.stringify({ ...run, updatedAt: this.now() }))
    const db = await this.open()
    const tx = db.transaction(['runs', 'snapshots'], 'readwrite')
    const store = tx.objectStore('runs')
    store.put(record)
    // Keys only, oldest first: this is written after every node visit, and a run holds its whole
    // canvas - none is read to find the ones past the cap.
    const ofPipeline = IDBKeyRange.bound([run.pipeline, 0], [run.pipeline, Number.MAX_SAFE_INTEGER])
    const keys = (await done(store.index('age').getAllKeys(ofPipeline))) as string[]
    const old = keys.slice(0, Math.max(0, keys.length - RUNS_KEPT))
    for (const id of old) {
      store.delete(id)
      tx.objectStore('snapshots').delete(IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]))
    }
    await committed(tx)
    if (old.length) await this.collectBlobs()
  }

  /**
   * Runs left `running` by a page that went away: they are not running (a run in this browser
   * ends with its page). Called when the Studio opens; answers how many it marked.
   */
  async interruptStale(
    isLive: (runId: string) => boolean | Promise<boolean> = () => false,
  ): Promise<number> {
    const db = await this.open()
    const all = (await done(db.transaction('runs').objectStore('runs').getAll())) as LocalRun[]
    // Asked after the runs are read (a run is live before it is written, and until its end is) and
    // before the write's transaction, which waits for nothing but the database.
    const dead: string[] = []
    for (const r of all) {
      if (r.status === 'running' && !(await isLive(r.runId))) dead.push(r.runId)
    }
    const tx = db.transaction('runs', 'readwrite')
    const store = tx.objectStore('runs')
    const at = this.now()
    let n = 0
    for (const id of dead) {
      const r = (await done(store.get(id))) as LocalRun | undefined
      // It may have ended, or gone, meanwhile.
      if (r?.status !== 'running') continue
      store.put({
        ...r,
        status: 'interrupted',
        updatedAt: at,
        endedAt: at,
        error:
          'The page closed or reloaded while the run went on: a run in this browser ends with its page.',
      } satisfies LocalRun)
      n++
    }
    await committed(tx)
    return n
  }
}
