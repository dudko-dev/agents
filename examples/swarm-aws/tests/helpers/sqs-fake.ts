// A stand-in for SQS, for the tests and a local try: an HTTP server on loopback that speaks the
// part of the SQS API the swarm uses (the AWS JSON 1.0 protocol the SDK's client speaks), so the
// REAL client - the SDK's, with its request shapes and its MD5 checks - is what the code under
// test runs. LOCAL ONLY: it checks no signature and holds nothing but what a test sent.
//
// What it does as SQS does (standard queues):
//   SendMessage              DelaySeconds 0..900 (more is refused), a body of at most 1 MiB
//   ReceiveMessage           1..10 messages, a long poll (WaitTimeSeconds 0..20), a visibility
//                            timeout (the queue's, or the request's 0..43200); every receive
//                            raises the message's receive count and gives a NEW receipt handle
//   DeleteMessage            by the latest receipt handle (an older one deletes nothing)
//   ChangeMessageVisibility  of a message in flight, by its latest handle (else refused)
//   GetQueueAttributes       ApproximateNumberOfMessages / ...NotVisible / ...Delayed
//   the redrive policy       a message received more than `maxReceiveCount` times moves to the
//                            queue's dead-letter queue instead of being delivered
//   AT LEAST ONCE            `duplicateNext` delivers a message to TWO receivers (the duplicate
//                            a standard queue may always make)
//
// What it does NOT do, and a real queue does: approximate counts (these are exact), delivery out
// of order (this one is first-in first-out among visible messages), the 120,000 in-flight limit,
// retention (a message never expires here), throttling, IAM, encryption, FIFO queues.
import { createHash, randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

interface IMessage {
  id: string
  body: string
  visibleAt: number
  receives: number
  // The latest receipt handle (none: never received).
  handle?: string
  // A copy made by `duplicateNext` (or the message it was copied from): the same message id,
  // delivered once more, with a receipt handle of its own.
  twin?: IMessage
  gone?: boolean
}

interface IQueue {
  name: string
  visibilityMs: number
  maxReceiveCount?: number
  dlq?: string
  messages: IMessage[]
  waiters: (() => void)[]
  duplicates: number
  sent: number
  received: number
  deleted: number
}

export interface IQueueOptions {
  // The queue's visibility timeout, in seconds (default 30).
  visibilitySeconds?: number
  // The redrive policy: after this many receives a message goes to `deadLetter`.
  maxReceiveCount?: number
  deadLetter?: string
}

export interface ISqsFake {
  endpoint: string
  // Makes a queue (what `aws sqs create-queue` or Terraform does); returns its URL.
  createQueue: (name: string, o?: IQueueOptions) => string
  urlOf: (name: string) => string
  // The bodies of the messages a queue holds now (visible or not), parsed.
  bodies: (name: string) => Record<string, unknown>[]
  // Visible now / in flight (received, not deleted, not visible again yet) / delayed.
  counts: (name: string) => { visible: number; inFlight: number; delayed: number }
  stats: (name: string) => { sent: number; received: number; deleted: number }
  // Every message of the queue is dropped (`aws sqs purge-queue`). Returns how many.
  purge: (name: string) => number
  // The next `n` messages received from the queue are delivered TWICE: once now, and once more
  // to the next receiver, at once.
  duplicateNext: (name: string, n?: number) => void
  // The messages IN FLIGHT whose body `match`es are delivered once more, now, to whoever receives
  // next - while their first receiver still works on them. Returns how many.
  duplicateInFlight: (name: string, match: (body: Record<string, unknown>) => boolean) => number
  // Every request the stand-in got, as `<Operation> <queue>`.
  requests: string[]
  // Fail the next `n` requests of an operation with a 500.
  failNext: (operation: string, n: number) => void
  close: () => Promise<void>
}

const MAX_BODY_BYTES = 1_048_576
const md5 = (text: string): string => createHash('md5').update(text, 'utf8').digest('hex')

class SqsError extends Error {
  readonly type: string
  readonly status: number
  constructor(type: string, message: string, status = 400) {
    super(message)
    this.type = type
    this.status = status
  }
}

const readBody = async (req: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > 2 * MAX_BODY_BYTES) throw new SqsError('InvalidParameterValue', 'request too large')
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

const intIn = (v: unknown, what: string, min: number, max: number, fallback: number): number => {
  if (v === undefined || v === null) return fallback
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    throw new SqsError(
      'InvalidParameterValue',
      `Value ${String(v)} for parameter ${what} is invalid. Reason: Must be between ${min} and ${max}.`,
    )
  }
  return v
}

export const startSqsFake = async (o: { now?: () => number } = {}): Promise<ISqsFake> => {
  const now = o.now ?? Date.now
  const queues = new Map<string, IQueue>()
  const requests: string[] = []
  const failing = new Map<string, number>()
  let endpoint = ''
  const urlOf = (name: string): string => `${endpoint}/000000000000/${name}`

  const queueOf = (url: unknown): IQueue => {
    const name = typeof url === 'string' ? url.slice(url.lastIndexOf('/') + 1) : ''
    const queue = queues.get(name)
    if (!queue || url !== urlOf(name)) {
      throw new SqsError(
        'com.amazonaws.sqs#QueueDoesNotExist',
        'The specified queue does not exist.',
      )
    }
    return queue
  }

  const wake = (queue: IQueue): void => {
    for (const w of queue.waiters.splice(0)) w()
  }

  // The visible messages of a queue, oldest first - less the ones whose receives ran out (moved
  // to the dead-letter queue as they are found).
  const take = (queue: IQueue, max: number, visibilityMs: number): IMessage[] => {
    const at = now()
    const out: IMessage[] = []
    for (const m of [...queue.messages]) {
      if (out.length >= max) break
      if (m.gone || m.visibleAt > at) continue
      if (queue.maxReceiveCount !== undefined && m.receives >= queue.maxReceiveCount) {
        queue.messages.splice(queue.messages.indexOf(m), 1)
        const dlq = queue.dlq ? queues.get(queue.dlq) : undefined
        if (dlq) {
          dlq.messages.push({ id: m.id, body: m.body, visibleAt: at, receives: 0 })
          dlq.sent += 1
          wake(dlq)
        }
        continue
      }
      m.receives += 1
      m.handle = randomUUID()
      m.visibleAt = at + visibilityMs
      queue.received += 1
      out.push(m)
      if (queue.duplicates > 0 && !m.twin) {
        // The same message, once more, to whoever receives next.
        queue.duplicates -= 1
        const twin: IMessage = { id: m.id, body: m.body, visibleAt: at, receives: m.receives - 1 }
        twin.twin = m
        m.twin = twin
        queue.messages.push(twin)
        wake(queue)
      }
    }
    return out
  }

  const inFlight = (queue: IQueue, handle: unknown): IMessage | undefined =>
    queue.messages.find((m) => m.handle === handle && !m.gone)

  const operations: Record<string, (body: Record<string, unknown>) => Promise<unknown>> = {
    SendMessage: async (body) => {
      const queue = queueOf(body.QueueUrl)
      const text = body.MessageBody
      if (typeof text !== 'string' || !text.length) {
        throw new SqsError('MissingParameter', 'The request must contain MessageBody.')
      }
      if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) {
        throw new SqsError('InvalidParameterValue', 'Message must be shorter than 1048576 bytes.')
      }
      const delay = intIn(body.DelaySeconds, 'DelaySeconds', 0, 900, 0)
      const m: IMessage = {
        id: randomUUID(),
        body: text,
        visibleAt: now() + delay * 1000,
        receives: 0,
      }
      queue.messages.push(m)
      queue.sent += 1
      if (delay === 0) wake(queue)
      else setTimeout(() => wake(queue), delay * 1000).unref()
      return { MessageId: m.id, MD5OfMessageBody: md5(text) }
    },
    ReceiveMessage: async (body) => {
      const queue = queueOf(body.QueueUrl)
      const max = intIn(body.MaxNumberOfMessages, 'MaxNumberOfMessages', 1, 10, 1)
      const wait = intIn(body.WaitTimeSeconds, 'WaitTimeSeconds', 0, 20, 0)
      const visibilityMs =
        body.VisibilityTimeout === undefined
          ? queue.visibilityMs
          : intIn(body.VisibilityTimeout, 'VisibilityTimeout', 0, 43_200, 0) * 1000
      const deadline = now() + wait * 1000
      let got = take(queue, max, visibilityMs)
      while (!got.length && now() < deadline) {
        // Until a message is sent or made visible - or, at the latest, the next one becomes so.
        const next = Math.min(
          deadline,
          ...queue.messages.filter((m) => !m.gone).map((m) => m.visibleAt),
        )
        await new Promise<void>((resolve) => {
          const timer = setTimeout(done, Math.max(5, Math.min(250, next - now())))
          function done(): void {
            clearTimeout(timer)
            resolve()
          }
          queue.waiters.push(done)
        })
        got = take(queue, max, visibilityMs)
      }
      const wanted = [
        ...((body.MessageSystemAttributeNames as string[] | undefined) ?? []),
        ...((body.AttributeNames as string[] | undefined) ?? []),
      ]
      const withCount = wanted.includes('All') || wanted.includes('ApproximateReceiveCount')
      return got.length
        ? {
            Messages: got.map((m) => ({
              MessageId: m.id,
              ReceiptHandle: m.handle,
              Body: m.body,
              MD5OfBody: md5(m.body),
              ...(withCount ? { Attributes: { ApproximateReceiveCount: String(m.receives) } } : {}),
            })),
          }
        : {}
    },
    DeleteMessage: async (body) => {
      const queue = queueOf(body.QueueUrl)
      if (typeof body.ReceiptHandle !== 'string' || !body.ReceiptHandle) {
        throw new SqsError('MissingParameter', 'The request must contain ReceiptHandle.')
      }
      // An older handle of a message that was received again deletes nothing (and says nothing).
      const m = inFlight(queue, body.ReceiptHandle)
      if (m) {
        m.gone = true
        queue.messages.splice(queue.messages.indexOf(m), 1)
        queue.deleted += 1
      }
      return {}
    },
    ChangeMessageVisibility: async (body) => {
      const queue = queueOf(body.QueueUrl)
      const timeout = intIn(body.VisibilityTimeout, 'VisibilityTimeout', 0, 43_200, -1)
      if (timeout < 0) {
        throw new SqsError('MissingParameter', 'The request must contain VisibilityTimeout.')
      }
      const m = inFlight(queue, body.ReceiptHandle)
      if (!m || m.visibleAt <= now()) {
        throw new SqsError(
          'com.amazonaws.sqs#MessageNotInflight',
          'The specified message is not in flight.',
        )
      }
      m.visibleAt = now() + timeout * 1000
      if (timeout === 0) wake(queue)
      else setTimeout(() => wake(queue), timeout * 1000).unref()
      return {}
    },
    GetQueueAttributes: async (body) => {
      const queue = queueOf(body.QueueUrl)
      const c = countsOf(queue)
      return {
        Attributes: {
          ApproximateNumberOfMessages: String(c.visible),
          ApproximateNumberOfMessagesNotVisible: String(c.inFlight),
          ApproximateNumberOfMessagesDelayed: String(c.delayed),
        },
      }
    },
  }

  const countsOf = (queue: IQueue): { visible: number; inFlight: number; delayed: number } => {
    const at = now()
    const live = queue.messages.filter((m) => !m.gone)
    return {
      visible: live.filter((m) => m.visibleAt <= at).length,
      inFlight: live.filter((m) => m.visibleAt > at && m.receives > 0).length,
      delayed: live.filter((m) => m.visibleAt > at && m.receives === 0).length,
    }
  }

  const server: Server = createServer((req, res) => {
    void (async () => {
      const answer = (status: number, body: unknown): void => {
        res.writeHead(status, { 'content-type': 'application/x-amz-json-1.0' })
        res.end(JSON.stringify(body))
      }
      try {
        const target = String(req.headers['x-amz-target'] ?? '')
        const operation = target.startsWith('AmazonSQS.') ? target.slice('AmazonSQS.'.length) : ''
        const body = JSON.parse((await readBody(req)) || '{}') as Record<string, unknown>
        const url = typeof body.QueueUrl === 'string' ? body.QueueUrl : ''
        requests.push(`${operation} ${url.slice(url.lastIndexOf('/') + 1)}`)
        const run = operations[operation]
        if (req.method !== 'POST' || !run) {
          throw new SqsError('UnknownOperationException', `unknown operation: ${target}`)
        }
        const left = failing.get(operation) ?? 0
        if (left > 0) {
          failing.set(operation, left - 1)
          throw new SqsError('InternalFailure', 'the stand-in was told to fail', 500)
        }
        answer(200, await run(body))
      } catch (err) {
        if (err instanceof SqsError) {
          answer(err.status, { __type: err.type, message: err.message })
        } else {
          answer(400, { __type: 'InvalidParameterValue', message: (err as Error).message })
        }
      }
    })()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  const named = (name: string): IQueue => {
    const queue = queues.get(name)
    if (!queue) throw new Error(`no such queue: ${name}`)
    return queue
  }

  return {
    endpoint,
    urlOf,
    requests,
    createQueue: (name, q = {}) => {
      queues.set(name, {
        name,
        visibilityMs: (q.visibilitySeconds ?? 30) * 1000,
        ...(q.maxReceiveCount !== undefined ? { maxReceiveCount: q.maxReceiveCount } : {}),
        ...(q.deadLetter ? { dlq: q.deadLetter } : {}),
        messages: [],
        waiters: [],
        duplicates: 0,
        sent: 0,
        received: 0,
        deleted: 0,
      })
      return urlOf(name)
    },
    bodies: (name) =>
      named(name)
        .messages.filter((m) => !m.gone)
        .map((m) => JSON.parse(m.body) as Record<string, unknown>),
    counts: (name) => countsOf(named(name)),
    stats: (name) => {
      const q = named(name)
      return { sent: q.sent, received: q.received, deleted: q.deleted }
    },
    purge: (name) => {
      const q = named(name)
      const n = q.messages.length
      for (const m of q.messages) m.gone = true
      q.messages = []
      return n
    },
    duplicateNext: (name, n = 1) => {
      named(name).duplicates += n
    },
    duplicateInFlight: (name, match) => {
      const q = named(name)
      const at = now()
      let n = 0
      for (const m of [...q.messages]) {
        if (m.gone || m.twin || m.visibleAt <= at || m.receives === 0) continue
        if (!match(JSON.parse(m.body) as Record<string, unknown>)) continue
        const twin: IMessage = { id: m.id, body: m.body, visibleAt: at, receives: m.receives }
        twin.twin = m
        m.twin = twin
        q.messages.push(twin)
        n += 1
      }
      if (n) wake(q)
      return n
    },
    failNext: (operation, n) => {
      failing.set(operation, n)
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const q of queues.values()) wake(q)
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
