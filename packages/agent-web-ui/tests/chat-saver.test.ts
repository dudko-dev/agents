import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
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
  /** What is written from now on goes through; what was held still waits for `release`. */
  pass(): void {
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
  /** What is asked from now on answers; what was held still waits for `release`. */
  pass(): void {
    this.held = undefined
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
    /** The screen changes, and the saver is not told yet. */
    set(next: ChatView) {
      screen = next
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

test('saveNow waits for the last write of a chat let go of just before', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('shown', [])))
  at.saver.update()
  at.saver.update(running('hidden'))
  await at.idle()
  store.hold()
  // Stopped: told as it ended, and let go of at once, as the controller does it.
  at.saver.update(answered('hidden'))
  at.saver.release('hidden')
  let said: boolean | undefined
  void at.saver.saveNow().then((saved) => (said = saved))
  await breathe()
  assert.equal(said, undefined, 'the write is still under way')
  store.release()
  await at.idle()
  assert.equal(said, true)
  assert.deepEqual(contents(await store.get('hidden')), ['ask hidden', 'done hidden'])
})

test('saveNow writes what each answer under way has, without waiting for a draft', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const long = { drafts: () => ({ intervalMs: 100_000 }) }
  const at = started(t, screenOf(store, view('shown', []), long))
  at.saver.update()
  const said = (id: string, text: string): ChatView => {
    const chat = running(id)
    chat.messages[1] = writing(`${id}-a`, id, { content: text })
    return chat
  }
  at.show(said('shown', 'one'))
  at.saver.update(said('hidden', 'uno'))
  await at.idle()
  // More has come; the next draft of each is far away.
  at.show(said('shown', 'one two'))
  at.saver.update(said('hidden', 'uno dos'))
  await at.idle()
  assert.deepEqual(contents(await store.get('shown')), ['ask shown', 'one'])
  assert.deepEqual(contents(await store.get('hidden')), ['ask hidden', 'uno'])

  assert.equal(await at.saver.saveNow(), false, 'the answers are not in')
  // (Written when `saveNow` answers: nothing more is waited for here.)
  assert.deepEqual(contents(await store.get('shown')), ['ask shown', 'one two'])
  assert.deepEqual(contents(await store.get('hidden')), ['ask hidden', 'uno dos'])
  const { writes } = store
  await at.saver.saveNow()
  assert.equal(store.writes, writes, 'what is written already is not written again')
})

test('saveNow drafts nothing without drafts, nor the run of another tab', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const none = started(t, screenOf(store, view('a', []), { drafts: () => false }))
  none.saver.update()
  none.saver.update(running('quiet'))
  await none.idle()
  await none.saver.saveNow()
  assert.equal(await store.get('quiet'), undefined)

  const long = started(
    t,
    screenOf(store, view('b', []), { drafts: () => ({ intervalMs: 100_000 }) }),
  )
  long.saver.update()
  long.saver.update({ ...running('theirs'), remote: { running: true } as never })
  await long.idle()
  const { writes } = store
  await long.saver.saveNow()
  assert.equal(store.writes, writes)
})

// ── the history off ────────────────────────────────────────────────────────

test('with the history off a chat left is kept nowhere, and no thaw writes it', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  let on = false
  const at = started(
    t,
    screenOf(store, view('private', [user('1', 'not for the store')]), { enabled: () => on }),
  )
  at.saver.update()
  await at.saver.leave()
  const chats = (at.saver as unknown as { chats: Map<string, { view?: ChatView }> }).chats
  assert.equal(chats.get('private')?.view, undefined, 'nothing of the chat left is held on to')
  at.show(answered('hidden'))
  at.saver.update(answered('followed'))
  at.show(view('b', []))
  await at.idle()
  // The history is turned on again, and something freezes and thaws the saver.
  on = true
  at.saver.freeze()()
  await at.idle()
  assert.equal(store.writes, 0)
  assert.deepEqual(await store.list(), [])
})

test('turning the history off stops the saves that wait their turn', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  let on = true
  const at = started(t, screenOf(store, view('a', []), { enabled: () => on }))
  at.saver.update()
  store.hold()
  at.show(answered('a'))
  await breathe()
  at.show(view('a', [...at.screen.messages, user('2', 'while it was on')]))
  await breathe()
  on = false
  store.release()
  await at.idle()
  assert.deepEqual(contents(await store.get('a')), ['ask a', 'done a'])
})

// ── frozen ─────────────────────────────────────────────────────────────────

const record = (id: string, ...messages: ChatMessage[]): ChatRecord => ({
  id,
  title: id,
  createdAt: 1,
  updatedAt: 1,
  messages,
})

test('a chat left while frozen is written at the thaw, also once it was let go', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('a', [])))
  at.saver.update()
  at.show(answered('a'))
  await at.idle()
  const thaw = at.saver.freeze()
  at.show(view('a', [...at.screen.messages, user('2', 'said while frozen')]))
  await at.saver.leave()
  at.show(view('b', []))
  // A chat never saved, left the same way.
  at.show(view('new', [user('n1', 'new and frozen')]))
  await at.saver.leave()
  at.saver.show(record('c', user('c1', 'see')), undefined)
  await at.idle()
  thaw()
  await at.idle()
  assert.deepEqual(contents(await store.get('a')), ['ask a', 'done a', 'said while frozen'])
  assert.deepEqual(contents(await store.get('new')), ['new and frozen'])
})

test('a chat opened again while frozen is shown as it was left, and written at the thaw', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('a', [])))
  at.saver.update()
  at.show(answered('a'))
  await at.idle()
  const thaw = at.saver.freeze()
  at.show(view('a', [...at.screen.messages, user('2', 'said while frozen')]))
  await at.saver.leave()
  at.show(view('b', []))
  await at.idle()
  assert.equal(await at.saver.open('a'), true)
  await at.idle()
  assert.deepEqual(
    at.screen.messages.map((m) => m.content),
    ['ask a', 'done a', 'said while frozen'],
  )
  thaw()
  await at.idle()
  assert.deepEqual(contents(await store.get('a')), ['ask a', 'done a', 'said while frozen'])
})

test('a chat left while answered and frozen is written at the thaw', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('b', [])))
  at.saver.update()
  const thaw = at.saver.freeze()
  at.show(running('a'))
  await at.saver.leave()
  at.show(view('b', []))
  await at.idle()
  thaw()
  await at.idle()
  assert.deepEqual(contents(await store.get('a')), ['ask a', ''])
})

test('a thaw after the view is gone writes, and leaves no timer', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('a', [])))
  at.saver.update()
  const thaw = at.saver.freeze()
  at.show(answered('a'))
  await at.idle()
  at.saver.stop()
  // The timers still pending: a write's own limit is gone once the store has answered.
  const waits = new Map<unknown, number>()
  const real = globalThis.setTimeout
  const realClear = globalThis.clearTimeout
  const restore = () => {
    globalThis.setTimeout = real
    globalThis.clearTimeout = realClear
  }
  t.after(restore)
  globalThis.setTimeout = ((task: () => void, ms?: number) => {
    const timer = real(task, ms)
    waits.set(timer, ms ?? 0)
    return timer
  }) as typeof setTimeout
  globalThis.clearTimeout = ((timer: ReturnType<typeof setTimeout>) => {
    waits.delete(timer)
    realClear(timer)
  }) as typeof clearTimeout
  thaw()
  await breathe()
  restore()
  assert.deepEqual(contents(await store.get('a')), ['ask a', 'done a'])
  assert.deepEqual(
    [...waits.values()].filter((ms) => ms >= 1000),
    [],
  )
})

test('after stop() no draft is scheduled, and a saver started again schedules them', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('a', []), { drafts: () => ({ intervalMs: 40 }) }))
  at.saver.update()
  at.show(running('a'))
  await at.idle()
  const writes = store.writes
  at.saver.stop()
  const stepped = running('a')
  stepped.messages[1] = writing('a-a', 'a', {
    content: 'half',
    steps: [{ status: 'done', toolCalls: [] } as never],
  })
  at.show(stepped)
  await sleep(120)
  assert.equal(store.writes, writes)
  at.saver.start()
  at.saver.update()
  // In its time, which grows with how long the last write took: waited for, not timed.
  for (let i = 0; i < 100 && store.writes === writes; i++) await sleep(50)
  await at.idle()
  assert.deepEqual(contents(await store.get('a')), ['ask a', 'half'])
})

// ── a host like React: the screen changes after `load` ─────────────────────

/** `load` only asks; `render` shows what was asked and tells the saver, as an effect does. */
const renderedScreenOf = (store: ChatRecordStore, initial: ChatView) => {
  let screen = initial
  let asked: ChatView | undefined
  const saver = new ChatSaver(store, {
    screen: () => screen,
    load: (chat) => {
      asked = view(chat.sessionId, chat.messages, { totalUsage: chat.totalUsage })
    },
  })
  saver.start()
  const at = {
    saver,
    get screen() {
      return screen
    },
    /** How many chats the saver keeps something of. */
    get kept(): number {
      return (saver as unknown as { chats: Map<string, unknown> }).chats.size
    },
    render(next: ChatView | undefined = asked) {
      if (!next) return
      asked = undefined
      screen = next
      saver.update()
    },
    async idle() {
      for (let round = 0; round < 3; round += 1) {
        await saver.serially(async () => {})
        await saver.waited()
        await breathe()
      }
    },
  }
  return at
}

test('chats browsed one after another are not all kept', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  for (let i = 0; i < 20; i += 1) {
    await store.save(record(`c${i}`, user(`u${i}`, `ask ${i}`), answer(`a${i}`, `done ${i}`)))
  }
  const at = started(t, renderedScreenOf(store, view('new', [])))
  at.saver.update()
  const writes = store.writes
  for (let i = 0; i < 20; i += 1) {
    assert.equal(await at.saver.open(`c${i}`), true)
    at.render()
    await at.idle()
  }
  assert.ok(at.kept <= 2, `${at.kept} chats kept`)
  assert.equal(store.writes, writes, 'nothing was rewritten')
  // Asked for one after another, and none rendered in between (the screen still shows `c19`).
  for (let i = 0; i < 19; i += 1) {
    assert.equal(await at.saver.open(`c${i}`), true)
    await at.idle()
  }
  assert.ok(at.kept <= 3, `${at.kept} chats kept, none rendered`)
  at.render()
  await at.idle()
  // New, empty chats left have nothing to keep either.
  for (let i = 0; i < 10; i += 1) {
    await at.saver.leave()
    at.render(view(`empty${i}`, []))
    await at.idle()
  }
  assert.ok(at.kept <= 2, `${at.kept} chats kept`)
})

test('a chat left before the record asked for is shown is saved, and not over that record', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  await store.save(record('old', user('o1', 'long ago'), answer('o2', 'indeed')))
  const at = started(t, renderedScreenOf(store, view('a', [user('1', 'keep me')])))
  at.saver.update()
  await at.saver.open('old')
  // Not rendered yet: the screen still shows `a`.
  await at.saver.leave()
  at.saver.update()
  await at.idle()
  at.render()
  await at.idle()
  assert.deepEqual(contents(await store.get('a')), ['keep me'])
  assert.deepEqual(contents(await store.get('old')), ['long ago', 'indeed'])
})

// ── given anew ─────────────────────────────────────────────────────────────

test('a hidden chat handed over as new objects, once read, is not saved twice over', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('shown', [])))
  const first = view('hidden', [user('1', 'ask'), answer('2', 'done')])
  at.saver.update(first)
  await at.idle()
  const writes = store.writes
  // The host read it again: the same messages, other objects.
  const again = view(
    'hidden',
    first.messages.map((m) => ({ ...m })),
  )
  at.saver.read(again)
  at.saver.update(again)
  await at.idle()
  assert.equal(store.writes, writes, 'nothing of it is new')
  at.saver.update(view('hidden', [...again.messages, user('3', 'more')]))
  await at.idle()
  assert.deepEqual(contents(await store.get('hidden')), ['ask', 'done', 'more'])
})

// ── another store, a chat let go ───────────────────────────────────────────

test('a chat missed while frozen is not written to another store', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const other = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('b', [])))
  at.saver.update()
  const thaw = at.saver.freeze()
  at.show(answered('a'))
  await at.saver.leave()
  at.show(view('b', []))
  at.saver.use(other)
  thaw()
  await at.idle()
  assert.deepEqual(await other.list(), [])
  assert.deepEqual(await store.list(), [])
})

test('what another store is given from now on goes there, and nothing of before', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const other = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('a', [])))
  at.show(answered('a'))
  await at.idle()
  at.saver.use(other)
  at.saver.update()
  await at.idle()
  at.show(view('a', [...at.screen.messages, user('2', 'in the other')]))
  await at.idle()
  assert.deepEqual(contents(await store.get('a')), ['ask a', 'done a'])
  assert.deepEqual(contents(await other.get('a')), ['ask a', 'done a', 'in the other'])
})

test('a chat let go of is kept no more, and is not saved twice over when handed over again', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('shown', [])))
  at.saver.update()
  const first = view('hidden', [user('1', 'ask'), answer('2', 'done')])
  at.saver.update(first)
  await at.idle()
  const kept = () => (at.saver as unknown as { chats: Map<string, unknown> }).chats.has('hidden')
  assert.equal(kept(), true)
  at.saver.release('hidden')
  await at.idle()
  assert.equal(kept(), false)
  at.saver.update(view('hidden', [...first.messages, user('3', 'later')]))
  await at.idle()
  assert.deepEqual(contents(await store.get('hidden')), ['ask', 'done', 'later'])
})

test('a chat’s token holds while nothing writes it, also once its state was let go', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('a', [])))
  at.saver.update()
  at.show(answered('a'))
  await at.idle()
  const token = at.saver.mayBeGone('a', true)
  assert.ok(token)
  // Another chat is shown: the one left is let go of.
  at.show(view('b', []))
  await at.idle()
  assert.equal(at.saver.sameSince('a', token), true)
  at.saver.update(view('a', [...answered('a').messages, user('2', 'more')]))
  await at.idle()
  assert.equal(at.saver.sameSince('a', token), false)
})

test('a write refused by a freeze does not replace what was missed since', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('a', [])))
  at.saver.update()
  store.hold()
  at.show(view('a', [user('1', 'one')]))
  await breathe()
  const thaw = at.saver.freeze()
  at.show(view('a', [...at.screen.messages, user('2', 'two')]))
  await at.saver.leave()
  at.show(view('b', []))
  // The write on its way is refused only now: it holds less than what was left.
  store.release()
  await at.idle()
  thaw()
  await at.idle()
  assert.deepEqual(contents(await store.get('a')), ['one', 'two'])
})

test('frozen and with the history off, what a view hands over is not written at the thaw', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  let enabled = true
  const at = started(t, screenOf(store, view('a', []), { enabled: () => enabled }))
  at.saver.update()
  const thaw = at.saver.freeze()
  enabled = false
  at.saver.update(view('hidden', [user('1', 'private'), answer('2', 'noted')]))
  await at.idle()
  enabled = true
  thaw()
  await at.idle()
  assert.equal(await store.get('hidden'), undefined)
})

test('a view shown from what was not written while frozen is not taken for stored', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('a', [])))
  at.saver.update()
  at.show(view('a', [user('1', 'one')]))
  await at.idle()
  const thaw = at.saver.freeze()
  at.show(view('a', [...at.screen.messages, user('2', 'two')]))
  await at.saver.leave()
  at.show(view('b', []))
  assert.equal(await at.saver.open('a'), true)
  // The host says of what it then shows that it is what it has.
  at.saver.read()
  await at.idle()
  thaw()
  await at.idle()
  assert.deepEqual(contents(await store.get('a')), ['one', 'two'])
})

// ── another store, while writes of the one before wait ─────────────────────

const two = () => [user('1', 'one'), user('2', 'two')]

const swapped = (t: TestContext, host: Partial<ChatSaverHost> = {}) => {
  const a = new TestStore({ dbName: freshDb() })
  const b = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(a, view('x', []), host))
  at.saver.update()
  return { a, b, at }
}

test('a save asked before another store is used is written to the one it was asked of', async (t) => {
  const { a, b, at } = swapped(t)
  const [one, more] = two()
  a.hold()
  at.show(view('x', [one!]))
  await breathe()
  // Waits for the write under way.
  at.show(view('x', [one!, more!]))
  at.saver.use(b)
  a.release()
  await at.idle()
  assert.deepEqual(contents(await a.get('x')), ['one', 'two'])
  assert.deepEqual(await b.list(), [])
})

test('what was asked of one store is not written to the next by a later save of it', async (t) => {
  const { a, b, at } = swapped(t)
  const [one, more] = two()
  a.hold()
  at.show(view('x', [one!]))
  await breathe()
  at.show(view('x', [one!, more!]))
  at.saver.use(b)
  // The next store's turns are its own: this one does not wait for the write to the one before.
  await at.saver.leave()
  assert.deepEqual(await b.list(), [])
  a.release()
  await at.idle()
  assert.deepEqual(contents(await a.get('x')), ['one', 'two'])
  assert.deepEqual(await b.list(), [])
})

test('saveNow asked before another store is used saves to the one it was asked of', async (t) => {
  const { a, b, at } = swapped(t)
  const [one, more] = two()
  a.hold()
  at.show(view('x', [one!]))
  await breathe()
  at.set(view('x', [one!, more!]))
  const saved = at.saver.saveNow()
  at.saver.use(b)
  a.release()
  await saved
  await at.idle()
  assert.deepEqual(contents(await a.get('x')), ['one', 'two'])
  assert.deepEqual(await b.list(), [])
})

test('a draft asked before another store is used is written to the one it was asked of', async (t) => {
  const { a, b, at } = swapped(t)
  a.hold()
  at.show(view('x', [user('1', 'one')]))
  await breathe()
  at.show(running('x', user('1', 'one')))
  at.saver.use(b)
  a.release()
  await at.idle()
  assert.deepEqual(contents(await a.get('x')), ['one', 'ask x', ''])
  assert.deepEqual(await b.list(), [])
})

test('an open asked before another store is used opens nothing of the one before', async (t) => {
  const { a, b, at } = swapped(t)
  await a.save(record('old', user('o', 'long ago')), undefined)
  a.hold()
  at.show(view('x', [user('1', 'one')]))
  await breathe()
  const opening = at.saver.open('old')
  at.saver.use(b)
  a.release()
  assert.equal(await opening, false)
  await at.idle()
  assert.equal(at.screen.sessionId, 'x')
})

test('a held chat asked of one store is not shown once another is used', async (t) => {
  const { a, b, at } = swapped(t)
  a.fail = true
  at.show(view('x', [user('1', 'one')]))
  await at.idle()
  at.show(view('y', []))
  await at.idle()
  a.hold()
  // Tries the held chat again before it shows it, and that fails too.
  const opening = at.saver.open('x')
  await breathe()
  at.saver.use(b)
  a.release()
  assert.equal(await opening, false)
  await at.idle()
  assert.equal(at.screen.sessionId, 'y')
})

test('a late write of the store before does not give the screen its record', async (t) => {
  const { a, b, at } = swapped(t)
  at.show(answered('x'))
  await at.idle()
  // Another window writes the chat of the first store.
  const saved = (await a.get('x'))!
  await a.put({
    ...saved,
    updatedAt: saved.updatedAt + 1,
    messages: [...saved.messages, user('9', 'theirs')],
  })
  a.hold()
  at.show(view('x', [...at.screen.messages, user('2', 'mine')]))
  await breathe()
  at.saver.use(b)
  const shown = at.screen.messages
  a.release()
  await at.idle()
  assert.equal(at.screen.messages, shown)
  assert.deepEqual(contents(await a.get('x')), ['ask x', 'done x', 'theirs', 'mine'])
  assert.deepEqual(await b.list(), [])
})

test('a retry asked of a store no longer used writes nothing', async (t) => {
  const { a, b, at } = swapped(t)
  a.fail = true
  at.show(view('x', [user('1', 'one')]))
  await at.idle()
  a.fail = false
  let open!: () => void
  void at.saver.serially(() => new Promise<void>((resolve) => (open = resolve)))
  await breathe()
  const retried = at.saver.retry('x')
  at.saver.use(b)
  open()
  await retried
  await at.idle()
  assert.equal(await a.get('x'), undefined)
  assert.deepEqual(await b.list(), [])
  assert.equal(unsavedChatsOf(a).list().length, 1)
})

// ── a store that does not answer ───────────────────────────────────────────

/** Writes exactly what it is given, over whatever it has: a store that merges nothing. */
class OverwriteStore extends OwnStore {
  override async save(given: ChatRecord) {
    await super.save(given, undefined)
    this.chats.set(given.id, given)
    return { record: given, merged: false }
  }
}

const given = async (t: TestContext, ms: number) => {
  await breathe()
  t.mock.timers.tick(ms)
  await breathe()
}

test('a write no store answers is given up: said, held, and the next write goes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new OwnStore()
  const at = started(t, screenOf(store, view('x', [])))
  at.saver.update()
  const [one, more] = two()
  store.hold()
  at.show(view('x', [one!]))
  await breathe()
  store.pass()
  at.show(view('x', [one!, more!]))
  await given(t, 3999)
  assert.deepEqual(at.failures, [])
  assert.equal(store.chats.size, 0, 'the next write waits for the one under way')
  await given(t, 1)
  assert.deepEqual(at.failures, ['x'])
  assert.deepEqual(contents(store.chats.get('x')), ['one', 'two'])
  assert.deepEqual(unsavedChatsOf(store).list(), [])
})

test('the latest of a chat whose write is given up is held, and tried again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new OwnStore()
  const at = started(t, screenOf(store, view('x', [])))
  at.saver.update()
  store.hold()
  at.show(view('x', [user('1', 'one')]))
  await given(t, 4000)
  const [held] = unsavedChatsOf(store).list()
  assert.deepEqual(
    held?.messages.map((m) => m.content),
    ['one'],
  )
  assert.equal((held?.error as Error).name, 'TimeoutError')
  store.pass()
  await given(t, 5000)
  assert.deepEqual(contents(store.chats.get('x')), ['one'])
  assert.deepEqual(unsavedChatsOf(store).list(), [])
})

test('what a given-up write fails with at last is what is said of it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('x', [])))
  at.saver.update()
  store.hold()
  at.show(view('x', [user('1', 'one')]))
  await given(t, 4000)
  store.fail = true
  store.release()
  await breathe()
  assert.equal((unsavedChatsOf(store).list()[0]?.error as Error).message, 'no room')
})

test('a write given up that lands over a newer one is followed by the newer one', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new OverwriteStore()
  const at = started(t, screenOf(store, view('x', [])))
  at.saver.update()
  const [one, more] = two()
  store.hold()
  at.show(view('x', [one!]))
  await breathe()
  store.pass()
  at.show(view('x', [one!, more!]))
  await given(t, 4000)
  assert.deepEqual(contents(store.chats.get('x')), ['one', 'two'])
  store.release()
  await breathe()
  assert.deepEqual(contents(store.chats.get('x')), ['one', 'two'])
})

test('the newer one is held when the store does not say what the late one left', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new OverwriteStore()
  const at = started(t, screenOf(store, view('x', [])))
  at.saver.update()
  const [one, more] = two()
  store.hold()
  at.show(view('x', [one!]))
  await breathe()
  store.pass()
  at.show(view('x', [one!, more!]))
  await given(t, 4000)
  store.get = () => new Promise(() => {})
  store.release()
  await given(t, 4000)
  const [held] = unsavedChatsOf(store).list()
  assert.deepEqual(
    held?.messages.map((m) => m.content),
    ['one', 'two'],
  )
})

test('a write given up is not made once a newer one was begun', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('x', [])))
  at.saver.update()
  const [one, more] = two()
  store.hold()
  at.show(view('x', [one!]))
  await breathe()
  store.pass()
  at.show(view('x', [one!, more!]))
  await given(t, 4000)
  const written = await store.get('x')
  assert.deepEqual(contents(written), ['one', 'two'])
  store.release()
  await breathe()
  assert.equal((await store.get('x'))?.updatedAt, written?.updatedAt)
})

// ── a deleted chat keeps nothing ───────────────────────────────────────────

test('the messages of a deleted chat are not kept', async (t) => {
  setFlagsFromString('--expose-gc')
  const gc = runInNewContext('gc') as () => void
  const store = new OwnStore()
  const at = started(t, screenOf(store, view('x', [])))
  // In a function of its own: nothing here holds the message once it returns.
  const deleted = await (async () => {
    const said = user('1', 'secret')
    at.show(view('x', [said]))
    await at.idle()
    await at.saver.forget('x')
    // Seen once more, as the chat still on screen: what it holds is known as deleted.
    at.saver.update()
    await at.idle()
    assert.equal(store.chats.size, 0)
    at.show(view('y', []))
    await at.idle()
    return new WeakRef(said)
  })()
  for (let i = 0; i < 5 && deleted.deref(); i += 1) {
    await new Promise((resolve) => setImmediate(resolve))
    gc()
  }
  assert.equal(deleted.deref(), undefined)
})

// ── a chat left while it is answered ───────────────────────────────────────

test('without drafts, a chat left while answered keeps its question', async (t) => {
  const store = new OwnStore()
  const at = started(t, screenOf(store, view('x', [])))
  at.saver.update()
  at.show(running('x', user('1', 'hello'), answer('2', 'hi')))
  await at.idle()
  assert.equal(store.chats.size, 0, 'no draft')
  await at.saver.leave()
  const left = store.chats.get('x')
  assert.deepEqual(contents(left), ['hello', 'hi', 'ask x'])
  // Left again: nothing is added.
  await at.saver.leave()
  assert.equal(store.chats.get('x'), left)
  // Another chat is shown, this one is handed over still, and its answer comes: once.
  at.show(view('y', []))
  at.saver.update(answered('x', user('1', 'hello'), answer('2', 'hi')))
  await at.idle()
  assert.deepEqual(contents(store.chats.get('x')), ['hello', 'hi', 'ask x', 'done x'])
})

// ── leaving a screen ───────────────────────────────────────────────────────

test('a chat shown over another saves what that one had not handed over', async (t) => {
  const store = new OwnStore()
  store.chats.set('old', record('old', user('o', 'long ago')))
  const at = started(t, screenOf(store, view('x', [])))
  at.saver.update()
  at.set(view('x', [user('1', 'not handed over')]))
  assert.equal(await at.saver.open('old'), true)
  await at.idle()
  assert.deepEqual(contents(store.chats.get('x')), ['not handed over'])
})

test('a screen about to be replaced by a record is not written when it is left', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  await store.save(record('old', user('o1', 'long ago')), undefined)
  const at = started(t, renderedScreenOf(store, view('b', [])))
  at.saver.update()
  await at.saver.open('old')
  at.render()
  await at.idle()
  // Another window adds to it, and it is read again: not on the screen yet.
  const saved = (await store.get('old'))!
  await store.put({
    ...saved,
    updatedAt: saved.updatedAt + 1,
    messages: [...saved.messages, user('o2', 'theirs')],
  })
  await at.saver.reread('old')
  await at.saver.leave()
  await at.idle()
  assert.deepEqual(contents(await store.get('old')), ['long ago', 'theirs'])
})

// ── frozen under a write ───────────────────────────────────────────────────

test('a save refused inside its write is written at the thaw', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('x', [])))
  at.saver.update()
  store.hold()
  at.show(answered('x'))
  await breathe()
  const thaw = at.saver.freeze()
  store.release()
  await at.idle()
  assert.equal(await store.get('x'), undefined)
  thaw()
  await at.idle()
  assert.deepEqual(contents(await store.get('x')), ['ask x', 'done x'])
})

test('a draft refused inside its write is written at the thaw', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('x', [])))
  at.saver.update()
  store.hold()
  at.show(running('x'))
  await breathe()
  assert.equal(store.writes, 1, 'the draft is under way')
  const thaw = at.saver.freeze()
  // The screen moves on without leave(): only the refused draft knows of this chat.
  at.set(view('y', []))
  store.release()
  await at.idle()
  thaw()
  await at.idle()
  assert.deepEqual(contents(await store.get('x')), ['ask x', ''])
})

test('a retry refused inside its write is written at the thaw', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('x', [])))
  at.saver.update()
  store.fail = true
  at.show(answered('x'))
  await at.idle()
  store.fail = false
  store.hold()
  const retried = at.saver.retry('x')
  await breathe()
  const thaw = at.saver.freeze()
  store.release()
  await retried
  await at.idle()
  assert.equal(await store.get('x'), undefined)
  thaw()
  await at.idle()
  assert.deepEqual(contents(await store.get('x')), ['ask x', 'done x'])
})

test('a retry of a chat left, refused inside its write, keeps the chat to be tried again', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('x', [])))
  at.saver.update()
  store.fail = true
  at.show(answered('x'))
  await at.idle()
  store.fail = false
  store.hold()
  const retried = at.saver.retry('x')
  at.show(view('y', []))
  await breathe()
  assert.equal(store.writes, 2, 'the retry is under way')
  const thaw = at.saver.freeze()
  store.release()
  await retried
  await at.idle()
  thaw()
  await at.idle()
  assert.equal(await store.get('x'), undefined)
  await at.saver.retry('x')
  await at.idle()
  assert.deepEqual(contents(await store.get('x')), ['ask x', 'done x'])
})

test('with the history off a held save is not tried', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  let enabled = true
  const at = started(t, screenOf(store, view('x', []), { enabled: () => enabled }))
  at.saver.update()
  store.fail = true
  at.show(answered('x'))
  await at.idle()
  // Not on screen any more: the held copy is what would be written.
  at.show(view('y', []))
  await at.idle()
  store.fail = false
  enabled = false
  await at.saver.retry('x')
  await at.idle()
  assert.equal(await store.get('x'), undefined)
})

test('after stop() a draft already scheduled is not written', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('x', []), { drafts: () => ({ intervalMs: 100_000 }) }))
  at.saver.update()
  at.show(running('x'))
  await breathe()
  const writes = store.writes
  const stepped = running('x')
  stepped.messages[1] = writing('x-a', 'x', {
    content: 'half',
    steps: [{ status: 'done', toolCalls: [] } as never],
  })
  // The same step again: its draft waits for its time.
  at.show(stepped)
  at.saver.stop()
  await given(t, 200_000)
  assert.equal(store.writes, writes)
})

test('a retry of an older copy does not take the place of a draft the store has not answered', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('x', []), { drafts: () => ({ intervalMs: 3000 }) }))
  at.saver.update()
  // The first turn's save fails: told, and held.
  store.fail = true
  at.show(view('x', [user('1', 'q1', 'r1'), answer('2', 'a1', 'r1')]))
  await breathe()
  assert.deepEqual(at.failures, ['x'])
  store.fail = false
  // The second is asked, and the chat is left, while the store does not answer.
  store.hold()
  at.show(
    view('x', [...at.screen.messages, user('3', 'q2', 'r2'), writing('4', 'r2')], {
      isRunning: true,
      runMessageId: '4',
    }),
  )
  await breathe()
  void at.saver.leave()
  at.show(view('y', []))
  await given(t, 4000)
  // What is asked from now on is answered: the retry lands first, the draft after it.
  store.pass()
  await given(t, 5000)
  store.release()
  await given(t, 100)
  assert.deepEqual(contents(await store.get('x')), ['q1', 'a1', 'q2', ''])
  assert.deepEqual(unsavedChatsOf(store).ids(), [])
})

test('a chat left while answered that cannot be saved is told, held and tried again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.mock.method(console, 'warn', () => {})
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('x', []), { drafts: () => ({ intervalMs: 3000 }) }))
  at.saver.update()
  store.fail = true
  at.show(running('x'))
  await breathe()
  // While it is on screen the save at the run's end tells of it.
  assert.deepEqual(at.failures, [])
  void at.saver.leave()
  at.show(view('y', []))
  await breathe()
  assert.deepEqual(at.failures, ['x'])
  assert.deepEqual(unsavedChatsOf(store).ids(), ['x'])
  // Shown again as interrupted: nothing of it goes on.
  await Promise.all([at.saver.open('x'), breathe()])
  assert.deepEqual(
    at.screen.messages.map((m) => [m.content, m.pending, m.interrupted ?? false]),
    [
      ['ask x', false, false],
      ['', false, true],
    ],
  )
  store.fail = false
  await at.saver.retryAll()
  assert.deepEqual(contents(await store.get('x')), ['ask x', ''])
  assert.deepEqual(unsavedChatsOf(store).ids(), [])
})

test('a chat left while answered is held no more once the store answers late', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.mock.method(console, 'warn', () => {})
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('x', []), { drafts: () => ({ intervalMs: 3000 }) }))
  at.saver.update()
  store.hold()
  at.show(running('x'))
  void at.saver.leave()
  at.show(view('y', []))
  await given(t, 4000)
  assert.deepEqual(unsavedChatsOf(store).ids(), ['x'])
  const { writes } = store
  store.release()
  await given(t, 100)
  assert.deepEqual(contents(await store.get('x')), ['ask x', ''])
  assert.deepEqual([unsavedChatsOf(store).ids(), store.writes], [[], writes])
})

test('a chat that is slow to open holds up no save, and is shown when it comes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new OwnStore()
  store.chats.set('old', record('old', user('o', 'long ago')))
  const at = started(t, screenOf(store, view('x', [])))
  at.saver.update()
  const open = async () => {
    store.hold('get')
    const opening = at.saver.open('old')
    await breathe()
    store.pass()
    return opening
  }
  // The person goes on in the chat on screen: it is saved, and stays there.
  const first = open()
  await breathe()
  at.show(view('x', [user('1', 'one')]))
  await given(t, 4000)
  assert.deepEqual(contents(store.chats.get('x')), ['one'])
  at.show(view('x', [...at.screen.messages, user('2', 'two')]))
  await given(t, 10)
  store.release()
  assert.equal(await first, false)
  assert.equal(at.screen.sessionId, 'x')
  assert.deepEqual(contents(store.chats.get('x')), ['one', 'two'])
  // Nothing done meanwhile: the chat asked for is shown.
  const second = open()
  await given(t, 4000)
  store.release()
  assert.equal(await second, true)
  assert.equal(at.screen.sessionId, 'old')
  assert.deepEqual(contents({ messages: at.screen.messages } as ChatRecord), ['long ago'])
  // (What is still under way clears its timers in this test's clock, not in the next one's.)
  await breathe()
})

test('a store that does not answer for another tab’s save holds up no save here', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new OwnStore()
  const at = started(t, screenOf(store, view('x', [])))
  at.saver.update()
  at.show(view('x', [user('1', 'one', 'r')]))
  await given(t, 10)
  store.hold('get')
  void at.saver.reread('x')
  await breathe()
  store.pass()
  at.show(view('x', [...at.screen.messages, user('2', 'two', 'r2')]))
  await given(t, 4000)
  assert.deepEqual(contents(store.chats.get('x')), ['one', 'two'])
})

test('a list that is not read again holds up no save', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new OwnStore()
  const listed = () => new Promise<void>(() => {})
  const at = started(t, screenOf(store, view('x', []), { listed }))
  at.saver.update()
  at.show(view('x', [user('1', 'one')]))
  await given(t, 10)
  at.show(view('x', [...at.screen.messages, user('2', 'two')]))
  await given(t, 4000)
  assert.deepEqual(contents(store.chats.get('x')), ['one', 'two'])
})

test('a store used again gets what was said while another one was used', async (t) => {
  const { a, b, at } = swapped(t)
  at.show(view('x', [user('1', 'one')]))
  await at.idle()
  at.saver.use(b)
  at.saver.update()
  at.show(view('x', [...at.screen.messages, user('2', 'two')]))
  await at.idle()
  at.saver.use(a)
  at.saver.update()
  at.show(view('x', [...at.screen.messages, user('3', 'three')]))
  await at.idle()
  assert.deepEqual(contents(await b.get('x')), ['one', 'two'])
  assert.deepEqual(contents(await a.get('x')), ['one', 'two', 'three'])
})

test('a save waiting while another store is used builds on what its own store has', async (t) => {
  for (const next of [view('x', [user('2', 'two')]), running('x')]) {
    const { a, b, at } = swapped(t, { drafts: () => ({ intervalMs: 1 }) })
    at.show(view('x', [user('1', 'one')]))
    await at.idle()
    let go!: () => void
    void at.saver.serially(() => new Promise<void>((resolve) => (go = resolve)))
    await breathe()
    at.show({ ...next, messages: [...at.screen.messages, ...next.messages] })
    at.saver.use(b)
    go()
    await at.idle()
    assert.deepEqual(contents(await a.get('x')), ['one', ...next.messages.map((m) => m.content)])
  }
})

test('a chat deleted while it is answered is not written again by a draft', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('x', []), { drafts: () => ({ intervalMs: 1 }) }))
  at.saver.update()
  at.show(running('x'))
  await at.idle()
  assert.deepEqual(contents(await store.get('x')), ['ask x', ''])
  await at.saver.forget('x')
  const steps = [{ status: 'done', toolCalls: [] }] as unknown as ChatMessage['steps']
  at.show({
    ...running('x'),
    messages: [at.screen.messages[0]!, writing('x-a', 'x', { steps })],
  })
  await sleep(30)
  await at.idle()
  assert.equal(await store.get('x'), undefined)
})

test('a delete that lands late takes nothing said in the chat since, also once it was left', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.mock.method(console, 'warn', () => {})
  for (const goes of ['lands first', 'stays', 'leaves', 'forgets'] as const) {
    const store = new OwnStore()
    let land!: () => void
    const at = started(t, screenOf(store, view('x', []), { drafts: () => ({ intervalMs: 1 }) }))
    at.saver.update()
    at.show(running('x'))
    await breathe()
    assert.deepEqual(contents(store.chats.get('x')), ['ask x', ''])
    // The message is taken back before its run began; the store does not answer the delete.
    const remove = store.delete.bind(store)
    store.delete = async (id) => {
      await new Promise<void>((resolve) => (land = resolve))
      return remove(id)
    }
    at.show(view('x', []))
    await given(t, 4000)
    store.delete = remove
    if (goes === 'lands first') {
      land()
      await given(t, 10)
      assert.equal(store.chats.has('x'), false)
    }
    at.show(view('x', [user('n1', 'more', 'r9'), answer('n2', 'done', 'r9')]))
    await breathe()
    assert.deepEqual(contents(store.chats.get('x')), ['more', 'done'])
    if (goes === 'leaves' || goes === 'forgets') {
      void at.saver.leave()
      at.show(view('y', [user('y1', 'elsewhere')]))
      await given(t, 10)
    }
    if (goes === 'forgets') await at.saver.forget('x')
    land()
    await given(t, 10)
    const left = goes === 'forgets' ? undefined : ['more', 'done']
    assert.deepEqual(contents(store.chats.get('x')), left, goes)
    assert.deepEqual(unsavedChatsOf(store).ids(), [])
  }
})

test('a message taken back whose record is not read holds up no later save', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.mock.method(console, 'warn', () => {})
  const store = new OwnStore()
  const at = started(t, screenOf(store, view('x', []), { drafts: () => ({ intervalMs: 1 }) }))
  at.saver.update()
  at.show(running('x'))
  await breathe()
  store.hold('get')
  at.show(view('x', []))
  await breathe()
  store.pass()
  await given(t, 4000)
  at.show(view('x', [user('n1', 'more', 'r9'), answer('n2', 'done', 'r9')]))
  await breathe()
  assert.deepEqual(contents(store.chats.get('x')), ['more', 'done'])
})

test('a chat slow to open is not shown once something else happened', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  // One transcript for every empty chat, as a host may have.
  const empty: ChatMessage[] = []
  const cases: Record<
    string,
    (at: ReturnType<typeof screenOf>, store: OwnStore) => void | Promise<unknown>
  > = {
    'nothing happened': () => {},
    'a message sent before the limit': (at) => at.show(view('x', [user('1', 'one')])),
    'a run going on': (at) => at.set(view('x', empty, { isRunning: true })),
    'a new chat': (at) => at.show(view('new', empty)),
    'another store': (at) => at.saver.use(new OwnStore()),
    'the view gone': (at) => at.saver.stop(),
    'the chat deleted': (at) => at.saver.forget('old'),
  }
  // Before the open was given up for the time being, and after.
  for (const [name, happens] of Object.entries(cases))
    for (const when of [1000, 5000]) {
      const store = new OwnStore()
      store.chats.set('old', record('old', user('o', 'long ago')))
      const loaded: string[] = []
      const at = started(
        t,
        screenOf(store, view('x', empty), { load: (chat) => void loaded.push(chat.sessionId) }),
      )
      at.saver.update()
      // (Read before the delete, answered after it.)
      let answer!: () => void
      const old = store.chats.get('old')
      store.get = () => new Promise((resolve) => (answer = () => resolve(old)))
      const opening = at.saver.open('old')
      await given(t, when)
      const over = happens(at, store)
      await given(t, 4000)
      answer()
      await over
      assert.equal(await opening, name === 'nothing happened', name)
      assert.deepEqual(loaded, name === 'nothing happened' ? ['old'] : [], name)
    }
})

test('of chats asked for one after another the last one is shown', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  // How long after the first the second is asked for and how long that one waits, which is
  // answered first, and whether the screen follows `load` at once (or later, as a React one does).
  for (const [waits, late] of [
    [0, 0],
    [4000, 0],
    [4000, 4000],
  ] as const) {
    for (const order of [
      [0, 1],
      [1, 0],
    ]) {
      for (const follows of [true, false]) {
        for (const next of ['b', 'a new chat']) {
          const store = new OwnStore()
          const answers: (() => void)[] = []
          const read = store.get.bind(store)
          store.get = (id) =>
            id === 'x'
              ? read(id)
              : new Promise((resolve) =>
                  answers.push(() => resolve(record(id, user(`${id}-1`, id)))),
                )
          const loaded: string[] = []
          const at = started(
            t,
            screenOf(store, view('x', []), {
              load: (chat) => {
                loaded.push(chat.sessionId)
                if (follows) at.show(view(chat.sessionId, chat.messages))
              },
            }),
          )
          at.saver.update()
          const first = at.saver.open('a')
          await given(t, waits)
          if (next === 'b') void at.saver.open('b')
          else {
            void at.saver.leave()
            at.show(view('new', []))
          }
          await breathe()
          await given(t, late)
          for (const i of order) {
            answers[i]?.()
            await given(t, 10)
          }
          // (The second is read once the first is out of its way.)
          answers.at(-1)!()
          await given(t, 10)
          assert.equal(await first, false)
          assert.deepEqual(loaded, next === 'b' ? ['b'] : [], `${waits} ${order} ${next}`)
        }
      }
    }
  }
})

test('a chat deleted while one save of it is under way and another waits stays deleted', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new OwnStore()
  const calls: [string, () => void][] = []
  const save = store.save.bind(store)
  const remove = store.delete.bind(store)
  store.save = (...args) =>
    new Promise((resolve) => calls.push(['save', () => resolve(save(...args))]))
  store.delete = (id) => new Promise((resolve) => calls.push(['delete', () => resolve(remove(id))]))
  const at = started(t, screenOf(store, view('x', [])))
  at.saver.update()
  const one = [user('1', 'one', 'r1'), answer('2', 'done', 'r1')]
  at.show(view('x', one))
  await breathe()
  const deleted = at.saver.forget('x')
  await breathe()
  // More is said in it, and it is left, before the store answers the first save.
  at.set(running('x', ...one))
  void at.saver.leave()
  at.show(view('y', []))
  await breathe()
  const asked = () => calls.map(([what]) => what)
  calls[0]![1]()
  await breathe()
  assert.deepEqual(asked(), ['save', 'save'], 'the delete waits for the second one too')
  calls[1]![1]()
  await breathe()
  assert.deepEqual(asked(), ['save', 'save', 'delete'])
  calls[2]![1]()
  await deleted
  assert.equal(store.chats.has('x'), false)
})

test('a chat deleted while it is read is not shown', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new OwnStore()
  store.chats.set('old', record('old', user('o', 'long ago')))
  const loaded: string[] = []
  const at = started(
    t,
    screenOf(store, view('x', []), { load: (chat) => void loaded.push(chat.sessionId) }),
  )
  at.saver.update()
  let answer!: () => void
  const old = store.chats.get('old')
  store.get = () => new Promise((resolve) => (answer = () => resolve(old)))
  const opening = at.saver.open('old')
  await breathe()
  await at.saver.forget('old')
  answer()
  assert.equal(await opening, false)
  assert.deepEqual(loaded, [])
})

test('a chat asked for and passed over is not read', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new OwnStore()
  const asked: string[] = []
  store.get = (id) => {
    asked.push(id)
    return new Promise(() => {})
  }
  const at = started(t, screenOf(store, view('x', [])))
  at.saver.update()
  for (const id of ['a', 'b', 'c']) void at.saver.open(id)
  await given(t, 4000)
  assert.deepEqual(asked, ['c'])
  await given(t, 4000)
})

test('a chat the store does not have is told as missing; one passed over is not', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new OwnStore()
  store.chats.set('a', record('a', user('1', 'one')))
  const at = started(t, screenOf(store, view('x', [])))
  at.saver.update()
  const missing: string[] = []
  const open = (id: string) => at.saver.open(id, { onMissing: () => missing.push(id) })
  assert.equal(await open('gone'), false)
  const first = open('never')
  const second = open('a')
  assert.deepEqual(await Promise.all([first, second]), [false, true])
  assert.deepEqual(missing, ['gone'])
  // One that answers late, with nothing.
  let answer!: () => void
  store.get = () => new Promise((resolve) => (answer = () => resolve(undefined)))
  const late = open('slow')
  await given(t, 4000)
  answer()
  assert.equal(await late, false)
  assert.deepEqual(missing, ['gone', 'slow'])
})

test('a chat deleted under a run and there again keeps what is said here and there', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new OwnStore()
  const at = started(t, screenOf(store, view('x', []), { drafts: () => ({ intervalMs: 1 }) }))
  at.saver.update()
  at.show(running('x'))
  await breathe()
  store.chats.delete('x')
  at.show(answered('x'))
  await given(t, 10)
  assert.equal(store.chats.has('x'), false, 'the end of its run does not bring it back')
  store.chats.set('x', record('x', user('9', 'theirs')))
  at.show(view('x', [...at.screen.messages, user('8', 'more')]))
  await given(t, 10)
  const said = contents(store.chats.get('x'))!
  for (const text of ['ask x', 'theirs', 'more']) assert.ok(said.includes(text), `${text}: ${said}`)
})

test('another tab’s save the store did not hand over is read at the next change', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new OwnStore()
  const at = started(t, screenOf(store, view('x', [])))
  at.saver.update()
  at.show(view('x', [user('1', 'one', 'r')]))
  await given(t, 10)
  store.chats.set('x', { ...record('x', user('1', 'one', 'r'), user('2', 'theirs', 'r2')) })
  store.hold('get')
  void at.saver.reread('x')
  await breathe()
  store.pass()
  await given(t, 4000)
  assert.deepEqual(
    at.screen.messages.map((m) => m.content),
    ['one'],
  )
  at.show({ ...at.screen, messages: [...at.screen.messages] })
  await given(t, 10)
  assert.deepEqual(
    at.screen.messages.map((m) => m.content),
    ['one', 'theirs'],
  )
})

test('a store used again and again gets all that was said under the other', async (t) => {
  for (const how of ['saved', 'a draft', 'failed, then tried again']) {
    const { a, b, at } = swapped(t, { drafts: () => ({ intervalMs: 1 }) })
    t.mock.method(console, 'warn', () => {})
    const use = async (store: TestStore) => {
      at.saver.use(store)
      at.saver.update()
      await at.idle()
    }
    at.show(view('x', [user('1', 'one')]))
    await at.idle()
    await use(b)
    at.show(view('x', [...at.screen.messages, user('2', 'two')]))
    await at.idle()
    for (const store of [a, b, a]) await use(store)
    if (how === 'a draft') {
      at.show(running('x', ...at.screen.messages))
      await at.idle()
      assert.deepEqual(contents(await a.get('x')), ['one', 'two', 'ask x', ''])
      continue
    }
    a.fail = how !== 'saved'
    at.show(view('x', [...at.screen.messages, user('3', 'three')]))
    await at.idle()
    await at.saver.leave()
    at.show(view('y', []))
    await at.idle()
    a.fail = false
    await at.saver.retryAll()
    assert.deepEqual(contents(await a.get('x')), ['one', 'two', 'three'], how)
  }
})

test('a chat deleted while its last draft is not answered is not held', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.mock.method(console, 'warn', () => {})
  const store = new OwnStore()
  const at = started(t, screenOf(store, view('x', []), { drafts: () => ({ intervalMs: 3000 }) }))
  at.saver.update()
  store.hold()
  at.set(running('x'))
  void at.saver.leave()
  at.show(view('y', []))
  await breathe()
  // Another view of the same store deletes it.
  unsavedChatsOf(store).deleting('x', 4000)(true)
  await given(t, 4000)
  assert.deepEqual([unsavedChatsOf(store).ids(), at.failures], [[], []])
})

test('an older draft that lands does not end what is held of a newer one', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.mock.method(console, 'warn', () => {})
  const store = new OwnStore()
  const at = started(t, screenOf(store, view('x', []), { drafts: () => ({ intervalMs: 1 }) }))
  at.saver.update()
  store.hold()
  at.show(running('x'))
  await given(t, 4000)
  // What was asked first lands while the newer one, held, was refused.
  const held = record('x', ...running('x').messages, user('9', 'newer', 'r9'))
  unsavedChatsOf(store).hold({ view: held, base: undefined, saved: false, error: new Error('no') })
  store.release()
  await given(t, 10)
  assert.deepEqual(unsavedChatsOf(store).ids(), ['x'])
})

// A run builds the person's message anew as it starts (`run.start`): the same words, a new object.
test('a deleted chat still followed is not brought back as its run starts', async (t) => {
  const store = new TestStore({ dbName: freshDb() })
  const at = started(t, screenOf(store, view('shown', [])))
  const held = running('gone')
  at.saver.update(held)
  await at.idle()
  await at.saver.forget('gone')
  at.saver.update(held)
  at.saver.update(running('gone'))
  await at.idle()
  assert.equal(await store.get('gone'), undefined)
  at.saver.update(answered('gone'))
  await at.idle()
  assert.equal(await store.get('gone'), undefined, 'nor by its end')
})

test('nor is one that another window deleted', async (t) => {
  const dbName = freshDb()
  const store = new TestStore({ dbName })
  const other = new ChatHistoryStore({ dbName })
  const at = started(t, screenOf(store, view('shown', [])))
  at.saver.update(running('gone'))
  await at.idle()
  await other.delete('gone')
  // A later step is written: the chat is found gone.
  const stepped = running('gone')
  stepped.messages[1] = writing('gone-a', 'gone', {
    steps: [{ status: 'done', toolCalls: [] } as never],
  })
  at.saver.update({ ...stepped, isRunning: false })
  await at.idle()
  assert.equal(await store.get('gone'), undefined)
  at.saver.update(answered('gone'))
  await at.idle()
  assert.equal(await store.get('gone'), undefined)
  // Nor once the saver has let the chat go and is handed it again.
  at.saver.release('gone')
  await at.idle()
  at.saver.update(answered('gone'))
  await at.idle()
  assert.equal(await store.get('gone'), undefined)
})

test('words said after a deletion bring the chat back, found as they are written', async (t) => {
  const dbName = freshDb()
  const store = new TestStore({ dbName })
  const other = new ChatHistoryStore({ dbName })
  const at = started(t, screenOf(store, view('shown', [])))
  at.saver.update(answered('gone'))
  await at.idle()
  await other.delete('gone')
  // Sent, and written: the chat is found deleted.
  const sent = view(
    'gone',
    [...answered('gone').messages, user('n-q', 'and now', 'n'), writing('n-a', 'n')],
    { isRunning: true, runMessageId: 'n-a' },
  )
  at.saver.update(sent)
  await at.idle()
  assert.equal(await store.get('gone'), undefined)
  // Its run started, which builds the message anew, and ended.
  const before = sent.messages.slice(0, 2)
  at.saver.update(view('gone', [...before, user('n-q', 'and now', 'n'), answer('n-a', 'ok', 'n')]))
  await at.idle()
  assert.equal(contents(await store.get('gone'))?.[2], 'and now')
})

test('opening a chat that is followed shows it as the host has it, not as stored', async (t) => {
  const dbName = freshDb()
  const store = new TestStore({ dbName })
  const other = new ChatHistoryStore({ dbName })
  const loaded: ChatMessage[][] = []
  const at = started(
    t,
    screenOf(store, view('shown', []), { load: (chat) => void loaded.push(chat.messages) }),
  )
  at.saver.update(running('x'))
  await at.idle()
  // Another window adds a turn to the record; the run here has said more since its draft.
  await other.putMerged('x', (stored) => ({
    ...stored!,
    updatedAt: stored!.updatedAt + 1,
    messages: [...stored!.messages, user('t1', 'from the other tab'), answer('t2', 'there')],
  }))
  const live = running('x')
  live.messages[1] = writing('x-a', 'x', { content: 'half an ans' })
  at.saver.update(live)
  assert.equal(await at.saver.open('x'), true)
  assert.deepEqual(loaded, [live.messages])
  // What the host holds never saw the other window's turn: it is kept all the same.
  at.show(live)
  at.saver.release('x')
  at.show(answered('x'))
  await at.idle()
  assert.deepEqual(contents(await store.get('x')), [
    'ask x',
    'done x',
    'from the other tab',
    'there',
  ])
})
