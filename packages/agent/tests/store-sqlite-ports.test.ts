// The copy of the port types (src/store-sqlite/ports.ts) says what the contract says, and what the
// other TypeScript backend's copy says (packages/agent-store-indexeddb: the Node package takes no
// dependency on the browser's store).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as contract from '../../agent-protocol/storage/src/contract.ts'
import * as other from '../../agent-store-indexeddb/src/ports.ts'
import * as ports from '../src/store-sqlite/ports.ts'

const NUMBERS = [
  'STORAGE_PROTOCOL_VERSION',
  'SCHEMA_VERSION',
  'DEFAULT_OWNER',
  'INLINE_MAX_BYTES',
  'BLOB_GRACE_MS',
  'PAGE_DEFAULT',
  'PAGE_MAX',
] as const

test('the numbers and the error codes are the contract’s', () => {
  for (const name of NUMBERS) assert.equal(ports[name], contract[name], name)
  const spec = JSON.parse(
    readFileSync(new URL('../../agent-protocol/storage/spec/ports.json', import.meta.url), 'utf8'),
  ) as { errors: Record<string, string>; 'x-protocol-version': string; 'x-schema-version': number }
  assert.equal(ports.STORAGE_PROTOCOL_VERSION, spec['x-protocol-version'])
  assert.equal(ports.SCHEMA_VERSION, spec['x-schema-version'])
  const codes = new Set<string>(Object.values(ports.ErrorCode))
  for (const code of Object.keys(spec.errors)) assert.ok(codes.has(code), code)
  // The two of this backend's own.
  assert.deepEqual(
    [...codes].filter((c) => !Object.hasOwn(spec.errors, c)),
    ['store_unusable', 'internal'],
  )
})

const STRINGS = [
  '',
  'a',
  'A-b_c.d~e',
  'a b/c%d:e?f#g',
  '%',
  '%00',
  'line\nbreak\u0000\u007f',
  'é и 中 \u2028',
  '\u{1f600}',
  '\ue000',
  '\ud800',
  'x'.repeat(1024),
  'x'.repeat(1025),
  '%'.repeat(400),
  '\u{1f600}'.repeat(1100),
  'msg-1',
  'QUJD',
  'QUI=',
  'QQ==',
  'QQ=',
  'QUJD====',
  'QU=D',
  'QUJ!',
]

test('the two copies of the port types agree', () => {
  for (const name of [...NUMBERS, 'ID_MAX_CHARS'] as const) {
    assert.equal(ports[name], other[name], name)
  }
  for (const [name, code] of Object.entries(ports.ErrorCode)) {
    assert.equal(other.ErrorCode[name as keyof typeof other.ErrorCode] ?? code, code, name)
  }
  for (const [name, code] of Object.entries(other.ErrorCode)) {
    assert.equal(ports.ErrorCode[name as keyof typeof ports.ErrorCode] ?? code, code, name)
  }
  for (const a of STRINGS) {
    assert.equal(ports.encodeRefPart(a), other.encodeRefPart(a), a.slice(0, 40))
    assert.equal(ports.legacyId(a), other.legacyId(a), a.slice(0, 40))
    assert.equal(ports.isBase64(a), other.isBase64(a), a.slice(0, 40))
    assert.deepEqual(
      ports.base64ToBytes(a) && [...ports.base64ToBytes(a)!],
      other.base64ToBytes(a) && [...other.base64ToBytes(a)!],
      a.slice(0, 40),
    )
    for (const b of STRINGS) {
      assert.equal(
        Math.sign(ports.compareCodePoints(a, b)),
        Math.sign(other.compareCodePoints(a, b)),
      )
    }
  }
  assert.equal(ports.refId('a/b', 'c d'), other.refId('a/b', 'c d'))
  const bytes = new Uint8Array(70_000).map((_, i) => (i * 31) % 256)
  for (const n of [0, 1, 2, 3, 70_000]) {
    const part = bytes.subarray(0, n)
    assert.equal(ports.bytesToBase64(part), other.bytesToBase64(part), String(n))
  }
  const values: unknown[] = [null, 0, 1, '1', true, [], [1], [1, 2], {}, { a: 1 }, { a: [1] }]
  for (const a of values) {
    for (const b of values) {
      const copy = structuredClone(b)
      assert.equal(ports.jsonEquals(a, copy), other.jsonEquals(a, copy), JSON.stringify([a, b]))
    }
  }
})
