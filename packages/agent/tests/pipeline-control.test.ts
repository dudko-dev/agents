import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createPipeline,
  createPipelineControl,
  nodeResolver,
  PIPELINE_NOTE_MAX_CHARS,
  withPipelineNote,
  type IAgentConfig,
  type PipelineDefinition,
  type PipelineVisitStart,
} from '../src/index.ts'
import {
  startLocalOpenAI,
  systemOf,
  userOf,
  type IChatRequest,
  type IScriptedReply,
} from './helpers/openai-server.ts'

// A run's pause between steps (`beforeNode`, with the person's note for the next step) and its
// messages to the steps at work (`control`, `createPipelineControl`). The browser sibling has the
// same names and rules (its tests/pipeline-control.test.ts).

const chain: PipelineDefinition = {
  version: 1,
  name: 'chain',
  entry: 'a',
  nodes: [
    { id: 'a', instructions: 'ROLE-A' },
    { id: 'b', instructions: 'ROLE-B' },
  ],
  edges: [{ id: 'ab', from: 'a', to: 'b' }],
}

test('beforeNode: asked before every visit, and the visit waits for it (a pause)', async () => {
  const asked: PipelineVisitStart[] = []
  const ran: string[] = []
  let release: () => void = () => {}
  const pipeline = createPipeline(chain, {
    runNode: async (node) => {
      ran.push(node.id)
      return { text: `${node.id} done` }
    },
  })
  const done = pipeline.run({
    input: 'go',
    beforeNode: (visit) => {
      asked.push(visit)
      if (visit.nodeId !== 'b') return undefined
      return new Promise<undefined>((resolve) => (release = () => resolve(undefined)))
    },
  })
  // `a` ran; `b` waits for its gate.
  for (let i = 0; i < 20 && asked.length < 2; i++) await new Promise((r) => setImmediate(r))
  assert.deepEqual(asked, [
    { nodeId: 'a', visit: 1 },
    { nodeId: 'b', visit: 1 },
  ])
  assert.deepEqual(ran, ['a'], 'the paused step has not started')
  release()
  const result = await done
  assert.deepEqual(ran, ['a', 'b'])
  assert.equal(result.text, 'b done')
})

test("beforeNode: a note is under the step's request, that visit only", async () => {
  const requests: Record<string, string> = {}
  const pipeline = createPipeline(chain, {
    runNode: async (node, input) => {
      requests[node.id] = input.request
      return { text: `${node.id} done` }
    },
  })
  await pipeline.run({
    input: 'Write the page',
    beforeNode: ({ nodeId }) => (nodeId === 'b' ? '  Use British spelling.  ' : '   '),
  })
  assert.equal(requests.a, 'Write the page', 'a blank note is no note')
  assert.equal(
    requests.b,
    'Write the page\n\nA note from the person running the pipeline, for this step:\nUse British spelling.',
  )
})

test('guard: a note is capped; anything but a string is no note', () => {
  const long = withPipelineNote('r', 'x'.repeat(PIPELINE_NOTE_MAX_CHARS + 50))
  assert.ok(long.endsWith('x'.repeat(PIPELINE_NOTE_MAX_CHARS)))
  assert.ok(!long.endsWith('x'.repeat(PIPELINE_NOTE_MAX_CHARS + 1)))
  for (const note of [undefined, null, 42, {}, ''] as unknown[]) {
    assert.equal(withPipelineNote('r', note), 'r')
  }
})

test("beforeNode: the run's signal ends the wait; a rejection fails the node", async () => {
  const pipeline = createPipeline(chain, { runNode: async (n) => ({ text: n.id }) })
  const abort = new AbortController()
  const stopped = pipeline.run({
    input: 'go',
    signal: abort.signal,
    beforeNode: ({ nodeId }) => (nodeId === 'b' ? new Promise<undefined>(() => {}) : undefined),
  })
  setTimeout(() => abort.abort(), 10)
  // This package rejects an aborted run with an AbortError, as agent.run does.
  await assert.rejects(stopped, (err: Error) => err.name === 'AbortError')

  await assert.rejects(
    pipeline.run({
      input: 'go',
      beforeNode: () => Promise.reject(new Error('no')),
    }),
    /no/,
  )
})

const roleOf = (req: IChatRequest): string =>
  /ROLE-(\w+)/.exec(systemOf(req))?.[1].toLowerCase() ?? 'none'

const baseConfig = (baseURL: string): IAgentConfig => ({
  clientName: 'pipeline-control-test',
  providerType: 'openai-compatible',
  baseURL,
  apiKey: 'not-a-real-key',
  model: 'scripted',
  mcpServers: {},
  maxIterations: 3,
  maxStepsPerTask: 4,
  logLevel: 'none',
})

test('control: a message reaches the step at work, and only while it works', async () => {
  const control = createPipelineControl()
  const sentWhileA: boolean[] = []
  const llm = await startLocalOpenAI((req): IScriptedReply => {
    const system = systemOf(req)
    const role = roleOf(req)
    if (system.includes('You are the Planner')) {
      if (role === 'a') {
        sentWhileA.push(control.send('MESSAGE-FROM-PERSON'))
        sentWhileA.push(control.send('for b', { nodeId: 'b' }))
        assert.deepEqual(control.active(), ['a'])
      }
      return {
        text: JSON.stringify({
          thought: 'Two steps.',
          steps: [
            { id: 's1', description: `${role} one`, expectedOutcome: 'Done' },
            { id: 's2', description: `${role} two`, expectedOutcome: 'Done' },
          ],
        }),
      }
    }
    if (system.includes('You are the Synthesizer')) return { text: `${role} says done` }
    return { text: `${role} worked` }
  })
  const pipeline = createPipeline(chain, {
    resolveNode: nodeResolver({ base: baseConfig(llm.baseURL) }),
  })
  try {
    assert.equal(control.send('nobody at work'), false)
    await pipeline.run({ input: 'go', control })
    assert.deepEqual(sentWhileA, [true, false], "a's visit took it, b was not at work")
    const later = llm.requests.filter(
      (r) => roleOf(r) === 'a' && !systemOf(r).includes('You are the Planner'),
    )
    assert.ok(
      later.some((r) => userOf(r).includes('MESSAGE-FROM-PERSON')),
      "the message reached a's agent",
    )
    const b = llm.requests.filter((r) => roleOf(r) === 'b')
    assert.ok(!b.some((r) => userOf(r).includes('MESSAGE-FROM-PERSON')), 'never another step')
    assert.deepEqual(control.active(), [], 'nobody at work after the run')
  } finally {
    await pipeline.close()
    await llm.close()
  }
})

test('guard: a control not made by createPipelineControl is refused', async () => {
  const pipeline = createPipeline(chain, { runNode: async (n) => ({ text: n.id }) })
  await assert.rejects(
    pipeline.run({ input: 'go', control: { send: () => true, active: () => [] } }),
    /createPipelineControl/,
  )
})
