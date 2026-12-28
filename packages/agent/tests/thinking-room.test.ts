import assert from 'node:assert/strict'
import test from 'node:test'
import { tool } from 'ai'
import { z } from 'zod'
import { outputCapNotice, stageOutputCap } from '../src/call-options.ts'
import {
  CUT_STEP_NOTE,
  markReadOnly,
  type IAgentConfig,
  type IJournalEntry,
  type IPersistence,
  type IRunSnapshot,
} from '../src/index.ts'
import { collect, config, ofType, planJson, stageOf, withLlm } from './helpers/loop.ts'
import {
  hasToolResult,
  type IChatRequest,
  type IScriptedReply,
  type Script,
} from './helpers/openai-server.ts'

// A thinking model on a person's own OpenAI-compatible server gets room to answer - the browser
// sibling's rules. Such a server answers with its reasoning as text (`reasoning_content`) and
// often counts no reasoning tokens. Over real sockets against the scripted endpoint; a 4096-token
// window makes the default caps planner 512, executor 2048, replanner 256, synthesizer 1024.

const CUT: IScriptedReply = { text: '', cutOff: true }
const THOUGHT: IScriptedReply = { ...CUT, reasoning: 'Thinking Process: first, the request…' }

const capOf = (req: IChatRequest): number | undefined => req.max_tokens ?? req.max_completion_tokens
const capsOf = (requests: IChatRequest[], stage: string) =>
  requests.filter((r) => stageOf(r) === stage).map(capOf)

const small = (baseURL: string, extra: Partial<IAgentConfig> = {}): IAgentConfig =>
  config(baseURL, { compaction: { contextWindowTokens: 4096 }, llmMaxRetries: 0, ...extra })

const usual: Script = (req) => {
  switch (stageOf(req)) {
    case 'planner':
      return { text: planJson([{ id: 's1' }]) }
    case 'replanner':
      return { text: JSON.stringify({ mode: 'continue', reason: 'on track' }) }
    case 'synthesizer':
      return { text: 'Done.' }
    default:
      return { text: 'Stepped.' }
  }
}

// `reply` while the call of `stage` carries `cap`, else the usual answer.
const cutAt =
  (stage: string, cap: number, reply: IScriptedReply): Script =>
  (req) =>
    stageOf(req) === stage && capOf(req) === cap ? reply : usual(req)

// ── a plan and a decision ────────────────────────────────────────────────────────────────────────

for (const [name, reply] of [
  ['its reasoning came back as text', THOUGHT],
  ['nothing at all came back', CUT],
] as const) {
  test(`a plan cut off with no reasoning tokens counted is made again: ${name}`, async () => {
    await withLlm(cutAt('planner', 512, reply), async ({ llm, open }) => {
      const agent = await open(small(llm.baseURL))
      const { events, onEvent } = collect()
      assert.equal((await agent.run({ input: 'hello', onEvent })).text, 'Done.')
      assert.deepEqual(capsOf(llm.requests, 'planner'), [512, undefined])
      assert.equal(ofType(events, 'retry').length, 1)
    })
  })
}

for (const [name, reply] of [
  ['partial JSON, the reasoning as text', { text: '{"mode":"con', reasoning: 'Hmm.' }],
  ['nothing at all', { text: '' }],
] as const) {
  test(`a replan (not streamed) cut off with no reasoning tokens counted is made again: ${name}`, async () => {
    const script: Script = (req) => {
      // Two steps, so the replanner is asked after the first.
      if (stageOf(req) === 'planner') return { text: planJson([{ id: 's1' }, { id: 's2' }]) }
      if (stageOf(req) === 'replanner' && capOf(req) === 256) return { ...reply, cutOff: true }
      return usual(req)
    }
    await withLlm(script, async ({ llm, open }) => {
      const agent = await open(small(llm.baseURL, { replanAfter: 'always' }))
      const { events, onEvent } = collect()
      await agent.run({ input: 'hello', onEvent })
      assert.deepEqual(capsOf(llm.requests, 'replanner'), [256, undefined])
      assert.equal(ofType(events, 'error').length, 0)
    })
  })
}

// ── a step ───────────────────────────────────────────────────────────────────────────────────────

test('a step cut off before it wrote anything is made once more without the default cap', async () => {
  const script: Script = (req) =>
    stageOf(req) === 'executor' && capOf(req) !== undefined ? THOUGHT : usual(req)
  await withLlm(script, async ({ llm, open }) => {
    const agent = await open(small(llm.baseURL, { planning: false, synthesize: 'auto' }))
    const { events, onEvent } = collect()
    const result = await agent.run({ input: 'What can you do?', onEvent })
    assert.equal(result.text, 'Stepped.')
    assert.deepEqual(capsOf(llm.requests, 'executor'), [2048, undefined])
    const retries = ofType(events, 'retry')
    assert.equal(retries.length, 1)
    assert.equal(retries[0].phase, 'execute')
    assert.match(retries[0].error, /before it wrote anything: repeating the step without/)
    assert.equal(result.trace[0].blocked, false)
    // Both calls are paid for.
    assert.equal(result.usage.inputTokens, 20)
    // The stage stays uncapped for this agent: the next run is one call.
    assert.equal((await agent.run({ input: 'And?' })).text, 'Stepped.')
    assert.deepEqual(capsOf(llm.requests, 'executor'), [2048, undefined, undefined])
  })
})

for (const [name, extra, calls, message] of [
  ['the default cap', {}, 2, /^\[executor\] the model's output was cut off/],
  [
    'a cap the host set (not repeated)',
    { limits: { perCall: { executor: 64 } } },
    1,
    /^\[executor\] .*cut off at limits\.perCall\.executor \(64 tokens\)/,
  ],
] as const) {
  for (const synthesize of ['auto', false, true] as const) {
    test(`every step cut off with nothing said fails the run with the cap notice: ${name}, synthesize ${synthesize}`, async () => {
      const script: Script = (req) => (stageOf(req) === 'executor' ? CUT : usual(req))
      await withLlm(script, async ({ llm, open }) => {
        const agent = await open(small(llm.baseURL, { planning: false, synthesize, ...extra }))
        const { events, onEvent } = collect()
        await assert.rejects(agent.run({ input: 'What can you do?', onEvent }), (err: Error) => {
          assert.match(err.message, message)
          assert.doesNotMatch(err.message, /Step produced no output|check what is really there/)
          return true
        })
        assert.equal(ofType(events, 'final').length, 0)
        assert.equal(ofType(events, 'error').length, 1)
        assert.equal(capsOf(llm.requests, 'executor').length, calls)
        assert.deepEqual(capsOf(llm.requests, 'synthesizer'), [])
      })
    })
  }
}

test('a step cut off after a tool call is not repeated, and the run still answers', async () => {
  let written = 0
  const tools = {
    lookup: markReadOnly(
      tool({
        description: 'Look something up',
        inputSchema: z.object({}),
        execute: async () => {
          written++
          return 'found'
        },
      }),
    ),
  }
  const script: Script = (req) => {
    if (stageOf(req) !== 'executor') return usual(req)
    return hasToolResult(req) ? CUT : { toolCalls: [{ name: 'lookup', args: {} }] }
  }
  await withLlm(script, async ({ llm, open }) => {
    const agent = await open(small(llm.baseURL, { planning: false, synthesize: 'auto', tools }))
    const result = await agent.run({ input: 'Look it up' })
    assert.equal(written, 1)
    assert.equal(capsOf(llm.requests, 'executor').length, 2)
    assert.equal(result.text, 'Done.')
  })
})

test('the note of a cut step is for the model, never part of the answer', async () => {
  const script: Script = (req) =>
    stageOf(req) === 'executor' ? { text: 'Once upon a time', cutOff: true } : usual(req)
  await withLlm(script, async ({ llm, open }) => {
    const agent = await open(small(llm.baseURL, { planning: false, synthesize: false }))
    const result = await agent.run({ input: 'A story' })
    assert.equal(result.text, 'Once upon a time')
    assert.ok(result.trace[0].summary.endsWith(CUT_STEP_NOTE))
  })
})

// ── the answer ───────────────────────────────────────────────────────────────────────────────────

test('an answer cut off before a word of it was shown is made again without the cap', async () => {
  await withLlm(cutAt('synthesizer', 1024, THOUGHT), async ({ llm, open }) => {
    const agent = await open(small(llm.baseURL))
    const { events, onEvent } = collect()
    assert.equal((await agent.run({ input: 'hello', onEvent })).text, 'Done.')
    assert.deepEqual(capsOf(llm.requests, 'synthesizer'), [1024, undefined])
    assert.equal(ofType(events, 'retry')[0]?.phase, 'synthesize')
  })
})

test('an answer partly shown is not repeated', async () => {
  const half: IScriptedReply = { text: 'Half of the ans', cutOff: true, reasoning: 'Hmm.' }
  await withLlm(cutAt('synthesizer', 1024, half), async ({ llm, open }) => {
    const agent = await open(small(llm.baseURL))
    assert.equal((await agent.run({ input: 'hello' })).text, 'Half of the ans')
    assert.deepEqual(capsOf(llm.requests, 'synthesizer'), [1024])
  })
})

// ── limits.whenThinking: a server whose own default limit is small ───────────────────────────────

test("limits.whenThinking 'ceiling': a stage that thinks gets the stage's largest default cap", () => {
  const base: IAgentConfig = { ...config('http://127.0.0.1:1/v1'), thinking: 'high' }
  // The default: nothing is sent, the provider's own limit applies.
  assert.deepEqual(stageOutputCap(base, 'planner'), { derived: false })
  const own: IAgentConfig = { ...base, limits: { whenThinking: 'ceiling' } }
  assert.deepEqual(stageOutputCap(own, 'planner'), { tokens: 4000, derived: false, thinking: true })
  // The window is not known: never more than half of a modest one.
  assert.equal(stageOutputCap(own, 'executor').tokens, 16_384)
  const wide: IAgentConfig = { ...own, compaction: { contextWindowTokens: 128_000 } }
  assert.equal(stageOutputCap(wide, 'executor').tokens, 32_000)
  assert.equal(stageOutputCap(own, 'replanner').tokens, 2000)
  assert.equal(stageOutputCap(own, 'synthesizer').tokens, 16_000)
  // Never more than half the window: a server refuses a request that cannot fit.
  const narrow: IAgentConfig = { ...own, compaction: { contextWindowTokens: 8192 } }
  assert.equal(stageOutputCap(narrow, 'executor').tokens, 4096)
  assert.equal(stageOutputCap(narrow, 'planner').tokens, 4000)
  assert.match(
    outputCapNotice(own, 'planner', 'length') ?? '',
    /cut off at 4000 tokens, the cap for a stage that thinks \(limits\.whenThinking\)/,
  )
  // What the host set still wins, and a stage that does not think keeps its share.
  const set: IAgentConfig = { ...own, limits: { ...own.limits, perCall: { planner: 700 } } }
  assert.deepEqual(stageOutputCap(set, 'planner'), { tokens: 700, derived: false })
  const plain: IAgentConfig = { ...own, thinking: undefined }
  assert.deepEqual(stageOutputCap(plain, 'planner'), { tokens: 2000, derived: true })
})

test("limits.whenThinking 'ceiling': a plan cut off on such a server is made again with the ceiling", async () => {
  await withLlm(cutAt('planner', 512, CUT), async ({ llm, open }) => {
    const agent = await open(small(llm.baseURL, { limits: { whenThinking: 'ceiling' } }))
    assert.equal((await agent.run({ input: 'hello' })).text, 'Done.')
    assert.deepEqual(capsOf(llm.requests, 'planner'), [512, 2048])
  })
})

// ── persistence.journal: a repeated step replays as it was made ──────────────────────────────────

test('a step made again and then parked resumes from the journal, in the same agent', async () => {
  const saved = new Map<string, IRunSnapshot>()
  const journal = new Map<string, IJournalEntry[]>()
  const keep = (s: IRunSnapshot): void => {
    saved.set(s.runId, JSON.parse(JSON.stringify(s)) as IRunSnapshot)
  }
  const persistence: IPersistence = {
    onRunStart: keep,
    onStepComplete: keep,
    onRunResume: keep,
    onRunPark: keep,
    onRunComplete: keep,
    loadRun: (runId) => structuredClone(saved.get(runId) ?? null),
    journal: {
      append: (runId, entry) => {
        journal.set(runId, [
          ...(journal.get(runId) ?? []),
          JSON.parse(JSON.stringify(entry)) as IJournalEntry,
        ])
      },
      load: (runId) => structuredClone(journal.get(runId) ?? []),
    },
  }
  let sent = 0
  const tools = {
    send: tool({
      description: 'Send it',
      inputSchema: z.object({}),
      execute: async () => {
        sent++
        return 'sent'
      },
    }),
  }
  // Under the default cap the model reasons it all away; without it, it calls the tool.
  const script: Script = (req) => {
    if (stageOf(req) !== 'executor') return usual(req)
    if (capOf(req) !== undefined) return THOUGHT
    return hasToolResult(req) ? { text: 'Sent.' } : { toolCalls: [{ name: 'send', args: {} }] }
  }
  await withLlm(script, async ({ llm, open }) => {
    let parked = false
    const agent = await open(
      small(llm.baseURL, {
        planning: false,
        synthesize: 'auto',
        persistence,
        tools,
        toolApproval: {
          mode: 'ask-writes',
          onRequest: () => {
            if (parked) return true
            parked = true
            return { park: true }
          },
        },
      }),
    )
    const first = await agent.run({ input: 'send it' })
    const item = first.parked?.items[0]?.id as string
    assert.ok(item)
    const asked = llm.requests.length
    const [runId] = [...saved.keys()]
    const result = await agent.run({
      input: '',
      resumeFromRunId: runId,
      answers: { [item]: true },
    })
    assert.equal(result.text, 'Sent.')
    assert.equal(sent, 1)
    // Both recorded calls of the step came from the journal; only the one after the tool is new.
    assert.equal(llm.requests.length, asked + 1)
  })
})
