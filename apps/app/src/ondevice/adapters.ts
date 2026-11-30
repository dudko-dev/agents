import type { TranscribeAudio } from '@dudko.dev/agent-web-react'
import type { MediaTranscriptionModel } from '@dudko.dev/agent-web'
import type { Translate } from '../i18n/format.ts'
import { EMBEDDING_LIMITS } from '../knowledge/limits.ts'
import { EmbedError, type Embedder } from '../knowledge/progress.ts'
import {
  OPENROUTER_MAX_AUDIO_BYTES,
  OPENROUTER_MAX_AUDIO_SECONDS,
  browserDecodeAudio,
  type DecodeAudio,
} from '../providers/openrouter-voice.ts'
import { VoiceInputError } from '../providers/voice-error.ts'
import { DeviceModelError, embedOnDevice, transcribeOnDevice } from './client.ts'
import {
  DEVICE_EMBEDDING_KEY,
  DEVICE_EMBEDDING_MODEL,
  whisperLanguage,
  type DeviceModelId,
} from './models.ts'

/**
 * The on-device models in the app's existing seams - nothing new decides WHEN they run:
 * - Search by meaning's `Embedder` (`knowledge/progress.ts`), `local`: no key, no cost, no
 *   per-minute bound (the device's CPU is the bound: small batches, in the worker);
 * - dictation's `TranscribeAudio` (the React package's recorder) and the core's
 *   `media.transcriptionModel` for voice messages - the recording decoded HERE (the worker has no
 *   audio decoder) to 16 kHz mono, at most 5 minutes, then to the worker. Nothing leaves the device.
 */

/** Texts one call carries to the on-device model: small, so the work yields between batches. */
export const DEVICE_EMBED_BATCH = 8

export const deviceEmbedder = (): Embedder => ({
  key: DEVICE_EMBEDDING_KEY,
  local: true,
  maxPerCall: Math.min(DEVICE_EMBED_BATCH, EMBEDDING_LIMITS.perRequest),
  embed: async (texts, purpose, signal) => {
    try {
      const vectors = await embedOnDevice(DEVICE_EMBEDDING_MODEL, texts, purpose, signal)
      // Free and on the device: no token is charged or counted.
      return { vectors, tokens: 0 }
    } catch (err) {
      if (signal.aborted) throw err
      throw new EmbedError(
        err instanceof DeviceModelError && err.kind === 'missing' ? 'not-offered' : 'failed',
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

const voiceReason = (t: Translate, err: unknown): string =>
  err instanceof VoiceInputError
    ? t(err.reason === 'too-long' ? 'voice.tooLong' : 'voice.unreadable')
    : t(
        err instanceof DeviceModelError && err.kind === 'missing'
          ? 'od.sttMissing'
          : 'od.sttFailed',
      )

/** Dictation by the on-device Whisper (the composer's mic). */
export const transcribeOnDeviceWith =
  (model: DeviceModelId, locale: string, t: Translate): TranscribeAudio =>
  async (audio, { signal }) => {
    try {
      const samples = await samplesOf(new Uint8Array(await audio.blob.arrayBuffer()))
      if (signal.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError')
      return await transcribeOnDevice(model, samples, whisperLanguage(locale), signal)
    } catch (err) {
      if (signal.aborted) throw err
      throw new Error(t('voice.failed', { reason: voiceReason(t, err) }))
    }
  }

type TranscriptionV4 = Extract<MediaTranscriptionModel, { specificationVersion: 'v4' }>

const bytesOf = (audio: Uint8Array | string): Uint8Array =>
  typeof audio === 'string' ? Uint8Array.from(atob(audio), (c) => c.charCodeAt(0)) : audio

/** Voice messages: the core's transcription model, run by the on-device Whisper. */
export const deviceTranscriptionModel = (
  model: DeviceModelId,
  locale: string,
  decode: DecodeAudio = browserDecodeAudio,
): MediaTranscriptionModel => {
  const m: TranscriptionV4 = {
    specificationVersion: 'v4',
    provider: 'device.transcription',
    modelId: model,
    doGenerate: async (options: Parameters<TranscriptionV4['doGenerate']>[0]) => {
      const samples = await samplesOf(bytesOf(options.audio), decode)
      const seconds = samples.length / SAMPLE_RATE
      const text = await transcribeOnDevice(
        model,
        samples,
        whisperLanguage(locale),
        options.abortSignal,
      )
      return {
        text,
        segments: [],
        language: undefined,
        durationInSeconds: seconds,
        warnings: [],
        response: { timestamp: new Date(), modelId: model },
      }
    },
  }
  return m
}
