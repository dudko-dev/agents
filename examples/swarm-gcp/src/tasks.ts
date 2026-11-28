// Cloud Tasks drives the work: one task per turn attempt, per child attempt, per pipeline step and
// per timer, each an HTTP POST to the worker (worker.ts) that Cloud Tasks signs with an OIDC token
// of the tasks' service account. Why Cloud Tasks and not Pub/Sub:
//
//   - a task has a NAME, and a second task of the same name is refused (for about an hour after
//     the first one is gone, too): "one phase = one task" needs no dedup store of ours;
//   - a task has a SCHEDULE TIME (up to 30 days ahead): the idle timer, the watchdog and the
//     retention are tasks, not a scheduler of ours;
//   - a task is one HTTP request with a deadline (up to 30 minutes) and its own retries with
//     backoff: an attempt that dies is delivered again, which is exactly the retry the journal
//     was made for;
//   - a queue has a rate and a concurrency cap: the worker's back-pressure.
//
// Pub/Sub would bring ordering keys and fan-out, which nothing here needs, and none of the four.
//
// The client below speaks the Cloud Tasks REST API (v2) with `fetch` - `tasks.create` and
// `tasks.get` are all it uses - so the tests' fake of that contract (tests/helpers/tasks-fake.ts)
// stands where the service does.
import type { IEffect, TaskKind } from './session.ts'

// The queues: attempts (long requests, rate limited - the worker's back-pressure) and control
// (pipeline steps and timers: short, never starved by attempts).
export type QueueName = 'turns' | 'control'

export const queueOf = (task: TaskKind): QueueName =>
  task === 'turn' || task === 'child' ? 'turns' : 'control'

export const pathOf = (task: TaskKind): string => `/tasks/${task}`

// What a task is, whichever service carries it.
export interface ITask {
  queue: QueueName
  // The logical name (a function of what the task runs); the service's task id is its digest.
  name: string
  path: string
  body: Record<string, unknown>
  // Deliver at (epoch ms); now when absent.
  at?: number
}

// absent: no such task (never made, done and forgotten, or dropped); scheduled: it waits for its
// time or for a retry; running: it was handed to the worker and has not answered.
export type TaskState = 'absent' | 'scheduled' | 'running'

export interface ITaskQueue {
  // 'exists': a task of that name is there (or was, a moment ago) - the effect is made.
  enqueue: (task: ITask) => Promise<'created' | 'exists'>
  state: (queue: QueueName, name: string) => Promise<TaskState>
}

export const taskOf = (e: IEffect): ITask => ({
  queue: queueOf(e.task),
  name: e.name,
  path: pathOf(e.task),
  body: e.body,
  ...(e.at !== undefined ? { at: e.at } : {}),
})

const encoder = new TextEncoder()

// A task id: [A-Za-z0-9_-]{1,500}. A digest of the logical name: always valid, never too long,
// and with no common prefix (Cloud Tasks asks for that: names in sequence slow a queue down).
export const taskIdOf = async (name: string): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(name)))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')

// Cloud Tasks takes a schedule time at most 30 days ahead: a later deadline is delivered early,
// finds nothing due and arms the next task (session.ts, `timer`).
export const MAX_SCHEDULE_AHEAD_MS = 29 * 86_400_000
// An HTTP task's deadline: 15 s to 30 min.
export const MAX_DISPATCH_DEADLINE_MS = 1_800_000

export interface ICloudTasksConfig {
  projectId: string
  location: string
  queues: Record<QueueName, string>
  // The worker's base URL (its Cloud Run URL): tasks POST to `<workerUrl>/tasks/<kind>`.
  workerUrl: string
  // How the worker knows a request is a task's.
  auth:
    | { mode: 'oidc'; serviceAccountEmail: string; audience: string }
    // LOCAL ONLY (the emulator, tests): a shared secret in a header. Never on Google Cloud.
    | { mode: 'local-secret'; secret: string }
  // An attempt's deadline (`dispatchDeadline` of a task on the `turns` queue).
  attemptDeadlineMs: number
  // The API's base URL. Default: the service. A local fake's address in tests (then no access
  // token is sent).
  endpoint?: string
  // An OAuth access token for the API (the worker's or the gateway's service account).
  accessToken?: () => Promise<string>
  fetch?: typeof fetch
  now?: () => number
}

export const TASK_SECRET_HEADER = 'x-swarm-task-secret'
export const CLOUD_TASKS_API = 'https://cloudtasks.googleapis.com'

export class TaskQueueError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'TaskQueueError'
    this.status = status
  }
}

// What Cloud Tasks says of a task that exists. `running`: handed to a worker that has not
// answered yet - the LAST attempt was dispatched and has no response time, and the task is not
// scheduled for later. Not "more dispatches than responses": that stays true for good after one
// attempt that never answered (its worker died, its deadline cut it), and a task that waits out
// its backoff would read as running - the watchdog would enqueue it again.
export interface ITaskView {
  scheduleTime?: string
  lastAttempt?: { dispatchTime?: string; responseTime?: string }
}

export const taskStateOf = (t: ITaskView, now: number): 'scheduled' | 'running' => {
  const at = t.scheduleTime ? Date.parse(t.scheduleTime) : Number.NaN
  if (Number.isFinite(at) && at > now) return 'scheduled'
  return t.lastAttempt?.dispatchTime && !t.lastAttempt.responseTime ? 'running' : 'scheduled'
}

const seconds = (ms: number): string => `${Math.max(15, Math.ceil(ms / 1000))}s`

export const createCloudTasks = (cfg: ICloudTasksConfig): ITaskQueue => {
  const doFetch = cfg.fetch ?? fetch
  const now = cfg.now ?? Date.now
  const base = (cfg.endpoint ?? CLOUD_TASKS_API).replace(/\/+$/, '')
  const queuePath = (queue: QueueName): string =>
    `projects/${cfg.projectId}/locations/${cfg.location}/queues/${cfg.queues[queue]}`
  const headers = async (): Promise<Record<string, string>> => ({
    'content-type': 'application/json',
    ...(cfg.accessToken ? { authorization: `Bearer ${await cfg.accessToken()}` } : {}),
  })
  return {
    enqueue: async (task) => {
      const parent = queuePath(task.queue)
      const at =
        task.at !== undefined ? Math.min(task.at, now() + MAX_SCHEDULE_AHEAD_MS) : undefined
      const deadline =
        task.queue === 'turns'
          ? Math.min(MAX_DISPATCH_DEADLINE_MS, cfg.attemptDeadlineMs)
          : MAX_DISPATCH_DEADLINE_MS
      const body = {
        task: {
          name: `${parent}/tasks/${await taskIdOf(task.name)}`,
          ...(at !== undefined && at > now() ? { scheduleTime: new Date(at).toISOString() } : {}),
          dispatchDeadline: seconds(deadline),
          httpRequest: {
            url: `${cfg.workerUrl.replace(/\/+$/, '')}${task.path}`,
            httpMethod: 'POST',
            headers: {
              'content-type': 'application/json',
              ...(cfg.auth.mode === 'local-secret'
                ? { [TASK_SECRET_HEADER]: cfg.auth.secret }
                : {}),
            },
            body: Buffer.from(JSON.stringify(task.body), 'utf8').toString('base64'),
            ...(cfg.auth.mode === 'oidc'
              ? {
                  oidcToken: {
                    serviceAccountEmail: cfg.auth.serviceAccountEmail,
                    audience: cfg.auth.audience,
                  },
                }
              : {}),
          },
        },
      }
      const res = await doFetch(`${base}/v2/${parent}/tasks`, {
        method: 'POST',
        headers: await headers(),
        body: JSON.stringify(body),
      })
      if (res.status === 409) {
        await res.body?.cancel().catch(() => {})
        return 'exists'
      }
      if (!res.ok) {
        // The body may quote the request (and with it the local secret): the status is enough.
        await res.body?.cancel().catch(() => {})
        throw new TaskQueueError(res.status, `Cloud Tasks refused a task: HTTP ${res.status}`)
      }
      await res.body?.cancel().catch(() => {})
      return 'created'
    },
    state: async (queue, name) => {
      const res = await doFetch(
        `${base}/v2/${queuePath(queue)}/tasks/${await taskIdOf(name)}?responseView=BASIC`,
        { headers: await headers() },
      )
      if (res.status === 404) {
        await res.body?.cancel().catch(() => {})
        return 'absent'
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => {})
        throw new TaskQueueError(
          res.status,
          `Cloud Tasks did not answer for a task: HTTP ${res.status}`,
        )
      }
      return taskStateOf((await res.json()) as ITaskView, now())
    },
  }
}
