import type { PipelineCondition, PipelineDefinition } from '../pipeline-engine.ts'
import type { AgentEvent } from '../types.ts'

// The REPL's view of a graph of agents (`AGENT_MODE=orchestrator`): the graph as text - one line
// per node, its status, its visits and its edges - and the edits as one line each. Pure: it folds
// events and returns lines; `run.ts` prints them. A node's id and a route's label are the model's
// words: printed after `cleanGraphText` (one line, no control characters, capped).

export type GraphNodeStatus = 'waiting' | 'running' | 'done' | 'failed' | 'skipped'

export const GRAPH_STATUS_MARK: Record<GraphNodeStatus, string> = {
  waiting: '·',
  running: '▶',
  done: '✓',
  failed: '✗',
  skipped: '⊘',
}

export interface IGraphView {
  version: number
  definition: PipelineDefinition
  nodes: Record<string, { status: GraphNodeStatus; visits: number }>
  // The edits the editor made or tried, as the lines `/graph` shows under the graph.
  edits: string[]
}

const GRAPH_TEXT_MAX = 80
// Edits kept for `/graph` (the newest).
const GRAPH_EDITS_KEPT = 8

/** One line of the model's text: control characters out, whitespace folded, capped. */
export const cleanGraphText = (text: string, max = GRAPH_TEXT_MAX): string => {
  let out = ''
  let space = false
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    const blank =
      (code >= 0x09 && code <= 0x0d) ||
      code === 0x20 ||
      code === 0x85 ||
      code === 0x2028 ||
      code === 0x2029
    if (blank) {
      space = out.length > 0
      continue
    }
    // Any other control character (an escape sequence's ESC, a bell) is dropped.
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) continue
    if (space) out += ' '
    space = false
    out += ch
  }
  return [...out].length > max ? `${[...out].slice(0, max - 1).join('')}…` : out
}

const conditionText = (when: PipelineCondition | undefined): string => {
  if (!when || when.kind === 'always') return 'always'
  if (when.kind === 'route') return `route:${cleanGraphText(when.label, 40)}`
  if (when.kind === 'otherwise') return 'otherwise'
  if (when.kind === 'contains') return `contains:${cleanGraphText(when.text, 40)}`
  return 'matches'
}

/** The graph as lines: `✓ research ×1 ─always→ outline, ─route:revise→ draft`. */
export const renderGraphLines = (view: IGraphView): string[] => {
  const { definition } = view
  const lines = [
    `graph v${view.version}: ${definition.nodes.length} node${definition.nodes.length === 1 ? '' : 's'}, entry ${cleanGraphText(definition.entry)}`,
  ]
  for (const node of definition.nodes) {
    const state = view.nodes[node.id] ?? { status: 'waiting' as const, visits: 0 }
    const out = definition.edges
      .filter((e) => e.from === node.id)
      .map((e) => `─${conditionText(e.when)}→ ${cleanGraphText(e.to)}`)
    const visits = state.visits > 0 ? ` ×${state.visits}` : ''
    lines.push(
      `${GRAPH_STATUS_MARK[state.status]} ${cleanGraphText(node.id)}${visits}${out.length ? ` ${out.join(', ')}` : ' (last)'}`,
    )
  }
  return lines
}

type GraphEditEvent = Extract<AgentEvent, { type: 'orchestrator.edit' }>

/** An edit as one line: `edit v2 (failure): +node review, +edge draft→review`. */
export const renderGraphEdit = (event: GraphEditEvent): string => {
  const trigger = cleanGraphText(event.trigger, 20)
  const items = (list: string[] | undefined): string =>
    (list ?? []).map((line) => cleanGraphText(line, 120)).join(', ')
  if (event.status === 'applied') {
    if (event.mode === 'finish') return `finish (${trigger}): nothing more starts`
    return `edit v${event.version} (${trigger}): ${items(event.diff) || 'no change'}`
  }
  if (event.status === 'refused') {
    return `edit refused (${trigger}): ${items(event.issues) || cleanGraphText(event.reason, 120)}`
  }
  const why = [...(event.widens ?? []), ...(event.tainted ? ['after untrusted input'] : [])]
  return `edit waits for your approval (${trigger}): ${items(event.diff)}${why.length ? ` - ${items(why)}` : ''}`
}

const withNodes = (definition: PipelineDefinition, before?: IGraphView['nodes']) => {
  const nodes: IGraphView['nodes'] = {}
  for (const node of definition.nodes) {
    nodes[node.id] = before?.[node.id] ?? { status: 'waiting', visits: 0 }
  }
  return nodes
}

export interface IGraphTracker {
  /** Folds one event; returns the lines to print now (none for most events). */
  onEvent: (event: AgentEvent) => string[]
  /** The graph as it stands (`/graph`), or undefined when no run laid one out. */
  view: () => IGraphView | undefined
  /** A new turn: the last turn's graph is gone. */
  reset: () => void
}

export const createGraphTracker = (): IGraphTracker => {
  let view: IGraphView | undefined
  const set = (node: string, status: GraphNodeStatus, visit?: number): void => {
    if (!view) return
    const before = view.nodes[node] ?? { status: 'waiting', visits: 0 }
    view.nodes[node] = { status, visits: Math.max(before.visits, visit ?? 0) }
  }
  return {
    view: () => view,
    reset: () => {
      view = undefined
    },
    onEvent: (event) => {
      switch (event.type) {
        case 'orchestrator.graph':
          // A run's graph, or the same graph announced again on a resume: statuses kept then.
          view = {
            version: event.version,
            definition: event.definition,
            nodes: withNodes(
              event.definition,
              view?.definition === event.definition ? view.nodes : undefined,
            ),
            edits: [],
          }
          return renderGraphLines(view)
        case 'orchestrator.edit': {
          if (!view) return []
          const line = renderGraphEdit(event)
          view.edits = [...view.edits, line].slice(-GRAPH_EDITS_KEPT)
          return [line]
        }
        case 'pipeline.revised':
          if (!view) return []
          view = {
            ...view,
            version: event.version,
            definition: event.definition,
            nodes: withNodes(event.definition, view.nodes),
          }
          return renderGraphLines(view)
        case 'pipeline.node.started':
          set(event.nodeId, 'running', event.visit)
          return []
        case 'pipeline.node.finished':
          set(event.nodeId, event.failed ? 'failed' : 'done', event.visit)
          return []
        case 'pipeline.node.failed':
          set(event.nodeId, 'failed', event.visit)
          return []
        case 'pipeline.node.skipped':
          // A removed node is no longer drawn; a capped one says so.
          if (event.reason !== 'removed' && view?.nodes[event.nodeId]?.status === 'waiting') {
            set(event.nodeId, 'skipped')
          }
          return []
        default:
          return []
      }
    },
  }
}
