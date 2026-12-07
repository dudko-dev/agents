// The activities: `runTurn` - one ordinary `agent.run` - `runSubagent` - one agent.run of a static
// subagent, inside its child workflow - `pipelineDefinition` and `runPipelineNode` - a pipeline's
// graph, and one visit of one of its nodes (its agent.run and its route call), inside the node's
// child workflow - and the stream writes: `endTurn` (turn.ended), `writeMarkers` (the child
// markers in the parent turn's stream) and `writeStream` (a pipeline's own stream).
//
// A retried turn (its worker died, its heartbeat timed out, the provider was down) finds its run
// by (session, turn) and goes on from the last snapshot under the next attempt - with the call
// journal, the step a crash interrupted is REPLAYED, not run again. The decision is `planTurn`,
// pure:
//
//   no run yet, or one that died before its plan  -> a fresh run (the next run_no of the turn),
//                                                    under an id the activity names (`runIdOf`) -
//                                                    the one before it SUPERSEDED first
//   a snapshot with a plan, not finished           -> resume it (`resumeFromRunId`, + `answers`)
//   'waiting', and no answer for what it waits for -> the run is parked: report it again
//   'complete'   -> the run finished but its result never reached Temporal: return it
//   'cancelled'  -> the user stopped it: the turn is stopped
//
// A run that PARKS (a person's question under the approval mode, a deferred tool result, a static
// subagent call) resolves; the activity records its items (swarm_parked) and returns `parked`.
// The workflow collects the answers and runs the activity again, which resumes the run with them.
// A child's run (runSubagent, runPipelineNode) parks the same way when its workflow says it may
// wait (`park`, CHILD_ASK=park): its items are recorded under the SESSION (the gateway looks an
// answer up there), owned by the child's workflow id (the answer goes to that child).
import { createHash } from 'node:crypto'
import { Context } from '@temporalio/activity'
import {
  ApplicationFailure,
  CancelledFailure,
  type ActivityCancellationDetails,
} from '@temporalio/common'
import {
  actionRecordOf,
  addUsage,
  createRunControl,
  isAuthError,
  isModelCallRefused,
  neutralizeActionRecords,
  pickPipelineRoute,
  renderPipelineNodeInput,
  RunLeaseError,
  withActionRecord,
  type AgentEvent,
  type IAgent,
  type IAgentConfig,
  type IAgentRunResult,
  type IConversationTurn,
  type IToolCatalogEntry,
  type IUsage,
  type ParkAnswer,
  type ParkedItem,
  type PipelineDefinition,
  type PipelineNode,
} from '@dudko.dev/agent'
import {
  childWorkflowIdOf,
  createSteering,
  emptyUsage,
  graphEditDecision,
  untrustedOf,
  PIPELINE_TEXT_MAX_CHARS,
  pipelineWorkflowIdOf,
  subagentWorkflowIdOf,
  workflowIdOf,
  type IAnswer,
  type IChildBudget,
  type IChildParked,
  type IChildRun,
  type IGraphReviseInput,
  type IGraphReviseResult,
  type IParkedOwner,
  type IParkedRequest,
  type IPipelineCall,
  type IPipelineNodeInput,
  type IStreamBatch,
  type IStreamMarker,
  type ISubagentCall,
  type ISubagentInput,
  type ITurnEnd,
  type ITurnHistory,
  type ITurnInput,
  type IUserMessage,
  type OrchestratorPlan,
  type PipelineNodeOutcome,
  type SubagentOutcome,
  type TurnResult,
} from 'swarm-shared'
import type { IEventStore } from './db/events.ts'
import type { IGraphStore } from './db/graphs.ts'
import type { IParkedStore } from './db/parked.ts'
import type { IRunRow, IRunStore } from './db/runs.ts'
import type { ChildAsk } from './child-ask.ts'
import { withTurnScope, type ITurnScope, type TurnIntent } from './lease.ts'
import { errorMessage, type ILogger } from './log.ts'
import { canonicalJson } from './pipelines.ts'
import {
  graphNodeMatches,
  graphProblems,
  OrchestratedNodeRefused,
  orchestratedNodeConfig,
  orchestratedNodeInput,
} from './orchestrator.ts'
import { steeringQuery, TURN_REFUSED } from './session-api.ts'

// The core's isAuthError: the provider refused the credentials (401 / 403 anywhere down the cause
// chain), so the next attempt would be refused too.
export { isAuthError }

// The longest wait between two reads of a running turn's steering list while nothing new comes
// (from STEER_POLL_MS, doubling): each read is a workflow query, which replays the session's
// history on a worker that does not have the workflow cached.
export const STEER_MAX_POLL_MS = 5000

// What the session's history keeps of a turn beyond its input and answer (swarm-shared's
// ITurnHistory): the answer with the runner's record of what the turn did, the input with a
// look-alike made harmless. Only what differs is carried, so a turn that ran no tool returns what
// it returned before. The workflow cannot import the core: it is computed here.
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

// A child's answer, as the parent's item gets it (and as Temporal carries it).
export const SUBAGENT_TEXT_MAX_CHARS = 32_000

// A fresh run's id, named by the activity (`agent.run({ runId })`): a function of where it runs -
// the stream (a session, a child's own stream), the turn and the run's number in the turn - so a
// run can be named from its turn alone, and the lease knows which run to expect before the core
// starts it. The core refuses the id when it is taken already (a snapshot or journal entries
// under it): that is a run a retry RESUMES (planTurn finds it), never one started again.
export const runIdOf = (stream: string, turn: number, runNo: number): string =>
  `run-${createHash('sha256').update(`${stream}\n${turn}\n${runNo}`).digest('hex').slice(0, 32)}`

export type TurnPlan =
  | { kind: 'completed'; row: IRunRow }
  | { kind: 'stopped'; row: IRunRow }
  | { kind: 'parked'; row: IRunRow }
  | { kind: 'resume'; runId: string; attemptBase: number }
  // `supersedes`: the turn's run before it, which cannot be resumed (runs.ts, supersedeRun).
  | { kind: 'fresh'; runNo: number; first: boolean; supersedes?: string }

// `answers`: the ids the turn brings answers for. A 'waiting' run goes on only when it brings an
// answer for one of the items it waits for; otherwise (a retry of an activity whose `parked`
// result was lost, a stale retry) it is parked still, and nothing runs.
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
  // Bound, but it died before its plan: there is nothing to resume.
  return { kind: 'fresh', runNo: latest.runNo + 1, first: false, supersedes: latest.runId }
}

// Why Temporal took the turn away from this worker (the lease is lost). A user's stop is not here:
// it ends the turn, it does not move it.
export const revokedReason = (d: ActivityCancellationDetails | undefined): string | undefined => {
  if (!d) {
    return undefined
  }
  if (d.timedOut) return 'the heartbeat timed out'
  if (d.workerShutdown) return 'the worker is shutting down'
  if (d.reset) return 'the activity was reset'
  if (d.paused) return 'the activity was paused'
  if (d.notFound) return 'the activity is not known to the server'
  return undefined
}

// A static subagent's call, read from its parked item: the tool is one of the subagents and its
// input is `{ task }` (what createSubagentTool takes). Anything else is an ordinary item.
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

// A pipeline's call, read from its parked item: the tool is one of the pipelines and its input is
// `{ task }` (the tool is the core's remote subagent tool). Anything else is an ordinary item.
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

// The core's items as the workflow keeps them.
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

// The answers the workflow collected, as the core takes them (the value is the answer).
export const coreAnswersOf = (answers: Record<string, IAnswer>): Record<string, ParkAnswer> =>
  Object.fromEntries(Object.entries(answers).map(([id, a]) => [id, a.value as ParkAnswer]))

// A node of a pipeline, as the worker built it: the node (from the worker's own, validated
// definition), its agent and that agent's config (the route call is made with it).
export interface IPipelineNodeRuntime {
  node: PipelineNode
  agent: Pick<IAgent, 'run'>
  config: IAgentConfig
}

// A pipeline as the worker has it (PIPELINES): its normalised definition and its nodes, by id.
export interface IPipelineRuntime {
  definition: PipelineDefinition
  nodes: ReadonlyMap<string, IPipelineNodeRuntime>
}

export interface IActivityDeps {
  agent: Pick<IAgent, 'run'>
  runs: IRunStore
  events: IEventStore
  parked: IParkedStore
  log: ILogger
  // The static subagents' agents, by tool name (their profiles; SUBAGENTS).
  subagents?: ReadonlyMap<string, Pick<IAgent, 'run'>>
  // The pipelines, by tool name (PIPELINES).
  pipelines?: ReadonlyMap<string, IPipelineRuntime>
  // The route call (tests swap it); the core's pickPipelineRoute.
  pickRoute?: typeof pickPipelineRoute
  // How often the route call heartbeats (it runs outside the run, so outside its lease).
  routeHeartbeatMs?: number
  // Steering (swarm-shared's steering.ts): the running turn's steering list from `from` on, read
  // from the session's workflow (its `steering` query) - undefined when the turn no longer runs.
  // Default: the worker's own Temporal client (the activity's context). Tests swap it.
  steering?: (sessionId: string, turn: number, from: number) => Promise<IUserMessage[] | undefined>
  // How often a running turn reads it (default swarm-shared's STEER_POLL_MS, backing off to
  // `steerMaxPollMs` while nothing new comes: a query of a workflow that is not in a worker's
  // cache replays its history), and the wait between two reads (tests move their own time).
  steerPollMs?: number
  steerMaxPollMs?: number
  steerSleep?: (ms: number, signal: AbortSignal) => Promise<void>
  // CHILD_ASK: whether a child's run may wait for a person ('park', the default: the child's
  // agent parks on an ask) or not ('deny': an ask is a denial, a run that parks anyway - a
  // deferred tool result - is refused, as before child parking).
  childAsk?: ChildAsk
  // The Orchestrator mode (a session whose options say so): absent, its activities refuse.
  orchestrator?: IOrchestratorDeps
}

// The Orchestrator mode's worker side (orchestrator.ts): the session agent's two calls, its config
// (what a node's agent is built from, and nothing else), the recorded graphs, and a node's agent.
export interface IOrchestratorDeps {
  agent: Pick<IAgent, 'planGraph' | 'proposeGraphEdit'>
  base: IAgentConfig
  catalog: readonly IToolCatalogEntry[]
  graphs: IGraphStore
  // A node's agent, for one visit (closed after it).
  nodeAgent: (config: IAgentConfig) => Promise<Pick<IAgent, 'run' | 'close'>>
}

// Where a child's park is recorded: under the session (the gateway's lookup), in the parent's turn
// (a stop of that turn closes them), owned by the child's workflow (who the answer goes to).
interface IParkIn {
  sessionId: string
  turn: number
  owner: IParkedOwner
}

interface IRunOne {
  // The session - or a child's own stream.
  stream: string
  turn: number
  agent: Pick<IAgent, 'run'>
  input: string
  history: IConversationTurn[]
  // The page context of the turn's messages (agent.run({ context })): the session's turn only.
  context?: Record<string, string | number | boolean>
  answers?: Record<string, IAnswer>
  started: Record<string, unknown>
  subagents?: IChildBudget
  pipelines?: IChildBudget
  // A child's run: its items belong to the session, owned by the child. A child's run without it
  // may not wait (`cannotWait`): a park is refused, and nothing is recorded for the gateway.
  parkIn?: IParkIn
  cannotWait?: boolean
  // The run may park on an ask (a child's agent asks its turn scope; see subagents.ts).
  mayPark?: boolean
  // The session's own turn: what the user says into it while it runs reaches its run
  // (steering). Never a child's.
  steer?: boolean
  // Sees every event of the run (an orchestrated node: the tools it called).
  tap?: (event: AgentEvent) => void
}

const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text

export const createActivities = (deps: IActivityDeps) => {
  const { runs, events, parked, log } = deps
  const subagentNames = new Set(deps.subagents?.keys() ?? [])
  const pipelineNames = new Set(deps.pipelines?.keys() ?? [])
  const pickRoute = deps.pickRoute ?? pickPipelineRoute
  const childAsk: ChildAsk = deps.childAsk ?? 'park'

  // The run's items, recorded for the gateway, and the `parked` result. A child's items are all a
  // client's to answer (a child has no children of its own), under the session, owned by it.
  const parkedResult = async (
    stream: string,
    turn: number,
    runId: string,
    attempt: number,
    attemptBase: number,
    items: ParkedItem[],
    parkIn?: IParkIn,
    cannotWait = false,
  ): Promise<TurnResult> => {
    const requests = parkIn
      ? requestsOf(items, new Set(), new Set())
      : requestsOf(items, subagentNames, pipelineNames)
    if (cannotWait) {
      // A child that may not wait: the caller refuses the park - nothing for the gateway.
      return { status: 'parked', runId, attempt, turnAttempt: attemptBase + attempt, requests }
    }
    await parked.record(
      requests.map((r) => ({
        sessionId: parkIn?.sessionId ?? stream,
        itemId: r.requestId,
        turn: parkIn?.turn ?? turn,
        runId,
        kind: r.kind,
        answeredBy: r.subagent ? 'subagent' : r.pipeline ? 'pipeline' : 'client',
        ...(r.subagent ? { childId: subagentWorkflowIdOf(stream, runId, r.requestId) } : {}),
        ...(r.pipeline ? { childId: pipelineWorkflowIdOf(stream, runId, r.requestId) } : {}),
        ...(parkIn ? { owner: parkIn.owner } : {}),
        item: {
          kind: r.kind,
          ...(r.question as object),
          ...(r.subagent ? { subagent: r.subagent } : {}),
          ...(r.pipeline ? { pipeline: r.pipeline } : {}),
        },
      })),
    )
    return { status: 'parked', runId, attempt, turnAttempt: attemptBase + attempt, requests }
  }

  const runOne = async (o: IRunOne): Promise<TurnResult> => {
    const ctx = Context.current()
    const { stream, turn } = o
    await events.marker({ kind: 'started', sessionId: stream, turn, body: o.started })
    const answerIds = Object.keys(o.answers ?? {})
    let latest = await runs.latestRunOfTurn(stream, turn)
    let plan = planTurn(latest, answerIds)
    // A fresh run after one that cannot be resumed (no plan on record): that one may still be
    // running - on a worker that lost the turn before the run's first snapshot and does not know
    // it yet (a paused process, a partition). Supersede it first, committed before the new run is
    // even named: from then on it writes nothing, so its next journal append fails and the core
    // stops it before any tool call it makes runs. One that put its plan on record after it was
    // read is not superseded: the turn resumes it.
    if (plan.kind === 'fresh' && plan.supersedes && !(await runs.supersedeRun(plan.supersedes))) {
      latest = await runs.latestRunOfTurn(stream, turn)
      plan = planTurn(latest, answerIds)
      if (plan.kind === 'fresh') {
        throw ApplicationFailure.retryable(
          `turn ${turn}: its latest run changed while the turn planned the next one`,
          'TurnMoved',
        )
      }
    }
    // What the run on record delivered of the turn's steering list (its snapshot's userUpdates):
    // a retry that returns its result reports it; a resume starts from it.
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
      const out = await parkedResult(
        stream,
        turn,
        s.runId,
        s.attempt ?? 1,
        plan.row.attemptBase,
        s.parked?.items ?? [],
        o.parkIn,
        o.cannotWait,
      )
      return { ...out, ...hadSteered }
    }
    const intent: TurnIntent =
      plan.kind === 'resume'
        ? plan
        : {
            kind: 'fresh',
            runId: runIdOf(stream, turn, plan.runNo),
            runNo: plan.runNo,
            attemptBase: plan.first ? 0 : await runs.nextAttemptBase(stream, turn),
          }
    if (plan.kind === 'resume' && answerIds.length) {
      // The turn goes on with them: the gateway refuses another answer from now on.
      await parked.markAnswered(o.parkIn?.sessionId ?? stream, answerIds)
    }

    // A user's stop reaches the activity as a cancellation (cancelRequested): abort the run, which
    // then writes its 'cancelled' snapshot. Any other cancellation is a lost lease - the core aborts
    // the run itself, and nothing more is written.
    const stop = new AbortController()
    const revoked = (): string | undefined => revokedReason(ctx.cancellationDetails)
    const onCancel = (): void => {
      if (!revoked()) {
        stop.abort(new Error(`turn ${turn} stopped by the user`))
      }
    }
    if (ctx.cancellationSignal.aborted) {
      onCancel()
    } else {
      ctx.cancellationSignal.addEventListener('abort', onCancel, { once: true })
    }

    const writer = events.writer({
      sessionId: stream,
      turn,
      attemptBase: intent.attemptBase,
      onError: (err, dropped) =>
        log.warn('events dropped', { stream, turn, dropped, error: errorMessage(err) }),
    })
    let last: { attempt?: number } = {}
    const scope: ITurnScope = {
      sessionId: stream,
      turn,
      intent,
      heartbeat: (details) => ctx.heartbeat(details),
      revoked,
      ...(o.subagents ? { subagents: { ...o.subagents, dispatched: 0 } } : {}),
      ...(o.pipelines ? { pipelines: { ...o.pipelines, dispatched: 0 } } : {}),
      ...(o.mayPark ? { mayPark: true } : {}),
    }
    const runId = intent.runId
    // The run, once it exists: a resumed one from the start, a fresh one once its lease bound it.
    const existing = (): string | undefined =>
      scope.runId ?? (intent.kind === 'resume' ? intent.runId : undefined)
    // Steering: the run gets a control; what the user says into the turn is read from the
    // session's workflow and sent to it - from what the run on record has already (a resumed run:
    // its snapshot's userUpdates; a fresh one: nothing), each message once, in order.
    const control = o.steer ? createRunControl() : undefined
    let steerFailed = false
    const read =
      deps.steering ??
      ((sessionId, t, from) =>
        ctx.client.workflow
          .getHandle(workflowIdOf(sessionId))
          .query(steeringQuery, t, from)
          .then((list) => list ?? undefined))
    const steering = control
      ? createSteering({
          control,
          fetch: (from) => read(stream, turn, from),
          base: intent.kind === 'resume' ? had : 0,
          ...(deps.steerPollMs !== undefined ? { intervalMs: deps.steerPollMs } : {}),
          maxIntervalMs: deps.steerMaxPollMs ?? STEER_MAX_POLL_MS,
          ...(deps.steerSleep ? { sleep: deps.steerSleep } : {}),
          onError: (err) => {
            if (!steerFailed) {
              steerFailed = true
              log.warn('steering: the session could not be read', {
                stream,
                turn,
                error: errorMessage(err),
              })
            }
          },
        })
      : undefined
    const onEvent = (event: AgentEvent): void => {
      o.tap?.(event)
      writer.push(steering ? steering.event(event) : event)
      last = { attempt: event.attempt }
      // Throttled by the SDK; it also carries a stop to the activity sooner than the renew does.
      ctx.heartbeat({ runId: event.runId, attempt: event.attempt, seq: event.seq })
    }

    // What the run delivered of the turn's steering list: its ids (the reducer keeps those messages,
    // and builds the history from its own texts), and how many.
    const steeredOut = (): { steered?: number; steeredIds?: string[] } => {
      if (!steering) return {}
      const n = steering.delivered()
      const delivered = steering.deliveredIds()
      return {
        ...(n > 0 ? { steered: n } : {}),
        ...(delivered?.length ? { steeredIds: delivered } : {}),
      }
    }
    await steering?.start()
    let result: IAgentRunResult
    try {
      result = await withTurnScope(scope, () =>
        o.agent.run(
          intent.kind === 'resume'
            ? {
                input: '',
                resumeFromRunId: intent.runId,
                ...(answerIds.length ? { answers: coreAnswersOf(o.answers!) } : {}),
                signal: stop.signal,
                onEvent,
                ...(control ? { control } : {}),
              }
            : {
                runId,
                input: o.input,
                history: o.history,
                ...(o.context ? { context: o.context } : {}),
                signal: stop.signal,
                onEvent,
                ...(control ? { control } : {}),
              },
        ),
      )
    } catch (err) {
      await steering?.stop()
      await writer.flush()
      ctx.cancellationSignal.removeEventListener('abort', onCancel)
      const why = revoked()
      if (why || err instanceof RunLeaseError) {
        log.warn('turn moved', { stream, turn, runId, reason: why ?? errorMessage(err) })
        throw ApplicationFailure.retryable(
          `turn ${turn} left this worker: ${why ?? errorMessage(err)}`,
          'TurnMoved',
        )
      }
      if (stop.signal.aborted) {
        const ran = existing()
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
        throw ApplicationFailure.nonRetryable(errorMessage(err), TURN_REFUSED)
      }
      log.warn('turn failed', { stream, turn, runId, error: errorMessage(err) })
      throw ApplicationFailure.retryable(errorMessage(err), 'TurnFailed')
    }
    await steering?.stop()
    await writer.flush()
    ctx.cancellationSignal.removeEventListener('abort', onCancel)
    const steered = steeredOut()
    if (result.parked) {
      const out = await parkedResult(
        stream,
        turn,
        result.parked.runId,
        last.attempt ?? 1,
        intent.attemptBase,
        result.parked.items,
        o.parkIn,
        o.cannotWait,
      )
      return { ...out, ...steered }
    }
    return {
      status: 'completed',
      runId: result.runId ?? runId,
      attempt: last.attempt ?? 1,
      text: result.text,
      usage: result.usage,
      ...(result.compactedHistory ? { compactedHistory: result.compactedHistory } : {}),
      ...turnHistoryOf(o.input, result.text, result.actionRecord),
      ...steered,
    }
  }

  const runTurn = (input: ITurnInput): Promise<TurnResult> =>
    runOne({
      stream: input.sessionId,
      turn: input.turn,
      agent: deps.agent,
      input: input.input,
      history: input.history,
      ...(input.answers ? { answers: input.answers } : {}),
      ...(input.context ? { context: input.context } : {}),
      started: {
        messageIds: input.messageIds,
        input: input.input,
        ...(input.answers ? { resumed: Object.keys(input.answers) } : {}),
      },
      ...(input.subagents ? { subagents: input.subagents } : {}),
      ...(input.pipelines ? { pipelines: input.pipelines } : {}),
      steer: true,
    })

  // A child's run that parked: `parked` when its workflow waits for answers (and CHILD_ASK lets
  // it); else a refusal - the child cannot wait, so this is a misconfiguration (a deferred tool
  // result in a child, or a child started before child parking).
  const childParkedOf = (out: TurnResult & { status: 'parked' }, may: boolean, what: string) => {
    if (!may) {
      throw ApplicationFailure.nonRetryable(
        `${what} parked: its run cannot wait for answers (CHILD_ASK=${childAsk}${childAsk === 'park' ? ', and this child started before child parking' : ''})`,
        TURN_REFUSED,
      )
    }
    const parkedOut: IChildParked = {
      status: 'parked',
      runId: out.runId,
      attempt: out.attempt,
      requests: out.requests,
    }
    return parkedOut
  }

  // One static subagent call: its profile's agent on the task, as turn 1 of its own stream - so a
  // retry (the worker died) finds the child's run and resumes it, and a second start of the same
  // child returns the answer it already has. A run that parks on a person (`park`): its items are
  // the session's, owned by this child; the workflow resumes the run with `answers`.
  const runSubagent = async (
    input: ISubagentInput & IChildRun,
  ): Promise<SubagentOutcome | IChildParked> => {
    const agent = deps.subagents?.get(input.name)
    if (!agent) {
      throw ApplicationFailure.retryable(
        `subagent "${input.name}" is not configured on this worker (SUBAGENTS)`,
        'SubagentUnknown',
      )
    }
    const may = input.park === true && childAsk === 'park'
    const out = await runOne({
      stream: input.stream,
      turn: 1,
      agent,
      input: input.task,
      history: [],
      ...(input.answers ? { answers: input.answers } : {}),
      started: {
        input: input.task,
        name: input.name,
        parent: { sessionId: input.sessionId, turn: input.turn, runId: input.parentRunId },
        itemId: input.itemId,
      },
      ...(may
        ? {
            mayPark: true,
            parkIn: {
              sessionId: input.sessionId,
              turn: input.turn,
              owner: {
                workflowId: childWorkflowIdOf(input.sessionId, input.parentRunId, input.itemId),
                itemId: input.itemId,
              },
            },
          }
        : { cannotWait: true }),
    })
    if (out.status === 'parked') {
      return childParkedOf(out, may, `subagent "${input.name}"`)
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

  // A pipeline's graph, as this worker has it: read once by the pipeline's workflow (so its
  // history holds the definition the run used). A worker without it: another one may have it.
  const pipelineDefinition = async (input: {
    name: string
  }): Promise<{ definition: PipelineDefinition }> => {
    const p = deps.pipelines?.get(input.name)
    if (!p) {
      throw ApplicationFailure.retryable(
        `pipeline "${input.name}" is not configured on this worker (PIPELINES)`,
        'PipelineUnknown',
      )
    }
    return { definition: p.definition }
  }

  // The route call of a node with routes, where the node ran: the core's pickPipelineRoute with
  // the node agent's config (its decision model, else its planner model, under sharedLimits). It
  // runs after the run, so outside its lease: it heartbeats on its own, a stop aborts it and a
  // lost turn moves it (the retry finds the run complete and asks again). No label, or a failed
  // call, is no route (the core's rule).
  const routeOf = async (
    entry: IPipelineNodeRuntime,
    node: PipelineNode,
    text: string,
  ): Promise<{ route?: string; usage: IUsage } | 'stopped'> => {
    const ctx = Context.current()
    const ac = new AbortController()
    const onCancel = (): void => ac.abort(new Error(`node "${node.id}" stopped`))
    if (ctx.cancellationSignal.aborted) {
      onCancel()
    } else {
      ctx.cancellationSignal.addEventListener('abort', onCancel, { once: true })
    }
    const beat = setInterval(() => ctx.heartbeat({ route: node.id }), deps.routeHeartbeatMs ?? 1000)
    beat.unref?.()
    try {
      return await pickRoute(node, text, { config: entry.config, signal: ac.signal })
    } catch (err) {
      const why = revokedReason(ctx.cancellationDetails)
      if (why) {
        throw ApplicationFailure.retryable(
          `node "${node.id}" left this worker: ${why}`,
          'TurnMoved',
        )
      }
      if (ac.signal.aborted) {
        return 'stopped'
      }
      log.warn('route call failed', { node: node.id, error: errorMessage(err) })
      return { usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 } }
    } finally {
      clearInterval(beat)
      ctx.cancellationSignal.removeEventListener('abort', onCancel)
    }
  }

  // One visit of one pipeline node: the node's agent on the rendered input, as turn 1 of the
  // visit's own stream - so a retry (the worker died) finds the visit's run and resumes it from
  // its snapshot and its call journal (a write it made is not made again), and a second start of
  // the same visit returns the answer it already has. Then the route call. The worker's node must
  // be the one the run was planned with: a worker whose PIPELINES differ leaves it to another.
  const runPipelineNode = async (
    input: IPipelineNodeInput & IChildRun,
  ): Promise<PipelineNodeOutcome | IChildParked> => {
    const entry = deps.pipelines?.get(input.pipeline)?.nodes.get(input.node.id)
    if (!entry) {
      throw ApplicationFailure.retryable(
        `pipeline "${input.pipeline}" has no node "${input.node.id}" on this worker (PIPELINES)`,
        'PipelineUnknown',
      )
    }
    if (canonicalJson(entry.node) !== canonicalJson(input.node)) {
      throw ApplicationFailure.retryable(
        `pipeline "${input.pipeline}": node "${input.node.id}" on this worker is not the node the run was planned with (PIPELINES changed)`,
        'PipelineChanged',
      )
    }
    const text = renderPipelineNodeInput(input.input)
    const may = input.park === true && childAsk === 'park'
    const out = await runOne({
      stream: input.stream,
      turn: 1,
      agent: entry.agent,
      input: text,
      history: [],
      ...(input.answers ? { answers: input.answers } : {}),
      ...(may
        ? {
            mayPark: true,
            parkIn: {
              sessionId: input.sessionId,
              turn: input.turn,
              owner: {
                workflowId: input.workflowId,
                itemId: input.itemId,
                nodeId: input.node.id,
                visit: input.input.visit,
              },
            },
          }
        : { cannotWait: true }),
      started: {
        // The run's snapshot has all of it.
        input: clip(text, PIPELINE_TEXT_MAX_CHARS),
        pipeline: input.pipeline,
        nodeId: input.node.id,
        visit: input.input.visit,
        from: input.input.from.map((f) => f.nodeId),
        parent: { sessionId: input.sessionId, turn: input.turn },
        itemId: input.itemId,
        workflowId: input.workflowId,
      },
    })
    if (out.status === 'parked') {
      return childParkedOf(out, may, `pipeline "${input.pipeline}": node "${input.node.id}"`)
    }
    if (out.status !== 'completed') {
      return out
    }
    const answer = clip(out.text, PIPELINE_TEXT_MAX_CHARS)
    if (!entry.node.routes?.length) {
      return {
        status: 'completed',
        runId: out.runId,
        attempt: out.attempt,
        text: answer,
        usage: out.usage,
      }
    }
    const picked = await routeOf(entry, entry.node, out.text)
    if (picked === 'stopped') {
      return { status: 'stopped', runId: out.runId, attempt: out.attempt, usage: out.usage }
    }
    return {
      status: 'completed',
      runId: out.runId,
      attempt: out.attempt,
      text: answer,
      usage: addUsage(out.usage, picked.usage),
      ...(picked.route ? { route: picked.route } : {}),
    }
  }

  // --- the Orchestrator mode (orchestrator.ts; swarm-shared's orchestrator-state.ts) -------------

  const orchestrator = (): IOrchestratorDeps => {
    if (!deps.orchestrator) {
      throw ApplicationFailure.nonRetryable(
        'the Orchestrator mode is not set up on this worker',
        TURN_REFUSED,
      )
    }
    return deps.orchestrator
  }

  // A call of the session agent outside a run (the planner, the editor): it heartbeats on its
  // own, a user's stop aborts it (the activity ends cancelled), a lost turn moves it (retryable),
  // refused credentials refuse the turn, anything else is retried.
  const guarded = async <T>(what: string, fn: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    const ctx = Context.current()
    const ac = new AbortController()
    const onCancel = (): void => ac.abort(new Error(`${what} stopped`))
    if (ctx.cancellationSignal.aborted) {
      onCancel()
    } else {
      ctx.cancellationSignal.addEventListener('abort', onCancel, { once: true })
    }
    const beat = setInterval(
      () => ctx.heartbeat({ orchestrator: what }),
      deps.routeHeartbeatMs ?? 1000,
    )
    beat.unref?.()
    try {
      return await fn(ac.signal)
    } catch (err) {
      if (err instanceof ApplicationFailure) {
        throw err
      }
      const why = revokedReason(ctx.cancellationDetails)
      if (why) {
        throw ApplicationFailure.retryable(`${what} left this worker: ${why}`, 'TurnMoved')
      }
      if (ac.signal.aborted) {
        throw new CancelledFailure(`${what} stopped by the user`)
      }
      if (isModelCallRefused(err) || isAuthError(err)) {
        throw ApplicationFailure.nonRetryable(errorMessage(err), TURN_REFUSED)
      }
      log.warn('orchestrator call failed', { what, error: errorMessage(err) })
      throw ApplicationFailure.retryable(errorMessage(err), 'OrchestratorFailed')
    } finally {
      clearInterval(beat)
      ctx.cancellationSignal.removeEventListener('abort', onCancel)
    }
  }

  // The planner's announcement, in the session's stream: the turn.started slot, after its marker.
  const announce = (sessionId: string, turn: number, event: Record<string, unknown>) =>
    events.streamBatch({
      stream: sessionId,
      turn,
      turnAttempt: 0,
      events: [{ seq: 1, event: event as IStreamBatch['events'][number]['event'] }],
    })

  // An orchestrated turn's plan: the core's planGraph (the model tiers as its only workers: every
  // node runs through `pipelineNode`, never a tool's execute) on the turn's input and history. A
  // graph is checked against the session agent's config (graphProblems) and RECORDED as version 1
  // for the session and the turn - the definition returned is the recorded one, so what the
  // workflow runs is what a node is checked against. A retry finds it recorded and returns it (no
  // second plan). No graph (small talk, the core's fallback, a graph that names what this agent
  // lacks): the turn runs as an ordinary one.
  const orchestratorPlan = async (input: ITurnInput): Promise<OrchestratorPlan> => {
    const o = orchestrator()
    await events.marker({
      kind: 'started',
      sessionId: input.sessionId,
      turn: input.turn,
      body: { messageIds: input.messageIds, input: input.input },
    })
    const recorded = await o.graphs.version(input.sessionId, input.turn, 1)
    if (recorded) {
      return { kind: 'graph', version: 1, definition: recorded.definition, usage: emptyUsage() }
    }
    const plan = await guarded('the planner', (signal) =>
      o.agent.planGraph({
        input: input.input,
        history: input.history,
        signal,
        workers: 'tiers',
      }),
    )
    if (plan.kind !== 'graph') {
      const reason =
        plan.kind === 'empty' ? 'the request needs no graph' : `no graph: ${plan.reason}`
      if (plan.kind === 'fallback') {
        await announce(input.sessionId, input.turn, {
          type: 'orchestrator.fallback',
          reason: plan.reason,
          ...(plan.issues ? { issues: plan.issues } : {}),
        })
      }
      return { kind: 'plain', reason, usage: plan.usage }
    }
    const problems = graphProblems(o.base, plan.definition)
    if (problems.length) {
      log.warn('orchestrator: graph refused', { sessionId: input.sessionId, problems })
      await announce(input.sessionId, input.turn, {
        type: 'orchestrator.fallback',
        reason: 'the graph names what this swarm cannot run',
        issues: problems,
      })
      return { kind: 'plain', reason: `graph refused: ${problems.join('; ')}`, usage: plan.usage }
    }
    const stored = await o.graphs.record({
      sessionId: input.sessionId,
      turn: input.turn,
      version: 1,
      graph: plan.graph,
      definition: plan.definition,
    })
    await announce(input.sessionId, input.turn, {
      type: 'orchestrator.graph',
      version: 1,
      graph: stored.graph,
      definition: stored.definition,
      thought: plan.thought,
    })
    return { kind: 'graph', version: 1, definition: stored.definition, usage: plan.usage }
  }

  // One pause between waves of an orchestrated graph: the core's proposeGraphEdit on the RECORDED
  // version the engine runs (the workflow names a version, never a graph), with the edits applied
  // so far counted from the record (`orchestrator.maxEdits` holds across pauses and retries). The
  // swarm decides (graphEditDecision): an edit that widens what the graph does or follows
  // untrusted input is applied under 'autopilot' only - refused under 'read-only' and, in v1,
  // under the ask modes. An applied edit is checked against the session agent's config and
  // recorded as the next version; a retry whose edit is on record already returns it.
  const orchestratorRevise = async (input: IGraphReviseInput): Promise<IGraphReviseResult> => {
    const o = orchestrator()
    const { sessionId, turn } = input
    const current = await o.graphs.version(sessionId, turn, input.version)
    if (!current) {
      throw ApplicationFailure.nonRetryable(
        `turn ${turn} has no graph version ${input.version} on record`,
        TURN_REFUSED,
      )
    }
    const next = await o.graphs.version(sessionId, turn, input.version + 1)
    if (next) {
      // This pause's edit, applied by an attempt whose result was lost: the same answer again.
      if (next.atWave === input.view.wave && next.revision) {
        return {
          decision: 'edit',
          version: next.version,
          revision: { ...next.revision, definition: next.definition },
          events: [
            {
              type: 'orchestrator.edit',
              version: next.version,
              mode: 'edit',
              ops: [],
              reason: next.revision.reason ?? '',
              trigger: 'failure',
              status: 'applied',
              graph: next.graph,
              definition: next.definition,
            },
          ],
          usage: emptyUsage(),
        }
      }
      throw ApplicationFailure.nonRetryable(
        `turn ${turn}: graph version ${input.version} is not the latest on record`,
        TURN_REFUSED,
      )
    }
    const proposal = await guarded('the graph editor', (signal) =>
      o.agent.proposeGraphEdit({
        request: input.request,
        graph: current.graph,
        version: current.version,
        edits: current.version - 1,
        view: { ...input.view, definition: current.definition },
        messages: input.messages,
        untrusted: input.untrusted,
        workers: 'tiers',
        signal,
      }),
    )
    const base = { version: current.version, usage: proposal.usage }
    const evs = proposal.events as IGraphReviseResult['events']
    if (proposal.decision === 'keep' || proposal.decision === 'refused') {
      return { decision: proposal.decision, ...base, events: evs }
    }
    if (proposal.decision === 'finish') {
      return {
        decision: 'finish',
        ...base,
        revision: { finish: true, ...(proposal.reason ? { reason: proposal.reason } : {}) },
        events: evs,
      }
    }
    const problems = graphProblems(o.base, proposal.definition)
    const verdict = problems.length
      ? { apply: false as const, reason: problems.join('; ') }
      : graphEditDecision(o.base.toolApproval?.mode, proposal)
    if (!verdict.apply) {
      return {
        decision: 'refused',
        ...base,
        events: [
          ...evs.filter((e) => !(e.type === 'orchestrator.edit' && e.status === 'applied')),
          {
            type: 'orchestrator.edit',
            version: current.version,
            mode: 'edit',
            ops: [],
            reason: proposal.reason,
            trigger: proposal.trigger,
            status: 'refused',
            issues: [verdict.reason],
            diff: proposal.diff,
            ...(proposal.widens.length ? { widens: proposal.widens } : {}),
            ...(proposal.tainted ? { tainted: true } : {}),
          },
        ],
      }
    }
    const { definition: _definition, ...revision } = proposal.revision
    void _definition
    const stored = await o.graphs.record({
      sessionId,
      turn,
      version: current.version + 1,
      atWave: input.view.wave,
      graph: proposal.graph,
      definition: proposal.definition,
      revision,
    })
    return {
      decision: 'edit',
      version: stored.version,
      revision: { ...(stored.revision ?? revision), definition: stored.definition },
      events: evs,
      usage: proposal.usage,
    }
  }

  // One visit of a node of an orchestrated turn's graph. The node must be, byte for byte, a node
  // of the graph version recorded for its session and turn (graphNodeMatches) - a workflow input
  // that says anything else runs nothing. Its agent is the session agent's config narrowed to what
  // the node names (orchestratedNodeConfig: a name the agent lacks or another model refuses it),
  // built for the visit and closed after. Otherwise a pipeline node's visit: its own stream, a
  // resume from its journal after a crash, the route call; an ask is a denial (v1: it cannot wait).
  const runOrchestratedNode = async (
    input: IPipelineNodeInput & IChildRun,
  ): Promise<PipelineNodeOutcome | IChildParked> => {
    const o = orchestrator()
    const where = `turn ${input.turn}: node "${String(input.node?.id)}"`
    if (!input.orchestrated) {
      throw ApplicationFailure.nonRetryable(`${where} is not a node of a graph`, TURN_REFUSED)
    }
    const recorded = await o.graphs.version(input.sessionId, input.turn, input.orchestrated.version)
    if (!graphNodeMatches(recorded?.definition, input.node)) {
      log.warn('orchestrator: node refused', {
        sessionId: input.sessionId,
        turn: input.turn,
        node: input.node?.id,
      })
      throw ApplicationFailure.nonRetryable(
        `${where} is not a node of graph version ${input.orchestrated.version} as recorded for this session and turn`,
        TURN_REFUSED,
      )
    }
    let config: IAgentConfig
    try {
      config = orchestratedNodeConfig(o.base, input.node, o.catalog)
    } catch (err) {
      if (err instanceof OrchestratedNodeRefused) {
        throw ApplicationFailure.nonRetryable(`${where}: ${err.message}`, TURN_REFUSED)
      }
      throw err
    }
    const agent = await o.nodeAgent(config)
    const called = new Set<string>()
    try {
      const text = orchestratedNodeInput(input.node, renderPipelineNodeInput(input.input))
      const out = await runOne({
        stream: input.stream,
        turn: 1,
        agent,
        input: text,
        history: [],
        cannotWait: true,
        tap: (event) => {
          if (event.type === 'step.complete') {
            for (const call of event.result.toolCalls) called.add(call.name)
          }
        },
        started: {
          input: clip(text, PIPELINE_TEXT_MAX_CHARS),
          pipeline: input.pipeline,
          nodeId: input.node.id,
          visit: input.input.visit,
          from: input.input.from.map((f) => f.nodeId),
          parent: { sessionId: input.sessionId, turn: input.turn },
          itemId: input.itemId,
          workflowId: input.workflowId,
          version: input.orchestrated.version,
        },
      })
      if (out.status === 'parked') {
        return childParkedOf(out, false, where)
      }
      if (out.status !== 'completed') {
        return out
      }
      // Every attempt's tool calls (a resumed run's earlier steps are in its snapshot).
      const row = await runs.latestRunOfTurn(input.stream, 1)
      for (const step of row?.snapshot?.trace ?? []) {
        for (const call of step.toolCalls ?? []) called.add(call.name)
      }
      const untrusted = untrustedOf(called)
      const answer = clip(out.text, PIPELINE_TEXT_MAX_CHARS)
      const picked = input.node.routes?.length
        ? await routeOf({ node: input.node, agent, config }, input.node, out.text)
        : undefined
      if (picked === 'stopped') {
        return { status: 'stopped', runId: out.runId, attempt: out.attempt, usage: out.usage }
      }
      return {
        status: 'completed',
        runId: out.runId,
        attempt: out.attempt,
        text: answer,
        usage: picked ? addUsage(out.usage, picked.usage) : out.usage,
        ...(picked?.route ? { route: picked.route } : {}),
        ...(untrusted.length ? { untrusted } : {}),
      }
    } finally {
      await agent.close().catch(() => {})
    }
  }

  const endTurn = async (end: ITurnEnd): Promise<void> => {
    const { sessionId, turn, closes, ...body } = end
    await events.marker({ kind: 'ended', sessionId, turn, body })
    // Whatever the turn still waited for is over with it (a stopped park) - its children's own
    // items too (they are the session's, in the same turn).
    await parked.cancelTurn(sessionId, turn)
    // A child: whatever it still waited for is over with it.
    if (closes) {
      await parked.cancelOwned(closes.sessionId, closes.owner)
    }
  }

  const writeMarkers = async (markers: IStreamMarker[]): Promise<void> => {
    await events.streamMarkers(markers)
  }

  // A batch of a pipeline's own stream (its engine's events, numbered by the workflow). Written
  // once: a retried batch is a no-op.
  const writeStream = async (batch: IStreamBatch): Promise<void> => {
    await events.streamBatch(batch)
  }

  return {
    runTurn,
    runSubagent,
    pipelineDefinition,
    runPipelineNode,
    orchestratorPlan,
    orchestratorRevise,
    runOrchestratedNode,
    endTurn,
    writeMarkers,
    writeStream,
  }
}

export type SwarmActivities = ReturnType<typeof createActivities>
