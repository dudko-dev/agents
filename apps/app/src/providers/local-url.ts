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
 *   OpenAI API; a pasted endpoint (`…/v1/models`, `…/v1/chat/completions`) is cut back to its base
 *   - and to the root when it was the whole path (`https://host/models` → `https://host`): the
 *   path the person gave is kept, never replaced by `/v1`.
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

/**
 * Schemes that are never a server's address, though `name:digits` would read as a host and a port
 * (`javascript:1`): refused as another scheme, not as plain http to a host called `javascript`.
 */
const OTHER_SCHEMES =
  /^(?:javascript|vbscript|data|blob|file|filesystem|about|mailto|tel|sms|ftp|ftps|ws|wss|chrome|chrome-extension|moz-extension|view-source|intent|ssh|git|ldap):/i

/**
 * An address the person typed, by the rules above, as a URL - before anything is done with its
 * path. A bare `host:port` takes the scheme `schemeOf` gives it.
 */
const parseAddress = (
  raw: string,
  schemeOf: (hostAndRest: string) => 'http' | 'https',
): { ok: true; url: URL } | { ok: false; problem: LocalUrlProblem } => {
  const text = raw.trim()
  if (!text || text.length > MAX_URL) return { ok: false, problem: 'invalid' }
  // A bare host:port (`localhost:11434`) is read as http; a scheme without `//` (`data:…`,
  // `javascript:…`, `mailto:…` - a colon NOT followed by a port number, or a scheme that is never
  // a server's) is another scheme; `http:` / `https:` without `//` (`https:host`) is a mistyped
  // address, not another scheme.
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text)
  if (!hasScheme && /^https?:/i.test(text)) return { ok: false, problem: 'invalid' }
  if (OTHER_SCHEMES.test(text)) return { ok: false, problem: 'scheme' }
  if (!hasScheme && /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(text)) return { ok: false, problem: 'scheme' }
  const withScheme = hasScheme ? text : `${schemeOf(text)}://${text}`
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
  return { ok: true, url }
}

/** A path without its trailing slashes (`/` → ''). */
const trimSlashes = (path: string): string => {
  let end = path.length
  while (end > 0 && path[end - 1] === '/') end -= 1
  return path.slice(0, end)
}

export const checkLocalUrl = (raw: string): LocalUrlCheck => {
  const parsed = parseAddress(raw, () => 'http')
  if (!parsed.ok) return parsed
  // No path at all: `/v1`. A pasted endpoint: what came before it - the root included.
  const given = trimSlashes(parsed.url.pathname)
  const path = given ? trimSlashes(given.replace(ENDPOINT, '')) : '/v1'
  return { ok: true, url: `${parsed.url.origin}${path}` }
}

/** A gateway's chat endpoint (or one of its calls) and its Workers AI route, pasted for the base. */
const GATEWAY_ENDPOINT =
  /\/(?:compat(?:\/(?:chat\/completions|models|embeddings))?|workers-ai(?:\/@(?:cf|hf)\/.*)?)$/i

/**
 * A Cloudflare AI Gateway's address, checked by the same rules: the gateway's BASE (no `/v1` is
 * added), with a pasted `…/compat`, one of its calls or a `…/workers-ai` model cut off. A bare
 * domain is read as https (plain http for this computer only).
 */
export const checkGatewayUrl = (raw: string): LocalUrlCheck => {
  const parsed = parseAddress(raw, (rest) =>
    /^(?:localhost|127\.0\.0\.1)(?:[:/]|$)/i.test(rest) ? 'http' : 'https',
  )
  if (!parsed.ok) return parsed
  const path = trimSlashes(trimSlashes(parsed.url.pathname).replace(GATEWAY_ENDPOINT, ''))
  return { ok: true, url: `${parsed.url.origin}${path}` }
}

/** Cloudflare's own AI Gateway host: a browser's preflight is answered without CORS headers. */
export const isCloudflareGatewayHost = (url: string): boolean => {
  try {
    return new URL(url).hostname === 'gateway.ai.cloudflare.com'
  } catch {
    return false
  }
}

/** Where a host is: this device, the local network, or anywhere else. */
export type AddressSpace = 'loopback' | 'local' | 'public'

/**
 * Where a URL's host is, by the name or address alone (no DNS): `loopback` - this device
 * (`localhost`, `*.localhost`, 127.0.0.0/8, `[::1]`); `local` - the local network (10/8,
 * 172.16/12, 192.168/16, 169.254/16, IPv6 fc00::/7 and fe80::/10, `*.local`); else `public`.
 * The browser's own permission for this site to reach a device (`loopback-network`) or the network
 * (`local-network`) is asked by this - by the host, never by the scheme (`https://localhost` is
 * this device). A name that resolves to a private address is `public` here: only the browser
 * knows, after DNS.
 */
export const addressSpaceOf = (url: string): AddressSpace => {
  let host: string
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    return 'public'
  }
  if (host === 'localhost' || host.endsWith('.localhost') || host === '[::1]') return 'loopback'
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    if (a === 127) return 'loopback'
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return 'local'
    if (a === 169 && b === 254) return 'local'
    return 'public'
  }
  if (host.startsWith('[')) {
    // `[::ffff:127.0.0.1]` - the URL parser writes an IPv4-mapped address in hex.
    if (/^\[::ffff:7f[0-9a-f]{2}:/.test(host)) return 'loopback'
    if (/^\[f[cd][0-9a-f]{0,2}:/.test(host) || /^\[fe[89ab][0-9a-f]?:/.test(host)) return 'local'
    return 'public'
  }
  return host.endsWith('.local') ? 'local' : 'public'
}

/** Whether a checked base URL is on this device (the host is a loopback name or address). */
export const isLoopbackUrl = (url: string): boolean => addressSpaceOf(url) === 'loopback'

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
  const root = b.pathname.replace(/(?<!\/)\/+$/, '')
  return req.pathname === root || req.pathname.startsWith(`${root}/`)
}
