// The Orchestrator mode's worker side (swarm-shared's orchestrator-state.ts has the platform-free
// part): what a node of an orchestrated turn's graph may be, and the agent it runs as.
//
// SECURITY BOUNDARY. A node's agent is built ONLY from the session agent's own config, narrowed by
// what the node names (orchestratedNodeConfig):
//
//   tools        - each one a native tool of the session agent's config, or `<server>__<tool>` of
//                  one of its MCP servers; nothing named = no tool at all; any other name refuses
//                  the node (the core's portable definition names every tool a node gets)
//   model        - nothing: the session's model; a tier name: that tier of the session's config
//                  (`standard` = its model, `light` / `strong` = `executorTiers`, refused when not
//                  configured); anything else refuses the node
//   skills       - refused (the swarm has no skills to resolve them against)
//   instructions - the node's role, in the run's input (as the core's own graph runs it)
//   approvals    - the worker's mode and rules; an "ask" is a denial (v1: no node waits for a
//                  person)
//
// And a node runs only if it is, byte for byte (canonicalJson), a node of a graph version RECORDED
// for its session and turn (swarm_graphs; graphNodeMatches): what the core's planner or editor
// produced and the swarm recorded, or nothing. A workflow input cannot add a tool, a model or an
// instruction.
import type { IAgentConfig, IToolCatalogEntry } from '@dudko.dev/agent'
import type { PipelineDefinition, PipelineNode } from '@dudko.dev/agent/pipeline-engine'
import { childApproval } from './child-ask.ts'
import { canonicalJson, NODE_ID, pipelineNodeConfig } from './pipelines.ts'

export const MODEL_TIERS = ['light', 'standard', 'strong'] as const
export type ModelTier = (typeof MODEL_TIERS)[number]

// Why a node cannot run on this worker. Not retryable: every worker has the same config.
export class OrchestratedNodeRefused extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OrchestratedNodeRefused'
  }
}

const serverOf = (tool: string): string | undefined => {
  const at = tool.indexOf('__')
  return at > 0 ? tool.slice(0, at) : undefined
}

// The node's kind, as the core's graph writes it (`settings.orchestrator.kind`).
export const nodeKindOf = (node: PipelineNode): 'agent' | 'review' | 'human' => {
  const kind = (node.settings?.orchestrator as { kind?: unknown } | undefined)?.kind
  return kind === 'review' || kind === 'human' ? kind : 'agent'
}

// The checks of a node against the session agent's config; the problems, none = it may run.
export const orchestratedNodeProblems = (
  base: Pick<IAgentConfig, 'tools' | 'mcpServers' | 'executorTiers'>,
  node: PipelineNode,
): string[] => {
  const problems: string[] = []
  const at = `node "${String(node.id)}"`
  if (typeof node.id !== 'string' || !NODE_ID.test(node.id)) {
    problems.push(`${at}: its id must match ${NODE_ID}`)
  }
  if (nodeKindOf(node) === 'human') {
    problems.push(
      `${at}: a node of kind "human" cannot run here (nobody to ask while a graph runs)`,
    )
  }
  if (node.skills?.length) {
    problems.push(`${at}: "skills" are not supported here - the swarm has no skills`)
  }
  if (node.mcpServers?.length) {
    problems.push(
      `${at}: "mcpServers" must be folded into "tools" (the core's portable definition)`,
    )
  }
  if (node.model !== undefined) {
    const tier = MODEL_TIERS.find((t) => t === node.model)
    if (!tier) {
      problems.push(`${at}: model "${String(node.model)}" is not a tier of the session's agent`)
    } else if (tier !== 'standard' && !base.executorTiers?.[tier]) {
      problems.push(`${at}: the tier "${tier}" is not configured for the session's agent`)
    }
  }
  const native = new Set(Object.keys(base.tools ?? {}))
  const servers = new Set(Object.keys(base.mcpServers ?? {}))
  for (const t of node.tools ?? []) {
    const server = typeof t === 'string' ? serverOf(t) : undefined
    if (typeof t !== 'string' || (!native.has(t) && !(server && servers.has(server)))) {
      problems.push(`${at}: tool "${String(t)}" is not a tool of the session's agent`)
    }
  }
  return problems
}

// The tier's model, over the session's config: a stage block's fields replace the top level's (a
// model object replaces the model).
const onTier = (base: IAgentConfig, tier: ModelTier): Partial<IAgentConfig> => {
  if (tier === 'standard') {
    return {}
  }
  const t = base.executorTiers?.[tier]
  if (!t) {
    throw new OrchestratedNodeRefused(`the tier "${tier}" is not configured`)
  }
  if (typeof t === 'object' && t !== null && 'specificationVersion' in t) {
    return { model: t }
  }
  const block = t as Exclude<typeof t, { specificationVersion: unknown }>
  return {
    ...(block.providerType ? { providerType: block.providerType } : {}),
    ...(block.baseURL ? { baseURL: block.baseURL } : {}),
    ...(block.apiKey ? { apiKey: block.apiKey } : {}),
    ...(block.model ? { model: block.model } : {}),
    ...(block.providerOptions ? { providerOptions: block.providerOptions } : {}),
  }
}

// A node's agent config: the session agent's, narrowed to what the node names (above). Throws
// OrchestratedNodeRefused for a node that names anything the session's agent does not have.
export const orchestratedNodeConfig = (
  base: IAgentConfig,
  node: PipelineNode,
  catalog: readonly IToolCatalogEntry[] = [],
): IAgentConfig => {
  const problems = orchestratedNodeProblems(base, node)
  if (problems.length) {
    throw new OrchestratedNodeRefused(problems.join('; '))
  }
  // The static nodes' narrowing (tools, MCP servers, no subagents, no pipelines), without the
  // node's instructions in the system prompt (they are the run's input here) and without a model
  // of the node's own (a tier is resolved below).
  const { model: _model, instructions: _instructions, settings: _settings, ...rest } = node
  void [_model, _instructions, _settings]
  const narrowed = pipelineNodeConfig(base, { ...rest, tools: [...(node.tools ?? [])] }, catalog)
  const tier = MODEL_TIERS.find((t) => t === node.model)
  const { executorTiers: _tiers, ...withoutTiers } = narrowed
  void _tiers
  return {
    ...(tier && tier !== 'standard' ? withoutTiers : narrowed),
    ...(tier ? onTier(base, tier) : {}),
    // v1: no node waits for a person - an ask is a denial.
    ...childApproval(base, 'deny'),
  }
}

// The run's input of a visit: the node's role (as the core's graph runs a node), then the engine's
// rendered input.
export const orchestratedNodeInput = (node: PipelineNode, rendered: string): string =>
  [
    [
      `You are the node "${node.id}" of a graph of agents${node.name ? `: ${node.name}` : ''}.`,
      node.instructions ?? '',
      nodeKindOf(node) === 'review'
        ? 'You REVIEW the work you are given: say plainly whether it is done well, and if not, exactly what to change. Do not redo it yourself.'
        : '',
      'Your answer is handed to the next node of the graph (or to the person, if you are the last): write what you found or did, completely, not a note about it.',
    ]
      .filter(Boolean)
      .join('\n\n'),
    rendered,
  ].join('\n\n---\n\n')

// Whether `node` is, byte for byte, a node of the recorded definition (canonicalJson: the order of
// keys does not count, everything else does).
export const graphNodeMatches = (
  recorded: PipelineDefinition | undefined,
  node: PipelineNode,
): boolean => {
  if (!recorded || !Array.isArray(recorded.nodes)) {
    return false
  }
  const want = canonicalJson(node)
  return recorded.nodes.some((n) => n.id === node.id && canonicalJson(n) === want)
}

// The problems of a whole definition (every node), for the planner's and the editor's output: a
// graph with one is not recorded (the turn runs as an ordinary one; an edit is refused).
export const graphProblems = (
  base: Pick<IAgentConfig, 'tools' | 'mcpServers' | 'executorTiers'>,
  definition: PipelineDefinition,
): string[] => definition.nodes.flatMap((node) => orchestratedNodeProblems(base, node))
