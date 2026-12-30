import { findSecret } from '@dudko.dev/agent-web/secrets'
import { siteOf } from './egress.ts'

/**
 * A site with access set up (Settings → Tools): the headers sent with each request to one exact
 * host - a Bearer token, an API key -, and whether the assistant may change data there. This is
 * what of it is not secret: the values are in the vault (`state/site-keys.ts`) and reach a run
 * through the core's `egress.siteHeaders`, as a function that reads them for each request. Only a
 * person sets one up: no tool, no chat and no self-setting knows of it.
 *
 * The rules of a host, a header's name and a value are the core's (`tools/site-keys.ts`), which
 * refuses the whole agent over one bad entry: what is kept passes them (`tests/site-keys.test.ts`
 * holds the two together). Core-free: the settings read it, so it is in the main chunk.
 */
export interface SiteKeyRecord {
  /** One exact public host name. */
  host: string
  /** The names of the headers sent - never a value. */
  headers: string[]
  /** `Authorization` was typed as a token: the form shows it so. */
  bearer?: boolean
  /** POST, PUT, PATCH and DELETE are permitted. */
  write?: boolean
}

export const SITE_KEYS_MAX = 20
/** The core's caps: headers of one site, characters of one value. */
export const SITE_HEADERS_MAX = 20
export const SITE_VALUE_MAX = 8192

const HOST_LABEL = /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/
const INTERNAL_NAME = /\.(?:localhost|local|internal|intranet|lan|home|corp|home\.arpa)$/

/** Whether a site of the list can have a key: one exact public name, no `*.`, no address. */
export const canHaveKey = (host: string): boolean => {
  const labels = host.split('.')
  return (
    host.length <= 253 &&
    labels.length >= 2 &&
    labels.every((l) => HOST_LABEL.test(l)) &&
    // Every way of writing an IPv4 address ends in a number.
    /^[a-z]/.test(labels[labels.length - 1]!) &&
    !INTERNAL_NAME.test(host)
  )
}

/** What a person typed as the address of a site with a key; undefined: not one exact host. */
export const keyHostOf = (text: string): string | undefined => {
  const read = siteOf(text)
  return 'site' in read && canHaveKey(read.site) ? read.site : undefined
}

const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,100}$/
// The core's: a browser drops these, or they change what the request is.
const REFUSED_HEADERS = new Set([
  'accept-charset',
  'accept-encoding',
  'connection',
  'content-encoding',
  'content-length',
  'content-type',
  'cookie',
  'cookie2',
  'date',
  'dnt',
  'expect',
  'forwarded',
  'host',
  'http2-settings',
  'keep-alive',
  'origin',
  'permissions-policy',
  'referer',
  'set-cookie',
  'set-cookie2',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'user-agent',
  'via',
  'x-http-method',
  'x-http-method-override',
  'x-method-override',
  'x-real-ip',
])
const REFUSED_PREFIXES = ['access-control-', 'proxy-', 'sec-', 'x-forwarded-']

/** Why a header cannot have this name: not a header name, or one that is never sent. */
export const headerNameProblem = (name: string): 'badName' | 'refused' | undefined => {
  if (!HEADER_NAME.test(name)) return 'badName'
  const low = name.toLowerCase()
  return REFUSED_HEADERS.has(low) || REFUSED_PREFIXES.some((p) => low.startsWith(p))
    ? 'refused'
    : undefined
}

/** A value a header can hold: one line of printable ASCII, not empty once trimmed. */
export const isSiteValue = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^[\t\x20-\x7e]*$/.test(value) &&
  value.trim() !== '' &&
  value.trim().length <= SITE_VALUE_MAX

const isNames = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length >= 1 &&
  value.length <= SITE_HEADERS_MAX &&
  value.every((n) => typeof n === 'string' && !headerNameProblem(n) && !findSecret(n)) &&
  new Set(value.map((n: string) => n.toLowerCase())).size === value.length

/**
 * The stored records, as they may be kept: an entry that would not pass the core's rules is
 * dropped. Undefined where there is no list at all - a window or a backup that does not know the
 * field, which chose nothing (`[]`: the person deleted the last one).
 */
export const parseSiteKeys = (value: unknown): SiteKeyRecord[] | undefined => {
  if (!Array.isArray(value)) return undefined
  const out: SiteKeyRecord[] = []
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue
    const { host, headers, bearer, write } = entry as Record<string, unknown>
    if (typeof host !== 'string' || keyHostOf(host) !== host) continue
    if (!isNames(headers) || out.some((k) => k.host === host)) continue
    out.push({
      host,
      headers: [...headers],
      ...(bearer === true && headers.some(isAuthorization) ? { bearer: true } : {}),
      ...(write === true ? { write: true } : {}),
    })
  }
  return out.slice(0, SITE_KEYS_MAX)
}

export const isAuthorization = (name: string): boolean => name.toLowerCase() === 'authorization'

/** A token as typed, as its `Authorization` value: "Bearer " once, however it was pasted. */
export const bearerValue = (typed: string): string => {
  const token = typed
    .trim()
    .replace(/^bearer(\s+|$)/i, '')
    .trim()
  return token ? `Bearer ${token}` : ''
}

/** The key form as the person filled it in. */
export interface SiteKeyInput {
  /** The address typed for a new site; a fixed host's own for one of the list. */
  host: string
  bearer: boolean
  /** The token, in the Bearer way; empty: the stored one stays. */
  token: string
  /** The custom headers (in the Bearer way, those beside `Authorization`). */
  headers: readonly { name: string; value: string }[]
  write: boolean
}

export type SiteKeyProblem =
  | { why: 'host' | 'full' | 'token' | 'badValue' | 'noName' | 'noValue' | 'many' }
  | { why: 'taken'; host: string }
  | { why: 'badName' | 'refused' | 'twice'; name: string }

/**
 * The record to keep and the values for the vault, or why not. `before`: the record being changed
 * (absent: a new one). `stored`: its values now - an empty field of the form keeps the value of
 * the header of the same name, which the form never shows.
 */
export const siteKeyOf = (
  input: SiteKeyInput,
  records: readonly SiteKeyRecord[],
  before?: SiteKeyRecord,
  stored?: Readonly<Record<string, string>>,
): { record: SiteKeyRecord; values: Record<string, string> } | SiteKeyProblem => {
  const host = before?.host ?? keyHostOf(input.host)
  if (!host) return { why: 'host' }
  if (!before && records.some((k) => k.host === host)) return { why: 'taken', host }
  if (!before && records.length >= SITE_KEYS_MAX) return { why: 'full' }

  const kept = (name: string): string | undefined =>
    Object.entries(stored ?? {}).find(([n]) => n.toLowerCase() === name.toLowerCase())?.[1]
  const pairs: [name: string, value: string][] = []
  if (input.bearer) {
    const typed = input.token.trim()
    const value = typed ? bearerValue(typed) : before?.bearer ? kept('authorization') : undefined
    if (!value) return { why: 'token' }
    if (!isSiteValue(value)) return { why: 'badValue' }
    pairs.push(['Authorization', value])
  }
  const rows = input.headers.filter((row) => !(input.bearer && isAuthorization(row.name.trim())))
  // A row added and left empty says nothing; alone in the custom way, it is what is missing.
  const filled = rows.filter((row) => row.name.trim() || row.value.trim())
  if (!input.bearer && filled.length === 0) return { why: 'noName' }
  for (const row of filled) {
    const name = row.name.trim()
    if (!name) return { why: 'noName' }
    const wrong = headerNameProblem(name) ?? (findSecret(name) ? 'badName' : undefined)
    // A key typed into the name's field is not said back.
    if (wrong) return { why: wrong, name: findSecret(name) ? '…' : name.slice(0, 40) }
    if (pairs.some(([n]) => n.toLowerCase() === name.toLowerCase())) return { why: 'twice', name }
    const value = row.value.trim() || kept(name)
    if (!value) return { why: 'noValue' }
    if (!isSiteValue(value)) return { why: 'badValue' }
    pairs.push([name, value])
  }
  if (pairs.length > SITE_HEADERS_MAX) return { why: 'many' }
  return {
    record: {
      host,
      headers: pairs.map(([name]) => name),
      ...(input.bearer ? { bearer: true } : {}),
      ...(input.write ? { write: true } : {}),
    },
    values: Object.fromEntries(pairs),
  }
}

/** The core's words for a request the browser let nothing through of (`createGuardedFetch`). */
const NOT_COMPLETED = 'egress failed: the request did not complete'

/**
 * A `web_fetch` to a site with a key that did not complete: what a site that does not accept
 * requests from a browser (CORS) looks like, and one that is down. For the chat to say in words.
 */
export const blockedSite = (
  call: { name: string; input?: unknown; output?: unknown; ok?: boolean | undefined },
  keys: readonly SiteKeyRecord[] | undefined,
): { host: string; write: boolean } | undefined => {
  if (call.name !== 'web_fetch' || call.ok !== false || !keys?.length) return undefined
  // The error as the run threw it, or as a saved chat holds it (its message).
  const output = call.output as { message?: unknown } | string | undefined
  const said = typeof output === 'string' ? output : output?.message
  if (typeof said !== 'string' || !said.startsWith(NOT_COMPLETED)) return undefined
  const { url, method } = (call.input ?? {}) as { url?: unknown; method?: unknown }
  let host: string
  try {
    host = new URL(String(url)).hostname.replace(/\.$/, '')
  } catch {
    return undefined
  }
  if (!keys.some((k) => k.host === host)) return undefined
  return { host, write: typeof method === 'string' && method.toUpperCase() !== 'GET' }
}
