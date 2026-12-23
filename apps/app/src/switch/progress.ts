// How far a move is, from where it is among the stores it moves: a move that goes on starts where
// it was.
import { STEPS, type MoveProgress } from '@dudko.dev/agent-store-indexeddb/move'

/** 0 to 1. */
export const moveFraction = ({ store, done, total }: MoveProgress): number => {
  const at = Math.max(
    0,
    STEPS.findIndex((step) => step.name === store),
  )
  return Math.min(1, (at + (total > 0 ? Math.min(1, done / total) : 1)) / STEPS.length)
}
