import type { PersonTurn } from './approval.ts'
import { runContext } from './context.ts'
import { DEFAULT_SESSION_ID } from './context-store.ts'
import { isMcpSkillName } from './mcp-skills.ts'

/** Text the person did not write is about to reach the model of this run. */
export const readForeign = (): void => {
  const state = runContext.getStore()?.state
  if (state?.turn) state.turn.foreign = true
}

/** The turn of the call being made. Outside a run, and in a helper's, nobody has said anything. */
export const personTurn = (): PersonTurn => {
  const state = runContext.getStore()?.state
  const turn = state?.turn
  if (!state || !turn) return { chat: DEFAULT_SESSION_ID, foreign: true }
  const { words, ...rest } = turn
  return {
    ...rest,
    ...(words !== undefined && !state.spawn?.parent ? { words } : {}),
    // A server's skill the run acts on is text of others too.
    foreign: turn.foreign || state.activeSkills.some(isMcpSkillName),
  }
}
