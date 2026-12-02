// The Worker's fetch: swarm-shared's HTTP API (`createGatewayHandler`, the same routes, checks and
// answers as examples/swarm's gateway) over the Durable Object backend (backend.ts) - except the
// event streams, which the Worker FORWARDS to the session's object once the bearer token is
// checked: the object serves them with the same handler, its own event log as the feed (durable.ts,
// feed.ts). Why there: a reader's wait is then a waiter in the memory of the one object that writes
// the stream, taken before the replay reads and woken by the write itself - LISTEN / NOTIFY without
// a network hop, nothing polled, nothing missed between the replay and the live part. An
// unauthenticated request never reaches an object (an id names an object; any id would wake one),
// nor does a visitor's token bound to another session; the object's handler then checks the
// credential again and the session's owner (GATEWAY_AUTH=visitor) before it reads anything else.
import {
  corsHeaders,
  createAuthenticator,
  createGatewayHandler,
  errorMessage,
  errorResponse,
  HttpError,
  matchRoute,
  notYourSession,
  type IApiConfig,
  type IEventFeed,
  type IGatewayDeps,
  type IGatewayHandler,
  type ILogger,
  type IRateLimiter,
  type ISessionBackend,
} from 'swarm-shared'
import type { BucketDecision, IBucketConfig } from './limiter.ts'

// The visitors' rate buckets in LimiterDO objects (one per bucket, as sharedLimits' are): every
// isolate of the Worker sees the same counts. A bucket the object refuses answers how long until
// the next token.
export const durableRateLimiter = (
  take: (bucket: string, cfg: IBucketConfig) => Promise<BucketDecision>,
): IRateLimiter => ({
  take: async (key, rule) => {
    const d = await take(`visitor:${key}`.slice(0, 200), rule)
    return d.take ? { ok: true } : { ok: false, retryAfterMs: d.waitMs }
  },
})

// The client's address as Cloudflare's edge saw it - set by the edge, not by the client.
export const cloudflareClientIp = (request: Request): string | undefined =>
  request.headers.get('cf-connecting-ip') ?? undefined

// The routes the session's object serves.
export const STREAM_ROUTES = new Set([
  'events',
  'subagentEvents',
  'pipelineEvents',
  'pipelineNodeEvents',
])

// The Worker answers no stream itself: its feed is never read.
const noFeed: IEventFeed = {
  after: async () => [],
  subscribe: () => ({ wait: async () => 'closed', close: () => {} }),
  ready: () => true,
  open: () => 0,
}

export interface IWorkerGateway {
  fetch: (request: Request) => Promise<Response>
}

export const createWorkerGateway = (o: {
  config: IApiConfig
  backend: ISessionBackend
  // The session's object, for a stream (its `fetch`).
  forward: (sessionId: string, request: Request) => Promise<Response>
  log: ILogger
  rateLimiter?: IRateLimiter
  clientIp?: (request: Request) => string | undefined
  // swarm-shared's admission hook (IGatewayDeps.admit): a Worker built on this one's own checks.
  admit?: IGatewayDeps['admit']
  corsAllowHeaders?: IGatewayDeps['corsAllowHeaders']
  checkContext?: IGatewayDeps['checkContext']
  // swarm-shared's IGatewayDeps.steer: false refuses a message that asks to steer the running turn.
  steer?: boolean
}): IWorkerGateway => {
  const handler: IGatewayHandler = createGatewayHandler({
    config: o.config,
    backend: o.backend,
    feed: noFeed,
    log: o.log,
    storeName: 'durable object',
    ...(o.rateLimiter ? { rateLimiter: o.rateLimiter } : {}),
    ...(o.clientIp ? { clientIp: o.clientIp } : {}),
    ...(o.admit ? { admit: o.admit } : {}),
    ...(o.corsAllowHeaders ? { corsAllowHeaders: o.corsAllowHeaders } : {}),
    ...(o.checkContext ? { checkContext: o.checkContext } : {}),
    ...(o.steer === false ? { steer: false } : {}),
  })
  const authenticate = createAuthenticator(o.config)
  const credentials = o.config.auth.mode === 'visitor'
  return {
    fetch: async (request) => {
      const url = new URL(request.url)
      const match = matchRoute(request.method, url.pathname)
      if (!match.ok || !STREAM_ROUTES.has(match.route.name) || !('sessionId' in match.route)) {
        return handler.fetch(request)
      }
      const cors = corsHeaders(
        request.headers.get('origin') ?? undefined,
        o.config.corsOrigins,
        false,
        credentials,
      )
      try {
        const { principal } = await authenticate(request, match.route.name)
        if (
          principal.kind === 'visitor' &&
          principal.sessionId !== undefined &&
          principal.sessionId !== match.route.sessionId
        ) {
          throw notYourSession(match.route.sessionId)
        }
      } catch (err) {
        if (!(err instanceof HttpError)) throw err
        return errorResponse(
          new HttpError(err.status, err.code, err.message, { ...cors, ...err.headers }),
        )
      }
      try {
        return await o.forward(match.route.sessionId, request)
      } catch (err) {
        o.log.error('event stream not forwarded', { path: url.pathname, error: errorMessage(err) })
        return errorResponse(
          new HttpError(503, 'unavailable', 'the session cannot be reached', {
            ...cors,
            'retry-after': '2',
          }),
        )
      }
    },
  }
}
