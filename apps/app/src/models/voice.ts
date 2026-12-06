import type { ProviderSpeech, ProviderTranscription } from '../providers/def.ts'
import { PROVIDERS } from '../providers/registry.ts'
import { isServerProvider, type ModelInfo, type ProviderId } from '../providers/types.ts'

/**
 * Voice (Settings: Voice): which connected provider turns speech into text (dictation, voice
 * messages) and which reads answers aloud, with which of its models and voices. Pure - the same
 * listing gives the same pick, like the image and search models' (`image.ts`, `search.ts`).
 */

export type VoiceKind = 'transcription' | 'speech'

const defOf = (provider: ProviderId, kind: VoiceKind) =>
  (kind === 'transcription' ? PROVIDERS[provider].transcription : PROVIDERS[provider].speech) as
    ProviderTranscription | ProviderSpeech | undefined

/** Whether a provider can transcribe speech here at all. */
export const canTranscribe = (provider: ProviderId): boolean =>
  PROVIDERS[provider].capabilities.transcription === true && !!PROVIDERS[provider].transcription

/** The listings the app has read, by provider (`useListings`' `listings`). */
export type ListingsOf = readonly { provider: ProviderId; models: readonly ModelInfo[] }[]

/**
 * Whether a provider can read text aloud here at all. One that reads only with a listed speech
 * model (`ProviderSpeech.onlyListed`: the local server) can when `listings` has one.
 */
export const canSpeak = (provider: ProviderId, listings?: ListingsOf): boolean => {
  const speech = PROVIDERS[provider].speech
  if (PROVIDERS[provider].capabilities.speech !== true || !speech) return false
  if (!speech.onlyListed) return true
  const models = listings?.find((l) => l.provider === provider)?.models ?? []
  return models.some((m) => speech.is(m))
}

/** The models of a listing of that kind (none for a provider without it). */
export const voiceModels = (
  kind: VoiceKind,
  provider: ProviderId,
  models: readonly ModelInfo[],
): ModelInfo[] => {
  const def = defOf(provider, kind)
  return def ? models.filter((m) => def.is(m)) : []
}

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

/**
 * The model of a kind a provider uses: the person's choice while the listing has it, else the
 * provider's best default (`rank`). Undefined when the provider has none here or lists none.
 */
export const pickVoiceModel = (
  kind: VoiceKind,
  provider: ProviderId,
  models: readonly ModelInfo[],
  override?: string,
): VoicePick | undefined => {
  const def = defOf(provider, kind)
  if (!def) return undefined
  const candidates = voiceModels(kind, provider, models)
  const chosen = override ? candidates.find((m) => m.id === override) : undefined
  if (chosen) return { model: chosen, chosen: true }
  const best = [...candidates].sort(
    (a, b) => compare(def.rank(a), def.rank(b)) || a.id.localeCompare(b.id),
  )[0]
  return best ? { model: best, chosen: false } : undefined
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
  /** The connected providers' listings (a provider that reads only with a listed model). */
  listings?: ListingsOf
}): ProviderId | undefined => {
  const able = input.connected.filter((id) =>
    input.kind === 'transcription' ? canTranscribe(id) : canSpeak(id, input.listings),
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
