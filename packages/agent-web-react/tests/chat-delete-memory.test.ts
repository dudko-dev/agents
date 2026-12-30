// A chat deleted takes the agent's memory of it (the core's session, the chat's id): deleted here,
// while it is answered here, or in another window while this one answers it. Over the real
// `useAgent` and core with a scripted model, so that what the run writes at its end is the core's.
// The harness first: it puts React's mock scheduler in place before React DOM loads.
import { renderHook, turn } from './helpers/render-hook.ts'
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { test, type TestContext } from 'node:test'
import { defineTool, MemoryStore } from '@dudko.dev/agent-web'
import { ChatHistoryStore, useAgent, useChatHistory } from '../dist/index.js'
import { scriptedModel, stageOf, type Reply } from './helpers/scripted-model.ts'

let dbs = 0

// The core's test seam names the tab a caller is in: without it the other window's notices are this
// tab's own, which are not heard. Outside `inTab` nothing changes.
const als = new AsyncLocalStorage<string>()
;(globalThis as Record<symbol, unknown>)[Symbol.for('@dudko.dev/agent-web:tab-test')] = () =>
  als.getStore()
const inTab = <T>(name: string, fn: () => T): T => als.run(name, fn)

const noting = () =>
  scriptedModel((info): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: JSON.stringify({ thought: 'Note.', steps: [{ description: 'Note' }] }) }
      case 'executor':
        return info.results.length <
          (/note twice/.test(info.user) ? 2 : /note/.test(info.user) ? 1 : 0)
          ? { toolCalls: [{ name: 'save_note', args: { n: info.results.length } }] }
          : { text: 'Done.' }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      default:
        return { text: 'All done.' }
    }
  })

/** A tool the test can keep from returning: the run stays under way. */
const noteTool = () => {
  let gate: Promise<void> | undefined
  let release = () => {}
  let calls = 0
  return {
    tool: defineTool({
      description: 'Save a note.',
      inputSchema: {
        [Symbol.for('vercel.ai.schema')]: true,
        jsonSchema: { type: 'object', properties: {} },
        validate: async (value: unknown) => ({ success: true, value }),
      } as never,
      execute: async () => {
        calls += 1
        if (gate) await gate
        return 'saved'
      },
    }),
    calls: () => calls,
    hold: () => {
      gate = new Promise<void>((r) => (release = r))
    },
    release: () => {
      gate = undefined
      release()
    },
  }
}

class Sessions extends MemoryStore {
  fail = false
  cleared: string[] = []
  private answers?: { gate: Promise<void>; asked: () => void }
  /** Keep the next answers from being written until released. */
  holdAnswer() {
    let release = () => {}
    let asked = false
    const gate = new Promise<void>((r) => (release = r))
    this.answers = { gate, asked: () => (asked = true) }
    return {
      asked: () => asked,
      release: () => {
        this.answers = undefined
        release()
      },
    }
  }
  override async append(...args: Parameters<MemoryStore['append']>): Promise<void> {
    if (this.answers && args[1].role === 'assistant') {
      this.answers.asked()
      await this.answers.gate
    }
    await super.append(...args)
  }
  override async clear(sessionId: string): Promise<void> {
    if (this.fail) throw new Error('the memory is stuck')
    this.cleared.push(sessionId)
    await super.clear(sessionId)
  }
}

class Chats extends ChatHistoryStore {
  stuck = false
  full = false
  override async putMerged(
    ...args: Parameters<ChatHistoryStore['putMerged']>
  ): ReturnType<ChatHistoryStore['putMerged']> {
    if (this.full) throw new Error('no room')
    return super.putMerged(...args)
  }
  override async delete(id: string): Promise<void> {
    if (this.stuck) throw new Error('the chat is stuck')
    await super.delete(id)
  }
}

const mount = async (t: TestContext, ask = false) => {
  const db = `delete-memory-${process.pid}-${(dbs += 1)}`
  const store = inTab('A', () => new Chats({ dbName: db }))
  const memory = new Sessions()
  const note = noteTool()
  const scripted = noting()
  const config = {
    model: scripted.model,
    toolMode: 'native' as const,
    memory,
    tools: { save_note: note.tool },
    ...(ask ? { toolApproval: { mode: 'ask-all' as const } } : {}),
  }
  const failures: [string, string][] = []
  const view = renderHook(
    (switched: ChatHistoryStore | undefined) => {
      const agent = useAgent(config)
      const history = useChatHistory(agent, {
        store: switched ?? store,
        onDeleteError: (error, id) => failures.push([id, (error as Error).message]),
      })
      return { agent, history }
    },
    undefined,
    { within: (fn) => inTab('A', fn) },
  )
  t.after(async () => {
    note.release()
    await view.unmount()
  })
  const now = () => view.result.current
  await view.settle(() => now().agent.status === 'ready' && !now().history.loading, 'ready')

  /** A turn in a new chat, saved: its id. */
  const chat = async (goal: string): Promise<string> => {
    now().history.newChat()
    await view.settle(() => now().agent.messages.length === 0, 'a new chat')
    const id = now().agent.sessionId
    await now().agent.run(goal)
    await view.settle(() => now().history.chats.some((c) => c.id === id), 'saved')
    return id
  }
  /** A turn begun and kept under way in its tool, its message saved as a draft. */
  const underWay = async (goal: string) => {
    const id = now().agent.sessionId
    const before = note.calls()
    note.hold()
    const done = now().agent.run(goal)
    await view.settle(() => note.calls() > before, 'the tool')
    let saved = false
    await view.settle(() => {
      void store.get(id).then((r) => (saved = !!r?.messages.some((m) => m.content === goal)))
      return saved
    }, 'the draft')
    return { id, done }
  }
  /** Time for what follows a run's end: the save, and what it finds. */
  const rest = async () => {
    for (let i = 0; i < 200; i += 1) {
      await view.flush()
      await turn()
    }
  }
  const other = () => new ChatHistoryStore({ dbName: db })
  return {
    view,
    now,
    store,
    memory,
    chat,
    underWay,
    rest,
    other,
    note,
    failures,
    calls: scripted.calls,
  }
}

const roles = async (memory: Sessions, id: string) => (await memory.load(id)).map((m) => m.role)

test('a deleted chat leaves nothing in the agent’s memory; another chat’s stays', async (t) => {
  const { now, store, memory, chat, rest } = await mount(t)
  const kept = await chat('first')
  const gone = await chat('second')
  assert.deepEqual(await roles(memory, gone), ['user', 'assistant'])
  await now().history.remove(gone)
  await rest()
  assert.equal(await store.get(gone), undefined)
  assert.deepEqual(await roles(memory, gone), [])
  assert.deepEqual(await roles(memory, kept), ['user', 'assistant'])
  assert.equal(now().history.notForgotten, undefined)
})

test('a chat that could not be deleted keeps its memory', async (t) => {
  const { now, store, memory, chat, rest, failures } = await mount(t)
  const id = await chat('first')
  store.stuck = true
  await now().history.remove(id)
  await rest()
  assert.deepEqual(await roles(memory, id), ['user', 'assistant'])
  assert.deepEqual(memory.cleared, [])
  assert.equal(now().history.notDeleted?.chatId, id)
  assert.equal(now().history.notForgotten, undefined)
  assert.deepEqual(failures, [[id, 'the chat is stuck']])
})

test('memory that could not be cleared: the chat is deleted all the same, and it is said', async (t) => {
  const { view, now, store, memory, chat, rest, failures } = await mount(t)
  const id = await chat('first')
  memory.fail = true
  await now().history.remove(id)
  await rest()
  assert.equal(await store.get(id), undefined)
  assert.ok(!now().history.chats.some((c) => c.id === id))
  assert.notEqual(now().agent.sessionId, id)
  assert.equal(now().history.notDeleted, undefined)
  assert.equal(now().history.notForgotten?.chatId, id)
  assert.equal(now().history.notForgotten?.title, 'first')
  assert.deepEqual(failures, [[id, 'the memory is stuck']])
  now().history.dismissNotForgotten?.()
  await view.settle(() => now().history.notForgotten === undefined, 'dismissed')
})

test('the open chat deleted while it is answered: the run’s end writes nothing back', async (t) => {
  const { now, store, memory, chat, underWay, rest, note } = await mount(t)
  await chat('first')
  const { id, done } = await underWay('note this')
  const removed = now().history.remove(id)
  await rest()
  note.release()
  await done
  await removed
  await rest()
  assert.equal(await store.get(id), undefined)
  assert.deepEqual(await roles(memory, id), [])
})

test('a chat deleted in another window while it is answered here: its memory goes when the run ends', async (t) => {
  const { store, memory, chat, underWay, rest, other, note } = await mount(t)
  await chat('first')
  const { id, done } = await underWay('note this')
  // What the other window does: the chat, then its memory (shared by the windows).
  await other().delete(id)
  await memory.clear(id)
  await rest()
  note.release()
  await done
  await rest()
  assert.equal(await store.get(id), undefined, 'the run’s end does not bring the chat back')
  assert.deepEqual(await roles(memory, id), [])
})

test('guard: a chat deleted in another window: its background tasks end, as with a delete here', async (t) => {
  const { view, now, store, chat, rest, other } = await mount(t)
  const host = () => now().agent.agentController!.taskHost!
  /** What a task of that chat holds: its signal, and the chat kept for it. */
  const task = (id: string) => {
    host().keep(id)
    return host().signal(id)
  }
  const left = await chat('first')
  const first = task(left)
  const stays = await chat('second')
  const second = task(stays)
  const open = await chat('third')
  const shown = task(open)
  assert.deepEqual(host().chats(), [left, stays, open])

  // One is put back at once; one that is not shown, and one that is, are not.
  const record = (await store.get(stays))!
  await other().delete(stays)
  await other().put(record)
  await other().delete(left)
  await other().delete(open)
  await rest()
  await view.settle(() => first.aborted && shown.aborted, 'the tasks of both')
  assert.equal(second.aborted, false, 'put back')
  assert.deepEqual(host().chats(), [stays])
  // Nothing of them comes to the chat, which another delete took: only what is asked from now on.
  assert.equal(host().signal(open).aborted, false)

  // All of them: one never saved is not among them.
  now().history.newChat()
  await view.settle(() => now().agent.messages.length === 0, 'a new chat')
  const unsaved = task(now().agent.sessionId)
  await other().clear()
  await rest()
  await view.settle(() => second.aborted, 'the task of the last')
  await rest()
  assert.equal(unsaved.aborted, false)
})

test('a chat that stays, or is put back before the run ends, keeps its memory', async (t) => {
  for (const putBack of [false, true]) {
    await t.test(putBack ? 'put back' : 'never deleted', async (t) => {
      const { store, memory, chat, underWay, rest, other, note } = await mount(t)
      await chat('first')
      const { id, done } = await underWay('note this')
      if (putBack) {
        const record = (await store.get(id))!
        await other().delete(id)
        await other().put(record)
      }
      await rest()
      note.release()
      await done
      await rest()
      assert.ok(await store.get(id))
      assert.deepEqual((await roles(memory, id)).slice(-2), ['user', 'assistant'])
      assert.deepEqual(memory.cleared, [])
    })
  }
})

/**
 * A run that asks before each of two calls, its chat deleted in another window between the two: the
 * second request is saved at once, and that save finds the chat gone.
 */
const deletedAndFound = async (t: TestContext) => {
  const m = await mount(t, true)
  const { view, now, store, memory, other, rest } = m
  const id = now().agent.sessionId
  const done = now().agent.run('note twice')
  const asked = () => now().agent.pendingApprovals[0]
  await view.settle(() => asked() !== undefined, 'the first request')
  await rest()
  const record = (await store.get(id))!
  await other().delete(id)
  await memory.clear(id)
  memory.cleared = []
  const first = asked().id
  now().agent.approve(first)
  await view.settle(() => asked() !== undefined && asked().id !== first, 'the second request')
  await rest()
  const end = async () => {
    now().agent.approve(asked().id)
    await done
    await rest()
  }
  return { ...m, id, record, end }
}

test('a chat found gone mid-run and put back before the run ends keeps its memory', async (t) => {
  const { store, memory, other, id, record, end } = await deletedAndFound(t)
  assert.equal(await store.get(id), undefined)
  await other().put(record)
  await end()
  assert.ok(await store.get(id))
  assert.deepEqual(memory.cleared, [])
  assert.deepEqual((await roles(memory, id)).slice(-1), ['assistant'])
})

test('a message sent after a chat was found gone keeps its turn in the memory, its save failing', async (t) => {
  const { now, store, memory, rest, id, end } = await deletedAndFound(t)
  await end()
  // What the person says now brings the chat back; that write has no room.
  store.full = true
  memory.cleared = []
  await now().agent.run('and another thing')
  await rest()
  assert.equal(await store.get(id), undefined)
  assert.equal(now().history.unsaved?.[0]?.chatId, id)
  assert.deepEqual(memory.cleared, [])
  assert.deepEqual(await roles(memory, id), ['user', 'assistant'])
})

test('a chat found gone mid-run and left deleted has its memory cleared', async (t) => {
  const { store, memory, id, end } = await deletedAndFound(t)
  await end()
  assert.equal(await store.get(id), undefined)
  assert.deepEqual(await roles(memory, id), [])
})

test('a chat that could not be saved yet keeps its memory', async (t) => {
  const { now, store, memory, rest } = await mount(t)
  store.full = true
  const id = now().agent.sessionId
  await now().agent.run('first')
  await rest()
  assert.equal(await store.get(id), undefined)
  assert.deepEqual(memory.cleared, [])
  assert.deepEqual(await roles(memory, id), ['user', 'assistant'])
})

test('a chat answered here and left before the run ends: deleted elsewhere it is forgotten, else kept', async (t) => {
  for (const deleted of [true, false]) {
    for (const to of ['another chat', 'a new chat']) {
      await t.test(`${deleted ? 'deleted' : 'stays'}, leaving for ${to}`, async (t) => {
        const { view, now, store, memory, chat, underWay, rest, other, note } = await mount(t)
        const first = await chat('first')
        now().history.newChat()
        await view.settle(() => now().agent.messages.length === 0, 'a new chat')
        const { id, done } = await underWay('note this')
        if (deleted) {
          await other().delete(id)
          await memory.clear(id)
          memory.cleared = []
        }
        await rest()
        // Leaving stops the run here; its tool is still under way and it writes its turn after.
        if (to === 'a new chat') now().history.newChat()
        else await now().history.select(first)
        await rest()
        note.release()
        await done
        await rest()
        assert.equal(!!(await store.get(id)), !deleted)
        if (deleted) assert.deepEqual(await roles(memory, id), [])
        else {
          assert.deepEqual(memory.cleared, [])
          assert.equal((await roles(memory, id))[0], 'user')
        }
      })
    }
  }
})

test('a failure to clear is told once, also for a chat deleted while it is answered', async (t) => {
  const { now, memory, underWay, rest, note, failures } = await mount(t)
  const { id, done } = await underWay('note this')
  memory.fail = true
  const removed = now().history.remove(id)
  await rest()
  note.release()
  await done
  await removed
  await rest()
  assert.deepEqual(failures, [[id, 'the memory is stuck']])
})

test('a window still showing a deleted chat starts the session fresh', async (t) => {
  const { now, store, memory, chat, rest, other, calls } = await mount(t)
  const id = await chat('the secret word')
  await rest()
  // The other window deletes it: the chat, and the memory the windows share.
  await other().delete(id)
  await memory.clear(id)
  await rest()
  assert.equal(now().agent.sessionId, id)
  const before = calls.length
  await now().agent.run('and now')
  await rest()
  await now().agent.run('once more')
  await rest()
  const asked = calls.slice(before).map((c) => c.system + c.user)
  assert.ok(asked.length > 0)
  assert.deepEqual(
    asked.filter((prompt) => prompt.includes('the secret word')),
    [],
    'nothing of what was deleted is sent to the model again',
  )
  assert.deepEqual(await roles(memory, id), ['user', 'assistant', 'user', 'assistant'])
  // The chat is saved again, with what the window shows.
  assert.equal((await store.get(id))?.messages[0]?.content, 'the secret word')
})

const contents = async (memory: Sessions, id: string) =>
  (await memory.load(id)).map((m) => m.content)

test('a chat put back before a run of the deleted one ends keeps what its memory holds then', async (t) => {
  for (const how of ['deleted here', 'deleted elsewhere and left']) {
    await t.test(how, async (t) => {
      const { view, now, store, memory, chat, underWay, rest, other, note } = await mount(t)
      await chat('first')
      const { id, done } = await underWay('note this')
      const record = (await store.get(id))!
      // The run is stopped by leaving the chat; the write of its turn is kept waiting.
      const write = memory.holdAnswer()
      let removed: Promise<void> | undefined
      if (how === 'deleted here') {
        removed = now().history.remove(id)
      } else {
        await other().delete(id)
        await memory.clear(id)
        await rest()
        now().history.newChat()
        await view.settle(() => now().agent.sessionId !== id, 'left')
      }
      await rest()
      await view.settle(() => write.asked(), 'the run’s turn to be written')
      // The other window puts the chat back and says something in it.
      await other().put(record)
      await memory.append(id, { role: 'user', content: 'said in the other window' })
      write.release()
      note.release()
      await done
      await removed
      await rest()
      assert.ok(await store.get(id))
      const said = await contents(memory, id)
      assert.ok(said.includes('said in the other window'), JSON.stringify(said))
      assert.equal(now().history.notForgotten, undefined)
    })
  }
})

test('a chat deleted in another window once its answer is in, the run not over yet: its memory goes', async (t) => {
  for (const savedThere of [false, true]) {
    await t.test(savedThere ? 'saved there first' : 'deleted there', async (t) => {
      const { view, now, store, memory, chat, rest, other } = await mount(t)
      await chat('first')
      now().history.newChat()
      await view.settle(() => now().agent.messages.length === 0, 'a new chat')
      const id = now().agent.sessionId
      // The answer is in and saved; the write of its turn to the memory is kept waiting.
      const write = memory.holdAnswer()
      const done = now().agent.run('second')
      let answered = false
      await view.settle(() => {
        void store.get(id).then((r) => {
          answered = !!r?.messages.some((m) => m.role === 'assistant' && !m.pending)
        })
        return answered && write.asked()
      }, 'the answer saved')
      assert.equal(now().agent.isRunning, true)
      const there = inTab('B', other)
      if (savedThere) await inTab('B', async () => there.put((await there.get(id))!))
      await inTab('B', () => there.delete(id))
      await memory.clear(id)
      // Past the wait that gathers a burst of the other window's notices.
      await new Promise((r) => setTimeout(r, 300))
      await rest()
      write.release()
      await done
      await rest()
      assert.equal(await store.get(id), undefined, 'the run’s end does not bring the chat back')
      assert.deepEqual(await roles(memory, id), [])
    })
  }
})

test('the chat store switched once the answer is saved, the run not over yet: its memory stays', async (t) => {
  const { view, now, store, memory, chat, rest } = await mount(t)
  await chat('first')
  now().history.newChat()
  await view.settle(() => now().agent.messages.length === 0, 'a new chat')
  const id = now().agent.sessionId
  const write = memory.holdAnswer()
  const done = now().agent.run('second')
  let answered = false
  await view.settle(() => {
    void store.get(id).then((r) => {
      answered = !!r?.messages.some((m) => m.role === 'assistant' && !m.pending)
    })
    return answered && write.asked()
  }, 'the answer saved')
  // The chat is not in the new store, and was not deleted from the one it is in.
  await view.commit(inTab('A', () => new Chats({ dbName: `delete-memory-${process.pid}-next` })))
  await rest()
  write.release()
  await done
  await rest()
  assert.ok((await contents(memory, id)).includes('second'))
})
