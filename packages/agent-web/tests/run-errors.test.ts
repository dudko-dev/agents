import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ContextWindowExceededError,
  contextOverflowOf,
  createAgent,
  runErrorOf,
  type AgentEvent,
} from '../dist/index.js'
import { scriptedModel, stageOf, type Reply } from './helpers/scripted-model.ts'

// `runErrorOf` reads the core's OWN run errors back - from the error, or from the text a chat
// keeps. Every case is produced by the code that says it, so a reworded sentence fails here.

/** The error a run ended with, as its `error` event carried it. */
const runError = async (
  route: (stage: string) => Reply,
  config: Record<string, unknown> = {},
): Promise<string | undefined> => {
  const { model } = scriptedModel((info) => route(stageOf(info)))
  const agent = await createAgent({ model, toolMode: 'prompted', ...config } as never)
  let error: string | undefined
  await agent.run('Ping', {
    onEvent: (e: AgentEvent) => {
      if (e.type === 'error' && e.phase === 'run') error = e.error
    },
  } as never)
  return error
}

test('runErrorOf: a context window exceeded - the class, its message, and the chat text', () => {
  const err = new ContextWindowExceededError('gemma-3-1b-it', 40_000, 32_768)
  const info = {
    kind: 'context-window',
    model: 'gemma-3-1b-it',
    promptTokens: 40_000,
    windowTokens: 32_768,
  }
  assert.deepEqual(runErrorOf(err), info)
  assert.deepEqual(runErrorOf(err.message), info)
  assert.deepEqual(runErrorOf(`Error: ${err.message}`), info)
  // Without the sizes (a provider that did not say them).
  assert.deepEqual(runErrorOf(new ContextWindowExceededError('m').message), {
    kind: 'context-window',
    model: 'm',
  })
  // What the core makes of a provider's refusal for length.
  const overflow = contextOverflowOf(new Error('400 context_length_exceeded'), undefined)
  assert.equal(runErrorOf(overflow)?.kind, 'context-window')
  assert.equal(runErrorOf(overflow!.message)?.kind, 'context-window')
})

test('runErrorOf: a planner that returned no text is no-plan, not cut', async () => {
  const error = await runError(() => ({ text: '' }))
  assert.ok(error, 'the run failed')
  assert.deepEqual(runErrorOf(error), { kind: 'no-plan', cut: false })
  assert.deepEqual(runErrorOf(`Error: ${error}`), { kind: 'no-plan', cut: false })
})

test('runErrorOf: a plan cut off by the default cap names the cap and the window', async () => {
  const error = await runError(
    (stage) => (stage === 'planner' ? { text: '{"reply": "Pon', cutOff: true } : { text: 'x' }),
    { compaction: { contextWindowTokens: 4096 } },
  )
  const info = runErrorOf(error)
  assert.equal(info?.kind, 'no-plan')
  assert.equal(info && 'cut' in info && info.cut, true)
  assert.ok(info && 'capTokens' in info && info.capTokens! > 0, JSON.stringify(info))
  assert.equal(info && 'windowTokens' in info && info.windowTokens, 4096)
})

test('runErrorOf: a plan cut off by the host cap names the cap', async () => {
  const error = await runError(
    (stage) => (stage === 'planner' ? { text: '{"reply": "Pon', cutOff: true } : { text: 'x' }),
    { limits: { perCall: { planner: 300 } } },
  )
  assert.deepEqual(runErrorOf(error), { kind: 'no-plan', cut: true, capTokens: 300 })
})

test('runErrorOf: an empty answer is no-answer', async () => {
  const error = await runError((stage) =>
    stage === 'planner' ? { text: JSON.stringify({ reply: 'hi', plan: [] }) } : { text: '' },
  )
  assert.ok(error, 'the run failed')
  assert.deepEqual(runErrorOf(error), { kind: 'no-answer', cut: false })
})

test('runErrorOf: anything else is not the core own failure', () => {
  for (const text of [
    '',
    'Error: [provider google 400 INVALID_ARGUMENT]',
    'The model "m" can\'t take images.',
    'planner returned no text',
    'the model returned no text',
  ])
    assert.equal(runErrorOf(text), undefined, text)
  assert.equal(runErrorOf(new Error('boom')), undefined)
  assert.equal(runErrorOf(undefined), undefined)
})
