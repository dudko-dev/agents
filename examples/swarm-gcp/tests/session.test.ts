// The session on Firestore (src/session.ts, src/host.ts) against the emulator, with the tasks
// played by the test: what each transition writes (the state, the markers, the parked items, the
// children) and which tasks it asks for (the outbox), in order - and what keeps a session from
// getting stuck: the outbox's retries and its sweep, the timer, the watchdog, retention.
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import {
  childWorkflowIdOf,
  pipelineNodeWorkflowIdOf,
  pipelineWorkflowIdOf,
  START_CURSOR,
  SUBAGENT_MARKER_SEQ,
  subagentWorkflowIdOf,
  type IChildParked,
  type IPipelineNodeInput,
  type ISessionView,
} from 'swarm-shared'
import { OUTBOX_MAX_ATTEMPTS, PHASE_MAX_REDRIVES } from '../src/host.ts'
import type { ISessionMeta } from '../src/session.ts'
import { eventsAfter, leaseAcquire, bindRun } from '../src/store.ts'
import {
  approval,
  closeStores,
  completed,
  message,
  OPTIONS,
  parkedResult,
  pipelineCall,
  SKIP,
  subagentCall,
  testSwarm,
  USAGE,
  type ITestSwarm,
} from './helpers/store.ts'
import { until } from './helpers/time.ts'

const it = (name: string, fn: () => Promise<void>) => test(name, { skip: SKIP }, fn)

after(closeStores)

const types = async (t: ITestSwarm, stream = 's1'): Promise<string[]> =>
  (await eventsAfter(t.paths, stream, START_CURSOR, 1000)).map(
    (r) => (JSON.parse(r.json) as { type: string }).type,
  )

const started = async (t: ITestSwarm, first = 'hello', options = OPTIONS, retentionMs = 0) => {
  assert.deepEqual(await t.swarm.create('s1', options, retentionMs, message(first)), {
    ok: true,
    value: true,
  })
}

const view = async (t: ITestSwarm, sessionId = 's1'): Promise<ISessionView> => {
  const v = await t.swarm.view(sessionId)
  assert.ok(v.ok, 'the session is there')
  return v.value
}

const meta = async (t: ITestSwarm, sessionId = 's1'): Promise<ISessionMeta> =>
  (await t.paths.session(sessionId).get()).data() as ISessionMeta

const taskNames = (t: ITestSwarm, kind?: string): string[] =>
  t.queue.tasks.filter((x) => !kind || x.path === `/tasks/${kind}`).map((x) => x.name)

const documents = async (t: ITestSwarm): Promise<number> => {
  let n = 0
  const walk = async (colls: FirebaseFirestore.CollectionReference[]): Promise<void> => {
    for (const c of colls) {
      for (const ref of await c.listDocuments()) {
        n += 1
        await walk(await ref.listCollections())
      }
    }
  }
  await walk(await t.db.listCollections())
  return n
}

it('create starts the first turn: one task per phase, named by session, turn and phase', async () => {
  const t = testSwarm()
  await started(t)
  assert.deepEqual(
    t.queue.tasks.filter((x) => x.path === '/tasks/turn'),
    [
      {
        queue: 'turns',
        name: 'turn-s1-1-0',
        path: '/tasks/turn',
        body: { sessionId: 's1', turn: 1, k: 0 },
      },
    ],
  )
  const phase = await t.swarm.core.turnPhase('s1', 1, 0)
  assert.ok('input' in phase)
  assert.equal(phase.input.input, 'hello')
  assert.equal(phase.stopping, false)
  assert.deepEqual(await t.swarm.core.turnPhase('s1', 1, 1), { gone: true }, 'not a phase yet')
  assert.deepEqual(await t.swarm.core.turnPhase('s1', 2, 0), { gone: true })
  // A create of a session that exists changes nothing.
  await t.swarm.create('s1', OPTIONS, 0, message('again'))
  assert.equal(taskNames(t, 'turn').length, 1)
  assert.equal((await view(t)).turn, 1)
})

it('a turn completes: turn.ended, the history, the next queued message becomes the next turn', async () => {
  const t = testSwarm()
  await started(t)
  assert.deepEqual(await t.swarm.message('s1', message('second')), { ok: true, value: 'queued' })
  assert.deepEqual(await t.swarm.message('s1', message('second')), {
    ok: true,
    value: 'duplicate',
  })
  assert.deepEqual(await t.swarm.turnOutcome('s1', 1, 0, completed('hi there')), {
    applied: 'completed',
  })
  const v = await view(t)
  assert.equal(v.status, 'running')
  assert.equal(v.turn, 2)
  assert.deepEqual(v.history, [
    { role: 'user', content: 'hello' },
    { role: 'assistant', content: 'hi there' },
  ])
  assert.deepEqual(await types(t), ['turn.ended'])
  assert.deepEqual(taskNames(t, 'turn'), ['turn-s1-1-0', 'turn-s1-2-0'])
  // A retried report of the same phase is a no-op.
  assert.deepEqual(await t.swarm.turnOutcome('s1', 1, 0, completed('again')), {
    applied: 'completed',
  })
  assert.deepEqual(await t.swarm.core.turnPhase('s1', 1, 0), { applied: 'completed' })
  assert.equal((await types(t)).length, 1)
  assert.equal((await view(t)).history[1]?.content, 'hi there')
})

it('transitions that meet are serialized: every one of them is applied, none lost', async () => {
  const t = testSwarm()
  await started(t)
  // Six processes at once: five messages and the turn's outcome.
  const results = await Promise.all([
    ...['a', 'b', 'c', 'd', 'e'].map((id) => t.swarm.message('s1', message(`m-${id}`))),
    t.swarm.turnOutcome('s1', 1, 0, completed('one')),
  ])
  assert.ok(results.every((r) => ('ok' in r ? r.ok : r.applied === 'completed')))
  const v = await view(t)
  // Whatever order they committed in: the turn ended once, and all five messages are in a turn or
  // in the queue.
  assert.equal((await types(t)).filter((x) => x === 'turn.ended').length, 1)
  const taken = v.running?.messageIds.length ?? 0
  assert.equal(taken + v.queued.length, 5)
  assert.equal(v.dropped, 0)
  assert.equal(taskNames(t, 'turn').filter((n) => n === 'turn-s1-2-0').length, 1)
})

it('a parked turn records its items; the answers resume it as the next phase of the same turn', async () => {
  const t = testSwarm()
  await started(t)
  await t.swarm.turnOutcome('s1', 1, 0, parkedResult([approval('p1'), approval('p2')]))
  assert.equal((await t.swarm.parkedItem('s1', 'p1'))?.state, 'pending')
  assert.equal((await t.swarm.parkedItem('s1', 'p1'))?.answeredBy, 'client')
  assert.equal((await view(t)).status, 'parked')
  await t.swarm.answer('s1', { requestId: 'p1', value: { approved: true }, at: 1 })
  assert.equal(taskNames(t, 'turn').length, 1, 'half the answers: nothing goes on')
  // An answer of the wrong shape is refused by the reducer (the authority) too.
  await t.swarm.answer('s1', { requestId: 'p2', value: { approved: 'yes' }, at: 1 })
  assert.equal(taskNames(t, 'turn').length, 1)
  await t.swarm.answer('s1', { requestId: 'p2', value: { approved: false }, at: 1 })
  assert.deepEqual(t.queue.tasks.filter((x) => x.path === '/tasks/turn')[1], {
    queue: 'turns',
    name: 'turn-s1-1-1',
    path: '/tasks/turn',
    body: { sessionId: 's1', turn: 1, k: 1 },
  })
  assert.equal((await t.swarm.parkedItem('s1', 'p1'))?.state, 'answered')
  const phase = await t.swarm.core.turnPhase('s1', 1, 1)
  assert.ok('input' in phase)
  assert.deepEqual(Object.keys(phase.input.answers ?? {}).sort(), ['p1', 'p2'])
  // The phase before is not the one that runs any more.
  assert.deepEqual(await t.swarm.core.turnPhase('s1', 1, 0), { applied: 'parked' })
  await t.swarm.turnOutcome('s1', 1, 1, completed('done', 'run-1', 2))
  assert.deepEqual(await types(t), ['turn.ended'])
})

it('stop while running: the attempt hears it in its heartbeat; while parked: the turn ends at once', async () => {
  const t = testSwarm()
  await started(t)
  const port = t.swarm.port('s1')
  assert.equal((await port.heartbeat({ turn: 1, k: 0 }, 'r', 'o', 1000)).stop, false)
  await t.swarm.message('s1', message('queued'))
  await t.swarm.stop('s1', { at: 1 })
  assert.equal((await port.heartbeat({ turn: 1, k: 0 }, 'r', 'o', 1000)).stop, true)
  assert.equal((await port.appendEvents([], { turn: 1, k: 0 })).stop, true)
  const phase = await t.swarm.core.turnPhase('s1', 1, 0)
  assert.ok('input' in phase && phase.stopping)
  await t.swarm.turnOutcome('s1', 1, 0, { status: 'stopped', runId: 'run-1' })
  let v = await view(t)
  assert.equal(v.status, 'idle')
  assert.equal(v.turn, 1, 'the queued message was dropped')

  await t.swarm.message('s1', message('two'))
  await t.swarm.turnOutcome('s1', 2, 0, parkedResult([approval('q1')], 'run-2'))
  const tasks = t.queue.tasks.length
  await t.swarm.stop('s1', { at: 2 })
  v = await view(t)
  assert.equal(v.status, 'idle')
  assert.equal(v.turns.at(-1)?.status, 'stopped')
  assert.equal((await t.swarm.parkedItem('s1', 'q1'))?.state, 'cancelled')
  assert.deepEqual(await types(t), ['turn.ended', 'turn.ended'])
  // Nothing runs while a turn is parked: there is nobody to tell (and no task for it).
  assert.deepEqual(
    t.queue.tasks.slice(tasks).filter((x) => x.path !== '/tasks/timer'),
    [],
  )
})

it('an attempt of a phase that is not the current one is told to stop (a zombie)', async () => {
  const t = testSwarm()
  await started(t)
  const port = t.swarm.port('s1')
  assert.equal((await port.heartbeat({ turn: 1, k: 0 }, 'r', 'o', 1000)).stop, false)
  assert.equal(
    (await port.heartbeat({ turn: 1, k: 1 }, 'r', 'o', 1000)).stop,
    true,
    'not this phase',
  )
  assert.equal(
    (await port.heartbeat({ turn: 2, k: 0 }, 'r', 'o', 1000)).stop,
    true,
    'not this turn',
  )
  await t.swarm.turnOutcome('s1', 1, 0, parkedResult([approval('p1')]))
  assert.equal(
    (await port.heartbeat({ turn: 1, k: 0 }, 'r', 'o', 1000)).stop,
    true,
    'parked: nothing runs',
  )
  await t.swarm.answer('s1', { requestId: 'p1', value: { approved: true }, at: 1 })
  assert.equal(
    (await port.heartbeat({ turn: 1, k: 0 }, 'r', 'o', 1000)).stop,
    true,
    'the phase before',
  )
  assert.equal((await port.appendEvents([], { turn: 1, k: 0 })).stop, true)
  assert.equal((await port.heartbeat({ turn: 1, k: 1 }, 'r', 'o', 1000)).stop, false)
  // An outcome for a phase that is not the one that runs (a number nobody was given) is not
  // taken, whatever it says: the turn is still running.
  assert.deepEqual(await t.swarm.turnOutcome('s1', 1, 2, completed('not this phase')), {
    applied: 'gone',
  })
  assert.equal((await view(t)).status, 'running')
  await t.swarm.turnOutcome('s1', 1, 1, completed('done'))
  assert.equal(
    (await port.heartbeat({ turn: 1, k: 1 }, 'r', 'o', 1000)).stop,
    true,
    'the turn is over',
  )
  // A report of the phase before changes nothing now.
  assert.deepEqual(await t.swarm.turnOutcome('s1', 1, 0, completed('late')), { applied: 'parked' })
  assert.deepEqual(await t.swarm.turnOutcome('s1', 1, 5, completed('never')), { applied: 'gone' })
})

it('stop with end ends the session once nothing runs; later calls are refused as ended', async () => {
  const t = testSwarm()
  await started(t)
  await t.swarm.stop('s1', { end: true, at: 1 })
  assert.equal((await view(t)).status, 'stopping')
  await t.swarm.turnOutcome('s1', 1, 0, { status: 'stopped' })
  assert.equal((await view(t)).status, 'ended')
  assert.deepEqual(await t.swarm.message('s1', message('late')), { ok: false, error: 'ended' })
  assert.deepEqual(await t.swarm.answer('s1', { requestId: 'x', value: {}, at: 1 }), {
    ok: false,
    error: 'ended',
  })
  assert.deepEqual(await t.swarm.stop('s1', { at: 1 }), { ok: false, error: 'ended' })
})

it('an id nobody created: not found on every call, and NOT ONE document is written for it', async () => {
  const t = testSwarm()
  assert.equal(await t.swarm.exists('ghost'), false)
  assert.deepEqual(await t.swarm.message('ghost', message('x')), { ok: false, error: 'not_found' })
  assert.deepEqual(await t.swarm.view('ghost'), { ok: false, error: 'not_found' })
  assert.deepEqual(await t.swarm.stop('ghost', { at: 1 }), { ok: false, error: 'not_found' })
  assert.deepEqual(await t.swarm.answer('ghost', { requestId: 'x', value: {}, at: 1 }), {
    ok: false,
    error: 'not_found',
  })
  assert.deepEqual(await t.swarm.answerChild('ghost', 'w', { requestId: 'x', value: {}, at: 1 }), {
    ok: false,
    error: 'not_found',
  })
  assert.equal(await t.swarm.parkedItem('ghost', 'x'), undefined)
  assert.deepEqual(await t.swarm.calls('ghost', 'subagent'), [])
  // What a task with a made-up session would call.
  assert.deepEqual(await t.swarm.core.beginAttempt('ghost', 'turn:1', 0), { applied: 'gone' })
  assert.deepEqual(await t.swarm.core.turnPhase('ghost', 1, 0), { gone: true })
  assert.deepEqual(await t.swarm.turnOutcome('ghost', 1, 0, completed('x')), { applied: 'gone' })
  assert.deepEqual(await t.swarm.core.childPhase('ghost', 'subagent-ghost-r-i', 0), { gone: true })
  assert.deepEqual(
    await t.swarm.childOutcome('ghost', 'subagent-ghost-r-i', 0, { status: 'stopped' }),
    { applied: 'gone' },
  )
  assert.equal(await t.swarm.core.turnStopping('ghost', 1, 0), true)
  await t.swarm.timer('ghost', 1)
  await t.swarm.drain('ghost')
  await t.swarm.watchdog('ghost')
  assert.equal(await t.swarm.purge('ghost'), false)
  assert.equal(await t.swarm.core.redrive('ghost', { turn: 1, k: 0 }), false)
  assert.equal(await documents(t), 0)
})

it('subagent calls: a child each (within the caps), markers in the parked slot, the answers resume the turn', async () => {
  const t = testSwarm()
  await started(t)
  await t.swarm.turnOutcome(
    's1',
    1,
    0,
    parkedResult([subagentCall('a'), subagentCall('b'), subagentCall('c')]),
  )
  const wa = subagentWorkflowIdOf('s1', 'run-1', 'a')
  const wb = subagentWorkflowIdOf('s1', 'run-1', 'b')
  assert.deepEqual(
    t.queue.tasks.filter((x) => x.path === '/tasks/child').map((x) => [x.name, x.body]),
    [
      [`child-${wa}-0`, { sessionId: 's1', workflowId: wa, k: 0 }],
      [`child-${wb}-0`, { sessionId: 's1', workflowId: wb, k: 0 }],
    ],
    'the third call is past the per-round cap: no child',
  )
  assert.equal((await meta(t)).live, 2)
  assert.equal((await t.swarm.parkedItem('s1', 'a'))?.answeredBy, 'subagent')
  assert.equal((await t.swarm.parkedItem('s1', 'a'))?.childId, wa)
  assert.deepEqual(
    (await t.swarm.calls('s1', 'subagent')).map((r) => r.itemId),
    ['a', 'b', 'c'],
  )
  const phase = await t.swarm.core.childPhase('s1', wa, 0)
  assert.ok('input' in phase && phase.kind === 'subagent')
  assert.equal(phase.input.stream, 's1/a')
  // A task of a phase the child is not on has nothing to run.
  assert.deepEqual(await t.swarm.core.childPhase('s1', wa, 1), { gone: true })
  // The children end in another order than they started.
  await t.swarm.childOutcome('s1', wb, 0, completed('b says') as never)
  await t.swarm.childOutcome('s1', wa, 0, { status: 'failed', error: 'no' })
  const rows = await eventsAfter(t.paths, 's1', START_CURSOR, 100)
  assert.deepEqual(
    rows.map((r) => [
      r.cursor.seq - SUBAGENT_MARKER_SEQ,
      (JSON.parse(r.json) as { type: string }).type,
    ]),
    [
      [0, 'subagent.started'],
      [1, 'subagent.started'],
      [1_048_576, 'subagent.ended'],
      [1_048_577, 'subagent.ended'],
    ],
  )
  assert.deepEqual(await types(t, 's1/b'), ['turn.ended'], "the child's own stream ends")
  assert.equal((await meta(t)).live, 0)
  assert.equal(taskNames(t, 'turn').at(-1), 'turn-s1-1-1')
  const next = await t.swarm.core.turnPhase('s1', 1, 1)
  assert.ok('input' in next)
  assert.deepEqual(next.input.answers?.b?.value, { output: 'b says' })
  assert.match(
    String((next.input.answers?.c?.value as { error: string }).error),
    /at most 2 subagent calls/,
  )
  // A finished child takes nothing more.
  assert.deepEqual(await t.swarm.childOutcome('s1', wb, 0, completed('again') as never), {
    applied: 'completed',
  })
  assert.deepEqual(await t.swarm.core.childPhase('s1', wb, 0), { applied: 'completed' })
})

const childParked = (requestId: string, runId = 'run-child'): IChildParked => ({
  status: 'parked',
  runId,
  attempt: 1,
  requests: [approval(requestId)],
})

it("a child waits for a person: its items are the session's, owned by it; the answers resume the same run", async () => {
  const t = testSwarm()
  await started(t)
  await t.swarm.turnOutcome('s1', 1, 0, parkedResult([subagentCall('a')]))
  const wa = childWorkflowIdOf('s1', 'run-1', 'a')
  await t.swarm.childOutcome('s1', wa, 0, {
    ...childParked('x1'),
    requests: [approval('x1'), approval('x2')],
  })
  const item = (await t.swarm.parkedItem('s1', 'x1'))!
  assert.equal(item.sessionId, 's1')
  assert.equal(item.turn, 1, "in the parent's turn")
  assert.deepEqual(item.owner, { workflowId: wa, itemId: 'a' })
  assert.equal((await view(t)).parked?.waiting?.[0]?.workflowId, wa)
  assert.deepEqual((await types(t)).slice(-1), ['subagent.waiting'])
  assert.equal((await meta(t)).live, 0, 'a child that waits does not work')
  assert.equal(
    await t.swarm.core.childStopping('s1', wa, 0),
    true,
    'nothing of it runs while it waits',
  )
  const resumes = () => taskNames(t, 'child').filter((n) => n.endsWith('-1'))
  // Partial: still waiting.
  await t.swarm.answerChild('s1', wa, { requestId: 'x1', value: { approved: true }, at: 1 })
  assert.deepEqual(resumes(), [])
  // A wrong shape is refused by the child's wait (the authority).
  await t.swarm.answerChild('s1', wa, { requestId: 'x2', value: { yes: 1 }, at: 1 })
  assert.deepEqual(resumes(), [])
  await t.swarm.answerChild('s1', wa, { requestId: 'x2', value: { approved: false }, at: 1 })
  assert.deepEqual(resumes(), [`child-${wa}-1`])
  assert.equal((await t.swarm.parkedItem('s1', 'x1'))?.state, 'answered')
  assert.deepEqual((await types(t)).slice(-1), ['subagent.resumed'])
  const phase = await t.swarm.core.childPhase('s1', wa, 1)
  assert.ok('input' in phase)
  assert.deepEqual(Object.keys(phase.answers ?? {}).sort(), ['x1', 'x2'])
  assert.deepEqual(await t.swarm.core.childPhase('s1', wa, 0), { applied: 'parked' })
  await t.swarm.childOutcome('s1', wa, 1, completed('child done', 'run-child', 2) as never)
  assert.deepEqual((await types(t)).slice(-1), ['subagent.ended'])
  assert.deepEqual(
    await t.swarm.answerChild('s1', wa, { requestId: 'x1', value: { approved: true }, at: 1 }),
    { ok: false, error: 'child_ended' },
  )
  // A child the session does not have takes no answer.
  assert.deepEqual(await t.swarm.answerChild('s1', 'nope', { requestId: 'x', value: {}, at: 1 }), {
    ok: false,
    error: 'child_ended',
  })
})

it('a stop while a child waits ends it at once and closes its items; a working one is told by its heartbeat', async () => {
  const t = testSwarm()
  await started(t)
  await t.swarm.turnOutcome('s1', 1, 0, parkedResult([subagentCall('a'), subagentCall('b')]))
  const wa = childWorkflowIdOf('s1', 'run-1', 'a')
  const wb = childWorkflowIdOf('s1', 'run-1', 'b')
  await t.swarm.childOutcome('s1', wa, 0, childParked('x1'))
  assert.equal(await t.swarm.core.childStopping('s1', wb, 0), false)
  await t.swarm.stop('s1', { at: 1 })
  assert.equal((await t.swarm.parkedItem('s1', 'x1'))?.state, 'cancelled')
  assert.deepEqual(await types(t, 's1/a'), ['turn.ended'])
  assert.equal(await t.swarm.core.childStopping('s1', wb, 0), true)
  assert.equal((await t.swarm.port('s1').heartbeat({ child: wb, k: 0 }, 'r', 'o', 1000)).stop, true)
  const phase = await t.swarm.core.childPhase('s1', wb, 0)
  assert.ok('input' in phase && phase.stopping)
  // Its stopped outcome ends its stream.
  await t.swarm.childOutcome('s1', wb, 0, { status: 'stopped' })
  assert.deepEqual(await types(t, 's1/b'), ['turn.ended'])
  assert.equal((await meta(t)).live, 0)
})

const nodeInput = (pipelineId: string, nodeId: string, visit: number): IPipelineNodeInput =>
  ({
    sessionId: 's1',
    turn: 1,
    itemId: 'p',
    pipeline: 'review',
    workflowId: pipelineNodeWorkflowIdOf(pipelineId, nodeId, visit),
    stream: `s1/p/${nodeId}/${visit}`,
    node: { id: nodeId },
    input: { visit, from: [] },
    options: { turnTimeoutMs: 1, heartbeatTimeoutMs: 1, maxTurnAttempts: 1 },
  }) as unknown as IPipelineNodeInput

it('a pipeline call: a task that replays it; its visits settle into ONE log, in the order the session took them', async () => {
  const t = testSwarm()
  await started(t)
  await t.swarm.turnOutcome('s1', 1, 0, parkedResult([pipelineCall('p')]))
  const wp = pipelineWorkflowIdOf('s1', 'run-1', 'p')
  assert.deepEqual(
    t.queue.tasks.filter((x) => x.path === '/tasks/pipeline'),
    [
      {
        queue: 'control',
        name: `pipeline-${wp}-0`,
        path: '/tasks/pipeline',
        body: { sessionId: 's1', workflowId: wp },
      },
    ],
  )
  const a = nodeInput(wp, 'a', 1)
  const b = nodeInput(wp, 'b', 1)
  assert.deepEqual(await t.swarm.startNodeVisit('s1', wp, a), { started: true })
  assert.deepEqual(await t.swarm.startNodeVisit('s1', wp, a), { started: true }, 'started once')
  assert.deepEqual(await t.swarm.startNodeVisit('s1', wp, b), { started: true })
  assert.deepEqual(await t.swarm.startNodeVisit('s1', 'pipeline-s1-none', a), { started: false })
  assert.equal(taskNames(t, 'child').length, 2)
  assert.equal((await meta(t)).live, 3)
  // Both visits end at once: the log has ONE order, and a task per entry.
  await Promise.all([
    t.swarm.childOutcome('s1', b.workflowId, 0, {
      status: 'completed',
      runId: 'rb',
      attempt: 1,
      text: 'B',
      usage: USAGE,
    }),
    t.swarm.childOutcome('s1', a.workflowId, 0, { status: 'failed', error: 'no' }),
  ])
  const rec = (await t.swarm.core.pipeline('s1', wp))!
  assert.deepEqual(
    rec.settled.map((e) => e.n),
    [1, 2],
  )
  assert.deepEqual(rec.settled.map((e) => e.workflowId).sort(), [a.workflowId, b.workflowId].sort())
  assert.deepEqual(taskNames(t, 'pipeline'), [
    `pipeline-${wp}-0`,
    `pipeline-${wp}-1`,
    `pipeline-${wp}-2`,
  ])
  assert.deepEqual(await types(t, a.stream), ['turn.ended'])
  // A stop of the session: the pipeline's log gets it, in its place.
  await t.swarm.stop('s1', { at: 1 })
  const stopped = (await t.swarm.core.pipeline('s1', wp))!
  assert.equal(stopped.child.state, 'stopping')
  assert.deepEqual(
    stopped.settled.map((e) => Boolean(e.stop)),
    [false, false, true],
  )
  // The definition is kept at the first replay; a later one is not taken.
  assert.deepEqual(await t.swarm.core.definePipeline('s1', wp, { nodes: [1] }), { nodes: [1] })
  assert.deepEqual(await t.swarm.core.definePipeline('s1', wp, { nodes: [2] }), { nodes: [1] })
  await t.swarm.childOutcome('s1', wp, 0, { status: 'stopped', runs: 2, usage: USAGE })
  assert.equal((await meta(t)).live, 0)
  assert.deepEqual(await types(t, 's1/p'), ['turn.ended'], "the pipeline's own stream ends")
})

// --- the outbox ---------------------------------------------------------------------------------

it('the outbox: an effect that fails is retried later, in order; a start that keeps failing fails its turn', async () => {
  const t = testSwarm()
  t.queue.failNext(1)
  await started(t)
  assert.equal(taskNames(t).length, 0)
  const at = (await meta(t)).outboxAt
  assert.ok(at !== undefined && at > t.clock.now, 'the session says when its outbox is due')
  await t.swarm.message('s1', message('two'))
  assert.equal(taskNames(t).length, 0, 'nothing overtakes the failed one')
  t.clock.now += 120_000
  await t.swarm.drain('s1')
  assert.equal(taskNames(t, 'turn')[0], 'turn-s1-1-0')
  assert.equal((await meta(t)).outboxAt, undefined, 'nothing left to make')

  // A start given up after OUTBOX_MAX_ATTEMPTS: its turn fails (the session is not left
  // "running" for a task that never existed), and the session takes the next message.
  const u = testSwarm()
  u.queue.failNext(OUTBOX_MAX_ATTEMPTS)
  await u.swarm.create('s2', OPTIONS, 0, message('hi'))
  for (let i = 0; i < OUTBOX_MAX_ATTEMPTS; i++) {
    u.clock.now += 120_000
    await u.swarm.drain('s2')
  }
  assert.equal(taskNames(u, 'turn').length, 0)
  const v = await view(u, 's2')
  assert.equal(v.status, 'idle')
  assert.equal(v.turns[0]?.status, 'failed')
  assert.match(String(v.turns[0]?.error), /could not be enqueued/)
  assert.deepEqual(await types(u, 's2'), ['turn.ended'])
  u.clock.now += 120_000
  await u.swarm.drain('s2')
  assert.equal(taskNames(u, 'turn').length, 0, 'given up: it is not made late')
  await u.swarm.message('s2', message('two'))
  assert.deepEqual(taskNames(u, 'turn'), ['turn-s2-2-0'])
})

// A replay that was still going when its pipeline ended must not leave a visit nobody waits for.
it('a pipeline that has ended starts no visit; nor does one of a session that ended', async () => {
  const t = testSwarm()
  await started(t)
  await t.swarm.turnOutcome('s1', 1, 0, parkedResult([pipelineCall('p')]))
  const wp = pipelineWorkflowIdOf('s1', 'run-1', 'p')
  await t.swarm.childOutcome('s1', wp, 0, {
    status: 'failed',
    error: 'its replay kept failing',
    runs: 0,
    usage: USAGE,
  } as never)
  const live = (await meta(t)).live
  assert.deepEqual(await t.swarm.startNodeVisit('s1', wp, nodeInput(wp, 'a', 1)), {
    started: false,
  })
  assert.equal(taskNames(t, 'child').length, 0)
  assert.equal((await meta(t)).live, live, 'no child was added')
  assert.equal((await t.paths.children('s1').get()).size, 1, 'the pipeline alone')
})

// Several processes drain one outbox, and share an effect's count of failures.
it('a start is not given up for a failure of this drainer when another made the task meanwhile', async () => {
  // The other drainer enqueued the task AND deleted the effect while this one's call failed.
  const t = testSwarm()
  t.queue.failNext(OUTBOX_MAX_ATTEMPTS - 1)
  await started(t)
  for (let i = 1; i < OUTBOX_MAX_ATTEMPTS - 1; i++) {
    t.clock.now += 120_000
    await t.swarm.drain('s1')
  }
  const outbox = async () => (await t.paths.outbox('s1').get()).docs
  assert.equal(((await outbox())[0]!.data() as { attempts: number }).attempts, 11)
  const real = t.queue.enqueue
  t.queue.enqueue = async (task) => {
    t.queue.enqueue = real
    await real(task)
    await (await outbox())[0]!.ref.delete()
    throw new Error('this call timed out')
  }
  t.clock.now += 120_000
  await t.swarm.drain('s1')
  assert.deepEqual(taskNames(t, 'turn'), ['turn-s1-1-0'])
  assert.equal((await view(t)).status, 'running', 'not failed')

  // The other drainer enqueued the task and has not deleted the effect yet: the queue says so.
  const u = testSwarm()
  u.queue.failNext(OUTBOX_MAX_ATTEMPTS - 1)
  await u.swarm.create('s2', OPTIONS, 0, message('hi'))
  for (let i = 1; i < OUTBOX_MAX_ATTEMPTS - 1; i++) {
    u.clock.now += 120_000
    await u.swarm.drain('s2')
  }
  const realU = u.queue.enqueue
  u.queue.enqueue = async (task) => {
    u.queue.enqueue = realU
    await realU(task)
    throw new Error('this call timed out')
  }
  u.clock.now += 120_000
  await u.swarm.drain('s2')
  assert.equal((await view(u, 's2')).status, 'running', 'not failed')
  assert.equal((await u.paths.outbox('s2').get()).size, 0, 'the effect is done')
  assert.equal((await meta(u, 's2')).outboxAt, undefined)
})

it('a task that is not a start (a resume) is NEVER given up: it is retried until it is made', async () => {
  const t = testSwarm()
  await started(t)
  await t.swarm.turnOutcome('s1', 1, 0, parkedResult([approval('p1')]))
  t.queue.failNext(OUTBOX_MAX_ATTEMPTS * 3)
  await t.swarm.answer('s1', { requestId: 'p1', value: { approved: true }, at: 1 })
  // The answer's own drain was the first try.
  for (let i = 1; i < OUTBOX_MAX_ATTEMPTS * 3; i++) {
    t.clock.now += 120_000
    await t.swarm.drain('s1')
  }
  assert.ok(!taskNames(t, 'turn').includes('turn-s1-1-1'))
  assert.equal((await view(t)).status, 'running', 'the turn did not fail')
  t.clock.now += 120_000
  await t.swarm.drain('s1')
  assert.ok(taskNames(t, 'turn').includes('turn-s1-1-1'), 'made at last')
})

it('a process that dies between its commit and its drain: the sweep of another makes the effects', async () => {
  const t = testSwarm()
  // The first process commits the session and its first turn, then hangs in its drain forever.
  t.queue.hold()
  void t.swarm.create('s1', OPTIONS, 0, message('hello'))
  await until('the session is committed', async () => (await t.paths.session('s1').get()).exists)
  assert.equal(t.queue.tasks.length, 0)
  const m = await meta(t)
  assert.ok(m.outboxAt !== undefined, 'the commit left the outbox marked')
  // Another process (a new queue client over the same store).
  const other = testSwarm({
    of: { ...t, queue: (await import('./helpers/store.ts')).memoryQueue() },
  })
  assert.deepEqual(await other.swarm.sweep(), { drained: 0, timers: 0, purged: 0 }, 'not due yet')
  other.clock.now = m.outboxAt!
  const swept = await other.swarm.sweep()
  assert.equal(swept.drained, 1)
  assert.deepEqual(
    other.queue.tasks.filter((x) => x.path === '/tasks/turn').map((x) => x.name),
    ['turn-s1-1-0'],
  )
  assert.equal((await meta(other)).outboxAt, undefined)
  assert.equal((await other.swarm.sweep()).drained, 0)
})

// --- the timer, the watchdog, retention -----------------------------------------------------------

it('the idle timer ends a session after SESSION_IDLE_TIMEOUT_MS without work - never while a turn or a child works', async () => {
  const t = testSwarm()
  await started(t, 'hi', { ...OPTIONS, idleTimeoutMs: 10_000 })
  const timers = () => t.queue.tasks.filter((x) => x.path === '/tasks/timer')
  // While the turn runs the only deadline is the watchdog's.
  assert.equal(timers().length, 1)
  assert.equal(timers()[0]!.at, (await meta(t)).watchdogAt)
  await t.swarm.turnOutcome('s1', 1, 0, parkedResult([subagentCall('a')]))
  await t.swarm.childOutcome(
    's1',
    childWorkflowIdOf('s1', 'run-1', 'a'),
    0,
    completed('x') as never,
  )
  await t.swarm.turnOutcome('s1', 1, 1, completed('done', 'run-1', 2))
  const m = await meta(t)
  assert.equal(m.watchdogAt, undefined, 'nothing works: no watchdog')
  const idleAt = m.idleSince + 10_000
  // The idle deadline is earlier than the watchdog's timer that is still on its way: its own task.
  assert.equal(m.timerAt, idleAt)
  assert.equal(timers().at(-1)!.at, idleAt)
  t.clock.now = idleAt - 1
  await t.swarm.timer('s1', idleAt)
  assert.equal((await view(t)).status, 'idle', 'a moment early: not yet')
  assert.equal((await meta(t)).timerAt, idleAt, 'and armed again')
  assert.equal(timers().at(-1)!.at, idleAt)
  assert.notEqual(timers().at(-1)!.name, timers().at(-2)!.name, 'under a new name')
  t.clock.now = idleAt
  await t.swarm.timer('s1', idleAt)
  assert.equal((await view(t)).status, 'ended')
  // The watchdog's old timer arrives later: nothing to do.
  t.clock.now = timers()[0]!.at!
  await t.swarm.timer('s1', timers()[0]!.at)
  assert.equal((await view(t)).status, 'ended')
})

it('a session that goes idle while its turn is parked ends as a stop with end would end it', async () => {
  const t = testSwarm()
  await started(t, 'hi', { ...OPTIONS, idleTimeoutMs: 5000 })
  await t.swarm.turnOutcome('s1', 1, 0, parkedResult([approval('p1')]))
  t.clock.now = (await meta(t)).idleSince + 5000
  await t.swarm.timer('s1')
  const v = await view(t)
  assert.equal(v.status, 'ended')
  assert.equal(v.turns[0]?.status, 'stopped')
  assert.equal((await t.swarm.parkedItem('s1', 'p1'))?.state, 'cancelled')
  assert.deepEqual(await types(t), ['turn.ended'])
})

it('one timer task is on its way per session, however many transitions move its deadline later', async () => {
  const t = testSwarm()
  await t.swarm.create('s1', { ...OPTIONS, idleTimeoutMs: 60_000 }, 0)
  const timers = () => t.queue.tasks.filter((x) => x.path === '/tasks/timer')
  assert.equal(timers().length, 1, 'the idle deadline')
  const idleAt = timers()[0]!.at!
  for (let i = 0; i < 4; i++) {
    t.clock.now += 1000
    await t.swarm.message('s1', message(`m${i}`))
    await t.swarm.turnOutcome('s1', i + 1, 0, completed('ok'))
  }
  // Each turn armed the watchdog once it started (an earlier deadline than the idle one) - but a
  // deadline that only moves later arms nothing.
  const armed = timers().length
  t.clock.now += 1000
  await t.swarm.message('s1', message('x'))
  await t.swarm.message('s1', message('y'))
  assert.equal(timers().length, armed)
  // The first timer arrives early for today's deadline: nothing ends, the right one is armed.
  t.clock.now = idleAt
  await t.swarm.timer('s1', idleAt)
  assert.notEqual((await view(t)).status, 'ended')
})

it('the watchdog: a silent phase whose task is gone is enqueued again under a new name; out of attempts, it fails', async () => {
  const t = testSwarm({ leaseTtlMs: 1000 })
  await started(t)
  await t.swarm.watchdog('s1')
  assert.deepEqual(taskNames(t, 'turn'), ['turn-s1-1-0'], 'just started: left alone')
  t.clock.now += 3001
  // Silent, but its task still waits in the queue: Cloud Tasks will deliver it.
  await t.swarm.watchdog('s1')
  assert.deepEqual(taskNames(t, 'turn'), ['turn-s1-1-0'])
  // The task is gone (dropped) - or it was handed to a worker that says nothing.
  t.queue.states.set('turn-s1-1-0', 'absent')
  await t.swarm.watchdog('s1')
  assert.deepEqual(taskNames(t, 'turn'), ['turn-s1-1-0', 'turn-s1-1-0-r1'])
  // The redrive says which one it is: it is the phase's task from now on.
  assert.deepEqual(t.queue.tasks.at(-1)?.body, { sessionId: 's1', turn: 1, k: 0, r: 1 })
  // The task it replaced shows up after all (it was only slow): answered, done, not counted.
  assert.deepEqual(await t.swarm.core.beginAttempt('s1', 'turn:1', 0), { applied: 'superseded' })
  assert.deepEqual(await t.swarm.core.beginAttempt('s1', 'turn:1', 0, 0), {
    applied: 'superseded',
  })
  assert.equal((await t.swarm.core.phaseOf('s1', 'turn:1', 0))?.attempts ?? 0, 0)
  // Heard of again (the redrive counts): no second one at once.
  await t.swarm.watchdog('s1')
  assert.equal(taskNames(t, 'turn').length, 2)
  // An attempt that holds the run's lease is heard of through it.
  t.queue.states.set('turn-s1-1-0-r1', 'running')
  await bindRun(t.paths, { runId: 'run-1', stream: 's1', turn: 1, runNo: 1, attemptBase: 0 })
  t.clock.now += 3001
  await leaseAcquire(t.paths, 's1', 'run-1', 'owner', 1000, () => t.clock.now)
  await t.swarm.watchdog('s1')
  assert.equal(taskNames(t, 'turn').length, 2, 'its lease was renewed a moment ago')
  // Silent again, and its attempts ran out: the turn fails.
  for (let i = 0; i < OPTIONS.maxTurnAttempts; i++) {
    assert.ok('attempts' in (await t.swarm.core.beginAttempt('s1', 'turn:1', 0, 1)))
  }
  // Silent - but a worker still holds the task's request: that attempt was counted when it
  // began and is not over (it may be waiting for the store). Enqueued again, not failed.
  t.clock.now += 3001
  await t.swarm.watchdog('s1')
  assert.equal((await view(t)).status, 'running')
  assert.equal(taskNames(t, 'turn').at(-1), 'turn-s1-1-0-r2')
  // Every task of the phase is gone: its attempts are spent.
  t.queue.states.set('turn-s1-1-0-r1', 'absent')
  t.queue.states.set('turn-s1-1-0-r2', 'absent')
  t.clock.now += 3001
  await t.swarm.watchdog('s1')
  const v = await view(t)
  assert.equal(v.turns[0]?.status, 'failed')
  assert.match(String(v.turns[0]?.error), /attempts ran out/)
  assert.equal((await meta(t)).watchdogAt, undefined)
})

// A task the worker refuses before it counts an attempt (a body it cannot take) is never an
// attempt: the watchdog would enqueue it for ever.
it('the watchdog: a phase enqueued again and again without one attempt that counted fails in the end', async () => {
  const t = testSwarm({ leaseTtlMs: 1000 })
  await started(t)
  for (let n = 1; n <= PHASE_MAX_REDRIVES; n++) {
    t.queue.states.set(n === 1 ? 'turn-s1-1-0' : `turn-s1-1-0-r${n - 1}`, 'absent')
    t.clock.now += 3001
    await t.swarm.watchdog('s1')
    assert.equal(taskNames(t, 'turn').at(-1), `turn-s1-1-0-r${n}`)
    assert.equal((await view(t)).status, 'running')
  }
  t.queue.states.set(`turn-s1-1-0-r${PHASE_MAX_REDRIVES}`, 'absent')
  t.clock.now += 3001
  await t.swarm.watchdog('s1')
  assert.equal(taskNames(t, 'turn').length, PHASE_MAX_REDRIVES + 1, 'no more')
  assert.equal((await view(t)).turns[0]?.status, 'failed')
})

// The watchdog judged a phase and fails it a moment later: only that phase.
it('failRunning fails the phase it was asked about, never the one the turn went on to', async () => {
  const t = testSwarm()
  await started(t)
  await t.swarm.turnOutcome('s1', 1, 0, parkedResult([approval('p')]))
  await t.swarm.answer('s1', { requestId: 'p', value: { approved: true }, at: 1 })
  // The turn runs its phase 1 now.
  assert.deepEqual(await t.swarm.core.failRunning('s1', 1, 0, 'late'), { applied: 'gone' })
  assert.deepEqual(await t.swarm.core.failRunning('s1', 2, 1, 'late'), { applied: 'gone' })
  assert.equal((await view(t)).status, 'running')
  assert.deepEqual(await t.swarm.core.failRunning('s1', 1, 1, 'its attempts ran out'), {
    applied: 'failed',
  })
  assert.equal((await view(t)).turns[0]?.status, 'failed')
})

it('the watchdog looks at an absolute deadline: transitions do not postpone it', async () => {
  const t = testSwarm({ leaseTtlMs: 1000 })
  await started(t)
  const at = (await meta(t)).watchdogAt!
  assert.equal(at, t.clock.now + 5000)
  for (let i = 0; i < 5; i++) {
    t.clock.now += 500
    await t.swarm.message('s1', message(`m${i}`))
  }
  assert.equal((await meta(t)).watchdogAt, at)
  t.queue.states.set('turn-s1-1-0', 'absent')
  t.clock.now = at
  await t.swarm.timer('s1', at)
  assert.ok(taskNames(t, 'turn').includes('turn-s1-1-0-r1'), 'it looked')
  assert.equal((await meta(t)).watchdogAt, at + 5000, 'and set its next look')
})

it('the watchdog: a child that went silent is enqueued again; a pipeline that is behind is replayed again', async () => {
  const t = testSwarm({ leaseTtlMs: 1000 })
  await started(t)
  await t.swarm.turnOutcome('s1', 1, 0, parkedResult([subagentCall('a'), pipelineCall('p')]))
  const wa = childWorkflowIdOf('s1', 'run-1', 'a')
  const wp = pipelineWorkflowIdOf('s1', 'run-1', 'p')
  t.queue.states.set(`child-${wa}-0`, 'absent')
  t.queue.states.set(`pipeline-${wp}-0`, 'absent')
  t.clock.now += 3001
  await t.swarm.watchdog('s1')
  assert.ok(taskNames(t, 'child').includes(`child-${wa}-0-r1`))
  // A pipeline's redrive is named by the redrive alone, not by what had settled then.
  assert.ok(taskNames(t, 'pipeline').includes(`pipeline-${wp}-r1`))
  // The pipeline's replay ran: it is not behind any more.
  await t.swarm.core.advancedPipeline('s1', wp, 0, 0)
  t.queue.states.set(`pipeline-${wp}-r1`, 'absent')
  t.clock.now += 3001
  const before = taskNames(t, 'pipeline').length
  await t.swarm.watchdog('s1')
  assert.equal(taskNames(t, 'pipeline').length, before)
  // The child's attempts ran out: it fails, and its item is answered with the failure.
  assert.deepEqual(t.queue.tasks.find((x) => x.name === `child-${wa}-0-r1`)?.body, {
    sessionId: 's1',
    workflowId: wa,
    k: 0,
    r: 1,
  })
  for (let i = 0; i < OPTIONS.maxTurnAttempts; i++) {
    await t.swarm.core.beginAttempt('s1', `child:${wa}`, 0, 1)
  }
  t.queue.states.set(`child-${wa}-0-r1`, 'absent')
  t.clock.now += 3001
  await t.swarm.watchdog('s1')
  assert.deepEqual(await t.swarm.core.childPhase('s1', wa, 0), { applied: 'failed' })
})

// Something settles between the redrive and the watchdog's next look: the redrive's task must
// still be found (it is named by the redrive, not by the count of what had settled).
it('the watchdog finds the task it enqueued for a pipeline after more of the pipeline settled', async () => {
  const t = testSwarm({ leaseTtlMs: 1000 })
  await started(t)
  await t.swarm.turnOutcome('s1', 1, 0, parkedResult([pipelineCall('p')]))
  const wp = pipelineWorkflowIdOf('s1', 'run-1', 'p')
  t.queue.states.set(`pipeline-${wp}-0`, 'absent')
  t.clock.now += 3001
  await t.swarm.watchdog('s1')
  assert.deepEqual(taskNames(t, 'pipeline'), [`pipeline-${wp}-0`, `pipeline-${wp}-r1`])
  // A stop settles into the pipeline's log: its own task, which is lost too.
  await t.swarm.stop('s1', { end: false, at: 1 })
  const after = taskNames(t, 'pipeline')
  assert.equal(after.at(-1), `pipeline-${wp}-1`)
  t.queue.states.set(`pipeline-${wp}-1`, 'absent')
  t.clock.now += 3001
  await t.swarm.watchdog('s1')
  assert.deepEqual(taskNames(t, 'pipeline'), after, 'the redrive still waits in its queue')
  // Once that one is gone too, the pipeline is enqueued again.
  t.queue.states.set(`pipeline-${wp}-r1`, 'absent')
  t.clock.now += 3001
  await t.swarm.watchdog('s1')
  assert.equal(taskNames(t, 'pipeline').at(-1), `pipeline-${wp}-r2`)
})

it('retention: an ended session is deleted - every document under it - and its id answers as one never used', async () => {
  const t = testSwarm()
  const DAY = 86_400_000
  await started(t, 'hello', OPTIONS, 2 * DAY)
  await t.swarm.turnOutcome('s1', 1, 0, parkedResult([subagentCall('a'), approval('p')]))
  await t.swarm.childOutcome(
    's1',
    childWorkflowIdOf('s1', 'run-1', 'a'),
    0,
    completed('x') as never,
  )
  await t.swarm.core.started('s1', 1, { input: 'hello' })
  // Another session, which must stay.
  await t.swarm.create('s2', OPTIONS, 2 * DAY, message('other'))
  assert.equal(await t.swarm.purge('s1'), false, 'not ended')
  await t.swarm.stop('s1', { end: true, at: 1 })
  const m = await meta(t)
  assert.equal(m.ended, true)
  assert.equal(m.expireAt, m.endedAt! + 2 * DAY)
  assert.equal(await t.swarm.purge('s1'), false, 'not yet')
  assert.ok((await documents(t)) > 10)
  // The retention deadline is the session's timer: armed by the one that was on its way.
  const timers = () => t.queue.tasks.filter((x) => x.path === '/tasks/timer')
  const onItsWay = timers().at(-1)!
  t.clock.now = onItsWay.at!
  await t.swarm.timer('s1', onItsWay.at)
  assert.equal(timers().at(-1)?.at, m.expireAt)
  assert.ok((await t.paths.session('s1').get()).exists, 'not deleted before its time')
  t.clock.now = m.expireAt!
  // From its deadline on the id is gone, whether the purge has run or not.
  assert.equal(await t.swarm.exists('s1'), false)
  assert.deepEqual(await t.swarm.view('s1'), { ok: false, error: 'not_found' })
  assert.deepEqual(await t.swarm.message('s1', message('late')), { ok: false, error: 'not_found' })
  assert.equal(await t.swarm.parkedItem('s1', 'p'), undefined)
  await t.swarm.timer('s1', m.expireAt)
  assert.equal((await t.paths.session('s1').get()).exists, false)
  for (const sub of await t.paths.session('s1').listCollections()) {
    assert.equal((await sub.listDocuments()).length, 0, sub.id)
  }
  // The other session is untouched.
  assert.equal((await view(t, 's2')).status, 'running')
  assert.equal(await t.swarm.purge('s1'), false, 'again: nothing to do')
})

it('the sweep purges ended sessions past their retention and runs the timers that never came', async () => {
  const t = testSwarm()
  await t.swarm.create('s1', { ...OPTIONS, idleTimeoutMs: 1000 }, 1000)
  // The idle timer's task is lost (the queue dropped it): five minutes late, the sweep runs it.
  t.clock.now += 1000 + 300_000
  assert.deepEqual(await t.swarm.sweep(), { drained: 0, timers: 1, purged: 0 })
  assert.equal((await meta(t)).ended, true)
  // And its retention's is lost too.
  t.clock.now += 1000
  const swept = await t.swarm.sweep()
  assert.equal(swept.purged, 1)
  assert.equal(await documents(t), 0)
})

it('a session with no retention (0) is kept: no deadline, no purge', async () => {
  const t = testSwarm()
  await t.swarm.create('s1', OPTIONS, 0)
  await t.swarm.stop('s1', { end: true, at: 1 })
  const m = await meta(t)
  assert.equal(m.ended, true)
  assert.equal(m.expireAt, undefined)
  t.clock.now += 400 * 86_400_000
  assert.equal(await t.swarm.purge('s1'), false)
  assert.equal((await view(t)).status, 'ended')
})

it('the state survives its size: a history larger than a document', async () => {
  const t = testSwarm()
  await t.swarm.create(
    's1',
    { ...OPTIONS, historyMaxChars: 5_000_000 },
    0,
    message('q'.repeat(30_000)),
  )
  await t.swarm.turnOutcome('s1', 1, 0, completed('я'.repeat(900_000)))
  const v = await view(t)
  assert.equal(v.history[1]?.content.length, 900_000)
  // The turn.ended marker carries the answer: cut to fit a document, and it says so.
  const ended = JSON.parse(
    (await eventsAfter(t.paths, 's1', START_CURSOR, 10)).at(-1)!.json,
  ) as Record<string, unknown>
  assert.equal(ended.type, 'turn.ended')
  assert.equal(ended.status, 'completed')
  assert.equal(ended.truncated, true)
  assert.ok(String(ended.text).length < 100_000)
  assert.ok((await t.paths.blob('s1', 'state').collection('parts').get()).size >= 4)
  // The session's own document stays small (it is the hot one).
  const size = JSON.stringify((await t.paths.session('s1').get()).data()).length
  assert.ok(size < 2000, `${size} bytes`)
})
