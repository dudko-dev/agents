import assert from 'node:assert/strict'
import { test } from 'node:test'
import { trimSlashes } from '../src/trim-slashes.ts'

test('trailing slashes go, the rest stays', () => {
  assert.equal(trimSlashes('http://127.0.0.1:4000///'), 'http://127.0.0.1:4000')
  assert.equal(trimSlashes('/v1'), '/v1')
  assert.equal(trimSlashes('///'), '')
  assert.equal(trimSlashes(''), '')
})

test('guard: a long run of slashes inside an address costs no time', () => {
  const url = `${'/'.repeat(200_000)}x`
  const started = Date.now()
  assert.equal(trimSlashes(url), url)
  assert.ok(Date.now() - started < 2000)
})
