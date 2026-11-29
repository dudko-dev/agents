// The Lambda functions as they are BUILT (dist/lambda: what Terraform uploads), invoked in this
// process the way Lambda invokes them: the gateway through its streaming handler with a Function
// URL's event, the worker with an SQS event source mapping's batch - against DynamoDB Local, the
// SQS stand-in and the scripted model. One turn, end to end, through both entries.
//
// The bundles import their dependencies from node_modules (as they will from the package's own):
// here the workspace's. Needs `build` (nx runs it before `test`); skipped, saying so, without it.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { PassThrough, type Writable } from 'node:stream'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { Context, SQSBatchResponse, SQSEvent, SQSRecord } from 'aws-lambda'
import { DeleteMessageCommand, ReceiveMessageCommand } from '@aws-sdk/client-sqs'
import { createSqsClient, type SQSClient } from '../src/queue.ts'
import {
  startLocalOpenAI,
  systemOf,
  type ILocalOpenAI,
} from '../../../packages/agent/tests/helpers/openai-server.ts'
import { startSqsFake, type ISqsFake } from './helpers/sqs-fake.ts'
import { closeStores, newStore, SKIP as NO_DYNAMODB } from './helpers/store.ts'
import { until } from './helpers/time.ts'
import { URL_TIMER_TEST_SEAM } from '../src/lambda-url.ts'

const DIST = fileURLToPath(new URL('../dist/lambda/', import.meta.url))
const SKIP: string | false =
  NO_DYNAMODB ||
  (existsSync(`${DIST}worker.mjs`)
    ? false
    : 'dist/lambda is not built: run `pnpm nx build swarm-aws` first')

const TOKEN = 'a-test-token-0123456789abcdef'
let llm: ILocalOpenAI
let fake: ISqsFake
let sqs: SQSClient
let urls: { turns: string; control: string }

type UrlHandler = (event: unknown, stream: Writable, context: unknown) => Promise<void>
type SqsHandler = (event: SQSEvent, context: Context) => Promise<SQSBatchResponse>
let gateway: UrlHandler
let worker: SqsHandler
const preludes: { statusCode: number; headers: Record<string, string> }[] = []
// The timers the gateway function set to end its streams (the seam of lambda-url.ts): the test
// fires them, no clock does.
interface ITestTimer {
  ms: number
  fire: () => void
  cleared: boolean
}
const timers: ITestTimer[] = []

before(async () => {
  if (SKIP) return
  llm = await startLocalOpenAI((req) => {
    const s = systemOf(req)
    if (s.includes('You are the Planner')) {
      return {
        text: JSON.stringify({
          thought: 't',
          steps: [{ id: 'a', description: 'a', expectedOutcome: 'a', suggestedTools: [] }],
        }),
      }
    }
    if (s.includes('You are the Replanner'))
      return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
    if (s.includes('You are the Synthesizer')) return { text: 'final: from a Lambda function' }
    return { text: 'done' }
  })
  fake = await startSqsFake()
  urls = {
    turns: fake.createQueue('swarm-turns', { visibilitySeconds: 930 }),
    control: fake.createQueue('swarm-control', { visibilitySeconds: 330 }),
  }
  sqs = createSqsClient({ region: 'us-east-1', endpoint: fake.endpoint })
  const { db } = await newStore()
  // A function's configuration: its variables (a local try's here - SWARM_LOCAL would be refused
  // in a real function, whose runtime sets AWS_LAMBDA_FUNCTION_NAME).
  Object.assign(process.env, {
    SWARM_LOCAL: 'true',
    AWS_REGION: 'us-east-1',
    DYNAMODB_ENDPOINT: process.env.DYNAMODB_ENDPOINT,
    DYNAMODB_TABLE: db.table,
    SQS_ENDPOINT: fake.endpoint,
    SQS_QUEUE_TURNS_URL: urls.turns,
    SQS_QUEUE_CONTROL_URL: urls.control,
    WORKER_RUNTIME: 'lambda',
    GATEWAY_TOKENS: TOKEN,
    LOG_LEVEL: 'error',
    AGENT_PROVIDER_TYPE: 'openai-compatible',
    AGENT_BASE_URL: llm.baseURL,
    AGENT_API_KEY: 'not-a-real-key',
    AGENT_MODEL: 'scripted',
    AGENT_LOG_LEVEL: 'none',
    AGENT_COMPACTION: 'off',
    LEASE_TTL_MS: '15000',
    EVENT_FLUSH_MS: '20',
    SSE_POLL_MS: '50',
    SSE_POLL_IDLE_MS: '50',
    SSE_KEEPALIVE_MS: '1000',
    SESSION_IDLE_TIMEOUT_MS: '0',
  })
  ;(globalThis as Record<symbol, unknown>)[URL_TIMER_TEST_SEAM] = (
    fire: () => void,
    ms: number,
  ) => {
    const timer: ITestTimer = { ms, fire, cleared: false }
    timers.push(timer)
    return () => {
      timer.cleared = true
    }
  }
  // What the Node.js runtime gives a streaming function.
  ;(globalThis as Record<string, unknown>).awslambda = {
    streamifyResponse: (fn: UrlHandler) => fn,
    HttpResponseStream: {
      from: (
        stream: Writable,
        prelude: { statusCode: number; headers: Record<string, string> },
      ) => {
        preludes.push(prelude)
        return stream
      },
    },
  }
  gateway = ((await import(`${DIST}gateway.mjs`)) as { handler: UrlHandler }).handler
  worker = ((await import(`${DIST}worker.mjs`)) as { handler: SqsHandler }).handler
})

after(async () => {
  delete (globalThis as Record<symbol, unknown>)[URL_TIMER_TEST_SEAM]
  sqs?.destroy()
  await fake?.close()
  await llm?.close()
  await closeStores()
})

const context = (remainingMs: number) => ({ getRemainingTimeInMillis: () => remainingMs })

// One request through the gateway function: its status, and its body as text.
const call = async (
  method: string,
  path: string,
  o: { body?: unknown; token?: string | null; remainingMs?: number } = {},
): Promise<{ status: number; headers: Record<string, string>; text: string }> => {
  const [rawPath, rawQueryString] = path.split('?')
  const out = new PassThrough()
  let text = ''
  out.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')))
  const at = preludes.length
  await gateway(
    {
      rawPath,
      rawQueryString: rawQueryString ?? '',
      headers: {
        ...(o.token === null ? {} : { authorization: `Bearer ${o.token ?? TOKEN}` }),
        ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}),
      requestContext: { domainName: 'x.lambda-url.us-east-1.on.aws', http: { method } },
    },
    out,
    context(o.remainingMs ?? 60_000),
  )
  const prelude = preludes[at]!
  return { status: prelude.statusCode, headers: prelude.headers, text }
}

// An event stream through the gateway function, left open: what it wrote so far, and the timer
// its invocation set to end it.
const openStream = async (path: string, remainingMs: number) => {
  const [rawPath, rawQueryString] = path.split('?')
  const out = new PassThrough()
  let text = ''
  let ended = false
  out.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')))
  const at = preludes.length
  const set = timers.length
  const done = gateway(
    {
      rawPath,
      rawQueryString: rawQueryString ?? '',
      headers: { authorization: `Bearer ${TOKEN}` },
      requestContext: { domainName: 'x.lambda-url.us-east-1.on.aws', http: { method: 'GET' } },
    },
    out,
    context(remainingMs),
  ).then(() => {
    ended = true
    return preludes[at]!
  })
  const timer = await until('the invocation set its timer', () => timers[set])
  return { text: () => text, ended: () => ended, timer, done }
}

const idsOf = (text: string): string[] => [...text.matchAll(/^id: (.*)$/gm)].map((m) => m[1]!)

// What the event source mapping does: receive, invoke, delete what was not reported.
const pump = async (queue: 'turns' | 'control', remainingMs = 60_000): Promise<number> => {
  const out = await sqs.send(
    new ReceiveMessageCommand({
      QueueUrl: urls[queue],
      MaxNumberOfMessages: queue === 'turns' ? 1 : 10,
      MessageSystemAttributeNames: ['ApproximateReceiveCount'],
    }),
  )
  const messages = out.Messages ?? []
  if (!messages.length) return 0
  const event: SQSEvent = {
    Records: messages.map(
      (m) =>
        ({
          messageId: m.MessageId!,
          receiptHandle: m.ReceiptHandle!,
          body: m.Body!,
          attributes: { ApproximateReceiveCount: m.Attributes!.ApproximateReceiveCount! },
          eventSourceARN: `arn:aws:sqs:us-east-1:000000000000:swarm-${queue}`,
          eventSource: 'aws:sqs',
          awsRegion: 'us-east-1',
          md5OfBody: m.MD5OfBody!,
          messageAttributes: {},
        }) as unknown as SQSRecord,
    ),
  }
  const answer = await worker(event, context(remainingMs) as unknown as Context)
  const failed = new Set(answer.batchItemFailures.map((f) => f.itemIdentifier))
  for (const m of messages) {
    if (failed.has(m.MessageId!)) continue
    await sqs.send(
      new DeleteMessageCommand({ QueueUrl: urls[queue], ReceiptHandle: m.ReceiptHandle! }),
    )
  }
  return messages.length - failed.size
}

test(
  'the built functions: a session through the gateway function, its turn through the worker function, its events streamed back',
  { skip: SKIP },
  async () => {
    // No token: refused by the function before it reads anything.
    assert.equal((await call('GET', '/sessions/x', { token: null })).status, 401)
    assert.equal((await call('GET', '/healthz', { token: null })).status, 200)
    const created = await call('POST', '/sessions', { body: { message: 'hello from a URL' } })
    assert.equal(created.status, 201, created.text)
    const { sessionId } = JSON.parse(created.text) as { sessionId: string }
    // The transition's effect: one message on the turns queue, ids only.
    assert.deepEqual(fake.bodies('swarm-turns'), [{ sessionId, turn: 1, k: 0, task: 'turn' }])
    // The mapping hands it to the worker function: one invocation, one attempt.
    assert.equal(await pump('turns'), 1)
    assert.equal(fake.bodies('swarm-turns').length, 0, 'done: deleted')
    const state = JSON.parse((await call('GET', `/sessions/${sessionId}`)).text) as {
      status: string
      turns: { status: string; text: string }[]
    }
    assert.equal(state.status, 'idle')
    assert.deepEqual(
      state.turns.map((t) => [t.status, t.text]),
      [['completed', 'final: from a Lambda function']],
    )
    // The event stream, from a function: frames as they are, and the stream ENDED by the function
    // itself shortly before its time is up - an event stream never ends by itself. The timer that
    // ends it is the test's (the built function's seam, lambda-url.ts): it is set for the time
    // left less the margin, and the test fires it - never a clock.
    const first = await openStream(`/sessions/${sessionId}/events`, 65_000)
    const ids = await until("the turn's end is streamed", () => {
      const seen = idsOf(first.text())
      return seen.at(-1) === '1:2147483647:0' && seen
    })
    assert.equal(first.ended(), false, 'an event stream does not end by itself')
    assert.deepEqual(first.timer.ms, 60_000, 'set for the time left less the margin')
    first.timer.fire()
    const done = await first.done
    assert.equal(done.statusCode, 200)
    assert.match(done.headers['content-type'] ?? '', /text\/event-stream/)
    // The client does what a client does: it reconnects after the last frame it saw - and gets
    // the rest, nothing twice.
    const resumeAt = ids[2]!
    const second = await openStream(`/sessions/${sessionId}/events?after=${resumeAt}`, 65_000)
    const rest = await until('the rest is streamed', () => {
      const seen = idsOf(second.text())
      return seen.at(-1) === '1:2147483647:0' && seen
    })
    second.timer.fire()
    await second.done
    assert.deepEqual(rest, ids.slice(3), 'the frames after the one it saw, and only those')
    assert.equal(ids[0], '1:0:0', 'turn.started first')
    assert.ok(ids.length > 4)
    assert.equal(new Set(ids).size, ids.length, 'no frame twice across the reconnects')
  },
)

test(
  'the built worker function: what is not a task is dropped, a control message is done, a batch reports only its failures',
  { skip: SKIP },
  async () => {
    const { SendMessageCommand } = await import('@aws-sdk/client-sqs')
    for (const MessageBody of [
      '{nope',
      JSON.stringify({ task: 'timer', sessionId: 'nobody' }),
      JSON.stringify({ task: 'sweep' }),
    ]) {
      await sqs.send(new SendMessageCommand({ QueueUrl: urls.control, MessageBody }))
    }
    assert.ok((await pump('control')) >= 3, 'all three are done or dropped: none comes back')
    // (What is left is the first test's session's own: its watchdog's delayed timer.)
    assert.deepEqual(
      fake.bodies('swarm-control').filter((m) => m.task === 'sweep' || m.sessionId === 'nobody'),
      [],
    )
  },
)
