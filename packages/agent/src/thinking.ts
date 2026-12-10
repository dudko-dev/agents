import type {
  AgentStage,
  IAgentConfig,
  IThinkingConfig,
  ThinkingLevel,
  ThinkingSetting,
} from './types.ts'

export type ProviderOptionsMap = Record<string, Record<string, unknown>>

export interface IResolvedThinking {
  // Portable AI SDK `reasoning` call option.
  reasoning?: ThinkingLevel
  // Provider-specific call options (budgets, "stream the thoughts").
  providerOptions?: ProviderOptionsMap
}

const LEVELS: ReadonlySet<string> = new Set<ThinkingLevel>([
  'provider-default',
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
])

export const isThinkingLevel = (v: unknown): v is ThinkingLevel =>
  typeof v === 'string' && LEVELS.has(v)

// Normalise any ThinkingSetting to a config object, or undefined for "send
// nothing" (false / undefined).
export const normalizeThinking = (
  setting: ThinkingSetting | undefined,
): IThinkingConfig | undefined => {
  if (setting === undefined || setting === false) {
    return undefined
  }
  if (setting === true) {
    return { level: 'medium' }
  }
  if (typeof setting === 'string') {
    return { level: setting }
  }
  return { ...setting, level: setting.level ?? 'medium' }
}

/**
 * Map a thinking setting to AI SDK call options. Pure.
 *
 * - false / undefined -> {} (provider default, nothing sent)
 * - 'none' -> { reasoning: 'none' } (explicit disable, no provider options)
 * - budgetTokens -> Anthropic `thinking` + Google `thinkingConfig` budgets
 * - otherwise, unless includeThoughts is false -> ask Google / OpenAI to
 *   return their thoughts (summaries) so they can be streamed.
 *
 * Provider-specific options take precedence over `reasoning` inside the SDK.
 */
export const resolveThinking = (setting: ThinkingSetting | undefined): IResolvedThinking => {
  const cfg = normalizeThinking(setting)
  if (!cfg) {
    return {}
  }
  const level: ThinkingLevel = cfg.level ?? 'medium'
  if (level === 'none') {
    return { reasoning: 'none' }
  }
  const includeThoughts = cfg.includeThoughts !== false
  const budget = cfg.budgetTokens
  if (typeof budget === 'number' && Number.isFinite(budget) && budget > 0) {
    const budgetTokens = Math.floor(budget)
    return {
      reasoning: level,
      providerOptions: {
        anthropic: { thinking: { type: 'enabled', budgetTokens } },
        google: { thinkingConfig: { thinkingBudget: budgetTokens, includeThoughts } },
      },
    }
  }
  if (includeThoughts) {
    return {
      reasoning: level,
      providerOptions: {
        google: { thinkingConfig: { includeThoughts: true } },
        openai: { reasoningSummary: 'auto' },
      },
    }
  }
  return { reasoning: level }
}

// The effective setting of one stage: a stageThinking entry (even `false`)
// wins over the top-level `thinking`.
export const stageThinkingSetting = (
  config: Pick<IAgentConfig, 'thinking' | 'stageThinking'>,
  stage: AgentStage,
): ThinkingSetting | undefined => {
  const own = config.stageThinking?.[stage]
  return own !== undefined ? own : config.thinking
}

// Whether a stage wants its thoughts streamed (reasoning-delta events).
export const stageEmitsThoughts = (
  config: Pick<IAgentConfig, 'thinking' | 'stageThinking'>,
  stage: AgentStage,
): boolean => normalizeThinking(stageThinkingSetting(config, stage))?.includeThoughts !== false

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v)

const deepMerge = (a: Record<string, unknown>, b: Record<string, unknown>) => {
  const out: Record<string, unknown> = { ...a }
  for (const [k, v] of Object.entries(b)) {
    out[k] = isPlainObject(out[k]) && isPlainObject(v) ? deepMerge(out[k], v) : v
  }
  return out
}

// Deep-merge call-level provider options per provider key; later layers win.
// Returns undefined when every layer is empty, so callers can spread it
// without sending an empty object.
export const mergeProviderOptions = (
  ...layers: (ProviderOptionsMap | undefined)[]
): ProviderOptionsMap | undefined => {
  let out: ProviderOptionsMap | undefined
  for (const layer of layers) {
    if (!layer) {
      continue
    }
    for (const [provider, opts] of Object.entries(layer)) {
      if (!isPlainObject(opts)) {
        continue
      }
      out ??= {}
      out[provider] = deepMerge(out[provider] ?? {}, opts)
    }
  }
  return out
}

// Model families that reason when nothing about thinking is sent: the API's own default, not a
// setting. Matched on the model id (the part after a gateway's `provider/`, a Bedrock region
// prefix included), so a model object, a gateway id and a provider stage's id all work.
// - Anthropic: Claude 5 and later (Opus 5 / 5.5, Sonnet 5 / 5.5, Haiku 5.5, Fable, Mythos) run
//   adaptive thinking when `thinking` is omitted; Claude 4.x does not think unless asked.
// - OpenAI: the o-series, GPT-5 / -mini / -nano (not -chat: GPT-5.1 and later default to no
//   reasoning), gpt-oss.
// - Google: Gemini 2.5 Pro / Flash (not Flash-Lite), Gemini 3 and later.
// - DeepSeek's reasoner / R1, xAI's Grok 3 Mini and Grok 4 (not its -non-reasoning ids), QwQ.
// A model that is not here and reasons anyway is still caught by `observeReasoning` - after one
// call; this list spares that call. Keep it the same as the sibling's (a deliberate copy).
const REASONS_BY_DEFAULT: readonly RegExp[] = [
  /^claude-(?:(?:opus|sonnet|haiku)-(?:[5-9]|\d{2,})|fable|mythos)\b/,
  /^o[1-9](?:-|$)/,
  /^gpt-5(?:-(?:mini|nano|pro|codex))*(?:-\d{4}-\d{2}-\d{2})?$/,
  /^gpt-oss\b/,
  /^gemini-(?:2\.5-(?:pro|flash(?!-lite))|[3-9])/,
  /^deepseek-(?:reasoner|r1)\b/,
  /^grok-(?:3-mini|[4-9])(?!.*non-reasoning)/,
  /^qwq\b/,
]

/**
 * Whether a model reasons BY DEFAULT - with no `thinking` in the config - by its id: a model
 * object (`modelId`), a gateway id (`provider/model`) or a bare id. Unknown ids are `false`.
 * A stage on such a model is a stage that thinks: it gets no default output cap
 * (`stageOutputCap`), so its first call is not cut off by the reasoning and made again.
 */
export const reasonsByDefault = (model: unknown): boolean => {
  const raw =
    typeof model === 'string'
      ? model
      : model && typeof model === 'object'
        ? String((model as { modelId?: unknown }).modelId ?? '')
        : ''
  // `anthropic/claude-haiku-5-5`, `us.anthropic.claude-haiku-5-5-v1:0`, `models/gemini-3-pro`.
  const id = (raw.split('/').pop() ?? '').toLowerCase().replace(/^(?:[a-z]{2,6}\.)?anthropic\./, '')
  return id !== '' && REASONS_BY_DEFAULT.some((re) => re.test(id))
}
