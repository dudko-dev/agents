// Speech to text for voice in the chat (`dudkoAgent.voice.recognition`: openai or google, or the
// first of them with a saved key): what the microphone recorded of ONE utterance goes to that
// provider's transcription model with the key from SecretStorage, at the address the person's
// settings use that key at, and the words go back to the webview. The webview names no provider and
// no model. Nothing is stored. No `vscode` here: tested in Node (`tests/transcribe.test.ts`).
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import { transcribe } from 'ai'
import { versionOf, type ListedModel } from './models.ts'
import { PROVIDER_LABELS, type SpeechProvider } from './setup-names.ts'

/** A transcription model of a listing, by the kind its id names (never an id). */
const HEARS = /(^|[-_/])(transcribe|whisper)([-_.]|$)/i
const PREVIEW = /(preview|exp|beta|alpha)/i
/** A model that also tells speakers apart answers in another shape: last. */
const DIARIZE = /diariz/i
const tierOf = (id: string): number => (/(^|-)(lite|mini)(-|$)/i.test(id) ? 0 : 1)

const compareVersions = (a: number[], b: number[]): number => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0)
    if (d) return d
  }
  return 0
}

/** The transcription models of a listing, the one to use first: released, cheaper, newer. */
export const transcriptionModels = (models: readonly ListedModel[]): ListedModel[] =>
  models
    .filter((m) => HEARS.test(m.id))
    .sort(
      (a, b) =>
        Number(DIARIZE.test(a.id)) - Number(DIARIZE.test(b.id)) ||
        Number(PREVIEW.test(a.id)) - Number(PREVIEW.test(b.id)) ||
        Number(/whisper/i.test(a.id)) - Number(/whisper/i.test(b.id)) ||
        tierOf(a.id) - tierOf(b.id) ||
        compareVersions(versionOf(b.id), versionOf(a.id)) ||
        (b.created ?? 0) - (a.created ?? 0) ||
        a.id.length - b.id.length,
    )

/** Words that cannot be had, said for the person - never the provider's own text. */
export class TranscribeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TranscribeError'
  }
}

const statusOf = (err: unknown): number | undefined => {
  const status = (err as { statusCode?: unknown } | undefined)?.statusCode
  return typeof status === 'number' ? status : undefined
}

const words = (provider: SpeechProvider, status: number | undefined): string => {
  const name = PROVIDER_LABELS[provider]
  if (status === 401 || status === 403) return `${name} refused the key. Check it in the chat's ⚙.`
  if (status === 429) return `${name} says this key is over its limit. Try again later.`
  if (status) return `${name} could not write down what was said (${status}).`
  return `Could not reach ${name} to write down what was said.`
}

/** Bytes of one recording (a minute of 16 kHz 16-bit sound is 1.9 MB). */
export const TRANSCRIBE_MAX_BYTES = 8 * 1024 * 1024
/** Recordings sent in any minute: far over a conversation's, a bound on a page gone wrong. */
export const TRANSCRIBE_PER_MINUTE = 40
const LISTING_TTL_MS = 10 * 60 * 1000
const TRIES = 3
const LANG = /^[a-z]{2,3}$/

export interface TranscribeDeps {
  /** The provider that hears (`voiceRecognitionOf`), or `undefined`: none is set up. */
  provider: () => Promise<SpeechProvider | undefined>
  key: (provider: SpeechProvider) => Promise<string | undefined>
  /** As `speech.ts`'s: it throws, in words, when no one address is the person's. */
  baseUrlOf: (provider: SpeechProvider) => string | undefined
  list: (provider: SpeechProvider, key: string, baseURL?: string) => Promise<ListedModel[]>
  fetch?: typeof fetch
  now?: () => number
}

export interface Transcriber {
  transcribe: (audio: Uint8Array, o: { lang?: string; signal: AbortSignal }) => Promise<string>
}

export const createTranscriber = (deps: TranscribeDeps): Transcriber => {
  const now = deps.now ?? Date.now
  const listings = new Map<string, { at: number; ids: string[] }>()
  let sent: number[] = []
  /** Counted before it goes, with no `await` between the check and the count. */
  const spend = (): void => {
    const since = now() - 60_000
    sent = sent.filter((at) => at > since)
    if (sent.length >= TRANSCRIBE_PER_MINUTE) {
      throw new TranscribeError('That is more speech than can be sent in a minute. Wait a moment.')
    }
    sent.push(now())
  }
  // A redirect would take the key to another host: refused.
  const noRedirect: typeof fetch = (input, init) =>
    (deps.fetch ?? fetch)(input, { ...init, redirect: 'error' })

  const idsOf = async (provider: SpeechProvider, key: string, baseURL?: string) => {
    const at = `${provider}\n${baseURL ?? ''}`
    const cached = listings.get(at)
    if (cached && now() - cached.at < LISTING_TTL_MS) return cached.ids
    let models: ListedModel[]
    try {
      models = await deps.list(provider, key, baseURL)
    } catch {
      throw new TranscribeError(
        `Could not list ${PROVIDER_LABELS[provider]}'s models for this key.`,
      )
    }
    const ids = transcriptionModels(models).map((m) => m.id)
    listings.set(at, { at: now(), ids })
    return ids
  }

  return {
    transcribe: async (audio, { lang, signal }) => {
      if (audio.byteLength === 0 || audio.byteLength > TRANSCRIBE_MAX_BYTES) {
        throw new TranscribeError('That recording is too long to write down at once.')
      }
      const provider = await deps.provider()
      if (!provider) {
        throw new TranscribeError(
          'Voice needs an OpenAI or a Google key to write down what you say: add one in the ⚙.',
        )
      }
      const key = await deps.key(provider)
      if (!key) {
        throw new TranscribeError(`No ${PROVIDER_LABELS[provider]} key is saved: add it in the ⚙.`)
      }
      let baseURL: string | undefined
      try {
        baseURL = deps.baseUrlOf(provider)
      } catch (err) {
        throw new TranscribeError(
          err instanceof Error ? err.message : 'Check your base URL settings.',
        )
      }
      const ids = await idsOf(provider, key, baseURL)
      if (ids.length === 0) {
        throw new TranscribeError(
          `This key lists no speech-to-text model at ${PROVIDER_LABELS[provider]}.`,
        )
      }
      const options = { apiKey: key, fetch: noRedirect, ...(baseURL ? { baseURL } : {}) }
      const language = lang?.toLowerCase().split('-')[0]
      signal.throwIfAborted()
      spend()
      let failed: unknown
      for (const id of ids.slice(0, TRIES)) {
        signal.throwIfAborted()
        try {
          const { text } = await transcribe({
            model:
              provider === 'openai'
                ? createOpenAI(options).transcription(id)
                : createGoogleGenerativeAI(options).transcription(id),
            audio,
            ...(provider === 'openai' && language && LANG.test(language)
              ? { providerOptions: { openai: { language } } }
              : {}),
            abortSignal: signal,
            maxRetries: 0,
          })
          return text.trim()
        } catch (err) {
          signal.throwIfAborted()
          failed = err
          // Nothing heard is an answer, not a failure.
          if ((err as { name?: unknown } | undefined)?.name === 'AI_NoTranscriptGeneratedError') {
            return ''
          }
          const status = statusOf(err)
          if (status !== 400 && status !== 404) break
        }
      }
      throw new TranscribeError(words(provider, statusOf(failed)))
    },
  }
}
