// Every role's configuration from the environment (src/config.ts, src/agent-config.ts,
// src/env.ts, src/secrets.ts), the local-only switches, and the ids this platform adds
// (src/ids.ts).
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { askDecisionModel, type IAgentConfig, type IDecisionModel } from '@dudko.dev/agent'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  childWorkflowIdOf,
  graphWorkflowIdOf,
  pipelineNodeWorkflowIdOf,
  pipelineWorkflowIdOf,
} from 'swarm-shared'
import { agentSetupFromEnv, PROVIDERS } from '../src/agent-config.ts'
import {
  apiConfig,
  AWS_RUNTIME_VARS,
  gatewayConfig,
  LAMBDA_MAX_MS,
  limiterConfig,
  localMode,
  onAws,
  platformConfig,
  runtimeConfig,
  sessionOptions,
  TOKEN_MIN_CHARS,
  TURN_TIMEOUT_MAX_MS,
  workerConfig,
  workerRuntime,
} from '../src/config.ts'
import { ConfigError, secret } from '../src/env.ts'
import { runIdOf, WORKFLOW_ID } from '../src/ids.ts'
import { environment } from '../src/runtime.ts'
import { needsSecrets, resolveSecrets, SECRET_NAMES } from '../src/secrets.ts'
import { EVENT_HARD_MAX_BYTES } from '../src/store.ts'

const AGENT = {
  AGENT_PROVIDER_TYPE: 'openai-compatible',
  AGENT_BASE_URL: 'http://127.0.0.1:1/v1',
  AGENT_API_KEY: 'not-a-real-key',
  AGENT_MODEL: 'm',
}

const TOKENS = { GATEWAY_TOKENS: 'k'.repeat(24) }

// A deployment's platform variables.
const CLOUD = {
  AWS_REGION: 'eu-west-1',
  DYNAMODB_TABLE: 'swarm',
  SQS_QUEUE_TURNS_URL: 'https://sqs.eu-west-1.amazonaws.com/123456789012/swarm-turns',
  SQS_QUEUE_CONTROL_URL: 'https://sqs.eu-west-1.amazonaws.com/123456789012/swarm-control',
}

// A local try's.
const LOCAL = {
  SWARM_LOCAL: 'true',
  AWS_REGION: 'us-east-1',
  DYNAMODB_ENDPOINT: 'http://127.0.0.1:8000',
  SQS_ENDPOINT: 'http://127.0.0.1:9324',
  SQS_QUEUE_TURNS_URL: 'http://127.0.0.1:9324/000000000000/swarm-turns',
  SQS_QUEUE_CONTROL_URL: 'http://127.0.0.1:9324/000000000000/swarm-control',
}

test('the API: bearer by default, tokens required and long enough, the rest bounded', () => {
  assert.throws(() => apiConfig({}), /GATEWAY_TOKENS \(or GATEWAY_TOKENS_SECRET_ID/)
  assert.throws(() => apiConfig({ GATEWAY_TOKENS: 'short' }), new RegExp(`${TOKEN_MIN_CHARS}`))
  const c = apiConfig({
    GATEWAY_TOKENS: 'a'.repeat(16) + ', ' + 'b'.repeat(20),
    CORS_ORIGINS: 'https://a, https://b',
  })
  assert.deepEqual(c.auth, { mode: 'bearer', tokens: ['a'.repeat(16), 'b'.repeat(20)] })
  assert.deepEqual(c.corsOrigins, ['https://a', 'https://b'])
  assert.equal(c.sse.maxConnections, 200, 'per gateway instance')
  assert.throws(() => apiConfig({ GATEWAY_AUTH: 'open' }), ConfigError)
  assert.throws(
    () => apiConfig({ ...TOKENS, GATEWAY_MAX_BODY_BYTES: '10' }),
    /GATEWAY_MAX_BODY_BYTES/,
  )
  // The token of .env.example, as copied, is no lock.
  const example = /^GATEWAY_TOKENS=(.*)$/m.exec(
    readFileSync(new URL('../.env.example', import.meta.url), 'utf8'),
  )![1]!
  assert.throws(() => apiConfig({ GATEWAY_TOKENS: example }), /placeholder/)
  assert.throws(
    () => apiConfig({ GATEWAY_TOKENS: `${'k'.repeat(20)},change-me-please-0123` }),
    /placeholder/,
  )
})

test('a secret may come from a mounted file, not both ways', () => {
  const read = (path: string): string => (path === '/secrets/tokens' ? 'f'.repeat(20) : '')
  assert.equal(
    secret({ GATEWAY_TOKENS_FILE: '/secrets/tokens' }, 'GATEWAY_TOKENS', read),
    'f'.repeat(20),
  )
  assert.throws(
    () =>
      secret(
        { GATEWAY_TOKENS: 'x', GATEWAY_TOKENS_FILE: '/secrets/tokens' },
        'GATEWAY_TOKENS',
        read,
      ),
    /not both/,
  )
})

// --- the one guard of everything local-only --------------------------------------------------------------

test('SWARM_LOCAL is the one switch for everything local-only, and is refused on AWS', () => {
  assert.equal(localMode({}), false)
  assert.equal(localMode({ SWARM_LOCAL: 'true' }), true)
  assert.equal(onAws({}), false)
  // What Lambda and ECS set: any one of them, and the process is a deployment.
  assert.deepEqual(AWS_RUNTIME_VARS, [
    'AWS_LAMBDA_FUNCTION_NAME',
    'AWS_LAMBDA_RUNTIME_API',
    'AWS_EXECUTION_ENV',
    'ECS_CONTAINER_METADATA_URI',
    'ECS_CONTAINER_METADATA_URI_V4',
    'ECS_AGENT_URI',
  ])
  for (const runtime of AWS_RUNTIME_VARS) {
    assert.equal(onAws({ [runtime]: 'x' }), true, runtime)
    assert.throws(
      () => localMode({ SWARM_LOCAL: 'true', [runtime]: 'x' }),
      /refused on AWS/,
      runtime,
    )
    // And with it everything it guards: the platform cannot be read at all.
    assert.throws(() => platformConfig({ ...LOCAL, [runtime]: 'x' }), /refused on AWS/)
    assert.throws(
      () => apiConfig({ GATEWAY_AUTH: 'none', SWARM_LOCAL: 'true', [runtime]: 'x' }),
      /refused on AWS/,
    )
    // Not local: a deployment is read as one there.
    assert.equal(localMode({ [runtime]: 'x' }), false)
    assert.equal(platformConfig({ ...CLOUD, [runtime]: 'x' }).local, false)
  }
})

test('SWARM_LOCAL on AWS is refused before anything else is read (the gateway and the worker)', () => {
  // Nothing else is set: a missing token or key must not be what a deployment that copied
  // SWARM_LOCAL=true is told - the guard is judged first (the image's own CI check runs this).
  for (const runtime of AWS_RUNTIME_VARS) {
    const env = { SWARM_LOCAL: 'true', [runtime]: 'x' }
    assert.throws(() => gatewayConfig(env), /refused on AWS/, runtime)
    assert.throws(() => workerConfig(env), /refused on AWS/, runtime)
  }
})

test('no gateway auth only locally', () => {
  assert.throws(() => apiConfig({ GATEWAY_AUTH: 'none' }), /SWARM_LOCAL=true/)
  assert.throws(() => apiConfig({ GATEWAY_AUTH: 'none', SWARM_LOCAL: 'false' }), /SWARM_LOCAL=true/)
  assert.deepEqual(apiConfig({ GATEWAY_AUTH: 'none', SWARM_LOCAL: 'true' }).auth, { mode: 'none' })
})

test('DynamoDB Local and an SQS stand-in are local-only too; a deployment speaks https', () => {
  const local = platformConfig(LOCAL)
  assert.equal(local.local, true)
  assert.equal(local.dynamoEndpoint, 'http://127.0.0.1:8000')
  assert.equal(local.sqsEndpoint, 'http://127.0.0.1:9324')
  // Each endpoint override, without the switch: refused - whatever else is set.
  for (const name of ['DYNAMODB_ENDPOINT', 'SQS_ENDPOINT']) {
    assert.throws(
      () => platformConfig({ ...CLOUD, [name]: 'http://127.0.0.1:1' }),
      new RegExp(`${name}.*local try only`),
    )
    assert.throws(
      () => platformConfig({ ...CLOUD, [name]: 'https://attacker.example' }),
      /local try only/,
      'an https one too: it is the override that is local, not its scheme',
    )
    assert.throws(
      () => platformConfig({ ...CLOUD, SWARM_LOCAL: 'false', [name]: 'http://127.0.0.1:1' }),
      /local try only/,
    )
  }
  // A deployment's queues are https; a plain-http one is a mistake (or worse).
  assert.throws(
    () =>
      platformConfig({ ...CLOUD, SQS_QUEUE_TURNS_URL: 'http://sqs.eu-west-1.amazonaws.com/1/q' }),
    /SQS_QUEUE_TURNS_URL must be an https/,
  )
  assert.throws(
    () => platformConfig({ ...CLOUD, SQS_QUEUE_CONTROL_URL: 'https://u:p@sqs.example/1/q' }),
    /plain URL/,
  )
  assert.equal(platformConfig(CLOUD).dynamoEndpoint, undefined)
  assert.equal(platformConfig(CLOUD).sqsEndpoint, undefined)
})

test('the platform: the region, the table, the queues', () => {
  const p = platformConfig(CLOUD)
  assert.equal(p.region, 'eu-west-1')
  assert.equal(p.table, 'swarm')
  assert.deepEqual(p.queues, {
    turns: CLOUD.SQS_QUEUE_TURNS_URL,
    control: CLOUD.SQS_QUEUE_CONTROL_URL,
  })
  assert.equal(p.leaseTtlMs, 15_000)
  const { DYNAMODB_TABLE: _t, ...noTable } = CLOUD
  assert.equal(platformConfig(noTable).table, 'swarm', 'the default')
  assert.equal(platformConfig({ ...noTable, AWS_DEFAULT_REGION: 'x' }).region, 'eu-west-1')
  const { AWS_REGION: _r, ...noRegion } = CLOUD
  assert.throws(() => platformConfig(noRegion), /AWS_REGION is required/)
  assert.throws(() => platformConfig({ ...CLOUD, AWS_REGION: 'Europe' }), /AWS_REGION/)
  assert.throws(() => platformConfig({ ...CLOUD, DYNAMODB_TABLE: 'a b' }), /DYNAMODB_TABLE/)
  for (const name of ['SQS_QUEUE_TURNS_URL', 'SQS_QUEUE_CONTROL_URL']) {
    assert.throws(() => platformConfig({ ...CLOUD, [name]: '' }), new RegExp(`${name} is required`))
    assert.throws(() => platformConfig({ ...CLOUD, [name]: 'swarm-turns' }), /must be a URL/)
  }
})

test("session options: the Temporal swarm's names; an attempt is one delivery - one Lambda invocation at most there", () => {
  // A Lambda function says so itself; anything else is a container unless told.
  assert.equal(workerRuntime({}), 'container')
  assert.equal(workerRuntime({ AWS_LAMBDA_FUNCTION_NAME: 'swarm-turns' }), 'lambda')
  assert.equal(workerRuntime({ WORKER_RUNTIME: 'lambda' }), 'lambda')
  assert.throws(() => workerRuntime({ WORKER_RUNTIME: 'ec2' }), /WORKER_RUNTIME/)
  const lambda = sessionOptions({ WORKER_RUNTIME: 'lambda' })
  assert.equal(lambda.turnTimeoutMs, 840_000, 'under the 15 minutes of an invocation')
  assert.ok(TURN_TIMEOUT_MAX_MS.lambda < LAMBDA_MAX_MS)
  assert.throws(
    () => sessionOptions({ WORKER_RUNTIME: 'lambda', TURN_TIMEOUT_MS: '900000' }),
    /TURN_TIMEOUT_MS/,
  )
  // The Temporal swarm's default (30 minutes) is refused on Lambda, taken by a container.
  assert.throws(
    () => sessionOptions({ WORKER_RUNTIME: 'lambda', TURN_TIMEOUT_MS: '1800000' }),
    /TURN_TIMEOUT_MS/,
  )
  const container = sessionOptions({ WORKER_RUNTIME: 'container' })
  assert.equal(container.turnTimeoutMs, 1_740_000)
  assert.equal(
    sessionOptions({ WORKER_RUNTIME: 'container', TURN_TIMEOUT_MS: '1800000' }).turnTimeoutMs,
    1_800_000,
  )
  assert.throws(
    () => sessionOptions({ WORKER_RUNTIME: 'container', TURN_TIMEOUT_MS: '99999999' }),
    /TURN_TIMEOUT_MS/,
  )
  const o = sessionOptions({})
  assert.equal(o.idleTimeoutMs, 86_400_000)
  assert.equal(o.maxTurnAttempts, 5)
  assert.equal(o.heartbeatTimeoutMs, 15_000, 'the lease TTL')
  assert.equal(o.maxQueuedMessages, 50)
  assert.deepEqual(
    [
      o.subagentMaxPerRound,
      o.subagentMaxPerSession,
      o.pipelineMaxPerRound,
      o.pipelineMaxPerSession,
    ],
    [4, 50, 2, 20],
  )
  assert.equal(sessionOptions({ LEASE_TTL_MS: '5000' }).heartbeatTimeoutMs, 5000)
  assert.throws(() => sessionOptions({ TURN_MAX_ATTEMPTS: '0' }), /TURN_MAX_ATTEMPTS/)
})

test('the gateway and the worker: the port (PORT wins), retention, the creation limit, the polls, the slots', () => {
  const g = gatewayConfig({ ...CLOUD, ...TOKENS })
  assert.equal(g.port, 8080)
  assert.equal(g.retentionMs, 30 * 86_400_000)
  assert.equal(g.createPerMinute, 60)
  assert.deepEqual([g.ssePollMs, g.ssePollIdleMs], [500, 1000])
  assert.equal(gatewayConfig({ ...CLOUD, ...TOKENS, PORT: '9000', GATEWAY_PORT: '1' }).port, 9000)
  assert.equal(gatewayConfig({ ...CLOUD, ...TOKENS, SESSION_RETENTION_DAYS: '0' }).retentionMs, 0)
  assert.equal(
    gatewayConfig({ ...CLOUD, ...TOKENS, SESSION_CREATE_PER_MINUTE: '0' }).createPerMinute,
    0,
  )
  assert.throws(
    () => gatewayConfig({ ...CLOUD, ...TOKENS, SESSION_RETENTION_DAYS: '-1' }),
    /SESSION_RETENTION_DAYS/,
  )
  assert.throws(() => gatewayConfig({ ...CLOUD, ...TOKENS, SSE_POLL_MS: '1' }), /SSE_POLL_MS/)
  const w = workerConfig({ ...CLOUD, ...AGENT })
  assert.equal(w.maxConcurrentTurns, 10)
  assert.equal(w.controlConcurrency, 10, 'slots of their own')
  assert.equal(w.retryBaseMs, 2000)
  assert.deepEqual([w.waitSeconds, w.visibilitySeconds], [20, 60])
  assert.equal(w.shutdownGraceMs, 25_000)
  assert.throws(
    () => workerConfig({ ...CLOUD, ...AGENT, SQS_WAIT_SECONDS: '21' }),
    /SQS_WAIT_SECONDS/,
  )
  assert.throws(
    () => workerConfig({ ...CLOUD, ...AGENT, SQS_VISIBILITY_SECONDS: '50000' }),
    /SQS_VISIBILITY_SECONDS/,
  )
  assert.throws(() => workerConfig({ ...CLOUD }), /AGENT_API_KEY/)
})

test('the runtime: the lease, the events (an item holds 400 KB), the limiter, CHILD_ASK', () => {
  const r = runtimeConfig({})
  assert.equal(r.leaseTtlMs, 15_000)
  assert.equal(r.eventMaxBytes, 262_144)
  assert.equal(r.eventFlushMs, 500)
  assert.equal(r.childAsk, 'park')
  assert.equal(r.limiter, undefined)
  assert.ok(EVENT_HARD_MAX_BYTES < 400_000)
  assert.equal(
    runtimeConfig({ EVENT_MAX_BYTES: String(EVENT_HARD_MAX_BYTES) }).eventMaxBytes,
    350_000,
  )
  assert.throws(() => runtimeConfig({ EVENT_MAX_BYTES: '400000' }), /EVENT_MAX_BYTES/)
  assert.throws(() => platformConfig({ ...CLOUD, EVENT_MAX_BYTES: '400000' }), /EVENT_MAX_BYTES/)
  assert.throws(() => runtimeConfig({ CHILD_ASK: 'maybe' }), /CHILD_ASK/)
  assert.throws(() => limiterConfig({ LIMITER_CAPACITY: '5' }), /LIMITER_REFILL_PER_SECOND is not/)
  assert.deepEqual(limiterConfig({ LIMITER_REFILL_PER_SECOND: '2', LIMITER_SCOPE: 'model' }), {
    refillPerSecond: 2,
    capacity: 2,
    maxWaitMs: 60_000,
    scope: 'model',
  })
})

// --- secrets from Secrets Manager -----------------------------------------------------------------------

test('a secret named by <NAME>_SECRET_ID is read once at start and becomes <NAME>', async () => {
  const asked: string[] = []
  const store: Record<string, string> = {
    'swarm/gateway-tokens': `${'t'.repeat(24)}\n`,
    'arn:aws:secretsmanager:eu-west-1:123456789012:secret:swarm/agent-api-key-AbCdEf':
      'provider-key',
  }
  const fetchSecret = async (id: string): Promise<string | undefined> => {
    asked.push(id)
    return store[id]
  }
  const env = await resolveSecrets(
    {
      ...CLOUD,
      GATEWAY_TOKENS_SECRET_ID: 'swarm/gateway-tokens',
      AGENT_API_KEY_SECRET_ID:
        'arn:aws:secretsmanager:eu-west-1:123456789012:secret:swarm/agent-api-key-AbCdEf',
      // Not one of the names: never looked up, whatever it says.
      AWS_SECRET_ACCESS_KEY_SECRET_ID: 'x',
      DATABASE_URL_SECRET_ID: 'y',
    },
    fetchSecret,
    false,
  )
  assert.equal(env.GATEWAY_TOKENS, 't'.repeat(24), 'trimmed')
  assert.equal(env.AGENT_API_KEY, 'provider-key')
  assert.equal(asked.length, 2, 'only the names that may be secrets')
  assert.deepEqual(SECRET_NAMES, [
    'GATEWAY_TOKENS',
    'AGENT_API_KEY',
    'AGENT_DECISION_API_KEY',
    'MCP_SERVERS',
  ])
  assert.deepEqual(apiConfig(env).auth, { mode: 'bearer', tokens: ['t'.repeat(24)] })
  assert.equal(needsSecrets(CLOUD), false)
  assert.equal(needsSecrets({ MCP_SERVERS_SECRET_ID: 'x' }), true)
})

test('a secret id: one way to give a secret, a real id, a value that exists - and what failed is not quoted', async () => {
  const never = async (): Promise<string> => assert.fail('no call')
  await assert.rejects(
    resolveSecrets({ GATEWAY_TOKENS_SECRET_ID: 'a', GATEWAY_TOKENS: 'x'.repeat(20) }, never, false),
    /not two of them/,
  )
  await assert.rejects(
    resolveSecrets({ AGENT_API_KEY_SECRET_ID: 'a', AGENT_API_KEY_FILE: '/x' }, never, false),
    /not two of them/,
  )
  await assert.rejects(
    resolveSecrets({ GATEWAY_TOKENS_SECRET_ID: 'has space' }, never, false),
    /name or ARN/,
  )
  await assert.rejects(
    resolveSecrets({ GATEWAY_TOKENS_SECRET_ID: 'empty' }, async () => '  ', false),
    /has no value yet/,
  )
  await assert.rejects(
    resolveSecrets({ GATEWAY_TOKENS_SECRET_ID: 'none' }, async () => undefined, false),
    /has no value yet/,
  )
  const denied = Object.assign(
    new Error('User arn:aws:sts::123456789012:assumed-role/swarm-gateway/x is not authorized'),
    { name: 'AccessDeniedException' },
  )
  const err = await resolveSecrets(
    { GATEWAY_TOKENS_SECRET_ID: 'swarm/gateway-tokens' },
    async () => {
      throw denied
    },
    false,
  ).then(
    () => undefined,
    (e: unknown) => e as Error,
  )
  assert.ok(err instanceof ConfigError)
  assert.match(err.message, /GATEWAY_TOKENS_SECRET_ID.*AccessDeniedException/)
  assert.doesNotMatch(err.message, /arn:|123456789012/)
})

test('a local try calls no AWS service: a secret id is refused with SWARM_LOCAL', async () => {
  const never = async (): Promise<string> => assert.fail('no call to Secrets Manager')
  await assert.rejects(
    resolveSecrets({ SWARM_LOCAL: 'true', GATEWAY_TOKENS_SECRET_ID: 'x' }, never, true),
    /not with SWARM_LOCAL=true/,
  )
  // Through the process's own path: decided by SWARM_LOCAL, before any client is made.
  await assert.rejects(
    environment({ ...LOCAL, AGENT_API_KEY_SECRET_ID: 'swarm/agent-api-key' }),
    /not with SWARM_LOCAL=true/,
  )
  // And nothing is looked up (no client, no call) when no id is named.
  const env = { ...LOCAL, ...TOKENS }
  assert.equal(await environment(env), env)
})

test('the agent: a model object built here, on one of the installed providers', () => {
  const setup = agentSetupFromEnv(AGENT)
  assert.equal(typeof setup.config.model, 'object')
  assert.equal(typeof setup.modelOf('other'), 'object')
  assert.equal(setup.config.toolApproval?.mode, 'autopilot')
  assert.deepEqual(PROVIDERS, ['openai', 'anthropic', 'google', 'openai-compatible'])
  assert.throws(
    () => agentSetupFromEnv({ ...AGENT, AGENT_PROVIDER_TYPE: 'xai' }),
    /AGENT_PROVIDER_TYPE/,
  )
  assert.throws(
    () => agentSetupFromEnv({ ...AGENT, AGENT_BASE_URL: '' }),
    /AGENT_BASE_URL is required/,
  )
  assert.throws(() => agentSetupFromEnv({ ...AGENT, AGENT_API_KEY: '' }), /AGENT_API_KEY/)
  assert.throws(() => agentSetupFromEnv({ ...AGENT, AGENT_MODEL: '' }), /AGENT_MODEL is required/)
  for (const type of ['openai', 'anthropic', 'google']) {
    const s = agentSetupFromEnv({ AGENT_PROVIDER_TYPE: type, AGENT_API_KEY: 'k', AGENT_MODEL: 'm' })
    assert.equal(typeof s.config.model, 'object', type)
  }
})

test('MCP servers: HTTP and stdio, as in the Temporal swarm (a container can start a process; a Lambda function too, if the command is in its package)', () => {
  const setup = agentSetupFromEnv({
    ...AGENT,
    MCP_SERVERS: JSON.stringify({
      docs: { url: 'https://mcp.example/mcp', headers: { authorization: 'Bearer x' } },
      local: { command: 'node', args: ['server.js'], env: { A: '1' } },
    }),
  })
  assert.deepEqual(setup.config.mcpServers, {
    docs: { url: 'https://mcp.example/mcp', headers: { authorization: 'Bearer x' } },
    local: { command: 'node', args: ['server.js'], env: { A: '1' } },
  })
  assert.throws(
    () => agentSetupFromEnv({ ...AGENT, MCP_SERVERS: '{"x":{}}' }),
    /needs a "url" \(HTTP\) or a "command"/,
  )
  assert.throws(() => agentSetupFromEnv({ ...AGENT, MCP_SERVERS: '[1]' }), /MCP_SERVERS must be/)
  assert.throws(
    () => agentSetupFromEnv({ ...AGENT, MCP_SERVERS: '{"x":{"command":"a","args":"b"}}' }),
    /args must be/,
  )
})

test('SUBAGENTS and PIPELINES: checked against the worker as in examples/swarm', () => {
  const MCP = JSON.stringify({ docs: { url: 'https://mcp.example/mcp' } })
  const setup = agentSetupFromEnv({
    ...AGENT,
    MCP_SERVERS: MCP,
    SUBAGENTS: JSON.stringify({
      researcher: { description: 'Looks things up', tools: ['docs__search'], readOnly: true },
    }),
    PIPELINES: JSON.stringify({
      review: {
        description: 'Reviews a text',
        definition: {
          version: 1,
          name: 'review',
          entry: 'a',
          nodes: [{ id: 'a', instructions: 'A' }],
          edges: [],
        },
      },
    }),
  })
  assert.deepEqual(Object.keys(setup.subagents), ['researcher'])
  assert.deepEqual(Object.keys(setup.pipelines), ['review'])
  assert.throws(
    () =>
      agentSetupFromEnv({ ...AGENT, SUBAGENTS: '{"x":{"description":"d","tools":["nope__t"]}}' }),
    ConfigError,
  )
  assert.throws(
    () => agentSetupFromEnv({ ...AGENT, SUBAGENTS: '{"x":{"extra":1}}' }),
    /unknown field/,
  )
  assert.throws(
    () => agentSetupFromEnv({ ...AGENT, PIPELINES: '{"p":{"description":"d"}}' }),
    /definition/,
  )
})

test("a run's id is examples/swarm's: the same digest of the same parts", async () => {
  const expected = createHash('sha256').update('s1\n3\n2').digest('hex').slice(0, 32)
  assert.equal(await runIdOf('s1', 3, 2), `run-${expected}`)
})

test("a child's workflow id is what a message may carry - and nothing else is", () => {
  for (const id of [
    childWorkflowIdOf('s1', 'run-1', 'item_1'),
    pipelineWorkflowIdOf('s1', 'run-1', 'p'),
    pipelineNodeWorkflowIdOf(pipelineWorkflowIdOf('s1', 'run-1', 'p'), 'node', 2),
    graphWorkflowIdOf('s1', 3),
    pipelineNodeWorkflowIdOf(graphWorkflowIdOf('s1', 3), 'find', 1),
  ]) {
    assert.match(id, WORKFLOW_ID)
  }
  for (const bad of [
    'turn-s1-1',
    'graph-',
    'graph-s1/x',
    'subagent-',
    'subagent-s1/../x',
    'pipeline-s1 x',
    '',
  ]) {
    assert.doesNotMatch(bad, WORKFLOW_ID)
  }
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
