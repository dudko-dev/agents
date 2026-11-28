// Who may call the worker: Cloud Tasks (and the Cloud Scheduler job of the sweep), and nobody
// else. A worker endpoint anyone can POST to is the classic hole of this design - it runs turns,
// ends sessions and deletes them - so every /tasks/* request is checked here BEFORE its body is
// read and before anything touches Firestore.
//
//   oidc          (production) Cloud Tasks signs each request with an OIDC identity token of the
//                 tasks' service account. Checked: the signature (RS256, Google's published
//                 keys), the issuer (Google), the AUDIENCE (this worker - a token minted for
//                 another service is refused), the service account's EMAIL (verified), the
//                 expiry. Cloud Run's own IAM check (roles/run.invoker, no unauthenticated
//                 access) stands in front of it; this is the second lock, and the only one where
//                 the service is public.
//   local-secret  (the emulator, tests) a shared secret in a header. LOCAL ONLY: the
//                 configuration refuses it unless SWARM_LOCAL=true, which is itself refused on
//                 Google Cloud (config.ts).
import { constantTimeEqual } from 'swarm-shared'
import { TASK_SECRET_HEADER } from './tasks.ts'

export const GOOGLE_ISSUERS: readonly string[] = [
  'https://accounts.google.com',
  'accounts.google.com',
]
export const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs'
// Clocks differ a little.
const SKEW_MS = 60_000

export interface IJwk {
  kid?: string
  kty?: string
  alg?: string
  n?: string
  e?: string
  use?: string
}

export type TaskAuth =
  | {
      mode: 'oidc'
      // What the token must be minted for (the worker's URL).
      audience: string
      // Who it must be minted to (the tasks' service account).
      serviceAccountEmail: string
      // The signing keys (default: Google's, fetched and cached).
      keys?: (refresh: boolean) => Promise<IJwk[]>
      now?: () => number
    }
  | { mode: 'local-secret'; secret: string }

const decoder = new TextDecoder()
const encoder = new TextEncoder()

const fromBase64Url = (text: string): Uint8Array | undefined => {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return undefined
  try {
    return new Uint8Array(Buffer.from(text, 'base64url'))
  } catch {
    return undefined
  }
}

const jsonOf = (part: string): Record<string, unknown> | undefined => {
  const bytes = fromBase64Url(part)
  if (!bytes) return undefined
  try {
    const v = JSON.parse(decoder.decode(bytes)) as unknown
    return v && typeof v === 'object' && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}

// Google's keys, cached for an hour; an unknown key id fetches them again (at most once a minute).
export const googleKeys = (
  o: { url?: string; fetch?: typeof fetch; now?: () => number } = {},
): ((refresh: boolean) => Promise<IJwk[]>) => {
  const now = o.now ?? Date.now
  let cached: { keys: IJwk[]; at: number } | undefined
  // One fetch at a time: the requests that arrive while it is under way share its answer (a burst
  // of tasks after a key rotation is one request to Google, not one each).
  let fetching: Promise<IJwk[]> | undefined
  const load = async (): Promise<IJwk[]> => {
    const res = await (o.fetch ?? fetch)(o.url ?? GOOGLE_JWKS_URL)
    if (!res.ok) {
      await res.body?.cancel().catch(() => {})
      if (cached) return cached.keys
      throw new Error(`the signing keys could not be fetched: HTTP ${res.status}`)
    }
    const body = (await res.json()) as { keys?: IJwk[] }
    cached = { keys: Array.isArray(body.keys) ? body.keys : [], at: now() }
    return cached.keys
  }
  return (refresh) => {
    const age = cached ? now() - cached.at : Infinity
    if (cached && (refresh ? age < 60_000 : age < 3_600_000)) {
      return Promise.resolve(cached.keys)
    }
    fetching ??= load().finally(() => {
      fetching = undefined
    })
    return fetching
  }
}

export type TokenRefusal =
  | 'no_token'
  | 'malformed'
  | 'algorithm'
  | 'unknown_key'
  | 'signature'
  | 'issuer'
  | 'audience'
  | 'email'
  | 'expired'

// Why an OIDC token is refused, or undefined when it is this worker's caller's.
export const oidcRefusal = async (
  token: string | undefined,
  auth: Extract<TaskAuth, { mode: 'oidc' }>,
  keys: (refresh: boolean) => Promise<IJwk[]>,
): Promise<TokenRefusal | undefined> => {
  if (!token) return 'no_token'
  const parts = token.split('.')
  if (parts.length !== 3) return 'malformed'
  const [h, p, s] = parts as [string, string, string]
  const header = jsonOf(h)
  const claims = jsonOf(p)
  const signature = fromBase64Url(s)
  if (!header || !claims || !signature) return 'malformed'
  // One algorithm: never `none`, never a symmetric one a public key could be passed off as.
  if (header.alg !== 'RS256') return 'algorithm'
  const kid = header.kid
  if (typeof kid !== 'string') return 'unknown_key'
  const find = async (refresh: boolean): Promise<IJwk | undefined> =>
    (await keys(refresh)).find((k) => k.kid === kid && k.kty === 'RSA')
  const jwk = (await find(false)) ?? (await find(true))
  if (!jwk) return 'unknown_key'
  let valid = false
  try {
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    )
    valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      signature,
      encoder.encode(`${h}.${p}`),
    )
  } catch {
    valid = false
  }
  if (!valid) return 'signature'
  if (typeof claims.iss !== 'string' || !GOOGLE_ISSUERS.includes(claims.iss)) return 'issuer'
  // Exactly this worker: a token Google minted for another audience is not for us.
  if (claims.aud !== auth.audience) return 'audience'
  if (claims.email !== auth.serviceAccountEmail || claims.email_verified !== true) return 'email'
  const now = (auth.now ?? Date.now)()
  if (typeof claims.exp !== 'number' || claims.exp * 1000 + SKEW_MS <= now) return 'expired'
  if (typeof claims.iat === 'number' && claims.iat * 1000 - SKEW_MS > now) return 'expired'
  return undefined
}

const digest = async (text: string): Promise<Uint8Array> =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text)))

// The check a worker runs on every /tasks/* request. Resolves to why it is refused (logged, never
// answered), or undefined.
export const createTaskVerifier = (
  auth: TaskAuth,
): ((request: Request) => Promise<TokenRefusal | undefined>) => {
  if (auth.mode === 'local-secret') {
    const expected = digest(auth.secret)
    return async (request) => {
      const given = request.headers.get(TASK_SECRET_HEADER)
      if (!given) return 'no_token'
      // Digests of both: the comparison takes the same time whatever was sent.
      return constantTimeEqual(await digest(given), await expected) ? undefined : 'signature'
    }
  }
  const keys = auth.keys ?? googleKeys()
  return async (request) => {
    const header = request.headers.get('authorization') ?? ''
    const match = /^Bearer ([A-Za-z0-9._-]+)$/.exec(header)
    return oidcRefusal(match?.[1], auth, keys)
  }
}
