// The Orchestrator mode: the graph planner ("You are the Orchestrator"), each node's agent (an
// executor call that names its node), the route calls ("You are the Router") and the answering
// stage, on a scripted model. The model's log says which calls ran. The pure rules are tested in
// the Node sibling (tests/orchestrator.test.ts), which compares the shared file byte for byte.
import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  createAgent,
  defineTool,
  markReadOnly,
  type AgentEvent,
  type BrowserAgentConfig,
  type RunSnapshot,
} from '../dist/index.js'
import { scriptedModel, stageOf, type CallInfo, type Reply } from './helpers/scripted-model.ts'

const nodeOf = (info: CallInfo): string | undefined =>
  /You are the node "([^"]+)"/.exec(info.user)?.[1]
const callOf = (info: CallInfo): string => {
  if (info.system.includes('You are the Orchestrator')) return 'orchestrator'
  if (info.system.includes('You are the Graph Editor')) return 'editor'
  if (info.system.includes('You are the Triage')) return 'triage'
  if (info.system.includes('You are the Router')) return 'route'
  const stage = stageOf(info)
  const node = nodeOf(info)
  return stage === 'executor' && node ? `node:${node}` : stage
}

const GRAPH = {
  thought: 'Research, write, review, publish.',
  entry: 'research',
  nodes: [
    { id: 'research', role: 'Finds the facts', instructions: 'Look it up.', tools: ['lookup'] },
    { id: 'write', role: 'Writes', instructions: 'Write it.' },
    {
      id: 'review',
      role: 'Reviews',
      instructions: 'Approve or send back.',
      kind: 'review',
      routes: [{ label: 'approve' }, { label: 'revise' }],
    },
    { id: 'publish', role: 'Publishes', instructions: 'Give the final text.' },
  ],
  edges: [
    { from: 'research', to: 'write' },
    { from: 'write', to: 'review' },
    { from: 'review', to: 'write', when: 'route', label: 'revise' },
    { from: 'review', to: 'publish', when: 'route', label: 'approve' },
  ],
}

const script = (graph: unknown, own: (info: CallInfo) => string | undefined = () => undefined) => {
  let routes = 0
  return (info: CallInfo): Reply => {
    const text = own(info)
    if (text !== undefined) return { text }
    const call = callOf(info)
    if (call === 'orchestrator') return { text: JSON.stringify(graph) }
    if (call === 'editor') return { text: JSON.stringify({ mode: 'keep', reason: 'fine' }) }
    if (call === 'route') {
      routes += 1
      return {
        text: JSON.stringify(routes === 1 ? { route: 'revise' } : { route: 'approve' }),
      }
    }
    if (call === 'node:research') {
      return info.toolResults === 0
        ? { toolCalls: [{ name: 'lookup', args: {} }] }
        : { text: 'The fact is 42.' }
    }
    if (call.startsWith('node:')) return { text: `${call.slice(5)} done.` }
    if (call === 'planner') {
      return { text: JSON.stringify({ thought: 'plan', steps: [{ description: 'Do it' }] }) }
    }
    if (call === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
    if (call === 'synthesizer') return { text: 'The synthesized answer.' }
    return { text: 'Step done.' }
  }
}

const tools = () => ({
  lookup: markReadOnly(
    defineTool({
      description: 'Look it up',
      inputSchema: z.object({}),
      execute: async () => ({ fact: 42 }),
    }),
  ),
  write_file: defineTool({
    description: 'Write a file',
    inputSchema: z.object({}),
    execute: async () => 'ok',
  }),
})

const run = async (
  route: (info: CallInfo) => Reply,
  extra: Partial<BrowserAgentConfig> = {},
  goal = 'Write a note about the fact.',
) => {
  const scripted = scriptedModel(route)
  const snapshots: RunSnapshot[] = []
  const agent = await createAgent({
    model: scripted.model,
    toolMode: 'native',
    tools: tools(),
    mode: 'orchestrator',
    persistence: {
      onStepComplete: (s) => void snapshots.push(structuredClone(s)),
      onRunComplete: (s) => void snapshots.push(structuredClone(s)),
    },
    ...extra,
  })
  const events: AgentEvent[] = []
  const result = await agent.run(goal, { onEvent: (e) => void events.push(e) })
  return { calls: scripted.calls.map(callOf), infos: scripted.calls, events, result, snapshots }
}

const ofType = <T extends AgentEvent['type']>(events: AgentEvent[], type: T) =>
  events.filter((e): e is Extract<AgentEvent, { type: T }> => e.type === type)

test('orchestrator: the graph runs on the engine - nodes, a review loop, the answering stage', async () => {
  const r = await run(script(GRAPH))
  assert.deepEqual(r.calls, [
    'orchestrator',
    'node:research',
    'node:research',
    'node:write',
    'node:review',
    'route',
    'editor',
    'node:write',
    'node:review',
    'route',
    'node:publish',
    'synthesizer',
  ])
  assert.equal(r.result.final, 'The synthesized answer.')
  const graph = ofType(r.events, 'orchestrator.graph')
  assert.equal(graph.length, 1)
  assert.deepEqual(graph[0].definition.limits, { maxNodeVisits: 3, maxRuns: 48, onLimit: 'stop' })
  assert.deepEqual(
    ofType(r.events, 'plan.created')[0].plan.steps.map((s) => s.id),
    ['research', 'write', 'review', 'publish'],
  )
  assert.deepEqual(
    ofType(r.events, 'pipeline.node.finished').map((e) => `${e.nodeId}#${e.visit}`),
    ['research#1', 'write#1', 'review#1', 'write#2', 'review#2', 'publish#1'],
  )
  // A node only gets what it names: research its lookup; write named none - the read-only ones.
  const starts = ofType(r.events, 'subagent.start')
  assert.deepEqual(starts[0].tools, ['lookup'])
  assert.deepEqual(starts[1].tools, ['lookup'])
  const nodeCalls = r.infos.filter((i) => callOf(i).startsWith('node:'))
  for (const call of nodeCalls) assert.ok(!call.tools.includes('write_file'), callOf(call))
  // The checkpoint keeps the graph and the visits.
  const last = r.snapshots.at(-1) as RunSnapshot
  assert.equal(last.status, 'complete')
  assert.equal(last.orchestrator?.visits.length, 6)
  assert.equal(r.result.trace.length, 6)
  assert.equal(r.result.trace[0].toolCalls[0]?.name, 'lookup')
})

test("orchestrator: one terminal visit and synthesize 'auto' - its words are the answer", async () => {
  const one = {
    thought: 't',
    entry: 'a',
    nodes: [{ id: 'a', role: 'A', instructions: 'x' }],
    edges: [],
  }
  const r = await run(script(one), { synthesize: 'auto' })
  assert.deepEqual(r.calls, ['orchestrator', 'node:a'])
  assert.equal(r.result.final, 'a done.')
})

test('orchestrator: a graph still invalid after one repair falls back to the plan mode', async () => {
  const loop = {
    thought: 't',
    entry: 'a',
    nodes: [
      { id: 'a', role: 'A', instructions: 'x' },
      { id: 'b', role: 'B', instructions: 'y' },
    ],
    edges: [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'a' },
    ],
  }
  const r = await run(script(loop))
  assert.deepEqual(r.calls.slice(0, 3), ['orchestrator', 'orchestrator', 'planner'])
  assert.match(r.infos[1].user, /could not run/)
  const fallback = ofType(r.events, 'orchestrator.fallback')
  assert.equal(fallback.length, 1)
  assert.match(fallback[0].reason, /even after a repair/)
  assert.equal(ofType(r.events, 'orchestrator.graph').length, 0)
  assert.equal(r.result.final, 'The synthesized answer.')
})

test("mode 'auto': the triage may choose a graph", async () => {
  const triage = (route: string) => (info: CallInfo) =>
    callOf(info) === 'triage' ? JSON.stringify({ route, reason: 'because' }) : undefined
  const graph = await run(script(GRAPH, triage('graph')), { mode: 'auto' })
  assert.deepEqual(graph.calls.slice(0, 2), ['triage', 'orchestrator'])
  const decided = ofType(graph.events, 'triage.decided')[0]
  assert.equal(decided.mode, 'orchestrator')
  const plan = await run(script(GRAPH, triage('plan')), { mode: 'auto' })
  assert.deepEqual(plan.calls.slice(0, 2), ['triage', 'planner'])
  // The default mode never asks for a graph.
  const none = await run(script(GRAPH), { mode: undefined })
  assert.equal(none.calls.includes('orchestrator'), false)
})

test('orchestrator: a bad mode or setting is refused when the agent is created', async () => {
  const scripted = scriptedModel(() => ({ text: '' }))
  await assert.rejects(
    createAgent({ model: scripted.model, mode: 'graph' as never }),
    /mode must be 'plan' \| 'orchestrator' \| 'auto'/,
  )
  await assert.rejects(
    createAgent({ model: scripted.model, orchestrator: { maxNodeVisits: 11 } }),
    /orchestrator.maxNodeVisits/,
  )
})

test('orchestrator: a resume answers the finished visits from the checkpoint', async () => {
  const first = await run(script(GRAPH))
  const at = first.snapshots.find(
    (s) => s.status === 'executing' && s.orchestrator?.visits.length === 2,
  ) as RunSnapshot
  assert.ok(at)
  const scripted = scriptedModel(script(GRAPH))
  const agent = await createAgent({
    model: scripted.model,
    toolMode: 'native',
    tools: tools(),
    persistence: { loadRun: async () => structuredClone(at) },
  })
  const events: AgentEvent[] = []
  const result = await agent.run('', {
    resumeFromRunId: at.runId,
    onEvent: (e) => void events.push(e),
  })
  assert.deepEqual(scripted.calls.map(callOf), [
    'node:review',
    'route',
    'editor',
    'node:write',
    'node:review',
    'route',
    'node:publish',
    'synthesizer',
  ])
  assert.equal(ofType(events, 'orchestrator.graph').length, 1)
  assert.equal(result.trace.length, 6)
})

// ── edits while the graph runs ───────────────────────────────────────────

const BUILD = {
  thought: 'Build, then ship.',
  entry: 'build',
  nodes: [
    { id: 'build', role: 'Builds', instructions: 'Build it.' },
    { id: 'ship', role: 'Ships', instructions: 'Ship it.' },
  ],
  edges: [{ from: 'build', to: 'ship' }],
}
const fixer = (tools?: string[]) => ({
  mode: 'edit',
  reason: 'build failed: a fixer, then ship',
  ops: [
    {
      op: 'add_node',
      node: { id: 'fixer', role: 'Fixes', instructions: 'Fix it.', ...(tools ? { tools } : {}) },
    },
    { op: 'add_edge', from: ['fixer'], to: 'ship' },
    { op: 'enqueue', id: 'fixer', from: ['build'] },
  ],
})
const editScript = (edit: unknown) => {
  let failed = false
  return (info: CallInfo): Reply => {
    if (info.system.includes('You are the Graph Editor')) return { text: JSON.stringify(edit) }
    const call = callOf(info)
    if (call === 'orchestrator') return { text: JSON.stringify(BUILD) }
    if (call === 'node:build' && !failed) {
      failed = true
      return { text: '[BLOCKER] the builder is down' }
    }
    if (call.startsWith('node:')) return { text: `${call.slice(5)} done.` }
    return { text: 'The synthesized answer.' }
  }
}
const editorCalls = (r: { infos: CallInfo[] }) =>
  r.infos.filter((i) => i.system.includes('You are the Graph Editor')).length

test('edits: a failed visit asks the editor; its edit is applied by the engine', async () => {
  const r = await run(editScript(fixer()))
  assert.equal(editorCalls(r), 1)
  assert.deepEqual(
    ofType(r.events, 'orchestrator.edit').map((e) => [e.status, e.trigger, e.version]),
    [['applied', 'failure', 2]],
  )
  assert.equal(ofType(r.events, 'pipeline.revised').length, 1)
  assert.deepEqual(
    ofType(r.events, 'pipeline.node.finished').map((e) => `${e.nodeId}${e.failed ? '!' : ''}`),
    ['build!', 'fixer', 'ship'],
  )
  const last = r.snapshots.at(-1) as RunSnapshot
  assert.equal(last.orchestrator?.versions?.length, 1)
  assert.equal(r.result.trace[0].blocked, true)
})

test('edits: a widening edit asks under ask-writes; no means refused - autopilot never asks', async () => {
  const save = defineTool({
    description: 'Save',
    inputSchema: z.object({}),
    execute: async () => 'ok',
  })
  const asked: string[] = []
  const no = await run(editScript(fixer(['save'])), {
    tools: { ...tools(), save },
    toolApproval: {
      mode: 'ask-writes',
      onRequest: (req) => {
        asked.push(req.toolName)
        return { approved: false }
      },
    },
  })
  assert.deepEqual(asked, ['orchestrator.edit'])
  assert.deepEqual(
    ofType(no.events, 'orchestrator.edit').map((e) => e.status),
    ['pending-approval', 'refused'],
  )
  assert.equal(ofType(no.events, 'pipeline.revised').length, 0)
  const auto = await run(editScript(fixer(['save'])), {
    tools: { ...tools(), save },
    toolApproval: {
      mode: 'autopilot',
      onRequest: (req) => {
        asked.push(req.toolName)
        return { approved: false }
      },
    },
  })
  assert.equal(asked.length, 1, 'autopilot asked nothing')
  assert.equal(ofType(auto.events, 'pipeline.revised').length, 1)
})

test('edits: a resume replays the applied edits at their waves, never asking the editor', async () => {
  const first = await run(editScript(fixer()))
  const at = first.snapshots.find(
    (s) =>
      s.status === 'executing' &&
      s.orchestrator?.versions?.length === 1 &&
      s.orchestrator.visits.length === 1,
  ) as RunSnapshot
  assert.ok(at)
  const scripted = scriptedModel(editScript({ mode: 'keep', reason: 'not asked' }))
  const agent = await createAgent({
    model: scripted.model,
    toolMode: 'native',
    tools: tools(),
    persistence: { loadRun: async () => structuredClone(at) },
  })
  const events: AgentEvent[] = []
  await agent.run('', { resumeFromRunId: at.runId, onEvent: (e) => void events.push(e) })
  assert.equal(editorCalls({ infos: scripted.calls }), 0)
  assert.deepEqual(
    scripted.calls.map(callOf).filter((c) => c.startsWith('node:')),
    ['node:fixer', 'node:ship'],
  )
  assert.deepEqual(
    ofType(events, 'orchestrator.edit').map((e) => [e.status, e.version]),
    [['applied', 2]],
  )
})
