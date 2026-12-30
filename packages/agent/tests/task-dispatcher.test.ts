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
) => {
  const runs: Playing[] = []
  const agent: TaskAgent = {
    listTools: () => CATALOG,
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
      'Calls that may change something: 1 succeeded (mail), 1 failed or refused (mail).',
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
  const { task } = await call('task_status', { id })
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
      'Other calls: 1 succeeded, 1 failed or refused. 1 lookup failed (look).',
  )
})

test('digest: without a catalogue every named tool may have changed something', async () => {
  const { board, call, start, runs } = setUp({
    tools: () => {
      throw new Error('no agent')
    },
  })
  const id = await start()
  use(runs[0], 'look', false)
  runs[0].end()
  await board.wait(id)
  assert.deepEqual((await call('task_status', { id })).task?.trouble, ['failed-calls'])
})

test('digest: calls the board no longer lists are said, not taken for successes', async () => {
  const { board, call, start, runs } = setUp()
  const id = await start()
  use(runs[0], 'mail', false)
  for (let i = 0; i < 200; i += 1) use(runs[0], 'look', true)
  runs[0].end()
  await board.wait(id)
  const { task } = await call('task_status', { id })
  assert.equal(task?.calls.uncounted, 1)
  assert.deepEqual(task?.trouble, ['uncounted-calls'])
  assert.equal(task?.summary, '| Not everything worked. Finished. Not counted here: 1 earlier.')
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
  assert.match(
    task?.summary ?? '',
    /9 succeeded \(t0, t1, t2 and more\), 1 failed or refused \(t9\)/,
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
    '| Stopped. Calls that may change something: 1 succeeded (mail), ' +
      '1 never answered and may have taken effect (mail).',
  )
  assert.equal((await call('task_stop', { id })).error, 'unknown-task')
})

test('task_stop: one that ended before says so', async () => {
  const { board, call, start, runs } = setUp()
  const id = await start()
  runs[0].end()
  await board.wait(id)
  const late = await call('task_stop', { id })
  assert.equal(late.message, 'It had already ended when the stop came.')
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
  use(runs[0], 'web_fetch', true)
  use(runs[0], 'generate_image', true)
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
  const own = setUp({ tools: () => [{ name: 'web_fetch' }] })
  const other = await own.start()
  use(own.runs[0], 'web_fetch', true)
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
      part('    const { changing, other } = calls', '  // ── what the model asks'),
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
          if (toolResults(req).length) return { text: 'Done.' }
          return userOf(req).includes('[[mail]]')
            ? { toolCalls: ['mail', 'mail'].map((name) => ({ name, args: {} })) }
            : { toolCalls: [{ name: 'wait', args: {} }] }
      }
    },
    async ({ llm, open }) => {
      const none = z.object({})
      const worker = await open(
        config(llm.baseURL, {
          tools: {
            mail: tool({
              description: 'Mail',
              inputSchema: none,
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
        [['finished', ['failed-calls']]],
      )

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
