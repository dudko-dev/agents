// The executor's HTTP API over in-memory ports: the catalog and the runs' objects over node:sqlite,
// the attempts run in-process by `runAttempt` with a fake step and a given visit runner (or not run
// at all). What the Worker wires to Durable Objects and Workflows (index.ts), the tests wire here.
import type { PipelineNode, PipelineNodeInput } from '@dudko.dev/agent/pipeline-engine'
import { createApiHandler, type IApiDeps } from '../../src/api.ts'
import { runAttempt, type IRunPort, type VisitResult } from '../../src/attempt.ts'
import { CatalogCore } from '../../src/catalog.ts'
import { executorConfig } from '../../src/config.ts'
import { RunHost } from '../../src/host.ts'
import { engineIssues, runProblemFor } from '../../src/runtime.ts'
import { secretStoreOf } from '../../src/secrets.ts'
import { NATIVE_TOOL_NAMES } from '../../src/tools.ts'
import { fakeStep, type IFakeStep } from './fake-step.ts'
import { TriggersCore } from '../../src/triggers.ts'
import { hookTokenOf } from '../../src/hooks.ts'
import { memoryStorage } from './sqlite.ts'
import { silentLogger, type ILogger } from 'swarm-shared'

export const TOKEN = 'api-test-token-0123456789abcdef'
export const ORIGIN = 'http://localhost:5175'

export type VisitScript = (
  node: PipelineNode,
  input: PipelineNodeInput,
) => Promise<VisitResult> | VisitResult

export interface ITestApi {
  fetch: (
    path: string,
    init?: RequestInit & { token?: string | null; origin?: string },
  ) => Promise<Response>
  json: (
    path: string,
    init?: Omit<RequestInit, 'body'> & { token?: string | null; origin?: string; body?: unknown },
  ) => Promise<{ status: number; body: Record<string, any> }>
  runs: Map<string, RunHost>
  started: string[]
  attempts: Promise<unknown>[]
  catalog: CatalogCore
  logs: string[]
  triggers: TriggersCore
  // Each attempt's fake step, by `runId#attempt` (send events, expire waits).
  steps: Map<string, IFakeStep>
  // The events woken (`runId#attempt node.visit`).
  woken: string[]
  deps: IApiDeps
}

export const testApi = (
  o: {
    env?: Record<string, string | undefined>
    visit?: VisitScript
    mcpServers?: string[]
    // Make a start of the attempt's Workflow throw (`runId#attempt` -> true), or the run index.
    failStart?: (runId: string, attempt: number) => boolean
    failIndex?: () => boolean
    // Make putting a run's file throw.
    failPutFile?: () => boolean
    // The executor's secrets (`PIPELINE_SECRET_<NAME>` values), for the store and run checks.
    secrets?: Record<string, string>
    // The clock of the run objects and the triggers (default: Date.now).
    now?: () => number
    // Make waking a human step throw.
    failWake?: () => boolean
  } = {},
): ITestApi => {
  const catalog = new CatalogCore(memoryStorage())
  const triggers = new TriggersCore(memoryStorage(), o.now)
  const steps = new Map<string, IFakeStep>()
  const woken: string[] = []
  const runs = new Map<string, RunHost>()
  const started: string[] = []
  const attempts: Promise<unknown>[] = []
  const logs: string[] = []
  const log: ILogger = {
    ...silentLogger,
    info: (m, f) => logs.push(`${m} ${JSON.stringify(f ?? {})}`),
    error: (m, f) => logs.push(`ERROR ${m} ${JSON.stringify(f ?? {})}`),
    warn: (m, f) => logs.push(`WARN ${m} ${JSON.stringify(f ?? {})}`),
  }
  const hostOf = (runId: string): RunHost => {
    let h = runs.get(runId)
    if (!h) {
      h = new RunHost({
        storage: memoryStorage(),
        ...(o.now ? { now: o.now } : {}),
        indexRun: async (r) => catalog.indexRun(r),
        waitUntil: (p) => void p,
        keepAliveMs: () => 200,
      })
      runs.set(runId, h)
    }
    return h
  }
  const env = { OPERATOR_TOKENS: TOKEN, CORS_ORIGINS: ORIGIN, ...o.env }
  let n = 0
  const servers = o.mcpServers ?? ['docs']
  const deps: IApiDeps = {
    config: () => executorConfig(env),
    catalog: {
      save: async (d) => catalog.save(d),
      list: async () => catalog.list(),
      pipeline: async (name) => catalog.pipeline(name),
      latestVersion: async (name) => catalog.latestVersion(name),
      version: async (name, v) => catalog.version(name, v),
      indexRun: async (r) => {
        if (o.failIndex?.()) throw new Error('catalog unavailable')
        catalog.indexRun(r)
      },
      runs: async (q) => catalog.runs(q),
    },
    run: (runId) => {
      const h = hostOf(runId)
      return {
        create: (i) => h.create(i),
        view: () => h.view(),
        cancel: () => h.cancel(),
        retry: (node) => h.retry(node),
        startFailed: (attempt, error) => h.startFailed(attempt, error),
        humanAnswer: (nodeId, visit, answer) => h.humanAnswer(nodeId, visit, answer),
        waitingHuman: () => h.waitingHuman(),
        putFile: async (file) => {
          if (o.failPutFile?.()) throw new Error('storage failed: internal detail')
          return h.putFile(file)
        },
        stream: async (req) => h.fetch(req),
      }
    },
    startAttempt: async (runId, attempt) => {
      if (o.failStart?.(runId, attempt)) throw new Error('workflow create failed: internal detail')
      started.push(`${runId}#${attempt}`)
      const script = o.visit
      if (!script) return
      const host = hostOf(runId)
      const step = fakeStep()
      steps.set(`${runId}#${attempt}`, step)
      attempts.push(
        runAttempt({
          runId,
          attempt,
          port: host,
          step,
          nodeMaxAttempts: 1,
          nodeTimeoutMs: 60_000,
          runVisit: async (port: IRunPort, a, node, input) => {
            const begin = await port.visitBegin(
              a,
              node.id,
              input.visit,
              input.from.map((f) => f.nodeId),
            )
            if (begin.kind === 'done') return { status: 'done', ...begin.output }
            if (begin.kind !== 'run') return { status: 'stopped' }
            try {
              const r = await script(node, input)
              await port.visitEnd(a, node.id, input.visit, begin.token, r)
              return r
            } catch (err) {
              await port.visitEnd(a, node.id, input.visit, begin.token, {
                status: 'error',
                error: (err as Error).message,
              })
              throw err
            }
          },
        }),
      )
    },
    resolvers: () => ({
      toolNames: [...NATIVE_TOOL_NAMES],
      mcpServerNames: servers,
      tools: (name) =>
        NATIVE_TOOL_NAMES.includes(name) || servers.some((s) => name.startsWith(`${s}__`)),
      mcpServers: servers,
      skills: [],
      models: () => true,
      secrets: Object.keys(o.secrets ?? {}).sort(),
    }),
    engineIssues,
    runProblem: runProblemFor(
      secretStoreOf({
        ...Object.fromEntries(
          Object.entries(o.secrets ?? {}).map(([k, v]) => [`PIPELINE_SECRET_${k}`, v]),
        ),
        // Each test secret may go to every test server.
        PIPELINE_SECRETS_SCOPE: JSON.stringify(
          Object.fromEntries(Object.keys(o.secrets ?? {}).map((k) => [k, servers])),
        ),
      }),
      Object.fromEntries(servers.map((s) => [s, `https://${s}.example/mcp`])),
    ),
    newRunId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
    log,
    triggers: {
      create: async (init, limits) => triggers.create(init, limits),
      list: async () => triggers.list(),
      get: async (name) => triggers.get(name),
      remove: async (name) => triggers.remove(name),
      setPaused: async (name, paused) => triggers.setPaused(name, paused),
      hookTake: async (name, perMinute) => triggers.hookTake(name, perMinute),
      recordFire: async (name, fire) => triggers.recordFire(name, fire),
    },
    hookToken: (name) => hookTokenOf(env, name),
    wakeHuman: async (runId, attempt, nodeId, visit) => {
      if (o.failWake?.()) throw new Error('workflow unavailable')
      woken.push(`${runId}#${attempt} ${nodeId}.${visit}`)
      steps.get(`${runId}#${attempt}`)?.send(`human-${visit}-${nodeId}`, { woken: true })
    },
  }
  const handler = createApiHandler(deps)
  const fetchOf: ITestApi['fetch'] = (path, init = {}) => {
    const headers = new Headers(init.headers)
    if (init.token !== null) headers.set('authorization', `Bearer ${init.token ?? TOKEN}`)
    if (init.origin) headers.set('origin', init.origin)
    return handler.fetch(new Request(`http://executor.test${path}`, { ...init, headers }))
  }
  return {
    fetch: fetchOf,
    json: async (path, { body: value, ...init } = {}) => {
      const headers = new Headers(init.headers)
      let body: BodyInit | undefined
      if (value !== undefined) {
        headers.set('content-type', 'application/json')
        body = JSON.stringify(value)
      }
      const res = await fetchOf(path, { ...init, headers, ...(body !== undefined ? { body } : {}) })
      const text = await res.text()
      return { status: res.status, body: text ? JSON.parse(text) : {} }
    },
    runs,
    started,
    attempts,
    catalog,
    logs,
    triggers,
    steps,
    woken,
    deps,
  }
}
