// useAgent's own lifecycle, over a real core run with a scripted model: what a host's development
// build does to it (StrictMode mounts, unmounts and mounts it again) must not change what it does.
import { renderHook } from './helpers/render-hook.ts'
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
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
