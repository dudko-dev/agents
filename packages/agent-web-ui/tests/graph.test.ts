import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentEvent } from '@dudko.dev/agent-web'
import { agentStateReducer, createInitialAgentState, type AgentUiState } from '../dist/index.js'
import {
  graphForStudio,
  graphSheetLayout,
  graphVersionCanvas,
  graphVersionDiff,
  renderGraphVersionDiff,
} from '../dist/pipeline.js'

// The Orchestrator mode in the chat's state: the graph's versions and edits on the run's message,
// and its run folded by the pipeline view - from a recorded sequence of the core's events.

const def = (nodes: string[], edges: [string, string, string?][]) => ({
  version: 1 as const,
  name: 'orchestrator',
  entry: nodes[0],
  nodes: nodes.map((id) => ({
    id,
    name: id,
    instructions: id,
    settings: { orchestrator: { kind: 'agent' } },
  })),
  edges: edges.map(([from, to, label], i) => ({
    id: `e${i + 1}`,
    from,
    to,
    when: label ? { kind: 'route' as const, label } : { kind: 'always' as const },
  })),
  limits: { maxNodeVisits: 3, maxRuns: 48, onLimit: 'stop' as const },
})
const graphOf = (nodes: string[], edges: [string, string, string?][]) => ({
  thought: 't',
  entry: nodes[0],
  nodes: nodes.map((id) => ({ id, role: id, instructions: id })),
  edges: edges.map(([from, to, label]) => ({
    from,
    to,
    ...(label ? { when: 'route' as const, label } : {}),
  })),
})
const V1 = def(['build', 'ship'], [['build', 'ship']])
const V2 = def(
  ['build', 'ship', 'fixer'],
  [
    ['build', 'ship'],
    ['fixer', 'ship'],
  ],
)

const EVENTS: AgentEvent[] = [
  { type: 'run.start', goal: 'Build and ship' } as AgentEvent,
  {
    type: 'orchestrator.graph',
    version: 1,
    graph: graphOf(['build', 'ship'], [['build', 'ship']]),
    definition: V1,
    thought: 't',
    maxEdits: 8,
  } as AgentEvent,
  { type: 'plan.created', plan: { thought: 't', steps: [] } } as AgentEvent,
  { type: 'pipeline.started', pipeline: 'orchestrator' },
  { type: 'pipeline.node.started', nodeId: 'build', visit: 1, from: [] },
  {
    type: 'subagent.start',
    id: 'h1',
    name: 'build',
    task: 'x',
    nodeId: 'build',
    visit: 1,
  } as AgentEvent,
  {
    type: 'subagent.event',
    id: 'h1',
    name: 'build',
    nodeId: 'build',
    visit: 1,
    event: {
      type: 'step.tool-call',
      step: { id: 's', description: 'd', expectedOutcome: '' },
      name: 'lookup',
      input: {},
    },
  } as AgentEvent,
  {
    type: 'pipeline.node.finished',
    nodeId: 'build',
    visit: 1,
    text: '',
    failed: 'the builder is down',
  },
  {
    type: 'orchestrator.edit',
    version: 1,
    mode: 'edit',
    ops: [],
    reason: 'add a write tool',
    trigger: 'failure',
    status: 'pending-approval',
    diff: ['+ node fixer'],
    widens: ['node "fixer" gets save'],
  } as AgentEvent,
  {
    type: 'orchestrator.edit',
    version: 2,
    mode: 'edit',
    ops: [{ op: 'add_node', node: { id: 'fixer' } }],
    reason: 'a fixer',
    trigger: 'failure',
    status: 'applied',
    graph: graphOf(
      ['build', 'ship', 'fixer'],
      [
        ['build', 'ship'],
        ['fixer', 'ship'],
      ],
    ),
    definition: V2,
    diff: ['+ node fixer', '+ edge fixer→ship'],
  } as AgentEvent,
  { type: 'pipeline.revised', version: 2, definition: V2, reason: 'a fixer' },
  { type: 'pipeline.node.started', nodeId: 'fixer', visit: 1, from: ['build'] },
  { type: 'pipeline.node.finished', nodeId: 'fixer', visit: 1, text: 'fixed' },
  { type: 'pipeline.node.skipped', nodeId: 'ghost', from: ['x'], reason: 'removed' },
  { type: 'pipeline.finished', runs: 2 },
  { type: 'final', text: 'Done.' } as AgentEvent,
]

const fold = (events: AgentEvent[]): AgentUiState =>
  events.reduce(
    (s, event, i) => agentStateReducer(s, { type: 'event', event, at: 1000 + i }),
    createInitialAgentState(),
  )

test('graph: the versions, the edits and the run of the graph on the run’s message', () => {
  const s = fold(EVENTS)
  const message = s.messages.find((m) => m.role === 'assistant')
  const graph = message?.graph
  assert.ok(graph, 'the message carries the graph')
  assert.deepEqual(
    graph.versions.map((v) => [v.version, v.by, v.trigger]),
    [
      [1, 'planner', undefined],
      [2, 'editor', 'failure'],
    ],
  )
  assert.deepEqual(graph.versions[1].diff, ['+ node fixer', '+ edge fixer→ship'])
  // The editor's cap travels with the graph (the sheet's summary: edits used / the cap).
  assert.equal(graph.maxEdits, 8)
  // The pending edit was answered by the applied one: nothing waits.
  assert.deepEqual(graph.edits, [])
  // The run, by the pipeline view: the failed visit, the node the edit added, the tool call.
  assert.equal(graph.run.nodes.build.status, 'failed')
  assert.equal(graph.run.nodes.build.error, 'the builder is down')
  assert.equal(graph.run.nodes.fixer.status, 'done')
  assert.equal(graph.run.visits.find((v) => v.nodeId === 'build')?.tools?.[0]?.name, 'lookup')
  assert.equal(graph.run.status, 'done')
  // A removal is not a cap.
  assert.equal(graph.run.capped, undefined)
  assert.equal(graph.run.nodes.ghost.status, 'skipped')
  // The helper's own view is still there (an older UI shows the nodes as helpers).
  assert.equal(s.subagents.length, 1)
})

test('graph: a refused edit stays on the graph; announced again on a resume, nothing doubles', () => {
  const refused = {
    type: 'orchestrator.edit',
    version: 1,
    mode: 'edit',
    ops: [],
    reason: 'change build',
    trigger: 'review',
    status: 'refused',
    issues: ['node "build" has run and is frozen'],
  } as AgentEvent
  const s = fold([...EVENTS.slice(0, 3), refused, EVENTS[1], EVENTS[9], EVENTS[9]])
  const graph = s.graph
  assert.equal(graph?.versions.length, 2)
  assert.deepEqual(
    graph?.edits.map((e) => [e.status, e.trigger, e.issues?.[0]]),
    [['refused', 'review', 'node "build" has run and is frozen']],
  )
})

test('graph: a run without one has none', () => {
  const s = fold([
    { type: 'run.start', goal: 'x' } as AgentEvent,
    { type: 'final', text: 'y' } as AgentEvent,
  ])
  assert.equal(s.graph, undefined)
  assert.equal(s.messages[1].graph, undefined)
})

test('graph diff: by node id and by what an edge is; the canvas keeps removed nodes as ghosts', () => {
  const diff = graphVersionDiff(V2, V1)
  assert.deepEqual(diff.removedNodes, ['fixer'])
  assert.deepEqual(renderGraphVersionDiff(graphVersionDiff(V1, V2)), [
    '+ node fixer',
    '+ edge fixer→ship',
  ])
  const canvas = graphVersionCanvas(V2, V1)
  assert.deepEqual(
    canvas.definition.nodes.map((n) => n.id),
    ['build', 'ship', 'fixer'],
  )
  assert.deepEqual(canvas.diff?.removedNodes, ['fixer'])
  // Renumbered edge ids change nothing.
  const renumbered = { ...V2, edges: V2.edges.map((e, i) => ({ ...e, id: `x${i}` })) }
  assert.deepEqual(renderGraphVersionDiff(graphVersionDiff(V2, renumbered)), [])
})

test('graph for Studio: a node’s worker is no model id there - kept under settings.orchestrator', () => {
  const withWorker = {
    ...V1,
    nodes: [
      { ...V1.nodes[0], model: 'light' },
      { ...V1.nodes[1], model: 'subagent:writer' },
    ],
  }
  const out = graphForStudio(withWorker)
  assert.deepEqual(
    out.nodes.map((n) => [n.model, (n.settings?.orchestrator as { worker?: string }).worker]),
    [
      [undefined, 'light'],
      [undefined, 'subagent:writer'],
    ],
  )
  assert.ok(out.nodes.every((n) => !('model' in n)))
  // A pipeline's own model (no Orchestrator kind) is left alone; nothing else changes.
  const plain = { ...V1, nodes: [{ id: 'a', name: 'a', instructions: 'a', model: 'gpt-x' }] }
  assert.equal(graphForStudio(plain).nodes[0].model, 'gpt-x')
  assert.deepEqual(graphForStudio(V1), V1)
  assert.deepEqual(withWorker.nodes[0].model, 'light', 'the version itself is not changed')
})

test('graph sheet layout: a long chain wraps into bands in a wide, short canvas; one band otherwise', () => {
  const chain = def(
    ['a', 'b', 'c', 'd', 'e', 'f'],
    [
      ['a', 'b'],
      ['b', 'c'],
      ['c', 'd'],
      ['d', 'e'],
      ['e', 'f'],
    ],
  )
  const wide = graphSheetLayout(chain, { width: 925, height: 600 })
  const ys = new Set(wide.nodes.map((n) => n.position?.y))
  assert.ok(ys.size > 1, 'more than one band')
  const xs = wide.nodes.map((n) => n.position?.x ?? 0)
  assert.ok(Math.max(...xs) < 5 * 290, 'narrower than one row')
  // Each band runs left to right in the graph's order.
  assert.deepEqual(
    wide.nodes.map((n) => n.id),
    ['a', 'b', 'c', 'd', 'e', 'f'],
  )
  // A very wide canvas: one band.
  const row = graphSheetLayout(chain, { width: 4000, height: 300 })
  assert.equal(new Set(row.nodes.map((n) => n.position?.y)).size, 1)
  // Four columns that read in one row stay one row: no node is left alone in a second band.
  const four = def(
    ['a', 'b', 'c', 'd'],
    [
      ['a', 'b'],
      ['b', 'c'],
      ['c', 'd'],
    ],
  )
  const kept = graphSheetLayout(four, { width: 958, height: 600 })
  assert.equal(new Set(kept.nodes.map((n) => n.position?.y)).size, 1)
  // Narrower, it wraps - into two equal bands, not three columns and one.
  const even = graphSheetLayout(four, { width: 700, height: 600 })
  assert.deepEqual(
    even.nodes.map((n) => n.position?.x),
    [0, 290, 0, 290],
  )
  // Nothing but positions changes.
  assert.deepEqual(
    wide.edges.map((e) => e.id),
    chain.edges.map((e) => e.id),
  )
  assert.deepEqual(
    graphSheetLayout({ ...chain, nodes: [], edges: [] }, { width: 1, height: 1 }).nodes,
    [],
  )
})

test('graph: the run ends, its graph with it - failed at the visit that failed, never "running"', () => {
  // An older core: the graph failed at a pause (a failed visit the editor let go) and said
  // nothing more than the visit's failure; then the run wrote its answer.
  const upToFailure = EVENTS.slice(
    0,
    EVENTS.findIndex((e) => e.type === 'orchestrator.edit'),
  )
  const failed = fold([...upToFailure, { type: 'final', text: 'Partly done.' } as AgentEvent])
  const run = failed.messages.find((m) => m.role === 'assistant')?.graph?.run
  assert.equal(run?.status, 'failed')
  assert.equal(run?.failedNode, 'build')
  assert.equal(run?.error, 'the builder is down')
  // Stopped by the person: stopped.
  const stopped = fold([...upToFailure.slice(0, 6), { type: 'stopped' } as AgentEvent])
  assert.equal(stopped.messages.find((m) => m.role === 'assistant')?.graph?.run.status, 'stopped')
  // Nothing failed and no pipeline.finished came: done.
  const done = fold([...EVENTS.slice(0, 5), { type: 'final', text: 'ok' } as AgentEvent])
  assert.equal(done.messages.find((m) => m.role === 'assistant')?.graph?.run.status, 'done')
})

test('graph: a visit keeps its agent’s steps - what each was and what it said', () => {
  const step = { id: 'direct', description: 'Score the three languages', expectedOutcome: '' }
  const s = fold([
    ...EVENTS.slice(0, 6),
    {
      type: 'subagent.event',
      id: 'h1',
      name: 'build',
      nodeId: 'build',
      visit: 1,
      event: { type: 'step.start', step, index: 1, total: 1 },
    } as AgentEvent,
    {
      type: 'subagent.event',
      id: 'h1',
      name: 'build',
      nodeId: 'build',
      visit: 1,
      event: {
        type: 'step.complete',
        step,
        result: { step, summary: 'Go 9, Java 8', toolCalls: [], blocked: true },
      },
    } as AgentEvent,
  ])
  assert.deepEqual(s.graph?.run.visits[0]?.steps, [
    { description: 'Score the three languages', summary: 'Go 9, Java 8', blocked: true },
  ])
})
