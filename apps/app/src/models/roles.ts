import { isLocalProvider, type ModelInfo, type ProviderId } from '../providers/types.ts'
import { TIERS, type Tier } from './families.ts'
import { readsImages } from './image.ts'
import {
  acrossPicks,
  distinctOf,
  providerPicks,
  type ProviderListing,
  type RolePick,
  type RolePicks,
} from './rank.ts'
import { eligibleModels, runWindow, type TierPick, type TierPicks } from './tiers.ts'

/**
 * The three roles of a run - Smart (plans and writes the answer), Balanced (does the steps), Fast
 * (light steps) - each a model of ANY connected provider. Pure: the same listings, choices and
 * switch give the same picks.
 *
 * - **Auto**: the chat provider's own three (`pickTiers`), or with "Auto across providers" each
 *   role across all of them (`acrossPicks`);
 * - the person's choice per role, `{ provider, id }` (Settings → Models), on top: one whose
 *   provider was disconnected or whose model left the listing falls back to Auto for that role,
 *   and says so (`fallbacks`) - it is kept, so it applies again when the model is back.
 */

/** The person's model for one role. */
export interface RoleModel {
  provider: ProviderId
  id: string
}

export type RoleModels = Partial<Record<Tier, RoleModel>>

/** A choice that could not be used: the role runs on Auto, and the UI says why. */
export interface RoleFallback {
  tier: Tier
  choice: RoleModel
  why: 'disconnected' | 'gone'
}

/** Before settings version 4 a role's choice was a model id of the chat provider's own listing. */
export const legacyRoleModels = (
  provider: ProviderId | undefined,
  overrides: Partial<Record<Tier, string>> | undefined,
): RoleModels => {
  const out: RoleModels = {}
  if (!provider || !overrides) return out
  for (const tier of TIERS) {
    const id = overrides[tier]
    if (typeof id === 'string' && id) out[tier] = { provider, id }
  }
  return out
}

/**
 * The chat provider (what plain Auto picks from): the person's choice while it is connected, else
 * the first CLOUD provider connected, else the first - a model on this device is the chat's only by
 * the person's choice ("Use for chat") or when nothing else is connected.
 */
export const chatProviderOf = (
  chosen: ProviderId | undefined,
  connected: readonly ProviderId[],
): ProviderId | undefined =>
  chosen && connected.includes(chosen)
    ? chosen
    : (connected.find((id) => !isLocalProvider(id)) ?? connected[0])

/** Whether Auto picks across providers: the switch, or by default when more than one is connected. */
export const acrossOn = (setting: boolean | undefined, connected: number): boolean =>
  connected > 1 && (setting ?? true)

/** A role's model in a provider's listing, if the provider is listed and still has it. */
const find = (
  listings: readonly ProviderListing[],
  choice: RoleModel,
): { listing?: ProviderListing; model?: ModelInfo } => {
  const listing = listings.find((l) => l.provider === choice.provider)
  const model = listing
    ? eligibleModels(listing.provider, listing.models).find((m) => m.id === choice.id)
    : undefined
  return { listing, model }
}

/**
 * Auto: the chat provider's own three, or each role across all the listings. With "Auto across
 * providers" off - which is the person's choice: it is on by default once two are connected - Auto
 * is the chat provider's own three whatever it is, the local server's included (Smart too): the
 * cloud-first rule for Smart (`RANK_DATA.own`) is a rule of Auto across providers only.
 */
export const autoPicks = (input: {
  operator: ProviderId | undefined
  listings: readonly ProviderListing[]
  across: boolean
}): RolePicks | undefined => {
  if (input.across && input.listings.length > 1) return acrossPicks(input.listings)
  const own = input.listings.find((l) => l.provider === input.operator)
  return own ? providerPicks(own.provider, own.models) : undefined
}

/**
 * The roles of a run: Auto with the person's choices on top. `connected` are the providers with a
 * key; `listings` what is known of their models (a connected provider without a listing has no
 * model to give). Undefined picks: nothing can drive the agent yet.
 */
export const resolveRoles = (input: {
  operator: ProviderId | undefined
  connected: readonly ProviderId[]
  listings: readonly ProviderListing[]
  choices: RoleModels
  across: boolean
}): { picks: RolePicks | undefined; fallbacks: RoleFallback[] } => {
  // Only what is connected counts: a listing left of a provider whose key is gone is not used.
  const listings = input.listings.filter((l) => input.connected.includes(l.provider))
  const auto = autoPicks({ operator: input.operator, listings, across: input.across })
  const fallbacks: RoleFallback[] = []
  const out: Partial<Record<Tier, RolePick>> = {}
  for (const tier of TIERS) {
    const choice = input.choices[tier]
    if (choice) {
      if (!input.connected.includes(choice.provider)) {
        fallbacks.push({ tier, choice, why: 'disconnected' })
      } else {
        const { model } = find(listings, choice)
        if (model) {
          out[tier] = { model, reason: { code: 'override' }, provider: choice.provider }
          continue
        }
        fallbacks.push({ tier, choice, why: 'gone' })
      }
    }
    if (auto) out[tier] = auto[tier]
  }
  if (!TIERS.every((t) => out[t])) return { picks: undefined, fallbacks }
  const done = out as Record<Tier, RolePick>
  return { picks: { ...done, distinct: distinctOf(done) }, fallbacks }
}

/** ONE model in every role (the composer's menu), or undefined when it cannot run the agent (any more). */
export const singleRolePicks = (
  listings: readonly ProviderListing[],
  chosen: RoleModel | undefined,
): RolePicks | undefined => {
  if (!chosen) return undefined
  const { model } = find(listings, chosen)
  if (!model) return undefined
  const pick: RolePick = { model, reason: { code: 'override' }, provider: chosen.provider }
  return { smart: pick, medium: pick, cheap: pick, distinct: 1 }
}

/** The providers a run's roles go to, each once, in the order of the roles. */
export const providersOf = (picks: RolePicks): ProviderId[] => [
  ...new Set(TIERS.map((t) => picks[t].provider)),
]

/**
 * What a run of these roles can do, as the core is told: the window every step must fit (the
 * smallest of the three) and whether an attached picture can be read (false when any of the
 * three is known not to, true when all are known to: the AND; undefined - the core decides).
 */
export const runFacts = (
  picks: RolePicks,
): { window: number; images: boolean | undefined; prompted: boolean } => ({
  window: runWindow(picks),
  images: readsImages(TIERS.map((t) => picks[t].model)),
  // A model without native tool calls (the person's own server, unless they said it has them):
  // the run calls tools through the core's prompted JSON - the core's tool mode is one per run.
  prompted: TIERS.some((t) => !picks[t].model.tools),
})

/**
 * A provider's own models screen (its card's Models in Settings): what THIS provider gives each
 * role, beside what the role runs on now. The roles are global - each is any connected provider's
 * model -, so the role may be running on another provider's: then the screen says which, and its
 * list (this provider's models only) shows none of them as in use.
 */

/** What a role's list on a provider's screen shows as selected. */
export type ProviderSelect =
  /** This provider's model, chosen for the role, is in use. */
  | { kind: 'model'; id: string }
  /** No choice in use, and Auto gives the role this provider's model. */
  | { kind: 'auto' }
  /** The role runs on another provider's model (chosen, or Auto across providers): nothing here is in use. */
  | { kind: 'elsewhere' }

export interface ProviderRole {
  tier: Tier
  /**
   * The model this provider gives the role: the one in use when the role runs on it, else its own
   * Auto pick (`pickTiers`: what it would give). Undefined when it has none.
   */
  model: TierPick | undefined
  /** The role's model in use when it is ANOTHER provider's (the screen says which). */
  elsewhere: RolePick | undefined
  select: ProviderSelect
}

/** The models a provider's screen offers for a role: that provider's that can run the agent, and no other's. */
export const offeredModels = (
  provider: ProviderId,
  listings: readonly ProviderListing[],
): ModelInfo[] => {
  const listing = listings.find((l) => l.provider === provider)
  return listing ? eligibleModels(provider, listing.models) : []
}

/** Each role as a provider's screen shows it. Pure. */
export const providerRoles = (input: {
  provider: ProviderId
  /** The roles in use (`resolveRoles`). */
  picks: RolePicks
  choices: RoleModels
  /** This provider's own three (`pickTiers`). */
  own: TierPicks | undefined
}): ProviderRole[] =>
  TIERS.map((tier) => {
    const pick = input.picks[tier]
    if (pick.provider !== input.provider)
      return { tier, model: input.own?.[tier], elsewhere: pick, select: { kind: 'elsewhere' } }
    // In use on this provider: its model chosen for the role - the choice IS the model in use -,
    // or Auto (no choice, or one that fell back to Auto: a model gone from the listing, another
    // provider's that is disconnected or does not list it).
    const choice = input.choices[tier]
    const chosen = choice?.provider === input.provider && choice.id === pick.model.id
    return {
      tier,
      model: pick,
      elsewhere: undefined,
      select: chosen ? { kind: 'model', id: pick.model.id } : { kind: 'auto' },
    }
  })
