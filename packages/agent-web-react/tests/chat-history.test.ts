// The harness first: it puts React's mock scheduler in place before React DOM loads.
import { renderHook, turn, type RenderedHook } from './helpers/render-hook.ts'
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { mock, test, type TestContext } from 'node:test'
import { useCallback, useReducer, useState } from 'react'
import {
  agentStateReducer,
  ChatHistoryStore,
  createInitialAgentState,
  onStorageChange,
  saveChat,
  useChatHistory,
  type AgentAction,
  type AgentUiState,
  type ChatBase,
  type ChatRecord,
  type StorageChange,
  type UseAgentReturn,
  type UseChatHistoryReturn,
} from '../dist/index.js'
import type { AgentEvent } from '@dudko.dev/agent-web'

// `useChatHistory` in one tab while another tab of the same chat runs and saves - placed frame by
// frame (tests/helpers/render-hook.ts): a render committed with its save effect not run yet, the
// other tab's save notice settling (the coalescing timer on mocked time), the stored record read
// or written in between. The reducer-level and store-level cases are tests/tabs.test.ts; the same
// in two real pages, apps/app/e2e/tabs.spec.ts.

// Two "tabs" in one process: the core's test seam names the tab a caller is in (a store and a
// listener belong to the tab they were made in).
const als = new AsyncLocalStorage<string>()
;(globalThis as Record<symbol, unknown>)[Symbol.for('@dudko.dev/agent-web:tab-test')] = () =>
  als.getStore()
const inTab = <T>(name: string, fn: () => T): T => als.run(name, fn)

let dbs = 0
const freshDb = () => `chat-history-hook-${process.pid}-${(dbs += 1)}`

const msg = (id: string, role: 'user' | 'assistant', content: string) => ({
  id,
  role,
  content,
  pending: false,
})
const opened = [msg('msg-0', 'user', 'hello'), msg('msg-1', 'assistant', 'Hi.')]

/** A run of one turn as the core emits it, folded at the hook's clock (`at`). */
const run = (goal: string, answer: string, runId: string, at: number): AgentAction[] => [
  { type: 'event', event: { type: 'run.start', goal, runId }, at },
  { type: 'event', event: { type: 'final.text-delta', delta: answer }, at: at + 1 },
  { type: 'event', event: { type: 'final', text: answer }, at: at + 2 },
]
const relayed = (actions: AgentAction[]): AgentAction[] =>
  actions.map((a) => ({ ...a, remote: true }) as AgentAction)
const T1 = run('first job', 'First.', 'r1', 100)
const T2 = run('second job', 'Second.', 'r2', 200)
const T3 = run('third job', 'Third.', 'r3', 400)
const ORDERED = ['hello', 'Hi.', 'first job', 'First.', 'second job', 'Second.']

const contents = (messages: { content: string }[] | undefined) => messages?.map((m) => m.content)

/**
 * The part of `useAgent` that `useChatHistory` reads: the real reducer's state, the session, and
 * `isRunning` as useAgent says it (this tab's run, or another tab's followed here).
 */
type FakeAgent = UseAgentReturn & { dispatch: (a: AgentAction | AgentAction[]) => void }
const useFakeAgent = (): FakeAgent => {
  const [state, dispatch] = useReducer(
    (s: AgentUiState, a: AgentAction | AgentAction[]) =>
      (Array.isArray(a) ? a : [a]).reduce(agentStateReducer, s),
    undefined,
    createInitialAgentState,
  )
  const [sessionId, setSessionId] = useState('none')
  const loadChat = useCallback<UseAgentReturn['loadChat']>((chat) => {
    setSessionId(chat.sessionId)
    dispatch({ type: 'load', messages: chat.messages ?? [], totalUsage: chat.totalUsage })
  }, [])
  return {
    ...state,
    sessionId,
    isRunning: state.status === 'running' || state.remote?.running === true,
    loadChat,
    dispatch,
  } as unknown as FakeAgent
}

/**
 * A's store, counting what it read and wrote - and able to hold a read until the test lets it.
 * `writes` are saves of settled chats; a save of an answer still being written is in `drafts`.
 */
class TabStore extends ChatHistoryStore {
  reads = 0
  writes = 0
  drafts = 0
  lists = 0
  /** The size of what was written, as JSON. */
  bytes = 0
  hold: Promise<void> | undefined
  holdWrite: Promise<void> | undefined
  override async get(id: string): Promise<ChatRecord | undefined> {
    const record = await super.get(id)
    if (this.hold) await this.hold
    this.reads += 1
    return record
  }
  override async list(): ReturnType<ChatHistoryStore['list']> {
    const out = await super.list()
    this.lists += 1
    return out
  }
  override async putMerged(
    id: string,
    merge: (stored: ChatRecord | undefined) => ChatRecord,
    options?: { draft?: boolean },
  ): Promise<ChatRecord> {
    if (this.holdWrite) await this.holdWrite
    const record = await super.putMerged(id, merge, options)
    this.bytes += JSON.stringify(record).length
    if (record.messages.some((m) => m.pending)) this.drafts += 1
    else this.writes += 1
    return record
  }
}

interface Tabs {
  /** Tab A's hook: the agent and the history. */
  a: RenderedHook<undefined, { agent: FakeAgent; history: UseChatHistoryReturn }>
  storeA: TabStore
  /** Saves B's next turn (T2 by default) after the chat as B last read or wrote it. */
  saveB: (actions?: AgentAction[], updatedAt?: number) => Promise<void>
  /** What tab A's channel has heard (the hook's listener hears the same, in the same breath). */
  heard: StorageChange[]
  stored: () => Promise<string[] | undefined>
  /** Let the hook's coalesced notice read run (100 ms after the last notice, on mocked time). */
  settleNotice: () => void
  /** Dispatch to A's agent (applied at the next commit or flush). */
  dispatchA: (actions: AgentAction | AgentAction[]) => void
}

/** One chat in two tabs: B saved its first turn, A opened it. */
const twoTabs = async (
  t: TestContext,
  makeStore: (db: string) => TabStore = (db) => new TabStore({ dbName: db }),
  options: {
    enabled?: boolean | (() => boolean)
    drafts?: boolean | { intervalMs: number }
  } = {},
): Promise<Tabs> => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const db = freshDb()
  const storeA = inTab('A', () => makeStore(db))
  const storeB = inTab('B', () => new ChatHistoryStore({ dbName: db }))
  const first = await inTab('B', () =>
    saveChat(
      storeB,
      { id: 'c', title: 'hello', createdAt: 1, updatedAt: 50, messages: opened },
      undefined,
    ),
  )
  // What B last read or wrote (undefined: read it again - another tab saved since).
  let bRead: ChatRecord | undefined = first.record
  const heard: StorageChange[] = []
  const stopHeard = inTab('A', () => onStorageChange(db, (c) => heard.push(c)))
  const a = renderHook(
    () => {
      const agent = useFakeAgent()
      const history = useChatHistory(agent, { store: storeA, ...options })
      return { agent, history }
    },
    undefined,
    { within: (fn) => inTab('A', fn) },
  )
  t.after(async () => {
    await a.unmount()
    stopHeard()
    mock.timers.reset()
  })
  await a.settle(
    () => !a.result.current.history.loading && a.result.current.agent.messages.length === 2,
    'the chat opened in A',
  )
  return {
    a,
    storeA,
    heard,
    saveB: async (actions = T2, updatedAt = 300) => {
      // B's next turn, after the chat as B last read or wrote it.
      const from = bRead ?? (await storeB.get('c'))!
      const b = actions.reduce(
        agentStateReducer,
        agentStateReducer(createInitialAgentState(), { type: 'load', messages: from.messages }),
      )
      const before = heard.length
      const saved = await inTab('B', () =>
        saveChat(
          storeB,
          { id: 'c', title: 'hello', createdAt: 1, updatedAt, messages: b.messages },
          { known: new Set(from.messages), updatedAt: from.updatedAt },
        ),
      )
      bRead = saved.merged ? undefined : saved.record
      await a.until(() => heard.length > before, "B's save notice, in A")
    },
    stored: async () => contents((await storeB.get('c'))?.messages),
    settleNotice: () => inTab('A', () => mock.timers.tick(100)),
    dispatchA: (actions) => a.result.current.agent.dispatch(actions),
  }
}

const ready: AgentAction = { type: 'status', status: 'ready' }
const running: AgentAction = { type: 'status', status: 'running' }

/** A ran T1: its run is over in the state, its save effect not run yet (the tab froze there). */
const aRanT1 = async ({ a, dispatchA }: Tabs) => {
  dispatchA([running, ...T1])
  await a.flush()
  assert.equal(a.result.current.agent.isRunning, true)
}

const OWN = ['hello', 'Hi.', 'first job', 'First.']

test('chat history: an answer is saved once it is in, not once its run has ended - and only once', async (t) => {
  const tabs = await twoTabs(t)
  const { a, storeA, dispatchA } = tabs
  // The run goes on after its answer: the agent's memory is written, a long one summarized.
  await aRanT1(tabs)
  await a.settle(() => storeA.writes > 0, 'the answer saved while its run goes on')
  assert.equal(a.result.current.agent.isRunning, true)
  assert.deepEqual(await tabs.stored(), OWN)
  dispatchA(ready)
  await a.settle()
  await turn()
  await a.settle()
  assert.equal(storeA.writes, 1, 'nothing more to save when the run ends')
})

test('chat history: an answer saved before its run ends merges another tab’s turn - shown when the run is over, never over it', async (t) => {
  const tabs = await twoTabs(t)
  const { a, saveB, dispatchA, storeA } = tabs
  await saveB()
  await aRanT1(tabs)
  await a.settle(() => storeA.writes > 0, 'A’s answer saved')
  await a.settle()
  await turn()
  await a.settle()
  assert.deepEqual(await tabs.stored(), ORDERED, 'A’s turn before B’s')
  assert.deepEqual(contents(a.result.current.agent.messages), OWN, 'nothing loaded over the run')
  dispatchA(ready)
  await a.settle(() => a.result.current.agent.messages.length === 6, 'B’s turn shown')
  await a.settle()
  assert.deepEqual(await tabs.stored(), ORDERED)
  assert.deepEqual(contents(a.result.current.agent.messages), ORDERED)
  assert.equal(storeA.writes, 1, 'read, not written again')
})

test('chat history: another tab saves after the answer and before the run’s end - read when it is over', async (t) => {
  const tabs = await twoTabs(t)
  const { a, saveB, settleNotice, dispatchA, storeA } = tabs
  await aRanT1(tabs)
  await a.settle(() => storeA.writes > 0, 'A’s answer saved')
  await saveB()
  const reads = storeA.reads
  settleNotice()
  await a.settle()
  assert.equal(storeA.reads, reads, 'not read while the run goes on')
  assert.deepEqual(contents(a.result.current.agent.messages), OWN)
  dispatchA(ready)
  await a.settle(() => a.result.current.agent.messages.length === 6, 'B’s turn shown')
  assert.deepEqual(await tabs.stored(), ORDERED)
  assert.deepEqual(contents(a.result.current.agent.messages), ORDERED)
  assert.equal(storeA.writes, 1)
})

test('chat history: an answer the store refuses before its run ends is held, and saved at the end', async (t) => {
  let refuse = false
  class Refusing extends TabStore {
    override async putMerged(
      id: string,
      merge: (stored: ChatRecord | undefined) => ChatRecord,
      options?: { draft?: boolean },
    ): Promise<ChatRecord> {
      if (refuse) throw new Error('refused by the test')
      return super.putMerged(id, merge, options)
    }
  }
  const tabs = await twoTabs(t, (db) => new Refusing({ dbName: db }))
  const { a, storeA, dispatchA } = tabs
  refuse = true
  await aRanT1(tabs)
  await a.settle(() => (a.result.current.history.unsaved?.length ?? 0) === 1, 'the chat held')
  refuse = false
  dispatchA(ready)
  await a.settle(() => storeA.writes > 0, 'saved')
  await a.settle(() => (a.result.current.history.unsaved?.length ?? 0) === 0, 'nothing held')
  assert.deepEqual(await tabs.stored(), OWN)
})

test('chat history: window 1 - a followed run holds the save; the stale read at its end keeps this tab’s own unsaved turn', async (t) => {
  const tabs = await twoTabs(t)
  const { a, saveB, settleNotice, dispatchA, storeA } = tabs
  await aRanT1(tabs)
  // A's run resolves - and B's run's first relayed message arrives in the same frame, before A's
  // save effect: `isRunning` (the followed run) holds the save.
  dispatchA([ready, { type: 'remote', remote: { running: true, runId: 'r2' } }, relayed(T2)[0]])
  await a.flush()
  assert.equal(a.result.current.agent.isRunning, true, 'following B’s run')
  assert.equal(storeA.writes, 0, 'nothing saved while the followed run goes on')
  // B's run ends there and B saves; the notice settles here while A still follows the run.
  await saveB()
  settleNotice()
  // Then the run's end reaches A.
  dispatchA([
    ...relayed(T2).slice(1),
    { type: 'remote', remote: { running: false, ended: 'done' } },
  ])
  // A then shows a record read or written here - not the relayed copy of B's turn.
  const { messages } = a.result.current.agent
  await a.settle(
    () =>
      a.result.current.agent.messages !== messages &&
      !a.result.current.agent.messages.some((m) => m.remote),
    'A to show the stored chat',
  )
  await a.settle()
  assert.deepEqual(await tabs.stored(), ORDERED, 'A’s turn saved, before B’s')
  assert.deepEqual(contents(a.result.current.agent.messages), ORDERED, 'and shown so')
  assert.equal(
    a.result.current.agent.messages.some((m) => m.remote),
    false,
  )
})

test('chat history: window 2 - a notice read landing before the save effect never replaces this tab’s own unsaved turn', async (t) => {
  const tabs = await twoTabs(t)
  const { a, saveB, settleNotice, dispatchA, storeA } = tabs
  await aRanT1(tabs)
  await saveB()
  // A's run resolves: rendered and committed, the save effect not run yet ...
  dispatchA(ready)
  await a.commit()
  assert.equal(a.result.current.agent.isRunning, false)
  // ... and B's save notice settles in that frame: the read lands before the effect starts.
  const ops = storeA.reads + storeA.writes
  settleNotice()
  await a.until(() => storeA.reads + storeA.writes > ops, 'the notice’s read (or save) to land')
  await a.settle()
  assert.deepEqual(await tabs.stored(), ORDERED, 'A’s turn saved, before B’s')
  assert.deepEqual(contents(a.result.current.agent.messages), ORDERED, 'and shown so')
})

test('chat history: a notice read in flight when this tab’s own turn settles - saved, not replaced', async (t) => {
  const tabs = await twoTabs(t)
  const { a, saveB, settleNotice, dispatchA, storeA } = tabs
  await saveB()
  // Nothing of A's own unsaved: the notice reads the chat again - and the read is slow.
  let release!: () => void
  storeA.hold = new Promise<void>((resolve) => (release = resolve))
  const reads = storeA.reads
  settleNotice()
  await a.flush()
  // A's T1 runs and settles meanwhile.
  dispatchA([running, ...T1])
  await a.flush()
  dispatchA(ready)
  await a.flush()
  storeA.hold = undefined
  release()
  await a.until(() => storeA.reads > reads, 'the slow read')
  await a.settle()
  await a.settle(() => contents(a.result.current.agent.messages)?.length === 6, 'six messages')
  assert.deepEqual(await tabs.stored(), ORDERED)
  assert.deepEqual(contents(a.result.current.agent.messages), ORDERED)
})

test('chat history (#152): a frozen tab wakes and saves late - its turn before the one the other tab saved first', async (t) => {
  const tabs = await twoTabs(t)
  const { a, saveB, dispatchA, storeA } = tabs
  await aRanT1(tabs)
  dispatchA(ready)
  await a.commit()
  // Frozen here: B runs T2 and saves. A wakes - its save effect runs before the notice settles.
  await saveB()
  await a.settle(() => storeA.writes > 0, 'A’s save')
  await a.settle()
  assert.deepEqual(await tabs.stored(), ORDERED)
  assert.deepEqual(contents(a.result.current.agent.messages), ORDERED)
})

test('chat history (#152): a frozen tab wakes to what the other tab posted first - its own turn still saved, in place', async (t) => {
  const tabs = await twoTabs(t)
  const { a, saveB, settleNotice, dispatchA, storeA } = tabs
  await aRanT1(tabs)
  await saveB()
  // A wakes: its run's end, B's whole run (relayed) and its end, all in one frame.
  dispatchA([
    ready,
    { type: 'remote', remote: { running: true, runId: 'r2' } },
    ...relayed(T2),
    { type: 'remote', remote: { running: false, ended: 'done' } },
  ])
  await a.flush()
  settleNotice()
  await a.settle(() => storeA.writes > 0, 'A’s save')
  await a.settle()
  assert.deepEqual(await tabs.stored(), ORDERED)
  assert.deepEqual(contents(a.result.current.agent.messages), ORDERED)
})

test('chat history: a turn this tab only followed is never saved from here - read from the tab that ran it', async (t) => {
  const tabs = await twoTabs(t)
  const { a, saveB, settleNotice, dispatchA, storeA } = tabs
  dispatchA([{ type: 'remote', remote: { running: true, runId: 'r2' } }, ...relayed(T2)])
  await a.flush()
  dispatchA({ type: 'remote', remote: { running: false, ended: 'done' } })
  await a.settle()
  await turn()
  await a.settle()
  assert.equal(storeA.writes, 0, 'the followed turn is not saved from A')
  await saveB()
  settleNotice()
  await a.settle(() => contents(a.result.current.agent.messages)?.length === 4, 'B’s record')
  await a.settle()
  assert.equal(storeA.writes, 0, 'nor after B saved it')
  assert.deepEqual(contents(a.result.current.agent.messages), [
    'hello',
    'Hi.',
    'second job',
    'Second.',
  ])
  assert.equal(
    a.result.current.agent.messages.some((m) => m.remote),
    false,
    'B’s own copy',
  )
})

test('chat history: a save waiting its turn when this tab starts its next run - nothing saved mid-run, nothing replaced', async (t) => {
  const tabs = await twoTabs(t)
  const { a, saveB, settleNotice, dispatchA, storeA } = tabs
  await saveB()
  // A notice read, slow; behind it, A's T1 settles (its save waits its turn) ...
  let release!: () => void
  storeA.hold = new Promise<void>((resolve) => (release = resolve))
  const reads = storeA.reads
  settleNotice()
  await a.flush()
  dispatchA([running, ...T1])
  await a.flush()
  dispatchA(ready)
  await a.flush()
  // ... and A's next run starts before that turn comes.
  dispatchA([running, ...T3.slice(0, 2)])
  await a.flush()
  storeA.hold = undefined
  release()
  await a.until(() => storeA.reads > reads, 'the slow read')
  await a.settle()
  assert.equal(storeA.writes, 0, 'no settled save while the run goes on')
  await a.until(() => storeA.drafts > 0, 'the running turn saved')
  const running3 = await tabs.stored()
  assert.deepEqual(running3, [...ORDERED, 'third job', 'Third.'], 'as far as it has come')
  assert.equal(a.result.current.agent.isRunning, true)
  assert.deepEqual(
    contents(a.result.current.agent.messages),
    ['hello', 'Hi.', 'first job', 'First.', 'third job', 'Third.'],
    'the running turn kept, nothing loaded over it',
  )
  dispatchA([T3[2], ready])
  await a.settle(() => storeA.writes > 0, 'A’s save')
  await a.settle()
  assert.deepEqual(await tabs.stored(), [...ORDERED, 'third job', 'Third.'])
  assert.deepEqual(contents(a.result.current.agent.messages), [...ORDERED, 'third job', 'Third.'])
  assert.equal(storeA.writes, 1, 'one save, once the run was over: T1 and T3 together')
})

test('chat history: a notice read in flight when a followed run starts here - read once that run is over, never over it', async (t) => {
  const tabs = await twoTabs(t)
  const { a, saveB, settleNotice, dispatchA, storeA } = tabs
  await saveB()
  let release!: () => void
  storeA.hold = new Promise<void>((resolve) => (release = resolve))
  const reads = storeA.reads
  settleNotice()
  await a.flush()
  // B's next run starts and A follows it while the read is on its way.
  dispatchA([{ type: 'remote', remote: { running: true, runId: 'r3' } }, relayed(T3)[0]])
  await a.flush()
  storeA.hold = undefined
  release()
  await a.until(() => storeA.reads > reads, 'the slow read')
  await a.settle()
  assert.equal(a.result.current.agent.remote?.running, true, 'still following that run')
  assert.ok(contents(a.result.current.agent.messages)?.includes('third job'))
  // The run is over: the chat is read then (B's record), and nothing is saved from A.
  dispatchA([
    ...relayed(T3).slice(1),
    { type: 'remote', remote: { running: false, ended: 'done' } },
  ])
  await a.settle()
  await a.settle()
  assert.deepEqual(contents(a.result.current.agent.messages), [
    'hello',
    'Hi.',
    'second job',
    'Second.',
  ])
  assert.equal(
    a.result.current.agent.messages.some((m) => m.remote),
    false,
    'B’s own record',
  )
  assert.equal(storeA.writes, 0)
})

test('chat history: another tab saves again right after this tab merged - its newer record shown, not the merge before it', async (t) => {
  const tabs = await twoTabs(t)
  const { a, saveB, settleNotice, dispatchA, storeA } = tabs
  await aRanT1(tabs)
  await saveB()
  // A's save merges onto B's T2 and asks to show the merged record - not rendered yet ...
  const lists = storeA.lists
  dispatchA(ready)
  await a.flush()
  await a.until(() => storeA.writes > 0 && storeA.lists > lists, 'A’s merged save')
  await turn()
  // ... when B saves its next turn and that notice settles here.
  await saveB(T3, 500)
  settleNotice()
  await a.settle()
  await a.settle()
  assert.deepEqual(await tabs.stored(), [...ORDERED, 'third job', 'Third.'])
  assert.deepEqual(
    contents(a.result.current.agent.messages),
    [...ORDERED, 'third job', 'Third.'],
    'B’s newest record shown',
  )
})

/** A store whose `list()` waits until the test lets it: the history still loading at mount. */
class SlowListStore extends TabStore {
  listHold: Promise<void> | undefined
  override async list(): ReturnType<ChatHistoryStore['list']> {
    const out = await super.list()
    if (this.listHold) await this.listHold
    return out
  }
}

for (const saved of [false, true]) {
  test(`chat history: a message sent while the list is still read is kept - no ${saved ? 'latest' : 'fresh'} chat opened over it`, async (t) => {
    const db = freshDb()
    const store = inTab('A', () => new SlowListStore({ dbName: db }))
    if (saved)
      await inTab('A', () =>
        saveChat(
          store,
          { id: 'old', title: 'hello', createdAt: 1, updatedAt: 50, messages: opened },
          undefined,
        ),
      )
    let release!: () => void
    store.listHold = new Promise<void>((r) => (release = r))
    const a = renderHook(
      () => {
        const agent = useFakeAgent()
        const history = useChatHistory(agent, { store })
        return { agent, history }
      },
      undefined,
      { within: (fn) => inTab('A', fn) },
    )
    t.after(() => a.unmount())
    await a.settle()
    assert.equal(a.result.current.history.loading, true)
    // A chat of its own id from the start, never the agent's default session.
    const fresh = a.result.current.agent.sessionId
    assert.match(fresh, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    // The person sends at once: the run is under way when the list arrives.
    a.result.current.agent.dispatch([running, ...T1.slice(0, 1)])
    await a.flush()
    assert.equal(a.result.current.agent.isRunning, true)
    release()
    await a.settle(() => !a.result.current.history.loading, 'the list read')
    await a.settle()
    assert.equal(contents(a.result.current.agent.messages)?.[0], 'first job', 'still shown')
    assert.equal(a.result.current.agent.isRunning, true, 'the run was not replaced')
    assert.equal(a.result.current.agent.sessionId, fresh, 'no other chat loaded over it')
    // Saved under that id once its turn settles.
    a.result.current.agent.dispatch([...T1.slice(1), ready])
    await a.flush()
    await a.until(() => store.writes > 0, 'the save')
    assert.ok(await store.get(fresh))
    assert.equal(await store.get('none'), undefined)
  })
}

test('`moves` counts a new chat asked for, not the one that holds the place at the start', async (t) => {
  const store = new ChatHistoryStore({ dbName: freshDb() })
  const hook = renderHook(() => {
    const agent = useFakeAgent()
    return useChatHistory(agent, { store })
  }, undefined)
  t.after(() => hook.unmount())
  await hook.settle(() => hook.result.current?.loading === false, 'the list read')
  assert.notEqual(hook.result.current.currentId, 'none', 'the place was held by a new chat')
  assert.equal(hook.result.current.moves, 0)
  hook.result.current.newChat()
  await hook.flush()
  assert.equal(hook.result.current.moves, 1)
})

/** A's store that hands out a mark with every save, as the store on the storage ports does. */
class MarkStore extends TabStore {
  bases: (ChatBase | undefined)[] = []
  merged: boolean[] = []
  override async save(
    view: ChatRecord,
    base: ChatBase | undefined,
    texts?: Parameters<TabStore['save']>[2],
  ) {
    this.bases.push(base)
    const out = await super.save(view, base, texts)
    this.merged.push(out.merged)
    return { ...out, mark: `m${this.bases.length}` }
  }
}

const toolTurn = (runId: string, at: number): AgentAction[] => {
  const step = { id: 's1', description: 'Look' }
  return (
    [
      { type: 'run.start', goal: 'first job', runId },
      { type: 'plan.created', plan: { thought: '', steps: [step] } },
      { type: 'step.start', step, index: 1, total: 1 },
      { type: 'step.tool-call', step, name: 'look', input: {} },
      { type: 'step.tool-result', step, name: 'look', output: 'found', ok: true },
    ] as AgentEvent[]
  ).map((event) => ({ type: 'event', event, at }) as AgentAction)
}

test('chat history: a save while answering that merged keeps no mark - its answer is not on the screen', async (t) => {
  // (`drafts`: a store with a `save` of its own saves none unless asked to.)
  const tabs = await twoTabs(t, (db) => new MarkStore({ dbName: db }), { drafts: true })
  const { a, saveB, dispatchA, storeA } = tabs
  const store = storeA as MarkStore
  await saveB()
  dispatchA([running, ...toolTurn('r1', 100).slice(0, 1)])
  await a.flush()
  await a.until(() => store.merged.length === 1, 'the message saved as sent')
  await a.settle()
  assert.equal(store.merged[0], true, 'merged over B’s turn')
  dispatchA(toolTurn('r1', 100).slice(1))
  await a.flush()
  // What was answered is saved in its time.
  inTab('A', () => mock.timers.tick(3000))
  await a.until(() => store.merged.length === 2, 'the tool call saved')
  await a.settle()
  assert.equal(store.bases[1]?.mark, undefined)
  assert.equal(store.bases[1]?.drafts?.size, 2)
  dispatchA([T1[2], ready])
  await a.settle(() => storeA.writes > 0, 'A’s save at the end')
  await a.settle()
  assert.deepEqual(await tabs.stored(), [
    'hello',
    'Hi.',
    'first job',
    'First.',
    'second job',
    'Second.',
  ])
})

test('chat history: a message taken back does not take a chat another tab wrote into', async (t) => {
  const tabs = await twoTabs(t)
  const { a, dispatchA, storeA } = tabs
  a.result.current.history.newChat()
  await a.settle(() => a.result.current.agent.messages.length === 0, 'a new chat')
  const id = a.result.current.agent.sessionId
  dispatchA([running, { type: 'submitted', goal: 'taken back' }])
  await a.flush()
  await a.until(() => storeA.drafts > 0, 'saved as sent')
  await a.settle()
  // Another tab writes into that chat.
  const other = new ChatHistoryStore({ dbName: storeA.dbName })
  await other.putMerged(id, (stored) => ({
    ...stored!,
    updatedAt: stored!.updatedAt + 1,
    messages: [...stored!.messages, msg('msg-9', 'user', 'theirs')],
  }))
  dispatchA([{ type: 'event', event: { type: 'stopped' } as AgentEvent }, ready])
  await a.settle()
  await a.settle()
  assert.deepEqual(contents((await storeA.get(id))?.messages), ['taken back', '', 'theirs'])
})

test('chat history: a message taken back removes nothing another turn has at its id', async (t) => {
  const tabs = await twoTabs(t)
  const { a, dispatchA, storeA } = tabs
  a.result.current.history.newChat()
  await a.settle(() => a.result.current.agent.messages.length === 0, 'a new chat')
  const id = a.result.current.agent.sessionId
  dispatchA([running, { type: 'submitted', goal: 'taken back' }])
  await a.flush()
  await a.until(() => storeA.drafts > 0, 'saved as sent')
  await a.settle()
  // A restored copy: another turn at the very ids this window's message was saved at.
  const other = new ChatHistoryStore({ dbName: storeA.dbName })
  await other.putMerged(id, (stored) => ({
    ...stored!,
    updatedAt: stored!.updatedAt + 1,
    messages: stored!.messages.map((m) => ({
      ...m,
      content: m.role === 'user' ? 'restored' : 'its answer',
      pending: false,
      runId: 'other',
    })),
  }))
  dispatchA([{ type: 'event', event: { type: 'stopped' } as AgentEvent }, ready])
  await a.settle()
  await a.settle()
  assert.deepEqual(contents((await storeA.get(id))?.messages), ['restored', 'its answer'])
})

test('chat history: a message taken back before its run began leaves no chat of its own', async (t) => {
  const tabs = await twoTabs(t)
  const { a, dispatchA, storeA } = tabs
  a.result.current.history.newChat()
  await a.settle(() => a.result.current.agent.messages.length === 0, 'a new chat')
  const id = a.result.current.agent.sessionId
  dispatchA([running, { type: 'submitted', goal: 'taken back' }])
  await a.flush()
  await a.until(() => storeA.drafts > 0, 'saved as sent')
  await a.settle()
  dispatchA([{ type: 'event', event: { type: 'stopped' } as AgentEvent }, ready])
  await a.settle(
    () => !a.result.current.history.chats.some((c) => c.id === id),
    'the chat gone from the list',
  )
  assert.equal(await storeA.get(id), undefined)
})

test('chat history: two unanswered turns read the same - each window takes back only its own', async (t) => {
  const tabs = await twoTabs(t)
  const { a, dispatchA, storeA } = tabs
  // Another window's message, saved as sent: unanswered, in the ids this one will mint too.
  await tabs.saveB([{ type: 'submitted', goal: 'theirs', runId: 'rb' }])
  dispatchA([running, { type: 'submitted', goal: 'mine', runId: 'ra' }])
  await a.flush()
  await a.until(() => storeA.drafts > 0, 'saved as sent')
  await a.settle()
  assert.deepEqual(await tabs.stored(), ['hello', 'Hi.', 'theirs', '', 'mine', ''])
  dispatchA([{ type: 'event', event: { type: 'stopped' } as AgentEvent }, ready])
  await a.settle(() => storeA.writes + storeA.drafts > 1, 'the message taken back')
  await a.settle()
  assert.deepEqual(await tabs.stored(), ['hello', 'Hi.', 'theirs', ''])
  assert.deepEqual(contents(a.result.current.agent.messages), ['hello', 'Hi.'], 'not drawn anew')
})

test('chat history: a message that goes to wait for another window stays saved, with no answer under it', async (t) => {
  const tabs = await twoTabs(t)
  const { a, dispatchA, storeA } = tabs
  dispatchA([running, { type: 'submitted', goal: 'wait for me', runId: 'ra' }])
  await a.flush()
  await a.until(() => storeA.drafts > 0, 'saved as sent')
  await a.settle()
  dispatchA({
    type: 'event',
    event: { type: 'session.busy', sessionId: 'c', heldBy: 'another-tab' } as AgentEvent,
    goal: 'wait for me',
  })
  await a.flush()
  await a.settle(() => storeA.writes > 0, 'saved without the answer')
  await a.settle()
  assert.deepEqual(await tabs.stored(), ['hello', 'Hi.', 'wait for me'])
})

test('chat history: the answer followed here stays when this tab writes before the other tab saved its own', async (t) => {
  const tabs = await twoTabs(t)
  const { a, dispatchA, storeA } = tabs
  // The other tab saved its message as it was sent, and nothing since (it sleeps).
  await tabs.saveB([{ type: 'submitted', goal: 'second job', runId: 'r2' }])
  dispatchA([{ type: 'remote', remote: { running: true, runId: 'r2' } }, ...relayed(T2)])
  await a.flush()
  dispatchA({ type: 'remote', remote: { running: false, ended: 'done' } })
  await a.settle()
  dispatchA([running, ...T3, ready])
  await a.flush()
  // (Counted as a draft: the record still holds the other tab's unanswered turn.)
  await a.settle(() => storeA.drafts > 0, 'A’s save')
  await a.settle()
  const shown = ['hello', 'Hi.', 'second job', 'Second.', 'third job', 'Third.']
  assert.deepEqual(contents(a.result.current.agent.messages), shown)
  assert.deepEqual(await tabs.stored(), ['hello', 'Hi.', 'second job', '', 'third job', 'Third.'])
})

test('chat history: two windows send the same words - a queued one takes back its own, not the other’s', async (t) => {
  const tabs = await twoTabs(t)
  const { a, dispatchA, storeA } = tabs
  dispatchA([running, { type: 'submitted', goal: 'continue', runId: 'ra' }])
  await a.flush()
  await a.until(() => storeA.drafts > 0, 'saved as sent')
  await a.settle()
  // The other window's, after this one's in the stored chat.
  await tabs.saveB([{ type: 'submitted', goal: 'continue', runId: 'rb' }], Date.now() + 1)
  dispatchA({
    type: 'event',
    event: { type: 'session.busy', sessionId: 'c', heldBy: 'another-tab' } as AgentEvent,
    goal: 'continue',
  })
  await a.flush()
  await a.settle(() => storeA.writes + storeA.drafts > 1, 'saved without the answer')
  await a.settle()
  const writes = storeA.writes + storeA.drafts
  dispatchA([{ type: 'event', event: { type: 'stopped' } as AgentEvent }, ready])
  await a.settle(() => storeA.writes + storeA.drafts > writes, 'the message taken back')
  await a.settle()
  assert.deepEqual(
    (await storeA.get('c'))?.messages.map((m) => m.runId),
    [undefined, undefined, 'rb', 'rb'],
  )
})

test('chat history: a tab that followed a run is not reloaded from the copy saved while it ran', async (t) => {
  const tabs = await twoTabs(t)
  const { a, saveB, settleNotice, dispatchA, storeA } = tabs
  dispatchA([
    { type: 'remote', remote: { running: true, runId: 'r2' } },
    ...relayed(T2.slice(0, 2)),
  ])
  await a.flush()
  await saveB([{ type: 'submitted', goal: 'second job', runId: 'r2' }])
  // Then a notice of the whole chat while that copy is still unfinished.
  await inTab('B', async () => {
    const b = new ChatHistoryStore({ dbName: storeA.dbName! })
    const heard = tabs.heard.length
    await b.put((await b.get('c'))!)
    await a.until(() => tabs.heard.length > heard, 'the second notice, in A')
  })
  settleNotice()
  await a.settle()
  const reads = storeA.reads
  dispatchA({ type: 'remote', remote: { running: false, ended: 'closed' } })
  await a.settle(() => storeA.reads > reads, 'the notice’s read')
  await a.settle()
  assert.equal(a.result.current.agent.messages.at(-1)?.remote, true, 'still the followed turn')
  assert.equal(a.result.current.agent.remote?.ended, 'closed')
})

test('chat history: switched off while a save of the running turn waits - it is not made', async (t) => {
  const history = { enabled: true }
  const tabs = await twoTabs(t, undefined, history)
  const { a, dispatchA, storeA } = tabs
  let release = () => {}
  storeA.holdWrite = new Promise<void>((resolve) => (release = resolve))
  // The save of the message just sent is under way; the save after the step waits behind it.
  dispatchA([running, { type: 'submitted', goal: 'a job', runId: 'ra' }])
  await a.flush()
  await turn()
  dispatchA(toolTurn('ra', 100))
  await a.flush()
  history.enabled = false
  dispatchA({ type: 'status', status: 'running' })
  await a.flush()
  storeA.holdWrite = undefined
  release()
  await a.settle(() => storeA.drafts > 0, 'the save under way')
  // What waited behind it has had every chance to run.
  for (let i = 0; i < 50; i += 1) {
    await a.flush()
    await turn()
  }
  assert.equal(storeA.drafts, 1, 'no write asked before the switch is made after it')
})

test('chat history: a host that shuts its saves is obeyed before the next render', async (t) => {
  let open = true
  const tabs = await twoTabs(t, undefined, { enabled: () => open })
  const { a, dispatchA, storeA } = tabs
  let release = () => {}
  storeA.holdWrite = new Promise<void>((resolve) => (release = resolve))
  dispatchA([running, { type: 'submitted', goal: 'a job', runId: 'ra' }])
  await a.flush()
  await turn()
  dispatchA(toolTurn('ra', 100))
  await a.flush()
  // No render between the shutting and what follows: nothing is rendered again for it.
  open = false
  storeA.holdWrite = undefined
  release()
  await a.settle(() => storeA.drafts > 0, 'the save under way')
  for (let i = 0; i < 50; i += 1) {
    await a.flush()
    await turn()
  }
  assert.equal(storeA.drafts, 1, 'no write is begun after the shutting')
})

// ── what drafts cost ────────────────────────────────────────────────────────

/** What a tab's store was asked: reads of all the chats, of one, and writes with their size. */
const costOf = (store: TabStore) => ({
  getAll: store.lists,
  get: store.reads,
  put: store.drafts + store.writes,
  bytes: store.bytes,
})

/** A clock the test moves: `Date.now` and the timers together. */
const clockOf = (t: TestContext) => {
  let now = 1_000_000
  t.mock.method(Date, 'now', () => now)
  return {
    // In tab A: a timer's callback runs as the tab of whoever moved the clock.
    pass: (ms: number) => {
      now += ms
      inTab('A', () => mock.timers.tick(ms))
    },
    /** Time spent without any timer's turn (a slow write). */
    spend: (ms: number) => {
      now += ms
    },
  }
}

const rest = async (...tabs: { flush: () => Promise<void> }[]) => {
  for (let i = 0; i < 40; i += 1) {
    for (const tab of tabs) await tab.flush()
    await turn()
  }
}

const at = (event: Record<string, unknown>) =>
  ({ type: 'event', event: event as unknown as AgentEvent, at: 100 }) as AgentAction

const attached = 'x'.repeat(100_000)

/** A run of `steps` steps of one tool call each, a second a step, in tab A with tab B looking. */
const longRun = async (t: TestContext, steps: number) => {
  const tabs = await twoTabs(t)
  const { a, storeA, dispatchA } = tabs
  const clock = clockOf(t)
  const storeB = inTab('B', () => new TabStore({ dbName: storeA.dbName! }))
  const b = renderHook(
    () => {
      const agent = useFakeAgent()
      const history = useChatHistory(agent, { store: storeB })
      return { agent, history }
    },
    undefined,
    { within: (fn) => inTab('B', fn) },
  )
  t.after(() => b.unmount())
  await b.settle(() => !b.result.current.history.loading, 'the chat opened in B')
  await rest(a, b)
  const tabCost = () => ({ a: costOf(storeA), b: costOf(storeB) })
  const since = (from: ReturnType<typeof tabCost>) => {
    const now = tabCost()
    for (const tab of ['a', 'b'] as const) {
      for (const k of ['getAll', 'get', 'put', 'bytes'] as const) now[tab][k] -= from[tab][k]
    }
    return now
  }
  const settle = async () => {
    await rest(a, b)
    // The other tab's notice is coalesced (it never writes, so whose timers these are is moot).
    inTab('A', () => mock.timers.tick(100))
    await rest(a, b)
  }
  // What the setting up said (the chat's first save, by B) has been heard.
  await settle()
  const start = tabCost()
  const revision = a.result.current.history.revision
  dispatchA([
    running,
    {
      ...at({ type: 'run.start', goal: 'first job', runId: 'ra' }),
      attachments: [{ name: 'a.bin', mediaType: 'application/octet-stream', data: attached }],
    } as AgentAction,
    at({ type: 'plan.created', plan: { thought: '', steps: [] } }),
  ])
  await settle()
  for (let i = 1; i <= steps; i += 1) {
    const step = { id: `s${i}`, description: `step ${i}` }
    dispatchA(at({ type: 'step.start', step, index: i, total: steps }))
    dispatchA(at({ type: 'step.tool-call', step, name: 'look', input: {} }))
    await settle()
    clock.pass(500)
    const toolCalls = [{ name: 'look', input: {}, output: 'found', ok: true }]
    dispatchA(at({ type: 'step.tool-result', step, name: 'look', output: 'found', ok: true }))
    dispatchA(
      at({ type: 'step.complete', step, result: { summary: '', blocked: false, toolCalls } }),
    )
    await settle()
    clock.pass(500)
    await settle()
  }
  const during = since(start)
  // The other tab's list has the chat on top, with its new turn, without having read the list.
  const line = b.result.current.history.chats[0]
  assert.deepEqual([line?.id, line?.messageCount], ['c', 4])
  assert.equal(a.result.current.history.revision, revision, 'nothing to read all chats again for')
  const before = tabCost()
  dispatchA([
    at({ type: 'final.text-delta', delta: 'Done.' }),
    at({ type: 'final', text: 'Done.' }),
    ready,
  ])
  await settle()
  await a.settle(() => storeA.writes > 0, 'A’s save at the end')
  await settle()
  const end = since(before)
  assert.equal(a.result.current.history.revision, revision! + 1)
  return { during, end }
}

for (const [steps, puts] of [
  [6, 3],
  [30, 11],
] as const) {
  test(`drafts: a run of ${steps} steps reads no list until it ends, here or in another tab`, async (t) => {
    const { during, end } = await longRun(t, steps)
    t.diagnostic(`during ${JSON.stringify(during)}`)
    t.diagnostic(`at the end ${JSON.stringify(end)}`)
    assert.deepEqual([during.a.getAll, during.b.getAll], [0, 0])
    // As sent, then one in 3 s: not one a step.
    assert.equal(during.a.put, puts)
    // The other tab reads that one chat once.
    assert.equal(during.b.get, 1)
    assert.equal(during.b.put, 0)
    assert.deepEqual([end.a.getAll, end.b.getAll, end.a.put], [1, 1, 1])
  })
}

const approval = (id: string) => ({
  type: 'tool.approval-requested',
  id,
  name: 'write',
  input: {},
  readOnly: false,
})

test('drafts: what the person says and what is asked of them is saved at once', async (t) => {
  const tabs = await twoTabs(t)
  const { a, storeA, dispatchA } = tabs
  clockOf(t)
  const stored = async () => (await storeA.get('c'))!.messages.at(-1)!
  dispatchA([running, at({ type: 'run.start', goal: 'first job', runId: 'ra' })])
  await rest(a)
  assert.equal(storeA.drafts, 1, 'the message as it was sent')
  // No time passes: each of these is saved all the same.
  dispatchA(at({ type: 'message.queued', id: 'msg-1', text: 'and this too' }))
  await rest(a)
  assert.equal(storeA.drafts, 2)
  assert.deepEqual(
    (await stored()).queued?.map((q) => q.text),
    ['and this too'],
  )
  dispatchA(at(approval('a1')))
  await rest(a)
  assert.equal(storeA.drafts, 3)
  assert.deepEqual(
    (await stored()).approvals?.map((x) => x.status),
    ['pending'],
  )
  // What is only answered waits for its time.
  dispatchA(at({ type: 'tool.approval-resolved', id: 'a1', approved: true }))
  await rest(a)
  assert.equal(storeA.drafts, 3)
  assert.equal(storeA.writes, 0)
})

test('drafts: further apart after a slow write, and at most 30 s', async (t) => {
  const tabs = await twoTabs(t)
  const { a, storeA, dispatchA } = tabs
  const clock = clockOf(t)
  const step = (i: number) => ({ id: `s${i}`, description: `step ${i}` })
  const done = (i: number) => [
    at({ type: 'step.start', step: step(i), index: i, total: 9 }),
    at({
      type: 'step.complete',
      step: step(i),
      result: { summary: '', blocked: false, toolCalls: [] },
    }),
  ]
  let takes = 500
  const put = IDBObjectStore.prototype.put
  t.mock.method(IDBObjectStore.prototype, 'put', function (this: IDBObjectStore, value: unknown) {
    clock.spend(takes)
    return put.call(this, value)
  })
  /** `ms` pass, and as many drafts are made as `drafts` says. */
  const after = async (ms: number, drafts: number, why: string) => {
    clock.pass(ms)
    await rest(a)
    assert.equal(storeA.drafts, drafts, why)
  }
  dispatchA([running, at({ type: 'run.start', goal: 'first job', runId: 'ra' })])
  await after(0, 1, 'as sent')
  dispatchA(done(1))
  // 20 times the half second it took, counted from when it was asked.
  await after(9000, 1, 'not yet')
  takes = 5000
  await after(600, 2, 'its time')
  dispatchA(done(2))
  await after(24_000, 2, 'not 100 s later, but 30')
  await after(2000, 3, 'its time')
})

test('drafts: the interval is the host’s to set, and off', async (t) => {
  for (const drafts of [false, { intervalMs: 60_000 }] as const) {
    await t.test(JSON.stringify(drafts), async (t) => {
      const tabs = await twoTabs(t, undefined, { drafts })
      const { a, storeA, dispatchA } = tabs
      const clock = clockOf(t)
      dispatchA([running, at({ type: 'run.start', goal: 'first job', runId: 'ra' })])
      await rest(a)
      assert.equal(storeA.drafts, drafts === false ? 0 : 1)
      const step = { id: 's1', description: 'step' }
      dispatchA([
        at({ type: 'step.start', step, index: 1, total: 2 }),
        at({ type: 'step.complete', step, result: { summary: '', blocked: false, toolCalls: [] } }),
      ])
      await rest(a)
      clock.pass(59_000)
      await rest(a)
      assert.equal(storeA.drafts, drafts === false ? 0 : 1)
      clock.pass(1000)
      await rest(a)
      assert.equal(storeA.drafts, drafts === false ? 0 : 2)
    })
  }
})

test('drafts: two asked before the first is written are one write', async (t) => {
  const tabs = await twoTabs(t)
  const { a, storeA, dispatchA } = tabs
  clockOf(t)
  let release = () => {}
  storeA.holdWrite = new Promise<void>((resolve) => (release = resolve))
  // The message as sent is being written; the run begins, then its message is said to it.
  dispatchA([running, { type: 'submitted', goal: 'first job', runId: 'ra' }])
  await a.flush()
  await turn()
  dispatchA(at({ type: 'run.start', goal: 'first job', runId: 'ra' }))
  await a.flush()
  dispatchA(at({ type: 'message.queued', id: 'msg-1', text: 'and this' }))
  await a.flush()
  storeA.holdWrite = undefined
  release()
  await rest(a)
  // The one under way, and one with all that had come by its turn.
  assert.equal(storeA.drafts, 2)
})

test('drafts: none for a store with a save of its own, unless asked', async (t) => {
  const tabs = await twoTabs(t, (db) => new MarkStore({ dbName: db }))
  const { a, storeA, dispatchA } = tabs
  clockOf(t)
  dispatchA([running, at({ type: 'run.start', goal: 'first job', runId: 'ra' })])
  await rest(a)
  assert.equal((storeA as MarkStore).bases.length, 0, 'its `save` is not called while it answers')
  assert.equal(storeA.drafts, 0)
})

test('drafts: a chat deleted in another tab while it is answered stays deleted', async (t) => {
  for (const withDraft of [true, false]) {
    await t.test(withDraft ? 'found by a draft' : 'found by the end', async (t) => {
      const tabs = await twoTabs(t)
      const { a, storeA, dispatchA } = tabs
      const clock = clockOf(t)
      const remove = () =>
        inTab('B', () => new ChatHistoryStore({ dbName: storeA.dbName! }).delete('c'))
      const step = { id: 's1', description: 'step' }
      dispatchA([running, at({ type: 'run.start', goal: 'first job', runId: 'ra' })])
      await rest(a)
      await remove()
      await rest(a)
      if (withDraft) {
        dispatchA([
          at({ type: 'step.start', step, index: 1, total: 1 }),
          at({
            type: 'step.complete',
            step,
            result: { summary: '', blocked: false, toolCalls: [] },
          }),
        ])
        await rest(a)
        clock.pass(5000)
        await rest(a)
      }
      dispatchA([at({ type: 'final', text: 'Done.' }), ready])
      await rest(a)
      // And what the app adds to the transcript afterwards is nothing the person said.
      const usage = { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      dispatchA(at({ type: 'usage', source: 'app', usage }))
      await rest(a)
      assert.equal(await storeA.get('c'), undefined)
      assert.equal(a.result.current.history.unsaved.length, 0)
      // Their next message brings it back, whole.
      dispatchA([running, { type: 'submitted', goal: 'second job', runId: 'rb' }])
      await rest(a)
      dispatchA([at({ type: 'final', text: 'Done again.' }), ready])
      await rest(a)
      const texts = (await storeA.get('c'))!.messages.map((m) => m.content)
      assert.deepEqual(texts.slice(-4), ['first job', 'Done.', 'second job', 'Done again.'])
    })
  }
})

// A record's time is what tells a window that the chat was written since it last wrote it, and
// two windows' writes can carry one time (a millisecond; a clock made coarse) or an earlier one (a
// clock set back).
for (const clock of ['held still', 'set back'] as const) {
  for (const words of ['the same words', 'other words'] as const) {
    for (const drafts of [true, false]) {
      const name = `the clock ${clock}, ${words}, drafts ${drafts ? 'on' : 'off'}`
      test(`chat history: two windows, ${name} - no turn of either is lost`, async (t) => {
        let now = 1_000_000
        t.mock.method(Date, 'now', () => now)
        const tabs = await twoTabs(t, undefined, { drafts })
        const { a, saveB, dispatchA, storeA } = tabs
        const goal = (n: number) => (words === 'the same words' ? 'continue' : `job ${n}`)
        const answer = (n: number) => (words === 'the same words' ? 'Done.' : `Did ${n}.`)
        /** A turn of A's, saved as it is sent (with drafts) and at its end. */
        const turnA = async (n: number) => {
          const runId = `a${n}`
          const before = storeA.writes
          if (drafts) {
            const sent = storeA.drafts
            dispatchA([running, { type: 'submitted', goal: goal(n), runId }])
            await a.flush()
            await a.until(() => storeA.drafts > sent, 'saved as sent')
            await a.settle()
          } else {
            dispatchA([running])
          }
          dispatchA([...run(goal(n), answer(n), runId, 100 * n), ready])
          await a.flush()
          await a.settle(() => storeA.writes > before, 'saved at its end')
          await a.settle()
        }
        /** The other window's turn, saved over the chat as that window last saw it. */
        const turnB = (n: number) => saveB(run(goal(n), answer(n), `b${n}`, 100 * n), now)

        await turnA(1)
        if (clock === 'set back') now -= 60_000
        await turnB(2)
        await turnA(3)
        await turnB(4)
        await turnA(5)

        const runs = (await storeA.get('c'))!.messages.map((m) => m.runId).filter(Boolean)
        assert.deepEqual([...runs].sort(), [
          'a1',
          'a1',
          'a3',
          'a3',
          'a5',
          'a5',
          'b2',
          'b2',
          'b4',
          'b4',
        ])
      })
    }
  }
}

test('chat history: a window of the release before writes an earlier time - its turn is kept', async (t) => {
  let now = 1_000_000
  t.mock.method(Date, 'now', () => now)
  const tabs = await twoTabs(t, undefined, { drafts: false })
  const { a, dispatchA, storeA } = tabs
  dispatchA([running, ...T1, ready])
  await a.flush()
  await a.settle(() => storeA.writes > 0, 'A’s first turn saved')
  await a.settle()
  // That release stamps a record with its own clock and nothing else, here one that was set back.
  const stored = (await storeA.get('c'))!
  now -= 60_000
  await storeA.put({
    ...stored,
    updatedAt: now,
    messages: [
      ...stored.messages,
      msg('msg-8', 'user', 'theirs'),
      msg('msg-9', 'assistant', 'Ok.'),
    ],
  })
  const before = storeA.writes
  dispatchA([running, ...T3, ready])
  await a.flush()
  await a.settle(() => storeA.writes > before, 'A’s next turn saved')
  await a.settle()
  assert.deepEqual(await tabs.stored(), [
    'hello',
    'Hi.',
    'first job',
    'First.',
    'theirs',
    'Ok.',
    'third job',
    'Third.',
  ])
})

test('chat history: a window keeps the time its record was written with, not its own clock’s', async (t) => {
  // Behind the chat's time (50): what is written says a later time than this clock.
  t.mock.method(Date, 'now', () => 10)
  const tabs = await twoTabs(t, undefined, { drafts: false })
  const { a, dispatchA, storeA } = tabs
  dispatchA([running, ...T1, ready])
  await a.flush()
  await a.settle(() => storeA.writes > 0, 'saved')
  await a.settle()
  // The turn is taken out of the view again: nobody else wrote, so it goes out of the store too.
  const before = storeA.writes
  dispatchA({ type: 'load', messages: a.result.current.agent.messages.slice(0, 2) })
  await a.flush()
  await a.settle(() => storeA.writes > before, 'saved without it')
  await a.settle()
  assert.deepEqual(await tabs.stored(), ['hello', 'Hi.'])
})

test('chat history: a clock set back does not hold back the save of what is answered', async (t) => {
  let now = 1_000_000
  t.mock.method(Date, 'now', () => now)
  // Every wait the hook asks for, to see that none is longer than the time between two saves.
  const waits: number[] = []
  const tabs = await twoTabs(t, undefined, { drafts: { intervalMs: 3000 } })
  const { a, dispatchA, storeA } = tabs
  dispatchA([running, ...toolTurn('r1', 100).slice(0, 1)])
  await a.flush()
  await a.until(() => storeA.drafts > 0, 'the message saved as sent')
  await a.settle()
  now -= 3_600_000
  const timeout = globalThis.setTimeout
  t.mock.method(globalThis, 'setTimeout', ((fn: () => void, ms?: number) => {
    waits.push(ms ?? 0)
    return timeout(fn, ms)
  }) as typeof setTimeout)
  const before = storeA.drafts
  dispatchA(toolTurn('r1', 100).slice(1))
  await a.flush()
  assert.ok(waits.includes(3000), `asked to wait ${waits.join(', ')}`)
  assert.ok(Math.max(...waits) <= 3000, `asked to wait ${waits.join(', ')}`)
  inTab('A', () => mock.timers.tick(3000))
  await a.until(() => storeA.drafts > before, 'the tool call saved')
})

/**
 * A's first turn is saved, the clock held still; `theirs` then writes a turn as a window of the
 * release before does: after what is stored, at a time of its own clock - here just behind the
 * stored one, so that the next write over it says the very time the chat said before theirs.
 */
const besideAnOlderWindow = async (t: TestContext) => {
  t.mock.method(Date, 'now', () => 1_000_000)
  const tabs = await twoTabs(t, undefined, { drafts: true })
  const { a, dispatchA, storeA } = tabs
  dispatchA([running, ...T1, ready])
  await a.flush()
  await a.settle(() => storeA.writes > 0, 'A’s first turn saved')
  await a.settle()
  const theirs = async () => {
    const stored = (await storeA.get('c'))!
    await storeA.put({
      ...stored,
      updatedAt: stored.updatedAt - 1,
      messages: [
        ...stored.messages,
        msg('msg-8', 'user', 'theirs'),
        msg('msg-9', 'assistant', 'Ok.'),
      ],
    })
  }
  return { ...tabs, theirs }
}

test('chat history: after a save that merged while answering, the next one merges too, whatever time it was written with', async (t) => {
  const { a, dispatchA, storeA, stored, theirs } = await besideAnOlderWindow(t)
  await theirs()
  const sent = storeA.drafts
  dispatchA([running, { type: 'submitted', goal: 'third job', runId: 'r3' }])
  await a.flush()
  await a.until(() => storeA.drafts > sent, 'saved as sent, merged')
  await a.settle()
  const before = storeA.writes
  dispatchA([...T3, ready])
  await a.flush()
  await a.settle(() => storeA.writes > before, 'saved at its end')
  await a.settle()
  assert.ok((await stored())!.includes('theirs'), JSON.stringify(await stored()))
  assert.ok((await stored())!.includes('Third.'))
})

test('chat history: after a message taken back from a chat written meanwhile, the next save merges', async (t) => {
  const { a, dispatchA, storeA, stored, theirs } = await besideAnOlderWindow(t)
  const sent = storeA.drafts
  dispatchA([running, { type: 'submitted', goal: 'never mind', runId: 'r2' }])
  await a.flush()
  await a.until(() => storeA.drafts > sent, 'saved as sent')
  await a.settle()
  await theirs()
  let before = storeA.writes + storeA.drafts
  dispatchA([{ type: 'event', event: { type: 'stopped' } as AgentEvent }, ready])
  await a.flush()
  await a.settle(() => storeA.writes + storeA.drafts > before, 'the message taken back')
  await a.settle()
  before = storeA.writes
  dispatchA([running, ...T3, ready])
  await a.flush()
  await a.settle(() => storeA.writes > before, 'the next turn saved')
  await a.settle()
  const now = (await stored())!
  assert.ok(now.includes('theirs') && now.includes('Third.'), JSON.stringify(now))
  assert.ok(!now.includes('never mind'), JSON.stringify(now))
})
