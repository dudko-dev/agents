// The support Worker's own settings: every variable is SUPPORT_AGENT_* (the README's table). The
// swarm runtime underneath reads its own (GATEWAY_AUTH, VISITOR_*, CORS_ORIGINS, ...: the swarm's
// README), and `swarmConfigProblem` holds them to what a public support chat must be. A bad or
// missing value is a ConfigError that names the variable - never a value of a secret, and never a
// silent fallback to another provider.
import type { IApiConfig } from 'swarm-shared'
import { ConfigError } from 'swarm-cloudflare/worker'

export type Env = Record<string, string | undefined>

export const PROVIDERS = ['anthropic', 'google', 'cloudflare'] as const
export type Provider = (typeof PROVIDERS)[number]

export const DEFAULT_MODEL = 'claude-haiku-5-5'
export const DEFAULT_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
// The public site key of the Turnstile widget for agent.dudko.dev (public by design).
export const DEFAULT_TURNSTILE_SITE_KEY = '0x4AAAAAAGaApN5OvxgjFhEi'
export const DEFAULT_TURNSTILE_HOSTNAMES = ['agent.dudko.dev', 'localhost']

const P = 'SUPPORT_AGENT_'

// Addresses that only look like one (the repo's placeholders): refused, so a Worker never mails
// a placeholder or sends from one.
const PLACEHOLDER_EMAIL = /(@example\.(com|org|net|invalid)|\.invalid)$/i
const EMAIL = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/

export interface ISupportConfig {
  provider: Provider
  model: string
  classifierModel: string
  // Cloudflare AI Gateway: every provider's calls go through it.
  gatewayId?: string
  gatewayToken?: string
  anthropicKey?: string
  googleKey?: string
  // The provider's API base (a proxy; the e2e's scripted model). Not with a gateway.
  baseURL?: string
  turnstile: { secret: string; siteKey: string; hostnames: string[]; verifyUrl: string }
  email: {
    to: string
    from: string
    perDay: number
    perVisitorPerDay: number
    quoteMaxChars: number
  }
  limits: {
    messageMaxChars: number
    turnsPerSession: number
    sessionMaxTokens: number
    turnsPerDay: number
    asn?: { perMinute: number; burst: number }
    runMaxTokens: number
  }
}

const str = (env: Env, name: string): string | undefined => {
  const v = env[P + name]?.trim()
  return v ? v : undefined
}

const int = (env: Env, name: string, fallback: number, min: number, max: number): number => {
  const raw = str(env, name)
  if (raw === undefined) return fallback
  const n = Number(raw)
  if (!/^[0-9]+$/.test(raw) || !Number.isSafeInteger(n) || n < min || n > max) {
    throw new ConfigError(`${P}${name} must be a whole number from ${min} to ${max}`)
  }
  return n
}

// https, or http to this machine (a local proxy, the e2e's scripted servers).
export const isAllowedEndpoint = (raw: string): boolean => {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return false
  }
  if (u.username || u.password) return false
  if (u.protocol === 'https:') return true
  return u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
}

const endpoint = (env: Env, name: string): string | undefined => {
  const v = str(env, name)
  if (v !== undefined && !isAllowedEndpoint(v)) {
    throw new ConfigError(`${P}${name} must be an https URL (or http on this machine)`)
  }
  return v
}

const email = (env: Env, name: string): string => {
  const v = str(env, name)
  if (!v) throw new ConfigError(`${P}${name} is required (an e-mail address, set at deploy time)`)
  if (!EMAIL.test(v) || PLACEHOLDER_EMAIL.test(v)) {
    throw new ConfigError(`${P}${name} must be a real e-mail address (the repo's is a placeholder)`)
  }
  return v
}

export const supportConfig = (env: Env): ISupportConfig => {
  const providerRaw = str(env, 'PROVIDER') ?? 'anthropic'
  if (!(PROVIDERS as readonly string[]).includes(providerRaw)) {
    throw new ConfigError(`${P}PROVIDER must be ${PROVIDERS.join(' | ')}`)
  }
  const provider = providerRaw as Provider
  const modelRaw = str(env, 'MODEL')
  if (!modelRaw && provider !== 'anthropic') {
    throw new ConfigError(
      `${P}MODEL is required for ${P}PROVIDER=${provider} (its default, ${DEFAULT_MODEL}, is Anthropic's)`,
    )
  }
  const model = modelRaw ?? DEFAULT_MODEL
  if (provider === 'cloudflare' && !/^@(cf|hf)\//.test(model)) {
    throw new ConfigError(
      `${P}MODEL must be a Workers AI model (@cf/...) for ${P}PROVIDER=cloudflare`,
    )
  }
  const gatewayId = str(env, 'AI_GATEWAY_ID')
  if (gatewayId !== undefined && !/^[A-Za-z0-9_-]{1,64}$/.test(gatewayId)) {
    throw new ConfigError(`${P}AI_GATEWAY_ID must be a gateway's id ([A-Za-z0-9_-])`)
  }
  const baseURL = endpoint(env, 'BASE_URL')
  if (baseURL && gatewayId) {
    throw new ConfigError(`${P}BASE_URL and ${P}AI_GATEWAY_ID cannot both be set`)
  }
  if (baseURL && provider === 'cloudflare') {
    throw new ConfigError(
      `${P}BASE_URL has no meaning for ${P}PROVIDER=cloudflare (the AI binding)`,
    )
  }
  const anthropicKey = str(env, 'ANTHROPIC_API_KEY')
  const googleKey = str(env, 'GOOGLE_API_KEY')
  // The key of the provider in use, unless the gateway holds it (BYOK). Never another provider.
  if (provider === 'anthropic' && !anthropicKey && !gatewayId) {
    throw new ConfigError(
      `${P}ANTHROPIC_API_KEY is required for ${P}PROVIDER=anthropic (or ${P}AI_GATEWAY_ID with the key stored in the gateway)`,
    )
  }
  if (provider === 'google' && !googleKey && !gatewayId) {
    throw new ConfigError(
      `${P}GOOGLE_API_KEY is required for ${P}PROVIDER=google (or ${P}AI_GATEWAY_ID with the key stored in the gateway)`,
    )
  }
  const turnstileSecret = str(env, 'TURNSTILE_SECRET')
  if (!turnstileSecret) {
    throw new ConfigError(`${P}TURNSTILE_SECRET is required (the Turnstile widget's secret key)`)
  }
  const hostnames = (str(env, 'TURNSTILE_HOSTNAMES') ?? DEFAULT_TURNSTILE_HOSTNAMES.join(','))
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean)
  if (hostnames.length === 0 || hostnames.some((h) => !/^[a-z0-9.-]{1,253}$/.test(h))) {
    throw new ConfigError(`${P}TURNSTILE_HOSTNAMES: a comma-separated list of host names`)
  }
  const asnPerMinute = int(env, 'ASN_PER_MINUTE', 120, 0, 100_000)
  const gatewayToken = str(env, 'AI_GATEWAY_TOKEN')
  const classifierModel = str(env, 'CLASSIFIER_MODEL') ?? model
  return {
    provider,
    model,
    classifierModel,
    ...(gatewayId ? { gatewayId } : {}),
    ...(gatewayToken ? { gatewayToken } : {}),
    ...(anthropicKey ? { anthropicKey } : {}),
    ...(googleKey ? { googleKey } : {}),
    ...(baseURL ? { baseURL } : {}),
    turnstile: {
      secret: turnstileSecret,
      siteKey: str(env, 'TURNSTILE_SITE_KEY') ?? DEFAULT_TURNSTILE_SITE_KEY,
      hostnames,
      verifyUrl: endpoint(env, 'TURNSTILE_VERIFY_URL') ?? DEFAULT_VERIFY_URL,
    },
    email: {
      to: email(env, 'AUTHOR_EMAIL'),
      from: email(env, 'EMAIL_FROM'),
      perDay: int(env, 'EMAILS_PER_DAY', 20, 0, 10_000),
      perVisitorPerDay: int(env, 'EMAILS_PER_VISITOR_PER_DAY', 1, 0, 100),
      quoteMaxChars: int(env, 'EMAIL_QUOTE_MAX_CHARS', 2000, 100, 20_000),
    },
    limits: {
      messageMaxChars: int(env, 'MESSAGE_MAX_CHARS', 2000, 1, 20_000),
      turnsPerSession: int(env, 'TURNS_PER_SESSION', 20, 1, 1000),
      sessionMaxTokens: int(env, 'SESSION_MAX_TOKENS', 300_000, 1000, 100_000_000),
      turnsPerDay: int(env, 'TURNS_PER_DAY', 2000, 1, 10_000_000),
      ...(asnPerMinute > 0
        ? { asn: { perMinute: asnPerMinute, burst: int(env, 'ASN_BURST', 60, 1, 100_000) } }
        : {}),
      runMaxTokens: int(env, 'RUN_MAX_TOKENS', 60_000, 1000, 10_000_000),
    },
  }
}

// What the swarm's gateway must be for a public chat: visitors with the anonymous cookie, exact
// origins, no parked item a visitor may answer, its message cap not above ours. Undefined: fine;
// otherwise what is wrong (the Worker then answers nothing but 503).
export const swarmConfigProblem = (api: IApiConfig, cfg: ISupportConfig): string | undefined => {
  const auth = api.auth
  if (auth.mode !== 'visitor') return 'GATEWAY_AUTH must be visitor'
  if (!auth.anonymous) return 'VISITOR_ANONYMOUS must be true (the site has no backend)'
  if ((auth.answerKinds ?? []).length > 0) return 'VISITOR_ANSWER_KINDS must be empty'
  if (api.corsOrigins.length === 0 || api.corsOrigins.includes('*')) {
    return 'CORS_ORIGINS must list the site origins exactly'
  }
  if (auth.messageMaxChars === undefined || auth.messageMaxChars > cfg.limits.messageMaxChars) {
    return `VISITOR_MESSAGE_MAX_CHARS must be set, at most ${P}MESSAGE_MAX_CHARS`
  }
  return undefined
}
