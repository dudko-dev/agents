// worker.ts: the gateway factory a Worker built on this one wraps, and the agent setup it brings.
import './helpers/cloudflare.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HttpError, type ISessionBackend } from 'swarm-shared'

const { createSwarmFetch, useAgentSetup } = await import('../src/worker.ts')
const { setupOf } = await import('../src/runtime.ts')

const TOKEN = 'worker-test-token-0123456789abcdef'

const envOf = (calls: string[]) => ({
  GATEWAY_AUTH: 'bearer',
  GATEWAY_TOKENS: TOKEN,
  SESSION: {
    idFromName: (name: string) => name,
    get: (id: string) => ({
      exists: async () => {
        calls.push(`exists ${id}`)
        return false
      },
    }),
  },
  LIMITER: {},
})

test('createSwarmFetch: the backend the gateway calls is the wrapped one', async () => {
  const calls: string[] = []
  const wrapped: string[] = []
  const swarmFetch = createSwarmFetch({
    backend: (b: ISessionBackend) => ({
      ...b,
      exists: async (sessionId: string) => {
        wrapped.push(sessionId)
        return b.exists(sessionId)
      },
    }),
  })
  const env = envOf(calls)
  const res = await swarmFetch(
    new Request('http://w/sessions/s-1/subagents', {
      headers: { authorization: `Bearer ${TOKEN}` },
    }),
    env as never,
  )
  await res.body?.cancel()
  assert.deepEqual(wrapped, ['s-1'])
  assert.deepEqual(calls, ['exists s-1'])
})

test('createSwarmFetch: a misconfigured gateway answers 503 and says nothing of why', async () => {
  const res = await createSwarmFetch()(new Request('http://w/healthz'), {
    GATEWAY_AUTH: 'nope',
  } as never)
  assert.equal(res.status, 503)
  assert.doesNotMatch(await res.text(), /nope/)
})

test('useAgentSetup: the setup the steps get is the factory one, read once per env', () => {
  let made = 0
  const setup = { config: {}, modelOf: () => undefined, subagents: {}, pipelines: {} }
  useAgentSetup(() => {
    made++
    return setup as never
  })
  const env = {} as never
  assert.equal(setupOf(env), setup)
  assert.equal(setupOf(env), setup)
  assert.equal(made, 1)
})

test("createSwarmFetch: the admission hook is the gateway's - its refusal answers, nothing is created", async () => {
  const calls: string[] = []
  const admitted: string[] = []
  const swarmFetch = createSwarmFetch({
    admit: () => async (a) => {
      admitted.push(a.route)
      throw new HttpError(429, 'budget', 'not today')
    },
  })
  const res = await swarmFetch(
    new Request('http://w/sessions', {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      body: '{"message":"hi"}',
    }),
    envOf(calls) as never,
  )
  assert.equal(res.status, 429)
  assert.deepEqual(admitted, ['create'])
  assert.deepEqual(calls, [])
})

test('createSwarmFetch: steer false refuses a message that asks to steer, before the session is called', async () => {
  const calls: string[] = []
  const res = await createSwarmFetch({ steer: false })(
    new Request('http://w/sessions/s-1/messages', {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      body: '{"text":"hi","steer":true}',
    }),
    envOf(calls) as never,
  )
  assert.equal(res.status, 400)
  assert.equal(((await res.json()) as { error: { code: string } }).error.code, 'steer_not_allowed')
  assert.deepEqual(calls, [])
})
