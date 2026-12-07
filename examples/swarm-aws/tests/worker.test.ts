// The worker (src/worker.ts): what a message of the queues asks for, and what its verdict tells
// the consumer to do with the message (delete it, bring it back later). A message's body is
// checked as if anyone could have written it; a phase's attempts are the session's count, never
// the queue's. With the real core against the scripted model, on DynamoDB Local.
import assert from 'node:assert/strict'
import { after, before, test, type TestContext } from 'node:test'
import { silentLogger, type ILogger } from 'swarm-shared'
import { agentSetupFromEnv } from '../src/agent-config.ts'
import { runtimeConfig } from '../src/config.ts'
import {
  getItem,
  PLATFORM_FAILURE,
  StoreBusyError,
  TransactionTooLargeError,
} from '../src/dynamo.ts'
import { ConfigError } from '../src/env.ts'
import type { IPhaseDoc } from '../src/session.ts'
import { runTurnPhase, type IStepDeps } from '../src/steps.ts'
import { eventsAfter, latestRunOfTurn } from '../src/store.ts'
import {
  createWorker,
  DEADLINE_MARGIN_MS,
  MAX_BACKOFF_MS,
  TOO_LARGE_FAILURE,
  type IDelivery,
  type IWorker,
  type IWorkerDeps,
  type Verdict,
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
import { ScanCommand } from '@aws-sdk/client-dynamodb'
import { closeStores, message, OPTIONS, SKIP, testSwarm, type ITestSwarm } from './helpers/store.ts'
import { startGate, until, virtualTime, type IGate, type IVirtualTime } from './helpers/time.ts'

const it = (name: string, fn: (tc: TestContext) => Promise<void>) => test(name, { skip: SKIP }, fn)

let llm: ILocalOpenAI
// In front of the model: a call is "slow" for as long as the test holds it (helpers/time.ts).
let gate: IGate
const TTL = 1000

// Every test runs on a clock it moves itself (helpers/time.ts), and the attempt's deadline timer
// is one the test fires: nothing here waits for, or races, real time.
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

const workerOf = (t: ICase, over: Partial<IWorkerDeps> = {}): IWorker => {
  const steps = stepsOf(t)
  return createWorker({
    swarm: t.swarm,
    steps: () => steps,
    log: silentLogger,
    retryBaseMs: 100,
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

const deliver = (
  worker: IWorker,
  body: unknown,
  o: Partial<Omit<IDelivery, 'body'>> = {},
): Promise<Verdict> =>
  worker.handle({
    body: typeof body === 'string' ? body : JSON.stringify(body),
    receiveCount: 1,
    ...o,
  })

const TURN = { task: 'turn', sessionId: 's1', turn: 1, k: 0 }

const times = new WeakMap<TestContext, IVirtualTime>()

const session = async (
  tc: TestContext,
  o: Partial<typeof OPTIONS> = {},
  text = 'hello',
): Promise<ICase> => {
  // One clock per test, however many sessions it makes.
  const time = times.get(tc) ?? virtualTime(tc, Math.floor(TTL / 12))
  times.set(tc, time)
  const t = await testSwarm({ leaseTtlMs: TTL, time })
  await t.swarm.create('s1', { ...OPTIONS, ...o }, 0, message(text))
  return { ...t, time, timers: [] }
}

const phaseDoc = (t: ITestSwarm, scope = 'turn:1', k = 0): Promise<IPhaseDoc | undefined> =>
  getItem<IPhaseDoc>(t.db, t.paths.phase('s1', scope, k))

const turn = async (t: ITestSwarm) => {
  const v = await t.swarm.view('s1')
  assert.ok(v.ok)
  return v.value.turns[0]
}

const items = async (t: ITestSwarm): Promise<number> =>
  (
    await t.db.client.send(
      new ScanCommand({ TableName: t.db.table, Select: 'COUNT', ConsistentRead: true }),
    )
  ).Count ?? 0

// A plan of two steps whose second step's call fails (past the core's own retries): the run
// fails, the attempt throws.
const failingSecondStep = (req: IChatRequest): IScriptedReply | undefined => {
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

// --- what a message may be -----------------------------------------------------------------------------

it('a message that is not a task is dropped - and nothing is touched, nothing written, nothing of it logged', async (tc) => {
  const t: ICase = { ...(await testSwarm()), time: virtualTime(tc, TTL), timers: [] }
  const lines: Record<string, unknown>[] = []
  const log: ILogger = {
    ...silentLogger,
    error: (message, fields) => void lines.push({ message, ...fields }),
  }
  const worker = workerOf(t, { log })
  const secret = 'sk-live-0123456789abcdefSECRET'
  const bad: unknown[] = [
    '{nope',
    '',
    '[1,2]',
    '"text"',
    'null',
    { sessionId: 's1', turn: 1, k: 0 },
    { task: 'deploy', sessionId: 's1' },
    { task: 'turns', sessionId: 's1', turn: 1, k: 0 },
    { task: 'turn', sessionId: 's1/../s2', turn: 1, k: 0 },
    { task: 'turn', sessionId: 's#2', turn: 1, k: 0 },
    { task: 'turn', sessionId: '', turn: 1, k: 0 },
    { task: 'turn', turn: 1, k: 0 },
    { task: 'turn', sessionId: 's1', turn: '1', k: 0 },
    { task: 'turn', sessionId: 's1', turn: 1.5, k: 0 },
    { task: 'turn', sessionId: 's1', turn: 1, k: -1 },
    { task: 'turn', sessionId: 's1', turn: 1 },
    { task: 'turn', sessionId: 's1', turn: 1, k: 0, r: '1' },
    { task: 'turn', sessionId: 's1', turn: 1, k: 0, r: -1 },
    { task: 'turn', sessionId: 's1', turn: 1, k: 0, r: 1.5 },
    { task: 'turn', sessionId: 's1', turn: 1, k: 0, r: null },
    { task: 'child', sessionId: 's1', workflowId: 'subagent-s2-run-1-a', k: 0 },
    { task: 'child', sessionId: 's1', workflowId: 'subagent-s1-run/../x', k: 0 },
    { task: 'child', sessionId: 's1', workflowId: 'turn-s1-1', k: 0 },
    { task: 'child', sessionId: 's1', k: 0 },
    { task: 'pipeline', sessionId: 's1', workflowId: 'pipeline-s10-run-1-p' },
    { task: 'pipeline', sessionId: 's1', workflowId: 'graph-s2-1' },
    { task: 'child', sessionId: 's1', workflowId: 'graph-s2-1.find.1', k: 0 },
    { task: 'pipeline', sessionId: 's1', workflowId: 5 },
    { task: 'timer', sessionId: 's1', at: 'now' },
    { task: 'timer', sessionId: '../x' },
    { task: 'turn', sessionId: 's1', turn: 1, k: 0, pad: 'x'.repeat(20_000) },
    { task: secret, sessionId: secret },
  ]
  for (const body of bad) {
    const verdict = await deliver(worker, body)
    assert.equal(verdict.kind, 'drop', JSON.stringify(body).slice(0, 80))
  }
  assert.equal(await items(t), 0, 'nothing was written')
  assert.equal(lines.length, bad.length)
  // The log says a message was dropped and why - in the worker's words, never the message's.
  assert.ok(!JSON.stringify(lines).includes(secret))
  // A message for a session nobody created: done (nothing to retry), and nothing is written.
  for (const body of [
    TURN,
    { task: 'child', sessionId: 's1', workflowId: 'subagent-s1-run-1-a', k: 0 },
    { task: 'pipeline', sessionId: 's1', workflowId: 'pipeline-s1-run-1-p' },
    { task: 'timer', sessionId: 's1', at: 1 },
  ]) {
    assert.equal((await deliver(worker, body)).kind, 'done', JSON.stringify(body))
  }
  assert.equal(await items(t), 0)
})

it('a turn message: the attempt runs and is done; delivered again, it is done already and nothing runs', async (tc) => {
  const t = await session(tc)
  const worker = workerOf(t)
  assert.deepEqual(await deliver(worker, TURN), { kind: 'done', status: 'completed' })
  assert.equal((await turn(t))?.status, 'completed')
  assert.equal((await phaseDoc(t))?.attempts, 1)
  assert.equal(worker.running(), 0)
  const calls = llm.requests.length
  assert.deepEqual(await deliver(worker, TURN, { receiveCount: 2 }), {
    kind: 'done',
    status: 'completed',
  })
  assert.equal(llm.requests.length, calls)
  assert.equal((await phaseDoc(t))?.attempts, 1, 'not counted')
  // A phase that is not the turn's: gone, done.
  assert.deepEqual(await deliver(worker, { ...TURN, k: 3 }), { kind: 'done', status: 'gone' })
  // The timer and the sweep.
  assert.equal((await deliver(worker, { task: 'timer', sessionId: 's1', at: 1 })).kind, 'done')
  assert.deepEqual(await deliver(worker, { task: 'sweep' }), { kind: 'done', status: 'swept' })
})

// Lesson 6: the attempts of a phase are counted in the store - never by the queue.
it('an attempt that fails comes back later (a backoff that grows) until the attempts ran out: then the turn FAILS and the message is done', async (tc) => {
  const t = await session(tc, { maxTurnAttempts: 3 })
  const worker = workerOf(t)
  override = failingSecondStep
  try {
    const delays: number[] = []
    for (const attempt of [1, 2]) {
      // The queue's own count says something else entirely: it is not asked.
      const verdict = await deliver(worker, TURN, { receiveCount: 40 })
      assert.equal(verdict.kind, 'retry', `attempt ${attempt}`)
      assert.ok(verdict.kind === 'retry')
      assert.ok(!/provider|down|500/.test(verdict.reason), 'the verdict carries no error text')
      delays.push(verdict.delayMs)
      const phase = await phaseDoc(t)
      assert.equal(phase?.attempts, attempt)
      assert.ok(
        (phase?.retryAt ?? 0) > t.time.clock.now,
        'the session knows the message is on its way',
      )
      const v = await t.swarm.view('s1')
      assert.ok(v.ok && v.value.status === 'running')
    }
    assert.deepEqual(delays, [100, 200])
    assert.deepEqual(await deliver(worker, TURN), { kind: 'done', status: 'failed' })
    const record = await turn(t)
    assert.equal(record?.status, 'failed')
    assert.ok(record?.error)
    assert.notEqual(record?.error, PLATFORM_FAILURE, "the model's error is told as it is")
    // Delivered once more (a duplicate): done.
    assert.deepEqual(await deliver(worker, TURN), { kind: 'done', status: 'failed' })
  } finally {
    override = undefined
  }
})

// Review M2: what AWS said of a failure is the log's. An IAM denial names the account and the
// role; it must not become the turn's error (turn.ended, the session's state) - nor reach the
// stream through what the core says of a hook that failed (its `log` events).
it('an attempt that DynamoDB failed (an IAM denial) fails its turn with a fixed sentence: no AWS text in the state or the stream', async (tc) => {
  const t = await session(tc, { maxTurnAttempts: 1 })
  const account = '123456789012'
  const denied = (): Error =>
    Object.assign(
      new Error(
        `User: arn:aws:sts::${account}:assumed-role/swarm-turns/fn is not authorized to perform: dynamodb:TransactWriteItems on resource: arn:aws:dynamodb:us-east-1:${account}:table/swarm`,
      ),
      { name: 'AccessDeniedException', $fault: 'client', $metadata: { httpStatusCode: 400 } },
    )
  const steps = stepsOf(t)
  const logged: string[] = []
  const worker = workerOf(t, {
    steps: () => ({
      ...steps,
      log: (_level, message, fields) => void logged.push(`${message} ${JSON.stringify(fields)}`),
      port: (sessionId) => ({
        ...steps.port(sessionId),
        appendJournal: async () => {
          throw denied()
        },
      }),
    }),
  })
  assert.deepEqual(await deliver(worker, TURN), { kind: 'done', status: 'failed' })
  const record = await turn(t)
  assert.equal(record?.status, 'failed')
  assert.equal(record?.error, PLATFORM_FAILURE)
  const stream = await eventsAfter(t.paths, 's1', { turn: 0, attempt: 0, seq: 0 }, 1000)
  assert.ok(stream.length > 0)
  for (const row of stream) {
    assert.doesNotMatch(row.json, new RegExp(`${account}|arn:aws|not authorized`), row.json)
  }
  assert.match(JSON.stringify(stream.at(-1)), /turn\.ended/)
  // The log has it (redacted by the logger it goes to).
  assert.ok(
    logged.some((l) => l.includes('not authorized')),
    'the worker logged what AWS said',
  )
})

// Review M1: an outcome that does not fit one transaction would not fit the next time either -
// not a retry, not `busy`, not the dead-letter queue and ten redrives: the phase fails, saying so.
it('an outcome that does not fit one transaction fails the phase at once, saying why: no retry', async (tc) => {
  const t = await session(tc, { maxTurnAttempts: 3 })
  const steps = stepsOf(t)
  const worker = workerOf(t, {
    steps: () => ({
      ...steps,
      port: (sessionId) => ({
        ...steps.port(sessionId),
        turnOutcome: async () => {
          throw new TransactionTooLargeError('a transaction of 140 actions (at most 100)')
        },
      }),
    }),
  })
  assert.deepEqual(await deliver(worker, TURN), { kind: 'done', status: 'failed' })
  const record = await turn(t)
  assert.equal(record?.status, 'failed')
  assert.equal(record?.error, TOO_LARGE_FAILURE)
  assert.equal((await phaseDoc(t))?.attempts, 1, 'one attempt, not three')
})

it("attempts beyond the session's own count are refused whatever the queue does: the phase fails", async (tc) => {
  const t = await session(tc, { maxTurnAttempts: 2 })
  const worker = workerOf(t)
  // Two attempts began and died without a word (their workers were killed), long ago.
  await t.swarm.core.beginAttempt('s1', 'turn:1', 0)
  await t.swarm.core.beginAttempt('s1', 'turn:1', 0)
  const calls = llm.requests.length
  const far = workerOf(t, { now: () => t.time.clock.now + 60_000 })
  assert.deepEqual(await deliver(far, TURN, { receiveCount: 1 }), {
    kind: 'done',
    status: 'failed',
  })
  assert.equal(llm.requests.length, calls, 'nothing ran')
  assert.match(String((await turn(t))?.error), /2 attempts ran out/)
  void worker
})

// Lesson 5: an attempt that is still alive is not a failed one. A delivery that finds the count
// over the limit just after ANOTHER delivery began (it may still be starting: no lease yet)
// fails nothing.
it('out of attempts by the count, but another delivery began a moment ago: busy, not failed', async (tc) => {
  const t = await session(tc, { maxTurnAttempts: 1 })
  const worker = workerOf(t)
  // An attempt began just now (it is connecting its tools; it holds no lease yet).
  await t.swarm.core.beginAttempt('s1', 'turn:1', 0)
  const calls = llm.requests.length
  const verdict = await deliver(worker, TURN)
  assert.equal(verdict.kind, 'busy')
  assert.equal((await turn(t))?.status, undefined, 'not failed')
  assert.equal((await phaseDoc(t))?.attempts, 1, 'the delivery is not counted')
  assert.equal(llm.requests.length, calls)
  // Three TTLs later nobody was heard of: that attempt is over, and it was the last.
  const later = workerOf(t, { now: () => t.time.clock.now + 3 * TTL + 1 })
  assert.deepEqual(await deliver(later, TURN), { kind: 'done', status: 'failed' })
})

// Lesson 5: the run finished, and the word of it was lost with the last attempt.
it('the last attempt finished its run but could not report it: the phase is COMPLETED from the record, not failed', async (tc) => {
  const t = await session(tc, { maxTurnAttempts: 1 })
  // The attempt's report to the session fails once (DynamoDB blinked at the worst moment).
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
  assert.deepEqual(await deliver(worker, TURN), { kind: 'done', status: 'completed' })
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
  assert.deepEqual(await deliver(workerOf(t), TURN), { kind: 'done', status: 'completed' })
  assert.equal((await turn(t))?.status, 'completed')
  assert.equal(llm.requests.length, calls, 'nothing ran: it is read from the record')
})

it('the record cannot be read when the attempts ran out: the message comes back, the phase is not failed blind', async (tc) => {
  const t = await session(tc, { maxTurnAttempts: 1 })
  await t.swarm.core.beginAttempt('s1', 'turn:1', 0)
  const steps = stepsOf(t)
  let down = true
  const worker = workerOf(t, {
    now: () => t.time.clock.now + 60_000,
    steps: () => ({
      ...steps,
      port: (sessionId) => ({
        ...steps.port(sessionId),
        latestRunOfTurn: async (...args: [string, number]) => {
          if (down)
            throw new Error('DynamoDB is down: arn:aws:dynamodb:eu-west-1:123456789012:table/swarm')
          return steps.port(sessionId).latestRunOfTurn(...args)
        },
      }),
    }),
  })
  const verdict = await deliver(worker, TURN, { receiveCount: 3 })
  assert.deepEqual(verdict, { kind: 'retry', delayMs: 4000, reason: 'the task failed' })
  assert.equal((await turn(t))?.status, undefined, 'not failed')
  down = false
  assert.deepEqual(await deliver(worker, TURN), { kind: 'done', status: 'failed' })
})

// Lesson 1 at the worker: a second delivery of a message whose attempt is alive.
it('a second delivery of a running attempt is told busy, uncounted; the attempt goes on and reports', async (tc) => {
  const t = await session(tc)
  const worker = workerOf(t)
  const slow = gate.hold((req) => stageOf(req) === 'synthesizer')
  try {
    const first = deliver(worker, TURN)
    await slow.arrived
    const calls = llm.requests.length
    const waited = t.time.elapsed()
    const dup = await deliver(worker, TURN, { receiveCount: 2 })
    assert.equal(dup.kind, 'busy')
    assert.ok(dup.kind === 'busy' && dup.delayMs >= 1000, 'it comes back later, not at once')
    assert.ok(t.time.elapsed() - waited >= TTL, 'it watched the lease for a TTL before saying so')
    assert.equal((await phaseDoc(t))?.attempts, 1, 'the duplicate is not an attempt')
    assert.equal(llm.requests.length, calls, 'it ran nothing')
    assert.equal(slow.released, false, 'the first attempt is still in its model call')
    slow.release()
    assert.deepEqual(await first, { kind: 'done', status: 'completed' })
    assert.match(String((await turn(t))?.text), /^final:/)
    const run = await latestRunOfTurn(t.paths, 's1', 1)
    assert.equal(run?.snapshot?.attempt, 1)
    assert.equal(run?.fence, 0, 'nothing was fenced')
  } finally {
    slow.release()
  }
})

// The count of attempts includes the ones under way. A delivery that finds it over the limit must
// not fail a phase whose attempt is alive.
it('out of attempts by the count, but an attempt that is alive holds the run: busy, the phase is not failed', async (tc) => {
  const t = await session(tc, { maxTurnAttempts: 1 })
  const worker = workerOf(t)
  const slow = gate.hold((req) => stageOf(req) === 'synthesizer')
  try {
    const first = deliver(worker, TURN)
    await slow.arrived
    // The duplicate is attempt 2 of 1 - and comes "long after" the first began.
    const late = workerOf(t, { now: () => t.time.clock.now + 60_000 })
    const dup = await deliver(late, TURN)
    assert.equal(dup.kind, 'busy')
    assert.ok(dup.kind === 'busy' && /alive holds the run/.test(dup.reason))
    assert.equal((await phaseDoc(t))?.attempts, 1)
    assert.equal((await turn(t))?.status, undefined, 'not failed')
    slow.release()
    assert.deepEqual(await first, { kind: 'done', status: 'completed' })
    assert.equal((await turn(t))?.status, 'completed')
  } finally {
    slow.release()
  }
})

// Writers that kept colliding, DynamoDB throttling, a request that got no answer: the attempt
// could not take its run. Nothing ran.
it('the store would not let the attempt take its run: busy, not counted, nothing ran', async (tc) => {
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
            if (locked) throw new StoreBusyError('writers kept getting in the way')
            return port.leaseAcquire(...args)
          },
        }
      },
    }),
  })
  const delays: number[] = []
  for (let i = 0; i < 3; i++) {
    const verdict = await deliver(worker, TURN, { receiveCount: i + 1 })
    assert.equal(verdict.kind, 'busy')
    if (verdict.kind === 'busy') delays.push(verdict.delayMs)
    assert.equal((await phaseDoc(t))?.attempts, 0, 'not an attempt')
  }
  // A message that keeps coming back comes back more slowly.
  assert.deepEqual(delays, [1000, 2000, 4000])
  assert.equal(llm.requests.length, calls, 'nothing ran')
  assert.equal((await turn(t))?.status, undefined, 'not failed, with one attempt allowed')
  locked = false
  assert.deepEqual(await deliver(worker, TURN), { kind: 'done', status: 'completed' })
  // DynamoDB's own "not now" is the same; any other failure (a bug, a refusal) is a failed
  // attempt as before.
  for (const [name, kind, attempts] of [
    ['ThrottlingException', 'busy', 0],
    ['ValidationException', 'retry', 1],
  ] as const) {
    const u = await session(tc, { maxTurnAttempts: 2 })
    const stepsU = stepsOf(u)
    const broken = workerOf(u, {
      steps: () => ({
        ...stepsU,
        port: (sessionId) => ({
          ...stepsU.port(sessionId),
          leaseAcquire: async () => {
            throw Object.assign(new Error(name), { name, $metadata: { httpStatusCode: 400 } })
          },
        }),
      }),
    })
    assert.equal((await deliver(broken, TURN)).kind, kind, name)
    assert.equal(
      (await getItem<IPhaseDoc>(u.db, u.paths.phase('s1', 'turn:1', 0)))?.attempts,
      attempts,
    )
  }
})

it("a message the watchdog replaced is dropped as done: the redrive is the phase's message", async (tc) => {
  const t = await session(tc)
  const worker = workerOf(t)
  assert.equal(await t.swarm.core.redrive('s1', { turn: 1, k: 0 }), true)
  const calls = llm.requests.length
  // The first message shows up after all.
  assert.deepEqual(await deliver(worker, TURN), { kind: 'done', status: 'superseded' })
  assert.equal(llm.requests.length, calls, 'nothing ran')
  assert.equal((await phaseDoc(t))?.attempts ?? 0, 0, 'not counted')
  assert.deepEqual(await deliver(worker, { ...TURN, r: 1 }), { kind: 'done', status: 'completed' })
  assert.equal((await phaseDoc(t))?.attempts, 1)
})

it('a refusal (the provider refuses the key; a configuration that cannot be read) fails the turn at once: no retry', async (tc) => {
  const t = await session(tc)
  const worker = workerOf(t)
  override = (req) => (stageOf(req) === 'executor' ? { status: 401, text: 'bad key' } : undefined)
  try {
    assert.deepEqual(await deliver(worker, TURN), { kind: 'done', status: 'failed' })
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
  assert.deepEqual(await deliver(broken, TURN), { kind: 'done', status: 'failed' })
  assert.match(String((await turn(u))?.error), /AGENT_MODEL is required/)
})

it('an attempt over its time gives the run up and comes back: the next delivery resumes it', async (tc) => {
  const t = await session(tc, { turnTimeoutMs: 1000 })
  const worker = workerOf(t)
  const slow = gate.hold((req) => stageOf(req) === 'synthesizer')
  try {
    const running = deliver(worker, TURN)
    await slow.arrived
    // Its deadline timer is the session's TURN_TIMEOUT_MS: it fires.
    assert.deepEqual(
      t.timers.map((x) => x.ms),
      [1000],
    )
    t.timers[0]!.fire()
    // The attempt gives the run up at its next renew.
    await t.time.advance(Math.floor(TTL / 3) + 100)
    const verdict = await running
    assert.equal(verdict.kind, 'retry')
    assert.equal(slow.released, false, 'at its deadline, not when the model answered')
    assert.equal(t.timers[0]!.cleared, true)
    assert.equal((await phaseDoc(t))?.attempts, 1, 'a timeout is an attempt')
    const run = (await latestRunOfTurn(t.paths, 's1', 1))!
    assert.equal(await getItem(t.db, t.paths.lease('s1', run.runId)), undefined)
    const calls = llm.requests.length
    assert.deepEqual(await deliver(worker, TURN), { kind: 'done', status: 'completed' })
    assert.equal(llm.requests.slice(calls).filter((r) => stageOf(r) === 'planner').length, 0)
    assert.equal((await latestRunOfTurn(t.paths, 's1', 1))!.snapshot?.attempt, 2)
  } finally {
    slow.release()
  }
})

// Lambda ends an invocation at the function's timeout, whatever it is doing: the attempt is told
// when, and gives its run up before - as it does at TURN_TIMEOUT_MS.
it("an attempt gives its run up before its delivery's deadline (a Lambda invocation's end), not at it", async (tc) => {
  const t = await session(tc, { turnTimeoutMs: 600_000 })
  const worker = workerOf(t)
  const slow = gate.hold((req) => stageOf(req) === 'synthesizer')
  try {
    // The runtime ends this delivery in the margin plus a second.
    const running = deliver(worker, TURN, {
      deadlineAt: t.time.clock.now + DEADLINE_MARGIN_MS + 1000,
    })
    await slow.arrived
    // The timer is set for the delivery's end LESS the margin - not for the turn's ten minutes.
    assert.deepEqual(
      t.timers.map((x) => x.ms),
      [1000],
    )
    t.timers[0]!.fire()
    await t.time.advance(Math.floor(TTL / 3) + 100)
    const verdict = await running
    assert.equal(verdict.kind, 'retry')
    assert.equal(slow.released, false, 'before the model answered')
    const run = (await latestRunOfTurn(t.paths, 's1', 1))!
    assert.equal(
      await getItem(t.db, t.paths.lease('s1', run.runId)),
      undefined,
      'the lease is let go',
    )
    assert.deepEqual(await deliver(worker, TURN), { kind: 'done', status: 'completed' })
  } finally {
    slow.release()
  }
})

it('a worker told to stop: its attempt gives the run up and its message goes back at once - not counted; new ones are refused', async (tc) => {
  const t = await session(tc)
  const shutdown = new AbortController()
  const worker = workerOf(t, { shutdown: shutdown.signal })
  const slow = gate.hold((req) => stageOf(req) === 'executor')
  try {
    const running = deliver(worker, TURN)
    await slow.arrived
    await until('the plan is on record', async () =>
      Boolean((await latestRunOfTurn(t.paths, 's1', 1))?.snapshot?.plan),
    )
    assert.equal(worker.running(), 1)
    shutdown.abort()
    // At its next renew.
    await t.time.advance(Math.floor(TTL / 3) + 100)
    const verdict = await running
    assert.deepEqual([verdict.kind, verdict.kind === 'busy' && verdict.delayMs], ['busy', 0])
    assert.equal(slow.released, false, 'given up while the model had not answered')
    await worker.idle()
    assert.equal((await phaseDoc(t))?.attempts, 0, 'not counted against the turn')
    assert.equal((await turn(t))?.status, undefined, 'the turn is not over')
    const refused = await deliver(worker, TURN)
    assert.deepEqual([refused.kind, refused.kind === 'busy' && refused.delayMs], ['busy', 0])
    assert.equal((await phaseDoc(t))?.attempts, 0)
    // Another worker takes the message: at once (the lease was let go), from the journal.
    const waited = t.time.elapsed()
    assert.deepEqual(await deliver(workerOf(t), TURN), { kind: 'done', status: 'completed' })
    assert.equal(t.time.elapsed(), waited, 'no wait for the lease: it never slept')
  } finally {
    slow.release()
  }
})

it('a worker that is full says busy: the message comes back, nothing is counted', async (tc) => {
  const t = await session(tc)
  const worker = workerOf(t, { maxConcurrentTurns: 1 })
  const slow = gate.hold((req) => stageOf(req) === 'executor')
  try {
    const first = deliver(worker, TURN)
    await slow.arrived
    assert.equal(worker.running(), 1)
    const second = await deliver(worker, {
      task: 'child',
      sessionId: 's1',
      workflowId: 'subagent-s1-run-1-a',
      k: 0,
    })
    assert.equal(second.kind, 'busy')
    // A control message is never refused for the attempts that run.
    assert.equal((await deliver(worker, { task: 'timer', sessionId: 's1' })).kind, 'done')
    slow.release()
    assert.equal((await first).kind, 'done')
    assert.equal((await phaseDoc(t))?.attempts, 1)
  } finally {
    slow.release()
  }
})

// Lesson 6: a poison message cannot loop for ever. One that keeps failing comes back more and
// more slowly, up to a bound - and the queue's own dead-letter policy ends it (queue.test.ts).
it('a control message that keeps failing comes back more slowly each time, to a bound', async (tc) => {
  const t = await session(tc)
  const lines: Record<string, unknown>[] = []
  const worker = workerOf(t, {
    log: { ...silentLogger, error: (message, fields) => void lines.push({ message, ...fields }) },
  })
  t.swarm.sweep = async () => {
    throw new Error('AccessDeniedException: arn:aws:iam::123456789012:role/swarm-worker')
  }
  const delays: number[] = []
  for (const receiveCount of [1, 2, 3, 12, 50]) {
    const verdict = await deliver(worker, { task: 'sweep' }, { receiveCount })
    assert.equal(verdict.kind, 'retry')
    if (verdict.kind === 'retry') {
      delays.push(verdict.delayMs)
      assert.ok(!/arn:|AccessDenied/.test(verdict.reason))
    }
  }
  assert.deepEqual(delays, [1000, 2000, 4000, MAX_BACKOFF_MS, MAX_BACKOFF_MS])
  // The log has the reason.
  assert.match(String(lines[0]?.error), /AccessDenied/)
})
