// One pipeline run in its Durable Object: `RunCore` is the run's SINGLE WRITER - its record, its
// node visits, its event log, its agents' snapshots and call journals. The Workflow instance of an
// attempt (workflow.ts) asks it what to do and tells it what happened; the HTTP API reads it and
// asks it to cancel or retry. Pure but for the storage and the clock it is given: no
// `cloudflare:*`, so the unit tests drive it over node:sqlite.
//
// Attempts. A run is executed by one Workflow instance per ATTEMPT (`run-<id>-<attempt>`). The
// first attempt runs the graph; when it failed at a node, a retry starts attempt + 1, which runs
// the engine again from the top - it is deterministic, so it asks for the same visits in the same
// order - and every visit already done is answered from its record here (not run again), the
// failed one resumes its agent from the call journal (a model call or a tool call that was made is
// not made again), the rest run. Everything an older attempt sends is refused (`stale`).
//
// Fences. A visit's agent writes its snapshots and journal under a TOKEN (the visit's attempt
// count, raised by every `visitBegin`): a write under an older token is refused, so a step that
// timed out and was retried cannot write next to its successor.
import type { IJournalEntry, IRunSnapshot } from '@dudko.dev/agent'
import type { IStorage, SqlValue } from './sql.ts'
import { HUMAN_LIMITS, humanOutcomeOf, type IHumanAnswer, type IHumanSpec } from './human.ts'

export type RunStatus = 'queued' | 'running' | 'cancelling' | 'done' | 'failed' | 'cancelled'
export type VisitStatus = 'running' | 'done' | 'failed' | 'stopped' | 'pending' | 'waiting'

// Who started a run: the API (a person with the operator token) or one of the executor's triggers.
// A trigger's run carries its name only - never a token of any kind.
export type RunOrigin = { kind: 'api' } | { kind: 'schedule' | 'webhook' | 'file'; trigger: string }

export interface IUsageView {
  inputTokens: number
  outputTokens: number
  totalTokens: number
}

export interface IRunRecord {
  runId: string
  pipeline: string
  version: number
  input: string
  status: RunStatus
  attempt: number
  createdAt: number
  updatedAt: number
  endedAt?: number
  text?: string
  usage?: IUsageView
  runs?: number
  stoppedBy?: string
  error?: string
  failedNode?: { nodeId: string; visit: number }
  origin?: RunOrigin
  // Human steps waiting for an answer now (absent: none).
  waiting?: number
}

export interface IVisitView {
  nodeId: string
  visit: number
  status: VisitStatus
  from: string[]
  attempts: number
  startedAt?: number
  endedAt?: number
  text?: string
  route?: string
  usage?: IUsageView
  error?: string
}

export type HumanStatus = 'waiting' | 'answered' | 'timeout' | 'cancelled'

export interface IHumanView {
  nodeId: string
  visit: number
  status: HumanStatus
  spec: IHumanSpec
  // What the person is shown of the step's input.
  context: string
  askedAt: number
  deadline: number
  answeredAt?: number
  decision?: 'approve' | 'reject'
}

export interface IFileView {
  name: string
  type: string
  size: number
  sha256: string
}

export interface IRunView {
  run: IRunRecord
  visits: IVisitView[]
  human: IHumanView[]
  files: IFileView[]
  // The last event's number: a stream opened after this view starts from it.
  lastSeq: number
}

export interface IEventRow {
  seq: number
  at: number
  event: Record<string, unknown>
}

export interface IVisitOutput {
  text: string
  route?: string
  usage?: IUsageView
}

export type VisitBegin =
  | { kind: 'done'; output: IVisitOutput }
  | { kind: 'stop' }
  | { kind: 'stale' }
  | { kind: 'run'; runId: string; resume: boolean; token: number }

export type VisitEnd =
  ({ status: 'done' } & IVisitOutput) | { status: 'stopped' } | { status: 'error'; error: string }

export type RunOutcome =
  | { status: 'done'; text: string; usage: IUsageView; runs: number; stoppedBy?: string }
  | { status: 'failed'; error: string; failedNode?: { nodeId: string; visit: number } }
  | { status: 'cancelled' }

export type Refusal = 'not_found' | 'exists' | 'conflict'
export type Result<T> = { ok: true; value: T } | { ok: false; error: Refusal; message: string }

// One event at most this long (JSON); a longer one keeps its type and ids only.
export const EVENT_MAX_CHARS = 64 * 1024
// A node's answer kept at most this long (a row holds 2 MB).
export const OUTPUT_MAX_CHARS = 500_000

const TERMINAL: RunStatus[] = ['done', 'failed', 'cancelled']

export const canonicalJson = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v as Record<string, unknown>)
            .sort()
            .map((k) => [k, (v as Record<string, unknown>)[k]]),
        )
      : v,
  )

// A node agent's event, kept small: the streaming deltas are dropped (the answer arrives whole
// in `pipeline.node.finished`), and an event too long keeps only its type and ids.
export const keptEvent = (event: Record<string, unknown>): Record<string, unknown> | undefined => {
  const type = String(event.type ?? '')
  if (/delta$/i.test(type) || type === 'log') return undefined
  const json = JSON.stringify(event)
  if (json.length <= EVENT_MAX_CHARS) return event
  return {
    type,
    truncated: true,
    ...(event.nodeId !== undefined ? { nodeId: event.nodeId } : {}),
    ...(event.visit !== undefined ? { visit: event.visit } : {}),
    ...(event.stepId !== undefined ? { stepId: event.stepId } : {}),
  }
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS visits (
     node_id TEXT NOT NULL, visit INTEGER NOT NULL, status TEXT NOT NULL, from_json TEXT NOT NULL,
     attempts INTEGER NOT NULL, run_id TEXT, run_no INTEGER NOT NULL, started_at INTEGER,
     ended_at INTEGER, output TEXT, error TEXT, PRIMARY KEY (node_id, visit))`,
  `CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, json TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS engine (attempt INTEGER NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (attempt, n))`,
  `CREATE TABLE IF NOT EXISTS snapshots (run_id TEXT PRIMARY KEY, json TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS journal (run_id TEXT NOT NULL, n INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY (run_id, n))`,
]
// Added with the triggers and the human step (an object made before them gets them on first use).
const SCHEMA_2 = [
  `CREATE TABLE IF NOT EXISTS human (node_id TEXT NOT NULL, visit INTEGER NOT NULL,
     status TEXT NOT NULL, spec TEXT NOT NULL, routes TEXT NOT NULL, context TEXT NOT NULL,
     asked_at INTEGER NOT NULL, deadline INTEGER NOT NULL, answer TEXT, answered_at INTEGER,
     PRIMARY KEY (node_id, visit))`,
  `CREATE TABLE IF NOT EXISTS files (name TEXT PRIMARY KEY, type TEXT NOT NULL, size INTEGER NOT NULL,
     sha256 TEXT NOT NULL, data TEXT NOT NULL)`,
]

// A run's files (the trigger's upload) and how much a read hands back at once.
export const RUN_FILES_MAX = 1
export const FILE_READ_MAX_CHARS = 32_000

interface IHumanRow {
  node_id: string
  visit: number
  status: HumanStatus
  spec: string
  routes: string
  context: string
  asked_at: number
  deadline: number
  answer: string | null
  answered_at: number | null
}

export type HumanPark =
  | { kind: 'done'; output: IVisitOutput }
  | { kind: 'stop' }
  | { kind: 'stale' }
  | { kind: 'wait'; waitMs: number }

export type HumanResolve =
  | { kind: 'done'; output: IVisitOutput }
  | { kind: 'fail'; error: string }
  | { kind: 'stop' }
  | { kind: 'stale' }
  | { kind: 'wait'; waitMs: number }

export interface IHumanParkInit {
  spec: IHumanSpec
  routes: string[]
  context: string
}

interface IVisitRow {
  node_id: string
  visit: number
  status: VisitStatus
  from_json: string
  attempts: number
  run_id: string | null
  run_no: number
  started_at: number | null
  ended_at: number | null
  output: string | null
  error: string | null
}

export interface IRunInit {
  runId: string
  origin?: RunOrigin
  pipeline: string
  version: number
  input: string
  // The engine's definition, as the run will execute it (a copy: a later version changes nothing).
  definition: unknown
}

export class RunCore {
  private readonly storage: IStorage
  private readonly now: () => number
  private hasTables: boolean | undefined
  // Called after a change was committed: the new event rows, the record if it changed.
  onChange: ((rows: IEventRow[], record?: IRunRecord) => void) | undefined

  constructor(storage: IStorage, now: () => number = Date.now) {
    this.storage = storage
    this.now = now
  }

  private get sql() {
    return this.storage.sql
  }

  // Tables exist only once `create` made them: no storage for a made-up id.
  tables(): boolean {
    if (this.hasTables === undefined) {
      this.hasTables =
        this.sql
          .exec<{ n: number }>(`SELECT count(*) AS n FROM sqlite_master WHERE name = 'meta'`)
          .one().n > 0
      if (this.hasTables) for (const s of SCHEMA_2) this.sql.exec(s)
    }
    return this.hasTables
  }

  private meta<T>(k: string): T | undefined {
    if (!this.tables()) return undefined
    const r = this.sql.exec<{ v: string }>('SELECT v FROM meta WHERE k = ?', k).toArray()[0]
    return r ? (JSON.parse(r.v) as T) : undefined
  }

  private setMeta(k: string, v: unknown): void {
    this.sql.exec(
      'INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v',
      k,
      JSON.stringify(v),
    )
  }

  record(): IRunRecord | undefined {
    return this.tables() ? this.meta<IRunRecord>('run') : undefined
  }

  // A transition: one transaction; the event rows it wrote and the record (if it changed) go to
  // `onChange` after it committed.
  private tx<T>(fn: (emit: (e: Record<string, unknown>) => void) => T): T {
    const rows: IEventRow[] = []
    let before: string | undefined
    const out = this.storage.transactionSync(() => {
      before = JSON.stringify(this.meta('run') ?? null)
      return fn((event) => {
        const at = this.now()
        const json = JSON.stringify(event)
        const seq = Number(
          this.sql
            .exec<{
              seq: number
            }>('INSERT INTO events (at, json) VALUES (?, ?) RETURNING seq', at, json)
            .one().seq,
        )
        rows.push({ seq, at, event })
      })
    })
    const after = this.tables() ? this.meta<IRunRecord>('run') : undefined
    const changed = after && JSON.stringify(after) !== before ? after : undefined
    if (rows.length || changed) this.onChange?.(rows, changed)
    return out
  }

  private save(run: IRunRecord): void {
    run.updatedAt = this.now()
    this.setMeta('run', run)
  }

  create(init: IRunInit): Result<IRunRecord> {
    if (!this.tables()) {
      for (const s of [...SCHEMA, ...SCHEMA_2]) this.sql.exec(s)
      this.hasTables = true
    }
    return this.tx((emit) => {
      const there = this.meta<IRunRecord>('run')
      if (there) {
        return there.pipeline === init.pipeline && there.version === init.version
          ? { ok: true as const, value: there }
          : { ok: false as const, error: 'exists' as const, message: 'the run id is taken' }
      }
      const at = this.now()
      const run: IRunRecord = {
        runId: init.runId,
        pipeline: init.pipeline,
        version: init.version,
        input: init.input,
        status: 'queued',
        attempt: 1,
        createdAt: at,
        updatedAt: at,
        origin: init.origin ?? { kind: 'api' },
      }
      this.setMeta('run', run)
      this.setMeta('definition', init.definition)
      this.setMeta('effective', [])
      this.setMeta('diverged', null)
      emit({
        type: 'run.created',
        pipeline: init.pipeline,
        version: init.version,
        input: init.input,
        origin: run.origin,
      })
      return { ok: true as const, value: run }
    })
  }

  view(): IRunView | undefined {
    const run = this.record()
    if (!run) return undefined
    const visits = this.sql
      .exec<IVisitRow>('SELECT * FROM visits ORDER BY started_at, node_id, visit')
      .toArray()
      .map(visitView)
    const last = this.sql.exec<{ s: number | null }>('SELECT max(seq) AS s FROM events').one().s
    const human = this.sql
      .exec<IHumanRow>('SELECT * FROM human ORDER BY asked_at, node_id, visit')
      .toArray()
      .map(humanView)
    return { run, visits, human, files: this.files(), lastSeq: Number(last ?? 0) }
  }

  // ── The run's files (a file trigger's upload) ───────────────────────────────

  // Only while the run is queued (its attempt not started): a run's workspace is what it began with.
  putFile(file: IFileView & { base64: string }): Result<IFileView> {
    return this.storage.transactionSync(() => {
      const run = this.record()
      if (!run) return { ok: false, error: 'not_found', message: 'no such run' }
      if (run.status !== 'queued') {
        return { ok: false, error: 'conflict', message: 'a file is added before the run starts' }
      }
      const n = this.sql.exec<{ n: number }>('SELECT count(*) AS n FROM files').one().n
      const there = this.sql
        .exec<{ name: string }>('SELECT name FROM files WHERE name = ?', file.name)
        .toArray()[0]
      if (!there && Number(n) >= RUN_FILES_MAX) {
        return { ok: false, error: 'conflict', message: `at most ${RUN_FILES_MAX} file per run` }
      }
      this.sql.exec(
        'INSERT INTO files (name, type, size, sha256, data) VALUES (?, ?, ?, ?, ?) ON CONFLICT(name) DO NOTHING',
        file.name,
        file.type,
        file.size,
        file.sha256,
        file.base64,
      )
      const { base64: _data, ...view } = file
      void _data
      return { ok: true, value: view }
    })
  }

  files(): IFileView[] {
    if (!this.tables()) return []
    return this.sql
      .exec<IFileView>('SELECT name, type, size, sha256 FROM files ORDER BY name')
      .toArray()
      .map((f) => ({ name: f.name, type: f.type, size: Number(f.size), sha256: f.sha256 }))
  }

  // A part of a file: text from `offset` (characters), at most FILE_READ_MAX_CHARS; a file that is
  // not UTF-8 text is described, not handed out.
  readFile(
    name: string,
    offset = 0,
  ):
    | {
        ok: true
        name: string
        type: string
        size: number
        text?: string
        binary?: true
        offset: number
        more: boolean
      }
    | { ok: false; message: string } {
    if (!this.tables()) return { ok: false, message: 'no such file' }
    const r = this.sql
      .exec<{ type: string; size: number; data: string }>(
        'SELECT type, size, data FROM files WHERE name = ?',
        name,
      )
      .toArray()[0]
    if (!r) return { ok: false, message: 'no such file' }
    const bytes = Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0))
    let text: string
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes)
    } catch {
      return {
        ok: true,
        name,
        type: r.type,
        size: Number(r.size),
        binary: true,
        offset: 0,
        more: false,
      }
    }
    const from = Math.max(0, Math.min(Math.floor(offset), text.length))
    const part = text.slice(from, from + FILE_READ_MAX_CHARS)
    return {
      ok: true,
      name,
      type: r.type,
      size: Number(r.size),
      text: part,
      offset: from,
      more: from + part.length < text.length,
    }
  }

  events(after: number, limit = 500): IEventRow[] {
    if (!this.tables()) return []
    return this.sql
      .exec<{ seq: number; at: number; json: string }>(
        'SELECT seq, at, json FROM events WHERE seq > ? ORDER BY seq LIMIT ?',
        after,
        limit,
      )
      .toArray()
      .map((r) => ({ seq: Number(r.seq), at: Number(r.at), event: JSON.parse(r.json) }))
  }

  // ── The attempt's Workflow instance ─────────────────────────────────────────

  // What an attempt runs: the definition and the request. `stale` for an attempt that is not the
  // run's current one, or a run that is over.
  load(
    attempt: number,
  ): { ok: true; definition: unknown; input: string; pipeline: string } | { ok: false } {
    return this.tx((emit) => {
      const run = this.meta<IRunRecord>('run')
      if (!run || run.attempt !== attempt || TERMINAL.includes(run.status)) return { ok: false }
      if (run.status === 'queued') {
        run.status = 'running'
        this.save(run)
        emit({ type: 'run.started', attempt })
      }
      return {
        ok: true,
        definition: this.meta('definition'),
        input: run.input,
        pipeline: run.pipeline,
      }
    })
  }

  // Whether the attempt must stop (a cancel, or a newer attempt).
  shouldStop(attempt: number): boolean {
    const run = this.record()
    return !run || run.attempt !== attempt || run.status !== 'running'
  }

  // The engine's events of an attempt, numbered from 0 by the attempt (each write sends all it has
  // so far: a replay of the Workflow writes them again and they are written once). A retry's
  // engine asks for the same visits as the attempt before it, so it emits the same events up to the
  // visit it retries: those are not written twice - an event is new from the first one that
  // differs from the log (`effective`) on.
  writeEngineEvents(attempt: number, events: Record<string, unknown>[]): boolean {
    return this.tx((emit) => {
      const run = this.meta<IRunRecord>('run')
      if (!run || run.attempt !== attempt) return false
      const effective = this.meta<string[]>('effective') ?? []
      let diverged = this.meta<number | null>('diverged') ?? null
      let changed = false
      events.forEach((event, n) => {
        const fresh = this.sql.exec(
          'INSERT OR IGNORE INTO engine (attempt, n) VALUES (?, ?)',
          attempt,
          n,
        ).rowsWritten
        if (!fresh) return
        const c = canonicalJson(event)
        if (diverged === null && n < effective.length && effective[n] === c) return
        if (diverged === null) {
          diverged = n
          effective.length = n
        }
        effective.push(c)
        changed = true
        emit(event)
      })
      if (changed) {
        this.setMeta('effective', effective)
        this.setMeta('diverged', diverged)
      }
      return true
    })
  }

  visitBegin(attempt: number, nodeId: string, visit: number, from: string[]): VisitBegin {
    return this.tx(() => {
      const run = this.meta<IRunRecord>('run')
      if (!run || run.attempt !== attempt) return { kind: 'stale' as const }
      const row = this.visitRow(nodeId, visit)
      if (row?.status === 'done') {
        return { kind: 'done' as const, output: JSON.parse(row.output ?? '{}') as IVisitOutput }
      }
      if (run.status !== 'running') return { kind: 'stop' as const }
      const at = this.now()
      if (!row) {
        const runId = runIdOf(run.runId, nodeId, visit, 1)
        this.sql.exec(
          `INSERT INTO visits (node_id, visit, status, from_json, attempts, run_id, run_no, started_at)
           VALUES (?, ?, 'running', ?, 1, ?, 1, ?)`,
          nodeId,
          visit,
          JSON.stringify(from),
          runId,
          at,
        )
        return { kind: 'run' as const, runId, resume: false, token: 1 }
      }
      // Seen before (a retried step, a retried run): resume its agent if it has a plan on record;
      // else (it never planned, or it completed but its answer was not recorded) a new run.
      const snap = row.run_id ? this.snapshotOf(row.run_id) : undefined
      const resume = Boolean(snap?.plan) && snap?.status !== 'complete'
      const runNo = resume ? row.run_no : row.run_no + 1
      const runId = resume ? (row.run_id as string) : runIdOf(run.runId, nodeId, visit, runNo)
      const token = row.attempts + 1
      this.sql.exec(
        `UPDATE visits SET status = 'running', attempts = ?, run_id = ?, run_no = ?, started_at = ?,
           ended_at = NULL, error = NULL WHERE node_id = ? AND visit = ?`,
        token,
        runId,
        runNo,
        at,
        nodeId,
        visit,
      )
      return { kind: 'run' as const, runId, resume, token }
    })
  }

  visitEnd(attempt: number, nodeId: string, visit: number, token: number, end: VisitEnd): boolean {
    return this.tx(() => {
      const run = this.meta<IRunRecord>('run')
      const row = this.visitRow(nodeId, visit)
      if (!run || run.attempt !== attempt || !row || row.attempts !== token) return false
      if (row.status === 'done') return true
      const at = this.now()
      if (end.status === 'done') {
        const output: IVisitOutput = {
          text: end.text.slice(0, OUTPUT_MAX_CHARS),
          ...(end.route !== undefined ? { route: end.route } : {}),
          ...(end.usage ? { usage: end.usage } : {}),
        }
        this.sql.exec(
          `UPDATE visits SET status = 'done', ended_at = ?, output = ?, error = NULL WHERE node_id = ? AND visit = ?`,
          at,
          JSON.stringify(output),
          nodeId,
          visit,
        )
      } else {
        this.sql.exec(
          `UPDATE visits SET status = ?, ended_at = ?, error = ? WHERE node_id = ? AND visit = ?`,
          end.status === 'stopped' ? 'stopped' : 'failed',
          at,
          end.status === 'error' ? end.error.slice(0, 2000) : null,
          nodeId,
          visit,
        )
      }
      return true
    })
  }

  // The attempt gave up on a visit (its step failed every time): no token, the attempt's word.
  visitFailed(attempt: number, nodeId: string, visit: number, error: string): boolean {
    return this.tx(() => {
      const run = this.meta<IRunRecord>('run')
      const row = this.visitRow(nodeId, visit)
      if (!run || run.attempt !== attempt || !row || row.status === 'done') return false
      this.sql.exec(
        `UPDATE visits SET status = 'failed', ended_at = ?, error = ? WHERE node_id = ? AND visit = ?`,
        this.now(),
        error.slice(0, 2000),
        nodeId,
        visit,
      )
      return true
    })
  }

  // A node agent's events, under its visit's token.
  appendNodeEvents(
    attempt: number,
    nodeId: string,
    visit: number,
    token: number,
    events: Record<string, unknown>[],
  ): boolean {
    return this.tx((emit) => {
      const run = this.meta<IRunRecord>('run')
      const row = this.visitRow(nodeId, visit)
      if (!run || run.attempt !== attempt || !row || row.attempts !== token) return false
      for (const e of events) {
        const kept = keptEvent({ ...e, nodeId, visit })
        if (kept) emit(kept)
      }
      return true
    })
  }

  finish(attempt: number, outcome: RunOutcome): boolean {
    return this.tx((emit) => {
      const run = this.meta<IRunRecord>('run')
      if (!run || run.attempt !== attempt || TERMINAL.includes(run.status)) return false
      const at = this.now()
      // A cancel asked for while the graph finished: the run is what it came to.
      run.status = outcome.status
      run.endedAt = at
      delete run.error
      delete run.failedNode
      if (outcome.status === 'done') {
        run.text = outcome.text.slice(0, OUTPUT_MAX_CHARS)
        run.usage = outcome.usage
        run.runs = outcome.runs
        if (outcome.stoppedBy) run.stoppedBy = outcome.stoppedBy
      } else if (outcome.status === 'failed') {
        run.error = outcome.error.slice(0, 2000)
        if (outcome.failedNode) run.failedNode = outcome.failedNode
      }
      this.save(run)
      emit({
        type: 'run.finished',
        attempt,
        status: run.status,
        ...(run.text !== undefined && outcome.status === 'done' ? { text: run.text } : {}),
        ...(run.usage && outcome.status === 'done' ? { usage: run.usage } : {}),
        ...(run.stoppedBy ? { stoppedBy: run.stoppedBy } : {}),
        ...(run.error ? { error: run.error } : {}),
        ...(run.failedNode ? { failedNode: run.failedNode } : {}),
      })
      return true
    })
  }

  // ── The operator ────────────────────────────────────────────────────────────

  // Cancel: a running attempt is told to stop (it ends `cancelled` once its visits stopped); a
  // queued or failed run is cancelled at once. An ended run answers conflict.
  cancel(): Result<IRunRecord> {
    return this.tx((emit) => {
      const run = this.meta<IRunRecord>('run')
      if (!run) return { ok: false, error: 'not_found', message: 'no such run' }
      if (run.status === 'done' || run.status === 'cancelled') {
        return { ok: false, error: 'conflict', message: `the run is ${run.status}` }
      }
      if (run.status === 'cancelling') return { ok: true, value: run }
      if (run.status === 'running') {
        run.status = 'cancelling'
        this.save(run)
        emit({ type: 'run.cancelling' })
        return { ok: true, value: run }
      }
      run.status = 'cancelled'
      run.endedAt = this.now()
      this.save(run)
      emit({ type: 'run.finished', attempt: run.attempt, status: 'cancelled' })
      return { ok: true, value: run }
    })
  }

  // A running attempt that saw the cancel ends here (the Workflow's outcome step).
  cancelled(attempt: number): boolean {
    return this.finish(attempt, { status: 'cancelled' })
  }

  // Retry the node a failed run failed at: the next attempt, which replays the graph (see the
  // header). Only that node, only of a failed run.
  retry(nodeId: string): Result<IRunRecord> {
    return this.tx((emit) => {
      const run = this.meta<IRunRecord>('run')
      if (!run) return { ok: false, error: 'not_found', message: 'no such run' }
      if (run.status !== 'failed') {
        return {
          ok: false,
          error: 'conflict',
          message: `only a failed run is retried (it is ${run.status})`,
        }
      }
      if (!run.failedNode || run.failedNode.nodeId !== nodeId) {
        return {
          ok: false,
          error: 'conflict',
          message: run.failedNode
            ? `the run failed at node "${run.failedNode.nodeId}", not "${nodeId}"`
            : 'the run did not fail at a node: start a new run',
        }
      }
      const { visit } = run.failedNode
      // The log the next attempt's engine is compared with: up to the retried visit's start.
      const effective = this.meta<string[]>('effective') ?? []
      const started = effective.findIndex((c) => {
        const e = JSON.parse(c) as Record<string, unknown>
        return e.type === 'pipeline.node.started' && e.nodeId === nodeId && e.visit === visit
      })
      this.setMeta('effective', started >= 0 ? effective.slice(0, started) : effective)
      this.setMeta('diverged', null)
      this.sql.exec(
        `UPDATE visits SET status = 'pending', error = NULL, ended_at = NULL WHERE node_id = ? AND visit = ?`,
        nodeId,
        visit,
      )
      run.attempt += 1
      // Queued until the new attempt's Workflow loads it: a cancel before then ends it at once,
      // and a start that failed (`startFailed`) puts it back as failed at the same node.
      run.status = 'queued'
      this.setMeta('retrying', { attempt: run.attempt, nodeId, visit, error: run.error ?? '' })
      delete run.error
      delete run.failedNode
      delete run.endedAt
      this.save(run)
      emit({ type: 'run.retried', attempt: run.attempt, nodeId, visit })
      return { ok: true, value: run }
    })
  }

  // The attempt's Workflow could not be started (the API's `startAttempt` threw): a run that no
  // worker took must not stay queued. A first attempt ends failed (start a new run); a retry is put
  // back as it was - failed at the same node - so it can be retried again. Only while the attempt
  // is still queued: once its Workflow loaded it, the worker owns the run.
  startFailed(attempt: number, error: string): Result<IRunRecord> {
    return this.tx((emit) => {
      const run = this.meta<IRunRecord>('run')
      if (!run) return { ok: false, error: 'not_found', message: 'no such run' }
      if (run.attempt !== attempt || run.status !== 'queued') {
        return { ok: false, error: 'conflict', message: `the run is ${run.status}` }
      }
      const retrying = this.meta<{ attempt: number; nodeId: string; visit: number }>('retrying')
      run.status = 'failed'
      run.endedAt = this.now()
      run.error = error.slice(0, 2000)
      if (retrying && retrying.attempt === attempt) {
        run.failedNode = { nodeId: retrying.nodeId, visit: retrying.visit }
        this.sql.exec(
          `UPDATE visits SET status = 'failed', error = ?, ended_at = ? WHERE node_id = ? AND visit = ? AND status = 'pending'`,
          run.error,
          run.endedAt,
          retrying.nodeId,
          retrying.visit,
        )
      }
      this.setMeta('retrying', null)
      this.save(run)
      emit({
        type: 'run.finished',
        attempt,
        status: 'failed',
        error: run.error,
        ...(run.failedNode ? { failedNode: run.failedNode } : {}),
      })
      return { ok: true, value: run }
    })
  }

  // ── The human step (human.ts): park, answer, resolve ─────────────────────────

  private humanRow(nodeId: string, visit: number): IHumanRow | undefined {
    return this.sql
      .exec<IHumanRow>('SELECT * FROM human WHERE node_id = ? AND visit = ?', nodeId, visit)
      .toArray()[0]
  }

  // The record's count of steps waiting for a person (what the listings show).
  private countWaiting(run: IRunRecord): void {
    const n = Number(
      this.sql.exec<{ n: number }>(`SELECT count(*) AS n FROM human WHERE status = 'waiting'`).one()
        .n,
    )
    if (n) run.waiting = n
    else delete run.waiting
  }

  // The attempt reached a human step: the visit waits for a person until `deadline`. A visit done
  // (a retry's replay) is answered from its record; a step already waiting (a retried report)
  // keeps its deadline; a failed one (a timeout that failed the run, then a retry) asks again.
  humanPark(
    attempt: number,
    nodeId: string,
    visit: number,
    from: string[],
    init: IHumanParkInit,
  ): HumanPark {
    return this.tx((emit) => {
      const run = this.meta<IRunRecord>('run')
      if (!run || run.attempt !== attempt) return { kind: 'stale' as const }
      const row = this.visitRow(nodeId, visit)
      if (row?.status === 'done') {
        return { kind: 'done' as const, output: JSON.parse(row.output ?? '{}') as IVisitOutput }
      }
      if (run.status !== 'running') return { kind: 'stop' as const }
      const at = this.now()
      const asked = this.humanRow(nodeId, visit)
      if (
        asked?.status === 'waiting' ||
        (asked?.status === 'answered' && row?.status === 'waiting')
      ) {
        return { kind: 'wait' as const, waitMs: Math.max(0, Number(asked.deadline) - at) }
      }
      const deadline = at + init.spec.timeoutMinutes * 60_000
      const context = init.context.slice(0, HUMAN_LIMITS.contextChars)
      if (!row) {
        this.sql.exec(
          `INSERT INTO visits (node_id, visit, status, from_json, attempts, run_id, run_no, started_at)
           VALUES (?, ?, 'waiting', ?, 1, NULL, 0, ?)`,
          nodeId,
          visit,
          JSON.stringify(from),
          at,
        )
      } else {
        this.sql.exec(
          `UPDATE visits SET status = 'waiting', attempts = attempts + 1, started_at = ?, ended_at = NULL,
             error = NULL WHERE node_id = ? AND visit = ?`,
          at,
          nodeId,
          visit,
        )
      }
      this.sql.exec(
        `INSERT INTO human (node_id, visit, status, spec, routes, context, asked_at, deadline)
         VALUES (?, ?, 'waiting', ?, ?, ?, ?, ?)
         ON CONFLICT(node_id, visit) DO UPDATE SET status = 'waiting', spec = excluded.spec,
           routes = excluded.routes, context = excluded.context, asked_at = excluded.asked_at,
           deadline = excluded.deadline, answer = NULL, answered_at = NULL`,
        nodeId,
        visit,
        JSON.stringify(init.spec),
        JSON.stringify(init.routes),
        context,
        at,
        deadline,
      )
      this.countWaiting(run)
      this.save(run)
      emit({
        type: 'human.waiting',
        nodeId,
        visit,
        kind: init.spec.kind,
        prompt: init.spec.prompt,
        deadline,
      })
      return { kind: 'wait' as const, waitMs: deadline - at }
    })
  }

  // A person's answer (the API, with the operator token; human.ts checked it). Recorded once: the
  // step's Workflow is woken by an event and reads it from here (`humanResolve`).
  humanAnswer(
    nodeId: string,
    visit: number,
    answer: IHumanAnswer,
  ): Result<{ run: IRunRecord; attempt: number }> {
    return this.tx((emit) => {
      const run = this.meta<IRunRecord>('run')
      if (!run) return { ok: false, error: 'not_found', message: 'no such run' }
      const row = this.tables() ? this.humanRow(nodeId, visit) : undefined
      if (!row) return { ok: false, error: 'not_found', message: 'no such human step' }
      if (row.status !== 'waiting') {
        return { ok: false, error: 'conflict', message: `the step is ${row.status}` }
      }
      if (run.status !== 'running') {
        return { ok: false, error: 'conflict', message: `the run is ${run.status}` }
      }
      const at = this.now()
      this.sql.exec(
        `UPDATE human SET status = 'answered', answer = ?, answered_at = ? WHERE node_id = ? AND visit = ?`,
        JSON.stringify(answer),
        at,
        nodeId,
        visit,
      )
      this.countWaiting(run)
      this.save(run)
      emit({ type: 'human.answered', nodeId, visit, decision: answer.decision })
      return { ok: true, value: { run, attempt: run.attempt } }
    })
  }

  // The waiting step's Workflow woke (an answer, a cancel, its timeout): what the step comes to.
  // The object's clock decides the timeout: woken early with no answer, it waits again.
  humanResolve(attempt: number, nodeId: string, visit: number): HumanResolve {
    return this.tx((emit) => {
      const run = this.meta<IRunRecord>('run')
      if (!run || run.attempt !== attempt) return { kind: 'stale' as const }
      const row = this.visitRow(nodeId, visit)
      const h = this.humanRow(nodeId, visit)
      if (!row || !h) return { kind: 'stale' as const }
      if (row.status === 'done') {
        return { kind: 'done' as const, output: JSON.parse(row.output ?? '{}') as IVisitOutput }
      }
      const at = this.now()
      if (run.status !== 'running') {
        this.sql.exec(
          `UPDATE human SET status = 'cancelled' WHERE node_id = ? AND visit = ? AND status = 'waiting'`,
          nodeId,
          visit,
        )
        this.sql.exec(
          `UPDATE visits SET status = 'stopped', ended_at = ? WHERE node_id = ? AND visit = ?`,
          at,
          nodeId,
          visit,
        )
        this.countWaiting(run)
        this.save(run)
        return { kind: 'stop' as const }
      }
      let answer: IHumanAnswer | undefined
      if (h.status === 'answered') answer = JSON.parse(h.answer ?? '{}') as IHumanAnswer
      else if (at < Number(h.deadline)) {
        return { kind: 'wait' as const, waitMs: Number(h.deadline) - at }
      } else {
        this.sql.exec(
          `UPDATE human SET status = 'timeout', answered_at = ? WHERE node_id = ? AND visit = ?`,
          at,
          nodeId,
          visit,
        )
        emit({ type: 'human.timeout', nodeId, visit })
      }
      const spec = JSON.parse(h.spec) as IHumanSpec
      const out = humanOutcomeOf(spec, JSON.parse(h.routes) as string[], h.context, answer)
      if (out.kind === 'fail') {
        this.sql.exec(
          `UPDATE visits SET status = 'failed', ended_at = ?, error = ? WHERE node_id = ? AND visit = ?`,
          at,
          out.error.slice(0, 2000),
          nodeId,
          visit,
        )
      } else {
        const output: IVisitOutput = {
          text: out.text.slice(0, OUTPUT_MAX_CHARS),
          ...(out.route !== undefined ? { route: out.route } : {}),
        }
        this.sql.exec(
          `UPDATE visits SET status = 'done', ended_at = ?, output = ?, error = NULL WHERE node_id = ? AND visit = ?`,
          at,
          JSON.stringify(output),
          nodeId,
          visit,
        )
      }
      this.countWaiting(run)
      this.save(run)
      return out.kind === 'fail'
        ? { kind: 'fail' as const, error: out.error }
        : {
            kind: 'done' as const,
            output: {
              text: out.text.slice(0, OUTPUT_MAX_CHARS),
              ...(out.route ? { route: out.route } : {}),
            },
          }
    })
  }

  // The steps that wait now (a cancel wakes each).
  waitingHuman(): { nodeId: string; visit: number; attempt: number }[] {
    const run = this.record()
    if (!run) return []
    return this.sql
      .exec<{ node_id: string; visit: number }>(
        `SELECT node_id, visit FROM human WHERE status = 'waiting' OR status = 'answered'`,
      )
      .toArray()
      .filter((r) => this.visitRow(r.node_id, Number(r.visit))?.status === 'waiting')
      .map((r) => ({ nodeId: r.node_id, visit: Number(r.visit), attempt: run.attempt }))
  }

  // ── A visit agent's persistence (the core's IPersistence, fenced by the visit's token) ─────

  private visitOfRun(runId: string): IVisitRow | undefined {
    return this.sql.exec<IVisitRow>('SELECT * FROM visits WHERE run_id = ?', runId).toArray()[0]
  }

  private fenced(runId: string, token: number): boolean {
    const row = this.visitOfRun(runId)
    return !row || row.attempts !== token || row.status !== 'running'
  }

  saveSnapshot(runId: string, token: number, snapshot: IRunSnapshot): boolean {
    return this.storage.transactionSync(() => {
      if (!this.tables() || this.fenced(runId, token)) return false
      this.sql.exec(
        'INSERT INTO snapshots (run_id, json) VALUES (?, ?) ON CONFLICT(run_id) DO UPDATE SET json = excluded.json',
        runId,
        JSON.stringify(snapshot),
      )
      return true
    })
  }

  snapshotOf(runId: string): IRunSnapshot | undefined {
    if (!this.tables()) return undefined
    const r = this.sql
      .exec<{ json: string }>('SELECT json FROM snapshots WHERE run_id = ?', runId)
      .toArray()[0]
    return r ? (JSON.parse(r.json) as IRunSnapshot) : undefined
  }

  journalAppend(runId: string, token: number, entry: IJournalEntry): boolean {
    return this.storage.transactionSync(() => {
      if (!this.tables() || this.fenced(runId, token)) return false
      const n = this.sql
        .exec<{ n: number }>('SELECT count(*) AS n FROM journal WHERE run_id = ?', runId)
        .one().n
      this.sql.exec(
        'INSERT INTO journal (run_id, n, json) VALUES (?, ?, ?)',
        runId,
        Number(n),
        JSON.stringify(entry),
      )
      return true
    })
  }

  journal(runId: string): IJournalEntry[] {
    if (!this.tables()) return []
    return this.sql
      .exec<{ json: string }>('SELECT json FROM journal WHERE run_id = ? ORDER BY n', runId)
      .toArray()
      .map((r) => JSON.parse(r.json) as IJournalEntry)
  }

  private visitRow(nodeId: string, visit: number): IVisitRow | undefined {
    return this.sql
      .exec<IVisitRow>('SELECT * FROM visits WHERE node_id = ? AND visit = ?', nodeId, visit)
      .toArray()[0]
  }
}

// A visit's agent run id: a function of where it runs (`<run>-<node>-<visit>-<n>`), so a retried
// step finds it. The core's rule for run ids: ^[a-zA-Z0-9_-]{1,128}$.
export const runIdOf = (runId: string, nodeId: string, visit: number, n: number): string =>
  `${runId}-${nodeId}-${visit}-${n}`.slice(0, 128)

const visitView = (r: IVisitRow): IVisitView => {
  const out = r.output ? (JSON.parse(r.output) as IVisitOutput) : undefined
  return {
    nodeId: r.node_id,
    visit: Number(r.visit),
    status: r.status,
    from: JSON.parse(r.from_json) as string[],
    attempts: Number(r.attempts),
    ...(r.started_at !== null ? { startedAt: Number(r.started_at) } : {}),
    ...(r.ended_at !== null ? { endedAt: Number(r.ended_at) } : {}),
    ...(out ? { text: out.text } : {}),
    ...(out?.route !== undefined ? { route: out.route } : {}),
    ...(out?.usage ? { usage: out.usage } : {}),
    ...(r.error ? { error: r.error } : {}),
  }
}

const humanView = (r: IHumanRow): IHumanView => {
  const answer = r.answer ? (JSON.parse(r.answer) as IHumanAnswer) : undefined
  return {
    nodeId: r.node_id,
    visit: Number(r.visit),
    status: r.status,
    spec: JSON.parse(r.spec) as IHumanSpec,
    context: r.context,
    askedAt: Number(r.asked_at),
    deadline: Number(r.deadline),
    ...(r.answered_at !== null ? { answeredAt: Number(r.answered_at) } : {}),
    ...(answer ? { decision: answer.decision } : {}),
  }
}

export type { SqlValue }
