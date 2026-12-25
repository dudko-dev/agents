// The gateway: the clients' only door, as a fetch-style handler - `(request: Request) =>
// Promise<Response>` over Web-standard APIs only (Request, Response, Headers, ReadableStream,
// TextEncoder, crypto), so every platform serves the SAME API: Node behind its adapter
// (examples/swarm's gateway.ts), Cloudflare Workers as it is, Cloud Run / Firebase Functions, Lambda
// behind an adapter. Stateless - any number of replicas: sessions and events live in the platform's
// services (platform.ts says what it must provide).
//
//   POST /sessions                          start a session (optionally with its first message)
//   POST /sessions/:id/messages             { text, id?, steer? } -> the session's inbox; `steer`:
//                                           into the running turn, at its next boundary
//   POST /sessions/:id/answers/:requestId   the answer         -> an item a parked turn waits for,
//                                           or one a child of it waits for (signalled to that child)
//   POST /sessions/:id/stop                 { end? }           -> stop the running turn
//   GET  /sessions/:id                      the session's state
//   GET  /sessions/:id/events?after=<cursor>  SSE: replay from the event log, then live
//   GET  /sessions/:id/subagents            the session's static subagent calls
//   GET  /sessions/:id/subagents/:itemId/events?after=<cursor>  SSE: one child's own stream
//   GET  /sessions/:id/pipelines            the session's pipeline calls
//   GET  /sessions/:id/pipelines/:itemId/events?after=<cursor>  SSE: a pipeline's own stream
//   GET  /sessions/:id/pipelines/:itemId/nodes/:nodeId/:visit/events?after=<cursor>
//                                           SSE: one node visit's own stream
//   GET  /healthz  /readyz                  no auth
//
// Who may call (IApiConfig.auth): `bearer` - shared operator tokens, every session; `none` - no
// check (a local try); `visitor` - the end users of one website (visitor.ts has the token format):
// a session belongs to the visitor who started it, and every route that names a session checks
// that FIRST - before anything else of the session is read - answering a session of someone else
// exactly as one that does not exist (404, the same body).
import { cleanPageContext, PAGE_CONTEXT_DEFAULT_MAX_CHARS } from './page-context-shared.ts'
import { answerKindOf, answerProblem } from './answers.ts'
import { formatCursor, parseCursor, type ICursor } from './cursor.ts'
import {
  corsHeaders,
  createBearerCheck,
  errorResponse,
  HttpError,
  jsonResponse,
  PROTOCOL_VERSION,
  PROTOCOL_VERSION_HEADER,
  readJson,
} from './http.ts'
import { errorMessage, type ILogger } from './log.ts'
import {
  BackendUnavailableError,
  ChildEndedError,
  SessionEndedError,
  SessionExistsError,
  SessionNotFoundError,
  type IEventFeed,
  type IParkedRow,
  type ISessionBackend,
  type IStreamRow,
} from './platform.ts'
import {
  childWorkflowIdOf,
  pipelineEventsPath,
  GRAPH_ITEM_ID,
  pipelineNodeStreamOf,
  pipelineStreamOf,
  subagentStreamOf,
} from './session-ids.ts'
import type { IAnswer, IUserMessage, TurnThinking } from './session-types.ts'
import {
  ANONYMOUS_TAG,
  cookieValue,
  createMemoryRateLimiter,
  ipKeyOf,
  networkKeyOf,
  QUERY_TOKEN_MAX_SECONDS,
  setCookieHeader,
  signAnonymousCookie,
  tooManyRequests,
  verifyVisitorCredential,
  VISITOR_TAG,
  visitorSettings,
  type IRateLimiter,
  type IRateRule,
  type IVisitorAuth,
  type Principal,
} from './visitor.ts'

export type GatewayAuth = { mode: 'bearer'; tokens: string[] } | { mode: 'none' } | IVisitorAuth

// The API's own settings (examples/swarm reads them from GATEWAY_AUTH / GATEWAY_TOKENS,
// CORS_ORIGINS, GATEWAY_MAX_BODY_BYTES, MESSAGE_MAX_CHARS and SSE_*).
export interface IApiConfig {
  auth: GatewayAuth
  corsOrigins: string[]
  maxBodyBytes: number
  messageMaxChars: number
  // The page context a message may carry (`context` of POST /sessions and /sessions/:id/messages):
  // the keys the operator allows, exact names - every other key is dropped. None (absent or empty)
  // = no context at all: a message's `context` is ignored. The values are cleaned and capped as
  // the core does (`contextMaxChars`, keys and values together, default 2000).
  contextKeys?: string[]
  contextMaxChars?: number
  // Per gateway instance: open streams (more: 503), the keep-alive comment of an idle stream, rows
  // per replay read.
  sse: { maxConnections: number; keepAliveMs: number; batch: number }
}

export const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
// A node visit's number in a route: 1 and up (the engine's maxNodeVisits is at most 100).
export const VISIT_PATTERN = /^[1-9][0-9]{0,2}$/

type Route =
  | { name: 'create' }
  | {
      name: 'message' | 'stop' | 'state' | 'events' | 'subagents' | 'pipelines'
      sessionId: string
    }
  | { name: 'answer'; sessionId: string; requestId: string }
  | { name: 'subagentEvents' | 'pipelineEvents'; sessionId: string; requestId: string }
  | {
      name: 'pipelineNodeEvents'
      sessionId: string
      requestId: string
      nodeId: string
      visit: string
    }
  | { name: 'healthz' | 'readyz' }

const ROUTES: { pattern: RegExp; method: string; route: (m: RegExpExecArray) => Route }[] = [
  { pattern: /^\/healthz$/, method: 'GET', route: () => ({ name: 'healthz' }) },
  { pattern: /^\/readyz$/, method: 'GET', route: () => ({ name: 'readyz' }) },
  { pattern: /^\/sessions$/, method: 'POST', route: () => ({ name: 'create' }) },
  {
    pattern: /^\/sessions\/([^/]+)$/,
    method: 'GET',
    route: (m) => ({ name: 'state', sessionId: m[1]! }),
  },
  {
    pattern: /^\/sessions\/([^/]+)\/messages$/,
    method: 'POST',
    route: (m) => ({ name: 'message', sessionId: m[1]! }),
  },
  {
    pattern: /^\/sessions\/([^/]+)\/answers\/([^/]+)$/,
    method: 'POST',
    route: (m) => ({ name: 'answer', sessionId: m[1]!, requestId: m[2]! }),
  },
  {
    pattern: /^\/sessions\/([^/]+)\/stop$/,
    method: 'POST',
    route: (m) => ({ name: 'stop', sessionId: m[1]! }),
  },
  {
    pattern: /^\/sessions\/([^/]+)\/events$/,
    method: 'GET',
    route: (m) => ({ name: 'events', sessionId: m[1]! }),
  },
  {
    pattern: /^\/sessions\/([^/]+)\/subagents$/,
    method: 'GET',
    route: (m) => ({ name: 'subagents', sessionId: m[1]! }),
  },
  {
    pattern: /^\/sessions\/([^/]+)\/subagents\/([^/]+)\/events$/,
    method: 'GET',
    route: (m) => ({ name: 'subagentEvents', sessionId: m[1]!, requestId: m[2]! }),
  },
  {
    pattern: /^\/sessions\/([^/]+)\/pipelines$/,
    method: 'GET',
    route: (m) => ({ name: 'pipelines', sessionId: m[1]! }),
  },
  {
    pattern: /^\/sessions\/([^/]+)\/pipelines\/([^/]+)\/events$/,
    method: 'GET',
    route: (m) => ({ name: 'pipelineEvents', sessionId: m[1]!, requestId: m[2]! }),
  },
  {
    pattern: /^\/sessions\/([^/]+)\/pipelines\/([^/]+)\/nodes\/([^/]+)\/([^/]+)\/events$/,
    method: 'GET',
    route: (m) => ({
      name: 'pipelineNodeEvents',
      sessionId: m[1]!,
      requestId: m[2]!,
      nodeId: m[3]!,
      visit: m[4]!,
    }),
  },
]

export type RouteMatch =
  { ok: true; route: Route } | { ok: false; status: 404 | 405; allow?: string }

export const matchRoute = (method: string, path: string): RouteMatch => {
  const hits = ROUTES.map((r) => ({ r, m: r.pattern.exec(path) })).filter((h) => h.m)
  if (hits.length === 0) {
    return { ok: false, status: 404 }
  }
  const hit = hits.find((h) => h.r.method === method)
  if (!hit) {
    return { ok: false, status: 405, allow: [...new Set(hits.map((h) => h.r.method))].join(', ') }
  }
  const route = hit.r.route(hit.m!)
  const ids = [
    'sessionId' in route ? route.sessionId : undefined,
    'requestId' in route ? route.requestId : undefined,
    'nodeId' in route ? route.nodeId : undefined,
  ]
  if (ids.some((id) => id !== undefined && !ID_PATTERN.test(id))) {
    return { ok: false, status: 404 }
  }
  if ('visit' in route && !VISIT_PATTERN.test(route.visit)) {
    return { ok: false, status: 404 }
  }
  return { ok: true, route }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v)

const objectBody = (body: unknown, required: boolean): Record<string, unknown> => {
  if (body === undefined && !required) {
    return {}
  }
  if (!isObject(body)) {
    throw new HttpError(400, 'invalid_body', 'the body must be a JSON object')
  }
  return body
}

export const messageOf = (
  body: Record<string, unknown>,
  field: string,
  maxChars: number,
  now: number,
): IUserMessage => {
  const text = body[field]
  if (typeof text !== 'string' || !text.trim()) {
    throw new HttpError(400, 'invalid_message', `"${field}" must be a non-empty string`)
  }
  if (text.length > maxChars) {
    throw new HttpError(413, 'message_too_long', `a message is limited to ${maxChars} characters`)
  }
  const id = body.id ?? crypto.randomUUID()
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
    throw new HttpError(400, 'invalid_id', `"id" must match ${ID_PATTERN}`)
  }
  const thinking = thinkingOf(body)
  return { id, text, at: now, ...(thinking ? { thinking } : {}) }
}

// The thinking levels a message may ask for (`"thinking"`): the cores' `RunOptions.thinking`.
export const TURN_THINKING_LEVELS: readonly TurnThinking[] = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
]

// A message's `thinking` (POST /sessions, POST /sessions/:id/messages): absent (the agent's
// config decides) or one of TURN_THINKING_LEVELS; anything else is a 400, never ignored.
export const thinkingOf = (body: Record<string, unknown>): TurnThinking | undefined => {
  const thinking = body.thinking
  if (thinking === undefined) {
    return undefined
  }
  if (typeof thinking !== 'string' || !TURN_THINKING_LEVELS.includes(thinking as TurnThinking)) {
    throw new HttpError(
      400,
      'invalid_thinking',
      `"thinking" must be one of ${TURN_THINKING_LEVELS.join(', ')}`,
    )
  }
  return thinking as TurnThinking
}

// A message's `steer` (POST /sessions/:id/messages): absent or a boolean.
export const steerOf = (body: Record<string, unknown>): boolean => {
  const steer = body.steer
  if (steer === undefined || steer === false) {
    return false
  }
  if (steer !== true) {
    throw new HttpError(400, 'invalid_steer', '"steer" must be a boolean')
  }
  return true
}

// A message's page context as the turn gets it, or undefined. Untrusted (the page, or the visitor,
// writes it): not an object = 400; the operator's `contextKeys` only (none = ignored), the core's
// own cleaning and caps (`cleanPageContext`, the same file as the core's), then the platform's
// check. Its keys are what the model is shown, never a policy input.
export const contextOf = (
  raw: unknown,
  config: Pick<IApiConfig, 'contextKeys' | 'contextMaxChars'>,
  check?: (context: PageContextRecord) => PageContextRecord | undefined,
): PageContextRecord | undefined => {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new HttpError(400, 'invalid_context', '"context" must be an object')
  }
  const keys = config.contextKeys ?? []
  if (keys.length === 0) return undefined
  const clean = cleanPageContext(raw, {
    include: keys,
    maxChars: config.contextMaxChars ?? PAGE_CONTEXT_DEFAULT_MAX_CHARS,
  })
  if (!clean) return undefined
  const record: PageContextRecord = Object.fromEntries(clean.entries)
  const checked = check ? check(record) : record
  if (!checked || typeof checked !== 'object') return undefined
  // What the check returns is held to the same rules: it narrows, it never widens.
  const again = cleanPageContext(checked, {
    include: keys,
    maxChars: config.contextMaxChars ?? PAGE_CONTEXT_DEFAULT_MAX_CHARS,
  })
  return again ? Object.fromEntries(again.entries) : undefined
}

const mapBackendError = (err: unknown): HttpError => {
  if (err instanceof HttpError) return err
  if (err instanceof SessionNotFoundError) return new HttpError(404, 'not_found', err.message)
  if (err instanceof SessionEndedError) return new HttpError(409, 'session_ended', err.message)
  if (err instanceof SessionExistsError) return new HttpError(409, 'session_exists', err.message)
  if (err instanceof ChildEndedError) {
    return new HttpError(404, 'not_found', 'nothing waits for that item any more')
  }
  if (err instanceof BackendUnavailableError) {
    // What the store said stays in the log (the handler logs every 5xx it maps): it may name
    // hosts, accounts, tables. The client learns only that it should try again.
    return new HttpError(503, 'unavailable', UNAVAILABLE_MESSAGE, { 'retry-after': '2' })
  }
  return new HttpError(500, 'internal', 'internal error')
}

export const UNAVAILABLE_MESSAGE = 'the service is unavailable: try again shortly'

const SSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-store, no-transform',
  connection: 'keep-alive',
  'x-content-type-options': 'nosniff',
  // Proxies that buffer (nginx) would hold the stream back.
  'x-accel-buffering': 'no',
}

const encoder = new TextEncoder()

export interface IGatewayDeps {
  config: IApiConfig
  backend: ISessionBackend
  feed: IEventFeed
  log: ILogger
  now?: () => number
  // The name the log gives the platform's store when a read the gateway makes itself fails (a
  // parked item, a session's calls): `<storeName>: <the error>` - the client gets a 503 that names
  // nothing. examples/swarm: 'postgres'.
  storeName?: string
  // GatewayAuth `visitor`: where the rate buckets live (default: this instance's memory), and the
  // client's address for the per-address rule (none: that rule is not applied). Take the address
  // only from what the platform vouches for (Cloudflare's `cf-connecting-ip`, the socket), never
  // from a header a client can set.
  rateLimiter?: IRateLimiter
  clientIp?: (request: Request) => string | undefined
  // A platform's own admission of a write that can make the model work (create, message, answer):
  // run AFTER the credential, the session's owner and the caller's own buckets (visitor, address,
  // network) - so a request that fails any of them spends nothing here (a captcha, a daily budget,
  // a cap per session) - and BEFORE the buckets every visitor shares, so a request it refuses
  // spends nothing of those. It refuses by throwing an HttpError (its status, code and message
  // reach the client); any other error refuses too, as a 503 that names nothing (the log has it):
  // never an open door. The body is not read yet: it must not be read here.
  // It may return a function that gives back what it counted for this request: called when an
  // every-visitor bucket then refuses it (or that bucket's limiter cannot be reached). Its failure
  // is logged; the refusal stands.
  admit?: (o: IAdmission) => Promise<void | AdmissionGiveBack>
  // Request headers the platform's own checks read (e.g. `admit`'s captcha token), allowed by
  // CORS's preflight besides the API's own: a browser on a listed origin sends them only then.
  // Lowercase header names; anything else refuses to start.
  corsAllowHeaders?: readonly string[]
  // A platform's own check of a message's page context, after the allowlist and the caps (e.g. a
  // path checked against the site's known pages): what it returns is what the turn gets
  // (`undefined` = none). A throw drops the context (logged), never the message.
  checkContext?: (context: PageContextRecord, o: IContextCheck) => PageContextRecord | undefined
  // Whether a message may ask to steer the running turn (`"steer": true`). Default: yes. A
  // gateway whose guards look at a turn's input only (a classifier in front of a fresh run, as
  // examples/support-cloudflare's) says false: a steered message would reach the model past them.
  steer?: boolean
}

export type AdmissionGiveBack = () => Promise<void>

export type PageContextRecord = Record<string, string | number | boolean>

export interface IContextCheck {
  principal: Principal
  // The session it goes to; absent for a session being started.
  sessionId?: string
}

export interface IAdmission {
  principal: Principal
  request: Request
  route: 'create' | 'message' | 'answer'
  // The session the request names (message, answer): already shown to be the caller's.
  sessionId?: string
}

// What authentication made of a request: who calls, and a cookie to set on the answer (an
// anonymous visitor named now, or one whose cookie is renewed).
export interface IAuthenticated {
  principal: Principal
  setCookie?: string
}

const unauthorized = (message = 'a valid bearer token is required'): HttpError =>
  new HttpError(401, 'unauthorized', message, {
    'www-authenticate': 'Bearer',
  })

const QUERY_TOKEN_RULE = `a token in ?access_token= must be a visitor token bound to one session that expires within ${QUERY_TOKEN_MAX_SECONDS} seconds (a URL ends up in logs); send any other credential in the Authorization header`

// The answer to a session a visitor may not reach - the same whether it is someone else's or there
// is none: nothing tells the two apart.
export const notYourSession = (sessionId: string): HttpError =>
  new HttpError(404, 'not_found', `no session ${sessionId}`)

const answerNotAllowed = (kind?: string): HttpError =>
  new HttpError(
    403,
    'answer_not_allowed',
    kind
      ? `a visitor may not answer an item of kind "${kind}": the operator answers it`
      : 'a visitor may not answer parked items: the operator answers them',
  )

const isStreamRoute = (name: string): boolean =>
  name === 'events' ||
  name === 'subagentEvents' ||
  name === 'pipelineEvents' ||
  name === 'pipelineNodeEvents'

// Who calls (throws the HttpError to answer): the one check of every mode, used by the handler and
// by a platform that routes a request on before the handler sees it (the Cloudflare Worker's
// streams). `route`: the matched route's name.
export const createAuthenticator = (
  config: Pick<IApiConfig, 'auth' | 'corsOrigins'>,
  now: () => number = Date.now,
): ((request: Request, route: string) => Promise<IAuthenticated>) => {
  const auth = config.auth
  if (auth.mode === 'none') {
    return async () => ({ principal: { kind: 'operator' } })
  }
  if (auth.mode === 'bearer') {
    const check = createBearerCheck(auth.tokens)
    return async (request) => {
      if (!(await check(request.headers.get('authorization') ?? undefined))) throw unauthorized()
      return { principal: { kind: 'operator' } }
    }
  }
  const v = visitorSettings(auth)
  if (config.corsOrigins.includes('*')) {
    throw new Error('visitor auth: CORS origins must be listed exactly (no "*")')
  }
  const operator = createBearerCheck(v.operatorTokens)
  const verifyOptions = () => ({
    secrets: v.secrets,
    nowSeconds: Math.floor(now() / 1000),
    maxLifetimeSeconds: v.maxLifetimeSeconds,
    clockSkewSeconds: v.clockSkewSeconds,
  })
  const visitorToken = async (token: string): Promise<IAuthenticated> => {
    const r = await verifyVisitorCredential(token, VISITOR_TAG, verifyOptions())
    if (!r.ok) throw unauthorized()
    return {
      principal: {
        kind: 'visitor',
        userId: r.claims.userId,
        via: 'token',
        ...(r.claims.sessionId ? { sessionId: r.claims.sessionId } : {}),
      },
    }
  }
  const newCookie = async (userId: string): Promise<string> => {
    const a = v.anonymous!
    const value = await signAnonymousCookie(
      v.signingSecret,
      userId,
      Math.floor(now() / 1000) + a.ttlSeconds,
    )
    return setCookieHeader(a.cookieName, value, a.ttlSeconds, a.sameSite)
  }
  return async (request, route) => {
    const header = request.headers.get('authorization')
    if (header !== null) {
      // An explicit credential is the one that counts: a bad one is never replaced by the cookie.
      const m = /^Bearer[ ]+([^ ]+)[ ]*$/i.exec(header)
      if (!m) throw unauthorized()
      if (m[1]!.startsWith(`${VISITOR_TAG}.`)) return visitorToken(m[1]!)
      if (!(await operator(header))) throw unauthorized()
      return { principal: { kind: 'operator' } }
    }
    // An EventSource sends no header: a stream takes the token from its URL too - only a visitor
    // token bound to one session and short-lived, since a URL lands in access logs (Workers Logs,
    // a proxy's): never an operator token, never one that reaches every session of a visitor.
    const query = isStreamRoute(route)
      ? new URL(request.url).searchParams.get('access_token')
      : null
    if (query !== null) {
      if (!query.startsWith(`${VISITOR_TAG}.`)) throw unauthorized(QUERY_TOKEN_RULE)
      const r = await verifyVisitorCredential(query, VISITOR_TAG, verifyOptions())
      if (!r.ok) throw unauthorized()
      if (
        r.claims.sessionId === undefined ||
        r.claims.expiresAt - Math.floor(now() / 1000) > QUERY_TOKEN_MAX_SECONDS
      ) {
        throw unauthorized(QUERY_TOKEN_RULE)
      }
      return {
        principal: {
          kind: 'visitor',
          userId: r.claims.userId,
          sessionId: r.claims.sessionId,
          via: 'token',
        },
      }
    }
    if (!v.anonymous) throw unauthorized()
    // The cookie goes with ANY request to this host, a cross-site one included: from an origin
    // that is neither listed nor the gateway's own, it is not taken.
    const origin = request.headers.get('origin')
    if (
      origin !== null &&
      !config.corsOrigins.includes(origin) &&
      origin !== new URL(request.url).origin
    ) {
      throw new HttpError(403, 'origin_not_allowed', 'this origin may not use the visitor cookie')
    }
    const value = cookieValue(request.headers.get('cookie'), v.anonymous.cookieName)
    const r = value
      ? await verifyVisitorCredential(value, ANONYMOUS_TAG, {
          ...verifyOptions(),
          maxLifetimeSeconds: v.anonymous.ttlSeconds,
        })
      : undefined
    if (r?.ok) {
      const userId = r.claims.userId
      // Past half its life, the cookie is renewed (not on a stream: its headers are gone early).
      const renew =
        !isStreamRoute(route) &&
        r.claims.expiresAt - Math.floor(now() / 1000) < v.anonymous.ttlSeconds / 2
      return {
        principal: { kind: 'visitor', userId, via: 'cookie' },
        ...(renew ? { setCookie: await newCookie(userId) } : {}),
      }
    }
    // No valid cookie (none, expired, tampered): only a new session names a new visitor.
    if (route !== 'create') throw unauthorized()
    const userId = `anon-${crypto.randomUUID()}`
    return {
      principal: { kind: 'visitor', userId, via: 'cookie' },
      setCookie: await newCookie(userId),
    }
  }
}

export interface IGatewayHandler {
  // One request, one answer: JSON, or an event stream (a Response whose body is the SSE stream).
  // Never rejects: every failure is an answer (a 500 says only "internal error"; the log has it).
  fetch: (request: Request) => Promise<Response>
  // Ends every open event stream (shutdown); the clients reconnect to another replica.
  closeStreams: () => void
}

export const createGatewayHandler = (deps: IGatewayDeps): IGatewayHandler => {
  const { config, backend, feed, log } = deps
  // A message's page context (contextOf): the platform's check runs here, a throw of it logged and
  // the context dropped - never the message.
  const messageContext = (
    body: Record<string, unknown>,
    principal: Principal,
    sessionId?: string,
  ): PageContextRecord | undefined => {
    const check = deps.checkContext
    return contextOf(
      body.context,
      config,
      check
        ? (context) => {
            try {
              return check(context, {
                principal,
                ...(sessionId !== undefined ? { sessionId } : {}),
              })
            } catch (err) {
              log.warn('page context check failed; the context is dropped', {
                error: errorMessage(err),
              })
              return undefined
            }
          }
        : undefined,
    )
  }
  const withContext = (message: IUserMessage, context: PageContextRecord | undefined) =>
    context ? { ...message, context } : message
  const now = deps.now ?? Date.now
  const storeName = deps.storeName ?? 'store'
  const authenticate = createAuthenticator(config, now)
  const visitor = config.auth.mode === 'visitor' ? visitorSettings(config.auth) : undefined
  const credentials = Boolean(visitor)
  const extraHeaders = deps.corsAllowHeaders ?? []
  for (const h of extraHeaders) {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(h))
      throw new Error(`corsAllowHeaders: not a header name: ${h}`)
  }
  if (visitor && !backend.ownerOf) {
    throw new Error('visitor auth needs a backend that records owners (ISessionBackend.ownerOf)')
  }
  const limiter = deps.rateLimiter ?? createMemoryRateLimiter(now)
  const streams = new Set<AbortController>()
  // The store reads of the gateway: a failure is an outage for the client (503).
  const unavailableOn = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn()
    } catch (err) {
      if (err instanceof HttpError) throw err
      throw new BackendUnavailableError(`${storeName}: ${errorMessage(err)}`)
    }
  }
  const parkedItem = (sessionId: string, itemId: string) =>
    unavailableOn(() => backend.parkedItem(sessionId, itemId))
  const sessionExists = (sessionId: string) => unavailableOn(() => backend.exists(sessionId))

  // A visitor reaches only a session it started (and, with a session-bound token, only that one).
  // Checked before anything else of the session is read; a session of someone else, one with no
  // owner (started by an operator) and one that does not exist answer the same 404.
  const ownSession = async (p: Principal, sessionId: string): Promise<void> => {
    if (p.kind === 'operator') return
    if (p.sessionId !== undefined && p.sessionId !== sessionId) throw notYourSession(sessionId)
    const owner = await unavailableOn(() => backend.ownerOf!(sessionId))
    if (owner === undefined || owner !== p.userId) throw notYourSession(sessionId)
  }

  // One token of each bucket, in order, or 429. A limiter that cannot be reached refuses (503):
  // never an open door.
  const takeEach = async (checks: [string, IRateRule][]): Promise<void> => {
    for (const [key, rule] of checks) {
      const d = await unavailableOn(() => limiter.take(key, rule))
      if (!d.ok) throw tooManyRequests(d.retryAfterMs)
    }
  }
  // A visitor's write that can make the model work draws from two sets of buckets. The caller's
  // own come BEFORE the platform's admission.
  const callerLimits = async (p: Principal, request: Request): Promise<void> => {
    if (p.kind !== 'visitor' || !visitor) return
    const ip = deps.clientIp?.(request)
    const rate = visitor.rate
    const checks: [string, IRateRule][] = []
    // The narrowest bucket first: a request refused for the user spends nothing of the address,
    // one refused for the address nothing of the network.
    if (rate.perUser) checks.push([`user:${p.userId}`, rate.perUser])
    if (ip) {
      const ipKey = ipKeyOf(ip)
      if (rate.perIp) checks.push([`ip:${ipKey}`, rate.perIp])
      // An IPv4 address is its own network: that bucket would only repeat the address'.
      const netKey = networkKeyOf(ip)
      if (rate.perNetwork && netKey !== ipKey) checks.push([`net:${netKey}`, rate.perNetwork])
    }
    await takeEach(checks)
  }
  // The buckets every visitor shares, AFTER the admission: only a request it accepted spends them.
  const sharedLimits = async (p: Principal): Promise<void> => {
    if (p.kind !== 'visitor' || !visitor) return
    const rate = visitor.rate
    const checks: [string, IRateRule][] = []
    if (rate.global) checks.push(['all:minute', rate.global])
    if (rate.globalDay) checks.push(['all:day', rate.globalDay])
    await takeEach(checks)
  }
  const maxChars = (p: Principal): number =>
    p.kind === 'visitor' && visitor?.messageMaxChars !== undefined
      ? Math.min(visitor.messageMaxChars, config.messageMaxChars)
      : config.messageMaxChars
  // A visitor does not choose how hard the model thinks, unless the operator lets visitors: the
  // field is taken off, as if it had not been sent.
  const askedBy = (p: Principal, body: Record<string, unknown>): Record<string, unknown> =>
    p.kind === 'visitor' && !visitor?.allowThinking ? { ...body, thinking: undefined } : body

  // The body of one open stream: replay from the cursor, then live through the subscription
  // (taken BEFORE the first read, so nothing stored meanwhile is missed), a keep-alive comment on
  // an idle one. Backpressure: a frame waits until the reader has taken the one before it - as a
  // node:http write waits for 'drain'. The client going away is the body's `cancel` (what a
  // platform does with a response nobody reads any more) or the request's `signal`;
  // closeStreams() ends it too.
  const eventStream = (
    request: Request,
    sessionId: string,
    from: ICursor,
  ): ReadableStream<Uint8Array> => {
    const sub = feed.subscribe(sessionId)
    const ac = new AbortController()
    streams.add(ac)
    const gone = (): void => ac.abort()
    if (request.signal.aborted) {
      ac.abort()
    } else {
      request.signal.addEventListener('abort', gone, { once: true })
    }
    // The writer waiting for the reader: woken by a pull, or by the end of the stream.
    let wake: (() => void) | undefined
    const pulled = (): void => {
      const w = wake
      wake = undefined
      w?.()
    }
    ac.signal.addEventListener('abort', pulled, { once: true })

    const pump = async (controller: ReadableStreamDefaultController<Uint8Array>): Promise<void> => {
      let cursor = from
      const write = async (text: string): Promise<void> => {
        if (ac.signal.aborted) {
          return
        }
        controller.enqueue(encoder.encode(text))
        while ((controller.desiredSize ?? 0) <= 0 && !ac.signal.aborted) {
          await new Promise<void>((resolve) => {
            wake = resolve
          })
        }
      }
      try {
        await write('retry: 2000\n\n')
        while (!ac.signal.aborted) {
          const rows = await feed.after(sessionId, cursor, config.sse.batch)
          for (const row of rows) {
            if (ac.signal.aborted) break
            await write(sseFrame(row))
            cursor = row.cursor
          }
          if (rows.length === config.sse.batch) {
            continue
          }
          const woke = await sub.wait(config.sse.keepAliveMs, ac.signal)
          if (woke === 'closed') break
          if (woke === 'timeout') await write(': keep-alive\n\n')
        }
      } catch (err) {
        log.warn('event stream ended on an error', {
          sessionId,
          cursor: formatCursor(cursor),
          error: errorMessage(err),
        })
      } finally {
        sub.close()
        streams.delete(ac)
        request.signal.removeEventListener('abort', gone)
        try {
          controller.close()
        } catch {
          // Cancelled by the reader: there is nothing left to close.
        }
      }
    }

    return new ReadableStream<Uint8Array>({
      start: (controller) => {
        void pump(controller)
      },
      pull: () => pulled(),
      cancel: () => ac.abort(),
    })
  }

  // One stream: a session's, or a child's own (its stream id in place of a session's).
  const events = async (
    request: Request,
    sessionId: string,
    url: URL,
    cors: Record<string, string>,
    exists: () => Promise<boolean> = () => backend.exists(sessionId),
  ): Promise<Response> => {
    // A reconnecting EventSource sends Last-Event-ID; it wins over the URL's `after`.
    const lastId = request.headers.get('last-event-id')
    const parsed = parseCursor(
      lastId !== null && lastId.trim() ? lastId : url.searchParams.get('after'),
    )
    if (!parsed.ok) {
      throw new HttpError(400, 'invalid_cursor', parsed.error)
    }
    if (feed.open() >= config.sse.maxConnections) {
      throw new HttpError(503, 'too_many_streams', 'too many open event streams', {
        'retry-after': '5',
      })
    }
    if (!(await exists())) {
      throw new HttpError(404, 'not_found', `no such stream: ${sessionId}`)
    }
    return new Response(eventStream(request, sessionId, parsed.cursor), {
      status: 200,
      headers: { ...cors, ...SSE_HEADERS },
    })
  }

  // An answer to an item that has no row (yet). The turn's `tool.approval-requested` /
  // `user.question-asked` reaches the stream before the platform records the park, so a client
  // that answers at once would get a 404 for an item a moment from existing. Taken when the
  // SESSION can be the authority for it - every platform's single writer keeps an answer that
  // comes while its turn runs (session-state.ts `acceptAnswer`: 'early') and checks it against
  // the real item when the turn parks (a wrong kind, an item a child answers: dropped there):
  //   - the turn is parked and names the item (its row is being written): the item's own kind;
  //   - a turn runs: the kind the answer's SHAPE says (`answerKindOf`; the shapes share no key) -
  //     a visitor's kinds and the per-kind check hold for it as for a recorded item - and the
  //     202 says `held: true`.
  // Anything else (idle, ended, a parked turn that does not name it): undefined - unknown (404).
  const early = async (
    p: Principal,
    sessionId: string,
    requestId: string,
    value: unknown,
    cors: Record<string, string>,
  ): Promise<Response | undefined> => {
    const view = await backend.state(sessionId)
    let kind: 'approval' | 'tool' | undefined
    let held = false
    if (view.status === 'parked') {
      const request = view.parked?.requests.find((x) => x.requestId === requestId)
      if (!request) return undefined
      if (request.subagent) {
        throw new HttpError(409, 'answered_by_subagent', `a subagent answers ${requestId}`)
      }
      if (request.pipeline) {
        throw new HttpError(409, 'answered_by_pipeline', `a pipeline answers ${requestId}`)
      }
      if (view.parked?.answered.includes(requestId)) {
        throw new HttpError(409, 'already_answered', `${requestId} is answered already`)
      }
      kind = request.kind
    } else if (view.status === 'running') {
      kind = answerKindOf(value)
      held = true
      if (!kind) {
        throw new HttpError(
          400,
          'invalid_answer',
          'an answer is { "approved": true | false, "reason"?: "..." } or { "output": <JSON> } / { "error": "..." }',
        )
      }
    } else {
      return undefined
    }
    if (p.kind === 'visitor' && !visitor?.answerKinds.includes(kind)) {
      throw answerNotAllowed(kind)
    }
    const problem = answerProblem(kind, value)
    if (problem) {
      throw new HttpError(400, 'invalid_answer', problem)
    }
    await backend.answer(sessionId, { requestId, value, at: now() })
    return jsonResponse(202, { requestId, kind, ...(held ? { held: true } : {}) }, cors)
  }

  const route = async (
    request: Request,
    url: URL,
    corsIn: Record<string, string>,
  ): Promise<Response> => {
    let cors = corsIn
    const match = matchRoute(request.method, url.pathname)
    if (!match.ok) {
      throw new HttpError(
        match.status,
        match.status === 404 ? 'not_found' : 'method_not_allowed',
        match.status === 404 ? 'no such route' : 'method not allowed',
        match.allow ? { allow: match.allow } : {},
      )
    }
    const r = match.route
    if (r.name === 'healthz') {
      return jsonResponse(200, { status: 'ok' }, cors)
    }
    if (r.name === 'readyz') {
      const checks: Record<string, string> = { events: feed.ready() ? 'ok' : 'down' }
      try {
        await backend.ready()
        checks.backend = 'ok'
      } catch (err) {
        // Unauthenticated: one word for the client, the detail in the log.
        checks.backend = 'down'
        log.warn('not ready: the backend', { error: errorMessage(err) })
      }
      const ok = Object.values(checks).every((v) => v === 'ok')
      return jsonResponse(ok ? 200 : 503, { status: ok ? 'ready' : 'not ready', checks }, cors)
    }
    const { principal: p, setCookie } = await authenticate(request, r.name)
    if (setCookie) cors = { ...cors, 'set-cookie': setCookie }
    if ('sessionId' in r) {
      await ownSession(p, r.sessionId)
    }
    // A visitor answers only the kinds the operator lets visitors answer (none by default): an
    // approval gates a tool call the visitor's own message asked for, a `tool` answer IS a tool's
    // output. Refused before anything is spent or read when the visitor may answer nothing.
    if (r.name === 'answer' && p.kind === 'visitor' && visitor?.answerKinds.length === 0) {
      throw answerNotAllowed()
    }
    if (r.name === 'create' || r.name === 'message' || r.name === 'answer') {
      await callerLimits(p, request)
      let giveBack: void | AdmissionGiveBack = undefined
      const admit = deps.admit
      if (admit) {
        const route = r.name
        const sessionId = 'sessionId' in r ? r.sessionId : undefined
        giveBack = await unavailableOn(() =>
          admit({
            principal: p,
            request,
            route,
            ...(sessionId !== undefined ? { sessionId } : {}),
          }),
        )
      }
      try {
        await sharedLimits(p)
      } catch (err) {
        try {
          await giveBack?.()
        } catch (e) {
          log.warn('the admission was not given back', { error: errorMessage(e) })
        }
        throw err
      }
    }
    switch (r.name) {
      case 'create': {
        const body = objectBody(await readJson(request, config.maxBodyBytes), false)
        // A new session has no running turn to steer: a `steer` here is a mistake, said so.
        if (body.steer !== undefined && body.steer !== false) {
          throw new HttpError(
            400,
            'steer_not_here',
            'a new session has no running turn: "steer" is for POST /sessions/:id/messages',
          )
        }
        const first =
          body.message !== undefined
            ? withContext(
                messageOf(askedBy(p, body), 'message', maxChars(p), now()),
                messageContext(body, p),
              )
            : undefined
        let sessionId: string = crypto.randomUUID()
        if (p.kind === 'visitor' && p.sessionId !== undefined) {
          // A session-bound token starts the session it names - once, and never one that is
          // there already: someone else's, or an operator's (which has no owner).
          sessionId = p.sessionId
          if (
            (await unavailableOn(() => backend.ownerOf!(sessionId))) !== undefined ||
            (await sessionExists(sessionId))
          ) {
            throw new SessionExistsError(sessionId)
          }
        }
        if (p.kind === 'visitor') {
          await backend.create(sessionId, first, p.userId)
        } else {
          await backend.create(sessionId, first)
        }
        return jsonResponse(
          201,
          { sessionId, ...(first ? { messageId: first.id } : {}) },
          { ...cors, location: `/sessions/${sessionId}` },
        )
      }
      case 'message': {
        const body = objectBody(await readJson(request, config.maxBodyBytes), true)
        const steer = steerOf(body)
        if (steer && deps.steer === false) {
          throw new HttpError(
            400,
            'steer_not_allowed',
            'this gateway does not take messages into a running turn: send it without "steer"',
          )
        }
        const message = withContext(
          messageOf(askedBy(p, body), 'text', maxChars(p), now()),
          messageContext(body, p, r.sessionId),
        )
        // Offered to the running turn if one runs (the session decides, in its single writer);
        // else an ordinary message. The answer says what was decided when the backend knows
        // (`steer: false`: no turn ran, it is an ordinary message); a backend that only signals
        // says nothing, and `steer: true` is what was asked. The stream says which either way:
        // the turn's `message.queued` / `message.delivered` with this `messageId`, or a later
        // `turn.started` naming it.
        const decided = await backend.message(
          r.sessionId,
          steer ? { ...message, steer: true } : message,
        )
        return jsonResponse(
          202,
          {
            messageId: message.id,
            ...(steer ? { steer: decided === 'queued' ? false : true } : {}),
          },
          cors,
        )
      }
      case 'answer': {
        const value = objectBody(await readJson(request, config.maxBodyBytes), true)
        const item = await parkedItem(r.sessionId, r.requestId)
        const missing = (): HttpError =>
          new HttpError(
            404,
            'not_found',
            `no parked turn of session ${r.sessionId} waits for ${r.requestId}`,
          )
        // No row yet: the item may not be on record yet (the turn's event that names it reaches
        // the stream BEFORE the platform records the park). Held for the session when its turn
        // could ask it - see `early` - else unknown.
        if (!item) {
          const held = await early(p, r.sessionId, r.requestId, value, cors)
          if (held) return held
          throw missing()
        }
        // The row is the session's (the lookup is by session; checked again), and still open.
        if (item.sessionId !== r.sessionId || item.state === 'cancelled') {
          throw missing()
        }
        // A child's item: the answer goes to the child that waits for it - once it is shown to
        // be a child of THIS session's parked turn: the call it answers is the session's too,
        // and the child's workflow id is the one the session named it with (childOwnerOf).
        // Anything else is unknown.
        let owner: string | undefined
        if (item.owner) {
          const parent = await parkedItem(r.sessionId, item.owner.itemId)
          owner =
            parent && parent.sessionId === r.sessionId
              ? childOwnerOf(r.sessionId, item, parent)
              : undefined
          if (!owner) {
            throw missing()
          }
        }
        if (p.kind === 'visitor' && !visitor?.answerKinds.includes(item.kind)) {
          throw answerNotAllowed(item.kind)
        }
        if (item.state === 'answered') {
          throw new HttpError(409, 'already_answered', `${r.requestId} is answered already`)
        }
        if (item.answeredBy === 'subagent') {
          throw new HttpError(
            409,
            'answered_by_subagent',
            `a subagent answers ${r.requestId}; stop the turn to give up on it`,
          )
        }
        if (item.answeredBy === 'pipeline') {
          throw new HttpError(
            409,
            'answered_by_pipeline',
            `a pipeline answers ${r.requestId}; stop the turn to give up on it`,
          )
        }
        const problem = answerProblem(item.kind, value)
        if (problem) {
          throw new HttpError(400, 'invalid_answer', problem)
        }
        const answer: IAnswer = { requestId: r.requestId, value, at: now() }
        if (owner) {
          await backend.answerChild(r.sessionId, owner, answer)
        } else {
          await backend.answer(r.sessionId, answer)
        }
        return jsonResponse(
          202,
          {
            requestId: r.requestId,
            kind: item.kind,
            ...(owner && item.owner ? { child: childOf(item.owner) } : {}),
          },
          cors,
        )
      }
      case 'stop': {
        const body = objectBody(await readJson(request, config.maxBodyBytes), false)
        if (body.end !== undefined && typeof body.end !== 'boolean') {
          throw new HttpError(400, 'invalid_body', '"end" must be a boolean')
        }
        await backend.stop(r.sessionId, { ...(body.end ? { end: true } : {}), at: now() })
        return jsonResponse(202, { stopping: true, ...(body.end ? { ending: true } : {}) }, cors)
      }
      case 'state': {
        const view = await backend.state(r.sessionId)
        // A backend's answer that is not an object stays what it is (no JSON: a 500).
        const body =
          view && typeof view === 'object' ? { ...view, protocolVersion: PROTOCOL_VERSION } : view
        return jsonResponse(200, body, cors)
      }
      case 'events': {
        return events(request, r.sessionId, url, cors)
      }
      case 'subagents': {
        if (!(await sessionExists(r.sessionId))) {
          throw new HttpError(404, 'not_found', `no session ${r.sessionId}`)
        }
        const rows = await unavailableOn(() => backend.subagents(r.sessionId))
        return jsonResponse(200, { subagents: rows.map((row) => subagentView(row)) }, cors)
      }
      case 'subagentEvents': {
        const stream = subagentStreamOf(r.sessionId, r.requestId)
        return events(request, stream, url, cors, async () => {
          const item = await parkedItem(r.sessionId, r.requestId)
          return item?.answeredBy === 'subagent'
        })
      }
      case 'pipelines': {
        if (!(await sessionExists(r.sessionId))) {
          throw new HttpError(404, 'not_found', `no session ${r.sessionId}`)
        }
        const rows = await unavailableOn(() => backend.pipelines(r.sessionId))
        return jsonResponse(200, { pipelines: rows.map((row) => pipelineView(row)) }, cors)
      }
      case 'pipelineEvents':
      case 'pipelineNodeEvents': {
        // The pipeline's own stream, or one visit of one of its nodes: either way the item must
        // be one a pipeline answers. A visit that has not started (or never will) is an empty
        // stream that waits, as a child's stream does before its run begins.
        const stream =
          r.name === 'pipelineNodeEvents'
            ? pipelineNodeStreamOf(r.sessionId, r.requestId, r.nodeId, Number(r.visit))
            : pipelineStreamOf(r.sessionId, r.requestId)
        // A node visit of an orchestrated turn's graph (`graph-<turn>`): no item answers it - the
        // graph is the turn itself; the session's own stream has its events. Its visits' streams
        // are the session's (keyed under it), so the session existing is the check; the graph's
        // own stream is the session's, never served here.
        if (GRAPH_ITEM_ID.test(r.requestId)) {
          if (r.name !== 'pipelineNodeEvents') {
            throw new HttpError(404, 'not_found', `no such stream: ${stream}`)
          }
          return events(request, stream, url, cors, () => sessionExists(r.sessionId))
        }
        return events(request, stream, url, cors, async () => {
          const item = await parkedItem(r.sessionId, r.requestId)
          return item?.answeredBy === 'pipeline'
        })
      }
    }
  }

  // Every answer names the protocol's version (a header: the event stream's too, and errors).
  const versioned = (response: Response): Response => {
    try {
      response.headers.set(PROTOCOL_VERSION_HEADER, PROTOCOL_VERSION)
    } catch {
      // Immutable headers (a platform's own Response): the answer goes as it is.
    }
    return response
  }

  return {
    // A preflight (OPTIONS) is CORS's, not a route of the API: it carries CORS's headers only.
    fetch: async (request) =>
      request.method === 'OPTIONS' ? respond(request) : versioned(await respond(request)),
    closeStreams: () => {
      for (const ac of streams) ac.abort()
    },
  }

  async function respond(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const origin = request.headers.get('origin') ?? undefined
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: corsHeaders(origin, config.corsOrigins, true, credentials, extraHeaders),
      })
    }
    const cors = corsHeaders(origin, config.corsOrigins, false, credentials)
    try {
      return await route(request, url, cors)
    } catch (err) {
      const httpErr = mapBackendError(err)
      if (httpErr.status >= 500 && !(err instanceof HttpError)) {
        log.error('request failed', { path: url.pathname, error: errorMessage(err) })
      }
      return errorResponse(
        new HttpError(httpErr.status, httpErr.code, httpErr.message, {
          ...cors,
          ...httpErr.headers,
          // A refused body may be half read: do not reuse the connection.
          ...(httpErr.status === 413 ? { connection: 'close' } : {}),
        }),
      )
    }
  }
}

// The child workflow an item of a child's own park goes to - or undefined when it cannot be shown
// to be a child of the request's session. The workflow id is never taken from the item's row
// alone: it is recomputed from the session of the REQUEST (`sessionId`, not a row's), the parked
// turn's item the child answers (`parent`: its run and its id) and, for a pipeline node visit, the
// node and the visit - the same function the session named the child with - and must equal the
// owner the row names. The parent must be a call of the child's kind, in the same turn. (The
// route checks first that both rows are the session's.)
export const childOwnerOf = (
  sessionId: string,
  item: IParkedRow,
  parent: IParkedRow | undefined,
): string | undefined => {
  const owner = item.owner
  if (!owner || !parent) {
    return undefined
  }
  if (parent.itemId !== owner.itemId || parent.turn !== item.turn) {
    return undefined
  }
  const node =
    owner.nodeId !== undefined && owner.visit !== undefined
      ? { nodeId: owner.nodeId, visit: owner.visit }
      : undefined
  if (owner.nodeId !== undefined || owner.visit !== undefined) {
    if (!node || parent.answeredBy !== 'pipeline') return undefined
  } else if (parent.answeredBy !== 'subagent') {
    return undefined
  }
  const expected = childWorkflowIdOf(sessionId, parent.runId, parent.itemId, node)
  return expected === owner.workflowId ? expected : undefined
}

// Which child an answer went to (the 202's `child`).
const childOf = (owner: NonNullable<IParkedRow['owner']>): Record<string, unknown> => ({
  itemId: owner.itemId,
  workflowId: owner.workflowId,
  ...(owner.nodeId !== undefined ? { nodeId: owner.nodeId, visit: owner.visit } : {}),
})

// A static subagent call as GET /sessions/:id/subagents lists it.
export const subagentView = (row: IParkedRow): Record<string, unknown> => {
  const item = (row.item ?? {}) as { subagent?: Record<string, unknown> }
  return {
    itemId: row.itemId,
    turn: row.turn,
    runId: row.runId,
    state: row.state,
    ...(row.childId ? { workflowId: row.childId } : {}),
    ...(item.subagent ?? {}),
    events: `/sessions/${row.sessionId}/subagents/${row.itemId}/events`,
  }
}

// A pipeline call as GET /sessions/:id/pipelines lists it. Its node visits are named by the
// `pipeline.node.started` events of its own stream (each with the visit's `events`).
export const pipelineView = (row: IParkedRow): Record<string, unknown> => {
  const item = (row.item ?? {}) as { pipeline?: Record<string, unknown> }
  return {
    itemId: row.itemId,
    turn: row.turn,
    runId: row.runId,
    state: row.state,
    ...(row.childId ? { workflowId: row.childId } : {}),
    ...(item.pipeline ?? {}),
    events: pipelineEventsPath(row.sessionId, row.itemId),
  }
}

// One SSE frame: the cursor as the `id:` (what EventSource sends back as Last-Event-ID), the event
// under `data:`. The event log stores the JSON on one line (Postgres prints jsonb so), so one
// `data:` line is enough.
export const sseFrame = (row: IStreamRow): string => {
  const id = formatCursor(row.cursor)
  return `id: ${id}\ndata: {"cursor":"${id}","turn":${row.cursor.turn},"event":${row.json}}\n\n`
}
