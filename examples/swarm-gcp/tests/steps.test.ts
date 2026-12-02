// An attempt's work (src/steps.ts): the real core (@dudko.dev/agent) against the scripted
// OpenAI-compatible model, with every hook on the session's documents in the Firestore emulator.
// What examples/swarm's integration tests prove on Temporal and Postgres: a phase end to end, a
// lost result, parking, a stop, a refusal, an attempt that gives its run up at its deadline - and
// the two fences against an attempt that is gone and does not know it (mirrors examples/swarm's
// tests/integration/zombie.test.ts): superseded before its first snapshot, fenced out of its run
// after it - both only once its lease RAN OUT. An attempt that is alive is never touched: a second
// delivery of its task is told `busy`.
//
// No test here waits on, or races, the clock (helpers/time.ts): the core's lease timers, the
// lease's clock in Firestore, the attempt's clock and its wait for a lease are one time the test
// moves; a slow model is a call the test holds at a gate; a tool call in flight is one it holds.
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
  type ISessionPort,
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
import { closeStores, message, OPTIONS, SKIP, testSwarm, type ITestSwarm } from './helpers/store.ts'
import { startGate, until, virtualTime, type IGate, type IVirtualTime } from './helpers/time.ts'

const it = (name: string, fn: (tc: TestContext) => Promise<void>) => test(name, { skip: SKIP }, fn)

let llm: ILocalOpenAI
// In front of the model: a call is "slow" for as long as the test holds it (helpers/time.ts).
let gate: IGate
const written: string[] = []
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
const TTL = 1000
const THIRD = Math.floor(TTL / 3)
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
  gate = await startGate(llm.baseURL)
})

after(async () => {
  await gate?.close()
  await llm?.close()
  await closeStores()
})

const writeNote = tool({
  description: 'Write a note (a write).',
  inputSchema: z.object({ text: z.string() }),
  execute: async ({ text }) => {
    written.push(text)
    if (toolGate) await toolGate
    return `wrote ${text}`
  },
})

// Every test runs on a clock it moves itself: the core's lease timers, the lease's clock in
// Firestore and an attempt's clock and wait are all on it.
interface ICase extends ITestSwarm {
  time: IVirtualTime
}

const depsOf = (t: ICase, env: Record<string, string> = {}): IStepDeps => {
  const vars = {
    AGENT_PROVIDER_TYPE: 'openai-compatible',
    AGENT_BASE_URL: gate.baseURL,
    AGENT_API_KEY: 'not-a-real-key',
    AGENT_MODEL: 'scripted',
    AGENT_LOG_LEVEL: 'none',
    AGENT_COMPACTION: 'off',
    AGENT_MAX_ITERATIONS: '4',
    AGENT_MAX_STEPS_PER_TASK: '4',
    LEASE_TTL_MS: String(TTL),
    EVENT_FLUSH_MS: '10',
    ...env,
  }
  return {
    port: (sessionId) => t.time.tracked(t.swarm.port(sessionId)),
    setup: agentSetupFromEnv(vars, { tools: { write_note: writeNote } }),
    runtime: runtimeConfig(vars),
    clock: () => t.time.clock.now,
    sleep: t.time.sleep,
  }
}

// `stepMs`: how far one move of the clock goes at most (every renew that falls due on the way runs
// and is answered before the next move).
const session = async (
  tc: TestContext,
  text: string,
  stepMs = Math.floor(TTL / 12),
): Promise<ICase> => {
  const time = virtualTime(tc, stepMs)
  const t = testSwarm({ leaseTtlMs: TTL, time })
  await t.swarm.create('s1', OPTIONS, 0, message(text))
  return { ...t, time }
}

const writes = (text: string): number => written.filter((w) => w === text).length

const viewOf = async (t: ITestSwarm) => {
  const v = await t.swarm.view('s1')
  assert.ok(v.ok)
  return v.value
}

it('a phase end to end: the run in Firestore, its outcome taken; a second run of it does nothing', async (tc) => {
  const t = await session(tc, 'note: alpha')
  const deps = depsOf(t)
  assert.deepEqual(await runTurnPhase(deps, 's1', 1, 0), { status: 'completed' })
  assert.equal(writes('alpha'), 1)
  const v = await viewOf(t)
  assert.equal(v.turns[0]?.status, 'completed')
  assert.equal(v.turns[0]?.text, 'final: written')
  // The next turn reads what this one did (the runner's record); the answer shown is as said.
  assert.deepEqual(v.history.at(-1), {
    role: 'assistant',
    content: 'final: written\n[done: write_note]',
  })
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

it('the outcome was lost before it reached the session: the retry returns it from the snapshot, no call made', async (tc) => {
  const t = await session(tc, 'note: beta')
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

it('parking: ask-writes parks the phase; the answers resume the same run in the next one; the write runs once', async (tc) => {
  const t = await session(tc, 'note: gamma')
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

// "Before the slow answer" is what the attempt did, not a time: the executor's answer is held at
// the gate, and the stop comes with the answer of the attempt's next renew (or of an event batch,
// which renews too) - the model never answered.
it('a stop reaches the running attempt through its heartbeat: the run is cancelled, the phase stopped', async (tc) => {
  const t = await session(tc, 'note: delta')
  // The executor's answer does not come until the test lets it.
  const slow = gate.hold((req) => stageOf(req) === 'executor')
  try {
    // What the session answered the attempt's renews and batches: whether to stop.
    const answers: { via: string; stop: boolean }[] = []
    const deps = depsOf(t)
    const watched: IStepDeps = {
      ...deps,
      port: (sessionId) => {
        const port = deps.port(sessionId)
        return {
          ...port,
          heartbeat: async (...args: Parameters<typeof port.heartbeat>) => {
            const answer = await port.heartbeat(...args)
            answers.push({ via: 'heartbeat', stop: answer.stop })
            return answer
          },
          appendEvents: async (...args: Parameters<typeof port.appendEvents>) => {
            const answer = await port.appendEvents(...args)
            answers.push({ via: 'batch', stop: answer.stop })
            return answer
          },
        }
      },
    }
    let ended = false
    const run = runTurnPhase(watched, 's1', 1, 0).finally(() => {
      ended = true
    })
    await slow.arrived
    const before = answers.length
    await t.swarm.stop('s1', { at: 1 })
    // The next renew (a third of the TTL on) answers stop, if no batch did before it.
    await t.time.advance(THIRD + 100)
    await until('the run ended', () => ended)
    assert.deepEqual(await run, { status: 'stopped' })
    assert.ok(
      answers.slice(0, before).every((a) => !a.stop),
      'nothing said stop before the stop was made',
    )
    assert.ok(
      answers.slice(before).some((a) => a.stop),
      'the stop came with a renew or batch answer',
    )
    assert.equal(slow.released, false, 'stopped while the model had not answered')
    const row = (await latestRunOfTurn(t.paths, 's1', 1))!
    assert.equal(row.snapshot?.status, 'cancelled')
    assert.equal((await viewOf(t)).turns[0]?.status, 'stopped')
  } finally {
    slow.release()
  }
})

it('a stop after a tool ran leaves what the turn did in the history', async (tc) => {
  const t = await session(tc, 'note: sigma')
  // The executor's call after the write does not come until the test lets it.
  const slow = gate.hold((req) => stageOf(req) === 'executor' && toolResults(req).length > 0)
  try {
    let ended = false
    const run = runTurnPhase(depsOf(t), 's1', 1, 0).finally(() => {
      ended = true
    })
    await slow.arrived
    assert.equal(writes('sigma'), 1)
    await t.swarm.stop('s1', { at: 1 })
    await t.time.advance(THIRD + 100)
    await until('the run ended', () => ended)
    assert.deepEqual(await run, { status: 'stopped' })
    assert.deepEqual((await viewOf(t)).history, [
      { role: 'user', content: 'note: sigma' },
      {
        role: 'assistant',
        content: '(The run was stopped before it answered.)\n[done: write_note]',
      },
    ])
  } finally {
    slow.release()
  }
})

it('a refusal (the provider refuses the key) is a TurnRefused: the task is not retried', async (tc) => {
  const t = await session(tc, 'hello')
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

// "At its next renew, not at the slow answer": the synthesizer's answer is held at the gate (it
// never comes while the attempt runs), and the attempt gives the run up when the time is moved
// on to its next renew.
it('an attempt that reaches its deadline gives its run up: nothing more is written, the lease is let go, the next attempt resumes from the journal', async (tc) => {
  const t = await session(tc, 'note: eta')
  // The synthesizer's answer is held: the write has run and is on record by then.
  const slow = gate.hold((req) => stageOf(req) === 'synthesizer')
  try {
    const deps = depsOf(t)
    const moved = new AbortController()
    let ended = false
    const run = runTurnPhase(deps, 's1', 1, 0, moved.signal)
      .then(
        (r) => ({ ok: r }),
        (err: unknown) => ({ err }),
      )
      .finally(() => {
        ended = true
      })
    await slow.arrived
    moved.abort(new Error('the attempt timed out (TURN_TIMEOUT_MS)'))
    // It gives the run up at its next renew - not when the model answers (it never does here).
    await t.time.advance(THIRD + 100)
    await until('the attempt gave the run up', () => ended)
    const gave = await run
    assert.ok('err' in gave && gave.err instanceof AttemptMoved, 'the attempt moved')
    assert.match((gave.err as Error).message, /timed out/)
    assert.equal(slow.released, false, 'given up while the model had not answered')
    assert.equal(writes('eta'), 1)
    const row = (await latestRunOfTurn(t.paths, 's1', 1))!
    assert.notEqual(row.snapshot?.status, 'complete')
    assert.notEqual(row.snapshot?.status, 'cancelled', 'given up, not stopped')
    assert.equal((await t.paths.lease('s1', row.runId).get()).exists, false, 'the lease is let go')
    assert.equal((await viewOf(t)).status, 'running', "the turn is still the session's")
    // The task is delivered again: at once (no lease to wait out), and nothing is done twice.
    // "At once" is what the attempt DID, not a time: its first try at the lease took it, and it
    // never slept.
    const before = llm.requests.length
    const waited = t.time.elapsed()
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
    assert.equal(t.time.elapsed(), waited, 'no wait for the lease: it never slept')
    assert.equal(writes('eta'), 1, 'the write is answered from the journal')
    const again = llm.requests.slice(before)
    assert.equal(again.filter((r) => stageOf(r) === 'planner').length, 0)
    assert.equal(again.filter((r) => stageOf(r) === 'executor').length, 0)
    assert.equal((await latestRunOfTurn(t.paths, 's1', 1))!.snapshot?.attempt, 2)
  } finally {
    slow.release()
  }
})

// An attempt that is GONE while its work is still in flight - its process paused (SIGSTOP, a VM
// frozen), cut off from Firestore: nothing of it reaches the store until it wakes. Here: its port
// answers nothing while `frozen`.
const pausable = (deps: IStepDeps) => {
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

// Every try of an attempt at a run's lease: the run, the answer, and when (the test's clock).
interface ITry {
  runId: string
  got: boolean
  at: number
}

const watchingTakes = (t: ICase, deps: IStepDeps, tries: ITry[]): IStepDeps => ({
  ...deps,
  port: (sessionId) => {
    const port = deps.port(sessionId)
    return {
      ...port,
      leaseAcquire: async (runId, owner, ttlMs) => {
        const at = t.time.clock.now
        const got = await port.leaseAcquire(runId, owner, ttlMs)
        tries.push({ runId, got, at })
        return got
      },
    }
  },
})

// When the run's lease was written last (the test's clock: the store's under this test).
const leaseWrittenAt = async (t: ICase, runId: string): Promise<number> =>
  ((await t.paths.lease('s1', runId).get()).data() as { at: number }).at

// "It waited for the lease to run out" is what the store answered the retry, on the test's clock:
// refused while the lease was live, taken at a try no earlier than one TTL after its last write.
const assertTakenOnceRanOut = (tries: ITry[], runId: string, lastWrite: number): void => {
  const mine = tries.filter((x) => x.runId === runId)
  assert.ok(mine.length >= 2, `${mine.length} tries at the run's lease`)
  assert.equal(mine[0]!.got, false, 'its holder had not let go: the first try was refused')
  assert.equal(mine.at(-1)!.got, true, 'and the run was taken')
  assert.ok(
    mine.slice(0, -1).every((x) => !x.got),
    'refused until it was taken',
  )
  const taken = mine.at(-1)!.at - lastWrite
  assert.ok(taken >= TTL, `taken ${taken} ms after the lease's last write: it had run out`)
}

it('an attempt that died BEFORE its first snapshot is superseded once its lease ran out: its write never runs, the turn ends once', async (tc) => {
  const t = await session(tc, 'note: epsilon')
  // The first attempt's planner answer is held, and the attempt is paused before it comes.
  const slow = gate.hold((req) => stageOf(req) === 'planner')
  try {
    const deps = depsOf(t)
    const dead = pausable(deps)
    const zombie = runTurnPhase(dead.deps, 's1', 1, 0).then(
      (r) => ({ ok: r }),
      (err: unknown) => ({ err }),
    )
    // Its run is bound (the lease's acquire), its planner call out.
    await slow.arrived
    const r1 = await until('run 1 is bound', () => latestRunOfTurn(t.paths, 's1', 1))
    assert.equal(r1.runNo, 1)
    dead.pause()
    // The retry: run 1 has no plan, and its holder renews no more - superseded once the lease
    // ran out; the turn's run 2 does the work.
    const lastWrite = await leaseWrittenAt(t, r1.runId)
    const tries: ITry[] = []
    assert.deepEqual(await runTurnPhase(watchingTakes(t, deps, tries), 's1', 1, 0), {
      status: 'completed',
    })
    assertTakenOnceRanOut(tries, r1.runId, lastWrite)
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
    // The paused attempt wakes, and its model answers: its first write is refused (or its first
    // event batch answers stop: the phase it runs is over; or it gave the run up already: its
    // renews went unanswered for a TTL), it stops before any tool call runs.
    dead.wake()
    slow.release()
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
    slow.release()
  }
})

it('an attempt that died AFTER its plan loses the run once its lease ran out: the retry resumes it, the write runs once', async (tc) => {
  const t = await session(tc, 'note: zeta')
  // The first attempt hangs in its executor call (after the plan is on record), and is paused.
  const slow = gate.hold((req) => stageOf(req) === 'executor' && toolResults(req).length === 0)
  try {
    const deps = depsOf(t)
    const dead = pausable(deps)
    const zombie = runTurnPhase(dead.deps, 's1', 1, 0).then(
      (r) => ({ ok: r }),
      (err: unknown) => ({ err: err as Error }),
    )
    await slow.arrived
    const r1 = await until('the plan is on record', async () => {
      const row = await latestRunOfTurn(t.paths, 's1', 1)
      return row?.snapshot?.plan ? row : undefined
    })
    dead.pause()
    // The retry: the run has a plan - a resume, once the holder's lease ran out.
    const lastWrite = await leaseWrittenAt(t, r1.runId)
    const tries: ITry[] = []
    const retry = await runTurnPhase(watchingTakes(t, deps, tries), 's1', 1, 0)
    assert.deepEqual(retry, { status: 'completed' })
    assertTakenOnceRanOut(tries, r1.runId, lastWrite)
    dead.wake()
    slow.release()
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
    slow.release()
  }
})

// The review's H1. A task is delivered at least once - and now and then twice, while the first
// delivery's attempt is alive and well. The second must not touch it.
// "It waited a lease out before it called the holder alive" is the store's answers to the
// duplicate on the test's clock: refused at every try for longer than a TTL (a holder that is gone
// would have let its lease run out by then), while the holder renewed.
it('a second delivery while a tool call is in flight is told busy: the attempt goes on, the tool ran once, nothing was fenced', async (tc) => {
  const t = await session(tc, 'note: theta')
  const open = holdTool()
  try {
    const deps = depsOf(t)
    const first = runTurnPhase(deps, 's1', 1, 0)
    await until('the tool call is in flight', () => writes('theta') === 1)
    // The duplicate watches the lease for longer than a TTL: the holder renews all the while.
    const tries: ITry[] = []
    const waited = t.time.elapsed()
    await assert.rejects(runTurnPhase(watchingTakes(t, deps, tries), 's1', 1, 0), AttemptBusy)
    assert.ok(tries.length >= 2 && tries.every((x) => !x.got), 'refused at every try')
    assert.ok(
      tries.at(-1)!.at - tries[0]!.at >= TTL,
      'it watched a lease out before it called the holder alive',
    )
    assert.ok(t.time.elapsed() - waited >= TTL)
    assert.equal(writes('theta'), 1, 'still in flight: the duplicate started nothing')
    open()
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
    open()
  }
})

it('a second delivery while the first is still in its planner call is told busy: the run is not superseded', async (tc) => {
  const t = await session(tc, 'note: iota')
  const slowPlan = gate.hold((req) => stageOf(req) === 'planner')
  try {
    const deps = depsOf(t)
    const before = llm.requests.length
    const slow = runTurnPhase(deps, 's1', 1, 0)
    await slowPlan.arrived
    const r1 = await until('run 1 is bound', () => latestRunOfTurn(t.paths, 's1', 1))
    await assert.rejects(runTurnPhase(deps, 's1', 1, 0), AttemptBusy)
    assert.equal(slowPlan.released, false, 'the first attempt is still in its planner call')
    slowPlan.release()
    assert.deepEqual(await slow, { status: 'completed' })
    const row = (await latestRunOfTurn(t.paths, 's1', 1))!
    assert.equal(row.runId, r1.runId, 'the same run: nothing superseded it')
    assert.equal(row.runNo, 1)
    assert.equal(row.snapshot?.status, 'complete')
    assert.equal(writes('iota'), 1)
    const planners = llm.requests.slice(before).filter((r) => stageOf(r) === 'planner')
    assert.equal(planners.length, 1, 'one planner call: the duplicate ran nothing')
  } finally {
    slowPlan.release()
  }
})

// --- a renew the store did not answer --------------------------------------------------------------

// A renew happens exactly when the test moves the time a third of the TTL on, with nothing slept.
// Whatever else runs (the model, Firestore) runs at its own pace and is waited for. The clock moves
// a whole renew interval at a time here: an event batch (flushed on its own timer, whenever the run
// pushes an event) then lands at a renew's instant, never within a sixth of a TTL before the next
// one - so it never stands for a renew, and every renew these two count is a heartbeat.
// A batch still WRITES the lease when the last write is older than that, and the core then counts
// from the batch (steps.ts `createLeaseRenewer`). Its flush timer is real time, which `advance` does
// not wait for: a batch flushed after the clock moved on lands at a later renew's instant. A test
// that measures from the last answered heartbeat therefore waits for the run's events to be written
// before it moves the clock (`seen.events`). While a tool is held, the run pushes nothing more until
// it gives the run up.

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
  t: ICase,
  deps: IStepDeps,
  fail: () => boolean,
  seen: { ok: number[]; refused: number[]; events?: string[] },
  error: () => Error = contention,
): IStepDeps => ({
  ...deps,
  port: (sessionId) => {
    const port = deps.port(sessionId)
    return {
      ...port,
      // The types of the events the store has written (the batch was answered).
      appendEvents: async (...args: Parameters<typeof port.appendEvents>) => {
        const answer = await port.appendEvents(...args)
        seen.events?.push(...args[0].map((row) => row.type))
        return answer
      },
      heartbeat: async (...args: Parameters<typeof port.heartbeat>) => {
        const at = t.time.clock.now
        if (fail()) {
          seen.refused.push(at)
          throw error()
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
    const t = await session(tc, 'note: mu', THIRD)
    const open = holdTool()
    try {
      let failing = 0
      const seen = { ok: [] as number[], refused: [] as number[] }
      const deps = flakyHeartbeat(
        t,
        depsOf(t),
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
        await t.time.advance(THIRD)
        await t.time.advance(THIRD)
      }
      assert.equal(seen.refused.length, 2, 'two renews were not answered by the store')
      assert.equal(seen.ok.length, 2, 'and the ones after them were')
      open()
      assert.deepEqual(await run, { status: 'completed' })
      assert.equal(writes('mu'), 1, 'the tool ran once')
      const row = (await latestRunOfTurn(t.paths, 's1', 1))!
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
    const t = await session(tc, 'note: nu', THIRD)
    const open = holdTool()
    try {
      let failing = false
      const seen = { ok: [] as number[], refused: [] as number[], events: [] as string[] }
      const deps = flakyHeartbeat(t, depsOf(t), () => failing, seen)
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
      // Its events written before the clock moves: a batch flushed later would write the lease at a
      // later renew's instant, and the last write would not be the heartbeat this test counts from.
      await until('the tool call is written', () => seen.events.includes('step.tool-call'))
      // One renew answered (the last write the store confirmed), then none.
      await t.time.advance(THIRD)
      assert.equal(seen.ok.length, 1, 'a renew was answered')
      failing = true
      for (let i = 0; i < 4 && !ended; i++) await t.time.advance(THIRD)
      await until('the attempt gave the run up', () => ended)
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

// A run that gave up holds nothing: the attempt's last event batch (the one its catch flushes, with
// the `lease.lost` event in it) is still written - nothing of the attempt is lost - but it no longer
// renews the lease. If it did, the store would write the lease once more, and another delivery
// would wait up to a TTL longer for a run nobody holds. Two ways to give up: a renew that failed
// outright (at once, well inside the TTL: the attempt's own flag keeps the batch off the lease),
// and renews the store did not answer (given up later; the store, whose lease ran out by then,
// refuses the batch's renew too).
for (const c of [
  { name: 'a renew that failed', error: () => new Error('boom'), rounds: 1 },
  { name: 'renews the store did not answer', error: contention, rounds: 4 },
]) {
  test(
    `after the give-up (${c.name}) the last event batch is written but does not move the lease`,
    { skip: SKIP },
    async (tc) => {
      const t = await session(tc, 'note: xi', THIRD)
      written.length = 0
      const open = holdTool()
      try {
        let failing = false
        const seen = { ok: [] as number[], refused: [] as number[], events: [] as string[] }
        const deps = flakyHeartbeat(t, depsOf(t), () => failing, seen, c.error)
        let ended = false
        const run = runTurnPhase(deps, 's1', 1, 0)
          .then(
            (r) => ({ ok: r }),
            (err: unknown) => ({ err: err as Error }),
          )
          .finally(() => {
            ended = true
          })
        await until('the tool call is in flight', () => writes('xi') === 1)
        await until('the tool call is written', () => seen.events.includes('step.tool-call'))
        await t.time.advance(THIRD)
        assert.equal(seen.ok.length, 1, 'a renew was answered')
        const runId = (await latestRunOfTurn(t.paths, 's1', 1))!.runId
        const leaseAt = async (): Promise<number | undefined> =>
          ((await t.paths.lease('s1', runId).get()).data() as { at: number } | undefined)?.at
        const before = await leaseAt()
        assert.ok(before !== undefined, 'the run holds its lease')
        failing = true
        for (let i = 0; i < c.rounds && !ended; i++) await t.time.advance(THIRD)
        await until('the attempt gave the run up', () => ended)
        const lost = await run
        assert.ok('err' in lost, 'the attempt gave the run up')
        assert.ok(seen.refused.length > 0, 'a renew failed')
        // The lease is where the holder's last write left it.
        assert.equal(await leaseAt(), before, 'the batch after the give-up did not write the lease')
        // ... and its events are in the log all the same.
        assert.ok(seen.events.includes('lease.lost'), `written: ${seen.events.join(',')}`)
      } finally {
        open()
      }
    },
  )
}

// Of the same class as H3: a limiter bucket Firestore could not serve refused the model call (the
// core takes a throw of `beforeModelCall` as a refusal) - and a refusal fails the turn at once,
// with no retry. It said nothing about the limit: the attempt failed, and is tried again.
it('a limiter bucket Firestore could not serve is not a refusal: the attempt fails and the next one runs the turn', async (tc) => {
  const t = await session(tc, 'hello')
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
  // A limit that is really reached is still a refusal (another session, on the same time).
  const u: ICase = { ...testSwarm({ leaseTtlMs: TTL, time: t.time }), time: t.time }
  await u.swarm.create('s1', OPTIONS, 0, message('hello'))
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

// --- steering a running turn -----------------------------------------------------------------
//
// The attempt reads what the user said into its turn from the session and sends it to its run's
// control. Its reads wait on a sleep the test wakes (never a clock): `read()` lets one read run and
// waits for it to be answered.

const steerClock = (deps: IStepDeps) => {
  let wake: (() => void) | undefined
  let reads = 0
  const port = deps.port('s1')
  const counted: ISessionPort = new Proxy(port, {
    get: (target, name) =>
      name === 'steering'
        ? async (...args: Parameters<ISessionPort['steering']>) => {
            const answer = await target.steering(...args)
            reads += 1
            return answer
          }
        : (target as unknown as Record<string | symbol, unknown>)[name],
  })
  return {
    deps: {
      ...deps,
      port: () => counted,
      steerSleep: (_ms: number, signal: AbortSignal) =>
        new Promise<void>((r) => {
          wake = r
          signal.addEventListener('abort', () => r(), { once: true })
        }),
    } satisfies IStepDeps,
    read: async () => {
      const before = reads
      await until('the attempt is waiting to read', () => wake !== undefined)
      const w = wake!
      wake = undefined
      w()
      await until('the read was answered', () => reads > before)
    },
  }
}

const streamOf = async (t: ICase) =>
  (await eventsAfter(t.paths, 's1', { turn: 0, attempt: 0, seq: 0 }, 1000)).map(
    (r) => JSON.parse(r.json) as { type: string; messageId?: string },
  )

it('steering: a message said into the running turn reaches its run at the next round, once; it is part of the turn', async (tc) => {
  const t = await session(tc, 'note: xi')
  const open = holdTool()
  try {
    const c = steerClock(depsOf(t))
    const run = runTurnPhase(c.deps, 's1', 1, 0)
    await until('the tool call is in flight', () => writes('xi') === 1)
    await t.swarm.message('s1', { ...message('use the red pen', 'st1'), steer: true })
    assert.deepEqual(
      (await viewOf(t)).steering?.map((m) => m.id),
      ['st1'],
    )
    await c.read()
    open()
    assert.deepEqual(await run, { status: 'completed' })
    assert.ok(llm.requests.some((r) => userOf(r).includes('use the red pen')))
    const delivered = (await streamOf(t)).filter((e) => e.type === 'message.delivered')
    assert.deepEqual(
      delivered.map((e) => e.messageId),
      ['st1'],
      'delivered once, under the swarm id',
    )
    const v = await viewOf(t)
    assert.deepEqual(v.turns[0]?.steered, ['st1'])
    assert.deepEqual(v.queued, [])
    assert.equal(v.history[0]?.content, 'note: xi\n\nuse the red pen')
    assert.equal(v.turn, 1, 'no turn of its own')
  } finally {
    open()
  }
})

it('steering: what the run could not take (it came while the answer was written) is the next turn, never lost', async (tc) => {
  const t = await session(tc, 'hello')
  const slow = gate.hold((req) => stageOf(req) === 'synthesizer')
  try {
    const c = steerClock(depsOf(t))
    const run = runTurnPhase(c.deps, 's1', 1, 0)
    await slow.arrived
    await t.swarm.message('s1', { ...message('one more thing', 'late'), steer: true })
    await c.read()
    slow.release()
    assert.deepEqual(await run, { status: 'completed' })
    const v = await viewOf(t)
    assert.equal(v.turns[0]?.steered, undefined)
    assert.equal(v.history[0]?.content, 'hello')
    assert.equal(v.turn, 2)
    assert.deepEqual(v.running?.messageIds, ['late'])
  } finally {
    slow.release()
  }
})

it('steering: an attempt of another phase, or of a turn that is over or stopping, is sent nothing', async (tc) => {
  const t = await session(tc, 'hello')
  await t.swarm.message('s1', { ...message('x', 'st'), steer: true })
  const port = t.swarm.port('s1')
  assert.deepEqual(
    (await port.steering(1, 0, 0))?.map((m) => m.id),
    ['st'],
  )
  assert.equal(await port.steering(1, 1, 0), null, 'another phase')
  assert.equal(await port.steering(2, 0, 0), null, 'another turn')
  await t.swarm.stop('s1', { at: 2 })
  assert.equal(await port.steering(1, 0, 0), null, 'a turn being stopped')
})

it('steering: a resumed phase sends only what the run does not have - what it had before its park is never sent twice', async (tc) => {
  const t = await session(tc, 'two steps')
  let executorCalls = 0
  override = (req) => {
    const stage = stageOf(req)
    if (stage === 'planner') {
      return {
        text: JSON.stringify({
          thought: 't',
          steps: [
            { id: 'a', description: 'a', expectedOutcome: 'a', suggestedTools: [] },
            { id: 'b', description: 'b', expectedOutcome: 'b', suggestedTools: [] },
          ],
        }),
      }
    }
    if (stage !== 'executor' || toolResults(req).length > 0) return undefined
    executorCalls += 1
    return executorCalls === 1
      ? { text: 'step one done' }
      : { toolCalls: [{ name: 'write_note', args: { text: 'pi' } }] }
  }
  try {
    const deps = depsOf(t, { AGENT_TOOL_APPROVAL: 'ask-writes' })
    const slow = gate.hold((req) => stageOf(req) === 'executor')
    let c = steerClock(deps)
    const first = runTurnPhase(c.deps, 's1', 1, 0)
    try {
      await slow.arrived
      await t.swarm.message('s1', { ...message('mind the margins', 'st3'), steer: true })
      await c.read()
    } finally {
      slow.release()
    }
    assert.deepEqual(await first, { status: 'parked' })
    const parked = await viewOf(t)
    assert.deepEqual(parked.turns[0]?.steered, ['st3'], 'delivered before the park')
    await t.swarm.answer('s1', {
      requestId: parked.parked!.requests[0]!.requestId,
      value: { approved: true },
      at: 1,
    })
    c = steerClock(deps)
    assert.deepEqual(await runTurnPhase(c.deps, 's1', 1, 1), { status: 'completed' })
    const row = (await latestRunOfTurn(t.paths, 's1', 1))!
    assert.deepEqual(
      row.snapshot?.userUpdates?.map((u) => u.text),
      ['mind the margins'],
      'once in the run',
    )
    const v = await viewOf(t)
    assert.deepEqual(v.turns[0]?.steered, ['st3'])
    assert.equal(v.history[0]?.content, 'two steps\n\nmind the margins')
    assert.equal(writes('pi'), 1)
  } finally {
    override = undefined
  }
})
