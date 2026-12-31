import { credentialOf } from './credential.js'

/**
 * One WebSocket to OpenAI's Realtime API: how it is opened, its setup, its events, its end. Written
 * against https://developers.openai.com/api/docs/guides/voice-websockets and the API reference
 * (December 2026).
 *
 * THE CREDENTIAL is a security boundary. A browser cannot set headers on a WebSocket, so it is one
 * of the socket's subprotocols, which a failed constructor's message quotes, and OpenAI's own words
 * may quote a part of it: the socket and its events never leave this file, and every text that does
 * has gone through `scrub`.
 */

/** What opens a connection: an API key, or a client secret (`ek_...`) a server of yours made. */
export type OpenAIRealtimeCredential = { apiKey: string } | { token: string }

/** The slice of a browser's `WebSocket` this uses. */
export interface OpenAIRealtimeSocket {
  onopen: ((event: never) => void) | null
  onmessage: ((event: { data: unknown }) => void) | null
  onerror: ((event: never) => void) | null
  onclose: ((event: { code: number; reason: string }) => void) | null
  send(data: string): void
  close(code?: number): void
}

/** Something OpenAI refused, or a connection that failed; never holds the credential or the socket. */
export class OpenAIRealtimeError extends Error {
  override readonly name = 'OpenAIRealtimeError'
  /**
   * OpenAI's error code (`invalid_api_key`), else the error's type; or the WebSocket's close code.
   * None only when the connection itself failed.
   */
  readonly code?: string | number
  constructor(message: string, code?: string | number) {
    super(message)
    if (code !== undefined) this.code = code
  }
}

interface ApiError {
  type?: string
  code?: string | null
  message?: string
  event_id?: string | null
}

export interface RealtimeOutputItem {
  id?: string
  type?: string
  status?: string
  call_id?: string
  name?: string
  arguments?: string
}

/** The fields of the server's events this uses; which event has which is in the reference. */
export interface RealtimeServerEvent {
  type?: string
  session?: {
    audio?: { input?: { turn_detection?: { create_response?: boolean } | null } }
  }
  response?: {
    id?: string
    status?: string
    status_details?: { reason?: string; error?: ApiError } | null
    metadata?: Record<string, string> | null
  }
  response_id?: string
  item_id?: string
  item?: RealtimeOutputItem
  delta?: string
  transcript?: string
  audio_start_ms?: number
  audio_end_ms?: number
  error?: ApiError
}

export interface RealtimeConnection {
  /** Dropped unless the setup is complete. */
  send(event: object): void
  /** An error of the API's as one that may be shown. */
  errorOf(error: ApiError | undefined, what: string): OpenAIRealtimeError
  close(): void
}

export interface RealtimeConnectionDeps {
  credentials: () => Promise<OpenAIRealtimeCredential>
  WebSocket: new (url: string, protocols: string[]) => OpenAIRealtimeSocket
  setTimer: (run: () => void, ms: number) => () => void
}

const URL_OF = 'wss://api.openai.com/v1/realtime?model='
const CONNECT_MS = 15_000
const SETUP_ID = 'dd-setup'

/** Whatever begins like the credential goes, whole, cut short or masked, and what looks like one. */
const scrub = (text: string, secret: string): string => {
  let clean = text
  if (secret)
    clean = clean
      .split(secret.slice(0, 8))
      .map((part, i) => (i ? part.replace(/^[^\s"']*/, '[credential]') : part))
      .join('')
  return clean.replace(/\b(sk|ek)[-_][^\s"']+/g, '[credential]')
}

/** The API's own refusals of who asks or what is asked: the same again would be refused again. */
const isFinal = ({ type, code }: ApiError): boolean =>
  !!type && !/server_error|rate_limit|session_expired/.test(`${type} ${code}`)

/**
 * Connect. `ready` after the setup was taken; `closed` once, for any end but `close()`. Nothing is
 * called after either `close()` or `closed`.
 */
export const connectOpenAIRealtime = (
  deps: RealtimeConnectionDeps,
  model: string,
  session: object,
  on: {
    ready: () => void
    event: (event: RealtimeServerEvent) => void
    /** `ready`: it had been open; else it never was. `final`: no use to try again. */
    closed: (error: unknown, context: { ready: boolean; final: boolean }) => void
  },
): RealtimeConnection => {
  let socket: OpenAIRealtimeSocket | undefined
  let secret = ''
  let ready = false
  let over = false
  let refusal: { error: OpenAIRealtimeError; final: boolean } | undefined

  const release = () => {
    over = true
    stopTimer()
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
  const fail = (error: unknown, final = false) => {
    if (over) return
    release()
    on.closed(error, { ready, final })
  }
  const stopTimer = deps.setTimer(
    () => fail(new OpenAIRealtimeError('OpenAI Realtime did not answer in time')),
    CONNECT_MS,
  )
  // What the API answered always has a code: without one it would read as a lost connection.
  const errorOf = (error: ApiError | undefined, what: string) =>
    new OpenAIRealtimeError(
      `${what}${error?.message ? `: ${scrub(error.message, secret)}` : ''}`,
      scrub(error?.code || error?.type || 'api_error', secret),
    )

  const receive = (data: unknown) => {
    let event: RealtimeServerEvent
    try {
      event = JSON.parse(String(data)) as RealtimeServerEvent
    } catch {
      return
    }
    if (!event || typeof event !== 'object') return
    if (ready) {
      // An error that answers no event of ours, and nothing after it: why it closes.
      refusal =
        event.type === 'error' && !event.error?.event_id
          ? {
              error: errorOf(event.error, 'OpenAI Realtime ended the session'),
              final: isFinal(event.error ?? {}),
            }
          : undefined
      return on.event(event)
    }
    if (event.type === 'error')
      return fail(
        errorOf(event.error, 'OpenAI Realtime refused the session'),
        isFinal(event.error ?? {}),
      )
    if (event.type === 'session.created')
      return socket?.send(JSON.stringify({ type: 'session.update', event_id: SETUP_ID, session }))
    if (event.type !== 'session.updated') return
    // A model that answers by itself would act on words nobody released to it.
    const detection = event.session?.audio?.input?.turn_detection
    if (detection === null || detection?.create_response === true)
      return fail(
        new OpenAIRealtimeError(
          'OpenAI Realtime did not take the turn detection',
          'turn_detection',
        ),
        true,
      )
    ready = true
    stopTimer()
    on.ready()
  }

  void (async () => {
    let given: string
    try {
      given = credentialOf(await deps.credentials(), 'OpenAI Realtime').secret
    } catch (err) {
      return fail(err)
    }
    if (over) return
    secret = given
    try {
      // A key and a client secret go the same way.
      socket = new deps.WebSocket(URL_OF + encodeURIComponent(model), [
        'realtime',
        `openai-insecure-api-key.${secret}`,
      ])
    } catch {
      // Its message quotes the subprotocols.
      return fail(new OpenAIRealtimeError('The connection to OpenAI could not be made'))
    }
    socket.onmessage = ({ data }) => {
      if (!over) receive(data)
    }
    // Its event says nothing; `onclose` follows.
    socket.onerror = () => {}
    socket.onclose = ({ code, reason }) => {
      const why = reason ? `: ${scrub(reason, secret)}` : ''
      fail(
        refusal?.error ??
          new OpenAIRealtimeError(`OpenAI Realtime closed the connection (${code})${why}`, code),
        refusal?.final,
      )
    }
  })()

  return {
    send(event) {
      if (ready && !over) socket?.send(JSON.stringify(event))
    },
    errorOf,
    close() {
      if (!over) release()
    },
  }
}
