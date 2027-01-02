import type { TranscribeAudio } from '@dudko.dev/agent-web-react'
import type { MediaImageModel, MediaTranscriptionModel } from '@dudko.dev/agent-web'
import type { Translate } from '../i18n/format.ts'
import { EMBEDDING_LIMITS } from '../knowledge/limits.ts'
import { EmbedError, type Embedder } from '../knowledge/progress.ts'
import { embeddingTokens } from '../knowledge/tokens.ts'
import {
  OPENROUTER_MAX_AUDIO_BYTES,
  OPENROUTER_MAX_AUDIO_SECONDS,
  browserDecodeAudio,
  type DecodeAudio,
} from '../providers/openrouter-voice.ts'
import { VoiceInputError } from '../providers/voice-error.ts'
import {
  DeviceModelError,
  embedOnDevice,
  generateImageOnDevice,
  transcribeOnDevice,
} from './client.ts'
import {
  DEVICE_EMBEDDING_KEY,
  DEVICE_EMBEDDING_MODEL,
  imageSizeOf,
  E5_WINDOW,
  embeddingWindowOf,
  IMAGE_BOUND_MS,
  transcribeBoundMs,
  sttLanguage,
  type DeviceModelId,
} from './models.ts'

/**
 * The on-device models in the app's existing seams - nothing new decides WHEN they run:
 * - Search by meaning's `Embedder` (`knowledge/progress.ts`), `local`: no key, no cost, no
 *   per-minute bound (the device's CPU is the bound: small batches, in the worker); every text
 *   in pieces that fit e5's window whole (`splitForWindow`), its vector their mean;
 * - dictation's `TranscribeAudio` (the React package's recorder) and the core's
 *   `media.transcriptionModel` for voice messages - the recording decoded HERE (the worker has no
 *   audio decoder) to 16 kHz mono, at most 5 minutes, then to the worker. The recording never
 *   leaves the device; its TEXT goes on like anything typed. A failure is a marker
 *   (`deviceMarker`), said in the catalog's words - never an English sentence of the code.
 */

/** Texts one call carries to the on-device model: small, so the work yields between batches. */
export const DEVICE_EMBED_BATCH = 8

/**
 * A text in pieces of at most `maxChars` characters AND `maxEstimatedTokens` by the core's
 * estimate (`E5_WINDOW`), cut at a space where there is one: together they are the whole text, so
 * nothing of it falls past the model's 512 tokens. A text that fits is one piece.
 */
export const splitForWindow = (
  text: string,
  window: { maxChars: number; maxEstimatedTokens: number } = E5_WINDOW,
): string[] => {
  const fits = (s: string) =>
    s.length <= window.maxChars && embeddingTokens(s) <= window.maxEstimatedTokens
  if (fits(text)) return [text]
  const pieces: string[] = []
  let rest = text
  while (rest.length > 0) {
    if (fits(rest)) {
      pieces.push(rest)
      break
    }
    // The longest head that fits (the estimate grows with the length), then back to a space.
    let lo = 1
    let hi = Math.min(rest.length, window.maxChars)
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2)
      if (fits(rest.slice(0, mid))) lo = mid
      else hi = mid - 1
    }
    const space = rest.lastIndexOf(' ', lo - 1)
    const cut = space > lo / 2 ? space + 1 : lo
    pieces.push(rest.slice(0, cut))
    rest = rest.slice(cut)
  }
  return pieces
}

/** The mean of unit vectors, of unit length again (a text's vector from its pieces'). */
export const meanVector = (vectors: readonly number[][]): number[] => {
  if (vectors.length === 1) return vectors[0]
  const out = new Array<number>(vectors[0]?.length ?? 0).fill(0)
  for (const v of vectors) for (let i = 0; i < out.length; i++) out[i] += v[i] ?? 0
  const norm = Math.hypot(...out) || 1
  return out.map((x) => x / norm)
}

export const deviceEmbedder = (
  embed: typeof embedOnDevice = embedOnDevice,
  key: string = DEVICE_EMBEDDING_KEY,
  model: DeviceModelId = DEVICE_EMBEDDING_MODEL,
): Embedder => ({
  key,
  local: true,
  maxPerCall: Math.min(DEVICE_EMBED_BATCH, EMBEDDING_LIMITS.perRequest),
  embed: async (texts, purpose, signal) => {
    try {
      const split = texts.map((t) => splitForWindow(t, embeddingWindowOf(model)))
      const pieces = split.flat()
      const vectors: number[][] = []
      for (let at = 0; at < pieces.length; at += DEVICE_EMBED_BATCH)
        vectors.push(
          ...(await embed(model, pieces.slice(at, at + DEVICE_EMBED_BATCH), purpose, signal)),
        )
      if (vectors.length !== pieces.length) throw new DeviceModelError('failed')
      let n = 0
      const out = split.map((s) => meanVector(vectors.slice(n, (n += s.length))))
      // Free and on the device: no token is charged or counted.
      return { vectors: out, tokens: 0 }
    } catch (err) {
      if (signal.aborted) throw err
      throw new EmbedError(
        err instanceof DeviceModelError && err.kind === 'missing'
          ? 'device-missing'
          : 'device-failed',
      )
    }
  },
})

const SAMPLE_RATE = 16_000

/** A recording as Whisper takes it: 16 kHz mono, bounded before anything runs. */
export const samplesOf = async (
  bytes: Uint8Array,
  decode: DecodeAudio = browserDecodeAudio,
): Promise<Float32Array> => {
  if (bytes.byteLength > OPENROUTER_MAX_AUDIO_BYTES) throw new VoiceInputError('too-long')
  const decoded = await decode(bytes, SAMPLE_RATE)
  const seconds = decoded.samples.length / decoded.sampleRate
  if (!(seconds <= OPENROUTER_MAX_AUDIO_SECONDS)) throw new VoiceInputError('too-long')
  if (decoded.samples.length === 0) throw new VoiceInputError('unreadable')
  return decoded.samples
}

/** Why a transcription on the device failed, as one word (`[device <word>]`). */
export type DeviceVoiceFailure = 'too-long' | 'unreadable' | 'missing' | 'timeout' | 'failed'

export const deviceFailureOf = (err: unknown): DeviceVoiceFailure =>
  err instanceof VoiceInputError && (err.reason === 'too-long' || err.reason === 'unreadable')
    ? err.reason
    : err instanceof DeviceModelError && (err.kind === 'missing' || err.kind === 'timeout')
      ? err.kind
      : 'failed'

/** What a failed on-device transcription leaves in a run's error: a word, never the code's text. */
export const deviceMarker = (err: unknown): string => `[device ${deviceFailureOf(err)}]`

const REASON_KEY = {
  'too-long': 'voice.tooLong',
  unreadable: 'voice.unreadable',
  missing: 'od.sttMissing',
  timeout: 'od.sttTimeout',
  failed: 'od.sttFailed',
} as const

/** Dictation by the on-device Whisper (the composer's mic). */
export const transcribeOnDeviceWith =
  (
    model: DeviceModelId,
    locale: string,
    t: Translate,
    decode: DecodeAudio = browserDecodeAudio,
    run: typeof transcribeOnDevice = transcribeOnDevice,
  ): TranscribeAudio =>
  async (audio, { signal, lang }) => {
    try {
      const samples = await samplesOf(new Uint8Array(await audio.blob.arrayBuffer()), decode)
      if (signal.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError')
      const seconds = samples.length / SAMPLE_RATE
      return await run(
        model,
        samples,
        // The language the mode speaks (the chat's own), where it says one.
        sttLanguage(model, lang || locale),
        signal,
        transcribeBoundMs(model, seconds),
      )
    } catch (err) {
      if (signal.aborted) throw err
      throw new Error(t('voice.failed', { reason: t(REASON_KEY[deviceFailureOf(err)]) }))
    }
  }

type TranscriptionV4 = Extract<MediaTranscriptionModel, { specificationVersion: 'v4' }>

const bytesOf = (audio: Uint8Array | string): Uint8Array =>
  typeof audio === 'string' ? Uint8Array.from(atob(audio), (c) => c.charCodeAt(0)) : audio

/**
 * Voice messages: the core's transcription model, run by the on-device Whisper - watched like a
 * provider's (`watchTranscriptionModel`): a failure throws its marker (`[device too-long]`,
 * `[device missing]`, …), which the chat says in the catalog's words (`toUserError`); a stop is
 * passed on as it is.
 */
export const deviceTranscriptionModel = (
  model: DeviceModelId,
  locale: string,
  decode: DecodeAudio = browserDecodeAudio,
  run: typeof transcribeOnDevice = transcribeOnDevice,
): MediaTranscriptionModel => {
  const m: TranscriptionV4 = {
    specificationVersion: 'v4',
    provider: 'device.transcription',
    modelId: model,
    doGenerate: async (options: Parameters<TranscriptionV4['doGenerate']>[0]) => {
      try {
        if (options.abortSignal?.aborted)
          throw options.abortSignal.reason ?? new DOMException('Aborted', 'AbortError')
        const samples = await samplesOf(bytesOf(options.audio), decode)
        const seconds = samples.length / SAMPLE_RATE
        const text = await run(
          model,
          samples,
          sttLanguage(model, locale),
          options.abortSignal,
          transcribeBoundMs(model, seconds),
        )
        return {
          text,
          segments: [],
          language: undefined,
          durationInSeconds: seconds,
          warnings: [],
          response: { timestamp: new Date(), modelId: model },
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError' || options.abortSignal?.aborted) throw err
        throw new Error(`speech to text failed ${deviceMarker(err)}`)
      }
    },
  }
  return m
}

type ImageV4 = Extract<MediaImageModel, { specificationVersion: 'v4' }>

/** Why a picture on this device failed, as one word (`[device image <word>]`). */
export type DeviceImageFailure = 'stopped' | 'missing' | 'timeout' | 'no-gpu' | 'failed'

export const deviceImageFailureOf = (err: unknown): DeviceImageFailure =>
  err instanceof DeviceModelError && err.kind === 'aborted'
    ? 'stopped'
    : err instanceof DeviceModelError &&
        (err.kind === 'missing' || err.kind === 'timeout' || err.kind === 'no-gpu')
      ? err.kind
      : 'failed'

/** What the model reads when a picture on this device failed: plain words, and the marker. */
const IMAGE_FAILURE_TEXT: Record<DeviceImageFailure, string> = {
  stopped: 'the person stopped the picture while it was made (do not make it again unless asked)',
  missing: 'the model of pictures is not on this device (it can be downloaded in Settings)',
  timeout: 'the model of pictures on this device took too long and was stopped',
  'no-gpu': 'this browser gives no graphics chip (WebGPU) to run the model of pictures on',
  failed: 'the model of pictures on this device could not run (the device may be short of memory)',
}

/**
 * `generate_image` "On this device": the core's image model, run by the on-device model of
 * pictures in its worker (Janus-Pro on the graphics chip, LCM on the processor) - the description goes to that worker and nowhere
 * else, the picture (a square PNG: 384 px from Janus-Pro, 512 from LCM - `imageSizeOf`) comes back as a provider's would. One picture a call; a
 * size or an aspect ratio asked for is not taken (said as a warning), nor reference pictures
 * (`supportsFileInputs` false). The run's Stop stops it (its signal terminates the worker).
 */
export const deviceImageModel = (
  model: DeviceModelId,
  run: typeof generateImageOnDevice = generateImageOnDevice,
  boundMs: number = IMAGE_BOUND_MS,
): MediaImageModel => {
  const m: ImageV4 = {
    specificationVersion: 'v4',
    provider: 'device.image',
    modelId: model,
    maxImagesPerCall: 1,
    supportsFileInputs: false,
    doGenerate: async (options: Parameters<ImageV4['doGenerate']>[0]) => {
      if (options.abortSignal?.aborted)
        throw options.abortSignal.reason ?? new DOMException('Aborted', 'AbortError')
      const prompt = (options.prompt ?? '').trim()
      if (!prompt) throw new Error('a picture on this device needs a description')
      const warnings: ImageV4Warning[] = []
      const side = imageSizeOf(model)
      if (options.size && options.size !== `${side}x${side}`)
        warnings.push({
          type: 'unsupported',
          feature: 'size',
          details: `this model makes ${side}x${side} pictures only`,
        })
      if (options.aspectRatio && options.aspectRatio !== '1:1')
        warnings.push({
          type: 'unsupported',
          feature: 'aspectRatio',
          details: 'this model makes square pictures only',
        })
      try {
        const image = await run(model, prompt, options.abortSignal, boundMs)
        return {
          images: [image],
          warnings,
          response: { timestamp: new Date(), modelId: model, headers: undefined },
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError' || options.abortSignal?.aborted) throw err
        const why = deviceImageFailureOf(err)
        throw new Error(`picture failed: ${IMAGE_FAILURE_TEXT[why]} [device image ${why}]`)
      }
    },
  }
  return m
}

type ImageV4Warning = Awaited<ReturnType<ImageV4['doGenerate']>>['warnings'][number]
