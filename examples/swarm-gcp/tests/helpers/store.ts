// The store for a test: the Firestore EMULATOR (scripts/with-emulator.mjs starts one and sets
// FIRESTORE_EMULATOR_HOST), a project id of its own per test - the emulator keeps projects apart,
// so tests never see each other's documents. Without an emulator the tests that need Firestore
// skip, with the reason (`SKIP`).
import type { IParkedRequest, ISessionOptions, IUserMessage, TurnResult } from 'swarm-shared'
import { createFirestore, pathsOf, type Firestore, type IPaths } from '../../src/firestore.ts'
import { Swarm } from '../../src/host.ts'
import type { ITask, ITaskQueue, QueueName, TaskState } from '../../src/tasks.ts'

export const SKIP: string | false = process.env.FIRESTORE_EMULATOR_HOST
  ? false
  : (process.env.SWARM_GCP_NO_EMULATOR ??
    'no Firestore emulator: run the tests through `pnpm nx test swarm-gcp` (scripts/with-emulator.mjs)')

const open: Firestore[] = []

export const newStore = (prefix?: string): { db: Firestore; paths: IPaths } => {
  const db = createFirestore({ projectId: `demo-${crypto.randomUUID().slice(0, 18)}` })
  open.push(db)
  return { db, paths: pathsOf({ db, ...(prefix ? { prefix } : {}) }) }
}

// Call in `after`: the clients' channels keep the process alive otherwise.
export const closeStores = async (): Promise<void> => {
  await Promise.all(open.splice(0).map((db) => db.terminate().catch(() => {})))
}

export const OPTIONS: ISessionOptions = {
  idleTimeoutMs: 0,
  turnTimeoutMs: 60_000,
  heartbeatTimeoutMs: 3000,
  maxTurnAttempts: 3,
  maxTurnsPerRun: 100,
  historyMaxChars: 200_000,
  maxQueuedMessages: 5,
  subagentMaxPerRound: 2,
  subagentMaxPerSession: 3,
  pipelineMaxPerRound: 2,
  pipelineMaxPerSession: 20,
}

// A task queue in memory: what was enqueued, in order; a test plays the worker itself.
export interface IMemoryQueue extends ITaskQueue {
  tasks: ITask[]
  // What `state` answers for a task (default: scheduled while it is in `tasks`).
  states: Map<string, TaskState>
  // Fail the next `n` enqueues.
  failNext: (n: number) => void
  // Enqueues block until released (a process that dies before its drain made them).
  hold: () => void
  named: (prefix: string) => ITask[]
}

export const memoryQueue = (): IMemoryQueue => {
  const tasks: ITask[] = []
  const names = new Set<string>()
  const states = new Map<string, TaskState>()
  let failing = 0
  let holding = false
  return {
    tasks,
    states,
    failNext: (n) => {
      failing = n
    },
    hold: () => {
      holding = true
    },
    named: (prefix) => tasks.filter((t) => t.name.startsWith(prefix)),
    enqueue: async (task) => {
      if (holding) await new Promise(() => {})
      if (failing > 0) {
        failing -= 1
        throw new Error('Cloud Tasks is down')
      }
      if (names.has(task.name)) return 'exists'
      names.add(task.name)
      tasks.push(task)
      return 'created'
    },
    state: async (_queue: QueueName, name: string) =>
      states.get(name) ?? (names.has(name) ? 'scheduled' : 'absent'),
  }
}

export interface ITestSwarm {
  swarm: Swarm
  queue: IMemoryQueue
  clock: { now: number }
  paths: IPaths
  db: Firestore
}

// `realClock`: the swarm reads Date.now() and the database's clock (a test of the database's own
// clock). Otherwise one fake clock for both - the test's virtual time (helpers/time.ts) when it
// gives one.
export const testSwarm = (
  o: {
    leaseTtlMs?: number
    realClock?: boolean
    // Another swarm's store and queue: another process of the same deployment.
    of?: ITestSwarm
    // A clock the test moves (helpers/time.ts `virtualTime`).
    time?: { clock: { now: number } }
  } = {},
): ITestSwarm => {
  const { db, paths } = o.of ?? newStore()
  const queue = o.of?.queue ?? memoryQueue()
  const clock = o.time?.clock ?? o.of?.clock ?? { now: 1_000_000 }
  const swarm = new Swarm({
    paths,
    queue,
    eventMaxBytes: 262_144,
    leaseTtlMs: o.leaseTtlMs ?? 3000,
    ...(o.realClock ? {} : { now: () => clock.now, storeClock: () => clock.now }),
  })
  return { swarm, queue, clock, paths, db }
}

export const message = (text: string, id = text): IUserMessage => ({ id, text, at: 1 })

export const approval = (requestId: string): IParkedRequest => ({
  requestId,
  kind: 'approval',
  question: { request: { toolName: 'docs__echo', input: { text: 'x' } } },
})

export const subagentCall = (requestId: string, task = 'look into x'): IParkedRequest => ({
  requestId,
  kind: 'tool',
  question: { toolName: 'researcher', input: { task } },
  subagent: { name: 'researcher', task },
})

export const pipelineCall = (requestId: string, task = 'review x'): IParkedRequest => ({
  requestId,
  kind: 'tool',
  question: { toolName: 'review', input: { task } },
  pipeline: { name: 'review', task },
})

export const parkedResult = (
  requests: IParkedRequest[],
  runId = 'run-1',
  attempt = 1,
): TurnResult => ({ status: 'parked', runId, attempt, turnAttempt: attempt, requests })

export const completed = (text: string, runId = 'run-1', attempt = 1): TurnResult => ({
  status: 'completed',
  runId,
  attempt,
  text,
  usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
})

export const USAGE = { inputTokens: 1, outputTokens: 1, totalTokens: 2 }

// What the SDK does when it cannot learn whether a commit went through (the answer was lost): it
// runs the transaction's function again. Here: the next transaction COMMITS, then is run a second
// time - once.
export const ambiguousOnce = (db: Firestore): void => {
  const real = db.runTransaction.bind(db)
  let armed = true
  db.runTransaction = (async (fn: never, o: never) => {
    const out = await real(fn, o)
    if (!armed) return out
    armed = false
    return real(fn, o)
  }) as typeof db.runTransaction
}
