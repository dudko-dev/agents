// The harness first: it puts React's mock scheduler in place before React DOM loads.
import { renderHook } from './helpers/render-hook.ts'
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { useCallback, useReducer, useState } from 'react'
import {
  agentStateReducer,
  createInitialAgentState,
  isChatHistory,
  mergeChatRecord,
  type AgentAction,
  type AgentUiState,
  type ChatBase,
  type ChatHistory,
  type ChatRecord,
  type ChatSummary,
  type UseAgentReturn,
} from '../dist/index.js'
import { useChatHistory } from '../dist/index.js'

// `useChatHistory` over a store of the host's own (not `ChatHistoryStore`): the seam a host that
// keeps chats elsewhere - the app, once it is on the new storage - plugs into. The hook asks the
// store for the list, the open chat, a save, a delete, and nothing else.

const msg = (id: string, role: 'user' | 'assistant', content: string) => ({
  id,
  role,
  content,
  pending: false,
})

class OwnStore implements ChatHistory {
  readonly dbName = undefined
  readonly chats = new Map<string, ChatRecord>()
  readonly calls: string[] = []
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
  async put(record: ChatRecord) {
    this.calls.push(`put ${record.id}`)
    this.chats.set(record.id, record)
  }
  async save(view: ChatRecord, base: ChatBase | undefined) {
    this.calls.push(`save ${view.id}`)
    const out = mergeChatRecord(view, this.chats.get(view.id), base)
    this.chats.set(view.id, out.record)
    return out
  }
  async delete(id: string) {
    this.calls.push(`delete ${id}`)
    this.chats.delete(id)
  }
  async clear() {
    this.calls.push('clear')
    this.chats.clear()
  }
}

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

const run = (goal: string, answer: string, runId: string, at: number): AgentAction[] => [
  { type: 'event', event: { type: 'run.start', goal, runId }, at },
  { type: 'event', event: { type: 'final.text-delta', delta: answer }, at: at + 1 },
  { type: 'event', event: { type: 'final', text: answer }, at: at + 2 },
]

test('own store: it is a ChatHistory, and the hook opens the latest chat from it', async (t) => {
  const own = new OwnStore()
  assert.equal(isChatHistory(own), true)
  own.chats.set('old', {
    id: 'old',
    title: 'older',
    createdAt: 1,
    updatedAt: 10,
    messages: [msg('o0', 'user', 'older'), msg('o1', 'assistant', 'reply')],
  })
  own.chats.set('new', {
    id: 'new',
    title: 'hello',
    createdAt: 2,
    updatedAt: 50,
    messages: [msg('n0', 'user', 'hello'), msg('n1', 'assistant', 'Hi.')],
  })
  const a = renderHook(() => {
    const agent = useFakeAgent()
    const history = useChatHistory(agent, { store: own })
    return { agent, history }
  })
  t.after(() => a.unmount())
  await a.settle(
    () => !a.result.current.history.loading && a.result.current.agent.messages.length === 2,
    'the latest chat opened',
  )
  assert.equal(a.result.current.agent.sessionId, 'new')
  assert.deepEqual(
    a.result.current.history.chats.map((c) => c.id),
    ['new', 'old'],
  )
  assert.deepEqual(
    a.result.current.agent.messages.map((m) => m.content),
    ['hello', 'Hi.'],
  )
})

test('own store: a finished turn is saved through the store’s own save, and a chat is removed through delete', async (t) => {
  const own = new OwnStore()
  const a = renderHook(() => {
    const agent = useFakeAgent()
    const history = useChatHistory(agent, { store: own })
    return { agent, history }
  })
  t.after(() => a.unmount())
  await a.settle(() => !a.result.current.history.loading, 'the hook ready')
  const id = a.result.current.agent.sessionId
  a.result.current.agent.dispatch([
    { type: 'status', status: 'running' },
    ...run('first job', 'First.', 'r1', 100),
    { type: 'status', status: 'ready' },
  ])
  await a.settle(() => own.chats.has(id), 'the turn saved')
  assert.ok(own.calls.includes(`save ${id}`), own.calls.join(', '))
  assert.deepEqual(
    own.chats.get(id)?.messages.map((m) => m.content),
    ['first job', 'First.'],
  )
  // Nothing the hook asked is outside the seam: no call but the six members.
  for (const call of own.calls) {
    assert.match(call, /^(list|get .+|put .+|save .+|delete .+|clear)$/)
  }
  await a.result.current.history.remove(id)
  assert.ok(own.calls.includes(`delete ${id}`))
  assert.equal(own.chats.has(id), false)
})
