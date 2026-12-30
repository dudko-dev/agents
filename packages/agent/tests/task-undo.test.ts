import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { tool } from 'ai'
import { z } from 'zod'
import {
  createTaskBoard,
  createTaskDispatcher,
  defineSkill,
  markReadOnly,
  MemorySkillStore,
  toolUndoOf,
  withUndo,
  type AgentEvent,
  type IAgentConfig,
  type IToolApprovalRequest,
  type TaskAgent,
} from '../src/index.ts'
import {
  createUndoDesk,
  personAllowsUndo,
  personAsksUndo,
  renderTaskUndo,
  renderTaskUndone,
  undoPermission,
  type TaskDispatcherUndo,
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

test('the words of an undo come from its counts', () => {
  const none: TaskUndoReport = {
    undone: [],
    already: [],
    changed: [],
    unavailable: [],
    failed: [],
    lost: [],
    irreversible: [],
    before: 0,
  }
  const file = { kind: 'file', name: 'SECRET NAME' } as const
  assert.equal(renderTaskUndo(none), 'Nothing was put back: the task changed nothing.')
  assert.equal(
    renderTaskUndo({ ...none, undone: [file, file], changed: [file] }),
    'Put back as before the task: 2 things. Not put back, because it was changed since: 1 thing, left as it is now.',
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
  const asks = personAsksUndo(undo, 'x')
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
