// What a move tells its host: per old store, how many records it had, where each went, and whether
// the new store reads back what the old one held.

/** How one old store ended up. */
export type StoreOutcome =
  /** Moved (now, or finished now after an earlier run was cut short) and checked. */
  | 'migrated'
  /** An earlier run finished this store: nothing was done. */
  | 'alreadyDone'

/**
 * The rows of one port (a `kv` or `files` namespace is a port of its own here) the old store's
 * records should have made, and the rows the new store lists there - counted apart from what the
 * records read back as, so a row that is missing shows.
 */
export interface RowCount {
  /** The rows the old store's records make. */
  expected: number
  /** Of those, the rows the port lists. */
  found: number
  /** The rows the port lists that the records do not make: the app's own. Told, never touched. */
  others: number
}

/** A record whose bytes could not be read: its key (as text) and the error the browser gave. */
export interface UnreadableKey {
  key: string
  error: string
}

/** How many unreadable records a store's report lists (the count is always whole). */
export const UNREADABLE_LISTED = 100

/** One old store, as the move left it. */
export interface StoreReport {
  /** The step's name: `<database>.<store>`. */
  store: string
  outcome: StoreOutcome
  /** Records the old store holds. */
  records: number
  /** Records the ports hold as what they are (a chat as a chat, a file as a file). */
  migrated: number
  /** Records the ports have no place for, held whole in `kv` (`legacy.<store>`): nothing is dropped. */
  carried: number
  /** Records left in the old database only, each with a note (`notes`). */
  kept: number
  /**
   * Of `carried`: records with a `Blob` whose bytes the browser could not read (twice). Each is held
   * under `unreadable:<key>` with the error; none of them stops the move. The old database keeps
   * the record as it is.
   */
  unreadable: number
  /** Of `unreadable`: the records, by key and the error (at most `UNREADABLE_LISTED`; `unreadable` is the count). */
  unreadableKeys: UnreadableKey[]
  /** Records the check compared, as the old store holds them and as the new one reads them back. */
  sourceCount: number
  targetCount: number
  /** The hash of what the check compared on each side: equal when every record reads back as it was. */
  sourceHash: string
  targetHash: string
  /** Records the check found written wrong or not at all, and wrote again. */
  rewritten: number
  /** Rows an earlier run of this move wrote for a record the old database has lost since, removed. */
  removed: number
  /** The rows each port lists, against the rows the old store's records should have made. */
  rows: Record<string, RowCount>
  /** What the move did that a person would want told: a record carried or kept, an id made different. */
  notes: string[]
}

export const alreadyDone = (store: string, notes: string[] = []): StoreReport => ({
  store,
  outcome: 'alreadyDone',
  records: 0,
  migrated: 0,
  carried: 0,
  kept: 0,
  unreadable: 0,
  unreadableKeys: [],
  sourceCount: 0,
  targetCount: 0,
  sourceHash: '',
  targetHash: '',
  rewritten: 0,
  removed: 0,
  rows: {},
  notes,
})

/** Every record that was moved reads back equal. */
export const reconciled = (s: StoreReport): boolean =>
  s.outcome === 'alreadyDone' ||
  (s.sourceCount === s.targetCount &&
    s.sourceHash === s.targetHash &&
    s.sourceCount === s.migrated + s.carried &&
    Object.values(s.rows).every((r) => r.expected === r.found))

/** The whole move. */
export interface MoveReport {
  /** One entry per old store, in the order they were moved. */
  stores: StoreReport[]
  /** The move was complete before this call: the old data was not opened. */
  alreadyComplete: boolean
  /**
   * The incomplete copy of an earlier call was removed for room (`MoveOptions.discard`) and this
   * call moved everything again from nothing.
   */
  restarted: boolean
  /**
   * Records whose bytes the browser could not read, in every store, carried instead of moved
   * (`unreadable:<key>` in `legacy.<db>.<store>`) and still in the old database. **The host should
   * tell the person** (a recording that cannot be read is a recording lost when the old databases
   * are cleaned up): the move completes, and the old data is never opened again afterwards, so this
   * report - of the call that completed it - is where the list is; the carried rows stay in `kv`
   * for a later look. `total` is whole, `keys` lists at most `UNREADABLE_LISTED` for each store.
   */
  unreadable: { total: number; keys: { store: string; key: string; error: string }[] }
  /** Old databases that were not there and were made empty (the shut-out of the previous release). */
  createdDatabases: string[]
}

/** What a report says about the unreadable records of its stores. */
export const unreadableOf = (stores: readonly StoreReport[]): MoveReport['unreadable'] => ({
  total: stores.reduce((n, s) => n + s.unreadable, 0),
  keys: stores.flatMap((s) => s.unreadableKeys.map((k) => ({ store: s.store, ...k }))),
})

export const reportOk = (r: MoveReport): boolean => r.stores.every(reconciled)

/** Every note of every store, `store: note`. */
export const reportNotes = (r: MoveReport): string[] =>
  r.stores.flatMap((s) => s.notes.map((n) => `${s.store}: ${n}`))

/**
 * A store whose records do not read back as they were, after the move wrote them again once: the
 * store is NOT marked done (the next start checks it again), and the old data is untouched.
 */
export class MoveMismatch extends Error {
  readonly report: MoveReport
  constructor(report: MoveReport) {
    super(
      `the new store does not read back what the old one held:\n${report.stores
        .filter((s) => !reconciled(s))
        .map(
          (s) =>
            `${s.store}: ${s.sourceCount} vs ${s.targetCount} (${s.sourceHash} vs ${s.targetHash})`,
        )
        .join('\n')}`,
    )
    this.name = 'MoveMismatch'
    this.report = report
  }
}

/**
 * The old data was still being changed when the move gave up looking at it: every look found a
 * store that was not what had been moved a moment before (something of the previous release, or
 * a tab that is not shut out, writes to it). The move is NOT complete and writes no marker; what
 * it moved stands, the old data is untouched, and calling it again goes on.
 */
export class MoveUnsettled extends Error {
  readonly report: MoveReport
  /** The stores the last look found changed. */
  readonly changed: string[]
  constructor(report: MoveReport, changed: string[], looks: number) {
    super(
      `the old data kept changing: ${looks} looks, and the last still found "${changed.join('", "')}" ` +
        'changed since it was moved; the move is not complete',
    )
    this.name = 'MoveUnsettled'
    this.report = report
    this.changed = changed
  }
}

/**
 * The run ended because another move finished a store it was at, but the move as a whole is not
 * complete (no marker): `moveFromIdb` never answers as if it were. Call it again.
 */
export class MoveIncomplete extends Error {
  readonly report: MoveReport
  constructor(report: MoveReport) {
    super('the move is not complete: another move was at the same stores; call it again')
    this.name = 'MoveIncomplete'
    this.report = report
  }
}

/** The move cannot run here (no Web Locks): the app stays on the old data. */
export class MoveUnavailable extends Error {
  constructor(why: string) {
    super(why)
    this.name = 'MoveUnavailable'
  }
}
