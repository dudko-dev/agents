import type { ThinkingChoice } from '@dudko.dev/agent-web-ui'
import type { RolePicks } from '../models/rank.ts'
import { TIERS } from '../models/families.ts'
import { PROVIDERS } from '../providers/registry.ts'
import type { ProviderId } from '../providers/types.ts'
import { CHAT_THINKING, canThink } from './tuning.ts'

export { CHAT_THINKING, parseChatThinking } from './tuning.ts'

/**
 * The thinking levels the app offers - ONE rule, for the chat's chip (`settings.thinking`, every
 * role of the next run) and for a model's fine settings (`ModelTuneScreen`). Pure.
 *
 * - A model whose thinking cannot be set (`canThink`: a chat model on this device) has none.
 * - Every other has off / low / medium / high (the AI SDK's portable `reasoning`; a model without
 *   reasoning ignores it with a warning).
 * - `xhigh` / `max` only where its PROVIDER says the model takes them (`ProviderDef.thinkingAbove`:
 *   Anthropic and OpenAI - the SDK maps a level a known model lacks to the nearest one it has;
 *   Google on the models the SDK lists with `xhigh`, and no `max`). Every other provider - the
 *   person's own servers, OpenRouter, DeepSeek, Qwen, Kimi - none: their listing says nothing of
 *   it, and a model the SDK does not know gets the level as it is, which its server may refuse.
 *
 * A stored chat level the run's models do not offer is not sent: the run falls back to 'auto'
 * (`chatThinkingOf`'s `fellBack`, which the chip says).
 */

/** The levels above high a model may take, in the order a menu shows them. */
export const LEVELS_ABOVE_HIGH = ['xhigh', 'max'] as const
export type LevelAboveHigh = (typeof LEVELS_ABOVE_HIGH)[number]

/** What a provider says a model takes above high; `[]` for one that says nothing. */
export type AboveOf = (provider: ProviderId, modelId: string) => readonly LevelAboveHigh[]

/** From the provider definitions (`ProviderDef.thinkingAbove`). */
export const aboveFromProviders: AboveOf = (provider, modelId) =>
  (PROVIDERS[provider].thinkingAbove?.(modelId) ?? []).filter((l) =>
    (LEVELS_ABOVE_HIGH as readonly string[]).includes(l),
  )

/** The levels above high ONE model takes (none when its thinking cannot be set). */
export const modelLevelsAbove = (
  provider: ProviderId,
  modelId: string,
  above: AboveOf = aboveFromProviders,
): LevelAboveHigh[] => {
  if (!canThink(provider)) return []
  const has = new Set(above(provider, modelId))
  return LEVELS_ABOVE_HIGH.filter((l) => has.has(l))
}

/**
 * The levels the chat chip offers for the run's roles: none when no role's model can think (no
 * chip); else auto, off, low, medium, high, and xhigh / max when a role's model takes it.
 */
export const chatThinkingLevels = (
  picks: RolePicks | undefined,
  above: AboveOf = aboveFromProviders,
): ThinkingChoice[] => {
  if (!picks) return []
  const roles = TIERS.map((t) => picks[t])
  if (!roles.some((r) => canThink(r.provider))) return []
  const extra = new Set<string>()
  for (const r of roles)
    for (const l of modelLevelsAbove(r.provider, r.model.id, above)) extra.add(l)
  return CHAT_THINKING.filter(
    (l) => !(LEVELS_ABOVE_HIGH as readonly string[]).includes(l) || extra.has(l),
  )
}

/** The chat's thinking for the next run: what the chip shows and what the run is given. */
export interface ChatThinking {
  /** The levels offered (none: no chip). */
  offered: ThinkingChoice[]
  /** The level the run is given ('auto': nothing - each model's fine setting or its default). */
  level: ThinkingChoice
  /** The stored level, when the run's models do not offer it (the run is on 'auto'). */
  fellBack?: ThinkingChoice
}

/**
 * The run's level from the stored one and the roles: the stored level when it is offered, else
 * 'auto' (and `fellBack` names it) - never a level the models were not offered.
 */
export const chatThinkingOf = (
  picks: RolePicks | undefined,
  stored: ThinkingChoice | undefined,
  above: AboveOf = aboveFromProviders,
): ChatThinking => {
  const offered = chatThinkingLevels(picks, above)
  const wanted = stored ?? 'auto'
  if (wanted === 'auto') return { offered, level: 'auto' }
  return offered.includes(wanted)
    ? { offered, level: wanted }
    : { offered, level: 'auto', fellBack: wanted }
}

/**
 * What the agent's controller is given for the run's level (`useAgent`'s options): that ONE
 * level offered, so the controller always holds the app's level - 'auto' sends nothing, any
 * other is the next run's `RunOptions.thinking` ('off' as the core's 'none').
 */
export const controllerThinking = (
  level: ThinkingChoice,
): { thinking: ThinkingChoice; thinkingLevels: ThinkingChoice[] } => ({
  thinking: level,
  thinkingLevels: [level],
})
