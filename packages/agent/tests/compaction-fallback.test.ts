import assert from 'node:assert/strict'
import test from 'node:test'
import { MockLanguageModelV4 } from 'ai/test'
import { FALLBACK_SUMMARY_NOTE } from '../src/compaction-shared.ts'
import { compactHistory, SUMMARY_PREFIX, summarizeTrace } from '../src/compaction.ts'
import {
  compactionThresholdTokens,
  createAgent,
  MemoryStore,
  ModelCallRefusedError,
  type AgentEvent,
  type IAgentConfig,
  type IConversationTurn,
  type IRunSnapshot,
  type IStepResult,
} from '../src/index.ts'
import { config, planJson, stageOf, withLlm } from './helpers/loop.ts'
import { userOf } from './helpers/openai-server.ts'

// A summary that comes back empty (a model that thinks, cut off by the summary's cap) or does not
// come back at all, and the room compaction leaves for the answer.

const usage = (output: number, reasoning: number) => ({
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: output, text: output - reasoning, reasoning },
})

// A Gemini 2.5 as its API answers: unless thinking is switched off, the thoughts count against
// the cap, and a capped summary comes back empty, cut off.
const gemini = () =>
  new MockLanguageModelV4({
    provider: 'google.generative-ai',
    modelId: 'gemini-2.5-flash',
    doGenerate: async (o: { reasoning?: string; maxOutputTokens?: number }) => {
      const cap = o.maxOutputTokens
      const cut = o.reasoning !== 'none' && cap !== undefined
      return {
        content: cut ? [] : [{ type: 'text', text: 'the summary' }],
        finishReason: { unified: cut ? 'length' : 'stop', raw: undefined },
        usage: cut ? usage(cap, cap) : usage(5, 0),
        warnings: [],
      }
    },
  } as never)

const turns = (n = 8, chars = 2_000): IConversationTurn[] =>
  Array.from({ length: n }, (_, i) => ({
    role: i % 2 ? ('assistant' as const) : ('user' as const),
    content: `message ${i} ${'x'.repeat(chars)}`,
  }))

test('repro A1: a thinking model writes the history summary - it is not lost to the cap', async () => {
  const r = await compactHistory(turns(), gemini(), { force: true, keepRecentTurns: 2 })
  assert.equal(r.compacted, true)
  assert.equal(r.summary, 'the summary')
})

test('repro A2: a thinking model writes the step log summary', async () => {
  const steps = [{ step: { id: 's1' }, summary: 'done' }] as unknown as IStepResult[]
  const r = await summarizeTrace(steps, undefined, gemini(), {
    offset: 0,
    render: (s) => s.map((x) => x.step.id).join('\n'),
  })
  assert.equal(r?.summary, 'the summary')
})

const history = turns(8, 2_000)

test('repro A3: a failing summary model is not asked again before every step', async () => {
  const steps = [1, 2, 3, 4, 5, 6].map((n) => ({ id: `s${n}` }))
  await withLlm(
    (req) => {
      const stage = stageOf(req)
      if (stage === 'compact-history' || stage === 'compact-trace') {
        return { status: 500, text: 'the summariser is down' }
      }
      if (stage === 'planner') return { text: planJson(steps) }
      if (stage === 'replanner') return { text: '{"mode":"continue","reason":"on"}' }
      if (stage === 'executor') return { text: 'y'.repeat(2_000) }
      return { text: 'Done.' }
    },
    async ({ llm, open }) => {
      const agent = await open(
        config(llm.baseURL, {
          compaction: { contextWindowTokens: 10_000, keepRecentSteps: 1 },
          llmMaxRetries: 0,
        }),
      )
      const events: AgentEvent[] = []
      const r = await agent.run({ input: 'hello', history, onEvent: (e) => events.push(e) })
      const asked = llm.requests.filter((q) => stageOf(q).startsWith('compact-')).length
      assert.ok(asked <= 2, `${asked} paid summary calls in one run`)
      assert.ok(
        events.some((e) => e.type === 'context.compacted'),
        'and the run is not left without compaction',
      )
      assert.equal(r.compactedHistory, undefined, 'the history of the caller stays its own')
    },
  )
})

test('repro B: thinking high in an 8k window - room is left for the answer and the thoughts', async () => {
  const steps = [{ id: 's1' }]
  await withLlm(
    (req) => {
      const stage = stageOf(req)
      if (stage === 'compact-history') return { text: 'the summary' }
      if (stage === 'planner') return { text: planJson(steps) }
      if (stage === 'replanner') return { text: '{"mode":"continue","reason":"on"}' }
      return { text: 'Done.' }
    },
    async ({ llm, open }) => {
      const c: Partial<IAgentConfig> = {
        compaction: { contextWindowTokens: 8_192 },
        thinking: 'high',
      }
      const agent = await open(config(llm.baseURL, c))
      const events: AgentEvent[] = []
      // ~5 000 tokens of history + ~1 500 of prompt: under 85% of 8 192, with no room to answer.
      await agent.run({ input: 'hello', history: turns(8, 1_400), onEvent: (e) => events.push(e) })
      assert.ok(
        events.some((e) => e.type === 'context.compacted' && e.scope === 'history'),
        'compacted before the call that would overflow',
      )
    },
  )
})

// ── no summary to be had ────────────────────────────────────────────────────

interface Sent {
  maxOutputTokens?: number
  reasoning?: string
}

// A summariser that fails (or answers `text`), keeping what it was asked.
const scripted = (
  answer: (o: Sent) => string | Error = () => new Error('the summariser is down'),
  as: { provider?: string; modelId?: string } = {},
) => {
  const calls: Sent[] = []
  const model = new MockLanguageModelV4({
    provider: as.provider ?? 'scripted',
    modelId: as.modelId ?? 'scripted-1',
    doGenerate: async (o: Sent) => {
      calls.push({ maxOutputTokens: o.maxOutputTokens, reasoning: o.reasoning })
      const a = answer(o)
      if (a instanceof Error) throw a
      return {
        content: [{ type: 'text', text: a }],
        finishReason: { unified: 'stop', raw: undefined },
        usage: usage(5, 0),
        warnings: [],
      }
    },
  } as never)
  return { model, calls }
}

test('compactHistory: without a summary the older turns are shortened, and say so', async () => {
  const history: IConversationTurn[] = [
    { role: 'user', content: 'compare data/a.csv and data/b.csv' },
    { role: 'assistant', content: `Done. ${'x'.repeat(5_000)}\n[done: fs_read data/a.csv ok]` },
    { role: 'user', content: `and ${'y'.repeat(5_000)}` },
    { role: 'assistant', content: 'recent answer' },
    { role: 'user', content: 'recent question' },
  ]
  const m = scripted()
  let failed = 0
  const opts = {
    thresholdTokens: 1_000,
    keepRecentTurns: 2,
    onSummaryFailed: () => (failed += 1),
  }
  const r = await compactHistory(history, m.model, opts)
  assert.deepEqual([r.compacted, r.fallback, failed], [true, true, 1])
  assert.equal(m.calls.length, 2, 'one retry')
  assert.equal(r.usage, undefined, 'no call answered')
  assert.ok(r.history[0].content.startsWith(`${SUMMARY_PREFIX}\n${FALLBACK_SUMMARY_NOTE}`))
  assert.equal(
    r.history[0].content,
    `${SUMMARY_PREFIX}\n${r.summary}\n[done: fs_read data/a.csv ok]`,
  )
  assert.match(r.summary!, /First request: compare data\/a\.csv and data\/b\.csv/)
  assert.deepEqual(r.history.slice(1), history.slice(3))
  // The next time round it is the earlier summary, kept and not wrapped in a second note.
  const again = await compactHistory([...r.history, ...turns(4, 3_000)], m.model, opts)
  assert.equal(again.history[0].content.split(FALLBACK_SUMMARY_NOTE).length, 2)
  assert.match(again.summary!, /Before these: .*compare data\/a\.csv/)
  // Not asked at all when it failed a moment ago.
  const asked = m.calls.length
  const skipped = await compactHistory(history, m.model, { ...opts, skipModel: true })
  assert.equal(skipped.fallback, true)
  assert.equal(m.calls.length, asked)
})

test('compactHistory: a forced call and a stop fold nothing; nor does a fallback that grows', async () => {
  const history = turns()
  const m = scripted()
  const forced = await compactHistory(history, m.model, { force: true, keepRecentTurns: 2 })
  assert.deepEqual([forced.compacted, forced.history === history], [false, true])
  const stop = new AbortController()
  const stopping = scripted(() => {
    stop.abort()
    return new Error('aborted')
  })
  let failures = 0
  const stopped = await compactHistory(history, stopping.model, {
    thresholdTokens: 10,
    signal: stop.signal,
    onSummaryFailed: () => (failures += 1),
  })
  assert.equal(stopped.history, history)
  assert.equal(failures, 0, 'a stop is no failure of the summariser')
  const step = [{ step: { id: 's1', description: 'd', expectedOutcome: 'e' }, summary: 'r' }]
  const trace = await summarizeTrace(step as IStepResult[], undefined, stopping.model, {
    render: () => 'r',
    offset: 0,
    signal: stop.signal,
    fallbackRoomTokens: 500,
  })
  assert.equal(trace, undefined)
  assert.equal(stopping.calls.length, 1, 'a stop is not tried again')
  const small = turns(6, 4)
  const grows = await compactHistory(small, m.model, { thresholdTokens: 1, keepRecentTurns: 2 })
  assert.equal(grows.history, small)
})

test('compactHistory: a refused call is not made again, one out of time neither', async () => {
  const refused = scripted(() => {
    const err = new Error('refused')
    err.name = 'ModelCallRefusedError'
    return err
  })
  const r = await compactHistory(turns(), refused.model, { thresholdTokens: 10 })
  assert.equal(r.fallback, true)
  assert.equal(refused.calls.length, 1)
  assert.ok(ModelCallRefusedError, 'the name the check reads is the class of sharedLimits')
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
  const late = await compactHistory(turns(), slow, { thresholdTokens: 10, timeoutMs: 20 })
  assert.equal(late.fallback, true)
  assert.equal(calls, 1)
})

test('summarizeTrace: shortened without a summary only when there is room to say', async () => {
  const steps = [1, 2, 3].map((n) => ({
    step: { id: `s${n}`, description: `write out/${n}.md`, expectedOutcome: 'e' },
    summary: `result ${n}`,
    toolCalls: [],
    durationMs: 1,
    blocked: false,
  })) as IStepResult[]
  const render = (s: IStepResult[], offset: number) =>
    s.map((x, i) => `Step ${offset + i + 1}: ${x.step.description}`).join('\n')
  const opts = { render, offset: 2 }
  const m = scripted()
  assert.equal(await summarizeTrace(steps, undefined, m.model, opts), undefined)
  const r = await summarizeTrace(steps, 'earlier: found W', m.model, {
    ...opts,
    fallbackRoomTokens: 500,
  })
  assert.equal(r?.fallback, true)
  assert.match(r!.summary, /Before these: earlier: found W/)
  assert.match(r!.summary, /out\/1\.md/)
  assert.match(r!.summary, /Step 5: write out\/3\.md$/)
})

// ── what a summary call is sent ─────────────────────────────────────────────

const GEMINI = { provider: 'google.generative-ai', modelId: 'gemini-2.5-flash' }

// An agent over a model object, with nothing but what a test adds.
const bare = (model: IAgentConfig['model'], extra: Partial<IAgentConfig> = {}): IAgentConfig => ({
  clientName: 'compaction-fallback-test',
  model,
  mcpServers: {},
  maxIterations: 6,
  maxStepsPerTask: 6,
  logLevel: 'none',
  ...extra,
})

const sent = async (
  as: { provider?: string; modelId?: string },
  extra: Partial<IAgentConfig> = {},
) => {
  const m = scripted(() => 'the summary', as)
  const agent = await createAgent(bare(m.model, extra))
  try {
    await agent.compact({ history: turns(), force: true })
  } finally {
    await agent.close()
  }
  return [m.calls[0].maxOutputTokens, m.calls[0].reasoning]
}

test('on the wire: no thinking and no default cap for a model that reasons', async () => {
  assert.deepEqual(await sent({}), [1_024, undefined])
  assert.deepEqual(await sent(GEMINI), [undefined, 'none'])
  // OpenAI refuses the word for a model that does not reason.
  assert.deepEqual(await sent({ provider: 'openai.chat', modelId: 'gpt-4o-mini' }), [
    1_024,
    undefined,
  ])
  assert.deepEqual(await sent({ provider: 'srv.chat', modelId: 'gpt-oss-20b' }), [
    undefined,
    undefined,
  ])
  // The host's own cap stays, for any model.
  assert.deepEqual(await sent(GEMINI, { compaction: { summaryMaxTokens: 700 } }), [700, 'none'])
  assert.deepEqual(await sent(GEMINI, { limits: { perCall: { compaction: 900 } } }), [900, 'none'])
  assert.deepEqual(await sent({}, { limits: { perCall: { compaction: 900 } } }), [900, undefined])
  // A perCall above the default leaves a model that does not reason at the default.
  assert.deepEqual(await sent({}, { limits: { perCall: { compaction: 4_000 } } }), [
    1_024,
    undefined,
  ])
  // limits.perCall under compaction.summaryMaxTokens wins, as for a stage; 0 lifts it.
  const own = (compaction: number) => ({
    compaction: { summaryMaxTokens: 700 },
    limits: { perCall: { compaction } },
  })
  assert.deepEqual(await sent({}, own(300)), [300, undefined])
  assert.deepEqual(await sent({}, own(0)), [undefined, undefined])
  // 0 = no cap, as for a stage.
  assert.deepEqual(await sent({}, { limits: { perCall: { compaction: 0 } } }), [
    undefined,
    undefined,
  ])
  assert.deepEqual(await sent(GEMINI, { limits: { whenThinking: 'ceiling' } }), [16_000, 'none'])
})

test('compactHistory on its own: a model that reasons by its id; a given cap stays', async () => {
  const gemini = scripted(() => 'S', GEMINI)
  await compactHistory(turns(), gemini.model, { force: true })
  assert.deepEqual(gemini.calls, [{ maxOutputTokens: undefined, reasoning: 'none' }])
  const plain = scripted(() => 'S')
  await compactHistory(turns(), plain.model, { force: true, summaryMaxTokens: 4_000 })
  assert.equal(plain.calls[0].maxOutputTokens, 4_000)
})

// ── the run ─────────────────────────────────────────────────────────────────

test('a run without a summary: the session stays whole, and the next run summarises the original', async () => {
  const store = new MemoryStore()
  const seed = turns(8, 3_000)
  for (const t of seed) await store.append('default', t)
  let down = true
  await withLlm(
    (req) => {
      const stage = stageOf(req)
      if (stage === 'compact-history') {
        return down ? { status: 500, text: 'down' } : { text: 'the summary' }
      }
      if (stage === 'planner') return { text: planJson([{ id: 's1' }]) }
      return { text: 'Done.' }
    },
    async ({ llm, open }) => {
      const agent = await open(
        config(llm.baseURL, { memory: store, compaction: { contextWindowTokens: 12_000 } }),
      )
      const events: AgentEvent[] = []
      await agent.run({ input: 'hello', onEvent: (e) => events.push(e) })
      assert.deepEqual(
        events.flatMap((e) => (e.type === 'context.compacted' ? [[e.scope, e.fallback]] : [])),
        [['history', true]],
      )
      const summaries = () => llm.requests.filter((q) => stageOf(q) === 'compact-history')
      assert.equal(summaries().length, 2, 'the call and its retry, none after the run')
      const kept = await store.load('default')
      assert.deepEqual(
        kept.slice(0, seed.length).map((t) => t.content),
        seed.map((t) => t.content),
      )
      assert.doesNotMatch(JSON.stringify(kept), /shortened without a summary/)
      down = false
      await agent.run({ input: 'hello again' })
      const asked = JSON.stringify(summaries()[2].messages)
      assert.match(asked, /message 2 x{3000}/, 'the original turns, not a shortened copy')
      assert.doesNotMatch(asked, /shortened without a summary/)
      const after = await store.load('default')
      assert.match(after[0].content, /the summary/)
      assert.ok(after.length < kept.length)
    },
  )
})

test('a history of the caller without a summary: the run sends it shortened, and returns none', async () => {
  const history = turns(8, 3_000)
  await withLlm(
    (req) => {
      const stage = stageOf(req)
      if (stage === 'compact-history') return { status: 500, text: 'down' }
      if (stage === 'planner') return { text: planJson([{ id: 's1' }]) }
      return { text: 'Done.' }
    },
    async ({ llm, open }) => {
      const agent = await open(config(llm.baseURL, { compaction: { contextWindowTokens: 12_000 } }))
      const r = await agent.run({ input: 'hello', history })
      assert.equal(r.compactedHistory, undefined)
      const planner = llm.requests.find((q) => stageOf(q) === 'planner')!
      assert.match(JSON.stringify(planner.messages), /shortened without a summary/)
    },
  )
})

test('agent.compact(): without a summary nothing was compacted, forced or not', async () => {
  let asked = 0
  await withLlm(
    () => {
      asked += 1
      return { status: 500, text: 'down' }
    },
    async ({ llm, open }) => {
      const store = new MemoryStore()
      for (const t of turns(8, 3_000)) await store.append('default', t)
      const agent = await open(
        config(llm.baseURL, { memory: store, compaction: { contextWindowTokens: 10_000 } }),
      )
      const history = turns(8, 3_000)
      for (const force of [true, false]) {
        const r = await agent.compact({ history, force })
        assert.deepEqual([r.compacted, r.history], [false, history])
        const session = await agent.compact({ force })
        assert.equal(session.compacted, false)
      }
      assert.equal(asked, 8)
      assert.equal((await store.load('default')).length, 8)
    },
  )
})

// ── room for the answer ─────────────────────────────────────────────────────

const at = (window: number, c: Partial<IAgentConfig> = {}) =>
  compactionThresholdTokens({
    ...c,
    compaction: { contextWindowTokens: window, ...c.compaction },
  } as IAgentConfig)

test('compactionThresholdTokens: the share of the window, lower where no answer would fit', () => {
  const windows = [8_192, 16_384, 32_768, 128_000, 200_000, 1_000_000]
  // Default caps, no thinking: only the 8k window moves (its executor may write 2 048).
  assert.deepEqual(
    windows.map((w) => at(w)),
    [6_144, 13_926, 27_852, 108_800, 170_000, 850_000],
  )
  assert.deepEqual(
    windows.map((w) => at(w, { thinking: 'medium' })),
    [4_096, 8_192, 22_528, 108_800, 170_000, 850_000],
  )
  assert.deepEqual(
    windows.map((w) => at(w, { thinking: 'max' })),
    [4_096, 8_192, 16_384, 87_232, 154_732, 850_000],
  )
  // A cap the host set is what the next call may write.
  assert.equal(at(16_384, { limits: { perCall: { synthesizer: 6_000 } } }), 10_384)
  assert.equal(at(4_096), 2_048)
  assert.equal(at(32_768, { thinking: { level: 'high', budgetTokens: 2_000 } }), 27_852)
  assert.equal(at(16_384, { thinking: 'none' }), 13_926)
  assert.equal(at(16_384, { stageThinking: { synthesizer: 'high' } }), 8_192)
  // A ceiling holds the thoughts already.
  assert.equal(at(128_000, { thinking: 'max', limits: { whenThinking: 'ceiling' } }), 96_000)
  // thresholdTokens as the host set it, whatever the room.
  assert.equal(at(8_192, { thinking: 'max', compaction: { thresholdTokens: 7_000 } }), 7_000)
  assert.equal(at(32_768, { compaction: { thresholdRatio: 0.5 } }), 16_384)
})

test('the agent shows the threshold its runs use, and it follows a model that reasons', async () => {
  for (const [as, threshold] of [
    [{}, 6_144],
    [GEMINI, 4_096],
  ] as const) {
    const model = scripted(() => 'x', as).model
    const agent = await createAgent(bare(model, { compaction: { contextWindowTokens: 8_192 } }))
    assert.equal(agent.compactionThresholdTokens, threshold)
    await agent.close()
  }
})

// ── every place a run compacts ──────────────────────────────────────────────

// One run of a scripted endpoint: what was compacted, and how often the summariser was asked.
const run = async (o: {
  down?: boolean
  steps?: number
  stepText?: string
  answer?: string
  history?: IConversationTurn[]
  store?: MemoryStore
  extra?: Partial<IAgentConfig>
  thinking?: 'high'
}) => {
  let summaries = 0
  let scopes: [string, boolean][] = []
  const calls: { stage: string; user: string }[] = []
  const steps = Array.from({ length: o.steps ?? 1 }, (_, i) => ({ id: `s${i + 1}` }))
  await withLlm(
    (req) => {
      const stage = stageOf(req)
      calls.push({ stage, user: userOf(req) })
      if (stage.startsWith('compact-')) {
        summaries += 1
        return o.down ? { status: 500, text: 'down' } : { text: 'the summary' }
      }
      if (stage === 'planner') return { text: planJson(steps) }
      if (stage === 'replanner') return { text: '{"mode":"continue","reason":"on"}' }
      if (stage === 'executor') return { text: o.stepText ?? 'ok' }
      return { text: o.answer ?? 'Done.' }
    },
    async ({ llm, open }) => {
      const agent = await open(
        config(llm.baseURL, {
          compaction: { contextWindowTokens: 8_192, keepRecentSteps: 1 },
          ...(o.store ? { memory: o.store } : {}),
          ...o.extra,
        }),
      )
      const events: AgentEvent[] = []
      await agent.run({
        input: 'hello',
        ...(o.history ? { history: o.history } : {}),
        ...(o.thinking ? { thinking: o.thinking } : {}),
        onEvent: (e) => events.push(e),
      })
      scopes = events.flatMap((e) =>
        e.type === 'context.compacted' ? [[e.scope, e.fallback === true] as [string, boolean]] : [],
      )
    },
  )
  return { summaries, scopes, calls }
}

const stored = async (history: IConversationTurn[]): Promise<MemoryStore> => {
  const store = new MemoryStore()
  for (const t of history) await store.append('default', t)
  return store
}

test('the trace: one attempt a run, then shortened without the model, for the calls alone', async () => {
  const snapshots: IRunSnapshot[] = []
  const questions: string[] = []
  const r = await run({
    down: true,
    steps: 6,
    stepText: 'y'.repeat(2_000),
    extra: {
      systemPrompt: 'p'.repeat(12_000),
      replanAfter: 'always',
      // Never sure, so that the replanner is asked too.
      decisionModel: {
        decide: async (q) => {
          questions.push(JSON.stringify(q))
          return { choice: 'continue', confidence: 0 }
        },
      },
      persistence: {
        onStepComplete: (s) => void snapshots.push(structuredClone(s)),
        onRunComplete: (s) => void snapshots.push(structuredClone(s)),
      },
    },
  })
  assert.equal(r.summaries, 2, 'the first failed fold, and its retry')
  assert.ok(r.scopes.length >= 2, String(r.scopes.length))
  assert.ok(r.scopes.every(([scope, fallback]) => scope === 'trace' && fallback))
  // The later steps, what is asked about them and the answer are sent the shortened trace...
  const sent = (stage: string) => r.calls.filter((c) => c.stage === stage).map((c) => c.user)
  for (const stage of ['executor', 'replanner', 'synthesizer']) {
    assert.ok(sent(stage).at(-1)?.includes(FALLBACK_SUMMARY_NOTE), stage)
  }
  assert.ok(questions.at(-1)?.includes(FALLBACK_SUMMARY_NOTE), 'the decision model')
  // ...and the run's checkpoint keeps the steps as they were, with no summary of them.
  const last = snapshots.at(-1)!
  assert.equal(last.trace.length, 6)
  assert.equal(last.traceSummary, undefined)
  assert.equal(last.traceSummaryUpTo, undefined)
})

test('no paid call that cannot help: a large fixed prompt in a small window, as without a reserve', async () => {
  // 8k window, ~3 500 tokens of fixed prompt, medium thinking, 8 steps: what a fold of the trace
  // keeps is more than the room for the answer leaves, so the share of the window decides.
  const r = await run({
    steps: 8,
    stepText: 'word '.repeat(120),
    extra: {
      systemPrompt: 'p'.repeat(5_000),
      thinking: 'medium',
      maxIterations: 8,
      maxStepsPerTask: 8,
      compaction: { contextWindowTokens: 8_192 },
    },
  })
  assert.equal(r.summaries, 0)
})

test('no paid call that cannot help: a trace with no room for its summary and new steps', async () => {
  // ~3 600 tokens of fixed prompt: the newest step fits under the 4 096 that the room for the
  // answer leaves, a summary and as many new steps beside it do not.
  const r = await run({
    steps: 6,
    stepText: 'y'.repeat(300),
    thinking: 'high',
    extra: {
      systemPrompt: 'p'.repeat(5_250),
      compaction: { contextWindowTokens: 8_192, keepRecentSteps: 1, summaryMaxTokens: 200 },
    },
  })
  assert.equal(r.summaries, 0)
})

test('no paid call that cannot help: recent turns that fill the room, or too little to fold', async () => {
  // What a run of high thinking in an 8k window asks of its history before the plan.
  const beforePlan = async (history: IConversationTurn[]) =>
    (await run({ history, thinking: 'high' })).summaries > 0
  // The four recent turns and the fixed prompt are over the threshold on their own.
  assert.equal(await beforePlan(turns(6, 1_900)), false)
  // ...and here what could be folded is less than a summary may take.
  assert.equal(await beforePlan([...turns(2, 800), ...turns(4, 1_400)]), false)
  assert.equal(await beforePlan(turns(8, 1_300)), true, 'a fold that gets under is made')
  // A compaction by hand that is not forced judges the same way, the history alone.
  const byHand = async (history: IConversationTurn[]) => {
    const m = scripted(() => 'the summary')
    const agent = await createAgent(
      bare(m.model, { compaction: { contextWindowTokens: 8_192 }, thinking: 'high' }),
    )
    const r = await agent.compact({ history })
    await agent.close()
    assert.equal(m.calls.length > 0, r.compacted)
    return r.compacted
  }
  assert.equal(await byHand([...turns(2, 200), ...turns(4, 2_600)]), false)
  assert.equal(await byHand(turns(8, 1_300)), true)
})

test('after the run: without a summary the stored session is left whole, and not asked again', async () => {
  const store = await stored(turns(8, 3_000))
  const r = await run({
    down: true,
    store,
    answer: 'z'.repeat(20_000),
    extra: { compaction: { contextWindowTokens: 12_000 } },
  })
  assert.equal(r.summaries, 2, 'both before planning, none after the run')
  assert.deepEqual(r.scopes, [['history', true]])
  assert.equal((await store.load('default')).length, 10)
})

test('after the run: a summariser that fails there leaves the session whole', async () => {
  const store = await stored(turns(8, 1_000))
  const r = await run({ down: true, store, answer: 'z'.repeat(20_000) })
  assert.equal(r.summaries, 2, 'the call and its retry, both after the run')
  assert.deepEqual(r.scopes, [])
  assert.equal((await store.load('default')).length, 10)
})

test("the room for the answer: the run's own thinking and the trace, nothing after the run", async () => {
  // IAgentRunOptions.thinking alone lowers the threshold.
  const history = turns(8, 1_000)
  assert.deepEqual((await run({ history })).scopes, [])
  assert.deepEqual((await run({ history, thinking: 'high' })).scopes[0], ['history', false])
  // The trace, folded only because room is kept for the answer: ~2 000 tokens of system prompt.
  // (A small summary cap: a fold must have room to get under.)
  const steps = {
    steps: 6,
    stepText: 'y'.repeat(500),
    extra: {
      systemPrompt: 'p'.repeat(4_500),
      compaction: { contextWindowTokens: 8_192, keepRecentSteps: 1, summaryMaxTokens: 100 },
    },
  }
  assert.deepEqual((await run(steps)).scopes, [])
  assert.deepEqual((await run({ ...steps, thinking: 'high' })).scopes[0], ['trace', false])
  // After the run nothing is sent: the room for the answer is the next run's to keep, at its
  // start, with its own thinking.
  const store = await stored(turns(8, 500))
  const after = await run({ answer: 'z'.repeat(3_000), store, thinking: 'high' })
  assert.deepEqual(after.scopes, [])
  assert.equal(after.summaries, 0)
})

test('agent.compact() unforced compacts at the same threshold as a run', async () => {
  const history = turns(8, 1_300)
  const m = scripted(() => 'the summary')
  const compacted = async (thinking?: 'high') => {
    const agent = await createAgent(
      bare(m.model, {
        compaction: { contextWindowTokens: 8_192 },
        ...(thinking ? { thinking } : {}),
      }),
    )
    const r = await agent.compact({ history })
    await agent.close()
    return r.compacted
  }
  assert.equal(await compacted(), false)
  assert.equal(await compacted('high'), true)
})

test("the summaries' model seen to think as the synthesizer gets no cap", async () => {
  const caps = async (own: boolean) => {
    const summaries: (number | undefined)[] = []
    const model = (id: string) =>
      new MockLanguageModelV4({
        modelId: id,
        doGenerate: async (o: Sent & { prompt: { role: string; content: unknown }[] }) => {
          const system = JSON.stringify(o.prompt[0])
          const summary = system.includes('You compress')
          if (summary) summaries.push(o.maxOutputTokens)
          const text = system.includes('You are the Planner') ? planJson([{ id: 's1' }]) : 'Done.'
          return {
            content: [{ type: 'text', text }],
            finishReason: { unified: 'stop', raw: undefined },
            usage: summary ? usage(5, 0) : usage(20, 10),
            warnings: [],
          }
        },
        doStream: async () => {
          const stream = new ReadableStream({
            start: (c) => {
              c.enqueue({ type: 'text-start', id: 't' })
              c.enqueue({ type: 'text-delta', id: 't', delta: 'Done.' })
              c.enqueue({ type: 'text-end', id: 't' })
              c.enqueue({
                type: 'finish',
                finishReason: { unified: 'stop', raw: undefined },
                usage: usage(20, 10),
              })
              c.close()
            },
          })
          return { stream }
        },
      } as never)
    const agent = await createAgent(
      bare(model('the-model'), {
        compaction: {
          contextWindowTokens: 10_000,
          thresholdTokens: 8_500,
          ...(own ? { model: model('another') } : {}),
        },
      }),
    )
    await agent.run({ input: 'hello' })
    await agent.compact({ history: turns(), force: true })
    await agent.close()
    return summaries
  }
  assert.deepEqual(await caps(false), [undefined])
  assert.deepEqual(await caps(true), [1_024], 'another model: the synthesizer says nothing of it')
})

test('a model seen to think on a summary call is not capped again', async () => {
  const caps: (number | undefined)[] = []
  const model = new MockLanguageModelV4({
    modelId: 'unknown-thinker',
    doGenerate: async (o: Sent) => {
      caps.push(o.maxOutputTokens)
      const cap = o.maxOutputTokens
      return {
        content: cap === undefined ? [{ type: 'text', text: 'the summary' }] : [],
        finishReason: { unified: cap === undefined ? 'stop' : 'length', raw: undefined },
        usage: cap === undefined ? usage(5, 0) : usage(cap, cap),
        warnings: [],
      }
    },
  } as never)
  const agent = await createAgent(bare(model))
  await agent.compact({ history: turns(), force: true })
  await agent.compact({ history: turns(), force: true })
  await agent.close()
  assert.deepEqual(caps, [1_024, undefined, undefined])
})

test('a shortened trace that saves nothing is not applied', async () => {
  const r = await run({ down: true, steps: 6, extra: { systemPrompt: 'p'.repeat(20_000) } })
  assert.equal(r.summaries, 2)
  assert.deepEqual(r.scopes, [])
})

test('agent.compact() without a summary announces nothing', async () => {
  const events: AgentEvent[] = []
  const agent = await createAgent(
    bare(scripted().model, { compaction: { contextWindowTokens: 8_192 } }),
    (e) => events.push(e),
  )
  const r = await agent.compact({ history: turns(8, 3_000) })
  await agent.close()
  assert.equal(r.compacted, false)
  assert.deepEqual(
    events.filter((e) => e.type === 'context.compacted'),
    [],
  )
})
