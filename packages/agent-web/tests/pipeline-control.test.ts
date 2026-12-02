import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createPipeline,
  createPipelineControl,
  nodeResolver,
  PIPELINE_NOTE_MAX_CHARS,
  withPipelineNote,
  type PipelineDefinition,
  type PipelineVisitStart,
} from '../dist/index.js'
import { scriptedModel, stageOf, type CallInfo, type Reply } from './helpers/scripted-model.ts'

// A run's pause between steps (`beforeNode`, with the person's note for the next step) and its
// messages to the steps at work (`control`, `createPipelineControl`). The Node sibling has the same
// names and rules (its tests/pipeline-control.test.ts).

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
  const result = await stopped
  assert.equal(result.stoppedBy, 'aborted', 'a pause that is never resumed ends with the stop')

  await assert.rejects(
    pipeline.run({
      input: 'go',
      beforeNode: () => Promise.reject(new Error('no')),
    }),
    /no/,
  )
})

const isRouter = (info: CallInfo): boolean => info.system.includes('You are the Router')
const roleOf = (info: CallInfo): string =>
  /ROLE-(\w+)/.exec(info.system)?.[1].toLowerCase() ?? 'none'

test('control: a message reaches the step at work, and only while it works', async () => {
  const control = createPipelineControl()
  const sentWhileA: boolean[] = []
  const reply = (info: CallInfo): Reply => {
    if (isRouter(info)) return { text: '{}' }
    const role = roleOf(info)
    switch (stageOf(info)) {
      case 'planner':
        // While a's planner works, a message for the step at work.
        if (role === 'a') {
          sentWhileA.push(control.send('MESSAGE-FROM-PERSON'))
          sentWhileA.push(control.send('for b', { nodeId: 'b' }))
          assert.deepEqual(control.active(), ['a'])
        }
        return {
          text: JSON.stringify({
            thought: 'ok',
            steps: [{ description: `${role} one` }, { description: `${role} two` }],
          }),
        }
      case 'synthesizer':
        return { text: `${role} says done` }
      default:
        return { text: `${role} worked` }
    }
  }
  const m = scriptedModel(reply)
  const pipeline = createPipeline(chain, {
    resolveNode: nodeResolver({ base: { model: m.model } }),
  })
  assert.equal(control.send('nobody at work'), false)
  await pipeline.run({ input: 'go', control })
  assert.deepEqual(sentWhileA, [true, false], "a's visit took it, b was not at work")
  const aLater = m.calls.filter((c) => roleOf(c) === 'a' && stageOf(c) !== 'planner')
  assert.ok(
    aLater.some((c) => c.user.includes('MESSAGE-FROM-PERSON')),
    "the message reached a's agent",
  )
  const b = m.calls.filter((c) => roleOf(c) === 'b')
  assert.ok(!b.some((c) => c.user.includes('MESSAGE-FROM-PERSON')), 'never another step')
  assert.deepEqual(control.active(), [], 'nobody at work after the run')
  assert.equal(control.send('after'), false)
})

test('guard: a control not made by createPipelineControl is refused', async () => {
  const pipeline = createPipeline(chain, { runNode: async (n) => ({ text: n.id }) })
  await assert.rejects(
    pipeline.run({ input: 'go', control: { send: () => true, active: () => [] } }),
    /createPipelineControl/,
  )
})
