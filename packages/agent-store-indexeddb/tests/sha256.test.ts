// The synchronous SHA-256 (sha256.ts) against node:crypto: every length around a block edge, input
// cut at every kind of place, a big input, and the rules of the class.
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { Sha256, sha256Hex, sha256HexAsync } from '../src/sha256.ts'
import { rng } from './support.ts'

const reference = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex')

test('known answers', () => {
  assert.equal(
    sha256Hex(new Uint8Array(0)),
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  )
  assert.equal(
    sha256Hex(new TextEncoder().encode('abc')),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  )
})

test('every length from 0 to 300 is what node:crypto says', () => {
  const source = randomBytes(300)
  for (let n = 0; n <= 300; n += 1) {
    const data = source.subarray(0, n)
    assert.equal(sha256Hex(data), reference(data), `length ${n}`)
  }
})

test('the lengths at a block edge (55, 56, 63, 64, 65, 119, 120, 127, 128) and a few above', () => {
  for (const n of [55, 56, 57, 63, 64, 65, 119, 120, 121, 127, 128, 129, 1023, 1024, 4097]) {
    const data = randomBytes(n)
    assert.equal(sha256Hex(data), reference(data), `length ${n}`)
  }
})

test('the same answer however the input is cut', () => {
  const next = rng(7)
  for (let round = 0; round < 60; round += 1) {
    const data = randomBytes(Math.floor(next() * 700))
    const hash = new Sha256()
    let at = 0
    while (at < data.length) {
      const take = 1 + Math.floor(next() * 150)
      hash.update(data.subarray(at, at + take))
      at += take
    }
    assert.equal(hash.hex(), reference(data), `round ${round}`)
  }
})

test('one byte at a time', () => {
  const data = randomBytes(200)
  const hash = new Sha256()
  for (const b of data) hash.update(Uint8Array.of(b))
  assert.equal(hash.hex(), reference(data))
})

test('a megabyte, in parts of 1 MiB - 7 bytes (the size a blob part may have)', () => {
  const data = randomBytes(3 * 1024 * 1024 + 11)
  const hash = new Sha256()
  const part = 1024 * 1024 - 7
  for (let at = 0; at < data.length; at += part) hash.update(data.subarray(at, at + part))
  assert.equal(hash.hex(), reference(data))
})

test('a view into a bigger buffer is hashed by its own bytes', () => {
  const big = randomBytes(500)
  const view = big.subarray(100, 333)
  assert.equal(sha256Hex(view), reference(Buffer.from(view)))
})

test('a finished hash refuses more input, and answers the same twice', () => {
  const hash = new Sha256().update(new TextEncoder().encode('abc'))
  const first = hash.hex()
  assert.equal(hash.hex(), first)
  assert.throws(() => hash.update(new Uint8Array(1)), /finished/)
})

test("by the browser's own hash, or without one: the same digits", async () => {
  const data = Uint8Array.from({ length: 70_000 }, (_, i) => (i * 31) % 256)
  // A view into a larger buffer: only its own bytes.
  const part = data.subarray(7, 65_543)
  assert.equal(await sha256HexAsync(part), reference(part))
  const own = Object.getOwnPropertyDescriptor(globalThis, 'crypto')!
  Object.defineProperty(globalThis, 'crypto', { value: {}, configurable: true })
  try {
    assert.equal(await sha256HexAsync(part), reference(part))
  } finally {
    Object.defineProperty(globalThis, 'crypto', own)
  }
})
