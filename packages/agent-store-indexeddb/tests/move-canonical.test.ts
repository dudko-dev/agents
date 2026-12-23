// What the move compares (move/canonical.ts): a record as plain JSON, its canonical text, and an
// order-free digest of a whole store.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Tally, canonicalJson, digestOf, plain, sourceDigest } from '../src/move/canonical.ts'

test('canonical text: keys sorted, no spaces, one spelling of a whole number', () => {
  assert.equal(
    canonicalJson(plain({ b: 1, a: [true, null, 'x'], c: { z: 1.0, y: 2 } })),
    '{"a":[true,null,"x"],"b":1,"c":{"y":2,"z":1}}',
  )
  assert.equal(canonicalJson(plain({ n: 1.0 })), canonicalJson(plain({ n: 1 })))
  assert.equal(canonicalJson(plain({ n: -0 })), '{"n":0}')
})

test('what JSON has no word for is written out, never dropped and never invented', () => {
  assert.deepEqual(plain(Number.NaN), { '@double': 'NaN' })
  assert.deepEqual(plain(Number.POSITIVE_INFINITY), { '@double': 'Infinity' })
  assert.deepEqual(plain(Number.NEGATIVE_INFINITY), { '@double': '-Infinity' })
  assert.deepEqual(plain(10n), { '@bigint': '10' })
  assert.deepEqual(plain(new Date(0)), { '@Date': '1970-01-01T00:00:00.000Z' })
  assert.deepEqual(plain(new Date(Number.NaN)), { '@Date': 'invalid' })
  assert.deepEqual(plain(new Uint8Array([1, 2, 3])), { '@bytes': 'AQID', '@kind': 'Uint8Array' })
  assert.deepEqual(plain(new Float32Array([1]).buffer), {
    '@bytes': 'AACAPw==',
    '@kind': 'ArrayBuffer',
  })
  assert.deepEqual(plain(new Map([['k', 1]])), { '@Map': [['k', 1]] })
  assert.deepEqual(plain(new Set([1, 2])), { '@Set': [1, 2] })
  assert.deepEqual(
    plain(() => 1),
    { '@unsupported': 'function' },
  )
  assert.deepEqual(plain(new (class Odd {})()), { '@unsupported': 'Odd' })
  assert.deepEqual(plain(undefined), null)
  assert.deepEqual(plain({ a: undefined, b: 1 }), { b: 1 })
  assert.deepEqual(plain([undefined]), [null])
  // A hole is an item: what is written and what is read back have the same number of them.
  // eslint-disable-next-line no-sparse-arrays
  assert.deepStrictEqual(plain([1, , 3]), [1, null, 3])
  // A person's key that looks like a tag is told from one.
  assert.deepStrictEqual(plain({ '@Date': 'x', '@@a': 1, a: 2 }), {
    '@@Date': 'x',
    '@@@a': 1,
    a: 2,
  })
  const loop: { self?: unknown } = {}
  loop.self = loop
  assert.deepEqual(plain(loop), { self: { '@cycle': 1 } })
})

test('a view that differs by anything differs in its digest', () => {
  const base = { id: 'a', n: 1, text: 'x', list: [1, 2] }
  const same = digestOf({ list: [1, 2], text: 'x', n: 1, id: 'a' })
  assert.equal(digestOf(base), same)
  for (const other of [
    { ...base, id: 'b' },
    { ...base, n: 2 },
    { ...base, text: 'y' },
    { ...base, list: [2, 1] },
    { ...base, extra: null },
    { id: 'a', n: 1, text: 'x' },
  ]) {
    assert.notEqual(digestOf(other), digestOf(base), JSON.stringify(other))
  }
})

test('a record is told from the same record under another key', async () => {
  assert.notEqual(await sourceDigest('a', { v: 1 }), await sourceDigest('b', { v: 1 }))
  assert.notEqual(await sourceDigest('a', { v: 1 }), await sourceDigest('a', { v: 2 }))
  assert.equal(await sourceDigest('a', { v: 1 }), await sourceDigest('a', { v: 1 }))
})

// The browser's own hash makes a record's digest: the same number as the package's, so a place
// saved by either is read by the other.
test('the digest of an old record is that of its view', async () => {
  for (const [key, value] of [
    ['a', { text: 'x'.repeat(100_000), n: 1 }],
    [
      ['b', 2],
      [null, true, 'ü🙂'],
    ],
    ['', ''],
  ] as const) {
    assert.equal(await sourceDigest(key, value), digestOf({ key, value }))
  }
})

test('a tally does not depend on the order, counts, and tells one record more or less', async () => {
  const digests = await Promise.all(['a', 'b', 'c', 'd'].map((k) => sourceDigest(k, { k })))
  const forward = new Tally()
  const backward = new Tally()
  for (const d of digests) forward.addDigest(d)
  for (const d of [...digests].reverse()) backward.addDigest(d)
  assert.equal(forward.toString(), backward.toString())
  assert.equal(forward.count, 4)
  assert.match(forward.hash, /^[0-9a-f]{64}$/)
  const fewer = new Tally()
  for (const d of digests.slice(1)) fewer.addDigest(d)
  assert.notEqual(fewer.toString(), forward.toString())
  // The same record twice is not the same as once: the count and the sum both tell.
  const twice = new Tally()
  twice.addDigest(digests[0]!)
  twice.addDigest(digests[0]!)
  const once = new Tally()
  once.addDigest(digests[0]!)
  assert.notEqual(twice.toString(), once.toString())
  assert.equal(new Tally().toString(), `0:${'0'.repeat(64)}`)
})
