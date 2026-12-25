// The harness first: it puts React's mock scheduler in place before React DOM loads.
import { renderHook, turn } from './helpers/render-hook.ts'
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
  useChatHistory,
  type AgentAction,
  type AgentUiState,
  type ChatRecord,
  type ChatSummary,
  type StorageChange,
  type UseAgentReturn,
} from '../dist/index.js'

// The list of saved chats follows one chat at a time: after a save here, and on a notice from
// another tab, the one chat written is read - not every saved chat whole, which is what `list()`
// of a `ChatHistoryStore` does.

const als = new AsyncLocalStorage<string>()
;(globalThis as Record<symbol, unknown>)[Symbol.for('@dudko.dev/agent-web:tab-test')] = () =>
  als.getStore()
const inTab = <T>(name: string, fn: () => T): T => als.run(name, fn)

/** Reads of every chat whole. */
let wholeReads = 0
const getAll = IDBObjectStore.prototype.getAll
IDBObjectStore.prototype.getAll = function (this: IDBObjectStore, ...args) {
  wholeReads += 1
  return getAll.apply(this, args)
}

let dbs = 0
const msg = (id: string, role: 'user' | 'assistant', content: string) => ({
  id,
  role,
  content,
  pending: false,
})
const chat = (id: string, updatedAt: number): ChatRecord => ({
  id,
  title: `chat ${id}`,
  createdAt: updatedAt,
  updatedAt,
  messages: [msg('msg-0', 'user', `chat ${id}`), msg('msg-1', 'assistant', 'Hi.')],
})

const run = (goal: string): AgentAction[] => [
  { type: 'status', status: 'running' },
  { type: 'event', event: { type: 'run.start', goal, runId: goal }, at: 1 },
  { type: 'event', event: { type: 'final.text-delta', delta: 'Done.' }, at: 2 },
  { type: 'event', event: { type: 'final', text: 'Done.' }, at: 3 },
  { type: 'status', status: 'ready' },
]

type FakeAgent = UseAgentReturn & { dispatch: (a: AgentAction[]) => void }
const useFakeAgent = (): FakeAgent => {
  const [state, dispatch] = useReducer(
    (s: AgentUiState, a: AgentAction[]) => a.reduce(agentStateReducer, s),
    undefined,
    createInitialAgentState,
  )
  const [sessionId, setSessionId] = useState('none')
  const loadChat = useCallback<UseAgentReturn['loadChat']>((c) => {
    setSessionId(c.sessionId)
    dispatch([{ type: 'load', messages: c.messages ?? [], totalUsage: c.totalUsage }])
  }, [])
  return {
    ...state,
    sessionId,
    isRunning: state.status === 'running',
    loadChat,
    dispatch,
  } as unknown as FakeAgent
}

const lines = (chats: ChatSummary[]) => chats.map((c) => `${c.id}:${c.title}:${c.messageCount}`)

/** Three chats saved, the newest (`c`) open in tab A; `other` is tab B's store of the same. */
const threeChats = async (
  t: TestContext,
  Store: typeof ChatHistoryStore = ChatHistoryStore,
  options: { memory?: boolean } = {},
) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const db = `chat-history-list-${process.pid}-${(dbs += 1)}`
  const store = inTab('A', () => new Store({ dbName: db, ...options }))
  const other = inTab('B', () => new ChatHistoryStore({ dbName: db }))
  for (const [i, id] of ['a', 'b', 'c'].entries())
    await inTab('A', () => store.put(chat(id, i + 1)))
  const heard: StorageChange[] = []
  const stopHeard = inTab('A', () => onStorageChange(db, (c) => heard.push(c)))
  const hook = renderHook(
    () => {
      const agent = useFakeAgent()
      // Drafts off: this is about the saves of a settled chat.
      const history = useChatHistory(agent, { store, drafts: false })
      return { agent, history }
    },
    undefined,
    { within: (fn) => inTab('A', fn) },
  )
  t.after(async () => {
    await hook.unmount()
    stopHeard()
    mock.timers.reset()
  })
  const history = () => hook.result.current.history
  await hook.settle(
    () => !history().loading && hook.result.current.agent.messages.length === 2,
    'the newest chat opened',
  )
  /** The list as it is once `check` holds. */
  const listIs = async (expected: string[], what: string) => {
    await hook
      .settle(() => lines(history().chats).join() === expected.join(), what, 5000)
      .catch(() => {})
    assert.deepEqual(lines(history().chats), expected, what)
  }
  /** Tab B does `write`; A hears of it and its notices are read. */
  const inB = async (write: () => Promise<unknown>) => {
    const before = heard.length
    await inTab('B', write)
    await hook.until(() => heard.length > before, 'the notice, in A')
    inTab('A', () => mock.timers.tick(100))
  }
  const turnHere = (goal: string) => hook.result.current.agent.dispatch(run(goal))
  return { hook, history, store, other, listIs, inB, turnHere }
}

test('chat history list: a save and a notice read the one chat written, not all of them', async (t) => {
  const { history, other, listIs, inB, turnHere } = await threeChats(t)
  await listIs(['c:chat c:2', 'b:chat b:2', 'a:chat a:2'], 'the list at mount')
  const reads = wholeReads
  const revision = history().revision!

  turnHere('one more')
  await listIs(['c:chat c:4', 'b:chat b:2', 'a:chat a:2'], 'the open chat saved: its line')
  assert.ok(history().revision! > revision, 'a chat saved for good is told')

  await inB(() => other.put({ ...chat('a', Date.now() + 1000), title: 'renamed in B' }))
  await listIs(['a:renamed in B:2', 'c:chat c:4', 'b:chat b:2'], 'saved in B: first, renamed')

  await inB(() => other.delete('b'))
  await listIs(['a:renamed in B:2', 'c:chat c:4'], 'deleted in B')

  await inB(() => other.put(chat('d', Date.now() + 2000)))
  await listIs(['d:chat d:2', 'a:renamed in B:2', 'c:chat c:4'], 'made in B')

  await history().remove('a')
  await listIs(['d:chat d:2', 'c:chat c:4'], 'removed here')
  assert.equal(wholeReads, reads, 'no chat list was read whole for any of it')

  await inB(() => other.clear())
  await listIs([], 'cleared in B')
  assert.equal(wholeReads, reads + 1, 'a clear reads the list')
})

test('chat history list: chats written or removed past the hook are found at the next save', async (t) => {
  const { store, listIs, turnHere } = await threeChats(t)
  await listIs(['c:chat c:2', 'b:chat b:2', 'a:chat a:2'], 'the list at mount')
  // In this tab, so no notice says it.
  await inTab('A', () => store.delete('a'))
  turnHere('one more')
  await listIs(['c:chat c:4', 'b:chat b:2'], 'the deleted chat is gone from the list')
  await inTab('A', () => store.put(chat('e', 4)))
  turnHere('and another')
  await listIs(['c:chat c:6', 'e:chat e:2', 'b:chat b:2'], 'the new chat is listed')
})

test('chat history list: a memory store follows its saves too', async (t) => {
  const { listIs, turnHere, history } = await threeChats(t, ChatHistoryStore, { memory: true })
  await listIs(['c:chat c:2', 'b:chat b:2', 'a:chat a:2'], 'the list at mount')
  turnHere('one more')
  await listIs(['c:chat c:4', 'b:chat b:2', 'a:chat a:2'], 'saved')
  await history().remove('b')
  await listIs(['c:chat c:4', 'a:chat a:2'], 'removed')
})

test('chat history list: a store with a list of its own is asked for the list, as before', async (t) => {
  /** Hides a chat, and says it on every line: what a line made from the record would not. */
  class Own extends ChatHistoryStore {
    override async list(): Promise<ChatSummary[]> {
      return (await super.list())
        .filter((c) => c.id !== 'a')
        .map((c) => ({ ...c, title: `[own] ${c.title}` }))
    }
  }
  const { other, listIs, inB, turnHere } = await threeChats(t, Own)
  await listIs(['c:[own] chat c:2', 'b:[own] chat b:2'], 'its own list')
  turnHere('one more')
  await listIs(['c:[own] chat c:4', 'b:[own] chat b:2'], 'still its own after a save')
  await inB(() => other.put({ ...chat('a', Date.now() + 1000), title: 'renamed' }))
  await turn()
  await listIs(['c:[own] chat c:4', 'b:[own] chat b:2'], 'still its own after a notice')
})
