import { NoObjectGeneratedError, type JSONValue, type SystemModelMessage } from 'ai'
import { buildInstructions, cacheProviderOptions, resolvePromptCaching } from './caching.ts'
import { reachableThreshold, thinkingTokens, thresholdWithReserve } from './compaction-shared.ts'
import {
  estimateTokens,
  renderTurns,
  resolveCompaction,
  type ISummaryOptions,
} from './compaction.ts'
import { resolveLimits } from './limits.ts'
import {
  mergeProviderOptions,
  normalizeThinking,
  reasonsByDefault,
  resolveThinking,
  stageThinkingSetting,
} from './thinking.ts'
import type {
  AgentStage,
  IAgentConfig,
  IConversationTurn,
  IUsage,
  ThinkingLevel,
  ThinkingSetting,
} from './types.ts'
import { normalizeUsage, usageOfError, type ISdkUsageLike } from './utils.ts'

type CallProviderOptions = Record<string, Record<string, JSONValue>>

export interface IStageCallOptions {
  maxRetries: number
  instructions: string | SystemModelMessage
  reasoning?: ThinkingLevel
  providerOptions?: CallProviderOptions
  maxOutputTokens?: number
}

const positive = (v: number | undefined): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : undefined

// What one LLM call of a stage may write when the host set no `limits.perCall` for it: a share of
// the context window between a floor and a ceiling. A fixed number is wrong at both ends - a
// 400-token answer cuts a normal report short, and 8000 tokens does not fit next to the prompt in
// a 4k local model - so the cap follows the window. At the default 128k window: planner 2000,
// executor 8000, replanner 1000, synthesizer 4000. The executor's share is the widest because a
// tool call's arguments (a file it writes) count as output; the floors keep a plan or a decision,
// which are JSON that is useless cut short, from being squeezed in a small window.
export const OUTPUT_CAP_SHARES: Record<
  AgentStage,
  { num: number; den: number; min: number; max: number }
> = {
  planner: { num: 1, den: 64, min: 512, max: 4_000 },
  executor: { num: 1, den: 16, min: 2_048, max: 32_000 },
  replanner: { num: 1, den: 128, min: 256, max: 2_000 },
  synthesizer: { num: 1, den: 32, min: 1_024, max: 16_000 },
}

// The window `whenThinking: 'ceiling'` assumes when the host names none. Not the 128k default: a
// person's own server often gives less, and refuses a limit that does not fit its context.
const UNKNOWN_SERVER_WINDOW_TOKENS = 32_768

export interface IOutputCap {
  // The cap in force; undefined = none (the provider's own maximum applies).
  tokens?: number
  // true when it came from the window, false when the host set it (or turned it off with 0).
  derived: boolean
  // true when it is the cap of a stage that thinks (`limits.whenThinking: 'ceiling'`).
  thinking?: true
}

// The stages of an agent (keyed by its config object) that think with no `thinking` in the
// config: the model is known to reason by default (`noteStageModels`, at createAgent), or a call
// was SEEN to reason (its usage reported reasoning tokens). Gemini 2.5+, GPT-5, Claude 5 and
// others think by default, so "a stage that thinks" cannot be read from the config alone.
// A run's view of its agent's config (withRunThinking) shares what the agent learnt about its
// stages: keyed by the config the host gave, never by the view.
const reasoningStages = new WeakMap<object, Set<AgentStage>>()
const runViews = new WeakMap<object, IAgentConfig>()
const stagesKey = (config: IAgentConfig): object => runViews.get(config) ?? config

// The config a run sees when IAgentRunOptions.thinking overrides the config's - the same rule as
// the browser sibling's: the run's value in place of the top-level `thinking` (`false` = the
// provider's default), stageThinking's own entries kept - a stage with its own entry is the
// host's decision, the run changes the rest. Returns `config` itself when the run sets nothing.
export const withRunThinking = (
  config: IAgentConfig,
  thinking: ThinkingSetting | undefined,
): IAgentConfig => {
  if (thinking === undefined) {
    return config
  }
  const { thinking: _top, ...rest } = config
  void _top
  const view: IAgentConfig = thinking === false ? rest : { ...rest, thinking }
  runViews.set(view, runViews.get(config) ?? config)
  return view
}

// True once a call of `stage` reported reasoning tokens (see observeReasoning).
export const stageReasons = (config: IAgentConfig, stage: AgentStage): boolean =>
  reasoningStages.get(stagesKey(config))?.has(stage) === true

/**
 * Tell the caps which models the agent's stages run on, before the first call: a stage whose
 * model reasons by default (`reasonsByDefault`: Claude 5, the o-series, GPT-5, Gemini 2.5+ ...)
 * with nothing about thinking in the config is marked as one that thinks, exactly as a call seen
 * to reason would mark it - so its FIRST call has no default cap either, instead of being cut
 * off by the reasoning and made again (`withReasoningRoom`). That repeat cost one call per stage
 * per agent, and a pipeline builds an agent per node: one wasted call per node. A stage whose
 * thinking the config sets (on, or `'none'`) is left to the config. Called by `createAgent`.
 */
export const noteStageModels = (
  config: IAgentConfig,
  models: Partial<Record<AgentStage, readonly unknown[]>>,
): void => {
  for (const [stage, list] of Object.entries(models) as [AgentStage, readonly unknown[]][]) {
    if (resolveThinking(stageThinkingSetting(config, stage)).reasoning !== undefined) {
      continue
    }
    if (list.some(reasonsByDefault)) {
      const seen = reasoningStages.get(stagesKey(config)) ?? new Set<AgentStage>()
      seen.add(stage)
      reasoningStages.set(stagesKey(config), seen)
    }
  }
}

/**
 * Tell the caps what a call of `stage` showed - the same rule as the browser sibling's.
 * `reasoned`: the answer carried reasoning text, or the call was cut off before it wrote a word.
 * Servers that return the reasoning as text (`reasoning_content`) often report no reasoning
 * tokens, and the cap is spent on it all the same. A call that reasoned by either sign marks the
 * stage as one that thinks: from then on it has no default cap for this agent
 * (`stageOutputCap`). Returns true when that very call was cut off (`finishReason: 'length'`) by
 * a DEFAULT cap: the reasoning ate the room the answer needed, and the caller repeats the call
 * once, now without the cap. A cap the host set is the host's: it stays, and the call is not
 * repeated.
 */
export const observeReasoning = (
  config: IAgentConfig,
  stage: AgentStage,
  finishReason: string | undefined,
  reasoningTokens: number | undefined,
  reasoned = false,
): boolean => {
  if (!(typeof reasoningTokens === 'number' && reasoningTokens > 0) && !reasoned) {
    return false
  }
  const cap = stageOutputCap(config, stage)
  const seen = reasoningStages.get(stagesKey(config)) ?? new Set<AgentStage>()
  seen.add(stage)
  reasoningStages.set(stagesKey(config), seen)
  return finishReason === 'length' && cap.derived && cap.tokens !== undefined
}

// A stage's default cap: its share of the window, between the floor and the ceiling.
const defaultShare = (stage: AgentStage, window: number): number => {
  const share = OUTPUT_CAP_SHARES[stage]
  return Math.min(
    Math.max(share.min, Math.min(share.max, Math.floor((window * share.num) / share.den))),
    Math.floor(window / 2),
  )
}

/**
 * The output cap of one call of `stage`. What the host set (`limits.perCall`) wins, and `0` is an
 * explicit "no cap". Otherwise a share of the context window - except for a stage that thinks:
 * on OpenAI and Gemini the reasoning counts against the cap, so a default sized for the answer
 * alone would leave a thinking model with no room to write it (Anthropic adds the thinking
 * budget on top, but that is the provider's rule, not a portable one). A stage that thinks keeps
 * the provider's own limit unless the host sets one - or, under `limits.whenThinking:
 * 'ceiling'`, gets the stage's largest default cap. A stage thinks when the config says so
 * (`thinking` / `stageThinking`), when its model reasons by default (`noteStageModels`), or when
 * a call of it was seen to (`observeReasoning`: a model the table does not know).
 */
export const stageOutputCap = (config: IAgentConfig, stage: AgentStage): IOutputCap => {
  const limits = resolveLimits(config)
  const set = limits.perCall?.[stage]
  if (typeof set === 'number' && Number.isFinite(set)) {
    const tokens = positive(set)
    return { ...(tokens ? { tokens } : {}), derived: false }
  }
  const window = resolveCompaction(config.compaction).contextWindowTokens
  const share = OUTPUT_CAP_SHARES[stage]
  const thinking = resolveThinking(stageThinkingSetting(config, stage))
  if ((thinking.reasoning && thinking.reasoning !== 'none') || stageReasons(config, stage)) {
    if (limits.whenThinking !== 'ceiling') {
      return { derived: false }
    }
    const known = positive(config.compaction?.contextWindowTokens) ?? UNKNOWN_SERVER_WINDOW_TOKENS
    return { tokens: Math.min(share.max, Math.floor(known / 2)), derived: false, thinking: true }
  }
  return { tokens: defaultShare(stage, window), derived: true }
}

// The notice for a call the output cap cut off ('length'), else undefined. A truncated answer is
// silent otherwise - the model just stops - and a default cap makes that a thing a host can hit
// without ever having set a limit.
export const outputCapNotice = (
  config: IAgentConfig,
  stage: AgentStage,
  finishReason: string | undefined,
): string | undefined => {
  if (finishReason !== 'length') {
    return undefined
  }
  const cap = stageOutputCap(config, stage)
  if (!cap.tokens) {
    return undefined
  }
  if (cap.thinking) {
    return `[${stage}] the model's output was cut off at ${cap.tokens} tokens, the cap for a stage that thinks (limits.whenThinking); set limits.perCall.${stage} to raise it`
  }
  return cap.derived
    ? `[${stage}] the model's output was cut off at ${cap.tokens} tokens, the default cap for this stage (a share of the ${resolveCompaction(config.compaction).contextWindowTokens}-token window); raise limits.perCall.${stage}, or set it to 0 for no cap`
    : `[${stage}] the model's output was cut off at limits.perCall.${stage} (${cap.tokens} tokens); raise it`
}

// A structured stage (planner, replanner) whose JSON was cut by the cap fails with a parse error
// that says nothing about why: add the reason to the message and hand the same error back (same
// class, so the retry logic treats it as before).
export const withCapHint = (err: unknown, config: IAgentConfig, stage: AgentStage): unknown => {
  if (NoObjectGeneratedError.isInstance(err)) {
    const notice = outputCapNotice(config, stage, err.finishReason)
    if (notice && !err.message.includes(notice)) {
      err.message = `${err.message} - ${notice}`
    }
  }
  return err
}

// Named, so the type parameter below stays on one line: Node 22.13 strips a wrapped one to line
// breaks between `async` and the parameters, which is a syntax error.
interface IReasonedCall {
  usage: ISdkUsageLike | IUsage
  reasoned?: boolean
}

/**
 * One structured call of a stage (planner, replanner, a pipeline's route call), with room to
 * reason: when the stage's default output cap cut it off while the model was reasoning (a model
 * that thinks by default - nothing in the config says so), the call is made ONCE more, without
 * the cap. A call counts as reasoning when its usage reports reasoning tokens, when reasoning
 * text came back, or when it was cut off with no text at all (`observeReasoning`). `run` must
 * build its options when called (`stageCallOptions` then leaves the cap out). `onCut` is told
 * the error and what the cut attempt cost, before the second call. Any other failure is thrown
 * as it is (with the cap's notice in its message, as before).
 */
export const withReasoningRoom = async <T extends IReasonedCall>(
  config: IAgentConfig,
  stage: AgentStage,
  run: () => Promise<T>,
  onCut: (err: Error, wasted: IUsage | undefined) => void,
): Promise<T> => {
  try {
    const result = await run()
    observeReasoning(
      config,
      stage,
      undefined,
      normalizeUsage(result.usage).reasoningTokens,
      result.reasoned,
    )
    return result
  } catch (err) {
    if (!NoObjectGeneratedError.isInstance(err)) {
      throw err
    }
    // The notice is read BEFORE the stage is marked: afterwards there is no cap to name.
    withCapHint(err, config, stage)
    const wasted = usageOfError(err)
    const reasoned =
      (err as { reasoned?: boolean }).reasoned === true ||
      (err.finishReason === 'length' && !err.text?.trim())
    if (!observeReasoning(config, stage, err.finishReason, wasted?.reasoningTokens, reasoned)) {
      throw err
    }
    onCut(err, wasted)
    return run()
  }
}

/**
 * The per-call options every stage passes to the AI SDK: the system prompt
 * as `instructions` (with a cache breakpoint when prompt caching is on), the
 * stage's thinking (portable `reasoning` + provider options), the prompt
 * cache key, and the stage's per-call output cap. Thinking provider options
 * are merged first, caching ones on top (deep, per provider key).
 */
export const stageCallOptions = (
  config: IAgentConfig,
  stage: AgentStage,
  system: string,
): IStageCallOptions => {
  const caching = resolvePromptCaching(config.promptCaching)
  const thinking = resolveThinking(stageThinkingSetting(config, stage))
  const providerOptions = mergeProviderOptions(
    thinking.providerOptions,
    cacheProviderOptions(caching, config.clientName, stage),
  ) as CallProviderOptions | undefined
  const maxOutputTokens = stageOutputCap(config, stage).tokens
  return {
    // withRetry owns the retry budget (config.llmMaxRetries): the SDK's own would add to it.
    maxRetries: 0,
    instructions: buildInstructions(system, caching),
    ...(thinking.reasoning ? { reasoning: thinking.reasoning } : {}),
    ...(providerOptions ? { providerOptions } : {}),
    ...(maxOutputTokens ? { maxOutputTokens } : {}),
  }
}

const STAGES: readonly AgentStage[] = ['planner', 'executor', 'replanner', 'synthesizer']

// What the next call of a run may produce: a stage's cap (its default share where it has none) plus
// the thoughts of one that thinks - a cap for a stage that thinks (limits.whenThinking) holds them.
const replyReserve = (config: IAgentConfig, window: number): number =>
  Math.max(
    ...STAGES.map((stage) => {
      const cap = stageOutputCap(config, stage)
      const setting = stageThinkingSetting(config, stage)
      const level = resolveThinking(setting).reasoning
      const thinks = level !== undefined ? level !== 'none' : stageReasons(config, stage)
      return (
        (cap.tokens ?? defaultShare(stage, window)) +
        (thinks && !cap.thinking
          ? thinkingTokens(level, normalizeThinking(setting)?.budgetTokens)
          : 0)
      )
    }),
  )

/**
 * The estimated size of a prompt past which a run of this config compacts it, in tokens:
 * `compaction.thresholdTokens` as the host set it, else `thresholdRatio` of the window, lower
 * where the next answer would not fit after it (at most half the window is kept for it).
 */
export const compactionThresholdTokens = (config: IAgentConfig): number => {
  const compaction = resolveCompaction(config.compaction)
  return config.compaction?.thresholdTokens
    ? compaction.thresholdTokens
    : thresholdWithReserve(
        compaction.thresholdTokens,
        compaction.contextWindowTokens,
        replyReserve(config, compaction.contextWindowTokens),
      )
}

// Agents whose summary calls were seen to reason (their ids did not say so).
const summaryReasoners = new WeakSet<object>()

// What a summary call of this agent is capped by and knows about its model: the host's cap
// (limits.perCall.compaction, compaction.summaryMaxTokens), else the default - and none for a
// model that thinks (under limits.whenThinking: 'ceiling', the largest default one).
export const summaryCallOptions = (
  config: IAgentConfig,
): Pick<
  ISummaryOptions,
  'summaryMaxTokens' | 'defaultMaxTokens' | 'thinkingMaxTokens' | 'reasons' | 'onReasoned'
> => {
  const limits = resolveLimits(config)
  const perCall = limits.perCall?.compaction
  const own = positive(config.compaction?.summaryMaxTokens)
  const host =
    perCall === 0
      ? 0
      : positive(perCall) !== undefined
        ? Math.min(positive(perCall) as number, own ?? Infinity)
        : own
  const known = positive(config.compaction?.contextWindowTokens) ?? UNKNOWN_SERVER_WINDOW_TOKENS
  return {
    ...(host !== undefined ? { summaryMaxTokens: host } : {}),
    // A `perCall` above the default leaves a model that does not reason at the default.
    defaultMaxTokens:
      own === undefined && perCall !== 0
        ? resolveCompaction(config.compaction).summaryMaxTokens
        : 0,
    thinkingMaxTokens:
      limits.whenThinking === 'ceiling'
        ? Math.min(OUTPUT_CAP_SHARES.synthesizer.max, Math.floor(known / 2))
        : 0,
    // The summaries are the synthesizer's model unless the host names another.
    reasons:
      summaryReasoners.has(stagesKey(config)) ||
      (!config.compaction?.model && stageReasons(config, 'synthesizer')),
    onReasoned: () => void summaryReasoners.add(stagesKey(config)),
  }
}

/**
 * The threshold for a compaction of the history (`reachableThreshold`): the recent turns stay as
 * they are, the rest is folded into one summary. Internal.
 */
export const historyThreshold = (
  config: IAgentConfig,
  turns: IConversationTurn[],
  overheadTokens: number,
): number => {
  const compaction = resolveCompaction(config.compaction)
  const kept = estimateTokens(
    renderTurns(turns.slice(Math.max(0, turns.length - compaction.keepRecentTurns))),
  )
  return reachableThreshold(
    compactionThresholdTokens(config),
    compaction.thresholdTokens,
    overheadTokens + kept,
    estimateTokens(renderTurns(turns)) - kept,
    summaryTokens(config),
  )
}

/** What a summary may take: its cap, else (none, or 0) the default one. Internal. */
export const summaryTokens = (config: IAgentConfig): number => {
  const { summaryMaxTokens, defaultMaxTokens } = summaryCallOptions(config)
  return summaryMaxTokens || defaultMaxTokens || resolveCompaction(undefined).summaryMaxTokens
}
