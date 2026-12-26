import { ContextWindowExceededError } from './context-window.js'

/**
 * What ended a run, read from its error - the `Error` the core threw, or the text a run's `error`
 * event and `RunResult.final` carry (a chat keeps only that text): the core's OWN failures that a
 * host may want to say in its own words and language. Undefined for anything else (a provider's
 * error, a tool's, a stop).
 *
 * - `context-window`: the prompt did not fit the model's window (`ContextWindowExceededError`;
 *   `model` is the model's label, the sizes are there when the provider said them).
 * - `no-plan`: the planner wrote nothing that could be read as a plan - no text at all (`cut`
 *   false), or text the output cap cut off (`cut` true; `capTokens` / `windowTokens` when the cap
 *   was the default share of the window, `capTokens` alone when the host set it).
 * - `no-answer`: the answering stage wrote nothing (`cut` as above).
 *
 * The texts are the core's own sentences (never a provider's), so reading them back is safe; the
 * producers and this reader are tested together (`tests/run-errors.test.ts`).
 */
export type RunErrorInfo =
  | { kind: 'context-window'; model?: string; promptTokens?: number; windowTokens?: number }
  | { kind: 'no-plan' | 'no-answer'; cut: boolean; capTokens?: number; windowTokens?: number }

// `ContextWindowExceededError`'s message (context-window.ts).
const CONTEXT_RE =
  /The conversation no longer fits the context window of "([^"]*)"(?: \((\d+) tokens; the window is (\d+)\))?\./
// `outputCapNotice` (config.ts): the default cap (a share of the window), or the host's.
const CAP_DEFAULT_RE =
  /^\[(planner|synthesizer|executor)\] the model's output was cut off at (\d+) tokens, the default cap for this stage \(a share of the (\d+)-token window\)/
const CAP_THINK_RE =
  /^\[(planner|synthesizer|executor)\] the model's output was cut off at (\d+) tokens, the cap for a stage that thinks/
const CAP_SET_RE =
  /^\[(planner|synthesizer|executor)\] the model's output was cut off at limits\.perCall\.\w+ \((\d+) tokens\)/
// planner.ts / synthesizer.ts / runner.ts: cut off with no cap of the core's, or no text at all.
const CUT_RE = /^\[(planner|synthesizer|executor)\] the model's output was cut off/
const EMPTY_RE = /^\[(planner|synthesizer|executor)\] the model returned no (?:text|answer)/

const kindOf = (stage: string): 'no-plan' | 'no-answer' =>
  stage === 'planner' ? 'no-plan' : 'no-answer'

export const runErrorOf = (err: unknown): RunErrorInfo | undefined => {
  if (err instanceof ContextWindowExceededError) {
    const label = CONTEXT_RE.exec(err.message)?.[1]
    return {
      kind: 'context-window',
      ...(label ? { model: label } : {}),
      ...(err.promptTokens ? { promptTokens: err.promptTokens } : {}),
      ...(err.contextWindowTokens ? { windowTokens: err.contextWindowTokens } : {}),
    }
  }
  const raw = typeof err === 'string' ? err : err instanceof Error ? err.message : ''
  // A chat shows a failed run as "Error: <the run's error>".
  const text = raw.replace(/^Error: /, '').trim()
  const context = CONTEXT_RE.exec(text)
  if (context) {
    return {
      kind: 'context-window',
      ...(context[1] ? { model: context[1] } : {}),
      ...(context[2] ? { promptTokens: Number(context[2]) } : {}),
      ...(context[3] ? { windowTokens: Number(context[3]) } : {}),
    }
  }
  const byDefault = CAP_DEFAULT_RE.exec(text)
  if (byDefault)
    return {
      kind: kindOf(byDefault[1]),
      cut: true,
      capTokens: Number(byDefault[2]),
      windowTokens: Number(byDefault[3]),
    }
  const byThinking = CAP_THINK_RE.exec(text)
  if (byThinking)
    return { kind: kindOf(byThinking[1]), cut: true, capTokens: Number(byThinking[2]) }
  const bySetting = CAP_SET_RE.exec(text)
  if (bySetting) return { kind: kindOf(bySetting[1]), cut: true, capTokens: Number(bySetting[2]) }
  const cut = CUT_RE.exec(text)
  if (cut) return { kind: kindOf(cut[1]), cut: true }
  const empty = EMPTY_RE.exec(text)
  if (empty) return { kind: kindOf(empty[1]), cut: false }
  return undefined
}
