import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  FALLBACK_SUMMARY_NOTE,
  fallbackSummary,
  summaryText,
  takesNoThinking,
  thinkingTokens,
  thresholdWithReserve,
  reachableThreshold,
  writeSummary,
  type ISummaryAnswer,
  type ISummaryCall,
  type ISummaryPlan,
} from '../src/compaction-shared.ts'

const here = (path: string): URL => new URL(path, import.meta.url)

test('compaction-shared.ts is the same file in both packages', () => {
  assert.equal(
    readFileSync(here('../src/compaction-shared.ts'), 'utf8'),
    readFileSync(here('../../agent-web/src/memory/compaction-shared.ts'), 'utf8'),
    'compaction-shared.ts and agent-web/src/memory/compaction-shared.ts must stay identical',
  )
})

test("takesNoThinking: the adapters that map 'none', never an OpenAI-compatible server", () => {
  for (const provider of [
    'anthropic.messages',
    'openai.responses',
    'openai.chat',
    'azure.responses',
    'google.generative-ai',
    'vertex.anthropic.messages',
    'amazon-bedrock',
    'xai.chat',
    'deepseek.chat',
    'gateway',
  ]) {
    assert.equal(takesNoThinking({ provider }), true, provider)
  }
  assert.equal(takesNoThinking('openai/gpt-5'), true, "a model named by id is the gateway's")
  for (const provider of ['my-server.chat', 'agent.chat', 'web-llm', 'openaiish.chat', '']) {
    assert.equal(takesNoThinking({ provider }), false, provider)
  }
  assert.equal(takesNoThinking(undefined), false)
})

test('summaryText: inline thoughts are not a summary, finished or cut off', () => {
  assert.equal(summaryText('  the facts  '), 'the facts')
  assert.equal(summaryText('<think>hm</think>the facts'), 'the facts')
  assert.equal(summaryText('<thinking>a\nb</thinking>\nthe facts'), 'the facts')
  assert.equal(summaryText('<think>Okay, let me'), '', 'cut off while it thought')
  assert.equal(summaryText('thoughts with no opener</think>the facts'), 'the facts')
  assert.equal(summaryText(undefined), '')
})

// A summariser that answers from a script, and what each call was asked.
const scripted = (
  answers: (Partial<ISummaryAnswer> | Error)[],
  plan: Partial<ISummaryPlan> = {},
) => {
  const calls: ISummaryCall[] = []
  let reasoned = 0
  const run = () =>
    writeSummary({
      model: { provider: 'google.generative-ai' },
      reasons: false,
      defaultMaxTokens: 600,
      call: async (c) => {
        calls.push(c)
        const a = answers[calls.length - 1] ?? {}
        if (a instanceof Error) throw a
        return { text: '', cut: false, reasoned: false, ...a }
      },
      stopped: () => false,
      onReasoned: () => (reasoned += 1),
      ...plan,
    })
  return { run, calls, reasoned: () => reasoned }
}

test('writeSummary: a model that does not reason gets the default cap and no option', async () => {
  const s = scripted([{ text: 'S' }])
  assert.deepEqual(await s.run(), { text: 'S' })
  assert.deepEqual(s.calls, [{ maxTokens: 600, noThinking: false }])
})

test('writeSummary: a model that reasons is asked not to, and gets no default cap', async () => {
  const s = scripted([{ text: 'S' }], { reasons: true })
  await s.run()
  assert.deepEqual(s.calls, [{ noThinking: true }])
  // A server that would refuse the word is not sent it; its thoughts have the room all the same.
  const local = scripted([{ text: 'S' }], { reasons: true, model: { provider: 'srv.chat' } })
  await local.run()
  assert.deepEqual(local.calls, [{ noThinking: false }])
  // limits.whenThinking: 'ceiling' names a cap for one that thinks.
  const ceiling = scripted([{ text: 'S' }], { reasons: true, thinkingMaxTokens: 4_096 })
  await ceiling.run()
  assert.deepEqual(ceiling.calls, [{ maxTokens: 4_096, noThinking: true }])
})

test('writeSummary: an empty answer is tried once more without the cap that cut it', async () => {
  const s = scripted([{ cut: true, reasoned: true }, { text: 'S' }])
  assert.deepEqual(await s.run(), { text: 'S' })
  assert.deepEqual(s.calls, [{ maxTokens: 600, noThinking: false }, { noThinking: true }])
  assert.equal(s.reasoned(), 1)
  // ...and never a third time. Cut off with nothing written counts as thought, counted or not.
  const empty = scripted([{ cut: true }, { cut: true }, { text: 'late' }])
  assert.deepEqual(await empty.run(), {})
  assert.deepEqual(empty.calls, [{ maxTokens: 600, noThinking: false }, { noThinking: true }])
  assert.equal(empty.reasoned(), 2)
})

test("writeSummary: the host's cap is never lifted", async () => {
  // Nothing a second call could do better: one call.
  const capped = scripted([{ text: '' }], { summaryMaxTokens: 300, defaultMaxTokens: 0 })
  assert.deepEqual(await capped.run(), {})
  assert.deepEqual(capped.calls, [{ maxTokens: 300, noThinking: false }])
  // Seen to reason on an adapter that takes 'none': one more, the same cap, asked not to think.
  const thinks = scripted([{ cut: true, reasoned: true }, { text: 'S' }], {
    summaryMaxTokens: 300,
    defaultMaxTokens: 0,
  })
  assert.deepEqual(await thinks.run(), { text: 'S' })
  assert.deepEqual(thinks.calls, [
    { maxTokens: 300, noThinking: false },
    { maxTokens: 300, noThinking: true },
  ])
  // A default under the host's cap is lifted up to it, no further.
  const both = scripted([{ cut: true }, { text: 'S' }], {
    model: { provider: 'srv.chat' },
    summaryMaxTokens: 4_000,
    defaultMaxTokens: 1_024,
  })
  await both.run()
  assert.deepEqual(
    both.calls.map((c) => c.maxTokens),
    [1_024, 4_000],
  )
})

test("writeSummary: after a failure the second call drops the default cap and 'none'", async () => {
  const s = scripted([new Error('400 unsupported reasoning'), { text: 'S' }], { reasons: true })
  assert.deepEqual(await s.run(), { text: 'S' })
  assert.deepEqual(s.calls, [{ noThinking: true }, { noThinking: false }])
  const plain = scripted([new Error('500'), new Error('500'), { text: 'late' }])
  assert.deepEqual(await plain.run(), {})
  assert.deepEqual(plain.calls, [{ maxTokens: 600, noThinking: false }, { noThinking: false }])
})

test('writeSummary: a refused call is not repeated, and a stop is not a failure', async () => {
  const refused = scripted([new Error('refused'), { text: 'S' }], { final: () => true })
  assert.deepEqual(await refused.run(), {})
  assert.equal(refused.calls.length, 1)
  const before = scripted([{ text: 'S' }], { stopped: () => true })
  assert.deepEqual(await before.run(), { stopped: true })
  assert.equal(before.calls.length, 0)
  let stop = false
  const during = scripted([], {
    stopped: () => stop,
    call: async () => {
      stop = true
      throw new Error('aborted')
    },
  })
  assert.deepEqual(await during.run(), { stopped: true })
})

test('fallbackSummary: says what it is; keeps the first request, names and the latest lines', () => {
  const lines = [
    'user: build the report from data/sales-2026.csv for bob@example.com',
    ...Array.from({ length: 40 }, (_, i) => `assistant: working on part ${i} ${'x'.repeat(200)}`),
    'assistant: wrote out/report.md (see https://example.com/r/1, ticket ABC-12)\n[done: fs_write ok]',
    'user: now shorten the summary',
  ]
  const out = fallbackSummary(lines, { first: lines[0].slice('user: '.length) })
  assert.ok(out.startsWith(`${FALLBACK_SUMMARY_NOTE}\n`))
  assert.match(out, /First request: build the report from data\/sales-2026\.csv/)
  for (const name of [
    'data/sales-2026.csv',
    'bob@example.com',
    'out/report.md',
    'https://example.com/r/1',
    'ABC-12',
  ]) {
    assert.ok(out.split('Names, paths and links: ')[1]?.includes(name), name)
  }
  assert.ok(out.endsWith('user: now shorten the summary'), 'the latest line, last')
  assert.ok(!out.includes('[done:'), 'the records are carried by the caller, whole')
  assert.ok(out.length <= 4_000, String(out.length))
})

test('fallbackSummary: the budget follows the room, between a floor and a ceiling', () => {
  const lines = Array.from({ length: 200 }, (_, i) => `assistant: line ${i} ${'y'.repeat(300)}`)
  const size = (roomTokens: number) => fallbackSummary(lines, { roomTokens }).length
  assert.ok(size(1) <= 800 && size(1) > 400, String(size(1)))
  assert.ok(size(2_000) <= 2_000 && size(2_000) > 1_500, String(size(2_000)))
  assert.ok(size(1_000_000) <= 4_000 && size(1_000_000) > 3_200, String(size(1_000_000)))
  // One huge line is cut, never dropped whole.
  assert.match(fallbackSummary([`user: ${'z'.repeat(50_000)}`]), /user: zzz.*…$/)
  // Never half of a surrogate pair.
  for (let pad = 0; pad < 4; pad += 1) {
    const out = fallbackSummary([`u: ${'a'.repeat(pad)}${'😀'.repeat(3_000)}`])
    assert.doesNotMatch(out, /[\ud800-\udbff](?![\udc00-\udfff])/, String(pad))
  }
})

test('fallbackSummary: the latest line is there however much stands above it', () => {
  const names = Array.from({ length: 80 }, (_, i) => `out/report-${i}.md`).join(' ')
  const out = fallbackSummary([names, `user: ${'z'.repeat(5_000)}`], {
    earlier: `kept ${'w'.repeat(5_000)}`,
    roomTokens: 1,
  })
  assert.match(out, /The latest of them:\nuser: zzz/)
})

test('fallbackSummary: an earlier summary is kept, and its note is not repeated', () => {
  const earlier = fallbackSummary(['user: find the invoice 42'], { first: 'find the invoice 42' })
  const out = fallbackSummary(['user: and the next one'], { earlier, first: 'and the next one' })
  assert.equal(out.split(FALLBACK_SUMMARY_NOTE).length, 2, 'the note once')
  assert.match(out, /Before these: .*First request: find the invoice 42/)
  assert.ok(!/^First request: and the next one$/m.test(out), 'it was not the first')
})

test('fallbackSummary: names are read word by word, not by a pattern over the whole text', () => {
  const started = Date.now()
  fallbackSummary([`user: ${'a.'.repeat(200_000)}`, `user: ${'x'.repeat(400_000)}`])
  assert.ok(Date.now() - started < 2_000, `${Date.now() - started} ms`)
})

test('thinkingTokens: by level, the budget as given, none for none', () => {
  assert.deepEqual(
    ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].map((l) => thinkingTokens(l)),
    [0, 1_024, 2_048, 8_192, 16_384, 24_576, 32_768],
  )
  assert.equal(thinkingTokens('provider-default'), 8_192)
  assert.equal(thinkingTokens(undefined), 8_192)
  assert.equal(thinkingTokens('high', 5_000), 5_000)
  assert.equal(thinkingTokens('none', 5_000), 0)
})

test('thresholdWithReserve: room for the answer, at least a reply, at most half the window', () => {
  assert.equal(thresholdWithReserve(108_800, 128_000, 8_000), 108_800, 'nothing changes')
  assert.equal(thresholdWithReserve(6_963, 8_192, 2_048), 6_144)
  assert.equal(thresholdWithReserve(6_963, 8_192, 40_000), 4_096, 'half at most')
  assert.equal(thresholdWithReserve(3_481, 4_096, 10), 3_072, '1 024 are always kept')
  assert.equal(thresholdWithReserve(850, 1_000, 10), 500, 'half of a tiny window, no less')
  assert.equal(thresholdWithReserve(2_000, 8_192, 2_048), 2_000, 'a low ratio stays')
})

test('reachableThreshold: the reserve only where a fold can get under it', () => {
  // What stays fits, and more is folded than the summary may take.
  assert.equal(reachableThreshold(4_096, 6_963, 3_000, 900, 256), 4_096)
  assert.equal(reachableThreshold(4_096, 6_963, 4_096, 900, 256), 4_096)
  // What stays is over it already, or the summary would be no smaller than what it replaces.
  assert.equal(reachableThreshold(4_096, 6_963, 4_097, 900, 256), 6_963)
  assert.equal(reachableThreshold(4_096, 6_963, 3_000, 256, 256), 6_963)
})
