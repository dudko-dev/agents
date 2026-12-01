// The in-browser mode is the default, and in it a saved executor connection is never used: nothing
// goes to an executor until the person switches to the executor mode.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { executorStartup, initialMode, parseMode } from '../src/mode.ts'

const saved = { url: 'https://executor.example.dev', token: 'tok-0123456789abcdef' }

test('a first visit, or anything but "executor" stored, works in this browser', () => {
  assert.equal(parseMode(null), 'local')
  assert.equal(parseMode(undefined), 'local')
  assert.equal(parseMode(''), 'local')
  assert.equal(parseMode('local'), 'local')
  assert.equal(parseMode('Executor'), 'local')
  assert.equal(parseMode('executor '), 'local')
  assert.equal(parseMode('executor'), 'executor')
})

test('guard: in the in-browser mode a saved connection is not used - no executor is contacted', () => {
  assert.deepEqual(executorStartup('local', saved, undefined), { kind: 'none' })
  assert.deepEqual(executorStartup('local', saved, saved.url), { kind: 'none' })
  assert.deepEqual(executorStartup('local', saved, 'https://other.example'), { kind: 'none' })
})

test('in the executor mode the binding decides, as before', () => {
  assert.deepEqual(executorStartup('executor', saved, undefined), {
    kind: 'connect',
    url: saved.url,
    token: saved.token,
  })
  assert.deepEqual(executorStartup('executor', saved, 'https://other.example'), {
    kind: 'ask',
    url: 'https://other.example',
  })
  assert.deepEqual(executorStartup('executor', undefined, saved.url), { kind: 'none' })
})

test('the opening mode: a stored choice wins; with none, a saved executor connection opens there', () => {
  // A first visit: this browser.
  assert.equal(initialMode(undefined, false), 'local')
  // Someone who connected before the two modes existed: their executor, as before.
  assert.equal(initialMode(undefined, true), 'executor')
  // Once a choice is stored it wins, whatever the vault holds.
  assert.equal(initialMode('local', true), 'local')
  assert.equal(initialMode('executor', false), 'executor')
  assert.equal(initialMode('garbage', true), 'local')
  assert.equal(initialMode('', true), 'local')
})
