import '../zod-config.ts'
import { z } from 'zod'
import { SITE_VALUE_MAX } from '../agent/site-keys.ts'
import { BACKUP_FORMAT } from './format.ts'

/**
 * The keys of a backup (`keys.enc.json`), under the person's passphrase - and only then: without
 * a passphrase no key is written into the file at all. WebCrypto only (the browser's, Node's in
 * the tests), nothing of our own:
 *
 * - PBKDF2 with SHA-256, `KEY_KDF.iterations` rounds (OWASP's figure for PBKDF2-HMAC-SHA256), a
 *   random 16-byte salt per backup, makes a 256-bit AES-GCM key that cannot be exported;
 * - AES-GCM with a random 12-byte IV and its 128-bit tag: a wrong passphrase, or a changed byte
 *   of the salt, the IV or the ciphertext, opens nothing (one refusal for all of them);
 * - the additional data binds the keys to the backup they were made with (its manifest's random
 *   id): one backup's keys do not open inside another.
 *
 * The file names the KDF, its rounds, the salt and the IV, so a reader needs nothing else but the
 * passphrase. On reading, the rounds are taken only between `KEY_KDF.iterations` and
 * `KEY_KDF.maxIterations` - a file that asks for a billion would hang the page.
 */
export const KEY_KDF = {
  name: 'PBKDF2',
  hash: 'SHA-256',
  iterations: 600_000,
  /** What a file may ask for at most (ten times the default: a later app may raise it). */
  maxIterations: 6_000_000,
  saltBytes: 16,
} as const

export const KEY_CIPHER = { name: 'AES-GCM', length: 256, ivBytes: 12 } as const

/**
 * The shortest passphrase taken. The file may travel (mail, a cloud drive, a stranger's hands),
 * and a guess costs 600 000 rounds of SHA-256: 12 characters of mixed words leave nothing to
 * guess in any time that matters; 8 would be within reach of one graphics card.
 */
export const PASSPHRASE_MIN = 12

/**
 * The keys' format of a backup format: this app's, or the Flutter app's (`flutter.ts`: its
 * `lib/backup/keys.dart` is this scheme, bound to ITS format). The format is in the additional
 * data too, so one app's keys never open as the other's.
 */
export const keysFormatOf = (backupFormat: string): string => `${backupFormat}/keys`
const KEYS_FORMAT = keysFormatOf(BACKUP_FORMAT)

const b64 = z
  .string()
  .max(16 * 1024 * 1024)
  .regex(/^[A-Za-z0-9+/]*={0,2}$/)

const envelopeSchema = (keysFormat: string) =>
  z.strictObject({
    format: z.literal(keysFormat),
    version: z.literal(1),
    kdf: z.strictObject({
      name: z.literal(KEY_KDF.name),
      hash: z.literal(KEY_KDF.hash),
      iterations: z.number().int().min(KEY_KDF.iterations).max(KEY_KDF.maxIterations),
      salt: b64,
    }),
    cipher: z.strictObject({
      name: z.literal(KEY_CIPHER.name),
      length: z.literal(KEY_CIPHER.length),
      iv: b64,
    }),
    data: b64,
  })
export const KeysEnvelopeSchema = envelopeSchema(KEYS_FORMAT)
export type KeysEnvelope = Omit<z.infer<typeof KeysEnvelopeSchema>, 'format'> & { format: string }

/** What is under the passphrase: each connected provider's fields, each MCP server's headers. */
export interface KeysPlain {
  providers: Record<string, Record<string, string>>
  mcpHeaders: Record<string, Record<string, string>>
  /** The headers of the sites with keys, by host (`settings.siteKeys`); version 4. */
  siteHeaders?: Record<string, Record<string, string>> | undefined
}

export class KeysError extends Error {
  override readonly name = 'KeysError'
  /** `passphrase`: it does not open these keys (or the file was changed); `damaged`: not keys. */
  readonly code: 'passphrase' | 'damaged'
  constructor(code: KeysError['code'], message: string) {
    super(message)
    this.code = code
  }
}

const toBase64 = (bytes: Uint8Array): string => {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

const fromBase64 = (text: string): Uint8Array => {
  const bin = atob(text)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

const subtle = () => globalThis.crypto.subtle

const deriveKey = async (
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
  usage: 'encrypt' | 'decrypt',
): Promise<CryptoKey> => {
  const material = await subtle().importKey(
    'raw',
    new TextEncoder().encode(passphrase.normalize('NFC')),
    KEY_KDF.name,
    false,
    ['deriveKey'],
  )
  return subtle().deriveKey(
    { name: KEY_KDF.name, hash: KEY_KDF.hash, salt: salt as BufferSource, iterations },
    material,
    { name: KEY_CIPHER.name, length: KEY_CIPHER.length },
    false,
    [usage],
  )
}

const aad = (backupId: string, keysFormat = KEYS_FORMAT) =>
  new TextEncoder().encode(`${keysFormat}/1/${backupId}`)

/** The keys, encrypted under `passphrase` for the backup `backupId`. */
export const encryptKeys = async (
  plain: KeysPlain,
  passphrase: string,
  backupId: string,
): Promise<KeysEnvelope> => {
  if ([...passphrase].length < PASSPHRASE_MIN) throw new KeysError('passphrase', 'too short')
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(KEY_KDF.saltBytes))
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(KEY_CIPHER.ivBytes))
  const key = await deriveKey(passphrase, salt, KEY_KDF.iterations, 'encrypt')
  const data = await subtle().encrypt(
    { name: KEY_CIPHER.name, iv: iv as BufferSource, additionalData: aad(backupId) },
    key,
    new TextEncoder().encode(JSON.stringify(plain)),
  )
  return {
    format: KEYS_FORMAT,
    version: 1,
    kdf: {
      name: KEY_KDF.name,
      hash: KEY_KDF.hash,
      iterations: KEY_KDF.iterations,
      salt: toBase64(salt),
    },
    cipher: { name: KEY_CIPHER.name, length: KEY_CIPHER.length, iv: toBase64(iv) },
    data: toBase64(new Uint8Array(data)),
  }
}

// A server's `headers` field is its whole set as one JSON text (8 values of 4096 characters,
// escaped): each value's own cap is `checkKeys`'.
const KeysPlainSchema = z.strictObject({
  providers: z.record(z.string().max(64), z.record(z.string().max(64), z.string().max(131_072))),
  mcpHeaders: z.record(z.string().max(64), z.record(z.string().max(64), z.string().max(8192))),
  // Version 4: there only where a site has values.
  siteHeaders: z
    .record(z.string().max(253), z.record(z.string().max(100), z.string().max(SITE_VALUE_MAX)))
    .optional(),
})

/**
 * The envelope as read from a file: checked, or `damaged`. `backupFormat`: the backup's (this
 * app's by default) - an envelope of another format is `damaged`.
 */
export const parseKeysEnvelope = (value: unknown, backupFormat = BACKUP_FORMAT): KeysEnvelope => {
  const parsed = envelopeSchema(keysFormatOf(backupFormat)).safeParse(value)
  if (!parsed.success) throw new KeysError('damaged', 'not the keys of a backup')
  const { kdf, cipher, data } = parsed.data
  let salt: Uint8Array, iv: Uint8Array, bytes: Uint8Array
  try {
    salt = fromBase64(kdf.salt)
    iv = fromBase64(cipher.iv)
    bytes = fromBase64(data)
  } catch {
    throw new KeysError('damaged', 'not base64')
  }
  if (salt.length !== KEY_KDF.saltBytes || iv.length !== KEY_CIPHER.ivBytes || bytes.length < 16)
    throw new KeysError('damaged', 'a salt, an IV or a ciphertext of the wrong size')
  return parsed.data
}

/**
 * The keys back, with the passphrase. A wrong passphrase and a changed file are one refusal
 * (`passphrase`): AES-GCM's tag cannot tell them apart, and nothing is opened either way.
 */
export const decryptKeys = async (
  envelope: KeysEnvelope,
  passphrase: string,
  backupId: string,
  backupFormat = BACKUP_FORMAT,
): Promise<KeysPlain> => {
  const checked = parseKeysEnvelope(envelope, backupFormat)
  const salt = fromBase64(checked.kdf.salt)
  const iv = fromBase64(checked.cipher.iv)
  const key = await deriveKey(passphrase, salt, checked.kdf.iterations, 'decrypt')
  let plain: ArrayBuffer
  try {
    plain = await subtle().decrypt(
      {
        name: KEY_CIPHER.name,
        iv: iv as BufferSource,
        additionalData: aad(backupId, checked.format),
      },
      key,
      fromBase64(checked.data) as BufferSource,
    )
  } catch {
    throw new KeysError('passphrase', 'the passphrase does not open these keys')
  }
  let value: unknown
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain))
  } catch {
    throw new KeysError('damaged', 'not JSON')
  }
  const parsed = KeysPlainSchema.safeParse(value)
  if (!parsed.success) throw new KeysError('damaged', 'not the keys of a backup')
  return parsed.data
}

/**
 * How hard a passphrase is to guess, as the dialog says it: `weak` under the minimum or with
 * little variety, `strong` from about 80 bits (five random words, or 16 mixed characters).
 * A rough estimate - length counts most, a character repeated or a run (`aaaa`, `1234`) little.
 */
export const passphraseStrength = (passphrase: string): 'weak' | 'fair' | 'strong' => {
  const p = passphrase.normalize('NFC')
  if ([...p].length < PASSPHRASE_MIN) return 'weak'
  const pool =
    (/[a-z]/.test(p) ? 26 : 0) +
    (/[A-Z]/.test(p) ? 26 : 0) +
    (/[0-9]/.test(p) ? 10 : 0) +
    (/[^A-Za-z0-9]/.test(p) ? 33 : 0)
  // Characters that add little: the same as the one before, or one step from it.
  let plain = 0
  const chars = [...p]
  for (let i = 1; i < chars.length; i++) {
    const step = (chars[i].codePointAt(0) ?? 0) - (chars[i - 1].codePointAt(0) ?? 0)
    if (Math.abs(step) <= 1) plain++
  }
  const distinct = new Set(chars).size
  const bits = (chars.length - plain * 0.75) * Math.log2(Math.max(pool, 2))
  if (distinct < 6 || bits < 50) return 'weak'
  return bits >= 80 ? 'strong' : 'fair'
}
