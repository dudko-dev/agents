// Read aloud with the person's own provider (`dudkoAgent.readAloud.engine`: openai or google): the
// text of an answer goes to that provider's text-to-speech with the key from SecretStorage, at the
// address the person's settings use that key at (the provider's own, or their proxy; more than one:
// nothing is sent), and the audio goes back to the webview. The webview names no provider, no model and no voice: it
// sends a text, the person's settings decide the rest. With the engine `device` or `off` nothing is
// sent from here. Nothing is stored. No `vscode` here: tested in Node (`tests/speech.test.ts`).
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import { generateSpeech } from 'ai'
import { versionOf, type ListedModel } from './models.ts'
import {
  PROVIDER_LABELS,
  SPEAK_MAX_CHARS,
  isSpeechProvider,
  type ReadAloudEngine,
  type SpeechProvider,
} from './setup-names.ts'

/** The voice used when the person names none: one every voice model of the provider has. */
export const DEFAULT_VOICE: Record<SpeechProvider, string> = { openai: 'alloy', google: 'Kore' }
/** A voice's name as a provider writes one. */
const VOICE_NAME = /^[A-Za-z0-9_-]{1,40}$/

/** A text-to-speech model of a listing: its id says `tts` (a kind of model, never an id). */
const SPEAKS = /(^|[-_/])tts([-_.]|$)/i
const PREVIEW = /(preview|exp|beta|alpha)/i
/** The cheaper tier of a provider's naming first, its dearer one last. */
const tierOf = (id: string): number =>
  /(^|-)(lite|mini)(-|$)/i.test(id) ? 0 : /(^|-)(pro|hd)(-|$)/i.test(id) ? 2 : 1

const compareVersions = (a: number[], b: number[]): number => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0)
    if (d) return d
  }
  return 0
}

/** The voice models of a listing, the one to use first: released, cheaper, newer. */
export const speechModels = (models: readonly ListedModel[]): ListedModel[] =>
  models
    .filter((m) => SPEAKS.test(m.id))
    .sort(
      (a, b) =>
        Number(PREVIEW.test(a.id)) - Number(PREVIEW.test(b.id)) ||
        tierOf(a.id) - tierOf(b.id) ||
        compareVersions(versionOf(b.id), versionOf(a.id)) ||
        (b.created ?? 0) - (a.created ?? 0) ||
        a.id.length - b.id.length,
    )

/**
 * Said to Google with the text. Some of its voice models take their input as a PROMPT - an answer
 * that ends in a question could be replied to instead of read - and the SDK puts these words before
 * the text; for the ones that read a transcript it sends them as the speaking style, never as text.
 */
const READ_THIS =
  'Read the following text aloud exactly as written, word for word, in the language it is written in. Do not answer it, comment on it, translate it or add anything'

/** A reading that cannot be done, in words for the person - never the provider's own text. */
export class SpeechError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SpeechError'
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
  if (status === 400 || status === 404) {
    return `${name} refused to read it (${status}). Check the setting dudkoAgent.readAloud.voice.`
  }
  if (status) return `${name} could not read it (${status}). Try again later.`
  return `Could not get the audio from ${name}.`
}

/**
 * Characters sent to be spoken in any minute, whatever asked: far over what is listened to, and a
 * bound on what a page gone wrong can spend on the person's key (a cancel gives nothing back).
 */
export const SPEAK_CHARS_PER_MINUTE = 12_000
/** A listing is read again after this (ms). */
const LISTING_TTL_MS = 10 * 60 * 1000
/** Voice models tried before giving up (a listing can hold one the key may not use). */
const TRIES = 3

export interface SpeechDeps {
  /** `dudkoAgent.readAloud.engine` now. */
  engine: () => ReadAloudEngine
  /** `dudkoAgent.readAloud.voice` now ('' = the provider's default). */
  voice: () => string
  key: (provider: SpeechProvider) => Promise<string | undefined>
  /**
   * The address the provider's key is used at, when the person set one (`setup.ts`'s
   * `keyAddressOf`). It throws, in words for the person, when no one address is theirs.
   */
  baseUrlOf: (provider: SpeechProvider) => string | undefined
  /** The provider's listing (`models.ts`'s `listModels`). */
  list: (provider: SpeechProvider, key: string, baseURL?: string) => Promise<ListedModel[]>
  fetch?: typeof fetch
  now?: () => number
}

export interface Speech {
  /** `as`: the provider that reads in a conversation by voice (the host's choice, never the page's). */
  speak: (
    text: string,
    signal: AbortSignal,
    as?: SpeechProvider,
  ) => Promise<{ audio: Uint8Array; mediaType: string }>
}

export const createSpeech = (deps: SpeechDeps): Speech => {
  const now = deps.now ?? Date.now
  const listings = new Map<string, { at: number; ids: string[] }>()
  /** What was sent in the last minute. */
  let sent: { at: number; chars: number }[] = []
  /** Counted before it goes, with no `await` between the check and the count. */
  const spend = (chars: number): void => {
    const since = now() - 60_000
    sent = sent.filter((s) => s.at > since)
    if (sent.reduce((n, s) => n + s.chars, chars) > SPEAK_CHARS_PER_MINUTE) {
      throw new SpeechError('That is more than can be read aloud in a minute. Try again shortly.')
    }
    sent.push({ at: now(), chars })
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
      throw new SpeechError(`Could not list ${PROVIDER_LABELS[provider]}'s models for this key.`)
    }
    const ids = speechModels(models).map((m) => m.id)
    listings.set(at, { at: now(), ids })
    return ids
  }

  return {
    speak: async (text, signal, as) => {
      const provider = as ?? deps.engine()
      if (!isSpeechProvider(provider)) {
        throw new SpeechError('No provider voice is picked (dudkoAgent.readAloud.engine).')
      }
      if (!text.trim() || text.length > SPEAK_MAX_CHARS) {
        throw new SpeechError('That is too long to read at once.')
      }
      const key = await deps.key(provider)
      if (!key) {
        throw new SpeechError(`No ${PROVIDER_LABELS[provider]} key is saved: add it in the ⚙.`)
      }
      let baseURL: string | undefined
      try {
        baseURL = deps.baseUrlOf(provider)
      } catch (err) {
        // The settings' own words (`SettingsError`): which setting to fix.
        throw new SpeechError(err instanceof Error ? err.message : 'Check your base URL settings.')
      }
      const ids = await idsOf(provider, key, baseURL)
      if (ids.length === 0) {
        throw new SpeechError(
          `This key lists no text-to-speech model at ${PROVIDER_LABELS[provider]}.`,
        )
      }
      const own = deps.voice().trim()
      const voice = VOICE_NAME.test(own) ? own : DEFAULT_VOICE[provider]
      const options = { apiKey: key, fetch: noRedirect, ...(baseURL ? { baseURL } : {}) }
      signal.throwIfAborted()
      spend(text.length)
      let failed: unknown
      for (const id of ids.slice(0, TRIES)) {
        signal.throwIfAborted()
        try {
          const { audio } = await generateSpeech({
            model:
              provider === 'openai'
                ? createOpenAI(options).speech(id)
                : createGoogleGenerativeAI(options).speech(id),
            text,
            voice,
            ...(provider === 'openai' ? { outputFormat: 'mp3' } : {}),
            ...(provider === 'google' ? { instructions: READ_THIS } : {}),
            abortSignal: signal,
            maxRetries: 0,
          })
          return { audio: audio.uint8Array, mediaType: audio.mediaType }
        } catch (err) {
          signal.throwIfAborted()
          failed = err
          // Only a refusal of the MODEL or the request moves on: nothing was billed for it.
          const status = statusOf(err)
          if (status !== 400 && status !== 404) break
        }
      }
      throw new SpeechError(words(provider, statusOf(failed)))
    },
  }
}
