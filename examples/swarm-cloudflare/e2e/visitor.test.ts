// GATEWAY_AUTH=visitor under `wrangler dev` (workerd, local only): a visitor's token signed as a
// website would (node:crypto, not the gateway's code), a turn run and streamed with the token in
// the URL (an EventSource), another visitor's session answering as a missing one, a session-bound
// token, the anonymous cookie, CORS for the site and the rate limit in LimiterDO.
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { after, before, test } from 'node:test'
import { readStream, stageOf, startStack, TOKEN, type IStack } from './harness.ts'

// A fake for the test only, never a real secret.
const SECRET = 'e2e-visitor-secret-not-real-0123456789abcdef'
const SITE = 'http://site.localhost'
let stack: IStack

before(async () => {
  stack = await startStack(
    (req) => {
      const stage = stageOf(req)
      if (stage === 'planner') return { text: JSON.stringify({ steps: [] }) }
      return { text: 'hello, visitor' }
    },
    {
      GATEWAY_AUTH: 'visitor',
      VISITOR_SECRET: SECRET,
      GATEWAY_TOKENS: TOKEN,
      VISITOR_ANONYMOUS: 'true',
      CORS_ORIGINS: SITE,
      VISITOR_USER_MESSAGES_PER_MINUTE: '1',
      VISITOR_USER_MESSAGES_BURST: '3',
      VISITOR_IP_MESSAGES_PER_MINUTE: '0',
    },
  )
})

after(async () => {
  await stack?.stop()
})

// What a website's backend does (README, "Visitors").
const visitorToken = (userId: string, sessionId = '', ttlSeconds = 600): string => {
  const body = `v1.${userId}.${sessionId}.${Math.floor(Date.now() / 1000) + ttlSeconds}`
  return `${body}.${createHmac('sha256', SECRET).update(body).digest('base64url')}`
}

const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
// The same mac bytes encoded non-canonically: the last character's unused bits set.
const nonCanonical = (credential: string): string =>
  credential.slice(0, -1) + B64URL[B64URL.indexOf(credential.at(-1)!) + 1]
// A credential with one character in the middle of its mac changed: all 6 of that character's bits
// are mac bits, so the bytes differ (the last character would not do: 2 of its bits are unused).
const tamperMac = (credential: string): string => {
  const i = credential.lastIndexOf('.') + 20
  return credential.slice(0, i) + (credential[i] === 'A' ? 'B' : 'A') + credential.slice(i + 1)
}

const call = (path: string, init: RequestInit = {}) => fetch(`${stack.base}${path}`, init)
const as = (token: string) => ({
  authorization: `Bearer ${token}`,
  'content-type': 'application/json',
})

test('a visitor starts a session, streams its turn by ?access_token=; nobody else reaches it', async () => {
  const alice = visitorToken('alice')
  const made = await call('/sessions', {
    method: 'POST',
    headers: { ...as(alice), origin: SITE },
    body: JSON.stringify({ message: 'hi' }),
  })
  assert.equal(made.status, 201)
  assert.equal(made.headers.get('access-control-allow-origin'), SITE)
  assert.equal(made.headers.get('access-control-allow-credentials'), 'true')
  const { sessionId } = (await made.json()) as { sessionId: string }
  const streamed = await readStream(
    // In a URL only a token bound to the session and short-lived (<= 300 s): URLs reach logs.
    `${stack.base}/sessions/${sessionId}/events?access_token=${visitorToken('alice', sessionId, 240)}`,
    { origin: SITE },
    (seen) => seen.some((e) => e.data.event.type === 'turn.ended'),
  )
  assert.equal(streamed.status, 200)
  for (const t of [visitorToken('alice', sessionId, 600), visitorToken('alice', '', 60), TOKEN]) {
    const refused = await call(`/sessions/${sessionId}/events?access_token=${t}`)
    assert.equal(refused.status, 401)
    assert.match(await refused.text(), /expires within 300 seconds/)
  }
  // A visitor answers no parked item by default (VISITOR_ANSWER_KINDS unset): 403.
  const answer = await call(`/sessions/${sessionId}/answers/q1`, {
    method: 'POST',
    headers: as(alice),
    body: '{"approved":true}',
  })
  assert.equal(answer.status, 403)
  assert.equal(
    ((await answer.json()) as { error: { code: string } }).error.code,
    'answer_not_allowed',
  )
  const mallory = visitorToken('mallory')
  for (const path of [`/sessions/${sessionId}`, `/sessions/${sessionId}/events`]) {
    const theirs = await call(path, { headers: as(mallory) })
    const missing = await call(path.replace(sessionId, 'no-such-session'), {
      headers: as(mallory),
    })
    assert.equal(theirs.status, 404, path)
    assert.equal(
      await theirs.text(),
      (await missing.text()).replace('no-such-session', sessionId),
      path,
    )
  }
  // A token bound to another session, a forged one, an operator's.
  const bound = visitorToken('alice', 'another-session')
  assert.equal((await call(`/sessions/${sessionId}`, { headers: as(bound) })).status, 404)
  const forged = tamperMac(alice)
  assert.equal((await call(`/sessions/${sessionId}`, { headers: as(forged) })).status, 401)
  const reencoded = nonCanonical(alice)
  assert.equal((await call(`/sessions/${sessionId}`, { headers: as(reencoded) })).status, 401)
  assert.equal((await call(`/sessions/${sessionId}`, { headers: as(TOKEN) })).status, 200)
})

test('the anonymous cookie: named on POST /sessions, its owner only; a foreign origin is refused', async () => {
  const made = await call('/sessions', { method: 'POST', headers: { origin: SITE } })
  assert.equal(made.status, 201)
  const set = made.headers.get('set-cookie')!
  assert.match(set, /^__Host-swarm-visitor=v1a\..*; HttpOnly; Secure; SameSite=Strict$/)
  const cookie = set.split(';')[0]!
  const { sessionId } = (await made.json()) as { sessionId: string }
  assert.equal((await call(`/sessions/${sessionId}`, { headers: { cookie } })).status, 200)
  assert.equal((await call(`/sessions/${sessionId}`)).status, 401)
  const evil = await call(`/sessions/${sessionId}`, {
    headers: { cookie, origin: 'http://evil.localhost' },
  })
  assert.equal(evil.status, 403)
  const tampered = tamperMac(cookie)
  assert.equal(
    (await call(`/sessions/${sessionId}`, { headers: { cookie: tampered } })).status,
    401,
  )
})

test('the rate limit: 429 with Retry-After once the visitor spent the burst', async () => {
  const bob = visitorToken('bob')
  const statuses: number[] = []
  let retryAfter: string | null = null
  for (let i = 0; i < 4; i++) {
    const r = await call('/sessions', { method: 'POST', headers: as(bob) })
    statuses.push(r.status)
    if (r.status === 429) retryAfter = r.headers.get('retry-after')
    await r.body?.cancel()
  }
  assert.deepEqual(statuses, [201, 201, 201, 429])
  assert.ok(Number(retryAfter) >= 1)
})
