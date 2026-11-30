// worker.ts: the fetch in order - config checked, a write's body checked, the gateway, the answer
// cleaned. A misconfiguration answers the generic 503.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { supportConfig } from '../src/config.ts'
import { GENERIC_ERROR } from '../src/egress.ts'
import { supportFetch } from '../src/worker.ts'

const cfg = supportConfig({
  SUPPORT_AGENT_ANTHROPIC_API_KEY: 'not-a-real-key',
  SUPPORT_AGENT_TURNSTILE_SECRET: 's',
  SUPPORT_AGENT_AUTHOR_EMAIL: 'author@owner.dev',
  SUPPORT_AGENT_EMAIL_FROM: 'support@owner.dev',
})
const api = {
  auth: { mode: 'visitor', secret: 'x', anonymous: {}, messageMaxChars: 2000 },
  corsOrigins: ['https://agent.dudko.dev'],
  maxBodyBytes: 8192,
  messageMaxChars: 32000,
  sse: { maxConnections: 10, keepAliveMs: 1000, batch: 10 },
} as never

const run = async (request: Request, o: { config?: () => never; answer?: Response } = {}) => {
  const forwarded: Request[] = []
  const errors: unknown[] = []
  const res = await supportFetch(request, {
    config: o.config ?? (() => cfg),
    api: () => api,
    swarm: async (r) => {
      forwarded.push(r)
      return o.answer ?? Response.json({ ok: true })
    },
    log: { error: (m, f) => errors.push([m, f]) },
  })
  return { res, forwarded, errors }
}

test('a text message goes to the gateway with its body', async () => {
  const { res, forwarded } = await run(
    new Request('https://s.example/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"message":"hi"}',
    }),
  )
  assert.equal(res.status, 200)
  assert.equal(await forwarded[0]!.text(), '{"message":"hi"}')
})

test('guard: a refused body never reaches the gateway; the refusal carries CORS', async () => {
  const { res, forwarded } = await run(
    new Request('https://s.example/sessions/abc/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://agent.dudko.dev' },
      body: '{"text":"hi","attachments":[{"name":"x.png"}]}',
    }),
  )
  assert.equal(res.status, 415)
  assert.equal(res.headers.get('access-control-allow-origin'), 'https://agent.dudko.dev')
  assert.equal(forwarded.length, 0)
})

test('guard: misconfigured - 503 with the generic text, the reason in the log only', async () => {
  const { res, forwarded, errors } = await run(new Request('https://s.example/healthz'), {
    config: () => {
      throw new Error('SUPPORT_AGENT_ANTHROPIC_API_KEY is required')
    },
  })
  assert.equal(res.status, 503)
  const text = await res.text()
  assert.match(text, new RegExp(GENERIC_ERROR.replace('.', '\\.')))
  assert.doesNotMatch(text, /ANTHROPIC/)
  assert.equal(forwarded.length, 0)
  assert.equal(errors.length, 1)
})

test("guard: the gateway's 5xx reaches the visitor as the generic text", async () => {
  const { res } = await run(new Request('https://s.example/readyz'), {
    answer: Response.json(
      { error: { message: 'durable object: storage at 10.1.2.3 down' } },
      { status: 503 },
    ),
  })
  assert.equal(res.status, 503)
  assert.doesNotMatch(await res.text(), /10\.1\.2\.3/)
})
