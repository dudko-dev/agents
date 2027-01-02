import type {
  MediaImageModel,
  MediaSpeechModel,
  MediaTranscriptionModel,
} from '@dudko.dev/agent-web'
import type { AnyFetch } from './local.ts'

/**
 * Pictures, speech and speech to text on a Cloudflare AI Gateway's Workers AI route
 * (`POST <gateway>/workers-ai/<model>`, `providers/cloudflare-gateway.ts`), as AI SDK models - so
 * the agent's `generate_image`, voice messages, dictation and read aloud take them as they take
 * any provider's. Every request is JSON.
 */

/** One Workers AI model of the person's gateway. */
export interface NativeModel {
  modelId: string
  url: string
  /** The gateway's own `fetch` (`gatewayFetch`): its headers on it, its secrets out of refusals. */
  fetch: AnyFetch
  /** The secrets out of a text (an answer of 200 that says it failed). */
  hide?: (text: string) => string
}

type Json = Record<string, unknown>

const asObject = (v: unknown): Json | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : undefined

/** The gateway's own sentence in a refusal's body, in one line. */
const saidOf = (body: string): string => {
  try {
    const answer = asObject(JSON.parse(body))
    const list = [answer?.errors, answer?.error].find(Array.isArray)
    const message = asObject(list?.[0])?.message
    return typeof message === 'string' ? message.replace(/\s+/g, ' ').trim().slice(0, 300) : ''
  } catch {
    return ''
  }
}

/**
 * A refusal of the route, or an answer that is not what was asked for: the status and the body,
 * which the app's error words read (`providers/unavailable.ts`) - both shapes the gateway uses,
 * Workers AI's `errors: [{ code, message }]` and `AiGatewayError`'s `error: [{ … }]`. The message
 * has the gateway's sentence: it is what the assistant reads when `generate_image` fails.
 */
export class GatewayError extends Error {
  readonly statusCode: number
  readonly responseBody: string
  constructor(statusCode: number, responseBody: string) {
    const words = saidOf(responseBody)
    super(`Cloudflare AI Gateway answered ${statusCode}${words ? `: ${words}` : ''}`)
    this.name = 'GatewayError'
    this.statusCode = statusCode
    this.responseBody = responseBody
  }
}

/** The most of an answer's text kept in an error. */
const ERROR_TEXT_LIMIT = 64 * 1024

/** A 2xx answer that is not what was asked for, as the error it is. */
const failed = (model: NativeModel, status: number, bytes: Uint8Array): GatewayError => {
  const text = new TextDecoder().decode(bytes.slice(0, ERROR_TEXT_LIMIT))
  return new GatewayError(status, model.hide?.(text) ?? text)
}

const post = async (
  model: NativeModel,
  body: Json,
  signal: AbortSignal | undefined,
): Promise<{ status: number; bytes: Uint8Array }> => {
  const res = await model.fetch(model.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  })
  if (!res.ok)
    throw new GatewayError(
      res.status,
      (await res.text().catch(() => '')).slice(0, ERROR_TEXT_LIMIT),
    )
  return { status: res.status, bytes: new Uint8Array(await res.arrayBuffer()) }
}

/** An answer's bytes as a JSON object, when they are one. */
const jsonOf = (bytes: Uint8Array): Json | undefined => {
  if (bytes[0] !== 0x7b) return undefined
  try {
    return asObject(JSON.parse(new TextDecoder().decode(bytes)))
  } catch {
    return undefined
  }
}

/** The `result` of a JSON answer; an answer that says it failed is a refusal. */
const resultOf = (model: NativeModel, status: number, bytes: Uint8Array): Json | undefined => {
  const json = jsonOf(bytes)
  if (json?.success === false) throw failed(model, status, bytes)
  return asObject(json?.result) ?? json
}

const startsWith = (bytes: Uint8Array, signature: readonly number[], at = 0): boolean =>
  signature.every((b, i) => bytes[at + i] === b)

/** A PNG, a JPEG, a GIF or a WebP, by its first bytes. */
export const isPictureBytes = (bytes: Uint8Array): boolean =>
  startsWith(bytes, [0x89, 0x50, 0x4e, 0x47]) ||
  startsWith(bytes, [0xff, 0xd8, 0xff]) ||
  startsWith(bytes, [0x47, 0x49, 0x46, 0x38]) ||
  (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8))

export const fromBase64 = (text: string): Uint8Array | undefined => {
  try {
    return Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
  } catch {
    return undefined
  }
}

export const toBase64 = (bytes: Uint8Array): string => {
  let binary = ''
  for (let at = 0; at < bytes.length; at += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(binary)
}

/**
 * The picture of an answer: the body itself (some models answer with the image), or the base64 of
 * `result.image` in a JSON one (FLUX.1 schnell). Its type is what its bytes say, never a header's
 * word; anything that is no picture is none.
 */
export const pictureOf = (
  model: NativeModel,
  status: number,
  bytes: Uint8Array,
): Uint8Array | undefined => {
  if (isPictureBytes(bytes)) return bytes
  const image = resultOf(model, status, bytes)?.image
  const decoded = typeof image === 'string' ? fromBase64(image) : undefined
  return decoded && isPictureBytes(decoded) ? decoded : undefined
}

type ImageV4 = Extract<MediaImageModel, { specificationVersion: 'v4' }>
type SpeechV4 = Extract<MediaSpeechModel, { specificationVersion: 'v4' }>
type TranscriptionV4 = Extract<MediaTranscriptionModel, { specificationVersion: 'v4' }>

export const gatewayImageModel = (native: NativeModel): MediaImageModel => {
  const { modelId } = native
  const model: ImageV4 = {
    specificationVersion: 'v4',
    provider: 'cloudflare-gateway.image',
    modelId,
    maxImagesPerCall: 1,
    supportsFileInputs: false,
    doGenerate: async (options: Parameters<ImageV4['doGenerate']>[0]) => {
      const warnings: Awaited<ReturnType<ImageV4['doGenerate']>>['warnings'] = []
      for (const feature of ['size', 'aspectRatio', 'seed'] as const)
        if (options[feature] !== undefined) warnings.push({ type: 'unsupported', feature })
      const { status, bytes } = await post(
        native,
        // FLUX.1 schnell takes its number of steps (4 by default, 8 at most); its schema refuses
        // a field it does not know, and the others are asked with the prompt alone.
        { prompt: options.prompt ?? '', ...(/flux-1-schnell$/.test(modelId) ? { steps: 4 } : {}) },
        options.abortSignal,
      )
      const picture = pictureOf(native, status, bytes)
      return {
        images: picture ? [picture] : [],
        warnings,
        response: { timestamp: new Date(), modelId, headers: undefined },
      }
    },
  }
  return model
}

export const gatewaySpeechModel = (native: NativeModel): MediaSpeechModel => {
  const { modelId } = native
  const model: SpeechV4 = {
    specificationVersion: 'v4',
    provider: 'cloudflare-gateway.speech',
    modelId,
    doGenerate: async (options: Parameters<SpeechV4['doGenerate']>[0]) => {
      const { status, bytes } = await post(
        native,
        { text: options.text, ...(options.voice ? { speaker: options.voice } : {}) },
        options.abortSignal,
      )
      // Audio is the body itself (MP3): nothing, or JSON, is no audio.
      if (!bytes.length || jsonOf(bytes)) throw failed(native, status, bytes)
      return { audio: bytes, warnings: [], response: { timestamp: new Date(), modelId } }
    },
  }
  return model
}

export const gatewayTranscriptionModel = (native: NativeModel): MediaTranscriptionModel => {
  const { modelId } = native
  const model: TranscriptionV4 = {
    specificationVersion: 'v4',
    provider: 'cloudflare-gateway.transcription',
    modelId,
    doGenerate: async (options: Parameters<TranscriptionV4['doGenerate']>[0]) => {
      const audio = typeof options.audio === 'string' ? options.audio : toBase64(options.audio)
      const language = options.providerOptions?.['cloudflare-gateway']?.language
      const body = { audio, ...(typeof language === 'string' ? { language } : {}) }
      const { status, bytes } = await post(native, body, options.abortSignal)
      const result = resultOf(native, status, bytes)
      if (typeof result?.text !== 'string') throw failed(native, status, bytes)
      const info = asObject(result.transcription_info)
      const segments = Array.isArray(result.segments) ? result.segments : []
      return {
        text: result.text.trim(),
        segments: segments.flatMap((s) => {
          const { text, start, end } = asObject(s) ?? {}
          return typeof text === 'string' && typeof start === 'number' && typeof end === 'number'
            ? [{ text, startSecond: start, endSecond: end }]
            : []
        }),
        language: typeof info?.language === 'string' ? info.language : undefined,
        durationInSeconds: typeof info?.duration === 'number' ? info.duration : undefined,
        warnings: [],
        response: { timestamp: new Date(), modelId },
      }
    },
  }
  return model
}
