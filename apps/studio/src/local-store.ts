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

export const LOCAL_DB = 'agent-studio-local'
const DB_VERSION = 1
/** Runs kept per pipeline; the oldest go first. */
export const RUNS_KEPT = 50

export interface LocalPipeline {
  name: string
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
 * lives as long as the page does.
 */
export type LocalRunStatus = 'running' | 'done' | 'failed' | 'cancelled' | 'interrupted'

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
  /** The canvas when the run ended. */
  state?: PipelineUiState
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
}

export class LocalStudioStore {
  private readonly factory: IDBFactory | undefined
  private readonly dbName: string
  private readonly now: () => number
  private db: Promise<IDBDatabase> | undefined

  constructor(o: LocalStoreOptions = {}) {
    this.factory = o.indexedDB ?? (globalThis as { indexedDB?: IDBFactory }).indexedDB
    this.dbName = o.dbName ?? LOCAL_DB
    this.now = o.now ?? Date.now
  }

  private open(): Promise<IDBDatabase> {
    if (!this.db) {
      const factory = this.factory
      if (!factory) return Promise.reject(new LocalStoreError('This browser keeps no IndexedDB.'))
      this.db = new Promise((resolve, reject) => {
        const r = factory.open(this.dbName, DB_VERSION)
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
        }
        r.onsuccess = () => resolve(r.result)
        r.onerror = () => reject(r.error)
      })
      this.db.catch(() => (this.db = undefined))
    }
    return this.db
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
  async save(input: PipelineDocument): Promise<{ name: string; version: number }> {
    const checked = validatePipelineDocument(input)
    if (!checked.ok) throw new LocalStoreError('The definition is not valid.', checked.errors)
    const document = checked.document
    const db = await this.open()
    const tx = db.transaction(['pipelines', 'versions'], 'readwrite')
    const pipelines = tx.objectStore('pipelines')
    const at = this.now()
    const before = await done(pipelines.get(document.name) as IDBRequest<LocalPipeline | undefined>)
    const version = (before?.latestVersion ?? 0) + 1
    tx.objectStore('versions').put({
      name: document.name,
      version,
      createdAt: at,
      document,
    } satisfies LocalVersion)
    pipelines.put({
      name: document.name,
      ...(document.title ? { title: document.title } : {}),
      ...(document.description ? { description: document.description } : {}),
      latestVersion: version,
      createdAt: before?.createdAt ?? at,
      updatedAt: at,
    } satisfies LocalPipeline)
    await committed(tx)
    return { name: document.name, version }
  }

  /** A pipeline, every version of it and its runs. */
  async remove(name: string): Promise<void> {
    const db = await this.open()
    const tx = db.transaction(['pipelines', 'versions', 'runs'], 'readwrite')
    tx.objectStore('pipelines').delete(name)
    tx.objectStore('versions').delete(IDBKeyRange.bound([name, 0], [name, Number.MAX_SAFE_INTEGER]))
    const runs = tx.objectStore('runs')
    const keys = await done(runs.index('pipeline').getAllKeys(name))
    for (const k of keys) runs.delete(k)
    await committed(tx)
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
    const tx = db.transaction('runs', 'readwrite')
    const store = tx.objectStore('runs')
    store.put(record)
    const all = (await done(store.index('pipeline').getAll(run.pipeline))) as LocalRun[]
    const old = all.sort((a, b) => b.createdAt - a.createdAt).slice(RUNS_KEPT)
    for (const r of old) store.delete(r.runId)
    await committed(tx)
  }

  /**
   * Runs left `running` by a page that went away: they are not running (a run in this browser
   * ends with its page). Called when the Studio opens; answers how many it marked.
   */
  async interruptStale(isLive: (runId: string) => boolean = () => false): Promise<number> {
    const db = await this.open()
    const tx = db.transaction('runs', 'readwrite')
    const store = tx.objectStore('runs')
    const all = (await done(store.getAll())) as LocalRun[]
    const at = this.now()
    let n = 0
    for (const r of all) {
      if (r.status !== 'running' || isLive(r.runId)) continue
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
