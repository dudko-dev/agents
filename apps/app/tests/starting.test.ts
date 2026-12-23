import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shownStatus } from '../src/agent/starting.ts'

const at = { running: false, reading: false, key: 'a', failed: undefined }

test('"idle" on the way to an agent reads as "initializing"', () => {
  assert.equal(shownStatus('idle', at), 'initializing')
  assert.equal(shownStatus('idle', { ...at, key: '', reading: true }), 'initializing')
  // Another model picked after one that could not be built.
  assert.equal(shownStatus('idle', { ...at, key: 'b', failed: 'a' }), 'initializing')
})

test('not with nothing to build, nor after a build that failed', () => {
  assert.equal(shownStatus('idle', { ...at, key: '' }), 'idle')
  assert.equal(shownStatus('idle', { ...at, failed: 'a' }), 'idle')
})

test('never over a run, nor over what the controller says of its own', () => {
  assert.equal(shownStatus('idle', { ...at, running: true }), 'idle')
  for (const status of ['ready', 'running', 'error', 'initializing'] as const)
    assert.equal(shownStatus(status, { ...at, reading: true }), status)
})
