// useAgent's own lifecycle, over a real core run with a scripted model: what a host's development
// build does to it (StrictMode mounts, unmounts and mounts it again) must not change what it does.
import { renderHook } from './helpers/render-hook.ts'
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAgentController, type ChatView } from '@dudko.dev/agent-web-ui/controller'
import { useAgent } from '../dist/index.js'
import { scriptedModel, stageOf, type Reply } from './helpers/scripted-model.ts'

const ASK = {
  question: 'How should I make the picture?',
  options: [{ label: 'Generate an image' }, { label: 'Draw it (SVG)' }],
}

/** A model whose executor asks the person once, then finishes. */
const asking = () =>
  scriptedModel((info): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return {
          text: JSON.stringify({ thought: 'Ask first.', steps: [{ description: 'Ask how' }] }),
        }
      case 'executor':
        return info.results.length === 0
          ? { toolCalls: [{ name: 'ask_user', args: ASK }] }
          : { text: 'Asked.' }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      default:
        return { text: 'All done.' }
    }
  })

for (const strict of [false, true]) {
  test(`questions reach the hook${strict ? ' under StrictMode' : ''}: the model's question waits for the person and the answer reaches the model`, async () => {
    const { model, calls } = asking()
    const config = { model, toolMode: 'native' as const, askUser: true }
    const hook = renderHook(() => useAgent(config), undefined, { strict })
    await hook.settle(() => hook.result.current.status === 'ready', 'the agent')
    const done = hook.result.current.run('Make a picture')
    await hook.settle(
      () => hook.result.current.pendingQuestions.length > 0 || !hook.result.current.isRunning,
      'the question',
    )
    const q = hook.result.current.pendingQuestions[0]
    assert.ok(q, 'the question waits for the person')
    assert.equal(hook.result.current.answerQuestion(q.id, { choice: ['Draw it (SVG)'] }), true)
    await done
    const executor = calls.filter((c) => stageOf(c) === 'executor')
    assert.deepEqual(executor[executor.length - 1].results, [
      'The user chose: "Draw it (SVG)". Go on with that.',
    ])
    await hook.unmount()
  })
}

const answering = (text: string) =>
  scriptedModel((info): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: JSON.stringify({ thought: 'Say.', steps: [{ description: 'Say' }] }) }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      default:
        return { text }
    }
  })

test('useAgent: the methods keep their identity across renders and a rebuild; deps rebuild the agent and keep the transcript', async () => {
  const first = answering('first').model
  const second = answering('second').model
  const hook = renderHook(
    (p: { model: unknown; deps: unknown[] }) =>
      useAgent({ model: p.model as never, toolMode: 'native' }, { deps: p.deps }),
    { model: first, deps: [1] },
  )
  await hook.settle(() => hook.result.current.status === 'ready', 'the agent')
  const { run, approve, loadChat } = hook.result.current
  const agentBefore = hook.result.current.agent
  await run('one')
  await hook.settle()
  // A new config without a deps change: no rebuild.
  await hook.commit({ model: second, deps: [1] })
  await hook.settle()
  assert.equal(hook.result.current.agent, agentBefore, 'no rebuild without a deps change')
  // deps changed: a new agent from the latest config, the transcript kept.
  await hook.commit({ model: second, deps: [2] })
  await hook.settle(
    () => hook.result.current.status === 'ready' && hook.result.current.agent !== agentBefore,
    'the new agent',
  )
  await hook.result.current.run('two')
  await hook.settle()
  const answers = hook.result.current.messages.filter((m) => m.role === 'assistant')
  assert.deepEqual(
    answers.map((m) => m.content),
    ['first', 'second'],
  )
  assert.equal(hook.result.current.run, run)
  assert.equal(hook.result.current.approve, approve)
  assert.equal(hook.result.current.loadChat, loadChat)
  await hook.unmount()
})

test('useAgent: a call made before the hook’s effects ran (a child’s mount effect) still reaches it', async () => {
  const { model } = answering('ok')
  const hook = renderHook(() => useAgent({ model, toolMode: 'native' }), undefined)
  // Rendered and committed, the effects not run yet: what a child's mount effect would see.
  await hook.commit()
  assert.equal(hook.result.current.sessionId, 'default')
  hook.result.current.loadChat({
    sessionId: 'saved',
    messages: [{ id: 'm1', role: 'user', content: 'from before' }],
  })
  hook.result.current.setApprovalMode('read-only')
  await hook.settle(() => hook.result.current.status === 'ready', 'the agent')
  assert.equal(hook.result.current.sessionId, 'saved')
  assert.equal(hook.result.current.messages[0]?.content, 'from before')
  assert.equal(hook.result.current.approvalMode, 'read-only')
  await hook.unmount()
})

test('useAgent: a new thinkingLevels option is offered on the live controller (no rebuild); setThinkingLevels does the same and stays until the option changes', async () => {
  const { model } = answering('ok')
  const config = { model, toolMode: 'native' as const }
  const hook = renderHook(
    (props: { levels: ('auto' | 'off' | 'low' | 'high')[] }) =>
      useAgent(config, { thinking: 'high', thinkingLevels: props.levels }),
    { levels: ['auto', 'low', 'high'] },
  )
  await hook.settle(() => hook.result.current.status === 'ready', 'the agent')
  const agent = hook.result.current.agent
  assert.ok(agent)
  assert.equal(hook.result.current.thinking, 'high')
  await hook.commit({ levels: ['auto', 'off'] })
  await hook.settle(() => hook.result.current.thinkingLevels.length === 2, 'the new levels')
  assert.deepEqual(hook.result.current.thinkingLevels, ['auto', 'off'])
  assert.equal(hook.result.current.thinking, 'auto', "'high' is no longer offered")
  assert.equal(hook.result.current.agent, agent, 'the same agent')
  hook.result.current.setThinkingLevels(['low', 'high'])
  await hook.settle(() => hook.result.current.thinking === 'low', 'the first level offered')
  assert.deepEqual(hook.result.current.thinkingLevels, ['low', 'high'])
  // A render with the same option keeps it.
  await hook.commit({ levels: ['auto', 'off'] })
  await hook.settle()
  assert.deepEqual(hook.result.current.thinkingLevels, ['low', 'high'])
  assert.equal(hook.result.current.agent, agent, 'the same agent')
  await hook.unmount()
})

test('useAgent: thinking - the hook carries the level, setThinking applies it to the NEXT run, a level not offered is refused, a call before the effects reaches it', async () => {
  const { model, calls } = answering('ok')
  const hook = renderHook(
    () =>
      useAgent(
        { model, toolMode: 'native' },
        { thinking: 'low', thinkingLevels: ['auto', 'off', 'low', 'high'] },
      ),
    undefined,
  )
  // Before the effects: the initial snapshot already has the host's level, and a pick waits.
  await hook.commit()
  assert.equal(hook.result.current.thinking, 'low')
  assert.deepEqual(hook.result.current.thinkingLevels, ['auto', 'off', 'low', 'high'])
  assert.equal(hook.result.current.setThinking('medium'), false, 'not offered')
  assert.equal(hook.result.current.setThinking('high'), true)
  await hook.settle(() => hook.result.current.status === 'ready', 'the agent')
  assert.equal(hook.result.current.thinking, 'high')
  await hook.result.current.run('one')
  await hook.settle()
  assert.ok(calls.length > 0 && calls.every((c) => c.reasoning === 'high'), 'the run thought hard')
  const before = calls.length
  assert.equal(hook.result.current.setThinking('off'), true)
  await hook.settle(() => hook.result.current.thinking === 'off', 'the new level')
  await hook.result.current.run('two')
  await hook.settle()
  assert.ok(
    calls.slice(before).every((c) => c.reasoning === 'none'),
    "off is the core's none",
  )
  const third = calls.length
  hook.result.current.setThinking('auto')
  await hook.settle(() => hook.result.current.thinking === 'auto', 'auto')
  await hook.result.current.run('three')
  await hook.settle()
  assert.ok(
    calls.slice(third).every((c) => c.reasoning === undefined),
    'auto sends nothing',
  )
  await hook.unmount()
})

// ── runs of several chats (`backgroundRuns`) ─────────────────────────────

test('useAgent: every method of the controller is handed out', async () => {
  const config = { model: answering('x').model, toolMode: 'native' as const }
  const controller = createAgentController(config)
  const methods = Object.entries(Object.getOwnPropertyDescriptors(controller))
    .filter(([, property]) => typeof property.value === 'function')
    .map(([name]) => name)
    // The hook's own to do: it renders what changes, takes new props and ends with the component.
    .filter((name) => !['subscribe', 'update', 'dispose'].includes(name))
    // A voice conversation drives the controller itself; a message box of your own follows the
    // refusals through `agentController`.
    .filter(
      (name) =>
        ![
          'askAboutWrites',
          'record',
          'showSpoken',
          'markHeard',
          'decide',
          'followRefusals',
        ].includes(name),
    )
  controller.dispose()
  assert.ok(methods.includes('stopAll') && methods.includes('followHiddenChats'), `${methods}`)
  const hook = renderHook(() => useAgent(config), undefined)
  await hook.settle(() => hook.result.current.status === 'ready', 'the agent')
  const handed = hook.result.current as unknown as Record<string, unknown>
  assert.deepEqual(
    methods.filter((name) => typeof handed[name] !== 'function'),
    [],
  )
  await hook.unmount()
})

/** A follower that writes down what it is told. */
const listener = () => {
  const told: string[] = []
  return {
    told,
    follower: {
      update: (view: ChatView) => {
        const answer = view.messages.filter((m) => m.role === 'assistant').at(-1)?.content
        told.push(`${view.sessionId}: ${view.isRunning ? 'running' : answer}`)
      },
      release: (sessionId: string) => told.push(`${sessionId}: released`),
    },
  }
}

for (const strict of [false, true]) {
  test(`useAgent: a chat answered while another is shown reaches a follower that comes later${strict ? ' under StrictMode' : ''}`, async () => {
    const { model } = asking()
    const config = { model, toolMode: 'native' as const, askUser: true }
    const hook = renderHook(() => useAgent(config, { backgroundRuns: true }), undefined, { strict })
    assert.equal(hook.result.current?.runRefusal(), undefined)
    await hook.settle(() => hook.result.current.status === 'ready', 'the agent')
    assert.equal(hook.result.current.backgroundRuns, true)

    /** Ask chat `id` and leave it while it waits for the person. */
    const leftAsking = async (id: string) => {
      hook.result.current.loadChat({ sessionId: id, messages: [] })
      // Read ahead of the render.
      assert.equal(hook.result.current.getSnapshot().sessionId, id)
      await hook.settle(() => hook.result.current.sessionId === id, `chat ${id}`)
      const done = hook.result.current.run('Make a picture')
      await hook.settle(() => hook.result.current.pendingQuestions.length > 0, 'the question')
      const question = hook.result.current.pendingQuestions[0]!.id
      hook.result.current.loadChat({ sessionId: `not-${id}`, messages: [] })
      await hook.settle(() => hook.result.current.chats[id] === 'waiting', `${id} waits unseen`)
      return {
        answer: () => hook.result.current.answerQuestion(question, { choice: ['Draw it (SVG)'] }),
        done,
      }
    }

    // It ends with nobody following: the next one to follow is told, once.
    const a = await leftAsking('a')
    assert.equal(a.answer(), true)
    await a.done
    await hook.settle(() => hook.result.current.chats.a === 'unseen', 'a ended')
    const first = listener()
    const unfollow = hook.result.current.followHiddenChats(first.follower)
    assert.deepEqual(first.told, ['a: All done.', 'a: released'])
    unfollow()
    const second = listener()
    hook.result.current.followHiddenChats(second.follower)
    assert.deepEqual(second.told, [], 'once')

    // One followed as it goes is told as it goes, and once.
    const b = await leftAsking('b')
    await hook.settle(() => second.told.includes('b: running'), 'b is told of')
    assert.equal(b.answer(), true)
    await b.done
    await hook.settle(() => second.told.includes('b: released'), 'b is over')
    assert.equal(second.told.filter((line) => line === 'b: All done.').length, 1)
    assert.equal(second.told.filter((line) => line === 'b: released').length, 1)

    // A follower that comes while one is answered is told at once. A deleted one is not told.
    const c = await leftAsking('c')
    const third = listener()
    hook.result.current.followHiddenChats(third.follower)
    assert.deepEqual(third.told, ['c: running'])
    assert.equal(hook.result.current.runRefusal(), undefined)
    await hook.result.current.forgetSession('c')
    await c.done
    const fourth = listener()
    hook.result.current.followHiddenChats(fourth.follower)
    assert.deepEqual(fourth.told, [])

    // Unmounted with a chat still answered: nothing is told from then on.
    await leftAsking('d')
    const { followHiddenChats, stopAll, stopChat } = hook.result.current
    await hook.unmount()
    const late = listener()
    followHiddenChats(late.follower)
    assert.deepEqual(late.told, [])
    stopAll()
    stopChat('d')
  })
}

test('useAgent: a chat deleted after it ended unseen is told to nobody', async () => {
  const hook = renderHook(
    () =>
      useAgent(
        { model: asking().model, toolMode: 'native', askUser: true },
        { backgroundRuns: true },
      ),
    undefined,
  )
  await hook.settle(() => hook.result.current.status === 'ready', 'the agent')
  hook.result.current.loadChat({ sessionId: 'a', messages: [] })
  await hook.settle()
  const done = hook.result.current.run('Make a picture')
  await hook.settle(() => hook.result.current.pendingQuestions.length > 0, 'the question')
  const question = hook.result.current.pendingQuestions[0]!.id
  hook.result.current.loadChat({ sessionId: 'b', messages: [] })
  hook.result.current.answerQuestion(question, { choice: ['Draw it (SVG)'] })
  await done
  await hook.settle(() => hook.result.current.chats.a === 'unseen', 'a ended')
  await hook.result.current.forgetSession('a')
  const late = listener()
  hook.result.current.followHiddenChats(late.follower)
  assert.deepEqual(late.told, [])
  await hook.unmount()
})

test('useAgent: after the chat is gone, what is asked is the chat as it was, not an empty one', async () => {
  const config = { model: asking().model, toolMode: 'native' as const, sessionId: 'kept' }
  const hook = renderHook(() => useAgent(config), undefined)
  await hook.settle(() => hook.result.current.status === 'ready', 'the agent')
  hook.result.current.loadChat({
    sessionId: 'kept',
    messages: [{ id: 'm', role: 'user', content: 'said', pending: false }],
  })
  await hook.settle(() => hook.result.current.messages.length === 1, 'the chat')
  const { getSnapshot } = hook.result.current
  await hook.unmount()
  // (A save still waiting its turn reads it: an empty chat of the same id would drop the write.)
  assert.equal(getSnapshot().sessionId, 'kept')
  assert.deepEqual(
    getSnapshot().messages.map((m) => m.content),
    ['said'],
  )
})
