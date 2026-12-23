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
  type ChatRecord,
  type StorageChange,
  type UseAgentReturn,
  type UseChatHistoryReturn,
} from '../dist/index.js'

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

/** A's store, counting what it read and wrote - and able to hold a read until the test lets it. */
class TabStore extends ChatHistoryStore {
  reads = 0
  writes = 0
  lists = 0
  hold: Promise<void> | undefined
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
  ): Promise<ChatRecord> {
    const record = await super.putMerged(id, merge)
    this.writes += 1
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
const twoTabs = async (t: TestContext): Promise<Tabs> => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const db = freshDb()
  const storeA = inTab('A', () => new TabStore({ dbName: db }))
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
      const history = useChatHistory(agent, { store: storeA })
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
  assert.equal(storeA.writes, 0, 'nothing saved while the run goes on')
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
