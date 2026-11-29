// The worker as a container (ECS Fargate): it polls the two queues itself and hands each message
// to the worker (worker.ts). What Lambda's event source mapping does for a function, here:
//
//   - a LONG POLL per queue, for as many messages as the queue's slots are free - attempts have
//     their slots (WORKER_MAX_CONCURRENT_TURNS) and control messages theirs
//     (WORKER_CONTROL_CONCURRENCY), so attempts never starve a timer, a replay or the sweep;
//   - while a message is worked on, its VISIBILITY is extended (a heartbeat every third of
//     SQS_VISIBILITY_SECONDS): no other consumer gets it. A process that dies or is frozen stops
//     extending, and the message comes back by itself after at most that long - then the next
//     delivery watches the run's lease and takes the run once it stood still (store.ts);
//   - the worker's verdict: `done` / `drop` delete the message; `retry` / `busy` make it visible
//     again after the verdict's delay;
//   - SIGTERM (a scale-in, a deploy): no new message is taken (a long poll that is under way is
//     let finish - cutting it would leave what SQS was about to hand over hidden for a whole
//     visibility timeout - and whatever it brings goes straight back), the attempts give their
//     runs up (`busy`, not counted) and their messages go back at once: another worker resumes
//     them.
//
// Nothing listens: this process has no port.
import {
  ChangeMessageVisibilityCommand,
  DeleteMessageCommand,
  ReceiveMessageCommand,
  type Message,
  type SQSClient,
} from '@aws-sdk/client-sqs'
import { errorMessage, silentLogger, type ILogger } from 'swarm-shared'
import type { QueueName } from './queue.ts'
import type { IWorker, Verdict } from './worker.ts'

export interface IPollerDeps {
  sqs: SQSClient
  urls: Record<QueueName, string>
  worker: IWorker
  // Messages worked on at once, per queue.
  slots: Record<QueueName, number>
  waitSeconds: number
  visibilitySeconds: number
  log?: ILogger
}

export interface IPoller {
  // Messages being worked on now.
  inFlight: () => number
  // Stop receiving, and wait until what is in flight has been answered (at most `graceMs`).
  stop: (graceMs: number) => Promise<void>
}

// SQS takes a visibility timeout in whole seconds, up to 12 hours.
export const visibilityOf = (delayMs: number): number =>
  Math.max(0, Math.min(43_200, Math.ceil(delayMs / 1000)))

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export const startPoller = (deps: IPollerDeps): IPoller => {
  const log = deps.log ?? silentLogger
  let stopping = false
  let inFlight = 0
  const beats = new Set<ReturnType<typeof setInterval>>()
  const idle: (() => void)[] = []

  const settle = async (queue: QueueName, m: Message, verdict: Verdict): Promise<void> => {
    const QueueUrl = deps.urls[queue]
    const ReceiptHandle = m.ReceiptHandle!
    if (verdict.kind === 'done' || verdict.kind === 'drop') {
      await deps.sqs.send(new DeleteMessageCommand({ QueueUrl, ReceiptHandle }))
      return
    }
    await deps.sqs.send(
      new ChangeMessageVisibilityCommand({
        QueueUrl,
        ReceiptHandle,
        VisibilityTimeout: visibilityOf(verdict.delayMs),
      }),
    )
  }

  const work = async (queue: QueueName, m: Message): Promise<void> => {
    const QueueUrl = deps.urls[queue]
    // The message stays ours while we work on it.
    const beat = setInterval(
      () => {
        void deps.sqs
          .send(
            new ChangeMessageVisibilityCommand({
              QueueUrl,
              ReceiptHandle: m.ReceiptHandle!,
              VisibilityTimeout: deps.visibilitySeconds,
            }),
          )
          .catch((err) =>
            log.warn('a message could not be kept (its visibility was not extended)', {
              queue,
              error: errorMessage(err),
            }),
          )
      },
      Math.max(1000, Math.floor((deps.visibilitySeconds * 1000) / 3)),
    )
    beats.add(beat)
    const rest = (): void => {
      clearInterval(beat)
      beats.delete(beat)
    }
    let verdict: Verdict
    try {
      verdict = await deps.worker.handle({
        body: m.Body ?? '',
        receiveCount: Number(m.Attributes?.ApproximateReceiveCount ?? 1) || 1,
      })
    } catch (err) {
      // `handle` answers; if it ever threw, the message comes back by itself.
      log.error('a message failed outside the worker', { queue, error: errorMessage(err) })
      rest()
      return
    }
    rest()
    try {
      await settle(queue, m, verdict)
    } catch (err) {
      // Not deleted, or not released: it comes back when its visibility runs out, and is safe to
      // take again.
      log.warn('a message could not be answered', {
        queue,
        verdict: verdict.kind,
        error: errorMessage(err),
      })
    }
  }

  const loop = async (queue: QueueName): Promise<void> => {
    let free = deps.slots[queue]
    let wake: (() => void) | undefined
    let failures = 0
    while (!stopping) {
      if (free <= 0) {
        await new Promise<void>((resolve) => {
          wake = resolve
        })
        continue
      }
      let messages: Message[]
      try {
        const out = await deps.sqs.send(
          new ReceiveMessageCommand({
            QueueUrl: deps.urls[queue],
            MaxNumberOfMessages: Math.min(10, free),
            WaitTimeSeconds: deps.waitSeconds,
            VisibilityTimeout: deps.visibilitySeconds,
            MessageSystemAttributeNames: ['ApproximateReceiveCount'],
          }),
        )
        messages = out.Messages ?? []
        failures = 0
      } catch (err) {
        if (stopping) break
        failures += 1
        log.warn('the queue could not be read', { queue, error: errorMessage(err) })
        await sleep(Math.min(15_000, 250 * 2 ** Math.min(failures, 8)))
        continue
      }
      if (!messages.length && deps.waitSeconds === 0) {
        // No long poll (a local stand-in): do not spin.
        await sleep(100)
      }
      if (stopping) {
        // Told to stop while this poll was out: what it brought goes back, untouched.
        await Promise.allSettled(
          messages.map((m) =>
            deps.sqs.send(
              new ChangeMessageVisibilityCommand({
                QueueUrl: deps.urls[queue],
                ReceiptHandle: m.ReceiptHandle!,
                VisibilityTimeout: 0,
              }),
            ),
          ),
        )
        break
      }
      for (const m of messages) {
        free -= 1
        inFlight += 1
        void work(queue, m).finally(() => {
          free += 1
          inFlight -= 1
          wake?.()
          wake = undefined
          if (inFlight === 0) for (const done of idle.splice(0)) done()
        })
      }
    }
    wake?.()
  }

  const loops = (Object.keys(deps.urls) as QueueName[]).map((queue) => loop(queue))
  log.info('worker polling', { queues: Object.keys(deps.urls), slots: deps.slots })

  return {
    inFlight: () => inFlight,
    stop: async (graceMs) => {
      stopping = true
      await Promise.race([
        Promise.all([
          Promise.allSettled(loops),
          inFlight === 0 ? Promise.resolve() : new Promise<void>((resolve) => idle.push(resolve)),
        ]),
        new Promise<void>((resolve) => setTimeout(resolve, graceMs).unref()),
      ])
      // Whatever is still at work past the grace keeps its message no longer: it comes back when
      // its visibility runs out.
      for (const beat of beats) clearInterval(beat)
      beats.clear()
    },
  }
}
