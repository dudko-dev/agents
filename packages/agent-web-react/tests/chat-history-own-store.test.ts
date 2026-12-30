// The harness first: it puts React's mock scheduler in place before React DOM loads.
import { renderHook } from './helpers/render-hook.ts'
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { useCallback, useReducer, useState } from 'react'
import {
  agentStateReducer,
  createInitialAgentState,
  isChatRecordStore,
  mergeChatRecord,
  type AgentAction,
  type AgentUiState,
  type ChatBase,
  type ChatRecordStore,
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

class OwnStore implements ChatRecordStore {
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

test('own store: it is a ChatRecordStore, and the hook opens the latest chat from it', async (t) => {
  const own = new OwnStore()
  assert.equal(isChatRecordStore(own), true)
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

/** A store that names every state it hands out, and remembers what each save gave back. */
class MarkingStore extends OwnStore {
  private marks = 0
  /** `base.mark` of each save, and the mark it answered. */
  readonly saved: { given: string | undefined; answered: string }[] = []
  readonly read: string[] = []
  /** The next save answers as a merge does. */
  mergeNext = false
  override async get(id: string) {
    const record = await super.get(id)
    if (!record) return record
    const mark = `get-${(this.marks += 1)}`
    this.read.push(mark)
    return { ...record, mark }
  }
  override async save(view: ChatRecord, base: ChatBase | undefined) {
    const out = await super.save(view, base)
    const mark = `save-${(this.marks += 1)}`
    this.saved.push({ given: base?.mark, answered: mark })
    const merged = this.mergeNext || out.merged
    this.mergeNext = false
    return { ...out, merged, mark }
  }
}

test('own store: the mark of what was read or saved comes back with the next save', async (t) => {
  const own = new MarkingStore()
  for (const [id, updatedAt] of [
    ['old', 10],
    ['new', 50],
  ] as const) {
    own.chats.set(id, {
      id,
      title: id,
      createdAt: 1,
      updatedAt,
      messages: [msg(`${id}0`, 'user', id), msg(`${id}1`, 'assistant', 'reply')],
    })
  }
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
  let turns = 0
  const turn = async () => {
    const n = (turns += 1)
    const before = own.saved.length
    a.result.current.agent.dispatch([
      { type: 'status', status: 'running' },
      ...run(`job ${n}`, `Done ${n}.`, `r${n}`, 100 * n),
      { type: 'status', status: 'ready' },
    ])
    await a.settle(() => own.saved.length > before, `turn ${n} saved`)
    await a.settle()
    return own.saved.at(-1)!
  }
  // After the chat was opened on mount.
  const first = await turn()
  assert.equal(first.given, own.read.at(-1))
  // After a save.
  assert.equal((await turn()).given, first.answered)
  // After another chat was chosen.
  await a.result.current.history.select('old')
  await a.settle(() => a.result.current.agent.sessionId === 'old', 'the other chat')
  await a.settle()
  const chosen = own.read.at(-1)
  const third = await turn()
  assert.equal(third.given, chosen)
  // After a merge: what the store answered with the merged record.
  own.mergeNext = true
  const merged = await turn()
  assert.equal(merged.given, third.answered)
  assert.equal((await turn()).given, merged.answered)
})

for (const what of ['chat', 'list'] as const) {
  test(`own store: the latest chat or a list it does not hand over (${what}) holds up no save of the one begun`, async (t) => {
    const own = new OwnStore()
    own.chats.set('old', {
      id: 'old',
      title: 'older',
      createdAt: 1,
      updatedAt: 10,
      messages: [msg('o0', 'user', 'older'), msg('o1', 'assistant', 'reply')],
    })
    const read = own.get.bind(own)
    if (what === 'chat') own.get = async (id) => (id === 'old' ? new Promise(() => {}) : read(id))
    const list = own.list.bind(own)
    const answers: ((_: ChatSummary[]) => void)[] = []
    if (what === 'list') own.list = () => new Promise((resolve) => answers.push(resolve))
    const a = renderHook(() => {
      const agent = useFakeAgent()
      const history = useChatHistory(agent, { store: own })
      return { agent, history }
    })
    t.after(() => a.unmount())
    await a.settle(() => a.result.current.agent.sessionId !== 'none', 'a chat begun')
    const id = a.result.current.agent.sessionId
    a.result.current.agent.dispatch([
      { type: 'status', status: 'running' },
      ...run('first job', 'First.', 'r1', 100),
      { type: 'status', status: 'ready' },
    ])
    await a.settle(() => own.chats.has(id), 'the turn saved')
    assert.deepEqual(
      own.chats.get(id)?.messages.map((m) => m.content),
      ['first job', 'First.'],
    )
    await a.settle(() => !a.result.current.history.loading, 'the hook ready')
    assert.equal(a.result.current.agent.sessionId, id)
    // It answers at last, with what it had when it was asked: the list is the one of now.
    own.list = list
    answers[0]?.([])
    await a.settle(() => a.result.current.history.chats.length === 2, 'both chats listed')
  })
}
