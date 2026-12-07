// The Orchestrator mode on the swarm, its platform-independent part: plain functions over plain
// data, like session-state.ts and pipeline-state.ts - no I/O, no clock, no randomness. A session
// whose options say `mode: 'orchestrator'` runs each turn as a graph of agents:
//
//   plan    - the planner lays the turn out as a graph (the core's `agent.planGraph`), recorded as
//             version 1 for the session and the turn; no graph -> the turn runs as an ordinary one
//   run     - the graph runs as a `pipeline` child: the core's engine schedules, every node visit
//             is a child of its own on any worker
//   revise  - at every pause between waves the graph editor is asked (`agent.proposeGraphEdit`);
//             an edit is applied (and recorded as the next version) or refused, by the session's
//             approval mode (graphEditDecision)
//   answer  - the graph's answer (its last terminal node's) is the turn's
//
// A node runs only if it is a node of a version recorded for its session and turn, byte for byte,
// and its tools and model come only from the session agent's config (the platform's activity).
import type { IUsage } from '@dudko.dev/agent'
import type { PipelineRevisionView, PipelineTraceEntry } from '@dudko.dev/agent/pipeline-engine'
import { emptyUsage, sumUsage } from './pipeline-state.ts'
import { graphItemIdOf, graphWorkflowIdOf } from './session-ids.ts'
import type {
  IGraphReviseInput,
  IGraphReviseResult,
  IPipelineInput,
  ISessionOptions,
  ITurnInput,
  IUserMessage,
  PipelineOutcome,
  TurnResult,
} from './session-types.ts'

// Whether the session's turns are orchestrated. The only reading of `options.mode`: a session
// started without it never asks the platform's patch (its recorded commands stay the same).
export const isOrchestrated = (options: ISessionOptions): boolean => options.mode === 'orchestrator'

// Whether each fresh turn asks first which mode it runs in (SESSION_MODE=auto). The only other
// reading of `options.mode`: a session started without 'auto' never asks the platform's patch.
export const choosesMode = (options: ISessionOptions): boolean => options.mode === 'auto'

// The tools whose results the run does not control (the core's own list): an edit of the graph
// after a visit that called one is "tainted" - it needs a person's yes.
export const UNTRUSTED_TOOLS: readonly string[] = ['web_fetch', 'web_search']

export const untrustedOf = (toolNames: Iterable<string>): string[] => [
  ...new Set([...toolNames].filter((name) => UNTRUSTED_TOOLS.includes(name))),
]

// --- the approval decision ---------------------------------------------------------------------

export type GraphApprovalMode = 'autopilot' | 'ask-writes' | 'ask-all' | 'read-only'

// Why an edit that needed a person's yes was refused under the ask modes (v1: no graph waits for a
// person; parking an edit comes later).
export const GRAPH_EDIT_CANNOT_ASK = 'this swarm cannot ask while a graph runs'
export const GRAPH_EDIT_READ_ONLY =
  'the approval mode is read-only: an edit that widens what the graph does is refused'

export type GraphEditVerdict = { apply: true } | { apply: false; reason: string }

// An edit the editor proposed, by the session's approval mode. One that neither widens what the
// graph does nor follows untrusted input is applied in every mode (it needs nobody's yes); one that
// does is applied under 'autopilot' only - 'read-only' refuses it, and the ask modes refuse it too
// (v1: GRAPH_EDIT_CANNOT_ASK). An unknown mode refuses.
export const graphEditDecision = (
  mode: string | undefined,
  edit: { widens: readonly string[]; tainted: boolean },
): GraphEditVerdict => {
  if (edit.widens.length === 0 && !edit.tainted) {
    return { apply: true }
  }
  if (mode === undefined || mode === 'autopilot') {
    return { apply: true }
  }
  if (mode === 'read-only') {
    return { apply: false, reason: GRAPH_EDIT_READ_ONLY }
  }
  return { apply: false, reason: GRAPH_EDIT_CANNOT_ASK }
}

// --- the session's side ------------------------------------------------------------------------

// The `pipeline` child that runs the turn's graph.
export const orchestratedPipelineInput = (
  state: { sessionId: string; options: ISessionOptions },
  turn: ITurnInput,
  definition: NonNullable<IPipelineInput['definition']>,
): IPipelineInput => {
  const o = state.options
  const workflowId = graphWorkflowIdOf(state.sessionId, turn.turn)
  return {
    sessionId: state.sessionId,
    turn: turn.turn,
    parentRunId: workflowId,
    itemId: graphItemIdOf(turn.turn),
    workflowId,
    // The graph's events go to the session's own stream, in its turn.
    stream: state.sessionId,
    name: 'orchestrator',
    task: turn.input,
    options: {
      turnTimeoutMs: o.turnTimeoutMs,
      heartbeatTimeoutMs: o.heartbeatTimeoutMs,
      maxTurnAttempts: o.maxTurnAttempts,
    },
    definition,
    orchestrated: { version: 1 },
  }
}

// The steered messages of the running turn the session has not handed the graph yet (in order).
export const graphMessagesToSend = (
  steered: readonly IUserMessage[],
  sent: ReadonlySet<string>,
): IUserMessage[] => steered.filter((m) => !sent.has(m.id))

// The graph's outcome as the turn's: its answer (the last terminal node's) and the usage of the
// plan, the visits and the edits; the steered messages it handed the editor stay with the turn.
// A pipeline's failure is the turn's (its error); a stop is a stop.
export type GraphTurnOutcome = TurnResult | { status: 'failed'; error: string }

export const graphTurnOutcomeOf = (
  outcome: PipelineOutcome,
  planUsage: IUsage,
  workflowId: string,
): GraphTurnOutcome => {
  const steered = outcome.steeredIds?.length
    ? { steeredIds: outcome.steeredIds, steered: outcome.steeredIds.length }
    : {}
  const usage = sumUsage(planUsage, outcome.usage)
  if (outcome.status === 'completed') {
    return {
      status: 'completed',
      runId: workflowId,
      attempt: 1,
      text: outcome.text,
      usage,
      ...steered,
    }
  }
  if (outcome.status === 'stopped') {
    return { status: 'stopped', runId: workflowId, usage, ...steered }
  }
  return { status: 'failed', error: outcome.error }
}

// --- the pipeline's side -----------------------------------------------------------------------

// What the `pipeline` workflow keeps about its graph while it runs: the version the engine runs
// (1 + the edits applied), what the person said into the turn since the last pause, the messages
// handed to the editor (the turn keeps them), the untrusted tools since the last applied edit, and
// what the editor spent.
export interface IGraphState {
  version: number
  edits: number
  inbox: IUserMessage[]
  seen: string[]
  delivered: string[]
  untrusted: string[]
  usage: IUsage
}

export const initialGraphState = (version = 1): IGraphState => ({
  version,
  edits: 0,
  inbox: [],
  seen: [],
  delivered: [],
  untrusted: [],
  usage: emptyUsage(),
})

// A message the session forwarded (its `graphMessage` signal): once per id, in arrival order.
export const acceptGraphMessage = (g: IGraphState, message: IUserMessage): boolean => {
  if (g.seen.includes(message.id) || typeof message.text !== 'string') {
    return false
  }
  g.seen.push(message.id)
  g.inbox.push({ id: message.id, text: message.text, at: message.at })
  return true
}

// A visit finished: the untrusted tools it called count until the next applied edit.
export const graphVisitFinished = (g: IGraphState, untrusted: readonly string[] = []): void => {
  for (const name of untrustedOf(untrusted)) {
    if (!g.untrusted.includes(name)) g.untrusted.push(name)
  }
}

// A trace entry's text as the editor reads it (the last answers of the nodes): bounded, so the
// activity's input stays well under the platform's payload limit whatever the graph wrote.
export const GRAPH_TRACE_TEXT_MAX_CHARS = 4_000

const slimTrace = (trace: readonly PipelineTraceEntry[]): PipelineTraceEntry[] =>
  trace
    .filter((t): t is Extract<PipelineTraceEntry, { type: 'node' }> => t.type === 'node')
    .map((t) => ({
      ...t,
      text:
        t.text.length > GRAPH_TRACE_TEXT_MAX_CHARS
          ? `${t.text.slice(0, GRAPH_TRACE_TEXT_MAX_CHARS - 1)}…`
          : t.text,
    }))

// The pause, as the activity is given it: the version the engine runs (never a graph: the activity
// reads the recorded one), the view without its definition, and the messages since the last pause
// - taken now, so they are handed to the editor exactly once (delivered).
export const graphReviseInputOf = (
  g: IGraphState,
  input: Pick<IPipelineInput, 'sessionId' | 'turn' | 'task'>,
  view: PipelineRevisionView,
): IGraphReviseInput => {
  const messages = g.inbox.splice(0)
  for (const m of messages) g.delivered.push(m.id)
  const { definition: _definition, ...rest } = view
  void _definition
  return {
    sessionId: input.sessionId,
    turn: input.turn,
    request: input.task,
    version: g.version,
    view: { ...rest, trace: slimTrace(view.trace) },
    messages: messages.map((m) => m.text),
    untrusted: [...g.untrusted],
  }
}

// The editor's answer at a pause, kept: what it spent, and an applied edit - the next version, the
// edits counted, the untrusted tools forgotten (the person's yes, or autopilot, covered them).
export const graphRevised = (g: IGraphState, result: IGraphReviseResult): void => {
  g.usage = sumUsage(g.usage, result.usage)
  if (result.decision === 'edit' && result.revision && result.version > g.version) {
    g.version = result.version
    g.edits += 1
    g.untrusted = []
  }
}

// What the graph reports beside its outcome (IGraphReport).
export const graphReportOf = (g: IGraphState): { steeredIds?: string[]; edits?: number } => ({
  ...(g.delivered.length ? { steeredIds: [...g.delivered] } : {}),
  ...(g.edits ? { edits: g.edits } : {}),
})
