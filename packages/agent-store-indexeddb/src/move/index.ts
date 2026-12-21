// The one-time move of the old React app's data (nine IndexedDB databases and a few localStorage
// keys) into the new store. See `engine.ts` for how it runs and `plan.ts` for where each store goes.
//
// Not exported from the package's main entry: a host that does not move anything does not carry it
// (`@dudko.dev/agent-store-indexeddb/move`).
export { MOVE_LOCK, moveFromIdb } from './engine.ts'
export type { MoveHooks, MoveOptions, MoveProgress } from './engine.ts'
export { LOCAL_DATABASE, NEVER_READ, OLD_DATABASES, PREVIOUS_VERSIONS, STEPS } from './plan.ts'
export {
  MoveMismatch,
  MoveUnavailable,
  reconciled,
  reportNotes,
  reportOk,
  type MoveReport,
  type RowCount,
  type StoreReport,
} from './report.ts'
export { MoveDetached } from './source.ts'
export { MOVE_NAME, isMoveComplete, markMoveComplete, readCompleted } from './state.ts'
export type { ParseSkill } from './handlers.ts'
