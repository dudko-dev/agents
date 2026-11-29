import 'fake-indexeddb/auto'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  createAgent,
  createRunControl,
  defineTool,
  IndexedDBStore,
  watchSession,
  type AgentEvent,
  type BrowserAgentConfig,
  type RunControl,
} from '../dist/index.js'
import { scriptedModel, stageOf, type CallInfo, type Reply } from './helpers/scripted-model.ts'
import { elapse, gate, inTab, installFakeLocks, spyChannel, until } from './helpers/tabs.ts'

// What `watchSession().send` answers: the running tab's answer, and nothing else while that run
// goes - no time limit. A phone freezes every tab out of sight: the run's tab takes a message
// when it wakes, and a "no answer in 3 s" that the UI showed as not delivered was handed to a
// second run (the owner's two answers to one message, 2026-11-29). The rule, in order: the
// run's acknowledgement; the run's end, said by its own tab, with no acknowledgement before it
// (one tab's messages keep their order); nobody holding the session any more ('gone'); close().

const locks = installFakeLocks()

const TAB_TEST = Symbol.for('@dudko.dev/agent-web:tab-test')
const tabNow = (): unknown => ((globalThis as Record<symbol, unknown>)[TAB_TEST] as () => unknown)()

// ── a tab the browser froze ──────────────────────────────────────────────────────────────────
// What a frozen page does with a message posted to it: nothing, until it wakes - then it handles
// what waited, in order. Every BroadcastChannel opened from now on remembers the tab it was opened
// in; while that tab is frozen, what arrives for it waits. (Its own posts are not held: a frozen
// tab posts nothing anyway - its run here is held in a tool, or is the run that ends.)
const frozen = new Set<string>()
const waiting = new Map<string, (() => void)[]>()
const RealChannel = globalThis.BroadcastChannel
class FreezableChannel extends RealChannel {
  readonly #tab = tabNow()
  #handler: ((event: MessageEvent) => void) | null = null
  override get onmessage(): ((event: MessageEvent) => void) | null {
    return this.#handler
  }
  override set onmessage(fn: ((event: MessageEvent) => void) | null) {
    this.#handler = fn
    const tab = this.#tab
    super.onmessage =
      fn === null
        ? null
        : (event: MessageEvent) => {
            if (typeof tab === 'string' && frozen.has(tab)) {
              const queue = waiting.get(tab) ?? []
              waiting.set(tab, queue)
              queue.push(() => fn.call(this, event))
            } else fn.call(this, event)
          }
  }
}
globalThis.BroadcastChannel = FreezableChannel as typeof BroadcastChannel
const freeze = (tab: string) => frozen.add(tab)
/** What waits in the frozen tab, handled in order as it wakes (synchronously: done on return). */
const wake = (tab: string) => {
  frozen.delete(tab)
  const queue = waiting.get(tab) ?? []
  waiting.delete(tab)
  for (const handle of queue) handle()
}
const waitingIn = (tab: string) => waiting.get(tab)?.length ?? 0

/** A promise and whether it has settled yet (an `await` on one that never settles hangs). */
const settled = <T>(p: Promise<T>) => {
  const s: { done: boolean; value?: T } = { done: false }
  void p.then((value) => {
    s.done = true
    s.value = value
  })
  return s
}

const plan = (steps: string[]) =>
  JSON.stringify({ thought: 'plan', steps: steps.map((description) => ({ description })) })
let n = 0
const freshDb = () => `send-${(n += 1)}`
const channelOf = (db: string, session = 's') =>
  `@dudko.dev/agent-web/session:${encodeURIComponent(db)}:${encodeURIComponent(session)}`
type Page = ReturnType<typeof spyChannel>
const sent = (page: Page, text: string) =>
  page.messages.find(
    (m) =>
      (m as { t?: string; text?: string }).t === 'send' && (m as { text: string }).text === text,
  ) as { id: string } | undefined
const acks = (page: Page) =>
  page.messages.filter((m) => (m as { t?: string }).t === 'ack') as { id: string; ok: boolean }[]

/** Tab A's agent: one step, one tool call that waits until `release()`, then an answer. */
const runner = async (db: string, extra: Partial<BrowserAgentConfig> = {}) => {
  const held = gate()
  const started = gate()
  const model = scriptedModel((info: CallInfo): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: plan(['Hold on']) }
      case 'executor':
        return info.toolResults === 0
          ? { toolCalls: [{ name: 'hold', args: {} }] }
          : { text: 'held' }
      default:
        return { text: 'the answer' }
    }
  })
  const hold = defineTool({
    description: 'Hold on',
    inputSchema: z.object({}),
    execute: async () => {
      started.open()
      await held.opened
      return { ok: true }
    },
  })
  const agent = await inTab('A', () =>
    createAgent({
      model: model.model,
      tools: { hold },
      memory: new IndexedDBStore({ dbName: db }),
      sessionId: 's',
      ...extra,
    }),
  )
  const events: AgentEvent[] = []
  return {
    calls: model.calls,
    events,
    release: held.open,
    started: started.opened,
    run: (opts: { control?: RunControl } = {}) =>
      inTab('A', () => agent.run('the goal', { onEvent: (e) => events.push(e), ...opts })),
  }
}

/** Tab B watching session `s` of `db`. */
const watcher = (db: string) => {
  const events: AgentEvent[] = []
  const watch = inTab('B', () =>
    watchSession({ dbName: db, sessionId: 's', onEvent: (e) => events.push(e) }),
  )
  return { watch, events }
}

/**
 * A run in tab A, followed from tab B, with a page of the origin on the channel - and tab A then
 * frozen (`freeze`, `wake`). `send` returns the answer as it settles and the request's id.
 */
const frozenRun = async (extra: Partial<BrowserAgentConfig> & { control?: boolean } = {}) => {
  const { control: withControl = true, ...config } = extra
  // A test that failed while A was frozen must not leave the next one's A frozen.
  frozen.clear()
  waiting.clear()
  const db = freshDb()
  const a = await runner(db, config)
  const control = createRunControl()
  const page = spyChannel(channelOf(db))
  const b = watcher(db)
  const run = a.run(withControl ? { control } : {})
  await a.started
  // B follows the run: its replay is in.
  await until(() => b.events.some((e) => e.type === 'run.start'), 'B following the run')
  const announced = page.messages.find((m) => (m as { t?: string }).t === 'run') as {
    from: string
    runId: string
  }
  freeze('A')
  const send = async (text: string) => {
    const answer = settled(b.watch.send(text))
    await until(() => sent(page, text) !== undefined, 'the message, on the channel')
    const request = (sent(page, text) as { id: string }).id
    // ...and waiting in the frozen tab.
    await until(() => waitingIn('A') > 0 && answer.done === false, 'the message, waiting in A')
    return { answer, request }
  }
  return {
    a,
    b,
    db,
    page,
    control,
    run,
    /** Tab A's id and its run's id, as the run announced itself. */
    aTab: announced.from,
    runId: announced.runId,
    send,
    finish: async () => {
      wake('A')
      a.release()
      const result = await run
      b.watch.close()
      page.close()
      return result
    },
  }
}

const deliveredOf = (events: AgentEvent[], text: string) =>
  events.filter(
    (e) =>
      (e.type === 'message.queued' || e.type === 'message.delivered') &&
      (e as { text?: string }).text === text,
  )

// ── the answer is the running tab's ─────────────────────────────────────────────────────────

test('send: a tab frozen mid-run answers after more than 3 s - true, and the run takes the message once', async () => {
  const r = await frozenRun()
  let polls = 0
  const count = () => (polls += 1)
  locks.onQuery.push(count)
  try {
    const { answer } = await r.send('use metric units')
    // Past the 3 s a message used to be given (the library's old bound, ACK_TIMEOUT_MS): a
    // quiet period after the positive signal - the message waits in A.
    const before = polls
    await elapse(3_500)
    assert.equal(answer.done, false, 'no answer yet - "not delivered" would be a lie')
    assert.ok(polls - before >= 2, 'the watcher asked the lock manager meanwhile')
    assert.equal(r.b.watch.state.running, true, 'a frozen tab still holds the session: not gone')
    wake('A')
    await until(() => answer.done, 'the answer, once A woke')
    assert.equal(answer.value, true)
  } finally {
    locks.onQuery.splice(locks.onQuery.indexOf(count), 1)
  }
  r.a.release()
  await r.run
  // Taken once, delivered once, shown to the model once.
  assert.deepEqual(
    deliveredOf(r.a.events, 'use metric units').map((e) => e.type),
    ['message.queued', 'message.delivered'],
  )
  const executor = r.a.calls.filter((c) => stageOf(c) === 'executor')
  assert.match(executor[1].user, /use metric units/)
  assert.deepEqual(r.control.pending(), [])
  r.b.watch.close()
  r.page.close()
})

test('send: the run ends before its frozen tab took the message - false, and nothing takes it later', async () => {
  const r = await frozenRun()
  const { answer, request } = await r.send('too late')
  // A's run goes on to its end; the message still waits in A.
  r.a.release()
  const result = await r.run
  await until(() => answer.done, 'the answer')
  assert.equal(answer.value, false)
  assert.equal(r.b.watch.state.ended, 'done')
  // A wakes with the message: its run is over, nobody answers or takes it.
  wake('A')
  await r.page.drained()
  assert.deepEqual(
    acks(r.page).filter((m) => m.id === request),
    [],
  )
  assert.deepEqual(deliveredOf(r.a.events, 'too late'), [])
  assert.deepEqual(result.undelivered ?? [], [])
  assert.ok(
    r.a.calls.every((c) => !c.user.includes('too late')),
    'the model never saw it',
  )
  r.b.watch.close()
  r.page.close()
})

test('send: the end decides even while the session stays taken (that tab went on to its next run)', async () => {
  const db = freshDb()
  const name = channelOf(db)
  let free: (() => void) | undefined
  void locks.request(name, {}, () => new Promise<void>((r) => (free = r)))
  await until(() => free !== undefined, 'the lock, taken')
  // The page plays the running tab 'h1': it announces run-1 and answers every ask with a replay.
  const page = spyChannel(name)
  page.heard.push((m) => {
    const ask = m as { t?: string; id?: string }
    if (ask.t === 'hello' && ask.id) {
      page.post({
        v: 1,
        from: 'h1',
        runId: 'run-1',
        t: 'replay',
        to: ask.id,
        n: 0,
        ns: [],
        events: [],
      })
    }
  })
  const b = watcher(db)
  page.post({ v: 1, from: 'h1', runId: 'run-1', t: 'run', state: 'running' })
  await until(() => b.watch.state.running, 'following')
  const answer = settled(b.watch.send('hello'))
  await until(() => sent(page, 'hello') !== undefined, 'the message, on the channel')
  // The run ends without having taken it; the tab keeps the session (its follow-up took it).
  page.post({ v: 1, from: 'h1', runId: 'run-1', t: 'run', state: 'idle' })
  await until(() => answer.done, 'the answer')
  assert.equal(answer.value, false)
  assert.ok(locks.held().includes(name), 'the session was taken all along')
  free?.()
  b.watch.close()
  page.close()
})

test("send: the run's tab closes with a message waiting ('gone') - false", async () => {
  const db = freshDb()
  const name = channelOf(db)
  let vanish: (() => void) | undefined
  void locks.request(name, {}, () => new Promise<void>((r) => (vanish = r)))
  await until(() => vanish !== undefined, 'the lock, taken')
  const page = spyChannel(name)
  const b = watcher(db)
  page.post({ v: 1, from: 'h1', runId: 'run-x', t: 'run', state: 'running' })
  await until(() => b.watch.state.running, 'running')
  const answer = settled(b.watch.send('anyone there?'))
  await until(() => sent(page, 'anyone there?') !== undefined, 'the message, on the channel')
  // The tab goes without a word: the browser frees its lock.
  vanish?.()
  await until(() => answer.done, 'the answer')
  assert.equal(answer.value, false)
  assert.equal(b.watch.state.ended, 'gone')
  b.watch.close()
  page.close()
})

test('send: close() answers false at once - the frozen tab may still take it (the watch no longer knows)', async () => {
  const r = await frozenRun()
  const { answer } = await r.send('before I go')
  r.b.watch.close()
  await until(() => answer.done, 'the answer')
  assert.equal(answer.value, false)
  wake('A')
  assert.deepEqual(r.control.pending(), ['before I go'], 'what close() means: unknown, not refused')
  await r.finish()
})

// ── untrusted input: only the run's own tab decides ─────────────────────────────────────────
// Each forgery is posted while the run's tab is frozen; then the page answers a second message of
// B's under tab A's id (what no guard can stop: the channel carries no sender identity) - once
// that answer is in, B has read everything the page posted before it. Only then is the first
// message looked at, and A woken.

const forgeries: [
  string,
  (r: Awaited<ReturnType<typeof frozenRun>>, request: string) => void,
  { control: boolean; expected: boolean },
][] = [
  [
    'a refusal under another tab’s id (the message would get a second owner)',
    (r, request) => r.page.post({ v: 1, from: 'p1', t: 'ack', id: request, ok: false }),
    { control: true, expected: true },
  ],
  [
    'an acceptance under another tab’s id (the message would be lost)',
    (r, request) => r.page.post({ v: 1, from: 'p1', t: 'ack', id: request, ok: true }),
    // A run without a control refuses it, once awake.
    { control: false, expected: false },
  ],
  [
    'the run’s end under another tab’s id',
    (r) => r.page.post({ v: 1, from: 'p1', runId: r.runId, t: 'run', state: 'idle' }),
    { control: true, expected: true },
  ],
  [
    'the end of another run, under the run’s own tab id',
    (r) => r.page.post({ v: 1, from: r.aTab, runId: 'another-run', t: 'run', state: 'idle' }),
    { control: true, expected: true },
  ],
  [
    'a new run announced',
    (r) => r.page.post({ v: 1, from: 'p1', runId: 'run-2', t: 'run', state: 'running' }),
    { control: true, expected: true },
  ],
]

for (const [what, forge, { control, expected }] of forgeries) {
  test(`send guard: ${what} decides nothing - the run's own answer does`, async () => {
    const r = await frozenRun({ control })
    const { answer, request } = await r.send('the message')
    forge(r, request)
    const probe = settled(r.b.watch.send('probe'))
    await until(() => sent(r.page, 'probe') !== undefined, 'the probe, on the channel')
    const probeId = (sent(r.page, 'probe') as { id: string }).id
    // Under A's id, and under the forger's (a new run announced under it is the run in view).
    r.page.post({ v: 1, from: r.aTab, t: 'ack', id: probeId, ok: true })
    r.page.post({ v: 1, from: 'p1', t: 'ack', id: probeId, ok: true })
    await until(() => probe.done, 'B to have read the forgery')
    assert.equal(answer.done, false, 'still waiting for the run’s own answer')
    assert.equal(r.b.watch.state.running, true, 'and B still sees a run going')
    wake('A')
    await until(() => answer.done, 'the run’s answer')
    assert.equal(answer.value, expected)
    await r.finish()
    assert.equal(
      deliveredOf(r.a.events, 'the message').length,
      expected ? 2 : 0,
      expected ? 'taken and delivered, once' : 'refused: never queued',
    )
  })
}
