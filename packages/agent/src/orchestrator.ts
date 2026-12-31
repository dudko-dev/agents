// The Orchestrator mode (`config.mode: 'orchestrator'`, `run({ mode })`): the planner lays the work
// out as a graph of agents (`createGraphPlan`) and the pipeline ENGINE runs it
// (`runOrchestratedGraph`) - this file schedules nothing itself. The pure rules (normalize, check,
// the catalogue, the prompts) are `orchestrator-shared.ts`, the same file as the browser sibling's.
//
// A node is run like a helper of `spawn_subagent` (subagent-dynamic.ts): a nested run of the same
// loop over a context DERIVED from this run's - the same models (a tier picked by the graph's
// `worker`), the same approval controller and skills, tool OBJECTS picked from this run's by name,
// a share of what is left of its budgets. Never a new agent built from a config: a node can only
// have less. A `worker` that names a subagent the host defined (createSubagentTool, a profile of it,
// a remote one) runs the node through that tool's own call, gate included.
import { randomUUID } from 'node:crypto'
import type { ToolSet } from 'ai'
import { z } from 'zod'
import { isReadOnlyCall, isReadOnlyTool } from './approval.ts'
import { stageCallOptions, withReasoningRoom } from './call-options.ts'
import { runContext, type IRunContext } from './context.ts'
import type { QueuedMessage, RunControlPort } from './control.ts'
import {
  inheritedContext,
  type IAgentInternalContext,
  type IRunState,
  type ISpawnScope,
} from './internal.ts'
import { FORGET_SKILL_TOOL, SAVE_SKILL_TOOL } from './learning.ts'
import { resolveLimits } from './limits.ts'
import { collectMcpInstructions, renderMcpInstructions } from './mcp-shared.ts'
import {
  applyGraphEdit,
  checkOrchestratorGraph,
  clipNodeOutput,
  graphDiff,
  graphEditorSystemPrompt,
  graphEditWidens,
  graphSecretKind,
  graphToPipeline,
  judgeNodeVisit,
  lastPassRoute,
  pipelineNodeKind,
  renderGraphDiff,
  renderGraphEditPrompt,
  nodeToolNames,
  normalizeGraph,
  orchestratorSystemPrompt,
  renderGraphPlanPrompt,
  renderGraphRepairPrompt,
  renderNodeRole,
  renderOrchestratorCatalog,
  visitStepId,
  type GraphEditTrigger,
  type IGraphEdit,
  type IGraphIssue,
  type IGraphPlan,
  type IOrchestratorResources,
  type IResolvedOrchestrator,
} from './orchestrator-shared.ts'
import { pickPipelineRoute } from './pipeline.ts'
import {
  preparePipeline,
  renderPipelineNodeInput,
  runPipelineGraph,
  validatePipeline,
  type PipelineDefinition,
  type PipelineNodeOutput,
  type PipelineNodeRunner,
  type PipelineResult,
  type PipelineReviser,
} from './pipeline-engine.ts'
import { reasoningCut } from './planner.ts'
import { runAgentLoop } from './runner.ts'
import { RUN_JS_TOOL } from './sandbox-engine.ts'
import { stageModel } from './shared-limits.ts'
import { generateStructured } from './structured.ts'
import { slimEvent } from './subagent.ts'
import {
  adoptSubagentEvent,
  createSpawnGate,
  narrowSubagentTools,
  shareSubagentBudget,
  SPAWN_SUBAGENT_TOOL,
  type ISpawnReservation,
} from './subagent-dynamic-shared.ts'
import { FIND_TOOLS_TOOL } from './tool-search.ts'
import type {
  AgentEvent,
  EventHandler,
  IAgentConfig,
  IConversationTurn,
  IGraphVisitRecord,
  IOrchestratorSnapshot,
  IStepResult,
  IUsage,
  ModelTier,
} from './types.ts'
import {
  addUsage,
  emptyUsage,
  errorMessage,
  normalizeUsage,
  usageOfError,
  withRetry,
  withTimeout,
} from './utils.ts'

// NOTE: no .max() on any array - Anthropic's native structured output rejects `maxItems`. The
// caps are in the prompt and enforced by normalizeGraph.
export const GraphNodeSchema = z.object({
  id: z.string().min(1).describe('Short slug, e.g. "research"'),
  role: z.string().min(1).describe('One line: what this node is'),
  instructions: z.string().min(1).describe('What it must do and hand on'),
  worker: z.string().optional().describe('One of WORKERS; leave it out for the default'),
  tools: z.array(z.string()).optional().describe('Names from TOOLS'),
  mcpServers: z.array(z.string()).optional().describe('Names from MCP SERVERS'),
  skills: z.array(z.string()).optional().describe('Names from SKILLS'),
  routes: z
    .array(z.object({ label: z.string().min(1), description: z.string().optional() }))
    .optional()
    .describe('The routes it picks one of after it answers'),
  join: z.enum(['all', 'any']).optional(),
  kind: z.enum(['agent', 'review', 'human']).optional(),
})

export const GraphEdgeSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  when: z.enum(['always', 'route', 'otherwise', 'contains']).optional(),
  label: z.string().optional().describe('The route label, for when = "route"'),
  text: z.string().optional().describe('The text, for when = "contains"'),
})

export const GraphPlanSchema = z.object({
  thought: z.string().min(1).describe('One paragraph: how the work is laid out'),
  nodes: z.array(GraphNodeSchema).describe('Empty for a greeting or small talk'),
  entry: z.string().describe('The id of the node that receives the request'),
  edges: z.array(GraphEdgeSchema),
  maxNodeVisits: z.number().int().optional(),
})

// The graph editor's answer: flat operations (no union, no maxItems).
export const GraphEditSchema = z.object({
  mode: z.enum(['keep', 'edit', 'finish']).describe('keep = go on as it is; edit = apply ops'),
  reason: z.string().min(1).describe('One sentence'),
  ops: z
    .array(
      z.object({
        op: z.enum([
          'add_node',
          'update_node',
          'remove_node',
          'add_edge',
          'remove_edge',
          'add_review',
          'enqueue',
          'set_visits',
        ]),
        node: GraphNodeSchema.partial().optional(),
        id: z.string().optional(),
        from: z
          .array(z.string())
          .optional()
          .describe('add_edge / remove_edge: one id; enqueue: ids'),
        to: z.string().optional(),
        when: z.enum(['always', 'route', 'otherwise', 'contains']).optional(),
        label: z.string().optional(),
        text: z.string().optional(),
        visits: z.number().int().optional(),
      }),
    )
    .optional(),
})

const TIERS: readonly ModelTier[] = ['light', 'standard', 'strong']

// A subagent tool a node may run on (createSubagentTool marks its tool): its profiles' names.
interface ISubagentWorkerMark {
  profiles: Record<string, string>
  remote: boolean
}
const subagentWorkerOf = (tool: unknown): ISubagentWorkerMark | undefined => {
  const mark = (tool as { subagentWorker?: ISubagentWorkerMark } | undefined)?.subagentWorker
  return mark && typeof mark === 'object' ? mark : undefined
}

// Tools that read what the run does not control.
const UNTRUSTED_TOOLS = new Set(['web_fetch', 'web_search'])

/** What a graph of this run may name: workers, tools, MCP servers, skills. */
export const orchestratorResources = (ctx: IAgentInternalContext): IOrchestratorResources => {
  const workers: IOrchestratorResources['workers'] = []
  if (ctx.tiers) {
    for (const tier of TIERS) {
      if (tier === 'standard' || ctx.tiers.configured.has(tier)) {
        workers.push({
          name: tier,
          kind: 'tier',
          description: `the ${tier} model${ctx.tiers.ids[tier] ? ` (${ctx.tiers.ids[tier]})` : ''}: ${tier === 'light' ? 'cheap and fast, for simple work' : tier === 'strong' ? 'the strongest, for hard work' : 'the default'}`,
        })
      }
    }
  }
  const hidden = new Set<string>([
    SPAWN_SUBAGENT_TOOL,
    FIND_TOOLS_TOOL,
    SAVE_SKILL_TOOL,
    FORGET_SKILL_TOOL,
    ...Object.keys(ctx.builtinTools ?? {}),
  ])
  const tools: IOrchestratorResources['tools'] = []
  const servers = new Map<string, number>()
  for (const entry of ctx.toolCatalog) {
    const tool = ctx.tools[entry.name]
    if (!tool || hidden.has(entry.name)) continue
    const mark = subagentWorkerOf(tool)
    if (mark) {
      workers.push({
        name: entry.name,
        kind: mark.remote ? 'remote' : 'subagent',
        description: entry.description,
      })
      for (const [profile, description] of Object.entries(mark.profiles)) {
        workers.push({
          name: `${entry.name}:${profile}`,
          kind: mark.remote ? 'remote' : 'subagent',
          description,
        })
      }
      continue
    }
    const server = entry.server && entry.server !== '<native>' ? entry.server : undefined
    if (server) servers.set(server, (servers.get(server) ?? 0) + 1)
    tools.push({
      name: entry.name,
      description: entry.description,
      readOnly: isReadOnlyTool(tool),
      ...(server ? { server } : {}),
      ...(UNTRUSTED_TOOLS.has(entry.name) ? { untrusted: true } : {}),
    })
  }
  return {
    workers,
    tools,
    mcpServers: [...servers].map(([name, count]) => ({
      name,
      description: `an MCP server with ${count} tool(s)`,
    })),
    skills: (ctx.skills ?? []).map((s) => ({ name: s.name, description: s.description })),
    human: false,
  }
}

export type IGraphPlanOutcome =
  | {
      kind: 'graph'
      graph: IGraphPlan
      definition: PipelineDefinition
      resources: IOrchestratorResources
    }
  // The planner found nothing to do with tools (a greeting): answered as an empty plan is.
  | { kind: 'empty'; thought: string }
  // No graph that can run: the run goes on in the plan mode.
  | { kind: 'fallback'; reason: string; issues?: string[] }

const issuesOf = (
  graph: IGraphPlan,
  resources: IOrchestratorResources,
  settings: IResolvedOrchestrator,
): {
  issues: IGraphIssue[]
  definition: PipelineDefinition
} => {
  const definition = graphToPipeline(graph, settings) as PipelineDefinition
  const issues = checkOrchestratorGraph(graph, { human: resources.human })
  if (!issues.length) {
    for (const e of validatePipeline(definition).errors) {
      issues.push({ code: e.code, message: e.message, ...(e.nodeId ? { nodeId: e.nodeId } : {}) })
    }
  }
  return { issues, definition }
}

/**
 * The graph of a run: one structured call to the planner's model (its stage options, thinking,
 * cap, shared limits), normalized and checked; on problems ONE repair call with the graph and the
 * problems. Still invalid, or the call failed: `fallback` - the run goes on with the plan loop.
 * A stop of the run throws.
 */
export const createGraphPlan = async (
  input: string,
  history: IConversationTurn[] | undefined,
  ctx: IAgentInternalContext,
  settings: IResolvedOrchestrator,
  signal?: AbortSignal,
  // The catalogue to plan from (default: this run's - `agent.planGraph` narrows it for a host).
  catalogue?: IOrchestratorResources,
): Promise<IGraphPlanOutcome> => {
  const resources = catalogue ?? orchestratorResources(ctx)
  const system = orchestratorSystemPrompt(renderOrchestratorCatalog(resources), settings)
  const recent = (history ?? [])
    .slice(-8)
    .map((t) => {
      const text = String(t.content)
      return `${t.role}: ${text.length > 1500 ? `${text.slice(0, 1500)}…` : text}`
    })
    .join('\n')
  const base = renderGraphPlanPrompt(input, recent, [])
  const call = async (prompt: string): Promise<unknown> => {
    const once = () =>
      generateStructured({
        model: stageModel(ctx, 'planner', ctx.plannerModel),
        schema: GraphPlanSchema,
        ...stageCallOptions(ctx.config, 'planner', system),
        prompt,
        abortSignal: withTimeout(signal, ctx.config.llmTimeoutMs ?? 0),
      })
    try {
      const r = await withRetry(
        () =>
          withReasoningRoom(ctx.config, 'planner', once, (err, wasted) =>
            reasoningCut(ctx, 'plan', err, wasted),
          ),
        {
          maxRetries: ctx.config.llmMaxRetries ?? 2,
          signal,
          onRetry: (attempt, err) =>
            ctx.emit({ type: 'retry', phase: 'plan', attempt, error: (err as Error).message }),
        },
      )
      ctx.emit({ type: 'usage', phase: 'plan', usage: normalizeUsage(r.usage) })
      return r.object
    } catch (err) {
      const wasted = usageOfError(err)
      if (wasted) ctx.emit({ type: 'usage', phase: 'plan', usage: wasted })
      throw err
    }
  }
  const warn = (lines: string[]): void => {
    for (const message of lines) {
      ctx.emit({ type: 'log', level: 'warn', message: `[orchestrator] ${message}` })
    }
  }
  let raw: unknown
  try {
    raw = await call(base)
  } catch (err) {
    if (signal?.aborted) throw err
    return {
      kind: 'fallback',
      reason: `the planner could not lay out a graph: ${errorMessage(err)}`,
    }
  }
  let normalized = normalizeGraph(raw, resources, settings)
  warn(normalized.warnings)
  if (!normalized.graph.nodes.length) {
    return { kind: 'empty', thought: normalized.graph.thought }
  }
  let checked = issuesOf(normalized.graph, resources, settings)
  if (checked.issues.length) {
    warn(checked.issues.map((i) => `the graph could not run: ${i.message}`))
    try {
      raw = await call(renderGraphRepairPrompt(base, normalized.graph, checked.issues))
    } catch (err) {
      if (signal?.aborted) throw err
      return {
        kind: 'fallback',
        reason: `the graph could not run, and its repair failed: ${errorMessage(err)}`,
        issues: checked.issues.map((i) => i.message),
      }
    }
    normalized = normalizeGraph(raw, resources, settings)
    warn(normalized.warnings)
    if (!normalized.graph.nodes.length) {
      return {
        kind: 'fallback',
        reason: 'the repaired graph has no nodes',
        issues: checked.issues.map((i) => i.message),
      }
    }
    checked = issuesOf(normalized.graph, resources, settings)
    if (checked.issues.length) {
      return {
        kind: 'fallback',
        reason: 'the graph could not run, even after a repair',
        issues: checked.issues.map((i) => i.message),
      }
    }
  }
  return { kind: 'graph', graph: normalized.graph, definition: checked.definition, resources }
}

export interface IOrchestratedRun {
  result?: PipelineResult
  // The graph failed (a node threw): what failed. The visits done are in the trace all the same.
  error?: Error
}

const stepOf = (
  node: { name?: string; instructions?: string } | undefined,
  record: IGraphVisitRecord,
  toolCalls: IStepResult['toolCalls'],
  durationMs: number,
): IStepResult => {
  return {
    step: {
      id: visitStepId(record.nodeId, record.visit),
      description: node?.name ?? record.nodeId,
      expectedOutcome: node?.instructions ?? '',
    },
    summary: record.failed
      ? `[failed] ${clipNodeOutput(record.failed)}`
      : clipNodeOutput(record.text),
    toolCalls,
    durationMs,
    blocked: record.failed !== undefined,
  }
}

export interface IOrchestratedOptions {
  input: string
  definition: PipelineDefinition
  resources: IOrchestratorResources
  settings: IResolvedOrchestrator
  // `orchestrator.steerNodes`: the person's messages reach the nodes at work.
  steerNodes?: boolean
  state: IRunState
  // The visits a resumed run already has: answered from here, in order, not run again.
  done: IGraphVisitRecord[]
  // A visit finished (live): it goes into the run's trace and snapshot.
  onVisit: (record: IGraphVisitRecord, step: IStepResult) => Promise<void>
  signal?: AbortSignal
  // The edits while the graph runs (`orchestrator.reviseOn`): the run's graph state (versions and
  // revisions are added to it), the person's messages the editor weighs at a boundary, and what
  // puts its decision on record. Without it the graph is static and a failed visit fails it.
  edits?: Pick<IGraphReviserOptions, 'snapshot' | 'waitingMessages' | 'takeMessages' | 'onDecision'>
}

/** A message of the person as the graph editor reads it: who read it already, and what they did. */
type GraphMessage = Pick<QueuedMessage, 'text' | 'told' | 'acted'>

/**
 * What the person has sent and this node was not told yet, each message once; and a note on the
 * messages it read of each tool it then called that changed something, for the graph editor.
 */
const steerOf = (
  control: RunControlPort,
  nodeId: string,
): { take: () => QueuedMessage[]; acted: (tool: string) => void } => {
  const told = new Map<string, QueuedMessage>()
  return {
    take: () => {
      const fresh = control.peek().filter((m) => !told.has(m.id))
      for (const m of fresh) {
        told.set(m.id, m)
        if (!m.told?.includes(nodeId)) m.told = [...(m.told ?? []), nodeId]
      }
      return fresh
    },
    acted: (tool) => {
      for (const m of told.values()) {
        const by = ((m.acted ??= {})[nodeId] ??= [])
        if (!by.includes(tool)) by.push(tool)
      }
    },
  }
}

// The editor must know who read it already: the nodes were told to leave new work to it.
// The names of the tools they called since, never the arguments: a node may have done the work anyway.
const personWrote = (m: GraphMessage): string => {
  if (!m.told?.length) return `the person wrote: ${m.text}`
  const acted = Object.entries(m.acted ?? {}).map(([node, tools]) => `${node}: ${tools.join(', ')}`)
  const since = acted.length
    ? `. After reading it they called tools that change something - ${acted.join('; ')} - so look at what they did first: work of this message that is done already is not added again`
    : ''
  return `the person wrote: ${m.text}\n  (the nodes at work read this message already: ${m.told.join(', ')} - each was told to change only its own task and to start no new work. New work it asks for is yours to add, once${since})`
}

/** Run the graph on the pipeline engine. A stop of the run throws; a node that fails does not. */
export const runOrchestratedGraph = async (
  ctx: IAgentInternalContext,
  options: IOrchestratedOptions,
): Promise<IOrchestratedRun> => {
  const { definition, resources, settings, state } = options
  const plan = preparePipeline(definition)
  const done = new Map(options.done.map((v) => [visitStepId(v.nodeId, v.visit), v]))
  const store = runContext.getStore()
  const scope: ISpawnScope = (state.spawn ??= {
    depth: 0,
    root: state,
    running: [],
    acquire: createSpawnGate(settings.maxConcurrent),
  })
  const running: ISpawnReservation[] = []
  const gate = createSpawnGate(settings.maxConcurrent)

  const runAgentNode = async (
    node: PipelineDefinition['nodes'][number],
    request: string,
    emit: EventHandler,
    signal: AbortSignal,
  ): Promise<{ text: string; toolCalls: IStepResult['toolCalls'] }> => {
    // ── its tools: a subset of what this run has ───────────────────────
    const names = narrowSubagentTools(
      Object.entries(ctx.tools).map(([name, t]) => ({ name, readOnly: isReadOnlyTool(t) })),
      nodeToolNames(node, resources),
      {
        defaultTools: settings.defaultTools,
        implicit: [SPAWN_SUBAGENT_TOOL, FIND_TOOLS_TOOL, ...Object.keys(ctx.builtinTools ?? {})],
        withheld: [SAVE_SKILL_TOOL, FORGET_SKILL_TOOL],
      },
    )
    const tools: ToolSet = {}
    for (const name of names) tools[name] = ctx.tools[name]
    const catalog = ctx.toolCatalog.filter((c) => Object.hasOwn(tools, c.name))
    // ── its budgets: a share of what is left of this run's ─────────────
    const budget = shareSubagentBudget(
      {
        limits: resolveLimits(ctx.config),
        usage: state.usage,
        maxToolCalls: ctx.config.maxToolCalls,
        toolCalls: state.toolCalls,
        maxIterations: ctx.config.maxIterations,
      },
      running,
      { budgetShare: settings.nodeBudgetShare, minTokens: 1 },
    )
    const {
      maxTotalTokens: _legacy,
      persistence: _none,
      runLease: _noLease,
      memory: _memory,
      sessionId: _session,
      mode: _mode,
      ...inherited
    } = ctx.config
    void [_legacy, _none, _noLease, _memory, _session, _mode]
    const config: IAgentConfig = {
      ...inherited,
      maxIterations: budget.maxIterations,
      limits: { ...resolveLimits(ctx.config), ...budget.limits },
      ...(budget.maxToolCalls !== undefined ? { maxToolCalls: budget.maxToolCalls } : {}),
      planning: settings.nodePlanning,
      synthesize: 'auto',
    }
    const id = randomUUID()
    const steer = store?.control && options.steerNodes ? steerOf(store.control, node.id) : undefined
    const childScope: ISpawnScope = {
      id,
      depth: 1,
      root: scope.root,
      running: [],
      acquire: createSpawnGate(1),
      tools,
      catalog,
      config,
      parent: state,
      ...(store?.control ? { control: store.control } : {}),
      ...(steer ? { steer: steer.take } : {}),
    }
    const tier =
      node.model && (TIERS as readonly string[]).includes(node.model)
        ? (node.model as ModelTier)
        : undefined
    const { tiers: _tiers, ...shared } = inheritedContext(ctx)
    void _tiers
    const mcpInstructions =
      ctx.config.mcpInstructions === false
        ? ''
        : renderMcpInstructions(collectMcpInstructions(tools))
    const childCtx: IAgentInternalContext = {
      ...shared,
      config,
      // A tier the graph named, else the run's own models (its tiers included).
      ...(tier
        ? { executorModel: ctx.tiers?.models[tier] ?? ctx.executorModel }
        : ctx.tiers
          ? { tiers: ctx.tiers }
          : {}),
      emit: () => {},
      tools,
      toolCatalog: catalog,
      ...(ctx.sandbox && tools[RUN_JS_TOOL] ? { sandbox: ctx.sandbox } : {}),
      ...(mcpInstructions ? { mcpInstructions } : {}),
      spawn: childScope,
    }
    let spent: IUsage = emptyUsage()
    const reservation: ISpawnReservation = {
      limits: budget.limits,
      ...(budget.maxToolCalls !== undefined ? { maxToolCalls: budget.maxToolCalls } : {}),
      usage: () => spent,
      toolCalls: () => childScope.toolCalls ?? 0,
    }
    running.push(reservation)
    const ac = new AbortController()
    const onAbort = (): void => ac.abort(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
    if (signal.aborted) onAbort()
    let stoppedByUser = false
    const unregister = store?.control?.registerSubagent(
      {
        id,
        name: node.id,
        task: node.name ?? node.id,
        startedAt: Date.now(),
        depth: 1,
        dynamic: true,
        role: node.name ?? node.id,
      },
      () => {
        stoppedByUser = true
        ac.abort(new DOMException('Aborted', 'AbortError'))
      },
    )
    emit({
      type: 'subagent.start',
      id,
      name: node.id,
      task: request.length > 2000 ? `${request.slice(0, 2000)}…` : request,
      ...(store?.runId ? { parentId: store.runId } : {}),
      depth: 1,
      dynamic: true,
      role: node.name ?? node.id,
      tools: names,
    })
    const toolCalls: IStepResult['toolCalls'] = []
    // The inputs of the calls in flight: whether one only reads may depend on them.
    const inputs = new Map<string, unknown>()
    try {
      // The node's run is not journaled: a resume replays the graph by its visits.
      const result = await runContext.run({ ...(store as IRunContext), journal: undefined }, () =>
        runAgentLoop(childCtx, {
          input: `${renderNodeRole(node)}\n\n---\n\n${request}`,
          signal: ac.signal,
          onEvent: (event: AgentEvent) => {
            if (event.type === 'usage') {
              const usage = normalizeUsage(event.usage)
              spent = addUsage(spent, usage)
              emit({ type: 'usage', phase: 'subagent', usage })
            }
            if (event.type === 'step.complete') {
              for (const call of event.result.toolCalls) toolCalls.push(call)
            }
            if (steer) {
              // Its own call, or one of a helper it started.
              let e = event
              while (e.type === 'subagent.event') e = e.event
              if (e.type === 'step.tool-call') inputs.set(e.callId ?? e.name, e.input)
              if (e.type === 'step.tool-result' && e.ok) {
                const tool = ctx.tools[e.name]
                const reads = tool && isReadOnlyCall(tool, inputs.get(e.callId ?? e.name))
                if (tool && e.name !== SPAWN_SUBAGENT_TOOL && !reads) {
                  steer.acted(e.name)
                }
              }
            }
            emit({
              type: 'subagent.event',
              id,
              name: node.id,
              event: slimEvent(adoptSubagentEvent(event, id)),
            })
          },
        }),
      )
      // A node whose last step said it could not be done - and wrote nothing of substance -
      // failed (the editor is asked); one the output cap cut off, or that said so after an answer
      // of substance, hands its answer on with a note (`judgeNodeVisit`).
      const judged = judgeNodeVisit(result.trace.at(-1), result.text)
      if ('error' in judged) throw new Error(judged.error)
      emit({ type: 'subagent.complete', id, name: node.id, text: judged.text, usage: { ...spent } })
      return { text: judged.text, toolCalls }
    } catch (err) {
      const message = stoppedByUser ? 'stopped by the user' : errorMessage(err)
      emit({
        type: 'subagent.error',
        id,
        name: node.id,
        error: message,
        ...(stoppedByUser ? { stopped: true } : {}),
        usage: { ...spent },
      })
      if (stoppedByUser && !signal.aborted) {
        return { text: `[the node was stopped by the user before it finished]`, toolCalls }
      }
      throw err
    } finally {
      unregister?.()
      signal.removeEventListener('abort', onAbort)
      const i = running.indexOf(reservation)
      if (i >= 0) running.splice(i, 1)
    }
  }

  const runSubagentNode = async (
    node: PipelineDefinition['nodes'][number],
    request: string,
    signal: AbortSignal,
  ): Promise<string> => {
    const [toolName, profile] = (node.model as string).split(':')
    const tool = ctx.tools[toolName]
    if (!tool?.execute) throw new Error(`node "${node.id}": no worker "${node.model}"`)
    const execute = tool.execute as (input: unknown, options: unknown) => unknown
    const out = await execute(
      { task: `${renderNodeRole(node)}\n\n---\n\n${request}`, ...(profile ? { profile } : {}) },
      {
        toolCallId: `orchestrator-${node.id}-${randomUUID()}`,
        messages: [],
        abortSignal: signal,
        context: {},
      },
    )
    return typeof out === 'string' ? out : JSON.stringify(out)
  }

  const untrustedTools = new Set(resources.tools.filter((t) => t.untrusted).map((t) => t.name))
  const remoteWorkers = new Set(
    resources.workers.filter((w) => w.kind === 'remote').map((w) => w.name),
  )
  // Untrusted tools the visits used since the last applied edit: an edit after them is tainted.
  const untrustedSince = new Set<string>()
  const reviser: PipelineReviser | undefined = options.edits
    ? createGraphReviser(ctx, {
        ...options.edits,
        request: options.input,
        resources,
        settings,
        untrustedSince,
        ...(options.signal ? { signal: options.signal } : {}),
      })
    : undefined

  const runNode: PipelineNodeRunner<AgentEvent> = async (node, nodeInput, nctx) => {
    const key = visitStepId(node.id, nodeInput.visit)
    const recorded = done.get(key)
    if (recorded) {
      done.delete(key)
      for (const name of recorded.untrusted ?? []) untrustedSince.add(name)
      return {
        text: recorded.text,
        ...(recorded.route ? { route: recorded.route } : {}),
        ...(recorded.reason ? { reason: recorded.reason } : {}),
        ...(recorded.failed ? { failed: recorded.failed } : {}),
      }
    }
    const release = await gate(nctx.signal)
    const started = Date.now()
    try {
      const request = renderPipelineNodeInput(nodeInput)
      const subagent = node.model && !(TIERS as readonly string[]).includes(node.model)
      let text: string
      let toolCalls: IStepResult['toolCalls'] = []
      if (subagent) {
        text = await runSubagentNode(node, request, nctx.signal)
      } else {
        const out = await runAgentNode(node, request, nctx.emit, nctx.signal)
        text = out.text
        toolCalls = out.toolCalls
      }
      const output: PipelineNodeOutput = { text }
      if (node.routes?.length) {
        const picked = await pickPipelineRoute(node, text, {
          config: ctx.config,
          signal: nctx.signal,
          onEvent: nctx.emit,
          input: nodeInput,
        })
        nctx.emit({ type: 'usage', phase: 'replan', usage: picked.usage })
        if (picked.route) output.route = picked.route
        if (picked.route && picked.reason) output.reason = picked.reason
        // A reviewer's last pass takes its way on: a review loop ends in the work it guards.
        const held = lastPassRoute(node, output.route, nodeInput, nctx.pipeline.edges)
        if (held) {
          output.route = held.route
          output.reason = held.reason
        }
      }
      const untrusted = [
        ...new Set(toolCalls.map((c) => c.name).filter((name) => untrustedTools.has(name))),
        ...(subagent && remoteWorkers.has(node.model as string) ? [node.model as string] : []),
      ]
      const record: IGraphVisitRecord = {
        nodeId: node.id,
        visit: nodeInput.visit,
        text,
        ...(output.route ? { route: output.route } : {}),
        ...(output.reason ? { reason: output.reason } : {}),
        ...(untrusted.length ? { untrusted } : {}),
      }
      for (const name of untrusted) untrustedSince.add(name)
      await options.onVisit(record, stepOf(node, record, toolCalls, Date.now() - started))
      return output
    } catch (err) {
      // With the editor, a visit that fails says so: the boundary asks the editor what now.
      if (!reviser || nctx.signal.aborted || options.signal?.aborted) throw err
      const record: IGraphVisitRecord = {
        nodeId: node.id,
        visit: nodeInput.visit,
        text: '',
        failed: errorMessage(err),
      }
      await options.onVisit(record, stepOf(node, record, [], Date.now() - started))
      return { text: '', failed: record.failed }
    } finally {
      release()
    }
  }

  try {
    const result = await runPipelineGraph<AgentEvent>(plan, runNode, {
      input: options.input,
      ...(options.signal ? { signal: options.signal } : {}),
      onEvent: ctx.emit as never,
      onAbort: 'reject',
      ...(reviser ? { revise: reviser } : {}),
    })
    return { result }
  } catch (err) {
    if (options.signal?.aborted) throw err
    return { error: err instanceof Error ? err : new Error(String(err)) }
  }
}

/** The answer of a graph without a synthesizer: what its last node(s) said. */
export const graphOwnWords = (run: IOrchestratedRun): string => run.result?.text ?? ''

/** Whether the graph ended on exactly one terminal visit (`synthesize: 'auto'` skips the call). */
export const singleTerminal = (run: IOrchestratedRun, definition: PipelineDefinition): boolean => {
  const result = run.result
  if (!result || result.stoppedBy || !result.text) return false
  const terminals = new Set(
    definition.nodes.map((n) => n.id).filter((id) => !definition.edges.some((e) => e.from === id)),
  )
  const ran = result.trace.filter((t) => t.type === 'node' && terminals.has(t.nodeId))
  return ran.length === 1
}

// After this many failed calls of the editor in a row a message alone does not ask it any more.
const MAX_EDITOR_FAILURES = 2

export interface IGraphReviserOptions {
  snapshot: IOrchestratorSnapshot
  /** The person's messages still queued, left in the queue: the editor is asked about them first. */
  waitingMessages: () => readonly GraphMessage[]
  /**
   * `steerNodes`: the nodes at work read the messages already, so they are taken (delivered,
   * recorded) as the boundary comes, before the editor is asked - in place of `waitingMessages`.
   */
  takeMessages?: () => GraphMessage[]
  /**
   * The editor's decision is in the snapshot's state: `weighed` (what it was asked about) leaves the
   * queue, the snapshot is written, then the messages are said to be delivered.
   */
  onDecision: (weighed: readonly GraphMessage[]) => Promise<void>
  request: string
  resources: IOrchestratorResources
  settings: IResolvedOrchestrator
  untrustedSince: Set<string>
  signal?: AbortSignal
}

/**
 * The reviser the engine asks at every wave's boundary. Up to the boundary a resumed run had
 * passed it REPLAYS: the recorded revision of that wave, or nothing - the editor is never asked
 * again. Live, it asks the graph editor ("You are the Graph Editor") only on a trigger of
 * `reviseOn` and while edits are left; an edit is applied only if `applyGraphEdit` finds no issue,
 * and one that widens what the run does or follows untrusted input passes the run's approval gate
 * first (`orchestrator.edit`: 'autopilot' never asks, 'read-only' refuses, the others ask).
 *
 * Decide, then deliver: a message stays queued, and the boundary not passed, until the editor's
 * decision (keep, edit, finish, a refused edit) is on record. Stopped before that, the message is
 * `undelivered` and a resume asks the editor at this boundary; an editor that fails decided
 * nothing about the message, so the next boundary asks again - until it failed twice in a row:
 * from then on a message alone does not ask it (it goes with a call made for another reason, which
 * may succeed and start the count again).
 */
export const createGraphReviser = (
  ctx: IAgentInternalContext,
  o: IGraphReviserOptions,
): PipelineReviser => {
  const snap = o.snapshot
  snap.versions ??= []
  snap.revisions ??= []
  const replayUntil = snap.wave ?? -1
  const recorded = new Map(snap.revisions.map((r) => [r.atWave, r]))
  let current: IGraphPlan = snap.graph
  let refused: string[] | undefined
  // The editor's failures in a row, and whether the run said that no edits are left.
  let failures = 0
  let toldNoEdits = false
  const system = graphEditorSystemPrompt(renderOrchestratorCatalog(o.resources), o.settings)
  const versionNow = (): number => snap.versions?.at(-1)?.version ?? 1
  const announce = (
    edit: IGraphEdit,
    trigger: GraphEditTrigger,
    status: 'applied' | 'refused' | 'pending-approval',
    extra: Partial<Extract<AgentEvent, { type: 'orchestrator.edit' }>> = {},
  ): void => {
    ctx.emit({
      type: 'orchestrator.edit',
      version: versionNow(),
      mode: edit.mode === 'finish' ? 'finish' : 'edit',
      ops: edit.ops ?? [],
      reason: edit.reason,
      trigger,
      status,
      ...extra,
    })
  }
  return async (view) => {
    if (view.wave <= replayUntil) {
      const rec = recorded.get(view.wave)
      if (!rec) return undefined
      const version = snap.versions?.find((v) => v.version === rec.version)
      if (version) {
        current = version.graph
        o.untrustedSince.clear()
        announce(
          { mode: rec.finish ? 'finish' : 'edit', reason: version.reason, ops: version.ops },
          version.trigger ?? 'failure',
          'applied',
          {
            graph: version.graph,
            ...(rec.definition ? { definition: rec.definition } : {}),
          },
        )
      }
      return {
        ...(rec.definition ? { definition: rec.definition } : {}),
        ...(rec.enqueue ? { enqueue: rec.enqueue } : {}),
        ...(rec.finish ? { finish: true } : {}),
        ...(rec.reason ? { reason: rec.reason } : {}),
      }
    }
    const passed = (): void => {
      snap.wave = view.wave
    }
    if (o.takeMessages) passed()
    const on = new Set(o.settings.reviseOn)
    const events: string[] = []
    let trigger: GraphEditTrigger | undefined
    // Nobody to ask about them (`message` not in `reviseOn`, no edits left): they stay queued, for
    // the answer.
    const messages = o.takeMessages?.() ?? o.waitingMessages()
    // The ones that leave the queue with the editor's decision; one sent while it thinks does not.
    let weighed: GraphMessage[] = []
    const decided = async (revision: boolean): Promise<void> => {
      passed()
      if (revision || weighed.length) await o.onDecision(weighed)
    }
    if (on.has('failure') && view.failed.length) {
      trigger = 'failure'
      for (const f of view.failed)
        events.push(`node "${f.nodeId}" (visit ${f.visit}) failed: ${f.error}`)
    }
    const reviewed = view.trace.filter(
      (t): t is Extract<typeof t, { type: 'node' }> =>
        t.type === 'node' &&
        t.wave === view.wave - 1 &&
        t.route === 'revise' &&
        pipelineNodeKind(view.definition.nodes.find((n) => n.id === t.nodeId) ?? {}) === 'review',
    )
    if (on.has('review') && reviewed.length) {
      trigger ??= 'review'
      for (const t of reviewed) {
        events.push(
          `review node "${t.nodeId}" sent the work back${t.reason ? `: ${t.reason}` : ''}`,
        )
      }
    }
    const said = on.has('message') && messages.length > 0
    if (said && (o.takeMessages || failures < MAX_EDITOR_FAILURES)) trigger ??= 'message'
    if (!trigger && on.has('wave')) {
      trigger = 'wave'
      events.push(`wave ${view.wave - 1} finished`)
    }
    if (said && trigger) {
      for (const m of messages) events.push(personWrote(m))
      if (!o.takeMessages) weighed = [...messages]
    }
    if (!trigger) {
      passed()
      return undefined
    }
    if ((snap.versions?.length ?? 0) >= o.settings.maxEdits) {
      if (!toldNoEdits) {
        toldNoEdits = true
        ctx.emit({
          type: 'log',
          level: 'warn',
          message: `[orchestrator] no edits left (orchestrator.maxEdits = ${o.settings.maxEdits}): the graph goes on as it is`,
        })
      }
      passed()
      return undefined
    }
    const answers = Object.entries(
      Object.fromEntries(
        view.trace
          .filter((t): t is Extract<typeof t, { type: 'node' }> => t.type === 'node')
          .map((t) => [t.nodeId, t.failed ? `[failed] ${t.failed}` : t.text]),
      ),
    ).map(([nodeId, text]) => ({ nodeId, text }))
    let edit: IGraphEdit
    try {
      const once = () =>
        generateStructured({
          model: stageModel(ctx, 'replanner', ctx.plannerModel),
          schema: GraphEditSchema,
          ...stageCallOptions(ctx.config, 'replanner', system),
          prompt: renderGraphEditPrompt({
            request: o.request,
            graph: current,
            visited: view.visits,
            trigger,
            events,
            answers,
            ...(refused ? { refused } : {}),
          }),
          abortSignal: withTimeout(o.signal, ctx.config.llmTimeoutMs ?? 0),
        })
      const r = await withRetry(
        () =>
          withReasoningRoom(ctx.config, 'replanner', once, (err, wasted) =>
            reasoningCut(ctx, 'replan', err, wasted),
          ),
        { maxRetries: ctx.config.llmMaxRetries ?? 2, ...(o.signal ? { signal: o.signal } : {}) },
      )
      ctx.emit({ type: 'usage', phase: 'replan', usage: normalizeUsage(r.usage) })
      edit = r.object as IGraphEdit
    } catch (err) {
      if (o.signal?.aborted) throw err
      const wasted = usageOfError(err)
      if (wasted) ctx.emit({ type: 'usage', phase: 'replan', usage: wasted })
      // An editor that fails is "keep": the run goes on, and says so. It weighed no message: they
      // stay queued for the next boundary, or for the answer.
      passed()
      failures += 1
      ctx.emit({
        type: 'error',
        error: err instanceof Error ? err : new Error(String(err)),
        phase: 'replan',
      })
      return undefined
    }
    // The run ended while a model that does not hear the signal went on: nothing is decided.
    o.signal?.throwIfAborted()
    failures = 0
    if (edit.mode === 'keep') {
      await decided(false)
      return undefined
    }
    if (edit.mode === 'finish') {
      snap.revisions?.push({
        atWave: view.wave,
        version: versionNow(),
        finish: true,
        reason: edit.reason,
      })
      announce({ ...edit, ops: [] }, trigger, 'applied')
      await decided(true)
      return { finish: true, reason: edit.reason }
    }
    const applied = applyGraphEdit(current, edit.ops ?? [], {
      visited: view.visits,
      resources: o.resources,
      settings: o.settings,
    })
    for (const message of applied.warnings) {
      ctx.emit({ type: 'log', level: 'warn', message: `[orchestrator] ${message}` })
    }
    const issues = applied.issues.map((i) => i.message)
    if (graphSecretKind(edit.reason))
      issues.push('the reason of the edit looks like it holds a secret')
    if (!(edit.ops ?? []).length) issues.push('an edit with no operations')
    if (issues.length) {
      refused = issues
      announce(edit, trigger, 'refused', { issues })
      await decided(false)
      return undefined
    }
    const widens = graphEditWidens(current, applied.graph, applied.enqueue, o.resources, o.settings)
    const tainted = o.untrustedSince.size > 0
    const diff = renderGraphDiff(graphDiff(current, applied.graph))
    if (widens.length || tainted) {
      announce(edit, trigger, 'pending-approval', {
        diff,
        ...(widens.length ? { widens } : {}),
        ...(tainted ? { tainted } : {}),
      })
      try {
        await ctx.approval?.gate(
          'orchestrator.edit',
          {
            reason: edit.reason,
            diff,
            ...(widens.length ? { widens } : {}),
            ...(tainted ? { tainted, after: [...o.untrustedSince] } : {}),
          },
          { readOnly: false, ...(o.signal ? { signal: o.signal } : {}) },
        )
      } catch (err) {
        if (o.signal?.aborted) throw err
        refused = [`the edit was not allowed: ${errorMessage(err)}`]
        announce(edit, trigger, 'refused', { issues: refused, diff })
        await decided(false)
        return undefined
      }
      o.signal?.throwIfAborted()
    }
    const definition = graphToPipeline(applied.graph, o.settings) as PipelineDefinition
    const version = versionNow() + 1
    snap.versions?.push({
      version,
      graph: applied.graph,
      ops: edit.ops ?? [],
      reason: edit.reason,
      trigger,
      atWave: view.wave,
      by: 'editor',
    })
    snap.revisions?.push({
      atWave: view.wave,
      version,
      definition,
      ...(applied.enqueue.length ? { enqueue: applied.enqueue } : {}),
      reason: edit.reason,
    })
    current = applied.graph
    refused = undefined
    o.untrustedSince.clear()
    announce(edit, trigger, 'applied', { graph: applied.graph, definition, diff })
    await decided(true)
    return {
      definition,
      ...(applied.enqueue.length ? { enqueue: applied.enqueue } : {}),
      reason: edit.reason,
    }
  }
}
