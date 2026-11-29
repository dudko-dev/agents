// The live side of the event stream (src/feed.ts) with the poller played by the test: nothing
// is missed between a stream's replay and its poller coming up, one poller serves every
// reader of a stream, a poller that fails is made again while its readers read the log
// themselves, and closing ends everything.
//
// No test here waits on a clock: the feed's and the poll's timers are a scheduler the test
// moves (`manualTimers`), so "after a poll interval" is a step of the test, and the number of
// reads is exact.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ICursor, IStreamRow } from 'swarm-shared'
import { SUBAGENT_MARKER_SEQ, SUBAGENT_MARKER_SPAN } from 'swarm-shared/workflow'
import {
  createPollingFeed,
  follows,
  pollingWatch,
  settledRead,
  type ITimers,
  type Watch,
} from '../src/feed.ts'
import { TURN_END_ATTEMPT } from '../src/store.ts'

interface IManualTimers extends ITimers {
  // Move the time on, firing every timer that falls due on the way, in order; what each timer
  // started (a read, a wake) has finished before the next one fires.
  run: (ms: number) => Promise<void>
  // The delays of the timers pending now, soonest first.
  pending: () => number[]
  now: () => number
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r))
}

const manualTimers = (): IManualTimers => {
  let now = 0
  let seq = 0
  const timers = new Map<number, { at: number; fire: () => void }>()
  return {
    set: (fire, ms) => {
      seq += 1
      timers.set(seq, { at: now + Math.max(0, ms), fire })
      return seq
    },
    clear: (handle) => void timers.delete(handle as number),
    run: async (ms) => {
      const end = now + ms
      await settle()
      for (;;) {
        let next: [number, { at: number; fire: () => void }] | undefined
        for (const entry of timers) {
          if (entry[1].at <= end && (!next || entry[1].at < next[1].at)) next = entry
        }
        if (!next) break
        timers.delete(next[0])
        now = next[1].at
        next[1].fire()
        await settle()
      }
      now = end
    },
    pending: () => [...timers.values()].map((t) => t.at - now).sort((a, b) => a - b),
    now: () => now,
  }
}

interface IFakeWatch {
  watch: Watch
  // The pollers open now, by stream.
  open: Map<string, { change: () => void; fail: (err: unknown) => void }>
  started: string[]
  stopped: string[]
}

const fakeWatch = (): IFakeWatch => {
  const open: IFakeWatch['open'] = new Map()
  const started: string[] = []
  const stopped: string[] = []
  return {
    open,
    started,
    stopped,
    watch: (stream, onChange, onError) => {
      started.push(stream)
      open.set(stream, { change: onChange, fail: onError })
      return () => {
        stopped.push(stream)
        open.delete(stream)
      }
    },
  }
}

const feedOf = (w: IFakeWatch, timers: ITimers) =>
  createPollingFeed({ after: async () => [], watch: w.watch, maxBackoffMs: 50, timers })

// A wait that has not answered yet (its timer is pending): the test moves the time to end it.
const stateOf = async (p: Promise<string>): Promise<string> => {
  await settle()
  return Promise.race([p, Promise.resolve('waiting')])
}

test('no gap: a subscription is "notified" until its poller is up, then once more - and only then waits', async () => {
  const w = fakeWatch()
  const timers = manualTimers()
  const feed = feedOf(w, timers)
  const sub = feed.subscribe('s1')
  assert.deepEqual(w.started, ['s1'], 'the poller is asked for at once')
  // The poller is not up yet: a wait is the short "early" one (100 ms), whatever it was asked
  // for - the reader goes on reading the log.
  for (let i = 0; i < 2; i++) {
    const early = sub.wait(5000)
    assert.equal(await stateOf(early), 'waiting')
    assert.deepEqual(timers.pending(), [100])
    await timers.run(100)
    assert.equal(await early, 'notified')
  }
  // Its first answer: whatever was stored before it is found by one more read.
  w.open.get('s1')!.change()
  assert.equal(await sub.wait(5000), 'notified')
  // From here on a wait waits: for a new event, or its time.
  const quiet = sub.wait(60)
  assert.equal(await stateOf(quiet), 'waiting')
  assert.deepEqual(timers.pending(), [60])
  await timers.run(60)
  assert.equal(await quiet, 'timeout')
  const woken = sub.wait(5000)
  assert.equal(await stateOf(woken), 'waiting')
  w.open.get('s1')!.change()
  assert.equal(await woken, 'notified')
  assert.deepEqual(timers.pending(), [], 'its timer is taken down')
  // An event that came between two waits is not lost.
  w.open.get('s1')!.change()
  assert.equal(await sub.wait(5000), 'notified')
  const again = sub.wait(30)
  await timers.run(30)
  assert.equal(await again, 'timeout')
  sub.close()
  assert.equal(await sub.wait(5000), 'closed')
})

test('one poller per stream, shared by its readers; the last one to leave stops it', async () => {
  const w = fakeWatch()
  const timers = manualTimers()
  const feed = feedOf(w, timers)
  const a = feed.subscribe('s1')
  const b = feed.subscribe('s1')
  const c = feed.subscribe('s1/item')
  assert.deepEqual(w.started, ['s1', 's1/item'])
  assert.equal(feed.open(), 3)
  assert.equal(feed.listeners(), 2)
  w.open.get('s1')!.change()
  w.open.get('s1/item')!.change()
  assert.equal(await a.wait(1000), 'notified')
  assert.equal(await b.wait(1000), 'notified')
  assert.equal(await c.wait(1000), 'notified')
  // One event wakes both readers of the stream, and nobody else.
  const waits = [a.wait(1000), b.wait(1000), c.wait(150)]
  w.open.get('s1')!.change()
  assert.equal(await waits[0], 'notified')
  assert.equal(await waits[1], 'notified')
  assert.equal(await stateOf(waits[2]!), 'waiting', "the other stream's reader sleeps on")
  await timers.run(150)
  assert.equal(await waits[2], 'timeout')
  a.close()
  assert.deepEqual(w.stopped, [], 'another reader is still there')
  assert.equal(feed.open(), 2)
  b.close()
  b.close()
  assert.deepEqual(w.stopped, ['s1'])
  assert.equal(feed.open(), 1)
  c.close()
  assert.equal(feed.open(), 0)
  assert.equal(feed.listeners(), 0)
  // A reader that comes back gets a poller again.
  feed.subscribe('s1').close()
  assert.deepEqual(w.started, ['s1', 's1/item', 's1'])
})

test('a poller that ends is made again; meanwhile its readers are woken and the feed says it is down', async () => {
  const w = fakeWatch()
  const timers = manualTimers()
  const feed = feedOf(w, timers)
  const sub = feed.subscribe('s1')
  w.open.get('s1')!.change()
  assert.equal(await sub.wait(1000), 'notified')
  assert.equal(feed.ready(), true)
  const waiting = sub.wait(5000)
  w.open.get('s1')!.fail(new Error('the stream broke'))
  assert.equal(await waiting, 'notified', 'woken: it reads the log itself')
  assert.equal(feed.ready(), false)
  // The poller is made again after its backoff (50 ms here: the cap); until then a wait is the
  // short one (200 ms after one failure), not a block.
  assert.deepEqual(timers.pending(), [50])
  const early = sub.wait(5000)
  assert.deepEqual(timers.pending(), [50, 200])
  await timers.run(50)
  assert.deepEqual(w.started, ['s1', 's1'], 'listened again')
  w.open.get('s1')!.change()
  assert.equal(feed.ready(), true)
  assert.equal(await early, 'notified')
  const quiet = sub.wait(40)
  await timers.run(40)
  assert.equal(await quiet, 'timeout')
  sub.close()
  assert.deepEqual(timers.pending(), [])
})

test('a wait ends with its signal; closing the feed ends every subscription and poller', async () => {
  const w = fakeWatch()
  const timers = manualTimers()
  const feed = feedOf(w, timers)
  const a = feed.subscribe('s1')
  w.open.get('s1')!.change()
  await a.wait(1000)
  const ac = new AbortController()
  const waiting = a.wait(5000, ac.signal)
  ac.abort()
  assert.equal(await waiting, 'closed')
  assert.equal(await a.wait(5000, ac.signal), 'closed', 'aborted already')
  const b = feed.subscribe('s2')
  w.open.get('s2')!.change()
  assert.equal(await b.wait(1000), 'notified')
  const pending = [a.wait(5000), b.wait(5000)]
  feed.close()
  assert.deepEqual(await Promise.all(pending), ['closed', 'closed'])
  assert.equal(feed.open(), 0)
  assert.equal(w.open.size, 0)
  assert.deepEqual(timers.pending(), [], 'no timer is left')
  assert.equal(await a.wait(1000), 'closed')
  // Nothing listens after a close.
  feed.subscribe('s3')
  assert.deepEqual(w.started, ['s1', 's2'])
})

// --- the poll itself ----------------------------------------------------------------------------------

test('a poll notifies for its first answer and for every change of the newest key - not otherwise', async () => {
  let head: string | undefined
  let reads = 0
  const timers = manualTimers()
  const watch = pollingWatch(
    async () => {
      reads += 1
      return head
    },
    { pollMs: 10, idleMs: 10, timers, now: timers.now },
  )
  let changes = 0
  const stop = watch(
    's1',
    () => (changes += 1),
    () => assert.fail('no error'),
  )
  await timers.run(0)
  assert.deepEqual([reads, changes], [1, 1], 'the first answer (an empty stream is an answer)')
  await timers.run(30)
  assert.deepEqual([reads, changes], [4, 1], 'it keeps asking: one read per interval')
  head = 'evt/_/0000000001:0000000001:0000000001'
  await timers.run(10)
  assert.deepEqual([reads, changes], [5, 2])
  await timers.run(30)
  assert.deepEqual([reads, changes], [8, 2], 'the same key: nothing new')
  head = 'evt/_/0000000001:0000000001:0000000002'
  await timers.run(10)
  assert.deepEqual([reads, changes], [9, 3])
  stop()
  assert.deepEqual(timers.pending(), [], 'stopped: its timer is taken down')
  head = 'evt/_/0000000002:0000000000:0000000000'
  await timers.run(100)
  assert.deepEqual([reads, changes], [9, 3], 'it asks no more')
})

test('a quiet stream is polled at the idle pace, a moving one at the fast pace', async () => {
  let reads = 0
  let head = 'a'
  const timers = manualTimers()
  const watch = pollingWatch(
    async () => {
      reads += 1
      return head
    },
    // A stream counts as moving for five seconds after its last change.
    { pollMs: 5, idleMs: 400, timers, now: timers.now },
  )
  const stop = watch(
    's1',
    () => {},
    () => {},
  )
  await timers.run(0)
  assert.equal(reads, 1)
  await timers.run(100)
  assert.equal(reads, 21, 'while it moves: a read every 5 ms')
  // Nothing new for five seconds: the pace drops to one read every 400 ms.
  await timers.run(4900)
  const quiet = reads
  assert.deepEqual(timers.pending(), [400], 'the next read is an idle interval away')
  await timers.run(1200)
  assert.equal(reads - quiet, 3, 'while it is quiet: a read every 400 ms')
  // A change brings the fast pace back.
  head = 'b'
  await timers.run(400)
  const moving = reads
  assert.deepEqual(timers.pending(), [5])
  await timers.run(100)
  assert.equal(reads - moving, 20, 'fast again')
  stop()
})

test('a poll that fails ends its watch with the error (the feed makes another)', async () => {
  const errors: unknown[] = []
  let reads = 0
  const timers = manualTimers()
  const watch = pollingWatch(
    async () => {
      reads += 1
      throw new Error('ProvisionedThroughputExceededException')
    },
    { pollMs: 5, idleMs: 5, timers, now: timers.now },
  )
  watch(
    's1',
    () => assert.fail('no change'),
    (err) => errors.push(err),
  )
  await timers.run(50)
  assert.equal(errors.length, 1)
  assert.equal(reads, 1, 'it does not go on by itself')
  assert.deepEqual(timers.pending(), [])
})

// The whole of it: a feed over a poll, with a stream that gets an event between two polls.
test('a reader of a polled stream is woken by the poll that sees the event - and reads nothing it has', async () => {
  let head: string | undefined
  let reads = 0
  const timers = manualTimers()
  const feed = createPollingFeed({
    after: async () => [],
    watch: pollingWatch(
      async () => {
        reads += 1
        return head
      },
      { pollMs: 15, idleMs: 15, timers, now: timers.now },
    ),
    timers,
  })
  const sub = feed.subscribe('s1')
  // The poller's first answer: one "notified" for it.
  await timers.run(0)
  assert.equal(reads, 1)
  assert.equal(await sub.wait(1000), 'notified')
  const waiting = sub.wait(2000)
  assert.equal(await stateOf(waiting), 'waiting')
  head = 'k1'
  // The very next poll sees it.
  await timers.run(15)
  assert.equal(reads, 2)
  assert.equal(await waiting, 'notified')
  const quiet = sub.wait(60)
  await timers.run(60)
  assert.equal(await quiet, 'timeout', 'nothing new')
  sub.close()
  feed.close()
  assert.deepEqual(timers.pending(), [])
})

// --- no hole (review H2) ---------------------------------------------------------------------------
//
// DynamoDB's Query is read-committed per item: while a batch of events commits (up to 90 rows in
// one TransactWriteItems), a query may see some of its rows and not others. DynamoDB Local
// cannot show it; a read the test scripts can.

const START = { turn: 0, attempt: 0, seq: 0 }
const END = TURN_END_ATTEMPT
const S = SUBAGENT_MARKER_SEQ
const E = SUBAGENT_MARKER_SEQ + SUBAGENT_MARKER_SPAN
const rowOf = (turn: number, attempt: number, seq: number): IStreamRow => ({
  cursor: { turn, attempt, seq },
  json: '{}',
})
const keys = (rows: IStreamRow[]): string[] =>
  rows.map((r) => `${r.cursor.turn}:${r.cursor.attempt}:${r.cursor.seq}`)

// A read the test scripts: each call answers the next of `answers` (the last one from then on).
const scriptedRead = (answers: IStreamRow[][]) => {
  const calls: ICursor[] = []
  const pauses: number[] = []
  return {
    calls,
    pauses,
    read: async (_stream: string, after: ICursor): Promise<IStreamRow[]> => {
      calls.push(after)
      return answers[Math.min(calls.length, answers.length) - 1]!
    },
    sleep: async (ms: number) => void pauses.push(ms),
  }
}

test('a read during a commit that sees rows 1, 2 and 5 of a batch is read again: 3 and 4 are never skipped', async () => {
  const whole = [rowOf(1, 0, 0), ...[1, 2, 3, 4, 5].map((n) => rowOf(1, 1, n))]
  const partial = [whole[0]!, whole[1]!, whole[2]!, whole[5]!]
  const r = scriptedRead([partial, whole])
  const got = await settledRead(r.read, { sleep: r.sleep })('s1', START, 100)
  assert.deepEqual(keys(got), keys(whole))
  assert.equal(r.calls.length, 2, 'one read more')
  assert.deepEqual(r.pauses, [100], 'a moment later')
  // A read with no hole costs nothing more.
  const once = scriptedRead([whole])
  assert.deepEqual(
    keys(await settledRead(once.read, { sleep: once.sleep })('s1', START, 100)),
    keys(whole),
  )
  assert.equal(once.calls.length, 1)
})

test('where a hole is: a lane is numbered by one from its base; a turn.started stands alone', () => {
  const c = (turn: number, attempt: number, seq: number): ICursor => ({ turn, attempt, seq })
  // The attempt's own events.
  assert.equal(follows(c(1, 1, 4), c(1, 1, 5)), true)
  assert.equal(follows(c(1, 1, 4), c(1, 1, 6)), false, 'a row between them is missing')
  assert.equal(follows(c(1, 0, 0), c(1, 1, 1)), true, "an attempt's first event")
  assert.equal(follows(c(1, 0, 0), c(1, 1, 2)), false, 'its first event is missing')
  assert.equal(follows(c(1, 1, 9), c(1, 2, 1)), true, 'the next attempt starts at 1')
  assert.equal(follows(c(1, 1, 9), c(1, 2, 3)), false)
  // The child markers of a park: the starts (one transaction), then the ends.
  assert.equal(follows(c(1, 1, 9), c(1, 1, S)), true)
  assert.equal(follows(c(1, 1, 9), c(1, 1, S + 1)), false, 'the first start is missing')
  assert.equal(follows(c(1, 1, S + 1), c(1, 1, S + 2)), true)
  assert.equal(follows(c(1, 1, S + 1), c(1, 1, E)), true)
  assert.equal(follows(c(1, 1, S + 1), c(1, 1, E + 1)), false)
  assert.equal(follows(c(1, 1, E), c(1, 1, E + 1)), true)
  // Turn markers.
  assert.equal(follows(START, c(1, 0, 0)), true)
  assert.equal(follows(c(1, 1, 3), c(1, END, 0)), true)
  assert.equal(follows(c(1, END, 0), c(2, 0, 0)), true)
  // From a cursor a client sent (Last-Event-ID): the same rules.
  assert.equal(follows(c(1, 1, 7), c(1, 1, 8)), true)
  assert.equal(follows(c(1, 1, 7), c(1, 1, 10)), false)
})

test("a turn.ended read last is taken only once a second read agrees - the commit that wrote it may also hold that turn's last child markers", async () => {
  // A stop while two children run: one transition ends the turn and writes their `*.ended`.
  const before = [rowOf(1, 1, 1), rowOf(1, 1, S), rowOf(1, 1, S + 1)]
  const during = [...before, rowOf(1, END, 0)]
  const whole = [...before, rowOf(1, 1, E), rowOf(1, 1, E + 1), rowOf(1, END, 0)]
  const r = scriptedRead([during, whole, whole])
  const got = await settledRead(r.read, { sleep: r.sleep })(
    's1',
    { turn: 1, attempt: 0, seq: 0 },
    100,
  )
  assert.deepEqual(keys(got), keys(whole), 'the child markers are not skipped')
  assert.equal(r.calls.length, 3, 'read until two reads agree')
  // One that rows of a later turn follow is long committed: no read more.
  const later = [rowOf(1, 1, 1), rowOf(1, END, 0), rowOf(2, 0, 0)]
  const once = scriptedRead([later])
  assert.deepEqual(keys(await settledRead(once.read, { sleep: once.sleep })('s1', START, 100)), [
    '1:1:1',
    `1:${END}:0`,
    '2:0:0',
  ])
  assert.equal(once.calls.length, 1)
})

test('a hole that stays (a batch its writer gave up on) is passed after the last read, and said', async () => {
  const holed = [rowOf(1, 0, 0), rowOf(1, 1, 1), rowOf(1, 1, 4), rowOf(1, 1, 5)]
  const r = scriptedRead([holed])
  const said: Record<string, unknown>[] = []
  const got = await settledRead(r.read, {
    sleep: r.sleep,
    reads: 4,
    log: (_m, fields) => void said.push(fields ?? {}),
  })('s1', START, 100)
  assert.deepEqual(keys(got), keys(holed), 'not stuck for ever')
  assert.equal(r.calls.length, 4)
  assert.deepEqual(said, [{ stream: 's1', at: '1:1:4' }])
})
