// What is this platform's own, end to end: the worker is not a public endpoint, a worker that is
// told to stop (SIGTERM: a scale-in, a new revision) hands its turn over, a task the queue lost
// is enqueued again by the session's watchdog, effects a process could not make are made by the
// sweep, and the idle timer is a scheduled task.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { TASK_SECRET_HEADER } from '../src/tasks.ts'
import {
  api,
  planJson,
  readStream,
  roundOf,
  SKIP,
  stageOf,
  startStack,
  TASK_SECRET,
  TOKEN,
  toolResults,
  until,
  type IChatRequest,
  type ISseEvent,
  type IStack,
} from './harness.ts'

let stack: IStack
const slowOnce = new Set<string>()

const noteOf = (req: IChatRequest): string =>
  /note: ([a-z]+)/.exec(JSON.stringify(req.messages))?.[1] ?? '?'

const script = (req: IChatRequest) => {
  const stage = stageOf(req)
  if (stage === 'planner') return { text: planJson(['a']) }
  if (stage === 'replanner') return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
  if (stage === 'synthesizer') return { text: 'final: written' }
  const note = noteOf(req)
  if (roundOf(req) === 0) return { toolCalls: [{ name: 'docs__echo', args: { text: note } }] }
  if (slowOnce.delete(note)) {
    return { text: `results: ${toolResults(req).join(' | ')}`, delayMs: 15_000 }
  }
  return { text: `results: ${toolResults(req).join(' | ')}` }
}

before(async () => {
  if (SKIP) return
  stack = await startStack(script, { LEASE_TTL_MS: '1500' })
})

after(async () => {
  await stack?.stop()
})

const ended = (seen: ISseEvent[]) => seen.some((e) => e.data.event.type === 'turn.ended')
const echoes = (text: string): number =>
  stack.mcp.calls.filter((c) => c.name === 'echo' && (c.args as { text: string }).text === text)
    .length
const turnTasks = () => stack.tasks.deliveries.filter((d) => d.queue === 'swarm-turns')

test(
  'the worker is not a public endpoint: a task route answers only Cloud Tasks; the gateway has none',
  { skip: SKIP },
  async () => {
    const client = api(stack)
    const { body } = await client.post('/sessions', {})
    const task = { sessionId: body.sessionId, turn: 1, k: 0 }
    const post = (base: string, path: string, headers: Record<string, string>) =>
      fetch(`${base}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(task),
      })
    for (const path of [
      '/tasks/turn',
      '/tasks/child',
      '/tasks/pipeline',
      '/tasks/timer',
      '/tasks/sweep',
    ]) {
      // No secret; the gateway's bearer token; a wrong secret.
      const refused: Record<string, string>[] = [
        {},
        { authorization: `Bearer ${TOKEN}` },
        { [TASK_SECRET_HEADER]: 'not-the-secret-0123456789' },
      ]
      for (const headers of refused) {
        const res = await post(stack.worker.base, path, headers)
        assert.equal(res.status, 401, `${path} ${JSON.stringify(Object.keys(headers))}`)
        await res.body?.cancel()
      }
      // The gateway serves no task route at all, whatever is sent.
      const res = await post(stack.base, path, {
        authorization: `Bearer ${TOKEN}`,
        [TASK_SECRET_HEADER]: TASK_SECRET,
      })
      assert.equal(res.status, 404, path)
      await res.body?.cancel()
    }
    // And the worker serves nothing of the API.
    const api404 = await fetch(`${stack.worker.base}/sessions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}`, [TASK_SECRET_HEADER]: TASK_SECRET },
    })
    assert.equal(api404.status, 404)
    // With the secret a task is taken (this one names a phase that is not there: done).
    const ok = await post(stack.worker.base, '/tasks/turn', { [TASK_SECRET_HEADER]: TASK_SECRET })
    assert.equal(ok.status, 200)
    for (const base of [stack.base, stack.worker.base]) {
      assert.equal((await fetch(`${base}/readyz`)).status, 200)
    }
  },
)

test(
  'a worker told to stop (SIGTERM) hands its turn over: another worker resumes it, the write runs once, no attempt is spent',
  { skip: SKIP },
  async () => {
    slowOnce.add('gamma')
    const client = api(stack)
    const { body } = await client.post('/sessions', { message: 'note: gamma' })
    const sessionId = body.sessionId as string
    // The write ran; the attempt now waits for the model's slow answer.
    await until('the write', () => echoes('gamma') === 1)
    await until('the slow call', () =>
      stack.model.requests.some(
        (r) => noteOf(r) === 'gamma' && stageOf(r) === 'executor' && roundOf(r) === 1,
      ),
    )
    const leaving = stack.worker
    const next = await stack.startWorker()
    stack.route(next)
    const t0 = Date.now()
    const code = await leaving.terminate()
    assert.equal(code, 0, leaving.output())
    assert.ok(Date.now() - t0 < 6000, 'within the time Cloud Run gives a container')
    const done = await readStream(
      `${stack.base}/sessions/${sessionId}/events`,
      client.headers,
      ended,
      60_000,
    )
    const end = done.events.at(-1)!.data.event
    assert.equal(end.status, 'completed', JSON.stringify(end))
    assert.equal(end.attempt, 2, 'the same run, resumed')
    assert.equal(echoes('gamma'), 1, 'the write is answered from the journal')
    const planners = stack.model.requests.filter(
      (r) => noteOf(r) === 'gamma' && stageOf(r) === 'planner',
    )
    assert.equal(planners.length, 1)
    // The stopped attempt answered 503 (not counted); the next delivery finished the turn.
    const mine = turnTasks().filter((d) => d.body.includes(sessionId))
    assert.deepEqual(
      mine.map((d) => d.status),
      [503, 200],
    )
    const phase = (await stack.paths.phase(sessionId, 'turn:1', 0).get()).data() as {
      attempts: number
    }
    assert.equal(phase.attempts, 1)
  },
)

test(
  'a task the queue lost is enqueued again by the watchdog: the turn runs',
  { skip: SKIP },
  async () => {
    const client = api(stack)
    stack.tasks.pause()
    const { body } = await client.post('/sessions', { message: 'note: delta' })
    const sessionId = body.sessionId as string
    const lost = stack.tasks.pending('swarm-turns')
    assert.equal(lost.length, 1)
    assert.equal(stack.tasks.drop(lost[0]!.id), true)
    stack.tasks.resume()
    // Nothing runs it... until the watchdog (every 4 lease TTLs) finds the phase silent and its
    // task gone.
    const done = await readStream(
      `${stack.base}/sessions/${sessionId}/events`,
      client.headers,
      ended,
      60_000,
    )
    assert.equal(done.events.at(-1)!.data.event.status, 'completed')
    assert.equal(echoes('delta'), 1)
    const phase = (await stack.paths.phase(sessionId, 'turn:1', 0).get()).data() as {
      redrives: number
      attempts: number
    }
    assert.equal(phase.redrives, 1)
    assert.equal(phase.attempts, 1)
  },
)

test(
  'effects a process could not make (Cloud Tasks was down) are made by the sweep',
  { skip: SKIP },
  async () => {
    const client = api(stack)
    // The gateway commits the session and its first turn, and cannot enqueue the task.
    stack.tasks.failApi(1)
    const created = await client.post('/sessions', { message: 'note: eta' })
    assert.equal(created.status, 201, 'the session is there all the same')
    const sessionId = created.body.sessionId as string
    await new Promise((r) => setTimeout(r, 1500))
    assert.equal(echoes('eta'), 0)
    const meta = (await stack.paths.session(sessionId).get()).data() as { outboxAt?: number }
    assert.ok(meta.outboxAt !== undefined, 'its document says an effect is waiting')
    // Cloud Scheduler's job, every minute.
    const sweep = await fetch(`${stack.worker.base}/tasks/sweep`, {
      method: 'POST',
      headers: { [TASK_SECRET_HEADER]: TASK_SECRET },
    })
    assert.equal(sweep.status, 200)
    assert.ok(((await sweep.json()) as { drained: number }).drained >= 1)
    const done = await readStream(
      `${stack.base}/sessions/${sessionId}/events`,
      client.headers,
      ended,
      60_000,
    )
    assert.equal(done.events.at(-1)!.data.event.status, 'completed')
    assert.equal(echoes('eta'), 1)
  },
)

test(
  'the idle timer is a scheduled task: a session nobody talks to ends; the gateway ends its streams on SIGTERM',
  { skip: SKIP },
  async () => {
    const idle = await startStack(script, { SESSION_IDLE_TIMEOUT_MS: '2000', LEASE_TTL_MS: '1500' })
    try {
      const client = api(idle)
      const { body } = await client.post('/sessions', { message: 'note: theta' })
      const sessionId = body.sessionId as string
      await client.state(sessionId, (s) => s.status === 'idle')
      const t0 = Date.now()
      await client.state(sessionId, (s) => s.status === 'ended', 30_000)
      assert.ok(Date.now() - t0 >= 1500, 'not before its time')
      assert.equal(
        (await client.post(`/sessions/${sessionId}/messages`, { text: 'late' })).status,
        409,
      )
      // The timer task ended it: the worker commits the end, makes its effects, THEN answers the
      // task - so the end can be seen before the answer is recorded. Wait for the answer.
      await until('the timer task answered 200', () =>
        idle.tasks.deliveries.some((d) => d.url.endsWith('/tasks/timer') && d.status === 200),
      )
      // An open stream ends when the gateway is told to stop (the client reconnects elsewhere).
      const res = await fetch(`${idle.base}/sessions/${sessionId}/events`, {
        headers: client.headers,
      })
      assert.equal(res.status, 200)
      const reader = res.body!.getReader()
      await reader.read()
      const code = idle.gateway.terminate()
      for (;;) {
        const { done } = await reader.read()
        if (done) break
      }
      assert.equal(await code, 0)
    } finally {
      await idle.stop()
    }
  },
)
