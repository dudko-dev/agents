import assert from 'node:assert/strict'
import test from 'node:test'
import { tool } from 'ai'
import { z } from 'zod'
import type { IAgentConfig, IGraphPlan } from '../src/index.ts'
import type { PipelineRevisionView } from '../src/pipeline-engine.ts'
import { config, withLlm } from './helpers/loop.ts'
import { systemOf, userOf, type IChatRequest } from './helpers/openai-server.ts'

// The Orchestrator mode's calls for a host that runs the graph itself (a durable workflow):
// agent.planGraph and agent.proposeGraphEdit over the scripted endpoint - the planner ("You are
// the Orchestrator") and the editor ("You are the Graph Editor") of a run, nothing applied or
// approved, every node's tools spelled out. The guards are mutation-checked.

const readOnly = (name: string) =>
  Object.assign(
    tool({ description: name, inputSchema: z.object({}), execute: async () => ({ ok: 1 }) }),
    { readOnly: true },
  )
const writer = (name: string) =>
  tool({ description: name, inputSchema: z.object({}), execute: async () => ({ ok: 1 }) })

const GRAPH = {
  thought: 'Look it up, then write it down.',
  entry: 'find',
  nodes: [
    { id: 'find', role: 'Finds', instructions: 'Find it.', tools: ['lookup'] },
    { id: 'write', role: 'Writes', instructions: 'Write it.' },
  ],
  edges: [{ from: 'find', to: 'write' }],
}

const callOf = (req: IChatRequest): string => {
  const system = systemOf(req)
  if (system.includes('You are the Orchestrator')) return 'orchestrator'
  if (system.includes('You are the Graph Editor')) return 'editor'
  return 'other'
}

const open = async (
  replies: { orchestrator?: unknown[]; editor?: unknown[] },
  body: (ctx: {
    agent: Awaited<ReturnType<Parameters<Parameters<typeof withLlm>[1]>[0]['open']>>
    calls: () => string[]
    requests: () => IChatRequest[]
  }) => Promise<void>,
  extra: Partial<IAgentConfig> = {},
) => {
  const n = { orchestrator: 0, editor: 0 }
  await withLlm(
    ((req: IChatRequest) => {
      const call = callOf(req)
      if (call === 'orchestrator' || call === 'editor') {
        const list = replies[call] ?? []
        const reply = list[Math.min(n[call], list.length - 1)]
        n[call] += 1
        return { text: JSON.stringify(reply) }
      }
      return { text: 'unexpected' }
    }) as never,
    async ({ llm, open }) => {
      const agent = await open(
        config(llm.baseURL, {
          tools: { lookup: readOnly('lookup'), save: writer('save') },
          llmMaxRetries: 0,
          ...extra,
        }),
      )
      await body({
        agent,
        calls: () => llm.requests.map(callOf),
        requests: () => llm.requests,
      })
    },
  )
}

// The view of the engine at the pause after `find` ran (and failed, when said).
const viewAfterFind = (definition: unknown, failed = false): PipelineRevisionView =>
  ({
    version: 1,
    definition,
    wave: 1,
    visits: { find: 1 },
    runs: 1,
    pending: failed ? [] : [{ nodeId: 'write', from: ['find'] }],
    failed: failed ? [{ nodeId: 'find', visit: 1, error: 'the source is down' }] : [],
    trace: [
      {
        type: 'node',
        nodeId: 'find',
        visit: 1,
        wave: 0,
        text: failed ? '' : 'found it',
        ...(failed ? { failed: 'the source is down' } : {}),
      },
    ],
  }) as unknown as PipelineRevisionView

test('planGraph: one planner call, a checked graph, every node names its tools, usage counted', async () => {
  await open({ orchestrator: [GRAPH] }, async ({ agent, calls }) => {
    const before = agent.usage.totalTokens
    const r = await agent.planGraph({ input: 'Find the facts and write them down.' })
    assert.equal(r.kind, 'graph')
    if (r.kind !== 'graph') return
    assert.deepEqual(calls(), ['orchestrator'])
    assert.deepEqual(
      r.definition.nodes.map((n) => [n.id, n.tools]),
      [
        ['find', ['lookup']],
        // No tool named: the read-only ones (defaultTools), never the writer.
        ['write', ['lookup']],
      ],
    )
    assert.ok(r.definition.nodes.every((n) => n.mcpServers === undefined))
    assert.equal(r.definition.limits?.onLimit, 'stop')
    assert.equal(r.thought, GRAPH.thought)
    assert.ok(r.usage.totalTokens > 0)
    assert.equal(agent.usage.totalTokens - before, r.usage.totalTokens)
  })
})

test('planGraph: a node that names nothing, with no read-only tool to give it, gets no tool at all', async () => {
  await open(
    { orchestrator: [GRAPH] },
    async ({ agent }) => {
      const r = await agent.planGraph({ input: 'x' })
      assert.equal(r.kind, 'graph')
      if (r.kind !== 'graph') return
      assert.deepEqual(r.definition.nodes.find((n) => n.id === 'find')?.tools, ['lookup'])
      assert.deepEqual(r.definition.nodes.find((n) => n.id === 'write')?.tools, [])
    },
    { tools: { lookup: writer('lookup'), save: writer('save') } },
  )
})

test('planGraph: small talk is empty; a graph that cannot run, twice, falls back', async () => {
  await open(
    { orchestrator: [{ thought: 'Just hello.', entry: '', nodes: [], edges: [] }] },
    async ({ agent }) => {
      const r = await agent.planGraph({ input: 'hi' })
      assert.equal(r.kind, 'empty')
    },
  )
  const broken = {
    ...GRAPH,
    edges: [
      { from: 'find', to: 'write' },
      { from: 'write', to: 'find' },
    ],
  }
  await open({ orchestrator: [broken, broken] }, async ({ agent, calls }) => {
    const r = await agent.planGraph({ input: 'x' })
    assert.equal(r.kind, 'fallback')
    assert.deepEqual(calls(), ['orchestrator', 'orchestrator'])
  })
})

test('guard planGraph: workers "tiers" - the planner is offered no subagent tool as a worker', async () => {
  const sub = Object.assign(writer('helper'), {
    subagentWorker: { profiles: { writer: 'writes' }, remote: false },
  })
  await open(
    { orchestrator: [GRAPH] },
    async ({ agent, requests }) => {
      await agent.planGraph({ input: 'x', workers: 'tiers' })
      assert.doesNotMatch(systemOf(requests()[0]), /helper/)
      await agent.planGraph({ input: 'x' })
      assert.match(systemOf(requests()[1]), /helper/)
    },
    { tools: { lookup: readOnly('lookup'), save: writer('save'), helper: sub as never } },
  )
})

test('proposeGraphEdit: no trigger is keep, without a call', async () => {
  await open({ orchestrator: [GRAPH] }, async ({ agent, calls }) => {
    const plan = await agent.planGraph({ input: 'x' })
    assert.equal(plan.kind, 'graph')
    if (plan.kind !== 'graph') return
    const p = await agent.proposeGraphEdit({
      request: 'x',
      graph: plan.graph,
      version: 1,
      edits: 0,
      view: viewAfterFind(plan.definition),
    })
    assert.equal(p.decision, 'keep')
    assert.deepEqual(calls(), ['orchestrator'])
  })
})

const FIX = {
  mode: 'edit',
  reason: 'the source is down: try another way',
  ops: [
    { op: 'add_node', node: { id: 'retry', role: 'Retries', instructions: 'Find it again.' } },
    { op: 'add_edge', from: ['retry'], to: 'write' },
    { op: 'enqueue', id: 'retry', from: ['find'] },
  ],
}

test('proposeGraphEdit: a failure asks the editor; a narrowing edit comes back to apply, nothing approved', async () => {
  await open({ orchestrator: [GRAPH], editor: [FIX] }, async ({ agent, calls, requests }) => {
    const plan = await agent.planGraph({ input: 'x' })
    if (plan.kind !== 'graph') return assert.fail(plan.kind)
    const p = await agent.proposeGraphEdit({
      request: 'Find the facts and write them down.',
      graph: plan.graph,
      version: 1,
      edits: 0,
      view: viewAfterFind(plan.definition, true),
    })
    assert.deepEqual(calls(), ['orchestrator', 'editor'])
    assert.match(userOf(requests()[1]), /node "find" \(visit 1\) failed: the source is down/)
    assert.equal(p.decision, 'edit')
    if (p.decision !== 'edit') return
    assert.equal(p.version, 2)
    assert.equal(p.trigger, 'failure')
    assert.deepEqual(p.diff, ['+ node retry', '+ edge retry→write'])
    assert.deepEqual(p.widens, [])
    assert.equal(p.tainted, false)
    assert.deepEqual(p.revision.enqueue, [{ nodeId: 'retry', from: ['find'] }])
    // The new definition names every node's tools too.
    assert.deepEqual(p.definition.nodes.find((n) => n.id === 'retry')?.tools, ['lookup'])
    assert.deepEqual(p.revision.definition, p.definition)
  })
})

test('guard proposeGraphEdit: a widening edit says so (widens) and is NOT approved here', async () => {
  const widen = {
    ...FIX,
    ops: [
      {
        op: 'add_node',
        node: { id: 'retry', role: 'Retries', instructions: 'Save it.', tools: ['save'] },
      },
      ...FIX.ops.slice(1),
    ],
  }
  let asked = 0
  await open(
    { orchestrator: [GRAPH], editor: [widen] },
    async ({ agent }) => {
      const plan = await agent.planGraph({ input: 'x' })
      if (plan.kind !== 'graph') return assert.fail(plan.kind)
      const p = await agent.proposeGraphEdit({
        request: 'x',
        graph: plan.graph,
        version: 1,
        edits: 0,
        view: viewAfterFind(plan.definition, true),
      })
      assert.equal(p.decision, 'edit')
      if (p.decision !== 'edit') return
      assert.ok(p.widens.length > 0, 'it widens')
      assert.match(p.widens.join(' '), /save/)
      // The person is the host's to ask: this call asked no one.
      assert.equal(asked, 0)
    },
    {
      toolApproval: {
        mode: 'ask-writes',
        onRequest: async () => {
          asked += 1
          return 'allow'
        },
      } as never,
    },
  )
})

test('guard proposeGraphEdit: tainted when visits read untrusted input', async () => {
  await open({ orchestrator: [GRAPH], editor: [FIX] }, async ({ agent }) => {
    const plan = await agent.planGraph({ input: 'x' })
    if (plan.kind !== 'graph') return assert.fail(plan.kind)
    const p = await agent.proposeGraphEdit({
      request: 'x',
      graph: plan.graph,
      version: 1,
      edits: 0,
      view: viewAfterFind(plan.definition, true),
      untrusted: ['find#1'],
    })
    assert.equal(p.decision, 'edit')
    if (p.decision === 'edit') assert.equal(p.tainted, true)
  })
})

test('guard proposeGraphEdit: no edits left (orchestrator.maxEdits) - keep, the editor not asked', async () => {
  await open(
    { orchestrator: [GRAPH], editor: [FIX] },
    async ({ agent, calls }) => {
      const plan = await agent.planGraph({ input: 'x' })
      if (plan.kind !== 'graph') return assert.fail(plan.kind)
      const p = await agent.proposeGraphEdit({
        request: 'x',
        graph: plan.graph,
        version: 3,
        edits: 2,
        view: viewAfterFind(plan.definition, true),
      })
      assert.equal(p.decision, 'keep')
      assert.deepEqual(calls(), ['orchestrator'])
    },
    { orchestrator: { maxEdits: 2 } as never },
  )
})

test('guard proposeGraphEdit: a frozen node is refused with its issues; finish; a message is a trigger', async () => {
  const frozen = {
    mode: 'edit',
    reason: 'change find',
    ops: [{ op: 'update_node', id: 'find', node: { instructions: 'x' } }],
  }
  await open(
    { orchestrator: [GRAPH], editor: [frozen, { mode: 'finish', reason: 'enough' }] },
    async ({ agent, requests }) => {
      const plan = await agent.planGraph({ input: 'x' })
      if (plan.kind !== 'graph') return assert.fail(plan.kind)
      const base = {
        request: 'x',
        graph: plan.graph,
        version: 1,
        edits: 0,
      }
      const refused = await agent.proposeGraphEdit({
        ...base,
        view: viewAfterFind(plan.definition, true),
      })
      assert.equal(refused.decision, 'refused')
      if (refused.decision === 'refused') assert.match(refused.issues.join(' '), /find/)
      const finish = await agent.proposeGraphEdit({
        ...base,
        view: viewAfterFind(plan.definition),
        messages: ['stop there please'],
      })
      assert.equal(finish.decision, 'finish')
      if (finish.decision === 'finish') {
        assert.equal(finish.trigger, 'message')
        assert.equal(finish.revision.finish, true)
      }
      assert.match(userOf(requests().at(-1) as IChatRequest), /stop there please/)
    },
  )
})

test('proposeGraphEdit: the graph it answers for is the one passed (a later version)', async () => {
  await open({ orchestrator: [GRAPH], editor: [FIX] }, async ({ agent }) => {
    const plan = await agent.planGraph({ input: 'x' })
    if (plan.kind !== 'graph') return assert.fail(plan.kind)
    const p = await agent.proposeGraphEdit({
      request: 'x',
      graph: plan.graph as IGraphPlan,
      version: 2,
      edits: 1,
      view: viewAfterFind(plan.definition, true),
    })
    assert.equal(p.decision, 'edit')
    if (p.decision === 'edit') assert.equal(p.version, 3)
  })
})
