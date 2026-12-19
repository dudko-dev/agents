// The storage contract in code: the constants every backend shares, the error a failed operation
// raises, and the one interface a backend implements for the shared scenarios. The model is
// spec/model.schema.json, the operations are spec/ports.json; these are the numbers and the shapes
// those documents refer to.

export const STORAGE_PROTOCOL_VERSION = '1'
// The logical schema version of the model (`meta.schema_version`).
export const SCHEMA_VERSION = 1
export const DEFAULT_OWNER = 'local'

// Inline bytes of a catalogue entry: at most this many (decoded).
export const INLINE_MAX_BYTES = 65_536
// The collector keeps a blob nothing references for this long, counted from `createdAt`; only a
// blob MORE than this old goes.
export const BLOB_GRACE_MS = 86_400_000
export const PAGE_DEFAULT = 50
export const PAGE_MAX = 500

export type StorageErrorCode =
  | 'invalid_argument'
  | 'invalid_cursor'
  | 'not_found'
  | 'blob_missing'
  | 'blob_mismatch'
  | 'inline_too_large'
  | 'model_mismatch'
  | 'schema_too_new'
  | 'crashed'

export class StorageError extends Error {
  readonly code: StorageErrorCode | string
  constructor(code: StorageErrorCode | string, message: string) {
    super(message)
    this.name = 'StorageError'
    this.code = code
  }
}

// What a scenario drives: one call per operation of spec/ports.json. `call` answers with the
// operation's result (plain JSON) or rejects with a StorageError. The reference implements it in
// memory; every other backend writes a thin adapter (or a harness over stdio, see harness.ts).
export interface IStorageBackend {
  readonly name: string
  call(op: string, args: Record<string, unknown>): Promise<unknown>
  close?(): Promise<void>
}

// The change notice a committed write sends (model.schema.json#/$defs/Notice).
export interface INotice {
  kind: 'chats' | 'session' | 'runs' | 'files' | 'skills' | 'lessons' | 'memory' | 'kv'
  op: 'put' | 'delete' | 'clear'
  key?: string
  namespace?: string
}

// A string order by Unicode code point (the order of the strings' UTF-8 bytes). JavaScript's own
// `<` compares UTF-16 units, which puts a character above U+FFFF (a surrogate pair) BELOW
// U+E000..U+FFFF; a backend whose native order is UTF-16 (IndexedDB) must compare with this.
const unitOrder = (c: number): number =>
  c >= 0xd800 && c <= 0xdfff ? c + 0x2000 : c >= 0xe000 ? c - 0x800 : c

export const compareCodePoints = (a: string, b: string): number => {
  if (a === b) return 0
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i += 1) {
    const x = a.charCodeAt(i)
    const y = b.charCodeAt(i)
    if (x !== y) return unitOrder(x) - unitOrder(y)
  }
  return a.length - b.length
}

const UNRESERVED = /[A-Za-z0-9\-._~]/

// One part of a reference key, percent-encoded: the UTF-8 bytes, everything but the RFC 3986
// unreserved characters as %XX with upper-case hex. `refId`s join the parts with a slash.
export const encodeRefPart = (part: string): string => {
  let out = ''
  for (const b of new TextEncoder().encode(part)) {
    const c = String.fromCharCode(b)
    out += b < 0x80 && UNRESERVED.test(c) ? c : `%${b.toString(16).toUpperCase().padStart(2, '0')}`
  }
  return out
}

export const refId = (...parts: string[]): string => parts.map(encodeRefPart).join('/')
