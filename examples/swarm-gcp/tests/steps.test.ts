// An attempt's work (src/steps.ts): the real core (@dudko.dev/agent) against the scripted
// OpenAI-compatible model, with every hook on the session's documents in the Firestore emulator.
// What examples/swarm's integration tests prove on Temporal and Postgres: a phase end to end, a
// lost result, parking, a stop, a refusal, an attempt that gives its run up at its deadline - and
// the two fences against an attempt that is gone and does not know it (mirrors examples/swarm's
// tests/integration/zombie.test.ts): superseded before its first snapshot, fenced out of its run
// after it - both only once its lease RAN OUT. An attempt that is alive is never touched: a second
// delivery of its task is told `busy`.
import assert from 'node:assert/strict'
import { after, before, test, type TestContext } from 'node:test'
import { tool } from 'ai'
import { z } from 'zod'
import { agentSetupFromEnv } from '../src/agent-config.ts'
import { runtimeConfig } from '../src/config.ts'
import {
  eventsAfter,
  latestRunOfTurn,
  loadJournal,
  loadRun,
  SUPERSEDED_FENCE,
} from '../src/store.ts'
import {
  AttemptBusy,
  AttemptMoved,
  runTurnPhase,
  TurnRefused,
  type IStepDeps,
} from '../src/steps.ts'
import {
  startLocalOpenAI,
  systemOf,
  toolResults,
  userOf,
  type IChatRequest,
  type ILocalOpenAI,
  type IScriptedReply,
} from '../../../packages/agent/tests/helpers/openai-server.ts'
import { useLeaseTime, type ILeaseTime } from '../../../packages/agent/tests/helpers/lease-time.ts'
import { closeStores, message, OPTIONS, SKIP, testSwarm, type ITestSwarm } from './helpers/store.ts'

const it = (name: string, fn: () => Promise<void>) => test(name, { skip: SKIP }, fn)

let llm: ILocalOpenAI
const written: string[] = []
// How long the write tool takes (a tool call in flight).
let toolDelayMs = 0
// The write tool waits for this while it is set (a tool call in flight until the test says).
let toolGate: Promise<void> | undefined
const holdTool = (): (() => void) => {
  let open!: () => void
  toolGate = new Promise<void>((r) => (open = r))
  return () => {
    toolGate = undefined
    open()
  }
}
// Per test: how the model answers (a request -> a reply, or undefined for the default).
let override: ((req: IChatRequest) => IScriptedReply | undefined) | undefined

const stageOf = (req: IChatRequest): string => {
  const s = systemOf(req)
  if (s.includes('You are the Planner')) return 'planner'
  if (s.includes('You are the Replanner')) return 'replanner'
  if (s.includes('You are the Synthesizer')) return 'synthesizer'
  return 'executor'
}

const plan = JSON.stringify({
  thought: 't',
  steps: [{ id: 'a', description: 'a', expectedOutcome: 'a', suggestedTools: [] }],
})

before(async () => {
  llm = await startLocalOpenAI((req) => {
    const o = override?.(req)
    if (o) return o
    const stage = stageOf(req)
    if (stage === 'planner') return { text: plan }
    if (stage === 'replanner')
      return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
    if (stage === 'synthesizer')
      return { text: `final: ${userOf(req).includes('wrote') ? 'written' : 'none'}` }
    const note = /note: ([a-z]+)/.exec(userOf(req))?.[1]
    if (note && toolResults(req).length === 0) {
      return { toolCalls: [{ name: 'write_note', args: { text: note } }] }
    }
    return { text: `results: ${toolResults(req).join(' | ')}` }
  })
})

after(async () => {
  await llm?.close()
  await closeStores()
})

const writeNote = tool({
  description: 'Write a note (a write).',
  inputSchema: z.object({ text: z.string() }),
  execute: async ({ text }) => {
    written.push(text)
    if (toolDelayMs) await new Promise((r) => setTimeout(r, toolDelayMs))
    if (toolGate) await toolGate
    return `wrote ${text}`
  },
})

const depsOf = (t: ITestSwarm, env: Record<string, string> = {}): IStepDeps => {
  const vars = {
    AGENT_PROVIDER_TYPE: 'openai-compatible',
    AGENT_BASE_URL: llm.baseURL,
    AGENT_API_KEY: 'not-a-real-key',
    AGENT_MODEL: 'scripted',
    AGENT_LOG_LEVEL: 'none',
    AGENT_COMPACTION: 'off',
    AGENT_MAX_ITERATIONS: '4',
    AGENT_MAX_STEPS_PER_TASK: '4',
    LEASE_TTL_MS: '1000',
    EVENT_FLUSH_MS: '10',
    ...env,
  }
  return {
    port: (sessionId) => t.swarm.port(sessionId),
    setup: agentSetupFromEnv(vars, { tools: { write_note: writeNote } }),
    runtime: runtimeConfig(vars),
  }
}

const session = async (text: string): Promise<ITestSwarm> => {
  const t = testSwarm({ leaseTtlMs: 1000, realClock: true })
  await t.swarm.create('s1', OPTIONS, 0, message(text))
  return t
}

const writes = (text: string): number => written.filter((w) => w === text).length

const viewOf = async (t: ITestSwarm) => {
  const v = await t.swarm.view('s1')
  assert.ok(v.ok)
  return v.value
}

it('a phase end to end: the run in Firestore, its outcome taken; a second run of it does nothing', async () => {
  const t = await session('note: alpha')
  const deps = depsOf(t)
  assert.deepEqual(await runTurnPhase(deps, 's1', 1, 0), { status: 'completed' })
  assert.equal(writes('alpha'), 1)
  const v = await viewOf(t)
  assert.equal(v.turns[0]?.status, 'completed')
  assert.equal(v.turns[0]?.text, 'final: written')
  const row = (await latestRunOfTurn(t.paths, 's1', 1))!
  assert.equal(row.snapshot?.status, 'complete')
  assert.match(row.runId, /^run-[0-9a-f]{32}$/)
  // The stream: turn.started first, the run's events in order, turn.ended last.
  const events = (await eventsAfter(t.paths, 's1', { turn: 0, attempt: 0, seq: 0 }, 1000)).map(
    (r) => (JSON.parse(r.json) as { type: string }).type,
  )
  assert.equal(events[0], 'turn.started')
  assert.equal(events.at(-1), 'turn.ended')
  assert.ok(events.includes('run.completed') || events.length > 5, events.join(','))
  // The journal: every model response and the tool's result, in the order they were made.
  const journal = await loadJournal(t.paths, 's1', row.runId)
  assert.ok(journal.length >= 4, `${journal.length} entries`)
  assert.ok(journal.some((e) => e.kind === 'tool'))
  assert.deepEqual(
    journal.map((e) => e.at),
    [...journal.map((e) => e.at)].sort((a, b) => a - b),
    'in the order they were appended',
  )
  // The lease is let go.
  assert.equal((await t.paths.lease('s1', row.runId).get()).exists, false)
  const before = llm.requests.length
  // Cloud Tasks delivers the task again (its answer was lost): applied already, nothing runs.
  assert.deepEqual(await runTurnPhase(deps, 's1', 1, 0), { status: 'completed' })
  assert.equal(llm.requests.length, before)
  assert.equal(writes('alpha'), 1)
})

it('the outcome was lost before it reached the session: the retry returns it from the snapshot, no call made', async () => {
  const t = await session('note: beta')
  const deps = depsOf(t)
  // The first attempt ran the turn, but its report never arrived.
  const real = deps.port('s1')
  let dropped = false
  const lossy = {
    ...real,
    turnOutcome: async (...args: Parameters<typeof real.turnOutcome>) => {
      if (!dropped) {
        dropped = true
        throw new Error('Firestore could not be reached')
      }
      return real.turnOutcome(...args)
    },
  }
  await assert.rejects(
    runTurnPhase({ ...deps, port: () => lossy }, 's1', 1, 0),
    /could not be reached/,
  )
  assert.equal(writes('beta'), 1)
  const before = llm.requests.length
  assert.deepEqual(await runTurnPhase(deps, 's1', 1, 0), { status: 'completed' })
  assert.equal(llm.requests.length, before, 'no model call')
  assert.equal(writes('beta'), 1)
})

it('parking: ask-writes parks the phase; the answers resume the same run in the next one; the write runs once', async () => {
  const t = await session('note: gamma')
  const deps = depsOf(t, { AGENT_TOOL_APPROVAL: 'ask-writes' })
  assert.deepEqual(await runTurnPhase(deps, 's1', 1, 0), { status: 'parked' })
  assert.equal(writes('gamma'), 0)
  const v = await viewOf(t)
  assert.ok(v.parked)
  const item = v.parked.requests[0]!
  assert.equal(item.kind, 'approval')
  await t.swarm.answer('s1', { requestId: item.requestId, value: { approved: true }, at: 1 })
  const resumes = llm.requests.length
  assert.deepEqual(await runTurnPhase(deps, 's1', 1, 1), { status: 'completed' })
  assert.equal(writes('gamma'), 1)
  const planner = llm.requests.slice(resumes).filter((r) => stageOf(r) === 'planner')
  assert.equal(planner.length, 0, 'the resume replays: the planner is not asked again')
  const row = (await latestRunOfTurn(t.paths, 's1', 1))!
  assert.equal(row.snapshot?.attempt, 2, 'the same run, one attempt on')
})

it('a stop reaches the running attempt through its heartbeat: the run is cancelled, the phase stopped', async () => {
  const t = await session('note: delta')
  override = (req) => (stageOf(req) === 'executor' ? { text: 'slow', delayMs: 4000 } : undefined)
  try {
    const run = runTurnPhase(depsOf(t), 's1', 1, 0)
    setTimeout(() => void t.swarm.stop('s1', { at: 1 }), 600)
    const t0 = Date.now()
    assert.deepEqual(await run, { status: 'stopped' })
    assert.ok(Date.now() - t0 < 3500, 'before the slow answer')
    const row = (await latestRunOfTurn(t.paths, 's1', 1))!
    assert.equal(row.snapshot?.status, 'cancelled')
    assert.equal((await viewOf(t)).turns[0]?.status, 'stopped')
  } finally {
    override = undefined
  }
})

it('a refusal (the provider refuses the key) is a TurnRefused: the task is not retried', async () => {
  const t = await session('hello')
  override = (req) => (stageOf(req) === 'executor' ? { status: 401, text: 'bad key' } : undefined)
  try {
    await assert.rejects(
      runTurnPhase(depsOf(t), 's1', 1, 0),
      (err: unknown) => err instanceof TurnRefused,
    )
  } finally {
    override = undefined
  }
})

it('an attempt that reaches its deadline gives its run up: nothing more is written, the lease is let go, the next attempt resumes from the journal', async () => {
  const t = await session('note: eta')
  let slow = true
  // The synthesizer's answer comes late: the write has run and is on record by then.
  override = (req) => {
    if (stageOf(req) === 'synthesizer' && slow) {
      slow = false
      return { text: 'late', delayMs: 3000 }
    }
    return undefined
  }
  try {
    const deps = depsOf(t)
    const moved = new AbortController()
    setTimeout(() => moved.abort(new Error('the attempt timed out (TURN_TIMEOUT_MS)')), 900)
    const t0 = Date.now()
    await assert.rejects(
      runTurnPhase(deps, 's1', 1, 0, moved.signal),
      (err: unknown) => err instanceof AttemptMoved && /timed out/.test(err.message),
    )
    assert.ok(Date.now() - t0 < 2500, 'at its next renew, not at the slow answer')
    assert.equal(writes('eta'), 1)
    const row = (await latestRunOfTurn(t.paths, 's1', 1))!
    assert.notEqual(row.snapshot?.status, 'complete')
    assert.notEqual(row.snapshot?.status, 'cancelled', 'given up, not stopped')
    assert.equal((await t.paths.lease('s1', row.runId).get()).exists, false, 'the lease is let go')
    assert.equal((await viewOf(t)).status, 'running', "the turn is still the session's")
    // The task is delivered again: at once (no lease to wait out), and nothing is done twice.
    // "At once" is what the attempt DID, not a time: its first try at the lease took it.
    const before = llm.requests.length
    const tries: boolean[] = []
    const watched: IStepDeps = {
      ...deps,
      port: (sessionId) => {
        const port = deps.port(sessionId)
        return {
          ...port,
          leaseAcquire: async (runId, owner, ttlMs) => {
            const got = await port.leaseAcquire(runId, owner, ttlMs)
            tries.push(got)
            return got
          },
        }
      },
    }
    assert.deepEqual(await runTurnPhase(watched, 's1', 1, 0), { status: 'completed' })
    assert.deepEqual(tries, [true], 'no wait for the lease: taken at the first try')
    assert.equal(writes('eta'), 1, 'the write is answered from the journal')
    const again = llm.requests.slice(before)
    assert.equal(again.filter((r) => stageOf(r) === 'planner').length, 0)
    assert.equal(again.filter((r) => stageOf(r) === 'executor').length, 0)
    assert.equal((await latestRunOfTurn(t.paths, 's1', 1))!.snapshot?.attempt, 2)
  } finally {
    override = undefined
  }
})

// An attempt that is GONE while its work is still in flight - its process paused (SIGSTOP, a VM
// frozen), cut off from Firestore: nothing of it reaches the store until it wakes. Here: its port
// answers nothing while `frozen`.
const pausable = (t: ITestSwarm, deps: IStepDeps) => {
  let gate: Promise<void> | undefined
  let open: (() => void) | undefined
  const port: IStepDeps['port'] = (sessionId) =>
    new Proxy(deps.port(sessionId), {
      get: (target, prop) => {
        const fn = (target as unknown as Record<string | symbol, unknown>)[prop]
        if (typeof fn !== 'function') return fn
        return async (...args: unknown[]) => {
          if (gate) await gate
          return (fn as (...a: unknown[]) => unknown).apply(target, args)
        }
      },
    })
  return {
    deps: { ...deps, port },
    pause: (): void => {
      gate = new Promise<void>((r) => (open = r))
    },
    wake: (): void => {
      gate = undefined
      open?.()
    },
  }
}

it('an attempt that died BEFORE its first snapshot is superseded once its lease ran out: its write never runs, the turn ends once', async () => {
  const t = await session('note: epsilon')
  let first = true
  // The first attempt's planner answer comes late, and the attempt is paused before it.
  override = (req) => {
    if (stageOf(req) === 'planner' && first) {
      first = false
      return { text: plan, delayMs: 2500 }
    }
    return undefined
  }
  try {
    const deps = depsOf(t)
    const dead = pausable(t, deps)
    const zombie = runTurnPhase(dead.deps, 's1', 1, 0).then(
      (r) => ({ ok: r }),
      (err: unknown) => ({ err }),
    )
    // Its run is bound (the lease's acquire), its planner call out.
    for (let i = 0; i < 200 && !(await latestRunOfTurn(t.paths, 's1', 1)); i++) {
      await new Promise((r) => setTimeout(r, 20))
    }
    const r1 = (await latestRunOfTurn(t.paths, 's1', 1))!
    assert.equal(r1.runNo, 1)
    dead.pause()
    // The retry: run 1 has no plan, and its holder renews no more - superseded once the lease
    // ran out; the turn's run 2 does the work.
    const t0 = Date.now()
    assert.deepEqual(await runTurnPhase(deps, 's1', 1, 0), { status: 'completed' })
    assert.ok(Date.now() - t0 >= 500, 'it waited for the lease to run out')
    const r2 = (await latestRunOfTurn(t.paths, 's1', 1))!
    assert.equal(r2.runNo, 2)
    assert.equal(writes('epsilon'), 1)
    // Run 1 is fenced off for good, whatever its attempt does first when it wakes: its journal
    // takes nothing more (so no tool call of it can start).
    assert.equal(
      ((await t.paths.run('s1', r1.runId).get()).data() as { fence: number }).fence,
      SUPERSEDED_FENCE,
    )
    assert.equal(
      await deps.port('s1').appendJournal(r1.runId, {
        id: 'a1:tool:late',
        position: 'late',
        attempt: 1,
        at: 1,
        kind: 'tool',
      } as never),
      false,
    )
    // The paused attempt wakes: its first write is refused (or its first event batch answers
    // stop: the phase it runs is over), it stops before any tool call runs.
    dead.wake()
    const late = await zombie
    if ('err' in late) {
      assert.match(
        String((late.err as Error).message),
        /may not append|lost the run|left this attempt/,
      )
    } else {
      assert.deepEqual(late.ok, { status: 'completed' }, 'it reports nothing of its own')
    }
    assert.equal(writes('epsilon'), 1, 'the superseded attempt wrote nothing')
    assert.equal(await loadRun(t.paths, 's1', r1.runId), null, 'it put nothing on record')
    const v = await viewOf(t)
    assert.equal(v.turns.length, 1)
    assert.equal(v.turns[0]?.runId, r2.runId)
  } finally {
    override = undefined
  }
})

it('an attempt that died AFTER its plan loses the run once its lease ran out: the retry resumes it, the write runs once', async () => {
  const t = await session('note: zeta')
  let slow = true
  // The first attempt hangs in its executor call (after the plan is on record), and is paused.
  override = (req) => {
    if (stageOf(req) === 'executor' && slow && toolResults(req).length === 0) {
      slow = false
      return { toolCalls: [{ name: 'write_note', args: { text: 'zeta' } }], delayMs: 2500 }
    }
    return undefined
  }
  try {
    const deps = depsOf(t)
    const dead = pausable(t, deps)
    const zombie = runTurnPhase(dead.deps, 's1', 1, 0).then(
      (r) => ({ ok: r }),
      (err: unknown) => ({ err: err as Error }),
    )
    for (let i = 0; i < 300 && !(await latestRunOfTurn(t.paths, 's1', 1))?.snapshot?.plan; i++) {
      await new Promise((r) => setTimeout(r, 20))
    }
    dead.pause()
    // The retry: the run has a plan - a resume, once the holder's lease ran out.
    const retry = await runTurnPhase(deps, 's1', 1, 0)
    assert.deepEqual(retry, { status: 'completed' })
    dead.wake()
    const late = await zombie
    assert.ok('err' in late, 'the attempt that lost the run failed')
    assert.match(late.err.message, /lease|lost the run|left this attempt|may not append/i)
    assert.equal(writes('zeta'), 1, 'the write ran once')
    const row = (await latestRunOfTurn(t.paths, 's1', 1))!
    assert.equal(row.runNo, 1, 'the same run, resumed')
    assert.equal(row.snapshot?.status, 'complete')
    assert.equal(row.snapshot?.attempt, 2)
    // The resume took the run by its fence: from then on attempt 1 writes nothing.
    assert.equal(row.fence, 2)
    assert.equal(
      await deps.port('s1').appendJournal(row.runId, {
        id: 'a1:tool:late',
        position: 'late',
        attempt: 1,
        at: 1,
        kind: 'tool',
      } as never),
      false,
    )
    // And nothing of attempt 1 is in the stream after the resume took the run.
    const attempts = (
      await eventsAfter(t.paths, 's1', { turn: 1, attempt: 1, seq: 2147483647 }, 1000)
    ).map((r) => r.cursor.attempt)
    assert.ok(attempts.every((a) => a >= 2))
  } finally {
    override = undefined
  }
})

// The review's H1. A task is delivered at least once - and now and then twice, while the first
// delivery's attempt is alive and well. The second must not touch it.
it('a second delivery while a tool call is in flight is told busy: the attempt goes on, the tool ran once, nothing was fenced', async () => {
  const t = await session('note: theta')
  toolDelayMs = 2500
  try {
    const deps = depsOf(t)
    const first = runTurnPhase(deps, 's1', 1, 0)
    for (let i = 0; i < 300 && writes('theta') === 0; i++) {
      await new Promise((r) => setTimeout(r, 10))
    }
    assert.equal(writes('theta'), 1, 'the tool call is in flight')
    // Longer than a lease's TTL: the holder renews all the while.
    const t0 = Date.now()
    await assert.rejects(runTurnPhase(deps, 's1', 1, 0), AttemptBusy)
    assert.ok(Date.now() - t0 >= 1000, 'it waited a lease out before it called the holder alive')
    assert.deepEqual(await first, { status: 'completed' })
    assert.equal(writes('theta'), 1, 'the write ran once')
    const row = (await latestRunOfTurn(t.paths, 's1', 1))!
    assert.equal(row.runNo, 1)
    assert.equal(row.snapshot?.attempt, 1, 'one attempt')
    assert.equal(row.fence, 0, 'never fenced')
    const v = await viewOf(t)
    assert.equal(v.turns[0]?.status, 'completed')
    assert.equal(v.turns[0]?.text, 'final: written')
    // The duplicate comes back once more: the phase has its outcome.
    assert.deepEqual(await runTurnPhase(deps, 's1', 1, 0), { status: 'completed' })
    assert.equal(writes('theta'), 1)
  } finally {
    toolDelayMs = 0
  }
})

it('a second delivery while the first is still in its planner call is told busy: the run is not superseded', async () => {
  const t = await session('note: iota')
  let first = true
  override = (req) => {
    if (stageOf(req) === 'planner' && first) {
      first = false
      return { text: plan, delayMs: 2500 }
    }
    return undefined
  }
  try {
    const deps = depsOf(t)
    const before = llm.requests.length
    const slow = runTurnPhase(deps, 's1', 1, 0)
    for (let i = 0; i < 200 && !(await latestRunOfTurn(t.paths, 's1', 1)); i++) {
      await new Promise((r) => setTimeout(r, 20))
    }
    const r1 = (await latestRunOfTurn(t.paths, 's1', 1))!
    await assert.rejects(runTurnPhase(deps, 's1', 1, 0), AttemptBusy)
    assert.deepEqual(await slow, { status: 'completed' })
    const row = (await latestRunOfTurn(t.paths, 's1', 1))!
    assert.equal(row.runId, r1.runId, 'the same run: nothing superseded it')
    assert.equal(row.runNo, 1)
    assert.equal(row.snapshot?.status, 'complete')
    assert.equal(writes('iota'), 1)
    const planners = llm.requests.slice(before).filter((r) => stageOf(r) === 'planner')
    assert.equal(planners.length, 1, 'one planner call: the duplicate ran nothing')
  } finally {
    override = undefined
  }
})

// --- the lease on virtual time -------------------------------------------------------------------

// The core's lease timers on the test's time (its own seam), and the attempt's clock and the
// store's on the same: a renew happens exactly when the test moves the time a third of the TTL on,
// with nothing slept. Whatever else runs (the model, Firestore) runs at its own pace and is waited
// for.
const TTL = 1000
const THIRD = Math.floor(TTL / 3)

interface IVirtual {
  t: ITestSwarm
  time: ILeaseTime
  // Moves the time on by `ms` and waits for the renew that falls due to have been answered.
  advance: (ms: number) => Promise<void>
}

const until = async (what: string, ok: () => boolean, ms = 30_000): Promise<void> => {
  const end = Date.now() + ms
  while (!ok()) {
    if (Date.now() > end) throw new Error(`timed out waiting: ${what}`)
    await new Promise((r) => setTimeout(r, 5))
  }
}

const virtualSession = async (tc: TestContext, text: string): Promise<IVirtual> => {
  const time = useLeaseTime(tc)
  const t = testSwarm({ leaseTtlMs: TTL })
  await t.swarm.create('s1', OPTIONS, 0, message(text))
  return {
    t,
    time,
    advance: async (ms) => {
      // A renew the core makes is answered, then the core sets its next renew and its expiry.
      const before = time.set
      t.clock.now += ms
      time.tick(ms)
      await until('the renew was answered', () => time.set >= before + 2 || time.running === 0)
    },
  }
}

// Firestore would not answer a heartbeat: contention that outlived the transaction's retries (it
// names the project: the core and a client must not see that).
const contention = (): Error =>
  Object.assign(
    new Error(
      '10 ABORTED: Too much contention on these documents. Please try again. projects/demo-secret-project/databases/swarm',
    ),
    { code: 10, details: 'Too much contention on these documents.', metadata: {} },
  )

const flakyHeartbeat = (
  v: IVirtual,
  deps: IStepDeps,
  fail: () => boolean,
  seen: { ok: number[]; refused: number[] },
): IStepDeps => ({
  ...deps,
  clock: () => v.t.clock.now,
  port: (sessionId) => {
    const port = deps.port(sessionId)
    return {
      ...port,
      heartbeat: async (...args: Parameters<typeof port.heartbeat>) => {
        const at = v.t.clock.now
        if (fail()) {
          seen.refused.push(at)
          throw contention()
        }
        const answer = await port.heartbeat(...args)
        seen.ok.push(at)
        return answer
      },
    }
  },
})

// Review H3: a renew the store does not ANSWER says nothing about who holds the lease. The core
// takes a renew that throws as a lost lease: without the tolerance, one second of Firestore
// contention would abort a healthy run, spend an attempt, and run its in-flight tool call again.
test(
  'a renew the store does not answer (contention) does not lose the run: the last answer stands, the attempt goes on, its tool runs once',
  { skip: SKIP },
  async (tc) => {
    const v = await virtualSession(tc, 'note: mu')
    const open = holdTool()
    try {
      let failing = 0
      const seen = { ok: [] as number[], refused: [] as number[] }
      const deps = flakyHeartbeat(
        v,
        depsOf(v.t),
        () => {
          if (failing <= 0) return false
          failing -= 1
          return true
        },
        seen,
      )
      const run = runTurnPhase(deps, 's1', 1, 0)
      await until('the tool call is in flight', () => writes('mu') === 1)
      // A renew gets no answer; the next one is answered again - and so, twice over.
      for (let round = 0; round < 2; round++) {
        failing = 1
        await v.advance(THIRD)
        await v.advance(THIRD)
      }
      assert.equal(seen.refused.length, 2, 'two renews were not answered by the store')
      assert.equal(seen.ok.length, 2, 'and the ones after them were')
      open()
      assert.deepEqual(await run, { status: 'completed' })
      assert.equal(writes('mu'), 1, 'the tool ran once')
      const row = (await latestRunOfTurn(v.t.paths, 's1', 1))!
      assert.equal(row.snapshot?.attempt, 1, 'one attempt: the run was never given up')
      assert.equal(row.fence, 0)
    } finally {
      open()
    }
  },
)

test(
  'a store that answers no renew does lose the run - within one TTL of the last write it confirmed, and saying nothing of Google',
  { skip: SKIP },
  async (tc) => {
    const v = await virtualSession(tc, 'note: nu')
    const open = holdTool()
    try {
      let failing = false
      const seen = { ok: [] as number[], refused: [] as number[] }
      const deps = flakyHeartbeat(v, depsOf(v.t), () => failing, seen)
      let ended = false
      const run = runTurnPhase(deps, 's1', 1, 0)
        .then(
          (r) => ({ ok: r }),
          (err: unknown) => ({ err: err as Error }),
        )
        .finally(() => {
          ended = true
        })
      await until('the tool call is in flight', () => writes('nu') === 1)
      // One renew answered (the last write the store confirmed), then none.
      await v.advance(THIRD)
      assert.equal(seen.ok.length, 1, 'a renew was answered')
      failing = true
      for (let i = 0; i < 4 && !ended; i++) await v.advance(THIRD)
      await until('the attempt gave the run up', () => ended, 10_000)
      const lost = await run
      assert.ok('err' in lost, 'the attempt gave the run up')
      assert.match(lost.err.message, /left this attempt/)
      assert.doesNotMatch(lost.err.message, /demo-secret-project|ABORTED|contention/)
      // The renew that was not tolerated is the last one asked: the run was given up then - less
      // than one TTL after the last write, the earliest another delivery could take the run.
      const lastOk = seen.ok.at(-1)!
      const gaveUp = seen.refused.at(-1)!
      assert.ok(gaveUp - lastOk < TTL, `given up ${gaveUp - lastOk} ms after the last write`)
      assert.ok(gaveUp + THIRD - lastOk >= TTL, 'and not before it had to')
      assert.equal(seen.refused.length, 3, 'two unanswered renews were tolerated before that')
      assert.equal(writes('nu'), 1)
    } finally {
      open()
    }
  },
)

// Of the same class as H3: a limiter bucket Firestore could not serve refused the model call (the
// core takes a throw of `beforeModelCall` as a refusal) - and a refusal fails the turn at once,
// with no retry. It said nothing about the limit: the attempt failed, and is tried again.
it('a limiter bucket Firestore could not serve is not a refusal: the attempt fails and the next one runs the turn', async () => {
  const t = await session('hello')
  let failing = true
  const base = depsOf(t, { LIMITER_REFILL_PER_SECOND: '1000' })
  const deps: IStepDeps = {
    ...base,
    take: async (bucket, cost, cfg) => {
      if (failing) throw contention()
      return t.swarm.take(bucket, cost, cfg)
    },
  }
  await assert.rejects(runTurnPhase(deps, 's1', 1, 0), (err: unknown) => {
    assert.ok(!(err instanceof TurnRefused), `not a refusal: ${String(err)}`)
    assert.doesNotMatch(String(err), /demo-secret-project|ABORTED|contention/)
    return true
  })
  failing = false
  assert.deepEqual(await runTurnPhase(deps, 's1', 1, 0), { status: 'completed' })
  // A limit that is really reached is still a refusal.
  const u = await session('hello')
  await assert.rejects(
    runTurnPhase(
      {
        ...depsOf(u, {
          LIMITER_REFILL_PER_SECOND: '0.001',
          LIMITER_CAPACITY: '1',
          LIMITER_MAX_WAIT_MS: '0',
        }),
        take: (bucket, cost, cfg) => u.swarm.take(bucket, cost, cfg),
      },
      's1',
      1,
      0,
    ),
    TurnRefused,
  )
})
