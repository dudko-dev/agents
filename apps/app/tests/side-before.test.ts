// The one read that comes before the choice of the store (`state/side.ts`): the look and the
// language of the first paint, as `localStorage` holds them.
//
// One process, one choice: the tests below run in order.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import 'fake-indexeddb/auto'
import { createMemoryBackend } from '../../../packages/agent-protocol/storage/reference/memory.ts'
import { readLocalSettings, readSettings } from '../src/state/settings.ts'
import { choosePortSide } from '../src/state/side.ts'
import { portStores } from '../src/storage/side.ts'
import { storageKey } from '../src/storage.ts'

const items = new Map([[storageKey('settings'), JSON.stringify({ v: 1, language: 'de' })]])
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  },
})

test('readLocalSettings reads localStorage and does not ask which store the app is on', () => {
  assert.equal(readLocalSettings().language, 'de')
  choosePortSide(portStores(createMemoryBackend()))
})

test('readSettings asks: from the choice on it is the ports that answer', () => {
  assert.equal(readSettings().language, 'auto')
})
