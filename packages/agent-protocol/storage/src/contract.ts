// The storage contract in code: the constants every backend shares, the error a failed operation
// raises, and the one interface a backend implements for the shared scenarios. The model is
// spec/model.schema.json, the operations are spec/ports.json; these are the numbers and the shapes
// those documents refer to.
import { createHash } from 'node:crypto'

export const STORAGE_PROTOCOL_VERSION = '1'
// The logical schema version of the model (`meta.schema_version`).
export const SCHEMA_VERSION = 1

// One message of the stdio protocol as one line. JSON leaves U+2028 and U+2029 unescaped, and some
// line readers (Node's readline among them) end a line there, so both are written as escapes: a
// line then holds one JSON value whatever reads it.
export const jsonLine = (value: unknown): string =>
  `${JSON.stringify(value).replace(/[\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16)}`)}\n`
export const DEFAULT_OWNER = 'local'

// Inline bytes of a catalogue entry: at most this many (decoded).
export const INLINE_MAX_BYTES = 65_536
// The collector keeps a blob nothing references for this long, counted from the last time the
// bytes were used (`lastTouched`: begun again, a part written, committed, a reference released);
// only a blob MORE than this old goes.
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

// ---- legacy keys

// The longest id (in characters, code points), and what is left of it for the kept part of a key
// that is too long: 988 + "%~" + 32 hex digits = 1022.
export const ID_MAX_CHARS = 1024
const LEGACY_KEPT_CHARS = 988

// The id a key of an older store gets in this model, where the key breaks the rules of an id (no
// control characters, 1..1024 characters). Deterministic, so a migration run twice, or on two
// devices, gives one id; the original key is kept beside it (`legacyKey`) and is what a backup
// writes back.
//
//   - a control character (U+0000..U+001F, U+007F) and `%` itself become `%XX` per UTF-8 byte,
//     upper-case hex; every other character stays - so a key that breaks no rule only changes
//     where it has a `%`, and two keys never share an id;
//   - the empty key is `%` (never made otherwise: a `%` of a key is always `%25`);
//   - a result longer than 1024 characters is its first 988 characters (never half of a `%XX`),
//     then `%~` and the first 32 hex digits of the SHA-256 of the key's UTF-8 bytes (`%~` is not
//     made otherwise either).
//
// The key must be well-formed Unicode: no backend can hold a lone surrogate, so such a key is
// reported by the migration, not guessed at.
export const legacyId = (key: string): string => {
  if (key === '') return '%'
  const units: string[] = []
  for (const ch of key) {
    const c = ch.codePointAt(0)!
    units.push(
      c < 0x20 || c === 0x7f || ch === '%'
        ? `%${c.toString(16).toUpperCase().padStart(2, '0')}`
        : ch,
    )
  }
  const whole = units.join('')
  if ([...whole].length <= ID_MAX_CHARS) return whole
  let kept = ''
  let n = 0
  for (const u of units) {
    const len = [...u].length
    if (n + len > LEGACY_KEPT_CHARS) break
    kept += u
    n += len
  }
  return `${kept}%~${createHash('sha256').update(key, 'utf8').digest('hex').slice(0, 32)}`
}
