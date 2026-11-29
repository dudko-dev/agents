import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  checkAskUserAnswer,
  createAgent,
  type AgentEvent,
  type AskUserAnswer,
  type AskUserRequest,
} from '@dudko.dev/agent-web'
import {
  agentStateReducer,
  AgentChat,
  askUserOutputKept,
  askUserWith,
  createInitialAgentState,
  createQuestionQueue,
  defaultLabels,
  QUESTION_TIMEOUT_MS,
  questionChoiceOf,
  questionOtherOf,
  QuestionPrompt,
  questionTimeoutOf,
  withoutOwnWords,
  type AgentUiState,
  type PendingQuestion,
  type QuestionView,
} from '../dist/index.js'
import { scriptedModel, stageOf, type Reply } from './helpers/scripted-model.ts'

// The model asks the person (the core's ask_user, config.askUser), the React side: the queue
// useAgent hands the core as `askUser.onQuestion`, the answers the card builds (cross-checked
// against the core's own check), the reducer's `questions`, the card as markup, and - over a
// real core run with a scripted model - that what the person typed is nowhere in the view. The
// flows in a browser (click, keys, Other, Skip, the clock) are e2e/questions.spec.ts.

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el)

const request = (over: Partial<AskUserRequest> = {}): AskUserRequest => ({
  id: 'q1',
  question: 'How should I make the picture?',
  options: [
    { label: 'Generate an image', description: 'uses the image quota' },
    { label: 'Draw it (SVG)' },
  ],
  multiple: false,
  allowOther: false,
  ...over,
})
const pending = (over: Partial<PendingQuestion> = {}): PendingQuestion => ({
  ...request(),
  ...over,
})
const noAnswer = () => {}

// ── the queue: request.id → resolver ─────────────────────────────────────

test('queue: a question waits until it is answered, and the answer goes to the core once', async () => {
  const seen: PendingQuestion[][] = []
  const q = createQuestionQueue({ onChange: (p) => seen.push(p), timeoutMs: 1000, now: () => 5 })
  const asked = q.handler(request(), { signal: new AbortController().signal })
  assert.deepEqual(
    q.pending().map((p) => [p.id, p.expiresAt]),
    [['q1', 1005]],
  )
  assert.equal(q.answer('q1', { choice: ['Draw it (SVG)'] }), true)
  assert.equal(q.answer('q1', { declined: true }), false, 'answered once')
  assert.equal(q.answer('nope', { declined: true }), false)
  assert.deepEqual(await asked, { choice: ['Draw it (SVG)'] })
  assert.deepEqual(q.pending(), [])
  assert.deepEqual(
    seen.map((p) => p.length),
    [1, 0],
  )
})

test('queue: when the core stops waiting (ctx.signal: its time ran out, the run stopped), the question leaves', async () => {
  const q = createQuestionQueue()
  const gone = new AbortController()
  const kept = new AbortController()
  const a = q.handler(request({ id: 'a' }), { signal: gone.signal })
  const b = q.handler(request({ id: 'b' }), { signal: kept.signal })
  gone.abort(Object.assign(new Error('no answer within 300000 ms'), { name: 'TimeoutError' }))
  assert.deepEqual(
    q.pending().map((p) => p.id),
    ['b'],
  )
  assert.deepEqual(await a, { declined: true })
  assert.equal(q.answer('a', { choice: ['Draw it (SVG)'] }), false, 'a late click does nothing')
  assert.equal(q.answer('b', { declined: true }), true)
  assert.deepEqual(await b, { declined: true })
  // An abort after the answer changes nothing.
  kept.abort()
  assert.deepEqual(q.pending(), [])
})

test('queue: a question asked with an already aborted signal, or twice under one id, is never shown', async () => {
  const q = createQuestionQueue()
  assert.deepEqual(await q.handler(request(), { signal: AbortSignal.abort() }), {
    declined: true,
  })
  assert.deepEqual(q.pending(), [])
  const first = q.handler(request())
  assert.deepEqual(await q.handler(request()), { declined: true })
  assert.equal(q.pending().length, 1)
  q.answer('q1', { declined: true })
  await first
})

test('queue: cancel (the run ended, a stop) and dispose (an unmount) decline what waits', async () => {
  const q = createQuestionQueue()
  const helper = q.handler(request({ id: 'h', subagent: { id: 'sa', depth: 1 } }))
  const own = q.handler(request({ id: 'o' }))
  q.cancel((p) => p.subagent?.id === 'sa')
  assert.deepEqual(await helper, { declined: true })
  assert.deepEqual(
    q.pending().map((p) => p.id),
    ['o'],
  )
  let changes = 0
  const later = createQuestionQueue({ onChange: () => (changes += 1) })
  const waiting = later.handler(request())
  later.dispose()
  assert.deepEqual(await waiting, { declined: true })
  assert.deepEqual(await later.handler(request({ id: 'late' })), { declined: true })
  assert.equal(changes, 1, 'nothing is reported once disposed')
  q.cancel()
  assert.deepEqual(await own, { declined: true })
})

test('queue: the timeout is read when a question arrives; no limit means no expiresAt', () => {
  let limit: number | undefined = 10
  const q = createQuestionQueue({ timeoutMs: () => limit, now: () => 100 })
  void q.handler(request({ id: 'a' }))
  limit = undefined
  void q.handler(request({ id: 'b' }))
  assert.deepEqual(
    q.pending().map((p) => p.expiresAt),
    [110, undefined],
  )
  q.cancel()
})

test("questionTimeoutOf: the core's default, a whole number of ms, or no limit", () => {
  assert.equal(questionTimeoutOf(true), QUESTION_TIMEOUT_MS)
  assert.equal(questionTimeoutOf({}), 300_000)
  assert.equal(questionTimeoutOf({ timeoutMs: 1500.7 }), 1500)
  for (const none of [0, Infinity, 2 ** 31, -1]) {
    assert.equal(questionTimeoutOf({ timeoutMs: none }), undefined, String(none))
  }
  assert.equal(questionTimeoutOf(undefined), undefined)
  assert.equal(questionTimeoutOf(false), undefined)
})

test("askUserWith: on without a handler gets the hook's; the host's own wins; off stays off", () => {
  const mine = async (): Promise<AskUserAnswer> => ({ declined: true })
  const hosts = async (): Promise<AskUserAnswer> => ({ declined: true })
  assert.equal(askUserWith(undefined, mine), undefined)
  assert.equal(askUserWith(false, mine), false)
  assert.deepEqual(askUserWith(true, mine), { onQuestion: mine })
  assert.deepEqual(askUserWith({ timeoutMs: 5, maxPerRun: 1 }, mine), {
    timeoutMs: 5,
    maxPerRun: 1,
    onQuestion: mine,
  })
  const own = { onQuestion: hosts, maxPerRun: 2 }
  assert.equal(askUserWith(own, mine), own)
})

// ── the answers the card builds ──────────────────────────────────────────

test("the card's answers are exactly what the core accepts: offered labels in order, one unless several, own words only when allowed", () => {
  const single = request()
  const several = request({ multiple: true })
  const open = request({ allowOther: true })
  const accepted = (q: AskUserRequest, a: AskUserAnswer | undefined) =>
    a !== undefined && checkAskUserAnswer(q, a).ok

  assert.deepEqual(questionChoiceOf(single, ['Draw it (SVG)']), { choice: ['Draw it (SVG)'] })
  assert.ok(accepted(single, questionChoiceOf(single, ['Draw it (SVG)'])))
  // One only, even if more is held; nothing that was not offered.
  assert.deepEqual(questionChoiceOf(single, ['Draw it (SVG)', 'Generate an image']), {
    choice: ['Generate an image'],
  })
  assert.ok(accepted(single, questionChoiceOf(single, ['Draw it (SVG)', 'Generate an image'])))
  assert.equal(questionChoiceOf(single, ['Paint it']), undefined)
  assert.equal(questionChoiceOf(single, []), undefined)
  // Several: in the order offered, each once.
  const both = questionChoiceOf(several, ['Draw it (SVG)', 'Generate an image', 'Draw it (SVG)'])
  assert.deepEqual(both, { choice: ['Generate an image', 'Draw it (SVG)'] })
  assert.ok(accepted(several, both))
  // Own words: trimmed, never empty, never when not allowed.
  assert.deepEqual(questionOtherOf(open, '  a fox  '), { other: 'a fox' })
  assert.ok(accepted(open, questionOtherOf(open, '  a fox  ')))
  assert.equal(questionOtherOf(open, '   '), undefined)
  assert.equal(questionOtherOf(single, 'a fox'), undefined)
  assert.ok(accepted(single, { declined: true }))
})

// ── what of a question's tool result a view keeps ────────────────────────

const OWN = 'TYPED-BY-THE-PERSON: a watercolour fox'
const step = { id: 's1', description: 'Ask how' }
const ownWords = `The user did not pick an option and answered in their own words: ${JSON.stringify(OWN)}. Go on with that.`

test('withoutOwnWords: an ask_user result in the person’s own words loses its output; labels, declines and failures are kept', () => {
  const result = (output: unknown, ok = true, name = 'ask_user') =>
    ({ type: 'step.tool-result', step, name, output, ok }) as AgentEvent
  const kept = [
    'The user chose: "Draw it (SVG)". Go on with that.',
    'The user chose not to answer. Do not ask again: go on.',
    'The user did not answer in time. Do not ask again: go on.',
    'The question could not be put to the user or was not answered. Do not ask again.',
    'You have already asked the user 3 question(s) in this run - the most allowed.',
  ]
  for (const output of kept) {
    const e = result(output)
    assert.equal(withoutOwnWords(e), e, output)
    assert.equal(askUserOutputKept(output, true), true)
  }
  // A failed call is about the model's own arguments.
  const failed = result('ask_user was not asked: give 2 to 6 options (got 1).', false)
  assert.equal(withoutOwnWords(failed), failed)
  // Own words - and anything a core does not say for labels only - are not kept.
  for (const output of [ownWords, { kind: 'other', text: OWN }, 'Something new: TYPED']) {
    const cleaned = withoutOwnWords(result(output)) as Extract<
      AgentEvent,
      { type: 'step.tool-result' }
    >
    assert.equal(cleaned.output, undefined)
    assert.equal(cleaned.ok, true)
    assert.equal(cleaned.name, 'ask_user')
  }
  // Another tool's output is never touched.
  const other = result(ownWords, true, 'fs_write')
  assert.equal(withoutOwnWords(other), other)
})

test('withoutOwnWords: step.complete and a helper’s events at any depth are cleaned too', () => {
  const complete = {
    type: 'step.complete',
    step,
    result: {
      step,
      summary: 'asked',
      blocked: false,
      toolCalls: [
        { name: 'fs_read', input: {}, output: 'file text', ok: true },
        { name: 'ask_user', input: {}, output: ownWords, ok: true },
      ],
    },
  } as unknown as AgentEvent
  const cleaned = withoutOwnWords(complete) as Extract<AgentEvent, { type: 'step.complete' }>
  assert.deepEqual(
    cleaned.result.toolCalls.map((c) => [c.name, c.output]),
    [
      ['fs_read', 'file text'],
      ['ask_user', undefined],
    ],
  )
  const nested = {
    type: 'subagent.event',
    id: 'a',
    name: 'helper',
    event: { type: 'subagent.event', id: 'b', name: 'inner', event: complete },
  } as unknown as AgentEvent
  assert.ok(!JSON.stringify(withoutOwnWords(nested)).includes('TYPED-BY'))
  const plain = { type: 'step.text-delta', step, delta: 'x' } as AgentEvent
  assert.equal(withoutOwnWords(plain), plain)
})

// ── the reducer: `questions` ─────────────────────────────────────────────

const fold = (events: AgentEvent[], remote = false, from = createInitialAgentState()) =>
  events.reduce<AgentUiState>(
    (s, event) =>
      agentStateReducer(s, { type: 'event', event, at: 1, ...(remote ? { remote } : {}) }),
    from,
  )
const asked = (over: Record<string, unknown> = {}) =>
  ({
    type: 'user.question-asked',
    id: 'q1',
    question: 'How should I make the picture?',
    options: [{ label: 'Generate an image' }, { label: 'Draw it (SVG)' }],
    multiple: false,
    allowOther: true,
    step,
    ...over,
  }) as AgentEvent
const answered = (over: Record<string, unknown> = {}) =>
  ({
    type: 'user.question-answered',
    id: 'q1',
    action: 'choice',
    automatic: false,
    ...over,
  }) as AgentEvent

test('reducer: a question is pending, then ends the way the core says - the labels of a choice, nothing typed', () => {
  assert.equal(createInitialAgentState().questions, undefined, 'absent until the first one')
  const start = { type: 'run.start', goal: 'Make a picture' } as AgentEvent
  let s = fold([start, { type: 'step.start', step, index: 1, total: 1 } as AgentEvent, asked()])
  assert.deepEqual(s.questions, [
    {
      id: 'q1',
      question: 'How should I make the picture?',
      options: [{ label: 'Generate an image' }, { label: 'Draw it (SVG)' }],
      multiple: false,
      allowOther: true,
      stepId: 's1',
      status: 'pending',
    },
  ])
  // Asked twice (a replay): once.
  assert.equal(fold([asked()], false, s).questions?.length, 1)
  s = fold([answered({ choice: ['Draw it (SVG)'] })], false, s)
  assert.equal(s.questions?.[0].status, 'choice')
  assert.deepEqual(s.questions?.[0].choice, ['Draw it (SVG)'])
  assert.equal(s.questions?.[0].automatic, false)
  // A later run starts with none: a run's view only.
  assert.equal(fold([start], false, s).questions, undefined)

  const other = fold([start, asked(), answered({ action: 'other' })])
  assert.equal(other.questions?.[0].status, 'other')
  assert.equal(other.questions?.[0].choice, undefined)
  const timedOut = fold([start, asked(), answered({ action: 'timeout', automatic: true })])
  assert.deepEqual(
    [timedOut.questions?.[0].status, timedOut.questions?.[0].automatic],
    ['timeout', true],
  )
  const failed = fold([
    start,
    asked(),
    answered({ action: 'declined', automatic: true, reason: 'handler-error' }),
  ])
  assert.equal(failed.questions?.[0].reason, 'handler-error')
  // An answer to a question this view never saw: nothing to show of it.
  assert.equal(fold([start, answered({ id: 'zz' })]).questions, undefined)
})

test('reducer: a stop ends every question still waiting, as stopped', () => {
  const s = fold([
    { type: 'run.start', goal: 'g' } as AgentEvent,
    asked(),
    { type: 'stopped' } as AgentEvent,
  ])
  assert.deepEqual(
    [s.questions?.[0].status, s.questions?.[0].automatic, s.questions?.[0].reason],
    ['stopped', true, 'stopped'],
  )
})

test("reducer: another tab's question is marked remote; a helper's question surfaces on the run, marked with the helper", () => {
  const remote = fold([{ type: 'run.start', goal: 'g' } as AgentEvent, asked()], true)
  assert.equal(remote.questions?.[0].remote, true)

  const s = fold([
    { type: 'run.start', goal: 'g' } as AgentEvent,
    { type: 'step.start', step, index: 1, total: 1 } as AgentEvent,
    {
      type: 'subagent.start',
      id: 'h1',
      name: 'helper',
      task: 'pick a style',
      role: 'Stylist',
      depth: 1,
      step,
    } as unknown as AgentEvent,
    {
      type: 'subagent.event',
      id: 'h1',
      name: 'helper',
      event: asked({
        id: 'hq',
        step: { id: 'own', description: 'x' },
        subagent: { id: 'h1', depth: 1 },
      }),
    } as AgentEvent,
  ])
  const q = s.questions?.[0]
  assert.equal(q?.id, 'hq')
  assert.equal(q?.stepId, 's1', 'the step that delegated it, not the helper’s own')
  assert.equal(q?.subagent?.id, 'h1')
  assert.equal(q?.subagent?.depth, 1)
  assert.equal(q?.subagent?.role, 'Stylist')
  const done = fold(
    [
      {
        type: 'subagent.event',
        id: 'h1',
        name: 'helper',
        event: answered({ id: 'hq', action: 'declined' }),
      } as AgentEvent,
    ],
    false,
    s,
  )
  assert.equal(done.questions?.[0].status, 'declined')
})

test('reducer: questions are not mirrored onto the run’s message, and an answer in the person’s own words is nowhere in the state', () => {
  const s = fold([
    { type: 'run.start', goal: 'Make a picture' } as AgentEvent,
    { type: 'step.start', step, index: 1, total: 1 } as AgentEvent,
    { type: 'step.tool-call', step, name: 'ask_user', input: { question: 'How?' } } as AgentEvent,
    asked(),
    answered({ action: 'other' }),
    { type: 'step.tool-result', step, name: 'ask_user', output: ownWords, ok: true } as AgentEvent,
    {
      type: 'step.complete',
      step,
      result: {
        step,
        summary: 'asked',
        blocked: false,
        toolCalls: [{ name: 'ask_user', input: { question: 'How?' }, output: ownWords, ok: true }],
      },
    } as unknown as AgentEvent,
  ])
  const json = JSON.stringify(s)
  assert.ok(!json.includes('TYPED-BY-THE-PERSON'), 'the typed words are kept somewhere')
  const call = s.steps[0].toolCalls[0]
  assert.deepEqual(
    [call.name, call.status, call.ok, call.output],
    ['ask_user', 'done', true, undefined],
  )
  // The question itself is the run's view only.
  const message = s.messages.find((m) => m.role === 'assistant')
  assert.ok(message && !('questions' in message))
  assert.ok(!JSON.stringify(s.messages).includes('How should I make the picture?'))
})

// ── the card ─────────────────────────────────────────────────────────────

test('card: the host’s line, the model’s question and one button per option with its description - a group named by the question', () => {
  const out = html(createElement(QuestionPrompt, { questions: [pending()], onAnswer: noAnswer }))
  assert.match(
    out,
    /<section class="awr-question" role="group" aria-labelledby="([^"]+)-q" data-question="q1"/,
  )
  const id = /aria-labelledby="([^"]+)"/.exec(out)?.[1]
  assert.match(
    out,
    new RegExp(`<p class="awr-question__text" id="${id}">How should I make the picture\\?</p>`),
  )
  assert.match(out, /role="alert">The agent asks you</)
  assert.equal(out.match(/class="awr-question__option"/g)?.length, 2)
  assert.match(out, /aria-keyshortcuts="1"/)
  assert.match(
    out,
    /<span class="awr-question__label">Generate an image<\/span><span class="awr-question__desc">uses the image quota<\/span>/,
  )
  // A single choice is answered by its button: no Send, no Other, but Skip.
  assert.doesNotMatch(out, />Send</)
  assert.doesNotMatch(out, />Other…</)
  assert.match(out, />Skip</)
  assert.doesNotMatch(out, /aria-pressed/)
})

test('card: the model’s text is text - markup in the question or an option is shown as characters, never as elements', () => {
  const out = html(
    createElement(QuestionPrompt, {
      questions: [
        pending({
          question: '<b>Pick</b> <img src=x onerror=alert(1)>',
          options: [
            { label: '<script>alert(1)</script>', description: '<a href="javascript:x">d</a>' },
            { label: '<img src=y>' },
          ],
        }),
      ],
      onAnswer: noAnswer,
    }),
  )
  assert.doesNotMatch(out, /<b>|<img|<script|<a /)
  assert.match(out, /&lt;b&gt;Pick&lt;\/b&gt; &lt;img src=x onerror=alert\(1\)&gt;/)
  assert.match(out, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
  assert.match(out, /&lt;a href=&quot;javascript:x&quot;&gt;d&lt;\/a&gt;/)
})

test('card: several picks are toggles with a Send; Other… when the model allows own words; the time left; a count of waiting questions', () => {
  const out = html(
    createElement(QuestionPrompt, {
      questions: [
        pending({ multiple: true, allowOther: true, expiresAt: Date.now() + 125_000 }),
        pending({ id: 'q2' }),
      ],
      onAnswer: noAnswer,
    }),
  )
  assert.equal(out.match(/aria-pressed="false"/g)?.length, 2)
  assert.match(out, /Pick one or more, then Send\./)
  assert.match(
    out,
    /<button type="button" class="awr-btn awr-btn--primary" disabled="">Send<\/button>/,
  )
  assert.match(out, /aria-expanded="false"[^>]*>Other…</)
  assert.match(out, /If you do not answer, the agent decides by itself in 2:0\d/)
  assert.match(out, /class="awr-question__count">1 of 2</)
  // One card at a time.
  assert.equal(out.match(/role="group"/g)?.length, 1)
  // Hidden on request: the time, the number keys.
  const plain = html(
    createElement(QuestionPrompt, {
      questions: [pending({ expiresAt: Date.now() + 1000 })],
      onAnswer: noAnswer,
      showExpiry: false,
      numberKeys: false,
    }),
  )
  assert.doesNotMatch(plain, /awr-question__expiry|awr-question__key|aria-keyshortcuts/)
})

const view = (over: Partial<QuestionView> = {}): QuestionView => ({
  id: 'q1',
  question: 'How should I make the picture?',
  options: [{ label: 'Generate an image' }, { label: 'Draw it (SVG)' }],
  multiple: false,
  allowOther: false,
  status: 'pending',
  ...over,
})

test('card: a question the agent went on without says why (a stop does not); another tab’s is shown without buttons', () => {
  const out = html(
    createElement(QuestionPrompt, {
      questions: [],
      onAnswer: noAnswer,
      outcomes: [
        view({ id: 't', status: 'timeout', automatic: true }),
        view({ id: 'f', status: 'declined', automatic: true, reason: 'invalid-answer' }),
        view({ id: 's', status: 'stopped', automatic: true, reason: 'stopped' }),
        view({ id: 'd', status: 'declined', automatic: false }),
        view({ id: 'r', remote: true }),
      ],
    }),
  )
  assert.equal(out.match(/class="awr-question-outcome"/g)?.length, 2)
  assert.match(out, /data-reason="timeout"/)
  assert.match(out, /The agent went on without your answer: nobody answered in time\./)
  assert.match(out, /the answer did not fit the question/)
  assert.doesNotMatch(out, /the run was stopped/)
  assert.match(out, /aria-label="Dismiss"/)
  // The other tab's: the question and its options as a list, no button but Dismiss.
  assert.match(out, /class="awr-question awr-question--remote"/)
  assert.match(out, /Answered in the other tab, where the agent is running\./)
  assert.doesNotMatch(out, /awr-question__option|>Skip</)
  assert.equal(
    html(
      createElement(QuestionPrompt, {
        questions: [],
        onAnswer: noAnswer,
        outcomes: [view({ remote: true })],
        showRemote: false,
      }),
    ),
    '',
  )
  assert.equal(html(createElement(QuestionPrompt, { questions: [], onAnswer: noAnswer })), '')
})

test('card: relabelled, replaced; a helper that asks is named by the role the model gave it', () => {
  const helper = html(
    createElement(QuestionPrompt, {
      questions: [pending({ subagent: { id: 'h1', depth: 1 } })],
      outcomes: [view({ subagent: { id: 'h1', depth: 1, role: 'Stylist' } })],
      onAnswer: noAnswer,
      labels: { questionSkip: 'Überspringen' },
    }),
  )
  assert.match(helper, /The helper “Stylist” asks you/)
  assert.match(helper, /data-subagent="h1"/)
  assert.match(helper, />Überspringen</)
  const replaced = html(
    createElement(QuestionPrompt, {
      questions: [pending()],
      onAnswer: noAnswer,
      renderQuestion: (q, fallback, answer) =>
        createElement(
          'div',
          { 'data-mine': q.id, onClick: () => answer({ declined: true }) },
          fallback,
        ),
    }),
  )
  assert.match(replaced, /<div data-mine="q1"><section/)
})

test('AgentChat shows the card beside the consent cards, and hides or replaces it on request', () => {
  const controller = {
    ...createInitialAgentState(),
    pendingApprovals: [],
    pendingQuestions: [pending()],
    answerQuestion: () => true,
    approvalMode: 'autopilot',
    isRunning: true,
    isReady: true,
    run: async () => undefined,
    stop: () => {},
    send: () => false,
    stopSubagent: () => false,
    forgetSkill: async () => false,
    sendUndelivered: () => {},
    discardUndelivered: () => {},
    reset: () => {},
    reload: () => {},
    approve: () => {},
    deny: () => {},
    setApprovalMode: () => {},
    compact: async () => undefined,
    sessionId: 's',
    loadChat: () => {},
    agent: undefined,
  } as unknown as Parameters<typeof AgentChat>[0]['controller']
  const props = { controller, composer: false as const }
  const shown = html(createElement(AgentChat, props))
  assert.match(shown, /class="awr-question"/)
  assert.match(shown, /How should I make the picture\?/)
  assert.doesNotMatch(
    html(createElement(AgentChat, { ...props, showQuestions: false })),
    /awr-question/,
  )
  const mine = () => createElement('p', { className: 'mine' }, 'my card')
  assert.match(
    html(createElement(AgentChat, { ...props, components: { QuestionPrompt: mine } })),
    /<p class="mine">my card<\/p>/,
  )
})

test('AgentChat: a question waiting in the other tab is said above the composer', () => {
  const controller = {
    ...createInitialAgentState(),
    remote: { running: true },
    questions: [view({ remote: true })],
    pendingApprovals: [],
    pendingQuestions: [],
    answerQuestion: () => false,
    approvalMode: 'autopilot',
    isRunning: true,
    isReady: false,
    sessionId: 's',
    agent: undefined,
  } as unknown as Parameters<typeof AgentChat>[0]['controller']
  const out = html(createElement(AgentChat, { controller, composer: false }))
  assert.match(out, /It waits for an answer in the other tab\./)
  assert.match(out, /awr-question--remote/)
})

test('labels: every question label has an English default, every reason included', () => {
  const keys = Object.keys(defaultLabels).filter((k) => k.startsWith('question'))
  assert.deepEqual(keys.sort(), [
    'questionAutomatic',
    'questionCount',
    'questionDismiss',
    'questionExpiresIn',
    'questionLead',
    'questionLeadHelper',
    'questionOther',
    'questionOtherLabel',
    'questionReasons',
    'questionRemote',
    'questionSend',
    'questionSeveral',
    'questionSkip',
  ])
  assert.deepEqual(Object.keys(defaultLabels.questionReasons).sort(), [
    'cannot-park',
    'handler-error',
    'invalid-answer',
    'stopped',
    'timeout',
  ])
})

// ── over a real core run ─────────────────────────────────────────────────

const ASK = {
  question: 'How should I make the picture?',
  options: [{ label: 'Generate an image' }, { label: 'Draw it (SVG)' }],
  allowOther: true,
}

/** A run of the real core whose executor asks once; `respond` answers through the queue. */
const runAsking = async (
  respond: (q: ReturnType<typeof createQuestionQueue>, id: string) => void,
) => {
  const { model, calls } = scriptedModel((info): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return {
          text: JSON.stringify({ thought: 'Ask first.', steps: [{ description: 'Ask how' }] }),
        }
      case 'executor':
        return info.results.length === 0
          ? { toolCalls: [{ name: 'ask_user', args: ASK }] }
          : { text: 'Asked.' }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      default:
        return { text: 'All done.' }
    }
  })
  const queue = createQuestionQueue({
    onChange: (p) => {
      if (p[0]) queueMicrotask(() => respond(queue, p[0].id))
    },
  })
  const agent = await createAgent({
    model,
    toolMode: 'native',
    askUser: askUserWith(true, queue.handler),
  })
  let state = createInitialAgentState()
  await agent.run('Make a picture', {
    onEvent: (event) => {
      state = agentStateReducer(state, { type: 'event', event, at: 1 })
    },
  })
  const executor = calls.filter((c) => stageOf(c) === 'executor')
  return { state, results: executor[executor.length - 1].results, offered: executor[0].tools }
}

test('real core: the hook’s queue answers the model; a choice is kept in the view, as the core worded it', async () => {
  const r = await runAsking((q, id) => q.answer(id, { choice: ['Draw it (SVG)'] }))
  assert.ok(r.offered.includes('ask_user'))
  assert.deepEqual(r.results, ['The user chose: "Draw it (SVG)". Go on with that.'])
  assert.equal(r.state.questions?.[0].status, 'choice')
  const call = r.state.steps[0].toolCalls.find((c) => c.name === 'ask_user')
  assert.equal(call?.output, 'The user chose: "Draw it (SVG)". Go on with that.')
})

test('real core: an answer in the person’s own words reaches the model and nothing else - not the steps, the transcript or the event log', async () => {
  const r = await runAsking((q, id) => q.answer(id, { other: OWN }))
  assert.equal(r.results.length, 1)
  assert.ok(r.results[0].includes(OWN), 'the model was given the words')
  assert.equal(r.state.questions?.[0].status, 'other')
  assert.ok(!JSON.stringify(r.state).includes('TYPED-BY-THE-PERSON'))
  const call = r.state.steps[0].toolCalls.find((c) => c.name === 'ask_user')
  assert.deepEqual([call?.ok, call?.output], [true, undefined])
})

test('real core: a decline and a cancelled question are kept as the core worded them', async () => {
  for (const respond of [
    (q: ReturnType<typeof createQuestionQueue>, id: string) => q.answer(id, { declined: true }),
    (q: ReturnType<typeof createQuestionQueue>) => q.cancel(),
  ]) {
    const r = await runAsking(respond)
    assert.match(r.results[0], /^The user chose not to answer\./)
    assert.equal(r.state.questions?.[0].status, 'declined')
    const call = r.state.steps[0].toolCalls.find((c) => c.name === 'ask_user')
    assert.equal(call?.output, r.results[0])
  }
})
