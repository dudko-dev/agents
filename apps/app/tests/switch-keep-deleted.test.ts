// A database deleted elsewhere is not made anew by a page that had it (`switch/keep-deleted.ts`).
// It reaches the page's own opens only, so the workers that open databases at all are held to the
// two that cannot make an old one anew.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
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

test("only the search index's worker and the chat model's have IndexedDB in them", (t) => {
  const assets = join(import.meta.dirname, '..', 'dist', 'assets')
  if (!existsSync(assets)) {
    assert.ok(!process.env.CI, 'no build to look at: the test target builds first')
    return t.skip('no build here')
  }
  const files = new Set(readdirSync(assets).filter((name) => name.endsWith('.js')))
  const text = (name: string) => readFileSync(join(assets, name), 'utf8')
  /** A worker's script and every chunk it can come to load. */
  const loads = (worker: string) => {
    const seen = new Set([worker])
    for (const name of seen)
      for (const [, next] of text(name).matchAll(/["'`](?:\.\/|[\w/]*assets\/)([\w.-]+\.js)["'`]/g))
        if (files.has(next!)) seen.add(next!)
    return [...seen]
  }
  const workers = [...files].filter((name) => /\.worker-[\w-]+\.js$/.test(name))
  assert.ok(workers.length >= 8, `only ${workers.length} workers`)
  const withDatabases = workers
    .filter((worker) => loads(worker).some((name) => /\bindexedDB\b/.test(text(name))))
    .map((name) => name.slice(0, name.indexOf('.worker-')))
  // The index's worker stops for good once its database is deleted or raised elsewhere
  // (`knowledge/service.ts`), and `e2e-switch/move.spec.ts` deletes everything under one that
  // runs. The chat model's is WebLLM's cache, under names of its own.
  assert.deepEqual(withDatabases.sort(), ['device-chat', 'knowledge'])
})
