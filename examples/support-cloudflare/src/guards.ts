// What a visitor may send (security boundary): text, and only text. Checked before anything else
// (no state, no model): POST /sessions and POST /sessions/:id/messages must be a small JSON object
// with exactly the fields of a text message - an attachment, a file, an image, any other field is
// refused (415), so is a data: URL or a long base64 run in the text (a file pasted as text), a
// message over SUPPORT_AGENT_MESSAGE_MAX_CHARS (413), control characters (400). The swarm's gateway
// checks the length again (VISITOR_MESSAGE_MAX_CHARS) and reads the body itself: what passes here
// is handed on as the same text.
// A `thinking` field (the reasoning effort a chat's thinking menu asks for) is TAKEN OFF, never
// handed on: a visitor does not choose how hard - how expensively - the model thinks; the turn
// runs with the agent's own configured thinking. Stripped rather than refused, so a chat that
// sends a level still works here.
import { HttpError } from 'swarm-shared'

export const BODY_MAX_BYTES = 8192
// The page context's keys and the length of each value (a path, a title).
const CONTEXT_FIELDS: ReadonlySet<string> = new Set(['path', 'title'])
export const CONTEXT_VALUE_MAX = 300

const FIELDS: Record<'create' | 'message', { text: string; allowed: ReadonlySet<string> }> = {
  create: { text: 'message', allowed: new Set(['message', 'id', 'context', 'thinking']) },
  message: { text: 'text', allowed: new Set(['text', 'id', 'context', 'thinking']) },
}

// data:<type>/<subtype>[;...], or data:;base64, / data:, - a file in a URL.
const DATA_URL = /\bdata:(?:[a-z]+\/[a-z0-9.+-]+)?(?:;[a-z0-9=.+-]*)*,/i
// A run of base64 this long is a file, not words.
const BASE64_RUN = /[A-Za-z0-9+/]{300,}={0,2}/
// C0 controls but tab, newline, carriage return; DEL.
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/

export const writeRouteOf = (method: string, path: string): 'create' | 'message' | undefined => {
  if (method !== 'POST') return undefined
  if (path === '/sessions') return 'create'
  if (/^\/sessions\/[^/]+\/messages$/.test(path)) return 'message'
  return undefined
}

const textOnly = (): HttpError => new HttpError(415, 'text_only', 'only text messages are accepted')

const readCapped = async (request: Request, max: number): Promise<string> => {
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (declared > max) throw new HttpError(413, 'too_large', 'the request is too large')
  if (!request.body) return ''
  const reader = request.body.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel().catch(() => {})
      throw new HttpError(413, 'too_large', 'the request is too large')
    }
    parts.push(value)
  }
  const all = new Uint8Array(size)
  let at = 0
  for (const p of parts) {
    all.set(p, at)
    at += p.byteLength
  }
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(all)
  } catch {
    throw new HttpError(400, 'invalid_body', 'the body must be UTF-8 JSON')
  }
}

// The checked request (the same text, re-sent to the gateway), or an HttpError thrown.
export const checkWrite = async (
  request: Request,
  route: 'create' | 'message',
  maxChars: number,
): Promise<Request> => {
  const type = (request.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
  if (type !== 'application/json') throw textOnly()
  const raw = await readCapped(request, BODY_MAX_BYTES)
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    throw new HttpError(400, 'invalid_body', 'the body must be a JSON object')
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'invalid_body', 'the body must be a JSON object')
  }
  const f = FIELDS[route]
  for (const key of Object.keys(body)) if (!f.allowed.has(key)) throw textOnly()
  const fields = body as Record<string, unknown>
  if (fields.id !== undefined && typeof fields.id !== 'string') {
    throw new HttpError(400, 'invalid_id', '"id" must be a string')
  }
  // The page context: an object of short strings under the two keys the chat sends, nothing else
  // (the gateway keeps path and title only, and checks the path against the site's pages).
  if (fields.context !== undefined) {
    const c = fields.context
    // An array's keys are indexes, never path / title: refused below.
    if (!c || typeof c !== 'object') throw textOnly()
    for (const [k, v] of Object.entries(c)) {
      if (!CONTEXT_FIELDS.has(k) || typeof v !== 'string' || v.length > CONTEXT_VALUE_MAX) {
        throw textOnly()
      }
      if (CONTROL.test(v))
        throw new HttpError(400, 'invalid_message', 'the context has control characters')
    }
  }
  const text = fields[f.text]
  if (text !== undefined) {
    if (typeof text !== 'string') throw textOnly()
    if (text.length > maxChars) {
      throw new HttpError(413, 'message_too_long', `a message is limited to ${maxChars} characters`)
    }
    if (DATA_URL.test(text) || BASE64_RUN.test(text)) throw textOnly()
    if (CONTROL.test(text)) {
      throw new HttpError(400, 'invalid_message', 'the message has control characters')
    }
  } else if (route === 'message') {
    throw new HttpError(400, 'invalid_message', '"text" must be a non-empty string')
  }
  const headers = new Headers(request.headers)
  headers.delete('content-length')
  // The visitor's thinking level is dropped here (above): the rest is the same body.
  if ('thinking' in fields) {
    const rest = { ...fields }
    delete rest.thinking
    return new Request(request.url, { method: 'POST', headers, body: JSON.stringify(rest) })
  }
  return new Request(request.url, { method: 'POST', headers, body: raw })
}
