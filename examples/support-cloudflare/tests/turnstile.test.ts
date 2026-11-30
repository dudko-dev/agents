// turnstile.ts (security boundary): siteverify mocked; every refusal a test.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sha256 } from '../src/contact.ts'
import { TOKEN_TTL_MS, verifyTurnstile } from '../src/turnstile.ts'
import { counterPorts } from './helpers/counter.ts'

const TOKEN = '0.AbCdEfGhIjKlMnOp_qrs-TUV.wxyz'

const setup = (
  answer: () => Response | Promise<Response> = () =>
    Response.json({ success: true, hostname: 'agent.dudko.dev' }),
) => {
  const c = counterPorts()
  const sent: { url: string; form: Record<string, string> }[] = []
  const deps = {
    secret: 'the-secret',
    hostnames: ['agent.dudko.dev', 'localhost'],
    verifyUrl: 'https://verify.example/siteverify',
    once: c.once,
    digest: sha256,
    now: c.now,
    fetch: (async (url: string, init: RequestInit) => {
      sent.push({ url, form: Object.fromEntries((init.body as FormData).entries()) as never })
      return answer()
    }) as unknown as typeof fetch,
  }
  return { c, deps, sent }
}

test('a fresh token siteverify takes for our host: taken; the secret, token and address sent', async () => {
  const { deps, sent } = setup()
  assert.deepEqual(await verifyTurnstile(deps, TOKEN, '203.0.113.7'), { ok: true })
  assert.deepEqual(sent, [
    {
      url: 'https://verify.example/siteverify',
      form: { secret: 'the-secret', response: TOKEN, remoteip: '203.0.113.7' },
    },
  ])
})

test('guard: no token, a malformed one - refused before siteverify', async () => {
  const { deps, sent } = setup()
  assert.deepEqual(await verifyTurnstile(deps, null, undefined), { ok: false, reason: 'missing' })
  assert.deepEqual(await verifyTurnstile(deps, '', undefined), { ok: false, reason: 'missing' })
  for (const bad of ['short', 'has space in it.....', 'x'.repeat(2049), 'a\nb.cdefghijk']) {
    assert.deepEqual(await verifyTurnstile(deps, bad, undefined), {
      ok: false,
      reason: 'malformed',
    })
  }
  assert.equal(sent.length, 0)
})

test('guard: a token is used once - a replay is refused even when siteverify would say yes', async () => {
  const { c, deps, sent } = setup()
  assert.equal((await verifyTurnstile(deps, TOKEN, undefined)).ok, true)
  assert.deepEqual(await verifyTurnstile(deps, TOKEN, undefined), { ok: false, reason: 'replayed' })
  assert.equal(sent.length, 1)
  // Still refused at the end of its life.
  c.advance(TOKEN_TTL_MS - 1)
  assert.equal((await verifyTurnstile(deps, TOKEN, undefined)).ok, false)
})

test('guard: siteverify says no, names another host, fails or answers junk - refused', async () => {
  const cases: [() => Response, string][] = [
    [() => Response.json({ success: false, 'error-codes': ['invalid-input-response'] }), 'failed'],
    [() => Response.json({ success: 'true', hostname: 'agent.dudko.dev' }), 'failed'],
    [() => Response.json({ success: true, hostname: 'evil.example' }), 'hostname'],
    [() => Response.json({ success: true }), 'hostname'],
    [() => Response.json({ success: true, hostname: 'agent.dudko.dev.evil.example' }), 'hostname'],
    [() => new Response('oops', { status: 500 }), 'error'],
    [() => new Response('not json', { status: 200 }), 'error'],
  ]
  for (const [answer, reason] of cases) {
    const { deps } = setup(answer)
    assert.deepEqual(await verifyTurnstile(deps, TOKEN, undefined), { ok: false, reason }, reason)
  }
  const { deps } = setup(() => {
    throw new Error('network down')
  })
  assert.deepEqual(await verifyTurnstile(deps, TOKEN, undefined), { ok: false, reason: 'error' })
})
