import {
  auth,
  extractWWWAuthenticateParams,
  UnauthorizedError,
  type AuthProvider,
  type FetchLike,
  type OAuthClientInformationContext,
  type OAuthClientProvider,
} from '@modelcontextprotocol/client'
import { currentTab, lockManager, type Tab } from '../sync/tab.js'

/**
 * One OAuth token refresh at a time for one MCP server.
 *
 * An authorization server that rotates refresh tokens accepts each of them once. Two refreshes of
 * one token set at once - two tool calls, two tabs - get one new pair and one `invalid_grant`, and
 * the SDK answers `invalid_grant` with `invalidateCredentials('tokens')`: the user is signed out of
 * the server. So every refresh made here takes a turn (a queue in the tab, a Web Lock across tabs
 * where the browser has them), reads the tokens again inside it and does nothing when they have
 * changed, and tokens are deleted only while they are still the ones that were refused.
 *
 * A turn is never held while a person is asked anything: the refresh goes through a view of the
 * provider that cannot redirect, and an interactive authorization runs after the turn.
 *
 * The Node package carries the same functions (without Web Locks); change both.
 */

/**
 * A provider of this package sets this to the name its tokens are kept under: providers with one
 * name take turns with each other, in every tab. A host's own provider takes turns with itself.
 */
export const REFRESH_NAMESPACE = Symbol.for('@dudko.dev/agent-web:oauth-refresh')

/** The longest one refresh holds its turn, and the longest a tab waits for another tab's. */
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
 * no turn (a host's own code, a tab without Web Locks) may have saved a new pair meanwhile; `auth()`
 * then reads that one on its retry.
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

// Per TAB (one per JS realm), by namespace - or by the provider itself when it names none.
const queues = new WeakMap<Tab, Map<unknown, Promise<unknown>>>()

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

/** `work` under the Web Lock of `namespace`; without Web Locks, as it is. */
const acrossTabs = async <T>(namespace: string, work: () => Promise<T>): Promise<T> => {
  const locks = lockManager()
  if (!locks) return work()
  const giveUp = new AbortController()
  const timer = setTimeout(() => giveUp.abort(), REFRESH_TIMEOUT_MS)
  let granted = false
  try {
    const name = `@dudko.dev/agent-web/oauth:${encodeURIComponent(namespace)}`
    return (await locks.request(name, { signal: giveUp.signal }, () => {
      granted = true
      clearTimeout(timer)
      return work()
    })) as T
  } catch (err) {
    if (granted) throw err
    // Better to fail this call than to send the token another tab may be spending.
    if (giveUp.signal.aborted) {
      throw new Error('MCP OAuth: another tab did not finish its token refresh in time')
    }
    // The lock manager refused this page (an opaque origin): as if there were none.
    return work()
  } finally {
    clearTimeout(timer)
  }
}

const inTurn = <T>(provider: OAuthClientProvider, work: () => Promise<T>): Promise<T> => {
  const namespace = (provider as { [REFRESH_NAMESPACE]?: string })[REFRESH_NAMESPACE]
  const key = namespace ?? provider
  const tab = currentTab()
  let turns = queues.get(tab)
  if (!turns) queues.set(tab, (turns = new Map()))
  const run = (): Promise<T> => underDeadline(work)
  const mine = (turns.get(key) ?? Promise.resolve()).then(() =>
    namespace === undefined ? run() : acrossTabs(namespace, run),
  )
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
