import 'fake-indexeddb/auto'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  createAgent,
  defineTool,
  IndexedDBStore,
  SessionBusyError,
  watchSession,
  type AgentEvent,
  type BrowserAgentConfig,
} from '../dist/index.js'
import { scriptedModel, stageOf, type CallInfo, type Reply } from './helpers/scripted-model.ts'
import { gate, inTab, until } from './helpers/tabs.ts'

// The session lock on a REAL Web Locks implementation: Node's own `navigator.locks` (Node 24+).
// Every other suite runs on the fake of tests/helpers/tabs.ts, which the library prefers to a
// native manager; here no fake is installed, so the library finds Node's. One process is one
// origin: every "tab" of the AsyncLocalStorage seam shares that one LockManager, as the tabs of a
// site share the browser's. On a runtime without navigator.locks (Node 22) there is nothing real
// to drive: the browser e2e covers the API there.

const LOCKS_TEST = Symbol.for('@dudko.dev/agent-web:locks-test')
delete (globalThis as Record<symbol, unknown>)[LOCKS_TEST]

interface NativeLocks {
  request: (...a: unknown[]) => Promise<unknown>
  query: () => Promise<{
    held?: { name?: string; mode?: string }[]
    pending?: { name?: string; mode?: string }[]
  }>
}
const native = (globalThis as { navigator?: { locks?: NativeLocks } }).navigator?.locks
const skip = native ? false : 'this runtime has no navigator.locks (Node 22): the e2e drives one'

let n = 0
const freshDb = () => `native-${process.pid}-${(n += 1)}`
const held = async () => ((await native!.query()).held ?? []).map((l) => `${l.mode}:${l.name}`)
const pending = async () => ((await native!.query()).pending ?? []).map((l) => String(l.name))
const lockOf = (db: string) =>
  `@dudko.dev/agent-web/session:${encodeURIComponent(db)}:${encodeURIComponent('s')}`

const route =
  (who: string) =>
  (info: CallInfo): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: JSON.stringify({ thought: 'plan', steps: [{ description: 'Hold on' }] }) }
      case 'executor':
        return info.toolResults === 0
          ? { toolCalls: [{ name: 'hold', args: {} }] }
          : { text: 'held' }
      default:
        return { text: `answer from ${who}` }
    }
  }

const agentIn = async (tab: string, extra: Partial<BrowserAgentConfig> & { free?: boolean }) => {
  const { free, ...config } = extra
  const hold = gate()
  const started = gate()
  if (free) hold.open()
  const { model, calls } = scriptedModel(route(tab))
  const tool = defineTool({
    description: 'Hold on',
    inputSchema: z.object({}),
    execute: async () => {
      started.open()
      await hold.opened
      return { ok: true }
    },
  })
  const agent = await inTab(tab, () =>
    createAgent({ model, tools: { hold: tool }, sessionId: 's', ...config }),
  )
  const events: AgentEvent[] = []
  return {
    calls,
    events,
    release: hold.open,
    started: started.opened,
    run: (goal: string, mode?: BrowserAgentConfig['sessionLock']) =>
      inTab(tab, () =>
        mode
          ? createAgent({
              model,
              tools: { hold: tool },
              sessionId: 's',
              ...config,
              sessionLock: mode,
            }).then((a) => a.run(goal, { onEvent: (e) => events.push(e) }))
          : agent.run(goal, { onEvent: (e) => events.push(e) }),
      ),
  }
}

test(
  'native locks: a second tab’s run waits for the first, then goes; the lock is free after',
  { skip },
  async () => {
    const db = freshDb()
    const a = await agentIn('A', { memory: new IndexedDBStore({ dbName: db }) })
    const b = await agentIn('B', { memory: new IndexedDBStore({ dbName: db }), free: true })
    const first = a.run('first')
    await a.started
    assert.equal((await held()).filter((h) => h.startsWith('exclusive:')).length, 1, 'A holds it')
    const second = b.run('second')
    await until(() => b.events.length > 0, 'session.busy')
    assert.deepEqual(b.events[0], { type: 'session.busy', sessionId: 's', heldBy: 'another-tab' })
    // Its request is in the lock manager's queue behind A's hold: it cannot move until A lets go.
    await until(async () => (await pending()).includes(lockOf(db)), "B's request, pending")
    assert.equal(b.calls.length, 0, 'B waits: no model call')
    a.release()
    assert.equal((await first).final, 'answer from A')
    assert.equal((await second).final, 'answer from B')
    assert.equal(b.events[1]?.type, 'session.acquired')
    assert.deepEqual(await held(), [], 'nothing left held in the process')
  },
)

test(
  "native locks: 'fail' refuses while a run holds the session - and never while a tab only watches",
  { skip },
  async () => {
    const db = freshDb()
    const a = await agentIn('A', { memory: new IndexedDBStore({ dbName: db }) })
    const b = await agentIn('B', { memory: new IndexedDBStore({ dbName: db }), free: true })
    const first = a.run('first')
    await a.started
    await assert.rejects(b.run('second', 'fail'), (e: unknown) => e instanceof SessionBusyError)
    a.release()
    await first
    // A watcher in C: it asks query(), it takes no lock - runs in a row with 'fail' all go.
    const watch = inTab('C', () => watchSession({ dbName: db, sessionId: 's' }))
    try {
      // Asked of the lock manager itself: a watcher holds nothing and asks for nothing.
      assert.deepEqual(await held(), [])
      assert.deepEqual(await pending(), [])
      for (const goal of ['one', 'two']) {
        assert.equal((await b.run(goal, 'fail')).final, 'answer from B', goal)
      }
    } finally {
      watch.close()
    }
    assert.deepEqual(await held(), [])
  },
)

test(
  'native locks: a stop while waiting ends the wait, and the stopped run never comes to hold the session',
  { skip },
  async () => {
    const db = freshDb()
    const a = await agentIn('A', { memory: new IndexedDBStore({ dbName: db }) })
    const b = await inTab('B', () =>
      createAgent({
        model: scriptedModel(route('B')).model,
        sessionId: 's',
        memory: new IndexedDBStore({ dbName: db }),
      }),
    )
    const first = a.run('first')
    await a.started
    const stop = new AbortController()
    const events: AgentEvent[] = []
    const waiting = inTab('B', () =>
      b.run('second', { signal: stop.signal, onEvent: (e) => events.push(e) }),
    )
    await until(() => events.some((e) => e.type === 'session.busy'), 'session.busy')
    stop.abort()
    const result = await waiting
    assert.equal(result.stopped, true)
    assert.equal(
      events.some((e) => e.type === 'run.start'),
      false,
    )
    // Node lists an aborted request under `pending` until the lock is free (it is never granted);
    // what matters is that the stopped run never comes to hold the session.
    a.release()
    await first
    // The aborted request leaves `pending` once the lock is free: wait for the queue to be empty,
    // then look at who holds the lock.
    await until(
      async () => (await pending()).length === 0,
      'the aborted request to leave the queue',
    )
    const after = await native!.query()
    assert.deepEqual(after.held ?? [], [], 'the stopped wait never took the lock')
    assert.deepEqual((after as { pending?: unknown[] }).pending ?? [], [])
    assert.deepEqual(await held(), [])
  },
)
