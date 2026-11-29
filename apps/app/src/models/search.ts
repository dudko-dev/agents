import { PROVIDERS } from '../providers/registry.ts'
import type { SearchFailureKind } from '../providers/search/types.ts'
import type { ModelInfo, ProviderId } from '../providers/types.ts'
import { failureWord, type FailedCall } from '../providers/unavailable.ts'

/**
 * Web search (Settings: Web search): which connected provider searches, with which of its models,
 * and what a failed search means. Pure - the same listing gives the same pick, like the image
 * model's (`image.ts`).
 */

/** Whether a provider can search the web here at all (its own server-side search, from a page). */
export const canSearch = (provider: ProviderId): boolean =>
  PROVIDERS[provider].capabilities.searchGrounding === true && !!PROVIDERS[provider].search

/** The models of a listing that can run the provider's search (none for a provider without one). */
export const searchModels = (provider: ProviderId, models: readonly ModelInfo[]): ModelInfo[] => {
  const search = PROVIDERS[provider].search
  return search ? models.filter((m) => search.is(m)) : []
}

const compare = (a: number[], b: number[]): number => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (b[i] ?? 0) - (a[i] ?? 0)
    if (d !== 0 && !Number.isNaN(d)) return d
  }
  return 0
}

export interface SearchPick {
  model: ModelInfo
  /** The person chose it (else the app did). */
  chosen: boolean
}

/**
 * The model a provider searches with: the person's choice while the listing has it (and it can
 * search), else the provider's best default (`ProviderDef.search.rank`: the cheapest that
 * searches). Undefined when the provider does not search here or lists no model that can.
 */
export const pickSearchModel = (
  provider: ProviderId,
  models: readonly ModelInfo[],
  override?: string,
): SearchPick | undefined => {
  const search = PROVIDERS[provider].search
  if (!search) return undefined
  const candidates = searchModels(provider, models)
  const chosen = override ? candidates.find((m) => m.id === override) : undefined
  if (chosen) return { model: chosen, chosen: true }
  const best = [...candidates].sort(
    (a, b) => compare(search.rank(a), search.rank(b)) || a.id.localeCompare(b.id),
  )[0]
  return best ? { model: best, chosen: false } : undefined
}

/**
 * The provider that searches: none while the person has not turned search on; their choice while
 * it is connected and can; else the chat's provider when it can; else the first connected one
 * that can. A provider that cannot search (DeepSeek) is never one.
 */
export const resolveSearchProvider = (input: {
  enabled: boolean
  chosen: ProviderId | undefined
  operator: ProviderId | undefined
  connected: readonly ProviderId[]
}): ProviderId | undefined => {
  const able = input.connected.filter(canSearch)
  if (!input.enabled) return undefined
  if (input.chosen && able.includes(input.chosen)) return input.chosen
  if (input.operator && able.includes(input.operator)) return input.operator
  return able[0]
}

/**
 * What a failed search call means, in the chat's words (`SearchFailureKind`): no answer at all;
 * the provider's own reading (Anthropic: web search off for the organization); an empty balance
 * as the provider says it (`ProviderDef.explain`: Kimi's 429, Qwen's 400) or a 402; a model the
 * key may not use (`ProviderDef.isUnavailable`, then a 404); a quota (429); the key refused
 * (401 / 403); anything else.
 */
export const searchFailureOf = (
  provider: ProviderId,
  call: FailedCall | undefined,
): SearchFailureKind => {
  if (!call) return 'network'
  const def = PROVIDERS[provider]
  const own = def.search?.failure?.(call)
  if (own) return own
  if (def.explain?.(call.statusCode, failureWord(call)) === 'no-balance' || call.statusCode === 402)
    return 'no-balance'
  if (call.statusCode === 404 || def.isUnavailable(call)) return 'not-offered'
  if (call.statusCode === 429) return 'quota'
  if (call.statusCode === 401 || call.statusCode === 403) return 'refused'
  return 'failed'
}
