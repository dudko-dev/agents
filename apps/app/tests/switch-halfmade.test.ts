// The old databases the move and the start meet in a state nothing of the app leaves them in: at the
// raised version without their stores, and made anew by a tab of the previous release after the
// move was complete.
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'
import { parseSkillMarkdown } from '@dudko.dev/agent-web'
import { IndexedDbStorage } from '@dudko.dev/agent-store-indexeddb'
import {
  MoveHalfMade,
  OLD_DATABASES,
  OLD_SCHEMAS,
  PREVIOUS_VERSIONS,
  addFromIdb,
  isMoveComplete,
  markMoveComplete,
  moveFromIdb,
  raiseOldDatabases,
} from '@dudko.dev/agent-store-indexeddb/move'
import { STORAGE } from '../src/storage.ts'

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

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
})

const room = async () => ({ quota: 1e9, usage: 0 })

const openStore = () => IndexedDbStorage.open(STORAGE.store, { broadcast: false })

/** A database made as something else than the app would: the stores named, the records given. */
const make = (
  name: string,
  version: number,
  stores: Record<string, { keyPath?: string; rows?: [IDBValidKey | undefined, unknown][] }>,
) =>
  new Promise<void>((resolve, reject) => {
    const req = indexedDB.open(name, version)
    req.onupgradeneeded = () => {
      for (const [store, { keyPath, rows = [] }] of Object.entries(stores)) {
        const made = req.result.createObjectStore(store, keyPath ? { keyPath } : undefined)
        for (const [key, value] of rows) made.put(value, keyPath ? undefined : key)
      }
    }
    req.onsuccess = () => {
      req.result.close()
      resolve()
    }
    req.onerror = () => reject(req.error)
  })

const read = (name: string) =>
  new Promise<{ version: number; stores: Record<string, unknown[]> }>((resolve, reject) => {
    const req = indexedDB.open(name)
    req.onsuccess = async () => {
      const db = req.result
      const stores: Record<string, unknown[]> = {}
      for (const store of [...db.objectStoreNames].sort()) {
        stores[store] = await new Promise((ok) => {
          const r = db.transaction(store).objectStore(store).getAll()
          r.onsuccess = () => ok(r.result)
        })
      }
      db.close()
      resolve({ version: db.version, stores })
    }
    req.onerror = () => reject(req.error)
  })

const chat = (id: string, content: string) => ({
  id,
  title: content,
  createdAt: 1,
  updatedAt: 2,
  messages: [{ id: 'm1', role: 'user', content, pending: false }],
})

const stored = async (backend: IndexedDbStorage) => {
  const page = (await backend.call('chats.list', {})) as { items: { id: string }[] }
  const out: Record<string, string> = {}
  for (const { id } of page.items) {
    const messages = (await backend.call('messages.list', { chatId: id })) as {
      items: { json: { content: string } }[]
    }
    out[id] = messages.items.map((m) => m.json.content).join('|')
  }
  return out
}

describe('an old database at the raised version without its stores', () => {
  test('with no record at all it is made again, and the move goes on', async () => {
    await make(STORAGE.core, 4, {})
    await make(STORAGE.chats, 2, {})
    await make(STORAGE.knowledge, 3, { meta: {}, docs: { keyPath: 'key' } })
    const backend = await openStore()
    await moveFromIdb({ backend, parseSkill: parseSkillMarkdown, estimate: room })
    for (const [name, shapes] of Object.entries(OLD_SCHEMAS))
      assert.deepEqual(Object.keys((await read(name)).stores), Object.keys(shapes).sort(), name)
    assert.equal(await isMoveComplete(backend), true)
  })

  test('with a record it is refused, and nothing of it is changed', async () => {
    await make(STORAGE.core, 4, { secrets: { rows: [['openai', { sealed: 'x' }]] } })
    const before = await read(STORAGE.core)
    const backend = await openStore()
    await assert.rejects(
      moveFromIdb({ backend, parseSkill: parseSkillMarkdown, estimate: room }),
      (e: unknown) => e instanceof MoveHalfMade && e.database === STORAGE.core,
    )
    assert.deepEqual(await read(STORAGE.core), before)
    assert.equal(await isMoveComplete(backend), false)
  })

  test('raised by the start: missing stores made, higher versions left', async () => {
    await make(STORAGE.memory, 1, {})
    await make(STORAGE.voices, 2, {})
    await make(STORAGE.models, 9, { other: {} })
    await raiseOldDatabases({ [STORAGE.memory]: 1, [STORAGE.voices]: 2, [STORAGE.models]: 9 })
    assert.deepEqual(await read(STORAGE.memory), { version: 2, stores: { facts: [] } })
    assert.deepEqual(await read(STORAGE.voices), { version: 2, stores: { clips: [] } })
    assert.deepEqual(await read(STORAGE.models), { version: 9, stores: { other: [] } })
  })
})

describe('what a tab of the previous release wrote after the move', () => {
  const previous = { [STORAGE.chats]: PREVIOUS_VERSIONS['agent-app-chats'] }

  /** A store whose move is complete and which holds one chat of its own. */
  const moved = async () => {
    const backend = await openStore()
    await markMoveComplete(backend)
    await backend.call('chats.put', { id: 'kept', title: 'kept', createdAt: 1, contentAt: 2 })
    await backend.call('messages.put', {
      chatId: 'kept',
      msgId: 'm1',
      ord: 1,
      json: { id: 'm1', role: 'user', content: 'kept', pending: false },
      contentAt: 2,
    })
    return backend
  }

  test('is added; what the store holds is neither replaced nor removed', async () => {
    const backend = await moved()
    await make(STORAGE.chats, 1, {
      chats: {
        keyPath: 'id',
        rows: [
          [undefined, chat('new', 'written after')],
          [undefined, chat('kept', 'another text under the same id')],
        ],
      },
    })
    const report = await addFromIdb({ backend, parseSkill: parseSkillMarkdown, versions: previous })
    const kept = [{ store: 'agent-app-chats.chats', key: 'kept' }]
    assert.equal(report.added, 1)
    assert.deepEqual(report.aside, kept)
    assert.deepEqual(await stored(backend), { kept: 'kept', new: 'written after' })
    // The other one is not lost: it is held whole beside.
    const aside = (await backend.call('kv.get', {
      ns: 'legacy.agent-app-chats.chats',
      key: 'newer:s:kept',
    })) as { json: { messages: { content: string }[] } }
    assert.equal(aside.json.messages[0]!.content, 'another text under the same id')
    // Read as it is: not raised by this.
    assert.equal((await read(STORAGE.chats)).version, 1)

    // Again, once raised: nothing more.
    await raiseOldDatabases(previous)
    const again = await addFromIdb({
      backend,
      parseSkill: parseSkillMarkdown,
      versions: { [STORAGE.chats]: OLD_DATABASES['agent-app-chats'] },
    })
    assert.equal(again.added, 0)
    assert.deepEqual(again.aside, kept)
    assert.deepEqual(await stored(backend), { kept: 'kept', new: 'written after' })
  })

  test('a later look with nothing remembered brings back nothing deleted there, unless written since', async () => {
    const backend = await moved()
    await make(STORAGE.core, PREVIOUS_VERSIONS['agent-app'], {
      sessions: { rows: [['new', [{ role: 'user', content: 'its transcript' }]]] },
    })
    await make(STORAGE.chats, 1, {
      chats: {
        keyPath: 'id',
        rows: [
          [undefined, chat('new', 'written after')],
          [undefined, chat('gone', 'deleted between the looks')],
        ],
      },
    })
    const versions = { ...previous, [STORAGE.core]: PREVIOUS_VERSIONS['agent-app'] }
    const look = () => addFromIdb({ backend, parseSkill: parseSkillMarkdown, versions })
    const transcript = async () =>
      (
        (await backend.call('session.read', { sessionId: 'new' })) as {
          items: { json: { content: string } }[]
        }
      ).items.map((m) => m.json.content)
    const first = await look()
    assert.deepEqual([first.added, first.aside, first.left], [3, [], []])
    // The store had no transcript of that chat: it is brought, not held beside.
    assert.deepEqual(await transcript(), ['its transcript'])

    // A tab on the new store deletes one; the tab that looked is loaded again and looks anew.
    await backend.call('chats.delete', { id: 'gone' })
    const again = await look()
    assert.deepEqual([again.added, again.aside], [0, []])
    assert.deepEqual(again.left, [
      { store: 'agent-app-chats.chats', key: 'gone', why: 'deleted in the new store since' },
    ])
    assert.deepEqual(Object.keys(await stored(backend)).sort(), ['kept', 'new'])

    // The older tab writes the same record again, after the delete: that is brought.
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open(STORAGE.chats)
      req.onsuccess = () => {
        const t = req.result.transaction('chats', 'readwrite')
        t.objectStore('chats').put({
          ...chat('gone', 'written again'),
          updatedAt: Date.now() + 60_000,
        })
        t.oncomplete = () => {
          req.result.close()
          resolve()
        }
        t.onerror = () => reject(t.error)
      }
      req.onerror = () => reject(req.error)
    })
    const third = await look()
    assert.deepEqual([third.added, third.left], [1, []])
    assert.equal((await stored(backend))['gone'], 'written again')
  })

  test('is not added to a store whose move is not complete', async () => {
    const backend = await openStore()
    await assert.rejects(
      addFromIdb({ backend, parseSkill: parseSkillMarkdown, versions: previous }),
      /not complete/,
    )
  })
})
