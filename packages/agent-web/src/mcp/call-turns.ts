/**
 * Whose call has the turn on a connection that takes one call at a time (the 2025 revisions with
 * elicitation on: the queue is `elicitation.ts`'s, this only watches it). A call that waits behind
 * ANOTHER run's has its clocks stopped and says so: such a wait is as long as the other call,
 * which may be waiting for a person in a chat the waiting run's user does not see.
 *
 * Apart from `elicitation.ts`, which is the Node package's file byte for byte.
 */
export interface McpTurnCaller {
  /** What tells runs apart: one object for a run and everything under it. None: a call of no run. */
  run?: object | undefined
  /** That run's session, told to the runs that wait for it. */
  sessionId?: string | undefined
  /** Stops the caller's clocks while it waits. Returns what starts them again. */
  holdForTurn?: (() => () => void) | undefined
  /**
   * A wait behind another run's call began (`id` names this wait; `holderSessionId` is that run's
   * session, none for a call of no run). Returns what says it is over.
   */
  waiting?: ((id: string, holderSessionId: string | undefined) => () => void) | undefined
}

export interface McpCallTurns {
  /**
   * Make one call that waits its turn: `call` is given `taken`, to call when its request is
   * sent - the turn is its own from then.
   */
  follow<T>(caller: McpTurnCaller, call: (taken: () => void) => Promise<T>): Promise<T>
}

/** Waits said so far: each one's id, unlike every other on any connection. */
let waits = 0

const createCallTurns = (): McpCallTurns => {
  let holder: { run: object; sessionId: string | undefined } | undefined
  /** The calls waiting for their turn, told when it changes hands. */
  const waiting = new Set<() => void>()
  return {
    async follow(caller, call) {
      // A call of no run (an MCP App's) is nobody else's: to every other it is another run's.
      const run = caller.run ?? {}
      let resume: (() => void) | undefined
      /** The run this call is said to wait for. */
      let behind: { run: object; over: (() => void) | undefined } | undefined
      const end = (): void => {
        behind?.over?.()
        behind = undefined
        resume?.()
        resume = undefined
      }
      // Behind a call of its own run its clocks run as ever.
      const watch = (): void => {
        if (!holder || holder.run === run) return end()
        resume ??= caller.holdForTurn?.()
        if (behind?.run === holder.run) return
        behind?.over?.()
        waits += 1
        behind = {
          run: holder.run,
          over: caller.waiting?.(`mcp-wait-${waits}`, holder.sessionId),
        }
      }
      const stopWaiting = (): void => {
        waiting.delete(watch)
        end()
      }
      let mine: typeof holder
      waiting.add(watch)
      watch()
      try {
        return await call(() => {
          stopWaiting()
          mine = holder = { run, sessionId: caller.sessionId }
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
