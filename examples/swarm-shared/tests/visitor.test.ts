// Visitor auth (GatewayAuth `visitor`, src/visitor.ts): the token format and its checks, the
// anonymous cookie, the ownership rule on every route that names a session (someone else's session
// answers exactly as a missing one), session-bound tokens, credentialed CORS and the streams
// cross-origin, the visitors' message length and rate limits. A security boundary: every guard has
// a test here, and each was broken once to see its test fail (the pull request lists them).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createAuthenticator,
  createGatewayHandler,
  UNAVAILABLE_MESSAGE,
  type IAdmission,
  type IApiConfig,
  type IGatewayDeps,
} from '../src/gateway.ts'
import { corsHeaders, HttpError } from '../src/http.ts'
import type { ILogger } from '../src/log.ts'
import {
  BackendUnavailableError,
  type IEventFeed,
  type IParkedRow,
  type ISessionBackend,
} from '../src/platform.ts'
import {
  base64url,
  cookieValue,
  createMemoryRateLimiter,
  ipKeyOf,
  networkKeyOf,
  signAnonymousCookie,
  signVisitorToken,
  verifyVisitorCredential,
  visitorSettings,
  type IRateLimiter,
  type IVisitorAuth,
} from '../src/visitor.ts'

const SECRET = 'visitor-secret-for-tests-0123456789abcdef'
const OLD_SECRET = 'previous-visitor-secret-0123456789abcdef'
const OPERATOR = 'operator-token-0123456789abcdef'
const SITE = 'https://site.example'
const NOW_MS = 1_800_000_000_000
const NOW = NOW_MS / 1000

// --- the token ---------------------------------------------------------------------------------

const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
// One character in the middle of a mac changed: all 6 of its bits are mac bits, so the bytes differ
// (the last character would not do: 2 of its bits are unused, and a decoder ignores them).
const flipMac = (mac: string) => mac.slice(0, 20) + (mac[20] === 'A' ? 'B' : 'A') + mac.slice(21)
// The other three encodings of the same mac bytes: the last character's unused bits set.
const nonCanonical = (mac: string) => {
  const last = B64URL.indexOf(mac.at(-1)!)
  return [1, 2, 3].map((k) => mac.slice(0, -1) + B64URL[last + k])
}

const opts = (o: Partial<Parameters<typeof verifyVisitorCredential>[2]> = {}) => ({
  secrets: [SECRET],
  nowSeconds: NOW,
  maxLifetimeSeconds: 3600,
  clockSkewSeconds: 60,
  ...o,
})

test('the token format: v1.<userId>.<sessionId>.<expiresAt>.<HMAC-SHA256 base64url>', async () => {
  const token = await signVisitorToken(SECRET, { userId: 'u_1', expiresAt: NOW + 600 })
  assert.match(token, /^v1\.u_1\.\.1800000600\.[A-Za-z0-9_-]{43}$/)
  // The mac is HMAC-SHA256 over the token without its last field - recomputed independently.
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('v1.u_1..1800000600')),
  )
  assert.equal(token.split('.')[4], base64url(mac))
  assert.deepEqual(await verifyVisitorCredential(token, 'v1', opts()), {
    ok: true,
    claims: { userId: 'u_1', expiresAt: NOW + 600 },
  })
  const bound = await signVisitorToken(SECRET, {
    userId: 'u_1',
    sessionId: 'sess-A',
    expiresAt: NOW + 600,
  })
  assert.deepEqual(await verifyVisitorCredential(bound, 'v1', opts()), {
    ok: true,
    claims: { userId: 'u_1', sessionId: 'sess-A', expiresAt: NOW + 600 },
  })
  await assert.rejects(signVisitorToken(SECRET, { userId: 'a.b', expiresAt: NOW }))
  await assert.rejects(signVisitorToken(SECRET, { userId: 'u', sessionId: '', expiresAt: NOW }))
  await assert.rejects(signVisitorToken(SECRET, { userId: 'u', expiresAt: 1.5 }))
})

test('a forged token is refused: another secret, any field changed, a malformed one', async () => {
  const token = await signVisitorToken(SECRET, { userId: 'alice', expiresAt: NOW + 600 })
  const [, , , exp, mac] = token.split('.') as string[]
  const refusal = async (t: string) => {
    const r = await verifyVisitorCredential(t, 'v1', opts())
    return r.ok ? 'ok' : r.reason
  }
  assert.equal(
    await refusal(
      await signVisitorToken('another-secret-0123456789abcdef-xyz', {
        userId: 'alice',
        expiresAt: NOW + 600,
      }),
    ),
    'signature',
  )
  // The same mac over other claims: another user, a session added, a later expiry.
  assert.equal(await refusal(`v1.mallory..${exp}.${mac}`), 'signature')
  assert.equal(await refusal(`v1.alice.sess-B.${exp}.${mac}`), 'signature')
  assert.equal(await refusal(`v1.alice..${Number(exp) + 1}.${mac}`), 'signature')
  // A mac one character off: a character that carries only mac bits, so the bytes differ.
  assert.equal(await refusal(`v1.alice..${exp}.${flipMac(mac!)}`), 'signature')
  // The same mac bytes in a non-canonical encoding (the last character's 2 unused bits set): a
  // decoder ignores them, so without the check four strings would verify for one mac.
  for (const other of nonCanonical(mac!)) {
    assert.equal(await refusal(`v1.alice..${exp}.${other}`), 'malformed', other)
  }
  for (const bad of [
    '',
    'v1',
    `v2.alice..${exp}.${mac}`,
    `v1a.alice..${exp}.${mac}`,
    `v1.al ice..${exp}.${mac}`,
    `v1.${'x'.repeat(65)}..${exp}.${mac}`,
    `v1.alice..0${exp}.${mac}`,
    `v1.alice..-1.${mac}`,
    `v1.alice..${exp}.${mac}=`,
    `v1.alice..${exp}.${mac}.x`,
    `v1.alice.a.b.${exp}.${mac}`,
  ]) {
    assert.equal(await refusal(bad), 'malformed', bad)
  }
})

test('expiry: refused past the clock skew, taken within it; a lifetime over the maximum is refused', async () => {
  const at = async (expiresAt: number) => {
    const r = await verifyVisitorCredential(
      await signVisitorToken(SECRET, { userId: 'u', expiresAt }),
      'v1',
      opts(),
    )
    return r.ok ? 'ok' : r.reason
  }
  assert.equal(await at(NOW - 60), 'ok')
  assert.equal(await at(NOW - 61), 'expired')
  assert.equal(await at(NOW + 3600 + 60), 'ok')
  assert.equal(await at(NOW + 3600 + 61), 'lifetime')
})

test('rotation: a previous secret is still taken; the cookie and the token are not interchangeable', async () => {
  const old = await signVisitorToken(OLD_SECRET, { userId: 'u', expiresAt: NOW + 60 })
  assert.equal((await verifyVisitorCredential(old, 'v1', opts())).ok, false)
  assert.equal(
    (await verifyVisitorCredential(old, 'v1', opts({ secrets: [SECRET, OLD_SECRET] }))).ok,
    true,
  )
  const cookie = await signAnonymousCookie(SECRET, 'u', NOW + 60)
  assert.match(cookie, /^v1a\.u\.\.\d+\.[A-Za-z0-9_-]{43}$/)
  assert.equal((await verifyVisitorCredential(cookie, 'v1a', opts())).ok, true)
  assert.equal((await verifyVisitorCredential(cookie, 'v1', opts())).ok, false)
  const token = await signVisitorToken(SECRET, { userId: 'u', expiresAt: NOW + 60 })
  assert.equal((await verifyVisitorCredential(token, 'v1a', opts())).ok, false)
  // A cookie with the token's tag swapped in is a forgery (the tag is under the mac).
  assert.equal(
    (await verifyVisitorCredential(cookie.replace(/^v1a/, 'v1'), 'v1', opts())).ok,
    false,
  )
})

test('settings: short secrets, v1-looking operator tokens, a bad skew are refused', () => {
  const base: IVisitorAuth = { mode: 'visitor', secret: SECRET }
  assert.equal(visitorSettings(base).maxLifetimeSeconds, 3600)
  assert.throws(() => visitorSettings({ ...base, secret: 'short' }))
  assert.throws(() => visitorSettings({ ...base, previousSecrets: ['short'] }))
  assert.throws(() => visitorSettings({ ...base, operatorTokens: ['v1.looks-like-a-visitor'] }))
  assert.throws(() => visitorSettings({ ...base, clockSkewSeconds: 301 }))
  assert.throws(() =>
    visitorSettings({ ...base, rate: { perUser: { capacity: 0, refillPerSecond: 1 } } }),
  )
  assert.throws(() => createAuthenticator({ auth: base, corsOrigins: ['*'] }))
})

test('cookieValue: one exact name, a repeated one counts as none', () => {
  assert.equal(cookieValue('a=1; b=2', 'b'), '2')
  assert.equal(cookieValue('ab=1', 'b'), undefined)
  assert.equal(cookieValue('b=1; b=2', 'b'), undefined)
  assert.equal(cookieValue(null, 'b'), undefined)
})

test('ipKeyOf: IPv4 as is, IPv6 by its /64; an IPv4-mapped address is its IPv4; loopback is itself', () => {
  assert.equal(ipKeyOf('203.0.113.7'), '203.0.113.7')
  assert.equal(ipKeyOf('2001:db8:1:2:3:4:5:6'), '2001:db8:1:2::/64')
  assert.equal(ipKeyOf('2001:db8:1:2::9'), '2001:db8:1:2::/64')
  assert.equal(ipKeyOf('2001:DB8::1'), '2001:db8:0:0::/64')
  assert.equal(ipKeyOf('[2001:db8:1:2::9%eth0]'), '2001:db8:1:2::/64')
  // What a dual-stack socket reports for an IPv4 client: each its own address, never one bucket.
  assert.equal(ipKeyOf('::ffff:203.0.113.7'), '203.0.113.7')
  assert.equal(ipKeyOf('::FFFF:198.51.100.1'), '198.51.100.1')
  assert.equal(ipKeyOf('::ffff:cb00:7107'), '203.0.113.7')
  assert.equal(ipKeyOf('0:0:0:0:0:ffff:203.0.113.7'), '203.0.113.7')
  assert.notEqual(ipKeyOf('::ffff:203.0.113.7'), ipKeyOf('::ffff:203.0.113.8'))
  assert.equal(ipKeyOf('::1'), '::1')
  assert.equal(ipKeyOf('0:0:0:0:0:0:0:1'), '::1')
  assert.notEqual(ipKeyOf('::1'), ipKeyOf('::ffff:127.0.0.1'))
  assert.notEqual(ipKeyOf('::1'), ipKeyOf('::2'))
  // Not an address: kept as text, bounded - never merged with another.
  assert.equal(ipKeyOf('nonsense'), 'nonsense')
  assert.equal(ipKeyOf('x'.repeat(100)).length, 64)
  assert.equal(ipKeyOf('1:2:3:4:5:6:7:8:9'), '1:2:3:4:5:6:7:8:9')
  assert.equal(ipKeyOf('1::2::3'), '1::2::3')
})

test('networkKeyOf: IPv6 by its /48, IPv4 (mapped too) as itself', () => {
  assert.equal(networkKeyOf('2001:db8:1:2:3:4:5:6'), '2001:db8:1::/48')
  assert.equal(networkKeyOf('2001:db8:1:ffff::1'), '2001:db8:1::/48')
  assert.notEqual(networkKeyOf('2001:db8:1::1'), networkKeyOf('2001:db8:2::1'))
  assert.equal(networkKeyOf('203.0.113.7'), '203.0.113.7')
  assert.equal(networkKeyOf('::ffff:203.0.113.7'), '203.0.113.7')
  assert.equal(networkKeyOf('::1'), '::1')
})

// --- the gateway in visitor mode ---------------------------------------------------------------

interface ICall {
  name: string
  sessionId: string
  args: unknown[]
}

const parked = (
  sessionId: string,
  itemId: string,
  extra: Partial<IParkedRow> = {},
): IParkedRow => ({
  sessionId,
  itemId,
  turn: 1,
  runId: 'r1',
  kind: 'approval',
  answeredBy: 'client',
  item: { kind: 'approval' },
  state: 'pending',
  ...extra,
})

const world = () => {
  // session -> owner ('' : none, started by an operator)
  const owners = new Map<string, string>([
    ['alice-s', 'alice'],
    ['bob-s', 'bob'],
    ['op-s', ''],
  ])
  const calls: ICall[] = []
  const rec =
    (name: string) =>
    async (sessionId: string, ...args: unknown[]): Promise<void> =>
      void calls.push({ name, sessionId, args })
  let ownerFails = false
  const backend: ISessionBackend = {
    create: async (sessionId, first, owner) => {
      calls.push({ name: 'create', sessionId, args: [first, owner] })
      owners.set(sessionId, owner ?? '')
    },
    message: rec('message'),
    answer: rec('answer'),
    answerChild: rec('answerChild'),
    stop: rec('stop'),
    state: async (sessionId) => {
      calls.push({ name: 'state', sessionId, args: [] })
      return { sessionId, status: 'idle' } as never
    },
    exists: async (sessionId) => {
      calls.push({ name: 'exists', sessionId, args: [] })
      return owners.has(sessionId)
    },
    parkedItem: async (sessionId, itemId) => {
      calls.push({ name: 'parkedItem', sessionId, args: [itemId] })
      if (!owners.has(sessionId)) return undefined
      if (itemId === 'sub1') return parked(sessionId, itemId, { answeredBy: 'subagent' })
      if (itemId === 'pipe1') return parked(sessionId, itemId, { answeredBy: 'pipeline' })
      return parked(sessionId, itemId)
    },
    subagents: async (sessionId) => {
      calls.push({ name: 'subagents', sessionId, args: [] })
      return []
    },
    pipelines: async (sessionId) => {
      calls.push({ name: 'pipelines', sessionId, args: [] })
      return []
    },
    ownerOf: async (sessionId) => {
      if (ownerFails) throw new Error('store down')
      const o = owners.get(sessionId)
      return o ? o : undefined
    },
    ready: async () => {},
  }
  const feed: IEventFeed = {
    after: async (stream) => {
      calls.push({ name: 'feed', sessionId: stream, args: [] })
      return []
    },
    subscribe: () => ({
      wait: (_ms, signal) =>
        new Promise((resolve) => {
          if (signal?.aborted) resolve('closed')
          signal?.addEventListener('abort', () => resolve('closed'), { once: true })
        }),
      close: () => {},
    }),
    ready: () => true,
    open: () => 0,
  }
  return { owners, calls, backend, feed, failOwner: (v: boolean) => (ownerFails = v) }
}

const silent: ILogger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} }

const AUTH: IVisitorAuth = {
  mode: 'visitor',
  secret: SECRET,
  previousSecrets: [OLD_SECRET],
  operatorTokens: [OPERATOR],
  anonymous: {},
  messageMaxChars: 50,
}

const setup = (
  auth: Partial<IVisitorAuth> = {},
  o: {
    ip?: string
    now?: () => number
    config?: Partial<IApiConfig>
    admit?: IGatewayDeps['admit']
    corsAllowHeaders?: IGatewayDeps['corsAllowHeaders']
    limiter?: IRateLimiter
  } = {},
) => {
  const w = world()
  const now = o.now ?? (() => NOW_MS)
  const handler = createGatewayHandler({
    config: {
      auth: { ...AUTH, ...auth },
      corsOrigins: [SITE],
      maxBodyBytes: 4096,
      messageMaxChars: 200,
      sse: { maxConnections: 10, keepAliveMs: 60_000, batch: 10 },
      ...o.config,
    },
    backend: w.backend,
    feed: w.feed,
    log: silent,
    now,
    rateLimiter: o.limiter ?? createMemoryRateLimiter(now),
    clientIp: (r) => r.headers.get('x-test-ip') ?? o.ip,
    ...(o.admit ? { admit: o.admit } : {}),
    ...(o.corsAllowHeaders ? { corsAllowHeaders: o.corsAllowHeaders } : {}),
  })
  const call = (path: string, init: RequestInit = {}) =>
    handler.fetch(new Request(`https://gw.example${path}`, init))
  return { ...w, handler, call }
}

const tokenFor = (userId: string, sessionId?: string, expiresAt = NOW + 600) =>
  signVisitorToken(SECRET, { userId, expiresAt, ...(sessionId ? { sessionId } : {}) })
const bearer = (t: string) => ({ authorization: `Bearer ${t}` })
const jsonOf = (h: Record<string, string>) => ({ ...h, 'content-type': 'application/json' })

// Every route that names a session, as (method, path, body).
const ROUTES = (sid: string): [string, string, string | undefined][] => [
  ['GET', `/sessions/${sid}`, undefined],
  ['POST', `/sessions/${sid}/messages`, '{"text":"hi"}'],
  ['POST', `/sessions/${sid}/answers/q1`, '{"approved":true}'],
  ['POST', `/sessions/${sid}/stop`, '{}'],
  ['GET', `/sessions/${sid}/events`, undefined],
  ['GET', `/sessions/${sid}/subagents`, undefined],
  ['GET', `/sessions/${sid}/subagents/sub1/events`, undefined],
  ['GET', `/sessions/${sid}/pipelines`, undefined],
  ['GET', `/sessions/${sid}/pipelines/pipe1/events`, undefined],
  ['GET', `/sessions/${sid}/pipelines/pipe1/nodes/draft/1/events`, undefined],
]

const send = (
  g: ReturnType<typeof setup>,
  [method, path, body]: [string, string, string | undefined],
  headers: Record<string, string>,
) => g.call(path, { method, headers: jsonOf(headers), ...(body ? { body } : {}) })

const answerOf = async (res: Response) => {
  // A stream that opened is cancelled at once: what matters is that it opened.
  if (res.headers.get('content-type')?.startsWith('text/event-stream')) {
    await res.body?.cancel()
    return { status: res.status, body: 'stream' }
  }
  return { status: res.status, body: await res.text() }
}

test('visitor mode: no credential, a forged, expired or unknown token is a 401', async () => {
  const g = setup({ anonymous: undefined })
  const path = '/sessions/alice-s'
  assert.equal((await g.call(path)).status, 401)
  assert.equal((await g.call(path, { headers: bearer('nope') })).status, 401)
  assert.equal((await g.call(path, { headers: { authorization: 'Basic x' } })).status, 401)
  const forged = await signVisitorToken('not-the-secret-0123456789abcdef-xyz', {
    userId: 'alice',
    expiresAt: NOW + 600,
  })
  assert.equal((await g.call(path, { headers: bearer(forged) })).status, 401)
  const expired = await tokenFor('alice', undefined, NOW - 120)
  assert.equal((await g.call(path, { headers: bearer(expired) })).status, 401)
  const tooLong = await tokenFor('alice', undefined, NOW + 7 * 86_400)
  assert.equal((await g.call(path, { headers: bearer(tooLong) })).status, 401)
  // Nothing of the session was read for any of them.
  assert.deepEqual(g.calls, [])
  // The right token, and a token of the previous secret, reach the owner's session.
  assert.equal((await g.call(path, { headers: bearer(await tokenFor('alice')) })).status, 200)
  const old = await signVisitorToken(OLD_SECRET, { userId: 'alice', expiresAt: NOW + 60 })
  assert.equal((await g.call(path, { headers: bearer(old) })).status, 200)
})

test('ownership: POST /sessions records the visitor; the owner reaches every route', async () => {
  const g = setup({ answerKinds: ['approval'] })
  const alice = bearer(await tokenFor('alice'))
  const res = await g.call('/sessions', {
    method: 'POST',
    headers: jsonOf(alice),
    body: '{"message":"hello"}',
  })
  assert.equal(res.status, 201)
  const { sessionId } = (await res.json()) as { sessionId: string }
  assert.equal(g.owners.get(sessionId), 'alice')
  assert.equal(g.calls.find((c) => c.name === 'create')?.args[1], 'alice')
  for (const route of ROUTES(sessionId)) {
    const r = await answerOf(await send(g, route, alice))
    assert.ok(r.status === 200 || r.status === 202, `${route[0]} ${route[1]}: ${r.status}`)
  }
})

test("another visitor's session answers exactly as a missing one, on every route, and nothing of it is read", async () => {
  const g = setup()
  const mallory = bearer(await tokenFor('mallory'))
  for (const target of ['alice-s', 'op-s']) {
    for (let i = 0; i < ROUTES(target).length; i++) {
      g.calls.length = 0
      const theirs = await answerOf(await send(g, ROUTES(target)[i]!, mallory))
      const missing = await answerOf(await send(g, ROUTES('no-such-s')[i]!, mallory))
      const route = ROUTES(target)[i]!.slice(0, 2).join(' ')
      assert.equal(theirs.status, 404, route)
      assert.equal(
        theirs.body,
        missing.body.replace('no-such-s', target),
        `${route}: the same answer as a missing session`,
      )
      assert.deepEqual(g.calls, [], `${route}: nothing of the session was read`)
    }
  }
  // An operator token reaches them all.
  assert.equal((await g.call('/sessions/alice-s', { headers: bearer(OPERATOR) })).status, 200)
  assert.equal((await g.call('/sessions/op-s', { headers: bearer(OPERATOR) })).status, 200)
})

test('a session-bound token: only its session, on every route; POST /sessions starts it once', async () => {
  const g = setup({ answerKinds: ['approval'] })
  g.owners.set('alice-s2', 'alice')
  const boundToA = bearer(await tokenFor('alice', 'alice-s'))
  for (const route of ROUTES('alice-s2')) {
    g.calls.length = 0
    const r = await answerOf(await send(g, route, boundToA))
    assert.equal(r.status, 404, route.slice(0, 2).join(' '))
    assert.deepEqual(g.calls, [])
  }
  for (const route of ROUTES('alice-s')) {
    const r = await answerOf(await send(g, route, boundToA))
    assert.ok(r.status < 300, route.slice(0, 2).join(' '))
  }
  // Starting the session it names.
  const fresh = bearer(await tokenFor('alice', 'site-chosen-1'))
  const made = await g.call('/sessions', { method: 'POST', headers: fresh })
  assert.equal(made.status, 201)
  assert.equal(((await made.json()) as { sessionId: string }).sessionId, 'site-chosen-1')
  assert.equal(g.owners.get('site-chosen-1'), 'alice')
  const again = await g.call('/sessions', { method: 'POST', headers: fresh })
  assert.equal(again.status, 409)
  // A token bound to a session someone else started cannot take it over.
  const grab = await g.call('/sessions', {
    method: 'POST',
    headers: bearer(await tokenFor('mallory', 'bob-s')),
  })
  assert.equal(grab.status, 409)
  assert.equal(g.owners.get('bob-s'), 'bob')
  // Nor one an operator started (it has no owner): it is there, so it is not started again.
  g.calls.length = 0
  const grabOp = await g.call('/sessions', {
    method: 'POST',
    headers: jsonOf(bearer(await tokenFor('mallory', 'op-s'))),
    body: '{"message":"mine now"}',
  })
  assert.equal(grabOp.status, 409)
  assert.equal(g.owners.get('op-s'), '')
  assert.equal(g.calls.filter((c) => c.name === 'create').length, 0)
})

test('the owner lookup failing is an outage (503), never an open door', async () => {
  const g = setup()
  g.failOwner(true)
  const r = await g.call('/sessions/alice-s', { headers: bearer(await tokenFor('alice')) })
  assert.equal(r.status, 503)
  // What the store said ('store down') is not in the answer.
  assert.deepEqual(await r.json(), { error: { code: 'unavailable', message: UNAVAILABLE_MESSAGE } })
})

test('a backend with no owner lookup cannot serve visitors', () => {
  const w = world()
  const { ownerOf: _, ...noOwners } = w.backend
  assert.throws(() =>
    createGatewayHandler({
      config: {
        auth: AUTH,
        corsOrigins: [],
        maxBodyBytes: 1024,
        messageMaxChars: 10,
        sse: { maxConnections: 1, keepAliveMs: 1000, batch: 1 },
      },
      backend: noOwners,
      feed: w.feed,
      log: silent,
    }),
  )
})

test('anonymous visitors: POST /sessions names one in a signed HttpOnly Secure SameSite cookie', async () => {
  const g = setup()
  const res = await g.call('/sessions', { method: 'POST', headers: { origin: SITE } })
  assert.equal(res.status, 201)
  const set = res.headers.get('set-cookie')!
  assert.match(
    set,
    /^__Host-swarm-visitor=v1a\.anon-[0-9a-f-]{36}\.\.\d+\.[A-Za-z0-9_-]{43}; Max-Age=2592000; Path=\/; HttpOnly; Secure; SameSite=Strict$/,
  )
  const cookie = set.split(';')[0]!
  const { sessionId } = (await res.json()) as { sessionId: string }
  assert.match(g.owners.get(sessionId)!, /^anon-/)
  assert.equal((await g.call(`/sessions/${sessionId}`, { headers: { cookie } })).status, 200)
  // Not renewed while young.
  assert.equal(
    (await g.call(`/sessions/${sessionId}`, { headers: { cookie } })).headers.get('set-cookie'),
    null,
  )
  // Another anonymous visitor does not reach it.
  const other = await g.call('/sessions', { method: 'POST' })
  const otherCookie = other.headers.get('set-cookie')!.split(';')[0]!
  assert.notEqual(otherCookie, cookie)
  assert.equal(
    (await g.call(`/sessions/${sessionId}`, { headers: { cookie: otherCookie } })).status,
    404,
  )
  // Without a cookie, only POST /sessions names a visitor; every other route is a 401.
  assert.equal((await g.call(`/sessions/${sessionId}`)).status, 401)
})

test('anonymous cookie tampering: a changed id, mac or expiry counts as no cookie', async () => {
  const g = setup()
  const res = await g.call('/sessions', { method: 'POST' })
  const cookie = res.headers.get('set-cookie')!.split(';')[0]!
  const { sessionId } = (await res.json()) as { sessionId: string }
  const [name, value] = cookie.split('=') as [string, string]
  const [tag, user, , exp, mac] = value.split('.') as string[]
  for (const bad of [
    `${tag}.anon-someone-else..${exp}.${mac}`,
    `${tag}.${user}..${exp}.${flipMac(mac!)}`,
    ...nonCanonical(mac!).map((m) => `${tag}.${user}..${exp}.${m}`),
    `${tag}.${user}..${Number(exp) + 3600}.${mac}`,
    `${tag}.${user}.${sessionId}.${exp}.${mac}`,
    `v1.${user}..${exp}.${mac}`,
  ]) {
    const headers = { cookie: `${name}=${bad}` }
    assert.equal((await g.call(`/sessions/${sessionId}`, { headers })).status, 401, bad)
    // On POST /sessions a bad cookie gets a NEW visitor, never the old one.
    const made = await g.call('/sessions', { method: 'POST', headers })
    assert.equal(made.status, 201)
    const newOwner = g.owners.get(((await made.json()) as { sessionId: string }).sessionId)
    assert.notEqual(newOwner, user)
  }
  // The same cookie twice (one planted): neither is taken.
  const twice = { cookie: `${cookie}; ${cookie}` }
  assert.equal((await g.call(`/sessions/${sessionId}`, { headers: twice })).status, 401)
  // The cookie's value as a bearer token is refused (another tag).
  assert.equal((await g.call(`/sessions/${sessionId}`, { headers: bearer(value) })).status, 401)
  // An expired cookie (past its lifetime and the skew) is no cookie.
  const later = setup({}, { now: () => NOW_MS + (30 * 86_400 + 120) * 1000 })
  later.owners.set(sessionId, user!)
  assert.equal((await later.call(`/sessions/${sessionId}`, { headers: { cookie } })).status, 401)
  // Past half its life it is renewed, for the same visitor.
  const half = setup({}, { now: () => NOW_MS + 16 * 86_400 * 1000 })
  half.owners.set(sessionId, user!)
  const renewed = await half.call(`/sessions/${sessionId}`, { headers: { cookie } })
  assert.equal(renewed.status, 200)
  assert.match(renewed.headers.get('set-cookie')!, new RegExp(`=v1a\\.${user}\\.\\.`))
})

test('the cookie from an origin that is not allowed is refused (403); the site and the gateway itself are fine', async () => {
  const g = setup()
  const res = await g.call('/sessions', { method: 'POST' })
  const cookie = res.headers.get('set-cookie')!.split(';')[0]!
  const { sessionId } = (await res.json()) as { sessionId: string }
  g.calls.length = 0
  const evil = await g.call(`/sessions/${sessionId}/messages`, {
    method: 'POST',
    headers: jsonOf({ cookie, origin: 'https://evil.example' }),
    body: '{"text":"hi"}',
  })
  assert.equal(evil.status, 403)
  assert.equal(evil.headers.get('access-control-allow-origin'), null)
  assert.equal(
    (await g.call('/sessions', { method: 'POST', headers: { origin: 'https://evil.example' } }))
      .status,
    403,
  )
  assert.deepEqual(g.calls, [])
  for (const origin of [SITE, 'https://gw.example']) {
    assert.equal(
      (await g.call(`/sessions/${sessionId}`, { headers: { cookie, origin } })).status,
      200,
      origin,
    )
  }
})

test('CORS with credentials: listed origins only, exact, never "*"; preflight', async () => {
  const g = setup()
  const pre = await g.call('/sessions', { method: 'OPTIONS', headers: { origin: SITE } })
  assert.equal(pre.status, 204)
  assert.equal(pre.headers.get('access-control-allow-origin'), SITE)
  assert.equal(pre.headers.get('access-control-allow-credentials'), 'true')
  assert.equal(pre.headers.get('vary'), 'Origin')
  const foreign = await g.call('/sessions', {
    method: 'OPTIONS',
    headers: { origin: 'https://evil.example' },
  })
  assert.deepEqual([...foreign.headers], [])
  const actual = await g.call('/sessions/alice-s', {
    headers: { ...bearer(await tokenFor('alice')), origin: SITE },
  })
  assert.equal(actual.headers.get('access-control-allow-origin'), SITE)
  assert.equal(actual.headers.get('access-control-allow-credentials'), 'true')
  const notListed = await g.call('/sessions/alice-s', {
    headers: { ...bearer(await tokenFor('alice')), origin: 'https://evil.example' },
  })
  assert.equal(notListed.headers.get('access-control-allow-origin'), null)
  assert.equal(notListed.headers.get('access-control-allow-credentials'), null)
  // A wildcard with visitor auth does not start.
  assert.throws(() => setup({}, { config: { corsOrigins: ['*', SITE] } }))
})

test("CORS preflight: a platform's own request headers (corsAllowHeaders) are allowed, nothing else", async () => {
  const allowedOf = async (g: ReturnType<typeof setup>, origin = SITE) =>
    (
      (await g.call('/sessions', { method: 'OPTIONS', headers: { origin } })).headers.get(
        'access-control-allow-headers',
      ) ?? ''
    ).split(/,\s*/)
  // By default only the API's own.
  assert.deepEqual(await allowedOf(setup()), ['authorization', 'content-type', 'last-event-id'])
  // A captcha token a platform's admit reads: allowed in the preflight, on a listed origin only.
  const g = setup({}, { corsAllowHeaders: ['cf-turnstile-response'] })
  assert.deepEqual(await allowedOf(g), [
    'authorization',
    'content-type',
    'last-event-id',
    'cf-turnstile-response',
  ])
  assert.deepEqual(await allowedOf(g, 'https://evil.example'), [''])
  // Not a header name (a list smuggled in, a capital, a space): refuses to start.
  for (const bad of ['a, b', 'Cf-Token', 'x token', '', '-x']) {
    assert.throws(() => setup({}, { corsAllowHeaders: [bad] }), /corsAllowHeaders/, bad)
  }
})

test('corsHeaders with credentials: "*" never matches, a listed origin is echoed with credentials', () => {
  assert.deepEqual(corsHeaders('https://evil.example', ['*'], false, true), {})
  assert.deepEqual(corsHeaders('https://evil.example', ['*', SITE], true, true), {})
  assert.deepEqual(corsHeaders(SITE, ['*', SITE], false, true), {
    'access-control-allow-origin': SITE,
    vary: 'Origin',
    'access-control-allow-credentials': 'true',
    'access-control-expose-headers': 'agent-protocol-version',
  })
  // Without credentials (bearer mode) "*" still means any origin, and no credentials.
  assert.equal(corsHeaders('https://x', ['*'], false)['access-control-allow-origin'], '*')
  assert.equal(corsHeaders(SITE, [SITE], false)['access-control-allow-credentials'], undefined)
})

test('event streams cross-origin: by the cookie (EventSource withCredentials) or ?access_token=', async () => {
  const g = setup()
  const made = await g.call('/sessions', { method: 'POST', headers: { origin: SITE } })
  const cookie = made.headers.get('set-cookie')!.split(';')[0]!
  const { sessionId } = (await made.json()) as { sessionId: string }
  const viaCookie = await g.call(`/sessions/${sessionId}/events`, {
    headers: { cookie, origin: SITE },
  })
  assert.equal(viaCookie.status, 200)
  assert.equal(viaCookie.headers.get('content-type'), 'text/event-stream; charset=utf-8')
  assert.equal(viaCookie.headers.get('access-control-allow-origin'), SITE)
  assert.equal(viaCookie.headers.get('access-control-allow-credentials'), 'true')
  await viaCookie.body!.cancel()
  const token = await tokenFor('alice', 'alice-s', NOW + 300)
  const viaQuery = await g.call(`/sessions/alice-s/events?access_token=${token}`, {
    headers: { origin: SITE },
  })
  assert.equal(viaQuery.status, 200)
  await viaQuery.body!.cancel()
  // A query token reaches only what the token may: another session, another user, a forgery.
  const other = await g.call(`/sessions/bob-s/events?access_token=${token}`)
  assert.equal(other.status, 404)
  assert.equal((await g.call(`/sessions/alice-s/events?access_token=x${token}`)).status, 401)
  // Not on a route that is not a stream.
  assert.equal((await g.call(`/sessions/alice-s?access_token=${token}`)).status, 401)
})

test("a visitor's message is bounded by the visitor limit (413); an operator's by the API's", async () => {
  const g = setup()
  const alice = jsonOf(bearer(await tokenFor('alice')))
  const long = JSON.stringify({ text: 'x'.repeat(51) })
  g.calls.length = 0
  const over = await g.call('/sessions/alice-s/messages', {
    method: 'POST',
    headers: alice,
    body: long,
  })
  assert.equal(over.status, 413)
  assert.equal(((await over.json()) as { error: { code: string } }).error.code, 'message_too_long')
  const first = await g.call('/sessions', {
    method: 'POST',
    headers: alice,
    body: JSON.stringify({ message: 'x'.repeat(51) }),
  })
  assert.equal(first.status, 413)
  assert.equal(g.calls.filter((c) => c.name === 'message' || c.name === 'create').length, 0)
  const fits = JSON.stringify({ text: 'x'.repeat(50) })
  assert.equal(
    (await g.call('/sessions/alice-s/messages', { method: 'POST', headers: alice, body: fits }))
      .status,
    202,
  )
  const op = jsonOf(bearer(OPERATOR))
  assert.equal(
    (await g.call('/sessions/alice-s/messages', { method: 'POST', headers: op, body: long }))
      .status,
    202,
  )
})

test('rate limits: per user and per address, 429 with Retry-After, and the backend never sees it', async () => {
  let now = NOW_MS
  const g = setup(
    {
      answerKinds: ['approval'],
      rate: {
        perUser: { capacity: 2, refillPerSecond: 0.5 },
        perIp: { capacity: 3, refillPerSecond: 0.1 },
      },
    },
    { ip: '203.0.113.7', now: () => now },
  )
  g.owners.set('carol-s', 'carol')
  const alice = jsonOf(bearer(await tokenFor('alice')))
  const msg = (headers: Record<string, string>, sid = 'alice-s') =>
    g.call(`/sessions/${sid}/messages`, { method: 'POST', headers, body: '{"text":"hi"}' })
  assert.equal((await msg(alice)).status, 202)
  assert.equal((await msg(alice)).status, 202)
  const before = g.calls.filter((c) => c.name === 'message').length
  const limited = await msg(alice)
  assert.equal(limited.status, 429)
  assert.equal(limited.headers.get('retry-after'), '2')
  assert.equal(((await limited.json()) as { error: { code: string } }).error.code, 'rate_limited')
  // Answers count too, and creating a session.
  assert.equal(
    (
      await g.call('/sessions/alice-s/answers/q1', {
        method: 'POST',
        headers: alice,
        body: '{"approved":true}',
      })
    ).status,
    429,
  )
  assert.equal(g.calls.filter((c) => c.name === 'message' || c.name === 'answer').length, before)
  // Another user from the same address: the address' bucket (3) has one left (a request the
  // user's own bucket refused took nothing of it).
  const carol = jsonOf(bearer(await tokenFor('carol')))
  assert.equal((await msg(carol, 'carol-s')).status, 202)
  const byIp = await msg(carol, 'carol-s')
  assert.equal(byIp.status, 429)
  assert.equal(byIp.headers.get('retry-after'), '10')
  // Another user from another address is not held back by either.
  g.owners.set('dave-s', 'dave')
  const dave = jsonOf(bearer(await tokenFor('dave')))
  assert.equal((await msg({ ...dave, 'x-test-ip': '198.51.100.1' }, 'dave-s')).status, 202)
  // Time refills them.
  now += 20_000
  assert.equal((await msg(alice)).status, 202)
  // Operators are not limited.
  for (let i = 0; i < 5; i++) assert.equal((await msg(jsonOf(bearer(OPERATOR)))).status, 202)
  // Reading is not limited.
  for (let i = 0; i < 5; i++) {
    assert.equal((await g.call('/sessions/alice-s', { headers: alice })).status, 200)
  }
})

test('bearer mode is unchanged: one token, every session, no cookie, no credentials in CORS', async () => {
  const w = world()
  const handler = createGatewayHandler({
    config: {
      auth: { mode: 'bearer', tokens: [OPERATOR] },
      corsOrigins: [SITE],
      maxBodyBytes: 1024,
      messageMaxChars: 100,
      sse: { maxConnections: 1, keepAliveMs: 1000, batch: 1 },
    },
    backend: w.backend,
    feed: w.feed,
    log: silent,
  })
  const r = await handler.fetch(
    new Request('https://gw.example/sessions/alice-s', {
      headers: { ...bearer(OPERATOR), origin: SITE },
    }),
  )
  assert.equal(r.status, 200)
  assert.equal(r.headers.get('access-control-allow-credentials'), null)
  const made = await handler.fetch(
    new Request('https://gw.example/sessions', { method: 'POST', headers: bearer(OPERATOR) }),
  )
  assert.equal(made.status, 201)
  assert.equal(made.headers.get('set-cookie'), null)
  assert.equal(w.calls.find((c) => c.name === 'create')?.args[1], undefined)
  // A visitor token means nothing here.
  const t = await tokenFor('alice')
  assert.equal(
    (
      await handler.fetch(
        new Request('https://gw.example/sessions/alice-s', { headers: bearer(t) }),
      )
    ).status,
    401,
  )
})

// --- review of 8bec3de: who answers what, the spend caps, the query token, the cookie's name ----

// Items whose id starts with t are `tool` items (a deferResult's output), the others approvals.
const kindOf = (itemId: string) => (itemId.startsWith('t') ? 'tool' : 'approval')
const withKinds = (auth: Partial<IVisitorAuth>) => {
  const g = setup(auth)
  const parkedItem = g.backend.parkedItem
  g.backend.parkedItem = async (sessionId, itemId) => {
    const row = await parkedItem(sessionId, itemId)
    return row && { ...row, kind: kindOf(itemId), item: { kind: kindOf(itemId) } }
  }
  return g
}

test('answers: by default a visitor answers no parked item - neither an approval nor a tool result; an operator answers both', async () => {
  const g = withKinds({})
  const alice = jsonOf(bearer(await tokenFor('alice')))
  const op = jsonOf(bearer(OPERATOR))
  const ans = (headers: Record<string, string>, item: string, body: string) =>
    g.call(`/sessions/alice-s/answers/${item}`, { method: 'POST', headers, body })
  const answered = (): string[] =>
    g.calls
      .filter((c) => c.name === 'answer')
      .map((c) => (c.args[0] as { requestId: string }).requestId)
  for (const [item, body] of [
    ['q1', '{"approved":true}'],
    ['t1', '{"output":{"refund":"approved"}}'],
  ] as const) {
    g.calls.length = 0
    const r = await ans(alice, item, body)
    assert.equal(r.status, 403, item)
    assert.equal(((await r.json()) as { error: { code: string } }).error.code, 'answer_not_allowed')
    // Refused before the item is read, and nothing reached the session.
    assert.deepEqual(g.calls, [], item)
    assert.equal((await ans(op, item, body)).status, 202, `operator ${item}`)
    assert.deepEqual(answered(), [item])
  }
})

test("answers: guard - an answer held before its item is on record keeps the visitors' kinds (by its shape)", async () => {
  const alice = jsonOf(bearer(await tokenFor('alice')))
  for (const [kinds, expected] of [
    [['approval'], { approval: 202, tool: 403 }],
    [['tool'], { approval: 403, tool: 202 }],
  ] as const) {
    const g = setup({ answerKinds: [...kinds] })
    // No row yet, and the session's turn runs: the answer is held, its kind is its shape's.
    g.backend.parkedItem = async () => undefined
    g.backend.state = async (sessionId) => ({ sessionId, status: 'running' }) as never
    for (const [kind, status] of Object.entries(expected)) {
      g.calls.length = 0
      const r = await g.call('/sessions/alice-s/answers/early1', {
        method: 'POST',
        headers: alice,
        body: kind === 'tool' ? '{"output":{"choice":["Blue"]}}' : '{"approved":true}',
      })
      assert.equal(r.status, status, `${kinds.join('+')} ${kind}`)
      assert.equal(
        g.calls.filter((c) => c.name === 'answer').length,
        status === 202 ? 1 : 0,
        `${kinds.join('+')} ${kind}: the session signalled only when allowed`,
      )
      if (status === 202)
        assert.deepEqual(await r.json(), { requestId: 'early1', kind, held: true })
    }
  }
})

test('answers: answerKinds lets visitors answer the listed kinds only, per kind', async () => {
  const alice = jsonOf(bearer(await tokenFor('alice')))
  const op = jsonOf(bearer(OPERATOR))
  const bodyOf = (item: string) =>
    kindOf(item) === 'tool' ? '{"output":"done"}' : '{"approved":true}'
  const cases: [('approval' | 'tool')[], Record<string, number>][] = [
    [['approval'], { q1: 202, t1: 403 }],
    [['tool'], { q1: 403, t1: 202 }],
    [['approval', 'tool'], { q1: 202, t1: 202 }],
  ]
  for (const [kinds, expected] of cases) {
    const g = withKinds({ answerKinds: kinds })
    for (const [item, status] of Object.entries(expected)) {
      g.calls.length = 0
      const r = await g.call(`/sessions/alice-s/answers/${item}`, {
        method: 'POST',
        headers: alice,
        body: bodyOf(item),
      })
      assert.equal(r.status, status, `${kinds.join('+')} ${item}`)
      assert.equal(
        g.calls.filter((c) => c.name === 'answer').length,
        status === 202 ? 1 : 0,
        `${kinds.join('+')} ${item}: the session signalled only when allowed`,
      )
      // An operator answers every kind, whatever visitors may.
      const o = await g.call(`/sessions/alice-s/answers/${item}`, {
        method: 'POST',
        headers: op,
        body: bodyOf(item),
      })
      assert.equal(o.status, 202, `operator ${item}`)
    }
  }
  assert.throws(() => visitorSettings({ ...AUTH, answerKinds: ['nope' as never] }), /answerKinds/)
  assert.deepEqual(visitorSettings({ ...AUTH, answerKinds: undefined }).answerKinds, [])
})

test('rate: the network bucket (IPv6 /48) holds back a client hopping /64s; IPv4 takes only its address bucket', async () => {
  const g = setup({
    rate: {
      perIp: { capacity: 2, refillPerSecond: 0.01 },
      perNetwork: { capacity: 3, refillPerSecond: 0.01 },
    },
  })
  const msg = async (ip: string, user: string) => {
    g.owners.set(`${user}-s`, user)
    return (
      await g.call(`/sessions/${user}-s/messages`, {
        method: 'POST',
        headers: { ...jsonOf(bearer(await tokenFor(user))), 'x-test-ip': ip },
        body: '{"text":"hi"}',
      })
    ).status
  }
  // Each request from another /64 of one /48 (and as another user): the /48 still counts them.
  assert.equal(await msg('2001:db8:7:1::1', 'u1'), 202)
  assert.equal(await msg('2001:db8:7:2::1', 'u2'), 202)
  assert.equal(await msg('2001:db8:7:3::1', 'u3'), 202)
  assert.equal(await msg('2001:db8:7:4::1', 'u4'), 429)
  // Another /48 is not held back.
  assert.equal(await msg('2001:db8:8:1::1', 'u5'), 202)
  // IPv4: the address bucket (2), no second bucket of the same address.
  assert.equal(await msg('203.0.113.50', 'v1'), 202)
  assert.equal(await msg('::ffff:203.0.113.50', 'v2'), 202)
  assert.equal(await msg('203.0.113.50', 'v3'), 429)
  // A dual-stack socket's mapped addresses are separate clients, not one bucket.
  assert.equal(await msg('::ffff:203.0.113.51', 'v4'), 202)
  assert.equal(await msg('::ffff:203.0.113.52', 'v5'), 202)
})

test('rate: every visitor together - a burst cap and a daily budget no new cookie resets; 429 with Retry-After', async () => {
  let now = NOW_MS
  const g = setup(
    { rate: { global: { capacity: 3, refillPerSecond: 1 }, globalPerDay: 5 } },
    { now: () => now },
  )
  // Anonymous visitors, each with a fresh cookie (as a script would make them).
  const fresh = () => g.call('/sessions', { method: 'POST', headers: { origin: SITE } })
  for (let i = 0; i < 3; i++) assert.equal((await fresh()).status, 201)
  const burst = await fresh()
  assert.equal(burst.status, 429)
  assert.equal(burst.headers.get('retry-after'), '1')
  now += 2000
  for (let i = 0; i < 2; i++) assert.equal((await fresh()).status, 201)
  now += 10_000
  // Five of the day's five are spent: the next one waits for the day's refill (86 400 / 5 s).
  const day = await fresh()
  assert.equal(day.status, 429)
  assert.ok(Number(day.headers.get('retry-after')) > 17_000, day.headers.get('retry-after')!)
  const created = g.calls.filter((c) => c.name === 'create').length
  assert.equal(created, 5, 'a refused request never reached the backend')
  // Operators are not counted.
  assert.equal(
    (await g.call('/sessions', { method: 'POST', headers: bearer(OPERATOR) })).status,
    201,
  )
  assert.throws(() => visitorSettings({ ...AUTH, rate: { globalPerDay: 0 } }), /globalPerDay/)
  assert.throws(() => visitorSettings({ ...AUTH, rate: { globalPerDay: 1.5 } }), /globalPerDay/)
  assert.throws(
    () => visitorSettings({ ...AUTH, rate: { global: { capacity: 0, refillPerSecond: 1 } } }),
    /global/,
  )
  assert.throws(
    () => visitorSettings({ ...AUTH, rate: { perNetwork: { capacity: 1, refillPerSecond: 0 } } }),
    /perNetwork/,
  )
})

test('rate: a limiter that cannot be reached refuses (503, nothing of its error) - never an open door', async () => {
  const w = world()
  const logged: string[] = []
  const down: IRateLimiter = {
    take: async () => {
      throw new Error('limiter object at colo-xyz unreachable')
    },
  }
  const handler = createGatewayHandler({
    config: {
      auth: { ...AUTH, rate: { global: { capacity: 10, refillPerSecond: 1 } } },
      corsOrigins: [SITE],
      maxBodyBytes: 4096,
      messageMaxChars: 200,
      sse: { maxConnections: 10, keepAliveMs: 60_000, batch: 10 },
    },
    backend: w.backend,
    feed: w.feed,
    log: { ...silent, error: (_m, f) => void logged.push(JSON.stringify(f)) },
    now: () => NOW_MS,
    rateLimiter: down,
  })
  const r = await handler.fetch(
    new Request('https://gw.example/sessions/alice-s/messages', {
      method: 'POST',
      headers: jsonOf(bearer(await tokenFor('alice'))),
      body: '{"text":"hi"}',
    }),
  )
  assert.equal(r.status, 503)
  assert.equal(r.headers.get('retry-after'), '2')
  const text = await r.text()
  assert.doesNotMatch(text, /colo-xyz|unreachable|limiter/)
  assert.equal(w.calls.filter((c) => c.name === 'message').length, 0)
  assert.match(logged.join('\n'), /colo-xyz/, 'the detail is in the log')
})

test('rate: the memory limiter forgets a bucket once it is full again (idle visitors leave nothing)', async () => {
  let now = 0
  const limiter = createMemoryRateLimiter(() => now, 10_000, 60_000)
  const rule = { capacity: 2, refillPerSecond: 1 }
  for (let i = 0; i < 100; i++) await limiter.take(`user:anon-${i}`, rule)
  assert.equal(limiter.size(), 100)
  // Two seconds refill them all, but nothing sweeps before a minute has passed.
  now = 30_000
  await limiter.take('user:late', rule)
  assert.equal(limiter.size(), 101)
  now = 60_000
  await limiter.take('user:latest', rule)
  assert.equal(limiter.size(), 1, 'only the bucket just taken is left')
  // A bucket still refilling is kept, with its count.
  const slow = { capacity: 1, refillPerSecond: 0.001 }
  assert.deepEqual(await limiter.take('user:slow', slow), { ok: true })
  now = 120_000
  await limiter.take('user:other', rule)
  assert.equal((await limiter.take('user:slow', slow)).ok, false, 'still empty: not forgotten')
})

test('?access_token=: only a session-bound token that expires within 300 s; never an operator token; the header wins', async () => {
  const g = setup()
  const path = '/sessions/alice-s/events'
  const stream = async (q: string, headers: Record<string, string> = {}) => {
    const r = await g.call(`${path}?access_token=${q}`, { headers })
    const body = r.headers.get('content-type')?.startsWith('text/event-stream')
      ? (await r.body!.cancel(), 'stream')
      : await r.text()
    return { status: r.status, body }
  }
  // Bound and short: taken (300 s left is the limit).
  assert.equal((await stream(await tokenFor('alice', 'alice-s', NOW + 300))).status, 200)
  // Bound but 301 s left - though the maximum lifetime of a header token is an hour.
  const long = await stream(await tokenFor('alice', 'alice-s', NOW + 301))
  assert.equal(long.status, 401)
  assert.match(long.body, /bound to one session that expires within 300 seconds/)
  // Short but reaching every session of the visitor.
  const unbound = await stream(await tokenFor('alice', undefined, NOW + 60))
  assert.equal(unbound.status, 401)
  assert.match(unbound.body, /bound to one session/)
  // An operator token in a URL: refused, never an operator.
  const opq = await stream(OPERATOR)
  assert.equal(opq.status, 401)
  assert.match(opq.body, /Authorization header/)
  assert.equal(
    (await g.call(`/sessions/op-s/events?access_token=${OPERATOR}`)).status,
    401,
    "an operator's session by an operator token in the URL",
  )
  // The header wins: a good header with junk in the URL is the header's visitor...
  assert.equal(
    (await stream('junk', bearer(await tokenFor('alice')))).status,
    200,
    'the header is the credential',
  )
  // ...and a bad header is not rescued by a good URL token.
  assert.equal(
    (await stream(await tokenFor('alice', 'alice-s', NOW + 60), bearer('nope'))).status,
    401,
  )
  // A header token of another visitor is that visitor, whatever the URL says.
  assert.equal(
    (await stream(await tokenFor('alice', 'alice-s', NOW + 60), bearer(await tokenFor('bob'))))
      .status,
    404,
  )
  assert.deepEqual(
    g.calls.filter((c) => c.sessionId === 'op-s'),
    [],
    'nothing of the operator session was read',
  )
})

test("the cookie's name: __Host- required unless explicitly waived (a startup error otherwise)", () => {
  const anon = (anonymous: IVisitorAuth['anonymous']) =>
    visitorSettings({ mode: 'visitor', secret: SECRET, anonymous })
  assert.equal(anon({}).anonymous!.cookieName, '__Host-swarm-visitor')
  assert.equal(anon({ cookieName: '__Host-chat' }).anonymous!.cookieName, '__Host-chat')
  for (const cookieName of ['chat', '__Secure-chat', '__host-chat', 'x__Host-chat']) {
    assert.throws(() => anon({ cookieName }), /must start with "__Host-"/, cookieName)
  }
  assert.equal(
    anon({ cookieName: 'chat', allowNonHostCookieName: true }).anonymous!.cookieName,
    'chat',
  )
  // The handler does not start with it either.
  assert.throws(() => setup({ anonymous: { cookieName: 'chat' } }), /__Host-/)
})

test('the cookie from Origin "null" or a lookalike origin is refused (403), and nothing is read', async () => {
  const g = setup()
  const made = await g.call('/sessions', { method: 'POST', headers: { origin: SITE } })
  const cookie = made.headers.get('set-cookie')!.split(';')[0]!
  const { sessionId } = (await made.json()) as { sessionId: string }
  g.calls.length = 0
  for (const origin of [
    'null',
    'https://site.example.evil',
    'https://site.example:444',
    'http://site.example',
    'https://evil.site.example',
    'https://SITE.example',
    'https://site.example/',
    'https://gw.example.evil',
    'https://gw.example:8443',
    '',
  ]) {
    for (const [method, path] of [
      ['GET', `/sessions/${sessionId}`],
      ['GET', `/sessions/${sessionId}/events`],
      ['POST', '/sessions'],
    ] as const) {
      const r = await g.call(path, { method, headers: { cookie, origin } })
      assert.equal(r.status, 403, `${origin} ${method} ${path}`)
      assert.equal(r.headers.get('access-control-allow-origin'), null)
      assert.equal(r.headers.get('set-cookie'), null)
    }
  }
  assert.deepEqual(g.calls, [])
})

test('a bad or unknown Authorization header next to a valid cookie is a 401 - the cookie is no fallback', async () => {
  const g = setup()
  const made = await g.call('/sessions', { method: 'POST', headers: { origin: SITE } })
  const cookie = made.headers.get('set-cookie')!.split(';')[0]!
  const { sessionId } = (await made.json()) as { sessionId: string }
  assert.equal((await g.call(`/sessions/${sessionId}`, { headers: { cookie } })).status, 200)
  g.calls.length = 0
  for (const authorization of [
    'Bearer nope',
    'Bearer ',
    'Basic dXNlcjpwYXNz',
    'Token abc',
    'Bearer a b',
    `Bearer v1.alice..${NOW + 60}.${'A'.repeat(43)}`,
    '',
  ]) {
    for (const path of [`/sessions/${sessionId}`, `/sessions/${sessionId}/events`]) {
      const r = await g.call(path, { headers: { cookie, authorization, origin: SITE } })
      assert.equal(r.status, 401, `${JSON.stringify(authorization)} ${path}`)
    }
    // Nor does POST /sessions name a new visitor for it.
    const p = await g.call('/sessions', { method: 'POST', headers: { cookie, authorization } })
    assert.equal(p.status, 401, JSON.stringify(authorization))
    assert.equal(p.headers.get('set-cookie'), null)
  }
  assert.deepEqual(g.calls, [])
})

test('the cookie on a stream is never renewed (its headers are gone early); on other routes it is', async () => {
  const g = setup()
  const made = await g.call('/sessions', { method: 'POST', headers: { origin: SITE } })
  const cookie = made.headers.get('set-cookie')!.split(';')[0]!
  const { sessionId } = (await made.json()) as { sessionId: string }
  const owner = g.owners.get(sessionId)!
  const half = setup({}, { now: () => NOW_MS + 16 * 86_400 * 1000 })
  half.owners.set(sessionId, owner)
  for (const path of [
    `/sessions/${sessionId}/events`,
    `/sessions/${sessionId}/subagents/sub1/events`,
    `/sessions/${sessionId}/pipelines/pipe1/events`,
    `/sessions/${sessionId}/pipelines/pipe1/nodes/draft/1/events`,
  ]) {
    const r = await half.call(path, { headers: { cookie } })
    assert.equal(r.status, 200, path)
    assert.equal(r.headers.get('set-cookie'), null, path)
    await r.body!.cancel()
  }
  const plain = await half.call(`/sessions/${sessionId}`, { headers: { cookie } })
  assert.match(plain.headers.get('set-cookie') ?? '', /^__Host-swarm-visitor=v1a\./)
})

test('a correctly signed cookie that expires beyond its lifetime + the skew is refused', async () => {
  const g = setup()
  g.owners.set('anon-s', 'anon-x')
  const ttl = 30 * 86_400
  const at = async (expiresAt: number) => {
    const value = await signAnonymousCookie(SECRET, 'anon-x', expiresAt)
    return (
      await g.call('/sessions/anon-s', { headers: { cookie: `__Host-swarm-visitor=${value}` } })
    ).status
  }
  assert.equal(await at(NOW + ttl + 60), 200, 'at the edge: lifetime + skew')
  assert.equal(await at(NOW + ttl + 61), 401)
  assert.equal(await at(NOW + 10 * ttl), 401)
  // On POST /sessions such a cookie is no cookie: a NEW visitor, never anon-x.
  const value = await signAnonymousCookie(SECRET, 'anon-x', NOW + ttl + 61)
  const made = await g.call('/sessions', {
    method: 'POST',
    headers: { cookie: `__Host-swarm-visitor=${value}` },
  })
  assert.equal(made.status, 201)
  const { sessionId } = (await made.json()) as { sessionId: string }
  assert.notEqual(g.owners.get(sessionId), 'anon-x')
})

test('internal error text never reaches a client: /readyz unauthenticated, a store outage', async () => {
  const w = world()
  const logged: string[] = []
  const handler = createGatewayHandler({
    config: {
      auth: AUTH,
      corsOrigins: [SITE],
      maxBodyBytes: 4096,
      messageMaxChars: 200,
      sse: { maxConnections: 10, keepAliveMs: 60_000, batch: 10 },
    },
    backend: {
      ...w.backend,
      ready: async () => {
        throw new Error('connect ECONNREFUSED 10.1.2.3:5432 (db-primary.internal)')
      },
      state: async () => {
        throw new BackendUnavailableError('postgres: password authentication failed for "svc"')
      },
    },
    feed: w.feed,
    log: {
      ...silent,
      warn: (_m, f) => void logged.push(JSON.stringify(f)),
      error: (_m, f) => void logged.push(JSON.stringify(f)),
    },
    now: () => NOW_MS,
  })
  const ready = await handler.fetch(new Request('https://gw.example/readyz'))
  assert.equal(ready.status, 503)
  const readyText = await ready.text()
  assert.doesNotMatch(readyText, /ECONNREFUSED|10\.1\.2\.3|5432|internal/)
  assert.deepEqual(JSON.parse(readyText), {
    status: 'not ready',
    checks: { events: 'ok', backend: 'down' },
  })
  const state = await handler.fetch(
    new Request('https://gw.example/sessions/alice-s', {
      headers: bearer(await tokenFor('alice')),
    }),
  )
  assert.equal(state.status, 503)
  const stateText = await state.text()
  assert.doesNotMatch(stateText, /postgres|password|svc/)
  assert.deepEqual(JSON.parse(stateText), {
    error: { code: 'unavailable', message: UNAVAILABLE_MESSAGE },
  })
  assert.match(logged.join('\n'), /ECONNREFUSED/)
  assert.match(logged.join('\n'), /password authentication failed/)
})

test("admit: a platform's own check runs after the credential, the owner and the buckets - for writes only", async () => {
  const seen: IAdmission[] = []
  const unread: boolean[] = []
  // `seen` read through a function: an assertion of it being empty narrows the array itself.
  const at = (i: number): IAdmission => seen.at(i)!
  let refuse: Error | undefined
  const g = setup(
    { rate: { perUser: { capacity: 3, refillPerSecond: 0.001 } } },
    {
      admit: async (a) => {
        seen.push(a)
        unread.push(!a.request.bodyUsed)
        if (refuse) throw refuse
      },
    },
  )
  const alice = bearer(await tokenFor('alice'))
  // No credential, someone else's session: refused before the hook - it never sees them.
  assert.equal((await send(g, ROUTES('alice-s')[1]!, {})).status, 401)
  assert.equal((await send(g, ROUTES('bob-s')[1]!, alice)).status, 404)
  assert.deepEqual(seen, [])
  // Reads and stop never go through it.
  for (const r of [ROUTES('alice-s')[0]!, ROUTES('alice-s')[3]!]) {
    assert.equal((await send(g, r, alice)).status < 300, true)
  }
  assert.deepEqual(seen, [])
  // A message: the hook sees who, which session, which route - and the body is still unread.
  assert.equal((await send(g, ROUTES('alice-s')[1]!, alice)).status, 202)
  assert.equal(seen.length, 1)
  assert.equal(at(0).route, 'message')
  assert.equal(at(0).sessionId, 'alice-s')
  assert.deepEqual(at(0).principal, { kind: 'visitor', userId: 'alice', via: 'token' })
  assert.deepEqual(unread, [true])
  // Its refusal (an HttpError) reaches the client as it is, with CORS; the backend never sees it.
  refuse = new HttpError(429, 'budget', 'the day is over', { 'retry-after': '60' })
  const before = g.calls.filter((c) => c.name === 'create').length
  const refused = await g.call('/sessions', {
    method: 'POST',
    headers: jsonOf({ ...alice, origin: SITE }),
    body: '{"message":"hi"}',
  })
  assert.equal(refused.status, 429)
  assert.equal(refused.headers.get('retry-after'), '60')
  assert.equal(refused.headers.get('access-control-allow-origin'), SITE)
  assert.match(await refused.text(), /the day is over/)
  assert.equal(at(-1).route, 'create')
  assert.equal(at(-1).sessionId, undefined)
  assert.equal(g.calls.filter((c) => c.name === 'create').length, before)
  // Any other error refuses too, as a 503 that names nothing.
  refuse = new Error('limiter store at 10.0.0.7 is down')
  const failed = await send(g, ROUTES('alice-s')[1]!, alice)
  assert.equal(failed.status, 503)
  assert.doesNotMatch(await failed.text(), /10\.0\.0\.7|limiter/)
  // Over the visitor's own bucket: 429 from the gateway, the hook not even asked.
  refuse = undefined
  const n = seen.length
  assert.equal((await send(g, ROUTES('alice-s')[1]!, alice)).status, 429)
  assert.equal(seen.length, n)
})

test("rate: the shared buckets are spent only by a request admit accepted; the caller's own come first", async () => {
  const order: string[] = []
  const memory = createMemoryRateLimiter(() => NOW_MS)
  let refuse: Error | undefined
  const slow = 0.000_001
  const g = setup(
    {
      rate: {
        perUser: { capacity: 20, refillPerSecond: slow },
        perIp: { capacity: 8, refillPerSecond: slow },
        global: { capacity: 2, refillPerSecond: slow },
        globalPerDay: 2,
      },
    },
    {
      ip: '203.0.113.7',
      limiter: {
        take: (key, rule) => {
          order.push(key)
          return memory.take(key, rule)
        },
      },
      admit: async () => {
        order.push('admit')
        if (refuse) throw refuse
      },
    },
  )
  const alice = bearer(await tokenFor('alice'))
  const msg = async () => (await send(g, ROUTES('alice-s')[1]!, alice)).status
  // Refused by admit (its own refusal, or a failure of it): nothing of the shared buckets is taken.
  refuse = new HttpError(403, 'turnstile_required', 'check')
  for (let i = 0; i < 4; i++) assert.equal(await msg(), 403)
  refuse = new Error('store down')
  assert.equal(await msg(), 503)
  assert.deepEqual(order.slice(0, 3), ['user:alice', 'ip:203.0.113.7', 'admit'])
  assert.deepEqual(
    order.filter((k) => k.startsWith('all:')),
    [],
  )
  // So both of the shared tokens are still there for requests admit accepts.
  refuse = undefined
  order.length = 0
  assert.equal(await msg(), 202)
  assert.deepEqual(order, ['user:alice', 'ip:203.0.113.7', 'admit', 'all:minute', 'all:day'])
  assert.equal(await msg(), 202)
  assert.equal(await msg(), 429)
  // Over the address' own bucket (8, all taken now): neither admit nor a shared bucket is asked.
  order.length = 0
  assert.equal(await msg(), 429)
  assert.deepEqual(order, ['user:alice', 'ip:203.0.113.7'])
})

test('rate: a request a shared bucket refuses gives back what admit counted for it', async () => {
  let given = 0
  let giveFails = false
  let sharedDown = false
  const memory = createMemoryRateLimiter(() => NOW_MS)
  const g = setup(
    { rate: { global: { capacity: 1, refillPerSecond: 0.000_001 } } },
    {
      limiter: {
        take: (key, rule) => {
          if (sharedDown && key.startsWith('all:')) throw new Error('limiter down')
          return memory.take(key, rule)
        },
      },
      admit: async () => async () => {
        given += 1
        if (giveFails) throw new Error('counter at 10.0.0.7 is down')
      },
    },
  )
  const alice = bearer(await tokenFor('alice'))
  const msg = () => send(g, ROUTES('alice-s')[1]!, alice)
  const written = () => g.calls.filter((c) => c.name === 'message').length
  assert.equal((await msg()).status, 202)
  assert.equal(given, 0, 'an accepted request keeps its count')
  const refused = await msg()
  assert.equal(refused.status, 429)
  assert.ok(Number(refused.headers.get('retry-after')) >= 1)
  assert.equal(given, 1)
  // A give-back that fails leaves the refusal as it is.
  giveFails = true
  const still = await msg()
  assert.equal(still.status, 429)
  assert.doesNotMatch(await still.text(), /10\.0\.0\.7|counter/)
  assert.equal(given, 2)
  // The shared limiter unreachable: refused (503), given back too.
  giveFails = false
  sharedDown = true
  assert.equal((await msg()).status, 503)
  assert.equal(given, 3)
  assert.equal(written(), 1)
})

test("thinking: a visitor's is ignored unless the operator allows it; an operator's is kept", async () => {
  const firstOf = (g: ReturnType<typeof setup>): Record<string, unknown> => {
    const c = g.calls.at(-1)!
    return c.args[0] as Record<string, unknown>
  }
  const msg = (g: ReturnType<typeof setup>, headers: Record<string, string>, body: object) =>
    g.call('/sessions/alice-s/messages', {
      method: 'POST',
      headers: jsonOf(headers),
      body: JSON.stringify(body),
    })
  const create = (g: ReturnType<typeof setup>, headers: Record<string, string>) =>
    g.call('/sessions', {
      method: 'POST',
      headers: jsonOf(headers),
      body: JSON.stringify({ message: 'hi', thinking: 'max' }),
    })
  const alice = bearer(await tokenFor('alice'))
  const off = setup()
  assert.equal((await msg(off, alice, { text: 'hi', thinking: 'max' })).status, 202)
  assert.equal(off.calls.at(-1)!.name, 'message')
  assert.equal(firstOf(off).thinking, undefined)
  // Ignored, not judged: a level nobody knows is no error either.
  assert.equal((await msg(off, alice, { text: 'hi', thinking: 'bogus' })).status, 202)
  assert.equal((await create(off, alice)).status, 201)
  assert.equal(off.calls.at(-1)!.name, 'create')
  assert.equal(firstOf(off).thinking, undefined)
  assert.equal((await msg(off, bearer(OPERATOR), { text: 'hi', thinking: 'max' })).status, 202)
  assert.equal(firstOf(off).thinking, 'max')
  const on = setup({ allowThinking: true })
  assert.equal((await msg(on, alice, { text: 'hi', thinking: 'max' })).status, 202)
  assert.equal(firstOf(on).thinking, 'max')
  assert.equal((await msg(on, alice, { text: 'hi', thinking: 'bogus' })).status, 400)
  assert.equal((await create(on, alice)).status, 201)
  assert.equal(firstOf(on).thinking, 'max')
})
