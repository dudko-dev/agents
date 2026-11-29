// The store for a test: DynamoDB LOCAL (scripts/with-dynamodb.mjs starts one and sets
// DYNAMODB_ENDPOINT), a table of its own per test - so tests never see each other's items. Without
// it the tests that need DynamoDB skip, with the reason (`SKIP`).
import {
  CreateTableCommand,
  TransactWriteItemsCommand,
  type DynamoDBClient,
} from '@aws-sdk/client-dynamodb'
import type { IParkedRequest, ISessionOptions, IUserMessage, TurnResult } from 'swarm-shared'
import { createDynamo, pathsOf, SWEEP_INDEX, type IDb, type IPaths } from '../../src/dynamo.ts'
import { Swarm } from '../../src/host.ts'
import type { ITask, ITaskQueue, QueueName } from '../../src/queue.ts'

export const SKIP: string | false = process.env.DYNAMODB_ENDPOINT
  ? false
  : (process.env.SWARM_AWS_NO_DYNAMODB ??
    'no DynamoDB Local: run the tests through `pnpm nx test swarm-aws` (scripts/with-dynamodb.mjs)')

const open: IDb[] = []

// The table as deploy/terraform makes it: the key, the sweep's sparse index. (tests/deploy.test.ts
// compares the two.)
export const TABLE_SCHEMA = {
  AttributeDefinitions: [
    { AttributeName: 'pk', AttributeType: 'S' as const },
    { AttributeName: 'sk', AttributeType: 'S' as const },
    { AttributeName: 'sweep', AttributeType: 'S' as const },
    { AttributeName: 'due', AttributeType: 'N' as const },
  ],
  KeySchema: [
    { AttributeName: 'pk', KeyType: 'HASH' as const },
    { AttributeName: 'sk', KeyType: 'RANGE' as const },
  ],
  GlobalSecondaryIndexes: [
    {
      IndexName: SWEEP_INDEX,
      KeySchema: [
        { AttributeName: 'sweep', KeyType: 'HASH' as const },
        { AttributeName: 'due', KeyType: 'RANGE' as const },
      ],
      Projection: { ProjectionType: 'KEYS_ONLY' as const },
    },
  ],
  BillingMode: 'PAY_PER_REQUEST' as const,
}

export const createTable = async (client: DynamoDBClient, table: string): Promise<void> => {
  await client.send(new CreateTableCommand({ TableName: table, ...TABLE_SCHEMA }))
}

export const newStore = async (table?: string): Promise<{ db: IDb; paths: IPaths }> => {
  const db = createDynamo({
    region: 'us-east-1',
    table: table ?? `t-${crypto.randomUUID()}`,
    endpoint: process.env.DYNAMODB_ENDPOINT!,
  })
  open.push(db)
  await createTable(db.client, db.table)
  return { db, paths: pathsOf(db) }
}

// Call in `after`: the clients' sockets keep the process alive otherwise.
export const closeStores = async (): Promise<void> => {
  for (const db of open.splice(0)) db.client.destroy()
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

// A queue in memory: what was sent, in order; a test plays the worker itself.
export interface IMemoryQueue extends ITaskQueue {
  tasks: ITask[]
  // What `backlog` answers (messages waiting for a consumer).
  waiting: Record<QueueName, number>
  // Fail the next `n` sends.
  failNext: (n: number) => void
  // Sends block until released (a process that dies before its drain made them).
  hold: () => void
  named: (prefix: string) => ITask[]
}

export const memoryQueue = (): IMemoryQueue => {
  const tasks: ITask[] = []
  const waiting = { turns: 0, control: 0 }
  let failing = 0
  let holding = false
  return {
    tasks,
    waiting,
    failNext: (n) => {
      failing = n
    },
    hold: () => {
      holding = true
    },
    named: (prefix) => tasks.filter((t) => t.name.startsWith(prefix)),
    send: async (task) => {
      if (holding) await new Promise(() => {})
      if (failing > 0) {
        failing -= 1
        throw new Error('SQS is down')
      }
      tasks.push(task)
    },
    backlog: async (queue) => waiting[queue],
  }
}

export interface ITestSwarm {
  swarm: Swarm
  queue: IMemoryQueue
  clock: { now: number }
  paths: IPaths
  db: IDb
}

// `realClock`: the swarm reads Date.now() and its own stopwatch (a test of leases against the
// real core's timers). Otherwise one fake clock for everything - and a watch of a lease "sleeps"
// by moving it.
export const testSwarm = async (
  o: {
    leaseTtlMs?: number
    realClock?: boolean
    // Another swarm's store and queue: another process of the same deployment.
    of?: ITestSwarm
    // A clock the test moves, and how a watch of a lease waits on it (helpers/time.ts).
    time?: { clock: { now: number }; sleep: (ms: number) => Promise<void> }
    sweepBatch?: number
  } = {},
): Promise<ITestSwarm> => {
  const { db, paths } = o.of ?? (await newStore())
  const queue = o.of?.queue ?? memoryQueue()
  const clock = o.time?.clock ?? o.of?.clock ?? { now: 1_000_000 }
  const swarm = new Swarm({
    paths,
    queue,
    eventMaxBytes: 262_144,
    leaseTtlMs: o.leaseTtlMs ?? 3000,
    ...(o.sweepBatch ? { sweepBatch: o.sweepBatch } : {}),
    ...(o.realClock
      ? {}
      : {
          now: () => clock.now,
          storeClock: () => clock.now,
          sleep:
            o.time?.sleep ??
            (async (ms: number) => {
              clock.now += ms
            }),
        }),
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

// An AMBIGUOUS commit: the next `n` transactions sent are APPLIED by DynamoDB, and then the
// client is told nothing - the connection "breaks" (what a timeout or a dropped socket is to a
// caller). Returns how many were played so far.
export const ambiguous = (db: IDb, n = 1): { played: () => number; sent: () => number } => {
  const real = db.client.send.bind(db.client) as (...args: unknown[]) => Promise<unknown>
  let armed = n
  let played = 0
  let sent = 0
  db.client.send = (async (...args: unknown[]) => {
    const transaction = args[0] instanceof TransactWriteItemsCommand
    if (transaction) sent += 1
    if (!transaction || armed <= 0) return real(...args)
    armed -= 1
    await real(...args)
    played += 1
    throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })
  }) as typeof db.client.send
  return { played: () => played, sent: () => sent }
}

// Every transaction this client sends, as it was sent (its actions and its token).
export const sentTransactions = (
  db: IDb,
): { TransactItems?: unknown[]; ClientRequestToken?: string }[] => {
  const real = db.client.send.bind(db.client) as (...args: unknown[]) => Promise<unknown>
  const seen: { TransactItems?: unknown[]; ClientRequestToken?: string }[] = []
  db.client.send = (async (...args: unknown[]) => {
    if (args[0] instanceof TransactWriteItemsCommand) seen.push(args[0].input)
    return real(...args)
  }) as typeof db.client.send
  return seen
}
