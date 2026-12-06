// `injectPipeline` (`@dudko.dev/agent-web-angular/pipeline`) over a REAL core: a scripted
// `runNode` (no model), in an Angular injector made in Node (`helpers/angular.ts`). The binding's
// wiring only (the run controller's behaviour is `agent-web-ui`'s
// `tests/pipeline-controller.test.ts`): a run reaches the signals, pause / resume / send reach the
// controller, a definition Signal is checked again, destroying the injector aborts the run, no
// controller on the server, the injection context required.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { signal, type EnvironmentInjector, type Signal } from '@angular/core'
import type { PipelineDefinition, PipelineNodeInput } from '@dudko.dev/agent-web'
import {
  injectPipeline,
  type InjectedPipeline,
  type InjectPipelineOptions,
} from '../dist/pipeline.js'
import { appInjector, componentInjector } from './helpers/angular.ts'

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

const mount = (
  definition: PipelineDefinition | Signal<PipelineDefinition>,
  options: InjectPipelineOptions = {},
  platform = 'browser',
): { pipeline: InjectedPipeline; injector: EnvironmentInjector } => {
  const injector = componentInjector(appInjector(platform))
  const pipeline = injectPipeline(definition, { ...options, injector })
  return { pipeline, injector }
}

test('angular pipeline: a run reaches the signals; pause holds, resume lets go with the note', async () => {
  const { requests, runNode, finishA } = holdingA()
  const { pipeline: p, injector } = mount(chain, { runNode })
  assert.equal(p.status(), 'idle')
  assert.equal(p.validation().ok, true)
  const first = p.state()
  const done = p.run('Build it')
  await until(() => 'a' in requests, 'a to start')
  assert.notEqual(p.state(), first)
  assert.equal(p.isRunning(), true)
  p.pause()
  assert.equal(p.paused(), true)
  finishA()
  await until(() => p.held().join() === 'b', 'b held')
  assert.equal(p.send('nobody at work'), false)
  p.resume('Use British spelling.')
  const result = await done
  assert.equal(result?.text, 'b done')
  assert.equal(p.result(), result)
  assert.equal(p.status(), 'done')
  assert.match(requests.b!, /Use British spelling\.$/)
  assert.equal(p.state(), p.controller!.getSnapshot(), 'the signal holds the snapshot itself')
  injector.destroy()
})

test('angular pipeline: a definition Signal - a new object is checked again, the same never', async () => {
  const definition = signal(chain)
  const { pipeline: p, injector } = mount(definition, { runNode: async (n) => ({ text: n.id }) })
  const c = p.controller!
  const updates: PipelineDefinition[] = []
  const real = c.update
  c.update = (next, options) => {
    updates.push(next)
    real(next, options)
  }
  await new Promise((r) => setTimeout(r, 50))
  assert.equal(updates.length, 0, 'no update for the object it was made with')
  definition.set({ ...chain, entry: 'missing' })
  await until(() => !p.validation().ok, 'the new check')
  assert.equal(updates.length, 1)
  assert.equal(await p.run('go'), undefined, 'an invalid definition does not run')
  definition.set(chain)
  await until(() => p.validation().ok, 'valid again')
  assert.equal((await p.run('go'))?.text, 'b')
  injector.destroy()
})

test('angular pipeline: guard - destroying the injector aborts the run and freezes the signal', async () => {
  const ran: string[] = []
  const { pipeline: p, injector } = mount(chain, {
    runNode: async (n) => (ran.push(n.id), { text: n.id }),
  })
  const done = p.run('go')
  p.pause()
  await until(() => p.held().length > 0, 'a step held')
  const atDestroy = p.state()
  injector.destroy()
  assert.equal(p.controller!.disposed, true)
  assert.equal((await done)?.stoppedBy, 'aborted')
  assert.deepEqual(ran, ['a'])
  assert.equal(p.state(), atDestroy)
})

test('angular pipeline: guard - no controller on the server; the injection context required', async () => {
  const ran: string[] = []
  const { pipeline: p, injector } = mount(
    chain,
    { runNode: async (n) => (ran.push(n.id), { text: n.id }) },
    'server',
  )
  assert.equal(p.controller, undefined)
  assert.equal(p.status(), 'idle')
  assert.equal(p.validation().ok, true)
  assert.equal(await p.run('go'), undefined)
  assert.equal(p.send('x'), false)
  assert.deepEqual(ran, [])
  injector.destroy()
  assert.throws(() => injectPipeline(chain), /injection context/i)
})
