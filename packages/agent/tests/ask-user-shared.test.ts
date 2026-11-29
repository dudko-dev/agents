import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  answerParkedQuestion,
  ASK_USER_DESCRIPTION_MAX_CHARS,
  ASK_USER_INPUT_SCHEMA,
  ASK_USER_LABEL_MAX_CHARS,
  ASK_USER_MAX_OPTIONS,
  ASK_USER_MAX_PER_RUN,
  ASK_USER_MIN_OPTIONS,
  ASK_USER_OTHER_MAX_CHARS,
  ASK_USER_QUESTION_MAX_CHARS,
  ASK_USER_TIMEOUT_MAX_MS,
  ASK_USER_TIMEOUT_MS,
  ASK_USER_TRUNCATED,
  askTheUser,
  askUserNote,
  AskUserInputError,
  checkAskUserAnswer,
  checkAskUserInput,
  cleanAskUserText,
  resolveAskUser,
  type AskUserCall,
  type AskUserDeps,
  type AskUserEvent,
  type AskUserQuestion,
} from '../src/ask-user-shared.ts'

// The rules of the ask_user tool (src/ask-user-shared.ts), the same file as the browser
// sibling's src/tools/ask-user-shared.ts: compared here byte for byte, and tested case by case.
// Each guard has a mutation check (see the PR): break it, and a test here fails.

const here = (p: string): string => fileURLToPath(new URL(p, import.meta.url))

test('copy: ask-user-shared.ts is the browser sibling’s src/tools/ask-user-shared.ts, byte for byte', () => {
  assert.equal(
    readFileSync(here('../src/ask-user-shared.ts'), 'utf8'),
    readFileSync(here('../../agent-web/src/tools/ask-user-shared.ts'), 'utf8'),
    'ask-user-shared.ts and agent-web/src/tools/ask-user-shared.ts must stay identical',
  )
})

test('limits: the documented defaults', () => {
  assert.deepEqual(
    [
      ASK_USER_TIMEOUT_MS,
      ASK_USER_TIMEOUT_MAX_MS,
      ASK_USER_MAX_PER_RUN,
      ASK_USER_MIN_OPTIONS,
      ASK_USER_MAX_OPTIONS,
      ASK_USER_QUESTION_MAX_CHARS,
      ASK_USER_LABEL_MAX_CHARS,
      ASK_USER_DESCRIPTION_MAX_CHARS,
      ASK_USER_OTHER_MAX_CHARS,
    ],
    [300_000, 2_147_483_647, 3, 2, 6, 500, 80, 200, 2000],
  )
})

// ── settings ─────────────────────────────────────────────────────────────

test('settings: off, on without a handler, on with one; the timeout and the cap', () => {
  assert.equal(resolveAskUser(undefined), undefined)
  assert.equal(resolveAskUser(false), undefined)
  assert.deepEqual(resolveAskUser(true), { timeoutMs: 300_000, maxPerRun: 3 })
  assert.deepEqual(resolveAskUser({}), { timeoutMs: 300_000, maxPerRun: 3 })
  const onQuestion = () => ({ declined: true as const })
  assert.equal(resolveAskUser({ onQuestion })?.onQuestion, onQuestion)
  // 0, Infinity and past what a timer holds: no limit of its own (0). A fraction waits >= 1 ms.
  assert.equal(resolveAskUser({ timeoutMs: 0 })?.timeoutMs, 0)
  assert.equal(resolveAskUser({ timeoutMs: Infinity })?.timeoutMs, 0)
  assert.equal(resolveAskUser({ timeoutMs: ASK_USER_TIMEOUT_MAX_MS + 1 })?.timeoutMs, 0)
  assert.equal(
    resolveAskUser({ timeoutMs: ASK_USER_TIMEOUT_MAX_MS })?.timeoutMs,
    ASK_USER_TIMEOUT_MAX_MS,
  )
  assert.equal(resolveAskUser({ timeoutMs: 0.2 })?.timeoutMs, 1)
  assert.equal(resolveAskUser({ maxPerRun: 1 })?.maxPerRun, 1)
  for (const bad of [
    { timeoutMs: -1 },
    { timeoutMs: Number.NaN },
    { timeoutMs: '5' },
    { maxPerRun: 0 },
    { maxPerRun: 2.5 },
    { maxPerRun: '3' },
    { onQuestion: 'yes' },
    'on',
    [],
  ]) {
    assert.throws(() => resolveAskUser(bad), /askUser/, JSON.stringify(bad))
  }
})

// ── the input ────────────────────────────────────────────────────────────

const valid = { question: 'Which one?', options: [{ label: 'A' }, { label: 'B' }] }

test('input: a valid question, cleaned - control and bidi characters gone, labels on one line', () => {
  assert.deepEqual(
    checkAskUserInput({
      question: '  Which‮ one\u0007?\r\n\r\n\r\n\tReally?  ',
      options: [
        { label: 'Generate\nan​ image', description: ' uses\tthe quota⁦ ' },
        'Draw it',
        { label: 'C', description: '' },
      ],
      multiple: true,
    }),
    {
      question: 'Which one?\n\n Really?',
      options: [
        { label: 'Generate an image', description: 'uses the quota' },
        { label: 'Draw it' },
        { label: 'C' },
      ],
      multiple: true,
      allowOther: false,
    },
  )
})

test('input: the bounds - 2 to 6 options, 80 / 200 / 500 characters after cleaning, no two labels alike', () => {
  const options = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `L${i}` }))
  const ok = (raw: unknown) => assert.doesNotThrow(() => checkAskUserInput(raw))
  const bad = (raw: unknown, message: RegExp) =>
    assert.throws(
      () => checkAskUserInput(raw),
      (err: unknown) => err instanceof AskUserInputError && message.test((err as Error).message),
    )
  ok({ question: 'Q?', options: options(2) })
  ok({ question: 'Q?', options: options(6) })
  bad({ question: 'Q?', options: options(1) }, /give 2 to 6 options \(got 1\)/)
  bad({ question: 'Q?', options: options(7) }, /give 2 to 6 options \(got 7\)/)
  bad({ question: 'Q?', options: [] }, /got 0/)
  bad({ question: 'Q?', options: 'A, B' }, /must be a list/)
  ok({ question: 'q'.repeat(500), options: options(2) })
  bad({ question: 'q'.repeat(501), options: options(2) }, /501 characters; keep it to 500/)
  // Measured after cleaning: invisible characters do not count.
  ok({ question: `${'q'.repeat(500)}​​`, options: options(2) })
  ok({ question: 'Q?', options: [{ label: 'x'.repeat(80) }, { label: 'B' }] })
  bad(
    { question: 'Q?', options: [{ label: 'x'.repeat(81) }, { label: 'B' }] },
    /81 characters; keep it to 80/,
  )
  ok({ question: 'Q?', options: [{ label: 'A', description: 'd'.repeat(200) }, { label: 'B' }] })
  bad(
    { question: 'Q?', options: [{ label: 'A', description: 'd'.repeat(201) }, { label: 'B' }] },
    /201 characters; keep it to 200/,
  )
  bad({ question: 'Q?', options: [{ label: 'Same' }, { label: 'same' }] }, /labels must differ/)
  bad(
    { question: 'Q?', options: [{ label: 'Two  words' }, { label: 'two words' }] },
    /labels must differ/,
  )
  bad({ question: 'Q?', options: [{ label: 'A​' }, { label: 'A' }] }, /labels must differ/)
  bad({ question: '', options: options(2) }, /"question" must be a non-empty text/)
  bad({ question: '‮ ​', options: options(2) }, /"question" must be a non-empty text/)
  bad({ question: 42, options: options(2) }, /"question"/)
  bad(
    { question: 'Q?', options: [{ label: '' }, { label: 'B' }] },
    /option 1 needs a non-empty "label"/,
  )
  bad({ question: 'Q?', options: [{ label: 'A' }, 7] }, /option 2 must be/)
  bad(
    { question: 'Q?', options: [{ label: 'A', description: 5 }, { label: 'B' }] },
    /description of option 1/,
  )
  bad({ ...valid, multiple: 'yes' }, /"multiple" must be true or false/)
  bad({ ...valid, allowOther: 1 }, /"allowOther" must be true or false/)
  bad(null, /must be an object/)
  bad(['Q?'], /must be an object/)
})

test('input: a bad input says what to fix and that the model may decide instead', () => {
  assert.throws(
    () => checkAskUserInput({ question: 'Q?', options: [{ label: 'A' }] }),
    /^AskUserInputError: ask_user was not asked: give 2 to 6 options \(got 1\)\. Fix the arguments and call ask_user again - or decide yourself, and say what you assumed\.$/,
  )
  assert.equal(JSON.stringify(new AskUserInputError('m')), '"m"')
})

test('schema: no maxItems / minItems / maxLength (Anthropic refuses maxItems); question and options required', () => {
  const text = JSON.stringify(ASK_USER_INPUT_SCHEMA)
  for (const k of ['maxItems', 'minItems', 'maxLength', 'minLength'])
    assert.ok(!text.includes(k), k)
  assert.deepEqual(ASK_USER_INPUT_SCHEMA.required, ['question', 'options'])
  assert.deepEqual(ASK_USER_INPUT_SCHEMA.properties.options.items.required, ['label'])
})

// ── the answer ───────────────────────────────────────────────────────────

const q: AskUserQuestion = {
  question: 'Which?',
  options: [{ label: 'A' }, { label: 'B' }, { label: 'C' }],
  multiple: false,
  allowOther: false,
}

test('answer: a choice is labels that were offered - one unless multiple, no repeats', () => {
  assert.deepEqual(checkAskUserAnswer(q, { choice: ['B'] }), {
    ok: true,
    value: { kind: 'choice', choice: ['B'] },
  })
  assert.equal(checkAskUserAnswer(q, { choice: ['A', 'B'] }).ok, false)
  assert.deepEqual(checkAskUserAnswer({ ...q, multiple: true }, { choice: ['C', 'A'] }), {
    ok: true,
    value: { kind: 'choice', choice: ['C', 'A'] },
  })
  assert.equal(checkAskUserAnswer({ ...q, multiple: true }, { choice: ['A', 'A'] }).ok, false)
  for (const bad of [
    { choice: [] },
    { choice: ['D'] },
    { choice: ['a'] },
    { choice: [' A'] },
    { choice: 'A' },
    { choice: [1] },
  ]) {
    assert.equal(checkAskUserAnswer(q, bad).ok, false, JSON.stringify(bad))
  }
})

test('answer: other only when allowed - cleaned, non-empty, cut at ASK_USER_OTHER_MAX_CHARS', () => {
  assert.equal(checkAskUserAnswer(q, { other: 'mine' }).ok, false)
  const open = { ...q, allowOther: true }
  assert.deepEqual(checkAskUserAnswer(open, { other: ' my‮ idea ' }), {
    ok: true,
    value: { kind: 'other', text: 'my idea' },
  })
  assert.equal(checkAskUserAnswer(open, { other: '​ ' }).ok, false)
  assert.equal(checkAskUserAnswer(open, { other: 5 }).ok, false)
  const long = checkAskUserAnswer(open, { other: 'x'.repeat(ASK_USER_OTHER_MAX_CHARS + 50) })
  assert.ok(long.ok && long.value.kind === 'other')
  assert.equal(
    long.ok && long.value.kind === 'other' && long.value.text,
    `${'x'.repeat(ASK_USER_OTHER_MAX_CHARS)}${ASK_USER_TRUNCATED}`,
  )
})

test('answer: declined is declined: true; exactly one kind; anything else is not an answer', () => {
  assert.deepEqual(checkAskUserAnswer(q, { declined: true }), {
    ok: true,
    value: { kind: 'declined' },
  })
  for (const bad of [
    { declined: false },
    { declined: 'yes' },
    { declined: true, choice: ['A'] },
    { choice: ['A'], other: 'x' },
    {},
    null,
    'A',
    ['A'],
    { park: true },
  ]) {
    assert.equal(checkAskUserAnswer({ ...q, allowOther: true }, bad).ok, false, JSON.stringify(bad))
  }
})

// ── asking ───────────────────────────────────────────────────────────────

const rig = (
  handler: AskUserDeps['handler'],
  over: Partial<AskUserCall> = {},
  settings = { timeoutMs: 0, maxPerRun: 3 },
) => {
  const events: AskUserEvent[] = []
  const pauses: string[] = []
  const call: AskUserCall = {
    emit: (e) => events.push(e),
    asked: { count: 0 },
    pause: () => {
      pauses.push('pause')
      return () => pauses.push('resume')
    },
    ...over,
  }
  return { events, pauses, call, deps: { handler, settings } as AskUserDeps }
}

test('ask: a choice - one question counted, the request cleaned, both events, the clock paused around the wait', async () => {
  let seen: unknown
  const r = rig(
    (req) => {
      seen = req
      assert.deepEqual(r.pauses, ['pause'], 'paused before the host is asked')
      return { choice: ['B'] }
    },
    { id: 'q1', step: { id: 's1' }, runId: 'run-1', subagent: { id: 'h1', depth: 1 } },
  )
  const out = await askTheUser(r.deps, r.call, { question: 'Which‮?', options: ['A', 'B'] })
  assert.deepEqual(out, { text: 'The user chose: "B". Go on with that.' })
  assert.equal(r.call.asked.count, 1)
  assert.deepEqual(r.pauses, ['pause', 'resume'])
  assert.deepEqual(seen, {
    id: 'q1',
    question: 'Which?',
    options: [{ label: 'A' }, { label: 'B' }],
    multiple: false,
    allowOther: false,
    step: { id: 's1' },
    runId: 'run-1',
    subagent: { id: 'h1', depth: 1 },
  })
  assert.deepEqual(r.events, [
    {
      type: 'user.question-asked',
      id: 'q1',
      question: 'Which?',
      options: [{ label: 'A' }, { label: 'B' }],
      multiple: false,
      allowOther: false,
      step: { id: 's1' },
      subagent: { id: 'h1', depth: 1 },
    },
    { type: 'user.question-answered', id: 'q1', action: 'choice', automatic: false, choice: ['B'] },
  ])
})

test('ask: an id is made when none is given; the two events share it', async () => {
  const r = rig(() => ({ declined: true }))
  await askTheUser(r.deps, r.call, valid)
  assert.equal(r.events.length, 2)
  assert.ok(typeof r.events[0].id === 'string' && r.events[0].id.length > 8)
  assert.equal(r.events[1].id, r.events[0].id)
})

test('ask: a bad input throws before anything - no event, no count, no pause, the host not called', async () => {
  let called = false
  const r = rig(() => {
    called = true
    return { declined: true }
  })
  await assert.rejects(
    askTheUser(r.deps, r.call, { question: 'Q?', options: ['A'] }),
    AskUserInputError,
  )
  assert.deepEqual([called, r.call.asked.count, r.events.length, r.pauses.length], [false, 0, 0, 0])
})

test('ask: the cap - at maxPerRun the model is told to decide; nobody is asked, no event, the count unchanged', async () => {
  let called = false
  const r = rig(
    () => {
      called = true
      return { declined: true }
    },
    { asked: { count: 2 } },
    { timeoutMs: 0, maxPerRun: 2 },
  )
  const out = await askTheUser(r.deps, r.call, valid)
  assert.deepEqual(out, {
    text: 'You have already asked the user 2 question(s) in this run - the most allowed. Do not ask again: decide yourself, and say in your answer what you assumed.',
  })
  assert.deepEqual([called, r.call.asked.count, r.events.length], [false, 2, 0])
  // One below the cap: asked.
  const r2 = rig(
    () => ({ declined: true }),
    { asked: { count: 1 } },
    { timeoutMs: 0, maxPerRun: 2 },
  )
  await askTheUser(r2.deps, r2.call, valid)
  assert.equal(r2.call.asked.count, 2)
})

test('ask: a run already stopped throws its reason - nobody asked, no event, nothing counted', async () => {
  const ac = new AbortController()
  ac.abort(Object.assign(new Error('stopped'), { name: 'AbortError' }))
  const r = rig(() => ({ declined: true }), { signal: ac.signal })
  await assert.rejects(askTheUser(r.deps, r.call, valid), /stopped/)
  assert.deepEqual([r.call.asked.count, r.events.length], [0, 0])
})

test('ask: a stop while waiting ends the wait at once - stopped, automatic, the host signal aborted, then the reason is thrown', async () => {
  const ac = new AbortController()
  let host: AbortSignal | undefined
  const r = rig(
    (_req, ctx) => {
      host = ctx.signal
      queueMicrotask(() => ac.abort(Object.assign(new Error('user stop'), { name: 'AbortError' })))
      return new Promise(() => {})
    },
    { signal: ac.signal },
  )
  await assert.rejects(askTheUser(r.deps, r.call, valid), /user stop/)
  assert.equal(host?.aborted, true)
  assert.equal((host?.reason as Error).name, 'AbortError')
  assert.deepEqual(r.events[1], {
    type: 'user.question-answered',
    id: r.events[0].id,
    action: 'stopped',
    automatic: true,
  })
  assert.deepEqual(r.pauses, ['pause', 'resume'])
})

test('ask: the timeout (mocked timers) - timeout, automatic, the host signal a TimeoutError, the model told', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let host: AbortSignal | undefined
  const r = rig(
    (_req, ctx) => {
      host = ctx.signal
      return new Promise(() => {})
    },
    {},
    { timeoutMs: 1000, maxPerRun: 3 },
  )
  const p = askTheUser(r.deps, r.call, valid)
  await new Promise<void>((resolve) => queueMicrotask(resolve))
  t.mock.timers.tick(999)
  await Promise.resolve()
  assert.equal(r.events.length, 1, 'not yet')
  t.mock.timers.tick(1)
  const out = await p
  assert.deepEqual(out, {
    text: 'The user did not answer in time. Do not ask again: go on with your best judgment, and say in your answer what you assumed.',
  })
  assert.equal((host?.reason as Error).name, 'TimeoutError')
  assert.deepEqual(r.events[1], {
    type: 'user.question-answered',
    id: r.events[0].id,
    action: 'timeout',
    automatic: true,
  })
})

test('ask: timeoutMs 0 sets no timer at all', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let answer: (v: unknown) => void = () => {}
  const r = rig(() => new Promise((resolve) => (answer = resolve)))
  const p = askTheUser(r.deps, r.call, valid)
  t.mock.timers.tick(ASK_USER_TIMEOUT_MAX_MS)
  await Promise.resolve()
  answer({ choice: ['A'] })
  assert.deepEqual(await p, { text: 'The user chose: "A". Go on with that.' })
})

test('ask: a failing handler is "not answered" - its message is never repeated', async () => {
  const logs: string[] = []
  const r = rig(() => {
    throw new TypeError('the person typed SECRET-123')
  })
  const out = await askTheUser({ ...r.deps, log: (m) => logs.push(m) }, r.call, valid)
  assert.match((out as { text: string }).text, /could not be put to the user or was not answered/)
  assert.deepEqual(r.events[1], {
    type: 'user.question-answered',
    id: r.events[0].id,
    action: 'declined',
    automatic: true,
    reason: 'handler-error',
  })
  assert.ok(!JSON.stringify([r.events, logs]).includes('SECRET-123'))
  assert.match(logs.join('\n'), /TypeError/)
})

test('ask: the host signal is never aborted once the host answered', async () => {
  let host: AbortSignal | undefined
  const r = rig((_req, ctx) => {
    host = ctx.signal
    return { choice: ['A'] }
  })
  await askTheUser(r.deps, r.call, valid)
  assert.equal(host?.aborted, false)
})

test('ask: other - the text goes to the model, never into an event', async () => {
  const r = rig(() => ({ other: 'TYPED-WORDS' }))
  const out = await askTheUser(r.deps, r.call, { ...valid, allowOther: true })
  assert.equal(
    (out as { text: string }).text,
    'The user did not pick an option and answered in their own words: "TYPED-WORDS". Go on with that.',
  )
  assert.ok(!JSON.stringify(r.events).includes('TYPED-WORDS'))
  assert.deepEqual(r.events[1], {
    type: 'user.question-answered',
    id: r.events[0].id,
    action: 'other',
    automatic: false,
  })
})

test('ask: { park: true } parks only when the call may park - else it is not answered', async () => {
  const parks = rig(() => ({ park: true }), { id: 'p_1', mayPark: true })
  const out = await askTheUser(parks.deps, parks.call, valid)
  assert.deepEqual(out, { park: { id: 'p_1', note: askUserNote(checkAskUserInput(valid)) } })
  assert.equal(parks.events.length, 1, 'asked, not answered: the answer comes with the resume')
  assert.equal(parks.call.asked.count, 1)
  const cannot = rig(() => ({ park: true }))
  const no = await askTheUser(cannot.deps, cannot.call, valid)
  assert.match((no as { text: string }).text, /was not answered/)
  assert.deepEqual(cannot.events[1], {
    type: 'user.question-answered',
    id: cannot.events[0].id,
    action: 'declined',
    automatic: true,
    reason: 'cannot-park',
  })
})

test('ask: an answer that does not fit is "not answered", automatic, invalid-answer', async () => {
  const r = rig(() => ({ choice: ['Z'] }))
  await askTheUser(r.deps, r.call, valid)
  assert.deepEqual(r.events[1], {
    type: 'user.question-answered',
    id: r.events[0].id,
    action: 'declined',
    automatic: true,
    reason: 'invalid-answer',
  })
})

// ── a parked question, answered on the resume ────────────────────────────

test('parked: the answer of the resume is checked against the question, announced with the item’s id, worded for the model', () => {
  const events: AskUserEvent[] = []
  const emit = (e: AskUserEvent) => events.push(e)
  assert.equal(
    answerParkedQuestion({ id: 'p_1', emit }, valid, { output: { choice: ['A'] } }),
    'The user chose: "A". Go on with that.',
  )
  assert.equal(
    answerParkedQuestion({ id: 'p_2', emit }, valid, { output: { choice: ['Z'] } }),
    'The question could not be put to the user or was not answered. Do not ask again: go on with your best judgment, and say in your answer what you assumed.',
  )
  assert.match(
    answerParkedQuestion({ id: 'p_3', emit }, valid, { error: 'gone' }),
    /was not answered/,
  )
  assert.match(
    answerParkedQuestion({ id: 'p_4', emit }, valid, { output: { other: 'x' } }),
    /was not answered/,
  )
  assert.deepEqual(events, [
    {
      type: 'user.question-answered',
      id: 'p_1',
      action: 'choice',
      automatic: false,
      choice: ['A'],
    },
    {
      type: 'user.question-answered',
      id: 'p_2',
      action: 'declined',
      automatic: true,
      reason: 'invalid-answer',
    },
    {
      type: 'user.question-answered',
      id: 'p_3',
      action: 'declined',
      automatic: true,
      reason: 'handler-error',
    },
    {
      type: 'user.question-answered',
      id: 'p_4',
      action: 'declined',
      automatic: true,
      reason: 'invalid-answer',
    },
  ])
})

test('note: the parked item’s note is the question and its options, as plain text', () => {
  assert.equal(
    askUserNote({
      question: 'How?',
      options: [{ label: 'Generate', description: 'uses the quota' }, { label: 'Draw' }],
      multiple: true,
      allowOther: true,
    }),
    [
      'Question for the user: How?',
      '1. Generate - uses the quota',
      '2. Draw',
      '(several may be chosen)',
      '(an answer in their own words is allowed)',
      'Answer with { "output": { "choice": ["<label>"] } }, { "output": { "other": "<text>" } } or { "output": { "declined": true } }.',
    ].join('\n'),
  )
})

test('clean: invisible characters removed, line endings normalized, a non-string is empty', () => {
  assert.equal(cleanAskUserText('a\u0000b‮c⁦d﻿e‍f'), 'abcdef')
  assert.equal(cleanAskUserText('a\r\nb'), 'a\nb')
  assert.equal(cleanAskUserText('a\n b\tc', true), 'a b c')
  assert.equal(cleanAskUserText(7), '')
})
