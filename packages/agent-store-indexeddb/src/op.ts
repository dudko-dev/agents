// What an operation of the engine is, and the few helpers every group of operations shares. Apart
// from core.ts so that the groups (ops-*.ts) and the engine do not import each other's values.
import type { StoreCore, Tx } from './core.ts'
import type { Row } from './tables.ts'

/** The arguments of a call: the validator has checked them against the contract. */
export type Args = Record<string, any>

/** An operation: the object stores its transaction covers, and what it does in it. */
export interface Op {
  readonly stores: readonly string[]
  readonly write: boolean
  /** A delete: refused for lack of room, it is made again removing only (full.ts). */
  readonly frees?: boolean
  readonly run: (tx: Tx, a: Args, owner: string) => Promise<unknown>
}

/** A group of operations: the reads and the writes, each with the object stores it covers. */
export type OpGroup = (c: StoreCore) => Record<string, Op>

/** A read: a `readonly` transaction over `stores`. */
export const readOp = (stores: string[], run: Op['run']): Op => ({ stores, write: false, run })

/** A write: a `readwrite` transaction over `stores` (and `meta`, `owner_state`: see `call`). */
export const writeOp = (stores: string[], run: Op['run']): Op => ({ stores, write: true, run })

/** A delete, or the scrub of earlier ones: a write that has to go through on a full store. */
export const deleteOp = (stores: string[], run: Op['run']): Op => ({
  stores,
  write: true,
  frees: true,
  run,
})

/** A JSON number argument as an integer (a whole number the schema has checked). */
export const asInt = (v: unknown): number => Math.trunc(v as number)

/** The value of a JSON column's text. */
export const dec = (text: unknown): unknown => (text == null ? null : JSON.parse(text as string))

/** The text of a value for a JSON column. */
export const enc = (v: unknown): string => JSON.stringify(v)

/**
 * The lengths of the parts of a complete blob (the commit's manifest), or null if the row has none
 * that can be read.
 */
export const lensOf = (b: Row): number[] | null => {
  const text = b._lens
  if (typeof text !== 'string') return null
  try {
    const v: unknown = JSON.parse(text)
    if (!Array.isArray(v)) return null
    return v.map((n) => Math.trunc(n as number))
  } catch {
    return null
  }
}

/** Whether the manifest of a complete blob is what its row says: the parts add up to the size. */
export const intactBlob = (b: Row): boolean => {
  const lens = lensOf(b)
  if (lens === null) return false
  let total = 0
  for (const n of lens) total += n
  return total === b.size
}
