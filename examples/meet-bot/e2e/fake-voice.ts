import type { VoiceTransport, VoiceTransportHandlers } from '@dudko.dev/agent-web-ui/voice-session'
import type { VoiceContext } from '../src/call.ts'
import { HEARD_RATE, SPOKEN_RATE } from '../src/page/audio.ts'
import { tone } from '../src/page/sound.ts'

/**
 * A voice driven by the test in place of the model: it hears the call's sound, is given words as if
 * recognised in it, and says texts as a tone of its own. Like every transport it acts only on what
 * was released.
 */
export const fakeVoice = ({ spokenOver = 0 } = {}) => {
  const talks: FakeTalk[] = []
  let sayMs = 20
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  const createTransport = (context: VoiceContext): VoiceTransport => {
    let handlers: VoiceTransportHandlers
    let ids = 0
    const talk = {
      context,
      hz: 1500,
      /** The last second of the call. */
      heard: Buffer.alloc(0),
      said: [] as string[],
      released: [] as string[],
      results: new Map<string, unknown>(),
      closed: false,
      /** So many of the next texts are spoken over, and not said. */
      spokenOver,
      /** The model answers aloud. */
      answers() {
        handlers.onAgentSpeech(true)
        handlers.onAgentSpeech(false)
      },
      reconnecting: (on: boolean) => handlers.onReconnecting(on),
      /** Somebody in the call says this. */
      async hears(text: string, ms = 20) {
        const id = `u${(ids += 1)}`
        handlers.onUtteranceStart({ id, source: 'other', agoMs: 0 })
        await pause(ms)
        handlers.onUtteranceEnd(id)
        handlers.onTranscript(id, text)
      },
      /** The model calls a function; its result. */
      async calls(name: string, args: object = {}) {
        const id = `f${(ids += 1)}`
        handlers.onFunctionCall({ id, name, arguments: args })
        while (!talk.results.has(id)) await pause(10)
        return talk.results.get(id) as Record<string, any>
      },
      sound(hz: number, ms: number) {
        const pcm = tone(hz, ms, SPOKEN_RATE)
        context.audio.play(new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2))
      },
      fail: () => handlers.onError(new Error('voice'), { fatal: true }),
    }
    talks.push(talk)
    const say = async (text: string) => {
      talk.said.push(text)
      handlers.onAgentSpeech(true)
      await pause(sayMs)
      handlers.onAgentSpeech(false)
      if (talk.spokenOver > 0) {
        talk.spokenOver -= 1
        return { completed: false, spoken: '' }
      }
      return { completed: true, spoken: text }
    }
    return {
      async open(given) {
        handlers = given
        await context.audio.open({
          onAudio: (pcm) => {
            const block = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)
            talk.heard = Buffer.concat([talk.heard, block]).subarray(-HEARD_RATE * 2)
          },
          onLost: () => {},
        })
      },
      close() {
        talk.closed = true
        context.audio.close()
      },
      respond: ({ text }) => void talk.released.push(text),
      say,
      ask: async (text) => ({ completed: false, spoken: text }),
      hold() {},
      interrupt() {},
      sendFunctionResult: (id, output) => void talk.results.set(id, output),
    }
  }
  /** So long it takes to say anything from now on. */
  const slowly = (ms: number) => void (sayMs = ms)
  return { talks, createTransport, slowly }
}

export interface FakeTalk {
  context: VoiceContext
  heard: Buffer
  said: string[]
  released: string[]
  results: Map<string, unknown>
  closed: boolean
  spokenOver: number
  answers(): void
  reconnecting(on: boolean): void
  hears(text: string, ms?: number): Promise<void>
  calls(name: string, args?: object): Promise<Record<string, any>>
  sound(hz: number, ms: number): void
  fail(): void
}
