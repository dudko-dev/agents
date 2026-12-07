// The worker (src/worker.ts): Cloud Tasks' target. Its surface is five routes and nothing else;
// every one of them is refused - before its body is read, before anything touches Firestore -
// unless the request is a task's; and what it answers decides what Cloud Tasks does next (done,
// try again, later). With the real core against the scripted model, on the emulator.
//
// Every test runs on a clock it moves itself (helpers/time.ts), and the attempt's deadline timer
// is one the test fires: nothing here waits for, or races, real time. A slow model is a call the
// test holds at a gate.
import assert from 'node:assert/strict'
import { after, before, test, type TestContext } from 'node:test'
import { silentLogger, type ILogger } from 'swarm-shared'
import { agentSetupFromEnv } from '../src/agent-config.ts'
import { runtimeConfig } from '../src/config.ts'
import { ConfigError } from '../src/env.ts'
import { isPlatformError, PLATFORM_FAILURE, PlatformError } from '../src/firestore.ts'
import type { Swarm } from '../src/host.ts'
import type { IPhaseDoc } from '../src/session.ts'
import { runTurnPhase, type IStepDeps } from '../src/steps.ts'
import { eventsAfter, latestRunOfTurn } from '../src/store.ts'
import { createTaskVerifier } from '../src/task-auth.ts'
import { TASK_SECRET_HEADER } from '../src/tasks.ts'
import {
  createWorkerHandler,
  failureText,
  READY_MISCONFIGURED,
  type IWorkerDeps,
} from '../src/worker.ts'
import {
  startLocalOpenAI,
  systemOf,
  toolResults,
  userOf,
  type IChatRequest,
  type ILocalOpenAI,
  type IScriptedReply,
} from '../../../packages/agent/tests/helpers/openai-server.ts'
import { closeStores, message, OPTIONS, SKIP, testSwarm, type ITestSwarm } from './helpers/store.ts'
import { startGate, until, virtualTime, type IGate, type IVirtualTime } from './helpers/time.ts'

const it = (name: string, fn: (tc: TestContext) => Promise<void>) => test(name, { skip: SKIP }, fn)

const SECRET = 'a-local-secret-0123456789'
const TTL = 1000
const THIRD = Math.floor(TTL / 3)
let llm: ILocalOpenAI
// In front of the model: a call is "slow" for as long as the test holds it (helpers/time.ts).
let gate: IGate

interface ICase extends ITestSwarm {
  time: IVirtualTime
  // The deadline timers the workers of this test set (never fired by a clock).
  timers: { fire: () => void; ms: number; cleared: boolean }[]
}
let override: ((req: IChatRequest) => IScriptedReply | undefined) | undefined

const stageOf = (req: IChatRequest): string => {
  const s = systemOf(req)
  if (s.includes('You are the Planner')) return 'planner'
  if (s.includes('You are the Replanner')) return 'replanner'
  if (s.includes('You are the Synthesizer')) return 'synthesizer'
  return 'executor'
}

before(async () => {
  llm = await startLocalOpenAI((req) => {
    const o = override?.(req)
    if (o) return o
    const stage = stageOf(req)
    if (stage === 'planner') {
      return {
        text: JSON.stringify({
          thought: 't',
          steps: [{ id: 'a', description: 'a', expectedOutcome: 'a', suggestedTools: [] }],
        }),
      }
    }
    if (stage === 'replanner')
      return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
    if (stage === 'synthesizer') return { text: `final: ${userOf(req).slice(0, 20)}` }
    return { text: `results: ${toolResults(req).join(' | ')}` }
  })
  gate = await startGate(llm.baseURL)
})

after(async () => {
  await gate?.close()
  await llm?.close()
  await closeStores()
})

const stepsOf = (t: ICase, env: Record<string, string> = {}): IStepDeps => {
  const vars = {
    AGENT_PROVIDER_TYPE: 'openai-compatible',
    AGENT_BASE_URL: gate.baseURL,
    AGENT_API_KEY: 'not-a-real-key',
    AGENT_MODEL: 'scripted',
    AGENT_LOG_LEVEL: 'none',
    AGENT_COMPACTION: 'off',
    AGENT_LLM_MAX_RETRIES: '0',
    LEASE_TTL_MS: String(TTL),
    EVENT_FLUSH_MS: '10',
    ...env,
  }
  return {
    port: (sessionId) => t.time.tracked(t.swarm.port(sessionId)),
    setup: agentSetupFromEnv(vars),
    runtime: runtimeConfig(vars),
    clock: () => t.time.clock.now,
    sleep: t.time.sleep,
  }
}

const workerOf = (t: ICase, over: Partial<IWorkerDeps> = {}) => {
  const steps = stepsOf(t)
  return createWorkerHandler({
    swarm: t.swarm,
    verify: createTaskVerifier({ mode: 'local-secret', secret: SECRET }),
    steps: () => steps,
    log: silentLogger,
    now: () => t.time.clock.now,
    setTimer: (fire, ms) => {
      const timer = { fire, ms, cleared: false }
      t.timers.push(timer)
      return () => {
        timer.cleared = true
      }
    },
    ...over,
  })
}

const post = (
  worker: { fetch: (r: Request) => Promise<Response> },
  path: string,
  body: unknown,
  o: { secret?: string | null; method?: string } = {},
): Promise<Response> =>
  worker.fetch(
    new Request(`http://worker${path}`, {
      method: o.method ?? 'POST',
      headers: {
        'content-type': 'application/json',
        ...(o.secret === null ? {} : { [TASK_SECRET_HEADER]: o.secret ?? SECRET }),
      },
      ...((o.method ?? 'POST') === 'POST' ? { body: JSON.stringify(body) } : {}),
    }),
  )

const times = new WeakMap<TestContext, IVirtualTime>()

// One clock per test, however many sessions it makes.
const timeOf = (tc: TestContext): IVirtualTime => {
  const time = times.get(tc) ?? virtualTime(tc, Math.floor(TTL / 12))
  times.set(tc, time)
  return time
}

const session = async (
  tc: TestContext,
  o: Partial<typeof OPTIONS> = {},
  text = 'hello',
): Promise<ICase> => {
  const time = timeOf(tc)
  const t = testSwarm({ leaseTtlMs: TTL, time })
  await t.swarm.create('s1', { ...OPTIONS, ...o }, 0, message(text))
  return { ...t, time, timers: [] }
}

const phaseDoc = async (t: ITestSwarm, scope = 'turn:1', k = 0): Promise<IPhaseDoc | undefined> =>
  (await t.paths.phase('s1', scope, k).get()).data() as IPhaseDoc | undefined

const turn = async (t: ITestSwarm) => {
  const v = await t.swarm.view('s1')
  assert.ok(v.ok)
  return v.value.turns[0]
}

// A swarm that fails the test the moment anything of it is touched.
const untouchable = (touched: string[]): Swarm =>
  new Proxy({} as Swarm, {
    get: (_t, name) => {
      touched.push(String(name))
      throw new Error(`the swarm was touched: ${String(name)}`)
    },
  })

const TASKS: [string, unknown][] = [
  ['/tasks/turn', { sessionId: 's1', turn: 1, k: 0 }],
  ['/tasks/child', { sessionId: 's1', workflowId: 'subagent-s1-run-1-a', k: 0 }],
  ['/tasks/pipeline', { sessionId: 's1', workflowId: 'pipeline-s1-run-1-p' }],
  ['/tasks/timer', { sessionId: 's1', at: 1 }],
  ['/tasks/sweep', {}],
]

test('a request that is not a task is refused on every route - before its body is read, before anything is touched', async () => {
  const touched: string[] = []
  const worker = createWorkerHandler({
    swarm: untouchable(touched),
    verify: createTaskVerifier({ mode: 'local-secret', secret: SECRET }),
    steps: () => {
      touched.push('steps')
      throw new Error('the configuration was read')
    },
    log: silentLogger,
  })
  for (const [path] of TASKS) {
    for (const secret of [null, 'not-the-secret-0123456789', '']) {
      let pulled = 0
      const body = new ReadableStream<Uint8Array>(
        {
          pull: (c) => {
            pulled += 1
            c.enqueue(new TextEncoder().encode('{"sessionId":"s1"}'))
            c.close()
          },
        },
        { highWaterMark: 0 },
      )
      const res = await worker.fetch(
        new Request(`http://worker${path}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(secret === null ? {} : { [TASK_SECRET_HEADER]: secret }),
          },
          body,
          duplex: 'half',
        } as RequestInit),
      )
      assert.equal(res.status, 401, path)
      assert.equal(pulled, 0, 'the body was not read')
      assert.doesNotMatch(
        await res.text(),
        /secret|token|audience/i,
        'the answer says nothing of why',
      )
    }
  }
  assert.deepEqual(touched, [])
})

test('with OIDC, the local secret opens nothing', async () => {
  const touched: string[] = []
  const worker = createWorkerHandler({
    swarm: untouchable(touched),
    verify: createTaskVerifier({
      mode: 'oidc',
      audience: 'https://worker.example',
      serviceAccountEmail: 'swarm-tasks@p.iam.gserviceaccount.com',
      keys: async () => [],
    }),
    steps: () => {
      throw new Error('never')
    },
    log: silentLogger,
  })
  for (const [path, body] of TASKS) {
    assert.equal((await post(worker, path, body)).status, 401, path)
    assert.equal(
      (
        await worker.fetch(
          new Request(`http://worker${path}`, {
            method: 'POST',
            headers: { authorization: 'Bearer a.b.c', 'content-type': 'application/json' },
            body: '{}',
          }),
        )
      ).status,
      401,
    )
  }
  assert.deepEqual(touched, [])
})

test('the surface is five routes: anything else is not there, whoever asks', async () => {
  const touched: string[] = []
  const worker = createWorkerHandler({
    swarm: untouchable(touched),
    verify: async () => undefined,
    steps: () => {
      throw new Error('never')
    },
    log: silentLogger,
  })
  for (const path of [
    '/',
    '/tasks',
    '/tasks/',
    '/tasks/turn/extra',
    '/tasks/drain',
    '/tasks/purge',
    '/tasks/watchdog',
    '/tasks/TURN',
    '/sessions',
    '/sessions/s1',
    '/internal/sweep',
    '/tasks/../healthz',
  ]) {
    const res = await post(worker, path, {})
    assert.ok(res.status === 404 || res.status === 405, `${path}: ${res.status}`)
  }
  for (const [path] of TASKS) {
    for (const method of ['GET', 'PUT', 'DELETE']) {
      const res = await post(worker, path, undefined, { method })
      assert.equal(res.status, 405, `${method} ${path}`)
      assert.equal(res.headers.get('allow'), 'POST')
    }
  }
  assert.deepEqual(touched, [])
})

test('/healthz and /readyz: no auth, nothing touched; a wrong configuration answers one word', async () => {
  const touched: string[] = []
  let ready: () => void = () => {}
  const logged: string[] = []
  const log: ILogger = {
    ...silentLogger,
    error: (m, f) => logged.push(`${m} ${JSON.stringify(f)}`),
  }
  const worker = createWorkerHandler({
    swarm: untouchable(touched),
    verify: async () => {
      touched.push('verify')
      return 'no_token'
    },
    steps: () => {
      touched.push('steps')
      throw new Error('never')
    },
    ready: () => ready(),
    log,
  })
  const get = (path: string) => worker.fetch(new Request(`http://worker${path}`))
  assert.deepEqual(await (await get('/healthz')).json(), { status: 'ok' })
  assert.deepEqual(await (await get('/readyz')).json(), { status: 'ready' })
  ready = () => {
    throw new ConfigError(
      'MCP_SERVERS must be valid JSON: {"x":{"headers":{"authorization":"Bearer sk-secret-123456789"}}}',
    )
  }
  const res = await get('/readyz')
  assert.equal(res.status, 503)
  const text = await res.text()
  assert.deepEqual(JSON.parse(text), { status: 'not ready', reason: READY_MISCONFIGURED })
  assert.doesNotMatch(text, /MCP_SERVERS|secret/)
  assert.equal(logged.length, 1, 'the log has the reason')
  assert.deepEqual(touched, [])
})

it('what a task may name: ids only - and a child only of its own session; nothing is written for a refusal', async (tc) => {
  const time = timeOf(tc)
  const t: ICase = { ...testSwarm({ time }), time, timers: [] }
  const worker = workerOf(t)
  const bad: [string, unknown][] = [
    ['/tasks/turn', { sessionId: 's1/../s2', turn: 1, k: 0 }],
    ['/tasks/turn', { sessionId: '', turn: 1, k: 0 }],
    ['/tasks/turn', { turn: 1, k: 0 }],
    ['/tasks/turn', { sessionId: 's1', turn: '1', k: 0 }],
    ['/tasks/turn', { sessionId: 's1', turn: 1.5, k: 0 }],
    ['/tasks/turn', { sessionId: 's1', turn: 1, k: -1 }],
    ['/tasks/turn', { sessionId: 's1', turn: 1 }],
    ['/tasks/child', { sessionId: 's1', workflowId: 'subagent-s2-run-1-a', k: 0 }],
    ['/tasks/child', { sessionId: 's1', workflowId: 'subagent-s1-run/../x', k: 0 }],
    ['/tasks/child', { sessionId: 's1', workflowId: 'turn-s1-1', k: 0 }],
    ['/tasks/child', { sessionId: 's1', k: 0 }],
    ['/tasks/pipeline', { sessionId: 's1', workflowId: 'pipeline-s10-run-1-p' }],
    ['/tasks/pipeline', { sessionId: 's1', workflowId: 'graph-s2-1' }],
    ['/tasks/child', { sessionId: 's1', workflowId: 'graph-s2-1.find.1', k: 0 }],
    ['/tasks/pipeline', { sessionId: 's1', workflowId: 5 }],
    ['/tasks/timer', { sessionId: 's1', at: 'now' }],
    ['/tasks/timer', { sessionId: '../x' }],
    ['/tasks/turn', [1, 2]],
    ['/tasks/turn', 'text'],
  ]
  for (const [path, body] of bad) {
    const res = await post(worker, path, body)
    assert.equal(res.status, 400, `${path} ${JSON.stringify(body)}`)
  }
  // Not JSON, too large.
  const raw = (body: string) =>
    worker.fetch(
      new Request('http://worker/tasks/turn', {
        method: 'POST',
        headers: { 'content-type': 'application/json', [TASK_SECRET_HEADER]: SECRET },
        body,
      }),
    )
  assert.equal((await raw('{nope')).status, 400)
  assert.equal(
    (await raw(JSON.stringify({ sessionId: 's1', pad: 'x'.repeat(20_000) }))).status,
    413,
  )
  // A task for a session nobody created: done (nothing to retry), and nothing is written.
  for (const [path, body] of TASKS.slice(0, 4)) {
    const res = await post(worker, path, body)
    assert.equal(res.status, 200, path)
  }
  assert.equal((await t.db.listCollections()).length, 0)
})

it('a turn task: the attempt runs and answers 2xx; delivered again, it is done already and nothing runs', async (tc) => {
  const t = await session(tc)
  const worker = workerOf(t)
  const res = await post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0 })
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { status: 'completed' })
  assert.equal((await turn(t))?.status, 'completed')
  assert.equal((await phaseDoc(t))?.attempts, 1)
  assert.equal(worker.running(), 0)
  const calls = llm.requests.length
  const again = await post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0 })
  assert.deepEqual([again.status, await again.json()], [200, { status: 'completed' }])
  assert.equal(llm.requests.length, calls)
  assert.equal((await phaseDoc(t))?.attempts, 1, 'not counted')
  // A phase that is not the turn's: gone, 2xx.
  const stale = await post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 3 })
  assert.deepEqual([stale.status, await stale.json()], [200, { status: 'gone' }])
  // The timer and the sweep.
  assert.equal((await post(worker, '/tasks/timer', { sessionId: 's1', at: 1 })).status, 200)
  const sweep = await post(worker, '/tasks/sweep', {})
  assert.deepEqual(await sweep.json(), { drained: 0, timers: 0, purged: 0 })
})

it('an attempt that fails answers 500 (Cloud Tasks tries again) until the attempts ran out: then the turn FAILS and the task is done', async (tc) => {
  const t = await session(tc, { maxTurnAttempts: 3 })
  const worker = workerOf(t)
  // A plan of two steps whose second step's call fails (past the core's own retries): the run
  // fails, the attempt throws.
  override = (req) => {
    if (stageOf(req) === 'planner') {
      return {
        text: JSON.stringify({
          thought: 't',
          steps: ['a', 'b'].map((id) => ({
            id,
            description: `Step ${id}`,
            expectedOutcome: `${id} done`,
            suggestedTools: [],
          })),
        }),
      }
    }
    return stageOf(req) === 'executor' && /CURRENT STEP to execute \(id=b\)/.test(userOf(req))
      ? { status: 500, text: 'the provider is down' }
      : undefined
  }
  try {
    for (const attempt of [1, 2]) {
      const res = await post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0 })
      assert.equal(res.status, 500, `attempt ${attempt}`)
      assert.deepEqual(await res.json(), { status: 'retry' }, 'the answer carries no error text')
      assert.equal((await phaseDoc(t))?.attempts, attempt)
      assert.equal(
        ((await t.swarm.view('s1')) as { value: { status: string } }).value.status,
        'running',
      )
    }
    const last = await post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0 })
    assert.deepEqual([last.status, await last.json()], [200, { status: 'failed' }])
    const record = await turn(t)
    assert.equal(record?.status, 'failed')
    assert.ok(record?.error)
    // Delivered once more (a duplicate): done.
    const dup = await post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0 })
    assert.deepEqual([dup.status, await dup.json()], [200, { status: 'failed' }])
  } finally {
    override = undefined
  }
})

it("attempts beyond the session's own count are refused whatever the queue does: the phase fails", async (tc) => {
  const t = await session(tc, { maxTurnAttempts: 2 })
  const worker = workerOf(t)
  // Two attempts began and died without a word (their workers were killed).
  await t.swarm.core.beginAttempt('s1', 'turn:1', 0)
  await t.swarm.core.beginAttempt('s1', 'turn:1', 0)
  const calls = llm.requests.length
  const res = await post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0 })
  assert.deepEqual([res.status, await res.json()], [200, { status: 'failed' }])
  assert.equal(llm.requests.length, calls, 'nothing ran')
  assert.match(String((await turn(t))?.error), /2 attempts ran out/)
})

// The review's M3: the run finished, and the word of it was lost with the last attempt.
it('the last attempt finished its run but could not report it: the phase is COMPLETED from the record, not failed', async (tc) => {
  const t = await session(tc, { maxTurnAttempts: 1 })
  // The attempt's report to the session fails once (Firestore blinked at the worst moment).
  let lose = true
  const steps = stepsOf(t)
  const worker = workerOf(t, {
    steps: () => ({
      ...steps,
      port: (sessionId) => {
        const port = steps.port(sessionId)
        return {
          ...port,
          turnOutcome: async (...args: Parameters<typeof port.turnOutcome>) => {
            if (lose) {
              lose = false
              throw new Error('the outcome was lost')
            }
            return port.turnOutcome(...args)
          },
        }
      },
    }),
  })
  const res = await post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0 })
  assert.deepEqual([res.status, await res.json()], [200, { status: 'completed' }])
  const record = await turn(t)
  assert.equal(record?.status, 'completed')
  assert.match(String(record?.text), /^final:/)
})

it('a delivery after the attempts ran out reports a run that is complete on record instead of failing it', async (tc) => {
  const t = await session(tc, { maxTurnAttempts: 1 })
  const steps = stepsOf(t)
  // The one attempt: it ran the turn to its end and died before the session heard of it.
  await t.swarm.core.beginAttempt('s1', 'turn:1', 0)
  await assert.rejects(
    runTurnPhase(
      {
        ...steps,
        port: (sessionId) => ({
          ...steps.port(sessionId),
          turnOutcome: async () => {
            throw new Error('killed')
          },
        }),
      },
      's1',
      1,
      0,
    ),
    /killed/,
  )
  assert.equal((await turn(t))?.status, undefined, 'the session has not heard')
  const calls = llm.requests.length
  const worker = workerOf(t)
  const res = await post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0 })
  assert.deepEqual([res.status, await res.json()], [200, { status: 'completed' }])
  assert.equal((await turn(t))?.status, 'completed')
  assert.equal(llm.requests.length, calls, 'nothing ran: it is read from the record')
})

it('the record cannot be read when the attempts ran out: the task is retried, the phase is not failed blind', async (tc) => {
  const t = await session(tc, { maxTurnAttempts: 1 })
  await t.swarm.core.beginAttempt('s1', 'turn:1', 0)
  const steps = stepsOf(t)
  let down = true
  const worker = workerOf(t, {
    steps: () => ({
      ...steps,
      port: (sessionId) => ({
        ...steps.port(sessionId),
        latestRunOfTurn: async (...args: [string, number]) => {
          if (down) throw new Error('Firestore is down')
          return steps.port(sessionId).latestRunOfTurn(...args)
        },
      }),
    }),
  })
  const res = await post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0 })
  assert.equal(res.status, 500)
  assert.equal((await turn(t))?.status, undefined, 'not failed')
  down = false
  const again = await post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0 })
  assert.deepEqual([again.status, await again.json()], [200, { status: 'failed' }])
})

// The review's H1 at the worker: a second delivery of a task whose attempt is alive.
it('a second delivery of a running attempt answers 503 busy, uncounted; the attempt goes on and reports', async (tc) => {
  const t = await session(tc)
  const worker = workerOf(t)
  // The first attempt's synthesizer call is held: the attempt is alive, and renews its lease.
  const slow = gate.hold((req) => stageOf(req) === 'synthesizer')
  try {
    const first = post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0 })
    await slow.arrived
    const calls = llm.requests.length
    // The duplicate watches the lease (for longer than a TTL, on the test's clock) while the
    // holder renews it all along.
    const dup = await post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0 })
    assert.deepEqual([dup.status, await dup.json()], [503, { status: 'busy' }])
    assert.ok(dup.headers.get('retry-after'))
    assert.equal(slow.released, false, 'told busy while the attempt was still at work')
    assert.equal((await phaseDoc(t))?.attempts, 1, 'the duplicate is not an attempt')
    assert.equal(llm.requests.length, calls, 'it ran nothing')
    slow.release()
    const res = await first
    assert.deepEqual([res.status, await res.json()], [200, { status: 'completed' }])
    assert.match(String((await turn(t))?.text), /^final:/)
    assert.equal((await latestRunOfTurn(t.paths, 's1', 1))?.snapshot?.attempt, 1)
  } finally {
    slow.release()
  }
})

// The count of attempts includes the ones under way. A delivery that finds it over the limit must
// not fail a phase whose attempt is alive, nor one whose other attempts have not ended.
it('out of attempts by the count, but an attempt that is alive holds the run: 503 busy, the phase is not failed', async (tc) => {
  const t = await session(tc, { maxTurnAttempts: 1 })
  const worker = workerOf(t)
  const slow = gate.hold((req) => stageOf(req) === 'synthesizer')
  try {
    const first = post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0 })
    await slow.arrived
    // The duplicate is attempt 2 of 1.
    const dup = await post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0 })
    assert.deepEqual([dup.status, await dup.json()], [503, { status: 'busy' }])
    assert.equal(slow.released, false, 'while the attempt was still at work')
    assert.equal((await phaseDoc(t))?.attempts, 1)
    slow.release()
    const res = await first
    assert.deepEqual([res.status, await res.json()], [200, { status: 'completed' }])
    assert.equal((await turn(t))?.status, 'completed')
  } finally {
    slow.release()
  }
})

it('attempts that are under way are not attempts that failed: a delivery over the count still runs', async (tc) => {
  const t = await session(tc, { maxTurnAttempts: 1 })
  const worker = workerOf(t)
  // The first task is gone; its redrive began an attempt that hangs (it waits for the store)
  // while a worker holds its request; the watchdog enqueued the phase once more.
  t.queue.states.set('turn-s1-1-0', 'absent')
  await t.swarm.core.redrive('s1', { turn: 1, k: 0 })
  await t.swarm.core.beginAttempt('s1', 'turn:1', 0, 1)
  t.queue.states.set('turn-s1-1-0-r1', 'running')
  await t.swarm.core.redrive('s1', { turn: 1, k: 0 })
  t.queue.states.set('turn-s1-1-0-r2', 'running')
  const res = await post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0, r: 2 })
  assert.deepEqual([res.status, await res.json()], [200, { status: 'completed' }])
  // The same, with that other attempt over (its task answered or dropped): out of attempts.
  const u = await session(tc, { maxTurnAttempts: 1 })
  u.queue.states.set('turn-s1-1-0', 'absent')
  await u.swarm.core.redrive('s1', { turn: 1, k: 0 })
  await u.swarm.core.beginAttempt('s1', 'turn:1', 0, 1)
  u.queue.states.set('turn-s1-1-0-r1', 'absent')
  await u.swarm.core.redrive('s1', { turn: 1, k: 0 })
  u.queue.states.set('turn-s1-1-0-r2', 'running')
  const over = await post(workerOf(u), '/tasks/turn', { sessionId: 's1', turn: 1, k: 0, r: 2 })
  assert.deepEqual([over.status, await over.json()], [200, { status: 'failed' }])
})

it('the attempt that fails while another is under way is not the last one: retried, not failed', async (tc) => {
  const t = await session(tc, { maxTurnAttempts: 2 })
  const worker = workerOf(t)
  t.queue.states.set('turn-s1-1-0', 'absent')
  await t.swarm.core.redrive('s1', { turn: 1, k: 0 })
  await t.swarm.core.beginAttempt('s1', 'turn:1', 0, 1)
  t.queue.states.set('turn-s1-1-0-r1', 'running')
  await t.swarm.core.redrive('s1', { turn: 1, k: 0 })
  t.queue.states.set('turn-s1-1-0-r2', 'running')
  override = (req) => {
    if (stageOf(req) === 'planner') {
      return {
        text: JSON.stringify({
          thought: 't',
          steps: ['a', 'b'].map((id) => ({
            id,
            description: `Step ${id}`,
            expectedOutcome: `${id} done`,
            suggestedTools: [],
          })),
        }),
      }
    }
    return stageOf(req) === 'executor' && /CURRENT STEP to execute \(id=b\)/.test(userOf(req))
      ? { status: 500, text: 'the provider is down' }
      : undefined
  }
  try {
    // Attempt 2 of 2 by the count - but the other one has not ended.
    const res = await post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0, r: 2 })
    assert.deepEqual([res.status, await res.json()], [500, { status: 'retry' }])
    assert.equal((await turn(t))?.status, undefined, 'not failed')
    // The other one is over: now this is the last.
    t.queue.states.set('turn-s1-1-0-r1', 'absent')
    const last = await post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0, r: 2 })
    assert.deepEqual([last.status, await last.json()], [200, { status: 'failed' }])
  } finally {
    override = undefined
  }
})

// A document locked by a transaction a dead process left open (Firestore keeps such a lock for up
// to a minute), Firestore unavailable: the attempt could not take its run. Nothing ran.
it('the store would not let the attempt take its run: 503 busy, not counted, nothing ran', async (tc) => {
  const t = await session(tc, { maxTurnAttempts: 1 })
  const steps = stepsOf(t)
  let locked = true
  const calls = llm.requests.length
  const worker = workerOf(t, {
    steps: () => ({
      ...steps,
      port: (sessionId) => {
        const port = steps.port(sessionId)
        return {
          ...port,
          leaseAcquire: async (...args: Parameters<typeof port.leaseAcquire>) => {
            if (locked) {
              throw Object.assign(new Error('10 ABORTED: Transaction lock timeout.'), { code: 10 })
            }
            return port.leaseAcquire(...args)
          },
        }
      },
    }),
  })
  for (let i = 0; i < 3; i++) {
    const res = await post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0 })
    assert.deepEqual([res.status, await res.json()], [503, { status: 'busy' }])
    assert.equal((await phaseDoc(t))?.attempts, 0, 'not an attempt')
  }
  assert.equal(llm.requests.length, calls, 'nothing ran')
  assert.equal((await turn(t))?.status, undefined, 'not failed, with one attempt allowed')
  locked = false
  const res = await post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0 })
  assert.deepEqual([res.status, await res.json()], [200, { status: 'completed' }])
  // Any other failure of the store's (a bug, a refusal) is a failed attempt as before.
  const u = await session(tc, { maxTurnAttempts: 2 })
  const stepsU = stepsOf(u)
  const broken = workerOf(u, {
    steps: () => ({
      ...stepsU,
      port: (sessionId) => ({
        ...stepsU.port(sessionId),
        leaseAcquire: async () => {
          throw Object.assign(new Error('3 INVALID_ARGUMENT'), { code: 3 })
        },
      }),
    }),
  })
  const bad = await post(broken, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0 })
  assert.equal(bad.status, 500)
  assert.equal((await u.paths.phase('s1', 'turn:1', 0).get()).data()?.attempts, 1)
})

it("a task the watchdog replaced is answered and dropped: the redrive is the phase's task", async (tc) => {
  const t = await session(tc)
  const worker = workerOf(t)
  assert.equal(await t.swarm.core.redrive('s1', { turn: 1, k: 0 }), true)
  const calls = llm.requests.length
  // The first task shows up after all.
  const old = await post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0 })
  assert.deepEqual([old.status, await old.json()], [200, { status: 'superseded' }])
  assert.equal(llm.requests.length, calls, 'nothing ran')
  assert.equal((await phaseDoc(t))?.attempts ?? 0, 0, 'not counted')
  // A generation that is not a number is not a task of this deployment's making.
  for (const r of ['1', -1, 1.5, null]) {
    const bad = await post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0, r })
    assert.equal(bad.status, 400, String(r))
  }
  const res = await post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0, r: 1 })
  assert.deepEqual([res.status, await res.json()], [200, { status: 'completed' }])
  assert.equal((await phaseDoc(t))?.attempts, 1)
})

// Review M2: what Google Cloud said of a failure is the log's. An IAM denial names the project and
// the service account; a Firestore or Cloud Tasks error, the database or the queue.
const SECRET_PROJECT = 'demo-secret-project'
const iamDenied = (): Error =>
  Object.assign(
    new Error(
      `7 PERMISSION_DENIED: Permission denied on resource project ${SECRET_PROJECT}: swarm-worker@${SECRET_PROJECT}.iam.gserviceaccount.com lacks datastore.entities.create on projects/${SECRET_PROJECT}/databases/swarm`,
    ),
    { code: 7, details: 'Missing or insufficient permissions.', metadata: { internalRepr: {} } },
  )
const GOOGLE_TEXT = new RegExp(`${SECRET_PROJECT}|gserviceaccount|PERMISSION_DENIED|projects/`)

test("what is a platform error: Google's shapes, names and texts anywhere in the chain - never a model's or a tool's", () => {
  assert.equal(isPlatformError(iamDenied()), true, 'a gRPC status with details')
  assert.equal(
    isPlatformError(Object.assign(new Error('denied'), { code: 7, details: 'no' })),
    true,
  )
  assert.equal(isPlatformError(Object.assign(new Error('down'), { code: 14 })), true, 'busy')
  assert.equal(isPlatformError(Object.assign(new Error('no'), { name: 'GaxiosError' })), true)
  assert.equal(isPlatformError(Object.assign(new Error('no'), { name: 'GoogleError' })), true)
  assert.equal(isPlatformError(new Error('as swarm-tasks@p-1.iam.gserviceaccount.com')), true)
  assert.equal(isPlatformError(new Error('queue projects/p-1/locations/x/queues/turns')), true)
  assert.equal(isPlatformError(new PlatformError('a snapshot write', iamDenied())), true)
  assert.equal(
    isPlatformError(new Error('outer', { cause: new Error('mid', { cause: iamDenied() }) })),
    true,
    'in the chain of causes',
  )
  // A model's error, a tool's, our own refusals: as they are.
  const model = Object.assign(new Error('Incorrect API key provided'), {
    name: 'AI_APICallError',
    statusCode: 401,
    url: 'https://api.example.com/v1/chat/completions',
  })
  assert.equal(isPlatformError(model), false)
  assert.equal(isPlatformError(Object.assign(new Error('ENOENT'), { code: 'ENOENT' })), false)
  assert.equal(isPlatformError(new Error('its 2 attempts ran out')), false)
  assert.equal(failureText(model), 'Incorrect API key provided')
  assert.equal(failureText(new Error('x', { cause: iamDenied() })), PLATFORM_FAILURE)
  assert.doesNotMatch(PLATFORM_FAILURE, GOOGLE_TEXT)
  assert.doesNotMatch(new PlatformError('a journal append', iamDenied()).message, GOOGLE_TEXT)
})

it('an attempt that Firestore failed (an IAM denial) fails its turn with a fixed sentence: no Google text in the state or the stream', async (tc) => {
  for (const where of ['appendJournal', 'started'] as const) {
    const t = await session(tc, { maxTurnAttempts: 1 })
    const steps = stepsOf(t)
    const logged: string[] = []
    const worker = workerOf(t, {
      steps: () => ({
        ...steps,
        log: (_level, msg, fields) => void logged.push(`${msg} ${JSON.stringify(fields)}`),
        port: (sessionId) => ({
          ...steps.port(sessionId),
          // A hook the core calls (the journal), or a call of the attempt's own (its start).
          [where]: async () => {
            throw iamDenied()
          },
        }),
      }),
    })
    const res = await post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0 })
    assert.deepEqual([res.status, await res.json()], [200, { status: 'failed' }], where)
    const record = await turn(t)
    assert.equal(record?.status, 'failed', where)
    assert.equal(record?.error, PLATFORM_FAILURE, where)
    const v = await t.swarm.view('s1')
    assert.ok(v.ok)
    assert.doesNotMatch(JSON.stringify(v.value), GOOGLE_TEXT, `${where}: the state`)
    const stream = await eventsAfter(t.paths, 's1', { turn: 0, attempt: 0, seq: 0 }, 1000)
    assert.ok(stream.length > 0)
    for (const row of stream) assert.doesNotMatch(row.json, GOOGLE_TEXT, `${where}: ${row.json}`)
    assert.match(stream.at(-1)!.json, /turn\.ended/)
    if (where === 'appendJournal') {
      // The core said what failed - in words of its own and ours, not Google's.
      assert.ok(
        stream.some((r) => r.json.includes('the store could not serve it')),
        'the core reported the hook that failed',
      )
      // The worker's log has what Google said (redacted by the logger it goes to).
      assert.ok(
        logged.some((l) => l.includes('PERMISSION_DENIED')),
        'the log has it',
      )
    }
  }
})

it('a refusal (the provider refuses the key; a configuration that cannot be read) fails the turn at once: no retry', async (tc) => {
  const t = await session(tc)
  const worker = workerOf(t)
  override = (req) => (stageOf(req) === 'executor' ? { status: 401, text: 'bad key' } : undefined)
  try {
    const res = await post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0 })
    assert.deepEqual([res.status, await res.json()], [200, { status: 'failed' }])
    assert.equal((await turn(t))?.status, 'failed')
    assert.equal((await phaseDoc(t))?.attempts, 1)
  } finally {
    override = undefined
  }
  const u = await session(tc)
  const broken = workerOf(u, {
    steps: () => {
      throw new ConfigError('AGENT_MODEL is required')
    },
  })
  const res = await post(broken, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0 })
  assert.deepEqual([res.status, await res.json()], [200, { status: 'failed' }])
  assert.match(String((await turn(u))?.error), /AGENT_MODEL is required/)
})

// "At its deadline, not at the slow answer": the synthesizer's answer is held at the gate; the
// attempt's deadline timer (TURN_TIMEOUT_MS) is fired by the test, and the attempt gives the run up
// at its next renew - the model never answered.
it('an attempt over its time gives the run up and answers 500: the next delivery resumes it', async (tc) => {
  const t = await session(tc, { turnTimeoutMs: 1000 })
  const worker = workerOf(t)
  const slow = gate.hold((req) => stageOf(req) === 'synthesizer')
  try {
    let answered = false
    const running = post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0 }).finally(() => {
      answered = true
    })
    await slow.arrived
    // Its deadline timer is the session's TURN_TIMEOUT_MS: it fires.
    assert.deepEqual(
      t.timers.map((x) => x.ms),
      [1000],
    )
    t.timers[0]!.fire()
    // The attempt gives the run up at its next renew.
    await t.time.advance(THIRD + 100)
    await until('the attempt answered', () => answered)
    const res = await running
    assert.equal(res.status, 500)
    assert.equal(slow.released, false, 'at its deadline, not when the model answered')
    assert.equal(t.timers[0]!.cleared, true)
    assert.equal((await phaseDoc(t))?.attempts, 1, 'a timeout is an attempt')
    const run = (await latestRunOfTurn(t.paths, 's1', 1))!
    assert.equal((await t.paths.lease('s1', run.runId).get()).exists, false)
    const calls = llm.requests.length
    const again = await post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0 })
    assert.deepEqual([again.status, await again.json()], [200, { status: 'completed' }])
    assert.equal(llm.requests.slice(calls).filter((r) => stageOf(r) === 'planner').length, 0)
    assert.equal((await latestRunOfTurn(t.paths, 's1', 1))!.snapshot?.attempt, 2)
  } finally {
    slow.release()
  }
})

// "At its next renew": the executor's answer is held at the gate; the attempt gives the run up
// when the time is moved on to its next renew - the model never answered. "At once" for the next
// worker is what it DID: its first try took the lease, and it never slept.
it('a worker told to stop: its attempt gives the run up and answers 503 - not counted; new tasks are refused', async (tc) => {
  const t = await session(tc)
  const shutdown = new AbortController()
  const worker = workerOf(t, { shutdown: shutdown.signal })
  const slow = gate.hold((req) => stageOf(req) === 'executor')
  try {
    let answered = false
    const running = post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0 }).finally(() => {
      answered = true
    })
    await slow.arrived
    await until('the plan is on record', async () =>
      Boolean((await latestRunOfTurn(t.paths, 's1', 1))?.snapshot?.plan),
    )
    assert.equal(worker.running(), 1)
    shutdown.abort()
    // At its next renew.
    await t.time.advance(THIRD + 100)
    await until('the attempt answered', () => answered)
    const res = await running
    assert.equal(res.status, 503)
    assert.equal(res.headers.get('retry-after'), '1')
    assert.equal(slow.released, false, 'given up while the model had not answered')
    await worker.idle()
    assert.equal((await phaseDoc(t))?.attempts, 0, 'not counted against the turn')
    assert.equal((await turn(t))?.status, undefined, 'the turn is not over')
    const refused = await post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0 })
    assert.equal(refused.status, 503)
    // Another worker takes the task: at once (the lease was let go), from the journal.
    const tries: boolean[] = []
    const steps = stepsOf(t)
    const other = workerOf(t, {
      steps: () => ({
        ...steps,
        port: (sessionId) => {
          const port = steps.port(sessionId)
          return {
            ...port,
            leaseAcquire: async (...args: Parameters<typeof port.leaseAcquire>) => {
              const got = await port.leaseAcquire(...args)
              tries.push(got)
              return got
            },
          }
        },
      }),
    })
    const waited = t.time.elapsed()
    const done = await post(other, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0 })
    assert.deepEqual([done.status, await done.json()], [200, { status: 'completed' }])
    assert.deepEqual(tries, [true], 'no wait for the lease: taken at the first try')
    assert.equal(t.time.elapsed(), waited, 'no wait for the lease: it never slept')
  } finally {
    slow.release()
  }
})

it('a worker that is full answers 429: Cloud Tasks delivers the task again later, nothing is counted', async (tc) => {
  const t = await session(tc)
  const worker = workerOf(t, { maxConcurrentTurns: 1 })
  const slow = gate.hold((req) => stageOf(req) === 'executor')
  try {
    const first = post(worker, '/tasks/turn', { sessionId: 's1', turn: 1, k: 0 })
    await slow.arrived
    assert.equal(worker.running(), 1)
    const second = await post(worker, '/tasks/child', {
      sessionId: 's1',
      workflowId: 'subagent-s1-run-1-a',
      k: 0,
    })
    assert.equal(second.status, 429)
    assert.equal(second.headers.get('retry-after'), '5')
    slow.release()
    assert.equal((await first).status, 200)
    assert.equal((await phaseDoc(t))?.attempts, 1)
  } finally {
    slow.release()
  }
})
