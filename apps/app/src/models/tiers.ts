import { isOnDeviceProvider, type ModelInfo, type ProviderId } from '../providers/types.ts'
import { classify } from './classify.ts'
import { agentModels, choosableModels } from './fitness.ts'
import { DEFAULT_WINDOW, TIERS, compareVersions, type Classified, type Tier } from './families.ts'

/** Why a model got its role: shown under it, in words (`reason.*` in the catalog). */
export type PickReason =
  | { code: 'newest'; family: string; preview: boolean }
  | { code: 'cheapest' }
  | { code: 'priciest' }
  | { code: 'middle' }
  | { code: 'nearest' }
  | { code: 'reused'; of: Tier }
  | { code: 'only' }
  | { code: 'override' }
  /** Auto across providers: this provider's own pick (`of`) was the best of all for the role. */
  | { code: 'across'; of: PickReason }

export interface TierPick {
  model: ModelInfo
  reason: PickReason
}

export interface TierPicks {
  smart: TierPick
  medium: TierPick
  cheap: TierPick
  /** How many different models the three are (fewer than 3: the UI says one plays two roles). */
  distinct: number
}

const priceOf = (m: ModelInfo): number =>
  m.price ? m.price.input + m.price.output : Number.POSITIVE_INFINITY

/** Newer first: version, then a stable release over a preview, then the snapshot date, an alias first. */
const newerFirst = (a: Classified, b: Classified): number =>
  compareVersions(b.version, a.version) ||
  Number(a.preview) - Number(b.preview) ||
  (a.date === 0 ? -1 : 0) - (b.date === 0 ? -1 : 0) ||
  b.date - a.date ||
  (b.model.created ?? 0) - (a.model.created ?? 0)

/**
 * The best model of each family: the newest. A preview is passed over when the family has a stable
 * release that is at least as new ("skip a preview only if a stable exists").
 */
const newestPerFamily = (list: Classified[]): Classified[] => {
  const byFamily = new Map<string, Classified[]>()
  for (const c of list) byFamily.set(c.key, [...(byFamily.get(c.key) ?? []), c])
  const out: Classified[] = []
  for (const members of byFamily.values()) {
    const stable = members.filter((c) => !c.preview)
    const usable = members.filter(
      (c) => !c.preview || !stable.some((s) => compareVersions(s.version, c.version) >= 0),
    )
    out.push([...usable].sort(newerFirst)[0])
  }
  return out
}

/** How the families of one tier are ordered against each other, per provider. */
const acrossFamilies = (provider: ProviderId, tier: Tier) => {
  if (provider === 'openrouter') {
    // One key, many vendors: the most recent release of a flagship / a middle family, and the
    // cheapest of the light ones.
    return tier === 'cheap'
      ? (a: Classified, b: Classified) => priceOf(a.model) - priceOf(b.model)
      : (a: Classified, b: Classified) =>
          (b.model.created ?? 0) - (a.model.created ?? 0) || newerFirst(a, b)
  }
  // Google: the newer generation first - Gemini 4's code names before any 3.x Pro / Flash /
  // Flash-Lite of their tier -, then the table's order within one (Carbon before Argon).
  if (provider === 'google')
    return (a: Classified, b: Classified) => newerFirst(a, b) || a.priority - b.priority
  return (a: Classified, b: Classified) => a.priority - b.priority || newerFirst(a, b)
}

const reasonOf = (provider: ProviderId, tier: Tier, c: Classified): PickReason =>
  tier === 'cheap' && provider === 'openrouter'
    ? { code: 'cheapest' }
    : { code: 'newest', family: c.family, preview: c.preview }

/** The ranked candidates of each tier from the family tables. */
const familyCandidates = (provider: ProviderId, pool: Classified[]): Record<Tier, Classified[]> => {
  const out = { smart: [], medium: [], cheap: [] } as Record<Tier, Classified[]>
  for (const tier of TIERS) {
    out[tier] = newestPerFamily(pool.filter((c) => c.kind === tier)).sort(
      acrossFamilies(provider, tier),
    )
  }
  return out
}

/** Models no family table knows, by price: the dearest is smart, the cheapest fast, the middle balanced. */
const priceCandidates = (pool: Classified[]): Record<Tier, [Classified, PickReason][]> => {
  const priced = pool
    .filter(
      (c) => c.model.price && priceOf(c.model) > 0 && (c.model.contextWindow ?? 32_000) >= 32_000,
    )
    .sort((a, b) => priceOf(a.model) - priceOf(b.model))
  const mid = priced[Math.floor((priced.length - 1) / 2)]
  return {
    smart: priced.length ? [[priced[priced.length - 1], { code: 'priciest' }]] : [],
    medium: mid ? [[mid, { code: 'middle' }]] : [],
    cheap: priced.length ? [[priced[0], { code: 'cheapest' }]] : [],
  }
}

/** For a tier no candidate filled: a rough rank of any model left, so three distinct ones are kept when there are three. */
const roughRank = (c: Classified): number =>
  (c.kind === 'smart' ? 3 : c.kind === 'medium' ? 2 : c.kind === 'cheap' ? 1 : 1.5) +
  (c.version[0] ?? 0) / 100

/** The models the tiers may be picked from - and a person may choose for one: chat models that call tools. */
export const eligibleModels = (provider: ProviderId, models: readonly ModelInfo[]): ModelInfo[] =>
  agentModels(provider, models)

/**
 * Pick the smart, medium and cheap model from a provider's listing. Pure: the same listing gives
 * the same picks. Family tables first (`families.ts`: the newest of each family, a family's
 * stand-in per tier), models of unknown families by price, then - so three different models are
 * kept whenever the provider has three - the nearest model left, and only when there is none, a
 * model that already has a role (`reused`). Undefined when nothing can drive the agent.
 */
export const pickTiers = (provider: ProviderId, models: ModelInfo[]): TierPicks | undefined => {
  // A model a run found gone is not picked while another can drive the agent (with none, the
  // picks are made of all, and a run says the model's error).
  const live = models.filter((m) => !m.gone)
  if (live.length < models.length) {
    const picks = pickTiers(provider, live)
    if (picks) return picks
  }
  // A provider whose every chat model is one the lists hide (a server of small models only) is not
  // a dead end: Auto takes them, and the menu says why each is hidden (`fitness.ts`).
  const fit = eligibleModels(provider, models)
  const pool = (fit.length ? fit : choosableModels(provider, models))
    .map((m) => classify(provider, m))
    .filter((c) => c.kind !== 'premium')
  if (pool.length === 0) return undefined
  const known = pool.filter((c) => c.kind)
  const families = familyCandidates(provider, known)
  const byPrice = priceCandidates(pool.filter((c) => !c.kind && !c.model.id.includes(':')))
  const used = new Set<string>()
  const picks: Partial<Record<Tier, TierPick>> = {}

  for (const tier of TIERS) {
    const fromFamily = families[tier].find((c) => !used.has(c.model.id))
    const fromPrice = known.length ? undefined : byPrice[tier].find(([c]) => !used.has(c.model.id))
    if (fromFamily)
      picks[tier] = { model: fromFamily.model, reason: reasonOf(provider, tier, fromFamily) }
    else if (fromPrice) picks[tier] = { model: fromPrice[0].model, reason: fromPrice[1] }
    if (picks[tier]) used.add(picks[tier]!.model.id)
  }

  // A tier still empty: the nearest model left, if any.
  const left = () =>
    pool.filter((c) => !used.has(c.model.id)).sort((a, b) => roughRank(b) - roughRank(a))
  for (const tier of TIERS) {
    if (picks[tier]) continue
    const rest = left()
    const nearest =
      tier === 'smart'
        ? rest[0]
        : tier === 'cheap'
          ? rest[rest.length - 1]
          : rest[Math.floor((rest.length - 1) / 2)]
    if (!nearest) continue
    picks[tier] = { model: nearest.model, reason: { code: 'nearest' } }
    used.add(nearest.model.id)
  }

  // Fewer than three models: one takes two roles, and says whose.
  const reuse: Record<Tier, Tier[]> = {
    smart: ['medium', 'cheap'],
    medium: ['smart', 'cheap'],
    cheap: ['medium', 'smart'],
  }
  for (const tier of TIERS) {
    if (picks[tier]) continue
    const of = reuse[tier].find((t) => picks[t])!
    picks[tier] = { model: picks[of]!.model, reason: { code: 'reused', of } }
  }
  if (pool.length === 1) picks.smart = { model: picks.smart!.model, reason: { code: 'only' } }
  // On this device ONE model plays every role: the GPU holds one engine, and another model in the
  // next stage is a reload of gigabytes from the cache (the worker's `engine.ts`). The strongest
  // downloaded one - Smart's pick - plans, works and answers; the person may still choose another
  // per role (Settings → Models), at that price.
  if (isOnDeviceProvider(provider) && picks.smart)
    for (const tier of ['medium', 'cheap'] as const)
      picks[tier] = { model: picks.smart.model, reason: { code: 'reused', of: 'smart' } }

  const done = picks as Record<Tier, TierPick>
  return { ...done, distinct: new Set(TIERS.map((t) => done[t].model.id)).size }
}

/** The window a run must fit: the smallest of the three models' (the core fits every step to it). */
export const runWindow = (picks: TierPicks): number =>
  Math.min(...TIERS.map((t) => picks[t].model.contextWindow ?? DEFAULT_WINDOW))

/** A listing older than this is read again on its own: a provider's new models show within a day. */
export const LISTING_MAX_AGE_MS = 24 * 60 * 60 * 1000

export const isStale = (fetchedAt: number, now: number): boolean =>
  !(now - fetchedAt < LISTING_MAX_AGE_MS)

/**
 * What the app keeps of a listing. 2: the models that make images are kept too (OpenRouter's), and
 * whether a model reads images. 3: OpenRouter's models that take audio are kept too (`audio`: they
 * transcribe there). 4: Gemini's embedding models are kept too (`embedding: true`, for "Search by
 * meaning"). 5: OpenRouter's embedding models are kept too (`/api/v1/models?output_modalities=
 * embeddings`, `embedding: true`; `embeddingsUnread` when they could not be read). 6: the local
 * server's image models are marked (`image: true`, `imageEdits`; never a chat model). 7: and its
 * speech models (`speech: true`). 8: a server model's window the app assumed is marked
 * (`windowAssumed`). 9: and what a server's listing says a model cannot do (`listedNoTools`,
 * `listedNonChat`). 10: a model the person named in a server's form is marked (`named`). A stored
 * listing of an earlier schema is read again like a stale one.
 */
export const LISTING_SCHEMA = 10

export const isOutdated = (listing: { schema?: number }): boolean =>
  (listing.schema ?? 1) < LISTING_SCHEMA
