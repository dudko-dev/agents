// What the move compares: a record as plain JSON, its canonical text, and a digest of that text that
// adds up in any order.
//
// A record of an old database and the same record read back from the new store are each made into
// a "view" (the fields the new store holds, as plain JSON); both views are written as canonical
// text (sorted keys, one spelling of a number) and hashed. The store's count and the SUM of those
// hashes (mod 2^256) are what a reconciliation compares: a sum does not depend on the order the
// records were read in, so the old database (read by key) and the new one (read by id, which
// orders keys otherwise) need not be walked in step, and no record has to be held to be compared.
import { plain, type Plain } from '../encoding.ts'
import { sha256HexAsync, Sha256 } from '../sha256.ts'

// The encoding itself is shared with the app's stores on the ports (`../encoding.ts`): what the move
// writes, they read back.
export { materialize, plain, UNREADABLE, unreadableIn } from '../encoding.ts'
export type { Plain } from '../encoding.ts'

/**
 * `v` (plain JSON) as text: object keys in code-unit order, no spaces, and a whole number as an
 * integer (`1.0` and `1` are one number to JSON and to the backends that keep it as text).
 */
export const canonicalJson = (v: Plain): string => {
  if (v === null) return 'null'
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  if (typeof v === 'number') return JSON.stringify(v)
  if (typeof v === 'string') return JSON.stringify(v)
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`
  const keys = Object.keys(v).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k]!)}`).join(',')}}`
}

const encoder = new TextEncoder()

const bytesOf = (view: unknown) => encoder.encode(canonicalJson(plain(view)))

/** The digest of a view: SHA-256 of its canonical text, as a number. */
export const digestOf = (view: unknown): bigint =>
  BigInt(`0x${new Sha256().update(bytesOf(view)).hex()}`)

/**
 * The digest of an old record as it is - its key and its value, before any plan - for the
 * fingerprint of a store: what the old database held, whatever the move makes of it.
 */
export const sourceDigest = async (key: unknown, value: unknown): Promise<bigint> =>
  BigInt(`0x${await sha256HexAsync(bytesOf({ key: plain(key), value: plain(value) }))}`)

const MASK = (1n << 256n) - 1n

/** A count and an order-free hash of the records added to it: the sum of their digests mod 2^256. */
export class Tally {
  count = 0
  #sum = 0n

  /** Add one record, by its digest. */
  addDigest(digest: bigint): void {
    this.count += 1
    this.#sum = (this.#sum + digest) & MASK
  }

  /** The hash, as 64 hex digits. */
  get hash(): string {
    return this.#sum.toString(16).padStart(64, '0')
  }

  toString(): string {
    return `${this.count}:${this.hash}`
  }
}
