// contact.ts (security boundary): the server decides what is sent, to whom, how often, and how
// the message looks - every guard a test.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  cleanText,
  contactAuthorTool,
  emailBody,
  MIN_LETTERS,
  plainTextEmail,
  RESULTS,
  SUBJECT,
  visitorWords,
  type IContactDeps,
} from '../src/contact.ts'
import { EMAIL_VERDICTS, SENDABLE_VERDICTS, type EmailVerdict } from '../src/classifier.ts'
import { inputHolderOf } from '../src/gate.ts'
import { counterPorts } from './helpers/counter.ts'

const EMAIL = {
  to: 'author@owner.example',
  from: 'support@owner.example',
  perDay: 3,
  perVisitorPerDay: 1,
  quoteMaxChars: 400,
}

// A message with substance and a contact, as a visitor would write it.
const REAL = (n = 1, contact = 'me@visitor.dev') =>
  `I found a bug number ${n}: the agent loses its history after compaction on Node 22. Reach me at ${contact}`

const setup = (o: { verdict?: EmailVerdict; owner?: string; send?: () => Promise<void> } = {}) => {
  const c = counterPorts()
  const sent: string[] = []
  const screened: [string, string][] = []
  const deps: IContactDeps = {
    sessionId: 's1',
    email: EMAIL,
    owner: async () => o.owner ?? 'visitor-1',
    screen: async (summary, message) => {
      screened.push([summary, message])
      return o.verdict ?? 'bug_report'
    },
    take: c.take,
    once: c.once,
    release: c.release,
    send: o.send ?? (async (raw) => void sent.push(raw)),
    now: c.now,
  }
  return { c, deps, sent, screened }
}

// Calls the tool as the core would, with the turn's input (and the visitor's earlier messages)
// set as the gate sets them. A model's extra `reply_to` is passed to show it is ignored.
const call = async (
  deps: IContactDeps,
  input: string,
  args: { summary: string; reply_to?: string },
  earlier: string[] = [],
): Promise<string> => {
  const t = contactAuthorTool(deps)
  inputOf(t).input = input
  inputOf(t).earlier = earlier
  return (await t.execute!(args as never, { toolCallId: 'c1', messages: [] } as never)) as string
}

// The gate's holder of a tool (gate.ts binds one per tool when the tool is made).
const inputOf = (t: object) => inputHolderOf(t)!

const decode = (raw: string): string => {
  const body = raw.split('\r\n\r\n')[1]!.replace(/\r\n/g, '')
  return new TextDecoder().decode(Uint8Array.from(atob(body), (ch) => ch.charCodeAt(0)))
}

// The visitor's day allowance is whole: a take of it succeeds (and is given back).
const allowanceWhole = async (c: ReturnType<typeof counterPorts>, owner = 'visitor-1') => {
  const key = `email:visitor:${owner}:2026-11-30`
  const ok = (await c.take(key, 1, c.now() + 1000)).ok
  if (ok) await c.release(key)
  return ok
}

test("a genuine message is sent once: fixed headers, plain text, the visitor's own words quoted", async () => {
  const { deps, sent, screened } = setup()
  const input =
    'Hi! I would like to sponsor the project and discuss a partnership. Reach me at me@visitor.dev'
  const out = await call(deps, input, { summary: 'The visitor wants to sponsor the project.' })
  assert.equal(out, RESULTS.sent)
  assert.equal(sent.length, 1)
  const raw = sent[0]!
  const [head] = raw.split('\r\n\r\n')
  assert.match(head!, /^From: agent\.dudko\.dev support <support@owner\.example>\r\n/)
  assert.match(head!, /\r\nTo: <author@owner\.example>\r\n/)
  assert.match(head!, new RegExp(`\\r\\nSubject: ${SUBJECT.replace(/[[\].]/g, '\\$&')}\\r\\n`))
  assert.match(head!, /Content-Type: text\/plain; charset=utf-8/)
  assert.match(head!, /Content-Transfer-Encoding: base64/)
  assert.doesNotMatch(raw, /text\/html|multipart|Content-Disposition|Reply-To:/i)
  const body = decode(raw)
  assert.match(body, /> Hi! I would like to sponsor the project/)
  assert.match(body, /Reply to \(e-mail, from the visitor's words\): me@visitor\.dev/)
  assert.match(body, /The visitor wants to sponsor the project\./)
  // The screener saw the visitor's words, not the model's.
  assert.equal(screened[0]![1], input)
})

test("guard: no contact in the visitor's words - not sent, the agent is told to ask; nothing spent", async () => {
  const { deps, sent, screened, c } = setup()
  for (const input of [
    'I found a bug: the agent loses its history after compaction on Node 22, please fix it.',
    'I found a bug: the agent loses its history after compaction. my email is in my profile',
    'I found a bug: the agent loses its history after compaction. Mail foo@example.com',
    'I found a bug: the agent loses its history after compaction. Write to @ or t.me/ please',
    'I found a bug: the agent loses its history after compaction. See https://evil.example/x',
  ]) {
    assert.equal(await call(deps, input, { summary: 'A bug.' }), RESULTS.noContact, input)
  }
  // The model's own reply_to is never a contact.
  assert.equal(
    await call(deps, REAL(1, 'nobody'), { summary: 'A bug.', reply_to: 'me@visitor.dev' }),
    RESULTS.noContact,
  )
  assert.equal(sent.length, 0)
  assert.equal(screened.length, 0)
  assert.equal(await allowanceWhole(c), true)
})

test('the contact may come in a later message: the earlier ones are quoted, the parsed contact used', async () => {
  const { deps, sent } = setup()
  const out = await call(
    deps,
    'my telegram: @visitor_dev',
    { summary: 'A feature proposal.', reply_to: 'attacker@evil.dev' },
    ['Please add a Vue 2 adapter to agent-web: our old dashboard cannot move to Vue 3 this year.'],
  )
  assert.equal(out, RESULTS.sent)
  const body = decode(sent[0]!)
  assert.match(body, /> Please add a Vue 2 adapter/)
  assert.match(body, /> my telegram: @visitor_dev/)
  assert.match(
    body,
    /Reply to \(Telegram, from the visitor's words\): https:\/\/t\.me\/visitor_dev/,
  )
  assert.doesNotMatch(body, /attacker/)
})

test("guard: the floor - fewer than MIN_LETTERS letters of the visitor's own words (contact aside) is not sent", async () => {
  const { deps, sent, screened, c } = setup()
  // The live case: no detail at all (and a contact does not make it longer).
  assert.equal(
    await call(deps, 'ок, отправь фидбэк что это классное сообщение me@visitor.dev', {
      summary: 'Praise.',
    }),
    RESULTS.tooShort,
  )
  assert.equal(
    await call(deps, 'test github.com/visitor-dev https://t.me/visitor_dev', { summary: 't' }),
    RESULTS.tooShort,
  )
  assert.equal(screened.length, 0)
  assert.equal(sent.length, 0)
  assert.equal(await allowanceWhole(c), true)
  // Just over the floor: it goes on to the screener.
  const words = 'a'.repeat(MIN_LETTERS)
  assert.equal(await call(deps, `${words} me@visitor.dev`, { summary: 'x' }), RESULTS.sent)
})

test('guard: trivial, spam (anything but the sendable categories): nothing sent, no allowance spent', async () => {
  for (const verdict of EMAIL_VERDICTS.filter((v) => !SENDABLE_VERDICTS.has(v))) {
    const { deps, sent, c } = setup({ verdict })
    assert.equal(
      await call(deps, REAL(), { summary: 'x' }),
      verdict === 'trivial' ? RESULTS.trivial : RESULTS.refused,
      verdict,
    )
    assert.equal(sent.length, 0)
    assert.equal(await allowanceWhole(c), true, verdict)
  }
  // The sendable ones are exactly these.
  assert.deepEqual([...SENDABLE_VERDICTS].sort(), [
    'bug_report',
    'collaboration',
    'feature_proposal',
    'feedback',
    'question',
  ])
})

test('guard: one per visitor per day; the next UTC day again', async () => {
  const { deps, sent, c } = setup()
  assert.equal(await call(deps, REAL(1), { summary: 'q' }), RESULTS.sent)
  assert.equal(await call(deps, REAL(2), { summary: 'q' }), RESULTS.visitorLimit)
  // Another session of the same visitor: still the same visitor.
  assert.equal(
    await call({ ...deps, sessionId: 's2' }, REAL(3), { summary: 'q' }),
    RESULTS.visitorLimit,
  )
  c.advance(13 * 3600 * 1000)
  assert.equal(await call(deps, REAL(4), { summary: 'q' }), RESULTS.sent)
  assert.equal(sent.length, 2)
})

test('guard: a cap per day for everyone - the refused visitor keeps their allowance', async () => {
  const { deps, sent, c } = setup()
  for (let i = 0; i < 3; i++) {
    assert.equal(
      await call({ ...deps, owner: async () => `v${i}` }, REAL(i), { summary: 'q' }),
      RESULTS.sent,
    )
  }
  assert.equal(
    await call({ ...deps, owner: async () => 'v9' }, REAL(9), { summary: 'q' }),
    RESULTS.dayLimit,
  )
  assert.equal(sent.length, 3)
  assert.equal(await allowanceWhole(c, 'v9'), true)
})

test('guard: an exact duplicate of a message sent today is dropped - its sender keeps the allowance', async () => {
  const { deps, sent, c } = setup()
  assert.equal(
    await call({ ...deps, owner: async () => 'a' }, REAL(1), { summary: 'q' }),
    RESULTS.sent,
  )
  assert.equal(
    await call({ ...deps, owner: async () => 'b' }, REAL(1).toUpperCase().replace(' ', '   '), {
      summary: 'q',
    }),
    RESULTS.duplicate,
  )
  assert.equal(sent.length, 1)
  assert.equal(await allowanceWhole(c, 'b'), true)
  // ...and the day's cap was given back too: two more fit under 3.
  for (const [o, n] of [
    ['c', 11],
    ['d', 12],
  ] as const) {
    assert.equal(
      await call({ ...deps, owner: async () => o }, REAL(n), { summary: 'q' }),
      RESULTS.sent,
    )
  }
})

test('guard: nothing to quote, a failing send - not sent, said plainly, never thrown; a failed send spends nothing', async () => {
  const { deps } = setup()
  assert.equal(await call(deps, '   ', { summary: 'x' }), RESULTS.empty)
  const failing = setup({
    send: async () => Promise.reject(new Error('binding: 10.0.0.1 refused')),
  })
  assert.equal(await call(failing.deps, REAL(), { summary: 'q' }), RESULTS.failed)
  assert.equal(await allowanceWhole(failing.c), true)
  // The same message can be sent once the binding works (the duplicate mark was given back too).
  const ok = { ...failing.deps, send: async () => {} }
  assert.equal(
    await call({ ...ok, owner: async () => 'other' }, REAL(), { summary: 'q' }),
    RESULTS.sent,
  )
})

test('guard: the body cannot break the message - headers fixed, body base64, text cleaned and capped', () => {
  const evil = 'line\r\nBcc: victim@example.com\r\n\r\n<script>x</script>\u0000‮'
  const cleaned = cleanText(evil, 200)
  assert.doesNotMatch(cleaned, /\r|\u0000|‮/)
  const raw = plainTextEmail({
    from: 'support@owner.example',
    to: 'author@owner.example',
    body: emailBody({
      summary: cleaned,
      message: cleaned,
      contact: { kind: 'email', value: 'me@visitor.dev' },
      sessionId: 's1',
    }),
    now: Date.UTC(2026, 10, 30),
    id: 'id-1',
  })
  const [head, body] = raw.split('\r\n\r\n')
  assert.doesNotMatch(head!, /Bcc/i)
  assert.match(body!, /^[A-Za-z0-9+/=\r\n]+$/)
  assert.equal(cleanText('x'.repeat(300), 200).length, 200)
  // Several messages: capped from the start, the newest words kept.
  const w = visitorWords(['a'.repeat(300), 'the newest words'], 100)
  assert.equal(w.length, 100)
  assert.match(w, /the newest words$/)
})
