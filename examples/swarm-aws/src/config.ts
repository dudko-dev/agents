// Every role's configuration from the environment (a Lambda function's variables, an ECS task
// definition's `environment` and `secrets`, a local `.env`), under examples/swarm's variable names
// wherever the meaning is the same. The README lists each variable, and which of the Temporal
// swarm's have no meaning here. A secret that Secrets Manager holds is read before any of this
// (secrets.ts: `<NAME>_SECRET_ID`), so here it is a value like any other.
import {
  isLogLevel,
  type GatewayAuth,
  type IApiConfig,
  type ISessionOptions,
  type LogLevel,
} from 'swarm-shared'
import { agentSetupFromEnv, type IAgentSetup } from './agent-config.ts'
import { CHILD_ASKS, type ChildAsk } from './child-ask.ts'
import { DEFAULT_TABLE, TABLE_PATTERN } from './dynamo.ts'
import { ConfigError, bool, int, num, oneOf, secret, str, type Env } from './env.ts'
import type { ILimiterConfig, LimiterScope } from './limiter.ts'
import type { QueueName } from './queue.ts'
import { EVENT_HARD_MAX_BYTES } from './store.ts'

// The shortest token the gateway accepts: a guessable one is no lock.
export const TOKEN_MIN_CHARS = 16
// The placeholders of .env.example and the docs: copied as they are, they are no lock either.
const PLACEHOLDER = /^(change-?me|replace-?me|your-|example|placeholder|xxx)/i

export const logLevelOf = (env: Env): LogLevel => {
  const v = str(env, 'LOG_LEVEL') ?? 'info'
  if (!isLogLevel(v)) {
    throw new ConfigError(`LOG_LEVEL must be debug | info | warn | error, got: ${v}`)
  }
  return v
}

// --- local or AWS -----------------------------------------------------------------------------------

// What Lambda and ECS (Fargate and EC2) set in a function's or a task's environment: the process
// runs on AWS.
export const AWS_RUNTIME_VARS = [
  'AWS_LAMBDA_FUNCTION_NAME',
  'AWS_LAMBDA_RUNTIME_API',
  'AWS_EXECUTION_ENV',
  'ECS_CONTAINER_METADATA_URI',
  'ECS_CONTAINER_METADATA_URI_V4',
  'ECS_AGENT_URI',
]

export const onAws = (env: Env): boolean =>
  AWS_RUNTIME_VARS.some((name) => str(env, name) !== undefined)

// SWARM_LOCAL=true: the ONE switch for everything that is for a local try only - DynamoDB Local
// (DYNAMODB_ENDPOINT), a stand-in for SQS (SQS_ENDPOINT), a gateway without auth
// (GATEWAY_AUTH=none). Refused on AWS, whatever else is set: none of them may reach a deployment
// by a copied variable.
export const localMode = (env: Env): boolean => {
  const local = bool(env, 'SWARM_LOCAL', false)
  if (local && onAws(env)) {
    throw new ConfigError(
      'SWARM_LOCAL=true is for a local try only: it is refused on AWS (Lambda, ECS)',
    )
  }
  return local
}

const localOnly = (env: Env, local: boolean, what: string): void => {
  if (!local) {
    throw new ConfigError(
      `${what} is for a local try only: set SWARM_LOCAL=true as well (never on a deployment)`,
    )
  }
}

// --- the API ----------------------------------------------------------------------------------------

export const gatewayAuth = (env: Env): GatewayAuth => {
  const mode = oneOf(env, 'GATEWAY_AUTH', ['bearer', 'none'] as const, 'bearer')
  if (mode === 'none') {
    localOnly(env, localMode(env), 'GATEWAY_AUTH=none (no auth)')
    return { mode }
  }
  const tokens = (secret(env, 'GATEWAY_TOKENS') ?? '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
  if (tokens.length === 0) {
    throw new ConfigError(
      'GATEWAY_TOKENS (or GATEWAY_TOKENS_SECRET_ID / GATEWAY_TOKENS_FILE) is required: one or more bearer tokens, comma separated, from Secrets Manager (GATEWAY_TOKENS_SECRET_ID; GATEWAY_AUTH=none turns auth off, for a local try only)',
    )
  }
  if (tokens.some((t) => t.length < TOKEN_MIN_CHARS)) {
    throw new ConfigError(
      `every GATEWAY_TOKENS entry must be at least ${TOKEN_MIN_CHARS} characters`,
    )
  }
  if (tokens.some((t) => PLACEHOLDER.test(t))) {
    throw new ConfigError(
      'a GATEWAY_TOKENS entry is a placeholder (as in .env.example): use a long random token',
    )
  }
  return { mode, tokens }
}

const list = (env: Env, name: string): string[] =>
  (str(env, name) ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

// swarm-shared's IApiConfig. SSE_MAX_CONNECTIONS counts the open streams of ONE gateway instance
// (as in examples/swarm): keep it at or under the service's request concurrency.
export const apiConfig = (env: Env): IApiConfig => ({
  auth: gatewayAuth(env),
  corsOrigins: list(env, 'CORS_ORIGINS'),
  maxBodyBytes: int(env, 'GATEWAY_MAX_BODY_BYTES', 65_536, { min: 1024, max: 16_777_216 }),
  messageMaxChars: int(env, 'MESSAGE_MAX_CHARS', 32_000, { min: 1 }),
  // The page-context keys a message may carry (swarm-shared's `contextKeys`): none = ignored.
  contextKeys: list(env, 'CONTEXT_KEYS'),
  sse: {
    maxConnections: int(env, 'SSE_MAX_CONNECTIONS', 200, { min: 1 }),
    keepAliveMs: int(env, 'SSE_KEEPALIVE_MS', 15_000, { min: 1000 }),
    batch: int(env, 'SSE_BATCH', 500, { min: 1, max: 5000 }),
  },
})

// The lease TTL is what a Temporal activity's heartbeat timeout was: how long an attempt that
// stopped answering keeps the run before another may take it.
export const leaseTtlMs = (env: Env): number =>
  int(env, 'LEASE_TTL_MS', 15_000, { min: 1000, max: 2_147_483_647 })

// How the workers run (the whole deployment's, so the gateway knows it too): Lambda functions fed
// by the queues, or containers that poll them. It decides how long one attempt may be.
export type WorkerRuntime = 'lambda' | 'container'
export const WORKER_RUNTIMES = ['lambda', 'container'] as const

export const workerRuntime = (env: Env): WorkerRuntime =>
  oneOf(
    env,
    'WORKER_RUNTIME',
    WORKER_RUNTIMES,
    str(env, 'AWS_LAMBDA_FUNCTION_NAME') !== undefined ? 'lambda' : 'container',
  )

// One attempt of a turn is one delivery of its message. On Lambda that is one invocation: at most
// 15 minutes, less the time the attempt needs to give its run up cleanly when its own timer fires
// first. A container has no such wall (it extends its message's visibility while it works): the
// cap there only keeps one attempt from holding a worker's slot for ever.
export const LAMBDA_MAX_MS = 900_000
export const ATTEMPT_MARGIN_MS = 60_000
export const TURN_TIMEOUT_MAX_MS: Record<WorkerRuntime, number> = {
  lambda: LAMBDA_MAX_MS - ATTEMPT_MARGIN_MS,
  container: 4 * 3_600_000,
}
export const TURN_TIMEOUT_DEFAULT_MS: Record<WorkerRuntime, number> = {
  lambda: LAMBDA_MAX_MS - ATTEMPT_MARGIN_MS,
  container: 1_740_000,
}

// SESSION_MODE: 'orchestrator' or 'auto' as a session option; 'plan' (the default) adds nothing.
const sessionModeOf = (env: Env): { mode?: 'orchestrator' | 'auto' } => {
  const mode = oneOf(env, 'SESSION_MODE', ['plan', 'orchestrator', 'auto'] as const, 'plan')
  return mode === 'plan' ? {} : { mode }
}

// Fixed when a session starts (its item keeps them), so a running session never depends on a
// later deploy's variables.
export const sessionOptions = (env: Env): ISessionOptions => {
  const runtime = workerRuntime(env)
  return {
    idleTimeoutMs: int(env, 'SESSION_IDLE_TIMEOUT_MS', 86_400_000),
    // One attempt of a turn. A longer turn is not lost: the attempt gives the run up at this
    // limit, the message comes back and the next attempt resumes from the journal (each one
    // counts against TURN_MAX_ATTEMPTS).
    turnTimeoutMs: int(env, 'TURN_TIMEOUT_MS', TURN_TIMEOUT_DEFAULT_MS[runtime], {
      min: 1000,
      max: TURN_TIMEOUT_MAX_MS[runtime],
    }),
    // No heartbeat timeout here: the lease's TTL plays its part (LEASE_TTL_MS).
    heartbeatTimeoutMs: leaseTtlMs(env),
    maxTurnAttempts: int(env, 'TURN_MAX_ATTEMPTS', 5, { min: 1, max: 100 }),
    // No continue-as-new on this platform (the state is stored, not replayed): not read.
    maxTurnsPerRun: 100,
    historyMaxChars: int(env, 'SESSION_HISTORY_MAX_CHARS', 200_000, { min: 1000 }),
    maxQueuedMessages: int(env, 'SESSION_MAX_QUEUED_MESSAGES', 50, { min: 1, max: 1000 }),
    subagentMaxPerRound: int(env, 'SUBAGENT_MAX_PER_ROUND', 4, { min: 1, max: 64 }),
    subagentMaxPerSession: int(env, 'SUBAGENT_MAX_PER_SESSION', 50, { min: 0, max: 10_000 }),
    pipelineMaxPerRound: int(env, 'PIPELINE_MAX_PER_ROUND', 2, { min: 1, max: 64 }),
    pipelineMaxPerSession: int(env, 'PIPELINE_MAX_PER_SESSION', 20, { min: 0, max: 10_000 }),
    // SESSION_MODE=orchestrator: every turn runs as a graph of agents (README, "Orchestrator
    // mode"); auto: each turn asks first; 'plan' (the default) leaves `mode` out.
    ...sessionModeOf(env),
  }
}

export const limiterConfig = (env: Env): ILimiterConfig | undefined => {
  if (str(env, 'LIMITER_REFILL_PER_SECOND') === undefined) {
    for (const name of ['LIMITER_CAPACITY', 'LIMITER_MAX_WAIT_MS', 'LIMITER_SCOPE']) {
      if (str(env, name) !== undefined) {
        throw new ConfigError(
          `${name} is set but LIMITER_REFILL_PER_SECOND is not - the limiter is off`,
        )
      }
    }
    return undefined
  }
  const refillPerSecond = num(env, 'LIMITER_REFILL_PER_SECOND', { min: 0.001, max: 1_000_000 })
  const capacity =
    str(env, 'LIMITER_CAPACITY') === undefined
      ? Math.max(1, refillPerSecond)
      : num(env, 'LIMITER_CAPACITY', { min: 1, max: 1_000_000 })
  return {
    refillPerSecond,
    capacity,
    maxWaitMs: int(env, 'LIMITER_MAX_WAIT_MS', 60_000),
    scope: oneOf<LimiterScope>(env, 'LIMITER_SCOPE', ['global', 'model'], 'global'),
  }
}

// --- the platform: DynamoDB and SQS (both roles) ----------------------------------------------------

export interface IPlatformConfig {
  local: boolean
  region: string
  table: string
  // DynamoDB's address (local only: DynamoDB Local).
  dynamoEndpoint?: string
  // The queues' URLs.
  queues: Record<QueueName, string>
  // SQS's address (local only: a stand-in).
  sqsEndpoint?: string
  workerRuntime: WorkerRuntime
  leaseTtlMs: number
  eventMaxBytes: number
  logLevel: LogLevel
}

const REGION = /^[a-z]{2}(-[a-z]+)+-[0-9]+$/

const urlOf = (env: Env, name: string, local: boolean): string => {
  const raw = str(env, name)
  if (!raw) {
    throw new ConfigError(`${name} is required`)
  }
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new ConfigError(`${name} must be a URL`)
  }
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw new ConfigError(`${name} must be an https:// URL`)
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new ConfigError(`${name} must be a plain URL (no credentials, query or fragment)`)
  }
  return raw.replace(/\/+$/, '')
}

// A local stand-in's address: only with SWARM_LOCAL (which AWS refuses).
const localEndpoint = (
  env: Env,
  name: string,
  local: boolean,
  what: string,
): string | undefined => {
  if (str(env, name) === undefined) return undefined
  localOnly(env, local, `${name} (${what})`)
  return urlOf(env, name, true)
}

export const eventMaxBytes = (env: Env): number =>
  int(env, 'EVENT_MAX_BYTES', 262_144, { min: 1024, max: EVENT_HARD_MAX_BYTES })

export const platformConfig = (env: Env): IPlatformConfig => {
  const local = localMode(env)
  const region = str(env, 'AWS_REGION') ?? str(env, 'AWS_DEFAULT_REGION')
  if (!region || !REGION.test(region)) {
    throw new ConfigError('AWS_REGION is required: the region of the table and the queues')
  }
  const table = str(env, 'DYNAMODB_TABLE') ?? DEFAULT_TABLE
  if (!TABLE_PATTERN.test(table)) {
    throw new ConfigError(`DYNAMODB_TABLE must match ${TABLE_PATTERN}`)
  }
  const dynamoEndpoint = localEndpoint(env, 'DYNAMODB_ENDPOINT', local, 'DynamoDB Local')
  const sqsEndpoint = localEndpoint(env, 'SQS_ENDPOINT', local, 'a stand-in for SQS')
  return {
    local,
    region,
    table,
    ...(dynamoEndpoint ? { dynamoEndpoint } : {}),
    queues: {
      turns: urlOf(env, 'SQS_QUEUE_TURNS_URL', local),
      control: urlOf(env, 'SQS_QUEUE_CONTROL_URL', local),
    },
    ...(sqsEndpoint ? { sqsEndpoint } : {}),
    workerRuntime: workerRuntime(env),
    leaseTtlMs: leaseTtlMs(env),
    eventMaxBytes: eventMaxBytes(env),
    logLevel: logLevelOf(env),
  }
}

// A container is told its port in PORT (ECS: the task definition); GATEWAY_PORT is for a local run.
const portOf = (env: Env, name: string, fallback: number): number =>
  str(env, 'PORT') !== undefined
    ? int(env, 'PORT', fallback, { max: 65535 })
    : int(env, name, fallback, { max: 65535 })

// --- the gateway ------------------------------------------------------------------------------------

export interface IGatewayConfig extends IApiConfig {
  host: string
  port: number
  session: ISessionOptions
  // How long an ended session's documents are kept (fixed when the session starts; 0: for good).
  retentionMs: number
  // Sessions the whole deployment may start in a minute (0: no limit).
  createPerMinute: number
  // The event streams' poll of the log: how often while a stream moves, and while it is quiet.
  ssePollMs: number
  ssePollIdleMs: number
  platform: IPlatformConfig
  logLevel: LogLevel
}

export const retentionMs = (env: Env): number =>
  int(env, 'SESSION_RETENTION_DAYS', 30, { min: 0, max: 3650 }) * 86_400_000

// The local-only switch is judged FIRST, in both roles: on AWS it is refused whatever else is (or
// is not) set, so a deployment that copied SWARM_LOCAL=true is told that - not about a missing
// token or key.
export const gatewayConfig = (env: Env): IGatewayConfig => {
  localMode(env)
  return gatewayConfigOf(env)
}

const gatewayConfigOf = (env: Env): IGatewayConfig => ({
  ...apiConfig(env),
  host: str(env, 'GATEWAY_HOST') ?? '0.0.0.0',
  port: portOf(env, 'GATEWAY_PORT', 8080),
  session: sessionOptions(env),
  retentionMs: retentionMs(env),
  createPerMinute: int(env, 'SESSION_CREATE_PER_MINUTE', 60, { min: 0, max: 100_000 }),
  ssePollMs: int(env, 'SSE_POLL_MS', 500, { min: 50, max: 60_000 }),
  ssePollIdleMs: int(env, 'SSE_POLL_IDLE_MS', 1000, { min: 50, max: 60_000 }),
  platform: platformConfig(env),
  logLevel: logLevelOf(env),
})

// --- the worker -------------------------------------------------------------------------------------

// What an attempt needs beside the agent: the lease, the events, the limiter, CHILD_ASK.
export interface IRuntimeConfig {
  leaseTtlMs: number
  // One stored event's cap (a DynamoDB item holds 400 KB).
  eventMaxBytes: number
  // How long an attempt buffers its run's events before one write sends them (a transaction per
  // flush; a batch renews the run's lease too, at most every third of its TTL).
  eventFlushMs: number
  limiter?: ILimiterConfig
  childAsk: ChildAsk
  logLevel: LogLevel
}

export const runtimeConfig = (env: Env): IRuntimeConfig => {
  const limiter = limiterConfig(env)
  return {
    leaseTtlMs: leaseTtlMs(env),
    eventMaxBytes: eventMaxBytes(env),
    eventFlushMs: int(env, 'EVENT_FLUSH_MS', 500, { min: 10, max: 10_000 }),
    ...(limiter ? { limiter } : {}),
    childAsk: oneOf(env, 'CHILD_ASK', CHILD_ASKS, 'park'),
    logLevel: logLevelOf(env),
  }
}

export interface IWorkerConfig {
  // A container: attempts one process runs at once (a Lambda instance runs one; its event source
  // mapping's maximum concurrency is the cap there).
  maxConcurrentTurns: number
  // A container: control messages (pipeline steps, timers, the sweep) one process runs at once -
  // slots of their own, never taken by attempts.
  controlConcurrency: number
  // How long a worker told to stop waits for its attempts to give their runs up.
  shutdownGraceMs: number
  // The first backoff of a failed attempt (it doubles with each attempt of the phase).
  retryBaseMs: number
  // A container's long poll, and how long a message it took stays hidden from other consumers
  // (extended while the attempt works; what a worker that DIED leaves before the message comes
  // back).
  waitSeconds: number
  visibilitySeconds: number
  runtime: IRuntimeConfig
  setup: IAgentSetup
  platform: IPlatformConfig
  logLevel: LogLevel
}

export const workerConfig = (env: Env): IWorkerConfig => {
  localMode(env)
  return workerConfigOf(env)
}

const workerConfigOf = (env: Env): IWorkerConfig => ({
  maxConcurrentTurns: int(env, 'WORKER_MAX_CONCURRENT_TURNS', 10, { min: 1, max: 1000 }),
  controlConcurrency: int(env, 'WORKER_CONTROL_CONCURRENCY', 10, { min: 1, max: 1000 }),
  // ECS gives a task 30 seconds after SIGTERM by default (`stopTimeout`, up to 120).
  shutdownGraceMs: int(env, 'WORKER_SHUTDOWN_GRACE_MS', 25_000, { max: 600_000 }),
  retryBaseMs: int(env, 'WORKER_RETRY_BASE_MS', 2000, { min: 10, max: 300_000 }),
  waitSeconds: int(env, 'SQS_WAIT_SECONDS', 20, { min: 0, max: 20 }),
  visibilitySeconds: int(env, 'SQS_VISIBILITY_SECONDS', 60, { min: 1, max: 43_200 }),
  runtime: runtimeConfig(env),
  setup: agentSetupFromEnv(env),
  platform: platformConfig(env),
  logLevel: logLevelOf(env),
})
