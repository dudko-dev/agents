// A database the move makes (a new install has none of the old ones) or raises must be one the
// app's own code opens and reads: at the version it is raised to nothing else makes its stores.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openAgentWebDB, parseSkillMarkdown } from '@dudko.dev/agent-web'
import { ChatHistoryStore } from '@dudko.dev/agent-web-react'
import { IndexedDbStorage } from '@dudko.dev/agent-store-indexeddb'
import { OLD_DATABASES, OLD_SCHEMAS, moveFromIdb } from '@dudko.dev/agent-store-indexeddb/move'
import { STORAGE } from '../src/storage.ts'
import { useRaised } from '../src/state/versions.ts'

// Node has no Web Locks: one holder at a time is all this needs.
if (!('locks' in navigator))
  Object.defineProperty(navigator, 'locks', {
    value: {
      request: async (name: string, _: unknown, body: (lock: unknown) => unknown) => body({ name }),
    },
  })
Object.defineProperty(globalThis, 'localStorage', {
  value: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
})

const modelsDb = await import('../src/state/models-db.ts')
const clips = await import('../src/voice-clone/clips.ts')
const { FactsStore } = await import('../src/memory/store.ts')
const { IdbKnowledgeStore } = await import('../src/knowledge/db.ts')

/** The stores a database has, as it is. */
const storesOf = (name: string) =>
  new Promise<string[]>((resolve, reject) => {
    const req = indexedDB.open(name)
    req.onsuccess = () => {
      const names = [...req.result.objectStoreNames].sort()
      req.result.close()
      resolve(names)
    }
    req.onerror = () => reject(req.error)
  })

test('after a move of nothing every old database is one the app opens', async () => {
  const backend = await IndexedDbStorage.open(STORAGE.store, { broadcast: false })
  const report = await moveFromIdb({
    backend,
    parseSkill: parseSkillMarkdown,
    estimate: async () => ({ quota: 1e9, usage: 0 }),
  })
  assert.equal(report.createdDatabases.length, Object.keys(OLD_DATABASES).length)
  for (const [name, shapes] of Object.entries(OLD_SCHEMAS))
    assert.deepEqual(await storesOf(name), Object.keys(shapes).sort(), name)

  // As the old side of a switch build opens them, raised.
  useRaised(Object.keys(OLD_DATABASES))
  for (const name of [STORAGE.core, STORAGE.files, STORAGE.lessons, STORAGE.skills])
    await openAgentWebDB({ dbName: name, version: 4 })
  assert.deepEqual(await new ChatHistoryStore({ dbName: STORAGE.chats, version: 2 }).list(), [])
  const record = { provider: 'openai', listing: { at: 1, models: [] }, overrides: {} }
  await modelsDb.putModels(record as never)
  assert.deepEqual(await modelsDb.getModels('openai'), record)
  const notes = new FactsStore()
  await notes.load()
  assert.deepEqual(notes.list(), [])
  assert.equal(await clips.keptClip('nobody'), undefined)
  const index = new IdbKnowledgeStore(
    () => {},
    undefined,
    () => 3,
  )
  assert.deepEqual(await index.docs(), [])
})
