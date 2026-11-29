import { PROVIDERS } from '../providers/registry.ts'
import type { ModelInfo, ProviderId } from '../providers/types.ts'
import { CHARS_PER_TOKEN } from '../knowledge/limits.ts'

export { CHARS_PER_TOKEN, EMBEDDING_LIMITS } from '../knowledge/limits.ts'

/**
 * "Search by meaning" (Settings → Memory): which connected provider embeds the index's text, with
 * which of its models, the bounds of the work, and what it would cost. Pure - the same listing
 * gives the same pick, like the search model's (`search.ts`).
 */

/** Whether a provider can embed here at all (an embedding model its package has, from a page). */
export const canEmbed = (provider: ProviderId): boolean =>
  PROVIDERS[provider].capabilities.embeddings === true && !!PROVIDERS[provider].embeddings

/** The models of a listing that make embeddings (none for a provider without them). */
export const embeddingModels = (
  provider: ProviderId,
  models: readonly ModelInfo[],
): ModelInfo[] => {
  const def = PROVIDERS[provider].embeddings
  return def ? models.filter((m) => def.is(m)) : []
}

const compare = (a: number[], b: number[]): number => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (b[i] ?? 0) - (a[i] ?? 0)
    if (d !== 0 && !Number.isNaN(d)) return d
  }
  return 0
}

export interface EmbeddingPick {
  model: ModelInfo
  /** The person chose it (else the app did). */
  chosen: boolean
}

/**
 * The model a provider embeds with: the person's choice while the listing has it, else the
 * provider's best default (`ProviderDef.embeddings.rank`). Undefined: none listed.
 */
export const pickEmbeddingModel = (
  provider: ProviderId,
  models: readonly ModelInfo[],
  override?: string,
): EmbeddingPick | undefined => {
  const def = PROVIDERS[provider].embeddings
  if (!def) return undefined
  const candidates = embeddingModels(provider, models)
  const chosen = override ? candidates.find((m) => m.id === override) : undefined
  if (chosen) return { model: chosen, chosen: true }
  const best = [...candidates].sort(
    (a, b) => compare(def.rank(a), def.rank(b)) || a.id.localeCompare(b.id),
  )[0]
  return best ? { model: best, chosen: false } : undefined
}

/**
 * The provider that embeds: the person's choice while it is connected and can; else the chat's
 * provider when it can; else the first connected one that can. Whether it is ON is not decided
 * here (Settings shows the candidate before the switch is turned on).
 */
export const resolveEmbeddingProvider = (input: {
  chosen: ProviderId | undefined
  operator: ProviderId | undefined
  connected: readonly ProviderId[]
}): ProviderId | undefined => {
  const able = input.connected.filter(canEmbed)
  if (input.chosen && able.includes(input.chosen)) return input.chosen
  if (input.operator && able.includes(input.operator)) return input.operator
  return able[0]
}

/** What the vectors of one model are stored under: the provider, the model and the size asked. */
export const embeddingKey = (provider: ProviderId, modelId: string): string =>
  `${provider}|${modelId}|${PROVIDERS[provider].embeddings?.dimensions(modelId) ?? 'native'}`

/** The tokens of so many characters, and their price in US dollars (undefined: price unknown). */
export const embeddingEstimate = (
  provider: ProviderId,
  modelId: string,
  chars: number,
): { tokens: number; usd: number | undefined } => {
  const tokens = Math.ceil(Math.max(0, chars) / CHARS_PER_TOKEN)
  const price = PROVIDERS[provider].embeddings?.price(modelId)
  return { tokens, usd: price === undefined ? undefined : (tokens / 1_000_000) * price }
}
