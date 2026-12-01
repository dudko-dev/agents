// The operator token is bound to the address it was saved with: one vault record, the token for
// that exact origin only; an address in localStorage that is not the record's is never sent it.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  parseConnection,
  serializeConnection,
  startupDecision,
  tokenForAddress,
} from '../src/binding.ts'

const saved = { url: 'https://executor.example.dev', token: 'tok-0123456789abcdef' }

test('guard: the saved token is handed out for its exact origin only', () => {
  assert.equal(tokenForAddress(saved, 'https://executor.example.dev'), saved.token)
  assert.equal(tokenForAddress(saved, 'https://executor.example.dev/'), saved.token)
  assert.equal(tokenForAddress(saved, 'https://executor.example.dev/v1/x?y'), saved.token)
  for (const other of [
    'https://evil.example',
    'http://executor.example.dev',
    'https://executor.example.dev:8443',
    'https://executor.example.dev.evil.example',
    'https://sub.executor.example.dev',
    'not a url',
    '',
  ]) {
    assert.equal(tokenForAddress(saved, other), undefined, other)
  }
  assert.equal(tokenForAddress(undefined, saved.url), undefined)
})

test('the vault record: url and token together; a bare token of an older Studio is not used', () => {
  assert.deepEqual(parseConnection(serializeConnection(saved)), saved)
  assert.equal(parseConnection('tok-0123456789abcdef'), undefined)
  assert.equal(parseConnection(JSON.stringify({ token: 'x' })), undefined)
  assert.equal(
    parseConnection(JSON.stringify({ url: 'javascript:alert(1)', token: 'x' })),
    undefined,
  )
  assert.equal(parseConnection(undefined), undefined)
})

test('guard: on open, another address in localStorage is asked about, never sent the token', () => {
  assert.deepEqual(startupDecision(saved, saved.url), { kind: 'connect', ...saved })
  assert.deepEqual(startupDecision(saved, undefined), { kind: 'connect', ...saved })
  assert.deepEqual(startupDecision(saved, 'https://evil.example'), {
    kind: 'ask',
    url: 'https://evil.example',
  })
  assert.deepEqual(startupDecision(undefined, 'https://evil.example'), { kind: 'none' })
})
