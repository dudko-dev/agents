import type { BrowserAgentConfig, ThinkingSetting, ThinkingStage } from '@dudko.dev/agent-web'
import type { ThinkingChoice as ChatThinkingLevel } from '@dudko.dev/agent-web-ui'
import type { LanguageModel } from 'ai'
import type { ModelInfo, ProviderId } from '../providers/types.ts'
import { isOwnEndpoint, isProviderId, isServerProvider, kindOf } from '../providers/types.ts'
import type { ProviderListing, RolePicks } from '../models/rank.ts'
import type { RoleModel } from '../models/roles.ts'

/**
 * Fine settings: what a person may tune that the app otherwise sets by itself. Three kinds, all
 * absent by default - and absent is Auto, exactly what the app did before they existed (a test
 * pins it: `tuneConfig` hands back the very config it was given).
 *
 * - PER MODEL (`ModelTuning`, keyed by provider and model id, so it follows the model into every
 *   role it plays): its context window, its thinking, the output cap of one call and whether it
 *   takes tools natively or through instructions. Reached from the model itself: the picker's
 *   row, the role's card, a run error that names the window or the cap.
 * - PER ROLE (`RoleTuning`): a thinking level for Smart or Balanced, whatever model runs it, on
 *   the role's card. Over the model's own thinking; the chat's thinking chip is over both.
 * - FOR THE AGENT (`AgentPrefs`): auto-compaction and its threshold, which model summarises, the
 *   loop's limits, the token budget of an answer. In Settings → Models, "Advanced", collapsed.
 *
 * Pure, and free of the core at run time: the settings (in the first script) parse with it.
 */

/**
 * Thinking of a model: off, a level, or an exact budget (Anthropic and Gemini take one). `xhigh` /
 * `max` only where its provider takes them (`agent/thinking-levels.ts`, the one rule).
 */
export type ThinkingChoice =
  'off' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | { budget: number }
export const THINKING_LEVELS = ['off', 'low', 'medium', 'high', 'xhigh', 'max'] as const

/**
 * Every level the chat's thinking chip may offer, in menu order (the ui package's
 * `THINKING_CHOICES`); which of them it does offer is `thinking-levels.ts`' rule.
 */
export const CHAT_THINKING: readonly ChatThinkingLevel[] = [
  'auto',
  'off',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
]

/** A stored chat level (`settings.thinking`), checked: anything else is absent (= 'auto'). */
export const parseChatThinking = (v: unknown): Exclude<ChatThinkingLevel, 'auto'> | undefined =>
  typeof v === 'string' && v !== 'auto' && (CHAT_THINKING as readonly string[]).includes(v)
    ? (v as Exclude<ChatThinkingLevel, 'auto'>)
    : undefined

/** How a model is asked for tools: its own function calls, or the core's prompted JSON. */
export const TOOL_WAYS = ['native', 'prompted'] as const
export type ToolWay = (typeof TOOL_WAYS)[number]

export interface ModelTuning {
  /** Its context window, in tokens. */
  window?: number
  thinking?: ThinkingChoice
  /** The output cap of ONE call of the stages it runs, in tokens. */
  outputCap?: number
  tools?: ToolWay
}

export type ModelTunings = Record<string, ModelTuning>

/** The roles that have a thinking level of their own. */
export type ThinkingRole = 'smart' | 'medium'
export type ThinkingLevel = (typeof THINKING_LEVELS)[number]
/** `settings.roleTuning`: a level per role (no budget); a role that is not in it is Auto. */
export type RoleTuning = Partial<Record<ThinkingRole, { thinking: ThinkingLevel }>>

export interface AgentPrefs {
  /** `false`: no auto-compaction (the core's `compaction.auto`). */
  compaction?: false
  /** Compact at this share of the window, in percent (the core's `thresholdRatio` × 100). */
  threshold?: number
  /** The model that writes the summaries (else the answering model, as the core does). */
  summariser?: RoleModel
  maxPlanSteps?: number
  maxToolCalls?: number
  maxRevisions?: number
  maxIterations?: number
  /** Helpers (`ask_model`) one answer may start; 0: none. */
  helpersPerRun?: number
  /** One step's time limit (the core's `chatTimeoutMs`), in seconds. */
  stepTimeoutSec?: number
  /** Input + output tokens of one answer (the core's `limits.maxTotalTokens`). */
  maxTotalTokens?: number
}

/** The bounds of every number a person may type, and what Auto is (the app's own value). */
export const BOUNDS = {
  window: { min: 2048, max: 10_000_000 },
  budget: { min: 1024, max: 128_000 },
  outputCap: { min: 256, max: 1_000_000 },
  threshold: { min: 50, max: 95, auto: 85 },
  maxPlanSteps: { min: 1, max: 30, auto: 8 },
  maxToolCalls: { min: 1, max: 500, auto: 0 },
  maxRevisions: { min: 0, max: 10, auto: 2 },
  maxIterations: { min: 1, max: 50, auto: 8 },
  helpersPerRun: { min: 0, max: 10, auto: 4 },
  stepTimeoutSec: { min: 30, max: 1800, auto: 120 },
  maxTotalTokens: { min: 10_000, max: 100_000_000, auto: 0 },
} as const

export type NumberField = keyof typeof BOUNDS

/** A thinking budget must stay under this: the call's output cap, and half the window. */
export const budgetRoom = (cap: number | undefined, window: number | undefined): number =>
  Math.min(cap ?? Infinity, window ? Math.floor(window / 2) : Infinity)

/** A typed number, checked: the value, or why it is refused (not a whole number, out of bounds). */
export const checkNumber = (
  field: NumberField,
  text: string,
): { value: number } | { error: 'number' | 'range'; min: number; max: number } => {
  const { min, max } = BOUNDS[field]
  const typed = text.trim()
  // Digit groups only ("200 000", "1,000,000"): "2.5" is not 25.
  const raw = /^\d{1,3}(?:[\s_.,'’]\d{3})+$/.test(typed) ? typed.replace(/\D/g, '') : typed
  if (!/^\d{1,10}$/.test(raw)) return { error: 'number', min, max }
  const value = Number(raw)
  return value >= min && value <= max ? { value } : { error: 'range', min, max }
}

const inBounds = (field: NumberField, v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= BOUNDS[field].min && v <= BOUNDS[field].max

const parseThinking = (v: unknown): ThinkingChoice | undefined => {
  if (THINKING_LEVELS.includes(v as (typeof THINKING_LEVELS)[number])) return v as ThinkingChoice
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const budget = (v as { budget?: unknown }).budget
    if (inBounds('budget', budget)) return { budget }
  }
  return undefined
}

/** One model's tuning as stored, checked: anything out of bounds is Auto again. */
export const parseModelTuning = (v: unknown): ModelTuning | undefined => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined
  const o = v as Record<string, unknown>
  const thinking = parseThinking(o.thinking)
  const out: ModelTuning = {
    ...(inBounds('window', o.window) ? { window: o.window } : {}),
    ...(thinking ? { thinking } : {}),
    ...(inBounds('outputCap', o.outputCap) ? { outputCap: o.outputCap } : {}),
    ...(TOOL_WAYS.includes(o.tools as ToolWay) ? { tools: o.tools as ToolWay } : {}),
  }
  return Object.keys(out).length ? out : undefined
}

/** The stored role levels, checked: anything else is Auto. */
export const parseRoleTuning = (v: unknown): RoleTuning | undefined => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined
  const out: RoleTuning = {}
  for (const role of ['smart', 'medium'] as const) {
    const level = (v as Record<string, { thinking?: unknown } | undefined>)[role]?.thinking
    if (THINKING_LEVELS.includes(level as ThinkingLevel))
      out[role] = { thinking: level as ThinkingLevel }
  }
  return Object.keys(out).length ? out : undefined
}

/** A role's level set (undefined or '': Auto), or none left. */
export const withRoleThinking = (
  tuning: RoleTuning | undefined,
  role: ThinkingRole,
  level: string | undefined,
): RoleTuning | undefined => parseRoleTuning({ ...tuning, [role]: { thinking: level } })

/** At most this many models tuned (a hand-edited backup cannot fill the storage). */
export const MAX_TUNED = 200

/** The stored tunings, checked: keys of a provider the app offers and an id of a sane length. */
export const parseModelTunings = (v: unknown): ModelTunings | undefined => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined
  const out: ModelTunings = {}
  for (const [key, raw] of Object.entries(v as Record<string, unknown>)) {
    const at = key.indexOf('|')
    const provider = key.slice(0, at)
    const id = key.slice(at + 1)
    if (at <= 0 || !isProviderId(provider) || !id || id.length > 200) continue
    const one = parseModelTuning(raw)
    if (one) out[key] = one
    if (Object.keys(out).length >= MAX_TUNED) break
  }
  return Object.keys(out).length ? out : undefined
}

/** The agent's preferences as stored, checked: anything out of bounds is Auto again. */
export const parseAgentPrefs = (v: unknown): AgentPrefs | undefined => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined
  const o = v as Record<string, unknown>
  const out: AgentPrefs = {}
  if (o.compaction === false) out.compaction = false
  const s = o.summariser as Record<string, unknown> | undefined
  if (
    s &&
    typeof s === 'object' &&
    isProviderId(s.provider) &&
    typeof s.id === 'string' &&
    s.id.length > 0 &&
    s.id.length <= 200
  )
    out.summariser = { provider: s.provider, id: s.id }
  for (const field of [
    'threshold',
    'maxPlanSteps',
    'maxToolCalls',
    'maxRevisions',
    'maxIterations',
    'helpersPerRun',
    'stepTimeoutSec',
    'maxTotalTokens',
  ] as const)
    if (inBounds(field, o[field])) out[field] = o[field]
  return Object.keys(out).length ? out : undefined
}

/** Where a model's tuning is kept. */
export const tuningKey = (provider: ProviderId, id: string): string => `${provider}|${id}`

export const tuningOf = (
  tunings: ModelTunings | undefined,
  provider: ProviderId,
  id: string,
): ModelTuning => tunings?.[tuningKey(provider, id)] ?? {}

/** A change of a model's fine settings: the fields it sets (undefined: back to Auto). */
export type TunePatch = Partial<Record<keyof ModelTuning, unknown>>

/** A tuning with one field set (undefined: back to Auto), or none left. */
export const withTuning = (
  tunings: ModelTunings | undefined,
  provider: ProviderId,
  id: string,
  patch: TunePatch,
): ModelTunings | undefined => {
  const key = tuningKey(provider, id)
  const next = { ...tunings?.[key] } as Record<string, unknown>
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete next[k]
    else next[k] = v
  }
  const { [key]: _old, ...rest } = tunings ?? {}
  const one = parseModelTuning(next)
  const all = one ? { ...rest, [key]: one } : rest
  return Object.keys(all).length ? all : undefined
}

/** The tunings without one model's ("Reset all to Auto"). */
export const withoutTuning = (
  tunings: ModelTunings | undefined,
  provider: ProviderId,
  id: string,
): ModelTunings | undefined => {
  const { [tuningKey(provider, id)]: _gone, ...rest } = tunings ?? {}
  return Object.keys(rest).length ? rest : undefined
}

/** The agent's preferences with a change over them (undefined: back to Auto), checked again. */
export const withPrefs = (
  prefs: AgentPrefs | undefined,
  patch: Partial<Record<keyof AgentPrefs, unknown>>,
): AgentPrefs | undefined => {
  const next = { ...prefs } as Record<string, unknown>
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete next[k]
    else next[k] = v
  }
  return parseAgentPrefs(next)
}

/**
 * The reader of per-model overrides over a stored set (pure): what a model's fine settings say -
 * its window, thinking, output cap, tool way - empty for Auto. What the capability registry takes
 * as `modelOverrides`.
 */
export const modelOverridesOf =
  (tunings: ModelTunings | undefined) =>
  (provider: ProviderId, id: string): ModelTuning =>
    tuningOf(tunings, provider, id)

/** The model's thinking can be set: every provider but the device's (its worker keeps it off). */
export const canThink = (provider: ProviderId): boolean => kindOf(provider) !== 'webllm'

/** Its window can be set: not a model on this device (WebLLM loads it with its own). */
export const canSetWindow = (provider: ProviderId): boolean => kindOf(provider) !== 'webllm'

/** Where the window a model runs with comes from. */
export type WindowSource = 'provider' | 'assumed' | 'device' | 'yours' | 'clamped'

/**
 * A model as the app uses it with the person's tuning: the window (a cloud model's never above
 * the window its provider lists - more would only be refused; a server's as typed: the person
 * knows what it was started with) and the way tools are asked for. Untuned: the same object.
 */
export const tuneModel = (
  provider: ProviderId,
  model: ModelInfo,
  tuning: ModelTuning | undefined,
): ModelInfo => {
  const window = tuning?.window !== undefined && canSetWindow(provider)
  const tools = tuning?.tools !== undefined && kindOf(provider) !== 'webllm'
  if (!tuning || (!window && !tools)) return model
  const out: ModelInfo = { ...model }
  if (window && tuning.window !== undefined) {
    const listed =
      !isServerProvider(provider) && !model.windowAssumed ? model.contextWindow : undefined
    out.contextWindow = listed ? Math.min(listed, tuning.window) : tuning.window
    delete out.windowAssumed
  }
  if (tools) out.tools = tuning.tools === 'native'
  return out
}

/** Where the window of a model, as tuned, comes from (what the fine settings say beside it). */
export const windowSourceOf = (
  provider: ProviderId,
  model: ModelInfo,
  tuning: ModelTuning | undefined,
): WindowSource => {
  if (kindOf(provider) === 'webllm') return 'device'
  if (tuning?.window !== undefined) {
    const tuned = tuneModel(provider, model, tuning)
    return tuned.contextWindow !== undefined && tuned.contextWindow < tuning.window
      ? 'clamped'
      : 'yours'
  }
  return model.windowAssumed || model.contextWindow === undefined ? 'assumed' : 'provider'
}

/** Every listing with its tuned models. No tuning: the same array. */
export const tunedListings = <L extends readonly ProviderListing[]>(
  listings: L,
  tunings: ModelTunings | undefined,
): L => {
  if (!tunings) return listings
  return listings.map((l) => {
    let changed = false
    const models = l.models.map((m) => {
      const tuned = tuneModel(l.provider, m, tunings[tuningKey(l.provider, m.id)])
      if (tuned !== m) changed = true
      return tuned
    })
    return changed ? { provider: l.provider, models } : l
  }) as unknown as L
}

/**
 * Which role's model runs each stage (as `use-app-agent` gives them to the core). The core runs the
 * replanner on the planner's model.
 */
export const STAGE_ROLE: Record<ThinkingStage, ThinkingRole> = {
  planner: 'smart',
  synthesizer: 'smart',
  executor: 'medium',
  replanner: 'smart',
}
export const STAGES = ['planner', 'executor', 'replanner', 'synthesizer'] as const

/** What the core is told for a thinking choice. */
export const thinkingSetting = (choice: ThinkingChoice): ThinkingSetting =>
  choice === 'off'
    ? 'none'
    : typeof choice === 'string'
      ? choice
      : { level: 'high', budgetTokens: choice.budget }

/** A setting the run could not take as it was, and what it took instead. */
export type TuningNote =
  | { kind: 'cap'; provider: ProviderId; id: string; asked: number; used: number }
  | { kind: 'budget'; provider: ProviderId; id: string; asked: number; used: number | undefined }

/**
 * The config with the person's fine settings over it. Nothing set: the SAME object (Auto is
 * today's config, byte for byte). A value the models cannot take is clamped and said (`notes`):
 * an output cap above the run's window is the window; a thinking budget that would leave no room
 * under the output cap (Anthropic refuses `budget_tokens` ≥ `max_tokens`) goes, the level stays.
 */
export const tuneConfig = (
  config: BrowserAgentConfig,
  input: {
    picks: RolePicks | undefined
    tunings: ModelTunings | undefined
    /** The roles' thinking levels: each over its model's own. */
    roleTuning?: RoleTuning
    prefs: AgentPrefs | undefined
    /** The window every step fits (`runFacts(picks).window`). */
    window: number | undefined
    /** The summariser's model, built (when `prefs.summariser` is one that can be used). */
    summariser?: LanguageModel
    /**
     * The chat's thinking chip is on a level (`settings.thinking`, not 'auto'): it is the run's
     * (`RunOptions.thinking`) for every role, so no role's or model's own thinking is set here -
     * the core keeps a stage's `stageThinking` entry over the run's level.
     */
    chatThinking?: boolean
    /**
     * The levels above high a model takes (`thinking-levels.ts`' `modelLevelsAbove`): a fine
     * setting of `xhigh` / `max` its model does not take is sent as `high`. Absent: as stored.
     */
    levelsAbove?: (provider: ProviderId, id: string) => readonly string[]
  },
): { config: BrowserAgentConfig; notes: TuningNote[] } => {
  const { picks, tunings, roleTuning, prefs, window } = input
  const notes: TuningNote[] = []
  const stageThinking: Partial<Record<ThinkingStage, ThinkingSetting>> = {}
  const perCall: Partial<Record<ThinkingStage, number>> = {}
  if (picks && (tunings || roleTuning))
    for (const stage of STAGES) {
      const role = STAGE_ROLE[stage]
      const { provider, model } = picks[role]
      const t = tuningOf(tunings, provider, model.id)
      let cap = t.outputCap
      if (cap !== undefined) {
        const used = window ? Math.min(cap, window) : cap
        if (used !== cap) notes.push({ kind: 'cap', provider, id: model.id, asked: cap, used })
        cap = used
        perCall[stage] = cap
      }
      const thinking = roleTuning?.[role]?.thinking ?? t.thinking
      if (thinking !== undefined && canThink(provider) && !input.chatThinking) {
        let choice: ThinkingChoice = thinking
        if (
          (choice === 'xhigh' || choice === 'max') &&
          input.levelsAbove &&
          !input.levelsAbove(provider, model.id).includes(choice)
        )
          choice = 'high'
        if (typeof choice === 'object') {
          const room = budgetRoom(cap, window)
          if (choice.budget >= room) {
            notes.push({
              kind: 'budget',
              provider,
              id: model.id,
              asked: choice.budget,
              used: undefined,
            })
            choice = 'high'
          }
        }
        stageThinking[stage] = thinkingSetting(choice)
      }
    }
  const p = prefs ?? {}
  const has = (o: object) => Object.keys(o).length > 0
  const compactionChanged =
    p.compaction === false || p.threshold !== undefined || input.summariser !== undefined
  // A person's own server or gateway may answer a call that asks for no limit with a small one of
  // its own (256 tokens on some, Workers AI's included): a stage that thinks there gets the
  // stage's largest default cap instead.
  const ownEndpoint =
    picks !== undefined && STAGES.some((s) => isOwnEndpoint(picks[STAGE_ROLE[s]].provider))
  const limitsChanged = has(perCall) || p.maxTotalTokens !== undefined || ownEndpoint
  const loop = {
    ...(p.maxPlanSteps !== undefined ? { maxPlanSteps: p.maxPlanSteps } : {}),
    ...(p.maxToolCalls !== undefined ? { maxToolCalls: p.maxToolCalls } : {}),
    ...(p.maxRevisions !== undefined ? { maxRevisions: p.maxRevisions } : {}),
    ...(p.maxIterations !== undefined ? { maxIterations: p.maxIterations } : {}),
    ...(p.stepTimeoutSec !== undefined ? { chatTimeoutMs: p.stepTimeoutSec * 1000 } : {}),
  }
  if (!has(stageThinking) && !limitsChanged && !compactionChanged && !has(loop))
    return { config, notes }
  // De-duplicate notes of a model that runs two stages.
  const seen = new Set<string>()
  const unique = notes.filter((n) => {
    const k = `${n.kind}|${n.provider}|${n.id}`
    return seen.has(k) ? false : (seen.add(k), true)
  })
  return {
    config: {
      ...config,
      ...(has(stageThinking)
        ? { stageThinking: { ...config.stageThinking, ...stageThinking } }
        : {}),
      ...(limitsChanged
        ? {
            limits: {
              ...config.limits,
              ...(ownEndpoint ? { whenThinking: 'ceiling' as const } : {}),
              ...(p.maxTotalTokens !== undefined ? { maxTotalTokens: p.maxTotalTokens } : {}),
              ...(has(perCall) ? { perCall: { ...config.limits?.perCall, ...perCall } } : {}),
            },
          }
        : {}),
      ...(compactionChanged
        ? {
            compaction: {
              ...config.compaction,
              ...(p.compaction === false ? { auto: false } : {}),
              ...(p.threshold !== undefined ? { thresholdRatio: p.threshold / 100 } : {}),
              ...(input.summariser ? { model: input.summariser } : {}),
            },
          }
        : {}),
      ...loop,
    },
    notes: unique,
  }
}

/** The share of the window a conversation may fill before it is summarised (0.85 by default). */
export const thresholdRatioOf = (prefs: AgentPrefs | undefined): number =>
  (prefs?.threshold ?? BOUNDS.threshold.auto) / 100

/** Helpers one answer may start. */
export const helpersPerRunOf = (prefs: AgentPrefs | undefined): number =>
  prefs?.helpersPerRun ?? BOUNDS.helpersPerRun.auto

/**
 * A server's "Context window" of its form, as the fine settings of each of its models (the form
 * no longer has the field): every listed model gets the window - unless the person already set
 * one for it. Pure; `state/vault.ts`' `moveServerWindows` stores it, then takes the field out of
 * the credential. A window out of bounds is left (the form refused one).
 */
export const adoptServerWindow = (
  tunings: ModelTunings | undefined,
  provider: ProviderId,
  window: string | undefined,
  modelIds: readonly string[],
): ModelTunings | undefined => {
  const n = Number((window ?? '').replace(/[\s_.,']/g, ''))
  if (!inBounds('window', n)) return tunings
  let out = tunings
  for (const id of modelIds)
    if (tuningOf(out, provider, id).window === undefined)
      out = withTuning(out, provider, id, { window: n })
  return out
}
