import type { ElevenLabsSocket } from '../../dist/voice-session.js'
import type { fakeClock } from './voice.ts'

type Json = Record<string, any>

const REALTIME_MODELS = ['scribe_v2_realtime', 'scribe_v3_live']
const RECORDING_MODELS = ['scribe_v2', 'scribe_v3']
// https://elevenlabs.io/docs: the WebSocket has neither v3 nor v4.
const SPEECH_MODELS = ['eleven_flash_v2_5', 'eleven_flash_v2', 'eleven_multilingual_v2']
const RATE = 16_000
/** It ends a segment itself after about this long. */
const AUTO_COMMIT_MS = 36_000
/** Less new sound than this and a commit is refused. */
const LEAST_COMMIT_MS = 300

/**
 * ElevenLabs at the other end of `fetch` and of every socket. Sound is made of samples that all
 * have the number of a word (`word(n)`), and it recognizes exactly those: a test sees which sound
 * came, and in which segment. What the docs say is refused is refused.
 */
export const fakeElevenLabs = (
  clock: ReturnType<typeof fakeClock>,
  { host = 'api.elevenlabs.io', apiKey = 'xi-secret-key-1' } = {},
) => {
  const words: string[] = ['']
  const sockets: FakeSocket[] = []
  const requests: {
    url: URL
    method?: string
    headers: Record<string, string>
    form?: FormData
  }[] = []
  const requestInits: RequestInit[] = []
  const tokens = new Map<string, string>()
  let made = 0
  const state = {
    /** Hold back what the server would send, until `release`. */
    held: false,
    /** Answer the next requests to `path` with these. */
    refusals: [] as { path: string; status: number; body: unknown }[],
  }
  let queue: (() => void)[] = []
  const later = (run: () => void) => {
    if (state.held) queue.push(run)
    else void Promise.resolve().then(run)
  }

  const mint = (use: string) => {
    const token = `sutkn_${use}_${++made}`
    tokens.set(token, use)
    return token
  }
  /** Consumed on use. */
  const spend = (token: string | null, use: string) => {
    const good = token !== null && tokens.get(token) === use
    if (good) tokens.delete(token)
    return good
  }

  const add = (said: number[], samples: Int16Array) => {
    for (const s of samples) if (s && s !== said.at(-1)) said.push(s)
    return said
  }
  const textOf = (said: number[]) => said.map((s) => words[s]).join(' ')

  class FakeSocket implements ElevenLabsSocket {
    onopen: ((event: never) => void) | null = null
    onmessage: ((event: { data: unknown }) => void) | null = null
    onerror: ((event: never) => void) | null = null
    onclose: ((event: { code: number; reason: string }) => void) | null = null
    readonly url: URL
    readonly sent: Json[] = []
    readonly realtime: boolean
    closed: number | undefined
    started = false
    /** Every segment's text, as it was ended. */
    readonly segments: string[] = []
    private said: number[] = []
    private samples = 0
    private text = ''
    constructor(url: string) {
      this.url = new URL(url)
      if (this.url.protocol !== 'wss:' || this.url.host !== host)
        throw new Error(`No such server: ${url}`)
      sockets.push(this)
      const { pathname, searchParams: q } = this.url
      this.realtime = pathname === '/v1/speech-to-text/realtime'
      later(() => {
        if (this.closed !== undefined) return
        this.onopen?.({} as never)
        if (!this.realtime) {
          if (!SPEECH_MODELS.includes(q.get('model_id') ?? '')) this.refuse('invalid_model')
          if (q.get('language_code') && !q.get('model_id')?.endsWith('_v2_5'))
            this.refuse('unsupported_language')
          return
        }
        if (!spend(q.get('token'), 'realtime_scribe')) return this.refuse('auth_error')
        if (!REALTIME_MODELS.includes(q.get('model_id') ?? ''))
          return this.refuse('invalid_request')
        if (q.get('audio_format') !== 'pcm_16000') return this.refuse('invalid_request')
        this.started = true
        this.say({ message_type: 'session_started', session_id: 's', config: {} })
      })
    }
    send(data: string) {
      if (this.closed !== undefined) return
      const message = JSON.parse(data) as Json
      this.sent.push(message)
      later(() => (this.realtime ? this.hear(message) : this.readAloud(message)))
    }
    close(code?: number) {
      this.closed ??= code ?? 1005
    }
    say(message: object) {
      if (this.closed === undefined) this.onmessage?.({ data: JSON.stringify(message) })
    }
    drop(code: number, reason = '') {
      if (this.closed !== undefined) return
      this.onerror?.({} as never)
      this.closed = code
      this.onclose?.({ code, reason })
    }
    /** As ElevenLabs does: the error, then the end. Its text quotes the address here. */
    refuse(type: string) {
      this.say(
        this.realtime
          ? { message_type: type, error: `${type} for ${this.url}` }
          : { message: `${type} for ${this.url} ${apiKey}`, error: type, code: 1008 },
      )
      this.drop(1008, `${type} ${this.url}`)
    }
    get soundMs() {
      return (this.samples / RATE) * 1000
    }
    private hear(message: Json) {
      if (!this.started) return this.refuse('input_error')
      if (message.message_type !== 'input_audio_chunk' || message.sample_rate !== RATE)
        return this.refuse('input_error')
      const bytes = Uint8Array.from(atob(message.audio_base_64), (c) => c.charCodeAt(0))
      this.samples += bytes.length / 2
      add(this.said, new Int16Array(bytes.buffer))
      if (!message.commit) {
        this.say({ message_type: 'partial_transcript', text: textOf(this.said) })
        if (this.soundMs >= AUTO_COMMIT_MS) this.commit()
      } else if (this.soundMs < LEAST_COMMIT_MS) this.refuse('commit_throttled')
      else this.commit()
    }
    commit() {
      const text = textOf(this.said)
      this.said = []
      this.samples = 0
      this.segments.push(text)
      this.say({ message_type: 'committed_transcript', text: ` ${text} ` })
    }
    private readAloud(message: Json) {
      if (this.sent[0] === message) {
        const token = this.url.searchParams.get('single_use_token')
        if (message.text !== ' ') return this.refuse('bad_first_message')
        if (message['xi-api-key'] !== apiKey && !spend(token, 'tts_websocket'))
          return this.refuse('invalid_api_key')
        return
      }
      this.text += message.text
      if (message.text !== '') return
      const audio = btoa(`mp3:${this.text}`)
      this.say({ audio: audio.slice(0, 8), alignment: null })
      this.say({ audio: audio.slice(8), alignment: null })
      this.say({ audio: null, isFinal: true })
      this.drop(1000)
    }
  }

  const fetch = async (address: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(address))
    if (url.origin !== `https://${host}`) throw new Error(`No such server: ${url}`)
    const headers = init.headers as Record<string, string>
    const form = init.body instanceof FormData ? init.body : undefined
    requests.push({ url, method: init.method, headers, form })
    requestInits.push(init)
    const at = state.refusals.findIndex((r) => r.path === url.pathname)
    if (at >= 0) {
      const [{ status, body }] = state.refusals.splice(at, 1)
      return Response.json(body, { status })
    }
    if (state.held)
      await new Promise<void>((resolve, reject) => {
        queue.push(resolve)
        init.signal?.addEventListener('abort', () =>
          reject(new DOMException(`aborted ${url} ${headers['xi-api-key']}`, 'AbortError')),
        )
      })
    const unauthorized = () =>
      Response.json(
        { detail: { status: 'invalid_api_key', message: `Invalid key ${apiKey}` } },
        { status: 401 },
      )
    const keyed = headers['xi-api-key'] === apiKey
    const use = /^\/v1\/single-use-token\/(\w+)$/.exec(url.pathname)?.[1]
    if (use) return keyed ? Response.json({ token: mint(use) }) : unauthorized()
    if (url.pathname !== '/v1/speech-to-text' || !form) return new Response('', { status: 404 })
    if (!keyed && !spend(url.searchParams.get('token'), 'batch_scribe')) return unauthorized()
    if (!RECORDING_MODELS.includes(String(form.get('model_id'))))
      return Response.json({ detail: { status: 'invalid_model_id' } }, { status: 400 })
    const file = form.get('file') as File
    const bytes = await file.arrayBuffer()
    // Our own WAV files, else what the test wrote into the file.
    const text =
      file.type === 'audio/wav'
        ? textOf(add([], new Int16Array(bytes, 44)))
        : new TextDecoder().decode(bytes)
    return Response.json({ language_code: 'eng', text })
  }

  return {
    sockets,
    requests,
    requestInits,
    state,
    apiKey,
    mint,
    get realtime() {
      return sockets.filter((s) => s.realtime)
    },
    get voices() {
      return sockets.filter((s) => !s.realtime)
    },
    get uploads() {
      return requests.filter((r) => r.url.pathname === '/v1/speech-to-text')
    },
    release() {
      state.held = false
      const waiting = queue
      queue = []
      for (const run of waiting) run()
    },
    /** `ms` of sound that is this word; '' is quiet. */
    sound(word: string, ms: number): Int16Array {
      if (word && !words.includes(word)) words.push(word)
      return new Int16Array((RATE * ms) / 1000).fill(words.indexOf(word))
    },
    deps: {
      fetch: fetch as typeof globalThis.fetch,
      WebSocket: FakeSocket,
      setTimer: clock.setTimer,
    },
  }
}

/** A microphone as the `input` opens it: `hear` gives it sound. */
export const fakeMicrophone = () => {
  const opened: { closed: boolean; hear(pcm: Int16Array): void; lose(err: unknown): void }[] = []
  const state = { opening: async () => {} }
  return {
    opened,
    state,
    open: () => opened.filter((m) => !m.closed).length,
    hear: (pcm: Int16Array) => opened.at(-1)!.hear(pcm),
    createAudio: () => {
      const mic = { closed: false, hear: (_: Int16Array) => {}, lose: (_: unknown) => {} }
      opened.push(mic)
      return {
        async open(handlers: {
          onAudio: (pcm: Int16Array) => void
          onLost: (err: unknown) => void
        }) {
          await state.opening()
          mic.hear = handlers.onAudio
          mic.lose = handlers.onLost
        },
        close: () => void (mic.closed = true),
      }
    },
  }
}
