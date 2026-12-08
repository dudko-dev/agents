import type { DownloadConsent } from './download.ts'
import { NLI_HYPOTHESIS_CHARS, NLI_MAX_OPTIONS, NLI_PREMISE_CHARS } from './nli.ts'
import {
  CLIP_SECONDS,
  SPEAK_MAX_CHARS,
  SPEECH_RATE,
  isDeviceModelId,
  type DeviceModelId,
} from './models.ts'

/**
 * The page ↔ on-device worker messages. One request at a time per id (`rid`); the worker answers
 * each with `ok` / `error` (and `progress` while a download runs). Nothing here carries a key or
 * anything of the person's but the texts to embed and the audio to transcribe, which go to this
 * worker only.
 */
export type DeviceRequest =
  | { rid: number; op: 'download'; model: DeviceModelId; consent: DownloadConsent }
  | { rid: number; op: 'abort'; target: number }
  | {
      rid: number
      op: 'embed'
      model: DeviceModelId
      texts: string[]
      purpose: 'document' | 'query'
    }
  | {
      rid: number
      op: 'transcribe'
      model: DeviceModelId
      samples: Float32Array
      language?: string
    }
  | {
      rid: number
      op: 'speak'
      model: DeviceModelId
      /** A piece of the answer to read. */
      text: string
      /** The person's clip, 24 kHz mono (at most `CLIP_SECONDS`), and its key (its voice's name). */
      clip: Float32Array
      voice: string
      /** The piece's language (ISO 639-1), for a model of several (Chatterbox Multilingual). */
      language?: string
    }
  | {
      rid: number
      op: 'say'
      model: DeviceModelId
      /** A piece of the answer to read. */
      text: string
      /** One of the model's preset voices (`DeviceModel.voices`). */
      voice: string
      /** The piece's language (ISO 639-1), when known. */
      language?: string
    }
  | {
      rid: number
      op: 'classify'
      model: DeviceModelId
      /** What the question is about (`nli.ts`' `nliPremise`). */
      premise: string
      /** One statement per option (`nliHypotheses`). */
      hypotheses: string[]
    }
  | {
      rid: number
      op: 'image'
      model: DeviceModelId
      /** The picture's description, as `generate_image` was given it. */
      prompt: string
      /** A model of stages (FLUX.2 klein): the one this worker runs, and what the last one gave. */
      stage?: FluxStage
      tensor?: Uint8Array
    }

/** The stages of FLUX.2 klein and SANA-Sprint, each in a worker of its own (`client.ts`' `stagedPicture`). */
export type FluxStage = 'encode' | 'denoise' | 'decode'
export const FLUX_STAGES: readonly FluxStage[] = ['encode', 'denoise', 'decode']

/** What a stage hands the next: the prompt's embeddings (512 × 7680 16-bit) are 7.5 MB. */
export const MAX_TENSOR_BYTES = 8 * 1024 * 1024

/** Why a request failed, by kind only. */
export type DeviceFailure =
  /** A download refused by a guard (`DownloadRefused`) or the network. */
  | 'download'
  /** Stopped. */
  | 'aborted'
  /** The model's files are not (all) on the device. */
  | 'missing'
  /** The runtime could not load or run it (memory, an unsupported browser). */
  | 'failed'
  /** A model for the graphics chip, and the worker found no WebGPU adapter: nothing was loaded. */
  | 'no-gpu'
  /** It ran longer than its bound and its worker was stopped (`client.ts`; never the worker's). */
  | 'timeout'

export type DeviceResponse =
  | { rid: number; op: 'progress'; loaded: number; total: number }
  | {
      rid: number
      op: 'ok'
      vectors?: number[][]
      /** A classifier's entailment logit for each hypothesis, in their order. */
      scores?: number[]
      text?: string
      image?: Uint8Array
      /** A stage's result for the next stage (FLUX.2 klein), at most `MAX_TENSOR_BYTES`. */
      tensor?: Uint8Array
      audio?: Float32Array
      /** The audio's sample rate (a model of preset voices says its own). */
      rate?: number
    }
  | { rid: number; op: 'error'; kind: DeviceFailure }

/** Speech a piece may come back as: two minutes at 24 kHz. */
export const MAX_SPEECH_SAMPLES = SPEECH_RATE * 120

/** The longest piece a model of preset voices is asked to read (Supertonic's card: 300). */
export const SAY_MAX_CHARS = 300

/** The longest description a picture is asked with (the core's `generate_image` takes 4,000). */
export const MAX_PROMPT_CHARS = 4_000

/** A picture the worker may hand back: a 512 × 512 PNG is well under a megabyte; 16 MB is a bound. */
export const MAX_IMAGE_BYTES = 16 * 1024 * 1024

const FAILURES: readonly DeviceFailure[] = ['download', 'aborted', 'missing', 'failed', 'no-gpu']

/** A message from the worker, checked field by field (anything else is dropped). */
export const readResponse = (data: unknown): DeviceResponse | undefined => {
  if (!data || typeof data !== 'object') return undefined
  const m = data as Record<string, unknown>
  if (typeof m.rid !== 'number') return undefined
  if (m.op === 'progress')
    return typeof m.loaded === 'number' && typeof m.total === 'number'
      ? { rid: m.rid, op: 'progress', loaded: m.loaded, total: m.total }
      : undefined
  if (m.op === 'error')
    return FAILURES.includes(m.kind as DeviceFailure)
      ? { rid: m.rid, op: 'error', kind: m.kind as DeviceFailure }
      : { rid: m.rid, op: 'error', kind: 'failed' }
  if (m.op !== 'ok') return undefined
  const out: DeviceResponse = { rid: m.rid, op: 'ok' }
  if (Array.isArray(m.vectors))
    out.vectors = m.vectors.filter(
      (v): v is number[] => Array.isArray(v) && v.every((x) => typeof x === 'number'),
    )
  if (
    Array.isArray(m.scores) &&
    m.scores.length <= NLI_MAX_OPTIONS &&
    m.scores.every((x) => typeof x === 'number' && Number.isFinite(x))
  )
    out.scores = m.scores as number[]
  if (typeof m.text === 'string') out.text = m.text
  if (m.image instanceof Uint8Array && m.image.byteLength <= MAX_IMAGE_BYTES) out.image = m.image
  if (m.tensor instanceof Uint8Array && m.tensor.byteLength <= MAX_TENSOR_BYTES)
    out.tensor = m.tensor
  const rate =
    typeof m.rate === 'number' && Number.isInteger(m.rate) && m.rate >= 8_000 && m.rate <= 48_000
      ? m.rate
      : undefined
  if (rate) out.rate = rate
  // Two minutes of speech at its rate (a clone's: 24 kHz) - no more.
  if (m.audio instanceof Float32Array && m.audio.length <= (rate ? rate * 120 : MAX_SPEECH_SAMPLES))
    out.audio = m.audio
  return out
}

/** A request to the worker, checked the same way (the worker trusts nothing it is posted). */
export const readRequest = (data: unknown): DeviceRequest | undefined => {
  if (!data || typeof data !== 'object') return undefined
  const m = data as Record<string, unknown>
  if (typeof m.rid !== 'number') return undefined
  if (m.op === 'abort')
    return typeof m.target === 'number' ? { rid: m.rid, op: 'abort', target: m.target } : undefined
  if (!isDeviceModelId(m.model)) return undefined
  const model = m.model
  if (m.op === 'download') {
    const c = m.consent as Record<string, unknown> | undefined
    return c && isDeviceModelId(c.model) && typeof c.bytes === 'number'
      ? { rid: m.rid, op: 'download', model, consent: { model: c.model, bytes: c.bytes } }
      : undefined
  }
  if (m.op === 'embed')
    return Array.isArray(m.texts) &&
      m.texts.every((t) => typeof t === 'string') &&
      (m.purpose === 'document' || m.purpose === 'query')
      ? { rid: m.rid, op: 'embed', model, texts: m.texts as string[], purpose: m.purpose }
      : undefined
  if (m.op === 'classify')
    return typeof m.premise === 'string' &&
      m.premise.length <= NLI_PREMISE_CHARS &&
      Array.isArray(m.hypotheses) &&
      m.hypotheses.length >= 2 &&
      m.hypotheses.length <= NLI_MAX_OPTIONS &&
      m.hypotheses.every((h) => typeof h === 'string' && h.length <= NLI_HYPOTHESIS_CHARS)
      ? {
          rid: m.rid,
          op: 'classify',
          model,
          premise: m.premise,
          hypotheses: m.hypotheses as string[],
        }
      : undefined
  if (m.op === 'speak')
    return typeof m.text === 'string' &&
      m.text.trim() &&
      m.text.length <= SPEAK_MAX_CHARS &&
      m.clip instanceof Float32Array &&
      m.clip.length > 0 &&
      m.clip.length <= SPEECH_RATE * CLIP_SECONDS &&
      typeof m.voice === 'string' &&
      m.voice.length > 0 &&
      m.voice.length <= 64
      ? {
          rid: m.rid,
          op: 'speak',
          model,
          text: m.text,
          clip: m.clip,
          voice: m.voice,
          ...(typeof m.language === 'string' && /^[a-z]{2}$/.test(m.language)
            ? { language: m.language }
            : {}),
        }
      : undefined
  if (m.op === 'say')
    return typeof m.text === 'string' &&
      m.text.trim() &&
      m.text.length <= SAY_MAX_CHARS &&
      typeof m.voice === 'string' &&
      /^[A-Za-z0-9_]{1,32}$/.test(m.voice)
      ? {
          rid: m.rid,
          op: 'say',
          model,
          text: m.text,
          voice: m.voice,
          ...(typeof m.language === 'string' && /^[a-z]{2,3}$/.test(m.language)
            ? { language: m.language }
            : {}),
        }
      : undefined
  if (m.op === 'image')
    return typeof m.prompt === 'string' && m.prompt.trim() && m.prompt.length <= MAX_PROMPT_CHARS
      ? m.stage === undefined
        ? { rid: m.rid, op: 'image', model, prompt: m.prompt }
        : FLUX_STAGES.includes(m.stage as FluxStage) &&
            (m.tensor === undefined ||
              (m.tensor instanceof Uint8Array && m.tensor.byteLength <= MAX_TENSOR_BYTES))
          ? {
              rid: m.rid,
              op: 'image',
              model,
              prompt: m.prompt,
              stage: m.stage as FluxStage,
              ...(m.tensor ? { tensor: m.tensor as Uint8Array } : {}),
            }
          : undefined
      : undefined
  if (m.op === 'transcribe')
    return m.samples instanceof Float32Array
      ? {
          rid: m.rid,
          op: 'transcribe',
          model,
          samples: m.samples,
          ...(typeof m.language === 'string' && /^[a-z]{2,3}$/.test(m.language)
            ? { language: m.language }
            : {}),
        }
      : undefined
  return undefined
}
