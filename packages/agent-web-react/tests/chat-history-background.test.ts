// `useChatHistory` over several chats answered at once (`backgroundRuns`): the ones not shown are
// saved and marked, a deleted one is stopped first and stays deleted, the list does not swap rows
// while they are written. Over the real `useAgent` and core with a scripted model.
// The harness first: it puts React's mock scheduler in place before React DOM loads.
import { renderHook, turn } from './helpers/render-hook.ts'
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { test, type TestContext } from 'node:test'
import { defineTool, MemoryStore } from '@dudko.dev/agent-web'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ChatHistoryList, ChatHistoryStore, useAgent, useChatHistory } from '../dist/index.js'
import { scriptedModel, stageOf, type Reply } from './helpers/scripted-model.ts'

let dbs = 0

const als = new AsyncLocalStorage<string>()
;(globalThis as Record<symbol, unknown>)[Symbol.for('@dudko.dev/agent-web:tab-test')] = () =>
  als.getStore()
const inTab = <T>(name: string, fn: () => T): T => als.run(name, fn)

/** A chat is told apart by the `[tag]` in what is asked of it. */
const tagOf = (text: string): string => /\[(\w+)\]/.exec(text)?.[1] ?? '?'

/** The step writes the chat's tag down (`[w…]`: twice); the answer names it. */
const tagged = () =>
  scriptedModel((info): Reply => {
    const tag = tagOf(info.user)
    switch (stageOf(info)) {
      case 'planner':
        return { text: JSON.stringify({ thought: 'Note.', steps: [{ description: 'Note' }] }) }
      case 'executor':
        return info.results.length < (tag.startsWith('w') ? 2 : 1)
          ? { toolCalls: [{ name: 'save_note', args: { text: tag } }] }
          : { text: 'Noted.' }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      default:
        return { text: `Answer ${tag}.` }
    }
  })

/** `save_note`, whose calls can be held open by what they write. */
const notes = () => {
  const gates = new Map<string, { wait: Promise<void>; open: () => void }>()
  const signals = new Map<string, AbortSignal>()
  const written: string[] = []
  return {
    written,
    signals,
    hold: (tag: string) => {
      let open = () => {}
      const wait = new Promise<void>((resolve) => (open = resolve))
      gates.set(tag, { wait, open })
    },
    release: (tag: string) => {
      gates.get(tag)?.open()
      gates.delete(tag)
    },
    releaseAll: () => {
      for (const gate of gates.values()) gate.open()
      gates.clear()
    },
    tool: defineTool({
      description: 'Save a note.',
      inputSchema: {
        [Symbol.for('vercel.ai.schema')]: true,
        jsonSchema: { type: 'object', properties: { text: { type: 'string' } } },
        validate: async (value: unknown) => ({ success: true, value }),
      } as never,
      execute: async (input: { text?: string }, options: { abortSignal?: AbortSignal }) => {
        const text = String(input.text)
        written.push(text)
        if (options.abortSignal) signals.set(text, options.abortSignal)
        await gates.get(text)?.wait
        return 'saved'
      },
    }),
  }
}

class Sessions extends MemoryStore {
  fail = false
  override async clear(sessionId: string): Promise<void> {
    if (this.fail) throw new Error('the memory is stuck')
    await super.clear(sessionId)
  }
}

/** A store whose deletes can be kept from ending. */
class Chats extends ChatHistoryStore {
  held?: Promise<void>
  override async delete(id: string): Promise<void> {
    await this.held
    await super.delete(id)
  }
}

const mount = async (t: TestContext, options: { ask?: boolean; background?: boolean } = {}) => {
  const db = `background-${process.pid}-${(dbs += 1)}`
  const store = inTab('A', () => new Chats({ dbName: db }))
  const memory = new Sessions()
  const note = notes()
  const config = {
    model: tagged().model,
    toolMode: 'native' as const,
    memory,
    tools: { save_note: note.tool },
    ...(options.ask ? { toolApproval: { mode: 'ask-all' as const } } : {}),
  }
  const view = renderHook(
    () => {
      const agent = useAgent(config, { backgroundRuns: options.background !== false })
      const history = useChatHistory(agent, { store })
      return { agent, history }
    },
    undefined,
    { within: (fn) => inTab('A', fn) },
  )
  t.after(async () => {
    note.releaseAll()
    await view.unmount()
  })
  const now = () => view.result.current
  await view.settle(() => now().agent.status === 'ready' && !now().history.loading, 'ready')
  /** Time for what follows: the saves, and what they find. */
  const rest = async () => {
    for (let i = 0; i < 200; i += 1) {
      await view.flush()
      await turn()
    }
  }
  /** A new chat asked `[tag]`: its id and the run's end. */
  const ask = async (tag: string) => {
    now().history.newChat()
    await view.settle(() => now().agent.messages.length === 0, 'a new chat')
    const id = now().agent.sessionId
    const done = now().agent.run(`[${tag}] go`)
    await view.settle(() => now().history.chats.some((c) => c.id === id), `${tag} listed`)
    return { id, done }
  }
  const stored = async (id: string) => (await store.get(id))?.messages.map((m) => m.content)
  return { view, now, store, memory, note, ask, rest, stored, db }
}

test('a chat answered while another is shown is marked, saved, and shown as it is', async (t) => {
  const { view, now, note, ask, rest, stored } = await mount(t)
  note.hold('a')
  const a = await ask('a')
  await view.settle(() => note.written.includes('a'), 'a’s call')
  assert.deepEqual(now().history.activity, { [a.id]: 'working' }, 'the open chat too')
  const b = await ask('b')
  assert.equal((await b.done)?.stopped, false)
  await view.settle(() => !now().agent.isRunning, 'b is over')
  assert.deepEqual(now().history.activity, { [a.id]: 'working' })
  note.release('a')
  assert.equal((await a.done)?.stopped, false)
  await view.settle(() => now().history.activity?.[a.id] === 'unseen', 'a is over, unseen')
  await rest()
  assert.equal((await stored(a.id))?.at(-1), 'Answer a.')
  assert.equal((await stored(b.id))?.at(-1), 'Answer b.')
  assert.equal(await now().history.select(a.id), true)
  await view.settle(() => now().agent.sessionId === a.id, 'a is shown')
  assert.equal(now().agent.messages.at(-1)?.content, 'Answer a.')
  assert.deepEqual(now().history.activity, {})
})

test('saveNow writes a chat answered unseen as it is then, not as it was last told', async (t) => {
  const { view, now, store, note, ask, rest } = await mount(t)
  note.hold('wa')
  const a = await ask('wa')
  await view.settle(() => note.written.length === 1, 'a’s first call')
  await ask('b').then((b) => b.done)
  await rest()
  /** The tool calls of `a`'s answer as stored that are done. */
  const done = async () =>
    (await store.get(a.id))?.messages
      .flatMap((m) => m.steps ?? [])
      .flatMap((s) => s.toolCalls)
      .filter((c) => c.status === 'done').length
  // The first call ends and the second is held: a change told only every few seconds.
  note.release('wa')
  note.hold('wa')
  await view.settle(() => note.written.length === 3, 'a’s second call')
  await rest()
  assert.equal(await done(), 0, 'not yet')
  await now().history.saveNow?.()
  assert.equal(await done(), 1)
  note.release('wa')
  await a.done
})

test('the open chat is marked as it waits for the person, and a chat left waiting stays so', async (t) => {
  const { view, now, ask } = await mount(t, { ask: true })
  const a = await ask('a')
  await view.settle(() => now().agent.pendingApprovals.length === 1, 'a asks')
  assert.deepEqual(now().history.activity, { [a.id]: 'waiting' })
  const request = now().agent.pendingApprovals[0]!.id
  const b = await ask('b')
  await view.settle(() => now().agent.pendingApprovals.length === 1, 'b asks')
  assert.deepEqual(now().history.activity, { [a.id]: 'waiting', [b.id]: 'waiting' })
  now().agent.approve(request)
  await view.settle(() => now().history.activity?.[a.id] === 'unseen', 'a is over')
  now().agent.stop()
  await b.done
})

test('a chat just left counts as unsaved while it is answered', async (t) => {
  const { view, now, ask, rest } = await mount(t, { ask: true })
  const a = await ask('a')
  await view.settle(() => now().agent.pendingApprovals.length === 1, 'a asks')
  await rest()
  // Waiting for the person: nothing more of it is told once it is left.
  now().history.newChat()
  await view.settle(() => now().agent.messages.length === 0, 'a new chat')
  await rest()
  assert.equal(await now().history.saveNow!(), false, 'its answer is still to come')
  now().agent.stopAll()
  await a.done
})

test('with the option off, what the host hands the history is what is saved', async (t) => {
  const db = `background-${process.pid}-${(dbs += 1)}`
  const store = inTab('A', () => new Chats({ dbName: db }))
  const config = {
    model: tagged().model,
    toolMode: 'native' as const,
    tools: { save_note: notes().tool },
  }
  const view = renderHook(
    () => {
      const agent = useAgent(config)
      // The host's own words for what was asked: what it hands in, not the controller's.
      const shown = {
        ...agent,
        messages: agent.messages.map((m) =>
          m.role === 'user' ? { ...m, content: 'as the host has it' } : m,
        ),
      }
      return { agent, history: useChatHistory(shown, { store }) }
    },
    undefined,
    { within: (fn) => inTab('A', fn) },
  )
  t.after(() => view.unmount())
  const now = () => view.result.current
  await view.settle(() => now().agent.status === 'ready' && !now().history.loading, 'ready')
  await now().agent.run('[a] go')
  await view.settle(() => now().history.chats.length === 1, 'listed')
  await view.settle(() => !now().agent.isRunning, 'over')
  assert.equal(await now().history.saveNow!(), true)
  const [chat] = await store.list()
  assert.deepEqual(
    (await store.get(chat!.id))?.messages.map((m) => m.content),
    ['as the host has it', 'Answer a.'],
  )
})

test('without backgroundRuns there are no marks, and a chat left is stopped', async (t) => {
  const { view, now, note, ask } = await mount(t, { background: false })
  note.hold('a')
  const a = await ask('a')
  await view.settle(() => note.written.includes('a'), 'a’s call')
  assert.equal(now().history.activity, undefined)
  now().history.newChat()
  note.release('a')
  assert.equal((await a.done)?.stopped, true)
})

test('a chat deleted while it is answered unseen is stopped first and stays deleted', async (t) => {
  const { view, now, store, memory, note, ask, rest } = await mount(t)
  note.hold('a')
  const a = await ask('a')
  await view.settle(() => note.written.includes('a'), 'a’s call')
  const b = await ask('b')
  await b.done
  let release = () => {}
  store.held = new Promise<void>((resolve) => (release = resolve))
  const removing = now().history.remove(a.id)
  await view.settle()
  assert.equal(note.signals.get('a')?.aborted, true, 'stopped before the chat is gone')
  release()
  note.release('a')
  await removing
  assert.equal((await a.done)?.stopped, true)
  await rest()
  assert.equal(await store.get(a.id), undefined)
  assert.deepEqual(await memory.load(a.id), [])
  assert.deepEqual(
    now().history.chats.map((c) => c.id),
    [b.id],
  )
  assert.deepEqual(now().history.activity, {})
})

test('a chat written while unseen keeps its place in the list', async (t) => {
  const { view, now, ask, rest } = await mount(t, { ask: true })
  // Two calls: it asks twice.
  const a = await ask('wa')
  await view.settle(() => now().agent.pendingApprovals.length === 1, 'a asks')
  const first = now().agent.pendingApprovals[0]!.id
  const b = await ask('b')
  await view.settle(() => now().agent.pendingApprovals.length === 1, 'b asks')
  await rest()
  const order = () => now().history.chats.map((c) => c.id)
  assert.deepEqual(order(), [b.id, a.id])
  const revision = now().history.revision
  // Its next request is written at once: a draft of a chat not shown.
  now().agent.approve(first)
  await rest()
  assert.equal(now().history.revision, revision, 'nothing was saved for good')
  assert.deepEqual(order(), [b.id, a.id])
  now().agent.stopAll()
  await Promise.all([a.done, b.done])
})

test('a chat gone elsewhere while answered unseen is named by its own title', async (t) => {
  const { view, now, store, memory, note, ask, rest, db } = await mount(t)
  note.hold('a')
  const a = await ask('a')
  await view.settle(() => note.written.includes('a'), 'a’s call')
  const b = await ask('b')
  await b.done
  await rest()
  memory.fail = true
  await new ChatHistoryStore({ dbName: db }).delete(a.id)
  await rest()
  note.release('a')
  await a.done
  await view.settle(() => now().history.notForgotten !== undefined, 'it is said')
  assert.equal(now().history.notForgotten?.title, '[a] go')
  assert.equal(await store.get(a.id), undefined)
})

test('the open chat answered in another tab keeps its delete switched off', async (t) => {
  const db = `background-${process.pid}-${(dbs += 1)}`
  const store = inTab('A', () => new Chats({ dbName: db }))
  const config = { model: tagged().model, toolMode: 'native' as const }
  const view = renderHook(
    (props: { background: boolean; elsewhere: boolean }) => {
      const agent = useAgent(config, { backgroundRuns: props.background })
      const shown = { ...agent, ...(props.elsewhere ? { remote: { running: true } } : {}) }
      return useChatHistory(shown as typeof agent, { store })
    },
    { background: true, elsewhere: true },
    { within: (fn) => inTab('A', fn) },
  )
  t.after(() => view.unmount())
  await view.settle(() => !view.result.current.loading, 'ready')
  const open = view.result.current.currentId
  assert.equal(view.result.current.answeredElsewhere, open)
  await view.commit({ background: true, elsewhere: false })
  await view.flush()
  assert.equal(view.result.current.answeredElsewhere, undefined)
  // Without the option the whole list is off meanwhile, as it was.
  await view.commit({ background: false, elsewhere: true })
  await view.flush()
  assert.equal(view.result.current.answeredElsewhere, undefined)

  const chats = ['a', 'b'].map((id) => ({ id, title: id, updatedAt: 1, messageCount: 1 }))
  const drawn = renderToStaticMarkup(
    createElement(ChatHistoryList, {
      history: {
        ...view.result.current,
        chats,
        currentId: 'a',
        answeredElsewhere: 'a',
      } as never,
    }),
  )
  const deletes = drawn.match(/<button[^>]*awr-history__delete[^>]*>/g)!
  assert.deepEqual(
    deletes.map((button) => button.includes('disabled')),
    [true, false],
  )
})
