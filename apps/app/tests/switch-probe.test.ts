// What a start finds of the old data (`switch/probe.ts`): only by reading.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newestOfOld, probeOld, raisedAmong } from '../src/switch/probe.ts'
import { storageKey } from '../src/storage.ts'

const items = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  value: { getItem: (key: string) => items.get(key) ?? null },
})

/** A database at `version`, with `rows` put into `store` (made where it is not there). */
const write = (name: string, version: number, store?: string, ...rows: object[]) =>
  new Promise<void>((resolve, reject) => {
    const req = indexedDB.open(name, version)
    req.onupgradeneeded = () => {
      if (store && !req.result.objectStoreNames.contains(store))
        req.result.createObjectStore(store, { autoIncrement: true })
    }
    req.onsuccess = () => {
      const db = req.result
      if (!store || !rows.length) {
        db.close()
        return resolve()
      }
      const t = db.transaction(store, 'readwrite')
      for (const row of rows) t.objectStore(store).add(row)
      t.oncomplete = () => {
        db.close()
        resolve()
      }
      t.onerror = () => reject(t.error)
    }
    req.onerror = () => reject(req.error)
  })

const databases = async () => (await indexedDB.databases()).map((d) => d.name!).sort()

test('where there is nothing, nothing is found and nothing is made', async () => {
  assert.deepEqual(await probeOld(), {
    data: { raised: false, previous: false, records: false },
    versions: {},
    left: false,
    halfMade: [],
  })
  assert.deepEqual(await databases(), [])
  assert.equal(await newestOfOld(), undefined)
  assert.deepEqual(await databases(), [])
})

test('the databases of the release before: their records, and no version raised', async () => {
  await write('agent-app', 3, 'secrets')
  await write('agent-app-chats', 1, 'chats', { updatedAt: 5 }, { updatedAt: 9 }, { updatedAt: 7 })
  const found = await probeOld()
  assert.deepEqual(found.data, { raised: false, previous: true, records: true })
  assert.deepEqual(found.versions, { 'agent-app': 3, 'agent-app-chats': 1 })
  assert.equal(found.left, false)
  assert.equal(await newestOfOld(), 9)
  assert.deepEqual(raisedAmong(found.versions), [])
})

test('a key in the vault, or the settings, is what is left of a person', async () => {
  items.set(storageKey('settings'), '{}')
  assert.equal((await probeOld()).left, true)
  items.clear()
  await write('agent-app', 3, 'secrets', { sealed: 'x' })
  assert.equal((await probeOld()).left, true)
})

test('records not asked for: none is counted, the rest is as found', async () => {
  const asked = await probeOld()
  assert.equal(asked.data.records, true)
  assert.deepEqual(await probeOld({ countRecords: false }), {
    ...asked,
    data: { ...asked.data, records: false },
  })
})

test('raised by the move, all or some', async () => {
  await write('agent-app', 4)
  let found = await probeOld()
  assert.deepEqual(found.data, { raised: true, previous: true, records: true })
  assert.deepEqual(raisedAmong(found.versions), ['agent-app'])
  await write('agent-app-chats', 2)
  found = await probeOld()
  assert.deepEqual(found.data, { raised: true, previous: false, records: true })
  assert.deepEqual(raisedAmong(found.versions), ['agent-app', 'agent-app-chats'])
})
