// The Orchestrator mode's calls for a host that runs the graph itself (a durable workflow, a
// queue): `agent.chooseMode` asks whether a request is worth a graph at all (what `mode: 'auto'`
// asks before a run), `agent.planGraph` lays a request out as a graph, `agent.proposeGraphEdit`
// asks the graph editor about ONE pause between waves. The same planner, editor, checks and settings as a run in
// the Orchestrator mode; nothing is applied, approved or run here - the host does that, and records
// what it did. The browser sibling has the same calls and names.
import type { IConversationTurn, IUsage } from './types.ts'
import type { AgentEvent } from './types.ts'
import type { IAgentInternalContext } from './internal.ts'
import { accumulateUsage, normalizeUsage } from './utils.ts'
import { createGraphPlan, createGraphReviser, orchestratorResources } from './orchestrator.ts'
import {
  graphToPipeline,
  nodeToolNames,
  type GraphEditTrigger,
  type IGraphPlan,
  type IOrchestratorResources,
  type IResolvedOrchestrator,
} from './orchestrator-shared.ts'
import type {
  PipelineDefinition,
  PipelineRevision,
  PipelineRevisionView,
} from './pipeline-engine.ts'
import { narrowSubagentTools } from './subagent-dynamic-shared.ts'
import { isReadOnlyTool } from './approval.ts'
import { FIND_TOOLS_TOOL } from './tool-search.ts'
import { SPAWN_SUBAGENT_TOOL } from './subagent-dynamic-shared.ts'
import { FORGET_SKILL_TOOL, SAVE_SKILL_TOOL } from './learning.ts'
import type { IOrchestratorSnapshot } from './types.ts'
import { modeOfTriage, triageMode, type ITriage } from './triage.ts'

export interface IChooseModeOptions {
  input: string
  // Without it, config.memory's session (`sessionId`, else config.sessionId) is read.
  history?: IConversationTurn[]
  sessionId?: string
  signal?: AbortSignal
}

export interface IModeChoice {
  // 'orchestrator': lay the request out as a graph (`planGraph`); 'plan': run it in the plan mode.
  mode: 'plan' | 'orchestrator'
  // false: the triage found ONE piece of work (`mode: 'auto'` then runs one direct step, no
  // planner) - a host may run it with `planning: false`; true otherwise.
  planning: boolean
  reason: string
  // Who decided: the decision model, the language model, or neither (it failed: 'plan').
  by: ITriage['by']
  // What the question cost: the decision model's call (`decisionCalls`) and the language model's.
  usage: IUsage
  // What a run would have emitted: the `decision` event (when the decision model was asked) and
  // `triage.decided`, in order.
  events: AgentEvent[]
}

export interface IPlanGraphOptions {
  input: string
  // Without it, config.memory's session (`sessionId`, else config.sessionId) is read.
  history?: IConversationTurn[]
  sessionId?: string
  signal?: AbortSignal
  /**
   * 'tiers': the graph may name the model tiers as workers, never a subagent tool (a host that
   * runs each node itself has no tool's `execute` to run it through). Default 'all'.
   */
  workers?: 'all' | 'tiers'
}

export type GraphPlanResult =
  | {
      kind: 'graph'
      graph: IGraphPlan
      // Every node names its tools: the ones a run would give it (`defaultTools` applied, a
      // node's MCP servers expanded), so a host builds the node from the definition alone.
      definition: PipelineDefinition
      thought: string
      usage: IUsage
    }
  | { kind: 'empty'; thought: string; usage: IUsage }
  | { kind: 'fallback'; reason: string; issues?: string[]; usage: IUsage }

export interface IProposeGraphEditOptions {
  /** The person's request the graph serves. */
  request: string
  /** The graph as it stands, and its version (1 = the planner's). */
  graph: IGraphPlan
  version: number
  /** Edits applied in this run so far (`orchestrator.maxEdits` counts them). */
  edits: number
  /** The engine's view at the pause (its `revise` hook's argument). */
  view: PipelineRevisionView
  /** What the person said since the last pause. */
  messages?: string[]
  /** Visits that read untrusted input (`web_fetch`, `web_search`, a remote worker) since the last edit. */
  untrusted?: string[]
  signal?: AbortSignal
  workers?: 'all' | 'tiers'
}

export type GraphEditProposal =
  // Nothing to do: no trigger, no edits left, the editor said keep, or it failed.
  | { decision: 'keep'; usage: IUsage; events: AgentEvent[] }
  // The edit broke a rule: the editor is told the issues next time (pass them back as `refused`).
  | { decision: 'refused'; issues: string[]; usage: IUsage; events: AgentEvent[] }
  | {
      decision: 'finish'
      reason: string
      trigger: GraphEditTrigger
      revision: PipelineRevision
      usage: IUsage
      events: AgentEvent[]
    }
  | {
      decision: 'edit'
      version: number
      graph: IGraphPlan
      definition: PipelineDefinition
      revision: PipelineRevision
      reason: string
      trigger: GraphEditTrigger
      diff: string[]
      // Why it needs a person's yes: what it widens, and whether it follows untrusted input.
      // Empty and false: a narrowing edit, applied without a question.
      widens: string[]
      tainted: boolean
      usage: IUsage
      events: AgentEvent[]
    }

const forHost = (
  resources: IOrchestratorResources,
  workers: 'all' | 'tiers' | undefined,
): IOrchestratorResources =>
  workers === 'tiers'
    ? { ...resources, workers: resources.workers.filter((w) => w.kind === 'tier') }
    : resources

/**
 * The definition a host runs: each node's `tools` are exactly the ones a run in this process
 * would give it - `nodeToolNames` (named tools, its MCP servers' tools), else the settings'
 * `defaultTools` over this agent's tools - and `mcpServers` is folded into them. A node that would
 * get none says so (`tools: []`).
 */
export const portableDefinition = (
  ctx: IAgentInternalContext,
  definition: PipelineDefinition,
  resources: IOrchestratorResources,
  settings: IResolvedOrchestrator,
): PipelineDefinition => ({
  ...definition,
  nodes: definition.nodes.map((node) => {
    const { mcpServers: _servers, ...rest } = node
    void _servers
    const tools = narrowSubagentTools(
      Object.entries(ctx.tools).map(([name, t]) => ({ name, readOnly: isReadOnlyTool(t) })),
      nodeToolNames(node, resources),
      {
        defaultTools: settings.defaultTools,
        implicit: [SPAWN_SUBAGENT_TOOL, FIND_TOOLS_TOOL, ...Object.keys(ctx.builtinTools ?? {})],
        withheld: [SAVE_SKILL_TOOL, FORGET_SKILL_TOOL],
      },
    )
    return { ...rest, tools }
  }),
})

// A context whose events are collected (and whose usage is counted) instead of emitted.
const collecting = (
  ctx: IAgentInternalContext,
): { ctx: IAgentInternalContext; usage: IUsage; events: AgentEvent[] } => {
  const usage = normalizeUsage(undefined)
  const events: AgentEvent[] = []
  return {
    usage,
    events,
    ctx: {
      ...ctx,
      emit: (event: AgentEvent) => {
        if (event.type === 'usage') {
          accumulateUsage(usage, event.usage)
          ctx.onUsage?.(event.usage)
        } else if (event.type === 'log') {
          ctx.emit(event)
        } else {
          events.push(event)
        }
      },
    },
  }
}

// `mode: 'auto'`'s question, for a host: the same function a run asks (triage.ts `triageMode`) -
// the decision model first, the language model when it is not accepted, the plan mode when
// everything fails. Only a stop (`signal`) throws.
export const chooseMode = async (
  ctx: IAgentInternalContext,
  options: IChooseModeOptions,
): Promise<IModeChoice> => {
  const c = collecting(ctx)
  options.signal?.throwIfAborted()
  const decided = await triageMode(options.input, options.history, c.ctx, options.signal)
  // A stop during the question: what it cost is counted, the answer is not given.
  options.signal?.throwIfAborted()
  c.ctx.emit({ type: 'triage.decided', ...decided })
  return {
    mode: modeOfTriage(decided),
    planning: decided.planning,
    reason: decided.reason,
    by: decided.by,
    usage: c.usage,
    events: c.events,
  }
}

export const planGraph = async (
  ctx: IAgentInternalContext,
  settings: IResolvedOrchestrator,
  options: IPlanGraphOptions,
): Promise<GraphPlanResult> => {
  const c = collecting(ctx)
  const resources = forHost(orchestratorResources(ctx), options.workers)
  const out = await createGraphPlan(
    options.input,
    options.history,
    c.ctx,
    settings,
    options.signal,
    resources,
  )
  if (out.kind === 'empty') return { kind: 'empty', thought: out.thought, usage: c.usage }
  if (out.kind === 'fallback') {
    return {
      kind: 'fallback',
      reason: out.reason,
      ...(out.issues ? { issues: out.issues } : {}),
      usage: c.usage,
    }
  }
  return {
    kind: 'graph',
    graph: out.graph,
    definition: portableDefinition(ctx, out.definition, resources, settings),
    thought: out.graph.thought,
    usage: c.usage,
  }
}

export const proposeGraphEdit = async (
  ctx: IAgentInternalContext,
  settings: IResolvedOrchestrator,
  options: IProposeGraphEditOptions,
): Promise<GraphEditProposal> => {
  const c = collecting(ctx)
  const resources = forHost(orchestratorResources(ctx), options.workers)
  // Whether the edit needed a person: the reviser asks the gate; here the gate only records it.
  let gated = false
  const asking: IAgentInternalContext = {
    ...c.ctx,
    approval: {
      ...(ctx.approval as NonNullable<IAgentInternalContext['approval']>),
      gate: async () => {
        gated = true
        return {}
      },
    },
  }
  const definition = graphToPipeline(options.graph, settings) as PipelineDefinition
  const snapshot: IOrchestratorSnapshot = {
    graph: options.graph,
    definition,
    visits: [],
    // Only their count and the last version number are read: the edits left, the next version.
    versions: Array.from({ length: Math.max(0, options.edits) }, (_, i) => ({
      version: options.version - Math.max(0, options.edits) + 1 + i,
      graph: options.graph,
      ops: [],
      reason: '',
      atWave: -1,
      by: 'editor' as const,
    })),
    revisions: [],
  }
  const reviser = createGraphReviser(asking, {
    snapshot,
    waitingMessages: () => (options.messages ?? []).map((text) => ({ text })),
    onDecision: async () => undefined,
    request: options.request,
    resources,
    settings,
    untrustedSince: new Set(options.untrusted ?? []),
    ...(options.signal ? { signal: options.signal } : {}),
  })
  const revision = (await reviser(options.view)) ?? undefined
  const edits = c.events.filter(
    (e): e is Extract<AgentEvent, { type: 'orchestrator.edit' }> => e.type === 'orchestrator.edit',
  )
  const edit = edits[edits.length - 1]
  if (!revision) {
    if (edit?.status === 'refused') {
      return { decision: 'refused', issues: edit.issues ?? [], usage: c.usage, events: c.events }
    }
    return { decision: 'keep', usage: c.usage, events: c.events }
  }
  const trigger = edit?.trigger ?? 'failure'
  if (revision.finish) {
    return {
      decision: 'finish',
      reason: revision.reason ?? edit?.reason ?? '',
      trigger,
      revision,
      usage: c.usage,
      events: c.events,
    }
  }
  const version = snapshot.versions?.at(-1)
  const pending = c.events.find(
    (e): e is Extract<AgentEvent, { type: 'orchestrator.edit' }> =>
      e.type === 'orchestrator.edit' && e.status === 'pending-approval',
  )
  const next = revision.definition as PipelineDefinition
  return {
    decision: 'edit',
    version: version?.version ?? options.version + 1,
    graph: version?.graph ?? options.graph,
    definition: portableDefinition(ctx, next, resources, settings),
    revision: { ...revision, definition: portableDefinition(ctx, next, resources, settings) },
    reason: edit?.reason ?? revision.reason ?? '',
    trigger,
    diff: edit?.diff ?? pending?.diff ?? [],
    widens: gated ? (pending?.widens ?? []) : [],
    tainted: gated ? pending?.tainted === true : false,
    usage: c.usage,
    events: c.events,
  }
}
