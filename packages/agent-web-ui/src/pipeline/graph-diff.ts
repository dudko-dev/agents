import type { PipelineDefinition } from '@dudko.dev/agent-web'

// What changed between two versions of a graph of agents (the Orchestrator mode's edits), by
// definition: nodes by id, edges by what they are (from, to, condition) - edge ids are numbered
// per version. Pure; the graph sheet marks added nodes and draws removed ones as ghosts.

export interface GraphVersionDiff {
  addedNodes: string[]
  removedNodes: string[]
  changedNodes: string[]
  /** Edge keys (`from→to`, with its condition). */
  addedEdges: string[]
  removedEdges: string[]
}

type Edge = PipelineDefinition['edges'][number]

/** An edge as one line: `a→b`, `a→b (route: revise)`. */
export const graphEdgeKey = (edge: Edge): string => {
  const when = edge.when
  const cond =
    !when || when.kind === 'always'
      ? ''
      : when.kind === 'route'
        ? ` (route: ${when.label})`
        : when.kind === 'contains'
          ? ` (contains: "${when.text}")`
          : when.kind === 'matches'
            ? ` (matches: ${when.pattern})`
            : ` (${when.kind})`
  return `${edge.from}→${edge.to}${cond}`
}

const nodeKey = (node: PipelineDefinition['nodes'][number]): string => {
  const { position: _position, ...rest } = node
  void _position
  return JSON.stringify(rest)
}

export const graphVersionDiff = (
  before: PipelineDefinition,
  after: PipelineDefinition,
): GraphVersionDiff => {
  const a = new Map(before.nodes.map((n) => [n.id, nodeKey(n)]))
  const b = new Map(after.nodes.map((n) => [n.id, nodeKey(n)]))
  const ae = new Set(before.edges.map(graphEdgeKey))
  const be = new Set(after.edges.map(graphEdgeKey))
  return {
    addedNodes: [...b.keys()].filter((id) => !a.has(id)),
    removedNodes: [...a.keys()].filter((id) => !b.has(id)),
    changedNodes: [...b.keys()].filter((id) => a.has(id) && a.get(id) !== b.get(id)),
    addedEdges: [...be].filter((k) => !ae.has(k)),
    removedEdges: [...ae].filter((k) => !be.has(k)),
  }
}

/** A diff as lines: `+ node x`, `~ node y`, `- node z`, `+ edge a→b`, `- edge a→c`. */
export const renderGraphVersionDiff = (diff: GraphVersionDiff): string[] => [
  ...diff.addedNodes.map((id) => `+ node ${id}`),
  ...diff.changedNodes.map((id) => `~ node ${id}`),
  ...diff.removedNodes.map((id) => `- node ${id}`),
  ...diff.addedEdges.map((k) => `+ edge ${k}`),
  ...diff.removedEdges.map((k) => `- edge ${k}`),
]

/**
 * The definition a graph sheet draws for one version: the version's own, with the nodes the version
 * before had and this one removed put back - marked, for a ghost - so a person sees what went.
 */
export const graphVersionCanvas = (
  before: PipelineDefinition | undefined,
  after: PipelineDefinition,
): { definition: PipelineDefinition; diff?: GraphVersionDiff } => {
  if (!before) return { definition: after }
  const diff = graphVersionDiff(before, after)
  const ghosts = before.nodes.filter((n) => diff.removedNodes.includes(n.id))
  return {
    definition: ghosts.length ? { ...after, nodes: [...after.nodes, ...ghosts] } : after,
    diff,
  }
}

/**
 * A version of the graph as a pipeline for Pipeline Studio ("Open in Studio", "Download JSON"). A
 * node's `model` in an Orchestrator graph names one of the RUN's workers (a tier, a subagent
 * profile), never a model id: elsewhere it would be read as one. It moves to
 * `settings.orchestrator.worker` (kept for the record, read by nothing) and the node runs on the
 * pipeline's default model until a model is picked there. Everything else is the version as it is.
 */
export const graphForStudio = (definition: PipelineDefinition): PipelineDefinition => ({
  ...definition,
  nodes: definition.nodes.map((node) => {
    const orchestrator = node.settings?.orchestrator
    if (node.model === undefined || !orchestrator || typeof orchestrator !== 'object') return node
    const { model, ...rest } = node
    return {
      ...rest,
      settings: { ...node.settings, orchestrator: { ...orchestrator, worker: model } },
    }
  }),
})
