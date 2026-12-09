// The gateway on this platform: swarm-shared's handler (its routes and checks are tested there)
// over the DynamoDB backend (src/backend.ts) and the polling feed (src/feed.ts), on DynamoDB
// Local. What is this platform's own: NOTHING is read from DynamoDB before the bearer token is
// checked, /readyz touches nothing at all, the event stream replays from DynamoDB and then
// follows a real poll, an id that is no id is a 404 and a store that fails a fixed sentence, the
// creation limit, and what a session past its retention answers.
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import {
  createGatewayHandler,
  silentLogger,
  START_CURSOR,
  type IApiConfig,
  type IGatewayHandler,
} from 'swarm-shared'
import { ScanCommand } from '@aws-sdk/client-dynamodb'
import { createDynamoBackend, STORE_TOO_LARGE, STORE_UNAVAILABLE } from '../src/backend.ts'
import { getItem, query, StoreBusyError, TransactionTooLargeError } from '../src/dynamo.ts'
import { dynamoFeed, type IPollingFeed } from '../src/feed.ts'
import type { Swarm } from '../src/host.ts'
import { eventsAfter, type IEventRow } from '../src/store.ts'
import {
  approval,
  closeStores,
  completed,
  message,
  OPTIONS,
  parkedResult,
  SKIP,
  testSwarm,
  type ITestSwarm,
} from './helpers/store.ts'
import { until as waitFor } from './helpers/time.ts'

const it = (name: string, fn: () => Promise<void>) => test(name, { skip: SKIP }, fn)

const TOKEN = 'a-test-token-0123456789'
const feeds: IPollingFeed[] = []

after(async () => {
  for (const f of feeds) f.close()
  await closeStores()
})

const config = (over: Partial<IApiConfig> = {}): IApiConfig => ({
  auth: { mode: 'bearer', tokens: [TOKEN] },
  corsOrigins: [],
  maxBodyBytes: 65_536,
  messageMaxChars: 32_000,
  sse: { maxConnections: 10, keepAliveMs: 15_000, batch: 3 },
  ...over,
})

const gatewayOf = (
  t: ITestSwarm,
  o: { createPerMinute?: number; swarm?: Swarm; errors?: unknown[] } = {},
): IGatewayHandler => {
  const feed = dynamoFeed(t.paths, { pollMs: 25, idleMs: 100 })
  feeds.push(feed)
  return createGatewayHandler({
    config: config(),
    backend: createDynamoBackend({
      swarm: o.swarm ?? t.swarm,
      session: OPTIONS,
      retentionMs: 86_400_000,
      ...(o.createPerMinute !== undefined ? { createPerMinute: o.createPerMinute } : {}),
      ...(o.errors ? { log: { error: (...a: unknown[]) => void o.errors!.push(a) } } : {}),
    }),
    feed,
    log: silentLogger,
    storeName: 'dynamodb',
  })
}

const call = (
  gw: IGatewayHandler,
  method: string,
  path: string,
  o: { body?: unknown; token?: string | null; headers?: Record<string, string> } = {},
): Promise<Response> =>
  gw.fetch(
    new Request(`http://gateway${path}`, {
      method,
      headers: {
        ...(o.token === null ? {} : { authorization: `Bearer ${o.token ?? TOKEN}` }),
        ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...o.headers,
      },
      ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}),
    }),
  )

// A swarm that fails the test the moment anything of it is touched.
const untouchable = (touched: string[]): Swarm =>
  new Proxy({} as Swarm, {
    get: (_t, name) => {
      touched.push(String(name))
      throw new Error(`the swarm was touched: ${String(name)}`)
    },
  })

const items = async (t: ITestSwarm): Promise<number> =>
  (
    await t.db.client.send(
      new ScanCommand({ TableName: t.db.table, Select: 'COUNT', ConsistentRead: true }),
    )
  ).Count ?? 0

const ROUTES: [string, string, unknown?][] = [
  ['POST', '/sessions', { message: 'hi' }],
  ['GET', '/sessions/s1'],
  ['POST', '/sessions/s1/messages', { text: 'hi' }],
  ['POST', '/sessions/s1/stop', {}],
  ['POST', '/sessions/s1/answers/item-1', { approved: true }],
  ['GET', '/sessions/s1/events'],
  ['GET', '/sessions/s1/subagents'],
  ['GET', '/sessions/s1/subagents/item-1/events'],
  ['GET', '/sessions/s1/pipelines'],
  ['GET', '/sessions/s1/pipelines/item-1/events'],
  ['GET', '/sessions/s1/pipelines/item-1/nodes/n/1/events'],
]

it('no bearer token, or a wrong one: 401 on every route - and nothing of the store is touched', async () => {
  const t = await testSwarm()
  const touched: string[] = []
  const gw = gatewayOf(t, { swarm: untouchable(touched) })
  for (const [method, path, body] of ROUTES) {
    for (const token of [null, 'not-the-token-0123456789', '']) {
      const res = await call(gw, method, path, { body, token })
      assert.equal(res.status, 401, `${method} ${path}`)
      assert.equal(res.headers.get('www-authenticate'), 'Bearer')
      await res.body?.cancel()
    }
  }
  assert.deepEqual(touched, [], 'not one call reached the backend')
  // With the token the same routes do reach it (the proxy throws: a 5xx, not a 401).
  const res = await call(gw, 'GET', '/sessions/s1')
  assert.ok(res.status >= 500)
  assert.ok(touched.length > 0)
})

it('/healthz and /readyz need no token and touch nothing billable', async () => {
  const t = await testSwarm()
  const touched: string[] = []
  const gw = gatewayOf(t, { swarm: untouchable(touched) })
  for (const path of ['/healthz', '/readyz']) {
    const res = await call(gw, 'GET', path, { token: null })
    assert.equal(res.status, 200, path)
  }
  assert.deepEqual(await (await call(gw, 'GET', '/readyz', { token: null })).json(), {
    status: 'ready',
    checks: { events: 'ok', backend: 'ok' },
  })
  assert.deepEqual(touched, [])
})

it("a session through the API: created, read, a turn's events replayed from DynamoDB, then live from a poll", async () => {
  const t = await testSwarm({ realClock: true })
  const gw = gatewayOf(t)
  const created = await call(gw, 'POST', '/sessions', { body: { message: 'hello' } })
  assert.equal(created.status, 201)
  const { sessionId } = (await created.json()) as { sessionId: string }
  assert.match(sessionId, /^[0-9a-f-]{36}$/)
  assert.equal(t.queue.tasks[0]?.task, 'turn')
  const state = (await (await call(gw, 'GET', `/sessions/${sessionId}`)).json()) as {
    status: string
  }
  assert.equal(state.status, 'running')

  // The attempt writes: a marker, then events in two batches.
  const port = t.swarm.port(sessionId)
  await port.started(sessionId, 1, { input: 'hello' })
  await port.bindRun({ runId: 'run-1', stream: sessionId, turn: 1, runNo: 1, attemptBase: 0 })
  const row = (seq: number): IEventRow => ({
    stream: sessionId,
    turn: 1,
    runId: 'run-1',
    attempt: 1,
    seq,
    turnAttempt: 1,
    type: 'text.delta',
    json: JSON.stringify({ type: 'text.delta', runId: 'run-1', attempt: 1, seq, text: `t${seq}` }),
  })
  await port.appendEvents([row(1), row(2), row(3), row(4)], { turn: 1, k: 0 })

  const res = await call(gw, 'GET', `/sessions/${sessionId}/events`)
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/)
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const ids = (): string[] => [...buffer.matchAll(/^id: (.*)$/gm)].map((m) => m[1]!)
  const until = async (n: number): Promise<void> => {
    // A hang guard, never an expectation.
    const deadline = Date.now() + 30_000
    while (ids().length < n) {
      assert.ok(Date.now() < deadline, `only ${ids().length} of ${n} frames: ${buffer}`)
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
    }
  }
  // The replay (in pages of 3): everything stored so far, in order.
  await until(5)
  assert.deepEqual(ids(), ['1:0:0', '1:1:1', '1:1:2', '1:1:3', '1:1:4'])
  // Live: events stored while the stream is open arrive without a new request.
  await port.appendEvents([row(5), row(6)], { turn: 1, k: 0 })
  await until(7)
  await t.swarm.turnOutcome(sessionId, 1, 0, completed('done'))
  await until(8)
  assert.deepEqual(ids().slice(5), ['1:1:5', '1:1:6', '1:2147483647:0'])
  await reader.cancel()

  // A reconnect with Last-Event-ID gets what came after it, nothing twice.
  const again = await call(gw, 'GET', `/sessions/${sessionId}/events`, {
    headers: { 'last-event-id': '1:1:5' },
  })
  const r2 = again.body!.getReader()
  let text = ''
  while ([...text.matchAll(/^id: /gm)].length < 2) {
    const { value, done } = await r2.read()
    if (done) break
    text += decoder.decode(value, { stream: true })
  }
  assert.deepEqual(
    [...text.matchAll(/^id: (.*)$/gm)].map((m) => m[1]),
    ['1:1:6', '1:2147483647:0'],
  )
  await r2.cancel()
  // The stream's subscriptions are let go when their readers leave.
  await waitFor('the subscriptions are let go', () => feeds.at(-1)!.open() === 0)
  assert.equal(feeds.at(-1)!.open(), 0)
  assert.equal(feeds.at(-1)!.listeners(), 0)
})

it("an id nobody created: 404 on every route, and nothing is written for it; another session's item is not found", async () => {
  const t = await testSwarm()
  const gw = gatewayOf(t)
  for (const [method, path, body] of ROUTES.slice(1)) {
    const res = await call(gw, method, path.replace('s1', 'ghost'), { body })
    assert.equal(res.status, 404, `${method} ${path}`)
    await res.body?.cancel()
  }
  assert.equal(await items(t), 0)
  // Two sessions: an item of one is not answerable through the other.
  await t.swarm.create('s1', OPTIONS, 0, { id: 'm1', text: 'hi', at: 1 })
  await t.swarm.create('s2', OPTIONS, 0, { id: 'm2', text: 'hi', at: 1 })
  await t.swarm.turnOutcome('s1', 1, 0, parkedResult([approval('item-1')]))
  // s2's own turn runs, so an item it has no row for is HELD for s2 (an answer may come before
  // its item is on record) - s2's, checked when s2 parks; s1's item is untouched.
  const wrong = await call(gw, 'POST', '/sessions/s2/answers/item-1', {
    body: { approved: true },
  })
  assert.equal(wrong.status, 202)
  assert.deepEqual(await wrong.json(), { requestId: 'item-1', kind: 'approval', held: true })
  assert.equal((await t.swarm.parkedItem('s1', 'item-1'))?.state, 'pending')
  const right = await call(gw, 'POST', '/sessions/s1/answers/item-1', {
    body: { approved: true },
  })
  assert.equal(right.status, 202)
  assert.equal((await t.swarm.parkedItem('s1', 'item-1'))?.state, 'answered')
})

// Lesson 6: a reserved or odd id answers 404, never a 5xx. DynamoDB keeps no ids for itself -
// but an id that would be more than a key segment (a separator, a longer one) must name nothing.
it('an odd id names no session: 404 on every route, never an outage - and nothing is read or written for it', async () => {
  const t = await testSwarm()
  const gw = gatewayOf(t)
  for (const id of ['__x__', '____', '_', '-', 'x'.repeat(64), 'meta', 'blob', 's%23x', 'a%2Fb']) {
    for (const [method, path, body] of ROUTES.slice(1)) {
      const res = await call(gw, method, path.replace('s1', id), { body })
      assert.ok(res.status === 404 || res.status === 400, `${method} ${path} ${id}: ${res.status}`)
      await res.body?.cancel()
    }
  }
  assert.equal(await items(t), 0)
  // The backend itself, handed an id the API's pattern would never let through.
  const backend = createDynamoBackend({ swarm: t.swarm, session: OPTIONS, retentionMs: 0 })
  for (const id of ['a/b', 's#x', 'x'.repeat(65), '']) {
    await assert.rejects(
      backend.state(id),
      (err: unknown) => (err as { status?: number }).status === 404,
      id,
    )
    await assert.rejects(
      backend.exists(id),
      (err: unknown) => (err as { status?: number }).status === 404,
    )
  }
})

it('the store fails: 503 with ONE fixed sentence - what DynamoDB said goes to the log, never to the client', async () => {
  const t = await testSwarm()
  const said =
    'AccessDeniedException: User: arn:aws:sts::123456789012:assumed-role/a-private-role/x is not authorized to perform: dynamodb:GetItem on resource: arn:aws:dynamodb:eu-west-1:123456789012:table/swarm'
  const down = new Proxy(t.swarm, {
    get: (target, name) => {
      const v = (target as unknown as Record<string | symbol, unknown>)[name]
      return typeof v === 'function'
        ? async () => {
            throw new Error(said)
          }
        : v
    },
  })
  const errors: unknown[] = []
  const gw = gatewayOf(t, { swarm: down, errors })
  for (const [method, path, body] of ROUTES) {
    const res = await call(gw, method, path, { body })
    const text = await res.text()
    assert.equal(res.status, 503, `${method} ${path}`)
    assert.equal(res.headers.get('retry-after'), '2')
    assert.ok(text.includes(STORE_UNAVAILABLE), text)
    assert.doesNotMatch(text, /a-private-role|AccessDenied|arn:|123456789012|table\//)
  }
  assert.ok(errors.length >= ROUTES.length)
  assert.match(JSON.stringify(errors), /a-private-role/, 'the log has the detail')
})

it('the creation limit: sessions the whole deployment may start in a minute; then 429 with Retry-After', async () => {
  const t = await testSwarm()
  const gw = gatewayOf(t, { createPerMinute: 3 })
  for (let i = 0; i < 3; i++) {
    assert.equal((await call(gw, 'POST', '/sessions', { body: {} })).status, 201)
  }
  const refused = await call(gw, 'POST', '/sessions', { body: {} })
  assert.equal(refused.status, 429)
  assert.equal(
    ((await refused.json()) as { error: { code: string } }).error.code,
    'too_many_sessions',
  )
  assert.equal(refused.headers.get('retry-after'), '20')
  // Three sessions and the bucket: the refused one left nothing.
  const metas = async (x: ITestSwarm): Promise<string[]> =>
    (await x.db.client.send(new ScanCommand({ TableName: x.db.table, ConsistentRead: true })))
      .Items!.filter((i) => i.sk?.S === 'meta')
      .map((i) => i.pk!.S!.slice(2))
  assert.equal((await metas(t)).length, 3, 'the refused one left no session')
  // It refills with time (the store's clock: the test's here).
  t.clock.now += 20_000
  assert.equal((await call(gw, 'POST', '/sessions', { body: {} })).status, 201)
  // Nothing else is limited by it.
  const { sessionId } = (await (await call(gw, 'POST', '/sessions', { body: {} })).json()) as {
    sessionId?: string
  }
  assert.equal(sessionId, undefined)
  const first = (await metas(t))[0]!
  assert.equal((await call(gw, 'GET', `/sessions/${first}`)).status, 200)
  // Off: no limit, and no bucket.
  const u = await testSwarm()
  const open = gatewayOf(u, { createPerMinute: 0 })
  for (let i = 0; i < 5; i++) {
    assert.equal((await call(open, 'POST', '/sessions', { body: {} })).status, 201)
  }
  assert.equal(await getItem(u.db, u.paths.limiter('sessions.create')), undefined)
})

it('an ended session past its retention answers as an id never used, before its items are even gone', async () => {
  const t = await testSwarm()
  const gw = gatewayOf(t)
  const { sessionId } = (await (
    await call(gw, 'POST', '/sessions', { body: { message: 'hi' } })
  ).json()) as { sessionId: string }
  await t.swarm.turnOutcome(sessionId, 1, 0, completed('done'))
  assert.equal(
    (await call(gw, 'POST', `/sessions/${sessionId}/stop`, { body: { end: true } })).status,
    202,
  )
  assert.equal(
    (await call(gw, 'POST', `/sessions/${sessionId}/messages`, { body: { text: 'x' } })).status,
    409,
  )
  t.clock.now += 86_400_000 + 1
  for (const [method, path, body] of ROUTES.slice(1, 4)) {
    const res = await call(gw, method, path.replace('s1', sessionId), { body })
    assert.equal(res.status, 404, `${method} ${path}`)
  }
  assert.equal((await call(gw, 'GET', `/sessions/${sessionId}/events`)).status, 404)
  assert.ok((await eventsAfter(t.paths, sessionId, START_CURSOR, 10)).length > 0, 'still there')
  // The sweep deletes it (as its lost timer, or as an expired session - whichever finds it).
  const swept = await t.swarm.sweep()
  assert.equal(swept.timers + swept.purged, 1)
  assert.equal((await query(t.db, t.paths.all(sessionId))).length, 0)
  assert.equal((await eventsAfter(t.paths, sessionId, START_CURSOR, 10)).length, 0)
})

// Writers that kept colliding past the transaction's own retries are an outage for that call: a
// 503 the client may retry (every call is idempotent), with the same fixed sentence.
it('a store that is busy is a 503 with Retry-After, never a 500', async () => {
  const t = await testSwarm()
  const busy = new Proxy(t.swarm, {
    get: (target, name) => {
      const v = (target as unknown as Record<string | symbol, unknown>)[name]
      return typeof v === 'function'
        ? async () => {
            throw new StoreBusyError('writers kept getting in the way of a transaction')
          }
        : v
    },
  })
  const gw = gatewayOf(t, { swarm: busy })
  const res = await call(gw, 'POST', '/sessions/s1/messages', { body: { text: 'hi' } })
  assert.equal(res.status, 503)
  assert.equal(res.headers.get('retry-after'), '2')
  assert.ok((await res.text()).includes(STORE_UNAVAILABLE))
})

// Review M1: a change that does not fit one transaction is not an outage - "cannot be reached,
// retry" would be a lie (the retry builds the same transaction).
it('a change that does not fit one transaction: 500 too_large, never "the store cannot be reached"', async () => {
  const t = await testSwarm()
  await t.swarm.create('s1', OPTIONS, 0, message('hello'))
  const large = new Proxy(t.swarm, {
    get: (target, name) => {
      const v = (target as unknown as Record<string | symbol, unknown>)[name]
      return name === 'message'
        ? async () => {
            throw new TransactionTooLargeError('a transaction of 140 actions (at most 100)')
          }
        : v
    },
  })
  const gw = gatewayOf(t, { swarm: large })
  const res = await call(gw, 'POST', '/sessions/s1/messages', { body: { text: 'hi' } })
  assert.equal(res.status, 500)
  assert.equal(res.headers.get('retry-after'), null)
  const text = await res.text()
  assert.ok(text.includes(STORE_TOO_LARGE), text)
  assert.ok(!text.includes(STORE_UNAVAILABLE) && !text.includes('140 actions'), text)
})
