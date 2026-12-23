// The storage contract in code (packages/agent-protocol/storage): what every backend shares. The
// model is spec/model.schema.json, the operations are spec/ports.json; these are the numbers, the
// error and the one interface a host calls. No browser API here, so Node can run a test on it.
import { Sha256 } from './sha256.ts'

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

/** The error codes of the contract (`spec/ports.json`, `errors`). */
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
   * all, because the database is not one this code can use. Only an opening raises it.
   */
  storeUnusable: 'store_unusable',
  /** The browser refused a write for lack of space (`QuotaExceededError`); nothing was written. */
  quotaExceeded: 'quota_exceeded',
  /** IndexedDB failed in a way the contract has no word for. */
  internal: 'internal',
} as const

/** The error a failed operation raises: one of the contract's codes and a sentence. */
export class StorageError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'StorageError'
    this.code = code
  }
}

/** What a backend tells the other windows after a write COMMITTED. Never a value. */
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
 * A string order by Unicode code point (the order of the strings' UTF-8 bytes). JavaScript's own
 * `<` compares UTF-16 units, which puts a character above U+FFFF BELOW U+E000..U+FFFF.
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

const hex32 = (key: string): string => {
  const h = new Sha256().update(encoder.encode(key)).digest()
  let out = ''
  for (let i = 0; i < 16; i += 1) out += h[i]!.toString(16).padStart(2, '0')
  return out
}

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
  return `${kept}%~${hex32(key)}`
}

// ---- JSON

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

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

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

export const bytesToBase64 = (bytes: Uint8Array): string => {
  // The character codes, then one decode: adding a file's characters to a string one by one takes
  // most of a second for a few megabytes.
  const out = new Uint8Array(Math.ceil(bytes.length / 3) * 4)
  const whole = bytes.length - (bytes.length % 3)
  let o = 0
  for (let i = 0; i < whole; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!
    out[o++] = B64_CODES[n >> 18]!
    out[o++] = B64_CODES[(n >> 12) & 63]!
    out[o++] = B64_CODES[(n >> 6) & 63]!
    out[o++] = B64_CODES[n & 63]!
  }
  if (whole < bytes.length) {
    const two = bytes.length - whole === 2
    const n = (bytes[whole]! << 16) | (two ? bytes[whole + 1]! << 8 : 0)
    out[o++] = B64_CODES[n >> 18]!
    out[o++] = B64_CODES[(n >> 12) & 63]!
    out[o++] = two ? B64_CODES[(n >> 6) & 63]! : 0x3d
    out[o] = 0x3d
  }
  return new TextDecoder().decode(out)
}

const B64_CODES = new TextEncoder().encode(B64)

const B64_INDEX = (() => {
  const t = new Int16Array(128).fill(-1)
  for (let i = 0; i < 64; i += 1) t[B64.charCodeAt(i)] = i
  return t
})()

/** Whether [s] is standard base64 with padding (RFC 4648 section 4). */
export const isBase64 = (s: string): boolean => {
  const n = s.length
  if (n % 4 !== 0) return false
  let end = n
  if (end > 0 && s.charCodeAt(end - 1) === 0x3d) end -= 1
  if (end > 0 && s.charCodeAt(end - 1) === 0x3d) end -= 1
  for (let i = 0; i < end; i += 1) {
    const c = s.charCodeAt(i)
    if (c >= 128 || B64_INDEX[c]! < 0) return false
  }
  return true
}

/** The bytes of a base64 text; null when it is not base64. */
export const base64ToBytes = (s: string): Uint8Array | null => {
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0
  // The engine's own decoder where it has one: several times as fast, the check of the text with
  // it. It takes two things `isBase64` does not - spaces, and padding left out - and either one
  // leaves fewer bytes than a text of this length and padding holds, or one of another length.
  const native = (Uint8Array as { fromBase64?: (s: string) => Uint8Array }).fromBase64
  if (native) {
    if (s.length % 4 !== 0) return null
    let bytes: Uint8Array
    try {
      bytes = native(s)
    } catch {
      return null
    }
    return bytes.length === (s.length / 4) * 3 - pad ? bytes : null
  }
  if (!isBase64(s)) return null
  const out = new Uint8Array((s.length / 4) * 3 - pad)
  let o = 0
  for (let i = 0; i < s.length; i += 4) {
    // `=` (padding, -1 in the table) stands for zero bits; its bytes are not kept.
    const n =
      (B64_INDEX[s.charCodeAt(i)]! << 18) |
      (B64_INDEX[s.charCodeAt(i + 1)]! << 12) |
      (Math.max(0, B64_INDEX[s.charCodeAt(i + 2)]!) << 6) |
      Math.max(0, B64_INDEX[s.charCodeAt(i + 3)]!)
    if (o < out.length) out[o++] = (n >> 16) & 255
    if (o < out.length) out[o++] = (n >> 8) & 255
    if (o < out.length) out[o++] = n & 255
  }
  return out
}

/**
 * The bytes of a file's base64 content as the previous release read it: exactly what `atob` takes
 * (padding may be left out, ASCII white space is skipped, spare bits are dropped); null when it
 * refuses. For content that was stored unchecked - a backend's own arguments and answers are
 * strict (`base64ToBytes`).
 */
export const storedBase64ToBytes = (s: string): Uint8Array | null => {
  const strict = base64ToBytes(s)
  if (strict) return strict
  let binary: string
  try {
    binary = atob(s)
  } catch {
    return null
  }
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i)
  return out
}
