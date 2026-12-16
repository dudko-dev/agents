/**
 * The contact form of agent.dudko.dev (`/contact/` on the site): `POST /api/contact`. A visitor's
 * message, checked by Cloudflare Turnstile, sent to the project's support address by e-mail
 * through Email Routing's `send_email` binding. The one part of this Worker that holds a secret
 * (`TURNSTILE_SECRET`) and makes outbound requests (Turnstile's siteverify, the e-mail) - and it
 * still keeps nothing and logs nothing: no storage, nothing calls `console`.
 *
 * A public endpoint, bounded like the demo server. In order: POST only (405); the page's own
 * origin only (403: a browser always sends `Origin` with a POST, so one without it is refused
 * too); the configuration (503 when the secret, the e-mail binding, the rate limiter or an
 * address is missing - the page then shows the plain address); a rate limit per IP through the
 * Workers Rate Limiting binding (429); JSON or a urlencoded form only (415); the body bounded
 * before it is parsed (413); a filled honeypot answers success and does nothing; every field
 * checked (400: the e-mail's syntax, lengths, no control character - CR / LF above all - in what
 * reaches a header, the product and the kind from fixed lists); Turnstile's verdict (`success`,
 * the `hostname` this site is served at, the `action` "contact") (403); then one e-mail (502 when
 * the binding refuses it). Every answer is JSON: `{ ok: true }` or `{ ok: false, error }`.
 *
 * The e-mail is built here, by hand (no dependency): fixed headers, the visitor's address only in
 * `Reply-To` (checked: no CR / LF, no `<>`), a Subject tagged with the product's slug and RFC 2047
 * encoded, `X-Contact-Product` / `X-Contact-Kind` from the fixed lists, and the body base64 so
 * that no line of what the visitor wrote can be read as a header or end the message.
 */

export {
  CONTACT_HONEYPOT,
  CONTACT_KINDS,
  CONTACT_LIMITS,
  CONTACT_PATH,
  CONTACT_PRODUCTS,
  TURNSTILE_ACTION,
  type ContactKind,
  type ContactProduct,
} from './contact-fields.ts'
import {
  CONTACT_HONEYPOT,
  CONTACT_KINDS,
  CONTACT_LIMITS,
  CONTACT_PRODUCTS,
  TURNSTILE_ACTION,
  type ContactKind,
  type ContactProduct,
} from './contact-fields.ts'

/** Cloudflare Turnstile's server-side check. */
export const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
/**
 * Cloudflare's always-passes TEST secret (local development only). Its answers carry no `action`
 * and the hostname `example.com`, so with it the action check is skipped - and the hostname check
 * still refuses it unless `CONTACT_HOSTNAME` is `example.com` (never in the deployed config).
 */
export const TURNSTILE_TEST_SECRET = '1x0000000000000000000000000000000AA'

/** The bindings and variables the form needs (root `wrangler.jsonc`; the secret by `wrangler secret put`). */
export interface ContactEnv {
  /** Turnstile's secret key: a Worker secret, never in the repository. */
  TURNSTILE_SECRET?: string
  /** Email Routing's `send_email` binding. */
  CONTACT_EMAIL?: { send: (message: unknown) => Promise<unknown> }
  /** The Workers Rate Limiting binding (`ratelimits`), keyed by the visitor's IP. */
  CONTACT_RATE_LIMITER?: { limit: (options: { key: string }) => Promise<{ success: boolean }> }
  /** The sender: an address of the zone with Email Routing (`noreply@dudko.dev`). */
  CONTACT_FROM?: string
  /** The recipient: a verified destination of Email Routing (`support@dudko.dev`). */
  CONTACT_TO?: string
  /** The host a Turnstile token must have been made on (`agent.dudko.dev`). */
  CONTACT_HOSTNAME?: string
  /** `"true"`: send to `support+<product>@dudko.dev` (Email Routing's subaddressing). Off by default. */
  CONTACT_PLUS_ADDRESSING?: string
}

export interface ContactDeps {
  /** The fetch that reaches Turnstile (tests give a fake). */
  fetch?: typeof fetch
  /** Make the binding's message (`new EmailMessage(from, to, raw)` of `cloudflare:email`). */
  makeMessage?: (from: string, to: string, raw: string) => Promise<unknown> | unknown
  now?: () => number
  messageId?: () => string
}

export type ContactError =
  | 'method_not_allowed'
  | 'forbidden_origin'
  | 'unavailable'
  | 'rate_limited'
  | 'unsupported_type'
  | 'too_large'
  | 'bad_request'
  | 'invalid_name'
  | 'invalid_email'
  | 'invalid_product'
  | 'invalid_kind'
  | 'invalid_message'
  | 'missing_token'
  | 'turnstile_failed'
  | 'send_failed'

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
}

const ok = (): Response => new Response(JSON.stringify({ ok: true }), { headers: JSON_HEADERS })

const fail = (status: number, error: ContactError, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ ok: false, error }), {
    status,
    headers: { ...JSON_HEADERS, ...headers },
  })

/** The body, read up to `max` bytes; `undefined` once it is longer. */
const readBounded = async (request: Request, max: number): Promise<string | undefined> => {
  if (!request.body) return ''
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel().catch(() => {})
      return undefined
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    bytes.set(chunk, at)
    at += chunk.byteLength
  }
  return new TextDecoder().decode(bytes)
}

// Any control character (C0, DEL, C1) and the Unicode line / paragraph separators.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/
const CONTROL_ALL = new RegExp(CONTROL.source, 'g')
// The message's text may hold line breaks and tabs, nothing else of C0 / C1.
const CONTROL_IN_TEXT = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/
// A plain address: a local part without spaces, quotes, angle brackets or the like, and a domain
// of letters, digits and hyphens with at least one dot. Stricter than RFC 5322, on purpose: it
// goes into a header.
const EMAIL =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/

export interface ContactFields {
  name: string
  email: string
  product: ContactProduct
  kind: ContactKind | undefined
  message: string
  token: string
}

/** The fields, checked; or the error to answer with. */
export const checkContactFields = (
  input: Record<string, unknown>,
): { fields: ContactFields } | { error: ContactError } => {
  const str = (key: string): string | undefined | null => {
    const v = input[key]
    if (v === undefined || v === null) return undefined
    return typeof v === 'string' ? v : null
  }
  const name = str('name')
  if (name === null) return { error: 'invalid_name' }
  const trimmedName = (name ?? '').trim()
  if (trimmedName.length > CONTACT_LIMITS.name || CONTROL.test(name ?? '')) {
    return { error: 'invalid_name' }
  }
  const email = str('email')
  if (typeof email !== 'string') return { error: 'invalid_email' }
  const trimmedEmail = email.trim()
  if (
    trimmedEmail.length === 0 ||
    trimmedEmail.length > CONTACT_LIMITS.email ||
    CONTROL.test(email) ||
    !EMAIL.test(trimmedEmail)
  ) {
    return { error: 'invalid_email' }
  }
  const product = str('product')
  if (typeof product !== 'string' || !Object.hasOwn(CONTACT_PRODUCTS, product)) {
    return { error: 'invalid_product' }
  }
  const kind = str('kind')
  if (kind === null) return { error: 'invalid_kind' }
  if (kind !== undefined && kind !== '' && !Object.hasOwn(CONTACT_KINDS, kind)) {
    return { error: 'invalid_kind' }
  }
  const message = str('message')
  if (typeof message !== 'string') return { error: 'invalid_message' }
  const text = message.replace(/\r\n?/g, '\n').trim()
  if (text.length === 0 || text.length > CONTACT_LIMITS.message || CONTROL_IN_TEXT.test(text)) {
    return { error: 'invalid_message' }
  }
  const token = str('cf-turnstile-response') ?? str('token')
  if (
    typeof token !== 'string' ||
    token.length === 0 ||
    token.length > CONTACT_LIMITS.token ||
    CONTROL.test(token)
  ) {
    return { error: 'missing_token' }
  }
  return {
    fields: {
      name: trimmedName,
      email: trimmedEmail,
      product: product as ContactProduct,
      kind: kind ? (kind as ContactKind) : undefined,
      message: text,
      token,
    },
  }
}

const base64 = (text: string): string => {
  let bin = ''
  for (const b of new TextEncoder().encode(text)) bin += String.fromCharCode(b)
  return btoa(bin)
}

/** The body: base64 in lines of 76, so nothing the visitor wrote is ever a line of the message. */
const base64Lines = (text: string): string => (base64(text).match(/.{1,76}/g) ?? []).join('\r\n')

/**
 * A header value as RFC 2047 encoded words (`=?UTF-8?B?...?=`), each at most 75 characters, split
 * between characters (never inside one's UTF-8 bytes), folded onto continuation lines.
 */
export const encodeHeaderWords = (value: string): string => {
  const words: string[] = []
  let part = ''
  for (const ch of value) {
    // 12 characters of `=?UTF-8?B?` and `?=`; 45 bytes of text make 60 of base64.
    if (new TextEncoder().encode(part + ch).length > 45) {
      words.push(part)
      part = ''
    }
    part += ch
  }
  if (part) words.push(part)
  return words.map((w) => `=?UTF-8?B?${base64(w)}?=`).join('\r\n ')
}

/** The first words of the message, for the Subject: one line, at most 8 words or 60 characters. */
export const firstWords = (message: string): string => {
  const words = message.replace(/\s+/g, ' ').trim().split(' ')
  let out = ''
  for (const word of words.slice(0, 8)) {
    const next = out ? `${out} ${word}` : word
    if ([...next].length > 60) return `${out || [...word].slice(0, 60).join('')}…`
    out = next
  }
  return words.length > 8 ? `${out}…` : out
}

/** The Subject, before encoding: `[agent.dudko.dev][app-ios] Bug: The app crashes when…`. */
export const contactSubject = (f: Pick<ContactFields, 'product' | 'kind' | 'message'>): string =>
  `[agent.dudko.dev][${f.product}] ${f.kind ? `${CONTACT_KINDS[f.kind]}: ` : ''}${firstWords(f.message)}`

/** The recipient: the support address, or its `+<product>` subaddress when that is turned on. */
export const contactRecipient = (to: string, product: ContactProduct, plus: boolean): string => {
  if (!plus) return to
  const at = to.lastIndexOf('@')
  return `${to.slice(0, at)}+${product}${to.slice(at)}`
}

export const contactBody = (f: ContactFields, userAgent: string): string =>
  [
    `Product: ${CONTACT_PRODUCTS[f.product]} (${f.product})`,
    `Kind: ${f.kind ? `${CONTACT_KINDS[f.kind]} (${f.kind})` : 'not given'}`,
    '',
    `Name: ${f.name || 'not given'}`,
    `E-mail: ${f.email}`,
    `User agent: ${userAgent || 'not given'}`,
    '',
    'Message:',
    '',
    f.message,
    '',
    '--',
    'Sent from the contact form of https://agent.dudko.dev/contact/. Reply to answer the visitor.',
    '',
  ].join('\n')

/** The whole RFC 5322 message, CRLF line ends. */
export const contactEmail = (o: {
  from: string
  to: string
  fields: ContactFields
  userAgent: string
  now: number
  id: string
}): string => {
  const f = o.fields
  return [
    `From: agent.dudko.dev contact form <${o.from}>`,
    `To: <${o.to}>`,
    `Reply-To: <${f.email}>`,
    `Subject: ${encodeHeaderWords(contactSubject(f))}`,
    `Date: ${new Date(o.now).toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${o.id}@${o.from.split('@')[1]}>`,
    `X-Contact-Product: ${f.product}`,
    ...(f.kind ? [`X-Contact-Kind: ${f.kind}`] : []),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    'Auto-Submitted: auto-generated',
    '',
    base64Lines(contactBody(f, o.userAgent)),
    '',
  ].join('\r\n')
}

/**
 * `cloudflare:email`'s message. Imported when a message is sent, never at module scope: the module
 * exists in workerd only, and the tests (Node) import this file and the bundle.
 */
const workerdMessage = async (from: string, to: string, raw: string): Promise<unknown> => {
  const { EmailMessage } = await import('cloudflare:email')
  return new EmailMessage(from, to, raw)
}

/** Turnstile's verdict on a token: true only for a success on this host, for this action. */
export const verifyTurnstile = async (
  o: { secret: string; token: string; ip: string | null; hostname: string },
  fetcher: typeof fetch,
): Promise<boolean> => {
  const form = new URLSearchParams({ secret: o.secret, response: o.token })
  if (o.ip) form.set('remoteip', o.ip)
  let verdict: { success?: unknown; hostname?: unknown; action?: unknown }
  try {
    const res = await fetcher(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) return false
    verdict = (await res.json()) as typeof verdict
  } catch {
    return false
  }
  if (verdict?.success !== true) return false
  if (verdict.hostname !== o.hostname) return false
  // Cloudflare's test secret answers without an action: only it may.
  const actionOk =
    verdict.action === TURNSTILE_ACTION ||
    (o.secret === TURNSTILE_TEST_SECRET && verdict.action === undefined)
  return actionOk
}

export interface ContactHandler {
  fetch: (request: Request, env: ContactEnv) => Promise<Response>
}

export const createContactHandler = (deps: ContactDeps = {}): ContactHandler => {
  const fetcher = deps.fetch ?? ((input, init) => fetch(input, init))
  const makeMessage = deps.makeMessage ?? workerdMessage
  const now = deps.now ?? (() => Date.now())
  const messageId = deps.messageId ?? (() => crypto.randomUUID())

  const handle = async (request: Request, env: ContactEnv): Promise<Response> => {
    if (request.method !== 'POST') return fail(405, 'method_not_allowed', { allow: 'POST' })

    // The site's own page only: a browser sends Origin with every POST.
    const origin = request.headers.get('origin')
    if (origin === null || origin !== new URL(request.url).origin) {
      return fail(403, 'forbidden_origin')
    }

    const secret = env.TURNSTILE_SECRET
    const from = env.CONTACT_FROM
    const to = env.CONTACT_TO
    const hostname = env.CONTACT_HOSTNAME
    if (
      !secret ||
      !env.CONTACT_EMAIL ||
      !env.CONTACT_RATE_LIMITER ||
      !from ||
      !to ||
      !hostname ||
      !EMAIL.test(from) ||
      !EMAIL.test(to)
    ) {
      return fail(503, 'unavailable')
    }

    const ip = request.headers.get('cf-connecting-ip')
    let allowed = false
    try {
      allowed = (await env.CONTACT_RATE_LIMITER.limit({ key: ip ?? 'unknown' })).success === true
    } catch {
      allowed = false
    }
    if (!allowed) return fail(429, 'rate_limited', { 'retry-after': '60' })

    const type = (request.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
    if (type !== 'application/json' && type !== 'application/x-www-form-urlencoded') {
      return fail(415, 'unsupported_type')
    }

    const length = Number(request.headers.get('content-length') ?? 0)
    if (!(length <= CONTACT_LIMITS.requestBytes)) return fail(413, 'too_large')
    const raw = await readBounded(request, CONTACT_LIMITS.requestBytes)
    if (raw === undefined) return fail(413, 'too_large')

    let input: Record<string, unknown>
    if (type === 'application/json') {
      let parsed: unknown
      try {
        parsed = JSON.parse(raw)
      } catch {
        return fail(400, 'bad_request')
      }
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return fail(400, 'bad_request')
      }
      input = parsed as Record<string, unknown>
    } else {
      input = Object.fromEntries(new URLSearchParams(raw))
    }

    // A bot that filled the field no person sees: told it worked, nothing is sent.
    const trap = input[CONTACT_HONEYPOT]
    if (trap !== undefined && trap !== null && trap !== '') return ok()

    const checked = checkContactFields(input)
    if ('error' in checked) return fail(400, checked.error)
    const { fields } = checked

    const human = await verifyTurnstile({ secret, token: fields.token, ip, hostname }, fetcher)
    if (!human) return fail(403, 'turnstile_failed')

    const recipient = contactRecipient(to, fields.product, env.CONTACT_PLUS_ADDRESSING === 'true')
    const userAgent = [...(request.headers.get('user-agent') ?? '').replace(CONTROL_ALL, ' ')]
      .slice(0, CONTACT_LIMITS.userAgent)
      .join('')
    const raw822 = contactEmail({
      from,
      to: recipient,
      fields,
      userAgent,
      now: now(),
      id: messageId(),
    })
    try {
      await env.CONTACT_EMAIL.send(await makeMessage(from, recipient, raw822))
    } catch {
      return fail(502, 'send_failed')
    }
    return ok()
  }

  return { fetch: handle }
}
