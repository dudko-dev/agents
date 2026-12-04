import assert from 'node:assert/strict'
import test from 'node:test'
import { trace, type Tracer } from '@opentelemetry/api'
import { startLocalMcpServer } from '@dudko.dev/test-servers'
import { tool } from 'ai'
import { z } from 'zod'
import {
  createAgent,
  createRunControl,
  type AgentEvent,
  type IAgent,
  type IAgentConfig,
  type IJournalEntry,
  type IModelCall,
  type IPersistence,
  type IRunSnapshot,
} from '../src/index.ts'
import { collect, ofType, stageOf, type Stage } from './helpers/loop.ts'
import {
  hasToolResult,
  startLocalOpenAI,
  toolNames,
  toolResults,
  userOf,
  type IChatRequest,
  type ILocalOpenAI,
  type IScriptedReply,
  type Script,
} from './helpers/openai-server.ts'

// planning: false - a run without a planner: no plan call, ONE step that is the whole request,
// with every tool, whose reply is the answer. Over real sockets: the scripted OpenAI-compatible
// endpoint (its log is the proof of which stages were called) and a real MCP server.

// Every span the agent opens, by name: the OpenTelemetry API hands out this tracer (set before
// the agent asks for one - a file is a process of its own under node --test).
const spans: string[] = []
const span = {
  setAttribute: () => span,
  setAttributes: () => span,
  setStatus: () => span,
  recordException: () => {},
  addEvent: () => span,
  updateName: () => span,
  end: () => {},
  isRecording: () => true,
  spanContext: () => ({ traceId: '0'.repeat(32), spanId: '0'.repeat(16), traceFlags: 0 }),
}
const recordingTracer = {
  startSpan: (name: string) => (spans.push(name), span),
  startActiveSpan: (name: string, ...rest: unknown[]) => {
    spans.push(name)
    return (rest.at(-1) as (s: typeof span) => unknown)(span)
  },
} as unknown as Tracer
trace.setGlobalTracerProvider({ getTracer: () => recordingTracer })

const MCP_TOOL = 'files__echo'

const answering =
  (answer = 'The answer [1].'): Script =>
  (req) => {
    switch (stageOf(req)) {
      case 'planner':
        return {
          text: JSON.stringify({
            thought: 'One step.',
            steps: [
              { id: 's1', description: 'Do it', expectedOutcome: 'done', suggestedTools: [] },
            ],
          }),
        }
      case 'executor':
        return hasToolResult(req)
          ? { text: answer }
          : { toolCalls: [{ name: MCP_TOOL, args: { text: 'query' } }] }
      case 'replanner':
        return { text: JSON.stringify({ mode: 'finish', reason: 'enough' }) }
      default:
        return { text: 'The synthesized answer.' }
    }
  }

interface IHarness {
  llm: ILocalOpenAI
  mcp: Awaited<ReturnType<typeof startLocalMcpServer>>
  open: (extra?: Partial<IAgentConfig>) => Promise<IAgent>
  stages: (from?: number) => Stage[]
  echoes: () => number
}

const withAgent = async (script: Script, body: (h: IHarness) => Promise<void>): Promise<void> => {
  const mcp = await startLocalMcpServer({})
  const llm = await startLocalOpenAI(script)
  const agents: IAgent[] = []
  try {
    await body({
      llm,
      mcp,
      open: async (extra = {}) => {
        const agent = await createAgent({
          clientName: 'planning-off-test',
          providerType: 'openai-compatible',
          baseURL: llm.baseURL,
          apiKey: 'not-a-real-key',
          model: 'scripted',
          mcpServers: { files: { url: mcp.url } },
          maxIterations: 6,
          maxStepsPerTask: 6,
          llmMaxRetries: 0,
          logLevel: 'none',
          planning: false,
          synthesize: false,
          ...extra,
        })
        agents.push(agent)
        return agent
      },
      stages: (from = 0) => llm.requests.slice(from).map((r) => stageOf(r)),
      echoes: () => mcp.calls.filter((c) => c.name === 'echo').length,
    })
  } finally {
    for (const agent of agents) await agent.close().catch(() => {})
    await llm.close()
    await mcp.close()
  }
}

const hostTool = () =>
  tool({
    description: 'Look a thing up',
    inputSchema: z.object({}),
    execute: async () => ({ ok: true }),
  })

test('planning: false - the planner is never called: one executor step answers, with a tool', async () => {
  await withAgent(answering(), async (h) => {
    const asked: IModelCall[] = []
    const agent = await h.open({
      sharedLimits: { beforeModelCall: (call) => void asked.push(call) },
    })
    spans.length = 0
    const { events, onEvent } = collect()
    const result = await agent.run({ input: 'What is in the base?', onEvent })

    assert.deepEqual(h.stages(), ['executor', 'executor'], 'two rounds of one step, nothing else')
    assert.equal(h.echoes(), 1)
    assert.equal(result.text, 'The answer [1].')
    assert.equal(result.trace.length, 1)
    assert.equal(result.iterations, 1)
    assert.deepEqual(
      asked.map((c) => c.stage),
      ['executor', 'executor'],
      'the shared limits are not asked about a planner call',
    )
    assert.ok(
      !ofType(events, 'usage').some((e) => e.phase === 'plan'),
      'no usage is charged to a stage that did not run',
    )
    assert.ok(!spans.includes('agent.plan'), 'no plan span is opened')
    assert.ok(
      spans.includes('agent.execute_step'),
      'the recorder does see the spans that are opened',
    )
  })
})

test('planning: false with the synthesizer on - the executor, then the synthesizer', async () => {
  await withAgent(answering(), async (h) => {
    const agent = await h.open({ synthesize: true })
    const result = await agent.run({ input: 'What is in the base?' })
    assert.deepEqual(h.stages(), ['executor', 'executor', 'synthesizer'])
    assert.equal(result.text, 'The synthesized answer.')
  })
})

test('planning on (the default, and true) - the planner is called, and its span opened', async () => {
  for (const extra of [{ planning: undefined }, { planning: true }] as Partial<IAgentConfig>[]) {
    await withAgent(answering(), async (h) => {
      const agent = await h.open(extra)
      spans.length = 0
      const { events, onEvent } = collect()
      await agent.run({ input: 'What is in the base?', onEvent })
      assert.equal(h.stages()[0], 'planner')
      assert.ok(spans.includes('agent.plan'))
      assert.equal(ofType(events, 'plan.created')[0].plan.steps[0].direct, undefined)
    })
  }
})

test('run({ planning }) overrides the config for one run, both ways', async () => {
  await withAgent(answering(), async (h) => {
    const off = await h.open({ planning: false })
    await off.run({ input: 'plan this one', planning: true })
    assert.equal(h.stages()[0], 'planner')
    const on = await h.open({ planning: true })
    const from = h.llm.requests.length
    await on.run({ input: 'answer this one', planning: false })
    assert.ok(!h.stages(from).includes('planner'))
  })
})

test('planning: false - the step has the MCP tools and the host tools, under plan-narrowed too', async () => {
  for (const toolSelectionStrategy of ['all', 'plan-narrowed'] as const) {
    await withAgent(answering(), async (h) => {
      const agent = await h.open({ tools: { lookup: hostTool() }, toolSelectionStrategy })
      await agent.run({ input: 'What is in the base?' })
      const offered = toolNames(h.llm.requests[0])
      assert.ok(offered.includes(MCP_TOOL), `${toolSelectionStrategy}: the MCP tool is offered`)
      assert.ok(offered.includes('lookup'), `${toolSelectionStrategy}: the host tool is offered`)
    })
  }
})

test('planning: false - the prompt is the request and the conversation, asked for as an answer', async () => {
  await withAgent(answering(), async (h) => {
    const agent = await h.open()
    await agent.run({
      input: 'And the second one?',
      history: [
        { role: 'user', content: 'Tell me about the first document.' },
        { role: 'assistant', content: 'It is the onboarding guide.' },
      ],
    })
    const prompt = userOf(h.llm.requests[0])
    assert.match(prompt, /Conversation history:[\s\S]*the onboarding guide/)
    assert.match(prompt, /Original user request:\nAnd the second one\?/)
    assert.match(prompt, /Your full reply is the answer the user reads/)
    // Nothing of a planned step: no plan to read, no step report asked for, no ban on tools.
    assert.doesNotMatch(prompt, /Overall plan|CURRENT STEP|concise summary|general knowledge/)
  })
})

test('planning: false - plan.created carries the one direct step, and the events stay in order', async () => {
  await withAgent(answering(), async (h) => {
    const agent = await h.open()
    const { events, onEvent } = collect()
    const result = await agent.run({ input: 'What is in the base?', onEvent })
    const created = ofType(events, 'plan.created')
    assert.equal(created.length, 1)
    assert.deepEqual(
      created[0].plan.steps.map((s) => [s.id, s.direct, s.requiresTools, s.description]),
      // The step's row reads as the request, in the user's words.
      [['direct', true, true, 'What is in the base?']],
    )
    assert.equal(created[0].plan.skills, undefined)
    assert.deepEqual(result.plan.steps, created[0].plan.steps)
    assert.deepEqual(
      events.map((e) => e.seq),
      events.map((_, i) => i + 1),
      'consecutive, from 1',
    )
    assert.deepEqual([...new Set(events.map((e) => e.attempt))], [1])
    const types = events.map((e) => e.type)
    assert.ok(types.indexOf('plan.created') < types.indexOf('step.start'))
    assert.equal(types.at(-1), 'final')
  })
})

test('planning: false - a long answer is the answer, whole (no trace clip)', async () => {
  const long = `${'A sentence of the answer. '.repeat(400)}The end.`
  assert.ok(long.length > 4000)
  await withAgent(answering(long), async (h) => {
    const agent = await h.open()
    const result = await agent.run({ input: 'Tell me everything.' })
    assert.equal(result.text, long)
  })
})

test('planning: false - a step that never answers within maxStepsPerTask gives an empty answer', async () => {
  const script: Script = () => ({ toolCalls: [{ name: MCP_TOOL, args: { text: 'again' } }] })
  await withAgent(script, async (h) => {
    const agent = await h.open({ maxStepsPerTask: 2 })
    const result = await agent.run({ input: 'What is in the base?' })
    assert.deepEqual(h.stages(), ['executor', 'executor'])
    assert.equal(result.text, '', 'the stand-in of a silent step is not an answer')
  })
})

test('planning: false - a message from the user during the step still reaches the replanner', async () => {
  const control = createRunControl()
  const script: Script = (req) => {
    switch (stageOf(req)) {
      case 'executor':
        if (/CURRENT STEP to execute \(id=more\)/.test(userOf(req))) return { text: 'In Russian.' }
        return hasToolResult(req)
          ? { text: 'The answer [1].' }
          : { toolCalls: [{ name: 'lookup', args: {} }] }
      case 'replanner':
        return {
          text: JSON.stringify({
            mode: 'revise',
            reason: 'the user asked for more',
            newPlan: {
              thought: 'one more',
              steps: [
                { id: 'more', description: 'Say it', expectedOutcome: 'said', suggestedTools: [] },
              ],
            },
          }),
        }
      default:
        return { text: 'unexpected' }
    }
  }
  await withAgent(script, async (h) => {
    const lookup = tool({
      description: 'Look a thing up',
      inputSchema: z.object({}),
      execute: async () => {
        control.send('answer in Russian')
        return { ok: true }
      },
    })
    const agent = await h.open({ tools: { lookup } })
    const { events, onEvent } = collect()
    const result = await agent.run({ input: 'What is in the base?', control, onEvent })
    assert.deepEqual(h.stages(), ['executor', 'executor', 'replanner', 'executor'])
    assert.equal(ofType(events, 'replan.decision')[0].cause, 'user-message')
    // The step the replanner added is an ordinary planned step.
    assert.deepEqual(
      result.trace.map((r) => [r.step.id, r.step.direct]),
      [
        ['direct', true],
        ['more', undefined],
      ],
    )
    assert.equal(result.text, 'The answer [1].\n\nIn Russian.')
  })
})

// A store that keeps everything a run writes, its journal included.
const makeStore = () => {
  const saved = new Map<string, IRunSnapshot>()
  const journal = new Map<string, IJournalEntry[]>()
  let last: IRunSnapshot | undefined
  const write = (s: IRunSnapshot) => {
    last = JSON.parse(JSON.stringify(s)) as IRunSnapshot
    saved.set(s.runId, last)
  }
  const persistence: IPersistence = {
    onRunStart: write,
    onStepComplete: write,
    onRunResume: write,
    onRunComplete: write,
    loadRun: (runId) => structuredClone(saved.get(runId) ?? null),
    journal: {
      append: (runId, entry) => {
        journal.set(runId, [
          ...(journal.get(runId) ?? []),
          JSON.parse(JSON.stringify(entry)) as IJournalEntry,
        ])
      },
      load: (runId) => structuredClone(journal.get(runId) ?? []),
    },
  }
  return { persistence, last: () => last as IRunSnapshot }
}

test('planning: false - a run that failed inside the step is resumed from its journal: no planner, the tool not run again', async () => {
  let failing = true
  const base = answering()
  const script = (req: IChatRequest): IScriptedReply =>
    failing && stageOf(req) === 'executor' && hasToolResult(req)
      ? { status: 500, text: 'scripted 500' }
      : base(req)
  await withAgent(script, async (h) => {
    const store = makeStore()
    const first = await h.open({ persistence: store.persistence })
    await assert.rejects(first.run({ input: 'What is in the base?' }), /scripted 500/)
    assert.equal(h.echoes(), 1)
    const failed = store.last()
    assert.equal(failed.status, 'failed')
    assert.equal(failed.plan?.steps[0].direct, true, 'the snapshot keeps the direct plan')

    failing = false
    const from = h.llm.requests.length
    // Resumed by an agent that plans: the plan is the snapshot's, the planner is not called.
    const second = await h.open({ persistence: store.persistence, planning: true })
    const events: AgentEvent[] = []
    const result = await second.run({
      input: '',
      resumeFromRunId: failed.runId,
      onEvent: (e) => events.push(e),
    })
    assert.equal(result.text, 'The answer [1].')
    assert.equal(h.echoes(), 1, 'the tool did not run again')
    // Round 1 is answered from the journal: only round 2 goes out, with the recorded result.
    assert.deepEqual(h.stages(from), ['executor'])
    assert.equal(toolResults(h.llm.requests[from]).length, 1)
    assert.equal(ofType(events, 'journal.diverged').length, 0)
    assert.equal(store.last().status, 'complete')
  })
})
