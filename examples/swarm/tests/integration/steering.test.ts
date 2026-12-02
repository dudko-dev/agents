// Steering a running turn on Temporal + Postgres: a message posted with `"steer": true` while the
// turn's model call is held is read by the turn's activity (the session workflow's `steering`
// query) and reaches the run at its next boundary - once, as part of that turn; one posted while
// no turn runs is an ordinary message.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { TestWorkflowEnvironment } from '@temporalio/testing'
import type pg from 'pg'
import type { IRunningGateway } from '../../src/gateway-main.ts'
import type { IRunningWorker } from '../../src/worker.ts'
import {
  agentConfig,
  api,
  gatewayConfig,
  heldAnswer,
  inProcessGateway,
  inProcessWorker,
  migrated,
  planJson,
  readSse,
  stageOf,
  startLocalOpenAI,
  startTemporal,
  uniqueQueue,
  until,
  workerConfig,
  type ILocalOpenAI,
  type ISseEvent,
} from './harness.ts'

let temporal: TestWorkflowEnvironment
let pool: pg.Pool
let llm: ILocalOpenAI
let worker: IRunningWorker
let gateway: IRunningGateway
let base: string
let executorCalls = 0
const held = heldAnswer()

before(async () => {
  pool = await migrated()
  temporal = await startTemporal()
  llm = await startLocalOpenAI((req) => {
    const stage = stageOf(req)
    if (stage === 'planner') return { text: planJson(['a']) }
    if (stage === 'replanner')
      return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
    if (stage === 'synthesizer') return { text: 'the answer' }
    executorCalls += 1
    // The first step's call waits until the test has seen the steered message reach the run.
    return executorCalls === 1 ? { text: 'step done', after: held.until } : { text: 'did it' }
  })
  const queue = uniqueQueue('steering')
  worker = await inProcessWorker(workerConfig(temporal, queue, agentConfig(llm.baseURL)))
  gateway = await inProcessGateway(gatewayConfig(temporal, queue))
  base = `http://127.0.0.1:${gateway.port}`
})

after(async () => {
  held.release()
  await gateway?.close()
  worker?.shutdown()
  await worker?.done
  await temporal?.teardown()
  await llm?.close()
  await pool?.end()
})

const ended = (turn: number) => (seen: ISseEvent[]) =>
  seen.some((e) => e.data.event.type === 'turn.ended' && e.data.turn === turn)

test('a steered message reaches the running turn once and is part of it; with no turn running it is ordinary', async () => {
  const client = api(base)
  const { body } = await client.post('/sessions', { message: 'something slow' })
  const sessionId = body.sessionId as string
  await until('the step to start', async () => {
    const r = await pool.query(
      "SELECT 1 FROM swarm_events WHERE session_id = $1 AND type = 'step.start'",
      [sessionId],
    )
    return r.rowCount ? true : undefined
  })
  const steer = await client.post(`/sessions/${sessionId}/messages`, {
    text: 'use the staging database',
    id: 'steer-1',
    steer: true,
  })
  assert.equal(steer.status, 202)
  assert.deepEqual(steer.body, { messageId: 'steer-1', steer: true })
  // The activity reads it (the workflow's query) and sends it to the run's control.
  await until('the run to take it', async () => {
    const r = await pool.query(
      "SELECT 1 FROM swarm_events WHERE session_id = $1 AND type = 'message.queued'",
      [sessionId],
    )
    return r.rowCount ? true : undefined
  })
  held.release()
  const first = await readSse(`${base}/sessions/${sessionId}/events`, client.headers, ended(1))
  const delivered = first.events.filter((e) => e.data.event.type === 'message.delivered')
  assert.deepEqual(
    delivered.map((e) => e.data.event.messageId),
    ['steer-1'],
    'delivered once, under the swarm id',
  )
  assert.equal(first.events.at(-1)!.data.event.status, 'completed')
  assert.deepEqual(first.events.at(-1)!.data.event.steered, ['steer-1'])
  const state = await client.get(`/sessions/${sessionId}`)
  assert.equal(state.body.turn, 1, 'no turn of its own')
  const turns = state.body.turns as { steered?: string[] }[]
  assert.deepEqual(turns[0]?.steered, ['steer-1'])
  const history = state.body.history as { role: string; content: string }[]
  assert.equal(history[0]?.content, 'something slow\n\nuse the staging database')

  // Nothing runs now: a steer is an ordinary message - it starts turn 2.
  const idle = await client.post(`/sessions/${sessionId}/messages`, {
    text: 'and now?',
    id: 'steer-2',
    steer: true,
  })
  assert.equal(idle.status, 202)
  const second = await readSse(`${base}/sessions/${sessionId}/events`, client.headers, ended(2))
  const started = second.events.find(
    (e) => e.data.event.type === 'turn.started' && e.data.turn === 2,
  )
  assert.deepEqual(started?.data.event.messageIds, ['steer-2'])
})
