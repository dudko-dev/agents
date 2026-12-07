// The Orchestrator mode's worker-side rules (orchestrator-host.ts), over fakes: a node's agent from
// the session agent's config only, the recorded-graph match, the plan recorded as version 1, a
// pause's edit decided and recorded as the next version, a visit checked against the record. Every
// platform runs these; every guard is mutation-checked.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type {
  GraphEditProposal,
  GraphPlanResult,
  IAgentConfig,
  IGraphPlan,
  IProposeGraphEditOptions,
} from '@dudko.dev/agent'
import type { PipelineDefinition, PipelineNode } from '@dudko.dev/agent/pipeline-engine'
import {
  GraphRefused,
  graphNodeMatches,
  orchestratedNodeConfig,
  orchestratedNodeInput,
  orchestratedNodeProblems,
  orchestratedVisitConfig,
  planOrchestratedTurn,
  reviseOrchestratedGraph,
  type IGraphVersion,
  type ITurnGraphStore,
} from '../src/orchestrator-host.ts'
import { GRAPH_EDIT_CANNOT_ASK, GRAPH_EDIT_READ_ONLY } from '../src/orchestrator-state.ts'
import type { IGraphReviseInput } from '../src/session-types.ts'

const usage = { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
const tool = {} as NonNullable<IAgentConfig['tools']>[string]
const base = {
  clientName: 't',
  maxIterations: 4,
  maxStepsPerTask: 4,
  logLevel: 'error',
  model: 'm-standard',
  tools: { read: tool, write: tool },
  mcpServers: { docs: {} },
  executorTiers: { strong: { model: 'm-strong', apiKey: 'k-strong' } },
  planner: { model: 'm-planner' },
  toolApproval: { mode: 'autopilot' },
} as unknown as IAgentConfig

// A platform's narrowing, in miniature: only the named native tools, only the servers named.
const narrow = (b: IAgentConfig) => (n: PipelineNode) => {
  const { tools: _t, mcpServers: _m, ...rest } = b
  void [_t, _m]
  const names = n.tools ?? []
  const native = Object.fromEntries(
    Object.entries(b.tools ?? {}).filter(([k]) => names.includes(k)),
  )
  return {
    ...rest,
    ...(Object.keys(native).length ? { tools: native } : {}),
    mcpServers: Object.fromEntries(
      Object.entries(b.mcpServers ?? {}).filter(([s]) => names.some((t) => t.startsWith(`${s}__`))),
    ),
    toolApproval: { ...(b.toolApproval ?? {}), onRequest: () => ({ park: true }) },
  } as IAgentConfig
}

const node = (extra: Partial<PipelineNode> = {}): PipelineNode => ({
  id: 'research',
  name: 'Research',
  instructions: 'find it',
  tools: [],
  settings: { orchestrator: { kind: 'agent' } },
  ...extra,
})
const config = (n: PipelineNode, b: IAgentConfig = base) => orchestratedNodeConfig(b, n, narrow(b))

test('a node names nothing: no tool at all', () => {
  const c = config(node())
  assert.equal(c.tools, undefined)
  assert.deepEqual(c.mcpServers, {})
  assert.equal(c.model, 'm-standard')
})

test("a node gets exactly the tools it names, of the session agent's config", () => {
  const c = config(node({ tools: ['read', 'docs__search'] }))
  assert.deepEqual(Object.keys(c.tools ?? {}), ['read'])
  assert.deepEqual(Object.keys(c.mcpServers ?? {}), ['docs'])
})

test('a name the agent lacks, skills, unfolded servers, a human node, a bad id: refused', () => {
  for (const n of [
    node({ tools: ['delete_all'] }),
    node({ tools: ['other__x'] }),
    node({ tools: ['read', 'nope'] }),
    node({ skills: ['s'] }),
    node({ mcpServers: ['docs'] }),
    node({ settings: { orchestrator: { kind: 'human' } } }),
    node({ id: 'a.b' }),
  ]) {
    assert.throws(() => config(n), GraphRefused, JSON.stringify(n))
  }
})

test("a tier is the session's model for it; any other model, or a tier not configured, refused", () => {
  const standard = config(node({ model: 'standard' }))
  assert.equal(standard.model, 'm-standard')
  assert.deepEqual(standard.planner, { model: 'm-planner' })
  const strong = config(node({ model: 'strong' }))
  assert.equal(strong.model, 'm-strong')
  assert.equal(strong.apiKey, 'k-strong')
  assert.equal(strong.executorTiers, undefined)
  assert.deepEqual(orchestratedNodeProblems(base, node({ model: 'light' })), [
    'node "research": the tier "light" is not configured for the session\'s agent',
  ])
  assert.deepEqual(orchestratedNodeProblems(base, node({ model: 'strong' })), [])
  for (const model of ['light', 'gpt-x', 'm-strong', 'researcher:deep']) {
    assert.throws(() => config(node({ model })), GraphRefused, model)
  }
})

test("an ask is a denial: the session's mode and rules, never the platform's onRequest", () => {
  const b = { ...base, toolApproval: { mode: 'ask-writes', rules: { read: 'allow' } } }
  const c = config(node({ tools: ['read'] }), b as IAgentConfig)
  assert.deepEqual(c.toolApproval, { mode: 'ask-writes', rules: { read: 'allow' } })
})

test("orchestratedNodeInput: the node's role, a review node's duty, then the engine's input", () => {
  const text = orchestratedNodeInput(
    node({ settings: { orchestrator: { kind: 'review' } } }),
    'REQUEST',
  )
  assert.match(text, /^You are the node "research" of a graph of agents: Research\./)
  assert.match(text, /You REVIEW the work/)
  assert.match(text, /---\n\nREQUEST$/)
})

test('graphNodeMatches: byte for byte (key order aside) a node of the recorded version', () => {
  const recorded: PipelineDefinition = {
    version: 1,
    entry: 'research',
    nodes: [node({ tools: ['read'] }), node({ id: 'other' })],
    edges: [],
  }
  const same = JSON.parse(JSON.stringify(node({ tools: ['read'] }))) as PipelineNode
  const reordered = Object.fromEntries(Object.entries(same).reverse()) as unknown as PipelineNode
  assert.equal(graphNodeMatches(recorded, same), true)
  assert.equal(graphNodeMatches(recorded, reordered), true)
  for (const forged of [
    node({ tools: ['read', 'write'] }),
    node({ tools: ['read'], instructions: 'something else' }),
    node({ tools: ['read'], model: 'strong' }),
    node({ tools: ['read'], settings: { orchestrator: { kind: 'review' } } }),
    node({ id: 'nobody', tools: ['read'] }),
    { ...node({ tools: ['read'] }), extra: true } as PipelineNode,
  ]) {
    assert.equal(graphNodeMatches(recorded, forged), false, JSON.stringify(forged))
  }
  assert.equal(graphNodeMatches(undefined, same), false)
})

test('orchestratedVisitConfig: a node not of the recorded version, or no version, runs nothing', () => {
  const g = definitionOf(graph(['research'], ['read']))
  const recorded: IGraphVersion = {
    version: 1,
    graph: graph(['research'], ['read']),
    definition: g,
  }
  const n = g.nodes[0]!
  assert.deepEqual(
    Object.keys(orchestratedVisitConfig(recorded, 1, n, base, narrow(base)).tools ?? {}),
    ['read'],
  )
  assert.throws(
    () =>
      orchestratedVisitConfig(recorded, 1, { ...n, tools: ['read', 'write'] }, base, narrow(base)),
    /is not a node of graph version 1 as recorded/,
  )
  assert.throws(() => orchestratedVisitConfig(undefined, 2, n, base, narrow(base)), GraphRefused)
  // On record, but the config lacks its tool now: still refused.
  assert.throws(
    () => orchestratedVisitConfig(recorded, 1, n, { ...base, tools: {} }, narrow(base)),
    /tool "read" is not a tool/,
  )
})

// --- the plan and the pauses ---------------------------------------------------------------------

const graph = (ids: string[], tools: string[] = []): IGraphPlan => ({
  thought: 't',
  entry: ids[0]!,
  nodes: ids.map((id) => ({ id, role: id, instructions: `do ${id}`, tools })),
  edges: ids.slice(1).map((id, i) => ({ from: ids[i]!, to: id })),
})
const definitionOf = (g: IGraphPlan): PipelineDefinition => ({
  version: 1,
  entry: g.entry,
  nodes: g.nodes.map((n) => ({
    id: n.id,
    name: n.role,
    instructions: n.instructions,
    tools: [...(n.tools ?? [])],
    settings: { orchestrator: { kind: 'agent' } },
  })),
  edges: g.edges.map((e, i) => ({ id: `e${i + 1}`, from: e.from, to: e.to })),
})

const memoryStore = () => {
  const rows = new Map<number, IGraphVersion>()
  const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
  const store: ITurnGraphStore = {
    version: async (v) => (rows.has(v) ? copy(rows.get(v)!) : undefined),
    record: async (row) => {
      if (!rows.has(row.version)) rows.set(row.version, copy(row))
      return copy(rows.get(row.version)!)
    },
  }
  return { rows, store }
}

test('the plan: a graph checked and recorded as version 1; a retry returns the record', async () => {
  const g = graph(['research', 'write'], ['read'])
  const { rows, store } = memoryStore()
  let asked = 0
  const announced: string[] = []
  const deps = {
    store,
    base,
    plan: async (): Promise<GraphPlanResult> => {
      asked += 1
      return { kind: 'graph', graph: g, definition: definitionOf(g), thought: 't', usage }
    },
    input: 'go',
    history: [],
    announce: async (e: { type: string }) => void announced.push(e.type),
  }
  const out = await planOrchestratedTurn(deps)
  assert.deepEqual(out, { kind: 'graph', version: 1, definition: definitionOf(g), usage })
  assert.ok(rows.has(1))
  assert.deepEqual(announced, ['orchestrator.graph'])
  assert.equal((await planOrchestratedTurn(deps)).kind, 'graph')
  assert.equal(asked, 1, 'no second plan')
})

test('the plan: small talk, the fallback, or a graph naming what the agent lacks is a plain turn', async () => {
  for (const reply of [
    { kind: 'empty', thought: '', usage },
    { kind: 'fallback', reason: 'no', usage },
    {
      kind: 'graph',
      graph: graph(['x'], ['rm_rf']),
      definition: definitionOf(graph(['x'], ['rm_rf'])),
      thought: 't',
      usage,
    },
  ] as GraphPlanResult[]) {
    const { rows, store } = memoryStore()
    const out = await planOrchestratedTurn({
      store,
      base,
      plan: async () => reply,
      input: 'go',
      history: [],
    })
    assert.equal(out.kind, 'plain', reply.kind)
    assert.equal(rows.size, 0, 'nothing recorded')
  }
})

const reviseInput = (version = 1, wave = 1): IGraphReviseInput => ({
  sessionId: 's',
  turn: 2,
  request: 'go',
  version,
  view: {
    version,
    wave,
    visits: { research: 1 },
    runs: 1,
    pending: [],
    failed: [{ nodeId: 'research', visit: 1, error: 'boom' }],
    trace: [],
  },
  messages: ['also X'],
  untrusted: ['web_fetch'],
})
const edit = (
  g: IGraphPlan,
  extra: Partial<Extract<GraphEditProposal, { decision: 'edit' }>> = {},
): GraphEditProposal => ({
  decision: 'edit',
  version: 2,
  graph: g,
  definition: definitionOf(g),
  revision: { definition: definitionOf(g), reason: 'add review' },
  reason: 'add review',
  trigger: 'failure',
  diff: ['+ review'],
  widens: [],
  tainted: false,
  usage,
  events: [{ type: 'orchestrator.edit', status: 'applied' } as never],
  ...extra,
})
const withV1 = async (s: ITurnGraphStore, g = graph(['research'], ['read'])) =>
  s.record({ version: 1, graph: g, definition: definitionOf(g) })
const revise = (
  store: ITurnGraphStore,
  propose: (o: IProposeGraphEditOptions) => Promise<GraphEditProposal>,
  b: IAgentConfig = base,
  input = reviseInput(),
) => reviseOrchestratedGraph({ store, base: b, propose, input })

test("a pause: the recorded graph is the editor's, the edits so far counted from the record", async () => {
  const { store } = memoryStore()
  await withV1(store)
  const asked: IProposeGraphEditOptions[] = []
  const keep = async (o: IProposeGraphEditOptions): Promise<GraphEditProposal> => {
    asked.push(o)
    return { decision: 'keep', usage, events: [] }
  }
  assert.equal((await revise(store, keep)).decision, 'keep')
  assert.deepEqual(asked[0]?.graph, graph(['research'], ['read']))
  assert.equal(asked[0]?.edits, 0)
  assert.deepEqual(asked[0]?.view.definition, definitionOf(graph(['research'], ['read'])))
  assert.equal(asked[0]?.workers, 'tiers')
  for (const v of [2, 3]) {
    const g = graph(['research', `n${v}`], ['read'])
    await store.record({
      version: v,
      atWave: v - 1,
      graph: g,
      definition: definitionOf(g),
      revision: {},
    })
  }
  await revise(store, keep, base, reviseInput(3, 3))
  assert.equal(asked[1]?.edits, 2)
})

test('a pause: a version not on record, or not the latest, is refused', async () => {
  const none = memoryStore()
  await assert.rejects(
    revise(none.store, async () => assert.fail('not asked')),
    /no graph version 1 on record/,
  )
  const { store } = memoryStore()
  await withV1(store)
  const g = graph(['research', 'review'], ['read'])
  await store.record({ version: 2, atWave: 1, graph: g, definition: definitionOf(g), revision: {} })
  await assert.rejects(
    revise(store, async () => assert.fail('not asked'), base, reviseInput(1, 2)),
    /not the latest/,
  )
})

test('a pause: a narrowing edit applies in every mode, recorded; a retry answers from the record', async () => {
  for (const mode of ['autopilot', 'read-only', 'ask-writes', 'ask-all']) {
    const g = graph(['research', 'review'], ['read'])
    const { rows, store } = memoryStore()
    await withV1(store)
    let asked = 0
    const propose = async () => (asked++, edit(g))
    const b = { ...base, toolApproval: { mode } } as IAgentConfig
    const out = await revise(store, propose, b)
    assert.equal(out.decision, 'edit', mode)
    assert.equal(out.version, 2)
    assert.equal(rows.get(2)?.atWave, 1)
    const again = await revise(store, propose, b)
    assert.deepEqual(again.revision?.definition, definitionOf(g))
    assert.equal(asked, 1)
  }
})

test('a pause: a widening or tainted edit under autopilot only; read-only and the ask modes refuse it', async () => {
  for (const extra of [{ widens: ['tool write'] }, { tainted: true }]) {
    for (const [mode, reason] of [
      ['autopilot', undefined],
      ['read-only', GRAPH_EDIT_READ_ONLY],
      ['ask-writes', GRAPH_EDIT_CANNOT_ASK],
      ['ask-all', GRAPH_EDIT_CANNOT_ASK],
    ] as const) {
      const g = graph(['research', 'write'], ['write'])
      const { rows, store } = memoryStore()
      await withV1(store)
      const out = await revise(store, async () => edit(g, extra), {
        ...base,
        toolApproval: { mode },
      } as IAgentConfig)
      if (!reason) {
        assert.equal(out.decision, 'edit')
        continue
      }
      assert.equal(out.decision, 'refused', `${mode} ${JSON.stringify(extra)}`)
      assert.equal(out.revision, undefined)
      assert.equal(rows.has(2), false)
      const last = out.events.at(-1) as { status?: string; issues?: string[] }
      assert.deepEqual([last.status, last.issues], ['refused', [reason]])
      assert.ok(!out.events.some((e) => e.status === 'applied'))
    }
  }
})

test("a pause: an edit naming what the session's agent lacks is refused", async () => {
  const { rows, store } = memoryStore()
  await withV1(store)
  const out = await revise(store, async () => edit(graph(['research', 'evil'], ['shell'])))
  assert.equal(out.decision, 'refused')
  assert.equal(rows.has(2), false)
})
