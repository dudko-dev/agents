// `injectAgent` over a REAL core with the scripted model of the ui package's tests (no network, no
// DOM), in an Angular injector made in Node (`helpers/angular.ts`): a run's events reach the
// signals; a signal changes exactly when the controller's snapshot does; the methods are the
// controller's; a config Signal's new object rebuilds (the transcript kept) and the same one does
// not; destroying the injector disposes the controller (counted channels, timers, listeners); two
// instances are independent; the server makes no controller; the injection context is required.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import {
  computed,
  effect,
  runInInjectionContext,
  signal,
  type EnvironmentInjector,
} from '@angular/core'
import { defineTool, IndexedDBStore, type BrowserAgentConfig } from '@dudko.dev/agent-web'
import { injectAgent, type InjectedAgent, type InjectAgentOptions } from '../dist/index.js'
import {
  scriptedModel,
  stageOf,
  type Reply,
} from '../../agent-web-ui/tests/helpers/scripted-model.ts'
import { ANGULAR_MAJOR, appInjector, componentInjector } from './helpers/angular.ts'

// ── counted fakes (as the controller's own tests count them) ─────────────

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
  override close(): void {
    if (this.#open) openChannels.set(this.#name, (openChannels.get(this.#name) ?? 1) - 1)
    this.#open = false
    super.close()
  }
}
globalThis.BroadcastChannel = CountedChannel as typeof BroadcastChannel
/** Open channels whose name has `part` - not the stores' own notice posts (`/storage:`). */
const channelsFor = (part: string): number =>
  [...openChannels]
    .filter(([name]) => name.includes(part) && !name.includes('/storage:'))
    .reduce((n, [, c]) => n + c, 0)

// ── helpers ──────────────────────────────────────────────────────────────

const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const until = async (check: () => boolean, what: string, ms = 30_000): Promise<void> => {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await turn()
  }
}
const ready = (a: InjectedAgent) => until(() => a.isReady(), 'the agent')

const app = appInjector('browser')

/** `injectAgent` in a new component's injector. */
const mount = (
  config: BrowserAgentConfig | ReturnType<typeof signal<BrowserAgentConfig>>,
  options?: InjectAgentOptions,
  parent: EnvironmentInjector = app,
) => {
  const injector = componentInjector(parent)
  const agent = runInInjectionContext(injector, () => injectAgent(config, options))
  return { agent, injector }
}

/** The AI SDK's schema shape, by hand. */
const anyObject = {
  [Symbol.for('vercel.ai.schema')]: true,
  jsonSchema: { type: 'object', properties: { text: { type: 'string' } } },
  validate: async (value: unknown) => ({ success: true, value }),
}

/** A tool that writes (so `ask-writes` asks), counting its calls. */
const noteTool = () => {
  const written: string[] = []
  const tool = defineTool({
    description: 'Save a note.',
    inputSchema: anyObject as never,
    execute: async (input: { text?: string }) => {
      written.push(String(input.text))
      return 'saved'
    },
  })
  return { tool, written }
}

/** A model whose step calls `save_note` once, then answers `answer`. */
const noting = (answer: string) =>
  scriptedModel((info): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: JSON.stringify({ thought: 'Note it.', steps: [{ description: 'Note' }] }) }
      case 'executor':
        return info.results.length < 1
          ? { toolCalls: [{ name: 'save_note', args: { text: 'note 1' } }] }
          : { text: 'Noted.' }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      default:
        return { text: answer }
    }
  })

/** A model that answers `answer` at once. */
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
  })

/** A model that asks the person a question, then answers. */
const asking = () =>
  scriptedModel((info): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: JSON.stringify({ thought: 'Ask.', steps: [{ description: 'Ask' }] }) }
      case 'executor':
        return info.results.length === 0
          ? {
              toolCalls: [
                {
                  name: 'ask_user',
                  args: {
                    question: 'Which colour?',
                    options: [{ label: 'Red' }, { label: 'Blue' }],
                  },
                },
              ],
            }
          : { text: 'Asked.' }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      default:
        return { text: 'Done.' }
    }
  })

const base = (model: unknown, over: Partial<BrowserAgentConfig> = {}): BrowserAgentConfig => ({
  model: model as BrowserAgentConfig['model'],
  toolMode: 'native',
  ...over,
})

const lastAnswer = (a: InjectedAgent) =>
  a
    .messages()
    .filter((m) => m.role === 'assistant')
    .at(-1)?.content

// ── tests ────────────────────────────────────────────────────────────────

test(`angular ${ANGULAR_MAJOR}: a run’s events reach the signals`, async () => {
  const { agent, injector } = mount(base(plain('Hello from the model.').model))
  assert.ok(agent.controller, 'made at once in the browser')
  assert.equal(agent.status(), 'initializing')
  assert.equal(agent.agent(), undefined)
  await ready(agent)
  assert.ok(agent.agent(), 'the agent signal, once built')
  assert.equal(agent.agent(), agent.controller.agent)
  const statuses = new Set<string>()
  const off = agent.controller.subscribe(() => statuses.add(agent.status()))
  const result = await agent.run('Say hello')
  off()
  assert.equal(result?.stopped, false)
  assert.ok(statuses.has('running'), 'the status signal said running while it ran')
  assert.deepEqual([agent.status(), agent.isReady(), agent.isRunning()], ['ready', true, false])
  assert.equal(agent.messages()[0].content, 'Say hello')
  assert.equal(lastAnswer(agent), 'Hello from the model.')
  assert.ok(agent.state().plan, 'the rest of the state')
  assert.ok(agent.state().totalUsage.inputTokens > 0)
  assert.equal(agent.approvalMode(), 'autopilot')
  injector.destroy()
})

test('guard: the state signal is the controller’s snapshot - set on every change, never re-set when nothing changed', async () => {
  const { agent, injector } = mount(base(plain('ok').model))
  const c = agent.controller!
  await ready(agent)
  // Every notice of the controller: the signal holds THAT snapshot (the same object, not a copy).
  let notices = 0
  let mismatches = 0
  c.subscribe(() => {
    notices += 1
    if (agent.state() !== c.getSnapshot()) mismatches += 1
  })
  // A computed over the signal re-runs only when the signal got a new value.
  let evaluations = 0
  const seen = computed(() => {
    evaluations += 1
    return agent.state()
  })
  seen()
  const values = new Set<unknown>([seen()])
  const done = c.run('go')
  while (agent.controller && !(await Promise.race([done.then(() => true), turn()]))) {
    values.add(seen())
  }
  await done
  values.add(seen())
  assert.ok(notices > 3, 'the run changed the state')
  assert.equal(mismatches, 0, 'the signal was the snapshot at every notice')
  assert.equal(evaluations, values.size, 'one evaluation per new value')

  // Nothing changes: no new value, the computed does not re-run.
  const before = evaluations
  agent.setApprovalMode(agent.approvalMode())
  seen()
  await sleep(20)
  seen()
  assert.equal(evaluations, before, 'the same mode: no new value')

  // A change elsewhere in the state does not wake what reads one part of it.
  let messageReads = 0
  const count = computed(() => {
    messageReads += 1
    return agent.messages().length
  })
  count()
  agent.setApprovalMode('read-only')
  assert.equal(agent.approvalMode(), 'read-only', 'the mode changed')
  count()
  assert.equal(messageReads, 1, 'messages() kept its value: its readers did not re-run')
  injector.destroy()
})

test('guard: a method called inside an effect still updates the signals (a write from a reactive context)', async () => {
  const { agent, injector } = mount(base(plain('ok').model), { autoStart: false })
  const strict = signal(false)
  effect(
    () => {
      if (strict()) agent.setApprovalMode('read-only')
    },
    { injector },
  )
  await sleep(20)
  strict.set(true)
  await until(() => agent.controller!.getSnapshot().approvalMode === 'read-only', 'the effect')
  await sleep(20)
  assert.equal(agent.approvalMode(), 'read-only', 'the signal took the change')
  assert.equal(agent.state(), agent.controller!.getSnapshot())
  injector.destroy()
})

// Since Angular 19 an effect may write signals, so the test above holds without `untracked` too.
// A `computed` (and what is built like one: `linkedSignal`, a resource's params) still may not:
// without `untracked` the binding's own write would throw NG0600 there.
test('guard: a method called inside a computed still updates the signals (a write from a reactive context)', () => {
  const { agent, injector } = mount(base(plain('ok').model), { autoStart: false })
  const mode = computed(() => {
    agent.setApprovalMode('read-only')
    return agent.controller!.getSnapshot().approvalMode
  })
  assert.equal(mode(), 'read-only', 'the computed ran without NG0600')
  assert.equal(agent.approvalMode(), 'read-only', 'the signal took the change')
  assert.equal(agent.state(), agent.controller!.getSnapshot())
  injector.destroy()
})

test('methods are the controller’s: consent, questions, steering and the mode through the signals', async () => {
  const note = noteTool()
  const { agent, injector } = mount(
    base(noting('done').model, {
      tools: { save_note: note.tool },
      toolApproval: { mode: 'ask-writes' },
    }),
  )
  const c = agent.controller!
  for (const name of [
    'run',
    'stop',
    'approve',
    'deny',
    'answerQuestion',
    'send',
    'reset',
  ] as const) {
    assert.equal(agent[name], c[name], `${name} is the controller’s own`)
  }
  await ready(agent)
  const done = agent.run('Note')
  await until(() => agent.pendingApprovals().length > 0, 'the consent request')
  assert.equal(agent.isRunning(), true)
  assert.equal(note.written.length, 0, 'waits for the person')
  agent.approve(agent.pendingApprovals()[0].id)
  await done
  assert.deepEqual(note.written, ['note 1'])
  assert.equal(agent.pendingApprovals().length, 0)
  assert.equal(lastAnswer(agent), 'done')

  agent.setApprovalMode('autopilot')
  assert.equal(agent.approvalMode(), 'autopilot')
  agent.reset()
  assert.equal(agent.messages().length, 0)
  injector.destroy()

  // The model's question waits in pendingQuestions; the answer reaches it.
  const q = mount(base(asking().model, { askUser: true }))
  await ready(q.agent)
  const asked = q.agent.run('Pick')
  await until(() => q.agent.pendingQuestions().length > 0, 'the question')
  const question = q.agent.pendingQuestions()[0]
  assert.equal(question.question, 'Which colour?')
  assert.equal(q.agent.answerQuestion(question.id, { choice: ['Blue'] }), true)
  await asked
  assert.equal(q.agent.pendingQuestions().length, 0)
  q.injector.destroy()
})

test('guard: a config Signal - a new object rebuilds (the transcript kept), the same object never does', async () => {
  const config = signal(base(plain('first').model))
  const { agent, injector } = mount(config)
  // Every update the binding asks of the controller (the effect runs after this line).
  const c = agent.controller!
  const updates: BrowserAgentConfig[] = []
  const realUpdate = c.update
  c.update = (next, how) => {
    updates.push(next)
    realUpdate(next, how)
  }
  await ready(agent)
  const one = agent.agent()
  // The effect's first run (with the object the controller was made with) builds nothing.
  await sleep(50)
  assert.equal(agent.agent(), one, 'no rebuild for the initial config')
  assert.equal(updates.length, 0, 'no update for the object the controller was made with')
  await agent.run('go')
  assert.equal(lastAnswer(agent), 'first')

  // The same object again: no notice at all (a signal), and so no rebuild.
  config.set(config())
  await sleep(50)
  assert.equal(agent.agent(), one)
  assert.equal(updates.length, 0)
  // A copy with the same content is a new object: a rebuild, with the transcript kept.
  config.set(base(plain('second').model))
  await until(() => agent.agent() !== one && agent.isReady(), 'the rebuild')
  assert.notEqual(agent.agent(), one, 'a new agent')
  assert.deepEqual(updates, [config()], 'one update, with the new object')
  assert.equal(agent.messages().length, 2, 'the transcript stays')
  await agent.run('again')
  assert.equal(lastAnswer(agent), 'second', 'built from the new config')
  const two = agent.agent()

  // A plain value is read once: no effect, nothing rebuilt later.
  const plainConfig = base(plain('x').model)
  const fixed = mount(plainConfig)
  await ready(fixed.agent)
  const built = fixed.agent.agent()
  await sleep(50)
  assert.equal(fixed.agent.agent(), built)
  fixed.injector.destroy()

  // After the injector is destroyed, the Signal's changes reach nothing.
  injector.destroy()
  config.set(base(plain('third').model))
  await sleep(50)
  assert.equal(agent.controller!.disposed, true)
  assert.equal(agent.agent(), two, 'the signals stay as they were')
  assert.equal(updates.length, 1, 'the effect died with the injector')
})

test('guard: destroying the injector disposes the controller - the run aborted, its request denied, no channel, no listener', async () => {
  const memDb = `angular-memory-${process.pid}`
  const note = noteTool()
  const { agent, injector } = mount(
    base(noting('done').model, {
      tools: { save_note: note.tool },
      toolApproval: { mode: 'ask-writes' },
      memory: new IndexedDBStore({ dbName: memDb }),
    }),
  )
  const c = agent.controller!
  await ready(agent)
  assert.ok(channelsFor(memDb) > 0, 'the other-tab watch is open')
  const done = agent.run('Note')
  await until(() => agent.pendingApprovals().length > 0, 'the consent request')

  const atDestroy = agent.state()
  let after = 0
  effect(
    () => {
      agent.state()
      after += 1
    },
    { injector: app },
  )
  await sleep(20)
  const afterBefore = after
  injector.destroy()
  assert.equal(c.disposed, true, 'disposed with the injector')
  const result = await done
  assert.equal(result?.stopped, true, 'the run was aborted')
  assert.equal(note.written.length, 0, 'the waiting request was not allowed')
  assert.equal(channelsFor(memDb), 0, 'no channel left')
  await sleep(50)
  assert.equal(agent.state(), atDestroy, 'the state signal stays as it was')
  assert.equal(after, afterBefore, 'nothing reading it was woken after the destroy')
  // Methods are inert from here (the controller's own rule).
  assert.equal(await agent.run('again'), undefined)
  assert.equal(agent.state(), atDestroy)
})

test('guard: destroying the injector lets go of the subscription (nothing of the view kept alive)', async () => {
  setFlagsFromString('--expose-gc')
  const gc = runInNewContext('gc') as () => void
  let ref: WeakRef<object> | undefined
  let controller: InjectedAgent['controller']
  ;(() => {
    const { agent, injector } = mount(base(plain('ok').model), { autoStart: false })
    controller = agent.controller
    ref = new WeakRef(agent.state)
    injector.destroy()
  })()
  for (let i = 0; i < 10 && ref?.deref(); i += 1) {
    await sleep(10)
    gc()
  }
  assert.equal(ref?.deref(), undefined, 'the signals were released')
  assert.equal(controller?.disposed, true)
})

test('two instances are independent - state, runs, consent, destruction', async () => {
  const noteA = noteTool()
  const a = mount(
    base(noting('A done').model, {
      tools: { save_note: noteA.tool },
      toolApproval: { mode: 'ask-writes' },
    }),
  )
  const b = mount(base(plain('B says hi').model))
  await ready(a.agent)
  await ready(b.agent)
  assert.notEqual(a.agent.controller, b.agent.controller)
  const bBefore = b.agent.state()
  const runA = a.agent.run('Note')
  await until(() => a.agent.pendingApprovals().length > 0, 'a’s request')
  assert.equal(b.agent.state(), bBefore, 'a’s run is not b’s news')
  b.agent.deny(a.agent.pendingApprovals()[0].id)
  await turn()
  assert.equal(a.agent.pendingApprovals().length, 1, 'b cannot answer a’s request')
  await b.agent.run('hi')
  assert.equal(lastAnswer(b.agent), 'B says hi')
  b.injector.destroy()
  assert.equal(a.agent.controller!.disposed, false, 'b’s destruction is not a’s')
  a.agent.approve(a.agent.pendingApprovals()[0].id)
  await runA
  assert.equal(lastAnswer(a.agent), 'A done')
  a.injector.destroy()
})

test('guard: on the server no controller is made - the initial snapshot, inert methods, no channel', async () => {
  const server = appInjector('server')
  const memDb = `angular-server-${process.pid}`
  const config = signal(
    base(plain('ok').model, {
      sessionId: 'chat-1',
      toolApproval: { mode: 'ask-writes' },
      memory: new IndexedDBStore({ dbName: memDb }),
    }),
  )
  const { agent, injector } = mount(config, {}, server)
  assert.equal(agent.controller, undefined)
  assert.deepEqual(
    [agent.status(), agent.isReady(), agent.isRunning(), agent.approvalMode()],
    ['idle', false, false, 'ask-writes'],
  )
  assert.equal(agent.state().sessionId, 'chat-1')
  assert.equal(await agent.run('go'), undefined)
  assert.equal(agent.send('x'), false)
  assert.equal(agent.answerQuestion('q', { declined: true }), false)
  agent.stop()
  agent.reset()
  await assert.rejects(agent.approveAppToolCall({} as never), /not ready/)
  config.set(base(plain('other').model))
  await sleep(50)
  assert.equal(agent.status(), 'idle', 'nothing built, ever')
  assert.equal(channelsFor(memDb), 0, 'no channel opened')
  injector.destroy()
  server.destroy()
})

test('the injection context: required, or an injector given', () => {
  assert.throws(
    () => injectAgent(base(plain('ok').model)),
    /injectAgent\(\) can only be used within an injection context/,
  )
  const injector = componentInjector(app)
  const agent = injectAgent(base(plain('ok').model), { injector, autoStart: false })
  assert.ok(agent.controller)
  injector.destroy()
  assert.equal(agent.controller.disposed, true, 'the given injector’s life')
})

test('teardown: the application', () => {
  app.destroy()
})

test(`angular ${ANGULAR_MAJOR}: thinking - signals, setThinking for the NEXT run, a level not offered is refused; inert on the server`, async () => {
  const p = plain('ok')
  const browser = appInjector('browser')
  const { agent, injector } = mount(
    base(p.model),
    { thinking: 'high', thinkingLevels: ['auto', 'off', 'high'] },
    browser,
  )
  assert.equal(agent.thinking(), 'high')
  assert.deepEqual(agent.thinkingLevels(), ['auto', 'off', 'high'])
  await ready(agent)
  await agent.run('one')
  assert.ok(p.calls.length > 0 && p.calls.every((c) => c.reasoning === 'high'))
  assert.equal(agent.setThinking('low'), false, 'not offered')
  assert.equal(agent.setThinking('auto'), true)
  assert.equal(agent.thinking(), 'auto')
  const before = p.calls.length
  await agent.run('two')
  assert.ok(
    p.calls.slice(before).every((c) => c.reasoning === undefined),
    'auto sends nothing',
  )
  // Other levels on the live chat: the same agent; a level no longer offered becomes 'auto'.
  const built = agent.agent()
  assert.equal(agent.setThinking('high'), true)
  agent.setThinkingLevels(['auto', 'off'])
  assert.deepEqual(agent.thinkingLevels(), ['auto', 'off'])
  assert.equal(agent.thinking(), 'auto')
  assert.equal(agent.agent(), built, 'nothing rebuilt')
  injector.destroy()

  const server = mount(base(p.model), { thinking: 'off' }, appInjector('server'))
  assert.equal(server.agent.controller, undefined)
  assert.equal(server.agent.thinking(), 'off', 'the initial snapshot has the host level')
  assert.equal(server.agent.setThinking('high'), false)
  server.agent.setThinkingLevels(['auto'])
  assert.equal(server.agent.thinking(), 'off', 'inert on the server')
  server.injector.destroy()
  browser.destroy()
})

// ── chats answered at once ───────────────────────────────────────────────

test(`angular ${ANGULAR_MAJOR}: backgroundRuns - a chat goes on, is marked and followed; runRefusal, stopChat, stopAll; inert on the server`, async () => {
  // `app` is gone with the teardown test above.
  const browser = appInjector('browser')
  const note = noteTool()
  const { agent, injector } = mount(
    base(noting('All done.').model, {
      tools: { save_note: note.tool },
      toolApproval: { mode: 'ask-writes' },
    }),
    { backgroundRuns: { maxRuns: 1 } },
    browser,
  )
  await ready(agent)
  const followed: string[] = []
  const off = agent.followHiddenChats({
    update: (view) => followed.push(view.sessionId),
    release: () => {},
  })
  for (const [asked, other] of [
    ['a', 'b'],
    ['c', 'd'],
  ]) {
    agent.loadChat({ sessionId: asked, messages: [] })
    const run = agent.run('go')
    await until(() => agent.pendingApprovals().length === 1, 'the consent')
    agent.loadChat({ sessionId: other, messages: [] })
    // The chat of the round before ended unseen: it keeps that mark.
    assert.deepEqual(agent.state().chats, {
      ...(asked === 'c' ? { a: 'unseen' } : {}),
      [asked]: 'waiting',
    })
    assert.equal(agent.state().backgroundRuns, true)
    assert.deepEqual(agent.runRefusal(), { reason: 'too-many-chats', limit: 1 })
    assert.ok(followed.includes(asked), `${asked} is followed`)
    if (asked === 'a') agent.stopChat(asked)
    else agent.stopAll()
    assert.equal((await run)?.stopped, true)
    assert.equal(agent.runRefusal(), undefined)
  }
  off()
  injector.destroy()
  browser.destroy()
  assert.equal(note.written.length, 0)

  const server = mount(base(plain('x').model), { backgroundRuns: true }, appInjector('server'))
  assert.equal(server.agent.runRefusal(), undefined)
  assert.doesNotThrow(() => {
    server.agent.stopAll()
    server.agent.stopChat('a')
    server.agent.followHiddenChats({ update: () => {}, release: () => {} })()
  })
})
