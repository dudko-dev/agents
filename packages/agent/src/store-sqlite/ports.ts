// What the storage contract (packages/agent-protocol/storage) shares with every backend and host:
// the numbers, the error and the interface. A small copy of its own, so that the published package
// depends on nothing private; tests/store-sqlite-ports.test.ts holds it to the contract and to the
// other TypeScript backend's copy.
import { createHash } from 'node:crypto'

/** The version of the contract these constants and ports follow. */
export const STORAGE_PROTOCOL_VERSION = '1'
/** The logical schema version of the model (`meta.schema_version`). */
export const SCHEMA_VERSION = 1
/** Whose data it is when a call names no `owner`. */
export const DEFAULT_OWNER = 'local'
/** Inline bytes of a catalogue entry: at most this many (decoded). */
export const INLINE_MAX_BYTES = 65_536
/** The collector keeps unreferenced bytes this long from the last use; only MORE than this goes. */
export const BLOB_GRACE_MS = 86_400_000
/** Items on a page when a call names no `limit`, and the most it may ask for. */
export const PAGE_DEFAULT = 50
export const PAGE_MAX = 500
/** The longest id, in characters (code points). */
export const ID_MAX_CHARS = 1024

/** The error codes of the contract (`spec/ports.json`, `errors`), and this backend's own two. */
export const ErrorCode = {
  invalidArgument: 'invalid_argument',
  invalidCursor: 'invalid_cursor',
  notFound: 'not_found',
  blobMissing: 'blob_missing',
  blobMismatch: 'blob_mismatch',
  inlineTooLarge: 'inline_too_large',
  modelMismatch: 'model_mismatch',
  schemaTooNew: 'schema_too_new',
  crashed: 'crashed',
  /**
   * Not one of the contract's codes (no operation answers it): the store could not be opened at
   * all, because the file or this Node cannot be used. Only an opening raises it.
   */
  storeUnusable: 'store_unusable',
  /** Not one of the contract's codes: SQLite or the file system failed in a way it has no word for. */
  internal: 'internal',
} as const

/** The error a failed operation raises: one of the codes above and a sentence. */
export class StorageError extends Error {
  readonly code: string
  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'StorageError'
    this.code = code
  }
}

/** What a backend tells its listeners after a write COMMITTED. Never a value. */
export interface StorageNotice {
  kind: 'chats' | 'session' | 'runs' | 'files' | 'skills' | 'lessons' | 'memory' | 'kv'
  op: 'put' | 'delete' | 'clear'
  key?: string
  namespace?: string
}

/** A backend of the ports: one call per operation of `spec/ports.json`. */
export interface StorageBackend {
  call(op: string, args: Record<string, unknown>): Promise<unknown>
  close?(): Promise<void>
}

// ---- the order of strings

const unitOrder = (c: number): number =>
  c >= 0xd800 && c <= 0xdfff ? c + 0x2000 : c >= 0xe000 ? c - 0x800 : c

/**
 * A string order by Unicode code point (the order of the strings' UTF-8 bytes, which is SQLite's).
 * JavaScript's own `<` compares UTF-16 units, which puts a character above U+FFFF BELOW
 * U+E000..U+FFFF.
 */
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

// ---- references to bytes

const UNRESERVED = /[A-Za-z0-9\-._~]/
const encoder = new TextEncoder()

/** One part of a reference key, percent-encoded: the UTF-8 bytes, all but RFC 3986 unreserved. */
export const encodeRefPart = (part: string): string => {
  let out = ''
  for (const b of encoder.encode(part)) {
    const c = String.fromCharCode(b)
    out += b < 0x80 && UNRESERVED.test(c) ? c : `%${b.toString(16).toUpperCase().padStart(2, '0')}`
  }
  return out
}

/** The id of a holder of bytes (a message: chat and message; a file: namespace and path). */
export const refId = (...parts: string[]): string => parts.map(encodeRefPart).join('/')

// ---- legacy keys

const LEGACY_KEPT_CHARS = 988

/**
 * The id a key of an older store gets in this model where the key breaks the rules of an id (no
 * control characters, 1..1024 characters): `%XX` for a control character and for `%`, `%` for the
 * empty key, a cut to 988 characters plus `%~` and 32 hex digits of the key's SHA-256 over 1024.
 * Deterministic; the original key is kept beside it (`legacyKey`).
 */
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

// ---- JSON

/** Deep equality of two JSON values. */
export const jsonEquals = (a: unknown, b: unknown): boolean => {
  if (a === b) return true
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((x, i) => jsonEquals(x, b[i]))
  }
  if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null) {
    if (Array.isArray(b)) return false
    const x = a as Record<string, unknown>
    const y = b as Record<string, unknown>
    const kx = Object.keys(x)
    if (kx.length !== Object.keys(y).length) return false
    return kx.every((k) => Object.hasOwn(y, k) && jsonEquals(x[k], y[k]))
  }
  return false
}

// ---- base64 (standard, padded)

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

/** Whether `s` is standard base64 with padding (RFC 4648 section 4). */
export const isBase64 = (s: string): boolean => s.length % 4 === 0 && BASE64.test(s)

/** The bytes of a base64 text; null when it is not base64. */
export const base64ToBytes = (s: string): Uint8Array | null =>
  isBase64(s) ? Buffer.from(s, 'base64') : null

export const bytesToBase64 = (bytes: Uint8Array): string =>
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
