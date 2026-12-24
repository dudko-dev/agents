// What the app removes of deleted files' bytes (`src/storage/blobs.ts`), over the reference backend
// of the contract: nothing anything refers to, and nothing just written.
import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { createMemoryBackend } from '../../../packages/agent-protocol/storage/reference/memory.ts'
import {
  COLLECT_AFTER_DELETE_MS,
  COLLECT_AFTER_START_MS,
  collectingBlobs,
} from '../src/storage/blobs.ts'
import type { PortBackend } from '../src/storage/ports.ts'

const HOUR = 60 * 60 * 1000
const settle = () => new Promise((go) => setImmediate(go))

const store = () => {
  const memory = createMemoryBackend()
  const calls: string[] = []
  const under: PortBackend = {
    call: (op, args) => {
      calls.push(op)
      return memory.call(op, args)
    },
  }
  const blob = async (text: string, path?: string) => {
    const { sha256 } = (await memory.call('blobs.put', { data: btoa(text) })) as { sha256: string }
    if (path) await memory.call('files.put', { ns: 'w', path, sha256 })
    return sha256
  }
  const exists = async (sha256: string) =>
    ((await memory.call('blobs.has', { sha256 })) as { exists: boolean }).exists
  const later = (hours: number) => memory.call('clock.advance', { ms: hours * HOUR })
  const collects = () => calls.filter((op) => op === 'blobs.collect').length
  return { memory, under, blob, exists, later, collects }
}

test('after the start: the bytes of a deleted file go, a referenced or a new blob stays', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const s = store()
    const kept = await s.blob('kept', 'kept.bin')
    const gone = await s.blob('gone', 'gone.bin')
    const stray = await s.blob('stray')
    await s.memory.call('files.delete', { ns: 'w', path: 'gone.bin' })
    await s.later(25)
    const young = await s.blob('young')
    collectingBlobs(s.under)
    assert.equal(s.collects(), 0, 'never on the way to the first screen')
    mock.timers.tick(COLLECT_AFTER_START_MS)
    await settle()
    assert.equal(s.collects(), 1)
    assert.equal(await s.exists(kept), true)
    assert.equal(await s.exists(young), true)
    assert.equal(await s.exists(gone), false)
    assert.equal(await s.exists(stray), false)
  } finally {
    mock.timers.reset()
  }
})

test('a delete asks again, once for many; what it released waits out the 24 hours', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const s = store()
    const a = await s.blob('a', 'a.bin')
    await s.blob('b', 'b.bin')
    const backend = collectingBlobs(s.under)
    mock.timers.tick(COLLECT_AFTER_START_MS)
    await settle()
    assert.equal(s.collects(), 1)
    await backend.call('files.delete', { ns: 'w', path: 'a.bin' })
    await backend.call('files.delete', { ns: 'w', path: 'b.bin' })
    mock.timers.tick(COLLECT_AFTER_DELETE_MS)
    await settle()
    assert.equal(s.collects(), 2)
    assert.equal(await s.exists(a), true)
  } finally {
    mock.timers.reset()
  }
})

test('a store that refuses is left for the next time', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    let asked = 0
    collectingBlobs({
      call: async () => {
        asked += 1
        throw new Error('full')
      },
    })
    mock.timers.tick(COLLECT_AFTER_START_MS)
    await settle()
    assert.equal(asked, 1)
  } finally {
    mock.timers.reset()
  }
})
