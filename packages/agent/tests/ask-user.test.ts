import assert from 'node:assert/strict'
import test from 'node:test'
import { tool } from 'ai'
import { z } from 'zod'
import {
  ASK_USER_TOOL,
  createAgent,
  createSubagentTool,
  type AgentEvent,
  type AskUserDecision,
  type IAgent,
  type IAgentConfig,
  type IAskUserRequest,
  type IJournalEntry,
  type IPersistence,
  type IRunSnapshot,
} from '../src/index.ts'
import { SPAWN_SUBAGENT_TOOL } from '../src/subagent-dynamic-shared.ts'
import {
  startLocalOpenAI,
  systemOf,
  toolNames,
  toolResults,
  userOf,
  type IChatRequest,
  type ILocalOpenAI,
  type IScriptedReply,
} from './helpers/openai-server.ts'
import { stageOf } from './helpers/loop.ts'
import { useVirtualTime } from './helpers/virtual-time.ts'

// config.askUser, end to end: the whole loop over real sockets against a scripted
// OpenAI-compatible endpoint. Every guard of the ask_user tool has a test here (the shared
// rules, case by case, in ask-user-shared.test.ts); the browser sibling's tests/ask-user.test.ts
// asserts the SAME event shapes (parity: the events are built by the shared file).

type Call = { name: string; args: unknown }
type Who = 'root' | 'helper' | 'child'

const whoOf = (req: IChatRequest): Who =>
  systemOf(req).includes('CHILD AGENT')
    ? 'child'
    : userOf(req).includes('HELPER-TASK')
      ? 'helper'
      : 'root'

const planJson = JSON.stringify({
  thought: 'Plan.',
  steps: [{ id: 's1', description: 'Step s1', expectedOutcome: 's1 done', suggestedTools: [] }],
})

// The executor's rounds of a step: the i-th answer once i rounds are done.
const roundOf = (req: IChatRequest): number =>
  req.messages.filter((m) => m.role === 'assistant').length

const script =
  (rounds: Partial<Record<Who, Call[][]>>) =>
  (req: IChatRequest): IScriptedReply => {
    switch (stageOf(req)) {
      case 'planner':
        return { text: planJson }
      case 'replanner':
        return { text: JSON.stringify({ mode: 'finish', reason: 'done' }) }
      case 'synthesizer':
        return { text: 'All done.' }
      default: {
        const mine = rounds[whoOf(req)] ?? []
        const i = roundOf(req)
        return i < mine.length
          ? { toolCalls: mine[i] }
          : { text: `results: ${toolResults(req).join(' | ')}` }
      }
    }
  }

const baseConfig = (baseURL: string, extra: Partial<IAgentConfig> = {}): IAgentConfig => ({
  clientName: 'ask-user',
  providerType: 'openai-compatible',
  baseURL,
  apiKey: 'not-a-real-key',
  model: 'scripted',
  mcpServers: {},
  maxIterations: 3,
  maxStepsPerTask: 6,
  llmMaxRetries: 0,
  logLevel: 'none',
  ...extra,
})

interface IRig {
  llm: ILocalOpenAI
  agent: IAgent
  events: AgentEvent[]
}

const withAgent = async (
  rounds: Partial<Record<Who, Call[][]>>,
  extra: Partial<IAgentConfig>,
  body: (rig: IRig) => Promise<void>,
): Promise<void> => {
  const llm = await startLocalOpenAI(script(rounds))
  const events: AgentEvent[] = []
  let agent: IAgent | undefined
  try {
    agent = await createAgent(baseConfig(llm.baseURL, extra), (e) => events.push(e))
    await body({ llm, agent, events })
  } finally {
    await agent?.close().catch(() => {})
    await llm.close()
  }
}

const flatten = (events: AgentEvent[]): AgentEvent[] =>
  events.flatMap((e) => (e.type === 'subagent.event' ? [e, ...flatten([e.event])] : [e]))
const of = <T extends AgentEvent['type']>(events: AgentEvent[], type: T) =>
  flatten(events).filter((e): e is Extract<AgentEvent, { type: T }> => e.type === type)
// An event as its shape: without the run's numbering.
const bare = (e: AgentEvent): Record<string, unknown> => {
  const { runId: _r, seq: _s, attempt: _a, ...rest } = e as Record<string, unknown>
  void [_r, _s, _a]
  return rest
}

const executorRequests = (llm: ILocalOpenAI, who: Who = 'root') =>
  llm.requests.filter((r) => stageOf(r) === 'executor' && whoOf(r) === who)
const lastResults = (llm: ILocalOpenAI, who: Who = 'root'): string[] => {
  const reqs = executorRequests(llm, who)
  return toolResults(reqs[reqs.length - 1])
}

const ASK = {
  question: 'How should I make‮ the picture?',
  options: [
    { label: 'Generate an image', description: 'uses the image quota' },
    { label: 'Draw it (SVG)​' },
  ],
}
const askCall = (args: unknown = ASK): Call => ({ name: ASK_USER_TOOL, args })

const answering =
  (
    answer: AskUserDecision | (() => AskUserDecision | Promise<AskUserDecision>),
    seen: IAskUserRequest[] = [],
  ) =>
  async (req: IAskUserRequest): Promise<AskUserDecision> => {
    seen.push(req)
    return typeof answer === 'function' ? answer() : answer
  }

// ── off: nothing changes ────────────────────────────────────────────────────

test('off: without a handler there is no tool, and the wire is byte for byte the one without askUser', async () => {
  const bodies: string[][] = []
  for (const askUser of [undefined, false, true, {}, { maxPerRun: 2 }] as const) {
    await withAgent({ root: [] }, askUser === undefined ? {} : { askUser }, async (rig) => {
      await rig.agent.run({ input: 'Do it' })
      for (const r of rig.llm.requests) {
        assert.ok(!toolNames(r).includes(ASK_USER_TOOL), 'no ask_user offered')
        assert.ok(!systemOf(r).includes('ASKING THE USER'), 'no prompt mentions it')
      }
      bodies.push(rig.llm.requests.map((r) => JSON.stringify(r)))
    })
  }
  for (const b of bodies.slice(1)) assert.deepEqual(b, bodies[0])
})

test('on: ask_user is offered to the executor, and the planner and the executor are told when to ask', async () => {
  await withAgent(
    { root: [] },
    { askUser: { onQuestion: answering({ declined: true }) } },
    async (rig) => {
      await rig.agent.run({ input: 'Do it' })
      const planner = rig.llm.requests.find((r) => stageOf(r) === 'planner') as IChatRequest
      const executor = executorRequests(rig.llm)[0]
      assert.match(systemOf(planner), /^You are the Planner/)
      assert.match(
        systemOf(planner),
        /ASKING THE USER:\nThe executor can ask the user ONE closed question/,
      )
      assert.match(systemOf(executor), /^You are the Executor/)
      assert.match(systemOf(executor), /ASKING THE USER:\nIf the current step cannot be done well/)
      assert.ok(toolNames(executor).includes(ASK_USER_TOOL))
      assert.ok(!toolNames(planner).includes(ASK_USER_TOOL))
      assert.equal(
        rig.agent.listTools().some((t) => t.name === ASK_USER_TOOL),
        false,
        'a built-in',
      )
    },
  )
})

test('on: a host tool named ask_user is refused at createAgent', async () => {
  const llm = await startLocalOpenAI(script({}))
  try {
    await assert.rejects(
      createAgent(
        baseConfig(llm.baseURL, {
          askUser: { onQuestion: answering({ declined: true }) },
          tools: {
            [ASK_USER_TOOL]: tool({
              description: 'x',
              inputSchema: z.object({}),
              execute: async () => 'x',
            }),
          },
        }),
      ),
      /ask_user/,
    )
  } finally {
    await llm.close()
  }
})

test('settings: a value that is not usable is a configuration error at createAgent', async () => {
  const llm = await startLocalOpenAI(script({}))
  try {
    for (const askUser of [
      { timeoutMs: -1 },
      { timeoutMs: Number.NaN },
      { maxPerRun: 0 },
      { maxPerRun: 1.5 },
      { onQuestion: 'yes' },
      'on',
    ]) {
      await assert.rejects(
        createAgent(baseConfig(llm.baseURL, { askUser: askUser as never })),
        /askUser/,
        JSON.stringify(askUser),
      )
    }
  } finally {
    await llm.close()
  }
})

// ── a question and its answers ──────────────────────────────────────────────

test('choice: the host is asked the cleaned question, the model reads the choice, the events say it - and only that', async () => {
  const seen: IAskUserRequest[] = []
  await withAgent(
    { root: [[askCall()]] },
    { askUser: { onQuestion: answering({ choice: ['Draw it (SVG)'] }, seen) } },
    async (rig) => {
      const result = await rig.agent.run({ input: 'Make a picture' })
      assert.equal(seen.length, 1)
      const req = seen[0]
      assert.deepEqual(
        {
          question: req.question,
          options: req.options,
          multiple: req.multiple,
          allowOther: req.allowOther,
        },
        {
          question: 'How should I make the picture?',
          options: [
            { label: 'Generate an image', description: 'uses the image quota' },
            { label: 'Draw it (SVG)' },
          ],
          multiple: false,
          allowOther: false,
        },
      )
      assert.equal(req.step?.id, 's1')
      assert.equal(typeof req.runId, 'string')
      assert.equal(req.subagent, undefined)
      assert.deepEqual(lastResults(rig.llm), ['The user chose: "Draw it (SVG)". Go on with that.'])
      const [asked] = of(rig.events, 'user.question-asked')
      const [answered] = of(rig.events, 'user.question-answered')
      assert.equal(asked.id, req.id)
      assert.deepEqual(bare(asked), {
        type: 'user.question-asked',
        id: req.id,
        question: 'How should I make the picture?',
        options: [
          { label: 'Generate an image', description: 'uses the image quota' },
          { label: 'Draw it (SVG)' },
        ],
        multiple: false,
        allowOther: false,
        step: req.step,
      })
      assert.deepEqual(bare(answered), {
        type: 'user.question-answered',
        id: req.id,
        action: 'choice',
        automatic: false,
        choice: ['Draw it (SVG)'],
      })
      assert.equal(result.text, 'All done.')
    },
  )
})

test('multiple: several labels when the question allows it, and only then', async () => {
  for (const multiple of [true, false]) {
    await withAgent(
      { root: [[askCall({ ...ASK, multiple })]] },
      { askUser: { onQuestion: answering({ choice: ['Generate an image', 'Draw it (SVG)'] }) } },
      async (rig) => {
        await rig.agent.run({ input: 'Make a picture' })
        const [answered] = of(rig.events, 'user.question-answered')
        if (multiple) {
          assert.deepEqual(
            [answered.action, answered.choice],
            ['choice', ['Generate an image', 'Draw it (SVG)']],
          )
          assert.match(
            lastResults(rig.llm)[0],
            /The user chose: "Generate an image", "Draw it \(SVG\)"/,
          )
        } else {
          assert.deepEqual(bare(answered), {
            type: 'user.question-answered',
            id: answered.id,
            action: 'declined',
            automatic: true,
            reason: 'invalid-answer',
          })
          assert.match(lastResults(rig.llm)[0], /could not be put to the user or was not answered/)
        }
      },
    )
  }
})

test('other: the person’s own words reach the model as the result - and never a question event', async () => {
  const typed = 'TYPED-BY-THE-PERSON: a watercolour fox'
  await withAgent(
    { root: [[askCall({ ...ASK, allowOther: true })]] },
    { askUser: { onQuestion: answering({ other: `${typed}‮` }) } },
    async (rig) => {
      await rig.agent.run({ input: 'Make a picture' })
      assert.deepEqual(lastResults(rig.llm), [
        `The user did not pick an option and answered in their own words: ${JSON.stringify(typed)}. Go on with that.`,
      ])
      const questions = flatten(rig.events).filter((e) => e.type.startsWith('user.question'))
      assert.equal(questions.length, 2)
      assert.ok(
        !JSON.stringify(questions).includes('TYPED-BY-THE-PERSON'),
        'no typed text in an event',
      )
      const [answered] = of(rig.events, 'user.question-answered')
      assert.deepEqual(bare(answered), {
        type: 'user.question-answered',
        id: answered.id,
        action: 'other',
        automatic: false,
      })
    },
  )
})

test('other: refused when the question did not allow it - counted as not answered', async () => {
  await withAgent(
    { root: [[askCall()]] },
    { askUser: { onQuestion: answering({ other: 'my own idea' }) } },
    async (rig) => {
      await rig.agent.run({ input: 'Make a picture' })
      const [answered] = of(rig.events, 'user.question-answered')
      assert.deepEqual(
        [answered.action, answered.automatic, answered.reason],
        ['declined', true, 'invalid-answer'],
      )
      assert.ok(!lastResults(rig.llm)[0].includes('my own idea'))
    },
  )
})

test('decline: the person said no - the model is told to decide and say what it assumed', async () => {
  await withAgent(
    { root: [[askCall()]] },
    { askUser: { onQuestion: answering({ declined: true }) } },
    async (rig) => {
      await rig.agent.run({ input: 'Make a picture' })
      const [answered] = of(rig.events, 'user.question-answered')
      assert.deepEqual(bare(answered), {
        type: 'user.question-answered',
        id: answered.id,
        action: 'declined',
        automatic: false,
      })
      assert.deepEqual(lastResults(rig.llm), [
        'The user chose not to answer. Do not ask again: go on with your best judgment, and say in your answer what you assumed.',
      ])
    },
  )
})

test('answers: a handler that fails, a label that was not offered, a park without a journal - not answered, automatic', async () => {
  const cases: [string, () => AskUserDecision | Promise<AskUserDecision>, string][] = [
    [
      'handler-error',
      () => Promise.reject(new Error('the person typed: secret-in-error')),
      'handler-error',
    ],
    ['not offered', () => ({ choice: ['Paint it'] }), 'invalid-answer'],
    ['two kinds', () => ({ choice: ['Draw it (SVG)'], declined: true }) as never, 'invalid-answer'],
    ['nothing', () => undefined as never, 'invalid-answer'],
    ['park', () => ({ park: true }), 'cannot-park'],
  ]
  for (const [what, answer, reason] of cases) {
    await withAgent(
      { root: [[askCall()]] },
      { askUser: { onQuestion: answering(answer) } },
      async (rig) => {
        const result = await rig.agent.run({ input: 'Make a picture' })
        const [answered] = of(rig.events, 'user.question-answered')
        assert.deepEqual(
          [answered.action, answered.automatic, answered.reason],
          ['declined', true, reason],
          what,
        )
        assert.equal(result.parked, undefined, what)
        assert.match(lastResults(rig.llm)[0], /was not answered\. Do not ask again/, what)
        assert.ok(
          !JSON.stringify(rig.events).includes('secret-in-error'),
          `${what}: the handler's text is not repeated`,
        )
      },
    )
  }
})

test('timeout: no answer within timeoutMs - the host signal says TimeoutError, the model goes on', async () => {
  let reason: unknown
  await withAgent(
    { root: [[askCall()]] },
    {
      askUser: {
        timeoutMs: 50,
        onQuestion: (_req, { signal }) =>
          new Promise<AskUserDecision>(() => {
            signal.addEventListener('abort', () => (reason = signal.reason))
          }),
      },
    },
    async (rig) => {
      await rig.agent.run({ input: 'Make a picture' })
      const [answered] = of(rig.events, 'user.question-answered')
      assert.deepEqual(bare(answered), {
        type: 'user.question-answered',
        id: answered.id,
        action: 'timeout',
        automatic: true,
      })
      assert.equal((reason as Error)?.name, 'TimeoutError')
      assert.match(lastResults(rig.llm)[0], /did not answer in time/)
    },
  )
})

test('stop: stopping the run ends the wait at once - stopped, automatic, the host signal aborted', async () => {
  const controller = new AbortController()
  let hostAborted = false
  await withAgent(
    { root: [[askCall()]] },
    {
      askUser: {
        timeoutMs: 0,
        onQuestion: (_req, { signal }) => {
          signal.addEventListener('abort', () => (hostAborted = true))
          setTimeout(() => controller.abort(), 30)
          return new Promise<AskUserDecision>(() => {})
        },
      },
    },
    async (rig) => {
      const started = Date.now()
      await rig.agent
        .run({ input: 'Make a picture', signal: controller.signal })
        .catch(() => undefined)
      assert.ok(Date.now() - started < 10_000, 'the stop did not wait for an answer')
      const [answered] = of(rig.events, 'user.question-answered')
      assert.deepEqual(bare(answered), {
        type: 'user.question-answered',
        id: answered.id,
        action: 'stopped',
        automatic: true,
      })
      assert.equal(hostAborted, true)
    },
  )
})

// ── bounds and the cap ──────────────────────────────────────────────────────

test('bounds: a bad input is a tool error the model can correct - nobody is asked, nothing is counted', async () => {
  const bad: [string, unknown, RegExp][] = [
    ['one option', { question: 'Q?', options: [{ label: 'A' }] }, /give 2 to 6 options \(got 1\)/],
    [
      'seven options',
      { question: 'Q?', options: 'ABCDEFG'.split('').map((label) => ({ label })) },
      /give 2 to 6 options \(got 7\)/,
    ],
    [
      'a duplicate',
      { question: 'Q?', options: [{ label: 'Same' }, { label: ' same ' }] },
      /labels must differ/,
    ],
    [
      'a long label',
      { question: 'Q?', options: [{ label: 'x'.repeat(81) }, { label: 'B' }] },
      /81 characters; keep it to 80/,
    ],
    [
      'a long description',
      { question: 'Q?', options: [{ label: 'A', description: 'd'.repeat(201) }, { label: 'B' }] },
      /201 characters; keep it to 200/,
    ],
    [
      'a long question',
      { question: 'q'.repeat(501), options: [{ label: 'A' }, { label: 'B' }] },
      /501 characters; keep it to 500/,
    ],
    [
      'an empty label',
      { question: 'Q?', options: [{ label: '​ ' }, { label: 'B' }] },
      /needs a non-empty/,
    ],
  ]
  for (const [what, args, message] of bad) {
    const seen: IAskUserRequest[] = []
    await withAgent(
      { root: [[askCall(args)], [askCall()]] },
      { askUser: { maxPerRun: 1, onQuestion: answering({ choice: ['Generate an image'] }, seen) } },
      async (rig) => {
        const result = await rig.agent.run({ input: 'Make a picture' })
        const [first] = result.trace[0].toolCalls
        assert.equal(first.ok, false, what)
        assert.match(JSON.stringify(first.output), message, what)
        // The bad call cost nothing: the good one after it is asked (maxPerRun 1).
        assert.equal(seen.length, 1, what)
        assert.equal(of(rig.events, 'user.question-asked').length, 1, what)
      },
    )
  }
})

test('cap: past maxPerRun the model is told to decide itself - the host is not asked, no event', async () => {
  const seen: IAskUserRequest[] = []
  await withAgent(
    { root: [[askCall()], [askCall({ ...ASK, question: 'And now?' })]] },
    { askUser: { maxPerRun: 1, onQuestion: answering({ choice: ['Generate an image'] }, seen) } },
    async (rig) => {
      await rig.agent.run({ input: 'Make a picture' })
      assert.equal(seen.length, 1)
      assert.equal(of(rig.events, 'user.question-asked').length, 1)
      assert.equal(of(rig.events, 'user.question-answered').length, 1)
      assert.match(
        lastResults(rig.llm)[1],
        /already asked the user 1 question\(s\) in this run - the most allowed\. Do not ask again/,
      )
    },
  )
})

test('cap: the default is 3 per run', async () => {
  const seen: IAskUserRequest[] = []
  const four = [1, 2, 3, 4].map((n) => [askCall({ ...ASK, question: `Q${n}?` })])
  await withAgent(
    { root: four },
    { askUser: { onQuestion: answering({ declined: true }, seen) } },
    async (rig) => {
      await rig.agent.run({ input: 'Ask a lot' })
      assert.deepEqual(
        seen.map((r) => r.question),
        ['Q1?', 'Q2?', 'Q3?'],
      )
    },
  )
})

// ── time ────────────────────────────────────────────────────────────────────

test('time: a question that takes longer than the step limit does not end the step', async (t) => {
  const vt = useVirtualTime(t)
  const stopped: boolean[] = []
  await withAgent(
    { root: [[askCall()]] },
    {
      llmTimeoutMs: 10_000,
      askUser: {
        timeoutMs: 0,
        onQuestion: async () => {
          stopped.push(await vt.stopped())
          vt.tick(30_000)
          return { choice: ['Generate an image'] }
        },
      },
    },
    async (rig) => {
      const result = await rig.agent.run({ input: 'Make a picture' })
      assert.deepEqual(stopped, [true], 'the step limit ran on while the person was asked')
      assert.deepEqual(
        result.trace[0].toolCalls.map((c) => [c.name, c.ok]),
        [[ASK_USER_TOOL, true]],
      )
      assert.equal(result.text, 'All done.')
    },
  )
})

// ── subagents ───────────────────────────────────────────────────────────────

test('subagents: a helper the model started asks through the run - marked, one count for the tree', async () => {
  const seen: IAskUserRequest[] = []
  await withAgent(
    {
      root: [
        [{ name: SPAWN_SUBAGENT_TOOL, args: { task: 'HELPER-TASK: pick a style' } }],
        [askCall({ ...ASK, question: 'Root asks?' })],
      ],
      helper: [[askCall({ ...ASK, question: 'Helper asks?' })]],
    },
    {
      subagents: { dynamic: true },
      askUser: { maxPerRun: 1, onQuestion: answering({ choice: ['Draw it (SVG)'] }, seen) },
    },
    async (rig) => {
      await rig.agent.run({ input: 'Make a picture' })
      assert.deepEqual(
        seen.map((r) => r.question),
        ['Helper asks?'],
        'the root is past the cap',
      )
      const start = of(rig.events, 'subagent.start')[0]
      assert.deepEqual(seen[0].subagent, { id: start.id, depth: 1 })
      // The helper's question reaches the run as the helper's event, marked.
      const nested = rig.events.find(
        (e) => e.type === 'subagent.event' && e.event.type === 'user.question-asked',
      ) as Extract<AgentEvent, { type: 'subagent.event' }>
      assert.deepEqual((nested.event as { subagent?: unknown }).subagent, {
        id: start.id,
        depth: 1,
      })
      assert.match(lastResults(rig.llm)[1], /already asked the user 1 question/)
    },
  )
})

test('subagents: a helper of an agent without ask_user does not have it', async () => {
  await withAgent(
    { root: [[{ name: SPAWN_SUBAGENT_TOOL, args: { task: 'HELPER-TASK: look' } }]] },
    { subagents: { dynamic: true } },
    async (rig) => {
      await rig.agent.run({ input: 'Look' })
      for (const r of rig.llm.requests) assert.ok(!toolNames(r).includes(ASK_USER_TOOL))
    },
  )
})

test('subagents: a subagent the host defined asks through the calling run - its own handler is never called', async () => {
  const parentSeen: IAskUserRequest[] = []
  const childSeen: IAskUserRequest[] = []
  const llm = await startLocalOpenAI(
    script({
      root: [[{ name: 'delegate', args: { task: 'CHILD-TASK' } }]],
      child: [[askCall({ ...ASK, question: 'Child asks?' })]],
    }),
  )
  const events: AgentEvent[] = []
  let agent: IAgent | undefined
  try {
    const child = (askUser: IAgentConfig['askUser']) =>
      createSubagentTool({
        name: 'delegate',
        description: 'Delegate a task',
        isolation: 'in-process',
        config: baseConfig(llm.baseURL, { systemPrompt: 'CHILD AGENT', askUser }),
      })
    agent = await createAgent(
      baseConfig(llm.baseURL, {
        tools: { delegate: child({ onQuestion: answering({ declined: true }, childSeen) }) },
        askUser: { onQuestion: answering({ choice: ['Generate an image'] }, parentSeen) },
      }),
      (e) => events.push(e),
    )
    await agent.run({ input: 'Delegate it' })
    assert.deepEqual(childSeen, [])
    assert.deepEqual(
      parentSeen.map((r) => r.question),
      ['Child asks?'],
    )
    const start = of(events, 'subagent.start')[0]
    assert.deepEqual(parentSeen[0].subagent, { id: start.id, depth: 1 })
    assert.deepEqual(lastResults(llm, 'child'), [
      'The user chose: "Generate an image". Go on with that.',
    ])
    await agent.close()

    // A child whose config does not let it ask has no ask_user, even under a run that has one.
    const before = llm.requests.length
    agent = await createAgent(
      baseConfig(llm.baseURL, {
        tools: { delegate: child(undefined) },
        askUser: { onQuestion: answering({ declined: true }) },
      }),
    )
    await agent.run({ input: 'Delegate it' })
    const childReqs = llm.requests.slice(before).filter((r) => whoOf(r) === 'child')
    assert.ok(childReqs.length > 0)
    for (const r of childReqs) assert.ok(!toolNames(r).includes(ASK_USER_TOOL))
  } finally {
    await agent?.close().catch(() => {})
    await llm.close()
  }
})

// ── parking (persistence.journal) ───────────────────────────────────────────

const memoryStore = () => {
  const saved = new Map<string, IRunSnapshot>()
  const journal = new Map<string, IJournalEntry[]>()
  const hooks: { onAppend?: (entry: IJournalEntry) => void } = {}
  const keep = (s: IRunSnapshot) => {
    saved.set(s.runId, JSON.parse(JSON.stringify(s)) as IRunSnapshot)
  }
  const persistence: IPersistence = {
    onRunStart: keep,
    onStepComplete: keep,
    onRunResume: keep,
    onRunPark: keep,
    onRunComplete: keep,
    loadRun: (runId) => structuredClone(saved.get(runId) ?? null),
    journal: {
      append: (runId, entry) => {
        hooks.onAppend?.(entry)
        const list = journal.get(runId) ?? []
        list.push(JSON.parse(JSON.stringify(entry)) as IJournalEntry)
        journal.set(runId, list)
      },
      load: (runId) => structuredClone(journal.get(runId) ?? []),
    },
  }
  return {
    saved,
    journal,
    persistence,
    set onAppend(fn: ((entry: IJournalEntry) => void) | undefined) {
      hooks.onAppend = fn
    },
  }
}

test('park: under a journal { park: true } parks the turn - the item is the question, its id the event’s - and the answer resumes it', async () => {
  const store = memoryStore()
  const seen: IAskUserRequest[] = []
  await withAgent(
    { root: [[askCall()]] },
    { persistence: store.persistence, askUser: { onQuestion: answering({ park: true }, seen) } },
    async (rig) => {
      const first = await rig.agent.run({ input: 'Make a picture' })
      assert.ok(first.parked, 'the run parked')
      const [item] = first.parked.items
      assert.equal(item.kind, 'tool')
      assert.equal(item.kind === 'tool' && item.toolName, ASK_USER_TOOL)
      const [asked] = of(rig.events, 'user.question-asked')
      assert.equal(item.id, asked.id, 'the question’s id is the item’s')
      assert.equal(seen[0].id, item.id)
      assert.equal(
        of(rig.events, 'user.question-answered').length,
        0,
        'nothing is answered at the park',
      )
      const note = item.kind === 'tool' ? (item.note ?? '') : ''
      assert.match(
        note,
        /^Question for the user: How should I make the picture\?\n1\. Generate an image - uses the image quota\n2\. Draw it \(SVG\)/,
      )
      assert.equal(store.saved.get(first.runId as string)?.status, 'waiting')

      rig.events.length = 0
      const second = await rig.agent.run({
        input: '',
        resumeFromRunId: first.runId,
        answers: { [item.id]: { output: { choice: ['Draw it (SVG)'] } } },
      })
      assert.equal(second.text, 'All done.')
      assert.equal(seen.length, 1, 'the host is not asked again')
      assert.equal(of(rig.events, 'user.question-asked').length, 0)
      const [answered] = of(rig.events, 'user.question-answered')
      assert.deepEqual(bare(answered), {
        type: 'user.question-answered',
        id: item.id,
        action: 'choice',
        automatic: false,
        choice: ['Draw it (SVG)'],
      })
      assert.deepEqual(lastResults(rig.llm), ['The user chose: "Draw it (SVG)". Go on with that.'])
    },
  )
})

test('park: an answer on the resume that does not fit the question is not used - not answered, automatic', async () => {
  for (const [what, answer] of [
    ['a label not offered', { output: { choice: ['Paint it'] } }],
    ['a failure', { error: 'the person left' }],
  ] as const) {
    const store = memoryStore()
    await withAgent(
      { root: [[askCall()]] },
      { persistence: store.persistence, askUser: { onQuestion: answering({ park: true }) } },
      async (rig) => {
        const first = await rig.agent.run({ input: 'Make a picture' })
        const [item] = first.parked?.items ?? []
        rig.events.length = 0
        await rig.agent.run({
          input: '',
          resumeFromRunId: first.runId,
          answers: { [item.id]: answer },
        })
        const [answered] = of(rig.events, 'user.question-answered')
        assert.deepEqual(
          [answered.id, answered.action, answered.automatic, answered.reason],
          [item.id, 'declined', true, what === 'a failure' ? 'handler-error' : 'invalid-answer'],
          what,
        )
        assert.match(lastResults(rig.llm)[0], /was not answered\. Do not ask again/, what)
      },
    )
  }
})

test('park: a question answered live under a journal is replayed on a resume - never asked again, and still counted', async () => {
  const store = memoryStore()
  const seen: IAskUserRequest[] = []
  const ac = new AbortController()
  // The process dies right after the answer is on record.
  store.onAppend = (e) => {
    if (e.kind === 'tool' && e.tool === ASK_USER_TOOL) queueMicrotask(() => ac.abort())
  }
  await withAgent(
    { root: [[askCall()], [askCall({ ...ASK, question: 'Second?' })]] },
    {
      persistence: store.persistence,
      askUser: { maxPerRun: 1, onQuestion: answering({ choice: ['Generate an image'] }, seen) },
    },
    async (rig) => {
      await assert.rejects(rig.agent.run({ input: 'Make a picture', signal: ac.signal }))
      assert.equal(seen.length, 1)
      store.onAppend = undefined
      const [runId] = [...store.saved.keys()]
      const resumed = await rig.agent.run({ input: '', resumeFromRunId: runId })
      assert.equal(resumed.text, 'All done.')
      assert.equal(seen.length, 1, 'the recorded answer is replayed, the host is not asked again')
      const shown = lastResults(rig.llm)
      assert.equal(shown[0], 'The user chose: "Generate an image". Go on with that.')
      // The replayed question counts: the second one is past maxPerRun 1.
      assert.match(shown[1], /already asked the user 1 question/)
    },
  )
})

test('cap: a checkpoint keeps the count - a resumed run does not get a fresh maxPerRun', async () => {
  const saved = new Map<string, IRunSnapshot>()
  const keep = (s: IRunSnapshot) => {
    saved.set(s.runId, JSON.parse(JSON.stringify(s)) as IRunSnapshot)
  }
  const persistence: IPersistence = {
    onRunStart: keep,
    onStepComplete: keep,
    onRunResume: keep,
    onRunComplete: keep,
    loadRun: (runId) => structuredClone(saved.get(runId) ?? null),
  }
  const seen: IAskUserRequest[] = []
  const controller = new AbortController()
  await withAgent(
    {
      root: [
        [askCall({ ...ASK, question: 'Q1?' })],
        [askCall({ ...ASK, question: 'Q2?' })],
        [{ name: 'hold', args: {} }],
      ],
    },
    {
      persistence,
      askUser: { onQuestion: answering({ declined: true }, seen) },
      tools: {
        hold: tool({
          description: 'Stops the run',
          inputSchema: z.object({}),
          execute: async () => {
            controller.abort()
            return 'held'
          },
        }),
      },
    },
    async (rig) => {
      await rig.agent.run({ input: 'Ask twice', signal: controller.signal }).catch(() => undefined)
      const [runId] = [...saved.keys()]
      assert.equal(saved.get(runId)?.questionsAsked, 2)
      seen.length = 0
      await rig.agent.run({ input: '', resumeFromRunId: runId })
      // The step runs again from its start (no journal): one question is left of 3.
      assert.deepEqual(
        seen.map((q) => q.question),
        ['Q1?'],
      )
    },
  )
})
