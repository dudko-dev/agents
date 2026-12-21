// The order of keys (order.ts, keys.ts): IndexedDB compares by UTF-16 code unit, the contract by
// code point, and the remap makes the first the second.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ck, compareKeyed, keepsOrder, prefixUpperBound } from '../src/order.ts'
import { keyOfParts, top } from '../src/keys.ts'
import { compareCodePoints } from '../src/ports.ts'
import { rng } from './support.ts'

// By the UTF-8 bytes: what the contract means by "code point order", asked of the platform.
const byBytes = (a: string, b: string): number =>
  Math.sign(Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8')))

// The characters where the two orders disagree, and their neighbours.
const SAMPLE = [
  '\u0000',
  'a',
  'z',
  '\u00e9',
  '\u07ff',
  '\u0800',
  '\ud7ff',
  '\ue000',
  '\uf8ff',
  '\uffff',
  '\u{10000}',
  '\u{1f600}',
  '\u{10ffff}',
]

test('code units are NOT code points: the raw `<` of JavaScript gets the surrogate case wrong', () => {
  // U+1F600 is above U+FFFF by code point and below U+E000 by code unit.
  assert.ok('\u{1f600}' < '\ue000')
  assert.ok(compareCodePoints('\u{1f600}', '\ue000') > 0)
})

test('compareCodePoints is the order of the UTF-8 bytes', () => {
  for (const a of SAMPLE) {
    for (const b of SAMPLE) {
      assert.equal(
        Math.sign(compareCodePoints(a, b)),
        byBytes(a, b),
        `${a.codePointAt(0)} ${b.codePointAt(0)}`,
      )
    }
  }
})

test('a string of characters below U+D800 is its own key part', () => {
  for (const s of ['', 'abc', 'dir/sub/file.txt', 'é日本語', '\ud7ff']) assert.equal(ck(s), s)
})

test('the keyed order is the contract order, for every pair of the sample', () => {
  for (const a of SAMPLE) {
    for (const b of SAMPLE) {
      assert.ok(
        keepsOrder(a, b),
        `U+${a.codePointAt(0)!.toString(16)} U+${b.codePointAt(0)!.toString(16)}`,
      )
      assert.equal(Math.sign(compareKeyed(a, b)), byBytes(a, b))
    }
  }
})

test('the remap is a bijection: no two strings meet', () => {
  const seen = new Map<string, string>()
  for (const a of SAMPLE) {
    for (const b of SAMPLE) {
      const s = a + b
      const k = ck(s)
      assert.ok(!seen.has(k) || seen.get(k) === s, `${s} and ${seen.get(k)} meet`)
      seen.set(k, s)
    }
  }
})

test('random strings of awkward characters sort by the contract through the keys', () => {
  const next = rng(99)
  const alphabet = [...SAMPLE, 'b', 'c', '/', '%', ' ']
  const pick = (): string => {
    let s = ''
    for (let n = Math.floor(next() * 5); n > 0; n -= 1)
      s += alphabet[Math.floor(next() * alphabet.length)]!
    return s
  }
  const strings = Array.from({ length: 800 }, pick)
  const keyed = [...strings].sort((a, b) => (ck(a) < ck(b) ? -1 : ck(a) > ck(b) ? 1 : 0))
  const bytes = [...strings].sort((a, b) => byBytes(a, b))
  assert.deepEqual(keyed, bytes)
})

test('prefixUpperBound: the least string above every string that starts with the prefix', () => {
  assert.equal(prefixUpperBound('abc'), 'abd')
  assert.equal(prefixUpperBound('a\u{10ffff}'), 'b')
  assert.equal(prefixUpperBound('\u{10ffff}'), null)
  assert.equal(prefixUpperBound(''), null)
  // Past the last character below the surrogates comes the first above them.
  assert.equal(prefixUpperBound('\ud7ff'), '\ue000')
  for (const p of ['a', 'ab/', '\u{1f600}', '\ue000', '\uffff']) {
    const u = prefixUpperBound(p)!
    for (const tail of ['', 'x', '\u{10ffff}', '\u{10ffff}\u{10ffff}']) {
      assert.ok(compareCodePoints(p + tail, u) < 0, `${p}${tail} < ${u}`)
    }
    assert.ok(compareCodePoints(p, u) < 0)
  }
})

test('key parts: a string is remapped, a number stays, `top` is an array above both', () => {
  assert.deepEqual(keyOfParts(['o', 'a', 1.5, -2]), ['o', 'a', 1.5, -2])
  assert.deepEqual(keyOfParts(['o', top]), ['o', []])
  assert.deepEqual(keyOfParts(['\u{1f600}']), [ck('\u{1f600}')])
  assert.throws(() => keyOfParts([{} as never]), /not a key part/)
})
