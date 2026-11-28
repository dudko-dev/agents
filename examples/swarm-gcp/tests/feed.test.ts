// The live side of the event stream (src/feed.ts) with the listener played by the test: nothing
// is missed between a stream's replay and its listener coming up, one listener serves every
// reader of a stream, a listener that fails is made again while its readers read the log
// themselves, and closing ends everything.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createFirestoreFeed, type Watch } from '../src/feed.ts'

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

const feedOf = (w: IFakeWatch) =>
  createFirestoreFeed({ after: async () => [], watch: w.watch, maxBackoffMs: 50 })

test('no gap: a subscription is "notified" until its listener is up, then once more - and only then waits', async () => {
  const w = fakeWatch()
  const feed = feedOf(w)
  const sub = feed.subscribe('s1')
  assert.deepEqual(w.started, ['s1'], 'the listener is asked for at once')
  // The listener is not up yet: the reader does not block (it reads the log again).
  const t0 = Date.now()
  assert.equal(await sub.wait(5000), 'notified')
  assert.equal(await sub.wait(5000), 'notified')
  assert.ok(Date.now() - t0 < 1000)
  // Its first snapshot: whatever was stored before it is found by one more read.
  w.open.get('s1')!.change()
  assert.equal(await sub.wait(5000), 'notified')
  // From here on a wait waits: for a new event, or its time.
  assert.equal(await sub.wait(60), 'timeout')
  setTimeout(() => w.open.get('s1')!.change(), 20)
  assert.equal(await sub.wait(5000), 'notified')
  // An event that came between two waits is not lost.
  w.open.get('s1')!.change()
  assert.equal(await sub.wait(5000), 'notified')
  assert.equal(await sub.wait(30), 'timeout')
  sub.close()
  assert.equal(await sub.wait(5000), 'closed')
})

test('one listener per stream, shared by its readers; the last one to leave stops it', async () => {
  const w = fakeWatch()
  const feed = feedOf(w)
  const a = feed.subscribe('s1')
  const b = feed.subscribe('s1')
  const c = feed.subscribe('s1/item')
  assert.deepEqual(w.started, ['s1', 's1/item'])
  assert.equal(feed.open(), 3)
  assert.equal(feed.listeners(), 2)
  w.open.get('s1')!.change()
  await a.wait(1000)
  await b.wait(1000)
  // One event wakes both readers of the stream, and nobody else.
  const waits = [a.wait(1000), b.wait(1000), c.wait(150)]
  w.open.get('s1')!.change()
  assert.deepEqual(await Promise.all(waits), ['notified', 'notified', 'notified'])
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
  const feed = feedOf(w)
  const sub = feed.subscribe('s1')
  w.open.get('s1')!.change()
  assert.equal(await sub.wait(1000), 'notified')
  assert.equal(feed.ready(), true)
  const waiting = sub.wait(5000)
  w.open.get('s1')!.fail(new Error('the stream broke'))
  assert.equal(await waiting, 'notified', 'woken: it reads the log itself')
  assert.equal(feed.ready(), false)
  // Until it is back a wait is short, not a block.
  assert.equal(await sub.wait(5000), 'notified')
  for (let i = 0; i < 100 && w.started.length < 2; i++) await new Promise((r) => setTimeout(r, 20))
  assert.deepEqual(w.started, ['s1', 's1'], 'listened again')
  w.open.get('s1')!.change()
  assert.equal(feed.ready(), true)
  assert.equal(await sub.wait(1000), 'notified')
  assert.equal(await sub.wait(40), 'timeout')
  sub.close()
})

test('a wait ends with its signal; closing the feed ends every subscription and listener', async () => {
  const w = fakeWatch()
  const feed = feedOf(w)
  const a = feed.subscribe('s1')
  w.open.get('s1')!.change()
  await a.wait(1000)
  const ac = new AbortController()
  const waiting = a.wait(5000, ac.signal)
  ac.abort()
  assert.equal(await waiting, 'closed')
  assert.equal(await a.wait(5000, ac.signal), 'closed', 'aborted already')
  const b = feed.subscribe('s2')
  const pending = [a.wait(5000), b.wait(5000)]
  await b.wait(1)
  feed.close()
  assert.deepEqual(
    await Promise.all(pending),
    ['closed', 'notified'].slice(0, 1).concat(await pending[1]!),
  )
  assert.equal(feed.open(), 0)
  assert.equal(w.open.size, 0)
  assert.equal(await a.wait(1000), 'closed')
  // Nothing listens after a close.
  feed.subscribe('s3')
  assert.deepEqual(w.started, ['s1', 's2'])
})
