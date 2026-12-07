// The Orchestrator mode on Temporal + Postgres (SESSION_MODE=orchestrator): a turn is laid out as a
// graph by the core's planner ("You are the Orchestrator"), recorded as version 1, and run as a
// `pipeline` child - every node visit a `pipelineNode` child running the RECORDED node; at a pause
// between waves the graph editor ("You are the Graph Editor") is asked, and an edit it makes is
// recorded as the next version before the engine applies it. A failed visit asks the editor; a
// stop cancels the graph; what the person steers into the turn reaches the editor at the next
// pause. (A worker killed mid-visit: orchestrator-crash.test.ts.)
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { TestWorkflowEnvironment } from '@temporalio/testing'
import type pg from 'pg'
import { graphWorkflowIdOf, pipelineNodeStreamOf, type ISessionView } from 'swarm-shared'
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
  sessionOptions,
  stageOf,
  startLocalOpenAI,
  startTemporal,
  systemOf,
  uniqueQueue,
  until,
  userOf,
  workerConfig,
  type IChatRequest,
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
const editorPrompts: string[] = []
const hung = heldAnswer()
const steerHold = heldAnswer()

// The graph the planner lays out, by what the request says.
const chain = (ids: string[]) => ({
  thought: 'One after the other.',
  entry: ids[0],
  nodes: ids.map((id) => ({ id, role: `Does ${id}`, instructions: `Do ${id}.` })),
  edges: ids.slice(1).map((id, i) => ({ from: ids[i], to: id })),
})
const graphFor = (request: string) => {
  if (request.includes('fix it')) return chain(['find', 'write'])
  if (request.includes('wait forever')) return chain(['wait'])
  if (request.includes('steer me')) return chain(['first', 'second'])
  if (request.includes('hello')) return { thought: 'Small talk.', entry: '', nodes: [], edges: [] }
  return chain(['solo'])
}

const nodeOf = (req: IChatRequest): string | undefined =>
  /You are the node "([a-z0-9_-]+)"/.exec(userOf(req))?.[1]

before(async () => {
  pool = await migrated()
  temporal = await startTemporal()
  llm = await startLocalOpenAI((req) => {
    const system = systemOf(req)
    if (system.includes('You are the Orchestrator')) {
      count('orchestrator')
      return { text: JSON.stringify(graphFor(userOf(req))) }
    }
    if (system.includes('You are the Graph Editor')) {
      count('editor')
      const prompt = userOf(req)
      editorPrompts.push(prompt)
      if (/node "find" \(visit 1\) failed/.test(prompt)) {
        return {
          text: JSON.stringify({
            mode: 'edit',
            reason: 'find failed: find it another way',
            ops: [
              {
                op: 'add_node',
                node: { id: 'fixer', role: 'Fixes', instructions: 'Find it another way.' },
              },
              { op: 'add_edge', from: ['fixer'], to: 'write' },
              { op: 'enqueue', id: 'fixer', from: ['find'] },
            ],
          }),
        }
      }
      return { text: JSON.stringify({ mode: 'keep', reason: 'fine as it is', ops: [] }) }
    }
    const stage = stageOf(req)
    if (stage === 'replanner')
      return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
    const node = nodeOf(req)
    if (node) {
      const n = count(`${node}-${stage}`)
      // A node the provider refuses: the visit fails at once (no retry), the editor is asked.
      if (node === 'find') return { status: 401, text: 'refused' }
      if (stage === 'planner') return { text: planJson(['n']) }
      if (stage === 'synthesizer') return { text: `${node} did it` }
      if (node === 'wait') return { text: 'never seen', after: hung.until }
      if (node === 'first' && n === 1) return { text: 'first done', after: steerHold.until }
      return { text: `${node} worked` }
    }
    // An ordinary turn (no graph).
    count(`plain-${stage}`)
    if (stage === 'planner') return { text: planJson(['a']) }
    if (stage === 'synthesizer') return { text: 'hi there' }
    return { text: 'said hi' }
  })
  const queue = uniqueQueue('orchestrator')
  worker = await inProcessWorker(workerConfig(temporal, queue, agentConfig(llm.baseURL)))
  gateway = await inProcessGateway(
    gatewayConfig(temporal, queue, {
      session: sessionOptions({ mode: 'orchestrator', maxTurnAttempts: 2 }),
    }),
  )
  base = `http://127.0.0.1:${gateway.port}`
})

after(async () => {
  hung.release()
  steerHold.release()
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

test('a graph turn: a visit fails, the editor adds a node (recorded as version 2), the answer', async () => {
  const client = api(base)
  const { body } = await client.post('/sessions', { message: 'fix it: find and write' })
  const sessionId = body.sessionId as string
  const { events } = await readSse(
    `${base}/sessions/${sessionId}/events`,
    client.headers,
    ended(1),
    120_000,
  )
  const end = events.at(-1)!.data.event
  assert.equal(end.status, 'completed', JSON.stringify(end))
  assert.equal(end.text, 'write did it', "the graph's last node's answer is the turn's")
  assert.ok((end.usage as { totalTokens: number }).totalTokens > 0)

  // The session's stream: the plan, the engine's events, the edit - one turn, in order.
  const t = types(events)
  assert.equal(t[0], 'turn.started')
  assert.equal(t[1], 'orchestrator.graph')
  for (const type of ['pipeline.started', 'pipeline.revised', 'pipeline.finished']) {
    assert.ok(t.includes(type), `${type} in ${t.join(', ')}`)
  }
  // The failed visit is on record as a result (the editor is asked), not a failure of the graph.
  const failed = events.find(
    (e) => e.data.event.type === 'pipeline.node.finished' && e.data.event.nodeId === 'find',
  )
  assert.match(String(failed?.data.event.failed), /401|refused|Unauthorized/i)
  const applied = events.filter(
    (e) => e.data.event.type === 'orchestrator.edit' && e.data.event.status === 'applied',
  )
  assert.equal(applied.length, 1)
  assert.ok(
    t.indexOf('orchestrator.edit') < t.indexOf('pipeline.revised'),
    'the edit, then the engine applying it',
  )
  assert.equal(calls.orchestrator, 1)
  assert.equal(calls.editor, 1, 'asked at the failure only: no trigger at the other pauses')
  assert.equal(calls['fixer-synthesizer'], 1)
  assert.equal(calls['write-synthesizer'], 1)

  // Recorded: version 1 (the planner's) and 2 (the edit, at the pause after the failed wave).
  const rows = await pool.query(
    'SELECT version, at_wave, definition FROM swarm_graphs WHERE session_id = $1 AND turn = 1 ORDER BY version',
    [sessionId],
  )
  assert.deepEqual(
    rows.rows.map((r: { version: number; at_wave: number | null }) => [r.version, r.at_wave]),
    [
      [1, null],
      [2, 1],
    ],
  )
  const v2 = rows.rows[1].definition as { nodes: { id: string; tools?: string[] }[] }
  assert.deepEqual(v2.nodes.map((n) => n.id).sort(), ['find', 'fixer', 'write'])
  assert.deepEqual(
    v2.nodes.find((n) => n.id === 'fixer')?.tools,
    [],
    'the agent has no tools: none for the new node',
  )

  // Each visit has its own stream, served under the session.
  const visit = await pool.query(
    "SELECT count(*)::int AS n FROM swarm_events WHERE session_id = $1 AND type = 'turn.ended'",
    [pipelineNodeStreamOf(sessionId, 'graph-1', 'fixer', 1)],
  )
  assert.equal(visit.rows[0].n, 1)
  const served = await readSse(
    `${base}/sessions/${sessionId}/pipelines/graph-1/nodes/fixer/1/events`,
    client.headers,
    (seen) => seen.some((e) => e.data.event.type === 'turn.ended'),
    30_000,
  )
  assert.equal(served.events.at(-1)!.data.event.status, 'completed')

  // The conversation keeps the turn as any other.
  const state = (await client.get(`/sessions/${sessionId}`)).body as unknown as ISessionView
  assert.deepEqual(state.history.at(-1), { role: 'assistant', content: 'write did it' })
})

test('small talk: no graph, the turn runs as an ordinary one', async () => {
  const client = api(base)
  const { body } = await client.post('/sessions', { message: 'hello there' })
  const sessionId = body.sessionId as string
  const { events } = await readSse(
    `${base}/sessions/${sessionId}/events`,
    client.headers,
    ended(1),
    60_000,
  )
  assert.equal(events.at(-1)!.data.event.status, 'completed')
  assert.equal(events.at(-1)!.data.event.text, 'hi there')
  assert.ok(!types(events).some((x) => x.startsWith('pipeline.')))
  const rows = await pool.query('SELECT 1 FROM swarm_graphs WHERE session_id = $1', [sessionId])
  assert.equal(rows.rowCount, 0)
})

test('a stop mid-graph cancels the graph and its visit; the turn is stopped', async () => {
  const client = api(base)
  const { body } = await client.post('/sessions', { message: 'wait forever' })
  const sessionId = body.sessionId as string
  await until('the node to be asked', () => calls['wait-executor'] || undefined, 90_000)
  assert.equal((await client.post(`/sessions/${sessionId}/stop`, {})).status, 202)
  const { events } = await readSse(
    `${base}/sessions/${sessionId}/events`,
    client.headers,
    ended(1),
    60_000,
  )
  assert.equal(events.at(-1)!.data.event.status, 'stopped')
  const graph = temporal.client.workflow.getHandle(graphWorkflowIdOf(sessionId, 1))
  assert.equal((await graph.describe()).status.name, 'CANCELLED')
  const visit = temporal.client.workflow.getHandle(`${graphWorkflowIdOf(sessionId, 1)}.wait.1`)
  await until('the visit to be over', async () =>
    (await visit.describe()).status.name !== 'RUNNING' ? true : undefined,
  )
  const state = (await client.get(`/sessions/${sessionId}`)).body as unknown as ISessionView
  assert.equal(state.status, 'idle')
})

test('a message steered into the graph reaches the editor at the next pause, once; it stays with the turn', async () => {
  const client = api(base)
  const { body } = await client.post('/sessions', { message: 'steer me through it' })
  const sessionId = body.sessionId as string
  await until('first to be asked', () => calls['first-executor'] || undefined, 90_000)
  const sent = await client.post(`/sessions/${sessionId}/messages`, {
    text: 'also mention the weather',
    id: 'steer-1',
    steer: true,
  })
  assert.equal(sent.status, 202)
  // The session forwards it to the graph: wait until the graph has it, then let `first` answer.
  const graph = temporal.client.workflow.getHandle(graphWorkflowIdOf(sessionId, 1))
  await until('the graph to receive the message', async () => {
    const history = await graph.fetchHistory()
    return history.events?.some((e) => e.workflowExecutionSignaledEventAttributes) || undefined
  })
  steerHold.release()
  const { events } = await readSse(
    `${base}/sessions/${sessionId}/events`,
    client.headers,
    ended(1),
    90_000,
  )
  assert.equal(events.at(-1)!.data.event.status, 'completed')
  assert.equal(events.at(-1)!.data.event.text, 'second did it')
  const told = editorPrompts.filter((p) => p.includes('also mention the weather'))
  assert.equal(told.length, 1, 'the editor read it once')
  assert.match(told[0]!, /the person wrote: also mention the weather/)
  const state = (await client.get(`/sessions/${sessionId}`)).body as unknown as ISessionView
  assert.deepEqual(state.turns.at(-1)?.steered, ['steer-1'])
  assert.deepEqual(state.queued, [], 'not queued again as a message of its own')
  assert.match(String(state.history.at(-2)?.content), /also mention the weather/)
})
