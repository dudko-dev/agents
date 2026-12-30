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
  forgetUnsavedChats,
  saveUnsavedChats,
  watchUnsavedChats,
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

test('a hook switched off writes nothing later, and still says what only the window has', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, say, later } = await mount(t, store)
  store.failSave = full()
  await say('first job', 'First.')
  await a.commit({ enabled: false })
  await a.settle()
  assert.equal(now().history.unsaved?.length, 1)
  assert.equal(now().history.retrySave, undefined)
  store.failSave = undefined
  await later()
  assert.equal(store.saves, 1)
  assert.equal(store.chats.size, 0)
})

/** A chat saved once, then changed with no room, then left for a new one. */
const leftUnsaved = async (t: TestContext, store: FailingStore) => {
  const view = await mount(t, store)
  const { a, now, say } = view
  const id = now().agent.sessionId
  await say('first job', 'First.')
  store.failSave = full()
  await say('second job', 'Second.')
  now().history.newChat()
  await a.settle(() => now().agent.sessionId !== id, 'a new chat')
  return { ...view, id }
}

test('a held chat deleted elsewhere is not written back, by the retry or by Try again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, later, id } = await leftUnsaved(t, store)
  store.chats.delete(id)
  store.failSave = undefined
  await later()
  await a.settle()
  assert.equal(store.chats.has(id), false)
  assert.deepEqual(now().history.unsaved, [])
  assert.equal(await now().history.retrySave?.(), true)
  assert.equal(await now().history.select(id), false)
  assert.equal(store.chats.has(id), false)
})

test('the open chat deleted elsewhere: no retry brings it back, its next change saves it, as before', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { now, say, later } = await mount(t, store)
  const id = now().agent.sessionId
  await say('first job', 'First.')
  store.failSave = full()
  await say('second job', 'Second.')
  store.chats.delete(id)
  store.failSave = undefined
  await later()
  assert.equal(store.chats.has(id), false)
  assert.deepEqual(now().history.unsaved, [])
  assert.equal(now().agent.messages.length, 4, 'still on screen')
  await say('third job', 'Third.')
  assert.equal(store.contents(id)?.length, 6)
})

test('a chat that was never saved is written when there is room', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, say, later } = await mount(t, store)
  const id = now().agent.sessionId
  store.failSave = full()
  await say('first job', 'First.')
  now().history.newChat()
  await a.settle(() => now().agent.sessionId !== id, 'a new chat')
  store.failSave = undefined
  await later()
  assert.deepEqual(store.contents(id), ['first job', 'First.'])
})

test('ChatHistoryStore: the check and the write of a held chat are one transaction', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new ChatHistoryStore({ dbName: 'unsaved-gone' })
  const put = store.putMerged.bind(store)
  let refuse = false
  let merges = 0
  store.putMerged = (id, merge) => {
    if (refuse) return Promise.reject(full())
    merges += 1
    return put(id, merge)
  }
  let reads = 0
  const get = store.get.bind(store)
  store.get = (id) => {
    reads += 1
    return get(id)
  }
  const a = renderHook(() => {
    const agent = useFakeAgent()
    return { agent, history: useChatHistory(agent, { store }) }
  })
  t.after(() => a.unmount())
  const now = () => a.result.current
  await a.settle(() => !now().history.loading, 'ready')
  const id = now().agent.sessionId
  now().agent.dispatch(turnOf('first job', 'First.'))
  await a.settle(() => now().history.chats.length === 1, 'saved')
  refuse = true
  now().agent.dispatch(turnOf('second job', 'Second.'))
  await a.settle(() => now().history.unsaved?.length === 1, 'held')
  now().history.newChat()
  await a.settle(() => now().agent.sessionId !== id, 'a new chat')
  await store.delete(id)
  refuse = false
  reads = 0
  merges = 0
  t.mock.timers.tick(5000)
  await a.settle(() => now().history.unsaved?.length === 0, 'dropped')
  assert.equal(merges, 1, 'asked inside the write')
  assert.equal(reads, 0, 'not by a read before it')
  assert.equal(await get(id), undefined)
})

/** Another tab's notice about the chats of `dbName`. */
const otherTab = (t: TestContext, dbName: string) => {
  const channel = new BroadcastChannel(`@dudko.dev/agent-web/storage:${dbName}`)
  t.after(() => channel.close())
  return (op: 'put' | 'delete' | 'clear', key?: string) =>
    channel.postMessage({ v: 1, t: 'change', from: 'otherTab1', kind: 'chats', op, key })
}

const turns = async (n = 30) => {
  for (let i = 0; i < n; i += 1) await new Promise((resolve) => setImmediate(resolve))
}

class TabbedStore extends FailingStore {
  override readonly dbName: string
  constructor(dbName: string) {
    super()
    this.dbName = dbName
  }
}

test('another tab’s delete drops the held chat at once, also with no view of the store left', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new TabbedStore('unsaved-notice')
  const { a, id } = await leftUnsaved(t, store)
  const seen: number[] = []
  t.after(watchUnsavedChats(store, (unsaved) => seen.push(unsaved.length)))
  a.unmount()
  await turns()
  otherTab(t, 'unsaved-notice')('delete', id)
  for (let i = 0; i < 50 && seen.at(-1) !== 0; i += 1) await turns()
  assert.deepEqual(seen, [1, 0])
})

test('“clear all” in another tab drops what had been saved, not a chat that never was', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new TabbedStore('unsaved-clear')
  const { a, now, say, id } = await leftUnsaved(t, store)
  const fresh = now().agent.sessionId
  await say('new job', 'New.')
  await a.settle(() => now().history.unsaved?.length === 2, 'both held')
  await turns()
  otherTab(t, 'unsaved-clear')('clear')
  await a.settle(() => now().history.unsaved?.length === 1, 'one dropped')
  assert.equal(now().history.unsaved?.[0]?.chatId, fresh)
  assert.notEqual(fresh, id)
})

test('a save that fails after the store was changed is held for its own store', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const one = new FailingStore()
  const two = new FailingStore()
  let reject!: (error: unknown) => void
  const save = one.save.bind(one)
  one.save = () => {
    one.saves += 1
    return new Promise((_, no) => (reject = no))
  }
  const a = renderHook(
    (props: { store: ChatRecordStore }) => {
      const agent = useFakeAgent()
      return { agent, history: useChatHistory(agent, { store: props.store }) }
    },
    { store: one as ChatRecordStore },
  )
  t.after(() => a.unmount())
  const now = () => a.result.current
  await a.settle(() => !now().history.loading, 'ready')
  const id = now().agent.sessionId
  now().agent.dispatch(turnOf('job on one', 'Answer.'))
  await a.settle(() => one.saves > 0, 'the save under way')
  await a.commit({ store: two })
  await a.settle()
  reject(full())
  await a.settle()
  await a.settle()
  assert.deepEqual(now().history.unsaved, [], 'nothing is said of the other store')
  const held: string[] = []
  t.after(watchUnsavedChats(one, (unsaved) => held.push(...unsaved.map((c) => c.chatId))))
  assert.deepEqual(held, [id])
  // No timer of this view writes it into the other store.
  const before = two.saves
  t.mock.timers.tick(5000)
  await a.settle()
  assert.equal(two.saves, before)
  one.save = save
})

test('mounted, a chat held but not shown is tried once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const first = await leftUnsaved(t, store)
  first.a.unmount()
  await turns()
  store.failSave = undefined
  const second = await mount(t, store, { resumeLatest: false })
  await second.a.settle(() => second.now().history.unsaved?.length === 0, 'saved')
  assert.deepEqual(store.contents(first.id), ['first job', 'First.', 'second job', 'Second.'])
  assert.notEqual(second.now().agent.sessionId, first.id)
})

test('a view left during a save: a late failure is held, nothing is written later, the next view has it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const first = await mount(t, store)
  const id = first.now().agent.sessionId
  let reject!: (error: unknown) => void
  const save = store.save.bind(store)
  store.save = () => {
    store.saves += 1
    return new Promise((_, no) => (reject = no))
  }
  first.now().agent.dispatch(turnOf('job', 'Answer.'))
  await first.a.settle(() => store.saves === 1, 'the save under way')
  first.a.unmount()
  reject(full())
  await turns()
  store.save = save
  t.mock.timers.tick(5000)
  await turns()
  assert.equal(store.saves, 1, 'no write by the view that was left')

  const second = await mount(t, store)
  await second.a.settle(() => second.now().agent.messages.length === 2, 'the chat shown')
  await second.a.settle(() => store.chats.has(id), 'saved')
  await second.a.settle()
  assert.equal(second.now().agent.sessionId, id)
  assert.deepEqual(store.contents(id), ['job', 'Answer.'])
  assert.deepEqual(second.now().history.unsaved, [])
})

test('a view left during a save that works: the next view waits for it and shows it once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const first = await mount(t, store)
  const id = first.now().agent.sessionId
  let go!: () => void
  const save = store.save.bind(store)
  store.save = async (view, base) => {
    await new Promise<void>((resolve) => (go = resolve))
    return save(view, base)
  }
  first.now().agent.dispatch(turnOf('job', 'Answer.'))
  await first.a.settle(() => Boolean(go), 'the save under way')
  first.a.unmount()

  let second: Awaited<ReturnType<typeof mount>> | undefined
  const mounting = mount(t, store).then((view) => (second = view))
  await turns()
  assert.equal(second, undefined, 'it waits for the write under way')
  store.save = save
  go()
  await mounting
  await second!.a.settle(() => second!.now().agent.messages.length === 2, 'the chat shown')
  assert.equal(second!.now().agent.sessionId, id)
  assert.deepEqual(store.contents(id), ['job', 'Answer.'])
})

test('two views of one store hold the same and write a held chat one at a time', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const one = await leftUnsaved(t, store)
  const two = await mount(t, store)
  await two.a.settle(() => two.now().history.unsaved?.length === 1, 'the second has it')
  assert.equal(two.now().history.unsaved?.[0]?.chatId, one.id)
  await turns()
  const save = store.save.bind(store)
  let writing = 0
  let most = 0
  store.failSave = undefined
  store.save = async (view, base) => {
    writing += 1
    most = Math.max(most, writing)
    await turns(3)
    writing -= 1
    return save(view, base)
  }
  const both = Promise.all([one.now().history.retrySave?.(), two.now().history.retrySave?.()])
  await one.a.settle()
  await two.a.settle()
  await both
  assert.equal(most, 1)
  await one.a.settle(() => one.now().history.unsaved?.length === 0, 'the first cleared')
  await two.a.settle(() => two.now().history.unsaved?.length === 0, 'and the second')
  assert.deepEqual(store.contents(one.id), ['first job', 'First.', 'second job', 'Second.'])
})

test('under StrictMode (mounted twice) a failure is held once and tried once by itself', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const a = renderHook(
    () => {
      const agent = useFakeAgent()
      return { agent, history: useChatHistory(agent, { store }) }
    },
    undefined,
    { strict: true },
  )
  t.after(() => a.unmount())
  const now = () => a.result.current
  await a.settle(() => !now().history.loading, 'ready')
  const id = now().agent.sessionId
  store.failSave = full()
  now().agent.dispatch(turnOf('job', 'Answer.'))
  await a.settle(() => now().history.unsaved?.length === 1, 'held')
  await a.settle()
  const saves = store.saves
  t.mock.timers.tick(5000)
  await a.settle(() => store.saves > saves, 'the try by itself')
  await a.settle()
  t.mock.timers.tick(60_000)
  await a.settle()
  assert.equal(store.saves, saves + 1)
  store.failSave = undefined
  const trying = now().history.retrySave!()
  await a.settle()
  assert.equal(await trying, true)
  assert.deepEqual(store.contents(id), ['job', 'Answer.'])
})

test('a delete does not wait for a save that never ends; what a store of yours writes late is listed', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, say } = await mount(t, store)
  const id = now().agent.sessionId
  await say('first job', 'First.')
  let go!: () => void
  const save = store.save.bind(store)
  store.save = async (view, base) => {
    store.saves += 1
    await new Promise<void>((resolve) => (go = resolve))
    return save(view, base)
  }
  now().agent.dispatch(turnOf('second job', 'Second.'))
  await a.settle(() => Boolean(go), 'the save that hangs')
  let deleted = false
  const removing = now()
    .history.remove(id)
    .then(() => (deleted = true))
  await turns()
  assert.equal(deleted, false, 'the write under way is given a while')
  t.mock.timers.tick(4000)
  await removing
  assert.equal(store.chats.has(id), false)
  store.save = save
  go()
  await turns()
  await a.settle()
  // Nothing but the person's own delete deletes: the chat is back, listed, and can go again.
  assert.equal(store.chats.has(id), true)
  assert.deepEqual(
    now().history.chats.map((c) => c.id),
    [id],
  )
  assert.deepEqual(now().history.unsaved, [])
  await now().history.remove(id)
  assert.equal(store.chats.has(id), false)
})

test('a save that fails after its chat was deleted is not held: nothing to write back', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, say, later } = await mount(t, store)
  const id = now().agent.sessionId
  await say('first job', 'First.')
  let reject!: (error: unknown) => void
  const save = store.save.bind(store)
  store.save = () => {
    store.saves += 1
    return new Promise((_, no) => (reject = no))
  }
  const before = store.saves
  now().agent.dispatch(turnOf('second job', 'Second.'))
  await a.settle(() => store.saves > before, 'the save that hangs')
  const removing = now().history.remove(id)
  await turns()
  t.mock.timers.tick(4000)
  await removing
  reject(full())
  await turns()
  await a.settle()
  assert.deepEqual(now().history.unsaved, [])
  store.save = save
  await later()
  assert.equal(store.chats.has(id), false)
})

test('a delete that fails takes nothing from a save still under way', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, say } = await mount(t, store)
  const id = now().agent.sessionId
  await say('first job', 'First.')
  let reject!: (error: unknown) => void
  const save = store.save.bind(store)
  let first = true
  store.save = (view, base) => {
    if (!first) return save(view, base)
    first = false
    store.saves += 1
    return new Promise((_, no) => (reject = no))
  }
  const before = store.saves
  now().agent.dispatch(turnOf('second job', 'Second.'))
  await a.settle(() => store.saves > before, 'the save that hangs')
  store.failDelete = new Error('no')
  const removing = now().history.remove(id)
  await turns()
  t.mock.timers.tick(4000)
  await removing
  reject(full())
  await turns()
  await a.settle(() => store.contents(id)?.length === 4, 'saved after all')
  assert.deepEqual(now().history.unsaved, [])
})

/** The next `save` of `store` waits for what is returned; later ones go through. */
const slowOnce = (store: FailingStore) => {
  const save = store.save.bind(store)
  let land!: () => void
  const landed = new Promise<void>((resolve) => (land = resolve))
  let taken = false
  store.save = async (view, base) => {
    if (taken) return save(view, base)
    taken = true
    store.saves += 1
    await landed
    return save(view, base)
  }
  return { land: () => land(), started: () => taken }
}

/** A promise, and what settles it. */
const gate = () => {
  let open!: () => void
  const opened = new Promise<void>((resolve) => (open = resolve))
  return { open, opened }
}

/** A chat of one saved turn whose second turn is being saved, slowly. */
const saving = async (t: TestContext) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const view = await mount(t, store)
  const id = view.now().agent.sessionId
  await view.say('first job', 'First.')
  const slow = slowOnce(store)
  view.now().agent.dispatch(turnOf('second job', 'Second.'))
  await view.a.settle(slow.started, 'a save under way')
  return { ...view, store, id, slow }
}

/** Deleted while that save is under way: the delete waits its while and goes first. */
const deletedFirst = async (t: TestContext) => {
  const view = await saving(t)
  const removing = view.now().history.remove(view.id)
  await turns()
  t.mock.timers.tick(4000)
  await removing
  assert.equal(view.store.chats.has(view.id), false)
  return view
}

const stored = (id: string, words: string[]): ChatRecord => ({
  id,
  title: words[0]!,
  createdAt: 1,
  updatedAt: Date.now() + 10_000,
  messages: words.map((content, i) => ({
    id: `x${i}`,
    role: i % 2 ? 'assistant' : 'user',
    content,
    createdAt: i,
  })) as ChatRecord['messages'],
})

test('a chat restored over a deleted one is not taken away by a write that lands late', async (t) => {
  const { a, store, id, slow } = await deletedFirst(t)
  store.chats.set(id, stored(id, ['restored A', 'restored B']))
  forgetUnsavedChats(store)
  slow.land()
  await turns()
  await a.settle()
  assert.deepEqual(store.contents(id)?.slice(0, 2), ['restored A', 'restored B'])
})

test('nor is what another tab saved under the id after the delete', async (t) => {
  const { a, store, id, slow } = await deletedFirst(t)
  store.chats.set(id, stored(id, ['tab B kept going', 'B.']))
  slow.land()
  await turns()
  await a.settle()
  assert.deepEqual(store.contents(id)?.slice(0, 2), ['tab B kept going', 'B.'])
})

test('a turn that settles while its chat is being deleted is not written', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, say } = await mount(t, store)
  const id = now().agent.sessionId
  await say('first job', 'First.')
  const asked = gate()
  const del = store.delete.bind(store)
  store.delete = async (chat) => {
    await asked.opened
    return del(chat)
  }
  const before = store.saves
  const removing = now().history.remove(id)
  await turns()
  now().agent.dispatch(turnOf('second job', 'Second.'))
  await a.settle()
  await turns()
  assert.equal(store.saves, before, 'not written before the delete is over')
  asked.open()
  await removing
  await turns()
  await a.settle()
  assert.equal(store.saves, before)
  assert.equal(store.chats.has(id), false)
})

test('a delete that does not end stops the chat being saved only for a while', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, say } = await mount(t, store)
  const id = now().agent.sessionId
  await say('first job', 'First.')
  store.delete = () => new Promise(() => {})
  void now().history.remove(id)
  await turns()
  now().agent.dispatch(turnOf('second job', 'Second.'))
  await a.settle()
  await turns()
  assert.equal(store.contents(id)?.length, 2)
  t.mock.timers.tick(4000)
  await say('third job', 'Third.')
  assert.equal(store.contents(id)?.length, 6)
})

test('a delete that fails takes nothing: a save that lands beside it stays', async (t) => {
  const { a, now, store, id, slow } = await saving(t)
  const asked = gate()
  let deletes = 0
  const del = store.delete.bind(store)
  store.delete = async (chat) => {
    if ((deletes += 1) > 1) return del(chat)
    await asked.opened
    throw full()
  }
  const removing = now().history.remove(id)
  await turns()
  t.mock.timers.tick(4000)
  await a.settle(() => deletes === 1, 'the delete asked')
  slow.land()
  await turns()
  asked.open()
  await removing
  await turns()
  await a.settle()
  assert.equal(now().history.notDeleted?.chatId, id)
  assert.deepEqual(store.contents(id), ['first job', 'First.', 'second job', 'Second.'])
})

test('a save given up before a delete of its chat failed stays held, also for a chat left behind', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, say } = await mount(t, store)
  const id = now().agent.sessionId
  await say('first job', 'First.')
  let reject!: (error: unknown) => void
  const save = store.save.bind(store)
  let first = true
  store.save = (view, base) => {
    if (!first) return save(view, base)
    first = false
    store.saves += 1
    return new Promise((_, no) => (reject = no))
  }
  const before = store.saves
  now().agent.dispatch(turnOf('second job', 'Second.'))
  await a.settle(() => store.saves > before, 'the save that hangs')
  now().history.newChat()
  await a.settle(() => now().agent.sessionId !== id, 'a new chat')
  store.failDelete = new Error('no')
  // The try that follows the failed delete finds no room.
  store.failSave = full()
  const removing = now().history.remove(id)
  await turns()
  // The write is given up, and the delete waits for it no longer.
  t.mock.timers.tick(4000)
  await removing
  reject(new Error('long ago'))
  await turns()
  await a.settle()
  const [held] = now().history.unsaved ?? []
  assert.equal(held?.messages.length, 4)
  assert.equal(saveFailureReason(held?.error), 'full')
})

test('a write that fails after another tab deleted the chat is not held again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new TabbedStore('unsaved-late-notice')
  const { a, now, id } = await leftUnsaved(t, store)
  store.failSave = undefined
  let reject!: (error: unknown) => void
  let asked = false
  store.save = () => {
    asked = true
    return new Promise((_, no) => (reject = no))
  }
  const trying = now().history.retrySave!()
  await a.settle(() => asked, 'the retry writes')
  otherTab(t, 'unsaved-late-notice')('delete', id)
  await a.settle(() => now().history.unsaved?.length === 0, 'dropped')
  reject(full())
  await trying
  await turns()
  await a.settle()
  assert.deepEqual(now().history.unsaved, [])
})

test('a save that was still queued when a delete failed is made after it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, say } = await mount(t, store)
  const id = now().agent.sessionId
  await say('first job', 'First.')
  // The hook's own queue is busy with another chat being opened.
  const slow = gate()
  const get = store.get.bind(store)
  store.get = async (chat) => {
    if (chat === 'other') await slow.opened
    return get(chat)
  }
  const selecting = now().history.select('other')
  await turns()
  now().agent.dispatch(turnOf('second job', 'Second.'))
  await a.settle()
  const asked = gate()
  let deletes = 0
  store.delete = async () => {
    deletes += 1
    await asked.opened
    throw full()
  }
  const removing = now().history.remove(id)
  await a.settle(() => deletes === 1, 'the delete asked')
  slow.open()
  await selecting
  await turns()
  asked.open()
  await removing
  await turns()
  await a.settle()
  assert.deepEqual(store.contents(id), ['first job', 'First.', 'second job', 'Second.'])
})

test('a held chat that is not open is tried again after a delete of it failed', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, id } = await leftUnsaved(t, store)
  store.failSave = undefined
  store.failDelete = full()
  await now().history.remove(id)
  await turns()
  await a.settle(() => now().history.unsaved?.length === 0, 'written')
  assert.equal(store.contents(id)?.length, 4)
})

test('ChatHistoryStore is asked inside the write’s transaction: dropped before it runs, not written', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new ChatHistoryStore({ dbName: 'unsaved-in-tx' })
  const { a, now } = await mount(t, store)
  const id = now().agent.sessionId
  now().agent.dispatch(turnOf('first job', 'First.'))
  for (let i = 0; i < 50 && !(await store.get(id)); i += 1) await a.settle()
  const put = store.putMerged.bind(store)
  let asked = false
  store.putMerged = (chat, merge) => {
    const written = put(chat, merge)
    asked = true
    // The transaction is not made yet: what this window replaces is replaced first.
    forgetUnsavedChats(store)
    return written
  }
  now().agent.dispatch(turnOf('second job', 'Second.'))
  await a.settle(() => asked, 'the write asked')
  for (let i = 0; i < 5; i += 1) await turns()
  await a.settle()
  assert.equal((await store.get(id))?.messages.length, 2)
  assert.deepEqual(now().history.unsaved, [])
})

test('a chat saved again by another tab is no longer taken for deleted', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new TabbedStore('unsaved-put')
  const { a, now, id } = await leftUnsaved(t, store)
  store.failSave = undefined
  const read = gate()
  const get = store.get.bind(store)
  let reading = false
  store.get = async (chat) => {
    reading = true
    await read.opened
    return get(chat)
  }
  const trying = now().history.retrySave!()
  await a.settle(() => reading, 'the retry reads the record')
  const notice = otherTab(t, 'unsaved-put')
  notice('delete', id)
  await a.settle(() => now().history.unsaved?.length === 0, 'dropped')
  notice('put', id)
  for (let i = 0; i < 5; i += 1) await turns()
  read.open()
  await a.settle(() => store.contents(id)?.length === 4, 'the retry under way is made')
  await trying
})

test('a write that never ends does not keep another chat from being opened', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, say } = await mount(t, store)
  const first = now().agent.sessionId
  await say('first job', 'First.')
  now().history.newChat()
  await a.settle(() => now().agent.sessionId !== first, 'a new chat')
  store.save = () => {
    store.saves += 1
    return new Promise(() => {})
  }
  await say('second job', 'Second.')
  let selected = false
  void now()
    .history.select(first)
    .then(() => (selected = true))
  await turns()
  t.mock.timers.tick(4000)
  await a.settle(() => selected, 'the other chat opened')
  assert.equal(now().agent.sessionId, first)
})

test('nor does it when its chat is opened again, with nothing new on screen', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, say } = await mount(t, store)
  const first = now().agent.sessionId
  await say('first job', 'First.')
  const slow = slowOnce(store)
  now().agent.dispatch(turnOf('second job', 'Second.'))
  await a.settle(slow.started, 'a save under way')
  now().history.newChat()
  await a.settle(() => now().agent.sessionId !== first, 'a new chat')
  const other = now().agent.sessionId
  // Opened again while its write is still under way: the stored copy shows.
  const open = async (id: string) => {
    let done = false
    void now()
      .history.select(id)
      .then(() => (done = true))
    for (let i = 0; i < 3 && !done; i += 1) {
      await turns()
      t.mock.timers.tick(4000)
      await a.settle()
    }
    await a.settle(() => done, 'opened')
  }
  await open(first)
  assert.equal(now().agent.sessionId, first)
  await turns()
  t.mock.timers.tick(4000)
  await a.settle()
  await open(other)
})

test('words no write takes keep the screen only until the write is given up, and are held', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, say } = await mount(t, store)
  const first = now().agent.sessionId
  await say('first job', 'First.')
  now().history.newChat()
  await a.settle(() => now().agent.sessionId !== first, 'a new chat')
  const id = now().agent.sessionId
  // No save answers until `land`.
  const save = store.save.bind(store)
  const answers = gate()
  let asked = 0
  store.save = async (view, base) => {
    asked += 1
    await answers.opened
    return save(view, base)
  }
  now().agent.dispatch(turnOf('second job', 'Second.'))
  await a.settle(() => asked === 1, 'a save under way')
  now().agent.dispatch(turnOf('third job', 'Third.'))
  await a.settle()
  let selected = false
  void now()
    .history.select(first)
    .then(() => (selected = true))
  await turns()
  await a.settle()
  assert.equal(selected, false)
  for (let i = 0; i < 4; i += 1) {
    await turns()
    t.mock.timers.tick(4000)
    await a.settle()
  }
  await a.settle(() => selected, 'the other chat opened')
  assert.deepEqual(
    now().history.unsaved?.map((c) => [c.chatId, c.messages.length]),
    [[id, 4]],
  )
  answers.open()
  await a.settle(() => now().history.unsaved?.length === 0, 'written once the store answers')
  await turns()
  await a.settle()
  assert.deepEqual(store.contents(id), ['second job', 'Second.', 'third job', 'Third.'])
})

test('a new chat keeps the question of the one still being answered', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  // A store without drafts: nothing is written while the answer is.
  const store = new FailingStore()
  const { a, now } = await mount(t, store)
  const id = now().agent.sessionId
  now().agent.dispatch(turnOf('a long job', 'Half').slice(0, 3))
  await a.settle(() => now().agent.messages.length === 2, 'the run under way')
  await turns()
  assert.equal(store.saves, 0)
  now().history.newChat()
  await a.settle(() => store.chats.has(id), 'the question saved')
  assert.deepEqual(store.contents(id), ['a long job'])
})

test('a failed save stays with its store: the open chat goes to another on its next change', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const one = new FailingStore()
  const two = new FailingStore()
  one.failSave = full()
  const a = renderHook(
    (props: { store: ChatRecordStore }) => {
      const agent = useFakeAgent()
      return { agent, history: useChatHistory(agent, { store: props.store }) }
    },
    { store: one as ChatRecordStore },
  )
  t.after(() => a.unmount())
  const now = () => a.result.current
  await a.settle(() => !now().history.loading, 'ready')
  const id = now().agent.sessionId
  now().agent.dispatch(turnOf('job on one', 'Answer.'))
  await a.settle(() => now().history.unsaved?.length === 1, 'held by one')
  await a.commit({ store: two })
  await a.settle(() => !now().history.loading, 'ready on two')
  await turns()
  await a.settle()
  assert.equal(two.saves, 0)
  now().agent.dispatch(turnOf('next job', 'Next.'))
  await a.settle(() => two.chats.has(id), 'saved by its next change')
  assert.equal(two.contents(id)?.length, 4)
})

test('what forgetUnsavedChats dropped is given back when nothing was replaced', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, id } = await leftUnsaved(t, store)
  const back = forgetUnsavedChats(store)
  await a.settle()
  assert.deepEqual(now().history.unsaved, [])
  back()
  await a.settle(() => now().history.unsaved?.length === 1, 'held again')
  store.failSave = undefined
  const trying = now().history.retrySave!()
  await a.settle()
  assert.equal(await trying, true)
  assert.equal(store.contents(id)?.length, 4)
})

test('a write under way when the chats were dropped is made after all once they are given back', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, id } = await leftUnsaved(t, store)
  store.failSave = undefined
  const read = gate()
  const get = store.get.bind(store)
  let reading = false
  store.get = async (chat) => {
    reading = true
    await read.opened
    return get(chat)
  }
  const trying = now().history.retrySave!()
  await a.settle(() => reading, 'the retry reads the record')
  const back = forgetUnsavedChats(store)
  back()
  read.open()
  await a.settle(() => store.contents(id)?.length === 4, 'written')
  await trying
})

test('a chat that failed again meanwhile is not replaced by what is given back', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, say } = await mount(t, store)
  await say('first job', 'First.')
  store.failSave = full()
  await say('second job', 'Second.')
  const back = forgetUnsavedChats(store)
  await say('third job', 'Third.')
  back()
  await a.settle()
  assert.equal(now().history.unsaved?.[0]?.messages.length, 6)
})

test('a held chat whose words another tab’s run replaced on screen is written as held', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, say, later } = await mount(t, store)
  const id = now().agent.sessionId
  await say('first job', 'First.')
  store.failSave = full()
  await say('second job', 'Second.')
  store.failSave = undefined
  now().agent.dispatch([
    { type: 'load', messages: now().agent.messages.map((m) => ({ ...m, remote: true })) },
    { type: 'remote', remote: { running: true, runId: 'r-other' } },
  ])
  await a.settle()
  await later()
  await a.settle(() => store.contents(id)?.length === 4, 'the held copy written')
  assert.deepEqual(now().history.unsaved, [])
})

test('a late write of a chat opened anew as held adds nothing twice', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, say } = await mount(t, store)
  const id = now().agent.sessionId
  await say('first job', 'First.')
  store.failSave = full()
  await say('second job', 'Second.')
  store.failSave = undefined
  const slow = slowOnce(store)
  now().agent.dispatch(turnOf('third job', 'Third.'))
  await a.settle(slow.started, 'a save under way')
  now().history.newChat()
  await a.settle(() => now().agent.sessionId !== id, 'a new chat')
  void now().history.select(id)
  // The queue's limit, then the one of the retry `select` asks for.
  for (let i = 0; i < 2; i += 1) {
    await turns()
    t.mock.timers.tick(4000)
    await a.settle()
  }
  await a.settle(() => now().agent.sessionId === id, 'opened as held')
  // What the given-up write had is held, so it is what opens.
  assert.equal(now().agent.messages.length, 6)
  slow.land()
  await turns()
  await a.settle()
  await say('fourth job', 'Fourth.')
  assert.deepEqual(
    store.contents(id)?.filter((c) => c.endsWith('job')),
    ['first job', 'second job', 'third job', 'fourth job'],
  )
})

test('a late write that merged another tab’s turn does not show over words added since', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, say } = await mount(t, store)
  const id = now().agent.sessionId
  await say('first job', 'First.')
  const mine = store.chats.get(id)!
  store.chats.set(id, {
    ...mine,
    updatedAt: Date.now() + 10_000,
    messages: [...mine.messages, ...stored(id, ['tab B job', 'B.']).messages],
  })
  const slow = slowOnce(store)
  now().agent.dispatch(turnOf('second job', 'Second.'))
  await a.settle(slow.started, 'a save under way')
  now().history.newChat()
  await a.settle(() => now().agent.sessionId !== id, 'a new chat')
  void now().history.select(id)
  for (let i = 0; i < 2; i += 1) {
    await turns()
    t.mock.timers.tick(4000)
    await a.settle()
  }
  await a.settle(() => now().agent.sessionId === id, 'opened as stored')
  now().agent.dispatch(turnOf('third job', 'Third.'))
  await a.settle()
  slow.land()
  await turns()
  await a.settle(
    () => store.contents(id)?.filter((c) => c.endsWith('job')).length === 4,
    'every turn stored',
  )
  assert.ok(now().agent.messages.some((m) => m.content === 'third job'))
})

test('a late write does not take the base of the chat opened meanwhile', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, say } = await mount(t, store)
  const first = now().agent.sessionId
  const slow = slowOnce(store)
  now().agent.dispatch(turnOf('first job', 'First.'))
  await a.settle(slow.started, 'a save under way')
  now().history.newChat()
  await a.settle(() => now().agent.sessionId !== first, 'a new chat')
  const second = now().agent.sessionId
  await turns()
  t.mock.timers.tick(4000)
  await say('second job', 'Second.')
  slow.land()
  await turns()
  await a.settle(() => store.chats.has(first), 'the late write')
  await say('third job', 'Third.')
  assert.deepEqual(store.contents(second), ['second job', 'Second.', 'third job', 'Third.'])
})

test('a late write of a chat never saved before, opened anew as held, drops and doubles nothing', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, say } = await mount(t, store)
  const id = now().agent.sessionId
  store.failSave = full()
  await say('first job', 'First.')
  store.failSave = undefined
  const slow = slowOnce(store)
  now().agent.dispatch(turnOf('second job', 'Second.'))
  await a.settle(slow.started, 'a save under way')
  now().history.newChat()
  await a.settle(() => now().agent.sessionId !== id, 'a new chat')
  void now().history.select(id)
  for (let i = 0; i < 2; i += 1) {
    await turns()
    t.mock.timers.tick(4000)
    await a.settle()
  }
  await a.settle(() => now().agent.sessionId === id, 'opened as held')
  assert.equal(now().agent.messages.length, 4)
  slow.land()
  await turns()
  await a.settle()
  await say('third job', 'Third.')
  assert.deepEqual(
    store.contents(id)?.filter((c) => c.endsWith('job')),
    ['first job', 'second job', 'third job'],
  )
})

test('a turn added while a held chat was still being written is added once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, id } = await leftUnsaved(t, store)
  store.failSave = undefined
  const slow = slowOnce(store)
  void now().history.retrySave!()
  await a.settle(slow.started, 'the retry under way')
  void now().history.select(id)
  // The queue's limit, then the one of the retry `select` asks for.
  for (let i = 0; i < 2; i += 1) {
    await turns()
    t.mock.timers.tick(4000)
    await a.settle()
  }
  await a.settle(() => now().agent.sessionId === id, 'opened as held')
  now().agent.dispatch(turnOf('third job', 'Third.'))
  await a.settle()
  slow.land()
  await turns()
  await a.settle(() => store.contents(id)?.length === 6, 'all three turns')
  assert.deepEqual(
    store.contents(id)?.filter((c) => c.endsWith('job')),
    ['first job', 'second job', 'third job'],
  )
})

test('what was dropped before a later drop is not given back over it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now } = await leftUnsaved(t, store)
  const back = forgetUnsavedChats(store)
  forgetUnsavedChats(store)
  back()
  await turns()
  await a.settle()
  assert.deepEqual(now().history.unsaved, [])
})

test('forgetUnsavedChats: what was held is not written, and what fails late is not held', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, later } = await leftUnsaved(t, store)
  let reject!: (error: unknown) => void
  const save = store.save.bind(store)
  store.save = () => {
    store.saves += 1
    return new Promise((_, no) => (reject = no))
  }
  const trying = now().history.retrySave!()
  await turns()
  forgetUnsavedChats(store)
  reject(full())
  await trying
  await a.settle()
  assert.deepEqual(now().history.unsaved, [])
  store.save = save
  store.failSave = undefined
  const saves = store.saves
  await later()
  assert.equal(store.saves, saves)
})

test('Try again says whether everything is saved now, also when the write never ends', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, say } = await mount(t, store)
  store.failSave = full()
  await say('first job', 'First.')
  assert.equal(await now().history.retrySave?.(), false)
  const save = store.save.bind(store)
  let go!: () => void
  store.save = async (view, base) => {
    await new Promise<void>((resolve) => (go = resolve))
    return save(view, base)
  }
  const trying = now().history.retrySave!()
  await turns()
  t.mock.timers.tick(4000)
  assert.equal(await trying, false)
  store.failSave = undefined
  store.save = save
  go()
  await a.settle(() => now().history.unsaved?.length === 0, 'saved')
  assert.equal(await now().history.retrySave?.(), true)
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
        retrySave: async () => true,
        ...state,
      } as unknown as UseChatHistoryReturn,
      ...props,
    }),
  )
const held = (chatId: string, error: unknown) => ({ chatId, title: 'Trip', messages: [], error })

test('the panel says why, for the open chat and for one left behind', () => {
  assert.doesNotMatch(panel({ unsaved: [] }), /awr-unsaved/)
  const open = panel({ unsaved: [held('a', full())] })
  assert.match(open, /data-reason="full"/)
  assert.match(open, /role="alert"/)
  assert.match(open, /The storage is full/)
  assert.match(open, />Copy chat<.*>Try again</)
  assert.match(open, /role="status"><\/p>/, 'nothing said before a press')
  assert.doesNotMatch(open, />Open<|>Reload<|Reloading the page/)
  const outdated = panel({ unsaved: [held('a', new DOMException('old', 'VersionError'))] })
  assert.match(outdated, /This page is out of date/)
  assert.match(outdated, />Copy chat<.*>Reload</)
  assert.doesNotMatch(outdated, />Try again<|Reloading the page/)
  const elsewhere = panel({ unsaved: [held('b', new Error('x'))] })
  assert.match(elsewhere, /“Trip” has changes that weren’t saved\./)
  assert.match(elsewhere, />Open<.*>Copy chat<.*>Try again</)
  assert.doesNotMatch(elsewhere, /Reloading the page/)
  // Left, on a page that is out of date: a reload loses it, and the copy is offered first.
  const left = panel({ unsaved: [held('b', new DOMException('old', 'VersionError'))] })
  assert.match(left, /Reloading the page loses them/)
  assert.match(left, />Open<.*>Copy chat<.*>Reload</)
  assert.match(
    panel({ notDeleted: { chatId: 'b', title: 'Trip', error: new Error('x') } }),
    /“Trip” could not be deleted\./,
  )
})

test('several held chats: how many, and each with its own copy and way back', () => {
  const two = panel({ unsaved: [held('b', full()), held('a', new Error('x'))] })
  assert.match(two, /data-reason="full"/)
  assert.match(two, /Chats with changes that weren’t saved: 2\./)
  assert.match(two, /The storage is full\./)
  assert.equal(two.match(/>Copy chat</g)?.length, 2)
  // The open one has no way back to itself.
  assert.equal(two.match(/>Open</g)?.length, 1)
  assert.equal(two.match(/>Try again</g)?.length, 1)
  const stale = panel({
    unsaved: [held('b', full()), held('c', new DOMException('old', 'VersionError'))],
  })
  assert.match(stale, /data-reason="outdated"/)
  assert.match(stale, /Reloading the page loses them/)
  assert.match(stale, />Reload</)
  assert.doesNotMatch(stale, />Try again</)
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

// ── A write that was overtaken is not lost ──

/** A second turn being written, slowly, and a third asked for behind it: not checked yet. */
const queued = async (t: TestContext) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const view = await mount(t, store)
  const id = view.now().agent.sessionId
  await view.say('first job', 'First.')
  const slow = slowOnce(store)
  view.now().agent.dispatch(turnOf('second job', 'Second.'))
  await view.a.settle(slow.started, 'a save under way')
  view.now().agent.dispatch(turnOf('third job', 'Third.'))
  await view.a.settle()
  return { ...view, store, id, land: slow.land }
}

test('a write overtaken by a replacement that did not happen is made after all', async (t) => {
  const { a, now, store, id, land } = await queued(t)
  const back = forgetUnsavedChats(store)
  land()
  await turns()
  await a.settle()
  assert.equal(store.contents(id)?.length, 4, 'not written while the chats are being replaced')
  back()
  await a.settle(() => store.contents(id)?.length === 6, 'written')
  await a.settle(() => now().history.unsaved?.length === 0, 'nothing held')
})

test('a write overtaken by a replacement that did happen is not made, nor held', async (t) => {
  const { a, now, later, store, id, land } = await queued(t)
  forgetUnsavedChats(store)
  land()
  await turns()
  await later()
  assert.equal(store.contents(id)?.length, 4)
  assert.deepEqual(now().history.unsaved, [])
})

test('a chat deleted while the replacement ran is not brought back by giving it back', async (t) => {
  const { a, now, later, store, id, land } = await queued(t)
  const back = forgetUnsavedChats(store)
  land()
  await turns()
  await a.settle()
  await now().history.remove(id)
  back()
  await later()
  assert.equal(store.chats.has(id), false)
  assert.deepEqual(now().history.unsaved, [])
})

test('nor is what was held of it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, later, id } = await leftUnsaved(t, store)
  const back = forgetUnsavedChats(store)
  await now().history.remove(id)
  back()
  await later()
  await a.settle()
  assert.deepEqual(now().history.unsaved, [])
})

test('the same on ChatHistoryStore: given back, the overtaken turn is stored', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new ChatHistoryStore({ dbName: 'unsaved-given-back' })
  const a = renderHook(() => {
    const agent = useFakeAgent()
    const history = useChatHistory(agent, { store })
    return { agent, history }
  })
  t.after(() => a.unmount())
  await a.settle(() => !a.result.current.history.loading, 'the hook ready')
  const now = () => a.result.current
  const id = now().agent.sessionId
  now().agent.dispatch(turnOf('first job', 'First.'))
  await a.settle(() => now().history.chats.length === 1, 'saved')
  const write = gate()
  const putMerged = store.putMerged.bind(store)
  let waiting = false
  store.putMerged = async (chat, merge) => {
    waiting = true
    await write.opened
    return putMerged(chat, merge)
  }
  now().agent.dispatch(turnOf('second job', 'Second.'))
  await a.settle(() => waiting, 'the write asked')
  const back = forgetUnsavedChats(store)
  write.open()
  await turns()
  await a.settle()
  assert.equal((await store.get(id))?.messages.length, 2)
  back()
  for (let i = 0; i < 50 && (await store.get(id))?.messages.length !== 4; i += 1) await turns()
  assert.equal((await store.get(id))?.messages.length, 4)
  await a.settle(() => now().history.unsaved?.length === 0, 'nothing held')
})

/** A saved chat whose delete (a host's store) is under way until it is settled by hand. */
const deleting = async (t: TestContext) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const view = await mount(t, store)
  const id = view.now().agent.sessionId
  await view.say('first job', 'First.')
  let settle!: (deleted: boolean) => void
  store.delete = (chat) =>
    new Promise((resolve, reject) => {
      settle = (deleted) => {
        if (!deleted) return reject(new DOMException('no', 'AbortError'))
        store.chats.delete(chat)
        resolve()
      }
    })
  const removing = view.now().history.remove(id)
  await view.a.settle()
  return { ...view, store, id, removing, settle: (deleted: boolean) => settle(deleted) }
}

test('a turn that settles under a delete that never ends is written after its limit', async (t) => {
  const { a, now, store, id } = await deleting(t)
  now().agent.dispatch(turnOf('second job', 'Second.'))
  await turns()
  await a.settle()
  assert.equal(store.contents(id)?.length, 2, 'waits for the delete')
  t.mock.timers.tick(4000)
  await a.settle(() => store.contents(id)?.length === 4, 'written')
  assert.deepEqual(now().history.unsaved, [])
})

test('a turn that settles under a delete that fails is written, also with its chat left', async (t) => {
  const { a, now, store, id, removing, settle } = await deleting(t)
  now().agent.dispatch(turnOf('second job', 'Second.'))
  await turns()
  await a.settle()
  now().history.newChat()
  await a.settle(() => now().agent.sessionId !== id, 'left')
  settle(false)
  await removing
  await a.settle(() => store.contents(id)?.length === 4, 'written')
})

test('a turn that settles under a delete that succeeds is not written', async (t) => {
  const { a, now, later, store, id, removing, settle } = await deleting(t)
  now().agent.dispatch(turnOf('second job', 'Second.'))
  await turns()
  settle(true)
  await removing
  await later()
  await a.settle()
  assert.equal(store.chats.has(id), false)
  assert.deepEqual(now().history.unsaved, [])
})

test('a notice older than a delete does not undo it: only a record found after it does', async () => {
  const { UnsavedChats } = await import('../src/unsaved-chats.ts')
  const kept = new UnsavedChats(undefined)
  const before = kept.now()
  kept.deleting('a', 1000)(true)
  kept.restored('a')
  assert.equal(kept.stands('a', before), false)
  kept.found('a')
  assert.equal(kept.stands('a', before), true)
  // Found with no notice since a delete: still deleted (a write of before it landing late).
  kept.deleting('a', 1000)(true)
  kept.found('a')
  assert.equal(kept.stands('a', before), false)
  // A notice before the latest delete says nothing of after it.
  kept.restored('a')
  kept.deleting('a', 1000)(true)
  kept.found('a')
  assert.equal(kept.stands('a', before), false)
})

test('saveUnsavedChats: one more try with no chat screen; what fails again stays held', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, say } = await mount(t, store)
  const id = now().agent.sessionId
  await say('first job', 'First.')
  store.failSave = full()
  await say('second job', 'Second.')
  a.unmount()
  const left: number[] = []
  const off = watchUnsavedChats(store, (unsaved) => left.push(unsaved.length))
  t.after(off)

  assert.equal(await saveUnsavedChats(store), false)
  assert.deepEqual(store.contents(id), ['first job', 'First.'])
  assert.equal(left.at(-1), 1)

  store.failSave = undefined
  assert.equal(await saveUnsavedChats(store), true)
  assert.deepEqual(store.contents(id), ['first job', 'First.', 'second job', 'Second.'])
  assert.equal(left.at(-1), 0)
})

test('saveUnsavedChats: a saved chat that is gone meanwhile is not brought back', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, say } = await mount(t, store)
  const id = now().agent.sessionId
  await say('first job', 'First.')
  store.failSave = full()
  await say('second job', 'Second.')
  a.unmount()
  store.failSave = undefined
  store.chats.delete(id)
  assert.equal(await saveUnsavedChats(store), true)
  assert.equal(store.contents(id), undefined)
})

test('saveNow: true only once what the screen shows is in the store', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, say } = await mount(t, store)
  const id = now().agent.sessionId
  await say('first job', 'First.')
  const saves = store.saves
  assert.equal(await now().history.saveNow?.(), true)
  assert.equal(store.saves, saves, 'nothing to write again')

  store.failSave = full()
  await say('second job', 'Second.')
  assert.equal(await now().history.saveNow?.(), false, 'refused')
  store.failSave = undefined
  assert.equal(await now().history.saveNow?.(), true)
  assert.equal(store.contents(id)?.length, 4)

  now().agent.dispatch(turnOf('third job', 'Third.').slice(0, 3))
  await a.settle(() => now().agent.messages.length === 6, 'a run going on')
  assert.equal(await now().history.saveNow?.(), false, 'a turn still being written')
  now().agent.dispatch([{ type: 'status', status: 'ready' }])
  await a.settle()
  assert.equal(await now().history.saveNow?.(), true)
  assert.equal(store.contents(id)?.length, 6)
})

test('saveNow: a chat deleted elsewhere leaves nothing to wait for, and is not written back', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { a, now, say } = await mount(t, store)
  const id = now().agent.sessionId
  await say('first job', 'First.')
  store.failSave = full()
  await say('second job', 'Second.')
  store.chats.delete(id)
  store.failSave = undefined
  assert.equal(await now().history.saveNow?.(), true)
  await a.settle()
  assert.equal(await now().history.saveNow?.(), true)
  assert.equal(store.chats.has(id), false)
  assert.equal(now().agent.messages.length, 4, 'still on screen')
})

test('saveNow: saves what the screen shows, before the hook’s own save has had its turn', async (t) => {
  const store = new FailingStore()
  const { a, now } = await mount(t, store)
  const id = now().agent.sessionId
  now().agent.dispatch(turnOf('first job', 'First.'))
  await a.commit()
  assert.equal(store.saves, 0, 'the save effect has not run')
  assert.equal(await now().history.saveNow?.(), true)
  assert.deepEqual(store.contents(id), ['first job', 'First.'])
})

test('saveNow: tries the chats held back too, not only the one on screen', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = new FailingStore()
  const { now, id } = await leftUnsaved(t, store)
  assert.equal(await now().history.saveNow?.(), false, 'still refused')
  store.failSave = undefined
  assert.equal(await now().history.saveNow?.(), true)
  assert.equal(store.contents(id)?.length, 4)
})
