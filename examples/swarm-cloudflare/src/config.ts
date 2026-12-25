// The Worker's configuration from its environment (wrangler.jsonc `vars`, Worker secrets,
// `.dev.vars` locally), under examples/swarm's variable names wherever the meaning is the same
// (its src/config.ts). The README lists each variable, and which of the Temporal swarm's have no
// meaning here.
import {
  DEFAULT_COOKIE_NAME,
  HOST_COOKIE_PREFIX,
  isLogLevel,
  VISITOR_SECRET_MIN_CHARS,
  VISITOR_TAG,
  type GatewayAuth,
  type IRateRule,
  type IVisitorAuth,
  type IApiConfig,
  type ISessionOptions,
  type LogLevel,
  type ParkedKind,
} from 'swarm-shared'
import { CHILD_ASKS, type ChildAsk } from './child-ask.ts'
import { bool, ConfigError, int, list, num, oneOf, str, type Env } from './env.ts'
import type { ILimiterConfig, LimiterScope } from './limiter.ts'

// The shortest token the gateway accepts: a guessable one is no lock.
export const TOKEN_MIN_CHARS = 16
// The placeholders of .dev.vars.example and the docs: copied as they are, they are no lock either.
const PLACEHOLDER_TOKEN = /^(change-?me|replace-?me|your-|example|placeholder|xxx)/i

export const logLevelOf = (env: Env): LogLevel => {
  const v = str(env, 'LOG_LEVEL') ?? 'info'
  if (!isLogLevel(v)) {
    throw new ConfigError(`LOG_LEVEL must be debug | info | warn | error, got: ${v}`)
  }
  return v
}

// Operator tokens (GATEWAY_TOKENS): long enough, not a placeholder.
const operatorTokens = (env: Env, required: boolean): string[] => {
  const tokens = list(env, 'GATEWAY_TOKENS')
  if (required && tokens.length === 0) {
    throw new ConfigError(
      'GATEWAY_TOKENS is required: one or more bearer tokens, comma separated, as a Worker secret (GATEWAY_AUTH=none turns auth off, for a local try only)',
    )
  }
  if (tokens.some((t) => t.length < TOKEN_MIN_CHARS)) {
    throw new ConfigError(
      `every GATEWAY_TOKENS entry must be at least ${TOKEN_MIN_CHARS} characters`,
    )
  }
  if (tokens.some((t) => PLACEHOLDER_TOKEN.test(t))) {
    throw new ConfigError(
      'a GATEWAY_TOKENS entry is a placeholder (as in .dev.vars.example): use a long random token',
    )
  }
  if (tokens.some((t) => t.startsWith(`${VISITOR_TAG}.`))) {
    throw new ConfigError('a GATEWAY_TOKENS entry must not start with "v1." (a visitor token does)')
  }
  return tokens
}

// One visitor rate rule: <NAME>_PER_MINUTE (0: off) and <NAME>_BURST.
const rateRule = (
  env: Env,
  name: string,
  perMinute: number,
  burst: number,
): IRateRule | undefined => {
  const n = int(env, `${name}_PER_MINUTE`, perMinute, { min: 0, max: 100_000 })
  if (n === 0) return undefined
  return {
    refillPerSecond: n / 60,
    capacity: int(env, `${name}_BURST`, burst, { min: 1, max: 100_000 }),
  }
}

// GATEWAY_AUTH=visitor: the end users of one website (swarm-shared's visitor.ts has the token
// format). The secret's value is never quoted in an error.
export const visitorAuth = (env: Env): IVisitorAuth => {
  const secret = str(env, 'VISITOR_SECRET')
  const previous = list(env, 'VISITOR_PREVIOUS_SECRETS')
  if (!secret) {
    throw new ConfigError(
      'VISITOR_SECRET is required with GATEWAY_AUTH=visitor: a long random secret the website shares, as a Worker secret',
    )
  }
  for (const s of [secret, ...previous]) {
    if (s.length < VISITOR_SECRET_MIN_CHARS) {
      throw new ConfigError(
        `VISITOR_SECRET (and each VISITOR_PREVIOUS_SECRETS entry) must be at least ${VISITOR_SECRET_MIN_CHARS} characters`,
      )
    }
    if (PLACEHOLDER_TOKEN.test(s)) {
      throw new ConfigError(
        'VISITOR_SECRET is a placeholder (as in .dev.vars.example): use a long random secret',
      )
    }
  }
  const tokens = operatorTokens(env, false)
  const anonymous = bool(env, 'VISITOR_ANONYMOUS', false)
  const cookieName = str(env, 'VISITOR_COOKIE_NAME') ?? DEFAULT_COOKIE_NAME
  const allowNonHostCookieName = bool(env, 'VISITOR_COOKIE_ALLOW_NO_HOST_PREFIX', false)
  if (anonymous && !cookieName.startsWith(HOST_COOKIE_PREFIX) && !allowNonHostCookieName) {
    throw new ConfigError(
      `VISITOR_COOKIE_NAME must start with "${HOST_COOKIE_PREFIX}" (without it a sibling host can plant the cookie: session fixation); VISITOR_COOKIE_ALLOW_NO_HOST_PREFIX=true waives this`,
    )
  }
  // Which parked items a visitor may answer: none by default - an approval gates a tool call the
  // visitor's own message asked for, a `tool` answer IS a tool's output (deferResult).
  const answerKinds = list(env, 'VISITOR_ANSWER_KINDS')
  if (answerKinds.some((k) => k !== 'approval' && k !== 'tool')) {
    throw new ConfigError('VISITOR_ANSWER_KINDS: a comma-separated list of approval | tool')
  }
  const perUser = rateRule(env, 'VISITOR_USER_MESSAGES', 10, 5)
  const perIp = rateRule(env, 'VISITOR_IP_MESSAGES', 30, 10)
  const perNetwork = rateRule(env, 'VISITOR_NET_MESSAGES', 120, 40)
  const global = rateRule(env, 'VISITOR_ALL_MESSAGES', 600, 200)
  // A visitor's `thinking` (the reasoning effort of the turn) is ignored unless the operator says so.
  const allowThinking = bool(env, 'VISITOR_ALLOW_THINKING', false)
  const perDay = int(env, 'VISITOR_ALL_MESSAGES_PER_DAY', 20_000, { min: 0, max: 100_000_000 })
  return {
    mode: 'visitor',
    secret,
    ...(previous.length ? { previousSecrets: previous } : {}),
    ...(tokens.length ? { operatorTokens: tokens } : {}),
    maxLifetimeSeconds: int(env, 'VISITOR_TOKEN_MAX_LIFETIME_SECONDS', 3600, {
      min: 60,
      max: 7 * 86_400,
    }),
    clockSkewSeconds: int(env, 'VISITOR_CLOCK_SKEW_SECONDS', 60, { min: 0, max: 300 }),
    ...(anonymous
      ? {
          anonymous: {
            cookieName,
            ...(allowNonHostCookieName ? { allowNonHostCookieName } : {}),
            ttlSeconds: int(env, 'VISITOR_COOKIE_TTL_SECONDS', 30 * 86_400, {
              min: 3600,
              max: 400 * 86_400,
            }),
            sameSite: oneOf(
              env,
              'VISITOR_COOKIE_SAMESITE',
              ['Strict', 'Lax', 'None'] as const,
              'Strict',
            ),
          },
        }
      : {}),
    messageMaxChars: int(env, 'VISITOR_MESSAGE_MAX_CHARS', 4000, { min: 1 }),
    ...(answerKinds.length ? { answerKinds: [...new Set(answerKinds)] as ParkedKind[] } : {}),
    ...(allowThinking ? { allowThinking } : {}),
    rate: {
      ...(perUser ? { perUser } : {}),
      ...(perIp ? { perIp } : {}),
      ...(perNetwork ? { perNetwork } : {}),
      ...(global ? { global } : {}),
      ...(perDay ? { globalPerDay: perDay } : {}),
    },
  }
}

export const gatewayAuth = (env: Env): GatewayAuth => {
  const mode = oneOf(env, 'GATEWAY_AUTH', ['bearer', 'visitor', 'none'] as const, 'bearer')
  if (mode === 'none') {
    // No auth is for a local try (`wrangler dev`) only - a Worker on the internet without it is
    // open to anyone. A Worker cannot tell where it runs, so it takes a second, explicit yes.
    if (str(env, 'GATEWAY_ALLOW_NO_AUTH') !== 'true') {
      throw new ConfigError(
        'GATEWAY_AUTH=none turns auth off and is for a local try only: set GATEWAY_ALLOW_NO_AUTH=true as well (never on a deployed Worker)',
      )
    }
    return { mode }
  }
  if (mode === 'visitor') {
    return visitorAuth(env)
  }
  return { mode, tokens: operatorTokens(env, true) }
}

// swarm-shared's IApiConfig. SSE_MAX_CONNECTIONS counts the open streams of ONE session here (the
// session's object serves them), not of a gateway instance: a Worker has no instance to protect -
// the object is the one resource a crowd of readers could wear out.
export const apiConfig = (env: Env): IApiConfig => {
  const auth = gatewayAuth(env)
  const corsOrigins = list(env, 'CORS_ORIGINS')
  if (auth.mode === 'visitor' && corsOrigins.includes('*')) {
    throw new ConfigError(
      'CORS_ORIGINS must list the website\'s origins exactly with GATEWAY_AUTH=visitor (no "*")',
    )
  }
  return {
    auth,
    corsOrigins,
    maxBodyBytes: int(env, 'GATEWAY_MAX_BODY_BYTES', 65_536, { min: 1024, max: 16_777_216 }),
    messageMaxChars: int(env, 'MESSAGE_MAX_CHARS', 32_000, { min: 1 }),
    // The page-context keys a message may carry (swarm-shared's `contextKeys`): none = ignored.
    contextKeys: list(env, 'CONTEXT_KEYS'),
    sse: {
      maxConnections: int(env, 'SSE_MAX_CONNECTIONS', 100, { min: 1 }),
      keepAliveMs: int(env, 'SSE_KEEPALIVE_MS', 15_000, { min: 1000 }),
      batch: int(env, 'SSE_BATCH', 500, { min: 1, max: 5000 }),
    },
  }
}

// The lease TTL is what a Temporal activity's heartbeat timeout was: how long a step that stopped
// answering keeps the run before a retry may take it.
export const leaseTtlMs = (env: Env): number =>
  int(env, 'LEASE_TTL_MS', 15_000, { min: 1000, max: 2_147_483_647 })

// SESSION_MODE: 'orchestrator' or 'auto' as a session option; 'plan' (the default) adds nothing.
const sessionModeOf = (env: Env): { mode?: 'orchestrator' | 'auto' } => {
  const mode = oneOf(env, 'SESSION_MODE', ['plan', 'orchestrator', 'auto'] as const, 'plan')
  return mode === 'plan' ? {} : { mode }
}

// Fixed when a session starts (its object keeps them), so a running session never depends on a
// later deploy's vars.
export const sessionOptions = (env: Env): ISessionOptions => ({
  idleTimeoutMs: int(env, 'SESSION_IDLE_TIMEOUT_MS', 86_400_000),
  // One attempt of a turn: the step's timeout.
  turnTimeoutMs: int(env, 'TURN_TIMEOUT_MS', 1_800_000, { min: 1000 }),
  // No heartbeat timeout here: the lease's TTL plays its part (LEASE_TTL_MS).
  heartbeatTimeoutMs: leaseTtlMs(env),
  maxTurnAttempts: int(env, 'TURN_MAX_ATTEMPTS', 5, { min: 1, max: 100 }),
  // No continue-as-new on this platform (a Durable Object has no history to cut): not read.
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

// What the steps need beside the agent: the lease, the events, the limiter, CHILD_ASK.
export interface IRuntimeConfig {
  leaseTtlMs: number
  // One stored event's cap (a Durable Object row holds 2 MB).
  eventMaxBytes: number
  // How long a step buffers its run's events before it sends them to the session's object (one
  // RPC - a subrequest - per flush; each batch renews the run's lease too).
  eventFlushMs: number
  // How long an ended session's storage is kept before it is deleted (0: for good).
  retentionMs: number
  limiter?: ILimiterConfig
  childAsk: ChildAsk
  logLevel: LogLevel
}

export const runtimeConfig = (env: Env): IRuntimeConfig => {
  const limiter = limiterConfig(env)
  return {
    leaseTtlMs: leaseTtlMs(env),
    eventMaxBytes: int(env, 'EVENT_MAX_BYTES', 262_144, { min: 1024, max: 1_048_576 }),
    eventFlushMs: int(env, 'EVENT_FLUSH_MS', 500, { min: 10, max: 10_000 }),
    retentionMs: int(env, 'SESSION_RETENTION_DAYS', 30, { min: 0, max: 3650 }) * 86_400_000,
    ...(limiter ? { limiter } : {}),
    childAsk: oneOf(env, 'CHILD_ASK', CHILD_ASKS, 'park'),
    logLevel: logLevelOf(env),
  }
}
