// The live side of the event stream (src/feed.ts) with the listener played by the test: nothing
// is missed between a stream's replay and its listener coming up, one listener serves every
// reader of a stream, a listener that fails is made again while its readers read the log
// themselves, and closing ends everything.
//
// No test here waits on a clock: the feed's timers are a scheduler the test moves
// (helpers/timers.ts), so "a short wait", "its time" and "after the backoff" are steps of the
// test, and which timer is pending is exact.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createFirestoreFeed, type ITimers, type Watch } from '../src/feed.ts'
import { manualTimers, settle } from './helpers/timers.ts'

interface IFakeWatch {
  watch: Watch
  // The listeners open now, by stream.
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
  createFirestoreFeed({ after: async () => [], watch: w.watch, maxBackoffMs: 50, timers })

// A wait that has not answered yet (its timer is pending): the test moves the time to end it.
const stateOf = async (p: Promise<string>): Promise<string> => {
  await settle()
  return Promise.race([p, Promise.resolve('waiting')])
}

test('no gap: a subscription is "notified" until its listener is up, then once more - and only then waits', async () => {
  const w = fakeWatch()
  const timers = manualTimers()
  const feed = feedOf(w, timers)
  const sub = feed.subscribe('s1')
  assert.deepEqual(w.started, ['s1'], 'the listener is asked for at once')
  // The listener is not up yet: the reader does not block - a wait is the short "early" one
  // (100 ms), whatever it was asked for, and the reader goes on reading the log.
  for (let i = 0; i < 2; i++) {
    const early = sub.wait(5000)
    assert.equal(await stateOf(early), 'waiting')
    assert.deepEqual(timers.pending(), [100], 'the short wait, not the 5000 ms asked for')
    await timers.run(100)
    assert.equal(await early, 'notified')
  }
  // Its first snapshot: whatever was stored before it is found by one more read.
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

test('one listener per stream, shared by its readers; the last one to leave stops it', async () => {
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
  // A reader that comes back gets a listener again.
  feed.subscribe('s1').close()
  assert.deepEqual(w.started, ['s1', 's1/item', 's1'])
})

test('a listener that ends is made again; meanwhile its readers are woken and the feed says it is down', async () => {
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
  // The listener is made again after its backoff (50 ms here: the cap); until then a wait is the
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

test('a wait ends with its signal; closing the feed ends every subscription and listener', async () => {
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
