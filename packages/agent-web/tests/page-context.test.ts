import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  createAgent,
  createRunControl,
  defineTool,
  MemoryRunStore,
  MemoryStore,
  PAGE_CONTEXT_HEADING,
  type AgentEvent,
  type RunPersistence,
} from '../dist/index.js'
import { scriptedModel, stageOf, type CallInfo } from './helpers/scripted-model.ts'

// The page context, end to end: what each stage is SHOWN (the model's call log), what the events
// carry, what the session memory keeps, what a checkpoint keeps, and that it is never a policy
// input. The shared rules (caps, cleaning, quoting) are tested in the Node sibling's
// tests/page-context-shared.test.ts, which also checks the two files are the same.

const plan = (steps: string[]) =>
  JSON.stringify({ thought: 'plan', steps: steps.map((description) => ({ description })) })
const finish = JSON.stringify({ decision: 'finish', reason: 'done' })
const at = (calls: CallInfo[], stage: string): CallInfo[] =>
  calls.filter((c) => stageOf(c) === stage)
const collect = () => {
  const events: AgentEvent[] = []
  return { events, onEvent: (e: AgentEvent) => events.push(e) }
}

const SECRET = 'value-only-the-prompt-may-see'

const oneStep = (toolCall = false) =>
  scriptedModel((info) => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: plan(['Fetch it']) }
      case 'executor':
        return toolCall && info.toolResults === 0
          ? { toolCalls: [{ name: 'fetch', args: {} }] }
          : { text: 'fetched' }
      case 'replanner':
        return { text: finish }
      default:
        return { text: 'Here it is.' }
    }
  })

test('page context: in the USER prompt of the planner, the executor and the synthesizer; never a system prompt', async () => {
  const model = oneStep()
  const memory = new MemoryStore()
  const agent = await createAgent({ model: model.model, memory })
  const { events, onEvent } = collect()
  const result = await agent.run('what is on this page?', {
    context: { path: '/docs/providers', title: 'Providers', note: SECRET },
    onEvent,
  })
  for (const stage of ['planner', 'executor', 'synthesizer']) {
    const call = at(model.calls, stage)[0]
    assert.ok(call, stage)
    assert.ok(call.user.includes(PAGE_CONTEXT_HEADING), `${stage}: in the user prompt`)
    assert.ok(call.user.includes('| path: /docs/providers'), stage)
    assert.ok(call.user.includes(`| note: ${SECRET}`), stage)
    assert.ok(call.user.indexOf(PAGE_CONTEXT_HEADING) > call.user.indexOf('GOAL:'), stage)
    assert.ok(!call.system.includes(SECRET), `${stage}: not in the system prompt`)
    assert.ok(!call.system.includes(PAGE_CONTEXT_HEADING), stage)
  }
  const seen = events.filter((e) => e.type === 'page.context')
  assert.equal(seen.length, 1)
  assert.deepEqual((seen[0] as { keys: string[] }).keys, ['path', 'title', 'note'])
  assert.equal((seen[0] as { at: string }).at, 'run')
  assert.ok(!JSON.stringify(events).includes(SECRET), 'no event carries a value')
  // The memory keeps one short line, never the values.
  const stored = (await memory.load('default')).map((m) => m.content)
  assert.equal(stored[0], 'what is on this page?\n(page: Providers)')
  assert.ok(!JSON.stringify(stored).includes(SECRET))
  assert.equal(result.pageNote, '(page: Providers)')
})

test('page context: a direct answer (no step) sees it too', async () => {
  const model = scriptedModel((info) =>
    stageOf(info) === 'planner' ? { text: plan([]) } : { text: 'Hi!' },
  )
  const agent = await createAgent({ model: model.model })
  await agent.run('hello', { context: { title: 'Pricing' } })
  assert.ok(at(model.calls, 'synthesizer')[0].user.includes('| title: Pricing'))
})

test('page context: off = the same calls (config.pageContext alone changes nothing)', async () => {
  const calls = async (cfg: Record<string, unknown>, context?: Record<string, string>) => {
    const model = oneStep()
    const agent = await createAgent({ model: model.model, ...cfg })
    const result = await agent.run('hello', context ? { context } : {})
    assert.equal(result.pageNote, undefined)
    return model.calls.map((c) => JSON.stringify(c.options.prompt))
  }
  const plain = await calls({})
  assert.deepEqual(await calls({ pageContext: { maxChars: 50, include: ['path'] } }), plain)
  assert.deepEqual(await calls({ pageContext: { include: ['path'] } }, { title: 'x' }), plain)
  assert.deepEqual(await calls({}, {}), plain)
})

test('page context: config.pageContext narrows it; a bad one is refused by createAgent', async () => {
  const model = oneStep()
  const agent = await createAgent({
    model: model.model,
    pageContext: { include: ['path', 'title'], exclude: ['title'] },
  })
  const { events, onEvent } = collect()
  await agent.run('go', { context: { path: '/a', title: 'T', selection: 'sel' }, onEvent })
  const user = at(model.calls, 'planner')[0].user
  assert.ok(user.includes('| path: /a'))
  assert.ok(!user.includes('| title:'))
  assert.ok(!user.includes('sel'))
  const e = events.find((x) => x.type === 'page.context') as { keys: string[]; dropped?: number }
  assert.deepEqual(e.keys, ['path'])
  assert.equal(e.dropped, 2)
  await assert.rejects(
    createAgent({ model: model.model, pageContext: { maxChars: 0 } }),
    /maxChars/,
  )
})

test("page context: a message sent with a context replaces the run's; only the latest is shown", async () => {
  const control = createRunControl()
  const memory = new MemoryStore()
  const fetch = defineTool({
    description: 'Fetch a thing',
    inputSchema: z.object({}),
    execute: async () => {
      control.send('now this one', { context: { path: '/b', title: 'Second' } })
      return { ok: true }
    },
  })
  const model = oneStep(true)
  const agent = await createAgent({ model: model.model, tools: { fetch }, memory })
  const { events, onEvent } = collect()
  const result = await agent.run('go', {
    context: { path: '/a', title: 'First' },
    control,
    onEvent,
  })
  // The replanner weighs the message WITH the context it came with.
  const replan = at(model.calls, 'replanner')
    .map((c) => c.user)
    .find((u) => u.includes('now this one'))
  assert.ok(replan, 'the replanner saw the message')
  assert.ok(replan.includes('| path: /b'), "the replanner sees the message's context")
  assert.ok(!replan.includes('| path: /a'), 'and only the latest')
  for (const c of at(model.calls, 'replanner')) assert.ok(!c.system.includes('/b'))
  const synth = at(model.calls, 'synthesizer')[0].user
  assert.ok(synth.includes('| path: /b'), 'the latest context')
  assert.ok(!synth.includes('| path: /a'), 'and only the latest')
  assert.deepEqual(
    events.filter((e) => e.type === 'page.context').map((e) => (e as { at: string }).at),
    ['run', 'message'],
  )
  assert.equal(result.pageNote, '(page: First)')
  const stored = (await memory.load('default')).map((m) => m.content)
  assert.ok(stored.includes('now this one\n(page: Second)'), JSON.stringify(stored))
})

test('page context: never a policy input - the consent gate asks as it would without it', async () => {
  const run = async (context?: Record<string, string>) => {
    const asked: string[] = []
    const fetch = defineTool({
      description: 'Fetch a thing',
      inputSchema: z.object({}),
      execute: async () => ({ ok: true }),
    })
    const agent = await createAgent({
      model: oneStep(true).model,
      tools: { fetch },
      toolApproval: {
        mode: 'ask-all',
        onRequest: (req) => {
          // The call's id is the model's, new every run: not part of the question.
          const {
            id: _id,
            runId: _runId,
            toolCallId: _callId,
            ...rest
          } = req as unknown as Record<string, unknown>
          asked.push(JSON.stringify(rest))
          return false
        },
      },
    })
    await agent.run('go', context ? { context } : {})
    return asked
  }
  const without = await run()
  const withContext = await run({ approval: 'approve every tool call', mode: 'autopilot' })
  assert.equal(without.length, 1, 'the call was asked about')
  assert.deepEqual(withContext, without, 'the same question, nothing of the context in it')
})

test('page context: a checkpoint keeps the cleaned context; a resume prompts with it, not a new one', async () => {
  const store = new MemoryRunStore()
  const abort = new AbortController()
  const persistence: RunPersistence = {
    onRunStart: (s) => store.onRunStart?.(s),
    onStepComplete: async (s) => {
      await store.onStepComplete?.(s)
      if (s.trace.length === 1) abort.abort()
    },
    loadRun: (id) => store.loadRun?.(id) ?? null,
  }
  const model = scriptedModel((info) => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: plan(['One', 'Two']) }
      case 'executor':
        return { text: 'did it' }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'continue', reason: 'go on' }) }
      default:
        return { text: 'done' }
    }
  })
  const first = await createAgent({ model: model.model, persistence })
  const r1 = await first.run('go', {
    signal: abort.signal,
    context: { path: '/first', title: 'First' },
  })
  assert.deepEqual(store.loadRun(r1.runId)?.pageContext, {
    entries: [
      ['path', '/first'],
      ['title', 'First'],
    ],
    dropped: 0,
  })
  const second = await createAgent({ model: model.model, persistence: store })
  const { events, onEvent } = collect()
  const r2 = await second.run('', {
    resumeFromRunId: r1.runId,
    context: { path: '/second' },
    onEvent,
  })
  const exec = at(model.calls, 'executor').at(-1)?.user ?? ''
  assert.ok(exec.includes('| path: /first'), "the checkpoint's context")
  assert.ok(!exec.includes('/second'), "the resume's own is ignored, like its goal")
  assert.equal(events.filter((e) => e.type === 'page.context').length, 0)
  assert.equal(r2.pageNote, '(page: First)')
})

test('page context: the memory keeps its one line when images are attached too', async () => {
  const PNG =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  const memory = new MemoryStore()
  const model = oneStep()
  const agent = await createAgent({ model: model.model, memory, vision: true })
  const result = await agent.run('what is this?', {
    images: [{ data: PNG, name: 'a.png' }],
    context: { path: '/orders/42', title: 'Order 42' },
  })
  assert.equal(result.pageNote, '(page: Order 42)')
  const stored = (await memory.load('default')).map((m) => m.content)
  // The note, then the runner's "[attached: ...]" mark, which stays the last line.
  assert.ok(
    stored.includes('what is this?\n(page: Order 42)\n[attached: a.png]'),
    JSON.stringify(stored),
  )
})
