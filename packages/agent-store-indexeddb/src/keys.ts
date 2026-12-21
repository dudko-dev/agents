// The keys of IndexedDB: a key is an array of parts, and a string part is remapped (see order.ts)
// so that IndexedDB's order is the contract's.
import { ck } from './order.ts'

export { ck, prefixUpperBound } from './order.ts'

/**
 * Above every string and number: the upper end of "every key that starts with these parts". An
 * array sorts after numbers and strings in IndexedDB, and `keyPart` makes this one an empty array
 * (no key of this package has an array for a part).
 */
export const top = Symbol('top')
export type Top = typeof top

/** A part of a key as the code gives it: a string (remapped later), a number, or `top`. */
export type KeyPart = string | number | Top

/** The key part for a value of a key: a string is remapped, a number is as it is. */
export const keyPart = (part: KeyPart): string | number | never[] => {
  if (typeof part === 'string') return ck(part)
  if (typeof part === 'number') return part
  if (part === top) return []
  throw new TypeError(`not a key part: ${String(part)}`)
}

/** The key made of `parts` (each remapped as `keyPart` says). */
export const keyOfParts = (parts: readonly KeyPart[]): unknown[] => parts.map(keyPart)
