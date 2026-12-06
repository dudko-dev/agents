// A stand-in for Cloud Tasks, as careful as a fake can be: the two REST calls the swarm makes
// (`tasks.create`, `tasks.get`) served over real HTTP, and the delivery of each task over real
// HTTP to its target - with what the service is documented to do:
//
//   - a task's name is used ONCE: a second create of it answers 409 ALREADY_EXISTS, also for a
//     while after the task is gone (kept here for as long as the fake lives);
//   - `scheduleTime` (at most 30 days ahead: a later one is refused, 400), `dispatchDeadline`
//     (15 s to 30 min, else 400); a request not answered by its deadline is cut and counts as
//     failed;
//   - the request carries `X-CloudTasks-TaskName`, `-QueueName`, `-TaskRetryCount`,
//     `-TaskExecutionCount`, `-TaskETA` and the task's own headers and body, and - for a task with
//     `oidcToken` - `Authorization: Bearer <an OIDC identity token>` for that service account and
//     audience, signed by this fake's own key (its JWKS is served at /oauth2/v3/certs, where
//     Google's is);
//   - a 2xx ends the task; anything else (and a connection that broke) is retried with
//     exponential backoff between `minBackoff` and `maxBackoff`, up to `maxAttempts`, then the
//     task is dropped;
//   - a queue delivers at most `maxConcurrentDispatches` tasks at once;
//   - `tasks.get` says how often a task was dispatched and answered, when it is scheduled for
//     next, and its last attempt (`lastAttempt.dispatchTime`, and `responseTime` once that
//     attempt is over - answered, cut by its deadline, or its connection broke);
//   - `duplicate(id)` delivers a task a second time on demand (the service delivers at least
//     once: a test decides when "twice" happens).
//
// Its clock and its timers (a task's schedule time, a retry's backoff, a dispatch deadline) are
// the process's own unless a test gives its own (`now`, `timers`): then "at its time" and "after
// its backoff" are steps the test takes, and each delivery says what backoff followed it.
//
// What only the real service shows, and this does not try to: its rate limiting (the token
// bucket of `maxDispatchesPerSecond`, and the slow-down a 429 / 503 from the target starts), how
// long a name stays taken (about an hour; nine days on a legacy queue), task and queue size
// limits, IAM (who may create a task, who may act as the service account), real OIDC keys and
// their rotation, `maxRetryDuration`, regional failures, when its own duplicates happen (it
// delivers at least once, and rarely twice), and what exactly `lastAttempt` holds for an attempt
// nobody answered (modelled here from the documentation of `Task.lastAttempt`).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { generateKeyPairSync, createSign, type KeyObject } from 'node:crypto'

export interface IFakeQueueConfig {
  maxAttempts?: number
  minBackoffMs?: number
  maxBackoffMs?: number
  maxDoublings?: number
  maxConcurrentDispatches?: number
}

export interface IDelivery {
  queue: string
  name: string
  url: string
  attempt: number
  headers: Record<string, string>
  body: string
  status: number | 'error' | 'deadline'
  at: number
  // The backoff the next try of the task was scheduled after, from `at`; none when this one ended
  // the task (a 2xx, its last attempt).
  backoffMs?: number
}

// The fake's timers (the shape of src/feed.ts' ITimers).
export interface IFakeTimers {
  set: (fire: () => void, ms: number) => unknown
  clear: (handle: unknown) => void
}

// The longest delay setTimeout holds (a longer one fires after 1 ms).
export const MAX_TIMER_MS = 2 ** 31 - 1

const REAL_TIMERS: IFakeTimers = {
  set: (fire, ms) => setTimeout(fire, ms).unref(),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

interface IFakeTask {
  queue: string
  id: string
  name: string
  url: string
  headers: Record<string, string>
  body: Buffer
  oidc?: { serviceAccountEmail: string; audience: string }
  scheduleAt: number
  deadlineMs: number
  dispatchCount: number
  responseCount: number
  // The last attempt, as Cloud Tasks reports it.
  last?: { dispatchAt: number; responseAt?: number }
  timer?: unknown
  running?: AbortController
}

export interface ITasksFake {
  // What CLOUD_TASKS_ENDPOINT is set to.
  endpoint: string
  // Where the fake's signing keys are served (the worker's `keys` in a test of OIDC).
  jwksUrl: string
  jwks: () => { keys: Record<string, unknown>[] }
  deliveries: IDelivery[]
  // Every create request, as the client sent it.
  created: { queue: string; task: Record<string, unknown> }[]
  // Tasks that are there now (waiting or running), by queue.
  pending: (queue?: string) => { id: string; name: string; scheduleAt: number; running: boolean }[]
  // Stop delivering (tasks are still accepted), and go on.
  pause: () => void
  resume: () => void
  // Lose a task: it is gone as if the queue had dropped it (its name stays taken).
  drop: (id: string) => boolean
  // Deliver a task a second time, now, whatever its state (Cloud Tasks delivers AT LEAST once):
  // the worker's status for the duplicate. The task's own delivery goes on as it was.
  duplicate: (id: string) => Promise<number>
  // Answer the API with this status for the next `n` calls (an outage).
  failApi: (n: number, status?: number) => void
  // Resolves when no task is running, waiting for a retry, or due within `soonMs` (a timer
  // scheduled for later does not count).
  idle: (timeoutMs?: number, soonMs?: number) => Promise<void>
  // Resolves when every dispatch under way now has ended (answered, cut or broken) and what it
  // decided (the next try, the end of the task) is made.
  flushed: () => Promise<void>
  close: () => Promise<void>
}

const MAX_AHEAD_MS = 30 * 86_400_000

const b64url = (data: Buffer | string): string => Buffer.from(data).toString('base64url')

const readBody = async (req: IncomingMessage): Promise<Buffer> => {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks)
}

const secondsOf = (text: unknown): number | undefined => {
  const m = typeof text === 'string' ? /^([0-9]+(?:\.[0-9]+)?)s$/.exec(text) : null
  return m ? Number(m[1]) * 1000 : undefined
}

export const startTasksFake = async (
  o: {
    project?: string
    location?: string
    queues?: Record<string, IFakeQueueConfig>
    now?: () => number
    timers?: IFakeTimers
  } = {},
): Promise<ITasksFake> => {
  const project = o.project ?? 'demo-swarm-gcp'
  const location = o.location ?? 'europe-west1'
  const queues = new Map<string, Required<IFakeQueueConfig>>(
    Object.entries(o.queues ?? { 'swarm-turns': {}, 'swarm-control': {} }).map(([name, q]) => [
      name,
      {
        maxAttempts: q.maxAttempts ?? 100,
        minBackoffMs: q.minBackoffMs ?? 100,
        maxBackoffMs: q.maxBackoffMs ?? 2000,
        maxDoublings: q.maxDoublings ?? 6,
        maxConcurrentDispatches: q.maxConcurrentDispatches ?? 1000,
      },
    ]),
  )
  const now = o.now ?? Date.now
  const timers = o.timers ?? REAL_TIMERS
  const tasks = new Map<string, IFakeTask>()
  // Every name ever used (a name is not free again here).
  const used = new Set<string>()
  const deliveries: IDelivery[] = []
  const created: ITasksFake['created'] = []
  const running = new Map<string, number>()
  let paused = false
  let closed = false
  let apiFailures: { n: number; status: number } = { n: 0, status: 503 }
  let idleWaiters: (() => void)[] = []

  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const kid = 'fake-key-1'
  const jwks = () => ({
    keys: [
      { ...(publicKey as KeyObject).export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    ],
  })
  const mint = (email: string, audience: string): string => {
    const header = b64url(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' }))
    const iat = Math.floor(now() / 1000)
    const claims = b64url(
      JSON.stringify({
        iss: 'https://accounts.google.com',
        aud: audience,
        azp: email,
        email,
        email_verified: true,
        sub: '1234567890',
        iat,
        exp: iat + 3600,
      }),
    )
    const signature = createSign('RSA-SHA256').update(`${header}.${claims}`).sign(privateKey)
    return `${header}.${claims}.${b64url(signature)}`
  }

  const busy = (soonMs: number): boolean =>
    [...tasks.values()].some((t) => t.running || (!paused && t.scheduleAt <= now() + soonMs))
  const settle = (): void => {
    for (const w of idleWaiters.splice(0)) w()
  }

  // Dispatches under way: close() waits for them, so nothing of this stand-in reaches a worker
  // after it has closed (a test's worker would see it as the NEXT test's delivery).
  const inFlight = new Set<Promise<void>>()
  const schedule = (t: IFakeTask): void => {
    if (closed) return
    if (t.timer !== undefined) timers.clear(t.timer)
    const delay = Math.max(0, t.scheduleAt - now())
    // A timer longer than setTimeout holds fires after 1 ms: a task scheduled that far ahead (a
    // session's retention timer, up to MAX_SCHEDULE_AHEAD_MS) waits in steps instead - delivered
    // at once, it re-armed itself at once, a loop on the session's document for as long as the
    // stand-in ran.
    if (delay > MAX_TIMER_MS) {
      t.timer = timers.set(() => schedule(t), MAX_TIMER_MS)
      return
    }
    t.timer = timers.set(() => {
      const p = dispatch(t)
      inFlight.add(p)
      void p.finally(() => inFlight.delete(p))
    }, delay)
  }

  const dispatch = async (t: IFakeTask): Promise<void> => {
    if (closed || !tasks.has(t.name) || t.running) return
    const q = queues.get(t.queue)!
    if (paused || (running.get(t.queue) ?? 0) >= q.maxConcurrentDispatches) {
      t.scheduleAt = Math.max(t.scheduleAt, now() + 20)
      schedule(t)
      return
    }
    running.set(t.queue, (running.get(t.queue) ?? 0) + 1)
    const ac = new AbortController()
    t.running = ac
    const attempt = t.dispatchCount
    t.dispatchCount += 1
    t.last = { dispatchAt: now() }
    const headers: Record<string, string> = {
      ...t.headers,
      'user-agent': 'Google-Cloud-Tasks',
      'x-cloudtasks-queuename': t.queue,
      'x-cloudtasks-taskname': t.id,
      'x-cloudtasks-taskretrycount': String(attempt),
      'x-cloudtasks-taskexecutioncount': String(t.responseCount),
      'x-cloudtasks-tasketa': String(t.scheduleAt / 1000),
      ...(t.oidc
        ? { authorization: `Bearer ${mint(t.oidc.serviceAccountEmail, t.oidc.audience)}` }
        : {}),
    }
    let status: IDelivery['status'] = 'error'
    const deadline = timers.set(() => {
      status = 'deadline'
      ac.abort()
    }, t.deadlineMs)
    try {
      const res = await fetch(t.url, {
        method: 'POST',
        headers,
        body: new Uint8Array(t.body),
        signal: ac.signal,
      })
      await res.arrayBuffer().catch(() => {})
      status = res.status
      t.responseCount += 1
    } catch {
      // The connection broke (the worker died), or the deadline cut it.
    } finally {
      timers.clear(deadline)
      t.running = undefined
      // An attempt that got no answer ends too (the deadline, a broken connection): Cloud Tasks
      // records it, with the status it made up for it.
      if (t.last) t.last.responseAt = now()
      running.set(t.queue, (running.get(t.queue) ?? 1) - 1)
    }
    const delivery: IDelivery = {
      queue: t.queue,
      name: t.id,
      url: t.url,
      attempt,
      headers,
      body: t.body.toString('utf8'),
      status,
      at: now(),
    }
    deliveries.push(delivery)
    if (typeof status === 'number' && status >= 200 && status < 300) {
      tasks.delete(t.name)
    } else if (t.dispatchCount >= q.maxAttempts) {
      tasks.delete(t.name)
    } else if (tasks.has(t.name) && !closed) {
      const backoff = Math.min(
        q.maxBackoffMs,
        q.minBackoffMs * 2 ** Math.min(attempt, q.maxDoublings),
      )
      delivery.backoffMs = backoff
      t.scheduleAt = delivery.at + backoff
      schedule(t)
    }
    settle()
  }

  const answer = (res: ServerResponse, status: number, body: unknown): void => {
    const text = JSON.stringify(body)
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(text)
  }
  const apiError = (res: ServerResponse, status: number, code: string, message: string): void =>
    answer(res, status, { error: { code: status, status: code, message } })

  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://fake')
      if (req.method === 'GET' && url.pathname === '/oauth2/v3/certs') {
        return answer(res, 200, jwks())
      }
      if (apiFailures.n > 0) {
        apiFailures.n -= 1
        await readBody(req)
        return apiError(res, apiFailures.status, 'UNAVAILABLE', 'the service is unavailable')
      }
      const m =
        /^\/v2\/projects\/([^/]+)\/locations\/([^/]+)\/queues\/([^/]+)\/tasks(?:\/([^/]+))?$/.exec(
          url.pathname,
        )
      if (!m || m[1] !== project || m[2] !== location) {
        await readBody(req)
        return apiError(res, 404, 'NOT_FOUND', 'no such resource')
      }
      const queue = m[3]!
      if (!queues.has(queue)) {
        await readBody(req)
        return apiError(res, 404, 'NOT_FOUND', `Queue does not exist: ${queue}`)
      }
      const parent = `projects/${project}/locations/${location}/queues/${queue}`
      if (req.method === 'GET' && m[4]) {
        const t = tasks.get(`${parent}/tasks/${m[4]}`)
        if (!t) return apiError(res, 404, 'NOT_FOUND', 'The task does not exist.')
        return answer(res, 200, {
          name: t.name,
          scheduleTime: new Date(t.scheduleAt).toISOString(),
          dispatchCount: t.dispatchCount,
          responseCount: t.responseCount,
          ...(t.last
            ? {
                lastAttempt: {
                  dispatchTime: new Date(t.last.dispatchAt).toISOString(),
                  ...(t.last.responseAt !== undefined
                    ? { responseTime: new Date(t.last.responseAt).toISOString() }
                    : {}),
                },
              }
            : {}),
        })
      }
      if (req.method !== 'POST' || m[4]) {
        await readBody(req)
        return apiError(res, 405, 'METHOD_NOT_ALLOWED', 'method not allowed')
      }
      let body: { task?: Record<string, unknown> }
      try {
        body = JSON.parse((await readBody(req)).toString('utf8')) as typeof body
      } catch {
        return apiError(res, 400, 'INVALID_ARGUMENT', 'invalid JSON')
      }
      const task = body.task ?? {}
      created.push({ queue, task })
      const name = task.name as string | undefined
      const http = task.httpRequest as Record<string, unknown> | undefined
      if (typeof name !== 'string' || !name.startsWith(`${parent}/tasks/`)) {
        return apiError(res, 400, 'INVALID_ARGUMENT', 'Task name must be in the queue')
      }
      const id = name.slice(parent.length + '/tasks/'.length)
      if (!/^[A-Za-z0-9_-]{1,500}$/.test(id)) {
        return apiError(res, 400, 'INVALID_ARGUMENT', 'Task ID must be [A-Za-z0-9_-]{1,500}')
      }
      if (!http || typeof http.url !== 'string' || !/^https?:\/\//.test(http.url)) {
        return apiError(res, 400, 'INVALID_ARGUMENT', 'HttpRequest.url is required')
      }
      const at = task.scheduleTime === undefined ? now() : Date.parse(String(task.scheduleTime))
      if (!Number.isFinite(at) || at - now() > MAX_AHEAD_MS) {
        return apiError(
          res,
          400,
          'INVALID_ARGUMENT',
          'Schedule time is over the limit of 720 hours in the future',
        )
      }
      const deadlineMs =
        task.dispatchDeadline === undefined ? 600_000 : secondsOf(task.dispatchDeadline)
      if (deadlineMs === undefined || deadlineMs < 15_000 || deadlineMs > 1_800_000) {
        return apiError(res, 400, 'INVALID_ARGUMENT', 'dispatchDeadline must be 15s to 1800s')
      }
      if (used.has(name)) {
        return apiError(res, 409, 'ALREADY_EXISTS', 'Requested entity already exists')
      }
      const oidc = http.oidcToken as { serviceAccountEmail?: string; audience?: string } | undefined
      const t: IFakeTask = {
        queue,
        id,
        name,
        url: http.url,
        headers: Object.fromEntries(
          Object.entries((http.headers as Record<string, string>) ?? {}).map(([k, v]) => [
            k.toLowerCase(),
            v,
          ]),
        ),
        body: Buffer.from(typeof http.body === 'string' ? http.body : '', 'base64'),
        ...(oidc?.serviceAccountEmail
          ? {
              oidc: {
                serviceAccountEmail: oidc.serviceAccountEmail,
                audience: oidc.audience ?? http.url,
              },
            }
          : {}),
        scheduleAt: at,
        deadlineMs,
        dispatchCount: 0,
        responseCount: 0,
      }
      used.add(name)
      tasks.set(name, t)
      schedule(t)
      return answer(res, 200, { name, scheduleTime: new Date(at).toISOString() })
    })().catch(() => {
      res.destroy()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  return {
    endpoint,
    jwksUrl: `${endpoint}/oauth2/v3/certs`,
    jwks,
    deliveries,
    created,
    pending: (queue) =>
      [...tasks.values()]
        .filter((t) => queue === undefined || t.queue === queue)
        .map((t) => ({
          id: t.id,
          name: t.name,
          scheduleAt: t.scheduleAt,
          running: Boolean(t.running),
        })),
    pause: () => {
      paused = true
    },
    resume: () => {
      paused = false
      for (const t of tasks.values()) if (!t.running) schedule(t)
    },
    drop: (id) => {
      for (const [name, t] of tasks) {
        if (t.id === id) {
          if (t.timer !== undefined) timers.clear(t.timer)
          t.running?.abort()
          tasks.delete(name)
          return true
        }
      }
      return false
    },
    duplicate: async (id) => {
      const t = [...tasks.values()].find((x) => x.id === id)
      if (!t) throw new Error(`no task ${id}`)
      const res = await fetch(t.url, {
        method: 'POST',
        headers: {
          ...t.headers,
          'user-agent': 'Google-Cloud-Tasks',
          'x-cloudtasks-queuename': t.queue,
          'x-cloudtasks-taskname': t.id,
          'x-cloudtasks-taskretrycount': String(t.dispatchCount),
          ...(t.oidc
            ? { authorization: `Bearer ${mint(t.oidc.serviceAccountEmail, t.oidc.audience)}` }
            : {}),
        },
        body: new Uint8Array(t.body),
      })
      await res.arrayBuffer().catch(() => {})
      return res.status
    },
    failApi: (n, status = 503) => {
      apiFailures = { n, status }
    },
    idle: (timeoutMs = 10_000, soonMs = 3000) =>
      new Promise<void>((resolve, reject) => {
        if (!busy(soonMs)) return resolve()
        const timer = setTimeout(() => {
          clearInterval(poll)
          reject(new Error('the task queue is still busy'))
        }, timeoutMs)
        const check = (): void => {
          if (busy(soonMs)) return
          clearTimeout(timer)
          clearInterval(poll)
          resolve()
        }
        const poll = setInterval(check, 20)
        idleWaiters.push(check)
      }),
    flushed: async () => {
      await Promise.allSettled([...inFlight])
    },
    close: async () => {
      closed = true
      idleWaiters = []
      for (const t of tasks.values()) {
        if (t.timer !== undefined) timers.clear(t.timer)
        t.running?.abort()
      }
      await Promise.allSettled([...inFlight])
      tasks.clear()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}
