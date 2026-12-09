import type { AgentEvent, IUsage, PipelineResult, PipelineStop } from '@dudko.dev/agent-web'

// The pipeline's event → UI mapping: a pure reducer, like `agentStateReducer` for one agent. No
// React, no clock, no randomness - the same events always give the same state, so it is tested
// against recorded event sequences and a host can build its own UI on it.

export type PipelineRunStatus = 'idle' | 'running' | 'done' | 'failed' | 'stopped'

/**
 * `waiting`: an edge fired towards the node and it has not started yet (it waits for its wave,
 * or for the other branch of a fan-in). `skipped`: a cap refused the visit.
 */
export type PipelineNodeStatus = 'idle' | 'waiting' | 'running' | 'done' | 'failed' | 'skipped'

/** What the node's own agent is doing right now, in one line's worth. */
export interface PipelineNodeActivity {
  phase?: 'plan' | 'execute' | 'replan' | 'synthesize'
  /** The plan step in progress, with its place in the plan (1-based, as the core counts). */
  step?: string
  stepIndex?: number
  stepTotal?: number
  /** The tool being called, while it runs. */
  tool?: string
  /** Tool calls made in this visit so far. */
  toolCalls: number
}

export interface PipelineOutputView {
  visit: number
  text: string
  route?: string
  /** Why the route, in the router's words. */
  reason?: string
}

export interface PipelineNodeView {
  status: PipelineNodeStatus
  /** Visits started. */
  visits: number
  /** The nodes whose outputs the current (or last) visit received. */
  from: string[]
  /** One entry per finished visit, in order. */
  outputs: PipelineOutputView[]
  activity?: PipelineNodeActivity
  error?: string
  /** Why the last activation was refused. */
  skipped?: 'maxRuns' | 'maxNodeVisits'
  /** Tokens of all its finished visits. */
  usage?: IUsage
}

export interface PipelineEdgeView {
  from: string
  to: string
  /** The last decision. */
  fired: boolean
  /** The visit of the source node that decided it. */
  visit: number
  /** How many times it fired in this run. */
  count: number
  /** It fired and what it carries has not been consumed yet: the target waits or runs. */
  live: boolean
}

/** A tool call of a node's agent in one visit: what it was given and what it answered, clipped. */
export interface PipelineToolCallView {
  name: string
  /** The input as JSON, cut at {@link PIPELINE_VIEW_LIMITS}.toolText characters. */
  input: string
  /** The result as JSON (or its text), cut the same way; absent while it runs. */
  output?: string
  /** false: the tool failed or was refused. Absent while it runs. */
  ok?: boolean
}

/** One step of a visit's agent: what it was, what it said, whether it said it could not go on. */
export interface PipelineVisitStepView {
  description: string
  /** Its summary once it finished, cut at {@link PIPELINE_VIEW_LIMITS}.toolText characters. */
  summary?: string
  /** It said it could not do its work (or the output limit cut it off). */
  blocked?: boolean
}

/** A file a visit wrote or deleted in the workspace (`file.written` / `file.deleted`, generate_image). */
export interface PipelineFileChangeView {
  path: string
  change: 'written' | 'deleted'
}

/** One node visit, in the order visits started: the run as a timeline. */
export interface PipelineVisitView {
  nodeId: string
  visit: number
  from: string[]
  /**
   * The visits whose outputs it was handed (`from`, each with the visit of that node that wrote
   * it); `visit` is absent for an output handed in from outside the run (a run started at a node).
   */
  inputs?: { nodeId: string; visit?: number }[]
  status: 'running' | 'done' | 'failed' | 'stopped'
  text?: string
  route?: string
  /** Why the route, in the router's words. */
  reason?: string
  error?: string
  /** Tokens: counted as they arrive while it runs, the visit's own total when it finished. */
  usage?: IUsage
  /** Its agent's tool calls, in order (at most {@link PIPELINE_VIEW_LIMITS}.toolCalls). */
  tools?: PipelineToolCallView[]
  /**
   * Its agent's steps, in order (at most {@link PIPELINE_VIEW_LIMITS}.steps): what each was, and
   * what it said when it finished (cut at `toolText`). A node of one direct step has one.
   */
  steps?: PipelineVisitStepView[]
  /** The files it wrote or deleted, each path once (its last change). */
  files?: PipelineFileChangeView[]
  /** When it started and ended, as the host's clock said (the `at` of the actions). */
  startedAt?: number
  endedAt?: number
}

/** How much of a visit the state keeps. */
export const PIPELINE_VIEW_LIMITS = {
  /** Characters of a tool call's input or result. */
  toolText: 4000,
  /** Tool calls kept per visit (the count goes on in the node's activity). */
  toolCalls: 200,
  /** Files kept per visit. */
  files: 500,
  /** Steps kept per visit. */
  steps: 50,
} as const

export interface PipelineUiState {
  status: PipelineRunStatus
  /** The request of the current (or last) run. */
  input?: string
  /** The definition's name, as the run reported it. */
  name?: string
  /** By node id. A node the run has not touched is absent: read it with `pipelineNodeView`. */
  nodes: Record<string, PipelineNodeView>
  /** By edge id: the last decision on each edge that was decided. */
  edges: Record<string, PipelineEdgeView>
  /** The edges the node that finished last fired. */
  lastFired: string[]
  visits: PipelineVisitView[]
  /** The final text (set when the run ends). */
  text: string
  usage: IUsage
  /** Node visits started. */
  runs: number
  stoppedBy?: PipelineStop
  /** The first activation a cap refused: which node, and which cap. */
  capped?: { nodeId: string; reason: 'maxRuns' | 'maxNodeVisits' }
  error?: string
  /** The node whose failure ended the run. */
  failedNode?: string
}

export type PipelineAction =
  | { type: 'run.start'; input: string }
  /** `at`: the host's clock (ms) when the event arrived - for the visits' times; optional. */
  | { type: 'event'; event: AgentEvent; at?: number }
  /** `run` resolved. */
  | { type: 'run.result'; result: PipelineResult }
  /** `run` rejected, or could not start. */
  | { type: 'run.error'; error: string; nodeId?: string }
  | { type: 'reset' }

const ZERO: IUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 }

const IDLE_NODE: PipelineNodeView = { status: 'idle', visits: 0, from: [], outputs: [] }

export const createInitialPipelineState = (): PipelineUiState => ({
  status: 'idle',
  nodes: {},
  edges: {},
  lastFired: [],
  visits: [],
  text: '',
  usage: ZERO,
  runs: 0,
})

/** A node's view; an idle one for a node the run has not touched. */
export const pipelineNodeView = (state: PipelineUiState, nodeId: string): PipelineNodeView =>
  state.nodes[nodeId] ?? IDLE_NODE

const sum = (a: IUsage | undefined, b: IUsage | undefined): IUsage => {
  const out: Record<string, number> = { ...(a ?? ZERO) }
  for (const [key, value] of Object.entries(b ?? {})) {
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = (out[key] ?? 0) + value
  }
  return out as unknown as IUsage
}

const withNode = (
  state: PipelineUiState,
  nodeId: string,
  patch: (node: PipelineNodeView) => PipelineNodeView,
): PipelineUiState => ({
  ...state,
  nodes: { ...state.nodes, [nodeId]: patch(pipelineNodeView(state, nodeId)) },
})

// The run is over: nothing waits or runs any more, and no edge carries anything.
const settle = (state: PipelineUiState, visitStatus: 'stopped' | 'done'): PipelineUiState => {
  const nodes: PipelineUiState['nodes'] = {}
  for (const [id, node] of Object.entries(state.nodes)) {
    if (node.status === 'running' || node.status === 'waiting') {
      const { activity, ...rest } = node
      void activity
      nodes[id] = { ...rest, status: node.outputs.length > 0 ? 'done' : 'idle' }
    } else {
      nodes[id] = node
    }
  }
  const edges: PipelineUiState['edges'] = {}
  for (const [id, edge] of Object.entries(state.edges)) {
    edges[id] = edge.live ? { ...edge, live: false } : edge
  }
  return {
    ...state,
    nodes,
    edges,
    visits: state.visits.map((v) => (v.status === 'running' ? { ...v, status: visitStatus } : v)),
  }
}

const quiet = (state: PipelineUiState, to: string): PipelineUiState['edges'] => {
  let edges = state.edges
  for (const [id, edge] of Object.entries(state.edges)) {
    if (edge.live && edge.to === to) {
      if (edges === state.edges) edges = { ...state.edges }
      edges[id] = { ...edge, live: false }
    }
  }
  return edges
}

const patchVisit = (
  visits: PipelineVisitView[],
  nodeId: string,
  visit: number,
  patch: Partial<PipelineVisitView>,
): PipelineVisitView[] =>
  visits.map((v) => (v.nodeId === nodeId && v.visit === visit ? { ...v, ...patch } : v))

// An event of a node's own agent: keep one line of it.
const activityOf = (
  current: PipelineNodeActivity | undefined,
  event: AgentEvent,
): PipelineNodeActivity | undefined => {
  const base = current ?? { toolCalls: 0 }
  switch (event.type) {
    case 'run.start':
      return { phase: 'plan', toolCalls: 0 }
    case 'step.start':
      return {
        phase: 'execute',
        step: event.step.description,
        stepIndex: event.index,
        stepTotal: event.total,
        toolCalls: base.toolCalls,
      }
    case 'step.tool-call':
      return { ...base, phase: 'execute', tool: event.name, toolCalls: base.toolCalls + 1 }
    case 'step.tool-result':
    case 'step.complete': {
      if (base.tool === undefined) return current
      const { tool, ...rest } = base
      void tool
      return rest
    }
    case 'replan.decision':
      return base.phase === 'replan' && base.tool === undefined
        ? current
        : { toolCalls: base.toolCalls, phase: 'replan' }
    case 'final.text-delta':
    case 'final.reasoning-delta':
      return base.phase === 'synthesize'
        ? current
        : { toolCalls: base.toolCalls, phase: 'synthesize' }
    default:
      return current
  }
}

/** A value as one clipped line of JSON (a string as it is). */
const clipJson = (value: unknown): string => {
  let text: string
  if (typeof value === 'string') text = value
  else {
    try {
      text = JSON.stringify(value) ?? String(value)
    } catch {
      text = String(value)
    }
  }
  const max = PIPELINE_VIEW_LIMITS.toolText
  return text.length > max ? `${text.slice(0, max)}…` : text
}

/** What a node agent's event adds to its running visit: a tool call, a file, tokens. */
const recordInVisit = (state: PipelineUiState, event: AgentEvent): PipelineUiState => {
  const nodeId = event.nodeId as string
  const index = state.visits.findIndex(
    (v) =>
      v.nodeId === nodeId &&
      v.status === 'running' &&
      (event.visit === undefined || v.visit === event.visit),
  )
  if (index < 0) return state
  const v = state.visits[index] as PipelineVisitView
  let next: PipelineVisitView | undefined
  const withFile = (path: string, change: PipelineFileChangeView['change']) => {
    const files = (v.files ?? []).filter((f) => f.path !== path)
    if (files.length >= PIPELINE_VIEW_LIMITS.files) return v
    return { ...v, files: [...files, { path, change }] }
  }
  switch (event.type) {
    case 'step.tool-call': {
      const tools = v.tools ?? []
      if (tools.length >= PIPELINE_VIEW_LIMITS.toolCalls) return state
      next = { ...v, tools: [...tools, { name: event.name, input: clipJson(event.input) }] }
      break
    }
    case 'step.tool-result': {
      const tools = [...(v.tools ?? [])]
      // Results pair with calls by name, first in first out - as the executor pairs them.
      const at = tools.findIndex((t) => t.name === event.name && t.ok === undefined)
      if (at >= 0) {
        tools[at] = {
          ...(tools[at] as PipelineToolCallView),
          output: clipJson(event.output),
          ok: event.ok,
        }
        next = { ...v, tools }
      }
      // A picture generate_image made is a file of the visit too (it emits no file.written).
      const made = (event.output as { path?: unknown } | undefined)?.path
      if (event.ok && event.name === 'generate_image' && typeof made === 'string') {
        next = { ...withFile(made, 'written'), ...(next?.tools ? { tools: next.tools } : {}) }
      }
      break
    }
    case 'step.start': {
      const steps = v.steps ?? []
      if (steps.length >= PIPELINE_VIEW_LIMITS.steps) return state
      next = { ...v, steps: [...steps, { description: event.step.description }] }
      break
    }
    case 'step.complete': {
      const steps = [...(v.steps ?? [])]
      // The step that finished: the last one of its description still without a summary.
      let at = -1
      for (let i = steps.length - 1; i >= 0; i -= 1) {
        const s = steps[i] as PipelineVisitStepView
        if (s.summary === undefined && s.description === event.step.description) {
          at = i
          break
        }
      }
      if (at < 0) return state
      const summary = event.result.summary ?? ''
      const max = PIPELINE_VIEW_LIMITS.toolText
      steps[at] = {
        ...(steps[at] as PipelineVisitStepView),
        summary: summary.length > max ? `${summary.slice(0, max)}…` : summary,
        ...(event.result.blocked ? { blocked: true } : {}),
      }
      next = { ...v, steps }
      break
    }
    case 'file.written':
      next = withFile(event.path, 'written')
      break
    case 'file.deleted':
      next = withFile(event.path, 'deleted')
      break
    case 'usage':
      next = { ...v, usage: sum(v.usage, event.usage) }
      break
    default:
      return state
  }
  if (!next || next === v) return state
  const visits = [...state.visits]
  visits[index] = next
  return { ...state, visits }
}

const reduceEvent = (state: PipelineUiState, event: AgentEvent, at?: number): PipelineUiState => {
  switch (event.type) {
    case 'pipeline.started':
      return event.pipeline === state.name ? state : { ...state, name: event.pipeline }

    case 'pipeline.node.started': {
      const next = withNode(state, event.nodeId, (node) => {
        const { error, skipped, activity, ...rest } = node
        void [error, skipped, activity]
        return { ...rest, status: 'running', visits: event.visit, from: event.from }
      })
      const inputs = event.from.map((nodeId) => {
        const last = [...state.visits]
          .reverse()
          .find((v) => v.nodeId === nodeId && v.status === 'done')
        return last ? { nodeId, visit: last.visit } : { nodeId }
      })
      return {
        ...next,
        runs: state.runs + 1,
        visits: [
          ...state.visits,
          {
            nodeId: event.nodeId,
            visit: event.visit,
            from: event.from,
            ...(inputs.length ? { inputs } : {}),
            status: 'running',
            ...(at !== undefined ? { startedAt: at } : {}),
          },
        ],
      }
    }

    case 'pipeline.node.finished': {
      // A visit that said it failed (the Orchestrator mode's editor is asked): the run goes on.
      if (event.failed !== undefined) {
        const failedNext = withNode(state, event.nodeId, (node) => {
          const { activity, ...rest } = node
          void activity
          return { ...rest, status: 'failed', error: event.failed }
        })
        return {
          ...failedNext,
          edges: quiet(state, event.nodeId),
          lastFired: [],
          visits: patchVisit(state.visits, event.nodeId, event.visit, {
            status: 'failed',
            error: event.failed,
            ...(at !== undefined ? { endedAt: at } : {}),
          }),
        }
      }
      const output: PipelineOutputView = {
        visit: event.visit,
        text: event.text,
        ...(event.route !== undefined ? { route: event.route } : {}),
        ...(event.reason !== undefined ? { reason: event.reason } : {}),
      }
      const next = withNode(state, event.nodeId, (node) => {
        const { activity, ...rest } = node
        void activity
        return {
          ...rest,
          status: 'done',
          outputs: [...node.outputs, output],
          ...(event.usage ? { usage: sum(node.usage, event.usage as IUsage) } : {}),
        }
      })
      return {
        ...next,
        edges: quiet(state, event.nodeId),
        lastFired: [],
        usage: sum(state.usage, event.usage as IUsage | undefined),
        visits: patchVisit(state.visits, event.nodeId, event.visit, {
          status: 'done',
          text: event.text,
          ...(event.route !== undefined ? { route: event.route } : {}),
          ...(event.reason !== undefined ? { reason: event.reason } : {}),
          ...(event.usage ? { usage: event.usage as IUsage } : {}),
          ...(at !== undefined ? { endedAt: at } : {}),
        }),
      }
    }

    case 'pipeline.node.failed': {
      const settled = settle(
        {
          ...state,
          visits: patchVisit(state.visits, event.nodeId, event.visit, {
            status: 'failed',
            error: event.error,
            ...(at !== undefined ? { endedAt: at } : {}),
          }),
        },
        'stopped',
      )
      const next = withNode(settled, event.nodeId, (node) => {
        const { activity, ...rest } = node
        void activity
        return { ...rest, status: 'failed', error: event.error }
      })
      return { ...next, status: 'failed', error: event.error, failedNode: event.nodeId }
    }

    case 'pipeline.node.skipped': {
      // Removed by a revision of the graph (the Orchestrator mode's edits): not a cap.
      if (event.reason === 'removed') {
        return {
          ...withNode(state, event.nodeId, (node) => ({
            ...node,
            status: 'skipped',
            from: event.from,
          })),
          edges: quiet(state, event.nodeId),
        }
      }
      const cap = event.reason
      const next = withNode(state, event.nodeId, (node) => ({
        ...node,
        status: 'skipped',
        skipped: cap,
        from: event.from,
      }))
      return {
        ...next,
        edges: quiet(state, event.nodeId),
        ...(state.capped ? {} : { capped: { nodeId: event.nodeId, reason: cap } }),
      }
    }

    case 'pipeline.edge': {
      const before = state.edges[event.edgeId]
      const edge: PipelineEdgeView = {
        from: event.from,
        to: event.to,
        fired: event.fired,
        visit: event.visit,
        count: (before?.count ?? 0) + (event.fired ? 1 : 0),
        live: event.fired,
      }
      const next: PipelineUiState = {
        ...state,
        edges: { ...state.edges, [event.edgeId]: edge },
        lastFired: event.fired ? [...state.lastFired, event.edgeId] : state.lastFired,
      }
      if (!event.fired) return next
      const target = pipelineNodeView(next, event.to)
      // A node that is running takes this output in a later visit; its status stays.
      if (target.status === 'running' || target.status === 'waiting') return next
      return withNode(next, event.to, (node) => ({ ...node, status: 'waiting' }))
    }

    case 'pipeline.finished': {
      const settled = settle(state, event.stoppedBy === 'aborted' ? 'stopped' : 'done')
      const { stoppedBy, ...rest } = settled
      void stoppedBy
      return {
        ...rest,
        status: event.stoppedBy === 'aborted' ? 'stopped' : 'done',
        runs: event.runs,
        ...(event.stoppedBy ? { stoppedBy: event.stoppedBy } : {}),
      }
    }

    default: {
      // Everything else is an event of one node's own agent.
      if (event.nodeId === undefined) return state
      const node = state.nodes[event.nodeId]
      if (!node || node.status !== 'running') return state
      const recorded = recordInVisit(state, event)
      const activity = activityOf(node.activity, event)
      if (activity === node.activity) return recorded
      return withNode(recorded, event.nodeId, (n) => ({ ...n, activity }))
    }
  }
}

/** Fold one action into the state. Returns the same object when nothing changed. */
export const pipelineStateReducer = (
  state: PipelineUiState,
  action: PipelineAction,
): PipelineUiState => {
  switch (action.type) {
    case 'reset':
      return createInitialPipelineState()
    case 'run.start':
      return { ...createInitialPipelineState(), status: 'running', input: action.input }
    case 'event':
      return reduceEvent(state, action.event, action.at)
    case 'run.result': {
      const { result } = action
      const settled = state.status === 'running' ? settle(state, 'done') : state
      const { stoppedBy, ...rest } = settled
      void stoppedBy
      return {
        ...rest,
        status:
          state.status === 'running'
            ? result.stoppedBy === 'aborted'
              ? 'stopped'
              : 'done'
            : state.status,
        text: result.text,
        usage: result.usage as IUsage,
        runs: result.runs,
        ...(result.stoppedBy ? { stoppedBy: result.stoppedBy } : {}),
      }
    }
    case 'run.error': {
      const settled = settle(state, 'stopped')
      return {
        ...settled,
        status: 'failed',
        // The node's own words (from `pipeline.node.failed`) say more than the wrapper's.
        error: state.error ?? action.error,
        ...(action.nodeId && !state.failedNode ? { failedNode: action.nodeId } : {}),
      }
    }
  }
}
