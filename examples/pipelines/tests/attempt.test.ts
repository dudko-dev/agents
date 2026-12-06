// The run's object (RunCore, through RunHost) and an attempt's logic (runAttempt) together, over
// node:sqlite and a fake `step`, with a scripted visit runner (no agent): the order of visits, the
// event log, a failure and the retry of the failed node (visits done before are NOT run again),
// cancel, a replay after an eviction, the fences.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PipelineNode, PipelineNodeInput } from '@dudko.dev/agent/pipeline-engine'
import { runAttempt, type IRunPort, type VisitResult } from '../src/attempt.ts'
import { RunHost } from '../src/host.ts'
import { fakeStep } from './helpers/fake-step.ts'
import { memoryStorage } from './helpers/sqlite.ts'

const RUN = '00000000-0000-4000-8000-000000000001'

// a -> b + c (a wave) -> d (join all) ; d routes: ok -> e, else stop.
const definition = {
  version: 1,
  name: 'test',
  entry: 'a',
  nodes: [
    { id: 'a' },
    { id: 'b' },
    { id: 'c' },
    { id: 'd', routes: [{ label: 'ok' }, { label: 'no' }] },
    { id: 'e' },
  ],
  edges: [
    { id: 'ab', from: 'a', to: 'b' },
    { id: 'ac', from: 'a', to: 'c' },
    { id: 'bd', from: 'b', to: 'd' },
    { id: 'cd', from: 'c', to: 'd' },
    { id: 'de', from: 'd', to: 'e', when: { kind: 'route', label: 'ok' } },
  ],
}

const makeHost = () => {
  const indexed: string[] = []
  const host = new RunHost({
    storage: memoryStorage(),
    indexRun: async (r) => void indexed.push(r.status),
    waitUntil: () => {},
    keepAliveMs: () => 1000,
  })
  assert.equal(
    host.core.create({ runId: RUN, pipeline: 'test', version: 1, input: 'go', definition }).ok,
    true,
  )
  return { host, indexed }
}

type Script = (node: PipelineNode, input: PipelineNodeInput) => Promise<VisitResult> | VisitResult

// A visit runner that goes through the object's visit protocol, like visit.ts does.
const runner =
  (script: Script, calls: string[]) =>
  async (port: IRunPort, attempt: number, node: PipelineNode, input: PipelineNodeInput) => {
    const begin = await port.visitBegin(
      attempt,
      node.id,
      input.visit,
      input.from.map((f) => f.nodeId),
    )
    if (begin.kind === 'done') return { status: 'done' as const, ...begin.output }
    if (begin.kind !== 'run') return { status: 'stopped' as const }
    calls.push(`${node.id}.${input.visit}${begin.resume ? ' resume' : ''}`)
    try {
      const r = await script(node, input)
      await port.visitEnd(attempt, node.id, input.visit, begin.token, r)
      return r
    } catch (err) {
      await port.visitEnd(attempt, node.id, input.visit, begin.token, {
        status: 'error',
        error: (err as Error).message,
      })
      throw err
    }
  }

const attempt = (host: RunHost, n: number, script: Script, calls: string[], step = fakeStep()) =>
  runAttempt({
    runId: RUN,
    attempt: n,
    port: host,
    step,
    runVisit: runner(script, calls),
    nodeMaxAttempts: 2,
    nodeTimeoutMs: 60_000,
  })

const ok: Script = (node) =>
  node.id === 'd'
    ? { status: 'done', text: 'd says ok', route: 'ok' }
    : {
        status: 'done',
        text: `${node.id} done`,
        usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 },
      }

const types = (host: RunHost) => host.core.events(0, 10_000).map((r) => String(r.event.type))

test('an attempt runs the graph: visits in order, the answer, the log', async () => {
  const { host, indexed } = makeHost()
  const calls: string[] = []
  const out = await attempt(host, 1, ok, calls)
  assert.equal(out.status, 'done')
  assert.deepEqual(calls, ['a.1', 'b.1', 'c.1', 'd.1', 'e.1'])
  const view = host.core.view()!
  assert.equal(view.run.status, 'done')
  assert.equal(view.run.text, 'e done')
  assert.equal(view.run.runs, 5)
  assert.deepEqual(
    view.visits.map((v) => `${v.nodeId}:${v.status}`),
    ['a:done', 'b:done', 'c:done', 'd:done', 'e:done'],
  )
  const t = types(host)
  assert.equal(t[0], 'run.created')
  assert.equal(t[1], 'run.started')
  assert.equal(t.at(-1), 'run.finished')
  assert.equal(t.filter((x) => x === 'pipeline.node.started').length, 5)
  assert.ok(t.includes('pipeline.edge'))
  // The engine's events are written once each, though every flush sends them all.
  assert.equal(t.filter((x) => x === 'pipeline.started').length, 1)
  assert.deepEqual(indexed.slice(-1), ['done'])
})

test('a wave answers the engine in the order its visits STARTED, whatever order they finish', async () => {
  const { host } = makeHost()
  const calls: string[] = []
  let releaseB!: () => void
  const bHeld = new Promise<void>((r) => (releaseB = r))
  const script: Script = async (node) => {
    if (node.id === 'b') await bHeld
    if (node.id === 'c') queueMicrotask(releaseB)
    return ok(node, {} as PipelineNodeInput)
  }
  await attempt(host, 1, script, calls)
  const finished = host.core
    .events(0, 10_000)
    .filter((r) => r.event.type === 'pipeline.node.finished')
    .map((r) => r.event.nodeId)
  assert.deepEqual(finished, ['a', 'b', 'c', 'd', 'e'])
})

test('a replay after an eviction runs nothing again and writes nothing twice', async () => {
  const { host } = makeHost()
  const calls: string[] = []
  const step = fakeStep()
  await attempt(host, 1, ok, calls, step)
  const before = host.core.events(0, 10_000).length
  // The instance is evicted after it finished: run() again over the same cache.
  const again = fakeStep(step.cache)
  const calls2: string[] = []
  await attempt(host, 1, ok, calls2, again)
  assert.deepEqual(calls2, [])
  assert.deepEqual(again.ran, [])
  assert.equal(host.core.events(0, 10_000).length, before)
})

test('an eviction in the middle: the replay answers done steps from the cache and goes on', async () => {
  const { host } = makeHost()
  const calls: string[] = []
  const step = fakeStep()
  // The first instance dies when d starts (the step throws for good: the test's stand-in).
  const dying: Script = (node) => {
    if (node.id === 'd') throw new Error('evicted')
    return ok(node, {} as PipelineNodeInput)
  }
  const first = runAttempt({
    runId: RUN,
    attempt: 1,
    port: { ...bind(host), finish: async () => false } as IRunPort,
    step: {
      do: (name, cfg, fn) => {
        if (name === 'visit d.1') return new Promise(() => {})
        return step.do(name, cfg, fn)
      },
      waitForEvent: (name, o) => step.waitForEvent(name, o),
    },
    runVisit: runner(dying, calls),
    nodeMaxAttempts: 1,
    nodeTimeoutMs: 1000,
  })
  void first
  await until(() => step.cache.has('visit c.1'))
  // A fresh run() over the cache (the instance was evicted mid-flight).
  const calls2: string[] = []
  const out = await attempt(host, 1, ok, calls2, fakeStep(step.cache))
  assert.equal(out.status, 'done')
  assert.deepEqual(calls2, ['d.1', 'e.1'])
  assert.equal(
    types(host).filter((x) => x === 'pipeline.node.started').length,
    5,
    'the replayed engine events are not written again',
  )
})

test('a failed node fails the run at it; a retry replays done visits and re-runs only it', async () => {
  const { host, indexed } = makeHost()
  const calls: string[] = []
  let failC = true
  const script: Script = (node) => {
    if (node.id === 'c' && failC) throw new Error('the model is down')
    return ok(node, {} as PipelineNodeInput)
  }
  const out = await attempt(host, 1, script, calls)
  assert.equal(out.status, 'failed')
  let run = host.core.record()!
  assert.equal(run.status, 'failed')
  assert.deepEqual(run.failedNode, { nodeId: 'c', visit: 1 })
  assert.match(run.error!, /the model is down/)
  // Two step attempts (NODE_MAX_ATTEMPTS 2), each one a visit attempt.
  assert.deepEqual(calls, ['a.1', 'b.1', 'c.1', 'c.1'])
  assert.equal(host.core.view()!.visits.find((v) => v.nodeId === 'c')!.status, 'failed')

  // Retry: only a failed run, only at its failed node.
  assert.equal(host.core.retry('a').ok, false)
  const r = await host.retry('c')
  assert.equal(r.ok, true)
  assert.equal(host.core.record()!.attempt, 2)
  // The old attempt is stale now: it can write nothing.
  assert.equal(host.core.shouldStop(1), true)
  assert.equal(await host.writeEngineEvents(1, [{ type: 'x' }]), false)

  failC = false
  const calls2: string[] = []
  const out2 = await attempt(host, 2, script, calls2)
  assert.equal(out2.status, 'done')
  assert.deepEqual(calls2, ['c.1', 'd.1', 'e.1'], 'a and b are answered from their records')
  run = host.core.record()!
  assert.equal(run.status, 'done')
  assert.equal(run.failedNode, undefined)
  // The log: the first attempt's events up to c's start are not written again; c starts again.
  const t = types(host)
  assert.equal(t.filter((x) => x === 'pipeline.started').length, 1)
  assert.equal(
    host.core
      .events(0, 10_000)
      .filter((e) => e.event.type === 'pipeline.node.started' && e.event.nodeId === 'c').length,
    2,
  )
  assert.ok(t.includes('run.retried'))
  assert.deepEqual(indexed.slice(-1), ['done'])
})

test('retry: refused for a run that did not fail, or at another node', async () => {
  const { host } = makeHost()
  assert.match((host.core.retry('a') as { message: string }).message, /only a failed run/)
  await attempt(
    host,
    1,
    (n) => {
      if (n.id === 'b') throw new Error('x')
      return ok(n, {} as PipelineNodeInput)
    },
    [],
  )
  const r = host.core.retry('c')
  assert.equal(r.ok, false)
  assert.match((r as { message: string }).message, /failed at node "b"/)
})

test('cancel while a node runs: its visit stops, the run ends cancelled', async () => {
  const { host } = makeHost()
  const calls: string[] = []
  let release!: () => void
  const held = new Promise<void>((r) => (release = r))
  const script: Script = async (node) => {
    if (node.id === 'b') {
      await held
      return { status: 'stopped' }
    }
    return ok(node, {} as PipelineNodeInput)
  }
  const running = attempt(host, 1, script, calls)
  await until(() => calls.includes('b.1'))
  const r = host.core.cancel()
  assert.equal(r.ok, true)
  assert.equal(host.core.record()!.status, 'cancelling')
  assert.equal(host.core.shouldStop(1), true)
  release()
  const out = await running
  assert.equal(out.status, 'cancelled')
  assert.equal(host.core.record()!.status, 'cancelled')
  assert.ok(!calls.includes('d.1'), 'nothing starts after a cancel')
  // A cancelled run is over: cancel and retry answer conflict.
  assert.equal((host.core.cancel() as { error: string }).error, 'conflict')
})

test('cancel of a queued or failed run ends it at once', async () => {
  const { host } = makeHost()
  assert.equal(host.core.cancel().ok, true)
  assert.equal(host.core.record()!.status, 'cancelled')
  // The attempt that starts later finds nothing to do.
  assert.equal((await attempt(host, 1, ok, [])).status, 'stale')
})

test('guard: a retry is queued until its attempt loads: a cancel before then ends it at once', async () => {
  const { host } = makeHost()
  await attempt(
    host,
    1,
    (n) => {
      if (n.id === 'b') throw new Error('x')
      return ok(n, {} as PipelineNodeInput)
    },
    [],
  )
  assert.equal((await host.retry('b')).ok, true)
  assert.equal(host.core.record()!.status, 'queued')
  // No worker took attempt 2: the cancel does not wait for one.
  const c = host.core.cancel()
  assert.equal(c.ok, true)
  assert.equal(host.core.record()!.status, 'cancelled')
  assert.equal((await attempt(host, 2, ok, [])).status, 'stale')
  // And a start that failed later changes nothing of an ended run.
  assert.equal(host.core.startFailed(2, 'x').ok, false)
})

test('guard: startFailed only while the attempt is queued (a loaded worker owns the run)', async () => {
  const { host } = makeHost()
  host.core.load(1)
  assert.equal(host.core.startFailed(1, 'x').ok, false)
  assert.equal(host.core.record()!.status, 'running')
})

test('guard: the visit token fences a superseded step (snapshots, journal, events, its end)', async () => {
  const { host } = makeHost()
  host.core.load(1)
  const first = host.core.visitBegin(1, 'a', 1, [])
  assert.equal(first.kind, 'run')
  const t1 = (first as { token: number; runId: string }).token
  const runId = (first as { runId: string }).runId
  // The step timed out and was retried: a second begin raises the token.
  const second = host.core.visitBegin(1, 'a', 1, [])
  const t2 = (second as { token: number }).token
  const runId2 = (second as { runId: string }).runId
  assert.equal(t2, t1 + 1)
  const snap = {
    runId,
    status: 'executing',
    input: 'x',
    trace: [],
    usage: {},
    startedAt: 0,
    stepIndex: 0,
    iterations: 0,
    revisions: 0,
  } as never
  const entry = { id: 'a1:model:0.1', position: '0.1', attempt: 1, at: 0, kind: 'model' } as never
  assert.equal(host.core.saveSnapshot(runId, t1, snap), false)
  assert.equal(host.core.journalAppend(runId, t1, entry), false)
  assert.equal(host.core.appendNodeEvents(1, 'a', 1, t1, [{ type: 'step.start' }]), false)
  assert.equal(host.core.visitEnd(1, 'a', 1, t1, { status: 'done', text: 'old' }), false)
  // Under the new token, but the old run id (no plan on record: the retry is a new run): refused.
  assert.equal(host.core.journalAppend(runId, t2, entry), false)
  assert.equal(host.core.saveSnapshot(runId2, t2, snap), true)
  assert.equal(host.core.journalAppend(runId2, t2, entry), true)
  assert.equal(host.core.journal(runId2).length, 1)
  assert.equal(host.core.visitEnd(1, 'a', 1, t2, { status: 'done', text: 'new' }), true)
  assert.equal(host.core.view()!.visits[0]!.text, 'new')
  // A done visit takes no more writes under any token.
  assert.equal(host.core.journalAppend(runId2, t2, entry), false)
})

test('a retried visit resumes its agent run when it has a plan on record, else starts a new one', () => {
  const { host } = makeHost()
  host.core.load(1)
  const b1 = host.core.visitBegin(1, 'a', 1, []) as { runId: string; token: number }
  // No snapshot: a new run id.
  const b2 = host.core.visitBegin(1, 'a', 1, []) as {
    runId: string
    resume: boolean
    token: number
  }
  assert.notEqual(b2.runId, b1.runId)
  assert.equal(b2.resume, false)
  host.core.saveSnapshot(b2.runId, b2.token, {
    runId: b2.runId,
    plan: { steps: [] },
    status: 'failed',
  } as never)
  const b3 = host.core.visitBegin(1, 'a', 1, []) as { runId: string; resume: boolean }
  assert.equal(b3.runId, b2.runId)
  assert.equal(b3.resume, true)
})

test('node agent events: deltas dropped, a long one cut to its ids', () => {
  const { host } = makeHost()
  host.core.load(1)
  const b = host.core.visitBegin(1, 'a', 1, []) as { token: number }
  host.core.appendNodeEvents(1, 'a', 1, b.token, [
    { type: 'text.delta', text: 'x' },
    { type: 'step.start', stepId: 's1' },
    { type: 'tool.result', stepId: 's1', output: 'y'.repeat(100_000) },
  ])
  const rows = host.core
    .events(0, 100)
    .slice(-2)
    .map((r) => r.event)
  assert.deepEqual(rows[0], { type: 'step.start', stepId: 's1', nodeId: 'a', visit: 1 })
  assert.deepEqual(rows[1], {
    type: 'tool.result',
    truncated: true,
    nodeId: 'a',
    visit: 1,
    stepId: 's1',
  })
})

test('no storage for a made-up run: every read answers nothing', () => {
  const host = new RunHost({
    storage: memoryStorage(),
    indexRun: async () => {},
    waitUntil: () => {},
    keepAliveMs: () => 1000,
  })
  assert.equal(host.core.view(), undefined)
  assert.deepEqual(host.core.events(0), [])
  assert.equal(host.core.tables(), false)
  assert.equal(host.core.cancel().ok, false)
  assert.equal(host.core.tables(), false)
})

// Helpers.
function bind(host: RunHost): IRunPort {
  const o: Record<string, unknown> = {}
  for (const k of Object.getOwnPropertyNames(Object.getPrototypeOf(host))) {
    const v = (host as unknown as Record<string, unknown>)[k]
    if (typeof v === 'function' && k !== 'constructor') o[k] = (v as Function).bind(host)
  }
  return o as unknown as IRunPort
}

async function until(fn: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!fn()) {
    if (Date.now() > deadline) throw new Error('timed out (a hang guard)')
    await new Promise((r) => setTimeout(r, 5))
  }
}
