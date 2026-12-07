// What keeps a session from getting stuck, or from doing what it should not, when something
// fails between the object and its Workflow instances: the outbox never drops an event, a start
// it gives up fails its turn, the alarm is set with the transaction, the watchdog keeps its own
// deadline and its every branch, a zombie step is told to stop and its events do not land, the
// idle end of a parked turn, retention, no tables for a made-up id, and the RPC allowlist.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { childWorkflowIdOf, START_CURSOR } from 'swarm-shared'
import {
  OUTBOX_GRACE_MS,
  OUTBOX_MAX_ATTEMPTS,
  RPC_METHODS,
  SessionHost,
  watchdogMsOf,
} from '../src/host.ts'
import { createEventWriter, type ISessionPort } from '../src/steps.ts'
import {
  bindRun,
  eventRowOf,
  eventsAfter,
  fenceRun,
  markerRow,
  supersedeRun,
  writeSnapshot,
} from '../src/store.ts'
import {
  approval,
  message,
  OPTIONS,
  parkedResult,
  subagentCall,
  testHost,
  type ITestHost,
} from './helpers/host.ts'

const sqlOf = (t: ITestHost) => t.storage.sql

const types = (t: ITestHost, stream = 's1'): string[] =>
  eventsAfter(sqlOf(t), stream, START_CURSOR, 1000).map(
    (r) => (JSON.parse(r.json) as { type: string }).type,
  )

const outbox = (t: ITestHost): number =>
  sqlOf(t).exec<{ n: number }>('SELECT COUNT(*) AS n FROM outbox').one().n

const started = async (t: ITestHost, options = OPTIONS) => {
  t.host.create('s1', options, message('hello'))
  await t.drain()
}

// A turn parked on one approval, answered: its resume-1 is in the outbox.
const resumed = async (t: ITestHost) => {
  await started(t)
  t.host.turnOutcome(1, 0, parkedResult([approval('q1')]))
  await t.drain()
  t.host.answer({ requestId: 'q1', value: { approved: true }, at: 2 })
}

// --- A3: the outbox ---------------------------------------------------------------------------

test('a resume that keeps failing is never dropped: it is delivered once the binding is back', async () => {
  const t = testHost()
  await started(t)
  t.host.turnOutcome(1, 0, parkedResult([approval('q1')]))
  await t.drain()
  const n = t.effects.length
  t.failNext(3 * OUTBOX_MAX_ATTEMPTS)
  t.host.answer({ requestId: 'q1', value: { approved: true }, at: 2 })
  await t.drain()
  for (let i = 0; i < 3 * OUTBOX_MAX_ATTEMPTS - 1; i++) {
    t.clock.now += 61_000
    await t.drain()
  }
  assert.equal(t.effects.length, n, 'not delivered while the binding is down')
  assert.equal(outbox(t), 1, 'and not given up either')
  assert.ok((t.alarms.at(-1) ?? 0) <= t.clock.now + 60_000, 'retried at the capped backoff')
  t.clock.now += 61_000
  await t.drain()
  assert.deepEqual(t.effects.at(-1), {
    kind: 'event',
    workflow: 'turn',
    id: 'turn-s1-1',
    type: 'resume-1',
    payload: {},
  })
  assert.equal(outbox(t), 0)
  assert.ok('input' in t.host.turnPhase(1, 1), 'phase 1 runs')
})

test('an event for an instance that is over is dropped at once: nothing behind it waits', async () => {
  const t = testHost()
  await resumed(t)
  t.failNext(1)
  t.statuses.set('turn:turn-s1-1', { status: 'complete' })
  await t.drain()
  assert.equal(outbox(t), 0, 'no retry of an event nothing can take')
  // Still running a turn nothing will finish: the watchdog's job (not the outbox's).
  await t.host.watchdog()
  const v = t.host.view()
  assert.ok(v.ok && v.value.turns[0]?.status === 'failed')
  // An instance that cannot be asked (status throws or says it runs) is retried, never dropped.
  const u = testHost()
  await resumed(u)
  u.failNext(1)
  await u.drain()
  assert.equal(outbox(u), 1)
})

test('the watchdog sends a resume again to an instance that still waits for it', async () => {
  const t = testHost({ leaseTtlMs: 1000 })
  await resumed(t)
  await t.drain()
  const resumes = () => t.effects.filter((e) => e.kind === 'event' && e.type === 'resume-1').length
  assert.equal(resumes(), 1)
  t.statuses.set('turn:turn-s1-1', { status: 'waiting' })
  await t.host.watchdog()
  assert.equal(resumes(), 1, 'not before it went silent')
  t.clock.now += 3001
  await t.host.watchdog()
  assert.equal(resumes(), 2, 'sent again')
  // Phase 0 waiting (a retry's backoff) is not a lost resume: nothing is sent.
  const u = testHost({ leaseTtlMs: 1000 })
  await started(u)
  u.statuses.set('turn:turn-s1-1', { status: 'waiting' })
  await u.host.watchdog()
  u.clock.now += 3001
  await u.host.watchdog()
  assert.equal(u.effects.length, 1, 'only the start')
})

test('the watchdog fails a turn whose instance is complete, terminated or gone - and a child', async () => {
  for (const [s, why] of [
    [{ status: 'complete' }, /is complete/],
    [{ status: 'terminated' }, /is terminated/],
    ['not_found', /is gone/],
  ] as const) {
    const t = testHost()
    await started(t)
    t.statuses.set('turn:turn-s1-1', s)
    await t.host.watchdog()
    await t.drain()
    const v = t.host.view()
    assert.ok(v.ok && v.value.status === 'idle', `${JSON.stringify(s)}: not running any more`)
    assert.equal(v.value.turns[0]?.status, 'failed')
    assert.match(String(v.value.turns[0]?.error), why)
    assert.deepEqual(types(t), ['turn.ended'], 'its turn.ended')
  }
  const t = testHost()
  await started(t)
  t.host.turnOutcome(1, 0, parkedResult([subagentCall('a')]))
  await t.drain()
  const wf = childWorkflowIdOf('s1', 'run-1', 'a')
  t.statuses.set(`subagent:${wf}`, 'not_found')
  await t.host.watchdog()
  await t.drain()
  assert.equal(t.host.core.child(wf)?.state, 'ended')
  assert.ok(
    t.effects.some((e) => e.kind === 'event' && e.type === 'resume-1'),
    'the turn goes on',
  )
})

// --- A4: the alarm --------------------------------------------------------------------------

test('a crash between the commit and the drain: the alarm set with the transaction makes the effect', async () => {
  const t = testHost()
  t.hold()
  t.host.create('s1', OPTIONS, message('hello'))
  assert.equal(t.alarms.length, 1, 'set in the same turn as the transaction')
  assert.ok(t.alarms[0]! <= t.clock.now + OUTBOX_GRACE_MS)
  assert.equal(t.effects.length, 0)
  // The object dies here. It starts again on the same storage when its alarm fires.
  const u = testHost({ storage: t.storage, clock: t.clock })
  t.clock.now = t.alarms[0]!
  await u.host.alarm()
  assert.deepEqual(
    u.effects.map((e) => `${e.kind} ${e.id}`),
    ['create turn-s1-1'],
  )
  assert.equal(outbox(u), 0)
  // An object started on an outbox with effects (an older version set no alarm) sets one.
  const w = testHost()
  w.hold()
  w.host.create('s1', OPTIONS, message('hello'))
  const x = testHost({ storage: w.storage, clock: w.clock })
  await x.host.recover()
  assert.ok((x.alarms.at(-1) ?? Infinity) <= w.clock.now + OUTBOX_GRACE_MS)
})

test('the watchdog keeps its own deadline: a chatty client does not postpone it', async () => {
  const t = testHost({ leaseTtlMs: 1000 })
  await started(t)
  const due = t.alarms.at(-1)!
  assert.equal(due, t.clock.now + watchdogMsOf(1000))
  for (let i = 0; i < 4; i++) {
    t.clock.now += 1000
    t.host.message(message(`m${i}`))
    await t.drain()
    assert.equal(t.alarms.at(-1), due, 'not moved')
  }
  t.statuses.set('turn:turn-s1-1', { status: 'errored', error: { message: 'boom' } })
  t.clock.now = due
  await t.host.alarm()
  const v = t.host.view()
  assert.ok(v.ok)
  assert.equal(v.value.turns[0]?.status, 'failed', 'the watchdog ran at its deadline')
  // Its next deadline is from that look.
  assert.ok(t.host.nextAlarm()! >= due)
})

// --- A5 / S7: a zombie step -------------------------------------------------------------------

test('a step of a turn that is over - or of another phase - is told to stop', async () => {
  const t = testHost()
  await started(t)
  assert.equal(t.host.heartbeat({ turn: 1, k: 0 }, 'r', 'o', 1000).stop, false)
  assert.equal(t.host.heartbeat({ turn: 1, k: 1 }, 'r', 'o', 1000).stop, true, 'not its phase')
  // The watchdog fails turn 1; turn 2 runs. A step of turn 1 still alive must stop.
  t.statuses.set('turn:turn-s1-1', { status: 'errored' })
  await t.host.watchdog()
  t.host.message(message('two'))
  await t.drain()
  assert.equal(t.host.heartbeat({ turn: 1, k: 0 }, 'r', 'o', 1000).stop, true)
  assert.equal(t.host.appendEvents([], { turn: 1, k: 0 }).stop, true)
  assert.equal(t.host.heartbeat({ turn: 2, k: 0 }, 'r', 'o', 1000).stop, false)
  // A report of the phase's failure ends it: its step is told so too.
  t.host.turnOutcome(2, 0, { status: 'failed', error: 'x' })
  await t.drain()
  assert.equal(t.host.heartbeat({ turn: 2, k: 0 }, 'r', 'o', 1000).stop, true)
  // A child: over, waiting for a person, or on another phase.
  const u = testHost()
  await started(u)
  u.host.turnOutcome(1, 0, parkedResult([subagentCall('a')]))
  await u.drain()
  const wf = childWorkflowIdOf('s1', 'run-1', 'a')
  assert.equal(u.host.childStopping(wf, 0), false)
  assert.equal(u.host.childStopping(wf, 1), true)
  u.host.childOutcome(wf, 0, {
    status: 'parked',
    runId: 'c-run',
    attempt: 1,
    requests: [approval('cq')],
  })
  assert.equal(u.host.childStopping(wf, 0), true, 'waiting: nothing of it runs')
  assert.equal(u.host.appendEvents([], { child: wf, k: 0 }).stop, true)
})

test("a zombie's events do not land: none below its run's fence, none of a superseded run", () => {
  const t = testHost()
  t.host.create('s1', OPTIONS, message('hello'))
  const sql = sqlOf(t)
  const row = (runId: string, attempt: number, seq: number) =>
    eventRowOf(
      { type: 'step.started', runId, attempt, seq },
      { stream: 's1', turn: 1, attemptBase: 0 },
      10_000,
    )!
  bindRun(sql, { runId: 'r1', stream: 's1', turn: 1, runNo: 1, attemptBase: 0 })
  writeSnapshot(
    sql,
    { runId: 'r1', status: 'running', attempt: 1, plan: {} } as never,
    'checkpoint',
  )
  t.host.appendEvents([row('r1', 1, 1)], { turn: 1, k: 0 })
  assert.equal(fenceRun(sql, 'r1'), 2, 'a resume took the run')
  t.host.appendEvents([row('r1', 1, 2), row('r1', 2, 1)], { turn: 1, k: 0 })
  bindRun(sql, { runId: 'r2', stream: 's1', turn: 1, runNo: 2, attemptBase: 2 })
  assert.ok(supersedeRun(sql, 'r2'))
  t.host.appendEvents([row('r2', 1, 1)], { turn: 1, k: 0 })
  // A row of no run on record (a marker) is not a step's.
  t.host.appendEvents([markerRow({ kind: 'started', stream: 's1', turn: 9, body: {} })], {
    turn: 1,
  })
  const kept = eventsAfter(sql, 's1', START_CURSOR, 100).map((r) => {
    const e = JSON.parse(r.json) as { runId?: string; attempt?: number; seq?: number; type: string }
    return `${e.type} ${e.runId ?? ''}:${e.attempt ?? ''}:${e.seq ?? ''}`
  })
  assert.deepEqual(kept, ['step.started r1:1:1', 'step.started r1:2:1', 'turn.started ::'])
})

// --- A6: the lease rides on the event batches ---------------------------------------------------

test('an event batch renews the lease: a renew right after it makes no call of its own', async () => {
  const calls: string[] = []
  const t = testHost()
  t.host.create('s1', OPTIONS, message('hello'))
  t.host.leaseAcquire('r1', 'me', 1000)
  const port = {
    appendEvents: async (rows: never[], scope: never, lease?: never) => {
      calls.push(lease ? 'batch+lease' : 'batch')
      return t.host.appendEvents(rows, scope, lease)
    },
  } as unknown as ISessionPort
  let clock = 5000
  const writer = createEventWriter(port, {
    stream: 's1',
    turn: 1,
    attemptBase: 0,
    maxEventBytes: 10_000,
    flushMs: 10,
    scope: { turn: 1, k: 0 },
    onStop: () => {},
    lease: () => ({ runId: 'r1', owner: 'me', ttlMs: 1000 }),
    now: () => clock,
  })
  assert.equal(writer.renewedWithin(333), undefined, 'nothing renewed yet')
  writer.push({ type: 'step.started', runId: 'r1', attempt: 1, seq: 1 } as never)
  await writer.flush()
  assert.deepEqual(calls, ['batch+lease'])
  assert.equal(writer.renewedWithin(333), true, 'held, a moment ago')
  clock += 400
  assert.equal(writer.renewedWithin(333), undefined, 'too long ago: the renew calls')
  // The batch really renewed it: by the object's clock the lease runs until then + the TTL.
  const until = sqlOf(t)
    .exec<{ until: number }>("SELECT until FROM lease WHERE run_id = 'r1'")
    .one().until
  assert.equal(until, t.clock.now + 1000)
})

// --- A8: the idle end of a parked turn ------------------------------------------------------------

test('the idle timer ends a parked turn as stopped: its turn.ended, its items closed, its instance told', async () => {
  const t = testHost()
  t.host.create('s1', { ...OPTIONS, idleTimeoutMs: 10_000 }, message('hi'))
  await t.drain()
  t.host.turnOutcome(1, 0, parkedResult([approval('q1')]))
  await t.drain()
  t.clock.now = t.host.core.idleDeadline()!
  await t.host.alarm()
  const v = t.host.view()
  assert.ok(v.ok && v.value.status === 'ended')
  assert.equal(v.value.turns[0]?.status, 'stopped')
  assert.equal(types(t).at(-1), 'turn.ended')
  assert.equal(t.host.parkedItem('q1')?.state, 'cancelled')
  assert.deepEqual(t.effects.at(-1), {
    kind: 'event',
    workflow: 'turn',
    id: 'turn-s1-1',
    type: 'resume-1',
    payload: { stop: true },
  })
})

// --- S2 / S3: storage --------------------------------------------------------------------------

const tablesOf = (t: ITestHost): number =>
  sqlOf(t).exec<{ n: number }>("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table'").one()
    .n

test('an id nobody created leaves no storage: no table is made until a session is', async () => {
  const t = testHost()
  const h = t.host
  assert.equal(h.exists(), false)
  assert.deepEqual(h.view(), { ok: false, error: 'not_found' })
  assert.deepEqual(h.message(message('x')), { ok: false, error: 'not_found' })
  assert.deepEqual(h.answer({ requestId: 'q', value: {}, at: 1 }), {
    ok: false,
    error: 'not_found',
  })
  assert.deepEqual(h.stop({ at: 1 }), { ok: false, error: 'not_found' })
  assert.deepEqual(h.answerChild('w', { requestId: 'q', value: {}, at: 1 }), {
    ok: false,
    error: 'not_found',
  })
  assert.equal(h.parkedItem('q'), undefined)
  assert.deepEqual(h.calls('subagent'), [])
  assert.deepEqual(h.turnPhase(1, 0), { gone: true })
  assert.deepEqual(h.childPhase('w', 0), { gone: true })
  assert.equal(h.childStopping('w', 0), true)
  assert.equal(h.nextAlarm(), undefined)
  await h.alarm()
  await h.recover()
  await t.drain()
  assert.equal(tablesOf(t), 0, 'nothing written')
  h.create('s1', OPTIONS, message('hi'))
  assert.ok(tablesOf(t) > 0)
  assert.equal(h.exists(), true)
})

test("retention: an ended session's storage is deleted after SESSION_RETENTION_DAYS; its id is then unknown", async () => {
  const day = 86_400_000
  const t = testHost({ retentionMs: 30 * day })
  await started(t)
  t.host.stop({ end: true, at: 1 })
  t.host.turnOutcome(1, 0, { status: 'stopped' })
  await t.drain()
  const endedAt = t.clock.now
  assert.equal(t.host.nextAlarm(), endedAt + 30 * day)
  t.clock.now = endedAt + 30 * day - 1
  await t.host.alarm()
  assert.equal(t.deleted(), 0, 'not before its time')
  assert.ok(t.host.view().ok)
  t.clock.now = endedAt + 30 * day
  await t.host.alarm()
  assert.equal(t.deleted(), 1)
  assert.equal(t.host.exists(), false)
  assert.deepEqual(t.host.view(), { ok: false, error: 'not_found' })
  assert.equal(tablesOf(t), 0)
  // 0 keeps it for good.
  const u = testHost({ retentionMs: 0 })
  await started(u)
  u.host.stop({ end: true, at: 1 })
  u.host.turnOutcome(1, 0, { status: 'stopped' })
  await u.drain()
  assert.equal(u.host.nextAlarm(), undefined)
  u.clock.now += 3650 * day
  await u.host.alarm()
  assert.equal(u.deleted(), 0)
  // A session that has not ended is never deleted.
  const w = testHost({ retentionMs: 1 })
  await started(w)
  w.clock.now += 10 * day
  await w.host.alarm()
  assert.equal(w.deleted(), 0)
})

// --- S5: the RPC surface ------------------------------------------------------------------------

test('the RPC surface is an allowlist: every call the Worker and the steps make, nothing else', () => {
  // Every method a step calls (the compiler checks this list is ISessionPort's, all of it).
  const port: Record<keyof ISessionPort, true> = {
    started: true,
    appendEvents: true,
    bindRun: true,
    latestRunOfTurn: true,
    nextAttemptBase: true,
    supersedeRun: true,
    fenceRun: true,
    writeSnapshot: true,
    loadRun: true,
    appendJournal: true,
    loadJournal: true,
    leaseAcquire: true,
    heartbeat: true,
    leaseRelease: true,
    turnPhase: true,
    turnOutcome: true,
    steering: true,
    childPhase: true,
    childOutcome: true,
    childStopping: true,
    startNodeVisit: true,
    stopNodeVisit: true,
    writeStream: true,
    graphVersion: true,
    recordGraph: true,
    startGraph: true,
    turnMode: true,
    recordTurnMode: true,
  }
  const gateway = ['exists', 'owner', 'create', 'message', 'answer', 'answerChild', 'stop', 'view']
  const allowed = new Set<string>(RPC_METHODS)
  for (const name of [...Object.keys(port), ...gateway, 'parkedItem', 'calls']) {
    assert.ok(allowed.has(name), `${name} is callable`)
  }
  assert.equal(allowed.size, Object.keys(port).length + gateway.length + 2, 'and nothing more')
  for (const name of RPC_METHODS) {
    assert.equal(typeof SessionHost.prototype[name], 'function', name)
  }
  for (const internal of [
    'drain',
    'alarm',
    'watchdog',
    'recover',
    'nextAlarm',
    'retentionDeadline',
    'fetch',
    'settle',
    'schedule',
    'drainOnce',
    'retain',
    'stopping',
    'heardOf',
  ]) {
    assert.ok(!allowed.has(internal), `${internal} is not callable`)
  }
})
