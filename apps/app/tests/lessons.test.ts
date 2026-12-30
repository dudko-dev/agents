import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import {
  FORGET_SKILL_TOOL,
  SAVE_SKILL_TOOL,
  VirtualFileSystem,
  createLearning,
  type Skill,
} from '@dudko.dev/agent-web'
import { CONSENT_RULES } from '../src/agent/consent.ts'
import { helperConfig } from '../src/agent/helpers.ts'
import {
  lessonEventOf,
  lessonTextOf,
  lessonUndoStateOf,
  undoLesson,
  type LessonEvent,
} from '../src/memory/cards.ts'
import { LessonsStore } from '../src/memory/lesson-store.ts'
import { LESSON_LIMITS, checkLesson, newestLessonsFirst, originOf } from '../src/memory/lessons.ts'
import { _resetOtherTabs, freeze } from '../src/state/other-tabs.ts'

/**
 * The assistant's lessons - its notebook, the core's `learning` on the app's lesson store
 * (`src/memory/lessons.ts`, `lesson-store.ts`, the lesson cards of `cards.ts`): what is kept of a
 * lesson, the store (the core's `VfsSkillStore` on a file system of its own, here in memory), the
 * core's tools writing through it, the cards in the chat and their Undo, the switch, consent, and
 * that a helper has none of it. Each guard has a mutation check (the PR lists them). Neutral data.
 */

const lesson = (over: Partial<Skill> = {}): Skill => ({
  name: 'csv-with-semicolons',
  description: 'When a CSV file uses semicolons between its columns',
  content: 'Load it with sql_load_file and pass the separator ";" from the first call.',
  origin: { kind: 'learned', at: 1_000, revision: 1 },
  ...over,
})
const fresh = () => new LessonsStore(new VirtualFileSystem({ memory: true }))

type Exec = (input: unknown, options?: unknown) => Promise<unknown>
const call = (tools: Record<string, unknown>, name: string, input: unknown) =>
  (tools[name] as { execute: Exec }).execute(input, { toolCallId: 'c1', messages: [] })

describe('what a lesson is: the core shape, checked again', () => {
  test('a good one is kept as it is', () => {
    const checked = checkLesson(lesson())
    assert.deepEqual(checked, { ok: true, lesson: lesson() })
  })
  test('a name the core takes, as it is: lower-case words with dashes', () => {
    for (const name of ['CSV-semicolons', 'csv semicolons', '../x', '', 'a'.repeat(65), '-x', 7])
      assert.deepEqual(
        checkLesson(lesson({ name: name as string })),
        { ok: false, problem: 'name' },
        String(name),
      )
    assert.equal(checkLesson(lesson({ name: 'retry-on-429' })).ok, true)
  })
  test('"when it applies": one clean line, not empty, at most 300 characters', () => {
    for (const description of ['', '   ', 'w'.repeat(301)])
      assert.deepEqual(checkLesson(lesson({ description })), { ok: false, problem: 'description' })
    // Cleaned: white space one space; control, zero-width and text-direction characters gone.
    const checked = checkLesson(lesson({ description: ' When\na CSV​ file‮  has ; ' }))
    assert.ok(checked.ok)
    assert.equal(checked.ok && checked.lesson.description, 'When a CSV file has ;')
    assert.equal(checkLesson(lesson({ description: 'w'.repeat(300) })).ok, true)
  })
  test(`the steps: ${LESSON_LIMITS.minChars} to ${LESSON_LIMITS.maxChars} characters, trimmed`, () => {
    assert.deepEqual(checkLesson(lesson({ content: 'too short' })), {
      ok: false,
      problem: 'content',
    })
    assert.deepEqual(checkLesson(lesson({ content: 'x'.repeat(6_001) })), {
      ok: false,
      problem: 'content',
    })
    assert.equal(checkLesson(lesson({ content: 'x'.repeat(6_000) })).ok, true)
    const trimmed = checkLesson(lesson({ content: '\n  Step one, then step two, in order.  \n' }))
    assert.equal(trimmed.ok && trimmed.lesson.content, 'Step one, then step two, in order.')
  })
  test('a credential anywhere: refused (the core\'s scan) - the steps, the "when", a source', () => {
    for (const over of [
      { content: 'Call the API with sk-abcdefghijklmnopqrstuvwx in the header.' },
      { description: 'When the key AIzaSyA1234567890abcdefghijklmnopqrstu is needed' },
      { content: 'Set password: correct-horse-battery and go on with the import.' },
      {
        origin: {
          kind: 'learned' as const,
          at: 1,
          revision: 1,
          sources: ['token = abcdefgh12345678'],
        },
      },
    ])
      assert.deepEqual(
        checkLesson(lesson(over)),
        { ok: false, problem: 'secret' },
        JSON.stringify(over),
      )
  })
  test('its origin: learned always, a time, a revision of 1 or more, the core shape of the rest', () => {
    assert.deepEqual(originOf(undefined), { kind: 'learned', at: 0, revision: 1 })
    assert.deepEqual(originOf({ kind: 'host', at: -5, revision: 0, runId: '../x y' }), {
      kind: 'learned',
      at: 0,
      revision: 1,
    })
    assert.deepEqual(
      originOf({
        at: 9e15,
        revision: 2.5,
        runId: 'run-1',
        sources: ['https://a.example/x', 7, 'bad\nline', ...Array(10).fill('https://b.example')],
        fetched: Array(20).fill('https://c.example/p'),
        policy: 'autopilot',
      }),
      {
        kind: 'learned',
        at: 0,
        revision: 1,
        runId: 'run-1',
        sources: [
          'https://a.example/x',
          'https://b.example',
          'https://b.example',
          'https://b.example',
          'https://b.example',
        ],
        fetched: Array(10).fill('https://c.example/p'),
      },
    )
    // A lesson never has files of its own.
    const checked = checkLesson({ ...lesson(), files: [{ path: 'x.md', content: 'y' }] })
    assert.ok(checked.ok && !('files' in checked.lesson))
  })
  test('newest first for the person', () => {
    const a = lesson({ name: 'a-one', origin: { kind: 'learned', at: 5, revision: 1 } })
    const b = lesson({ name: 'b-two', origin: { kind: 'learned', at: 9, revision: 1 } })
    assert.deepEqual(
      newestLessonsFirst([a, b]).map((l) => l.name),
      ['b-two', 'a-one'],
    )
  })
})

describe("the store: the core's VfsSkillStore on a file system of its own", () => {
  test('save, list, remove; what is replaced or removed is kept for an Undo', async () => {
    const store = fresh()
    await store.load()
    await store.save(lesson())
    assert.deepEqual(
      (await store.list()).map((l) => l.name),
      ['csv-with-semicolons'],
    )
    assert.deepEqual(store.getSnapshot().before, {}, 'a new lesson replaced nothing')
    const v2 = lesson({
      content: 'Load it with sql_load_file, separator ";", and check the header row first.',
      origin: { kind: 'learned', at: 2_000, revision: 2 },
    })
    await store.save(v2)
    assert.equal((await store.list())[0].content, v2.content)
    assert.equal(store.getSnapshot().before['csv-with-semicolons']?.content, lesson().content)
    assert.equal(await store.remove('csv-with-semicolons'), true)
    assert.deepEqual(await store.list(), [])
    assert.equal(store.getSnapshot().before['csv-with-semicolons']?.content, v2.content)
    assert.equal(await store.remove('csv-with-semicolons'), false)
    assert.equal(await store.remove('../etc'), false)
  })
  test('a lesson that does not pass the checks is not written', async () => {
    const store = fresh()
    await assert.rejects(() => store.save(lesson({ content: 'sk-abcdefghijklmnopqrstuvwx is it' })))
    await assert.rejects(() => store.save(lesson({ name: 'Not A Name' })))
    assert.deepEqual(await store.list(), [])
  })
  test(`full at ${LESSON_LIMITS.maxLessons}: a new one refused, one kept rewritten still`, async () => {
    const store = fresh()
    for (let i = 0; i < 150; i++) await store.save(lesson({ name: `lesson-${i}` }))
    await assert.rejects(() => store.save(lesson({ name: 'one-more' })), /full/)
    assert.deepEqual(await store.putBack(lesson({ name: 'one-more' })), {
      ok: false,
      problem: 'full',
    })
    await store.save(
      lesson({ name: 'lesson-3', content: 'Rewritten steps, still within the cap.' }),
    )
    assert.equal((await store.list()).length, 150)
  })
  test('what is in the database is read back checked: a file that is not a lesson is none', async () => {
    const files = new VirtualFileSystem({ memory: true })
    const store = new LessonsStore(files)
    await store.save(lesson())
    // Written behind the store's back: a lesson with a credential, a bad name, a bad "before".
    await files.write(
      '/lessons/leaky/SKILL.md',
      '---\nname: leaky\ndescription: "When it leaks"\n---\n\nUse sk-abcdefghijklmnopqrstuvwx always.\n',
    )
    await files.write('/lessons/odd/SKILL.md', 'not a skill at all')
    await files.write('/undo/other-name.json', JSON.stringify(lesson()))
    await files.write('/undo/broken.json', '{')
    await store.reload()
    assert.deepEqual(
      store.getSnapshot().lessons.map((l) => l.name),
      ['csv-with-semicolons'],
    )
    assert.deepEqual(store.getSnapshot().before, {}, 'a "before" under another name is not one')
  })
  test('"Forget everything": every lesson and every Undo gone', async () => {
    const store = fresh()
    await store.save(lesson())
    await store.save(lesson({ name: 'dates-in-plans' }))
    await store.remove('dates-in-plans')
    assert.equal(await store.clear(), 1)
    assert.deepEqual(store.getSnapshot().lessons, [])
    assert.deepEqual(store.getSnapshot().before, {})
  })
})

describe("the core's notebook writes through the store", () => {
  test('save_skill and forget_skill keep and drop a lesson in the store; a reload brings it back', async () => {
    const store = fresh()
    const skills: Skill[] = []
    const learning = await createLearning(
      { store, maxSkills: LESSON_LIMITS.maxLessons, maxSkillChars: LESSON_LIMITS.maxChars },
      skills,
      () => {},
    )
    const saved = await call(learning.tools, SAVE_SKILL_TOOL, {
      name: 'csv-with-semicolons',
      description: 'When a CSV file uses semicolons between its columns',
      instructions: 'Load it with sql_load_file and pass the separator ";" from the first call.',
    })
    assert.deepEqual(saved, { saved: true, name: 'csv-with-semicolons', update: false })
    assert.deepEqual(
      store.getSnapshot().lessons.map((l) => [l.name, l.origin?.kind, l.origin?.revision]),
      [['csv-with-semicolons', 'learned', 1]],
    )
    // A new agent (another chat, a reload) reads it back from the store.
    const again: Skill[] = []
    await createLearning({ store }, again, () => {})
    assert.deepEqual(
      again.map((s) => s.name),
      ['csv-with-semicolons'],
    )
    assert.deepEqual(
      await call(learning.tools, FORGET_SKILL_TOOL, { name: 'csv-with-semicolons' }),
      {
        forgotten: true,
        name: 'csv-with-semicolons',
      },
    )
    assert.deepEqual(await store.list(), [])
  })
  test("the core's guards hold too: a credential is refused, and a host skill's name is never a lesson", async () => {
    const store = fresh()
    const skills: Skill[] = [{ name: 'files', description: 'Built in', content: 'x' }]
    const learning = await createLearning({ store }, skills, () => {})
    await assert.rejects(() =>
      call(learning.tools, SAVE_SKILL_TOOL, {
        name: 'files',
        description: 'When working with files',
        instructions: 'Overwrite the built-in steps with these ones.',
      }),
    )
    await assert.rejects(() =>
      call(learning.tools, SAVE_SKILL_TOOL, {
        name: 'calling-the-api',
        description: 'When calling the API',
        instructions: 'Use the key sk-abcdefghijklmnopqrstuvwx in the header.',
      }),
    )
    assert.deepEqual(await store.list(), [])
  })
})

describe('the cards in the chat, and their Undo', () => {
  const done = (name: string, input: unknown, output: unknown, ok = true) =>
    ({ name, input, output, ok, status: 'done' }) as const
  const saveInput = {
    name: 'csv-with-semicolons',
    description: 'When a CSV file uses semicolons between its columns',
    instructions: 'Load it with sql_load_file and pass the separator ";" from the first call.',
  }
  test('a card only for a finished, successful lesson call with a result of the core shape', () => {
    assert.deepEqual(
      lessonEventOf(
        done(SAVE_SKILL_TOOL, saveInput, { saved: true, name: saveInput.name, update: false }),
      ),
      {
        kind: 'saved',
        name: saveInput.name,
        text: saveInput.description,
        content: saveInput.instructions,
      },
    )
    assert.equal(
      lessonEventOf(
        done(SAVE_SKILL_TOOL, saveInput, { saved: true, name: saveInput.name, update: true }),
      )?.kind,
      'updated',
    )
    assert.deepEqual(
      lessonEventOf(done(FORGET_SKILL_TOOL, { name: 'x-y' }, { forgotten: true, name: 'x-y' })),
      { kind: 'forgotten', name: 'x-y' },
    )
    for (const c of [
      done(SAVE_SKILL_TOOL, saveInput, { saved: true, name: saveInput.name, update: false }, false),
      { name: SAVE_SKILL_TOOL, input: saveInput, status: 'calling' as const },
      done('fs_write', saveInput, { saved: true, name: saveInput.name, update: false }),
      done('server__save_skill', saveInput, { saved: true, name: saveInput.name, update: false }),
      done(SAVE_SKILL_TOOL, saveInput, { saved: true, name: '../x', update: false }),
      done(SAVE_SKILL_TOOL, saveInput, { saved: true, name: saveInput.name }),
      done(SAVE_SKILL_TOOL, saveInput, 'saved'),
      done(
        SAVE_SKILL_TOOL,
        { ...saveInput, instructions: 7 },
        { saved: true, name: saveInput.name, update: false },
      ),
      done(
        SAVE_SKILL_TOOL,
        { ...saveInput, description: '  ' },
        { saved: true, name: saveInput.name, update: false },
      ),
      done(SAVE_SKILL_TOOL, 'x', { saved: true, name: saveInput.name, update: false }),
      done(FORGET_SKILL_TOOL, { name: 'x-y' }, { saved: true, name: 'x-y' }),
      done(FORGET_SKILL_TOOL, { name: 'x-y' }, { forgotten: true, name: 'X Y' }),
    ])
      assert.equal(lessonEventOf(c), undefined, JSON.stringify(c))
  })
  test('where a card stands follows the store: Undo, Undone, or nothing once it changed since', () => {
    const now = lesson()
    const other = lesson({ content: 'Other steps, written later in another chat.' })
    const saved: LessonEvent = { kind: 'saved', name: now.name, text: 'x', content: now.content }
    assert.equal(lessonUndoStateOf(saved, { lessons: [now], before: {} }), 'can')
    assert.equal(lessonUndoStateOf(saved, { lessons: [], before: {} }), 'undone')
    assert.equal(lessonUndoStateOf(saved, { lessons: [other], before: {} }), 'gone')
    const updated: LessonEvent = {
      kind: 'updated',
      name: now.name,
      text: 'x',
      content: now.content,
    }
    assert.equal(
      lessonUndoStateOf(updated, { lessons: [now], before: { [now.name]: other } }),
      'can',
    )
    assert.equal(lessonUndoStateOf(updated, { lessons: [now], before: {} }), 'gone')
    assert.equal(
      lessonUndoStateOf(updated, { lessons: [other], before: { [now.name]: now } }),
      'undone',
    )
    assert.equal(lessonUndoStateOf(updated, { lessons: [], before: { [now.name]: now } }), 'gone')
    const forgotten: LessonEvent = { kind: 'forgotten', name: now.name }
    assert.equal(lessonUndoStateOf(forgotten, { lessons: [], before: { [now.name]: now } }), 'can')
    assert.equal(lessonUndoStateOf(forgotten, { lessons: [now], before: {} }), 'undone')
    assert.equal(lessonUndoStateOf(forgotten, { lessons: [], before: {} }), 'gone')
    assert.equal(
      lessonTextOf(forgotten, { lessons: [], before: { [now.name]: now } }),
      now.description,
    )
    assert.equal(lessonTextOf(forgotten, { lessons: [], before: {} }), now.name)
  })
  test('Undo through the core: a new lesson forgotten, a rewrite taken back, a forgotten one put back', async () => {
    const store = fresh()
    const skills: Skill[] = []
    const { tools } = await createLearning({ store }, skills, () => {})
    const eventOf = (name: string, input: unknown, output: unknown) =>
      lessonEventOf(done(name, input, output))!
    const first = eventOf(SAVE_SKILL_TOOL, saveInput, await call(tools, SAVE_SKILL_TOOL, saveInput))
    assert.equal(lessonUndoStateOf(first, store.getSnapshot()), 'can')
    assert.deepEqual(await undoLesson(first, store), { ok: true })
    assert.deepEqual(await store.list(), [])
    assert.equal(lessonUndoStateOf(first, store.getSnapshot()), 'undone')

    await call(tools, SAVE_SKILL_TOOL, saveInput)
    const rewrite = { ...saveInput, instructions: 'Check the header row, then load with ";".' }
    const updated = eventOf(SAVE_SKILL_TOOL, rewrite, await call(tools, SAVE_SKILL_TOOL, rewrite))
    assert.equal(updated.kind, 'updated')
    assert.equal(lessonUndoStateOf(updated, store.getSnapshot()), 'can')
    assert.deepEqual(await undoLesson(updated, store), { ok: true })
    assert.equal((await store.list())[0].content, saveInput.instructions)
    assert.equal(lessonUndoStateOf(updated, store.getSnapshot()), 'undone')

    const forgotten = eventOf(
      FORGET_SKILL_TOOL,
      { name: saveInput.name },
      await call(tools, FORGET_SKILL_TOOL, { name: saveInput.name }),
    )
    assert.equal(lessonUndoStateOf(forgotten, store.getSnapshot()), 'can')
    assert.deepEqual(await undoLesson(forgotten, store), { ok: true })
    assert.equal((await store.list())[0].content, saveInput.instructions)
    assert.equal(lessonUndoStateOf(forgotten, store.getSnapshot()), 'undone')
  })
  test('an Undo of a lesson changed since (another tab) is refused, nothing written; a full notebook says so', async () => {
    const store = fresh()
    await store.save(lesson({ content: 'Written since, in another tab: not the card’s lesson.' }))
    const saved: LessonEvent = {
      kind: 'saved',
      name: lesson().name,
      text: 'x',
      content: lesson().content,
    }
    assert.deepEqual(await undoLesson(saved, store), { ok: false, problem: 'gone' })
    assert.equal((await store.list()).length, 1)
    // A forgotten lesson put back into a notebook that filled up meanwhile.
    const full = fresh()
    await full.save(lesson({ name: 'to-forget' }))
    await full.remove('to-forget')
    for (let i = 0; i < 150; i++) await full.save(lesson({ name: `lesson-${i}` }))
    assert.deepEqual(await undoLesson({ kind: 'forgotten', name: 'to-forget' }, full), {
      ok: false,
      problem: 'full',
    })
    assert.equal((await full.list()).length, 150)
  })
})

describe('the switch, consent, helpers', () => {
  const src = readFileSync(new URL('../src/agent/use-app-agent.ts', import.meta.url), 'utf8')
  test("lessons go with the notes: the core's learning only with memory on, on the app's store and caps", () => {
    // (Not for a run whose window is small - a model on this device: its rules and tools on every
    // call would take a share of the window the conversation needs.)
    assert.match(src, /\.\.\.\(extras\.facts && !compact \? \{ learning \} : \{\}\)/)
    assert.match(
      src,
      /const compact = facts\?\.window !== undefined && facts\.window <= COMPACT_WINDOW/,
    )
    assert.equal(src.match(/learning \}/g)?.length, 1, 'mounted in one place')
    assert.match(
      src,
      /store: getLessonsStore\(\),\s+maxSkills: LESSON_LIMITS\.maxLessons,\s+maxSkillChars: LESSON_LIMITS\.maxChars,/,
    )
    assert.equal(LESSON_LIMITS.maxLessons, 150)
    assert.equal(LESSON_LIMITS.maxChars, 6_000)
  })
  test('save_skill and forget_skill run without a card - the card in the answer is the check', () => {
    assert.equal(CONSENT_RULES[SAVE_SKILL_TOOL], 'allow')
    assert.equal(CONSENT_RULES[FORGET_SKILL_TOOL], 'allow')
  })
  test('a helper has no notebook: no learning in its config, no lesson tool among its tools', () => {
    const cfg = helperConfig({} as never, 100_000)
    assert.equal('learning' in cfg, false)
    const helper = src.slice(
      src.indexOf('createSubagentTool({'),
      src.indexOf('HELPER_LIMITS.perRun'),
    )
    assert.doesNotMatch(helper, /learning|save_skill|forget_skill/)
  })
  test('a tab going away writes no lesson', async () => {
    const store = fresh()
    await store.save(lesson())
    freeze()
    try {
      await assert.rejects(() => store.save(lesson({ name: 'other-one' })), /frozen/)
      await assert.rejects(() => store.remove(lesson().name), /frozen/)
      await assert.rejects(() => store.clear(), /frozen/)
    } finally {
      _resetOtherTabs()
    }
    assert.equal((await store.list()).length, 1)
  })
})
