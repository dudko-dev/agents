// The queues (src/queue.ts) and their consumers - the container's poller (src/poller.ts) and the
// Lambda adapter (src/lambda.ts) - against the SQS stand-in (tests/helpers/sqs-fake.ts) through
// the SDK's own client: what is sent, what a verdict does to a message, and what a standard queue
// does that the swarm must live with (a delivery made twice, a delay of at most 15 minutes, a
// dead-letter queue as the end of a message nobody can take).
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Context, SQSEvent, SQSRecord } from 'aws-lambda'
import { ReceiveMessageCommand } from '@aws-sdk/client-sqs'
import { silentLogger } from 'swarm-shared'
import { createSqsHandler, queueUrlOf } from '../src/lambda.ts'
import { startPoller, visibilityOf } from '../src/poller.ts'
import {
  createSqsClient,
  createSqsQueue,
  delaySecondsOf,
  MAX_DELAY_SECONDS,
  messageBodyOf,
  queueOf,
  taskOf,
  type ITaskQueue,
  type QueueName,
  type SQSClient,
} from '../src/queue.ts'
import { TIMER_MESSAGE_MAX_MS } from '../src/session.ts'
import type { IDelivery, IWorker, Verdict } from '../src/worker.ts'
import { startSqsFake, type ISqsFake } from './helpers/sqs-fake.ts'

let fake: ISqsFake
let sqs: SQSClient
let n = 0

before(async () => {
  fake = await startSqsFake()
  sqs = createSqsClient({ region: 'us-east-1', endpoint: fake.endpoint })
})

after(async () => {
  sqs.destroy()
  await fake.close()
})

// Two queues of a test's own, with their dead-letter queues.
const queues = (o: { visibilitySeconds?: number; maxReceiveCount?: number } = {}) => {
  n += 1
  const names = { turns: `turns-${n}`, control: `control-${n}` }
  const urls = {} as Record<QueueName, string>
  for (const key of ['turns', 'control'] as const) {
    fake.createQueue(`${names[key]}-dlq`)
    urls[key] = fake.createQueue(names[key], {
      visibilitySeconds: o.visibilitySeconds ?? 30,
      maxReceiveCount: o.maxReceiveCount ?? 5,
      deadLetter: `${names[key]}-dlq`,
    })
  }
  const queue: ITaskQueue = createSqsQueue({ client: sqs, urls })
  return { names, urls, queue }
}

// Wait for something the code reached. The bound is a hang guard, never an expectation.
const until = async (what: () => boolean, ms = 30_000): Promise<void> => {
  const deadline = Date.now() + ms
  while (!what()) {
    if (Date.now() > deadline) throw new Error('hang guard: it never happened')
    await new Promise((r) => setTimeout(r, 10))
  }
}

// A worker a test scripts: what it answers each delivery, and what it was handed.
const scripted = (
  answer: (d: IDelivery, body: Record<string, unknown>) => Promise<Verdict> | Verdict,
) => {
  const seen: (IDelivery & { parsed: Record<string, unknown> })[] = []
  let running = 0
  let peak = 0
  const worker: IWorker = {
    handle: async (d) => {
      const parsed = JSON.parse(d.body) as Record<string, unknown>
      seen.push({ ...d, parsed })
      running += 1
      peak = Math.max(peak, running)
      try {
        return await answer(d, parsed)
      } finally {
        running -= 1
      }
    },
    running: () => running,
    idle: async () => {},
  }
  return { worker, seen, peak: () => peak }
}

// --- sending --------------------------------------------------------------------------------------------

test('which queue: attempts on one, everything short on the other', () => {
  assert.equal(queueOf('turn'), 'turns')
  assert.equal(queueOf('child'), 'turns')
  for (const task of ['pipeline', 'timer', 'sweep'] as const) assert.equal(queueOf(task), 'control')
  assert.deepEqual(
    taskOf({
      kind: 'task',
      task: 'turn',
      name: 'turn-s1-1-0',
      body: { sessionId: 's1', turn: 1, k: 0 },
    }),
    { queue: 'turns', name: 'turn-s1-1-0', task: 'turn', body: { sessionId: 's1', turn: 1, k: 0 } },
  )
})

test('a message carries ids and its task - nothing else; a delay is seconds, 15 minutes at most', () => {
  assert.equal(
    messageBodyOf({ task: 'turn', body: { sessionId: 's1', turn: 1, k: 0 } }),
    '{"sessionId":"s1","turn":1,"k":0,"task":"turn"}',
  )
  // The body cannot name another task than the message's.
  assert.equal(
    JSON.parse(messageBodyOf({ task: 'timer', body: { task: 'sweep', sessionId: 's1' } })).task,
    'timer',
  )
  assert.equal(delaySecondsOf(undefined, 1000), 0)
  assert.equal(delaySecondsOf(900, 1000), 0, 'in the past')
  assert.equal(delaySecondsOf(1001, 1000), 1, 'never early')
  assert.equal(delaySecondsOf(61_000, 1000), 60)
  assert.equal(delaySecondsOf(10 ** 12, 1000), MAX_DELAY_SECONDS)
  // What the session gives a message is what a message can carry.
  assert.equal(TIMER_MESSAGE_MAX_MS, MAX_DELAY_SECONDS * 1000)
})

test('send: to the right queue, delayed to its time; the queue says how many wait', async () => {
  const q = queues()
  await q.queue.send({
    queue: 'turns',
    name: 'a',
    task: 'turn',
    body: { sessionId: 's1', turn: 1, k: 0 },
  })
  await q.queue.send({
    queue: 'control',
    name: 'b',
    task: 'timer',
    body: { sessionId: 's1', at: 5 },
    at: Date.now() + 60_000,
  })
  assert.deepEqual(fake.bodies(q.names.turns), [{ sessionId: 's1', turn: 1, k: 0, task: 'turn' }])
  assert.deepEqual(fake.counts(q.names.control), { visible: 0, inFlight: 0, delayed: 1 })
  assert.equal(await q.queue.backlog('turns'), 1)
  assert.equal(
    await q.queue.backlog('control'),
    0,
    'a delayed message is not waiting for a consumer',
  )
  // A send that SQS refuses is the caller's failure (the outbox retries it).
  fake.failNext('SendMessage', 5)
  await assert.rejects(q.queue.send({ queue: 'turns', name: 'c', task: 'turn', body: {} }))
})

// --- the stand-in is SQS where it matters ---------------------------------------------------------------

test('the stand-in refuses what SQS refuses: an unknown queue, a delay over 15 minutes, a stale handle', async () => {
  const q = queues()
  const { SendMessageCommand, ChangeMessageVisibilityCommand, DeleteMessageCommand } =
    await import('@aws-sdk/client-sqs')
  await assert.rejects(
    sqs.send(
      new SendMessageCommand({ QueueUrl: `${fake.endpoint}/000000000000/nope`, MessageBody: 'x' }),
    ),
    /does not exist/,
  )
  await assert.rejects(
    sqs.send(
      new SendMessageCommand({ QueueUrl: q.urls.turns, MessageBody: 'x', DelaySeconds: 901 }),
    ),
    /DelaySeconds/,
  )
  await sqs.send(new SendMessageCommand({ QueueUrl: q.urls.turns, MessageBody: '{"a":1}' }))
  const receive = () =>
    sqs.send(
      new ReceiveMessageCommand({
        QueueUrl: q.urls.turns,
        VisibilityTimeout: 0,
        MessageSystemAttributeNames: ['ApproximateReceiveCount'],
      }),
    )
  const first = (await receive()).Messages![0]!
  const second = (await receive()).Messages![0]!
  assert.equal(first.MessageId, second.MessageId)
  assert.notEqual(first.ReceiptHandle, second.ReceiptHandle, 'a new handle per receive')
  assert.equal(second.Attributes?.ApproximateReceiveCount, '2')
  // The older handle deletes nothing, and cannot move the message.
  await sqs.send(
    new DeleteMessageCommand({ QueueUrl: q.urls.turns, ReceiptHandle: first.ReceiptHandle! }),
  )
  assert.equal(fake.bodies(q.names.turns).length, 1)
  await assert.rejects(
    sqs.send(
      new ChangeMessageVisibilityCommand({
        QueueUrl: q.urls.turns,
        ReceiptHandle: first.ReceiptHandle!,
        VisibilityTimeout: 5,
      }),
    ),
    /not in flight/,
  )
})

// --- the poller (a container) ---------------------------------------------------------------------------

const pollerOf = (
  q: ReturnType<typeof queues>,
  worker: IWorker,
  o: { turns?: number; control?: number; visibilitySeconds?: number } = {},
) =>
  startPoller({
    sqs,
    urls: q.urls,
    worker,
    slots: { turns: o.turns ?? 2, control: o.control ?? 2 },
    waitSeconds: 1,
    visibilitySeconds: o.visibilitySeconds ?? 30,
    log: silentLogger,
  })

test('the poller: done and drop delete the message; retry and busy bring it back after their delay', async () => {
  const q = queues()
  const { worker, seen } = scripted((d, body) => {
    if (body.id === 'done') return { kind: 'done', status: 'completed' }
    if (body.id === 'drop') return { kind: 'drop', reason: 'not a task' }
    if (body.id === 'busy') {
      return d.receiveCount < 2
        ? { kind: 'busy', delayMs: 0, reason: 'held' }
        : { kind: 'done', status: 'completed' }
    }
    return d.receiveCount < 3
      ? { kind: 'retry', delayMs: 900, reason: 'failed' }
      : { kind: 'done', status: 'failed' }
  })
  for (const id of ['done', 'drop', 'busy', 'retry']) {
    await q.queue.send({ queue: 'turns', name: id, task: 'turn', body: { id } })
  }
  const t0 = Date.now()
  const poller = pollerOf(q, worker, { turns: 4 })
  try {
    await until(() => fake.bodies(q.names.turns).length === 0)
    const of = (id: string) => seen.filter((s) => s.parsed.id === id)
    assert.equal(of('done').length, 1)
    assert.equal(of('drop').length, 1)
    // The queue's count rides with each delivery (for the pace of a message that comes back).
    assert.deepEqual(
      of('busy').map((s) => s.receiveCount),
      [1, 2],
    )
    assert.deepEqual(
      of('retry').map((s) => s.receiveCount),
      [1, 2, 3],
    )
    assert.ok(Date.now() - t0 >= 1800, 'the retries waited out their delay (whole seconds)')
    assert.equal(fake.stats(q.names.turns).deleted, 4)
    assert.equal(fake.bodies(`${q.names.turns}-dlq`).length, 0)
  } finally {
    await poller.stop(1000)
  }
})

// Lesson 4: control work is never starved by attempts.
test('the poller: attempts fill their slots and no more - control messages run beside them all the while', async () => {
  const q = queues()
  let release: (() => void) | undefined
  const held = new Promise<void>((r) => (release = r))
  const { worker, seen, peak } = scripted(async (_d, body) => {
    if (body.task === 'turn') await held
    return { kind: 'done', status: 'ok' }
  })
  for (let i = 0; i < 5; i++) {
    await q.queue.send({ queue: 'turns', name: `t${i}`, task: 'turn', body: { i } })
  }
  const poller = pollerOf(q, worker, { turns: 2, control: 3 })
  try {
    await until(() => seen.filter((s) => s.parsed.task === 'turn').length === 2)
    await new Promise((r) => setTimeout(r, 300))
    assert.equal(seen.filter((s) => s.parsed.task === 'turn').length, 2, 'two slots, two attempts')
    assert.equal(fake.counts(q.names.turns).visible, 3, 'the rest wait in the queue')
    // Every attempt slot is taken - and timers, replays and the sweep still run.
    for (const task of ['timer', 'pipeline', 'sweep'] as const) {
      await q.queue.send({ queue: 'control', name: task, task, body: {} })
    }
    await until(() => fake.stats(q.names.control).deleted === 3)
    assert.equal(
      seen.filter((s) => s.parsed.task === 'turn').length,
      2,
      'while the attempts still run',
    )
    release!()
    await until(() => fake.stats(q.names.turns).deleted === 5)
    assert.ok(peak() <= 5)
  } finally {
    release!()
    await poller.stop(1000)
  }
})

test('the poller keeps a message while it works on it (its visibility is extended) - and stops when it is gone', async () => {
  const q = queues({ visibilitySeconds: 1 })
  let finish: (() => void) | undefined
  const working = new Promise<void>((r) => (finish = r))
  const { worker, seen } = scripted(async () => {
    await working
    return { kind: 'done', status: 'ok' }
  })
  await q.queue.send({ queue: 'turns', name: 'long', task: 'turn', body: {} })
  // Three seconds of visibility, extended every second: the work takes longer than both.
  const poller = pollerOf(q, worker, { visibilitySeconds: 3 })
  try {
    await until(() => seen.length === 1)
    await new Promise((r) => setTimeout(r, 4200))
    assert.equal(seen.length, 1, 'nobody else got the message while it was worked on')
    assert.ok(
      fake.requests.filter((r) => r === `ChangeMessageVisibility ${q.names.turns}`).length >= 3,
    )
    finish!()
    await until(() => fake.bodies(q.names.turns).length === 0)
  } finally {
    finish!()
    await poller.stop(1000)
  }
  // A consumer that dies (here: stopped without answering) extends no more: the message comes
  // back by itself.
  const q2 = queues()
  const stuck = scripted(() => new Promise<Verdict>(() => {}))
  await q2.queue.send({ queue: 'turns', name: 'orphan', task: 'turn', body: {} })
  const dead = pollerOf(q2, stuck.worker, { visibilitySeconds: 1 })
  await until(() => stuck.seen.length === 1)
  await dead.stop(50)
  const again = scripted(() => ({ kind: 'done', status: 'ok' }))
  const alive = pollerOf(q2, again.worker)
  try {
    await until(() => again.seen.length >= 1)
    assert.ok(again.seen[0]!.receiveCount >= 2, 'the same message, received again')
  } finally {
    await alive.stop(1000)
  }
})

// A standard queue may deliver a message twice, at any moment.
test('a message delivered twice reaches the worker twice: the worker is what makes that safe', async () => {
  const q = queues()
  fake.duplicateNext(q.names.turns)
  const { worker, seen } = scripted(() => ({ kind: 'done', status: 'ok' }))
  await q.queue.send({ queue: 'turns', name: 'twice', task: 'turn', body: { sessionId: 's1' } })
  const poller = pollerOf(q, worker)
  try {
    await until(() => seen.length === 2)
    assert.deepEqual(
      seen.map((s) => s.parsed.sessionId),
      ['s1', 's1'],
    )
    await until(() => fake.bodies(q.names.turns).length === 0)
  } finally {
    await poller.stop(1000)
  }
})

// Lesson 6: a poison message cannot loop for ever.
test('a message nobody can take ends in the dead-letter queue after maxReceiveCount receives - never an endless loop', async () => {
  const q = queues({ maxReceiveCount: 3 })
  const { worker, seen } = scripted(() => ({ kind: 'retry', delayMs: 0, reason: 'always fails' }))
  await q.queue.send({
    queue: 'control',
    name: 'poison',
    task: 'pipeline',
    body: { sessionId: 's1' },
  })
  const poller = pollerOf(q, worker)
  try {
    await until(() => fake.bodies(`${q.names.control}-dlq`).length === 1)
    assert.equal(seen.length, 3, 'three receives, then no more')
    assert.equal(fake.bodies(q.names.control).length, 0)
    await new Promise((r) => setTimeout(r, 300))
    assert.equal(seen.length, 3)
  } finally {
    await poller.stop(1000)
  }
})

test('the poller told to stop receives no more and waits for what is in flight', async () => {
  const q = queues()
  let finish: (() => void) | undefined
  const working = new Promise<void>((r) => (finish = r))
  const { worker, seen } = scripted(async () => {
    await working
    return { kind: 'busy', delayMs: 0, reason: 'shutting down' }
  })
  await q.queue.send({ queue: 'turns', name: 'a', task: 'turn', body: {} })
  const poller = pollerOf(q, worker)
  await until(() => seen.length === 1)
  assert.equal(poller.inFlight(), 1)
  const stopped = poller.stop(5000)
  // Sent while the poller's last long poll is still out: that poll may bring it - and gives it
  // straight back.
  await q.queue.send({ queue: 'turns', name: 'b', task: 'turn', body: {} })
  setTimeout(finish!, 200)
  await stopped
  assert.equal(poller.inFlight(), 0)
  assert.equal(seen.length, 1, 'nothing was handed to the worker after the stop')
  // Both are in the queue for another worker, visible at once: the one given up, and the new one.
  assert.deepEqual(fake.counts(q.names.turns), { visible: 2, inFlight: 0, delayed: 0 })
})

test('a visibility timeout is whole seconds, never less than the delay asked for, 12 hours at most', () => {
  assert.equal(visibilityOf(0), 0)
  assert.equal(visibilityOf(1), 1)
  assert.equal(visibilityOf(1000), 1)
  assert.equal(visibilityOf(1001), 2)
  assert.equal(visibilityOf(10 ** 12), 43_200)
})

// --- the Lambda adapter ---------------------------------------------------------------------------------

const ARN = 'arn:aws:sqs:us-east-1:000000000000:'

const context = (remainingMs: number): Context =>
  ({ getRemainingTimeInMillis: () => remainingMs }) as unknown as Context

// What an event source mapping hands a function: the messages it received, as records.
const eventOf = async (
  q: ReturnType<typeof queues>,
  key: QueueName,
  max = 10,
): Promise<SQSEvent> => {
  const out = await sqs.send(
    new ReceiveMessageCommand({
      QueueUrl: q.urls[key],
      MaxNumberOfMessages: max,
      MessageSystemAttributeNames: ['ApproximateReceiveCount'],
    }),
  )
  return {
    Records: (out.Messages ?? []).map(
      (m) =>
        ({
          messageId: m.MessageId!,
          receiptHandle: m.ReceiptHandle!,
          body: m.Body!,
          attributes: { ApproximateReceiveCount: m.Attributes!.ApproximateReceiveCount! },
          eventSourceARN: `${ARN}${q.names[key]}`,
          eventSource: 'aws:sqs',
          awsRegion: 'us-east-1',
          md5OfBody: m.MD5OfBody!,
          messageAttributes: {},
        }) as unknown as SQSRecord,
    ),
  }
}

test('the queue a record came from is found by its name - and only among the configured ones', () => {
  const urls = {
    turns: 'https://sqs.eu-west-1.amazonaws.com/123456789012/swarm-turns',
    control: 'https://sqs.eu-west-1.amazonaws.com/123456789012/swarm-control',
  }
  assert.equal(queueUrlOf('arn:aws:sqs:eu-west-1:123456789012:swarm-control', urls), urls.control)
  assert.equal(queueUrlOf('arn:aws:sqs:eu-west-1:123456789012:swarm-turns', urls), urls.turns)
  assert.equal(queueUrlOf('arn:aws:sqs:eu-west-1:123456789012:swarm-turns-dlq', urls), undefined)
  assert.equal(queueUrlOf('arn:aws:sqs:eu-west-1:123456789012:turns', urls), undefined)
})

test('Lambda: only the messages that are NOT done are reported - each after its own delay was set', async () => {
  const q = queues({ visibilitySeconds: 900 })
  const { worker, seen } = scripted((_d, body) => {
    if (body.id === 'done') return { kind: 'done', status: 'ok' }
    if (body.id === 'drop') return { kind: 'drop', reason: 'not a task' }
    if (body.id === 'busy') return { kind: 'busy', delayMs: 0, reason: 'held' }
    return { kind: 'retry', delayMs: 2000, reason: 'failed' }
  })
  for (const id of ['done', 'drop', 'busy', 'retry']) {
    await q.queue.send({ queue: 'control', name: id, task: 'timer', body: { id } })
  }
  const handler = createSqsHandler({ worker, sqs, urls: q.urls, log: silentLogger })
  const event = await eventOf(q, 'control')
  assert.equal(event.Records.length, 4)
  const t0 = Date.now()
  const answer = await handler(event, context(60_000))
  const idOf = (messageId: string) =>
    (JSON.parse(event.Records.find((r) => r.messageId === messageId)!.body) as { id: string }).id
  assert.deepEqual(answer.batchItemFailures.map((f) => idOf(f.itemIdentifier)).sort(), [
    'busy',
    'retry',
  ])
  // The deadline the worker is given is the invocation's.
  // (Between the moment before the call and the moment after it: no bound on how long it took.)
  const t1 = Date.now()
  for (const s of seen) assert.ok(s.deadlineAt! >= t0 + 60_000 && s.deadlineAt! <= t1 + 60_000)
  assert.deepEqual(
    seen.map((s) => s.receiveCount),
    [1, 1, 1, 1],
  )
  // The busy one is visible again AT ONCE - not when the queue's 15 minutes run out; the failed
  // one after its delay.
  const counts = fake.counts(q.names.control)
  assert.equal(counts.visible, 1)
  // (The mapping deletes what was not reported; here the test stands in for it.)
  assert.equal(counts.inFlight, 3)
})

test('Lambda: a record that fails outside the worker is reported, the rest of its batch is not', async () => {
  const q = queues()
  const { worker } = scripted((_d, body) => {
    if (body.id === 'boom') throw new Error('a bug')
    return { kind: 'done', status: 'ok' }
  })
  for (const id of ['ok', 'boom']) {
    await q.queue.send({ queue: 'control', name: id, task: 'timer', body: { id } })
  }
  const handler = createSqsHandler({ worker, sqs, urls: q.urls, log: silentLogger })
  const event = await eventOf(q, 'control')
  const answer = await handler(event, context(60_000))
  assert.equal(answer.batchItemFailures.length, 1)
  const failed = event.Records.find(
    (r) => r.messageId === answer.batchItemFailures[0]!.itemIdentifier,
  )!
  assert.equal((JSON.parse(failed.body) as { id: string }).id, 'boom')
})

test("Lambda: a record of a queue that is not the swarm's still gets its verdict - its delay is the queue's own", async () => {
  const q = queues()
  const { worker } = scripted(() => ({ kind: 'retry', delayMs: 1000, reason: 'failed' }))
  await q.queue.send({ queue: 'control', name: 'x', task: 'timer', body: {} })
  const handler = createSqsHandler({ worker, sqs, urls: q.urls, log: silentLogger })
  const event = await eventOf(q, 'control')
  ;(event.Records[0] as { eventSourceARN: string }).eventSourceARN = `${ARN}some-other-queue`
  const before = fake.requests.length
  const answer = await handler(event, context(60_000))
  assert.equal(answer.batchItemFailures.length, 1)
  assert.deepEqual(fake.requests.slice(before), [], 'no call for a queue nobody configured')
})
