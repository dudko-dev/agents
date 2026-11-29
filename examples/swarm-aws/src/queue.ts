// SQS drives the work: one message per turn attempt, per child attempt, per pipeline step and per
// near timer, taken by the worker (worker.ts) - a Lambda function behind an event source mapping,
// or a container that polls. Two STANDARD queues:
//
//   turns    attempts: long (minutes), bounded in number (the workers' capacity);
//   control  pipeline steps, timers, the sweep: short - a queue and a concurrency of their own, so
//            that attempts, however many and however long, never starve them.
//
// What a standard queue promises, and what follows here:
//   - AT LEAST ONCE: a message may be delivered twice, and is delivered again whenever its
//     consumer did not delete it in time. Every message is therefore safe to take twice: a phase's
//     outcome is applied once (session.ts), a second delivery of a phase that runs finds the run's
//     lease held and is told `busy` (store.ts `leaseAcquire`), a timer or a replay that comes twice
//     finds nothing left to do;
//   - NO NAMES, NO DEDUP: an effect made twice is two messages (see above);
//   - NO ORDER: nothing here depends on one (a pipeline's log has the session's order);
//   - A DELAY OF AT MOST 15 MINUTES: a timer further away has no message (session.ts);
//   - a receive count the queue keeps, and a dead-letter queue after `maxReceiveCount` receives:
//     NOT what counts a phase's attempts (the session's own count does - a delivery told `busy`
//     is a receive and not an attempt) - only the bound that keeps a message nobody can take from
//     coming back for ever. A phase whose message ended there is sent again by the watchdog.
//
// The client below uses SendMessage and GetQueueAttributes only; the consumers' side (receive,
// delete, change visibility) is poller.ts and lambda.ts.
import { GetQueueAttributesCommand, SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs'
import type { IEffect, TaskKind } from './session.ts'

export { SQSClient } from '@aws-sdk/client-sqs'

export type QueueName = 'turns' | 'control'

// What a message asks for: a session's task, or the sweep (EventBridge Scheduler sends that one).
export type MessageKind = TaskKind | 'sweep'

export const queueOf = (task: MessageKind): QueueName =>
  task === 'turn' || task === 'child' ? 'turns' : 'control'

// What a message is, whichever service carries it.
export interface ITask {
  queue: QueueName
  // What it runs, in words (for the logs; SQS has no names).
  name: string
  task: MessageKind
  body: Record<string, unknown>
  // Deliver at (epoch ms); now when absent.
  at?: number
}

export interface ITaskQueue {
  send: (task: ITask) => Promise<void>
  // Messages waiting for a consumer right now (about: SQS counts approximately). More than none
  // means the consumers are behind - a phase nobody has heard of may simply be waiting its turn.
  backlog: (queue: QueueName) => Promise<number>
}

export const taskOf = (e: IEffect): ITask => ({
  queue: queueOf(e.task),
  name: e.name,
  task: e.task,
  body: e.body,
  ...(e.at !== undefined ? { at: e.at } : {}),
})

// A message's body: ids only (the worker reads everything else from DynamoDB).
export const messageBodyOf = (task: Pick<ITask, 'task' | 'body'>): string =>
  JSON.stringify({ ...task.body, task: task.task })

// SQS delays a message by at most 15 minutes.
export const MAX_DELAY_SECONDS = 900

export const delaySecondsOf = (at: number | undefined, now: number): number =>
  at === undefined ? 0 : Math.max(0, Math.min(MAX_DELAY_SECONDS, Math.ceil((at - now) / 1000)))

export interface ISqsConfig {
  client: SQSClient
  // The queues' URLs.
  urls: Record<QueueName, string>
  now?: () => number
}

export const createSqsQueue = (cfg: ISqsConfig): ITaskQueue => {
  const now = cfg.now ?? Date.now
  return {
    send: async (task) => {
      const delay = delaySecondsOf(task.at, now())
      await cfg.client.send(
        new SendMessageCommand({
          QueueUrl: cfg.urls[task.queue],
          MessageBody: messageBodyOf(task),
          ...(delay > 0 ? { DelaySeconds: delay } : {}),
        }),
      )
    },
    backlog: async (queue) => {
      const out = await cfg.client.send(
        new GetQueueAttributesCommand({
          QueueUrl: cfg.urls[queue],
          AttributeNames: ['ApproximateNumberOfMessages'],
        }),
      )
      const n = Number(out.Attributes?.ApproximateNumberOfMessages ?? 0)
      return Number.isFinite(n) ? n : 0
    },
  }
}

export interface ISqsClientConfig {
  region: string
  // LOCAL ONLY: a stand-in's address. Then the credentials are fixed fakes (config.ts refuses an
  // endpoint outside SWARM_LOCAL).
  endpoint?: string
}

export const createSqsClient = (cfg: ISqsClientConfig): SQSClient =>
  new SQSClient({
    region: cfg.region,
    ...(cfg.endpoint
      ? {
          endpoint: cfg.endpoint,
          credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
        }
      : {}),
    maxAttempts: 3,
  })
