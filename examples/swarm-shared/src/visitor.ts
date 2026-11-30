// Visitor credentials: many end users of ONE website talking to the gateway directly (a chat
// widget on a public page), each seeing only the sessions they started. WebCrypto only
// (`crypto.subtle` HMAC-SHA256), so the same code runs on Workers, Node, Cloud Run and Lambda.
//
// THE TOKEN (format v1). The website and the gateway share a secret; the website signs, the
// gateway checks. Five fields joined by dots - none of them can hold a dot:
//
//   v1.<userId>.<sessionId>.<expiresAt>.<mac>
//
//   userId     the website's id of the person, [A-Za-z0-9_-]{1,64} (map an e-mail or a database
//              id to that alphabet - a hash, an opaque id; an anonymous visitor gets a random one)
//   sessionId  empty, or [A-Za-z0-9_-]{1,64}: the token then reaches that session only (and
//              POST /sessions with it starts the session under that id)
//   expiresAt  seconds since the epoch, decimal, no leading zero
//   mac        base64url (no padding, 43 characters) of
//              HMAC-SHA256(secret, "v1.<userId>.<sessionId>.<expiresAt>") - the token without its
//              last dot and mac, as ASCII bytes. Canonical only: the last character carries 4
//              bits of the mac and 2 unused bits, which must be zero (one of AEIMQUYcgkosw048) -
//              a decoder ignores them, so otherwise four strings would carry the same mac
//
// The gateway takes it as `Authorization: Bearer <token>` (or, on an event stream only, as
// `?access_token=<token>`: a browser's EventSource sends no header). It is refused when any field
// is malformed, the mac is not the secret's (compared in constant time, against every configured
// secret: rotation), it expired more than the clock skew ago, or it expires further ahead than the
// maximum lifetime (plus the skew): a site cannot hand out a token that lives for ever by mistake.
//
// THE ANONYMOUS COOKIE. A site with no backend lets the gateway name its visitors: POST /sessions
// without a credential gets a fresh random userId in a cookie (HttpOnly, Secure, SameSite, Path=/,
// `__Host-` by default) whose value has the same shape with its own tag -
// `v1a.<userId>..<expiresAt>.<mac>`, signed with the same secret over "v1a.<userId>..<expiresAt>"
// - so a token is never taken as a cookie or a cookie as a token. It binds no session. A cookie that
// fails any check counts as no cookie. A request authenticated by the cookie from an Origin that is
// not allowed (CORS_ORIGINS) nor the gateway's own is refused (403): the cookie goes with any
// request to the gateway's host, a token only with the requests the site's code makes.
import { constantTimeEqual, HttpError } from './http.ts'

export const VISITOR_TAG = 'v1'
export const ANONYMOUS_TAG = 'v1a'
export const VISITOR_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
const EXPIRES_PATTERN = /^[1-9][0-9]{0,11}$/
// 32 bytes as base64url: 42 characters of 6 bits, then one whose 2 low bits are zero (canonical).
const MAC_PATTERN = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/

export const DEFAULT_MAX_LIFETIME_SECONDS = 3600
export const DEFAULT_CLOCK_SKEW_SECONDS = 60
export const MAX_CLOCK_SKEW_SECONDS = 300
export const DEFAULT_COOKIE_NAME = '__Host-swarm-visitor'
export const DEFAULT_COOKIE_TTL_SECONDS = 30 * 86_400

export interface IRateRule {
  // The bucket's size (a burst) and how many come back per second.
  capacity: number
  refillPerSecond: number
}

export interface IVisitorAuth {
  mode: 'visitor'
  // Signs the anonymous cookies and checks every credential.
  secret: string
  // Still accepted (never used to sign): the secrets being rotated out.
  previousSecrets?: string[]
  // Operator access next to the visitors: these bearer tokens reach every session (as in bearer
  // mode). Never `v1.`-prefixed.
  operatorTokens?: string[]
  maxLifetimeSeconds?: number
  clockSkewSeconds?: number
  // The gateway names visitors itself (a site without a backend).
  anonymous?: {
    cookieName?: string
    ttlSeconds?: number
    sameSite?: 'Strict' | 'Lax' | 'None'
  }
  // A visitor's message (create, message) is at most this long - below the API's messageMaxChars.
  messageMaxChars?: number
  // The visitors' writes that can make the model work (POST /sessions, messages, answers), per
  // user and per client address. Over a rule: 429 with Retry-After, the request goes no further.
  rate?: { perUser?: IRateRule; perIp?: IRateRule }
}

// Who is calling.
export type Principal =
  | { kind: 'operator' }
  | { kind: 'visitor'; userId: string; sessionId?: string; via: 'token' | 'cookie' }

export interface IVisitorClaims {
  userId: string
  sessionId?: string
  expiresAt: number
}

const encoder = new TextEncoder()

export const base64url = (bytes: Uint8Array): string => {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

const fromBase64url = (text: string): Uint8Array => {
  const s = atob(text.replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

const keys = new Map<string, ReturnType<typeof crypto.subtle.importKey>>()
const keyOf = (secret: string): ReturnType<typeof crypto.subtle.importKey> => {
  let k = keys.get(secret)
  if (!k) {
    k = crypto.subtle.importKey(
      'raw',
      encoder.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    )
    keys.set(secret, k)
  }
  return k
}

const macOf = async (secret: string, text: string): Promise<Uint8Array> =>
  new Uint8Array(await crypto.subtle.sign('HMAC', await keyOf(secret), encoder.encode(text)))

const bodyOf = (tag: string, c: IVisitorClaims): string =>
  `${tag}.${c.userId}.${c.sessionId ?? ''}.${c.expiresAt}`

const checkClaims = (c: IVisitorClaims): void => {
  if (!VISITOR_ID_PATTERN.test(c.userId)) throw new Error('userId must match [A-Za-z0-9_-]{1,64}')
  if (c.sessionId !== undefined && !VISITOR_ID_PATTERN.test(c.sessionId)) {
    throw new Error('sessionId must match [A-Za-z0-9_-]{1,64}')
  }
  if (!Number.isSafeInteger(c.expiresAt) || !EXPIRES_PATTERN.test(String(c.expiresAt))) {
    throw new Error('expiresAt must be a positive integer (seconds since the epoch)')
  }
}

// What a website's backend runs to give a visitor a token (any language does the same: the format
// is above). Exported for sites in JavaScript and for the tests.
export const signVisitorToken = async (secret: string, claims: IVisitorClaims): Promise<string> => {
  checkClaims(claims)
  const body = bodyOf(VISITOR_TAG, claims)
  return `${body}.${base64url(await macOf(secret, body))}`
}

export const signAnonymousCookie = async (
  secret: string,
  userId: string,
  expiresAt: number,
): Promise<string> => {
  const claims = { userId, expiresAt }
  checkClaims(claims)
  const body = bodyOf(ANONYMOUS_TAG, claims)
  return `${body}.${base64url(await macOf(secret, body))}`
}

export type VisitorRefusal = 'malformed' | 'signature' | 'expired' | 'lifetime'

export interface IVerifyOptions {
  secrets: string[]
  nowSeconds: number
  maxLifetimeSeconds: number
  clockSkewSeconds: number
}

// A credential's claims, or why it is refused. `tag`: VISITOR_TAG for a token, ANONYMOUS_TAG for a
// cookie - the other kind is malformed here.
export const verifyVisitorCredential = async (
  value: string,
  tag: string,
  o: IVerifyOptions,
): Promise<{ ok: true; claims: IVisitorClaims } | { ok: false; reason: VisitorRefusal }> => {
  const parts = value.split('.')
  if (parts.length !== 5) return { ok: false, reason: 'malformed' }
  const [t, userId, sessionId, exp, mac] = parts as [string, string, string, string, string]
  if (
    t !== tag ||
    !VISITOR_ID_PATTERN.test(userId) ||
    (sessionId !== '' && (tag === ANONYMOUS_TAG || !VISITOR_ID_PATTERN.test(sessionId))) ||
    !EXPIRES_PATTERN.test(exp) ||
    !MAC_PATTERN.test(mac)
  ) {
    return { ok: false, reason: 'malformed' }
  }
  const given = fromBase64url(mac)
  const body = `${t}.${userId}.${sessionId}.${exp}`
  // Every secret is tried, so the time does not tell which one matched.
  let match = false
  for (const secret of o.secrets) {
    match = constantTimeEqual(await macOf(secret, body), given) || match
  }
  if (!match) return { ok: false, reason: 'signature' }
  const expiresAt = Number(exp)
  if (o.nowSeconds > expiresAt + o.clockSkewSeconds) return { ok: false, reason: 'expired' }
  if (expiresAt - o.nowSeconds > o.maxLifetimeSeconds + o.clockSkewSeconds) {
    return { ok: false, reason: 'lifetime' }
  }
  return {
    ok: true,
    claims: { userId, expiresAt, ...(sessionId ? { sessionId } : {}) },
  }
}

// The one value of a cookie in a Cookie header; undefined when absent or sent more than once (a
// second one may be planted by a sibling host: neither is trusted).
export const cookieValue = (header: string | null, name: string): string | undefined => {
  if (!header) return undefined
  const found: string[] = []
  for (const part of header.split(';')) {
    const i = part.indexOf('=')
    if (i < 0) continue
    if (part.slice(0, i).trim() === name) found.push(part.slice(i + 1).trim())
  }
  return found.length === 1 ? found[0] : undefined
}

export const setCookieHeader = (
  name: string,
  value: string,
  maxAgeSeconds: number,
  sameSite: 'Strict' | 'Lax' | 'None',
): string =>
  `${name}=${value}; Max-Age=${maxAgeSeconds}; Path=/; HttpOnly; Secure; SameSite=${sameSite}`

// The settings with their defaults, checked (a construction error, never a request's).
export interface IVisitorSettings {
  secrets: string[]
  signingSecret: string
  operatorTokens: string[]
  maxLifetimeSeconds: number
  clockSkewSeconds: number
  anonymous?: { cookieName: string; ttlSeconds: number; sameSite: 'Strict' | 'Lax' | 'None' }
  messageMaxChars?: number
  rate: { perUser?: IRateRule; perIp?: IRateRule }
}

export const VISITOR_SECRET_MIN_CHARS = 32

const checkRule = (name: string, r: IRateRule | undefined): void => {
  if (!r) return
  if (!(r.capacity >= 1) || !(r.refillPerSecond > 0)) {
    throw new Error(`visitor rate ${name}: capacity >= 1 and refillPerSecond > 0`)
  }
}

export const visitorSettings = (a: IVisitorAuth): IVisitorSettings => {
  const secrets = [a.secret, ...(a.previousSecrets ?? [])]
  if (secrets.some((s) => typeof s !== 'string' || s.length < VISITOR_SECRET_MIN_CHARS)) {
    throw new Error(`a visitor secret must be at least ${VISITOR_SECRET_MIN_CHARS} characters`)
  }
  const operatorTokens = a.operatorTokens ?? []
  if (operatorTokens.some((t) => t.startsWith(`${VISITOR_TAG}.`) || t.length === 0)) {
    throw new Error('an operator token must not be empty or start with "v1."')
  }
  const maxLifetimeSeconds = a.maxLifetimeSeconds ?? DEFAULT_MAX_LIFETIME_SECONDS
  const clockSkewSeconds = a.clockSkewSeconds ?? DEFAULT_CLOCK_SKEW_SECONDS
  if (!(maxLifetimeSeconds >= 1)) throw new Error('maxLifetimeSeconds must be at least 1')
  if (!(clockSkewSeconds >= 0 && clockSkewSeconds <= MAX_CLOCK_SKEW_SECONDS)) {
    throw new Error(`clockSkewSeconds must be 0..${MAX_CLOCK_SKEW_SECONDS}`)
  }
  checkRule('perUser', a.rate?.perUser)
  checkRule('perIp', a.rate?.perIp)
  const anonymous = a.anonymous
    ? {
        cookieName: a.anonymous.cookieName ?? DEFAULT_COOKIE_NAME,
        ttlSeconds: a.anonymous.ttlSeconds ?? DEFAULT_COOKIE_TTL_SECONDS,
        sameSite: a.anonymous.sameSite ?? 'Strict',
      }
    : undefined
  if (anonymous && !/^[A-Za-z0-9_-]{1,64}$/.test(anonymous.cookieName)) {
    throw new Error('the cookie name must match [A-Za-z0-9_-]{1,64}')
  }
  if (anonymous && !(anonymous.ttlSeconds >= 60)) {
    throw new Error('the cookie lifetime must be at least 60 seconds')
  }
  return {
    secrets,
    signingSecret: a.secret,
    operatorTokens,
    maxLifetimeSeconds,
    clockSkewSeconds,
    ...(anonymous ? { anonymous } : {}),
    ...(a.messageMaxChars !== undefined ? { messageMaxChars: a.messageMaxChars } : {}),
    rate: { ...a.rate },
  }
}

// --- the rate limits -----------------------------------------------------------------------------

export type RateDecision = { ok: true } | { ok: false; retryAfterMs: number }

// One try at the bucket `key` (a token taken, or how long until there is one). A platform keeps
// the buckets where every instance of the gateway sees them (a Durable Object, a table); the
// default below lives in one process' memory.
export interface IRateLimiter {
  take: (key: string, rule: IRateRule) => Promise<RateDecision>
}

// Token buckets in memory, for one instance (tests, a single replica). At most `maxKeys` buckets:
// the least recently used one goes first.
export const createMemoryRateLimiter = (
  now: () => number = Date.now,
  maxKeys = 10_000,
): IRateLimiter => {
  const buckets = new Map<string, { tokens: number; at: number }>()
  return {
    take: async (key, rule) => {
      const t = now()
      const b = buckets.get(key) ?? { tokens: rule.capacity, at: t }
      buckets.delete(key)
      const tokens = Math.min(
        rule.capacity,
        b.tokens + (Math.max(0, t - b.at) / 1000) * rule.refillPerSecond,
      )
      const decision: RateDecision =
        tokens >= 1
          ? { ok: true }
          : { ok: false, retryAfterMs: Math.ceil(((1 - tokens) / rule.refillPerSecond) * 1000) }
      buckets.set(key, { tokens: decision.ok ? tokens - 1 : tokens, at: Math.max(t, b.at) })
      if (buckets.size > maxKeys) buckets.delete(buckets.keys().next().value!)
      return decision
    },
  }
}

// The client's address as a bucket key: an IPv6 address by its /64 (one host has a whole /64).
export const ipKeyOf = (ip: string): string => {
  const v = ip.trim().toLowerCase()
  if (!v.includes(':')) return v
  const [head, tail] = v.split('::') as [string, string | undefined]
  const h = head ? head.split(':') : []
  const t = tail ? tail.split(':') : []
  const groups =
    tail === undefined
      ? h
      : [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t]
  return `${groups
    .slice(0, 4)
    .map((g) => (g || '0').replace(/^0+(?=.)/, ''))
    .join(':')}::/64`
}

export const tooManyRequests = (retryAfterMs: number): HttpError =>
  new HttpError(429, 'rate_limited', 'too many messages: try again later', {
    'retry-after': String(Math.max(1, Math.ceil(retryAfterMs / 1000))),
  })
