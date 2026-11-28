import assert from 'node:assert/strict'
import test from 'node:test'
import { startLocalMcpServer } from '@dudko.dev/test-servers'
import type {
  AgentEvent,
  IAgent,
  IAgentConfig,
  IJournalEntry,
  IPersistence,
  IRunSnapshot,
} from '../src/index.ts'
import { createAgent, createRunControl } from '../src/index.ts'
import {
  hasToolResult,
  startLocalOpenAI,
  toolResults,
  type IChatRequest,
  type ILocalOpenAI,
  type IScriptedReply,
} from './helpers/openai-server.ts'
import { collect, ofType, planJson, stageOf, stepOf, type Stage } from './helpers/loop.ts'

// A run that FAILED (or was stopped) and is resumed, end to end: the scripted OpenAI-compatible
// endpoint and a real MCP server over sockets, whose `echo` tool is a WRITE (no read-only hint) -
// the server counts its calls. Unlike a killed process, a failed run writes its own last record
// (`onRunComplete`, status failed / cancelled): that record must name a place the resume can
// pick the run up from - with a journal, the start of the step in flight, so that the step is
// REPLAYED (no tool runs twice, no recorded model call is made again); without one, a place where
// no finished step is run again and no step is counted twice.

const TOOL = 'files__echo'

// A store that keeps everything a run writes, its end included.
const makeStore = (journaled: boolean) => {
  const saved = new Map<string, IRunSnapshot>()
  const journal = new Map<string, IJournalEntry[]>()
  const writes: { hook: string; snapshot: IRunSnapshot }[] = []
  const hooks: { onAppend?: (entry: IJournalEntry) => void } = {}
  const write = (hook: string) => (s: IRunSnapshot) => {
    const snapshot = JSON.parse(JSON.stringify(s)) as IRunSnapshot
    writes.push({ hook, snapshot })
    saved.set(s.runId, snapshot)
  }
  const persistence: IPersistence = {
    onRunStart: write('onRunStart'),
    onStepComplete: write('onStepComplete'),
    onRunResume: write('onRunResume'),
    onRunComplete: write('onRunComplete'),
    loadRun: (runId) => structuredClone(saved.get(runId) ?? null),
    ...(journaled
      ? {
          journal: {
            append: async (runId, entry) => {
              await new Promise((resolve) => setTimeout(resolve, 2))
              hooks.onAppend?.(entry)
              const list = journal.get(runId) ?? []
              list.push(JSON.parse(JSON.stringify(entry)) as IJournalEntry)
              journal.set(runId, list)
            },
            load: (runId) => structuredClone(journal.get(runId) ?? []),
          },
        }
      : {}),
  }
  const last = (): IRunSnapshot => writes.at(-1)?.snapshot as IRunSnapshot
  return { saved, journal, writes, hooks, persistence, last }
}

interface IScriptState {
  // Answer this request with an error status instead (the provider is down / refuses the key).
  fail?: (req: IChatRequest, stage: Stage) => number | undefined
  steps: string[]
  complexity?: string
  replanner?: 'continue' | 'finish'
}

// Each step: round 1 calls the write tool, round 2 reports.
const scriptOf =
  (s: IScriptState) =>
  (req: IChatRequest): IScriptedReply => {
    const stage = stageOf(req)
    const status = s.fail?.(req, stage)
    if (status) {
      return { status, text: `scripted ${status}` }
    }
    switch (stage) {
      case 'planner':
        return {
          text: planJson(
            s.steps.map((id) => ({ id, ...(s.complexity ? { complexity: s.complexity } : {}) })),
          ),
        }
      case 'executor':
        return hasToolResult(req)
          ? { text: `did ${stepOf(req)}` }
          : { toolCalls: [{ name: TOOL, args: { text: stepOf(req) } }] }
      case 'replanner':
        return { text: JSON.stringify({ mode: s.replanner ?? 'continue', reason: 'as planned' }) }
      default:
        return { text: 'All done.' }
    }
  }

interface IHarness {
  llm: ILocalOpenAI
  mcp: Awaited<ReturnType<typeof startLocalMcpServer>>
  state: IScriptState
  store: ReturnType<typeof makeStore>
  open: (extra?: Partial<IAgentConfig>) => Promise<IAgent>
  // The stages of the requests made since `from`.
  since: (from: number) => string[]
  echoes: () => number
}

const withRun = async (
  o: { journaled: boolean; state: IScriptState; config?: Partial<IAgentConfig> },
  body: (h: IHarness) => Promise<void>,
): Promise<void> => {
  const mcp = await startLocalMcpServer({})
  const llm = await startLocalOpenAI(scriptOf(o.state))
  const store = makeStore(o.journaled)
  const agents: IAgent[] = []
  try {
    await body({
      llm,
      mcp,
      state: o.state,
      store,
      open: async (extra = {}) => {
        const agent = await createAgent({
          clientName: 'resume-failed-test',
          providerType: 'openai-compatible',
          baseURL: llm.baseURL,
          apiKey: 'not-a-real-key',
          model: 'scripted',
          mcpServers: { files: { url: mcp.url } },
          maxIterations: 6,
          maxStepsPerTask: 6,
          llmMaxRetries: 0,
          logLevel: 'none',
          persistence: store.persistence,
          ...o.config,
          ...extra,
        })
        agents.push(agent)
        return agent
      },
      since: (from) => llm.requests.slice(from).map((r) => stageOf(r)),
      echoes: () => mcp.calls.filter((c) => c.name === 'echo').length,
    })
  } finally {
    for (const agent of agents) await agent.close().catch(() => {})
    await llm.close()
    await mcp.close()
  }
}

const diverged = (events: AgentEvent[]): number => ofType(events, 'journal.diverged').length

// The model call of round 2 of a step (the one that is shown the tool's result).
const roundTwo = (req: IChatRequest, stage: Stage): boolean =>
  stage === 'executor' && hasToolResult(req)

// ── with a journal: the step in flight is replayed ───────────────────────────────────────────────

test('journal: a run that fails in round 2 of a step is resumed without running the step again - the write runs once', async () => {
  const state: IScriptState = { steps: ['s1'], fail: (r, s) => (roundTwo(r, s) ? 500 : undefined) }
  await withRun({ journaled: true, state }, async (h) => {
    const first = await h.open()
    await assert.rejects(first.run({ input: 'do it' }), /scripted 500/)
    assert.equal(h.echoes(), 1)
    const failed = h.store.last()
    assert.equal(failed.status, 'failed')
    assert.match(failed.error ?? '', /scripted 500/)
    // The record names the START of the step in flight: its journal segment is "1".
    assert.equal(failed.iterations, 0)
    assert.equal(failed.stepIndex, 0)
    assert.equal(failed.trace.length, 0)
    assert.ok(h.store.journal.get(failed.runId)?.some((e) => e.position === '1.0.t0'))

    state.fail = undefined
    const before = h.llm.requests.length
    const second = await h.open()
    const { events, onEvent } = collect()
    const result = await second.run({ input: '', resumeFromRunId: failed.runId, onEvent })
    assert.equal(result.text, 'All done.')
    assert.equal(h.echoes(), 1, 'the write did not run again')
    // Round 1 is answered from the journal: only round 2 and the answer go out.
    assert.deepEqual(h.since(before), ['executor', 'synthesizer'])
    assert.deepEqual(toolResults(h.llm.requests[before]), ['echo:s1'])
    assert.equal(diverged(events), 0)
    assert.equal(result.iterations, 1, 'the failed attempt did not cost an iteration')
    assert.equal(result.trace.length, 1)
    assert.equal(result.trace[0].toolCalls.length, 1)
    // Planner + round 1 (replayed, counted once) + round 2 + the answer: 10 in each.
    assert.equal(result.usage.inputTokens, 40)
    assert.equal(h.store.last().status, 'complete')
  })
})

test('journal: a run that fails twice in the same step still runs its write once', async () => {
  const state: IScriptState = { steps: ['s1'], fail: (r, s) => (roundTwo(r, s) ? 500 : undefined) }
  await withRun({ journaled: true, state, config: { maxIterations: 1 } }, async (h) => {
    await assert.rejects((await h.open()).run({ input: 'do it' }), /scripted 500/)
    const runId = h.store.last().runId
    await assert.rejects(
      (await h.open()).run({ input: '', resumeFromRunId: runId }),
      /scripted 500/,
    )
    assert.equal(h.store.last().iterations, 0)
    state.fail = undefined
    // maxIterations is 1: a failed attempt that counted would leave no iteration for the step.
    const result = await (await h.open()).run({ input: '', resumeFromRunId: runId })
    assert.equal(result.trace.length, 1)
    assert.equal(result.iterations, 1)
    assert.equal(h.echoes(), 1)
  })
})

test('journal: a run that fails while the answer is written resumes at the answer - the last step is not run again', async () => {
  const state: IScriptState = {
    steps: ['s1'],
    fail: (_r, s) => (s === 'synthesizer' ? 500 : undefined),
  }
  await withRun({ journaled: true, state }, async (h) => {
    await assert.rejects((await h.open()).run({ input: 'do it' }), /scripted 500/)
    const failed = h.store.last()
    assert.equal(failed.status, 'failed')
    assert.equal(failed.trace.length, 1, 'the step that was done is kept')
    assert.equal(failed.stepIndex, 1, 'no step is left')
    assert.equal(failed.iterations, 1)

    state.fail = undefined
    const before = h.llm.requests.length
    const { events, onEvent } = collect()
    const result = await (await h.open()).run({ input: '', resumeFromRunId: failed.runId, onEvent })
    assert.equal(result.text, 'All done.')
    assert.deepEqual(h.since(before), ['synthesizer'])
    assert.equal(h.echoes(), 1)
    assert.equal(result.trace.length, 1, 'no second entry for the last step')
    assert.equal(result.iterations, 1)
    assert.equal(ofType(events, 'step.start').length, 0)
    assert.equal(diverged(events), 0)
    // Planner, two rounds and the answer, each once.
    assert.equal(result.usage.inputTokens, 40)
  })
})

test('journal: a replanner the provider refuses (401) fails the run - the resume replays the step and asks the replanner again', async () => {
  const state: IScriptState = {
    steps: ['s1', 's2'],
    fail: (_r, s) => (s === 'replanner' ? 401 : undefined),
  }
  await withRun({ journaled: true, state, config: { replanAfter: 'always' } }, async (h) => {
    await assert.rejects((await h.open()).run({ input: 'do it' }), /scripted 401/)
    const failed = h.store.last()
    assert.equal(failed.status, 'failed')
    assert.equal(h.echoes(), 1)
    // The start of step 1, not its end: the trace does not hold it yet (the journal does).
    assert.equal(failed.iterations, 0)
    assert.equal(failed.stepIndex, 0)
    assert.equal(failed.trace.length, 0)

    state.fail = undefined
    const before = h.llm.requests.length
    const { events, onEvent } = collect()
    const result = await (await h.open()).run({ input: '', resumeFromRunId: failed.runId, onEvent })
    assert.equal(result.text, 'All done.')
    // Step 1 comes from the journal; the replanner, step 2 (two rounds) and the answer are live.
    assert.deepEqual(h.since(before), ['replanner', 'executor', 'executor', 'synthesizer'])
    assert.deepEqual(
      h.mcp.calls.map((c) => c.args),
      [{ text: 's1' }, { text: 's2' }],
      'each write ran once',
    )
    assert.deepEqual(
      result.trace.map((r) => r.step.id),
      ['s1', 's2'],
    )
    assert.equal(result.iterations, 2)
    assert.equal(diverged(events), 0)
  })
})

test('journal: a failure in a later step is recorded at THAT step - the finished steps are not replayed', async () => {
  const state: IScriptState = {
    steps: ['s1', 's2'],
    fail: (r, s) => (roundTwo(r, s) && stepOf(r) === 's2' ? 500 : undefined),
  }
  await withRun({ journaled: true, state }, async (h) => {
    await assert.rejects((await h.open()).run({ input: 'do it' }), /scripted 500/)
    const failed = h.store.last()
    assert.equal(failed.status, 'failed')
    assert.equal(failed.iterations, 1)
    assert.equal(failed.stepIndex, 1)
    assert.deepEqual(
      failed.trace.map((r) => r.step.id),
      ['s1'],
    )
    // Planner and step 1's two rounds: step 2's recorded round comes back with the replay.
    assert.equal(failed.usage.inputTokens, 30)
    assert.equal(failed.toolCallCount, 1)

    state.fail = undefined
    const before = h.llm.requests.length
    const { events, onEvent } = collect()
    const result = await (await h.open()).run({ input: '', resumeFromRunId: failed.runId, onEvent })
    assert.deepEqual(h.since(before), ['executor', 'synthesizer'])
    assert.deepEqual(
      h.mcp.calls.map((c) => c.args),
      [{ text: 's1' }, { text: 's2' }],
    )
    assert.deepEqual(
      ofType(events, 'step.start').map((e) => e.step.id),
      ['s2'],
    )
    assert.equal(result.iterations, 2)
    assert.equal(result.trace.length, 2)
    assert.equal(result.usage.inputTokens, 60, 'every call counted once')
    assert.equal(diverged(events), 0)
  })
})

test('journal: a park that could not go on record fails the run at the step it parked in - the resume replays up to the question', async () => {
  const state: IScriptState = { steps: ['s1', 's2'] }
  const asked: string[] = []
  const config: Partial<IAgentConfig> = {
    toolApproval: {
      mode: 'ask-writes',
      // Step 1's write is allowed; step 2's waits for an answer from outside.
      onRequest: (req) => {
        const text = (req.input as { text: string }).text
        asked.push(text)
        return text === 's1' ? { approved: true } : { park: true }
      },
    },
  }
  await withRun({ journaled: true, state, config }, async (h) => {
    h.store.persistence.onRunPark = () => {
      throw new Error('db down')
    }
    await assert.rejects((await h.open()).run({ input: 'do it' }), /db down/)
    const failed = h.store.last()
    assert.equal(failed.status, 'failed')
    assert.equal(failed.iterations, 1)
    assert.equal(failed.stepIndex, 1)
    assert.equal(failed.trace.length, 1)

    delete h.store.persistence.onRunPark
    const before = h.llm.requests.length
    const result = await (await h.open()).run({ input: '', resumeFromRunId: failed.runId })
    assert.equal(result.parked?.items.length, 1)
    assert.deepEqual(h.since(before), [], 'the model is not asked again for the round that parked')
    assert.deepEqual(asked, ['s1', 's2'], 'nor is the person: the question is on record')
    assert.equal(h.echoes(), 1)
  })
})

// A parked run resumed WITH its answer, whose resumed attempt then fails or is stopped: the
// record is the start of the step again, now `failed` / `cancelled` instead of `waiting`. The
// answer is in the journal: the next resume - with the same answers (a retried activity sends
// them again) or with none - neither asks again nor loses the approved call.
for (const when of ['after the write ran', 'before the write ran'] as const) {
  test(`journal: an answered park whose resumed attempt stops ${when} - the approved write runs exactly once`, async () => {
    const state: IScriptState = { steps: ['s1'] }
    let asked = 0
    const config: Partial<IAgentConfig> = {
      toolApproval: {
        mode: 'ask-writes',
        onRequest: () => {
          asked++
          return { park: true }
        },
      },
    }
    await withRun({ journaled: true, state, config }, async (h) => {
      const parked = await (await h.open()).run({ input: 'do it' })
      const runId = parked.runId as string
      const [item] = parked.parked?.items ?? []
      assert.ok(item)
      assert.equal(h.store.last().status, 'waiting')
      const answers = { [item.id]: { approved: true } }

      if (when === 'after the write ran') {
        state.fail = (r, s) => (roundTwo(r, s) ? 500 : undefined)
        await assert.rejects(
          (await h.open()).run({ input: '', resumeFromRunId: runId, answers }),
          /scripted 500/,
        )
        assert.equal(h.store.last().status, 'failed')
        assert.equal(h.echoes(), 1)
      } else {
        // Stopped as the answer goes on record: the call it allows has not run yet.
        const ac = new AbortController()
        h.store.hooks.onAppend = (e) => {
          if (e.kind === 'answer') ac.abort()
        }
        await assert.rejects(
          (await h.open()).run({ input: '', resumeFromRunId: runId, answers, signal: ac.signal }),
        )
        h.store.hooks.onAppend = undefined
        assert.equal(h.store.last().status, 'cancelled')
        assert.equal(h.echoes(), 0, 'stopped before the write')
        assert.ok(h.store.journal.get(runId)?.some((e) => e.kind === 'answer'))
      }
      const stoppedAt = h.store.last()
      assert.equal(stoppedAt.iterations, 0)
      assert.equal(stoppedAt.parked, undefined, 'it waits for nothing any more')

      state.fail = undefined
      const before = h.llm.requests.length
      const { events, onEvent } = collect()
      const result = await (
        await h.open()
      ).run({ input: '', resumeFromRunId: runId, answers, onEvent })
      assert.equal(result.parked, undefined)
      assert.equal(result.text, 'All done.')
      assert.equal(h.echoes(), 1, 'the approved write ran exactly once')
      assert.equal(asked, 1, 'nobody was asked again')
      assert.deepEqual(h.since(before), ['executor', 'synthesizer'])
      assert.deepEqual(toolResults(h.llm.requests[before]), ['echo:s1'])
      assert.equal(diverged(events), 0)
    })
  })
}

test('journal: a run the user stops in a step is resumed without running the step again', async () => {
  const state: IScriptState = { steps: ['s1'] }
  await withRun({ journaled: true, state }, async (h) => {
    const ac = new AbortController()
    h.store.hooks.onAppend = (e) => {
      if (e.kind === 'tool') queueMicrotask(() => ac.abort())
    }
    await assert.rejects((await h.open()).run({ input: 'do it', signal: ac.signal }))
    h.store.hooks.onAppend = undefined
    const stopped = h.store.last()
    assert.equal(stopped.status, 'cancelled')
    assert.equal(stopped.iterations, 0)
    assert.equal(h.echoes(), 1)

    const before = h.llm.requests.length
    const result = await (await h.open()).run({ input: '', resumeFromRunId: stopped.runId })
    assert.equal(h.echoes(), 1)
    assert.deepEqual(h.since(before), ['executor', 'synthesizer'])
    assert.equal(result.iterations, 1)
  })
})

test('journal: after an append that failed, the resume replays what is on record', async () => {
  const state: IScriptState = { steps: ['s1'] }
  await withRun({ journaled: true, state }, async (h) => {
    // Round 2's response cannot be recorded: round 1 and the tool's result are on record.
    h.store.hooks.onAppend = (e) => {
      if (e.position === '1.1') throw new Error('disk full')
    }
    await assert.rejects((await h.open()).run({ input: 'do it' }), /disk full/)
    h.store.hooks.onAppend = undefined
    const failed = h.store.last()
    assert.equal(failed.status, 'failed')
    assert.equal(failed.iterations, 0)
    const before = h.llm.requests.length
    const result = await (await h.open()).run({ input: '', resumeFromRunId: failed.runId })
    assert.equal(h.echoes(), 1)
    assert.deepEqual(h.since(before), ['executor', 'synthesizer'])
    assert.equal(result.iterations, 1)
  })
})

test('journal + tiers: a step that failed on every tier is resumed without running its write again', async () => {
  const state: IScriptState = {
    steps: ['s1'],
    complexity: 'low',
    // The light model fails in round 2, and the model the step escalates to is down too.
    fail: (r, s) =>
      s === 'executor' && (hasToolResult(r) || r.model !== 'lite') ? 500 : undefined,
  }
  const config: Partial<IAgentConfig> = { executorTiers: { light: { model: 'lite' } } }
  await withRun({ journaled: true, state, config }, async (h) => {
    const { events: firstEvents, onEvent: onFirst } = collect()
    await assert.rejects((await h.open()).run({ input: 'do it', onEvent: onFirst }), /scripted 500/)
    assert.equal(ofType(firstEvents, 'step.escalated').length, 1, 'the step escalated, then failed')
    const failed = h.store.last()
    assert.equal(failed.iterations, 0)
    assert.equal(failed.escalations ?? 0, 0, 'the escalation belongs to the step that is replayed')
    assert.equal(h.echoes(), 1)

    state.fail = undefined
    const before = h.llm.requests.length
    const { events, onEvent } = collect()
    const result = await (await h.open()).run({ input: '', resumeFromRunId: failed.runId, onEvent })
    assert.equal(result.text, 'All done.')
    assert.equal(h.echoes(), 1)
    assert.deepEqual(h.since(before), ['executor', 'synthesizer'])
    assert.equal(h.llm.requests[before].model, 'lite')
    assert.equal(diverged(events), 0)
    assert.equal(result.iterations, 1)
  })
})

// As a park does: what the user said during the step that failed is in the record, although the
// rest of the record is the run at that step's start. (A replay then stops matching at the
// step's first call - its prompt has the message now - and says so: forgetting what the user
// said would be worse.)
test('journal: what the user said during the step that failed is kept in the record', async () => {
  const control = createRunControl()
  const state: IScriptState = {
    steps: ['s1'],
    fail: (r, s) => {
      if (s === 'executor' && !hasToolResult(r)) control.send('use the blue one')
      return roundTwo(r, s) ? 500 : undefined
    },
  }
  await withRun({ journaled: true, state }, async (h) => {
    await assert.rejects((await h.open()).run({ input: 'do it', control }), /scripted 500/)
    const failed = h.store.last()
    assert.equal(failed.iterations, 0)
    assert.deepEqual(
      failed.userUpdates?.map((u) => u.text),
      ['use the blue one'],
    )
    state.fail = () => undefined
    const { events, onEvent } = collect()
    const result = await (await h.open()).run({ input: '', resumeFromRunId: failed.runId, onEvent })
    assert.equal(result.text, 'All done.')
    assert.equal(diverged(events), 1, 'a replay that cannot be exact says so')
  })
})

// The limit of the replay, and that it is never silent: the stronger tier's own calls were
// recorded at the position the light model's failed call would have had. The resume replays up to
// there (the light model's write does not run again), says that it diverged, and goes on live.
test('journal + tiers: a step whose stronger tier had recorded calls replays up to the failed call, then diverges - once, out loud', async () => {
  const state: IScriptState = {
    steps: ['s1'],
    complexity: 'low',
    fail: (r, s) => (s === 'executor' && hasToolResult(r) ? 500 : undefined),
  }
  const config: Partial<IAgentConfig> = { executorTiers: { light: { model: 'lite' } } }
  await withRun({ journaled: true, state, config }, async (h) => {
    await assert.rejects((await h.open()).run({ input: 'do it' }), /scripted 500/)
    const failed = h.store.last()
    // Each tier's round 1 called the tool (the write guard lets the second through only when
    // the first did not succeed with the same arguments - here it answers from the first).
    const made = h.echoes()
    assert.ok(made >= 1)
    const positions = (h.store.journal.get(failed.runId) ?? [])
      .filter((e) => e.kind === 'model' && e.position.startsWith('1.'))
      .map((e) => e.position)
    assert.deepEqual(positions, ['1.0', '1.1'], 'the stronger tier recorded a call of its own')

    state.fail = undefined
    const { events, onEvent } = collect()
    const result = await (await h.open()).run({ input: '', resumeFromRunId: failed.runId, onEvent })
    assert.equal(result.text, 'All done.')
    assert.equal(h.echoes(), made, 'no write ran again')
    const d = ofType(events, 'journal.diverged')
    assert.equal(d.length, 1)
    assert.equal(d[0].position, '1.1')
    assert.equal(result.iterations, 1)
  })
})

// ── without a journal: snapshots only ────────────────────────────────────────────────────────────

test('no journal: a run that fails in a step runs that step again on resume - the failed attempt is not counted', async () => {
  const state: IScriptState = { steps: ['s1'], fail: (r, s) => (roundTwo(r, s) ? 500 : undefined) }
  await withRun({ journaled: false, state, config: { maxIterations: 1 } }, async (h) => {
    await assert.rejects((await h.open()).run({ input: 'do it' }), /scripted 500/)
    const failed = h.store.last()
    assert.equal(failed.status, 'failed')
    assert.equal(failed.iterations, 0, 'a step that did not finish is not an iteration')
    assert.equal(failed.stepIndex, 0)
    assert.equal(failed.trace.length, 0)
    // The rest is the run as it stands: the tool call that was made stays counted.
    assert.equal(failed.toolCallCount, 1)

    state.fail = undefined
    const before = h.llm.requests.length
    const result = await (await h.open()).run({ input: '', resumeFromRunId: failed.runId })
    assert.equal(result.text, 'All done.')
    // Nothing to replay from: the step starts over, its write included.
    assert.deepEqual(h.since(before), ['executor', 'executor', 'synthesizer'])
    assert.equal(h.echoes(), 2)
    assert.equal(result.trace.length, 1)
    assert.equal(result.iterations, 1)
  })
})

test('no journal: a replanner the provider refuses (401) fails the run - the resume does not run the finished step again', async () => {
  const state: IScriptState = {
    steps: ['s1', 's2'],
    fail: (_r, s) => (s === 'replanner' ? 401 : undefined),
  }
  await withRun({ journaled: false, state, config: { replanAfter: 'always' } }, async (h) => {
    await assert.rejects((await h.open()).run({ input: 'do it' }), /scripted 401/)
    const failed = h.store.last()
    assert.equal(failed.status, 'failed')
    assert.equal(failed.trace.length, 1, 'the step that was done is kept')
    assert.equal(failed.stepIndex, 1, 'and the run goes on after it')
    assert.equal(failed.iterations, 1)

    state.fail = undefined
    const before = h.llm.requests.length
    const result = await (await h.open()).run({ input: '', resumeFromRunId: failed.runId })
    assert.equal(result.text, 'All done.')
    assert.deepEqual(h.since(before), ['executor', 'executor', 'synthesizer'])
    assert.deepEqual(
      h.mcp.calls.map((c) => c.args),
      [{ text: 's1' }, { text: 's2' }],
      'step 1 did not run again',
    )
    assert.deepEqual(
      result.trace.map((r) => r.step.id),
      ['s1', 's2'],
      'one trace entry per step',
    )
    assert.equal(result.iterations, 2)
  })
})

test('no journal: a run that fails while the answer is written resumes at the answer', async () => {
  const state: IScriptState = {
    steps: ['s1', 's2'],
    replanner: 'finish',
    fail: (_r, s) => (s === 'synthesizer' ? 500 : undefined),
  }
  await withRun({ journaled: false, state, config: { replanAfter: 'always' } }, async (h) => {
    await assert.rejects((await h.open()).run({ input: 'do it' }), /scripted 500/)
    const failed = h.store.last()
    assert.equal(failed.status, 'failed')
    assert.equal(failed.trace.length, 1)
    // The replanner finished the run after step 1: no step is left, s2 included.
    assert.equal(failed.stepIndex, 2)
    assert.equal(failed.iterations, 1)

    state.fail = undefined
    const before = h.llm.requests.length
    const result = await (await h.open()).run({ input: '', resumeFromRunId: failed.runId })
    assert.equal(result.text, 'All done.')
    assert.deepEqual(h.since(before), ['synthesizer'])
    assert.equal(h.echoes(), 1)
    assert.equal(result.trace.length, 1)
    assert.equal(result.iterations, 1)
  })
})
