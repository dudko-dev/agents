// What a start does, from what is on the device: a pure function, so every combination is a test
// (`tests/switch-decide.test.ts`). Nothing here opens, reads or writes anything.

/**
 * The note in `localStorage`: `moving` is written before the first old database is raised, `moved`
 * after the move's marker. "Delete everything" removes it with the app's other keys.
 */
export type Flag = 'none' | 'moving' | 'moved'

/** The databases of before the storage ports, as this start found them. */
export interface OldData {
  /** One of them is at the version a move raises it to. */
  raised: boolean
  /** One of them is at the version of the release before the move. */
  previous: boolean
  /** One of the stores the move reads has a record. */
  records: boolean
}

export interface Found {
  flag: Flag
  /** The new store: null when it will not open, else whether the move's marker is in it. */
  store: { marker: boolean } | null
  old: OldData
  /** A provider key in the vault, or the app's settings in `localStorage`. */
  left: boolean
}

export type Plan =
  /** The new store: the move is complete. */
  | 'new'
  /** Move (a new install moves nothing), or go on with a move that was cut short. */
  | 'move'
  /** The old data, as before: the new store will not open. */
  | 'old'
  /** The new store will not open and the old data is not what the person had last. */
  | 'error'
  /** The new store lost the data and an old copy is here: bring it back, or start empty. */
  | 'ask-copy'
  /** What was here is no longer on this device: restore a backup, or start empty. */
  | 'gone'
  /** Another version of the app deleted everything: delete the rest, or keep it. */
  | 'ask-wiped'

export const decide = ({ flag, store, old, left }: Found): Plan => {
  if (store === null) {
    // Never the old data after a move: it is stale there.
    if (flag === 'moved') return 'error'
    // `moving`: the move is not complete, so the old data is what the person has.
    if (flag === 'moving') return 'old'
    // No note, yet raised: a move was here and the note is gone - it may have completed.
    return old.raised ? 'error' : 'old'
  }
  if (store.marker) {
    // At the previous version after the move: something deleted them and made them anew.
    if (old.previous) return 'ask-wiped'
    // None at all, and nothing of the person's outside the new store either.
    if (!old.raised && flag === 'none' && !left) return 'ask-wiped'
    return 'new'
  }
  // The marker was here once (`moved`) and is not: the new store was deleted, cleared or evicted.
  if (flag === 'moved') return old.records ? 'ask-copy' : 'gone'
  // Raised and empty with no note: what was there is no longer. With `moving` it is a move of
  // nothing that was cut short.
  if (old.raised && !old.records && flag === 'none') return 'gone'
  return 'move'
}
