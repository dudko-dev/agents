// Saved pipelines and their versions on the storage ports: the layout of the shared storage
// (packages/agent-protocol/storage, "Pipelines"), written as its reference writer writes it - one
// writer at a time, the header last on a save and first on a delete. The store holds none of these
// rules: this file does, and tests/port-store.test.ts holds its rows to the reference's.
import {
  asObject,
  compareCodePoints,
  readAllPages,
  webLocksAvailable,
  withWebLock,
  type PortBackend,
} from '@dudko.dev/agent-store-indexeddb'
import {
  validatePipelineDocument,
  type PipelineDocument,
} from '@dudko.dev/agent-web-ui/pipeline-format'
import {
  LocalStoreError,
  type LocalPipeline,
  type LocalVersion,
  type LocalVersionSummary,
  type SavedVersion,
} from './local-store.ts'
import { isPipelineId } from './routes.ts'

export const PIPELINES_NS = 'pipelines'
export const VERSIONS_NS = 'pipelines.versions'
export const DOCUMENTS_NS = 'pipelines.documents'

export const versionKey = (id: string, version: number): string =>
  `${id}/${String(version).padStart(10, '0')}`

/** How long a write waits for another tab's. */
export const LOCK_TIMEOUT_MS = 10_000

/** One writer at a time among the tabs. */
export type WriterLock = <T>(job: () => Promise<T>) => Promise<T>

/** The Web Lock of a database's pipelines, or undefined where there are no Web Locks. */
export const webWriterLock = (
  name: string,
  timeoutMs: number = LOCK_TIMEOUT_MS,
): WriterLock | undefined => {
  if (!webLocksAvailable()) return undefined
  return async <T>(job: () => Promise<T>): Promise<T> => {
    const signal = AbortSignal.timeout(timeoutMs)
    let entered = false
    try {
      return (await withWebLock(
        name,
        () => {
          entered = true
          return job()
        },
        { signal },
      )) as T
    } catch (e) {
      if (!entered && signal.aborted) {
        throw new LocalStoreError('Another Studio tab is still saving. Try again in a moment.')
      }
      throw e
    }
  }
}

export const READ_ONLY =
  'This browser has no Web Locks, so two tabs could write over each other: the Studio only reads what is saved here.'

interface Header {
  name: string
  title?: string
  description?: string
  latest: number
  createdAt: number
  savedAt: number
}

interface Summary {
  version: number
  savedAt: number
  title?: string
  nodes: number
}

const summaryOf = (document: PipelineDocument, version: number, savedAt: number): Summary => ({
  version,
  savedAt,
  ...(document.title ? { title: document.title } : {}),
  nodes: document.nodes.length,
})

const localOf = (id: string, h: Header): LocalPipeline => ({
  name: h.name,
  id,
  ...(h.title === undefined ? {} : { title: h.title }),
  ...(h.description === undefined ? {} : { description: h.description }),
  latestVersion: h.latest,
  createdAt: h.createdAt,
  updatedAt: h.savedAt,
})

export class PortPipelines {
  private readonly backend: PortBackend
  private readonly lock: WriterLock | undefined
  private readonly now: () => number
  private readonly newId: () => string

  constructor(
    backend: PortBackend,
    lock: WriterLock | undefined,
    now: () => number,
    newId: () => string,
  ) {
    this.backend = backend
    this.lock = lock
    this.now = now
    this.newId = newId
  }

  /** False where pipelines are only read: no Web Locks. */
  get writable(): boolean {
    return this.lock !== undefined
  }

  private locked<T>(job: () => Promise<T>): Promise<T> {
    return this.lock ? this.lock(job) : Promise.reject(new LocalStoreError(READ_ONLY))
  }

  private async value<T>(ns: string, key: string): Promise<T | undefined> {
    const row = asObject(await this.backend.call('kv.get', { ns, key }))
    return row ? (row.json as T) : undefined
  }

  private put(ns: string, key: string, json: unknown): Promise<unknown> {
    return this.backend.call('kv.put', { ns, key, json })
  }

  /** The pipelines, the last changed first. */
  async list(): Promise<LocalPipeline[]> {
    return (await readAllPages(this.backend, 'kv.list', { ns: PIPELINES_NS }))
      .map((r) => localOf(String(r.key), r.json as Header))
      .sort((a, b) => b.updatedAt - a.updatedAt || compareCodePoints(a.name, b.name))
  }

  async byName(name: string): Promise<LocalPipeline | undefined> {
    return (await this.list()).find((p) => p.name === name)
  }

  async byId(id: string): Promise<LocalPipeline | undefined> {
    if (!isPipelineId(id)) return undefined
    const head = await this.value<Header>(PIPELINES_NS, id)
    return head && localOf(id, head)
  }

  /** A pipeline's versions, the newest first. */
  async versions(name: string): Promise<LocalVersionSummary[]> {
    const p = await this.byName(name)
    return p ? this.versionsOf(p) : []
  }

  /** The same, of a pipeline already read. */
  async versionsOf(p: LocalPipeline): Promise<LocalVersionSummary[]> {
    return (await readAllPages(this.backend, 'kv.list', { ns: VERSIONS_NS, prefix: `${p.id}/` }))
      .map((r) => r.json as Summary)
      .filter((v) => v.version <= p.latestVersion)
      .reverse()
      .map((v) => ({
        version: v.version,
        createdAt: v.savedAt,
        nodes: v.nodes,
        ...(v.title ? { title: v.title } : {}),
      }))
  }

  async version(name: string, version: number): Promise<LocalVersion | undefined> {
    const p = await this.byName(name)
    return p && this.versionOf(p, version)
  }

  async versionOf(p: LocalPipeline, version: number): Promise<LocalVersion | undefined> {
    if (!(version >= 1 && version <= p.latestVersion)) return undefined
    const key = versionKey(p.id, version)
    const [summary, document] = await Promise.all([
      this.value<Summary>(VERSIONS_NS, key),
      this.value<PipelineDocument>(DOCUMENTS_NS, key),
    ])
    return summary && document
      ? { name: p.name, version, createdAt: summary.savedAt, document }
      : undefined
  }

  /**
   * Save a document as the next version of its pipeline (v1 for a new name), or - `asNew` - as a
   * new pipeline under the first free name. Refused, nothing written, when the format's validator
   * refuses it.
   */
  async save(input: PipelineDocument, asNew: boolean): Promise<SavedVersion> {
    const checked = validatePipelineDocument(input)
    if (!checked.ok) throw new LocalStoreError('The definition is not valid.', checked.errors)
    return this.locked(async () => {
      let document = checked.document
      const all = await this.list()
      if (asNew) {
        const taken = new Set(all.map((p) => p.name))
        let name = document.name
        for (let i = 2; taken.has(name); i++) name = `${document.name}-${i}`
        if (name !== document.name) {
          const renamed = validatePipelineDocument({ ...document, name })
          if (!renamed.ok) throw new LocalStoreError('The definition is not valid.', renamed.errors)
          document = renamed.document
        }
      }
      const before = all.find((p) => p.name === document.name)
      const id = before?.id ?? this.newId()
      const version = (before?.latestVersion ?? 0) + 1
      const at = this.now()
      const key = versionKey(id, version)
      // The summary, the document, then the header: the header is the commit.
      await this.put(VERSIONS_NS, key, summaryOf(document, version, at))
      await this.put(DOCUMENTS_NS, key, document)
      await this.put(PIPELINES_NS, id, {
        name: document.name,
        ...(document.title ? { title: document.title } : {}),
        ...(document.description ? { description: document.description } : {}),
        latest: version,
        createdAt: before?.createdAt ?? at,
        savedAt: at,
      } satisfies Header)
      return { name: document.name, version, id }
    })
  }

  /**
   * A saved pipeline as it was, its id and dates kept: the move, into a store nothing else writes
   * yet. The documents are not checked again - a format that has grown stricter since they were
   * saved must not lose one.
   */
  async restore(p: LocalPipeline, versions: LocalVersion[]): Promise<void> {
    for (const v of versions) {
      const document: PipelineDocument = JSON.parse(JSON.stringify(v.document))
      const key = versionKey(p.id, v.version)
      await this.put(VERSIONS_NS, key, summaryOf(document, v.version, v.createdAt))
      await this.put(DOCUMENTS_NS, key, document)
    }
    await this.put(PIPELINES_NS, p.id, {
      name: p.name,
      ...(p.title === undefined ? {} : { title: p.title }),
      ...(p.description === undefined ? {} : { description: p.description }),
      latest: p.latestVersion,
      createdAt: p.createdAt,
      savedAt: p.updatedAt,
    } satisfies Header)
  }

  // The documents first: a summary is there for as long as its document may be.
  private async removeVersions(id: string): Promise<void> {
    const rows = await readAllPages(this.backend, 'kv.list', {
      ns: VERSIONS_NS,
      prefix: `${id}/`,
    })
    for (const { key } of rows) {
      await this.backend.call('kv.delete', { ns: DOCUMENTS_NS, key })
      await this.backend.call('kv.delete', { ns: VERSIONS_NS, key })
    }
  }

  /** The header first (the commit), then the versions. Answers the id of what went. */
  async remove(name: string): Promise<string | undefined> {
    return this.locked(async () => {
      const p = await this.byName(name)
      if (!p) return undefined
      await this.backend.call('kv.delete', { ns: PIPELINES_NS, key: p.id })
      await this.removeVersions(p.id)
      return p.id
    })
  }

  /** The versions a first save or a delete that stopped left of pipelines that are not there. */
  async sweep(): Promise<void> {
    await this.locked(async () => {
      const summaries = await readAllPages(this.backend, 'kv.list', { ns: VERSIONS_NS })
      const there = new Set((await this.list()).map((p) => p.id))
      const gone = new Set(
        summaries
          .map((r) => String(r.key).slice(0, String(r.key).lastIndexOf('/')))
          .filter((id) => !there.has(id)),
      )
      for (const id of gone) await this.removeVersions(id)
    })
  }
}
