import {
  ON_DEVICE_PROVIDERS,
  PROVIDER_KINDS,
  kindOf,
  type ModelInfo,
  type ProviderId,
  type ProviderKind,
} from '../providers/types.ts'
import { classify } from './classify.ts'
import { DEFAULT_WINDOW, TIERS, type Tier } from './families.ts'
import { pickTiers, type PickReason, type TierPick } from './tiers.ts'

/**
 * Auto across providers: each role picked from ALL the connected providers instead of one. Pure
 * and dated, in the spirit of `FAMILY_DATA`: what decides is a quality class and a cost class per
 * family, then the window (every step of a run fits the smallest window in play) and whether the
 * model reads images (an attached picture goes to every stage, so one model that cannot read it
 * refuses it for all).
 *
 * The classes are the app's own judgement from the vendors' published model tiers and list
 * prices - relative, not prices: 5 is a vendor's flagship / dearest, 1 its lightest / cheapest.
 * Refresh them with the family tables (`tests/rank.test.ts` fails when a family has none).
 */
export const RANK_DATA = {
  asOf: '2026-11-30',
  /**
   * A model with a smaller known window is a candidate only when no other is: the run's window is
   * the smallest of the three (`runWindow`), so one small window shrinks every step.
   */
  minWindow: 128_000,
  /** [quality, cost] per family (`Classified.key`), as the classifiers of `families.ts` name them. */
  families: {
    'anthropic:opus': [5, 5],
    'anthropic:sonnet': [4, 4],
    'anthropic:haiku': [2, 3],
    'google:pro': [5, 4],
    'google:flash': [4, 2],
    'google:flash-lite': [2, 1],
    // Gemini 4 (`FAMILY_DATA.google.named`). Standard paid prices per million tokens, input /
    // output, from aistudio.google.com/docs/pricing and each model's page, read 2026-11-30:
    // Carbon and Argon $2 / $10 "through November 30, 2026", $4 / $20 "starting December 1,
    // 2026" (the introductory price ends; blog.google, "Gemini 4 Carbon is now available"); Neon
    // $3 / $15; Hydrogen $1.50 / $7.50. Free tier: Hydrogen only ("Free of charge"; Carbon, Argon
    // and Neon "Not available"). These classes hold no date, so the cost is the price in force
    // from 2026-12-01: Carbon and Argon as GPT-6 Astra ($4 / $20), Neon as Sonnet ($3 / $15),
    // Hydrogen between Haiku 4.5 ($1 / $5) and GPT-6.2 Sol ($2 / $10) - the others at their
    // prices in the recorded OpenRouter listing (`tests/fixtures/openrouter-models.json`).
    // Quality: Carbon Google's strongest, Argon its frontier model a step lighter, Neon the
    // middle, Hydrogen the fast everyday one - a generation above Flash-Lite and Haiku.
    'google:carbon': [5, 5],
    'google:argon': [5, 5],
    'google:neon': [4, 4],
    'google:hydrogen': [3, 3],
    'openai:gpt-': [5, 4],
    'openai:gpt-astra': [5, 5],
    'openai:gpt-sol': [4, 3],
    // GPT-6.1 Terra, "fast, efficient", $1 / $5 (developers.openai.com, read 2026-12-15).
    'openai:gpt-terra': [3, 2],
    'openai:gpt-mini': [3, 2],
    'openai:gpt-luna': [2, 1],
    'openai:gpt-nano': [1, 1],
    'openai:o': [4, 4],
    'openai:o-mini': [3, 2],
    'x-ai:': [4, 4],
    'x-ai:fast': [3, 2],
    'x-ai:mini': [2, 1],
    'deepseek:pro': [4, 2],
    'deepseek:': [3, 1],
    'deepseek:flash': [3, 1],
    'meta:maverick': [3, 1],
    'meta:scout': [2, 1],
    'mistral:large': [4, 3],
    'mistral:medium': [3, 2],
    'mistral:small': [2, 1],
    'qwen:max': [4, 3],
    'qwen:plus': [3, 2],
    'qwen:flash': [2, 1],
    'kimi:pro': [4, 3],
    'kimi:': [3, 2],
  } as Record<string, [quality: number, cost: number]>,
  /**
   * Providers that resell other vendors' models: the same family from the vendor's own API (the
   * key the person connected for it, no reseller's margin) goes first.
   */
  resellers: ['openrouter', 'cloudflare-gateway'] as readonly ProviderId[],
  /**
   * The person's own servers ("Your server", each `local:<id>`): free (cost 0, below every cloud class) and of a
   * quality nobody can know from a name - ranked 2, a vendor's light class. Smart never goes to one
   * while a cloud provider is connected (`cloud` leads Smart's keys); Balanced and Fast may, by the
   * same rules as any model - native tool calls first (`native`: a model without them makes the
   * whole run prompted, cloud roles too), then a window that fits, so a server whose listing gives
   * no window (the 4,096 default) or whose tools are prompted loses to every cloud model.
   */
  own: { kinds: ['local'] as readonly ProviderKind[], quality: 2, cost: 0 },
  /**
   * A model ON this device ("Chat on this device", WebLLM): free (cost 0) and small - quality 1, below
   * the person's own server, whose models may be of any size. Not cloud (`cloud`), and never with
   * native tool calls (its listing's `tools: false`): by the same keys as the local server's, it
   * takes no Auto role while a cloud model or any model with native tool calls is connected -
   * `native` leads every role -, and only "Chat on this device" connected gives it every role.
   */
  onDevice: { providers: ON_DEVICE_PROVIDERS, quality: 1, cost: 0 },
} as const

/** A provider whose models are the person's own (a local server, or this device): never cloud. */
export const ownModels = (provider: ProviderId): boolean =>
  RANK_DATA.own.kinds.includes(kindOf(provider)) || RANK_DATA.onDevice.providers.includes(provider)

/** One provider's pick for a role: a candidate of Auto across providers. */
export interface Candidate {
  provider: ProviderId
  pick: TierPick
}

/** A model's classes: the family's, else from its kind and its listed price. */
export const classesOf = (
  provider: ProviderId,
  model: ModelInfo,
): { quality: number; cost: number } => {
  if (RANK_DATA.own.kinds.includes(kindOf(provider)))
    return { quality: RANK_DATA.own.quality, cost: RANK_DATA.own.cost }
  if (RANK_DATA.onDevice.providers.includes(provider))
    return { quality: RANK_DATA.onDevice.quality, cost: RANK_DATA.onDevice.cost }
  const c = classify(provider, model)
  const known = RANK_DATA.families[c.key]
  if (known) return { quality: known[0], cost: known[1] }
  const quality = c.kind === 'smart' ? 4 : c.kind === 'medium' ? 3 : 2
  const price = model.price ? model.price.input + model.price.output : undefined
  const cost =
    price === undefined ? 3 : price < 1 ? 1 : price < 5 ? 2 : price < 15 ? 3 : price < 40 ? 4 : 5
  return { quality, cost }
}

/** The facts a role is ranked by, as numbers compared left to right (higher first). */
const factsOf = (c: Candidate) => {
  const { quality, cost } = classesOf(c.provider, c.pick.model)
  const window = c.pick.model.contextWindow ?? DEFAULT_WINDOW
  return {
    cloud: ownModels(c.provider) ? 0 : 1,
    // Native tool calls (`ModelInfo.tools`): one role without them makes the run prompted
    // (`runFacts().prompted` - the core's tool mode is one per run), every other role too. Today
    // only the local server's can be without (every cloud provider's `isChat` asks for `tools`),
    // so for Smart, after `cloud`, it decides nothing - kept so the rule holds for any provider.
    native: c.pick.model.tools ? 1 : 0,
    fits: window >= RANK_DATA.minWindow ? 1 : 0,
    quality,
    cheap: -cost,
    // Known to read images, unknown, known not to.
    vision: c.pick.model.vision === true ? 2 : c.pick.model.vision === false ? 0 : 1,
    window,
    direct: RANK_DATA.resellers.includes(c.provider) ? 0 : 1,
    order: -PROVIDER_KINDS.indexOf(kindOf(c.provider)),
  }
}

/**
 * What each role is ranked by: Smart - the strongest (quality, then images, then the lower cost);
 * Balanced - the best value (quality, then the lower cost); Smart never on the person's own server
 * while a cloud model is there (`cloud`); Fast - the cheapest capable (cost,
 * then quality). Every role: native tool calls first (`native` - a prompted-only model takes a
 * role only when no native one is connected), then a window that fits; a vendor's own API before a reseller of an
 * equal model (before images: a reseller's listing says whether a model reads them, the vendor's
 * often does not - the same model would lose to itself); then the order of the providers on the
 * start screen - so the same listings always give the same picks.
 */
const KEYS: Record<Tier, (keyof ReturnType<typeof factsOf>)[]> = {
  smart: ['cloud', 'native', 'fits', 'quality', 'direct', 'vision', 'cheap', 'window', 'order'],
  medium: ['native', 'fits', 'quality', 'cheap', 'direct', 'vision', 'window', 'order'],
  cheap: ['native', 'fits', 'cheap', 'quality', 'direct', 'vision', 'window', 'order'],
}

/** The candidates of a role, best first. Pure. */
export const rankAcross = (tier: Tier, candidates: readonly Candidate[]): Candidate[] => {
  const facts = new Map(candidates.map((c) => [c, factsOf(c)]))
  return [...candidates].sort((a, b) => {
    const fa = facts.get(a)!
    const fb = facts.get(b)!
    for (const key of KEYS[tier]) if (fa[key] !== fb[key]) return fb[key] - fa[key]
    return a.pick.model.id.localeCompare(b.pick.model.id)
  })
}

/** One role's model with the provider it runs on. */
export interface RolePick extends TierPick {
  provider: ProviderId
}

export interface RolePicks {
  smart: RolePick
  medium: RolePick
  cheap: RolePick
  /** How many different models the three are (by provider and id). */
  distinct: number
}

export const roleKey = (pick: { provider: ProviderId; model: { id: string } }): string =>
  `${pick.provider}|${pick.model.id}`

export const distinctOf = (picks: Record<Tier, RolePick>): number =>
  new Set(TIERS.map((t) => roleKey(picks[t]))).size

/** A provider's listing, as the picks are made from it. */
export interface ProviderListing {
  provider: ProviderId
  models: ModelInfo[]
}

/** One provider's own three picks, each marked with the provider. */
export const providerPicks = (provider: ProviderId, models: ModelInfo[]): RolePicks | undefined => {
  const picks = pickTiers(provider, models)
  if (!picks) return undefined
  const of = (t: Tier): RolePick => ({ ...picks[t], provider })
  return { smart: of('smart'), medium: of('medium'), cheap: of('cheap'), distinct: picks.distinct }
}

/**
 * Auto across providers: each provider's own pick for a role (`pickTiers` - the newest of each
 * family, a model that calls tools) competes with the others' for it (`rankAcross`). Smart is
 * picked first, then Balanced, then Fast, each a model not playing another role when there is one
 * left - of the same kind of tool calls as the best: a prompted-only model never takes a role from
 * a native one by being unused. Undefined when no listing can drive the agent. Pure.
 */
export const acrossPicks = (listings: readonly ProviderListing[]): RolePicks | undefined => {
  const own = listings
    .map((l) => ({ provider: l.provider, picks: pickTiers(l.provider, l.models) }))
    .filter((p) => p.picks)
  if (own.length === 0) return undefined
  const used = new Set<string>()
  const out: Partial<Record<Tier, RolePick>> = {}
  for (const tier of TIERS) {
    const ranked = rankAcross(
      tier,
      own.map((p) => ({ provider: p.provider, pick: p.picks![tier] })),
    )
    // A model not playing another role yet - but never one without native tool calls in place
    // of a native one (it would make the whole run prompted): reuse a native model instead.
    const top = ranked[0]
    const best =
      ranked.find(
        (c) =>
          !used.has(roleKey({ provider: c.provider, model: c.pick.model })) &&
          c.pick.model.tools === top.pick.model.tools,
      ) ?? top
    // "The same as Balanced" is about that provider's own three, not these: the reason of the pick
    // it repeats says why the model is there.
    const three = own.find((p) => p.provider === best.provider)!.picks!
    let of = best.pick.reason
    for (let n = 0; of.code === 'reused' && n < TIERS.length; n++) of = three[of.of].reason
    const reason: PickReason = {
      code: 'across',
      of: of.code === 'reused' ? { code: 'nearest' } : of,
    }
    out[tier] = { model: best.pick.model, reason, provider: best.provider }
    used.add(roleKey(out[tier]!))
  }
  const done = out as Record<Tier, RolePick>
  return { ...done, distinct: distinctOf(done) }
}
