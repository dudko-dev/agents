// A database deleted elsewhere is not made anew by a page that had it (`switch/keep-deleted.ts`).
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openAgentWebDB } from '@dudko.dev/agent-web'
import { keepDeleted } from '../src/switch/keep-deleted.ts'
import { STORAGE } from '../src/storage.ts'

const names = async () => (await indexedDB.databases()).map((d) => d.name).sort()

const gone = (name: string) =>
  new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(name)
    req.onsuccess = () => resolve()
    req.onerror = () => reject(req.error)
  })

const opened = (name: string, version?: number) =>
  new Promise<string>((resolve) => {
    const req = indexedDB.open(name, version)
    req.onupgradeneeded = () => {
      try {
        req.result.createObjectStore('s')
      } catch {
        /* the upgrade was aborted before this */
      }
    }
    req.onsuccess = () => {
      req.result.close()
      resolve('opened')
    }
    req.onerror = (event) => {
      event.preventDefault()
      resolve(req.error!.name)
    }
  })

test('an open that would make a deleted database anew fails, for the core too', async () => {
  await openAgentWebDB({ dbName: STORAGE.core, version: 4 })
  await opened(STORAGE.knowledge, 4)
  await opened(STORAGE.chats, 2)
  keepDeleted([STORAGE.core, STORAGE.knowledge, STORAGE.chats])
  // There still: opened as ever.
  assert.equal(await opened(STORAGE.chats, 2), 'opened')

  for (const name of [STORAGE.core, STORAGE.knowledge, STORAGE.chats]) await gone(name)
  assert.equal(await opened(STORAGE.chats, 2), 'AbortError')
  assert.equal(await opened(STORAGE.chats), 'AbortError')
  await assert.rejects(openAgentWebDB({ dbName: STORAGE.core, version: 4 }))
  assert.deepEqual(await names(), [])

  // The search index is deleted and made again by its own switch.
  assert.equal(await opened(STORAGE.knowledge, 4), 'opened')
  // What was never named is made as ever.
  assert.equal(await opened(STORAGE.memory, 2), 'opened')
})
