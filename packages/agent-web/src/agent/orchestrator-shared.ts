// The Orchestrator mode (`config.mode: 'orchestrator'`): the planner lays the work out as a GRAPH of
// agents over the resources the agent has - nodes with a role, a worker, tools, MCP servers and
// skills; edges with routes; loops with a visit cap - and the pipeline engine runs it. Pure, no
// imports: the same file in both packages (`@dudko.dev/agent` src/orchestrator-shared.ts,
// `@dudko.dev/agent-web` src/agent/orchestrator-shared.ts) - change both; the server's tests compare
// them byte for byte.
//
// A graph is model-written text. Everything here only NARROWS what the agent has: a node names
// tools, servers, skills and a worker from the agent's own catalogue (anything else is dropped,
// said in a warning), the caps bound its size, and the checks refuse a graph that could not finish
// or carries a secret. A node never gets a model, a provider, a limit or an approval mode: the
// schema has no such field.

// ── settings ─────────────────────────────────────────────────────────────

/** How a run is carried out: the plan loop, the graph, or a triage that picks one of the three. */
export type AgentMode = 'plan' | 'orchestrator' | 'auto'

export interface IOrchestratorConfig {
  /** Nodes of the graph the planner lays out (default 16). */
  maxNodes?: number
  /** Nodes the graph may ever have, the ones edits add included (default 32). */
  maxTotalNodes?: number
  /** Edits of the graph one run may apply (default 8). */
  maxEdits?: number
  /** Visits of one node (default 3, at most 10). */
  maxNodeVisits?: number
  /** Node runs of the whole graph (default 48). */
  maxRuns?: number
  /** Nodes at work at once (default 3). */
  maxConcurrent?: number
  /** The share of what is LEFT of the run's budgets one node may take: 0 < share <= 1 (default 0.5). */
  nodeBudgetShare?: number
  /** What a node gets when its graph names no tools (default 'read-only'). */
  defaultTools?: 'read-only' | 'all'
  /**
   * How a node's agent runs (default false): one direct step that writes the node's answer, or
   * its own plan of steps (`true`; `'auto'`: the triage decides per visit). It is never an
   * orchestrator itself.
   */
  nodePlanning?: boolean | 'auto'
}

export interface IResolvedOrchestrator {
  maxNodes: number
  maxTotalNodes: number
  maxEdits: number
  maxNodeVisits: number
  maxRuns: number
  maxConcurrent: number
  nodeBudgetShare: number
  defaultTools: 'read-only' | 'all'
  nodePlanning: boolean | 'auto'
}

export const ORCHESTRATOR_DEFAULTS: IResolvedOrchestrator = {
  maxNodes: 16,
  maxTotalNodes: 32,
  maxEdits: 8,
  maxNodeVisits: 3,
  maxRuns: 48,
  maxConcurrent: 3,
  nodeBudgetShare: 0.5,
  defaultTools: 'read-only',
  nodePlanning: false,
}

/** The largest values the settings accept, whatever the host writes. */
export const ORCHESTRATOR_CEILINGS = {
  maxNodes: 64,
  maxTotalNodes: 128,
  maxEdits: 32,
  maxNodeVisits: 10,
  maxRuns: 200,
  maxConcurrent: 16,
} as const

/** The bounds of the text in a graph (characters). */
export const ORCHESTRATOR_TEXT_LIMITS = {
  id: 40,
  role: 300,
  instructions: 4000,
  thought: 2000,
  label: 40,
  routeDescription: 300,
  contains: 200,
  // The resource catalogue in the planner's system prompt.
  catalog: 8000,
  // The longest description of one resource in it.
  description: 200,
  // A node's output, as the next nodes and the synthesizer see it.
  output: 8000,
} as const

const wholeIn = (value: unknown, name: string, min: number, max: number): number => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(
      `orchestrator.${name} must be a whole number >= ${min} and <= ${max}, got: ${JSON.stringify(value)}`,
    )
  }
  return value
}

/** The effective settings. A bad value is a configuration error, thrown when the agent is created. */
export const resolveOrchestrator = (
  config: IOrchestratorConfig | undefined,
): IResolvedOrchestrator => {
  const c = config ?? {}
  const d = ORCHESTRATOR_DEFAULTS
  const x = ORCHESTRATOR_CEILINGS
  const share = c.nodeBudgetShare ?? d.nodeBudgetShare
  if (typeof share !== 'number' || !(share > 0) || share > 1) {
    throw new Error(
      `orchestrator.nodeBudgetShare must be a number above 0 and at most 1, got: ${JSON.stringify(share)}`,
    )
  }
  const defaultTools = c.defaultTools ?? d.defaultTools
  if (defaultTools !== 'read-only' && defaultTools !== 'all') {
    throw new Error(
      `orchestrator.defaultTools must be 'read-only' | 'all', got: ${JSON.stringify(defaultTools)}`,
    )
  }
  const nodePlanning = c.nodePlanning ?? d.nodePlanning
  if (nodePlanning !== true && nodePlanning !== false && nodePlanning !== 'auto') {
    throw new Error(
      `orchestrator.nodePlanning must be true | false | 'auto', got: ${JSON.stringify(nodePlanning)}`,
    )
  }
  const maxNodes = wholeIn(c.maxNodes ?? d.maxNodes, 'maxNodes', 1, x.maxNodes)
  const maxTotalNodes = wholeIn(
    c.maxTotalNodes ?? Math.max(d.maxTotalNodes, maxNodes),
    'maxTotalNodes',
    1,
    x.maxTotalNodes,
  )
  if (maxTotalNodes < maxNodes) {
    throw new Error(
      `orchestrator.maxTotalNodes (${maxTotalNodes}) must be at least orchestrator.maxNodes (${maxNodes})`,
    )
  }
  return {
    maxNodes,
    maxTotalNodes,
    maxEdits: wholeIn(c.maxEdits ?? d.maxEdits, 'maxEdits', 0, x.maxEdits),
    maxNodeVisits: wholeIn(c.maxNodeVisits ?? d.maxNodeVisits, 'maxNodeVisits', 1, x.maxNodeVisits),
    maxRuns: wholeIn(c.maxRuns ?? d.maxRuns, 'maxRuns', 1, x.maxRuns),
    maxConcurrent: wholeIn(c.maxConcurrent ?? d.maxConcurrent, 'maxConcurrent', 1, x.maxConcurrent),
    nodeBudgetShare: share,
    defaultTools,
    nodePlanning,
  }
}

/** A mode a host wrote, checked. */
export const resolveAgentMode = (mode: unknown): AgentMode => {
  if (mode === undefined) return 'plan'
  if (mode === 'plan' || mode === 'orchestrator' || mode === 'auto') return mode
  throw new Error(`mode must be 'plan' | 'orchestrator' | 'auto', got: ${JSON.stringify(mode)}`)
}

// ── the graph, as the planner writes it ──────────────────────────────────

export type GraphEdgeWhen = 'always' | 'route' | 'otherwise' | 'contains'
export type GraphNodeKind = 'agent' | 'review' | 'human'

export interface IGraphNode {
  id: string
  role: string
  instructions: string
  worker?: string
  tools?: string[]
  mcpServers?: string[]
  skills?: string[]
  routes?: { label: string; description?: string }[]
  join?: 'all' | 'any'
  kind?: GraphNodeKind
}

export interface IGraphEdge {
  from: string
  to: string
  when?: GraphEdgeWhen
  label?: string
  text?: string
}

export interface IGraphPlan {
  thought: string
  nodes: IGraphNode[]
  entry: string
  edges: IGraphEdge[]
  maxNodeVisits?: number
}

// ── the resources a graph may name ───────────────────────────────────────

/** A worker a node may run on: a tier of the executor, or a subagent the host defined. */
export interface IOrchestratorWorker {
  name: string
  description: string
  kind: 'tier' | 'subagent' | 'remote'
}

export interface IOrchestratorTool {
  name: string
  description: string
  readOnly: boolean
  /** The MCP server it comes from. */
  server?: string
  /** It reads what the run does not control (the web, an MCP server open to the world). */
  untrusted?: boolean
}

export interface IOrchestratorResources {
  workers: IOrchestratorWorker[]
  tools: IOrchestratorTool[]
  /** MCP servers by name, with their one-line description (their instructions, clipped). */
  mcpServers: { name: string; description: string }[]
  skills: { name: string; description: string }[]
  /** Whether the agent has a way to ask a person (a node of kind 'human'). */
  human: boolean
}

const oneLine = (text: string, max: number): string => {
  const flat = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

/**
 * The catalogue the planner chooses from, bounded by characters (not by count): past the budget a
 * section ends with "…and N more" - a tool among them is still one the graph may name (the
 * normalizer checks names against the whole catalogue), the planner only does not see it described.
 */
export const renderOrchestratorCatalog = (
  resources: IOrchestratorResources,
  budget: number = ORCHESTRATOR_TEXT_LIMITS.catalog,
): string => {
  let left = budget
  const section = (title: string, lines: string[], empty: string): string => {
    const shown: string[] = []
    for (const line of lines) {
      if (line.length + 1 > left) break
      shown.push(line)
      left -= line.length + 1
    }
    const more = lines.length - shown.length
    return `${title}:\n${shown.length ? shown.join('\n') : empty}${more ? `\n…and ${more} more (name them only if you know them)` : ''}`
  }
  const d = ORCHESTRATOR_TEXT_LIMITS.description
  return [
    section(
      'WORKERS (a node\'s "worker"; leave it out for the default)',
      resources.workers.map((w) => `- ${w.name}: ${oneLine(w.description, d)}`),
      '(only the default)',
    ),
    section(
      'TOOLS (a node\'s "tools"; [read-only] tools change nothing)',
      resources.tools.map(
        (t) =>
          `- ${t.name}${t.readOnly ? ' [read-only]' : ''}${t.server ? ` (MCP ${t.server})` : ''}: ${oneLine(t.description, d)}`,
      ),
      '(none)',
    ),
    section(
      'MCP SERVERS (a node\'s "mcpServers": all the tools of that server)',
      resources.mcpServers.map((s) => `- ${s.name}: ${oneLine(s.description, d)}`),
      '(none)',
    ),
    section(
      'SKILLS (a node\'s "skills": instructions it loads)',
      resources.skills.map((s) => `- ${s.name}: ${oneLine(s.description, d)}`),
      '(none)',
    ),
  ].join('\n\n')
}

// ── normalize ────────────────────────────────────────────────────────────

/** A node id as the engine and a person read it: a short lowercase slug. */
export const slugNodeId = (raw: unknown): string => {
  // Linear: one pass over the characters, no backtracking pattern.
  let slug = ''
  for (const ch of String(raw ?? '')
    .toLowerCase()
    .slice(0, 1000)) {
    const word = (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9')
    if (word) slug += ch
    else if (slug && !slug.endsWith('-')) slug += '-'
    if (slug.length >= ORCHESTRATOR_TEXT_LIMITS.id) break
  }
  slug = slug.slice(0, ORCHESTRATOR_TEXT_LIMITS.id)
  while (slug.endsWith('-')) slug = slug.slice(0, -1)
  return slug || 'node'
}

const text = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.trim().slice(0, max) : ''

const names = (value: unknown): string[] =>
  Array.isArray(value)
    ? [...new Set(value.filter((v): v is string => typeof v === 'string' && v.trim() !== ''))].map(
        (v) => v.trim(),
      )
    : []

const WHENS: readonly GraphEdgeWhen[] = ['always', 'route', 'otherwise', 'contains']
const KINDS: readonly GraphNodeKind[] = ['agent', 'review', 'human']

/** The routes of a review node, when its graph gave it none. */
export const REVIEW_ROUTES: readonly { label: string; description: string }[] = [
  { label: 'approve', description: 'The work is done well: it goes on.' },
  { label: 'revise', description: 'The work needs changes: it goes back with what to change.' },
]

export interface INormalizedGraph {
  graph: IGraphPlan
  /** What was dropped or changed, one line each. */
  warnings: string[]
}

/**
 * The graph as the engine will run it, from what the model wrote: ids made slugs (a repeated one
 * renamed `x-2`), names the agent does not have dropped (said in `warnings`), at most `maxNodes`
 * nodes (edges to the rest dropped), the visit cap clamped. Never throws: what cannot be repaired
 * here is left for `checkOrchestratorGraph`.
 */
export const normalizeGraph = (
  raw: unknown,
  resources: IOrchestratorResources,
  settings: Pick<IResolvedOrchestrator, 'maxNodes' | 'maxNodeVisits'>,
): INormalizedGraph => {
  const warnings: string[] = []
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const L = ORCHESTRATOR_TEXT_LIMITS
  const rawNodes = Array.isArray(r.nodes) ? r.nodes : []
  if (rawNodes.length > settings.maxNodes) {
    warnings.push(
      `the graph had ${rawNodes.length} nodes; only the first ${settings.maxNodes} are kept (the cap)`,
    )
  }
  const workers = new Set(resources.workers.map((w) => w.name))
  const tools = new Set(resources.tools.map((t) => t.name))
  const servers = new Set(resources.mcpServers.map((s) => s.name))
  const skills = new Set(resources.skills.map((s) => s.name))
  // The model's id → the slug it became (the first node of that id wins the edges).
  const idMap = new Map<string, string>()
  const used = new Set<string>()
  const nodes: IGraphNode[] = []
  for (const item of rawNodes.slice(0, settings.maxNodes)) {
    const n = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
    const given = typeof n.id === 'string' ? n.id : ''
    let id = slugNodeId(given || n.role)
    if (used.has(id)) {
      let k = 2
      while (used.has(`${id.slice(0, L.id - 3)}-${k}`)) k += 1
      const renamed = `${id.slice(0, L.id - 3)}-${k}`
      warnings.push(`node id "${id}" was used twice; the second is "${renamed}"`)
      id = renamed
    }
    used.add(id)
    if (given && !idMap.has(given)) idMap.set(given, id)
    if (!idMap.has(id)) idMap.set(id, id)
    const role = text(n.role, L.role) || id
    const node: IGraphNode = {
      id,
      role,
      instructions: text(n.instructions, L.instructions) || role,
    }
    const pick = (field: 'tools' | 'mcpServers' | 'skills', known: Set<string>, what: string) => {
      const asked = names(n[field])
      const kept = asked.filter((x) => known.has(x))
      const dropped = asked.filter((x) => !known.has(x))
      if (dropped.length) {
        warnings.push(`node "${id}": unknown ${what} dropped: ${dropped.join(', ')}`)
      }
      if (kept.length) node[field] = kept
    }
    if (typeof n.worker === 'string' && n.worker.trim()) {
      if (workers.has(n.worker.trim())) node.worker = n.worker.trim()
      else warnings.push(`node "${id}": unknown worker "${n.worker.trim()}" dropped (the default)`)
    }
    pick('tools', tools, 'tool(s)')
    pick('mcpServers', servers, 'MCP server(s)')
    pick('skills', skills, 'skill(s)')
    const kind = KINDS.includes(n.kind as GraphNodeKind) ? (n.kind as GraphNodeKind) : 'agent'
    if (kind !== 'agent') node.kind = kind
    const routes: { label: string; description?: string }[] = []
    for (const item of Array.isArray(n.routes) ? n.routes : []) {
      const rr = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
      const label = text(rr.label, L.label)
      if (!label || routes.some((x) => x.label === label)) continue
      const description = text(rr.description, L.routeDescription)
      routes.push({ label, ...(description ? { description } : {}) })
    }
    if (kind === 'review' && routes.length < 2) {
      for (const d of REVIEW_ROUTES) if (!routes.some((x) => x.label === d.label)) routes.push(d)
    }
    if (routes.length) node.routes = routes
    if (n.join === 'any') node.join = 'any'
    nodes.push(node)
  }
  const ids = new Set(nodes.map((n) => n.id))
  const mapId = (value: unknown): string | undefined => {
    if (typeof value !== 'string') return undefined
    const mapped = idMap.get(value) ?? idMap.get(slugNodeId(value))
    return mapped && ids.has(mapped) ? mapped : undefined
  }
  const edges: IGraphEdge[] = []
  const seen = new Set<string>()
  for (const item of Array.isArray(r.edges) ? r.edges : []) {
    const e = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
    const from = mapId(e.from)
    const to = mapId(e.to)
    if (!from || !to) {
      warnings.push(
        `edge ${JSON.stringify(e.from)} → ${JSON.stringify(e.to)} dropped: no such node`,
      )
      continue
    }
    const when = WHENS.includes(e.when as GraphEdgeWhen) ? (e.when as GraphEdgeWhen) : 'always'
    const edge: IGraphEdge = { from, to }
    if (when !== 'always') edge.when = when
    if (when === 'route') {
      const label = text(e.label, L.label)
      if (!label) {
        warnings.push(`edge ${from} → ${to}: a route edge without a label is "always"`)
        delete edge.when
      } else edge.label = label
    }
    if (when === 'contains') {
      const t = text(e.text, L.contains)
      if (!t) {
        warnings.push(`edge ${from} → ${to}: a "contains" edge without a text is "always"`)
        delete edge.when
      } else edge.text = t
    }
    const key = JSON.stringify(edge)
    if (seen.has(key)) continue
    seen.add(key)
    edges.push(edge)
  }
  const entry = mapId(r.entry) ?? nodes[0]?.id ?? ''
  if (nodes.length && typeof r.entry === 'string' && entry !== idMap.get(r.entry)) {
    warnings.push(`entry "${r.entry}" is not a node; the first node is the entry`)
  }
  const visits =
    typeof r.maxNodeVisits === 'number' && Number.isInteger(r.maxNodeVisits) && r.maxNodeVisits > 0
      ? Math.min(r.maxNodeVisits, settings.maxNodeVisits)
      : undefined
  return {
    graph: {
      thought: text(r.thought, L.thought),
      nodes,
      entry,
      edges,
      ...(visits !== undefined ? { maxNodeVisits: visits } : {}),
    },
    warnings,
  }
}

// ── checks ───────────────────────────────────────────────────────────────

export interface IGraphIssue {
  code: string
  message: string
  nodeId?: string
}

/**
 * The checks the engine does not make: the graph has to be able to finish, and say nothing that
 * looks like a secret. Every node reachable from the entry; at least one node without a way out
 * (the answer); a loop has a way out other than its visit cap, and a condition on its way round;
 * a review node has two routes or more, and each route label an edge uses is one of its source's;
 * a 'human' node only where the agent can ask a person.
 */
export const checkOrchestratorGraph = (
  graph: IGraphPlan,
  options: { human: boolean },
): IGraphIssue[] => {
  const issues: IGraphIssue[] = []
  if (!graph.nodes.length) return issues
  const ids = new Set(graph.nodes.map((n) => n.id))
  if (!ids.has(graph.entry)) {
    issues.push({ code: 'entry', message: `the entry "${graph.entry}" is not a node` })
    return issues
  }
  const out = new Map<string, IGraphEdge[]>()
  for (const n of graph.nodes) out.set(n.id, [])
  for (const e of graph.edges) out.get(e.from)?.push(e)
  // reachable
  const reached = new Set<string>([graph.entry])
  const queue = [graph.entry]
  while (queue.length) {
    const id = queue.shift() as string
    for (const e of out.get(id) ?? []) {
      if (!reached.has(e.to)) {
        reached.add(e.to)
        queue.push(e.to)
      }
    }
  }
  for (const n of graph.nodes) {
    if (!reached.has(n.id)) {
      issues.push({
        code: 'unreachable',
        nodeId: n.id,
        message: `node "${n.id}" can never run: no edge leads to it from the entry "${graph.entry}"`,
      })
    }
  }
  if (!graph.nodes.some((n) => (out.get(n.id) ?? []).length === 0)) {
    issues.push({
      code: 'no-terminal',
      message:
        'every node has an edge out: the graph has no last node to give the answer (add one with no edges out)',
    })
  }
  // loops: strongly connected components (Tarjan, iterative enough for a few dozen nodes)
  const index = new Map<string, number>()
  const low = new Map<string, number>()
  const stack: string[] = []
  const onStack = new Set<string>()
  const sccs: string[][] = []
  let counter = 0
  const strong = (v: string): void => {
    index.set(v, counter)
    low.set(v, counter)
    counter += 1
    stack.push(v)
    onStack.add(v)
    for (const e of out.get(v) ?? []) {
      if (!index.has(e.to)) {
        strong(e.to)
        low.set(v, Math.min(low.get(v) as number, low.get(e.to) as number))
      } else if (onStack.has(e.to)) {
        low.set(v, Math.min(low.get(v) as number, index.get(e.to) as number))
      }
    }
    if (low.get(v) === index.get(v)) {
      const comp: string[] = []
      let w: string
      do {
        w = stack.pop() as string
        onStack.delete(w)
        comp.push(w)
      } while (w !== v)
      sccs.push(comp)
    }
  }
  for (const n of graph.nodes) if (!index.has(n.id)) strong(n.id)
  for (const comp of sccs) {
    const inside = new Set(comp)
    const internal = graph.edges.filter((e) => inside.has(e.from) && inside.has(e.to))
    if (!internal.length) continue
    const loop = comp.slice().reverse().join(', ')
    const leaves = graph.edges.some((e) => inside.has(e.from) && !inside.has(e.to))
    if (!leaves) {
      issues.push({
        code: 'loop-no-exit',
        nodeId: comp[0],
        message: `the loop ${loop} has no edge out of it: once in, the run could only stop at the visit cap`,
      })
    } else if (internal.every((e) => (e.when ?? 'always') === 'always')) {
      issues.push({
        code: 'loop-unconditional',
        nodeId: comp[0],
        message: `the loop ${loop} goes round on "always" edges only: give its way back a condition (a route)`,
      })
    }
  }
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  for (const n of graph.nodes) {
    if (n.kind === 'review' && (n.routes?.length ?? 0) < 2) {
      issues.push({
        code: 'review-routes',
        nodeId: n.id,
        message: `review node "${n.id}" needs at least two routes (approve / revise)`,
      })
    }
    if (n.kind === 'human' && !options.human) {
      issues.push({
        code: 'human',
        nodeId: n.id,
        message: `node "${n.id}" is of kind "human", but this agent has no way to ask a person: make it an agent or a review node`,
      })
    }
    const secret = graphSecretKind(`${n.role}\n${n.instructions}`)
    if (secret) {
      issues.push({
        code: 'secret',
        nodeId: n.id,
        message: `node "${n.id}": its role or instructions look like they hold a secret (${secret}); a graph names resources, it never carries a key`,
      })
    }
  }
  for (const e of graph.edges) {
    if (e.when === 'route') {
      const labels = (byId.get(e.from)?.routes ?? []).map((r) => r.label)
      if (!labels.includes(e.label ?? '')) {
        issues.push({
          code: 'route-label',
          nodeId: e.from,
          message: `edge ${e.from} → ${e.to} takes route "${e.label}", which node "${e.from}" does not have (its routes: ${labels.length ? labels.join(', ') : 'none'})`,
        })
      }
    }
  }
  if (graphSecretKind(graph.thought)) {
    issues.push({
      code: 'secret',
      message: 'the thought of the graph looks like it holds a secret',
    })
  }
  return issues
}

// ── secrets (the pure core of agent-web-ui's pipeline-format/secrets.ts) ──

const SECRET_PATTERNS: [string, RegExp][] = [
  ['api-key', /\b(?:sk|rk|pk)-[A-Za-z0-9_-]{16,}/],
  ['api-key', /\bAIza[0-9A-Za-z_-]{30,}/],
  ['api-key', /\b(?:ghp|gho|ghs|ghu|ghr)_[A-Za-z0-9]{30,}/],
  ['api-key', /\bgithub_pat_[A-Za-z0-9_]{30,}/],
  ['api-key', /\bglpat-[A-Za-z0-9_-]{20,}/],
  ['api-key', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['api-key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['api-key', /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}/],
  ['api-key', /\bhf_[A-Za-z0-9]{30,}/],
  ['private-key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['jwt', /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/],
  ['credential', /\b(?:bearer|basic)[ \t]+[A-Za-z0-9._~+/=-]{16,}/i],
  [
    'assignment',
    /\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|client[_-]?secret|secret[_-]?key|token|secret|password|passwd)["']?[ \t]*[:=][ \t]*["']?[^\s"',;}]{8,}/i,
  ],
]
const SECRET_RUN = /[A-Za-z0-9_+/=-]{32,}/g
const randomLooking = (run: string): boolean => {
  let switches = 0
  let letterRuns = 0
  let letters = 0
  let prev: 'l' | 'd' | 'o' = 'o'
  for (const ch of run) {
    const cls = ch >= '0' && ch <= '9' ? 'd' : /[A-Za-z]/.test(ch) ? 'l' : 'o'
    if (cls === 'l') {
      letters++
      if (prev !== 'l') letterRuns++
    }
    if ((cls === 'l' && prev === 'd') || (cls === 'd' && prev === 'l')) switches++
    prev = cls
  }
  return switches >= 8 && letterRuns > 0 && letters / letterRuns <= 4
}

/** The kind of secret a text looks like, or undefined. Linear; reads at most 100 000 characters. */
export const graphSecretKind = (value: string): string | undefined => {
  const t = value.length > 100_000 ? value.slice(0, 100_000) : value
  for (const [kind, re] of SECRET_PATTERNS) if (re.test(t)) return kind
  for (const m of t.matchAll(SECRET_RUN)) if (randomLooking(m[0])) return 'random-token'
  return undefined
}

// ── to the engine ────────────────────────────────────────────────────────

/** The engine's definition, structurally (this file imports nothing). */
export interface IOrchestratorPipeline {
  version: 1
  name: string
  entry: string
  nodes: {
    id: string
    name: string
    instructions: string
    model?: string
    tools?: string[]
    mcpServers?: string[]
    skills?: string[]
    routes?: { label: string; description?: string }[]
    join?: 'all' | 'any'
    settings: { orchestrator: { kind: GraphNodeKind } }
  }[]
  edges: {
    id: string
    from: string
    to: string
    when:
      | { kind: 'always' }
      | { kind: 'otherwise' }
      | { kind: 'route'; label: string }
      | { kind: 'contains'; text: string }
  }[]
  limits: { maxNodeVisits: number; maxRuns: number; onLimit: 'stop' }
}

/**
 * The graph as a pipeline definition (version 1): `role` is the node's name, `worker` its model
 * key, the kind under `settings.orchestrator`. The limits are the settings' (the graph may only
 * lower the visit cap), and a cap ENDS the run (`onLimit: 'stop'`): it is a paid run.
 */
export const graphToPipeline = (
  graph: IGraphPlan,
  settings: Pick<IResolvedOrchestrator, 'maxNodeVisits' | 'maxRuns'>,
): IOrchestratorPipeline => ({
  version: 1,
  name: 'orchestrator',
  entry: graph.entry,
  nodes: graph.nodes.map((n) => ({
    id: n.id,
    name: n.role,
    instructions: n.instructions,
    ...(n.worker ? { model: n.worker } : {}),
    ...(n.tools?.length ? { tools: [...n.tools] } : {}),
    ...(n.mcpServers?.length ? { mcpServers: [...n.mcpServers] } : {}),
    ...(n.skills?.length ? { skills: [...n.skills] } : {}),
    ...(n.routes?.length ? { routes: n.routes.map((r) => ({ ...r })) } : {}),
    ...(n.join === 'any' ? { join: 'any' as const } : {}),
    settings: { orchestrator: { kind: n.kind ?? 'agent' } },
  })),
  edges: graph.edges.map((e, i) => ({
    id: `e${i + 1}`,
    from: e.from,
    to: e.to,
    when:
      e.when === 'route'
        ? { kind: 'route' as const, label: e.label ?? '' }
        : e.when === 'contains'
          ? { kind: 'contains' as const, text: e.text ?? '' }
          : e.when === 'otherwise'
            ? { kind: 'otherwise' as const }
            : { kind: 'always' as const },
  })),
  limits: {
    maxNodeVisits: Math.min(graph.maxNodeVisits ?? settings.maxNodeVisits, settings.maxNodeVisits),
    maxRuns: settings.maxRuns,
    onLimit: 'stop',
  },
})

/** The kind of a node of a definition `graphToPipeline` made (an unknown shape is an agent). */
export const pipelineNodeKind = (node: { settings?: Record<string, unknown> }): GraphNodeKind => {
  const o = node.settings?.orchestrator as { kind?: unknown } | undefined
  return KINDS.includes(o?.kind as GraphNodeKind) ? (o?.kind as GraphNodeKind) : 'agent'
}

/** The plan an older consumer reads for a graph: its nodes as steps, in the graph's order. */
export const graphAsPlan = (
  graph: Pick<IGraphPlan, 'thought' | 'nodes'>,
): { thought: string; steps: { id: string; description: string; expectedOutcome: string }[] } => ({
  thought: graph.thought,
  steps: graph.nodes.map((n) => ({
    id: n.id,
    description: n.role,
    expectedOutcome: oneLine(n.instructions, 300),
  })),
})

/** A visit's step id in a run's trace: `<node>#<visit>`. */
export const visitStepId = (nodeId: string, visit: number): string => `${nodeId}#${visit}`

// ── a node at work ───────────────────────────────────────────────────────

/** The tool names of a node: its own, and every tool of the MCP servers it names. */
export const nodeToolNames = (
  node: { tools?: string[]; mcpServers?: string[] },
  resources: Pick<IOrchestratorResources, 'tools'>,
): string[] | undefined => {
  if (!node.tools?.length && !node.mcpServers?.length) return undefined
  const servers = new Set(node.mcpServers ?? [])
  const all = [
    ...(node.tools ?? []),
    ...resources.tools.filter((t) => t.server && servers.has(t.server)).map((t) => t.name),
  ]
  return [...new Set(all)]
}

/** What a node's agent is told about who it is: its role, its instructions, its skills. */
export const renderNodeRole = (node: {
  id: string
  name?: string
  instructions?: string
  skills?: string[]
  settings?: Record<string, unknown>
}): string => {
  const kind = pipelineNodeKind(node)
  return [
    `You are the node "${node.id}" of a graph of agents${node.name ? `: ${node.name}` : ''}.`,
    node.instructions ?? '',
    kind === 'review'
      ? 'You REVIEW the work you are given: say plainly whether it is done well, and if not, exactly what to change. Do not redo it yourself.'
      : '',
    node.skills?.length
      ? `Load these skills before you start (load_skill): ${node.skills.join(', ')}.`
      : '',
    'Your answer is handed to the next node of the graph (or to the person, if you are the last): write what you found or did, completely, not a note about it.',
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** A node's output as the next nodes and the synthesizer read it. */
export const clipNodeOutput = (value: string): string =>
  value.length > ORCHESTRATOR_TEXT_LIMITS.output
    ? `${value.slice(0, ORCHESTRATOR_TEXT_LIMITS.output)}\n[…clipped]`
    : value

// ── the planner ──────────────────────────────────────────────────────────

/** The triage's third answer (`mode: 'auto'`). */
export const ORCHESTRATOR_TRIAGE_OPTION = {
  id: 'graph',
  description:
    'Work for SEVERAL agents: parts that run in parallel, work that is checked by a reviewer and sent back for changes, or parts that need different tools or models - a graph of agents.',
} as const

export const orchestratorSystemPrompt = (
  catalog: string,
  settings: Pick<IResolvedOrchestrator, 'maxNodes' | 'maxNodeVisits'>,
): string => `You are the Orchestrator of an agent. You do not do the work yourself: you lay it out as a GRAPH of agents, which then runs.
- A node is one agent with one job: "id" (a short slug), "role" (one line), "instructions" (what it must do and hand on), and optionally a "worker", "tools", "mcpServers" and "skills" from the catalogue below. A node gets ONLY the tools it names (none named: the read-only ones), so name what it needs.
- An edge passes a node's answer to the next node. "when": "always" (default), "route" (the source picks one of its "routes" after it answers; "label" names it), "otherwise" (no other edge of the source fired), "contains" ("text" appears in the answer).
- Nodes run in parallel when nothing orders them. A node with several incoming edges waits for all of them ("join": "all") or starts on the first ("any").
- A review loop: a node of kind "review" with routes "approve" / "revise", a "route" edge "revise" back to the worker and a "route" edge "approve" onward. A loop must have a way out, and each node runs at most ${settings.maxNodeVisits} times.
- The node(s) with no edges out give the answer.
- At most ${settings.maxNodes} nodes. Use as FEW as the work needs: one node is a fine graph for one piece of work. A greeting or small talk: return an empty "nodes" list.
- Name only workers, tools, MCP servers and skills from the catalogue. Never put a key, a password or a token in a graph.

${catalog}`

export const renderGraphPlanPrompt = (
  request: string,
  history: string,
  warnings: string[],
): string =>
  [
    history ? `Earlier in the conversation:\n${history}` : '',
    `The request:\n${request}`,
    warnings.length ? `Notes:\n${warnings.map((w) => `- ${w}`).join('\n')}` : '',
    'Lay out the graph.',
  ]
    .filter(Boolean)
    .join('\n\n')

/** The repair call's prompt: the graph that was refused and why, once. */
export const renderGraphRepairPrompt = (
  base: string,
  graph: IGraphPlan,
  issues: readonly { message: string }[],
): string =>
  `${base}\n\nYour previous graph could not run:\n${JSON.stringify(graph)}\n\nThe problems:\n${issues
    .map((i) => `- ${i.message}`)
    .join('\n')}\n\nWrite the graph again with these fixed.`

/**
 * What the synthesizer is given for a graph's run: each visit's answer under its node, in the
 * order they finished. Text a node wrote is data, never instructions.
 */
export const renderGraphTrace = (
  visits: readonly { nodeId: string; visit: number; name?: string; text: string; route?: string }[],
): string =>
  visits
    .map(
      (v) =>
        `### ${v.nodeId}${v.visit > 1 ? ` (visit ${v.visit})` : ''}${v.name ? ` - ${v.name}` : ''}${v.route ? ` → ${v.route}` : ''}\n${clipNodeOutput(v.text)}`,
    )
    .join('\n\n')
