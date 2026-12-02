// The session on DynamoDB (src/session.ts, src/host.ts) against DynamoDB Local, with the messages
// played by the test: what each transition writes (the state, the markers, the parked items, the
// children) and which messages it asks for (the outbox), in order - and what keeps a session from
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
import { ScanCommand } from '@aws-sdk/client-dynamodb'
import {
  deleteItem,
  getItem,
  putItem,
  query,
  sweepShardOf,
  type IColl,
  type IRef,
} from '../src/dynamo.ts'
import { OUTBOX_MAX_ATTEMPTS, PHASE_MAX_REDRIVES } from '../src/host.ts'
import {
  PARK_MAX_OPEN,
  STOP_WRITES_MAX,
  SWEEP_BACKOFF_MS,
  TIMER_LATE_MS,
  TIMER_MESSAGE_MAX_MS,
  type ISessionMeta,
} from '../src/session.ts'
import { eventsAfter, leaseAcquire, leaseRenew, bindRun } from '../src/store.ts'
import {
  approval,
  closeStores,
  completed,
  memoryQueue,
  message,
  OPTIONS,
  parkedResult,
  pipelineCall,
  sentTransactions,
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
  (await getItem<ISessionMeta>(t.db, t.paths.session(sessionId)))!

const taskNames = (t: ITestSwarm, kind?: string): string[] =>
  t.queue.tasks.filter((x) => !kind || x.task === kind).map((x) => x.name)

// Every item of the table, whatever its key.
const documents = async (t: ITestSwarm): Promise<number> => {
  let n = 0
  let start: Record<string, never> | undefined
  do {
    const out = await t.db.client.send(
      new ScanCommand({
        TableName: t.db.table,
        Select: 'COUNT',
        ConsistentRead: true,
        ...(start ? { ExclusiveStartKey: start } : {}),
      }),
    )
    n += out.Count ?? 0
    start = out.LastEvaluatedKey as Record<string, never> | undefined
  } while (start)
  return n
}

it('create starts the first turn: one task per phase, named by session, turn and phase', async () => {
  const t = await testSwarm()
  await started(t)
  assert.deepEqual(
    t.queue.tasks.filter((x) => x.task === 'turn'),
    [
      {
        queue: 'turns',
        name: 'turn-s1-1-0',
        task: 'turn',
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
  const t = await testSwarm()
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
  const t = await testSwarm()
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
  const t = await testSwarm()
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
  assert.deepEqual(t.queue.tasks.filter((x) => x.task === 'turn')[1], {
    queue: 'turns',
    name: 'turn-s1-1-1',
    task: 'turn',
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
  const t = await testSwarm()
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
    t.queue.tasks.slice(tasks).filter((x) => x.task !== 'timer'),
    [],
  )
})

it('an attempt of a phase that is not the current one is told to stop (a zombie)', async () => {
  const t = await testSwarm()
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
  const t = await testSwarm()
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
  const t = await testSwarm()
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
  const t = await testSwarm()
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
    t.queue.tasks.filter((x) => x.task === 'child').map((x) => [x.name, x.body]),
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
  const t = await testSwarm()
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
  const t = await testSwarm()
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
  const t = await testSwarm()
  await started(t)
  await t.swarm.turnOutcome('s1', 1, 0, parkedResult([pipelineCall('p')]))
  const wp = pipelineWorkflowIdOf('s1', 'run-1', 'p')
  assert.deepEqual(
    t.queue.tasks.filter((x) => x.task === 'pipeline'),
    [
      {
        queue: 'control',
        name: `pipeline-${wp}-0`,
        task: 'pipeline',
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

// Two transitions of one session end while the first one's effects are still being sent: the second
// drain must not read the rows the first has not deleted yet and send them again (SQS keeps both
// copies). Each send is held until both transitions are in, so the drains overlap on any machine.
it('the outbox: drains of one session in one process never send an effect twice', async () => {
  const t = await testSwarm()
  await started(t)
  await t.swarm.turnOutcome('s1', 1, 0, parkedResult([pipelineCall('p')]))
  const wp = pipelineWorkflowIdOf('s1', 'run-1', 'p')
  const a = nodeInput(wp, 'a', 1)
  const b = nodeInput(wp, 'b', 1)
  await t.swarm.startNodeVisit('s1', wp, a)
  await t.swarm.startNodeVisit('s1', wp, b)
  const send = t.queue.send
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  t.queue.send = async (task) => {
    await gate
    return send(task)
  }
  const both = Promise.all([
    t.swarm.childOutcome('s1', b.workflowId, 0, {
      status: 'completed',
      runId: 'rb',
      attempt: 1,
      text: 'B',
      usage: USAGE,
    }),
    t.swarm.childOutcome('s1', a.workflowId, 0, { status: 'failed', error: 'no' }),
  ])
  await until('both visits are in the log', async () =>
    (await t.swarm.core.pipeline('s1', wp))?.settled.length === 2 ? true : undefined,
  )
  release()
  await both
  assert.deepEqual(taskNames(t, 'pipeline'), [
    `pipeline-${wp}-0`,
    `pipeline-${wp}-1`,
    `pipeline-${wp}-2`,
  ])
})

it('the outbox: an effect that fails is retried later, in order; a start that keeps failing fails its turn', async () => {
  const t = await testSwarm()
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
  const u = await testSwarm()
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
  assert.match(String(v.turns[0]?.error), /could not be sent/)
  assert.deepEqual(await types(u, 's2'), ['turn.ended'])
  u.clock.now += 120_000
  await u.swarm.drain('s2')
  assert.equal(taskNames(u, 'turn').length, 0, 'given up: it is not made late')
  await u.swarm.message('s2', message('two'))
  assert.deepEqual(taskNames(u, 'turn'), ['turn-s2-2-0'])
})

// A replay that was still going when its pipeline ended must not leave a visit nobody waits for.
it('a pipeline that has ended starts no visit; nor does one of a session that ended', async () => {
  const t = await testSwarm()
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
  assert.equal((await query(t.db, t.paths.children('s1'))).length, 1, 'the pipeline alone')
})

// Several processes drain one outbox, and share an effect's count of failures.
it('a start is not given up for a failure of this drainer when another made the message meanwhile', async () => {
  // The other drainer sent the message AND deleted the effect while this one's call failed.
  const t = await testSwarm()
  t.queue.failNext(OUTBOX_MAX_ATTEMPTS - 1)
  await started(t)
  for (let i = 1; i < OUTBOX_MAX_ATTEMPTS - 1; i++) {
    t.clock.now += 120_000
    await t.swarm.drain('s1')
  }
  const outbox = () => query<{ attempts: number }>(t.db, t.paths.outbox('s1'))
  assert.equal((await outbox())[0]!.data.attempts, 11)
  const real = t.queue.send
  t.queue.send = async (task) => {
    t.queue.send = real
    await real(task)
    await deleteItem(t.db, (await outbox())[0]!.ref)
    throw new Error('this call timed out')
  }
  t.clock.now += 120_000
  await t.swarm.drain('s1')
  assert.deepEqual(taskNames(t, 'turn'), ['turn-s1-1-0'])
  assert.equal((await view(t)).status, 'running', 'not failed')
})

// SQS knows no names: an effect made twice (two drainers, a drain after a crash) is two messages.
// The session's own records make the second one harmless.
it('an effect made twice is two messages - and the second changes nothing', async () => {
  const t = await testSwarm()
  t.queue.hold()
  void t.swarm.create('s1', OPTIONS, 0, message('hello'))
  await until('the session is committed', () => getItem(t.db, t.paths.session('s1')))
  // Two other processes drain the same outbox at the same moment.
  const queue = memoryQueue()
  const a = await testSwarm({ of: { ...t, queue } })
  const b = await testSwarm({ of: { ...t, queue } })
  await Promise.all([a.swarm.drain('s1'), b.swarm.drain('s1')])
  const turns = queue.tasks.filter((x) => x.task === 'turn')
  assert.ok(turns.length >= 1 && turns.length <= 2, `${turns.length} messages`)
  // Whichever is delivered second: the phase has its outcome by then.
  assert.ok('attempts' in (await a.swarm.core.beginAttempt('s1', 'turn:1', 0)))
  await a.swarm.turnOutcome('s1', 1, 0, completed('once'))
  assert.deepEqual(await b.swarm.core.beginAttempt('s1', 'turn:1', 0), { applied: 'completed' })
  assert.deepEqual(await types(a), ['turn.ended'])
})

it('a task that is not a start (a resume) is NEVER given up: it is retried until it is made', async () => {
  const t = await testSwarm()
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
  const t = await testSwarm()
  // The first process commits the session and its first turn, then hangs in its drain forever.
  t.queue.hold()
  void t.swarm.create('s1', OPTIONS, 0, message('hello'))
  await until('the session is committed', () => getItem(t.db, t.paths.session('s1')))
  assert.equal(t.queue.tasks.length, 0)
  const m = await meta(t)
  assert.ok(m.outboxAt !== undefined, 'the commit left the outbox marked')
  assert.ok(m.due !== undefined && m.due <= m.outboxAt!, 'and the session in the sweep index')
  // Another process (a new queue client over the same store).
  const other = await testSwarm({ of: { ...t, queue: memoryQueue() } })
  assert.deepEqual(await other.swarm.sweep(), { drained: 0, timers: 0, purged: 0 }, 'not due yet')
  other.clock.now = m.outboxAt!
  const swept = await other.swarm.sweep()
  assert.equal(swept.drained, 1)
  assert.deepEqual(
    other.queue.tasks.filter((x) => x.task === 'turn').map((x) => x.name),
    ['turn-s1-1-0'],
  )
  assert.equal((await meta(other)).outboxAt, undefined)
  assert.equal((await other.swarm.sweep()).drained, 0)
})

// --- the timer, the watchdog, retention -----------------------------------------------------------

it('the idle timer ends a session after SESSION_IDLE_TIMEOUT_MS without work - never while a turn or a child works', async () => {
  const t = await testSwarm()
  await started(t, 'hi', { ...OPTIONS, idleTimeoutMs: 10_000 })
  const timers = () => t.queue.tasks.filter((x) => x.task === 'timer')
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
  // The idle deadline is earlier than the watchdog's timer that is still on its way: its own
  // message.
  assert.equal(m.timerAt, idleAt)
  assert.equal(timers().at(-1)!.at, idleAt)
  t.clock.now = idleAt - 1
  await t.swarm.timer('s1', idleAt)
  assert.equal((await view(t)).status, 'idle', 'a moment early: not yet')
  assert.equal((await meta(t)).timerAt, idleAt, 'and armed again')
  assert.equal(timers().at(-1)!.at, idleAt)
  assert.notEqual(timers().at(-1)!.name, timers().at(-2)!.name, 'a message of its own')
  t.clock.now = idleAt
  await t.swarm.timer('s1', idleAt)
  assert.equal((await view(t)).status, 'ended')
  // The watchdog's old timer arrives later: nothing to do.
  t.clock.now = timers()[0]!.at!
  await t.swarm.timer('s1', timers()[0]!.at)
  assert.equal((await view(t)).status, 'ended')
  const done = await meta(t)
  assert.equal(done.timerAt, undefined, 'nothing is due any more')
  assert.equal(done.due, undefined, 'and the session is out of the sweep index')
  assert.equal(done.sweep, undefined)
})

it('a session that goes idle while its turn is parked ends as a stop with end would end it', async () => {
  const t = await testSwarm()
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

it('one timer message is on its way per session, however many transitions move its deadline later', async () => {
  const t = await testSwarm()
  await t.swarm.create('s1', { ...OPTIONS, idleTimeoutMs: 60_000 }, 0)
  const timers = () => t.queue.tasks.filter((x) => x.task === 'timer')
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

// SQS delays a message by 15 minutes at most: a deadline further away has NO message. It is
// stored, and the sweep runs it when it comes.
it('a deadline further than a message can carry has no message: the sweep runs it when it is due', async () => {
  const t = await testSwarm()
  const DAY = 86_400_000
  await t.swarm.create('s1', { ...OPTIONS, idleTimeoutMs: DAY }, 0)
  const timers = () => t.queue.tasks.filter((x) => x.task === 'timer')
  assert.equal(timers().length, 0, 'no message for a day ahead')
  const m = await meta(t)
  assert.equal(m.timerAt, m.idleSince + DAY, 'the deadline is stored')
  assert.equal(m.due, m.timerAt! + TIMER_LATE_MS, 'and indexed for the sweep')
  // A deadline a message CAN carry gets one (the last moment it can).
  const u = await testSwarm()
  await u.swarm.create('s2', { ...OPTIONS, idleTimeoutMs: TIMER_MESSAGE_MAX_MS }, 0)
  assert.equal(u.queue.tasks.filter((x) => x.task === 'timer').length, 1)
  // Before its time the sweep leaves it alone.
  t.clock.now = m.timerAt! - 1
  assert.deepEqual(await t.swarm.sweep(), { drained: 0, timers: 0, purged: 0 })
  assert.equal((await view(t)).status, 'idle')
  // At its time (and the little the sweep leaves a message to come first): run.
  t.clock.now = m.timerAt! + TIMER_LATE_MS
  assert.deepEqual(await t.swarm.sweep(), { drained: 0, timers: 1, purged: 0 })
  assert.equal((await view(t)).status, 'ended')
  assert.equal((await meta(t)).due, undefined)
})

// A deadline that moved LATER while it had no message: the sweep comes for the old one, finds
// nothing due, and the new one is stored.
it('a far deadline that moved later is found again by the sweep at its new time', async () => {
  const t = await testSwarm()
  const DAY = 86_400_000
  await t.swarm.create('s1', { ...OPTIONS, idleTimeoutMs: DAY }, 0)
  const first = (await meta(t)).timerAt!
  t.clock.now += 3_600_000
  await t.swarm.message('s1', message('hi'))
  await t.swarm.turnOutcome('s1', 1, 0, completed('ok'))
  const idleSince = (await meta(t)).idleSince
  t.clock.now = first + TIMER_LATE_MS
  await t.swarm.sweep()
  assert.equal((await view(t)).status, 'idle', 'the old deadline ends nothing')
  assert.equal((await meta(t)).timerAt, idleSince + DAY, 'the new one is stored')
  t.clock.now = idleSince + DAY + TIMER_LATE_MS
  await t.swarm.sweep()
  assert.equal((await view(t)).status, 'ended')
})

it('the watchdog: a silent phase with nothing in its queue is sent again as its next generation; out of attempts, it fails', async () => {
  const t = await testSwarm({ leaseTtlMs: 1000 })
  await started(t)
  await t.swarm.watchdog('s1')
  assert.deepEqual(taskNames(t, 'turn'), ['turn-s1-1-0'], 'just started: left alone')
  t.clock.now += 3001
  // Silent, but messages WAIT in its queue (the workers are behind): SQS will deliver it.
  t.queue.waiting.turns = 3
  await t.swarm.watchdog('s1')
  assert.deepEqual(taskNames(t, 'turn'), ['turn-s1-1-0'])
  // Nothing waits: the message is gone (purged, dead-lettered) - or it was handed to a worker
  // that says nothing.
  t.queue.waiting.turns = 0
  await t.swarm.watchdog('s1')
  assert.deepEqual(taskNames(t, 'turn'), ['turn-s1-1-0', 'turn-s1-1-0-r1'])
  // The redrive says which one it is: it is the phase's message from now on.
  assert.deepEqual(t.queue.tasks.at(-1)?.body, { sessionId: 's1', turn: 1, k: 0, r: 1 })
  // The message it replaced shows up after all (it was only slow): done, not counted.
  assert.deepEqual(await t.swarm.core.beginAttempt('s1', 'turn:1', 0), { applied: 'superseded' })
  assert.deepEqual(await t.swarm.core.beginAttempt('s1', 'turn:1', 0, 0), {
    applied: 'superseded',
  })
  assert.equal((await t.swarm.core.phaseOf('s1', 'turn:1', 0))?.attempts ?? 0, 0)
  // Heard of again (the redrive counts): no second one at once.
  await t.swarm.watchdog('s1')
  assert.equal(taskNames(t, 'turn').length, 2)
  // An attempt that holds the run's lease is heard of through it (its holder's clock: a guess
  // that at worst sends a message nobody needed).
  await bindRun(t.paths, { runId: 'run-1', stream: 's1', turn: 1, runNo: 1, attemptBase: 0 })
  t.clock.now += 3001
  await leaseAcquire(t.paths, 's1', 'run-1', 'owner', 1000, () => t.clock.now)
  const lease = t.paths.lease('s1', 'run-1')
  await putItem(t.db, lease, { ...(await getItem(t.db, lease))!, at: t.clock.now })
  await t.swarm.watchdog('s1')
  assert.equal(taskNames(t, 'turn').length, 2, 'its lease was renewed a moment ago')
  // A failed attempt's message waits out its backoff: not silence either.
  t.clock.now += 3001
  await t.swarm.core.deferPhase('s1', 'turn:1', 0, t.clock.now + 60_000)
  t.clock.now += 3001
  await t.swarm.watchdog('s1')
  assert.equal(taskNames(t, 'turn').length, 2, 'it is on its way back')
  // Past the backoff and silent, attempts left: sent again.
  t.clock.now += 60_000 + 3001
  await t.swarm.watchdog('s1')
  assert.equal(taskNames(t, 'turn').at(-1), 'turn-s1-1-0-r2')
  // Its attempts ran out, and nobody was heard of since: sent again all the same - it is the
  // DELIVERY that fails the phase, after it looked at the record and watched the lease (worker.ts
  // `failUnlessRecorded`); a guess from clocks fails nothing (review M5).
  for (let i = 0; i < OPTIONS.maxTurnAttempts; i++) {
    assert.ok('attempts' in (await t.swarm.core.beginAttempt('s1', 'turn:1', 0, 2)))
  }
  t.clock.now += 3001
  await t.swarm.watchdog('s1')
  assert.equal(taskNames(t, 'turn').at(-1), 'turn-s1-1-0-r3')
  assert.equal((await view(t)).status, 'running')
  // The delivery finds the attempts over and nothing alive: it fails the phase.
  const over = await t.swarm.core.beginAttempt('s1', 'turn:1', 0, 3)
  assert.ok('attempts' in over && over.attempts > over.max)
  await t.swarm.turnOutcome('s1', 1, 0, { status: 'failed', error: 'its 3 attempts ran out' })
  assert.equal((await view(t)).turns[0]?.status, 'failed')
  assert.equal((await meta(t)).watchdogAt, undefined)
})

// Review M5: the watchdog's "heard of" is the lease's `at` by its HOLDER's clock, the phase's by
// the worker's - a guess. A holder whose clock is behind looks silent while it renews: the
// watchdog sends its message again (harmless: the delivery is told `busy`) - and never fails it.
it('the watchdog never fails a phase whose run an attempt holds and renews, however its clock looks', async () => {
  const clock = { now: 1_000_000 }
  let renewing = false
  const t = await testSwarm({
    leaseTtlMs: 1000,
    time: {
      clock,
      // While the watchdog watches the lease, its holder renews it (its clock is an hour behind).
      sleep: async (ms) => {
        clock.now += ms
        if (renewing)
          await leaseRenew(t.paths, 's1', 'run-1', 'holder', 1000, 0, () => clock.now - 3_600_000)
      },
    },
  })
  await started(t)
  await bindRun(t.paths, { runId: 'run-1', stream: 's1', turn: 1, runNo: 1, attemptBase: 0 })
  await leaseAcquire(
    t.paths,
    's1',
    'run-1',
    'holder',
    1000,
    () => clock.now,
    () => clock.now - 3_600_000,
  )
  renewing = true
  for (let n = 1; n <= PHASE_MAX_REDRIVES; n++) {
    clock.now += 3001
    await t.swarm.watchdog('s1')
  }
  assert.equal(taskNames(t, 'turn').length, PHASE_MAX_REDRIVES + 1, 'sent again: a guess')
  clock.now += 3001
  await t.swarm.watchdog('s1')
  assert.equal((await view(t)).status, 'running', 'alive: not failed')
  // The holder dies: its lease stands still for a TTL under the watchdog's own watch.
  renewing = false
  clock.now += 3001
  await t.swarm.watchdog('s1')
  assert.equal((await view(t)).turns[0]?.status, 'failed')
})

// Lesson 5: an attempt that is alive is not a failed one. The count of attempts is over the
// limit - but a delivery began a moment ago: the watchdog fails nothing.
it('the watchdog never fails a phase somebody was heard of a moment ago, whatever its count', async () => {
  const t = await testSwarm({ leaseTtlMs: 1000 })
  await started(t)
  t.clock.now += 3001
  for (let i = 0; i < OPTIONS.maxTurnAttempts + 2; i++) {
    await t.swarm.core.beginAttempt('s1', 'turn:1', 0)
  }
  await t.swarm.watchdog('s1')
  assert.equal((await view(t)).status, 'running')
  assert.deepEqual(taskNames(t, 'turn'), ['turn-s1-1-0'])
})

// A message the worker refuses before it counts an attempt is never an attempt: the watchdog
// would send it for ever.
it('the watchdog: a phase sent again and again without one attempt that counted fails in the end', async () => {
  const t = await testSwarm({ leaseTtlMs: 1000 })
  await started(t)
  for (let n = 1; n <= PHASE_MAX_REDRIVES; n++) {
    t.clock.now += 3001
    await t.swarm.watchdog('s1')
    assert.equal(taskNames(t, 'turn').at(-1), `turn-s1-1-0-r${n}`)
    assert.equal((await view(t)).status, 'running')
  }
  t.clock.now += 3001
  await t.swarm.watchdog('s1')
  assert.equal(taskNames(t, 'turn').length, PHASE_MAX_REDRIVES + 1, 'no more')
  assert.equal((await view(t)).turns[0]?.status, 'failed')
})

// The watchdog judged a phase and fails it a moment later: only that phase.
it('failRunning fails the phase it was asked about, never the one the turn went on to', async () => {
  const t = await testSwarm()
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
  const t = await testSwarm({ leaseTtlMs: 1000 })
  await started(t)
  const at = (await meta(t)).watchdogAt!
  assert.equal(at, t.clock.now + 5000)
  for (let i = 0; i < 5; i++) {
    t.clock.now += 500
    await t.swarm.message('s1', message(`m${i}`))
  }
  assert.equal((await meta(t)).watchdogAt, at)
  t.clock.now = at
  await t.swarm.timer('s1', at)
  assert.ok(taskNames(t, 'turn').includes('turn-s1-1-0-r1'), 'it looked')
  assert.equal((await meta(t)).watchdogAt, at + 5000, 'and set its next look')
})

it('the watchdog: a child that went silent is sent again; a pipeline that is behind is replayed again', async () => {
  const t = await testSwarm({ leaseTtlMs: 1000 })
  await started(t)
  await t.swarm.turnOutcome('s1', 1, 0, parkedResult([subagentCall('a'), pipelineCall('p')]))
  const wa = childWorkflowIdOf('s1', 'run-1', 'a')
  const wp = pipelineWorkflowIdOf('s1', 'run-1', 'p')
  t.clock.now += 3001
  // The control queue is behind: the pipeline's message is waiting its turn. The turns queue is
  // not: the child's is gone.
  t.queue.waiting.control = 1
  await t.swarm.watchdog('s1')
  assert.ok(taskNames(t, 'child').includes(`child-${wa}-0-r1`))
  assert.ok(!taskNames(t, 'pipeline').includes(`pipeline-${wp}-r1`))
  t.queue.waiting.control = 0
  t.clock.now += 3001
  await t.swarm.watchdog('s1')
  assert.ok(taskNames(t, 'pipeline').includes(`pipeline-${wp}-r1`))
  // The pipeline's replay ran: it is not behind any more.
  await t.swarm.core.advancedPipeline('s1', wp, 0, 0)
  t.clock.now += 3001
  const before = taskNames(t, 'pipeline').length
  await t.swarm.watchdog('s1')
  assert.equal(taskNames(t, 'pipeline').length, before)
  // The child's attempts ran out: its message is sent again, and its delivery (which looks at
  // the record and watches the lease) is what fails it - not the watchdog's clocks (review M5).
  const redrive = t.queue.tasks.filter((x) => x.task === 'child').at(-1)!
  const r = (redrive.body as { r: number }).r
  assert.deepEqual(redrive.body, { sessionId: 's1', workflowId: wa, k: 0, r })
  for (let i = 0; i < OPTIONS.maxTurnAttempts; i++) {
    await t.swarm.core.beginAttempt('s1', `child:${wa}`, 0, r)
  }
  t.clock.now += 3001
  await t.swarm.watchdog('s1')
  assert.ok(taskNames(t, 'child').includes(`child-${wa}-0-r${r + 1}`))
  assert.ok(!('applied' in (await t.swarm.core.childPhase('s1', wa, 0))), 'not failed by it')
})

const partsOf = (owner: IRef): IColl => ({ pk: owner.pk, prefix: `part/${owner.sk}/` })

it('retention: an ended session is deleted - every item of it - and its id answers as one never used', async () => {
  const t = await testSwarm()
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
  const others = (await query(t.db, t.paths.all('s2'))).length
  assert.equal(await t.swarm.purge('s1'), false, 'not ended')
  await t.swarm.stop('s1', { end: true, at: 1 })
  const m = await meta(t)
  assert.equal(m.ended, true)
  assert.equal(m.expireAt, m.endedAt! + 2 * DAY)
  assert.equal(m.due, m.expireAt, 'the sweep will come for it')
  assert.equal(await t.swarm.purge('s1'), false, 'not yet')
  assert.ok((await query(t.db, t.paths.all('s1'))).length > 10)
  t.clock.now = m.expireAt! - 1
  assert.equal((await t.swarm.sweep()).purged, 0, 'not deleted before its time')
  assert.ok(await getItem(t.db, t.paths.session('s1')))
  t.clock.now = m.expireAt!
  // From its deadline on the id is gone, whether the purge has run or not.
  assert.equal(await t.swarm.exists('s1'), false)
  assert.deepEqual(await t.swarm.view('s1'), { ok: false, error: 'not_found' })
  assert.deepEqual(await t.swarm.message('s1', message('late')), { ok: false, error: 'not_found' })
  assert.equal(await t.swarm.parkedItem('s1', 'p'), undefined)
  await t.swarm.timer('s1', m.expireAt)
  assert.equal((await query(t.db, t.paths.all('s1'))).length, 0)
  // The other session is untouched.
  assert.equal((await view(t, 's2')).status, 'running')
  assert.ok((await query(t.db, t.paths.all('s2'))).length >= others)
  assert.equal(await t.swarm.purge('s1'), false, 'again: nothing to do')
})

it('the sweep purges ended sessions past their retention and runs the timers that never came', async () => {
  const t = await testSwarm()
  await t.swarm.create('s1', { ...OPTIONS, idleTimeoutMs: 1000 }, 1000)
  // The idle timer's message is lost (the queue was purged): a little late, the sweep runs it.
  t.clock.now += 1000
  assert.deepEqual(
    await t.swarm.sweep(),
    { drained: 0, timers: 0, purged: 0 },
    'its message may still come',
  )
  t.clock.now += TIMER_LATE_MS
  assert.deepEqual(await t.swarm.sweep(), { drained: 0, timers: 1, purged: 0 })
  assert.equal((await meta(t)).ended, true)
  // And its retention's has none at all.
  t.clock.now += 1000
  const swept = await t.swarm.sweep()
  assert.equal(swept.purged, 1)
  assert.equal(await documents(t), 0)
})

// A purge that was cut short (the process died half way) is taken up by the next sweep: the
// session's own item goes last, and until then it is in the index.
it('a purge that was cut short is finished by the next sweep', async () => {
  const t = await testSwarm()
  await started(t, 'hello', OPTIONS, 1000)
  await t.swarm.stop('s1', { end: true, at: 1 })
  await t.swarm.turnOutcome('s1', 1, 0, { status: 'stopped' })
  const m = await meta(t)
  t.clock.now = m.expireAt!
  // Half of it is gone already - everything but the session's item and its state.
  for (const f of await query(t.db, t.paths.all('s1'), { fields: [] })) {
    if (f.ref.sk !== 'meta' && !f.ref.sk.startsWith('blob/')) await deleteItem(t.db, f.ref)
  }
  assert.equal((await t.swarm.sweep()).purged, 1)
  assert.equal(await documents(t), 0)
})

it('a session with no retention (0) is kept: no deadline, no purge', async () => {
  const t = await testSwarm()
  await t.swarm.create('s1', OPTIONS, 0)
  await t.swarm.stop('s1', { end: true, at: 1 })
  const m = await meta(t)
  assert.equal(m.ended, true)
  assert.equal(m.expireAt, undefined)
  assert.equal(m.due, undefined, 'not in the sweep index')
  t.clock.now += 400 * 86_400_000
  assert.equal(await t.swarm.purge('s1'), false)
  assert.deepEqual(await t.swarm.sweep(), { drained: 0, timers: 0, purged: 0 })
  assert.equal((await view(t)).status, 'ended')
})

it('the state survives its size: a history larger than an item', async () => {
  const t = await testSwarm()
  await t.swarm.create(
    's1',
    { ...OPTIONS, historyMaxChars: 5_000_000 },
    0,
    message('q'.repeat(30_000)),
  )
  await t.swarm.turnOutcome('s1', 1, 0, completed('я'.repeat(900_000)))
  const v = await view(t)
  assert.equal(v.history[1]?.content.length, 900_000)
  // The turn.ended marker carries the answer: cut to fit an item, and it says so.
  const ended = JSON.parse(
    (await eventsAfter(t.paths, 's1', START_CURSOR, 10)).at(-1)!.json,
  ) as Record<string, unknown>
  assert.equal(ended.type, 'turn.ended')
  assert.equal(ended.status, 'completed')
  assert.equal(ended.truncated, true)
  assert.ok(String(ended.text).length < 120_000)
  assert.ok((await query(t.db, partsOf(t.paths.blob('s1', 'state')), { fields: [] })).length >= 7)
  // The session's own item stays small (it is the hot one).
  const size = JSON.stringify(await getItem(t.db, t.paths.session('s1'))).length
  assert.ok(size < 2000, `${size} bytes`)
})

// The session's lock: every transition writes the session's item under the condition of its
// version - whatever else it touches.
it('every transition commits with the session item as its lock', async () => {
  const t = await testSwarm()
  await started(t)
  const seen = sentTransactions(t.db)
  await t.swarm.core.beginAttempt('s1', 'turn:1', 0)
  await t.swarm.core.deferPhase('s1', 'turn:1', 0, 5)
  await t.swarm.core.uncountAttempt('s1', 'turn:1', 0)
  await t.swarm.message('s1', message('two'))
  await t.swarm.turnOutcome('s1', 1, 0, parkedResult([pipelineCall('p')]))
  await t.swarm.core.advancedPipeline('s1', pipelineWorkflowIdOf('s1', 'run-1', 'p'), 0, 0)
  await t.swarm.core.definePipeline('s1', pipelineWorkflowIdOf('s1', 'run-1', 'p'), { nodes: [] })
  assert.ok(seen.length >= 7)
  for (const tx of seen) {
    const actions = tx.TransactItems as {
      Put?: { Item: { sk: { S: string } }; ConditionExpression?: string }
    }[]
    const lock = actions.find((a) => a.Put?.Item.sk.S === 'meta')
    assert.ok(lock, 'a transition that does not write the session item')
    assert.match(lock.Put!.ConditionExpression ?? '', /#v = :v/)
  }
})

// DynamoDB takes 100 actions in a transaction: a transition never comes near it for what a
// session may hold at once (the per-round caps), and one that did would be refused, not cut.
it('stopping a session with every child it may have at once is one transaction, far under the limit', async () => {
  const t = await testSwarm()
  await started(t, 'hello', { ...OPTIONS, subagentMaxPerRound: 8, subagentMaxPerSession: 50 })
  await t.swarm.turnOutcome(
    's1',
    1,
    0,
    parkedResult(Array.from({ length: 8 }, (_, i) => subagentCall(`c${i}`))),
  )
  // Every child waits for a person (two items each): the stop ends them all at once.
  for (let i = 0; i < 8; i++) {
    await t.swarm.childOutcome('s1', childWorkflowIdOf('s1', 'run-1', `c${i}`), 0, {
      status: 'parked',
      runId: `run-c${i}`,
      attempt: 1,
      requests: [approval(`x${i}`), approval(`y${i}`)],
    })
  }
  const seen = sentTransactions(t.db)
  assert.deepEqual(await t.swarm.stop('s1', { end: true, at: 1 }), { ok: true, value: true })
  assert.equal((await view(t)).status, 'ended')
  const largest = Math.max(...seen.map((tx) => tx.TransactItems!.length))
  assert.ok(largest <= 80, `${largest} actions`)
  assert.ok(largest >= 30, `${largest} actions: the stop was not one transaction`)
})

// Review M1: a transaction holds 100 actions, and every item a transition parks, answers or
// cancels is one of them. A turn that parked more than fits would wedge (the transition can never
// commit; the message comes back for hours): it fails at once, saying why.
const largest = (seen: { TransactItems?: unknown[] }[]): number =>
  Math.max(0, ...seen.map((tx) => tx.TransactItems?.length ?? 0))

it('a turn that would hold more open questions than a transaction can close fails at once, saying why - every transaction under the limit', async () => {
  const t = await testSwarm()
  await started(t)
  const seen = sentTransactions(t.db)
  const many = Array.from({ length: PARK_MAX_OPEN + 1 }, (_, i) => approval(`p${i}`))
  assert.deepEqual(await t.swarm.turnOutcome('s1', 1, 0, parkedResult(many)), {
    applied: 'failed',
  })
  const v = await view(t)
  assert.equal(v.turns[0]?.status, 'failed')
  assert.match(v.turns[0]?.error ?? '', /at most 30 \(a DynamoDB transaction holds 100 actions\)/)
  assert.equal(v.parked, undefined)
  assert.equal(await t.swarm.parkedItem('s1', 'p0'), undefined, 'nothing was recorded')
  assert.ok(largest(seen) < 100)
  // As many as fit: parked, and closed again by a stop in one transaction under the limit.
  await t.swarm.message('s1', message('again'))
  const fit = Array.from({ length: PARK_MAX_OPEN }, (_, i) => approval(`q${i}`))
  assert.deepEqual(await t.swarm.turnOutcome('s1', 2, 0, parkedResult(fit, 'run-2')), {
    applied: 'parked',
  })
  assert.deepEqual(await t.swarm.stop('s1', { at: 1 }), { ok: true, value: true })
  assert.equal((await t.swarm.parkedItem('s1', 'q0'))?.state, 'cancelled')
  assert.ok(largest(seen) < 100, `${largest(seen)} actions`)
})

it("a child's questions count against its turn's: the park that would pass the bound fails that child, not the turn", async () => {
  const t = await testSwarm()
  await started(t, 'hello', { ...OPTIONS, subagentMaxPerRound: 2 })
  await t.swarm.turnOutcome('s1', 1, 0, parkedResult([subagentCall('c0'), subagentCall('c1')]))
  const half = (c: string, n: number) => Array.from({ length: n }, (_, i) => approval(`${c}-${i}`))
  const a = childWorkflowIdOf('s1', 'run-1', 'c0')
  const b = childWorkflowIdOf('s1', 'run-1', 'c1')
  const parked = (requests: ReturnType<typeof approval>[]) =>
    ({ status: 'parked', runId: 'run-c', attempt: 1, requests }) as const
  assert.deepEqual(await t.swarm.childOutcome('s1', a, 0, parked(half('a', 20))), {
    applied: 'parked',
  })
  assert.deepEqual(await t.swarm.childOutcome('s1', b, 0, parked(half('b', 11))), {
    applied: 'failed',
  })
  assert.equal((await t.swarm.parkedItem('s1', 'a-0'))?.state, 'pending', 'the first one waits')
  assert.equal(await t.swarm.parkedItem('s1', 'b-0'), undefined)
  assert.equal((await view(t)).status, 'parked', 'the turn goes on')
})

// A stop of more children than one transaction can stop (a wide pipeline wave, many subagents
// waiting for a person) is done in parts: as many as fit, the rest by the timer - at once.
it('a stop of more children than fit one transaction is done in parts: every transaction under the limit, every child ends', async () => {
  const t = await testSwarm()
  // Twelve calls and a question each: 24 open items, under the bound - and more children than
  // one stop's transaction stops.
  const n = 12
  await started(t, 'hello', { ...OPTIONS, subagentMaxPerRound: n, subagentMaxPerSession: 50 })
  await t.swarm.turnOutcome(
    's1',
    1,
    0,
    parkedResult(Array.from({ length: n }, (_, i) => subagentCall(`c${i}`))),
  )
  for (let i = 0; i < n; i++) {
    await t.swarm.childOutcome('s1', childWorkflowIdOf('s1', 'run-1', `c${i}`), 0, {
      status: 'parked',
      runId: `run-c${i}`,
      attempt: 1,
      requests: [approval(`x${i}`)],
    })
  }
  const seen = sentTransactions(t.db)
  assert.deepEqual(await t.swarm.stop('s1', { end: true, at: 1 }), { ok: true, value: true })
  const first = await meta(t)
  assert.ok(first.stopUpTo !== undefined, 'not every child fitted the stop')
  assert.ok(largest(seen) < 100, `${largest(seen)} actions`)
  // The timer is due at once for the rest.
  assert.ok(first.timerAt !== undefined && first.timerAt <= t.clock.now)
  for (let round = 0; (await meta(t)).stopUpTo !== undefined; round++) {
    assert.ok(round < n, 'every timer stops some')
    await t.swarm.timer('s1')
  }
  assert.ok(largest(seen) < 100, `${largest(seen)} actions`)
  for (let i = 0; i < n; i++) {
    assert.equal((await t.swarm.parkedItem('s1', `x${i}`))?.state, 'cancelled', `x${i}`)
  }
  assert.equal((await view(t)).status, 'ended')
  assert.ok(STOP_WRITES_MAX < 100)
})

// Review M3: the sweep reads the oldest sessions first. One whose timer keeps failing (a lost
// part, a transaction that cannot commit) must not stay at the head of the index and hide the
// others - nor be tried every minute for ever.
it('a session the sweep cannot serve leaves the head of the index for a while: the sessions after it are served', async () => {
  const t = await testSwarm({ sweepBatch: 1 })
  const DAY = 86_400_000
  const ids = ['a', 'b', 'c', 'd', 'e', 'f']
  for (const id of ids) {
    await t.swarm.create(id, { ...OPTIONS, idleTimeoutMs: DAY }, 0)
  }
  const stuck = new Set(['a', 'b', 'c'])
  const timer = t.swarm.core.timer.bind(t.swarm.core)
  t.swarm.core.timer = async (sessionId, at) => {
    if (stuck.has(sessionId)) throw new Error('a part of the state could not be read')
    return timer(sessionId, at)
  }
  t.clock.now += DAY + TIMER_LATE_MS + 1
  // Pages of one: the sweep reads on past every session it failed.
  assert.deepEqual(await t.swarm.sweep(), { drained: 0, timers: 3, purged: 0 })
  for (const id of ['d', 'e', 'f']) assert.equal((await view(t, id)).status, 'ended', id)
  for (const id of stuck) {
    const m = await meta(t, id)
    assert.equal(m.sweepFails, 1, id)
    assert.equal(m.due, t.clock.now + SWEEP_BACKOFF_MS, `${id}: due again only after its backoff`)
  }
  // Within the backoff: nobody is tried; after it, again - and a second failure waits twice as
  // long.
  assert.deepEqual(await t.swarm.sweep(), { drained: 0, timers: 0, purged: 0 })
  t.clock.now += SWEEP_BACKOFF_MS
  await t.swarm.sweep()
  assert.equal((await meta(t, 'a')).sweepFails, 2)
  assert.equal((await meta(t, 'a')).due, t.clock.now + 2 * SWEEP_BACKOFF_MS)
  // Mended: served by the sweep after its backoff, and the backoff is gone with the transition.
  stuck.clear()
  t.clock.now += 2 * SWEEP_BACKOFF_MS
  assert.equal((await t.swarm.sweep()).timers, 3)
  const a = await meta(t, 'a')
  assert.equal((await view(t, 'a')).status, 'ended')
  assert.equal(a.sweepFails, undefined)
  assert.equal(a.sweepAt, undefined)
})

it("the sweep stops within its delivery: what is left is the next one's", async () => {
  const t = await testSwarm()
  const DAY = 86_400_000
  // Three sessions of ONE index partition: one page, read at once.
  const shard = sweepShardOf('a')
  const ids = ['a']
  for (let i = 0; ids.length < 3; i++) if (sweepShardOf(`s${i}`) === shard) ids.push(`s${i}`)
  for (const id of ids) {
    await t.swarm.create(id, { ...OPTIONS, idleTimeoutMs: DAY }, 0)
  }
  t.clock.now += DAY + TIMER_LATE_MS + 1
  // Its delivery ends in 20 seconds and a little: time for one session (each one "takes" a
  // second of the test's clock).
  const timer = t.swarm.core.timer.bind(t.swarm.core)
  t.swarm.core.timer = async (sessionId, at) => {
    t.clock.now += 1000
    return timer(sessionId, at)
  }
  const deadline = t.clock.now + 20_500
  assert.equal((await t.swarm.sweep(deadline)).timers, 1)
  assert.equal((await t.swarm.sweep()).timers, 2, 'the rest by the next sweep')
})

// Review L1: an attempt reads the session's item and then the phase's input - two reads, no
// transaction between them. A session that went on to the next phase in between must not hand
// phase k the input (or a child the answers) of phase k + 1: they are stamped with their phase.
it("a phase's input (a child's answers) is the phase's own: a read that comes after the session went on finds it gone", async () => {
  const t = await testSwarm()
  await started(t)
  await t.swarm.turnOutcome('s1', 1, 0, parkedResult([approval('p1')]))
  await t.swarm.answer('s1', { requestId: 'p1', value: { approved: true }, at: 1 })
  assert.ok('input' in (await t.swarm.core.turnPhase('s1', 1, 1)), 'phase 1 runs now')
  // What a reader of phase 0 would see if it had read the session's item a moment before the
  // answer: the item says phase 0 - and the input it then reads is phase 1's.
  // (Played by putting the two first reads back as they were: the phase without its outcome,
  // the session's item at phase 0.)
  const root = t.paths.session('s1')
  const m = (await getItem<ISessionMeta>(t.db, root))!
  const phaseRef = t.paths.phase('s1', 'turn:1', 0)
  const { status: _status, ...open } = (await getItem<{ status?: string }>(t.db, phaseRef))!
  await putItem(t.db, phaseRef, open)
  await putItem(t.db, root, { ...m, currentK: 0 })
  assert.deepEqual(await t.swarm.core.turnPhase('s1', 1, 0), { gone: true })
  await putItem(t.db, root, m)
  const phase = await t.swarm.core.turnPhase('s1', 1, 1)
  assert.ok('input' in phase && !('k' in phase.input), 'the stamp stays with the store')
  // A child: its answers for phase 1 are not phase 2's.
  const u = await testSwarm()
  await started(u, 'hello', { ...OPTIONS, subagentMaxPerRound: 1 })
  await u.swarm.turnOutcome('s1', 1, 0, parkedResult([subagentCall('a')]))
  const wa = childWorkflowIdOf('s1', 'run-1', 'a')
  await u.swarm.childOutcome('s1', wa, 0, {
    status: 'parked',
    runId: 'run-c',
    attempt: 1,
    requests: [approval('x1')],
  })
  await u.swarm.answerChild('s1', wa, { requestId: 'x1', value: { approved: true }, at: 1 })
  assert.ok('input' in (await u.swarm.core.childPhase('s1', wa, 1)))
  const ref = { pk: u.paths.session('s1').pk, sk: `child/${wa}` }
  const child = (await getItem<{ k: number }>(u.db, ref))!
  await putItem(u.db, ref, { ...child, k: 2 })
  assert.deepEqual(await u.swarm.core.childPhase('s1', wa, 2), { gone: true })
})

// Review L3: the state is a blob that may be large; a transition that did not change it (a
// timer that found nothing to do - the watchdog's look, every minute of a running session)
// writes the session's item alone.
it("a transition that changes nothing of the state writes the session's item, not the state", async () => {
  const t = await testSwarm({ leaseTtlMs: 1000 })
  await started(t)
  const seen = sentTransactions(t.db)
  const keys = () =>
    seen.flatMap((tx) =>
      (tx.TransactItems as { Put?: { Item: { sk: { S: string } } } }[])
        .filter((a) => a.Put)
        .map((a) => a.Put!.Item.sk.S),
    )
  t.clock.now += 1
  await t.swarm.core.timer('s1', undefined)
  assert.ok(keys().includes('meta'), "the session's item is written (its lock)")
  assert.ok(!keys().includes('blob/state'), `the state is not: ${keys().join(' ')}`)
  // One that does change it writes it.
  await t.swarm.message('s1', message('more'))
  assert.ok(keys().includes('blob/state'))
})
