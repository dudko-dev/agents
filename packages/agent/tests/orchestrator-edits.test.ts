import assert from 'node:assert/strict'
import test from 'node:test'
import { tool } from 'ai'
import { z } from 'zod'
import { createRunControl } from '../src/control.ts'
import type { AgentEvent, IAgentConfig, IRunSnapshot } from '../src/index.ts'
import {
  applyGraphEdit,
  graphDiff,
  graphEditWidens,
  renderGraphDiff,
  resolveOrchestrator,
  type IGraphPlan,
  type IOrchestratorResources,
} from '../src/orchestrator-shared.ts'
import { collect, config, ofType, stageOf, withLlm } from './helpers/loop.ts'
import { hasToolResult, systemOf, userOf, type IChatRequest } from './helpers/openai-server.ts'

// The graph's edits while it runs (orchestrator.reviseOn): the pure rules (applyGraphEdit, what
// widens), then the loop over the scripted endpoint - the editor ("You are the Graph Editor") at a
// pause between waves, the engine's revise hook, the approval of a risky edit, the caps, the
// replay of edits on resume. Every guard here was mutation-checked.

const RES: IOrchestratorResources = {
  workers: [
    { name: 'light', description: 'cheap', kind: 'tier' },
    { name: 'far', description: 'a remote agent', kind: 'remote' },
  ],
  tools: [
    { name: 'lookup', description: 'Look up', readOnly: true },
    { name: 'save', description: 'Save', readOnly: false },
    { name: 'web_search', description: 'Search', readOnly: true, untrusted: true },
  ],
  mcpServers: [],
  skills: [],
  human: false,
}
const S = { maxTotalNodes: 6, maxNodeVisits: 3, defaultTools: 'read-only' as const }
const BASE: IGraphPlan = {
  thought: 't',
  entry: 'a',
  nodes: [
    { id: 'a', role: 'A', instructions: 'do a', tools: ['lookup'] },
    { id: 'b', role: 'B', instructions: 'do b' },
  ],
  edges: [{ from: 'a', to: 'b' }],
}
const codes = (r: ReturnType<typeof applyGraphEdit>) => r.issues.map((i) => i.code)

test('edit: a node that has run is frozen - never updated, never removed', () => {
  const ctx = { visited: { a: 1 }, resources: RES, settings: S }
  assert.deepEqual(
    codes(applyGraphEdit(BASE, [{ op: 'update_node', id: 'a', node: { instructions: 'x' } }], ctx)),
    ['frozen'],
  )
  assert.deepEqual(codes(applyGraphEdit(BASE, [{ op: 'remove_node', id: 'a' }], ctx)), ['frozen'])
  // A node that has not run may change, or go.
  const updated = applyGraphEdit(
    BASE,
    [{ op: 'update_node', id: 'b', node: { instructions: 'do b better' } }],
    ctx,
  )
  assert.deepEqual(codes(updated), [])
  assert.equal(updated.graph.nodes[1].instructions, 'do b better')
  const removed = applyGraphEdit(
    BASE,
    [
      { op: 'add_node', node: { id: 'c', role: 'C', instructions: 'c' } },
      { op: 'add_edge', from: ['a'], to: 'c' },
      { op: 'remove_node', id: 'b' },
    ],
    ctx,
  )
  assert.deepEqual(codes(removed), [])
  assert.deepEqual(
    removed.graph.nodes.map((n) => n.id),
    ['a', 'c'],
  )
  assert.equal(removed.added, 1)
})

test('edit: add_review makes a review loop and, for a node that ran, enqueues the reviewer', () => {
  const r = applyGraphEdit(BASE, [{ op: 'add_review', id: 'a' }], {
    visited: { a: 1 },
    resources: RES,
    settings: S,
  })
  assert.deepEqual(codes(r), [])
  const review = r.graph.nodes.find((n) => n.id === 'a-review')
  assert.equal(review?.kind, 'review')
  assert.deepEqual(
    review?.routes?.map((x) => x.label),
    ['approve', 'revise'],
  )
  assert.deepEqual(r.graph.edges, [
    { from: 'a-review', to: 'b', when: 'route', label: 'approve' },
    { from: 'a', to: 'a-review' },
    { from: 'a-review', to: 'a', when: 'route', label: 'revise' },
  ])
  assert.deepEqual(r.enqueue, [{ nodeId: 'a-review', from: ['a'] }])
})

test('edit: enqueue only from nodes that ran; visits at most the ceiling; at most maxTotalNodes', () => {
  const ctx = { visited: { a: 1 }, resources: RES, settings: S }
  assert.deepEqual(codes(applyGraphEdit(BASE, [{ op: 'enqueue', id: 'b', from: ['b'] }], ctx)), [
    'not-run',
  ])
  assert.deepEqual(applyGraphEdit(BASE, [{ op: 'enqueue', id: 'b', from: ['a'] }], ctx).enqueue, [
    { nodeId: 'b', from: ['a'] },
  ])
  assert.deepEqual(codes(applyGraphEdit(BASE, [{ op: 'set_visits', visits: 4 }], ctx)), ['visits'])
  const many = Array.from({ length: 5 }, (_, i) => ({
    op: 'add_node' as const,
    node: { id: `n${i}`, role: 'n', instructions: 'n' },
  }))
  assert.ok(codes(applyGraphEdit(BASE, many, ctx)).includes('max-total-nodes'))
  // A node id that is taken is refused, not renamed.
  assert.deepEqual(
    codes(
      applyGraphEdit(
        BASE,
        [{ op: 'add_node', node: { id: 'b', role: 'x', instructions: 'x' } }],
        ctx,
      ),
    ),
    ['exists'],
  )
})

test('edit: the graph after an edit passes every check of a planned graph; unknown names dropped', () => {
  const ctx = { visited: {}, resources: RES, settings: S }
  // b → a makes a loop with no way out.
  assert.ok(
    codes(applyGraphEdit(BASE, [{ op: 'add_edge', from: ['b'], to: 'a' }], ctx)).includes(
      'no-terminal',
    ),
  )
  const r = applyGraphEdit(
    BASE,
    [
      { op: 'add_node', node: { id: 'c', role: 'C', instructions: 'c', tools: ['rm_rf', 'save'] } },
      { op: 'add_edge', from: ['b'], to: 'c' },
    ],
    ctx,
  )
  assert.deepEqual(codes(r), [])
  assert.deepEqual(r.graph.nodes[2].tools, ['save'])
  assert.ok(r.warnings.some((w) => w.includes('rm_rf')))
  // A secret in an added node's instructions.
  const key = 'sk-' + 'A1b2C3d4E5f6G7h8I9j0'
  assert.deepEqual(
    codes(
      applyGraphEdit(
        BASE,
        [
          { op: 'add_node', node: { id: 'c', role: 'C', instructions: key } },
          { op: 'add_edge', from: ['b'], to: 'c' },
        ],
        ctx,
      ),
    ),
    ['secret'],
  )
})

test('widens: a write or untrusted tool, a remote worker, more visits, a writer run again', () => {
  const s = { maxNodeVisits: 3, defaultTools: 'read-only' as const }
  const add = (node: object) =>
    applyGraphEdit(
      BASE,
      [
        { op: 'add_node', node: node as never },
        { op: 'add_edge', from: ['b'], to: 'c' },
      ],
      {
        visited: {},
        resources: RES,
        settings: S,
      },
    ).graph
  assert.deepEqual(
    graphEditWidens(
      BASE,
      add({ id: 'c', role: 'c', instructions: 'c', tools: ['lookup'] }),
      [],
      RES,
      s,
    ),
    [],
  )
  assert.deepEqual(
    graphEditWidens(
      BASE,
      add({ id: 'c', role: 'c', instructions: 'c', tools: ['save'] }),
      [],
      RES,
      s,
    ),
    ['node "c" gets save'],
  )
  assert.deepEqual(
    graphEditWidens(
      BASE,
      add({ id: 'c', role: 'c', instructions: 'c', tools: ['web_search'] }),
      [],
      RES,
      s,
    ),
    ['node "c" gets web_search'],
  )
  assert.deepEqual(
    graphEditWidens(
      BASE,
      add({ id: 'c', role: 'c', instructions: 'c', worker: 'far' }),
      [],
      RES,
      s,
    ),
    ['node "c" runs on far'],
  )
  // No tools named and defaultTools 'all': every tool.
  assert.deepEqual(
    graphEditWidens(BASE, add({ id: 'c', role: 'c', instructions: 'c' }), [], RES, {
      ...s,
      defaultTools: 'all',
    }),
    ['node "c" gets save, web_search'],
  )
  assert.deepEqual(
    graphEditWidens(BASE, { ...BASE, maxNodeVisits: 3 }, [], RES, { ...s, maxNodeVisits: 2 }),
    ['visits per node up to 3'],
  )
  const writer: IGraphPlan = {
    ...BASE,
    nodes: [BASE.nodes[0], { ...BASE.nodes[1], tools: ['save'] }],
  }
  assert.deepEqual(graphEditWidens(writer, writer, [{ nodeId: 'b' }], RES, s), [
    'node "b" runs again (it can write)',
  ])
})

test('diff: added, changed, removed nodes and edges, as lines', () => {
  const after: IGraphPlan = {
    ...BASE,
    nodes: [BASE.nodes[0], { id: 'c', role: 'C', instructions: 'c' }],
    edges: [{ from: 'a', to: 'c', when: 'route', label: 'go' }],
  }
  assert.deepEqual(renderGraphDiff(graphDiff(BASE, after)), [
    '+ node c',
    '- node b',
    '+ edge a→c (route: go)',
    '- edge a→b',
  ])
})

test('settings: reviseOn', () => {
  assert.deepEqual(resolveOrchestrator(undefined).reviseOn, ['failure', 'review', 'message'])
  assert.deepEqual(resolveOrchestrator({ reviseOn: [] }).reviseOn, [])
  assert.throws(() => resolveOrchestrator({ reviseOn: ['always' as never] }), /reviseOn/)
})

// ── the loop ─────────────────────────────────────────────────────────────

type Call = string
const nodeOf = (req: IChatRequest): string | undefined =>
  /You are the node "([^"]+)"/.exec(userOf(req))?.[1]
const callOf = (req: IChatRequest): Call => {
  const system = systemOf(req)
  if (system.includes('You are the Orchestrator')) return 'orchestrator'
  if (system.includes('You are the Graph Editor')) return 'editor'
  const stage = stageOf(req)
  const node = stage === 'executor' ? nodeOf(req) : undefined
  return node ? `node:${node}` : stage
}

// build → ship. build throws on its first visit (its tool fails the run's step hard).
const GRAPH = {
  thought: 'Build, then ship.',
  entry: 'build',
  nodes: [
    { id: 'build', role: 'Builds', instructions: 'Build it.', tools: ['lookup'] },
    { id: 'ship', role: 'Ships', instructions: 'Ship it.' },
  ],
  edges: [{ from: 'build', to: 'ship' }],
}
const FIX = {
  mode: 'edit',
  reason: 'build failed: try a fixer, then ship',
  ops: [
    { op: 'add_node', node: { id: 'fixer', role: 'Fixes', instructions: 'Fix the build.' } },
    { op: 'add_edge', from: ['fixer'], to: ['ship'][0] },
    { op: 'enqueue', id: 'fixer', from: ['build'] },
  ],
}

interface IScript {
  editor?: (n: number, req: IChatRequest) => unknown
  // The node agent whose first executor call fails the run (the endpoint answers an error).
  failing?: string
  // ... or says it cannot be done ([BLOCKER]) instead.
  blocker?: boolean
}
const script = ({ editor, failing, blocker }: IScript) => {
  let edits = 0
  const failed = new Set<string>()
  return (req: IChatRequest) => {
    const call = callOf(req)
    if (call === 'orchestrator') return { text: JSON.stringify(GRAPH) }
    if (call === 'editor') {
      edits += 1
      return { text: JSON.stringify(editor?.(edits, req) ?? { mode: 'keep', reason: 'ok' }) }
    }
    if (failing && call === `node:${failing}` && !failed.has(failing)) {
      failed.add(failing)
      return blocker
        ? { text: '[BLOCKER] the builder is down' }
        : { status: 401, text: 'the builder is down' }
    }
    if (call.startsWith('node:')) {
      if (call === 'node:build' && !hasToolResult(req)) {
        return { toolCalls: [{ name: 'lookup', args: {} }] }
      }
      return { text: `${call.slice(5)} done.` }
    }
    return { text: 'The synthesized answer.' }
  }
}

const lookup = (name = 'lookup') =>
  Object.assign(
    tool({ description: name, inputSchema: z.object({}), execute: async () => ({ ok: 1 }) }),
    { readOnly: true },
  )

const run = async (s: IScript, extra: Partial<IAgentConfig> = {}, options: object = {}) => {
  let out:
    | {
        calls: Call[]
        events: AgentEvent[]
        text: string
        requests: IChatRequest[]
        snapshots: IRunSnapshot[]
      }
    | undefined
  await withLlm(script(s) as never, async ({ llm, open }) => {
    const snapshots: IRunSnapshot[] = []
    const agent = await open(
      config(llm.baseURL, {
        tools: { lookup: lookup() },
        llmMaxRetries: 0,
        mode: 'orchestrator',
        persistence: {
          onStepComplete: (snap) => void snapshots.push(structuredClone(snap)),
          onRunComplete: (snap) => void snapshots.push(structuredClone(snap)),
        },
        ...extra,
      }),
    )
    const { events, onEvent } = collect()
    const result = await agent.run({ input: 'Build and ship it.', onEvent, ...options })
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

test('edits: a failed visit asks the editor; its edit is applied by the engine and the run goes on', async () => {
  const r = await run({ failing: 'build', editor: () => FIX })
  assert.deepEqual(r.calls, [
    'orchestrator',
    'node:build',
    'editor',
    'node:fixer',
    'node:ship',
    'synthesizer',
  ])
  const edit = ofType(r.events, 'orchestrator.edit')
  assert.deepEqual(
    edit.map((e) => [e.status, e.trigger, e.version]),
    [['applied', 'failure', 2]],
  )
  assert.deepEqual(edit[0].diff, ['+ node fixer', '+ edge fixer→ship'])
  const revised = ofType(r.events, 'pipeline.revised')
  assert.equal(revised.length, 1)
  assert.equal(revised[0].version, 2)
  // The editor was told what failed, and the answers as data.
  const asked = userOf(r.requests[2])
  assert.match(asked, /node "build" \(visit 1\) failed/)
  // The failed visit is in the trace, blocked; the snapshot keeps the version and the revision.
  const last = r.snapshots.at(-1) as IRunSnapshot
  assert.equal(last.trace[0].blocked, true)
  assert.equal(last.orchestrator?.versions?.length, 1)
  assert.equal(last.orchestrator?.revisions?.[0].atWave, 1)
  assert.equal(r.text, 'The synthesized answer.')
})

test('edits: an editor that keeps the graph after a failure - the graph fails, the run does not', async () => {
  const r = await run({ failing: 'build' })
  assert.deepEqual(r.calls, ['orchestrator', 'node:build', 'editor', 'synthesizer'])
  assert.ok(ofType(r.events, 'error').some((e) => e.phase === 'execute'))
})

test('edits: an edit that breaks a rule is refused, and the editor is told why next time', async () => {
  const r = await run({
    failing: 'build',
    editor: (n) =>
      n === 1
        ? {
            mode: 'edit',
            reason: 'change build',
            ops: [{ op: 'update_node', id: 'build', node: { instructions: 'x' } }],
          }
        : { mode: 'keep', reason: 'ok' },
  })
  const edit = ofType(r.events, 'orchestrator.edit')
  assert.deepEqual(
    edit.map((e) => e.status),
    ['refused'],
  )
  assert.match(edit[0].issues?.[0] ?? '', /frozen/)
  assert.equal(ofType(r.events, 'pipeline.revised').length, 0)
})

test('edits: a widening edit is asked under ask-writes, refused when the person says no', async () => {
  const asked: string[] = []
  const r = await run(
    {
      failing: 'build',
      editor: () => ({
        ...FIX,
        ops: [
          {
            op: 'add_node',
            node: { id: 'fixer', role: 'Fixes', instructions: 'Fix.', tools: ['save'] },
          },
          { op: 'add_edge', from: ['fixer'], to: 'ship' },
          { op: 'enqueue', id: 'fixer', from: ['build'] },
        ],
      }),
    },
    {
      tools: {
        lookup: lookup(),
        save: tool({ description: 'save', inputSchema: z.object({}), execute: async () => 'ok' }),
      },
      toolApproval: {
        mode: 'ask-writes',
        onRequest: (req) => {
          asked.push(req.toolName)
          return { approved: false }
        },
      },
    },
  )
  assert.deepEqual(asked, ['orchestrator.edit'])
  assert.deepEqual(
    ofType(r.events, 'orchestrator.edit').map((e) => e.status),
    ['pending-approval', 'refused'],
  )
  assert.deepEqual(ofType(r.events, 'orchestrator.edit')[0].widens, ['node "fixer" gets save'])
  assert.equal(ofType(r.events, 'pipeline.revised').length, 0)
})

test("edits: under 'autopilot' nothing is asked; under 'read-only' a widening edit is refused", async () => {
  const widening = () => ({
    ...FIX,
    ops: [
      {
        op: 'add_node',
        node: { id: 'fixer', role: 'Fixes', instructions: 'Fix.', tools: ['save'] },
      },
      { op: 'add_edge', from: ['fixer'], to: 'ship' },
      { op: 'enqueue', id: 'fixer', from: ['build'] },
    ],
  })
  const tools = {
    lookup: lookup(),
    save: tool({ description: 'save', inputSchema: z.object({}), execute: async () => 'ok' }),
  }
  let asked = 0
  const auto = await run(
    { failing: 'build', editor: widening },
    {
      tools,
      toolApproval: { mode: 'autopilot', onRequest: () => ((asked += 1), { approved: false }) },
    },
  )
  assert.equal(asked, 0)
  assert.equal(ofType(auto.events, 'pipeline.revised').length, 1)
  const ro = await run(
    { failing: 'build', editor: widening },
    { tools, toolApproval: { mode: 'read-only' } },
  )
  assert.equal(ofType(ro.events, 'pipeline.revised').length, 0)
  assert.equal(ofType(ro.events, 'orchestrator.edit').at(-1)?.status, 'refused')
})

test('edits: after a visit that read untrusted input, even a narrowing edit is asked (tainted)', async () => {
  const asked: unknown[] = []
  const r = await run(
    { editor: () => FIX },
    {
      tools: { lookup: lookup(), web_search: lookup('web_search') },
      orchestrator: { reviseOn: ['wave'] },
      toolApproval: {
        mode: 'ask-writes',
        onRequest: (req) => {
          asked.push(req.input)
          return { approved: true }
        },
      },
    },
  )
  // build used lookup only: not tainted. Now make build use web_search.
  assert.equal(asked.length, 0)
  const t = await withTaint()
  assert.equal(t.asked.length, 1)
  assert.equal((t.asked[0] as { tainted?: boolean }).tainted, true)
  void r
})

const withTaint = async () => {
  const asked: unknown[] = []
  let out: AgentEvent[] = []
  const graph = {
    ...GRAPH,
    nodes: [{ ...GRAPH.nodes[0], tools: ['web_search'] }, GRAPH.nodes[1]],
  }
  await withLlm(
    ((req: IChatRequest) => {
      const call = callOf(req)
      if (call === 'orchestrator') return { text: JSON.stringify(graph) }
      if (call === 'editor') return { text: JSON.stringify(FIX) }
      if (call === 'node:build' && !hasToolResult(req)) {
        return { toolCalls: [{ name: 'web_search', args: {} }] }
      }
      if (call.startsWith('node:')) return { text: `${call.slice(5)} done.` }
      return { text: 'The synthesized answer.' }
    }) as never,
    async ({ llm, open }) => {
      const agent = await open(
        config(llm.baseURL, {
          tools: { lookup: lookup(), web_search: lookup('web_search') },
          llmMaxRetries: 0,
          mode: 'orchestrator',
          orchestrator: { reviseOn: ['wave'], maxEdits: 1 },
          toolApproval: {
            mode: 'ask-writes',
            onRequest: (req) => {
              asked.push(req.input)
              return { approved: true }
            },
          },
        }),
      )
      const { events, onEvent } = collect()
      await agent.run({ input: 'x', onEvent })
      out = events
    },
  )
  return { asked, events: out }
}

test('edits: at most maxEdits applied edits per run', async () => {
  const r = await run(
    {
      editor: (n) => ({
        mode: 'edit',
        reason: `add ${n}`,
        ops: [
          { op: 'add_node', node: { id: `x${n}`, role: 'x', instructions: 'x' } },
          { op: 'add_edge', from: ['build'], to: `x${n}` },
        ],
      }),
    },
    { orchestrator: { reviseOn: ['wave'], maxEdits: 1 } },
  )
  assert.equal(ofType(r.events, 'pipeline.revised').length, 1)
  assert.equal(r.calls.filter((c) => c === 'editor').length, 1)
  assert.ok(ofType(r.events, 'log').some((e) => /no edits left/.test(e.message)))
})

test('edits: reviseOn [] - the editor is never asked, a failure fails the graph', async () => {
  const r = await run({ failing: 'build', editor: () => FIX }, { orchestrator: { reviseOn: [] } })
  assert.equal(r.calls.includes('editor'), false)
})

test('edits: finish ends the graph - nothing more starts', async () => {
  const r = await run(
    { editor: () => ({ mode: 'finish', reason: 'enough' }) },
    { orchestrator: { reviseOn: ['wave'] } },
  )
  assert.deepEqual(r.calls, ['orchestrator', 'node:build', 'node:build', 'editor', 'synthesizer'])
  assert.ok(ofType(r.events, 'pipeline.node.skipped').some((e) => e.reason === 'removed'))
})

test("edits: the person's message at a pause asks the editor", async () => {
  const control = createRunControl()
  // Sent before the run starts: it waits for the first pause between waves.
  control.send('also add tests')
  const r = await run(
    {
      editor: (_n, req) => {
        assert.match(userOf(req), /the person wrote: also add tests/)
        return { mode: 'keep', reason: 'ok' }
      },
    },
    {},
    { control },
  )
  assert.equal(r.calls.filter((c) => c === 'editor').length, 1)
  assert.ok(ofType(r.events, 'message.delivered').some((e) => e.at === 'step'))
})

test('edits: a resume replays the applied edits at their waves, never asking the editor again', async () => {
  const first = await run({ failing: 'build', editor: () => FIX })
  const at = first.snapshots.find(
    (s) =>
      s.status === 'executing' &&
      s.orchestrator?.versions?.length === 1 &&
      s.orchestrator.visits.length === 1,
  ) as IRunSnapshot
  assert.ok(at, 'a checkpoint after the edit, before fixer ran')
  let out: Call[] = []
  let events: AgentEvent[] = []
  await withLlm(
    script({ editor: () => ({ mode: 'keep', reason: 'should not be asked' }) }) as never,
    async ({ llm, open }) => {
      const agent = await open(
        config(llm.baseURL, {
          tools: { lookup: lookup() },
          llmMaxRetries: 0,
          mode: 'orchestrator',
          persistence: { loadRun: async () => structuredClone(at) },
        }),
      )
      const c = collect()
      await agent.run({ input: '', resumeFromRunId: at.runId, onEvent: c.onEvent })
      out = llm.requests.map(callOf)
      events = c.events
    },
  )
  assert.deepEqual(out, ['node:fixer', 'node:ship', 'synthesizer'])
  assert.deepEqual(
    ofType(events, 'orchestrator.edit').map((e) => [e.status, e.version]),
    [['applied', 2]],
  )
})

test('edits: a secret in the reason of an edit refuses it', async () => {
  const key = 'sk-' + 'A1b2C3d4E5f6G7h8I9j0'
  const r = await run({ failing: 'build', editor: () => ({ ...FIX, reason: `use ${key}` }) })
  const edit = ofType(r.events, 'orchestrator.edit')
  assert.deepEqual(
    edit.map((e) => e.status),
    ['refused'],
  )
  assert.ok(edit[0].issues?.some((i) => /secret/.test(i)))
  assert.ok(!JSON.stringify(edit[0].issues).includes(key))
})

test('edits: a node whose last step says it cannot be done failed too', async () => {
  const r = await run({ failing: 'build', blocker: true, editor: () => FIX })
  assert.ok(r.calls.includes('editor'))
  assert.match(userOf(r.requests[r.calls.indexOf('editor')]), /could not do its job/)
  assert.equal(ofType(r.events, 'pipeline.revised').length, 1)
})
