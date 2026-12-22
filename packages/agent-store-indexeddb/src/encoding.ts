// The one encoding of what IndexedDB keeps and the JSON of the storage ports has no word for: what
// the move of the previous release's data writes (`move/`), and what the app's stores on the ports
// write and read back (`apps/app/src/storage`). `plain` encodes, `unplain` is its inverse; every
// reader of a JSON column of this store reads through `unplain`, and every writer of a value that is
// not plain JSON already writes through `plain` (`encodeStored`).
//
// A tag is an object with a key of ONE leading `@`: `{"@Date": ...}`. So that a person's or a tool's
// own object with such a key is never read as one, every key of theirs that starts with `@` is
// written with one more (`@type` is `@@type`), and read back without it.
import { base64ToBytes, bytesToBase64 } from './ports.ts'

/** Plain JSON: what `JSON.stringify` writes and `JSON.parse` reads. */
export type Plain = null | boolean | number | string | Plain[] | { [key: string]: Plain }

/** The mark of the objects `materialize` puts in a Blob's place: the encoding's own, not a person's
 * object with such keys. Not enumerable (no key, no JSON), and one for every copy of this module. */
const OWN = Symbol.for('@dudko.dev/agent-store-indexeddb/encoded')

const own = <T extends object>(o: T): T => Object.defineProperty(o, OWN, { value: true })

const isOwn = (o: object): boolean => (o as { [OWN]?: unknown })[OWN] === true

/** `o[key] = value` for any key: `__proto__` is a key like another here. */
const put = (o: object, key: string, value: unknown): void => {
  Object.defineProperty(o, key, { value, enumerable: true, writable: true, configurable: true })
}

const isPlainObject = (v: object): boolean => {
  const proto = Object.getPrototypeOf(v)
  return proto === Object.prototype || proto === null
}

const bytesOf = (v: ArrayBuffer | ArrayBufferView): Uint8Array =>
  v instanceof ArrayBuffer
    ? new Uint8Array(v)
    : new Uint8Array(v.buffer, v.byteOffset, v.byteLength)

/** `[object Date]` -> `Date`: the built-in kind of a value, whatever realm made it. */
const kindOf = (v: object): string => Object.prototype.toString.call(v).slice(8, -1)

/**
 * `v` (a value IndexedDB's structured clone holds) as plain JSON. What JSON has no word for is
 * written so that `unplain` makes it again, never dropped and never invented:
 * `{"@double": "NaN"}` for a number JSON cannot spell, `{"@bigint": ...}`, `{"@Date": ...}`,
 * `{"@bytes": base64, "@kind": "Float32Array"}` for binary data, `{"@Map": [[k, v], ...]}`,
 * `{"@Set": [...]}`, `{"@Error": {...}}`, `{"@RegExp": {...}}`, `{"@cycle": n}` for the value `n`
 * levels up. `undefined` is written as JSON writes it (an absent field, a `null` in a list) and
 * `-0` as `0`: the two things `unplain` does not give back. A `Blob` is turned into
 * `{"@Blob": base64, "type": mime}` by `materialize` BEFORE this (reading a Blob is asynchronous);
 * one that reaches here, a function, a symbol and any other platform object are
 * `{"@unsupported": name}`, which stays as it is. Plain JSON with no key that starts with `@`
 * passes through unchanged.
 */
export const plain = (v: unknown, path: object[] = []): Plain => {
  if (v === null || v === undefined) return null
  switch (typeof v) {
    case 'boolean':
    case 'string':
      return v
    case 'number':
      if (Number.isFinite(v)) return v === 0 ? 0 : v
      return { '@double': String(v) }
    case 'bigint':
      return { '@bigint': v.toString() }
    case 'function':
    case 'symbol':
      return { '@unsupported': typeof v }
  }
  const o = v as object
  const at = path.lastIndexOf(o)
  if (at >= 0) return { '@cycle': path.length - at }
  if (o instanceof Date) {
    return { '@Date': Number.isNaN(o.getTime()) ? 'invalid' : o.toISOString() }
  }
  if (o instanceof RegExp) return { '@RegExp': { source: o.source, flags: o.flags } }
  if (o instanceof ArrayBuffer || ArrayBuffer.isView(o)) {
    return { '@bytes': bytesToBase64(bytesOf(o)), '@kind': kindOf(o) }
  }
  if (typeof Blob !== 'undefined' && o instanceof Blob) return { '@unsupported': 'Blob' }
  path.push(o)
  try {
    // `Array.from`: a hole is an item (`null`), as JSON writes it and as it is read back.
    if (Array.isArray(o)) return Array.from(o, (x) => plain(x, path))
    if (o instanceof Map) {
      return { '@Map': [...o].map(([k, x]) => [plain(k, path), plain(x, path)]) }
    }
    if (o instanceof Set) return { '@Set': [...o].map((x) => plain(x, path)) }
    if (o instanceof Error) {
      const error: { [key: string]: Plain } = { name: o.name, message: o.message }
      if (typeof o.stack === 'string') error.stack = o.stack
      if (o.cause !== undefined) error.cause = plain(o.cause, path)
      return { '@Error': error }
    }
    if (!isPlainObject(o)) {
      return {
        '@unsupported': (o as { constructor?: { name?: string } }).constructor?.name ?? 'object',
      }
    }
    const verbatim = isOwn(o)
    const out: { [key: string]: Plain } = {}
    for (const [k, x] of Object.entries(o)) {
      if (x === undefined) continue
      put(out, !verbatim && k.startsWith('@') ? `@${k}` : k, plain(x, path))
    }
    return out
  } finally {
    path.pop()
  }
}

const ERRORS: Record<string, ErrorConstructor> = {
  EvalError,
  RangeError,
  ReferenceError,
  SyntaxError,
  TypeError,
  URIError,
}

const VIEWS: Record<string, new (buffer: ArrayBuffer) => ArrayBufferView> = {
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  Float32Array,
  Float64Array,
  BigInt64Array,
  BigUint64Array,
  DataView,
}

const revivedError = (
  e: { name: string; message: string; stack?: string; cause?: unknown },
  path: unknown[],
): Error => {
  const out = new (ERRORS[e.name] ?? Error)(e.message)
  const hidden = (key: string, value: unknown) =>
    Object.defineProperty(out, key, { value, writable: true, configurable: true })
  if (out.name !== e.name) hidden('name', e.name)
  if (e.stack === undefined) delete out.stack
  else out.stack = e.stack
  if (Object.hasOwn(e, 'cause')) {
    path.push(out)
    hidden('cause', unplain(e.cause, path))
    path.pop()
  }
  return out
}

/** Not a tag: an object with these keys is an object. */
const NONE = Symbol('not a tag')

/** The value the tag `o` stands for, or `NONE`: the keys a tag has are exactly its own. */
const tagged = (o: Record<string, unknown>, path: unknown[]): unknown => {
  const keys = Object.keys(o).sort().join()
  switch (keys) {
    case '@double':
      return Number(o['@double'])
    case '@bigint':
      return BigInt(o['@bigint'] as string)
    case '@Date':
      return new Date(o['@Date'] === 'invalid' ? Number.NaN : (o['@Date'] as string))
    case '@RegExp': {
      const r = o['@RegExp'] as { source: string; flags: string }
      return new RegExp(r.source, r.flags)
    }
    case '@bytes,@kind': {
      const bytes = base64ToBytes(o['@bytes'] as string)
      if (!bytes) return NONE
      // A buffer of exactly these bytes, of its own: the view starts at its first.
      const buffer = bytes.buffer as ArrayBuffer
      if (o['@kind'] === 'ArrayBuffer') return buffer
      return new (VIEWS[o['@kind'] as string] ?? Uint8Array)(buffer)
    }
    case '@Blob,type':
    case '@Blob,lastModified,name,type': {
      const bytes = base64ToBytes(o['@Blob'] as string) as Uint8Array<ArrayBuffer> | null
      if (!bytes) return NONE
      const type = o.type as string
      if (o.name === undefined) return new Blob([bytes], { type })
      return new File([bytes], o.name as string, { type, lastModified: o.lastModified as number })
    }
    case '@Map': {
      const map = new Map<unknown, unknown>()
      path.push(map)
      for (const [k, x] of o['@Map'] as [unknown, unknown][]) {
        map.set(unplain(k, path), unplain(x, path))
      }
      path.pop()
      return map
    }
    case '@Set': {
      const set = new Set<unknown>()
      path.push(set)
      for (const x of o['@Set'] as unknown[]) set.add(unplain(x, path))
      path.pop()
      return set
    }
    case '@Error':
      return revivedError(o['@Error'] as Parameters<typeof revivedError>[0], path)
    case '@cycle': {
      const up = o['@cycle'] as number
      return up >= 1 && up <= path.length ? path[path.length - up] : NONE
    }
    default:
      return NONE
  }
}

/**
 * The inverse of `plain` (and of `materialize` before it: a `Blob` or a `File` comes back as one).
 * A marker that stands for nothing that can be made again (`@unsupported`, `@Unreadable`, the
 * move's own notes beside a record) stays as it is.
 */
export const unplain = (p: unknown, path: unknown[] = []): unknown => {
  if (typeof p !== 'object' || p === null) return p
  if (Array.isArray(p)) {
    const out: unknown[] = []
    path.push(out)
    for (const x of p) out.push(unplain(x, path))
    path.pop()
    return out
  }
  const o = p as Record<string, unknown>
  const value = tagged(o, path)
  if (value !== NONE) return value
  const out = {}
  path.push(out)
  for (const [k, x] of Object.entries(o)) {
    put(out, k.startsWith('@@') ? k.slice(1) : k, unplain(x, path))
  }
  path.pop()
  return out
}

// ---- Blobs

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
  if (isOwn(v) && UNREADABLE in v) {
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
 * `name` and `lastModified`): the one asynchronous step of encoding, done once where the value is
 * read, so that everything after it is plain.
 *
 * A `Blob` whose bytes cannot be read (`NotReadableError`, `NotFoundError`: the browser lost the
 * file under it) after a second try is NOT a failure of the record's read: it is written as
 * `{"@Unreadable": {error, size, type, ...}}` - what the browser still says of it - and the move
 * carries the record whole with that mark (`unreadableIn`). Anything else a read throws fails.
 */
export const materialize = async (
  v: unknown,
  copies: Map<object, unknown> = new Map(),
): Promise<unknown> => {
  if (typeof v !== 'object' || v === null) return v
  const made = copies.get(v)
  if (made !== undefined) return made
  if (typeof Blob !== 'undefined' && v instanceof Blob) {
    const bytes = await readBytes(v)
    const out = own<{ [key: string]: Plain }>(
      bytes instanceof Uint8Array
        ? { '@Blob': bytesToBase64(bytes), type: v.type }
        : {
            // The error's NAME only: it is part of what the store is fingerprinted by, and a
            // message the browser words differently from one read to the next would make the old
            // store look changed every time it is looked at.
            [UNREADABLE]: { error: bytes.name, size: v.size, type: v.type },
          },
    )
    if (typeof File !== 'undefined' && v instanceof File) {
      out.name = v.name
      out.lastModified = v.lastModified
    }
    return out
  }
  // The copy is known before what is in it is read: a cycle comes back to the copy.
  if (Array.isArray(v)) {
    const out: unknown[] = []
    copies.set(v, out)
    for (const x of v) out.push(await materialize(x, copies))
    return out
  }
  if (v instanceof Map) {
    const out = new Map<unknown, unknown>()
    copies.set(v, out)
    for (const [k, x] of v) out.set(await materialize(k, copies), await materialize(x, copies))
    return out
  }
  if (v instanceof Set) {
    const out = new Set<unknown>()
    copies.set(v, out)
    for (const x of v) out.add(await materialize(x, copies))
    return out
  }
  if (!isPlainObject(v)) return v
  const out: { [key: string]: unknown } = {}
  copies.set(v, out)
  for (const [k, x] of Object.entries(v)) put(out, k, await materialize(x, copies))
  return out
}

/**
 * A copy the caller owns (a structured clone), with its Blobs read, as plain JSON. A Blob whose
 * bytes cannot be read fails it, as a put of one does.
 */
export const encodeCopy = async (copy: unknown): Promise<Plain> => {
  const read = await materialize(copy)
  const error = unreadableIn(read)
  if (error !== null) {
    throw new DOMException(`the bytes of a Blob could not be read (${error})`, error)
  }
  return plain(read)
}

/**
 * What a put into IndexedDB would keep of `value` AS IT IS NOW, as plain JSON: the structured clone
 * is taken in the call (a later change of `value` is not in it, and what a put refuses - a
 * function, a symbol, a DOM node - fails it with `DataCloneError`), then the Blobs are read.
 */
export const encodeStored = async (value: unknown): Promise<Plain> =>
  encodeCopy(structuredClone(value))
