// Saved pipelines and their immutable versions as rows of `kv` (storage/README.md, "Pipelines"):
// the writer's rules as code. No operation holds them for a writer, so this is what a host is held
// to: the order of the writes, what a reader takes for part of a pipeline, the lock. A host in
// another language leaves the rows of fixtures/pipelines/rows.json for the same actions.
// tests/pipelines.test.ts runs it over the reference backend, stops it before every write, and
// requires every mutant (`faults`) to be caught.
import { compareCodePoints, PAGE_MAX, StorageError, type IStorageBackend } from '../src/contract.ts'

export const PIPELINES_NS = 'pipelines'
export const PIPELINE_VERSIONS_NS = 'pipelines.versions'
export const PIPELINE_DOCUMENTS_NS = 'pipelines.documents'

export const PIPELINE_NAME = /^[a-z][a-z0-9_-]{0,63}$/
// No slash: the rows of a version are listed by the prefix `<id>/`.
export const PIPELINE_ID = /^[^/\u0000-\u001f\u007f]{1,200}$/

export const versionKey = (id: string, version: number): string =>
  `${id}/${String(version).padStart(10, '0')}`

export interface IPipelineHeader {
  name: string
  title?: string
  description?: string
  /** The last committed version: the versions of the pipeline are 1..latest. */
  latest: number
  createdAt: number
  savedAt: number
}

export type IPipeline = IPipelineHeader & { id: string }

export interface IPipelineVersion {
  version: number
  savedAt: number
  title?: string
  /** How many nodes the document has. */
  nodes: number
}

export interface IPipelineSave {
  /** The id of the pipeline if the name is new; the one it has is kept otherwise. */
  id: string
  name: string
  document: Record<string, unknown>
  title?: string
  description?: string
  nodes: number
  savedAt: number
  /** Only as a new pipeline: a name that is taken writes nothing. */
  create?: boolean
}

/** One job at a time among every writer of a database and owner (a browser: a Web Lock). */
export type PipelinesLock = <T>(job: () => Promise<T>) => Promise<T>

export type PipelinesFault =
  | 'headerFirst' // the header is written before the version it names
  | 'documentFirst' // a document is written before its summary: a sweep cannot find it
  | 'readAboveLatest' // rows of a save that did not finish are read as versions
  | 'versionsBeforeHeader' // a delete removes the versions while the pipeline is still listed
  | 'summaryFirstOnDelete' // a delete removes the summary before the document
  | 'createOverwrites' // `create` on a taken name saves a version of that pipeline
  | 'saveUnlocked'
  | 'deleteUnlocked'
  | 'sweepUnlocked'
  | 'unpaddedVersion' // version 10 sorts before version 2
  | 'prefixWithoutSlash' // the versions of `ab` are read as those of `a`

export const PIPELINES_FAULTS: PipelinesFault[] = [
  'headerFirst',
  'documentFirst',
  'readAboveLatest',
  'versionsBeforeHeader',
  'summaryFirstOnDelete',
  'createOverwrites',
  'saveUnlocked',
  'deleteUnlocked',
  'sweepUnlocked',
  'unpaddedVersion',
  'prefixWithoutSlash',
]

interface IKvItem {
  key: string
  json: unknown
}

const oneAtATime = (): PipelinesLock => {
  let last: Promise<unknown> = Promise.resolve()
  return <T>(job: () => Promise<T>): Promise<T> => {
    const out = last.then(job)
    last = out.catch(() => undefined)
    return out
  }
}

export interface IPipelinesOptions {
  owner?: string
  /** Default: one queue for this object, which is enough only for a single writer. */
  lock?: PipelinesLock
  faults?: readonly PipelinesFault[]
}

export const createPipelines = (backend: IStorageBackend, o: IPipelinesOptions = {}) => {
  const faults = new Set(o.faults ?? [])
  const lock = o.lock ?? oneAtATime()
  const locked = <T>(without: PipelinesFault, job: () => Promise<T>): Promise<T> =>
    faults.has(without) ? job() : lock(job)

  const call = async <T>(op: string, args: Record<string, unknown>): Promise<T> =>
    (await backend.call(op, o.owner === undefined ? args : { owner: o.owner, ...args })) as T

  const keyOfVersion = (id: string, version: number): string =>
    faults.has('unpaddedVersion') ? `${id}/${version}` : versionKey(id, version)

  // Every row of a namespace whose key starts with `prefix`, in key order.
  const rows = async (ns: string, prefix?: string): Promise<IKvItem[]> => {
    const out: IKvItem[] = []
    let cursor: string | undefined
    do {
      const page = await call<{ items: IKvItem[]; next?: string }>('kv.list', {
        ns,
        limit: PAGE_MAX,
        ...(prefix === undefined ? {} : { prefix }),
        ...(cursor === undefined ? {} : { cursor }),
      })
      out.push(...page.items)
      cursor = page.next
    } while (cursor !== undefined)
    return out
  }

  const put = (ns: string, key: string, json: unknown) => call('kv.put', { ns, key, json })
  const remove = (ns: string, key: string) => call('kv.delete', { ns, key })

  const header = async (id: string): Promise<IPipelineHeader | null> => {
    const row = await call<IKvItem | null>('kv.get', { ns: PIPELINES_NS, key: id })
    return row === null ? null : (row.json as IPipelineHeader)
  }

  // Newest save first.
  const list = async (): Promise<IPipeline[]> =>
    (await rows(PIPELINES_NS))
      .map((r) => ({ id: r.key, ...(r.json as IPipelineHeader) }))
      .sort((a, b) => b.savedAt - a.savedAt || compareCodePoints(a.name, b.name))

  const versionRows = (id: string): Promise<IKvItem[]> =>
    rows(PIPELINE_VERSIONS_NS, faults.has('prefixWithoutSlash') ? id : `${id}/`)

  // The documents first: a summary is there for as long as its document may be.
  const removeVersions = async (id: string): Promise<void> => {
    for (const { key } of await versionRows(id)) {
      const order = [PIPELINE_DOCUMENTS_NS, PIPELINE_VERSIONS_NS]
      if (faults.has('summaryFirstOnDelete')) order.reverse()
      for (const ns of order) await remove(ns, key)
    }
  }

  return {
    list,

    byName: async (name: string): Promise<IPipeline | null> =>
      (await list()).find((p) => p.name === name) ?? null,

    /** The versions of a pipeline, newest first. */
    versions: async (id: string): Promise<IPipelineVersion[]> => {
      const head = await header(id)
      if (head === null) return []
      return (await versionRows(id))
        .map((r) => r.json as IPipelineVersion)
        .filter((v) => faults.has('readAboveLatest') || v.version <= head.latest)
        .reverse()
    },

    document: async (id: string, version: number): Promise<Record<string, unknown> | null> => {
      const head = await header(id)
      if (head === null) return null
      if (!faults.has('readAboveLatest') && !(version >= 1 && version <= head.latest)) return null
      const row = await call<IKvItem | null>('kv.get', {
        ns: PIPELINE_DOCUMENTS_NS,
        key: keyOfVersion(id, version),
      })
      return row === null ? null : (row.json as Record<string, unknown>)
    },

    /** The next version of the pipeline of this name; null: `create`, and the name is taken. */
    save: (s: IPipelineSave): Promise<{ id: string; version: number } | null> =>
      locked('saveUnlocked', async () => {
        if (!PIPELINE_NAME.test(s.name) || !PIPELINE_ID.test(s.id)) {
          throw new StorageError('invalid_argument', 'not the name or the id of a pipeline')
        }
        const all = await list()
        const have = all.find((p) => p.name === s.name)
        if (have && s.create && !faults.has('createOverwrites')) return null
        if (!have && all.some((p) => p.id === s.id)) {
          throw new StorageError('invalid_argument', `another pipeline has the id ${s.id}`)
        }
        const id = have?.id ?? s.id
        const version = (have?.latest ?? 0) + 1
        const key = keyOfVersion(id, version)
        const titled = s.title === undefined ? {} : { title: s.title }
        const summary: IPipelineVersion = { version, savedAt: s.savedAt, ...titled, nodes: s.nodes }
        const head: IPipelineHeader = {
          name: s.name,
          ...titled,
          ...(s.description === undefined ? {} : { description: s.description }),
          latest: version,
          createdAt: have?.createdAt ?? s.savedAt,
          savedAt: s.savedAt,
        }
        // The summary, the document, then the header: the header is the commit.
        const writes = [
          () => put(PIPELINE_VERSIONS_NS, key, summary),
          () => put(PIPELINE_DOCUMENTS_NS, key, s.document),
          () => put(PIPELINES_NS, id, head),
        ]
        if (faults.has('documentFirst')) writes.splice(0, 2, writes[1]!, writes[0]!)
        if (faults.has('headerFirst')) writes.unshift(writes.pop()!)
        for (const write of writes) await write()
        return { id, version }
      }),

    /** The header first (the commit), then the versions. */
    delete: (id: string): Promise<boolean> =>
      locked('deleteUnlocked', async () => {
        if ((await header(id)) === null) return false
        if (faults.has('versionsBeforeHeader')) await removeVersions(id)
        await remove(PIPELINES_NS, id)
        if (!faults.has('versionsBeforeHeader')) await removeVersions(id)
        return true
      }),

    /** The rows a save or a delete that stopped left of pipelines that are not there. */
    sweep: (): Promise<number> =>
      locked('sweepUnlocked', async () => {
        const summaries = await rows(PIPELINE_VERSIONS_NS)
        const there = new Set((await rows(PIPELINES_NS)).map((r) => r.key))
        const gone = new Set(
          summaries
            .map((r) => r.key.slice(0, r.key.lastIndexOf('/')))
            .filter((id) => !there.has(id)),
        )
        for (const id of gone) await removeVersions(id)
        return gone.size
      }),
  }
}
