import { addMediaUsage } from '../tools/media-shared.js'

/** Executor models by strength (`config.executorTiers`), weakest first. */
export type ModelTier = 'light' | 'standard' | 'strong'

/**
 * What the planner marks a step with when tiers are configured: how hard the step is. It names
 * the tier the step should run on (low -> light, medium -> standard, high -> strong).
 */
export type StepComplexity = 'low' | 'medium' | 'high'

/**
 * Why a step started on its tier: 'planned' - the planner's complexity named a configured tier;
 * 'default' - the planner did not mark the step, so it runs on `standard`; 'fallback' - the tier
 * the planner named is not configured, so the nearest configured one runs it.
 */
export type TierReason = 'planned' | 'default' | 'fallback'

/**
 * Why a step was retried on a stronger tier: the executor reported a blocker; it produced no
 * text and no successful tool call; it kept calling a tool with arguments that did not parse;
 * its output was cut by the per-call cap; or its model call failed.
 */
export type EscalationReason =
  'blocked' | 'empty-result' | 'tool-arguments' | 'output-cut' | 'error'

/** One escalation of a step, kept on its result. */
export interface IStepEscalation {
  from: ModelTier
  to: ModelTier
  reason: EscalationReason
}

export interface EscalationConfig {
  /** Retries of ONE step on stronger tiers (each on the next stronger configured tier). Default 1. */
  maxPerStep?: number
  /** Escalations in one run, a resumed run included. Default 3. */
  maxPerRun?: number
}

/** A single step of a plan. Mirrors the Node sibling's IPlanStep. */
export interface IPlanStep {
  id: string
  description: string
  expectedOutcome?: string
  /** Tools the planner thinks this step needs (drives 'plan-narrowed' selection). */
  suggestedTools?: string[]
  /** Set by the pipeline when suggestedTools were named but all were unknown. */
  requiresTools?: boolean
  /** How hard the planner rated the step. Only when `config.executorTiers` is on. */
  complexity?: StepComplexity
  /**
   * Set by the runner (never by a model) on the one step of a run without a planner
   * (`planning: false`): the step IS the goal, and its reply is written as the answer to the
   * user. Kept in the checkpoint with the plan. The Node sibling's name.
   */
  direct?: true
}

export interface IPlan {
  thought: string
  steps: IPlanStep[]
}

export interface IUsage {
  inputTokens: number
  outputTokens: number
  totalTokens: number
  /** Output tokens spent thinking (a subset of outputTokens). */
  reasoningTokens?: number
  /** Input tokens served from the provider's prompt cache. */
  cachedInputTokens?: number
  /** Input tokens written to the provider's prompt cache. */
  cacheWriteTokens?: number
  /**
   * What the media models (`config.media`) were asked for - calls (failed ones included), images
   * written, characters sent to the speech model, seconds of audio transcribed. Not tokens and
   * not part of the counts above. Absent until a media model is called (see `IMediaUsage`).
   */
  mediaCalls?: number
  imagesGenerated?: number
  speechCharacters?: number
  transcriptionSeconds?: number
  /**
   * Calls made to `config.decisionModel`. A call is not a token: what the API billed for it (when
   * it says) is in the token fields, the number of calls is here. Absent when zero.
   */
  decisionCalls?: number
}

export interface IToolCall {
  name: string
  input: unknown
  output: unknown
  ok: boolean
}

export interface IStepResult {
  step: IPlanStep
  summary: string
  toolCalls: IToolCall[]
  /** True when the executor signalled it could not complete the step ([BLOCKER]). */
  blocked: boolean
  /**
   * Only when `config.executorTiers` is on: the tier (and its model id) the step FINISHED on, and
   * the escalations that led there, in order. `toolCalls` then holds every attempt's calls.
   */
  tier?: ModelTier
  model?: string
  escalations?: IStepEscalation[]
}

/**
 * Sentinel the executor emits when it cannot complete a step. Language-agnostic
 * and shared by the tool loop (which must preserve it across prompted rounds)
 * and `splitBlocker` (which strips it and drives the replanner).
 */
export const BLOCKER = '[BLOCKER]'

/** The sentinel's word, as a model that drops the brackets writes it. */
const BLOCKER_WORD = 'BLOCKER'

/** What a model plausibly wraps the leading word in: `**BLOCKER**`, `(BLOCKER)`, a half-bracket. */
const BLOCKER_WRAPS: readonly (readonly [string, string])[] = [
  ['**', '**'],
  ['`', '`'],
  ['(', ')'],
  ['<', '>'],
  ['[', ''],
  ['', ']'],
  ['', ''],
]

/** What may follow the leading word for it to be the sentinel (or the reply ends there). */
const BLOCKER_FOLLOWS = ' \t\n\r:-.,'

/** What is dropped between the leading word and the reason after it. */
const BLOCKER_SEPARATORS = `${BLOCKER_FOLLOWS}\u2013\u2014`

/**
 * How many characters of `text` (already trimmed at the start) the bare sentinel takes, or 0. A
 * small model writes the word without its brackets (`BLOCKER`, `BLOCKER: no such file`). It
 * counts only in UPPERCASE and only as the reply's LEADING token: the word in a sentence ("the
 * main BLOCKER is ..."), in another case, or as part of a longer one (`BLOCKERS`, `BLOCKER_X`)
 * is ordinary text - a false positive turns a good answer into a blocked step.
 */
const leadingBlockerLength = (text: string): number => {
  for (const [open, close] of BLOCKER_WRAPS) {
    const token = `${open}${BLOCKER_WORD}${close}`
    if (!text.startsWith(token)) continue
    const next = text.charAt(token.length)
    if (next === '' || BLOCKER_FOLLOWS.includes(next)) return token.length
  }
  return 0
}

/**
 * THE test for the sentinel, used wherever a reply is read for it: whether the executor said it
 * could not complete the step, and the reply without the sentinel. Blocked on the exact
 * `[BLOCKER]` anywhere, or on the bare word leading the reply (see `leadingBlockerLength`). The
 * text comes back trimmed, without any copy of the sentinel and without the separator after a
 * leading bare word, so the reason reads cleanly; a reply that is not blocked comes back as is.
 */
export const readBlocker = (raw: string): { blocked: boolean; text: string } => {
  const start = raw.trimStart()
  const lead = leadingBlockerLength(start)
  if (lead === 0 && !raw.includes(BLOCKER)) return { blocked: false, text: raw }
  let rest = start
  if (lead > 0) {
    let end = lead
    while (end < start.length && BLOCKER_SEPARATORS.includes(start.charAt(end))) end++
    rest = start.slice(end)
  }
  return { blocked: true, text: rest.split(BLOCKER).join('').trim() }
}

export const emptyUsage = (): IUsage => ({
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  reasoningTokens: 0,
  cachedInputTokens: 0,
  cacheWriteTokens: 0,
})

export const addUsage = (a: IUsage, b: IUsage): IUsage => ({
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
  totalTokens: a.totalTokens + b.totalTokens,
  reasoningTokens: (a.reasoningTokens ?? 0) + (b.reasoningTokens ?? 0),
  cachedInputTokens: (a.cachedInputTokens ?? 0) + (b.cachedInputTokens ?? 0),
  cacheWriteTokens: (a.cacheWriteTokens ?? 0) + (b.cacheWriteTokens ?? 0),
  ...addMediaUsage(a, b),
  ...((a.decisionCalls ?? 0) + (b.decisionCalls ?? 0) > 0
    ? { decisionCalls: (a.decisionCalls ?? 0) + (b.decisionCalls ?? 0) }
    : {}),
})
