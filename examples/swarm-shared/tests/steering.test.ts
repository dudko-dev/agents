// The worker's side of steering (steering.ts): the list read before the run starts and while it
// lasts, each message sent once and in order, what a resumed run has already never sent again,
// the core's events tagged with the swarm's ids, and the count the turn reports.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSteering, type ISteerControl } from '../src/steering.ts'
import type { IUserMessage } from '../src/session-types.ts'

const m = (id: string, text = `t-${id}`): IUserMessage => ({ id, text, at: 1 })

// A control as the core's behaves: `send` queues (false once the run is over), queued events in
// send order.
const fakeControl = () => {
  const sent: { text: string; context?: unknown }[] = []
  let over = false
  const control: ISteerControl = {
    send: (text, options) => {
      if (over) return false
      sent.push({ text, ...(options?.context ? { context: options.context } : {}) })
      return true
    },
  }
  return { control, sent, end: () => (over = true) }
}

// A list the test grows, read as steeringFor reads it; a manual clock for the reads.
const listOf = (initial: IUserMessage[]) => {
  const list = [...initial]
  const reads: number[] = []
  let gone = false
  return {
    list,
    reads,
    gone: () => (gone = true),
    fetch: async (from: number) => {
      reads.push(from)
      return gone ? undefined : list.slice(from)
    },
  }
}
const manualSleep = () => {
  let wake: (() => void) | undefined
  return {
    sleep: (_ms: number, signal: AbortSignal) =>
      new Promise<void>((r) => {
        wake = r
        signal.addEventListener('abort', () => r(), { once: true })
      }),
    tick: async () => {
      const w = wake
      wake = undefined
      w?.()
      for (let i = 0; i < 5; i++) await Promise.resolve()
      await new Promise((r) => setImmediate(r))
    },
  }
}

test('a fresh run: everything on the list is sent, in order, once; later ones as they come', async () => {
  const c = fakeControl()
  const l = listOf([m('a'), m('b')])
  const clock = manualSleep()
  const s = createSteering({ control: c.control, fetch: l.fetch, base: 0, sleep: clock.sleep })
  await s.start()
  assert.deepEqual(
    c.sent.map((x) => x.text),
    ['t-a', 't-b'],
  )
  await clock.tick()
  assert.deepEqual(l.reads, [0, 2], 'the next read asks after what it has')
  l.list.push(m('c'))
  await clock.tick()
  assert.deepEqual(
    c.sent.map((x) => x.text),
    ['t-a', 't-b', 't-c'],
  )
  await s.stop()
})

test('a repeat in a read is never sent again (each id at most once)', async () => {
  const c = fakeControl()
  const clock = manualSleep()
  let answers = [[m('a')], [m('a'), m('b')]]
  const s = createSteering({
    control: c.control,
    fetch: async () => answers.shift() ?? [],
    base: 0,
    sleep: clock.sleep,
  })
  await s.start()
  await clock.tick()
  assert.deepEqual(
    c.sent.map((x) => x.text),
    ['t-a', 't-b'],
  )
  answers = []
  await s.stop()
})

test('a resumed run: the first `base` it already has are never sent; the rest are, in order', async () => {
  const c = fakeControl()
  const l = listOf([m('a'), m('b'), m('c')])
  const s = createSteering({
    control: c.control,
    fetch: l.fetch,
    base: 2,
    sleep: manualSleep().sleep,
  })
  await s.start()
  assert.deepEqual(
    c.sent.map((x) => x.text),
    ['t-c'],
  )
  assert.equal(s.delivered(), 2, 'what it had counts')
  await s.stop()
})

test('events: queued / delivered get the swarm id; the count and the texts are what was delivered', async () => {
  const c = fakeControl()
  const l = listOf([m('a'), m('b'), m('c')])
  const s = createSteering({
    control: c.control,
    fetch: l.fetch,
    base: 1,
    sleep: manualSleep().sleep,
  })
  await s.start()
  // b and c were sent: the core announces them in send order, with ids of its own.
  assert.deepEqual(s.event({ type: 'message.queued', id: 'msg-1', text: 't-b' }), {
    type: 'message.queued',
    id: 'msg-1',
    text: 't-b',
    messageId: 'b',
  })
  s.event({ type: 'message.queued', id: 'msg-2', text: 't-c' })
  assert.deepEqual(s.event({ type: 'message.delivered', id: 'msg-1', text: 't-b', at: 'round' }), {
    type: 'message.delivered',
    id: 'msg-1',
    text: 't-b',
    at: 'round',
    messageId: 'b',
  })
  // Another event, or a delivery of something not sent here, passes as it is.
  const other = { type: 'message.delivered', id: 'msg-9', text: 'x' }
  assert.equal(s.event(other), other)
  assert.equal(s.delivered(), 2, 'a (had) + b; c was never delivered')
  assert.deepEqual(s.deliveredIds(), ['a', 'b'])
  await s.stop()
})

test('the run is over (send refused): nothing more is sent, the rest is not counted', async () => {
  const c = fakeControl()
  const l = listOf([m('a')])
  const clock = manualSleep()
  const s = createSteering({ control: c.control, fetch: l.fetch, base: 0, sleep: clock.sleep })
  await s.start()
  c.end()
  l.list.push(m('b'))
  await clock.tick()
  assert.deepEqual(
    c.sent.map((x) => x.text),
    ['t-a'],
  )
  assert.equal(s.delivered(), 0)
  const reads = l.reads.length
  l.list.push(m('c'))
  await clock.tick()
  assert.equal(l.reads.length, reads, 'no read once the run refused one')
  await s.stop()
})

test('a stale worker (the turn no longer runs here) stops reading and sends nothing', async () => {
  const c = fakeControl()
  const l = listOf([m('a')])
  l.gone()
  const clock = manualSleep()
  const s = createSteering({ control: c.control, fetch: l.fetch, base: 0, sleep: clock.sleep })
  await s.start()
  await clock.tick()
  assert.deepEqual(c.sent, [])
  assert.deepEqual(l.reads, [0], 'no read after the first said gone')
  await s.stop()
})

test('a failed read is retried by the next; nothing is sent from a list never read', async () => {
  const c = fakeControl()
  const clock = manualSleep()
  const errors: unknown[] = []
  let fail = true
  const s = createSteering({
    control: c.control,
    fetch: async (from) => {
      if (fail) throw new Error('unreachable')
      return [m('a'), m('b')].slice(from)
    },
    base: 1,
    sleep: clock.sleep,
    onError: (e) => errors.push(e),
  })
  await s.start()
  assert.equal(errors.length, 1)
  assert.equal(s.delivered(), 1, 'the snapshot count stands')
  assert.equal(s.deliveredIds(), undefined, 'ids unknown')
  fail = false
  await clock.tick()
  assert.deepEqual(
    c.sent.map((x) => x.text),
    ['t-b'],
    'from the start of the list, minus what the run has',
  )
  await s.stop()
})

test("a message's page context goes with it", async () => {
  const c = fakeControl()
  const s = createSteering({
    control: c.control,
    fetch: async () => [{ ...m('a'), context: { path: '/x' } }],
    base: 0,
    sleep: manualSleep().sleep,
  })
  await s.start()
  assert.deepEqual(c.sent, [{ text: 't-a', context: { path: '/x' } }])
  await s.stop()
})

test('a run that is reading announces a message inside send: its event still gets the swarm id', async () => {
  const events: unknown[] = []
  let seq = 0
  // As the core's control behaves once its run started: send emits message.queued at once.
  let steering: ReturnType<typeof createSteering> | undefined
  const control: ISteerControl = {
    send: (text) => {
      events.push(steering!.event({ type: 'message.queued', id: `msg-${(seq += 1)}`, text }))
      return true
    },
  }
  steering = createSteering({
    control,
    fetch: async () => [m('a'), m('b')],
    base: 0,
    sleep: manualSleep().sleep,
  })
  await steering.start()
  assert.deepEqual(
    events.map((e) => (e as { messageId?: string }).messageId),
    ['a', 'b'],
  )
  await steering.stop()
})

test('back-off: each read that brings nothing doubles the wait up to the cap; a new message resets it', async () => {
  const c = fakeControl()
  const l = listOf([])
  const clock = manualSleep()
  const waits: number[] = []
  const s = createSteering({
    control: c.control,
    fetch: l.fetch,
    base: 0,
    intervalMs: 1000,
    maxIntervalMs: 5000,
    sleep: (ms, signal) => {
      waits.push(ms)
      return clock.sleep(ms, signal)
    },
  })
  await s.start()
  for (let i = 0; i < 4; i++) await clock.tick()
  l.list.push(m('a'))
  await clock.tick()
  await clock.tick()
  assert.deepEqual(waits, [1000, 2000, 4000, 5000, 5000, 1000, 2000])
  assert.deepEqual(c.sent, [{ text: 't-a' }])
  await s.stop()
  // Without a cap the interval is fixed.
  const fixed: number[] = []
  const f = createSteering({
    control: fakeControl().control,
    fetch: listOf([]).fetch,
    base: 0,
    intervalMs: 1000,
    sleep: (ms, signal) => {
      fixed.push(ms)
      return clock.sleep(ms, signal)
    },
  })
  await f.start()
  await clock.tick()
  await clock.tick()
  assert.deepEqual(fixed, [1000, 1000, 1000])
  await f.stop()
})

// Resolves with `true` when `p` settles before a generous guard (a hang guard, not a timing).
const settlesSoon = (p: Promise<unknown>): Promise<boolean> =>
  Promise.race([p.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 2000))])

test('a hung read holds neither the start nor the stop: it is given up (an error), the next one tries again', async () => {
  const c = fakeControl()
  const errors: unknown[] = []
  let calls = 0
  let answerLate: (list: IUserMessage[]) => void = () => {}
  const signals: AbortSignal[] = []
  const clock = manualSleep()
  const s = createSteering({
    control: c.control,
    fetch: (_from, signal) => {
      calls += 1
      signals.push(signal)
      // The first read never answers; the second answers only after the stop.
      return new Promise((r) => {
        if (calls === 2) answerLate = r
      })
    },
    base: 0,
    readTimeoutMs: 10,
    sleep: clock.sleep,
    onError: (e) => errors.push(e),
  })
  assert.ok(await settlesSoon(s.start()), 'the run starts')
  assert.equal(errors.length, 1)
  assert.match(String(errors[0]), /took over 10 ms/)
  void clock.tick()
  await new Promise((r) => setImmediate(r))
  assert.equal(calls, 2, 'the next tick reads again')
  assert.ok(await settlesSoon(s.stop()), 'the stop does not wait for the read in flight')
  assert.ok(signals[1]!.aborted, 'the read is told')
  answerLate([m('late')])
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(c.sent, [], 'what a read answers after the stop is not sent')
  assert.equal(errors.length, 1, 'the stop is not an error')
})
