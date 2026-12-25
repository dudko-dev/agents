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
// `?access_token=<token>`: a browser's EventSource sends no header - and then only a token bound
// to a session that expires within QUERY_TOKEN_MAX_SECONDS: a URL ends up in logs). It is refused when any field
// is malformed, the mac is not the secret's (compared in constant time, against every configured
// secret: rotation), it expired more than the clock skew ago, or it expires further ahead than the
// maximum lifetime (plus the skew): a site cannot hand out a token that lives for ever by mistake.
//
// THE ANONYMOUS COOKIE. A site with no backend lets the gateway name its visitors: POST /sessions
// without a credential gets a fresh random userId in a cookie (HttpOnly, Secure, SameSite, Path=/,
// `__Host-`, required unless explicitly waived) whose value has the same shape with its own tag -
// `v1a.<userId>..<expiresAt>.<mac>`, signed with the same secret over "v1a.<userId>..<expiresAt>"
// - so a token is never taken as a cookie or a cookie as a token. It binds no session. A cookie that
// fails any check counts as no cookie. A request authenticated by the cookie from an Origin that is
// not allowed (CORS_ORIGINS) nor the gateway's own is refused (403): the cookie goes with any
// request to the gateway's host, a token only with the requests the site's code makes.
import type { ParkedKind } from './answers.ts'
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
// The cookie's name prefix the browser binds to this exact host (Secure, Path=/, no Domain): a
// sibling host cannot plant a cookie of that name (cookie tossing -> session fixation).
export const HOST_COOKIE_PREFIX = '__Host-'
// A token in a URL (?access_token=, an event stream): it lands in access logs and the platform's
// request logs, so it must be bound to one session and expire this soon - whatever the maximum
// lifetime of a token in a header is.
export const QUERY_TOKEN_MAX_SECONDS = 300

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
    // Must start with `__Host-` unless `allowNonHostCookieName` says otherwise.
    cookieName?: string
    ttlSeconds?: number
    sameSite?: 'Strict' | 'Lax' | 'None'
    // A name without the `__Host-` prefix: a cookie a sibling host can plant. Only for a gateway
    // that knows no sibling host can set cookies for its domain.
    allowNonHostCookieName?: boolean
  }
  // A visitor's message (create, message) is at most this long - below the API's messageMaxChars.
  messageMaxChars?: number
  // Whether a visitor's message may ask for a thinking level (`"thinking"`): a higher one costs the
  // operator more per turn. Default: no - the field is ignored and the agent's configuration
  // decides.
  allowThinking?: boolean
  // Which parked items a visitor may answer, by kind (answers.ts). Default: none - an approval
  // gates a tool call the visitor's own message asked for, and a `tool` answer IS a tool's output
  // (deferResult): both are the operator's unless listed here. Operators answer every kind.
  answerKinds?: ParkedKind[]
  // The visitors' writes that can make the model work (POST /sessions, messages, answers): per
  // user, per client address (an IPv6 address by its /64), per network (an IPv6 address by its
  // /48; an IPv4 address is its own network, so that rule adds nothing for it), and across ALL
  // visitors (`global`, and `globalPerDay`: a day's budget as a bucket that refills over a day) -
  // the caps an anonymous visitor cannot reset with a new cookie. The first three are the caller's
  // own and are taken before a platform's admission (IGatewayDeps.admit); the two shared ones only
  // for a request it accepted. Over a rule: 429 with Retry-After, the request goes no further. A
  // limiter that cannot be reached refuses (503).
  rate?: {
    perUser?: IRateRule
    perIp?: IRateRule
    perNetwork?: IRateRule
    global?: IRateRule
    globalPerDay?: number
  }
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
  allowThinking: boolean
  answerKinds: ParkedKind[]
  rate: {
    perUser?: IRateRule
    perIp?: IRateRule
    perNetwork?: IRateRule
    global?: IRateRule
    globalDay?: IRateRule
  }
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
  checkRule('perNetwork', a.rate?.perNetwork)
  checkRule('global', a.rate?.global)
  const perDay = a.rate?.globalPerDay
  if (perDay !== undefined && !(Number.isSafeInteger(perDay) && perDay >= 1)) {
    throw new Error('visitor rate globalPerDay: a whole number >= 1')
  }
  const answerKinds = [...new Set(a.answerKinds ?? [])]
  if (answerKinds.some((k) => k !== 'approval' && k !== 'tool')) {
    throw new Error('visitor answerKinds: approval | tool')
  }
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
  if (
    anonymous &&
    !anonymous.cookieName.startsWith(HOST_COOKIE_PREFIX) &&
    a.anonymous?.allowNonHostCookieName !== true
  ) {
    throw new Error(
      `the cookie name must start with "${HOST_COOKIE_PREFIX}" (a sibling host could plant one without it); allowNonHostCookieName waives this`,
    )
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
    allowThinking: a.allowThinking === true,
    answerKinds,
    rate: {
      ...(a.rate?.perUser ? { perUser: a.rate.perUser } : {}),
      ...(a.rate?.perIp ? { perIp: a.rate.perIp } : {}),
      ...(a.rate?.perNetwork ? { perNetwork: a.rate.perNetwork } : {}),
      ...(a.rate?.global ? { global: a.rate.global } : {}),
      ...(perDay !== undefined ? { globalDay: dailyRule(perDay) } : {}),
    },
  }
}

// A day's budget as a bucket: `perDay` at once, refilled at perDay per 86 400 seconds.
export const dailyRule = (perDay: number): IRateRule => ({
  capacity: perDay,
  refillPerSecond: perDay / 86_400,
})

// --- the rate limits -----------------------------------------------------------------------------

export type RateDecision = { ok: true } | { ok: false; retryAfterMs: number }

// One try at the bucket `key` (a token taken, or how long until there is one). A platform keeps
// the buckets where every instance of the gateway sees them (a Durable Object, a table); the
// default below lives in one process' memory.
export interface IRateLimiter {
  take: (key: string, rule: IRateRule) => Promise<RateDecision>
}

// Token buckets in memory, for one instance (tests, a single replica). At most `maxKeys` buckets:
// the least recently used one goes first. A bucket that has refilled to its capacity is the same as
// no bucket: such buckets are dropped (a sweep at most every `sweepMs`), so visitors who come once
// - an anonymous one per cookie - leave nothing behind.
export const createMemoryRateLimiter = (
  now: () => number = Date.now,
  maxKeys = 10_000,
  sweepMs = 60_000,
): IRateLimiter & { size: () => number } => {
  const buckets = new Map<string, { tokens: number; at: number; rule: IRateRule }>()
  let swept = now()
  const fullAt = (b: { tokens: number; at: number; rule: IRateRule }): number =>
    b.at + ((b.rule.capacity - b.tokens) / b.rule.refillPerSecond) * 1000
  return {
    size: () => buckets.size,
    take: async (key, rule) => {
      const t = now()
      if (t - swept >= sweepMs) {
        swept = t
        for (const [k, b] of buckets) if (fullAt(b) <= t) buckets.delete(k)
      }
      const b = buckets.get(key) ?? { tokens: rule.capacity, at: t, rule }
      buckets.delete(key)
      const tokens = Math.min(
        rule.capacity,
        b.tokens + (Math.max(0, t - b.at) / 1000) * rule.refillPerSecond,
      )
      const decision: RateDecision =
        tokens >= 1
          ? { ok: true }
          : { ok: false, retryAfterMs: Math.ceil(((1 - tokens) / rule.refillPerSecond) * 1000) }
      buckets.set(key, {
        tokens: decision.ok ? tokens - 1 : tokens,
        at: Math.max(t, b.at),
        rule,
      })
      if (buckets.size > maxKeys) buckets.delete(buckets.keys().next().value!)
      return decision
    },
  }
}

const IPV4_PATTERN =
  /^(25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])(\.(25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])){3}$/
const HEX_GROUP = /^[0-9a-f]{1,4}$/

// An IPv6 address as its 8 groups (a zone and brackets dropped, a dotted IPv4 tail taken), or
// undefined when it is not one.
const ipv6Groups = (text: string): number[] | undefined => {
  let s = text
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1)
  const zone = s.indexOf('%')
  if (zone >= 0) s = s.slice(0, zone)
  const lastColon = s.lastIndexOf(':')
  const tail = s.slice(lastColon + 1)
  if (tail.includes('.')) {
    if (!IPV4_PATTERN.test(tail)) return undefined
    const [a, b, c, d] = tail.split('.').map(Number) as [number, number, number, number]
    s = `${s.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  }
  const halves = s.split('::')
  if (halves.length > 2) return undefined
  const part = (x: string): string[] => (x === '' ? [] : x.split(':'))
  const head = part(halves[0]!)
  const rest = halves.length === 2 ? part(halves[1]!) : []
  const all = [...head, ...rest]
  if (!all.every((g) => HEX_GROUP.test(g))) return undefined
  if (halves.length === 1 ? all.length !== 8 : all.length > 7) return undefined
  const groups = [...head, ...Array<string>(8 - all.length).fill('0'), ...rest]
  return groups.map((g) => parseInt(g, 16))
}

// What a client address is for the limits: an IPv4 address (an IPv4-mapped IPv6 one,
// ::ffff:a.b.c.d - what a dual-stack socket reports for an IPv4 client - unwrapped to it), or an
// IPv6 address' groups. Anything else is kept as text, bounded.
const addressOf = (ip: string): { v4: string } | { v6: number[] } | { other: string } => {
  const v = ip.trim().toLowerCase()
  if (IPV4_PATTERN.test(v)) return { v4: v }
  const g = ipv6Groups(v)
  if (!g) return { other: v.slice(0, 64) }
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    return { v4: [g[6]! >> 8, g[6]! & 255, g[7]! >> 8, g[7]! & 255].join('.') }
  }
  return { v6: g }
}

const prefixOf = (g: number[], groups: number, bits: number): string =>
  `${g
    .slice(0, groups)
    .map((x) => x.toString(16))
    .join(':')}::/${bits}`

// The client's address as a bucket key: IPv4 as is (an IPv4-mapped IPv6 address unwrapped first),
// an IPv6 address by its /64 (one host has a whole /64), the loopback ::1 as itself (one host: a
// proxy on the same machine must hand the gateway the client's address, not its own).
export const ipKeyOf = (ip: string): string => {
  const a = addressOf(ip)
  if ('v4' in a) return a.v4
  if ('other' in a) return a.other
  if (a.v6.slice(0, 7).every((x) => x === 0) && a.v6[7] === 1) return '::1'
  return prefixOf(a.v6, 4, 64)
}

// The client's network as a bucket key: an IPv6 address by its /48 (what one customer of a
// provider is commonly given: 65 536 /64s), an IPv4 address as itself (so the same as ipKeyOf).
export const networkKeyOf = (ip: string): string => {
  const a = addressOf(ip)
  if ('v6' in a && !(a.v6.slice(0, 7).every((x) => x === 0) && a.v6[7] === 1)) {
    return prefixOf(a.v6, 3, 48)
  }
  return ipKeyOf(ip)
}

export const tooManyRequests = (retryAfterMs: number): HttpError =>
  new HttpError(429, 'rate_limited', 'too many messages: try again later', {
    'retry-after': String(Math.max(1, Math.ceil(retryAfterMs / 1000))),
  })
