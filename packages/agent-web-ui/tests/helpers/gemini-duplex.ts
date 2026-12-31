import type { GeminiLiveAudio, GeminiLiveSocket } from '../../dist/voice-session.js'
import { fakeLive } from './gemini-live.ts'
import { fakeClock, settled } from './voice.ts'

/**
 * Google's Live Interactions API with `gemini-live-duplex-1`, as its documentation has it
 * (December 2026) - nobody has compared it with the service. It keeps the interactions, refuses
 * what Google refuses, and hears what it is sent. The Live API beside it (questions, readings) is
 * `fakeLive`; the microphone and the loudspeaker are one for both.
 */
export const fakeDuplex = (clock: ReturnType<typeof fakeClock>) => {
  const live = fakeLive(clock)
  const requests: { path: string; key: string | null; init: RequestInit; body: any }[] = []
  /** The next requests are answered with these (status, message). */
  const refusals: [number, string][] = []
  const interactions = new Map<string, { body: any; token: string; calls: Set<string> }>()
  const sockets: DuplexSocket[] = []
  let made = 0

  const answer = (status: number, body: object) => new Response(JSON.stringify(body), { status })
  const make = (body: any) => {
    const id = `interaction-${++made}`
    interactions.set(id, { body, token: `auth_tokens/secret-of-${id}`, calls: new Set() })
    return id
  }
  const fetch = (async (url: string, init: RequestInit) => {
    const { pathname, protocol, host, search } = new URL(url)
    if (protocol !== 'https:' || host !== 'generativelanguage.googleapis.com' || search)
      throw new Error(`Not Google: ${url}`)
    const body = JSON.parse(init.body as string)
    const key = new Headers(init.headers).get('x-goog-api-key')
    requests.push({ path: pathname, key, init, body })
    const refusal = refusals.shift()
    if (refusal) return answer(refusal[0], { error: { code: 'refused', message: refusal[1] } })
    if (pathname === '/v1beta/interactions') {
      if (body.generation_config.thinking_level === 'minimal')
        return answer(400, { error: { code: 'invalid_request', message: 'thinking_level' } })
      if (body.store !== false || (body.input && body.input_mode !== 'silent'))
        return answer(400, { error: { code: 'invalid_request', message: 'Invalid request' } })
      return answer(200, { id: make(body) })
    }
    const [, id] = /^\/v1beta\/interactions\/([^/]+)\/auth_tokens$/.exec(pathname) ?? []
    const interaction = interactions.get(id)
    if (!interaction) return answer(404, { error: { code: 'not_found', message: 'Not found' } })
    return answer(200, { auth_token: interaction.token, expires_at: '2026-12-30T00:00:00Z' })
  }) as typeof globalThis.fetch

  class DuplexSocket implements GeminiLiveSocket {
    binaryType = 'blob'
    onopen: ((event: never) => void) | null = null
    onmessage: ((event: { data: unknown }) => void) | null = null
    onerror: ((event: never) => void) | null = null
    onclose: ((event: { code: number; reason: string }) => void) | null = null
    readonly sent: Record<string, any>[] = []
    readonly url: string
    closed: number | undefined
    /** Google knows that it is gone. */
    detached = false
    id = ''
    private transcripts = 0
    constructor(url: string) {
      this.url = url
      sockets.push(this)
      void Promise.resolve().then(() => this.onopen?.({} as never))
    }
    send(data: string) {
      const event = JSON.parse(data) as Record<string, any>
      this.sent.push(event)
      const type = event.event_type
      if (type === 'interaction.connect') {
        const token = new URL(this.url).searchParams.get('auth_token')
        const found = interactions.get(event.id)
        void Promise.resolve().then(() => {
          if (sockets.some((other) => other !== this && other.id === event.id && !other.detached)) {
            this.error('failed_precondition', 'The interaction has a client already')
            return this.drop(1008)
          }
          if (!found || found.token !== token) {
            this.say({ event_type: 'error', error: { code: 'not_found', message: 'No session' } })
            return this.drop(1008)
          }
          this.id = event.id
          this.say({ event_type: 'interaction.connected' })
        })
      } else if (!this.id) throw new Error(`${type} before interaction.connected`)
      else if (type === 'function_result') {
        if (!interactions.get(this.id)?.calls.delete(event.call_id))
          this.error('invalid_call_id', `Unknown call ${event.call_id}`)
      } else if (type === 'interaction.complete') interactions.delete(this.id)
      else if (type !== 'input.audio.append' && type !== 'interaction.disconnect')
        this.error('unsupported', `${type} is not supported by this model`)
    }
    close(code?: number) {
      this.closed = code ?? 1005
      // The other side answers.
      void settled().then(() => {
        this.detached = true
        this.onclose?.({ code: 1000, reason: '' })
      })
    }
    say(event: object) {
      this.onmessage?.({ data: new TextEncoder().encode(JSON.stringify(event)).buffer })
    }
    error(code: string, message: string) {
      this.say({ event_type: 'error', error: { code, message } })
    }
    drop(code: number, reason = '') {
      this.detached = true
      this.onerror?.({} as never)
      this.onclose?.({ code, reason })
    }
    /** What was sent besides sound. */
    get events() {
      return this.sent.filter((e) => e.event_type !== 'input.audio.append')
    }
    get results() {
      return this.sent.filter((e) => e.event_type === 'function_result')
    }
    /** The sound it was given, in ms: all of it, and what was not silence. */
    get heard() {
      const pieces = this.sent
        .filter((e) => e.event_type === 'input.audio.append')
        .map((e) => new Int16Array(new Uint8Array(Buffer.from(e.data, 'base64')).buffer))
      const ms = (all: Int16Array[]) => all.reduce((sum, pcm) => sum + pcm.length / 16, 0)
      return { ms: ms(pieces), loudMs: ms(pieces.filter((pcm) => pcm.some((s) => s !== 0))) }
    }

    /** What somebody said, in one transcript or as more of one. */
    transcript(source: 'user' | 'model', text = '', type: 'interim' | 'final' = 'final') {
      const id = `tr_${++this.transcripts}`
      this.say({ event_type: 'output.transcript.start', transcript_id: id, source })
      if (text) this.words(id, text, type)
      return id
    }
    words(id: string, text: string, type: 'interim' | 'final' = 'final') {
      this.say({
        event_type: 'output.transcript.delta',
        transcript_id: id,
        text,
        transcription_type: type,
      })
    }
    /** No more words of it. */
    stop(id: string) {
      this.say({ event_type: 'output.transcript.stop', transcript_id: id })
    }
    sound(ms: number, loud = true) {
      const pcm = new Int16Array(ms * 24).fill(loud ? 9000 : 0)
      const data = Buffer.from(pcm.buffer).toString('base64')
      this.say({ event_type: 'output.audio.append', stream_id: 'out_0', data })
    }
    /** The model says something, `ms` long. */
    speak(text: string, ms: number) {
      const id = this.transcript('model', text)
      this.sound(ms)
      return id
    }
    call(id: string, name: string, args: object = {}) {
      interactions.get(this.id)?.calls.add(id)
      this.say({ event_type: 'function_call', call_id: id, name, arguments: args })
    }
    usage(seconds: number) {
      this.say({
        event_type: 'interaction.status_update',
        interaction_id: this.id,
        status: 'in_progress',
        usage: { total_audio_seconds: seconds },
      })
    }
  }

  const WebSocket = function (url: string) {
    return url.includes('/interactions/live') ? new DuplexSocket(url) : new live.WebSocket(url)
  } as unknown as new (url: string) => GeminiLiveSocket

  let onAudio: ((pcm: Int16Array) => void) | undefined
  const createAudio = (): GeminiLiveAudio => {
    const audio = live.createAudio()
    return {
      ...audio,
      open(handlers) {
        onAudio = handlers.onAudio
        return audio.open(handlers)
      },
    }
  }
  const microphone = async (ms: number, level: number) => {
    for (let t = 0; t < ms; t += 40) {
      await clock.advance(40)
      onAudio?.(Int16Array.from({ length: 640 }, (_, i) => (i % 2 ? level : -level)))
    }
    await settled()
  }

  return {
    WebSocket,
    fetch,
    createAudio,
    audio: live.audio,
    /** The Live API's sockets: questions and readings. */
    live: live.sockets,
    sockets,
    requests,
    refusals,
    interactions,
    make,
    /** The microphone hears nobody, or somebody, for `ms`. */
    quiet: (ms: number) => microphone(ms, 10),
    speech: (ms: number) => microphone(ms, 3000),
  }
}
