// The thinking (reasoning effort) a person picks for the NEXT run, as the controllers keep it:
// `'auto'` sends nothing (the agent's config decides), `'off'` turns thinking off for the run (the
// core's `'none'`), `'low'` / `'medium'` / `'high'` ask for that effort. A local agent gets it as
// the core's `RunOptions.thinking`; an agent on a server as the message's `thinking`
// (agent-protocol). `'xhigh'` / `'max'` are what the AI SDK's portable `reasoning` calls them; a
// model that lacks one gets the nearest level its provider package knows it has (a warning, not an
// error), or - for a model the package does not know - the level as it is, which the provider may
// refuse: offer a model only its own levels (`thinkingLevels`). Pure: no clock, no I/O.

/** A thinking level a chat offers. */
export type ThinkingChoice = 'auto' | 'off' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

/** What a run is given for a choice: the core's level, or nothing (`'auto'`). */
export type ThinkingRunLevel = 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

/** Every level, in the order a menu shows them - and the default `thinkingLevels`. */
export const THINKING_CHOICES: readonly ThinkingChoice[] = Object.freeze([
  'auto',
  'off',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
])

/** Whether `value` is one of {@link THINKING_CHOICES}. */
export const isThinkingChoice = (value: unknown): value is ThinkingChoice =>
  typeof value === 'string' && (THINKING_CHOICES as readonly string[]).includes(value)

/**
 * The levels a chat offers: the host's list (`thinkingLevels`) in the order of
 * {@link THINKING_CHOICES}, each once, unknown entries left out; none given (or none left) = all.
 */
export const thinkingLevelsOf = (levels?: readonly unknown[]): ThinkingChoice[] => {
  const wanted = new Set((levels ?? []).filter(isThinkingChoice))
  const offered = THINKING_CHOICES.filter((c) => wanted.has(c))
  return offered.length > 0 ? offered : [...THINKING_CHOICES]
}

/**
 * Whether two `thinkingLevels` values offer the same levels (after {@link thinkingLevelsOf}): what
 * a binding compares before it calls `setThinkingLevels` for a new value of its option.
 */
export const sameThinkingLevels = (a?: readonly unknown[], b?: readonly unknown[]): boolean => {
  if (a === b) return true
  const x = thinkingLevelsOf(a)
  const y = thinkingLevelsOf(b)
  return x.length === y.length && x.every((l, i) => l === y[i])
}

/**
 * The level a chat starts with: the host's `thinking` when it is offered; else `'auto'` when that
 * is offered; else the first offered level.
 */
export const initialThinkingOf = (
  thinking: unknown,
  levels: readonly ThinkingChoice[],
): ThinkingChoice => {
  if (isThinkingChoice(thinking) && levels.includes(thinking)) return thinking
  if (thinking === undefined && levels.includes('auto')) return 'auto'
  return levels.includes('auto') ? 'auto' : (levels[0] ?? 'auto')
}

/** What a run is given for `choice`: `undefined` for `'auto'` (send nothing), `'none'` for `'off'`. */
export const thinkingRunLevelOf = (choice: ThinkingChoice): ThinkingRunLevel | undefined =>
  choice === 'auto' ? undefined : choice === 'off' ? 'none' : choice

/**
 * The thinking part of a controller: the level the person picked and the levels offered. `set`
 * refuses (false) a level that is not offered; `offer` takes new levels (`setThinkingLevels`, a new
 * `thinkingLevels` option) and falls back to the initial rule - `'auto'` when offered, else the
 * first level - when the current one is no longer among them. `changed` is called after a change.
 */
export const createThinkingChoice = (
  initial: { thinking?: unknown; thinkingLevels?: readonly unknown[] },
  changed: () => void,
) => {
  let levels = thinkingLevelsOf(initial.thinkingLevels)
  let current = initialThinkingOf(initial.thinking, levels)
  return {
    get current(): ThinkingChoice {
      return current
    },
    get levels(): ThinkingChoice[] {
      return levels
    },
    /** What the next run is given (`undefined`: nothing). */
    runLevel: (): ThinkingRunLevel | undefined => thinkingRunLevelOf(current),
    set: (next: unknown): boolean => {
      if (!isThinkingChoice(next) || !levels.includes(next)) return false
      if (next !== current) {
        current = next
        changed()
      }
      return true
    },
    offer: (next: { thinking?: unknown; thinkingLevels?: readonly unknown[] }): void => {
      const offered = thinkingLevelsOf(next.thinkingLevels)
      const before = current
      const same = offered.length === levels.length && offered.every((l, i) => l === levels[i])
      levels = same ? levels : offered
      if (!levels.includes(current)) current = initialThinkingOf(next.thinking, levels)
      if (!same || before !== current) changed()
    },
  }
}
