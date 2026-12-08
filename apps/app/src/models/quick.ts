import { isProviderId, type ModelInfo, type ProviderId } from '../providers/types.ts'
import { classify } from './classify.ts'
import { TIERS, compareVersions, type Classified, type Tier } from './families.ts'
import { ownModels, type RolePicks } from './rank.ts'
import type { RoleModel } from './roles.ts'

/**
 * The model switch of the composer's menu. Three ways to answer:
 *
 * - **Auto** (the default): the three roles - the smart model plans and writes the answer, the
 *   balanced one does the steps, the fast one takes the light steps - as picked from the chat
 *   provider's listing, with the person's per-role choices of Settings → Models on top;
 * - **Auto across providers** (with more than one provider connected): the same, each role
 *   picked from all of them (`models/rank.ts`);
 * - **one model** of any connected provider: it does everything (planner, every step, the
 *   answer; no tiers, no escalation), until an Auto is chosen again. The per-role choices are
 *   kept, and bypassed.
 *
 * The choice is the person's, for every chat (`settings.chatModel`, `settings.autoAcross`);
 * nothing of it is stored with a chat. Pure: the same listings and choice give the same menu.
 */

/** How many models the menu lists before "All models…", with one provider connected. */
export const QUICK_LIMIT = 8
/** ... and per provider, with several. */
export const QUICK_LIMIT_EACH = 4

/** The picks a run uses: the one chosen model's, or Auto's (a model that is gone falls back to Auto). */
export const effectivePicks = (
  auto: RolePicks | undefined,
  single: RolePicks | undefined,
): { picks: RolePicks | undefined; single: RoleModel | undefined } => {
  const one = auto ? single : undefined
  return {
    picks: one ?? auto,
    single: one ? { provider: one.smart.provider, id: one.smart.model.id } : undefined,
  }
}

export interface QuickModel {
  model: ModelInfo
  /** The roles it has in the picks in use (none: a model outside them). */
  tiers: Tier[]
}

/** Where a family's tier puts a model among others of its version: Smart's first, premium last. */
const TIER_ORDER = [...TIERS, 'premium']

/**
 * Newest first by what the id says, for models the listing gives no date (Gemini's listing has
 * none, and names its oldest models first - Gemini 2.5 Flash, 2.5 Pro, then the `-latest`
 * aliases): a model of a family before one of none (an alias, a variant - `customtools`, `omni`),
 * the newer version first, a stable release before a preview, then the family's tier (Gemini 4's
 * code names share one version: Carbon, Argon, Neon, Hydrogen). 0 for the person's own models (a
 * local server's, this device's): their "version" is a size, not a release.
 */
const byRelease = (provider: ProviderId): ((a: ModelInfo, b: ModelInfo) => number) => {
  if (ownModels(provider)) return () => 0
  const seen = new Map<string, Classified>()
  const of = (m: ModelInfo) => {
    const c = seen.get(m.id) ?? classify(provider, m)
    seen.set(m.id, c)
    return c
  }
  return (a, b) => {
    const [x, y] = [of(a), of(b)]
    if (!x.kind || !y.kind) return Number(Boolean(y.kind)) - Number(Boolean(x.kind))
    return (
      compareVersions(y.version, x.version) ||
      Number(x.preview) - Number(y.preview) ||
      TIER_ORDER.indexOf(x.kind) - TIER_ORDER.indexOf(y.kind) ||
      x.priority - y.priority
    )
  }
}

/**
 * One provider's rows of the menu: its models in the picks (smart, balanced, fast - one row each,
 * a model with two roles once), then the chosen one if it is none of them, then the others that
 * can run the agent, newest first (by the listing's date, else `byRelease`), `limit` rows in all.
 * `more` counts what is left for Models.
 */
export const quickModels = (
  provider: ProviderId,
  picks: RolePicks | undefined,
  eligible: readonly ModelInfo[],
  chosen: RoleModel | undefined,
  limit: number = QUICK_LIMIT,
): { models: QuickModel[]; more: number } => {
  const out: QuickModel[] = []
  for (const tier of picks ? TIERS : []) {
    const pick = picks![tier]
    if (pick.provider !== provider || !eligible.some((m) => m.id === pick.model.id)) continue
    const have = out.find((q) => q.model.id === pick.model.id)
    if (have) have.tiers.push(tier)
    else out.push({ model: pick.model, tiers: [tier] })
  }
  const listed = () => new Set(out.map((q) => q.model.id))
  const own = chosen?.provider === provider ? eligible.find((m) => m.id === chosen.id) : undefined
  if (own && !listed().has(own.id)) out.push({ model: own, tiers: [] })
  const release = byRelease(provider)
  const rest = eligible
    .filter((m) => !listed().has(m.id))
    // Newest first where the listing says when; else by the release the id names; otherwise as
    // the provider lists them.
    .map((model, at) => ({ model, at }))
    .sort(
      (a, b) =>
        (b.model.created ?? 0) - (a.model.created ?? 0) || release(a.model, b.model) || a.at - b.at,
    )
    .map(({ model }) => ({ model, tiers: [] as Tier[] }))
  const room = Math.max(0, limit - out.length)
  return { models: [...out, ...rest.slice(0, room)], more: Math.max(0, rest.length - room) }
}

/** The menu's ids: Auto, Auto across providers, a provider's model, "All models…". */
export const QUICK = {
  auto: 'model:',
  across: 'auto:across',
  model: 'model:',
  all: 'all',
  showAll: 'show-all',
  search: 'search',
} as const

export const quickModelId = (choice: RoleModel | undefined): string =>
  choice ? `${QUICK.model}${choice.provider}|${choice.id}` : QUICK.auto

export type QuickChoice =
  | { kind: 'auto' }
  | { kind: 'across' }
  | { kind: 'all' }
  | { kind: 'showAll' }
  | { kind: 'search' }
  | { kind: 'model'; choice: RoleModel }

/** What a row of the menu stands for (an id the menu did not make: undefined). */
export const parseQuickId = (id: string): QuickChoice | undefined => {
  if (id === QUICK.all) return { kind: 'all' }
  if (id === QUICK.showAll) return { kind: 'showAll' }
  if (id === QUICK.search) return { kind: 'search' }
  if (id === QUICK.across) return { kind: 'across' }
  if (id === QUICK.auto) return { kind: 'auto' }
  if (!id.startsWith(QUICK.model)) return undefined
  const rest = id.slice(QUICK.model.length)
  const bar = rest.indexOf('|')
  const provider = rest.slice(0, bar)
  const model = rest.slice(bar + 1)
  return bar > 0 && isProviderId(provider) && model
    ? { kind: 'model', choice: { provider, id: model } }
    : undefined
}

/** One row of the menu, before the UI's words: `section` is the provider whose model it is. */
export interface MenuRow {
  id: string
  kind: 'auto' | 'across' | 'model' | 'all'
  provider?: ProviderId
  model?: ModelInfo
  tiers?: Tier[]
}

/**
 * The composer's menu: Auto, Auto across providers (with more than one provider), then each
 * connected provider's models in a section of its own (in the order given - the chat provider
 * first), then "All models…". The keyboard goes in this order too.
 */
export const menuRows = (input: {
  providers: readonly { provider: ProviderId; eligible: readonly ModelInfo[] }[]
  /** The picks in use for the roles the rows show (Auto's, or Auto across providers'). */
  picks: RolePicks | undefined
  chosen: RoleModel | undefined
}): MenuRow[] => {
  const several = input.providers.length > 1
  const rows: MenuRow[] = [{ id: QUICK.auto, kind: 'auto' }]
  if (several) rows.push({ id: QUICK.across, kind: 'across' })
  for (const { provider, eligible } of input.providers) {
    const { models } = quickModels(
      provider,
      input.picks,
      eligible,
      input.chosen,
      several ? QUICK_LIMIT_EACH : QUICK_LIMIT,
    )
    for (const q of models)
      rows.push({
        id: quickModelId({ provider, id: q.model.id }),
        kind: 'model',
        provider,
        model: q.model,
        tiers: q.tiers,
      })
  }
  rows.push({ id: QUICK.all, kind: 'all' })
  return rows
}
