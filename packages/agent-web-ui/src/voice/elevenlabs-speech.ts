import type { VoiceSource } from './approvals.js'
import type { VoiceInput } from './chained-transport.js'
import {
  createElevenLabsApi,
  ELEVENLABS_INPUT_RATE,
  type ElevenLabsCredential,
  type ElevenLabsRegion,
  type ElevenLabsSocket,
  type ElevenLabsUse,
  type ScribeStream,
} from './elevenlabs-connection.js'
import type { VoiceActivityDetector, VoiceFrame } from './endpointer.js'
import {
  createGeminiLiveAudio,
  type GeminiLiveAudio,
  type GeminiLiveAudioOptions,
} from './gemini-live-audio.js'
import type { TranscribeAudio } from './recognizer.js'
import { MicError, micProblemOf, type RecordedAudio, type Recording } from './record.js'
import type { SynthesizeSpeech } from './speak.js'

export interface ElevenLabsVoiceSettings {
  /** 0 to 1. */
  stability?: number
  /** 0 to 1. */
  similarityBoost?: number
  /** 0 to 1. */
  style?: number
  speakerBoost?: boolean
  /** 0.7 to 1.2. */
  speed?: number
}

export interface ElevenLabsSpeechOptions {
  /**
   * Gives `{ apiKey }`, or `{ token }`: a single-use token of the type `use` that a server of
   * yours made. Called for every connection and request; nothing is kept.
   */
  credentials: (use: ElevenLabsUse) => ElevenLabsCredential | Promise<ElevenLabsCredential>
  /** The voice that reads, from the account's list of voices. */
  voiceId: string
  /** A model of the text-to-speech WebSocket (default `eleven_flash_v2_5`); it has no v3 or v4. */
  speechModel?: string
  /** What recognizes while the person speaks (default `scribe_v3_live`). */
  realtimeModel?: string
  /** What recognizes a finished recording (default `scribe_v3`). */
  recordingModel?: string
  voiceSettings?: ElevenLabsVoiceSettings
  /** The person's language (BCP-47): a hint for recognition. Give the transport the same. */
  lang?: string
  /** Where the account's data lives (default: ElevenLabs' global address). */
  region?: ElevenLabsRegion
  /** False: ElevenLabs keeps nothing of it (zero retention; enterprise accounts only). */
  logging?: boolean
  /**
   * Told when an utterance could not be recognized while it was spoken; its recording is uploaded
   * instead. Every time means that the live recognition does not work here.
   */
  onFallback?: (error: unknown) => void
  /** Default: the page's (tests). */
  fetch?: typeof globalThis.fetch
  WebSocket?: new (url: string) => ElevenLabsSocket
  /** A monotonic clock in ms (default `performance.now`) and its timers (tests). */
  now?: () => number
  setTimer?: (run: () => void, ms: number) => () => void
}

export interface ElevenLabsInputOptions extends GeminiLiveAudioOptions {
  /** As `VoiceInput.source`. */
  source?: VoiceSource
  /** The microphone (default: the browser's; tests). */
  createAudio?: () => Pick<GeminiLiveAudio, 'open' | 'close'>
}

export interface ElevenLabsSpeech {
  /**
   * An input of the chained transport whose words are recognized WHILE they are spoken. It has a
   * microphone of its own, let go when the transport closes, and leaves `detector` its own.
   */
  input(detector: VoiceActivityDetector, options?: ElevenLabsInputOptions): VoiceInput
  /** The words of an `input`'s recording, or of any other, which is then uploaded. */
  transcribe: TranscribeAudio
  synthesize: SynthesizeSpeech
}

/** This much speech and the recording is sent: quiet and clicks stay on the device. */
const SPEECH_MS = 200
/** A segment ends at the first pause after this long, and at the latest at the second. */
const SEGMENT_MS = 20_000
const LONGEST_SEGMENT_MS = 30_000

const msOf = (samples: number) => (samples / ELEVENLABS_INPUT_RATE) * 1000

/** 16-bit mono PCM as a WAV file. */
const wavOf = (pieces: readonly Int16Array<ArrayBuffer>[]): Blob => {
  const bytes = pieces.reduce((sum, p) => sum + p.byteLength, 0)
  const head = new DataView(new ArrayBuffer(44))
  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) head.setUint8(at + i, s.charCodeAt(i))
  }
  text(0, 'RIFF')
  head.setUint32(4, 36 + bytes, true)
  text(8, 'WAVEfmt ')
  head.setUint32(16, 16, true)
  head.setUint16(20, 1, true)
  head.setUint16(22, 1, true)
  head.setUint32(24, ELEVENLABS_INPUT_RATE, true)
  head.setUint32(28, ELEVENLABS_INPUT_RATE * 2, true)
  head.setUint16(32, 2, true)
  head.setUint16(34, 16, true)
  text(36, 'data')
  head.setUint32(40, bytes, true)
  return new Blob([head, ...pieces], { type: 'audio/wav' })
}

/** One recording: a part of what the open microphone hears. */
interface Part {
  pieces: Int16Array<ArrayBuffer>[]
  askedAt: number
  /** What came since, in ms, and how much of that is taken for older than `askedAt`. */
  heardMs: number
  olderMs: number
  /** Samples of the segment under way. */
  segment: number
  stream?: ScribeStream
  cancel(): void
}

/**
 * ElevenLabs' speech to text and text to speech for `createChainedTransport`:
 * `inputs: speech.input(detector)`, `transcribe: speech.transcribe`,
 * `synthesize: speech.synthesize`.
 */
export const createElevenLabsSpeech = (options: ElevenLabsSpeechOptions): ElevenLabsSpeech => {
  const now = options.now ?? (() => performance.now())
  const api = createElevenLabsApi({
    credentials: async (use) => options.credentials(use),
    region: options.region,
    logging: options.logging,
    fetch: options.fetch ?? ((...args) => globalThis.fetch(...args)),
    WebSocket: options.WebSocket ?? (globalThis.WebSocket as never),
    setTimer:
      options.setTimer ??
      ((run, ms) => {
        const timer = setTimeout(run, ms)
        return () => clearTimeout(timer)
      }),
  })
  /** The recordings whose words are under way. */
  const recognized = new WeakMap<Blob, ScribeStream>()

  const input = (
    detector: VoiceActivityDetector,
    { source, createAudio, ...audioOptions }: ElevenLabsInputOptions = {},
  ): VoiceInput => {
    let mic: { audio: Pick<GeminiLiveAudio, 'open' | 'close'>; ready: Promise<void> } | undefined
    const parts = new Set<Part>()
    /** Everything that may still be connected, also of recordings that were stopped. */
    const streams = new Set<ScribeStream>()
    let onLost: ((err: unknown) => void) | undefined
    let speechMs = 0
    let onWords: ((text: string) => void) | undefined

    const hear = (pcm: Int16Array) => {
      const piece = pcm as Int16Array<ArrayBuffer>
      for (const part of parts) {
        part.pieces.push(piece)
        part.segment += piece.length
        if (!part.stream) {
          part.heardMs += msOf(piece.length)
          // The piece that was being filled is older than the recording, and so are those that
          // waited for a page that was busy: more came than there was time to say.
          const older = Math.max(0.001, part.heardMs - (now() - part.askedAt))
          while (part.pieces.length && part.olderMs < older) {
            const { length } = part.pieces.shift()!
            part.olderMs += msOf(length)
            part.segment -= length
          }
          continue
        }
        part.stream.push(piece)
        if (msOf(part.segment) >= LONGEST_SEGMENT_MS) endSegment(part)
      }
    }
    const letGo = (stream: ScribeStream) => {
      streams.delete(stream)
      stream.close()
    }
    const endSegment = (part: Part) => {
      part.segment = 0
      part.stream!.commit()
    }

    const open = () => {
      const audio = createAudio ? createAudio() : createGeminiLiveAudio(audioOptions)
      const mine: typeof mic = { audio, ready: Promise.resolve() }
      mine.ready = audio
        .open({
          onAudio: (pcm) => {
            if (mic === mine) hear(pcm)
          },
          onLost: (err) => {
            if (mic === mine) onLost?.(err)
          },
        })
        .catch((err) => {
          // Let go in `stop`, which the transport calls then.
          throw new MicError(micProblemOf(err))
        })
      return mine
    }

    const record = async (): Promise<Recording> => {
      const mine = (mic ??= open())
      await mine.ready
      if (mic !== mine) throw new MicError('failed', 'cancelled')
      let end!: () => void
      const ended = new Promise<void>((resolve) => (end = resolve))
      let audio: RecordedAudio | undefined
      const part: Part = {
        pieces: [],
        askedAt: now(),
        heardMs: 0,
        olderMs: 0,
        segment: 0,
        cancel() {
          parts.delete(part)
          if (part.stream) letGo(part.stream)
          part.pieces = []
          end()
        },
      }
      parts.add(part)
      return {
        startedAt: Date.now(),
        ended,
        async stop() {
          if (audio) return audio
          if (!parts.delete(part)) throw new MicError('failed', 'cancelled')
          end()
          const { pieces, stream } = part
          const blob = wavOf(pieces)
          if (stream) {
            const over = () => void streams.delete(stream)
            stream.finish().then(over, over)
            recognized.set(blob, stream)
          }
          return (audio = {
            blob,
            mediaType: 'audio/wav',
            durationMs: msOf(pieces.reduce((sum, p) => sum + p.length, 0)),
          })
        },
        cancel: part.cancel,
      }
    }

    /** After the transport had the frame: once it hears an utterance, one recording is left. */
    const heed = (frame: VoiceFrame) => {
      const ms = frame.ms > 0 ? frame.ms : 0
      speechMs = Math.min(SPEECH_MS, Math.max(0, speechMs + (frame.speech ? ms : -ms)))
      const [part] = parts
      if (!part || parts.size > 1) return
      if (part.stream) {
        if (!frame.speech && msOf(part.segment) >= SEGMENT_MS) endSegment(part)
      } else if (speechMs >= SPEECH_MS) {
        part.stream = api.openScribe(
          options.realtimeModel ?? 'scribe_v3_live',
          options.lang,
          (text) => onWords?.(text),
        )
        streams.add(part.stream)
        for (const piece of part.pieces) part.stream.push(piece)
      }
    }

    return {
      ...(source === undefined ? {} : { source }),
      record,
      partials: (listener) => void (onWords = listener),
      detector: {
        start(onFrame, onError) {
          onLost = onError
          return detector.start((frame) => {
            onFrame(frame)
            heed(frame)
          }, onError)
        },
        stop() {
          const old = mic
          mic = undefined
          old?.audio.close()
          for (const part of [...parts]) part.cancel()
          for (const stream of [...streams]) letGo(stream)
          speechMs = 0
          detector.stop()
        },
      },
    }
  }

  return {
    input,
    async transcribe(audio, { lang, signal }) {
      const stream = recognized.get(audio.blob)
      if (stream) {
        const abort = () => stream.close()
        signal.addEventListener('abort', abort, { once: true })
        if (signal.aborted) abort()
        try {
          return await stream.finish()
        } catch (err) {
          signal.throwIfAborted()
          // Not a word of it is kept: the whole recording is recognized again.
          try {
            options.onFallback?.(err)
          } catch (thrown) {
            console.error(thrown)
          }
        } finally {
          signal.removeEventListener('abort', abort)
        }
      }
      signal.throwIfAborted()
      return api.transcribe(
        audio,
        options.recordingModel ?? 'scribe_v3',
        lang || options.lang,
        signal,
      )
    },
    synthesize: (text, { lang, signal }) => {
      const s = options.voiceSettings
      const model = options.speechModel ?? 'eleven_flash_v2_5'
      return api.synthesize(
        text,
        {
          id: options.voiceId,
          model,
          // The others find it out themselves, and refuse to be told. `options.lang` is the
          // person's: this text may be in another one.
          lang: /_v2_5$/.test(model) ? lang : undefined,
          ...(s
            ? {
                settings: {
                  stability: s.stability,
                  similarity_boost: s.similarityBoost,
                  style: s.style,
                  use_speaker_boost: s.speakerBoost,
                  speed: s.speed,
                },
              }
            : {}),
        },
        signal,
      )
    },
  }
}
