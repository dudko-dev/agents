import type { ModelInfo } from '../providers/types.ts'
import { TIERS, type Tier } from './families.ts'
import type { TierPicks } from './tiers.ts'

/**
 * The model switch of the composer's menu. Two ways to answer:
 *
 * - **Auto** (the default): the three tiers - the smart model plans and writes the answer, the
 *   balanced one does the steps, the fast one takes the light steps - as picked from the
 *   listing, with the person's per-tier choices of Settings → Models on top;
 * - **one model**: it does everything (planner, every step, the answer; no tiers, no
 *   escalation), until Auto is chosen again. The per-tier choices are kept, and bypassed.
 *
 * The choice is the person's, per provider, for every chat (`settings.chatModel`); nothing of it
 * is stored with a chat. Pure: the same listing and choice give the same picks.
 */

/** How many models the menu lists before "All models…". */
export const QUICK_LIMIT = 8

/** The picks when ONE model does everything, or undefined when it cannot run the agent (any more). */
export const singleModelPicks = (
  eligible: readonly ModelInfo[],
  id: string | undefined,
): TierPicks | undefined => {
  const model = id ? eligible.find((m) => m.id === id) : undefined
  if (!model) return undefined
  const pick = { model, reason: { code: 'override' as const } }
  return { smart: pick, medium: pick, cheap: pick, distinct: 1 }
}

/**
 * The picks a run uses: the one chosen model's, or the tiers'. A chosen model that is not in the
 * listing any more (retired, the key lost it) falls back to Auto - `single` says which it was.
 */
export const effectivePicks = (
  auto: TierPicks | undefined,
  eligible: readonly ModelInfo[],
  chosen: string | undefined,
): { picks: TierPicks | undefined; single: ModelInfo | undefined } => {
  const single = auto ? singleModelPicks(eligible, chosen) : undefined
  return { picks: single ?? auto, single: single?.smart.model }
}

export interface QuickModel {
  model: ModelInfo
  /** The roles it has under Auto (none: a model outside the three picks). */
  tiers: Tier[]
}

/**
 * The models the menu offers: the three picks first (smart, balanced, fast - one row each, a
 * model with two roles once), then the chosen one if it is none of them, then the others that
 * can run the agent, newest first, `limit` rows in all. `more` counts what is left for Settings.
 */
export const quickModels = (
  auto: TierPicks,
  eligible: readonly ModelInfo[],
  chosen: string | undefined,
  limit: number = QUICK_LIMIT,
): { models: QuickModel[]; more: number } => {
  const out: QuickModel[] = []
  for (const tier of TIERS) {
    const { model } = auto[tier]
    const have = out.find((q) => q.model.id === model.id)
    if (have) have.tiers.push(tier)
    else out.push({ model, tiers: [tier] })
  }
  const listed = () => new Set(out.map((q) => q.model.id))
  const own = eligible.find((m) => m.id === chosen)
  if (own && !listed().has(own.id)) out.push({ model: own, tiers: [] })
  const rest = eligible
    .filter((m) => !listed().has(m.id))
    // Newest first where the listing says when; otherwise as the provider lists them.
    .map((model, at) => ({ model, at }))
    .sort((a, b) => (b.model.created ?? 0) - (a.model.created ?? 0) || a.at - b.at)
    .map(({ model }) => ({ model, tiers: [] as Tier[] }))
  const room = Math.max(0, limit - out.length)
  return { models: [...out, ...rest.slice(0, room)], more: Math.max(0, rest.length - room) }
}

/** The menu's ids: one flat list (the composer's menu has no sections), told apart by a prefix. */
export const QUICK = { auto: 'model:', model: 'model:', provider: 'provider:', all: 'all' } as const
export const quickModelId = (id: string | undefined): string => `${QUICK.model}${id ?? ''}`
