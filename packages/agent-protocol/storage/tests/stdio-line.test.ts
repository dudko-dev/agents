// The stdio protocol's line writer: one JSON value per line, whatever reads the line.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { jsonLine } from '../src/contract.ts'

test('a protocol line escapes U+2028 / U+2029 and ends at its only line feed', () => {
  const value = { id: 1, text: 'a\u2028b\u2029c\nd\re' }
  const line = jsonLine(value)
  assert.equal(line.indexOf('\n'), line.length - 1)
  assert.ok(!/[\u2028\u2029\r]/.test(line))
  assert.deepEqual(JSON.parse(line), value)
})
