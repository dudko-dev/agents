import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { tool } from 'ai'
import { z } from 'zod'
import {
  createTaskBoard,
  createTaskDispatcher,
  deferResult,
  defineSkill,
  markReadOnly,
  MemorySkillStore,
  toolUndoOf,
  withUndo,
  type AgentEvent,
  type IAgentConfig,
  type IAgentRunOptions,
  type IToolApprovalRequest,
  type TaskAgent,
  type TaskBoardOptions,
} from '../src/index.ts'
import { portOf } from '../src/control.ts'
import {
  createUndoAsk,
  createUndoDesk,
  personAllowsUndo,
  renderTaskUndo,
  renderTaskUndone,
  taskUndoQuestion,
  undoPermission,
  type TaskDispatcherUndo,
  type TaskUndoJournal,
  type TaskUndoReport,
  type UndoOutcome,
} from '../src/task-undo-shared.ts'
import { config, stageOf, withLlm } from './helpers/loop.ts'
import { toolResults, userOf } from './helpers/openai-server.ts'

// Undoing what a task did. The journal's rules (the file both cores share), and this package's part
// of the loop: the wrapper, the consent request, the lessons. The browser sibling's
// tests/task-undo.test.ts has the files, the settings and the dispatcher's guards.

const label = (tool: string): string | undefined => (tool === 'hidden' ? undefined : tool)

/** A change whose undo is written down, with what comes of it. */
const change = (
  name: string,
  size = 1,
  how: UndoOutcome | Error = 'undone',
  done: string[] = [],
) => ({
  kind: 'file' as const,
  name,
  size,
  undo: async () => {
    done.push(name)
    if (how instanceof Error) throw how
    return how
  },
})
const names = (items: { name: string }[]) => items.map((i) => i.name)

test('the undo journal is the same file as the browser sibling', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
  assert.equal(
    read('../src/task-undo-shared.ts'),
    read('../../agent-web/src/agent/task-undo-shared.ts'),
  )
})

test('guard: changes are put back in the reverse order, and a failure does not hold up the others', async () => {
  const desk = createUndoDesk()
  const call = desk.open('t').begin('w', true)
  const done: string[] = []
  call.record(change('a', 1, 'undone', done))
  call.record(change('b', 1, new Error('no'), done))
  call.record(change('c', 1, 'changed', done))
  call.record(change('d', 1, 'undone', done))
  call.end('done')
  const report = await desk.undo('t', label)
  assert.deepEqual(done, ['d', 'c', 'b', 'a'])
  assert.deepEqual(
    [names(report.undone), names(report.failed), names(report.changed)],
    [['d', 'a'], ['b'], ['c']],
  )
  assert.deepEqual(desk.undoneOf('t'), { undone: 2, left: 2 })
})

test('guard: one thing partly put back is reported by the worst that came of it', async () => {
  const desk = createUndoDesk()
  const call = desk.open('t').begin('w', true)
  call.record(change('a', 1, 'changed'))
  call.record(change('a', 1, 'undone'))
  call.end('done')
  const report = await desk.undo('t', label)
  assert.deepEqual([names(report.undone), names(report.changed)], [[], ['a']])
})

test('guard: once an undo began the task records and begins nothing more', async () => {
  const desk = createUndoDesk()
  const journal = desk.open('t')
  const call = journal.begin('w', true)
  const undoing = desk.undo('t', label)
  assert.throws(() => call.record(change('late')), /can change nothing more/)
  assert.throws(() => journal.begin('w', true), /can change nothing more/)
  assert.equal(journal.fits(1), false)
  call.end('done')
  await undoing
  assert.throws(() => journal.begin('mail', false), /can change nothing more/)
})

test('guard: the size of a task, of all tasks and the number of changes are bounded; what does not fit is named', async () => {
  const desk = createUndoDesk({ maxTaskChars: 10, maxChars: 15, maxChanges: 2 })
  const one = desk.open('1')
  const first = one.begin('w', true)
  assert.equal(one.fits(11), false)
  first.record(change('a', 8))
  assert.equal(one.fits(3), false)
  first.record(change('too large', 3))
  assert.equal(one.fits(2), true)
  const two = desk.open('2')
  assert.equal(two.fits(8), false)
  assert.equal(two.fits(7), true)
  first.record(change('b', 0))
  first.record(change('one too many', 0))
  first.end('done')
  const report = await desk.undo('1', label)
  assert.deepEqual(
    [names(report.undone), names(report.lost)],
    [
      ['b', 'a'],
      ['too large', 'one too many'],
    ],
  )
  // The room is free again.
  assert.equal(two.fits(10), true)
  for (const bad of [{ maxChars: 0 }, { maxChanges: 1.5 }, { maxAgeMs: NaN }]) {
    assert.throws(() => createUndoDesk(bad), /whole number/)
  }
})

test('guard: a change allowed as one that can be undone is refused when it does not fit', () => {
  const desk = createUndoDesk({ maxTaskChars: 5 })
  const journal = desk.open('t')
  assert.throws(() => journal.begin('w', true, true).record(change('a', 6)), /Nothing was done/)
  assert.throws(
    () => journal.begin('w', true).record({ kind: 'file', name: 'a' }, true),
    /Nothing was done/,
  )
  assert.deepEqual(desk.plan('t', label).lost, [])
})

test('guard: saved versions are let go of after their time, one by one, and with their task', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const desk = createUndoDesk({ maxAgeMs: 1000 })
  const journal = desk.open('t')
  const call = journal.begin('w', true)
  call.record(change('a'))
  t.mock.timers.tick(600)
  call.record(change('b'))
  t.mock.timers.tick(400)
  assert.deepEqual(names(desk.plan('t', label).items), ['b'])
  assert.deepEqual(names(desk.plan('t', label).lost), ['a'])
  t.mock.timers.tick(600)
  assert.deepEqual(desk.plan('t', label).items, [])
  call.record(change('c'))
  desk.forget('t')
  assert.deepEqual(desk.plan('t', label).items, [])
  assert.equal(journal.fits(1), false)
  desk.drop('t')
  await assert.rejects(desk.undo('t', label), /no such task/)
})

test('guard: calls that cannot be undone are counted, those without an end as perhaps done', async () => {
  const desk = createUndoDesk()
  const journal = desk.open('t')
  journal.begin('mail', false).end('done')
  journal.begin('mail', false).end('failed')
  journal.begin('mail', false)
  journal.begin('hidden', false).end('done')
  journal.begin('nothing', false).end('nothing')
  const twice = journal.begin('pay', false)
  twice.end('done')
  twice.end('nothing')
  const report = await desk.undo('t', label)
  assert.deepEqual(report.irreversible, [
    { tool: 'mail', calls: 3, unsure: 2 },
    { calls: 1, unsure: 0 },
    { tool: 'pay', calls: 1, unsure: 0 },
  ])
  assert.deepEqual(desk.undoneOf('t'), { undone: 0, left: 5 })
})

test('guard: a change whose call has not ended is left alone, with the earlier ones of the same thing', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const desk = createUndoDesk({ waitMs: 1000 })
  const journal = desk.open('t')
  const done: string[] = []
  const first = journal.begin('w', true)
  first.record(change('a', 1, 'undone', done))
  first.record(change('b', 1, 'undone', done))
  first.end('done')
  const second = journal.begin('w', true)
  second.record(change('a', 1, 'undone', done))
  let report: TaskUndoReport | undefined
  const undoing = desk.undo('t', label).then((r) => (report = r))
  t.mock.timers.tick(999)
  await new Promise<void>((r) => setImmediate(r))
  assert.equal(report, undefined, 'the call is waited for')
  t.mock.timers.tick(1)
  await undoing
  assert.deepEqual([names(report!.busy), names(report!.undone), done], [['a'], ['b'], ['b']])
  second.end('done')
  assert.deepEqual(names((await desk.undo('t', label)).undone), ['a'])
})

test('guard: a call that ends while it is waited for is put back', async () => {
  const desk = createUndoDesk()
  const call = desk.open('t').begin('w', true)
  call.record(change('a'))
  const undoing = desk.undo('t', label)
  setImmediate(() => call.end('done'))
  assert.deepEqual(names((await undoing).undone), ['a'])
})

test('guard: any call that recorded counts as going, also of a tool that was not declared', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const desk = createUndoDesk({ waitMs: 1 })
  const journal = desk.open('t')
  const call = journal.begin('set_app_setting', false)
  call.record(change('theme'))
  call.end('nothing')
  const going = journal.begin('set_app_setting', false)
  going.record(change('size'))
  journal.begin('mail', false) // records nothing: not waited for, only counted
  const undoing = desk.undo('t', label)
  await new Promise<void>((r) => setImmediate(r))
  t.mock.timers.tick(1)
  const report = await undoing
  assert.deepEqual([names(report.busy), names(report.undone)], [['size'], ['theme']])
})

test('guard: a saved version let go of while an undo goes is not put back and not called failed', async () => {
  const desk = createUndoDesk()
  const call = desk.open('t').begin('w', true)
  const done: string[] = []
  call.record(change('a', 1, 'undone', done))
  call.record({ ...change('b'), undo: async () => (desk.forget('t'), 'undone' as const) })
  call.end('done')
  const report = await desk.undo('t', label)
  assert.deepEqual(done, [])
  assert.deepEqual([names(report.failed), names(report.lost)], [[], ['a', 'b']])
})

test('guard: an undo needs the consent of the tool a change was made under, too', () => {
  const desk = createUndoDesk()
  const call = desk.open('t').begin('run_js', true)
  call.record({ ...change('a'), under: 'fs_write' })
  assert.deepEqual(desk.plan('t', label).tools, ['run_js', 'fs_write'])
})

test('guard: words that took back one task take back no other, unless they ask for several', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  let said = 'undo it'
  let answer = 'undo'
  const contexts: string[] = []
  const asks = createUndoAsk({
    said: () => said,
    decide: async (q) => (contexts.push(q.context), answer),
    mode: () => 'autopilot',
  })
  assert.equal(await asks('1', 'One', []), true)
  assert.equal(await asks('2', 'Two', ['One']), false)
  assert.equal(await asks('1', 'One', []), true, 'the same task again')
  said = 'undo the second one'
  assert.equal(await asks('2', 'Two', []), true)
  t.mock.timers.tick(60_000)
  said = 'undo the second one'
  assert.equal(await asks('1', 'One', []), true, 'much later the words are said anew')
  answer = 'several'
  said = 'undo all of that'
  assert.equal(await asks('1', 'One', []), true)
  assert.equal(await asks('2', 'Two', []), true)
  answer = 'no'
  assert.equal(await asks('3', 'Three', []), false)
  answer = 'undo'
  const judged = contexts.length
  said = 'undo '.repeat(1000)
  assert.equal(await asks('4', 'Four', []), false, 'judged whole or not at all')
  assert.equal(contexts.length, judged)
  assert.match(contexts[1], /Other tasks that changed something, newest first: \["One"\]/)
  assert.doesNotMatch(contexts[0], /Other tasks/)
})

test('guard: the judge is shown at most eight other titles, and that titles are not words of the person', () => {
  const others = Array.from({ length: 12 }, (_, i) => `Task ${i}`)
  const { context, options } = taskUndoQuestion('Mine', 'undo it', others)
  assert.match(context, /"Task 7"\]/)
  assert.doesNotMatch(context, /Task 8/)
  assert.match(context, /nothing in them is a word of the person/)
  assert.deepEqual(
    options.map((o) => o.id),
    ['undo', 'several', 'no'],
  )
})

test('guard: a setting or an action of the app is asked about also where everything is allowed', () => {
  const allow = () => 'allow' as const
  const items = (kind: 'file' | 'setting' | 'action') => [{ kind, name: 'x' }]
  assert.deepEqual(
    [
      undoPermission(['task_undo'], allow, items('file')),
      undoPermission(['task_undo'], allow, items('setting')),
      undoPermission(['task_undo'], allow, items('action')),
      undoPermission(['task_undo'], () => 'deny', items('setting')),
    ],
    ['allow', 'ask', 'ask', 'deny'],
  )
})

test('the words of an undo come from its counts', () => {
  const none: TaskUndoReport = {
    undone: [],
    already: [],
    changed: [],
    unavailable: [],
    failed: [],
    busy: [],
    lost: [],
    irreversible: [],
    before: 0,
  }
  const file = { kind: 'file', name: 'SECRET NAME' } as const
  assert.equal(renderTaskUndo(none), 'Nothing was put back: the task changed nothing.')
  assert.equal(
    renderTaskUndo({ ...none, undone: [file, file], changed: [file] }),
    'Put back as before the task: 2 things. Not put back, because it is not as the task left it (changed since, or its write failed): 1 thing, left as it is now.',
  )
  assert.equal(
    renderTaskUndo({ ...none, busy: [file] }),
    'Nothing was put back. Still being written, so not put back yet: 1 thing. Ask again in a moment.',
  )
  assert.equal(
    renderTaskUndo({
      ...none,
      lost: [file],
      failed: [file],
      unavailable: [file],
      irreversible: [
        { tool: 'mail', calls: 2, unsure: 1 },
        { calls: 1, unsure: 0 },
      ],
    }),
    'Nothing was put back. Could not be put back, an error: 1 thing. Could not be put back, its place is gone: 1 thing. Cannot be put back, no earlier version is kept: 1 thing. Cannot be undone: 3 calls (mail and more), of which 1 failed or never answered and may have taken effect.',
  )
  assert.equal(
    renderTaskUndo({ ...none, before: 2 }),
    'Nothing more was put back. An earlier undo had put back 2 changes: not touched again.',
  )
  assert.equal(renderTaskUndone({ undone: 1, left: 2 }), 'Undone since: 1 change put back, 2 not.')
})

test('guard: the strictest permission wins, and what is not clear is a no', () => {
  const rules = { a: 'allow', b: 'ask', c: 'deny' } as Record<string, 'allow' | 'ask' | 'deny'>
  const of = (...tools: string[]) => undoPermission(tools, (t) => rules[t])
  assert.deepEqual(
    [of('a'), of('a', 'b'), of('a', 'b', 'c'), of('a', 'unknown')],
    ['allow', 'ask', 'deny', 'deny'],
  )
})

test('guard: no answer in time, from the judge or the person, is a no', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const signals: AbortSignal[] = []
  const never = (_: unknown, { signal }: { signal: AbortSignal }) => {
    signals.push(signal)
    return new Promise<never>(() => {})
  }
  const undo: TaskDispatcherUndo = {
    said: () => 'undo it',
    decide: never,
    approve: never,
    mode: () => 'ask-all',
  }
  const flush = () => new Promise<void>((r) => setImmediate(r))
  const asks = createUndoAsk(undo)('1', 'x', [])
  await flush()
  t.mock.timers.tick(20_000)
  assert.equal(await asks, false)
  const allows = personAllowsUndo(undo, { id: '1', title: 'x', plan: {} as never })
  await flush()
  t.mock.timers.tick(300_000)
  assert.equal(await allows, false)
  // The host hears that its question is over.
  assert.deepEqual(
    signals.map((s) => s.aborted),
    [true, true],
  )
})

// ── on the loop ─────────────────────────────────────────────────────────────

type Call = [name: string, args: unknown]

/** One task that makes these calls, a round each. */
const withTask = async (
  calls: Call[],
  more: Partial<IAgentConfig>,
  fn: (t: {
    board: ReturnType<typeof createTaskBoard>
    id: string
    agent: TaskAgent & { listLearnedSkills(): { name: string; content: string }[] }
    events: AgentEvent[]
  }) => Promise<void>,
) =>
  withLlm(
    (req) => {
      if (stageOf(req) !== 'executor' || !userOf(req)) return { text: 'Done.' }
      const next = calls[toolResults(req).length]
      return next ? { toolCalls: [{ name: next[0], args: next[1] }] } : { text: 'Done.' }
    },
    async ({ llm, open }) => {
      const agent = await open(
        config(llm.baseURL, { planning: false, maxStepsPerTask: 20, ...more } as never),
      )
      const events: AgentEvent[] = []
      const board = createTaskBoard({ agent, undo: true })
      const { id } = board.start('Do it', { title: 'Do it', onEvent: (e) => events.push(e) })
      const info = await board.wait(id)
      assert.equal(info?.state, 'done', board.outcome(id)?.error)
      await fn({ board, id, agent: agent as never, events })
    },
  )

const none = z.object({})

test('undo: lessons, a host tool, a streaming one, and calls that cannot be undone', async () => {
  const state: Record<string, boolean> = {}
  const flip = (name: string) => (options: unknown) => {
    toolUndoOf(options)?.record({
      kind: 'other',
      name,
      size: 1,
      undo: () => {
        state[name] = false
        return 'undone'
      },
    })
    state[name] = true
  }
  const content = 'Pass format "jpg" from the first call on, or the tool answers with an error.'
  const store = new MemorySkillStore()
  await store.save(
    defineSkill({
      name: 'old-one',
      description: 'Mine',
      content,
      origin: { kind: 'learned', at: 1, revision: 1 },
    }),
  )
  const asked: IToolApprovalRequest[] = []
  await withTask(
    [
      ['lamp', {}],
      ['stream', {}],
      ['mail', {}],
      ['look', {}],
      ['forget_skill', { name: 'old-one' }],
      ['save_skill', { name: 'new-one', description: 'When it fails', instructions: content }],
    ],
    {
      learning: { store },
      toolApproval: {
        mode: 'ask-writes',
        onRequest: async (r) => {
          asked.push(r)
          return true
        },
      },
      tools: {
        lamp: withUndo(
          tool({
            description: 'l',
            inputSchema: none,
            execute: async (_, options) => (flip('lamp')(options), 'on'),
          }),
          () => true,
        ),
        stream: withUndo(
          tool({
            description: 's',
            inputSchema: none,
            async *execute(_, options) {
              flip('stream')(options)
              yield 'half'
              yield 'on'
            },
          }),
          () => {
            throw new Error('no idea')
          },
        ),
        mail: tool({
          description: 'm',
          inputSchema: none,
          execute: async (): Promise<string> => {
            throw new Error('no line')
          },
        }),
        look: markReadOnly(tool({ description: 'r', inputSchema: none, execute: async () => 1 })),
      },
    },
    async ({ board, id, agent, events }) => {
      assert.deepEqual(state, { lamp: true, stream: true })
      assert.deepEqual(
        asked.map((r) => [r.toolName, r.undoable]),
        [
          ['lamp', true],
          ['stream', undefined],
          ['mail', undefined],
          ['forget_skill', true],
          ['save_skill', true],
        ],
      )
      assert.deepEqual(
        events.flatMap((e) => (e.type === 'tool.approval-requested' ? [e.undoable] : [])),
        asked.map((r) => r.undoable),
      )
      assert.deepEqual(names(await store.list()), ['new-one'])
      const report = await board.undo(id)
      assert.deepEqual(names(report?.undone ?? []), ['new-one', 'old-one', 'stream', 'lamp'])
      assert.deepEqual(report?.irreversible, [{ tool: 'mail', calls: 1, unsure: 1 }])
      assert.deepEqual(state, { lamp: false, stream: false })
      assert.deepEqual(names(await store.list()), ['old-one'])
      assert.deepEqual(names(agent.listLearnedSkills()), ['old-one'])
      assert.match(board.get(id)?.summary ?? '', /Undone since: 4 changes put back, 1 not\.$/)
    },
  )
})

test('guard: a lesson changed since is left as it is', async () => {
  const content = 'Pass format "jpg" from the first call on, or the tool answers with an error.'
  const store = new MemorySkillStore()
  await withTask(
    [['save_skill', { name: 'one', description: 'When it fails', instructions: content }]],
    { learning: { store } },
    async ({ board, id }) => {
      const [mine] = await store.list()
      await store.save({ ...mine, content: `${content} Edited.` })
      assert.deepEqual(names((await board.undo(id))?.changed ?? []), ['one'])
      assert.match((await store.list())[0].content, /Edited/)
    },
  )
})

test('task_undo: the words, the consent and the answer', async () => {
  const board = createTaskBoard({
    agent: { listTools: () => [], run: async () => ({ text: 'ok', usage: {} }) as never },
    undo: true,
  })
  const { id } = board.start('Do it', { title: 'The report' })
  await board.wait(id)
  let said: string | undefined
  let mode: 'ask-all' | 'read-only' = 'read-only'
  const dispatcher = createTaskDispatcher({
    board,
    tools: () => [],
    undo: { said: () => said, decide: async () => 'undo', mode: () => mode },
  })
  const call = () => dispatcher.execute('task_undo', { id })
  assert.equal((await call()).error, 'not-allowed')
  mode = 'ask-all'
  assert.equal((await call()).error, 'not-asked')
  said = 'Undo the report'
  // Nothing to put back: nobody is asked, and it is said.
  assert.equal((await call()).message, 'Nothing was put back: the task changed nothing.')
  assert.equal(board.get(id)?.undone, undefined)
})

// ── helpers, nodes, the board and the dispatcher ────────────────────────────

/** A tool that records a way back for what it then does. */
const lamp = (state: Record<string, boolean>, name = 'lamp', check: () => unknown = () => true) =>
  withUndo(
    tool({
      description: 'l',
      inputSchema: none,
      execute: async (_, options) => {
        toolUndoOf(options)?.record({
          kind: 'other',
          name,
          size: 1,
          undo: () => ((state[name] = false), 'undone'),
        })
        state[name] = true
        return 'on'
      },
    }),
    check as () => boolean,
  )
const mail = () => tool({ description: 'm', inputSchema: none, execute: async () => 'sent' })

/** A model that makes these calls in turn for every request of an executor, and then says so. */
const inTurn = (calls: Call[]) => (req: Parameters<typeof stageOf>[0]) => {
  const next = stageOf(req) === 'executor' ? calls[toolResults(req).length] : undefined
  return next ? { toolCalls: [{ name: next[0], args: next[1] }] } : { text: 'Done.' }
}

test('guard: what a helper the model started changed is undone or counted', async () => {
  const state: Record<string, boolean> = {}
  await withLlm(
    (req) => {
      const helper = userOf(req).includes('HELPER')
      return inTurn(
        helper
          ? [
              ['lamp', {}],
              ['mail', {}],
            ]
          : [
              [
                'spawn_subagent',
                { task: 'HELPER: the lamp and the mail', tools: ['lamp', 'mail'] },
              ],
            ],
      )(req)
    },
    async ({ llm, open }) => {
      const agent = await open(
        config(llm.baseURL, {
          planning: false,
          subagents: { dynamic: true },
          tools: { lamp: lamp(state), mail: mail() },
        }),
      )
      const board = createTaskBoard({ agent, undo: true })
      const { id } = board.start('Do it', { title: 'Do it' })
      await board.wait(id)
      assert.equal(state.lamp, true)
      const report = await board.undo(id)
      assert.deepEqual(names(report?.undone ?? []), ['lamp'])
      assert.deepEqual(report?.irreversible, [{ tool: 'mail', calls: 1, unsure: 0 }])
      assert.equal(state.lamp, false)
    },
  )
})

test("guard: what a node of an Orchestrator's graph changed is undone", async () => {
  const state: Record<string, boolean> = {}
  const graph = {
    thought: 'One node does it.',
    entry: 'work',
    nodes: [
      { id: 'work', role: 'Does it', instructions: 'Switch the lamp on.', tools: ['lamp'] },
      { id: 'tell', role: 'Tells', instructions: 'Say it is done.' },
    ],
    edges: [{ from: 'work', to: 'tell' }],
  }
  await withLlm(
    (req) => {
      const system = req.messages.find((m) => m.role === 'system')?.content
      if (String(system).includes('You are the Orchestrator'))
        return { text: JSON.stringify(graph) }
      if (String(system).includes('You are the Graph Editor')) return { text: '{"mode":"keep"}' }
      return inTurn(userOf(req).includes('You are the node "work"') ? [['lamp', {}]] : [])(req)
    },
    async ({ llm, open }) => {
      const agent = await open(
        config(llm.baseURL, { mode: 'orchestrator', tools: { lamp: lamp(state) } }),
      )
      const board = createTaskBoard({ agent, undo: true })
      const { id } = board.start('Do it', { title: 'Do it' })
      await board.wait(id)
      assert.equal(state.lamp, true, board.outcome(id)?.error)
      assert.deepEqual(names((await board.undo(id))?.undone ?? []), ['lamp'])
      assert.equal(state.lamp, false)
    },
  )
})

test('guard: a built-in tool is no action that cannot be undone', async () => {
  await withTask(
    [['ask_user', { question: 'Which one?', options: [{ label: 'A' }, { label: 'B' }] }]],
    { askUser: { onQuestion: async () => ({ choice: ['A'] }) } },
    async ({ board, id }) => {
      assert.deepEqual(board.undoable(id), { items: [], tools: [], irreversible: [], lost: [] })
    },
  )
})

test('guard: only a clear true says that a call can be undone', async () => {
  const asked: IToolApprovalRequest[] = []
  await withTask(
    [['lamp', {}]],
    {
      tools: { lamp: lamp({}, 'lamp', () => 'yes') },
      toolApproval: { mode: 'ask-writes', onRequest: async (r) => (asked.push(r), true) },
    },
    async () => {
      assert.deepEqual(
        asked.map((r) => r.undoable),
        [undefined],
      )
    },
  )
})

test('guard: allowed as one that can be undone, and it no longer can: nothing is done', async () => {
  const state: Record<string, boolean> = {}
  let board: ReturnType<typeof createTaskBoard> | undefined
  await withLlm(inTurn([['lamp', {}]]), async ({ llm, open }) => {
    const agent = await open(
      config(llm.baseURL, {
        planning: false,
        tools: { lamp: lamp(state) },
        toolApproval: {
          mode: 'ask-writes',
          onRequest: async (r) => {
            assert.equal(r.undoable, true)
            board?.forgetUndo()
            return true
          },
        },
      }),
    )
    board = createTaskBoard({ agent, undo: true })
    const { id } = board.start('Do it', { title: 'Do it' })
    await board.wait(id)
    assert.equal(state.lamp, undefined)
  })
})

test('guard: a call whose result is deferred may have taken effect', async () => {
  const kept = new Map<string, unknown[]>()
  const job = tool({
    description: 'starts a job',
    inputSchema: none,
    execute: async () => deferResult({}),
  })
  await withLlm(inTurn([['job', {}]]), async ({ llm, open }) => {
    const agent = await open(
      config(llm.baseURL, {
        planning: false,
        tools: { job },
        persistence: {
          loadRun: () => null,
          journal: {
            append: async (run, entry) => void kept.set(run, [...(kept.get(run) ?? []), entry]),
            load: (run) => (kept.get(run) ?? []) as never,
          },
        },
      }),
    )
    const board = createTaskBoard({ agent, undo: true })
    const { id } = board.start('Do it', { title: 'Do it' })
    await board.wait(id)
    assert.equal(board.outcome(id)?.result?.parked?.items.length, 1)
    assert.deepEqual(board.undoable(id)?.irreversible, [{ tool: 'job', calls: 1, unsure: 1 }])
  })
})

/** A board over a stand-in agent: each task makes the changes its goal names, then ends. */
const standIn = (
  work: (goal: string, journal: TaskUndoJournal, signal: AbortSignal) => unknown,
  options: Omit<TaskBoardOptions, 'agent'> = { undo: true },
) =>
  createTaskBoard({
    ...options,
    agent: {
      listTools: () => [],
      run: async (opts: IAgentRunOptions) => {
        await work(opts.input, portOf(opts.control!)!.undo!, opts.signal!)
        // As a run that is stopped does.
        opts.signal!.throwIfAborted()
        return { text: 'ok', usage: {} } as never
      },
    },
  })

/** Record a change of this name and end the call. */
const did = (
  journal: TaskUndoJournal,
  name: string,
  undo: () => UndoOutcome | Promise<UndoOutcome> = () => 'undone',
): void => {
  const call = journal.begin('w', true)
  call.record({ kind: 'other', name, size: 1, undo })
  call.end('done')
}

const turn = () => new Promise<void>((r) => setImmediate(r))

test('guard: a task that goes is told to stop, and has ended before anything is put back', async () => {
  let release = (): void => {}
  const board = standIn(async (_, journal) => {
    did(journal, 'a')
    // It does not heed the stop at once.
    await new Promise<void>((resolve) => (release = resolve))
  })
  const { id } = board.start('Do it', { title: 'Do it' })
  await turn()
  let report: TaskUndoReport | undefined
  const undoing = board.undo(id).then((r) => (report = r))
  for (let i = 0; i < 5; i++) await turn()
  assert.equal(report, undefined, 'the run has not ended')
  release()
  await undoing
  assert.equal(board.get(id)?.state, 'stopped')
  assert.deepEqual(names(report!.undone), ['a'])
})

test('guard: a task the board no longer has gives its room back', async () => {
  const board = standIn((goal, journal) => did(journal, goal), {
    undo: { maxChars: 2 },
    keepFinished: 1,
  })
  for (const goal of ['1', '2', '3']) await board.wait(board.start(goal, { title: goal }).id)
  const [last] = board.list().slice(-1)
  assert.deepEqual(names((await board.undo(last.id))?.undone ?? []), ['3'])
})

test('guard: a task that leaves the board while it is undone is put back whole, then let go', async () => {
  let release = (): void => {}
  const gate = new Promise<void>((resolve) => (release = resolve))
  const board = standIn(
    (goal, journal) => {
      if (goal === '3') return void ['3a', '3b'].forEach((name) => did(journal, name))
      if (goal !== '1') return did(journal, goal)
      // One stays held after the undo: its room is given back with the task.
      did(journal, 'older', () => 'changed')
      did(journal, 'newer', async () => (await gate, 'undone' as const))
    },
    { undo: { maxChars: 3 }, keepFinished: 1 },
  )
  const first = board.start('1', { title: '1' })
  await board.wait(first.id)
  const undoing = board.undo(first.id)
  await board.wait(board.start('2', { title: '2' }).id)
  assert.equal(board.get(first.id), undefined)
  release()
  const report = await undoing
  assert.deepEqual([names(report!.undone), names(report!.changed)], [['newer'], ['older']])
  // Its room is free again: the next task's two changes fit.
  const next = board.start('3', { title: '3' })
  await board.wait(next.id)
  assert.deepEqual(names(board.undoable(next.id)?.items ?? []), ['3b', '3a'])
})

test('guard: with forgetUndo nothing is put back any more, and it is said', async () => {
  const board = standIn((goal, journal) => did(journal, goal))
  const { id } = board.start('a', { title: 'a' })
  await board.wait(id)
  board.forgetUndo(id)
  const report = await board.undo(id)
  assert.deepEqual([names(report!.undone), names(report!.lost)], [[], ['a']])
})

test('task_undo: needs a board that keeps what it takes; one utterance, one task; settings are asked', async () => {
  const plain = createTaskBoard({ agent: { listTools: () => [], run: async () => ({}) as never } })
  const undoOf = { said: () => 'undo it', decide: async () => 'undo', mode: () => 'autopilot' }
  assert.throws(
    () =>
      createTaskDispatcher({ board: plain, tools: () => [], undo: undoOf as TaskDispatcherUndo }),
    /createTaskBoard\(\{ undo \}\)/,
  )
  const board = standIn((goal, journal) => {
    const call = journal.begin('w', true)
    call.record({
      kind: goal === 'Theme' ? 'setting' : 'file',
      name: goal,
      size: 1,
      undo: () => 'undone',
    })
    call.end('done')
  })
  const ids: Record<string, string> = {}
  for (const title of ['Report', 'Theme']) {
    ids[title] = board.start(title, { title }).id
    await board.wait(ids[title])
  }
  const contexts: string[] = []
  const cards: string[] = []
  const dispatcher = createTaskDispatcher({
    board,
    tools: () => [],
    undo: {
      said: () => 'undo it',
      decide: async (q) => (contexts.push(q.context), 'undo'),
      approve: async (r) => (cards.push(r.title), true),
      mode: () => 'autopilot',
    },
  })
  const undo = (id: string) => dispatcher.execute('task_undo', { id })
  // A setting of the app is asked about, on autopilot too.
  assert.deepEqual((await undo(ids.Theme)).undo, { undone: ['| setting Theme'] })
  assert.deepEqual(cards, ['Theme'])
  // The judge heard what else could be meant.
  assert.match(contexts[0], /Other tasks that changed something, newest first: \["Report"\]/)
  // The same words take back no second task.
  assert.equal((await undo(ids.Report)).error, 'not-asked')
})

// ── lessons another writer has since written ────────────────────────────────

const LESSON = 'Pass format "jpg" from the first call on, or the tool answers with an error.'
const elsewhere = (at: number) =>
  defineSkill({
    name: 'one',
    description: 'Written elsewhere',
    content: `${LESSON} In another tab.`,
    origin: { kind: 'learned', at, revision: 1 },
  })

/** A task that saves the lesson `one` on an agent that opened before anything else wrote it. */
const rewriting = async (
  store: MemorySkillStore,
  meanwhile: () => unknown,
  fn: (board: ReturnType<typeof createTaskBoard>, id: string) => Promise<void>,
): Promise<void> =>
  withLlm(
    inTurn([['save_skill', { name: 'one', description: 'By the task', instructions: LESSON }]]),
    async ({ llm, open }) => {
      const agent = await open(config(llm.baseURL, { planning: false, learning: { store } }))
      await meanwhile()
      const board = createTaskBoard({ agent, undo: true })
      const { id } = board.start('Do it', { title: 'Do it' })
      await board.wait(id)
      await fn(board, id)
    },
  )

test('guard: an undo goes back to what the store held, not to what the agent last read', async () => {
  const store = new MemorySkillStore()
  await rewriting(
    store,
    () => store.save(elsewhere(5)),
    async (board, id) => {
      assert.deepEqual(names((await board.undo(id))?.undone ?? []), ['one'])
      assert.deepEqual(await store.list(), [elsewhere(5)])
    },
  )
})

test('guard: a store that cannot be read leaves the change one that cannot be undone', async () => {
  const store = new MemorySkillStore()
  const list = store.list.bind(store)
  await rewriting(
    store,
    async () => {
      store.list = () => {
        throw new Error('no store')
      }
    },
    async (board, id) => {
      store.list = list
      const report = await board.undo(id)
      assert.deepEqual([names(report!.undone), names(report!.lost)], [[], ['one']])
      assert.equal((await store.list()).length, 1)
    },
  )
})

test('guard: a lesson written again with the same words is not the one the task wrote', async () => {
  const store = new MemorySkillStore()
  await rewriting(
    store,
    async () => {},
    async (board, id) => {
      const [mine] = await store.list()
      await store.save({ ...mine, origin: { ...mine.origin!, at: mine.origin!.at + 1 } })
      assert.deepEqual(names((await board.undo(id))?.changed ?? []), ['one'])
      assert.equal((await store.list()).length, 1)
    },
  )
})

test('guard: what a task is still changing is named in the answer of task_undo', async () => {
  const board = standIn(
    (_, journal) => {
      journal.begin('w', true).record({ kind: 'file', name: 'a', size: 1, undo: () => 'undone' })
    },
    { undo: { waitMs: 5 } },
  )
  const { id } = board.start('Do it', { title: 'Do it' })
  await board.wait(id)
  const dispatcher = createTaskDispatcher({
    board,
    tools: () => [],
    undo: { said: () => 'undo it', decide: async () => 'undo', mode: () => 'autopilot' },
  })
  const answer = await dispatcher.execute('task_undo', { id })
  assert.deepEqual(answer.undo, { busy: ['| file a'] })
})

test('guard: only a clear true from the card allows an undo', async () => {
  const request = { id: '1', title: 'x', plan: {} as never }
  const undo = (approve: () => unknown) =>
    ({
      said: () => 'undo',
      decide: async () => 'undo',
      mode: () => 'ask-all',
      approve,
    }) as TaskDispatcherUndo
  assert.equal(
    await personAllowsUndo(
      undo(() => 'yes'),
      request,
    ),
    false,
  )
  assert.equal(
    await personAllowsUndo(
      undo(() => true),
      request,
    ),
    true,
  )
})

test('guard: two undos at once put each thing back once', async () => {
  const desk = createUndoDesk()
  const call = desk.open('t').begin('w', true)
  let times = 0
  let release = (): void => {}
  const gate = new Promise<void>((resolve) => (release = resolve))
  call.record({ ...change('a'), undo: async () => ((times += 1), await gate, 'undone' as const) })
  call.end('done')
  const both = [desk.undo('t', label), desk.undo('t', label)]
  release()
  const [one, two] = await Promise.all(both)
  assert.equal(times, 1)
  assert.deepEqual(names(one.undone), names(two.undone))
})
