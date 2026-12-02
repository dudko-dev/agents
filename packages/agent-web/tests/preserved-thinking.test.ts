import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAnthropic } from '@ai-sdk/anthropic'
import { tool } from 'ai'
import { z } from 'zod'
import {
  createSignedThinkingGuard,
  isManualThinking,
  isSignedReasoningPart,
  runToolLoop,
} from '../dist/index.js'
import { scriptedAnthropic } from './helpers/anthropic-thinking.ts'

// Anthropic's preserved thinking inside one tool loop: a thinking block is bound to the conversation
// before it, and the loop edits its own history (stale tool results become stubs, a picture leaves
// its tool result, the active tools change). The scripted endpoint refuses a block sent back after
// such an edit, as the real API does ("Invalid `signature` in `thinking` block"): before the guard,
// every round after the first clearing failed - and every tool call the model meant to make in it.

const signed = (text = 'hm', signature = 'sig') => ({
  type: 'reasoning' as const,
  text,
  providerOptions: { anthropic: { signature } },
})
const call = (id: string) => ({
  type: 'tool-call' as const,
  toolCallId: id,
  toolName: 'read',
  input: { path: id },
})
const result = (id: string, value = 'x'.repeat(400)) => ({
  role: 'tool' as const,
  content: [
    {
      type: 'tool-result' as const,
      toolCallId: id,
      toolName: 'read',
      output: { type: 'text' as const, value },
    },
  ],
})
type Msg = Record<string, unknown> & { role: string; content: unknown }

test('isSignedReasoningPart: Anthropic signed and redacted thinking only', () => {
  assert.equal(isSignedReasoningPart(signed()), true)
  assert.equal(
    isSignedReasoningPart({
      type: 'reasoning',
      text: '',
      providerOptions: { anthropic: { redactedData: 'xx' } },
    }),
    true,
  )
  assert.equal(
    isSignedReasoningPart({
      type: 'reasoning',
      text: 'a',
      providerOptions: { bedrock: { signature: 's' } },
    }),
    true,
  )
  // Gemini's thought signatures and OpenAI's reasoning items bind nothing to the prefix: kept.
  assert.equal(
    isSignedReasoningPart({
      type: 'reasoning',
      text: 'a',
      providerOptions: { google: { thoughtSignature: 's' } },
    }),
    false,
  )
  assert.equal(
    isSignedReasoningPart({
      type: 'reasoning',
      text: 'a',
      providerOptions: { openai: { itemId: 'rs_1', reasoningEncryptedContent: 'e' } },
    }),
    false,
  )
  assert.equal(isSignedReasoningPart({ type: 'reasoning', text: 'a' }), false)
  assert.equal(
    isSignedReasoningPart({
      type: 'text',
      text: 'a',
      providerOptions: { anthropic: { signature: 's' } },
    }),
    false,
  )
})

test('guard: an edit drops the signed thinking after it - a trailing run - and keeps it dropped', () => {
  const dropped: unknown[] = []
  const guard = createSignedThinkingGuard<Msg>((info) => dropped.push(info))
  const round1: Msg[] = [
    { role: 'user', content: 'go' },
    { role: 'assistant', content: [signed('a'), call('a')] },
    result('a'),
  ]
  assert.equal(guard(round1, ['read']), round1, 'nothing changed: the same array')
  const round2: Msg[] = [
    ...round1,
    { role: 'assistant', content: [signed('b'), call('b')] },
    result('b'),
  ]
  assert.deepEqual(guard(round2, ['read']), round2, 'an append is no edit')
  // Round 3: the first result is a stub now.
  const edited: Msg[] = [
    round2[0]!,
    round2[1]!,
    result('a', '[cleared]'),
    round2[3]!,
    round2[4]!,
    { role: 'assistant', content: [signed('c'), call('c')] },
    result('c'),
  ]
  const out = guard(edited, ['read'])
  // The block before the edit stays; every later one goes; text and calls stay.
  assert.deepEqual(out[1], round2[1])
  assert.deepEqual(out[3], { role: 'assistant', content: [call('b')] })
  assert.deepEqual(out[5], { role: 'assistant', content: [call('c')] })
  assert.deepEqual(dropped, [{ messages: 2, at: 2 }])
  // Round 4: nothing new changed. The dropped stay dropped; the newest block is kept.
  const next: Msg[] = [
    ...edited,
    { role: 'assistant', content: [signed('d'), call('d')] },
    result('d'),
  ]
  const out4 = guard(next, ['read'])
  assert.deepEqual(out4[3], { role: 'assistant', content: [call('b')] })
  assert.deepEqual(out4[7], next[7])
  assert.equal(dropped.length, 1)
})

test('guard: a change of tools drops all the signed thinking there is; cache markers are no edit', () => {
  const guard = createSignedThinkingGuard<Msg>()
  const one: Msg[] = [
    { role: 'user', content: 'go' },
    { role: 'assistant', content: [signed('a'), call('a')] },
    result('a'),
  ]
  guard(one, ['read'])
  // A cache marker moved onto the user turn: providerOptions are not part of the comparison.
  const marked: Msg[] = [
    {
      role: 'user',
      content: 'go',
      providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } },
    },
    one[1]!,
    one[2]!,
  ]
  assert.deepEqual(guard(marked, ['read']), marked)
  const out = guard(marked, ['read', 'find_tools', 'write'])
  assert.deepEqual(out[1], { role: 'assistant', content: [call('a')] })
})

test('guard: other providers’ reasoning is never touched', () => {
  const guard = createSignedThinkingGuard<Msg>()
  const google = {
    type: 'reasoning',
    text: 't',
    providerOptions: { google: { thoughtSignature: 's' } },
  }
  const one: Msg[] = [
    { role: 'user', content: 'go' },
    { role: 'assistant', content: [google, call('a')] },
    result('a'),
    { role: 'assistant', content: [google, call('b')] },
    result('b'),
  ]
  guard(one, ['read'])
  const edited = [...one]
  edited[2] = result('a', '[cleared]')
  assert.deepEqual(guard(edited, ['read']), edited)
})

// The loop end to end against the endpoint that checks the bindings.
const readTool = tool({
  description: 'Read a file',
  inputSchema: z.object({ path: z.string() }),
  execute: async ({ path }) => `${path}: ${'lorem ipsum '.repeat(200)}`,
})

const runAgainst = async (thinking?: Record<string, unknown>) => {
  const api = scriptedAnthropic((round) =>
    round <= 3 ? { tool: { name: 'read', input: { path: `/f${round}.md` } } } : { text: 'Done.' },
  )
  // Manual thinking needs a model that has it: newer ones are adaptive only (the SDK says so).
  const model = createAnthropic({ apiKey: 'not-a-real-key', fetch: api.fetch })(
    thinking?.type === 'enabled' ? 'claude-sonnet-4-5' : 'claude-sonnet-5-5',
  )
  let clearings = 0
  const result = await runToolLoop(model, {
    mode: 'native',
    prompt: 'Read three files, then say done.',
    tools: { read: readTool },
    maxSteps: 6,
    clearToolResults: { triggerTokens: 600, keep: 1 },
    ...(thinking ? { providerOptions: { anthropic: { thinking } } } : {}),
    callbacks: { onToolResultsCleared: () => (clearings += 1) },
  }).catch((err: unknown) => ({ error: err }))
  return { api, result, clearings }
}

const thinkingBlocksOf = (body: { messages: { content: unknown }[] }) =>
  body.messages.flatMap((m) =>
    typeof m.content === 'string'
      ? []
      : (m.content as { type: string }[]).filter((b) => b.type === 'thinking'),
  )

for (const [mode, thinking] of [
  ['no thinking option', undefined],
  ['adaptive', { type: 'adaptive' }],
] as const) {
  test(`the tool loop (${mode}): a cleared tool result no longer makes Anthropic refuse the next round`, async () => {
    const { api, result, clearings } = await runAgainst(thinking)
    assert.ok(clearings >= 1, 'the clearer edited the history')
    assert.deepEqual(api.refused, [], 'no request was refused')
    assert.equal('error' in result, false)
    assert.equal((result as { text: string }).text, 'Done.')
    assert.equal((result as { toolCalls: unknown[] }).toolCalls.length, 3, 'every call ran')
    // The first round's thinking (before every edit) was sent back to the end.
    assert.ok(thinkingBlocksOf(api.requests.at(-1)!).length >= 1)
  })
}

test('the tool loop (manual thinking): the history stays append-only - the turn being continued keeps its thinking', async () => {
  const { api, result, clearings } = await runAgainst({ type: 'enabled', budgetTokens: 2048 })
  assert.equal(clearings, 0, 'nothing is cleared in manual mode')
  assert.deepEqual(api.refused, [], 'no request was refused')
  assert.equal((result as { text: string }).text, 'Done.')
  // Every block came back, each turn starting with its own; manual mode was on the wire.
  assert.equal(thinkingBlocksOf(api.requests.at(-1)!).length, 3)
  assert.equal(api.requests.at(-1)!.thinking?.type, 'enabled')
  assert.equal(
    isManualThinking({ anthropic: { thinking: { type: 'enabled', budgetTokens: 1 } } }),
    true,
  )
  assert.equal(isManualThinking({ bedrock: { reasoningConfig: { type: 'enabled' } } }), true)
  assert.equal(isManualThinking({ anthropic: { thinking: { type: 'adaptive' } } }), false)
  assert.equal(isManualThinking(undefined), false)
})

test('the scripted API keeps both of the real rules: manual mode wants the final turn to start with thinking, adaptive does not', async () => {
  const api = scriptedAnthropic(() => ({ text: 'ok' }))
  const ask = (thinking: Record<string, unknown>) =>
    api.fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      body: JSON.stringify({
        model: 'm',
        thinking,
        messages: [
          { role: 'user', content: 'go' },
          { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'read', input: {} }] },
          { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'x' }] },
        ],
      }),
    })
  const manual = await ask({ type: 'enabled', budget_tokens: 1024 })
  assert.equal(manual.status, 400)
  assert.match(api.refused[0] ?? '', /must start with a thinking block/)
  assert.equal((await ask({ type: 'adaptive' })).status, 200)
})
