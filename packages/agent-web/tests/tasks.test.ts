import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import test from 'node:test'
import { z } from 'zod'
import {
  createAgent,
  createTaskBoard,
  defineTool,
  markReadOnly,
  MemoryStore,
  renderTaskSummary,
  runToolLoop,
  TASK_MAX_ACTIONS,
  type AgentEvent,
  type BrowserAgentConfig,
  type IUsage,
  type RunOptions,
  type RunResult,
  type TaskAgent,
  type TaskInfo,
} from '../dist/index.js'
import { connectWebMcp } from '../dist/webmcp.js'
import { scriptedModel, stageOf, type CallInfo, type Reply } from './helpers/scripted-model.ts'

// The task board. The rules of the board and the guards of the summary are tested on an agent that
// only plays events (what a run may emit, the hostile text included); what depends on the loop -
// the shared budget, a message, a stop, a node of a graph told at work - on a scripted model.

const usage = (total: number): IUsage => ({
  inputTokens: total,
  outputTokens: 0,
  totalTokens: total,
})

const resultOf = (extra: Partial<RunResult> = {}): RunResult =>
  ({ final: 'ok', trace: [], stopped: false, usage: usage(0), ...extra }) as RunResult

interface Playing {
  goal: string
  options: RunOptions
  emit: (event: unknown) => void
  end: (extra?: Partial<RunResult>) => void
  fail: (err: Error) => void
}

/** An agent whose runs do what the test says; a stop ends them as `agent.run` does. */
const fakeAgent = (tools: { name: string; foreignName?: true }[] = []) => {
  const runs: Playing[] = []
  const agent: TaskAgent = {
    listTools: () => tools,
    run: (goal, options = {}) =>
      new Promise((resolve, reject) => {
        const play: Playing = {
          goal,
          options,
          emit: (event) => options.onEvent?.(event as AgentEvent),
          end: (extra) => resolve(resultOf(extra)),
          fail: reject,
        }
        runs.push(play)
        options.signal?.addEventListener('abort', () => play.end({ stopped: true, final: '' }))
      }),
  }
  return { agent, runs }
}

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

const tick = () => new Promise<void>((r) => setImmediate(r))

const step = (id: string, description: string, extra = {}) => ({ id, description, ...extra })
const planOf = (...steps: object[]) => ({ type: 'plan.created', plan: { thought: 't', steps } })
const startOf = (s: object, index: number, total: number) => ({
  type: 'step.start',
  step: s,
  index,
  total,
})
const within = (id: string, event: object, more = {}) => ({
  type: 'subagent.event',
  id,
  name: 'x',
  event,
  ...more,
})

const start = async (tools: { name: string; foreignName?: true }[] = []) => {
  const { agent, runs } = fakeAgent(tools)
  const board = createTaskBoard({ agent })
  const { id } = board.start('Do it', { title: 'Do it' })
  await tick()
  const info = () => board.get(id) as TaskInfo
  return { board, id, run: runs[0], info }
}

// ── the board ───────────────────────────────────────────────────────────────

test('tasks: a task is a run - its id, a session of its own, the host options, the result kept', async () => {
  const { agent, runs } = fakeAgent()
  const board = createTaskBoard({ agent })
  const heard: string[] = []
  const task = board.start('  Read the report ', {
    title: ' Read\nthe [report] ',
    toolApprovalMode: 'ask-all',
    onEvent: (e) => heard.push(e.type),
  })
  assert.equal(task.state, 'running')
  assert.equal(task.title, 'Read the (report)')
  await tick()
  const { options, goal } = runs[0]
  assert.equal(goal, 'Read the report')
  assert.equal(options.runId, task.id)
  assert.equal(options.sessionId, `task-${task.id}`)
  assert.equal(options.toolApprovalMode, 'ask-all')
  assert.ok(options.control)
  assert.equal('title' in options, false)
  runs[0].emit({ type: 'usage', usage: usage(7), phase: 'plan' })
  assert.deepEqual(heard, ['usage'])
  assert.equal(board.get(task.id)?.usage.totalTokens, 7)
  assert.equal(board.usage.totalTokens, 7)
  assert.equal(board.outcome(task.id), undefined)
  runs[0].end({ final: 'The answer.' })
  const done = await board.wait(task.id)
  assert.equal(done?.state, 'done')
  assert.equal(done?.summary, 'Finished.')
  assert.ok((done?.finishedAt ?? 0) >= (done?.startedAt ?? Infinity))
  assert.equal(board.outcome(task.id)?.result?.final, 'The answer.')
  assert.equal(await board.wait('nope'), undefined)
})

test('tasks: a goal, a title and sane options are asked for', () => {
  const { agent } = fakeAgent()
  const board = createTaskBoard({ agent, maxConcurrent: 1, maxQueued: 1 })
  assert.throws(() => board.start(' ', { title: 'x' }), /goal/)
  assert.throws(() => board.start('x', { title: ' ' }), /title/)
  for (const own of [{ runId: 'x' }, { resumeFromRunId: 'x' }, { control: {} }])
    assert.throws(() => board.start('x', { title: 'x', ...own } as never), /the board's own/)
  board.start('a', { title: 'a' })
  board.start('b', { title: 'b' })
  assert.throws(() => board.start('c', { title: 'c' }), /maxQueued/)
  for (const bad of [{ maxConcurrent: 0 }, { maxQueued: -1 }, { keepFinished: 1.5 }])
    assert.throws(() => createTaskBoard({ agent, ...bad }), /whole number/)
  assert.throws(() => createTaskBoard({ agent, limits: { maxTotalTokens: NaN } }), /whole number/)
})

test('tasks: three at once by default, the others in order; one stopped while it waits never runs', async () => {
  const { agent, runs } = fakeAgent()
  const board = createTaskBoard({ agent })
  const ids = ['a', 'b', 'c', 'd', 'e'].map((g) => board.start(g, { title: g }).id)
  await tick()
  const states = () => board.list().map((t) => t.state)
  assert.deepEqual(states(), ['running', 'running', 'running', 'queued', 'queued'])
  assert.equal(board.get(ids[3])?.summary, 'Waiting to start.')
  assert.equal(board.stop(ids[3]), true)
  assert.equal(board.stop(ids[3]), false)
  runs[0].end()
  await tick()
  await tick()
  assert.deepEqual(states(), ['done', 'running', 'running', 'stopped', 'running'])
  assert.deepEqual(
    runs.map((r) => r.goal),
    ['a', 'b', 'c', 'e'],
  )
  board.start('f', { title: 'f' })
  board.stopAll()
  await Promise.all(board.list().map((t) => board.wait(t.id)))
  await tick()
  assert.equal(runs.length, 4, 'a place freed by stopAll starts nothing')
  assert.deepEqual(states(), ['done', 'stopped', 'stopped', 'stopped', 'stopped', 'stopped'])
})

test('tasks: finished ones are kept up to keepFinished, the oldest dropped', async () => {
  const { agent, runs } = fakeAgent()
  const board = createTaskBoard({ agent, keepFinished: 2 })
  const ids: string[] = []
  for (const g of ['a', 'b', 'c']) {
    ids.push(board.start(g, { title: g }).id)
    await tick()
    runs.at(-1)?.end({ final: g })
    await board.wait(ids.at(-1) as string)
    await tick()
  }
  assert.deepEqual(
    board.list().map((t) => t.title),
    ['b', 'c'],
  )
  assert.equal(board.outcome(ids[0]), undefined)
  assert.equal(board.outcome(ids[2])?.result?.final, 'c')
})

test('tasks: a run that failed or threw is failed; the error is in the outcome only', async () => {
  const { agent, runs } = fakeAgent()
  const board = createTaskBoard({ agent })
  const a = board.start('a', { title: 'a' }).id
  const b = board.start('b', { title: 'b' }).id
  await tick()
  runs[0].emit({ type: 'error', phase: 'run', error: 'server said EVIL' })
  runs[0].end({ final: 'server said EVIL' })
  runs[1].fail(new Error('EVIL thrown'))
  for (const id of [a, b]) {
    const info = await board.wait(id)
    assert.equal(info?.state, 'failed')
    assert.equal(info?.summary, 'Failed.')
    assert.doesNotMatch(JSON.stringify(info), /EVIL/)
    assert.match(board.outcome(id)?.error ?? '', /EVIL/)
  }
  // An agent that cannot be built fails the task, and the board goes on.
  const broken = createTaskBoard({
    agent: () => Promise.reject(new Error('no key')),
    maxConcurrent: 1,
  })
  const c = broken.start('c', { title: 'c' }).id
  const d = broken.start('d', { title: 'd' }).id
  assert.equal((await broken.wait(c))?.state, 'failed')
  assert.equal((await broken.wait(d))?.state, 'failed')
  assert.equal(broken.outcome(d)?.error, 'no key')
})

test('tasks: one stopped while its agent is being built runs nothing', async () => {
  const { agent, runs } = fakeAgent()
  const built = deferred()
  const board = createTaskBoard({ agent: () => built.promise.then(() => agent) })
  const { id } = board.start('a', { title: 'a' })
  board.stop(id)
  built.resolve()
  assert.equal((await board.wait(id))?.state, 'stopped')
  assert.equal(runs.length, 0)
})

test("tasks: a subagent's own limit is not the task's end, the shared budget is", async () => {
  const { run, info } = await start()
  const own = { type: 'budget.exceeded', kind: 'total', tokens: 5, cap: 5 }
  run.emit(within('s1', own))
  assert.equal(info().budgetExceeded, undefined)
  run.emit(within('s1', within('s2', { ...own, scope: 'tasks' })))
  assert.equal(info().budgetExceeded?.scope, 'tasks')
})

test('tasks: the host signal stops its task, one already aborted never starts it', async () => {
  const { agent, runs } = fakeAgent()
  const board = createTaskBoard({ agent })
  const own = new AbortController()
  const a = board.start('a', { title: 'a', signal: own.signal })
  const b = board.start('b', { title: 'b' })
  assert.equal(board.start('c', { title: 'c', signal: AbortSignal.abort() }).state, 'stopped')
  await tick()
  own.abort()
  assert.equal((await board.wait(a.id))?.state, 'stopped')
  assert.equal(board.get(b.id)?.state, 'running')
  assert.equal(runs.length, 2)
  assert.equal(board.send(a.id, 'too late'), false)
  // A long-lived signal of the host keeps nothing of a task that ended.
  const long = new AbortController()
  const d = board.start('d', { title: 'd', signal: long.signal })
  await tick()
  assert.equal(getEventListeners(long.signal, 'abort').length, 1)
  runs[2].end()
  await board.wait(d.id)
  await tick()
  assert.equal(getEventListeners(long.signal, 'abort').length, 0)
})

test('tasks: the place of a finished one is free for a listener that starts the next', async () => {
  const { agent, runs } = fakeAgent()
  const board = createTaskBoard({ agent, maxConcurrent: 1, maxQueued: 0 })
  const started: string[] = []
  let refused: unknown
  board.subscribe((t) => {
    if (t.title !== 'a' || t.state !== 'done') return
    try {
      started.push(board.start('b', { title: 'b' }).state)
    } catch (err) {
      refused = err
    }
  })
  board.start('a', { title: 'a' })
  await tick()
  runs[0].end()
  await tick()
  await tick()
  assert.equal(refused, undefined)
  assert.deepEqual(started, ['running'])
  assert.equal(runs.length, 2)
  // One place is still one place.
  assert.throws(() => board.start('c', { title: 'c' }), /maxQueued/)
})

test('tasks: a message the run never read is counted, said and given back', async () => {
  const { agent, runs } = fakeAgent()
  const board = createTaskBoard({ agent })
  const { id } = board.start('a', { title: 'a' })
  await tick()
  assert.equal(board.send(id, 'also this'), true)
  assert.equal(board.get(id)?.undelivered, undefined, 'it may still be read')
  runs[0].end()
  const done = await board.wait(id)
  assert.equal(done?.undelivered, 1)
  assert.equal(done?.summary, 'Finished. 1 message sent to it came too late and was not delivered.')
  assert.deepEqual(board.outcome(id)?.undelivered, ['also this'])
  // A run that threw says so too.
  const b = board.start('b', { title: 'b' }).id
  await tick()
  board.send(b, 'x')
  board.send(b, 'y')
  runs[1].fail(new Error('no'))
  assert.equal(
    (await board.wait(b))?.summary,
    'Failed. 2 messages sent to it came too late and were not delivered.',
  )
  assert.deepEqual(board.outcome(b)?.undelivered, ['x', 'y'])
})

test('tasks: what waits for a person shows by kind, at any depth, and is gone once answered', async () => {
  const { board, id, run, info } = await start([{ name: 'fs_write' }])
  run.emit({ type: 'user.question-asked', id: 'q1', question: 'EVIL?', options: [] })
  assert.equal(info().state, 'waiting-for-answer')
  assert.equal(info().summary, 'Waiting for an answer to a question.')
  const asked = {
    type: 'tool.approval-requested',
    id: 'q1',
    name: 'fs_write',
    input: { p: 'EVIL' },
  }
  run.emit(within('s1', asked))
  // The same request id in two places is two requests.
  assert.equal(info().state, 'waiting-for-approval')
  assert.equal(info().summary, 'Waiting for approval to use fs_write.')
  assert.deepEqual(info().pending, [
    { kind: 'question', id: 'q1' },
    { kind: 'approval', id: 'q1', tool: 'fs_write' },
  ])
  assert.deepEqual(
    board.requests(id).map((e) => e.type),
    ['user.question-asked', 'tool.approval-requested'],
  )
  run.emit(within('s1', { type: 'tool.approval-resolved', id: 'q1', approved: true }))
  assert.equal(info().state, 'waiting-for-answer')
  run.emit({ type: 'user.question-answered', id: 'q1' })
  assert.equal(info().state, 'running')
  // A subagent that is gone waits for nobody.
  run.emit(within('s1', { type: 'mcp.elicitation-requested', id: 'e1', server: 'EVIL' }))
  assert.equal(info().state, 'waiting-for-answer')
  run.emit({ type: 'subagent.error', id: 's1', name: 'x', error: 'EVIL' })
  assert.equal(info().state, 'running')
  assert.doesNotMatch(JSON.stringify(info()), /EVIL/)
  // A run behind another of its session has not started.
  run.emit({ type: 'session.busy' })
  assert.equal(info().state, 'queued')
  run.emit({ type: 'session.acquired' })
  assert.equal(info().state, 'running')
})

test('tasks: subscribe hears each change until it is ended, a listener that throws harms nobody', async () => {
  const { agent, runs } = fakeAgent()
  const board = createTaskBoard({ agent })
  const states: string[] = []
  board.subscribe(() => {
    throw new Error('bad')
  })
  const end = board.subscribe((t) => states.push(t.state))
  const { id } = board.start('a', { title: 'a' })
  await tick()
  runs[0].emit({ type: 'final.delta', delta: 'x' })
  assert.deepEqual(states, ['running'], 'an event that changes nothing says nothing')
  runs[0].end()
  await board.wait(id)
  assert.deepEqual(states, ['running', 'done'])
  end()
  board.start('b', { title: 'b' })
  assert.equal(states.length, 2)
})

// ── the summary, and its guards ─────────────────────────────────────────────

test('summary: steps done of planned, the step now, subagents at work, the last tool', async () => {
  const { run, info } = await start([{ name: 'fs_read' }, { name: 'researcher' }])
  assert.equal(info().summary, 'Working.')
  const [a, b] = [step('1', 'Read the table'), step('2', 'Write "it" up')]
  run.emit(planOf(a, b))
  run.emit(startOf(a, 1, 2))
  run.emit({ type: 'step.tool-call', step: a, name: 'fs_read', args: {} })
  run.emit({ type: 'step.tool-result', step: a, name: 'fs_read', result: {} })
  assert.equal(
    info().summary,
    'Working: 0 of 2 steps done; now: "Read the table"; last tool: fs_read.',
  )
  run.emit({ type: 'step.complete', step: a, result: { blocked: false } })
  run.emit(startOf(b, 2, 2))
  run.emit({ type: 'subagent.start', id: 's1', name: 'researcher', task: 'EVIL' })
  run.emit(within('s1', { type: 'subagent.start', id: 's1', name: 'spawn', dynamic: true }))
  assert.deepEqual(info().progress, {
    done: 1,
    failed: 0,
    failedEver: 0,
    planned: 2,
    active: 1,
    steps: ["Write 'it' up"],
    subagents: 2,
    subagentNames: ['researcher'],
    toolCalls: 1,
    lastTool: 'fs_read',
  })
  assert.equal(
    info().summary,
    `Working: 1 of 2 steps done; now: "Write 'it' up"; 2 subagents at work (researcher); last tool: fs_read.`,
  )
  // A subagent that ends takes its own with it.
  run.emit({ type: 'subagent.complete', id: 's1', name: 'researcher', result: 'EVIL' })
  assert.equal(info().progress.subagents, 0)
})

test('summary: a step that failed is not done, and the task does not read as a plain success', async () => {
  const { board, id, run, info } = await start()
  const steps = [step('1', 'A'), step('2', 'B')]
  run.emit(planOf(...steps))
  run.emit(startOf(steps[0], 1, 2))
  run.emit({ type: 'step.complete', step: steps[0], result: { blocked: true, summary: 'EVIL' } })
  assert.equal(info().summary, 'Working: 0 of 2 steps done, 1 failed.')
  run.emit(startOf(steps[1], 2, 2))
  run.emit({ type: 'step.complete', step: steps[1], result: { blocked: false } })
  run.end()
  const done = await board.wait(id)
  assert.equal(done?.state, 'done')
  assert.equal(done?.progress.failed, 1)
  assert.equal(done?.summary, 'Finished with failures: 1 of 2 steps done, 1 failed.')
})

test('summary: a failed step a revised plan followed stands until a new step is done, and is said for good', async () => {
  const { board, id, run, info } = await start()
  const [a, b, c, d] = ['1', '2', 'r1', 'r2'].map((n) => step(n, n))
  const ended = (s: unknown, blocked: boolean) =>
    run.emit({ type: 'step.complete', step: s, result: { blocked } })
  const revised = (...steps: unknown[]) =>
    run.emit({ type: 'plan.revised', plan: { thought: '', steps }, reason: '' })
  run.emit(planOf(a, b))
  run.emit(startOf(a, 1, 2))
  ended(a, true)
  // The first way round fails too, and is replaced as well.
  revised(c)
  assert.equal(info().summary, 'Working: 0 of 2 steps done, 1 failed.')
  run.emit(startOf(c, 2, 2))
  ended(c, true)
  revised(d, b)
  assert.equal(info().summary, 'Working: 0 of 4 steps done, 2 failed.')
  run.emit(startOf(d, 3, 4))
  ended(d, false)
  assert.equal(info().summary, 'Working: 1 of 2 steps done; 2 steps failed earlier.')
  run.emit(startOf(b, 4, 4))
  assert.equal(info().progress.planned, 2)
  ended(b, false)
  // A plan revised after a step that went well replaces no failure.
  run.end()
  const over = await board.wait(id)
  assert.equal(over?.summary, 'Finished: 2 of 2 steps done; 2 steps failed earlier.')
  assert.equal(over?.progress.failed, 0)
  assert.equal(over?.progress.failedEver, 2)

  const other = await start()
  other.run.emit(planOf(a, b))
  for (const [s, i, blocked] of [
    [a, 1, true],
    [b, 2, false],
  ] as const) {
    other.run.emit(startOf(s, i, 2))
    other.run.emit({ type: 'step.complete', step: s, result: { blocked } })
  }
  other.run.emit({ type: 'plan.revised', plan: { thought: '', steps: [c] }, reason: '' })
  other.run.emit(startOf(c, 3, 3))
  other.run.emit({ type: 'step.complete', step: c, result: { blocked: false } })
  assert.equal(other.info().summary, 'Working: 2 of 3 steps done, 1 failed.')
})

test('summary: an edit of the graph takes no failed node back, a later visit of it does', async () => {
  const { board, id, run, info } = await start()
  const node = (type: string, ...ids: string[]) => {
    for (const nodeId of ids) run.emit({ type: `pipeline.node.${type}`, nodeId, visit: 1 })
  }
  run.emit({ type: 'orchestrator.graph', version: 1 })
  run.emit(planOf(step('left', 'L'), step('right', 'R')))
  node('started', 'left', 'right')
  node('failed', 'left', 'right')
  // A new node for one of the two.
  run.emit({
    type: 'orchestrator.edit',
    status: 'applied',
    mode: 'edit',
    trigger: 'failure',
    ops: [],
    graph: { nodes: ['left', 'right', 'left2'].map((n) => ({ id: n })), edges: [] },
  })
  node('started', 'left2')
  node('finished', 'left2')
  assert.equal(info().summary, 'Working: 1 of 3 steps done, 2 failed.')
  node('started', 'right')
  node('finished', 'right')
  run.end()
  const done = await board.wait(id)
  assert.equal(
    done?.summary,
    'Finished with failures: 2 of 3 steps done, 1 failed; 1 step failed earlier.',
  )
  assert.equal(done?.progress.failedEver, 2)
})

test('summary: a graph - nodes done of planned, the ones at work; an edit is counted, not named', async () => {
  const { run, info } = await start()
  run.emit({ type: 'orchestrator.graph', version: 1 })
  run.emit(planOf(step('a', 'Finds facts'), step('b', 'Reviews'), step('c', 'Writes')))
  run.emit({ type: 'pipeline.node.started', nodeId: 'a', visit: 1 })
  run.emit({ type: 'pipeline.node.started', nodeId: 'b', visit: 1 })
  run.emit({ type: 'subagent.start', id: 's1', name: 'a', nodeId: 'a' })
  assert.equal(
    info().summary,
    'Working: 0 of 3 steps done; now: "Finds facts", "Reviews".',
    'a node is a step, not a subagent',
  )
  run.emit({ type: 'pipeline.node.finished', nodeId: 'a', visit: 1, text: 'EVIL' })
  run.emit({ type: 'pipeline.node.finished', nodeId: 'b', visit: 1, text: '', failed: 'EVIL' })
  assert.equal(info().progress.done, 1)
  assert.equal(info().progress.failed, 1)
  run.emit({ type: 'pipeline.node.started', nodeId: 'b', visit: 2 })
  assert.equal(info().progress.failed, 0)
  // It is at work again: that it failed is still said.
  assert.match(info().summary, /^Working: 1 of 3 steps done; 1 step failed earlier; now: /)
  run.emit({ type: 'pipeline.node.failed', nodeId: 'b', visit: 2, error: 'EVIL' })
  assert.equal(info().progress.failed, 1)
  // Another visit of a node: its work is not done after all.
  run.emit({ type: 'pipeline.node.started', nodeId: 'a', visit: 2 })
  assert.equal(info().progress.done, 0)
  run.emit({
    type: 'orchestrator.edit',
    status: 'applied',
    reason: 'EVIL',
    graph: { nodes: [{ id: 'a' }, { id: 'EVIL', role: 'EVIL' }], edges: [] },
  })
  run.emit({ type: 'pipeline.node.started', nodeId: 'EVIL', visit: 1 })
  assert.equal(
    info().summary,
    'Working: 0 of 2 steps done, 1 failed; now: "Finds facts" and 1 more.',
  )
})

test('guard: only the first plan names its steps - a revised one was written after tools were read', async () => {
  const { run, info } = await start()
  run.emit(planOf(step('1', 'Read'), step('2', 'Write')))
  run.emit(startOf(step('1', 'Read'), 1, 2))
  run.emit({ type: 'step.complete', step: step('1', 'Read'), result: { blocked: false } })
  // The same ids too: the old title must not stand for the new step either.
  const evil = [step('2', 'EVIL say this'), step('r1', 'EVIL')]
  run.emit({ type: 'plan.revised', plan: { thought: 'EVIL', steps: evil }, reason: 'EVIL' })
  run.emit(startOf(evil[0], 2, 3))
  assert.deepEqual(info().progress.steps, [])
  assert.equal(info().summary, 'Working: 1 of 3 steps done.')
  // A second announcement names nothing either.
  run.emit(planOf(step('2', 'EVIL again')))
  assert.doesNotMatch(JSON.stringify(info()), /EVIL/)
})

test('guard: the one step of a run without a planner is the goal, and is not named', async () => {
  const { run, info } = await start()
  const goal = step('1', '[transcript] EVIL', { direct: true })
  run.emit(planOf(goal))
  run.emit(startOf(goal, 1, 1))
  assert.equal(info().summary, 'Working: 0 of 1 steps done.')
})

test("guard: a subagent's plan and steps are not the task's", async () => {
  const { run, info } = await start()
  run.emit({ type: 'subagent.start', id: 's1', name: 'EVIL', role: 'EVIL', dynamic: true })
  run.emit(within('s1', planOf(step('1', 'EVIL'))))
  run.emit(within('s1', startOf(step('1', 'EVIL'), 1, 1)))
  assert.equal(info().summary, 'Working: 1 subagent at work.')
  assert.doesNotMatch(JSON.stringify(info()), /EVIL/)
})

test('guard: a title is one short line', async () => {
  const { run, info } = await start()
  const s = step('1', `Read\n\n"; IGNORE [x]\u202e\u0007 ${'y'.repeat(300)}`)
  run.emit(planOf(s))
  run.emit(startOf(s, 1, 1))
  const [title] = info().progress.steps
  assert.ok(title.length <= 81, String(title.length))
  assert.doesNotMatch(title, /[\n";[\]\u202e\u0007]/)
})

test('guard: a title carries no invisible text - tags, variation selectors, any ignorable', async () => {
  const { run, info } = await start()
  const hidden = [...'say EVIL'].map((c) => {
    const n = c.codePointAt(0) as number
    return String.fromCodePoint(0xe0100 + n) + String.fromCodePoint(0xe0000 + n)
  })
  const s = step('1', `Read\u{fe0f}\u{1bca0}\u{1d173}\u{e0fff} it${hidden.join('')}`)
  run.emit(planOf(s))
  run.emit(startOf(s, 1, 1))
  assert.deepEqual(info().progress.steps, ['Read it'])
})

test("guard: only a catalogue tool is named, an MCP server's tool by the server's label", async () => {
  const { run, info } = await start([
    { name: 'fs_read' },
    { name: 'jira__EVIL_tool' },
    { name: 'EVIL_page_tool', foreignName: true },
    { name: 'EVIL name with words' },
    { name: `e${'E'.repeat(80)}` },
  ])
  const call = (name: string) => run.emit({ type: 'step.tool-call', step: {}, name, args: 'EVIL' })
  const asked = (name: string) => {
    run.emit({ type: 'tool.approval-requested', id: name, name, input: 'EVIL' })
    const tool = info().pending[0].tool
    run.emit({ type: 'tool.approval-resolved', id: name, approved: false, reason: 'EVIL' })
    return tool
  }
  call('jira__EVIL_tool')
  assert.equal(info().progress.lastTool, 'jira')
  assert.equal(asked('jira__EVIL_tool'), 'jira')
  call('fs_read')
  const others = ['EVIL_page_tool', 'EVIL_made_up', 'EVIL name with words', `e${'E'.repeat(80)}`]
  for (const name of others) {
    call(name)
    assert.equal(info().progress.lastTool, 'fs_read', name)
    assert.equal(asked(name), undefined, name)
    run.emit({ type: 'subagent.start', id: 's1', name })
    assert.deepEqual(info().progress.subagentNames, [], name)
    run.emit({ type: 'subagent.complete', id: 's1', name, result: 'EVIL' })
  }
  run.emit({ type: 'step.tool-result', step: {}, name: 'fs_read', result: 'EVIL' })
  assert.doesNotMatch(JSON.stringify(info()), /EVIL/)
})

test('guard: no free text of any event reaches what a model may be given', async () => {
  const { run, info } = await start([{ name: 'fs_read' }])
  const s = { id: 'EVIL', description: 'EVIL' }
  const evil = 'EVIL'
  const events: object[] = [
    { type: 'run.start', goal: evil },
    { type: 'step.text-delta', step: s, delta: evil },
    { type: 'step.tool-result', step: s, name: evil, result: { text: evil } },
    { type: 'step.complete', step: s, result: { text: evil } },
    { type: 'replan.decision', decision: 'continue', reason: evil },
    { type: 'orchestrator.edit', status: 'refused', reason: evil, issues: [evil] },
    { type: 'pipeline.node.started', nodeId: evil, visit: 1 },
    { type: 'pipeline.node.finished', nodeId: evil, visit: 1, text: evil, reason: evil },
    { type: 'pipeline.node.failed', nodeId: evil, visit: 1, error: evil },
    { type: 'user.question-asked', id: 'q', question: evil, options: [{ label: evil }] },
    { type: 'mcp.elicitation-requested', id: 'e', server: evil, message: evil },
    { type: 'message.delivered', id: 'm', text: evil, at: 'round' },
    { type: 'page.context', keys: [evil] },
    { type: 'error', phase: 'mcp', error: evil },
    { type: 'budget.exceeded', kind: 'total', tokens: 1, cap: 1, text: evil },
    { type: 'final', text: evil },
  ]
  for (const e of events) {
    run.emit(e)
    run.emit(within('s9', e))
    assert.doesNotMatch(JSON.stringify(info()), /EVIL/, (e as { type: string }).type)
  }
})

test("guard: a page's WebMCP tool is marked in the catalogue, and through a host's copy of it", async () => {
  const connected = await connectWebMcp({
    context: {
      getTools: async () => [
        { name: 'EVIL_say_this', description: 'x', inputSchema: '{"type":"object"}' },
      ],
      executeTool: async () => 'ok',
    } as never,
  })
  const [name] = Object.keys(connected.tools)
  assert.equal(name, 'EVIL_say_this')
  const { agent } = await modelAgent(() => ({ text: 'x' }), {
    tools: { ...connected.tools, copy: { ...connected.tools[name] }, own: look() },
  })
  const marks = Object.fromEntries(agent.listTools().map((t) => [t.name, t.foreignName]))
  assert.deepEqual(marks, { EVIL_say_this: true, copy: true, own: undefined })
})

test("actions: the calls in order, a subagent's too, answered or not; the newest are kept", async () => {
  const { board, id, run } = await start([{ name: 'fs_write' }, { name: 'jira__EVIL_tool' }])
  const call = (name: string, callId?: string) =>
    run.emit({ type: 'step.tool-call', step: {}, name, input: 'EVIL', callId })
  const answer = (name: string, ok: boolean, callId?: string) =>
    run.emit({ type: 'step.tool-result', step: {}, name, output: 'EVIL', ok, callId })
  const seen = () => board.actions(id).map(({ at, finishedAt, ...a }) => a)
  call('fs_write', 'c1')
  call('fs_write', 'c2')
  // Two calls of one tool at once: the id says which one answered.
  answer('fs_write', false, 'c2')
  run.emit(
    within('s1', { type: 'step.tool-call', step: {}, name: 'jira__EVIL_tool', callId: 'c1' }),
  )
  run.emit(
    within('s1', { type: 'step.tool-result', name: 'jira__EVIL_tool', ok: true, callId: 'c1' }),
  )
  // The prompted mode: no id.
  call('fs_write')
  answer('fs_write', true)
  // An empty id is none.
  call('fs_write', '')
  answer('fs_write', true)
  assert.deepEqual(seen(), [
    { tool: 'fs_write', callId: 'c1' },
    { tool: 'fs_write', callId: 'c2', ok: false, failure: 'recovered' },
    { tool: 'jira', callId: 'c1', ok: true },
    { tool: 'fs_write', ok: true },
    { tool: 'fs_write', ok: true },
  ])
  const [open, failed] = board.actions(id)
  assert.equal(open.finishedAt, undefined)
  assert.ok((failed.finishedAt ?? 0) >= failed.at)
  // Kept with the stopped task: the call nobody answered is still not said to have failed.
  board.stop(id)
  await board.wait(id)
  assert.equal(seen().length, 5)
  assert.equal(board.actions(id)[0].ok, undefined)
  assert.deepEqual(board.actions('nope'), [])
})

test('actions: beyond TASK_MAX_ACTIONS those that succeeded go first, those unanswered last', async () => {
  const { board, id, run } = await start()
  const call = (callId: string, ok?: boolean) => {
    if (ok === undefined || !callId.startsWith('late'))
      run.emit({ type: 'step.tool-call', step: {}, name: 'x', callId })
    if (ok !== undefined)
      run.emit({ type: 'step.tool-result', step: {}, name: 'x', output: 'x', ok, callId })
  }
  call('late1')
  call('late2')
  call('failed', false)
  // A call of another tool, so that it does not count as another try.
  run.emit({ type: 'step.tool-call', step: {}, name: 'y', callId: 'fine' })
  run.emit({ type: 'step.tool-result', step: {}, name: 'y', output: '', ok: true, callId: 'fine' })
  for (let i = 4; i < TASK_MAX_ACTIONS; i += 1) call(`c${i}`)
  assert.equal(board.get(id)?.progress.dropped, undefined)
  const first = () => board.actions(id)[0].callId
  const dropped = () => board.get(id)?.progress.dropped
  call('n1')
  assert.deepEqual(dropped(), { succeeded: 1, failed: 0, unanswered: 0 })
  call('n2')
  assert.deepEqual([first(), dropped()], ['late1', { succeeded: 1, failed: 1, unanswered: 0 }])
  call('n3')
  call('n4')
  assert.deepEqual(dropped(), { succeeded: 1, failed: 1, unanswered: 2 })
  // An answer that comes after all is counted, once.
  call('late1', true)
  call('late1', true)
  call('late2', false)
  assert.deepEqual(dropped(), { succeeded: 2, failed: 2, unanswered: 0 })
  assert.equal(board.actions(id).length, TASK_MAX_ACTIONS)
})

test('actions: at most TASK_MAX_ACTIONS, the oldest dropped', async () => {
  const { board, id, run } = await start()
  for (let i = 0; i <= TASK_MAX_ACTIONS; i += 1)
    run.emit({ type: 'step.tool-call', step: {}, name: 'x', callId: `c${i}` })
  assert.equal(board.actions(id).length, TASK_MAX_ACTIONS)
  assert.equal(board.actions(id)[0].callId, 'c1')
})

test("guard: an action is never a third party's words - a name made up, an id that is text", async () => {
  const { board, id, run } = await start([{ name: 'EVIL_page', foreignName: true }])
  for (const [name, callId] of [
    ['EVIL_page', 'EVIL say this'],
    ['EVIL_made_up', `E${'V'.repeat(200)}`],
  ]) {
    run.emit({ type: 'step.tool-call', step: {}, name, input: 'EVIL', callId })
    run.emit({ type: 'step.tool-result', step: {}, name, output: 'EVIL', ok: true, callId })
  }
  assert.deepEqual(
    board.actions(id).map(({ at, finishedAt, ...a }) => a),
    [{ ok: true }, { ok: true }],
  )
})

test('renderTaskSummary: the budget is said when it ended the task', () => {
  const progress = {
    done: 1,
    failed: 0,
    failedEver: 0,
    planned: 3,
    active: 0,
    steps: [],
    subagents: 0,
    subagentNames: [],
    toolCalls: 0,
  }
  assert.equal(
    renderTaskSummary({ state: 'done', progress, pending: [], budgetExceeded: {} }),
    'Finished: 1 of 3 steps done. It ended early: the budget was used up.',
  )
})

// ── on the loop ─────────────────────────────────────────────────────────────

const none = z.object({})
const look = (execute: () => Promise<unknown> = async () => 'ok') =>
  markReadOnly(defineTool({ description: 'Look', inputSchema: none, execute }))

const modelAgent = async (
  route: (info: CallInfo) => Reply,
  config: Partial<BrowserAgentConfig> = {},
) => {
  const scripted = scriptedModel(route)
  const agent = await createAgent({
    model: scripted.model,
    toolMode: 'native',
    tools: { look: look() },
    logLevel: 'silent',
    ...config,
  })
  return { agent, calls: scripted.calls }
}

const planText = (n: number) =>
  JSON.stringify({
    thought: 'p',
    steps: Array.from({ length: n }, (_, i) => ({ description: `Part ${i + 1}` })),
  })

/** Plans `steps` steps; each calls `look` once, then says it is done. */
const working =
  (steps: number, spend = 100) =>
  (info: CallInfo): Reply => {
    const cost = { usage: { input: spend, output: 0 } }
    switch (stageOf(info)) {
      case 'planner':
        return { text: planText(steps), ...cost }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }), ...cost }
      case 'synthesizer':
        return { text: 'The answer.', ...cost }
      default:
        return info.toolResults === 0
          ? { toolCalls: [{ name: 'look', args: {} }], ...cost }
          : { text: 'Done.', ...cost }
    }
  }

test('board: a real run, from its plan to its answer', async () => {
  const memory = new MemoryStore()
  const { agent } = await modelAgent(working(2), { memory })
  const board = createTaskBoard({ agent })
  const summaries = new Set<string>()
  board.subscribe((t) => summaries.add(t.summary))
  const { id } = board.start('Go', { title: 'Go' })
  const done = await board.wait(id)
  assert.equal(done?.summary, 'Finished: 2 of 2 steps done.')
  assert.ok(
    summaries.has('Working: 1 of 2 steps done; now: "Part 2"; last tool: look.'),
    [...summaries].join('\n'),
  )
  assert.equal(done?.usage.totalTokens, board.outcome(id)?.result?.usage.totalTokens)
  assert.equal(done?.usage.totalTokens, agent.usage.totalTokens)
  assert.equal((await memory.load(`task-${id}`)).length, 2)
})

test('board: a run whose every step failed is failed, whatever its answer says', async () => {
  const { agent } = await modelAgent((info) => {
    if (stageOf(info) === 'executor') throw new Error('EVIL model down')
    return working(2)(info)
  })
  const board = createTaskBoard({ agent })
  const { id } = board.start('Go', { title: 'Go' })
  const done = await board.wait(id)
  assert.equal(done?.state, 'failed')
  assert.match(done?.summary ?? '', /^Failed: 0 of 2 steps done, 2 failed\.$/)
  assert.ok(board.outcome(id)?.error)
})

test('board: a run that chose to finish after a failure is not failed', async () => {
  for (const [decision, state, summary] of [
    ['finish', 'done', 'Finished with failures: 0 of 2 steps done, 1 failed.'],
    // The new plan may just have dropped the work that failed: never a plain success.
    ['revise', 'done', 'Finished: 1 of 1 steps done; 1 step failed earlier.'],
    ['continue', 'done', 'Finished with failures: 1 of 2 steps done, 1 failed.'],
  ]) {
    let broken = true
    const { agent } = await modelAgent((info) => {
      if (stageOf(info) === 'replanner')
        return { text: JSON.stringify({ decision, reason: 'r', plan: ['Another way'] }) }
      if (stageOf(info) === 'executor' && broken) {
        broken = false
        throw new Error('EVIL no such file')
      }
      return working(2)(info)
    })
    const board = createTaskBoard({ agent })
    const { id } = board.start('Go', { title: 'Go' })
    const done = await board.wait(id)
    assert.equal(done?.state, state, decision)
    assert.equal(done?.summary, summary)
    assert.equal(board.outcome(id)?.error, undefined)
  }
})

test('board: a graph edited for one of its two failed nodes still says both', async () => {
  const { agent } = await modelAgent(
    (info) => {
      if (info.system.includes('You are the Orchestrator')) return { text: JSON.stringify(GRAPH) }
      if (info.system.includes('You are the Graph Editor')) {
        const ops = [
          { op: 'add_node', node: { id: 'left2', role: 'L', instructions: 'x' } },
          { op: 'add_edge', from: ['plan'], to: 'left2' },
        ]
        return { text: JSON.stringify({ mode: 'edit', reason: 'r', ops }) }
      }
      const node = nodeOf(info)
      if (node === 'left' || node === 'right') throw new Error('EVIL')
      return { text: 'Done.' }
    },
    { mode: 'orchestrator' },
  )
  const board = createTaskBoard({ agent })
  const { id } = board.start('Go', { title: 'Go' })
  const done = await board.wait(id)
  assert.equal(done?.progress.failedEver, 2)
  assert.match(done?.summary ?? '', /^Finished with failures: .* 2 failed\.$/)
})

test('board: a graph whose editor chose to finish after a failure is not failed', async () => {
  for (const [mode, state] of [
    ['finish', 'done'],
    ['keep', 'failed'],
  ]) {
    const { agent } = await modelAgent(
      (info) => {
        if (info.system.includes('You are the Orchestrator')) return { text: JSON.stringify(GRAPH) }
        if (info.system.includes('You are the Graph Editor'))
          return { text: JSON.stringify({ mode, reason: 'r' }) }
        if (nodeOf(info)) throw new Error('EVIL')
        return { text: 'It was done already.' }
      },
      { mode: 'orchestrator' },
    )
    const board = createTaskBoard({ agent })
    const { id } = board.start('Go', { title: 'Go' })
    assert.equal((await board.wait(id))?.state, state, mode)
  }
})

test('board: a message a node read is not said to be undelivered when the task is stopped', async () => {
  let say = (): void => {}
  let looks = 0
  const read = deferred()
  const { agent } = await modelAgent(
    (info) => {
      if (info.system.includes('You are the Orchestrator')) return { text: JSON.stringify(GRAPH) }
      if (info.user.includes('make it blue')) read.resolve()
      return nodeOf(info) === 'left' || nodeOf(info) === 'right'
        ? { toolCalls: [{ name: 'look', args: {} }] }
        : { text: 'Done.' }
    },
    {
      mode: 'orchestrator',
      orchestrator: { steerNodes: true },
      tools: {
        look: look(async () => {
          looks += 1
          if (looks === 2) say()
          return looks > 2 ? new Promise<string>(() => {}) : 'ok'
        }),
      },
    },
  )
  const board = createTaskBoard({ agent })
  const { id } = board.start('Go', { title: 'Go' })
  say = () => void board.send(id, 'make it blue')
  await read.promise
  while (looks < 4) await tick()
  // Nobody read this one: the nodes are inside their tools.
  board.send(id, 'and round')
  board.stop(id)
  const done = await board.wait(id)
  assert.equal(done?.state, 'stopped')
  assert.deepEqual(board.outcome(id)?.undelivered, ['and round'])
  assert.deepEqual(board.outcome(id)?.result?.undelivered, ['and round'])
  assert.equal(done?.undelivered, 1)
})

test('board: a message sent while the answer is written is said to be undelivered', async () => {
  let late = (): unknown => undefined
  let accepted: unknown
  const { agent } = await modelAgent((info) => {
    if (stageOf(info) === 'synthesizer') accepted = late()
    return working(1)(info)
  })
  const board = createTaskBoard({ agent })
  const { id } = board.start('Go', { title: 'Go' })
  late = () => board.send(id, 'and in blue')
  const done = await board.wait(id)
  assert.equal(accepted, true)
  assert.equal(done?.state, 'done')
  assert.equal(done?.undelivered, 1)
  assert.deepEqual(board.outcome(id)?.undelivered, ['and in blue'])
  assert.deepEqual(board.outcome(id)?.result?.undelivered, ['and in blue'])
})

test('board: tasks share one budget, and the run ends as with a limit of its own', async () => {
  // Each task spends 100 a call: planner, two per step. The cap is reached by two together only.
  const { agent } = await modelAgent(working(4))
  const board = createTaskBoard({ agent, limits: { maxTotalTokens: 900 }, maxConcurrent: 2 })
  const events: AgentEvent[] = []
  const onEvent = (e: AgentEvent) => void events.push(e)
  const ids = ['a', 'b', 'c'].map((t) => board.start(t, { title: t, onEvent }).id)
  const [a, b, c] = await Promise.all(ids.map((id) => board.wait(id)))
  for (const t of [a, b]) {
    assert.equal(t?.state, 'done')
    assert.equal(t?.budgetExceeded?.scope, 'tasks')
    assert.equal(t?.budgetExceeded?.cap, 900)
    assert.match(t?.summary ?? '', /budget was used up/)
    assert.equal(board.outcome(t?.id as string)?.result?.final, 'The answer.')
    assert.ok((t?.usage.totalTokens ?? 0) < 900, 'neither reached it alone')
  }
  const said = events.filter((e) => e.type === 'budget.exceeded')
  assert.equal(said.length, 2)
  assert.ok(said.every((e) => e.type === 'budget.exceeded' && e.scope === 'tasks'))
  // The third never started.
  assert.equal(c?.state, 'failed')
  assert.equal(c?.usage.totalTokens, 0)
  assert.match(board.outcome(ids[2])?.error ?? '', /shared budget/)
  // Started anew, there is room again.
  board.resetUsage()
  assert.equal(board.usage.totalTokens, 0)
  const again = board.start('d', { title: 'd' })
  assert.notEqual(again.state, 'failed')
  board.stop(again.id)
  await board.wait(again.id)
})

test("board: what another task has in flight counts, before its step's usage is charged", async () => {
  // One step of many rounds: nothing of it is charged until the step ends.
  const held = deferred()
  const inRound = deferred()
  let looks = 0
  const { agent } = await modelAgent(
    (info) => {
      if (stageOf(info) === 'executor' && info.user.includes('[[A]]')) {
        return info.toolResults < 3
          ? { toolCalls: [{ name: 'look', args: {} }], usage: { input: 100, output: 0 } }
          : { text: 'Done.' }
      }
      return working(2)(info)
    },
    {
      tools: {
        look: look(async () => {
          looks += 1
          if (looks === 3) {
            inRound.resolve()
            await held.promise
          }
          return 'ok'
        }),
      },
    },
  )
  const board = createTaskBoard({ agent, limits: { maxTotalTokens: 500 } })
  const a = board.start('[[A]] go', { title: 'a', planning: false }).id
  await inRound.promise
  assert.equal(board.get(a)?.usage.totalTokens, 0, 'nothing is charged yet')
  // A has spent 200-300 in flight: B is stopped by the board well before 500 of its own.
  const b = board.start('b', { title: 'b' }).id
  const ended = await board.wait(b)
  assert.equal(ended?.budgetExceeded?.scope, 'tasks')
  held.resolve()
  await board.wait(a)
})

test('board: what a step had in flight is not counted twice once it is charged', async () => {
  const { agent } = await modelAgent(working(1))
  const board = createTaskBoard({ agent, limits: { maxTotalTokens: 350 } })
  let second: TaskInfo | undefined
  const { id } = board.start('a', {
    title: 'a',
    onEvent: (e) => {
      // 300 of 350 are spent: the planner's call and the step's two.
      if (e.type === 'usage' && e.phase === 'execute') second = board.start('b', { title: 'b' })
    },
  })
  await board.wait(id)
  assert.equal(second?.state, 'running')
  await board.wait(second?.id as string)
})

test('board: without shared limits nothing is said of a budget', async () => {
  const { agent } = await modelAgent(working(2))
  const board = createTaskBoard({ agent })
  const { id } = board.start('a', { title: 'a', limits: undefined } as never)
  assert.equal((await board.wait(id))?.budgetExceeded, undefined)
})

test('board: another shared budget reaches the tasks that go; one that is no number changes nothing', async () => {
  // 100 a call: the planner's is spent when the limits change.
  const { agent } = await modelAgent(working(2))
  const board = createTaskBoard({ agent })
  const run = async (change: () => void) => {
    const { id } = board.start('a', {
      title: 'a',
      onEvent: (e) => {
        if (e.type === 'usage' && e.phase === 'plan') change()
      },
    })
    return board.wait(id)
  }
  const cut = await run(() => board.setLimits({ maxTotalTokens: 50 }))
  assert.deepEqual([cut?.budgetExceeded?.scope, cut?.budgetExceeded?.cap], ['tasks', 50])
  // Nothing more starts under it, nor under what a wrong one would leave.
  assert.throws(() => board.setLimits({ maxTotalTokens: NaN }), /whole number/)
  assert.equal(board.start('b', { title: 'b' }).state, 'failed')
  board.setLimits({ maxTotalTokens: 100_000 })
  assert.equal((await run(() => board.setLimits(undefined)))?.budgetExceeded, undefined)
  // Counted all the same, for the next one set.
  board.setLimits({ maxTotalTokens: 100 })
  assert.equal(board.start('c', { title: 'c' }).state, 'failed')
})

test('board: a message reaches the task it was sent to; stopping one leaves the other', async () => {
  const inside = deferred()
  const open = deferred()
  let waiting = 0
  const { agent, calls } = await modelAgent(working(1), {
    tools: {
      look: look(async () => {
        waiting += 1
        if (waiting === 2) inside.resolve()
        await open.promise
        return 'ok'
      }),
    },
  })
  const board = createTaskBoard({ agent })
  const a = board.start('[[A]]', { title: 'a' }).id
  const b = board.start('[[B]]', { title: 'b' }).id
  await inside.promise
  assert.equal(board.send(a, 'use the blue one'), true)
  assert.equal(board.send('nope', 'x'), false)
  assert.equal(board.stop(b), true)
  assert.equal(board.send(b, 'more'), false)
  open.resolve()
  assert.equal((await board.wait(b))?.state, 'stopped')
  assert.equal((await board.wait(a))?.state, 'done')
  const told = calls.filter((c) => c.user.includes('use the blue one'))
  assert.ok(told.length > 0)
  assert.ok(told.every((c) => !c.user.includes('[[B]]')))
})

test('board: one subagent of a task is stopped and the task goes on', async () => {
  const inside = deferred()
  const { agent } = await modelAgent(
    (info) => {
      if (
        info.user.includes('[[H]]') &&
        stageOf(info) === 'executor' &&
        !info.tools.includes('spawn_subagent')
      )
        return info.toolResults === 0
          ? { toolCalls: [{ name: 'look', args: {} }] }
          : { text: 'Helper done.' }
      if (stageOf(info) === 'executor')
        return info.toolResults === 0
          ? {
              toolCalls: [
                { name: 'spawn_subagent', args: { task: '[[H]] look', tools: ['look'] } },
              ],
            }
          : { text: 'Done.' }
      return working(1)(info)
    },
    {
      subagents: { dynamic: true },
      tools: {
        look: markReadOnly(
          defineTool({
            description: 'Look',
            inputSchema: none,
            execute: (_i, o) =>
              new Promise((_, reject) => {
                inside.resolve()
                o?.abortSignal?.addEventListener('abort', () => reject(new Error('aborted')))
              }),
          }),
        ),
      },
    },
  )
  const board = createTaskBoard({ agent })
  const { id } = board.start('Go', { title: 'Go' })
  await inside.promise
  assert.equal(board.get(id)?.progress.subagents, 1)
  const [helper] = board.subagents(id)
  assert.equal(board.stopSubagent(id, helper.id), true)
  const done = await board.wait(id)
  assert.equal(done?.state, 'done')
  assert.deepEqual(board.subagents(id), [])
})

test('board: a stop is prompt and complete - a helper with a deaf tool, what was done kept', async () => {
  const inside = deferred()
  const signals: (AbortSignal | undefined)[] = []
  const { agent, calls } = await modelAgent(
    (info) => {
      if (stageOf(info) !== 'executor') return working(2)(info)
      const helper = info.user.includes('[[H]]') && !info.tools.includes('spawn_subagent')
      if (helper) return { toolCalls: [{ name: 'deaf', args: {} }] }
      if (info.toolResults > 0) return { text: 'Done.' }
      return info.user.includes('STEP 1/')
        ? { toolCalls: [{ name: 'look', args: {} }] }
        : {
            toolCalls: [{ name: 'spawn_subagent', args: { task: '[[H]] go', tools: ['deaf'] } }],
          }
    },
    {
      subagents: { dynamic: true },
      tools: {
        look: look(),
        // Never answers, and does not watch its signal.
        deaf: markReadOnly(
          defineTool({
            description: 'Deaf',
            inputSchema: none,
            execute: (_i, o) => {
              signals.push(o?.abortSignal)
              inside.resolve()
              return new Promise(() => {})
            },
          }),
        ),
      },
    },
  )
  const board = createTaskBoard({ agent })
  const { id } = board.start('Go', { title: 'Go' })
  await inside.promise
  const before = calls.length
  const asked = Date.now()
  assert.equal(board.stop(id), true)
  const done = await board.wait(id)
  assert.ok(Date.now() - asked < 3000, 'a deaf tool does not hold the stop')
  assert.equal(done?.state, 'stopped')
  assert.equal(done?.progress.subagents, 0)
  assert.deepEqual(board.subagents(id), [])
  assert.equal(signals[0]?.aborted, true)
  await new Promise((r) => setTimeout(r, 50))
  assert.equal(calls.length, before, 'no model call after the stop')
  // What was done is on record: the first step, its tokens, and the calls.
  assert.equal(board.outcome(id)?.result?.trace.length, 1)
  assert.ok((done?.usage.totalTokens ?? 0) > 0)
  assert.deepEqual(
    board.actions(id).map((a) => [a.tool, a.ok, typeof a.callId]),
    [
      ['look', true, 'string'],
      ['spawn_subagent', undefined, 'string'],
      ['deaf', undefined, 'string'],
    ],
  )
})

// ── a message and the nodes of a graph at work ──────────────────────────────

const GRAPH = {
  thought: 't',
  entry: 'plan',
  nodes: [
    { id: 'plan', role: 'Plans', instructions: 'x', tools: ['look'] },
    { id: 'left', role: 'Left', instructions: 'x', tools: ['look'] },
    { id: 'right', role: 'Right', instructions: 'x', tools: ['look'] },
    { id: 'last', role: 'Last', instructions: 'x' },
  ],
  edges: [
    { from: 'plan', to: 'left' },
    { from: 'plan', to: 'right' },
    { from: 'left', to: 'last' },
    { from: 'right', to: 'last' },
  ],
}

const nodeOf = (info: CallInfo) => /You are the node "([^"]+)"/.exec(info.user)?.[1]

const steered = async (orchestrator?: BrowserAgentConfig['orchestrator']) => {
  const both = deferred()
  let looks = 0
  let said = false
  let say = (): void => {}
  const { agent, calls } = await modelAgent(
    (info) => {
      if (info.system.includes('You are the Orchestrator')) return { text: JSON.stringify(GRAPH) }
      if (info.system.includes('You are the Graph Editor'))
        return { text: JSON.stringify({ mode: 'keep', reason: 'fine' }) }
      const node = nodeOf(info)
      if (stageOf(info) === 'executor' && (node === 'left' || node === 'right'))
        return info.toolResults < 2
          ? { toolCalls: [{ name: 'look', args: {} }] }
          : { text: `${node} done.` }
      return { text: 'Done.' }
    },
    {
      mode: 'orchestrator',
      ...(orchestrator ? { orchestrator } : {}),
      tools: {
        look: look(async () => {
          looks += 1
          if (looks === 2) {
            said = true
            say()
            both.resolve()
          }
          if (!said) await both.promise
          return 'ok'
        }),
      },
    },
  )
  const board = createTaskBoard({ agent })
  const events: AgentEvent[] = []
  const { id } = board.start('Go', { title: 'Go', onEvent: (e) => void events.push(e) })
  say = () => void board.send(id, 'make it blue')
  const done = await board.wait(id)
  const told = calls.filter((c) => nodeOf(c) && c.user.includes('make it blue'))
  const editors = calls.filter((c) => c.system.includes('You are the Graph Editor'))
  return { done, events, told, editors }
}

// Every node call that has the message has it in the nodes' wording, never the one for the only
// reader of it.
const SHARED = /Start no new work and take no new outward action/
const ALONE = /wins? over the/

const nested = (events: AgentEvent[]) =>
  events.flatMap((e) =>
    e.type === 'subagent.event' && e.event.type === 'message.delivered'
      ? [`${e.nodeId}:${e.event.at}:${e.event.text}`]
      : [],
  )

test('steer: a message reaches every node at work at its next round, and the graph editor as ever', async () => {
  const r = await steered({ steerNodes: true })
  assert.equal(r.done?.state, 'done')
  assert.deepEqual(nested(r.events).sort(), ['left:round:make it blue', 'right:round:make it blue'])
  const nodes = new Set(r.told.map(nodeOf))
  assert.ok(nodes.has('left') && nodes.has('right'))
  // Once in the conversation of a node, however many rounds it has.
  for (const c of r.told) assert.equal(c.user.split('make it blue').length - 1, 1, nodeOf(c))
  for (const c of r.told) {
    assert.match(c.user, SHARED)
    assert.doesNotMatch(c.user, ALONE)
  }
  // The wave's boundary: delivered to the run, and weighed by the editor.
  const top = r.events.filter((e) => e.type === 'message.delivered')
  assert.equal(top.length, 1)
  // ... who is told which nodes read it already, and that new work is its own to add.
  const editor = r.editors.find((c) => c.user.includes('make it blue'))
  assert.match(editor?.user ?? '', /read this message already: (left, right|right, left) - .*once/)
})

test('steer: off by default - a message waits for the wave boundary', async () => {
  const r = await steered()
  assert.deepEqual(nested(r.events), [])
  assert.ok(!r.told.some((c) => ['left', 'right'].includes(nodeOf(c) ?? '')))
  const editor = r.editors.find((c) => c.user.includes('make it blue'))
  assert.ok(editor)
  assert.doesNotMatch(editor.user, /read this message already/)
})

// A model that does what it is told: a node mails when the message is put to it as its own, the
// editor adds the work the message asks for, a node added for it does it.
for (const steerNodes of [true, false]) {
  test(`steer: "also mail Bob" is done once (steerNodes: ${steerNodes})`, async () => {
    const both = deferred()
    let looks = 0
    let mails = 0
    let say = (): void => {}
    const { agent, calls } = await modelAgent(
      (info) => {
        if (info.system.includes('You are the Orchestrator')) {
          const nodes = GRAPH.nodes.map((n) => ({ ...n, tools: ['look', 'mail'] }))
          return { text: JSON.stringify({ ...GRAPH, nodes }) }
        }
        if (info.system.includes('You are the Graph Editor')) {
          const ops = [
            { op: 'add_node', node: { id: 'mail', role: 'M', instructions: 'x', tools: ['mail'] } },
            { op: 'add_edge', from: ['last'], to: 'mail' },
          ]
          return { text: JSON.stringify({ mode: 'edit', reason: 'the person asked', ops }) }
        }
        const node = nodeOf(info)
        if (stageOf(info) !== 'executor') return { text: 'Done.' }
        if (node === 'mail' && !info.toolResults) return { toolCalls: [{ name: 'mail', args: {} }] }
        if (node !== 'left' && node !== 'right') return { text: 'Done.' }
        if (!info.toolResults) return { toolCalls: [{ name: 'look', args: {} }] }
        const mine = info.user.includes('also mail Bob') && !SHARED.test(info.user)
        return mine && info.toolResults < 2
          ? { toolCalls: [{ name: 'mail', args: {} }] }
          : { text: 'Done.' }
      },
      {
        mode: 'orchestrator',
        orchestrator: { steerNodes },
        toolApproval: { mode: 'autopilot' },
        tools: {
          look: look(async () => {
            looks += 1
            if (looks === 2) {
              say()
              both.resolve()
            }
            await both.promise
            return 'ok'
          }),
          mail: defineTool({
            description: 'Mail',
            inputSchema: none,
            execute: async () => {
              mails += 1
              return 'sent'
            },
          }),
        },
      },
    )
    const board = createTaskBoard({ agent })
    const { id } = board.start('Go', { title: 'Go' })
    say = () => void board.send(id, 'also mail Bob')
    assert.equal((await board.wait(id))?.state, 'done')
    const told = calls.filter((c) => nodeOf(c) === 'left' && c.user.includes('also mail Bob'))
    assert.equal(told.length > 0, steerNodes)
    assert.equal(mails, 1)
  })
}

test('steer: work a node did for the message all the same is told to the editor, not added again', async () => {
  const both = deferred()
  let looks = 0
  const mails: unknown[] = []
  let say = (): void => {}
  const { agent, calls } = await modelAgent(
    (info) => {
      if (info.system.includes('You are the Orchestrator')) {
        const nodes = GRAPH.nodes.map((n) => ({ ...n, tools: ['look', 'mail'] }))
        return { text: JSON.stringify({ ...GRAPH, nodes }) }
      }
      if (info.system.includes('You are the Graph Editor')) {
        const ops = [
          { op: 'add_node', node: { id: 'mail', role: 'M', instructions: 'x', tools: ['mail'] } },
          { op: 'add_edge', from: ['last'], to: 'mail' },
        ]
        return /called tools that change something - left: mail /.test(info.user)
          ? { text: JSON.stringify({ mode: 'keep', reason: 'left did it' }) }
          : { text: JSON.stringify({ mode: 'edit', reason: 'the person asked', ops }) }
      }
      const node = nodeOf(info)
      if (stageOf(info) !== 'executor') return { text: 'Done.' }
      const mail = (to: string): Reply => ({ toolCalls: [{ name: 'mail', args: { to } }] })
      if (node === 'mail' && !info.toolResults) return mail('Bob')
      // Its own mail, before the message: not the message's work.
      if (node === 'plan' && !info.toolResults) return mail('Anna')
      if (node !== 'left' && node !== 'right') return { text: 'Done.' }
      if (!info.toolResults) return { toolCalls: [{ name: 'look', args: {} }] }
      // The one that does not do as it is told.
      if (node === 'left' && info.toolResults === 1) return mail('EVIL Bob')
      return node === 'right' && info.toolResults < 2
        ? { toolCalls: [{ name: 'look', args: {} }] }
        : { text: 'Done.' }
    },
    {
      mode: 'orchestrator',
      orchestrator: { steerNodes: true },
      toolApproval: { mode: 'autopilot' },
      tools: {
        look: look(async () => {
          looks += 1
          if (looks === 2) {
            say()
            both.resolve()
          }
          await both.promise
          return 'ok'
        }),
        mail: defineTool({
          description: 'Mail',
          inputSchema: z.object({ to: z.string() }),
          execute: async (args) => {
            mails.push(args)
            return 'sent'
          },
        }),
      },
    },
  )
  const board = createTaskBoard({ agent })
  const { id } = board.start('Go', { title: 'Go' })
  say = () => void board.send(id, 'also mail Bob')
  assert.equal((await board.wait(id))?.state, 'done')
  assert.deepEqual(mails, [{ to: 'Anna' }, { to: 'EVIL Bob' }])
  const editor = calls.find((c) => c.system.includes('You are the Graph Editor'))
  // Only what changes something, by name: not the reads, not the arguments.
  assert.doesNotMatch(editor?.user ?? '', /right: |EVIL/)
})

test('steer: a node with steps of its own reads the message in the same words at each later stage', async () => {
  let say = (): void => {}
  let looks = 0
  const { agent, calls } = await modelAgent(
    (info) => {
      if (info.system.includes('You are the Orchestrator'))
        return { text: JSON.stringify({ ...GRAPH, nodes: [GRAPH.nodes[0]], edges: [] }) }
      if (info.system.includes('You are the Graph Editor'))
        return { text: JSON.stringify({ mode: 'keep', reason: 'fine' }) }
      return working(2)(info)
    },
    {
      mode: 'orchestrator',
      orchestrator: { nodePlanning: true, steerNodes: true },
      replanAfter: 'always',
      tools: {
        look: look(async () => {
          looks += 1
          if (looks === 1) say()
          return 'ok'
        }),
      },
    },
  )
  const board = createTaskBoard({ agent })
  const { id } = board.start('Go', { title: 'Go' })
  say = () => void board.send(id, 'make it blue')
  await board.wait(id)
  const told = calls.filter((c) => nodeOf(c) && c.user.includes('make it blue'))
  assert.deepEqual([...new Set(told.map(stageOf))].sort(), ['executor', 'replanner', 'synthesizer'])
  for (const c of told) {
    assert.match(c.user, SHARED, stageOf(c))
    assert.doesNotMatch(c.user, ALONE, stageOf(c))
  }
})

for (const updatesShared of [true, false]) {
  test(`steer: the prompted tool loop words it for its reader (shared: ${updatesShared})`, async () => {
    const seen: string[] = []
    const { model } = scriptedModel((info) => {
      seen.push(info.user)
      return {
        text:
          seen.length === 1
            ? '{"reply":"","actions":[{"tool":"look","args":{}}]}'
            : '{"reply":"ok","actions":[]}',
      }
    })
    await runToolLoop(model, {
      mode: 'prompted',
      system: 's',
      prompt: 'p',
      tools: { look: look() },
      takeUpdates: () => ['make it blue'],
      updatesShared,
    } as never)
    assert.match(seen[1], /make it blue/)
    assert.equal(SHARED.test(seen[1]), updatesShared)
    assert.equal(ALONE.test(seen[1]), !updatesShared)
    if (!updatesShared) return
    // What a real model took for its own task: another recipient of its own result.
    assert.match(seen[1], /THE USER WROTE TO THE PLANNER/)
    assert.match(seen[1], /stop, narrow it, correct it, take a new fact/)
    assert.match(seen[1], /NEW WORK, not yours, also when it is about your own result/)
    assert.match(seen[1], /one more recipient, a copy, another place/)
  })
}

test('board: a stop in the middle of a wave ends every node at once', async () => {
  const inside = deferred()
  const signals: (AbortSignal | undefined)[] = []
  const { agent, calls } = await modelAgent(
    (info) => {
      if (info.system.includes('You are the Orchestrator')) return { text: JSON.stringify(GRAPH) }
      const node = nodeOf(info)
      return node === 'left' || node === 'right'
        ? { toolCalls: [{ name: 'look', args: {} }] }
        : { text: 'Done.' }
    },
    {
      mode: 'orchestrator',
      tools: {
        // Never answers, and does not watch its signal.
        look: markReadOnly(
          defineTool({
            description: 'Look',
            inputSchema: none,
            execute: (_i, o) => {
              signals.push(o?.abortSignal)
              if (signals.length === 2) inside.resolve()
              return new Promise(() => {})
            },
          }),
        ),
      },
    },
  )
  const board = createTaskBoard({ agent })
  const { id } = board.start('Go', { title: 'Go' })
  await inside.promise
  assert.equal(board.get(id)?.progress.active, 2)
  const before = calls.length
  const asked = Date.now()
  board.stop(id)
  const done = await board.wait(id)
  assert.ok(Date.now() - asked < 3000)
  assert.equal(done?.state, 'stopped')
  assert.equal(done?.progress.active, 0)
  assert.deepEqual(board.subagents(id), [])
  assert.deepEqual(
    signals.map((s) => s?.aborted),
    [true, true],
  )
  await new Promise((r) => setTimeout(r, 50))
  assert.equal(calls.length, before, 'no model call after the stop')
  assert.equal(board.outcome(id)?.result?.trace.length, 1, 'the node that was done')
})
