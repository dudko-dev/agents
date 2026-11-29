// The task driver (src/tasks.ts) against a stand-in for Cloud Tasks (helpers/tasks-fake.ts: its
// REST contract over real HTTP, its deliveries over real HTTP): one task per name, a schedule
// time, retries with backoff, the OIDC token on the way to the worker (and the worker's check of
// it, src/task-auth.ts), the shared secret of a local try, what a task's state says. The fake's
// header lists what only the real service would show.
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import { createTaskVerifier } from '../src/task-auth.ts'
import {
  createCloudTasks,
  MAX_SCHEDULE_AHEAD_MS,
  queueOf,
  taskIdOf,
  taskOf,
  TASK_SECRET_HEADER,
  TaskQueueError,
  taskStateOf,
  type ICloudTasksConfig,
} from '../src/tasks.ts'
import { startTasksFake, type ITasksFake } from './helpers/tasks-fake.ts'

const EMAIL = 'swarm-tasks@demo-swarm-gcp.iam.gserviceaccount.com'

// A worker: answers what the test scripts, and keeps what it was sent.
interface IReceived {
  path: string
  headers: Record<string, string | string[] | undefined>
  body: string
}
let server: Server
let workerUrl: string
const received: IReceived[] = []
// `drop`: the worker dies with the request (the connection breaks, nothing is answered).
let answer: (r: IReceived) => { status: number; delayMs?: number; drop?: boolean } = () => ({
  status: 200,
})

// Requests the worker is still reading: `setup` waits for none, so a delivery of the previous
// test (a task due at once, then the stand-in closed) is never counted as this test's.
let reading = 0

before(async () => {
  server = createServer((req, res) => {
    reading += 1
    let done = false
    const settle = (): void => {
      if (!done) {
        done = true
        reading -= 1
      }
    }
    req.on('close', settle)
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const r = {
        path: req.url ?? '',
        headers: req.headers,
        body: Buffer.concat(chunks).toString(),
      }
      settle()
      received.push(r)
      const a = answer(r)
      if (a.drop) {
        req.socket.destroy()
        return
      }
      setTimeout(() => {
        res.writeHead(a.status, { 'content-type': 'application/json' })
        res.end('{}')
      }, a.delayMs ?? 0)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  workerUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

after(async () => {
  server.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

const setup = async (
  over: Partial<ICloudTasksConfig> = {},
  queues?: Parameters<typeof startTasksFake>[0],
): Promise<{ fake: ITasksFake; cfg: ICloudTasksConfig }> => {
  for (let i = 0; reading > 0; i += 1) {
    if (i > 2000) throw new Error('the previous test left a request the worker never finished')
    await new Promise((r) => setTimeout(r, 5))
  }
  received.length = 0
  answer = () => ({ status: 200 })
  const fake = await startTasksFake(queues)
  const cfg: ICloudTasksConfig = {
    projectId: 'demo-swarm-gcp',
    location: 'europe-west1',
    queues: { turns: 'swarm-turns', control: 'swarm-control' },
    workerUrl,
    auth: { mode: 'oidc', serviceAccountEmail: EMAIL, audience: workerUrl },
    attemptDeadlineMs: 60_000,
    endpoint: fake.endpoint,
    ...over,
  }
  return { fake, cfg }
}

const turnTask = (name = 'turn-s1-1-0') => ({
  queue: 'turns' as const,
  name,
  path: '/tasks/turn',
  body: { sessionId: 's1', turn: 1, k: 0 },
})

test('a task is delivered once, to the worker, with its body - and a second task of its name is refused', async () => {
  const { fake, cfg } = await setup()
  try {
    const queue = createCloudTasks(cfg)
    assert.equal(await queue.enqueue(turnTask()), 'created')
    assert.equal(await queue.enqueue(turnTask()), 'exists', 'while it waits')
    await fake.idle()
    assert.equal(received.length, 1)
    assert.equal(received[0]!.path, '/tasks/turn')
    assert.deepEqual(JSON.parse(received[0]!.body), { sessionId: 's1', turn: 1, k: 0 })
    assert.equal(received[0]!.headers['content-type'], 'application/json')
    assert.equal(received[0]!.headers['x-cloudtasks-queuename'], 'swarm-turns')
    assert.equal(received[0]!.headers['x-cloudtasks-taskname'], await taskIdOf('turn-s1-1-0'))
    assert.equal(received[0]!.headers['x-cloudtasks-taskretrycount'], '0')
    // Done and gone - and its name is still taken: an effect made twice is one task.
    assert.equal(await queue.state('turns', 'turn-s1-1-0'), 'absent')
    assert.equal(await queue.enqueue(turnTask()), 'exists')
    await fake.idle()
    assert.equal(received.length, 1)
    // Another name is another task; the queue is chosen by what the task is.
    assert.equal(await queue.enqueue(turnTask('turn-s1-1-1')), 'created')
    assert.equal(queueOf('timer'), 'control')
    assert.equal(queueOf('pipeline'), 'control')
    assert.equal(queueOf('child'), 'turns')
    assert.deepEqual(taskOf({ kind: 'task', task: 'timer', name: 't', body: { a: 1 }, at: 5 }), {
      queue: 'control',
      name: 't',
      path: '/tasks/timer',
      body: { a: 1 },
      at: 5,
    })
  } finally {
    await fake.close()
  }
})

test('the request the service is sent: the queue, the digest name, the deadline, the OIDC account and audience', async () => {
  const { fake, cfg } = await setup({ attemptDeadlineMs: 5_000_000 })
  try {
    const queue = createCloudTasks(cfg)
    fake.pause()
    await queue.enqueue(turnTask())
    await queue.enqueue({
      queue: 'control',
      name: 'timer-s1-9-1',
      path: '/tasks/timer',
      body: { sessionId: 's1' },
    })
    const [turn, timer] = fake.created
    assert.equal(turn!.queue, 'swarm-turns')
    assert.equal(
      turn!.task.name,
      `projects/demo-swarm-gcp/locations/europe-west1/queues/swarm-turns/tasks/${await taskIdOf('turn-s1-1-0')}`,
    )
    assert.equal(turn!.task.dispatchDeadline, '1800s', 'never over what Cloud Tasks allows')
    assert.equal(turn!.task.scheduleTime, undefined)
    const http = turn!.task.httpRequest as Record<string, unknown>
    assert.equal(http.url, `${workerUrl}/tasks/turn`)
    assert.equal(http.httpMethod, 'POST')
    assert.deepEqual(http.oidcToken, { serviceAccountEmail: EMAIL, audience: workerUrl })
    assert.deepEqual(
      http.headers,
      { 'content-type': 'application/json' },
      'no secret in a deployment',
    )
    assert.equal(timer!.queue, 'swarm-control')
  } finally {
    await fake.close()
  }
})

test('a scheduled task is delivered at its time, not before; one beyond 30 days is scheduled for the last day it may be', async () => {
  const { fake, cfg } = await setup()
  try {
    const queue = createCloudTasks(cfg)
    const at = Date.now() + 700
    await queue.enqueue({
      queue: 'control',
      name: 'timer-s1-a',
      path: '/tasks/timer',
      body: { at },
      at,
    })
    assert.equal(await queue.state('control', 'timer-s1-a'), 'scheduled')
    await new Promise((r) => setTimeout(r, 300))
    assert.equal(received.length, 0)
    await new Promise((r) => setTimeout(r, 700))
    assert.equal(received.length, 1)
    assert.ok(Date.now() >= at)
    // A deadline a year away: accepted (the service refuses more than 30 days ahead).
    const far = Date.now() + 365 * 86_400_000
    assert.equal(
      await queue.enqueue({
        queue: 'control',
        name: 'timer-s1-far',
        path: '/tasks/timer',
        body: {},
        at: far,
      }),
      'created',
    )
    const scheduled = Date.parse(String(fake.created.at(-1)!.task.scheduleTime))
    assert.ok(scheduled - Date.now() <= MAX_SCHEDULE_AHEAD_MS + 1000)
    assert.ok(scheduled - Date.now() > MAX_SCHEDULE_AHEAD_MS - 60_000)
    // A time in the past is "now".
    await queue.enqueue({
      queue: 'control',
      name: 'timer-s1-past',
      path: '/tasks/timer',
      body: {},
      at: 5,
    })
    assert.equal(fake.created.at(-1)!.task.scheduleTime, undefined)
  } finally {
    await fake.close()
  }
})

test('a failed delivery is retried with backoff until it succeeds; a 2xx ends it', async () => {
  const { fake, cfg } = await setup(
    {},
    {
      queues: { 'swarm-turns': { minBackoffMs: 100, maxBackoffMs: 400 }, 'swarm-control': {} },
    },
  )
  try {
    const queue = createCloudTasks(cfg)
    let n = 0
    answer = () => ({ status: ++n <= 3 ? 500 : 200 })
    const t0 = Date.now()
    await queue.enqueue(turnTask())
    await fake.idle(5000)
    assert.equal(received.length, 4)
    assert.deepEqual(
      received.map((r) => r.headers['x-cloudtasks-taskretrycount']),
      ['0', '1', '2', '3'],
    )
    // 100 + 200 + 400 between the four tries.
    assert.ok(Date.now() - t0 >= 650, `${Date.now() - t0} ms`)
    const gaps = fake.deliveries.slice(1).map((d, i) => d.at - fake.deliveries[i]!.at)
    assert.ok(gaps[0]! >= 90 && gaps[1]! >= 190 && gaps[2]! >= 390, gaps.join(','))
    assert.deepEqual(
      fake.deliveries.map((d) => d.status),
      [500, 500, 500, 200],
    )
  } finally {
    await fake.close()
  }
})

test("a task dropped after its queue's attempts is absent; one handed to a silent worker is running", async () => {
  const { fake, cfg } = await setup(
    {},
    {
      queues: { 'swarm-turns': { maxAttempts: 2, minBackoffMs: 400 }, 'swarm-control': {} },
    },
  )
  try {
    const queue = createCloudTasks(cfg)
    answer = () => ({ status: 500 })
    await queue.enqueue(turnTask())
    await fake.idle(3000)
    assert.equal(received.length, 2)
    assert.equal(await queue.state('turns', 'turn-s1-1-0'), 'absent')
    // A worker that does not answer: the task is running until its deadline.
    answer = () => ({ status: 200, delayMs: 1500 })
    await queue.enqueue(turnTask('turn-s1-2-0'))
    await new Promise((r) => setTimeout(r, 300))
    assert.equal(await queue.state('turns', 'turn-s1-2-0'), 'running')
    await fake.idle(5000)
    // An attempt nobody answered (the worker died), and the task waits out its backoff: it is
    // SCHEDULED - Cloud Tasks will deliver it; the watchdog must not enqueue another.
    const before = received.length
    answer = () => ({ status: 200, drop: true })
    await queue.enqueue(turnTask('turn-s1-3-0'))
    for (let i = 0; i < 100 && received.length === before; i++) {
      await new Promise((r) => setTimeout(r, 10))
    }
    await new Promise((r) => setTimeout(r, 100))
    assert.equal(received.length, before + 1, 'dispatched once, never answered')
    assert.equal(await queue.state('turns', 'turn-s1-3-0'), 'scheduled', 'in its backoff')
    answer = () => ({ status: 200 })
    assert.equal(await queue.state('turns', 'turn-s1-2-0'), 'absent')
    assert.equal(await queue.state('turns', 'never-made'), 'absent')
  } finally {
    await fake.close()
  }
})

test('the OIDC token Cloud Tasks signs a request with is what the worker checks: its audience and its account', async () => {
  const { fake, cfg } = await setup()
  try {
    const queue = createCloudTasks(cfg)
    await queue.enqueue(turnTask())
    await fake.idle()
    const header = String(received[0]!.headers.authorization)
    assert.match(header, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/)
    const request = (authorization: string) =>
      new Request(`${workerUrl}/tasks/turn`, { method: 'POST', headers: { authorization } })
    const keys = async () => fake.jwks().keys
    const verify = createTaskVerifier({
      mode: 'oidc',
      audience: workerUrl,
      serviceAccountEmail: EMAIL,
      keys,
    })
    assert.equal(await verify(request(header)), undefined)
    // The same token at another worker, or from another account, is refused.
    assert.equal(
      await createTaskVerifier({
        mode: 'oidc',
        audience: 'https://other',
        serviceAccountEmail: EMAIL,
        keys,
      })(request(header)),
      'audience',
    )
    assert.equal(
      await createTaskVerifier({
        mode: 'oidc',
        audience: workerUrl,
        serviceAccountEmail: 'other@demo-swarm-gcp.iam.gserviceaccount.com',
        keys,
      })(request(header)),
      'email',
    )
    assert.equal(received[0]!.headers[TASK_SECRET_HEADER], undefined)
  } finally {
    await fake.close()
  }
})

test('a local try: the shared secret rides in the task header, no OIDC token, no access token to the API', async () => {
  const secret = 'a-local-secret-0123456789'
  const { fake, cfg } = await setup({ auth: { mode: 'local-secret', secret } })
  try {
    const queue = createCloudTasks(cfg)
    await queue.enqueue(turnTask())
    await fake.idle()
    assert.equal(received[0]!.headers[TASK_SECRET_HEADER], secret)
    assert.equal(received[0]!.headers.authorization, undefined)
    const verify = createTaskVerifier({ mode: 'local-secret', secret })
    const request = (value?: string) =>
      new Request(`${workerUrl}/tasks/turn`, {
        method: 'POST',
        headers: value === undefined ? {} : { [TASK_SECRET_HEADER]: value },
      })
    assert.equal(await verify(request(secret)), undefined)
    assert.equal(await verify(request(`${secret}x`)), 'signature')
    assert.equal(await verify(request('')), 'no_token')
    assert.equal(await verify(request()), 'no_token')
  } finally {
    await fake.close()
  }
})

test('the API is called with the service account access token; its failures are errors that quote nothing', async () => {
  const calls: { url: string; headers: Record<string, string>; body?: string }[] = []
  let status = 200
  const secret = 'a-local-secret-0123456789'
  const queue = createCloudTasks({
    projectId: 'p',
    location: 'europe-west1',
    queues: { turns: 't', control: 'c' },
    workerUrl: 'https://worker.example',
    auth: { mode: 'local-secret', secret },
    attemptDeadlineMs: 1000,
    accessToken: async () => 'an-access-token',
    fetch: (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: String(url),
        headers: init?.headers as Record<string, string>,
        ...(typeof init?.body === 'string' ? { body: init.body } : {}),
      })
      return new Response(JSON.stringify({ error: { message: `echo ${String(init?.body)}` } }), {
        status,
      })
    }) as typeof fetch,
  })
  assert.equal(await queue.enqueue(turnTask()), 'created')
  assert.match(
    calls[0]!.url,
    /^https:\/\/cloudtasks\.googleapis\.com\/v2\/projects\/p\/locations\/europe-west1\/queues\/t\/tasks$/,
  )
  assert.equal(calls[0]!.headers.authorization, 'Bearer an-access-token')
  assert.equal(
    (JSON.parse(calls[0]!.body!) as { task: { dispatchDeadline: string } }).task.dispatchDeadline,
    '15s',
  )
  status = 409
  assert.equal(await queue.enqueue(turnTask()), 'exists')
  for (const bad of [400, 403, 429, 500, 503]) {
    status = bad
    await assert.rejects(queue.enqueue(turnTask()), (err: unknown) => {
      assert.ok(err instanceof TaskQueueError)
      assert.equal(err.status, bad)
      assert.ok(
        !err.message.includes(secret),
        'the answer (which echoes the request) is not quoted',
      )
      return true
    })
    await assert.rejects(queue.state('turns', 'x'), TaskQueueError)
  }
  status = 404
  assert.equal(await queue.state('turns', 'x'), 'absent')
})

test('the stand-in refuses what Cloud Tasks refuses: an unknown queue, a bad name, a time too far, a bad deadline', async () => {
  const { fake } = await setup()
  try {
    const parent = 'projects/demo-swarm-gcp/locations/europe-west1/queues/swarm-turns'
    const create = async (queue: string, task: Record<string, unknown>) =>
      (
        await fetch(
          `${fake.endpoint}/v2/projects/demo-swarm-gcp/locations/europe-west1/queues/${queue}/tasks`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ task }),
          },
        )
      ).status
    const http = { url: `${workerUrl}/x`, httpMethod: 'POST' }
    fake.pause()
    assert.equal(await create('nope', { name: `${parent}/tasks/a`, httpRequest: http }), 404)
    assert.equal(
      await create('swarm-turns', { name: `${parent}/tasks/a.b`, httpRequest: http }),
      400,
    )
    assert.equal(await create('swarm-turns', { name: `other/tasks/a`, httpRequest: http }), 400)
    assert.equal(await create('swarm-turns', { name: `${parent}/tasks/a` }), 400)
    assert.equal(
      await create('swarm-turns', {
        name: `${parent}/tasks/b`,
        httpRequest: http,
        scheduleTime: new Date(Date.now() + 31 * 86_400_000).toISOString(),
      }),
      400,
    )
    assert.equal(
      await create('swarm-turns', {
        name: `${parent}/tasks/c`,
        httpRequest: http,
        dispatchDeadline: '1801s',
      }),
      400,
    )
    assert.equal(await create('swarm-turns', { name: `${parent}/tasks/d`, httpRequest: http }), 200)
    assert.equal(await create('swarm-turns', { name: `${parent}/tasks/d`, httpRequest: http }), 409)
  } finally {
    await fake.close()
  }
})

// What `tasks.get` says of a task, read as a state (the review's H1: "more dispatches than
// responses" stays true for good after one attempt nobody answered).
test('a task state: running only while its LAST attempt is out; one that waits for its next try is scheduled', () => {
  const now = Date.parse('2026-01-01T00:00:10Z')
  const at = (s: number) => new Date(now + s * 1000).toISOString()
  assert.equal(taskStateOf({}, now), 'scheduled')
  assert.equal(taskStateOf({ scheduleTime: at(60) }, now), 'scheduled', 'not due yet')
  assert.equal(taskStateOf({ scheduleTime: at(-5) }, now), 'scheduled', 'due, never dispatched')
  assert.equal(
    taskStateOf({ scheduleTime: at(-5), lastAttempt: { dispatchTime: at(-4) } }, now),
    'running',
  )
  assert.equal(
    taskStateOf(
      { scheduleTime: at(-5), lastAttempt: { dispatchTime: at(-4), responseTime: at(-1) } },
      now,
    ),
    'scheduled',
    'answered (a 5xx): it waits for its next try',
  )
  // Dispatched once, never answered, and scheduled again for later: in its backoff.
  assert.equal(
    taskStateOf({ scheduleTime: at(30), lastAttempt: { dispatchTime: at(-40) } }, now),
    'scheduled',
  )
})
