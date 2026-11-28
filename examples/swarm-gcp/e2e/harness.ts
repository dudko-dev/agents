// The end-to-end harness, local only: the gateway and the worker as real Node processes
// (`node src/main.ts gateway | worker`, what the image runs), the Firestore EMULATOR
// (scripts/with-emulator.mjs starts it for the run; a project id of its own per stack keeps the
// stacks apart), a stand-in for Cloud Tasks that delivers over real HTTP
// (tests/helpers/tasks-fake.ts), the scripted OpenAI-compatible model of the agent package's
// tests (no provider, no key), the test MCP server of @dudko.dev/test-servers - and the SAME HTTP
// API as examples/swarm. Nothing here reaches Google Cloud.
//
// The tasks' target (WORKER_URL) is a small router in this process, in front of the worker
// processes: a test can kill a worker, pause one, start another and point the router at it - what
// Cloud Run does when an instance goes away and the next request lands on another.
import { spawn, type ChildProcess } from 'node:child_process'
import { createServer, type IncomingMessage, type Server } from 'node:http'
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
import { createFirestore, pathsOf, type Firestore, type IPaths } from '../src/firestore.ts'
import { readSse, type ISseEvent } from '../tests/helpers/sse.ts'
import {
  startTasksFake,
  type IFakeQueueConfig,
  type ITasksFake,
} from '../tests/helpers/tasks-fake.ts'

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
export const TASK_SECRET = 'e2e-task-secret-0123456789abcdef'

// Why the e2e cannot run here (no emulator), or false.
export const SKIP: string | false = process.env.FIRESTORE_EMULATOR_HOST
  ? false
  : (process.env.SWARM_GCP_NO_EMULATOR ??
    'no Firestore emulator: run through `pnpm nx run swarm-gcp:test:e2e`')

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
  base: string
  child: ChildProcess
  output: () => string
  // SIGKILL: a crash.
  kill: () => Promise<void>
  // SIGTERM: what Cloud Run sends before it takes an instance away.
  terminate: () => Promise<number | null>
  // SIGSTOP / SIGCONT: a process that stops answering, and wakes later.
  pause: () => void
  resume: () => void
}

export const startProcess = async (
  role: 'gateway' | 'worker',
  env: Record<string, string>,
): Promise<IProcess> => {
  const port = await freePort()
  const child = spawn(
    process.execPath,
    ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', 'src/main.ts', role],
    {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...env, PORT: String(port) },
    },
  )
  let out = ''
  const onData = (b: Buffer): void => {
    out += b.toString()
    if (process.env.E2E_VERBOSE) process.stderr.write(b)
  }
  child.stdout!.on('data', onData)
  child.stderr!.on('data', onData)
  const base = `http://127.0.0.1:${port}`
  let exited = false
  child.once('exit', () => {
    exited = true
  })
  await until(
    `the ${role} answers`,
    async () => {
      if (exited) throw new Error(`the ${role} exited:\n${out}`)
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

// WORKER_URL: forwards a task's request to the worker the test points it at.
interface IRouter {
  url: string
  to: (worker: IProcess | undefined) => void
  close: () => Promise<void>
}

const readAll = async (req: IncomingMessage): Promise<Buffer> => {
  const chunks: Buffer[] = []
  for await (const c of req) chunks.push(c as Buffer)
  return Buffer.concat(chunks)
}

const startRouter = async (): Promise<IRouter> => {
  let target: IProcess | undefined
  const server: Server = createServer((req, res) => {
    void (async () => {
      const body = await readAll(req)
      const to = target
      if (!to) {
        // No instance: what a client of a service with none gets.
        res.writeHead(503)
        res.end()
        return
      }
      const ac = new AbortController()
      res.once('close', () => {
        if (!res.writableFinished) ac.abort()
      })
      const headers = new Headers()
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === 'string' && !['host', 'connection', 'content-length'].includes(k)) {
          headers.set(k, v)
        }
      }
      const upstream = await fetch(`${to.base}${req.url}`, {
        method: req.method,
        headers,
        body: new Uint8Array(body),
        signal: ac.signal,
      })
      res.writeHead(upstream.status, { 'content-type': 'application/json' })
      res.end(Buffer.from(await upstream.arrayBuffer()))
    })().catch(() => {
      // The worker died with the request in flight: the connection breaks, as it would.
      res.destroy()
    })
  })
  server.requestTimeout = 0
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    to: (worker) => {
      target = worker
    },
    close: async () => {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

export interface IStack {
  // The gateway's base URL.
  base: string
  model: ILocalOpenAI
  mcp: ILocalMcpServer
  tasks: ITasksFake
  gateway: IProcess
  // The worker the tasks go to now.
  worker: IProcess
  vars: Record<string, string>
  // The stack's Firestore (the emulator), for a look at what is stored.
  db: Firestore
  paths: IPaths
  // Another worker process on the same deployment (tasks do not go to it until `route`).
  startWorker: (vars?: Record<string, string>) => Promise<IProcess>
  // Point the tasks at a worker (undefined: at none).
  route: (worker: IProcess | undefined) => void
  // Kill the worker (as a crash) and start a new one in its place.
  restartWorker: () => Promise<void>
  stop: () => Promise<void>
}

export const startStack = async (
  script: Script,
  vars: Record<string, string> = {},
  mcpOptions: ILocalMcpServerOptions = {},
  queues: Record<string, IFakeQueueConfig> = {},
): Promise<IStack> => {
  const model = await startLocalOpenAI(script)
  const mcp = await startLocalMcpServer(mcpOptions)
  const project = `demo-${crypto.randomUUID().slice(0, 18)}`
  const tasks = await startTasksFake({
    project,
    location: 'europe-west1',
    queues: {
      'swarm-turns': { minBackoffMs: 200, maxBackoffMs: 2000, ...queues['swarm-turns'] },
      'swarm-control': { minBackoffMs: 200, maxBackoffMs: 2000, ...queues['swarm-control'] },
    },
  })
  const router = await startRouter()
  const all: Record<string, string> = {
    SWARM_LOCAL: 'true',
    METADATA_SERVER_DETECTION: 'none',
    GOOGLE_CLOUD_PROJECT: project,
    CLOUD_TASKS_LOCATION: 'europe-west1',
    CLOUD_TASKS_ENDPOINT: tasks.endpoint,
    WORKER_URL: router.url,
    WORKER_AUTH: 'local-secret',
    WORKER_LOCAL_SECRET: TASK_SECRET,
    LOG_LEVEL: 'warn',
    GATEWAY_AUTH: 'bearer',
    GATEWAY_TOKENS: TOKEN,
    GATEWAY_HOST: '127.0.0.1',
    WORKER_HOST: '127.0.0.1',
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
    EVENT_FLUSH_MS: '50',
    WORKER_SHUTDOWN_GRACE_MS: '5000',
    ...vars,
  }
  const processes: IProcess[] = []
  const start = async (role: 'gateway' | 'worker', extra: Record<string, string> = {}) => {
    const p = await startProcess(role, { ...all, ...extra })
    processes.push(p)
    return p
  }
  const gateway = await start('gateway')
  let worker = await start('worker')
  router.to(worker)
  const db = createFirestore({ projectId: project })
  const stack: IStack = {
    base: gateway.base,
    model,
    mcp,
    tasks,
    gateway,
    get worker() {
      return worker
    },
    vars: all,
    db,
    paths: pathsOf({ db }),
    startWorker: (extra) => start('worker', extra),
    route: (w) => {
      if (w) worker = w
      router.to(w)
    },
    restartWorker: async () => {
      router.to(undefined)
      await worker.kill()
      worker = await start('worker')
      router.to(worker)
    },
    stop: async () => {
      await tasks.close()
      await Promise.all(processes.map((p) => p.kill()))
      await router.close()
      await db.terminate().catch(() => {})
      await model.close()
      await mcp.close()
    },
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
