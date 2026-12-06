// The executor's own settings, from the Worker's environment. The agent's (the model, its key, MCP
// servers, the limits of a node's agent) are swarm-cloudflare's `agentSetupFromEnv`: the same
// variables under the same names (its README's "Configuration"). Everything here is checked when
// a request arrives; a wrong value answers 503 `misconfigured` (the detail is in the log).
import { ConfigError, stringsOf } from 'swarm-cloudflare/worker'
import { isLogLevel, type LogLevel } from 'swarm-shared'

type Env = Record<string, string | undefined>

export const TOKEN_MIN_CHARS = 16

export interface IExecutorConfig {
  // OPERATOR_TOKENS: every route takes one of these as `Authorization: Bearer` (more than one:
  // rotation). Required; there is no anonymous mode.
  tokens: string[]
  // CORS_ORIGINS: the exact origins a browser may call from (the Studio's). `*` is refused.
  corsOrigins: string[]
  maxBodyBytes: number
  logLevel: LogLevel
  // How often an open event stream says it is alive.
  sseKeepAliveMs: number
  // A node visit's attempts (a step's retries: each one resumes the visit's agent from its journal)
  // and how long one may take.
  nodeMaxAttempts: number
  nodeTimeoutMs: number
  // The runs one listing returns at most.
  maxRunsListed: number
  // Triggers (triggers.ts): how many there may be, how often a schedule may fire at most.
  maxTriggers: number
  maxSchedules: number
  scheduleMinIntervalMs: number
  // A webhook's body, a file trigger's file, and how many runs a minute one hook may start.
  webhookMaxBodyBytes: number
  fileMaxBytes: number
  hookRatePerMinute: number
}

const intOf = (env: Env, name: string, fallback: number, min: number, max: number): number => {
  const raw = env[name]?.trim()
  if (!raw) return fallback
  const n = Number(raw)
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new ConfigError(`${name} must be an integer between ${min} and ${max}`)
  }
  return n
}

const listOf = (env: Env, name: string): string[] =>
  (env[name] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

const PLACEHOLDER = /change-me|example|placeholder/i

export const executorConfig = (raw: object): IExecutorConfig => {
  const env = stringsOf(raw)
  const tokens = listOf(env, 'OPERATOR_TOKENS')
  if (!tokens.length) {
    throw new ConfigError('OPERATOR_TOKENS is required (a Worker secret; .dev.vars locally)')
  }
  for (const t of tokens) {
    if (t.length < TOKEN_MIN_CHARS || PLACEHOLDER.test(t) || /\s/.test(t)) {
      throw new ConfigError(
        `OPERATOR_TOKENS: every token is at least ${TOKEN_MIN_CHARS} characters, no spaces and not a placeholder`,
      )
    }
  }
  const corsOrigins = listOf(env, 'CORS_ORIGINS')
  for (const o of corsOrigins) {
    let url: URL | undefined
    try {
      url = new URL(o)
    } catch {
      url = undefined
    }
    if (
      !url ||
      url.origin !== o ||
      !(url.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    ) {
      throw new ConfigError(
        `CORS_ORIGINS: "${o}" is not an exact origin (https://host[:port], or http on loopback); "*" is not allowed`,
      )
    }
  }
  const level = (env.LOG_LEVEL ?? 'info').trim()
  if (!isLogLevel(level)) throw new ConfigError('LOG_LEVEL must be debug, info, warn or error')
  return {
    tokens,
    corsOrigins,
    maxBodyBytes: intOf(env, 'MAX_BODY_BYTES', 512 * 1024, 1024, 4 * 1024 * 1024),
    logLevel: level,
    sseKeepAliveMs: intOf(env, 'SSE_KEEPALIVE_MS', 15_000, 200, 120_000),
    nodeMaxAttempts: intOf(env, 'NODE_MAX_ATTEMPTS', 2, 1, 10),
    nodeTimeoutMs: intOf(env, 'NODE_TIMEOUT_MS', 10 * 60_000, 1000, 60 * 60_000),
    maxRunsListed: intOf(env, 'MAX_RUNS_LISTED', 100, 1, 1000),
    maxTriggers: intOf(env, 'MAX_TRIGGERS', 50, 1, 500),
    maxSchedules: intOf(env, 'MAX_SCHEDULES', 20, 1, 200),
    scheduleMinIntervalMs: intOf(env, 'SCHEDULE_MIN_INTERVAL_MINUTES', 60, 1, 7 * 24 * 60) * 60_000,
    webhookMaxBodyBytes: intOf(env, 'WEBHOOK_MAX_BODY_BYTES', 64 * 1024, 256, 1024 * 1024),
    // A file is kept in the run's object as base64 in one row (rows hold 2 MB): 1 MiB at most.
    fileMaxBytes: intOf(env, 'FILE_MAX_BYTES', 1024 * 1024, 1024, 1024 * 1024),
    hookRatePerMinute: intOf(env, 'HOOK_RATE_PER_MINUTE', 6, 1, 600),
  }
}
