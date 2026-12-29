import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import {
  ChatHistoryStore,
  ChatSaver,
  mergeChatRecord,
  unsavedChatsOf,
  type ChatBase,
  type ChatMessage,
  type ChatRecord,
  type ChatRecordStore,
  type ChatSaverHost,
  type ChatSummary,
  type ChatView,
} from '../dist/index.js'

// `ChatSaver` is the one writer of saved chats: of the chat on screen and of any other.

let n = 0
const freshDb = () => `chat-saver-${process.pid}-${(n += 1)}`

const user = (id: string, content: string, runId?: string): ChatMessage => ({
  id,
  role: 'user',
  content,
  pending: false,
  ...(runId ? { runId } : {}),
})
const answer = (id: string, content: string, runId?: string): ChatMessage => ({
  id,
  role: 'assistant',
  content,
  pending: false,
  ...(runId ? { runId } : {}),
})
/** The answer being written. */
const writing = (id: string, runId: string, more: Partial<ChatMessage> = {}): ChatMessage => ({
  ...answer(id, '', runId),
  pending: true,
  ...more,
})

const view = (sessionId: string, messages: ChatMessage[], more?: Partial<ChatView>): ChatView => ({
  sessionId,
  messages,
  isRunning: false,
  ...more,
})
/** A chat whose run goes on: its question, and an answer not in yet. */
const running = (id: string, ...before: ChatMessage[]): ChatView =>
  view(id, [...before, user(`${id}-q`, `ask ${id}`, id), writing(`${id}-a`, id)], {
    isRunning: true,
    runMessageId: `${id}-a`,
  })
/** The same chat once the run is over. */
const answered = (id: string, ...before: ChatMessage[]): ChatView =>
  view(id, [...before, user(`${id}-q`, `ask ${id}`, id), answer(`${id}-a`, `done ${id}`, id)])

const contents = (record: ChatRecord | undefined) => record?.messages.map((m) => m.content)

/** A `ChatHistoryStore` whose writes can be held back or made to fail. */
class TestStore extends ChatHistoryStore {
  fail = false
  writes = 0
  private gate: Promise<void> | undefined
  private unblock: (() => void) | undefined
  hold(): void {
    this.gate = new Promise((resolve) => (this.unblock = resolve))
  }
  release(): void {
    this.unblock?.()
    this.gate = undefined
  }
  override async putMerged(
    ...args: Parameters<ChatHistoryStore['putMerged']>
  ): ReturnType<ChatHistoryStore['putMerged']> {
    this.writes += 1
    await this.gate
    if (this.fail) throw new Error('no room')
    return super.putMerged(...args)
  }
}

/** A store of a host's own: chats in a Map. */
class OwnStore implements ChatRecordStore {
  readonly chats = new Map<string, ChatRecord>()
  private gate: Promise<void> | undefined
  private unblock: (() => void) | undefined
  private held: 'get' | 'save' | undefined
  /** `get` or `save` waits until `release`. */
  hold(what: 'get' | 'save' = 'save'): void {
    this.held = what
    this.gate = new Promise((resolve) => (this.unblock = resolve))
  }
  release(): void {
    this.unblock?.()
    this.gate = undefined
  }
  async list(): Promise<ChatSummary[]> {
    return [...this.chats.values()].map(({ messages, ...rest }) => ({
      ...rest,
      messageCount: messages.length,
    }))
  }
  async get(id: string) {
    if (this.held === 'get') await this.gate
    return this.chats.get(id)
  }
  async save(record: ChatRecord, base: ChatBase | undefined) {
    if (this.held === 'save') await this.gate
    const out = mergeChatRecord(record, this.chats.get(record.id), base)
    this.chats.set(record.id, out.record)
    return out
  }
  async delete(id: string) {
    this.chats.delete(id)
  }
}

/** What can go on goes on, a held write aside. */
const breathe = async () => {
  for (let i = 0; i < 30; i += 1) await new Promise((resolve) => setImmediate(resolve))
}

/** A screen and its saver. */
const screenOf = (store: ChatRecordStore, initial: ChatView, host: Partial<ChatSaverHost> = {}) => {
  let screen = initial
  const failures: string[] = []
  const saver = new ChatSaver(store, {
    screen: () => screen,
    load: (chat) => {
      screen = view(chat.sessionId, chat.messages, { totalUsage: chat.totalUsage })
      queueMicrotask(() => saver.update())
    },
    failed: (_error, chatId) => failures.push(chatId),
    ...host,
  })
  saver.start()
  return {
    saver,
    failures,
    get screen() {
      return screen
    },
    /** The screen changes, and the saver is told. */
    show(next: ChatView) {
      screen = next
      saver.update()
    },
    /** The writes asked for are over. */
    async idle() {
      for (let round = 0; round < 3; round += 1) {
        await saver.serially(async () => {})
        await saver.waited()
        await breathe()
      }
    },
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Every saver of a test is stopped at its end: no timer is left. */
const started = <T extends { saver: ChatSaver }>(t: TestContext, it: T): T => {
  t.after(() => it.saver.stop())
  return it
}

test('a chat that is not shown is saved, into its own row', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('shown', [user('1', 'hello'), answer('2', 'hi')])))
  at.saver.update()
  at.saver.update(running('hidden'))
  await at.idle()
  const draft = await store.get('hidden')
  assert.deepEqual(contents(draft), ['ask hidden', ''], 'a draft while its run goes')
  assert.equal(draft?.messages[1]?.pending, true)
  at.saver.update({ ...answered('hidden'), totalUsage: { totalTokens: 7 } as never })
  await at.idle()
  assert.deepEqual(contents(await store.get('hidden')), ['ask hidden', 'done hidden'])
  assert.deepEqual((await store.get('hidden'))?.totalUsage, { totalTokens: 7 })
  assert.deepEqual(contents(await store.get('shown')), ['hello', 'hi'])
  assert.equal((await store.get('shown'))?.totalUsage, undefined)
})

test('two chats answered at once, one left for the other, never cross', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('a', []), { drafts: () => ({ intervalMs: 1 }) }))
  at.saver.update()
  at.show(running('a'))
  // Left while it is answered: written as it is then, though the screen moves on at once.
  const left = at.saver.leave()
  at.show(view('b', []))
  await left
  assert.deepEqual(contents(await store.get('a')), ['ask a', ''], 'the new chat has its row')
  at.show(running('b'))
  const stepped = (id: string) => {
    const chat = running(id)
    chat.messages[1] = writing(`${id}-a`, id, {
      steps: [{ status: 'done', toolCalls: [] } as never],
    })
    return chat
  }
  at.saver.update(stepped('a'))
  at.show(stepped('b'))
  await sleep(120)
  at.saver.update(answered('a'))
  await at.idle()
  at.show(answered('b'))
  await at.idle()
  assert.deepEqual(contents(await store.get('a')), ['ask a', 'done a'])
  assert.deepEqual(contents(await store.get('b')), ['ask b', 'done b'])
  assert.deepEqual((await store.list()).map((c) => c.id).sort(), ['a', 'b'], 'and no other row')
})

test('a new chat left before anything was saved gets its row, as it was then', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('new', [user('1', 'keep me')])))
  // Never handed to `update`: leaving is what writes it.
  const left = at.saver.leave()
  at.show(view('other', [user('9', 'another')]))
  await left
  await at.idle()
  assert.deepEqual(contents(await store.get('new')), ['keep me'])
  assert.deepEqual(contents(await store.get('other')), ['another'])
})

test('a failed write is kept, and tried again after the chat was left', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('a', [])))
  at.saver.update()
  store.fail = true
  at.show(answered('a'))
  await at.idle()
  assert.deepEqual(at.failures, ['a'])
  assert.deepEqual(unsavedChatsOf(store).ids(), ['a'])
  await at.saver.leave()
  store.fail = false
  at.show(answered('b'))
  await at.idle()
  assert.deepEqual(unsavedChatsOf(store).ids(), [], 'another chat saved: the held one is tried')
  assert.deepEqual(contents(await store.get('a')), ['ask a', 'done a'])
  assert.deepEqual(contents(await store.get('b')), ['ask b', 'done b'])
})

test('a failed write of a chat that is not shown is tried again by itself', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('shown', [])))
  store.fail = true
  at.saver.update(answered('hidden'))
  await at.idle()
  assert.deepEqual(unsavedChatsOf(store).ids(), ['hidden'])
  store.fail = false
  t.mock.timers.tick(5000)
  await at.idle()
  assert.deepEqual(unsavedChatsOf(store).ids(), [])
  assert.deepEqual(contents(await store.get('hidden')), ['ask hidden', 'done hidden'])
})

test('a delete with a write on its way leaves no record', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('shown', [])))
  // One write lands before the delete, one only after it: a delete waits no longer than 4 s.
  for (const [id, late] of [
    ['soon', false],
    ['late', true],
  ] as const) {
    store.hold()
    at.saver.update(answered(id))
    await breathe()
    const gone = at.saver.forget(id)
    if (late) {
      t.mock.timers.tick(4000)
      await gone
      store.release()
    } else {
      store.release()
      await gone
    }
    await at.idle()
    assert.equal(await store.get(id), undefined, id)
    // Nor does what its view still says bring it back - the end of a run that was stopped.
    const after = answered(id)
    after.messages = [...after.messages, answer(`${id}-late`, 'stopped', id)]
    at.saver.update(after)
    await at.saver.saveNow()
    await at.idle()
    assert.equal(await store.get(id), undefined, `${id}, after`)
    assert.deepEqual(unsavedChatsOf(store).ids(), [])
    // What the person says in it afterwards does.
    at.saver.update({ ...after, messages: [...after.messages, user(`${id}-again`, 'once more')] })
    await at.idle()
    assert.ok(await store.get(id), `${id}, said again`)
  }
})

test('a chat on screen that is deleted is not written again', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('a', [])))
  at.show(answered('a'))
  await at.idle()
  await at.saver.forget('a')
  await at.saver.leave()
  at.show(view('a', [...at.screen.messages]))
  await at.saver.saveNow()
  await at.idle()
  assert.equal(await store.get('a'), undefined)
})

test('after freeze() nothing is written, also not what a draft had scheduled', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('a', []), { drafts: () => ({ intervalMs: 40 }) }))
  at.saver.update()
  at.show(running('a'))
  at.saver.update(running('hidden'))
  await at.idle()
  const writes = store.writes
  // A step is done: its draft waits for its time.
  const stepped = (id: string) => {
    const chat = running(id)
    chat.messages[1] = writing(`${id}-a`, id, {
      content: 'half',
      steps: [{ status: 'done', toolCalls: [] } as never],
    })
    return chat
  }
  at.show(stepped('a'))
  at.saver.update(stepped('hidden'))
  const thaw = at.saver.freeze()
  await sleep(150)
  // Nor what is asked from now on.
  at.saver.update(answered('hidden'))
  at.show(answered('a'))
  await at.saver.leave()
  await at.saver.saveNow()
  await at.idle()
  assert.equal(store.writes, writes)
  assert.deepEqual(contents(await store.get('a')), ['ask a', ''])
  assert.deepEqual(contents(await store.get('hidden')), ['ask hidden', ''])
  // Taken back (the restore did not happen): what was not written is.
  thaw()
  await at.idle()
  assert.deepEqual(contents(await store.get('a')), ['ask a', 'done a'])
  assert.deepEqual(contents(await store.get('hidden')), ['ask hidden', 'done hidden'])
})

test('a write already asked of a store is not made after freeze()', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('a', [])))
  at.saver.update()
  store.hold()
  at.show(answered('a'))
  await breathe()
  at.saver.freeze()
  store.release()
  await at.idle()
  assert.equal(await store.get('a'), undefined)

  // A store of a host's own: the write it is making is past stopping, the one behind it is not.
  const own = new OwnStore()
  const there = started(t, screenOf(own, view('b', [])))
  there.saver.update()
  there.show(answered('b'))
  await there.idle()
  own.hold()
  there.show(view('b', [...there.screen.messages, user('2', 'and then')]))
  await breathe()
  there.show(view('b', [...there.screen.messages, user('3', 'and more')]))
  await breathe()
  there.saver.freeze()
  own.release()
  await there.idle()
  assert.deepEqual(contents(own.chats.get('b')), ['ask b', 'done b', 'and then'])

  // Nor one that has asked the store whether the chat is still there, and not saved yet.
  const asked = new OwnStore()
  const drafting = started(t, screenOf(asked, view('c', []), { drafts: () => ({ intervalMs: 1 }) }))
  drafting.saver.update()
  drafting.show(running('c'))
  await drafting.idle()
  asked.hold('get')
  drafting.show(answered('c'))
  await breathe()
  drafting.saver.freeze()
  asked.release()
  await drafting.idle()
  assert.deepEqual(contents(asked.chats.get('c')), ['ask c', ''])
})

test('what could not be saved is still reported once frozen', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('a', [])))
  at.saver.update()
  store.hold()
  store.fail = true
  at.show(answered('a'))
  await breathe()
  at.saver.freeze()
  store.release()
  await at.idle()
  assert.deepEqual(unsavedChatsOf(store).ids(), ['a'])
})

test('another tab’s rows are kept when a chat that is not shown is saved', async (t) => {
  const dbName = freshDb()
  const store = new TestStore({ dbName })
  const other = new ChatHistoryStore({ dbName })
  const at = started(t, screenOf(store, view('shown', [])))
  const first = answered('hidden')
  at.saver.update(first)
  await at.idle()
  await other.putMerged('hidden', (stored) => ({
    ...stored!,
    updatedAt: stored!.updatedAt + 1,
    messages: [...stored!.messages, user('t1', 'from the other tab'), answer('t2', 'there')],
  }))
  const second = view('hidden', [...first.messages, user('3', 'and here'), answer('4', 'yes')])
  at.saver.update(second)
  await at.idle()
  const all = ['ask hidden', 'done hidden', 'from the other tab', 'there', 'and here', 'yes']
  assert.deepEqual(contents(await store.get('hidden')), all)
  // The next save, of a view that never saw the other tab's turn, keeps it too.
  at.saver.update(view('hidden', [...second.messages, user('5', 'more'), answer('6', 'sure')]))
  await at.idle()
  assert.deepEqual(contents(await store.get('hidden')), [...all, 'more', 'sure'])
})

test('a chat left, let go of and handed over again is not saved twice over', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('a', [])))
  // Messages with no run id: a merge cannot tell them by their run.
  const first = view('a', [user('1', 'ask a'), answer('2', 'done a')])
  at.saver.update()
  at.show(first)
  await at.idle()
  // Another chat is opened: the saver keeps no base of the one left.
  await at.saver.leave()
  at.show(view('b', []))
  at.saver.show(
    { id: 'c', title: 'c', createdAt: 1, updatedAt: 1, messages: [user('c1', 'see')] },
    undefined,
  )
  await at.idle()
  at.saver.update(view('a', [...first.messages, user('3', 'later'), answer('4', 'indeed')]))
  await at.idle()
  assert.deepEqual(contents(await store.get('a')), ['ask a', 'done a', 'later', 'indeed'])
})

test('saveNow says whether every chat handed over is saved', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('shown', [])))
  at.saver.update()
  at.saver.update(running('hidden'))
  await at.idle()
  assert.equal(await at.saver.saveNow(), false, 'an answer still being written')
  store.fail = true
  at.saver.update(answered('hidden'))
  await at.idle()
  assert.equal(await at.saver.saveNow(), false, 'one that cannot be saved')
  store.fail = false
  assert.equal(await at.saver.saveNow(), true)
  assert.deepEqual(contents(await store.get('hidden')), ['ask hidden', 'done hidden'])
})
