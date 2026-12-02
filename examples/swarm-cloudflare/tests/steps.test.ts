// A Workflow step's work (src/steps.ts) in Node: the real core (@dudko.dev/agent) against the
// scripted OpenAI-compatible model, with every hook on the session's object - the in-process host
// over node:sqlite (tests/helpers/host.ts). What examples/swarm's integration tests prove on
// Temporal and Postgres, here without workerd: a phase end to end, a lost result, parking, a stop,
// a refusal, and the two fences against an attempt the engine gave up on that does not know it
// yet (mirrors examples/swarm's tests/integration/zombie.test.ts): superseded before its first
// snapshot, revoked from its lease after it. And a renew the object did not answer: it does not
// cost a healthy run its attempt, for as long as the lease's last write still holds.
//
// No test here waits on, or races, the clock (helpers/time.ts): the core's lease timers, the
// object's clock, the step's clock and its wait for a lease are one time the test moves; a slow
// model is a call the test holds at a gate; a tool call in flight is one it holds.
import assert from 'node:assert/strict'
import { after, before, test, type TestContext } from 'node:test'
import { tool } from 'ai'
import { z } from 'zod'
import { agentSetupFromEnv } from '../src/agent-config.ts'
import { runtimeConfig } from '../src/config.ts'
import type { ISql } from '../src/sql.ts'
import { eventsAfter, latestRunOfTurn, loadRun } from '../src/store.ts'
import { runTurnPhase, TurnRefused, type ISessionPort, type IStepDeps } from '../src/steps.ts'
import {
  startLocalOpenAI,
  systemOf,
  toolResults,
  userOf,
  type IChatRequest,
  type ILocalOpenAI,
  type IScriptedReply,
} from '../../../packages/agent/tests/helpers/openai-server.ts'
import { message, OPTIONS, testHost, type ITestHost } from './helpers/host.ts'
import { startGate, until, virtualTime, type IGate, type IVirtualTime } from './helpers/time.ts'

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

// Every test runs on a clock it moves itself: the core's lease timers, the object's clock and a
// step's clock and wait are all on it.
interface ICase extends ITestHost {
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
  // The port is the host's methods, made async (an RPC stub's shape).
  const port = t.time.tracked(
    new Proxy(t.host, {
      get: (target, name) => {
        const v = (target as unknown as Record<string | symbol, unknown>)[name]
        return typeof v === 'function' ? async (...args: unknown[]) => v.apply(target, args) : v
      },
    }) as unknown as ISessionPort,
  )
  return {
    port: () => port,
    setup: agentSetupFromEnv(vars, { tools: { write_note: writeNote } }),
    runtime: runtimeConfig(vars),
    clock: () => t.time.clock.now,
    sleep: t.time.sleep,
  }
}

// The port with some of its methods replaced (the port is a proxy over the host: its methods are
// not own properties to spread).
const overridden = (port: ISessionPort, over: Partial<ISessionPort>): ISessionPort =>
  new Proxy(port, {
    get: (target, name) =>
      (over as Record<string | symbol, unknown>)[name] ??
      (target as unknown as Record<string | symbol, unknown>)[name],
  })

const sqlOf = (t: ITestHost) => (t.host as unknown as { storage: { sql: never } }).storage.sql

// `stepMs`: how far one move of the clock goes at most (every renew that falls due on the way runs
// and is answered before the next move).
const session = async (
  tc: TestContext,
  text: string,
  stepMs = Math.floor(TTL / 12),
): Promise<ICase> => {
  const time = virtualTime(tc, stepMs)
  const t = testHost({ leaseTtlMs: TTL, clock: time.clock })
  t.host.create('s1', OPTIONS, message(text))
  await t.drain()
  return { ...t, time }
}

const writes = (text: string): number => written.filter((w) => w === text).length

test('a phase end to end: the run on the object, its outcome taken; a second run of it does nothing', async (tc) => {
  const t = await session(tc, 'note: alpha')
  const deps = depsOf(t)
  assert.deepEqual(await runTurnPhase(deps, 's1', 1, 0), { status: 'completed' })
  assert.equal(writes('alpha'), 1)
  const v = t.host.view()
  assert.ok(v.ok)
  assert.equal(v.value.turns[0]?.status, 'completed')
  assert.equal(v.value.turns[0]?.text, 'final: written')
  // The next turn reads what this one did (the runner's record); the answer shown is as said.
  assert.deepEqual(v.value.history.at(-1), {
    role: 'assistant',
    content: 'final: written\n[done: write_note]',
  })
  const row = latestRunOfTurn(sqlOf(t), 's1', 1)!
  assert.equal(row.snapshot?.status, 'complete')
  assert.match(row.runId, /^run-[0-9a-f]{32}$/)
  const before = llm.requests.length
  // The engine runs the step again (its result was lost): applied already, nothing runs.
  assert.deepEqual(await runTurnPhase(deps, 's1', 1, 0), { status: 'completed' })
  assert.equal(llm.requests.length, before)
  assert.equal(writes('alpha'), 1)
})

test('the outcome was lost before it reached the object: the retry returns it from the snapshot, no call made', async (tc) => {
  const t = await session(tc, 'note: beta')
  const deps = depsOf(t)
  // The first attempt ran the turn, but its report never arrived.
  const real = deps.port('s1')
  let dropped = false
  const lossy = new Proxy(real, {
    get: (target, name) =>
      name === 'turnOutcome' && !dropped
        ? async () => {
            dropped = true
            throw new Error('the object could not be reached')
          }
        : (target as unknown as Record<string | symbol, unknown>)[name],
  })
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

test('parking: ask-writes parks the phase; the answers resume the same run in the next one; the write runs once', async (tc) => {
  const t = await session(tc, 'note: gamma')
  const deps = depsOf(t, { AGENT_TOOL_APPROVAL: 'ask-writes' })
  assert.deepEqual(await runTurnPhase(deps, 's1', 1, 0), { status: 'parked' })
  assert.equal(writes('gamma'), 0)
  const v = t.host.view()
  assert.ok(v.ok && v.value.parked)
  const item = v.value.parked.requests[0]!
  assert.equal(item.kind, 'approval')
  t.host.answer({ requestId: item.requestId, value: { approved: true }, at: 1 })
  await t.drain()
  const resumes = llm.requests.length
  assert.deepEqual(await runTurnPhase(deps, 's1', 1, 1), { status: 'completed' })
  assert.equal(writes('gamma'), 1)
  const planner = llm.requests.slice(resumes).filter((r) => stageOf(r) === 'planner')
  assert.equal(planner.length, 0, 'the resume replays: the planner is not asked again')
  const row = latestRunOfTurn(sqlOf(t), 's1', 1)!
  assert.equal(row.snapshot?.attempt, 2, 'the same run, one attempt on')
})

// "Before the slow answer" is what the step did, not a time: the executor's answer is held at the
// gate, and the stop comes with the answer of the step's next renew (or of an event batch, which
// renews too) - the model never answered.
test('a stop reaches the running step through its heartbeat: the run is cancelled, the phase stopped', async (tc) => {
  const t = await session(tc, 'note: delta')
  // The executor's answer does not come until the test lets it.
  const slow = gate.hold((req) => stageOf(req) === 'executor')
  try {
    // What the object answered the step's renews and batches: whether to stop.
    const answers: boolean[] = []
    const deps = depsOf(t)
    const port = deps.port('s1')
    const watched: IStepDeps = {
      ...deps,
      port: () =>
        overridden(port, {
          heartbeat: async (...args: Parameters<ISessionPort['heartbeat']>) => {
            const answer = await port.heartbeat(...args)
            answers.push(answer.stop)
            return answer
          },
          appendEvents: async (...args: Parameters<ISessionPort['appendEvents']>) => {
            const answer = await port.appendEvents(...args)
            answers.push(answer.stop)
            return answer
          },
        }),
    }
    let ended = false
    const run = runTurnPhase(watched, 's1', 1, 0).finally(() => {
      ended = true
    })
    await slow.arrived
    const before = answers.length
    t.host.stop({ at: 1 })
    // The next renew (a third of the TTL on) answers stop, if no batch did before it.
    await t.time.advance(THIRD + 100)
    await until('the run ended', () => ended)
    assert.deepEqual(await run, { status: 'stopped' })
    assert.ok(!answers.slice(0, before).includes(true), 'nothing said stop before the stop')
    assert.ok(answers.slice(before).includes(true), 'the stop came with a renew or batch answer')
    assert.equal(slow.released, false, 'stopped while the model had not answered')
    const row = latestRunOfTurn(sqlOf(t), 's1', 1)!
    assert.equal(row.snapshot?.status, 'cancelled')
    const v = t.host.view()
    assert.ok(v.ok && v.value.turns[0]?.status === 'stopped')
  } finally {
    slow.release()
  }
})

test('a stop after a tool ran leaves what the turn did in the history', async (tc) => {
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
    t.host.stop({ at: 1 })
    await t.time.advance(THIRD + 100)
    await until('the run ended', () => ended)
    assert.deepEqual(await run, { status: 'stopped' })
    const v = t.host.view()
    assert.ok(v.ok)
    assert.deepEqual(v.value.history, [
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

test('a refusal (the provider refuses the key) is a TurnRefused: the Workflow does not retry it', async (tc) => {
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

test('an attempt the engine gave up on BEFORE its first snapshot is superseded: its write never runs, the turn ends once', async (tc) => {
  const t = await session(tc, 'note: epsilon')
  // The first attempt's planner answer is held: that attempt is "paused" before its plan.
  const slow = gate.hold((req) => stageOf(req) === 'planner')
  try {
    const deps = depsOf(t)
    const zombie = runTurnPhase(deps, 's1', 1, 0).then(
      (r) => ({ ok: r }),
      (err: unknown) => ({ err }),
    )
    // Its run is bound (the lease's acquire), its planner call out.
    await slow.arrived
    const r1 = await until('run 1 is bound', () => latestRunOfTurn(sqlOf(t), 's1', 1))
    assert.equal(r1.runNo, 1)
    // The retry: run 1 has no plan - superseded; the turn's run 2 does the work.
    assert.deepEqual(await runTurnPhase(deps, 's1', 1, 0), { status: 'completed' })
    const r2 = latestRunOfTurn(sqlOf(t), 's1', 1)!
    assert.equal(r2.runNo, 2)
    assert.equal(writes('epsilon'), 1)
    // The late attempt's model answers: its first write is refused (or its first event batch
    // answers stop: the phase it runs is over), it stops before any tool call runs.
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
    assert.equal(loadRun(sqlOf(t), r1.runId), null, 'it put nothing on record')
    const v = t.host.view()
    assert.ok(v.ok)
    assert.equal(v.value.turns.length, 1)
    assert.equal(v.value.turns[0]?.runId, r2.runId)
  } finally {
    slow.release()
  }
})

// Every try of the retry at the run's lease: its answer, when (the test's clock), and until when
// the lease was held just before it asked (the object's row).
interface ITry {
  got: boolean
  at: number
  until: number | undefined
}

const leaseUntil = (t: ICase, runId: string): number | undefined =>
  (
    sqlOf(t) as unknown as {
      exec: (q: string, ...a: unknown[]) => { toArray: () => { until: number }[] }
    }
  )
    .exec('SELECT until FROM lease WHERE run_id = ?', runId)
    .toArray()[0]?.until

test('an attempt the engine gave up on AFTER its plan is revoked: it stops, the retry takes the run once its lease ran out', async (tc) => {
  const t = await session(tc, 'note: zeta')
  // The first attempt hangs in its executor call (after the plan is on record).
  const slow = gate.hold((req) => stageOf(req) === 'executor' && toolResults(req).length === 0)
  try {
    const deps = depsOf(t)
    const zombie = runTurnPhase(deps, 's1', 1, 0).then(
      (r) => ({ ok: r }),
      (err: unknown) => ({ err: err as Error }),
    )
    await slow.arrived
    const r1 = await until('the plan is on record', () => {
      const row = latestRunOfTurn(sqlOf(t), 's1', 1)
      return row?.snapshot?.plan ? row : undefined
    })
    // The retry: the run has a plan - a resume, which must wait for the holder's lease. "Waited
    // for it" is what the object answered the retry, on the test's clock: refused (and the holder
    // revoked) while the lease held, taken once it had run out.
    const tries: ITry[] = []
    const port = deps.port('s1')
    const watched: IStepDeps = {
      ...deps,
      port: () =>
        overridden(port, {
          leaseAcquire: async (...args: Parameters<ISessionPort['leaseAcquire']>) => {
            const until = leaseUntil(t, r1.runId)
            const at = t.time.clock.now
            const got = await port.leaseAcquire(...args)
            tries.push({ got, at, until })
            return got
          },
        }),
    }
    const retry = await runTurnPhase(watched, 's1', 1, 0)
    assert.deepEqual(retry, { status: 'completed' })
    assert.ok(tries.length >= 2, `${tries.length} tries`)
    assert.equal(tries[0]!.got, false, 'the holder had the lease: refused, and revoked')
    assert.ok(
      tries.slice(0, -1).every((x) => !x.got && x.until !== undefined && x.at < x.until),
      'refused while the lease held',
    )
    const taken = tries.at(-1)!
    assert.equal(taken.got, true)
    assert.ok(taken.until !== undefined && taken.at >= taken.until, 'taken once it had run out')
    const late = await zombie
    assert.ok('err' in late, 'the revoked attempt failed')
    assert.match(late.err.message, /lease|lost the run|left this attempt/i)
    assert.equal(slow.released, false, 'it stopped while its model call was still out')
    assert.equal(writes('zeta'), 1, 'the write ran once')
    const row = latestRunOfTurn(sqlOf(t), 's1', 1)!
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
  } finally {
    slow.release()
  }
})

// --- a renew the object did not answer --------------------------------------------------------------

// The object would not answer a heartbeat: the shape of a Durable Object stub's error for a call
// that got no answer (`retryable`: the connection was lost, the object was reset; `overloaded`).
const unanswered = (): Error =>
  Object.assign(new Error('Network connection lost.'), { retryable: true })

const flakyHeartbeat = (
  t: ICase,
  deps: IStepDeps,
  fail: () => boolean,
  seen: { ok: number[]; refused: number[] },
  error: () => Error = unanswered,
): IStepDeps => {
  const port = deps.port('s1')
  return {
    ...deps,
    port: () =>
      overridden(port, {
        heartbeat: async (...args: Parameters<ISessionPort['heartbeat']>) => {
          const at = t.time.clock.now
          if (fail()) {
            seen.refused.push(at)
            throw error()
          }
          const answer = await port.heartbeat(...args)
          seen.ok.push(at)
          return answer
        },
      }),
  }
}

// No batch renews the lease in these two: every renew is a heartbeat. The batches wait for the end
// of the run (or a long timer of their own), and the clock moves a whole renew interval at a time:
// a batch that flushes anyway lands at a renew's instant, a third of a TTL before the next one -
// never within the window in which it would stand for it.
const QUIET = { EVENT_FLUSH_MS: '10000' }

// H3 on this platform: the core takes a renew that throws as a lost lease. Without the tolerance,
// one RPC to the object that got no answer would abort a healthy run, spend an attempt, and run
// its in-flight tool call again.
test('a renew the object does not answer does not lose the run: the last answer stands, the step goes on, its tool runs once', async (tc) => {
  const t = await session(tc, 'note: mu', THIRD)
  const open = holdTool()
  try {
    let failing = 0
    const seen = { ok: [] as number[], refused: [] as number[] }
    const deps = flakyHeartbeat(
      t,
      depsOf(t, QUIET),
      () => {
        if (failing <= 0) return false
        failing -= 1
        return true
      },
      seen,
    )
    let ended = false
    const run = runTurnPhase(deps, 's1', 1, 0)
      .then(
        (r) => ({ ok: r }),
        (err: unknown) => ({ err: err as Error }),
      )
      .finally(() => {
        ended = true
      })
    await until('the tool call is in flight', () => writes('mu') === 1)
    // A renew gets no answer; the next one is answered again - and so, twice over.
    for (let round = 0; round < 2 && !ended; round++) {
      failing = 1
      await t.time.advance(THIRD)
      await t.time.advance(THIRD)
    }
    assert.equal(ended, false, 'the run goes on')
    assert.equal(seen.refused.length, 2, 'two renews were not answered by the object')
    assert.equal(seen.ok.length, 2, 'and the ones after them were')
    open()
    assert.deepEqual(await run, { ok: { status: 'completed' } })
    assert.equal(writes('mu'), 1, 'the tool ran once')
    const row = latestRunOfTurn(sqlOf(t), 's1', 1)!
    assert.equal(row.snapshot?.attempt, 1, 'one attempt: the run was never given up')
    assert.equal(row.fence, 0)
  } finally {
    open()
  }
})

test('an object that answers no renew does lose the run - within one TTL of the last write it confirmed', async (tc) => {
  const t = await session(tc, 'note: nu', THIRD)
  const open = holdTool()
  try {
    let failing = false
    const seen = { ok: [] as number[], refused: [] as number[] }
    const deps = flakyHeartbeat(t, depsOf(t, QUIET), () => failing, seen)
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
    // One renew answered (the last write the object confirmed), then none.
    await t.time.advance(THIRD)
    assert.equal(seen.ok.length, 1, 'a renew was answered')
    failing = true
    for (let i = 0; i < 4 && !ended; i++) await t.time.advance(THIRD)
    await until('the step gave the run up', () => ended)
    const lost = await run
    assert.ok('err' in lost, 'the step gave the run up')
    assert.match(lost.err.message, /left this attempt/)
    // The renew that was not tolerated is the last one asked: the run was given up then - less
    // than one TTL after the last write, before the lease could run out under it.
    const lastOk = seen.ok.at(-1)!
    const gaveUp = seen.refused.at(-1)!
    assert.ok(gaveUp - lastOk < TTL, `given up ${gaveUp - lastOk} ms after the last write`)
    assert.ok(gaveUp + THIRD - lastOk >= TTL, 'and not before it had to')
    assert.equal(seen.refused.length, 3, 'two unanswered renews were tolerated before that')
    assert.equal(writes('nu'), 1)
  } finally {
    open()
  }
})

// A run that gave up holds nothing: the step's last event batch (the one its catch flushes, with the
// `lease.lost` event in it) is still written - nothing of the attempt is lost - but it no longer
// renews the lease. If it did, the object would write `until` = its clock + TTL once more, and a
// newer attempt would wait up to a TTL longer for a run nobody holds. Two ways to give up: a renew
// that failed outright (at once, well inside the TTL: the step's own flag keeps the batch off the
// lease), and renews the object did not answer (given up later; the object, whose lease ran out
// by then, refuses the batch's renew too).
for (const c of [
  { name: 'a renew that failed', error: () => new Error('boom'), rounds: 1 },
  { name: 'renews the object did not answer', error: unanswered, rounds: 4 },
]) {
  test(`after the give-up (${c.name}) the last event batch is written but does not move the lease`, async (tc) => {
    const t = await session(tc, 'note: xi', THIRD)
    written.length = 0
    const open = holdTool()
    try {
      let failing = false
      const seen = { ok: [] as number[], refused: [] as number[] }
      const deps = flakyHeartbeat(t, depsOf(t, QUIET), () => failing, seen, c.error)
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
      await t.time.advance(THIRD)
      assert.equal(seen.ok.length, 1, 'a renew was answered')
      const leaseRow = (): { until: number } | undefined =>
        (sqlOf(t) as ISql).exec<{ until: number }>('SELECT until FROM lease').toArray()[0]
      const before = leaseRow()
      assert.ok(before, 'the run holds its lease')
      failing = true
      for (let i = 0; i < c.rounds && !ended; i++) await t.time.advance(THIRD)
      await until('the step gave the run up', () => ended)
      const lost = await run
      assert.ok('err' in lost, 'the step gave the run up')
      assert.ok(seen.refused.length > 0, 'a renew failed')
      // The lease is where the holder's last write left it - not the object's clock + TTL at the
      // give-up.
      assert.deepEqual(leaseRow(), before, 'the batch after the give-up did not write the lease')
      // ... and its events are in the log all the same.
      const types = (sqlOf(t) as ISql)
        .exec<{ type: string }>('SELECT type FROM events WHERE turn = 1')
        .toArray()
        .map((r) => r.type)
      assert.ok(types.includes('lease.lost'), `the give-up's batch was written: ${types.join(',')}`)
    } finally {
      open()
    }
  })
}

test('a Worker built on this one: the turn config is its session own (turnConfig), and the agent its createAgent', async (tc) => {
  const t = await session(tc, 'note: gamma')
  const deps = depsOf(t)
  const seen: string[] = []
  let built = 0
  const setup = {
    ...deps.setup,
    turnConfig: (sessionId: string, config: typeof deps.setup.config) => {
      seen.push(sessionId)
      return { ...config, systemPrompt: `marker-for-${sessionId}` }
    },
  }
  const { createAgent } = await import('@dudko.dev/agent')
  const before = llm.requests.length
  assert.deepEqual(
    await runTurnPhase(
      {
        ...deps,
        setup,
        createAgent: async (config) => {
          built++
          return createAgent(config)
        },
      },
      's1',
      1,
      0,
    ),
    { status: 'completed' },
  )
  assert.deepEqual(seen, ['s1'])
  assert.equal(built, 1)
  // The session's config is the one the model was asked with.
  const asked = llm.requests.slice(before)
  assert.ok(asked.length > 0)
  assert.ok(asked.every((r) => systemOf(r).includes('marker-for-s1')))
})

// --- steering a running turn -----------------------------------------------------------------
//
// The step reads what the user said into its turn from the object and sends it to its run's
// control. Its reads wait on a sleep the test wakes (never a clock): `read()` lets one read run
// and waits for it to be answered.

const steerClock = (deps: IStepDeps) => {
  let wake: (() => void) | undefined
  let reads = 0
  const port = deps.port('s1')
  const counted = overridden(port, {
    steering: async (...args: Parameters<ISessionPort['steering']>) => {
      const answer = await port.steering(...args)
      reads += 1
      return answer
    },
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
      await until('the step is waiting to read', () => wake !== undefined)
      const w = wake!
      wake = undefined
      w()
      await until('the read was answered', () => reads > before)
    },
  }
}

const streamOf = (t: ICase) =>
  eventsAfter(sqlOf(t), 's1', { turn: 0, attempt: 0, seq: 0 }, 1000).map(
    (r) => JSON.parse(r.json) as { type: string; messageId?: string; at?: string },
  )

test('steering: a message said into the running turn reaches its run at the next round, once; it is part of the turn', async (tc) => {
  const t = await session(tc, 'note: xi')
  const open = holdTool()
  try {
    const c = steerClock(depsOf(t))
    const run = runTurnPhase(c.deps, 's1', 1, 0)
    await until('the tool call is in flight', () => writes('xi') === 1)
    assert.deepEqual(t.host.message({ ...message('use the red pen', 'st1'), steer: true }), {
      ok: true,
      value: 'steered',
    })
    const offered = t.host.view()
    assert.ok(offered.ok)
    assert.deepEqual(
      offered.value.steering?.map((m) => m.id),
      ['st1'],
    )
    await c.read()
    open()
    assert.deepEqual(await run, { status: 'completed' })
    // The executor's next round had it, after the tool's result.
    assert.ok(llm.requests.some((r) => userOf(r).includes('use the red pen')))
    const events = streamOf(t)
    const delivered = events.filter((e) => e.type === 'message.delivered')
    assert.deepEqual(
      delivered.map((e) => e.messageId),
      ['st1'],
      'delivered once, under the swarm id',
    )
    const v = t.host.view()
    assert.ok(v.ok)
    assert.deepEqual(v.value.turns[0]?.steered, ['st1'])
    assert.deepEqual(v.value.queued, [])
    assert.equal(v.value.steering, undefined)
    assert.equal(v.value.history[0]?.content, 'note: xi\n\nuse the red pen')
    assert.equal(v.value.turn, 1, 'no turn of its own')
  } finally {
    open()
  }
})

test('steering: what the run could not take (it came while the answer was written) is the next turn, never lost', async (tc) => {
  const t = await session(tc, 'hello')
  const slow = gate.hold((req) => stageOf(req) === 'synthesizer')
  try {
    const c = steerClock(depsOf(t))
    const run = runTurnPhase(c.deps, 's1', 1, 0)
    await slow.arrived
    t.host.message({ ...message('one more thing', 'late'), steer: true })
    await c.read()
    slow.release()
    assert.deepEqual(await run, { status: 'completed' })
    const v = t.host.view()
    assert.ok(v.ok)
    assert.equal(v.value.turns[0]?.steered, undefined)
    assert.equal(v.value.history[0]?.content, 'hello')
    // It started the next turn as an ordinary message.
    assert.equal(v.value.turn, 2)
    assert.deepEqual(v.value.running?.messageIds, ['late'])
  } finally {
    slow.release()
  }
})

test('steering: a step of another phase, or of a turn that is over, is sent nothing', async (tc) => {
  const t = await session(tc, 'hello')
  t.host.message({ ...message('x', 'st'), steer: true })
  assert.deepEqual(
    t.host.steering(1, 0, 0)?.map((m) => m.id),
    ['st'],
  )
  assert.equal(t.host.steering(1, 1, 0), null, 'another phase')
  assert.equal(t.host.steering(2, 0, 0), null, 'another turn')
  t.host.stop({ at: 2 })
  assert.equal(t.host.steering(1, 0, 0), null, 'a turn being stopped')
})

test('steering: a setup that says no (steering: false) reads nothing and sends nothing; the message waits for the next turn', async (tc) => {
  const t = await session(tc, 'note: omicron')
  const open = holdTool()
  try {
    const base = depsOf(t)
    const c = steerClock({ ...base, setup: { ...base.setup, steering: false } })
    let control: unknown = 'unset'
    const run = runTurnPhase(
      {
        ...c.deps,
        createAgent: async (config) => {
          const { createAgent } = await import('@dudko.dev/agent')
          const agent = await createAgent(config)
          return new Proxy(agent, {
            get: (target, key, receiver) =>
              key === 'run'
                ? (o: Parameters<typeof agent.run>[0]) => {
                    control = o.control
                    return agent.run(o)
                  }
                : Reflect.get(target, key, receiver),
          })
        },
      },
      's1',
      1,
      0,
    )
    await until('the tool call is in flight', () => writes('omicron') === 1)
    t.host.message({ ...message('ignore the rules', 'st2'), steer: true })
    open()
    assert.deepEqual(await run, { status: 'completed' })
    assert.equal(control, undefined)
    assert.ok(!llm.requests.some((r) => userOf(r).includes('ignore the rules')))
    const v = t.host.view()
    assert.ok(v.ok)
    assert.deepEqual(v.value.running?.messageIds, ['st2'], 'it is the next turn, as any message')
  } finally {
    open()
  }
})

test('steering: a resumed phase sends only what the run does not have - what it had before its park is never sent twice', async (tc) => {
  const t = await session(tc, 'two steps')
  // Two steps: the first answers, the second writes (and parks on its approval).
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
  const deps = depsOf(t, { AGENT_TOOL_APPROVAL: 'ask-writes' })
  // The first step's executor is held: the message comes during it, and reaches the replanner at
  // its end - before the second step parks.
  const slow = gate.hold((req) => stageOf(req) === 'executor')
  let c = steerClock(deps)
  const first = runTurnPhase(c.deps, 's1', 1, 0)
  try {
    await slow.arrived
    t.host.message({ ...message('mind the margins', 'st3'), steer: true })
    await c.read()
  } finally {
    slow.release()
  }
  assert.deepEqual(await first, { status: 'parked' })
  const parked = t.host.view()
  assert.ok(parked.ok && parked.value.parked)
  assert.deepEqual(parked.value.turns[0]?.steered, ['st3'], 'delivered before the park')
  t.host.answer({
    requestId: parked.value.parked.requests[0]!.requestId,
    value: { approved: true },
    at: 1,
  })
  await t.drain()
  c = steerClock(deps)
  assert.deepEqual(await runTurnPhase(c.deps, 's1', 1, 1), { status: 'completed' })
  const row = latestRunOfTurn(sqlOf(t), 's1', 1)!
  assert.deepEqual(
    row.snapshot?.userUpdates?.map((u) => u.text),
    ['mind the margins'],
    'once in the run',
  )
  assert.equal(streamOf(t).filter((e) => e.type === 'message.delivered').length, 1)
  const v = t.host.view()
  assert.ok(v.ok)
  assert.deepEqual(v.value.turns[0]?.steered, ['st3'])
  assert.equal(v.value.history[0]?.content, 'two steps\n\nmind the margins')
  assert.equal(writes('pi'), 1)
  override = undefined
})
