// The Orchestrator mode: the graph planner ("You are the Orchestrator"), each node's agent (an
// executor call that names its node), the route calls ("You are the Router") and the answering
// stage, on a scripted model. The model's log says which calls ran. The pure rules are tested in
// the Node sibling (tests/orchestrator.test.ts), which compares the shared file byte for byte.
import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  createAgent,
  createRunControl,
  createTaskBoard,
  defineTool,
  markReadOnly,
  MemoryStore,
  type AgentEvent,
  type BrowserAgentConfig,
  type PageContext,
  type RunControl,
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
  options: Parameters<Awaited<ReturnType<typeof createAgent>>['run']>[1] = {},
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
  const result = await agent.run(goal, { ...options, onEvent: (e) => void events.push(e) })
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

test('orchestrator: a node without a planner shows what it was asked, not the role it is told', async () => {
  const r = await run(script(GRAPH))
  const inner = ofType(r.events, 'subagent.event').map((e) => e.event)
  const steps = inner.flatMap((e) => (e.type === 'step.start' ? [e.step.description] : []))
  assert.deepEqual(steps.slice(0, 2), ['Look it up.', 'Write it.'])
  for (const event of inner) {
    const described =
      event.type === 'plan.created' || event.type === 'plan.revised'
        ? event.plan.steps.map((s) => s.description)
        : 'step' in event && event.step
          ? [event.step.description]
          : []
    for (const text of described) assert.doesNotMatch(text, /You are the node/, event.type)
  }
  // The model is still told who it is.
  assert.ok(r.infos.some((i) => i.user.includes('You are the node "write"')))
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

test('guard: in a run with a grant a widening edit is no yes of the grant, and says so', async () => {
  const save = defineTool({
    description: 'Save',
    inputSchema: z.object({}),
    execute: async () => 'ok',
  })
  const r = await run(
    editScript(fixer(['save'])),
    {
      tools: { ...tools(), save },
      toolApproval: { mode: 'autopilot', onRequest: () => ({ approved: false }) },
    },
    'Write a note about the fact.',
    { toolGrant: ['save'], toolGrantApproved: true },
  )
  assert.deepEqual(
    ofType(r.events, 'tool.approval-requested').map((e) => [e.name, e.beyondGrant]),
    [['orchestrator.edit', true]],
  )
  assert.equal(ofType(r.events, 'pipeline.revised').length, 0)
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

// The owner's run (a backend-language comparison): collect → [pick ‖ criteria] → score → critic;
// the critic says "revise" every time. Score's third (last) visit ends in [BLOCKER] after a full
// table, and the critic's last visit still picks "revise" - the run must end in the builder.
const CRITIC_LOOP = {
  thought: 'Collect, pick, score, criticise, assemble.',
  entry: 'collect',
  nodes: [
    { id: 'collect', role: 'Collects', instructions: 'Collect the top languages.' },
    { id: 'pick', role: 'Picks the top 3', instructions: 'Pick three.' },
    { id: 'criteria', role: 'Chooses criteria', instructions: 'Choose the criteria.' },
    { id: 'score', role: 'Scores the languages', instructions: 'Score them.' },
    {
      id: 'critic',
      role: 'Reviews the scores',
      instructions: 'Approve or revise.',
      kind: 'review',
      routes: [{ label: 'approve' }, { label: 'revise' }],
    },
    { id: 'assemble', role: 'Builds the HTML table', instructions: 'Build the table.' },
  ],
  edges: [
    { from: 'collect', to: 'pick' },
    { from: 'collect', to: 'criteria' },
    { from: 'pick', to: 'score' },
    { from: 'criteria', to: 'score' },
    { from: 'score', to: 'critic' },
    { from: 'critic', to: 'score', when: 'route', label: 'revise' },
    { from: 'critic', to: 'assemble', when: 'route', label: 'approve' },
  ],
}

const TABLE = Array.from(
  { length: 12 },
  (_, i) => `| criterion ${i + 1} | Go 9 | Java 8 | Python 7 |`,
).join('\n')

const criticLoop = (scoreLast: string) => {
  let scores = 0
  return (info: CallInfo): Reply => {
    const call = callOf(info)
    if (call === 'orchestrator') return { text: JSON.stringify(CRITIC_LOOP) }
    if (call === 'editor') return { text: JSON.stringify({ mode: 'keep', reason: 'fine' }) }
    // The critic's route call always says "revise".
    if (call === 'route') return { text: JSON.stringify({ route: 'revise', reason: 'not yet' }) }
    if (call === 'node:score') {
      scores += 1
      return { text: scores < 3 ? `**Scores ${scores}**\n${TABLE}` : scoreLast }
    }
    if (call === 'node:critic') return { text: 'Verdict: revise - cite the sources.' }
    if (call === 'node:assemble') return { text: '<table>the approved scores</table>' }
    if (call.startsWith('node:')) return { text: `${call.slice(5)} done.` }
    if (call === 'synthesizer') return { text: 'The synthesized answer.' }
    return { text: 'ok' }
  }
}

test('orchestrator: a critic loop ends in the builder - the last pass is held to "approve"', async () => {
  const r = await run(criticLoop(`**Итоговая оценка**\n${TABLE}\n[BLOCKER] no sources to cite`))
  const finished = ofType(r.events, 'pipeline.node.finished')
  assert.deepEqual(
    finished.map((e) => `${e.nodeId}#${e.visit}${e.route ? `→${e.route}` : ''}`),
    [
      'collect#1',
      'pick#1',
      'criteria#1',
      'score#1',
      'critic#1→revise',
      'score#2',
      'critic#2→revise',
      'score#3',
      'critic#3→approve',
      'assemble#1',
    ],
  )
  // Score's third visit said [BLOCKER] after a whole table: a partial answer, handed on with a
  // note - not a failure that ends the graph.
  assert.ok(!finished.some((e) => e.failed))
  const score3 = finished.find((e) => e.nodeId === 'score' && e.visit === 3)
  assert.match(score3?.text ?? '', /could not do all of its job/)
  assert.match(score3?.text ?? '', /Итоговая оценка/)
  // The critic's "revise" on its last visit is held, and says why.
  const critic3 = finished.find((e) => e.nodeId === 'critic' && e.visit === 3)
  assert.match(critic3?.reason ?? '', /cannot be taken - this was the reviewer's last visit/)
  // The critic was told the rule.
  assert.match(
    r.infos[r.calls.indexOf('node:critic')]?.user ?? '',
    /Open \(not fixed in this run\)/,
  )
  assert.equal(ofType(r.events, 'pipeline.node.failed').length, 0)
  assert.ok(!ofType(r.events, 'pipeline.finished')[0].stoppedBy)
})

test('orchestrator: a graph that fails says which node, why, and what never ran', async () => {
  const r = await run(criticLoop('[BLOCKER] the data is gone'))
  // Score#3 said it could not be done in one sentence: a failure; the editor keeps; the run fails
  // at that node - said as the engine's failure, and to the synthesizer.
  const failed = ofType(r.events, 'pipeline.node.failed')
  assert.deepEqual(
    failed.map((e) => `${e.nodeId}#${e.visit}`),
    ['score#3'],
  )
  assert.match(failed[0].error, /the node could not do its job: the data is gone/)
  const synth = r.infos[r.calls.lastIndexOf('synthesizer')]?.user ?? ''
  assert.match(synth, /THE GRAPH DID NOT FINISH/)
  assert.match(synth, /Node "Scores the languages" \(score\) failed on its visit 3/)
  assert.match(
    synth,
    /Never run, so nothing they make was made: "Builds the HTML table" \(assemble\)/,
  )
})

// ── the person's messages and the editor: decide, then deliver ───────────

const SAID = 'make it blue'
const editorsTold = (infos: CallInfo[], text = SAID): number =>
  infos.filter((i) => callOf(i) === 'editor' && i.user.includes(`the person wrote: ${text}`)).length

/**
 * BUILD with a message sent as `during` works. `editor` answers the editor's calls (1, 2, ...); a
 * run that resumes is given what the stopped one left undelivered, as a host does.
 */
const talk = async (
  o: {
    during?: string
    editor?: (call: number, control: RunControl, stop: () => void) => unknown
    from?: RunSnapshot
    say?: string[]
    onWrite?: (
      s: RunSnapshot,
      events: AgentEvent[],
      stop: () => void,
      ended: Promise<void>,
    ) => Promise<void> | void
    /** Instead of BUILD, and how a node of it answers. */
    graph?: unknown
    node?: (id: string) => Reply
    context?: PageContext
    /** No control at all: a host that resumes with none. */
    alone?: true
    onEvent?: (e: AgentEvent, stop: () => void) => void
  } = {},
  extra: Partial<BrowserAgentConfig> = {},
) => {
  const control = createRunControl()
  const abort = new AbortController()
  const stop = () => abort.abort()
  for (const text of o.say ?? []) control.send(text)
  let asked = 0
  let sent = false
  let end = (): void => {}
  const ended = new Promise<void>((r) => {
    end = r
  })
  const scripted = scriptedModel((info) => {
    const call = callOf(info)
    if (call === 'orchestrator') return { text: JSON.stringify(o.graph ?? BUILD) }
    if (call === 'editor') {
      asked += 1
      const answer = o.editor?.(asked, control, stop) ?? { mode: 'keep', reason: 'fine' }
      return { text: JSON.stringify(answer) }
    }
    if (call === `node:${o.during}` && !sent) {
      sent = true
      control.send(SAID, o.context ? { context: o.context } : undefined)
    }
    if (call.startsWith('node:'))
      return o.node?.(call.slice(5)) ?? { text: `${call.slice(5)} done.` }
    return { text: 'The synthesized answer.' }
  })
  const events: AgentEvent[] = []
  const snapshots: RunSnapshot[] = []
  const write = async (s: RunSnapshot): Promise<void> => {
    snapshots.push(structuredClone(s))
    await o.onWrite?.(s, events, stop, ended)
  }
  const agent = await createAgent({
    model: scripted.model,
    toolMode: 'native',
    tools: tools(),
    mode: 'orchestrator',
    persistence: {
      onStepComplete: write,
      onRunComplete: (s) => void snapshots.push(structuredClone(s)),
      loadRun: async () => structuredClone(o.from) as RunSnapshot,
    },
    ...extra,
  })
  const running = agent.run(o.from ? '' : 'Build it.', {
    ...(o.alone ? {} : { control }),
    signal: abort.signal,
    onEvent: (e) => {
      events.push(e)
      o.onEvent?.(e, stop)
    },
    ...(o.from ? { resumeFromRunId: o.from.runId } : {}),
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, no) => {
    timer = setTimeout(() => no(new Error('the run did not end')), 3000)
  })
  const result = await Promise.race([running, late]).finally(() => clearTimeout(timer))
  end()
  // What a stopped run left behind (a model that does not hear the signal) has had its time.
  await new Promise((r) => setTimeout(r, 20))
  return {
    infos: scripted.calls,
    calls: scripted.calls.map(callOf),
    events,
    snapshots,
    result,
    delivered: ofType(events, 'message.delivered').map((e) => `${e.at}:${e.text}`),
  }
}

test('messages: a stop during the editor call leaves the message undelivered; the resume asks the editor', async () => {
  const first = await talk({ during: 'build', editor: (_n, _c, stop) => stop() })
  assert.equal(first.result.stopped, true)
  assert.equal(editorsTold(first.infos), 1)
  assert.deepEqual(first.delivered, [])
  assert.deepEqual(first.result.undelivered, [SAID])
  const at = first.snapshots.at(-1) as RunSnapshot
  assert.equal(at.status, 'cancelled')
  assert.equal(at.userUpdates, undefined)
  assert.equal(at.orchestrator?.wave, undefined, 'the boundary was not passed')
  const again = await talk({ from: at, say: first.result.undelivered })
  assert.equal(editorsTold(again.infos), 1)
  assert.deepEqual(again.calls, ['editor', 'node:ship', 'synthesizer'])
  assert.deepEqual(again.delivered, [`step:${SAID}`])
  assert.deepEqual(again.result.undelivered, [])
  // A call that fails with the stop, as a real model's does, decides nothing either. (The run goes
  // on from a write, whose record a slow memory keeps: the closing snapshot is made after the
  // editor's call has failed.)
  const memory = new MemoryStore()
  memory.append = () => new Promise((r) => setTimeout(r, 5))
  let wrote = false
  const start = await talk({
    during: 'build',
    graph: { ...BUILD, nodes: [{ ...BUILD.nodes[0], tools: ['write_file'] }, BUILD.nodes[1]] },
    node: () => {
      if (wrote) return { text: 'Built.' }
      wrote = true
      return { toolCalls: [{ name: 'write_file', args: {} }] }
    },
  })
  const cut = await talk(
    {
      from: start.snapshots.find((s) => s.orchestrator?.queued),
      editor: (_n, _c, stop) => {
        stop()
        throw new DOMException('aborted', 'AbortError')
      },
    },
    { memory },
  )
  assert.ok(cut.result.actionRecord)
  assert.deepEqual(cut.result.undelivered, [SAID])
  assert.equal(cut.snapshots.at(-1)?.orchestrator?.wave, undefined)
  // Stopped as the editor's answer is charged: it is in hand, and not acted on.
  const late = await talk({
    during: 'build',
    onEvent: (e, stop) => {
      if (e.type === 'usage' && e.phase === 'replan') stop()
    },
  })
  assert.equal(late.result.stopped, true)
  assert.deepEqual(late.delivered, [])
  assert.deepEqual(late.result.undelivered, [SAID])
})

test('messages: an edit that needs the consent - stopped there: undelivered; a no: decided', async () => {
  const ask = async (approved: boolean, stopAt?: string) =>
    talk(
      {
        during: 'build',
        editor: (n) => (n === 1 ? fixer(['save']) : undefined),
        onEvent: (e, stop) => {
          if (e.type === stopAt) stop()
        },
      },
      {
        tools: { ...tools(), save: tools().write_file },
        toolApproval: {
          mode: 'ask-writes',
          onRequest: async () => ({ approved }),
        },
      },
    )
  const no = await ask(false)
  assert.equal(editorsTold(no.infos), 1)
  assert.deepEqual(no.delivered, [`step:${SAID}`])
  for (const stopAt of ['tool.approval-requested', 'tool.approval-resolved']) {
    const r = await ask(true, stopAt)
    assert.equal(r.result.stopped, true)
    assert.deepEqual(r.result.undelivered, [SAID], stopAt)
    assert.deepEqual(r.delivered, [], stopAt)
    assert.equal(ofType(r.events, 'orchestrator.edit').length, 1, 'nothing applied after the stop')
  }
})

test('messages: a message sent while a node waits for the person reaches the editor after the answer', async () => {
  const control = createRunControl()
  const scripted = scriptedModel((info) => {
    const call = callOf(info)
    if (call === 'orchestrator') {
      const nodes = BUILD.nodes.map((n) => ({ ...n, tools: ['write_file'] }))
      return { text: JSON.stringify({ ...BUILD, nodes }) }
    }
    if (call === 'editor') return { text: JSON.stringify({ mode: 'keep', reason: 'fine' }) }
    if (call === 'node:build' && !info.toolResults)
      return { toolCalls: [{ name: 'write_file', args: {} }] }
    return { text: 'Done.' }
  })
  const agent = await createAgent({
    model: scripted.model,
    toolMode: 'native',
    tools: tools(),
    mode: 'orchestrator',
    toolApproval: {
      mode: 'ask-writes',
      onRequest: async () => {
        control.send(SAID)
        await new Promise((r) => setTimeout(r, 5))
        return { approved: true }
      },
    },
  })
  const result = await agent.run('Build it.', { control })
  assert.equal(editorsTold(scripted.calls), 1)
  assert.deepEqual(result.undelivered, [])
})

const down = (): never => {
  throw new Error('the editor is down')
}

test('messages: an editor that fails decided nothing - the next boundary asks again', async () => {
  const r = await talk({ during: 'build', editor: (n) => (n === 1 ? down() : undefined) })
  assert.equal(ofType(r.events, 'error').filter((e) => e.phase === 'replan').length, 1)
  assert.equal(editorsTold(r.infos), 2)
  assert.deepEqual(r.calls.slice(-4), ['editor', 'node:ship', 'editor', 'synthesizer'])
  assert.deepEqual(r.delivered, [`step:${SAID}`])
  // The graph went on past the first boundary: a resume replays it and asks at the second only.
  const at = r.snapshots.find((s) => s.orchestrator?.visits.length === 2) as RunSnapshot
  assert.deepEqual(at.userUpdates, [{ text: SAID, reconciled: false }])
  const again = await talk({ from: at })
  assert.deepEqual(again.calls, ['editor', 'synthesizer'])
  assert.equal(editorsTold(again.infos), 1)
  assert.ok(again.infos[0].user.includes('ship done.'))
})

test('messages: an editor that fails at the last wave - the answer knows the message, or it is undelivered', async () => {
  const told = await talk({ during: 'ship', editor: down })
  assert.equal(editorsTold(told.infos), 1)
  assert.deepEqual(told.delivered, [`final:${SAID}`])
  const answer = told.infos.find((i) => callOf(i) === 'synthesizer')
  assert.ok(answer?.user.includes(SAID))
  const alone = await talk({ during: 'ship', editor: down }, { synthesize: false })
  assert.deepEqual(alone.delivered, [])
  assert.deepEqual(alone.result.undelivered, [SAID])
})

test('messages: nobody to ask (reviseOn, maxEdits) - kept for the answer, else undelivered', async () => {
  for (const orchestrator of [{ reviseOn: ['failure' as const] }, { maxEdits: 0 }]) {
    const told = await talk({ during: 'build' }, { orchestrator })
    assert.equal(told.calls.includes('editor'), false)
    assert.deepEqual(told.delivered, [`final:${SAID}`])
    const alone = await talk({ during: 'build' }, { orchestrator, synthesize: false })
    assert.deepEqual(alone.delivered, [])
    assert.deepEqual(alone.result.undelivered, [SAID])
    assert.equal(alone.snapshots.at(-1)?.orchestrator?.wave, 2, 'the boundaries were passed')
  }
  // Asked for another reason, without the message: it is not weighed.
  const other = await talk({ during: 'build' }, { orchestrator: { reviseOn: ['wave'] } })
  assert.equal(editorsTold(other.infos), 0)
  assert.equal(other.calls.filter((c) => c === 'editor').length, 2)
  assert.deepEqual(other.delivered, [`final:${SAID}`])
})

test('messages: delivered only once the decision is on record and the snapshot is written', async () => {
  for (const [answer, revisions] of [
    [{ mode: 'keep', reason: 'fine' }, 0],
    [{ mode: 'finish', reason: 'enough' }, 1],
    [{ mode: 'edit', reason: 'nothing in it', ops: [] }, 0],
    [fixer(), 1],
  ] as const) {
    // What each write held, and how many messages were said to be delivered by its end.
    const writes: unknown[] = []
    const r = await talk({
      during: 'build',
      editor: () => answer,
      onWrite: async (s, events) => {
        if (!s.userUpdates?.[0].reconciled) return
        await new Promise((r) => setTimeout(r, 5))
        writes.push({
          visits: s.orchestrator?.visits.length,
          wave: s.orchestrator?.wave,
          revisions: s.orchestrator?.revisions?.length,
          userUpdates: s.userUpdates,
          delivered: ofType(events, 'message.delivered').length,
        })
      },
    })
    assert.deepEqual(writes[0], {
      visits: 1,
      wave: 1,
      revisions,
      userUpdates: [{ text: SAID, reconciled: true }],
      delivered: 0,
    })
    assert.deepEqual(r.delivered, [`step:${SAID}`], answer.reason)
    assert.deepEqual(r.result.undelivered, [])
  }
})

test('messages: a stop during that write - the decision stands, the message is delivered before the end', async () => {
  const r = await talk({
    during: 'build',
    onWrite: async (s, _events, stop) => {
      if (!s.userUpdates?.[0].reconciled) return
      stop()
      await new Promise((r) => setTimeout(r, 20))
    },
  })
  assert.equal(r.result.stopped, true)
  assert.deepEqual(r.result.undelivered, [])
  const types = r.events.map((e) => e.type)
  assert.ok(types.includes('message.delivered'))
  assert.ok(types.indexOf('message.delivered') < types.indexOf('stopped'))
  assert.equal(r.snapshots.at(-1)?.orchestrator?.wave, 1)
})

test('messages: a decided wave is not asked again on resume', async () => {
  const first = await talk({ during: 'build' })
  assert.equal(editorsTold(first.infos), 1)
  const at = first.snapshots.find((s) => s.userUpdates?.[0].reconciled) as RunSnapshot
  assert.equal(at.orchestrator?.visits.length, 1)
  const again = await talk({ from: at })
  assert.deepEqual(again.calls, ['node:ship', 'synthesizer'])
  assert.deepEqual(again.delivered, [])
  assert.ok(again.infos.at(-1)?.user.includes(SAID), 'the answer still knows it')
})

test('messages: one sent while the editor thinks waits for the next boundary', async () => {
  const r = await talk({
    during: 'build',
    editor: (n, control) => {
      if (n === 1) control.send('and round')
    },
  })
  assert.equal(editorsTold(r.infos), 1)
  assert.equal(editorsTold(r.infos, 'and round'), 1)
  assert.deepEqual(r.delivered, [`step:${SAID}`, 'step:and round'])
})

test('messages: a task stopped before the editor decides shows the message as undelivered', async () => {
  let stop = (): void => {}
  let say = (): boolean => false
  const scripted = scriptedModel((info) => {
    const call = callOf(info)
    if (call === 'orchestrator') return { text: JSON.stringify(BUILD) }
    if (call === 'node:build') assert.equal(say(), true)
    if (call === 'editor') stop()
    return { text: JSON.stringify({ mode: 'keep', reason: 'fine' }) }
  })
  const agent = await createAgent({
    model: scripted.model,
    toolMode: 'native',
    tools: tools(),
    mode: 'orchestrator',
  })
  const board = createTaskBoard({ agent })
  const { id } = board.start('Build it.', { title: 'Build' })
  say = () => board.send(id, SAID)
  stop = () => void board.stop(id)
  const done = await board.wait(id)
  assert.equal(done?.state, 'stopped')
  assert.equal(editorsTold(scripted.calls), 1)
  assert.equal(done?.undelivered, 1)
  assert.deepEqual(board.outcome(id)?.undelivered, [SAID])
  assert.equal(board.send(id, 'too late'), false)
})

const never = new Promise<void>(() => {})
test('messages: a stop does not wait for a write of the snapshot that hangs', async () => {
  for (const steerNodes of [false, true]) {
    const r = await talk(
      {
        during: 'build',
        editor: () => fixer(),
        onWrite: async (s, _events, stop) => {
          if (!s.orchestrator?.revisions?.length) return
          setTimeout(stop, 5)
          await never
        },
      },
      { orchestrator: { steerNodes } },
    )
    assert.equal(r.result.stopped, true)
    assert.deepEqual(r.delivered, [`step:${SAID}`])
    assert.deepEqual(r.result.undelivered, [])
    const last = r.snapshots.at(-1)
    assert.equal(last?.status, 'cancelled')
    assert.equal(last?.orchestrator?.wave, 1)
    assert.equal(last?.userUpdates?.length, 1)
    assert.equal(last?.orchestrator?.versions?.length, 1)
  }
})

test('messages: a hook that stops the run and waits for its end does not hang it', async () => {
  const r = await talk({
    during: 'build',
    onWrite: async (s, _events, stop, ended) => {
      if (!s.userUpdates?.[0].reconciled) return
      stop()
      await ended
    },
  })
  assert.equal(r.result.stopped, true)
  assert.deepEqual(r.delivered, [`step:${SAID}`])
})

test('messages: a stop as the edit is applied - delivered, then the graph ends, then the run', async () => {
  const r = await talk({
    during: 'build',
    editor: () => fixer(),
    onEvent: (e, stop) => {
      if (e.type === 'orchestrator.edit' && e.status === 'applied') stop()
    },
  })
  const last = ['orchestrator.edit', 'message.delivered', 'pipeline.finished', 'stopped']
  assert.deepEqual(
    r.events.map((e) => e.type as string).filter((t) => last.includes(t)),
    last,
  )
})

test('messages: steerNodes takes the message before the editor is asked', async () => {
  const seen: number[] = []
  const events: AgentEvent[] = []
  const r = await talk(
    {
      during: 'build',
      onEvent: (e) => void events.push(e),
      editor: (_n, _c, stop) => {
        seen.push(ofType(events, 'message.delivered').length)
        stop()
      },
    },
    { orchestrator: { steerNodes: true } },
  )
  assert.deepEqual(seen, [1])
  assert.equal(r.result.stopped, true)
  assert.deepEqual(r.result.undelivered, [])
  const last = r.snapshots.at(-1)
  assert.equal(last?.orchestrator?.wave, 1, 'the boundary was passed as it came')
  assert.deepEqual(last?.userUpdates, [{ text: SAID, reconciled: false }])
  for (const s of r.snapshots) assert.equal(s.orchestrator?.queued, undefined)
})

const chain = (...ids: string[]) => ({
  thought: 'One after the other.',
  entry: ids[0],
  nodes: ids.map((id) => ({ id, role: id, instructions: `Do ${id}.` })),
  edges: ids.slice(1).map((to, i) => ({ from: ids[i], to })),
})
const FIVE = chain('a', 'b', 'c', 'd', 'e')

test('messages: one not decided survives a crash - a checkpoint keeps it queued', async () => {
  for (const [orchestrator, editor] of [
    [{ maxEdits: 0 }, undefined],
    [{ reviseOn: ['failure' as const] }, undefined],
    [{}, down],
  ] as const) {
    const o = { graph: FIVE, ...(editor ? { editor } : {}) }
    const first = await talk({ ...o, during: 'a' }, { orchestrator })
    const at = first.snapshots.find((s) => s.orchestrator?.visits.length === 4) as RunSnapshot
    assert.deepEqual(at.userUpdates, [{ text: SAID, reconciled: false }])
    assert.deepEqual(at.orchestrator?.queued, [{}])
    // Not in the closing one: the run gave it to the answer.
    assert.equal(first.snapshots.at(-1)?.orchestrator?.queued, undefined)
    const again = await talk({ ...o, from: at, alone: true }, { orchestrator })
    assert.deepEqual(
      ofType(again.events, 'message.queued').map((e) => e.text),
      [SAID],
    )
    assert.deepEqual(again.delivered, [`final:${SAID}`])
    assert.equal(again.infos.at(-1)?.user.split(SAID).length, 2, 'the answer knows it, once')
    assert.deepEqual(
      again.snapshots.at(-1)?.userUpdates?.map((u) => u.text),
      [SAID],
    )
    const mute = await talk({ ...o, from: at, alone: true }, { orchestrator, synthesize: false })
    assert.deepEqual(mute.result.undelivered, [SAID])
  }
})

test('messages: one restored from a checkpoint is asked about once, before what is sent since', async () => {
  const context = { path: '/orders/42' }
  const first = await talk({ during: 'build', context })
  const at = first.snapshots.find((s) => s.orchestrator?.queued) as RunSnapshot
  assert.equal(at.orchestrator?.visits.length, 1)
  assert.deepEqual(at.orchestrator?.queued, [{ context }])
  const again = await talk({ from: at, say: ['and round'] })
  assert.deepEqual(again.calls, ['editor', 'node:ship', 'synthesizer'])
  assert.match(again.infos[0].user, /make it blue[^]*and round/)
  assert.deepEqual(again.delivered, [`step:${SAID}`, 'step:and round'])
  assert.deepEqual(
    ofType(again.events, 'page.context').map((e) => e.keys),
    [['path']],
  )
  const decided = again.snapshots.find((s) => s.userUpdates?.[0].reconciled) as RunSnapshot
  assert.equal(decided.orchestrator?.queued, undefined)
  assert.deepEqual(decided.userUpdates, [
    { text: SAID, reconciled: true },
    { text: 'and round', reconciled: true },
  ])
  // From the checkpoint of the decision on, it is never asked about again.
  const third = await talk({ from: decided })
  assert.deepEqual(third.calls, ['node:ship', 'synthesizer'])
  assert.deepEqual(third.delivered, [])
})

test('messages: a checkpoint with a decided one and a queued one - only the queued one is asked about', async () => {
  const first = await talk({
    graph: FIVE,
    during: 'a',
    editor: (n, control) => void (n === 1 && control.send('and round')),
  })
  const at = first.snapshots.find((s) => s.userUpdates?.[0].reconciled) as RunSnapshot
  assert.deepEqual(at.userUpdates, [
    { text: SAID, reconciled: true },
    { text: 'and round', reconciled: false },
  ])
  assert.deepEqual(at.orchestrator?.queued, [{}])
  const again = await talk({ from: at, alone: true })
  assert.deepEqual(
    ofType(again.events, 'message.queued').map((e) => e.text),
    ['and round'],
  )
  assert.equal(editorsTold(again.infos), 0)
  assert.equal(editorsTold(again.infos, 'and round'), 1)
  assert.deepEqual(again.delivered, ['step:and round'])
  assert.deepEqual(again.snapshots.at(-1)?.userUpdates, [
    { text: SAID, reconciled: true },
    { text: 'and round', reconciled: true },
  ])
})

test('messages: the page context of a queued one is cleaned before it is saved', async () => {
  const r = await talk(
    { during: 'build', context: { path: '/orders/42', card: 'CARD-4242' } },
    { pageContext: { exclude: ['card'] } },
  )
  const at = r.snapshots.find((s) => s.orchestrator?.queued)
  assert.deepEqual(at?.orchestrator?.queued, [{ context: { path: '/orders/42' } }])
  // A marker no random id or time can hold by chance.
  assert.ok(!JSON.stringify(r.snapshots).includes('CARD-4242'))
})

test('messages: one from another tab is still from there after a resume', async () => {
  const first = await talk({ graph: FIVE, during: 'a' })
  const at = first.snapshots.find((s) => s.orchestrator?.queued) as RunSnapshot
  const origin = 'another-tab' as const
  const from = { ...at, orchestrator: { ...at.orchestrator, queued: [{ origin }] } } as RunSnapshot
  // No edits: it stays queued, so the resumed run's own checkpoints keep it too.
  const again = await talk({ from }, { orchestrator: { maxEdits: 0 } })
  assert.equal(ofType(again.events, 'message.queued')[0].origin, origin)
  assert.equal(ofType(again.events, 'message.delivered')[0].origin, origin)
  const going = again.snapshots.filter((s) => s.status === 'executing')
  assert.deepEqual(going.at(-1)?.orchestrator?.visits.length, 5)
  assert.deepEqual(going.at(-1)?.orchestrator?.queued, [{ origin }])
})

test('messages: with steerNodes a failing editor is asked at every wave with a message', async () => {
  const r = await talk(
    {
      graph: FIVE,
      during: 'a',
      editor: (n, control) => {
        if (n < 4) control.send(`more ${n}`)
        return down()
      },
    },
    { orchestrator: { steerNodes: true } },
  )
  assert.equal(r.calls.filter((c) => c === 'editor').length, 4)
})

test('messages: an editor that is down is asked twice, not at every wave; a success counts anew', async () => {
  const r = await talk({ graph: FIVE, during: 'a', editor: down })
  assert.equal(editorsTold(r.infos), 2)
  assert.equal(ofType(r.events, 'error').filter((e) => e.phase === 'replan').length, 2)
  assert.deepEqual(r.delivered, [`final:${SAID}`])
  const up = await talk({
    graph: FIVE,
    during: 'a',
    editor: (n, control) => {
      if (n === 2) control.send('and round')
      return n % 2 ? down() : undefined
    },
  })
  assert.deepEqual(up.delivered, [`step:${SAID}`, 'step:and round'])
  assert.equal(up.calls.filter((c) => c === 'editor').length, 4)
  // A call made for another reason takes the message with it.
  const wave = await talk(
    { graph: FIVE, during: 'a', editor: (n) => (n < 3 ? down() : undefined) },
    { orchestrator: { reviseOn: ['message', 'wave'] } },
  )
  const asked = wave.infos.filter((i) => callOf(i) === 'editor')
  assert.equal(editorsTold(asked.slice(0, 3)), 3)
  assert.deepEqual(wave.delivered, [`step:${SAID}`])
})

test('messages: "no edits left" is said once a run', async () => {
  const warned: string[] = []
  await talk(
    { graph: FIVE, during: 'a' },
    {
      orchestrator: { maxEdits: 0 },
      logger: { warn: (...args: unknown[]) => void warned.push(args.join(' ')) } as never,
    },
  )
  assert.equal(warned.filter((w) => w.includes('no edits left')).length, 1)
})

test('messages: several at once are all weighed, all delivered', async () => {
  const r = await talk({ during: 'build', say: ['and round'] })
  assert.equal(r.calls.filter((c) => c === 'editor').length, 1)
  assert.equal(editorsTold(r.infos), 1)
  assert.equal(editorsTold(r.infos, 'and round'), 1)
  assert.deepEqual(r.delivered, ['step:and round', `step:${SAID}`])
})

test('messages: a message beside a failed node is weighed with it', async () => {
  const r = await talk({
    during: 'build',
    node: (id) => ({ text: id === 'build' ? '[BLOCKER] the builder is down' : 'Done.' }),
    editor: () => fixer(),
  })
  assert.deepEqual(
    ofType(r.events, 'orchestrator.edit').map((e) => e.trigger),
    ['failure'],
  )
  assert.equal(editorsTold(r.infos), 1)
  assert.deepEqual(r.delivered, [`step:${SAID}`])
  // Kept, or an edit that was refused: no revision is recorded, the message is decided all the same.
  for (const answer of [
    { mode: 'keep', reason: 'fine' },
    { mode: 'edit', reason: 'nothing', ops: [] },
  ]) {
    const kept = await talk({
      during: 'build',
      node: (id) => ({ text: id === 'build' ? '[BLOCKER] the builder is down' : 'Done.' }),
      editor: () => answer,
    })
    assert.equal(editorsTold(kept.infos), 1)
    assert.deepEqual(kept.delivered, [`step:${SAID}`])
  }
})

test('messages: a decided one brings its page context and is kept in the memory', async () => {
  const memory = new MemoryStore()
  const r = await talk({ during: 'build', context: { path: '/orders/42' } }, { memory })
  const decided = r.snapshots.find((s) => s.userUpdates?.[0].reconciled)
  assert.deepEqual(decided?.pageContext?.entries, [['path', '/orders/42']])
  assert.match(r.infos.at(-1)?.user ?? '', /orders\/42/)
  const kept = (await memory.load('default')).filter((m) => m.role === 'user')
  assert.equal(kept.length, 2)
  assert.match(String(kept[1].content), /make it blue/)
})

test('messages: without a persistence the message is delivered all the same', async () => {
  const r = await talk({ during: 'build' }, { persistence: undefined })
  assert.deepEqual(r.delivered, [`step:${SAID}`])
})
