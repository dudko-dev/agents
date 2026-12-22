// The transcript store on the storage ports (`src/storage/sessions.ts`) over the reference backend
// of the contract: the rules it keeps on its own (the key rule, whole transcripts across pages, a
// session replaced between two pages). What it does the SAME as the core's IndexedDB store is held
// by the differential test in `packages/agent-store-indexeddb/e2e/adapters-sessions-runs.spec.ts`.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { createMemoryBackend } from '../../../packages/agent-protocol/storage/reference/memory.ts'
import { PortSessionStore } from '../src/storage/sessions.ts'
import type { PortBackend } from '../src/storage/ports.ts'

const msg = (n: number) => ({ role: 'user' as const, content: `message ${n}`, ts: n })
const many = (n: number) => Array.from({ length: n }, (_, i) => msg(i))

describe('PortSessionStore', () => {
  test('append adds to the end, load answers in order, replace and clear', async () => {
    const store = new PortSessionStore(createMemoryBackend())
    assert.deepEqual(await store.load('s'), [])
    await store.append('s', msg(1))
    await store.append('s', msg(2))
    assert.deepEqual(await store.load('s'), [msg(1), msg(2)])
    await store.replace('s', [msg(9)])
    assert.deepEqual(await store.load('s'), [msg(9)])
    await store.append('s', msg(10))
    assert.deepEqual(await store.load('s'), [msg(9), msg(10)])
    await store.replace('s', [])
    assert.deepEqual(await store.load('s'), [])
    await store.append('s', msg(1))
    await store.clear('s')
    assert.deepEqual(await store.load('s'), [])
    // A session that was never written, cleared: nothing happens.
    await store.clear('never')
  })

  test('appends made without waiting for each other land in the order they were made', async () => {
    const store = new PortSessionStore(createMemoryBackend())
    await Promise.all(many(30).map((m) => store.append('s', m)))
    assert.deepEqual(await store.load('s'), many(30))
  })

  test('sessions do not see each other', async () => {
    const store = new PortSessionStore(createMemoryBackend())
    await store.append('a', msg(1))
    await store.append('b', msg(2))
    assert.deepEqual(await store.load('a'), [msg(1)])
    assert.deepEqual(await store.load('b'), [msg(2)])
  })

  test('a key the ids of the contract do not allow goes through the key rule', async () => {
    const backend = createMemoryBackend()
    const store = new PortSessionStore(backend)
    const keys = ['', 'a\u0000b', '100%', 'x'.repeat(3000), 'ünï\u{1f600}', 'a:b']
    for (const [i, key] of keys.entries()) await store.append(key, msg(i))
    for (const [i, key] of keys.entries()) assert.deepEqual(await store.load(key), [msg(i)], key)
    // The key rule is the contract's own: the same id a migrated record has.
    const { legacyId } = await import('@dudko.dev/agent-store-indexeddb')
    for (const key of keys) {
      const read = (await backend.call('session.read', { sessionId: legacyId(key) })) as {
        items: unknown[]
      }
      assert.equal(read.items.length, 1, key)
    }
  })

  test('a transcript of any length is read whole: the page sizes, and one more', async () => {
    const store = new PortSessionStore(createMemoryBackend())
    for (const n of [499, 500, 501, 999, 1000, 1001, 2500]) {
      await store.replace(`n${n}`, many(n))
      assert.deepEqual(await store.load(`n${n}`), many(n), `${n} items`)
    }
  })

  test('a message comes back as it was: what JSON has no word for, and keys that look like tags', async () => {
    const backend = createMemoryBackend()
    const store = new PortSessionStore(backend)
    const given = {
      role: 'user' as const,
      content: 'x',
      ts: undefined,
      at: new Date(5),
      n: Number.NaN,
      like: { '@Date': 'x', '@double': 'NaN', '@cycle': 1, '@Blob': 'AQID', type: 't' },
      bytes: new Uint8Array([1, 2]),
    }
    await store.append('s', given)
    given.content = 'changed after the call'
    const { ts, ...kept } = given
    assert.deepStrictEqual(await store.load('s'), [{ ...kept, content: 'x' }])
    assert.equal(ts, undefined)
    await store.replace('t', [given])
    assert.deepStrictEqual(await store.load('t'), [{ ...kept }])
    const row = (await backend.call('session.read', { sessionId: 't' })) as { items: unknown[] }
    assert.match(JSON.stringify(row.items), /"@@Date":"x"/)
  })

  test('a message a put would refuse fails the call and writes nothing', async () => {
    const store = new PortSessionStore(createMemoryBackend())
    await store.append('s', msg(1))
    const odd = { role: 'user' as const, content: 'y', note: () => 1 }
    await assert.rejects(store.append('s', odd as never), { name: 'DataCloneError' })
    await assert.rejects(store.replace('s', [odd as never]), { name: 'DataCloneError' })
    await store.append('s', msg(2))
    assert.deepEqual(await store.load('s'), [msg(1), msg(2)])
  })

  test('calls land in the order they were made, though a Blob is read before its write', async () => {
    const store = new PortSessionStore(createMemoryBackend())
    const big = { ...msg(1), clip: new Blob(['x'.repeat(100_000)]) }
    const calls = Promise.all([store.append('s', big), store.append('s', msg(2))])
    const read = await store.load('s')
    assert.deepEqual(
      read.map((m) => m.ts),
      [1, 2],
    )
    await calls
    const replaced = store.replace('s', [big])
    const cleared = store.clear('s')
    assert.deepEqual(await store.load('s'), [])
    await Promise.all([replaced, cleared])
  })

  describe('a session replaced while its pages are read', () => {
    /** The backend, but `onPage` runs after the n-th `session.read` answered. */
    const watched = (inner: PortBackend, onPage: (n: number) => Promise<void>): PortBackend => {
      let reads = 0
      return {
        call: async (op, args) => {
          const out = await inner.call(op, args)
          if (op === 'session.read') {
            reads += 1
            await onPage(reads)
          }
          return out
        },
      }
    }

    test('the read starts over: never the head of the old transcript and the tail of the new', async () => {
      const inner = createMemoryBackend()
      const plain = new PortSessionStore(inner)
      await plain.replace('s', many(1200))
      const replacement = [{ role: 'system' as const, content: 'summary', ts: 0 }, ...many(700)]
      let replaced = false
      const store = new PortSessionStore(
        watched(inner, async (n) => {
          // After the first page was read, another tab compacts the session.
          if (n === 1 && !replaced) {
            replaced = true
            await plain.replace('s', replacement)
          }
        }),
      )
      assert.deepEqual(await store.load('s'), replacement)
    })

    test('an append meanwhile only adds to the end', async () => {
      const inner = createMemoryBackend()
      const plain = new PortSessionStore(inner)
      await plain.replace('s', many(1200))
      let appended = false
      const store = new PortSessionStore(
        watched(inner, async (n) => {
          if (n === 1 && !appended) {
            appended = true
            await plain.append('s', msg(5000))
          }
        }),
      )
      const loaded = await store.load('s')
      assert.deepEqual(loaded.slice(0, 1200), many(1200))
      assert.ok(loaded.length === 1200 || loaded.length === 1201)
    })

    test('a session that is appended to all along is read all the same', async () => {
      const inner = createMemoryBackend()
      const plain = new PortSessionStore(inner)
      await plain.replace('s', many(1200))
      let added = 0
      const store = new PortSessionStore(
        watched(inner, async () => {
          added += 1
          await plain.append('s', msg(5000 + added))
        }),
      )
      const loaded = await store.load('s')
      assert.deepEqual(loaded.slice(0, 1200), many(1200))
    })

    test('a replace between the second and the third page: the middle of the old is not mixed with the new end', async () => {
      const inner = createMemoryBackend()
      const plain = new PortSessionStore(inner)
      await plain.replace('s', many(1200))
      // The first page is as it was: only the second and the third are not.
      const edited = many(1200)
      edited[700] = { ...edited[700]!, content: 'edited in the second page' }
      edited[1100] = { ...edited[1100]!, content: 'edited in the third page' }
      let replaced = false
      const store = new PortSessionStore(
        watched(inner, async (n) => {
          if (n === 2 && !replaced) {
            replaced = true
            await plain.replace('s', edited)
          }
        }),
      )
      assert.deepEqual(await store.load('s'), edited)
    })

    test('a transcript cut to one page meanwhile is that page', async () => {
      const inner = createMemoryBackend()
      const plain = new PortSessionStore(inner)
      await plain.replace('s', many(1200))
      let calls = 0
      const store = new PortSessionStore(
        watched(inner, async (n) => {
          calls = n
          if (n === 1) await plain.replace('s', many(3))
        }),
      )
      assert.deepEqual(await store.load('s'), many(3))
      // The first read (two pages, cut short by the replace) and one that is of one page.
      assert.equal(calls, 3)
    })

    test('a session that never stops being replaced is an error, not a mixed transcript', async () => {
      const inner = createMemoryBackend()
      const plain = new PortSessionStore(inner)
      await plain.replace('s', many(1200))
      let round = 0
      let reads = 0
      const store = new PortSessionStore(
        watched(inner, async (n) => {
          reads = n
          // After every whole read of it (3 pages).
          if (n % 3 === 0) {
            round += 1
            await plain.replace('s', [
              { role: 'user', content: `round ${round}`, ts: round },
              ...many(1200),
            ])
          }
        }),
      )
      await assert.rejects(store.load('s'), /kept changing while it was read/)
      assert.equal(reads, 12, 'the read and three more')
    })
  })

  test('an error of the backend is the error of the call', async () => {
    const failing: PortBackend = {
      call: async () => {
        throw Object.assign(new Error('no room'), { code: 'quota_exceeded' })
      },
    }
    const store = new PortSessionStore(failing)
    await assert.rejects(store.append('s', msg(1)), { code: 'quota_exceeded' })
    await assert.rejects(store.replace('s', [msg(1)]), { code: 'quota_exceeded' })
    await assert.rejects(store.clear('s'), { code: 'quota_exceeded' })
    await assert.rejects(store.load('s'), { code: 'quota_exceeded' })
  })

  test('dbName is the one given, and none when none is', () => {
    assert.equal(new PortSessionStore(createMemoryBackend()).dbName, undefined)
    assert.equal(
      new PortSessionStore(createMemoryBackend(), { dbName: 'agent-app' }).dbName,
      'agent-app',
    )
  })
})
