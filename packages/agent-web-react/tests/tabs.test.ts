import 'fake-indexeddb/auto'
import { forceCloseDatabase } from 'fake-indexeddb'
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { mock, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  AgentChat,
  agentStateReducer,
  ChatHistoryStore,
  createInitialAgentState,
  agentStatusOf,
  mergeChatRecord,
  onStorageChange,
  saveChat,
  unchangedSince,
  pendingApprovalsOf,
  type AgentAction,
  type AgentEvent,
  type AgentUiState,
  type StorageChange,
} from '../dist/index.js'
import * as core from '../dist/index.js'
// Internal (not exported): what every hook that follows other tabs uses. No imports of its own.
import { followOtherTabs, remoteAnswerOf } from '../src/util.ts'

// Several tabs, the React side: the reducer folds another tab's run (relayed by the core's
// watchSession) into the same state as a run of this tab's, the chat history store announces a
// write once it COMMITTED, and the chat panel says what is going on elsewhere. The flows in a
// browser - two pages of the demo - are e2e/tabs.spec.ts.

// Two "tabs" in one process: the core's test seam names the tab a caller is in.
const als = new AsyncLocalStorage<string>()
;(globalThis as Record<symbol, unknown>)[Symbol.for('@dudko.dev/agent-web:tab-test')] = () =>
  als.getStore()
const inTab = <T>(name: string, fn: () => T): T => als.run(name, fn)
/**
 * Wait until `check()` holds - a loaded machine delivers late, never never (the bound only costs
 * time when the test fails). It polls once per turn of the event loop (`setImmediate`), so it
 * also works while a test has `setTimeout` on mocked time.
 */
const until = async (check: () => boolean, what: string, ms = 30_000): Promise<void> => {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setImmediate(r))
  }
}

const fold = (events: AgentEvent[], remote = false, state = createInitialAgentState()) =>
  events.reduce<AgentUiState>(
    (s, event) => agentStateReducer(s, { type: 'event', event, at: 1, remote } as AgentAction),
    state,
  )

const step = { id: 's1', description: 'Look' }
const run: AgentEvent[] = [
  { type: 'run.start', goal: 'the goal', runId: 'r1', seq: 1, attempt: 1 },
  { type: 'plan.created', plan: { thought: '', steps: [step] }, seq: 2, attempt: 1 },
  { type: 'step.start', step, index: 1, total: 1, seq: 3, attempt: 1 },
  { type: 'final.text-delta', delta: 'Half an ans', seq: 4, attempt: 1 },
]

// ── the reducer ──────────────────────────────────────────────────────────────────────────────

test('tabs: another tab’s run folds into the same view as a run of this tab’s, and keeps `remote`', () => {
  const watching = agentStateReducer(createInitialAgentState(), {
    type: 'remote',
    remote: { running: true, runId: 'r1' },
  })
  const s = fold(run, true, watching)
  assert.deepEqual(s.remote, { running: true, runId: 'r1' })
  assert.equal(s.messages.length, 2)
  assert.equal(s.messages[0].content, 'the goal')
  assert.equal(s.messages[1].pending, true)
  assert.equal(s.steps.length, 1)
  assert.equal(s.finalText, 'Half an ans')
  // The turn is marked as the other tab's (that tab saves it).
  assert.deepEqual(
    s.messages.map((m) => m.remote),
    [true, true],
  )
  // The same events as this tab's: the same view, without the marks.
  const local = fold(run)
  assert.equal(local.remote, undefined)
  assert.equal(local.messages[0].remote, undefined)
  const { remote: _r, ...rest } = s
  void _r
  const unmark = (m: AgentUiState['messages'][number]) => {
    const { remote: _m, ...other } = m
    void _m
    return other
  }
  assert.deepEqual(
    { ...rest, messages: rest.messages.map(unmark), events: [] },
    { ...local, events: [] },
  )
})

test('tabs: a run of this tab’s ends the view of another tab’s run', () => {
  let s = agentStateReducer(createInitialAgentState(), {
    type: 'remote',
    remote: { running: false, runId: 'r1', ended: 'done' },
  })
  s = fold(run, true, s)
  assert.ok(s.remote)
  s = fold([{ type: 'run.start', goal: 'mine', runId: 'r2' }], false, s)
  assert.equal(s.remote, undefined)
  assert.equal(s.messages.at(-2)?.content, 'mine')
})

test('tabs: a consent request of another tab’s run is marked - shown, never answered here', () => {
  const ask: AgentEvent = {
    type: 'tool.approval-requested',
    id: 'a1',
    name: 'write_file',
    input: {},
    readOnly: false,
    step,
  }
  const remote = fold([...run, ask], true)
  assert.equal(remote.approvals[0].remote, true)
  assert.equal(remote.approvals[0].status, 'pending')
  const local = fold([...run, ask])
  assert.equal(local.approvals[0].remote, undefined)
  // What this tab may answer (useAgent's pendingApprovals): its own, never the other tab's.
  assert.deepEqual(pendingApprovalsOf(remote), [])
  assert.deepEqual(
    pendingApprovalsOf(local).map((a) => a.id),
    ['a1'],
  )
})

test('tabs: that tab gone mid-run finishes its answer as cut short; done or stopped leave it be', () => {
  const watching = agentStateReducer(createInitialAgentState(), {
    type: 'remote',
    remote: { running: true, runId: 'r1' },
  })
  const mid = fold(run, true, watching)
  const gone = agentStateReducer(mid, {
    type: 'remote',
    remote: { running: false, runId: 'r1', ended: 'gone' },
  })
  const answer = gone.messages.at(-1)!
  assert.equal(answer.pending, false)
  assert.equal(answer.error, true)
  assert.equal(answer.content, 'Half an ans', 'what had arrived')
  assert.equal(gone.remote?.ended, 'gone')
  // A run that said it was over is finished by its own events; the state just records it.
  const done = agentStateReducer(mid, {
    type: 'remote',
    remote: { running: false, runId: 'r1', ended: 'done' },
  })
  assert.equal(done.messages.at(-1)?.pending, true)
  assert.equal(agentStateReducer(done, { type: 'remote', remote: undefined }).remote, undefined)
})

test('tabs: this tab’s run waiting for the session - busy, then acquired; a stop or a run error ends the wait', () => {
  const busy: AgentEvent = { type: 'session.busy', sessionId: 's', heldBy: 'another-tab' }
  let s = fold([busy])
  assert.deepEqual(s.sessionBusy, { heldBy: 'another-tab' })
  s = fold([{ type: 'session.acquired', sessionId: 's', waitedMs: 5 }], false, s)
  assert.equal('sessionBusy' in s, false)
  assert.equal('sessionBusy' in fold([busy, { type: 'stopped' }]), false)
  assert.equal('sessionBusy' in fold([busy, { type: 'error', phase: 'run', error: 'x' }]), false)
  // A run that starts has the session.
  assert.equal('sessionBusy' in fold([busy, run[0]]), false)
})

// ── the chat history store ───────────────────────────────────────────────────────────────────

let n = 0
const freshDb = () => `chats-tabs-${(n += 1)}`
const record = (id: string, text: string) => ({
  id,
  title: text,
  createdAt: 1,
  updatedAt: 2,
  messages: [{ id: 'msg-0', role: 'user' as const, content: text, pending: false }],
})

test('tabs: a saved chat is announced to the other tabs after it committed - by id, never its messages', async () => {
  const db = freshDb()
  const reader = inTab('B', () => new ChatHistoryStore({ dbName: db }))
  const heard: StorageChange[] = []
  const seen: unknown[] = []
  const stop = inTab('B', () =>
    onStorageChange(db, (c) => {
      heard.push(c)
      if (c.key) void reader.get(c.key).then((r) => seen.push(r?.messages[0].content))
    }),
  )
  const raw: unknown[] = []
  const spy = new BroadcastChannel(`@dudko.dev/agent-web/storage:${db}`)
  // Never keep the process alive, whatever an assertion below does.
  ;(spy as unknown as { unref?: () => void }).unref?.()
  spy.onmessage = (e) => raw.push(e.data)
  try {
    const store = inTab('A', () => new ChatHistoryStore({ dbName: db }))
    assert.equal(store.dbName, db)
    await inTab('A', () => store.put(record('chat-1', 'PRIVATE-MESSAGE')))
    await until(() => seen.length > 0, 'the read made when the notice arrived')
    assert.deepEqual(heard, [{ kind: 'chats', op: 'put', key: 'chat-1' }])
    assert.deepEqual(seen, ['PRIVATE-MESSAGE'], 'read when heard: it was committed')
    await until(() => raw.length > 0, 'the spy')
    assert.ok(!JSON.stringify(raw).includes('PRIVATE-MESSAGE'), 'the notice holds no message')
    await inTab('A', () => store.delete('chat-1'))
    await inTab('A', () => store.clear())
    await until(() => heard.length >= 3, 'the delete and clear notices')
    assert.deepEqual(heard.slice(1), [
      { kind: 'chats', op: 'delete', key: 'chat-1' },
      { kind: 'chats', op: 'clear' },
    ])
  } finally {
    stop()
    spy.close()
  }
})

// Another tab deletes the chats' database ("delete everything") or a newer copy upgrades it: the
// browser sends `versionchange` to every open connection and waits (`blocked`) until each is
// closed. In fake-indexeddb, as in a browser, that other tab is a second connection of the name.
const fromAnotherConnection = (r: IDBOpenDBRequest, store: ChatHistoryStore) =>
  new Promise<'done' | 'blocked'>((resolve, reject) => {
    r.onsuccess = () => {
      ;(r.result as IDBDatabase | undefined)?.close?.()
      resolve('done')
    }
    r.onblocked = () => {
      resolve('blocked')
      // The answer is in; the request would wait for ever (and keep the process alive): the
      // store's connection is closed the way the browser closes one.
      void connectionOf(store)?.then((db) => forceCloseDatabase(db))
    }
    r.onerror = () => reject(r.error)
  })
const connectionOf = (store: ChatHistoryStore) =>
  (store as unknown as { db?: Promise<IDBDatabase> }).db

test('tabs: another tab deletes the chats’ database while this store has it open - it is not held up, and the store works again on a new, empty one', async () => {
  const db = freshDb()
  const store = new ChatHistoryStore({ dbName: db })
  await store.put(record('chat-1', 'before'))
  assert.equal((await store.list()).length, 1, 'its connection is open')
  assert.equal(await fromAnotherConnection(indexedDB.deleteDatabase(db), store), 'done')
  assert.deepEqual(await store.list(), [], 'the chats went with the database')
  await store.put(record('chat-2', 'after'))
  assert.equal((await store.get('chat-2'))?.messages[0].content, 'after')
  const merged = await store.putMerged('chat-2', (stored) => ({ ...stored!, title: 'merged' }))
  assert.equal(merged.title, 'merged')
})

test('tabs: an upgrade by another connection (a newer copy) is not held up either; this copy then says it cannot open it', async () => {
  const db = freshDb()
  const store = new ChatHistoryStore({ dbName: db })
  await store.put(record('chat-1', 'before'))
  assert.equal(await fromAnotherConnection(indexedDB.open(db, 99), store), 'done')
  await assert.rejects(store.list(), { name: 'VersionError' })
  // Nothing failed is kept: once the database is one this copy knows again, it opens.
  assert.equal(await fromAnotherConnection(indexedDB.deleteDatabase(db), store), 'done')
  assert.deepEqual(await store.list(), [])
})

test('tabs: a chats connection the browser closed by itself is let go - the next use opens a new one', async () => {
  const db = freshDb()
  const store = new ChatHistoryStore({ dbName: db })
  await store.put(record('chat-1', 'kept'))
  const first = await connectionOf(store)!
  forceCloseDatabase(first)
  assert.equal((await store.get('chat-1'))?.title, 'kept')
  assert.notEqual(await connectionOf(store), first)
})

test('tabs: a chat write that fails is not announced; a chat store in memory announces nothing', async () => {
  const db = freshDb()
  const heard: StorageChange[] = []
  const stop = inTab('B', () => onStorageChange(db, (c) => heard.push(c)))
  const store = inTab('A', () => new ChatHistoryStore({ dbName: db }))
  // A record IndexedDB cannot clone: the write fails, and nothing is said.
  await assert.rejects(
    inTab('A', () => store.put({ ...record('chat-2', 'x'), title: (() => 1) as never })),
  )
  const memory = inTab('A', () => new ChatHistoryStore({ memory: true }))
  assert.equal(memory.dbName, undefined)
  await inTab('A', () => memory.put(record('chat-3', 'y')))
  // A write of the same tab that IS announced, after the two that must not be: one channel, one
  // sender, in order - when it is heard, anything said before it has been heard.
  await inTab('A', () => store.put(record('chat-after', 'z')))
  await until(() => heard.length > 0, 'the notice of the write that succeeded')
  assert.deepEqual(heard, [{ kind: 'chats', op: 'put', key: 'chat-after' }])
  stop()
})

test('tabs: the writing tab does not hear its own chat saves', async () => {
  const db = freshDb()
  const heard: StorageChange[] = []
  const stop = inTab('A', () => onStorageChange(db, (c) => heard.push(c)))
  const elsewhere: StorageChange[] = []
  const stopElsewhere = inTab('B', () => onStorageChange(db, (c) => elsewhere.push(c)))
  await inTab('A', () => new ChatHistoryStore({ dbName: db }).put(record('chat-4', 'z')))
  await until(() => elsewhere.length > 0, 'the notice, in another tab')
  // The writing tab's listener is alive and has caught up: it hears another tab's save, announced
  // after its own.
  await inTab('B', () => new ChatHistoryStore({ dbName: db }).put(record('chat-5', 'z')))
  await until(() => heard.length > 0, "the other tab's notice")
  assert.deepEqual(heard, [{ kind: 'chats', op: 'put', key: 'chat-5' }])
  assert.deepEqual(elsewhere, [{ kind: 'chats', op: 'put', key: 'chat-4' }])
  stop()
  stopElsewhere()
})

// ── saving a chat another tab saved meanwhile ────────────────────────────────────────────────

const msg = (id: string, role: 'user' | 'assistant', content: string, extra = {}) => ({
  id,
  role,
  content,
  pending: false,
  ...extra,
})
const usage = (total: number) => ({
  inputTokens: total,
  outputTokens: 0,
  totalTokens: total,
  reasoningTokens: 0,
  cachedInputTokens: 0,
  cacheWriteTokens: 0,
})

test('tabs: a chat nobody else saved since is saved as shown (the mark of a relayed turn dropped)', () => {
  const view = {
    id: 'c',
    title: 't',
    createdAt: 5,
    updatedAt: 9,
    messages: [msg('msg-0', 'user', 'hi'), msg('msg-1', 'assistant', 'hello', { remote: true })],
  }
  const { record, merged } = mergeChatRecord(
    view,
    { ...view, updatedAt: 3 },
    { known: new Set(), updatedAt: 3 },
  )
  assert.equal(merged, false)
  // The relayed turn is never saved from the tab that only followed it: that tab saves its own.
  assert.deepEqual(
    record.messages.map((m) => m.content),
    ['hi'],
  )
  assert.equal(mergeChatRecord(view, undefined, undefined).merged, false)
})

test('tabs: a chat another tab saved since keeps its record - this tab’s own new turns go after it', () => {
  const base = [msg('msg-0', 'user', 'hello'), msg('msg-1', 'assistant', 'Hi.')]
  // The other tab's record: its whole turn (not clipped).
  const stored = {
    id: 'c',
    title: 'hello',
    createdAt: 1,
    updatedAt: 20,
    totalUsage: usage(100),
    messages: [
      ...base,
      msg('msg-2', 'user', 'slow job'),
      msg('msg-3', 'assistant', 'THE FULL ANSWER'),
    ],
  }
  // This tab: what it had read (2 messages at t=10), the other tab's turn as relayed (clipped,
  // marked), then a turn of its own - with ids that collide with the stored ones.
  const view = {
    id: 'c',
    title: 'hello',
    createdAt: 1,
    updatedAt: 30,
    totalUsage: usage(999),
    messages: [
      ...base,
      msg('msg-2', 'user', 'slow job', { remote: true }),
      msg('msg-3', 'assistant', 'THE FULL…', { remote: true }),
      msg('msg-4', 'user', 'second question'),
      msg('msg-5', 'assistant', 'Second answer.', { usage: usage(7) }),
    ],
  }
  const { record, merged } = mergeChatRecord(view, stored, { known: new Set(base), updatedAt: 10 })
  assert.equal(merged, true)
  assert.deepEqual(
    record.messages.map((m) => [m.id, m.content]),
    [
      ['msg-0', 'hello'],
      ['msg-1', 'Hi.'],
      ['msg-2', 'slow job'],
      ['msg-3', 'THE FULL ANSWER'],
      ['msg-4', 'second question'],
      ['msg-5', 'Second answer.'],
    ],
  )
  assert.equal(record.totalUsage?.totalTokens, 107, 'the stored total and this tab’s own turn')
  assert.equal(record.createdAt, 1)
  // Without the relayed copy in view (a tab that never heard the other run): the same result.
  const blind = { ...view, messages: [...base, view.messages[4], view.messages[5]] }
  assert.deepEqual(
    mergeChatRecord(blind, stored, { known: new Set(base), updatedAt: 10 }).record.messages.map(
      (m) => m.content,
    ),
    ['hello', 'Hi.', 'slow job', 'THE FULL ANSWER', 'second question', 'Second answer.'],
  )
})

test('tabs: a burst of notices from another tab is ONE refresh here, ~100 ms after the last', async (t) => {
  // The coalescing timer runs on mocked time: "a burst" and "100 ms after the last" are then
  // exact, whatever the machine does between two notices (on real time a loaded one could take
  // longer than the 100 ms between two writes, and the burst was two). The notices themselves
  // travel for real (IndexedDB and the channel use no `setTimeout`).
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const db = freshDb()
  const writer = inTab('A', () => new ChatHistoryStore({ dbName: db }))
  const seen: string[] = []
  let settles = 0
  const stop = inTab('B', () =>
    followOtherTabs(
      core,
      db,
      (change) => {
        seen.push(`${change.op}:${change.key}`)
        return change.kind === 'chats'
      },
      () => (settles += 1),
    ),
  )
  // Another listener of the same tab, on the same channel: it hears what the hook hears, in the
  // same breath - also once the hook has unsubscribed.
  const heard: StorageChange[] = []
  const stopHeard = inTab('B', () => onStorageChange(db, (c) => heard.push(c)))
  try {
    for (let i = 0; i < 5; i++) await inTab('A', () => writer.put(record(`c${i}`, 'x')))
    await until(() => seen.length === 5, 'five notices')
    assert.equal(settles, 0, 'not on every notice')
    mock.timers.tick(99)
    assert.equal(settles, 0, 'not before 100 ms after the last')
    mock.timers.tick(1)
    assert.equal(settles, 1, '100 ms after the last')
    mock.timers.tick(10_000)
    assert.equal(settles, 1, 'one for the burst')
    // A notice after the refresh starts the next burst: one more, again 100 ms later.
    await inTab('A', () => writer.put(record('next', 'x')))
    await until(() => seen.length === 6, 'the sixth notice')
    mock.timers.tick(100)
    assert.equal(settles, 2)
    // Notices the hook does not follow schedule nothing; a hook without the core API is a no-op.
    assert.equal(
      typeof followOtherTabs(
        {},
        db,
        () => true,
        () => {},
      ),
      'function',
    )
    // A pending settle is dropped by the unsubscribe.
    await inTab('A', () => writer.put(record('pending', 'x')))
    await until(() => seen.length === 7, 'the seventh notice')
  } finally {
    stop()
  }
  mock.timers.tick(10_000)
  assert.equal(settles, 2, 'the pending settle was dropped')
  // Unsubscribed: nothing more.
  await inTab('A', () => writer.put(record('late', 'x')))
  await until(() => heard.some((c) => c.key === 'late'), 'the late notice, in the tab')
  mock.timers.tick(10_000)
  assert.equal(seen.length, 7, 'the hook heard nothing after it unsubscribed')
  assert.equal(settles, 2)
  stopHeard()
})

test('tabs: a reset or a trim in this tab drops none of the other tab’s turns - the merge goes by identity, not by count', () => {
  const read = [msg('msg-0', 'user', 'one'), msg('msg-1', 'assistant', 'One.')]
  const stored = {
    id: 'c',
    title: 'one',
    createdAt: 1,
    updatedAt: 20,
    messages: [...read, msg('msg-2', 'user', 'two'), msg('msg-3', 'assistant', 'Two.')],
  }
  // This tab trimmed what it had read down to one message, then ran a turn of its own: by a
  // count (2 read) its first new message would have been taken as already saved.
  const view = {
    id: 'c',
    title: 'one',
    createdAt: 1,
    updatedAt: 30,
    messages: [read[0], msg('msg-2', 'user', 'mine'), msg('msg-3', 'assistant', 'Mine.')],
  }
  const { record, merged } = mergeChatRecord(view, stored, { known: new Set(read), updatedAt: 10 })
  assert.equal(merged, true)
  assert.deepEqual(
    record.messages.map((m) => m.content),
    ['one', 'One.', 'two', 'Two.', 'mine', 'Mine.'],
  )
  // An edited copy of a message read is this tab's own (a new object): it is kept, not dropped.
  const edited = { ...view, messages: [{ ...read[0], content: 'one, edited' }] }
  assert.deepEqual(
    mergeChatRecord(edited, stored, { known: new Set(read), updatedAt: 10 }).record.messages.map(
      (m) => m.content,
    ),
    ['one', 'One.', 'two', 'Two.', 'one, edited'],
  )
  // Nothing new since: the very objects read are "unchanged" - an equal copy is not.
  assert.equal(unchangedSince(read, { known: new Set(read), updatedAt: 1 }), true)
  assert.equal(unchangedSince([...read], { known: new Set(read), updatedAt: 1 }), true)
  assert.equal(
    unchangedSince([read[0], { ...read[1] }], { known: new Set(read), updatedAt: 1 }),
    false,
  )
  assert.equal(unchangedSince([read[0]], { known: new Set(read), updatedAt: 1 }), false)
  assert.equal(unchangedSince(read, undefined), false)
})

test('tabs: two tabs saving one chat, in both orders - one transaction each, and both turns kept', async () => {
  const opened = [msg('msg-0', 'user', 'hello'), msg('msg-1', 'assistant', 'Hi.')]
  for (const order of [
    ['A', 'B'],
    ['B', 'A'],
  ] as const) {
    const db = freshDb()
    const stores = {
      A: inTab('A', () => new ChatHistoryStore({ dbName: db })),
      B: inTab('B', () => new ChatHistoryStore({ dbName: db })),
    }
    const first = await inTab('A', () =>
      saveChat(
        stores.A,
        { id: 'c', title: 'hello', createdAt: 1, updatedAt: 5, messages: opened },
        undefined,
      ),
    )
    // Both tabs read that record; each then runs a turn of its own and saves it.
    const base = { known: new Set(first.record.messages), updatedAt: first.record.updatedAt }
    const turn = (who: 'A' | 'B', at: number) => ({
      id: 'c',
      title: 'hello',
      createdAt: 1,
      updatedAt: at,
      messages: [
        ...first.record.messages,
        msg('msg-2', 'user', `${who} asks`),
        // The other tab's turn, as relayed here, is never saved from this tab.
        msg('msg-9', 'assistant', 'relayed', { remote: true }),
        msg('msg-3', 'assistant', `${who} answers`),
      ],
    })
    const [x, y] = order
    const rx = await inTab(x, () => saveChat(stores[x], turn(x, 10), base))
    const ry = await inTab(y, () => saveChat(stores[y], turn(y, 11), base))
    assert.equal(rx.merged, false, `${order}: the first save had nothing newer to merge`)
    assert.equal(ry.merged, true, `${order}: the second merged onto the first`)
    const saved = await stores.A.get('c')
    assert.deepEqual(
      saved?.messages.map((m) => m.content),
      ['hello', 'Hi.', `${x} asks`, `${x} answers`, `${y} asks`, `${y} answers`],
      `${order}`,
    )
    assert.equal(
      saved?.messages.some((m) => m.remote || m.content === 'relayed'),
      false,
    )
    assert.deepEqual(
      saved?.messages.map((m) => m.id),
      ['msg-0', 'msg-1', 'msg-2', 'msg-3', 'msg-4', 'msg-5'],
      'renumbered after the stored ones',
    )
    // Both at once: whichever transaction runs second reads the first's record inside it.
    const now = await stores.A.get('c')
    const again = { known: new Set(now!.messages), updatedAt: now!.updatedAt }
    const more = (who: 'A' | 'B', at: number) => ({
      ...turn(who, at),
      messages: [...now!.messages, msg('x', 'user', `${who} again`)],
    })
    const both = await Promise.all([
      inTab('A', () => saveChat(stores.A, more('A', 20), again)),
      inTab('B', () => saveChat(stores.B, more('B', 21), again)),
    ])
    assert.equal(both.filter((r) => r.merged).length, 1, `${order}: exactly one merged`)
    const last = (await stores.B.get('c'))!.messages.map((m) => m.content).slice(-2)
    assert.deepEqual([...last].sort(), ['A again', 'B again'], `${order}: neither save lost`)
  }
})

// ── a turn saved late, by a tab the browser froze ────────────────────────────────────────────
// The owner's sequence (one chat in two tabs, iOS freezing the one out of sight): A runs T1 and
// gives the session back (the core's `track.end`, BEFORE `run()` resolves), and the browser
// freezes A before its save starts. B only followed T1 (`remote`: B never saves it); B's own T2
// takes the free session - the agent's memory has T1 - and B saves `[…, T2]` over a record that
// has no T1 yet. A wakes and saves T1 onto that newer record: T1 keeps its place, before T2.

/** A run of one turn as the core emits it, folded at the hook's clock (`at`). */
const turn = (goal: string, answer: string, runId: string, at: number): AgentAction[] => [
  { type: 'event', event: { type: 'run.start', goal, runId }, at },
  { type: 'event', event: { type: 'final.text-delta', delta: answer }, at: at + 1 },
  { type: 'event', event: { type: 'final', text: answer }, at: at + 2 },
]
const relayed = (actions: AgentAction[]): AgentAction[] =>
  actions.map((a) => ({ ...a, remote: true }) as AgentAction)
const tabView = (loaded: AgentUiState['messages'], ...runs: AgentAction[][]) =>
  runs
    .flat()
    .reduce(
      (s, a) => agentStateReducer(s, a),
      agentStateReducer(createInitialAgentState(), { type: 'load', messages: loaded }),
    )
const chatOf = (state: AgentUiState, updatedAt: number) => ({
  id: 'c',
  title: 'hello',
  createdAt: 1,
  updatedAt,
  messages: state.messages,
})
const contents = (record: { messages: { content: string }[] } | undefined) =>
  record?.messages.map((m) => m.content)

test('tabs: a turn a frozen tab saves late keeps its place - before the turn another tab ran after it and saved first', async () => {
  for (const followed of [true, false]) {
    const db = freshDb()
    const stores = {
      A: inTab('A', () => new ChatHistoryStore({ dbName: db })),
      B: inTab('B', () => new ChatHistoryStore({ dbName: db })),
    }
    // The chat as both tabs have it: A saved its first turn, B opened it.
    const first = await inTab('A', () =>
      saveChat(
        stores.A,
        {
          id: 'c',
          title: 'hello',
          createdAt: 1,
          updatedAt: 50,
          messages: [msg('msg-0', 'user', 'hello'), msg('msg-1', 'assistant', 'Hi.')],
        },
        undefined,
      ),
    )
    const opened = (await inTab('B', () => stores.B.get('c')))!
    const baseA = { known: new Set(first.record.messages), updatedAt: first.record.updatedAt }
    const baseB = { known: new Set(opened.messages), updatedAt: opened.updatedAt }
    // A's T1 (at 100), followed by B as relayed - or not at all (B's watch had not caught up).
    const t1 = turn('first job', 'First.', 'r1', 100)
    const a = tabView(first.record.messages, t1)
    // B's T2 ran once T1 had given the session back (at 200).
    const b = tabView(
      opened.messages,
      ...(followed ? [relayed(t1)] : []),
      turn('second job', 'Second.', 'r2', 200),
    )
    // A is frozen: its save waits until it wakes.
    let wake!: () => void
    const woken = new Promise<void>((resolve) => (wake = resolve))
    const savedByA = woken.then(() => inTab('A', () => saveChat(stores.A, chatOf(a, 400), baseA)))
    const savedByB = await inTab('B', () => saveChat(stores.B, chatOf(b, 300), baseB))
    assert.equal(savedByB.merged, false, 'nothing newer than what B read: its own turn, saved')
    assert.deepEqual(
      contents(await stores.B.get('c')),
      ['hello', 'Hi.', 'second job', 'Second.'],
      'B never saves the turn it only followed',
    )
    wake()
    const late = await savedByA
    assert.equal(late.merged, true, `followed ${followed}: A merged onto B's newer record`)
    const saved = await stores.B.get('c')
    assert.deepEqual(
      contents(saved),
      ['hello', 'Hi.', 'first job', 'First.', 'second job', 'Second.'],
      `followed ${followed}: the turns in the order they ran`,
    )
    assert.equal(new Set(saved?.messages.map((m) => m.id)).size, 6, 'ids still unique')
    assert.equal(
      saved?.messages.some((m) => m.remote),
      false,
    )
    assert.deepEqual(contents(late.record), contents(saved), 'what A shows next')
  }
})

test('tabs: a turn saved late goes by when its turn began - A’s next turn, after B’s, stays after it', () => {
  const read = [msg('msg-0', 'user', 'hello'), msg('msg-1', 'assistant', 'Hi.')]
  // A ran T1 (100), then - B's T2 having taken the session in between (200) - T3 (300), and
  // saved both late. B's record has T2 only.
  const a = tabView(
    read,
    turn('first job', 'First.', 'r1', 100),
    turn('third job', 'Third.', 'r3', 300),
  )
  const b = tabView(read, turn('second job', 'Second.', 'r2', 200))
  const stored = { ...chatOf(b, 250), messages: [...read, ...b.messages.slice(2)] }
  const { record, merged } = mergeChatRecord(chatOf(a, 400), stored, {
    known: new Set(read),
    updatedAt: 60,
  })
  assert.equal(merged, true)
  assert.deepEqual(contents(record), [
    'hello',
    'Hi.',
    'first job',
    'First.',
    'second job',
    'Second.',
    'third job',
    'Third.',
  ])
})

test('tabs: the run’s start time is on both messages of its turn (the hook’s clock) - none without one', () => {
  const s = tabView([], turn('a goal', 'An answer.', 'r1', 100))
  assert.deepEqual(
    s.messages.map((m) => [m.role, m.startedAt, m.pending]),
    [
      ['user', 100, false],
      ['assistant', 100, false],
    ],
  )
  // Folded without timestamps (a host's own reducer use): no time, as before.
  const untimed = agentStateReducer(createInitialAgentState(), {
    type: 'event',
    event: { type: 'run.start', goal: 'a goal', runId: 'r1' },
  }).messages
  assert.equal(untimed.length, 2)
  assert.equal(
    untimed.some((m) => 'startedAt' in m),
    false,
  )
})

test('tabs: placed by turn only where it can tell - a stored message without a time is never passed, nor is one of the same time', () => {
  const base = { known: new Set<AgentUiState['messages'][number]>(), updatedAt: 10 }
  const mine = [
    msg('m-1', 'user', 'mine', { startedAt: 100 }),
    msg('m-2', 'assistant', 'Mine.', { startedAt: 100 }),
  ]
  const merge = (stored: ReturnType<typeof msg>[], own = mine) =>
    contents(
      mergeChatRecord(
        { id: 'c', title: 't', createdAt: 1, updatedAt: 30, messages: own },
        { id: 'c', title: 't', createdAt: 1, updatedAt: 20, messages: stored },
        base,
      ).record,
    )
  const later = [
    msg('msg-0', 'user', 'later', { startedAt: 200 }),
    msg('msg-1', 'assistant', 'Later.', { startedAt: 200 }),
  ]
  assert.deepEqual(merge(later), ['mine', 'Mine.', 'later', 'Later.'], 'a later turn: before it')
  // A chat saved before turns had a time: merged as it always was - this tab's own after it.
  const old = [msg('msg-0', 'user', 'old'), msg('msg-1', 'assistant', 'Old.')]
  assert.deepEqual(merge(old), ['old', 'Old.', 'mine', 'Mine.'])
  // ...and a later turn saved after it: before that turn, never before the old ones.
  assert.deepEqual(merge([...old, ...later]), ['old', 'Old.', 'mine', 'Mine.', 'later', 'Later.'])
  // A message without a time in the middle (a turn that failed before its run began): never
  // passed, even with a later turn after it.
  const early = msg('msg-2', 'user', 'early', { startedAt: 50 })
  const untimed = msg('msg-3', 'assistant', 'refused')
  assert.deepEqual(merge([early, untimed, ...later]), [
    'early',
    'refused',
    'mine',
    'Mine.',
    'later',
    'Later.',
  ])
  // The same time: the stored one first (as before).
  const same = later.map((m) => ({ ...m, startedAt: 100 }))
  assert.deepEqual(merge(same), ['later', 'Later.', 'mine', 'Mine.'])
  // A message of this tab's without a time goes after everything stored, and so does every one
  // of its own after it.
  assert.deepEqual(merge(later, [mine[0], msg('m-3', 'assistant', 'no time'), mine[1]]), [
    'mine',
    'later',
    'Later.',
    'no time',
    'Mine.',
  ])
  // What is not a finite number is no time (a record from elsewhere): never passed.
  for (const bad of ['300', Number.NaN, Number.POSITIVE_INFINITY, null]) {
    const odd = later.map((m) => ({ ...m, startedAt: bad as never }))
    assert.deepEqual(merge(odd), ['later', 'Later.', 'mine', 'Mine.'], `startedAt ${String(bad)}`)
  }
})

test('tabs: a goal waiting for the session shows as queued; a stop of that wait clears only the wait', () => {
  // This tab follows another tab's run, a consent request of it pending here.
  let s = agentStateReducer(createInitialAgentState(), {
    type: 'remote',
    remote: { running: true, runId: 'r1' },
  })
  const ask: AgentEvent = {
    type: 'tool.approval-requested',
    id: 'a1',
    name: 'write_file',
    input: {},
    readOnly: false,
    step,
  }
  s = fold([...run, ask], true, s)
  // Then the user sends here: this tab's run waits for the other one.
  s = agentStateReducer(s, {
    type: 'event',
    event: { type: 'session.busy', sessionId: 's', heldBy: 'another-tab' },
    goal: 'my question',
  } as AgentAction)
  assert.deepEqual(s.sessionBusy, { heldBy: 'another-tab', goal: 'my question' })
  assert.deepEqual(
    s.queued.map((q) => q.text),
    ['my question'],
  )
  const waiting = s
  // The wait is stopped (this tab's run, that never began).
  s = fold([{ type: 'stopped' }], false, s)
  assert.equal('sessionBusy' in s, false)
  assert.deepEqual(s.queued, [])
  assert.equal(s.stopped, waiting.stopped, 'the followed run is not the one that stopped')
  assert.equal(s.messages.at(-1)?.pending, true, 'the followed answer still streams')
  assert.equal(s.approvals[0].status, 'pending', 'its consent request untouched')
  assert.equal(s.remote?.running, true)
  // The same stop relayed from the other tab IS that run's.
  assert.equal(fold([{ type: 'stopped' }], true, waiting).stopped, true)
  // The wait over (the session acquired): the queued goal goes - the run starts with it.
  assert.deepEqual(
    fold([{ type: 'session.acquired', sessionId: 's', waitedMs: 3 }], false, waiting).queued,
    [],
  )
})

test('tabs: a goal waiting for the session is marked so, only while the wait lasts - a followed run’s queue is not', () => {
  // This tab follows another tab's run, which has a message of its own queued.
  let s = agentStateReducer(createInitialAgentState(), {
    type: 'remote',
    remote: { running: true, runId: 'r1' },
  })
  s = fold([...run, { type: 'message.queued', id: 'q1', text: 'theirs' }], true, s)
  const busy = (heldBy: 'another-tab' | 'this-tab', state: AgentUiState) =>
    agentStateReducer(state, {
      type: 'event',
      event: { type: 'session.busy', sessionId: 's', heldBy },
      goal: 'my question',
    } as AgentAction)
  const waiting = busy('another-tab', s)
  assert.deepEqual(
    waiting.queued.map((q) => [q.text, q.session]),
    [
      ['theirs', undefined],
      ['my question', 'another-tab'],
    ],
  )
  // Waiting for a run of this same tab: marked with who holds it.
  assert.deepEqual(
    busy('this-tab', createInitialAgentState()).queued.map((q) => q.session),
    ['this-tab'],
  )
  // The wait over - the session acquired, or the wait stopped: the marked entry goes, the
  // followed run's stays as it was.
  for (const over of [
    { type: 'session.acquired', sessionId: 's', waitedMs: 3 },
    { type: 'stopped' },
  ] as AgentEvent[]) {
    assert.deepEqual(
      fold([over], false, waiting).queued.map((q) => [q.text, q.session]),
      [['theirs', undefined]],
      over.type,
    )
  }
  // A message queued after the run got the session is the steering kind again.
  const started = fold(
    [
      { type: 'session.acquired', sessionId: 's', waitedMs: 3 },
      { ...run[0], runId: 'r2' },
      { type: 'message.queued', id: 'q2', text: 'more' },
    ] as AgentEvent[],
    false,
    busy('another-tab', createInitialAgentState()),
  )
  assert.deepEqual(
    started.queued.map((q) => [q.text, q.session]),
    [['more', undefined]],
  )
})

test('tabs: another tab’s app is never instantiated here; its elicitation requests are marked remote', () => {
  const app: AgentEvent = {
    type: 'mcp.app',
    id: 'mcp-app-1',
    server: 'travel',
    tool: 'travel__flights_search',
    toolName: 'flights.search',
    resourceUri: 'ui://travel/results.html',
    input: {},
    result: {},
    step,
  }
  assert.equal(fold([...run, app], true).apps, undefined)
  assert.equal(fold([...run, app]).apps?.length, 1)
  const nested: AgentEvent = { type: 'subagent.event', id: 'sa1', name: 'helper', event: app }
  assert.equal(fold([...run, nested], true).apps, undefined)
  assert.equal(fold([...run, nested]).apps?.length, 1)
  const elicit: AgentEvent = {
    type: 'mcp.elicitation-requested',
    id: 'e1',
    server: 'wx',
    tool: 'wx__elicit',
    mode: 'url',
    message: 'Sign in',
    url: 'https://example.test/',
    step,
  } as AgentEvent
  assert.equal(fold([...run, elicit], true).elicitations?.[0].remote, true)
  assert.equal(fold([...run, elicit]).elicitations?.[0].remote, undefined)
  const deep: AgentEvent = { type: 'subagent.event', id: 'sa1', name: 'helper', event: elicit }
  assert.equal(fold([...run, deep], true).elicitations?.[0].remote, true)
})

test('tabs: the status shows another tab’s run only over ready or idle - never over building or an error', () => {
  const remote = { running: true, runId: 'r1' }
  assert.equal(agentStatusOf({ status: 'ready', remote }), 'running')
  assert.equal(agentStatusOf({ status: 'idle', remote }), 'running')
  assert.equal(agentStatusOf({ status: 'initializing', remote }), 'initializing')
  assert.equal(agentStatusOf({ status: 'error', remote }), 'error')
  assert.equal(agentStatusOf({ status: 'ready', remote: { ...remote, running: false } }), 'ready')
  assert.equal(agentStatusOf({ status: 'ready' }), 'ready')
})

// ── the chat panel ───────────────────────────────────────────────────────────────────────────

const controllerOf = (state: Partial<AgentUiState>) =>
  ({
    ...createInitialAgentState(),
    ...state,
    pendingApprovals: [],
    approvalMode: 'autopilot',
    isRunning: Boolean(state.remote?.running),
    isReady: true,
    run: async () => undefined,
    stop: () => {},
    stopRemote: () => {},
    send: () => false,
    sendRemote: () => false,
    stopSubagent: () => false,
    forgetSkill: async () => false,
    sendUndelivered: () => {},
    discardUndelivered: () => {},
    reset: () => {},
    reload: () => {},
    approve: () => {},
    deny: () => {},
    setApprovalMode: () => {},
    compact: async () => undefined,
    sessionId: 's',
    loadChat: () => {},
    agent: undefined,
  }) as unknown as Parameters<typeof AgentChat>[0]['controller']

const chat = (state: Partial<AgentUiState>, props: Record<string, unknown> = {}) =>
  renderToStaticMarkup(createElement(AgentChat, { controller: controllerOf(state), ...props }))

test('tabs: the chat says the conversation runs in another tab, that it waits there, or that it went away', () => {
  assert.doesNotMatch(chat({}), /awr-tabnote/)
  const running = chat({ remote: { running: true, runId: 'r1' } })
  assert.match(running, /class="awr-tabnote" role="status"/)
  assert.match(running, /Running in another tab/)
  const waiting = chat({
    remote: { running: true },
    approvals: [
      { id: 'a', name: 't', input: {}, readOnly: false, status: 'pending', remote: true },
    ],
  })
  assert.match(waiting, /It waits for an answer in the other tab/)
  // ...and no buttons to answer it here (the hook leaves it out of pendingApprovals).
  assert.doesNotMatch(waiting, /Allow once|>Approve</)
  assert.match(chat({ remote: { running: false, ended: 'gone' } }), /closed before it finished/)
  assert.match(
    chat({ sessionBusy: { heldBy: 'another-tab' } }),
    /Waiting for the other tab to finish this conversation/,
  )
  assert.match(
    chat({ sessionBusy: { heldBy: 'this-tab' } }),
    /Waiting for the other run of this conversation to finish/,
  )
})

test('tabs: the composer says a goal waits for the other tab (or run) to finish - not for the agent’s next step', () => {
  const queued = (session?: 'another-tab' | 'this-tab') => [
    { id: 'waiting-for-session', text: 'my question', ...(session ? { session } : {}) },
  ]
  const tab = chat({ queued: queued('another-tab'), sessionBusy: { heldBy: 'another-tab' } })
  assert.match(tab, /class="awr-queued__state">waiting for the other tab to finish</)
  assert.doesNotMatch(tab, /waiting for the agent’s next step/)
  const sameTab = chat({ queued: queued('this-tab'), sessionBusy: { heldBy: 'this-tab' } })
  assert.match(sameTab, /class="awr-queued__state">waiting for the other run to finish</)
  // A steering message is still what it was.
  assert.match(
    chat({ queued: queued() }),
    /class="awr-queued__state">waiting for the agent’s next step</,
  )
  // Relabelled through `labels`, like every string.
  assert.match(
    chat(
      { queued: queued('another-tab'), sessionBusy: { heldBy: 'another-tab' } },
      { labels: { queuedForSession: (who: string) => `ждёт: ${who}` } },
    ),
    /class="awr-queued__state">ждёт: another-tab</,
  )
})

test('tabs: the notes can be hidden (showOtherTabs) and relabelled', () => {
  assert.doesNotMatch(
    chat(
      { remote: { running: true }, sessionBusy: { heldBy: 'another-tab' } },
      {
        showOtherTabs: false,
      },
    ),
    /awr-tabnote/,
  )
  const relabelled = chat(
    { remote: { running: true }, sessionBusy: { heldBy: 'this-tab' } },
    {
      labels: {
        remoteRunning: 'В другой вкладке',
        sessionBusy: (who: string) => `ждём: ${who}`,
      },
    },
  )
  assert.match(relabelled, /В другой вкладке/)
  assert.match(relabelled, /ждём: this-tab/)
})

test('tabs: a message written from another tab keeps that mark, queued and where it arrived', () => {
  const s = fold([
    ...run,
    { type: 'message.queued', id: 'q1', text: 'from B', origin: 'another-tab' },
    { type: 'message.queued', id: 'q2', text: 'mine' },
  ] as AgentEvent[])
  assert.deepEqual(
    s.queued.map((q) => [q.text, q.origin]),
    [
      ['from B', 'another-tab'],
      ['mine', undefined],
    ],
  )
  const d = fold(
    [
      { type: 'message.delivered', id: 'q1', text: 'from B', at: 'step', origin: 'another-tab' },
    ] as AgentEvent[],
    false,
    s,
  )
  assert.equal(d.notes[0].origin, 'another-tab')
  const html = chat({ queued: s.queued, notes: d.notes })
  assert.match(html, /from another tab/)
  assert.match(chat({ queued: s.queued }, { labels: { fromAnotherTab: 'de B' } }), /de B/)
  assert.doesNotMatch(chat({ queued: s.queued.slice(1) }), /from another tab/)
})

test('tabs: a sent goal shows at once, before its run has the session - then the run’s own turn takes its place', () => {
  const submit = (s: AgentUiState) =>
    agentStateReducer(s, { type: 'submitted', goal: 'the goal' } as AgentAction)
  // Before run.start (the lock is being granted): the turn is already in the transcript.
  const sent = submit(createInitialAgentState())
  assert.deepEqual(
    sent.messages.map((m) => [m.role, m.content, m.pending]),
    [
      ['user', 'the goal', false],
      ['assistant', '', true],
    ],
  )
  assert.equal(submit(sent).messages.length, 2, 'once')
  // run.start replaces it: one turn, not two.
  const started = fold([run[0]], false, sent)
  assert.deepEqual(
    started.messages.map((m) => [m.role, m.content]),
    [
      ['user', 'the goal'],
      ['assistant', ''],
    ],
  )
  assert.equal('submitted' in started, false)
  assert.equal(started.runMessageId, started.messages[1].id)
  // A wait for the session: the text is a queued item, not a turn.
  const waiting = agentStateReducer(sent, {
    type: 'event',
    event: { type: 'session.busy', sessionId: 's', heldBy: 'another-tab' },
    goal: 'the goal',
  } as AgentAction)
  assert.deepEqual(waiting.messages, [])
  assert.deepEqual(
    waiting.queued.map((q) => q.text),
    ['the goal'],
  )
  // Stopped before it began: the turn goes. Refused (an error): the turn stays, with the error.
  assert.deepEqual(fold([{ type: 'stopped' }], false, sent).messages, [])
  const failed = fold([{ type: 'error', phase: 'run', error: 'busy' }], false, sent)
  assert.equal(failed.messages.length, 2)
  assert.equal(failed.messages[1].pending, false)
  assert.match(failed.messages[1].content, /busy/)
  // Another tab's run.start leaves this tab's sent turn alone.
  assert.equal(fold([run[0]], true, sent).submitted?.userId, sent.submitted?.userId)
})

// ── a message written to another tab's run: one owner ───────────────────────────────────────
// `sendRemote` shows the text as waiting for the other tab until that tab answers - the core's
// `send` has no time limit, because a tab the browser froze takes the message when it wakes. Its
// run's own entry then takes the waiting one's place (once, not twice); only a refusal, or that
// run's end without it, offers the text again.

const act = (s: AgentUiState, action: AgentAction) => agentStateReducer(s, action)
const sentTo = (id: string, text: string): AgentAction => ({ type: 'remote-send', id, text })
const answered = (id: string, text: string, answer: 'taken' | 'refused' | 'unknown'): AgentAction =>
  ({ type: 'remote-answer', id, text, answer }) as AgentAction
const relayedQueued = (id: string, text: string, origin?: 'another-tab'): AgentEvent =>
  ({ type: 'message.queued', id, text, ...(origin ? { origin } : {}) }) as AgentEvent
const view = (s: AgentUiState) =>
  s.queued.map((q) => [q.text, q.sentTo ?? q.origin ?? q.session ?? 'here'])

test('tabs: a text sent to another tab’s run waits for that tab - then that run’s entry takes its place, once', () => {
  const following = fold(run, true)
  const waiting = act(following, sentTo('to-other-tab-1', 'Can you?'))
  assert.deepEqual(view(waiting), [['Can you?', 'another-tab']])
  assert.equal(waiting.queued[0].sentTo, 'another-tab')
  assert.deepEqual(waiting.undelivered, [], 'not offered: no answer is not a refusal')
  // That run took it: its own entry, marked from another tab, in the same place - one entry.
  const taken = fold([relayedQueued('msg-1', 'Can you?', 'another-tab')], true, waiting)
  assert.deepEqual(
    taken.queued.map((q) => [q.id, q.text, q.origin, q.sentTo]),
    [['msg-1', 'Can you?', 'another-tab', undefined]],
  )
  // ...and its answer, which comes after (the relay posts the event first), changes nothing.
  const after = act(taken, answered('to-other-tab-1', 'Can you?', 'taken'))
  assert.deepEqual(after.queued, taken.queued)
  assert.deepEqual(after.undelivered, [])
  // Delivered there: the entry becomes the note, as for any message.
  const delivered = fold(
    [
      {
        type: 'message.delivered',
        id: 'msg-1',
        text: 'Can you?',
        at: 'step',
        origin: 'another-tab',
      } as AgentEvent,
    ],
    true,
    after,
  )
  assert.deepEqual(delivered.queued, [])
  assert.deepEqual(
    delivered.notes.map((n) => n.text),
    ['Can you?'],
  )
  // The answer before the event (no event seen yet - a replay still on its way): the entry goes,
  // and the run's entry, when it comes, is the only one.
  const early = act(waiting, answered('to-other-tab-1', 'Can you?', 'taken'))
  assert.deepEqual(early.queued, [])
  const late = fold([relayedQueued('msg-1', 'Can you?', 'another-tab')], true, early)
  assert.deepEqual(view(late), [['Can you?', 'another-tab']])
})

test('tabs: what takes a waiting text’s place - that run’s entry for it, the oldest of the same words first', () => {
  const waiting = [
    sentTo('to-other-tab-1', 'yes'),
    sentTo('to-other-tab-2', 'yes'),
    sentTo('to-other-tab-3', 'x'.repeat(9000)),
  ].reduce(act, fold(run, true))
  // Not this tab's message: the run's own (no origin), or one that is not relayed (this tab's run).
  const own = fold([relayedQueued('msg-1', 'yes')], true, waiting)
  assert.deepEqual(
    own.queued.filter((q) => q.sentTo).map((q) => q.id),
    ['to-other-tab-1', 'to-other-tab-2', 'to-other-tab-3'],
  )
  const local = fold([relayedQueued('msg-1', 'yes', 'another-tab')], false, waiting)
  assert.equal(local.queued.filter((q) => q.sentTo).length, 3)
  // The oldest of two with the same words, in its place.
  const first = fold([relayedQueued('msg-1', 'yes', 'another-tab')], true, waiting)
  assert.deepEqual(
    first.queued.map((q) => q.id),
    ['msg-1', 'to-other-tab-2', 'to-other-tab-3'],
  )
  // The relay's clipped copy of a long text (RELAY_MAX_STRING, then '…') is that text's entry.
  const clipped = `${'x'.repeat(7999)}…`
  const long = fold([relayedQueued('msg-2', clipped, 'another-tab')], true, first)
  assert.deepEqual(
    long.queued.map((q) => q.id),
    ['msg-1', 'to-other-tab-2', 'msg-2'],
  )
  // Other words are not it.
  const other = fold([relayedQueued('msg-3', 'no', 'another-tab')], true, waiting)
  assert.equal(other.queued.filter((q) => q.sentTo).length, 3)
  assert.equal(other.queued.length, 4)
})

test('tabs: a text sent to another tab’s run comes back only when that tab refused it (or its run ended without it)', () => {
  const following = fold(
    [...run, relayedQueued('msg-1', 'from C', 'another-tab')] as AgentEvent[],
    true,
  )
  const waiting = act(following, sentTo('to-other-tab-1', 'mine'))
  const refused = act(waiting, answered('to-other-tab-1', 'mine', 'refused'))
  assert.deepEqual(refused.undelivered, ['mine'])
  assert.deepEqual(view(refused), [['from C', 'another-tab']], 'that run’s queue is not touched')
  // Nothing more than what was refused, appended to what was already there.
  const twice = act(
    act(refused, sentTo('to-other-tab-2', 'again')),
    answered('to-other-tab-2', 'again', 'refused'),
  )
  assert.deepEqual(twice.undelivered, ['mine', 'again'])
  // The watch that sent it closed (another conversation in view): nothing is offered.
  const unknown = act(waiting, answered('to-other-tab-1', 'mine', 'unknown'))
  assert.deepEqual(unknown.undelivered, [])
  assert.equal(
    unknown.queued.some((q) => q.sentTo),
    false,
  )
  // An answer for an entry that is gone (a conversation switched meanwhile) adds no entry.
  const switched = act(waiting, { type: 'load', messages: [] } as AgentAction)
  assert.deepEqual(act(switched, answered('to-other-tab-1', 'mine', 'unknown')).queued, [])
})

test('tabs: a text waiting for another tab outlives what is not that tab’s answer - a replay’s run.start, this tab’s run ending', () => {
  const waiting = act(fold(run, true), sentTo('to-other-tab-1', 'hold on'))
  // A replay (a late join, a resync) opens with the run's start again.
  const replayed = fold([run[0]], true, waiting)
  assert.deepEqual(view(replayed), [['hold on', 'another-tab']])
  // Another run's start, followed here.
  const next = fold([{ ...run[0], runId: 'r2' } as AgentEvent], true, waiting)
  assert.deepEqual(view(next), [['hold on', 'another-tab']])
  // A run of this tab's ended (its leftovers, or none): this tab's queue goes, not that.
  const ended = act(waiting, { type: 'undelivered', texts: [] } as AgentAction)
  assert.deepEqual(view(ended), [['hold on', 'another-tab']])
  const stopped = act(waiting, { type: 'undelivered', texts: ['leftover'] } as AgentAction)
  assert.deepEqual(view(stopped), [['hold on', 'another-tab']])
  assert.deepEqual(stopped.undelivered, ['leftover'])
})

test('tabs: the composer says a text waits for the other tab to pick it up - not "Not delivered", not the next step', () => {
  const waiting = act(fold(run, true), sentTo('to-other-tab-1', 'Can you?'))
  const html = chat({ ...waiting, remote: { running: true, runId: 'r1' } })
  assert.match(html, /class="awr-queued__text" title="Can you\?">Can you\?</)
  assert.match(html, /class="awr-queued__state">waiting for the other tab to pick it up</)
  assert.doesNotMatch(html, /Not delivered|Send now/)
  assert.doesNotMatch(html, /waiting for the agent’s next step/)
  assert.doesNotMatch(html, /from another tab/, 'this tab wrote it')
  // Relabelled through `labels`.
  assert.match(
    chat(
      { ...waiting, remote: { running: true, runId: 'r1' } },
      { labels: { queuedForOtherTab: 'ждёт другую вкладку' } },
    ),
    /class="awr-queued__state">ждёт другую вкладку</,
  )
  // Refused: offered back, with Send now / Discard.
  const refused = act(waiting, answered('to-other-tab-1', 'Can you?', 'refused'))
  const back = chat({ ...refused, remote: { running: true, runId: 'r1' } })
  assert.match(back, /Not delivered \(1 message\)/)
  assert.match(back, /Send now/)
  assert.doesNotMatch(back, /pick it up/)
})

test('tabs: what sendRemote makes of the answer - false after the watch closed offers nothing (that tab may still take it)', () => {
  assert.equal(remoteAnswerOf(true, true), 'taken')
  assert.equal(remoteAnswerOf(true, false), 'taken')
  assert.equal(remoteAnswerOf(false, true), 'refused')
  assert.equal(remoteAnswerOf(false, false), 'unknown')
})
