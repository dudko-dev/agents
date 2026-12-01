// The executor client's event follow: the stream ending is the run's end only when the run says
// it is over; otherwise a reconnect from the last event seen (with the run read again). A refused
// token (401 / 403) stops it for good.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createExecutorClient } from '../src/executor.ts'

const RUN = '00000000-0000-4000-8000-000000000001'

type Answer = { status: number; sse?: string; json?: unknown }

// A fake executor: each request takes the next answer for its kind ('events' or 'run').
const fakeExecutor = (script: { events: Answer[]; run: Answer[] }) => {
  const calls: { kind: string; lastEventId: string | null; auth: string | null }[] = []
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const headers = new Headers(init?.headers)
    const kind = url.endsWith('/events') ? 'events' : 'run'
    calls.push({
      kind,
      lastEventId: headers.get('last-event-id'),
      auth: headers.get('authorization'),
    })
    const a = (kind === 'events' ? script.events : script.run).shift() ?? { status: 503, json: {} }
    if (a.sse !== undefined) {
      return new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode(a.sse))
            c.close()
          },
        }),
        { status: a.status, headers: { 'content-type': 'text/event-stream' } },
      )
    }
    return new Response(JSON.stringify(a.json ?? {}), { status: a.status })
  }) as typeof fetch
  return { fetchImpl, calls }
}

const frame = (seq: number, type: string) =>
  `id: ${seq}\nevent: ${type}\ndata: ${JSON.stringify({ seq, type })}\n\n`

const follow = (fetchImpl: typeof fetch): Promise<{ how: string; seqs: number[]; drops: number }> =>
  new Promise((resolve) => {
    const seqs: number[] = []
    let drops = 0
    // A follow that never settles (e.g. retrying a refused token forever) fails, not hangs.
    setTimeout(() => resolve({ how: 'still following', seqs, drops }), 2000).unref()
    const client = createExecutorClient(
      { url: 'https://executor.test', token: 'tok-0123456789abcdef' },
      fetchImpl,
    )
    client.follow(RUN, 0, (e) => seqs.push(e.seq as number), {
      minDelayMs: 1,
      maxDelayMs: 2,
      onEnd: () => resolve({ how: 'ended', seqs, drops }),
      onDrop: () => void drops++,
      onUnauthorised: () => resolve({ how: 'unauthorised', seqs, drops }),
    })
  })

const run = (status: string): Answer => ({ status: 200, json: { run: { runId: RUN, status } } })

test('a stream that ends while the run goes on is a drop: re-read, reconnect from the last event', async () => {
  const { fetchImpl, calls } = fakeExecutor({
    events: [
      { status: 200, sse: frame(1, 'run.started') + frame(2, 'pipeline.started') },
      { status: 200, sse: frame(3, 'run.finished') },
    ],
    run: [run('running'), run('done')],
  })
  const r = await follow(fetchImpl)
  assert.equal(r.how, 'ended')
  assert.deepEqual(r.seqs, [1, 2, 3])
  assert.equal(r.drops, 1)
  assert.deepEqual(
    calls.map((c) => `${c.kind}:${c.lastEventId ?? ''}`),
    ['events:0', 'run:', 'events:2', 'run:'],
  )
})

test('a server error or a cut connection is a drop too; the follow resumes', async () => {
  const { fetchImpl } = fakeExecutor({
    events: [{ status: 502 }, { status: 200, sse: frame(1, 'run.finished') }],
    run: [run('cancelled')],
  })
  const r = await follow(fetchImpl)
  assert.equal(r.how, 'ended')
  assert.equal(r.drops, 1)
})

test('guard: a 401 or 403 stops the follow for good (the token is not sent again)', async () => {
  for (const status of [401, 403]) {
    const { fetchImpl, calls } = fakeExecutor({ events: [{ status }], run: [] })
    const r = await follow(fetchImpl)
    assert.equal(r.how, 'unauthorised')
    await new Promise((res) => setTimeout(res, 20))
    assert.equal(calls.length, 1)
  }
  // Refused when the run is read after the stream ended.
  const { fetchImpl, calls } = fakeExecutor({
    events: [{ status: 200, sse: frame(1, 'run.started') }],
    run: [{ status: 403, json: { error: { code: 'origin' } } }],
  })
  assert.equal((await follow(fetchImpl)).how, 'unauthorised')
  await new Promise((res) => setTimeout(res, 20))
  assert.equal(calls.length, 2)
})

test('a run that is gone (404) ends the follow', async () => {
  const { fetchImpl } = fakeExecutor({ events: [{ status: 404 }], run: [] })
  assert.equal((await follow(fetchImpl)).how, 'ended')
})
