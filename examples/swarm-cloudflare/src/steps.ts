// What a Workflow step does: ONE `agent.run` attempt - examples/swarm's activities (`runTurn`,
// `runSubagent`, `runPipelineNode`) on this platform - with every scale-out hook of the agent
// pointed at the session's Durable Object (the `ISessionPort`, an RPC stub there, an in-process
// object in the unit tests):
//
//   persistence          -> the object's runs (snapshots, fenced by attempt and by the run's fence)
//   persistence.journal  -> the object's journal (fenced the same way): a retried step REPLAYS
//   runLease             -> the object's lease (a TTL by its clock; a newer attempt revokes the
//                           holder) + the run's bind (fresh) or fence (resume)
//   onEvent              -> the object's event log, in batches (its live readers wake at once)
//   sharedLimits         -> a LimiterDO per bucket
//   a stop               -> the answer of the lease's renew and of an event batch: the step aborts
//                           the run, which records `cancelled`
//
// The plan is examples/swarm's `planTurn`: a run on record is resumed (or its result returned, or
// its park reported again), never started again under its id; one that cannot be resumed (bound,
// no plan) is superseded before the turn names its next run. No `cloudflare:*` here: the unit
// tests run it in Node against the real core and a scripted model.
import {
  actionRecordOf,
  addUsage,
  createAgent,
  createRunControl,
  isAuthError,
  isModelCallRefused,
  neutralizeActionRecords,
  pickPipelineRoute,
  renderPipelineNodeInput,
  RunLeaseError,
  withActionRecord,
  type AgentEvent,
  type IAgentConfig,
  type IAgentRunResult,
  type IConversationTurn,
  type IJournalEntry,
  type IPersistence,
  type IRunLease,
  type IRunSnapshot,
  type IToolCatalogEntry,
  type IUsage,
  type ParkAnswer,
  type ParkedItem,
} from '@dudko.dev/agent'
import {
  PIPELINE_TEXT_MAX_CHARS,
  type IAnswer,
  type IChildParked,
  type IParkedRequest,
  type IPipelineCall,
  type IPipelineNodeInput,
  type IStreamBatch,
  type ISubagentCall,
  type ISubagentInput,
  type ITurnHistory,
  type PipelineNodeOutcome,
  type SubagentOutcome,
  type TurnOutcome,
  type TurnResult,
  sumUsage,
  type TurnThinking,
} from 'swarm-shared/workflow'
import {
  chooseTurnMode,
  createSteering,
  GraphRefused,
  graphReviseInputOf,
  orchestratedNodeInput,
  orchestratedVisitConfig,
  planOrchestratedTurn,
  reviseOrchestratedGraph,
  untrustedOf,
  type IGraphReviseResult,
  type IGraphState,
  type IGraphVersion,
  type IPipelineInput,
  type ITurnGraphStore,
  type ITurnModeChoice,
  type IUserMessage,
} from 'swarm-shared'
import type { IAgentSetup } from './agent-config.ts'
import type { IRuntimeConfig } from './config.ts'
import { runIdOf } from './ids.ts'
import { createSharedLimits, type BucketDecision, type IBucketConfig } from './limiter.ts'
import { canonicalJson, needsCatalog, pipelineNodeConfig } from './pipelines.ts'
import type { ChildOutcome, ChildPhase, TurnPhase } from './session.ts'
import { eventRowOf, type IEventRow, type IRunBinding, type IRunRow } from './store.ts'
import { childAgentConfig, sessionAgentConfig, type ITurnBudget } from './subagents.ts'

// What the session's history keeps of a turn beyond its input and answer (swarm-shared's
// ITurnHistory): the answer with the runner's record of what the turn did, the input with a
// look-alike made harmless. Only what differs is carried, so a turn that ran no tool returns what
// it returned before. The session's reducer cannot import the core: it is computed here.
export const turnHistoryOf = (
  input: string,
  text: string,
  record: string | undefined,
  ended?: 'stopped',
): ITurnHistory => {
  const historyText = withActionRecord(text, record, ended)
  const historyInput = neutralizeActionRecords(input)
  return {
    ...(historyText !== text ? { historyText } : {}),
    ...(historyInput !== input ? { historyInput } : {}),
  }
}

// Whose stop a heartbeat asks about: the session's running turn, or a child - and the phase the
// step runs (a step of a phase that is no longer the current one is told to stop).
export type StopScope = { turn: number; k?: number } | { child: string; k?: number }

// A step's lease, renewed by its event batch (one RPC for both).
export interface IBatchLease {
  runId: string
  owner: string
  ttlMs: number
}

// What a step needs of the session's object.
export interface ISessionPort {
  started: (stream: string, turn: number, body: Record<string, unknown>) => Promise<void>
  appendEvents: (
    rows: IEventRow[],
    scope: StopScope,
    lease?: IBatchLease,
  ) => Promise<{ stop: boolean; held?: boolean }>
  bindRun: (b: IRunBinding) => Promise<boolean>
  latestRunOfTurn: (stream: string, turn: number) => Promise<IRunRow | undefined>
  nextAttemptBase: (stream: string, turn: number) => Promise<number>
  supersedeRun: (runId: string) => Promise<boolean>
  fenceRun: (runId: string) => Promise<number | undefined>
  writeSnapshot: (s: IRunSnapshot, mode: 'checkpoint' | 'resume') => Promise<boolean>
  loadRun: (runId: string) => Promise<IRunSnapshot | null>
  appendJournal: (runId: string, entry: IJournalEntry) => Promise<boolean>
  loadJournal: (runId: string) => Promise<IJournalEntry[]>
  leaseAcquire: (runId: string, owner: string, ttlMs: number) => Promise<boolean>
  heartbeat: (
    scope: StopScope,
    runId: string,
    owner: string,
    ttlMs: number,
  ) => Promise<{ held: boolean; stop: boolean }>
  leaseRelease: (runId: string, owner: string) => Promise<void>
  turnPhase: (turn: number, k: number) => Promise<TurnPhase>
  turnOutcome: (turn: number, k: number, outcome: TurnOutcome) => Promise<{ applied: string }>
  // The running turn's steering list from `from` on, for a step of phase `k` (null: stale).
  steering: (turn: number, k: number, from: number) => Promise<IUserMessage[] | null>
  childPhase: (workflowId: string, k: number) => Promise<ChildPhase>
  childOutcome: (
    workflowId: string,
    k: number,
    outcome: ChildOutcome,
  ) => Promise<{ applied: string }>
  childStopping: (workflowId: string, k?: number) => Promise<boolean>
  startNodeVisit: (
    pipelineWorkflowId: string,
    input: IPipelineNodeInput,
  ) => Promise<{ started: boolean }>
  stopNodeVisit: (workflowId: string) => Promise<void>
  writeStream: (batch: IStreamBatch) => Promise<void>
  // The Orchestrator mode: a turn's recorded graph versions, and the start of its graph.
  graphVersion: (turn: number, version: number) => Promise<IGraphVersion | null>
  recordGraph: (turn: number, row: IGraphVersion) => Promise<IGraphVersion | null>
  startGraph: (turn: number, plan: { usage: IUsage }) => Promise<{ started: boolean }>
  // SESSION_MODE=auto: a turn's recorded mode choice.
  turnMode: (turn: number) => Promise<ITurnModeChoice | null>
  recordTurnMode: (turn: number, choice: ITurnModeChoice) => Promise<ITurnModeChoice | null>
}

export interface IStepDeps {
  port: (sessionId: string) => ISessionPort
  take?: (bucket: string, cost: number, cfg: IBucketConfig) => Promise<BucketDecision>
  setup: IAgentSetup
  runtime: IRuntimeConfig
  log?: (level: 'warn' | 'error', message: string, fields?: Record<string, unknown>) => void
  // Tests swap them.
  createAgent?: typeof createAgent
  pickRoute?: typeof pickPipelineRoute
  // A unique owner per attempt (the lease's holder).
  owner?: () => string
  // The step's clock - what the lease's writes are timed by (a renew that got no answer stands
  // on the last one only while it holds) - and its wait while it waits for a lease another attempt
  // holds. Default Date.now and a timer; tests move their own time (nothing else of a step reads a
  // clock).
  clock?: () => number
  sleep?: (ms: number) => Promise<void>
  // How often a running turn reads its steering list (default swarm-shared's STEER_POLL_MS), and
  // the wait between two reads (default a timer; tests swap it - resolve early on `signal`).
  steerPollMs?: number
  steerSleep?: (ms: number, signal: AbortSignal) => Promise<void>
}

// A failure that will fail again (a limit, refused credentials, a misconfiguration): the Workflow
// does not retry it (workflows.ts throws it as a NonRetryableError).
export class TurnRefused extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TurnRefused'
  }
}

export class SnapshotFencedError extends Error {
  constructor(runId: string, attempt: number, mode: 'checkpoint' | 'resume') {
    super(
      mode === 'resume'
        ? `run ${runId}: attempt ${attempt} is not above the attempt on record (or the run is not bound) - refusing the resume`
        : `run ${runId}: a newer attempt than ${attempt} is on record (or the run is not bound) - this attempt lost the run`,
    )
    this.name = 'SnapshotFencedError'
  }
}

export class JournalFencedError extends Error {
  constructor(runId: string, attempt: number) {
    super(
      `run ${runId}: attempt ${attempt} may not append to the journal - a newer attempt took the run (or the run is not bound); this attempt lost the run`,
    )
    this.name = 'JournalFencedError'
  }
}

// A child's answer, as the parent's item gets it.
export const SUBAGENT_TEXT_MAX_CHARS = 32_000

// --- the plan: examples/swarm's planTurn -------------------------------------------------------

export type TurnPlan =
  | { kind: 'completed'; row: IRunRow }
  | { kind: 'stopped'; row: IRunRow }
  | { kind: 'parked'; row: IRunRow }
  | { kind: 'resume'; runId: string; attemptBase: number }
  | { kind: 'fresh'; runNo: number; first: boolean; supersedes?: string }

export const planTurn = (latest: IRunRow | undefined, answers: string[] = []): TurnPlan => {
  if (!latest) {
    return { kind: 'fresh', runNo: 1, first: true }
  }
  const snapshot = latest.snapshot
  if (snapshot?.status === 'complete') {
    return { kind: 'completed', row: latest }
  }
  if (snapshot?.status === 'cancelled') {
    return { kind: 'stopped', row: latest }
  }
  if (snapshot?.status === 'waiting' && snapshot.parked) {
    const waits = new Set(snapshot.parked.items.map((i) => i.id))
    if (!answers.some((id) => waits.has(id))) {
      return { kind: 'parked', row: latest }
    }
  }
  if (snapshot?.plan) {
    return { kind: 'resume', runId: latest.runId, attemptBase: latest.attemptBase }
  }
  return { kind: 'fresh', runNo: latest.runNo + 1, first: false, supersedes: latest.runId }
}

// --- the parked items: examples/swarm's requestsOf ----------------------------------------------

export const subagentCallOf = (
  item: ParkedItem,
  subagents: ReadonlySet<string>,
): ISubagentCall | undefined => {
  if (item.kind !== 'tool' || !subagents.has(item.toolName)) {
    return undefined
  }
  const input = (item.input ?? {}) as { task?: unknown; profile?: unknown }
  if (typeof input.task !== 'string') {
    return undefined
  }
  return {
    name: item.toolName,
    task: input.task,
    ...(typeof input.profile === 'string' ? { profile: input.profile } : {}),
  }
}

export const pipelineCallOf = (
  item: ParkedItem,
  pipelines: ReadonlySet<string>,
): IPipelineCall | undefined => {
  if (item.kind !== 'tool' || !pipelines.has(item.toolName)) {
    return undefined
  }
  const input = (item.input ?? {}) as { task?: unknown }
  return typeof input.task === 'string' ? { name: item.toolName, task: input.task } : undefined
}

export const requestsOf = (
  items: ParkedItem[],
  subagents: ReadonlySet<string>,
  pipelines: ReadonlySet<string> = new Set(),
): IParkedRequest[] =>
  items.map((item) => {
    const { id, kind, ...question } = item
    const call = subagentCallOf(item, subagents)
    const pipeline = call ? undefined : pipelineCallOf(item, pipelines)
    return {
      requestId: id,
      kind,
      question,
      ...(call ? { subagent: call } : {}),
      ...(pipeline ? { pipeline } : {}),
    }
  })

export const coreAnswersOf = (answers: Record<string, IAnswer>): Record<string, ParkAnswer> =>
  Object.fromEntries(Object.entries(answers).map(([id, a]) => [id, a.value as ParkAnswer]))

const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err))

// --- the events ---------------------------------------------------------------------------------

export interface IEventWriter {
  push: (event: AgentEvent) => void
  flush: () => Promise<void>
  // What the last batch said of the lease, if it renewed it less than `withinMs` ago (every batch
  // answer that says held is a WRITE of the lease: host.ts `appendEvents`).
  renewedWithin: (withinMs: number) => boolean | undefined
  // The last renew of the lease a batch made (or its refusal), and when it was SENT (this step's
  // clock): the write is no older than that.
  lastRenew: () => { held: boolean; at: number } | undefined
}

// In batches (one RPC per flush, at most `maxBatch` events): a model streams its answer as many
// small deltas. Best effort (retried, then dropped with a log): the snapshot is the durable state,
// and delivery is at-least-once anyway. Each answer says whether the stream is being stopped.
export const createEventWriter = (
  port: ISessionPort,
  o: {
    stream: string
    turn: number
    attemptBase: number
    maxEventBytes: number
    flushMs: number
    scope: StopScope
    onStop: () => void
    onError?: (err: unknown, dropped: number) => void
    // The lease each batch renews (none until the run is bound).
    lease?: () => IBatchLease | undefined
    maxBatch?: number
    retries?: number
    now?: () => number
  },
): IEventWriter => {
  const now = o.now ?? Date.now
  let renewed: { at: number; held: boolean } | undefined
  const maxBatch = o.maxBatch ?? 200
  const retries = o.retries ?? 3
  let buffer: IEventRow[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  let chain: Promise<void> = Promise.resolve()
  const send = async (rows: IEventRow[]): Promise<void> => {
    for (let attempt = 0; ; attempt++) {
      try {
        const lease = o.lease?.()
        const at = now()
        const { stop, held } = await port.appendEvents(rows, o.scope, lease)
        if (stop) o.onStop()
        if (lease && held !== undefined) renewed = { at, held }
        return
      } catch (err) {
        if (attempt >= retries) {
          o.onError?.(err, rows.length)
          return
        }
        await new Promise((r) => setTimeout(r, 100 * 4 ** attempt))
      }
    }
  }
  const flush = (): Promise<void> => {
    if (timer) {
      clearTimeout(timer)
      timer = undefined
    }
    if (buffer.length) {
      const batch = buffer
      buffer = []
      chain = chain.then(() => send(batch))
    }
    return chain
  }
  return {
    push: (event) => {
      const row = eventRowOf(event, o, o.maxEventBytes)
      if (!row) return
      buffer.push(row)
      if (buffer.length >= maxBatch) {
        void flush()
      } else if (!timer) {
        timer = setTimeout(() => void flush(), o.flushMs)
      }
    },
    flush,
    renewedWithin: (withinMs) =>
      renewed && now() - renewed.at < withinMs ? renewed.held : undefined,
    lastRenew: () => renewed,
  }
}

// --- the lease's renew ---------------------------------------------------------------------------

// What a Durable Object stub throws for a call that got no answer (Cloudflare's documented error
// properties): `retryable` - the connection was lost, the object was reset or moved; `overloaded` -
// the object is too busy to take the call. Neither says anything of who holds the lease.
export const isStoreBusy = (err: unknown): boolean => {
  const e = err as { retryable?: unknown; overloaded?: unknown } | null
  return e?.retryable === true || e?.overloaded === true
}

// How long an event batch's answer may stand for the core's renew. Every batch answer that says
// held is a WRITE of the lease (host.ts `appendEvents` renews it in the object, unconditionally -
// tests/lease.test.ts pins that), so a renew that stands on one is at most a third of the TTL
// behind a write, and the next renew writes: a healthy holder writes its lease at least every
// 2 * TTL / 3. (examples/swarm-gcp's batches could answer WITHOUT writing; there the window is a
// sixth.)
export const LEASE_SKIP_SHARE = 3
export const leaseSkipMs = (ttlMs: number): number => Math.floor(ttlMs / LEASE_SKIP_SHARE)

export interface ILeaseRenewer {
  // What the core's `runLease.renew` is answered.
  renew: (runId: string) => Promise<boolean>
  // A write of the lease the object answered elsewhere (the take): whether it held, and when it
  // was SENT (the step's clock).
  confirmed: (held: boolean, at: number) => void
}

// The core renews the lease every TTL / 3 and takes a renew that answers false, throws, or does
// not answer before the lease would run out as a LOST lease (it aborts the run at once). The lease
// runs out one TTL after its last WRITE (store.ts `leaseRenew`: `until`, by the object's clock), and
// a newer attempt takes the run only then. What is answered here keeps those two in step
// (examples/swarm-gcp's `createLeaseRenewer`, the same rule):
//   - an event batch that renewed the lease less than TTL / 3 ago stands for a renew (one call
//     fewer while a run streams; a stop came with the batch's answer too);
//   - a renew the object did not answer (`isStoreBusy`) says nothing about who holds the lease:
//     the last confirmed answer stands, but only while the core's next renew still comes inside
//     the TTL of the last write the object confirmed - after that the error goes to the core,
//     which gives the run up before a newer attempt may take it; a lease the object said was NOT
//     held is never made held by an error;
//   - any other failure goes to the core as it is (a lost lease).
export const createLeaseRenewer = (o: {
  port: Pick<ISessionPort, 'heartbeat'>
  // The step's event writer (its batches renew the lease too).
  writer: () => Pick<IEventWriter, 'renewedWithin' | 'lastRenew'> | undefined
  // The run this step holds, once it holds one.
  bound: () => string | undefined
  scope: StopScope
  owner: string
  ttlMs: number
  clock: () => number
  onStop: () => void
  log: NonNullable<IStepDeps['log']>
  fields?: Record<string, unknown>
}): ILeaseRenewer => {
  const { port, ttlMs, clock, log } = o
  // The last write of the lease the object ANSWERED on this path (the take, the core's renews):
  // whether it held, and when it was SENT - the write is no older than that.
  let confirmed: { held: boolean; at: number } | undefined
  return {
    confirmed: (held, at) => {
      confirmed = { held, at }
    },
    renew: async (runId) => {
      const writer = runId === o.bound() ? o.writer() : undefined
      const recent = writer?.renewedWithin(leaseSkipMs(ttlMs))
      if (recent !== undefined) return recent
      const sent = clock()
      try {
        const { held, stop } = await port.heartbeat(o.scope, runId, o.owner, ttlMs)
        confirmed = { held, at: sent }
        if (stop) o.onStop()
        return held
      } catch (err) {
        // The object would not answer: one bad second must not abort a healthy run, spend an
        // attempt and run its in-flight tool call again. The last write known - this path's, or
        // an event batch's - stands while the next renew (a third of the TTL on) still comes
        // inside its TTL.
        const batch = writer?.lastRenew()
        const last = batch && (!confirmed || batch.at > confirmed.at) ? batch : confirmed
        if (isStoreBusy(err) && last?.held && clock() - last.at < ttlMs - Math.floor(ttlMs / 3)) {
          log('warn', 'a lease renew got no answer from the object: the last one stands', {
            ...o.fields,
            runId,
            error: errorMessage(err),
          })
          return true
        }
        throw err
      }
    },
  }
}

// --- one run attempt ----------------------------------------------------------------------------

type TurnIntent =
  | { kind: 'fresh'; runId: string; runNo: number; attemptBase: number }
  | { kind: 'resume'; runId: string; attemptBase: number }

export interface IRunOne {
  sessionId: string
  // The session - or a child's own stream.
  stream: string
  turn: number
  config: IAgentConfig
  input: string
  history: IConversationTurn[]
  // The page context of the turn's messages (agent.run({ context })): the session's turn only.
  context?: Record<string, string | number | boolean>
  // The thinking the person picked for the turn (agent.run({ thinking })), a resumed one's too:
  // the session's turn only.
  thinking?: TurnThinking
  answers?: Record<string, IAnswer>
  started: Record<string, unknown>
  scope: StopScope
  // The tool names of the session's subagents and pipelines (a child's items are all a client's).
  callNames?: { subagents: ReadonlySet<string>; pipelines: ReadonlySet<string> }
  // The session's own turn, phase `k`: what the user says into it while it runs reaches its run
  // (steering). Never a child's.
  steer?: { k: number }
  // Sees every event of the run (an orchestrated node: the tools it called).
  tap?: (event: AgentEvent) => void
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export const runOne = async (deps: IStepDeps, o: IRunOne): Promise<TurnResult> => {
  const port = deps.port(o.sessionId)
  const { stream, turn } = o
  const log = deps.log ?? (() => {})
  await port.started(stream, turn, o.started)
  const answerIds = Object.keys(o.answers ?? {})
  let latest = await port.latestRunOfTurn(stream, turn)
  let plan = planTurn(latest, answerIds)
  // A fresh run after one that cannot be resumed (no plan on record): that one may still be
  // running somewhere (an attempt the engine gave up on, which does not know it yet). Supersede it
  // first: from then on it writes nothing, so its next journal append fails and the core stops it
  // before any tool call it makes runs. One that put its plan on record meanwhile is resumed.
  if (plan.kind === 'fresh' && plan.supersedes && !(await port.supersedeRun(plan.supersedes))) {
    latest = await port.latestRunOfTurn(stream, turn)
    plan = planTurn(latest, answerIds)
    if (plan.kind === 'fresh') {
      throw new Error(`turn ${turn}: its latest run changed while the turn planned the next one`)
    }
  }
  const requests = (items: ParkedItem[]): IParkedRequest[] =>
    o.callNames
      ? requestsOf(items, o.callNames.subagents, o.callNames.pipelines)
      : requestsOf(items, new Set(), new Set())
  // What the run on record delivered of the turn's steering list (its snapshot's userUpdates): a
  // retry that returns its result reports it; a resume starts from it.
  const had = latest?.snapshot?.userUpdates?.length ?? 0
  const hadSteered = o.steer && had > 0 ? { steered: had } : {}
  if (plan.kind === 'completed') {
    const s = plan.row.snapshot!
    return {
      status: 'completed',
      runId: s.runId,
      attempt: s.attempt ?? 1,
      text: s.text ?? '',
      usage: s.usage,
      ...hadSteered,
    }
  }
  if (plan.kind === 'stopped') {
    const s = plan.row.snapshot!
    return {
      status: 'stopped',
      runId: s.runId,
      attempt: s.attempt ?? 1,
      usage: s.usage,
      ...hadSteered,
    }
  }
  if (plan.kind === 'parked') {
    const s = plan.row.snapshot!
    return {
      status: 'parked',
      runId: s.runId,
      attempt: s.attempt ?? 1,
      turnAttempt: plan.row.attemptBase + (s.attempt ?? 1),
      requests: requests(s.parked?.items ?? []),
      ...hadSteered,
    }
  }
  const intent: TurnIntent =
    plan.kind === 'resume'
      ? plan
      : {
          kind: 'fresh',
          runId: await runIdOf(stream, turn, plan.runNo),
          runNo: plan.runNo,
          attemptBase: plan.first ? 0 : await port.nextAttemptBase(stream, turn),
        }

  // A user's stop: abort the run, which then writes its 'cancelled' snapshot. A lost lease is
  // something else - the core aborts the run itself, and nothing more is written.
  const stop = new AbortController()
  const onStop = (): void => {
    if (!stop.signal.aborted) stop.abort(new Error(`turn ${turn} stopped by the user`))
  }
  const owner = deps.owner?.() ?? `step-${crypto.randomUUID()}`
  const ttlMs = deps.runtime.leaseTtlMs
  const clock = deps.clock ?? Date.now
  const wait = deps.sleep ?? sleep
  let bound: string | undefined
  // Set the moment the core gives the run up (its `lease.lost` event, dispatched before the run's
  // signal is aborted): a run that gave up holds nothing, so from then on no batch renews the lease
  // (every batch answer that says held is a WRITE of it - host.ts `appendEvents`). Its events are
  // still sent and written above the run's fence; only the lease stays where its last write left it.
  let gaveUp = false
  const renewer = createLeaseRenewer({
    port,
    writer: () => writer,
    bound: () => bound,
    scope: o.scope,
    owner,
    ttlMs,
    clock,
    onStop,
    log,
    fields: { stream, turn },
  })
  const lease: IRunLease = {
    ttlMs,
    owner,
    acquire: async (runId) => {
      if (runId !== intent.runId || (bound && bound !== runId)) {
        return false
      }
      // Held by an older attempt: it is revoked now, and lets go at its next renew - or, if it is
      // gone, its lease runs out. Wait for that (up to twice the TTL), then take it.
      const deadline = clock() + 2 * ttlMs
      let sent = clock()
      while (!(await port.leaseAcquire(runId, owner, ttlMs))) {
        if (clock() > deadline) {
          log('warn', 'the run is held by another attempt', { stream, turn, runId })
          return false
        }
        await wait(Math.max(100, Math.floor(ttlMs / 4)))
        sent = clock()
      }
      if (intent.kind === 'resume') {
        if ((await port.fenceRun(runId)) === undefined) {
          await port.leaseRelease(runId, owner)
          return false
        }
      } else if (
        !(await port.bindRun({
          runId,
          stream,
          turn,
          runNo: intent.runNo,
          attemptBase: intent.attemptBase,
        }))
      ) {
        await port.leaseRelease(runId, owner)
        return false
      }
      bound = runId
      renewer.confirmed(true, sent)
      return true
    },
    renew: renewer.renew,
    release: (runId) => port.leaseRelease(runId, owner),
  }
  const write = async (s: IRunSnapshot, mode: 'checkpoint' | 'resume'): Promise<void> => {
    if (!(await port.writeSnapshot(s, mode))) {
      throw new SnapshotFencedError(s.runId, s.attempt ?? 1, mode)
    }
  }
  const persistence: IPersistence = {
    onRunStart: (s) => write(s, 'checkpoint'),
    onStepComplete: (s) => write(s, 'checkpoint'),
    onRunComplete: (s) => write(s, 'checkpoint'),
    onRunResume: (s) => write(s, 'resume'),
    loadRun: (runId) => port.loadRun(runId),
    journal: {
      append: async (runId, entry) => {
        if (!(await port.appendJournal(runId, entry))) {
          throw new JournalFencedError(runId, entry.attempt)
        }
      },
      load: (runId) => port.loadJournal(runId),
    },
  }
  const limits =
    deps.runtime.limiter && deps.take
      ? { sharedLimits: createSharedLimits(deps.take, deps.runtime.limiter) }
      : {}
  const writer = createEventWriter(port, {
    stream,
    turn,
    attemptBase: intent.attemptBase,
    maxEventBytes: deps.runtime.eventMaxBytes,
    flushMs: deps.runtime.eventFlushMs,
    scope: o.scope,
    onStop,
    onError: (err, dropped) =>
      log('warn', 'events dropped', { stream, turn, dropped, error: errorMessage(err) }),
    lease: () => (bound && !gaveUp ? { runId: bound, owner, ttlMs } : undefined),
    now: clock,
  })
  // Steering: the run gets a control; what the user says into the turn is read from the object
  // and sent to it - from what the run on record has already (a resumed run: its snapshot's
  // userUpdates; a fresh one: nothing), each message once, in order.
  const control = o.steer ? createRunControl() : undefined
  let steerFailed = false
  const steerPhase = o.steer?.k
  const steering =
    control && steerPhase !== undefined
      ? createSteering({
          control,
          fetch: async (from) => (await port.steering(turn, steerPhase, from)) ?? undefined,
          base: intent.kind === 'resume' ? had : 0,
          ...(deps.steerPollMs !== undefined ? { intervalMs: deps.steerPollMs } : {}),
          // Its own timer, not `sleep`: that one is the lease's wait (tests move their time with it).
          ...(deps.steerSleep ? { sleep: deps.steerSleep } : {}),
          onError: (err) => {
            if (!steerFailed) {
              steerFailed = true
              log('warn', 'steering: the session could not be read', {
                stream,
                turn,
                error: errorMessage(err),
              })
            }
          },
        })
      : undefined
  const steeredOut = (): { steered?: number; steeredIds?: string[] } => {
    if (!steering) return {}
    const n = steering.delivered()
    const delivered = steering.deliveredIds()
    return {
      ...(n > 0 ? { steered: n } : {}),
      ...(delivered?.length ? { steeredIds: delivered } : {}),
    }
  }
  let last: { attempt?: number } = {}
  const onEvent = (event: AgentEvent): void => {
    o.tap?.(event)
    if (event.type === 'lease.lost') gaveUp = true
    writer.push(steering ? steering.event(event) : event)
    last = { attempt: event.attempt }
    if (event.type === 'log' && (event.level === 'error' || event.level === 'warn')) {
      // Its text may quote a model or a tool: logged as a field (redacted and clipped, redact.ts).
      log(event.level, 'the agent logged', { runId: event.runId, message: event.message })
    }
  }
  const agent = await (deps.createAgent ?? createAgent)({
    ...o.config,
    persistence,
    runLease: lease,
    ...limits,
  })
  await steering?.start()
  let result: IAgentRunResult
  try {
    result = await agent.run(
      intent.kind === 'resume'
        ? {
            input: '',
            resumeFromRunId: intent.runId,
            ...(o.thinking ? { thinking: o.thinking } : {}),
            ...(answerIds.length ? { answers: coreAnswersOf(o.answers!) } : {}),
            signal: stop.signal,
            onEvent,
            ...(control ? { control } : {}),
          }
        : {
            runId: intent.runId,
            input: o.input,
            history: o.history,
            ...(o.context ? { context: o.context } : {}),
            ...(o.thinking ? { thinking: o.thinking } : {}),
            signal: stop.signal,
            onEvent,
            ...(control ? { control } : {}),
          },
    )
  } catch (err) {
    await steering?.stop()
    await writer.flush()
    if (err instanceof RunLeaseError) {
      log('warn', 'turn moved', { stream, turn, runId: intent.runId, reason: errorMessage(err) })
      throw new Error(`turn ${turn} left this attempt: ${errorMessage(err)}`)
    }
    if (stop.signal.aborted) {
      const ran = bound ?? (intent.kind === 'resume' ? intent.runId : undefined)
      const record = actionRecordOf(err)
      const steered = steeredOut()
      return {
        status: 'stopped',
        ...(ran ? { runId: ran } : {}),
        ...(last.attempt ? { attempt: last.attempt } : {}),
        ...(record ? turnHistoryOf(o.input, '', record, 'stopped') : {}),
        ...steered,
      }
    }
    if (isModelCallRefused(err) || isAuthError(err)) {
      throw new TurnRefused(errorMessage(err))
    }
    log('warn', 'turn failed', { stream, turn, runId: intent.runId, error: errorMessage(err) })
    throw err instanceof Error ? err : new Error(String(err))
  } finally {
    await agent.close().catch(() => {})
  }
  await steering?.stop()
  await writer.flush()
  const steered = steeredOut()
  if (result.parked) {
    return {
      status: 'parked',
      runId: result.parked.runId,
      attempt: last.attempt ?? 1,
      turnAttempt: intent.attemptBase + (last.attempt ?? 1),
      requests: requests(result.parked.items),
      ...steered,
    }
  }
  return {
    status: 'completed',
    runId: result.runId ?? intent.runId,
    attempt: last.attempt ?? 1,
    text: result.text,
    usage: result.usage,
    ...(result.compactedHistory ? { compactedHistory: result.compactedHistory } : {}),
    ...turnHistoryOf(o.input, result.text, result.actionRecord),
    ...steered,
  }
}

// --- a session turn's phase ---------------------------------------------------------------------

// One phase of a turn: its input from the object, one attempt, its outcome to the object. The
// step's own result is only the status (the outcome may be large: the object keeps it).
export const runTurnPhase = async (
  deps: IStepDeps,
  sessionId: string,
  turn: number,
  k: number,
): Promise<{ status: string }> => {
  const port = deps.port(sessionId)
  const phase = await port.turnPhase(turn, k)
  if ('applied' in phase) return { status: phase.applied }
  if ('gone' in phase) return { status: 'gone' }
  if (phase.stopping) {
    await port.turnOutcome(turn, k, { status: 'stopped' })
    return { status: 'stopped' }
  }
  const input = phase.input
  const budget: ITurnBudget = {
    ...(input.subagents ? { subagents: { ...input.subagents, dispatched: 0 } } : {}),
    ...(input.pipelines ? { pipelines: { ...input.pipelines, dispatched: 0 } } : {}),
  }
  const { setup } = deps
  const outcome = await runOne(deps, {
    sessionId,
    stream: sessionId,
    turn,
    config: sessionAgentConfig(
      setup.turnConfig ? setup.turnConfig(sessionId, setup.config) : setup.config,
      setup.subagents,
      setup.pipelines,
      budget,
    ),
    input: input.input,
    history: input.history,
    ...(input.answers ? { answers: input.answers } : {}),
    ...(input.context ? { context: input.context } : {}),
    ...(input.thinking ? { thinking: input.thinking } : {}),
    started: {
      messageIds: input.messageIds,
      input: input.input,
    },
    scope: { turn, k },
    // A setup that guards only a turn's input (a classifier in front of a fresh run) says no.
    ...(setup.steering === false ? {} : { steer: { k } }),
    callNames: {
      subagents: new Set(Object.keys(setup.subagents)),
      pipelines: new Set(Object.keys(setup.pipelines)),
    },
  })
  const { applied } = await port.turnOutcome(turn, k, outcome)
  return { status: applied === 'gone' ? outcome.status : applied }
}

// --- a child's phase ------------------------------------------------------------------------------

const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text

// A child whose run parked: it waits for a person when CHILD_ASK=park; under 'deny' a run that
// parks anyway (a deferred tool result) cannot wait - a refusal.
const childParkedOf = (out: TurnResult & { status: 'parked' }, deps: IStepDeps, what: string) => {
  if (deps.runtime.childAsk !== 'park') {
    throw new TurnRefused(`${what} parked: its run cannot wait for answers (CHILD_ASK=deny)`)
  }
  const parked: IChildParked = {
    status: 'parked',
    runId: out.runId,
    attempt: out.attempt,
    requests: out.requests,
  }
  return parked
}

export const runChildPhase = async (
  deps: IStepDeps,
  sessionId: string,
  workflowId: string,
  k: number,
): Promise<{ status: string }> => {
  const port = deps.port(sessionId)
  const phase = await port.childPhase(workflowId, k)
  if ('applied' in phase) return { status: phase.applied }
  if ('gone' in phase) return { status: 'gone' }
  if (phase.stopping) {
    await port.childOutcome(workflowId, k, { status: 'stopped' })
    return { status: 'stopped' }
  }
  const outcome =
    phase.kind === 'subagent'
      ? await runSubagent(deps, workflowId, k, phase.input as ISubagentInput, phase.answers)
      : await runNodeVisit(deps, k, phase.input as IPipelineNodeInput, phase.answers)
  const { applied } = await port.childOutcome(workflowId, k, outcome)
  return { status: applied === 'gone' ? outcome.status : applied }
}

const runSubagent = async (
  deps: IStepDeps,
  workflowId: string,
  k: number,
  input: ISubagentInput,
  answers?: Record<string, IAnswer>,
): Promise<SubagentOutcome | IChildParked> => {
  const profile = deps.setup.subagents[input.name]
  if (!profile) {
    throw new TurnRefused(`subagent "${input.name}" is not configured (SUBAGENTS)`)
  }
  const out = await runOne(deps, {
    sessionId: input.sessionId,
    stream: input.stream,
    turn: 1,
    config: childAgentConfig(deps.setup.config, profile, deps.setup.modelOf, deps.runtime.childAsk),
    input: input.task,
    history: [],
    ...(answers ? { answers } : {}),
    started: {
      input: input.task,
      name: input.name,
      parent: { sessionId: input.sessionId, turn: input.turn, runId: input.parentRunId },
      itemId: input.itemId,
    },
    scope: { child: workflowId, k },
  })
  if (out.status === 'parked') {
    return childParkedOf(out, deps, `subagent "${input.name}"`)
  }
  if (out.status === 'completed') {
    return {
      status: 'completed',
      runId: out.runId,
      attempt: out.attempt,
      text: out.text.slice(0, SUBAGENT_TEXT_MAX_CHARS),
      usage: out.usage,
    }
  }
  return out
}

// The tools of the servers a node mounts whole, as the worker finds them (a node that names one
// tool of a server and whole servers needs their names for its allowlist).
const catalogOf = async (
  deps: IStepDeps,
  servers: readonly string[],
): Promise<IToolCatalogEntry[]> => {
  const base = deps.setup.config
  const probe = await (deps.createAgent ?? createAgent)({
    clientName: base.clientName,
    model: base.model,
    mcpServers: Object.fromEntries(
      Object.entries(base.mcpServers ?? {}).filter(([name]) => servers.includes(name)),
    ),
    maxIterations: 1,
    maxStepsPerTask: 1,
    logLevel: 'none',
  })
  try {
    return probe.listTools()
  } finally {
    await probe.close().catch(() => {})
  }
}

const runNodeVisit = async (
  deps: IStepDeps,
  k: number,
  input: IPipelineNodeInput,
  answers?: Record<string, IAnswer>,
): Promise<PipelineNodeOutcome | IChildParked> => {
  if (input.orchestrated) {
    return runOrchestratedVisit(deps, k, input)
  }
  const pipeline = deps.setup.pipelines[input.pipeline]
  const node = pipeline?.definition.nodes.find((n) => n.id === input.node.id)
  if (!pipeline || !node) {
    throw new TurnRefused(
      `pipeline "${input.pipeline}" has no node "${input.node.id}" (PIPELINES changed)`,
    )
  }
  if (canonicalJson(node) !== canonicalJson(input.node)) {
    throw new TurnRefused(
      `pipeline "${input.pipeline}": node "${input.node.id}" is not the node the run was planned with (PIPELINES changed)`,
    )
  }
  const catalog = needsCatalog(node) ? await catalogOf(deps, node.mcpServers ?? []) : []
  const config = pipelineNodeConfig(
    deps.setup.config,
    node,
    deps.setup.modelOf,
    catalog,
    deps.runtime.childAsk,
  )
  const text = renderPipelineNodeInput(input.input)
  const out = await runOne(deps, {
    sessionId: input.sessionId,
    stream: input.stream,
    turn: 1,
    config,
    input: text,
    history: [],
    ...(answers ? { answers } : {}),
    started: {
      input: clip(text, PIPELINE_TEXT_MAX_CHARS),
      pipeline: input.pipeline,
      nodeId: input.node.id,
      visit: input.input.visit,
      from: input.input.from.map((f) => f.nodeId),
      parent: { sessionId: input.sessionId, turn: input.turn },
      itemId: input.itemId,
      workflowId: input.workflowId,
    },
    scope: { child: input.workflowId, k },
  })
  if (out.status === 'parked') {
    return childParkedOf(out, deps, `pipeline "${input.pipeline}": node "${input.node.id}"`)
  }
  if (out.status !== 'completed') {
    return out
  }
  const answer = clip(out.text, PIPELINE_TEXT_MAX_CHARS)
  if (!node.routes?.length) {
    return {
      status: 'completed',
      runId: out.runId,
      attempt: out.attempt,
      text: answer,
      usage: out.usage,
    }
  }
  // The route call, where the node ran (the core's runner contract), after the run - so outside
  // its lease: a stop is read before it; a crash after it asks the router again on the retry.
  if (await deps.port(input.sessionId).childStopping(input.workflowId, k)) {
    return { status: 'stopped', runId: out.runId, attempt: out.attempt, usage: out.usage }
  }
  const limits =
    deps.runtime.limiter && deps.take
      ? { sharedLimits: createSharedLimits(deps.take, deps.runtime.limiter) }
      : {}
  try {
    const picked = await (deps.pickRoute ?? pickPipelineRoute)(node, out.text, {
      config: { ...config, ...limits },
    })
    return {
      status: 'completed',
      runId: out.runId,
      attempt: out.attempt,
      text: answer,
      usage: addUsage(out.usage, picked.usage),
      ...(picked.route ? { route: picked.route } : {}),
    }
  } catch (err) {
    deps.log?.('warn', 'route call failed', { node: node.id, error: errorMessage(err) })
    return {
      status: 'completed',
      runId: out.runId,
      attempt: out.attempt,
      text: answer,
      usage: out.usage,
    }
  }
}

// --- the Orchestrator mode ---------------------------------------------------------------------

// The record of one turn's graph versions, in the session's object.
const turnGraphs = (port: ISessionPort, turn: number): ITurnGraphStore => ({
  version: async (v) => (await port.graphVersion(turn, v)) ?? undefined,
  record: async (row) => {
    const stored = await port.recordGraph(turn, row)
    if (!stored) throw new TurnRefused(`turn ${turn}: the session is gone`)
    return stored
  },
})

// A refusal of the rules (swarm-shared's GraphRefused) fails at once.
const refusing = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof GraphRefused) throw new TurnRefused(err.message)
    if (isModelCallRefused(err) || isAuthError(err)) throw new TurnRefused(errorMessage(err))
    throw err
  }
}

// The session's agent, for its two calls outside a run (the planner, the editor).
const withSessionAgent = async <T>(
  deps: IStepDeps,
  sessionId: string,
  fn: (agent: Awaited<ReturnType<typeof createAgent>>) => Promise<T>,
): Promise<T> => {
  const { setup } = deps
  const agent = await (deps.createAgent ?? createAgent)(
    sessionAgentConfig(
      setup.turnConfig ? setup.turnConfig(sessionId, setup.config) : setup.config,
      setup.subagents,
      setup.pipelines,
      {},
    ),
  )
  try {
    return await fn(agent)
  } finally {
    await agent.close().catch(() => {})
  }
}

// The step `mode` of a turn of a SESSION_MODE=auto session (swarm-shared's chooseTurnMode): the
// core's chooseMode on the turn's input (the session agent's decision model first, then its
// language model, 'plan' when both fail), RECORDED in the object before it is answered, and the
// turn.started marker written with it (`mode`). A retry finds the choice on record; the step's
// result is cached by the engine, so a replay never asks again. `orchestrator`: the instance goes on
// with the step `plan`; `plan`: with the turn's phase 0.
export const runModeStep = async (
  deps: IStepDeps,
  sessionId: string,
  turn: number,
): Promise<{ status: string }> => {
  const port = deps.port(sessionId)
  const phase = await port.turnPhase(turn, 0)
  if ('applied' in phase) return { status: phase.applied }
  if ('gone' in phase) return { status: 'gone' }
  if (phase.stopping) {
    await port.turnOutcome(turn, 0, { status: 'stopped' })
    return { status: 'stopped' }
  }
  const input = phase.input
  const on = await port.turnMode(turn)
  const choice =
    on ??
    (await refusing(() =>
      withSessionAgent(deps, sessionId, (agent) =>
        chooseTurnMode({
          store: {
            recorded: async () => (await port.turnMode(turn)) ?? undefined,
            record: async (c) => {
              const stored = await port.recordTurnMode(turn, c)
              if (!stored) throw new TurnRefused(`turn ${turn}: the session is gone`)
              return stored
            },
          },
          choose: (options) => agent.chooseMode(options),
          input: input.input,
          history: input.history,
        }),
      ),
    ))
  await port.started(sessionId, turn, {
    messageIds: input.messageIds,
    input: input.input,
    mode: choice,
  })
  return { status: choice.mode }
}

// The step `plan` of an orchestrated turn (swarm-shared's planOrchestratedTurn): the core's
// planGraph on the turn's input; a graph is checked, recorded as version 1 in the object and run
// as the turn's pipeline child (`graph`: the instance then waits for it); no graph (`plain`): the
// turn runs as an ordinary one, its phase 0. A retry finds the graph on record.
export const runPlanStep = async (
  deps: IStepDeps,
  sessionId: string,
  turn: number,
): Promise<{ status: string }> => {
  const port = deps.port(sessionId)
  const phase = await port.turnPhase(turn, 0)
  if ('applied' in phase) return { status: phase.applied }
  if ('gone' in phase) return { status: 'gone' }
  if (phase.stopping) {
    await port.turnOutcome(turn, 0, { status: 'stopped' })
    return { status: 'stopped' }
  }
  const input = phase.input
  await port.started(sessionId, turn, { messageIds: input.messageIds, input: input.input })
  const store = turnGraphs(port, turn)
  const plan = await refusing(() =>
    withSessionAgent(deps, sessionId, (agent) =>
      planOrchestratedTurn({
        store,
        base: deps.setup.config,
        plan: (options) => agent.planGraph(options),
        input: input.input,
        history: input.history,
        announce: (event) =>
          port.writeStream({
            stream: sessionId,
            turn,
            turnAttempt: 0,
            events: [{ seq: 1, event }],
          }),
      }),
    ),
  )
  if (plan.kind !== 'graph') return { status: 'plain' }
  // SESSION_MODE=auto: the graph's turn carries what its mode choice cost too.
  const chosen = await port.turnMode(turn)
  const { started } = await port.startGraph(turn, {
    usage: chosen ? sumUsage(chosen.usage, plan.usage) : plan.usage,
  })
  return { status: started ? 'graph' : 'gone' }
}

// The step `revise <wave>` of an orchestrated turn's graph (swarm-shared's
// reviseOrchestratedGraph): what the person said into the turn since the last pause (read from the
// object, from the messages handed over so far), the editor on the RECORDED version, the swarm's
// approval decision, an applied edit recorded. The step's result is the editor's answer and the
// messages it was handed: a replay hands the engine the same revision at the same pause.
export const runReviseStep = async (
  deps: IStepDeps,
  input: IPipelineInput,
  graph: IGraphState,
  view: Parameters<typeof graphReviseInputOf>[2],
): Promise<{ result: IGraphReviseResult; delivered: string[] }> => {
  const port = deps.port(input.sessionId)
  const said = (await port.steering(input.turn, 0, graph.delivered.length)) ?? []
  const g: IGraphState = {
    ...graph,
    inbox: said.map((m) => ({ id: m.id, text: m.text, at: m.at })),
    delivered: [],
  }
  const reviseInput = graphReviseInputOf(g, input, view)
  const result = await refusing(() =>
    withSessionAgent(deps, input.sessionId, (agent) =>
      reviseOrchestratedGraph({
        store: turnGraphs(port, input.turn),
        base: deps.setup.config,
        propose: (options) => agent.proposeGraphEdit(options),
        input: reviseInput,
      }),
    ),
  )
  return { result, delivered: g.delivered }
}

// One visit of a node of an orchestrated turn's graph: only a node of the version recorded for its
// session and turn runs (swarm-shared's orchestratedVisitConfig), on the session agent's config
// narrowed to it; an ask is a denial. Otherwise a node visit's run: its own stream, a resume from
// its journal, the route call.
const runOrchestratedVisit = async (
  deps: IStepDeps,
  k: number,
  input: IPipelineNodeInput,
): Promise<PipelineNodeOutcome | IChildParked> => {
  const port = deps.port(input.sessionId)
  const version = input.orchestrated?.version ?? 0
  const where = `turn ${input.turn}: node "${String(input.node?.id)}"`
  const recorded = (await port.graphVersion(input.turn, version)) ?? undefined
  let config: IAgentConfig
  try {
    config = orchestratedVisitConfig(recorded, version, input.node, deps.setup.config, (n) =>
      pipelineNodeConfig(deps.setup.config, n, deps.setup.modelOf, [], 'deny'),
    )
  } catch (err) {
    if (err instanceof GraphRefused) throw new TurnRefused(`${where}: ${err.message}`)
    throw err
  }
  const node = input.node
  const called = new Set<string>()
  const text = orchestratedNodeInput(node, renderPipelineNodeInput(input.input))
  const out = await runOne(deps, {
    sessionId: input.sessionId,
    stream: input.stream,
    turn: 1,
    config,
    input: text,
    history: [],
    tap: (event) => {
      if (event.type === 'step.complete') {
        for (const call of event.result.toolCalls) called.add(call.name)
      }
    },
    started: {
      input: clip(text, PIPELINE_TEXT_MAX_CHARS),
      pipeline: input.pipeline,
      nodeId: node.id,
      visit: input.input.visit,
      from: input.input.from.map((f) => f.nodeId),
      parent: { sessionId: input.sessionId, turn: input.turn },
      itemId: input.itemId,
      workflowId: input.workflowId,
      version,
    },
    scope: { child: input.workflowId, k },
  })
  if (out.status === 'parked') {
    throw new TurnRefused(`${where} parked: a node of a graph cannot wait for answers`)
  }
  if (out.status !== 'completed') return out
  // Every attempt's tool calls (a resumed run's earlier steps are in its snapshot).
  const row = await port.latestRunOfTurn(input.stream, 1)
  for (const step of row?.snapshot?.trace ?? []) {
    for (const call of step.toolCalls ?? []) called.add(call.name)
  }
  const untrusted = untrustedOf(called)
  const answer = clip(out.text, PIPELINE_TEXT_MAX_CHARS)
  const base = {
    status: 'completed' as const,
    runId: out.runId,
    attempt: out.attempt,
    text: answer,
    ...(untrusted.length ? { untrusted } : {}),
  }
  if (!node.routes?.length) return { ...base, usage: out.usage }
  if (await port.childStopping(input.workflowId, k)) {
    return { status: 'stopped', runId: out.runId, attempt: out.attempt, usage: out.usage }
  }
  const limits =
    deps.runtime.limiter && deps.take
      ? { sharedLimits: createSharedLimits(deps.take, deps.runtime.limiter) }
      : {}
  try {
    const picked = await (deps.pickRoute ?? pickPipelineRoute)(node, out.text, {
      config: { ...config, ...limits },
    })
    return {
      ...base,
      usage: addUsage(out.usage, picked.usage),
      ...(picked.route ? { route: picked.route } : {}),
    }
  } catch (err) {
    deps.log?.('warn', 'route call failed', { node: node.id, error: errorMessage(err) })
    return { ...base, usage: out.usage }
  }
}
