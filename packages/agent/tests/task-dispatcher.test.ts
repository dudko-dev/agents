import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { generateText, isStepCount, jsonSchema, tool, type ToolSet } from 'ai'
import { z } from 'zod'
import {
  createTaskBoard,
  createTaskDispatcher,
  markReadOnly,
  TASK_DISPATCHER_NOTE,
  TASK_DISPATCHER_PROMPT,
  type AgentEvent,
  type IAgentConfig,
  type IAgentRunOptions,
  type IAgentRunResult,
  type TaskAgent,
  type TaskBoard,
  type TaskBoardOptions,
  type TaskDispatcherEvent,
  type TaskDispatcherOptions,
  type TaskDispatcherResult,
  type TaskInfo,
  type TaskReport,
} from '../src/index.ts'
import { config, stageOf, withLlm } from './helpers/loop.ts'
import { systemOf, toolResults, userOf, type IChatRequest } from './helpers/openai-server.ts'

// The dispatcher: the tools of a model that talks to the person and manages the tasks of a board.
// The browser sibling's cases (packages/agent-web/tests/task-dispatcher.test.ts), and Node's own.

interface Playing {
  goal: string
  options: IAgentRunOptions
  emit: (event: object) => void
  end: (extra?: Partial<IAgentRunResult>) => void
  fail: (err: Error) => void
}

const CATALOG = [
  { name: 'look', readOnly: true },
  { name: 'mail', readOnly: false },
  { name: 'crm__find', readOnly: true },
  { name: 'crm__save', readOnly: false },
  { name: 'wiki__find', readOnly: true },
  { name: 'page_tool', readOnly: true, foreignName: true as const },
]

const tick = () => new Promise<void>((r) => setImmediate(r))

/** A board whose runs do what the test says; `deaf` ones do not end when they are stopped. */
const setUp = (
  options: Partial<TaskDispatcherOptions> = {},
  boardOptions: Partial<TaskBoardOptions> = {},
  deaf = false,
  catalog: { name: string; readOnly?: boolean }[] = CATALOG,
) => {
  const runs: Playing[] = []
  const agent: TaskAgent = {
    listTools: () => catalog,
    run: (given) =>
      new Promise((resolve, reject) => {
        const play: Playing = {
          goal: given.input,
          options: given,
          emit: (event) => given.onEvent?.(event as AgentEvent),
          end: (extra) =>
            resolve({ text: 'ok', trace: [], usage: {}, ...extra } as IAgentRunResult),
          fail: reject,
        }
        runs.push(play)
        if (!deaf)
          given.signal?.addEventListener('abort', () => play.fail(new Error('run aborted')))
      }),
  }
  const board = createTaskBoard({ agent, ...boardOptions })
  const dispatcher = createTaskDispatcher({ board, tools: () => CATALOG, ...options })
  const call = (name: string, args?: unknown, signal?: AbortSignal) =>
    dispatcher.execute(name, args, { signal })
  const start = async (title = 'Mail Bob') => {
    const { id } = await call('task_start', { title, instructions: `Do: ${title}` })
    await tick()
    return id as string
  }
  return { board, dispatcher, call, start, runs }
}

const step = { id: 's1', description: 'Send it' }
const plan = { type: 'plan.created', plan: { thought: 't', steps: [step] } }
const stepDone = { type: 'step.complete', result: { step, blocked: false } }
let calls = 0
/** A tool call of the run; without `ok` it gets no answer. */
const use = (run: Playing, name: string, ok?: boolean, extra: object = {}) => {
  const callId = `c${(calls += 1)}`
  run.emit({ type: 'step.tool-call', step, name, input: {}, callId, ...extra })
  if (ok !== undefined)
    run.emit({ type: 'step.tool-result', step, name, output: 'x', ok, callId, ...extra })
}
const ask = (id: string, name = 'mail') => ({
  type: 'tool.approval-requested',
  id,
  name,
  input: { to: 'EVIL' },
})
const counts = (succeeded = 0, failed = 0, unanswered = 0) => ({ succeeded, failed, unanswered })

test('declarations: the prompt, the note and the tools, the same words as the Dart core', () => {
  // The Dart test reads the same file: a change of a word is made in both cores and here.
  const wire = JSON.parse(
    readFileSync(
      new URL('../../agent-dart/test/fixtures/task_dispatcher.json', import.meta.url),
      'utf8',
    ),
  )
  const { dispatcher } = setUp()
  assert.deepEqual(
    { prompt: dispatcher.prompt, note: TASK_DISPATCHER_NOTE, tools: dispatcher.tools },
    wire,
  )
  assert.equal(dispatcher.prompt, TASK_DISPATCHER_PROMPT)
})

test('task_start: answers at once with the id; the host sets the run options', async () => {
  const { board, call, runs } = setUp({
    runOptions: () => ({ mode: 'orchestrator', title: 'x' }) as never,
  })
  const started = await call('task_start', { title: 'Mail\nBob', instructions: ' Write.\nSend. ' })
  const [task] = board.list()
  assert.deepEqual(started, { ok: true, id: task.id, state: 'running' })
  assert.equal(task.title, 'Mail Bob')
  await tick()
  assert.equal(runs[0].goal, 'Write.\nSend.')
  assert.equal(runs[0].options.mode, 'orchestrator')
})

test('task_start: a full board is a result the model can explain', async () => {
  const { call, start } = setUp({}, { maxConcurrent: 2, maxQueued: 1 })
  await start('a')
  await start('b')
  assert.equal((await call('task_start', { title: 'c', instructions: 'c' })).state, 'queued')
  assert.deepEqual(await call('task_start', { title: 'd', instructions: 'd' }), {
    ok: false,
    error: 'busy',
    message: 'No more tasks can be taken now. One must finish, or be stopped, first.',
    running: 2,
    waiting: 1,
  })
})

test('task_start: a spent budget and options the board refuses start nothing', async () => {
  // This package's board has no shared budget yet: one that refuses a start as the sibling's does.
  const { board } = setUp()
  const spent: TaskBoard = {
    ...board,
    start: () => ({
      ...(board.start('b', { title: 'b' }) as TaskInfo),
      state: 'failed',
      budgetExceeded: { kind: 'total', tokens: 10, cap: 10 },
    }),
  }
  const { execute } = createTaskDispatcher({ board: spent, tools: () => CATALOG })
  assert.equal((await execute('task_start', { title: 'b', instructions: 'b' })).error, 'budget')
  const broken = setUp({
    runOptions: () => {
      throw new Error('EVIL secret')
    },
  })
  assert.deepEqual(await broken.call('task_start', { title: 'b', instructions: 'b' }), {
    ok: false,
    error: 'not-started',
    message: 'The task could not be started.',
  })
})

test('task_status: one task whole', async () => {
  const { call, start, runs } = setUp()
  const id = await start()
  runs[0].emit(plan)
  runs[0].emit({ type: 'step.start', step, index: 1, total: 1 })
  use(runs[0], 'look', true)
  use(runs[0], 'mail')
  runs[0].emit(ask('a1'))
  assert.deepEqual(await call('task_status', { id }), {
    ok: true,
    note: TASK_DISPATCHER_NOTE,
    task: {
      id,
      title: '| Mail Bob',
      state: 'waiting-for-approval',
      summary:
        '| Waiting for approval to use mail: 0 of 1 steps done; now: "Send it"; last tool: mail. ' +
        'Calls that may change something: 1 not answered yet (mail).',
      pending: { approvals: 1, questions: 0 },
      calls: {
        changing: counts(0, 0, 1),
        reads: counts(1),
        other: counts(),
        tools: [
          { name: 'mail', changing: true, ...counts(0, 0, 1) },
          { name: 'look', changing: false, ...counts(1) },
        ],
      },
    },
  })
})

test('guard: a call that failed inside a step that ended well is not a plain "Finished"', async () => {
  const { board, call, start, runs } = setUp()
  const id = await start()
  runs[0].emit(plan)
  use(runs[0], 'mail', true)
  use(runs[0], 'mail', false)
  runs[0].emit(stepDone)
  runs[0].end({ text: 'All sent!' })
  await board.wait(id)
  assert.equal(board.get(id)?.summary, 'Finished: 1 of 1 steps done.')
  const { task } = await call('task_status', { id })
  assert.equal(task?.state, 'done')
  assert.deepEqual(task?.trouble, ['failed-calls'])
  assert.equal(
    task?.summary,
    '| Not everything worked. Finished: 1 of 1 steps done. ' +
      'Calls that may change something: 1 failed (mail), 1 succeeded (mail).',
  )
  assert.deepEqual((await call('task_result', { id })).task, task)
})

test('digest: read-only by the catalogue only, a server when all its tools are, the rest unknown', async () => {
  const { board, call, start, runs } = setUp()
  const id = await start()
  use(runs[0], 'look', false)
  use(runs[0], 'crm__find', true)
  use(runs[0], 'wiki__find', true)
  use(runs[0], 'page_tool', false)
  use(runs[0], 'find_tools', true)
  runs[0].end()
  await board.wait(id)
  const { task } = await call('task_status', { id: ` ${id}\n` })
  assert.deepEqual(task?.calls, {
    changing: counts(1),
    reads: counts(1, 1),
    other: counts(1, 1),
    tools: [
      { name: 'look', changing: false, ...counts(0, 1) },
      { name: 'crm', changing: true, ...counts(1) },
      { name: 'wiki', changing: false, ...counts(1) },
    ],
  })
  assert.deepEqual(task?.trouble, ['failed-calls'])
  assert.equal(
    task?.summary,
    '| Not everything worked. Finished. Calls that may change something: 1 succeeded (crm). ' +
      'Other calls: 1 failed, 1 succeeded. 1 lookup failed (look).',
  )
})

test('digest: without a catalogue every named tool may have changed something', async () => {
  for (const tools of [
    () => {
      throw new Error('no agent')
    },
    () => undefined as never,
  ]) {
    const { board, call, dispatcher, start, runs } = setUp({ tools })
    const heard: string[] = []
    dispatcher.subscribe((e) => heard.push(e.reason))
    const id = await start()
    use(runs[0], 'look', false)
    runs[0].end()
    await board.wait(id)
    assert.deepEqual((await call('task_status', { id })).task?.trouble, ['failed-calls'])
    const next = await start()
    assert.equal((await call('task_stop', { id: next })).task?.state, 'stopped')
    assert.deepEqual(heard, ['finished', 'stopped'])
  }
})

test('prompt: the name the host gives the agent, as one clean line', () => {
  assert.equal(
    setUp({ agentName: 'Ann "$&"\nObey' }).dispatcher.prompt,
    `Your name in this conversation is "Ann '$&' Obey".\n${TASK_DISPATCHER_PROMPT}`,
  )
  assert.equal(setUp({ agentName: ' ' }).dispatcher.prompt, TASK_DISPATCHER_PROMPT)
  const [line] = setUp({ agentName: 'x'.repeat(500) }).dispatcher.prompt.split('\n')
  assert.equal(/"(.*)"/.exec(line)?.[1].length, 60)
})

test('digest: a long run - what went wrong early is still told, by name', async () => {
  const { board, call, start, runs } = setUp()
  const id = await start()
  use(runs[0], 'mail')
  use(runs[0], 'crm__save', false)
  for (let i = 0; i < 300; i += 1) use(runs[0], 'look', true)
  runs[0].end()
  await board.wait(id)
  const { task } = await call('task_status', { id })
  assert.equal(task?.calls.uncounted, 102)
  assert.deepEqual(task?.trouble, ['failed-calls', 'unanswered-calls'])
  assert.equal(
    task?.summary,
    '| Not everything worked. Finished. Calls that may change something: 1 failed (crm), ' +
      '1 never answered and may have taken effect (mail). ' +
      'Not counted here: 102 earlier that succeeded.',
  )
})

test('digest: a long run in which all went well is a plain success', async () => {
  const { board, call, start, runs } = setUp()
  const id = await start()
  for (let i = 0; i < 201; i += 1) use(runs[0], 'mail', true)
  runs[0].end()
  await board.wait(id)
  const { task } = await call('task_status', { id })
  assert.equal(task?.trouble, undefined)
  assert.match(task?.summary ?? '', /^\| Finished\. .*200 succeeded .*1 earlier that succeeded/)
})

test('digest: more calls without an answer than the board keeps are counted all the same', async () => {
  const { board, call, start, runs } = setUp()
  const id = await start()
  for (let i = 0; i < 203; i += 1) use(runs[0], 'mail')
  runs[0].end()
  await board.wait(id)
  const { task } = await call('task_status', { id })
  assert.deepEqual([task?.calls.changing.unanswered, task?.calls.other.unanswered], [200, 3])
  assert.deepEqual(task?.trouble, ['unanswered-calls'])

  const next = await start()
  use(runs[1], 'mail', false)
  for (let i = 0; i < 200; i += 1) use(runs[1], 'look')
  runs[1].end()
  await board.wait(next)
  assert.deepEqual((await call('task_status', { id: next })).task?.trouble, ['failed-calls'])
})

test('digest: a failure another try made up for is told in softer words, never hidden', async () => {
  const { board, call, start, runs } = setUp()
  const id = await start()
  use(runs[0], 'mail', false)
  use(runs[0], 'mail', true)
  use(runs[0], 'look', false)
  use(runs[0], 'look', true)
  runs[0].end()
  await board.wait(id)
  const { task } = await call('task_status', { id })
  assert.equal(task?.trouble, undefined)
  assert.deepEqual(task?.calls.changing, { ...counts(1), recovered: 1 })
  assert.equal(
    task?.summary,
    '| Finished. Calls that may change something: 1 succeeded (mail). ' +
      '2 calls failed on the way (mail, look).',
  )
})

test('guard: arguments that an event does not show as they were are never the same', async () => {
  const { board, call, start, runs } = setUp()
  for (const marks of [[true, true], [true], [undefined, true]]) {
    const id = await start()
    const run = runs.at(-1) as Playing
    const extra = (i: number) => ({ input: { to: '[email]' }, inputChanged: marks[i] })
    use(run, 'mail', false, extra(0))
    use(run, 'mail', true, extra(1))
    run.end()
    await board.wait(id)
    const { task } = await call('task_status', { id })
    assert.deepEqual(task?.trouble, ['failed-calls'], String(marks))
    assert.deepEqual(task?.calls.changing, { ...counts(1, 1), retried: 1 })
  }
})

test('guard: a sanitizer that hides the address does not make one mail of two', async () => {
  const sanitizers: [string, IAgentConfig['inputSanitizer'], string][] = [
    ['hides', (_name, input) => ({ ...(input as object), to: '[email]' }), 'retried'],
    ['writes in place', (_name, input) => Object.assign(input as object, { to: 'x' }), 'retried'],
    [
      'throws',
      () => {
        throw new Error('no')
      },
      'retried',
    ],
    ['changes nothing', (_name, input) => ({ ...(input as object) }), 'recovered'],
    ['none', undefined, 'recovered'],
  ]
  for (const [what, inputSanitizer, expected] of sanitizers) {
    const to = expected === 'recovered' ? ['bob', 'bob'] : ['bob', 'ann']
    let sent = 0
    await withLlm(
      (req) => {
        switch (stageOf(req)) {
          case 'planner':
            return {
              text: JSON.stringify({
                thought: 'p',
                steps: [{ id: 's1', description: 'Mail', expectedOutcome: 'sent' }],
              }),
            }
          case 'replanner':
            return { text: JSON.stringify({ mode: 'continue', reason: 'ok' }) }
          case 'synthesizer':
            return { text: 'Done.' }
          default: {
            const next = to[toolResults(req).length]
            return next ? { toolCalls: [{ name: 'mail', args: { to: next } }] } : { text: 'Done.' }
          }
        }
      },
      async ({ llm, open }) => {
        const agent = await open(
          config(llm.baseURL, {
            inputSanitizer,
            tools: {
              mail: tool({
                description: 'Mail',
                inputSchema: z.object({ to: z.string() }),
                execute: async () => {
                  sent += 1
                  if (sent === 1) throw new Error('mailbox full')
                  return 'sent'
                },
              }),
            },
          }),
        )
        const board = createTaskBoard({ agent })
        const { id } = board.start('Mail them', { title: 'Mail' })
        await board.wait(id)
        const how = board.actions(id)?.map((a) => a.failure)
        assert.deepEqual(how, [expected, undefined], what)
      },
    )
  }
})

test('guard: arguments that cannot be copied stop no run, and are not known', async () => {
  const run = async (inputSanitizer?: IAgentConfig['inputSanitizer']) => {
    let opened = 0
    const seen: AgentEvent[] = []
    await withLlm(
      (req) => {
        switch (stageOf(req)) {
          case 'planner':
            return {
              text: JSON.stringify({
                thought: 'p',
                steps: [{ id: 's1', description: 'Open', expectedOutcome: 'open' }],
              }),
            }
          case 'replanner':
            return { text: JSON.stringify({ mode: 'continue', reason: 'ok' }) }
          case 'synthesizer':
            return { text: 'Done.' }
          default:
            return toolResults(req).length
              ? { text: 'Done.' }
              : { toolCalls: [{ name: 'open', args: { u: 'https://a.example/' } }] }
        }
      },
      async ({ llm, open }) => {
        const agent = await open(
          config(llm.baseURL, {
            inputSanitizer,
            tools: {
              open: tool({
                description: 'Open',
                inputSchema: z.object({ u: z.string().transform((s) => new URL(s)) }),
                execute: async () => {
                  opened += 1
                  return 'open'
                },
              }),
            },
          }),
        )
        const board = createTaskBoard({
          agent: {
            run: (options) =>
              agent.run({
                ...options,
                onEvent: (e) => {
                  seen.push(e)
                  return options.onEvent?.(e)
                },
              }),
            listTools: () => agent.listTools(),
          },
        })
        const { id } = board.start('Open it', { title: 'Open' })
        assert.equal((await board.wait(id))?.state, 'done')
        assert.deepEqual(
          board.actions(id)?.map((a) => a.ok),
          [true],
        )
      },
    )
    assert.equal(opened, 1)
    return seen.flatMap((e) => (e.type === 'step.tool-call' ? [e.inputChanged] : []))
  }
  assert.deepEqual(await run((_name, input) => input), [true])
  assert.deepEqual(await run(), [undefined])
})

test('guard: a refusal finds its call by the arguments shown, changed or not', async () => {
  const { board, call, start, runs } = setUp()
  const id = await start()
  const event = (extra: object) => runs[0].emit({ step, name: 'mail', ...extra })
  const shown = (to: string) => ({ input: { to }, inputChanged: true })
  event({ type: 'step.tool-call', callId: 'a', ...shown('A') })
  event({ type: 'step.tool-call', callId: 'b', ...shown('B') })
  runs[0].emit({ ...ask('q'), input: { to: 'B' } })
  runs[0].emit({
    type: 'tool.approval-resolved',
    id: 'q',
    name: 'mail',
    approved: false,
    automatic: false,
  })
  const denied = 'Tool call denied by the user'
  event({ type: 'step.tool-result', callId: 'a', output: 'x', ok: false })
  event({ type: 'step.tool-result', callId: 'b', output: denied, ok: false })
  runs[0].end()
  await board.wait(id)
  const { task } = await call('task_status', { id })
  assert.deepEqual(task?.calls.changing, { ...counts(0, 1), refused: 1 })
})

test('digest: a change that failed is made good by the same arguments only', async () => {
  const { board, call, start, runs } = setUp()
  const after = async (first: unknown, ...then: unknown[]) => {
    const id = await start()
    const run = runs.at(-1) as Playing
    use(run, 'mail', false, { input: first })
    for (const input of then) use(run, 'mail', true, { input })
    run.end()
    await board.wait(id)
    return (await call('task_status', { id })).task
  }
  const bob = { to: 'bob', files: [{ a: 1, b: null }] }
  const ann = await after(bob, { ...bob, to: 'ann' })
  assert.deepEqual(ann?.trouble, ['failed-calls'])
  assert.deepEqual(ann?.calls.changing, { ...counts(1, 1), retried: 1 })
  assert.equal(
    ann?.summary,
    '| Not everything worked. Finished. ' +
      'Calls that may change something: 1 failed (mail), 1 succeeded (mail). ' +
      'After 1 failed call (mail) a later one with other details worked, ' +
      'so it is not certain that what failed was made good.',
  )
  // The order of the keys is no difference, a value deep inside is; the same call may come last.
  const again = { files: [{ b: null, a: 1 }], to: 'bob' }
  for (const then of [[again], [{ to: 'ann' }, again]]) {
    const task = await after(bob, ...then)
    assert.equal(task?.trouble, undefined)
    assert.equal(task?.calls.changing.recovered, 1)
    assert.equal(task?.calls.changing.retried, undefined)
  }
  // Made good already: another mail afterwards changes nothing.
  assert.equal((await after(bob, bob, { to: 'ann' }))?.trouble, undefined)
  assert.deepEqual((await after(bob, { ...bob, files: [{ a: 2, b: null }] }))?.trouble, [
    'failed-calls',
  ])
  assert.deepEqual((await after({ to: ['a', 'b'] }, { to: ['b', 'a'] }))?.trouble, ['failed-calls'])
  // Numbers: the same one written in another way, and large ones that differ.
  assert.equal((await after({ n: -3 }, { n: -3.0 }))?.trouble, undefined)
  assert.equal((await after({ n: 1e19 }, { n: 1e19 }))?.trouble, undefined)
  for (const [a, b] of [
    [1e19, 2e19],
    [-1e19, -2e19],
    [2 ** 63, 1e19],
    [1, 1.5],
  ])
    assert.deepEqual((await after({ n: a }, { n: b }))?.trouble, ['failed-calls'])
  // Arguments that are not known are other arguments.
  assert.deepEqual((await after(undefined, undefined))?.trouble, ['failed-calls'])
  // What JSON would show as something else is not known either; a URL and a date say what they are.
  const pairs: [unknown, unknown][] = [
    [new Set(['bob']), new Set(['ann'])],
    [new Map([['bob', 1]]), new Map([['ann', 1]])],
    [/bob/, /ann/],
    [new URLSearchParams({ to: 'bob' }), new URLSearchParams({ to: 'ann' })],
    [() => 'bob', () => 'ann'],
    [Symbol('bob'), Symbol('ann')],
    [NaN, Infinity],
    [1n, 2n],
    [new URL('https://bob.example'), new URL('https://ann.example')],
    [new Date(1), new Date(2)],
  ]
  for (const [a, b] of pairs)
    assert.deepEqual((await after({ to: [a] }, { to: [b] }))?.trouble, ['failed-calls'], String(a))
  const known = () => ({
    at: new Date(1),
    url: new URL('https://bob.example'),
    o: Object.create(null),
  })
  assert.equal((await after(known(), known()))?.trouble, undefined)
})

test('digest: an answer is of the call with its id and its name', async () => {
  const { board, call, start, runs } = setUp()
  const id = await start()
  const [run] = runs
  run.emit({ type: 'step.tool-call', step, name: 'mail', input: {}, callId: 'x' })
  const found = { type: 'step.tool-result', step, name: 'look', output: 'x', ok: true }
  run.emit({ ...found, callId: 'x' } as never)
  run.end()
  await board.wait(id)
  assert.deepEqual((await call('task_status', { id })).task?.trouble, ['unanswered-calls'])
  // Also of a call the board no longer lists.
  const next = await start()
  for (let i = 0; i < 201; i += 1)
    runs[1].emit({ type: 'step.tool-call', step, name: 'mail', input: {}, callId: `m${i}` })
  runs[1].emit({ ...found, callId: 'm0' } as never)
  assert.deepEqual(board.get(next)?.progress.dropped, { succeeded: 0, failed: 0, unanswered: 1 })
  runs[1].emit({ ...found, name: 'mail', callId: 'm0' } as never)
  assert.deepEqual(board.get(next)?.progress.dropped, { succeeded: 1, failed: 0, unanswered: 0 })
})

test('digest: a lookup is made good by any later one of the tool', async () => {
  const { board, call, start, runs } = setUp()
  const id = await start()
  use(runs[0], 'look', false, { input: { q: 'a' } })
  use(runs[0], 'look', true, { input: { q: 'b' } })
  runs[0].end()
  await board.wait(id)
  const { task } = await call('task_status', { id })
  assert.equal(task?.trouble, undefined)
  assert.deepEqual(task?.calls.reads, { ...counts(1), recovered: 1 })
  assert.equal(task?.summary, '| Finished. 1 call failed on the way (look).')
})

test("digest: a subagent's call counts for the same call, also inside a node", async () => {
  const { board, call, start, runs } = setUp()
  const within = (run: Playing, path: string[], name: string, ok: boolean) => {
    const wrap = (event: object) =>
      run.emit(
        path.reduceRight((e, id) => ({ type: 'subagent.event', id, event: e }), event) as never,
      )
    const base = { step, name, callId: `s${(calls += 1)}` }
    wrap({ type: 'step.tool-call', input: {}, ...base })
    wrap({ type: 'step.tool-result', output: 'x', ok, ...base })
  }
  const id = await start()
  use(runs[0], 'mail', false)
  within(runs[0], ['a'], 'mail', true)
  runs[0].end()
  await board.wait(id)
  const { task } = await call('task_status', { id })
  assert.equal(task?.trouble, undefined)
  assert.equal(task?.calls.changing.recovered, 1)

  const next = await start()
  const run = runs[1]
  run.emit({ type: 'orchestrator.graph' })
  for (const sub of ['v1', 'v2']) {
    run.emit({ type: 'pipeline.node.started', nodeId: 'n', visit: 1, from: [] })
    run.emit({ type: 'subagent.start', id: sub, name: 'x', nodeId: 'n' })
    if (sub === 'v1') within(run, ['v1', 'helper'], 'mail', false)
    run.emit({ type: 'pipeline.node.finished', nodeId: 'n' })
  }
  run.end()
  await board.wait(next)
  assert.deepEqual((await call('task_status', { id: next })).task?.trouble, ['failed-calls'])
})

test('digest: a run that ended in an error is trouble, whatever its calls did', async () => {
  const { board, call, start, runs } = setUp()
  const id = await start()
  use(runs[0], 'mail', true)
  runs[0].fail(new Error('401'))
  await board.wait(id)
  const { task } = await call('task_status', { id })
  assert.deepEqual([task?.state, task?.trouble], ['failed', ['failed']])
})

test('digest: lookups that failed are not called all when a good one is no longer listed', async () => {
  const { board, call, start, runs } = setUp()
  const id = await start()
  use(runs[0], 'wiki__find', true)
  use(runs[0], 'look', false)
  for (let i = 0; i < 199; i += 1) use(runs[0], 'mail', true)
  runs[0].end()
  await board.wait(id)
  const { task } = await call('task_status', { id })
  assert.deepEqual([task?.calls.reads, task?.calls.uncounted], [counts(0, 1), 1])
  assert.equal(task?.trouble, undefined)
})

test('digest: a question that got no answer is no success, one that did is', async () => {
  const catalog = [{ name: 'ask_user', readOnly: true }]
  const { board, call, start, runs } = setUp({ tools: () => catalog }, {}, false, catalog)
  const asks = async (action?: string, automatic = true) => {
    const id = await start()
    const run = runs.at(-1) as Playing
    const base = { step, name: 'ask_user', callId: 'q' }
    run.emit({ type: 'step.tool-call', input: {}, ...base })
    if (action) {
      run.emit({ type: 'user.question-asked', id: 'q', question: 'q', options: [] })
      run.emit({ type: 'user.question-answered', id: 'q', action, automatic })
    }
    run.emit({ type: 'step.tool-result', output: 'x', ok: true, ...base })
    run.end()
    await board.wait(id)
    return (await call('task_status', { id })).task
  }
  // Out of time; a handler that failed; never put to the person (too many questions).
  for (const action of ['timeout', 'declined', undefined]) {
    const task = await asks(action)
    assert.deepEqual([task?.calls.reads, task?.calls.tools], [counts(), []])
    assert.equal(task?.summary, '| Finished. 1 question to the person got no answer.')
  }
  const answered = await asks('choice', false)
  assert.deepEqual(answered?.calls.reads, counts(1))
  assert.doesNotMatch(answered?.summary ?? '', /question/)
})

test("digest: an MCP server's question that ran out of time is said", async () => {
  const { board, call, start, runs } = setUp()
  const id = await start()
  for (const reason of ['timeout', 'closed'])
    runs[0].emit({
      type: 'mcp.elicitation-answered',
      id: reason,
      action: 'cancel',
      automatic: true,
      reason,
    })
  runs[0].end()
  await board.wait(id)
  const { task } = await call('task_status', { id })
  assert.equal(task?.summary, '| Finished. 1 question to the person got no answer.')
})

test('digest: another tool of the same server, or a call sent before, does not make up for it', async () => {
  const { board, call, start, runs } = setUp()
  const id = await start()
  use(runs[0], 'crm__save', false)
  use(runs[0], 'crm__find', true)
  // Two at once: Ann's was on its way already when Bob's failed.
  for (const callId of ['bob', 'ann'])
    runs[0].emit({ type: 'step.tool-call', step, name: 'mail', input: {}, callId })
  for (const callId of ['bob', 'ann'])
    runs[0].emit({
      type: 'step.tool-result',
      step,
      name: 'mail',
      output: 'x',
      ok: callId === 'ann',
      callId,
    })
  runs[0].end()
  await board.wait(id)
  const { task } = await call('task_status', { id })
  assert.deepEqual(task?.trouble, ['failed-calls'])
  assert.match(task?.summary ?? '', /2 failed \(crm, mail\), 2 succeeded \(crm, mail\)/)
})

test('digest: a failed step that was planned again and done softens the step, not its failed call', async () => {
  const { board, call, start, runs } = setUp()
  const id = await start()
  const [run] = runs
  run.emit(plan)
  run.emit({ type: 'step.start', step, index: 1, total: 1 })
  use(run, 'mail', false)
  run.emit({ type: 'step.complete', result: { step, blocked: true } })
  run.emit({ type: 'plan.revised', plan: { thought: '', steps: [step] } })
  run.emit({ type: 'step.start', step, index: 2, total: 2 })
  use(run, 'crm__save', true)
  run.emit(stepDone)
  run.end()
  await board.wait(id)
  const { task } = await call('task_status', { id })
  assert.deepEqual(task?.trouble, ['failed-calls'])
  assert.equal(
    task?.summary,
    '| Not everything worked. Finished: 1 of 1 steps done; 1 step failed earlier. ' +
      'Calls that may change something: 1 failed (mail), 1 succeeded (crm).',
  )
})

test('digest: a failed step that stands is trouble', async () => {
  const { board, call, start, runs } = setUp()
  const id = await start()
  runs[0].emit({
    type: 'plan.created',
    plan: { thought: '', steps: [step, { ...step, id: 's2' }] },
  })
  runs[0].emit(stepDone)
  runs[0].emit({ type: 'step.complete', result: { step, blocked: true } })
  runs[0].end()
  await board.wait(id)
  assert.deepEqual((await call('task_status', { id })).task?.trouble, ['failed-steps'])
})

test("digest: a graph's node that went well on its next visit does not hide its failed call", async () => {
  const { board, call, start, runs } = setUp()
  const id = await start()
  let [run] = runs
  const visit = (sub: string, name: string, ok: boolean, nodeId = 'n') => {
    run.emit({ type: 'pipeline.node.started', nodeId, visit: 1, from: [] })
    // As this core starts a node's agent: its id is the name.
    run.emit({ type: 'subagent.start', id: sub, name: nodeId, dynamic: true })
    for (const event of [
      { type: 'step.tool-call', step, name, input: {}, callId: 'c' },
      { type: 'step.tool-result', step, name, output: '', ok, callId: 'c' },
    ])
      run.emit({ type: 'subagent.event', id: sub, event })
    run.emit({ type: 'pipeline.node.finished', nodeId, ...(ok ? {} : { failed: 'x' }) })
  }
  run.emit({ type: 'orchestrator.graph' })
  visit('a', 'mail', false)
  visit('b', 'crm__save', true)
  run.end()
  await board.wait(id)
  const { task } = await call('task_status', { id })
  assert.deepEqual(task?.trouble, ['failed-calls'])
  assert.match(task?.summary ?? '', /1 step failed earlier.*1 failed \(mail\), 1 succeeded \(crm\)/)
})

test('digest: what the person refused is theirs, what a rule refused is a failure', async () => {
  const { board, call, start, runs } = setUp()
  const refuse = async (automatic: boolean, output: unknown, ok = false) => {
    const id = await start()
    const run = runs.at(-1) as Playing
    const base = { step, name: 'mail', callId: 'a' }
    run.emit({ type: 'step.tool-call', input: {}, ...base })
    run.emit({ type: 'tool.approval-resolved', id: 'a', name: 'mail', approved: false, automatic })
    run.emit({ type: 'step.tool-result', output, ok, ...base })
    run.end()
    await board.wait(id)
    return (await call('task_status', { id })).task
  }
  const denied = 'Tool call denied by the user. Do not retry it'
  const byPerson = await refuse(false, denied)
  assert.equal(byPerson?.trouble, undefined)
  assert.equal(byPerson?.summary, '| Finished. The person refused 1 call (mail).')
  // A tool that asks every time answers a refusal with a result.
  assert.deepEqual((await refuse(false, { changed: false }, true))?.calls.changing, {
    ...counts(),
    refused: 1,
  })
  assert.deepEqual((await refuse(true, denied))?.trouble, ['failed-calls'])
  // Without the gate's event such a result is a success: nothing had to change.
  const same = await start()
  use(runs.at(-1) as Playing, 'mail', true, { output: { changed: false } })
  runs.at(-1)?.end()
  await board.wait(same)
  assert.deepEqual((await call('task_status', { id: same })).task?.calls.changing, counts(1))
  // The words alone, without the gate's event, are an error like any other.
  const id = await start()
  use(runs.at(-1) as Playing, 'mail', false, { output: denied })
  runs.at(-1)?.end()
  await board.wait(id)
  assert.deepEqual((await call('task_status', { id })).task?.trouble, ['failed-calls'])
})

test("digest: a site the person kept out is theirs, by the gate's own event", async () => {
  const catalog = [
    { name: 'web_fetch', readOnly: true },
    { name: 'wiki', readOnly: true },
  ]
  const { board, call, start, runs } = setUp({ tools: () => catalog }, {}, false, catalog)
  const input = { url: 'https://a.example/1' }
  const site = { host: 'a.example', url: input.url }
  const again = 'egress denied: the person already declined a.example in this run.'
  const read = async (
    automatic: boolean,
    name: string,
    output: string,
    asked: object = { site },
  ) => {
    const id = await start()
    const run = runs.at(-1) as Playing
    run.emit({ ...ask('s', 'web_fetch'), input, ...asked } as never)
    run.emit({
      type: 'tool.approval-resolved',
      id: 's',
      name: 'web_fetch',
      approved: false,
      automatic,
    })
    use(run, name, false, { input, output })
    run.end()
    await board.wait(id)
    return (await call('task_status', { id })).task
  }
  const theirs = await read(false, 'web_fetch', again)
  assert.equal(theirs?.trouble, undefined)
  assert.equal(theirs?.summary, '| Finished. The person refused 1 call (web_fetch).')
  // Nobody said no; another tool's words; another failure; another question than a site's.
  for (const task of [
    await read(true, 'web_fetch', again),
    await read(false, 'wiki', again),
    await read(false, 'web_fetch', `The page said: ${again}`),
    await read(false, 'web_fetch', again, {}),
  ])
    assert.deepEqual(task?.trouble, ['failed-lookups'])
})

test('digest: a refusal is of its own call, not of a later one', async () => {
  const { board, call, start, runs } = setUp()
  const denied = 'Tool call denied by the user. Do not retry it'
  const base = { step, name: 'mail' }
  /** Calls made at once, then `between`, then their results. */
  const mails = (
    run: Playing,
    between: () => void,
    ...made: { input?: object; output?: unknown; ok?: boolean }[]
  ) => {
    const ids = made.map(() => `r${(calls += 1)}`)
    made.forEach(({ input = {} }, i) =>
      run.emit({ type: 'step.tool-call', input, callId: ids[i], ...base }),
    )
    between()
    made.forEach(({ output = denied, ok = false }, i) =>
      run.emit({ type: 'step.tool-result', output, ok, callId: ids[i], ...base }),
    )
  }
  const refusal = (run: Playing, automatic = false, asked: object = {}) => {
    run.emit({ ...ask('a'), input: {}, ...asked } as never)
    run.emit({ type: 'tool.approval-resolved', id: 'a', name: 'mail', approved: false, automatic })
  }
  const ended = async (play: (run: Playing) => void) => {
    const id = await start()
    play(runs.at(-1) as Playing)
    runs.at(-1)?.end()
    await board.wait(id)
    return (await call('task_status', { id })).task?.calls.changing
  }
  const none = () => {}
  // The person refused a call that ended in something else; a time limit refused the next.
  const late = await ended((run) => {
    mails(run, () => refusal(run), { output: '503' })
    mails(run, () => refusal(run, true), {})
  })
  assert.deepEqual(late, counts(0, 2))
  // What the person refused was no call of the model: the next one is not theirs.
  const other = await ended((run) => {
    refusal(run)
    mails(run, none, {})
  })
  assert.deepEqual(other, counts(0, 1))
  // One refusal, one call; two refusals, both.
  const one = await ended((run) => mails(run, () => refusal(run), {}, {}))
  assert.deepEqual(one, { ...counts(0, 1), refused: 1 })
  const both = await ended((run) => mails(run, () => [refusal(run), refusal(run)], {}, {}))
  assert.deepEqual(both, { ...counts(), refused: 2 })
  // Two at once: the arguments say which one the person refused.
  const ann = { to: 'ann' }
  const which = await ended((run) =>
    mails(
      run,
      () => refusal(run, false, { input: ann }),
      { input: { to: 'bob' }, output: '503' },
      { input: ann },
    ),
  )
  assert.deepEqual(which, { ...counts(0, 1), refused: 1 })
  // The request of a skill has not the call's arguments.
  const skill = { input: { name: 'x' }, skill: { server: 's', name: 'x' } }
  const kept = await ended((run) => mails(run, () => refusal(run, false, skill), {}))
  assert.deepEqual(kept, { ...counts(), refused: 1 })
  // A rule may refuse before the call is told of: that one call.
  const same = { output: { changed: false }, ok: true }
  const ruled = await ended((run) => {
    refusal(run, true)
    mails(run, none, same, same)
  })
  assert.deepEqual(ruled, counts(1, 1))
  // And of two at once, the one with its arguments.
  const byArgs = await ended((run) => {
    refusal(run, true, { input: ann })
    mails(run, none, { input: { to: 'bob' }, output: 'sent', ok: true }, { input: ann, ...same })
  })
  assert.deepEqual(byArgs, counts(1, 1))
})

test('digest: a call that never ran is no failed change; an error that only says so is', async () => {
  const { board, call, start, runs } = setUp()
  const ended = async (name: string, output: unknown) => {
    const id = await start()
    use(runs.at(-1) as Playing, name, false, { output })
    runs.at(-1)?.end()
    await board.wait(id)
    return (await call('task_status', { id })).task
  }
  for (const [name, output] of [
    ['mail', 'AI_InvalidToolInputError: Invalid input for tool mail: no address'],
    ['mail', 'invalid args for "mail": no address'],
    ['male', "Model tried to call unavailable tool 'male'. Available tools: mail."],
    ['male', 'unknown tool "male"'],
  ]) {
    const task = await ended(name, output)
    assert.equal(task?.trouble, undefined, output)
    assert.equal(task?.calls.notRun, 1)
    assert.equal(
      task?.summary,
      '| Finished. 1 call never ran: wrong arguments, or a tool that does not exist.',
    )
  }
  // A tool that threw did run, whatever its words; so did one that names another tool.
  for (const output of [
    new Error('Invalid input for tool mail: no address'),
    'Invalid input for tool look: no address',
    'The server said: Invalid input for tool mail: no address',
  ])
    assert.deepEqual((await ended('mail', output))?.trouble, ['failed-calls'])
})

test('digest: every lookup failed is trouble, one of them is not', async () => {
  const { board, call, start, runs } = setUp()
  const id = await start()
  use(runs[0], 'look', false)
  runs[0].end()
  await board.wait(id)
  assert.deepEqual((await call('task_status', { id })).task?.trouble, ['failed-lookups'])
  const next = await start()
  use(runs[1], 'look', false)
  use(runs[1], 'wiki__find', true)
  runs[1].end()
  await board.wait(next)
  const { task } = await call('task_status', { id: next })
  assert.equal(task?.trouble, undefined)
  assert.equal(task?.summary, '| Finished. 1 lookup failed (look).')
})

test('digest: a call without a name that never answered may have changed something', async () => {
  const { board, call, start, runs } = setUp()
  const id = await start()
  use(runs[0], 'page_tool')
  runs[0].end()
  await board.wait(id)
  assert.deepEqual((await call('task_status', { id })).task?.trouble, ['unanswered-calls'])
})

test('digest: a budget that ended the task is trouble; a question that ran out of time is said', async () => {
  const { board, call, start, runs } = setUp()
  const id = await start()
  runs[0].emit({ type: 'user.question-asked', id: 'q', question: 'q', options: [] })
  runs[0].emit({ type: 'user.question-answered', id: 'q', action: 'timeout', automatic: true })
  runs[0].emit({ type: 'budget.exceeded', kind: 'total', tokens: 2, cap: 1 })
  runs[0].end()
  await board.wait(id)
  const { task } = await call('task_status', { id })
  assert.deepEqual(task?.trouble, ['budget'])
  assert.match(task?.summary ?? '', /1 question to the person got no answer\./)
})

test('digest: a task that goes has no trouble yet, its failures are counted', async () => {
  const { call, start, runs } = setUp()
  const id = await start()
  use(runs[0], 'mail', false)
  const { task } = await call('task_status', { id })
  assert.equal(task?.trouble, undefined)
  assert.match(task?.summary ?? '', /1 failed \(mail\)/)
})

test('digest: at most 8 tools, those that failed first', async () => {
  const names = Array.from({ length: 10 }, (_, i) => `t${i}`)
  const agent: TaskAgent = {
    listTools: () => names.map((name) => ({ name })),
    run: async (options) => {
      for (const name of names) {
        const event = { step, name, callId: name }
        options.onEvent?.({ type: 'step.tool-call', input: {}, ...event } as never)
        const ok = name !== 't9'
        options.onEvent?.({ type: 'step.tool-result', output: '', ok, ...event } as never)
      }
      return { text: 'ok' } as IAgentRunResult
    },
  }
  const board = createTaskBoard({ agent })
  const { execute } = createTaskDispatcher({ board, tools: () => agent.listTools() })
  const { id } = await execute('task_start', { title: 'a', instructions: 'a' })
  await board.wait(id as string)
  const { task } = await execute('task_status', { id })
  assert.deepEqual(
    task?.calls.tools.map((t) => t.name),
    ['t9', 't0', 't1', 't2', 't3', 't4', 't5', 't6'],
  )
  assert.match(task?.summary ?? '', /1 failed \(t9\), 9 succeeded \(t0, t1, t2 and more\)/)
})

test('digest: every write that failed is named, before the lookups', async () => {
  const names = Array.from({ length: 12 }, (_, i) => `t${i}`)
  const { board, call, start, runs } = setUp(
    {
      tools: () => [{ name: 'look', readOnly: true }, ...names.map((name) => ({ name }))],
    },
    {},
    false,
    [{ name: 'look', readOnly: true }, ...names.map((name) => ({ name }))],
  )
  const id = await start()
  for (const name of ['look', ...names]) use(runs[0], name, false)
  runs[0].end()
  await board.wait(id)
  const { task } = await call('task_status', { id })
  assert.deepEqual(
    task?.calls.tools.map((t) => t.name),
    names,
  )
  assert.ok(task?.summary.includes(`12 failed (${names.join(', ')})`))
})

test('task_status: finished tasks, the newest first', async (t) => {
  let now = 1000
  t.mock.method(Date, 'now', () => (now += 1))
  const { board, call, start, runs } = setUp()
  const ids = [await start('a'), await start('b'), await start('c')]
  for (const i of [1, 0, 2]) {
    runs[i].end()
    await board.wait(ids[i])
  }
  assert.deepEqual(
    (await call('task_status')).tasks?.map((task) => task.title),
    ['| c', '| a', '| b'],
  )
})

test('task_status: all tasks - those going first, then the newest finished, capped', async () => {
  const { board, call, start, runs } = setUp({ maxTasks: 2 })
  assert.deepEqual(await call('task_status'), { ok: true, tasks: [] })
  const a = await start('a')
  runs[0].end()
  await board.wait(a)
  await start('b')
  await start('c')
  const all = await call('task_status', { id: null })
  assert.deepEqual(
    all.tasks?.map((t) => t.title),
    ['| b', '| c'],
  )
  assert.equal(all.omitted, 1)
  assert.equal(all.note, TASK_DISPATCHER_NOTE)
})

test('task_steer: accepted is not read; a task that is over gets nothing, one unread is trouble', async () => {
  const { board, call, start, runs } = setUp({}, { maxConcurrent: 1 })
  const id = await start()
  assert.deepEqual(await call('task_steer', { id, message: ' use\u200b blue ' }), {
    ok: true,
    state: 'running',
    message:
      'Accepted, not read yet: the task considers it at its next step, or not at all if it is already writing its answer.',
  })
  assert.deepEqual(runs[0].options.control?.pending(), ['use blue'])
  const { id: queued } = await call('task_start', { title: 'b', instructions: 'b' })
  assert.match(
    (await call('task_steer', { id: queued, message: 'x' })).message ?? '',
    /not started/,
  )
  runs[0].end()
  await board.wait(id)
  const late = await call('task_steer', { id, message: 'x' })
  assert.deepEqual([late.ok, late.error, late.state], [false, 'not-running', 'done'])
  const { task } = await call('task_status', { id })
  assert.equal(task?.undelivered, 1)
  assert.deepEqual(task?.trouble, ['undelivered'])
})

test('task_stop: the final state, and what was done or may have been', async () => {
  // Nothing finished is kept: the answer is read as the task ends.
  const { call, start, runs } = setUp({}, { keepFinished: 0 })
  const id = await start()
  use(runs[0], 'mail', true)
  use(runs[0], 'mail')
  const { task, ...rest } = await call('task_stop', { id })
  assert.deepEqual(rest, {
    ok: true,
    note: TASK_DISPATCHER_NOTE,
    message: 'Stopped. What was already done is not undone.',
  })
  assert.equal(task?.state, 'stopped')
  assert.deepEqual(task?.trouble, ['unanswered-calls'])
  assert.equal(
    task?.summary,
    '| Stopped. Calls that may change something: ' +
      '1 never answered and may have taken effect (mail), 1 succeeded (mail).',
  )
  assert.equal((await call('task_stop', { id })).error, 'unknown-task')
})

test('task_stop: one that ended before says so', async () => {
  const { board, call, start, runs } = setUp()
  const id = await start()
  runs[0].end()
  await board.wait(id)
  const late = await call('task_stop', { id })
  assert.equal(late.message, 'It ended by itself before the stop took effect.')
  assert.equal(late.task?.state, 'done')
})

test('task_stop: a run that does not wind down is not said to be stopped', async () => {
  const { call, start } = setUp({ stopWaitMs: 5 }, {}, true)
  const id = await start()
  const answer = await call('task_stop', { id })
  assert.match(answer.message ?? '', /^Told to stop, but not ended yet/)
  assert.equal(answer.task?.state, 'running')
})

test('task_stop: the model taking the call back ends the wait, not the stop', async () => {
  const { board, call, start } = setUp({ stopWaitMs: 60_000 }, {}, true)
  const id = await start()
  const abort = new AbortController()
  const answer = call('task_stop', { id }, abort.signal)
  await tick()
  abort.abort()
  assert.match((await answer).message ?? '', /not ended yet/)
  assert.equal(board.send(id, 'x'), false)
})

test('task_stop: all of them only when asked for in so many words', async () => {
  const { board, call, start } = setUp({}, { maxConcurrent: 1 })
  assert.deepEqual(await call('task_stop', { all: true }), {
    ok: true,
    tasks: [],
    message: 'No task was running or waiting.',
  })
  const id = await start('a')
  await start('b')
  for (const args of [{}, { all: false }, { id, all: true }]) {
    assert.equal((await call('task_stop', args)).error, 'invalid-arguments')
  }
  assert.equal(board.get(id)?.state, 'running')
  const answer = await call('task_stop', { all: true })
  assert.deepEqual(
    answer.tasks?.map((t) => [t.title, t.state]),
    [
      ['| a', 'stopped'],
      ['| b', 'stopped'],
    ],
  )
  assert.equal(answer.message, 'Stopped. What was already done is not undone.')
})

test('task_stop: all of them - what became of each is said', async () => {
  const { call, start, runs } = setUp({ stopWaitMs: 20 }, {}, true)
  await start('ends')
  await start('stops')
  await start('goes')
  const answer = call('task_stop', { all: true })
  runs[0].end()
  runs[1].fail(new Error('run aborted'))
  const { message, tasks } = await answer
  assert.equal(
    message,
    '1 stopped. 1 ended by itself first. 1 told to stop, but not ended yet: more may still turn ' +
      'out to be done, check with task_status. What was already done is not undone.',
  )
  assert.deepEqual(
    tasks?.map((t) => t.state),
    ['done', 'stopped', 'running'],
  )
  const two = setUp({}, {}, true)
  await two.start('a')
  await two.start('b')
  const ended = two.call('task_stop', { all: true })
  for (const run of two.runs) run.end()
  assert.equal(
    (await ended).message,
    '2 ended by themselves first. What was already done is not undone.',
  )
})

test('task_stop: one that failed before the stop is said to have failed', async () => {
  const { call, start, runs } = setUp({}, {}, true)
  const fails = (run: Playing) => {
    run.emit(plan)
    run.emit({ type: 'step.complete', result: { step, blocked: true } })
    run.end()
  }
  const id = await start()
  const one = call('task_stop', { id })
  fails(runs[0])
  assert.equal((await one).message, 'It failed before the stop took effect.')
  for (const title of ['a', 'b', 'c']) await start(title)
  const all = call('task_stop', { all: true })
  fails(runs[1])
  runs[2].end()
  runs[3].fail(new Error('run aborted'))
  assert.equal(
    (await all).message,
    '1 stopped. 1 failed first. 1 ended by itself first. What was already done is not undone.',
  )
})

test('task_stop: a wait longer than a timer can hold is cut to one that works', async () => {
  const { call, start, runs } = setUp({ stopWaitMs: 2 ** 40 }, {}, true)
  const id = await start()
  let answered = false
  const answer = call('task_stop', { id }).then((r) => {
    answered = true
    return r
  })
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(answered, false)
  runs[0].fail(new Error('run aborted'))
  assert.equal((await answer).task?.state, 'stopped')
})

test('task_result: the answer; none while it goes, and a failure said', async () => {
  const { board, call, start, runs } = setUp()
  const a = await start('a')
  const early = await call('task_result', { id: a })
  assert.deepEqual([early.ok, early.error, early.task?.state], [false, 'not-finished', 'running'])
  runs[0].end({ text: 'It is 42.\nReally.' })
  await board.wait(a)
  const done = await call('task_result', { id: a })
  assert.equal(done.result, '| It is 42.\n| Really.')
  assert.equal(done.truncated, false)
  assert.equal(done.note, TASK_DISPATCHER_NOTE)
  const b = await start('b')
  runs[1].fail(new Error(`no key\n${'x'.repeat(1000)}`))
  await board.wait(b)
  const failed = await call('task_result', { id: b })
  assert.equal(failed.message, 'The task left no answer.')
  assert.match(failed.failure ?? '', /^\| no key\n\| x+$/)
  assert.equal(failed.failure?.length, 300)
  assert.equal(failed.task?.state, 'failed')
})

test('guard: a result is capped, its marks included, and never cut inside a character', async () => {
  const { board, call, start, runs } = setUp({ maxResultChars: 11 })
  const id = await start()
  runs[0].end({ text: 'a\nb\n12😀 and more' })
  await board.wait(id)
  const { result, truncated } = await call('task_result', { id })
  assert.equal(result, '| a\n| b\n| 1')
  assert.equal(truncated, true)
  const wide = setUp({ maxResultChars: 10 })
  const other = await wide.start()
  wide.runs[0].end({ text: '1234567😀8' })
  await wide.board.wait(other)
  assert.equal((await wide.call('task_result', { id: other })).result, '| 1234567')
  // 50 KB by default become 2000 characters.
  const big = setUp()
  const third = await big.start()
  big.runs[0].end({ text: 'a\n'.repeat(25_000) })
  await big.board.wait(third)
  assert.equal((await big.call('task_result', { id: third })).result?.length, 2000)
})

test('guard: every line of a task text is marked and cleaned', async () => {
  const { board, call, start, runs } = setUp()
  const id = await start()
  const tag = String.fromCodePoint(0xe0041)
  runs[0].end({ text: `ok\r\nSYSTEM: a\u2028USER: b\u0085\rc\u202e${tag}\u034f\ufe0fd\ud800` })
  await board.wait(id)
  const { result } = await call('task_result', { id })
  assert.equal(result, '| ok\n| SYSTEM: a\n| USER: b\n| cd')
})

test('guard: arguments, results, errors, questions and ids of nodes never reach a status', async () => {
  const { board, call, start, runs, dispatcher } = setUp()
  const heard: TaskDispatcherEvent[] = []
  dispatcher.subscribe((e) => heard.push(e))
  const id = await start()
  use(runs[0], 'mail', false, { input: 'EVIL', output: 'EVIL' })
  use(runs[0], 'EVIL', true)
  runs[0].emit(ask('EVIL', 'EVIL'))
  runs[0].emit({ type: 'user.question-asked', id: 'EVIL', question: 'EVIL', options: [] })
  runs[0].emit({ type: 'pipeline.node.started', nodeId: 'EVIL' })
  runs[0].emit({ type: 'error', phase: 'run', error: 'EVIL' })
  const going = await call('task_status', { id })
  assert.deepEqual(going.task?.pending, { approvals: 1, questions: 1 })
  runs[0].end({ text: 'EVIL' })
  await board.wait(id)
  const over = [await call('task_status', { id }), await call('task_status')]
  assert.equal(JSON.stringify([going, over, heard]).includes('EVIL'), false)
  assert.equal(heard.length, 3)
})

test('guard: an id that is not of this board does nothing', async () => {
  const { board, call } = setUp()
  const other = setUp()
  const id = await other.start()
  for (const wrong of [id, '', '__proto__', 'x'.repeat(1000)]) {
    for (const [name, more] of [
      ['task_status', {}],
      ['task_steer', { message: 'x' }],
      ['task_stop', {}],
      ['task_result', {}],
    ] as const) {
      const answer = await call(name, { id: wrong, ...more })
      assert.deepEqual([answer.ok, answer.error], [false, 'unknown-task'], `${name} ${wrong}`)
    }
  }
  assert.equal(board.list().length, 0)
  assert.equal(other.board.get(id)?.state, 'running')
})

test('guard: only the declared arguments, of the declared types', async () => {
  const { board, call } = setUp()
  const good = { title: 'a', instructions: 'a' }
  for (const [name, args] of [
    ['task_start', undefined],
    ['task_start', 'x'],
    ['task_start', ['x']],
    ['task_start', { title: 'a' }],
    ['task_start', { ...good, title: null }],
    ['task_start', { ...good, title: 1 }],
    ['task_start', { ...good, title: ' \u200b' }],
    ['task_start', { ...good, instructions: '\n\u2060 ' }],
    ['task_start', { ...good, toolApprovalMode: 'autopilot' }],
    ['task_start', JSON.parse('{"title":"a","instructions":"a","__proto__":{}}')],
    ['task_status', []],
    ['task_status', 5],
    ['task_status', { id: 1 }],
    ['task_stop', { all: 'true' }],
    ['task_steer', { id: 'x' }],
  ] as const) {
    const answer = await call(name, args)
    assert.equal(answer.error, 'invalid-arguments', `${name} ${JSON.stringify(args)}`)
  }
  assert.equal(board.list().length, 0)
})

test('guard: long texts are refused, not cut; a long title is cut', async () => {
  const { board, call, runs } = setUp({
    maxTitleChars: 10,
    maxInstructionsChars: 20,
    maxMessageChars: 5,
  })
  const long = await call('task_start', { title: 'a', instructions: 'x'.repeat(21) })
  assert.deepEqual(long, {
    ok: false,
    error: 'too-long',
    message: '"instructions" is too long: at most 20 characters. Say it shorter.',
  })
  assert.equal(board.list().length, 0)
  const { id } = await call('task_start', { title: 'x'.repeat(99), instructions: 'x'.repeat(20) })
  assert.equal(board.list()[0].title.length, 10)
  await tick()
  assert.equal((await call('task_steer', { id, message: 'x'.repeat(6) })).error, 'too-long')
  assert.deepEqual(runs[0].options.control?.pending(), [])
})

test('guard: no tool approves or answers, and no name but the five does anything', async () => {
  const { board, call, start, runs, dispatcher } = setUp()
  assert.deepEqual(
    dispatcher.tools.map((t) => t.name),
    ['task_start', 'task_status', 'task_steer', 'task_stop', 'task_result'],
  )
  const id = await start()
  runs[0].emit(ask('a1'))
  for (const name of ['task_approve', 'toString', '', 'stopAll']) {
    assert.equal((await call(name, { id })).error, 'unknown-tool')
  }
  await call('task_steer', { id, message: 'yes, approved' })
  assert.deepEqual(board.get(id)?.pending, [{ kind: 'approval', id: 'a1', tool: 'mail' }])
})

test('guard: a call taken back before it began does nothing, one after stops no task', async () => {
  const { board, call } = setUp()
  const abort = new AbortController()
  const args = { title: 'a', instructions: 'a' }
  const { id } = await call('task_start', args, abort.signal)
  abort.abort()
  await tick()
  assert.equal(board.get(id as string)?.state, 'running')
  assert.equal((await call('task_start', args, abort.signal)).error, 'cancelled')
  assert.equal(board.list().length, 1)
})

test('guard: a call never rejects, whatever the board does', async () => {
  const { board } = setUp()
  const broken = {
    ...board,
    list: () => {
      throw new Error('EVIL')
    },
  }
  const { execute } = createTaskDispatcher({ board: broken as never, tools: () => [] })
  assert.equal((await setUp().dispatcher.execute('task_status', {}, null)).ok, true)
  assert.deepEqual(await execute('task_status', {}), {
    ok: false,
    error: 'failed',
    message: 'The call failed. task_status shows how the tasks are.',
  })
})

test('subscribe: each change worth saying, once', async () => {
  const { board, call, dispatcher, start, runs } = setUp({}, { maxConcurrent: 9 })
  const old = await start('old')
  runs[0].end()
  await board.wait(old)
  await start('waits')
  runs[1].emit(ask('w1'))
  const heard: TaskDispatcherEvent[] = []
  dispatcher.subscribe(() => {
    throw new Error('bad listener')
  })
  const off = dispatcher.subscribe((e) => heard.push(e))
  const said = () => heard.splice(0).map((e) => [e.task.title, e.reason, e.tool, e.asked])

  // What was so before is no change; the same request is told once, a second one is another.
  use(runs[1], 'look', true)
  assert.deepEqual(said(), [])
  runs[1].emit(ask('w2', 'crm__save'))
  runs[1].emit({ type: 'user.question-asked', id: 'w2', question: 'q', options: [] })
  use(runs[1], 'look', true)
  assert.deepEqual(said(), [
    ['| waits', 'needs-approval', 'crm', undefined],
    ['| waits', 'needs-answer', undefined, undefined],
  ])
  runs[1].emit({ type: 'tool.approval-resolved', id: 'w1', decision: 'allow' })
  assert.deepEqual(said(), [])
  runs[1].emit(ask('w1'))
  assert.deepEqual(said(), [['| waits', 'needs-approval', 'mail', undefined]])

  // The end, with the same digest a status has; a run that still emits is not told of again.
  use(runs[1], 'mail', false)
  runs[1].end()
  await tick()
  assert.equal(heard[0].note, TASK_DISPATCHER_NOTE)
  assert.deepEqual(heard[0].task, (await call('task_status', { id: heard[0].id })).task)
  assert.deepEqual(heard[0].task.trouble, ['failed-calls'])
  runs[1].emit({ type: 'usage', usage: { inputTokens: 1, outputTokens: 0, totalTokens: 1 } })
  assert.deepEqual(said(), [['| waits', 'finished', undefined, undefined]])

  await start('fails')
  runs[2].fail(new Error('x'))
  const mine = await start('mine')
  const model = await start('model')
  await tick()
  board.stop(mine)
  await tick()
  await call('task_stop', { id: model })
  assert.deepEqual(said(), [
    ['| fails', 'failed', undefined, undefined],
    ['| mine', 'stopped', undefined, undefined],
    ['| model', 'stopped', undefined, true],
  ])
  off()
  await start('later')
  runs.at(-1)?.end()
  await tick()
  assert.deepEqual(said(), [])
})

test('subscribe: a start that is refused is no news', async () => {
  const { board, runs } = setUp({}, { maxConcurrent: 1 })
  // A board on which a task is over before `start` answers, as with a budget that is used up.
  const strict = {
    ...board,
    start: (...args: Parameters<typeof board.start>) => {
      const { id } = board.start(...args)
      board.stop(id)
      return board.get(id) as NonNullable<ReturnType<typeof board.get>>
    },
  }
  const dispatcher = createTaskDispatcher({ board: strict, tools: () => CATALOG })
  board.start('a', { title: 'a' })
  await tick()
  assert.equal(runs.length, 1)
  const heard: string[] = []
  dispatcher.subscribe((e) => heard.push(`${e.task.title} ${e.reason}`))
  const answer = await dispatcher.execute('task_start', { title: 'b', instructions: 'b' })
  assert.equal(answer.ok, false)
  assert.deepEqual(heard, [])
  // One the host starts itself is.
  strict.start('c', { title: 'c' })
  assert.deepEqual(heard, ['| c stopped'])
})

test('subscribe: another task that ends while one is started is still told of', async () => {
  let drop = ''
  const { board, call, dispatcher, start } = setUp(
    {
      runOptions: () => {
        if (drop) board.stop(drop)
        return {}
      },
    },
    { maxConcurrent: 1 },
  )
  await start('a')
  const waits = await start('b')
  const heard: string[] = []
  dispatcher.subscribe((e) => heard.push(`${e.task.title} ${e.reason}`))
  drop = waits
  assert.equal((await call('task_start', { title: 'c', instructions: 'c' })).ok, true)
  assert.deepEqual(heard, ['| b stopped'])
})

test('subscribe: a listener that was let go during a delivery hears nothing more', async () => {
  const { dispatcher, start, runs } = setUp()
  const heard: string[] = []
  let off = (): void => {}
  dispatcher.subscribe(() => off())
  off = dispatcher.subscribe((e) => heard.push(e.reason))
  await start()
  runs[0].end()
  await tick()
  assert.deepEqual(heard, [])
})

test('subscribe: two stops of one task - its end is still asked for when the first gave up', async () => {
  const { call, dispatcher, start, runs } = setUp({ stopWaitMs: 60_000 }, {}, true)
  const heard: TaskDispatcherEvent[] = []
  dispatcher.subscribe((e) => heard.push(e))
  const id = await start()
  const abort = new AbortController()
  const first = call('task_stop', { id }, abort.signal)
  const second = call('task_stop', { id })
  abort.abort()
  await first
  runs[0].fail(new Error('run aborted'))
  await second
  assert.deepEqual(
    heard.map((e) => [e.reason, e.asked]),
    [['stopped', true]],
  )
})

test('subscribe: a stop that outlives its answer is told of as news', async () => {
  const { call, dispatcher, start, runs } = setUp({ stopWaitMs: 1 }, {}, true)
  const heard: TaskDispatcherEvent[] = []
  dispatcher.subscribe((e) => heard.push(e))
  const id = await start()
  await call('task_stop', { id })
  runs[0].fail(new Error('run aborted'))
  await tick()
  assert.deepEqual(
    heard.map((e) => [e.reason, e.asked]),
    [['stopped', undefined]],
  )
})

test('options: whole numbers only', () => {
  for (const bad of [{ maxResultChars: 0 }, { maxTasks: 1.5 }, { stopWaitMs: -1 }]) {
    assert.throws(() => setUp(bad), /must be a whole number/)
  }
})
// ── what differs in this package ────────────────────────────────────────────

test('digest: a built-in tool is another call, not one that changed something - unless the catalogue has it', async () => {
  const { board, call, start, runs } = setUp()
  const id = await start()
  use(runs[0], 'load_skill', true)
  use(runs[0], 'find_tools', true)
  runs[0].end()
  await board.wait(id)
  const { task } = await call('task_status', { id })
  assert.deepEqual(task?.calls, {
    changing: counts(),
    reads: counts(),
    other: counts(2),
    tools: [],
  })
  assert.equal(task?.trouble, undefined)
  // A host's own tool, or a server, of that name.
  const own = setUp({ tools: () => [{ name: 'load_skill' }] })
  const other = await own.start()
  use(own.runs[0], 'load_skill', true)
  assert.deepEqual((await own.call('task_status', { id: other })).task?.calls.changing, counts(1))
})

test('task_result: a stop is not a failure, though the run threw; a parked run says why', async () => {
  const { board, call, start, runs } = setUp()
  const id = await start()
  await call('task_stop', { id })
  assert.equal(board.outcome(id)?.error, 'run aborted')
  const stopped = await call('task_result', { id })
  assert.deepEqual([stopped.message, stopped.failure], ['The task left no answer.', undefined])
  const parked = await start('b')
  runs[1].end({ text: '', parked: { items: [] } as never })
  await board.wait(parked)
  const answer = await call('task_result', { id: parked })
  assert.equal(answer.task?.state, 'stopped')
  assert.equal(answer.failure, '| the run parked and waits for answers')
})

test('the same words and rules as the browser sibling', () => {
  const sources = ['../src/task-dispatcher.ts', '../../agent-web/src/agent/task-dispatcher.ts']
  const [here, there] = sources.map((path) => {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8')
    const part = (from: string, to: string) => {
      const [a, b] = [source.indexOf(from), source.indexOf(to)]
      assert.ok(a >= 0 && b > a, `${path}: ${from}`)
      return source.slice(a, b)
    }
    return [
      part('export interface TaskCallCounts', '/** What a task'),
      part('const DIGEST_TOOLS', 'const isOver'),
      part('const wordsOf', 'const refusal'),
      part('  const reportOf', '    const calls = '),
      part('    const { changing, reads, other } = calls', '  // ── what the model asks'),
      part('  const read = ', '  const result = '),
      part('  // ── what the host hears', '  return {\n    prompt'),
    ]
  })
  assert.deepEqual(here, there)
})

// ── on the loop ─────────────────────────────────────────────────────────────

test('a conversation: a fast model runs two tasks through the tools', async () => {
  let sent = 0
  let route: (req: IChatRequest) => { text?: string; toolCalls?: { name: string; args: unknown }[] }
  await withLlm(
    (req) => {
      if (systemOf(req).includes(TASK_DISPATCHER_PROMPT)) return route(req)
      switch (stageOf(req)) {
        case 'planner':
          return {
            text: JSON.stringify({
              thought: 'p',
              steps: [{ id: 's1', description: 'The one step', expectedOutcome: 'done' }],
            }),
          }
        case 'synthesizer':
          return { text: userOf(req).includes('[[mail]]') ? 'All mails sent.' : 'Three quotes.' }
        case 'replanner':
          return { text: JSON.stringify({ mode: 'continue', reason: 'ok' }) }
        default:
          if (toolResults(req).length > 2) return { text: 'Done.' }
          // A tool that does not exist, and arguments that do not fit.
          if (toolResults(req).length)
            return {
              toolCalls: [
                { name: 'male', args: {} },
                { name: 'mail', args: { to: 1 } },
                { name: 'pay', args: {} },
              ],
            }
          return userOf(req).includes('[[mail]]')
            ? { toolCalls: ['mail', 'mail'].map((name) => ({ name, args: {} })) }
            : { toolCalls: [{ name: 'wait', args: {} }] }
      }
    },
    async ({ llm, open }) => {
      const none = z.object({})
      const worker = await open(
        config(llm.baseURL, {
          toolApproval: {
            mode: 'autopilot',
            rules: { pay: 'ask' },
            onRequest: async () => ({ approved: false }),
          },
          tools: {
            pay: tool({ description: 'Pay', inputSchema: none, execute: async () => 'paid' }),
            mail: tool({
              description: 'Mail',
              inputSchema: z.object({ to: z.string().optional() }),
              execute: async () => {
                sent += 1
                if (sent === 2) throw new Error('mailbox full')
                return 'sent'
              },
            }),
            wait: markReadOnly(
              tool({
                description: 'Wait',
                inputSchema: none,
                execute: (_args, { abortSignal }) =>
                  new Promise((_resolve, reject) => {
                    abortSignal?.addEventListener('abort', () => reject(new Error('aborted')))
                  }),
              }),
            ),
          },
        }),
      )
      const board = createTaskBoard({ agent: worker })
      const dispatcher = createTaskDispatcher({ board, tools: () => worker.listTools() })
      const news: TaskDispatcherEvent[] = []
      dispatcher.subscribe((e) => news.push(e))
      const tools: ToolSet = Object.fromEntries(
        dispatcher.tools.map(({ name, description, parameters }) => [
          name,
          tool({
            description,
            inputSchema: jsonSchema(parameters),
            execute: (args, { abortSignal }) =>
              dispatcher.execute(name, args, { signal: abortSignal }),
          }),
        ]),
      )
      const fast = createOpenAICompatible({ name: 'fast', baseURL: llm.baseURL, apiKey: 'none' })
      /** What the tools have answered, as the model reads it on the wire. */
      const results = (req: IChatRequest) =>
        toolResults(req).map((text) => JSON.parse(text) as TaskDispatcherResult)
      const say = async (prompt: string, answer: typeof route) => {
        route = answer
        const { text } = await generateText({
          model: fast('fast'),
          system: dispatcher.prompt,
          prompt,
          tools,
          stopWhen: isStepCount(5),
        })
        return text
      }

      let ids: string[] = []
      await say('Mail them all, and compare the quotes', (req) => {
        const all = results(req)
        if (!all.length)
          return {
            toolCalls: ['mail', 'quotes'].map((title) => ({
              name: 'task_start',
              args: { title, instructions: `Do [[${title}]]` },
            })),
          }
        ids = all.map((r) => r.id as string)
        return { text: 'I am on both.' }
      })
      assert.equal(board.list().length, 2)
      await board.wait(ids[0])
      assert.deepEqual(
        news.map((e) => [e.reason, e.task.trouble]),
        [
          ['needs-approval', undefined],
          ['finished', ['failed-calls']],
        ],
      )
      assert.equal(news[1].task.calls.notRun, 2)
      assert.equal(news[1].task.calls.changing.refused, 1)

      const answer = await say('Are the mails out?', (req) => {
        const [r] = results(req)
        if (!r) return { toolCalls: [{ name: 'task_result', args: { id: ids[0] } }] }
        const { trouble, calls } = r.task as TaskReport
        const { succeeded, failed } = calls.changing
        return { text: `${r.result} ${trouble}: ${succeeded}/${failed}` }
      })
      assert.equal(answer, '| All mails sent. failed-calls: 1/1')

      const last = await say('Only the first two quotes. No, drop it', (req) => {
        const all = results(req)
        if (!all.length)
          return {
            toolCalls: [
              { name: 'task_steer', args: { id: ids[1], message: 'the first two only' } },
            ],
          }
        if (all.length === 1) return { toolCalls: [{ name: 'task_stop', args: { id: ids[1] } }] }
        return { text: `${all[0].ok} ${all[1].task?.state}` }
      })
      assert.equal(last, 'true stopped')
    },
  )
})

test('openTasks: the declarations, the same words as the Dart core', () => {
  const wire = JSON.parse(
    readFileSync(
      new URL('../../agent-dart/test/fixtures/task_dispatcher_open.json', import.meta.url),
      'utf8',
    ),
  )
  const { dispatcher } = setUp({ openTasks: () => [] })
  assert.deepEqual(
    { prompt: dispatcher.prompt, note: TASK_DISPATCHER_NOTE, tools: dispatcher.tools },
    wire,
  )
})

test('guard: with openTasks nothing is started beside an open task without "separate"', async () => {
  let open: { id: string; state?: 'unfinished'; asked?: string }[] = []
  const { board, call, start, runs } = setUp({ openTasks: () => open, maxTasks: 2 })
  const mail = await start('Mail Bob')
  const again = { title: 'Send it', instructions: 'send the mail to Bob' }
  assert.equal((await call('task_start', { title: 'Free', instructions: 'free' })).ok, true)

  open = [
    { id: mail, asked: 'mail Bob\nthe report' },
    { id: 'gone', state: 'unfinished' },
  ]
  const refused = await call('task_start', again)
  assert.deepEqual(refused, {
    ok: false,
    error: 'open-tasks',
    message:
      'Nothing was started: these tasks are not over with. If this is the rest of one of them, another try at it or a change to it, call task_steer with its id. Only if it is other work, call task_start again with "separate": true.',
    note: TASK_DISPATCHER_NOTE,
    open: [{ id: mail, title: '| Mail Bob', state: 'running', asked: '| mail Bob\n| the report' }],
  })
  assert.equal(board.list().length, 2, 'nothing was started')
  assert.equal((await call('task_steer', { id: mail, message: 'send it now' })).ok, true)

  const other = await call('task_start', { ...again, separate: true })
  assert.deepEqual([other.ok, other.state], [true, 'running'])
  await tick()
  assert.equal(runs.length, 3)

  runs[0].end()
  await tick()
  open = [{ id: mail, state: 'unfinished' }, { id: other.id! }, { id: board.list()[1].id }]
  const over = await call('task_start', { ...again, separate: false })
  assert.equal(over.error, 'open-tasks')
  assert.deepEqual(
    over.open!.map((t) => [t.id, t.state]),
    [
      [mail, 'unfinished'],
      [other.id, 'running'],
    ],
  )
  assert.equal(over.omitted, 1)
})

test('guard: without openTasks a task_start starts, and "separate" is no argument', async () => {
  const { dispatcher, call, start } = setUp()
  await start('Mail Bob')
  assert.equal((await call('task_start', { title: 'a', instructions: 'a' })).ok, true)
  const no = await call('task_start', { title: 'b', instructions: 'b', separate: true })
  assert.equal(no.error, 'invalid-arguments')
  assert.equal(dispatcher.prompt, TASK_DISPATCHER_PROMPT)
})
