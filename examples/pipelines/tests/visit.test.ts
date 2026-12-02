// A node visit with the REAL core agent (on the scripted model): the agent's config resolved as
// the Worker resolves it (swarm-cloudflare's agent setup + this executor's tools), its events on
// the run's log, the route call, a retried visit that RESUMES from the call journal (a tool that
// ran is not run again), and a cancel that stops it.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { markReadOnly, type IAgentConfig } from '@dudko.dev/agent'
import type { PipelineNode } from '@dudko.dev/agent/pipeline-engine'
import { tool } from 'ai'
import { agentSetupFromEnv, pipelineNodeConfig } from 'swarm-cloudflare/worker'
import { z } from 'zod'
import { RunHost } from '../src/host.ts'
import { nativeTools } from '../src/tools.ts'
import { createVisitRunner } from '../src/visit.ts'
import {
  agentEnv,
  nodeReply,
  startLocalOpenAI,
  stageOf,
  toolResults,
  type ILocalOpenAI,
  type Script,
} from './helpers/script.ts'
import { memoryStorage } from './helpers/sqlite.ts'

const RUN = '00000000-0000-4000-8000-000000000002'
let model: ILocalOpenAI
let script: Script = () => ({ text: '' })

before(async () => {
  model = await startLocalOpenAI((req) => script(req))
})
after(async () => {
  await model.close()
})

const hostWith = (definition: unknown) => {
  const host = new RunHost({
    storage: memoryStorage(),
    indexRun: async () => {},
    waitUntil: () => {},
    keepAliveMs: () => 1000,
  })
  host.core.create({ runId: RUN, pipeline: 't', version: 1, input: 'go', definition })
  host.core.load(1)
  return host
}

// The node's config as the Worker makes it, plus a counted tool of the test's.
const configOf = (counted: { n: number }) => {
  const setup = agentSetupFromEnv(agentEnv(model.baseURL), {
    tools: {
      ...nativeTools(),
      tally: markReadOnly(
        tool({
          description: 'Count a call.',
          inputSchema: z.object({ x: z.string() }),
          execute: async () => {
            counted.n += 1
            return { counted: counted.n }
          },
        }),
      ),
    },
  })
  return (node: PipelineNode): IAgentConfig => pipelineNodeConfig(setup.config, node, setup.modelOf)
}

const input = { request: 'the request', from: [], visit: 1 }

test('a visit runs its node agent: the answer, its events on the log, the record', async () => {
  const counted = { n: 0 }
  script = (req) =>
    nodeReply(req, {
      answer: 'NODE=a answer',
      tool: { name: 'word_count', args: { text: 'one two three' } },
    })
  const node: PipelineNode = { id: 'a', instructions: 'NODE=a', tools: ['word_count'] }
  const host = hostWith({ version: 1, entry: 'a', nodes: [node], edges: [] })
  const run = createVisitRunner({ nodeConfig: configOf(counted), stopPollMs: 50 })
  const r = await run(host, 1, node, input)
  assert.equal(r.status, 'done')
  assert.equal((r as { text: string }).text, 'NODE=a answer')
  const visit = host.core.view()!.visits[0]!
  assert.equal(visit.status, 'done')
  assert.equal(visit.text, 'NODE=a answer')
  assert.ok(visit.usage!.totalTokens > 0)
  const types = host.core.events(0, 1000).map((e) => e.event)
  assert.ok(types.some((e) => e.nodeId === 'a' && e.visit === 1 && e.type === 'step.tool-call'))
  assert.ok(types.some((e) => e.nodeId === 'a' && e.type === 'final'))
  // The tool's answer reached the model: the node's tools are the names it gave.
  assert.ok(model.requests.some((q) => toolResults(q).some((t) => t.includes('"words":3'))))
})

test('a node with routes picks one where it ran (the router call)', async () => {
  script = (req) => nodeReply(req, { answer: 'looks fine', route: 'approve' })
  const node: PipelineNode = {
    id: 'judge',
    instructions: 'NODE=judge',
    routes: [{ label: 'approve' }, { label: 'revise' }],
  }
  const host = hostWith({ version: 1, entry: 'judge', nodes: [node], edges: [] })
  const r = await createVisitRunner({ nodeConfig: configOf({ n: 0 }) })(host, 1, node, input)
  assert.deepEqual([r.status, (r as { route?: string }).route], ['done', 'approve'])
})

test('a retried visit RESUMES from the call journal: the tool that ran is not run again', async () => {
  const counted = { n: 0 }
  let down = true
  script = (req) => {
    // After the tool ran, the model is down for the first attempt.
    if (down && stageOf(req) === 'executor' && toolResults(req).length) return { status: 503 }
    return nodeReply(req, { answer: 'tallied', tool: { name: 'tally', args: { x: 'y' } } })
  }
  const node: PipelineNode = { id: 'b', instructions: 'NODE=b', tools: ['tally'] }
  const host = hostWith({ version: 1, entry: 'b', nodes: [node], edges: [] })
  const run = createVisitRunner({ nodeConfig: configOf(counted) })
  await assert.rejects(run(host, 1, node, input))
  assert.equal(counted.n, 1)
  assert.equal(host.core.view()!.visits[0]!.status, 'failed')
  // The step is retried (or the run, by a node retry): the same visit, resumed.
  down = false
  const before = model.requests.length
  const r = await run(host, 1, node, input)
  assert.equal(r.status, 'done')
  assert.equal(counted.n, 1, 'the journal answered the tool call: it did not run twice')
  // The planner was not asked again either: its answer is on the journal.
  assert.ok(!model.requests.slice(before).some((q) => stageOf(q) === 'planner'))
  assert.equal(host.core.view()!.visits[0]!.attempts, 2)
})

test('a cancel stops a visit in flight: it ends stopped, nothing more is asked', async () => {
  let release!: () => void
  const held = new Promise<void>((r) => (release = r))
  script = (req) =>
    stageOf(req) === 'executor' ? { text: 'late', after: held } : nodeReply(req, { answer: 'x' })
  const node: PipelineNode = { id: 'c', instructions: 'NODE=c' }
  const host = hostWith({ version: 1, entry: 'c', nodes: [node], edges: [] })
  const running = createVisitRunner({ nodeConfig: configOf({ n: 0 }), stopPollMs: 20 })(
    host,
    1,
    node,
    input,
  )
  // Wait until the executor call is open, then cancel.
  for (
    let i = 0;
    i < 500 &&
    !model.requests.some(
      (q) => stageOf(q) === 'executor' && /NODE=c/.test(JSON.stringify(q.messages)),
    );
    i++
  ) {
    await new Promise((r) => setTimeout(r, 10))
  }
  host.core.cancel()
  const r = await running
  release()
  assert.equal(r.status, 'stopped')
  assert.equal(host.core.view()!.visits[0]!.status, 'stopped')
})

test('guard: a node config that throws ends the visit in error, leaks no interval, is not retried', async () => {
  const { runAttempt } = await import('../src/attempt.ts')
  const { fakeStep } = await import('./helpers/fake-step.ts')
  class NonRetryableError extends Error {
    override name = 'NonRetryableError'
  }
  const node: PipelineNode = { id: 'd', instructions: 'NODE=d' }
  const host = hostWith({ version: 1, entry: 'd', nodes: [node], edges: [] })
  let configs = 0
  let agents = 0
  const timers = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length
  const before = timers()
  const run = createVisitRunner({
    nodeConfig: () => {
      configs += 1
      throw new Error('secret "DOCS_KEY" is not in this executor\'s store')
    },
    createAgent: (async () => {
      agents += 1
      throw new Error('not reached')
    }) as never,
    fatal: (e) => new NonRetryableError(e.message),
    stopPollMs: 10,
  })
  const step = fakeStep()
  const out = await runAttempt({
    runId: RUN,
    attempt: 1,
    port: host,
    step,
    runVisit: run,
    nodeMaxAttempts: 3,
    nodeTimeoutMs: 60_000,
  })
  assert.equal(out.status, 'failed')
  assert.equal(configs, 1, 'a config problem is not retried')
  assert.equal(step.ran.filter((n) => n === 'visit d.1').length, 1)
  assert.equal(agents, 0)
  assert.equal(timers(), before, 'no interval left running')
  const visit = host.core.view()!.visits[0]!
  assert.equal(visit.status, 'failed')
  assert.match(visit.error!, /DOCS_KEY/)
})
