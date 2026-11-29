// The gateway behind a Lambda Function URL in streaming mode (src/lambda-url.ts): the URL's event
// becomes a Request, the Response is written to the function's stream as it comes (an event
// stream's frames one by one, with backpressure), a client that goes away ends the stream, and
// the streams are ended on purpose shortly before the invocation's time is up.
import assert from 'node:assert/strict'
import { PassThrough, Writable } from 'node:stream'
import { test } from 'node:test'
import {
  createUrlHandler,
  requestOf,
  URL_STREAM_MAX_BYTES,
  type ResponseStreamFrom,
} from '../src/lambda-url.ts'
import { until } from './helpers/time.ts'

// A few turns of the event loop: what the handler would do next without waiting, it has done.
const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r))
}

const context = (remainingMs = 60_000) => ({ getRemainingTimeInMillis: () => remainingMs })

// What `awslambda.HttpResponseStream.from` does, kept for the test to look at.
const capture = () => {
  const preludes: { statusCode: number; headers: Record<string, string> }[] = []
  const from: ResponseStreamFrom = (stream, prelude) => {
    preludes.push(prelude)
    return stream
  }
  return { preludes, from }
}

const collect = (stream: PassThrough): { text: () => string; ended: () => boolean } => {
  let text = ''
  let ended = false
  stream.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')))
  stream.on('end', () => (ended = true))
  return { text: () => text, ended: () => ended }
}

test('the event of a Function URL becomes the request the handler takes', async () => {
  const signal = new AbortController().signal
  const req = requestOf(
    {
      rawPath: '/sessions/s1/messages',
      rawQueryString: 'after=1:2:3',
      headers: { authorization: 'Bearer t', 'content-type': 'application/json', host: 'ignored' },
      body: Buffer.from('{"text":"привет"}').toString('base64'),
      isBase64Encoded: true,
      requestContext: { domainName: 'abc.lambda-url.eu-west-1.on.aws', http: { method: 'post' } },
    },
    signal,
  )
  assert.equal(req.method, 'POST')
  assert.equal(req.url, 'https://abc.lambda-url.eu-west-1.on.aws/sessions/s1/messages?after=1:2:3')
  assert.equal(req.headers.get('authorization'), 'Bearer t')
  assert.deepEqual(await req.json(), { text: 'привет' })
  const get = requestOf(
    { rawPath: '/healthz', requestContext: { http: { method: 'GET' } } },
    signal,
  )
  assert.equal(get.url, 'https://localhost/healthz')
  assert.equal(get.body, null)
  assert.equal(
    await requestOf(
      { rawPath: '/x', body: 'plain', requestContext: { http: { method: 'PUT' } } },
      signal,
    ).text(),
    'plain',
  )
})

test('an answer: its status and headers first, then its body; the stream is ended', async () => {
  const { preludes, from } = capture()
  const handler = createUrlHandler({
    from,
    fetch: async (request) => {
      assert.equal(new URL(request.url).pathname, '/sessions')
      return new Response(JSON.stringify({ sessionId: 'x' }), {
        status: 201,
        headers: { 'content-type': 'application/json', 'x-request-id': 'r1' },
      })
    },
  })
  const out = new PassThrough()
  const seen = collect(out)
  await handler(
    { rawPath: '/sessions', requestContext: { http: { method: 'POST' } }, body: '{}' },
    out,
    context(),
  )
  assert.deepEqual(preludes, [
    { statusCode: 201, headers: { 'content-type': 'application/json', 'x-request-id': 'r1' } },
  ])
  assert.equal(seen.text(), '{"sessionId":"x"}')
  assert.ok(seen.ended())
  // No body at all.
  const empty = new PassThrough()
  const none = collect(empty)
  await createUrlHandler({ from, fetch: async () => new Response(null, { status: 204 }) })(
    { rawPath: '/x' },
    empty,
    context(),
  )
  assert.equal(none.text(), '')
  assert.ok(none.ended())
})

test('an event stream is written frame by frame as it comes - not when the function returns', async () => {
  const { from } = capture()
  let push: ((frame: string | null) => void) | undefined
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => {
      push = (frame) =>
        frame === null ? controller.close() : controller.enqueue(new TextEncoder().encode(frame))
    },
  })
  const handler = createUrlHandler({
    from,
    fetch: async () => new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
  })
  const out = new PassThrough()
  const seen = collect(out)
  const done = handler({ rawPath: '/sessions/s1/events' }, out, context())
  push!('id: 1:0:0\ndata: {}\n\n')
  await until('the first frame is out', () => seen.text().length > 0)
  assert.equal(
    seen.text(),
    'id: 1:0:0\ndata: {}\n\n',
    'the first frame is out while the stream is open',
  )
  assert.equal(seen.ended(), false)
  push!('id: 1:1:1\ndata: {}\n\n')
  push!(null)
  await done
  assert.equal(seen.text().match(/^id: /gm)?.length, 2)
  assert.ok(seen.ended())
})

test('backpressure: the next frame waits until the stream took the one before', async () => {
  const { from } = capture()
  let pulled = 0
  const body = new ReadableStream<Uint8Array>(
    {
      pull: (controller) => {
        pulled += 1
        if (pulled > 50) controller.close()
        else controller.enqueue(new Uint8Array(1024))
      },
    },
    { highWaterMark: 0 },
  )
  // A slow client: it takes nothing until it is let.
  let release: (() => void) | undefined
  let written = 0
  const slow = new Writable({
    highWaterMark: 1024,
    write: (_chunk, _enc, callback) => {
      written += 1
      if (written === 1) release = callback
      else callback()
    },
  })
  const done = createUrlHandler({ from, fetch: async () => new Response(body) })(
    { rawPath: '/x' },
    slow,
    context(),
  )
  await until('the first frame reached the client', () => written === 1)
  await settle()
  assert.ok(pulled <= 3, `${pulled} frames were read while the client took none`)
  release!()
  await done
  assert.equal(pulled, 51)
})

test('a client that goes away aborts the request: the handler stops reading its stream', async () => {
  const { from } = capture()
  let aborted = false
  let cancelled = false
  let fetched = false
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => controller.enqueue(new TextEncoder().encode(': keep-alive\n\n')),
    cancel: () => {
      cancelled = true
    },
  })
  const handler = createUrlHandler({
    from,
    fetch: async (request) => {
      fetched = true
      request.signal.addEventListener('abort', () => (aborted = true))
      // A handler that would never end this stream by itself.
      return new Response(body)
    },
  })
  const out = new PassThrough()
  out.resume()
  const done = handler({ rawPath: '/sessions/s1/events' }, out, context())
  await until('the request is served', () => fetched)
  await settle()
  out.destroy()
  await done
  assert.ok(aborted, 'the request was aborted')
  assert.ok(cancelled)
})

test("the open streams are ended shortly BEFORE the invocation's time is up - never cut by it", async () => {
  const { from } = capture()
  let closed = 0
  let finish: (() => void) | undefined
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => {
      finish = () => controller.close()
    },
  })
  // The timer is the test's: it is fired by hand, never by a clock.
  const timers: { fire: () => void; ms: number; cleared: boolean }[] = []
  const handler = createUrlHandler({
    from,
    marginMs: 100,
    closeStreams: () => {
      closed += 1
      finish!()
    },
    fetch: async () => new Response(body),
    setTimer: (fire, ms) => {
      const timer = { fire, ms, cleared: false }
      timers.push(timer)
      return () => {
        timer.cleared = true
      }
    },
  })
  const out = new PassThrough()
  out.resume()
  let ended = false
  const serving = handler({ rawPath: '/sessions/s1/events' }, out, context(300)).then(() => {
    ended = true
  })
  await settle()
  assert.equal(ended, false, 'an event stream does not end by itself')
  assert.deepEqual(
    timers.map((t) => t.ms),
    [200],
    'set for the time left less the margin',
  )
  timers[0]!.fire()
  await serving
  assert.equal(closed, 1, 'it ended because the streams were closed')
  assert.equal(timers[0]!.cleared, true)
  // A request that ends by itself leaves no timer behind to end somebody else's stream later.
  finish = () => {}
  const quick = createUrlHandler({
    from,
    marginMs: 100,
    closeStreams: () => assert.fail('nothing to close'),
    fetch: async () => new Response('ok'),
    setTimer: (fire, ms) => {
      const timer = { fire, ms, cleared: false }
      timers.push(timer)
      return () => {
        timer.cleared = true
      }
    },
  })
  await quick({ rawPath: '/x' }, new PassThrough().resume(), context(150))
  assert.deepEqual(
    timers.map((t) => [t.ms, t.cleared]),
    [
      [200, true],
      [50, true],
    ],
  )
})

// Review L8: Lambda streams at most 200 MB per response. A replay of a long session's stream from
// its start can be more: the response ends cleanly after the frame that passes the bound, and
// the client resumes from the last frame it got.
test('a response past its byte bound ends after a whole frame: the client resumes with Last-Event-ID', async () => {
  const { from } = capture()
  let cancelled = false
  let n = 0
  const body = new ReadableStream<Uint8Array>(
    {
      pull: (controller) => {
        n += 1
        controller.enqueue(new TextEncoder().encode(`id: 1:1:${n}\ndata: ${'x'.repeat(1000)}\n\n`))
      },
      cancel: () => {
        cancelled = true
      },
    },
    { highWaterMark: 0 },
  )
  const out = new PassThrough()
  const seen = collect(out)
  await createUrlHandler({ from, fetch: async () => new Response(body), maxBytes: 10_000 })(
    { rawPath: '/sessions/s1/events' },
    out,
    context(),
  )
  assert.ok(seen.ended(), 'the response ended')
  assert.ok(cancelled, 'and the stream was let go')
  const frames = seen.text().split('\n\n').filter(Boolean)
  assert.equal(frames.length, 10, 'up to the frame that passed the bound')
  assert.ok(
    frames.every((f) => /^id: 1:1:\d+\ndata: x+$/.test(f)),
    'every frame whole',
  )
  assert.ok(URL_STREAM_MAX_BYTES < 200 * 1024 * 1024, "under Lambda's own limit")
})
