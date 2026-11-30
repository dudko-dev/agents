import { PROVIDERS } from '../providers/registry.ts'
import type { Listing, ModelInfo, ProviderId } from '../providers/types.ts'
import type { SemanticOff } from '../state/settings.ts'
import type { RoleModel } from './roles.ts'
import { isOutdated } from './tiers.ts'

export { EMBEDDING_LIMITS } from '../knowledge/limits.ts'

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
  const best = candidates
    .filter((m) => def.defaultable?.(m) ?? true)
    .sort((a, b) => compare(def.rank(a), def.rank(b)) || a.id.localeCompare(b.id))[0]
  return best ? { model: best, chosen: false } : undefined
}

/**
 * The provider Settings SUGGESTS while "Search by meaning" is off: the person's pick while it is
 * connected and can; else the chat's provider when it can; else the first connected one that
 * can. Never the one that embeds while it is on - that is the one saved (`resolveSemantic`).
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

/**
 * What sending so many tokens (the index's estimate: `knowledge/tokens.ts`, which errs high) to a
 * model costs, in US dollars (undefined: price unknown).
 */
export const embeddingEstimate = (
  provider: ProviderId,
  modelId: string,
  tokens: number,
  /** The model as listed (its price, where the listing has one). */
  model?: ModelInfo,
): { tokens: number; usd: number | undefined } => {
  const n = Math.max(0, Math.ceil(tokens))
  const price = PROVIDERS[provider].embeddings?.price(modelId, model)
  return { tokens: n, usd: price === undefined ? undefined : (n / 1_000_000) * price }
}

/**
 * A listing about to be stored, over the one stored (`modelsStore.putListing`): when its embedding
 * models could not be read this time (`embeddingsUnread`: OpenRouter's request of their own
 * failed, was slow or came back empty), the stored record's embedding models are kept - they were
 * read, from the same provider, at the current schema - and the listing is then not "unread".
 * With none to keep it stays unread: which ones there are is not known (`resolveSemantic`), never
 * "the model is gone".
 */
export const keepEmbeddings = (listing: Listing, stored: Listing | undefined): Listing => {
  if (!listing.embeddingsUnread) return listing
  if (!stored || stored.provider !== listing.provider || isOutdated(stored)) return listing
  const have = new Set(listing.models.map((m) => m.id))
  const kept = stored.models.filter((m) => m.embedding === true && !have.has(m.id))
  if (!kept.length) return listing
  const { embeddingsUnread: _unread, ...rest } = listing
  return { ...rest, models: [...listing.models, ...kept] }
}

/**
 * What "Search by meaning" is, from the settings and what the app knows now:
 *
 * - `off` - turned off (Settings suggests `resolveEmbeddingProvider`'s candidate);
 * - `unknown` - on, but the vault or the saved provider's listing is not read yet (or a read
 *   failed, or its embedding models could not be read - `embeddingsUnread`), or the saved
 *   provider is connected but cannot embed in THIS build of the app (a tab of another version):
 *   NOTHING is sent and nothing cleared until it is known;
 * - `on` - the provider and the model SAVED when it was turned on (or the person changed to);
 * - `save` - on, the person just picked another provider: its model is to be saved (the one
 *   Settings showed - `pickEmbeddingModel`'s) before anything is sent;
 * - `gone` - on, but the saved provider is no longer connected, the saved model is no longer in
 *   its listing, or no provider is saved at all (`unsaved`: a record from before it was saved): it
 *   is to be turned OFF, and Settings says why (`semanticOffOf`). Never a fallback to another
 *   provider or model - the chat's provider, a new connection or a better default never change
 *   who receives the person's text.
 *
 * A provider that cannot embed in this build is `unknown`, not `gone`: it can only mean another
 * build - a tab of an older app that does not know the provider embeds, open while this one turned
 * it on. Gone, that tab would turn it off for every tab and delete the vectors. (The build before
 * OpenRouter embedded still does: for one deploy, a tab of it left open turns an OpenRouter choice
 * off - `ks.semOffProvider` - until the person turns it on again. Nothing here can change that
 * build.)
 */
export type SemanticResolution =
  | { kind: 'off' }
  | { kind: 'unknown' }
  | { kind: 'on'; provider: ProviderId; modelId: string }
  | { kind: 'save'; provider: ProviderId; modelId: string }
  | { kind: 'gone'; reason: 'provider' | 'model'; provider: ProviderId; model?: string }
  | { kind: 'gone'; reason: 'unsaved' }
  /** On, with the model downloaded to this device (`device-models/`) - saved when it was turned on. */
  | { kind: 'device' }
  /** On with the device, but its model is no longer on this device: it is to be turned OFF. */
  | { kind: 'gone'; reason: 'device' }

/**
 * Search by meaning on THIS device (`settings.semanticEngine` `device`, saved at turn-on): on while
 * the model's files are all here; not known while they are read (or a download runs - nothing
 * sent either way); gone once they are not - deleted here or in another tab - so it turns itself
 * off, never over to a provider.
 */
export const resolveDeviceSemantic = (input: {
  on: boolean
  state: 'unknown' | 'missing' | 'downloading' | 'ready' | 'failed' | 'stopped'
}): SemanticResolution =>
  !input.on
    ? { kind: 'off' }
    : input.state === 'ready'
      ? { kind: 'device' }
      : input.state === 'unknown' || input.state === 'downloading'
        ? { kind: 'unknown' }
        : { kind: 'gone', reason: 'device' }

export const resolveSemantic = (input: {
  on: boolean
  /** `roles.embeddings` and `embeddingModel`, as saved. */
  provider: ProviderId | undefined
  model: RoleModel | undefined
  /** Whether the vault was read (a failed read is not known). */
  connectionsKnown: boolean
  connected: readonly ProviderId[]
  /** The saved provider's listing as stored, and whether it is being read again now. */
  listing: Listing | undefined
  refreshing: boolean
}): SemanticResolution => {
  if (!input.on) return { kind: 'off' }
  if (!input.connectionsKnown) return { kind: 'unknown' }
  const { provider } = input
  const model = input.model && input.model.provider === provider ? input.model.id : undefined
  if (!provider) return { kind: 'gone', reason: 'unsaved' }
  if (!input.connected.includes(provider))
    return { kind: 'gone', reason: 'provider', provider, ...(model ? { model } : {}) }
  // Connected, but this build does not embed with it: another build's choice - not known here.
  if (!canEmbed(provider)) return { kind: 'unknown' }
  const listing = input.listing
  // A listing not read yet, a placeholder, one of an older schema (no embedding models kept), one
  // being read again, or one whose embedding models could not be read: not known.
  if (
    !listing ||
    listing.fetchedAt <= 0 ||
    isOutdated(listing) ||
    input.refreshing ||
    listing.embeddingsUnread
  )
    return { kind: 'unknown' }
  if (!model) {
    const pick = pickEmbeddingModel(provider, listing.models)
    return pick
      ? { kind: 'save', provider, modelId: pick.model.id }
      : { kind: 'gone', reason: 'model', provider }
  }
  if (!embeddingModels(provider, listing.models).some((m) => m.id === model))
    return { kind: 'gone', reason: 'model', provider, model }
  return { kind: 'on', provider, modelId: model }
}

/** Why it turned itself off, as the settings keep it for Settings to say (`semanticOff`). */
export const semanticOffOf = (gone: Extract<SemanticResolution, { kind: 'gone' }>): SemanticOff =>
  gone.reason === 'unsaved' || gone.reason === 'device'
    ? { reason: gone.reason }
    : { reason: gone.reason, provider: gone.provider, ...(gone.model ? { model: gone.model } : {}) }
