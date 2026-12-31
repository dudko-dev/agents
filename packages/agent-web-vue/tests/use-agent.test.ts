// `useAgent` for Vue 3 over a REAL core with a scripted model (no network, no DOM): Vue's own
// lifecycle drives it - components mounted with a renderer that draws nothing (`createRenderer`,
// Vue's public API), `effectScope`, and a server render (`vue/server-renderer`). What is held
// here is the binding's wiring only (the controller's behaviour is `agent-web-ui`'s
// `tests/controller.test.ts`): a run's events reach the refs, no update without a change, the
// methods reach the controller, a new config object rebuilds and nothing else does, teardown
// disposes it (counted channels), never a controller on the server, two instances apart.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createRenderer,
  createSSRApp,
  defineComponent,
  effectScope,
  h,
  nextTick,
  ref,
  shallowRef,
  watch,
  type Component,
} from 'vue'
import { renderToString } from 'vue/server-renderer'
import { defineTool, IndexedDBStore, type BrowserAgentConfig } from '@dudko.dev/agent-web'
import { injectAgent, provideAgent, useAgent, type UseAgentReturn } from '../dist/index.js'
import {
  scriptedModel,
  stageOf,
  type Reply,
} from '../../agent-web-ui/tests/helpers/scripted-model.ts'

// ── counted channels ─────────────────────────────────────────────────────

// Every BroadcastChannel opened from here on, by name, still open.
const openChannels = new Map<string, number>()
const RealChannel = globalThis.BroadcastChannel
class CountedChannel extends RealChannel {
  #open = true
  #name: string
  constructor(name: string) {
    super(name)
    this.#name = name
    openChannels.set(name, (openChannels.get(name) ?? 0) + 1)
  }
  close(): void {
    if (this.#open) openChannels.set(this.#name, (openChannels.get(this.#name) ?? 1) - 1)
    this.#open = false
    super.close()
  }
}
globalThis.BroadcastChannel = CountedChannel as typeof BroadcastChannel
/**
 * Open channels whose name has `part`. The core's stores keep one open to post their own writes'
 * notices (`/storage:`) - not the controller's - unless `storage` (the notebook is followed on
 * its storage channel).
 */
const channelsFor = (part: string, storage = false): number =>
  [...openChannels]
    .filter(([name]) => name.includes(part) && (storage || !name.includes('/storage:')))
    .reduce((n, [, c]) => n + c, 0)

// ── helpers ──────────────────────────────────────────────────────────────

const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
const until = async (check: () => boolean, what: string, ms = 30_000): Promise<void> => {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await turn()
  }
}
const ready = (a: UseAgentReturn) => until(() => a.isReady.value, 'the agent')

let uid = 0
const unique = (what: string) => `vue-${what}-${process.pid}-${(uid += 1)}`

/** A model that plans one step and answers `answer`. */
const plain = (answer: string) =>
  scriptedModel((info): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: JSON.stringify({ thought: 'Say it.', steps: [{ description: 'Say' }] }) }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      default:
        return { text: answer }
    }
  }).model

/** The AI SDK's schema shape, by hand (no `ai` / `zod` here). */
const anyObject = {
  [Symbol.for('vercel.ai.schema')]: true,
  jsonSchema: { type: 'object', properties: { text: { type: 'string' } } },
  validate: async (value: unknown) => ({ success: true, value }),
}

/** A model whose step calls `save_note` once, then answers; the tool counts its calls. */
const noting = () => {
  const written: string[] = []
  const tool = defineTool({
    description: 'Save a note.',
    inputSchema: anyObject as never,
    execute: async (input: { text?: string }) => {
      written.push(String(input.text))
      return 'saved'
    },
  })
  const model = scriptedModel((info): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: JSON.stringify({ thought: 'Note it.', steps: [{ description: 'Note' }] }) }
      case 'executor':
        return info.results.length < 1
          ? { toolCalls: [{ name: 'save_note', args: { text: 'a note' } }] }
          : { text: 'Noted.' }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      default:
        return { text: 'done' }
    }
  }).model
  return { written, tools: { save_note: tool }, model }
}

const base = (model: unknown, over: Partial<BrowserAgentConfig> = {}): BrowserAgentConfig => ({
  model: model as BrowserAgentConfig['model'],
  toolMode: 'native',
  ...over,
})

/** A notebook store that counts its reads: the core reads it while it builds an agent. */
const countedNotebook = () => {
  const store = {
    dbName: unique('skills'),
    reads: 0,
    list: () => {
      store.reads += 1
      return []
    },
    save: () => {},
    remove: () => false,
  }
  return store
}

const lastAnswer = (a: UseAgentReturn) =>
  a.messages.value.filter((m) => m.role === 'assistant').at(-1)?.content

// A Vue renderer that draws nothing: a component's real lifecycle (setup, beforeMount, mounted,
// unmount, its scope) without a DOM.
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

/** Mount `root`; `unmount()` tears the app down. */
const mount = (root: Component) => {
  const app = createApp(root)
  app.mount({})
  return { unmount: () => app.unmount() }
}

/** Mount a component whose setup calls `useAgent(...args)`; `before` runs in setup after it. */
const mountAgent = (
  args: Parameters<typeof useAgent>,
  before?: (a: UseAgentReturn) => void,
): { agent: UseAgentReturn; unmount: () => void } => {
  let agent: UseAgentReturn | undefined
  const { unmount } = mount(
    defineComponent({
      setup() {
        agent = useAgent(...args)
        before?.(agent)
        return () => null
      },
    }),
  )
  return { agent: agent!, unmount }
}

// ── state ────────────────────────────────────────────────────────────────

test('vue: a run’s events reach the refs - status, the transcript, the answer; the agent ref', async () => {
  const { agent: a, unmount } = mountAgent([base(plain('Hello from the model.'))])
  assert.equal(a.status.value, 'initializing', 'the controller made at mount, building')
  await ready(a)
  assert.ok(a.agent.value, 'the built agent')
  const statuses: string[] = []
  const scope = effectScope()
  scope.run(() => watch(a.status, (s) => statuses.push(s), { flush: 'sync' }))
  const result = await a.run('Say hello')
  assert.equal(result?.stopped, false)
  assert.ok(statuses.includes('running'), 'running while it ran')
  assert.equal(a.status.value, 'ready')
  assert.deepEqual([a.isReady.value, a.isRunning.value], [true, false])
  assert.equal(a.messages.value[0].content, 'Say hello')
  assert.equal(lastAnswer(a), 'Hello from the model.')
  assert.equal(a.state.value.messages, a.messages.value, 'the computed refs read the snapshot')
  assert.ok(a.state.value.totalUsage.inputTokens > 0, 'usage in the state')
  scope.stop()
  unmount()
})

test('vue: guard - the state is updated on every change and never without one', async () => {
  const { agent: a, unmount } = mountAgent([base(plain('ok'))])
  await ready(a)
  const seen: unknown[] = []
  let readyTriggers = 0
  const scope = effectScope()
  scope.run(() => {
    watch(a.state, (s) => seen.push(s), { flush: 'sync' })
    watch(a.isReady, () => (readyTriggers += 1), { flush: 'sync' })
  })
  await a.run('go')
  assert.ok(seen.length > 3, 'every change of the run reached the ref')
  assert.equal(new Set(seen).size, seen.length, 'a new snapshot each time')
  assert.ok(
    seen.every((s) => Object.isFrozen(s)),
    'the controller’s frozen snapshots, as they are',
  )
  assert.equal(readyTriggers, 2, 'isReady: false at the start, true at the end - no more')
  // A call that changes nothing triggers nothing.
  const before = a.state.value
  const count = seen.length
  a.setApprovalMode(a.approvalMode.value)
  a.stop()
  await turn()
  assert.equal(a.state.value, before)
  assert.equal(seen.length, count, 'no update without a change')
  // Read-only: the state is the controller's.
  const warn = console.warn
  const warned: unknown[] = []
  console.warn = (...args: unknown[]) => warned.push(args[0])
  try {
    ;(a.state as { value: unknown }).value = null
  } finally {
    console.warn = warn
  }
  assert.match(String(warned[0]), /readonly/, 'Vue says so')
  assert.equal(a.state.value, before, 'not writable')
  scope.stop()
  unmount()
})

test('vue: the methods reach the controller - consent (approve / deny), the mode, reset, loadChat', async () => {
  const note = noting()
  const { agent: a, unmount } = mountAgent([
    base(note.model, { tools: note.tools, toolApproval: { mode: 'ask-writes' } }),
  ])
  await ready(a)
  assert.equal(a.approvalMode.value, 'ask-writes')
  const asked = () =>
    until(() => a.pendingApprovals.value.length > 0 || !a.isRunning.value, 'a consent request')

  const denied = a.run('Note it')
  await asked()
  assert.equal(a.pendingApprovals.value[0].name, 'save_note')
  a.deny(a.pendingApprovals.value[0].id, 'no')
  await denied
  assert.equal(note.written.length, 0, 'denied: nothing written')

  const allowed = a.run('Note it')
  await asked()
  a.approve(a.pendingApprovals.value[0].id)
  await allowed
  assert.equal(note.written.length, 1, 'approved: written once')
  assert.equal(a.pendingApprovals.value.length, 0)

  a.setApprovalMode('read-only')
  assert.equal(a.approvalMode.value, 'read-only')
  assert.equal(a.send('nothing runs'), false)
  a.loadChat({ sessionId: 'chat-b', messages: [{ id: 'm1', role: 'user', content: 'old' }] })
  assert.equal(a.state.value.sessionId, 'chat-b')
  assert.equal(a.messages.value[0].content, 'old')
  a.reset()
  assert.equal(a.messages.value.length, 0)
  unmount()
})

test('vue: forgetSession takes its check to the controller - asked once a run of the chat is over', async () => {
  const note = noting()
  const { agent: a, unmount } = mountAgent([
    base(note.model, {
      tools: note.tools,
      toolApproval: { mode: 'ask-writes' },
      memory: new IndexedDBStore({ dbName: unique('memory') }),
    }),
  ])
  await ready(a)
  const run = a.run('Note it')
  await until(() => a.pendingApprovals.value.length > 0, 'a consent request')
  let asked = 0
  const forgotten = a.forgetSession(a.state.value.sessionId, {
    stillGone: () => {
      asked += 1
      return false
    },
  })
  a.approve(a.pendingApprovals.value[0].id)
  await run
  await forgotten
  assert.equal(asked, 1)
  unmount()
})

test('vue: calls made in setup, before the controller exists, wait for it and reach it in order', async () => {
  const { agent: a, unmount } = mountAgent(
    [base(plain('ok'), { toolApproval: { mode: 'ask-writes' } })],
    (early) => {
      // In setup: no controller yet (it is made at mount) - the state is the initial one.
      assert.equal(early.status.value, 'idle')
      early.loadChat({ sessionId: 'chat-x', messages: [{ id: 'm', role: 'user', content: 'hi' }] })
      early.setApprovalMode('read-only')
    },
  )
  assert.equal(a.state.value.sessionId, 'chat-x')
  assert.equal(a.messages.value[0].content, 'hi')
  assert.equal(a.approvalMode.value, 'read-only')
  await ready(a)
  unmount()
})

// ── config and options ───────────────────────────────────────────────────

test('vue: a new config object rebuilds (the transcript kept); the same object, or new options, never do', async () => {
  const config = shallowRef(base(plain('first')))
  const other = ref(0)
  const events: string[] = []
  const options = shallowRef({ onEvent: (e: { type: string }) => events.push(`a:${e.type}`) })
  // A getter that reads another ref too: it re-runs, but returns the same object.
  const { agent: a, unmount } = mountAgent([() => (other.value, config.value), options])
  await ready(a)
  const first = a.agent.value
  await a.run('go')
  assert.equal(lastAnswer(a), 'first')
  assert.ok(
    events.some((e) => e === 'a:run.start'),
    'the options’ onEvent',
  )

  other.value += 1
  config.value = config.value
  await turn()
  assert.equal(a.agent.value, first, 'the same object: no rebuild')

  options.value = { onEvent: (e) => events.push(`b:${e.type}`) }
  await turn()
  assert.equal(a.agent.value, first, 'new options: no rebuild')
  await a.run('go')
  assert.ok(
    events.some((e) => e === 'b:run.start'),
    'the new onEvent, live',
  )

  config.value = base(plain('second'))
  assert.equal(a.agent.value, undefined, 'a new config: the old agent let go at once')
  await ready(a)
  assert.ok(a.agent.value && a.agent.value !== first, 'a new agent')
  await a.run('go')
  assert.equal(lastAnswer(a), 'second', 'built from the new config')
  assert.equal(a.messages.value.length, 6, 'the transcript stays')
  unmount()
})

test('vue: a reactive config is handed to the core raw (a class with private fields still works)', async () => {
  // `ref({...})` makes the object a deep proxy; the core's stores keep private fields.
  class Notebook {
    #reads = 0
    list() {
      this.#reads += 1
      return []
    }
    save() {}
    remove() {
      return false
    }
    get reads() {
      return this.#reads
    }
  }
  const store = new Notebook()
  const memory = new IndexedDBStore({ dbName: unique('raw') })
  const config = ref(base(plain('raw ok'), { memory, learning: { store } }))
  const { agent: a, unmount } = mountAgent([config])
  await until(() => a.status.value !== 'initializing', 'the build')
  assert.equal(a.state.value.error, undefined, 'built without an error')
  assert.ok(store.reads > 0, 'the store was read, as itself')
  await a.run('go')
  assert.equal(lastAnswer(a), 'raw ok')
  unmount()
})

// ── lifecycle ────────────────────────────────────────────────────────────

test('vue: guard - unmounting disposes the controller: channels closed, the run aborted, nothing more', async () => {
  const memDb = unique('memory')
  const notebook = countedNotebook()
  const note = noting()
  const { agent: a, unmount } = mountAgent([
    base(note.model, {
      tools: note.tools,
      toolApproval: { mode: 'ask-writes' },
      memory: new IndexedDBStore({ dbName: memDb }),
      learning: { store: notebook },
    }),
  ])
  await ready(a)
  assert.ok(channelsFor(memDb) > 0, 'the other-tab watch is open')
  assert.ok(channelsFor(notebook.dbName, true) > 0, 'the notebook is followed')
  const done = a.run('Note it')
  await until(() => a.pendingApprovals.value.length > 0, 'a consent request')
  unmount()
  const atUnmount = a.state.value
  // Not disposed, the run would wait for its answer for ever: fail instead of hanging.
  const result = await Promise.race([
    done,
    new Promise<undefined>((r) => setTimeout(() => r(undefined), 5_000)),
  ])
  assert.equal(result?.stopped, true, 'the run was aborted')
  assert.equal(note.written.length, 0, 'its waiting request was not allowed')
  assert.equal(channelsFor(memDb), 0, 'no channel for the session')
  assert.equal(channelsFor(notebook.dbName, true), 0, 'no channel for the notebook')
  assert.equal(a.state.value, atUnmount, 'nothing reaches the state after teardown')
  // Inert: every method a no-op.
  assert.equal(await a.run('again'), undefined)
  a.reset()
  a.loadChat({ sessionId: 'other' })
  await turn()
  assert.equal(a.state.value, atUnmount)
})

test('vue: guard - an effectScope: created at once in a page, disposed by scope.stop()', async () => {
  const memDb = unique('scope')
  const g = globalThis as { window?: unknown }
  const scope = effectScope()
  g.window = globalThis // a page (only while useAgent is called)
  let a: UseAgentReturn
  try {
    a = scope.run(() =>
      useAgent(base(plain('scoped'), { memory: new IndexedDBStore({ dbName: memDb }) })),
    )!
  } finally {
    delete g.window
  }
  assert.equal(a.status.value, 'initializing', 'made at once')
  await ready(a)
  await a.run('go')
  assert.equal(lastAnswer(a), 'scoped')
  assert.ok(channelsFor(memDb) > 0)
  scope.stop()
  assert.equal(channelsFor(memDb), 0, 'scope.stop() disposed it')
  assert.equal(await a.run('again'), undefined)
})

test('vue: guard - never a controller on the server: a server render, and an effectScope without a window', async () => {
  const notebook = countedNotebook()
  const config = base(plain('x'), { learning: { store: notebook } })
  let seen: string | undefined
  const html = await renderToString(
    createSSRApp(
      defineComponent({
        setup() {
          const a = useAgent(config)
          seen = a.status.value
          return () => h('p', a.status.value)
        },
      }),
    ),
  )
  assert.equal(html, '<p>idle</p>', 'the initial snapshot rendered')
  assert.equal(seen, 'idle')

  const scope = effectScope()
  const a = scope.run(() => useAgent(config))!
  await new Promise((r) => setTimeout(r, 100))
  assert.equal(a.status.value, 'idle', 'no window: not made')
  assert.equal(notebook.reads, 0, 'no agent was built')
  assert.equal(await a.run('go'), undefined, 'a run needs a controller')
  scope.stop()
})

test('vue: useAgent outside setup() or an effectScope throws (nothing would dispose it)', () => {
  assert.throws(() => useAgent(base(plain('x'))), /setup\(\) or an effectScope/)
})

test('vue: two instances are independent - state, runs, teardown', async () => {
  const one = mountAgent([base(plain('one'))])
  const two = mountAgent([base(plain('two'))])
  await ready(one.agent)
  await ready(two.agent)
  assert.notEqual(one.agent.agent.value, two.agent.agent.value)
  await one.agent.run('go')
  assert.equal(lastAnswer(one.agent), 'one')
  assert.equal(two.agent.messages.value.length, 0, 'the other’s transcript untouched')
  one.unmount()
  await two.agent.run('go')
  assert.equal(lastAnswer(two.agent), 'two', 'the other still works')
  two.unmount()
})

test('vue: provideAgent / injectAgent - one agent for a subtree; injectAgent without a provider throws', async () => {
  let provided: UseAgentReturn | undefined
  let injected: UseAgentReturn | undefined
  const Child = defineComponent({
    setup() {
      injected = injectAgent()
      return () => null
    },
  })
  const { unmount } = mount(
    defineComponent({
      setup() {
        provided = provideAgent(base(plain('shared')))
        return () => h(Child)
      },
    }),
  )
  assert.equal(injected, provided, 'the same object')
  await ready(injected!)
  await injected!.run('go')
  assert.equal(lastAnswer(provided!), 'shared')
  unmount()

  let error: unknown
  const lonely = mount(
    defineComponent({
      setup() {
        try {
          injectAgent()
        } catch (e) {
          error = e
        }
        return () => null
      },
    }),
  )
  assert.match(String(error), /no ancestor called provideAgent/)
  lonely.unmount()
  await nextTick()
})

test('vue: thinking - the level as a ref, set in setup or later, the NEXT run carries it, a level not offered is refused', async () => {
  const { model, calls } = scriptedModel((info): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: JSON.stringify({ thought: 'Say it.', steps: [{ description: 'Say' }] }) }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      default:
        return { text: 'ok' }
    }
  })
  const { agent: a, unmount } = mountAgent(
    [base(model), { thinking: 'low', thinkingLevels: ['auto', 'off', 'low', 'high'] }],
    (early) => {
      // In setup, before the controller: the host's level, and a pick that waits for it.
      assert.equal(early.thinking.value, 'low')
      assert.deepEqual(early.thinkingLevels.value, ['auto', 'off', 'low', 'high'])
      assert.equal(early.setThinking('medium'), false, 'not offered')
      assert.equal(early.setThinking('high'), true)
    },
  )
  await ready(a)
  assert.equal(a.thinking.value, 'high')
  await a.run('one')
  assert.ok(calls.length > 0 && calls.every((c) => c.reasoning === 'high'), 'the run thought hard')
  const before = calls.length
  assert.equal(a.setThinking('auto'), true)
  assert.equal(a.thinking.value, 'auto')
  await a.run('two')
  assert.ok(
    calls.slice(before).every((c) => c.reasoning === undefined),
    'auto sends nothing',
  )
  // Other levels on the live chat: the same agent; a level no longer offered becomes 'auto'.
  const built = a.agent.value
  assert.equal(a.setThinking('high'), true)
  a.setThinkingLevels(['auto', 'off'])
  assert.deepEqual(a.thinkingLevels.value, ['auto', 'off'])
  assert.equal(a.thinking.value, 'auto')
  assert.equal(a.agent.value, built, 'nothing rebuilt')
  assert.equal(a.setThinking('high'), false, 'no longer offered')
  unmount()
})

// ── chats answered at once ───────────────────────────────────────────────

/** A model whose step calls `save_note`, which waits until `release`. */
const holding = () => {
  const writing: string[] = []
  let release = () => {}
  const wait = new Promise<void>((resolve) => (release = resolve))
  const note = noting()
  const tool = defineTool({
    description: 'Save a note.',
    inputSchema: anyObject as never,
    execute: async (input: { text?: string }) => {
      writing.push(String(input.text))
      await wait
      return 'saved'
    },
  })
  return { model: note.model, tools: { save_note: tool }, writing, release }
}

test('vue: backgroundRuns - a chat goes on, is marked and followed; runRefusal, stopChat, stopAll', async () => {
  const held = holding()
  const followed: string[] = []
  const left: string[] = []
  const { agent: a, unmount } = mountAgent(
    [base(held.model, { tools: held.tools }), { backgroundRuns: { maxRuns: 1 } }],
    // In setup, before there is a controller: followed once it is made, unless left by then.
    (early) => {
      early.followHiddenChats({
        update: (view) => followed.push(view.sessionId),
        release: () => {},
      })
      early.followHiddenChats({
        update: (view) => left.push(view.sessionId),
        release: () => {},
      })()
    },
  )
  await ready(a)
  const open = (sessionId: string) => a.loadChat({ sessionId, messages: [] })
  open('a')
  const run = a.run('go')
  await until(() => held.writing.length === 1, 'the call')
  assert.equal(a.runRefusal(), undefined, 'the chat on screen is the one answering')
  open('b')
  assert.deepEqual(a.state.value.chats, { a: 'working' })
  assert.equal(a.state.value.backgroundRuns, true)
  assert.equal(a.isRunning.value, false)
  assert.deepEqual(a.runRefusal(), { reason: 'too-many-chats', limit: 1 })
  assert.ok(followed.includes('a'))
  assert.deepEqual(left, [])
  a.stopChat('a')
  held.release()
  assert.equal((await run)?.stopped, true)
  assert.equal(a.runRefusal(), undefined)

  const again = holding()
  unmount()
  const second = mountAgent([base(again.model, { tools: again.tools }), { backgroundRuns: true }])
  await ready(second.agent)
  second.agent.loadChat({ sessionId: 'c', messages: [] })
  const other = second.agent.run('go')
  await until(() => again.writing.length === 1, 'the call')
  second.agent.loadChat({ sessionId: 'd', messages: [] })
  second.agent.stopAll()
  again.release()
  assert.equal((await other)?.stopped, true)
  second.unmount()
})

// ── the controller ───────────────────────────────────────────────────────

test('vue: the controller is exposed - a voice conversation drives it: record, showSpoken, markHeard, askAboutWrites, decide', async () => {
  let inSetup: unknown = 'not asked'
  const { agent: a, unmount } = mountAgent(
    // The model's every answer outside the stages is one word: `decide`'s.
    [base(plain('yes'), { memory: new IndexedDBStore({ dbName: unique('memory') }) })],
    (early) => (inSetup = early.controller.value),
  )
  assert.equal(inSetup, undefined, 'none before the mount')
  const controller = a.controller.value!
  await ready(a)
  assert.equal(controller.agent, a.agent.value)
  // Every other method of the controller is forwarded as it is.
  assert.deepEqual(
    Object.entries(controller)
      .filter(([name, value]) => typeof value === 'function' && !(name in a))
      .map(([name]) => name)
      .sort(),
    [
      'askAboutWrites',
      'decide',
      'dispose',
      'followRefusals',
      'getSnapshot',
      'markHeard',
      'record',
      'showSpoken',
      'subscribe',
      'update',
    ],
  )

  assert.equal(controller.record({ user: 'what is said', assistant: 'what is answered' }), true)
  await until(() => a.messages.value.length === 2, 'the exchange in the transcript')
  controller.showSpoken(a.messages.value[1].id, 'what is')
  assert.equal(a.messages.value[1].content, 'what is')
  controller.markHeard(a.messages.value[1].id, 4)
  assert.equal(a.messages.value[1].heardUpTo, 4)
  assert.equal(a.messages.value[1].content, 'what is')
  const release = controller.askAboutWrites()
  assert.equal(typeof release, 'function')
  release!()
  const chosen = await controller.decide({
    question: 'Is it said?',
    options: [{ id: 'yes' }, { id: 'no' }],
    context: 'what is said',
  })
  assert.equal(chosen, 'yes')
  unmount()
  assert.equal(controller.disposed, true, 'the scope disposes it')
})
