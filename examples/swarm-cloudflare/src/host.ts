// Everything the session's Durable Object does, as a plain class: the RPC surface the gateway and
// the steps call (backend.ts, steps.ts' ISessionPort), the event streams it serves, the outbox's
// effects and the alarm's jobs. `durable.ts` is a thin `DurableObject` around it that gives it its
// storage, its alarm and the Workflow bindings; the tests give it node:sqlite and fakes - so what
// runs in workerd is what the unit tests run.
//
//   - the outbox: the effects a transition decided (start a Workflow instance, send one an event),
//     made after its transaction, in the order they were decided, one at a time; the first that
//     fails stops the drain (a later one never overtakes it) and is retried with backoff from the
//     alarm - which is set in the same turn as the transaction, so an object that dies before its
//     drain still makes them. An EVENT is never given up (a lost `resume-k` or `settled` would
//     leave its instance waiting forever and the session "running"): it is retried at the capped
//     backoff until it is delivered - or its instance is over (complete, errored, terminated,
//     gone), when there is nothing left to tell. A START that keeps failing is given up after
//     OUTBOX_MAX_ATTEMPTS and its turn or child FAILS (what Temporal does with a child workflow it
//     cannot start): the session goes on, the client sees why;
//   - the idle timer: the session ends after SESSION_IDLE_TIMEOUT_MS without work (session.ts);
//   - retention: SESSION_RETENTION_DAYS after a session ended, its storage is deleted
//     (`deleteAll`): its id then answers 404, like an id never used;
//   - the watchdog: a turn or a child the object still counts as working whose Workflow instance
//     errored, was terminated or completed without its outcome reaching the object is failed - what
//     Temporal tells a workflow about an activity it gave up on, said here by asking the instance.
//     It runs at an absolute deadline (stored), every watchdogMsOf(TTL) - a chatty client does not
//     postpone it. One whose step has gone silent (no heartbeat, no event for three lease TTLs)
//     while the instance says it is WAITING although the object resumed it (phase k > 0) is sent
//     its `resume-k` again; one the instance still says runs is NUDGED: sent an event nothing waits for (`NUDGE_EVENT`), which
//     wakes an engine that lost the process its step ran in. Cloudflare's own engine restarts such
//     a step by itself, and a nudge is then a no-op; Miniflare's (`wrangler dev`) resumes an
//     instance only when something sends it an event - a dev server killed mid-step would wait
//     forever without it (e2e/crash.test.ts).
import type { IJournalEntry, IRunSnapshot, IUsage } from '@dudko.dev/agent'
import {
  createGatewayHandler,
  errorMessage,
  silentLogger,
  type IAnswer,
  type IApiConfig,
  type IGatewayHandler,
  type ILogger,
  type IParkedRow,
  type IPipelineNodeInput,
  type ISessionBackend,
  type ISessionOptions,
  type ISessionView,
  type IStopRequest,
  type IStreamBatch,
  type IGraphVersion,
  type ITurnModeChoice,
  type IUserMessage,
  type TurnOutcome,
  type AcceptResult,
} from 'swarm-shared'
import { createEventHub, type IEventHub } from './feed.ts'
import {
  resumeEventOf,
  SessionCore,
  turnInstanceOf,
  type ChildOutcome,
  type ChildPhase,
  type Effect,
  type Result,
  type TurnPhase,
  type WorkflowKind,
} from './session.ts'
import type { ISql, IStorage } from './sql.ts'
import type { IBatchLease, StopScope } from './steps.ts'
import {
  appendJournal,
  bindRun,
  eventsAfter,
  fenceRun,
  getMeta,
  latestRunOfTurn,
  leaseAcquire,
  leaseRelease,
  leaseRenew,
  loadJournal,
  loadRun,
  nextAttemptBase,
  setMeta,
  supersedeRun,
  writeSnapshot,
  type IEventRow,
  type IRunBinding,
  type IRunRow,
} from './store.ts'

// How often the watchdog asks the instances of what runs: four lease TTLs (a minute by default),
// at least 5 s.
export const watchdogMsOf = (leaseTtlMs: number): number => Math.max(5000, 4 * leaseTtlMs)
// What wakes an instance whose step went silent (nothing waits for it).
export const NUDGE_EVENT = 'nudge'
// How many times a start is tried before it is given up (and its turn or child failed). An event
// is never given up; it is retried at OUTBOX_MAX_BACKOFF_MS.
export const OUTBOX_MAX_ATTEMPTS = 12
export const OUTBOX_MAX_BACKOFF_MS = 60_000
// Set with every transition that leaves an effect: the alarm that makes it if the drain after the
// transaction never runs (the object died in between). The drain, when it runs, moves it.
export const OUTBOX_GRACE_MS = 2000

// Instance states with nothing left to tell.
const FINAL = new Set(['complete', 'errored', 'terminated'])

// Every method of the host the Worker and the steps call over RPC - and nothing else: an
// allowlist, so a method added to the host is private until it is named here (durable.ts).
export const RPC_METHODS = [
  // the gateway (backend.ts)
  'exists',
  'owner',
  'create',
  'message',
  'answer',
  'answerChild',
  'stop',
  'view',
  'parkedItem',
  'calls',
  // a step (steps.ts: ISessionPort)
  'started',
  'appendEvents',
  'bindRun',
  'latestRunOfTurn',
  'nextAttemptBase',
  'supersedeRun',
  'fenceRun',
  'writeSnapshot',
  'loadRun',
  'appendJournal',
  'loadJournal',
  'leaseAcquire',
  'heartbeat',
  'leaseRelease',
  'turnPhase',
  'turnOutcome',
  'steering',
  'childPhase',
  'childOutcome',
  'childStopping',
  'startNodeVisit',
  'stopNodeVisit',
  'writeStream',
  // an orchestrated turn's graph (the Orchestrator mode)
  'graphVersion',
  'recordGraph',
  'startGraph',
  // SESSION_MODE=auto: a turn's recorded mode choice
  'turnMode',
  'recordTurnMode',
] as const satisfies readonly (keyof SessionHost)[]

export type RpcMethod = (typeof RPC_METHODS)[number]

// What an instance says about itself (a Workflow instance's `status()`).
export type InstanceStatus = { status: string; error?: { message?: string } } | 'not_found'

export interface ISessionHostOptions {
  storage: IStorage
  eventMaxBytes: number
  // The runLease TTL (LEASE_TTL_MS): the watchdog's pace and its patience.
  leaseTtlMs: number
  // Make one effect (a Workflow binding call). Throws to be retried.
  perform: (effect: Effect) => Promise<void>
  // A Workflow instance's status, for the watchdog.
  status?: (kind: WorkflowKind, id: string) => Promise<InstanceStatus>
  // Set (or clear, undefined) the object's alarm.
  setAlarm?: (at: number | undefined) => Promise<void>
  // For the event streams this object serves.
  api?: () => IApiConfig
  log?: ILogger
  now?: () => number
  // Keep a promise running after the call that started it (the object's waitUntil).
  waitUntil?: (p: Promise<unknown>) => void
  // How long an ended session's storage is kept (SESSION_RETENTION_DAYS); 0: kept for good.
  retentionMs?: number
  // Delete everything this object stores (and its alarm).
  deleteAll?: () => Promise<void>
}

export class SessionHost {
  readonly core: SessionCore
  readonly hub: IEventHub
  private readonly storage: IStorage
  private readonly o: ISessionHostOptions
  private readonly now: () => number
  private readonly log: ILogger
  private gateway?: IGatewayHandler
  private draining?: Promise<void>
  private again = false
  // When each working phase was last heard of (a heartbeat, events, its input read). In memory:
  // after a restart of the object a phase counts as heard of when the watchdog first looks.
  private readonly heard = new Map<string, number>()

  constructor(o: ISessionHostOptions) {
    this.o = o
    this.storage = o.storage
    this.now = o.now ?? Date.now
    this.log = o.log ?? silentLogger
    const sql = o.storage.sql
    this.hub = createEventHub((stream, after, limit) => eventsAfter(sql, stream, after, limit))
    this.core = new SessionCore({
      storage: o.storage,
      eventMaxBytes: o.eventMaxBytes,
      now: this.now,
      notify: (streams) => this.hub.notify(streams),
    })
  }

  private get sql(): ISql {
    return this.storage.sql
  }

  // After a transition: set the alarm NOW - in the same turn as the transaction, so the object's
  // storage commits them together and an object that dies before its drain still wakes to make
  // the effects - then make them (in the background of this call).
  private settle<T>(value: T): T {
    const alarm = this.schedule(OUTBOX_GRACE_MS)
    const p = alarm.then(() => this.drain())
    if (this.o.waitUntil) this.o.waitUntil(p)
    else void p
    return value
  }

  // On the object's start: an outbox left with effects (the object died before it set its alarm -
  // or ran a version that did not) gets its alarm.
  recover(): Promise<void> {
    if (!this.core.tables()) return Promise.resolve()
    const n = this.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM outbox').one().n
    return n > 0 ? this.schedule(OUTBOX_GRACE_MS) : Promise.resolve()
  }

  // --- the gateway's calls (backend.ts) -----------------------------------------------------------

  exists(): boolean {
    return this.core.exists()
  }

  owner(): string | undefined {
    return this.core.owner()
  }

  create(
    sessionId: string,
    options: ISessionOptions,
    first?: IUserMessage,
    owner?: string,
  ): Result {
    return this.settle(this.core.create(sessionId, options, first, owner))
  }

  message(message: IUserMessage): Result<AcceptResult> {
    return this.settle(this.core.message(message))
  }

  answer(answer: IAnswer): Result {
    return this.settle(this.core.answer(answer))
  }

  answerChild(workflowId: string, answer: IAnswer): Result {
    return this.settle(this.core.answerChild(workflowId, answer))
  }

  stop(stop: IStopRequest): Result {
    return this.settle(this.core.stop(stop))
  }

  view(): Result<ISessionView> {
    return this.core.view()
  }

  parkedItem(itemId: string): IParkedRow | undefined {
    return this.core.parkedItem(itemId)
  }

  calls(by: 'subagent' | 'pipeline'): IParkedRow[] {
    return this.core.calls(by)
  }

  // The session's event streams (the Worker forwards GET .../events here): swarm-shared's own
  // handler, with this object's log as its feed - replay after the cursor, then live.
  async fetch(request: Request): Promise<Response> {
    if (!this.gateway) {
      if (!this.o.api) throw new Error('no API configuration for the event streams')
      const local: ISessionBackend = {
        exists: async () => this.core.exists(),
        // GATEWAY_AUTH=visitor: the stream's owner is checked here too, first.
        ownerOf: async () => this.core.owner(),
        parkedItem: async (_sessionId, itemId) => this.core.parkedItem(itemId),
        create: unsupported,
        message: unsupported,
        answer: unsupported,
        answerChild: unsupported,
        stop: unsupported,
        state: unsupported,
        subagents: unsupported,
        pipelines: unsupported,
        ready: async () => {},
      }
      this.gateway = createGatewayHandler({
        config: this.o.api(),
        backend: local,
        feed: this.hub,
        log: this.log,
        storeName: 'durable object',
      })
    }
    return this.gateway.fetch(request)
  }

  // --- a step's calls (steps.ts: ISessionPort) ----------------------------------------------------

  started(stream: string, turn: number, body: Record<string, unknown>): void {
    this.core.started(stream, turn, body)
  }

  // A step's events; with its lease, renewed too (its renew then needs no call of its own).
  appendEvents(
    rows: IEventRow[],
    scope: StopScope,
    lease?: IBatchLease,
  ): { stop: boolean; held?: boolean } {
    this.core.appendEvents(rows)
    this.heardOf(scope)
    return {
      stop: this.stopping(scope),
      ...(lease
        ? { held: leaseRenew(this.sql, lease.runId, lease.owner, lease.ttlMs, this.now()) }
        : {}),
    }
  }

  private heardOf(scope: StopScope): void {
    this.heard.set('turn' in scope ? `turn:${scope.turn}` : `child:${scope.child}`, this.now())
  }

  private stopping(scope: StopScope): boolean {
    return 'turn' in scope
      ? this.core.turnStopping(scope.turn, scope.k)
      : this.core.childStopping(scope.child, scope.k)
  }

  bindRun(b: IRunBinding): boolean {
    return bindRun(this.sql, b)
  }

  latestRunOfTurn(stream: string, turn: number): IRunRow | undefined {
    return latestRunOfTurn(this.sql, stream, turn)
  }

  nextAttemptBase(stream: string, turn: number): number {
    return nextAttemptBase(this.sql, stream, turn)
  }

  supersedeRun(runId: string): boolean {
    return supersedeRun(this.sql, runId)
  }

  fenceRun(runId: string): number | undefined {
    return fenceRun(this.sql, runId)
  }

  writeSnapshot(s: IRunSnapshot, mode: 'checkpoint' | 'resume'): boolean {
    return this.storage.transactionSync(() => writeSnapshot(this.sql, s, mode))
  }

  loadRun(runId: string): IRunSnapshot | null {
    return loadRun(this.sql, runId)
  }

  appendJournal(runId: string, entry: IJournalEntry): boolean {
    return this.storage.transactionSync(() => appendJournal(this.sql, runId, entry))
  }

  loadJournal(runId: string): IJournalEntry[] {
    return loadJournal(this.sql, runId)
  }

  leaseAcquire(runId: string, owner: string, ttlMs: number): boolean {
    return leaseAcquire(this.sql, runId, owner, ttlMs, this.now())
  }

  heartbeat(
    scope: StopScope,
    runId: string,
    owner: string,
    ttlMs: number,
  ): { held: boolean; stop: boolean } {
    this.heardOf(scope)
    return {
      held: leaseRenew(this.sql, runId, owner, ttlMs, this.now()),
      stop: this.stopping(scope),
    }
  }

  leaseRelease(runId: string, owner: string): void {
    leaseRelease(this.sql, runId, owner)
  }

  turnPhase(turn: number, k: number): TurnPhase {
    this.heardOf({ turn })
    return this.core.turnPhase(turn, k)
  }

  // What the user said into the running turn (steering), for a step of its phase `k`.
  steering(turn: number, k: number, from: number): IUserMessage[] | null {
    return this.core.steering(turn, k, from)
  }

  turnOutcome(turn: number, k: number, outcome: TurnOutcome): { applied: string } {
    return this.settle(this.core.turnOutcome(turn, k, outcome))
  }

  childPhase(workflowId: string, k: number): ChildPhase {
    this.heardOf({ child: workflowId })
    return this.core.childPhase(workflowId, k)
  }

  childOutcome(workflowId: string, k: number, outcome: ChildOutcome): { applied: string } {
    return this.settle(this.core.childOutcome(workflowId, k, outcome))
  }

  childStopping(workflowId: string, k?: number): boolean {
    return this.core.childStopping(workflowId, k)
  }

  startNodeVisit(pipelineWorkflowId: string, input: IPipelineNodeInput): { started: boolean } {
    return this.settle(this.core.startNodeVisit(pipelineWorkflowId, input))
  }

  stopNodeVisit(workflowId: string): void {
    this.core.stopNodeVisit(workflowId)
    this.settle(undefined)
  }

  writeStream(batch: IStreamBatch): void {
    this.core.writeStream(batch)
  }

  // The recorded versions of an orchestrated turn's graph, and the start of its pipeline child.
  graphVersion(turn: number, version: number): IGraphVersion | null {
    return this.core.graphVersion(turn, version)
  }

  recordGraph(turn: number, row: IGraphVersion): IGraphVersion | null {
    return this.core.recordGraph(turn, row)
  }

  turnMode(turn: number): ITurnModeChoice | null {
    return this.core.turnMode(turn)
  }

  recordTurnMode(turn: number, choice: ITurnModeChoice): ITurnModeChoice | null {
    return this.core.recordTurnMode(turn, choice)
  }

  startGraph(turn: number, plan: { usage: IUsage }): { started: boolean } {
    return this.settle(this.core.startGraph(turn, plan))
  }

  // --- the outbox, the alarm -----------------------------------------------------------------------

  // Resolves once every effect that can be made now was made (or failed, to be retried).
  drain(): Promise<void> {
    if (this.draining) {
      this.again = true
      return this.draining
    }
    this.draining = (async () => {
      try {
        do {
          this.again = false
          await this.drainOnce()
        } while (this.again)
      } finally {
        this.draining = undefined
        await this.schedule()
      }
    })()
    return this.draining
  }

  private async drainOnce(): Promise<void> {
    if (!this.core.tables()) return
    for (;;) {
      const row = this.sql
        .exec<{
          id: number
          body: string
          attempts: number
          next_at: number
        }>('SELECT id, body, attempts, next_at FROM outbox ORDER BY id LIMIT 1')
        .toArray()[0]
      if (!row || row.next_at > this.now()) return
      const effect = JSON.parse(row.body) as Effect
      try {
        await this.o.perform(effect)
        this.sql.exec('DELETE FROM outbox WHERE id = ?', row.id)
        continue
      } catch (err) {
        const attempts = row.attempts + 1
        const fields = { effect: effect.kind, workflow: effect.workflow, id: effect.id, attempts }
        if (effect.kind === 'event' && (await this.instanceOver(effect.workflow, effect.id))) {
          // Nothing waits for it any more: the instance is over (the watchdog deals with what
          // it left).
          this.log.info('an event for an instance that is over: dropped', fields)
          this.sql.exec('DELETE FROM outbox WHERE id = ?', row.id)
          continue
        }
        if (effect.kind === 'create' && attempts >= OUTBOX_MAX_ATTEMPTS) {
          this.log.error('a workflow instance could not be started: given up', {
            ...fields,
            error: errorMessage(err),
          })
          this.sql.exec('DELETE FROM outbox WHERE id = ?', row.id)
          this.failUnstarted(effect)
          continue
        }
        // An event keeps being retried; said loudly once it has failed for long.
        if (attempts % OUTBOX_MAX_ATTEMPTS === 0) {
          this.log.error('an effect keeps failing; it is retried', {
            ...fields,
            error: errorMessage(err),
          })
        } else {
          this.log.warn('an effect failed; it is retried', { ...fields, error: errorMessage(err) })
        }
        this.sql.exec(
          'UPDATE outbox SET attempts = ?, next_at = ? WHERE id = ?',
          attempts,
          this.now() + Math.min(OUTBOX_MAX_BACKOFF_MS, 500 * 2 ** Math.min(attempts, 20)),
          row.id,
        )
        return
      }
    }
  }

  // Whether an instance is over - or gone - by its own account (false when that cannot be told).
  private async instanceOver(kind: WorkflowKind, id: string): Promise<boolean> {
    if (!this.o.status) return false
    try {
      const s = await this.o.status(kind, id)
      return s === 'not_found' || FINAL.has(s.status)
    } catch {
      return false
    }
  }

  // A start given up: what it would have run fails - the turn (its phase 0), or the child.
  private failUnstarted(effect: Effect & { kind: 'create' }): void {
    const error = 'its workflow instance could not be started'
    if (effect.workflow === 'turn') {
      const turn = (effect.params as { turn?: number }).turn
      if (typeof turn === 'number') this.core.failRunning(turn, error)
      return
    }
    this.core.childOutcome(effect.id, 0, { status: 'failed', error } as ChildOutcome)
  }

  // The watchdog's next look: an absolute deadline, stored - set when work starts, moved only by
  // the watchdog itself (a stream of transitions does not postpone it).
  private watchdogDeadline(working: boolean): number | undefined {
    if (!this.core.tables()) return undefined
    const at = getMeta<number | null>(this.sql, 'watchdog_at') ?? undefined
    if (!working) {
      if (at !== undefined) setMeta(this.sql, 'watchdog_at', null)
      return undefined
    }
    if (at !== undefined) return at
    const next = this.now() + watchdogMsOf(this.o.leaseTtlMs)
    setMeta(this.sql, 'watchdog_at', next)
    return next
  }

  private working(): boolean {
    const live = this.core.live()
    return Boolean(live && (live.turn !== undefined || live.children.length))
  }

  // When an ended session's storage goes (undefined: kept, or not ended).
  retentionDeadline(): number | undefined {
    const ended = this.core.endedAt()
    const keep = this.o.retentionMs ?? 0
    return ended !== undefined && keep > 0 ? ended + keep : undefined
  }

  // The next time the alarm has work: an effect to make or retry, the idle deadline, the
  // watchdog, the retention. `graceMs`: an effect not tried yet is due that much later (the drain
  // that follows a transition makes it first; the alarm is the net under it).
  nextAlarm(graceMs = 10): number | undefined {
    if (!this.core.tables()) return undefined
    const at: number[] = []
    const next = this.sql.exec<{ t: number | null }>('SELECT MIN(next_at) AS t FROM outbox').one().t
    if (next !== null) at.push(Math.max(next, this.now() + graceMs))
    const idle = this.core.idleDeadline()
    if (idle !== undefined) at.push(idle)
    const watchdog = this.watchdogDeadline(this.working())
    if (watchdog !== undefined) at.push(watchdog)
    const retention = this.retentionDeadline()
    if (retention !== undefined) at.push(retention)
    return at.length ? Math.min(...at) : undefined
  }

  private async schedule(graceMs?: number): Promise<void> {
    await this.o.setAlarm?.(this.nextAlarm(graceMs))
  }

  async alarm(): Promise<void> {
    if (!this.core.tables()) return
    this.core.idle()
    const due = this.watchdogDeadline(this.working())
    if (due !== undefined && this.now() >= due) {
      setMeta(this.sql, 'watchdog_at', null)
      await this.watchdog().catch((err) =>
        this.log.warn('watchdog failed', { error: errorMessage(err) }),
      )
    }
    await this.drain()
    await this.retain()
  }

  // Retention: an ended session whose time is up, with nothing left to do, is deleted.
  private async retain(): Promise<void> {
    const at = this.retentionDeadline()
    if (at === undefined || this.now() < at || !this.o.deleteAll) return
    if (this.working()) return
    const pending = this.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM outbox').one().n
    if (pending > 0) return
    this.log.info('an ended session is deleted (SESSION_RETENTION_DAYS)', {})
    await this.o.deleteAll()
    this.core.forget()
    this.heard.clear()
  }

  async watchdog(): Promise<void> {
    const status = this.o.status
    const live = this.core.live()
    if (!status || !live) return
    // An instance whose start is still in the outbox is not dead: it is not there yet. One with
    // an event still in the outbox is not lost either: the event is on its way.
    const pending = this.sql
      .exec<{ body: string }>('SELECT body FROM outbox')
      .toArray()
      .map((r) => JSON.parse(r.body) as Effect)
    const starting = new Set(
      pending.filter((e) => e.kind === 'create').map((e) => `${e.workflow}:${e.id}`),
    )
    const sending = new Set(
      pending.filter((e) => e.kind === 'event').map((e) => `${e.workflow}:${e.id}`),
    )
    const now = this.now()
    const patience = 3 * this.o.leaseTtlMs
    const dead = async (
      kind: WorkflowKind,
      id: string,
      heard: string,
      k: number | undefined,
    ): Promise<string | undefined> => {
      if (starting.has(`${kind}:${id}`)) return undefined
      const s = await status(kind, id)
      if (s === 'not_found') return 'its workflow instance is gone'
      if (FINAL.has(s.status)) {
        return `its workflow instance is ${s.status}${s.error?.message ? `: ${s.error.message}` : ''}`
      }
      const last = this.heard.get(heard)
      if (last === undefined) {
        this.heard.set(heard, now)
        return undefined
      }
      if (now - last <= patience || sending.has(`${kind}:${id}`)) return undefined
      this.heard.set(heard, now)
      if (s.status === 'waiting' && k !== undefined && k > 0) {
        // It waits for the resume the object sent - which it never got: sent again (a resume it
        // took already is never waited for again, so a second copy is harmless).
        this.log.warn('a resumed instance still waits: its resume is sent again', {
          workflow: kind,
          id,
          k,
        })
        await this.o
          .perform({ kind: 'event', workflow: kind, id, type: resumeEventOf(k), payload: {} })
          .catch((err) => this.log.warn('resume not sent', { id, error: errorMessage(err) }))
      } else if (s.status === 'running' || s.status === 'queued') {
        this.log.warn('a step went silent: nudging its instance', { workflow: kind, id })
        await this.o
          .perform({ kind: 'event', workflow: kind, id, type: NUDGE_EVENT, payload: {} })
          .catch((err) => this.log.warn('nudge failed', { id, error: errorMessage(err) }))
      }
      return undefined
    }
    if (live.turn !== undefined) {
      const why = await dead(
        'turn',
        turnInstanceOf(live.sessionId, live.turn),
        `turn:${live.turn}`,
        live.k,
      )
      if (why) this.core.failRunning(live.turn, why)
    }
    for (const c of live.children) {
      // A pipeline's instance waits for its node visits (`settled`), not for a resume.
      const why = await dead(
        c.kind,
        c.workflowId,
        `child:${c.workflowId}`,
        c.kind === 'pipeline' ? undefined : c.k,
      )
      if (why) {
        this.core.childOutcome(c.workflowId, c.k, { status: 'failed', error: why } as ChildOutcome)
      }
    }
  }
}

const unsupported = async (): Promise<never> => {
  throw new Error('not served by the session object')
}
