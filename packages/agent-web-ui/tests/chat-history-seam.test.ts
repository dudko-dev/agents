import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  ChatHistoryStore,
  isChatRecordStore,
  mergeChatRecord,
  saveChat,
  type AttachmentTexts,
  type ChatBase,
  type ChatRecordStore,
  type ChatRecord,
  type ChatSummary,
} from '../dist/index.js'

// `ChatRecordStore` is the seam between the chat UI and where chats are kept: `useChatHistory`,
// `<AgentChat history>` and the element's `history` take any object that has it. `ChatHistoryStore`
// (IndexedDB, or memory) is the one that ships.

let n = 0
const freshDb = () => `chat-history-seam-${process.pid}-${(n += 1)}`

const msg = (id: string, role: 'user' | 'assistant', content: string) => ({
  id,
  role,
  content,
  pending: false,
})
const chat = (id: string, updatedAt: number, ...contents: string[]): ChatRecord => ({
  id,
  title: contents[0] ?? 'new',
  createdAt: 1,
  updatedAt,
  messages: contents.map((c, i) => msg(`${id}-${i}`, i % 2 ? 'assistant' : 'user', c)),
})

/** A store of chats in a Map, that records what it was asked: any host's own store looks so. */
class OwnStore implements ChatRecordStore {
  readonly dbName: string | undefined
  readonly chats = new Map<string, ChatRecord>()
  readonly calls: string[] = []
  constructor(dbName?: string) {
    this.dbName = dbName
  }
  async list(): Promise<ChatSummary[]> {
    this.calls.push('list')
    return [...this.chats.values()]
      .map(({ messages, ...rest }) => ({ ...rest, messageCount: messages.length }))
      .sort((a, b) => b.updatedAt - a.updatedAt)
  }
  async get(id: string) {
    this.calls.push(`get ${id}`)
    return this.chats.get(id)
  }
  texts: unknown[] = []
  async save(view: ChatRecord, base: ChatBase | undefined, texts?: AttachmentTexts) {
    this.calls.push(`save ${view.id}`)
    this.texts.push(texts)
    const out = mergeChatRecord(view, this.chats.get(view.id), base, texts)
    this.chats.set(view.id, out.record)
    return out
  }
  async delete(id: string) {
    this.calls.push(`delete ${id}`)
    this.chats.delete(id)
  }
}

test('seam: saveChat is the store’s own save, the arguments and the answer untouched', async () => {
  const own = new OwnStore()
  const view = chat('c', 10, 'hello', 'hi')
  const base: ChatBase = { known: new Set(), updatedAt: 0 }
  const texts = { voiceMessage: 'Voz' }
  const out = await saveChat(own, view, base, texts)
  assert.deepEqual(own.calls, ['save c'])
  assert.deepEqual(own.texts, [texts], 'the words of a title of attachments only are handed on')
  assert.equal(own.chats.get('c'), out.record)
  assert.equal(out.merged, false)
})

test('seam: ChatHistoryStore.save is what saveChat did before - putMerged with mergeChatRecord', async () => {
  const db = freshDb()
  const viaSave = new ChatHistoryStore({ dbName: db })
  const viaOld = new ChatHistoryStore({ dbName: freshDb() })
  const first = chat('c', 10, 'hello', 'hi')
  const base: ChatBase = { known: new Set(first.messages), updatedAt: 10 }
  // Another window saved a turn since `base`: the merge has something to do.
  const theirs = chat('c', 20, 'hello', 'hi', 'more', 'ok')
  await viaSave.put(theirs)
  await viaOld.put(theirs)
  const mine = chat('c', 15, 'hello', 'hi')
  const a = await viaSave.save(mine, base)
  assert.equal(a.merged, true, 'the case is one the merge has something to do in')
  // The code `saveChat` had: read and merge inside one transaction.
  let merged = false
  const record = await viaOld.putMerged('c', (stored) => {
    const out = mergeChatRecord(mine, stored, base, undefined)
    merged = out.merged
    return out.record
  })
  assert.deepEqual(a, { record, merged })
  assert.deepEqual(await viaSave.get('c'), await viaOld.get('c'))
})

test('seam: ChatHistoryStore.save hands the words of a title on to the merge', async () => {
  const store = new ChatHistoryStore({ dbName: freshDb() })
  await store.put(chat('c', 20, 'hello', 'hi'))
  const voice: ChatRecord = {
    id: 'c',
    title: 'x',
    createdAt: 1,
    updatedAt: 30,
    messages: [
      {
        id: 'v0',
        role: 'user',
        content: '',
        pending: false,
        attachments: [{ name: 'rec.webm', mediaType: 'audio/webm', size: 1 }],
      } as never,
    ],
  }
  // Merged over a stored chat that starts with a text message: the title stays the stored first
  // message; the words matter when the merged first user message is the recording.
  await store.clear()
  await store.put({ ...voice, messages: [], updatedAt: 20 })
  const out = await store.save(voice, { known: new Set(), updatedAt: 0 }, { voiceMessage: 'Voz' })
  assert.equal(out.merged, true)
  assert.equal(out.record.title, 'Voz')
})

test('seam: ChatHistoryStore has every member of ChatRecordStore, in memory and on IndexedDB', async () => {
  for (const store of [
    new ChatHistoryStore({ memory: true }),
    new ChatHistoryStore({ dbName: freshDb() }),
  ] satisfies ChatRecordStore[]) {
    await store.put(chat('a', 1, 'one'))
    await store.save(chat('b', 2, 'two'), undefined)
    assert.deepEqual(
      (await store.list()).map((c) => c.id),
      ['b', 'a'],
    )
    assert.equal((await store.get('a'))?.title, 'one')
    await store.delete('a')
    assert.equal(await store.get('a'), undefined)
    await store.clear()
    assert.deepEqual(await store.list(), [])
  }
})

test('seam: dbName is the shared database, and undefined for memory', () => {
  assert.equal(new ChatHistoryStore({ dbName: 'x' }).dbName, 'x')
  assert.equal(new ChatHistoryStore({ memory: true }).dbName, undefined)
  assert.equal(new ChatHistoryStore().dbName, 'agent-web-react')
})

test('isChatRecordStore: a store of chats is one - the shipped one and any with the members', () => {
  assert.equal(isChatRecordStore(new ChatHistoryStore({ memory: true })), true)
  assert.equal(isChatRecordStore(new OwnStore()), true)
  assert.equal(isChatRecordStore({ list() {}, get() {}, save() {}, delete() {} }), true)
})

test('isChatRecordStore: nothing else is - a flag, nothing, a hook’s result, a partial store', () => {
  for (const not of [
    true,
    false,
    undefined,
    null,
    0,
    'store',
    {},
    // what `useChatHistory` returns: handed to <AgentChat history> it is the hook, not a store
    { chats: [], select() {}, newChat() {}, remove() {}, currentId: '' },
    { get() {}, save() {}, delete() {} },
    { list() {}, save() {}, delete() {} },
    { list() {}, get() {}, delete() {} },
    { list() {}, get() {}, save() {} },
    { list: 1, get: 1, save: 1, delete: 1 },
  ]) {
    assert.equal(isChatRecordStore(not), false, JSON.stringify(not))
  }
})

// ---------------------------------------------------------------------------------------------
// The version is an option of the store, the default stays the package's own.

const versionOf = (name: string) =>
  new Promise<number>((resolve, reject) => {
    const r = indexedDB.open(name)
    r.onsuccess = () => {
      const v = r.result.version
      r.result.close()
      resolve(v)
    }
    r.onerror = () => reject(r.error)
  })

test('version: the default is 1, as it always was', async () => {
  const db = freshDb()
  await new ChatHistoryStore({ dbName: db }).put(chat('c', 1, 'a'))
  assert.equal(await versionOf(db), 1)
})

test('version: the database is opened at it, and keeps its chats', async () => {
  const db = freshDb()
  const one = new ChatHistoryStore({ dbName: db })
  await one.put(chat('c', 1, 'a'))
  // The default connection is closed first, as a tab that went away would have it.
  ;(await (one as unknown as { db: Promise<IDBDatabase> }).db).close()
  const two = new ChatHistoryStore({ dbName: db, version: 2 })
  assert.deepEqual(
    (await two.list()).map((c) => c.id),
    ['c'],
  )
  assert.equal(await versionOf(db), 2)
})

test('version: the copy that opens at 1 is then refused with VersionError - the shut-out', async () => {
  const db = freshDb()
  const two = new ChatHistoryStore({ dbName: db, version: 2 })
  await two.put(chat('c', 1, 'a'))
  ;(await (two as unknown as { db: Promise<IDBDatabase> }).db).close()
  const older = new ChatHistoryStore({ dbName: db })
  await assert.rejects(older.list(), { name: 'VersionError' })
  // and it did not change the database
  assert.equal(await versionOf(db), 2)
})

test('version: the object store of another name is made at the new version too', async () => {
  const db = freshDb()
  const s = new ChatHistoryStore({ dbName: db, storeName: 'conversations', version: 3 })
  await s.put(chat('c', 1, 'a'))
  assert.equal(await versionOf(db), 3)
  assert.equal((await s.get('c'))?.id, 'c')
})

test('version: an upgrade another connection holds back is told to onBlocked, and ends when it closes', async (t) => {
  const db = `chats-blocked-${Math.random()}`
  // A connection that ignores `versionchange`: what holds the upgrade back.
  const other = await new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(db, 1)
    r.onupgradeneeded = () => void r.result.createObjectStore('chats', { keyPath: 'id' })
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
  const warned = t.mock.method(console, 'warn', () => {})
  let told = 0
  let listed = false
  const store = new ChatHistoryStore({
    dbName: db,
    version: 2,
    onBlocked: () => {
      told += 1
      throw new Error('the host’s own bug')
    },
  })
  const list = store.list().then((chats) => {
    listed = true
    return chats
  })
  for (let i = 0; i < 200 && told === 0; i += 1) await new Promise((r) => setTimeout(r, 5))
  assert.deepEqual([told, listed, warned.mock.callCount()], [1, false, 1])
  other.close()
  assert.deepEqual(await list, [])
  assert.equal(await versionOf(db), 2)
})

test('version: not a whole number of at least 1 is a RangeError naming it, and nothing is opened', async () => {
  for (const [bad, shown] of [
    [0, '0'],
    [1.5, '1.5'],
    ['2', '"2"'],
    [1e300, '1e+300'],
  ] as const) {
    const db = freshDb()
    const store = new ChatHistoryStore({ dbName: db, version: bad as number })
    await assert.rejects(
      store.list(),
      (e: Error) => e instanceof RangeError && e.message.endsWith(`, not ${shown}`),
      String(bad),
    )
    assert.ok(!(await indexedDB.databases()).some((d) => d.name === db), String(bad))
  }
})
