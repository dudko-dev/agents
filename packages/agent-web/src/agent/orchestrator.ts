// The Orchestrator mode (`config.mode: 'orchestrator'`, `run(goal, { mode })`): the planner lays the
// work out as a graph of agents (`createGraphPlan`) and the pipeline ENGINE runs it
// (`runOrchestratedGraph`) - this file schedules nothing itself. The pure rules (normalize, check,
// the catalogue, the prompts) are `orchestrator-shared.ts`, the same file as the Node sibling's.
//
// A node is run like a helper of `spawn_subagent` (subagent/dynamic.ts): an agent built from the
// calling agent's own pieces - its resolved models (a tier picked by the graph's `worker`), its
// approval state, its skills, tool OBJECTS picked from its mounted tools by name, a share of what
// is left of the run's budgets. Nothing is resolved again from a spec: a node can only have less.
// A `worker` that names a subagent the host defined (createSubagentTool, a profile of it, a remote
// one) runs the node through that tool's own call, gate included.
import { z } from 'zod'
import type { BrowserAgentConfig } from '../config.js'
import type { AgentEvent } from '../events.js'
import { FORGET_SKILL_TOOL, SAVE_SKILL_TOOL } from '../learning.js'
import { generateStructured } from '../llm/generate.js'
import { runLanguageModel, withModelRun } from '../model-run.js'
import { clip, directDescription, normalizeUsage, usageOfError } from '../llm/util.js'
import {
  preparePipeline,
  renderPipelineNodeInput,
  runPipelineGraph,
  validatePipeline,
  type PipelineDefinition,
  type PipelineNode,
  type PipelineNodeOutput,
  type PipelineNodeRunner,
  type PipelineResult,
  type PipelineReviser,
} from '../pipeline/engine.js'
import { pickPipelineRoute } from '../pipeline/index.js'
import type { StageInput } from '../providers/types.js'
import type { McpSkillSource } from '../mcp/skills.js'
import type { Skill } from '../skills.js'
import {
  adoptSubagentEvent,
  narrowSubagentTools,
  shareSubagentBudget,
  SPAWN_SUBAGENT_TOOL,
  type ISpawnReservation,
  type ISpawnTokenLimits,
} from '../subagent/dynamic-shared.js'
import { seedHelperConfig, type SpawnRun, type SpawnSeed } from '../subagent/dynamic.js'
import { isReadOnlyCall, isReadOnlyTool } from '../tools/approval.js'
import type { ToolCatalogEntry } from '../tools/search.js'
import type { AgentToolSet } from '../tools/types.js'
import type { ToolRunContext } from '../tools/wrap.js'
import type { QueuedMessage, RunControlPort } from './control.js'
import { stageCall, withReasoningRoom, type AgentContext } from './internal.js'
import {
  addUsage,
  emptyUsage,
  type IPlanStep,
  type IStepResult,
  type IToolCall,
  type IUsage,
} from './loop-types.js'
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
} from './orchestrator-shared.js'
import type { GraphVisitRecord, OrchestratorSnapshot } from './persistence.js'

// NOTE: no .max() on any array - Anthropic's native structured output rejects `maxItems`. The
// caps are in the prompt and enforced by normalizeGraph. The Node sibling's schema.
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

/** The graph editor's answer: flat operations (no union, no maxItems). The Node sibling's schema. */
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

type Tier = 'light' | 'standard' | 'strong'
const TIERS: readonly Tier[] = ['light', 'standard', 'strong']

// A subagent tool a node may run on (createSubagentTool marks its tool): its profiles' names.
interface SubagentWorkerMark {
  profiles: Record<string, string>
  remote: boolean
}
const subagentWorkerOf = (tool: unknown): SubagentWorkerMark | undefined => {
  const mark = (tool as { subagentWorker?: SubagentWorkerMark } | undefined)?.subagentWorker
  return mark && typeof mark === 'object' ? mark : undefined
}

// Tools that read what the run does not control.
const UNTRUSTED_TOOLS = new Set(['web_fetch', 'web_search'])

/** What a graph of this agent may name: workers, tools, MCP servers, skills. */
export const orchestratorResources = (from: {
  tools: AgentToolSet
  catalog: ToolCatalogEntry[]
  hidden: readonly string[]
  skills: readonly { name: string; description: string }[]
  tiers?: Partial<Record<Tier, string>>
}): IOrchestratorResources => {
  const workers: IOrchestratorResources['workers'] = []
  if (from.tiers) {
    for (const tier of TIERS) {
      if (tier === 'standard' || from.tiers[tier] !== undefined) {
        workers.push({
          name: tier,
          kind: 'tier',
          description: `the ${tier} model${from.tiers[tier] ? ` (${from.tiers[tier]})` : ''}: ${tier === 'light' ? 'cheap and fast, for simple work' : tier === 'strong' ? 'the strongest, for hard work' : 'the default'}`,
        })
      }
    }
  }
  const hidden = new Set([SPAWN_SUBAGENT_TOOL, SAVE_SKILL_TOOL, FORGET_SKILL_TOOL, ...from.hidden])
  const tools: IOrchestratorResources['tools'] = []
  const servers = new Map<string, number>()
  for (const entry of from.catalog) {
    const tool = from.tools[entry.name]
    if (!tool || hidden.has(entry.name)) continue
    const mark = subagentWorkerOf(tool)
    if (mark) {
      const kind = mark.remote ? 'remote' : 'subagent'
      workers.push({ name: entry.name, kind, description: entry.description })
      for (const [profile, description] of Object.entries(mark.profiles)) {
        workers.push({ name: `${entry.name}:${profile}`, kind, description })
      }
      continue
    }
    if (entry.server) servers.set(entry.server, (servers.get(entry.server) ?? 0) + 1)
    tools.push({
      name: entry.name,
      description: entry.description,
      readOnly: isReadOnlyTool(tool),
      ...(entry.server ? { server: entry.server } : {}),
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
    skills: from.skills.map((s) => ({ name: s.name, description: s.description })),
    human: false,
  }
}

export type GraphPlanOutcome = (
  | { kind: 'graph'; graph: IGraphPlan; definition: PipelineDefinition }
  // The planner found nothing to do with tools (a greeting): answered as an empty plan is.
  | { kind: 'empty'; thought: string }
  // No graph that can run: the run goes on in the plan mode.
  | { kind: 'fallback'; reason: string; issues?: string[] }
) & { usage: IUsage }

const issuesOf = (
  graph: IGraphPlan,
  resources: IOrchestratorResources,
  settings: IResolvedOrchestrator,
): { issues: IGraphIssue[]; definition: PipelineDefinition } => {
  const definition = graphToPipeline(graph, settings) as PipelineDefinition
  const issues = checkOrchestratorGraph(graph, { human: resources.human })
  if (!issues.length) {
    for (const e of validatePipeline(definition).errors) {
      issues.push({ code: e.code, message: e.message, ...(e.nodeId ? { nodeId: e.nodeId } : {}) })
    }
  }
  return { issues, definition }
}

const renderHistory = (ctx: AgentContext): string =>
  (ctx.history ?? [])
    .filter((m) => m.role !== 'system')
    .slice(-8)
    .map((m) => `${m.role}: ${clip(m.content, 1500)}`)
    .join('\n')

/**
 * The graph of a run: one structured call to the planner's model (its stage options, thinking,
 * cap), normalized and checked; on problems ONE repair call with the graph and the problems.
 * Still invalid, the call failed, or the planner's model has no structured output (a tiny local
 * model): `fallback` - the run goes on with the plan loop. A stop of the run throws.
 */
export const createGraphPlan = async (
  ctx: AgentContext,
  goal: string,
  resources: IOrchestratorResources,
  settings: IResolvedOrchestrator,
): Promise<GraphPlanOutcome> => {
  let usage = emptyUsage()
  if (ctx.plannerMode !== 'native') {
    return {
      kind: 'fallback',
      reason: "the planner's model has no structured output: a graph needs it",
      usage,
    }
  }
  const system = orchestratorSystemPrompt(renderOrchestratorCatalog(resources), settings)
  const base = renderGraphPlanPrompt(goal, renderHistory(ctx), [])
  const call = async (prompt: string): Promise<unknown> => {
    try {
      const r = await withReasoningRoom(
        ctx,
        'planner',
        'plan',
        () =>
          generateStructured(runLanguageModel(ctx.plannerModel, ctx.modelRun), GraphPlanSchema, {
            ...stageCall(ctx, 'planner', system),
            prompt,
            temperature: ctx.config.temperature,
            abortSignal: ctx.signal,
            timeoutMs: ctx.config.chatTimeoutMs,
          }),
        (spent) => {
          usage = addUsage(usage, spent)
        },
      )
      usage = addUsage(usage, normalizeUsage(r.usage))
      return r.object
    } catch (err) {
      usage = addUsage(usage, usageOfError(err))
      throw err
    }
  }
  const warn = (lines: string[]): void => {
    for (const line of lines) ctx.log.warn(`[orchestrator] ${line}`)
  }
  const failed = (err: unknown, reason: string, issues?: IGraphIssue[]): GraphPlanOutcome => {
    if (ctx.signal?.aborted) throw err
    return {
      kind: 'fallback',
      reason: `${reason}: ${err instanceof Error ? err.message : String(err)}`,
      ...(issues?.length ? { issues: issues.map((i) => i.message) } : {}),
      usage,
    }
  }
  let raw: unknown
  try {
    raw = await call(base)
  } catch (err) {
    return failed(err, 'the planner could not lay out a graph')
  }
  let normalized = normalizeGraph(raw, resources, settings)
  warn(normalized.warnings)
  if (!normalized.graph.nodes.length) {
    return { kind: 'empty', thought: normalized.graph.thought, usage }
  }
  let checked = issuesOf(normalized.graph, resources, settings)
  if (checked.issues.length) {
    warn(checked.issues.map((i) => `the graph could not run: ${i.message}`))
    try {
      raw = await call(renderGraphRepairPrompt(base, normalized.graph, checked.issues))
    } catch (err) {
      return failed(err, 'the graph could not run, and its repair failed', checked.issues)
    }
    normalized = normalizeGraph(raw, resources, settings)
    warn(normalized.warnings)
    if (!normalized.graph.nodes.length) {
      return {
        kind: 'fallback',
        reason: 'the repaired graph has no nodes',
        issues: checked.issues.map((i) => i.message),
        usage,
      }
    }
    checked = issuesOf(normalized.graph, resources, settings)
    if (checked.issues.length) {
      return {
        kind: 'fallback',
        reason: 'the graph could not run, even after a repair',
        issues: checked.issues.map((i) => i.message),
        usage,
      }
    }
  }
  return { kind: 'graph', graph: normalized.graph, definition: checked.definition, usage }
}

/** What createAgent hands the runner for the nodes: the agent's own pieces. */
export interface OrchestratorNodeDeps {
  config: BrowserAgentConfig
  limits: { limits: ISpawnTokenLimits; maxToolCalls: number; maxIterations: number }
  tools: () => AgentToolSet
  implicit: () => string[]
  models: {
    executor: StageInput
    planner: StageInput
    synthesizer: StageInput
    tiers?: BrowserAgentConfig['executorTiers']
  }
  skills: () => Skill[]
  /** The skill sources of the MCP servers the run has: a node's MCP skills are judged on them. */
  mcpSkillSources: () => readonly McpSkillSource[]
  createAgent: (config: BrowserAgentConfig) => Promise<{
    run: (
      goal: string,
      opts: { signal?: AbortSignal; onEvent?: (event: AgentEvent) => void },
    ) => Promise<{ final: string; stopped: boolean; trace: IStepResult[] }>
  }>
}

/** What a run hands the nodes: where it stands (the spawn scope) and its context. */
export interface OrchestratorNodeRun {
  scope: SpawnRun
  run: Pick<
    ToolRunContext,
    'control' | 'runId' | 'modelRun' | 'elicitations' | 'mcpSkills' | 'askUser' | 'addUsage'
  > & {
    /** `orchestrator.steerNodes`: the person's messages reach the nodes at work. */
    steer?: boolean
  }
}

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
const personWrote = (m: QueuedMessage): string => {
  if (!m.told?.length) return `the person wrote: ${m.text}`
  const acted = Object.entries(m.acted ?? {}).map(([node, tools]) => `${node}: ${tools.join(', ')}`)
  const since = acted.length
    ? `. After reading it they called tools that change something - ${acted.join('; ')} - so look at what they did first: work of this message that is done already is not added again`
    : ''
  return `the person wrote: ${m.text}\n  (the nodes at work read this message already: ${m.told.join(', ')} - each was told to change only its own task and to start no new work. New work it asks for is yours to add, once${since})`
}

let seq = 0
const newId = (): string =>
  globalThis.crypto?.randomUUID?.() ?? `node-${Date.now().toString(36)}-${(seq += 1)}`

export interface NodeAnswer {
  text: string
  toolCalls: IToolCall[]
  route?: string
  reason?: string
}

/** One visit of an agent node: a helper of the run, its events as a helper's. */
export const runAgentNode = async (
  deps: OrchestratorNodeDeps,
  nodeRun: OrchestratorNodeRun,
  settings: IResolvedOrchestrator,
  resources: IOrchestratorResources,
  running: ISpawnReservation[],
  node: PipelineNode,
  request: string,
  input: Parameters<PipelineNodeRunner>[1],
  emit: (event: AgentEvent) => void,
  signal: AbortSignal,
): Promise<NodeAnswer> => {
  const { scope, run } = nodeRun
  // ── its tools: a subset of what this agent has ─────────────────────────
  const parentTools = deps.tools()
  const names = narrowSubagentTools(
    Object.entries(parentTools).map(([name, t]) => ({ name, readOnly: isReadOnlyTool(t) })),
    nodeToolNames(node, resources),
    {
      defaultTools: settings.defaultTools,
      implicit: [SPAWN_SUBAGENT_TOOL, ...deps.implicit()],
      withheld: [SAVE_SKILL_TOOL, FORGET_SKILL_TOOL],
    },
  )
  const tools: AgentToolSet = {}
  for (const name of names) tools[name] = parentTools[name]
  const steer = run.control && run.steer ? steerOf(run.control, node.id) : undefined
  // ── its budgets: a share of what is left of the run's ──────────────────
  const budget = shareSubagentBudget(
    {
      limits: deps.limits.limits,
      usage: scope.usage(),
      maxToolCalls: deps.limits.maxToolCalls,
      toolCalls: scope.toolCalls(),
      maxIterations: deps.limits.maxIterations,
    },
    running,
    { budgetShare: settings.nodeBudgetShare, minTokens: 1 },
  )
  const {
    memory: _memory,
    sessionId: _session,
    persistence: _persistence,
    learning: _learning,
    egress: _egress,
    search: _search,
    sandbox: _sandbox,
    media: _media,
    askUser: _askUser,
    availableTools: _available,
    skills: _skills,
    subagents: _subagents,
    mode: _mode,
    ...inherited
  } = deps.config
  void [
    _memory,
    _session,
    _persistence,
    _learning,
    _egress,
    _search,
    _sandbox,
    _media,
    _askUser,
    _available,
    _skills,
    _subagents,
    _mode,
  ]
  const skills = deps.skills()
  const tier = TIERS.includes(node.model as Tier) ? (node.model as Tier) : undefined
  const tierModel = tier === 'light' || tier === 'strong' ? deps.models.tiers?.[tier] : undefined
  const config: BrowserAgentConfig = {
    ...inherited,
    model: (tierModel ?? deps.models.executor) as BrowserAgentConfig['model'],
    planner: deps.models.planner,
    synthesizer: deps.models.synthesizer,
    // A tier the graph named runs the node; else the run's own tiers.
    ...(deps.models.tiers && !tier ? { executorTiers: deps.models.tiers } : { executorTiers: {} }),
    tools,
    ...(skills.length ? { skills: [...skills] } : {}),
    maxIterations: budget.maxIterations,
    limits: { ...deps.config.limits, ...budget.limits },
    ...(budget.maxToolCalls !== undefined ? { maxToolCalls: budget.maxToolCalls } : {}),
    planning: settings.nodePlanning,
    synthesize: 'auto',
    // The run's thinking (`RunOptions.thinking`), when it set one, in place of the config's.
    ...(scope.thinking !== undefined ? { thinking: scope.thinking } : {}),
  }
  const id = newId()
  let calls = 0
  let spent: IUsage = emptyUsage()
  const seed: SpawnSeed = {
    approval: scope.approval,
    caller: scope.caller,
    subagent: { id, depth: 1 },
    root: scope.root,
    countParent: () => {
      scope.countCall()
      calls += 1
    },
    maySpawn: false,
    ...(run.control ? { control: run.control } : {}),
    ...(run.elicitations ? { elicitations: run.elicitations } : {}),
    ...(run.mcpSkills ? { mcpSkills: run.mcpSkills } : {}),
    mcpSkillSources: deps.mcpSkillSources(),
    ...(run.askUser ? { askUser: run.askUser } : {}),
    ...(steer ? { steer: steer.take } : {}),
  }
  seedHelperConfig(config, seed)
  const reservation: ISpawnReservation = {
    limits: budget.limits,
    ...(budget.maxToolCalls !== undefined ? { maxToolCalls: budget.maxToolCalls } : {}),
    usage: () => spent,
    toolCalls: () => calls,
  }
  running.push(reservation)
  const controller = new AbortController()
  const onAbort = (): void => controller.abort()
  signal.addEventListener('abort', onAbort, { once: true })
  if (signal.aborted) controller.abort()
  let stoppedByUser = false
  const role = node.name ?? node.id
  const unregister = run.control?.registerSubagent(
    { id, name: node.id, task: role, startedAt: Date.now(), depth: 1, dynamic: true, role },
    () => {
      stoppedByUser = true
      controller.abort()
    },
  )
  emit({
    type: 'subagent.start',
    id,
    name: node.id,
    task: clip(request, 2000),
    ...(run.runId ? { parentId: run.runId } : {}),
    depth: 1,
    dynamic: true,
    role,
    tools: names,
  })
  // A node without a planner has one step, described by its goal (`directPlan`) - which here
  // opens with the role the node's agent is told ("You are the node ..."). What a UI shows is
  // what the node was asked to do: its instructions, the graph's own words.
  const prompt = `${renderNodeRole(node)}\n\n---\n\n${request}`
  const told = directDescription(prompt)
  const asked = directDescription(node.instructions || role)
  const shown = (step: IPlanStep): IPlanStep =>
    step.description === told ? { ...step, description: asked } : step
  const relabel = (event: AgentEvent): AgentEvent => {
    if (event.type === 'plan.created' || event.type === 'plan.revised')
      return { ...event, plan: { ...event.plan, steps: event.plan.steps.map(shown) } }
    return 'step' in event && event.step
      ? ({ ...event, step: shown(event.step) } as AgentEvent)
      : event
  }
  try {
    const agent = await deps.createAgent(config)
    let runError: string | undefined
    // What each call was given: whether it changed something can depend on it.
    const inputs = new Map<string, unknown>()
    const result = await agent.run(prompt, {
      signal: controller.signal,
      onEvent: (event) => {
        if (event.type === 'error' && event.phase === 'run') runError = event.error
        if (event.type === 'usage') {
          // Charged to the run as it happens: its limits see a long-running node.
          spent = addUsage(spent, event.usage)
          run.addUsage(event.usage)
        }
        if (steer) {
          // Its own call, or one of a helper it started.
          let e = event
          while (e.type === 'subagent.event') e = e.event
          if (e.type === 'step.tool-call') inputs.set(e.callId ?? e.name, e.input)
          if (e.type === 'step.tool-result' && e.ok) {
            const tool = parentTools[e.name]
            const reads = isReadOnlyCall(tool, inputs.get(e.callId ?? e.name))
            if (tool && e.name !== SPAWN_SUBAGENT_TOOL && !reads) steer.acted(e.name)
          }
        }
        const inner = relabel(event)
        emit({ type: 'subagent.event', id, name: node.id, event: adoptSubagentEvent(inner, id) })
      },
    })
    if (result.stopped) {
      if (stoppedByUser && !signal.aborted) {
        emit({
          type: 'subagent.error',
          id,
          name: node.id,
          error: 'stopped by the user',
          stopped: true,
          usage: { ...spent },
        })
        return { text: '[the node was stopped by the user before it finished]', toolCalls: [] }
      }
      const e = new Error('The node was aborted')
      e.name = 'AbortError'
      throw e
    }
    if (runError) throw new Error(runError)
    // A node whose last step said it could not be done - and wrote nothing of substance - failed
    // (the editor is asked); one the output cap cut off, or that said so after an answer of
    // substance, hands its answer on with a note (`judgeNodeVisit`).
    const judged = judgeNodeVisit(result.trace.at(-1), result.final)
    if ('error' in judged) throw new Error(judged.error)
    emit({ type: 'subagent.complete', id, name: node.id, text: judged.text, usage: { ...spent } })
    const answer: NodeAnswer = {
      text: judged.text,
      toolCalls: result.trace.flatMap((s) => s.toolCalls),
    }
    if (node.routes?.length) {
      // The route is the orchestrating run's own call, not the node's.
      const picked = await pickPipelineRoute(
        node,
        judged.text,
        withModelRun({ agent: agent as never, config, signal, onEvent: emit, input }, run.modelRun),
      )
      run.addUsage(picked.usage, 'replan')
      if (picked.route) answer.route = picked.route
      if (picked.route && picked.reason) answer.reason = picked.reason
    }
    return answer
  } catch (err) {
    emit({
      type: 'subagent.error',
      id,
      name: node.id,
      error: err instanceof Error ? err.message : String(err),
      usage: { ...spent },
    })
    throw err
  } finally {
    unregister?.()
    signal.removeEventListener('abort', onAbort)
    const i = running.indexOf(reservation)
    if (i >= 0) running.splice(i, 1)
  }
}

export interface OrchestratedRun {
  result?: PipelineResult
  /** The graph failed (a node threw): what failed. The visits done are in the trace all the same. */
  error?: Error
}

export interface OrchestratedOptions {
  input: string
  definition: PipelineDefinition
  maxConcurrent: number
  /** A node's visit, run live: an agent node, or a subagent worker's call. */
  runNode: (
    node: PipelineNode,
    request: string,
    input: Parameters<PipelineNodeRunner>[1],
    emit: (event: AgentEvent) => void,
    signal: AbortSignal,
  ) => Promise<NodeAnswer>
  /** The visits a resumed run already has: answered from here, in order, not run again. */
  done: GraphVisitRecord[]
  /** A visit finished (live): it goes into the run's trace and snapshot. */
  onVisit: (record: GraphVisitRecord, step: IStepResult) => Promise<void>
  emit: (event: AgentEvent) => void
  signal?: AbortSignal
  /** Tools that read what the run does not control, and remote workers: a visit's taint. */
  untrusted?: ReadonlySet<string>
  /** The editor at the pauses between waves (`createGraphReviser`); without it the graph is static. */
  revise?: PipelineReviser
  /** Untrusted tools the visits used since the last applied edit (the reviser reads it). */
  untrustedSince?: Set<string>
}

/** A visit as a step of the run's trace (`<node>#<visit>`). */
export const visitAsStep = (
  definition: PipelineDefinition,
  record: GraphVisitRecord,
  toolCalls: IToolCall[],
): IStepResult => {
  const node =
    definition.nodes.find((n) => n.id === record.nodeId) ?? (record as { node?: PipelineNode }).node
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
    blocked: record.failed !== undefined,
  }
}

/** Run the graph on the pipeline engine. A stop of the run throws; a node that fails does not. */
export const runOrchestratedGraph = async (o: OrchestratedOptions): Promise<OrchestratedRun> => {
  const plan = preparePipeline(o.definition)
  const done = new Map(o.done.map((v) => [visitStepId(v.nodeId, v.visit), v]))
  let active = 0
  const queue: (() => void)[] = []
  const acquire = async (): Promise<void> => {
    if (active < o.maxConcurrent) {
      active += 1
      return
    }
    await new Promise<void>((resolve) => queue.push(resolve))
  }
  const release = (): void => {
    const next = queue.shift()
    if (next) next()
    else active -= 1
  }
  // A node an edit added is not in the definition the run started with.
  const definitionNow = (node: PipelineNode): PipelineDefinition =>
    o.definition.nodes.some((n) => n.id === node.id)
      ? o.definition
      : { ...o.definition, nodes: [...o.definition.nodes, node] }
  const runNode: PipelineNodeRunner<AgentEvent> = async (node, input, nctx) => {
    const key = visitStepId(node.id, input.visit)
    const recorded = done.get(key)
    if (recorded) {
      done.delete(key)
      for (const name of recorded.untrusted ?? []) o.untrustedSince?.add(name)
      return {
        text: recorded.text,
        ...(recorded.route ? { route: recorded.route } : {}),
        ...(recorded.reason ? { reason: recorded.reason } : {}),
        ...(recorded.failed ? { failed: recorded.failed } : {}),
      }
    }
    await acquire()
    try {
      const answer = await o.runNode(
        node,
        renderPipelineNodeInput(input),
        input,
        nctx.emit,
        nctx.signal,
      )
      // A reviewer's last pass takes its way on: a review loop ends in the work it guards.
      const held = lastPassRoute(node, answer.route, input, nctx.pipeline.edges)
      const route = held?.route ?? answer.route
      const reason = held?.reason ?? answer.reason
      const output: PipelineNodeOutput = {
        text: answer.text,
        ...(route ? { route } : {}),
        ...(route && reason ? { reason } : {}),
      }
      const untrusted = [
        ...new Set(
          [...answer.toolCalls.map((c) => c.name), node.model ?? ''].filter((n) =>
            o.untrusted?.has(n),
          ),
        ),
      ]
      for (const name of untrusted) o.untrustedSince?.add(name)
      const record: GraphVisitRecord = {
        nodeId: node.id,
        visit: input.visit,
        ...output,
        ...(untrusted.length ? { untrusted } : {}),
      }
      await o.onVisit(record, visitAsStep(definitionNow(node), record, answer.toolCalls))
      return output
    } catch (err) {
      // With the editor, a visit that fails says so: the boundary asks the editor what now.
      if (!o.revise || nctx.signal.aborted || o.signal?.aborted) throw err
      const record: GraphVisitRecord = {
        nodeId: node.id,
        visit: input.visit,
        text: '',
        failed: err instanceof Error ? err.message : String(err),
      }
      await o.onVisit(record, visitAsStep(definitionNow(node), record, []))
      return { text: '', failed: record.failed }
    } finally {
      release()
    }
  }
  try {
    const result = await runPipelineGraph<AgentEvent>(plan, runNode, {
      input: o.input,
      ...(o.signal ? { signal: o.signal } : {}),
      onEvent: o.emit as never,
      onAbort: 'reject',
      ...(o.revise ? { revise: o.revise } : {}),
    })
    return { result }
  } catch (err) {
    if (o.signal?.aborted) throw err
    return { error: err instanceof Error ? err : new Error(String(err)) }
  }
}

/** Whether the graph ended on exactly one terminal visit (`synthesize: 'auto'` skips the call). */
export const singleTerminal = (run: OrchestratedRun, definition: PipelineDefinition): boolean => {
  const result = run.result
  if (!result || result.stoppedBy || !result.text) return false
  const terminals = new Set(
    definition.nodes.map((n) => n.id).filter((id) => !definition.edges.some((e) => e.from === id)),
  )
  return result.trace.filter((t) => t.type === 'node' && terminals.has(t.nodeId)).length === 1
}

/** A subagent worker's call for a node: the tool's own `execute`, with the run's context. */
export const runSubagentNode = async (
  tools: AgentToolSet,
  node: PipelineNode,
  request: string,
  signal: AbortSignal,
  agentRun: ToolRunContext,
): Promise<NodeAnswer> => {
  const [toolName, profile] = (node.model as string).split(':')
  const tool = tools[toolName] as { execute?: (input: unknown, options: unknown) => unknown }
  if (!tool?.execute) throw new Error(`node "${node.id}": no worker "${node.model}"`)
  const out = await tool.execute(
    { task: `${renderNodeRole(node)}\n\n---\n\n${request}`, ...(profile ? { profile } : {}) },
    {
      toolCallId: `orchestrator-${node.id}-${newId()}`,
      messages: [],
      abortSignal: signal,
      agentRun,
    },
  )
  return { text: typeof out === 'string' ? out : JSON.stringify(out), toolCalls: [] }
}

export const isTierWorker = (worker: string | undefined): boolean =>
  worker === undefined || TIERS.includes(worker as Tier)

export interface GraphReviserOptions {
  snapshot: OrchestratorSnapshot
  /** The person's messages still queued, left in the queue: the editor is asked about them first. */
  waitingMessages: () => readonly QueuedMessage[]
  /**
   * `steerNodes`: the nodes at work read the messages already, so they are taken (delivered,
   * recorded) as the boundary comes, before the editor is asked - in place of `waitingMessages`.
   */
  takeMessages?: () => QueuedMessage[]
  /**
   * The editor's decision is in the snapshot's state: `weighed` (what it was asked about) leaves the
   * queue, the snapshot is written, then the messages are said to be delivered.
   */
  onDecision: (weighed: readonly QueuedMessage[]) => Promise<void>
  request: string
  resources: IOrchestratorResources
  settings: IResolvedOrchestrator
  untrustedSince: Set<string>
  /** The run's consent gate for `orchestrator.edit` (a write): throws when it is not allowed. */
  approve: (input: unknown) => Promise<unknown>
  addUsage: (usage: IUsage) => void
}

const MAX_EDITOR_FAILURES = 2

/**
 * The reviser the engine asks at every wave's boundary. Up to the boundary a resumed run had
 * passed it REPLAYS: the recorded revision of that wave, or nothing - the editor is never asked
 * again. Live, it asks the graph editor ("You are the Graph Editor") only on a trigger of
 * `reviseOn` and while edits are left; an edit is applied only if `applyGraphEdit` finds no issue,
 * and one that widens what the run does or follows untrusted input passes the run's consent gate
 * first (`orchestrator.edit`: 'autopilot' never asks, 'read-only' refuses, the others ask).
 *
 * Decide, then deliver: a message stays queued, and the boundary not passed, until the editor's
 * decision (keep, edit, finish, a refused edit) is on record. Stopped before that, the message is
 * `undelivered` and a resume asks the editor at this boundary; an editor that fails decided
 * nothing about the message, so the next boundary asks again - until it failed
 * `MAX_EDITOR_FAILURES` times in a row: from then on a message alone does not ask it (it goes with
 * a call made for another reason, which may succeed and start the count again).
 */
export const createGraphReviser = (ctx: AgentContext, o: GraphReviserOptions): PipelineReviser => {
  const snap = o.snapshot
  snap.versions ??= []
  snap.revisions ??= []
  const replayUntil = snap.wave ?? -1
  const recorded = new Map(snap.revisions.map((r) => [r.atWave, r]))
  let current: IGraphPlan = snap.graph
  let refused: string[] | undefined
  let failures = 0
  let saidNoEdits = false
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
          { graph: version.graph, ...(rec.definition ? { definition: rec.definition } : {}) },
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
    let weighed: QueuedMessage[] = []
    const decided = async (revision: boolean): Promise<void> => {
      passed()
      if (revision || weighed.length) await o.onDecision(weighed)
    }
    if (on.has('failure') && view.failed.length) {
      trigger = 'failure'
      for (const f of view.failed) {
        events.push(`node "${f.nodeId}" (visit ${f.visit}) failed: ${f.error}`)
      }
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
      if (!saidNoEdits)
        ctx.log.warn(
          `[orchestrator] no edits left (orchestrator.maxEdits = ${o.settings.maxEdits}): the graph goes on as it is`,
        )
      saidNoEdits = true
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
      const r = await withReasoningRoom(
        ctx,
        'replanner',
        'replan',
        () =>
          generateStructured(runLanguageModel(ctx.plannerModel, ctx.modelRun), GraphEditSchema, {
            ...stageCall(ctx, 'replanner', system),
            prompt: renderGraphEditPrompt({
              request: o.request,
              graph: current,
              visited: view.visits,
              trigger: trigger as GraphEditTrigger,
              events,
              answers,
              ...(refused ? { refused } : {}),
            }),
            temperature: ctx.config.temperature,
            abortSignal: ctx.signal,
            timeoutMs: ctx.config.chatTimeoutMs,
          }),
        (spent) => o.addUsage(spent),
      )
      o.addUsage(normalizeUsage(r.usage))
      edit = r.object as IGraphEdit
    } catch (err) {
      if (ctx.signal?.aborted) throw err
      o.addUsage(usageOfError(err))
      // An editor that fails is "keep": the run goes on, and says so. It weighed no message: they
      // stay queued for the next boundary, or for the answer.
      failures += 1
      passed()
      const message = err instanceof Error ? err.message : String(err)
      ctx.log.warn('[orchestrator] the graph editor failed, the graph goes on as it is:', message)
      ctx.emit({ type: 'error', phase: 'replan', error: message })
      return undefined
    }
    // The run ended while a model that does not hear the signal went on: nothing is decided.
    ctx.signal?.throwIfAborted()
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
    for (const message of applied.warnings) ctx.log.warn(`[orchestrator] ${message}`)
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
        await o.approve({
          reason: edit.reason,
          diff,
          ...(widens.length ? { widens } : {}),
          ...(tainted ? { tainted, after: [...o.untrustedSince] } : {}),
        })
      } catch (err) {
        if (ctx.signal?.aborted) throw err
        refused = [`the edit was not allowed: ${err instanceof Error ? err.message : String(err)}`]
        announce(edit, trigger, 'refused', { issues: refused, diff })
        await decided(false)
        return undefined
      }
      ctx.signal?.throwIfAborted()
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
