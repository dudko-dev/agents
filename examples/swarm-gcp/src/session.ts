// The session's logic on Firestore: what examples/swarm's `session` workflow does on Temporal and
// examples/swarm-cloudflare's Durable Object does there, over swarm-shared's reducer
// (`swarm-shared/workflow`). There is no object that is the session's single writer here - the
// single writer is a Firestore TRANSACTION on the session's document: every transition (a message,
// an answer, a stop, a turn's or a child's outcome, the timers) is ONE transaction that reads the
// session's document and state, applies the reducer, and writes - together or not at all - the
// state it leaves, the `turn.ended` and child markers, the parked items, the children, and the
// effects on other services (a Cloud Task to enqueue) as documents of an OUTBOX. Two transitions of
// one session that meet are serialized by Firestore (the later one runs again on what the earlier
// one left). The effects are made after the commit, in order, until each one succeeded (host.ts).
//
// A turn's attempt is a Cloud Task (worker.ts): it asks for the phase it runs (`turnPhase`) and
// reports what came of it (`turnOutcome`). A phase is one `agent.run` of the turn: phase 0 the
// turn as it starts, phase k the k-th resume of a parked turn. A child (a static subagent call, a
// pipeline's node visit) is a task of its own and talks to the session the same way (`childPhase`,
// `childOutcome`); a pipeline call is replayed by a task per settled visit (pipeline-run.ts).
import {
  acceptAnswer,
  acceptChildAnswer,
  acceptMessage,
  acceptStop,
  childFinished,
  childPark,
  childParked,
  childReady,
  childrenRunning,
  closeChildWait,
  emptyUsage,
  finishTurn,
  graphItemIdOf,
  graphTurnOutcomeOf,
  graphWorkflowIdOf,
  initialChildWait,
  choosesMode,
  isOrchestrated,
  sumUsage,
  orchestratedPipelineInput,
  initialState,
  pipelineFinished,
  startChildren,
  steeringFor,
  type AcceptResult,
  takeChildAnswers,
  takeTurn,
  view,
  type IAnswer,
  type IChildParked,
  type IChildWait,
  type IParkedRequest,
  type IPipelineInput,
  type IPipelineNodeInput,
  type ISessionOptions,
  type ISessionState,
  type ISessionView,
  type IStopRequest,
  type IStreamBatch,
  type ISubagentInput,
  type ITurnEnd,
  type ITurnInput,
  type IUserMessage,
  type PipelineNodeOutcome,
  type PipelineOutcome,
  type SubagentOutcome,
  type TurnOutcome,
} from 'swarm-shared/workflow'
import { pipelineWorkflowIdOf, subagentWorkflowIdOf } from 'swarm-shared/workflow'
import type { IGraphReviseResult, IGraphVersion, IParkedRow, ITurnModeChoice } from 'swarm-shared'
import type { IUsage } from '@dudko.dev/agent'
import {
  docIdOf,
  getBlob,
  putBlob,
  readBlob,
  transact,
  type IPaths,
  type Uow,
} from './firestore.ts'
import {
  cancelOwned,
  cancelTurn,
  insertEvents,
  markAnswered,
  markerRow,
  parkedAnsweredBy,
  parkedItem,
  recordParked,
  streamBatchRows,
  streamMarkerRow,
  type IEventRow,
} from './store.ts'
import { appendEvents, insertEventsOnce } from './store.ts'

// The tasks a session enqueues (worker.ts serves each at /tasks/<kind>).
export type TaskKind = 'turn' | 'child' | 'pipeline' | 'timer'

// An effect on another service, made after the transaction that decided it (the outbox): one
// Cloud Task. `name` is a function of what the task runs - Cloud Tasks refuses a second task of
// the same name, so an effect made twice is one task. `start`: a task that STARTS a turn or a
// child (its phase 0): one that cannot be enqueued for long is given up and what it would have
// run fails; every other task (a resume, a pipeline's next step, a timer) is never given up.
export interface IEffect {
  kind: 'task'
  task: TaskKind
  name: string
  body: Record<string, unknown>
  // When to deliver it (epoch ms); now when absent.
  at?: number
  start?: { turn: number } | { child: string }
}

export const turnTaskOf = (sessionId: string, turn: number, k: number): string =>
  `turn-${sessionId}-${turn}-${k}`
export const childTaskOf = (workflowId: string, k: number): string => `child-${workflowId}-${k}`
export const pipelineTaskOf = (workflowId: string, n: number): string =>
  `pipeline-${workflowId}-${n}`
export const pipelineRedriveOf = (workflowId: string, n: number): string =>
  `pipeline-${workflowId}-r${n}`
export const timerTaskOf = (sessionId: string, at: number, seq: number): string =>
  `timer-${sessionId}-${at}-${seq}`

export type ChildKind = 'subagent' | 'pipeline' | 'node'

// A child as the session keeps it. `state`: running (its task runs, or will), waiting (its run is
// parked on a person), stopping (a stop came while it ran: its attempt stops at the next
// heartbeat), ended.
export interface IChildRecord {
  workflowId: string
  kind: ChildKind
  itemId: string
  // A node visit's pipeline (its workflow id).
  parent?: string
  state: 'running' | 'waiting' | 'stopping' | 'ended'
  // The child's phase: 0 its run, k its k-th resume.
  k: number
  ord: number
  // When its phase was decided (the watchdog counts silence from here).
  at: number
  // Its own stream (its run and its events).
  stream?: string
  // A pipeline: the visits that settled (and stops) on record, how many of them its last replay
  // took, and the engine's events it has written.
  settled?: number
  advanced?: number
  written?: number
}

const LIVE = new Set<IChildRecord['state']>(['running', 'stopping'])

// The session's document: small, written once per transition.
export interface ISessionMeta {
  sessionId: string
  ended: boolean
  // The phase of the turn that runs now (or ran last), and when it was decided.
  phase?: { turn: number; k: number }
  phaseAt?: number
  // The phase a heartbeat is checked against (the turn that runs now), and the turn being stopped.
  currentTurn?: number
  currentK?: number
  stopping: number
  // The last time the session did something (the idle timer counts from here).
  idleSince: number
  endedAt?: number
  // When an ended session's documents go (endedAt + the retention); the sweep queries it.
  expireAt?: number
  retentionMs: number
  // The session's options the tasks need without reading the state.
  turnTimeoutMs: number
  maxTurnAttempts: number
  // Counters: the outbox, the parked items' and the children's order, the timers.
  outboxSeq: number
  // When the outbox has something to make: the earliest time (the sweep queries it).
  outboxAt?: number
  ord: number
  childOrd: number
  timerSeq: number
  // The timer task that is on its way (its deadline), and the watchdog's next look.
  timerAt?: number
  watchdogAt?: number
  // Children that work (running or stopping).
  live: number
  // The Orchestrator mode: the session's options say so (fixed at its start), and the turn whose
  // graph runs as its pipeline child (the watchdog leaves that turn to the graph).
  // SESSION_MODE=auto: each fresh turn asks first which mode it runs in (step: chooseModeTurn).
  auto?: true
  orchestrated?: true
  graphTurn?: number
}

export interface IOutboxDoc {
  seq: number
  // The effect, as JSON text.
  body: string
  attempts: number
  nextAt: number
}

export interface IPhaseDoc {
  scope: string
  k: number
  // The outcome the session took for the phase (a retried report is a no-op).
  status?: string
  // Attempts that began, when the last one did, and the tasks the watchdog enqueued again.
  attempts: number
  at: number
  redrives: number
}

export interface ISettledDoc {
  n: number
  stop?: boolean
  workflowId?: string
  nodeId?: string
  visit?: number
  // The visit's outcome, as JSON text.
  outcome?: string
}

// What a turn's attempt is given: its input, or why there is nothing to run.
// `orchestrated`: the turn is planned as a graph first (a session started with the mode, the
// turn's first phase).
export type TurnPhase =
  | { input: ITurnInput; stopping: boolean; orchestrated?: true; auto?: true }
  | { applied: string }
  | { gone: true }

export type ChildInput = ISubagentInput | IPipelineInput | IPipelineNodeInput

export type ChildPhase =
  | {
      kind: ChildKind
      input: ChildInput
      answers?: Record<string, IAnswer>
      stopping: boolean
    }
  | { applied: string }
  | { gone: true }

// What a child's attempt reports: its outcome, or its run parked.
export type ChildOutcome = SubagentOutcome | PipelineNodeOutcome | PipelineOutcome | IChildParked

export type Refusal = 'not_found' | 'ended' | 'child_ended'
export type Result<T = true> = { ok: true; value: T } | { ok: false; error: Refusal }

const ok = <T>(value: T): Result<T> => ({ ok: true, value })
const refused = (error: Refusal): Result<never> => ({ ok: false, error })

// How often the watchdog looks at what runs: four lease TTLs (a minute by default), at least 5 s.
export const watchdogMsOf = (leaseTtlMs: number): number => Math.max(5000, 4 * leaseTtlMs)
// An effect not made yet is due this much after its transaction: the drain that follows the
// transaction makes it first; the sweep is the net under it.
export const OUTBOX_GRACE_MS = 2000

export interface ISessionCoreOptions {
  paths: IPaths
  now?: () => number
  // A stored event's cap (EVENT_MAX_BYTES).
  eventMaxBytes: number
  // The runLease TTL (LEASE_TTL_MS): the watchdog's pace.
  leaseTtlMs: number
}

// What the scope of a turn's phase is called in `phases`.
export const turnScope = (turn: number): string => `turn:${turn}`
export const childScope = (workflowId: string): string => `child:${workflowId}`

interface ILoaded {
  state: ISessionState
  meta: ISessionMeta
}

// One transition, inside its transaction: built for each run of the transaction's function, so
// nothing is kept from a run Firestore threw away.
class SessionTx {
  readonly u: Uow
  readonly p: IPaths
  readonly sessionId: string
  readonly now: number
  private readonly o: ISessionCoreOptions
  private cached?: ILoaded | null
  private effects: IEffect[] = []

  constructor(u: Uow, o: ISessionCoreOptions, sessionId: string, now: number) {
    this.u = u
    this.o = o
    this.p = o.paths
    this.sessionId = sessionId
    this.now = now
  }

  get root() {
    return this.p.session(this.sessionId)
  }

  private blob(key: string) {
    return this.p.blob(this.sessionId, key)
  }

  async meta(): Promise<ISessionMeta | undefined> {
    const meta = await this.u.get<ISessionMeta>(this.root)
    // Past its retention: gone, whether the purge has run or not.
    if (!meta || (meta.expireAt !== undefined && meta.expireAt <= this.now)) {
      return undefined
    }
    return meta
  }

  async loaded(): Promise<ILoaded | undefined> {
    if (this.cached === undefined) {
      const meta = await this.meta()
      const state = meta ? await getBlob<ISessionState>(this.u, this.blob('state')) : undefined
      // A copy: the reducer changes it, and the transaction's own record must not change under it.
      this.cached = meta && state ? { state, meta: { ...meta } } : null
    }
    return this.cached ?? undefined
  }

  init(state: ISessionState, meta: ISessionMeta): void {
    this.cached = { state, meta }
  }

  effect(e: IEffect): void {
    this.effects.push(e)
  }

  private async events(rows: IEventRow[]): Promise<void> {
    await insertEvents(this.u, this.p, rows, this.o.eventMaxBytes)
  }

  // --- the end of a transition: the state, the session's document, the outbox, the timer ---------

  async save(state: ISessionState, meta: ISessionMeta): Promise<void> {
    const now = this.now
    if (meta.ended && meta.endedAt === undefined) {
      meta.endedAt = now
    }
    if (meta.ended && meta.retentionMs > 0 && meta.endedAt !== undefined) {
      meta.expireAt = meta.endedAt + meta.retentionMs
    }
    meta.stopping = state.stopping && state.running ? state.running.turn : 0
    if (state.running && meta.phase?.turn === state.running.turn) {
      meta.currentTurn = state.running.turn
      meta.currentK = meta.phase.k
    } else {
      delete meta.currentTurn
      delete meta.currentK
    }
    // The watchdog's deadline is absolute: set when work starts, moved only by the watchdog.
    const working = Boolean(state.running) || meta.live > 0
    if (!working) {
      delete meta.watchdogAt
    } else if (meta.watchdogAt === undefined) {
      meta.watchdogAt = now + watchdogMsOf(this.o.leaseTtlMs)
    }
    // The timer: one task on its way, at the earliest deadline. A deadline that moved LATER needs
    // no new task (the one on its way finds nothing due and arms the next).
    const next = alarmOf(state, meta)
    if (next !== undefined && (meta.timerAt === undefined || next < meta.timerAt)) {
      meta.timerAt = next
      meta.timerSeq += 1
      this.effect({
        kind: 'task',
        task: 'timer',
        name: timerTaskOf(meta.sessionId, next, meta.timerSeq),
        body: { sessionId: meta.sessionId, at: next },
        at: next,
      })
    }
    for (const e of this.effects) {
      meta.outboxSeq += 1
      const doc: IOutboxDoc = {
        seq: meta.outboxSeq,
        body: JSON.stringify(e),
        attempts: 0,
        nextAt: 0,
      }
      this.u.set(this.p.outbox(meta.sessionId).doc(String(doc.seq).padStart(12, '0')), doc)
      meta.outboxAt = Math.min(meta.outboxAt ?? Infinity, now + OUTBOX_GRACE_MS)
    }
    this.effects = []
    await putBlob(this.u, this.blob('state'), state)
    this.u.set(this.root, meta)
    this.cached = { state, meta }
  }

  // After every transition: the markers first (a reader learns an outcome before the next turn's
  // events), then the end of a session that ends, else the next turn (or a parked one that may go
  // on). Saves the state.
  async pump(state: ISessionState, meta: ISessionMeta): Promise<void> {
    const now = this.now
    let worked = false
    for (const end of state.endings) {
      await this.endTurn(end)
      worked = true
    }
    state.endings = []
    if (state.markers.length) {
      await this.events(state.markers.map(streamMarkerRow))
      state.markers = []
      worked = true
    }
    if (state.ending && !state.running) {
      if (!meta.ended) {
        meta.ended = true
        await this.stopChildren(state, meta)
      }
    } else if (!state.running && !meta.ended) {
      const next = takeTurn(state, now)
      if (next) {
        const resume = next.answers !== undefined
        const k = resume && meta.phase?.turn === next.turn ? meta.phase.k + 1 : 0
        meta.phase = { turn: next.turn, k }
        meta.phaseAt = now
        await putBlob(this.u, this.blob('phase'), next)
        if (resume) {
          // The turn goes on with them: the gateway refuses another answer from now on.
          await markAnswered(this.u, this.p, meta.sessionId, Object.keys(next.answers ?? {}))
        }
        this.effect({
          kind: 'task',
          task: 'turn',
          name: turnTaskOf(meta.sessionId, next.turn, k),
          body: { sessionId: meta.sessionId, turn: next.turn, k },
          ...(k === 0 ? { start: { turn: next.turn } } : {}),
        })
        worked = true
      }
    }
    if (worked) {
      meta.idleSince = now
    }
    await this.save(state, meta)
  }

  // A stream's turn.ended (the session's turn), and whatever its turn still waited for is closed
  // with it - its children's own items too.
  private async endTurn(end: ITurnEnd): Promise<void> {
    const { sessionId, turn, closes, ...body } = end
    await this.events([markerRow({ kind: 'ended', stream: sessionId, turn, body })])
    await cancelTurn(this.u, this.p, sessionId, turn)
    if (closes) {
      await cancelOwned(this.u, this.p, closes.sessionId, closes.owner)
    }
  }

  // --- the phases ----------------------------------------------------------------------------------

  async phase(scope: string, k: number): Promise<IPhaseDoc | undefined> {
    return this.u.get<IPhaseDoc>(this.p.phase(this.sessionId, scope, k))
  }

  async setPhase(scope: string, k: number, patch: Partial<IPhaseDoc>): Promise<IPhaseDoc> {
    const old = await this.phase(scope, k)
    const doc: IPhaseDoc = {
      scope,
      k,
      attempts: 0,
      at: this.now,
      redrives: 0,
      ...old,
      ...patch,
    }
    this.u.set(this.p.phase(this.sessionId, scope, k), doc)
    return doc
  }

  async applied(scope: string, k: number): Promise<string | undefined> {
    return (await this.phase(scope, k))?.status
  }

  // --- a turn ------------------------------------------------------------------------------------

  // A phase's outcome (the attempt's report, or its failure once its attempts ran out). Taken
  // once per phase: a retried report is a no-op. A parked one records its items for the gateway
  // and starts the children its calls need.
  async turnOutcome(turn: number, k: number, outcome: TurnOutcome): Promise<{ applied: string }> {
    const scope = turnScope(turn)
    const done = await this.applied(scope, k)
    if (done) return { applied: done }
    const s = await this.loaded()
    if (
      !s ||
      s.state.running?.turn !== turn ||
      s.meta.phase?.turn !== turn ||
      s.meta.phase.k !== k
    ) {
      return { applied: 'gone' }
    }
    const input = await getBlob<ITurnInput>(this.u, this.blob('phase'))
    if (!input) return { applied: 'gone' }
    // SESSION_MODE=auto: what the turn's mode choice cost is the turn's (a graph's turn adds it with
    // the plan's usage instead, startGraph). Read before anything is written.
    const chosen =
      outcome.status === 'completed'
        ? await getBlob<ITurnModeChoice>(this.u, this.blob(`mode.${turn}`))
        : undefined
    if (outcome.status === 'completed' && chosen) {
      outcome = { ...outcome, usage: sumUsage(chosen.usage, outcome.usage) }
    }
    await this.setPhase(scope, k, { status: outcome.status })
    finishTurn(s.state, input, outcome, this.now)
    if (outcome.status === 'parked') {
      await this.recordTurnPark(s.meta, turn, outcome.runId, outcome.requests)
      await this.startChildTasks(s.state, s.meta)
    }
    await this.pump(s.state, s.meta)
    return { applied: outcome.status }
  }

  // The turn's items, for the gateway: who answers each (a client, or the child its call starts,
  // named as the session names it).
  private async recordTurnPark(
    meta: ISessionMeta,
    turn: number,
    runId: string,
    requests: IParkedRequest[],
  ): Promise<void> {
    const sessionId = meta.sessionId
    const by = (r: IParkedRequest): Pick<IParkedRow, 'answeredBy' | 'childId'> =>
      r.subagent
        ? { answeredBy: 'subagent', childId: subagentWorkflowIdOf(sessionId, runId, r.requestId) }
        : r.pipeline
          ? { answeredBy: 'pipeline', childId: pipelineWorkflowIdOf(sessionId, runId, r.requestId) }
          : { answeredBy: 'client' }
    meta.ord = await recordParked(
      this.u,
      this.p,
      requests.map((r) => ({
        sessionId,
        itemId: r.requestId,
        turn,
        runId,
        kind: r.kind,
        ...by(r),
        item: {
          kind: r.kind,
          ...(r.question as object),
          ...(r.subagent ? { subagent: r.subagent } : {}),
          ...(r.pipeline ? { pipeline: r.pipeline } : {}),
        },
      })),
      meta.ord,
    )
  }

  // The children the parked turn needs (swarm-shared decides: caps, ids, markers): a document
  // each, its input, and the task that runs it.
  private async startChildTasks(state: ISessionState, meta: ISessionMeta): Promise<void> {
    for (const start of startChildren(state, this.now)) {
      await this.addChild(
        meta,
        {
          workflowId: start.workflowId,
          kind: start.kind,
          itemId: start.requestId,
          state: 'running',
          k: 0,
        },
        start.input,
      )
      this.startTask(meta, start.kind, start.workflowId)
    }
  }

  private startTask(meta: ISessionMeta, kind: ChildKind, workflowId: string): void {
    if (kind === 'pipeline') {
      this.effect({
        kind: 'task',
        task: 'pipeline',
        name: pipelineTaskOf(workflowId, 0),
        body: { sessionId: meta.sessionId, workflowId },
        start: { child: workflowId },
      })
      return
    }
    this.effect({
      kind: 'task',
      task: 'child',
      name: childTaskOf(workflowId, 0),
      body: { sessionId: meta.sessionId, workflowId, k: 0 },
      start: { child: workflowId },
    })
  }

  // --- the children ------------------------------------------------------------------------------

  private childRef(workflowId: string) {
    return this.p.children(this.sessionId).doc(docIdOf(workflowId))
  }

  async child(workflowId: string): Promise<IChildRecord | undefined> {
    return this.u.get<IChildRecord>(this.childRef(workflowId))
  }

  async children(): Promise<IChildRecord[]> {
    const found = await this.u.where<IChildRecord>(this.p.children(this.sessionId))
    return found.map((f) => f.data).sort((a, b) => a.ord - b.ord)
  }

  async addChild(
    meta: ISessionMeta,
    c: Omit<IChildRecord, 'ord' | 'at' | 'stream'>,
    input: ChildInput,
  ): Promise<void> {
    if (await this.child(c.workflowId)) return
    meta.childOrd += 1
    this.u.set(this.childRef(c.workflowId), {
      ...c,
      ord: meta.childOrd,
      at: this.now,
      stream: input.stream,
    })
    if (LIVE.has(c.state)) meta.live += 1
    await putBlob(this.u, this.blob(`child.${c.workflowId}`), input)
    await putBlob(this.u, this.blob(`wait.${c.workflowId}`), initialChildWait())
  }

  async setChild(
    meta: ISessionMeta,
    workflowId: string,
    patch: Partial<Pick<IChildRecord, 'state' | 'k' | 'settled' | 'advanced' | 'written' | 'at'>>,
  ): Promise<void> {
    const c = await this.child(workflowId)
    if (!c) return
    if (patch.state && LIVE.has(patch.state) !== LIVE.has(c.state)) {
      meta.live = Math.max(0, meta.live + (LIVE.has(patch.state) ? 1 : -1))
    }
    this.u.set(this.childRef(workflowId), { ...c, ...patch })
  }

  async waitOf(workflowId: string): Promise<IChildWait> {
    return (
      (await getBlob<IChildWait>(this.u, this.blob(`wait.${workflowId}`))) ?? initialChildWait()
    )
  }

  private async putWait(workflowId: string, wait: IChildWait): Promise<void> {
    await putBlob(this.u, this.blob(`wait.${workflowId}`), wait)
  }

  async inputOf<T extends ChildInput>(workflowId: string): Promise<T | undefined> {
    return getBlob<T>(this.u, this.blob(`child.${workflowId}`))
  }

  // A child's phase came out: its run parked (it waits for a person - or, stopped meanwhile, it
  // ends), or it is over (completed, stopped, failed): its stream's end, the items it waited for
  // closed, and its outcome to whoever waits for it - the parked turn's item (a subagent, a
  // pipeline), or the pipeline (a node visit).
  async childOutcome(
    workflowId: string,
    k: number,
    outcome: ChildOutcome,
  ): Promise<{ applied: string }> {
    const scope = childScope(workflowId)
    const done = await this.applied(scope, k)
    if (done) return { applied: done }
    const c = await this.child(workflowId)
    const s = await this.loaded()
    if (!c || !s || c.state === 'ended') return { applied: 'gone' }
    await this.setPhase(scope, k, { status: outcome.status })
    if (outcome.status === 'parked') {
      if (c.state === 'stopping') {
        await this.finishChild(s.state, s.meta, c, { status: 'stopped', runId: outcome.runId })
      } else {
        await this.parkChild(s.state, s.meta, c, outcome)
      }
    } else {
      await this.finishChild(s.state, s.meta, c, outcome)
    }
    await this.pump(s.state, s.meta)
    return { applied: outcome.status }
  }

  private async parkChild(
    state: ISessionState,
    meta: ISessionMeta,
    c: IChildRecord,
    parked: IChildParked,
  ): Promise<void> {
    const wait = await this.waitOf(c.workflowId)
    const input = await this.inputOf<ChildInput>(c.workflowId)
    const node = nodeOf(c, input)
    childParked(wait, parked, this.now)
    // Under the SESSION (the gateway's lookup), in the parent's turn (a stop of that turn closes
    // them), owned by the child (who the answer goes to).
    meta.ord = await recordParked(
      this.u,
      this.p,
      parked.requests.map((r) => ({
        sessionId: state.sessionId,
        itemId: r.requestId,
        turn: input?.turn ?? 0,
        runId: parked.runId,
        kind: r.kind,
        answeredBy: 'client' as const,
        owner: {
          workflowId: c.workflowId,
          itemId: c.itemId,
          ...(node ? { nodeId: node.nodeId, visit: node.visit } : {}),
        },
        item: { kind: r.kind, ...(r.question as object) },
      })),
      meta.ord,
    )
    childPark(
      state,
      {
        itemId: c.itemId,
        kind: c.kind === 'subagent' ? 'subagent' : 'pipeline',
        workflowId: c.workflowId,
        ...(node ? { nodeId: node.nodeId, visit: node.visit } : {}),
        runId: parked.runId,
        state: 'waiting',
        requests: parked.requests,
        at: this.now,
      },
      this.now,
    )
    await this.setChild(meta, c.workflowId, { state: 'waiting' })
    if (childReady(wait)) {
      await this.resumeChild(state, meta, { ...c, state: 'waiting' }, wait)
    } else {
      await this.putWait(c.workflowId, wait)
    }
  }

  // Every item has its answer: the child goes on - the SAME run, with them, as its next phase.
  async resumeChild(
    state: ISessionState,
    meta: ISessionMeta,
    c: IChildRecord,
    wait: IChildWait,
  ): Promise<void> {
    const runId = wait.parked?.runId ?? ''
    const answers = takeChildAnswers(wait)
    await this.putWait(c.workflowId, wait)
    await markAnswered(this.u, this.p, state.sessionId, Object.keys(answers))
    const node = nodeOf(c, await this.inputOf<ChildInput>(c.workflowId))
    childPark(
      state,
      {
        itemId: c.itemId,
        kind: c.kind === 'subagent' ? 'subagent' : 'pipeline',
        workflowId: c.workflowId,
        ...(node ? { nodeId: node.nodeId, visit: node.visit } : {}),
        runId,
        state: 'resumed',
        answered: Object.keys(answers),
        at: this.now,
      },
      this.now,
    )
    const k = c.k + 1
    await putBlob(this.u, this.blob(`answers.${c.workflowId}`), answers)
    await this.setChild(meta, c.workflowId, { state: 'running', k, at: this.now })
    this.effect({
      kind: 'task',
      task: 'child',
      name: childTaskOf(c.workflowId, k),
      body: { sessionId: state.sessionId, workflowId: c.workflowId, k },
    })
  }

  // A child is over: its stream's turn.ended (what examples/swarm's child workflow writes with
  // `endTurn`), what it waited for closed with it, and its outcome delivered.
  async finishChild(
    state: ISessionState,
    meta: ISessionMeta,
    c: IChildRecord,
    outcome: SubagentOutcome | PipelineNodeOutcome | PipelineOutcome,
  ): Promise<void> {
    const wait = await this.waitOf(c.workflowId)
    closeChildWait(wait)
    await this.putWait(c.workflowId, wait)
    await this.setChild(meta, c.workflowId, { state: 'ended' })
    const input = await this.inputOf<ChildInput>(c.workflowId)
    const o = outcome as {
      status: string
      runId?: string
      attempt?: number
      text?: string
      usage?: unknown
      error?: string
      route?: string
      runs?: number
      stoppedBy?: string
    }
    if (c.kind === 'pipeline' && (input as IPipelineInput | undefined)?.orchestrated) {
      // An orchestrated turn's graph: the graph is the turn - its outcome is the turn's (with the
      // plan's usage), once.
      const turn = input?.turn ?? 0
      const planUsage =
        (await getBlob<IUsage>(this.u, this.blob(`graphplan.${turn}`))) ?? emptyUsage()
      await this.turnOutcome(
        turn,
        0,
        graphTurnOutcomeOf(outcome as PipelineOutcome, planUsage, c.workflowId),
      )
      return
    }
    const body: Record<string, unknown> = {
      status: o.status,
      ...(c.kind === 'pipeline'
        ? {
            ...(o.status === 'completed' ? { text: o.text } : {}),
            ...(o.status === 'completed' && o.stoppedBy ? { stoppedBy: o.stoppedBy } : {}),
            ...(o.status === 'failed' ? { error: o.error } : {}),
            runs: o.runs ?? 0,
            usage: o.usage ?? emptyUsage(),
          }
        : {
            ...(o.status === 'completed'
              ? { text: o.text, usage: o.usage, ...(o.route ? { route: o.route } : {}) }
              : {}),
            ...(o.status === 'failed' ? { error: o.error } : {}),
            ...(o.status !== 'failed' && o.runId ? { runId: o.runId } : {}),
            ...(o.status !== 'failed' && o.attempt ? { attempt: o.attempt } : {}),
          }),
    }
    await this.events([
      markerRow({ kind: 'ended', stream: input?.stream ?? c.workflowId, turn: 1, body }),
    ])
    await cancelOwned(this.u, this.p, state.sessionId, c.workflowId)
    if (c.kind === 'subagent') {
      childFinished(state, c.itemId, outcome as SubagentOutcome, this.now)
    } else if (c.kind === 'pipeline') {
      pipelineFinished(state, c.itemId, outcome as PipelineOutcome, this.now)
    } else if (c.parent) {
      const node = nodeOf(c, input)
      await this.settle(meta, c.parent, {
        workflowId: c.workflowId,
        ...(node ? { nodeId: node.nodeId, visit: node.visit } : {}),
        outcome: JSON.stringify(outcome),
      })
    }
  }

  // Something a pipeline's replay must take: a visit's outcome, or a stop. Appended to its log in
  // this transaction (ONE order, whatever order the visits' tasks finished in), and a task that
  // replays the pipeline up to it.
  private async settle(
    meta: ISessionMeta,
    pipelineId: string,
    entry: Omit<ISettledDoc, 'n'>,
  ): Promise<void> {
    const pipeline = await this.child(pipelineId)
    if (!pipeline || pipeline.state === 'ended') return
    const n = (pipeline.settled ?? 0) + 1
    this.u.set(this.p.settled(this.sessionId, pipelineId).doc(String(n).padStart(8, '0')), {
      ...entry,
      n,
    } satisfies ISettledDoc)
    await this.setChild(meta, pipelineId, { settled: n, at: this.now })
    this.effect({
      kind: 'task',
      task: 'pipeline',
      name: pipelineTaskOf(pipelineId, n),
      body: { sessionId: meta.sessionId, workflowId: pipelineId },
    })
  }

  // Stop every child that is not over: a waiting one ends at once (nothing of it runs), a working
  // one at its next heartbeat or phase (`stopping`), a pipeline is told to abort its graph (its
  // node visits are children here too).
  async stopChildren(state: ISessionState, meta: ISessionMeta): Promise<void> {
    for (const c of await this.children()) {
      // Read again: stopping one child may have changed another (a visit's end settles its
      // pipeline).
      const now = await this.child(c.workflowId)
      if (now) await this.stopChild(state, meta, now)
    }
  }

  async stopChild(state: ISessionState, meta: ISessionMeta, c: IChildRecord): Promise<void> {
    if (c.state === 'ended' || c.state === 'stopping') return
    if (c.state === 'waiting') {
      await this.finishChild(state, meta, c, { status: 'stopped' } as SubagentOutcome)
      return
    }
    await this.setChild(meta, c.workflowId, { state: 'stopping' })
    if (c.kind === 'pipeline') {
      await this.settle(meta, c.workflowId, { stop: true })
    }
  }
}

const nodeOf = (
  c: IChildRecord,
  input: ChildInput | undefined,
): { nodeId: string; visit: number } | undefined => {
  if (c.kind !== 'node' || !input) return undefined
  const i = input as IPipelineNodeInput
  return { nodeId: i.node.id, visit: i.input.visit }
}

// When the idle timer would end the session (undefined: it does not run now) - Temporal's
// `condition(ready, idleTimeoutMs)`: not while a turn runs, nor while the parked turn has
// children (working, or waiting for a person).
export const idleDeadlineOf = (state: ISessionState, meta: ISessionMeta): number | undefined => {
  if (meta.ended) return undefined
  const idle = state.options.idleTimeoutMs
  if (idle <= 0 || state.running || childrenRunning(state)) return undefined
  return meta.idleSince + idle
}

// The next time the session's timer has work: the idle deadline, the watchdog, the retention.
const alarmOf = (state: ISessionState, meta: ISessionMeta): number | undefined => {
  const at: number[] = []
  const idle = idleDeadlineOf(state, meta)
  if (idle !== undefined) at.push(idle)
  if (meta.watchdogAt !== undefined) at.push(meta.watchdogAt)
  if (meta.expireAt !== undefined) at.push(meta.expireAt)
  return at.length ? Math.min(...at) : undefined
}

// What the watchdog checks: the turn that runs and the children that work.
export interface ILive {
  sessionId: string
  // The running turn is an orchestrated turn whose graph runs (its pipeline child is watched).
  graph?: true
  turn?: number
  k?: number
  phaseAt?: number
  maxTurnAttempts: number
  children: IChildRecord[]
}

// A pipeline as its replay needs it.
export interface IPipelineRecord {
  child: IChildRecord
  input: IPipelineInput
  // The definition it runs with: read once from the worker's, then kept.
  definition?: unknown
  settled: ISettledDoc[]
  // An orchestrated turn's graph: the editor's answer at each pause (by wave), as recorded once.
  revisions: Record<number, IRecordedRevision>
}

// The editor's answer at one pause of an orchestrated graph, and the steered messages it was
// handed: the first replay to record it decides; every later replay takes it from here.
export interface IRecordedRevision {
  result: IGraphReviseResult
  delivered: string[]
}

export class SessionCore {
  readonly p: IPaths
  private readonly o: ISessionCoreOptions
  private readonly clock: () => number

  constructor(o: ISessionCoreOptions) {
    this.o = o
    this.p = o.paths
    this.clock = o.now ?? Date.now
  }

  // Transitions of one session, one at a time IN THIS PROCESS: two of them at once would read the
  // session's document and then both write it - Firestore lets one through and makes the other
  // start again after a wait. Across processes that is what happens (and what keeps the session
  // right); inside one, a queue is the same order without the wait (a pipeline's replay starts a
  // wave of visits at once).
  private readonly queues = new Map<string, Promise<unknown>>()

  // One transition of one session.
  private tx<T>(
    sessionId: string,
    fn: (t: SessionTx) => Promise<T>,
    o: { readOnly?: boolean } = {},
  ): Promise<T> {
    const run = (): Promise<T> =>
      transact(this.p.db, (u) => fn(new SessionTx(u, this.o, sessionId, this.clock())), o)
    return o.readOnly ? run() : this.exclusive(sessionId, run)
  }

  // `run`, after whatever this process is doing to the session's document now.
  exclusive<T>(sessionId: string, run: () => Promise<T>): Promise<T> {
    const before = this.queues.get(sessionId) ?? Promise.resolve()
    const mine = before.then(run, run)
    const tail = mine.catch(() => {})
    this.queues.set(sessionId, tail)
    void tail.then(() => {
      if (this.queues.get(sessionId) === tail) this.queues.delete(sessionId)
    })
    return mine
  }

  private withSession(
    sessionId: string,
    fn: (t: SessionTx, state: ISessionState, meta: ISessionMeta) => Promise<void> | void,
  ): Promise<Result> {
    return this.tx(sessionId, async (t) => {
      const s = await t.loaded()
      if (!s) return refused('not_found')
      if (s.meta.ended) return refused('ended')
      await fn(t, s.state, s.meta)
      return ok(true)
    })
  }

  // The session's document, as it is (no transaction; undefined: none, or past its retention).
  async meta(sessionId: string): Promise<ISessionMeta | undefined> {
    const snap = await this.p.session(sessionId).get()
    const meta = snap.exists ? (snap.data() as ISessionMeta) : undefined
    return meta && !(meta.expireAt !== undefined && meta.expireAt <= this.clock())
      ? meta
      : undefined
  }

  // --- the gateway's calls -----------------------------------------------------------------------

  async exists(sessionId: string): Promise<boolean> {
    return Boolean(await this.meta(sessionId))
  }

  // `retentionMs`: how long its documents are kept once it ended (fixed with its options).
  create(
    sessionId: string,
    options: ISessionOptions,
    retentionMs: number,
    first?: IUserMessage,
  ): Promise<Result> {
    return this.tx(sessionId, async (t) => {
      // The document itself, not `loaded`: an id past its retention is not made again until its
      // documents are gone.
      if (await t.u.get(t.root)) {
        return ok(true)
      }
      const state = initialState(sessionId, options)
      const meta: ISessionMeta = {
        sessionId,
        ended: false,
        stopping: 0,
        idleSince: t.now,
        retentionMs,
        turnTimeoutMs: options.turnTimeoutMs,
        maxTurnAttempts: options.maxTurnAttempts,
        outboxSeq: 0,
        ord: 0,
        childOrd: 0,
        timerSeq: 0,
        live: 0,
        ...(isOrchestrated(options) ? { orchestrated: true as const } : {}),
        ...(choosesMode(options) ? { auto: true as const } : {}),
      }
      t.init(state, meta)
      if (first) {
        acceptMessage(state, first)
      }
      await t.pump(state, meta)
      return ok(true)
    })
  }

  // What the session did with it: the gateway's answer to a steer says so.
  message(sessionId: string, message: IUserMessage): Promise<Result<AcceptResult>> {
    return this.tx(sessionId, async (t) => {
      const s = await t.loaded()
      if (!s) return refused('not_found')
      if (s.meta.ended) return refused('ended')
      const accepted = acceptMessage(s.state, message)
      await t.pump(s.state, s.meta)
      return ok(accepted)
    })
  }

  // A client's answer to one of the turn's own items (the reducer is the authority: an item a
  // child answers, or one the turn does not wait for, is refused there).
  answer(sessionId: string, answer: IAnswer): Promise<Result> {
    return this.withSession(sessionId, async (t, state, meta) => {
      acceptAnswer(state, { ...answer, by: 'client' })
      await t.pump(state, meta)
    })
  }

  // A client's answer to an item a child waits for (the gateway checked the child is this
  // session's: childOwnerOf). The child's wait (swarm-shared's child-state.ts) is the authority.
  answerChild(sessionId: string, workflowId: string, answer: IAnswer): Promise<Result> {
    return this.tx(sessionId, async (t) => {
      const s = await t.loaded()
      if (!s) return refused('not_found')
      // Not a child of this session, or one that is over (its wait closed with it): nothing waits.
      const child = await t.child(workflowId)
      if (!child) {
        return refused('child_ended')
      }
      const wait = await t.waitOf(workflowId)
      if (wait.closed) {
        return refused('child_ended')
      }
      acceptChildAnswer(wait, { ...answer, by: 'client' })
      if (child.state === 'waiting' && childReady(wait)) {
        await t.resumeChild(s.state, s.meta, child, wait)
      } else {
        await putBlob(t.u, this.p.blob(sessionId, `wait.${workflowId}`), wait)
      }
      await t.pump(s.state, s.meta)
      return ok(true)
    })
  }

  stop(sessionId: string, stop: IStopRequest): Promise<Result> {
    return this.withSession(sessionId, async (t, state, meta) => {
      const parked = state.parked
      acceptStop(state, stop, t.now)
      if (parked && !state.parked) {
        // The parked turn ended as stopped (no task of it runs: nothing to tell); its children
        // are stopped (a waiting one at once, a working one at its heartbeat).
        await t.stopChildren(state, meta)
      }
      // An orchestrated turn being stopped: its graph is told to abort (its visits with it).
      if (state.running && state.stopping) {
        const graph = await t.child(graphWorkflowIdOf(sessionId, state.running.turn))
        if (graph) await t.stopChild(state, meta, graph)
      }
      await t.pump(state, meta)
    })
  }

  // The state query: one consistent read of the session's document and its state.
  view(sessionId: string): Promise<Result<ISessionView>> {
    return this.tx(
      sessionId,
      async (t) => {
        const s = await t.loaded()
        return s ? ok(view(s.state, s.meta.ended)) : refused('not_found')
      },
      { readOnly: true },
    )
  }

  async parkedItem(sessionId: string, itemId: string): Promise<IParkedRow | undefined> {
    return (await this.meta(sessionId)) ? parkedItem(this.p, sessionId, itemId) : undefined
  }

  async calls(sessionId: string, by: 'subagent' | 'pipeline'): Promise<IParkedRow[]> {
    return (await this.meta(sessionId)) ? parkedAnsweredBy(this.p, sessionId, by) : []
  }

  // --- the timer ---------------------------------------------------------------------------------

  // The timer task fired (`at`: the deadline it was armed for): the idle end of a session whose
  // time is up, and the next timer armed. Returns what else is due.
  timer(
    sessionId: string,
    at: number | undefined,
  ): Promise<{ watchdog: boolean; purge: boolean } | undefined> {
    return this.tx(sessionId, async (t) => {
      // The document as it is: a session past its retention still has its purge to do.
      const meta = await t.u.get<ISessionMeta>(t.root)
      if (!meta) return undefined
      if (meta.expireAt !== undefined && meta.expireAt <= t.now) {
        return { watchdog: false, purge: true }
      }
      const s = await t.loaded()
      if (!s) return undefined
      // The timer that was on its way has arrived (or was lost and is overdue): the next
      // deadline gets a task of its own.
      if (s.meta.timerAt !== undefined && (s.meta.timerAt === at || s.meta.timerAt <= t.now)) {
        delete s.meta.timerAt
      }
      const idle = idleDeadlineOf(s.state, s.meta)
      if (idle !== undefined && t.now >= idle) {
        // As a stop with end: a parked turn ends as stopped (its turn.ended written, its items
        // closed), the queue is dropped, the session ends.
        acceptStop(s.state, { end: true, at: t.now }, t.now)
        await t.stopChildren(s.state, s.meta)
      }
      const watchdog = s.meta.watchdogAt !== undefined && t.now >= s.meta.watchdogAt
      if (watchdog) {
        // The watchdog looks now; its next look is set by the save below, from now.
        delete s.meta.watchdogAt
      }
      await t.pump(s.state, s.meta)
      return { watchdog, purge: false }
    })
  }

  // What the watchdog checks.
  async live(sessionId: string): Promise<ILive | undefined> {
    const meta = await this.meta(sessionId)
    if (!meta) return undefined
    const children =
      meta.live > 0
        ? (await this.p.children(sessionId).get()).docs
            .map((d) => d.data() as IChildRecord)
            .filter((c) => LIVE.has(c.state))
            .sort((a, b) => a.ord - b.ord)
        : []
    return {
      sessionId,
      ...(meta.currentTurn !== undefined ? { turn: meta.currentTurn, k: meta.currentK } : {}),
      ...(meta.currentTurn !== undefined && meta.graphTurn === meta.currentTurn
        ? { graph: true as const }
        : {}),
      ...(meta.phaseAt !== undefined ? { phaseAt: meta.phaseAt } : {}),
      maxTurnAttempts: meta.maxTurnAttempts,
      children,
    }
  }

  async phaseOf(sessionId: string, scope: string, k: number): Promise<IPhaseDoc | undefined> {
    const snap = await this.p.phase(sessionId, scope, k).get()
    return snap.exists ? (snap.data() as IPhaseDoc) : undefined
  }

  // An attempt of a phase begins: counted (the attempts of a phase are the session's count, not
  // the queue's), unless the phase has its outcome already.
  beginAttempt(
    sessionId: string,
    scope: string,
    k: number,
    // Which of the phase's tasks this is: 0 for the first, n for the one the watchdog enqueued as
    // its n-th redrive.
    generation = 0,
  ): Promise<{ applied: string } | { attempts: number; max: number; timeoutMs: number }> {
    return this.tx(sessionId, async (t) => {
      // No document for a session nobody created (or one that is gone).
      const meta = await t.meta()
      if (!meta) return { applied: 'gone' }
      const phase = await t.phase(scope, k)
      if (phase?.status) return { applied: phase.status }
      // A task the watchdog replaced: the redrive is the phase's task now, and this one is done
      // (answered 2xx, not counted) - a phase has one task that retries, never two.
      if (generation < (phase?.redrives ?? 0)) return { applied: 'superseded' }
      const next = await t.setPhase(scope, k, {
        attempts: (phase?.attempts ?? 0) + 1,
        at: t.now,
      })
      return { attempts: next.attempts, max: meta.maxTurnAttempts, timeoutMs: meta.turnTimeoutMs }
    })
  }

  // An attempt that was not one (its worker was told to shut down before it could run): not
  // counted.
  uncountAttempt(sessionId: string, scope: string, k: number): Promise<void> {
    return this.tx(sessionId, async (t) => {
      const phase = await t.phase(scope, k)
      if (phase && !phase.status && phase.attempts > 0) {
        await t.setPhase(scope, k, { attempts: phase.attempts - 1 })
      }
    })
  }

  // The watchdog found a phase's task gone or silent: the task is enqueued again under a new name
  // (a task's name is used once). Only for the phase that still runs.
  redrive(
    sessionId: string,
    what: { turn: number; k: number } | { child: string; k: number } | { pipeline: string },
  ): Promise<boolean> {
    return this.tx(sessionId, async (t) => {
      const s = await t.loaded()
      if (!s) return false
      if ('turn' in what) {
        if (s.meta.currentTurn !== what.turn || s.meta.currentK !== what.k) return false
        const scope = turnScope(what.turn)
        if (await t.applied(scope, what.k)) return false
        const phase = await t.setPhase(scope, what.k, {
          redrives: ((await t.phase(scope, what.k))?.redrives ?? 0) + 1,
          at: t.now,
        })
        t.effect({
          kind: 'task',
          task: 'turn',
          name: `${turnTaskOf(sessionId, what.turn, what.k)}-r${phase.redrives}`,
          body: { sessionId, turn: what.turn, k: what.k, r: phase.redrives },
        })
      } else if ('child' in what) {
        const c = await t.child(what.child)
        if (!c || !LIVE.has(c.state) || c.k !== what.k) return false
        const scope = childScope(what.child)
        if (await t.applied(scope, what.k)) return false
        const phase = await t.setPhase(scope, what.k, {
          redrives: ((await t.phase(scope, what.k))?.redrives ?? 0) + 1,
          at: t.now,
        })
        t.effect({
          kind: 'task',
          task: 'child',
          name: `${childTaskOf(what.child, what.k)}-r${phase.redrives}`,
          body: { sessionId, workflowId: what.child, k: what.k, r: phase.redrives },
        })
      } else {
        const c = await t.child(what.pipeline)
        if (!c || c.kind !== 'pipeline' || !LIVE.has(c.state)) return false
        const scope = childScope(what.pipeline)
        const phase = await t.setPhase(scope, 0, {
          redrives: ((await t.phase(scope, 0))?.redrives ?? 0) + 1,
          at: t.now,
        })
        await t.setChild(s.meta, what.pipeline, { at: t.now })
        t.effect({
          kind: 'task',
          task: 'pipeline',
          // Named by the redrive alone: the watchdog finds it whatever settled since.
          name: pipelineRedriveOf(what.pipeline, phase.redrives),
          body: { sessionId, workflowId: what.pipeline },
        })
      }
      await t.save(s.state, s.meta)
      return true
    })
  }

  // --- a turn's task -----------------------------------------------------------------------------

  async turnPhase(sessionId: string, turn: number, k: number): Promise<TurnPhase> {
    const done = (await this.phaseOf(sessionId, turnScope(turn), k))?.status
    if (done) return { applied: done }
    const meta = await this.meta(sessionId)
    if (!meta || meta.currentTurn !== turn || meta.currentK !== k) {
      return { gone: true }
    }
    const input = await readBlob<ITurnInput>(this.p.db, this.p.blob(sessionId, 'phase'))
    // The input is the phase's own: a session that moved on meanwhile wrote another.
    if (!input || input.turn !== turn) return { gone: true }
    // An orchestrated turn whose graph runs: its outcome is the graph's (nothing to run here).
    if (meta.graphTurn === turn) return { applied: 'graph' }
    return {
      input,
      stopping: meta.stopping === turn,
      ...(meta.orchestrated && k === 0 && !input.answers ? { orchestrated: true as const } : {}),
      ...(meta.auto && k === 0 && !input.answers ? { auto: true as const } : {}),
    }
  }

  // Steering: the running turn's steering list from `from` on, for an attempt of its phase `k`
  // (what it sends to its run's control). Null for an attempt of anything but the phase that
  // runs now - a turn that is over or went on to another phase, one being stopped: a stale
  // attempt is sent nothing. One consistent read, nothing written.
  steering(
    sessionId: string,
    turn: number,
    k: number,
    from: number,
  ): Promise<IUserMessage[] | null> {
    return this.tx(
      sessionId,
      async (t) => {
        const s = await t.loaded()
        if (!s || s.meta.ended || s.meta.phase?.turn !== turn || s.meta.phase.k !== k) {
          return null
        }
        return steeringFor(s.state, turn, from) ?? null
      },
      { readOnly: true },
    )
  }

  // Should an attempt of this turn's phase `k` stop (what its heartbeat and event batches
  // answer)? Yes when the turn is being stopped - and when it is not the phase that runs now: the
  // turn ended (its attempts ran out, the watchdog failed it, the session moved on) or went on to
  // another phase. Such an attempt is a zombie; it must not keep calling tools. One read.
  async turnStopping(sessionId: string, turn: number, k?: number): Promise<boolean> {
    const meta = await this.meta(sessionId)
    if (!meta || meta.currentTurn !== turn || (k !== undefined && meta.currentK !== k)) {
      return true
    }
    return meta.stopping === turn
  }

  turnOutcome(
    sessionId: string,
    turn: number,
    k: number,
    outcome: TurnOutcome,
  ): Promise<{ applied: string }> {
    return this.tx(sessionId, (t) => t.turnOutcome(turn, k, outcome))
  }

  // The running turn's phase `k` fails (its attempts ran out, its task could not be enqueued) -
  // that phase and no other: a turn that went on to its next phase since the caller looked is
  // left alone.
  failRunning(
    sessionId: string,
    turn: number,
    k: number,
    error: string,
  ): Promise<{ applied: string }> {
    return this.tx(sessionId, async (t) => {
      const s = await t.loaded()
      const phase = s?.meta.phase
      if (!s || s.state.running?.turn !== turn || phase?.turn !== turn || phase.k !== k) {
        return { applied: 'gone' }
      }
      return t.turnOutcome(turn, phase.k, { status: 'failed', error })
    })
  }

  // --- a child's task ----------------------------------------------------------------------------

  private async childDoc(sessionId: string, workflowId: string): Promise<IChildRecord | undefined> {
    const snap = await this.p.children(sessionId).doc(docIdOf(workflowId)).get()
    return snap.exists ? (snap.data() as IChildRecord) : undefined
  }

  async childPhase(sessionId: string, workflowId: string, k: number): Promise<ChildPhase> {
    const done = (await this.phaseOf(sessionId, childScope(workflowId), k))?.status
    if (done) return { applied: done }
    if (!(await this.meta(sessionId))) return { gone: true }
    const c = await this.childDoc(sessionId, workflowId)
    const db = this.p.db
    const input = c
      ? await readBlob<ChildInput>(db, this.p.blob(sessionId, `child.${workflowId}`))
      : undefined
    if (!c || !input || c.state === 'ended' || c.k !== k) return { gone: true }
    const answers =
      k > 0
        ? await readBlob<Record<string, IAnswer>>(
            db,
            this.p.blob(sessionId, `answers.${workflowId}`),
          )
        : undefined
    return {
      kind: c.kind,
      input,
      ...(answers ? { answers } : {}),
      stopping: c.state === 'stopping',
    }
  }

  // The same for a child: being stopped, over, waiting for a person (nothing of it runs then), or
  // on another phase than `k`.
  async childStopping(sessionId: string, workflowId: string, k?: number): Promise<boolean> {
    if (!(await this.meta(sessionId))) return true
    const c = await this.childDoc(sessionId, workflowId)
    return (
      !c ||
      c.state === 'stopping' ||
      c.state === 'ended' ||
      c.state === 'waiting' ||
      (k !== undefined && c.k !== k)
    )
  }

  childOutcome(
    sessionId: string,
    workflowId: string,
    k: number,
    outcome: ChildOutcome,
  ): Promise<{ applied: string }> {
    return this.tx(sessionId, async (t) => {
      if (!(await t.meta())) return { applied: 'gone' }
      return t.childOutcome(workflowId, k, outcome)
    })
  }

  // --- a pipeline's replay -----------------------------------------------------------------------

  // The pipeline as its replay needs it: its input, the definition it started with, and the log
  // of what settled, in the one order the session wrote it.
  async pipeline(sessionId: string, workflowId: string): Promise<IPipelineRecord | undefined> {
    if (!(await this.meta(sessionId))) return undefined
    const child = await this.childDoc(sessionId, workflowId)
    if (!child || child.kind !== 'pipeline') return undefined
    const db = this.p.db
    const input = await readBlob<IPipelineInput>(db, this.p.blob(sessionId, `child.${workflowId}`))
    if (!input) return undefined
    const definition = await readBlob<unknown>(
      db,
      this.p.blob(sessionId, `definition.${workflowId}`),
    )
    const settled = (await this.p.settled(sessionId, workflowId).orderBy('n').get()).docs.map(
      (d) => d.data() as ISettledDoc,
    )
    const revisions =
      (await readBlob<Record<number, IRecordedRevision>>(
        db,
        this.p.blob(sessionId, `revisions.${workflowId}`),
      )) ?? {}
    return {
      child,
      input,
      ...(definition !== undefined ? { definition } : {}),
      settled,
      revisions,
    }
  }

  // The definition a pipeline runs with, kept at its first replay: a later deploy may change
  // PIPELINES, a run goes on with the graph it started with. Returns the one on record.
  definePipeline(sessionId: string, workflowId: string, definition: unknown): Promise<unknown> {
    return this.tx(sessionId, async (t) => {
      const ref = this.p.blob(sessionId, `definition.${workflowId}`)
      const old = await getBlob<unknown>(t.u, ref)
      if (old !== undefined) return old
      await putBlob(t.u, ref, definition)
      return definition
    })
  }

  // A replay is done: how many settled entries it took, how many of the engine's events are
  // written (only ever raised).
  advancedPipeline(
    sessionId: string,
    workflowId: string,
    advanced: number,
    written: number,
  ): Promise<void> {
    return this.tx(sessionId, async (t) => {
      const s = await t.loaded()
      const c = await t.child(workflowId)
      if (!s || !c) return
      await t.setChild(s.meta, workflowId, {
        advanced: Math.max(c.advanced ?? 0, advanced),
        written: Math.max(c.written ?? 0, written),
      })
    })
  }

  // A node visit the pipeline's graph engine starts: a child of the session (so a stop reaches
  // it, and an answer to its own park finds it), started once.
  startNodeVisit(
    sessionId: string,
    pipelineWorkflowId: string,
    input: IPipelineNodeInput,
  ): Promise<{ started: boolean }> {
    return this.tx(sessionId, async (t) => {
      const s = await t.loaded()
      const pipeline = await t.child(pipelineWorkflowId)
      if (!s || !pipeline || pipeline.kind !== 'pipeline') return { started: false }
      if (await t.child(input.workflowId)) return { started: true }
      // A pipeline that ended (stopped, failed, its session ended) starts nothing more: a replay
      // that was still going when it ended must not leave a visit nobody waits for.
      if (pipeline.state === 'ended' || s.meta.ended) return { started: false }
      await t.addChild(
        s.meta,
        {
          workflowId: input.workflowId,
          kind: 'node',
          itemId: input.itemId,
          parent: pipelineWorkflowId,
          state: pipeline.state === 'stopping' ? 'stopping' : 'running',
          k: 0,
        },
        input,
      )
      t.effect({
        kind: 'task',
        task: 'child',
        name: childTaskOf(input.workflowId, 0),
        body: { sessionId, workflowId: input.workflowId, k: 0 },
        start: { child: input.workflowId },
      })
      await t.save(s.state, s.meta)
      return { started: true }
    })
  }

  // A visit the engine gave up on (another node of its wave failed): stopped like a session stop
  // stops it.
  stopNodeVisit(sessionId: string, workflowId: string): Promise<void> {
    return this.tx(sessionId, async (t) => {
      const s = await t.loaded()
      const c = await t.child(workflowId)
      if (!s || !c || c.kind !== 'node') return
      await t.stopChild(s.state, s.meta, c)
      await t.pump(s.state, s.meta)
    })
  }

  // --- the Orchestrator mode ---------------------------------------------------------------------

  // The recorded versions of a turn's graph (blobs `graph.<turn>.<version>`): what a node visit is
  // checked against (steps.ts, swarm-shared's orchestratedVisitConfig). Written once per version:
  // a retried or concurrent record returns what is on record.
  async graphVersion(
    sessionId: string,
    turn: number,
    version: number,
  ): Promise<IGraphVersion | undefined> {
    if (!(await this.meta(sessionId))) return undefined
    return readBlob<IGraphVersion>(this.p.db, this.p.blob(sessionId, `graph.${turn}.${version}`))
  }

  recordGraph(sessionId: string, turn: number, row: IGraphVersion): Promise<IGraphVersion> {
    return this.tx(sessionId, async (t) => {
      if (!(await t.meta())) throw new Error('the session is gone')
      const ref = this.p.blob(sessionId, `graph.${turn}.${row.version}`)
      const on = await getBlob<IGraphVersion>(t.u, ref)
      if (on) return on
      await putBlob(t.u, ref, row)
      return row
    })
  }

  // SESSION_MODE=auto: a turn's mode choice (blob `mode.<turn>`), recorded once: a retried or
  // concurrent record returns what is on record.
  async turnMode(sessionId: string, turn: number): Promise<ITurnModeChoice | undefined> {
    if (!(await this.meta(sessionId))) return undefined
    return readBlob<ITurnModeChoice>(this.p.db, this.p.blob(sessionId, `mode.${turn}`))
  }

  recordTurnMode(
    sessionId: string,
    turn: number,
    choice: ITurnModeChoice,
  ): Promise<ITurnModeChoice> {
    return this.tx(sessionId, async (t) => {
      if (!(await t.meta())) throw new Error('the session is gone')
      const ref = this.p.blob(sessionId, `mode.${turn}`)
      const on = await getBlob<ITurnModeChoice>(t.u, ref)
      if (on) return on
      await putBlob(t.u, ref, choice)
      return choice
    })
  }

  // The plan of an orchestrated turn laid out a graph (version 1, recorded): the graph runs as the
  // turn's pipeline child with the recorded definition. Once: a retried start finds the child. A
  // turn being stopped meanwhile ends stopped instead.
  startGraph(
    sessionId: string,
    turn: number,
    plan: { usage: IUsage },
  ): Promise<{ started: boolean }> {
    return this.tx(sessionId, async (t) => {
      const s = await t.loaded()
      const input = await getBlob<ITurnInput>(t.u, this.p.blob(sessionId, 'phase'))
      const recorded = await getBlob<IGraphVersion>(t.u, this.p.blob(sessionId, `graph.${turn}.1`))
      if (
        !s ||
        !input ||
        input.turn !== turn ||
        !recorded ||
        s.state.running?.turn !== turn ||
        s.meta.phase?.turn !== turn ||
        s.meta.phase.k !== 0 ||
        (await t.applied(turnScope(turn), 0))
      ) {
        return { started: false }
      }
      const workflowId = graphWorkflowIdOf(sessionId, turn)
      if (await t.child(workflowId)) return { started: true }
      if (s.state.stopping) {
        await t.turnOutcome(turn, 0, { status: 'stopped' })
        return { started: false }
      }
      await putBlob(t.u, this.p.blob(sessionId, `graphplan.${turn}`), plan.usage)
      await putBlob(t.u, this.p.blob(sessionId, `definition.${workflowId}`), recorded.definition)
      await t.addChild(
        s.meta,
        { workflowId, kind: 'pipeline', itemId: graphItemIdOf(turn), state: 'running', k: 0 },
        orchestratedPipelineInput(s.state, input, recorded.definition),
      )
      s.meta.graphTurn = turn
      t.effect({
        kind: 'task',
        task: 'pipeline',
        name: pipelineTaskOf(workflowId, 0),
        body: { sessionId, workflowId },
        start: { child: workflowId },
      })
      await t.save(s.state, s.meta)
      return { started: true }
    })
  }

  // The editor's answer at one pause of a graph, recorded by the first replay that got it; every
  // replay takes the one on record (two replays at once never hand the engine two answers).
  recordRevision(
    sessionId: string,
    workflowId: string,
    wave: number,
    revision: IRecordedRevision,
  ): Promise<IRecordedRevision> {
    return this.tx(sessionId, async (t) => {
      const ref = this.p.blob(sessionId, `revisions.${workflowId}`)
      const all = (await getBlob<Record<number, IRecordedRevision>>(t.u, ref)) ?? {}
      const on = all[wave]
      if (on) return on
      await putBlob(t.u, ref, { ...all, [wave]: revision })
      return revision
    })
  }

  // A batch of a pipeline's own stream (its engine's events, numbered by its replay). A retried
  // batch writes the same rows over themselves (an event's key is its number): its turn.started
  // alone is inserted once, so the first one's time stands.
  async writeStream(batch: IStreamBatch): Promise<void> {
    const rows = streamBatchRows(batch, this.o.eventMaxBytes)
    const started = rows.filter((r) => r.type === 'turn.started')
    if (started.length) await insertEventsOnce(this.p, started, this.o.eventMaxBytes)
    await appendEvents(
      this.p,
      rows.filter((r) => r.type !== 'turn.started'),
    )
  }

  // --- an attempt's writes -----------------------------------------------------------------------

  // A stream's turn.started (written once: a retry's is a no-op).
  started(stream: string, turn: number, body: Record<string, unknown>): Promise<void> {
    return insertEventsOnce(
      this.p,
      [markerRow({ kind: 'started', stream, turn, body })],
      this.o.eventMaxBytes,
    )
  }
}
