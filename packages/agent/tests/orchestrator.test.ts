import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  checkOrchestratorGraph,
  graphAsPlan,
  graphSecretKind,
  graphToPipeline,
  judgeNodeVisit,
  lastPassRoute,
  NODE_CUT_NOTE,
  NODE_PARTIAL_NOTE,
  orchestratorSystemPrompt,
  PARTIAL_ANSWER_MIN_CHARS,
  renderGraphFailure,
  renderNodeRole,
  nodeToolNames,
  normalizeGraph,
  ORCHESTRATOR_DEFAULTS,
  renderOrchestratorCatalog,
  resolveAgentMode,
  resolveOrchestrator,
  slugNodeId,
  type IGraphPlan,
  type IOrchestratorResources,
} from '../src/orchestrator-shared.ts'
import { validatePipeline, type PipelineDefinition } from '../src/pipeline-engine.ts'

// The Orchestrator mode's pure rules: a graph is model-written text, and everything here only
// narrows what the agent has. Each guard has a test (and was mutation-checked).

test('the shared file is the same in both packages, byte for byte', () => {
  const here = readFileSync(new URL('../src/orchestrator-shared.ts', import.meta.url), 'utf8')
  const web = readFileSync(
    new URL('../../agent-web/src/agent/orchestrator-shared.ts', import.meta.url),
    'utf8',
  )
  assert.equal(here, web)
})

const RES: IOrchestratorResources = {
  workers: [{ name: 'light', description: 'cheap', kind: 'tier' }],
  tools: [
    { name: 'lookup', description: 'Look up', readOnly: true },
    { name: 'save', description: 'Save', readOnly: false },
    { name: 'gh__issue', description: 'Issue', readOnly: true, server: 'gh' },
    { name: 'gh__pr', description: 'PR', readOnly: false, server: 'gh' },
  ],
  mcpServers: [{ name: 'gh', description: 'GitHub' }],
  skills: [{ name: 'style', description: 'House style' }],
  human: false,
}
const S = { maxNodes: 16, maxNodeVisits: 3 }

const node = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  role: id,
  instructions: `do ${id}`,
  ...extra,
})

test('normalize: ids become slugs, a repeated id is renamed, an edge names each by its own id', () => {
  const { graph, warnings } = normalizeGraph(
    {
      thought: 't',
      entry: 'Fetch Data',
      nodes: [node('Fetch Data'), node('fetch data'), node('')],
      edges: [{ from: 'Fetch Data', to: 'fetch data' }],
    },
    RES,
    S,
  )
  assert.deepEqual(
    graph.nodes.map((n) => n.id),
    ['fetch-data', 'fetch-data-2', 'node'],
  )
  assert.equal(graph.entry, 'fetch-data')
  assert.deepEqual(graph.edges, [{ from: 'fetch-data', to: 'fetch-data-2' }])
  assert.ok(warnings.some((w) => /used twice/.test(w)))
  assert.equal(slugNodeId('  ÜBER  ---  x  '), 'ber-x')
  assert.equal(slugNodeId('a'.repeat(80)).length, 40)
})

test('normalize: names the agent does not have are dropped, with a warning', () => {
  const { graph, warnings } = normalizeGraph(
    {
      thought: 't',
      entry: 'a',
      nodes: [
        node('a', {
          worker: 'gpt-9',
          tools: ['lookup', 'rm_rf'],
          mcpServers: ['gh', 'evil'],
          skills: ['style', 'nope'],
        }),
      ],
      edges: [],
    },
    RES,
    S,
  )
  const a = graph.nodes[0]
  assert.equal(a.worker, undefined)
  assert.deepEqual(a.tools, ['lookup'])
  assert.deepEqual(a.mcpServers, ['gh'])
  assert.deepEqual(a.skills, ['style'])
  for (const name of ['gpt-9', 'rm_rf', 'evil', 'nope']) {
    assert.ok(
      warnings.some((w) => w.includes(name)),
      name,
    )
  }
  // Keys a graph has no field for never pass.
  const { graph: g2 } = normalizeGraph(
    {
      thought: 't',
      entry: 'a',
      nodes: [{ ...node('a'), model: 'x', apiKey: 'k', approval: 'none' }],
      edges: [],
    },
    RES,
    S,
  )
  assert.deepEqual(Object.keys(g2.nodes[0]).sort(), ['id', 'instructions', 'role'])
})

test('normalize: at most maxNodes nodes - edges to the rest are dropped; visits clamped', () => {
  const nodes = Array.from({ length: 5 }, (_, i) => node(`n${i}`))
  const edges = [
    { from: 'n0', to: 'n1' },
    { from: 'n1', to: 'n4' },
  ]
  const { graph, warnings } = normalizeGraph(
    { thought: 't', entry: 'n0', nodes, edges, maxNodeVisits: 50 },
    RES,
    { maxNodes: 3, maxNodeVisits: 3 },
  )
  assert.equal(graph.nodes.length, 3)
  assert.deepEqual(graph.edges, [{ from: 'n0', to: 'n1' }])
  assert.equal(graph.maxNodeVisits, 3)
  assert.ok(warnings.some((w) => /only the first 3/.test(w)))
})

test('normalize: a review node gets approve / revise; odd edges are made plain', () => {
  const { graph } = normalizeGraph(
    {
      thought: 't',
      entry: 'w',
      nodes: [node('w'), node('r', { kind: 'review' })],
      edges: [
        { from: 'w', to: 'r', when: 'route' },
        { from: 'w', to: 'r', when: 'contains' },
        { from: 'w', to: 'r', when: 'weird' },
      ],
    },
    RES,
    S,
  )
  assert.deepEqual(
    graph.nodes[1].routes?.map((r) => r.label),
    ['approve', 'revise'],
  )
  // All three became plain edges, kept once.
  assert.deepEqual(graph.edges, [{ from: 'w', to: 'r' }])
})

const g = (nodes: IGraphPlan['nodes'], edges: IGraphPlan['edges'], entry = nodes[0].id) => ({
  thought: 't',
  entry,
  nodes,
  edges,
})
const codes = (graph: IGraphPlan, human = false) =>
  checkOrchestratorGraph(graph, { human }).map((i) => i.code)

test('check: a node no edge reaches from the entry', () => {
  assert.deepEqual(codes(g([node('a'), node('b')], [])), ['unreachable'])
  assert.deepEqual(codes(g([node('a'), node('b')], [{ from: 'a', to: 'b' }])), [])
})

test('check: a graph with no last node', () => {
  const graph = g(
    [node('a'), node('b', { routes: [{ label: 'x' }] })],
    [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'a', when: 'route', label: 'x' },
    ],
  )
  assert.ok(codes(graph).includes('no-terminal'))
})

test('check: a loop with no way out, and one that goes round on "always" only', () => {
  const noExit = g(
    [node('s'), node('a'), node('b', { routes: [{ label: 'x' }] }), node('end')],
    [
      { from: 's', to: 'a' },
      { from: 's', to: 'end' },
      { from: 'a', to: 'b' },
      { from: 'b', to: 'a', when: 'route', label: 'x' },
    ],
  )
  assert.deepEqual(codes(noExit), ['loop-no-exit'])
  const always = g(
    [node('a'), node('b'), node('end')],
    [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'a' },
      { from: 'b', to: 'end' },
    ],
  )
  assert.deepEqual(codes(always), ['loop-unconditional'])
  const fine = g(
    [node('a'), node('b', { routes: [{ label: 'revise' }, { label: 'ok' }] }), node('end')],
    [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'a', when: 'route', label: 'revise' },
      { from: 'b', to: 'end', when: 'route', label: 'ok' },
    ],
  )
  assert.deepEqual(codes(fine), [])
  // A node that loops on itself is a loop too.
  const self = g(
    [node('a', { routes: [{ label: 'again' }] }), node('end')],
    [
      { from: 'a', to: 'a' },
      { from: 'a', to: 'end' },
    ],
  )
  assert.deepEqual(codes(self), ['loop-unconditional'])
})

test('check: a review node needs two routes; a route edge names a route of its source', () => {
  assert.deepEqual(codes(g([node('r', { kind: 'review', routes: [{ label: 'ok' }] })], [])), [
    'review-routes',
  ])
  assert.deepEqual(
    codes(
      g(
        [node('a', { routes: [{ label: 'yes' }] }), node('b')],
        [{ from: 'a', to: 'b', when: 'route', label: 'no' }],
      ),
    ),
    ['route-label'],
  )
})

test('check: a human node only where the agent can ask a person', () => {
  const graph = g([node('h', { kind: 'human' })], [])
  assert.deepEqual(codes(graph), ['human'])
  assert.deepEqual(codes(graph, true), [])
})

test('check: a secret in a role, instructions or the thought is refused', () => {
  const key = 'sk-' + 'A1b2C3d4E5f6G7h8I9j0'
  assert.deepEqual(codes(g([node('a', { instructions: `use ${key}` })], [])), ['secret'])
  assert.deepEqual(codes(g([node('a', { role: `password=hunter22hunter` })], [])), ['secret'])
  assert.deepEqual(codes({ ...g([node('a')], []), thought: `token: ${key}` }), ['secret'])
  assert.equal(graphSecretKind('-----BEGIN RSA PRIVATE KEY-----'), 'private-key')
  assert.equal(graphSecretKind('Write chapter_12_section_3 of the report'), undefined)
})

test('to the engine: names, kinds, edge conditions, limits that stop the run', () => {
  const graph = g(
    [
      node('w'),
      node('r', { kind: 'review', routes: [{ label: 'ok' }, { label: 'no' }] }),
      node('e'),
    ],
    [
      { from: 'w', to: 'r' },
      { from: 'r', to: 'w', when: 'route', label: 'no' },
      { from: 'r', to: 'e', when: 'otherwise' },
      { from: 'r', to: 'e', when: 'contains', text: 'DONE' },
    ],
  )
  const def = graphToPipeline({ ...graph, maxNodeVisits: 9 }, { maxNodeVisits: 3, maxRuns: 48 })
  assert.deepEqual(def.limits, { maxNodeVisits: 3, maxRuns: 48, onLimit: 'stop' })
  assert.deepEqual(def.nodes[1].settings, { orchestrator: { kind: 'review' } })
  assert.deepEqual(
    def.edges.map((e) => e.when),
    [
      { kind: 'always' },
      { kind: 'route', label: 'no' },
      { kind: 'otherwise' },
      { kind: 'contains', text: 'DONE' },
    ],
  )
  assert.equal(validatePipeline(def as PipelineDefinition).ok, true)
  // A lower cap of the graph is kept.
  assert.equal(
    graphToPipeline({ ...graph, maxNodeVisits: 2 }, { maxNodeVisits: 3, maxRuns: 48 }).limits
      .maxNodeVisits,
    2,
  )
  assert.deepEqual(
    graphAsPlan(graph).steps.map((s) => s.id),
    ['w', 'r', 'e'],
  )
})

test('a node’s tools: its own and every tool of its MCP servers; none named = undefined', () => {
  assert.deepEqual(nodeToolNames({ tools: ['lookup'], mcpServers: ['gh'] }, RES), [
    'lookup',
    'gh__issue',
    'gh__pr',
  ])
  assert.equal(nodeToolNames({}, RES), undefined)
})

test('settings: defaults, bounds, and the mode', () => {
  assert.deepEqual(resolveOrchestrator(undefined), ORCHESTRATOR_DEFAULTS)
  assert.equal(ORCHESTRATOR_DEFAULTS.maxNodes, 16)
  assert.equal(ORCHESTRATOR_DEFAULTS.maxTotalNodes, 32)
  assert.equal(ORCHESTRATOR_DEFAULTS.maxEdits, 8)
  assert.equal(ORCHESTRATOR_DEFAULTS.maxNodeVisits, 3)
  assert.throws(() => resolveOrchestrator({ maxNodeVisits: 11 }), /<= 10/)
  assert.throws(() => resolveOrchestrator({ maxNodes: 0 }), />= 1/)
  assert.throws(() => resolveOrchestrator({ maxNodes: 20, maxTotalNodes: 10 }), /at least/)
  assert.throws(() => resolveOrchestrator({ nodeBudgetShare: 0 }), /above 0/)
  assert.throws(() => resolveOrchestrator({ defaultTools: 'every' as never }), /defaultTools/)
  assert.throws(() => resolveOrchestrator({ nodePlanning: 'yes' as never }), /nodePlanning/)
  assert.equal(resolveOrchestrator({ maxNodes: 40 }).maxTotalNodes, 40)
  assert.equal(resolveAgentMode(undefined), 'plan')
  assert.throws(() => resolveAgentMode('graph'), /mode must be/)
})

test('the catalogue is bounded by characters and says how many it left out', () => {
  const many: IOrchestratorResources = {
    ...RES,
    tools: Array.from({ length: 300 }, (_, i) => ({
      name: `tool_${i}`,
      description: 'x'.repeat(150),
      readOnly: true,
    })),
  }
  const text = renderOrchestratorCatalog(many, 4000)
  assert.ok(text.length < 4600)
  assert.match(text, /…and \d+ more/)
  assert.match(renderOrchestratorCatalog(RES), /- gh__pr \(MCP gh\): PR/)
  assert.match(renderOrchestratorCatalog(RES), /- lookup \[read-only\]/)
})

// ── the last pass of a review loop, a partial answer, a graph that did not finish ──

const REVIEW = {
  id: 'critic',
  routes: [{ label: 'approve' }, { label: 'revise' }],
  settings: { orchestrator: { kind: 'review' } },
}
const LOOP_EDGES = [
  { from: 'score', to: 'critic', when: { kind: 'always' } },
  { from: 'critic', to: 'score', when: { kind: 'route', label: 'revise' } },
  { from: 'critic', to: 'assemble', when: { kind: 'route', label: 'approve' } },
]

test('lastPassRoute: a reviewer on its last visit, or with the way back closed, goes on', () => {
  const at = (visit: number, closed: string[] = []) => ({
    visit,
    maxVisits: 3,
    closedRoutes: closed.map((label) => ({ label })),
  })
  // Not the last pass: the route stands.
  assert.equal(lastPassRoute(REVIEW, 'revise', at(2), LOOP_EDGES), undefined)
  assert.equal(lastPassRoute(REVIEW, undefined, at(2), LOOP_EDGES), undefined)
  // Its way on always stands.
  assert.equal(lastPassRoute(REVIEW, 'approve', at(3), LOOP_EDGES), undefined)
  // The last visit: "revise" (or no route) goes on to "approve".
  assert.equal(lastPassRoute(REVIEW, 'revise', at(3), LOOP_EDGES)?.route, 'approve')
  assert.match(lastPassRoute(REVIEW, undefined, at(3), LOOP_EDGES)?.reason ?? '', /no route/)
  // The way back closed (the builder used its visits): the same, on any visit.
  const closed = lastPassRoute(REVIEW, 'revise', at(2, ['revise']), LOOP_EDGES)
  assert.equal(closed?.route, 'approve')
  assert.match(closed?.reason ?? '', /way back is closed/)
  // Only a review node, and only with a way on.
  assert.equal(lastPassRoute({ ...REVIEW, settings: {} }, 'revise', at(3), LOOP_EDGES), undefined)
  assert.equal(
    lastPassRoute(REVIEW, 'revise', at(3), LOOP_EDGES.slice(0, 2)),
    undefined,
    'no edge on: nothing to go to',
  )
  // A route that does not lead back is not a way back, whatever its name.
  const twoWaysOn = [
    { from: 'critic', to: 'a', when: { kind: 'route', label: 'approve' } },
    { from: 'critic', to: 'b', when: { kind: 'route', label: 'revise' } },
  ]
  assert.equal(lastPassRoute(REVIEW, 'revise', at(3), twoWaysOn), undefined)
})

test('judgeNodeVisit: a [BLOCKER] of one sentence fails; a cut or substantive answer is partial', () => {
  const ok = judgeNodeVisit({ blocked: false, summary: 'x' }, 'the answer')
  assert.deepEqual(ok, { text: 'the answer' })
  const failed = judgeNodeVisit({ blocked: true, summary: 'the data is gone' }, 'the data is gone')
  assert.ok('error' in failed && /could not do its job: the data is gone/.test(failed.error))
  const long = `**Итог**\n${'| a | b |\n'.repeat(5)}`
  const partial = judgeNodeVisit({ blocked: true, summary: long }, long)
  assert.ok('text' in partial && partial.partial === 'blocked')
  assert.ok('text' in partial && partial.text.startsWith('**Итог**'))
  assert.ok('text' in partial && partial.text.endsWith(NODE_PARTIAL_NOTE))
  const big = 'x'.repeat(PARTIAL_ANSWER_MIN_CHARS)
  assert.equal(
    (judgeNodeVisit({ blocked: true, summary: big }, big) as { partial?: string }).partial,
    'blocked',
  )
  const cutSummary =
    "a short line\n[cut off: this step's output reached the output limit before it finished.]"
  const cut = judgeNodeVisit({ blocked: true, summary: cutSummary }, 'a short line')
  assert.ok('text' in cut && cut.partial === 'cut' && cut.text.endsWith(NODE_CUT_NOTE))
  // Nothing but the cut note: nothing to hand on.
  const empty = judgeNodeVisit(
    { blocked: true, summary: "[cut off: this step's output reached the output limit]" },
    '',
  )
  assert.ok('error' in empty)
})

test('renderGraphFailure: the node, its visit, the reason, and what never ran', () => {
  const definition = {
    nodes: [
      { id: 'score', name: 'Scores' },
      { id: 'assemble', name: 'Builds the table' },
      { id: 'collect' },
    ],
  }
  const cause = new Error('the node could not do its job: no data')
  const text = renderGraphFailure(definition, [{ nodeId: 'collect' }, { nodeId: 'score' }], {
    message: 'Pipeline node "score" failed (visit 3): the node could not do its job: no data',
    nodeId: 'score',
    visit: 3,
    cause,
  })
  assert.match(text, /THE GRAPH DID NOT FINISH/)
  assert.match(
    text,
    /Node "Scores" \(score\) failed on its visit 3: the node could not do its job: no data/,
  )
  assert.match(text, /Never run, so nothing they make was made: "Builds the table" \(assemble\)\./)
  assert.ok(!/collect/.test(text.split('\n')[2] ?? ''))
})

test('the planner is told: one node per item for parallel work; a reviewer, its last pass', () => {
  const system = orchestratorSystemPrompt('CATALOG', { maxNodes: 16, maxNodeVisits: 3 })
  assert.match(system, /ONE NODE PER ITEM/)
  assert.match(system, /Never one node that does the items one after another/)
  assert.match(system, /a reviewer's last visit approves with what is still open/)
  const role = renderNodeRole({ id: 'critic', settings: { orchestrator: { kind: 'review' } } })
  assert.match(role, /LAST visit/)
  assert.match(role, /Open \(not fixed in this run\)/)
  assert.ok(!/LAST visit/.test(renderNodeRole({ id: 'score' })))
})
