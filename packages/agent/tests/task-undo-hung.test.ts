import assert from 'node:assert/strict'
import test from 'node:test'
import { tool } from 'ai'
import { z } from 'zod'
import {
  createTaskBoard,
  MemorySkillStore,
  toolUndoOf,
  withUndo,
  type IAgent,
  type IAgentConfig,
  type ISkillStore,
  type TaskUndoOptions,
} from '../src/index.ts'
import type { TaskUndoReport } from '../src/task-undo-shared.ts'
import { config, stageOf, withLlm } from './helpers/loop.ts'
import { toolResults, userOf } from './helpers/openai-server.ts'

// A store that hangs, and what an undo, a task and a run without undo do meanwhile. The browser,
// Dart and Rust cores have the same table under the same names (their `task_undo` / `undo` tests).
// This package mounts no file tools: its lessons are the store that hangs.

type Call = [name: string, args: unknown]

const goalOf = (...calls: Call[]): string => `<<${JSON.stringify(calls)}>>`

interface Bench {
  agent: IAgent
  /** A task that ran: its id. */
  task: (...did: Call[]) => Promise<string>
  start: (...did: Call[]) => string
  wait: (id: string) => Promise<{ state: string } | undefined>
  stop: (id: string) => void
  /** A run with no journal. */
  plain: (...did: Call[]) => Promise<unknown>
  undo: (id: string) => Promise<TaskUndoReport>
}

type Open = (more?: Partial<IAgentConfig>, undo?: true | TaskUndoOptions) => Promise<Bench>

/** Agents and their boards against one scripted endpoint. */
const withBench = (body: (open: Open) => Promise<void>): Promise<void> =>
  withLlm(
    (req) => {
      if (stageOf(req) !== 'executor') return { text: 'Done.' }
      const calls = JSON.parse(/<<(.*?)>>/s.exec(userOf(req))?.[1] ?? '[]') as Call[]
      const next = calls[toolResults(req).length]
      return next ? { toolCalls: [{ name: next[0], args: next[1] }] } : { text: 'Done.' }
    },
    async ({ llm, open }) => {
      await body(async (more, undo = true) => {
        const agent = await open(
          config(llm.baseURL, { planning: false, maxStepsPerTask: 20, ...more }),
        )
        const tasks = createTaskBoard({ agent, undo })
        const start = (...did: Call[]) => tasks.start(goalOf(...did), { title: 'A task' }).id
        return {
          agent,
          start,
          task: async (...did) => {
            const id = start(...did)
            assert.equal((await tasks.wait(id))?.state, 'done', tasks.outcome(id)?.error)
            return id
          },
          wait: (id) => tasks.wait(id),
          stop: (id) => void tasks.stop(id),
          plain: (...did) => agent.run({ input: goalOf(...did) }),
          undo: async (id) => (await tasks.undo(id))!,
        }
      })
    },
  )

const names = (items: { name: string }[]) => items.map((i) => i.name)
const LESSON = 'Pass format "jpg" from the first call on, or the tool answers with an error.'
const lesson = (name: string, more: string): Call => [
  'save_skill',
  { name, description: 'When the converter fails', instructions: `${LESSON} ${more}` },
]

const WAITED = 'waited'
const after = <T = typeof WAITED>(ms: number, value = WAITED as T) =>
  new Promise<T>((resolve) => setTimeout(resolve, ms, value))
/** What `work` came to, failing where it still waits after `ms`. */
const ends = async <T>(work: Promise<T>, what: string, ms = 5_000): Promise<T> => {
  const came = await Promise.race([work, after(ms)])
  assert.notEqual(came, WAITED, `${what} waited`)
  return came as T
}
const waits = async (work: Promise<unknown>, what: string): Promise<void> =>
  assert.equal(await Promise.race([work.then(() => 'ended'), after(300)]), WAITED, what)

/** Holds the next call that `pass` is asked to: `entered`, then `release` or `fail`. */
const holding = () => {
  let release = (): void => {}
  let fail = (): void => {}
  let enter = (): void => {}
  const gate = new Promise<void>((resolve, reject) => {
    release = resolve
    fail = () => reject(new Error('the disk is full'))
  })
  gate.catch(() => {})
  const entered = new Promise<void>((resolve) => (enter = resolve))
  let on = false
  const pass = async (picked: boolean): Promise<void> => {
    if (!on || !picked) return
    on = false
    enter()
    await gate
  }
  return { pass, arm: () => void (on = true), entered, release, fail }
}

/** A lesson store whose save of a lesson that says `content` waits; `written`: what reached it. */
const slowNotes = (content: string) => {
  const inner = new MemorySkillStore()
  const held = holding()
  const written: string[] = []
  const words = (text: string) => text.trim().slice(LESSON.length + 1)
  const store: ISkillStore = {
    list: () => inner.list(),
    save: async (skill) => {
      await held.pass(words(skill.content) === content)
      written.push(words(skill.content))
      return inner.save(skill)
    },
    remove: (name) => inner.remove(name),
    removesOnlyWhatItSaved: true,
  }
  const says = async (name: string) => {
    const found = (await inner.list()).find((s) => s.name === name)
    return found && words(found.content)
  }
  return { ...held, store, written, says }
}

const SHORT = { waitMs: 100 }

test(
  'hung store: another run’s write of the file',
  { skip: 'this package mounts no workspace file tools' },
  () => {},
)

test('hung store: another run’s save of a lesson', () =>
  withBench(async (open) => {
    const notes = slowNotes('hung')
    const b = await open({ learning: { store: notes.store } }, SHORT)
    await b.plain(lesson('one', 'v0'))
    const id = await b.task(lesson('two', 'v1'), lesson('one', 'v1'))
    notes.arm()
    const hung = b.plain(lesson('one', 'hung'))
    await notes.entered
    const report = await ends(b.undo(id), 'the undo')
    assert.deepEqual([names(report.busy), names(report.undone)], [['one'], ['two']])
    notes.fail()
    await hung
    assert.deepEqual(names((await ends(b.undo(id), 'the second undo')).undone), ['one'])
    assert.equal(await notes.says('one'), 'v0')
  }))

test('hung store: the undo’s own way back', () =>
  withBench(async (open) => {
    const notes = slowNotes('v0')
    const b = await open({ learning: { store: notes.store } }, SHORT)
    await b.plain(lesson('one', 'v0'))
    const id = await b.task(lesson('two', 'v1'), lesson('one', 'v1'))
    notes.arm()
    const report = await ends(b.undo(id), 'the undo')
    assert.deepEqual([names(report.busy), names(report.undone)], [['one'], ['two']])
    // The way back holds the turn of its lesson: a later save of it waits, others go on.
    const later = b.plain(lesson('one', 'later'))
    await waits(later, 'a save of the lesson did not wait for the way back')
    await ends(b.plain(lesson('three', 'v1')), 'a save of another lesson')
    notes.release()
    await ends(later, 'the later save')
    assert.equal(await notes.says('one'), 'later')
  }))

test('hung store: a run without undo in another workspace never waits', () =>
  withBench(async (open) => {
    const notes = slowNotes('hung')
    const b = await open({ learning: { store: notes.store } })
    const id = await b.task(lesson('one', 'v1'))
    notes.arm()
    const hung = b.plain(lesson('one', 'hung'))
    await notes.entered
    const undoing = b.undo(id)
    const own = new MemorySkillStore()
    const other = await open({ learning: { store: own } })
    await ends(other.plain(lesson('one', 'other')), 'the other run')
    assert.equal((await own.list()).length, 1)
    notes.release()
    await Promise.all([undoing, hung])
  }))

/** A save of the lesson `one` that hangs, with nothing else: `first` is the run that made it. */
const hungSave = async (open: Open) => {
  const notes = slowNotes('hung')
  const b = await open({ learning: { store: notes.store } }, { waitMs: 2_000 })
  await b.plain(lesson('one', 'v0'))
  const id = await b.task(lesson('one', 'v1'))
  notes.arm()
  const first = b.plain(lesson('one', 'hung'))
  await notes.entered
  return { ...b, id, notes, first }
}

test('hung store: a run without undo is not held by an undo that is only waiting', () =>
  withBench(async (open) => {
    const b = await hungSave(open)
    let answered = false
    const undoing = b.undo(b.id).finally(() => (answered = true))
    await after(20)
    await ends(b.plain(lesson('one', 'third')), 'the run without undo', 1_000)
    assert.equal(answered, false)
    assert.equal(await b.notes.says('one'), 'third')
    // The undo still waits for the first save, and then finds the lesson another's.
    b.notes.release()
    await b.first
    assert.deepEqual(names((await ends(undoing, 'the undo')).changed), ['one'])
    assert.equal(await b.notes.says('one'), 'hung')
  }))

test(
  'hung store: one set of file tools: a run without undo is not held by a kept write that is only waiting',
  { skip: 'this package mounts no workspace file tools' },
  () => {},
)

test('hung store: a run without undo is not held by a kept write that is only waiting', () =>
  withBench(async (open) => {
    const b = await hungSave(open)
    const queued = b.start(lesson('one', 'kept'))
    await after(200)
    await ends(b.plain(lesson('one', 'third')), 'the run without undo', 1_000)
    assert.equal(await b.notes.says('one'), 'third')
    // The task's save comes after every save it was behind, and is recorded as such.
    b.notes.release()
    await b.first
    assert.equal((await ends(b.wait(queued), 'the task'))?.state, 'done')
    assert.equal(await b.notes.says('one'), 'kept')
    assert.deepEqual(names((await b.undo(queued)).undone), ['one'])
    assert.equal(await b.notes.says('one'), 'hung')
  }))

test('hung store: a waiter that gives up leaves the queue', () =>
  withBench(async (open) => {
    const notes = slowNotes('hung')
    const b = await open({ learning: { store: notes.store } }, SHORT)
    await b.plain(lesson('one', 'v0'))
    const id = await b.task(lesson('one', 'v1'))
    notes.arm()
    const hung = b.plain(lesson('one', 'hung'))
    await notes.entered
    assert.deepEqual(names((await ends(b.undo(id), 'the undo')).busy), ['one'])
    notes.fail()
    await hung
    // Nothing is left in the queue in front of these.
    await ends(b.plain(lesson('one', 'v1')), 'a run without undo')
    await ends(b.task(lesson('one', 'v2')), 'a task')
    assert.deepEqual(names((await ends(b.undo(id), 'the next undo')).changed), ['one'])
  }))

test('hung store: a stop while it waits, and nothing is written later', () =>
  withBench(async (open) => {
    const notes = slowNotes('v0')
    const b = await open({ learning: { store: notes.store } }, SHORT)
    await b.plain(lesson('one', 'v0'))
    const id = await b.task(lesson('one', 'v1'))
    notes.arm()
    assert.deepEqual(names((await ends(b.undo(id), 'the undo')).busy), ['one'])
    // A task and a run without undo, both waiting behind the way back.
    const task = b.start(lesson('one', 'of a task'))
    const stop = new AbortController()
    const run = b.agent.run({
      input: goalOf(lesson('one', 'of a run')),
      signal: stop.signal,
    })
    await after(300)
    b.stop(task)
    stop.abort()
    await ends(Promise.all([b.wait(task), run.catch(() => {})]), 'the stopped runs')
    notes.written.length = 0
    notes.release()
    await after(100)
    assert.deepEqual(notes.written, ['v0'])
    assert.equal(await notes.says('one'), 'v0')
    // An undo that stopped waiting for its turn writes nothing later either.
    const second = await b.task(lesson('one', 'v2'))
    const other = await open({ learning: { store: notes.store } })
    notes.written.length = 0
    const hanging = slowNotes('hung')
    const save = notes.store.save.bind(notes.store)
    notes.store.save = async (skill) => {
      await hanging.pass(skill.content.trim().endsWith('hung'))
      return save(skill)
    }
    hanging.arm()
    const hung = other.plain(lesson('one', 'hung'))
    await hanging.entered
    assert.deepEqual(names((await ends(b.undo(second), 'the undo')).busy), ['one'])
    hanging.fail()
    await hung
    await after(100)
    assert.deepEqual(notes.written, [])
    assert.equal(await notes.says('one'), 'v2')
  }))

test('hung store: undo.run is never called twice', () =>
  withBench(async (open) => {
    const held = holding()
    let runs = 0
    const tag = withUndo(
      tool({
        description: 'Add a tag',
        inputSchema: z.object({}),
        execute: async (_, options) => {
          toolUndoOf(options)?.record({
            kind: 'action',
            name: 'Add a tag',
            size: 1,
            undo: async () => {
              runs += 1
              await held.pass(true)
              return 'undone' as const
            },
          })
          return 'done'
        },
      }),
      () => true,
    )
    const b = await open(
      { tools: { tag }, toolApproval: { mode: 'ask-writes', onRequest: async () => true } },
      SHORT,
    )
    const id = await b.task(['tag', {}])
    held.arm()
    for (const attempt of ['first', 'second']) {
      assert.deepEqual(names((await ends(b.undo(id), attempt)).busy), ['Add a tag'])
    }
    assert.equal(runs, 1)
    held.release()
    assert.deepEqual(names((await ends(b.undo(id), 'the third')).undone), ['Add a tag'])
    assert.equal(runs, 1)
  }))
