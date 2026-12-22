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
// "any status but complete" - a run that would be refused when resumed is not offered; the
// snapshot is JSON; there is no `clear()` (the ports list the resumable runs, not every run).
import { canResume } from '@dudko.dev/agent-store-indexeddb'
import type { RunPersistence, RunSnapshot } from '@dudko.dev/agent-web'
import { announce, asObject, jsonSafe, keyOf, readAllPages, type PortBackend } from './ports.ts'

export interface PortRunStoreOptions {
  /** The name the tabs share the store under (the core's change channel). Absent: no notices. */
  dbName?: string
  /**
   * Keep the snapshot of a run that completed (default false): a completed run has nothing to
   * resume, and its transcript lives in the session store.
   */
  keepCompleted?: boolean
}

export class PortRunStore implements RunPersistence {
  readonly dbName?: string
  private readonly backend: PortBackend
  private readonly keepCompleted: boolean

  constructor(backend: PortBackend, options: PortRunStoreOptions = {}) {
    this.backend = backend
    if (options.dbName !== undefined) this.dbName = options.dbName
    this.keepCompleted = options.keepCompleted ?? false
  }

  private async put(snapshot: RunSnapshot): Promise<void> {
    // JSON, always: the ports hold JSON, and a tool's output can hold what a clone cannot.
    const json = jsonSafe(snapshot)
    const key = keyOf(snapshot.runId)
    await this.backend.call('runs.save', {
      runId: key.id,
      sessionId:
        typeof json.sessionId === 'string' && json.sessionId !== ''
          ? keyOf(json.sessionId).id
          : null,
      status: typeof json.status === 'string' ? json.status : 'unknown',
      resumable: canResume(json),
      snapshot: json,
      ...(key.legacyKey === undefined ? {} : { legacyKey: key.legacyKey }),
    })
    announce(this.dbName, 'runs', 'put', snapshot.runId)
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

  async loadRun(runId: string): Promise<RunSnapshot | null> {
    const run = asObject(await this.backend.call('runs.get', { runId: keyOf(runId).id }))
    return (asObject(run?.snapshot) as RunSnapshot | null) ?? null
  }

  /**
   * Runs that can still be resumed (`canResume`), newest start first (`startedAt`; runs that
   * started at the same time by id). `sessionId` narrows to one conversation.
   */
  async resumable(sessionId?: string): Promise<RunSnapshot[]> {
    // A run of no session ("" is none: `put`) is not found by the backend's session filter.
    const narrow = sessionId !== undefined && sessionId !== ''
    const briefs = await readAllPages(this.backend, 'runs.listInterrupted', {
      ...(narrow ? { sessionId: keyOf(sessionId).id } : {}),
    })
    const out: RunSnapshot[] = []
    for (const brief of briefs) {
      if (typeof brief.runId !== 'string') continue
      const run = asObject(await this.backend.call('runs.get', { runId: brief.runId }))
      const snapshot = asObject(run?.snapshot) as RunSnapshot | null
      // Gone since it was listed (another tab completed it), or not what was listed.
      if (snapshot === null || !canResume(snapshot)) continue
      if (sessionId !== undefined && snapshot.sessionId !== sessionId) continue
      out.push(snapshot)
    }
    return out.sort(
      (a, b) => b.startedAt - a.startedAt || (a.runId < b.runId ? -1 : a.runId > b.runId ? 1 : 0),
    )
  }

  /** The most recent run that can be resumed - what to offer after a reload. */
  async latestResumable(sessionId?: string): Promise<RunSnapshot | undefined> {
    return (await this.resumable(sessionId))[0]
  }

  async delete(runId: string): Promise<void> {
    await this.backend.call('runs.delete', { runId: keyOf(runId).id })
    announce(this.dbName, 'runs', 'delete', runId)
  }
}
