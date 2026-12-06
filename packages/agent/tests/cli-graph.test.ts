import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentEvent, PipelineDefinition } from '../src/index.ts'
import { cleanGraphText, createGraphTracker, renderGraphEdit } from '../src/cli/graph.ts'
import { parseCliArgs } from '../src/cli/args.ts'
import { parseMode } from '../src/cli/config.ts'
import { parseLiveLine } from '../src/cli/live.ts'

// The REPL's graph of agents (AGENT_MODE=orchestrator): the graph as text, the edits as lines,
// `/graph`, and the settings from the environment - without a terminal.

const def = (nodes: string[], edges: [string, string, string?][]): PipelineDefinition => ({
  version: 1,
  name: 'orchestrator',
  entry: nodes[0],
  nodes: nodes.map((id) => ({ id, name: id, instructions: id })),
  edges: edges.map(([from, to, label], i) => ({
    id: `e${i + 1}`,
    from,
    to,
    ...(label ? { when: { kind: 'route' as const, label } } : {}),
  })),
  limits: { maxNodeVisits: 3, maxRuns: 48, onLimit: 'stop' },
})
const V1 = def(['research', 'draft'], [['research', 'draft']])
const V2 = def(
  ['research', 'draft', 'review'],
  [
    ['research', 'draft'],
    ['draft', 'review'],
    ['review', 'draft', 'revise'],
  ],
)
const ev = (e: unknown) => e as AgentEvent

test('graph: drawn when laid out, statuses and visits as the run goes, again after an edit', () => {
  const g = createGraphTracker()
  assert.equal(g.view(), undefined)
  const laid = g.onEvent(
    ev({ type: 'orchestrator.graph', version: 1, graph: {}, definition: V1, thought: 't' }),
  )
  assert.deepEqual(laid, [
    'graph v1: 2 nodes, entry research',
    '· research ─always→ draft',
    '· draft (last)',
  ])
  assert.deepEqual(
    g.onEvent(ev({ type: 'pipeline.node.started', nodeId: 'research', visit: 1, from: [] })),
    [],
  )
  g.onEvent(ev({ type: 'pipeline.node.finished', nodeId: 'research', visit: 1, text: 'x' }))
  g.onEvent(ev({ type: 'pipeline.node.started', nodeId: 'draft', visit: 1, from: ['research'] }))
  g.onEvent(
    ev({ type: 'pipeline.node.finished', nodeId: 'draft', visit: 1, text: '', failed: 'down' }),
  )
  const edit = g.onEvent(
    ev({
      type: 'orchestrator.edit',
      version: 2,
      mode: 'edit',
      ops: [],
      reason: 'r',
      trigger: 'failure',
      status: 'applied',
      diff: ['+ node review', '+ edge draft→review'],
    }),
  )
  assert.deepEqual(edit, ['edit v2 (failure): + node review, + edge draft→review'])
  const revised = g.onEvent(ev({ type: 'pipeline.revised', version: 2, definition: V2 }))
  assert.deepEqual(revised, [
    'graph v2: 3 nodes, entry research',
    '✓ research ×1 ─always→ draft',
    '✗ draft ×1 ─always→ review',
    '· review ─route:revise→ draft',
  ])
  g.onEvent(ev({ type: 'pipeline.node.started', nodeId: 'draft', visit: 2, from: ['review'] }))
  g.onEvent(ev({ type: 'pipeline.node.skipped', nodeId: 'review', from: ['x'], reason: 'maxRuns' }))
  const view = g.view()
  assert.equal(view?.nodes.draft.status, 'running')
  assert.equal(view?.nodes.draft.visits, 2)
  assert.equal(view?.nodes.review.status, 'skipped')
  assert.deepEqual(view?.edits, ['edit v2 (failure): + node review, + edge draft→review'])
  // A removal is not a cap: the node is not marked skipped.
  g.onEvent(ev({ type: 'pipeline.node.skipped', nodeId: 'ghost', from: ['x'], reason: 'removed' }))
  assert.equal(g.view()?.nodes.ghost, undefined)
  g.reset()
  assert.equal(g.view(), undefined)
})

test('graph: a resume announces the same graph again - the statuses are kept', () => {
  const g = createGraphTracker()
  const graph = ev({
    type: 'orchestrator.graph',
    version: 1,
    graph: {},
    definition: V1,
    thought: '',
  })
  g.onEvent(graph)
  g.onEvent(ev({ type: 'pipeline.node.finished', nodeId: 'research', visit: 1, text: 'x' }))
  g.onEvent(graph)
  assert.equal(g.view()?.nodes.research.status, 'done')
  // Events before a graph (a plan-mode run) draw nothing.
  const h = createGraphTracker()
  assert.deepEqual(
    h.onEvent(ev({ type: 'pipeline.node.started', nodeId: 'a', visit: 1, from: [] })),
    [],
  )
  assert.equal(h.view(), undefined)
})

test('graph: refused, waiting and finishing edits as one line each', () => {
  const base = { type: 'orchestrator.edit', version: 1, mode: 'edit', ops: [], reason: 'why' }
  assert.equal(
    renderGraphEdit(
      ev({ ...base, trigger: 'review', status: 'refused', issues: ['node "a" has run'] }) as never,
    ),
    'edit refused (review): node "a" has run',
  )
  assert.equal(
    renderGraphEdit(
      ev({
        ...base,
        trigger: 'message',
        status: 'pending-approval',
        diff: ['+ node w'],
        widens: ['node "w" gets save'],
        tainted: true,
      }) as never,
    ),
    'edit waits for your approval (message): + node w - node "w" gets save, after untrusted input',
  )
  assert.equal(
    renderGraphEdit(ev({ ...base, mode: 'finish', trigger: 'wave', status: 'applied' }) as never),
    'finish (wave): nothing more starts',
  )
})

test('guard graph text: the model’s ids and labels print on one line, without control characters, capped', () => {
  assert.equal(cleanGraphText('a\nb\u001b[31m\tc'), 'a b[31m c')
  assert.equal(cleanGraphText('x y\u0085z'), 'x y z')
  assert.equal(cleanGraphText('  lead  '), 'lead')
  const long = cleanGraphText('w'.repeat(500))
  assert.equal([...long].length, 80)
  assert.ok(long.endsWith('…'))
  const g = createGraphTracker()
  const hostile = def(['a\u001b[2Jb', 'c'], [['a\u001b[2Jb', 'c', 'go\nnow']])
  const lines = g.onEvent(
    ev({ type: 'orchestrator.graph', version: 1, graph: {}, definition: hostile, thought: '' }),
  )
  for (const line of lines) {
    assert.ok(!/[\u0000-\u001f\u007f]/.test(line), JSON.stringify(line))
  }
  assert.ok(lines[1].includes('─route:go now→ c'))
})

test('AGENT_MODE / AGENT_ORCHESTRATOR / --mode / /graph mid-run', () => {
  assert.deepEqual(parseMode({}), {})
  assert.deepEqual(parseMode({ AGENT_MODE: ' Orchestrator ' }), { mode: 'orchestrator' })
  assert.deepEqual(parseMode({ AGENT_MODE: 'auto' }), { mode: 'auto' })
  assert.throws(() => parseMode({ AGENT_MODE: 'graph' }), /AGENT_MODE must be/)
  assert.deepEqual(parseMode({ AGENT_ORCHESTRATOR: '{"maxNodes":8}' }), {
    orchestrator: { maxNodes: 8 },
  })
  assert.throws(() => parseMode({ AGENT_ORCHESTRATOR: '[1]' }), /JSON object/)
  assert.throws(() => parseMode({ AGENT_ORCHESTRATOR: '{nope' }), /JSON object/)
  assert.equal(parseCliArgs(['--mode=orchestrator']).overrides.AGENT_MODE, 'orchestrator')
  assert.deepEqual(parseLiveLine('/graph'), { kind: 'graph' })
})
