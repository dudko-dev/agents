import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaultLabels } from '../dist/index.js'
import {
  VOICE_TASKS_ENDED,
  voiceTaskOfApproval,
  voiceTaskPhaseOf,
  voiceTaskPhases,
  voiceTaskProgressText,
  voiceTasksNews,
  voiceTasksSummary,
  voiceTasksViewOf,
  voiceTaskStateText,
  voiceTaskTitle,
  type VoiceChatTask,
} from '../dist/voice-session.js'

const L = defaultLabels
const V = L.voice

const task = (id: string, over: Partial<VoiceChatTask> = {}): VoiceChatTask => ({
  id,
  title: `Task ${id}`,
  state: 'running',
  createdAt: 0,
  waiting: false,
  approvals: [],
  progress: { done: 0 },
  trouble: false,
  ...over,
})
const over = (id: string, finishedAt: number, more: Partial<VoiceChatTask> = {}) =>
  task(id, { state: 'done', finishedAt, ...more })
const ids = (tasks: readonly VoiceChatTask[]) => tasks.map((t) => t.id).join(' ')

test('each state has words of its own, and trouble is never plain "done"', () => {
  const cases: [Partial<VoiceChatTask>, string][] = [
    [{ state: 'queued' }, V.taskQueued],
    [{ state: 'running' }, V.taskWorking],
    [{ state: 'waiting-for-approval' }, V.taskApproval],
    [{ state: 'waiting-for-answer' }, V.taskAnswer],
    [{ state: 'done' }, V.taskDone],
    [{ state: 'done', trouble: true }, V.taskTrouble],
    [{ state: 'failed', trouble: true }, V.taskFailed],
    [{ state: 'stopped' }, V.taskStopped],
  ]
  const words = cases.map(([of]) => voiceTaskStateText(voiceTaskPhaseOf(task('a', of)), L))
  assert.deepEqual(
    words,
    cases.map(([, text]) => text),
  )
  assert.equal(new Set(words).size, cases.length)
})

test('a stopped task says so until it is over', () => {
  const stopping = new Set(['a'])
  for (const state of ['queued', 'running', 'waiting-for-approval'] as const)
    assert.equal(voiceTaskPhaseOf(task('a', { state }), stopping), 'stopping')
  assert.equal(voiceTaskPhaseOf(task('b'), stopping), 'working')
  // It may have ended by itself first.
  assert.equal(voiceTaskPhaseOf(task('a', { state: 'done' }), stopping), 'done')
  assert.equal(voiceTaskPhaseOf(task('a', { state: 'stopped' }), stopping), 'stopped')
})

test('the order: what waits for the person, running, queued, ended with the newest first', () => {
  const { shown, folded } = voiceTasksViewOf([
    over('old', 10),
    task('q', { state: 'queued' }),
    task('r1'),
    over('new', 20),
    task('ask', { state: 'waiting-for-answer' }),
    task('r2'),
    task('allow', { state: 'waiting-for-approval' }),
  ])
  assert.equal(ids(shown), 'ask allow r1 r2 q new old')
  assert.equal(folded.length, 0)
})

test('ended ones fold after a few; one that failed never does', () => {
  const { shown, folded } = voiceTasksViewOf([
    over('failed', 1, { state: 'failed' }),
    over('trouble', 2, { trouble: true }),
    over('stopped with trouble', 3, { state: 'stopped', trouble: true }),
    over('stopped', 4, { state: 'stopped' }),
    over('done', 5),
    ...[6, 7, 8].map((n) => over(`n${n}`, n)),
    task('live'),
  ])
  assert.equal(VOICE_TASKS_ENDED, 3)
  assert.equal(ids(shown), 'live n8 n7 n6 stopped with trouble trouble failed')
  assert.equal(ids(folded), 'done stopped')
})

test('how far it is, when that is known', () => {
  const text = (done: number, planned?: number) =>
    voiceTaskProgressText({ progress: { done, planned } }, L)
  assert.equal(text(0), '')
  assert.equal(text(2), '2 steps done')
  assert.equal(text(0, 4), '0 of 4 steps')
  assert.equal(text(2, 5), '2 of 5 steps')
  // A plan made shorter on the way.
  assert.equal(text(5, 3), '3 of 3 steps')
})

test('the line: what goes on, and what went wrong; the rest once nothing goes on', () => {
  const some = [
    task('a'),
    task('b'),
    task('c', { state: 'waiting-for-approval' }),
    over('d', 1),
    over('e', 1, { state: 'failed' }),
  ]
  assert.equal(voiceTasksSummary(some.slice(0, 4), L), '2 working, 1 needs you')
  assert.equal(voiceTasksSummary(some, L), '2 working, 1 needs you, 1 failed')
  assert.equal(
    voiceTasksSummary([over('a', 1), over('b', 1, { trouble: true }), over('c', 1)], L),
    '1 with problems, 2 done',
  )
  assert.equal(voiceTasksSummary([], L), '')
})

test('a title is one line', () => {
  assert.equal(voiceTaskTitle({ title: ' Sales\n report\t2026 ' }), 'Sales report 2026')
})

test('a request belongs to the task it names, else to the one that holds it', () => {
  const approval = {
    id: 'r1',
    name: 'fs_write',
    input: {},
    readOnly: false,
    status: 'pending' as const,
  }
  const tasks = [task('a'), task('b', { approvals: [approval] })]
  assert.equal(voiceTaskOfApproval(tasks, { id: 'x', taskId: 'a' })?.id, 'a')
  assert.equal(voiceTaskOfApproval(tasks, { id: 'r1' })?.id, 'b')
  assert.equal(voiceTaskOfApproval(tasks, { id: 'x' }), undefined)
  assert.equal(voiceTaskOfApproval(tasks, undefined), undefined)
})

test('a screen reader is told of a change of state, not of a step', () => {
  const before = voiceTaskPhases([task('a'), task('b')])
  const further = [task('a', { progress: { done: 3, planned: 4 } }), task('b')]
  assert.equal(voiceTasksNews(before, further, L), '')
  assert.equal(
    voiceTasksNews(before, [over('a', 1, { trouble: true }), task('b'), task('c')], L),
    `Task a: ${V.taskTrouble}. Task c: ${V.taskWorking}`,
  )
  assert.equal(voiceTasksNews(before, further, L, new Set(['b'])), `Task b: ${V.taskStopping}`)
})

test('another request of a task that waits already is told too', () => {
  const asks = (...of: string[]) => [
    task('a', {
      state: 'waiting-for-approval',
      waiting: true,
      approvals: of.map((id) => ({
        id,
        name: 'x',
        input: {},
        readOnly: false,
        status: 'pending' as const,
      })),
    }),
  ]
  const before = voiceTaskPhases(asks('r1'))
  assert.equal(voiceTasksNews(before, asks('r1'), L), '')
  assert.equal(voiceTasksNews(before, asks('r2'), L), `Task a: ${V.taskApproval}`)
})

test('the line counts a task that needs an answer with those that need approval', () => {
  const waits = (id: string, state: 'waiting-for-answer' | 'waiting-for-approval') =>
    task(id, { state, waiting: true })
  assert.equal(voiceTasksSummary([waits('a', 'waiting-for-answer')], L), V.tasksNeedYou(1))
  assert.equal(
    voiceTasksSummary([waits('a', 'waiting-for-answer'), waits('b', 'waiting-for-approval')], L),
    V.tasksNeedYou(2),
  )
})
