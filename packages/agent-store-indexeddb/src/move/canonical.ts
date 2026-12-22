// What the move compares: a record as plain JSON, its canonical text, and a digest of that text that
// adds up in any order.
//
// A record of an old database and the same record read back from the new store are each made into
// a "view" (the fields the new store holds, as plain JSON); both views are written as canonical
// text (sorted keys, one spelling of a number) and hashed. The store's count and the SUM of those
// hashes (mod 2^256) are what a reconciliation compares: a sum does not depend on the order the
// records were read in, so the old database (read by key) and the new one (read by id, which
// orders keys otherwise) need not be walked in step, and no record has to be held to be compared.
import { bytesToBase64 } from '../ports.ts'
import { Sha256 } from '../sha256.ts'

/** Plain JSON: what `JSON.stringify` writes and `JSON.parse` reads. */
export type Plain = null | boolean | number | string | Plain[] | { [key: string]: Plain }

const isPlainObject = (v: object): boolean => {
  const proto = Object.getPrototypeOf(v)
  return proto === Object.prototype || proto === null
}

const bytesOf = (v: ArrayBuffer | ArrayBufferView): Uint8Array =>
  v instanceof ArrayBuffer
    ? new Uint8Array(v)
    : new Uint8Array(v.buffer, v.byteOffset, v.byteLength)

/**
 * `v` (a value IndexedDB's structured clone holds) as plain JSON. What JSON has no word for is
 * written the way a person can read it back, never dropped and never invented:
 * `{"@double": "NaN"}` for a number JSON cannot spell, `{"@Date": ...}`, `{"@bytes": base64,
 * "@kind": "Float32Array"}` for binary data, `{"@Map": [[k, v], ...]}`, `{"@Set": [...]}`; an
 * `undefined` is an absent field (as in JSON) and a `null` in a list. A `Blob` is turned into
 * `{"@Blob": base64, "type": mime}` by `materialize` BEFORE this (reading a Blob is asynchronous);
 * one that reaches here is `{"@unsupported": "Blob"}`. The records of the app are plain JSON
 * already and pass through unchanged.
 */
export const plain = (v: unknown, seen: WeakSet<object> = new WeakSet()): Plain => {
  if (v === null || v === undefined) return null
  switch (typeof v) {
    case 'boolean':
    case 'string':
      return v
    case 'number':
      if (Number.isFinite(v)) return v === 0 ? 0 : v
      return { '@double': Number.isNaN(v) ? 'NaN' : v > 0 ? 'Infinity' : '-Infinity' }
    case 'bigint':
      return { '@bigint': v.toString() }
    case 'function':
    case 'symbol':
      return { '@unsupported': typeof v }
  }
  const o = v as object
  if (seen.has(o)) return { '@cycle': true }
  if (Array.isArray(o)) {
    seen.add(o)
    const out = o.map((x) => plain(x, seen))
    seen.delete(o)
    return out
  }
  if (o instanceof Date) {
    return { '@Date': Number.isNaN(o.getTime()) ? 'invalid' : o.toISOString() }
  }
  if (o instanceof ArrayBuffer || ArrayBuffer.isView(o)) {
    const kind = o instanceof ArrayBuffer ? 'ArrayBuffer' : o.constructor.name
    return { '@bytes': bytesToBase64(bytesOf(o)), '@kind': kind }
  }
  if (o instanceof Map) {
    seen.add(o)
    const out = { '@Map': [...o.entries()].map(([k, x]) => [plain(k, seen), plain(x, seen)]) }
    seen.delete(o)
    return out
  }
  if (o instanceof Set) {
    seen.add(o)
    const out = { '@Set': [...o.values()].map((x) => plain(x, seen)) }
    seen.delete(o)
    return out
  }
  if (typeof Blob !== 'undefined' && o instanceof Blob) return { '@unsupported': 'Blob' }
  if (!isPlainObject(o)) {
    return {
      '@unsupported': (o as { constructor?: { name?: string } }).constructor?.name ?? 'object',
    }
  }
  seen.add(o)
  const out: { [key: string]: Plain } = {}
  for (const [k, x] of Object.entries(o)) {
    if (x === undefined) continue
    out[k] = plain(x, seen)
  }
  seen.delete(o)
  return out
}

/** A `Blob` whose bytes the browser cannot read (the file under it is gone, or locked). */
const unreadable = (e: unknown): e is DOMException =>
  typeof DOMException !== 'undefined' &&
  e instanceof DOMException &&
  (e.name === 'NotReadableError' || e.name === 'NotFoundError')

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** The bytes of `b`, read again once when the first read fails the way a lost file does. */
const readBytes = async (b: Blob): Promise<Uint8Array | DOMException> => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return new Uint8Array(await b.arrayBuffer())
    } catch (e) {
      // Only what says THIS blob's bytes are not there: any other failure is the read's, not the record's.
      if (!unreadable(e)) throw e
      if (attempt > 0) return e
      await pause(50)
    }
  }
}

/** The key a `Blob` whose bytes cannot be read is written under (`materialize`): what is left of it. */
export const UNREADABLE = '@Unreadable'

/**
 * The first `Blob` of `v` (read by `materialize`) that could not be read, as the error said it, or
 * null: the record is one the move can only carry, never move as what it was.
 */
export const unreadableIn = (v: unknown, seen: WeakSet<object> = new WeakSet()): string | null => {
  if (typeof v !== 'object' || v === null || seen.has(v)) return null
  seen.add(v)
  if (!Array.isArray(v) && UNREADABLE in v) {
    const mark = (v as Record<string, unknown>)[UNREADABLE]
    const error = (mark as { error?: unknown } | null)?.error
    return typeof error === 'string' ? error : 'the bytes could not be read'
  }
  for (const x of Array.isArray(v) ? v : Object.values(v)) {
    const found = unreadableIn(x, seen)
    if (found !== null) return found
  }
  return null
}

/**
 * `v` with every `Blob` in it read into `{"@Blob": base64, "type": mime}` (a `File` too, with its
 * `name` and `lastModified`): the one asynchronous step of reading an old record, done once where
 * the record is read, so that everything after it is plain.
 *
 * A `Blob` whose bytes cannot be read (`NotReadableError`, `NotFoundError`: the browser lost the
 * file under it) after a second try is NOT a failure of the record's read: it is written as
 * `{"@Unreadable": {error, size, type, ...}}` - what the browser still says of it - and the move
 * carries the record whole with that mark (`unreadableIn`). Anything else a read throws fails.
 */
export const materialize = async (
  v: unknown,
  seen: WeakSet<object> = new WeakSet(),
): Promise<unknown> => {
  if (typeof v !== 'object' || v === null) return v
  if (typeof Blob !== 'undefined' && v instanceof Blob) {
    const bytes = await readBytes(v)
    const out: { [key: string]: Plain } =
      bytes instanceof Uint8Array
        ? { '@Blob': bytesToBase64(bytes), type: v.type }
        : {
            // The error's NAME only: it is part of what the store is fingerprinted by, and a
            // message the browser words differently from one read to the next would make the old
            // store look changed every time it is looked at.
            [UNREADABLE]: { error: bytes.name, size: v.size, type: v.type },
          }
    if (typeof File !== 'undefined' && v instanceof File) {
      out.name = v.name
      out.lastModified = v.lastModified
    }
    return out
  }
  if (seen.has(v)) return v
  if (v instanceof ArrayBuffer || ArrayBuffer.isView(v) || v instanceof Date) return v
  seen.add(v)
  try {
    if (Array.isArray(v)) {
      const out: unknown[] = []
      for (const x of v) out.push(await materialize(x, seen))
      return out
    }
    if (v instanceof Map) {
      const out = new Map<unknown, unknown>()
      for (const [k, x] of v) out.set(await materialize(k, seen), await materialize(x, seen))
      return out
    }
    if (v instanceof Set) {
      const out = new Set<unknown>()
      for (const x of v) out.add(await materialize(x, seen))
      return out
    }
    if (!isPlainObject(v)) return v
    const out: { [key: string]: unknown } = {}
    for (const [k, x] of Object.entries(v)) out[k] = await materialize(x, seen)
    return out
  } finally {
    seen.delete(v)
  }
}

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

/** The digest of a view: SHA-256 of its canonical text, as a number. */
export const digestOf = (view: unknown): bigint =>
  BigInt(`0x${new Sha256().update(encoder.encode(canonicalJson(plain(view)))).hex()}`)

/**
 * The digest of an old record as it is - its key and its value, before any plan - for the
 * fingerprint of a store: what the old database held, whatever the move makes of it.
 */
export const sourceDigest = (key: unknown, value: unknown): bigint =>
  digestOf({ key: plain(key), value: plain(value) })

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
