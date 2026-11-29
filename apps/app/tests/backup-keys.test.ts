import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  KEY_CIPHER,
  KEY_KDF,
  KeysError,
  PASSPHRASE_MIN,
  decryptKeys,
  encryptKeys,
  parseKeysEnvelope,
  passphraseStrength,
  type KeysEnvelope,
  type KeysPlain,
} from '../src/backup/keys.ts'
import { FAKE_HEADER, FAKE_KEY } from './helpers/backup.ts'

/**
 * The keys of a backup under a passphrase: PBKDF2-SHA256 (600 000 rounds, a 16-byte random salt)
 * → AES-GCM 256 (a 12-byte random IV), WebCrypto only. A wrong passphrase, a changed salt, IV or
 * ciphertext, and keys moved into another backup, all open nothing.
 */
const PASS = 'correct horse battery staple'
const ID = '0b0e9c1e-5f3a-4c47-9d37-3b0b6c7b2a11'
const OTHER_ID = '7f2a1d55-9a3c-4b8e-8d21-6c1f0e4b9a22'
const PLAIN: KeysPlain = {
  providers: { google: { apiKey: FAKE_KEY } },
  mcpHeaders: { 'srv-aaaa-0001': { Authorization: FAKE_HEADER } },
}
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64')
const unb64 = (text: string) => new Uint8Array(Buffer.from(text, 'base64'))

const refused = async (
  envelope: KeysEnvelope,
  code: KeysError['code'],
  passphrase = PASS,
  id = ID,
) =>
  assert.rejects(
    () => decryptKeys(envelope, passphrase, id),
    (err: unknown) => err instanceof KeysError && err.code === code,
  )

describe('the keys under a passphrase', () => {
  test('the file names PBKDF2-SHA256 with 600 000 rounds, a 16-byte salt, AES-GCM 256 and a 12-byte IV', async () => {
    const env = await encryptKeys(PLAIN, PASS, ID)
    assert.equal(env.kdf.name, 'PBKDF2')
    assert.equal(env.kdf.hash, 'SHA-256')
    assert.equal(env.kdf.iterations, 600_000)
    assert.ok(KEY_KDF.iterations >= 600_000)
    assert.equal(unb64(env.kdf.salt).length, 16)
    assert.equal(env.cipher.name, 'AES-GCM')
    assert.equal(env.cipher.length, 256)
    assert.equal(unb64(env.cipher.iv).length, 12)
    // Nothing of the keys in the clear, in any form.
    const text = JSON.stringify(env)
    for (const secret of [FAKE_KEY, FAKE_HEADER, b64(new TextEncoder().encode(FAKE_KEY))])
      assert.ok(!text.includes(secret), secret)
  })

  test('exactly those parameters: an independent WebCrypto derivation opens it', async () => {
    const env = await encryptKeys(PLAIN, PASS, ID)
    const material = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(PASS),
      'PBKDF2',
      false,
      ['deriveKey'],
    )
    const key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt: unb64(env.kdf.salt), iterations: 600_000 },
      material,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt'],
    )
    const plain = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: unb64(env.cipher.iv),
        additionalData: new TextEncoder().encode(`agent.dudko.dev/app-backup/keys/1/${ID}`),
      },
      key,
      unb64(env.data),
    )
    assert.deepEqual(JSON.parse(new TextDecoder().decode(plain)), PLAIN)
  })

  test('a fresh salt and IV every time', async () => {
    const [a, b] = await Promise.all([encryptKeys(PLAIN, PASS, ID), encryptKeys(PLAIN, PASS, ID)])
    assert.notEqual(a.kdf.salt, b.kdf.salt)
    assert.notEqual(a.cipher.iv, b.cipher.iv)
    assert.notEqual(a.data, b.data)
  })

  test('the right passphrase opens them; a wrong one does not', async () => {
    const env = await encryptKeys(PLAIN, PASS, ID)
    assert.deepEqual(await decryptKeys(env, PASS, ID), PLAIN)
    await refused(env, 'passphrase', 'correct horse battery stapl')
    await refused(env, 'passphrase', 'Correct horse battery staple')
  })

  test('a changed ciphertext, salt or IV opens nothing', async () => {
    const env = await encryptKeys(PLAIN, PASS, ID)
    const flip = (text: string, at = 0) => {
      const bytes = unb64(text)
      bytes[at] ^= 1
      return b64(bytes)
    }
    await refused({ ...env, data: flip(env.data) }, 'passphrase')
    await refused({ ...env, data: flip(env.data, unb64(env.data).length - 1) }, 'passphrase')
    await refused({ ...env, kdf: { ...env.kdf, salt: flip(env.kdf.salt) } }, 'passphrase')
    await refused({ ...env, cipher: { ...env.cipher, iv: flip(env.cipher.iv) } }, 'passphrase')
  })

  test("one backup's keys do not open inside another (bound to the manifest's id)", async () => {
    const env = await encryptKeys(PLAIN, PASS, ID)
    await refused(env, 'passphrase', PASS, OTHER_ID)
  })

  test('an envelope that is not one: refused before any work', () => {
    const good = {
      format: 'agent.dudko.dev/app-backup/keys',
      version: 1,
      kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: 600_000, salt: b64(new Uint8Array(16)) },
      cipher: { name: 'AES-GCM', length: 256, iv: b64(new Uint8Array(12)) },
      data: b64(new Uint8Array(32)),
    }
    assert.doesNotThrow(() => parseKeysEnvelope(good))
    const bad = (patch: (v: typeof good) => unknown) => {
      assert.throws(
        () => parseKeysEnvelope(patch(structuredClone(good))),
        (err: unknown) => err instanceof KeysError && err.code === 'damaged',
      )
    }
    // Rounds a file may ask for: never fewer, and not so many that the page hangs.
    bad((v) => ({ ...v, kdf: { ...v.kdf, iterations: 1000 } }))
    bad((v) => ({ ...v, kdf: { ...v.kdf, iterations: KEY_KDF.maxIterations + 1 } }))
    bad((v) => ({ ...v, kdf: { ...v.kdf, iterations: 1e12 } }))
    bad((v) => ({ ...v, kdf: { ...v.kdf, hash: 'SHA-1' } }))
    bad((v) => ({ ...v, cipher: { ...v.cipher, name: 'AES-CBC' } }))
    bad((v) => ({ ...v, cipher: { ...v.cipher, length: 128 } }))
    // A salt, an IV or a ciphertext of the wrong size.
    bad((v) => ({ ...v, kdf: { ...v.kdf, salt: b64(new Uint8Array(8)) } }))
    bad((v) => ({ ...v, cipher: { ...v.cipher, iv: b64(new Uint8Array(16)) } }))
    bad((v) => ({ ...v, data: b64(new Uint8Array(8)) }))
    bad((v) => ({ ...v, data: 'not base64!' }))
    bad((v) => ({ ...v, extra: true }))
    bad((v) => ({ ...v, version: 2 }))
    assert.equal(KEY_CIPHER.ivBytes, 12)
  })

  test(`a passphrase of at least ${PASSPHRASE_MIN} characters; the strength as said`, async () => {
    assert.equal(PASSPHRASE_MIN, 12)
    await assert.rejects(() => encryptKeys(PLAIN, 'short-pass1', ID))
    assert.equal(passphraseStrength(''), 'weak')
    assert.equal(passphraseStrength('Abc1!xyz'), 'weak')
    assert.equal(passphraseStrength('abcdefghijkl'), 'weak', 'a run')
    assert.equal(passphraseStrength('aaaaaaaaaaaaaaaa'), 'weak', 'one character')
    assert.equal(passphraseStrength('password1234'), 'weak')
    assert.equal(passphraseStrength('Tr0ub4dor&3x'), 'fair')
    assert.equal(passphraseStrength(PASS), 'strong')
    assert.equal(passphraseStrength('violet-anchor-ninety-glass-river'), 'strong')
  })
})
