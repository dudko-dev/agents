import type { SiteRun } from './site-consent.js'
import type { ModelRunContext } from '../model-run.js'

/**
 * What a run takes from the run that started it - a helper, a subagent tool's child. Handed over
 * with a helper's seed or with a child's run options, never a field of any public type.
 */
export interface RunCaller {
  /** The session of the run the HOST started: what this run's tools are told. */
  sessionId?: string
  /**
   * Stop the caller's step limit, and every limit above it, while a tool call of this run waits
   * behind another run's (`ToolRunContext.holdForTurn`). Returns what starts them again.
   */
  holdForTurn?: () => () => void
  /**
   * Which of the runs the host started this is: one object for the run and everything under it.
   * What a connection that takes one call at a time tells runs apart by.
   */
  runKey?: object
  /** That run's one count of the questions MCP servers asked the user (`elicitation.maxPerRun`). */
  elicitations?: { count: number }
  /** That run's answers about sites (`egress.ask`): a "No" holds for everything under it. */
  sites?: SiteRun
  /** That run, for what this run's calls say of theirs (`modelRunContextOf`). */
  root?: Pick<ModelRunContext, 'rootRunId' | 'sessionId'>
}

const callers = new WeakMap<object, RunCaller>()

/** Internal: run `options` as a run `caller` started. */
export const withCaller = <T extends object>(options: T, caller: RunCaller): T => {
  callers.set(options, caller)
  return options
}

/** Internal: the caller of a run, when it has one. */
export const callerOf = (options: object): RunCaller | undefined => callers.get(options)
