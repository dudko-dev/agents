// Thinking (reasoning effort): the setting `dudkoAgent.thinking`, the levels the chat's chip offers
// for a provider, and the gateway's check of a message's `thinking`. Pure - no `vscode`, no DOM, no
// AI SDK: the webview's bundle imports it (the chip), the host checks with it (`gateway.ts`).
//
// The setting is the chat's level (the chip shows it, a pick in the chip writes it): `auto` sends
// nothing - the turn is exactly what it was without the setting -, `off` asks the model not to
// think (the core's `none`), the rest ask for that effort. The chat sends it with each message as
// the protocol's `thinking` (`off` as `none`, nothing for `auto`), and the runner passes it to
// `agent.run({ thinking })` for that turn only.
import type { ProviderId } from './setup-names.ts'

/** The setting's values, in the order the chip and the settings show them. */
export const THINKING_SETTING_VALUES = [
  'auto',
  'off',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
] as const
export type ThinkingSetting = (typeof THINKING_SETTING_VALUES)[number]

/** The setting's values in words (the settings panel's choices). */
export const THINKING_LABELS: readonly string[] = [
  'Auto (the model decides)',
  'Off',
  'Low',
  'Medium',
  'High',
  'Extra high',
  'Max',
]

/** Whether `value` is one of the setting's values. */
export const isThinkingSetting = (value: unknown): value is ThinkingSetting =>
  typeof value === 'string' && (THINKING_SETTING_VALUES as readonly string[]).includes(value)

/** The setting as read: anything that is not one of its values is `auto` (nothing sent). */
export const thinkingSettingOf = (value: unknown): ThinkingSetting =>
  isThinkingSetting(value) ? value : 'auto'

/** The levels every provider gets: its own knob takes them (or the SDK maps them, with a warning). */
const BASE_LEVELS: readonly ThinkingSetting[] = ['auto', 'off', 'low', 'medium', 'high']

/**
 * The levels above `high` a provider's AI SDK package lists for its models: Anthropic and OpenAI
 * both (`reasoningEfforts`), Google `xhigh` (Gemini's `thinkingLevel` has no `max`), xAI `xhigh`
 * (its catalogue), DeepSeek `max` (its own effort is low / high / max). An OpenAI-compatible
 * server is a model the SDK does not know: the level would go as it is and the server may refuse
 * it - none offered.
 */
const ABOVE_HIGH: Record<ProviderId, readonly ThinkingSetting[]> = {
  anthropic: ['xhigh', 'max'],
  openai: ['xhigh', 'max'],
  google: ['xhigh'],
  xai: ['xhigh'],
  deepseek: ['max'],
  'openai-compatible': [],
}

/**
 * The levels the chat's chip offers for the chat's provider (the main model's): `auto`, `off`,
 * `low`, `medium`, `high`, and `xhigh` / `max` where the provider has them. No provider yet: the
 * base levels.
 */
export const thinkingLevelsFor = (provider: ProviderId | undefined): ThinkingSetting[] => {
  const above = provider ? (ABOVE_HIGH[provider] ?? []) : []
  return THINKING_SETTING_VALUES.filter((l) => BASE_LEVELS.includes(l) || above.includes(l))
}

/**
 * The level a turn runs with on the chat's provider: a level above `high` that provider does not
 * have (`thinkingLevelsFor`) is dropped - the turn runs as at `auto` (a chip made before the
 * provider changed may still offer it; an OpenAI-compatible server may refuse it outright).
 * Every other level as it is.
 */
export const runThinkingFor = (
  level: TurnThinking | undefined,
  provider: string,
): TurnThinking | undefined => {
  if (level !== 'xhigh' && level !== 'max') return level
  const known = Object.hasOwn(ABOVE_HIGH, provider)
  return known && thinkingLevelsFor(provider as ProviderId).includes(level) ? level : undefined
}

/** The levels a message may ask its turn to run with: the protocol's (the cores' run levels). */
export const TURN_THINKING_LEVELS = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
] as const
export type TurnThinking = (typeof TURN_THINKING_LEVELS)[number]

/**
 * A message's `thinking` (POST /sessions, /sessions/:id/messages): `{}` when absent (the agent's
 * config decides), `{ thinking }` for one of {@link TURN_THINKING_LEVELS}, `undefined` for
 * anything else - the gateway refuses it (400 `invalid_thinking`), never ignores it.
 */
export const turnThinkingOf = (
  body: Record<string, unknown>,
): { thinking?: TurnThinking } | undefined => {
  const raw = body.thinking
  if (raw === undefined) return {}
  if (typeof raw !== 'string' || !(TURN_THINKING_LEVELS as readonly string[]).includes(raw)) {
    return undefined
  }
  return { thinking: raw as TurnThinking }
}
