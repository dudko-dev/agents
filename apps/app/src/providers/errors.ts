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

export class ProviderError extends Error {
  readonly code: ProviderErrorCode
  readonly status?: number
  constructor(code: ProviderErrorCode, status?: number) {
    super(status ? `${code} (${status})` : code)
    this.name = 'ProviderError'
    this.code = code
    this.status = status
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
    }) as const
  )[code]

/** Anything thrown while talking to a provider, as a ProviderError. */
export const asProviderError = (err: unknown): ProviderError =>
  err instanceof ProviderError ? err : new ProviderError('bad-response')
