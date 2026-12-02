// usePipeline's pause, resume with a note, and messages to a step at work - the core's
// `beforeNode` and `createPipelineControl` through the hook.
import { renderHook } from './helpers/render-hook.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PipelineDefinition, PipelineNodeInput } from '@dudko.dev/agent-web'
import { usePipeline } from '../dist/pipeline.js'

const chain: PipelineDefinition = {
  version: 1,
  name: 'chain',
  entry: 'a',
  nodes: [{ id: 'a' }, { id: 'b' }],
  edges: [{ id: 'ab', from: 'a', to: 'b' }],
}

test('usePipeline: pause holds the next step, resume lets it go with the note', async () => {
  const requests: Record<string, string> = {}
  let finishA: () => void = () => {}
  const runNode = async (node: { id: string }, input: PipelineNodeInput) => {
    requests[node.id] = input.request
    if (node.id === 'a') await new Promise<void>((r) => (finishA = r))
    return { text: `${node.id} done` }
  }
  const options = { runNode }
  const hook = renderHook(() => usePipeline(chain, options), undefined)
  await hook.settle()
  const done = hook.result.current.run('Build it')
  await hook.until(() => 'a' in requests, 'a to start')
  hook.result.current.pause()
  await hook.settle(() => hook.result.current.paused, 'paused')
  finishA()
  await hook.settle(() => hook.result.current.held.join() === 'b', 'b held at the pause')
  assert.equal(requests.b, undefined, 'b has not started')
  hook.result.current.resume('Use British spelling.')
  const result = await done
  assert.equal(result?.text, 'b done')
  assert.match(requests.b!, /for this step:\nUse British spelling\.$/)
  await hook.settle(() => !hook.result.current.paused && hook.result.current.held.length === 0)
  await hook.unmount()
})

test('usePipeline: stop while paused ends the run; pause without a run does nothing', async () => {
  const ran: string[] = []
  const options = {
    runNode: async (node: { id: string }) => {
      ran.push(node.id)
      return { text: node.id }
    },
  }
  const hook = renderHook(() => usePipeline(chain, options), undefined)
  await hook.settle()
  hook.result.current.pause()
  await hook.settle()
  assert.equal(hook.result.current.paused, false, 'no run: nothing to pause')
  assert.equal(hook.result.current.send('hello'), false, 'no step at work')

  const done = hook.result.current.run('go')
  hook.result.current.pause()
  await hook.settle(() => hook.result.current.held.length > 0, 'a step held')
  hook.result.current.stop()
  const result = await done
  assert.equal(result?.stoppedBy, 'aborted')
  assert.deepEqual(ran, ['a'], 'the step at work finished; nothing after the pause ran')
  await hook.settle(() => !hook.result.current.paused && hook.result.current.held.length === 0)
  await hook.unmount()
})

test('usePipeline: a note given while the step at work still finishes goes to the next step', async () => {
  const requests: Record<string, string> = {}
  let finishA: () => void = () => {}
  const runNode = async (node: { id: string }, input: PipelineNodeInput) => {
    requests[node.id] = input.request
    if (node.id === 'a') await new Promise<void>((r) => (finishA = r))
    return { text: `${node.id} done` }
  }
  const options = { runNode }
  const hook = renderHook(() => usePipeline(chain, options), undefined)
  await hook.settle()
  const done = hook.result.current.run('Build it')
  await hook.until(() => 'a' in requests, 'a to start')
  hook.result.current.pause()
  await hook.settle(() => hook.result.current.paused, 'paused')
  // Resumed before anything was held: the note is not lost.
  hook.result.current.resume('Keep it short.')
  finishA()
  await done
  assert.match(requests.b!, /for this step:\nKeep it short\.$/)
  await hook.unmount()
})

test('usePipeline: resume with a note outside a run keeps nothing - the next run starts without it', async () => {
  const requests: Record<string, string> = {}
  const options = {
    runNode: async (node: { id: string }, input: PipelineNodeInput) => {
      requests[node.id] = input.request
      return { text: `${node.id} done` }
    },
  }
  const hook = renderHook(() => usePipeline(chain, options), undefined)
  await hook.settle()
  hook.result.current.resume('A stale note.')
  await hook.settle()
  await hook.result.current.run('Build it')
  assert.doesNotMatch(requests.a!, /stale note/)
  assert.doesNotMatch(requests.b!, /stale note/)
  await hook.unmount()
})
