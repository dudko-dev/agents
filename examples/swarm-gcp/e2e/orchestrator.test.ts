// The Orchestrator mode on Google Cloud's stack (mirrors examples/swarm's
// tests/integration/orchestrator.test.ts): SESSION_MODE=orchestrator - a turn's task plans the turn
// as a graph (the core's planGraph, recorded as version 1 in Firestore), the graph runs as the
// turn's pipeline (replayed from its log, every visit a task running only a RECORDED node), the
// graph editor is asked at a pause (its answer recorded per wave, an applied edit recorded as the
// next version), and the graph's answer is the turn's. Small talk runs as an ordinary turn; a
// steered message reaches the editor once; a stop mid-graph stops the turn.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { ISessionView } from 'swarm-shared'
import {
  api,
  planJson,
  readStream,
  SKIP,
  stageOf,
  startStack,
  systemOf,
  until,
  userOf,
  type IChatRequest,
  type ISseEvent,
  type IStack,
} from './harness.ts'

let stack: IStack
const calls: Record<string, number> = {}
const count = (key: string): number => (calls[key] = (calls[key] ?? 0) + 1)
const editorPrompts: string[] = []
let release: (() => void) | undefined
let hold: Promise<void> | undefined
const held = (): void => {
  hold = new Promise<void>((r) => (release = r))
}

const chain = (ids: string[]) => ({
  thought: 'One after the other.',
  entry: ids[0],
  nodes: ids.map((id) => ({ id, role: `Does ${id}`, instructions: `Do ${id}.` })),
  edges: ids.slice(1).map((id, i) => ({ from: ids[i], to: id })),
})
const graphFor = (request: string) => {
  if (request.includes('fix it')) return chain(['find', 'write'])
  if (request.includes('steer me')) return chain(['first', 'second'])
  if (request.includes('wait forever')) return chain(['wait'])
  if (request.includes('hello')) return { thought: 'Small talk.', entry: '', nodes: [], edges: [] }
  return chain(['solo'])
}
const nodeOf = (req: IChatRequest): string | undefined =>
  /You are the node "([a-z0-9_-]+)"/.exec(userOf(req))?.[1]

before(async () => {
  if (SKIP) return
  stack = await startStack(
    (req) => {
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
        return { text: JSON.stringify({ mode: 'keep', reason: 'fine', ops: [] }) }
      }
      const stage = stageOf(req)
      if (stage === 'replanner')
        return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
      const node = nodeOf(req)
      if (node) {
        const n = count(`${node}-${stage}`)
        if (node === 'find') return { status: 401, text: 'refused' }
        if (stage === 'planner') return { text: planJson(['n']) }
        if (stage === 'synthesizer') return { text: `${node} did it` }
        if ((node === 'first' || node === 'wait') && n === 1 && hold) {
          return { text: `${node} done`, after: hold }
        }
        return { text: `${node} worked` }
      }
      if (stage === 'planner') return { text: planJson(['a']) }
      if (stage === 'synthesizer') return { text: 'hi there' }
      return { text: 'said hi' }
    },
    { SESSION_MODE: 'orchestrator', TURN_MAX_ATTEMPTS: '2' },
  )
})

after(async () => {
  release?.()
  await stack?.stop()
})

const ended = (seen: ISseEvent[]) => seen.some((e) => e.data.event.type === 'turn.ended')
const types = (events: ISseEvent[]): string[] => events.map((e) => e.data.event.type)

test(
  'a graph turn: a visit fails, the editor adds a node (recorded as version 2), the answer',
  { skip: SKIP },
  async () => {
    const client = api(stack)
    const { body } = await client.post('/sessions', { message: 'fix it: find and write' })
    const sessionId = body.sessionId as string
    const { events } = await readStream(
      `${stack.base}/sessions/${sessionId}/events`,
      client.headers,
      ended,
      150_000,
    )
    const end = events.at(-1)!.data.event
    assert.equal(end.status, 'completed', JSON.stringify(end))
    assert.equal(end.text, 'write did it')
    const t = types(events)
    assert.equal(t[0], 'turn.started')
    assert.equal(t[1], 'orchestrator.graph')
    for (const type of ['pipeline.started', 'orchestrator.edit', 'pipeline.revised']) {
      assert.ok(t.includes(type), `${type} in ${t.join(', ')}`)
    }
    assert.equal(calls.editor, 1, 'asked once: the answer is recorded for every later replay')
    assert.equal(calls['fixer-synthesizer'], 1)
    assert.equal(calls['write-synthesizer'], 1)
    // The visit's own stream is served under the session.
    const visit = await readStream(
      `${stack.base}/sessions/${sessionId}/pipelines/graph-1/nodes/fixer/1/events`,
      client.headers,
      ended,
      30_000,
    )
    assert.equal(visit.events.at(-1)!.data.event.status, 'completed')
    const state = (await client.get(`/sessions/${sessionId}`)).body as unknown as ISessionView
    assert.deepEqual(state.history.at(-1), { role: 'assistant', content: 'write did it' })
  },
)

test('small talk: no graph, the turn runs as an ordinary one', { skip: SKIP }, async () => {
  const client = api(stack)
  const { body } = await client.post('/sessions', { message: 'hello there' })
  const sessionId = body.sessionId as string
  const { events } = await readStream(
    `${stack.base}/sessions/${sessionId}/events`,
    client.headers,
    ended,
    90_000,
  )
  assert.equal(events.at(-1)!.data.event.text, 'hi there')
  assert.ok(!types(events).some((x) => x.startsWith('pipeline.')))
})

test(
  'a steered message reaches the editor at the next pause, once; it stays with the turn',
  { skip: SKIP },
  async () => {
    held()
    const client = api(stack)
    const { body } = await client.post('/sessions', { message: 'steer me through it' })
    const sessionId = body.sessionId as string
    await until('first to be asked', () => (calls['first-executor'] ?? 0) > 0, 120_000)
    const sent = await client.post(`/sessions/${sessionId}/messages`, {
      text: 'also mention the weather',
      id: 'steer-1',
      steer: true,
    })
    assert.equal(sent.status, 202)
    release?.()
    hold = undefined
    const { events } = await readStream(
      `${stack.base}/sessions/${sessionId}/events`,
      client.headers,
      ended,
      120_000,
    )
    assert.equal(events.at(-1)!.data.event.text, 'second did it')
    const told = editorPrompts.filter((p) => p.includes('also mention the weather'))
    assert.equal(told.length, 1)
    assert.match(told[0]!, /the person wrote: also mention the weather/)
    const state = (await client.get(`/sessions/${sessionId}`)).body as unknown as ISessionView
    assert.deepEqual(state.turns.at(-1)?.steered, ['steer-1'])
    assert.deepEqual(state.queued, [])
  },
)

test('a stop mid-graph stops the graph; the turn is stopped', { skip: SKIP }, async () => {
  held()
  const client = api(stack)
  const { body } = await client.post('/sessions', { message: 'wait forever' })
  const sessionId = body.sessionId as string
  await until('the node to be asked', () => (calls['wait-executor'] ?? 0) > 0, 120_000)
  assert.equal((await client.post(`/sessions/${sessionId}/stop`, {})).status, 202)
  release?.()
  hold = undefined
  const { events } = await readStream(
    `${stack.base}/sessions/${sessionId}/events`,
    client.headers,
    ended,
    120_000,
  )
  assert.equal(events.at(-1)!.data.event.status, 'stopped')
})
