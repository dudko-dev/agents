import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement, Fragment } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { defaultLabels } from '../dist/index.js'
import {
  useVoiceChat,
  VoiceTasks,
  type UseVoiceChatOptions,
  type VoiceChatTask,
  type VoiceTasksProps,
  type VoiceViewState,
} from '../dist/voice.js'

// The background tasks of a conversation by voice, as markup: which rows, words and cards the
// tasks draw, and in which place. Taps, focus and layout: e2e/voice-tasks.spec.ts.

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
const request = (id: string, over: object = {}) => ({
  id,
  name: 'fs_write',
  input: { path: `${id}.md` },
  readOnly: false,
  status: 'pending' as const,
  ...over,
})
const asks = (id: string, ...approvals: ReturnType<typeof request>[]) =>
  task(id, { state: 'waiting-for-approval', waiting: true, approvals })

const list = (props: Partial<VoiceTasksProps>) =>
  renderToStaticMarkup(createElement(VoiceTasks, { tasks: [], onStop: () => {}, ...props }))

const on: VoiceViewState = {
  status: 'listening',
  working: false,
  microphone: 'on',
  reconnecting: false,
  hearing: false,
  approval: undefined,
  closing: undefined,
  error: undefined,
  elapsedSeconds: 1,
  heard: '',
  said: '',
  level: 0,
  autopilot: false,
}
const off: VoiceViewState = { ...on, status: 'idle', microphone: 'off' }
const spoken = (id: string, taskId?: string) => ({
  id,
  question: 'Create the file?',
  attempt: 0,
  strict: 'off' as const,
  waiting: true,
  ...(taskId ? { taskId } : {}),
})

const draw = (
  state: VoiceViewState,
  compact: boolean,
  options: Partial<UseVoiceChatOptions>,
): Record<'screen' | 'dock' | 'extra', string> => {
  let parts: ReturnType<ReturnType<typeof useVoiceChat>['parts']> | undefined
  renderToStaticMarkup(
    createElement(() => {
      const none = () => {}
      parts = useVoiceChat({
        state,
        onStart: none,
        onEnd: none,
        onAnswer: none,
        onStopTask: none,
        ...options,
      }).parts({ compact })
      return null
    }),
  )
  const html = (part: 'screen' | 'dock' | 'extra') =>
    renderToStaticMarkup(createElement(Fragment, null, parts![part]))
  return { screen: html('screen'), dock: html('dock'), extra: html('extra') }
}
const LIST = 'awr-voicetasklist'
const count = (html: string, what: string | RegExp) => html.split(what).length - 1

test('a row: the title, the state in words, the steps, Stop while it goes', () => {
  const html = list({
    tasks: [
      task('a', { progress: { done: 2, planned: 5 } }),
      task('b', { state: 'done', trouble: true, finishedAt: 1, progress: { done: 5, planned: 5 } }),
    ],
  })
  assert.ok(html.includes(`>${V.taskWorking}</bdi>`))
  assert.ok(html.includes(V.taskSteps(2, 5)))
  assert.ok(html.includes(`>${V.taskTrouble}</bdi>`))
  assert.ok(!html.includes(`>${V.taskDone}</bdi>`))
  assert.ok(html.includes(`aria-label="${L.stop}: Task a"`))
  assert.ok(!html.includes(`aria-label="${L.stop}: Task b"`))
  assert.ok(!list({ tasks: [task('a')], onStop: undefined }).includes('awr-voicetask__stop'))
})

test('a title is plain text, on one line', () => {
  const html = list({ tasks: [task('a', { title: '<b>One</b>\n**two**' })] })
  assert.ok(html.includes('&lt;b&gt;One&lt;/b&gt; **two**'))
})

test('a stopped task says so, and Stop does nothing more', () => {
  const html = list({ tasks: [task('a')], stopping: new Set(['a']) })
  assert.ok(html.includes(V.taskStopping))
  assert.match(html, /awr-voicetask__stop"[^>]*aria-disabled="true"/)
  // Nor is there anything left to allow.
  const asked = { tasks: [asks('a', request('r1'))], onAnswer: () => {} }
  assert.ok(list(asked).includes('awr-voiceask'))
  assert.ok(!list({ ...asked, stopping: new Set(['a']) }).includes('awr-voiceask'))
})

test('no tasks: nothing at all, in no place', () => {
  assert.equal(list({ announce: false }), '')
  for (const compact of [true, false]) {
    for (const state of [on, off]) {
      const drawn = draw(state, compact, { tasks: [] })
      const html = Object.values(drawn).join('')
      assert.ok(!html.includes(LIST))
      assert.doesNotMatch(html, /awr-voiceside|awr-voicetasks|has-tasks/)
    }
  }
})

test('the hook puts the list in each place; a host’s own takes them', () => {
  const tasks = [task('a')]
  assert.match(draw(on, true, { tasks }).screen, /awr-voicetasklist"/)
  assert.match(draw(on, false, { tasks }).extra, /awr-voiceside[^>]*><section class="awr-voicet/)
  const chat = draw(on, true, { tasks, needsChat: true })
  assert.match(chat.dock, /awr-voicetasklist is-compact/)
  assert.ok(chat.dock.includes(V.tasksWorking(1)))
  // One line, the rows behind it.
  assert.ok(!chat.dock.includes('awr-voicetask__title'))
  const own = draw(on, false, { tasks, renderTasks: () => 'mine' })
  assert.ok(own.extra.includes('mine'))
  assert.ok(!own.extra.includes(LIST))
})

test('after the conversation tasks that work say that they go on, and can be stopped', () => {
  for (const compact of [true, false]) {
    const of = (state: VoiceViewState, tasks: VoiceChatTask[]) => {
      const { dock, extra } = draw(state, compact, { tasks })
      return compact ? dock : extra
    }
    assert.ok(of(off, [task('a')]).includes(V.tasksGoOn))
    if (!compact) assert.ok(of(off, [task('a')]).includes('awr-voicetask__stop'))
    // All over: a way to put the list away, and nothing goes on.
    const over = of(off, [task('a', { state: 'done' })])
    assert.ok(!over.includes(V.tasksGoOn))
    assert.ok(over.includes('awr-voicetasklist__close'))
    assert.ok(!of(off, [task('a')]).includes('awr-voicetasklist__close'))
  }
  assert.ok(!draw(on, false, { tasks: [task('a')] }).extra.includes(V.tasksGoOn))
})

test('a request has one card, which names its task', () => {
  const tasks = [asks('a', request('r1')), asks('b', request('r2'))]
  // By its `taskId`, and without one by the request's own id.
  for (const approval of [spoken('r1', 'a'), spoken('r1')]) {
    for (const compact of [true, false]) {
      const { screen, dock, extra } = draw({ ...on, approval }, compact, { tasks })
      const html = screen + dock + extra
      const cards = html.split('<div class="awr-voiceask"').slice(1)
      const own = cards.filter((card) => card.includes('Create the file?'))
      assert.equal(own.length, 1)
      assert.ok(own[0]!.includes(V.taskOf('\u2068Task a\u2069')))
      // The task that waits beside it never shows the same request again.
      assert.equal(count(html, 'r1.md'), 0)
    }
  }
  // The chat's own run asks: no task is named.
  const run = draw({ ...on, approval: spoken('r9') }, false, { tasks })
  assert.ok(!run.dock.includes('awr-voiceask__task'))
})

test('on the screen a request nobody asks about aloud has its card in its row', () => {
  const tasks = [asks('a', request('r1'))]
  const { screen } = draw(on, true, { tasks })
  assert.equal(count(screen, '<div class="awr-voiceask"'), 1)
  assert.ok(screen.includes('r1.md'))
  // The row's title is right above it.
  assert.ok(!screen.includes('awr-voiceask__task'))
  // Nothing said aloud answers it.
  assert.ok(!screen.includes('awr-voiceask__say'))
  // Beside the transcript the chat's own card is in view.
  assert.ok(!draw(on, false, { tasks }).extra.includes('awr-voiceask'))
  // What this card cannot say whole stays with the chat's.
  for (const more of [{ skill: {} }, { app: {} }, { change: {} }, { site: {} }])
    assert.ok(
      !list({ tasks: [asks('a', request('r1', more))], onAnswer: () => {} }).includes('r1.md'),
    )
})

test('ended ones fold after a few, never one that failed', () => {
  const ended = (n: number, over: Partial<VoiceChatTask> = {}) =>
    task(`e${n}`, { state: 'done', finishedAt: n, ...over })
  const html = list({
    tasks: [ended(1, { state: 'failed' }), ended(2), ended(3), ended(4), ended(5)],
  })
  assert.ok(html.includes(V.tasksMore(1)))
  assert.ok(html.includes('Task e1'))
  assert.ok(!html.includes('Task e2'))
})

test('what no row can show brings the chat into view, and nothing else does', () => {
  const shows = (tasks: VoiceChatTask[], state = on, more: Partial<UseVoiceChatOptions> = {}) =>
    draw(state, true, { tasks, ...more }).screen !== ''
  assert.ok(shows([asks('a', request('r1')), task('b')]))
  for (const more of [{ skill: {} }, { app: {} }, { change: {} }, { site: {} }]) {
    const tasks = [task('b'), asks('a', request('r1', more))]
    assert.ok(!shows(tasks))
    // While the conversation asks about it, its own card is on the screen.
    assert.ok(shows(tasks, { ...on, approval: spoken('r1', 'a') }))
    assert.ok(!shows(tasks, { ...on, approval: spoken('r9') }))
    // A list of the host's own is the host's to judge.
    assert.ok(shows(tasks, on, { renderTasks: () => 'mine' }))
  }
  assert.ok(!shows([task('a', { state: 'waiting-for-answer', waiting: true })]))
  // Over, whatever is left in it.
  assert.ok(shows([{ ...asks('a', request('r1', { site: {} })), state: 'stopped' }]))
})

test('the card of a row: the input as the chat shows it, and that a helper asks', () => {
  const of = (over: object) => list({ tasks: [asks('a', request('r1', over))], onAnswer: () => {} })
  const long = of({ input: { code: `${'x'.repeat(250)}END${'y'.repeat(200)}` } })
  assert.ok(long.includes('xEND'))
  assert.match(long, /y\u2026<\/code>/)
  assert.ok(of({}).includes(V.allowTitle))
  const helper = of({ subagent: { id: 's', depth: 1, role: 'Editor' } })
  assert.ok(helper.includes('The helper “Editor” wants to run fs_write'))
})

test('on its own the list has its live region before the first task', () => {
  const region = '<div class="awr-voicesr" role="status" aria-live="polite"></div>'
  assert.equal(list({}), region)
  assert.ok(list({ tasks: [task('a')] }).startsWith(region))
})
