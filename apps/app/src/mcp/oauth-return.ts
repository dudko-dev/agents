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

let taken: OAuthReturn | undefined
let looked = false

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
