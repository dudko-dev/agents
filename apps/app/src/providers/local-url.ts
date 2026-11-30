/**
 * The base URL of the person's own OpenAI-compatible server ("Local server": Ollama, LM Studio,
 * llama.cpp's `llama-server`, vLLM, ...), checked. Pure: the key form, the listing and the chat
 * model all go through `localBaseUrl`, so a stored value that breaks a rule never becomes a host
 * a key is sent to (as `regionBaseUrl` does for a region).
 *
 * The rules, and why:
 * - `http:` or `https:` only - never another scheme (`file:`, `data:`, `javascript:`, `ws:`, ...).
 * - Plain `http:` only to `localhost` or `127.0.0.1`: the page is https, and a browser lets an
 *   https page reach plain http only at a loopback address (a "potentially trustworthy" origin;
 *   anything else is mixed content and refused); the app's CSP (`connect-src`) names exactly
 *   `http://localhost:*` and `http://127.0.0.1:*` - nothing else of http, and it is never widened
 *   for a LAN address (`http://192.168.…`), `[::1]` or `0.0.0.0`.
 * - `https:` to any host (a server of the person's behind TLS), as the CSP allows any https host.
 * - No user name or password in the URL, no query, no fragment: the key goes in a header, and
 *   only the base URL is ever joined with a path.
 * - A URL without a path (`http://localhost:11434`) gets `/v1`, where all four servers answer the
 *   OpenAI API; a pasted endpoint (`…/v1/models`, `…/v1/chat/completions`) is cut back to its base.
 */

/** Why a base URL is refused: each a sentence of the catalog (`local.url.*`). */
export type LocalUrlProblem =
  /** Empty, or not a URL at all. */
  | 'invalid'
  /** A scheme other than http / https. */
  | 'scheme'
  /** Plain http to a host other than localhost / 127.0.0.1 (mixed content, and the CSP). */
  | 'insecure-host'
  /** A user name or password in the URL. */
  | 'userinfo'
  /** A query or a fragment. */
  | 'query'

export type LocalUrlCheck = { ok: true; url: string } | { ok: false; problem: LocalUrlProblem }

/** The plain-http hosts the page may reach: the loopback names the CSP lists, and no others. */
export const LOOPBACK_HOSTS: readonly string[] = ['localhost', '127.0.0.1']

/** The longest base URL kept. */
const MAX_URL = 500

/** Endpoints a person may paste instead of the base: cut back to the base. */
const ENDPOINT = /\/(?:models|chat\/completions|completions|embeddings)\/?$/

export const checkLocalUrl = (raw: string): LocalUrlCheck => {
  const text = raw.trim()
  if (!text || text.length > MAX_URL) return { ok: false, problem: 'invalid' }
  // A bare host:port (`localhost:11434`) is read as http; a scheme without `//` (`data:…`,
  // `javascript:…`, `mailto:…` - a colon NOT followed by a port number) is another scheme.
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text)
  if (!hasScheme && /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(text)) return { ok: false, problem: 'scheme' }
  const withScheme = hasScheme ? text : `http://${text}`
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    return { ok: false, problem: 'invalid' }
  }
  // Any scheme of its own that is not http(s) - `file:`, `ws:`, `ftp:` - is refused, not rewritten.
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, problem: 'scheme' }
  // A host a browser percent-encodes (`nonsense here` → `nonsense%20here`; Node refuses it) or
  // leaves empty is no server's name.
  if (!url.hostname || url.hostname.includes('%')) return { ok: false, problem: 'invalid' }
  if (url.username || url.password) return { ok: false, problem: 'userinfo' }
  if (url.search || url.hash || /[?#]/.test(text)) return { ok: false, problem: 'query' }
  if (url.protocol === 'http:' && !LOOPBACK_HOSTS.includes(url.hostname))
    return { ok: false, problem: 'insecure-host' }
  let path = url.pathname.replace(/\/+$/, '')
  path = path.replace(ENDPOINT, '').replace(/\/+$/, '')
  if (!path) path = '/v1'
  return { ok: true, url: `${url.origin}${path}` }
}

/** Whether a checked base URL is on this device (plain http to a loopback name). */
export const isLoopbackUrl = (url: string): boolean => {
  try {
    const u = new URL(url)
    return u.protocol === 'http:' && LOOPBACK_HOSTS.includes(u.hostname)
  } catch {
    return false
  }
}

/**
 * Whether a request URL is under a checked base URL: the same origin, and the base's path then a
 * `/` (or nothing). What the key may travel to - `local.ts` refuses any other.
 */
export const isUnderBase = (requestUrl: string, base: string): boolean => {
  let req: URL
  let b: URL
  try {
    req = new URL(requestUrl)
    b = new URL(base)
  } catch {
    return false
  }
  if (req.origin !== b.origin || req.username || req.password) return false
  const root = b.pathname.replace(/\/+$/, '')
  return req.pathname === root || req.pathname.startsWith(`${root}/`)
}
