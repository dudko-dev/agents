import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createAnthropic } from '@ai-sdk/anthropic'
import { tool } from 'ai'
import { z } from 'zod'
import { createAgent, createSignedThinkingGuard, isSignedReasoningPart } from '../src/index.ts'
import { scriptedAnthropic } from './helpers/anthropic-thinking.ts'
import { planJson } from './helpers/loop.ts'

// Anthropic's preserved thinking inside one step's tool loop (src/preserved-thinking.ts, a COPY of
// the browser sibling's src/llm/preserved-thinking.ts). The executor clears stale tool results
// (context editing) between rounds; a thinking block sent back after such an edit is refused by the
// API ("Invalid `signature` in `thinking` block ... bound to a different conversation"), and every
// round after it failed - with every tool call the model meant to make there.

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url))

test('preserved-thinking.ts is the same file in both cores, and so is the test endpoint', () => {
  assert.equal(
    readFileSync(here('../src/preserved-thinking.ts'), 'utf8'),
    readFileSync(here('../../agent-web/src/llm/preserved-thinking.ts'), 'utf8'),
  )
  assert.equal(
    readFileSync(here('./helpers/anthropic-thinking.ts'), 'utf8'),
    readFileSync(here('../../agent-web/tests/helpers/anthropic-thinking.ts'), 'utf8'),
  )
})

type Msg = Record<string, unknown> & { role: string; content: unknown }
const signed = (text: string) => ({
  type: 'reasoning' as const,
  text,
  providerOptions: { anthropic: { signature: `sig-${text}` } },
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

test('guard: the signed thinking after an edit is dropped and stays dropped; before it, kept', () => {
  const guard = createSignedThinkingGuard<Msg>()
  const two: Msg[] = [
    { role: 'user', content: 'go' },
    { role: 'assistant', content: [signed('a'), call('a')] },
    result('a'),
    { role: 'assistant', content: [signed('b'), call('b')] },
    result('b'),
  ]
  assert.equal(guard(two, ['read']), two)
  const edited = [...two]
  edited[2] = result('a', '[cleared]')
  const out = guard(edited, ['read'])
  assert.deepEqual(out[1], two[1])
  assert.deepEqual(out[3], { role: 'assistant', content: [call('b')] })
  const later = [...edited, { role: 'assistant', content: [signed('c'), call('c')] }, result('c')]
  const out2 = guard(later, ['read'])
  assert.deepEqual(out2[3], { role: 'assistant', content: [call('b')] })
  assert.deepEqual(out2[5], later[5])
  assert.equal(isSignedReasoningPart(signed('x')), true)
  assert.equal(
    isSignedReasoningPart({
      type: 'reasoning',
      text: 'a',
      providerOptions: { google: { thoughtSignature: 's' } },
    }),
    false,
  )
})

for (const [mode, thinking] of [
  ['adaptive (no budget)', undefined],
  ['manual (a thinking budget)', { budgetTokens: 2048 }],
] as const) {
  test(`the agent, ${mode}: a step whose history would be edited finishes on Anthropic - no request refused`, async () => {
    const api = scriptedAnthropic((_round, body) => {
      const system = JSON.stringify(body.system ?? '')
      if (system.includes('You are the Planner'))
        return { text: planJson([{ id: 's1', suggestedTools: ['read'] }]) }
      if (system.includes('You are the Replanner'))
        return { text: JSON.stringify({ mode: 'finish', reason: 'done' }) }
      if (system.includes('You are the Synthesizer')) return { text: 'All three read.' }
      // The executor: one read per round, three rounds, then its answer.
      const reads = body.messages.filter((m) => m.role === 'assistant').length
      return reads < 3
        ? { tool: { name: 'read', input: { path: `/f${reads + 1}.md` } } }
        : { text: 'Read them.' }
    })
    const reads: string[] = []
    const agent = await createAgent({
      clientName: 'preserved-thinking-test',
      // Manual thinking needs a model that has it: newer ones are adaptive only (the SDK says so).
      model: createAnthropic({ apiKey: 'not-a-real-key', fetch: api.fetch })(
        thinking ? 'claude-sonnet-4-5' : 'claude-sonnet-5-5',
      ),
      mcpServers: {},
      tools: {
        read: tool({
          description: 'Read a file',
          inputSchema: z.object({ path: z.string() }),
          execute: async ({ path }) => {
            reads.push(path)
            return `${path}: ${'lorem ipsum '.repeat(200)}`
          },
        }),
      },
      // Clear stale results early: the history is edited from the third round on.
      compaction: { clearToolResultsAfterTokens: 600, keepToolResults: 1 },
      maxIterations: 3,
      maxStepsPerTask: 6,
      llmMaxRetries: 0,
      logLevel: 'none',
      ...(thinking ? { thinking } : {}),
    })
    try {
      const events: { type: string; scope?: string }[] = []
      const run = await agent.run({ input: 'Read three files.', onEvent: (e) => events.push(e) })
      // Adaptive: the history was edited (and the guard kept the request valid). Manual: the turn
      // being continued must start with its thinking, so the step's history stays append-only.
      assert.equal(
        events.some((e) => e.type === 'context.compacted' && e.scope === 'tool-results'),
        !thinking,
      )
      assert.deepEqual(api.refused, [], 'no request was refused')
      assert.deepEqual(reads, ['/f1.md', '/f2.md', '/f3.md'], 'every tool call ran')
      assert.equal(run.text, 'All three read.')
      if (thinking) {
        assert.equal(api.requests.at(-2)?.thinking?.type, 'enabled', 'manual mode was on the wire')
      }
    } finally {
      await agent.close()
    }
  })
}
