import {
  auth,
  extractWWWAuthenticateParams,
  UnauthorizedError,
  type AuthProvider,
  type FetchLike,
  type OAuthClientInformationContext,
  type OAuthClientProvider,
} from '@modelcontextprotocol/client'

/**
 * One OAuth token refresh at a time for one MCP server.
 *
 * An authorization server that rotates refresh tokens accepts each of them once. Two refreshes of
 * one token set at once - two tool calls, two agents - get one new pair and one `invalid_grant`,
 * and the SDK answers `invalid_grant` with `invalidateCredentials('tokens')`: the operator has to
 * authorize again. So every refresh made here takes a turn in this process, reads the tokens again
 * inside it and does nothing when they have changed, and tokens are deleted only while they are
 * still the ones that were refused.
 *
 * SEVERAL PROCESSES on one token file take no turns with each other: there is no file lock. The
 * re-read before a refresh and the compare before a delete are what protects them - a pair another
 * process saved is used, not spent again and not deleted. Two processes that refresh in the same
 * instant can still both send one refresh token.
 *
 * A turn is never held while a person is asked anything: the refresh goes through a view of the
 * provider that cannot redirect, and an interactive authorization runs after the turn.
 *
 * The browser package carries the same functions (with Web Locks across tabs); change both.
 */

/**
 * A provider of this package sets this to what its tokens are kept under (the store and the
 * server): providers with one key take turns with each other. A host's own provider takes turns
 * with itself.
 */
export const REFRESH_KEY = Symbol.for('@dudko.dev/agent:oauth-refresh')

/** The longest one refresh holds its turn. */
export const REFRESH_TIMEOUT_MS = 30_000

/** Thrown by the refresh-only view when the SDK reaches for a redirect. */
export class RefreshOnlyAbort extends Error {}

export interface RefreshOptions {
  serverUrl: string | URL
  fetchFn?: FetchLike
  resourceMetadataUrl?: URL
  scope?: string
}

// ── the provider, as `auth()` is shown it ───────────────────────────────────────────────────────

/** Every member handed on one by one: a spread would lose the methods of a class. */
const view = (p: OAuthClientProvider): OAuthClientProvider => ({
  // Must stay truthy: `auth()` reads a missing redirectUrl as "non-interactive
  // grant" and would try to fetch a token without one.
  get redirectUrl() {
    return p.redirectUrl
  },
  get clientMetadata() {
    return p.clientMetadata
  },
  get clientMetadataUrl() {
    return p.clientMetadataUrl
  },
  get skipOfflineAccessConsentPrompt() {
    return p.skipOfflineAccessConsentPrompt
  },
  get sdkLogger() {
    return p.sdkLogger
  },
  // The second argument is the authorization server the SDK resolved: a
  // provider that keeps credentials per issuer reads and writes by it.
  clientInformation: (ctx) => p.clientInformation(ctx),
  saveClientInformation: p.saveClientInformation?.bind(p),
  tokens: (ctx) => p.tokens(ctx),
  saveTokens: (t, ctx) => p.saveTokens(t, ctx),
  invalidateCredentials: p.invalidateCredentials?.bind(p),
  addClientAuthentication: p.addClientAuthentication?.bind(p),
  validateResourceURL: p.validateResourceURL?.bind(p),
  // What a refresh request is made of, when the provider says so.
  scopeForRefresh: p.scopeForRefresh?.bind(p),
  dpop: p.dpop?.bind(p),
  // What discovery found, and where the SDK reports what it resolved.
  discoveryState: p.discoveryState?.bind(p),
  saveDiscoveryState: p.saveDiscoveryState?.bind(p),
  saveAuthorizationServerUrl: p.saveAuthorizationServerUrl?.bind(p),
  saveResourceUrl: p.saveResourceUrl?.bind(p),
  state: p.state?.bind(p),
  saveCodeVerifier: (v) => p.saveCodeVerifier(v),
  codeVerifier: () => p.codeVerifier(),
  redirectToAuthorization: (url) => p.redirectToAuthorization(url),
})

/**
 * A view of the provider that can renew a token but can never start an
 * interactive authorization.
 *
 * `auth()` does not have a refresh-only mode: when a refresh fails for a reason
 * it deems recoverable (a 5xx from the token endpoint, a network blip) it falls
 * through to a brand-new authorization — issuing a state and a PKCE verifier,
 * overwriting the stored pair, and calling `redirectToAuthorization`.
 * Blocking the three redirect-path methods aborts the escalation before
 * anything is overwritten.
 *
 * It also keeps a refused refresh from deleting somebody else's tokens: `'tokens'` is dropped
 * only while the stored refresh token is the one this view handed to `auth()`. A writer that took
 * no turn (another process on the same token file, a host's own code) may have saved a new pair
 * meanwhile; `auth()` then reads that one on its retry.
 */
const refreshOnly = (p: OAuthClientProvider): OAuthClientProvider => {
  let sent: { token?: string; ctx?: OAuthClientInformationContext } = {}
  return {
    ...view(p),
    tokens: async (ctx) => {
      const tokens = await p.tokens(ctx)
      sent = { token: tokens?.refresh_token, ctx }
      return tokens
    },
    invalidateCredentials:
      p.invalidateCredentials &&
      (async (scope) => {
        if (scope === 'tokens') {
          const stored = (await p.tokens(sent.ctx))?.refresh_token
          if (stored !== sent.token) return
        }
        await p.invalidateCredentials?.(scope)
      }),
    state: () => {
      throw new RefreshOnlyAbort()
    },
    saveCodeVerifier: () => {
      throw new RefreshOnlyAbort()
    },
    redirectToAuthorization: () => {
      throw new RefreshOnlyAbort()
    },
  }
}

/** A view with no tokens: `auth()` goes straight to the authorization, and refreshes nothing. */
const withoutTokens = (p: OAuthClientProvider): OAuthClientProvider => ({
  ...view(p),
  tokens: () => undefined,
})

// ── turns ───────────────────────────────────────────────────────────────────────────────────────

// By the provider's key - or by the provider itself when it names none.
const turns = new Map<unknown, Promise<unknown>>()

const noop = (): void => {}

/**
 * `work`, given up on after the deadline, so that the turn goes on to the next one. The request
 * still in flight is not aborted: the server may have rotated already, and its answer is saved.
 */
const underDeadline = <T>(work: () => Promise<T>): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`MCP OAuth: the token refresh did not finish in ${REFRESH_TIMEOUT_MS} ms`))
    }, REFRESH_TIMEOUT_MS)
    work()
      .then(resolve, reject)
      .finally(() => clearTimeout(timer))
  })

const inTurn = <T>(provider: OAuthClientProvider, work: () => Promise<T>): Promise<T> => {
  const key = (provider as { [REFRESH_KEY]?: string })[REFRESH_KEY] ?? provider
  const mine = (turns.get(key) ?? Promise.resolve()).then(() => underDeadline(work))
  const done = mine.then(noop, noop)
  turns.set(key, done)
  void done.then(() => {
    if (turns.get(key) === done) turns.delete(key)
  })
  return mine
}

/**
 * Renew the provider's tokens, in turn. `stale` is the access token the caller found expired or
 * saw refused. Resolves true when the stored token is another one now - renewed here, or by whoever
 * had a turn before - and false when there is nothing to renew it with. Rejects with what `auth()`
 * threw: {@link RefreshOnlyAbort} when only a person can help.
 */
export const renewTokens = (
  provider: OAuthClientProvider,
  stale: string | undefined,
  options: RefreshOptions,
): Promise<boolean> =>
  inTurn(provider, async () => {
    const held = await provider.tokens()
    if (held && held.access_token !== stale) return true
    if (!held?.refresh_token) return false
    await auth(refreshOnly(provider), options)
    return true
  })

/**
 * What the SDK's `auth()` does for an interactive provider - a refresh, else a new authorization -
 * with the refresh in turn and the authorization outside it.
 */
export const authInTurn = async (
  provider: OAuthClientProvider,
  stale: string | undefined,
  options: RefreshOptions,
): Promise<'AUTHORIZED' | 'REDIRECT'> => {
  try {
    if (await renewTokens(provider, stale, options)) return 'AUTHORIZED'
  } catch (err) {
    if (!(err instanceof RefreshOnlyAbort)) throw err
  }
  return auth(withoutTokens(provider), options)
}

/** The bearer token a request carries. */
const bearerOf = (init: RequestInit | undefined): string | undefined =>
  /^Bearer (.*)$/i.exec(new Headers(init?.headers).get('authorization') ?? '')?.[1]

/**
 * What a transport is given in place of an interactive provider. Handed the provider itself, the
 * SDK answers a 401 with an `auth()` of its own, which takes no turn; handed this, it asks here.
 * `fetch` notes which token each refused request carried.
 */
export const authWithTurns = (
  provider: OAuthClientProvider,
  fetchFn: FetchLike | undefined,
): { authProvider: AuthProvider; fetch: FetchLike } => {
  const base: FetchLike = fetchFn ?? ((url, init) => globalThis.fetch(url, init))
  const refused = new WeakMap<Response, string | undefined>()
  const token = async (): Promise<string | undefined> => (await provider.tokens())?.access_token
  return {
    fetch: async (url, init) => {
      const response = await base(url, init)
      if (response.status === 401) refused.set(response, bearerOf(init))
      return response
    },
    authProvider: {
      token,
      onUnauthorized: async (ctx) => {
        const stale = refused.has(ctx.response) ? refused.get(ctx.response) : await token()
        const { resourceMetadataUrl, scope } = extractWWWAuthenticateParams(ctx.response)
        const options = {
          serverUrl: ctx.serverUrl,
          resourceMetadataUrl,
          scope,
          fetchFn: ctx.fetchFn,
        }
        if ((await authInTurn(provider, stale, options)) !== 'AUTHORIZED') {
          throw new UnauthorizedError()
        }
      },
    },
  }
}
