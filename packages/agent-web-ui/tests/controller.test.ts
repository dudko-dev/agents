// The agent's controller (`./controller`): the store every binding wraps - React's `useAgent`, the
// web component, Vue / Angular / Svelte. Over a REAL core with a scripted model (no network, no
// DOM): a run's events reach the snapshot, the snapshot contract (immutable, the same object until
// something changes, listeners on change only), consent (once, always, deny, the core's timeout, a
// stop), questions, steering, stop, reset / reload / update, dispose (counted channels, timers and
// listeners: nothing left), and two controllers side by side.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { test } from 'node:test'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import {
  defineTool,
  IndexedDBStore,
  MemoryStore,
  postStorageChange,
  type BrowserAgentConfig,
} from '@dudko.dev/agent-web'
import {
  createAgentController,
  createInitialAgentSnapshot,
  type AgentController,
  type AgentRunInfo,
} from '../dist/controller.js'
import { scriptedModel, stageOf, type CallInfo, type Reply } from './helpers/scripted-model.ts'

// ── counted fakes ────────────────────────────────────────────────────────

// Every BroadcastChannel the core opens from here on (its hubs read the global when made): which
// are open, by the tab that opened them and their name.
const openChannels = new Map<string, number>()
const RealChannel = globalThis.BroadcastChannel
class CountedChannel extends RealChannel {
  #open = true
  #key: string
  constructor(name: string) {
    super(name)
    this.#key = `${als.getStore() ?? ''}|${name}`
    openChannels.set(this.#key, (openChannels.get(this.#key) ?? 0) + 1)
  }
  close(): void {
    if (this.#open) openChannels.set(this.#key, (openChannels.get(this.#key) ?? 1) - 1)
    this.#open = false
    super.close()
  }
}
globalThis.BroadcastChannel = CountedChannel as typeof BroadcastChannel
/** Channels tab `tab` has open whose name has `part` (and passes `keep`). */
const channelsFor = (tab: string, part: string, keep = (_name: string) => true): number =>
  [...openChannels]
    .filter(([key]) => key.startsWith(`${tab}|`) && key.includes(part) && keep(key))
    .reduce((n, [, c]) => n + c, 0)
// The core's stores keep a channel open to POST their own writes' notices (`postStorageChange`):
// not the controller's. What the controller listens on is the session's channel (`watchSession`)
// and the notebook's storage channel (`followOtherTabs`).
const notStoragePosts = (key: string) => !key.includes('/storage:')

// Timers made while `timing` is on, still pending (neither fired nor cleared).
const live = new Set<unknown>()
let timing = false
const real = {
  setTimeout: globalThis.setTimeout,
  clearTimeout: globalThis.clearTimeout,
  setInterval: globalThis.setInterval,
  clearInterval: globalThis.clearInterval,
}
globalThis.setTimeout = ((fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => {
  const handle: unknown = real.setTimeout(
    (...a: unknown[]) => {
      live.delete(handle)
      fn(...a)
    },
    ms,
    ...args,
  )
  if (timing) live.add(handle)
  return handle
}) as typeof setTimeout
globalThis.clearTimeout = ((handle: unknown) => {
  live.delete(handle)
  real.clearTimeout(handle as never)
}) as typeof clearTimeout
globalThis.setInterval = ((fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => {
  const handle: unknown = real.setInterval(fn, ms, ...args)
  if (timing) live.add(handle)
  return handle
}) as typeof setInterval
globalThis.clearInterval = ((handle: unknown) => {
  live.delete(handle)
  real.clearInterval(handle as never)
}) as typeof clearInterval

// Two "tabs" in one process: the core's test seam names the tab a caller is in.
const als = new AsyncLocalStorage<string>()
;(globalThis as Record<symbol, unknown>)[Symbol.for('@dudko.dev/agent-web:tab-test')] = () =>
  als.getStore()
const inTab = <T>(name: string, fn: () => T): T => als.run(name, fn)

// ── helpers ──────────────────────────────────────────────────────────────

const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
const until = async (check: () => boolean, what: string, ms = 30_000): Promise<void> => {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await turn()
  }
}
const ready = (c: AgentController) => until(() => c.getSnapshot().isReady, 'the agent')

let uid = 0
const unique = (what: string) => `controller-${what}-${process.pid}-${(uid += 1)}`

/** The AI SDK's schema shape, by hand (this package does not depend on `ai` or `zod`). */
const anyObject = {
  [Symbol.for('vercel.ai.schema')]: true,
  jsonSchema: { type: 'object', properties: { text: { type: 'string' } } },
  validate: async (value: unknown) => ({ success: true, value }),
}

/** A tool that writes (so `ask-writes` asks), counting its calls; `hold` keeps a call open. */
const noteTool = () => {
  const written: string[] = []
  let gate: Promise<void> | undefined
  let release = () => {}
  const tool = defineTool({
    description: 'Save a note.',
    inputSchema: anyObject as never,
    execute: async (input: { text?: string }) => {
      written.push(String(input.text))
      if (gate) await gate
      return 'saved'
    },
  })
  return {
    tool,
    written,
    hold: () => {
      gate = new Promise<void>((r) => (release = r))
    },
    release: () => {
      gate = undefined
      release()
    },
  }
}

/**
 * A model whose step calls `save_note` `times` times (one per executor turn), then finishes with
 * `answer`.
 */
const noting = (answer = 'All done.', times = 1) =>
  scriptedModel((info): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: JSON.stringify({ thought: 'Note it.', steps: [{ description: 'Note' }] }) }
      case 'executor':
        return info.results.length < times
          ? {
              toolCalls: [{ name: 'save_note', args: { text: `note ${info.results.length + 1}` } }],
            }
          : { text: 'Noted.' }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      default:
        return { text: answer }
    }
  })

/** A model that answers at once, saying `answer`. */
const plain = (answer: string) =>
  scriptedModel((info): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: JSON.stringify({ thought: 'Say it.', steps: [{ description: 'Say' }] }) }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      default:
        return { text: answer }
    }
  })

const base = (model: unknown, over: Partial<BrowserAgentConfig> = {}): BrowserAgentConfig => ({
  model: model as BrowserAgentConfig['model'],
  toolMode: 'native',
  ...over,
})

const lastAnswer = (c: AgentController) =>
  c
    .getSnapshot()
    .messages.filter((m) => m.role === 'assistant')
    .at(-1)?.content

// ── the snapshot ─────────────────────────────────────────────────────────

test('controller: a run’s events reach the snapshot - status, the plan, the answer, usage', async () => {
  const c = createAgentController(base(plain('Hello from the model.').model))
  assert.equal(c.getSnapshot().status, 'initializing', 'building from the start')
  await ready(c)
  assert.ok(c.agent, 'the agent getter')
  const statuses = new Set<string>()
  c.subscribe(() => statuses.add(c.getSnapshot().status))
  const result = await c.run('Say hello')
  assert.equal(result?.stopped, false)
  const s = c.getSnapshot()
  assert.ok(statuses.has('running'), 'running while it ran')
  assert.equal(s.status, 'ready')
  assert.deepEqual([s.isReady, s.isRunning], [true, false])
  assert.equal(s.messages[0].content, 'Say hello')
  assert.equal(lastAnswer(c), 'Hello from the model.')
  assert.ok(s.plan, 'the plan')
  assert.ok(s.totalUsage.inputTokens > 0, 'usage')
  assert.ok(s.events.length > 0, 'the raw events')
  c.dispose()
})

test('controller: the turn is named when it is sent - the same run id the core begins with', async () => {
  const c = createAgentController(base(plain('Named.').model))
  await ready(c)
  const seen: (string | undefined)[] = []
  c.subscribe(() => {
    const first = c.getSnapshot().messages[0]
    if (first && seen.length === 0) seen.push(first.runId)
  })
  const result = await c.run('Who?')
  assert.ok(result?.runId)
  assert.deepEqual(seen, [result.runId], 'before the run began')
  assert.deepEqual(
    c.getSnapshot().messages.map((m) => m.runId),
    [result.runId, result.runId],
  )
  c.dispose()
})

test('controller: run(goal, { mode }) reaches the core - an Orchestrator run folds its graph', async () => {
  const graph = {
    thought: 'One node.',
    entry: 'answer',
    nodes: [{ id: 'answer', role: 'Answers', instructions: 'Answer it.' }],
    edges: [],
  }
  const model = scriptedModel((info): Reply => {
    if (info.system.includes('You are the Orchestrator')) return { text: JSON.stringify(graph) }
    switch (stageOf(info)) {
      case 'planner':
        return { text: JSON.stringify({ thought: 'Say it.', steps: [{ description: 'Say' }] }) }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      case 'synthesizer':
        return { text: 'Synthesized.' }
      default:
        return { text: 'From the node.' }
    }
  })
  const c = createAgentController(base(model.model))
  await ready(c)
  await c.run('Do it', { mode: 'orchestrator' })
  const message = c.getSnapshot().messages.at(-1)
  assert.equal(message?.graph?.versions[0]?.version, 1)
  assert.equal(message?.graph?.run.nodes.answer?.status, 'done')
  // Without the option, the config's mode: no graph.
  await c.run('Again')
  assert.equal(c.getSnapshot().messages.at(-1)?.graph, undefined)
  c.dispose()
})

test('controller: thinking - the person’s level reaches the NEXT run (off = none, auto = nothing); a level not offered is refused', async () => {
  const model = plain('ok')
  const c = createAgentController(base(model.model, { thinking: 'medium' }), {
    thinkingLevels: ['auto', 'off', 'high'],
  })
  await ready(c)
  const s0 = c.getSnapshot()
  assert.equal(s0.thinking, 'auto')
  assert.deepEqual(s0.thinkingLevels, ['auto', 'off', 'high'])
  const reasoning = () => model.calls.map((i) => i.reasoning)
  // 'auto': the config's thinking decides.
  await c.run('one')
  assert.ok(reasoning().length > 0 && reasoning().every((r) => r === 'medium'), 'the config')
  let told = 0
  c.subscribe(() => (told += 1))
  assert.equal(c.setThinking('high'), true)
  assert.equal(c.getSnapshot().thinking, 'high')
  assert.equal(told, 1, 'a change of the snapshot')
  assert.equal(c.setThinking('high'), true)
  assert.equal(told, 1, 'the same level changes nothing')
  model.calls.length = 0
  await c.run('two')
  assert.ok(
    reasoning().every((r) => r === 'high'),
    'the run asked for high',
  )
  assert.equal(c.setThinking('off'), true)
  model.calls.length = 0
  await c.run('three')
  assert.ok(
    reasoning().every((r) => r === 'none'),
    "'off' is the core's 'none'",
  )
  // Not offered (and not a level at all): refused, nothing changes.
  const before = c.getSnapshot()
  assert.equal(c.setThinking('low'), false)
  assert.equal(c.setThinking('max' as never), false)
  assert.equal(c.getSnapshot(), before)
  // Other levels offered: the current one stays while it is among them, else the start rule.
  c.update(c.agent ? base(model.model, { thinking: 'medium' }) : base(model.model), {
    options: { thinkingLevels: ['auto', 'low'] },
    rebuild: false,
  })
  assert.equal(c.getSnapshot().thinking, 'auto')
  assert.deepEqual(c.getSnapshot().thinkingLevels, ['auto', 'low'])
  c.dispose()
  assert.equal(c.setThinking('low'), false, 'nothing after dispose')
})

test('controller: setThinkingLevels - a live chat offers other levels: no rebuild, a level no longer offered becomes auto, nothing sent until the next run', async () => {
  const model = plain('ok')
  const c = createAgentController(base(model.model), { thinkingLevels: ['auto', 'low', 'high'] })
  await ready(c)
  const agent = c.agent
  assert.ok(agent)
  assert.equal(c.setThinking('high'), true)
  let told = 0
  c.subscribe(() => (told += 1))
  // Still offered: kept.
  c.setThinkingLevels(['auto', 'off', 'high'])
  assert.deepEqual(c.getSnapshot().thinkingLevels, ['auto', 'off', 'high'])
  assert.equal(c.getSnapshot().thinking, 'high')
  assert.equal(told, 1)
  // The same levels again (another order, an unknown entry): nothing changes.
  const same = c.getSnapshot()
  c.setThinkingLevels(['high', 'off', 'auto', 'bogus' as never])
  assert.equal(c.getSnapshot(), same)
  assert.equal(told, 1)
  // No longer offered: 'auto'. Nothing was run, the agent is the same one.
  model.calls.length = 0
  c.setThinkingLevels(['auto', 'low'])
  assert.equal(c.getSnapshot().thinking, 'auto')
  assert.deepEqual(c.getSnapshot().thinkingLevels, ['auto', 'low'])
  assert.equal(model.calls.length, 0, 'nothing sent')
  assert.equal(c.agent, agent, 'no rebuild')
  assert.equal(c.setThinking('high'), false, 'the old level is refused now')
  // Without 'auto' among them: the first level offered.
  c.setThinkingLevels(['medium', 'high'])
  assert.equal(c.getSnapshot().thinking, 'medium')
  // An update whose options carry the SAME levels as before does not undo it.
  c.update(base(model.model), {
    options: { thinkingLevels: ['auto', 'low', 'high'] },
    rebuild: false,
  })
  assert.deepEqual(c.getSnapshot().thinkingLevels, ['medium', 'high'])
  // A new value of the option is followed.
  c.update(base(model.model), { options: { thinkingLevels: ['auto', 'off'] }, rebuild: false })
  assert.deepEqual(c.getSnapshot().thinkingLevels, ['auto', 'off'])
  assert.equal(c.getSnapshot().thinking, 'auto')
  // The next run carries the level offered now.
  assert.equal(c.setThinking('off'), true)
  await c.run('go')
  assert.ok(model.calls.length > 0 && model.calls.every((i) => i.reasoning === 'none'))
  c.dispose()
  const frozen = c.getSnapshot()
  c.setThinkingLevels(['low'])
  assert.equal(c.getSnapshot(), frozen, 'nothing after dispose')
})

test('controller: one level offered at a time (the app: `{ thinking, thinkingLevels: [thinking] }`) - a new level through update is taken live, no rebuild', async () => {
  const model = plain('ok')
  const c = createAgentController(base(model.model), { thinking: 'low', thinkingLevels: ['low'] })
  await ready(c)
  const agent = c.agent
  assert.equal(c.getSnapshot().thinking, 'low')
  c.update(base(model.model), {
    options: { thinking: 'high', thinkingLevels: ['high'] },
    rebuild: false,
  })
  assert.equal(c.getSnapshot().thinking, 'high')
  assert.deepEqual(c.getSnapshot().thinkingLevels, ['high'])
  assert.equal(c.agent, agent, 'no rebuild')
  c.update(base(model.model), {
    options: { thinking: 'auto', thinkingLevels: ['auto'] },
    rebuild: false,
  })
  assert.equal(c.getSnapshot().thinking, 'auto')
  model.calls.length = 0
  await c.run('go')
  assert.ok(model.calls.length > 0 && model.calls.every((i) => i.reasoning === undefined))
  c.dispose()
})

test('controller: thinking - the initial level is the option when offered; the initial snapshot says it', () => {
  const c = createAgentController(base(plain('ok').model), { thinking: 'low', autoStart: false })
  assert.equal(c.getSnapshot().thinking, 'low')
  c.dispose()
  const s = createInitialAgentSnapshot({} as BrowserAgentConfig, {
    thinking: 'high',
    thinkingLevels: ['off', 'high'],
  })
  assert.deepEqual([s.thinking, s.thinkingLevels], ['high', ['off', 'high']])
  assert.equal(createInitialAgentSnapshot({} as BrowserAgentConfig).thinking, 'auto')
})

test('controller: snapshots are immutable, the same object while nothing changes, a new one on every change', async () => {
  const c = createAgentController(base(plain('ok').model))
  await ready(c)
  const a = c.getSnapshot()
  assert.equal(c.getSnapshot(), a, 'the same object')
  assert.ok(Object.isFrozen(a))
  assert.throws(() => {
    ;(a as { status: string }).status = 'error'
  })
  const seen: unknown[] = []
  c.subscribe(() => seen.push(c.getSnapshot()))
  await c.run('go')
  const b = c.getSnapshot()
  assert.notEqual(b, a)
  assert.equal(a.messages.length, 0, 'an old snapshot is not changed by later events')
  assert.equal(new Set(seen).size, seen.length, 'every change a new object')
  // A change that changes nothing is no change: the mode already in effect.
  const before = c.getSnapshot()
  c.setApprovalMode(before.approvalMode)
  assert.equal(c.getSnapshot(), before)
  c.dispose()
})

test('controller: the initial snapshot is what a view shows before it has a controller', () => {
  const s = createInitialAgentSnapshot({
    sessionId: 'chat-1',
    toolApproval: { mode: 'ask-writes' },
  } as BrowserAgentConfig)
  assert.deepEqual(
    [s.status, s.isReady, s.isRunning, s.sessionId, s.approvalMode, s.messages.length],
    ['idle', false, false, 'chat-1', 'ask-writes', 0],
  )
  assert.deepEqual([s.pendingApprovals, s.pendingQuestions], [[], []])
  assert.equal(createInitialAgentSnapshot({} as BrowserAgentConfig).approvalMode, 'autopilot')
})

test('controller: subscribe - not called on subscribing, called on change, unsubscribed for good; a throwing listener does not silence the others', async () => {
  const c = createAgentController(base(plain('ok').model), { autoStart: false })
  let a = 0
  let b = 0
  const offA = c.subscribe(() => (a += 1))
  const offBad = c.subscribe(() => {
    throw new Error('a bad listener')
  })
  const offB = c.subscribe(() => (b += 1))
  assert.deepEqual([a, b], [0, 0], 'nothing at once')
  // The bad listener's error is reported later (a microtask that throws), out of the way.
  const errors: unknown[] = []
  const realQueue = globalThis.queueMicrotask
  globalThis.queueMicrotask = (fn) => {
    try {
      fn()
    } catch (e) {
      errors.push(e)
    }
  }
  try {
    c.setApprovalMode('read-only')
  } finally {
    globalThis.queueMicrotask = realQueue
  }
  assert.deepEqual([a, b], [1, 1])
  assert.equal(errors.length, 1)
  offBad()
  offA()
  offA()
  c.setApprovalMode('autopilot')
  assert.deepEqual([a, b], [1, 2], 'only the one still subscribed')
  offB()
  c.dispose()
})

// ── consent ──────────────────────────────────────────────────────────────

const askWrites = (model: unknown, tool: ReturnType<typeof noteTool>, over = {}) =>
  base(model, {
    tools: { save_note: tool.tool },
    toolApproval: { mode: 'ask-writes' },
    ...over,
  })

const waitAsked = (c: AgentController) =>
  until(
    () => c.getSnapshot().pendingApprovals.length > 0 || !c.getSnapshot().isRunning,
    'a consent request',
  )

test('controller: approvals - allow once asks again next time; "always" does not; deny runs nothing and the model is told', async () => {
  const note = noteTool()
  const { model } = noting('done', 2)
  const c = createAgentController(askWrites(model, note))
  await ready(c)
  const done = c.run('Note twice')
  await waitAsked(c)
  const first = c.getSnapshot().pendingApprovals
  assert.equal(first.length, 1)
  assert.equal(first[0].name, 'save_note')
  c.approve(first[0].id)
  await until(() => note.written.length === 1, 'the first call')
  // Allowed once: the second call is asked again. "Always" this time.
  await waitAsked(c)
  const second = c.getSnapshot().pendingApprovals
  assert.equal(second.length, 1)
  assert.notEqual(second[0].id, first[0].id)
  c.approve(second[0].id, { remember: true })
  await done
  assert.equal(note.written.length, 2)
  assert.equal(c.getSnapshot().pendingApprovals.length, 0)
  // Remembered for this agent: a new run is not asked.
  await c.run('Note again')
  assert.equal(note.written.length, 4, 'both calls ran without asking')
  c.dispose()

  // Deny: nothing written, the model is told and goes on.
  const note2 = noteTool()
  const m2 = noting('done', 1)
  const d = createAgentController(askWrites(m2.model, note2))
  await ready(d)
  const run2 = d.run('Note once')
  await waitAsked(d)
  d.deny(d.getSnapshot().pendingApprovals[0].id, 'not now')
  await run2
  assert.equal(note2.written.length, 0)
  const told = m2.calls.filter((x: CallInfo) => stageOf(x) === 'executor').at(-1)?.results ?? []
  assert.ok(
    told.some((r) => /not now|denied|refused/i.test(r)),
    `the model is told: ${told.join(' | ')}`,
  )
  // Answering an unknown or settled request is a no-op.
  d.approve('nope')
  d.deny('nope')
  d.dispose()
})

test('controller: guard - a request the core gives up on (its timeout) leaves the queue; a stop answers the waiting ones', async () => {
  const note = noteTool()
  const c = createAgentController(
    askWrites(noting('done', 1).model, note, {
      toolApproval: { mode: 'ask-writes', timeoutMs: 50 },
    }),
  )
  await ready(c)
  const done = c.run('Note')
  await waitAsked(c)
  const id = c.getSnapshot().pendingApprovals[0]?.id
  assert.ok(id)
  await done
  // Timed out by the core: no longer pending, and a late "allow" changes nothing.
  assert.equal(c.getSnapshot().pendingApprovals.length, 0)
  c.approve(id)
  await turn()
  assert.equal(note.written.length, 0, 'the late allow ran nothing')
  c.dispose()

  // A stop: the waiting request is answered (denied) and the run ends stopped.
  const note2 = noteTool()
  const d = createAgentController(askWrites(noting('done', 1).model, note2))
  await ready(d)
  const run2 = d.run('Note')
  await waitAsked(d)
  const pending = d.getSnapshot().pendingApprovals[0].id
  d.stop()
  const result = await run2
  assert.equal(result?.stopped, true)
  assert.equal(d.getSnapshot().pendingApprovals.length, 0)
  d.approve(pending)
  await turn()
  assert.equal(note2.written.length, 0, 'nothing ran after the stop')
  assert.equal(d.getSnapshot().isReady, true)
  d.dispose()
})

// ── questions ────────────────────────────────────────────────────────────

const ASK = {
  question: 'Which colour?',
  options: [{ label: 'Red' }, { label: 'Blue' }],
}
const asking = () =>
  scriptedModel((info): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: JSON.stringify({ thought: 'Ask.', steps: [{ description: 'Ask' }] }) }
      case 'executor':
        return info.results.length === 0
          ? { toolCalls: [{ name: 'ask_user', args: ASK }] }
          : { text: 'Asked.' }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      default:
        return { text: 'Done.' }
    }
  })

test('controller: questions - the model’s question waits in pendingQuestions, the answer reaches the model; a stop declines it', async () => {
  const { model, calls } = asking()
  const c = createAgentController(base(model, { askUser: true }))
  await ready(c)
  const done = c.run('Pick')
  await until(() => c.getSnapshot().pendingQuestions.length > 0, 'the question')
  const q = c.getSnapshot().pendingQuestions[0]
  assert.equal(q.question, 'Which colour?')
  assert.ok(q.expiresAt, 'the core’s default timeout')
  assert.equal(c.answerQuestion(q.id, { choice: ['Blue'] }), true)
  assert.equal(c.answerQuestion(q.id, { choice: ['Red'] }), false, 'answered once')
  await done
  assert.equal(c.getSnapshot().pendingQuestions.length, 0)
  const executor = calls.filter((x) => stageOf(x) === 'executor')
  assert.deepEqual(executor.at(-1)?.results, ['The user chose: "Blue". Go on with that.'])
  // Off: the controller does not take questions (no tool is mounted without a handler).
  const off = createAgentController(base(asking().model, { askUser: true }), { questions: false })
  await until(() => off.getSnapshot().status !== 'initializing', 'the build')
  off.dispose()

  const d = createAgentController(base(asking().model, { askUser: true }))
  await ready(d)
  const run2 = d.run('Pick')
  await until(() => d.getSnapshot().pendingQuestions.length > 0, 'the question')
  d.stop()
  await run2
  assert.equal(d.getSnapshot().pendingQuestions.length, 0)
  c.dispose()
  d.dispose()
})

// ── steering, stop ───────────────────────────────────────────────────────

test('controller: send while running reaches the run; false when nothing runs; stop ends it with what was not delivered offered back', async () => {
  const note = noteTool()
  const { model, calls } = noting('done', 1)
  const c = createAgentController(base(model, { tools: { save_note: note.tool } }))
  await ready(c)
  assert.equal(c.send('too early'), false, 'nothing runs')
  note.hold()
  const done = c.run('Note')
  await until(() => note.written.length === 1, 'the held call')
  assert.equal(c.getSnapshot().isRunning, true)
  assert.equal(c.send('Also mention the weather.'), true)
  assert.equal(c.send('   '), false, 'empty')
  note.release()
  await done
  assert.ok(
    calls.some((x) => x.user.includes('Also mention the weather.')),
    'the model was shown the message',
  )
  assert.equal(c.send('after'), false)
  c.dispose()

  // Stop mid-call: the run ends stopped; a message it never showed comes back as undelivered.
  const note2 = noteTool()
  const d = createAgentController(
    base(noting('done', 1).model, { tools: { save_note: note2.tool } }),
  )
  await ready(d)
  note2.hold()
  const run2 = d.run('Note')
  await until(() => note2.written.length === 1, 'the held call')
  d.send('Never shown.')
  d.stop()
  note2.release()
  const result = await run2
  assert.equal(result?.stopped, true)
  const s = d.getSnapshot()
  assert.equal(s.isRunning, false)
  assert.deepEqual(s.undelivered, ['Never shown.'])
  d.discardUndelivered()
  assert.deepEqual(d.getSnapshot().undelivered, [])
  d.dispose()
})

test('controller: a second run while one is in flight does not start', async () => {
  const note = noteTool()
  const c = createAgentController(
    base(noting('done', 1).model, { tools: { save_note: note.tool } }),
  )
  await ready(c)
  note.hold()
  const first = c.run('one')
  await until(() => note.written.length === 1, 'the held call')
  assert.equal(await c.run('two'), undefined)
  note.release()
  assert.ok(await first)
  c.dispose()
})

/** A run held in a tool call of chat A, with words said to it that it has not taken. */
const heldRun = async (options: Parameters<typeof createAgentController>[1] = {}) => {
  const note = noteTool()
  const c = createAgentController(
    base(noting('done', 1).model, {
      tools: { save_note: note.tool },
      sessionId: 'chat-a',
      toolApproval: 'auto',
    }),
    options,
  )
  await ready(c)
  note.hold()
  const done = c.run('Note')
  await until(() => note.written.length === 1, 'the held call')
  assert.equal(c.send('Queued for A.'), true)
  return { c, note, done }
}

/** Another saved chat, whose last run never took a message said to it. */
const chatB = {
  sessionId: 'chat-b',
  messages: [
    { id: 'b1', role: 'user' as const, content: 'old', pending: false },
    {
      id: 'b2',
      role: 'assistant' as const,
      content: 'answer',
      pending: false,
      queued: [{ id: 'q', text: 'Offered by B.' }],
    },
  ],
}

test('controller: a run stopped by loadChat writes nothing into the chat switched to; the host still hears it', async () => {
  const heard: string[] = []
  const { c, note, done } = await heldRun({ onEvent: (e) => heard.push(e.type) })
  const ofA = c.getSnapshot().messages
  c.loadChat(chatB)
  assert.equal(c.send('For B?'), false, 'nothing more is said to the run of A')
  const loaded = c.getSnapshot()
  const before = heard.length
  // The run of A is still winding down: nothing can be sent yet, so nothing is taken.
  c.sendUndelivered()
  assert.deepEqual(c.getSnapshot().undelivered, ['Offered by B.'])
  note.release()
  assert.equal((await done)?.stopped, true)
  const s = c.getSnapshot()
  assert.ok(heard.length > before, 'the host’s onEvent hears the rest of the run')
  assert.deepEqual(s.messages, loaded.messages)
  assert.deepEqual(s.events, [])
  assert.deepEqual(s.steps, [])
  assert.deepEqual(s.undelivered, ['Offered by B.'], 'what B’s record offered stays')
  assert.equal(s.isRunning, false)
  assert.equal(s.isReady, true)
  // A's words are A's: offered when it is loaded again - once, whether its saved record has them
  // as queued or not - until they are sent or discarded.
  assert.ok(ofA.at(-1)?.queued?.some((q) => q.text === 'Queued for A.'))
  c.loadChat({ sessionId: 'chat-a', messages: ofA })
  assert.deepEqual(c.getSnapshot().undelivered, ['Queued for A.'])
  c.loadChat(chatB)
  assert.deepEqual(c.getSnapshot().undelivered, ['Offered by B.'])
  c.loadChat({ sessionId: 'chat-a', messages: [] })
  assert.deepEqual(c.getSnapshot().undelivered, ['Queued for A.'], 'without a saved record')
  c.discardUndelivered()
  c.loadChat({ sessionId: 'chat-a', messages: [] })
  assert.deepEqual(c.getSnapshot().undelivered, [])
  c.dispose()
})

test('controller: every event and the end of a run say which run they are of', async () => {
  const heard: AgentRunInfo[] = []
  const ended: AgentRunInfo[] = []
  const { c, note, done } = await heldRun({
    onRunEvent: (_, run) => heard.push({ ...run }),
    onRunEnd: (run) => ended.push({ ...run }),
  })
  // Another chat is shown: the run is still chat A’s.
  c.loadChat(chatB)
  assert.deepEqual(ended, [], 'not over yet')
  note.release()
  const info = { runId: (await done)!.runId, sessionId: 'chat-a' }
  assert.deepEqual(ended, [info])
  assert.ok(heard.length > 1)
  assert.deepEqual(
    heard.filter((run) => run.runId !== info.runId || run.sessionId !== info.sessionId),
    [],
  )
  c.dispose()
})

test('controller: the end of a run says how it ended: done, stopped, failed', async () => {
  const outcomes: unknown[] = []
  const onRunEnd = (_: AgentRunInfo, outcome: unknown) => outcomes.push(outcome)

  const done = await heldRun({ onRunEnd })
  done.note.release()
  await done.done
  const stopped = await heldRun({ onRunEnd })
  stopped.c.stop()
  stopped.note.release()
  await stopped.done
  const broken = scriptedModel(() => {
    throw new Error('the provider is gone')
  })
  const failed = createAgentController(base(broken.model, { maxRetries: 0 }), { onRunEnd })
  await ready(failed)
  await failed.run('Say')

  assert.deepEqual(outcomes.slice(0, 2), [{ stopped: false }, { stopped: true }])
  const last = outcomes[2] as { stopped: boolean; error?: string }
  assert.equal(last.stopped, false)
  assert.match(last.error!, /the provider is gone/)
  done.c.dispose()
  stopped.c.dispose()
  failed.dispose()
})

test('controller: a run is over for the host before its follow-up begins', async () => {
  const log: string[] = []
  let c: AgentController | undefined
  let late: boolean | undefined
  const model = scriptedModel((info): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: JSON.stringify({ thought: 'Say it.', steps: [{ description: 'Say' }] }) }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      case 'synthesizer':
        // Said while the answer is written: too late for this run.
        late ??= c?.send('One more thing.')
        return { text: 'Done.' }
      default:
        return { text: 'Done.' }
    }
  })
  c = createAgentController(base(model.model), {
    onRunEvent: (event, run) => {
      if (event.type === 'run.start') log.push(`start ${run.runId}`)
    },
    onRunEnd: (run) => log.push(`end ${run.runId}`),
  })
  await ready(c)
  const first = (await c.run('Say'))!.runId
  assert.equal(late, true)
  await until(() => log.length === 4, 'the follow-up')
  const second = log[2]!.slice('start '.length)
  assert.notEqual(second, first)
  assert.deepEqual(log, [`start ${first}`, `end ${first}`, `start ${second}`, `end ${second}`])
  c.dispose()
})

test('controller: back in the chat before its stopped run ends, its words are offered there', async () => {
  const { c, note, done } = await heldRun()
  c.loadChat(chatB)
  c.loadChat({ sessionId: 'chat-a', messages: [] })
  assert.deepEqual(c.getSnapshot().undelivered, [])
  note.release()
  await done
  const s = c.getSnapshot()
  assert.deepEqual(s.undelivered, ['Queued for A.'])
  assert.deepEqual(s.messages, [])
  assert.equal(s.isRunning, false)
  c.dispose()
})

test('controller: a run stopped by loadChat before it began keeps its goal for its own chat', async () => {
  const c = createAgentController(base(plain('never').model, { sessionId: 'chat-a' }))
  await ready(c)
  const done = c.run('The goal')
  c.loadChat({ sessionId: 'chat-b', messages: [] })
  await done
  assert.deepEqual(c.getSnapshot().messages, [])
  assert.deepEqual(c.getSnapshot().undelivered, [])
  c.loadChat({ sessionId: 'chat-a', messages: [] })
  assert.deepEqual(c.getSnapshot().undelivered, ['The goal'])
  // Sent from there: no longer owed.
  c.sendUndelivered()
  await until(() => c.getSnapshot().isReady, 'the run of the goal')
  c.loadChat({ sessionId: 'chat-a', messages: [] })
  assert.deepEqual(c.getSnapshot().undelivered, [])
  c.dispose()
})

test('controller: reset during a run stops it; nothing of it comes into the new conversation', async () => {
  const { c, note, done } = await heldRun()
  c.reset()
  note.release()
  assert.equal((await done)?.stopped, true)
  const s = c.getSnapshot()
  assert.deepEqual([s.messages, s.events, s.undelivered], [[], [], []])
  assert.equal(s.isReady, true)
  c.loadChat({ sessionId: 'chat-b', messages: [] })
  c.loadChat({ sessionId: 'chat-a', messages: [] })
  assert.deepEqual(c.getSnapshot().undelivered, [], 'dropped with the conversation')
  c.dispose()
})

// ── reset, reload, update, loadChat ──────────────────────────────────────

test('controller: reset clears the view and the memory of the session; loadChat switches the session', async () => {
  const memory = new MemoryStore()
  const cleared: string[] = []
  const clear = memory.clear.bind(memory)
  memory.clear = async (id: string) => {
    cleared.push(id)
    return clear(id)
  }
  const c = createAgentController(base(plain('ok').model, { memory, sessionId: 'chat-a' }))
  await ready(c)
  await c.run('hello')
  assert.ok(c.getSnapshot().messages.length > 0)
  c.reset()
  assert.equal(c.getSnapshot().messages.length, 0)
  assert.deepEqual(cleared, ['chat-a'])
  c.loadChat({ sessionId: 'chat-b', messages: [{ id: 'm1', role: 'user', content: 'old' }] })
  const s = c.getSnapshot()
  assert.equal(s.sessionId, 'chat-b')
  assert.equal(s.messages[0].content, 'old')
  c.reset()
  assert.deepEqual(cleared, ['chat-a', 'chat-b'])
  c.dispose()
})

test('controller: reload builds a new agent; update(config) rebuilds with the new config; rebuild: false keeps the agent and applies the mode live', async () => {
  const c = createAgentController(base(plain('first').model))
  await ready(c)
  const one = c.agent
  c.reload()
  assert.equal(c.agent, undefined, 'the old agent is let go at once')
  await ready(c)
  assert.ok(c.agent && c.agent !== one, 'a new agent')
  await c.run('go')
  assert.equal(lastAnswer(c), 'first')

  c.update(base(plain('second').model))
  await ready(c)
  await c.run('go')
  assert.equal(lastAnswer(c), 'second', 'built from the new config')
  assert.equal(c.getSnapshot().messages.length, 4, 'the transcript stays')

  const kept = c.agent
  c.update(base(plain('third').model, { toolApproval: { mode: 'read-only' } }), { rebuild: false })
  assert.equal(c.agent, kept, 'no rebuild')
  assert.equal(c.getSnapshot().approvalMode, 'read-only', 'the config’s new mode, live')
  await c.run('go')
  assert.equal(lastAnswer(c), 'second', 'the same agent answered')
  // The person's own switch stands until the config's mode changes again.
  c.setApprovalMode('autopilot')
  c.update(base(plain('third').model, { toolApproval: { mode: 'read-only' } }), { rebuild: false })
  assert.equal(c.getSnapshot().approvalMode, 'autopilot')

  // autoStart: false waits for reload(); a changed autoStart rebuilds.
  const w = createAgentController(base(plain('x').model), { autoStart: false })
  await turn()
  assert.equal(w.getSnapshot().status, 'idle')
  w.update(base(plain('x').model), { options: { autoStart: true }, rebuild: false })
  await ready(w)
  // No model yet: idle, not an error.
  const none = createAgentController({} as BrowserAgentConfig)
  await turn()
  assert.equal(none.getSnapshot().status, 'idle')
  c.dispose()
  w.dispose()
  none.dispose()
})

test('controller: a build that fails says so in the snapshot', async () => {
  const bad = createAgentController({ model: { providerType: 'nope' } } as never)
  await until(() => bad.getSnapshot().status !== 'initializing', 'the build')
  assert.equal(bad.getSnapshot().status, 'error')
  assert.ok(bad.getSnapshot().error)
  bad.dispose()
})

// ── dispose ──────────────────────────────────────────────────────────────

test('controller: guard - dispose leaves nothing behind: no channel, no timer, no listener, the run aborted and its request denied', async () => {
  const memDb = unique('memory')
  const skillsDb = unique('skills')
  let reads = 0
  const skills = {
    dbName: skillsDb,
    list: () => {
      reads += 1
      return []
    },
    save: () => {},
    remove: () => false,
  }
  const note = noteTool()
  const c = inTab('A', () =>
    createAgentController(
      askWrites(noting('done', 1).model, note, {
        memory: new IndexedDBStore({ dbName: memDb }),
        learning: { store: skills },
      }),
    ),
  )
  await ready(c)
  assert.ok(channelsFor('A', memDb, notStoragePosts) > 0, 'the other-tab watch is open')
  assert.ok(channelsFor('A', skillsDb) > 0, 'the notebook is followed')
  let heard = 0
  c.subscribe(() => (heard += 1))

  // A run waits for consent; another tab changed the notebook (a coalesced re-read is pending).
  const done = inTab('A', () => c.run('Note'))
  await waitAsked(c)
  const readsBefore = reads
  timing = true
  inTab('B', () => postStorageChange(skillsDb, { kind: 'skills', op: 'put', key: 'x' }))
  await until(() => live.size > 0, 'the coalesced re-read')
  timing = false

  const heardBefore = heard
  c.dispose()
  assert.equal(c.disposed, true)
  // The snapshot stays as it was at dispose: the run's own end (later) changes nothing.
  const atDispose = c.getSnapshot()
  const result = await done
  assert.equal(c.getSnapshot(), atDispose, 'the aborted run’s end changed nothing')
  assert.equal(result?.stopped, true, 'the run was aborted')
  assert.equal(note.written.length, 0, 'the waiting request was not allowed')
  assert.equal(channelsFor('A', memDb, notStoragePosts), 0, 'no channel for the session')
  assert.equal(channelsFor('A', skillsDb), 0, 'no channel for the notebook')
  assert.equal(live.size, 0, 'no timer')
  await new Promise((r) => real.setTimeout(r, 150))
  assert.equal(reads, readsBefore, 'the notebook was not read again')
  assert.equal(heard, heardBefore, 'no listener called after dispose')
  // Inert from here: every method is a no-op, the snapshot stays.
  const frozen = c.getSnapshot()
  assert.equal(frozen, atDispose)
  assert.equal(await c.run('again'), undefined)
  c.reset()
  c.reload()
  c.loadChat({ sessionId: 'other' })
  c.setApprovalMode('read-only')
  c.update(base(plain('x').model))
  assert.equal(c.getSnapshot(), frozen)
  assert.equal(c.agent, undefined)
  assert.equal(heard, heardBefore)
  c.subscribe(() => (heard += 1))()
  c.dispose()
  assert.equal(channelsFor('A', memDb, notStoragePosts) + channelsFor('A', skillsDb), 0)
})

test('controller: guard - dispose answers a waiting question and an MCP App’s request (declined / denied), and a build in progress comes to nothing', async () => {
  const c = createAgentController(base(asking().model, { askUser: true }))
  await ready(c)
  const done = c.run('Pick')
  await until(() => c.getSnapshot().pendingQuestions.length > 0, 'the question')
  c.dispose()
  await done
  assert.equal(c.answerQuestion('any', { choice: ['Red'] }), false)

  // An app's request waits across runs; dispose answers it.
  const app = createAgentController(
    base(plain('ok').model, { toolApproval: { mode: 'ask-writes' } }),
  )
  await ready(app)
  const asked = app.approveAppToolCall({
    tool: 'wx__book',
    toolName: 'book',
    server: 'wx',
    resourceUri: 'ui://wx/app',
    input: {},
    readOnly: false,
  })
  await until(() => app.getSnapshot().pendingApprovals.some((a) => a.app), 'the app’s request')
  app.dispose()
  await assert.rejects(
    Promise.race([
      asked,
      new Promise((resolve) => real.setTimeout(() => resolve('still waiting'), 2000)),
    ]),
    'the app’s request was denied by dispose',
  )

  // Disposed while building: the agent never arrives.
  const building = createAgentController(base(plain('ok').model))
  building.dispose()
  await new Promise((r) => real.setTimeout(r, 50))
  assert.equal(building.agent, undefined)
  assert.equal(building.getSnapshot().status, 'initializing', 'the snapshot stays as it was')
})

// ── independence ─────────────────────────────────────────────────────────

test('controller: two controllers are independent - state, runs, approvals, disposal', async () => {
  const noteA = noteTool()
  const a = createAgentController(askWrites(noting('A done', 1).model, noteA))
  const b = createAgentController(base(plain('B says hi').model))
  await ready(a)
  await ready(b)
  let heardB = 0
  b.subscribe(() => (heardB += 1))
  const runA = a.run('Note')
  await waitAsked(a)
  assert.equal(heardB, 0, 'a’s run is not b’s news')
  assert.equal(b.getSnapshot().pendingApprovals.length, 0)
  b.deny(a.getSnapshot().pendingApprovals[0].id)
  await turn()
  assert.equal(a.getSnapshot().pendingApprovals.length, 1, 'b cannot answer a’s request')
  await b.run('hi')
  assert.equal(lastAnswer(b), 'B says hi')
  assert.equal(a.getSnapshot().isRunning, true)
  b.dispose()
  a.approve(a.getSnapshot().pendingApprovals[0].id)
  await runA
  assert.equal(noteA.written.length, 1)
  assert.equal(lastAnswer(a), 'A done')
  a.dispose()
})

test('controller: guard - dispose lets go of its listeners (nothing of the view is kept alive)', async () => {
  setFlagsFromString('--expose-gc')
  const gc = runInNewContext('gc') as () => void
  const c = createAgentController(base(plain('ok').model), { autoStart: false })
  let ref: WeakRef<object> | undefined
  ;(() => {
    // A listener that holds a (large) view.
    const view = { nodes: new Array(10_000).fill('node') }
    const listener = Object.assign(() => void view, { view })
    ref = new WeakRef(listener)
    c.subscribe(listener)
  })()
  c.dispose()
  for (let i = 0; i < 10 && ref?.deref(); i += 1) {
    await new Promise((r) => real.setTimeout(r, 10))
    gc()
  }
  assert.equal(ref?.deref(), undefined, 'the listener was released')
  // The controller itself is still referenced here.
  assert.equal(c.disposed, true)
})

test('controller: guard - an MCP App’s request is not the run’s: a run’s end or a stop does not answer it', async () => {
  const note = noteTool()
  const c = createAgentController(askWrites(noting('done', 1).model, note))
  await ready(c)
  let settled: string | undefined
  const asked = c
    .approveAppToolCall({
      tool: 'wx__book',
      toolName: 'book',
      server: 'wx',
      resourceUri: 'ui://wx/app',
      input: {},
      readOnly: false,
      frame: 'frame-1',
    })
    .then(
      () => (settled = 'allowed'),
      () => (settled = 'denied'),
    )
  await until(() => c.getSnapshot().pendingApprovals.some((a) => a.app), 'the app’s request')
  const appId = c.getSnapshot().pendingApprovals.find((a) => a.app)?.id as string
  assert.equal(c.getSnapshot().pendingApprovals.find((a) => a.app)?.app?.frame, 'frame-1')
  // A run that is stopped while it waits for its own consent.
  const done = c.run('Note')
  await until(() => c.getSnapshot().pendingApprovals.some((a) => !a.app), 'the run’s request')
  c.stop()
  await done
  await turn()
  assert.equal(settled, undefined, 'the stop did not answer the app')
  assert.ok(c.getSnapshot().pendingApprovals.some((a) => a.id === appId))
  // ... nor did a run that ended by itself (its own request answered).
  const second = c.run('Note')
  await until(() => c.getSnapshot().pendingApprovals.some((a) => !a.app), 'the run’s request')
  c.approve(c.getSnapshot().pendingApprovals.find((a) => !a.app)?.id as string)
  await second
  await turn()
  assert.equal(note.written.length, 1)
  assert.equal(settled, undefined, 'the run’s end did not answer the app')
  // The app's own answer does.
  c.approve(appId)
  await asked
  assert.equal(settled, 'allowed')
  c.dispose()
})

// ── the page context ─────────────────────────────────────────────────────

test('controller: page context - off by default; collected at send from options.pageContext; false = not shared', async () => {
  const off = plain('ok')
  const a = createAgentController(base(off.model))
  await ready(a)
  await a.run('hello')
  assert.ok(!off.calls.some((x) => x.user.includes('PAGE CONTEXT')), 'nothing without the option')
  assert.equal(a.previewPageContext(), undefined)
  a.dispose()

  let page = '/first'
  const on = plain('ok')
  const b = createAgentController(base(on.model), {
    pageContext: { extra: () => ({ path: page }) },
  })
  await ready(b)
  assert.deepEqual(b.previewPageContext(), { path: '/first' })
  page = '/second'
  await b.run('hello')
  assert.ok(
    on.calls.some((x) => x.user.includes('| path: /second')),
    'read at send, not before',
  )
  const before = on.calls.length
  await b.run('again', { context: false })
  assert.ok(
    !on.calls.slice(before).some((x) => x.user.includes('PAGE CONTEXT')),
    'the person turned it off for this message',
  )
  const given = on.calls.length
  await b.run('given', { context: { title: 'From the composer' } })
  assert.ok(on.calls.slice(given).some((x) => x.user.includes('| title: From the composer')))
  b.dispose()
})

test('controller: page context - a send mid-run carries it (the core shows the latest)', async () => {
  const note = noteTool()
  const { model, calls } = noting('done', 1)
  let page = '/a'
  const c = createAgentController(base(model, { tools: { save_note: note.tool } }), {
    pageContext: { extra: () => ({ path: page }) },
  })
  await ready(c)
  note.hold()
  const done = c.run('Note')
  await until(() => note.written.length === 1, 'the held call')
  page = '/b'
  assert.equal(c.send('look here now'), true)
  note.release()
  await done
  const synth = calls.filter((x) => stageOf(x) === 'synthesizer').at(-1)
  assert.ok(synth?.user.includes('| path: /b'), synth?.user)
  c.dispose()
})

// ── forgetting a session ─────────────────────────────────────────────────

const turns = async (memory: MemoryStore, sessionId: string) =>
  (await memory.load(sessionId)).map((m) => m.role)

test('controller: forgetSession clears that session only, and rejects when it cannot', async () => {
  const memory = new MemoryStore()
  await memory.append('gone', { role: 'user', content: 'a' })
  await memory.append('kept', { role: 'user', content: 'b' })
  const c = createAgentController(base(plain('ok').model, { memory }))
  await ready(c)
  await c.forgetSession('gone')
  assert.deepEqual(await turns(memory, 'gone'), [])
  assert.deepEqual(await turns(memory, 'kept'), ['user'])
  memory.clear = async () => {
    throw new Error('stuck')
  }
  await assert.rejects(c.forgetSession('kept'), /stuck/)
  c.dispose()
})

test('controller: forgetSession during a run of it clears at once, and again after the run', async () => {
  const memory = new MemoryStore()
  const note = noteTool()
  const c = createAgentController(
    base(noting('done', 1).model, { memory, sessionId: 'open', tools: { save_note: note.tool } }),
  )
  await ready(c)
  note.hold()
  const done = c.run('Note')
  await until(() => note.written.length === 1, 'the held call')
  assert.deepEqual(await turns(memory, 'open'), ['user'])
  // A run of another session is not waited for.
  await c.forgetSession('another')
  let settled = false
  const forgotten = c.forgetSession('open').then(() => (settled = true))
  await turn()
  assert.deepEqual(await turns(memory, 'open'), [], 'cleared at once')
  assert.equal(settled, false, 'not over while the run goes')
  note.release()
  await done
  await forgotten
  assert.deepEqual(await turns(memory, 'open'), [])
  c.dispose()
})

test('controller: forgetSession asks before the second clear whether the chat is still gone', async (t) => {
  // What the other window does while the run is held: its turn in the shared memory.
  for (const [name, answer, kept] of [
    ['put back meanwhile', () => false, true],
    ['still gone', async () => true, false],
    ['cannot be answered', async () => Promise.reject(new Error('no store')), true],
    [
      'the check throws',
      () => {
        throw new Error('no store')
      },
      true,
    ],
  ] as const) {
    await t.test(name, async () => {
      const memory = new MemoryStore()
      const note = noteTool()
      const c = createAgentController(
        base(noting('done', 1).model, {
          memory,
          sessionId: 'open',
          tools: { save_note: note.tool },
        }),
      )
      await ready(c)
      note.hold()
      const done = c.run('Note')
      await until(() => note.written.length === 1, 'the held call')
      let asked = 0
      const forgotten = c.forgetSession('open', {
        stillGone: () => {
          asked += 1
          return answer()
        },
      })
      await turn()
      assert.equal(asked, 0, 'not asked while the run goes')
      await memory.append('open', { role: 'user', content: 'said in the other window' })
      note.release()
      await done
      await forgotten
      assert.equal(asked, 1)
      const said = (await memory.load('open')).map((m) => m.content)
      assert.equal(said.includes('said in the other window'), kept, JSON.stringify(said))
      if (!kept) assert.deepEqual(said, [])
      c.dispose()
    })
  }
})

test('controller: forgetSession - a clear that failed is said, unless the chat is back', async (t) => {
  for (const [name, answer, rejects] of [
    ['back', () => false, false],
    ['cannot be answered', () => Promise.reject(new Error('no store')), true],
  ] as const) {
    await t.test(name, async () => {
      const memory = new MemoryStore()
      const note = noteTool()
      const c = createAgentController(
        base(noting('done', 1).model, {
          memory,
          sessionId: 'open',
          tools: { save_note: note.tool },
        }),
      )
      await ready(c)
      note.hold()
      const done = c.run('Note')
      await until(() => note.written.length === 1, 'the held call')
      memory.clear = async () => {
        throw new Error('stuck')
      }
      const forgotten = c.forgetSession('open', { stillGone: answer })
      const outcome = forgotten.then(
        () => 'resolved',
        (error: Error) => error.message,
      )
      note.release()
      await done
      assert.equal(await outcome, rejects ? 'stuck' : 'resolved')
      c.dispose()
    })
  }
})

test('controller: forgetSession during a compaction clears the summary it writes', async () => {
  const memory = new MemoryStore()
  for (let i = 0; i < 12; i += 1) {
    await memory.append('open', {
      role: i % 2 ? 'assistant' : 'user',
      content: `turn ${i} ${'word '.repeat(200)}`,
    })
  }
  const { model } = plain('A summary.')
  let release = () => {}
  const held = new Promise<void>((r) => (release = r))
  let asked = 0
  const inner = model as unknown as { doGenerate: (o: unknown) => Promise<unknown> }
  const doGenerate = inner.doGenerate.bind(inner)
  inner.doGenerate = async (o) => {
    asked += 1
    await held
    return doGenerate(o)
  }
  const c = createAgentController(base(model, { memory, sessionId: 'open' }))
  await ready(c)
  const compacted = c.compact()
  await until(() => asked === 1, 'the summary asked')
  const forgotten = c.forgetSession('open')
  release()
  assert.equal((await compacted)?.compacted, true)
  await forgotten
  assert.deepEqual(await turns(memory, 'open'), [])
  c.dispose()
})
