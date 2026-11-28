import type { McpProblem } from './servers.ts'
import { isLoopback, type McpAuth } from './servers.ts'

/** What the requests of one connection attempt ran into: read to say a failure in words. */
export interface FetchTrace {
  /** Requests the browser gave no answer to (unreachable, or refused by CORS: it does not say). */
  unanswered: number
  /** Requests that were answered, by anything. */
  answered: number
  /** The status of the last answer of the server itself. */
  lastStatus?: number
  /** A request this app refused to make: where it would have gone. */
  refused?: string
}

export const newTrace = (): FetchTrace => ({ unanswered: 0, answered: 0 })

/** A request the app would not make for this server. */
export class McpEgressError extends Error {
  override readonly name = 'McpEgressError'
}

const urlOf = (input: RequestInfo | URL): URL =>
  new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)

/**
 * Where a connection to this server may send a request.
 *
 * - `none`, `headers`: the server's own origin and nothing else. A header's value is the
 *   person's secret for THAT server; no answer of the server can point the connection (and the
 *   header with it) at another host.
 * - `oauth`: the server's origin, and the authorization server it names - which is another host
 *   by design (discovery, registration, the token endpoint) - but only over https, or on a
 *   loopback host. No header of the person's travels there: with OAuth there is none.
 */
export const mayRequest = (target: URL, serverUrl: string, auth: McpAuth): boolean => {
  const server = new URL(serverUrl)
  if (target.username || target.password) return false
  if (target.origin === server.origin) return true
  if (auth !== 'oauth') return false
  return target.protocol === 'https:' || (target.protocol === 'http:' && isLoopback(target))
}

/**
 * The `fetch` of one server's connection (the core's connector and its OAuth provider take it):
 * every request is checked against `mayRequest`, and a redirect is an error, never followed - as
 * for the model providers (`providerFetch`): a header or a token must not travel on to wherever
 * a 3xx points. What happened is noted in `trace`.
 */
export const createServerFetch =
  (serverUrl: string, auth: McpAuth, trace: FetchTrace, fetchImpl: typeof fetch = fetch) =>
  async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const target = urlOf(input)
    if (!mayRequest(target, serverUrl, auth)) {
      trace.refused = target.origin
      throw new McpEgressError(`a request to ${target.origin} is not this server's`)
    }
    let res: Response
    try {
      res = await fetchImpl(input, { ...init, redirect: 'error' })
    } catch (err) {
      trace.unanswered += 1
      throw err
    }
    trace.answered += 1
    if (target.origin === new URL(serverUrl).origin) trace.lastStatus = res.status
    return res
  }

/**
 * Why a server could not be connected, in the catalog's words - never the browser's "Failed to
 * fetch", never the server's own text. `message` is the core's error, read only for the few
 * things the trace cannot tell (a deadline that passed).
 */
export const connectProblem = (input: {
  trace: FetchTrace
  auth: McpAuth
  needsAuthorization: boolean
  message?: string
  online: boolean
  origin: string
}): McpProblem => {
  const { trace } = input
  if (!input.online) return { key: 'err.offline' }
  if (trace.refused) return { key: 'mcp.err.elsewhere', params: { host: trace.refused } }
  if (/timed out|timeout/i.test(input.message ?? '')) return { key: 'mcp.err.timeout' }
  if (trace.unanswered > 0) {
    // Nothing was ever answered: unreachable, or the origin is not allowed (the browser does not
    // say which). Some requests were: the origin is allowed, a request header is not.
    return trace.answered === 0
      ? { key: 'mcp.err.noAnswer', params: { origin: input.origin } }
      : { key: 'mcp.err.corsHeaders', params: { origin: input.origin } }
  }
  const status = trace.lastStatus
  if (input.needsAuthorization || status === 401 || status === 403)
    return { key: 'mcp.err.unauthorized', params: { status: status ?? 401 } }
  if (status !== undefined && status >= 400) return { key: 'mcp.err.status', params: { status } }
  return { key: 'mcp.err.failed' }
}
