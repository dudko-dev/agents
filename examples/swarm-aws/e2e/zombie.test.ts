// A worker PAUSED (SIGSTOP) before its run wrote its first snapshot - in the middle of the planner
// call, with the run bound to the turn and nothing to resume (mirrors examples/swarm's
// tests/integration/zombie.test.ts): it renews no lease and extends its message's visibility no
// more, so SQS (the stand-in) hands the message out again; the delivery lands on another worker,
// which watches the run's lease stand still for a TTL, cannot resume that run (no plan on
// record) and starts the turn's next run. Before it does, it supersedes the first run (its fence
// goes to the top), so when the paused worker wakes (SIGCONT) - and does not know yet that it
// lost the turn - its very next journal append is refused, the core stops the run fail-closed,
// and its tool call never runs. The write runs once, and the turn ends once, with the second
// run's answer.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { getItem, query } from '../src/dynamo.ts'
import { SUPERSEDED_FENCE } from '../src/store.ts'
import {
  api,
  planJson,
  readStream,
  roundOf,
  SKIP,
  stageOf,
  startStack,
  toolResults,
  TURNS,
  until,
  type IChatRequest,
  type IProcess,
  type ISseEvent,
  type IStack,
} from './harness.ts'

let stack: IStack
let slowPlanner = true

const noteOf = (req: IChatRequest): string =>
  /note: ([a-z]+)/.exec(JSON.stringify(req.messages))?.[1] ?? '?'

before(async () => {
  if (SKIP) return
  stack = await startStack(
    (req) => {
      const stage = stageOf(req)
      if (stage === 'planner') {
        // The first attempt's planner answer comes while its worker is stopped.
        if (slowPlanner) {
          slowPlanner = false
          return { text: planJson(['a']), delayMs: 1500 }
        }
        return { text: planJson(['a']) }
      }
      if (stage === 'replanner')
        return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
      if (stage === 'synthesizer') return { text: 'final: written' }
      if (roundOf(req) === 0) {
        return { toolCalls: [{ name: 'docs__echo', args: { text: noteOf(req) } }] }
      }
      return { text: `results: ${toolResults(req).join(' | ')}` }
    },
    { LEASE_TTL_MS: '1500' },
  )
})

after(async () => {
  await stack?.stop()
})

const echoes = (text: string): number =>
  stack.mcp.calls.filter((c) => c.name === 'echo' && (c.args as { text: string }).text === text)
    .length

interface IRun {
  runId: string
  runNo: number
  fence: number
  status: string | null
}

const runsOf = async (sessionId: string): Promise<IRun[]> =>
  (await query<IRun>(stack.db, { pk: stack.paths.session(sessionId).pk, prefix: 'run/' })).map(
    (f) => f.data,
  )

test(
  'a paused attempt is superseded: the turn ends once on another worker, and the woken one writes nothing',
  { skip: SKIP },
  async () => {
    const client = api(stack)
    const paused: IProcess = stack.worker
    const { body } = await client.post('/sessions', { message: 'note: zeta' })
    const sessionId = body.sessionId as string
    // Its run is bound and its planner call is out: stop the worker there.
    await until('the planner call', () =>
      stack.model.requests.some((r) => stageOf(r) === 'planner' && noteOf(r) === 'zeta'),
    )
    await until('the run is bound', async () => (await runsOf(sessionId)).length > 0)
    paused.pause()
    const first = (await runsOf(sessionId))[0]!
    const received = stack.sqs.stats(TURNS).received
    // Another task of the service takes what comes next.
    await stack.startWorker()
    const done = await readStream(
      `${stack.base}/sessions/${sessionId}/events`,
      client.headers,
      (seen: ISseEvent[]) => seen.some((e) => e.data.event.type === 'turn.ended'),
      90_000,
    )
    const end = done.events.at(-1)!.data.event
    assert.equal(end.status, 'completed', JSON.stringify(end))
    assert.equal(echoes('zeta'), 1)
    // The turn's second run did it; the first one is fenced to the top.
    const runs = await runsOf(sessionId)
    assert.equal(runs.length, 2)
    const superseded = runs.find((r) => r.runId === first.runId)!
    assert.equal(superseded.fence, SUPERSEDED_FENCE)
    assert.equal(end.runId, runs.find((r) => r.runNo === 2)!.runId)
    // The message came back by itself (nobody extended its visibility): received again.
    assert.ok(stack.sqs.stats(TURNS).received > received, 'a second delivery of the message')

    // The paused worker wakes: the planner's answer is in its socket, it goes on - and is
    // stopped at its first write.
    const modelCalls = stack.model.requests.length
    paused.resume()
    await until(
      'the woken attempt gave up',
      () => /an attempt failed|a task failed|could not be answered/.test(paused.output()),
      30_000,
    ).catch(() => {})
    await new Promise((r) => setTimeout(r, 1500))
    assert.equal(echoes('zeta'), 1, 'the superseded attempt made no tool call')
    assert.equal(
      stack.model.requests.slice(modelCalls).filter((r) => stageOf(r) === 'executor').length,
      0,
      'nor a model call after its plan',
    )
    assert.equal(superseded.status, null, 'it put nothing on record')
    assert.equal(
      (await getItem<IRun>(stack.db, stack.paths.run(sessionId, first.runId)))!.status,
      null,
    )
    const state = await client.get(`/sessions/${sessionId}`)
    const turns = state.body.turns as { status: string; runId: string }[]
    assert.equal(turns.length, 1)
    assert.equal(turns[0]!.status, 'completed')
    assert.equal(turns[0]!.runId, end.runId)
    // One turn.ended, and nothing of the superseded run's after it.
    const all = await readStream(
      `${stack.base}/sessions/${sessionId}/events`,
      client.headers,
      (seen: ISseEvent[]) => seen.some((e) => e.data.event.type === 'turn.ended'),
      10_000,
    )
    assert.equal(all.events.filter((e) => e.data.event.type === 'turn.ended').length, 1)
    assert.equal(all.events.at(-1)!.data.event.type, 'turn.ended')
    // And the woken worker's message does not loop: the phase has its outcome.
    await until(
      'the queue is empty',
      () => stack.sqs.bodies(TURNS).filter((m) => m.sessionId === sessionId).length === 0,
      30_000,
    )
  },
)
