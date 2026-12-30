/**
 * "A site's own headers" (`egress.siteHeaders`): access a host has set up for one site, sent by
 * the library and never seen by the model. This module holds what does not depend on the rest of
 * the package - what a configuration may say (refused when the policy is resolved, or judged one
 * entry at a time for a settings form), what a write may look like, and the masking of an answer
 * that repeats a value - so that it is one file with no imports, copied as it is by the ports.
 * `egress.ts` decides which request gets the headers; `approval.ts` asks about writes.
 */

export type SiteHeadersSource =
  Record<string, string> | (() => Record<string, string> | Promise<Record<string, string>>)

export interface IEgressSiteHeaders {
  /** One exact public host name, e.g. "api.example.com": https, port 443. */
  host: string
  /**
   * What is sent with every request to it. A function is called for each request (and for a
   * write's approval card, for the names), so a key can stay in the app's own vault.
   */
  headers: SiteHeadersSource
  /** POST, PUT, PATCH and DELETE are permitted for this host (default false: it is only read). */
  write?: boolean
}

/** One configured site. The values are reachable only through `read`. */
export interface SiteKeys {
  host: string
  write: boolean
  /** The headers to send now, checked and trimmed. Throws an error that says nothing of them. */
  read: (signal?: AbortSignal) => Promise<SiteHeaderList>
}

export type SiteHeaderList = [name: string, value: string][]

/** What a write is, for the card that asks about it. Header NAMES only, never a value. */
export interface EgressSiteWrite {
  method: string
  /** The full address that would be requested (no fragment). */
  url: string
  host: string
  body?: string
  contentType?: string
  /** The headers that hold a key (`siteKeyNames`). */
  headers: string[]
}

export const SITE_WRITE_METHODS: readonly string[] = ['POST', 'PUT', 'PATCH', 'DELETE']
/** The largest body of a write, in bytes of UTF-8. */
export const SITE_BODY_MAX_BYTES = 100_000
export const SITE_CONTENT_TYPES: Readonly<Record<string, string>> = {
  json: 'application/json',
  text: 'text/plain; charset=utf-8',
  form: 'application/x-www-form-urlencoded',
}
/**
 * The shortest value that is masked in an answer. A shorter one ("1", "v3", "2024-01") is sent
 * but not looked for: it would shred the page, and it is no secret worth the name.
 */
export const SITE_SECRET_MIN_CHARS = 8
/** What stands where a value was. */
export const SITE_MASK = '[hidden]'
/** The longest value of a header, in characters (once trimmed). */
export const SITE_HEADER_MAX_CHARS = 8192
/** The most headers of one site. */
export const SITE_HEADERS_MAX = 20
// Headers whose values are public by their meaning: they are sent, and not looked for in an
// answer - looked for, "application/json" or a version's date would shred it. With them: "If-*"
// and names ending in "-version". Any other name is taken to hold a key: when unsure, hide.
const PUBLIC_HEADERS = new Set([
  'accept',
  'accept-language',
  'cache-control',
  'pragma',
  'prefer',
  'range',
])

const holdsKey = (name: string): boolean => {
  const low = name.toLowerCase()
  return !(PUBLIC_HEADERS.has(low) || low.startsWith('if-') || low.endsWith('-version'))
}

/** The names a write's card shows: of the headers that hold a key. */
export const siteKeyNames = (headers: SiteHeaderList): string[] =>
  headers.map(([name]) => name).filter(holdsKey)

// ── the configuration ────────────────────────────────────────────────────────

const HOST_LABEL = /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/
const INTERNAL_NAME = /\.(?:localhost|local|internal|intranet|lan|home|corp|home\.arpa)$/
// Echoed in an error only when it has the shape of a host name: a key put in the wrong field by
// mistake is not printed back.
const SHOWN_HOST = /^(?=.{1,100}$)[A-Za-z0-9*-]+(?:\.[A-Za-z0-9*-]+)+\.?$/

// A host as it is used (lower case, no final dot), or why it is not one exact public name.
const readHost = (
  value: unknown,
): { host: string; why?: undefined } | { host?: undefined; why: string } => {
  const bad = (why: string) => ({ why })
  if (typeof value !== 'string' || !value) return bad('is missing: one exact host name')
  if (/[^\x21-\x7e]/.test(value))
    return bad('has spaces or non-ASCII characters (write an international name as "xn--...")')
  if (value.includes('://')) return bad('is a URL: give the host alone, e.g. "api.example.com"')
  if (value.includes('*')) return bad('is a pattern: one exact host only')
  if (value.includes('/')) return bad('has "/": neither a URL nor an address range is a host')
  if (value.includes('@')) return bad('has "@": no user name belongs in a host')
  if (value.includes(':'))
    return bad('has ":": no port (a site is https, port 443) and no IP address')
  const host = value.toLowerCase().replace(/\.$/, '')
  const labels = host.split('.')
  if (host.length > 253 || !labels.every((l) => HOST_LABEL.test(l)))
    return bad('is not a host name')
  if (labels.length < 2 || INTERNAL_NAME.test(host))
    return bad('is an internal name: a site is a public host')
  // Every way of writing an IPv4 address ends in a number.
  if (!/^[a-z]/.test(labels[labels.length - 1]))
    return bad('is an IP address or a number: a site is a named public host')
  let read: string | undefined
  try {
    read = new URL(`https://${host}/`).hostname
  } catch {
    read = undefined
  }
  if (read !== host) return bad('is not a name a URL can carry')
  return { host }
}

const siteHost = (value: unknown, at: string): string => {
  const { host, why } = readHost(value)
  if (why === undefined) return host
  const shown = typeof value === 'string' && SHOWN_HOST.test(value) ? ` "${value}"` : ''
  throw new Error(`${at}.host${shown} ${why}`)
}

const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,100}$/
// Dropped by a browser, or changing what the request is: its identity, its framing, its method.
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
// Printable ASCII, space and tab: no CR, LF, NUL or other control character.
const HEADER_VALUE = /^[\t\x20-\x7e]*$/
// A name is printed in an error only without digits: keys have them, header names rarely.
const SHOWN_NAME = /^[A-Za-z-]{1,40}$/

const isRecord = (v: unknown): v is Record<string, unknown> =>
  Object.prototype.toString.call(v) === '[object Object]'

/** What is wrong with a header's name: not a header name, or one that cannot be set. */
export const siteHeaderNameProblem = (name: string): 'name' | 'refused' | undefined => {
  if (!HEADER_NAME.test(name)) return 'name'
  const low = name.toLowerCase()
  return REFUSED_HEADERS.has(low) || REFUSED_PREFIXES.some((p) => low.startsWith(p))
    ? 'refused'
    : undefined
}

/**
 * What is wrong with a header's value: `characters` - not a string of printable ASCII on one
 * line; `length` - empty once trimmed, or longer than `SITE_HEADER_MAX_CHARS`.
 */
export const siteHeaderValueProblem = (value: unknown): 'characters' | 'length' | undefined => {
  if (typeof value !== 'string' || !HEADER_VALUE.test(value)) return 'characters'
  const { length } = value.trim()
  return length && length <= SITE_HEADER_MAX_CHARS ? undefined : 'length'
}

type HeaderProblem = 'name' | 'refused' | 'twice' | 'characters' | 'length'

// The first header that cannot be sent, or all of them as they are sent. Without `valueOf` the
// names alone are judged.
const judgeHeaders = (
  names: readonly unknown[],
  valueOf?: (name: string) => unknown,
):
  | { list: SiteHeaderList; problem?: undefined }
  | { problem: HeaderProblem; name: string; index: number } => {
  const seen = new Set<string>()
  const list: SiteHeaderList = []
  for (let index = 0; index < names.length; index += 1) {
    const name = names[index]
    if (typeof name !== 'string') return { problem: 'name', name: '', index }
    const wrong = siteHeaderNameProblem(name)
    if (wrong) return { problem: wrong, name, index }
    const low = name.toLowerCase()
    if (seen.has(low)) return { problem: 'twice', name, index }
    seen.add(low)
    if (!valueOf) continue
    // Read once: what is judged is what is sent.
    const raw = valueOf(name)
    const bad = siteHeaderValueProblem(raw)
    if (bad) return { problem: bad, name, index }
    list.push([name, (raw as string).trim()])
  }
  return { list }
}

/** A site's headers as they are sent. Throws without repeating a value. */
export const checkSiteHeaders = (value: unknown, at = 'egress.siteHeaders'): SiteHeaderList => {
  if (!isRecord(value)) {
    throw new Error(`${at}.headers must be an object of names and values, or a function`)
  }
  const names = Object.keys(value)
  if (!names.length || names.length > SITE_HEADERS_MAX) {
    throw new Error(`${at}.headers needs 1 to ${SITE_HEADERS_MAX} headers`)
  }
  const judged = judgeHeaders(names, (name) => value[name])
  if (judged.problem === undefined) return judged.list
  const { problem, name } = judged
  const which = SHOWN_NAME.test(name) ? `"${name}"` : `number ${judged.index + 1}`
  if (problem === 'name') {
    throw new Error(`${at}.headers: header ${which} has a name that is not a header name`)
  }
  if (problem === 'refused') {
    const low = name.toLowerCase()
    const prefix = REFUSED_PREFIXES.find((p) => low.startsWith(p))
    throw new Error(
      `${at}.headers: a "${prefix ? `${prefix}*` : low}" header cannot be set (a browser drops it, or it changes what the request is)`,
    )
  }
  if (problem === 'twice') throw new Error(`${at}.headers: header ${which} is given twice`)
  if (problem === 'characters') {
    throw new Error(
      `${at}.headers: the value of header ${which} must be a string of printable ASCII, with no line break or other control character`,
    )
  }
  throw new Error(
    `${at}.headers: the value of header ${which} is empty or longer than ${SITE_HEADER_MAX_CHARS} characters`,
  )
}

/** What is wrong with one entry of `egress.siteHeaders`. A value is never part of it. */
export type SiteEntryProblem =
  /** Not `{ host, headers, write? }`: no object, or one with another field. */
  | { field: 'entry' }
  | { field: 'host' }
  | { field: 'write' }
  /** `shape`: no object of names and values; `count`: none, or more than `SITE_HEADERS_MAX`. */
  | { field: 'headers'; problem: 'shape' | 'count' }
  /** One header: its name as given. */
  | { field: 'header'; name: string; problem: HeaderProblem }

/**
 * One entry of `egress.siteHeaders` judged without throwing, for a settings form: the first thing
 * wrong with it, or `undefined`. `headers` may also be the names alone (a form, or a record that
 * keeps the values elsewhere); left out, the host alone is judged. A function is judged at each
 * call. That no two entries have one host is the list's rule, not an entry's.
 */
export const siteEntryProblem = (entry: {
  host: string
  headers?: SiteHeadersSource | readonly string[]
  write?: boolean
}): SiteEntryProblem | undefined => {
  if (!isRecord(entry)) return { field: 'entry' }
  if (Object.keys(entry).some((k) => k !== 'host' && k !== 'headers' && k !== 'write')) {
    return { field: 'entry' }
  }
  const { host, headers, write } = entry as { host?: unknown; headers?: unknown; write?: unknown }
  if (readHost(host).why !== undefined) return { field: 'host' }
  if (write !== undefined && typeof write !== 'boolean') return { field: 'write' }
  if (headers === undefined || typeof headers === 'function') return undefined
  const values = isRecord(headers) ? headers : undefined
  const names: unknown[] | undefined = values
    ? Object.keys(values)
    : Array.isArray(headers)
      ? headers
      : undefined
  if (!names) return { field: 'headers', problem: 'shape' }
  if (!names.length || names.length > SITE_HEADERS_MAX) {
    return { field: 'headers', problem: 'count' }
  }
  const judged = judgeHeaders(names, values ? (name) => values[name] : undefined)
  if (judged.problem === undefined) return undefined
  return { field: 'header', name: judged.name, problem: judged.problem }
}

const unlessStopped = <T>(p: Promise<T>, signal: AbortSignal | undefined): Promise<T> => {
  if (!signal) return p
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(signal.reason)
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
    p.then(
      (v) => {
        signal.removeEventListener('abort', onAbort)
        resolve(v)
      },
      (e) => {
        signal.removeEventListener('abort', onAbort)
        reject(e)
      },
    )
  })
}

/**
 * Check `egress.siteHeaders` when the policy is resolved: whatever cannot work is refused here,
 * never dropped. A value given as an object is checked now; a function's on every call.
 */
export const resolveSiteKeys = (list: unknown): SiteKeys[] => {
  if (list === undefined) return []
  if (!Array.isArray(list)) throw new Error('egress.siteHeaders must be a list')
  const seen = new Set<string>()
  return list.map((entry: unknown, i): SiteKeys => {
    const at = `egress.siteHeaders[${i}]`
    if (!isRecord(entry)) throw new Error(`${at} must be { host, headers, write? }`)
    if (Object.keys(entry).some((k) => k !== 'host' && k !== 'headers' && k !== 'write')) {
      throw new Error(`${at} has a field other than host, headers and write`)
    }
    const host = siteHost(entry.host, at)
    if (seen.has(host)) throw new Error(`${at}.host "${host}" is configured twice`)
    seen.add(host)
    if (entry.write !== undefined && typeof entry.write !== 'boolean') {
      throw new Error(`${at}.write must be true or false`)
    }
    const source = entry.headers
    const write = entry.write === true
    if (typeof source !== 'function') {
      const list = checkSiteHeaders(source, at)
      return { host, write, read: async () => list.map(([n, v]) => [n, v]) }
    }
    return {
      host,
      write,
      read: async (signal) => {
        // Nothing of what the function threw or returned is in the error: it may hold the key.
        const unreadable = (): Error =>
          new Error(
            `the access headers set up for ${host} could not be read. Do not retry; tell the user.`,
          )
        try {
          const made = Promise.resolve().then(() => (source as () => unknown).call(entry))
          return checkSiteHeaders(await unlessStopped(made, signal))
        } catch {
          if (signal?.aborted) throw signal.reason
          throw unreadable()
        }
      },
    }
  })
}

// ── writes ───────────────────────────────────────────────────────────────────

/** The method a call's input asks for, `GET` without one; `undefined` for anything else. */
export const siteMethodOf = (input: unknown): string | undefined => {
  const given = (input as { method?: unknown } | null | undefined)?.method
  if (given === undefined || given === null) return 'GET'
  if (typeof given !== 'string') return undefined
  const method = given.toUpperCase()
  return method === 'GET' || SITE_WRITE_METHODS.includes(method) ? method : undefined
}

export type SiteRequestPlan =
  { method: string; body?: string; contentType?: string; error?: undefined } | { error: string }

/** What a call's input asks to send: judged here for the consent gate and for the request. */
export const planSiteRequest = (input: unknown): SiteRequestPlan => {
  const method = siteMethodOf(input)
  if (!method) return { error: 'method must be GET, POST, PUT, PATCH or DELETE' }
  const { body, contentType } = (input ?? {}) as { body?: unknown; contentType?: unknown }
  // Some models fill every field: an empty string is no body for a GET.
  if (body === undefined || body === null || (method === 'GET' && body === '')) return { method }
  if (method === 'GET') return { error: 'a GET has no body' }
  if (typeof body !== 'string') return { error: 'body must be a string' }
  if (new TextEncoder().encode(body).byteLength > SITE_BODY_MAX_BYTES) {
    return { error: `body is larger than ${SITE_BODY_MAX_BYTES} bytes` }
  }
  const kind = contentType ?? 'json'
  if (typeof kind !== 'string' || !Object.hasOwn(SITE_CONTENT_TYPES, kind)) {
    return { error: 'contentType must be "json", "text" or "form"' }
  }
  return { method, body, contentType: SITE_CONTENT_TYPES[kind] }
}

/**
 * Whether a call asks a tool that only reads for more than that: a method other than GET, or a
 * body. An empty field is none (some models fill every field).
 */
export const asksToWrite = (input: unknown): boolean => {
  const { method, body } = (input ?? {}) as { method?: unknown; body?: unknown }
  const absent = (v: unknown): boolean => v === undefined || v === null || v === ''
  return !absent(body) || !(absent(method) || String(method).toUpperCase() === 'GET')
}

/** The refusal of such a call. */
export const SITE_READ_ONLY =
  'egress denied: this tool only reads here (a GET with no body) - nothing was sent or changed'

/** What "Always" for a write is remembered under: this host's writes, and nothing else. */
export const siteWriteGrant = (host: string): string => `web_fetch\u0000write\u0000${host}`

/** Added to the error of a write whose outcome cannot be known. */
export const SITE_WRITE_UNKNOWN =
  '. The request may have taken effect: check before sending it again.'

/** What the tool's description says of the sites (run-stable: the configuration alone). */
export const siteDescription = (sites: readonly { host: string; write: boolean }[]): string => {
  const written = sites.filter((s) => s.write).map((s) => s.host)
  const read = sites.filter((s) => !s.write).map((s) => s.host)
  return (
    'Access is set up (over https) for these sites, and it is added to each request to them for you: never ask for a key, and never put one in an address or a body. ' +
    (written.length
      ? `You can read and write (method POST, PUT, PATCH or DELETE, with body and contentType): ${written.join(', ')}. `
      : '') +
    (read.length ? `Reading only (GET): ${read.join(', ')}. ` : '') +
    'A request to one of them that is redirected is not followed. '
  )
}

// ── masking ──────────────────────────────────────────────────────────────────

/** A byte string to look for, and how much of its start is enough to hide at the very end. */
export interface SiteSecret {
  /** One character per byte. */
  bytes: string
  partial: number
}

const PARTIAL_MIN = 4
// The words before a credential in a header value. For `Authorization` any first word is one.
const SCHEME = /^(?:bearer|basic|token|key|apikey|api-key|bot|ssws|splunk|geniekey)[ \t]+/i
const AUTH_SCHEME = /^[A-Za-z][A-Za-z0-9._-]*[ \t]+/

const unpadded = (binary: string): string => btoa(binary).replace(/=+$/, '')

// The encodings written most often, looked for as they are: reading through them alone misses one
// whose first characters an earlier "%" or "\" takes.
const written = (bytes: string): string[] => {
  const url = encodeURIComponent(bytes)
  const json = JSON.stringify(bytes).slice(1, -1)
  return [
    url,
    url.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase()),
    url.replace(/%20/g, '+'),
    json,
    json.replace(/\//g, '\\/'),
  ]
}

/**
 * Every form of the keys' values that is looked for: the value, the value without its
 * "Bearer "/"Basic "/"Token " (or other) word, a Basic credential decoded, and the base64 of
 * each - also as a part of a longer encoded string, at each of the three alignments - and the
 * usual URL-encoded and JSON-escaped forms; unusual ones are found by reading the answer through
 * those codings.
 */
export const siteSecrets = (headers: SiteHeaderList): SiteSecret[] => {
  const found = new Map<string, number>()
  const add = (bytes: string, partial = PARTIAL_MIN): void => {
    if (bytes.length < SITE_SECRET_MIN_CHARS) return
    found.set(bytes, Math.min(partial, found.get(bytes) ?? partial))
  }
  const withBase64 = (bytes: string, partial?: number): void => {
    if (bytes.length < SITE_SECRET_MIN_CHARS) return
    add(bytes, partial)
    for (const form of written(bytes)) add(form, partial)
    const forms = [unpadded(bytes)]
    // Inside a longer string the value starts 0, 1 or 2 bytes into a group of three: the
    // characters that depend on the value alone.
    for (let skip = 0; skip < 3; skip += 1) {
      const all = btoa('\0'.repeat(skip) + bytes)
      forms.push(all.slice(Math.ceil((skip * 4) / 3), Math.floor(((skip + bytes.length) * 4) / 3)))
    }
    for (const form of forms) {
      add(form)
      add(form.replace(/\+/g, '-').replace(/\//g, '_'))
    }
  }
  for (const [name, value] of headers.filter(([name]) => holdsKey(name))) {
    const word = (name.toLowerCase() === 'authorization' ? AUTH_SCHEME : SCHEME).exec(value)?.[0]
    withBase64(value, word ? word.length + PARTIAL_MIN : PARTIAL_MIN)
    const rest = word ? value.slice(word.length).trim() : value
    if (word) withBase64(rest)
    if (word && /^basic/i.test(word)) {
      let pair: string | undefined
      try {
        pair = atob(rest)
      } catch {
        pair = undefined
      }
      if (pair !== undefined) {
        const colon = pair.indexOf(':')
        withBase64(pair)
        if (colon >= 0) {
          withBase64(pair.slice(0, colon))
          withBase64(pair.slice(colon + 1))
        }
      }
    }
  }
  return [...found].map(([bytes, partial]) => ({ bytes, partial }))
}

export interface SiteMaskStream {
  /** The bytes that are settled; the end of what was given is held until more arrives. */
  push: (chunk: Uint8Array) => Uint8Array
  /** The rest. A value begun at the very end is hidden too. */
  end: () => Uint8Array
}

export interface SiteMasker {
  stream: () => SiteMaskStream
  text: (value: string) => string
}

// A symbol read from the answer, with the bytes of the answer it was read from.
type Sink = (byte: number, start: number, end: number) => void
// One way of reading the answer, byte by byte. An escape left unfinished at the very end is not
// read at all: what was begun before it is then hidden to the end.
type Reading = (byte: number, at: number) => void
// The longest run of bytes one symbol may be read from, "&#x0000061;" and the like.
const SYMBOL_BYTES = 12

const isHex = (c: number): boolean =>
  (c >= 48 && c <= 57) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102)

const emitCodePoint = (code: number, start: number, end: number, sink: Sink): void => {
  if (code < 0x80) return sink(code, start, end)
  for (const byte of new TextEncoder().encode(String.fromCodePoint(code))) sink(byte, start, end)
}

const percentReading = (sink: Sink, plus: boolean): Reading => {
  let held: number[] = []
  let from = 0
  const flush = (): void => {
    for (let i = 0; i < held.length; i += 1) sink(held[i], from + i, from + i)
    held = []
  }
  const push = (byte: number, at: number): void => {
    if (held.length === 0) {
      if (byte === 37) {
        held = [byte]
        from = at
      } else sink(plus && byte === 43 ? 32 : byte, at, at)
      return
    }
    if (!isHex(byte)) {
      flush()
      push(byte, at)
      return
    }
    held.push(byte)
    if (held.length === 3) {
      sink(parseInt(String.fromCharCode(held[1], held[2]), 16), from, at)
      held = []
    }
  }
  return push
}

const JSON_ESCAPES: Record<number, number> = {
  34: 34, // "
  47: 47, // /
  92: 92, // \
  98: 8,
  102: 12,
  110: 10,
  114: 13,
  116: 9,
}

const jsonReading = (sink: Sink): Reading => {
  let held: number[] = []
  let from = 0
  const flush = (): void => {
    for (let i = 0; i < held.length; i += 1) sink(held[i], from + i, from + i)
    held = []
  }
  const push = (byte: number, at: number): void => {
    if (held.length === 0) {
      if (byte === 92) {
        held = [byte]
        from = at
      } else sink(byte, at, at)
      return
    }
    if (held.length === 1) {
      if (byte === 117) held.push(byte)
      else if (Object.hasOwn(JSON_ESCAPES, byte)) {
        held = []
        sink(JSON_ESCAPES[byte], from, at)
      } else {
        flush()
        push(byte, at)
      }
      return
    }
    if (!isHex(byte)) {
      flush()
      push(byte, at)
      return
    }
    held.push(byte)
    if (held.length === 6) {
      const code = parseInt(String.fromCharCode(...held.slice(2)), 16)
      held = []
      emitCodePoint(code, from, at, sink)
    }
  }
  return push
}

const NAMED_ENTITIES: Record<string, number> = {
  amp: 38,
  lt: 60,
  gt: 62,
  quot: 34,
  apos: 39,
  plus: 43,
  sol: 47,
  equals: 61,
  lowbar: 95,
  period: 46,
}

const entityReading = (sink: Sink): Reading => {
  let held: number[] = []
  let from = 0
  const flush = (): void => {
    for (let i = 0; i < held.length; i += 1) sink(held[i], from + i, from + i)
    held = []
  }
  const push = (byte: number, at: number): void => {
    if (held.length === 0) {
      if (byte === 38) {
        held = [byte]
        from = at
      } else sink(byte, at, at)
      return
    }
    if (byte === 59) {
      const name = String.fromCharCode(...held.slice(1))
      const code = /^#x[0-9a-f]+$/i.test(name)
        ? parseInt(name.slice(2), 16)
        : /^#\d+$/.test(name)
          ? parseInt(name.slice(1), 10)
          : Object.hasOwn(NAMED_ENTITIES, name)
            ? NAMED_ENTITIES[name]
            : -1
      if (code >= 0 && code < 0x110000) {
        held = []
        emitCodePoint(code, from, at, sink)
        return
      }
    }
    const inName =
      byte === 35 || (byte >= 48 && byte <= 57) || ((byte | 32) >= 97 && (byte | 32) <= 122)
    if (!inName || held.length >= SYMBOL_BYTES - 1) {
      flush()
      push(byte, at)
      return
    }
    held.push(byte)
  }
  return push
}

// Bytes left out: the zeros of UTF-16, the backslashes of a string escaped more than once.
const skippingReading = (sink: Sink, skipped: number, gap: () => void): Reading => {
  let run = 0
  return (byte, at) => {
    if (byte !== skipped) {
      run = 0
      sink(byte, at, at)
    } else if ((run += 1) === 8) gap()
  }
}

/**
 * Hide the secrets in an answer, as bytes or as text: the values as they are, and read through
 * percent-encoding, JSON escapes, HTML entities, UTF-16 zeros and repeated backslashes, also
 * when split across chunks. One automaton over all of them, so the time is linear in the size of
 * the answer whatever it holds. `undefined` when there is nothing to look for.
 */
export const createSiteMasker = (secrets: readonly SiteSecret[]): SiteMasker | undefined => {
  if (!secrets.length) return undefined
  // Aho-Corasick over the secrets.
  const next: Map<number, number>[] = [new Map()]
  const depth: number[] = [0]
  const fail: number[] = [0]
  const whole: number[] = [0] // the longest secret that ends in this state
  const begun: number[] = [0] // the longest beginning of one worth hiding at the very end
  const longest = secrets.reduce((m, s) => Math.max(m, s.bytes.length), 0)
  for (const { bytes, partial } of secrets) {
    let state = 0
    for (let i = 0; i < bytes.length; i += 1) {
      const c = bytes.charCodeAt(i)
      let to = next[state].get(c)
      if (to === undefined) {
        to = next.length
        next.push(new Map())
        depth.push(i + 1)
        fail.push(0)
        whole.push(0)
        begun.push(0)
        next[state].set(c, to)
      }
      state = to
      if (i + 1 >= partial && i + 1 < bytes.length) begun[state] = i + 1
    }
    whole[state] = bytes.length
  }
  const step = (from: number, c: number): number => {
    let state = from
    for (;;) {
      const to = next[state].get(c)
      if (to !== undefined) return to
      if (state === 0) return 0
      state = fail[state]
    }
  }
  const queue = [...next[0].values()]
  for (let i = 0; i < queue.length; i += 1) {
    const state = queue[i]
    for (const [c, to] of next[state]) {
      fail[to] = step(fail[state], c)
      queue.push(to)
    }
    whole[state] ||= whole[fail[state]]
    begun[state] ||= begun[fail[state]]
  }
  const spaced = secrets.some((s) => s.bytes.includes(' '))
  // Nothing before this many bytes from the end can still become part of a match.
  const hold = longest * SYMBOL_BYTES + SYMBOL_BYTES
  const mask = new TextEncoder().encode(SITE_MASK)

  const stream = (found?: () => void): SiteMaskStream => {
    let buffer = new Uint8Array(0)
    let size = 0
    let base = 0 // the position of buffer[0] in the answer
    let at = 0 // the position of the next byte
    let coveredTo = -1
    let inside = false
    const covers = new Map<number, number>() // first byte -> last byte to hide
    const cover = (start: number, end: number): void => {
      found?.()
      covers.set(start, Math.max(end, covers.get(start) ?? end))
    }
    const partials: (() => void)[] = []
    const reading = (make: (sink: Sink, gap: () => void) => Reading): Reading => {
      let state = 0
      let count = 0
      const starts: number[] = []
      const made = make(
        (c, start, end) => {
          state = step(state, c)
          starts[count % longest] = start
          const length = whole[state]
          if (length) cover(starts[(count - length + 1) % longest], end)
          count += 1
        },
        () => {
          state = 0
        },
      )
      partials.push(() => {
        const length = begun[state]
        if (length) cover(starts[(count - length) % longest], at - 1)
      })
      return made
    }
    const readings = [
      reading((sink) => (byte, position) => sink(byte, position, position)),
      reading((sink) => percentReading(sink, spaced)),
      reading(jsonReading),
      reading(entityReading),
      reading((sink, gap) => skippingReading(sink, 0, gap)),
      reading((sink, gap) => skippingReading(sink, 92, gap)),
    ]
    // Everything before `limit` is settled.
    const release = (limit: number): Uint8Array => {
      const count = limit - base
      if (count <= 0) return new Uint8Array(0)
      const out = new Uint8Array(count * 3 + mask.length)
      let n = 0
      for (let i = 0; i < count; i += 1) {
        const position = base + i
        const end = covers.get(position)
        if (end !== undefined) {
          covers.delete(position)
          if (end > coveredTo) coveredTo = end
        }
        if (position <= coveredTo) {
          if (!inside) {
            out.set(mask, n)
            n += mask.length
            inside = true
          }
        } else {
          out[n] = buffer[i]
          n += 1
          inside = false
        }
      }
      buffer.copyWithin(0, count, size)
      size -= count
      base = limit
      return out.subarray(0, n)
    }
    return {
      push: (chunk) => {
        if (size + chunk.length > buffer.length) {
          const grown = new Uint8Array(Math.max(size + chunk.length, buffer.length * 2))
          grown.set(buffer.subarray(0, size))
          buffer = grown
        }
        buffer.set(chunk, size)
        size += chunk.length
        for (let i = 0; i < chunk.length; i += 1, at += 1) {
          for (const read of readings) read(chunk[i], at)
        }
        // In large pieces: moving what is held costs as much as it is long.
        return size >= hold * 2 ? release(at - hold) : new Uint8Array(0)
      },
      end: () => {
        for (const p of partials) p()
        return release(at)
      },
    }
  }

  return {
    stream: () => stream(),
    text: (value) => {
      let hit = false
      const s = stream(() => {
        hit = true
      })
      const head = s.push(new TextEncoder().encode(value))
      const tail = s.end()
      if (!hit) return value
      const all = new Uint8Array(head.length + tail.length)
      all.set(head)
      all.set(tail, head.length)
      return new TextDecoder().decode(all)
    },
  }
}
