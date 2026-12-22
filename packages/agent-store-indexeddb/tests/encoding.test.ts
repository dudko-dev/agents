// The encoding of the store's JSON columns (encoding.ts): `unplain` gives back what `plain` was
// given, whatever the keys of a person's own objects look like.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  encodeCopy,
  encodeStored,
  materialize,
  plain,
  unplain,
  unreadableIn,
} from '../src/encoding.ts'

/** Encoded, written as text and read back: what a JSON column does to it. */
const stored = (v: unknown): unknown => JSON.parse(JSON.stringify(plain(v)))
const back = (v: unknown): unknown => unplain(stored(v))

/** `v` with its kinds, keys and cycles spelled out, to compare two values exactly. */
const described = (v: unknown, path: object[] = []): unknown => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : ['number', String(v)]
  if (typeof v === 'bigint') return ['bigint', String(v)]
  if (v === undefined) return ['undefined']
  if (typeof v !== 'object' || v === null) return v
  const at = path.lastIndexOf(v)
  if (at >= 0) return ['cycle', path.length - at]
  const kind = Object.prototype.toString.call(v).slice(8, -1)
  if (v instanceof Date) return ['Date', String(v.getTime())]
  if (v instanceof RegExp) return ['RegExp', v.source, v.flags]
  if (v instanceof ArrayBuffer) return [kind, [...new Uint8Array(v)]]
  if (ArrayBuffer.isView(v)) {
    return [kind, [...new Uint8Array(v.buffer, v.byteOffset, v.byteLength)]]
  }
  path.push(v)
  try {
    if (Array.isArray(v)) return ['list', ...v.map((x) => described(x, path))]
    if (v instanceof Map) {
      return ['Map', ...[...v].map(([k, x]) => [described(k, path), described(x, path)])]
    }
    if (v instanceof Set) return ['Set', ...[...v].map((x) => described(x, path))]
    if (v instanceof Error) {
      return [
        'Error',
        Object.getPrototypeOf(v).constructor.name,
        v.name,
        v.message,
        v.stack ?? null,
        Object.hasOwn(v, 'cause') ? described(v.cause, path) : ['no cause'],
      ]
    }
    assert.equal(kind, 'Object')
    return ['object', ...Object.entries(v).map(([k, x]) => [k, described(x, path)])]
  } finally {
    path.pop()
  }
}

const same = (actual: unknown, expected: unknown, message?: string): void =>
  assert.deepEqual(described(actual), described(expected), message)

/** A seeded source of numbers in [0, 1) (mulberry32): a failing case can be made again. */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/** Keys a person's or a tool's own object may have, most of them looking like the encoding's. */
const KEYS = [
  'a',
  'b',
  'type',
  'name',
  '@',
  '@@',
  '@Date',
  '@@Date',
  '@double',
  '@bigint',
  '@bytes',
  '@kind',
  '@Map',
  '@Set',
  '@Error',
  '@RegExp',
  '@cycle',
  '@Blob',
  '@Unreadable',
  '@unsupported',
  '__proto__',
  'constructor',
  'toString',
]

/** A value made of what a structured clone holds (but for `undefined` and `-0`, see below). */
const value = (next: () => number): unknown => {
  const int = (n: number) => Math.floor(next() * n)
  const pick = <T>(list: T[]): T => list[int(list.length)]!
  const text = () => pick([...KEYS, '', 'é', '2026-01-01T00:00:00.000Z', 'AQID', 'invalid'])
  const leaf = (): unknown =>
    pick([
      () => null,
      () => next() < 0.5,
      () => int(2000) - 1000,
      () => (next() - 0.5) * 1e9,
      () => pick([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 2 ** 60]),
      text,
      () => BigInt(int(1000)) * 12345678901234567n,
      () => new Date(int(2_000_000_000) * 1000),
      () => new Date(Number.NaN),
      () => new RegExp(pick(['a+', '/', '@Date']), pick(['', 'g', 'iu'])),
      () => new Uint8Array(Array.from({ length: int(5) }, () => int(256))),
      () => new Float32Array([next(), Number.NaN]),
      () => new Int16Array([int(1000) - 500]),
      () => new BigInt64Array([-5n]),
      () => new DataView(new Uint8Array([1, int(256)]).buffer),
      () => new Uint8Array([int(256), 2, 3]).buffer,
      () => new Uint8Array([0, 1, int(256), 3, 4]).subarray(1, 4),
    ])()
  const make = (depth: number, up: object[]): unknown => {
    if (up.length > 0 && next() < 0.05) return pick(up)
    if (depth > 3 || next() < 0.4) return leaf()
    switch (int(6)) {
      case 0: {
        const list: unknown[] = []
        for (let i = int(4); i > 0; i -= 1) list.push(make(depth + 1, [...up, list]))
        return list
      }
      case 1: {
        const map = new Map<unknown, unknown>()
        for (let i = int(3); i > 0; i -= 1) {
          map.set(make(depth + 1, [...up, map]), make(depth + 1, [...up, map]))
        }
        return map
      }
      case 2: {
        const set = new Set<unknown>()
        for (let i = int(3); i > 0; i -= 1) set.add(make(depth + 1, [...up, set]))
        return set
      }
      case 3: {
        const Kind = pick([Error, TypeError, RangeError, SyntaxError])
        const error = new Kind(text())
        // Only a plain `Error` under a name of its own: a structured clone makes any other such
        // error an `Error`.
        if (Kind === Error && next() < 0.3) {
          Object.defineProperty(error, 'name', { value: 'Weird', writable: true })
        }
        if (next() < 0.5) {
          const cause = make(depth + 1, [...up, error])
          Object.defineProperty(error, 'cause', { value: cause, writable: true })
        }
        return error
      }
      default: {
        const object: Record<string, unknown> = {}
        for (let i = int(4); i > 0; i -= 1) {
          Object.defineProperty(object, pick(KEYS), {
            value: make(depth + 1, [...up, object]),
            enumerable: true,
            writable: true,
            configurable: true,
          })
        }
        return object
      }
    }
  }
  return make(0, [])
}

test('property: whatever a clone holds comes back from the text of the column as it was', () => {
  for (let seed = 1; seed <= 20_000; seed += 1) {
    const v = value(random(seed))
    const written = plain(v)
    assert.deepEqual(JSON.parse(JSON.stringify(written)), written, `seed ${seed}: not plain JSON`)
    same(back(v), v, `seed ${seed}`)
    assert.deepEqual(plain(back(v)), written, `seed ${seed}: written again, not the same`)
  }
})

test('an object of a person’s own with keys like a tag comes back as it was, never as the tag', () => {
  const own = [
    { '@Date': '2026-01-01T00:00:00.000Z' },
    { '@bytes': 'AQID', '@kind': 'Uint8Array' },
    { '@double': 'NaN' },
    { '@bigint': '10' },
    { '@Map': [] },
    { '@Set': [1] },
    { '@Error': { name: 'Error', message: 'm' } },
    { '@RegExp': { source: 'a', flags: '' } },
    { '@cycle': 1 },
    { '@Blob': 'AQID', type: 'text/plain' },
    { '@Unreadable': { error: 'NotReadableError' } },
    { '@unsupported': 'function' },
    { '@@Date': 1, '@Date': 2 },
    JSON.parse('{"__proto__": {"@Date": 1}}') as object,
  ]
  for (const v of own) {
    same(back(v), v, JSON.stringify(v))
    same(back([{ deep: v }]), [{ deep: v }], JSON.stringify(v))
  }
  // Written with one more "@": no key of a person's own is a tag's.
  assert.deepEqual(plain({ '@Date': 1, '@@': 2, at: 3 }), { '@@Date': 1, '@@@': 2, at: 3 })
})

test('the two things that do not come back: an absent value and the sign of zero', () => {
  same(back({ a: undefined, b: [undefined], c: -0 }), { b: [null], c: 0 })
  // In the value itself, not only in its text: a backend that keeps -0 gives what a text one does.
  assert.ok(Object.is(plain(-0), 0))
  // A hole in a list is an item, as JSON writes it.
  // eslint-disable-next-line no-sparse-arrays
  same(back([1, , 3]), [1, null, 3])
})

test('a marker that stands for nothing that can be made again stays as it is', () => {
  for (const marker of [
    { '@unsupported': 'function' },
    { '@Unreadable': { error: 'NotReadableError', size: 1, type: '' } },
    { '@cycle': 3 },
    { '@cycle': 0 },
    { '@bytes': 'not base64!', '@kind': 'Uint8Array' },
    { '@Blob': 'not base64!', type: '' },
    { '@Date': 'x', other: 1 },
  ]) {
    assert.deepEqual(unplain(marker), 'other' in marker ? marker : { ...marker })
  }
  assert.deepEqual(
    plain(() => 0),
    { '@unsupported': 'function' },
  )
  assert.deepEqual(plain(Symbol('s')), { '@unsupported': 'symbol' })
  assert.deepEqual(plain(new WeakMap()), { '@unsupported': 'WeakMap' })
})

test('a Blob and a File come back with their bytes, type, name and time; objects like them do not', async () => {
  const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })
  const file = new File(['text'], 'a.txt', { type: 'text/plain', lastModified: 123 })
  const written = JSON.parse(
    JSON.stringify(plain(await materialize({ blob, list: [file], not: { '@Blob': 'AQID' } }))),
  )
  const read = unplain(written) as { blob: Blob; list: File[]; not: object }
  assert.ok(read.blob instanceof Blob)
  assert.equal(read.blob.type, 'image/png')
  assert.deepEqual([...new Uint8Array(await read.blob.arrayBuffer())], [1, 2, 3])
  const [f] = read.list
  assert.ok(f instanceof File)
  assert.deepEqual(
    [f.name, f.type, f.lastModified, await f.text()],
    ['a.txt', 'text/plain', 123, 'text'],
  )
  assert.deepEqual(read.not, { '@Blob': 'AQID' })
  // The same through a copy of the caller's own.
  const copy = (await encodeCopy({ blob })) as { blob: object }
  assert.deepEqual(copy.blob, { '@Blob': 'AQID', type: 'image/png' })
})

test('a Blob that cannot be read fails the write, as a put of it does; an object like the mark does not', async () => {
  class Lost extends Blob {
    override async arrayBuffer(): Promise<ArrayBuffer> {
      throw new DOMException('gone', 'NotReadableError')
    }
  }
  await assert.rejects(encodeCopy({ a: [new Lost(['x'])] }), { name: 'NotReadableError' })
  const look = { '@Unreadable': { error: 'NotReadableError' } }
  assert.equal(unreadableIn(await materialize(look)), null)
  assert.deepEqual(await encodeCopy(look), { '@@Unreadable': { error: 'NotReadableError' } })
})

test('materialize keeps cycles and every key', async () => {
  const v: Record<string, unknown> = JSON.parse('{"__proto__": 1}') as Record<string, unknown>
  v.self = v
  v.list = [v]
  same(back(await materialize(v)), v)
  same(back(await encodeStored(v).then((p) => unplain(p))), v)
})

test('encodeStored takes the value as it is at the call, and refuses what a put refuses', async () => {
  const v = { list: [1], at: new Date(0) }
  const written = encodeStored(v)
  v.list.push(2)
  v.at.setTime(1)
  same(unplain(await written), { list: [1], at: new Date(0) })
  await assert.rejects(encodeStored({ f: () => 0 }), { name: 'DataCloneError' })
  await assert.rejects(encodeStored([Symbol('s')]), { name: 'DataCloneError' })
})
