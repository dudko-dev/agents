// Every role's configuration from the environment (Cloud Run's `env` and its Secret Manager
// references, a Firebase function's params, a local `.env`), under examples/swarm's variable
// names wherever the meaning is the same. The README lists each variable, and which of the
// Temporal swarm's have no meaning here.
import {
  isLogLevel,
  type GatewayAuth,
  type IApiConfig,
  type ISessionOptions,
  type LogLevel,
} from 'swarm-shared'
import { agentSetupFromEnv, type IAgentSetup } from './agent-config.ts'
import { CHILD_ASKS, type ChildAsk } from './child-ask.ts'
import { ConfigError, bool, int, num, oneOf, secret, str, type Env } from './env.ts'
import { DEFAULT_PREFIX, PREFIX_PATTERN } from './firestore.ts'
import type { ILimiterConfig, LimiterScope } from './limiter.ts'
import type { TaskAuth } from './task-auth.ts'
import { MAX_DISPATCH_DEADLINE_MS, type QueueName } from './tasks.ts'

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

// --- local or Google Cloud ------------------------------------------------------------------------

// What Cloud Run, Cloud Functions and App Engine set: the process runs on Google Cloud.
const GOOGLE_RUNTIME_VARS = ['K_SERVICE', 'K_REVISION', 'FUNCTION_TARGET', 'GAE_SERVICE']

export const onGoogleCloud = (env: Env): boolean =>
  GOOGLE_RUNTIME_VARS.some((name) => str(env, name) !== undefined)

// SWARM_LOCAL=true: the ONE switch for everything that is for a local try only - the Firestore
// emulator, a Cloud Tasks stand-in (CLOUD_TASKS_ENDPOINT), the worker's shared-secret auth
// (WORKER_AUTH=local-secret), a gateway without auth (GATEWAY_AUTH=none). Refused on Google
// Cloud, whatever else is set: none of them may reach a deployment by a copied variable.
export const localMode = (env: Env): boolean => {
  const local = bool(env, 'SWARM_LOCAL', false)
  if (local && onGoogleCloud(env)) {
    throw new ConfigError(
      'SWARM_LOCAL=true is for a local try only: it is refused on Google Cloud (Cloud Run, Cloud Functions)',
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
      'GATEWAY_TOKENS (or GATEWAY_TOKENS_FILE) is required: one or more bearer tokens, comma separated, from Secret Manager (GATEWAY_AUTH=none turns auth off, for a local try only)',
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

// One attempt of a turn is one Cloud Tasks delivery: at most 30 minutes, less the time the
// attempt needs to give its run up cleanly when its own timer fires first.
export const ATTEMPT_MARGIN_MS = 60_000
export const TURN_TIMEOUT_MAX_MS = MAX_DISPATCH_DEADLINE_MS - ATTEMPT_MARGIN_MS

// SESSION_MODE: 'orchestrator' or 'auto' as a session option; 'plan' (the default) adds nothing.
const sessionModeOf = (env: Env): { mode?: 'orchestrator' | 'auto' } => {
  const mode = oneOf(env, 'SESSION_MODE', ['plan', 'orchestrator', 'auto'] as const, 'plan')
  return mode === 'plan' ? {} : { mode }
}

// Fixed when a session starts (its document keeps them), so a running session never depends on a
// later deploy's variables.
export const sessionOptions = (env: Env): ISessionOptions => ({
  idleTimeoutMs: int(env, 'SESSION_IDLE_TIMEOUT_MS', 86_400_000),
  // One attempt of a turn. A longer turn is not lost: the attempt gives the run up at this limit,
  // the task is delivered again and the next attempt resumes from the journal (each one counts
  // against TURN_MAX_ATTEMPTS).
  turnTimeoutMs: int(env, 'TURN_TIMEOUT_MS', TURN_TIMEOUT_MAX_MS, {
    min: 1000,
    max: TURN_TIMEOUT_MAX_MS,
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
  // SESSION_MODE=orchestrator: every turn runs as a graph of agents (README, "Orchestrator mode");
  // auto: each turn asks first; 'plan' (the default) leaves `mode` out - a session as before.
  ...sessionModeOf(env),
})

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

// --- the platform: Firestore and Cloud Tasks (both roles) ------------------------------------------

export interface ITasksConfig {
  location: string
  queues: Record<QueueName, string>
  workerUrl: string
  auth: TaskAuth
  // The Cloud Tasks API's base URL (local only: a stand-in).
  endpoint?: string
  attemptDeadlineMs: number
}

export interface IPlatformConfig {
  local: boolean
  projectId: string
  // The Firestore database ('(default)' when absent) and the collections' prefix.
  databaseId?: string
  prefix: string
  tasks: ITasksConfig
  leaseTtlMs: number
  eventMaxBytes: number
  logLevel: LogLevel
}

const QUEUE_NAME = /^[A-Za-z0-9-]{1,100}$/
const LOCATION = /^[a-z]+-[a-z]+[0-9]+$/
const PROJECT_ID = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/
const SERVICE_ACCOUNT = /^[a-z0-9-]+@[a-z0-9.-]+\.gserviceaccount\.com$/

const queueName = (env: Env, name: string, fallback: string): string => {
  const v = str(env, name) ?? fallback
  if (!QUEUE_NAME.test(v)) {
    throw new ConfigError(`${name} must be a Cloud Tasks queue id (letters, digits, hyphens)`)
  }
  return v
}

const httpUrl = (env: Env, name: string, local: boolean): string => {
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

// How the worker knows a request is a task's (task-auth.ts).
export const taskAuth = (env: Env, local: boolean, workerUrl: string): TaskAuth => {
  const mode = oneOf(env, 'WORKER_AUTH', ['oidc', 'local-secret'] as const, 'oidc')
  if (mode === 'local-secret') {
    localOnly(
      env,
      local,
      "WORKER_AUTH=local-secret (a shared secret instead of Cloud Tasks' OIDC token)",
    )
    const value = secret(env, 'WORKER_LOCAL_SECRET')
    if (!value || value.length < TOKEN_MIN_CHARS || PLACEHOLDER.test(value)) {
      throw new ConfigError(
        `WORKER_LOCAL_SECRET is required with WORKER_AUTH=local-secret: at least ${TOKEN_MIN_CHARS} characters, not a placeholder`,
      )
    }
    return { mode, secret: value }
  }
  const email = str(env, 'TASKS_SERVICE_ACCOUNT')
  if (!email || !SERVICE_ACCOUNT.test(email)) {
    throw new ConfigError(
      'TASKS_SERVICE_ACCOUNT is required: the email of the service account Cloud Tasks signs its requests as (…@….iam.gserviceaccount.com)',
    )
  }
  const audience = str(env, 'WORKER_OIDC_AUDIENCE') ?? workerUrl
  return { mode, serviceAccountEmail: email, audience }
}

export const platformConfig = (env: Env): IPlatformConfig => {
  const local = localMode(env)
  const emulator = str(env, 'FIRESTORE_EMULATOR_HOST')
  if (emulator && !local) {
    throw new ConfigError(
      'FIRESTORE_EMULATOR_HOST is set: the emulator is for a local try only - set SWARM_LOCAL=true as well, or unset it',
    )
  }
  const projectId =
    str(env, 'GOOGLE_CLOUD_PROJECT') ?? str(env, 'GCLOUD_PROJECT') ?? str(env, 'GCP_PROJECT')
  if (!projectId || !PROJECT_ID.test(projectId)) {
    throw new ConfigError('GOOGLE_CLOUD_PROJECT is required: the project id')
  }
  const prefix = str(env, 'FIRESTORE_PREFIX') ?? DEFAULT_PREFIX
  if (!PREFIX_PATTERN.test(prefix)) {
    throw new ConfigError(`FIRESTORE_PREFIX must match ${PREFIX_PATTERN}`)
  }
  const databaseId = str(env, 'FIRESTORE_DATABASE')
  if (databaseId && !/^(\(default\)|[a-z][a-z0-9-]{2,61}[a-z0-9])$/.test(databaseId)) {
    throw new ConfigError('FIRESTORE_DATABASE must be a Firestore database id')
  }
  const location = str(env, 'CLOUD_TASKS_LOCATION')
  if (!location || !LOCATION.test(location)) {
    throw new ConfigError(
      "CLOUD_TASKS_LOCATION is required: the queues' region (as in europe-west1)",
    )
  }
  const endpoint = str(env, 'CLOUD_TASKS_ENDPOINT')
  if (endpoint) {
    localOnly(env, local, 'CLOUD_TASKS_ENDPOINT (a stand-in for the Cloud Tasks API)')
  }
  const workerUrl = httpUrl(env, 'WORKER_URL', local)
  const turnTimeoutMs = sessionOptions(env).turnTimeoutMs
  return {
    local,
    projectId,
    ...(databaseId && databaseId !== '(default)' ? { databaseId } : {}),
    prefix,
    tasks: {
      location,
      queues: {
        turns: queueName(env, 'CLOUD_TASKS_QUEUE_TURNS', 'swarm-turns'),
        control: queueName(env, 'CLOUD_TASKS_QUEUE_CONTROL', 'swarm-control'),
      },
      workerUrl,
      auth: taskAuth(env, local, workerUrl),
      ...(endpoint ? { endpoint: httpUrl(env, 'CLOUD_TASKS_ENDPOINT', local) } : {}),
      attemptDeadlineMs: Math.min(MAX_DISPATCH_DEADLINE_MS, turnTimeoutMs + ATTEMPT_MARGIN_MS),
    },
    leaseTtlMs: leaseTtlMs(env),
    eventMaxBytes: int(env, 'EVENT_MAX_BYTES', 262_144, { min: 1024, max: 900_000 }),
    logLevel: logLevelOf(env),
  }
}

// Cloud Run tells a container its port in PORT; GATEWAY_PORT / WORKER_PORT are for a local run.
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
  platform: IPlatformConfig
  logLevel: LogLevel
}

export const retentionMs = (env: Env): number =>
  int(env, 'SESSION_RETENTION_DAYS', 30, { min: 0, max: 3650 }) * 86_400_000

export const gatewayConfig = (env: Env): IGatewayConfig => ({
  ...apiConfig(env),
  host: str(env, 'GATEWAY_HOST') ?? '0.0.0.0',
  port: portOf(env, 'GATEWAY_PORT', 8080),
  session: sessionOptions(env),
  retentionMs: retentionMs(env),
  createPerMinute: int(env, 'SESSION_CREATE_PER_MINUTE', 60, { min: 0, max: 100_000 }),
  platform: platformConfig(env),
  logLevel: logLevelOf(env),
})

// --- the worker -------------------------------------------------------------------------------------

// What an attempt needs beside the agent: the lease, the events, the limiter, CHILD_ASK.
export interface IRuntimeConfig {
  leaseTtlMs: number
  // One stored event's cap (a Firestore document holds 1 MiB).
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
    eventMaxBytes: int(env, 'EVENT_MAX_BYTES', 262_144, { min: 1024, max: 900_000 }),
    eventFlushMs: int(env, 'EVENT_FLUSH_MS', 500, { min: 10, max: 10_000 }),
    ...(limiter ? { limiter } : {}),
    childAsk: oneOf(env, 'CHILD_ASK', CHILD_ASKS, 'park'),
    logLevel: logLevelOf(env),
  }
}

export interface IWorkerConfig {
  host: string
  port: number
  // Attempts one instance runs at once (more: the task is refused and delivered again later).
  maxConcurrentTurns: number
  // How long a worker told to stop waits for its attempts to give their runs up.
  shutdownGraceMs: number
  runtime: IRuntimeConfig
  setup: IAgentSetup
  platform: IPlatformConfig
  logLevel: LogLevel
}

export const workerConfig = (env: Env): IWorkerConfig => ({
  host: str(env, 'WORKER_HOST') ?? '0.0.0.0',
  port: portOf(env, 'WORKER_PORT', 8081),
  maxConcurrentTurns: int(env, 'WORKER_MAX_CONCURRENT_TURNS', 10, { min: 1, max: 1000 }),
  // Cloud Run gives a container ten seconds after SIGTERM.
  shutdownGraceMs: int(env, 'WORKER_SHUTDOWN_GRACE_MS', 8000, { max: 600_000 }),
  runtime: runtimeConfig(env),
  setup: agentSetupFromEnv(env),
  platform: platformConfig(env),
  logLevel: logLevelOf(env),
})
