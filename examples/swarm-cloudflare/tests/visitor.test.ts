// GATEWAY_AUTH=visitor on this platform, end to end in Node: the Worker's gateway (src/gateway.ts)
// over the Durable Object backend (src/backend.ts) and REAL session objects (src/host.ts over
// node:sqlite), streams forwarded to them as the Worker does. The owner is recorded in the
// object's own storage with the session (session.ts), checked before anything else of it is read -
// by the Worker, and again by the object for a stream; a session-bound token never wakes another
// object; the visitors' rate buckets live in LimiterDO objects (limiter.ts) shared by every isolate.
// The configuration (src/config.ts) and .dev.vars.example.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { signVisitorToken, silentLogger, type IApiConfig, type IVisitorAuth } from 'swarm-shared'
import { createDurableBackend, type IBackendPorts } from '../src/backend.ts'
import { apiConfig } from '../src/config.ts'
import { ConfigError } from '../src/env.ts'
import { cloudflareClientIp, createWorkerGateway, durableRateLimiter } from '../src/gateway.ts'
import { SessionHost } from '../src/host.ts'
import {
  forgetIdleBucket,
  IDLE_GRACE_MS,
  takeBucket,
  takeExpiring,
  type ILimiterStorage,
} from '../src/limiter.ts'
import { message, OPTIONS } from './helpers/host.ts'
import { memoryStorage } from './helpers/sqlite.ts'

const SECRET = 'cloudflare-visitor-secret-0123456789abcdef'
const OPERATOR = 'operator-token-0123456789abcdef'
const SITE = 'https://site.example'

const AUTH: IVisitorAuth = {
  mode: 'visitor',
  secret: SECRET,
  operatorTokens: [OPERATOR],
  anonymous: {},
  messageMaxChars: 100,
  rate: { perUser: { capacity: 3, refillPerSecond: 0.01 } },
}

const api = (auth: Partial<IVisitorAuth> = {}): IApiConfig => ({
  auth: { ...AUTH, ...auth },
  corsOrigins: [SITE],
  maxBodyBytes: 65_536,
  messageMaxChars: 1000,
  sse: { maxConnections: 5, keepAliveMs: 60_000, batch: 10 },
})

// The Worker and its objects: one SessionHost per id, made when a request names the id (as an
// object is), and a LimiterDO's storage for the buckets.
const platform = (auth: Partial<IVisitorAuth> = {}) => {
  const config = api(auth)
  const hosts = new Map<string, SessionHost>()
  const woken: string[] = []
  const hostOf = (id: string): SessionHost => {
    woken.push(id)
    let h = hosts.get(id)
    if (!h) {
      h = new SessionHost({
        storage: memoryStorage(),
        eventMaxBytes: 262_144,
        leaseTtlMs: 3000,
        perform: async () => {},
        api: () => config,
      })
      hosts.set(id, h)
    }
    return h
  }
  const ports: IBackendPorts = {
    session: (id) => {
      const h = hostOf(id)
      return {
        exists: async () => h.exists(),
        owner: async () => h.owner(),
        create: async (sid, options, first, owner) => h.create(sid, options, first as never, owner),
        message: async (m) => h.message(m),
        answer: async (a) => h.answer(a),
        answerChild: async (w, a) => h.answerChild(w, a),
        stop: async (s) => h.stop(s),
        view: async () => h.view(),
        parkedItem: async (itemId) => h.parkedItem(itemId),
        calls: async (by) => h.calls(by),
      }
    },
    ready: () => {},
  }
  const limiter = memoryStorage()
  const forwarded: string[] = []
  const gateway = createWorkerGateway({
    config,
    backend: createDurableBackend(ports, OPTIONS),
    forward: async (sessionId, request) => {
      forwarded.push(sessionId)
      return hostOf(sessionId).fetch(request)
    },
    log: silentLogger,
    rateLimiter: durableRateLimiter(async (bucket, cfg) =>
      takeBucket(limiter.sql, bucket, 1, cfg, Date.now()),
    ),
    clientIp: cloudflareClientIp,
  })
  const call = (path: string, init: RequestInit = {}) =>
    gateway.fetch(new Request(`https://gw.example${path}`, init))
  return { call, hosts, woken, forwarded }
}

const token = (userId: string, sessionId?: string, ttl = 600) =>
  signVisitorToken(SECRET, {
    userId,
    expiresAt: Math.floor(Date.now() / 1000) + ttl,
    ...(sessionId ? { sessionId } : {}),
  })
// A credential with one character in the middle of its mac changed: all 6 of that character's bits
// are mac bits, so the bytes differ (the last character would not do: 2 of its bits are unused).
const tamperMac = (credential: string): string => {
  const i = credential.lastIndexOf('.') + 20
  return credential.slice(0, i) + (credential[i] === 'A' ? 'B' : 'A') + credential.slice(i + 1)
}
const bearer = (t: string) => ({ authorization: `Bearer ${t}` })
const json = (h: Record<string, string>) => ({ ...h, 'content-type': 'application/json' })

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

const send = async (
  p: ReturnType<typeof platform>,
  [method, path, body]: [string, string, string | undefined],
  headers: Record<string, string>,
) => {
  const res = await p.call(path, { method, headers: json(headers), ...(body ? { body } : {}) })
  if (res.headers.get('content-type')?.startsWith('text/event-stream')) {
    await res.body!.cancel()
    return { status: res.status, body: 'stream' }
  }
  return { status: res.status, body: await res.text() }
}

const start = async (p: ReturnType<typeof platform>, headers: Record<string, string>) => {
  const res = await p.call('/sessions', {
    method: 'POST',
    headers: json(headers),
    body: '{"message":"hello"}',
  })
  assert.equal(res.status, 201)
  return { res, sessionId: ((await res.json()) as { sessionId: string }).sessionId }
}

test('the object records its visitor with the session; another owner never takes it over', () => {
  const host = new SessionHost({
    storage: memoryStorage(),
    eventMaxBytes: 262_144,
    leaseTtlMs: 3000,
    perform: async () => {},
  })
  assert.equal(host.owner(), undefined)
  assert.equal(host.core.tables(), false, 'asking for the owner made no storage')
  assert.deepEqual(host.create('s', OPTIONS, message('hi'), 'alice'), { ok: true, value: true })
  assert.equal(host.owner(), 'alice')
  // A retried create of the same visitor is a no-op; another's is refused.
  assert.deepEqual(host.create('s', OPTIONS, undefined, 'alice'), { ok: true, value: true })
  assert.deepEqual(host.create('s', OPTIONS, undefined, 'mallory'), {
    ok: false,
    error: 'exists',
  })
  assert.deepEqual(host.create('s', OPTIONS), { ok: false, error: 'exists' })
  assert.equal(host.owner(), 'alice')
})

test("visitors through the Worker: the owner reaches every route; another visitor's session is a 404 like a missing one, on every route, and the object answers nothing else", async () => {
  const p = platform()
  const alice = bearer(await token('alice'))
  const { sessionId } = await start(p, alice)
  assert.equal(p.hosts.get(sessionId)!.owner(), 'alice')
  // The owner is let through on every route (an answer to an item nobody parked is the item's
  // 404, a stream of a child that never ran the child's - never a 401 or the session's 404).
  for (const route of ROUTES(sessionId)) {
    const r = await send(p, route, alice)
    // An answer: 403 - visitors answer no parked item unless VISITOR_ANSWER_KINDS lists its kind.
    const allowed = route[1].includes('/answers/') ? [403] : [200, 202, 404, 409]
    assert.ok(allowed.includes(r.status), `${route[1]}: ${r.status}`)
  }
  assert.equal((await send(p, ROUTES(sessionId)[0]!, alice)).status, 200)
  const mallory = bearer(await token('mallory'))
  for (let i = 0; i < ROUTES(sessionId).length; i++) {
    const theirs = await send(p, ROUTES(sessionId)[i]!, mallory)
    const missing = await send(p, ROUTES('no-such-session')[i]!, mallory)
    const route = ROUTES(sessionId)[i]!.slice(0, 2).join(' ')
    assert.equal(theirs.status, 404, route)
    assert.equal(theirs.body, missing.body.replace('no-such-session', sessionId), route)
  }
  // The streams went to the object - which checked the owner again and refused.
  assert.ok(p.forwarded.includes(sessionId))
  // No storage was made for the id that names nothing.
  assert.equal(p.hosts.get('no-such-session')!.core.tables(), false)
  // An operator's token reaches alice's session.
  assert.equal((await send(p, ROUTES(sessionId)[0]!, bearer(OPERATOR))).status, 200)
})

test('a token bound to session A never reaches B: refused before B is forwarded to', async () => {
  const p = platform({ rate: {} })
  const alice = bearer(await token('alice'))
  const a = (await start(p, alice)).sessionId
  const b = (await start(p, alice)).sessionId
  const boundToA = bearer(await token('alice', a))
  p.forwarded.length = 0
  for (const route of ROUTES(b)) {
    assert.equal((await send(p, route, boundToA)).status, 404, route.slice(0, 2).join(' '))
  }
  assert.deepEqual(p.forwarded, [], 'no stream of B was forwarded')
  assert.equal((await send(p, ROUTES(a)[0]!, boundToA)).status, 200)
  // POST /sessions with a bound token starts THAT session, once.
  const site = bearer(await token('alice', 'chat-42'))
  assert.equal((await start(p, site)).sessionId, 'chat-42')
  const again = await p.call('/sessions', { method: 'POST', headers: site })
  assert.equal(again.status, 409)
  // Another user's token bound to it: still 409 at the gateway, and the object keeps its owner.
  const grab = await p.call('/sessions', {
    method: 'POST',
    headers: bearer(await token('mallory', 'chat-42')),
  })
  assert.equal(grab.status, 409)
  assert.equal(p.hosts.get('chat-42')!.owner(), 'alice')
})

test('the object refuses a stream of someone else even when it is reached directly', async () => {
  const p = platform()
  const { sessionId } = await start(p, bearer(await token('alice')))
  const host = p.hosts.get(sessionId)!
  const url = `https://gw.example/sessions/${sessionId}/events`
  const theirs = await host.fetch(new Request(url, { headers: bearer(await token('mallory')) }))
  assert.equal(theirs.status, 404)
  const none = await host.fetch(new Request(url))
  assert.equal(none.status, 401)
  const own = await host.fetch(new Request(url, { headers: bearer(await token('alice')) }))
  assert.equal(own.status, 200)
  await own.body!.cancel()
})

test('stream credentials at the Worker: none, forged, expired, a foreign origin with the cookie', async () => {
  const p = platform()
  const { sessionId } = await start(p, bearer(await token('alice')))
  const path = `/sessions/${sessionId}/events`
  p.forwarded.length = 0
  assert.equal((await p.call(path)).status, 401)
  const forged = await signVisitorToken('not-the-secret-0123456789abcdef-xyz', {
    userId: 'alice',
    expiresAt: Math.floor(Date.now() / 1000) + 60,
  })
  assert.equal((await p.call(path, { headers: bearer(forged) })).status, 401)
  assert.equal(
    (await p.call(path, { headers: bearer(await token('alice', undefined, -600)) })).status,
    401,
  )
  assert.equal((await p.call(`${path}?access_token=${forged}`)).status, 401)
  const anon = await p.call('/sessions', { method: 'POST', headers: { origin: SITE } })
  const cookie = anon.headers.get('set-cookie')!.split(';')[0]!
  const anonId = ((await anon.json()) as { sessionId: string }).sessionId
  const evil = await p.call(`/sessions/${anonId}/events`, {
    headers: { cookie, origin: 'https://evil.example' },
  })
  assert.equal(evil.status, 403)
  assert.deepEqual(p.forwarded, [], 'nothing was forwarded')
  // The site's origin, with the cookie: an EventSource withCredentials.
  const ok = await p.call(`/sessions/${anonId}/events`, { headers: { cookie, origin: SITE } })
  assert.equal(ok.status, 200)
  assert.equal(ok.headers.get('access-control-allow-origin'), SITE)
  assert.equal(ok.headers.get('access-control-allow-credentials'), 'true')
  await ok.body!.cancel()
  // A tampered cookie: no visitor.
  const tampered = tamperMac(cookie)
  assert.equal(
    (await p.call(`/sessions/${anonId}/events`, { headers: { cookie: tampered } })).status,
    401,
  )
})

test('rate limits in LimiterDO buckets: 429 with Retry-After, the object never sees the message', async () => {
  const p = platform()
  const alice = json(bearer(await token('rate-alice')))
  const { sessionId } = await start(p, alice)
  const host = p.hosts.get(sessionId)!
  const queued = () => (host.view() as { value: { queued: unknown[] } }).value.queued.length
  const msg = () =>
    p.call(`/sessions/${sessionId}/messages`, {
      method: 'POST',
      headers: alice,
      body: '{"text":"again"}',
    })
  assert.equal((await msg()).status, 202)
  assert.equal((await msg()).status, 202)
  const before = queued()
  const limited = await msg()
  assert.equal(limited.status, 429)
  assert.ok(Number(limited.headers.get('retry-after')) >= 1)
  assert.equal(queued(), before, 'the refused message never reached the object')
  // Oversize: refused before the object too.
  const long = await p.call(`/sessions/${sessionId}/messages`, {
    method: 'POST',
    headers: json(bearer(await token('another'))),
    body: JSON.stringify({ text: 'x'.repeat(101) }),
  })
  assert.equal(long.status, 404, "another visitor's session first")
  const own = platform()
  const bob = json(bearer(await token('bob')))
  const s = (await start(own, bob)).sessionId
  const over = await own.call(`/sessions/${s}/messages`, {
    method: 'POST',
    headers: bob,
    body: JSON.stringify({ text: 'x'.repeat(101) }),
  })
  assert.equal(over.status, 413)
})

test('durableRateLimiter and the client address: what the Worker hands the gateway', async () => {
  const seen: string[] = []
  const limiter = durableRateLimiter(async (bucket) => {
    seen.push(bucket)
    return bucket.endsWith('full')
      ? { take: false, state: { tokens: 0, updatedMs: 0 }, waitMs: 1500 }
      : { take: true, state: { tokens: 1, updatedMs: 0 } }
  })
  const rule = { capacity: 1, refillPerSecond: 1 }
  assert.deepEqual(await limiter.take('user:a', rule), { ok: true })
  assert.deepEqual(await limiter.take('ip:full', rule), { ok: false, retryAfterMs: 1500 })
  assert.deepEqual(seen, ['visitor:user:a', 'visitor:ip:full'])
  assert.equal(
    cloudflareClientIp(
      new Request('https://x', { headers: { 'cf-connecting-ip': '203.0.113.9' } }),
    ),
    '203.0.113.9',
  )
  assert.equal(
    cloudflareClientIp(new Request('https://x', { headers: { 'x-forwarded-for': '1.2.3.4' } })),
    undefined,
  )
})

// --- configuration -------------------------------------------------------------------------------

const VISITOR = { GATEWAY_AUTH: 'visitor', VISITOR_SECRET: SECRET, CORS_ORIGINS: SITE }

test('GATEWAY_AUTH=visitor: the secret required, long and not a placeholder; defaults', () => {
  assert.throws(() => apiConfig({ GATEWAY_AUTH: 'visitor' }), /VISITOR_SECRET is required/)
  assert.throws(() => apiConfig({ ...VISITOR, VISITOR_SECRET: 'short' }), /at least 32/)
  const example = /^# ?VISITOR_SECRET=(.*)$/m.exec(
    readFileSync(new URL('../.dev.vars.example', import.meta.url), 'utf8'),
  )![1]!
  assert.throws(() => apiConfig({ ...VISITOR, VISITOR_SECRET: example }), /placeholder/)
  // The secret is never quoted in an error.
  try {
    apiConfig({ ...VISITOR, VISITOR_SECRET: 'too-short-secret' })
  } catch (err) {
    assert.ok(err instanceof ConfigError)
    assert.doesNotMatch(err.message, /too-short-secret/)
  }
  const c = apiConfig(VISITOR)
  assert.deepEqual(c.auth, {
    mode: 'visitor',
    secret: SECRET,
    maxLifetimeSeconds: 3600,
    clockSkewSeconds: 60,
    messageMaxChars: 4000,
    rate: {
      perUser: { refillPerSecond: 10 / 60, capacity: 5 },
      perIp: { refillPerSecond: 30 / 60, capacity: 10 },
      perNetwork: { refillPerSecond: 120 / 60, capacity: 40 },
      global: { refillPerSecond: 600 / 60, capacity: 200 },
      globalPerDay: 20_000,
    },
  })
  // No answerKinds: visitors answer nothing unless the operator lists kinds.
  assert.equal((c.auth as IVisitorAuth).answerKinds, undefined)
})

test('GATEWAY_AUTH=visitor: anonymous cookies, operators, rotation, limits off, CORS exact', () => {
  const c = apiConfig({
    ...VISITOR,
    VISITOR_ANONYMOUS: 'true',
    VISITOR_COOKIE_SAMESITE: 'None',
    VISITOR_PREVIOUS_SECRETS: 'p'.repeat(40),
    GATEWAY_TOKENS: OPERATOR,
    VISITOR_USER_MESSAGES_PER_MINUTE: '0',
    VISITOR_IP_MESSAGES_PER_MINUTE: '60',
    VISITOR_IP_MESSAGES_BURST: '2',
  }).auth as IVisitorAuth
  assert.deepEqual(c.anonymous, {
    cookieName: '__Host-swarm-visitor',
    ttlSeconds: 30 * 86_400,
    sameSite: 'None',
  })
  assert.deepEqual(c.previousSecrets, ['p'.repeat(40)])
  assert.deepEqual(c.operatorTokens, [OPERATOR])
  assert.deepEqual(c.rate, {
    perIp: { refillPerSecond: 1, capacity: 2 },
    perNetwork: { refillPerSecond: 2, capacity: 40 },
    global: { refillPerSecond: 10, capacity: 200 },
    globalPerDay: 20_000,
  })
  assert.throws(() => apiConfig({ ...VISITOR, CORS_ORIGINS: '*' }), /no "\*"/)
  assert.throws(
    () => apiConfig({ ...VISITOR, VISITOR_ANONYMOUS: 'true', VISITOR_COOKIE_SAMESITE: 'lax' }),
    ConfigError,
  )
  assert.throws(
    () => apiConfig({ ...VISITOR, GATEWAY_TOKENS: `v1.${'x'.repeat(30)}` }),
    /must not start with "v1\."/,
  )
  assert.throws(
    () => apiConfig({ ...VISITOR, VISITOR_TOKEN_MAX_LIFETIME_SECONDS: String(8 * 86_400) }),
    /VISITOR_TOKEN_MAX_LIFETIME_SECONDS/,
  )
  assert.throws(
    () => apiConfig({ ...VISITOR, VISITOR_CLOCK_SKEW_SECONDS: '301' }),
    /VISITOR_CLOCK_SKEW_SECONDS/,
  )
})

test('GATEWAY_AUTH=visitor: VISITOR_ANSWER_KINDS, the network and all-visitors limits, the cookie name', () => {
  const auth = (env: Record<string, string>) =>
    apiConfig({ ...VISITOR, ...env }).auth as IVisitorAuth
  assert.deepEqual(auth({ VISITOR_ANSWER_KINDS: 'approval' }).answerKinds, ['approval'])
  assert.deepEqual(auth({ VISITOR_ANSWER_KINDS: 'approval, tool,approval' }).answerKinds, [
    'approval',
    'tool',
  ])
  assert.throws(() => auth({ VISITOR_ANSWER_KINDS: 'approval,anything' }), /VISITOR_ANSWER_KINDS/)
  assert.deepEqual(
    auth({
      VISITOR_NET_MESSAGES_PER_MINUTE: '0',
      VISITOR_ALL_MESSAGES_PER_MINUTE: '60',
      VISITOR_ALL_MESSAGES_BURST: '7',
      VISITOR_ALL_MESSAGES_PER_DAY: '0',
      VISITOR_USER_MESSAGES_PER_MINUTE: '0',
      VISITOR_IP_MESSAGES_PER_MINUTE: '0',
    }).rate,
    { global: { refillPerSecond: 1, capacity: 7 } },
  )
  assert.equal(auth({ VISITOR_ALL_MESSAGES_PER_DAY: '500' }).rate!.globalPerDay, 500)
  assert.throws(() => auth({ VISITOR_ALL_MESSAGES_PER_DAY: '-1' }), /VISITOR_ALL_MESSAGES_PER_DAY/)
  // A cookie name without __Host-: a startup error, unless explicitly waived.
  const anon = { VISITOR_ANONYMOUS: 'true' }
  assert.throws(
    () => auth({ ...anon, VISITOR_COOKIE_NAME: 'chat' }),
    (err: unknown) => err instanceof ConfigError && /must start with "__Host-"/.test(err.message),
  )
  assert.equal(
    auth({ ...anon, VISITOR_COOKIE_NAME: '__Host-chat' }).anonymous!.cookieName,
    '__Host-chat',
  )
  assert.deepEqual(
    auth({ ...anon, VISITOR_COOKIE_NAME: 'chat', VISITOR_COOKIE_ALLOW_NO_HOST_PREFIX: 'true' })
      .anonymous,
    {
      cookieName: 'chat',
      allowNonHostCookieName: true,
      ttlSeconds: 30 * 86_400,
      sameSite: 'Strict',
    },
  )
  // Without anonymous visitors the name means nothing, and is not checked.
  assert.equal(auth({ VISITOR_COOKIE_NAME: 'chat' }).anonymous, undefined)
})

test('through the Worker: a visitor answers nothing by default (403, before anything is read); an operator may', async () => {
  const p = platform()
  const alice = json(bearer(await token('alice')))
  const { sessionId } = await start(p, alice)
  const host = p.hosts.get(sessionId)!
  let read = 0
  const parkedItem = host.parkedItem.bind(host)
  host.parkedItem = (itemId: string) => {
    read += 1
    return parkedItem(itemId)
  }
  for (const body of ['{"approved":true}', '{"output":{"refund":"yes"}}']) {
    const r = await p.call(`/sessions/${sessionId}/answers/q1`, {
      method: 'POST',
      headers: alice,
      body,
    })
    assert.equal(r.status, 403)
    assert.equal(((await r.json()) as { error: { code: string } }).error.code, 'answer_not_allowed')
  }
  assert.equal(read, 0, 'no parked item was read for a visitor')
  // An operator gets as far as the item: none is on record yet, and the session's turn runs -
  // the answer is held for it (the object checks it when the turn parks).
  const op = await p.call(`/sessions/${sessionId}/answers/q1`, {
    method: 'POST',
    headers: json(bearer(OPERATOR)),
    body: '{"approved":true}',
  })
  assert.equal(op.status, 202)
  assert.deepEqual(await op.json(), { requestId: 'q1', kind: 'approval', held: true })
  assert.equal(read, 1)
})

test('through the Worker: ?access_token= only bound and short-lived - refused before the object is woken', async () => {
  const p = platform()
  const { sessionId } = await start(p, bearer(await token('alice')))
  const path = `/sessions/${sessionId}/events`
  p.forwarded.length = 0
  for (const t of [
    await token('alice', undefined, 60),
    await token('alice', sessionId, 301 + 5),
    OPERATOR,
  ]) {
    const r = await p.call(`${path}?access_token=${t}`)
    assert.equal(r.status, 401)
    assert.match(await r.text(), /bound to one session that expires within 300 seconds/)
  }
  assert.deepEqual(p.forwarded, [], 'nothing was forwarded')
  const ok = await p.call(`${path}?access_token=${await token('alice', sessionId, 240)}`)
  assert.equal(ok.status, 200)
  await ok.body!.cancel()
})

test('LimiterDO: a visitor bucket is forgotten once it is full again (an alarm every take moves on)', async () => {
  const st = memoryStorage()
  const alarms: number[] = []
  const storage: ILimiterStorage = {
    sql: st.sql,
    setAlarm: (ms) => void alarms.push(ms),
    deleteAll: () => {
      for (const { name } of st.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as { name: string }[]) {
        st.db.exec(`DROP TABLE ${name}`)
      }
    },
  }
  const cfg = { capacity: 2, refillPerSecond: 1 }
  // Two taken at t=0: full again at 2 s, forgotten a grace later.
  await takeExpiring(storage, 'visitor:user:anon-1', 1, cfg, 0)
  assert.deepEqual(alarms, [1000 + IDLE_GRACE_MS])
  await takeExpiring(storage, 'visitor:user:anon-1', 1, cfg, 0)
  assert.deepEqual(alarms.at(-1), 2000 + IDLE_GRACE_MS, 'moved on by the take')
  const refused = await takeExpiring(storage, 'visitor:user:anon-1', 1, cfg, 0)
  assert.equal(refused.take, false)
  assert.equal(alarms.at(-1), 2000 + IDLE_GRACE_MS)
  // sharedLimits' buckets (not a visitor's) never ask to be forgotten.
  const before = alarms.length
  await takeExpiring(storage, 'global', 1, cfg, 0)
  await takeExpiring(storage, 'openai:gpt', 1, cfg, 0)
  assert.equal(alarms.length, before)
  // The alarm: nothing is left of the object's storage, and the next take starts full.
  await forgetIdleBucket(storage)
  assert.deepEqual(st.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all(), [])
  const again = await takeExpiring(storage, 'visitor:user:anon-1', 1, cfg, 100_000)
  assert.ok(again.take && again.state.tokens === 1)
})

test("GATEWAY_AUTH=visitor: VISITOR_ALLOW_THINKING - a visitor's thinking level, off by default", () => {
  const allowed = (extra: Record<string, string> = {}) =>
    (apiConfig({ ...VISITOR, ...extra }).auth as IVisitorAuth).allowThinking ?? false
  assert.equal(allowed(), false)
  assert.equal(allowed({ VISITOR_ALLOW_THINKING: 'false' }), false)
  assert.equal(allowed({ VISITOR_ALLOW_THINKING: 'true' }), true)
  assert.throws(() => allowed({ VISITOR_ALLOW_THINKING: 'yes please' }), ConfigError)
})
