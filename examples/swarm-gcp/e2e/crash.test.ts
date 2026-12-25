// A turn whose attempt dies mid-run resumes from its journal (mirrors examples/swarm's
// tests/integration/crash.test.ts): what the attempt before had done - the planner's answer, the
// executor's call of the write tool, the tool's result - is REPLAYED, not done again: the model is
// not asked again for a call on record, the write does not run twice.
//
//   (a) the attempt fails BETWEEN two steps: after the write, the provider fails the next step's
//       call (a 500, and no retries of it: the settings say 0), the run fails, the worker answers 500 and
//       Cloud Tasks (the stand-in) delivers the task again - the next attempt
//       resumes the run from its checkpoint, and the planner and the step that wrote are not asked
//       again;
//   (b) the worker dies: its process is killed (SIGKILL) while the attempt waits for the model -
//       the task's request breaks, Cloud Tasks (the stand-in) delivers it again, and a new worker
//       process resumes the run from Firestore.
//
// What is assumed about the core: a run that fails BETWEEN two planned steps - (a): step `a`
// wrote and ended, step `b`'s call fails - resumes at step `b`, replaying everything before it.
// A run that fails INSIDE a step, after a tool of that same step ran, re-runs that step's tools
// today (the core's fix is PR #90): no test here depends on that case either way.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import {
  api,
  planJson,
  readStream,
  roundOf,
  stageOf,
  SKIP,
  startStack,
  stepOf,
  toolResults,
  until,
  userOf,
  type IChatRequest,
  type ISseEvent,
  type IStack,
} from './harness.ts'

let stack: IStack
// Per note: how many of its step-b calls fail (with AGENT_LLM_MAX_RETRIES=0 nothing retries a
// call: one failure fails the first attempt), and whether the executor's second round is slow the first time
// it is asked.
const failing = new Map<string, number>()
const slowOnce = new Set<string>()

const noteOf = (req: IChatRequest): string =>
  /note: ([a-z]+)/.exec(JSON.stringify(req.messages))?.[1] ?? '?'

before(async () => {
  if (SKIP) return
  stack = await startStack(
    (req) => {
      const stage = stageOf(req)
      if (stage === 'planner') return { text: planJson(['a', 'b']) }
      if (stage === 'replanner')
        return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
      const note = noteOf(req)
      if (stage === 'synthesizer') return { text: `final: ${userOf(req).slice(0, 4000)}` }
      if (stepOf(req) === 'b') {
        const left = failing.get(note) ?? 0
        if (left > 0) {
          failing.set(note, left - 1)
          return { status: 500, text: 'the provider is down' }
        }
        return { text: 'b done' }
      }
      if (roundOf(req) === 0) return { toolCalls: [{ name: 'docs__echo', args: { text: note } }] }
      if (slowOnce.delete(note))
        return { text: `results: ${toolResults(req).join(' | ')}`, delayMs: 8000 }
      return { text: `results: ${toolResults(req).join(' | ')}` }
    },
    { AGENT_LLM_MAX_RETRIES: '0' },
  )
})

after(async () => {
  await stack?.stop()
})

const ended = (turn: number) => (seen: ISseEvent[]) =>
  seen.some((e) => e.data.event.type === 'turn.ended' && e.data.turn === turn)
const echoes = (text: string): number =>
  stack.mcp.calls.filter((c) => c.name === 'echo' && (c.args as { text: string }).text === text)
    .length
const asked = (note: string, stage: string, round?: number, step = 'a'): number =>
  stack.model.requests.filter(
    (r) =>
      noteOf(r) === note &&
      stageOf(r) === stage &&
      (stage !== 'executor' || stepOf(r) === step) &&
      (round === undefined || roundOf(r) === round),
  ).length

test(
  '(a) the attempt fails after the write, between two steps: the next delivery replays the journal, nothing runs twice',
  { skip: SKIP },
  async () => {
    failing.set('alpha', 1)
    const client = api(stack)
    const { body } = await client.post('/sessions', { message: 'note: alpha' })
    const sessionId = body.sessionId as string
    const done = await readStream(
      `${stack.base}/sessions/${sessionId}/events`,
      client.headers,
      ended(1),
      120_000,
    )
    const end = done.events.at(-1)!.data.event
    assert.equal(end.status, 'completed', JSON.stringify(end))
    assert.match(String(end.text), /echo:alpha/)
    assert.equal(echoes('alpha'), 1, 'the write ran once')
    assert.equal(asked('alpha', 'planner'), 1, 'the planner was not asked again')
    assert.equal(asked('alpha', 'executor', 0), 1, 'the step that wrote was not asked again')
    assert.equal(asked('alpha', 'executor', 1), 1)
    assert.equal(asked('alpha', 'executor', undefined, 'b'), 2, 'the failed call, again, live')
    // The second attempt is in the stream, after the first.
    assert.ok(done.events.some((e) => e.data.event.attempt === 2))
    assert.equal(end.attempt, 2)
  },
)

test(
  '(b) the worker is killed mid-step: the task is delivered again, the turn goes on and the write runs once',
  { skip: SKIP },
  async () => {
    slowOnce.add('beta')
    const client = api(stack)
    const { body } = await client.post('/sessions', { message: 'note: beta' })
    const sessionId = body.sessionId as string
    // The write ran; the attempt now waits for the model's slow answer.
    await until('the write', () => (echoes('beta') === 1 ? true : undefined))
    await until('the slow call', () => (asked('beta', 'executor', 1) === 1 ? true : undefined))
    await stack.restartWorker()
    const done = await readStream(
      `${stack.base}/sessions/${sessionId}/events`,
      client.headers,
      ended(1),
      180_000,
    )
    const end = done.events.at(-1)!.data.event
    assert.equal(end.status, 'completed', JSON.stringify(end))
    assert.equal(echoes('beta'), 1, 'the write ran once')
    assert.equal(asked('beta', 'planner'), 1, 'the planner was not asked again')
    assert.equal(asked('beta', 'executor', 0), 1, 'the call of the write was replayed')
  },
)

// A task is delivered at least once - sometimes twice, while its attempt is alive. The second
// delivery must not stop the attempt, and must not run its tool call again.
test(
  '(c) the task is delivered a second time while its attempt works: the duplicate is told busy, the attempt finishes, the write runs once',
  { skip: SKIP },
  async () => {
    slowOnce.add('gamma')
    const client = api(stack)
    const { body } = await client.post('/sessions', { message: 'note: gamma' })
    const sessionId = body.sessionId as string
    await until('the write', () => (echoes('gamma') === 1 ? true : undefined))
    await until('the slow call', () => (asked('gamma', 'executor', 1) === 1 ? true : undefined))
    // The session's turn task (other sessions of this file may still have tasks about).
    const made = stack.tasks.created.find(
      (c) =>
        c.queue === 'swarm-turns' &&
        Buffer.from(
          String((c.task.httpRequest as { body?: string } | undefined)?.body ?? ''),
          'base64',
        )
          .toString()
          .includes(sessionId),
    )
    const task = stack.tasks
      .pending('swarm-turns')
      .find((t) => t.running && String(made?.task.name).endsWith(`/${t.id}`))
    assert.ok(task, 'the attempt is one open request of the queue')
    // The same task again, to the same worker (longer than a lease: the holder renews meanwhile).
    assert.equal(await stack.tasks.duplicate(task.id), 503)
    const done = await readStream(
      `${stack.base}/sessions/${sessionId}/events`,
      client.headers,
      ended(1),
      180_000,
    )
    const end = done.events.at(-1)!.data.event
    assert.equal(end.status, 'completed', JSON.stringify(end))
    assert.equal(end.attempt, 1, 'the one attempt finished the turn')
    assert.equal(echoes('gamma'), 1, 'the write ran once')
    assert.equal(asked('gamma', 'planner'), 1)
    assert.equal(asked('gamma', 'executor', 0), 1)
    assert.equal(asked('gamma', 'executor', 1), 1, 'the slow call was not made again')
    // The phase counted one attempt.
    const phase = (await stack.paths.phase(sessionId, 'turn:1', 0).get()).data()
    assert.equal(phase?.attempts, 1)
  },
)
