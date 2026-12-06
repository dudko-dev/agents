import assert from 'node:assert/strict'
import test from 'node:test'
import { tool, type ModelMessage } from 'ai'
import { z } from 'zod'
import {
  createAgent,
  createToolResultClearer,
  withRollingBreakpoint,
  type AgentEvent,
  type IAgentConfig,
} from '../src/index.ts'
import {
  startLocalOpenAI,
  systemOf,
  toolNames,
  toolResults,
  type IChatRequest,
  type Script,
} from './helpers/openai-server.ts'

// The token-saving mechanics shared with the browser sibling: a rolling cache
// breakpoint in the tool loop, clearing stale tool results, a sorted tool list.

const BREAKPOINT = { anthropic: { cacheControl: { type: 'ephemeral' } } }

test('withRollingBreakpoint: only the newest message carries it; earlier ones lose theirs', () => {
  const msgs = [
    { role: 'user', content: 'a' },
    { role: 'assistant', content: 'b', providerOptions: { openai: { x: 1 } } },
  ]
  const out = withRollingBreakpoint(msgs, { enabled: true, ttl: '1h' })
  assert.equal(out[0].providerOptions, undefined)
  assert.deepEqual(out[1].providerOptions, {
    openai: { x: 1 },
    anthropic: { cacheControl: { type: 'ephemeral', ttl: '1h' } },
  })
  const next = withRollingBreakpoint([...out, { role: 'user', content: 'c' }], { enabled: true })
  assert.deepEqual(next[1].providerOptions, { openai: { x: 1 } })
  assert.deepEqual(next[2].providerOptions, BREAKPOINT)
  assert.equal(withRollingBreakpoint(msgs, { enabled: false }), msgs)
})

test('createToolResultClearer: oldest results past the trigger become stubs, sticky, newest kept', () => {
  const infos: unknown[] = []
  const clear = createToolResultClearer({ triggerTokens: 30, keep: 1 }, (i) => infos.push(i))
  const result = (id: string, value: string): ModelMessage => ({
    role: 'tool',
    content: [
      { type: 'tool-result', toolCallId: id, toolName: 'read', output: { type: 'text', value } },
    ],
  })
  const valueOf = (m: ModelMessage) =>
    (m.content as { output: { value: string } }[])[0].output.value
  const first: ModelMessage[] = [{ role: 'user', content: 'go' }, result('a', 'small')]
  assert.equal(clear(first), first)
  const big = 'x'.repeat(200)
  const edited = clear([...first, result('b', big), result('c', big)])
  assert.match(valueOf(edited[1]), /read result cleared/)
  assert.match(valueOf(edited[2]), /read result cleared/)
  assert.equal(valueOf(edited[3]), big)
  assert.equal(infos.length, 1)
  assert.match(valueOf(clear(first)[1]), /cleared/) // sticky
})

const isPlanner = (req: IChatRequest) => systemOf(req).includes('You are the Planner')
const isSynth = (req: IChatRequest) => systemOf(req).includes('You are the Synthesizer')

const config = (baseURL: string, extra: Partial<IAgentConfig>): IAgentConfig => ({
  clientName: 'token-test',
  providerType: 'openai-compatible',
  baseURL,
  apiKey: 'not-a-real-key',
  model: 'scripted',
  mcpServers: {},
  maxIterations: 3,
  maxStepsPerTask: 6,
  logLevel: 'none',
  ...extra,
})

// A real model read seven files in one round and was shown three of them and four stubs: it read
// the four again, round after round, and never wrote what it read them for. The round the model
// has not seen yet is never cleared.
test('createToolResultClearer: never clears the results of the round the model has not seen', () => {
  const clear = createToolResultClearer({ triggerTokens: 30, keep: 1 })
  const big = 'x'.repeat(200)
  const part = (id: string) => ({
    type: 'tool-result' as const,
    toolCallId: id,
    toolName: 'read',
    output: { type: 'text' as const, value: big },
  })
  const round = (...ids: string[]): ModelMessage => ({ role: 'tool', content: ids.map(part) })
  const call: ModelMessage = { role: 'assistant', content: 'reading' }
  const first: ModelMessage[] = [{ role: 'user', content: 'go' }, call, round('a', 'b', 'c', 'd')]
  const values = (msgs: ModelMessage[]) =>
    msgs
      .filter((m) => m.role === 'tool')
      .flatMap((m) =>
        (m.content as { output?: { value: unknown } }[]).map((p) => p.output?.value as string),
      )
  // All four results of the round just run stay, though only one is "kept".
  assert.deepEqual(values(clear(first)), [big, big, big, big])
  // The next round: the earlier ones (now read) are cleared, the new one stays.
  const after = values(clear([...first, call, round('e')]))
  assert.equal(after.filter((v) => /cleared/.test(v)).length, 4)
  assert.equal(after.at(-1), big)
})

// A reviewer reading a whole site needed more than the trigger left it: what was cleared it read
// again, and that was cleared in turn, round after round. A call made again for a cleared result
// raises the trigger (up to three times it): what is in view stays in view.
test('createToolResultClearer: a call made again for a cleared result backs the clearing off', () => {
  const clear = createToolResultClearer({ triggerTokens: 600, keep: 1 })
  const text = 'x'.repeat(600)
  const call = (id: string, path: string): ModelMessage => ({
    role: 'assistant',
    content: [{ type: 'tool-call', toolCallId: id, toolName: 'read', input: { path } }],
  })
  const result = (id: string): ModelMessage => ({
    role: 'tool',
    content: [
      {
        type: 'tool-result',
        toolCallId: id,
        toolName: 'read',
        output: { type: 'text', value: text },
      },
    ],
  })
  const values = (msgs: ModelMessage[]) =>
    msgs
      .filter((m) => m.role === 'tool')
      .map((m) => (m.content as { output: { value: string } }[])[0].output.value)
  const two: ModelMessage[] = [
    { role: 'user', content: 'go' },
    call('1', 'a'),
    result('1'),
    call('2', 'b'),
    result('2'),
  ]
  // Past the trigger: the older result (a) is cleared, the unread one (b) stays.
  assert.deepEqual(
    values(clear(two)).map((v) => v === text),
    [false, true],
  )
  // The model reads a again: the clearing backs off, and b - read, older - stays in view.
  const again = [...two, call('3', 'a'), result('3')]
  assert.deepEqual(
    values(clear(again)).map((v) => v === text),
    [false, true, true],
  )
  // A new file is not a re-read: a fresh clearer clears b in the same position.
  const fresh = createToolResultClearer({ triggerTokens: 600, keep: 1 })
  fresh(two)
  const other = [...two, call('3', 'c'), result('3')]
  assert.deepEqual(
    values(fresh(other)).map((v) => v === text),
    [false, false, true],
  )
})

test('tool loop: stale results are cleared on the wire, reported; tools keep declaration order', async () => {
  const big = 'y'.repeat(4000)
  const executorRequests: IChatRequest[] = []
  const script: Script = (req) => {
    if (isPlanner(req)) {
      return {
        text: JSON.stringify({
          thought: 'read',
          steps: [{ id: 's1', description: 'Read three pages', expectedOutcome: 'read' }],
        }),
      }
    }
    if (isSynth(req)) return { text: 'Read them all.' }
    executorRequests.push(req)
    const n = toolResults(req).length
    return n < 3 ? { toolCalls: [{ name: 'page', args: { n } }] } : { text: 'Read three pages.' }
  }
  const llm = await startLocalOpenAI(script)
  const events: AgentEvent[] = []
  const agent = await createAgent(
    config(llm.baseURL, {
      compaction: { clearToolResultsAfterTokens: 1200, keepToolResults: 1 },
      tools: {
        zeta: tool({ description: 'z', inputSchema: z.object({}), execute: async () => 'z' }),
        page: tool({
          description: 'Read a page',
          inputSchema: z.object({ n: z.number() }),
          execute: async () => big,
        }),
      },
    }),
  )
  try {
    await agent.run({ input: 'read', onEvent: (e: AgentEvent) => events.push(e) })
    const last = executorRequests.at(-1)!
    const results = toolResults(last)
    assert.equal(results.length, 3)
    assert.match(results[0], /page result cleared to save context/)
    assert.match(results[1], /page result cleared to save context/)

    assert.ok(results[2].includes(big))
    assert.ok(
      events.some((e) => e.type === 'context.compacted' && e.scope === 'tool-results'),
      'the clearing is reported',
    )
    // Declaration order, not sorted: servers mount in declaration order (so the
    // cached prefix is stable already), and a server's own order is what a
    // small model was measured against.
    assert.deepEqual(toolNames(executorRequests[0]), ['zeta', 'page'])
  } finally {
    await agent.close()
    await llm.close()
  }
})

test('createToolResultClearer: a picture counts as a picture, never its bytes as text', () => {
  const infos: { beforeTokens: number }[] = []
  // Far over a few thousand tokens as JSON text (a Uint8Array stringifies key by key) - and as base64.
  const bytes = new Uint8Array(400_000).fill(137)
  const base64 = 'iVBORw0KGgo'.repeat(40_000)
  const shot = (id: string, data: unknown) =>
    ({
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: id,
          toolName: 'page_screenshot',
          output: {
            type: 'content',
            value: [
              { type: 'text', text: '{"width":1568}' },
              { type: 'file', mediaType: 'image/png', data: { type: 'data', data } },
            ],
          },
        },
      ],
    }) as never
  const clear = createToolResultClearer({ triggerTokens: 5000, keep: 1 }, (i) => {
    infos.push(i as { beforeTokens: number })
  })
  const round = [{ role: 'user', content: 'look' } as never, shot('a', bytes), shot('b', base64)]
  // Two pictures, about 1 600 tokens each: under the trigger, nothing cleared.
  assert.equal(clear(round), round)
  assert.equal(infos.length, 0)
  // A third crosses it: the oldest are cleared, and the estimate says thousands, not millions.
  const more = [...round, shot('c', bytes), shot('d', bytes)]
  clear(more)
  assert.equal(infos.length, 1)
  assert.ok(
    infos[0].beforeTokens > 5000 && infos[0].beforeTokens < 10_000,
    String(infos[0].beforeTokens),
  )
})
