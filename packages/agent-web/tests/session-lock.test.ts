import 'fake-indexeddb/auto'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  createAgent,
  createPipeline,
  createSubagentTool,
  defineTool,
  IndexedDBStore,
  MemoryStore,
  nodeResolver,
  SessionBusyError,
  watchSession,
  type AgentEvent,
  type BrowserAgentConfig,
  type PipelineDefinition,
} from '../dist/index.js'
import { scriptedModel, stageOf, type CallInfo, type Reply } from './helpers/scripted-model.ts'
import { gate, inTab, installFakeLocks, until, UNTIL_MS } from './helpers/tabs.ts'

// One session, one runner: a run of a session whose memory the tabs share holds the session's
// Web Lock for its whole duration - here the fake LockManager of tests/helpers/tabs.ts, which the
// library prefers to a native one (Node 24+ has navigator.locks; tests/native-locks.test.ts drives
// that, and the React package's e2e drives a browser's).

const locks = installFakeLocks()

const plan = (steps: string[]) =>
  JSON.stringify({ thought: 'plan', steps: steps.map((description) => ({ description })) })

let n = 0
const freshDb = () => `lock-${(n += 1)}`
const lockOf = (db: string, session = 's') =>
  `@dudko.dev/agent-web/session:${encodeURIComponent(db)}:${encodeURIComponent(session)}`

const route =
  (who: string) =>
  (info: CallInfo): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: plan(['Hold on']) }
      case 'executor':
        return info.toolResults === 0
          ? { toolCalls: [{ name: 'hold', args: {} }] }
          : { text: 'held' }
      default:
        return { text: `answer from ${who}` }
    }
  }

/** An agent in tab `tab` whose one tool waits until `release()` (unless `free`). */
const agentIn = async (
  tab: string,
  extra: Partial<BrowserAgentConfig> & { free?: boolean; who?: string } = {},
) => {
  const { free, who = tab, ...config } = extra
  const held = gate()
  const started = gate()
  if (free) held.open()
  const { model, calls } = scriptedModel(route(who))
  const hold = defineTool({
    description: 'Hold on',
    inputSchema: z.object({}),
    execute: async () => {
      started.open()
      await held.opened
      return { ok: true }
    },
  })
  const agent = await inTab(tab, () =>
    createAgent({ model, tools: { hold }, sessionId: 's', ...config }),
  )
  const events: AgentEvent[] = []
  return {
    agent,
    calls,
    events,
    release: held.open,
    started: started.opened,
    run: (goal: string, opts: Parameters<typeof agent.run>[1] = {}) =>
      inTab(tab, () => agent.run(goal, { onEvent: (e) => events.push(e), ...opts })),
  }
}

test("lock 'wait' (default): a second tab's run of the session waits, then reads what the first left", async () => {
  const db = freshDb()
  const a = await agentIn('A', { memory: new IndexedDBStore({ dbName: db }) })
  const b = await agentIn('B', { memory: new IndexedDBStore({ dbName: db }), free: true })
  const first = a.run('first goal')
  await a.started
  const second = b.run('second goal')
  await until(() => b.events.length > 0, 'session.busy')
  // Before run.start, unnumbered: the run is not a run yet.
  assert.deepEqual(b.events[0], { type: 'session.busy', sessionId: 's', heldBy: 'another-tab' })
  // Its request is in the lock's queue behind A's hold: from here it cannot move until A lets go.
  await until(() => locks.waiting(lockOf(db)) === 1, "B's request, queued")
  assert.equal(b.calls.length, 0, 'it waits: no model call, nothing of the session read')
  assert.equal(b.events.length, 1)

  a.release()
  const [ra, rb] = await Promise.all([first, second])
  assert.equal(ra.final, 'answer from A')
  assert.equal(rb.final, 'answer from B')
  const acquired = b.events[1] as Extract<AgentEvent, { type: 'session.acquired' }>
  assert.equal(acquired.type, 'session.acquired')
  assert.equal(acquired.sessionId, 's')
  assert.ok(typeof acquired.waitedMs === 'number' && acquired.waitedMs >= 0)
  assert.equal('seq' in acquired, false)
  assert.equal(b.events[2].type, 'run.start')
  assert.equal(b.events[2].seq, 1, 'the run proper is numbered from 1')
  // The memory was read once the first run had finished: B's planner sees A's whole turn.
  const planner = b.calls.find((c) => stageOf(c) === 'planner') as CallInfo
  assert.match(planner.user, /first goal/)
  assert.match(planner.user, /answer from A/)
  assert.deepEqual(locks.held(), [], 'both released')
})

test("lock 'wait': a second run in THIS tab says so", async () => {
  const db = freshDb()
  const a = await agentIn('A', { memory: new IndexedDBStore({ dbName: db }) })
  const a2 = await agentIn('A', { memory: new IndexedDBStore({ dbName: db }), free: true })
  const first = a.run('one')
  await a.started
  const second = a2.run('two')
  await until(() => a2.events.length > 0, 'session.busy')
  assert.deepEqual(a2.events[0], { type: 'session.busy', sessionId: 's', heldBy: 'this-tab' })
  a.release()
  await Promise.all([first, second])
})

test("lock 'fail': the second run throws SessionBusyError at once, and nothing of it happens", async () => {
  const db = freshDb()
  const a = await agentIn('A', { memory: new IndexedDBStore({ dbName: db }) })
  const b = await agentIn('B', {
    memory: new IndexedDBStore({ dbName: db }),
    sessionLock: 'fail',
    free: true,
  })
  const first = a.run('first goal')
  await a.started
  await assert.rejects(b.run('second goal'), (err: unknown) => {
    assert.ok(err instanceof SessionBusyError)
    assert.equal(err.heldBy, 'another-tab')
    assert.equal(err.sessionId, 's')
    assert.match(err.message, /already running in another tab/)
    return true
  })
  assert.equal(b.calls.length, 0)
  assert.deepEqual(b.events, [])
  a.release()
  await first
  // Free again: the same agent now runs.
  assert.equal((await b.run('again')).final, 'answer from B')
})

test("lock 'off': no lock - two tabs run the session at the same time, as before", async () => {
  const db = freshDb()
  const a = await agentIn('A', { memory: new IndexedDBStore({ dbName: db }), sessionLock: 'off' })
  const b = await agentIn('B', {
    memory: new IndexedDBStore({ dbName: db }),
    sessionLock: 'off',
    free: true,
  })
  const first = a.run('first goal')
  await a.started
  const rb = await b.run('second goal')
  assert.equal(rb.final, 'answer from B', 'B ran to the end while A was still going')
  assert.equal(
    b.events.some((e) => e.type.startsWith('session.')),
    false,
  )
  assert.deepEqual(locks.held(), [], 'nothing was locked')
  a.release()
  await first
})

test('lock: an unknown mode is a configuration error', async () => {
  const { model } = scriptedModel(route('x'))
  await assert.rejects(
    createAgent({ model, sessionLock: 'sometimes' as never }),
    /unknown sessionLock "sometimes"/,
  )
})

test('lock: a stop while it waits ends the wait - no run.start, no model call, nothing left queued', async () => {
  const db = freshDb()
  const a = await agentIn('A', { memory: new IndexedDBStore({ dbName: db }) })
  const b = await agentIn('B', { memory: new IndexedDBStore({ dbName: db }), free: true })
  const first = a.run('first goal')
  await a.started
  const stop = new AbortController()
  const second = b.run('second goal', { signal: stop.signal })
  await until(() => b.events.length > 0, 'session.busy')
  assert.equal(locks.waiting(lockOf(db)), 1)
  stop.abort()
  const rb = await second
  assert.equal(rb.stopped, true)
  assert.deepEqual(
    b.events.map((e) => e.type),
    ['session.busy', 'stopped'],
  )
  assert.equal(b.calls.length, 0)
  assert.equal(locks.waiting(lockOf(db)), 0, 'its request left the queue')
  a.release()
  await first
  // A stop before the wait even starts: not taken, not queued.
  const stopped = new AbortController()
  stopped.abort()
  const rc = await b.run('third', { signal: stopped.signal })
  assert.equal(rc.stopped, true)
  assert.deepEqual(locks.held(), [])
})

test('lock: released whatever way the run ends - a failure, a stop, a refusal after it was taken', async () => {
  const db = freshDb()
  // 1) The model fails: the run ends with an error, the session is free.
  const failing = await inTab('A', () =>
    createAgent({
      model: scriptedModel(() => {
        throw new Error('provider down')
      }).model,
      memory: new IndexedDBStore({ dbName: db }),
      sessionId: 's',
    }),
  )
  const r1 = await inTab('A', () => failing.run('x'))
  assert.match(r1.final, /provider down/)
  assert.deepEqual(locks.held(), [])
  // 2) Stopped mid-run.
  const a = await agentIn('A', { memory: new IndexedDBStore({ dbName: db }) })
  const stop = new AbortController()
  const running = a.run('y', { signal: stop.signal })
  await a.started
  assert.deepEqual(locks.held(), [lockOf(db)])
  stop.abort()
  a.release()
  assert.equal((await running).stopped, true)
  assert.deepEqual(locks.held(), [])
  // 3) Refused after the lock was taken (the run id exists already): thrown, and released.
  const refusing = await agentIn('A', {
    memory: new IndexedDBStore({ dbName: db }),
    persistence: { loadRun: async () => ({ status: 'complete' }) as never },
    free: true,
  })
  await assert.rejects(refusing.run('z', { runId: 'taken' }), /already exists/)
  assert.deepEqual(locks.held(), [])
})

test('lock: only for a memory the tabs share - an in-memory store, or none, locks nothing', async () => {
  const a = await agentIn('A', { memory: new MemoryStore() })
  const b = await agentIn('B', { memory: new MemoryStore(), free: true })
  const c = await agentIn('C', { free: true })
  const first = a.run('one')
  await a.started
  assert.deepEqual(locks.held(), [])
  assert.equal((await b.run('two')).final, 'answer from B')
  assert.equal((await c.run('three')).final, 'answer from C')
  a.release()
  await first
})

test('lock: two databases (two apps on one origin) never wait for each other', async () => {
  const a = await agentIn('A', { memory: new IndexedDBStore({ dbName: freshDb() }) })
  const b = await agentIn('B', { memory: new IndexedDBStore({ dbName: freshDb() }), free: true })
  const first = a.run('one')
  await a.started
  assert.equal((await b.run('two')).final, 'answer from B')
  assert.equal(
    b.events.some((e) => e.type === 'session.busy'),
    false,
  )
  a.release()
  await first
})

test('lock: two sessions of one database never wait for each other', async () => {
  const db = freshDb()
  const a = await agentIn('A', { memory: new IndexedDBStore({ dbName: db }) })
  const b = await agentIn('B', { memory: new IndexedDBStore({ dbName: db }), free: true })
  const first = a.run('one')
  await a.started
  assert.equal((await b.run('two', { sessionId: 'other' })).final, 'answer from B')
  a.release()
  await first
})

test('lock: manual compaction waits for a run of its session', async () => {
  const db = freshDb()
  const a = await agentIn('A', { memory: new IndexedDBStore({ dbName: db }) })
  const b = await agentIn('B', { memory: new IndexedDBStore({ dbName: db }), free: true })
  const first = a.run('one')
  await a.started
  let compacted = false
  const compaction = inTab('B', () => b.agent.compact()).then((r) => {
    compacted = true
    return r
  })
  await until(() => locks.waiting(lockOf(db)) === 1, "the compaction's request, queued")
  assert.equal(compacted, false, 'it waits for the run')
  a.release()
  await first
  await compaction
  assert.deepEqual(locks.held(), [])
})

// ── what runs under a run: it must never wait for the run that waits for it ──────────────────

// A deadlock never finishes: the bound only has to be longer than any run of a loaded machine.
const timeout = (what: string, ms = UNTIL_MS) =>
  new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error(`deadlock? ${what} did not finish`)), ms).unref(),
  )

test('lock: an in-process subagent configured with the parent session runs under the parent hold (no deadlock)', async () => {
  const db = freshDb()
  const memory = new IndexedDBStore({ dbName: db })
  const child = scriptedModel((info) =>
    stageOf(info) === 'planner' ? { text: plan(['Help']) } : { text: 'child done' },
  )
  const childEvents: AgentEvent[] = []
  const helper = createSubagentTool({
    name: 'helper',
    description: 'A helper',
    // The host's config for the child names the SAME memory and session as the parent's.
    config: { model: child.model, memory, sessionId: 's' },
  })
  const parent = scriptedModel((info) => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: plan(['Delegate']) }
      case 'executor':
        return info.toolResults === 0
          ? { toolCalls: [{ name: 'helper', args: { task: 'help me' } }] }
          : { text: 'delegated' }
      default:
        return { text: 'parent done' }
    }
  })
  const agent = await inTab('A', () =>
    createAgent({ model: parent.model, tools: { helper }, memory, sessionId: 's' }),
  )
  const result = await Promise.race([
    inTab('A', () =>
      agent.run('go', {
        onEvent: (e) => {
          if (e.type === 'subagent.event') childEvents.push(e.event)
        },
      }),
    ),
    timeout('the parent run'),
  ])
  assert.equal(result.final, 'parent done')
  assert.ok(childEvents.some((e) => e.type === 'final'))
  assert.equal(
    childEvents.some((e) => e.type === 'session.busy'),
    false,
    'the child never waited',
  )
  assert.deepEqual(locks.held(), [])
})

test('lock: a helper the model starts has no memory of its own - it never locks', async () => {
  const db = freshDb()
  const model = scriptedModel((info) => {
    const helper = info.user.includes('HELPER-TASK') && !info.user.includes('PARENT-GOAL')
    switch (stageOf(info)) {
      case 'planner':
        return { text: plan([helper ? 'Help' : 'Delegate']) }
      case 'executor':
        if (helper) return { text: 'helped' }
        return info.toolResults === 0
          ? { toolCalls: [{ name: 'spawn_subagent', args: { task: 'HELPER-TASK do it' } }] }
          : { text: 'delegated' }
      default:
        return { text: helper ? 'helper done' : 'parent done' }
    }
  })
  const agent = await inTab('A', () =>
    createAgent({
      model: model.model,
      toolMode: 'native',
      memory: new IndexedDBStore({ dbName: db }),
      sessionId: 's',
      subagents: { dynamic: true },
    }),
  )
  const events: AgentEvent[] = []
  const result = await Promise.race([
    inTab('A', () => agent.run('PARENT-GOAL delegate', { onEvent: (e) => events.push(e) })),
    timeout('the run with a helper'),
  ])
  assert.equal(result.final, 'parent done')
  assert.ok(events.some((e) => e.type === 'subagent.complete'))
})

test('lock: pipeline nodes each have a session of their own - parallel nodes never wait for each other', async () => {
  const db = freshDb()
  // Both branches wait inside their tool until BOTH have started: if one waited for the other's
  // lock, neither would finish.
  let arrived = 0
  const both = gate()
  const meet = defineTool({
    description: 'Meet',
    inputSchema: z.object({}),
    execute: async () => {
      arrived += 1
      if (arrived === 2) both.open()
      await both.opened
      return { ok: true }
    },
  })
  const roleOf = (info: CallInfo) => /ROLE-(\w+)/.exec(info.system)?.[1] ?? 'none'
  const m = scriptedModel((info) => {
    const role = roleOf(info)
    switch (stageOf(info)) {
      case 'planner':
        return { text: plan([`${role} work`]) }
      case 'executor':
        return role !== 'START' && info.toolResults === 0
          ? { toolCalls: [{ name: 'meet', args: {} }] }
          : { text: `${role} worked` }
      default:
        return { text: `${role} done` }
    }
  })
  const definition: PipelineDefinition = {
    version: 1,
    name: 'fan-out',
    entry: 'start',
    nodes: [
      { id: 'start', instructions: 'ROLE-START: begin.' },
      { id: 'left', instructions: 'ROLE-LEFT: one side.' },
      { id: 'right', instructions: 'ROLE-RIGHT: the other side.' },
    ],
    edges: [
      { from: 'start', to: 'left' },
      { from: 'start', to: 'right' },
    ],
  }
  const pipeline = inTab('A', () =>
    createPipeline(definition, {
      resolveNode: nodeResolver({
        base: {
          model: m.model,
          tools: { meet },
          memory: new IndexedDBStore({ dbName: db }),
          sessionId: 's',
        },
      }),
    }),
  )
  const result = await Promise.race([
    inTab('A', () => pipeline.run({ input: 'go' })),
    timeout('the pipeline'),
  ])
  assert.ok(result.outputs.left && result.outputs.right)
  assert.equal(arrived, 2)
  assert.deepEqual(locks.held(), [])
})

// ── no Web Locks: run as before, say so once ──────────────────────────────────────────────────

test('lock: without navigator.locks there is no lock - runs go as before, with one warning per agent', async () => {
  // Hidden through the seam - not "the runtime lacks it": Node 24+ has navigator.locks.
  locks.hide()
  try {
    const db = freshDb()
    const warnings: unknown[][] = []
    const logger = {
      error: () => undefined,
      warn: (...args: unknown[]) => warnings.push(args),
      info: () => undefined,
      debug: () => undefined,
    }
    const a = await agentIn('A', { memory: new IndexedDBStore({ dbName: db }), logger })
    const b = await agentIn('B', { memory: new IndexedDBStore({ dbName: db }), free: true })
    const first = a.run('one')
    await a.started
    assert.equal((await b.run('two')).final, 'answer from B', 'nothing to wait for')
    a.release()
    await first
    await agentIn('A', { memory: new IndexedDBStore({ dbName: db }), logger, free: true })
    await a.run('three').catch(() => undefined)
    a.release()
    const said = warnings.filter((w) => w.join(' ').includes('Web Locks'))
    assert.equal(said.length, 1, 'once for the agent, however many runs')
  } finally {
    locks.restore()
  }
})

// ── what is not a run is not "busy" ──────────────────────────────────────────────────────────

test("lock: a shared hold or a queued request is not a run - 'fail' waits for it instead of refusing", async () => {
  const db = freshDb()
  // Someone looks at the session (a shared hold): not an exclusive holder, so not a run.
  let letGo: (() => void) | undefined
  void locks.request(lockOf(db), { mode: 'shared' }, () => new Promise<void>((r) => (letGo = r)))
  await until(() => letGo !== undefined, 'the shared hold')
  const a = await agentIn('A', {
    memory: new IndexedDBStore({ dbName: db }),
    sessionLock: 'fail',
    free: true,
  })
  const run = a.run('go')
  // Queued behind the shared hold: it asked who holds the session before it queued, and whether
  // to say busy (or to refuse) was decided then.
  await until(() => locks.waiting(lockOf(db)) === 1, "the run's request, queued")
  assert.equal(
    a.events.some((e) => e.type === 'session.busy'),
    false,
    'no busy',
  )
  letGo?.()
  assert.equal((await run).final, 'answer from A', 'it ran, no SessionBusyError')
})

test("lock: two runs in a row with 'fail' never refuse the second - while another tab watches", async () => {
  const db = freshDb()
  const a = await agentIn('A', {
    memory: new IndexedDBStore({ dbName: db }),
    sessionLock: 'fail',
    free: true,
  })
  const watch = inTab('B', () => watchSession({ dbName: db, sessionId: 's' }))
  for (let i = 0; i < 3; i += 1) {
    assert.equal((await a.run(`run ${i}`)).final, 'answer from A')
  }
  watch.close()
})

test('lock: the first wait of an agent is said in the log (a host that ignores session.busy)', async () => {
  const db = freshDb()
  const warnings: string[] = []
  const logger = {
    error: () => undefined,
    warn: (...args: unknown[]) => warnings.push(args.join(' ')),
    info: () => undefined,
    debug: () => undefined,
  }
  const b = await agentIn('B', { memory: new IndexedDBStore({ dbName: db }), free: true, logger })
  for (let i = 0; i < 2; i += 1) {
    // A fresh holder each time (its tool waits once).
    const a = await agentIn('A', { memory: new IndexedDBStore({ dbName: db }) })
    const first = a.run('one')
    await a.started
    const second = b.run('two')
    await until(() => b.events.filter((e) => e.type === 'session.busy').length > i, 'busy')
    a.release()
    await Promise.all([first, second])
  }
  assert.equal(warnings.filter((w) => w.includes('this run waits for it')).length, 1, 'once')
})

test('lock: compact({ wait: false }) refuses at once while a run of the session goes', async () => {
  const db = freshDb()
  const a = await agentIn('A', { memory: new IndexedDBStore({ dbName: db }) })
  const b = await agentIn('B', { memory: new IndexedDBStore({ dbName: db }), free: true })
  const first = a.run('one')
  await a.started
  await assert.rejects(
    inTab('B', () => b.agent.compact({ wait: false })),
    (err: unknown) => err instanceof SessionBusyError,
  )
  a.release()
  await first
  await inTab('B', () => b.agent.compact({ wait: false }))
})

test('lock: a lock manager that refuses the page (SecurityError) is as no Web Locks - runs go, one warning', async () => {
  const seam = Symbol.for('@dudko.dev/agent-web:locks-test')
  const g = globalThis as Record<symbol, unknown>
  const saved = g[seam]
  g[seam] = {
    request: () =>
      Promise.reject(Object.assign(new Error('opaque origin'), { name: 'SecurityError' })),
    query: async () => ({ held: [] }),
  }
  try {
    const warnings: string[] = []
    const logger = {
      error: () => undefined,
      warn: (...args: unknown[]) => warnings.push(args.join(' ')),
      info: () => undefined,
      debug: () => undefined,
    }
    const a = await agentIn('A', {
      memory: new IndexedDBStore({ dbName: freshDb() }),
      logger,
      free: true,
    })
    assert.equal((await a.run('one')).final, 'answer from A')
    assert.equal((await a.run('two')).final, 'answer from A')
    assert.equal(warnings.filter((w) => w.includes('lock manager refused')).length, 1)
  } finally {
    g[seam] = saved
  }
})
