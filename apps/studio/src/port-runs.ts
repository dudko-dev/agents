// Runs and their workspace snapshots on the storage ports. These rows are the Studio's own
// (`studio.*`), not part of the contract:
//
//  - a run, canvas and all: `runs.save`, its `sessionId` the pipeline's id;
//  - a pipeline's runs, newest first: `kv` `studio.runs`, key `<pipeline id>/<age>-<run id>`;
//  - a snapshot of the workspace: `kv` `studio.snapshots`, key `<run id>/<seq>`, paths and hashes;
//  - what a snapshot's files held: blobs, each referenced by a `files` entry in the run's own
//    namespace `studio.run.<run id>`. Only `files` and `messages` keep a blob: a hash written in a
//    `kv` row alone is collected after a day, so the reference is written before the manifest.
//
// A run's row is written before anything else of it and removed after everything else, so a run
// half written or half deleted is still found.
import {
  asObject,
  base64ToBytes,
  bytesToBase64,
  inOrder,
  putBlob,
  readAllPages,
  storedBase64ToBytes,
  ErrorCode,
  type PortBackend,
} from '@dudko.dev/agent-store-indexeddb'
import type { PipelineUiState } from '@dudko.dev/agent-web-ui/pipeline'
import {
  RUNS_KEPT,
  type LocalRun,
  type LocalSnapshot,
  type SnapshotFile,
  type SnapshotInput,
} from './local-store.ts'

export const RUNS_NS = 'studio.runs'
export const SNAPSHOTS_NS = 'studio.snapshots'
export const runFilesNs = (runId: string): string => `studio.run.${runId}`
/** Where a canvas too large for the record is referenced from, in the run's namespace. */
export const CANVAS_PATH = 'canvas'
/**
 * The longest canvas, as JSON, that stays inside the run's record: a browser refuses a value of
 * about 133 MB, and a character takes up to two bytes.
 */
export const MAX_CANVAS_CHARS = 32_000_000

export const runKey = (pipelineId: string, createdAt: number, runId: string): string =>
  `${pipelineId}/${String(1e13 - createdAt).padStart(13, '0')}-${runId}`

export const INTERRUPTED =
  'The page closed or reloaded while the run went on: a run in this browser ends with its page.'

/** What a move has written of snapshot contents so far. */
export interface Restored {
  /** By the old store's hash. */
  contents: Map<string, { encoding: 'utf8' | 'base64'; sha256: string }>
  /** `<run id>/<sha256>`: the references made. */
  referenced: Set<string>
}

/** What `blob` answers: a content as the snapshot had it. */
export interface KeptContent {
  content: string
  encoding: 'utf8' | 'base64'
}

interface Row {
  runId: string
  version: number
  status: LocalRun['status']
  createdAt: number
  updatedAt: number
  endedAt?: number
}

type StoredRun = LocalRun & { stateSha256?: string }

const rowOf = (r: LocalRun): Row => ({
  runId: r.runId,
  version: r.version,
  status: r.status,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  ...(r.endedAt === undefined ? {} : { endedAt: r.endedAt }),
})

const utf8 = (bytes: Uint8Array): string =>
  // A byte order mark is a character of the text that was written.
  new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)

/** A file's content as bytes (base64 read as the browser reads it, padded or not). */
const bytesOfContent = (content: string, encoding: 'utf8' | 'base64'): Uint8Array =>
  encoding === 'base64'
    ? (storedBase64ToBytes(content) ?? Uint8Array.from(atob(content), (c) => c.charCodeAt(0)))
    : new TextEncoder().encode(content)

/** The `hash` a snapshot's file is told by here: how to read the bytes, and which bytes. */
const hashOf = (encoding: string, sha256: string): string => `${encoding}:${sha256}`

const partsOf = (hash: string): { encoding: 'utf8' | 'base64'; sha256: string } => {
  const at = hash.indexOf(':')
  return {
    encoding: hash.slice(0, at) === 'base64' ? 'base64' : 'utf8',
    sha256: hash.slice(at + 1),
  }
}

interface ManifestFile {
  path: string
  size: number
  mime: string
  encoding: 'utf8' | 'base64'
  sha256: string
  updatedAt: number
}

interface Manifest {
  at: number
  nodeId?: string
  visit?: number
  files: ManifestFile[]
}

export interface PortRunsOptions {
  /** The id of the pipeline of this name, or undefined: it is not saved here. */
  pipelineId: (name: string) => Promise<string | undefined>
  /** Whether a tab is running this run. */
  isLive: (runId: string) => boolean | Promise<boolean>
  now: () => number
  maxCanvasChars?: number
}

export class PortRuns {
  private readonly backend: PortBackend
  private readonly o: PortRunsOptions
  private readonly maxCanvas: number
  // Writes of runs one after the other, in the order asked: each is several calls.
  private readonly turn = inOrder()
  // What this tab wrote last of a run.
  private readonly written = new Map<
    string,
    { status: string; pipelineId: string; canvas?: PipelineUiState }
  >()

  constructor(backend: PortBackend, options: PortRunsOptions) {
    this.backend = backend
    this.o = options
    this.maxCanvas = options.maxCanvasChars ?? MAX_CANVAS_CHARS
  }

  private async stored(runId: string): Promise<StoredRun | undefined> {
    const row = asObject(await this.backend.call('runs.get', { runId }))
    return row ? (row.snapshot as StoredRun) : undefined
  }

  private save(run: StoredRun, pipelineId: string): Promise<unknown> {
    return this.backend.call('runs.save', {
      runId: run.runId,
      sessionId: pipelineId,
      status: run.status,
      resumable: false,
      snapshot: run,
    })
  }

  private index(run: LocalRun, pipelineId: string): Promise<unknown> {
    const key = runKey(pipelineId, run.createdAt, run.runId)
    return this.backend.call('kv.put', { ns: RUNS_NS, key, json: rowOf(run) })
  }

  private async content(sha256: string): Promise<Uint8Array | undefined> {
    try {
      const got = asObject(await this.backend.call('blobs.get', { sha256 }))
      return typeof got?.data === 'string' ? base64ToBytes(got.data)! : undefined
    } catch (e) {
      if ((e as { code?: unknown }).code === ErrorCode.blobMissing) return undefined
      throw e
    }
  }

  private async whole(stored: StoredRun): Promise<LocalRun> {
    const { stateSha256, ...run } = stored
    if (stateSha256 === undefined) return run
    const bytes = await this.content(stateSha256)
    return bytes ? { ...run, state: JSON.parse(utf8(bytes)) as PipelineUiState } : run
  }

  async get(runId: string): Promise<LocalRun | undefined> {
    const stored = await this.stored(runId)
    return stored && this.whole(stored)
  }

  private rows(pipelineId?: string) {
    return readAllPages(this.backend, 'kv.list', {
      ns: RUNS_NS,
      ...(pipelineId === undefined ? {} : { prefix: `${pipelineId}/` }),
    })
  }

  /** How many runs of a pipeline are kept. */
  async count(pipelineId: string): Promise<number> {
    return (await this.rows(pipelineId)).length
  }

  /** A pipeline's runs, the newest first. */
  async list(pipelineId: string): Promise<LocalRun[]> {
    const out: LocalRun[] = []
    for (const row of await this.rows(pipelineId)) {
      const run = await this.get((row.json as Row).runId)
      if (run) out.push(run)
    }
    return out
  }

  /**
   * Write a run (a new one, a visit, its end). The pipeline keeps its newest `RUNS_KEPT`. A run of
   * a pipeline that is not saved here is not written; what a run going on writes after its pipeline
   * was deleted goes at the next start (`sweep`).
   */
  put(run: LocalRun): Promise<void> {
    // As it is now, whatever the caller does with the object meanwhile.
    const record: LocalRun = JSON.parse(JSON.stringify({ ...run, updatedAt: this.o.now() }))
    return this.turn(async () => {
      const known = this.written.get(record.runId)
      const pipelineId = known?.pipelineId ?? (await this.o.pipelineId(record.pipeline))
      if (pipelineId === undefined) return
      let stored: StoredRun = record
      let canvas = record.state
      if (record.state && JSON.stringify(record.state).length > this.maxCanvas) {
        if (record.status === 'running') {
          // Each write of it would leave a blob behind for a day: the record keeps the last canvas
          // that fitted, and the run's end writes the whole one, once.
          canvas = known?.canvas
          const { state: _state, ...rest } = record
          stored = canvas ? { ...rest, state: canvas } : rest
        } else {
          stored = await this.apart(record)
          canvas = undefined
        }
      }
      // The row first for a run this tab has not written: nothing of a run is without one. After
      // that the record first, so the row never says more than the record does.
      if (!known) await this.index(record, pipelineId)
      await this.save(stored, pipelineId)
      const changed = known?.status !== record.status
      if (known && changed) await this.index(record, pipelineId)
      this.written.set(record.runId, {
        status: record.status,
        pipelineId,
        ...(canvas ? { canvas } : {}),
      })
      if (changed) await this.prune(pipelineId)
    })
  }

  // The record with its canvas in a blob of the run's namespace.
  private async apart(record: LocalRun): Promise<StoredRun> {
    const bytes = new TextEncoder().encode(JSON.stringify(record.state))
    const sha256 = await putBlob(this.backend, bytes)
    await this.backend.call('files.put', {
      ns: runFilesNs(record.runId),
      path: CANVAS_PATH,
      sha256,
      encoding: 'utf8',
      mime: 'application/json',
    })
    const { state: _state, ...rest } = record
    return { ...rest, stateSha256: sha256 }
  }

  /** A run as it was (the move): its dates kept, nothing pruned. */
  restore(run: LocalRun, pipelineId: string): Promise<void> {
    const record: LocalRun = JSON.parse(JSON.stringify(run))
    return this.turn(async () => {
      await this.index(record, pipelineId)
      const large = record.state && JSON.stringify(record.state).length > this.maxCanvas
      await this.save(large ? await this.apart(record) : record, pipelineId)
    })
  }

  /**
   * A snapshot as it was (the move). `content` reads a kept content of the old store by its hash;
   * `written` holds what each became and which the run refers to already, so that none is read or
   * written twice.
   */
  async restoreSnapshot(
    snapshot: LocalSnapshot,
    content: (hash: string) => Promise<KeptContent | undefined>,
    written: Restored,
  ): Promise<void> {
    const ns = runFilesNs(snapshot.runId)
    const files: ManifestFile[] = []
    for (const f of snapshot.files) {
      let to = written.contents.get(f.hash)
      if (!to) {
        const kept = await content(f.hash)
        // Gone already: the file stays in the list, and restoring it says so, as before.
        to = kept
          ? {
              encoding: kept.encoding,
              sha256: await putBlob(this.backend, bytesOfContent(kept.content, kept.encoding)),
            }
          : { encoding: 'utf8', sha256: '' }
        written.contents.set(f.hash, to)
      }
      const reference = `${snapshot.runId}/${to.sha256}`
      if (to.sha256 && !written.referenced.has(reference)) {
        await this.backend.call('files.put', {
          ns,
          path: to.sha256,
          sha256: to.sha256,
          encoding: to.encoding,
          mime: f.mimeType,
        })
        written.referenced.add(reference)
      }
      files.push({
        path: f.path,
        size: f.size,
        mime: f.mimeType,
        updatedAt: f.updatedAt,
        encoding: to.encoding,
        sha256: to.sha256,
      })
    }
    await this.manifest(snapshot.runId, snapshot.seq, {
      at: snapshot.at,
      ...(snapshot.nodeId === undefined ? {} : { nodeId: snapshot.nodeId }),
      ...(snapshot.visit === undefined ? {} : { visit: snapshot.visit }),
      files,
    })
  }

  // The oldest past the cap go, but never one that is being run.
  private async prune(pipelineId: string): Promise<void> {
    for (const row of (await this.rows(pipelineId)).slice(RUNS_KEPT)) {
      const { runId } = row.json as Row
      if (!(await this.o.isLive(runId))) await this.remove(runId, String(row.key))
    }
  }

  // Everything of a run, its row last: what stops half way is found and finished.
  private async remove(runId: string, key: string): Promise<void> {
    const ns = runFilesNs(runId)
    for (const file of await readAllPages(this.backend, 'files.list', { ns })) {
      await this.backend.call('files.delete', { ns, path: file.path })
    }
    const snapshots = await readAllPages(this.backend, 'kv.list', {
      ns: SNAPSHOTS_NS,
      prefix: `${runId}/`,
    })
    for (const s of snapshots) {
      await this.backend.call('kv.delete', { ns: SNAPSHOTS_NS, key: s.key })
    }
    await this.backend.call('runs.delete', { runId })
    await this.backend.call('kv.delete', { ns: RUNS_NS, key })
    this.written.delete(runId)
  }

  /** The runs of a pipeline that is gone. */
  removeOf(pipelineId: string): Promise<void> {
    return this.turn(async () => {
      for (const row of await this.rows(pipelineId)) {
        await this.remove((row.json as Row).runId, String(row.key))
      }
    })
  }

  /**
   * The runs of pipelines that are not there: what a delete that stopped left. `alive` is asked
   * after the rows are read - a pipeline saved meanwhile has no row yet among them.
   */
  sweep(alive: () => Promise<Set<string>>): Promise<void> {
    return this.turn(async () => {
      const rows = await this.rows()
      const there = await alive()
      for (const row of rows) {
        const key = String(row.key)
        if (!there.has(key.slice(0, key.indexOf('/')))) {
          await this.remove((row.json as Row).runId, key)
        }
      }
    })
  }

  /** Runs left `running` by a page that went away; answers how many it marked. */
  interruptStale(isLive: (runId: string) => boolean | Promise<boolean>): Promise<number> {
    return this.turn(async () => {
      let marked = 0
      for (const row of await this.rows()) {
        const { runId, status } = row.json as Row
        if (status !== 'running' || (await isLive(runId))) continue
        const key = String(row.key)
        const run = await this.stored(runId)
        if (!run) {
          // The row of a run that was never written.
          await this.remove(runId, key)
          continue
        }
        const pipelineId = key.slice(0, key.indexOf('/'))
        if (run.status !== 'running') {
          // It ended, and the page closed before its row said so.
          await this.index(run, pipelineId)
          continue
        }
        const at = this.o.now()
        const ended: StoredRun = {
          ...run,
          status: 'interrupted',
          updatedAt: at,
          endedAt: at,
          error: INTERRUPTED,
        }
        await this.save(ended, pipelineId)
        await this.index(ended, pipelineId)
        marked++
      }
      return marked
    })
  }

  // ── snapshots ──────────────────────────────────────────────────────────────

  /** A snapshot of the workspace: each content once, referenced by the run, then the manifest. */
  async putSnapshot(input: SnapshotInput): Promise<LocalSnapshot> {
    const ns = runFilesNs(input.runId)
    const files: ManifestFile[] = []
    for (const f of input.files) {
      const meta = { path: f.path, size: f.size, mime: f.mimeType, updatedAt: f.updatedAt }
      if ('hash' in f) {
        // Taken over from a snapshot of this run, which holds the reference already.
        files.push({ ...meta, ...partsOf(f.hash) })
        continue
      }
      // Content the store has already is not sent again.
      const sha256 = await putBlob(this.backend, bytesOfContent(f.content, f.encoding))
      await this.backend.call('files.put', {
        ns,
        path: sha256,
        sha256,
        encoding: f.encoding,
        mime: f.mimeType,
      })
      files.push({ ...meta, encoding: f.encoding, sha256 })
    }
    const manifest: Manifest = {
      at: this.o.now(),
      ...(input.nodeId === undefined ? {} : { nodeId: input.nodeId }),
      ...(input.visit === undefined ? {} : { visit: input.visit }),
      files,
    }
    await this.manifest(input.runId, input.seq, manifest)
    return this.snapshotOf(input.runId, input.seq, manifest)
  }

  private manifest(runId: string, seq: number, manifest: Manifest): Promise<unknown> {
    const key = `${runId}/${String(seq).padStart(6, '0')}`
    return this.backend.call('kv.put', { ns: SNAPSHOTS_NS, key, json: manifest })
  }

  private snapshotOf(runId: string, seq: number, m: Manifest): LocalSnapshot {
    return {
      runId,
      seq,
      ...(m.nodeId === undefined ? {} : { nodeId: m.nodeId }),
      ...(m.visit === undefined ? {} : { visit: m.visit }),
      at: m.at,
      files: m.files.map((f): SnapshotFile => ({
        path: f.path,
        size: f.size,
        mimeType: f.mime,
        updatedAt: f.updatedAt,
        hash: hashOf(f.encoding, f.sha256),
      })),
    }
  }

  /** A run's snapshots, in order. */
  async snapshots(runId: string): Promise<LocalSnapshot[]> {
    const rows = await readAllPages(this.backend, 'kv.list', {
      ns: SNAPSHOTS_NS,
      prefix: `${runId}/`,
    })
    return rows.map((r) => {
      const key = String(r.key)
      return this.snapshotOf(runId, Number(key.slice(key.lastIndexOf('/') + 1)), r.json as Manifest)
    })
  }

  async blob(hash: string): Promise<KeptContent | undefined> {
    const { encoding, sha256 } = partsOf(hash)
    const bytes = sha256 ? await this.content(sha256) : undefined
    if (!bytes) return undefined
    return { encoding, content: encoding === 'base64' ? bytesToBase64(bytes) : utf8(bytes) }
  }
}
