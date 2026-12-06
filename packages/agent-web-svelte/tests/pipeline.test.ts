// `createPipeline` (`@dudko.dev/agent-web-svelte/pipeline`): a pipeline run as a Svelte store, over
// a REAL core with a scripted `runNode` (no model), read with Svelte 5's and Svelte 4's
// `svelte/store`. The binding's wiring only (the run controller's behaviour is `agent-web-ui`'s
// `tests/pipeline-controller.test.ts`): the store contract, the derived stores, the controller made
// for the first subscriber and disposed after the last (its run aborted), `get` making none,
// `update`, `destroy`.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PipelineDefinition, PipelineNodeInput } from '@dudko.dev/agent-web'
import { derived, get } from 'svelte/store'
import { get as get4 } from 'svelte4/store'
import { createPipeline, type PipelineRunSnapshot } from '../dist/pipeline.js'

const chain: PipelineDefinition = {
  version: 1,
  name: 'chain',
  entry: 'a',
  nodes: [{ id: 'a' }, { id: 'b' }],
  edges: [{ id: 'ab', from: 'a', to: 'b' }],
}

const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
const until = async (check: () => boolean, what: string, ms = 20_000): Promise<void> => {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await turn()
  }
}

const holdingA = () => {
  const requests: Record<string, string> = {}
  let finishA = () => {}
  const runNode = async (node: { id: string }, input: PipelineNodeInput) => {
    requests[node.id] = input.request
    if (node.id === 'a') await new Promise<void>((r) => (finishA = r))
    return { text: `${node.id} done` }
  }
  return { requests, runNode, finishA: () => finishA() }
}

test('svelte pipeline: a run reaches $pipeline and the derived stores; pause and resume with a note', async () => {
  const { requests, runNode, finishA } = holdingA()
  const pipeline = createPipeline(chain, { runNode })
  const values: PipelineRunSnapshot[] = []
  const statuses: string[] = []
  const stop = pipeline.subscribe((v) => values.push(v))
  const stopStatus = pipeline.status.subscribe((s) => statuses.push(s))
  assert.equal(values.length, 1, 'called at once')
  await turn()
  const done = pipeline.run('Build it')
  await until(() => 'a' in requests, 'a to start')
  pipeline.pause()
  assert.equal(get(pipeline.paused), true)
  finishA()
  await until(() => get(pipeline.held).join() === 'b', 'b held')
  pipeline.resume('Use British spelling.')
  const result = await done
  assert.equal(result?.text, 'b done')
  assert.equal(values.at(-1)?.result, result)
  assert.match(requests.b!, /Use British spelling\.$/)
  assert.deepEqual(statuses, ['idle', 'running', 'done'], 'a derived store: only on a change')
  assert.equal(new Set(values).size, values.length, 'never the same value twice')
  const isRunning = derived(pipeline.isRunning, (r) => r)
  assert.equal(get(isRunning), false)
  stopStatus()
  stop()
})

test('svelte pipeline: guard - nothing is made by get(); the last subscriber leaving aborts the run', async () => {
  const ran: string[] = []
  const options = { runNode: async (n: { id: string }) => (ran.push(n.id), { text: n.id }) }
  const pipeline = createPipeline(chain, options)
  assert.equal(get(pipeline).status, 'idle')
  assert.equal(get4(pipeline).status, 'idle')
  await turn()
  assert.equal(await pipeline.run('go'), undefined, 'no subscriber: no controller, no run')
  assert.deepEqual(ran, [])

  const stop = pipeline.subscribe(() => {})
  await Promise.resolve()
  const done = pipeline.run('go')
  pipeline.pause()
  await until(() => get(pipeline.held).length > 0, 'a step held')
  stop()
  assert.equal((await done)?.stoppedBy, 'aborted', 'disposed after the last subscriber')
  assert.deepEqual(ran, ['a'])
  assert.equal(get(pipeline).status, 'idle', 'the store is the initial snapshot again')
})

test('svelte pipeline: update - a new definition is checked again at once; destroy ends it', async () => {
  const pipeline = createPipeline(chain, { runNode: async (n) => ({ text: n.id }) })
  const seen: PipelineRunSnapshot[] = []
  const stop = pipeline.subscribe((v) => seen.push(v))
  await Promise.resolve()
  const before = seen.length
  pipeline.update(chain)
  assert.equal(seen.length, before, 'the same object: nothing')
  pipeline.update({ ...chain, entry: 'missing' })
  assert.equal(seen.at(-1)?.validation.ok, false, 'read at once')
  assert.equal(await pipeline.run('go'), undefined)
  pipeline.update(chain)
  assert.equal((await pipeline.run('go'))?.text, 'b')
  pipeline.destroy()
  assert.equal(pipeline.destroyed, true)
  assert.equal(await pipeline.run('again'), undefined)
  stop()
})
