// The harness first: it puts React's mock scheduler in place before React DOM loads.
import { renderHook } from './helpers/render-hook.ts'
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { useCallback, useReducer, useState } from 'react'
import {
  agentStateReducer,
  ChatHistoryStore,
  createInitialAgentState,
  useChatBinding,
  useChatHistory,
  type AgentAction,
  type AgentUiState,
  type ChatChangeCause,
  type ChatRecord,
  type UseAgentReturn,
} from '../dist/index.js'

// `<AgentChat chatId onChatChange>`'s wiring: `useChatBinding` over `useChatHistory` (what
// `AgentChat` renders), on a real React root (tests/helpers/render-hook.ts) and a store that counts
// its reads. The decisions themselves are the ui package's `createChatBinding`
// (its tests/chat-binding.test.ts); in a browser, the element's e2e/chat-binding.spec.ts.

const A = '0b7c1f62-3f0e-4c8a-9d4e-1a2b3c4d5e6f'
const B = '1c8d2e73-4a1f-4d9b-8e5f-2b3c4d5e6f70'
const ABSENT = '5ac16217-8e5d-41df-b293-6f708192a3b4'

const msg = (id: string, role: 'user' | 'assistant', content: string) => ({
  id,
  role,
  content,
  pending: false,
})
const record = (id: string, title: string, updatedAt: number): ChatRecord => ({
  id,
  title,
  createdAt: updatedAt,
  updatedAt,
  messages: [msg(`${id}-0`, 'user', title), msg(`${id}-1`, 'assistant', `${title}.`)],
})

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
    isRunning: state.status === 'running',
    loadChat,
    dispatch,
  } as unknown as FakeAgent
}

class CountingStore extends ChatHistoryStore {
  reads: string[] = []
  override async get(id: string): Promise<ChatRecord | undefined> {
    this.reads.push(id)
    return super.get(id)
  }
}

const mount = async (t: TestContext, chatId: string | undefined, strict = false) => {
  const store = new CountingStore({ memory: true })
  await store.put(record(A, 'older', 100))
  await store.put(record(B, 'newer', 200))
  const changes: [string | undefined, ChatChangeCause][] = []
  const view = renderHook(
    (p: { chatId: string | undefined }) => {
      const agent = useFakeAgent()
      // As `<AgentChat>` does: a chat named at mount opens instead of the latest.
      const [named] = useState(() => p.chatId !== undefined)
      const history = useChatHistory(agent, { store, resumeLatest: !named })
      const bound = useChatBinding(history, {
        chatId: p.chatId,
        onChatChange: (id, change) => changes.push([id, change.cause]),
      })
      return { agent, history, bound }
    },
    { chatId },
    { strict },
  )
  t.after(() => view.unmount())
  return { view, store, changes, now: () => view.result.current }
}

test('a chat named at mount opens instead of the latest; nothing is echoed back', async (t) => {
  const { view, changes, now } = await mount(t, A, true)
  await view.settle(() => now().agent.sessionId === A && !now().bound.opening, 'A opened')
  assert.deepEqual(
    now().agent.messages.map((m) => m.content),
    ['older', 'older.'],
  )
  assert.equal(now().bound.notHere, false)
  assert.deepEqual(changes, [])
  // The host names another: opened.
  await view.commit({ chatId: B })
  await view.settle(() => now().agent.sessionId === B, 'B opened')
  assert.deepEqual(changes, [])
})

test('a chat not on this device: said, nothing created, the host told what is shown', async (t) => {
  const { view, store, changes, now } = await mount(t, ABSENT)
  await view.settle(() => now().bound.notHere, 'the notice')
  const fresh = now().agent.sessionId
  assert.notEqual(fresh, ABSENT)
  assert.equal(now().agent.messages.length, 0)
  assert.deepEqual(
    (await store.list()).map((c) => c.id),
    [B, A],
    'nothing saved',
  )
  assert.deepEqual(changes, [[undefined, 'not-here']])
  now().bound.dismiss()
  await view.settle(() => !now().bound.notHere, 'dismissed')
})

test('a chat listed still but deleted elsewhere is said to be not on this device', async (t) => {
  const { view, store, now } = await mount(t, undefined)
  await view.settle(() => now().agent.sessionId === B, 'the latest')
  // Gone from the store, before the list was read again.
  await store.delete(A)
  assert.ok(now().history.chats.some((c) => c.id === A))
  await view.commit({ chatId: A })
  await view.settle(() => now().bound.notHere, 'the notice')
  assert.equal(now().agent.sessionId, B)
})

test('a hostile chat id is never read from the store', async (t) => {
  const { view, store, changes, now } = await mount(t, '../../x')
  await view.settle(() => !now().history.loading, 'the list read')
  for (const id of ['<img src=x>', A.toUpperCase(), `${A}/..`, 'constructor']) {
    await view.commit({ chatId: id })
    await view.settle()
  }
  assert.deepEqual(store.reads, [])
  assert.equal(now().bound.notHere, false)
  assert.equal(now().agent.messages.length, 0)
  assert.deepEqual(changes, [])
})

test('the person picks, starts a new chat, saves it, deletes it: each told with its cause', async (t) => {
  const { view, changes, now } = await mount(t, undefined)
  // No chat named: the latest opens by itself.
  await view.settle(() => now().agent.sessionId === B, 'the latest')
  assert.deepEqual(changes, [[B, 'latest']])
  now().bound.intend('pick', A)
  await now().history.select(A)
  await view.settle(() => changes.length === 2, 'the pick')
  assert.deepEqual(changes[1], [A, 'pick'])
  now().bound.intend('new')
  now().history.newChat()
  await view.settle(() => changes.length === 3, 'the new chat')
  assert.deepEqual(changes[2], [undefined, 'new'])
  const fresh = now().agent.sessionId
  // A turn: the hook saves the new chat once it settles.
  now().agent.dispatch([
    { type: 'event', event: { type: 'run.start', goal: 'hello', runId: 'r1' }, at: 300 },
    { type: 'event', event: { type: 'final', text: 'Hi.' }, at: 301 },
  ] as AgentAction[])
  await view.settle(() => changes.length === 4, 'the first save')
  assert.deepEqual(changes[3], [fresh, 'saved'])
  now().bound.intend('delete', fresh)
  await now().history.remove(fresh)
  await view.settle(() => changes.length === 5, 'the delete')
  assert.deepEqual(changes[4], [undefined, 'delete'])
})
