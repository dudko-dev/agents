// What is this platform's own, end to end: the worker has no way in but its queues (it listens on
// nothing, and what is not a task on a queue is dropped), a worker that is told to stop (SIGTERM:
// a scale-in, a deploy) hands its turn over, a message the queue lost is sent again by the
// session's watchdog, effects a process could not make are made by the sweep, and the idle timer
// is a delayed message.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { after, before, test } from 'node:test'
import { SendMessageCommand } from '@aws-sdk/client-sqs'
import { getItem } from '../src/dynamo.ts'
import { createSqsClient } from '../src/queue.ts'
import {
  api,
  CONTROL,
  planJson,
  readStream,
  roundOf,
  SKIP,
  stageOf,
  startStack,
  TOKEN,
  toolResults,
  TURNS,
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

interface IPhase {
  attempts: number
  redrives: number
  status?: string
}
const phaseOf = (sessionId: string): Promise<IPhase | undefined> =>
  getItem<IPhase>(stack.db, stack.paths.phase(sessionId, 'turn:1', 0))

test(
  'the worker is not an endpoint: it listens on nothing, the gateway has no task route, and what is not a task on its queues is dropped',
  { skip: SKIP },
  async () => {
    // The worker process holds no listening socket at all.
    const lsof = spawnSync(
      'lsof',
      ['-nP', '-a', '-p', String(stack.worker.child.pid), '-iTCP', '-sTCP:LISTEN'],
      {
        encoding: 'utf8',
      },
    )
    if (!lsof.error) {
      assert.equal(lsof.stdout.trim(), '', `the worker listens:\n${lsof.stdout}`)
    }
    // The gateway serves the API and nothing else: no route reaches the session logic's tasks.
    for (const path of ['/tasks/turn', '/tasks/sweep', '/tasks/timer', '/sweep']) {
      const res = await fetch(`${stack.base}${path}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({ task: 'sweep', sessionId: 's1', turn: 1, k: 0 }),
      })
      assert.equal(res.status, 404, path)
    }
    // A session with a turn that waits (its worker is slow): what junk on the queues could harm.
    slowOnce.add('alpha')
    const client = api(stack)
    const { body } = await client.post('/sessions', { message: 'note: alpha' })
    const sessionId = body.sessionId as string
    await until('the write', () => echoes('alpha') === 1)
    // Whoever could send to a queue (IAM says who): the worker takes nothing that is not a task
    // of a session's own.
    const sqs = createSqsClient({ region: 'us-east-1', endpoint: stack.sqs.endpoint })
    const junk: [string, string][] = [
      [TURNS, '{nope'],
      [TURNS, JSON.stringify({ task: 'turn', sessionId: `${sessionId}/../x`, turn: 1, k: 0 })],
      [
        TURNS,
        JSON.stringify({ task: 'child', sessionId, workflowId: 'subagent-other-run-1-a', k: 0 }),
      ],
      [CONTROL, JSON.stringify({ task: 'purge', sessionId })],
      [CONTROL, JSON.stringify({ task: 'timer', sessionId: 'no-such-session', at: 1 })],
      [
        CONTROL,
        JSON.stringify({ task: 'pipeline', sessionId, workflowId: 'pipeline-other-run-1-p' }),
      ],
    ]
    try {
      for (const [queue, MessageBody] of junk) {
        await sqs.send(new SendMessageCommand({ QueueUrl: stack.sqs.urlOf(queue), MessageBody }))
      }
      // Every one of them is taken off its queue (dropped, or done with nothing to do)...
      await until(
        'the junk is gone',
        () =>
          stack.sqs.bodies(CONTROL).filter((m) => m.task !== 'timer' || m.sessionId !== sessionId)
            .length === 0 && stack.sqs.bodies(TURNS).length === 1,
        20_000,
      )
    } finally {
      sqs.destroy()
    }
    assert.equal(stack.sqs.bodies(`${TURNS}-dlq`).length, 0)
    assert.equal(stack.sqs.bodies(`${CONTROL}-dlq`).length, 0)
    assert.match(stack.worker.output(), /a message that is not a task was dropped/)
    // ...and the session is as it was: its turn still runs, and ends.
    assert.equal((await client.get(`/sessions/${sessionId}`)).body.status, 'running')
    const done = await readStream(
      `${stack.base}/sessions/${sessionId}/events`,
      client.headers,
      ended,
      60_000,
    )
    assert.equal(done.events.at(-1)!.data.event.status, 'completed')
    assert.equal(echoes('alpha'), 1)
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
    await stack.startWorker()
    const t0 = Date.now()
    const code = await leaving.terminate()
    assert.equal(code, 0, leaving.output())
    assert.ok(Date.now() - t0 < 6000, 'within the time ECS gives a task')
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
    // The stopped attempt was not counted; the next delivery finished the turn.
    assert.match(leaving.output(), /the worker is shutting down: the run was given up/)
    assert.equal((await phaseOf(sessionId))?.attempts, 1)
  },
)

test(
  'a message the queue lost is sent again by the watchdog: the turn runs',
  { skip: SKIP },
  async () => {
    const client = api(stack)
    // No worker takes the message before it is lost.
    await stack.worker.kill()
    const { body } = await client.post('/sessions', { message: 'note: delta' })
    const sessionId = body.sessionId as string
    await until('the message', () => stack.sqs.bodies(TURNS).some((m) => m.sessionId === sessionId))
    // Somebody purged the queue.
    assert.ok(stack.sqs.purge(TURNS) >= 1)
    await stack.startWorker()
    // Nothing runs it... until the watchdog (the session's timer, every 4 lease TTLs) finds the
    // phase silent and nothing waiting in its queue.
    const done = await readStream(
      `${stack.base}/sessions/${sessionId}/events`,
      client.headers,
      ended,
      60_000,
    )
    assert.equal(done.events.at(-1)!.data.event.status, 'completed')
    assert.equal(echoes('delta'), 1)
    const phase = await phaseOf(sessionId)
    assert.equal(phase?.redrives, 1)
    assert.equal(phase?.attempts, 1)
  },
)

test(
  'effects a process could not make (SQS was down) are made by the sweep',
  { skip: SKIP },
  async () => {
    const client = api(stack)
    // The gateway commits the session and its first turn, and cannot send the message (the SDK
    // tries three times).
    stack.sqs.failNext('SendMessage', 3)
    const created = await client.post('/sessions', { message: 'note: eta' })
    assert.equal(created.status, 201, 'the session is there all the same')
    const sessionId = created.body.sessionId as string
    await new Promise((r) => setTimeout(r, 1500))
    assert.equal(echoes('eta'), 0)
    const meta = await getItem<{ outboxAt?: number; due?: number }>(
      stack.db,
      stack.paths.session(sessionId),
    )
    assert.ok(meta?.outboxAt !== undefined, 'its item says an effect is waiting')
    assert.ok(meta.due !== undefined, 'and the sweep can find it')
    // The sweep's schedule, every minute: a message on the control queue.
    await stack.sweep()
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
  'the idle timer is a delayed message: a session nobody talks to ends; the gateway ends its streams on SIGTERM',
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
      assert.ok(idle.sqs.stats(CONTROL).deleted >= 1, 'a timer message was taken and done')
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
