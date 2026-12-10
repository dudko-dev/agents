// What a message's attempt does: ONE `agent.run` attempt - examples/swarm's activities (`runTurn`,
// `runSubagent`, `runPipelineNode`) on this platform - with every scale-out hook of the agent
// pointed at the session's items in DynamoDB (the `ISessionPort`: host.ts):
//
//   persistence          -> the run's item (snapshots, fenced by attempt and by the run's fence)
//   persistence.journal  -> the run's journal (fenced the same way): a retried attempt REPLAYS
//   runLease             -> the run's lease (a counter its holder raises; a holder that renews
//                           is never replaced: a second delivery of its message is told `busy`) +
//                           the run's bind (fresh) or fence (resume)
//   onEvent              -> the stream's event log, in batches (the gateway's readers find them)
//   sharedLimits         -> a bucket item per limit
//   a stop               -> the answer of the lease's renew and of an event batch: the attempt
//                           aborts the run, which records `cancelled`
//   a deadline, a        -> `moved`: the attempt gives the run up as a lost lease (the core writes
//   shutdown                nothing more) and lets go of the lease; the message is delivered again
//                           and the next attempt resumes from the journal
//
// The plan is examples/swarm's `planTurn`: a run on record is resumed (or its result returned, or
// its park reported again), never started again under its id; one that cannot be resumed (bound,
// no plan) is superseded before the turn names its next run. An agent (and its MCP connections)
// lives for one attempt, as in examples/swarm-cloudflare: a call's budget is the attempt's own
// object, no AsyncLocalStorage.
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
  orchestratedNodeInput,
  orchestratedVisitConfig,
  planOrchestratedTurn,
  untrustedOf,
  type IGraphVersion,
  type ITurnGraphStore,
  type ITurnModeChoice,
  type IUserMessage,
} from 'swarm-shared'
import type { IAgentSetup } from './agent-config.ts'
import type { IRuntimeConfig } from './config.ts'
import { runIdOf } from './ids.ts'
import { isPlatformError, isStoreBusy, PlatformError } from './dynamo.ts'
import { createSharedLimits, type BucketDecision, type IBucketConfig } from './limiter.ts'
import { canonicalJson, needsCatalog, pipelineNodeConfig } from './pipelines.ts'
import type { ChildOutcome, ChildPhase, TurnPhase } from './session.ts'
import { eventRowOf, leaseSkipMs, type IEventRow, type IRunBinding, type IRunRow } from './store.ts'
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

// What an attempt needs of the session (host.ts: DynamoDB).
export interface ISessionPort {
  started: (stream: string, turn: number, body: Record<string, unknown>) => Promise<void>
  appendEvents: (
    rows: IEventRow[],
    scope: StopScope,
    lease?: IBatchLease,
    // `at`: when the lease was WRITTEN last (this holder's clock) - a batch that came soon after
    // the write before only answers.
  ) => Promise<{ stop: boolean; held?: boolean; at?: number }>
  bindRun: (b: IRunBinding) => Promise<boolean>
  latestRunOfTurn: (stream: string, turn: number) => Promise<IRunRow | undefined>
  nextAttemptBase: (stream: string, turn: number) => Promise<number>
  supersedeRun: (runId: string) => Promise<boolean>
  fenceRun: (runId: string) => Promise<number | undefined>
  writeSnapshot: (s: IRunSnapshot, mode: 'checkpoint' | 'resume') => Promise<boolean>
  loadRun: (runId: string) => Promise<IRunSnapshot | null>
  // `order`: the appender's count of its appends (the journal's order inside an attempt).
  appendJournal: (runId: string, entry: IJournalEntry, order?: number) => Promise<boolean>
  loadJournal: (runId: string) => Promise<IJournalEntry[]>
  leaseAcquire: (runId: string, owner: string, ttlMs: number) => Promise<boolean>
  // Held by an attempt whose lease has not run out.
  leaseLive: (runId: string) => Promise<boolean>
  heartbeat: (
    scope: StopScope,
    runId: string,
    owner: string,
    ttlMs: number,
  ) => Promise<{ held: boolean; stop: boolean }>
  leaseRelease: (runId: string, owner: string) => Promise<void>
  turnPhase: (turn: number, k: number) => Promise<TurnPhase>
  turnOutcome: (turn: number, k: number, outcome: TurnOutcome) => Promise<{ applied: string }>
  // The running turn's steering list from `from` on, for an attempt of phase `k` (null: stale).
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
  graphVersion: (turn: number, version: number) => Promise<IGraphVersion | undefined>
  recordGraph: (turn: number, row: IGraphVersion) => Promise<IGraphVersion>
  startGraph: (turn: number, plan: { usage: IUsage }) => Promise<{ started: boolean }>
  // SESSION_MODE=auto: a turn's recorded mode choice.
  turnMode: (turn: number) => Promise<ITurnModeChoice | undefined>
  recordTurnMode: (turn: number, choice: ITurnModeChoice) => Promise<ITurnModeChoice>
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
  // The attempt's clock and its wait while it watches a lease another attempt holds (tests move
  // their own time; nothing else of an attempt reads a clock).
  clock?: () => number
  sleep?: (ms: number) => Promise<void>
  // How often a running turn reads its steering list (default swarm-shared's STEER_POLL_MS), and
  // the wait between two reads (default a timer; tests swap it - resolve early on `signal`).
  steerPollMs?: number
  steerSleep?: (ms: number, signal: AbortSignal) => Promise<void>
}

// A failure that will fail again (a limit, refused credentials, a misconfiguration): the task is
// not retried (worker.ts fails the phase at once).
export class TurnRefused extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TurnRefused'
  }
}

// The attempt gave its run up (its deadline, its worker shutting down): the task is to be
// delivered again - another attempt resumes the run.
export class AttemptMoved extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AttemptMoved'
  }
}

// Another attempt holds the run and is alive (it renews its lease): this delivery is a duplicate
// (SQS delivers at least once; the watchdog sent a message again while the first was only slow).
// Nothing ran; the message is answered `busy`, uncounted, and comes back later - when the holder
// has finished (the phase has its outcome: done) or has died (its lease stood still for a TTL:
// resumed). Also: the STORE would not let this attempt take its run (`isStoreBusy`: writers that
// kept colliding, DynamoDB throttling or unreachable). Nothing ran either, and it says nothing
// about the turn: not an attempt, the message comes back.
export class AttemptBusy extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AttemptBusy'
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

// --- the events ---------------------------------------------------------------------------------

export interface IEventWriter {
  push: (event: AgentEvent) => void
  flush: () => Promise<void>
  // What the last batch said of the lease, if the lease was WRITTEN less than `withinMs` ago.
  renewedWithin: (withinMs: number) => boolean | undefined
  // What the last batch said of the lease, and when the lease was WRITTEN (this holder's clock).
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
        const { stop, held, at } = await port.appendEvents(rows, o.scope, lease)
        if (stop) o.onStop()
        // The time of the lease's last WRITE, not of this answer: a batch that only answered
        // (the write before it was recent) must not push the next real renew further out - a
        // watcher takes a run whose lease stood still for one TTL (store.ts `leaseAcquire`).
        if (lease && held !== undefined) renewed = { at: held ? (at ?? now()) : now(), held }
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
  // Aborted when the attempt must give the run up (its deadline, a shutdown).
  moved?: AbortSignal
  // Only what is on record: a run that completed, was stopped or parked is reported; nothing is
  // started or resumed (`unrecorded`). What the worker asks before it fails a phase whose attempts
  // ran out - the last one may have finished its run and died before it could say so.
  recordedOnly?: boolean
  // The session's own turn, phase `k`: what the user says into it while it runs reaches its run
  // (steering). Never a child's.
  steer?: { k: number }
  // Sees every event of the run (an orchestrated node: the tools it called).
  tap?: (event: AgentEvent) => void
}

export type RunOneResult = TurnResult | { status: 'unrecorded' }

// How long an attempt waits for a run another one holds: it watches the lease, and a holder that
// is gone has let it stand still for a whole TTL by then (store.ts `leaseAcquire`); one whose
// lease moved meanwhile is alive.
export const leaseWaitMs = (ttlMs: number): number => ttlMs + Math.ceil(ttlMs / 2)

const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err))

// A hook the core calls, with what AWS said of a failure kept out of what the core is told (it
// quotes a hook's error in its own errors and in `log` events, which reach the stream): logged
// here, and thrown as a PlatformError with a fixed message (dynamo.ts). Our own refusals (a fence)
// pass as they are.
const shielded =
  <A extends unknown[], R>(
    what: string,
    fn: (...a: A) => Promise<R>,
    log: (level: 'warn' | 'error', message: string, fields?: Record<string, unknown>) => void,
  ) =>
  async (...a: A): Promise<R> => {
    try {
      return await fn(...a)
    } catch (err) {
      throw platformSafe(what, err, log)
    }
  }

const platformSafe = (
  what: string,
  err: unknown,
  log: (level: 'warn' | 'error', message: string, fields?: Record<string, unknown>) => void,
): unknown => {
  if (err instanceof PlatformError || !isPlatformError(err)) return err
  log('warn', `${what} failed on the platform`, { error: errorMessage(err) })
  return new PlatformError(what, err)
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

const reasonOf = (signal: AbortSignal): string =>
  signal.reason instanceof Error ? signal.reason.message : String(signal.reason ?? 'moved')

// The agent's own tools (config.tools), each execution counted while it runs. `agent.run` settles
// when the run ends - also when it ends because the lease was lost or the attempt gave it up -
// even while a tool that does not heed the abort is still at work: in a container that call goes
// on in the background; in a Lambda function it would go on when the execution environment is
// thawed for some later invocation. So an attempt waits for its tools' calls before it ends - for
// a bounded while (TOOLS_DRAIN_MS) - and says so when one outlives it. Its result is never
// journaled (the run is over for this attempt): the next attempt may make the call again, the
// journal's one open window, as on every platform. MCP tools are the core's (closed with the
// agent).
export const TOOLS_DRAIN_MS = 15_000

const trackTools = (
  config: IAgentConfig,
): { config: IAgentConfig; inFlight: () => Promise<unknown>[] } => {
  const running = new Set<Promise<unknown>>()
  if (!config.tools) return { config, inFlight: () => [] }
  const tools = Object.fromEntries(
    Object.entries(config.tools).map(([name, t]) => {
      const execute = (t as { execute?: (...a: unknown[]) => unknown }).execute
      if (typeof execute !== 'function') return [name, t]
      return [
        name,
        {
          ...t,
          // What `execute` returns is returned as it is (an async iterable of preliminary
          // results stays one); a promise is counted until it settles.
          execute: (...a: unknown[]) => {
            const out = execute.apply(t, a)
            if (out && typeof (out as PromiseLike<unknown>).then === 'function') {
              const call = Promise.resolve(out)
              running.add(call)
              const done = (): void => void running.delete(call)
              call.then(done, done)
            }
            return out
          },
        },
      ]
    }),
  ) as IAgentConfig['tools']
  return { config: { ...config, tools }, inFlight: () => [...running] }
}

export function runOne(deps: IStepDeps, o: IRunOne & { recordedOnly: true }): Promise<RunOneResult>
export function runOne(deps: IStepDeps, o: IRunOne): Promise<TurnResult>
export async function runOne(deps: IStepDeps, o: IRunOne): Promise<RunOneResult> {
  const port = deps.port(o.sessionId)
  const { stream, turn } = o
  const log = deps.log ?? (() => {})
  // Before the run is taken, a store that cannot serve is `busy`, not a failed attempt.
  const orBusy = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn()
    } catch (err) {
      if (o.recordedOnly || !isStoreBusy(err)) throw err
      throw new AttemptBusy(`turn ${turn}: the store is busy: ${errorMessage(err)}`)
    }
  }
  if (!o.recordedOnly) await orBusy(() => port.started(stream, turn, o.started))
  const answerIds = Object.keys(o.answers ?? {})
  const owner = deps.owner?.() ?? `step-${crypto.randomUUID()}`
  const ttlMs = deps.runtime.leaseTtlMs
  // Take a run's lease, waiting for a holder that may be gone: when the write that took it was
  // sent (this attempt's clock). Undefined: it is held by an attempt that is alive (it kept
  // renewing), or this attempt is to give up.
  const clock = deps.clock ?? Date.now
  const wait = deps.sleep ?? sleep
  const take = async (runId: string): Promise<number | undefined> => {
    const deadline = clock() + leaseWaitMs(ttlMs)
    for (;;) {
      const sent = clock()
      if (await port.leaseAcquire(runId, owner, ttlMs)) return sent
      if (clock() > deadline || o.moved?.aborted) return undefined
      await wait(Math.max(50, Math.floor(ttlMs / 8)))
    }
  }
  let busy = false
  let latest = await orBusy(() => port.latestRunOfTurn(stream, turn))
  let plan = planTurn(latest, answerIds)
  // A fresh run after one that cannot be resumed (no plan on record). That one may be an attempt
  // that is only slow (its first model call): while it renews its lease it is left alone - this
  // delivery is the duplicate. One whose lease ran out is gone, or as good as: supersede it, so
  // that whatever of it is still in flight writes nothing more (its next journal append fails, and
  // the core stops it before any tool call it makes runs). One that put its plan on record
  // meanwhile is resumed.
  if (!o.recordedOnly && plan.kind === 'fresh' && plan.supersedes) {
    const old = plan.supersedes
    if ((await orBusy(() => take(old))) === undefined) {
      if (o.moved?.aborted) {
        throw new AttemptMoved(`turn ${turn} left this attempt: ${reasonOf(o.moved)}`)
      }
      throw new AttemptBusy(`turn ${turn}: run ${old} is held by an attempt that is alive`)
    }
    const superseded = await orBusy(() => port.supersedeRun(old))
    await port.leaseRelease(old, owner).catch(() => {})
    if (!superseded) {
      latest = await port.latestRunOfTurn(stream, turn)
      plan = planTurn(latest, answerIds)
      if (plan.kind === 'fresh') {
        throw new Error(`turn ${turn}: its latest run changed while the turn planned the next one`)
      }
    }
  }
  const requests = (items: ParkedItem[]): IParkedRequest[] =>
    o.callNames
      ? requestsOf(items, o.callNames.subagents, o.callNames.pipelines)
      : requestsOf(items, new Set(), new Set())
  // What a run on record delivered of the turn's steering list (its snapshot's userUpdates): a
  // result returned from the record reports it; a resume starts from it.
  const steeredOf = (s: IRunSnapshot): { steered?: number } => {
    const n = s.userUpdates?.length ?? 0
    return o.steer && n > 0 ? { steered: n } : {}
  }
  // What a run that is over on record says: nothing is run for it.
  const recorded = (p: TurnPlan): TurnResult | undefined => {
    if (p.kind === 'completed') {
      const s = p.row.snapshot!
      return {
        status: 'completed',
        runId: s.runId,
        attempt: s.attempt ?? 1,
        text: s.text ?? '',
        usage: s.usage,
        ...steeredOf(s),
      }
    }
    if (p.kind === 'stopped') {
      const s = p.row.snapshot!
      return {
        status: 'stopped',
        runId: s.runId,
        attempt: s.attempt ?? 1,
        usage: s.usage,
        ...steeredOf(s),
      }
    }
    if (p.kind === 'parked') {
      const s = p.row.snapshot!
      return {
        status: 'parked',
        runId: s.runId,
        attempt: s.attempt ?? 1,
        turnAttempt: p.row.attemptBase + (s.attempt ?? 1),
        requests: requests(s.parked?.items ?? []),
        ...steeredOf(s),
      }
    }
    return undefined
  }
  if (plan.kind === 'completed' || plan.kind === 'stopped' || plan.kind === 'parked') {
    return recorded(plan)!
  }
  if (o.recordedOnly) {
    // Nothing to report - but an attempt that holds the run and renews its lease is still at it.
    if (latest && (await port.leaseLive(latest.runId))) {
      throw new AttemptBusy(`turn ${turn}: run ${latest.runId} is held by an attempt that is alive`)
    }
    return { status: 'unrecorded' }
  }
  const intent: TurnIntent =
    plan.kind === 'resume'
      ? plan
      : {
          kind: 'fresh',
          runId: await runIdOf(stream, turn, plan.runNo),
          runNo: plan.runNo,
          attemptBase: plan.first ? 0 : await orBusy(() => port.nextAttemptBase(stream, turn)),
        }

  // A user's stop: abort the run, which then writes its 'cancelled' snapshot. A lost lease is
  // something else - the core aborts the run itself, and nothing more is written.
  const stop = new AbortController()
  const onStop = (): void => {
    if (!stop.signal.aborted) stop.abort(new Error(`turn ${turn} stopped by the user`))
  }
  let bound: string | undefined
  // Set the moment the core gives the run up (its `lease.lost` event, dispatched before the run's
  // signal is aborted): a run that gave up holds nothing, so from then on no batch renews the lease
  // (a batch's renew may WRITE it - host.ts `appendEvents` - and a write moves the counter a
  // watcher waits on, so another delivery would watch a TTL longer). Its events are still sent and
  // written above the run's fence; only the lease stays where its last write left it.
  let gaveUp = false
  // The run ended while this attempt waited for its lease (the holder finished and let go): what
  // it left on record is this attempt's answer.
  let settled: TurnResult | undefined
  // The last write of the lease the store ANSWERED: whether it held, and when it was SENT (this
  // attempt's clock) - the write is no older than that.
  let confirmed: { held: boolean; at: number } | undefined
  const lease: IRunLease = {
    ttlMs,
    owner,
    acquire: async (runId) => {
      if (runId !== intent.runId || (bound && bound !== runId) || o.moved?.aborted) {
        return false
      }
      let taken: number | undefined
      try {
        // Held by another attempt: if that one is gone its lease runs out, and the run is taken;
        // if it is alive it stays the run's attempt, and this one is the duplicate.
        taken = await take(runId)
        if (taken === undefined) {
          busy = !o.moved?.aborted
          log('warn', 'the run is held by another attempt', { stream, turn, runId, alive: busy })
          return false
        }
        if (intent.kind === 'resume') {
          // The lease is ours - perhaps because the attempt that held it has just FINISHED the
          // run and let go (this delivery was the duplicate, and waited). Then there is nothing
          // to resume: the run is not fenced (its attempt's last events are still on their way to
          // the stream), nothing runs, and what is on record is reported.
          const now = recorded(planTurn(await port.latestRunOfTurn(stream, turn), answerIds))
          if (now) {
            settled = now
            await port.leaseRelease(runId, owner)
            return false
          }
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
          // The run is another attempt's already (this delivery planned it before that one bound
          // it, and waited for its lease). If that attempt has just FINISHED it, what is on
          // record is this delivery's answer too - as on the resume path. If it has not (it gave
          // the run up, or it went silent), nothing ran here and nothing is wrong with the turn:
          // `busy`, uncounted - the message comes back and RESUMES that run (its plan is bound).
          const now = recorded(planTurn(await port.latestRunOfTurn(stream, turn), answerIds))
          if (now) settled = now
          else busy = true
          await port.leaseRelease(runId, owner)
          return false
        }
      } catch (err) {
        if (!isStoreBusy(err)) throw platformSafe('a lease take', err, log)
        // The store would not let this attempt take the run: nothing ran.
        busy = true
        log('warn', 'the store is busy: the run was not taken', {
          stream,
          turn,
          runId,
          error: errorMessage(err),
        })
        await port.leaseRelease(runId, owner).catch(() => {})
        return false
      }
      bound = runId
      confirmed = { held: true, at: taken! }
      return true
    },
    renew: async (runId) => {
      // Given up by this attempt itself: the core takes it as a lost lease and writes no more.
      if (o.moved?.aborted) return false
      // An event batch renewed it a moment ago (a run streams): that answer stands - one call
      // fewer per renew while events flow (a stop came with the batch's answer too).
      const recent = runId === bound ? writer.renewedWithin(leaseSkipMs(ttlMs)) : undefined
      if (recent !== undefined) return recent
      const sent = clock()
      try {
        const { held, stop: stopping } = await port.heartbeat(o.scope, runId, owner, ttlMs)
        confirmed = { held, at: sent }
        if (stopping) onStop()
        return held
      } catch (err) {
        // The store would not answer (throttled, a conflict that outlasted its retries, a
        // connection lost): that says nothing about who holds the lease. The core takes a renew
        // that throws as a LOST lease - one bad second would abort a healthy run, spend an
        // attempt, and run its in-flight tool call again. So the last answer stands - but only
        // for as long as it is TRUE: a watcher that first saw the last write takes the run one
        // TTL after it (store.ts `leaseAcquire`), and the core counts an answer as fresh until
        // its next renew, a third of the TTL on. So the answer stands while that next renew still
        // comes inside the TTL of the last write; after that the error goes to the core, which
        // gives the run up before anybody may have taken it (a watcher, at the earliest, one TTL
        // after that write).
        // The last write known: this renew path's, or an event batch's (they renew it too).
        const batch = runId === bound ? writer.lastRenew() : undefined
        const last = batch && (!confirmed || batch.at > confirmed.at) ? batch : confirmed
        if (isStoreBusy(err) && last?.held && clock() - last.at < ttlMs - Math.floor(ttlMs / 3)) {
          log('warn', 'a lease renew got no answer from the store: the last one stands', {
            stream,
            turn,
            runId,
            error: errorMessage(err),
          })
          return true
        }
        throw platformSafe('a lease renew', err, log)
      }
    },
    release: shielded('a lease release', (runId: string) => port.leaseRelease(runId, owner), log),
  }
  const write = async (s: IRunSnapshot, mode: 'checkpoint' | 'resume'): Promise<void> => {
    if (!(await port.writeSnapshot(s, mode))) {
      throw new SnapshotFencedError(s.runId, s.attempt ?? 1, mode)
    }
  }
  // The journal's order inside this attempt: its appends, counted as they are made.
  let appended = 0
  const snapshot = shielded('a snapshot write', write, log)
  const persistence: IPersistence = {
    onRunStart: (s) => snapshot(s, 'checkpoint'),
    onStepComplete: (s) => snapshot(s, 'checkpoint'),
    onRunComplete: (s) => snapshot(s, 'checkpoint'),
    onRunResume: (s) => snapshot(s, 'resume'),
    loadRun: shielded('a snapshot read', (runId: string) => port.loadRun(runId), log),
    journal: {
      append: shielded(
        'a journal append',
        async (runId: string, entry: IJournalEntry) => {
          appended += 1
          if (!(await port.appendJournal(runId, entry, appended))) {
            throw new JournalFencedError(runId, entry.attempt)
          }
        },
        log,
      ),
      load: shielded('a journal read', (runId: string) => port.loadJournal(runId), log),
    },
  }
  const limits =
    deps.runtime.limiter && deps.take
      ? {
          sharedLimits: createSharedLimits(
            shielded('a limiter bucket', deps.take, log),
            deps.runtime.limiter,
          ),
        }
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
  // Steering: the run gets a control; what the user says into the turn is read from the session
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
          base: intent.kind === 'resume' ? (latest?.snapshot?.userUpdates?.length ?? 0) : 0,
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
  const tracked = trackTools(o.config)
  const agent = await (deps.createAgent ?? createAgent)({
    ...tracked.config,
    persistence,
    runLease: lease,
    ...limits,
  })
  // The run is over for this attempt: what of its tools still runs is waited for (bounded).
  const drainTools = async (): Promise<void> => {
    const left = tracked.inFlight()
    if (!left.length) return
    const bound = Math.min(TOOLS_DRAIN_MS, ttlMs)
    let timedOut = false
    await Promise.race([
      Promise.allSettled(left),
      wait(bound).then(() => {
        timedOut = true
      }),
    ])
    if (timedOut && tracked.inFlight().length) {
      log('warn', 'a tool call outlived its run (it does not heed the abort)', {
        stream,
        turn,
        runId: intent.runId,
        calls: tracked.inFlight().length,
      })
    }
  }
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
    if (err instanceof RunLeaseError && settled && !bound) {
      await agent.close().catch(() => {})
      return settled
    }
    if (err instanceof RunLeaseError && busy && !bound) {
      throw new AttemptBusy(`turn ${turn}: run ${intent.runId} could not be taken for now`)
    }
    if (err instanceof RunLeaseError) {
      log('warn', 'turn moved', { stream, turn, runId: intent.runId, reason: errorMessage(err) })
      if (o.moved?.aborted) {
        // Given up on purpose: nothing of this attempt runs any more, so the next one need not
        // wait for the lease to run out.
        await port.leaseRelease(intent.runId, owner).catch(() => {})
        throw new AttemptMoved(`turn ${turn} left this attempt: ${reasonOf(o.moved)}`)
      }
      throw new Error(`turn ${turn} left this attempt: ${errorMessage(err)}`, { cause: err })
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
    await drainTools()
    await agent.close().catch(() => {})
  }
  await writer.flush()
  await steering?.stop()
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

// One phase of a turn: its input from the session, one attempt, its outcome to the session. The
// attempt's own result is only the status (the outcome may be large: DynamoDB keeps it).
export const runTurnPhase = async (
  deps: IStepDeps,
  sessionId: string,
  turn: number,
  k: number,
  moved?: AbortSignal,
  // Only report what is on record (see IRunOne): `unrecorded` when there is nothing to report.
  recordedOnly = false,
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
  // The Orchestrator mode: the plan first (a graph recorded as version 1 runs as the turn's
  // pipeline child - the turn's outcome is the graph's); no graph: the turn as any turn.
  // SESSION_MODE=auto: the turn's mode first (recorded once; a later attempt reads the record).
  let orchestrated = phase.orchestrated === true
  if (phase.auto) {
    const chosen = await chooseModeTurn(deps, sessionId, turn, input, recordedOnly)
    if (chosen === 'unrecorded') return { status: 'unrecorded' }
    orchestrated = chosen === 'orchestrator'
  }
  if (orchestrated) {
    const planned = await planGraphTurn(deps, sessionId, turn, input, recordedOnly)
    if (planned !== 'plain') return { status: planned }
  }
  const budget: ITurnBudget = {
    ...(input.subagents ? { subagents: { ...input.subagents, dispatched: 0 } } : {}),
    ...(input.pipelines ? { pipelines: { ...input.pipelines, dispatched: 0 } } : {}),
  }
  const { setup } = deps
  const outcome = await runOne(deps, {
    sessionId,
    stream: sessionId,
    turn,
    config: sessionAgentConfig(setup.config, setup.subagents, setup.pipelines, budget),
    input: input.input,
    history: input.history,
    ...(input.answers ? { answers: input.answers } : {}),
    ...(input.context ? { context: input.context } : {}),
    ...(input.thinking ? { thinking: input.thinking } : {}),
    started: {
      messageIds: input.messageIds,
      input: input.input,
      ...(input.answers ? { resumed: Object.keys(input.answers) } : {}),
    },
    scope: { turn, k },
    steer: { k },
    ...(moved ? { moved } : {}),
    recordedOnly,
    callNames: {
      subagents: new Set(Object.keys(setup.subagents)),
      pipelines: new Set(Object.keys(setup.pipelines)),
    },
  } as IRunOne & { recordedOnly: true })
  if (outcome.status === 'unrecorded') return { status: 'unrecorded' }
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
  moved?: AbortSignal,
  recordedOnly = false,
): Promise<{ status: string }> => {
  const port = deps.port(sessionId)
  const phase = await port.childPhase(workflowId, k)
  if ('applied' in phase) return { status: phase.applied }
  if ('gone' in phase) return { status: 'gone' }
  if (phase.stopping) {
    await port.childOutcome(workflowId, k, { status: 'stopped' })
    return { status: 'stopped' }
  }
  const how = { ...(moved ? { moved } : {}), recordedOnly }
  const outcome =
    phase.kind === 'subagent'
      ? await runSubagent(deps, workflowId, k, phase.input as ISubagentInput, phase.answers, how)
      : await runNodeVisit(deps, k, phase.input as IPipelineNodeInput, phase.answers, how)
  if (outcome.status === 'unrecorded') return { status: 'unrecorded' }
  const { applied } = await port.childOutcome(workflowId, k, outcome)
  return { status: applied === 'gone' ? outcome.status : applied }
}

interface IHow {
  moved?: AbortSignal
  recordedOnly: boolean
}

const runSubagent = async (
  deps: IStepDeps,
  workflowId: string,
  k: number,
  input: ISubagentInput,
  answers: Record<string, IAnswer> | undefined,
  how: IHow,
): Promise<SubagentOutcome | IChildParked | { status: 'unrecorded' }> => {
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
    ...how,
  } as IRunOne & { recordedOnly: true })
  if (out.status === 'unrecorded') return out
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
  answers: Record<string, IAnswer> | undefined,
  how: IHow,
): Promise<PipelineNodeOutcome | IChildParked | { status: 'unrecorded' }> => {
  if (input.orchestrated) {
    return runOrchestratedVisit(deps, k, input, how)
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
    ...how,
  } as IRunOne & { recordedOnly: true })
  if (out.status === 'unrecorded') return out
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

// The record of one turn's graph versions, in the session's documents.
export const turnGraphs = (port: ISessionPort, turn: number): ITurnGraphStore => ({
  version: (v) => port.graphVersion(turn, v),
  record: (row) => port.recordGraph(turn, row),
})

// A refusal of the rules (swarm-shared's GraphRefused) fails at once.
export const refusingGraph = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof GraphRefused) throw new TurnRefused(err.message)
    if (isModelCallRefused(err) || isAuthError(err)) throw new TurnRefused(errorMessage(err))
    throw err
  }
}

// The session's agent, for its two calls outside a run (the planner, the editor).
export const withSessionAgent = async <T>(
  deps: IStepDeps,
  fn: (agent: Awaited<ReturnType<typeof createAgent>>) => Promise<T>,
): Promise<T> => {
  const { setup } = deps
  const agent = await (deps.createAgent ?? createAgent)(
    sessionAgentConfig(setup.config, setup.subagents, setup.pipelines, {}),
  )
  try {
    return await fn(agent)
  } finally {
    await agent.close().catch(() => {})
  }
}

// SESSION_MODE=auto: one turn's mode (swarm-shared's chooseTurnMode: the core's chooseMode - the
// session agent's decision model first, then its language model, 'plan' when both fail), RECORDED
// in the session before it is used, and the turn.started marker written with it (`mode`). A later
// attempt of the phase reads the record and asks nothing; one that may only report what is on
// record asks nothing either (`unrecorded` without a record).
const chooseModeTurn = async (
  deps: IStepDeps,
  sessionId: string,
  turn: number,
  input: { input: string; history: IConversationTurn[]; messageIds: string[] },
  recordedOnly: boolean,
): Promise<'plan' | 'orchestrator' | 'unrecorded'> => {
  const port = deps.port(sessionId)
  const on = await port.turnMode(turn)
  if (!on && recordedOnly) return 'unrecorded'
  const choice =
    on ??
    (await refusingGraph(() =>
      withSessionAgent(deps, (agent) =>
        chooseTurnMode({
          store: {
            recorded: () => port.turnMode(turn),
            record: (c) => port.recordTurnMode(turn, c),
          },
          choose: (options) => agent.chooseMode(options),
          input: input.input,
          history: input.history,
        }),
      ),
    ))
  if (!recordedOnly) {
    await port.started(sessionId, turn, {
      messageIds: input.messageIds,
      input: input.input,
      mode: choice,
    })
  }
  return choice.mode
}

// An orchestrated turn's plan (swarm-shared's planOrchestratedTurn): the core's planGraph, a graph
// checked and recorded as version 1, then started as the turn's pipeline child (once) - `graph`;
// no graph - `plain` (the turn runs as any turn). An attempt that may only report what is on
// record starts a recorded graph and plans nothing.
const planGraphTurn = async (
  deps: IStepDeps,
  sessionId: string,
  turn: number,
  input: { input: string; history: IConversationTurn[]; messageIds: string[] },
  recordedOnly: boolean,
): Promise<string> => {
  const port = deps.port(sessionId)
  const store = turnGraphs(port, turn)
  if (recordedOnly && !(await store.version(1))) return 'unrecorded'
  await port.started(sessionId, turn, { messageIds: input.messageIds, input: input.input })
  const plan = await refusingGraph(() =>
    withSessionAgent(deps, (agent) =>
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
  if (plan.kind !== 'graph') return 'plain'
  // SESSION_MODE=auto: the graph's turn carries what its mode choice cost too.
  const chosen = await port.turnMode(turn)
  const { started } = await port.startGraph(turn, {
    usage: chosen ? sumUsage(chosen.usage, plan.usage) : plan.usage,
  })
  return started ? 'graph' : 'gone'
}

// One visit of a node of an orchestrated turn's graph: only a node of the version recorded for its
// session and turn runs (swarm-shared's orchestratedVisitConfig), on the session agent's config
// narrowed to it; an ask is a denial, it never parks.
const runOrchestratedVisit = async (
  deps: IStepDeps,
  k: number,
  input: IPipelineNodeInput,
  how: IHow,
): Promise<PipelineNodeOutcome | IChildParked | { status: 'unrecorded' }> => {
  const port = deps.port(input.sessionId)
  const version = input.orchestrated?.version ?? 0
  const where = `turn ${input.turn}: node "${String(input.node?.id)}"`
  const recorded = await port.graphVersion(input.turn, version)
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
    ...how,
  } as IRunOne & { recordedOnly: true })
  if (out.status === 'unrecorded') return out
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
