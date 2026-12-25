// The one-time move of what the in-browser Studio kept in databases of its own - local-store.ts
// (`agent-studio-local`, version 3 or 4), the workspace (`agent-studio-files`) and the skills in
// localStorage - into the shared storage (port-store.ts). studio-data.ts runs it, under the locks,
// into a new store that is empty, and loads this file only while there is something to move.
//
// Nothing old is deleted, and the key vault (`agent-studio`) is not opened. The old databases are
// raised to a version older builds do not know, so a tab still running one cannot write into what
// was copied; this build opens them at whatever version they have. `done` is written last, after
// everything was read back from the new store and compared.
import { IndexedDBVfsStore } from '@dudko.dev/agent-web'
import { readAllPages, type PortBackend } from '@dudko.dev/agent-store-indexeddb'
import { checkRoom, type StorageEstimateLike } from '@dudko.dev/agent-store-indexeddb/move'
import { PortVfsStore, splitKey } from '@dudko.dev/agent-store-indexeddb/vfs'
import {
  DB_VERSION,
  LOCAL_DB,
  LocalStudioStore,
  type LocalPipeline,
  type LocalRun,
  type LocalSnapshot,
} from './local-store.ts'
import { FILES_DB, openAsItIs, versionOf } from './old-databases.ts'
import { PortPipelines } from './port-pipelines.ts'
import { INTERRUPTED, PortRuns, runFilesNs, type Restored } from './port-runs.ts'
import { PortStudioStore } from './port-store.ts'
import { runIsHeld } from './run-lock.ts'
import { parseSkills, SKILLS_KEY, type StoredSkill } from './skills-store.ts'

/** The name the finished move is recorded under (`importState`). */
export const MOVE_NAME = 'studio'
/** The versions the old databases are raised to. */
export const RAISED = { local: DB_VERSION + 1, files: 4 }

/** A run an open tab is, or may still be, going on with: not copied while it may be half written. */
export class MoveWaits extends Error {
  readonly kind: 'run-live' | 'run-unsure'
  readonly runIds: string[]
  constructor(kind: 'run-live' | 'run-unsure', runIds: string[]) {
    super(kind === 'run-live' ? 'a run is going on in another tab' : 'a run may be going on')
    this.name = 'MoveWaits'
    this.kind = kind
    this.runIds = runIds
  }
}

/** What was read back differs from what was read before; names the record, never its content. */
export class MoveCheckFailed extends Error {
  constructor(record: string) {
    super(`the copy of ${record} does not match`)
    this.name = 'MoveCheckFailed'
  }
}

export interface MoveOptions {
  /** The new store, empty. */
  backend: PortBackend
  /** The person closed the other tabs: a run marked running with no lock is over. */
  assumeClosed?: boolean | undefined
  /** `navigator.storage.estimate`: replaced in tests. */
  estimate?: (() => Promise<StorageEstimateLike | undefined>) | undefined
  /** An old database is held open by a tab that does not close it. */
  onBlocked?: (() => void) | undefined
  /** Whether a tab holds a run's lock. */
  isLive?: ((runId: string) => boolean | Promise<boolean>) | undefined
}

const never = (): never => {
  throw new Error('measured, not moved')
}
// What the room check measures.
const MEASURED = [
  [LOCAL_DB, 'pipelines'],
  [LOCAL_DB, 'versions'],
  [LOCAL_DB, 'runs'],
  [LOCAL_DB, 'snapshots'],
  [LOCAL_DB, 'blobs'],
  [FILES_DB, 'files'],
].map(([database, store]) => ({
  name: `${database}.${store}`,
  database: database!,
  store: store!,
  make: never,
}))

// Every record of a store of a database as it is, one at a time.
const scan = async <T>(
  name: string,
  store: string,
  pick: (cursor: IDBCursorWithValue) => T | undefined,
): Promise<T[]> => {
  const db = await openAsItIs(name)
  if (!db) return []
  try {
    if (!db.objectStoreNames.contains(store)) return []
    return await new Promise((resolve, reject) => {
      const out: T[] = []
      const r = db.transaction(store).objectStore(store).openCursor()
      r.onsuccess = () => {
        const cursor = r.result
        if (!cursor) return resolve(out)
        const picked = pick(cursor)
        if (picked !== undefined) out.push(picked)
        cursor.continue()
      }
      r.onerror = () => reject(r.error)
    })
  } finally {
    db.close()
  }
}

/** A run copied while marked running ended with the page that ran it. */
const settled = (r: LocalRun): LocalRun =>
  r.status === 'running'
    ? { ...r, status: 'interrupted', endedAt: r.updatedAt, error: INTERRUPTED }
    : r

interface Source {
  local: LocalStudioStore | undefined
  pipelines: LocalPipeline[]
  files: IndexedDBVfsStore | undefined
  fileKeys: string[]
  skills: StoredSkill[]
}

const readSource = async (
  had: { local: number | null; files: number | null },
  onBlocked: (() => void) | undefined,
): Promise<Source> => {
  const local =
    had.local === null ? undefined : new LocalStudioStore(onBlocked ? { onBlocked } : {})
  const files =
    had.files === null
      ? undefined
      : new IndexedDBVfsStore({ dbName: FILES_DB, version: Math.max(had.files, RAISED.files) })
  let raw: string | null = null
  try {
    raw = localStorage.getItem(SKILLS_KEY)
  } catch {
    // no storage (a private window): there are none
  }
  return {
    local,
    pipelines: local ? await local.pipelines() : [],
    files,
    fileKeys: await scan(FILES_DB, 'files', (c) => {
      const key = String(c.key)
      return splitKey(key) ? key : undefined
    }),
    skills: parseSkills(raw),
  }
}

// Shuts older builds out of the old databases; their own upgrade steps run, no record changes.
const raise = async (
  had: { local: number | null; files: number | null },
  onBlocked: (() => void) | undefined,
): Promise<void> => {
  if (had.local !== null && had.local < RAISED.local) {
    const old = new LocalStudioStore({ version: RAISED.local, ...(onBlocked ? { onBlocked } : {}) })
    try {
      await old.pipelines()
    } finally {
      old.close()
    }
  }
  if (had.files !== null && had.files < RAISED.files) {
    await new IndexedDBVfsStore({
      dbName: FILES_DB,
      version: RAISED.files,
      ...(onBlocked ? { onBlocked } : {}),
    }).get('')
  }
}

const versionsOf = async (old: LocalStudioStore, name: string) => {
  const out = []
  for (const v of await old.versions(name)) out.push((await old.version(name, v.version))!)
  return out
}

// The new store by its parts: nothing else writes it yet, so no lock and no pruning.
const parts = (backend: PortBackend) => ({
  pipelines: new PortPipelines(backend, undefined, Date.now, () => crypto.randomUUID()),
  runs: new PortRuns(backend, {
    pipelineId: async () => undefined,
    isLive: () => false,
    now: Date.now,
  }),
})

const copy = async (source: Source, backend: PortBackend): Promise<void> => {
  const { pipelines, runs } = parts(backend)
  const written: Restored = { contents: new Map(), referenced: new Set() }
  const old = source.local
  for (const p of source.pipelines) {
    await pipelines.restore(p, await versionsOf(old!, p.name))
    for (const run of await old!.runs(p.name)) {
      await runs.restore(settled(run), p.id)
      for (const snapshot of await old!.snapshots(run.runId)) {
        await runs.restoreSnapshot(snapshot, (hash) => old!.blob(hash), written)
      }
    }
  }
  const workspace = new PortVfsStore(backend, { ns: 'workspace' })
  for (const key of source.fileKeys) {
    const file = await source.files!.get(key)
    if (file) await workspace.put(key, file)
  }
  await new PortStudioStore({ backend, isLive: () => false }).saveSkills(source.skills)
}

// The same value, whatever order its keys are in.
const sorted = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(sorted)
    : typeof v === 'object' && v !== null
      ? Object.fromEntries(
          Object.entries(v)
            .filter(([, x]) => x !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([k, x]) => [k, sorted(x)]),
        )
      : v
// As JSON holds them: what the old records carry beyond it (an `undefined`) is not a difference.
const canonical = (v: unknown): string =>
  JSON.stringify(sorted(JSON.parse(JSON.stringify(v ?? null))))
const same = (a: unknown, b: unknown): boolean => canonical(a) === canonical(b)
const check = (record: string, ok: boolean): void => {
  if (!ok) throw new MoveCheckFailed(record)
}

interface Content {
  content: string
  encoding: 'utf8' | 'base64'
}
// Text is kept as UTF-8, where half of a surrogate pair has no bytes of its own.
const asKept = (text: string): string =>
  new TextDecoder('utf-8', { ignoreBOM: true }).decode(new TextEncoder().encode(text))
// The same file: base64 may have been written padded or not.
const sameContent = (a: Content, b: Content): boolean =>
  a.encoding === b.encoding &&
  (a.content === b.content ||
    (a.encoding === 'base64'
      ? atob(a.content) === atob(b.content)
      : asKept(a.content) === b.content))

const fileList = (s: LocalSnapshot) => s.files.map(({ hash, ...rest }) => (void hash, rest))

const verify = async (source: Source, backend: PortBackend): Promise<void> => {
  const next = new PortStudioStore({ backend, isLive: () => false })
  const { pipelines, runs: kept } = parts(backend)
  const old = source.local
  // The list read once: a lookup by name is the whole list each time.
  const moved = new Map((await pipelines.list()).map((p) => [p.name, p]))
  check('the list of pipelines', moved.size === source.pipelines.length)
  // Pairs of contents already compared.
  const compared = new Set<string>()
  for (const p of source.pipelines) {
    const to = moved.get(p.name)
    check(`pipeline ${p.name}`, same(to, p))
    const versions = await old!.versions(p.name)
    check(`the versions of ${p.name}`, same(await pipelines.versionsOf(to!), versions))
    for (const { version } of versions) {
      check(
        `pipeline ${p.name}, version ${version}`,
        same(await pipelines.versionOf(to!, version), await old!.version(p.name, version)),
      )
    }
    const runs = (await old!.runs(p.name)).map(settled)
    check(`the runs of ${p.name}`, (await kept.count(p.id)) === runs.length)
    for (const run of runs) {
      check(`run ${run.runId}`, same(await next.run(run.runId), run))
      const was = await old!.snapshots(run.runId)
      const is = await next.snapshots(run.runId)
      check(`the snapshots of run ${run.runId}`, was.length === is.length)
      const referred = new Set(
        (await readAllPages(backend, 'files.list', { ns: runFilesNs(run.runId) })).map((f) =>
          String(f.path),
        ),
      )
      for (const [i, a] of was.entries()) {
        const b = is[i]!
        const name = `snapshot ${a.seq} of run ${run.runId}`
        check(name, same({ ...a, files: fileList(a) }, { ...b, files: fileList(b) }))
        for (const [j, file] of a.files.entries()) {
          const hash = b.files[j]!.hash
          const sha256 = hash.slice(hash.indexOf(':') + 1)
          // Without a reference the content would be collected a day later.
          check(`a file of ${name}`, !sha256 || referred.has(sha256))
          if (compared.has(`${file.hash} ${hash}`)) continue
          const from = await old!.blob(file.hash)
          const to = await next.blob(hash)
          check(`a file of ${name}`, from ? !!to && sameContent(from, to) : !to)
          compared.add(`${file.hash} ${hash}`)
        }
      }
    }
  }
  const workspace = new PortVfsStore(backend, { ns: 'workspace' })
  const namespaces = new Map<string, number>()
  for (const key of source.fileKeys) {
    const from = await source.files!.get(key)
    if (!from) continue
    const at = splitKey(key)!
    const to = await workspace.get(key)
    check(`the file ${at.path}`, !!to && to.mimeType === from.mimeType && sameContent(from, to))
    const ns = at.vfs === 'default' ? 'workspace' : `workspace.${at.vfs}`
    namespaces.set(ns, (namespaces.get(ns) ?? 0) + 1)
  }
  for (const [ns, count] of namespaces) {
    check(
      `the list of files in ${ns}`,
      (await readAllPages(backend, 'files.list', { ns })).length === count,
    )
  }
  const byName = (a: StoredSkill, b: StoredSkill) => (a.name < b.name ? -1 : 1)
  check(
    'the skills',
    same([...(await next.skills())].sort(byName), [...source.skills].sort(byName)),
  )
}

/**
 * Copy the old data into `backend` (a new, empty store), check it and mark the move done. Nothing
 * is done - and `MoveWaits` or the room check's `MoveNoRoom` says why - while a run may still be
 * going on or the copy would not fit; the old data stays as it was either way.
 */
export const moveStudioData = async (o: MoveOptions): Promise<void> => {
  const had = { local: await versionOf(LOCAL_DB), files: await versionOf(FILES_DB) }
  const running = await scan(LOCAL_DB, 'runs', (c) => {
    const run = c.value as LocalRun
    return run.status === 'running' ? run.runId : undefined
  })
  const isLive = o.isLive ?? runIsHeld
  for (const id of running) if (await isLive(id)) throw new MoveWaits('run-live', running)
  // A build from before run locks could still be running it.
  if (running.length && !o.assumeClosed) throw new MoveWaits('run-unsure', running)
  await checkRoom({ steps: MEASURED, ...(o.estimate ? { estimate: o.estimate } : {}) })
  await raise(had, o.onBlocked)
  const source = await readSource(had, o.onBlocked)
  try {
    await copy(source, o.backend)
    await verify(source, o.backend)
  } finally {
    source.local?.close()
  }
  await o.backend.call('importState.set', { store: MOVE_NAME, lastKey: null, done: true })
}
