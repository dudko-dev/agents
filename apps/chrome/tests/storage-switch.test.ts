import assert from 'node:assert/strict'
import { test } from 'node:test'
// @ts-expect-error - a plain .mjs script, no types
import { STORAGE_SWITCH, storageSwitchOf } from '../scripts/storage-switch.mjs'

test('guard: a release is built with the storage switch', () => {
  // Never back to 'off': people's browsers hold moved data, and a build without the switch is
  // refused it (MAINTAINERS.md, "The storage switch").
  assert.equal(STORAGE_SWITCH, 'on')
})

test('a build says nothing: what the committed line says', () => {
  assert.equal(storageSwitchOf({ store: false }), STORAGE_SWITCH)
  assert.equal(storageSwitchOf({ store: true }), STORAGE_SWITCH)
  assert.equal(storageSwitchOf({ store: false, asked: '' }), STORAGE_SWITCH)
})

test('a test or a local build may say otherwise', () => {
  assert.equal(storageSwitchOf({ store: false, asked: 'on' }), 'on')
  assert.equal(storageSwitchOf({ store: false, asked: 'off' }), 'off')
})

test("guard: the store's build takes the committed line only", () => {
  const other = STORAGE_SWITCH === 'off' ? 'on' : 'off'
  assert.throws(() => storageSwitchOf({ store: true, asked: other }), /committed/)
  assert.equal(storageSwitchOf({ store: true, asked: STORAGE_SWITCH }), STORAGE_SWITCH)
})

test("guard: a value that is neither 'on' nor 'off' is refused, never read as off", () => {
  for (const asked of ['1', 'true', 'ON', 'yes'])
    assert.throws(() => storageSwitchOf({ store: false, asked }), /'on' or 'off'/, asked)
})
