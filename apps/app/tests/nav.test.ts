import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { HOME, entryOf } from '../src/nav.ts'

describe('a history entry of the app, read back from the browser', () => {
  test('a screen and its depth, as the app wrote them', () => {
    assert.deepEqual(entryOf({ screen: { name: 'settings' }, depth: 1 }), {
      screen: { name: 'settings' },
      depth: 1,
    })
    assert.deepEqual(entryOf({ screen: { name: 'tiers', provider: 'google' }, depth: 2 }), {
      screen: { name: 'tiers', provider: 'google' },
      depth: 2,
    })
    assert.deepEqual(entryOf({ screen: { name: 'connect', provider: 'qwen' }, depth: 2 }), {
      screen: { name: 'connect', provider: 'qwen' },
      depth: 2,
    })
    // A provider's own models (its card's Models), told apart from the roles across providers.
    assert.deepEqual(entryOf({ screen: { name: 'models', provider: 'anthropic' }, depth: 2 }), {
      screen: { name: 'models', provider: 'anthropic' },
      depth: 2,
    })
    assert.deepEqual(entryOf({ screen: { name: 'home' }, depth: 0 }), { screen: HOME, depth: 0 })
  })
  test("an earlier version's entries: start and chat are home, no depth is the first entry", () => {
    assert.deepEqual(entryOf({ screen: { name: 'chat' } }), { screen: HOME, depth: 0 })
    assert.deepEqual(entryOf({ screen: { name: 'start' } }), { screen: HOME, depth: 0 })
    assert.deepEqual(entryOf({ screen: { name: 'settings' } }), {
      screen: { name: 'settings' },
      depth: 0,
    })
    // The old key form's `from` is not carried.
    assert.deepEqual(
      entryOf({ screen: { name: 'connect', provider: 'openai', from: 'settings' } }),
      { screen: { name: 'connect', provider: 'openai' }, depth: 0 },
    )
  })
  test('nothing in a state is trusted: an unknown screen or provider is home, a bad depth is 0', () => {
    // A provider the app no longer offers: its key form is not a screen any more.
    assert.deepEqual(entryOf({ screen: { name: 'connect', provider: 'cloudflare' }, depth: 1 }), {
      screen: HOME,
      depth: 1,
    })
    assert.deepEqual(entryOf({ screen: { name: 'tiers' }, depth: 1 }), { screen: HOME, depth: 1 })
    assert.deepEqual(entryOf({ screen: { name: 'models' }, depth: 2 }), { screen: HOME, depth: 2 })
    assert.deepEqual(entryOf({ screen: { name: 'models', provider: 'cloudflare' }, depth: 2 }), {
      screen: HOME,
      depth: 2,
    })
    // What is read back is only what the app writes: no other field of a state is carried.
    assert.deepEqual(
      entryOf({ screen: { name: 'models', provider: 'google', tier: 'smart' }, depth: 2 }),
      { screen: { name: 'models', provider: 'google' }, depth: 2 },
    )
    assert.deepEqual(entryOf({ screen: { name: 'admin' }, depth: 3 }), { screen: HOME, depth: 3 })
    for (const depth of [-1, 1.5, '2', null, Number.NaN])
      assert.equal(entryOf({ screen: { name: 'settings' }, depth })?.depth, 0)
    // Not an entry of the app at all (another script's state, none): left alone.
    for (const state of [null, undefined, 'x', 7, {}, { screen: 'settings' }])
      assert.equal(entryOf(state), undefined)
  })
})
