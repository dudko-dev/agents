// The binding over a REAL core with a scripted model (no network, no DOM), read the way Svelte
// reads it: `svelte/store`'s `get` and `derived` (Svelte 5's own; Svelte 4's are the same
// contract), and subscribe / unsubscribe as a component's `$agent` does on mount / unmount.
import {
  asking,
  base,
  channelsFor,
  counted,
  inTab,
  noteTool,
  noting,
  notStoragePosts,
  plain,
  sleep,
  timers,
  turn,
  unique,
  until,
} from './helpers/agent.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { IndexedDBStore, postStorageChange } from '@dudko.dev/agent-web'
import type { AgentControllerSnapshot } from '@dudko.dev/agent-web-ui/controller'
import { derived, get } from 'svelte/store'
import { get as get4, derived as derived4 } from 'svelte4/store'
import { createAgent, type AgentStore } from '../dist/index.js'

/** Subscribe as a component's `$agent` does; `values` is every value it was given. */
const mount = (agent: AgentStore) => {
  const values: AgentControllerSnapshot[] = []
  const off = agent.subscribe((v) => values.push(v))
  return { values, off, last: () => values.at(-1) as AgentControllerSnapshot }
}
const lastAnswer = (s: AgentControllerSnapshot) =>
  s.messages.filter((m) => m.role === 'assistant').at(-1)?.content
const microtasks = async () => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve()
}

// ── the store contract ───────────────────────────────────────────────────

test('store: subscribe calls run at once with the current value and returns the unsubscribe; get() reads without building', async () => {
  const { config, reads } = counted(base(plain('hi').model))
  const agent = createAgent(config)
  // `get` subscribes and unsubscribes in one go: the initial snapshot, nothing built.
  const first = get(agent)
  assert.equal(first.status, 'idle', 'the initial snapshot')
  assert.equal(first.messages.length, 0)
  assert.equal(get4(agent), first, 'Svelte 4’s get reads it too')
  await microtasks()
  await sleep(20)
  assert.equal(reads(), 0, 'no controller was made for a get()')
  assert.equal(agent.agent, undefined)

  let calls = 0
  let given: AgentControllerSnapshot | undefined
  const off = agent.subscribe((v) => {
    calls += 1
    given = v
  })
  assert.equal(calls, 1, 'called at once')
  assert.ok(given)
  await until(() => given?.isReady === true, 'the agent')
  assert.ok(reads() > 0, 'a subscriber builds the agent')
  const heard = calls
  off()
  off()
  await agent.run('hi')
  assert.equal(calls, heard, 'nothing after unsubscribe')
  agent.destroy()
})

test('store: a run’s events reach the store - $agent, the derived stores, svelte/store’s derived', async () => {
  const agent = createAgent(base(plain('Hello from the model.').model))
  const view = mount(agent)
  const statuses: string[] = []
  const offStatus = agent.status.subscribe((s) => statuses.push(s))
  const answers: (string | undefined)[] = []
  const offDerived = derived(agent, (s) => lastAnswer(s)).subscribe((a) => answers.push(a))
  const offDerived4 = derived4(agent.messages, (m) => m.length).subscribe(() => {})
  // A derived store over two of ours, one of which never changes: it must follow the other.
  const both: string[] = []
  const offBoth = derived(
    [agent.select((s) => s.sessionId), agent.status],
    ([id, st]) => `${id}:${st}`,
  ).subscribe((v) => both.push(v))
  const ready: boolean[] = []
  const offReady = agent.isReady.subscribe((r) => ready.push(r))
  await until(() => view.last().isReady, 'the agent')
  const result = await agent.run('Say hello')
  assert.equal(result?.final, 'Hello from the model.')
  assert.equal(lastAnswer(view.last()), 'Hello from the model.')
  assert.equal(get(agent.messages).length, 2)
  assert.equal(get(agent.messages)[0].content, 'Say hello')
  assert.ok(view.last().totalUsage.totalTokens > 0, 'usage')
  // The initial snapshot (idle), the controller's (building), then the run.
  assert.deepEqual(statuses, ['idle', 'initializing', 'ready', 'running', 'ready'])
  assert.deepEqual(
    ready,
    [false, true, false, true],
    'a derived store hears changes of its value only',
  )
  assert.equal(answers.at(-1), 'Hello from the model.')
  assert.equal(get(agent.isRunning), false)
  assert.deepEqual(get(agent.pendingApprovals), [])
  assert.deepEqual(get(agent.pendingQuestions), [])
  assert.deepEqual(both, [
    'default:idle',
    'default:initializing',
    'default:ready',
    'default:running',
    'default:ready',
  ])
  for (const off of [view.off, offStatus, offDerived, offDerived4, offReady, offBoth]) off()
  agent.destroy()
})

test('store: guard - subscribers are called on every change and never when nothing changed', async () => {
  const agent = made(base(plain('ok').model))
  const view = mount(agent)
  await until(() => view.last().isReady, 'the agent')
  await agent.run('go')
  // Every value given is a new snapshot: never the same one twice in a row.
  for (let i = 1; i < view.values.length; i += 1)
    assert.notEqual(view.values[i], view.values[i - 1], `value ${i} repeats the one before`)
  // Settled: nothing more, however long.
  const settled = view.values.length
  await sleep(100)
  assert.equal(view.values.length, settled, 'no call while nothing changes')
  // The same config again (a `$effect` re-run, `$: agent.update(config)`): nothing changes.
  const same = view.last()
  agent.update(agentConfigOf(agent))
  await sleep(50)
  assert.equal(view.values.length, settled, 'update with the same config is not a change')
  assert.equal(view.last(), same)
  // A selected value that did not change is not a call.
  let picks = 0
  const offPick = agent.select((s) => s.sessionId).subscribe(() => (picks += 1))
  agent.reset()
  await until(() => view.last().messages.length === 0, 'the reset')
  assert.equal(picks, 1, 'the session id did not change')
  offPick()
  view.off()
  agent.destroy()
})

test('store: guard - a subscriber that changes the store from inside its run: the others hear each value once, the latest last', async () => {
  const agent = createAgent(base(plain('ok').model))
  let switched = false
  // The first subscriber switches the mode the moment the agent is ready (a synchronous change).
  const offA = agent.subscribe((s) => {
    if (s.isReady && !switched) {
      switched = true
      agent.setApprovalMode('read-only')
    }
  })
  const view = mount(agent)
  const modes: string[] = []
  const offMode = derived(agent, (s) => s.approvalMode).subscribe((m) => modes.push(m))
  await until(() => view.last().approvalMode === 'read-only', 'the switch')
  await sleep(20)
  for (let i = 1; i < view.values.length; i += 1)
    assert.notEqual(view.values[i], view.values[i - 1], `value ${i} given twice`)
  assert.equal(view.last(), get(agent), 'the latest value last')
  assert.deepEqual(modes, ['autopilot', 'read-only'])
  for (const off of [offA, view.off, offMode]) off()
  agent.destroy()
})

// The config a store was made from (kept by the test, as a component keeps its prop).
const configs = new WeakMap<AgentStore, ReturnType<typeof base>>()
const agentConfigOf = (agent: AgentStore) => configs.get(agent) as ReturnType<typeof base>
const made = (config: ReturnType<typeof base>, options?: Parameters<typeof createAgent>[1]) => {
  const agent = createAgent(config, options)
  configs.set(agent, config)
  return agent
}

test('store: the methods reach the controller - approve, deny, answerQuestion, send, stop, reset, loadChat', async () => {
  // Consent: ask-writes asks, approve lets the call run, deny refuses it.
  const note = noteTool()
  const agent = made(
    base(noting('done').model, {
      tools: { save_note: note.tool },
      toolApproval: { mode: 'ask-writes' },
    }),
  )
  const view = mount(agent)
  await until(() => view.last().isReady, 'the agent')
  const first = agent.run('Note it')
  await until(() => get(agent.pendingApprovals).length > 0, 'a consent request')
  assert.equal(get(agent.pendingApprovals)[0].name, 'save_note')
  agent.approve(get(agent.pendingApprovals)[0].id)
  await first
  assert.deepEqual(note.written, ['note 1'])
  const second = agent.run('Note it again')
  await until(() => get(agent.pendingApprovals).length > 0, 'a consent request')
  agent.deny(get(agent.pendingApprovals)[0].id, 'no')
  await second
  assert.equal(note.written.length, 1, 'denied: not run')
  agent.setApprovalMode('read-only')
  assert.equal(get(agent).approvalMode, 'read-only')

  // reset clears the transcript; loadChat switches the session.
  agent.reset()
  await until(() => get(agent).messages.length === 0, 'the reset')
  agent.loadChat({ sessionId: 'other', messages: [] })
  assert.equal(get(agent).sessionId, 'other')
  view.off()
  agent.destroy()

  // Questions: the model asks, the answer reaches it.
  const q = asking()
  const asker = createAgent(base(q.model, { askUser: true }))
  const qView = mount(asker)
  await until(() => qView.last().isReady, 'the agent')
  const run = asker.run('Pick')
  await until(() => get(asker.pendingQuestions).length > 0, 'the question')
  const question = get(asker.pendingQuestions)[0]
  assert.equal(question.question, 'Which colour?')
  assert.equal(asker.answerQuestion(question.id, { choice: ['Blue'] }), true)
  await run
  assert.deepEqual(q.calls.filter((c) => c.system.includes('EXECUTOR')).at(-1)?.results, [
    'The user chose: "Blue". Go on with that.',
  ])
  // send: false when nothing runs; stop ends a run (a question waiting is declined).
  assert.equal(asker.send('hello?'), false)
  const stopped = asker.run('Pick again')
  await until(() => get(asker.pendingQuestions).length > 0, 'the question')
  assert.equal(asker.send('by the way'), true, 'reaches the running run')
  asker.stop()
  assert.equal((await stopped)?.stopped, true)
  assert.equal(get(asker.pendingQuestions).length, 0)
  qView.off()
  asker.destroy()
})

test('store: forgetSession takes its check to the controller - asked once a run of the chat is over', async () => {
  const note = noteTool()
  const agent = made(
    base(noting('done').model, {
      tools: { save_note: note.tool },
      toolApproval: { mode: 'ask-writes' },
      memory: new IndexedDBStore({ dbName: unique('memory') }),
    }),
  )
  const view = mount(agent)
  await until(() => view.last().isReady, 'the agent')
  const run = agent.run('Note it')
  await until(() => get(agent.pendingApprovals).length > 0, 'a consent request')
  let asked = 0
  const forgotten = agent.forgetSession(get(agent).sessionId, {
    stillGone: () => {
      asked += 1
      return false
    },
  })
  agent.approve(get(agent.pendingApprovals)[0].id)
  await run
  await forgotten
  assert.equal(asked, 1)
  view.off()
  agent.destroy()
})

test('store: calls made before the controller exists (an onMount) reach it; the ones that need a run answer as with none', async () => {
  const agent = createAgent(base(plain('ok').model))
  const view = mount(agent)
  // Same tick as the subscription: no controller yet.
  assert.equal(agent.agent, undefined)
  agent.loadChat({
    sessionId: 'restored',
    messages: [{ id: 'm1', role: 'user', content: 'from before' }],
  })
  agent.setApprovalMode('read-only')
  assert.equal(agent.send('x'), false)
  assert.equal(agent.answerQuestion('q', { declined: true }), false)
  await assert.rejects(agent.approveAppToolCall({} as never), /not ready/)
  await until(() => view.last().isReady, 'the agent')
  assert.equal(view.last().sessionId, 'restored')
  assert.equal(view.last().messages[0].content, 'from before')
  assert.equal(view.last().approvalMode, 'read-only')
  view.off()
  agent.destroy()
})

test('store: update - a new config builds a new agent and keeps the transcript; the same config with new options does not rebuild', async () => {
  const one = base(plain('first').model)
  const agent = createAgent(one)
  const view = mount(agent)
  await until(() => view.last().isReady, 'the agent')
  await agent.run('go')
  const firstAgent = agent.agent
  assert.ok(firstAgent)

  agent.update(base(plain('second').model))
  await until(() => view.last().isReady && agent.agent !== undefined, 'the new agent')
  assert.notEqual(agent.agent, firstAgent, 'a new agent')
  await agent.run('go')
  assert.equal(lastAnswer(view.last()), 'second', 'built from the new config')
  assert.equal(view.last().messages.length, 4, 'the transcript stays')

  // The same object, new options: no rebuild, the options are taken (onEvent is read live).
  const kept = agent.agent
  const current = base(plain('third').model)
  agent.update(current, {}) // a new object: rebuild once
  await until(
    () => view.last().isReady && agent.agent !== undefined && agent.agent !== kept,
    'rebuild',
  )
  const third = agent.agent
  let events = 0
  agent.update(current, { onEvent: () => (events += 1) })
  await sleep(20)
  assert.equal(agent.agent, third, 'no rebuild for the same config')
  await agent.run('go')
  assert.ok(events > 0, 'the new options were taken')
  assert.equal(lastAnswer(view.last()), 'third')

  // Without a live controller the next one is made from the latest config.
  view.off()
  await microtasks()
  assert.equal(agent.agent, undefined)
  agent.update(base(plain('fourth').model))
  const again = mount(agent)
  await until(() => again.last().isReady, 'the agent')
  await agent.run('go')
  assert.equal(lastAnswer(again.last()), 'fourth')
  again.off()
  agent.destroy()
})

// ── lifecycle and teardown ───────────────────────────────────────────────

test('store: guard - the last subscriber leaving (a component unmounting) leaves nothing behind: no channel, no timer, no listener, the run aborted', async () => {
  const memDb = unique('memory')
  const skillsDb = unique('skills')
  let notebookReads = 0
  const note = noteTool()
  const agent = inTab('A', () =>
    createAgent(
      base(noting('done').model, {
        tools: { save_note: note.tool },
        toolApproval: { mode: 'ask-writes' },
        memory: new IndexedDBStore({ dbName: memDb }),
        learning: {
          store: {
            dbName: skillsDb,
            list: () => {
              notebookReads += 1
              return []
            },
            save: () => {},
            remove: () => false,
          },
        },
      }),
    ),
  )
  // Two readers, as `$agent` in a component and a derived store in its child.
  const view = inTab('A', () => mount(agent))
  const offChild = inTab('A', () => agent.isRunning.subscribe(() => {}))
  await until(() => view.last().isReady, 'the agent')
  assert.ok(channelsFor('A', memDb, notStoragePosts) > 0, 'the other-tab watch is open')
  assert.ok(channelsFor('A', skillsDb) > 0, 'the notebook is followed')

  // A run waits for consent; another tab changed the notebook (a coalesced re-read is pending).
  const done = inTab('A', () => agent.run('Note'))
  await until(() => get(agent.pendingApprovals).length > 0, 'a consent request')
  timers.on = true
  inTab('B', () => postStorageChange(skillsDb, { kind: 'skills', op: 'put', key: 'x' }))
  await until(() => timers.live.size > 0, 'the coalesced re-read')
  timers.on = false
  const readsBefore = notebookReads

  // One reader leaves: nothing ends.
  offChild()
  await microtasks()
  assert.ok(agent.agent, 'still live with a subscriber')
  // The last one leaves (the component unmounts).
  const heard = view.values.length
  view.off()
  await microtasks()
  assert.equal(agent.agent, undefined, 'the controller is gone')
  const result = await done
  assert.equal(result?.stopped, true, 'the run was aborted')
  assert.equal(note.written.length, 0, 'the waiting request was not allowed')
  assert.equal(channelsFor('A', memDb, notStoragePosts), 0, 'no channel for the session')
  assert.equal(channelsFor('A', skillsDb), 0, 'no channel for the notebook')
  assert.equal(timers.live.size, 0, 'no timer')
  await sleep(150)
  assert.equal(notebookReads, readsBefore, 'the notebook was not read again')
  assert.equal(view.values.length, heard, 'the unsubscribed reader heard nothing more')

  // Mounted again: a new controller from the same config, which works.
  const back = inTab('A', () => mount(agent))
  assert.equal(back.last().messages.length, 0, 'a new controller starts from the initial snapshot')
  await until(() => back.last().isReady, 'the agent again')
  agent.setApprovalMode('autopilot')
  await inTab('A', () => agent.run('Note'))
  assert.equal(note.written.length, 1)
  back.off()
  await microtasks()
  assert.equal(channelsFor('A', memDb, notStoragePosts) + channelsFor('A', skillsDb), 0)
  agent.destroy()
})

test('store: a leave and a return in the same tick ({#key}, get() while unmounted elsewhere) keep the controller', async () => {
  const agent = createAgent(base(plain('kept').model))
  const view = mount(agent)
  await until(() => view.last().isReady, 'the agent')
  await agent.run('remember me')
  const built = agent.agent
  view.off()
  const back = mount(agent)
  await microtasks()
  assert.equal(agent.agent, built, 'the same agent')
  assert.equal(back.last().messages.length, 2, 'the same transcript')
  back.off()
  agent.destroy()
})

test('store: guard - destroy ends it at once: the controller disposed, subscribers let go, every method a no-op', async () => {
  const memDb = unique('memory')
  const agent = inTab('C', () =>
    createAgent(base(plain('ok').model, { memory: new IndexedDBStore({ dbName: memDb }) })),
  )
  const view = inTab('C', () => mount(agent))
  await until(() => view.last().isReady, 'the agent')
  assert.ok(channelsFor('C', memDb, notStoragePosts) > 0)
  const atDestroy = view.last()
  agent.destroy()
  assert.equal(agent.destroyed, true)
  assert.equal(agent.agent, undefined)
  assert.equal(channelsFor('C', memDb, notStoragePosts), 0, 'no channel, without waiting')
  const heard = view.values.length
  assert.equal(await agent.run('again'), undefined)
  agent.reset()
  agent.reload()
  agent.loadChat({ sessionId: 'x' })
  agent.update(base(plain('new').model))
  await sleep(30)
  assert.equal(view.values.length, heard, 'no call after destroy')
  // A late subscriber gets the last value once, and nothing is made.
  let late = 0
  agent.subscribe(() => (late += 1))()
  assert.equal(late, 1)
  assert.equal(get(agent), atDestroy)
  await microtasks()
  assert.equal(agent.agent, undefined)
  view.off()
  agent.destroy()
})

test('store: guard - destroy lets go of its subscribers (nothing of a view is kept alive)', async () => {
  setFlagsFromString('--expose-gc')
  const gc = runInNewContext('gc') as () => void
  const agent = createAgent(base(plain('ok').model), { autoStart: false })
  let ref: WeakRef<object> | undefined
  ;(() => {
    const view = { nodes: new Array(10_000).fill('node') }
    const run = Object.assign(() => void view, { view })
    ref = new WeakRef(run)
    agent.subscribe(run)
  })()
  await microtasks()
  agent.destroy()
  for (let i = 0; i < 10 && ref?.deref(); i += 1) {
    await sleep(10)
    gc()
  }
  assert.equal(ref?.deref(), undefined, 'the subscriber was released')
  assert.equal(agent.destroyed, true)
})

test('store: two stores are independent - state, runs, approvals, teardown', async () => {
  const note = noteTool()
  const a = createAgent(
    base(noting('A done').model, {
      tools: { save_note: note.tool },
      toolApproval: { mode: 'ask-writes' },
    }),
  )
  const b = createAgent(base(plain('B says hi').model))
  const va = mount(a)
  const vb = mount(b)
  await until(() => va.last().isReady && vb.last().isReady, 'both agents')
  const heardB = vb.values.length
  const runA = a.run('Note')
  await until(() => get(a.pendingApprovals).length > 0, 'a’s request')
  assert.equal(vb.values.length, heardB, 'a’s run is not b’s news')
  b.deny(get(a.pendingApprovals)[0].id)
  await turn()
  assert.equal(get(a.pendingApprovals).length, 1, 'b cannot answer a’s request')
  await b.run('hi')
  assert.equal(lastAnswer(vb.last()), 'B says hi')
  vb.off()
  await microtasks()
  assert.equal(b.agent, undefined, 'b torn down')
  assert.ok(a.agent, 'a is not')
  a.approve(get(a.pendingApprovals)[0].id)
  await runA
  assert.equal(note.written.length, 1)
  assert.equal(lastAnswer(va.last()), 'A done')
  va.off()
  a.destroy()
  b.destroy()
})

test('store: the methods are plain functions (destructured, passed as handlers)', async () => {
  const agent = createAgent(base(plain('ok').model))
  const { run, subscribe } = agent
  const off = subscribe(() => {})
  await until(() => get(agent).isReady, 'the agent')
  assert.equal((await run('go'))?.final, 'ok')
  off()
  agent.destroy()
})

test('store: thinking - a derived store, setThinking before and after the controller, the NEXT run carries it, a new controller keeps it', async () => {
  const p = plain('ok')
  const agent = createAgent(base(p.model), { thinkingLevels: ['auto', 'off', 'high'] })
  assert.equal(get(agent.thinking), 'auto', 'nothing asked by default')
  // No subscriber yet: taken when offered, refused when not.
  assert.equal(agent.setThinking('low'), false)
  assert.equal(agent.setThinking('high'), true)
  assert.equal(get(agent.thinking), 'high')
  const view = mount(agent)
  await until(() => view.last().isReady, 'the agent')
  assert.equal(view.last().thinking, 'high')
  await agent.run('one')
  assert.ok(p.calls.length > 0 && p.calls.every((c) => c.reasoning === 'high'))
  const before = p.calls.length
  assert.equal(agent.setThinking('off'), true)
  assert.equal(get(agent.thinking), 'off')
  await agent.run('two')
  assert.ok(
    p.calls.slice(before).every((c) => c.reasoning === 'none'),
    "off is the core's none",
  )
  // The last subscriber leaves and a new one comes: the new controller starts with the pick.
  view.off()
  await microtasks()
  const back = mount(agent)
  assert.equal(back.last().thinking, 'off')
  await until(() => back.last().isReady, 'the agent again')
  assert.equal(back.last().thinking, 'off')
  // Other levels on the live chat: the same agent; 'off' is gone, so 'auto'.
  const built = agent.agent
  agent.setThinkingLevels(['auto', 'high'])
  assert.deepEqual(get(agent.thinkingLevels), ['auto', 'high'])
  assert.equal(get(agent.thinking), 'auto')
  assert.equal(agent.agent, built, 'nothing rebuilt')
  // The next controller starts with them.
  back.off()
  await microtasks()
  const third = mount(agent)
  assert.deepEqual(third.last().thinkingLevels, ['auto', 'high'])
  assert.equal(third.last().thinking, 'auto')
  third.off()
  agent.destroy()
  assert.equal(agent.setThinking('high'), false, 'destroyed')
})

// ── chats answered at once ───────────────────────────────────────────────

test('store: backgroundRuns - a chat goes on, is marked and followed, through a controller made again', async () => {
  const note = noteTool()
  const config = base(noting().model, {
    tools: { save_note: note.tool },
    toolApproval: { mode: 'ask-writes' },
  })
  const agent = createAgent(config, { backgroundRuns: { maxRuns: 1 } })
  const followed: string[] = []
  const left: string[] = []
  // Before there is a controller: followed once one is made.
  agent.followHiddenChats({ update: (view) => followed.push(view.sessionId), release: () => {} })
  agent.followHiddenChats({ update: (view) => left.push(view.sessionId), release: () => {} })()
  assert.equal(agent.runRefusal(), undefined)

  // Each round has a controller of its own: the one before is gone with its last subscriber.
  for (const [asked, other] of [
    ['a', 'b'],
    ['c', 'd'],
  ]) {
    const chat = mount(agent)
    await until(() => chat.last().isReady, 'the agent')
    agent.loadChat({ sessionId: asked, messages: [] })
    const run = agent.run('go')
    await until(() => chat.last().pendingApprovals.length === 1, 'the consent')
    agent.loadChat({ sessionId: other, messages: [] })
    assert.deepEqual(chat.last().chats, { [asked]: 'waiting' })
    assert.equal(chat.last().backgroundRuns, true)
    assert.deepEqual(agent.runRefusal(), { reason: 'too-many-chats', limit: 1 })
    assert.ok(followed.includes(asked), `${asked} is followed`)
    if (asked === 'a') agent.stopChat(asked)
    else agent.stopAll()
    assert.equal((await run)?.stopped, true)
    assert.equal(agent.runRefusal(), undefined)
    chat.off()
    await microtasks()
  }
  assert.deepEqual(left, [])
  assert.equal(note.written.length, 0)
  agent.destroy()
  assert.doesNotThrow(() => agent.followHiddenChats({ update: () => {}, release: () => {} })())
})

// ── the controller ───────────────────────────────────────────────────────

test('store: the live controller is exposed - a voice conversation drives it: record, showSpoken, markHeard, askAboutWrites, decide', async () => {
  // The model's every answer outside the stages is one word: `decide`'s.
  const agent = createAgent(base(plain('yes').model))
  assert.equal(agent.controller, undefined, 'nothing is made for a store nobody reads')
  const view = mount(agent)
  await until(() => view.last().isReady, 'the agent')
  const controller = agent.controller!
  assert.equal(controller.agent, agent.agent)
  // Every other method of the controller is forwarded as it is.
  assert.deepEqual(
    Object.entries(controller)
      .filter(([name, value]) => typeof value === 'function' && !(name in agent))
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
    ],
  )

  assert.equal(controller.record({ user: 'what is said', assistant: 'what is answered' }), true)
  await until(() => view.last().messages.length === 2, 'the exchange in the store')
  controller.showSpoken(view.last().messages[1].id, 'what is')
  assert.equal(view.last().messages[1].content, 'what is')
  controller.markHeard(view.last().messages[1].id, 4)
  assert.equal(view.last().messages[1].heardUpTo, 4)
  assert.equal(view.last().messages[1].content, 'what is')
  const release = controller.askAboutWrites()
  assert.equal(typeof release, 'function')
  release!()
  const chosen = await controller.decide({
    question: 'Is it said?',
    options: [{ id: 'yes' }, { id: 'no' }],
    context: 'what is said',
  })
  assert.equal(chosen, 'yes')

  view.off()
  await microtasks()
  assert.equal(agent.controller, undefined, 'gone with the last subscriber')
  assert.equal(controller.disposed, true)
  agent.destroy()
})
