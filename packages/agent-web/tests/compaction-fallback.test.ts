import assert from 'node:assert/strict'
import test from 'node:test'
import { MockLanguageModelV4 } from 'ai/test'
import {
  compactionThresholdTokens,
  compactSteps,
  compressHistory,
  createAgent,
  MemoryStore,
  type AgentEvent,
  type BrowserAgentConfig,
  type StoredMessage,
} from '../dist/index.js'
import { scriptedModel, stageOf, type CallInfo, type Reply } from './helpers/scripted-model.ts'

// A summary that comes back empty (a model that thinks, cut off by the summary's cap) or does not
// come back at all, and the room compaction leaves for the answer.

const SUMMARISE_HISTORY = 'Summarize the following conversation'
const SUMMARISE_STEPS = 'Summarize these completed agent steps'
const isSummary = (info: CallInfo): boolean =>
  info.system.includes(SUMMARISE_HISTORY) || info.system.includes(SUMMARISE_STEPS)

// A Gemini 2.5 as its API answers: unless thinking is switched off, the thoughts count against
// the cap, and a capped summary comes back empty, cut off.
const thinks = (info: CallInfo): Reply => {
  const cap = info.options.maxOutputTokens as number | undefined
  if (info.options.reasoning !== 'none' && cap !== undefined) {
    return { text: '', cutOff: true, usage: { output: cap, reasoning: cap } }
  }
  return { text: 'the summary' }
}
const GEMINI = { provider: 'google.generative-ai', modelId: 'gemini-2.5-flash' }

const transcript = (n = 8, chars = 2_000): StoredMessage[] =>
  Array.from({ length: n }, (_, i) => ({
    role: i % 2 ? ('assistant' as const) : ('user' as const),
    content: `message ${i} ${'x'.repeat(chars)}`,
  }))

const plan = (n: number) =>
  JSON.stringify({
    thought: 'ok',
    steps: Array.from({ length: n }, (_, i) => ({ description: `Step ${i + 1}` })),
  })

const run = async (opts: {
  summary: (info: CallInfo) => Reply
  as?: { provider?: string; modelId?: string }
  steps?: number
  stepText?: string
  answer?: string
  seed?: StoredMessage[]
  window?: number
  config?: Record<string, unknown>
  runOptions?: Record<string, unknown>
}) => {
  const memory = new MemoryStore()
  for (const m of opts.seed ?? []) await memory.append('default', m)
  const m = scriptedModel((info) => {
    if (isSummary(info)) return opts.summary(info)
    if (stageOf(info) === 'planner') return { text: plan(opts.steps ?? 1) }
    if (stageOf(info) === 'executor') return { text: opts.stepText ?? 'ok' }
    if (stageOf(info) === 'replanner') return { text: '{"decision":"continue","reason":"on"}' }
    return { text: opts.answer ?? 'Done.' }
  }, opts.as)
  const agent = await createAgent({
    model: m.model,
    memory,
    compaction: { contextWindowTokens: opts.window ?? 10_000, keepRecentSteps: 1 },
    ...opts.config,
  })
  const events: AgentEvent[] = []
  const result = await agent.run('hello', {
    ...opts.runOptions,
    onEvent: (e) => events.push(e),
  })
  return {
    result,
    events,
    memory,
    calls: m.calls,
    summaries: m.calls.filter(isSummary),
    compacted: events.flatMap((e) => (e.type === 'context.compacted' ? [e] : [])),
  }
}

test('repro A1: a thinking model writes the history summary - it is not lost to the cap', async () => {
  const m = scriptedModel(thinks, GEMINI)
  const history = transcript()
  const out = await compressHistory(history, m.model, { thresholdTokens: 10, keepRecent: 2 })
  assert.notEqual(out, history, 'compacted')
  assert.equal(out.length, 3)
})

test('repro A2: a thinking model writes the step log summary', async () => {
  const m = scriptedModel(thinks, GEMINI)
  const done = Array.from({ length: 6 }, (_, i) => `step ${i} ${'y'.repeat(500)}`)
  const out = await compactSteps(done, m.model, { thresholdTokens: 10, keepRecent: 2 })
  assert.notEqual(out, done, 'compacted')
})

test('repro A3: a failing summary model is not asked again before every step', async () => {
  const r = await run({
    summary: () => {
      throw new Error('the summariser is down')
    },
    seed: transcript(8, 2_000),
    steps: 6,
    stepText: 'y'.repeat(2_000),
  })
  assert.ok(r.summaries.length <= 2, `${r.summaries.length} paid summary calls in one run`)
  assert.ok(r.compacted.length > 0, 'and the run is not left without compaction')
})

test('repro B: thinking high in an 8k window - room is left for the answer and the thoughts', async () => {
  // ~5 000 tokens of history + ~1 500 of prompt: under 85% of 8 192, with no room for an answer.
  const r = await run({
    summary: () => ({ text: 'the summary' }),
    seed: transcript(8, 1_400),
    window: 8_192,
    config: { thinking: 'high' },
  })
  assert.ok(
    r.compacted.some((e) => e.scope === 'history'),
    'compacted before the call that would overflow',
  )
})

// ── no summary to be had ────────────────────────────────────────────────────

const NOTE = 'shortened without a summary'
const down = (): Reply => {
  throw new Error('the summariser is down')
}

test('compressHistory: without a summary the older part is shortened, and says so', async () => {
  const m = scriptedModel(down)
  const history: StoredMessage[] = [
    { role: 'user', content: 'compare data/a.csv and data/b.csv', ts: 7 },
    { role: 'assistant', content: `Done. ${'x'.repeat(5_000)}\n[done: fs_read data/a.csv ok]` },
    { role: 'user', content: `and ${'y'.repeat(5_000)}` },
    { role: 'assistant', content: 'recent answer' },
    { role: 'user', content: 'recent question' },
  ]
  const seen: string[] = []
  const out = await compressHistory(history, m.model, {
    thresholdTokens: 1_000,
    keepRecent: 2,
    onSummaryFailed: () => seen.push('failed'),
    onFallback: () => seen.push('fallback'),
  })
  assert.deepEqual(seen, ['failed', 'fallback'])
  assert.equal(m.calls.length, 2, 'one retry')
  assert.equal(out.length, 3)
  assert.equal(out[0].role, 'system')
  assert.equal(out[0].ts, 7)
  assert.ok(out[0].content.startsWith('Summary of earlier conversation:\n('))
  assert.match(out[0].content, new RegExp(NOTE))
  assert.match(out[0].content, /First request: compare data\/a\.csv and data\/b\.csv/)
  assert.ok(out[0].content.endsWith('\n[done: fs_read data/a.csv ok]'), 'the record, whole')
  assert.deepEqual(out.slice(1), history.slice(3))
  // The next time round it is the earlier summary, kept and not wrapped in a second note.
  const again = await compressHistory([...out, ...transcript(4, 3_000)], m.model, {
    thresholdTokens: 1_000,
    keepRecent: 2,
  })
  assert.equal(again[0].content.split(NOTE).length, 2)
  assert.match(again[0].content, /Before these: .*compare data\/a\.csv/)
})

test('compressHistory: a forced call, a stop and the chars threshold fold nothing', async () => {
  const history = transcript()
  const m = scriptedModel(down)
  assert.equal(await compressHistory(history, m.model, { force: true, keepRecent: 2 }), history)
  assert.equal(await compressHistory(history, m.model, { maxChars: 10, keepRecent: 2 }), history)
  const stop = new AbortController()
  const stopping = scriptedModel(() => {
    stop.abort()
    throw new Error('aborted')
  })
  const opts = { thresholdTokens: 10, keepRecent: 2, abortSignal: stop.signal }
  assert.equal(await compressHistory(history, stopping.model, opts), history)
  assert.equal(stopping.calls.length, 1, 'a stop is not tried again')
  assert.equal(await compressHistory(history, m.model, { ...opts, skipModel: true }), history)
  // Under the threshold nothing is asked and nothing is shortened.
  const calls = m.calls.length
  const under = await compressHistory(history, m.model, { thresholdTokens: 1e6, keepRecent: 2 })
  assert.equal(under, history)
  assert.equal(m.calls.length, calls)
})

test('compressHistory: a fallback that would not make it smaller is not applied', async () => {
  const history = transcript(6, 4)
  const out = await compressHistory(history, scriptedModel(down).model, {
    thresholdTokens: 1,
    keepRecent: 2,
  })
  assert.equal(out, history)
})

test('compactSteps: the older steps are shortened without a summary; forced, left alone', async () => {
  const done = Array.from({ length: 6 }, (_, i) => `step ${i} wrote out/${i}.md ${'y'.repeat(900)}`)
  const m = scriptedModel(down)
  const out = await compactSteps(done, m.model, { thresholdTokens: 100, keepRecent: 2 })
  assert.equal(out.length, 3)
  assert.match(out[0], /^Summary of 4 earlier step\(s\): \(Older messages were shortened without/)
  assert.match(out[0], /out\/0\.md/)
  assert.deepEqual(out.slice(1), done.slice(4))
  const again = await compactSteps([...out, ...done], m.model, {
    thresholdTokens: 100,
    keepRecent: 2,
  })
  assert.equal(again[0].split(NOTE).length, 2)
  assert.match(again[0], /Before these: .*out\/0\.md/)
  assert.equal(
    await compactSteps(done, m.model, { thresholdTokens: 1, keepRecent: 2, force: true }),
    done,
  )
})

// ── what a summary call is sent ─────────────────────────────────────────────

const sent = async (
  as: { provider?: string; modelId?: string },
  config: Record<string, unknown> = {},
) => {
  const r = await run({
    summary: () => ({ text: 'the summary' }),
    as,
    seed: transcript(8, 3_000),
    window: 8_000,
    config,
  })
  const options = r.summaries[0].options
  return { cap: options.maxOutputTokens, reasoning: options.reasoning }
}

test('on the wire: no thinking and no default cap for a model that reasons', async () => {
  assert.deepEqual(await sent({}), { cap: 256, reasoning: undefined })
  assert.deepEqual(await sent(GEMINI), { cap: undefined, reasoning: 'none' })
  // OpenAI refuses the word for a model that does not reason.
  assert.deepEqual(await sent({ provider: 'openai.chat', modelId: 'gpt-4o-mini' }), {
    cap: 256,
    reasoning: undefined,
  })
  // A server that may refuse the word is not sent it.
  assert.deepEqual(await sent({ provider: 'srv.chat', modelId: 'gpt-oss-20b' }), {
    cap: undefined,
    reasoning: undefined,
  })
  // The host's own cap stays, for any model.
  const own = { compaction: { contextWindowTokens: 8_000, summaryMaxTokens: 700 } }
  assert.deepEqual(await sent(GEMINI, own), { cap: 700, reasoning: 'none' })
  assert.deepEqual(await sent({}, { limits: { perCall: { compaction: 900 } } }), {
    cap: 900,
    reasoning: undefined,
  })
  // 0 = no cap (it used to be sent as a cap of 0, which no call accepts).
  assert.deepEqual(await sent({}, { limits: { perCall: { compaction: 0 } } }), {
    cap: undefined,
    reasoning: undefined,
  })
  // whenThinking: 'ceiling' - a server whose own default is small is sent a cap.
  assert.deepEqual(await sent(GEMINI, { limits: { whenThinking: 'ceiling' } }), {
    cap: 4_000,
    reasoning: 'none',
  })
})

test('after a failure the summary is asked once more, without the default cap', async () => {
  const caps: unknown[] = []
  const m = scriptedModel((info) => {
    caps.push(info.options.maxOutputTokens)
    if (caps.length === 1) return down()
    return { text: 'the summary' }
  })
  const out = await compressHistory(transcript(), m.model, { thresholdTokens: 10, keepRecent: 2 })
  assert.equal(out[0].content, 'Summary of earlier conversation:\nthe summary')
  assert.deepEqual(caps, [400, undefined])
})

test("compressHistory on its own: a given cap stays; WebLLM's thinking is switched off", async () => {
  const ask = async (as: { provider?: string }, opts: Record<string, unknown> = {}) => {
    const m = scriptedModel(() => ({ text: 'the summary' }), as)
    await compressHistory(transcript(), m.model, { thresholdTokens: 10, keepRecent: 2, ...opts })
    return m.calls.map((c) => c.options)
  }
  assert.equal((await ask({}, { summaryMaxTokens: 700 }))[0].maxOutputTokens, 700)
  const [local] = await ask({ provider: 'web-llm' })
  assert.deepEqual(local.providerOptions, { 'web-llm': { extra_body: { enable_thinking: false } } })
  // A model that reasons by its id: asked not to, without a cap.
  const [gemini] = await ask(GEMINI)
  assert.deepEqual([gemini.reasoning, gemini.maxOutputTokens], ['none', undefined])
  // Told not to ask, it does not.
  assert.equal((await ask({}, { skipModel: true })).length, 0)
})

test('a model seen to reason is not capped again: the next run asks once', async () => {
  const memory = new MemoryStore()
  const asked: unknown[] = []
  const m = scriptedModel(
    (info) => {
      if (isSummary(info)) {
        asked.push(info.options.maxOutputTokens)
        const cap = info.options.maxOutputTokens as number | undefined
        return cap === undefined
          ? { text: 'the summary' }
          : { text: '', cutOff: true, usage: { output: cap, reasoning: cap } }
      }
      if (stageOf(info) === 'planner') return { text: plan(1) }
      return { text: 'Done.' }
    },
    { provider: 'srv.chat', modelId: 'unknown-thinker' },
  )
  const agent = await createAgent({
    model: m.model,
    memory,
    compaction: { contextWindowTokens: 10_000 },
  })
  const seed = async () => {
    await memory.replace('default', transcript(8, 3_000))
  }
  await seed()
  await agent.run('hello')
  assert.deepEqual(asked, [256, undefined])
  await seed()
  await agent.run('hello')
  assert.deepEqual(asked, [256, undefined, undefined])
})

// ── the run ─────────────────────────────────────────────────────────────────

test('a run without a summary: the memory stays whole, and the next run summarises the original', async () => {
  const memory = new MemoryStore()
  const seed = transcript(8, 3_000)
  for (const m of seed) await memory.append('default', m)
  let failing = true
  const m = scriptedModel((info) => {
    if (isSummary(info)) return failing ? down() : { text: 'the summary' }
    if (stageOf(info) === 'planner') return { text: plan(1) }
    return { text: 'Done.' }
  })
  const agent = await createAgent({
    model: m.model,
    memory,
    compaction: { contextWindowTokens: 12_000 },
  })
  const events: AgentEvent[] = []
  await agent.run('hello', { onEvent: (e) => events.push(e) })
  assert.deepEqual(
    events.flatMap((e) => (e.type === 'context.compacted' ? [[e.scope, e.fallback]] : [])),
    [['history', true]],
  )
  const planner = m.calls.find((c) => stageOf(c) === 'planner')!
  assert.match(planner.user, new RegExp(NOTE), 'what the run sends is shortened')
  assert.equal(m.calls.filter(isSummary).length, 2, 'the call and its retry, none after the run')
  const kept = await memory.load('default')
  assert.deepEqual(
    kept.slice(0, seed.length).map((x) => x.content),
    seed.map((x) => x.content),
  )
  assert.doesNotMatch(JSON.stringify(kept), new RegExp(NOTE))

  failing = false
  await agent.run('hello again')
  const asked = m.calls.filter(isSummary)[2]!
  assert.match(asked.user, /message 2 x{3000}/, 'the original messages, not a shortened copy')
  assert.doesNotMatch(asked.user, new RegExp(NOTE))
  const after = await memory.load('default')
  assert.match(after[0]!.content, /the summary/)
  assert.ok(after.length < kept.length)
})

test('agent.compact(): without a summary nothing was compacted, forced or not', async () => {
  const memory = new MemoryStore()
  const seed = transcript(8, 4_000)
  for (const m of seed) await memory.append('default', m)
  const m = scriptedModel(down)
  const agent = await createAgent({
    model: m.model,
    memory,
    compaction: { contextWindowTokens: 10_000 },
  })
  for (const force of [true, false]) {
    const r = await agent.compact({ force })
    assert.equal(r.compacted, false)
    assert.equal(r.afterTokens, r.beforeTokens)
  }
  assert.equal(m.calls.length, 4)
  assert.deepEqual(await memory.load('default'), seed)
})

// ── room for the answer ─────────────────────────────────────────────────────

const at = (window: number, c: Partial<BrowserAgentConfig> = {}) =>
  compactionThresholdTokens({
    ...c,
    compaction: { contextWindowTokens: window, ...c.compaction },
  } as BrowserAgentConfig)

test('compactionThresholdTokens: the share of the window, lower where no answer would fit', () => {
  const windows = [8_192, 16_384, 32_768, 128_000, 200_000, 1_000_000]
  const share = [6_963, 13_926, 27_852, 108_800, 170_000, 850_000]
  // Default caps, no thinking: nothing changes at any of these windows.
  assert.deepEqual(
    windows.map((w) => at(w)),
    share,
  )
  assert.deepEqual(
    windows.map((w) => at(w, { thinking: 'medium' })),
    [4_096, 8_192, 23_808, 108_800, 170_000, 850_000],
  )
  assert.deepEqual(
    windows.map((w) => at(w, { thinking: 'max' })),
    [4_096, 8_192, 16_384, 92_232, 162_544, 850_000],
  )
  // A cap the host set is what the next call may write.
  assert.equal(at(8_192, { limits: { perCall: { executor: 8_000 } } }), 4_096)
  assert.equal(at(32_768, { limits: { perCall: { synthesizer: 8_000 } } }), 24_768)
  // Room never below a reply, even in a tiny window.
  assert.equal(at(4_096), 3_072)
  // A budget of the host's counts as it is; a stage that does not think adds nothing.
  assert.equal(at(32_768, { thinking: { level: 'high', budgetTokens: 2_000 } }), 27_852)
  assert.equal(at(8_192, { thinking: 'none' }), 6_963)
  assert.equal(at(8_192, { stageThinking: { synthesizer: 'high' } }), 4_096)
  // A ceiling holds the thoughts already.
  assert.equal(at(128_000, { thinking: 'max', limits: { whenThinking: 'ceiling' } }), 108_800)
  // thresholdTokens as the host set it, whatever the room.
  assert.equal(at(8_192, { thinking: 'max', compaction: { thresholdTokens: 7_000 } }), 7_000)
  // A ratio is the most; the model's own window the whole.
  assert.equal(at(32_768, { compaction: { thresholdRatio: 0.5 } }), 16_384)
  assert.equal(compactionThresholdTokens({} as BrowserAgentConfig, 8_192), 6_963)
})

test('the agent shows the threshold its runs use, and it follows a model that reasons', async () => {
  const plain = await createAgent({
    model: scriptedModel(() => ({ text: 'x' })).model,
    compaction: { contextWindowTokens: 8_192 },
  })
  assert.equal(plain.compactionThresholdTokens, 6_963)
  const reasons = await createAgent({
    model: scriptedModel(() => ({ text: 'x' }), GEMINI).model,
    compaction: { contextWindowTokens: 8_192 },
  })
  assert.equal(reasons.compactionThresholdTokens, 4_096)
})

// ── every place a run compacts ──────────────────────────────────────────────

const scopes = (r: { compacted: { scope: string; fallback?: true }[] }) =>
  r.compacted.map((e) => [e.scope, e.fallback === true])
// ~2 400 tokens of system prompt: what is left of an 8k window is small.
const SYSTEM = 'p'.repeat(5_500)

test('the step log: one attempt a run, then shortened without the model, for the calls alone', async () => {
  let checkpoint: string[] = []
  const questions: string[] = []
  const r = await run({
    summary: down,
    steps: 6,
    stepText: 'y'.repeat(2_000),
    config: {
      systemPrompt: 'p'.repeat(16_000),
      replanAfter: () => true,
      // Never sure, so that the replanner is asked too.
      decisionModel: {
        decide: async (q: unknown) => {
          questions.push(JSON.stringify(q))
          return { choice: 'continue', confidence: 0 }
        },
      },
      persistence: { onStepComplete: (s: { done: string[] }) => (checkpoint = s.done) },
    },
  })
  assert.equal(r.summaries.length, 2, 'the first failed fold, and its retry')
  assert.ok(r.compacted.length >= 2, String(r.compacted.length))
  assert.ok(r.compacted.every((e) => e.scope === 'trace' && e.fallback))
  // The later steps, what is asked about them and the answer are sent the shortened log.
  for (const stage of ['executor', 'replanner', 'synthesizer'] as const) {
    const last = r.calls.filter((c) => stageOf(c) === stage).at(-1)
    assert.match(last?.user ?? '', new RegExp(NOTE), stage)
  }
  assert.match(questions.at(-1) ?? '', new RegExp(NOTE), 'the decision model')
  // The checkpoint keeps every step as it was: a resumed run gets a summary of them, or all.
  assert.equal(checkpoint.length, 6)
  assert.doesNotMatch(checkpoint.join('\n'), new RegExp(NOTE))
})

test('no paid call that cannot help: a large fixed prompt in a small window, as without a reserve', async () => {
  // 8k window, ~3 500 tokens of fixed prompt, medium thinking, 8 steps: what a fold of the step
  // log keeps is more than the room for the answer leaves, so the share of the window decides.
  const r = await run({
    summary: () => ({ text: 'the summary' }),
    steps: 8,
    stepText: 'word '.repeat(120),
    config: {
      systemPrompt: 'p'.repeat(5_000),
      thinking: 'medium',
      compaction: { contextWindowTokens: 8_192 },
    },
  })
  assert.equal(r.summaries.length, 0)
})

test('no paid call that cannot help: a step log with no room for its summary and new steps', async () => {
  // ~3 600 tokens of fixed prompt: the newest step fits under the 4 096 that the room for the
  // answer leaves, a summary and as many new steps beside it do not.
  const r = await run({
    summary: () => ({ text: 'the summary' }),
    steps: 6,
    stepText: 'y'.repeat(300),
    window: 8_192,
    config: { systemPrompt: 'p'.repeat(5_250) },
    runOptions: { thinking: 'high' },
  })
  assert.equal(r.summaries.length, 0)
})

test('no paid call that cannot help: recent messages that fill the room, or too little to fold', async () => {
  // What a run of high thinking in an 8k window asks of its history before the plan.
  const beforePlan = async (seed: StoredMessage[]) => {
    const r = await run({
      summary: () => ({ text: 'the summary' }),
      seed,
      window: 8_192,
      runOptions: { thinking: 'high' },
    })
    const types = r.events.map((e) => e.type)
    return types.slice(0, types.indexOf('plan.created')).includes('context.compacted')
  }
  // The four recent messages are over the threshold on their own.
  assert.equal(await beforePlan(transcript(6, 1_800)), false)
  // ...and here what could be folded is less than a summary may take.
  assert.equal(await beforePlan([...transcript(2, 200), ...transcript(4, 1_400)]), false)
  assert.equal(await beforePlan(transcript(8, 1_400)), true, 'a fold that gets under is made')
  // A compaction by hand that is not forced judges the same way, the transcript alone.
  const byHand = async (seed: StoredMessage[]) => {
    const memory = new MemoryStore()
    for (const x of seed) await memory.append('default', x)
    const m = scriptedModel(() => ({ text: 'the summary' }))
    const agent = await createAgent({
      model: m.model,
      memory,
      compaction: { contextWindowTokens: 8_192 },
      thinking: 'high',
    })
    const r = await agent.compact({ force: false })
    assert.equal(m.calls.length > 0, r.compacted)
    return r.compacted
  }
  assert.equal(await byHand([...transcript(2, 200), ...transcript(4, 2_600)]), false)
  assert.equal(await byHand(transcript(8, 1_400)), true)
})

test('after the run: without a summary the transcript is left whole, and not asked again', async () => {
  const r = await run({
    summary: down,
    seed: transcript(8, 3_000),
    window: 12_000,
    answer: 'z'.repeat(20_000),
  })
  assert.equal(r.summaries.length, 2, 'both before planning, none after the run')
  assert.deepEqual(scopes(r), [['history', true]])
  assert.equal((await r.memory.load('default')).length, 10)
})

test('after the run: a summariser that fails there leaves the transcript whole', async () => {
  const r = await run({
    summary: down,
    seed: transcript(8, 1_000),
    window: 8_192,
    answer: 'z'.repeat(20_000),
  })
  assert.equal(r.summaries.length, 2, 'the call and its retry, both after the run')
  assert.deepEqual(scopes(r), [])
  assert.equal((await r.memory.load('default')).length, 10)
})

test("the room for the answer: the run's own thinking and the step log, nothing after the run", async () => {
  const summary = () => ({ text: 'the summary' })
  // RunOptions.thinking alone lowers the threshold.
  const seed = transcript(8, 1_400)
  const plain = await run({ summary, seed, window: 8_192 })
  assert.deepEqual(scopes(plain), [])
  const asked = await run({ summary, seed, window: 8_192, runOptions: { thinking: 'high' } })
  assert.equal(scopes(asked)[0]?.[0], 'history')
  // Before the plan is made, not only after the run.
  const order = asked.events.map((e) => e.type)
  assert.ok(order.indexOf('context.compacted') < order.indexOf('plan.created'), String(order))
  // The step log, folded only because room is kept for the answer.
  // (A small summary cap: a fold must have room to get under.)
  const stepText = 'y'.repeat(500)
  const steps = {
    summary,
    steps: 6,
    stepText,
    config: {
      systemPrompt: 'p'.repeat(4_500),
      compaction: { contextWindowTokens: 8_192, keepRecentSteps: 1, summaryMaxTokens: 100 },
    },
  }
  assert.deepEqual(scopes(await run(steps)), [])
  const folded = await run({ ...steps, runOptions: { thinking: 'high' } })
  assert.equal(scopes(folded)[0]?.[0], 'trace')
  // After the run nothing is sent: the room for the answer is the next run's to keep, at its
  // start, with its own thinking.
  const after = await run({
    summary,
    seed: transcript(8, 500),
    window: 8_192,
    answer: 'z'.repeat(3_000),
    runOptions: { thinking: 'high' },
  })
  assert.deepEqual(scopes(after), [])
  assert.equal(after.summaries.length, 0)
})

test('agent.compact() unforced compacts at the same threshold as a run', async () => {
  const memory = new MemoryStore()
  for (const m of transcript(8, 1_400)) await memory.append('default', m)
  const m = scriptedModel(() => ({ text: 'the summary' }))
  const make = (thinking?: 'high') =>
    createAgent({
      model: m.model,
      memory,
      compaction: { contextWindowTokens: 8_192 },
      ...(thinking ? { thinking } : {}),
    })
  assert.equal((await (await make()).compact({ force: false })).compacted, false)
  assert.equal((await (await make('high')).compact({ force: false })).compacted, true)
})

test("the summaries' model seen to think as the synthesizer gets no cap", async () => {
  const caps = async (own: boolean) => {
    const memory = new MemoryStore()
    const summaries: unknown[] = []
    const answer = (info: CallInfo): Reply => {
      if (isSummary(info)) {
        summaries.push(info.options.maxOutputTokens)
        return { text: 'the summary' }
      }
      if (stageOf(info) === 'planner') return { text: plan(1) }
      return { text: 'Done.', usage: { output: 20, reasoning: 10 } }
    }
    const m = scriptedModel(answer)
    const agent = await createAgent({
      model: m.model,
      memory,
      compaction: {
        contextWindowTokens: 10_000,
        thresholdTokens: 8_500,
        ...(own ? { model: scriptedModel(answer, { modelId: 'another' }).model } : {}),
      },
    })
    await agent.run('hello')
    await memory.replace('default', transcript(8, 3_000))
    await agent.run('hello')
    return summaries
  }
  assert.deepEqual(await caps(false), [undefined])
  assert.deepEqual(await caps(true), [256], 'another model: the synthesizer says nothing of it')
})

test('a summary out of time is not asked for again; a stop is no failure', async () => {
  let calls = 0
  const slow = new MockLanguageModelV4({
    doGenerate: async (o: { abortSignal?: AbortSignal }) => {
      calls += 1
      await new Promise((_, reject) => {
        const keep = setTimeout(reject, 5_000)
        o.abortSignal?.addEventListener('abort', () => {
          clearTimeout(keep)
          reject(o.abortSignal?.reason)
        })
      })
      throw new Error('unreachable')
    },
  } as never)
  let fell = false
  await compressHistory(transcript(), slow, {
    thresholdTokens: 10,
    keepRecent: 2,
    timeoutMs: 20,
    onFallback: () => (fell = true),
  })
  assert.deepEqual([calls, fell], [1, true])
  const stop = new AbortController()
  stop.abort()
  const seen: string[] = []
  const opts = {
    thresholdTokens: 10,
    keepRecent: 2,
    abortSignal: stop.signal,
    onSummaryFailed: () => seen.push('failed'),
    onFallback: () => seen.push('fallback'),
  }
  const done = transcript().map((m) => m.content)
  assert.equal(await compactSteps(done, slow, opts), done)
  assert.deepEqual([calls, seen], [1, []])
  // Steps so small that a fallback would only grow them stay.
  const small = ['a', 'b', 'c', 'd', 'e', 'f']
  const m = scriptedModel(down)
  assert.equal(await compactSteps(small, m.model, { thresholdTokens: 1, keepRecent: 2 }), small)
})
