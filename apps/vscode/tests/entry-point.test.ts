// Where the chat is found (`src/entry-point.ts`): the status bar entry and the first run.
import assert from 'node:assert/strict'
import test from 'node:test'
import { shouldOpenOnFirstRun, statusBarEntryShown } from '../src/entry-point.ts'

test('the status bar entry: on unless switched off', () => {
  assert.equal(statusBarEntryShown(undefined), true)
  assert.equal(statusBarEntryShown(true), true)
  assert.equal(statusBarEntryShown(false), false)
})

test('the chat opens by itself once after the install - never again, in a test run or on an update', () => {
  assert.equal(shouldOpenOnFirstRun(undefined, false, false), true)
  assert.equal(shouldOpenOnFirstRun(true, false, false), false)
  assert.equal(shouldOpenOnFirstRun(undefined, true, false), false)
  // An update: the chat was set up before the mark existed.
  assert.equal(shouldOpenOnFirstRun(undefined, false, true), false)
})
