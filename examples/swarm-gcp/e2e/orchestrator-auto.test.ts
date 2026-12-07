// SESSION_MODE=auto on Google Cloud's stack (Firestore): a fresh turn's task asks first which mode the turn runs in
// - the core's chooseMode: here the language model's triage ("You are the Triage"; no decision model
// in the env) - and RECORDS the answer in the session (`mode.<turn>`) and as the turn.started
// marker's `mode` before the turn runs as a graph of agents or as an ordinary turn. The record
// answers every later delivery of the turn's task: the triage is asked once per turn.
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
  userOf,
  type ISseEvent,
  type IStack,
} from './harness.ts'

let stack: IStack
const calls: Record<string, number> = {}
const count = (key: string): number => (calls[key] = (calls[key] ?? 0) + 1)

before(async () => {
  if (SKIP) return
  stack = await startStack(
    (req) => {
      const system = systemOf(req)
      if (system.includes('You are the Triage')) {
        count('triage')
        const team = userOf(req).includes('team')
        return {
          text: JSON.stringify({
            route: team ? 'graph' : 'plan',
            reason: team ? 'a team' : 'steps',
          }),
        }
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
        if (stage === 'planner') return { text: planJson(['n']) }
        if (stage === 'synthesizer') return { text: `${node} did it` }
        return { text: `${node} worked` }
      }
      count(`plain-${stage}`)
      if (stage === 'planner') return { text: planJson(['a']) }
      if (stage === 'synthesizer') return { text: 'planned answer' }
      return { text: 'did a' }
    },
    { SESSION_MODE: 'auto', TURN_MAX_ATTEMPTS: '2' },
  )
})

after(async () => {
  await stack?.stop()
})

const ended = (seen: ISseEvent[]) => seen.some((e) => e.data.event.type === 'turn.ended')
const types = (events: ISseEvent[]): string[] => events.map((e) => e.data.event.type)
const modeOf = (events: ISseEvent[]) =>
  events.find((e) => e.data.event.type === 'turn.started')?.data.event.mode as
    { mode: string; by: string } | undefined

test(
  'auto -> orchestrator: the triage picks a graph; recorded, then the graph runs',
  { skip: SKIP },
  async () => {
    const client = api(stack)
    const before = { ...calls }
    const { body } = await client.post('/sessions', { message: 'a team job: research and write' })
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
    assert.deepEqual(
      [modeOf(events)?.mode, modeOf(events)?.by],
      ['orchestrator', 'model'],
      "the choice is the turn.started marker's mode",
    )
    assert.ok(types(events).includes('orchestrator.graph'))
    assert.equal((calls.triage ?? 0) - (before.triage ?? 0), 1, 'asked once')
    assert.equal((calls.orchestrator ?? 0) - (before.orchestrator ?? 0), 1)
  },
)

test('auto -> plan: the triage says plan; an ordinary turn, no graph', { skip: SKIP }, async () => {
  const client = api(stack)
  const before = { ...calls }
  const { body } = await client.post('/sessions', { message: 'look this up and summarize' })
  const sessionId = body.sessionId as string
  const { events } = await readStream(
    `${stack.base}/sessions/${sessionId}/events`,
    client.headers,
    ended,
    150_000,
  )
  const end = events.at(-1)!.data.event
  assert.equal(end.status, 'completed', JSON.stringify(end))
  assert.equal(end.text, 'planned answer')
  assert.equal(modeOf(events)?.mode, 'plan')
  assert.equal((calls.triage ?? 0) - (before.triage ?? 0), 1)
  assert.equal((calls.orchestrator ?? 0) - (before.orchestrator ?? 0), 0, 'no graph planned')
  assert.ok(!types(events).some((x) => x.startsWith('orchestrator.')))
  const state = (await client.get(`/sessions/${sessionId}`)).body as unknown as ISessionView
  assert.deepEqual(state.history.at(-1), { role: 'assistant', content: 'planned answer' })
})
