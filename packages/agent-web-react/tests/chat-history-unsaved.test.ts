// The harness first: it puts React's mock scheduler in place before React DOM loads.
import { renderHook } from './helpers/render-hook.ts'
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { createElement, useCallback, useReducer, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  AgentChat,
  agentStateReducer,
  chatAsText,
  createInitialAgentState,
  ChatHistoryStore,
  mergeChatRecord,
  saveFailureReason,
  useChatHistory,
  type AgentAction,
  type AgentUiState,
  type ChatBase,
  type ChatRecord,
  type ChatRecordStore,
  type ChatSummary,
  type UseAgentReturn,
  type UseChatHistoryOptions,
  type UseChatHistoryReturn,
} from '../dist/index.js'

// A chat that cannot be saved (or deleted) is said, held and tried again - never dropped silently.

const full = () => new DOMException('no room', 'QuotaExceededError')

class FailingStore implements ChatRecordStore {
  readonly dbName = undefined
  readonly chats = new Map<string, ChatRecord>()
  /** What `save` / `delete` throw, while set. */
  failSave: unknown
  failDelete: unknown
  saves = 0
  async list(): Promise<ChatSummary[]> {
    return [...this.chats.values()]
      .map(({ messages, ...rest }) => ({ ...rest, messageCount: messages.length }))
      .sort((a, b) => b.updatedAt - a.updatedAt)
  }
  async get(id: string) {
    return this.chats.get(id)
  }
  async save(view: ChatRecord, base: ChatBase | undefined) {
    this.saves += 1
    if (this.failSave) throw this.failSave
    const out = mergeChatRecord(view, this.chats.get(view.id), base)
    this.chats.set(view.id, out.record)
    return out
  }
  async delete(id: string) {
    if (this.failDelete) throw this.failDelete
    this.chats.delete(id)
  }
  contents(id: string): string[] | undefined {
    return this.chats.get(id)?.messages.map((m) => m.content)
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

let runs = 0
const turnOf = (goal: string, answer: string): AgentAction[] => {
  const runId = `r${(runs += 1)}`
  const at = 1000 * runs
  return [
    { type: 'status', status: 'running' },
    { type: 'event', event: { type: 'run.start', goal, runId }, at },
    { type: 'event', event: { type: 'final.text-delta', delta: answer }, at: at + 1 },
    { type: 'event', event: { type: 'final', text: answer }, at: at + 2 },
    { type: 'status', status: 'ready' },
  ]
}

const mount = async (
  t: TestContext,
  store: ChatRecordStore,
  options: Omit<UseChatHistoryOptions, 'store'> = {},
) => {
  const a = renderHook(
    (props: { enabled: boolean }) => {
      const agent = useFakeAgent()
      const history = useChatHistory(agent, { store, ...options, enabled: props.enabled })
      return { agent, history }
    },
    { enabled: true },
  )
  t.after(() => a.unmount())
  await a.settle(() => !a.result.current.history.loading, 'the hook ready')
  const now = () => a.result.current
  const say = async (goal: string, answer: string) => {
    const saves = (store as FailingStore).saves
    now().agent.dispatch(turnOf(goal, answer))
    await a.settle(() => (store as FailingStore).saves > saves, 'a save tried')
    await a.settle()
  }
  /** The hook's own try after a failure (5 s), and whatever it leads to. */
  const later = async () => {
    t.mock.timers.tick(5000)
    await a.settle()
    await a.settle()
  }
  return { a, now, say, later }
}

test('a failed save is told, held, and tried once more by itself - not again and again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const told: [unknown, string][] = []
  const { now, say, later } = await mount(t, store, {
    onSaveError: (error, id) => told.push([error, id]),
  })
  const id = now().agent.sessionId
  assert.deepEqual(now().history.unsaved, [])
  store.failSave = full()
  await say('first job', 'First.')
  assert.equal(store.saves, 1)
  const [held] = now().history.unsaved ?? []
  assert.equal(held?.chatId, id)
  assert.equal(held?.title, 'first job')
  assert.deepEqual(
    held?.messages.map((m) => m.content),
    ['first job', 'First.'],
  )
  assert.equal(saveFailureReason(held?.error), 'full')
  assert.deepEqual(told, [[store.failSave, id]])

  await later()
  assert.equal(store.saves, 2, 'one try by itself')
  await later()
  await later()
  assert.equal(store.saves, 2, 'and no loop after it')
  assert.equal(now().history.unsaved?.length, 1)
  assert.equal(told.length, 2)
})

test('a passing failure heals by itself; a callback that throws changes nothing', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.mock.method(console, 'warn', () => {})
  const store = new FailingStore()
  const { now, say, later } = await mount(t, store, {
    onSaveError: () => {
      throw new Error('the host')
    },
  })
  const id = now().agent.sessionId
  store.failSave = new Error('busy')
  await say('first job', 'First.')
  assert.equal(now().history.unsaved?.length, 1)
  store.failSave = undefined
  await later()
  assert.deepEqual(store.contents(id), ['first job', 'First.'])
  assert.deepEqual(now().history.unsaved, [])
  assert.deepEqual(
    now().history.chats.map((c) => c.id),
    [id],
  )
})

test('the next change saves it all and clears the state', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { now, say, later } = await mount(t, store)
  const id = now().agent.sessionId
  store.failSave = full()
  await say('first job', 'First.')
  store.failSave = undefined
  await say('second job', 'Second.')
  assert.deepEqual(store.contents(id), ['first job', 'First.', 'second job', 'Second.'])
  assert.deepEqual(now().history.unsaved, [])
  const saves = store.saves
  await later()
  assert.equal(store.saves, saves, 'the try that was set is off')
})

test('a chat left while unsaved opens as this window has it, not as the older saved copy', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, say } = await mount(t, store)
  const id = now().agent.sessionId
  await say('first job', 'First.')
  store.failSave = full()
  await say('second job', 'Second.')
  now().history.newChat()
  await a.settle(() => now().agent.sessionId !== id, 'a new chat')
  assert.equal(now().history.unsaved?.[0]?.chatId, id, 'still held')

  assert.equal(await now().history.select(id), true)
  await a.settle(() => now().agent.sessionId === id, 'the chat opened again')
  await a.settle()
  assert.deepEqual(
    now().agent.messages.map((m) => m.content),
    ['first job', 'First.', 'second job', 'Second.'],
  )
  assert.deepEqual(store.contents(id), ['first job', 'First.'])
  assert.equal(now().history.unsaved?.length, 1)
  // Opening it again while it is the open one changes nothing - not even while a run goes on.
  assert.equal(await now().history.select(id), true)
  await a.settle()
  assert.equal(now().agent.messages.length, 4)
  now().agent.dispatch(turnOf('third job', 'Third.').slice(0, 3))
  await a.settle(() => now().agent.messages.length === 6, 'a run going on')
  assert.equal(await now().history.select(id), true)
  await a.settle()
  assert.equal(now().agent.messages.length, 6)

  store.failSave = undefined
  await now().history.retrySave?.()
  await a.settle()
  now().agent.dispatch([{ type: 'status', status: 'ready' }])
  await a.settle(() => (store.contents(id)?.length ?? 0) === 6, 'the run saved')
  assert.deepEqual(store.contents(id)?.slice(0, 4), [
    'first job',
    'First.',
    'second job',
    'Second.',
  ])
  assert.deepEqual(now().history.unsaved, [])
})

test('once another chat is saved, the chats held back are saved too', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, say, later } = await mount(t, store)
  const first = now().agent.sessionId
  store.failSave = full()
  await say('first job', 'First.')
  await later()
  now().history.newChat()
  await a.settle(() => now().agent.sessionId !== first, 'a new chat')
  const second = now().agent.sessionId
  store.failSave = undefined
  await say('other job', 'Other.')
  await a.settle(() => store.chats.size === 2, 'both saved')
  await a.settle()
  assert.deepEqual(store.contents(first), ['first job', 'First.'])
  assert.deepEqual(store.contents(second), ['other job', 'Other.'])
  assert.deepEqual(now().history.unsaved, [])
  assert.equal(now().agent.sessionId, second, 'the open chat stays open')
})

test('a delete that fails is told and the chat stays; a delete that works forgets the held copy', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const told: string[] = []
  const { a, now, say, later } = await mount(t, store, {
    onDeleteError: (_error, id) => told.push(id),
  })
  const id = now().agent.sessionId
  await say('first job', 'First.')
  store.failSave = full()
  await say('second job', 'Second.')

  store.failDelete = new Error('no')
  await now().history.remove(id)
  await a.settle()
  assert.deepEqual(told, [id])
  assert.equal(now().history.notDeleted?.chatId, id)
  assert.equal(now().history.notDeleted?.title, 'first job')
  assert.equal(now().history.unsaved?.length, 1, 'what was not saved is still held')
  assert.ok(store.chats.has(id))
  now().history.dismissNotDeleted?.()
  await a.settle()
  assert.equal(now().history.notDeleted, undefined)

  await now().history.remove(id)
  await a.settle()
  store.failDelete = undefined
  await now().history.remove(id)
  await a.settle()
  assert.equal(now().history.notDeleted, undefined)
  assert.deepEqual(now().history.unsaved, [])
  store.failSave = undefined
  await later()
  await now().history.retrySave?.()
  assert.equal(store.chats.has(id), false, 'a deleted chat never comes back')
})

test('a hook switched off says nothing and writes nothing later', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, say, later } = await mount(t, store)
  store.failSave = full()
  await say('first job', 'First.')
  await a.commit({ enabled: false })
  await a.settle()
  assert.deepEqual(now().history.unsaved, [])
  store.failSave = undefined
  await later()
  await now().history.retrySave?.()
  assert.equal(store.saves, 1)
  assert.equal(store.chats.size, 0)
})

test('a page a newer copy has overtaken is told as out of date (ChatHistoryStore)', async (t) => {
  const store = new ChatHistoryStore({ dbName: 'unsaved-outdated' })
  const a = renderHook(() => {
    const agent = useFakeAgent()
    const history = useChatHistory(agent, { store })
    return { agent, history }
  })
  t.after(() => a.unmount())
  await a.settle(() => !a.result.current.history.loading, 'the hook ready')
  a.result.current.agent.dispatch(turnOf('first job', 'First.'))
  await a.settle(() => a.result.current.history.chats.length === 1, 'saved')
  const newer = await new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open('unsaved-outdated', 9)
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
  t.after(() => newer.close())
  a.result.current.agent.dispatch(turnOf('second job', 'Second.'))
  await a.settle(() => (a.result.current.history.unsaved?.length ?? 0) === 1, 'the failure')
  assert.equal(saveFailureReason(a.result.current.history.unsaved?.[0]?.error), 'outdated')
})

test('why a save failed is read from the error and what caused it', () => {
  assert.equal(saveFailureReason(full()), 'full')
  assert.equal(saveFailureReason({ code: 'quota_exceeded' }), 'full')
  assert.equal(saveFailureReason(new Error('wrapped', { cause: full() })), 'full')
  assert.equal(saveFailureReason(new DOMException('newer', 'VersionError')), 'outdated')
  assert.equal(saveFailureReason({ code: 'schema_too_new' }), 'outdated')
  assert.equal(saveFailureReason(new DOMException('gone', 'InvalidStateError')), 'other')
  assert.equal(saveFailureReason(null), 'other')
  assert.equal(saveFailureReason('text'), 'other')
  const loop: { cause?: unknown } = {}
  loop.cause = loop
  assert.equal(saveFailureReason(loop), 'other')
})

test('a chat as text: who said what, the names of what was attached, no empty entries', () => {
  const text = chatAsText(
    [
      {
        id: '1',
        role: 'user',
        content: 'Look',
        pending: false,
        attachments: [{ id: 'a', name: 'a.png', mediaType: 'image/png' }],
      },
      { id: '2', role: 'assistant', content: 'Done.', pending: false },
      { id: '3', role: 'assistant', content: '', pending: true },
    ] as never,
    { user: 'You', assistant: 'Assistant' },
  )
  assert.equal(text, 'You:\nLook\n[a.png]\n\nAssistant:\nDone.')
})

test('a save under way ends before the delete: the deleted chat is not written back', async (t) => {
  const store = new FailingStore()
  let release = () => {}
  let gate: Promise<void> | undefined
  const save = store.save.bind(store)
  store.save = async (view, base) => {
    const held = gate
    if (held) await held
    return save(view, base)
  }
  const { a, now, say } = await mount(t, store)
  const id = now().agent.sessionId
  await say('first job', 'First.')
  gate = new Promise((resolve) => (release = resolve))
  now().agent.dispatch(turnOf('second job', 'Second.'))
  await a.settle()
  const removing = now().history.remove(id)
  await a.settle()
  release()
  await removing
  await a.settle()
  assert.equal(store.chats.has(id), false)
})

/** The chat panel over a history that says `state`. */
const panel = (state: Partial<UseChatHistoryReturn>, props: Record<string, unknown> = {}) =>
  renderToStaticMarkup(
    createElement(AgentChat, {
      controller: {
        ...createInitialAgentState(),
        pendingApprovals: [],
        approvalMode: 'autopilot',
        isRunning: false,
        isReady: true,
        sessionId: 'a',
        loadChat: () => {},
      } as unknown as Parameters<typeof AgentChat>[0]['controller'],
      history: {
        chats: [],
        currentId: 'a',
        loading: false,
        select: async () => true,
        newChat: () => {},
        remove: async () => {},
        ...state,
      } as unknown as UseChatHistoryReturn,
      ...props,
    }),
  )
const held = (chatId: string, error: unknown) => ({ chatId, title: 'Trip', messages: [], error })

test('the panel says why, for the open chat and for one left behind', () => {
  assert.doesNotMatch(panel({ unsaved: [] }), /awr-unsaved/)
  const open = panel({ unsaved: [held('a', full())] })
  assert.match(open, /role="alert" data-reason="full"/)
  assert.match(open, /The storage is full/)
  assert.match(open, />Copy chat<.*>Try again</)
  assert.doesNotMatch(open, />Open<|>Reload</)
  const outdated = panel({ unsaved: [held('a', new DOMException('old', 'VersionError'))] })
  assert.match(outdated, /This page is out of date/)
  assert.match(outdated, />Reload</)
  assert.doesNotMatch(outdated, />Try again</)
  const elsewhere = panel({ unsaved: [held('b', new Error('x'))] })
  assert.match(elsewhere, /“Trip” has changes that weren’t saved\./)
  assert.match(elsewhere, />Open<.*>Copy chat</)
  // The open chat comes first.
  assert.match(
    panel({ unsaved: [held('b', full()), held('a', new Error('x'))] }),
    /data-reason="other"/,
  )
  assert.match(
    panel({ notDeleted: { chatId: 'b', title: 'Trip', error: new Error('x') } }),
    /“Trip” could not be deleted\./,
  )
})

test('the panel’s line can be hidden (showUnsaved) and relabelled', () => {
  const state = {
    unsaved: [held('a', full())],
    notDeleted: { chatId: 'b', title: 'Trip', error: new Error('x') },
  }
  assert.doesNotMatch(panel(state, { showUnsaved: false }), /awr-unsaved/)
  const own = panel(state, { labels: { chatUnsaved: { full: 'Нет места' }, chatCopy: 'Копия' } })
  assert.match(own, /Нет места/)
  assert.match(own, /Копия/)
})
