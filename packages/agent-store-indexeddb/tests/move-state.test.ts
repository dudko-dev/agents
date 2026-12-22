// What the move keeps about each old store for a later look: the count and hash over the records it
// read whole, and the places of the others (`move~state`).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { StorageBackend } from '../src/ports.ts'
import { place, readMeta, readVerified, writeSnapshot } from '../src/move/state.ts'

const kv = () => {
  const rows = new Map<string, unknown>()
  const backend = {
    call: async (op: string, a: { key: string; json?: unknown }) => {
      if (op === 'kv.put') rows.set(a.key, structuredClone(a.json))
      else if (op === 'kv.delete') rows.delete(a.key)
      else if (op === 'kv.get')
        return rows.has(a.key) ? { key: a.key, json: rows.get(a.key) } : null
      else throw new Error(op)
      return {}
    },
  } as unknown as StorageBackend
  return { backend, rows }
}

const unread = Array.from({ length: 701 }, (_, n) => `s:r${n}`)

test('the places of the unread records are kept whole, in as many rows as they need', async () => {
  const { backend, rows } = kv()
  await writeSnapshot(backend, 'a.b', ['t1'], {
    fingerprint: '703:ff',
    whole: '2:0a',
    unread,
    previous: null,
  })
  const got = await readVerified(backend, 'a.b')
  assert.equal(got?.whole, '2:0a')
  assert.deepEqual([...got!.unread], unread)
  // The meta, one row of targets, three of places.
  assert.equal(rows.size, 5)
})

test('a new snapshot leaves nothing of the one it replaces', async () => {
  const { backend, rows } = kv()
  const first = { fingerprint: '1:a', whole: '0:0', unread, previous: null }
  await writeSnapshot(backend, 'a.b', ['t1'], first)
  await writeSnapshot(backend, 'a.b', ['t2'], {
    fingerprint: '1:b',
    whole: '1:b',
    unread: [],
    previous: await readMeta(backend, 'a.b'),
  })
  assert.equal(rows.size, 2)
  assert.deepEqual(await readVerified(backend, 'a.b'), { whole: '1:b', unread: new Set() })
})

test('nothing is said of a store whose list is not all there, or that was never verified', async () => {
  const { backend, rows } = kv()
  assert.equal(await readVerified(backend, 'a.b'), null)
  await writeSnapshot(backend, 'a.b', [], {
    fingerprint: '1:a',
    whole: '0:0',
    unread,
    previous: null,
  })
  const lost = [...rows].find(([, v]) => (v as { kind?: string }).kind === 'unread')![0]
  rows.delete(lost)
  assert.equal(await readVerified(backend, 'a.b'), null)
  const meta = [...rows].find(([, v]) => (v as { kind?: string }).kind === 'meta')![1] as {
    whole?: string
    unreadChunks: number
  }
  delete meta.whole
  meta.unreadChunks = 0
  assert.equal(await readVerified(backend, 'a.b'), null)
})

test('a text key and a number key never have one place', () => {
  assert.notEqual(place('1'), place(1))
  assert.equal(place(['model']), 'x:["model"]')
})
