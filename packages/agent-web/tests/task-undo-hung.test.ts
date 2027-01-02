import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createAgent,
  createFileTools,
  createTaskBoard,
  MemorySkillStore,
  VirtualFileSystem,
  type BrowserAgentConfig,
  type SkillStore,
  type TaskBoardOptions,
  type TaskUndoReport,
} from '../dist/index.js'
import { createHostSettings } from '../dist/host-settings.js'
import { scriptedModel, stageOf, type CallInfo } from './helpers/scripted-model.ts'

// A store that hangs, and what an undo, a task and a run without undo do meanwhile. The Node, Dart
// and Rust cores have the same table under the same names (their `task_undo` / `undo` tests).

type Call = [name: string, args: unknown]

const goalOf = (...calls: Call[]): string => `<<${JSON.stringify(calls)}>>`

const model = () =>
  scriptedModel((info: CallInfo) => {
    if (stageOf(info) !== 'executor') return { text: 'Done.' }
    const calls = JSON.parse(/<<(.*?)>>/s.exec(info.user)?.[1] ?? '[]') as Call[]
    const next = calls[info.toolResults]
    return next ? { toolCalls: [{ name: next[0], args: next[1] }] } : { text: 'Done.' }
  })

/** An agent with the file tools of `vfs` (`fs_`, and `docs_` and `own_` over the same), on a board. */
const bench = async (
  options: {
    config?: Partial<BrowserAgentConfig>
    undo?: TaskBoardOptions['undo']
    vfs?: VirtualFileSystem
  } = {},
) => {
  const vfs = options.vfs ?? new VirtualFileSystem({ memory: true })
  const agent = await createAgent({
    model: model().model,
    planning: false,
    ...options.config,
    tools: {
      ...createFileTools(vfs),
      // The tools of one set write a path one at a time: a run of its own has a set of its own.
      ...createFileTools(vfs, { prefix: 'docs_' }),
      ...createFileTools(vfs, { prefix: 'own_' }),
      ...options.config?.tools,
    },
    maxStepsPerTask: 20,
  })
  const tasks = createTaskBoard({ agent, undo: options.undo ?? true })
  const start = (...did: Call[]): string => tasks.start(goalOf(...did), { title: 'A task' }).id
  /** A task that ran: its id. */
  const task = async (...did: Call[]): Promise<string> => {
    const id = start(...did)
    assert.equal((await tasks.wait(id))?.state, 'done', JSON.stringify(tasks.outcome(id)?.error))
    return id
  }
  /** A run with no journal. */
  const plain = (...did: Call[]) => agent.run(goalOf(...did))
  const undo = async (id: string): Promise<TaskUndoReport> => (await tasks.undo(id))!
  const text = async (path: string) => (await vfs.read(path))?.content
  return { agent, vfs, tasks, start, task, plain, undo, text }
}

const write = (path: string, content: string, set = 'fs'): Call => [
  `${set}_write`,
  { path, content },
]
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

/** The write of `content` to `vfs` waits; `written`: every text that reached it. */
const slowDisk = (vfs: VirtualFileSystem, content: string) => {
  const held = holding()
  const written: string[] = []
  const put = vfs.write.bind(vfs)
  vfs.write = async (path, text, options) => {
    await held.pass(text === content)
    written.push(String(text))
    return put(path, text, options)
  }
  return { ...held, written }
}

/** A lesson store whose save of a lesson that says `content` waits. */
const slowNotes = (content: string) => {
  const inner = new MemorySkillStore()
  const held = holding()
  const store: SkillStore = {
    list: () => inner.list(),
    save: async (skill) => {
      await held.pass(skill.content.endsWith(content))
      return inner.save(skill)
    },
    remove: (name) => inner.remove(name),
    removesOnlyWhatItSaved: true,
  }
  const says = async (name: string) =>
    (await inner.list()).find((s) => s.name === name)?.content.slice(LESSON.length + 1)
  return { ...held, store, says }
}

const SHORT = { waitMs: 100 }

test('hung store: another run’s write of the file', async () => {
  const b = await bench({ undo: SHORT })
  await b.vfs.write('/a.md', 'v0')
  const id = await b.task(write('/b.md', 'new'), write('/a.md', 'v1'))
  const disk = slowDisk(b.vfs, 'hung')
  disk.arm()
  const hung = b.plain(write('/a.md', 'hung', 'docs'))
  await disk.entered
  const report = await ends(b.undo(id), 'the undo')
  assert.deepEqual([names(report.busy), names(report.undone)], [['/a.md'], ['/b.md']])
  disk.fail()
  await hung
  assert.deepEqual(names((await ends(b.undo(id), 'the second undo')).undone), ['/a.md'])
  assert.equal(await b.text('/a.md'), 'v0')
})

test('hung store: another run’s save of a lesson', async () => {
  const notes = slowNotes('hung')
  const b = await bench({ undo: SHORT, config: { learning: { store: notes.store } } })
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
})

test('hung store: the undo’s own way back', async () => {
  const b = await bench({ undo: SHORT })
  await b.vfs.write('/a.md', 'v0')
  const id = await b.task(write('/b.md', 'new'), write('/a.md', 'v1'))
  const disk = slowDisk(b.vfs, 'v0')
  disk.arm()
  const report = await ends(b.undo(id), 'the undo')
  assert.deepEqual([names(report.busy), names(report.undone)], [['/a.md'], ['/b.md']])
  // The way back holds the turn of its file: a later write of it waits, others go on.
  const later = b.plain(write('/a.md', 'later', 'docs'))
  await waits(later, 'a write of the file did not wait for the way back')
  await ends(b.plain(write('/c.md', 'c', 'own')), 'a write of another file')
  disk.release()
  await ends(later, 'the later write')
  assert.equal(await b.text('/a.md'), 'later')
})

test('hung store: a run without undo in another workspace never waits', async () => {
  const notes = slowNotes('hung')
  const b = await bench({ config: { learning: { store: notes.store } } })
  await b.vfs.write('/a.md', 'v0')
  const id = await b.task(write('/a.md', 'v1'), lesson('one', 'v1'))
  const disk = slowDisk(b.vfs, 'hung')
  disk.arm()
  notes.arm()
  const hung = [b.plain(write('/a.md', 'hung', 'docs')), b.plain(lesson('one', 'hung'))]
  await Promise.all([disk.entered, notes.entered])
  const undoing = b.undo(id)
  const own = new MemorySkillStore()
  const other = await bench({ undo: true, config: { learning: { store: own } } })
  await ends(other.plain(write('/a.md', 'other'), lesson('one', 'other')), 'the other run')
  assert.equal(await other.text('/a.md'), 'other')
  assert.equal((await own.list()).length, 1)
  disk.release()
  notes.release()
  await Promise.all([undoing, ...hung])
})

/** A write of `a.md` that hangs, with nothing else: `first` is the run that made it. */
const hungWrite = async () => {
  const b = await bench({ undo: { waitMs: 2_000 } })
  await b.vfs.write('/a.md', 'v0')
  const id = await b.task(write('/a.md', 'v1'))
  const disk = slowDisk(b.vfs, 'hung')
  disk.arm()
  const first = b.plain(write('/a.md', 'hung'))
  await disk.entered
  return { ...b, id, disk, first }
}

test('hung store: a run without undo is not held by an undo that is only waiting', async () => {
  const b = await hungWrite()
  let answered = false
  const undoing = b.undo(b.id).finally(() => (answered = true))
  await after(20)
  await ends(b.plain(write('/a.md', 'third', 'docs')), 'the run without undo', 1_000)
  assert.equal(answered, false)
  assert.equal(await b.text('/a.md'), 'third')
  // The undo still waits for the first write, and then finds the file another's.
  b.disk.release()
  await b.first
  assert.deepEqual(names((await ends(undoing, 'the undo')).changed), ['/a.md'])
  assert.equal(await b.text('/a.md'), 'hung')
})

test('hung store: a run without undo is not held by a kept write that is only waiting', async () => {
  const b = await hungWrite()
  const queued = b.start(write('/a.md', 'kept', 'own'))
  await after(100)
  await ends(b.plain(write('/a.md', 'third', 'docs')), 'the run without undo', 1_000)
  assert.equal(await b.text('/a.md'), 'third')
  // The task's write comes after every write it was behind, and is recorded as such.
  b.disk.release()
  await b.first
  assert.equal((await ends(b.tasks.wait(queued), 'the task'))?.state, 'done')
  assert.equal(await b.text('/a.md'), 'kept')
  assert.deepEqual(names((await b.undo(queued)).undone), ['/a.md'])
  assert.equal(await b.text('/a.md'), 'hung')
})

test('hung store: one set of file tools: a run without undo is not held by a kept write that is only waiting', async () => {
  const b = await bench({ undo: { waitMs: 2_000 } })
  await b.vfs.write('/a.md', 'v0')
  const disk = slowDisk(b.vfs, 'hung')
  disk.arm()
  // Other tools hold the turn of the file.
  const first = b.plain(write('/a.md', 'hung', 'docs'))
  await disk.entered
  // The one set both of these use: the task's write waits for its turn, the other goes.
  const queued = b.start(write('/a.md', 'kept'))
  await after(100)
  await ends(b.plain(write('/a.md', 'third')), 'the run without undo', 1_000)
  assert.deepEqual(disk.written, ['third'])
  disk.release()
  await first
  assert.equal((await ends(b.tasks.wait(queued), 'the task'))?.state, 'done')
  assert.deepEqual(disk.written, ['third', 'hung', 'kept'])
})

test('hung store: a waiter that gives up leaves the queue', async () => {
  const b = await bench({ undo: SHORT })
  await b.vfs.write('/a.md', 'v0')
  const id = await b.task(write('/a.md', 'v1'))
  const disk = slowDisk(b.vfs, 'hung')
  disk.arm()
  const hung = b.plain(write('/a.md', 'hung', 'docs'))
  await disk.entered
  assert.deepEqual(names((await ends(b.undo(id), 'the undo')).busy), ['/a.md'])
  disk.fail()
  await hung
  // Nothing is left in the queue in front of these.
  await ends(b.plain(write('/a.md', 'v1', 'own')), 'a run without undo')
  await ends(b.task(write('/a.md', 'v2')), 'a task')
  assert.deepEqual(names((await ends(b.undo(id), 'the next undo')).changed), ['/a.md'])
})

test('hung store: a stop while it waits, and nothing is written later', async () => {
  const b = await bench({ undo: SHORT })
  await b.vfs.write('/a.md', 'v0')
  const id = await b.task(write('/a.md', 'v1'))
  const disk = slowDisk(b.vfs, 'v0')
  disk.arm()
  assert.deepEqual(names((await ends(b.undo(id), 'the undo')).busy), ['/a.md'])
  // A task and a run without undo, both waiting behind the way back.
  const task = b.start(write('/a.md', 'of a task', 'docs'))
  const stop = new AbortController()
  const run = b.agent.run(goalOf(write('/a.md', 'of a run', 'own')), { signal: stop.signal })
  await after(200)
  b.tasks.stop(task)
  stop.abort()
  await ends(Promise.all([b.tasks.wait(task), run]), 'the stopped runs')
  disk.release()
  await after(100)
  assert.deepEqual(disk.written, ['v0'])
  assert.equal(await b.text('/a.md'), 'v0')
  // An undo that stopped waiting for its turn writes nothing later either.
  const second = await b.task(write('/a.md', 'v2'))
  const other = slowDisk(b.vfs, 'hung')
  other.arm()
  const hung = b.plain(write('/a.md', 'hung', 'docs'))
  await other.entered
  assert.deepEqual(names((await ends(b.undo(second), 'the undo')).busy), ['/a.md'])
  other.fail()
  await hung
  await after(100)
  assert.equal(await b.text('/a.md'), 'v2')
})

test('hung store: undo.run is never called twice', async () => {
  const list: string[] = []
  const held = holding()
  let runs = 0
  const settings = createHostSettings({
    actions: [
      {
        id: 'add_tag',
        label: 'Add a tag',
        input: { tag: { type: 'string' } },
        run: ({ tag }) => {
          list.push(String(tag))
          return { status: 'done' as const }
        },
        undo: {
          state: ({ tag }) => (list.includes(String(tag)) ? 'applied' : 'undone'),
          run: async ({ tag }) => {
            runs += 1
            await held.pass(true)
            list.splice(list.lastIndexOf(String(tag)), 1)
          },
        },
      },
    ],
  })
  const b = await bench({
    undo: SHORT,
    config: {
      tools: settings.tools,
      toolApproval: { mode: 'ask-writes', onRequest: () => true },
    },
  })
  const id = await b.task(['run_app_action', { action: 'add_tag', tag: 'x' }])
  held.arm()
  for (const attempt of ['first', 'second']) {
    assert.deepEqual(names((await ends(b.undo(id), attempt)).busy), ['Add a tag'])
  }
  assert.equal(runs, 1)
  held.release()
  assert.deepEqual(names((await ends(b.undo(id), 'the third')).undone), ['Add a tag'])
  assert.deepEqual([runs, list], [1, []])
})
