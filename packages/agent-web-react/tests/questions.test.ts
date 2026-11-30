import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { type AskUserRequest } from '@dudko.dev/agent-web'
import {
  AgentChat,
  createInitialAgentState,
  QuestionPrompt,
  type PendingQuestion,
  type QuestionView,
} from '../dist/index.js'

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
