// What a start's first moments are painted from (`switch/look.ts`).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { serverEntries, setServers } from '../src/providers/servers.ts'
import { storageKey } from '../src/storage.ts'
import { keepLook, readLook } from '../src/switch/look.ts'

const items = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  },
})

test('the look is kept where the old copy says otherwise, and not where it says the same', () => {
  items.clear()
  items.set(storageKey('settings'), JSON.stringify({ appearance: 'paper' }))
  keepLook({ appearance: 'glass', language: 'auto' })
  assert.deepEqual(readLook(), { appearance: 'glass', language: 'auto' })
  keepLook({ appearance: 'paper', language: 'auto' })
  assert.equal(readLook(), undefined)
})

test('keeping it says nothing of the servers: the old copy is not the settings any more', () => {
  items.clear()
  items.set(storageKey('settings'), '{}')
  setServers([{ id: 'abc123', name: 'Mine' }])
  keepLook({ appearance: 'glass', language: 'auto' })
  assert.deepEqual(serverEntries(), [{ id: 'abc123', name: 'Mine' }])
})
