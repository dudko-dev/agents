import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { inspect } from 'node:util'
import { z } from 'zod'
import {
  ASK_USER_TOOL,
  createAgent,
  createSubagentTool,
  defineTool,
  MemoryRunStore,
  SPAWN_SUBAGENT_TOOL,
  type Agent,
  type AgentEvent,
  type AskUserAnswer,
  type AskUserRequest,
  type BrowserAgentConfig,
  type RunResult,
} from '../dist/index.js'
import { scriptedModel, stageOf, type CallInfo, type Reply } from './helpers/scripted-model.ts'
import { useVirtualTime } from './helpers/virtual-time.ts'

// config.askUser in the browser, end to end on a scripted model: every guard of the ask_user tool
// has a test here (the shared rules, case by case, are tested in the Node package's
// tests/ask-user-shared.test.ts, which also compares the two copies of the file). The event
// shapes asserted here are the SAME literal objects as in the Node package's tests/ask-user.test.ts:
// parity of the two cores (both build their events in the shared file).

type Calls = { name: string; args: unknown }[]
type Who = 'root' | 'helper' | 'child'

const planJson = JSON.stringify({ thought: 'Plan.', steps: [{ description: 'Step s1' }] })

const goalOf = (info: CallInfo): string => {
  const from = info.user.indexOf('GOAL: ')
  return (from < 0 ? info.user : info.user.slice(from)).split('\n\n')[0]
}
const whoOf = (info: CallInfo): Who =>
  info.system.includes('CHILD AGENT')
    ? 'child'
    : goalOf(info).includes('HELPER-TASK')
      ? 'helper'
      : 'root'

const resultsOf = (info: CallInfo): string[] =>
  ((info.options.prompt ?? []) as { role: string; content: unknown }[])
    .filter((m) => m.role === 'tool')
    .flatMap((m) => m.content as { type: string; output?: { value?: unknown } }[])
    .filter((p) => p.type === 'tool-result')
    .map((p) =>
      typeof p.output?.value === 'string' ? p.output.value : JSON.stringify(p.output?.value),
    )

const script =
  (rounds: Partial<Record<Who, Calls[]>>) =>
  (info: CallInfo): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: planJson }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      case 'synthesizer':
        return { text: 'All done.' }
      default: {
        const mine = rounds[whoOf(info)] ?? []
        return info.toolResults < mine.length
          ? { toolCalls: mine[info.toolResults] }
          : { text: `results: ${resultsOf(info).join(' | ')}` }
      }
    }
  }

interface Rig {
  agent: Agent
  calls: CallInfo[]
  events: AgentEvent[]
  go: (opts?: Parameters<Agent['run']>[1]) => Promise<RunResult>
}

const rig = async (
  rounds: Partial<Record<Who, Calls[]>>,
  extra: Partial<BrowserAgentConfig>,
): Promise<Rig> => {
  const model = scriptedModel(script(rounds))
  const agent = await createAgent({ model: model.model, toolMode: 'native', ...extra })
  const events: AgentEvent[] = []
  return {
    agent,
    calls: model.calls,
    events,
    go: (opts = {}) => agent.run('Make a picture', { onEvent: (e) => events.push(e), ...opts }),
  }
}

const flatten = (events: AgentEvent[]): AgentEvent[] =>
  events.flatMap((e) => (e.type === 'subagent.event' ? [e, ...flatten([e.event])] : [e]))
const of = <T extends AgentEvent['type']>(events: AgentEvent[], type: T) =>
  flatten(events).filter((e): e is Extract<AgentEvent, { type: T }> => e.type === type)
const bare = (e: AgentEvent): Record<string, unknown> => {
  const { seq: _s, attempt: _a, ...rest } = e as Record<string, unknown>
  void [_s, _a]
  return rest
}
const executorCalls = (r: Rig, who: Who = 'root') =>
  r.calls.filter((c) => stageOf(c) === 'executor' && whoOf(c) === who)
const lastResults = (r: Rig, who: Who = 'root'): string[] => {
  const calls = executorCalls(r, who)
  return resultsOf(calls[calls.length - 1])
}

const ASK = {
  question: 'How should I make‮ the picture?',
  options: [
    { label: 'Generate an image', description: 'uses the image quota' },
    { label: 'Draw it (SVG)​' },
  ],
}
const askCall = (args: unknown = ASK) => ({ name: ASK_USER_TOOL, args })
type Answer = AskUserAnswer | { park: true }
const answering =
  (answer: Answer | (() => Answer | Promise<Answer>), seen: AskUserRequest[] = []) =>
  async (req: AskUserRequest): Promise<AskUserAnswer> => {
    seen.push(req)
    return (typeof answer === 'function' ? await answer() : answer) as AskUserAnswer
  }

// ── off ─────────────────────────────────────────────────────────────────────

test('off: without a handler there is no tool, and every model call is the one without askUser', async () => {
  const seen: string[] = []
  for (const askUser of [undefined, false, true, {}, { maxPerRun: 2 }] as const) {
    const r = await rig({ root: [] }, askUser === undefined ? {} : { askUser })
    await r.go()
    for (const c of r.calls) {
      assert.ok(!c.tools.includes(ASK_USER_TOOL), 'no ask_user offered')
      assert.ok(!c.system.includes('ASKING THE USER'), 'no prompt mentions it')
    }
    seen.push(
      JSON.stringify(r.calls.map((c) => ({ system: c.system, user: c.user, tools: c.tools }))),
    )
  }
  for (const s of seen.slice(1)) assert.equal(s, seen[0])
})

test('on: ask_user is offered to the executor; the planner and the executor are told when to ask', async () => {
  const r = await rig({ root: [] }, { askUser: { onQuestion: answering({ declined: true }) } })
  await r.go()
  const planner = r.calls.find((c) => stageOf(c) === 'planner') as CallInfo
  const executor = executorCalls(r)[0]
  assert.match(
    planner.system,
    /ASKING THE USER:\nThe executor can ask the user ONE closed question/,
  )
  assert.match(executor.system, /ASKING THE USER:\nIf the current step cannot be done well/)
  assert.ok(executor.tools.includes(ASK_USER_TOOL))
  assert.ok(
    !r.agent.listTools().some((t) => t.name === ASK_USER_TOOL),
    'a built-in, not a host tool',
  )
})

test('on: a host tool named ask_user is refused at createAgent; unusable settings throw', async () => {
  const { model } = scriptedModel(script({}))
  await assert.rejects(
    createAgent({
      model,
      askUser: { onQuestion: answering({ declined: true }) },
      tools: {
        [ASK_USER_TOOL]: defineTool({
          description: 'x',
          inputSchema: z.object({}),
          execute: async () => 'x',
        }),
      },
    }),
    /ask_user/,
  )
  for (const askUser of [{ timeoutMs: -1 }, { maxPerRun: 0 }, { onQuestion: 'yes' }, 'on']) {
    await assert.rejects(createAgent({ model, askUser: askUser as never }), /askUser/)
  }
})

// ── a question and its answers ──────────────────────────────────────────────

test('choice: the host is asked the cleaned question, the model reads the choice, the events say it - parity with the Node core', async () => {
  const seen: AskUserRequest[] = []
  const r = await rig(
    { root: [[askCall()]] },
    { askUser: { onQuestion: answering({ choice: ['Draw it (SVG)'] }, seen) } },
  )
  const result = await r.go()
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
  assert.equal(typeof req.runId, 'string')
  assert.equal(req.step?.description, 'Step s1')
  assert.equal(req.subagent, undefined)
  assert.deepEqual(lastResults(r), ['The user chose: "Draw it (SVG)". Go on with that.'])
  const [asked] = of(r.events, 'user.question-asked')
  const [answered] = of(r.events, 'user.question-answered')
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
  assert.equal(result.final, 'All done.')
})

test('other: the person’s own words reach the model as the result - and never a question event', async () => {
  const typed = 'TYPED-BY-THE-PERSON: a watercolour fox'
  const r = await rig(
    { root: [[askCall({ ...ASK, allowOther: true })]] },
    { askUser: { onQuestion: answering({ other: `${typed}‮` }) } },
  )
  await r.go()
  assert.deepEqual(lastResults(r), [
    `The user did not pick an option and answered in their own words: ${JSON.stringify(typed)}. Go on with that.`,
  ])
  const questions = flatten(r.events).filter((e) => e.type.startsWith('user.question'))
  assert.equal(questions.length, 2)
  assert.ok(!JSON.stringify(questions).includes('TYPED-BY-THE-PERSON'))
  const [answered] = of(r.events, 'user.question-answered')
  assert.deepEqual(bare(answered), {
    type: 'user.question-answered',
    id: answered.id,
    action: 'other',
    automatic: false,
  })
})

test('other: the person’s own words never reach a log line, even at debug - the model still reads them', async () => {
  const typed = 'TYPED-BY-THE-PERSON: a watercolour fox'
  const lines: string[] = []
  const line = (...args: unknown[]) =>
    lines.push(args.map((a) => (typeof a === 'string' ? a : inspect(a, { depth: 12 }))).join(' '))
  // The model's own text does not repeat the answer here (a model may quote it - that is its
  // output, logged like any): what is checked is what the core itself puts in a line.
  const base = script({ root: [[askCall({ ...ASK, allowOther: true })]] })
  const model = scriptedModel((info) => {
    const reply = base(info)
    return reply.text?.startsWith('results: ') ? { text: 'Drew it as asked.' } : reply
  })
  const agent = await createAgent({
    model: model.model,
    toolMode: 'native',
    askUser: { onQuestion: answering({ other: typed }) },
    logLevel: 'debug',
    logger: { error: line, warn: line, info: line, debug: line },
  })
  const r = { agent, calls: model.calls, events: [] } as unknown as Rig
  await agent.run('Make a picture')
  // The lines that print tool results are there (so the check below means something)...
  assert.ok(lines.some((l) => l.includes(`tool result: ${ASK_USER_TOOL}`)))
  assert.ok(lines.some((l) => /step 1 detail:/.test(l)))
  // ...and none holds what the person typed.
  assert.deepEqual(
    lines.filter((l) => l.includes('TYPED-BY-THE-PERSON')),
    [],
  )
  assert.ok(lastResults(r)[0].includes('TYPED-BY-THE-PERSON'))
})

test('decline: the person said no - the model is told to decide and say what it assumed', async () => {
  const r = await rig(
    { root: [[askCall()]] },
    { askUser: { onQuestion: answering({ declined: true }) } },
  )
  await r.go()
  const [answered] = of(r.events, 'user.question-answered')
  assert.deepEqual(bare(answered), {
    type: 'user.question-answered',
    id: answered.id,
    action: 'declined',
    automatic: false,
  })
  assert.deepEqual(lastResults(r), [
    'The user chose not to answer. Do not ask again: go on with your best judgment, and say in your answer what you assumed.',
  ])
})

test('answers: a failing handler, a label not offered, a park (the server package’s) - not answered, automatic', async () => {
  const cases: [string, () => Answer | Promise<Answer>, string][] = [
    ['handler-error', () => Promise.reject(new Error('typed: secret-in-error')), 'handler-error'],
    ['not offered', () => ({ choice: ['Paint it'] }), 'invalid-answer'],
    [
      'several without multiple',
      () => ({ choice: ['Generate an image', 'Draw it (SVG)'] }),
      'invalid-answer',
    ],
    ['other not allowed', () => ({ other: 'mine' }), 'invalid-answer'],
    ['park', () => ({ park: true }), 'cannot-park'],
  ]
  for (const [what, answer, reason] of cases) {
    const r = await rig({ root: [[askCall()]] }, { askUser: { onQuestion: answering(answer) } })
    await r.go()
    const [answered] = of(r.events, 'user.question-answered')
    assert.deepEqual(
      [answered.action, answered.automatic, answered.reason],
      ['declined', true, reason],
      what,
    )
    assert.match(lastResults(r)[0], /was not answered\. Do not ask again/, what)
    assert.ok(!JSON.stringify(r.events).includes('secret-in-error'), what)
  }
})

test('timeout: no answer within timeoutMs - TimeoutError on the host signal, the model goes on', async () => {
  let reason: unknown
  const r = await rig(
    { root: [[askCall()]] },
    {
      askUser: {
        timeoutMs: 50,
        onQuestion: (_req, { signal }) =>
          new Promise<AskUserAnswer>(() => {
            signal.addEventListener('abort', () => (reason = signal.reason))
          }),
      },
    },
  )
  await r.go()
  const [answered] = of(r.events, 'user.question-answered')
  assert.deepEqual(bare(answered), {
    type: 'user.question-answered',
    id: answered.id,
    action: 'timeout',
    automatic: true,
  })
  assert.equal((reason as Error)?.name, 'TimeoutError')
  assert.match(lastResults(r)[0], /did not answer in time/)
})

test('stop: stopping the run ends the wait at once - stopped, automatic, the host signal aborted', async () => {
  const controller = new AbortController()
  let hostAborted = false
  const r = await rig(
    { root: [[askCall()]] },
    {
      askUser: {
        timeoutMs: 0,
        onQuestion: (_req, { signal }) => {
          signal.addEventListener('abort', () => (hostAborted = true))
          setTimeout(() => controller.abort(), 30)
          return new Promise<AskUserAnswer>(() => {})
        },
      },
    },
  )
  const started = Date.now()
  const result = await r.go({ signal: controller.signal })
  assert.ok(Date.now() - started < 10_000)
  assert.equal(result.stopped, true)
  const [answered] = of(r.events, 'user.question-answered')
  assert.deepEqual(bare(answered), {
    type: 'user.question-answered',
    id: answered.id,
    action: 'stopped',
    automatic: true,
  })
  assert.equal(hostAborted, true)
})

// ── bounds and the cap ──────────────────────────────────────────────────────

test('bounds: a bad input is a tool error the model can correct - nobody asked, nothing counted', async () => {
  const bad: [string, unknown, RegExp][] = [
    ['one option', { question: 'Q?', options: [{ label: 'A' }] }, /give 2 to 6 options \(got 1\)/],
    [
      'seven options',
      { question: 'Q?', options: 'ABCDEFG'.split('').map((label) => ({ label })) },
      /got 7/,
    ],
    [
      'a duplicate',
      { question: 'Q?', options: [{ label: 'Same' }, { label: 'same' }] },
      /labels must differ/,
    ],
    [
      'a long label',
      { question: 'Q?', options: [{ label: 'x'.repeat(81) }, { label: 'B' }] },
      /keep it to 80/,
    ],
    [
      'a long question',
      { question: 'q'.repeat(501), options: [{ label: 'A' }, { label: 'B' }] },
      /keep it to 500/,
    ],
  ]
  for (const [what, args, message] of bad) {
    const seen: AskUserRequest[] = []
    const r = await rig(
      { root: [[askCall(args)], [askCall()]] },
      { askUser: { maxPerRun: 1, onQuestion: answering({ choice: ['Generate an image'] }, seen) } },
    )
    const result = await r.go()
    const [first] = result.trace[0].toolCalls
    assert.equal(first.ok, false, what)
    assert.match(
      String(first.output instanceof Error ? first.output.message : JSON.stringify(first.output)),
      message,
      what,
    )
    assert.equal(seen.length, 1, `${what}: the good call after it is asked`)
  }
})

test('cap: past maxPerRun the model is told to decide itself - the host is not asked, no event', async () => {
  const seen: AskUserRequest[] = []
  const r = await rig(
    { root: [[askCall()], [askCall({ ...ASK, question: 'And now?' })]] },
    { askUser: { maxPerRun: 1, onQuestion: answering({ choice: ['Generate an image'] }, seen) } },
  )
  await r.go()
  assert.equal(seen.length, 1)
  assert.equal(of(r.events, 'user.question-asked').length, 1)
  assert.match(
    lastResults(r)[1],
    /already asked the user 1 question\(s\) in this run - the most allowed/,
  )
})

test('cap: the default is 3 per run', async () => {
  const seen: AskUserRequest[] = []
  const four = [1, 2, 3, 4].map((n) => [askCall({ ...ASK, question: `Q${n}?` })])
  const r = await rig(
    { root: four },
    { askUser: { onQuestion: answering({ declined: true }, seen) } },
  )
  await r.go()
  assert.deepEqual(
    seen.map((q) => q.question),
    ['Q1?', 'Q2?', 'Q3?'],
  )
})

test('cap: a checkpoint keeps the count - a resumed run does not get a fresh maxPerRun', async () => {
  const seen: AskUserRequest[] = []
  const store = new MemoryRunStore()
  const controller = new AbortController()
  const hold = defineTool({
    description: 'Stops the run',
    inputSchema: z.object({}),
    execute: async () => {
      controller.abort()
      return 'held'
    },
  })
  const r = await rig(
    {
      root: [
        [askCall({ ...ASK, question: 'Q1?' })],
        [askCall({ ...ASK, question: 'Q2?' })],
        [{ name: 'hold', args: {} }],
      ],
    },
    {
      persistence: store,
      tools: { hold },
      askUser: { onQuestion: answering({ declined: true }, seen) },
    },
  )
  const first = await r.go({ signal: controller.signal })
  assert.equal(first.stopped, true)
  const snapshot = await store.loadRun(first.runId as string)
  assert.equal(snapshot?.questionsAsked, 2)
  seen.length = 0
  await r.agent.run('', { resumeFromRunId: first.runId })
  // The step runs again from its start (no journal in a page): one question is left of 3.
  assert.deepEqual(
    seen.map((q) => q.question),
    ['Q1?'],
  )
})

// ── prompted mode, time ─────────────────────────────────────────────────────

test('prompted mode: the tool is in the catalogue with its hint, and a salvaged call is asked', async () => {
  const seen: AskUserRequest[] = []
  const model = scriptedModel((info) => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: JSON.stringify({ reply: 'ok', plan: ['Ask how'], skills: [] }) }
      case 'executor':
        return info.user.includes('TOOL RESULTS') || resultsOf(info).length
          ? { text: JSON.stringify({ reply: 'asked', actions: [] }) }
          : {
              text: JSON.stringify({
                reply: 'asking',
                actions: [{ tool: ASK_USER_TOOL, args: ASK }],
              }),
            }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      default:
        return { text: 'All done.' }
    }
  })
  const agent = await createAgent({
    model: model.model,
    toolMode: 'prompted',
    askUser: { onQuestion: answering({ choice: ['Generate an image'] }, seen) },
  })
  await agent.run('Make a picture')
  const executor = model.calls.find((c) => stageOf(c) === 'executor') as CallInfo
  assert.match(
    `${executor.system}\n${executor.user}`,
    /- ask_user\(\{ question: string, options: \{ label: string, description\?: string \}\[\], multiple\?: boolean, allowOther\?: boolean \}\): Ask the user ONE closed question/,
  )
  assert.deepEqual(
    seen.map((q) => q.question),
    ['How should I make the picture?'],
  )
})

test('time: a question that takes longer than the step limit does not end the step', async (t) => {
  const vt = useVirtualTime(t)
  const stopped: boolean[] = []
  const r = await rig(
    { root: [[askCall()]] },
    {
      chatTimeoutMs: 10_000,
      askUser: {
        timeoutMs: 0,
        onQuestion: async () => {
          stopped.push(await vt.stopped())
          vt.tick(30_000)
          return { choice: ['Generate an image'] }
        },
      },
    },
  )
  const result = await r.go()
  assert.deepEqual(stopped, [true], 'the step limit ran on while the person was asked')
  assert.deepEqual(
    result.trace[0].toolCalls.map((c) => [c.name, c.ok]),
    [[ASK_USER_TOOL, true]],
  )
  assert.equal(result.final, 'All done.')
})

// ── subagents ───────────────────────────────────────────────────────────────

test('subagents: a helper the model started asks through the run - marked, one count for the tree', async () => {
  const seen: AskUserRequest[] = []
  const r = await rig(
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
  )
  await r.go()
  assert.deepEqual(
    seen.map((q) => q.question),
    ['Helper asks?'],
  )
  const start = of(r.events, 'subagent.start')[0]
  assert.deepEqual(seen[0].subagent, { id: start.id, depth: 1 })
  const nested = r.events.find(
    (e) => e.type === 'subagent.event' && e.event.type === 'user.question-asked',
  ) as Extract<AgentEvent, { type: 'subagent.event' }>
  assert.deepEqual((nested.event as { subagent?: unknown }).subagent, { id: start.id, depth: 1 })
  assert.match(lastResults(r)[1], /already asked the user 1 question/)
})

test('subagents: a helper of an agent without ask_user does not have it', async () => {
  const r = await rig(
    { root: [[{ name: SPAWN_SUBAGENT_TOOL, args: { task: 'HELPER-TASK: look' } }]] },
    { subagents: { dynamic: true }, askUser: true },
  )
  await r.go()
  for (const c of r.calls) assert.ok(!c.tools.includes(ASK_USER_TOOL))
})

test('subagents: a subagent the host defined asks through the calling run - its own handler is never called', async () => {
  const parentSeen: AskUserRequest[] = []
  const childSeen: AskUserRequest[] = []
  const model = scriptedModel(
    script({
      root: [[{ name: 'delegate', args: { task: 'CHILD-TASK' } }]],
      child: [[askCall({ ...ASK, question: 'Child asks?' })]],
    }),
  )
  const child = (askUser: BrowserAgentConfig['askUser']) =>
    createSubagentTool({
      name: 'delegate',
      description: 'Delegate a task',
      config: { model: model.model, toolMode: 'native', systemPrompt: 'CHILD AGENT', askUser },
    })
  const events: AgentEvent[] = []
  const agent = await createAgent({
    model: model.model,
    toolMode: 'native',
    tools: { delegate: child({ onQuestion: answering({ declined: true }, childSeen) }) },
    askUser: { onQuestion: answering({ choice: ['Generate an image'] }, parentSeen) },
  })
  await agent.run('Delegate it', { onEvent: (e) => events.push(e) })
  assert.deepEqual(childSeen, [])
  assert.deepEqual(
    parentSeen.map((q) => q.question),
    ['Child asks?'],
  )
  const start = of(events, 'subagent.start')[0]
  assert.deepEqual(parentSeen[0].subagent, { id: start.id, depth: 1 })
  const childCalls = model.calls.filter((c) => stageOf(c) === 'executor' && whoOf(c) === 'child')
  assert.deepEqual(resultsOf(childCalls[childCalls.length - 1]), [
    'The user chose: "Generate an image". Go on with that.',
  ])

  // A child whose config does not let it ask has no ask_user, even under a run that has one.
  const before = model.calls.length
  const plain = await createAgent({
    model: model.model,
    toolMode: 'native',
    tools: { delegate: child(undefined) },
    askUser: { onQuestion: answering({ declined: true }) },
  })
  await plain.run('Delegate it')
  const later = model.calls.slice(before).filter((c) => whoOf(c) === 'child')
  assert.ok(later.length > 0)
  for (const c of later) assert.ok(!c.tools.includes(ASK_USER_TOOL))
})
