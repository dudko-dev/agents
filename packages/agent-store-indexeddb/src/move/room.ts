// Room for the move: the new store is a COPY of the old data - for the length of the move (and the
// releases after it) the data is there twice - so a device that has no room for it must be found out
// BEFORE anything is changed, not when a write fails half way.
//
// Before the old databases are bumped (the step that shuts the previous release out and cannot be
// undone), `checkRoom` measures what the move will read - the old stores of `plan.ts`, with the keys
// of the vault left alone as everywhere - and asks the browser (`navigator.storage.estimate()`) what
// is free. At least twice the measured size must be: the copy, and as much again for what a move
// keeps beside it (its places and snapshots, the blobs' parts, the indexes of the ports). Anything
// less is a refusal and the bump does not happen:
//
// - `noRoom`: the estimate was there and the room is not;
// - `noEstimate`: the browser has no estimate (or cannot give one), and "cannot tell" is never
//   "there is room".
//
// Both leave the old data - and the previous release - exactly as they were. Nothing is measured
// when there is nothing to move (no old record: a fresh install is never held up by this).
//
// A RESUMED move asks for twice what is still to move, not twice the whole: the copy already made
// is part of `usage` (it takes its room), and wanting the whole again on top would refuse a move
// that has little left to write for ever. The steps saved as done are not counted; a step half done
// counts whole (`engine.ts` says which are which). If even that is refused and the host gave
// `discard`, the incomplete copy is removed and the room is estimated once more against the whole.
//
// A move can still run out of room after this (the estimate is an estimate): see `engine.ts`
// (`MoveNoRoom` with `ranOut`).
import { STEPS, type Step } from './plan.ts'
import { place } from './state.ts'
import { weightOf, type Weights } from './work.ts'

/** What `navigator.storage.estimate()` answers (the parts the check reads). */
export interface StorageEstimateLike {
  usage?: number
  quota?: number
}

/** Why a move did not run (or stopped) for lack of room. */
export type NoRoomReason = 'noRoom' | 'noEstimate' | 'ranOut'

/**
 * The move did not start, or stopped, for lack of room. Before the bump (`noRoom`, `noEstimate`)
 * nothing was touched. `ranOut` is a write that failed for lack of space while moving: `discarded`
 * says whether the partial new store was removed (`discard` was given), and so its space returned;
 * without it what was moved stays and the move is resumable.
 */
export class MoveNoRoom extends Error {
  readonly reason: NoRoomReason
  /** Bytes the old stores hold, as measured (an estimate: see `sizeOf`). */
  readonly measured: number
  /** Bytes the check wanted free (twice `measured`), and the bytes the browser said were. */
  readonly needed: number | null
  readonly free: number | null
  /**
   * The partial new store was removed (`discard` was given and finished): for `ranOut` because the
   * write that ran out of room left it half made; for `noRoom` because a resumed move was refused
   * with a copy in the way, and was then refused again without it.
   */
  readonly discarded: boolean

  constructor(
    reason: NoRoomReason,
    o: { measured: number; needed?: number; free?: number; discarded?: boolean; cause?: unknown },
  ) {
    const mb = (n: number): string => `${(n / 1_048_576).toFixed(1)} MB`
    super(
      reason === 'noRoom'
        ? `there is not enough room to move the data: ${mb(o.needed ?? 0)} wanted free, ${mb(o.free ?? 0)} is${o.discarded ? '; what was moved before is removed' : ''}`
        : reason === 'noEstimate'
          ? 'the browser cannot say how much room is left: the data is not moved'
          : o.discarded
            ? 'the device ran out of room while the data was moved; what was moved is removed'
            : 'the device ran out of room while the data was moved',
      o.cause === undefined ? undefined : { cause: o.cause },
    )
    this.name = 'MoveNoRoom'
    this.reason = reason
    this.measured = o.measured
    this.needed = o.needed ?? null
    this.free = o.free ?? null
    this.discarded = o.discarded ?? false
  }
}

// V8 keeps a string of Latin-1 one byte a character, any other two. (A pattern, not a loop over
// the characters: a file's text is millions of them, and the engine knows which kind it holds.)
const WIDE = /[^\u0000-\u00ff]/
const stringBytes = (s: string): number => (WIDE.test(s) ? s.length * 2 : s.length)

/**
 * About how many bytes `v` takes in the database: a `Blob` its size, binary data its length, a
 * string its characters, a number eight, and an object the sum of its keys and values. An estimate
 * - it only has to be the right order of magnitude, and never far below.
 */
export const sizeOf = (v: unknown, seen: WeakSet<object> = new WeakSet()): number => {
  switch (typeof v) {
    case 'string':
      return stringBytes(v)
    case 'number':
    case 'bigint':
      return 8
    case 'boolean':
      return 1
    case 'object':
      break
    default:
      return 0
  }
  if (v === null) return 0
  if (typeof Blob !== 'undefined' && v instanceof Blob) return v.size
  if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) return v.byteLength
  if (v instanceof Date) return 8
  if (seen.has(v)) return 0
  seen.add(v)
  let total = 0
  if (v instanceof Map) {
    for (const [k, x] of v) total += sizeOf(k, seen) + sizeOf(x, seen)
  } else if (v instanceof Set || Array.isArray(v)) {
    for (const x of v) total += sizeOf(x, seen)
  } else {
    for (const [k, x] of Object.entries(v)) total += stringBytes(k) + sizeOf(x, seen)
  }
  return total
}

/** The database `name` as it is - never made, never upgraded - or null when there is none. */
const openAsItIs = (name: string): Promise<IDBDatabase | null> =>
  new Promise((resolve, reject) => {
    const r = indexedDB.open(name)
    // There was none: not made by this (the upgrade's own transaction is aborted).
    r.onupgradeneeded = () => r.transaction?.abort()
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => (r.error?.name === 'AbortError' ? resolve(null) : reject(r.error))
  })

/**
 * The bytes the values of `store` take, read with one cursor (no record is held). Each record's
 * weight in the move is noted in `weights`, under `step`.
 */
const measureStore = (
  db: IDBDatabase,
  store: string,
  step: string,
  weights?: Weights,
): Promise<number> =>
  new Promise((resolve, reject) => {
    const records = new Map<string, number>()
    weights?.set(step, records)
    let total = 0
    const t = db.transaction(store, 'readonly')
    const req = t.objectStore(store).openCursor()
    req.onsuccess = () => {
      const cursor = req.result
      if (cursor === null) return
      const bytes = sizeOf(cursor.value) + sizeOf(cursor.key)
      total += bytes
      if (weights) records.set(place(cursor.primaryKey), weightOf(step, cursor.value, bytes))
      cursor.continue()
    }
    t.oncomplete = () => resolve(total)
    t.onerror = () => reject(t.error)
    t.onabort = () => reject(t.error ?? new Error('aborted'))
  })

/**
 * How many bytes the old stores the move reads hold. Opens each database as it is (never at a
 * version of its own: nothing is upgraded or made), and only the stores `STEPS` name.
 */
export const measureOldData = async (
  steps: readonly Step[] = STEPS,
  weights?: Weights,
): Promise<number> => {
  const wanted = new Map<string, Set<string>>()
  for (const step of steps) {
    if (step.database === 'localStorage') continue
    const stores = wanted.get(step.database) ?? new Set<string>()
    stores.add(step.store)
    // The index's model is read with its vectors (`plan.ts`).
    if (step.database === 'agent-app-knowledge') stores.add('meta')
    wanted.set(step.database, stores)
  }
  let total = 0
  for (const [name, stores] of wanted) {
    const db = await openAsItIs(name)
    if (db === null) continue
    try {
      for (const store of stores) {
        if (db.objectStoreNames.contains(store)) {
          total += await measureStore(db, store, `${name}.${store}`, weights)
        }
      }
    } finally {
      db.close()
    }
  }
  return total
}

export interface RoomOptions {
  /** `navigator.storage.estimate`: replaced in tests. */
  estimate?: () => Promise<StorageEstimateLike | undefined>
  /** The steps still to move (default: all). A resumed move leaves out the ones saved as done. */
  steps?: readonly Step[]
  /** Filled with each record's weight, for the progress of the move (`work.ts`). */
  weights?: Weights
}

/** What the browser says is free, or null when it cannot say. */
const freeRoom = async (estimate: RoomOptions['estimate']): Promise<number | null> => {
  try {
    const answer = estimate
      ? await estimate()
      : typeof navigator !== 'undefined' && typeof navigator.storage?.estimate === 'function'
        ? await navigator.storage.estimate()
        : undefined
    const { usage, quota } = answer ?? {}
    if (typeof usage !== 'number' || typeof quota !== 'number') return null
    if (!Number.isFinite(usage) || !Number.isFinite(quota) || quota <= 0) return null
    return Math.max(0, quota - usage)
  } catch {
    return null
  }
}

/**
 * Twice what the old stores still to move hold, free - or `MoveNoRoom`. Touches nothing. Answers
 * what it measured.
 */
export const checkRoom = async (o: RoomOptions = {}): Promise<number> => {
  const measured = await measureOldData(o.steps, o.weights)
  // Nothing to move: nothing to fit.
  if (measured === 0) return 0
  const needed = 2 * measured
  const free = await freeRoom(o.estimate)
  if (free === null) throw new MoveNoRoom('noEstimate', { measured, needed })
  if (free < needed) throw new MoveNoRoom('noRoom', { measured, needed, free })
  return measured
}

/** A write the browser refused for lack of space (the backend's or the browser's own words). */
export const isOutOfRoom = (e: unknown): boolean => {
  const o = e as { code?: unknown; name?: unknown } | null | undefined
  return o?.code === 'quota_exceeded' || o?.name === 'QuotaExceededError'
}
