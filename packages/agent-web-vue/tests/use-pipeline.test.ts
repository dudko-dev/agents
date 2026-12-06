// `usePipeline` for Vue 3 (`@dudko.dev/agent-web-vue/pipeline`) over a REAL core: a scripted
// `runNode` (no model), Vue's own lifecycle without a DOM. What is held here is the binding's
// wiring only (the run controller's behaviour is `agent-web-ui`'s
// `tests/pipeline-controller.test.ts`): a run reaches the refs, pause / resume / send reach the
// controller, a new definition is checked again and read at once, teardown aborts the run, never a
// controller on the server, no scope throws, provide / inject.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  createRenderer,
  createSSRApp,
  defineComponent,
  effectScope,
  h,
  shallowRef,
  watch,
  type Component,
} from 'vue'
import { renderToString } from 'vue/server-renderer'
import type { PipelineDefinition, PipelineNodeInput } from '@dudko.dev/agent-web'
import {
  injectPipeline,
  providePipeline,
  usePipeline,
  type UsePipelineReturn,
} from '../dist/pipeline.js'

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

/** A runner that records each node's request; `a` waits until `finishA()`. */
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

const { createApp } = createRenderer<object, object>({
  insert: () => {},
  remove: () => {},
  createElement: () => ({}),
  createText: () => ({}),
  createComment: () => ({}),
  setText: () => {},
  setElementText: () => {},
  parentNode: () => null,
  nextSibling: () => null,
  patchProp: () => {},
})

const mount = (root: Component) => {
  const app = createApp(root)
  app.mount({})
  return { unmount: () => app.unmount() }
}

const mountPipeline = (
  ...args: Parameters<typeof usePipeline>
): { pipeline: UsePipelineReturn; unmount: () => void } => {
  let pipeline: UsePipelineReturn | undefined
  const { unmount } = mount(
    defineComponent({
      setup() {
        pipeline = usePipeline(...args)
        return () => null
      },
    }),
  )
  return { pipeline: pipeline!, unmount }
}

test('vue pipeline: a run reaches the refs; pause holds, resume lets go with the note', async () => {
  const { requests, runNode, finishA } = holdingA()
  const { pipeline: p, unmount } = mountPipeline(chain, { runNode })
  assert.equal(p.status.value, 'idle')
  assert.equal(p.validation.value.ok, true)
  const statuses: string[] = []
  const scope = effectScope()
  scope.run(() => watch(p.status, (s) => statuses.push(s), { flush: 'sync' }))

  const done = p.run('Build it')
  await until(() => 'a' in requests, 'a to start')
  assert.equal(p.isRunning.value, true)
  p.pause()
  assert.equal(p.paused.value, true)
  finishA()
  await until(() => p.held.value.join() === 'b', 'b held')
  assert.equal(p.state.value.nodes.a?.status, 'done')
  assert.equal(p.send('nobody at work'), false, 'no step at work while held')
  p.resume('Use British spelling.')
  const result = await done
  assert.equal(result?.text, 'b done')
  assert.equal(p.result.value, result)
  assert.match(requests.b!, /Use British spelling\.$/)
  assert.equal(p.paused.value, false)
  assert.deepEqual(statuses, ['running', 'done'])
  p.reset()
  assert.equal(p.status.value, 'idle')
  scope.stop()
  unmount()
})

test('vue pipeline: no update without a change; a new definition is checked again at once', async () => {
  const definition = shallowRef(chain)
  const { pipeline: p, unmount } = mountPipeline(definition, {
    runNode: async (n) => ({ text: n.id }),
  })
  let triggers = 0
  const scope = effectScope()
  scope.run(() => watch(p.state, () => (triggers += 1), { flush: 'sync' }))
  definition.value = chain
  await turn()
  assert.equal(triggers, 0, 'the same object: nothing')
  definition.value = { ...chain, entry: 'missing' }
  assert.equal(p.validation.value.ok, false, 'read at once')
  assert.equal(await p.run('go'), undefined, 'an invalid definition does not run')
  assert.equal(p.status.value, 'failed')
  definition.value = chain
  const result = await p.run('go')
  assert.equal(result?.text, 'b')
  scope.stop()
  unmount()
})

test('vue pipeline: guard - unmounting aborts the run and freezes the state', async () => {
  const ran: string[] = []
  const { pipeline: p, unmount } = mountPipeline(chain, {
    runNode: async (n) => (ran.push(n.id), { text: n.id }),
  })
  const done = p.run('go')
  p.pause()
  await until(() => p.held.value.length > 0, 'a step held')
  const atUnmount = p.state.value
  unmount()
  const result = await done
  assert.equal(result?.stoppedBy, 'aborted')
  assert.deepEqual(ran, ['a'], 'nothing after the unmount ran')
  assert.equal(p.state.value, atUnmount)
  assert.equal(await p.run('again'), undefined)
})

test('vue pipeline: guard - never a controller on the server; an effectScope without a window', async () => {
  const ran: string[] = []
  const options = { runNode: async (n: { id: string }) => (ran.push(n.id), { text: n.id }) }
  const html = await renderToString(
    createSSRApp(
      defineComponent({
        setup() {
          const p = usePipeline(chain, options)
          return () => h('p', p.status.value)
        },
      }),
    ),
  )
  assert.equal(html, '<p>idle</p>')
  const scope = effectScope()
  const p = scope.run(() => usePipeline(chain, options))!
  assert.equal(await p.run('go'), undefined, 'no window: no controller')
  assert.deepEqual(ran, [])
  scope.stop()

  const g = globalThis as { window?: unknown }
  g.window = globalThis
  const page = effectScope()
  let q: UsePipelineReturn
  try {
    q = page.run(() => usePipeline(chain, options))!
  } finally {
    delete g.window
  }
  assert.equal((await q.run('go'))?.text, 'b', 'a page: made at once')
  page.stop()
})

test('vue pipeline: outside setup() or an effectScope throws; provide / inject', () => {
  assert.throws(() => usePipeline(chain), /setup\(\) or an effectScope/)
  assert.throws(() => mount(defineComponent({ setup: () => (injectPipeline(), () => null) })))
  let provided: UsePipelineReturn | undefined
  let injected: UsePipelineReturn | undefined
  const Child = defineComponent({
    setup() {
      injected = injectPipeline()
      return () => null
    },
  })
  const { unmount } = mount(
    defineComponent({
      setup() {
        provided = providePipeline(chain)
        return () => h(Child)
      },
    }),
  )
  assert.equal(injected, provided)
  unmount()
})

test('vue pipeline: its own entry - the main entry carries nothing of the pipeline', () => {
  const read = (f: string) => readFileSync(new URL(`../dist/${f}`, import.meta.url), 'utf8')
  for (const f of ['index.js', 'index.cjs'])
    assert.doesNotMatch(read(f), /pipeline/i, `${f}: a chat carries no pipeline`)
  for (const f of ['pipeline.js', 'pipeline.cjs']) {
    const code = read(f)
    assert.match(code, /@dudko\.dev\/agent-web-ui\/pipeline/)
    assert.doesNotMatch(code, /pipelineStateReducer|createPipelineControl/, `${f}: imported`)
  }
})
