// Who may call the worker (src/task-auth.ts): an OIDC identity token is taken only when EVERY
// check passes - the algorithm, a known key, the signature, the issuer, the audience, the
// account's verified email, the expiry. Each guard has its token here (and a mutation check).
import assert from 'node:assert/strict'
import { createHmac, createSign, generateKeyPairSync, type KeyObject } from 'node:crypto'
import { test } from 'node:test'
import {
  createTaskVerifier,
  googleKeys,
  oidcRefusal,
  type IJwk,
  type TaskAuth,
} from '../src/task-auth.ts'

const AUDIENCE = 'https://swarm-worker-abc-ew.a.run.app'
const EMAIL = 'swarm-tasks@my-project.iam.gserviceaccount.com'
const NOW = 1_800_000_000_000

const pair = () => generateKeyPairSync('rsa', { modulusLength: 2048 })
const google = pair()
const stranger = pair()
const jwkOf = (key: KeyObject, kid: string): IJwk => ({
  ...(key.export({ format: 'jwk' }) as IJwk),
  kid,
  alg: 'RS256',
  use: 'sig',
})
const KEYS = [jwkOf(google.publicKey, 'k1')]
const keys = async (): Promise<IJwk[]> => KEYS

const b64 = (v: unknown): string => Buffer.from(JSON.stringify(v)).toString('base64url')

const claimsOf = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  iss: 'https://accounts.google.com',
  aud: AUDIENCE,
  email: EMAIL,
  email_verified: true,
  iat: NOW / 1000 - 10,
  exp: NOW / 1000 + 3600,
  ...over,
})

const sign = (
  claims: Record<string, unknown>,
  o: { key?: KeyObject; header?: Record<string, unknown> } = {},
): string => {
  const head = b64({ alg: 'RS256', kid: 'k1', typ: 'JWT', ...o.header })
  const body = b64(claims)
  const sig = createSign('RSA-SHA256')
    .update(`${head}.${body}`)
    .sign(o.key ?? google.privateKey)
    .toString('base64url')
  return `${head}.${body}.${sig}`
}

const auth: Extract<TaskAuth, { mode: 'oidc' }> = {
  mode: 'oidc',
  audience: AUDIENCE,
  serviceAccountEmail: EMAIL,
  now: () => NOW,
}

const refusal = (token: string | undefined) => oidcRefusal(token, auth, keys)

test("Cloud Tasks' token for this worker is taken", async () => {
  assert.equal(await refusal(sign(claimsOf())), undefined)
  assert.equal(await refusal(sign(claimsOf({ iss: 'accounts.google.com' }))), undefined)
})

test('no token, or something that is not one', async () => {
  assert.equal(await refusal(undefined), 'no_token')
  assert.equal(await refusal(''), 'no_token')
  assert.equal(await refusal('abc'), 'malformed')
  assert.equal(await refusal('a.b'), 'malformed')
  assert.equal(await refusal('a.b.c.d'), 'malformed')
  assert.equal(await refusal('!!.??.**'), 'malformed')
  assert.equal(await refusal(`${b64([1])}.${b64({})}.c2ln`), 'malformed')
})

test('only RS256: `none` and a symmetric algorithm are refused whatever they carry', async () => {
  const body = b64(claimsOf())
  const none = `${b64({ alg: 'none', kid: 'k1' })}.${body}.c2ln`
  assert.equal(await refusal(none), 'algorithm')
  // HS256 "signed" with the public key as the secret: the classic confusion.
  const head = b64({ alg: 'HS256', kid: 'k1' })
  const mac = createHmac('sha256', google.publicKey.export({ type: 'spki', format: 'pem' }))
    .update(`${head}.${body}`)
    .digest('base64url')
  assert.equal(await refusal(`${head}.${body}.${mac}`), 'algorithm')
  assert.equal(await refusal(sign(claimsOf(), { header: { alg: 'RS512' } })), 'algorithm')
})

test("a key Google does not publish; a signature that is not the token's", async () => {
  assert.equal(await refusal(sign(claimsOf(), { header: { kid: 'unknown' } })), 'unknown_key')
  assert.equal(await refusal(sign(claimsOf(), { header: { kid: undefined } })), 'unknown_key')
  // Signed by somebody else under Google's key id.
  assert.equal(await refusal(sign(claimsOf(), { key: stranger.privateKey })), 'signature')
  // A valid token with its claims changed afterwards.
  const [h, , s] = sign(claimsOf()).split('.') as [string, string, string]
  assert.equal(
    await refusal(`${h}.${b64(claimsOf({ email: 'evil@x.iam.gserviceaccount.com' }))}.${s}`),
    'signature',
  )
  assert.equal(await refusal(`${h}.${b64(claimsOf())}.${s.slice(0, -4)}AAAA`), 'signature')
})

test('the issuer must be Google', async () => {
  assert.equal(
    await refusal(sign(claimsOf({ iss: 'https://accounts.google.com.evil.example' }))),
    'issuer',
  )
  assert.equal(await refusal(sign(claimsOf({ iss: undefined }))), 'issuer')
  assert.equal(await refusal(sign(claimsOf({ iss: 'https://sts.windows.net/x' }))), 'issuer')
})

test('the audience must be THIS worker: a token minted for another service is refused', async () => {
  assert.equal(
    await refusal(sign(claimsOf({ aud: 'https://another-service.a.run.app' }))),
    'audience',
  )
  assert.equal(await refusal(sign(claimsOf({ aud: `${AUDIENCE}/` }))), 'audience')
  assert.equal(await refusal(sign(claimsOf({ aud: [AUDIENCE, 'x'] }))), 'audience')
  assert.equal(await refusal(sign(claimsOf({ aud: undefined }))), 'audience')
})

test("the account must be the tasks' service account, verified: any other Google identity is refused", async () => {
  assert.equal(await refusal(sign(claimsOf({ email: 'someone@gmail.com' }))), 'email')
  assert.equal(
    await refusal(sign(claimsOf({ email: 'other-sa@my-project.iam.gserviceaccount.com' }))),
    'email',
  )
  assert.equal(await refusal(sign(claimsOf({ email_verified: false }))), 'email')
  assert.equal(await refusal(sign(claimsOf({ email_verified: 'true' }))), 'email')
  assert.equal(await refusal(sign(claimsOf({ email: undefined }))), 'email')
})

test('an expired token, one with no expiry, one from the future', async () => {
  assert.equal(await refusal(sign(claimsOf({ exp: NOW / 1000 - 3600 }))), 'expired')
  assert.equal(await refusal(sign(claimsOf({ exp: undefined }))), 'expired')
  assert.equal(await refusal(sign(claimsOf({ exp: String(NOW / 1000 + 3600) }))), 'expired')
  assert.equal(await refusal(sign(claimsOf({ iat: NOW / 1000 + 3600 }))), 'expired')
  // A little skew between two clocks is not a refusal.
  assert.equal(await refusal(sign(claimsOf({ exp: NOW / 1000 - 30 }))), undefined)
})

test('the verifier reads the Authorization header; anything else there is no token', async () => {
  const verify = createTaskVerifier({ ...auth, keys })
  const request = (headers: Record<string, string>) =>
    new Request(`${AUDIENCE}/tasks/turn`, { method: 'POST', headers })
  assert.equal(await verify(request({ authorization: `Bearer ${sign(claimsOf())}` })), undefined)
  assert.equal(await verify(request({})), 'no_token')
  assert.equal(await verify(request({ authorization: sign(claimsOf()) })), 'no_token')
  assert.equal(await verify(request({ authorization: `Basic ${sign(claimsOf())}` })), 'no_token')
  // The local secret's header means nothing to a deployment.
  assert.equal(
    await verify(request({ 'x-swarm-task-secret': 'anything-at-all-0123456789' })),
    'no_token',
  )
})

test("Google's keys are fetched once and kept; an unknown key id fetches them again, not more than once a minute", async () => {
  let now = 0
  let fetches = 0
  let served = [jwkOf(google.publicKey, 'k1')]
  const source = googleKeys({
    now: () => now,
    fetch: (async () => {
      fetches += 1
      return new Response(JSON.stringify({ keys: served }))
    }) as typeof fetch,
  })
  const check = (token: string) => oidcRefusal(token, auth, source)
  assert.equal(await check(sign(claimsOf())), undefined)
  assert.equal(await check(sign(claimsOf())), undefined)
  assert.equal(fetches, 1)
  // Google rotated: a token under the new key id is checked against freshly fetched keys.
  served = [jwkOf(google.publicKey, 'k2')]
  now += 120_000
  assert.equal(await check(sign(claimsOf(), { header: { kid: 'k2' } })), undefined)
  assert.equal(fetches, 2)
  // A stream of unknown key ids does not hammer the key server.
  for (let i = 0; i < 5; i++) {
    assert.equal(await check(sign(claimsOf(), { header: { kid: `nope${i}` } })), 'unknown_key')
  }
  assert.equal(fetches, 2)
  now += 3_600_001
  assert.equal(await check(sign(claimsOf(), { header: { kid: 'k2' } })), undefined)
  assert.equal(fetches, 3)
})

test('a burst of requests while the keys are being fetched shares ONE fetch', async () => {
  let fetches = 0
  let release: (() => void) | undefined
  const gate = new Promise<void>((r) => (release = r))
  const source = googleKeys({
    fetch: (async () => {
      fetches += 1
      await gate
      return new Response(JSON.stringify({ keys: [jwkOf(google.publicKey, 'k1')] }))
    }) as typeof fetch,
  })
  const burst = Array.from({ length: 20 }, () => oidcRefusal(sign(claimsOf()), auth, source))
  await new Promise((r) => setTimeout(r, 20))
  release!()
  assert.deepEqual(
    await Promise.all(burst),
    Array.from({ length: 20 }, () => undefined),
  )
  assert.equal(fetches, 1)
  // A fetch that failed is not kept: the next request tries again.
  let fail = true
  const flaky = googleKeys({
    fetch: (async () => {
      fetches += 1
      if (fail) throw new Error('no route')
      return new Response(JSON.stringify({ keys: [jwkOf(google.publicKey, 'k1')] }))
    }) as typeof fetch,
  })
  await assert.rejects(flaky(false), /no route/)
  fail = false
  assert.equal((await flaky(false)).length, 1)
})
