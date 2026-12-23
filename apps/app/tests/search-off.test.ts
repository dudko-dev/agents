// Search turned off on the storage ports (`storage/search-off.ts`): what is kept for it goes by
// what is STORED - a change that could not be written deletes nothing.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createMemoryBackend } from '../../../packages/agent-protocol/storage/reference/memory.ts'
import { portSearchOff } from '../src/storage/search-off.ts'
import { PortSettings } from '../src/storage/settings.ts'

/** The ports' settings and search over one backend; `refuse`: nothing of the settings is written. */
const device = async () => {
  const backend = createMemoryBackend()
  const state = { refuse: false, forgotten: 0 }
  const watched = {
    call: async (op: string, args: Record<string, unknown>) => {
      if (op === 'kv.put' && state.refuse) throw new Error('full')
      if (op === 'vectors.forget') state.forgotten += 1
      return backend.call(op, args)
    },
  }
  const settings = new PortSettings(watched)
  await settings.load()
  settings.update({ localSearch: true, semanticSearch: true })
  await settings.flush()
  await new Promise<void>((resolve) => {
    const req = indexedDB.open('agent-app-search')
    req.onsuccess = () => {
      req.result.close()
      resolve()
    }
  })
  const there = async () => (await indexedDB.databases()).some((d) => d.name === 'agent-app-search')
  return { settings, state, off: portSearchOff(watched, settings), there }
}

test('the search turned off: the index deleted and the vectors forgotten', async () => {
  const d = await device()
  d.settings.update({ localSearch: false, semanticSearch: false })
  await d.off.index()
  assert.equal(await d.there(), false)
  assert.equal(d.state.forgotten, 1)
})

test('search by meaning turned off: the vectors forgotten, the index left', async () => {
  const d = await device()
  d.settings.update({ semanticSearch: false })
  await d.off.vectors()
  assert.equal(await d.there(), true)
  assert.equal(d.state.forgotten, 1)
})

test('a change that could not be written deletes nothing', async () => {
  const d = await device()
  d.state.refuse = true
  d.settings.update({ localSearch: false, semanticSearch: false })
  // The page holds it off; the device does not.
  assert.equal(d.settings.read().localSearch, false)
  await d.off.index()
  await d.off.vectors()
  assert.equal(await d.there(), true)
  assert.equal(d.state.forgotten, 0)
})

test('left on, nothing goes', async () => {
  const d = await device()
  await d.off.index()
  await d.off.vectors()
  assert.equal(await d.there(), true)
  assert.equal(d.state.forgotten, 0)
})
