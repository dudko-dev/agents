// The contract's own helpers in ports.ts: legacy ids (held to fixtures/legacy/ids.json, made apart
// from the code), reference ids, the bytes of base64.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  base64ToBytes,
  bytesToBase64,
  ID_MAX_CHARS,
  isBase64,
  jsonEquals,
  legacyId,
  refId,
} from '../src/ports.ts'
import { fromContract, rng, STORAGE_DIR } from './support.ts'

interface Case {
  note: string
  key?: string
  id?: string
  keyParts?: [string, number][]
  idParts?: [string, number][]
}

const cases = (
  JSON.parse(readFileSync(join(STORAGE_DIR, 'fixtures/legacy/ids.json'), 'utf8')) as {
    cases: Case[]
  }
).cases.map((c) => {
  const text = (whole: string | undefined, parts: [string, number][] | undefined): string =>
    whole ?? parts!.map(([s, n]) => s.repeat(n)).join('')
  return { note: c.note, key: text(c.key, c.keyParts), id: text(c.id, c.idParts) }
})

test('every key of the fixture list has the id the list gives', () => {
  assert.ok(cases.length >= 20)
  for (const c of cases) assert.equal(legacyId(c.key), c.id, c.note)
})

test('an id is an id of the model: 1..1024 characters', () => {
  for (const c of cases) {
    const n = [...legacyId(c.key)].length
    assert.ok(n >= 1 && n <= ID_MAX_CHARS, c.note)
  }
})

test('legacyId and refId are the reference ones, on awkward text', async () => {
  const reference = await fromContract<{
    legacyId: (k: string) => string
    refId: (...p: string[]) => string
  }>('src/contract.ts')
  const next = rng(5)
  const alphabet = ['a', 'b', '%', '/', '\n', '\u0000', '\u007f', 'é', '日', '\u{1f600}', ' ', '~']
  for (let i = 0; i < 400; i += 1) {
    let key = ''
    for (let n = Math.floor(next() * 12); n > 0; n -= 1) {
      key += alphabet[Math.floor(next() * alphabet.length)]!
    }
    assert.equal(legacyId(key), reference.legacyId(key), JSON.stringify(key))
    assert.equal(refId(key, 'x'), reference.refId(key, 'x'), JSON.stringify(key))
  }
  const long = 'k'.repeat(2000)
  assert.equal(legacyId(long), reference.legacyId(long))
  const longMixed = '%'.repeat(600) + '日'.repeat(700)
  assert.equal(legacyId(longMixed), reference.legacyId(longMixed))
})

test('base64 is what node says, both ways, and the checks agree', () => {
  const next = rng(3)
  for (let n = 0; n < 200; n += 1) {
    const bytes = randomBytes(n)
    const text = Buffer.from(bytes).toString('base64')
    assert.equal(bytesToBase64(bytes), text)
    assert.deepEqual(base64ToBytes(text), new Uint8Array(bytes))
    assert.ok(isBase64(text))
  }
  // A big one, over several chunks.
  const big = randomBytes(200_001)
  assert.equal(bytesToBase64(big), Buffer.from(big).toString('base64'))
  assert.deepEqual(base64ToBytes(bytesToBase64(big)), new Uint8Array(big))
  const pattern = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/
  const alphabet = 'AZaz09+/=- _'
  for (let i = 0; i < 2000; i += 1) {
    let s = ''
    for (let n = Math.floor(next() * 10); n > 0; n -= 1) {
      s += alphabet[Math.floor(next() * alphabet.length)]!
    }
    assert.equal(isBase64(s), pattern.test(s), JSON.stringify(s))
    assert.equal(base64ToBytes(s) !== null, pattern.test(s), JSON.stringify(s))
  }
})

test('jsonEquals is deep equality of JSON values, key order aside', () => {
  assert.ok(jsonEquals({ a: [1, { b: null }], c: 'x' }, { c: 'x', a: [1, { b: null }] }))
  assert.ok(!jsonEquals({ a: 1 }, { a: 1, b: 2 }))
  assert.ok(!jsonEquals([1, 2], [2, 1]))
  assert.ok(!jsonEquals({ a: undefined }, { b: undefined }))
  assert.ok(!jsonEquals([], {}))
  assert.ok(!jsonEquals(null, {}))
})
