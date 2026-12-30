import assert from 'node:assert/strict'
import test from 'node:test'
import { createAuthenticate, hashOf, newToken } from '../src/people.ts'

test('guard: a token is its own caller, and nothing else is anybody', () => {
  const [a, b] = [newToken(), newToken()]
  const authenticate = createAuthenticate([
    { caller: { kind: 'person', id: 'anna' }, tokenSha256: hashOf(a) },
    { caller: { kind: 'operator', id: 'ops' }, tokenSha256: hashOf(b) },
  ])
  assert.deepEqual(authenticate(`Bearer ${a}`), { kind: 'person', id: 'anna' })
  assert.deepEqual(authenticate(`bearer ${b}`), { kind: 'operator', id: 'ops' })
  for (const wrong of [
    undefined,
    '',
    a,
    `Basic ${a}`,
    `Bearer ${newToken()}`,
    `Bearer ${a} ${b}`,
    `Bearer ${hashOf(a)}`,
    `Bearer ${a}x`,
  ])
    assert.equal(authenticate(wrong), undefined, String(wrong))
})

test('guard: a weak token is nobody’s, though its hash is in the config', () => {
  const authenticate = createAuthenticate([
    { caller: { kind: 'person', id: 'anna' }, tokenSha256: hashOf('secret') },
  ])
  assert.equal(authenticate('Bearer secret'), undefined)
})
