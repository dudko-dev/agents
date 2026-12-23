// The one-time move of the old React app's data (nine IndexedDB databases and a few localStorage
// keys) into the new store. See `engine.ts` for how it runs and `plan.ts` for where each store goes.
//
// Not exported from the package's main entry: a host that does not move anything does not carry it
// (`@dudko.dev/agent-store-indexeddb/move`).
export { MOVE_LOCK, MOVE_LOOKS, moveFromIdb } from './engine.ts'
export type { MoveHooks, MoveOptions, MoveProgress } from './engine.ts'
export { LOCAL_DATABASE, NEVER_READ, OLD_DATABASES, PREVIOUS_VERSIONS, STEPS } from './plan.ts'
export { OLD_SCHEMAS, type OldStoreShape } from './schemas.ts'
export {
  MoveIncomplete,
  MoveMismatch,
  MoveUnavailable,
  MoveUnsettled,
  UNREADABLE_LISTED,
  reconciled,
  reportNotes,
  reportOk,
  unreadableOf,
  type MoveReport,
  type RowCount,
  type StoreReport,
  type UnreadableKey,
} from './report.ts'
export { MoveDetached, MoveHalfMade, isHalfMade, raiseOldDatabases } from './source.ts'
export {
  addFromIdb,
  type AddOptions,
  type AddReport,
  type AddSeen,
  type AddedRecord,
} from './add.ts'
export { findLacking, restoreLacking } from './recover.ts'
export type { Lacking, RecoverOptions, Restored } from './recover.ts'
export { MoveNoRoom, checkRoom, measureOldData, sizeOf } from './room.ts'
export type { NoRoomReason, StorageEstimateLike } from './room.ts'
export {
  MOVE_NAME,
  isMoveComplete,
  markMoveComplete,
  readCompleted,
  readVerified,
} from './state.ts'
export type { Verified } from './state.ts'
export type { ParseSkill } from './handlers.ts'
