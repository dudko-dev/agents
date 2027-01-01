import { credentialOf } from './credential.js'
import type { GeminiLiveSocket } from './gemini-live-connection.js'

/**
 * One WebSocket to Google's Live Interactions API: the interaction made, the socket opened, its
 * events, its end. Written against https://ai.google.dev/gemini-api/docs/live-interactions and the
 * wire types of `@google/genai` 3.12 (December 2026).
 *
 * THE CREDENTIAL is a security boundary. A key goes in a header, to Google only: this socket gets a
 * token that opens this one interaction. That token is in the socket's address, so the socket, its
 * events and a failed constructor's message never leave this file, and every text of Google's that
 * does has gone through `scrub`, which knows every secret of the conversation, not of this
 * connection alone.
 */

/**
 * What opens a conversation: an API key, or an interaction and its token (`auth_tokens/...`) a
 * server of yours made.
 */
export type GeminiDuplexCredential = { apiKey: string } | { interactionId: string; token: string }

/** Something Google refused, or a connection that failed; never holds the credential. */
export class GeminiDuplexError extends Error {
  override readonly name = 'GeminiDuplexError'
  /**
   * Google's error code, the HTTP status or the WebSocket's close code. None only when the
   * connection itself failed.
   */
  readonly code?: string | number
  constructor(message: string, code?: string | number) {
    super(message)
    if (code !== undefined) this.code = code
  }
}

/** The fields of the server's events this uses. */
export interface DuplexServerEvent {
  event_type?: string
  /** `output.audio.append`. */
  data?: string
  transcript_id?: string
  source?: string
  text?: string
  transcription_type?: string
  call_id?: string
  name?: string
  arguments?: unknown
  usage?: { total_audio_seconds?: number }
  error?: { code?: string | number; message?: string }
}

/** An interaction at Google, and what opens it again. */
export interface DuplexInteraction {
  id: string
  token: string
  /** Made here with the host's key. */
  byKey?: boolean
}

export interface DuplexConnection {
  /** Dropped unless it is connected. */
  send(event: object): void
  /** An error of the API's as one that may be shown. */
  errorOf(error: DuplexServerEvent['error'], what: string): GeminiDuplexError
  /** It ends, and the interaction with it. */
  close(): void
  /** The interaction goes on, for another connection to take: `closed` says when. */
  leave(): void
}

export interface DuplexConnectionDeps {
  credentials: (interaction: Record<string, unknown>) => Promise<GeminiDuplexCredential>
  WebSocket: new (url: string) => GeminiLiveSocket
  fetch: typeof fetch
  setTimer: (run: () => void, ms: number) => () => void
  /** Every key and token of the conversation, for its next connections too. */
  secrets: Set<string>
}

const API = 'generativelanguage.googleapis.com/v1beta/interactions'
const CONNECT_MS = 15_000
/** The old connection must be closed before the next one: Google takes one at a time. */
const LEAVE_MS = 2000
/** A connection lasts up to an hour, and the next one needs the token too. */
const TOKEN_MS = 2 * 60 * 60_000

/** Whatever begins like a secret goes, whole, encoded or cut short, and what looks like one. */
const scrub = (text: string, secrets: Iterable<string>): string => {
  let clean = text
  for (const secret of secrets)
    for (const form of [secret, encodeURIComponent(secret)]) {
      const head = form.slice(0, 8)
      if (!head) continue
      clean = clean
        .split(head)
        .map((part, i) => (i ? part.replace(/^[^\s&"']*/, '[credential]') : part))
        .join('')
    }
  return clean
    .replace(/\bauth_tokens(?:\/|%2F)[^\s&"']+/gi, '[credential]')
    .replace(/\b(key|(?:\w+_)?token)=[^\s&"']+/gi, '$1=[credential]')
}

/**
 * Connect: to `resume`, or to an interaction made of `body`. `ready` once connected; `closed` once,
 * for any end but `close()`. Nothing is called after either `close()` or `closed`.
 */
export const connectGeminiDuplex = (
  deps: DuplexConnectionDeps,
  body: Record<string, unknown>,
  resume: DuplexInteraction | undefined,
  on: {
    ready: (interaction: DuplexInteraction) => void
    event: (event: DuplexServerEvent) => void
    /**
     * `ready`: it had been open; else it never was. `final`: no use to try again. `over`: the
     * interaction itself has ended.
     */
    closed: (error: unknown, context: { ready: boolean; final: boolean; over: boolean }) => void
  },
): DuplexConnection => {
  let socket: GeminiLiveSocket | undefined
  const { secrets } = deps
  const abort = new AbortController()
  let ready = false
  let ended = false

  const release = () => {
    ended = true
    stopTimer()
    abort.abort()
    const old = socket
    socket = undefined
    if (!old) return
    old.onopen = old.onmessage = old.onerror = old.onclose = null
    try {
      old.close(1000)
    } catch {
      // It was never open.
    }
  }
  const fail = (error: unknown, { final = false, over = false } = {}) => {
    if (ended) return
    release()
    on.closed(error, { ready, final, over })
  }
  let stopTimer = deps.setTimer(
    () => fail(new GeminiDuplexError('Gemini Duplex did not answer in time')),
    CONNECT_MS,
  )
  // What the API answered always has a code: without one it would read as a lost connection.
  const errorOf = (error: DuplexServerEvent['error'], what: string) =>
    new GeminiDuplexError(
      `${what}${error?.message ? `: ${scrub(String(error.message), secrets)}` : ''}`,
      typeof error?.code === 'string' ? scrub(error.code, secrets) : (error?.code ?? 'api_error'),
    )

  /** Ask Google for something with the key. */
  const post = async (path: string, key: string, content: object) => {
    let response: Response
    try {
      response = await deps.fetch(`https://${API}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(content),
        // The key must not follow one.
        redirect: 'error',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: abort.signal,
      })
    } catch {
      throw new GeminiDuplexError('The connection to Gemini Duplex could not be made')
    }
    const answer = (await response.json().catch(() => undefined)) as
      { id?: unknown; auth_token?: unknown; error?: DuplexServerEvent['error'] } | undefined
    if (response.ok) return answer ?? {}
    const { message } = errorOf(answer?.error, `Gemini Duplex refused (${response.status})`)
    throw new GeminiDuplexError(message, response.status)
  }
  /** Google also names a token by what comes after `auth_tokens/`. */
  const keepSecret = (secret: string) => {
    secrets.add(secret)
    const id = secret.replace(/^auth_tokens\//, '')
    if (id.length >= 8) secrets.add(id)
  }
  const make = async (): Promise<DuplexInteraction> => {
    const given = await deps.credentials(body)
    const { kind, secret } = credentialOf(given, 'Gemini Duplex')
    keepSecret(secret)
    if (kind === 'token') {
      const { interactionId } = given as { interactionId?: unknown }
      if (typeof interactionId === 'string' && interactionId)
        return { id: interactionId, token: secret }
      throw new TypeError('Gemini Duplex: a token needs the interactionId it was made for')
    }
    if (ended) throw new Error('closed')
    const { id } = await post('', secret, body)
    if (typeof id !== 'string' || !id)
      throw new GeminiDuplexError('Gemini Duplex made no interaction', 'api_error')
    if (ended) throw new Error('closed')
    const { auth_token: token } = await post(`/${encodeURIComponent(id)}/auth_tokens`, secret, {
      expire_time: new Date(Date.now() + TOKEN_MS).toISOString(),
    })
    if (typeof token !== 'string' || !token)
      throw new GeminiDuplexError('Gemini Duplex gave no token', 'api_error')
    keepSecret(token)
    return { id, token, byKey: true }
  }

  const receive = (event: DuplexServerEvent, interaction: DuplexInteraction) => {
    const type = event?.event_type
    if (ended || typeof type !== 'string') return
    if (type === 'interaction.connected' && !ready) {
      ready = true
      stopTimer()
      return on.ready(interaction)
    }
    if (type === 'error' && !ready) {
      const over = /not_?found|^404$/i.test(String(event.error?.code))
      return fail(errorOf(event.error, 'Gemini Duplex refused the connection'), { over })
    }
    if (ready) on.event(event)
    if (/^interaction\.(completed|cancell?ed)$/.test(type))
      fail(new GeminiDuplexError('Gemini Duplex ended the conversation'), { over: true })
  }

  void (async () => {
    let interaction: DuplexInteraction
    try {
      interaction = resume ?? (await make())
    } catch (err) {
      // Who asks, or what is asked: the same again would be refused again.
      const code = err instanceof GeminiDuplexError ? err.code : undefined
      const final = err instanceof TypeError || [400, 401, 403, 404].includes(code as number)
      return fail(err, { final })
    }
    if (ended) return
    try {
      socket = new deps.WebSocket(
        `wss://${API}/live?auth_token=${encodeURIComponent(interaction.token)}`,
      )
    } catch {
      // Its message quotes the address.
      return fail(new GeminiDuplexError('The connection to Gemini Duplex could not be made'))
    }
    // Before a message may come: text decoded from a `Blob` would come out of order.
    socket.binaryType = 'arraybuffer'
    const mine = socket
    socket.onopen = () =>
      mine.send(JSON.stringify({ event_type: 'interaction.connect', id: interaction.id }))
    socket.onmessage = ({ data }) => {
      let frame: { events?: DuplexServerEvent[] } & DuplexServerEvent
      try {
        frame = JSON.parse(
          typeof data === 'string' ? data : new TextDecoder().decode(data as ArrayBuffer),
        )
      } catch {
        return
      }
      for (const event of Array.isArray(frame?.events) ? frame.events : [frame])
        receive(event, interaction)
    }
    // Its event says nothing but the address; `onclose` follows.
    socket.onerror = () => {}
    socket.onclose = ({ code, reason }) => {
      const why = reason ? `: ${scrub(reason, secrets)}` : ''
      fail(new GeminiDuplexError(`Gemini Duplex closed the connection (${code})${why}`, code))
    }
  })()

  return {
    send(event) {
      if (ready && !ended) socket?.send(JSON.stringify(event))
    },
    errorOf,
    close() {
      if (ended) return
      // Billed until then. One that is being left ends when Google's idle limit does.
      if (ready) socket?.send(JSON.stringify({ event_type: 'interaction.complete' }))
      release()
    },
    leave() {
      if (ended || !ready || !socket) return
      const gone = () => fail(new GeminiDuplexError('Gemini Duplex: the connection was left'))
      stopTimer = deps.setTimer(gone, LEAVE_MS)
      socket.onclose = gone
      socket.send(JSON.stringify({ event_type: 'interaction.disconnect' }))
      socket.close(1000)
    },
  }
}
