// A worker PAUSED (SIGSTOP) before its run wrote its first snapshot - in the middle of the planner
// call, with the run bound to the turn and nothing to resume (mirrors examples/swarm's
// tests/integration/zombie.test.ts): it renews no lease, the session's WATCHDOG finds its phase
// silent with its task handed out, and enqueues the task again; the next delivery lands on
// another worker, which cannot resume that run (no plan on record) and starts the turn's next
// run. Before it does, it supersedes the first run (its fence goes to the top), so when the
// paused worker wakes (SIGCONT) - and does not know yet that it lost the turn - its very next
// journal append is refused, the core stops the run fail-closed, and its tool call never runs.
// The write runs once, and the turn ends once, with the second run's answer.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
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
    // A short lease: the watchdog looks every 6 s and is patient for 4.5 s.
    { LEASE_TTL_MS: '1500' },
  )
})

after(async () => {
  await stack?.stop()
})

const echoes = (text: string): number =>
  stack.mcp.calls.filter((c) => c.name === 'echo' && (c.args as { text: string }).text === text)
    .length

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
    await until('the run is bound', async () => !(await stack.paths.runs(sessionId).get()).empty)
    paused.pause()
    const first = (await stack.paths.runs(sessionId).get()).docs[0]!.data() as { runId: string }
    // Another instance takes what comes next.
    const other = await stack.startWorker()
    stack.route(other)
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
    const runs = (await stack.paths.runs(sessionId).get()).docs.map(
      (d) => d.data() as { runId: string; runNo: number; fence: number; status: string | null },
    )
    assert.equal(runs.length, 2)
    const superseded = runs.find((r) => r.runId === first.runId)!
    assert.equal(superseded.fence, SUPERSEDED_FENCE)
    assert.equal(end.runId, runs.find((r) => r.runNo === 2)!.runId)
    // The task was enqueued again by the watchdog (the first one is still with the paused worker).
    assert.ok(
      stack.tasks.created.filter((c) => c.queue === 'swarm-turns').length >= 2,
      'a second task for the phase',
    )

    // The paused worker wakes: the planner's answer is in its socket, it goes on - and is
    // stopped at its first write.
    const modelCalls = stack.model.requests.length
    paused.resume()
    await until(
      'the woken attempt answered its task',
      () => stack.tasks.deliveries.filter((d) => d.queue === 'swarm-turns').length >= 3,
      30_000,
    )
    await new Promise((r) => setTimeout(r, 1000))
    assert.equal(echoes('zeta'), 1, 'the superseded attempt made no tool call')
    assert.equal(
      stack.model.requests.slice(modelCalls).filter((r) => stageOf(r) === 'executor').length,
      0,
      'nor a model call after its plan',
    )
    assert.equal(superseded.status, null, 'it put nothing on record')
    assert.equal(
      ((await stack.paths.run(sessionId, first.runId).get()).data() as { status: string | null })
        .status,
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
  },
)
