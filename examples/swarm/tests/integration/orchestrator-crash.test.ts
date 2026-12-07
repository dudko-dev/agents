// The Orchestrator mode with a worker killed (SIGKILL) in the middle of a node visit: the visit's
// heartbeat times out, Temporal retries runOrchestratedNode on the other worker, which checks the
// node against the recorded graph again, builds its agent from its own config and resumes the
// visit's run from its snapshot and call journal - the write made before the crash is not made
// again. The graph's workflow is replayed there: the finished visit is not started twice and the
// planner is not asked again.
import assert from 'node:assert/strict'
import type { ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, before, test } from 'node:test'
import type { TestWorkflowEnvironment } from '@temporalio/testing'
import type pg from 'pg'
import { graphWorkflowIdOf, pipelineNodeStreamOf } from 'swarm-shared'
import type { IRunningGateway } from '../../src/gateway-main.ts'
import {
  api,
  childWorker,
  DATABASE_URL,
  exited,
  gatewayConfig,
  heldAnswer,
  inProcessGateway,
  LOST_WORKER_HEARTBEAT_MS,
  migrated,
  planJson,
  readSse,
  roundOf,
  sessionOptions,
  stageOf,
  startLocalOpenAI,
  startTemporal,
  systemOf,
  toolNames,
  toolResults,
  uniqueQueue,
  until,
  userOf,
  type IChatRequest,
  type ILocalOpenAI,
  type ISseEvent,
} from './harness.ts'

const NOTES_WORKER = fileURLToPath(new URL('./notes-worker.ts', import.meta.url))

let temporal: TestWorkflowEnvironment
let pool: pg.Pool
let llm: ILocalOpenAI
let gateway: IRunningGateway
let queue: string
let dir: string
let notes: string
const children: ChildProcess[] = []
const hung = heldAnswer()
const calls: Record<string, number> = {}
const count = (key: string): number => (calls[key] = (calls[key] ?? 0) + 1)

// draft -> write (writes a note, then hangs on the first worker) -> final.
const GRAPH = {
  thought: 'Draft, write it down, finish.',
  entry: 'draft',
  nodes: [
    { id: 'draft', role: 'Drafts', instructions: 'Draft it.' },
    { id: 'write', role: 'Writes', instructions: 'Write it down.', tools: ['write_note'] },
    { id: 'final', role: 'Finishes', instructions: 'Finish.' },
  ],
  edges: [
    { from: 'draft', to: 'write' },
    { from: 'write', to: 'final' },
  ],
}

const nodeOf = (req: IChatRequest): string | undefined =>
  /You are the node "([a-z0-9_-]+)"/.exec(userOf(req))?.[1]

before(async () => {
  pool = await migrated()
  temporal = await startTemporal()
  dir = mkdtempSync(join(tmpdir(), 'swarm-orch-notes-'))
  notes = join(dir, 'notes.txt')
  writeFileSync(notes, '')
  llm = await startLocalOpenAI((req) => {
    if (systemOf(req).includes('You are the Orchestrator')) {
      count('orchestrator')
      return { text: JSON.stringify(GRAPH) }
    }
    if (systemOf(req).includes('You are the Graph Editor')) {
      count('editor')
      return { text: JSON.stringify({ mode: 'keep', reason: 'fine', ops: [] }) }
    }
    const stage = stageOf(req)
    if (stage === 'replanner')
      return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
    const node = nodeOf(req)
    if (!node) return { text: 'unexpected' }
    if (stage === 'executor') {
      const n = count(`${node}-executor-r${roundOf(req)}`)
      if (node === 'write' && roundOf(req) === 0 && toolNames(req).includes('write_note')) {
        return { toolCalls: [{ name: 'write_note', args: { text: 'once' } }] }
      }
      // The first worker hangs in write's second round until it is killed; the second answers.
      if (node === 'write' && n === 1) return { text: 'never seen', after: hung.until }
      return { text: `${node} did it (${toolResults(req).join(' | ')})` }
    }
    count(`${node}-${stage}`)
    if (stage === 'planner') return { text: planJson(['n']) }
    return { text: `${node} says ok` }
  })
  queue = uniqueQueue('orchcrash')
  gateway = await inProcessGateway(
    gatewayConfig(temporal, queue, {
      session: sessionOptions({
        mode: 'orchestrator',
        heartbeatTimeoutMs: LOST_WORKER_HEARTBEAT_MS,
      }),
    }),
  )
})

after(async () => {
  hung.release()
  for (const c of children) c.kill('SIGKILL')
  await gateway?.close()
  await temporal?.teardown()
  await llm?.close()
  await pool?.end()
  rmSync(dir, { recursive: true, force: true })
})

const workerEnv = (name: string): Record<string, string> => ({
  DATABASE_URL,
  PG_POOL_MAX: '3',
  TEMPORAL_ADDRESS: temporal.address,
  TEMPORAL_TASK_QUEUE: queue,
  WORKER_IDENTITY: name,
  WORKER_HEALTH_PORT: '0',
  WORKER_HEARTBEAT_THROTTLE_MS: '200',
  WORKER_SHUTDOWN_GRACE_MS: '1000',
  LEASE_TTL_MS: '1500',
  AGENT_PROVIDER_TYPE: 'openai-compatible',
  AGENT_BASE_URL: llm.baseURL,
  AGENT_API_KEY: 'not-a-real-key',
  AGENT_MODEL: 'scripted',
  AGENT_LOG_LEVEL: 'none',
  LOG_LEVEL: 'warn',
  SWARM_TEST_NOTES: notes,
})

const ended = (seen: ISseEvent[]) => seen.some((e) => e.data.event.type === 'turn.ended')

test('a worker killed mid-visit: another resumes the recorded node, the write runs once', async () => {
  const a = childWorker(workerEnv('worker-a'), NOTES_WORKER)
  children.push(a)
  const client = api(`http://127.0.0.1:${gateway.port}`)
  const created = await client.post('/sessions', { message: 'draft and write it down' })
  assert.equal(created.status, 201)
  const sessionId = created.body.sessionId as string

  await until(
    'write to hang after its write',
    () => (calls['write-executor-r1'] === 1 && calls['draft-synthesizer'] === 1) || undefined,
    90_000,
  )
  assert.equal(readFileSync(notes, 'utf8'), 'once\n')
  const stream = pipelineNodeStreamOf(sessionId, 'graph-1', 'write', 1)
  await until('write plan to be on record', async () => {
    const r = await pool.query(
      "SELECT 1 FROM swarm_runs WHERE session_id = $1 AND snapshot->'plan' IS NOT NULL",
      [stream],
    )
    return (r.rowCount ?? 0) > 0 || undefined
  })
  const b = childWorker(workerEnv('worker-b'), NOTES_WORKER)
  children.push(b)
  a.kill('SIGKILL')
  assert.equal(await exited(a), null)

  const done = await readSse(
    `http://127.0.0.1:${gateway.port}/sessions/${sessionId}/events`,
    client.headers,
    ended,
    120_000,
  )
  const end = done.events.at(-1)!.data.event
  assert.equal(end.status, 'completed', JSON.stringify(end))
  assert.equal(end.text, 'final says ok')

  assert.equal(readFileSync(notes, 'utf8'), 'once\n', 'the write ran once')
  assert.equal(calls.orchestrator, 1, 'the plan was not made again')
  for (const key of ['draft-planner', 'draft-executor-r0', 'draft-synthesizer']) {
    assert.equal(calls[key], 1, key)
  }
  assert.equal(calls['write-planner'], 1)
  assert.equal(calls['write-executor-r0'], 1, 'the recorded round is replayed')
  assert.equal(calls['write-executor-r1'], 2)
  assert.equal(calls['write-synthesizer'], 1)

  const history = await temporal.client.workflow
    .getHandle(graphWorkflowIdOf(sessionId, 1))
    .fetchHistory()
  const started = (history.events ?? []).filter(
    (e) => e.childWorkflowExecutionStartedEventAttributes,
  )
  assert.equal(started.length, 3, 'draft, write, final: no second child for a visit')
  const runs = await pool.query<{ session_id: string; attempt: number; status: string }>(
    'SELECT session_id, attempt, status FROM swarm_runs WHERE session_id = $1',
    [stream],
  )
  assert.deepEqual(
    runs.rows.map((r) => [r.attempt, r.status]),
    [[2, 'complete']],
  )
})
