import type { GeminiLiveAudio, GeminiLiveSocket } from '../../dist/voice-session.js'
import { fakeClock, settled } from './voice.ts'

/** A server at the other end of every socket the transport opens, driven by the test. */
export const fakeLive = (clock: ReturnType<typeof fakeClock>) => {
  const sockets: FakeSocket[] = []
  /** Refuse the next setups with these (code, reason). */
  const refusals: [number, string][] = []

  class FakeSocket implements GeminiLiveSocket {
    binaryType = 'blob'
    onopen: ((event: never) => void) | null = null
    onmessage: ((event: { data: unknown }) => void) | null = null
    onerror: ((event: never) => void) | null = null
    onclose: ((event: { code: number; reason: string }) => void) | null = null
    readonly sent: Record<string, any>[] = []
    readonly url: string
    closed: number | undefined
    constructor(url: string) {
      this.url = url
      sockets.push(this)
      void Promise.resolve().then(() => this.onopen?.({} as never))
    }
    send(data: string) {
      const message = JSON.parse(data) as Record<string, any>
      this.sent.push(message)
      if (!message.setup) return
      const refusal = refusals.shift()
      void Promise.resolve().then(() =>
        refusal ? this.drop(...refusal) : this.say({ setupComplete: {} }),
      )
    }
    close(code?: number) {
      this.closed = code ?? 1005
    }
    /** A message of the server's, in a binary frame as Google sends them. */
    say(message: object) {
      this.onmessage?.({ data: new TextEncoder().encode(JSON.stringify(message)).buffer })
    }
    /** The server closes it. */
    drop(code: number, reason = '') {
      this.onerror?.({} as never)
      this.onclose?.({ code, reason })
    }
    get setup() {
      return this.sent[0].setup
    }
    /** What was sent besides the setup and the microphone's sound. */
    get messages() {
      return this.sent.slice(1).filter((m) => !m.realtimeInput?.audio)
    }
    /** How much of the sound it was sent was not silence, in ms. */
    get loudMs() {
      return this.sent
        .filter((m) => m.realtimeInput?.audio)
        .map((m) => Buffer.from(m.realtimeInput.audio.data, 'base64'))
        .filter((bytes) => bytes.some((b) => b !== 0))
        .reduce((ms, bytes) => ms + bytes.length / 2 / 16, 0)
    }
    get audioMs() {
      return this.sent
        .filter((m) => m.realtimeInput?.audio)
        .reduce((ms, m) => ms + (atob(m.realtimeInput.audio.data).length / 2 / 16000) * 1000, 0)
    }

    // What Gemini Live sends, in the order it was seen to send it.
    start(offsetMs: number) {
      this.say({ voiceActivity: { type: 'ACTIVITY_START', audioOffset: `${offsetMs / 1000}s` } })
    }
    words(text: string) {
      this.say({ serverContent: { inputTranscription: { text } } })
    }
    end(text: string) {
      if (text) this.words(text)
      this.say({ voiceActivity: { type: 'ACTIVITY_END', audioOffset: '0s' } })
    }
    speak(text: string, ms: number, loud = true) {
      if (text) this.say({ serverContent: { outputTranscription: { text } } })
      const pcm = new Int16Array(ms * 24).fill(loud ? 9000 : 0)
      const data = Buffer.from(pcm.buffer).toString('base64')
      this.say({
        serverContent: {
          modelTurn: {
            role: 'model',
            parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data } }],
          },
        },
      })
    }
    done() {
      this.say({ serverContent: { generationComplete: true } })
      this.say({ serverContent: { turnComplete: true } })
    }
    interrupted() {
      this.say({ serverContent: { interrupted: true } })
      this.say({ serverContent: { turnComplete: true } })
    }
    call(id: string, name: string, args: object = {}) {
      this.say({ toolCall: { functionCalls: [{ id, name, args }] } })
    }
  }

  // The microphone and the loudspeaker on the same clock.
  let onAudio: ((pcm: Int16Array) => void) | undefined
  let onLost: ((err: unknown) => void) | undefined
  let played: { at: number; ms: number }[] = []
  let next = 0
  let allowed: Promise<void> = Promise.resolve()
  const audio = {
    opened: 0,
    closed: 0,
    /** Every sound that was given, in ms. */
    given: [] as number[],
    silences: 0,
    /** The times the sound was let die away, in ms each. */
    fades: [] as number[],
    refuse: (err: unknown) => {
      allowed = Promise.reject(err)
      allowed.catch(() => {})
    },
    wait: (until: Promise<void>) => void (allowed = until),
    lose: (err: unknown) => onLost?.(err),
    /** Sound is coming out right now. */
    sounding: () => played.some((p) => p.at <= clock.now() && clock.now() < p.at + p.ms),
  }
  const createAudio = (): GeminiLiveAudio => ({
    async open(handlers) {
      audio.opened++
      onAudio = handlers.onAudio
      onLost = handlers.onLost
      await allowed
    },
    play(pcm) {
      const ms = pcm.length / 24
      audio.given.push(ms)
      next = Math.max(next, clock.now())
      played.push({ at: next, ms })
      next += ms
    },
    playedMs: () =>
      played.reduce((sum, p) => sum + Math.max(0, Math.min(p.ms, clock.now() - p.at)), 0),
    silence() {
      audio.silences++
      played = []
      next = 0
    },
    fadeOut(ms) {
      audio.fades.push(ms)
      played = []
      next = 0
    },
    decode: async (blob) => new Int16Array(blob.size * 24).fill(9000),
    close() {
      audio.closed++
      played = []
    },
  })

  return {
    WebSocket: FakeSocket,
    sockets,
    refusals,
    audio,
    createAudio,
    /** The microphone hears `ms` of something, while the clock runs. */
    async hear(ms: number, level = 0) {
      for (let t = 0; t < ms; t += 40) {
        await clock.advance(40)
        onAudio?.(new Int16Array(640).fill(level))
      }
      await settled()
    },
  }
}
