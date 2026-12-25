// admission.ts (security boundary): the support Worker's own checks after the swarm's - each a
// test: the ASN bucket, Turnstile on a new session, the session's caps, the day's budget, their
// order (narrowest first: a refusal spends nothing of what comes after).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createMemoryRateLimiter,
  HttpError,
  type IAdmission,
  type ISessionView,
} from 'swarm-shared'
import { asnOf, createAdmission } from '../src/admission.ts'
import { counterPorts } from './helpers/counter.ts'

const LIMITS = {
  messageMaxChars: 2000,
  turnsPerSession: 3,
  sessionMaxTokens: 1000,
  turnsPerDay: 5,
  asn: { perMinute: 60, burst: 2 },
  runMaxTokens: 10_000,
}

const view = (turns: number, tokens = 0, queued = 0): ISessionView =>
  ({
    sessionId: 's1',
    status: 'idle',
    turn: turns,
    queued: Array.from({ length: queued }, (_, i) => ({ id: `q${i}`, at: 0 })),
    dropped: 0,
    history: [],
    turns: Array.from({ length: turns }, (_, i) => ({
      turn: i + 1,
      status: 'completed',
      messageIds: [],
      startedAt: 0,
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: i === 0 ? tokens : 0 },
    })),
  }) as ISessionView

const setup = (o: { turnstile?: boolean; views?: Record<string, ISessionView> } = {}) => {
  const c = counterPorts()
  const turnstileCalls: (string | null)[] = []
  const takes: string[] = []
  const admit = createAdmission({
    limits: LIMITS,
    rate: createMemoryRateLimiter(c.now),
    take: (key, cap, ends) => {
      takes.push(key)
      return c.take(key, cap, ends)
    },
    release: c.release,
    turnstile: async (token) => {
      turnstileCalls.push(token)
      return o.turnstile === false ? { ok: false, reason: 'failed' } : { ok: true }
    },
    view: async (id) => o.views?.[id],
    now: c.now,
  })
  return { c, admit, turnstileCalls, takes }
}

const request = (o: { asn?: number; token?: string } = {}): Request => {
  const r = new Request('https://support.example/sessions', {
    method: 'POST',
    headers: o.token ? { 'cf-turnstile-response': o.token } : {},
  })
  if (o.asn !== undefined) Object.defineProperty(r, 'cf', { value: { asn: o.asn } })
  return r
}

const visitor = { kind: 'visitor', userId: 'u1', via: 'cookie' } as const
const create = (r = request({ token: 'tok' })): IAdmission => ({
  principal: visitor,
  request: r,
  route: 'create',
})
const message = (sessionId = 's1', r = request()): IAdmission => ({
  principal: visitor,
  request: r,
  route: 'message',
  sessionId,
})

const status = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p
    return 'ok'
  } catch (err) {
    assert.ok(err instanceof HttpError)
    return `${err.status} ${err.code}`
  }
}

test('guard: a new session needs Turnstile - the token from its header; refused is 403', async () => {
  const ok = setup()
  assert.equal(await status(ok.admit(create())), 'ok')
  assert.deepEqual(ok.turnstileCalls, ['tok'])
  const no = setup({ turnstile: false })
  assert.equal(await status(no.admit(create(request()))), '403 turnstile_failed')
  // A message to a session needs none (the session is the visitor's: checked by the gateway).
  assert.equal(await status(ok.admit(message())), 'ok')
  assert.equal(ok.turnstileCalls.length, 1)
  // An operator (GATEWAY_TOKENS) is no visitor: no Turnstile.
  assert.equal(
    await status(
      ok.admit({ principal: { kind: 'operator' }, request: request(), route: 'create' }),
    ),
    'ok',
  )
  assert.equal(ok.turnstileCalls.length, 1)
})

test('guard: the missing token is named as such', async () => {
  const { admit, c } = setup()
  const t = createAdmission({
    limits: LIMITS,
    rate: createMemoryRateLimiter(c.now),
    take: c.take,
    release: c.release,
    turnstile: async (token) => (token ? { ok: true } : { ok: false, reason: 'missing' }),
    view: async () => undefined,
  })
  assert.equal(await status(t(create(request()))), '403 turnstile_required')
  void admit
})

test('guard: the ASN bucket - 429 with Retry-After past its burst; another network is its own', async () => {
  const { admit } = setup()
  assert.equal(await status(admit(message('s1', request({ asn: 64500 })))), 'ok')
  assert.equal(await status(admit(message('s1', request({ asn: 64500 })))), 'ok')
  await assert.rejects(admit(message('s1', request({ asn: 64500 }))), (err: unknown) => {
    assert.ok(err instanceof HttpError)
    assert.equal(err.status, 429)
    assert.match(err.headers['retry-after'] ?? '', /^[1-9][0-9]*$/)
    return true
  })
  assert.equal(await status(admit(message('s1', request({ asn: 64501 })))), 'ok')
  // No ASN (not on Cloudflare's edge): that rule does not apply.
  assert.equal(await status(admit(message('s1', request()))), 'ok')
  assert.equal(asnOf(request({ asn: -1 })), undefined)
})

test('guard: a session past its turns or its tokens is 429 (start a new chat)', async () => {
  const { admit, takes } = setup({
    views: { full: view(3), queued: view(2, 0, 1), tokens: view(1, 1000), fine: view(2, 999) },
  })
  assert.equal(await status(admit(message('full'))), '429 session_limit')
  assert.equal(await status(admit(message('queued'))), '429 session_limit')
  assert.equal(await status(admit(message('tokens'))), '429 session_limit')
  // Refused there: nothing of the day's budget was spent.
  assert.deepEqual(takes, [])
  assert.equal(await status(admit(message('fine'))), 'ok')
})

test('guard: the day budget is exact - refused past it until the next UTC day, Retry-After to then', async () => {
  const { admit, c } = setup()
  for (let i = 0; i < 5; i++) assert.equal(await status(admit(message())), 'ok')
  await assert.rejects(admit(message()), (err: unknown) => {
    assert.ok(err instanceof HttpError)
    assert.equal(err.code, 'daily_limit')
    // 12:00 UTC: twelve hours to the next day.
    assert.equal(err.headers['retry-after'], String(12 * 3600))
    return true
  })
  c.advance(12 * 3600 * 1000)
  assert.equal(await status(admit(message())), 'ok')
})

test('order: a failed Turnstile spends nothing of the day budget', async () => {
  const { admit, takes } = setup({ turnstile: false })
  for (let i = 0; i < 10; i++) await status(admit(create(request())))
  assert.deepEqual(takes, [])
})

test("the day's count can be given back: what an accepted request returns", async () => {
  const { admit } = setup()
  let giveBack = await admit(message())
  for (let i = 1; i < 5; i++) giveBack = await admit(message())
  assert.equal(await status(admit(message())), '429 daily_limit')
  await giveBack()
  assert.equal(await status(admit(message())), 'ok')
  assert.equal(await status(admit(message())), '429 daily_limit')
})
