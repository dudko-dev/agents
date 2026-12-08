// The Worker's configuration from its environment (src/config.ts, src/agent-config.ts, src/env.ts)
// and the ids this platform adds (src/ids.ts).
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { askDecisionModel, type IAgentConfig, type IDecisionModel } from '@dudko.dev/agent'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { childWorkflowIdOf, pipelineNodeWorkflowIdOf, pipelineWorkflowIdOf } from 'swarm-shared'
import { agentSetupFromEnv, PROVIDERS } from '../src/agent-config.ts'
import {
  apiConfig,
  limiterConfig,
  runtimeConfig,
  sessionOptions,
  TOKEN_MIN_CHARS,
} from '../src/config.ts'
import { pinnedDecisionFetch } from '../src/decision-config.ts'
import { ConfigError, stringsOf } from '../src/env.ts'
import { INSTANCE_ID, instanceIdOf, runIdOf } from '../src/ids.ts'

const AGENT = {
  AGENT_PROVIDER_TYPE: 'openai-compatible',
  AGENT_BASE_URL: 'http://127.0.0.1:1/v1',
  AGENT_API_KEY: 'not-a-real-key',
  AGENT_MODEL: 'm',
}

test('the API: bearer by default, tokens required and long enough, the rest bounded', () => {
  assert.throws(() => apiConfig({}), /GATEWAY_TOKENS is required/)
  assert.throws(() => apiConfig({ GATEWAY_TOKENS: 'short' }), new RegExp(`${TOKEN_MIN_CHARS}`))
  const c = apiConfig({
    GATEWAY_TOKENS: 'a'.repeat(16) + ', ' + 'b'.repeat(20),
    CORS_ORIGINS: 'https://a, https://b',
  })
  assert.deepEqual(c.auth, { mode: 'bearer', tokens: ['a'.repeat(16), 'b'.repeat(20)] })
  assert.deepEqual(c.corsOrigins, ['https://a', 'https://b'])
  assert.equal(c.sse.maxConnections, 100, 'per session here')
  assert.throws(() => apiConfig({ GATEWAY_AUTH: 'open' }), ConfigError)
  const noAuth = { GATEWAY_AUTH: 'none', GATEWAY_ALLOW_NO_AUTH: 'true' }
  assert.throws(
    () => apiConfig({ ...noAuth, GATEWAY_MAX_BODY_BYTES: '10' }),
    /GATEWAY_MAX_BODY_BYTES/,
  )
})

test('no auth only with a second, explicit yes; a placeholder token is refused', () => {
  assert.throws(() => apiConfig({ GATEWAY_AUTH: 'none' }), /GATEWAY_ALLOW_NO_AUTH=true/)
  assert.throws(
    () => apiConfig({ GATEWAY_AUTH: 'none', GATEWAY_ALLOW_NO_AUTH: '1' }),
    /GATEWAY_ALLOW_NO_AUTH=true/,
  )
  assert.deepEqual(apiConfig({ GATEWAY_AUTH: 'none', GATEWAY_ALLOW_NO_AUTH: 'true' }).auth, {
    mode: 'none',
  })
  // The token of .dev.vars.example, as copied.
  const example = /^GATEWAY_TOKENS=(.*)$/m.exec(
    readFileSync(new URL('../.dev.vars.example', import.meta.url), 'utf8'),
  )![1]!
  assert.throws(() => apiConfig({ GATEWAY_TOKENS: example }), /placeholder/)
  assert.throws(
    () => apiConfig({ GATEWAY_TOKENS: `${'k'.repeat(20)},change-me-please-0123` }),
    /placeholder/,
  )
  assert.equal(
    apiConfig({ GATEWAY_TOKENS: 'Zq3vR8kL2mN7pX4tW9yB' }).auth.mode,
    'bearer',
    'a random token is taken',
  )
})

test('session options: the Temporal swarm names; the heartbeat timeout is the lease TTL here', () => {
  const o = sessionOptions({
    TURN_MAX_ATTEMPTS: '3',
    LEASE_TTL_MS: '5000',
    SUBAGENT_MAX_PER_ROUND: '1',
  })
  assert.equal(o.maxTurnAttempts, 3)
  assert.equal(o.heartbeatTimeoutMs, 5000)
  assert.equal(o.subagentMaxPerRound, 1)
  assert.equal(o.idleTimeoutMs, 86_400_000)
  assert.throws(() => sessionOptions({ TURN_MAX_ATTEMPTS: '0' }), /TURN_MAX_ATTEMPTS/)
  assert.throws(() => sessionOptions({ SUBAGENT_MAX_PER_ROUND: '65' }), /SUBAGENT_MAX_PER_ROUND/)
})

test('the runtime: the lease, the events, the limiter, CHILD_ASK', () => {
  const r = runtimeConfig({})
  assert.equal(r.leaseTtlMs, 15_000)
  assert.equal(r.childAsk, 'park')
  assert.equal(r.limiter, undefined)
  assert.throws(
    () => runtimeConfig({ EVENT_MAX_BYTES: '2000000' }),
    /EVENT_MAX_BYTES/,
    'a row holds 2 MB',
  )
  assert.throws(() => runtimeConfig({ CHILD_ASK: 'maybe' }), /CHILD_ASK/)
  assert.throws(() => limiterConfig({ LIMITER_CAPACITY: '3' }), /LIMITER_REFILL_PER_SECOND/)
  assert.deepEqual(limiterConfig({ LIMITER_REFILL_PER_SECOND: '2' }), {
    refillPerSecond: 2,
    capacity: 2,
    maxWaitMs: 60_000,
    scope: 'global',
  })
})

test('the agent: a model object built here, on one of the bundled providers', () => {
  const s = agentSetupFromEnv(AGENT)
  assert.equal(typeof s.config.model, 'object', 'a model object, not an id')
  assert.equal((s.config.model as { modelId: string }).modelId, 'm')
  assert.equal(s.config.providerType, undefined)
  assert.equal(s.config.apiKey, undefined, 'the key stays in the provider')
  assert.equal((s.modelOf('other') as { modelId: string }).modelId, 'other')
  assert.deepEqual([...PROVIDERS], ['openai', 'anthropic', 'google', 'openai-compatible'])
  for (const p of PROVIDERS) {
    const m = agentSetupFromEnv({ ...AGENT, AGENT_PROVIDER_TYPE: p }).config.model as {
      provider: string
    }
    assert.ok(m.provider, `${p} builds`)
  }
  assert.throws(
    () => agentSetupFromEnv({ ...AGENT, AGENT_PROVIDER_TYPE: 'azure' }),
    /AGENT_PROVIDER_TYPE/,
  )
  assert.throws(() => agentSetupFromEnv({ ...AGENT, AGENT_API_KEY: '' }), /AGENT_API_KEY/)
  assert.throws(() => agentSetupFromEnv({ ...AGENT, AGENT_BASE_URL: '' }), /AGENT_BASE_URL/)
  const staged = agentSetupFromEnv({ ...AGENT, AGENT_PLANNER_MODEL: 'big' }).config
  assert.equal((staged.planner as { modelId: string }).modelId, 'big')
})

test('MCP servers: HTTP only - a stdio one is refused with the reason', () => {
  const ok = agentSetupFromEnv({
    ...AGENT,
    MCP_SERVERS: JSON.stringify({ docs: { url: 'https://mcp.example/mcp', headers: { a: 'b' } } }),
  })
  assert.deepEqual(ok.config.mcpServers, {
    docs: { url: 'https://mcp.example/mcp', headers: { a: 'b' } },
  })
  assert.throws(
    () => agentSetupFromEnv({ ...AGENT, MCP_SERVERS: JSON.stringify({ fs: { command: 'npx' } }) }),
    /stdio servers \("command"\) cannot run on Cloudflare Workers/,
  )
  assert.throws(() => agentSetupFromEnv({ ...AGENT, MCP_SERVERS: '[]' }), /MCP_SERVERS/)
})

test('SUBAGENTS and PIPELINES: checked against the worker as in examples/swarm', () => {
  const s = agentSetupFromEnv({
    ...AGENT,
    MCP_SERVERS: JSON.stringify({ docs: { url: 'https://mcp.example/mcp' } }),
    SUBAGENTS: JSON.stringify({ r: { description: 'd', tools: ['docs__search'], model: 'small' } }),
    PIPELINES: JSON.stringify({
      p: {
        description: 'd',
        definition: { version: 1, entry: 'a', nodes: [{ id: 'a' }], edges: [] },
      },
    }),
  })
  assert.deepEqual(Object.keys(s.subagents), ['r'])
  assert.equal(s.pipelines.p?.definition.entry, 'a')
  assert.throws(
    () =>
      agentSetupFromEnv({
        ...AGENT,
        SUBAGENTS: JSON.stringify({ r: { description: 'd', tools: ['nope'] } }),
      }),
    /not a tool of this worker/,
  )
  assert.throws(
    () =>
      agentSetupFromEnv({
        ...AGENT,
        PIPELINES: JSON.stringify({
          p: {
            description: 'd',
            definition: { version: 1, entry: 'a', nodes: [{ id: 'a.b' }], edges: [] },
          },
        }),
      }),
    /PIPELINES/,
  )
})

test("the env's strings only: bindings are not configuration", () => {
  assert.deepEqual(stringsOf({ A: 'x', SESSION: { get: () => 1 }, N: 3 }), { A: 'x' })
})

test("a run's id is examples/swarm's: the same digest of the same parts", async () => {
  const expected = `run-${createHash('sha256').update('s/item\n1\n2').digest('hex').slice(0, 32)}`
  assert.equal(await runIdOf('s/item', 1, 2), expected)
})

test('instance ids: valid for Workflows (<= 100 of [A-Za-z0-9_-]), one per child, stable', async () => {
  const sid = 'c1a5a2f0-0000-4000-8000-000000000000'
  const run = 'run-0123456789abcdef0123456789abcdef'
  const item = `p_${'a'.repeat(32)}`
  const sub = childWorkflowIdOf(sid, run, item)
  const pipe = pipelineWorkflowIdOf(sid, run, item)
  const node = pipelineNodeWorkflowIdOf(pipe, 'draft', 3)
  assert.ok(sub.length > 100, 'the shared name is too long for an instance id')
  assert.ok(node.includes('.'), 'and a node visit has dots')
  const ids = [
    await instanceIdOf('turn', `turn-${sid}-12`),
    await instanceIdOf('subagent', sub),
    await instanceIdOf('pipeline', pipe),
    await instanceIdOf('node', node),
    await instanceIdOf('node', pipelineNodeWorkflowIdOf(pipe, 'draft', 4)),
  ]
  for (const id of ids) {
    assert.match(id, INSTANCE_ID)
    assert.ok(id.length <= 100)
  }
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(await instanceIdOf('subagent', sub), ids[1], 'stable')
  assert.notEqual(await instanceIdOf('pipeline', sub), ids[1], 'per kind')
})

test('apiConfig: CONTEXT_KEYS - none by default (a context is ignored), else the listed keys', () => {
  const token = 'a-token-long-enough-for-the-minimum-0123456789'
  assert.deepEqual(apiConfig({ GATEWAY_TOKENS: token }).contextKeys, [])
  assert.deepEqual(apiConfig({ GATEWAY_TOKENS: token, CONTEXT_KEYS: 'path,title' }).contextKeys, [
    'path',
    'title',
  ])
})

test('SESSION_MODE: orchestrator and auto are session options; plan (the default) adds nothing', () => {
  assert.equal('mode' in sessionOptions({}), false, 'a session is started exactly as before')
  assert.equal('mode' in sessionOptions({ SESSION_MODE: 'plan' }), false)
  assert.equal(sessionOptions({ SESSION_MODE: 'orchestrator' }).mode, 'orchestrator')
  assert.equal(sessionOptions({ SESSION_MODE: 'auto' }).mode, 'auto')
  assert.throws(() => sessionOptions({ SESSION_MODE: 'graph' }), /SESSION_MODE/)
})

// ── the decision model ───────────────────────────────────────────────────────

const setupOf = (env: Record<string, string>) => agentSetupFromEnv(env).config
// Built by agent-config.ts, as the agent's model is.
const asModel = (m: IAgentConfig['decisionModel']): IDecisionModel => m as IDecisionModel

test('AGENT_DECISION_MODEL: off by default, the CLI form, the key of its own provider only', () => {
  assert.equal(setupOf(AGENT).decisionModel, undefined)
  assert.throws(
    () => setupOf({ ...AGENT, AGENT_DECISION_THRESHOLD: '0.9' }),
    /AGENT_DECISION_THRESHOLD set but AGENT_DECISION_MODEL is not/,
  )
  assert.throws(
    () => setupOf({ ...AGENT, AGENT_DECISION_MODEL: 'anthropic:claude-haiku-4-5' }),
    /AGENT_DECISION_MODEL: a decision model is/,
  )
  assert.throws(
    () => setupOf({ ...AGENT, AGENT_DECISION_MODEL: 'openrouter:typesafe/jev-1.13' }),
    /not installed in this example/,
  )
  // The agent's key is another provider's: not lent.
  assert.throws(
    () => setupOf({ ...AGENT, AGENT_DECISION_MODEL: 'google:gemini-decision-1' }),
    /needs AGENT_DECISION_API_KEY/,
  )
  const google = setupOf({
    ...AGENT,
    AGENT_DECISION_MODEL: 'google:gemini-decision-1',
    AGENT_DECISION_API_KEY: 'g-key',
    AGENT_DECISION_THRESHOLD: '0.9',
    AGENT_DECISION_TIMEOUT_MS: '2000',
  })
  assert.equal(asModel(google.decisionModel).name, 'google:gemini-decision-1')
  assert.deepEqual(google.decision, { confidenceThreshold: 0.9, timeoutMs: 2000 })
  assert.throws(
    () =>
      setupOf({
        ...AGENT,
        AGENT_DECISION_MODEL: 'openai:gpt-6-luna',
        AGENT_DECISION_API_KEY: 'k',
        AGENT_DECISION_THRESHOLD: '1.5',
      }),
    /0\.\.1/,
  )
})

test('AGENT_DECISION_MODEL: your own server, read through logprobs, used by the agent config', async () => {
  const seen: { path: string; body: string }[] = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      seen.push({ path: req.url ?? '', body })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          choices: [
            {
              logprobs: {
                content: [
                  {
                    token: 'B',
                    logprob: Math.log(0.9),
                    top_logprobs: [
                      { token: 'B', logprob: Math.log(0.9) },
                      { token: 'A', logprob: Math.log(0.1) },
                    ],
                  },
                ],
              },
            },
          ],
        }),
      )
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const { port } = server.address() as AddressInfo
    const config = setupOf({
      ...AGENT,
      AGENT_DECISION_MODEL: `openai-compatible:http://127.0.0.1:${port}/v1#d1`,
    })
    const outcome = await askDecisionModel(asModel(config.decisionModel), {
      id: 'q',
      prompt: 'Which?',
      options: [{ id: 'plan' }, { id: 'direct' }],
      context: 'hello',
    })
    assert.equal(outcome.accepted, true)
    assert.equal(outcome.choice, 'direct')
    assert.equal(seen[0]?.path, '/v1/chat/completions')
    assert.equal(JSON.parse(seen[0]?.body ?? '{}').max_tokens, 1)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('the decision fetch: the API origin only, POST only, no redirect', async () => {
  const seen: [string, RequestInit | undefined][] = []
  const real = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    seen.push([String(input), init])
    return new Response('{}')
  }) as typeof fetch
  try {
    const pinned = pinnedDecisionFetch('https://api.openai.com/v1')
    await pinned('https://api.openai.com/v1/decisions', { method: 'POST' })
    assert.equal(seen.length, 1)
    assert.equal(seen[0]?.[1]?.redirect, 'error')
    await assert.rejects(pinned('https://evil.example/v1/decisions', { method: 'POST' }), /refused/)
    await assert.rejects(
      pinned('http://api.openai.com/v1/decisions', { method: 'POST' }),
      /refused/,
    )
    await assert.rejects(
      pinned('https://api.openai.com:8443/v1/decisions', { method: 'POST' }),
      /refused/,
    )
    await assert.rejects(pinned('https://api.openai.com/v1/decisions'), /refused/)
    assert.equal(seen.length, 1, 'nothing else was sent')
  } finally {
    globalThis.fetch = real
  }
})
