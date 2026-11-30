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
