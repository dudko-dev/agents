import {
  compactionThresholdTokens,
  compressHistory,
  estimateMessagesTokens,
  estimateTokens,
  resolveCompaction,
  type BrowserAgentConfig,
  type ContextStore,
  type StoredMessage,
} from '@dudko.dev/agent-web'
import type { ThinkingChoice } from '@dudko.dev/agent-web-ui'
import type { LanguageModel } from 'ai'
import { TIERS } from '../models/families.ts'
import type { RolePicks } from '../models/rank.ts'
import type { ModelInfo } from '../providers/types.ts'
import { isFrozen } from '../state/other-tabs.ts'

/**
 * A chat switched to a model whose window cannot hold it (the composer's menu, Settings → Models,
 * Auto picking another): before the next run the conversation is summarised to fit THAT window,
 * on a model that can read it (the model the chat ran on before, else the connected model with
 * the largest window) - never on the small model, which cannot read what it would summarise.
 *
 * The full transcript is never rewritten for it: the summary is a VIEW (`FittingStore`) - the
 * first messages replaced by one summary while the run's window is small. Switching back to a
 * model that holds the whole conversation drops the view, and the model reads all of it again.
 * A window the app does not know (`knownWindow`: a server whose listing and form name none) is
 * never fitted to: the run's own compaction (the core's) is all there is.
 */

/** The core's default share of the window a prompt may fill before compaction (`thresholdRatio`). */
export const THRESHOLD_RATIO = resolveCompaction(undefined).thresholdRatio
/** What every call carries besides the transcript and the app's instruction (the core's `BASE_PROMPT_TOKENS`). */
export const BASE_PROMPT_TOKENS = 1500
/** The least a fitted summary may take (`fitHistory`). */
const MIN_SUMMARY_TOKENS = 200

/** A model's window when it is the model's own (listed, or said by the person): else undefined. */
export const knownWindow = (model: ModelInfo): number | undefined =>
  model.windowAssumed ? undefined : model.contextWindow

/** The window a run must fit: the smallest KNOWN window of its three models (none known: undefined). */
export const knownRunWindow = (picks: RolePicks | undefined): number | undefined => {
  if (!picks) return undefined
  const known = TIERS.map((t) => knownWindow(picks[t].model)).filter(
    (w): w is number => w !== undefined,
  )
  return known.length ? Math.min(...known) : undefined
}

/** The fixed part of every call: the core's base and the app's instruction. */
export const overheadTokens = (instruction: string): number =>
  BASE_PROMPT_TOKENS + estimateTokens(instruction)

/**
 * The share of `window` a run's prompt may fill: the core's own threshold - the person's share
 * (`thresholdRatio`, in the config), less where the next answer, the chat's thinking level
 * included, would not fit after it. As in the core, only where a fitted conversation can get
 * under it: beside the fixed part (`overhead`) there is room for a summary and as much of the
 * recent messages. Unknown window: the person's share.
 */
export const thresholdShare = (
  config: BrowserAgentConfig,
  window: number | undefined,
  thinking: ThinkingChoice,
  ratio = THRESHOLD_RATIO,
  overhead = 0,
): number => {
  if (window === undefined) return ratio
  const run: BrowserAgentConfig = {
    ...config,
    compaction: { ...config.compaction, contextWindowTokens: window },
    // The chip's words as the run is given them ('off' is the core's 'none').
    ...(thinking === 'auto' ? {} : { thinking: thinking === 'off' ? 'none' : thinking }),
  }
  const reserved = compactionThresholdTokens(run, window)
  return reserved - overhead >= 2 * MIN_SUMMARY_TOKENS ? reserved / window : ratio
}

/**
 * How much of the window the conversation may take: the core's share of it (or the person's,
 * Settings → Models → Advanced), minus the fixed part.
 */
export const historyRoom = (window: number, overhead: number, ratio = THRESHOLD_RATIO): number =>
  Math.floor(window * ratio) - overhead

/** THE decision: the conversation fits this window as it is. */
export const historyFits = (
  historyTokens: number,
  window: number,
  overhead: number,
  ratio = THRESHOLD_RATIO,
): boolean => historyTokens <= historyRoom(window, overhead, ratio)

/** A model that may write the summary, with its window; built only when it is picked. */
export interface Summariser {
  model: () => Promise<LanguageModel>
  label: string
  window: number
}

/**
 * Who summarises for a window: the previous model when it holds the whole conversation, else the
 * model with the largest window that holds it, else the largest of all (it reads the newest part
 * that fits it - the best it can do). Only models with a window larger than the target: a model
 * no bigger than the new one reads no more than it does.
 */
export const pickSummariser = (
  historyTokens: number,
  target: number,
  previous: Summariser | undefined,
  others: readonly Summariser[],
  ratio = THRESHOLD_RATIO,
  /** The person's choice (Advanced): first, when its window is larger than the target. */
  chosen?: Summariser,
): Summariser | undefined => {
  if (chosen && chosen.window > target) return chosen
  const holds = (s: Summariser) => historyTokens <= Math.floor(s.window * ratio)
  if (previous && previous.window > target && holds(previous)) return previous
  const bigger = [...(previous ? [previous] : []), ...others]
    .filter((s) => s.window > target)
    .sort((a, b) => b.window - a.window)
  return bigger.find(holds) ?? bigger[0]
}

/** What the fitting did - what the chat says. */
export type FitOutcome =
  /** Nothing to do: the window is unknown, or the conversation fits. */
  | { kind: 'none' }
  /** Summarised to fit. */
  | { kind: 'compacted'; window: number; by: string }
  /** Summarised as far as it goes, and still too long. */
  | { kind: 'too-long'; window: number; by: string }
  /** No model can write the summary, or it failed. */
  | { kind: 'no-summary'; window: number }
  /**
   * The fixed part alone - the agent's instructions, tools, skills, notes - does not fit the
   * window: nothing is "too long" and there is nothing to summarise (an EMPTY chat says this
   * too). `tokens` is that fixed part.
   */
  | { kind: 'overhead'; window: number; tokens: number }

/** The summary in place of the first `covered` messages of a session's transcript. */
interface View {
  summary: StoredMessage
  covered: number
  /** The window it was made for. */
  window: number
}

/**
 * The core's memory with a fitted view per session: `load` gives the summary and what came after
 * it while a view is set; `append` always goes to the whole transcript underneath. The core's own
 * compaction (`replace`) rewrites the transcript as before (and the view goes).
 */
export class FittingStore implements ContextStore {
  readonly dbName?: string
  readonly inner: ContextStore
  private readonly views = new Map<string, View>()
  constructor(inner: ContextStore) {
    this.inner = inner
    this.dbName = inner.dbName
  }
  /** The whole transcript, whatever view is set. */
  full(sessionId: string): Promise<StoredMessage[]> {
    return this.inner.load(sessionId)
  }
  view(sessionId: string): View | undefined {
    return this.views.get(sessionId)
  }
  setView(sessionId: string, view: View | undefined): void {
    if (view) this.views.set(sessionId, view)
    else this.views.delete(sessionId)
  }
  async load(sessionId: string): Promise<StoredMessage[]> {
    const all = await this.inner.load(sessionId)
    const view = this.views.get(sessionId)
    if (!view || all.length < view.covered) return all
    return [view.summary, ...all.slice(view.covered)]
  }
  // Nothing is written by a tab whose data was deleted or replaced: a run that did not stop when
  // told would make the database again, or write into the restored one.
  async append(sessionId: string, message: StoredMessage): Promise<void> {
    if (isFrozen()) return
    await this.inner.append(sessionId, message)
  }
  async replace(sessionId: string, messages: StoredMessage[]): Promise<void> {
    this.views.delete(sessionId)
    if (isFrozen()) return
    await this.inner.replace(sessionId, messages)
  }
  async clear(sessionId: string): Promise<void> {
    this.views.delete(sessionId)
    await this.inner.clear(sessionId)
  }
}

/** The most recent messages kept as they are: as many as fit half the room (at most 6). */
const keptRecent = (messages: readonly StoredMessage[], room: number): number => {
  for (const keep of [6, 4, 2]) {
    if (messages.length <= keep) continue
    if (estimateMessagesTokens(messages.slice(-keep)) <= room / 2) return keep
  }
  return 0
}

/**
 * Fit a session's conversation to a run's window, before the run: nothing when the window is
 * unknown or the conversation fits (a view made for a smaller window is dropped then - the whole
 * transcript is back), else a summary on `pickSummariser`'s model as a view. Never throws: a
 * failed summary is said (`no-summary`) and the run goes on with the core's own compaction.
 */
export const fitHistory = async (input: {
  store: FittingStore
  sessionId: string
  window: number | undefined
  overhead: number
  previous: Summariser | undefined
  others: readonly Summariser[]
  signal?: AbortSignal
  /** A bound on the summary's call. */
  timeoutMs?: number
  compress?: typeof compressHistory
  /** The share of the window a conversation may fill (`thresholdRatio`; default the core's). */
  ratio?: number
  /** The model the person chose to summarise (Advanced). */
  chosen?: Summariser
}): Promise<FitOutcome> => {
  const { store, sessionId, window } = input
  const ratio = input.ratio ?? THRESHOLD_RATIO
  const fits = (tokens: number) => historyFits(tokens, window!, input.overhead, ratio)
  if (window === undefined) {
    store.setView(sessionId, undefined)
    return { kind: 'none' }
  }
  // The instructions and tools alone leave no room: whatever the conversation, no summary helps.
  if (historyRoom(window, input.overhead, ratio) <= 0) {
    store.setView(sessionId, undefined)
    return { kind: 'overhead', window, tokens: input.overhead }
  }
  const all = await store.full(sessionId)
  const tokens = estimateMessagesTokens(all)
  if (fits(tokens)) {
    store.setView(sessionId, undefined)
    return { kind: 'none' }
  }
  const room = historyRoom(window, input.overhead, ratio)
  // A view made for this window or a smaller one still serves, when it fits.
  const held = store.view(sessionId)
  if (held && held.window <= window && all.length >= held.covered) {
    const viewed = [held.summary, ...all.slice(held.covered)]
    if (fits(estimateMessagesTokens(viewed))) return { kind: 'none' }
  }
  const by = pickSummariser(tokens, window, input.previous, input.others, ratio, input.chosen)
  if (!by) return { kind: 'no-summary', window }
  const keep = keptRecent(all, room)
  const compress = input.compress ?? compressHistory
  const model = await by.model().catch(() => undefined)
  if (!model) return { kind: 'no-summary', window }
  const compacted = await compress(all, model, {
    force: true,
    keepRecent: keep,
    // The summariser reads what its own window holds (the newest part, when not all of it).
    maxInputTokens: Math.floor(by.window * 0.6),
    // Not a cap for a summariser that reasons: its thoughts would leave no summary.
    defaultMaxTokens: Math.max(MIN_SUMMARY_TOKENS, Math.min(1500, Math.floor(room / 3))),
    ...(input.signal ? { abortSignal: input.signal } : {}),
    ...(input.timeoutMs ? { timeoutMs: input.timeoutMs } : {}),
  }).catch(() => all)
  if (compacted === all || compacted.length === 0 || compacted[0]?.role !== 'system')
    return { kind: 'no-summary', window }
  store.setView(sessionId, { summary: compacted[0], covered: all.length - keep, window })
  return fits(estimateMessagesTokens(compacted))
    ? { kind: 'compacted', window, by: by.label }
    : { kind: 'too-long', window, by: by.label }
}
