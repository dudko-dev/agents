import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  contextOf,
  createGatewayHandler,
  initialState,
  takeTurn,
  type IApiConfig,
  type IEventFeed,
  type ILogger,
  type ISessionBackend,
  type IUserMessage,
} from '../src/index.ts'

// The page context through the gateway: the operator's allowlist (`contextKeys`), the core's
// caps and cleaning (the same file as the core's), the platform's check, and the turn getting
// the latest. Every guard a test, each with a mutation check.

test('page-context-shared: the same file as the core, byte for byte', () => {
  assert.equal(
    readFileSync(new URL('../src/page-context-shared.ts', import.meta.url), 'utf8'),
    readFileSync(
      new URL('../../../packages/agent/src/page-context-shared.ts', import.meta.url),
      'utf8',
    ),
  )
})

const KEYS = { contextKeys: ['path', 'title'] }

test('guard contextOf: no contextKeys = no context at all', () => {
  assert.equal(contextOf({ path: '/a' }, {}), undefined)
  assert.equal(contextOf({ path: '/a' }, { contextKeys: [] }), undefined)
})

test('guard contextOf: only the allowed keys', () => {
  assert.deepEqual(contextOf({ path: '/a', title: 'A', selection: 'secret', url: 'x' }, KEYS), {
    path: '/a',
    title: 'A',
  })
})

test('guard contextOf: not an object = 400; absent = none', () => {
  for (const bad of ['path', 3, ['/a'], true]) {
    assert.throws(() => contextOf(bad, KEYS), /"context" must be an object/)
  }
  assert.equal(contextOf(undefined, KEYS), undefined)
  assert.equal(contextOf(null, KEYS), undefined)
})

test('guard contextOf: cleaned and capped as the core does', () => {
  const got = contextOf(
    { title: 'a\u0000b‮c', path: 'p'.repeat(5000) },
    {
      ...KEYS,
      contextMaxChars: 60,
    },
  )
  assert.equal(got?.title, 'abc')
  const total = Object.entries(got ?? {}).reduce(
    (n, [k, v]) => n + k.length + 2 + String(v).length,
    0,
  )
  assert.ok(total <= 60, String(total))
  assert.deepEqual(contextOf({ title: { nested: 1 }, path: null }, KEYS), undefined)
})

test('guard contextOf: the platform check narrows, never widens', () => {
  assert.deepEqual(
    contextOf({ path: '/a', title: 'A' }, KEYS, (c) => ({ path: c.path as string })),
    { path: '/a' },
  )
  assert.equal(
    contextOf({ path: '/a' }, KEYS, () => undefined),
    undefined,
  )
  // What it adds is held to the allowlist and the caps again.
  assert.deepEqual(
    contextOf({ path: '/a' }, KEYS, (c) => ({ ...c, secret: 'x', title: 't'.repeat(5000) })),
    contextOf({ path: '/a', title: 't'.repeat(5000) }, KEYS),
  )
})

// ── through the handler ─────────────────────────────────────────────────────

const sent: { name: string; args: unknown[] }[] = []
const backend = {
  create: async (...args: unknown[]) => void sent.push({ name: 'create', args }),
  message: async (...args: unknown[]) => void sent.push({ name: 'message', args }),
  exists: async () => true,
  ready: async () => {},
} as unknown as ISessionBackend
const feed = {} as IEventFeed
const warned: string[] = []
const log: ILogger = {
  debug: () => {},
  info: () => {},
  warn: (m) => void warned.push(m),
  error: () => {},
}
const CONFIG: IApiConfig = {
  auth: { mode: 'none' },
  corsOrigins: [],
  maxBodyBytes: 64_000,
  messageMaxChars: 1000,
  sse: { maxConnections: 1, keepAliveMs: 1000, batch: 10 },
}
const handler = (
  config: Partial<IApiConfig>,
  checkContext?: Parameters<typeof createGatewayHandler>[0]['checkContext'],
) =>
  createGatewayHandler({
    config: { ...CONFIG, ...config },
    backend,
    feed,
    log,
    now: () => 7,
    ...(checkContext ? { checkContext } : {}),
  })
const post = (h: ReturnType<typeof handler>, path: string, body: unknown) =>
  h.fetch(
    new Request(`http://gw${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  )
const lastMessage = (): IUserMessage => {
  const call = sent.at(-1)!
  return (call.name === 'create' ? call.args[1] : call.args[1]) as IUserMessage
}

test('gateway: a message carries the allowed context; create too', async () => {
  const h = handler(KEYS)
  assert.equal(
    (await post(h, '/sessions/s1/messages', { text: 'hi', context: { path: '/a', other: 'x' } }))
      .status,
    202,
  )
  assert.deepEqual(lastMessage().context, { path: '/a' })
  assert.equal((await post(h, '/sessions', { message: 'hi', context: { title: 'T' } })).status, 201)
  assert.deepEqual(lastMessage().context, { title: 'T' })
})

test('gateway: without contextKeys the context is ignored, the message goes', async () => {
  const h = handler({})
  assert.equal(
    (await post(h, '/sessions/s1/messages', { text: 'hi', context: { path: '/a' } })).status,
    202,
  )
  assert.equal(lastMessage().context, undefined)
  assert.equal('context' in lastMessage(), false)
})

test('gateway: a context that is not an object is refused (400)', async () => {
  const res = await post(handler(KEYS), '/sessions/s1/messages', { text: 'hi', context: '/a' })
  assert.equal(res.status, 400)
  assert.equal(((await res.json()) as { error: { code: string } }).error.code, 'invalid_context')
})

test('gateway: the platform check decides; its throw drops the context, never the message', async () => {
  let seen: unknown
  const h = handler(KEYS, (c, o) => {
    seen = o.sessionId
    return c.path === '/known' ? c : undefined
  })
  await post(h, '/sessions/s1/messages', { text: 'hi', context: { path: '/unknown' } })
  assert.equal(lastMessage().context, undefined)
  assert.equal(seen, 's1')
  await post(h, '/sessions/s1/messages', { text: 'hi', context: { path: '/known' } })
  assert.deepEqual(lastMessage().context, { path: '/known' })
  const throwing = handler(KEYS, () => {
    throw new Error('boom')
  })
  assert.equal(
    (await post(throwing, '/sessions/s1/messages', { text: 'hi', context: { path: '/a' } })).status,
    202,
  )
  assert.equal(lastMessage().context, undefined)
  assert.ok(warned.some((w) => w.includes('page context')))
})

// ── the turn ────────────────────────────────────────────────────────────────

test('takeTurn: the latest context of the batch goes with the turn; none = no field', () => {
  const state = initialState('s1', {} as never)
  state.inbox.push(
    { id: 'm1', text: 'a', at: 1, context: { path: '/one' } },
    { id: 'm2', text: 'b', at: 2, context: { path: '/two' } },
    { id: 'm3', text: 'c', at: 3 },
  )
  const turn = takeTurn(state, 10)
  assert.deepEqual(turn?.context, { path: '/two' })
  const plain = initialState('s2', {} as never)
  plain.inbox.push({ id: 'm1', text: 'a', at: 1 })
  assert.equal('context' in (takeTurn(plain, 10) ?? {}), false)
})

test('guard contextOf: the platform check sees only allowed keys, and is not asked without any', () => {
  const seen: string[][] = []
  const check = (c: Record<string, string | number | boolean>) => {
    seen.push(Object.keys(c))
    return c
  }
  contextOf({ path: '/a', selection: 'private' }, KEYS, check)
  assert.deepEqual(seen, [['path']])
  contextOf({ path: '/a' }, { contextKeys: [] }, check)
  contextOf({ path: '/a' }, {}, check)
  assert.equal(seen.length, 1, 'no allowlist: nothing to check')
})
