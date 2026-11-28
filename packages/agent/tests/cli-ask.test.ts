import assert from 'node:assert/strict'
import { createInterface } from 'node:readline/promises'
import { PassThrough } from 'node:stream'
import test, { type TestContext } from 'node:test'
import { askTheUser, type AskUserEvent } from '../src/ask-user-shared.ts'
import {
  ASK_ATTEMPTS,
  answerOfLine,
  answerQuestionAtPrompt,
  askUserPrompt,
  parseAskUserMode,
  questionClosedLine,
} from '../src/cli/ask.ts'
import { createPromptQuestions } from '../src/cli/questions.ts'
import { HELP } from '../src/cli/args.ts'
import type { IAskUserRequest } from '../src/types.ts'

// The agent's own question at the terminal (cli/ask.ts, AGENT_ASK_USER=on): numbered choices, one
// line read, a line that is no answer asked for again - over a REAL readline/promises interface
// on in-memory streams, asked by the REAL shared ask function.

const req = (over: Partial<IAskUserRequest> = {}): IAskUserRequest => ({
  id: 'q1',
  question: 'How should I make the picture?',
  options: [
    { label: 'Generate an image', description: 'uses the image quota' },
    { label: 'Draw it (SVG)' },
    { label: 'Both' },
  ],
  multiple: false,
  allowOther: false,
  ...over,
})

test('AGENT_ASK_USER: off by default; on / off and their spellings; anything else is an error', () => {
  for (const raw of [undefined, '', 'off', 'false', '0', 'no', ' OFF ']) {
    assert.equal(parseAskUserMode(raw), 'off', String(raw))
  }
  for (const raw of ['on', 'true', '1', 'yes', 'On']) {
    assert.equal(parseAskUserMode(raw), 'on', raw)
  }
  assert.throws(() => parseAskUserMode('maybe'), /AGENT_ASK_USER must be on \| off/)
})

test('the help names AGENT_ASK_USER and what to type', () => {
  assert.match(
    HELP,
    /AGENT_ASK_USER {14}on lets the agent ask YOU a question with numbered choices/,
  )
  assert.match(
    HELP,
    /With AGENT_ASK_USER=on, a question of the agent is printed with numbered choices/,
  )
})

test('prompt: the question, numbered options with their descriptions, and what may be typed', () => {
  assert.equal(
    askUserPrompt(req()),
    [
      '[question] the agent asks: How should I make the picture?',
      '           1. Generate an image - uses the image quota',
      '           2. Draw it (SVG)',
      '           3. Both',
      '           a number, Enter to skip: ',
    ].join('\n'),
  )
  assert.match(
    askUserPrompt(
      req({ multiple: true, allowOther: true, subagent: { id: 'abcdef123456', depth: 1 } }),
    ),
    /^\[question\] a helper \(abcdef12\) asks: .*\n[\s\S]*numbers \(several: 1 3\), or your own answer, Enter to skip: $/,
  )
  // An escape sequence never reaches the screen, whatever the text holds.
  assert.ok(!askUserPrompt(req({ question: 'Q\u001b[31m?' })).includes('\u001b'))
})

test('a line: a number picks; several only when multiple; Enter, 0 or skip declines; text only with allowOther', () => {
  assert.deepEqual(answerOfLine(req(), '2'), { choice: ['Draw it (SVG)'] })
  assert.deepEqual(answerOfLine(req(), ' 1 '), { choice: ['Generate an image'] })
  assert.equal(answerOfLine(req(), '1 3'), undefined)
  assert.deepEqual(answerOfLine(req({ multiple: true }), '3, 1 3'), {
    choice: ['Both', 'Generate an image'],
  })
  for (const skip of ['', '  ', '0', 's', 'skip', 'SKIP']) {
    assert.deepEqual(answerOfLine(req(), skip), { declined: true }, JSON.stringify(skip))
  }
  assert.equal(answerOfLine(req(), '4'), undefined)
  assert.equal(answerOfLine(req(), 'a watercolour'), undefined)
  assert.deepEqual(answerOfLine(req({ allowOther: true }), 'a watercolour'), {
    other: 'a watercolour',
  })
  // A number out of range with allowOther is the person's words, not a pick.
  assert.deepEqual(answerOfLine(req({ allowOther: true }), '7'), { other: '7' })
})

const terminal = (t: TestContext) => {
  const input = new PassThrough()
  const output = new PassThrough()
  let shown = ''
  output.on('data', (d: Buffer) => (shown += d.toString()))
  const rl = createInterface({ input, output, terminal: false })
  t.after(() => rl.close())
  const printed: string[] = []
  const questions = createPromptQuestions({
    question: (prompt, options) => rl.question(prompt, options),
    print: (line) => printed.push(line),
    approvalPrompt: (r) => `[approve] ${r.toolName}? `,
  })
  return {
    questions,
    printed,
    shown: () => shown,
    type: (line: string) => input.write(`${line}\n`),
  }
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i += 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }
}

test('at the prompt: a line that is no answer is asked for again, then the question counts as skipped', async () => {
  const lines = ['nope', '9', '2']
  const asked: string[] = []
  const answer = await answerQuestionAtPrompt(req(), async (prompt) => {
    asked.push(prompt)
    return lines.shift() as string
  })
  assert.deepEqual(answer, { choice: ['Draw it (SVG)'] })
  assert.equal(asked.length, 3)
  assert.match(asked[1], /one number from 1 to 3 or Enter to skip: $/)
  const never = await answerQuestionAtPrompt(req(), async () => 'nope')
  assert.deepEqual(never, { declined: true })
  assert.equal(ASK_ATTEMPTS, 3)
})

const askAt = (questions: ReturnType<typeof terminal>['questions'], timeoutMs: number) => {
  const events: AskUserEvent[] = []
  let settled: unknown = 'pending'
  void askTheUser(
    { handler: questions.question as never, settings: { timeoutMs, maxPerRun: 3 } },
    { emit: (e) => events.push(e), asked: { count: 0 } },
    { question: 'How?', options: ['Generate', 'Draw'] },
  ).then(
    (v) => (settled = v),
    (e: unknown) => (settled = e),
  )
  return { events, state: () => settled }
}

test('at the prompt: the REAL ask - a number typed is the choice, nothing is printed', async (t) => {
  const term = terminal(t)
  const q = askAt(term.questions, 0)
  await flush()
  assert.match(
    term.shown(),
    /\[question\] the agent asks: How\?\n {11}1\. Generate\n {11}2\. Draw\n/,
  )
  term.type('2')
  await flush()
  assert.deepEqual(q.state(), { text: 'The user chose: "Draw". Go on with that.' })
  assert.deepEqual(term.printed, [])
})

test("at the prompt: the question's bound closes it with one line; the next question is shown", async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const term = terminal(t)
  const q = askAt(term.questions, 1000)
  await flush()
  t.mock.timers.tick(1000)
  await flush()
  assert.match((q.state() as { text: string }).text, /did not answer in time/)
  const answered = q.events.find((e) => e.type === 'user.question-answered')
  assert.equal(answered?.type === 'user.question-answered' && answered.action, 'timeout')
  assert.deepEqual(term.printed, [
    `[question] closed: no answer within 1000 ms (askUser.timeoutMs) - the agent goes on with its own judgment`,
  ])
  assert.equal(term.questions.closedAtPrompt(answered!.id), true)
  assert.equal(
    questionClosedLine('x'),
    '[question] closed: x - the agent goes on with its own judgment',
  )
  // The prompt goes on: the next question is shown and answered.
  const next = askAt(term.questions, 0)
  await flush()
  term.type('1')
  await flush()
  assert.deepEqual(next.state(), { text: 'The user chose: "Generate". Go on with that.' })
})
