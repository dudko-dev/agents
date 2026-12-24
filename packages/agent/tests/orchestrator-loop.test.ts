import assert from 'node:assert/strict'
import test from 'node:test'
import { tool } from 'ai'
import { z } from 'zod'
import type { AgentEvent, IAgentConfig, IRunSnapshot } from '../src/index.ts'
import { collect, config, ofType, planJson, stageOf, withLlm } from './helpers/loop.ts'
import { hasToolResult, systemOf, userOf, type IChatRequest } from './helpers/openai-server.ts'

// The Orchestrator mode over real sockets: the scripted endpoint answers the graph planner ("You
// are the Orchestrator"), each node's agent (an executor request that names its node), the route
// calls ("You are the Router") and the synthesizer. The endpoint's log says which calls ran.

type Call = 'orchestrator' | 'editor' | 'triage' | `node:${string}` | ReturnType<typeof stageOf>
const nodeOf = (req: IChatRequest): string | undefined =>
  /You are the node "([^"]+)"/.exec(userOf(req))?.[1]
const callOf = (req: IChatRequest): Call => {
  const system = systemOf(req)
  if (system.includes('You are the Orchestrator')) return 'orchestrator'
  if (system.includes('You are the Graph Editor')) return 'editor'
  if (system.includes('You are the Triage')) return 'triage'
  const stage = stageOf(req)
  if (stage === 'executor') {
    const node = nodeOf(req)
    if (node) return `node:${node}`
  }
  return stage
}

// research (lookup) → write → review; review: revise → write, approve → publish.
const GRAPH = {
  thought: 'Research, write, have it reviewed, publish.',
  entry: 'research',
  nodes: [
    {
      id: 'research',
      role: 'Finds the facts',
      instructions: 'Look the facts up.',
      tools: ['lookup', 'no_such_tool'],
    },
    { id: 'write', role: 'Writes the text', instructions: 'Write it from the facts.' },
    {
      id: 'review',
      role: 'Reviews the text',
      instructions: 'Approve it or send it back.',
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

const lookup = () =>
  tool({
    description: 'Look it up',
    inputSchema: z.object({}),
    execute: async () => ({ fact: 42 }),
  })
const write = () =>
  tool({ description: 'Write a file', inputSchema: z.object({}), execute: async () => 'ok' })

const script = (
  graph: unknown,
  extra: (req: IChatRequest) => string | undefined = () => undefined,
) => {
  let routes = 0
  return (req: IChatRequest) => {
    const own = extra(req)
    if (own !== undefined) return { text: own }
    const call = callOf(req)
    if (call === 'orchestrator') return { text: JSON.stringify(graph) }
    if (call === 'editor') return { text: JSON.stringify({ mode: 'keep', reason: 'fine' }) }
    if (call === 'route') {
      routes += 1
      return {
        text: JSON.stringify(
          routes === 1
            ? { route: 'revise', reason: 'too short' }
            : { route: 'approve', reason: 'good' },
        ),
      }
    }
    if (call === 'node:research') {
      return hasToolResult(req)
        ? { text: 'The fact is 42.' }
        : { toolCalls: [{ name: 'lookup', args: {} }] }
    }
    if (call.startsWith('node:')) return { text: `${call.slice(5)} done.` }
    if (call === 'planner') return { text: planJson([{ id: 's1' }]) }
    if (call === 'replanner') return { text: JSON.stringify({ mode: 'finish', reason: 'ok' }) }
    if (call === 'synthesizer') return { text: 'The synthesized answer.' }
    return { text: 'Plan step done.' }
  }
}

const run = async (
  reply: ReturnType<typeof script>,
  extra: Partial<IAgentConfig> = {},
  input = 'Write a note about the fact.',
  watch: (event: AgentEvent) => void = () => {},
) => {
  let out:
    | {
        calls: Call[]
        events: AgentEvent[]
        text: string
        requests: IChatRequest[]
        snapshots: IRunSnapshot[]
      }
    | undefined
  await withLlm(reply, async ({ llm, open }) => {
    const snapshots: IRunSnapshot[] = []
    const agent = await open(
      config(llm.baseURL, {
        tools: { lookup: lookup(), write_file: write() },
        llmMaxRetries: 0,
        mode: 'orchestrator',
        persistence: {
          onStepComplete: (s) => void snapshots.push(structuredClone(s)),
          onRunComplete: (s) => void snapshots.push(structuredClone(s)),
        },
        ...extra,
      }),
    )
    const { events, onEvent } = collect()
    const result = await agent.run({
      input,
      onEvent: (event) => {
        onEvent(event)
        watch(event)
      },
    })
    out = {
      calls: llm.requests.map(callOf),
      events,
      text: result.text,
      requests: llm.requests,
      snapshots,
    }
  })
  return out!
}

test('orchestrator: the graph runs on the engine - nodes, a review loop, the synthesizer', async () => {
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
  assert.equal(r.text, 'The synthesized answer.')
  // No plan-mode stage ran.
  assert.ok(!r.calls.includes('planner') && !r.calls.includes('replanner'))
  // The events: the graph, then the plan for older consumers, the engine's events.
  const graph = ofType(r.events, 'orchestrator.graph')
  assert.equal(graph.length, 1)
  assert.equal(graph[0].version, 1)
  assert.deepEqual(
    graph[0].definition.nodes.map((n) => n.id),
    ['research', 'write', 'review', 'publish'],
  )
  // The unknown tool was dropped (a warning), the known one kept.
  assert.deepEqual(graph[0].graph.nodes[0].tools, ['lookup'])
  assert.ok(
    ofType(r.events, 'log').some((e) => /unknown tool\(s\) dropped: no_such_tool/.test(e.message)),
  )
  const plan = ofType(r.events, 'plan.created')[0].plan
  assert.deepEqual(
    plan.steps.map((s) => s.id),
    ['research', 'write', 'review', 'publish'],
  )
  const finished = ofType(r.events, 'pipeline.node.finished').map((e) => `${e.nodeId}#${e.visit}`)
  assert.deepEqual(finished, [
    'research#1',
    'write#1',
    'review#1',
    'write#2',
    'review#2',
    'publish#1',
  ])
  // A cap ends the run: onLimit 'stop', the settings' visit cap.
  assert.deepEqual(graph[0].definition.limits, { maxNodeVisits: 3, maxRuns: 48, onLimit: 'stop' })
  // The node agents' events come as helpers' (older UIs show them), tagged with the node.
  const starts = ofType(r.events, 'subagent.start')
  assert.deepEqual(
    starts.map((e) => `${e.nodeId}#${e.visit}`),
    ['research#1', 'write#1', 'review#1', 'write#2', 'review#2', 'publish#1'],
  )
  // research has the tool it named; write named none: the read-only ones (none here).
  assert.deepEqual(starts[0].tools, ['lookup'])
  assert.deepEqual(starts[1].tools, [])
  // The final snapshot keeps the graph and every visit, in order.
  const last = r.snapshots.at(-1) as IRunSnapshot
  assert.equal(last.status, 'complete')
  assert.equal(last.orchestrator?.visits.length, 6)
  assert.deepEqual(
    last.trace.map((s) => s.step.id),
    finished,
  )
  assert.equal(last.trace[0].toolCalls[0]?.name, 'lookup')
  // A node's usage is charged as it arrives.
  assert.ok(ofType(r.events, 'usage').some((e) => e.phase === 'subagent'))
})

test('orchestrator: a node only gets the tools it names - a write tool is never given by default', async () => {
  let seen: string[] | undefined
  const r = await run(
    script({
      thought: 't',
      entry: 'a',
      nodes: [{ id: 'a', role: 'A', instructions: 'do it' }],
      edges: [],
    }),
    {
      tools: {
        lookup: Object.assign(lookup(), { readOnly: true }),
        write_file: write(),
      },
      synthesize: 'auto',
    },
  )
  seen = ofType(r.events, 'subagent.start')[0].tools
  assert.deepEqual(seen, ['lookup'])
  // One terminal visit and synthesize 'auto': its words are the answer, no synthesizer.
  assert.deepEqual(r.calls, ['orchestrator', 'node:a'])
  assert.equal(r.text, 'a done.')
  // The node's request carries the tool definitions it was given, and no other.
  const nodeReq = r.requests[1] as IChatRequest & { tools?: { function: { name: string } }[] }
  assert.deepEqual(
    (nodeReq.tools ?? []).map((t) => t.function?.name),
    ['lookup'],
  )
})

test('orchestrator: an invalid graph is repaired once with its problems', async () => {
  const bad = {
    ...GRAPH,
    // review loops back with no way out
    edges: [
      { from: 'research', to: 'write' },
      { from: 'write', to: 'review' },
      { from: 'review', to: 'write', when: 'route', label: 'revise' },
      { from: 'review', to: 'publish', when: 'route', label: 'approve' },
      { from: 'publish', to: 'research' },
    ],
  }
  let asked = 0
  const r = await run(
    script(GRAPH, (req) => {
      if (callOf(req) !== 'orchestrator') return undefined
      asked += 1
      return JSON.stringify(asked === 1 ? bad : GRAPH)
    }),
  )
  assert.equal(asked, 2)
  assert.match(userOf(r.requests[1]), /could not run/)
  assert.match(userOf(r.requests[1]), /no last node/)
  assert.equal(ofType(r.events, 'orchestrator.graph').length, 1)
  assert.equal(ofType(r.events, 'orchestrator.fallback').length, 0)
})

test('orchestrator: a graph still invalid after the repair falls back to the plan mode', async () => {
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
  const fallback = ofType(r.events, 'orchestrator.fallback')
  assert.equal(fallback.length, 1)
  assert.match(fallback[0].reason, /even after a repair/)
  assert.ok(fallback[0].issues?.some((i) => /no last node|no edge out/.test(i)))
  assert.deepEqual(r.calls, ['orchestrator', 'orchestrator', 'planner', 'executor', 'synthesizer'])
  assert.equal(ofType(r.events, 'orchestrator.graph').length, 0)
  assert.equal(r.text, 'The synthesized answer.')
})

test('orchestrator: a planner that cannot be read falls back too - the run does not fail', async () => {
  const r = await run(
    script(GRAPH, (req) => (callOf(req) === 'orchestrator' ? 'no json' : undefined)),
  )
  assert.equal(ofType(r.events, 'orchestrator.fallback').length, 1)
  assert.equal(r.calls[0], 'orchestrator')
  assert.ok(r.calls.includes('planner'))
  assert.equal(r.text, 'The synthesized answer.')
})

test('orchestrator: an empty graph (small talk) is answered at once', async () => {
  const r = await run(
    script({ thought: 'A greeting.', entry: '', nodes: [], edges: [] }),
    {},
    'Hi!',
  )
  assert.deepEqual(r.calls, ['orchestrator', 'synthesizer'])
  assert.equal(ofType(r.events, 'orchestrator.fallback').length, 0)
})

test("mode: 'auto' - the triage may choose a graph, a plan or one step", async () => {
  const triage = (route: string) => (req: IChatRequest) =>
    callOf(req) === 'triage' ? JSON.stringify({ route, reason: 'because' }) : undefined
  const graph = await run(script(GRAPH, triage('graph')), { mode: 'auto' })
  assert.deepEqual(graph.calls.slice(0, 2), ['triage', 'orchestrator'])
  const decided = ofType(graph.events, 'triage.decided')[0]
  assert.equal(decided.mode, 'orchestrator')
  // The question offers the third answer.
  assert.match(systemOf(graph.requests[0]), /"graph"/)
  const plan = await run(script(GRAPH, triage('plan')), { mode: 'auto' })
  assert.deepEqual(plan.calls.slice(0, 2), ['triage', 'planner'])
  assert.equal(ofType(plan.events, 'triage.decided')[0].mode, undefined)
  const direct = await run(script(GRAPH, triage('direct')), { mode: 'auto' })
  assert.deepEqual(direct.calls.slice(0, 2), ['triage', 'executor'])
})

test("mode 'plan' (the default) never asks for a graph; planning 'auto' keeps its two answers", async () => {
  const r = await run(script(GRAPH), { mode: undefined, planning: 'auto' })
  assert.equal(r.calls.includes('orchestrator'), false)
  assert.doesNotMatch(systemOf(r.requests[0]), /"graph"/)
})

test('orchestrator: a bad mode or setting is refused when the agent is created', async () => {
  await withLlm(script(GRAPH), async ({ llm, open }) => {
    await assert.rejects(
      open(config(llm.baseURL, { mode: 'graph' as never })),
      /mode must be 'plan' \| 'orchestrator' \| 'auto'/,
    )
    await assert.rejects(
      open(config(llm.baseURL, { orchestrator: { maxNodeVisits: 11 } })),
      /orchestrator.maxNodeVisits must be a whole number >= 1 and <= 10/,
    )
  })
})

test('orchestrator: a resume answers the finished visits from the snapshot and runs the rest', async () => {
  const first = await run(script(GRAPH))
  // The checkpoint after write#1: research#1 and write#1 are done.
  const at = first.snapshots.find(
    (s) => s.status === 'executing' && s.orchestrator?.visits.length === 2,
  )
  assert.ok(at)
  await withLlm(script(GRAPH), async ({ llm, open }) => {
    const agent = await open(
      config(llm.baseURL, {
        tools: { lookup: lookup(), write_file: write() },
        llmMaxRetries: 0,
        mode: 'orchestrator',
        persistence: { loadRun: async () => structuredClone(at) },
      }),
    )
    const { events, onEvent } = collect()
    const result = await agent.run({ input: '', resumeFromRunId: at.runId, onEvent })
    const calls = llm.requests.map(callOf)
    // No graph call, no research or first write: they are on record.
    assert.deepEqual(calls, [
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

const criticLoop = (scoreLast: string, criteriaAfter?: Promise<unknown>) => {
  let scores = 0
  return (req: IChatRequest) => {
    const call = callOf(req)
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
    if (call === 'node:criteria') return { text: 'criteria done.', after: criteriaAfter }
    if (call.startsWith('node:')) return { text: `${call.slice(5)} done.` }
    if (call === 'synthesizer') return { text: 'The synthesized answer.' }
    return { text: 'ok' }
  }
}

test('orchestrator: a critic loop ends in the builder - the last pass is held to "approve"', async () => {
  // `pick` and `criteria` run side by side, and which of them finishes first is the network's to
  // say: criteria's reply is held until pick has finished, so that the order below is fixed.
  let picked!: () => void
  const pickFinished = new Promise<void>((resolve) => (picked = resolve))
  const r = await run(
    criticLoop(`**Итоговая оценка**\n${TABLE}\n[BLOCKER] no sources to cite`, pickFinished),
    undefined,
    undefined,
    (e) => {
      if (e.type === 'pipeline.node.finished' && e.nodeId === 'pick') picked()
    },
  )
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
  const criticReq = r.requests[r.calls.indexOf('node:critic')]
  assert.match(userOf(criticReq), /Open \(not fixed in this run\)/)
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
  const synth = userOf(r.requests[r.calls.lastIndexOf('synthesizer')])
  assert.match(synth, /THE GRAPH DID NOT FINISH/)
  assert.match(synth, /Node "Scores the languages" \(score\) failed on its visit 3/)
  assert.match(
    synth,
    /Never run, so nothing they make was made: "Builds the HTML table" \(assemble\)/,
  )
})
