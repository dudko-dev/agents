// The in-browser mode's store on the shared storage (`@dudko.dev/agent-store-indexeddb`, or any
// backend of the contract's `call(op, args)`): what `local-store.ts` keeps in a database of its
// own, with the same methods. Pipelines in the shared layout (`port-pipelines.ts`), runs and
// snapshots (`port-runs.ts`), skills as rows of `skills`, the workspace through `PortVfsStore`.
import { VirtualFileSystem, type VfsStore } from '@dudko.dev/agent-web'
import { inOrder, readAllPages, type PortBackend } from '@dudko.dev/agent-store-indexeddb'
import { PortVfsStore } from '@dudko.dev/agent-store-indexeddb/vfs'
import type { PipelineDocument } from '@dudko.dev/agent-web-ui/pipeline-format'
import type {
  LocalPipeline,
  LocalRun,
  LocalSnapshot,
  LocalVersion,
  LocalVersionSummary,
  SavedVersion,
  SnapshotInput,
} from './local-store.ts'
import { PortPipelines, type WriterLock } from './port-pipelines.ts'
import { PortRuns, type KeptContent } from './port-runs.ts'
import { checkedSkills, type StoredSkill } from './skills-store.ts'

/** The Studio's database in the shared format. */
export const STORE_DB = 'agent-studio-store'
/** The Web Lock of its pipelines (the shared layout's name: the database and the owner). */
export const PIPELINES_LOCK = `dudko-pipelines:${STORE_DB}:local`
/** Deleted rows are kept this long: nothing syncs them yet. */
export const TOMBSTONE_MS = 7 * 86_400_000

/** What the in-browser Studio asks of its store. */
export interface StudioStore {
  pipelines(): Promise<LocalPipeline[]>
  pipeline(name: string): Promise<LocalPipeline | undefined>
  pipelineById(id: string): Promise<LocalPipeline | undefined>
  versions(name: string): Promise<LocalVersionSummary[]>
  version(name: string, version: number): Promise<LocalVersion | undefined>
  save(document: PipelineDocument): Promise<SavedVersion>
  saveAsNew(document: PipelineDocument): Promise<SavedVersion>
  remove(name: string): Promise<void>
  putSnapshot(input: SnapshotInput): Promise<LocalSnapshot>
  snapshots(runId: string): Promise<LocalSnapshot[]>
  blob(hash: string): Promise<KeptContent | undefined>
  runs(name: string): Promise<LocalRun[]>
  run(runId: string): Promise<LocalRun | undefined>
  putRun(run: LocalRun): Promise<void>
  interruptStale(isLive?: (runId: string) => boolean | Promise<boolean>): Promise<number>
  skills(): Promise<StoredSkill[]>
  saveSkills(skills: StoredSkill[]): Promise<void>
  close(): void
}

/** The workspace of the node tools, in the store: the files of namespace `workspace.studio`. */
export const portWorkspace = (
  backend: PortBackend,
  wrap: (files: VfsStore) => VfsStore = (files) => files,
): VirtualFileSystem =>
  new VirtualFileSystem({
    store: wrap(new PortVfsStore(backend, { ns: 'workspace', dbName: STORE_DB })),
    namespace: 'studio',
  })

export interface PortStudioStoreOptions {
  backend: PortBackend & { close?: () => Promise<void> }
  /** One writer of pipelines at a time; absent (no Web Locks), they are only read. */
  lock?: WriterLock | undefined
  /** Whether a tab is running this run. */
  isLive: (runId: string) => boolean | Promise<boolean>
  now?: () => number
  /** A new pipeline's id (default: `crypto.randomUUID()`). */
  newId?: () => string
  maxCanvasChars?: number
}

export class PortStudioStore implements StudioStore {
  private readonly backend: PortStudioStoreOptions['backend']
  private readonly saved: PortPipelines
  private readonly kept: PortRuns
  private readonly now: () => number
  // A save of the skills is several calls: one after the other, in the order asked.
  private readonly skillTurn = inOrder()

  constructor(o: PortStudioStoreOptions) {
    this.backend = o.backend
    this.now = o.now ?? Date.now
    const newId = o.newId ?? (() => globalThis.crypto.randomUUID())
    this.saved = new PortPipelines(o.backend, o.lock, this.now, newId)
    this.kept = new PortRuns(o.backend, {
      pipelineId: async (name) => (await this.saved.byName(name))?.id,
      isLive: o.isLive,
      now: this.now,
      ...(o.maxCanvasChars === undefined ? {} : { maxCanvasChars: o.maxCanvasChars }),
    })
  }

  close(): void {
    void this.backend.close?.().catch(() => {})
  }

  /**
   * What a page that went away left half done, and the bytes nothing holds any more. Run when the
   * Studio opens; where pipelines are only read, nothing is removed.
   */
  async maintain(): Promise<void> {
    if (!this.saved.writable) return
    await this.saved.sweep()
    await this.kept.sweep(async () => new Set((await this.saved.list()).map((p) => p.id)))
    await this.backend.call('tombstones.purge', { before: Math.max(0, this.now() - TOMBSTONE_MS) })
    await this.backend.call('blobs.collect', {})
  }

  pipelines(): Promise<LocalPipeline[]> {
    return this.saved.list()
  }

  pipeline(name: string): Promise<LocalPipeline | undefined> {
    return this.saved.byName(name)
  }

  pipelineById(id: string): Promise<LocalPipeline | undefined> {
    return this.saved.byId(id)
  }

  versions(name: string): Promise<LocalVersionSummary[]> {
    return this.saved.versions(name)
  }

  version(name: string, version: number): Promise<LocalVersion | undefined> {
    return this.saved.version(name, version)
  }

  save(document: PipelineDocument): Promise<SavedVersion> {
    return this.saved.save(document, false)
  }

  saveAsNew(document: PipelineDocument): Promise<SavedVersion> {
    return this.saved.save(document, true)
  }

  /** A pipeline, every version of it and its runs. */
  async remove(name: string): Promise<void> {
    const id = await this.saved.remove(name)
    if (id !== undefined) await this.kept.removeOf(id)
  }

  putSnapshot(input: SnapshotInput): Promise<LocalSnapshot> {
    return this.kept.putSnapshot(input)
  }

  snapshots(runId: string): Promise<LocalSnapshot[]> {
    return this.kept.snapshots(runId)
  }

  blob(hash: string): Promise<KeptContent | undefined> {
    return this.kept.blob(hash)
  }

  async runs(name: string): Promise<LocalRun[]> {
    const p = await this.saved.byName(name)
    return p ? this.kept.list(p.id) : []
  }

  run(runId: string): Promise<LocalRun | undefined> {
    return this.kept.get(runId)
  }

  putRun(run: LocalRun): Promise<void> {
    return this.kept.put(run)
  }

  interruptStale(
    isLive: (runId: string) => boolean | Promise<boolean> = () => false,
  ): Promise<number> {
    return this.kept.interruptStale(isLive)
  }

  skills(): Promise<StoredSkill[]> {
    return this.skillTurn(async () => {
      const rows = await readAllPages(this.backend, 'skills.list', {})
      return checkedSkills(rows.map((r) => r.json))
    })
  }

  /** The person's skills become exactly these. */
  saveSkills(skills: StoredSkill[]): Promise<void> {
    return this.skillTurn(async () => {
      const before = await readAllPages(this.backend, 'skills.list', {})
      const names = new Set(skills.map((s) => s.name))
      for (const row of before) {
        if (!names.has(String(row.id))) await this.backend.call('skills.delete', { id: row.id })
      }
      for (const { name, description, content, copyOf } of skills) {
        const json = { name, description, content, ...(copyOf ? { copyOf } : {}) }
        await this.backend.call('skills.put', { id: name, json })
      }
    })
  }
}
