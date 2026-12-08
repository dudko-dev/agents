// Every role's configuration from the environment (src/config.ts, src/agent-config.ts,
// src/env.ts), the local-only switches, and the ids this platform adds (src/ids.ts).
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
  gatewayConfig,
  limiterConfig,
  localMode,
  platformConfig,
  runtimeConfig,
  sessionOptions,
  TOKEN_MIN_CHARS,
  TURN_TIMEOUT_MAX_MS,
  workerConfig,
} from '../src/config.ts'
import { ConfigError, secret } from '../src/env.ts'
import { runIdOf, WORKFLOW_ID } from '../src/ids.ts'
import { MAX_DISPATCH_DEADLINE_MS, taskIdOf } from '../src/tasks.ts'

const AGENT = {
  AGENT_PROVIDER_TYPE: 'openai-compatible',
  AGENT_BASE_URL: 'http://127.0.0.1:1/v1',
  AGENT_API_KEY: 'not-a-real-key',
  AGENT_MODEL: 'm',
}

const TOKENS = { GATEWAY_TOKENS: 'k'.repeat(24) }

// A deployment's platform variables.
const CLOUD = {
  GOOGLE_CLOUD_PROJECT: 'my-project-123',
  CLOUD_TASKS_LOCATION: 'europe-west1',
  WORKER_URL: 'https://swarm-worker-abc-ew.a.run.app',
  TASKS_SERVICE_ACCOUNT: 'swarm-tasks@my-project-123.iam.gserviceaccount.com',
}

// A local try's.
const LOCAL = {
  SWARM_LOCAL: 'true',
  GOOGLE_CLOUD_PROJECT: 'demo-swarm-gcp',
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:8085',
  CLOUD_TASKS_LOCATION: 'europe-west1',
  WORKER_URL: 'http://127.0.0.1:8081',
  CLOUD_TASKS_ENDPOINT: 'http://127.0.0.1:8123',
  WORKER_AUTH: 'local-secret',
  WORKER_LOCAL_SECRET: 's'.repeat(24),
}

test('the API: bearer by default, tokens required and long enough, the rest bounded', () => {
  assert.throws(() => apiConfig({}), /GATEWAY_TOKENS \(or GATEWAY_TOKENS_FILE\) is required/)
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

test('a secret may come from a mounted file (Secret Manager as a volume), not both ways', () => {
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

test('SWARM_LOCAL is the one switch for everything local-only, and is refused on Google Cloud', () => {
  assert.equal(localMode({}), false)
  assert.equal(localMode({ SWARM_LOCAL: 'true' }), true)
  for (const runtime of ['K_SERVICE', 'K_REVISION', 'FUNCTION_TARGET', 'GAE_SERVICE']) {
    assert.throws(
      () => localMode({ SWARM_LOCAL: 'true', [runtime]: 'x' }),
      /refused on Google Cloud/,
      runtime,
    )
    // And with it everything it guards: the platform cannot be read at all.
    assert.throws(() => platformConfig({ ...LOCAL, [runtime]: 'x' }), /refused on Google Cloud/)
    assert.throws(
      () => apiConfig({ GATEWAY_AUTH: 'none', SWARM_LOCAL: 'true', [runtime]: 'x' }),
      /refused on Google Cloud/,
    )
  }
})

test('no gateway auth only locally', () => {
  assert.throws(() => apiConfig({ GATEWAY_AUTH: 'none' }), /SWARM_LOCAL=true/)
  assert.throws(() => apiConfig({ GATEWAY_AUTH: 'none', SWARM_LOCAL: 'false' }), /SWARM_LOCAL=true/)
  assert.deepEqual(apiConfig({ GATEWAY_AUTH: 'none', SWARM_LOCAL: 'true' }).auth, { mode: 'none' })
})

test('the worker auth: OIDC by default (the service account and the audience); a shared secret only locally', () => {
  const cloud = platformConfig(CLOUD)
  assert.deepEqual(cloud.tasks.auth, {
    mode: 'oidc',
    serviceAccountEmail: CLOUD.TASKS_SERVICE_ACCOUNT,
    audience: CLOUD.WORKER_URL,
  })
  assert.equal(cloud.local, false)
  assert.equal(
    (
      platformConfig({ ...CLOUD, WORKER_OIDC_AUDIENCE: 'https://aud' }).tasks.auth as {
        audience: string
      }
    ).audience,
    'https://aud',
  )
  assert.throws(
    () => platformConfig({ ...CLOUD, TASKS_SERVICE_ACCOUNT: '' }),
    /TASKS_SERVICE_ACCOUNT is required/,
  )
  assert.throws(
    () => platformConfig({ ...CLOUD, TASKS_SERVICE_ACCOUNT: 'me@gmail.com' }),
    /TASKS_SERVICE_ACCOUNT/,
  )
  // The shared secret: refused without the local switch - whatever else is set.
  const secretMode = { WORKER_AUTH: 'local-secret', WORKER_LOCAL_SECRET: 's'.repeat(24) }
  assert.throws(
    () => platformConfig({ ...CLOUD, ...secretMode }),
    /local try only: set SWARM_LOCAL=true/,
  )
  assert.throws(
    () =>
      platformConfig({ ...CLOUD, ...secretMode, SWARM_LOCAL: 'true', K_SERVICE: 'swarm-worker' }),
    /refused on Google Cloud/,
  )
  assert.deepEqual(platformConfig(LOCAL).tasks.auth, {
    mode: 'local-secret',
    secret: 's'.repeat(24),
  })
  assert.throws(
    () => platformConfig({ ...LOCAL, WORKER_LOCAL_SECRET: 'short' }),
    /WORKER_LOCAL_SECRET/,
  )
  assert.throws(() => platformConfig({ ...LOCAL, WORKER_LOCAL_SECRET: '' }), /WORKER_LOCAL_SECRET/)
  assert.throws(
    () => platformConfig({ ...LOCAL, WORKER_LOCAL_SECRET: 'change-me-a-long-random-local-secret' }),
    /WORKER_LOCAL_SECRET/,
  )
  assert.throws(() => platformConfig({ ...CLOUD, WORKER_AUTH: 'none' }), /WORKER_AUTH must be/)
})

test('the emulator and a Cloud Tasks stand-in are local-only too; a deployment speaks https', () => {
  assert.throws(
    () => platformConfig({ ...CLOUD, FIRESTORE_EMULATOR_HOST: '127.0.0.1:8085' }),
    /FIRESTORE_EMULATOR_HOST is set/,
  )
  assert.throws(
    () => platformConfig({ ...CLOUD, CLOUD_TASKS_ENDPOINT: 'https://tasks.example' }),
    /CLOUD_TASKS_ENDPOINT .* local try only/,
  )
  assert.throws(
    () => platformConfig({ ...CLOUD, WORKER_URL: 'http://worker' }),
    /WORKER_URL must be an https/,
  )
  assert.throws(() => platformConfig({ ...CLOUD, WORKER_URL: 'https://u:p@worker' }), /plain URL/)
  assert.throws(() => platformConfig({ ...CLOUD, WORKER_URL: 'nope' }), /WORKER_URL must be a URL/)
  assert.throws(() => platformConfig({ ...CLOUD, WORKER_URL: undefined }), /WORKER_URL is required/)
  const local = platformConfig(LOCAL)
  assert.equal(local.local, true)
  assert.equal(local.tasks.endpoint, 'http://127.0.0.1:8123')
  assert.equal(local.tasks.workerUrl, 'http://127.0.0.1:8081')
})

test('the platform: the project, the database, the prefix, the queues', () => {
  const p = platformConfig({ ...CLOUD, FIRESTORE_DATABASE: 'swarm', FIRESTORE_PREFIX: 'prod_a' })
  assert.equal(p.projectId, 'my-project-123')
  assert.equal(p.databaseId, 'swarm')
  assert.equal(p.prefix, 'prod_a')
  assert.deepEqual(p.tasks.queues, { turns: 'swarm-turns', control: 'swarm-control' })
  assert.equal(platformConfig(CLOUD).databaseId, undefined, 'the default database')
  assert.equal(platformConfig({ ...CLOUD, FIRESTORE_DATABASE: '(default)' }).databaseId, undefined)
  assert.equal(platformConfig(CLOUD).prefix, 'swarm')
  assert.throws(
    () => platformConfig({ ...CLOUD, GOOGLE_CLOUD_PROJECT: '' }),
    /GOOGLE_CLOUD_PROJECT is required/,
  )
  assert.throws(() => platformConfig({ ...CLOUD, FIRESTORE_PREFIX: 'a/b' }), /FIRESTORE_PREFIX/)
  assert.throws(() => platformConfig({ ...CLOUD, FIRESTORE_DATABASE: 'A/B' }), /FIRESTORE_DATABASE/)
  assert.throws(
    () => platformConfig({ ...CLOUD, CLOUD_TASKS_LOCATION: '' }),
    /CLOUD_TASKS_LOCATION is required/,
  )
  assert.throws(
    () => platformConfig({ ...CLOUD, CLOUD_TASKS_QUEUE_TURNS: 'a/b' }),
    /CLOUD_TASKS_QUEUE_TURNS/,
  )
  assert.equal(
    platformConfig({ ...CLOUD, CLOUD_TASKS_QUEUE_CONTROL: 'ctl' }).tasks.queues.control,
    'ctl',
  )
})

test("session options: the Temporal swarm's names; an attempt is one Cloud Tasks delivery (under 30 minutes)", () => {
  const s = sessionOptions({})
  assert.equal(s.idleTimeoutMs, 86_400_000)
  assert.equal(s.turnTimeoutMs, TURN_TIMEOUT_MAX_MS)
  assert.ok(TURN_TIMEOUT_MAX_MS < MAX_DISPATCH_DEADLINE_MS)
  assert.equal(s.heartbeatTimeoutMs, 15_000, 'the lease TTL plays its part')
  assert.equal(s.maxTurnAttempts, 5)
  assert.equal(sessionOptions({ LEASE_TTL_MS: '5000' }).heartbeatTimeoutMs, 5000)
  // The Temporal swarm's default (30 minutes) is over what one delivery may take here.
  assert.throws(() => sessionOptions({ TURN_TIMEOUT_MS: '1800000' }), /TURN_TIMEOUT_MS must be/)
  assert.throws(() => sessionOptions({ TURN_MAX_ATTEMPTS: '0' }), /TURN_MAX_ATTEMPTS/)
  // The task's deadline leaves the attempt time to give its run up first.
  assert.equal(
    platformConfig({ ...CLOUD, TURN_TIMEOUT_MS: '60000' }).tasks.attemptDeadlineMs,
    120_000,
  )
  assert.equal(platformConfig(CLOUD).tasks.attemptDeadlineMs, MAX_DISPATCH_DEADLINE_MS)
})

test('the gateway and the worker: ports (Cloud Run sets PORT), retention, the creation limit', () => {
  const g = gatewayConfig({ ...CLOUD, ...TOKENS })
  assert.equal(g.port, 8080)
  assert.equal(g.retentionMs, 30 * 86_400_000)
  assert.equal(g.createPerMinute, 60)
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
  const w = workerConfig({ ...CLOUD, ...AGENT })
  assert.equal(w.port, 8081)
  assert.equal(w.maxConcurrentTurns, 10)
  assert.equal(workerConfig({ ...CLOUD, ...AGENT, PORT: '8080' }).port, 8080)
  assert.throws(() => workerConfig({ ...CLOUD }), /AGENT_API_KEY/)
})

test('the runtime: the lease, the events (a document holds 1 MiB), the limiter, CHILD_ASK', () => {
  const r = runtimeConfig({})
  assert.equal(r.leaseTtlMs, 15_000)
  assert.equal(r.eventMaxBytes, 262_144)
  assert.equal(r.eventFlushMs, 500)
  assert.equal(r.childAsk, 'park')
  assert.equal(r.limiter, undefined)
  assert.throws(() => runtimeConfig({ EVENT_MAX_BYTES: '2000000' }), /EVENT_MAX_BYTES/)
  assert.throws(() => runtimeConfig({ CHILD_ASK: 'maybe' }), /CHILD_ASK/)
  assert.throws(() => limiterConfig({ LIMITER_CAPACITY: '5' }), /LIMITER_REFILL_PER_SECOND is not/)
  assert.deepEqual(limiterConfig({ LIMITER_REFILL_PER_SECOND: '2', LIMITER_SCOPE: 'model' }), {
    refillPerSecond: 2,
    capacity: 2,
    maxWaitMs: 60_000,
    scope: 'model',
  })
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

test('MCP servers: HTTP and stdio, as in the Temporal swarm (a container can start a process)', () => {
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

test('task ids are valid for Cloud Tasks whatever the name, one per name, with no common prefix', async () => {
  const session = 'a'.repeat(64)
  const sub = childWorkflowIdOf(session, 'run-' + 'f'.repeat(32), 'i'.repeat(64))
  const node = pipelineNodeWorkflowIdOf(
    pipelineWorkflowIdOf(session, 'run-x', 'item'),
    'n'.repeat(64),
    999,
  )
  const ids = await Promise.all(
    [
      `turn-${session}-1-0`,
      `turn-${session}-1-1`,
      `child-${sub}-0`,
      `child-${node}-0`,
      `timer-${session}-1-1`,
    ].map(taskIdOf),
  )
  for (const id of ids) assert.match(id, /^[a-f0-9]{64}$/)
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(await taskIdOf('x'), await taskIdOf('x'))
  // What a task's body may name as a child: the shapes swarm-shared makes, nothing with a slash.
  assert.match(sub, WORKFLOW_ID)
  assert.match(node, WORKFLOW_ID)
  assert.match(graphWorkflowIdOf(session, 3), WORKFLOW_ID)
  assert.match(`${graphWorkflowIdOf(session, 3)}.find.1`, WORKFLOW_ID)
  for (const bad of [
    'turn-x',
    'graph-',
    'graph-a/b',
    'subagent-a/b',
    'pipeline-',
    '../x',
    'subagent-a b',
  ]) {
    assert.doesNotMatch(bad, WORKFLOW_ID, bad)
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
