import type { MessageKey } from '../i18n/en.ts'

/** Why talking to a provider failed, as the user is told it (each code is a sentence in the catalog). */
export type ProviderErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'rate-limited'
  | 'no-balance'
  | 'content-filter'
  | 'not-found'
  | 'server'
  | 'network'
  | 'offline'
  | 'no-models'
  | 'bad-response'
  | 'invalid-credential'
  // The person's own server ("Local server", `local.ts`):
  /** Nothing answered at the address: the server is not running, or another address / port. */
  | 'local-unreachable'
  /** The server answered, but refused this page (CORS): the setting to change is named. */
  | 'local-cors'
  /** The browser's permission to reach this device / the local network is refused. */
  | 'local-blocked'
  /** The address, refused before any request (`local-url.ts`). */
  | 'local-url-invalid'
  | 'local-url-scheme'
  | 'local-url-insecure'
  | 'local-url-userinfo'
  | 'local-url-query'
  /** A request of the chat model to a URL not under the server's address: refused, never sent. */
  | 'local-url-outside'
  /** A picture the server answered as a URL on another host: refused, never fetched (`imageFetch`). */
  | 'local-image-elsewhere'
  /** The server answers, but lists no chat model (none pulled / loaded). */
  | 'local-no-models'
  /** The window typed is not a number of tokens in range. */
  | 'local-window'
  | 'local-header'
  // "Cloudflare AI Gateway" (`cloudflare-gateway.ts`):
  /** What was typed is not a gateway's address. */
  | 'cf-url-invalid'
  /** One half of the Access service token without the other: nothing is sent. */
  | 'cf-access-pair'
  /** The picture model typed is no Workers AI id. */
  | 'cf-model'
  /** Cloudflare's own host, which no browser can call (its preflight has no CORS headers). */
  | 'cf-host'
  /** The gateway answered, but refused this page (CORS, or Cloudflare Access). */
  | 'cf-cors'
  /** Nothing answered at the gateway's address. */
  | 'cf-unreachable'
  /** 401 / 403: the gateway token or the Access service token is wrong or missing. */
  | 'cf-refused'

export class ProviderError extends Error {
  readonly code: ProviderErrorCode
  readonly status?: number
  /** Plain values the sentence names (the address, the setting to change) - never a key. */
  readonly detail?: Record<string, string>
  constructor(code: ProviderErrorCode, status?: number, detail?: Record<string, string>) {
    super(status ? `${code} (${status})` : code)
    this.name = 'ProviderError'
    this.code = code
    this.status = status
    this.detail = detail
  }
}

/** The error an HTTP status stands for. */
export const errorOfStatus = (status: number): ProviderError =>
  new ProviderError(
    status === 401
      ? 'unauthorized'
      : status === 403
        ? 'forbidden'
        : status === 429
          ? 'rate-limited'
          : status === 404
            ? 'not-found'
            : 'server',
    status,
  )

/**
 * A request that never got an answer. A browser does not say why (a refused CORS preflight, a
 * dropped connection and an ad blocker look the same), so: offline if the browser knows it is,
 * else "network".
 */
export const errorOfFailedRequest = (online: boolean): ProviderError =>
  new ProviderError(online ? 'network' : 'offline')

/** The catalog key that says an error in words. */
export const errorMessageKey = (code: ProviderErrorCode): MessageKey =>
  (
    ({
      unauthorized: 'err.unauthorized',
      forbidden: 'err.forbidden',
      'rate-limited': 'err.rateLimited',
      'no-balance': 'err.noBalance',
      'content-filter': 'err.contentFilter',
      'not-found': 'err.notFound',
      server: 'err.server',
      network: 'err.network',
      offline: 'err.offline',
      'no-models': 'err.noModels',
      'bad-response': 'err.badResponse',
      'invalid-credential': 'err.invalidCredential',
      'local-unreachable': 'err.localUnreachable',
      'local-cors': 'err.localCors',
      'local-blocked': 'err.localBlocked',
      'local-url-invalid': 'err.localUrlInvalid',
      'local-url-scheme': 'err.localUrlScheme',
      'local-url-insecure': 'err.localUrlInsecure',
      'local-url-userinfo': 'err.localUrlUserinfo',
      'local-url-query': 'err.localUrlQuery',
      'local-url-outside': 'err.localUrlOutside',
      'local-image-elsewhere': 'err.localImageElsewhere',
      'local-window': 'err.localWindow',
      'local-header': 'err.localHeader',
      'local-no-models': 'err.localNoModels',
      'cf-url-invalid': 'err.cfUrlInvalid',
      'cf-access-pair': 'err.cfAccessPair',
      'cf-model': 'err.cfModel',
      'cf-host': 'err.cfHost',
      'cf-cors': 'err.cfCors',
      'cf-unreachable': 'err.cfUnreachable',
      'cf-refused': 'err.cfRefused',
    }) as const
  )[code]

/** Anything thrown while talking to a provider, as a ProviderError. */
export const asProviderError = (err: unknown): ProviderError =>
  err instanceof ProviderError ? err : new ProviderError('bad-response')
