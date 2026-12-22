// The run checkpoints on the storage ports (`runs.*`): the counterpart of the core's
// `IndexedDBRunStore` (`agent-web/src/memory/runs.ts`), which keeps one record per run in a
// database of its own.
//
// What is the same: the hooks the runner calls write the latest snapshot of the run (a
// `complete` run is removed unless `keepCompleted`); `loadRun` answers it; `resumable` lists the
// runs a resume can continue, newest start first, of one session or of all; `delete` removes one.
// Each write tells the other tabs which run changed once it COMMITTED (`dbName`).
//
// What is different is listed in the pull request. In short: a run is "resumable" by the ONE rule
// of the move of the previous release's runs and of the core's `resolveResume` (`canResume`), not
// "any status but complete" - a run that would be refused when resumed is not offered; there is no
// `clear()` (the ports list the resumable runs, not every run).
import { canResume, encodeCopy, unplain } from '@dudko.dev/agent-store-indexeddb'
import type { RunPersistence, RunSnapshot } from '@dudko.dev/agent-web'
import { announce, asObject, inOrder, keyOf, readAllPages, type PortBackend } from './ports.ts'

export interface PortRunStoreOptions {
  /** The name the tabs share the store under (the core's change channel). Absent: no notices. */
  dbName?: string
  /**
   * Keep the snapshot of a run that completed (default false): a completed run has nothing to
   * resume, and its transcript lives in the session store.
   */
  keepCompleted?: boolean
}

/** A JSON round trip: the core run store's fallback when a tool's output cannot be cloned. */
const jsonSafe = <T>(value: T): T =>
  JSON.parse(
    JSON.stringify(value, (_k, v: unknown) =>
      v instanceof Error ? v.message : typeof v === 'bigint' ? v.toString() : v,
    ),
  ) as T

/**
 * The snapshot as the core's store would keep it, taken now: the structured clone of a put, and -
 * where a tool's output holds what cannot be cloned (a function, a DOM node) - its JSON form.
 * Losing a checkpoint over it would lose the run.
 */
const kept = (snapshot: RunSnapshot): RunSnapshot => {
  try {
    return structuredClone(snapshot)
  } catch (err) {
    if ((err as { name?: string })?.name !== 'DataCloneError') throw err
    return jsonSafe(snapshot)
  }
}

export class PortRunStore implements RunPersistence {
  readonly dbName?: string
  private readonly backend: PortBackend
  private readonly keepCompleted: boolean
  private readonly turn = inOrder()

  constructor(backend: PortBackend, options: PortRunStoreOptions = {}) {
    this.backend = backend
    if (options.dbName !== undefined) this.dbName = options.dbName
    this.keepCompleted = options.keepCompleted ?? false
  }

  private async put(snapshot: RunSnapshot): Promise<void> {
    const copy = kept(snapshot)
    const encoded = encodeCopy(copy)
    encoded.catch(() => undefined)
    const key = keyOf(copy.runId)
    await this.turn(async () => {
      await this.backend.call('runs.save', {
        runId: key.id,
        sessionId:
          typeof copy.sessionId === 'string' && copy.sessionId !== ''
            ? keyOf(copy.sessionId).id
            : null,
        status: typeof copy.status === 'string' ? copy.status : 'unknown',
        resumable: canResume(copy),
        snapshot: await encoded,
        ...(key.legacyKey === undefined ? {} : { legacyKey: key.legacyKey }),
      })
      announce(this.dbName, 'runs', 'put', copy.runId)
    })
  }

  onRunStart(snapshot: RunSnapshot): Promise<void> {
    return this.put(snapshot)
  }

  onStepComplete(snapshot: RunSnapshot): Promise<void> {
    return this.put(snapshot)
  }

  /** A resume started: its attempt is on record before any of its events. */
  onRunResume(snapshot: RunSnapshot): Promise<void> {
    return this.put(snapshot)
  }

  async onRunComplete(snapshot: RunSnapshot): Promise<void> {
    if (snapshot.status === 'complete' && !this.keepCompleted) {
      await this.delete(snapshot.runId)
      return
    }
    await this.put(snapshot)
  }

  loadRun(runId: string): Promise<RunSnapshot | null> {
    return this.turn(() => this.stored(keyOf(runId).id))
  }

  private async stored(runId: string): Promise<RunSnapshot | null> {
    const run = asObject(await this.backend.call('runs.get', { runId }))
    return run ? ((unplain(run.snapshot) as RunSnapshot | null) ?? null) : null
  }

  /**
   * Runs that can still be resumed (`canResume`), newest start first (`startedAt`; runs that
   * started at the same time by id). `sessionId` narrows to one conversation.
   */
  resumable(sessionId?: string): Promise<RunSnapshot[]> {
    return this.turn(async () => {
      // A run of no session ("" is none: `put`) is not found by the backend's session filter.
      const narrow = sessionId !== undefined && sessionId !== ''
      const briefs = await readAllPages(this.backend, 'runs.listInterrupted', {
        ...(narrow ? { sessionId: keyOf(sessionId).id } : {}),
      })
      const out: RunSnapshot[] = []
      for (const brief of briefs) {
        if (typeof brief.runId !== 'string') continue
        const snapshot = await this.stored(brief.runId)
        // Gone since it was listed (another tab completed it), or not what was listed.
        if (snapshot === null || !canResume(snapshot)) continue
        if (sessionId !== undefined && snapshot.sessionId !== sessionId) continue
        out.push(snapshot)
      }
      return out.sort(
        (a, b) => b.startedAt - a.startedAt || (a.runId < b.runId ? -1 : a.runId > b.runId ? 1 : 0),
      )
    })
  }

  /** The most recent run that can be resumed - what to offer after a reload. */
  async latestResumable(sessionId?: string): Promise<RunSnapshot | undefined> {
    return (await this.resumable(sessionId))[0]
  }

  delete(runId: string): Promise<void> {
    return this.turn(async () => {
      await this.backend.call('runs.delete', { runId: keyOf(runId).id })
      announce(this.dbName, 'runs', 'delete', runId)
    })
  }
}
