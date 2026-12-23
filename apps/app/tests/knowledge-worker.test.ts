// The index's worker is a realm of its own: the page says first where the index is kept
// (`knowledge/db.ts`' `IndexSetup`), and a worker that was not told opens nothing.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { IndexSetup } from '../src/knowledge/db.ts'
import type { KnowledgeResponse } from '../src/knowledge/engine.ts'

// Only a build with the storage switch has the ports' side: these tests are of one.
Object.assign(globalThis, { __STORAGE_SWITCH__: true })

/** A worker of its own (a module instance per `name`), as its page talks to it. */
const worker = async (name: string) => {
  let deliver: ((event: { data: unknown }) => void) | undefined
  const waiting: ((message: KnowledgeResponse) => void)[] = []
  Object.assign(globalThis, {
    self: {
      addEventListener: (_: string, listener: (event: { data: unknown }) => void) =>
        void (deliver = listener),
      postMessage: (message: KnowledgeResponse) => waiting.shift()?.(message),
    },
  })
  await import(`../src/knowledge/knowledge.worker.ts?${name}`)
  const own = (globalThis as unknown as { self: object }).self
  let id = 0
  return {
    setup: (setup: IndexSetup['setup']) => deliver!({ data: { setup } }),
    ask: (op: 'open') => {
      Object.assign(globalThis, { self: own })
      const answer = new Promise<KnowledgeResponse>((resolve) => waiting.push(resolve))
      deliver!({ data: { id: ++id, op } })
      return answer
    },
  }
}

const databases = async () =>
  Object.fromEntries((await indexedDB.databases()).map((d) => [d.name!, d.version!]))

const clear = async () => {
  for (const name of Object.keys(await databases()))
    await new Promise((resolve) => {
      const req = indexedDB.deleteDatabase(name)
      req.onsuccess = req.onblocked = resolve
    })
}

test('a worker that was not told where the index is opens nothing', async () => {
  const it = await worker('untold')
  assert.deepEqual(await it.ask('open'), { id: 1, op: 'error', error: 'NoStore' })
  assert.deepEqual(await databases(), {})
})

test('told the old side: the reserved database, at the number the page names', async () => {
  const it = await worker('old')
  it.setup({ side: 'old', version: 3 })
  assert.equal((await it.ask('open')).op, 'opened')
  assert.deepEqual(await databases(), { 'agent-app-knowledge': 3 })
  await clear()
})

test('told the ports: the index and the app store, never the old database', async () => {
  const it = await worker('ports')
  it.setup({ side: 'ports' })
  assert.equal((await it.ask('open')).op, 'opened')
  assert.deepEqual(Object.keys(await databases()).sort(), ['agent-app-search', 'agent-app-store'])
})
