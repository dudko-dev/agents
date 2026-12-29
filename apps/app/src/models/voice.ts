import type { ProviderSpeech, ProviderTranscription } from '../providers/def.ts'
import { PROVIDERS } from '../providers/registry.ts'
import {
  isOwnEndpoint,
  isServerProvider,
  type ModelInfo,
  type ProviderId,
} from '../providers/types.ts'

/**
 * Voice (Settings: Voice): which connected provider turns speech into text (dictation, voice
 * messages) and which reads answers aloud, with which of its models and voices. Pure - the same
 * listing gives the same pick, like the image and search models' (`image.ts`, `search.ts`).
 */

export type VoiceKind = 'transcription' | 'speech'

const defOf = (provider: ProviderId, kind: VoiceKind) =>
  (kind === 'transcription' ? PROVIDERS[provider].transcription : PROVIDERS[provider].speech) as
    ProviderTranscription | ProviderSpeech | undefined

/** The listings the app has read, by provider (`useListings`' `listings`). */
export type ListingsOf = readonly { provider: ProviderId; models: readonly ModelInfo[] }[]

/** The models of a listing of that kind that are not gone (none for a provider without it). */
export const voiceModels = (
  kind: VoiceKind,
  provider: ProviderId,
  models: readonly ModelInfo[],
): ModelInfo[] => {
  const def = defOf(provider, kind)
  return def ? models.filter((m) => !m.gone && def.is(m)) : []
}

/**
 * Whether the provider's list has a model of the kind; `unread` when the list is not among
 * `listings` (not read yet).
 */
const hasListed = (
  kind: VoiceKind,
  provider: ProviderId,
  listings: ListingsOf | undefined,
  unread: boolean,
): boolean => {
  const listed = listings?.find((l) => l.provider === provider)
  return listed ? voiceModels(kind, provider, listed.models).length > 0 : unread
}

/** Whether a provider can transcribe speech here: a list that was read has a model for it. */
export const canTranscribe = (provider: ProviderId, listings?: ListingsOf): boolean =>
  PROVIDERS[provider].capabilities.transcription === true &&
  !!PROVIDERS[provider].transcription &&
  hasListed('transcription', provider, listings, true)

/**
 * Whether a provider can read text aloud here: a list that was read has a speech model. Before it
 * is read, one that reads only with a listed model (`ProviderSpeech.onlyListed`: the local
 * server) cannot.
 */
export const canSpeak = (provider: ProviderId, listings?: ListingsOf): boolean => {
  const speech = PROVIDERS[provider].speech
  if (PROVIDERS[provider].capabilities.speech !== true || !speech) return false
  return hasListed('speech', provider, listings, !speech.onlyListed)
}

/**
 * The provider the person chose to read by when its list, read, has no speech model for them:
 * another voice reads, and the person is told. Not one of their own servers, nor their gateway.
 */
export const voicelessProvider = (
  chosen: ProviderId | undefined,
  connected: readonly ProviderId[],
  listings: ListingsOf,
): ProviderId | undefined =>
  chosen &&
  !isOwnEndpoint(chosen) &&
  connected.includes(chosen) &&
  PROVIDERS[chosen].speech &&
  listings.some((l) => l.provider === chosen) &&
  !canSpeak(chosen, listings)
    ? chosen
    : undefined

const compare = (a: number[], b: number[]): number => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (b[i] ?? 0) - (a[i] ?? 0)
    if (d !== 0 && !Number.isNaN(d)) return d
  }
  return 0
}

export interface VoicePick {
  model: ModelInfo
  /** The person chose it (else the app did). */
  chosen: boolean
}

/** The models of a kind a provider lists, the app's best first (`rank`). */
export const rankedVoiceModels = (
  kind: VoiceKind,
  provider: ProviderId,
  models: readonly ModelInfo[],
): ModelInfo[] => {
  const def = defOf(provider, kind)
  if (!def) return []
  return voiceModels(kind, provider, models).sort(
    (a, b) => compare(def.rank(a), def.rank(b)) || a.id.localeCompare(b.id),
  )
}

/**
 * The model of a kind a provider uses: the person's choice while the listing has it, else the
 * provider's best default. Undefined when the provider has none here or lists none.
 */
export const pickVoiceModel = (
  kind: VoiceKind,
  provider: ProviderId,
  models: readonly ModelInfo[],
  override?: string,
): VoicePick | undefined => {
  const ranked = rankedVoiceModels(kind, provider, models)
  const chosen = override ? ranked.find((m) => m.id === override) : undefined
  if (chosen) return { model: chosen, chosen: true }
  return ranked[0] ? { model: ranked[0], chosen: false } : undefined
}

/**
 * The provider of a kind: the person's choice while it is connected and can; else the chat's
 * provider when it can; else the first connected one that can. "Dictation defaults to the
 * person's own provider" - one they connected, never another.
 */
export const resolveVoiceProvider = (input: {
  kind: VoiceKind
  chosen: ProviderId | undefined
  operator: ProviderId | undefined
  connected: readonly ProviderId[]
  /** The connected providers' listings: a provider whose list has no model of the kind cannot. */
  listings?: ListingsOf
}): ProviderId | undefined => {
  const able = input.connected.filter((id) =>
    input.kind === 'transcription'
      ? canTranscribe(id, input.listings)
      : canSpeak(id, input.listings),
  )
  if (input.chosen && able.includes(input.chosen)) return input.chosen
  if (input.operator && able.includes(input.operator)) return input.operator
  return able[0]
}

/**
 * The voice a provider reads with: the person's while the provider has it - its own voices, or for
 * one of the person's servers also the person's own voices there (`own`: their names) - else its
 * default.
 */
export const providerVoice = (
  provider: ProviderId,
  chosen: string | undefined,
  own: readonly string[] = [],
): string => {
  const speech = PROVIDERS[provider].speech
  if (!speech) return ''
  const mine = isServerProvider(provider) ? own : []
  return chosen && (speech.voices.includes(chosen) || mine.includes(chosen))
    ? chosen
    : speech.defaultVoice
}
