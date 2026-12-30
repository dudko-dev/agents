import { credentialOf } from './credential.js'

/**
 * One WebSocket to Google's Live API: its address, its setup, its messages, its end. Written
 * against https://ai.google.dev/api/live and https://aistudio.google.com/docs/live-api (December
 * 2026).
 *
 * THE CREDENTIAL is a security boundary. A browser cannot set headers on a WebSocket, so it is in
 * the socket's address, and a socket, its events and a failed constructor's message all carry that
 * address: none of them leaves this file, and every text that does has gone through `scrub`.
 */

/**
 * What opens a connection: an API key, or an ephemeral token (its `name`, `auth_tokens/...`) a
 * server of yours made.
 */
export type GeminiLiveCredential = { apiKey: string } | { token: string }

/** The slice of a browser's `WebSocket` this uses. */
export interface GeminiLiveSocket {
  binaryType: string
  onopen: ((event: never) => void) | null
  onmessage: ((event: { data: unknown }) => void) | null
  onerror: ((event: never) => void) | null
  onclose: ((event: { code: number; reason: string }) => void) | null
  send(data: string): void
  close(code?: number): void
}

/** A connection that failed or was closed; never holds the credential or the socket. */
export class GeminiLiveError extends Error {
  override readonly name = 'GeminiLiveError'
  /** The WebSocket's close code, when it was closed. */
  readonly code?: number
  constructor(message: string, code?: number) {
    super(message)
    if (code !== undefined) this.code = code
  }
}

interface LiveServerContent {
  modelTurn?: { parts?: { inlineData?: { data?: string; mimeType?: string } }[] }
  outputTranscription?: { text?: string }
  inputTranscription?: { text?: string }
  interrupted?: boolean
  generationComplete?: boolean
  turnComplete?: boolean
}

export interface LiveServerMessage {
  setupComplete?: unknown
  serverContent?: LiveServerContent
  toolCall?: { functionCalls?: { id?: string; name?: string; args?: unknown }[] }
  toolCallCancellation?: { ids?: string[] }
  voiceActivity?: { type?: string; audioOffset?: string }
  sessionResumptionUpdate?: { newHandle?: string; resumable?: boolean }
  goAway?: { timeLeft?: string }
}

export interface LiveConnection {
  /** Dropped unless the setup is complete. */
  send(message: object): void
  close(): void
}

export interface LiveConnectionDeps {
  credentials: () => Promise<GeminiLiveCredential>
  WebSocket: new (url: string) => GeminiLiveSocket
  setTimer: (run: () => void, ms: number) => () => void
}

const HOST =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.'
const CONNECT_MS = 15_000

/**
 * Google quotes what it was sent, cut short at times: whatever begins like the credential goes, as
 * it is or encoded, and what stands for one in an address.
 */
const scrub = (text: string, secret: string): string => {
  let clean = text
  for (const form of [secret, encodeURIComponent(secret)])
    if (form)
      clean = clean
        .split(form.slice(0, 8))
        .map((part, i) => (i ? part.replace(/^[^\s&"']*/, '[credential]') : part))
        .join('')
  return clean.replace(/\b(key|(?:access_)?token)=[^\s&"']+/gi, '$1=[credential]')
}

/**
 * Connect. `ready` after the setup was taken; `closed` once, for any end but `close()`. Nothing is
 * called after either `close()` or `closed`.
 */
export const connectGeminiLive = (
  deps: LiveConnectionDeps,
  setup: object,
  on: {
    ready: () => void
    message: (message: LiveServerMessage) => void
    /** `ready`: it had been open; else it never was. */
    closed: (error: unknown, context: { ready: boolean }) => void
  },
): LiveConnection => {
  let socket: GeminiLiveSocket | undefined
  let ready = false
  let over = false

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
  const fail = (error: unknown) => {
    if (over) return
    release()
    on.closed(error, { ready })
  }
  const stopTimer = deps.setTimer(
    () => fail(new GeminiLiveError('Gemini Live did not answer in time')),
    CONNECT_MS,
  )

  const receive = (data: unknown) => {
    // The Live API sends its JSON in binary frames.
    let message: LiveServerMessage
    try {
      message = JSON.parse(
        typeof data === 'string' ? data : new TextDecoder().decode(data as ArrayBuffer),
      )
    } catch {
      return
    }
    // It may come twice.
    if (message.setupComplete && !ready) {
      ready = true
      stopTimer()
      on.ready()
    }
    if (!over) on.message(message)
  }

  void (async () => {
    let credential: ReturnType<typeof credentialOf>
    try {
      credential = credentialOf(await deps.credentials(), 'Gemini Live')
    } catch (err) {
      return fail(err)
    }
    if (over) return
    const { kind, secret } = credential
    // A token has a method of its own: https://ai.google.dev/api/live#ephemeral-auth-tokens
    const url =
      HOST +
      (kind === 'token'
        ? 'BidiGenerateContentConstrained?access_token='
        : 'BidiGenerateContent?key=') +
      encodeURIComponent(secret)
    try {
      socket = new deps.WebSocket(url)
    } catch {
      // Its message quotes the address.
      return fail(new GeminiLiveError('The connection to Gemini Live could not be made'))
    }
    // Before a message may come: text decoded from a `Blob` would come out of order.
    socket.binaryType = 'arraybuffer'
    const mine = socket
    socket.onopen = () => mine.send(JSON.stringify({ setup }))
    socket.onmessage = ({ data }) => {
      if (!over) receive(data)
    }
    // Its event says nothing but the address; `onclose` follows.
    socket.onerror = () => {}
    socket.onclose = ({ code, reason }) =>
      fail(
        new GeminiLiveError(
          `Gemini Live closed the connection (${code})${reason ? `: ${scrub(reason, secret)}` : ''}`,
          code,
        ),
      )
  })()

  return {
    send(message) {
      if (ready && !over) socket?.send(JSON.stringify(message))
    },
    close() {
      if (!over) release()
    },
  }
}

/** 16-bit little-endian PCM, as the API has it both ways. */
export const encodePcm = (pcm: Int16Array): string => {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength)
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}

export const decodePcm = (base64: string): Int16Array<ArrayBuffer> => {
  const text = atob(base64)
  const bytes = new Uint8Array(text.length & ~1)
  for (let i = 0; i < bytes.length; i++) bytes[i] = text.charCodeAt(i)
  return new Int16Array(bytes.buffer)
}
