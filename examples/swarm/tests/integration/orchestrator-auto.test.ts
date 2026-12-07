// SESSION_MODE=auto on Temporal + Postgres: each fresh turn asks first which mode it runs in - the
// activity `orchestratorChoose`, the core's chooseMode: the session agent's decision model first,
// its language model's triage ("You are the Triage") when the decision is not accepted - and the
// answer is recorded (the turn.started marker's `mode`, the activity's result in the workflow's
// history) before the turn runs as a graph of agents or as an ordinary turn. The choice's usage is
// the turn's. The session's history then REPLAYS on this code (the choice comes from the history,
// not asked again); with RECORD_FIXTURES=1 it is also written to
// tests/fixtures/orchestrator-auto.history.json.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { after, before, test } from 'node:test'
import type { TestWorkflowEnvironment } from '@temporalio/testing'
import { Worker } from '@temporalio/worker'
import type pg from 'pg'
import type { IDecisionModel } from '@dudko.dev/agent'
import { workflowIdOf, type ISessionView } from 'swarm-shared'
import type { IRunningGateway } from '../../src/gateway-main.ts'
import { WORKFLOWS_PATH } from '../../src/paths.ts'
import type { IRunningWorker } from '../../src/worker.ts'
import {
  agentConfig,
  api,
  gatewayConfig,
  inProcessGateway,
  inProcessWorker,
  migrated,
  planJson,
  readSse,
  sessionOptions,
  stageOf,
  startLocalOpenAI,
  startTemporal,
  systemOf,
  uniqueQueue,
  userOf,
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
const calls: Record<string, number> = {}
const count = (key: string): number => (calls[key] = (calls[key] ?? 0) + 1)
const decided: string[] = []

// The decision model is sure of a team's work (a graph), unsure of anything else: then the
// language model's triage decides.
const decisionModel: IDecisionModel = {
  name: 'scripted-decider',
  decide: async (question) => {
    decided.push(question.id)
    const team = /team/.test(question.context ?? '')
    return {
      choice: team ? 'graph' : 'plan',
      confidence: team ? 0.95 : 0.3,
      usage: { inputTokens: 5, outputTokens: 1 },
    }
  },
}

before(async () => {
  pool = await migrated()
  temporal = await startTemporal()
  llm = await startLocalOpenAI((req) => {
    const system = systemOf(req)
    if (system.includes('You are the Triage')) {
      count('triage')
      return { text: JSON.stringify({ route: 'plan', reason: 'a few steps' }) }
    }
    if (system.includes('You are the Orchestrator')) {
      count('orchestrator')
      return {
        text: JSON.stringify({
          thought: 'Two of us.',
          entry: 'research',
          nodes: [
            { id: 'research', role: 'Researches', instructions: 'Research.' },
            { id: 'write', role: 'Writes', instructions: 'Write.' },
          ],
          edges: [{ from: 'research', to: 'write' }],
        }),
      }
    }
    if (system.includes('You are the Graph Editor')) {
      return { text: JSON.stringify({ mode: 'keep', reason: 'fine', ops: [] }) }
    }
    const stage = stageOf(req)
    if (stage === 'replanner')
      return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
    const node = /You are the node "([a-z0-9_-]+)"/.exec(userOf(req))?.[1]
    if (node) {
      count(`${node}-${stage}`)
      if (stage === 'planner') return { text: planJson(['n']) }
      if (stage === 'synthesizer') return { text: `${node} did it` }
      return { text: `${node} worked` }
    }
    count(`plain-${stage}`)
    if (stage === 'planner') return { text: planJson(['a']) }
    if (stage === 'synthesizer') return { text: 'planned answer' }
    return { text: 'did a' }
  })
  const queue = uniqueQueue('orchestrator-auto')
  worker = await inProcessWorker(
    workerConfig(temporal, queue, agentConfig(llm.baseURL, { decisionModel })),
  )
  gateway = await inProcessGateway(
    gatewayConfig(temporal, queue, { session: sessionOptions({ mode: 'auto' }) }),
  )
  base = `http://127.0.0.1:${gateway.port}`
})

after(async () => {
  await gateway?.close()
  worker?.shutdown()
  await worker?.done
  await temporal?.teardown()
  await llm?.close()
  await pool?.end()
})

const ended = (turn: number) => (seen: ISseEvent[]) =>
  seen.some((e) => e.data.event.type === 'turn.ended' && e.data.turn === turn)
const types = (events: ISseEvent[]): string[] => events.map((e) => e.data.event.type)
const modeOf = (events: ISseEvent[]) =>
  events.find((e) => e.data.event.type === 'turn.started')?.data.event.mode as
    | {
        mode: string
        by: string
        decision?: { accepted: boolean }
        usage: { decisionCalls?: number }
      }
    | undefined

test('auto -> orchestrator: the decision model picks a graph; recorded, then the graph runs', async () => {
  const client = api(base)
  const { body } = await client.post('/sessions', { message: 'a team job: research and write' })
  const sessionId = body.sessionId as string
  const { events } = await readSse(
    `${base}/sessions/${sessionId}/events`,
    client.headers,
    ended(1),
    120_000,
  )
  const end = events.at(-1)!.data.event
  assert.equal(end.status, 'completed', JSON.stringify(end))
  assert.equal(end.text, 'write did it')
  const mode = modeOf(events)
  assert.equal(mode?.mode, 'orchestrator')
  assert.equal(mode?.by, 'decision-model')
  assert.equal(mode?.decision?.accepted, true)
  assert.equal((end.usage as { decisionCalls?: number }).decisionCalls, 1, 'the choice is counted')
  const t = types(events)
  assert.equal(t[0], 'turn.started')
  assert.ok(t.includes('orchestrator.graph'))
  assert.equal(calls.triage ?? 0, 0, 'no language model was asked')
  assert.equal(calls.orchestrator, 1)
  const rows = await pool.query('SELECT 1 FROM swarm_graphs WHERE session_id = $1', [sessionId])
  assert.equal(rows.rowCount, 1)

  // The choice is in the workflow's history, once (a replay reads it from there).
  const handle = temporal.client.workflow.getHandle(workflowIdOf(sessionId))
  const history = await handle.fetchHistory()
  const scheduled = (history.events ?? []).filter(
    (e) => e.activityTaskScheduledEventAttributes?.activityType?.name === 'orchestratorChoose',
  )
  assert.equal(scheduled.length, 1)
  // Replay: the same commands from the same history - the choice is read, never asked again.
  await Worker.runReplayHistory({ workflowsPath: WORKFLOWS_PATH }, history, workflowIdOf(sessionId))
  if (process.env.RECORD_FIXTURES === '1') {
    await writeFile(
      new URL('../fixtures/orchestrator-auto.history.json', import.meta.url),
      JSON.stringify(history, null, 2),
    )
  }
})

test('auto -> plan: the decision model is unsure, the triage says plan; an ordinary turn', async () => {
  const before = { ...calls }
  const client = api(base)
  const { body } = await client.post('/sessions', { message: 'look this up and summarize' })
  const sessionId = body.sessionId as string
  const { events } = await readSse(
    `${base}/sessions/${sessionId}/events`,
    client.headers,
    ended(1),
    120_000,
  )
  const end = events.at(-1)!.data.event
  assert.equal(end.status, 'completed', JSON.stringify(end))
  assert.equal(end.text, 'planned answer')
  const mode = modeOf(events)
  assert.equal(mode?.mode, 'plan')
  assert.equal(mode?.by, 'model')
  assert.equal(mode?.decision?.accepted, false, 'the decision was asked and not accepted')
  assert.equal((calls.triage ?? 0) - (before.triage ?? 0), 1)
  assert.equal((calls.orchestrator ?? 0) - (before.orchestrator ?? 0), 0, 'no graph planned')
  assert.ok(!types(events).some((x) => x.startsWith('orchestrator.')))
  assert.equal((end.usage as { decisionCalls?: number }).decisionCalls, 1)
  const state = (await client.get(`/sessions/${sessionId}`)).body as unknown as ISessionView
  assert.deepEqual(state.history.at(-1), { role: 'assistant', content: 'planned answer' })
  assert.deepEqual(decided.slice(-1), ['triage'])
})
