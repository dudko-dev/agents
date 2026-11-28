// The end-to-end harness, local only: the gateway and the worker as real Node processes
// (`node src/main.ts gateway | worker`, what the image runs - the worker in its container form: it
// polls), DynamoDB LOCAL (scripts/with-dynamodb.mjs starts it for the run; a table of its own per
// stack keeps the stacks apart), a stand-in for SQS that the processes reach over real HTTP with
// the SDK's own client (tests/helpers/sqs-fake.ts), the scripted OpenAI-compatible model of the
// agent package's tests (no provider, no key), the test MCP server of @dudko.dev/test-servers -
// and the SAME HTTP API as examples/swarm. Nothing here reaches AWS.
//
// The workers of a stack all poll the same two queues, as a service's tasks do: a test can kill a
// worker, pause one or start another, and the queue hands the message to whoever is left - what
// ECS and SQS do when a task goes away.
import { spawn, type ChildProcess } from 'node:child_process'
import { createServer as createNetServer, type AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import {
  startLocalMcpServer,
  type ILocalMcpServer,
  type ILocalMcpServerOptions,
} from '@dudko.dev/test-servers'
import {
  startLocalOpenAI,
  systemOf,
  toolNames,
  toolResults,
  userOf,
  type IChatRequest,
  type ILocalOpenAI,
  type Script,
} from '../../../packages/agent/tests/helpers/openai-server.ts'
import { createDynamo, pathsOf, type IDb, type IPaths } from '../src/dynamo.ts'
import { createSqsClient, createSqsQueue, type ITaskQueue } from '../src/queue.ts'
import { readSse, type ISseEvent } from '../tests/helpers/sse.ts'
import { startSqsFake, type IQueueOptions, type ISqsFake } from '../tests/helpers/sqs-fake.ts'
import { createTable } from '../tests/helpers/store.ts'

export {
  readSse,
  systemOf,
  toolNames,
  toolResults,
  userOf,
  type IChatRequest,
  type ILocalOpenAI,
  type ISseEvent,
  type Script,
}

export const ROOT = fileURLToPath(new URL('..', import.meta.url))
export const TOKEN = 'e2e-test-token-0123456789abcdef'
export const TURNS = 'swarm-turns'
export const CONTROL = 'swarm-control'

// Why the e2e cannot run here (no DynamoDB Local), or false.
export const SKIP: string | false = process.env.DYNAMODB_ENDPOINT
  ? false
  : (process.env.SWARM_AWS_NO_DYNAMODB ??
    'no DynamoDB Local: run through `pnpm nx run swarm-aws:test:e2e`')

export const stageOf = (req: IChatRequest): string => {
  const system = systemOf(req)
  if (system.includes('You are the Planner')) return 'planner'
  if (system.includes('You are the Replanner')) return 'replanner'
  if (system.includes('You are the Synthesizer')) return 'synthesizer'
  return 'executor'
}

export const stepOf = (req: IChatRequest): string =>
  /CURRENT STEP to execute \(id=([^)]+)\)/.exec(userOf(req))?.[1] ?? '?'

export const planJson = (ids: string[]): string =>
  JSON.stringify({
    thought: 'Step by step.',
    steps: ids.map((id) => ({
      id,
      description: `Step ${id}`,
      expectedOutcome: `${id} done`,
      suggestedTools: [],
    })),
  })

// The executor's rounds of a step: the i-th answer once i rounds are done.
export const roundOf = (req: IChatRequest): number =>
  req.messages.filter((m) => m.role === 'assistant').length

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const s = createNetServer()
    s.on('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as AddressInfo).port
      s.close(() => resolve(port))
    })
  })

export const until = async <T>(
  what: string,
  fn: () => Promise<T | undefined | false> | T | undefined | false,
  timeoutMs = 60_000,
  everyMs = 100,
): Promise<T> => {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const v = await fn()
    if (v !== undefined && v !== false) {
      return v
    }
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}`)
    }
    await new Promise((r) => setTimeout(r, everyMs))
  }
}

export interface IProcess {
  role: 'gateway' | 'worker'
  // The gateway's base URL (a worker has none: it listens on nothing).
  base: string
  child: ChildProcess
  output: () => string
  // SIGKILL: a crash.
  kill: () => Promise<void>
  // SIGTERM: what ECS sends before it takes a task away.
  terminate: () => Promise<number | null>
  // SIGSTOP / SIGCONT: a process that stops answering, and wakes later.
  pause: () => void
  resume: () => void
}

export const startProcess = async (
  role: 'gateway' | 'worker',
  env: Record<string, string>,
): Promise<IProcess> => {
  const port = role === 'gateway' ? await freePort() : 0
  const child = spawn(
    process.execPath,
    ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', 'src/main.ts', role],
    {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        ...env,
        ...(role === 'gateway' ? { PORT: String(port) } : { LOG_LEVEL: 'info' }),
      },
    },
  )
  let out = ''
  const onData = (b: Buffer): void => {
    out += b.toString()
    if (process.env.E2E_VERBOSE) process.stderr.write(b)
  }
  child.stdout!.on('data', onData)
  child.stderr!.on('data', onData)
  const base = role === 'gateway' ? `http://127.0.0.1:${port}` : ''
  let exited = false
  child.once('exit', () => {
    exited = true
  })
  await until(
    `the ${role} is up`,
    async () => {
      if (exited) throw new Error(`the ${role} exited:\n${out}`)
      // The worker has no port to ask: it says when it polls.
      if (role === 'worker') return out.includes('worker polling')
      const res = await fetch(`${base}/healthz`).catch(() => undefined)
      return res?.status === 200
    },
    30_000,
    50,
  )
  const gone = (): Promise<number | null> =>
    new Promise((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve(child.exitCode)
      child.once('exit', (code) => resolve(code))
    })
  return {
    role,
    base,
    child,
    output: () => out,
    kill: async () => {
      const done = gone()
      child.kill('SIGKILL')
      await done
    },
    terminate: async () => {
      const done = gone()
      child.kill('SIGTERM')
      return done
    },
    pause: () => void child.kill('SIGSTOP'),
    resume: () => void child.kill('SIGCONT'),
  }
}

export interface IStack {
  // The gateway's base URL.
  base: string
  model: ILocalOpenAI
  mcp: ILocalMcpServer
  sqs: ISqsFake
  // A client of the stack's queues (to send what EventBridge would: the sweep).
  queue: ITaskQueue
  gateway: IProcess
  // The worker that was started last (the only one, unless a test started more).
  worker: IProcess
  vars: Record<string, string>
  // The stack's table (DynamoDB Local), for a look at what is stored.
  db: IDb
  paths: IPaths
  // Another worker process on the same deployment: it polls the same queues.
  startWorker: (vars?: Record<string, string>) => Promise<IProcess>
  // Kill the worker (as a crash) and start a new one in its place.
  restartWorker: () => Promise<void>
  // What the sweep's schedule sends every minute: one sweep, now.
  sweep: () => Promise<void>
  stop: () => Promise<void>
}

export const startStack = async (
  script: Script,
  vars: Record<string, string> = {},
  mcpOptions: ILocalMcpServerOptions = {},
  queues: Partial<Record<typeof TURNS | typeof CONTROL, IQueueOptions>> = {},
): Promise<IStack> => {
  const model = await startLocalOpenAI(script)
  const mcp = await startLocalMcpServer(mcpOptions)
  const sqs = await startSqsFake()
  const urls = {} as Record<'turns' | 'control', string>
  for (const [key, name] of [
    ['turns', TURNS],
    ['control', CONTROL],
  ] as const) {
    sqs.createQueue(`${name}-dlq`)
    urls[key] = sqs.createQueue(name, {
      visibilitySeconds: 30,
      maxReceiveCount: 20,
      deadLetter: `${name}-dlq`,
      ...queues[name],
    })
  }
  const db = createDynamo({
    region: 'us-east-1',
    table: `e2e-${crypto.randomUUID()}`,
    endpoint: process.env.DYNAMODB_ENDPOINT!,
  })
  await createTable(db.client, db.table)
  const client = createSqsClient({ region: 'us-east-1', endpoint: sqs.endpoint })
  const queue = createSqsQueue({ client, urls })
  const all: Record<string, string> = {
    SWARM_LOCAL: 'true',
    AWS_REGION: 'us-east-1',
    AWS_EC2_METADATA_DISABLED: 'true',
    DYNAMODB_ENDPOINT: process.env.DYNAMODB_ENDPOINT!,
    DYNAMODB_TABLE: db.table,
    SQS_ENDPOINT: sqs.endpoint,
    SQS_QUEUE_TURNS_URL: urls.turns,
    SQS_QUEUE_CONTROL_URL: urls.control,
    WORKER_RUNTIME: 'container',
    LOG_LEVEL: 'warn',
    GATEWAY_AUTH: 'bearer',
    GATEWAY_TOKENS: TOKEN,
    GATEWAY_HOST: '127.0.0.1',
    AGENT_PROVIDER_TYPE: 'openai-compatible',
    AGENT_BASE_URL: model.baseURL,
    AGENT_API_KEY: 'not-a-real-key',
    AGENT_MODEL: 'scripted',
    AGENT_MAX_ITERATIONS: '6',
    AGENT_MAX_STEPS_PER_TASK: '4',
    AGENT_LOG_LEVEL: 'none',
    AGENT_COMPACTION: 'off',
    MCP_SERVERS: JSON.stringify({ docs: { url: mcp.url } }),
    SESSION_IDLE_TIMEOUT_MS: '0',
    SESSION_CREATE_PER_MINUTE: '0',
    TURN_MAX_ATTEMPTS: '4',
    LEASE_TTL_MS: '3000',
    SSE_KEEPALIVE_MS: '1000',
    SSE_POLL_MS: '100',
    SSE_POLL_IDLE_MS: '200',
    EVENT_FLUSH_MS: '50',
    // A long poll of a second, a message kept for three (extended while it is worked on): a
    // worker that dies leaves its message hidden for at most that long.
    SQS_WAIT_SECONDS: '1',
    SQS_VISIBILITY_SECONDS: '3',
    WORKER_RETRY_BASE_MS: '300',
    WORKER_SHUTDOWN_GRACE_MS: '5000',
    ...vars,
  }
  const processes: IProcess[] = []
  const start = async (role: 'gateway' | 'worker', extra: Record<string, string> = {}) => {
    const p = await startProcess(role, { ...all, ...extra })
    processes.push(p)
    return p
  }
  const close = async (): Promise<void> => {
    await Promise.all(processes.map((p) => p.kill()))
    client.destroy()
    db.client.destroy()
    await sqs.close()
    await model.close()
    await mcp.close()
  }
  let gateway: IProcess
  let worker: IProcess
  try {
    gateway = await start('gateway')
    worker = await start('worker')
  } catch (err) {
    // Nothing is left behind by a stack that could not start.
    await close()
    throw err
  }
  const stack: IStack = {
    base: gateway.base,
    model,
    mcp,
    sqs,
    queue,
    gateway,
    get worker() {
      return worker
    },
    vars: all,
    db,
    paths: pathsOf(db),
    startWorker: async (extra) => {
      worker = await start('worker', extra)
      return worker
    },
    restartWorker: async () => {
      await worker.kill()
      worker = await start('worker')
    },
    sweep: () => queue.send({ queue: 'control', name: 'sweep', task: 'sweep', body: {} }),
    stop: close,
  }
  return stack
}

export const api = (stack: { base: string }) => {
  const headers = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }
  const post = async (path: string, body?: unknown) => {
    const res = await fetch(`${stack.base}${path}`, {
      method: 'POST',
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
    return { status: res.status, body: (await res.json()) as Record<string, unknown> }
  }
  const get = async (path: string) => {
    const res = await fetch(`${stack.base}${path}`, { headers })
    return { status: res.status, body: (await res.json()) as Record<string, unknown> }
  }
  return {
    headers: { authorization: `Bearer ${TOKEN}` },
    post,
    get,
    // The session's state until `ok` says so.
    state: (sessionId: string, ok: (s: ISessionState) => boolean, timeoutMs = 60_000) =>
      until(
        `session ${sessionId}`,
        async () => {
          const r = await get(`/sessions/${sessionId}`)
          return r.status === 200 && ok(r.body as unknown as ISessionState)
            ? (r.body as unknown as ISessionState)
            : undefined
        },
        timeoutMs,
        200,
      ),
  }
}

export interface ISessionState {
  status: string
  turn: number
  parked?: {
    turn: number
    runId: string
    requests: { requestId: string; kind: string; subagent?: unknown }[]
    answered: string[]
    waiting?: { itemId: string; workflowId: string; requests: { requestId: string }[] }[]
  }
  history: { role: string; content: string }[]
  turns: { turn: number; status: string; text?: string; error?: string; attempt?: number }[]
}

// A stream read until `stop`: a 503 (the gateway's cap on open streams, while it is still letting
// go of a stream the client just left) is tried again.
export const readStream = async (
  url: string,
  headers: Record<string, string>,
  stop: (seen: ISseEvent[]) => boolean,
  timeoutMs = 60_000,
): Promise<{ status: number; events: ISseEvent[] }> => {
  for (let i = 0; ; i++) {
    const got = await readSse(url, headers, stop, timeoutMs)
    if (got.status !== 503 || i >= 50) return got
    await new Promise((r) => setTimeout(r, 200))
  }
}
