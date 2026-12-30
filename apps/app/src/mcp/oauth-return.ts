import { holdReload } from '../state/reload-safety.ts'
import { storageKey } from '../storage.ts'

/**
 * The way back from a sign-in to an MCP server, and the one thing that must be done before
 * anything else on a page load: taking an OAuth answer out of the address. Small on purpose -
 * this is in the app's first script (`main.tsx`); everything else of MCP is loaded later.
 */

/** What an authorization server sent back in the address. */
export interface OAuthCallback {
  code?: string
  state?: string
  iss?: string
  error?: string
  errorDescription?: string
}

export interface OAuthReturn {
  serverId: string
  callback: OAuthCallback
}

/** A sign-in takes seconds; an older note is not the flow that produced this answer. */
export const PENDING_TTL_MS = 10 * 60 * 1000

const OAUTH_PARAMS = ['code', 'state', 'iss', 'error', 'error_description', 'error_uri']

/** The OAuth answer in a URL's query, or undefined when there is none. Pure. */
export const oauthCallbackOf = (href: string): OAuthCallback | undefined => {
  let params: URLSearchParams
  try {
    params = new URL(href).searchParams
  } catch {
    return undefined
  }
  const code = params.get('code') ?? undefined
  const error = params.get('error') ?? undefined
  if (!code && !error) return undefined
  return {
    code,
    state: params.get('state') ?? undefined,
    iss: params.get('iss') ?? undefined,
    error,
    errorDescription: params.get('error_description') ?? undefined,
  }
}

/** The URL without the OAuth answer: the code is single-use and must not stay in the address. */
export const withoutOAuthParams = (href: string): string => {
  const url = new URL(href)
  for (const name of OAUTH_PARAMS) url.searchParams.delete(name)
  return url.href
}

/** The note written at the click on "Sign in", read back here. Pure. */
export const pendingOf = (raw: string | null, now: number): string | undefined => {
  try {
    const p = raw ? (JSON.parse(raw) as { id?: unknown; at?: unknown }) : undefined
    if (!p || typeof p.id !== 'string' || typeof p.at !== 'number') return undefined
    return now - p.at >= 0 && now - p.at < PENDING_TTL_MS ? p.id : undefined
  } catch {
    return undefined
  }
}

export const writePending = (serverId: string): void => {
  try {
    localStorage.setItem(
      storageKey('mcp-oauth-pending'),
      JSON.stringify({ id: serverId, at: Date.now() }),
    )
  } catch {
    /* without storage the sign-in cannot be resumed: the row keeps asking */
  }
}

export const clearPending = (serverId?: string): void => {
  try {
    if (
      serverId &&
      pendingOf(localStorage.getItem(storageKey('mcp-oauth-pending')), Date.now()) !== serverId
    )
      return
    localStorage.removeItem(storageKey('mcp-oauth-pending'))
  } catch {
    /* nothing to clear */
  }
}

/**
 * What a host's own sign-in flow came back with (`AppHost.oauth`), checked before anything of it
 * is used: an address that is the redirect URI exactly (its origin and path - never another
 * site, never another path of it), an answer in it, and the `state` of the authorization request
 * that was opened (none sent, or another one: refused - a code meant for another flow is never
 * exchanged). Pure. The core checks the state again (`finishMcpOAuth`).
 */
export const hostedOAuthReturn = (
  returned: string | undefined,
  redirectUrl: string,
  authorizationUrl: string,
): OAuthCallback | undefined => {
  if (!returned) return undefined
  let back: URL
  let expected: URL
  let asked: URL
  try {
    back = new URL(returned)
    expected = new URL(redirectUrl)
    asked = new URL(authorizationUrl)
  } catch {
    return undefined
  }
  if (back.protocol !== 'https:' || back.origin !== expected.origin) return undefined
  if (back.pathname !== expected.pathname || back.username || back.password) return undefined
  const state = asked.searchParams.get('state')
  if (!state) return undefined
  const callback = oauthCallbackOf(back.href)
  if (!callback || callback.state !== state) return undefined
  return callback
}

let taken: OAuthReturn | undefined
let looked = false
let release: (() => void) | undefined

/**
 * How long a captured answer keeps the page from being loaded again, where nothing says that the
 * sign-in is finished: the code is single-use and only in memory until it is exchanged.
 */
export const SIGN_IN_HOLD_MS = 60_000

/** The answer captured on this load was used up: nothing of it is left to lose. */
export const signInFinished = (): void => release?.()

/**
 * Called first thing on a page load (`main.tsx`), synchronously: when the address carries an
 * OAuth answer AND the app sent someone to sign in a moment ago, the answer is taken out of the
 * address at once (history, a screenshot, a referrer must not have the code) and held in memory
 * for the connector. An answer nobody asked for is left alone and never used.
 */
export const captureOAuthReturn = (): boolean => {
  if (looked) return taken !== undefined
  looked = true
  try {
    const callback = oauthCallbackOf(window.location.href)
    if (!callback) return false
    const serverId = pendingOf(localStorage.getItem(storageKey('mcp-oauth-pending')), Date.now())
    localStorage.removeItem(storageKey('mcp-oauth-pending'))
    if (!serverId) return false
    taken = { serverId, callback }
    const until = Date.now() + SIGN_IN_HOLD_MS
    release = holdReload(() => Date.now() < until)
    window.history.replaceState(window.history.state, '', withoutOAuthParams(window.location.href))
    return true
  } catch {
    return false
  }
}

/** The answer captured on this load, once. */
export const takeOAuthReturn = (): OAuthReturn | undefined => {
  const back = taken
  taken = undefined
  return back
}
