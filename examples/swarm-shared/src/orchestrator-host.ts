// The Orchestrator mode's worker side, the same on every platform: what a node of an orchestrated
// turn's graph may be and the agent it runs as, the plan recorded as version 1, a pause's edit
// decided and recorded as the next version, a visit checked against the record. The platform
// brings the I/O (its store of the recorded versions, the session agent's two calls, its own
// narrowing of a node's config); the rules are here, tested once (tests/orchestrator-host.test.ts)
// and mutation-checked. Types only from the core; no `node:*`.
//
// SECURITY BOUNDARY. A node's agent is built ONLY from the session agent's own config, narrowed by
// what the node names:
//
//   tools        - each one a native tool of the session agent's config, or `<server>__<tool>` of
//                  one of its MCP servers; nothing named = no tool at all; any other name refuses
//                  the node (the core's portable definition names every tool a node gets)
//   model        - nothing: the session's model; a tier name: that tier of the session's config
//                  (`standard` = its model, `light` / `strong` = `executorTiers`, refused when not
//                  configured); anything else refuses the node
//   skills, `mcpServers` left unfolded, a node of kind `human`, an id that cannot name a child:
//                  refused
//   instructions - the node's role, in the run's input (as the core's own graph runs it)
//   approvals    - the session's mode and rules; an "ask" is a denial (v1: no node waits for a
//                  person)
//
// And a node runs only if it is, byte for byte (canonicalJson), a node of a graph version RECORDED
// for its session and turn: what the core's planner or editor produced, checked and recorded - or
// nothing. A workflow's input, a step's parameters or a queue message cannot add a tool, a model or
// an instruction.
import type {
  GraphEditProposal,
  GraphPlanResult,
  IAgentConfig,
  IChooseModeOptions,
  IModeChoice,
  IGraphPlan,
  IPlanGraphOptions,
  IProposeGraphEditOptions,
  IUsage,
} from '@dudko.dev/agent'
import type {
  PipelineDefinition,
  PipelineNode,
  PipelineRevision,
} from '@dudko.dev/agent/pipeline-engine'
import { graphEditDecision } from './orchestrator-state.ts'
import type {
  IGraphReviseInput,
  IGraphReviseResult,
  ITurnModeChoice,
  OrchestratorPlan,
} from './session-types.ts'

export const MODEL_TIERS = ['light', 'standard', 'strong'] as const
export type ModelTier = (typeof MODEL_TIERS)[number]

// A node's id names its visits' children, streams and routes: no '.', no '/'.
export const GRAPH_NODE_ID = /^[A-Za-z0-9_-]{1,64}$/

// Why a node, a plan or an edit cannot run, or a pause names what is not on record. Never retried:
// every worker has the same config and the same record. The platform maps it to its own
// non-retryable failure.
export class GraphRefused extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GraphRefused'
  }
}

// JSON with the keys of every object sorted: two copies of the same node compare equal however
// their keys were written (a JSON store may reorder them).
export const graphCanonicalJson = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v as Record<string, unknown>)
            .sort()
            .map((k) => [k, (v as Record<string, unknown>)[k]]),
        )
      : v,
  )

const serverOf = (tool: string): string | undefined => {
  const at = tool.indexOf('__')
  return at > 0 ? tool.slice(0, at) : undefined
}

// The node's kind, as the core's graph writes it (`settings.orchestrator.kind`).
export const graphNodeKindOf = (node: PipelineNode): 'agent' | 'review' | 'human' => {
  const kind = (node.settings?.orchestrator as { kind?: unknown } | undefined)?.kind
  return kind === 'review' || kind === 'human' ? kind : 'agent'
}

type ConfigView = Pick<IAgentConfig, 'tools' | 'mcpServers' | 'executorTiers'>

// The checks of a node against the session agent's config; the problems, none = it may run.
export const orchestratedNodeProblems = (base: ConfigView, node: PipelineNode): string[] => {
  const problems: string[] = []
  const at = `node "${String(node.id)}"`
  if (typeof node.id !== 'string' || !GRAPH_NODE_ID.test(node.id)) {
    problems.push(`${at}: its id must match ${GRAPH_NODE_ID}`)
  }
  if (graphNodeKindOf(node) === 'human') {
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

// The problems of a whole definition, for the planner's and the editor's output: a graph with one
// is not recorded (the turn runs as an ordinary one; an edit is refused).
export const graphProblems = (base: ConfigView, definition: PipelineDefinition): string[] =>
  (definition.nodes ?? []).flatMap((node) => orchestratedNodeProblems(base, node))

// The tier's model over the session's config: a stage block's fields replace the top level's (a
// model object replaces the model).
const onTier = (base: IAgentConfig, tier: ModelTier): Partial<IAgentConfig> => {
  if (tier === 'standard') return {}
  const t = base.executorTiers?.[tier]
  if (!t) throw new GraphRefused(`the tier "${tier}" is not configured`)
  if (typeof t === 'object' && t !== null && 'specificationVersion' in t) return { model: t }
  const block = t as Exclude<typeof t, { specificationVersion: unknown }>
  return {
    ...(block.providerType ? { providerType: block.providerType } : {}),
    ...(block.baseURL ? { baseURL: block.baseURL } : {}),
    ...(block.apiKey ? { apiKey: block.apiKey } : {}),
    ...(block.model ? { model: block.model } : {}),
    ...(block.providerOptions ? { providerOptions: block.providerOptions } : {}),
  }
}

// A node's agent config: the session agent's, narrowed to what the node names (above). `narrow` is
// the platform's own narrowing of a pipeline node (its tools, its MCP servers, no subagents or
// pipelines), given the node without its model, instructions and settings and with its tools
// spelled out (none = none). Throws GraphRefused for a node that names anything the session's
// agent does not have.
export const orchestratedNodeConfig = (
  base: IAgentConfig,
  node: PipelineNode,
  narrow: (node: PipelineNode) => IAgentConfig,
): IAgentConfig => {
  const problems = orchestratedNodeProblems(base, node)
  if (problems.length) throw new GraphRefused(problems.join('; '))
  const { model: _model, instructions: _instructions, settings: _settings, ...rest } = node
  void [_model, _instructions, _settings]
  const narrowed = narrow({ ...rest, tools: [...(node.tools ?? [])] })
  const tier = MODEL_TIERS.find((t) => t === node.model)
  const { toolApproval: _approval, ...keepTiers } = narrowed
  const { executorTiers: _tiers, ...withoutTiers } = keepTiers
  void [_approval, _tiers]
  return {
    ...(tier && tier !== 'standard' ? withoutTiers : keepTiers),
    ...(tier ? onTier(base, tier) : {}),
    // v1: no node waits for a person - the session's mode and rules, and an ask is a denial.
    ...(base.toolApproval
      ? {
          toolApproval: {
            ...(base.toolApproval.mode ? { mode: base.toolApproval.mode } : {}),
            ...(base.toolApproval.rules ? { rules: base.toolApproval.rules } : {}),
          },
        }
      : {}),
  }
}

// The run's input of a visit: the node's role (as the core's graph runs a node), then the engine's
// rendered input.
export const orchestratedNodeInput = (node: PipelineNode, rendered: string): string =>
  [
    [
      `You are the node "${node.id}" of a graph of agents${node.name ? `: ${node.name}` : ''}.`,
      node.instructions ?? '',
      graphNodeKindOf(node) === 'review'
        ? 'You REVIEW the work you are given: say plainly whether it is done well, and if not, exactly what to change. Do not redo it yourself.'
        : '',
      'Your answer is handed to the next node of the graph (or to the person, if you are the last): write what you found or did, completely, not a note about it.',
    ]
      .filter(Boolean)
      .join('\n\n'),
    rendered,
  ].join('\n\n---\n\n')

// Whether `node` is, byte for byte (key order aside), a node of the recorded definition.
export const graphNodeMatches = (
  recorded: PipelineDefinition | undefined,
  node: PipelineNode,
): boolean => {
  if (!recorded || !Array.isArray(recorded.nodes)) return false
  const want = graphCanonicalJson(node)
  return recorded.nodes.some((n) => n.id === node.id && graphCanonicalJson(n) === want)
}

// --- the record ----------------------------------------------------------------------------------

// One recorded version of a turn's graph.
export interface IGraphVersion {
  version: number
  // The pause the edit was applied at (none for the planner's version 1).
  atWave?: number
  graph: IGraphPlan
  definition: PipelineDefinition
  revision?: PipelineRevision
}

// A platform's record of one turn's graph versions. `record` writes a version unless it is on
// record already and returns what IS on record (a second, different version under the same number
// is never written).
export interface ITurnGraphStore {
  version: (version: number) => Promise<IGraphVersion | undefined>
  record: (row: IGraphVersion) => Promise<IGraphVersion>
}

const zero = (): IUsage => ({ inputTokens: 0, outputTokens: 0, totalTokens: 0 })

// --- the mode (SESSION_MODE=auto) ---------------------------------------------------------------

// A platform's record of one turn's mode choice. `record` writes it unless one is on record and
// returns what IS on record (a second, different choice for the same turn is never written).
export interface ITurnModeStore {
  recorded: () => Promise<ITurnModeChoice | undefined>
  record: (choice: ITurnModeChoice) => Promise<ITurnModeChoice>
}

export interface IChooseTurnDeps {
  store: ITurnModeStore
  choose: (options: IChooseModeOptions) => Promise<IModeChoice>
  input: string
  history?: IChooseModeOptions['history']
  signal?: AbortSignal
}

const messageOf = (err: unknown): string => {
  const text = err instanceof Error ? err.message : String(err)
  return text.length > 300 ? `${text.slice(0, 300)}…` : text
}

// What is recorded of the core's answer: the mode, who decided and why, what it cost, and the
// decision model's event when it was asked.
export const turnModeOf = (choice: IModeChoice): ITurnModeChoice => {
  const decision = choice.events.find((e) => e.type === 'decision') as
    Record<string, unknown> | undefined
  return {
    mode: choice.mode === 'orchestrator' ? 'orchestrator' : 'plan',
    by: choice.by,
    reason: choice.reason,
    usage: choice.usage,
    ...(decision ? { decision: { ...decision } } : {}),
  }
}

// A record read back from a platform's store (a JSON column, a stream row): a choice only when it
// has the shape of one - anything else is "nothing on record" (and the turn asks).
export const isTurnModeChoice = (value: unknown): value is ITurnModeChoice => {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  return (
    (v.mode === 'plan' || v.mode === 'orchestrator') &&
    (v.by === 'decision-model' || v.by === 'model' || v.by === 'fallback') &&
    typeof v.reason === 'string' &&
    !!v.usage &&
    typeof v.usage === 'object'
  )
}

// SESSION_MODE=auto: the turn's mode, chosen once. A choice on record is returned as it is (a retry
// never asks again); otherwise the core's `chooseMode` (the decision model first when the session
// agent has one, then the language model, 'plan' when both fail) and the answer is RECORDED before
// it is returned - what runs is what is on record. Anything else that fails is the plan mode too,
// recorded as such; only a stop throws.
export const chooseTurnMode = async (d: IChooseTurnDeps): Promise<ITurnModeChoice> => {
  const on = await d.store.recorded()
  if (on) return on
  let choice: ITurnModeChoice
  try {
    choice = turnModeOf(
      await d.choose({
        input: d.input,
        ...(d.history ? { history: d.history } : {}),
        ...(d.signal ? { signal: d.signal } : {}),
      }),
    )
  } catch (err) {
    if (d.signal?.aborted) throw err
    choice = {
      mode: 'plan',
      by: 'fallback',
      reason: `could not choose: ${messageOf(err)}`,
      usage: zero(),
    }
  }
  return d.store.record(choice)
}

// --- the plan ------------------------------------------------------------------------------------

export interface IPlanTurnDeps {
  store: ITurnGraphStore
  base: ConfigView
  plan: (options: IPlanGraphOptions) => Promise<GraphPlanResult>
  input: string
  history: IPlanGraphOptions['history']
  signal?: AbortSignal
  // The plan's announcement for the session's stream (`orchestrator.graph` / `.fallback`).
  announce?: (event: { type: string } & Record<string, unknown>) => Promise<void>
}

// An orchestrated turn's plan: the core's planGraph (the model tiers as its only workers: every
// node runs as a child of the platform, never through a tool's execute). A graph is checked
// against the session agent's config and RECORDED as version 1; the definition returned is the
// recorded one, so what runs is what a node is checked against. A retry finds it recorded and
// returns it (no second plan). No graph (small talk, the core's fallback, a graph that names what
// the agent lacks): the turn runs as an ordinary one.
export const planOrchestratedTurn = async (d: IPlanTurnDeps): Promise<OrchestratorPlan> => {
  const recorded = await d.store.version(1)
  if (recorded) {
    return { kind: 'graph', version: 1, definition: recorded.definition, usage: zero() }
  }
  const plan = await d.plan({
    input: d.input,
    ...(d.history ? { history: d.history } : {}),
    ...(d.signal ? { signal: d.signal } : {}),
    workers: 'tiers',
  })
  if (plan.kind !== 'graph') {
    if (plan.kind === 'fallback') {
      await d.announce?.({
        type: 'orchestrator.fallback',
        reason: plan.reason,
        ...(plan.issues ? { issues: plan.issues } : {}),
      })
      return { kind: 'plain', reason: `no graph: ${plan.reason}`, usage: plan.usage }
    }
    return { kind: 'plain', reason: 'the request needs no graph', usage: plan.usage }
  }
  const problems = graphProblems(d.base, plan.definition)
  if (problems.length) {
    await d.announce?.({
      type: 'orchestrator.fallback',
      reason: 'the graph names what this swarm cannot run',
      issues: problems,
    })
    return { kind: 'plain', reason: `graph refused: ${problems.join('; ')}`, usage: plan.usage }
  }
  const stored = await d.store.record({
    version: 1,
    graph: plan.graph,
    definition: plan.definition,
  })
  await d.announce?.({
    type: 'orchestrator.graph',
    version: 1,
    graph: stored.graph,
    definition: stored.definition,
    thought: plan.thought,
  })
  return { kind: 'graph', version: 1, definition: stored.definition, usage: plan.usage }
}

// --- a pause -------------------------------------------------------------------------------------

export interface IReviseDeps {
  store: ITurnGraphStore
  base: ConfigView & Pick<IAgentConfig, 'toolApproval'>
  propose: (options: IProposeGraphEditOptions) => Promise<GraphEditProposal>
  input: IGraphReviseInput
  signal?: AbortSignal
}

// One pause between waves: the core's proposeGraphEdit on the RECORDED version the engine runs (the
// caller names a version, never a graph), with the edits applied so far counted from the record
// (`orchestrator.maxEdits` holds across pauses and retries). The swarm decides
// (graphEditDecision): an edit that widens what the graph does or follows untrusted input is
// applied under 'autopilot' only - refused under 'read-only' and, in v1, under the ask modes. An
// applied edit is checked against the session agent's config and recorded as the next version; a
// retry whose edit is on record already returns it. A version not on record, or not the latest,
// is refused (GraphRefused).
export const reviseOrchestratedGraph = async (d: IReviseDeps): Promise<IGraphReviseResult> => {
  const { input } = d
  const current = await d.store.version(input.version)
  if (!current) {
    throw new GraphRefused(`turn ${input.turn} has no graph version ${input.version} on record`)
  }
  const next = await d.store.version(input.version + 1)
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
        usage: zero(),
      }
    }
    throw new GraphRefused(
      `turn ${input.turn}: graph version ${input.version} is not the latest on record`,
    )
  }
  const proposal = await d.propose({
    request: input.request,
    graph: current.graph,
    version: current.version,
    edits: current.version - 1,
    view: { ...input.view, definition: current.definition },
    messages: input.messages,
    untrusted: input.untrusted,
    workers: 'tiers',
    ...(d.signal ? { signal: d.signal } : {}),
  })
  const base = { version: current.version, usage: proposal.usage }
  const events = proposal.events as unknown as IGraphReviseResult['events']
  if (proposal.decision === 'keep' || proposal.decision === 'refused') {
    return { decision: proposal.decision, ...base, events }
  }
  if (proposal.decision === 'finish') {
    return {
      decision: 'finish',
      ...base,
      revision: { finish: true, ...(proposal.reason ? { reason: proposal.reason } : {}) },
      events,
    }
  }
  const problems = graphProblems(d.base, proposal.definition)
  const verdict = problems.length
    ? { apply: false as const, reason: problems.join('; ') }
    : graphEditDecision(d.base.toolApproval?.mode, proposal)
  if (!verdict.apply) {
    return {
      decision: 'refused',
      ...base,
      events: [
        ...events.filter((e) => !(e.type === 'orchestrator.edit' && e.status === 'applied')),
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
  const stored = await d.store.record({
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
    events,
    usage: proposal.usage,
  }
}

// --- a visit -------------------------------------------------------------------------------------

// A visit's node, checked against the record and the session agent's config: its agent config, or
// GraphRefused. `recorded` is the version the visit names, as the platform's record has it for the
// visit's session and turn.
export const orchestratedVisitConfig = (
  recorded: IGraphVersion | undefined,
  version: number,
  node: PipelineNode,
  base: IAgentConfig,
  narrow: (node: PipelineNode) => IAgentConfig,
): IAgentConfig => {
  if (!graphNodeMatches(recorded?.definition, node)) {
    throw new GraphRefused(
      `node "${String(node?.id)}" is not a node of graph version ${version} as recorded for this session and turn`,
    )
  }
  return orchestratedNodeConfig(base, node, narrow)
}
