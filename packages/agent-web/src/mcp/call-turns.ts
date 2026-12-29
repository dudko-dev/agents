/**
 * Whose call has the turn on a connection that takes one call at a time (the 2025 revisions with
 * elicitation on: the queue is `elicitation.ts`'s, this only watches it), and the clocks of the
 * calls that wait behind ANOTHER run's. Such a wait is as long as the other call, which may be
 * waiting for a person in a chat the waiting run's user does not see.
 *
 * Apart from `elicitation.ts`, which is the Node package's file byte for byte.
 */
export interface McpCallTurns {
  /**
   * Make one call that waits its turn. `run` is what tells runs apart (none: a call of no run);
   * `holdForTurn` stops the caller's clocks; `call` is given `taken`, to call when its request is
   * sent - the turn is its own from then.
   */
  follow<T>(
    run: object | undefined,
    holdForTurn: (() => () => void) | undefined,
    call: (taken: () => void) => Promise<T>,
  ): Promise<T>
}

const createCallTurns = (): McpCallTurns => {
  let holder: { run: object | undefined } | undefined
  /** The calls waiting for their turn, told when it changes hands. */
  const waiting = new Set<() => void>()
  return {
    async follow(run, holdForTurn, call) {
      let resume: (() => void) | undefined
      // Behind a call of its own run, or of none, its clocks run as ever.
      const watch = (): void => {
        if (holder?.run !== undefined && holder.run !== run) resume ??= holdForTurn?.()
        else {
          resume?.()
          resume = undefined
        }
      }
      const stopWaiting = (): void => {
        waiting.delete(watch)
        resume?.()
        resume = undefined
      }
      let mine: typeof holder
      waiting.add(watch)
      watch()
      try {
        return await call(() => {
          stopWaiting()
          mine = holder = { run }
          for (const other of waiting) other()
        })
      } finally {
        stopWaiting()
        // The next call may have taken the turn already.
        if (mine && holder === mine) holder = undefined
      }
    },
  }
}

const sessions = new WeakMap<object, McpCallTurns>()

/** The turns of one server's session. */
export const mcpCallTurnsOf = (session: object): McpCallTurns => {
  let own = sessions.get(session)
  if (!own) sessions.set(session, (own = createCallTurns()))
  return own
}
