import type { MediaTranscriptionModel } from '@dudko.dev/agent-web'
import { generateSpeech, transcribe } from 'ai'
import type {
  SpeakText,
  SpeechPlayback,
  SynthesizeSpeech,
  TranscribeAudio,
} from '@dudko.dev/agent-web-react'
import { languageOfText } from '@dudko.dev/agent-web-react'
import {
  SPEAK_MAX_CHARS,
  SPEECH_RATE,
  cloneSpeaks,
  ttsSpeaks,
  type DeviceModelId,
} from '../device-models/models.ts'
import { SAY_MAX_CHARS } from '../device-models/protocol.ts'
import type { Translate } from '../i18n/format.ts'
import type { MessageKey } from '../i18n/en.ts'
import type { VoiceKind } from '../models/voice.ts'
import { PROVIDERS } from '../providers/registry.ts'
import {
  isOwnEndpoint,
  isServerProvider,
  type Credential,
  type ProviderId,
} from '../providers/types.ts'
import { transcriptionHints } from '../providers/transcription-hints.ts'
import { isVoiceModelRefused } from '../providers/unavailable.ts'
import { providerMarker, toUserError } from '../providers/user-error.ts'

/**
 * Voice outside a run - dictation and reading aloud - through the person's own provider: each
 * call with THAT provider's key, decrypted at the call and not kept (never in React state, a log,
 * an error or a URL), to THAT provider's host (the model is built with `providerFetch`: no
 * redirect). A failure is said in the catalog's words (`toUserError` of the call's marker) -
 * never the provider's text, which can quote the key. Nothing is retried: a retry is a second
 * charge. One thing moves on: a MODEL the provider refuses (nothing is billed for it) hands the
 * call to the next one of its list (`nextModel`).
 */

/** The speech-to-text model in use: whose it is and which. */
export interface TranscriptionChoice {
  provider: ProviderId
  modelId: string
  label?: string
  /** Changes when that provider's credential does (what the agent is keyed on - never the key). */
  credentialVersion: number
}

/** The provider's voice in use (Settings: Voice, read aloud by the provider). */
export interface SpeechChoice extends TranscriptionChoice {
  voice: string
}

/** What a voice call asks of the providers' lists (`models/store.ts`'s `voiceModelsOf`). */
export interface VoiceModels {
  /** The provider's models of the kind that are not gone, the app's best first. */
  others: (kind: VoiceKind, provider: ProviderId) => readonly string[]
  /** The provider refused these: they are not picked again. */
  refused: (provider: ProviderId, ids: readonly string[]) => void
}

export interface VoiceDeps {
  /** Decrypt the provider's credential for this call (`state/vault.ts`'s `getCredential`). */
  credential: (provider: ProviderId) => Promise<Credential | undefined>
  t: Translate
  /** Without it a refused model is said as any failure. */
  models?: VoiceModels
}

/**
 * A call with the chosen model and, when the provider refuses that model (`isVoiceModelRefused`:
 * retired, or not this key's), with the next of its list. The model that answered is kept for the
 * calls after (a reading's later pieces); what was refused is told when the call is over. One of
 * the person's own servers, or their gateway, is asked for the chosen model only, and what it
 * says of a refusal is shown.
 */
const nextModel = (
  kind: VoiceKind,
  choice: Pick<TranscriptionChoice, 'provider' | 'modelId'>,
  models: VoiceModels | undefined,
) => {
  let current = choice.modelId
  const refused = new Set<string>()
  return async <T>(call: (modelId: string) => Promise<T>): Promise<T> => {
    const found: string[] = []
    try {
      for (;;) {
        const asked = current
        try {
          return await call(asked)
        } catch (err) {
          const own = isOwnEndpoint(choice.provider)
          if (own || !isVoiceModelRefused(choice.provider, err)) throw err
          if (!refused.has(asked)) {
            refused.add(asked)
            found.push(asked)
          }
          const other = models?.others(kind, choice.provider).find((id) => !refused.has(id))
          if (other === undefined) throw err
          current = other
        }
      }
    } finally {
      if (found.length) models?.refused(choice.provider, found)
    }
  }
}

/**
 * The core's speech-to-text model (voice messages, `transcribe_audio`) that moves to the next
 * listed model the same way.
 */
export const servedTranscriptionModel = <M extends MediaTranscriptionModel>(
  first: M,
  choice: Pick<TranscriptionChoice, 'provider' | 'modelId'>,
  build: (modelId: string) => Promise<M>,
  models?: VoiceModels,
): M => {
  const served = nextModel('transcription', choice, models)
  const doGenerate = (options: unknown) =>
    served(async (id) => {
      const model = id === choice.modelId ? first : await build(id)
      return (model.doGenerate as (this: M, o: unknown) => PromiseLike<unknown>).call(
        model,
        options,
      )
    })
  return new Proxy(first, {
    get: (target, property) =>
      property === 'doGenerate' ? doGenerate : Reflect.get(target, property, target),
  })
}

/** A failed voice call in words: "Speech to text did not work: the key was refused (401)." */
export const voiceErrorText = (
  t: Translate,
  what: MessageKey,
  provider: ProviderId,
  err: unknown,
): string => {
  const said = toUserError(providerMarker(provider, err))
  return t(what, { reason: t(said.key, said.params) })
}

/**
 * Reading aloud failed because the person's own server did not answer at all (not running, CORS,
 * the browser's permission) - the case read aloud falls back to the device's voice for
 * (`withReadFallback`). Its message is the same words as any other failure.
 */
export class VoiceServerUnreached extends Error {
  override readonly name = 'VoiceServerUnreached'
}

/**
 * Reading aloud failed because the provider refused the speech model and no other of its list
 * took the text: the device's voice reads (`withReadFallback`).
 */
export class VoiceModelRefused extends Error {
  override readonly name = 'VoiceModelRefused'
}

/**
 * Whether a failed speech call is one of the person's servers not answering
 * (`[provider local:<id> no-answer]`).
 */
export const isServerUnreached = (provider: ProviderId, err: unknown): boolean =>
  isServerProvider(provider) && providerMarker(provider, err) === `[provider ${provider} no-answer]`

const noKey = (t: Translate, what: MessageKey) =>
  new Error(t(what, { reason: t('err.unauthorized', { status: 401 }) }))

/**
 * A recording to text, by the person's transcription model. Dictation (the composer's mic) leaves
 * the language to the model; a voice mode (`told`) tells it the chat's and, where the model takes
 * one, what was heard before (`transcriptionHints`).
 */
export const transcribeWith = (
  choice: TranscriptionChoice,
  deps: VoiceDeps,
  told?: { context: () => string | undefined },
): TranscribeAudio => {
  const served = nextModel('transcription', choice, deps.models)
  return async (audio, { signal, lang }) => {
    const def = PROVIDERS[choice.provider].transcription
    const credential = await deps.credential(choice.provider)
    if (!credential || !def) throw noKey(deps.t, 'voice.failed')
    try {
      const data = new Uint8Array(await audio.blob.arrayBuffer())
      const { text } = await served(async (modelId) => {
        const providerOptions = told
          ? transcriptionHints(choice.provider, modelId, lang, told.context())
          : undefined
        return transcribe({
          model: await def.build(modelId, credential),
          audio: data,
          ...(providerOptions ? { providerOptions } : {}),
          abortSignal: signal,
          maxRetries: 0,
        })
      })
      return text
    } catch (err) {
      if (signal.aborted) throw err
      throw new Error(voiceErrorText(deps.t, 'voice.failed', choice.provider, err))
    }
  }
}

/** Read aloud with the provider's voice: a piece of text to audio (played from a `blob:` URL). */
export const synthesizeWith = (choice: SpeechChoice, deps: VoiceDeps): SynthesizeSpeech => {
  const served = nextModel('speech', choice, deps.models)
  return async (text, { signal }) => {
    const def = PROVIDERS[choice.provider].speech
    const credential = await deps.credential(choice.provider)
    if (!credential || !def) throw noKey(deps.t, 'voice.readFailed')
    try {
      const { audio } = await served(async (modelId) =>
        generateSpeech({
          model: await def.build(modelId, credential),
          text,
          voice: choice.voice,
          ...(def.format ? { outputFormat: def.format } : {}),
          ...(def.instructions?.(modelId) ? { instructions: def.instructions(modelId) } : {}),
          abortSignal: signal,
          maxRetries: 0,
        }),
      )
      return new Blob([audio.uint8Array as Uint8Array<ArrayBuffer>], { type: audio.mediaType })
    } catch (err) {
      if (signal.aborted) throw err
      const words = voiceErrorText(deps.t, 'voice.readFailed', choice.provider, err)
      if (isServerUnreached(choice.provider, err)) throw new VoiceServerUnreached(words)
      if (!isOwnEndpoint(choice.provider) && isVoiceModelRefused(choice.provider, err))
        throw new VoiceModelRefused(words)
      throw new Error(words)
    }
  }
}

/**
 * Read aloud by a voice, and by the device's voice instead when, before anything was heard, the
 * person's own server does not answer at all, or the provider has no speech model that takes the
 * text - said once (`onFallback`): the Listen button still reads. Any other failure (an error
 * answered, the voice is not there) is said as it is, never hidden by another voice. A stop is a
 * stop for both.
 */
export const withReadFallback =
  (primary: SpeakText, fallback: SpeakText, onFallback: (why: unknown) => void): SpeakText =>
  (text, options) => {
    let heard = false
    let stopped = false
    let settle!: () => void
    let fail!: (err: unknown) => void
    const done = new Promise<void>((resolve, reject) => {
      settle = resolve
      fail = reject
    })
    done.catch(() => {})
    let current: SpeechPlayback = primary(text, {
      ...options,
      onState: (state) => {
        if (state === 'playing') heard = true
        options.onState(state)
      },
    })
    current.done.then(settle, (err: unknown) => {
      const other = err instanceof VoiceServerUnreached || err instanceof VoiceModelRefused
      if (stopped || heard || !other) return fail(err)
      onFallback(err)
      current = fallback(text, options)
      current.done.then(settle, fail)
    })
    return {
      pause: () => current.pause(),
      resume: () => current.resume(),
      stop: () => {
        stopped = true
        current.stop()
      },
      done,
    }
  }

/**
 * What a reading finds is applied once nothing is being read: a change of the voice in use makes
 * a new engine, which stops a reading under way.
 */
export const readingQueue = () => {
  let going = 0
  const waiting: (() => void)[] = []
  const apply = () => {
    if (going === 0) for (const one of waiting.splice(0)) one()
  }
  const over = () => {
    going--
    apply()
  }
  return {
    later: (one: () => void) => {
      waiting.push(one)
      apply()
    },
    track:
      (speak: SpeakText): SpeakText =>
      (text, options) => {
        const playback = speak(text, options)
        going++
        playback.done.then(over, over)
        return playback
      },
  }
}

/**
 * Read aloud in the person's own voice ON THIS DEVICE (`device-models/`, Chatterbox): a piece of
 * the answer to a WAV, made in the GPU worker from the clip kept on this device for that voice -
 * nothing leaves the device. A piece longer than the model takes is read in parts.
 */
export const synthesizeOnDeviceWith =
  (
    voice: string,
    deps: {
      t: Translate
      clip: (name: string) => Promise<Float32Array | undefined>
      speak: (
        text: string,
        voice: { name: string; clip: Float32Array },
        signal: AbortSignal,
        language?: string,
      ) => Promise<Float32Array>
      /** The text's language (ISO 639-1), for a model of several languages. */
      language?: (text: string, written?: string) => string | undefined
    },
  ): SynthesizeSpeech =>
  async (text, { signal, lang }) => {
    try {
      const clip = await deps.clip(voice)
      if (!clip) throw new Error('no clip')
      const language = deps.language?.(text, lang)
      const parts: Float32Array[] = []
      for (const piece of piecesOf(text, SPEAK_MAX_CHARS)) {
        if (signal.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError')
        parts.push(await deps.speak(piece, { name: voice, clip }, signal, language))
      }
      return wavOf(parts, SPEECH_RATE)
    } catch (err) {
      if (signal.aborted || (err as Error)?.name === 'AbortError') throw err
      throw new Error(deps.t('voice.readFailed', { reason: deps.t('od.cloneFailed') }))
    }
  }

/** A text in pieces of at most `max` characters, cut after a sentence or a space where it can. */
export const piecesOf = (text: string, max: number): string[] => {
  const out: string[] = []
  let rest = text.trim()
  while (rest.length > max) {
    const head = rest.slice(0, max)
    const cut = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '))
    const at =
      cut > max / 3 ? cut + 1 : head.lastIndexOf(' ') > max / 3 ? head.lastIndexOf(' ') : max
    out.push(rest.slice(0, at).trim())
    rest = rest.slice(at).trim()
  }
  if (rest) out.push(rest)
  return out
}

/** 16-bit mono PCM WAV of samples in [-1, 1]. */
export const wavOf = (parts: readonly Float32Array[], rate: number): Blob => {
  const n = parts.reduce((s, p) => s + p.length, 0)
  const buf = new ArrayBuffer(44 + n * 2)
  const v = new DataView(buf)
  const ascii = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i))
  }
  ascii(0, 'RIFF')
  v.setUint32(4, 36 + n * 2, true)
  ascii(8, 'WAVE')
  ascii(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 1, true)
  v.setUint32(24, rate, true)
  v.setUint32(28, rate * 2, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  ascii(36, 'data')
  v.setUint32(40, n * 2, true)
  let at = 44
  for (const p of parts)
    for (const x of p) {
      v.setInt16(
        at,
        Math.round(Math.max(-1, Math.min(1, Number.isFinite(x) ? x : 0)) * 32767),
        true,
      )
      at += 2
    }
  return new Blob([buf], { type: 'audio/wav' })
}

/**
 * Read aloud by language: a piece in a language the cloned voice speaks (`speaks`: the model's -
 * `cloneSpeaksIn`; Chatterbox's English)
 * in that voice; any other piece by the other speaker (the device's voice) - said once
 * (`onOther`), so the person knows why another voice reads.
 */
export const byCloneLanguage =
  (
    clone: SpeakText,
    other: SpeakText,
    locale: string,
    onOther: () => void,
    speaks: (lang: string) => boolean = cloneSpeaks,
  ): SpeakText =>
  (text, options) => {
    const lang = languageOfText(text, [options.lang, locale]) ?? locale
    if (speaks(lang)) return clone(text, options)
    onOther()
    return other(text, options)
  }

/**
 * Read aloud in one of a model's own voices ON THIS DEVICE (Supertonic): a piece of the answer to
 * a WAV, made in the worker - nothing leaves the device. The text is cut into the pieces the
 * model takes (`SAY_MAX_CHARS`; 120 for Korean and Japanese, its card), each told the language.
 */
export const synthesizeWithModel =
  (deps: {
    t: Translate
    language: (text: string, written?: string) => string | undefined
    say: (
      text: string,
      language: string | undefined,
      signal: AbortSignal,
    ) => Promise<{ audio: Float32Array; rate: number }>
  }): SynthesizeSpeech =>
  async (text, { signal, lang }) => {
    try {
      const language = deps.language(text, lang)
      const max = language === 'ko' || language === 'ja' ? 120 : SAY_MAX_CHARS
      const parts: Float32Array[] = []
      let rate = 0
      for (const piece of piecesOf(text, max)) {
        if (signal.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError')
        const said = await deps.say(piece, language, signal)
        if (rate && said.rate !== rate) throw new Error('rate changed')
        rate = said.rate
        parts.push(said.audio)
      }
      return wavOf(parts, rate || 24_000)
    } catch (err) {
      if (signal.aborted || (err as Error)?.name === 'AbortError') throw err
      throw new Error(deps.t('voice.readFailed', { reason: deps.t('od.sttFailed') }))
    }
  }

/**
 * Read aloud by language: a piece in a language the model speaks (`ttsSpeaks`) by it; any other
 * by the device's voice - said once (`onOther`).
 */
export const byModelLanguage =
  (
    model: DeviceModelId,
    reader: SpeakText,
    other: SpeakText,
    locale: string,
    onOther: () => void,
  ): SpeakText =>
  (text, options) => {
    const lang = languageOfText(text, [options.lang, locale]) ?? locale
    if (ttsSpeaks(model, lang)) return reader(text, options)
    onOther()
    return other(text, options)
  }
