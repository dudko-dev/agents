import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { tool } from 'ai'
import { z } from 'zod'
import {
  createTaskBoard,
  createTaskDispatcher,
  deferResult,
  defineSkill,
  DirSkillStore,
  markReadOnly,
  MemorySkillStore,
  type ISkillStore,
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
  createTurns,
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
  type UndoableChange,
  type UndoOutcome,
  type UndoWorkspace,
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

/** The person's words of one turn. */
const says =
  (words: string, turn: string | number = 1) =>
  () => ({ words, turn })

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

test('guard: a way back that does not return is busy, and is not started a second time', async () => {
  const desk = createUndoDesk({ waitMs: 30 })
  const call = desk.open('t').begin('w', true)
  const done: string[] = []
  let started = 0
  let end!: (how: UndoOutcome) => void
  call.record(change('a', 1, 'undone', done))
  call.record(change('b', 1, 'undone', done))
  call.record({
    kind: 'action',
    name: 'slow',
    size: 1,
    undo: () => {
      started += 1
      return new Promise<UndoOutcome>((resolve) => (end = resolve))
    },
  })
  call.end('done')
  const first = await desk.undo('t', label)
  assert.deepEqual([names(first.busy), names(first.undone)], [['slow'], ['b', 'a']])
  assert.match(renderTaskUndo(first), /not put back yet: 1 thing\. Ask again/)
  const second = await desk.undo('t', label)
  assert.deepEqual([names(second.busy), started], [['slow'], 1])
  end('undone')
  const third = await desk.undo('t', label)
  assert.deepEqual([names(third.undone), names(third.busy), started], [['slow'], [], 1])
})

test('guard: a way back that failed late is started anew by the next undo', async () => {
  const desk = createUndoDesk({ waitMs: 30 })
  const call = desk.open('t').begin('w', true)
  let started = 0
  let fail!: (err: Error) => void
  call.record({
    kind: 'action',
    name: 'slow',
    size: 1,
    undo: () => {
      started += 1
      if (started > 1) return 'undone'
      return new Promise<UndoOutcome>((_resolve, reject) => (fail = reject))
    },
  })
  call.end('done')
  assert.deepEqual(names((await desk.undo('t', label)).busy), ['slow'])
  fail(new Error('the app is gone'))
  await new Promise((resolve) => setImmediate(resolve))
  const again = await desk.undo('t', label)
  assert.deepEqual([names(again.undone), started], [['slow'], 2])
})

test('guard: a change that left its turn is never made, and holds nobody up', async () => {
  const turns = createTurns()
  const ran: string[] = []
  const log = (what: string) => async () => void ran.push(what)
  let release = (): void => {}
  // A change of a run without undo, which has not ended.
  void turns('k', () => new Promise<void>((resolve) => (release = resolve)), false)
  const stop = new AbortController()
  const late = turns('k', log('late'), true, stop.signal)
  stop.abort(new Error('no longer waited for'))
  await assert.rejects(late, /no longer waited for/)
  // It waits for nothing the one before it would not have made it wait for.
  await turns('k', log('next'), false)
  assert.deepEqual(ran, ['next'])
  release()
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.deepEqual(ran, ['next'])
})

/** `promise`, or `'waited'` where it has not settled soon. */
const soon = (promise: Promise<unknown>) =>
  Promise.race([promise, new Promise((resolve) => setTimeout(resolve, 200, 'waited'))])

test('guard: one that gave up its turn is waited behind by nobody', async () => {
  const turns = createTurns()
  const ran: string[] = []
  const log = (what: string) => async () => void ran.push(what)
  // A write of a run without undo, which does not end.
  void turns('k', () => new Promise<void>(() => {}), false)
  const stop = new AbortController()
  const undo = turns('k', log('undo'), true, stop.signal)
  // Made while the undo waits: behind it, and behind nothing else.
  const during = turns('k', log('during'), false)
  stop.abort(new Error('no longer waited for'))
  await assert.rejects(undo, /no longer waited for/)
  assert.notEqual(await soon(during), 'waited')
  assert.notEqual(await soon(turns('k', log('after'), false)), 'waited')
  assert.deepEqual(ran, ['during', 'after'])
})

test('guard: a stop that reaches two waiting changes makes neither', async () => {
  // Behind a change that goes: two kept ones, or two that nobody records behind a kept one.
  for (const [going, waiting] of [
    [false, true],
    [true, false],
  ]) {
    const turns = createTurns()
    const ran: string[] = []
    const log = (what: string) => async () => void ran.push(what)
    void turns('k', () => new Promise<void>(() => {}), going)
    const stop = new AbortController()
    const first = turns('k', log('first'), waiting, stop.signal)
    const second = turns('k', log('second'), waiting, stop.signal)
    stop.abort(new Error('stopped'))
    await assert.rejects(first, /stopped/)
    await assert.rejects(second, /stopped/)
    assert.deepEqual(ran, [])
  }
})

test('guard: one that is already stopped does not wait for its turn', async () => {
  const turns = createTurns()
  void turns('k', () => new Promise<void>(() => {}), true)
  const stop = new AbortController()
  stop.abort(new Error('stopped'))
  await assert.rejects(soon(turns('k', async () => {}, true, stop.signal)), /stopped/)
})

test('turns: kept changes go in their order, and only one with its turn is waited behind', async () => {
  const turns = createTurns()
  const ran: string[] = []
  const ends: (() => void)[] = []
  const held = (what: string) => () =>
    new Promise<void>((resolve) => {
      ran.push(what)
      ends.push(resolve)
    })
  const step = async (index: number) => {
    ends[index]()
    await new Promise((resolve) => setImmediate(resolve))
  }
  const all = [
    turns('k', held('a'), false),
    turns('k', held('first'), true),
    turns('k', held('b'), false),
    turns('k', held('second'), true),
  ]
  // Nobody is held behind a kept one that is only waiting.
  assert.deepEqual(ran, ['a', 'b'])
  await step(0)
  assert.deepEqual(ran, ['a', 'b'])
  await step(1)
  assert.deepEqual(ran, ['a', 'b', 'first'])
  all.push(turns('k', held('c'), false))
  assert.deepEqual(ran, ['a', 'b', 'first'])
  // The one still waiting came before `c`, which goes ahead of it all the same.
  await step(2)
  assert.deepEqual(ran, ['a', 'b', 'first', 'c'])
  await step(3)
  assert.deepEqual(ran, ['a', 'b', 'first', 'c', 'second'])
  ends[4]()
  await Promise.all(all)
})

// ── no earlier step while a newer one is still to go ────────────────────────

/** Two steps of one file: by one identity, or by two that are told as one. */
const TWO_STEPS: [how: string, older: string, newer: string][] = [
  ['one identity', 'n', 'n'],
  ['two identities told as one', 'one', 'two'],
]
const stepOf = (key: string, undo: UndoableChange['undo'], under?: string): UndoableChange => ({
  kind: 'file',
  name: 'n',
  key,
  workspace: {},
  size: 1,
  ...(under ? { under } : {}),
  undo,
})

for (const [how, older, newer] of TWO_STEPS) {
  test(`guard: ${how}: a step that looks as before is not final while a newer one is late`, async () => {
    const desk = createUndoDesk({ waitMs: 30 })
    const call = desk.open('t').begin('w', true)
    // The newer one takes long; the older is what its outcome leaves.
    let there = 'v0'
    let end!: () => void
    call.record(
      stepOf(older, () => {
        if (there === 'v0') return 'already'
        there = 'v0'
        return 'undone'
      }),
    )
    call.record(
      stepOf(newer, () => {
        return new Promise<UndoOutcome>((resolve) => {
          end = () => ((there = 'v1'), resolve('undone'))
        })
      }),
    )
    call.end('done')
    const first = await desk.undo('t', label)
    assert.deepEqual([names(first.busy), first.already, first.undone], [['n'], [], []])
    end()
    await new Promise((resolve) => setImmediate(resolve))
    const second = await desk.undo('t', label)
    assert.deepEqual([there, [...new Set(names(second.undone))]], ['v0', ['n']])
  })

  test(`guard: ${how}: a step that looks as before is not final while a newer one failed`, async () => {
    const desk = createUndoDesk()
    const call = desk.open('t').begin('w', true)
    // The newer one does not go through the first time; the older is what its outcome leaves.
    let newerRuns = 0
    let there = 'v0'
    call.record(
      stepOf(older, () => {
        if (there === 'v0') return 'already'
        there = 'v0'
        return 'undone'
      }),
    )
    call.record(
      stepOf(newer, () => {
        newerRuns += 1
        if (newerRuns === 1) throw new Error('the disk is full')
        there = 'v1'
        return 'undone'
      }),
    )
    call.end('done')
    const first = await desk.undo('t', label)
    assert.deepEqual([names(first.failed), first.already, first.undone], [['n'], [], []])
    const second = await desk.undo('t', label)
    assert.deepEqual([there, [...new Set(names(second.undone))]], ['v0', ['n']])
  })
}

test('guard: while a newer way back is late, no earlier step of the thing is made', async () => {
  const desk = createUndoDesk({ waitMs: 30 })
  const call = desk.open('t').begin('w', true)
  let made = 0
  let end!: (how: UndoOutcome) => void
  call.record(stepOf('n', () => ((made += 1), 'undone')))
  call.record(stepOf('n', () => new Promise<UndoOutcome>((resolve) => (end = resolve))))
  call.end('done')
  const first = await desk.undo('t', label)
  assert.deepEqual([names(first.busy), first.undone, made], [['n'], [], 0])
  end('undone')
  await new Promise((resolve) => setImmediate(resolve))
  await desk.undo('t', label)
  assert.equal(made, 1)
})

test('guard: a step that looks as before is not final while a newer one is refused', async () => {
  const desk = createUndoDesk()
  const call = desk.open('t').begin('w', true)
  let there = 'v0'
  call.record(
    stepOf('one', () => {
      if (there === 'v0') return 'already'
      there = 'v0'
      return 'undone'
    }),
  )
  call.record(stepOf('two', () => ((there = 'v1'), 'undone'), 'deleting'))
  call.end('done')
  const denies = (tool: string) => tool === 'deleting'
  const first = await desk.undo('t', label, undefined, denies)
  assert.deepEqual([names(first.denied), first.already], [['n'], []])
  const second = await desk.undo('t', label)
  assert.deepEqual([there, [...new Set(names(second.undone))]], ['v0', ['n']])
})

test('guard: a step that looks as before is not final while another is still being written', async () => {
  const desk = createUndoDesk({ waitMs: 1 })
  const journal = desk.open('t')
  let judged = 0
  const ended = journal.begin('w', true)
  ended.record(stepOf('one', () => ((judged += 1), 'already')))
  ended.end('done')
  const going = journal.begin('w', true)
  going.record(stepOf('two', () => 'undone'))
  const first = await desk.undo('t', label)
  assert.deepEqual([names(first.busy), first.already, judged], [['n'], [], 1])
  going.end('done')
  await desk.undo('t', label)
  assert.equal(judged, 2)
})

test('guard: a thing put back only in part is said to be, never called untouched', async () => {
  const desk = createUndoDesk()
  const call = desk.open('t').begin('w', true)
  call.record(change('a', 1, 'changed'))
  call.record(change('a', 1, 'undone'))
  call.record(change('b', 1, 'changed'))
  call.record(change('b', 1, 'already'))
  call.end('done')
  const report = await desk.undo('t', label)
  assert.deepEqual(
    [names(report.undone), names(report.partly), names(report.changed)],
    [[], ['a'], ['b']],
  )
  const words = renderTaskUndo(report)
  assert.doesNotMatch(words, /Nothing was put back/)
  assert.match(words, /Put back only in part, so not as it was before the task .*: 1 thing\./)
})

test('guard: a thing with a version that is not kept is not taken back to another one', async () => {
  const desk = createUndoDesk({ maxTaskChars: 10 })
  const done: string[] = []
  const step = (name: string, size: number, step: string): UndoableChange => ({
    kind: 'file',
    name,
    size,
    undo: () => (done.push(step), 'undone'),
  })
  const call = desk.open('t').begin('w', true)
  call.record(step('first lost', 100, 'x1'))
  call.record(step('first lost', 1, 'x2'))
  call.record(step('later lost', 1, 'y1'))
  call.record(step('later lost', 100, 'y2'))
  call.record(step('kept', 1, 'z'))
  call.end('done')
  const report = await desk.undo('t', label)
  assert.deepEqual(done, ['z'])
  assert.deepEqual(
    [names(report.undone), names(report.partly), names(report.lost)],
    [['kept'], [], ['first lost', 'later lost']],
  )
})

test('guard: a thing lost past the ones named is not touched either', async () => {
  const desk = createUndoDesk({ maxTaskChars: 10 })
  const done: string[] = []
  const call = desk.open('t').begin('w', true)
  for (let i = 0; i < 201; i++) call.record(change(`f${i}`, 100))
  call.record({ kind: 'file', name: 'f200', size: 1, undo: () => (done.push('f200'), 'undone') })
  call.end('done')
  await desk.undo('t', label)
  assert.deepEqual(done, [])
})

test('guard: what was written after the plan was read is left, with the older versions of it', async () => {
  const desk = createUndoDesk()
  const journal = desk.open('t')
  const done: string[] = []
  const step = (name: string, step: string): UndoableChange => ({
    kind: 'file',
    name,
    size: 1,
    undo: () => (done.push(step), 'undone'),
  })
  const call = journal.begin('w', true)
  call.record(step('a', 'a1'))
  call.record(step('b', 'b1'))
  const plan = desk.plan('t', label)
  call.record(step('a', 'a2'))
  call.record(step('late', 'late'))
  call.end('done')
  const report = await desk.undo('t', label, plan.upTo)
  assert.deepEqual(done, ['b1'])
  assert.deepEqual([names(report.undone), names(report.busy)], [['b'], ['a', 'late']])
  // Another undo, asked about what there is by then, takes the rest back.
  await desk.undo('t', label, desk.plan('t', label).upTo)
  assert.deepEqual(done, ['b1', 'late', 'a2', 'a1'])
})

test('guard: what was as before already is not counted as put back', async () => {
  const desk = createUndoDesk()
  const call = desk.open('t').begin('w', true)
  call.record(change('a', 1, 'already'))
  call.end('done')
  assert.deepEqual(names((await desk.undo('t', label)).already), ['a'])
  assert.equal(desk.undoneOf('t'), undefined)
  const again = await desk.undo('t', label)
  assert.equal(again.before, 0)
  assert.equal(renderTaskUndo(again), 'Nothing was put back: there is nothing to put back.')
})

/** A thing the journal holds nothing of. */
const ANOTHER = { kind: 'other', name: 'another' } as const

test('guard: once an undo began the task records and begins nothing more', async () => {
  const desk = createUndoDesk()
  const journal = desk.open('t')
  const call = journal.begin('w', true)
  const undoing = desk.undo('t', label)
  assert.throws(() => call.record(change('late')), /can change nothing more/)
  assert.throws(() => journal.begin('w', true), /can change nothing more/)
  assert.equal(journal.fits(1, ANOTHER), false)
  call.end('done')
  await undoing
  assert.throws(() => journal.begin('mail', false), /can change nothing more/)
})

test('guard: the size of a task, of all tasks and the number of changes are bounded; what does not fit is named', async () => {
  const desk = createUndoDesk({ maxTaskChars: 10, maxChars: 15, maxChanges: 2 })
  const one = desk.open('1')
  const first = one.begin('w', true)
  assert.equal(one.fits(11, ANOTHER), false)
  first.record(change('a', 8))
  assert.equal(one.fits(3, ANOTHER), false)
  first.record(change('too large', 3))
  assert.equal(one.fits(2, ANOTHER), true)
  const two = desk.open('2')
  assert.equal(two.fits(8, ANOTHER), false)
  assert.equal(two.fits(7, ANOTHER), true)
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
  assert.equal(two.fits(10, ANOTHER), true)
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
  assert.equal(journal.fits(1, ANOTHER), false)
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
  // Nothing was put back: the task is not called undone.
  assert.equal(desk.undoneOf('t'), undefined)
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
  // The one that was on its way is told of as put back, not as lost.
  assert.deepEqual(
    [names(report.failed), names(report.undone), names(report.partly), names(report.lost)],
    [[], ['b'], [], ['a']],
  )
})

test('guard: an undo needs the consent of the tool a change was made under, too', () => {
  const desk = createUndoDesk()
  const call = desk.open('t').begin('run_js', true)
  call.record({ ...change('a'), under: 'fs_write' })
  assert.deepEqual(desk.plan('t', label).tools, ['run_js', 'fs_write'])
})

test('guard: the words of one turn take back one task, unless they ask for several', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  let said = 'undo it'
  let turn: string | number = 1
  let answer = 'undo'
  const contexts: string[] = []
  const asks = createUndoAsk({
    said: () => ({ words: said, turn }),
    decide: async (q) => (contexts.push(q.context), answer),
    mode: () => 'autopilot',
  })
  assert.equal(await asks('1', 'One', []), true)
  assert.equal(await asks('2', 'Two', ['One']), false)
  // However long after, and whatever more was said: still the same turn.
  t.mock.timers.tick(3_600_000)
  said = 'undo it, please'
  assert.equal(await asks('2', 'Two', []), false)
  // The task these words undid stays in front of the judge.
  assert.match(contexts.at(-1)!, /Other tasks that changed something, newest first: \["One"\]/)
  assert.equal(await asks('1', 'One', []), true, 'the same task again')
  turn = 2
  said = 'undo it'
  assert.equal(await asks('2', 'Two', []), true, 'a new turn')
  assert.doesNotMatch(contexts.at(-1)!, /Other tasks/)
  turn = 'three'
  answer = 'no'
  assert.equal(await asks('3', 'Three', []), false)
  answer = 'undo'
  assert.equal(await asks('4', 'Four', []), true, 'a no spends nothing')
  turn = 5
  answer = 'several'
  assert.equal(await asks('1', 'One', []), true)
  assert.equal(await asks('2', 'Two', []), true)
  answer = 'undo'
  assert.equal(await asks('3', 'Three', []), false)
  // Two calls of one turn at once: one of them.
  turn = 6
  const both = await Promise.all([asks('1', 'One', []), asks('2', 'Two', [])])
  assert.deepEqual(both, [true, false])
  turn = 7
  const judged = contexts.length
  said = '   '
  assert.equal(await asks('4', 'Four', []), false, 'no words')
  said = 'undo '.repeat(1000)
  assert.equal(await asks('4', 'Four', []), false, 'judged whole or not at all')
  for (const unnamed of [{ words: 'undo it' }, 'undo it']) {
    const none = createUndoAsk({
      said: () => unnamed as never,
      decide: async (q) => (contexts.push(q.context), 'undo'),
      mode: () => 'autopilot',
    })
    assert.equal(await none('4', 'Four', []), false, 'words without a turn')
  }
  assert.equal(contexts.length, judged)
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
    partly: [],
    changed: [],
    unavailable: [],
    failed: [],
    busy: [],
    denied: [],
    lost: [],
    irreversible: [],
    before: 0,
  }
  const file = { kind: 'file', name: 'SECRET NAME' } as const
  assert.equal(renderTaskUndo(none), 'Nothing was put back: there is nothing to put back.')
  assert.equal(
    renderTaskUndo({ ...none, undone: [file, file], changed: [file] }),
    'Put back as before the task: 2 things. Not put back, because it is not as the task left it (changed since, or its write failed): 1 thing, left as it is now.',
  )
  assert.equal(
    renderTaskUndo({ ...none, busy: [file] }),
    'Nothing was put back. Still being written, or written just now, so not put back yet: 1 thing. Ask again in a moment.',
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
    'Nothing was put back. Could not be put back, an error: 1 thing. Could not be put back, its place is gone or takes the earlier value no longer: 1 thing. Cannot be put back, no earlier version is kept: 1 thing. Cannot be undone: 3 calls (mail and more), of which 1 failed or never answered and may have taken effect.',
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
    said: says('undo it'),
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
    agent: TaskAgent & {
      listLearnedSkills(): { name: string; content: string }[]
      forgetSkill(name: string): Promise<boolean>
    }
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
    undo: {
      said: () => (said === undefined ? undefined : { words: said, turn: 1 }),
      decide: async () => 'undo',
      mode: () => mode,
    },
  })
  const call = () => dispatcher.execute('task_undo', { id })
  assert.equal((await call()).error, 'not-allowed')
  mode = 'ask-all'
  assert.equal((await call()).error, 'not-asked')
  said = 'Undo the report'
  // Nothing to put back: nobody is asked, and it is said.
  assert.equal((await call()).message, 'Nothing was put back: there is nothing to put back.')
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
      assert.deepEqual(board.undoable(id), {
        items: [],
        partly: [],
        tools: [],
        irreversible: [],
        lost: [],
        denied: [],
        upTo: 0,
      })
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
  const undoOf = { said: says('undo it'), decide: async () => 'undo', mode: () => 'autopilot' }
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
      said: says('undo it'),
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

test('guard: the judge is told of every other task that changed something, undoable or not', async () => {
  const board = standIn((goal, journal) => {
    if (goal === 'Report') return did(journal, 'a')
    // One changed nothing; one changed what cannot be put back.
    if (goal === 'Mail') journal.begin('mail', false).end('done')
  })
  const ids: Record<string, string> = {}
  for (const title of ['Look', 'Mail', 'Report']) {
    ids[title] = board.start(title, { title }).id
    await board.wait(ids[title])
  }
  const contexts: string[] = []
  const dispatcher = createTaskDispatcher({
    board,
    tools: () => [],
    undo: {
      said: says('undo it'),
      decide: async (q) => (contexts.push(q.context), 'undo'),
      mode: () => 'autopilot',
    },
  })
  await dispatcher.execute('task_undo', { id: ids.Report })
  assert.match(contexts[0], /newest first: \["Mail"\]\n/)
})

test('guard: a thing that goes back only in part is asked about like any other', async () => {
  const done: string[] = []
  const board = standIn((_, journal) => {
    const call = journal.begin('write', true)
    call.record({ ...change('x', 1, 'undone', done), inverse: 'delete' })
    call.record(change('x', 1, 'undone', done))
    call.end('done')
  })
  const { id } = board.start('Do it', { title: 'Do it' })
  await board.wait(id)
  const asked: string[][] = []
  let turnNo = 0
  const call = (yes: boolean) =>
    createTaskDispatcher({
      board,
      tools: () => [],
      undo: {
        said: says('undo it', ++turnNo),
        decide: async () => 'undo',
        mode: () => 'ask-writes',
        rules: { delete: 'deny' },
        approve: ({ plan }) => (asked.push(names(plan.partly)), yes),
      },
    }).execute('task_undo', { id })
  assert.equal((await call(false)).ok, false)
  assert.deepEqual([asked, done], [[['x']], []])
  assert.equal((await call(true)).ok, true)
  assert.deepEqual([asked, done], [[['x'], ['x']], ['x']])
})

test('guard: the judge is told of a task whose one change goes back only in part', async () => {
  const board = standIn(
    (goal, journal) => {
      if (goal === 'Report') return did(journal, 'a')
      const call = journal.begin('write', true)
      // One path under two identities: the second version does not fit.
      call.record({ ...change('/a.md', 1), key: 'one', workspace: {} })
      call.record({ ...change('/a.md', 50), key: 'two', workspace: {} })
      call.end('done')
    },
    { undo: { maxTaskChars: 10 } },
  )
  const ids: Record<string, string> = {}
  for (const title of ['Two', 'Report']) {
    ids[title] = board.start(title, { title }).id
    await board.wait(ids[title])
  }
  const plan = board.undoable(ids.Two)!
  assert.deepEqual([plan.items, names(plan.partly), plan.lost], [[], ['/a.md'], []])
  const contexts: string[] = []
  const dispatcher = createTaskDispatcher({
    board,
    tools: () => [],
    undo: {
      said: says('undo it'),
      decide: async (q) => (contexts.push(q.context), 'undo'),
      mode: () => 'autopilot',
    },
  })
  await dispatcher.execute('task_undo', { id: ids.Report })
  assert.match(contexts[0], /newest first: \["Two"\]\n/)
})

test('guard: a task gone after it was stopped for the undo: the refusal says it was stopped', async () => {
  const board = standIn(async (_, journal, signal) => {
    did(journal, 'a')
    await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
  })
  const { id } = board.start('Do it', { title: 'Do it' })
  await turn()
  const dispatcher = createTaskDispatcher({
    board: { ...board, undoable: () => undefined },
    tools: () => [],
    undo: { said: says('undo it'), decide: async () => 'undo', mode: () => 'autopilot' },
  })
  const answer = await dispatcher.execute('task_undo', { id })
  assert.equal(answer.error, 'unknown-task')
  assert.match(answer.message ?? '', /The task itself was stopped\.$/)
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

test('guard: a version put back twice is still every version it was', async () => {
  const store = new MemorySkillStore()
  const says = async () => (await store.list())[0].content.trim().slice(LESSON.length + 1)
  await store.save(elsewhere(5))
  await withLlm(
    (req) => {
      const version = /write (v\d)/.exec(userOf(req))?.[1]
      const args = { name: 'one', description: 'By a task', instructions: `${LESSON} ${version}` }
      return inTurn([['save_skill', args]])(req)
    },
    async ({ llm, open }) => {
      const agent = await open(config(llm.baseURL, { planning: false, learning: { store } }))
      const board = createTaskBoard({ agent, undo: true })
      const task = async (version: string) => {
        const { id } = board.start(`write ${version}`, { title: version })
        await board.wait(id)
        return id
      }
      const undone = async (id: string) => names((await board.undo(id))?.undone ?? [])
      const first = await task('v1')
      assert.deepEqual(await undone(await task('v2')), ['one'])
      assert.deepEqual(await undone(await task('v3')), ['one'])
      assert.equal(await says(), 'v1')
      assert.deepEqual(await undone(first), ['one'])
      assert.equal(await says(), 'In another tab.')
    },
  )
})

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

test('guard: a lesson saved while its undo is being written is not written over', async () => {
  const inner = new MemorySkillStore()
  let held: string | undefined
  let release = (): void => {}
  const gate = new Promise<void>((resolve) => (release = resolve))
  let entered = (): void => {}
  const writing = new Promise<void>((resolve) => (entered = resolve))
  const store: ISkillStore = {
    list: () => inner.list(),
    save: async (skill) => {
      if (skill.content === held) {
        entered()
        await gate
      }
      return inner.save(skill)
    },
    remove: (name) => inner.remove(name),
  }
  const save = (instructions: string): Call[] => [
    ['save_skill', { name: 'one', description: 'When it fails', instructions }],
  ]
  await inner.save(elsewhere(5))
  await withLlm(
    (req) => inTurn(save(userOf(req).includes('SECOND') ? `${LESSON} v2` : `${LESSON} v1`))(req),
    async ({ llm, open }) => {
      const agent = await open(config(llm.baseURL, { planning: false, learning: { store } }))
      const board = createTaskBoard({ agent, undo: true })
      const { id } = board.start('Do it', { title: 'Do it' })
      await board.wait(id)
      held = elsewhere(5).content
      const undoing = board.undo(id)
      await writing
      const later = board.start('SECOND', { title: 'Second' })
      await new Promise((resolve) => setTimeout(resolve, 200))
      release()
      await board.wait(later.id)
      assert.deepEqual(names((await undoing)?.undone ?? []), ['one'])
      assert.match((await inner.list())[0].content, /v2$/)
    },
  )
})

/** Two tasks of one board: the first saves what `first` says, the one titled SECOND what `then` says. */
const twoSavers = (
  store: ISkillStore,
  first: Call[],
  then: Call[],
  fn: (board: ReturnType<typeof createTaskBoard>, id: string) => Promise<void>,
  waitMs?: number,
): Promise<void> =>
  withLlm(
    (req) => inTurn(userOf(req).includes('SECOND') ? then : first)(req),
    async ({ llm, open }) => {
      const agent = await open(config(llm.baseURL, { planning: false, learning: { store } }))
      const board = createTaskBoard({ agent, undo: waitMs ? { waitMs } : true })
      const { id } = board.start('Do it', { title: 'Do it' })
      await board.wait(id)
      await fn(board, id)
    },
  )
const saving = (name: string, version: string): Call => [
  'save_skill',
  { name, description: 'When it fails', instructions: `${LESSON} ${version}` },
]
const after = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms, 'waited'))

/** A store whose `save` of `held` text waits at a gate: `entered`, then `release` or `fail`. */
const gatedStore = () => {
  const inner = new MemorySkillStore()
  let held = ''
  let release = (): void => {}
  let fail = (): void => {}
  let enter = (): void => {}
  const gate = new Promise<void>((resolve, reject) => {
    release = resolve
    fail = () => reject(new Error('the disk is full'))
  })
  gate.catch(() => {})
  const entered = new Promise<void>((resolve) => (enter = resolve))
  const store: ISkillStore = {
    list: () => inner.list(),
    save: async (skill) => {
      if (held && skill.content.includes(held)) {
        enter()
        await gate
      }
      return inner.save(skill)
    },
    remove: (name) => inner.remove(name),
    removesOnlyWhatItSaved: true,
  }
  const text = async (name: string) => (await inner.list()).find((s) => s.name === name)?.content
  return { store, text, entered, hold: (of: string) => (held = of), release, fail }
}

test('guard: a lesson still being written is busy, and the rest is put back', async () => {
  const g = gatedStore()
  await twoSavers(
    g.store,
    [saving('one', 'v1'), saving('two', 'v1')],
    [saving('one', 'v2')],
    async (board, id) => {
      g.hold('v2')
      const second = board.start('SECOND', { title: 'Second' })
      await g.entered
      const report = (await Promise.race([board.undo(id), after(10_000)])) as TaskUndoReport
      assert.ok(report.busy, 'the undo did not return')
      assert.deepEqual([names(report.busy), names(report.undone)], [['one'], ['two']])
      g.fail()
      await board.wait(second.id)
      await after(100)
      // The undo that gave up writes nothing later.
      assert.match((await g.text('one'))!, /v1/)
      assert.deepEqual(names((await board.undo(id))!.undone), ['one'])
      assert.equal(await g.text('one'), undefined)
    },
    50,
  )
})

test('guard: a save waiting for an undo writes nothing once its task is stopped', async () => {
  const g = gatedStore()
  await g.store.save(elsewhere(5))
  await twoSavers(g.store, [saving('one', 'v1')], [saving('one', 'v2')], async (board, id) => {
    g.hold('In another tab.')
    const undoing = board.undo(id)
    await g.entered
    const second = board.start('SECOND', { title: 'Second' })
    await after(200)
    board.stop(second.id)
    g.release()
    assert.deepEqual(names((await undoing)!.undone), ['one'])
    await board.wait(second.id)
    await after(100)
    assert.equal(await g.text('one'), elsewhere(5).content)
  })
})

test('guard: a removal waiting for an undo removes nothing once its task is stopped', async () => {
  const g = gatedStore()
  await g.store.save(elsewhere(5))
  const forgetting: Call[] = [['forget_skill', { name: 'one' }]]
  await twoSavers(g.store, [saving('one', 'v1')], forgetting, async (board, id) => {
    g.hold('In another tab.')
    const undoing = board.undo(id)
    await g.entered
    const second = board.start('SECOND', { title: 'Second' })
    await after(200)
    board.stop(second.id)
    g.release()
    assert.deepEqual(names((await undoing)!.undone), ['one'])
    await board.wait(second.id)
    await after(100)
    assert.equal(await g.text('one'), elsewhere(5).content)
  })
})

test('guard: an agent without undo waits for no other store’s lesson of that name', async () => {
  const stuck = gatedStore()
  stuck.hold('v1')
  const own = new MemorySkillStore()
  const saveOne: Call[] = [saving('one', 'v1')]
  await withLlm(
    (req) => inTurn(saveOne)(req),
    async ({ llm, open }) => {
      const learning = (store: ISkillStore) =>
        config(llm.baseURL, { planning: false, learning: { store } })
      const board = createTaskBoard({ agent: await open(learning(stuck.store)), undo: true })
      void board.start('Do it', { title: 'Do it' })
      await stuck.entered
      const plain = await open(learning(own))
      const ran = await Promise.race([plain.run({ input: 'Do it' }), after(10_000)])
      assert.notEqual(ran, 'waited')
      assert.equal((await own.list()).length, 1)
      stuck.release()
    },
  )
})

test('guard: a lesson the person forgets while an undo writes it back stays forgotten', async () => {
  const inner = new MemorySkillStore()
  let held: string | undefined
  let release = (): void => {}
  const gate = new Promise<void>((resolve) => (release = resolve))
  let entered = (): void => {}
  const writing = new Promise<void>((resolve) => (entered = resolve))
  const store: ISkillStore = {
    list: () => inner.list(),
    save: async (skill) => {
      if (skill.content === held) {
        entered()
        await gate
      }
      return inner.save(skill)
    },
    remove: (name) => inner.remove(name),
  }
  await inner.save(elsewhere(5))
  await withLlm(
    inTurn([['save_skill', { name: 'one', description: 'By the task', instructions: LESSON }]]),
    async ({ llm, open }) => {
      const agent = await open(config(llm.baseURL, { planning: false, learning: { store } }))
      const board = createTaskBoard({ agent, undo: true })
      const { id } = board.start('Do it', { title: 'Do it' })
      await board.wait(id)
      held = elsewhere(5).content
      const undoing = board.undo(id)
      await writing
      const forgotten = agent.forgetSkill('one')
      await new Promise((resolve) => setTimeout(resolve, 100))
      release()
      assert.equal(await forgotten, true)
      await undoing
      assert.deepEqual(await inner.list(), [])
    },
  )
})

test('guard: two stores of one folder take turns on a lesson', async (c) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'lessons-'))
  c.after(() => rm(dir, { recursive: true, force: true }))
  const store = new DirSkillStore(dir)
  const write = store.save.bind(store)
  let held: string | undefined
  let release = (): void => {}
  const gate = new Promise<void>((resolve) => (release = resolve))
  let entered = (): void => {}
  const writing = new Promise<void>((resolve) => (entered = resolve))
  store.save = async (skill) => {
    if (skill.content.trim() === held) {
      entered()
      await gate
    }
    return write(skill)
  }
  const save = (instructions: string): Call[] => [
    ['save_skill', { name: 'one', description: 'When it fails', instructions }],
  ]
  await write(elsewhere(5))
  await withLlm(
    (req) => inTurn(save(userOf(req).includes('SECOND') ? `${LESSON} v2` : `${LESSON} v1`))(req),
    async ({ llm, open }) => {
      const board = async (learnt: ISkillStore) => {
        const agent = await open(
          config(llm.baseURL, { planning: false, learning: { store: learnt } }),
        )
        return createTaskBoard({ agent, undo: true })
      }
      const first = await board(store)
      const other = await board(new DirSkillStore(dir))
      const { id } = first.start('Do it', { title: 'Do it' })
      await first.wait(id)
      held = elsewhere(5).content.trim()
      const undoing = first.undo(id)
      await writing
      const later = other.start('SECOND', { title: 'Second' })
      await new Promise((resolve) => setTimeout(resolve, 200))
      release()
      await other.wait(later.id)
      await undoing
      assert.match((await store.list())[0].content, /v2$/)
    },
  )
})

test('guard: a lesson save that never ends holds up no other lesson and no other store', async () => {
  const stuck = new MemorySkillStore()
  const save = stuck.save.bind(stuck)
  let hang = false
  stuck.save = (skill) => (hang ? new Promise<void>(() => {}) : save(skill))
  const calls = (name: string): Call[] => [
    ['save_skill', { name, description: 'When it fails', instructions: LESSON }],
  ]
  await withLlm(
    (req) => inTurn(calls(/lesson-(\w+)/.exec(userOf(req))?.[1] ?? 'one'))(req),
    async ({ llm, open }) => {
      const run = async (store: ISkillStore, goal: string) => {
        const agent = await open(config(llm.baseURL, { planning: false, learning: { store } }))
        const board = createTaskBoard({ agent, undo: true })
        const { id } = board.start(goal, { title: goal })
        return { board, id, done: board.wait(id) }
      }
      const late = () => new Promise((resolve) => setTimeout(resolve, 5000, 'waited'))
      hang = true
      void (await run(stuck, 'lesson-one')).done
      await new Promise((resolve) => setTimeout(resolve, 200))
      hang = false
      assert.notEqual(await Promise.race([(await run(stuck, 'lesson-two')).done, late()]), 'waited')
      const other = (await run(new MemorySkillStore(), 'lesson-one')).done
      assert.notEqual(await Promise.race([other, late()]), 'waited')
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
    undo: { said: says('undo it'), decide: async () => 'undo', mode: () => 'autopilot' },
  })
  const answer = await dispatcher.execute('task_undo', { id })
  assert.deepEqual(answer.undo, { busy: ['| file a'] })
})

test('guard: only a clear true from the card allows an undo', async () => {
  const request = { id: '1', title: 'x', plan: {} as never }
  const undo = (approve: () => unknown) =>
    ({
      said: says('undo'),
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

test('guard: a streaming tool that breaks off may have taken effect', () =>
  withTask(
    [['broken', {}]],
    {
      tools: {
        broken: tool({
          description: 'b',
          inputSchema: none,
          async *execute() {
            yield 'half'
            throw new Error('cut')
          },
        }),
      },
    },
    async ({ board, id }) => {
      const report = await board.undo(id)
      assert.deepEqual(
        report?.irreversible.map((x) => [x.tool, x.calls, x.unsure]),
        [['broken', 1, 1]],
      )
    },
  ))

test('guard: a lesson is called undoable only with room for the one before and the one after', async () => {
  for (const [maxTaskChars, undoable] of [
    [1500, undefined],
    [2000, true],
  ] as const) {
    const asked: IToolApprovalRequest[] = []
    await withLlm(
      inTurn([['save_skill', { name: 'one', description: 'By the task', instructions: LESSON }]]),
      async ({ llm, open }) => {
        const agent = await open(
          config(llm.baseURL, {
            planning: false,
            learning: { store: new MemorySkillStore(), maxSkillChars: 1000 },
            toolApproval: { mode: 'ask-writes', onRequest: async (r) => (asked.push(r), true) },
          }),
        )
        const board = createTaskBoard({ agent, undo: { maxTaskChars } })
        await board.wait(board.start('Do it', { title: 'Do it' }).id)
      },
    )
    assert.deepEqual([asked[0].toolName, asked[0].undoable], ['save_skill', undoable])
  }
})

test('guard: a call taken back while the card was open undoes nothing', async () => {
  const done: string[] = []
  const board = standIn((_, journal) => did(journal, 'a', () => (done.push('a'), 'undone')))
  const { id } = board.start('Do it', { title: 'Do it' })
  await board.wait(id)
  const taken = new AbortController()
  const dispatcher = createTaskDispatcher({
    board,
    tools: () => [],
    undo: {
      said: says('undo it'),
      decide: async () => 'undo',
      // The yes is in, and then the call is taken back.
      approve: () => (queueMicrotask(() => taken.abort()), true),
      mode: () => 'ask-all',
    },
  })
  const answer = await dispatcher.execute('task_undo', { id }, { signal: taken.signal })
  assert.deepEqual([answer.error, done], ['cancelled', []])
})

test('guard: a rule for task_undo itself is heard, after the task is looked at too', async () => {
  const done: string[] = []
  const board = standIn((_, journal) => did(journal, 'a', () => (done.push('a'), 'undone')))
  const { id } = board.start('Do it', { title: 'Do it' })
  await board.wait(id)
  const asked: string[] = []
  const dispatcher = createTaskDispatcher({
    board,
    tools: () => [],
    undo: {
      said: says('undo it'),
      decide: async () => 'undo',
      approve: (r) => (asked.push(r.title), false),
      mode: () => 'autopilot',
      rules: { task_undo: 'ask' },
    },
  })
  const answer = await dispatcher.execute('task_undo', { id })
  assert.deepEqual([answer.error, asked, done], ['not-allowed', ['Do it'], []])
})

test('guard: a thing whose older version is dropped while it is put back is put back in part', async () => {
  const desk = createUndoDesk()
  const call = desk.open('t').begin('w', true)
  const done: string[] = []
  call.record(change('a', 1, 'undone', done))
  call.record({ ...change('a'), undo: async () => (desk.forget('t'), 'undone' as const) })
  call.end('done')
  const report = await desk.undo('t', label)
  assert.deepEqual(done, [])
  assert.deepEqual([names(report.partly), names(report.undone)], [['a'], []])
})

test('guard: the dispatcher takes back only what the card held', async () => {
  const done: string[] = []
  let kept: TaskUndoJournal | undefined
  const late = (name: string) => () => (done.push(name), 'undone' as const)
  const board = standIn((_, journal) => {
    kept = journal
    did(journal, 'a', late('a'))
  })
  const { id } = board.start('Do it', { title: 'Do it' })
  await board.wait(id)
  const dispatcher = createTaskDispatcher({
    board,
    tools: () => [],
    undo: {
      said: says('undo it'),
      decide: async () => 'undo',
      // A tool that did not heed the stop writes while the person reads the card.
      approve: () => (did(kept!, 'b', late('b')), true),
      mode: () => 'ask-all',
    },
  })
  const answer = await dispatcher.execute('task_undo', { id })
  assert.deepEqual(done, ['a'])
  assert.deepEqual(answer.undo, { undone: ['| other a'], busy: ['| other b'] })
})

test('guard: the answer of task_undo names what was put back only in part', async () => {
  const board = standIn((_, journal) => {
    did(journal, 'a', () => 'changed')
    did(journal, 'a')
  })
  const { id } = board.start('Do it', { title: 'Do it' })
  await board.wait(id)
  const dispatcher = createTaskDispatcher({
    board,
    tools: () => [],
    undo: { said: says('undo it'), decide: async () => 'undo', mode: () => 'autopilot' },
  })
  const answer = await dispatcher.execute('task_undo', { id })
  assert.deepEqual(answer.undo, { partly: ['| other a'] })
})

test('guard: as before only because a later task changed it is not final', async () => {
  const desk = createUndoDesk()
  let now: UndoOutcome = 'already'
  const first = desk.open('a').begin('w', true)
  first.record({ kind: 'file', name: 'f', size: 1, undo: () => now })
  first.end('done')
  const second = desk.open('b').begin('w', true)
  second.record(change('f'))
  second.end('done')
  const early = await desk.undo('a', label)
  assert.deepEqual([names(early.changed), early.already], [['f'], []])
  await desk.undo('b', label)
  now = 'undone'
  assert.deepEqual(names((await desk.undo('a', label)).undone), ['f'])
})

test('guard: what an earlier task changed does not keep a thing from being as before', async () => {
  const desk = createUndoDesk()
  const first = desk.open('a').begin('w', true)
  first.record(change('f'))
  first.end('done')
  const second = desk.open('b').begin('w', true)
  second.record(change('f', 1, 'already'))
  // A setting and an action tell of later writes themselves: their names here are only labels.
  second.record({ ...change('s', 1, 'already'), kind: 'setting' })
  second.record({ ...change('t', 1, 'already'), kind: 'action' })
  second.end('done')
  const third = desk.open('c').begin('w', true)
  third.record({ ...change('s'), kind: 'setting' })
  third.record({ ...change('t'), kind: 'action' })
  third.end('done')
  const report = await desk.undo('b', label)
  assert.deepEqual([names(report.already), report.changed], [['t', 's', 'f'], []])
})

test('guard: the plan offers nothing of a thing one of whose versions was not kept', async () => {
  const desk = createUndoDesk({ maxTaskChars: 10 })
  const journal = desk.open('t')
  const one = journal.begin('w', true)
  one.record(change('a', 5))
  one.record(change('a', 50))
  one.end('done')
  const two = journal.begin('v', true)
  two.record(change('b'))
  two.end('done')
  const plan = desk.plan('t', label)
  assert.deepEqual([names(plan.items), plan.tools, names(plan.lost)], [['b'], ['v'], ['a']])
})

test('guard: a version past its time is neither offered nor used, also when no timer fired', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000 })
  const done: string[] = []
  // A desk each: reading one of them must not be what expires the other's.
  const [planned, undone] = ['a', 'b'].map((name) => {
    const desk = createUndoDesk({ maxAgeMs: 60_000 })
    const call = desk.open('t').begin('w', true)
    call.record(change(name, 1, 'undone', done))
    call.end('done')
    return desk
  })
  // A computer that slept: the time has passed and the timer has not run.
  t.mock.timers.setTime(62_000)
  const plan = planned.plan('t', label)
  assert.deepEqual([plan.items, names(plan.lost)], [[], ['a']])
  assert.deepEqual(names((await undone.undo('t', label)).lost), ['b'])
  assert.deepEqual(done, [])
})

test('guard: an answer about words the person has gone beyond is no yes', async () => {
  for (const later of [
    { words: 'No, keep it', turn: 2 },
    { words: 'Undo it - no, wait, keep it', turn: 1 },
    undefined,
  ]) {
    let now: { words: string; turn: number } | undefined = { words: 'Undo it', turn: 1 }
    const ask = createUndoAsk({
      said: () => now,
      decide: async () => {
        now = later
        return 'undo'
      },
      mode: () => 'ask-writes',
    })
    assert.equal(await ask('t', 'The report', []), false)
  }
})

test('guard: a late answer of an old turn does not give the newer turn a second task', async () => {
  let turn = 1
  let calls = 0
  let release = (): void => {}
  const slow = new Promise<void>((resolve) => (release = resolve))
  const ask = createUndoAsk({
    said: () => ({ words: 'Undo it', turn }),
    decide: async () => {
      if ((calls += 1) === 1) await slow
      return 'undo'
    },
    mode: () => 'ask-writes',
  })
  const old = ask('a', 'A', [])
  turn = 2
  assert.equal(await ask('b', 'B', []), true)
  release()
  assert.equal(await old, false)
  assert.equal(await ask('c', 'C', []), false)
})

test('guard: a lesson forgotten while another is put back leaves the list right', async () => {
  const memory = new MemorySkillStore()
  for (const name of ['first', 'third']) {
    memory.save(
      defineSkill({
        name,
        description: 'Mine',
        content: LESSON,
        origin: { kind: 'learned', at: 1_000, revision: 1 },
      }),
    )
  }
  // The undo's write to the store is going when the person forgets an earlier lesson.
  let during = async (): Promise<unknown> => undefined
  const store: ISkillStore = {
    removesOnlyWhatItSaved: true,
    list: () => memory.list(),
    save: (skill) => memory.save(skill),
    remove: async (name) => {
      if (name === 'second') await during()
      return memory.remove(name)
    },
  }
  const second: Call = [
    'save_skill',
    { name: 'second', description: 'When it fails', instructions: LESSON },
  ]
  await withTask([second], { learning: { store } }, async ({ board, id, agent }) => {
    during = () => agent.forgetSkill('first')
    await board.undo(id)
    assert.deepEqual(names(agent.listLearnedSkills()), ['third'])
    assert.deepEqual(names(memory.list()), ['third'])
  })
})

// ── a change that was not made, or may not have been ────────────────────────

test('guard: a change not made is dropped, one that may not have been is never acted on', async () => {
  const desk = createUndoDesk()
  const call = desk.open('t').begin('w', true)
  const done: string[] = []
  call.record(change('made', 1, 'undone', done)).settle('made')
  const dropped = call.record(change('not made', 1, 'undone', done))
  dropped.settle('not-made')
  // The first word counts.
  dropped.settle('made')
  call.record(change('not known', 1, 'undone', done)).settle('unknown')
  call.end('done')
  const report = await desk.undo('t', label)
  assert.deepEqual(done, ['made'])
  assert.deepEqual(report.irreversible, [{ tool: 'w', calls: 1, unsure: 1 }])
  assert.deepEqual(desk.undoneOf('t'), { undone: 1, left: 1 })
})

test('guard: what a call that failed never said the outcome of is not acted on', async () => {
  const desk = createUndoDesk()
  const call = desk.open('t').begin('w', true)
  const done: string[] = []
  call.record(change('a', 1, 'undone', done))
  call.end('failed')
  const report = await desk.undo('t', label)
  assert.deepEqual(
    [done, names(report.undone), report.irreversible],
    [[], [], [{ tool: 'w', calls: 1, unsure: 1 }]],
  )
})

// ── a thing undo has given up on ────────────────────────────────────────────

test('guard: nothing more fits a thing with a version let go, and its room is given back', () => {
  const journal = createUndoDesk({ maxTaskChars: 10 }).open('t')
  const call = journal.begin('w', true)
  call.record(change('a', 6))
  call.record(change('b', 2))
  assert.equal(journal.fits(1, { kind: 'file', name: 'a' }), true)
  // It does not fit; once it is made, nothing of `a` is a way back any more.
  call.record(change('a', 5)).settle('made')
  assert.equal(journal.fits(1, { kind: 'file', name: 'a' }), false)
  assert.equal(journal.fits(8, { kind: 'file', name: 'c' }), true)
})

// ── one thing, many changes ─────────────────────────────────────────────────

/** A change that goes on from the one before it, and says which of them its way back is. */
const step = (done: string[], tag: string, size = 1): UndoableChange => ({
  kind: 'file',
  name: 'a',
  size,
  undo: () => (done.push(tag), 'undone'),
  join: (earlier) => step(done, `${earlier.size}>${tag}`, size),
})

test('guard: changes that go on from one another are kept as one', async () => {
  const desk = createUndoDesk({ maxChanges: 1, maxTaskChars: 10 })
  const call = desk.open('t').begin('w', true)
  const done: string[] = []
  for (const tag of ['x', 'y', 'z']) call.record(step(done, tag, 8)).settle('made')
  call.end('done')
  const report = await desk.undo('t', label)
  assert.deepEqual([done, names(report.undone), report.lost], [['8>z'], ['a'], []])
  assert.deepEqual(desk.undoneOf('t'), { undone: 1, left: 0 })
})

test('guard: a later change that was not made leaves the earlier way back as it was', async () => {
  const desk = createUndoDesk()
  const call = desk.open('t').begin('w', true)
  const done: string[] = []
  call.record(step(done, 'first')).settle('made')
  call.record(step(done, 'second')).settle('not-made')
  call.end('done')
  await desk.undo('t', label)
  assert.deepEqual(done, ['first'])
  assert.deepEqual(desk.undoneOf('t'), { undone: 1, left: 0 })
})

// ── what putting back takes ─────────────────────────────────────────────────

test('guard: what takes a refused tool to put back is neither offered nor touched', async () => {
  const desk = createUndoDesk()
  const journal = desk.open('t')
  const call = journal.begin('write', true)
  const done: string[] = []
  call.record({ ...change('was made', 1, 'undone', done), inverse: 'delete' })
  call.record({ ...change('was changed', 1, 'undone', done), inverse: 'write' })
  call.end('done')
  const denies = (tool: string): boolean => tool === 'delete'
  assert.equal(journal.fits(1, { kind: 'file', name: 'x', inverse: 'delete' }, denies), false)
  assert.equal(journal.fits(1, { kind: 'file', name: 'x', inverse: 'write' }, denies), true)
  const plan = desk.plan('t', label, denies)
  assert.deepEqual(
    [names(plan.items), names(plan.denied), plan.tools],
    [['was changed'], ['was made'], ['write']],
  )
  const report = await desk.undo('t', label, plan.upTo, denies)
  assert.deepEqual(
    [done, names(report.undone), names(report.denied)],
    [['was changed'], ['was changed'], ['was made']],
  )
  assert.match(renderTaskUndo(report), /the rules here do not allow what it takes: 1 thing\./)
})

test('guard: a way back that says nothing of its outcome failed, and the others still run', async () => {
  const desk = createUndoDesk()
  const call = desk.open('t').begin('w', true)
  const done: string[] = []
  call.record(change('a', 1, 'undone', done))
  call.record({ ...change('c', 1, 'undone', done), undo: () => undefined as never })
  call.end('done')
  const report = await desk.undo('t', label)
  assert.deepEqual([names(report.undone), names(report.failed)], [['a'], ['c']])
})

test('guard: two things of one name are told apart by their key', async () => {
  const desk = createUndoDesk({ maxTaskChars: 5 })
  const call = desk.open('t').begin('w', true)
  const done: string[] = []
  const run = (key: string, size: number): UndoableChange => ({
    kind: 'action',
    name: 'Add',
    key,
    size,
    undo: () => (done.push(key), 'undone'),
  })
  call.record(run('add x', 1))
  call.record(run('add y', 100))
  call.record(run('add z', 1))
  call.end('done')
  assert.deepEqual(names(desk.plan('t', label).items), ['Add', 'Add'])
  const report = await desk.undo('t', label)
  assert.deepEqual(done, ['add z', 'add x'])
  assert.deepEqual([names(report.undone), names(report.lost)], [['Add', 'Add'], ['Add']])
})

test('guard: saved versions hold no process open, and forgetting them leaves no timer', (t) => {
  const timers = (): number =>
    process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length
  const before = timers()
  const set = globalThis.setTimeout
  const clear = globalThis.clearTimeout
  const live = new Set<unknown>()
  t.mock.method(globalThis, 'setTimeout', (fn: () => void, ms: number) => {
    const timer = set(fn, ms)
    live.add(timer)
    return timer
  })
  t.mock.method(globalThis, 'clearTimeout', (timer: ReturnType<typeof set>) => {
    live.delete(timer)
    clear(timer)
  })
  const desk = createUndoDesk()
  desk.open('t').begin('w', true).record(change('a'))
  assert.deepEqual([live.size, timers()], [1, before])
  desk.forget()
  assert.equal(live.size, 0)
})

// ── lessons ─────────────────────────────────────────────────────────────────

const SAVE: Call = ['save_skill', { name: 'one', description: 'By the task', instructions: LESSON }]
const FORGET: Call = ['forget_skill', { name: 'one' }]
const kept = () =>
  defineSkill({
    name: 'one',
    description: 'Kept before',
    content: `${LESSON} Before.`,
    origin: { kind: 'learned', at: 1, revision: 1 },
  })

/** One task that makes one lesson call, over the given store. */
const lessonTask = async (
  call: Call,
  store: ISkillStore,
  fn: (t: {
    board: ReturnType<typeof createTaskBoard>
    id: string
    agent: TaskAgent
    asked: IToolApprovalRequest[]
  }) => Promise<void>,
  rules?: Record<string, 'deny'>,
): Promise<void> =>
  withLlm(inTurn([call]), async ({ llm, open }) => {
    const asked: IToolApprovalRequest[] = []
    const agent = await open(
      config(llm.baseURL, {
        planning: false,
        learning: { store },
        toolApproval: {
          mode: 'ask-writes',
          ...(rules ? { rules } : {}),
          onRequest: async (r) => (asked.push(r), true),
        },
      }),
    )
    const board = createTaskBoard({ agent, undo: true })
    const { id } = board.start('Do it', { title: 'Do it' })
    await board.wait(id)
    await fn({ board, id, agent: agent as never, asked })
  })

/** A folder of lessons, gone afterwards. */
const inFolder = async (
  fn: (t: { store: DirSkillStore; folder: string; skill: string }) => Promise<void>,
): Promise<void> => {
  const dir = await mkdtemp(path.join(tmpdir(), 'undo-lessons-'))
  try {
    const folder = path.join(dir, 'one')
    await fn({ store: new DirSkillStore(dir), folder, skill: path.join(folder, 'SKILL.md') })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
const addLine = async (skill: string): Promise<string> => {
  const text = (await readFile(skill, 'utf8')).replace('\n---\n', '\ntags: mine\n---\n')
  await writeFile(skill, text)
  return text
}
const filesOf = async (folder: string): Promise<string[]> => (await readdir(folder)).sort()

test('guard: a file the person put into a new lesson’s folder keeps it from being removed', () =>
  inFolder(async ({ store, folder }) => {
    await lessonTask(SAVE, store, async ({ board, id, asked }) => {
      assert.equal(asked[0].undoable, true)
      await writeFile(path.join(folder, 'notes.md'), 'mine')
      assert.deepEqual(names((await board.undo(id))?.changed ?? []), ['one'])
      assert.deepEqual(await filesOf(folder), ['.origin.json', 'SKILL.md', 'notes.md'])
    })
  }))

test('guard: taking back a new lesson removes only what was written for it', () =>
  inFolder(async ({ store, folder }) => {
    await mkdir(folder)
    await writeFile(path.join(folder, 'notes.md'), 'was here')
    await lessonTask(SAVE, store, async ({ board, id }) => {
      assert.deepEqual(names((await board.undo(id))?.undone ?? []), ['one'])
      assert.deepEqual(await filesOf(folder), ['notes.md'])
    })
  }))

test('guard: a lesson the person added their own lines to is left as it is', () =>
  inFolder(async ({ store, skill }) => {
    await lessonTask(SAVE, store, async ({ board, id }) => {
      const mine = await addLine(skill)
      assert.deepEqual(names((await board.undo(id))?.changed ?? []), ['one'])
      assert.equal(await readFile(skill, 'utf8'), mine)
    })
  }))

for (const [what, call, prepare] of [
  [
    'forgetting a lesson with the person’s own files',
    FORGET,
    (folder: string) => writeFile(path.join(folder, 'notes.md'), 'mine'),
  ],
  [
    'rewriting a lesson with the person’s own lines',
    SAVE,
    (folder: string) => addLine(path.join(folder, 'SKILL.md')),
  ],
] as const) {
  test(`guard: ${what} is not called undoable`, () =>
    inFolder(async ({ store, folder }) => {
      await store.save(kept())
      await prepare(folder)
      await lessonTask(call, store, async ({ board, id, asked }) => {
        assert.equal(asked[0].undoable, undefined)
        const report = await board.undo(id)
        assert.deepEqual([names(report!.undone), names(report!.lost)], [[], ['one']])
      })
    }))
}

test('undo: a rewritten lesson with files of its own is as it was, its files where they were', () =>
  inFolder(async ({ store, folder, skill }) => {
    await store.save(kept())
    await writeFile(path.join(folder, 'notes.md'), 'mine')
    const before = await readFile(skill, 'utf8')
    await lessonTask(SAVE, store, async ({ board, id, asked }) => {
      assert.equal(asked[0].undoable, true)
      assert.deepEqual(names((await board.undo(id))?.undone ?? []), ['one'])
      assert.equal(await readFile(skill, 'utf8'), before)
      assert.deepEqual(await filesOf(folder), ['.origin.json', 'SKILL.md', 'notes.md'])
    })
  }))

/** A store of the host's own over a folder of lessons: its `remove` takes the whole folder. */
const behind = (store: DirSkillStore): ISkillStore => ({
  list: () => store.list(),
  save: (skill) => store.save(skill),
  remove: (name) => store.remove(name),
})

test('guard: behind a store of the host’s own, a new lesson is not removed by an undo', () =>
  inFolder(async ({ store, folder }) => {
    await lessonTask(SAVE, behind(store), async ({ board, id, asked }) => {
      assert.equal(asked[0].undoable, undefined)
      // Not a text file: the skill's own list of files does not show it.
      await writeFile(path.join(folder, 'diagram.png'), new Uint8Array([137, 80, 78, 71]))
      const report = await board.undo(id)
      assert.deepEqual([names(report!.undone), names(report!.lost)], [[], ['one']])
      assert.deepEqual(await filesOf(folder), ['.origin.json', 'SKILL.md', 'diagram.png'])
    })
  }))

test('guard: behind a store of the host’s own, a forgotten lesson is not called undoable', () =>
  inFolder(async ({ store }) => {
    await store.save(kept())
    await lessonTask(FORGET, behind(store), async ({ board, id, asked }) => {
      assert.equal(asked[0].undoable, undefined)
      const report = await board.undo(id)
      assert.deepEqual([names(report!.undone), names(report!.lost)], [[], ['one']])
    })
  }))

test('guard: behind a store of the host’s own, a file put into a lesson’s folder is seen', () =>
  inFolder(async ({ store, folder }) => {
    await store.save(kept())
    await lessonTask(SAVE, behind(store), async ({ board, id, asked }) => {
      assert.equal(asked[0].undoable, true)
      await writeFile(path.join(folder, 'notes.md'), 'mine')
      assert.deepEqual(names((await board.undo(id))?.changed ?? []), ['one'])
      assert.equal((await filesOf(folder)).length, 3)
    })
  }))

test('undo: a forgotten lesson of a folder comes back as it was', () =>
  inFolder(async ({ store, skill }) => {
    await store.save(kept())
    const before = await readFile(skill, 'utf8')
    await lessonTask(FORGET, store, async ({ board, id, asked }) => {
      assert.equal(asked[0].undoable, true)
      assert.deepEqual(names((await board.undo(id))?.undone ?? []), ['one'])
      assert.equal(await readFile(skill, 'utf8'), before)
    })
  }))

test('undo: a lesson of a store that keeps no origin is taken back', async () => {
  const store = new MemorySkillStore()
  const save = store.save.bind(store)
  store.save = ({ origin: _, ...skill }) => save(skill)
  await lessonTask(SAVE, store, async ({ board, id }) => {
    assert.deepEqual(names((await board.undo(id))?.undone ?? []), ['one'])
    assert.deepEqual(store.list(), [])
  })
})

for (const [what, removes, unsure] of [
  ['failed', false, []],
  ['threw after the lesson was gone', true, [1]],
] as const) {
  test(`guard: a removal of a lesson that ${what} does not bring it back`, async () => {
    const store = new MemorySkillStore()
    store.save(kept())
    const remove = store.remove.bind(store)
    store.remove = (name) => {
      if (removes) remove(name)
      throw new Error('no')
    }
    await lessonTask(FORGET, store, async ({ board, id }) => {
      remove('one')
      const report = await board.undo(id)
      assert.deepEqual(
        [store.list(), names(report!.undone), report!.irreversible.map((x) => x.unsure)],
        [[], [], unsure],
      )
    })
  })
}

for (const [call, refused] of [
  [SAVE, 'forget_skill'],
  [FORGET, 'save_skill'],
] as const) {
  test(`guard: a lesson is not taken back with ${refused} refused, nor called undoable`, async () => {
    const store = new MemorySkillStore()
    if (call === FORGET) store.save(kept())
    const rules = { [refused]: 'deny' } as const
    await lessonTask(
      call,
      store,
      async ({ board, id, agent, asked }) => {
        assert.equal(asked[0].undoable, undefined)
        const before = store.list()
        const answer = await createTaskDispatcher({
          board,
          tools: () => agent.listTools(),
          undo: {
            said: says('Undo that'),
            decide: async () => 'undo',
            mode: () => 'autopilot',
            rules,
          },
        }).execute('task_undo', { id })
        assert.equal(answer.error, 'not-allowed')
        assert.deepEqual(store.list(), before)
      },
      rules,
    )
  })
}

test('guard: a version past its time closes the thing to new changes, with no timer', (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  const journal = createUndoDesk().open('t')
  const call = journal.begin('w', true)
  call.record(change('a'))
  assert.equal(journal.fits(1, { kind: 'file', name: 'a' }), true)
  t.mock.timers.tick(25 * 60 * 60 * 1000)
  assert.equal(journal.fits(1, { kind: 'file', name: 'a' }), false)
})

test('guard: to stop or cancel a task is no yes to its undo', () => {
  const options = taskUndoQuestion('The report', 'cancel that task').options
  assert.doesNotMatch(options.find((o) => o.id === 'undo')!.description, /cancel|stop/)
  assert.match(options.find((o) => o.id === 'no')!.description, /to stop or cancel it/)
})

for (const [what, keeps] of [
  ['drops', false],
  ['keeps', true],
] as const) {
  test(`undo: a rewritten lesson of a store that ${what} its files through a save`, async () => {
    const store = new MemorySkillStore()
    const files = [{ path: 'notes.md', content: 'mine' }]
    store.save({ ...kept(), files })
    const save = store.save.bind(store)
    store.save = (skill) => {
      const has = store.list().find((s) => s.name === skill.name)?.files
      save(keeps && has ? { ...skill, files: has } : skill)
    }
    await lessonTask(SAVE, store, async ({ board, id }) => {
      assert.deepEqual(names((await board.undo(id))?.undone ?? []), ['one'])
      assert.deepEqual([store.list()[0].content, store.list()[0].files], [kept().content, files])
    })
  })
}

test('guard: a change whose outcome is not yet known is not taken together with a later one', async () => {
  const desk = createUndoDesk()
  const call = desk.open('t').begin('w', true)
  const done: string[] = []
  const first = call.record(step(done, 'first'))
  call.record(step(done, 'second')).settle('made')
  first.settle('not-made')
  call.end('done')
  await desk.undo('t', label)
  // The way back of the one that was made is its own.
  assert.deepEqual(done, ['second'])
})

test('guard: changes kept as one still need every tool any of them was made with', () => {
  const journal = createUndoDesk().open('t')
  const done: string[] = []
  const one = journal.begin('x', true)
  one.record(step(done, 'first')).settle('made')
  one.end('done')
  const two = journal.begin('y', true)
  two.record(step(done, 'second')).settle('made')
  two.end('done')
  const subject = { kind: 'file' as const, name: 'a', join: () => step(done, 'third') }
  assert.equal(
    journal.fits(1, subject, () => false),
    true,
  )
  assert.equal(
    journal.fits(1, subject, (tool) => tool === 'x'),
    false,
  )
})

test('guard: task_undo takes back what the rules allow and leaves what they do not', async () => {
  const store = new MemorySkillStore()
  store.save(kept())
  const rules = { forget_skill: 'deny' } as const
  const fresh: Call = [
    'save_skill',
    { name: 'two', description: 'By the task', instructions: LESSON },
  ]
  await withLlm(inTurn([SAVE, fresh]), async ({ llm, open }) => {
    const agent = await open(
      config(llm.baseURL, {
        planning: false,
        maxStepsPerTask: 10,
        learning: { store },
        toolApproval: { mode: 'autopilot', rules },
      }),
    )
    const board = createTaskBoard({ agent, undo: true })
    const { id } = board.start('Do it', { title: 'Do it' })
    await board.wait(id)
    assert.equal(store.list().length, 2)
    const answer = await createTaskDispatcher({
      board,
      tools: () => agent.listTools(),
      undo: {
        said: says('Undo that'),
        decide: async () => 'undo',
        mode: () => 'autopilot',
        rules,
      },
    }).execute('task_undo', { id })
    assert.deepEqual(answer.undo, { undone: ['| lesson one'], denied: ['| lesson two'] })
    assert.deepEqual(
      store.list().map((s) => [s.name, s.content]),
      [
        ['one', kept().content],
        ['two', LESSON],
      ],
    )
  })
})

test('guard: a lesson whose write failed, from a store that cannot be read after, is only perhaps', async () => {
  const store = new MemorySkillStore()
  store.save = () => {
    store.list = () => {
      throw new Error('no store')
    }
    throw new Error('no')
  }
  await lessonTask(SAVE, store, async ({ board, id }) => {
    const report = await board.undo(id)
    assert.deepEqual([report!.undone, report!.irreversible.map((x) => x.unsure)], [[], [1]])
  })
})

test('guard: a change the rules refuse keeps back the ones before it, not those after', async () => {
  const denies = (tool: string): boolean => tool === 'delete'
  // The refused change first, then the refused change last.
  for (const [first, second, back] of [
    ['delete', 'write', true],
    ['write', 'delete', false],
  ] as const) {
    const desk = createUndoDesk()
    const call = desk.open('t').begin('write', true)
    const done: string[] = []
    call.record({ ...change('a', 1, 'undone', done), inverse: first })
    call.record({ ...change('a', 1, 'undone', done), inverse: second })
    call.end('done')
    const plan = desk.plan('t', label, denies)
    assert.deepEqual(
      [names(plan.items), names(plan.partly), names(plan.denied), plan.tools],
      back ? [[], ['a'], [], ['write']] : [[], [], ['a'], []],
    )
    const report = await desk.undo('t', label, plan.upTo, denies)
    assert.deepEqual(
      [done, names(report.partly), names(report.undone), names(report.denied)],
      back ? [['a'], ['a'], [], []] : [[], [], [], ['a']],
    )
  }
})

test('guard: a lesson saved again is put back to its first version where forgetting is refused', async () => {
  const store = new MemorySkillStore()
  const again: Call = [
    'save_skill',
    { name: 'one', description: 'By the task', instructions: `${LESSON} Anew.` },
  ]
  const asked: IToolApprovalRequest[] = []
  const rules = { forget_skill: 'deny' } as const
  await withLlm(inTurn([SAVE, again]), async ({ llm, open }) => {
    const agent = await open(
      config(llm.baseURL, {
        planning: false,
        maxStepsPerTask: 10,
        learning: { store },
        toolApproval: {
          mode: 'ask-writes',
          rules,
          onRequest: async (r) => (asked.push(r), true),
        },
      }),
    )
    const board = createTaskBoard({ agent, undo: true })
    const { id } = board.start('Do it', { title: 'Do it' })
    await board.wait(id)
    assert.deepEqual(
      asked.map((r) => r.undoable),
      [undefined, true],
    )
    const denies = (tool: string): boolean => tool === 'forget_skill'
    const report = await board.undo(id, board.undoable(id, denies), denies)
    assert.deepEqual([names(report!.partly), names(report!.denied)], [['one'], []])
    assert.doesNotMatch(store.list()[0].content, /Anew/)
  })
})

test('guard: a way back that does not name its thing is told there is no room', () => {
  const desk = createUndoDesk()
  const journal = desk.open('t')
  const nameless = journal.fits as (size: number) => boolean
  assert.equal(nameless(1), false)
  const call = journal.begin('w', true)
  assert.equal((call.fits as (size: number) => boolean)(1), false)
  assert.equal(call.fits(1, ANOTHER), true)
})

test('guard: a board that is let go takes its saved versions with it', async () => {
  setFlagsFromString('--expose-gc')
  const gc = runInNewContext('gc') as () => void
  const version = ((): WeakRef<object> => {
    const desk = createUndoDesk()
    const call = desk.open('t').begin('w', true)
    const held = { text: 'the version' }
    call.record({ ...change('a'), undo: async () => (held.text ? 'undone' : 'changed') })
    call.end('done')
    return new WeakRef(held)
  })()
  // Several passes: one collection is not sure to free what nothing holds any more.
  for (let pass = 0; pass < 5; pass++) {
    await new Promise((resolve) => setTimeout(resolve, 10))
    gc()
  }
  assert.equal(version.deref(), undefined)
})

// ── each thing told of once, and never more than was done ───────────────────

const refused = (tool: string): boolean => tool === 'delete'

/** One thing changed twice: the older change needs a refused tool, the newer comes out as given. */
const twoSteps = (how: UndoOutcome | 'throws') => {
  const desk = createUndoDesk()
  const call = desk.open('t').begin('write', true)
  call.record({ ...change('x'), inverse: 'delete' })
  call.record({
    ...change('x'),
    undo: () => {
      if (how === 'throws') throw new Error('busy disk')
      return how
    },
  })
  call.end('done')
  return desk
}

test('guard: a refusal does not hide that a later change failed, was changed or is gone', async () => {
  for (const [how, list] of [
    ['throws', 'failed'],
    ['changed', 'changed'],
    ['unavailable', 'unavailable'],
  ] as const) {
    const report = await twoSteps(how).undo('t', label, Infinity, refused)
    assert.deepEqual(
      [names(report[list]), names(report.denied), names(report.partly)],
      [['x'], [], []],
      how,
    )
  }
})

test('guard: a thing partly refused is told of once, and offered as only in part', async () => {
  const desk = twoSteps('undone')
  const plan = desk.plan('t', label, refused)
  assert.deepEqual(
    [plan.items, names(plan.partly), plan.denied, plan.lost, plan.tools],
    [[], ['x'], [], [], ['write']],
  )
  const report = await desk.undo('t', label, plan.upTo, refused)
  assert.deepEqual([names(report.partly), report.denied, report.undone], [['x'], [], []])
  assert.equal(renderTaskUndo(report).match(/1 thing/g)?.length, 1)
})

test('guard: two files of one path are told as one only where not everything went back', async () => {
  const at = (key: string, how: UndoOutcome = 'undone'): UndoableChange => ({
    ...change('/a.md', 1, how),
    key,
    workspace: {},
  })
  const recorded = (...changes: UndoableChange[]) => {
    const desk = createUndoDesk()
    const call = desk.open('t').begin('write', true)
    for (const one of changes) call.record(one)
    call.end('done')
    return desk
  }
  const both = await recorded(at('one'), at('two')).undo('t', label)
  assert.deepEqual([names(both.undone), both.partly], [['/a.md', '/a.md'], []])
  const mixed = await recorded(at('one', 'changed'), at('two'), at('three')).undo('t', label)
  assert.deepEqual([mixed.undone, names(mixed.partly), mixed.changed], [[], ['/a.md'], []])
  const left = await recorded(at('one', 'changed'), at('two', 'already')).undo('t', label)
  assert.deepEqual([left.already, names(left.changed), left.partly], [[], ['/a.md'], []])
  const neither = await recorded(at('one', 'changed'), at('two', 'unavailable')).undo('t', label)
  assert.deepEqual([names(neither.changed), names(neither.unavailable)], [['/a.md'], ['/a.md']])
  // A plan says the same before anything is done.
  const half = recorded({ ...at('one'), inverse: 'delete' }, at('two'))
  const plan = half.plan('t', label, refused)
  assert.deepEqual([plan.items, names(plan.partly), plan.denied], [[], ['/a.md'], []])
  // Another kind is told by its own identity: two actions of one name are two things.
  const desk = createUndoDesk()
  const call = desk.open('t').begin('write', true)
  call.record({ ...change('Add a tag', 1, 'changed'), kind: 'action', key: 'a' })
  call.record({ ...change('Add a tag'), kind: 'action', key: 'b' })
  call.end('done')
  const actions = await desk.undo('t', label)
  assert.deepEqual(
    [names(actions.undone), names(actions.changed), actions.partly],
    [['Add a tag'], ['Add a tag'], []],
  )
})

/** One file, `/a.md`, as `key` knows it, in what is known of its workspace. */
const inWorkspace = (
  key: string,
  workspace?: UndoWorkspace,
  how: UndoOutcome = 'undone',
): UndoableChange => ({ ...change('/a.md', 1, how), key, ...(workspace ? { workspace } : {}) })
const oneTask = (...changes: UndoableChange[]) => {
  const desk = createUndoDesk()
  const call = desk.open('t').begin('write', true)
  for (const one of changes) call.record(one)
  call.end('done')
  return desk
}
const APART: [how: string, a?: UndoWorkspace, b?: UndoWorkspace][] = [
  ['two of a host, told apart by `key`'],
  ['two stores', { backend: 'x', namespace: 'n' }, { backend: 'y', namespace: 'n' }],
  ['two namespaces', { backend: 'x', namespace: 'n' }, { backend: 'x', namespace: 'm' }],
  ['one of a host and one of a workspace', undefined, {}],
]
for (const [how, a, b] of APART) {
  test(`guard: ${how} of one name are two things`, async () => {
    const mixed = await oneTask(inWorkspace('a', a, 'changed'), inWorkspace('b', b)).undo(
      't',
      label,
    )
    assert.deepEqual(
      [names(mixed.undone), names(mixed.changed), mixed.partly],
      [['/a.md'], ['/a.md'], []],
    )
    const left = await oneTask(inWorkspace('a', a, 'changed'), inWorkspace('b', b, 'already')).undo(
      't',
      label,
    )
    assert.deepEqual([names(left.already), names(left.changed)], [['/a.md'], ['/a.md']])
  })
}

test('guard: a file and a thing of another kind with its name are two things', async () => {
  const report = await oneTask(inWorkspace('a', {}, 'changed'), {
    ...inWorkspace('b', {}),
    kind: 'action',
  }).undo('t', label)
  assert.deepEqual(
    [names(report.undone), names(report.changed), report.partly],
    [['/a.md'], ['/a.md'], []],
  )
})

test('guard: files that may be one are told as one: part of a workspace not known', async () => {
  for (const b of [{}, { namespace: 'n' }, { backend: 'x' }, { backend: 'x', namespace: 'n' }]) {
    const desk = oneTask(
      inWorkspace('a', { backend: 'x', namespace: 'n' }, 'changed'),
      inWorkspace('b', b),
    )
    const report = await desk.undo('t', label)
    assert.deepEqual([names(report.partly), report.undone, report.changed], [['/a.md'], [], []])
  }
})

test('guard: two files that cannot be one are not made one by a third that may be either', async () => {
  const x = { backend: 'x' }
  const y = { backend: 'y' }
  const report = await oneTask(
    inWorkspace('c', y, 'changed'),
    inWorkspace('c', y),
    inWorkspace('b', {}),
    inWorkspace('a', x, 'changed'),
    inWorkspace('a', x),
  ).undo('t', label)
  assert.deepEqual([names(report.partly), report.changed], [['/a.md', '/a.md'], []])
})

test('guard: “as before” is not final where a later task may have done it to the same file', async () => {
  const first = async (a?: UndoWorkspace, b: UndoWorkspace | undefined = a) => {
    const desk = createUndoDesk()
    for (const [task, one] of [
      ['first', inWorkspace('one', a, 'already')],
      ['second', inWorkspace('two', b)],
    ] as const) {
      const call = desk.open(task).begin('write', true)
      call.record(one)
      call.end('done')
    }
    const report = await desk.undo('first', label)
    return [names(report.already), names(report.changed), desk.plan('first', label).items.length]
  }
  // Not final: the version stays.
  assert.deepEqual(await first({}), [[], ['/a.md'], 1])
  assert.deepEqual(await first({ backend: 'x' }, {}), [[], ['/a.md'], 1])
  assert.deepEqual(await first({ backend: 'x' }, { backend: 'y' }), [['/a.md'], [], 0])
  assert.deepEqual(await first(), [['/a.md'], [], 0])
})

test('guard: what is still being written of a file put back in part is asked for again', async () => {
  const desk = createUndoDesk({ waitMs: 1 })
  const journal = desk.open('t')
  const ended = journal.begin('write', true)
  ended.record(inWorkspace('one', {}))
  ended.end('done')
  journal.begin('write', true).record(inWorkspace('two', {}))
  const report = await desk.undo('t', label)
  assert.deepEqual([names(report.partly), report.busy, report.askAgain], [['/a.md'], [], true])
  assert.match(renderTaskUndo(report), /ask again in a moment/i)
  const rest = await oneTask(inWorkspace('a', {}, 'changed'), inWorkspace('b', {})).undo('t', label)
  assert.equal(rest.askAgain, undefined)
  assert.doesNotMatch(renderTaskUndo(rest), /ask again/i)
})

test('guard: a file not kept under one identity is not offered whole under another', () => {
  const desk = createUndoDesk({ maxTaskChars: 10 })
  const call = desk.open('t').begin('write', true)
  call.record({ ...change('/a.md', 5), kind: 'file', key: 'one', workspace: {} })
  call.record({ ...change('/a.md', 50), kind: 'file', key: 'two', workspace: {} })
  call.end('done')
  const plan = desk.plan('t', label)
  assert.deepEqual([plan.items, names(plan.partly), plan.lost], [[], ['/a.md'], []])
})
