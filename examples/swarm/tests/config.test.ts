// Configuration from the environment: defaults, bounds, secrets from files, errors by name.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  askDecisionModel,
  resolveDecisionModel,
  type IAgentConfig,
  type IDecisionModel,
} from '@dudko.dev/agent'
import { test } from 'node:test'
import { agentConfigFromEnv } from '../src/agent-config.ts'
import {
  gatewayAuth,
  gatewayConfig,
  limiterConfig,
  migrateConfig,
  sessionOptions,
  temporalConfig,
  workerConfig,
} from '../src/config.ts'
import { ConfigError, int, secret } from '../src/env.ts'
import { connectionOptions } from '../src/temporal.ts'

const TOKEN = 'a-token-of-sixteen-plus'
const base = {
  DATABASE_URL: 'postgres://u:p@db/swarm',
  GATEWAY_TOKENS: TOKEN,
  AGENT_API_KEY: 'k',
  AGENT_MODEL: 'gpt-x',
}

test('the gateway: defaults', () => {
  const cfg = gatewayConfig(base)
  assert.equal(cfg.port, 8080)
  assert.equal(cfg.host, '0.0.0.0')
  assert.deepEqual(cfg.auth, { mode: 'bearer', tokens: [TOKEN] })
  assert.deepEqual(cfg.corsOrigins, [])
  assert.equal(cfg.maxBodyBytes, 65_536)
  assert.deepEqual(cfg.temporal, {
    address: 'localhost:7233',
    namespace: 'default',
    taskQueue: 'swarm',
  })
  assert.equal(cfg.session.heartbeatTimeoutMs, 20_000)
  assert.equal(cfg.logLevel, 'info')
})

test('auth: required, long enough, rotatable, off only when asked', () => {
  assert.throws(() => gatewayAuth({}), /GATEWAY_TOKENS/)
  assert.throws(() => gatewayAuth({ GATEWAY_TOKENS: 'short' }), /at least 16/)
  assert.deepEqual(gatewayAuth({ GATEWAY_TOKENS: ` ${TOKEN} , ${TOKEN}2 ,` }), {
    mode: 'bearer',
    tokens: [TOKEN, `${TOKEN}2`],
  })
  assert.deepEqual(gatewayAuth({ GATEWAY_AUTH: 'none' }), { mode: 'none' })
  assert.throws(() => gatewayAuth({ GATEWAY_AUTH: 'basic' }), /bearer \| none/)
})

test('secrets from files: <NAME>_FILE, not both', () => {
  const read = (path: string) => (path === '/run/secrets/token' ? `${TOKEN}\n` : '')
  assert.equal(
    secret({ GATEWAY_TOKENS_FILE: '/run/secrets/token' }, 'GATEWAY_TOKENS', read),
    `${TOKEN}\n`,
  )
  assert.throws(() => secret({ X: 'a', X_FILE: '/f' }, 'X', read), /set X or X_FILE, not both/)
  assert.throws(
    () =>
      secret({ X_FILE: '/missing' }, 'X', () => {
        throw new Error('ENOENT')
      }),
    /X_FILE: cannot read \/missing: ENOENT/,
  )
})

test('numbers are whole and bounded; booleans and choices are checked', () => {
  assert.equal(int({ N: '42' }, 'N', 1), 42)
  assert.equal(int({}, 'N', 7), 7)
  for (const bad of ['4.2', '1e3', 'ten', '-1', '99999999999999999999']) {
    assert.throws(() => int({ N: bad }, 'N', 1), ConfigError, bad)
  }
  assert.throws(
    () => sessionOptions({ TURN_HEARTBEAT_TIMEOUT_MS: '500' }),
    /TURN_HEARTBEAT_TIMEOUT_MS/,
  )
  assert.throws(() => gatewayConfig({ ...base, LOG_LEVEL: 'loud' }), /LOG_LEVEL/)
  assert.throws(() => temporalConfig({ TEMPORAL_TLS: 'maybe' }), /TEMPORAL_TLS must be on \| off/)
})

test('temporal: TLS on with a CA, a client certificate or an API key; mTLS needs both files', () => {
  assert.equal(temporalConfig({}).tls, undefined)
  assert.deepEqual(temporalConfig({ TEMPORAL_TLS: 'on' }).tls, {})
  assert.deepEqual(temporalConfig({ TEMPORAL_API_KEY: 'key' }).tls, {})
  assert.throws(
    () => temporalConfig({ TEMPORAL_TLS_CERT_PATH: '/c' }),
    /TEMPORAL_TLS_CERT_PATH and TEMPORAL_TLS_KEY_PATH go together/,
  )
  const t = temporalConfig({
    TEMPORAL_ADDRESS: 'ns.tmprl.cloud:7233',
    TEMPORAL_TLS_CERT_PATH: '/c',
    TEMPORAL_TLS_KEY_PATH: '/k',
    TEMPORAL_TLS_SERVER_NAME: 'srv',
  })
  const files: Record<string, Uint8Array> = { '/c': Buffer.from('C'), '/k': Buffer.from('K') }
  const opts = connectionOptions(t, (p) => files[p]!)
  assert.deepEqual(opts, {
    address: 'ns.tmprl.cloud:7233',
    tls: { clientCertPair: { crt: files['/c'], key: files['/k'] }, serverNameOverride: 'srv' },
  })
})

test('the worker: defaults, and the limiter only when its rate is set', () => {
  const cfg = workerConfig(base)
  assert.equal(cfg.leaseTtlMs, 15_000)
  assert.equal(cfg.maxConcurrentTurns, 10)
  assert.equal(cfg.shutdownGraceMs, 30_000)
  assert.equal(cfg.limiter, undefined)
  assert.equal(cfg.agent.providerType, 'openai')
  assert.equal(cfg.childAsk, 'park', 'a child waits for a person by default')
  assert.equal(limiterConfig({}), undefined)
  assert.throws(() => limiterConfig({ LIMITER_CAPACITY: '5' }), /LIMITER_REFILL_PER_SECOND is not/)
  assert.deepEqual(limiterConfig({ LIMITER_REFILL_PER_SECOND: '0.5' }), {
    refillPerSecond: 0.5,
    capacity: 1,
    maxWaitMs: 60_000,
    scope: 'global',
  })
  assert.deepEqual(
    limiterConfig({
      LIMITER_REFILL_PER_SECOND: '10',
      LIMITER_CAPACITY: '20',
      LIMITER_MAX_WAIT_MS: '0',
      LIMITER_SCOPE: 'model',
    }),
    { refillPerSecond: 10, capacity: 20, maxWaitMs: 0, scope: 'model' },
  )
  assert.throws(
    () => limiterConfig({ LIMITER_REFILL_PER_SECOND: 'fast' }),
    /LIMITER_REFILL_PER_SECOND/,
  )
})

test('CHILD_ASK: park (default) or deny - a worker setting; anything else is refused by name', () => {
  assert.equal(workerConfig({ ...base, CHILD_ASK: 'park' }).childAsk, 'park')
  assert.equal(workerConfig({ ...base, CHILD_ASK: 'deny' }).childAsk, 'deny')
  assert.equal(workerConfig({ ...base, CHILD_ASK: ' ' }).childAsk, 'park', 'blank is unset')
  for (const bad of ['Park', 'ask', 'yes', 'true', 'park,deny']) {
    assert.throws(
      () => workerConfig({ ...base, CHILD_ASK: bad }),
      (err: unknown) =>
        err instanceof ConfigError && /CHILD_ASK must be park \| deny/.test(err.message),
      bad,
    )
  }
  // Not a session option: the gateway does not read it.
  assert.equal('childAsk' in gatewayConfig({ ...base, CHILD_ASK: 'deny' }).session, false)
})

test('migrate uses MIGRATE_DATABASE_URL when set (a role that may change the schema)', () => {
  assert.equal(migrateConfig(base).url, base.DATABASE_URL)
  assert.equal(
    migrateConfig({ ...base, MIGRATE_DATABASE_URL: 'postgres://owner@db/swarm' }).url,
    'postgres://owner@db/swarm',
  )
  assert.throws(() => migrateConfig({}), /DATABASE_URL/)
})

test('the agent: the CLI names, autopilot by default, installed providers only', () => {
  const a = agentConfigFromEnv({
    AGENT_PROVIDER_TYPE: 'openai-compatible',
    AGENT_BASE_URL: 'http://llm:8000/v1',
    AGENT_API_KEY: 'k',
    AGENT_MODEL: 'm',
    AGENT_PLANNER_MODEL: 'small',
    MCP_SERVERS:
      '{"docs":{"url":"https://mcp.example/mcp","headers":{"x":"y"}},"fs":{"command":"mcp-fs","args":["/data"]}}',
    AGENT_TOOL_RULES: '{"docs__*":"allow"}',
    AGENT_CONTEXT_WINDOW_TOKENS: '32000',
  })
  assert.equal(a.toolApproval?.mode, 'autopilot')
  assert.deepEqual(a.toolApproval?.rules, { 'docs__*': 'allow' })
  assert.deepEqual(a.planner, { model: 'small' })
  assert.deepEqual(a.mcpServers, {
    docs: { url: 'https://mcp.example/mcp', headers: { x: 'y' } },
    fs: { command: 'mcp-fs', args: ['/data'] },
  })
  assert.deepEqual(a.compaction, { auto: true, contextWindowTokens: 32000 })
  assert.equal(a.logLevel, 'warn')
  assert.throws(() => agentConfigFromEnv({ AGENT_API_KEY: 'k' }), /AGENT_MODEL is required/)
  assert.throws(() => agentConfigFromEnv({ AGENT_MODEL: 'm' }), /AGENT_API_KEY/)
  assert.throws(
    () =>
      agentConfigFromEnv({
        AGENT_PROVIDER_TYPE: 'openai-compatible',
        AGENT_API_KEY: 'k',
        AGENT_MODEL: 'm',
      }),
    /AGENT_BASE_URL is required/,
  )
  assert.throws(
    () => agentConfigFromEnv({ AGENT_PROVIDER_TYPE: 'xai', AGENT_API_KEY: 'k', AGENT_MODEL: 'm' }),
    /not installed/,
  )
  assert.throws(
    () => agentConfigFromEnv({ ...base, AGENT_TOOL_APPROVAL: 'yolo' }),
    /AGENT_TOOL_APPROVAL/,
  )
  assert.throws(() => agentConfigFromEnv({ ...base, MCP_SERVERS: '{"x":{}}' }), /needs a "url"/)
  assert.throws(() => agentConfigFromEnv({ ...base, MCP_SERVERS: '[' }), /valid JSON/)
  assert.throws(
    () => agentConfigFromEnv({ ...base, AGENT_TOOL_RULES: '{"x":"maybe"}' }),
    /allow \| ask \| deny/,
  )
})

test('static subagents: SUBAGENTS profiles, checked against the worker tools', () => {
  const mcp = '{"docs":{"url":"https://mcp.example/mcp"}}'
  const cfg = workerConfig({
    ...base,
    MCP_SERVERS: mcp,
    SUBAGENTS: JSON.stringify({
      researcher: {
        description: 'Research a question',
        model: 'gpt-small',
        systemPrompt: 'You research.',
        tools: ['docs__search'],
        maxIterations: 4,
        readOnly: true,
      },
      thinker: { description: 'Think it over' },
    }),
  })
  assert.deepEqual(cfg.subagents, {
    researcher: {
      description: 'Research a question',
      model: 'gpt-small',
      systemPrompt: 'You research.',
      tools: ['docs__search'],
      maxIterations: 4,
      readOnly: true,
    },
    thinker: { description: 'Think it over' },
  })
  assert.deepEqual(workerConfig(base).subagents, {})
  const bad =
    (subagents: unknown, extra: Record<string, string> = {}) =>
    () =>
      workerConfig({ ...base, MCP_SERVERS: mcp, SUBAGENTS: JSON.stringify(subagents), ...extra })
  assert.throws(bad([]), /SUBAGENTS must be a JSON object/)
  assert.throws(bad({ r: 'x' }), /SUBAGENTS\.r must be an object/)
  assert.throws(bad({ r: {} }), /SUBAGENTS\.r\.description is required/)
  assert.throws(bad({ r: { description: 'd', config: {} } }), /unknown field\(s\) config/)
  assert.throws(bad({ r: { description: 'd', model: '' } }), /model must be a non-empty string/)
  assert.throws(bad({ r: { description: 'd', tools: 'docs__search' } }), /array of tool names/)
  assert.throws(bad({ r: { description: 'd', maxIterations: 0 } }), /maxIterations/)
  assert.throws(bad({ r: { description: 'd', readOnly: 'yes' } }), /readOnly/)
  // Only the worker's own tools; a name that is a tool name.
  assert.throws(
    bad({ r: { description: 'd', tools: ['github__push'] } }),
    /not a tool of this worker/,
  )
  assert.throws(bad({ r: { description: 'd', tools: ['search'] } }), /not a tool of this worker/)
  assert.throws(bad({ 'Bad Name': { description: 'd' } }), /must match/)
  assert.throws(bad({ docs__x: { description: 'd' } }), /must match/)
  assert.throws(() => workerConfig({ ...base, SUBAGENTS: '{' }), /SUBAGENTS must be valid JSON/)
})

test('static subagents: the caps are session options, bounded', () => {
  const o = sessionOptions({})
  assert.equal(o.subagentMaxPerRound, 4)
  assert.equal(o.subagentMaxPerSession, 50)
  const set = sessionOptions({ SUBAGENT_MAX_PER_ROUND: '2', SUBAGENT_MAX_PER_SESSION: '0' })
  assert.equal(set.subagentMaxPerRound, 2)
  assert.equal(set.subagentMaxPerSession, 0, '0: no subagent call in this session')
  assert.throws(() => sessionOptions({ SUBAGENT_MAX_PER_ROUND: '0' }), /SUBAGENT_MAX_PER_ROUND/)
  assert.throws(() => sessionOptions({ SUBAGENT_MAX_PER_ROUND: '65' }), /SUBAGENT_MAX_PER_ROUND/)
  assert.throws(
    () => sessionOptions({ SUBAGENT_MAX_PER_SESSION: '-1' }),
    /SUBAGENT_MAX_PER_SESSION/,
  )
})

test('pipelines: PIPELINES, validated by the core and checked against the worker', () => {
  const mcp = '{"docs":{"url":"https://mcp.example/mcp"}}'
  const definition = {
    version: 1,
    entry: 'draft',
    nodes: [
      { id: 'draft', instructions: 'Write it.' },
      { id: 'check', tools: ['docs__search'], routes: [{ label: 'ok' }, { label: 'again' }] },
    ],
    edges: [
      { from: 'draft', to: 'check' },
      { from: 'check', to: 'draft', when: { kind: 'route', label: 'again' } },
    ],
    limits: { maxNodeVisits: 2, maxRuns: 6 },
  }
  const cfg = workerConfig({
    ...base,
    MCP_SERVERS: mcp,
    PIPELINES: JSON.stringify({
      review: { description: 'Draft and check', definition, readOnly: true },
    }),
  })
  assert.deepEqual(cfg.pipelines, {
    review: { description: 'Draft and check', definition, readOnly: true },
  })
  assert.deepEqual(workerConfig(base).pipelines, {})
  const bad =
    (pipelines: unknown, extra: Record<string, string> = {}) =>
    () =>
      workerConfig({ ...base, MCP_SERVERS: mcp, PIPELINES: JSON.stringify(pipelines), ...extra })
  assert.throws(() => workerConfig({ ...base, PIPELINES: '{' }), /PIPELINES must be valid JSON/)
  assert.throws(bad([]), /PIPELINES must be a JSON object/)
  assert.throws(bad({ r: 'x' }), /PIPELINES\.r must be an object/)
  assert.throws(bad({ r: { definition } }), /PIPELINES\.r\.description is required/)
  assert.throws(bad({ r: { description: 'd' } }), /PIPELINES\.r\.definition must be a pipeline/)
  assert.throws(bad({ r: { description: 'd', definition: [] } }), /definition must be a pipeline/)
  assert.throws(bad({ r: { description: 'd', definition, readOnly: 'yes' } }), /readOnly/)
  assert.throws(
    bad({ r: { description: 'd', definition, tools: ['x'] } }),
    /PIPELINES\.r: unknown field\(s\) tools/,
  )
  // The core's validation, with every issue; a node naming what the worker does not have.
  assert.throws(
    bad({ r: { description: 'd', definition: { ...definition, entry: 'nope' } } }),
    /PIPELINES\.r\.definition is not a valid pipeline/,
  )
  assert.throws(
    bad({
      r: {
        description: 'd',
        definition: { ...definition, nodes: [{ id: 'draft', tools: ['github__push'] }], edges: [] },
      },
    }),
    /PIPELINES\.r: node "draft": tool "github__push" is not a tool of this worker/,
  )
  assert.throws(
    bad({
      r: {
        description: 'd',
        definition: { ...definition, nodes: [{ id: 'draft', skills: ['x'] }], edges: [] },
      },
    }),
    /"skills" are not supported here/,
  )
  // Not a subagent's name.
  assert.throws(
    bad(
      { researcher: { description: 'd', definition } },
      { SUBAGENTS: JSON.stringify({ researcher: { description: 'Research' } }) },
    ),
    /PIPELINES: "researcher" is already a subagent/,
  )
})

test('SESSION_MODE: orchestrator and auto are session options; plan (the default) adds nothing', () => {
  assert.equal('mode' in sessionOptions({}), false, 'a session is started exactly as before')
  assert.equal('mode' in sessionOptions({ SESSION_MODE: 'plan' }), false)
  assert.equal(sessionOptions({ SESSION_MODE: 'orchestrator' }).mode, 'orchestrator')
  assert.equal(sessionOptions({ SESSION_MODE: 'auto' }).mode, 'auto')
  assert.throws(() => sessionOptions({ SESSION_MODE: 'graph' }), /SESSION_MODE/)
  assert.equal(
    gatewayConfig({ ...base, SESSION_MODE: 'orchestrator' }).session.mode,
    'orchestrator',
    'the gateway reads it: fixed when a session starts',
  )
})

test('pipelines: the caps are session options, bounded', () => {
  const o = sessionOptions({})
  assert.equal(o.pipelineMaxPerRound, 2)
  assert.equal(o.pipelineMaxPerSession, 20)
  const set = sessionOptions({ PIPELINE_MAX_PER_ROUND: '1', PIPELINE_MAX_PER_SESSION: '0' })
  assert.equal(set.pipelineMaxPerRound, 1)
  assert.equal(set.pipelineMaxPerSession, 0, '0: no pipeline call in this session')
  assert.throws(() => sessionOptions({ PIPELINE_MAX_PER_ROUND: '0' }), /PIPELINE_MAX_PER_ROUND/)
  assert.throws(() => sessionOptions({ PIPELINE_MAX_PER_ROUND: '65' }), /PIPELINE_MAX_PER_ROUND/)
  assert.throws(
    () => sessionOptions({ PIPELINE_MAX_PER_SESSION: '-1' }),
    /PIPELINE_MAX_PER_SESSION/,
  )
  assert.throws(
    () => sessionOptions({ PIPELINE_MAX_PER_SESSION: '10001' }),
    /PIPELINE_MAX_PER_SESSION/,
  )
  // The gateway reads them: they are fixed when a session starts.
  assert.equal(
    gatewayConfig({ ...base, PIPELINE_MAX_PER_ROUND: '3' }).session.pipelineMaxPerRound,
    3,
  )
})

test('the gateway: CONTEXT_KEYS - none by default (a context is ignored), else the listed keys', () => {
  assert.deepEqual(gatewayConfig(base).contextKeys, [])
  assert.deepEqual(gatewayConfig({ ...base, CONTEXT_KEYS: 'path, title' }).contextKeys, [
    'path',
    'title',
  ])
})

// ── the decision model ───────────────────────────────────────────────────────

const AGENT = { AGENT_API_KEY: 'not-a-real-key', AGENT_MODEL: 'm' }
const setupOf = (env: Record<string, string>) => agentConfigFromEnv(env)
// A spec here (plain data): the core builds it.
const asModel = (m: IAgentConfig['decisionModel']): IDecisionModel =>
  resolveDecisionModel(m) as IDecisionModel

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
