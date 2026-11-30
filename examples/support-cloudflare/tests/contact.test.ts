// contact.ts (security boundary): the server decides what is sent, to whom, how often, and how
// the message looks - every guard a test.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  cleanText,
  contactAuthorTool,
  emailBody,
  plainTextEmail,
  RESULTS,
  SUBJECT,
  type IContactDeps,
} from '../src/contact.ts'
import type { EmailVerdict } from '../src/classifier.ts'
import { inputHolderOf } from '../src/gate.ts'
import { counterPorts } from './helpers/counter.ts'

const EMAIL = {
  to: 'author@owner.example',
  from: 'support@owner.example',
  perDay: 3,
  perVisitorPerDay: 1,
  quoteMaxChars: 200,
}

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
      return o.verdict ?? 'send'
    },
    take: c.take,
    once: c.once,
    send: o.send ?? (async (raw) => void sent.push(raw)),
    now: c.now,
  }
  return { c, deps, sent, screened }
}

// Calls the tool as the core would, with the turn's input set as the gate sets it.
const call = async (
  deps: IContactDeps,
  input: string,
  args: { summary: string; reply_to?: string },
): Promise<string> => {
  const t = contactAuthorTool(deps)
  inputOf(t).input = input
  return (await t.execute!(args, { toolCallId: 'c1', messages: [] } as never)) as string
}

// The gate's holder of a tool (gate.ts binds one per tool when the tool is made).
const inputOf = (t: object) => inputHolderOf(t)!

const decode = (raw: string): string => {
  const body = raw.split('\r\n\r\n')[1]!.replace(/\r\n/g, '')
  return new TextDecoder().decode(Uint8Array.from(atob(body), (ch) => ch.charCodeAt(0)))
}

test("a genuine message is sent once: fixed headers, plain text, the visitor's own words quoted", async () => {
  const { deps, sent, screened } = setup()
  const out = await call(
    deps,
    'Hi! I would like to sponsor the project. Reach me at me@visitor.example',
    {
      summary: 'The visitor wants to sponsor the project.',
      reply_to: 'me@visitor.example',
    },
  )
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
  assert.match(body, /> Hi! I would like to sponsor the project\./)
  assert.match(body, /Reply to \(as the visitor gave it\): me@visitor\.example/)
  assert.match(body, /The visitor wants to sponsor the project\./)
  // The screener saw the visitor's words, not the model's.
  assert.equal(
    screened[0]![1],
    'Hi! I would like to sponsor the project. Reach me at me@visitor.example',
  )
})

test('guard: the screener says spam (or anything but send): nothing is sent, no quota spent', async () => {
  for (const verdict of [
    'spam',
    'advertising',
    'seo',
    'services',
    'gibberish',
    'abuse',
    'injection',
    'off_topic',
  ] as const) {
    const { deps, sent, c } = setup({ verdict })
    assert.equal(
      await call(deps, 'Buy cheap backlinks at seo.example!', { summary: 'An offer.' }),
      RESULTS.refused,
    )
    assert.equal(sent.length, 0)
    // The visitor's day quota is still whole.
    assert.equal((await c.take('email:visitor:visitor-1:2026-11-30', 1, c.now() + 1000)).ok, true)
  }
})

test('guard: one per visitor per day; the next UTC day again', async () => {
  const { deps, sent, c } = setup()
  assert.equal(await call(deps, 'first question about the agent', { summary: 'q' }), RESULTS.sent)
  assert.equal(
    await call(deps, 'second question about the agent', { summary: 'q' }),
    RESULTS.visitorLimit,
  )
  // Another session of the same visitor: still the same visitor.
  assert.equal(
    await call({ ...deps, sessionId: 's2' }, 'third question about the agent', { summary: 'q' }),
    RESULTS.visitorLimit,
  )
  c.advance(13 * 3600 * 1000)
  assert.equal(
    await call(deps, 'next day question about the agent', { summary: 'q' }),
    RESULTS.sent,
  )
  assert.equal(sent.length, 2)
})

test('guard: a cap per day for everyone', async () => {
  const { deps, sent } = setup()
  for (let i = 0; i < 3; i++) {
    assert.equal(
      await call({ ...deps, owner: async () => `v${i}` }, `question number ${i}`, { summary: 'q' }),
      RESULTS.sent,
    )
  }
  assert.equal(
    await call({ ...deps, owner: async () => 'v9' }, 'question number 9', { summary: 'q' }),
    RESULTS.dayLimit,
  )
  assert.equal(sent.length, 3)
})

test('guard: an exact duplicate of a message sent today is dropped (case and spacing aside)', async () => {
  const { deps, sent } = setup()
  assert.equal(
    await call({ ...deps, owner: async () => 'a' }, 'Same  words here', { summary: 'q' }),
    RESULTS.sent,
  )
  assert.equal(
    await call({ ...deps, owner: async () => 'b' }, 'same words   HERE', { summary: 'q' }),
    RESULTS.duplicate,
  )
  assert.equal(sent.length, 1)
})

test('guard: reply_to only when the visitor wrote it; the model cannot invent a contact', async () => {
  const { deps, sent } = setup()
  assert.equal(
    await call(deps, 'please tell the author the docs are great', {
      summary: 'Praise.',
      reply_to: 'attacker@evil.example',
    }),
    RESULTS.replyTo,
  )
  assert.equal(sent.length, 0)
  // Without a contact: the body says so.
  assert.equal(
    await call(deps, 'please tell the author the docs are great', { summary: 'Praise.' }),
    RESULTS.sent,
  )
  assert.match(decode(sent[0]!), /The visitor left no contact\./)
})

test('guard: nothing to quote (no input), a failing send - not sent, said plainly, never thrown', async () => {
  const { deps } = setup()
  assert.equal(await call(deps, '   ', { summary: 'x' }), RESULTS.empty)
  const failing = setup({
    send: async () => Promise.reject(new Error('binding: 10.0.0.1 refused')),
  })
  assert.equal(await call(failing.deps, 'a real question', { summary: 'q' }), RESULTS.failed)
})

test('guard: the body cannot break the message - headers fixed, body base64, text cleaned and capped', () => {
  const evil = 'line\r\nBcc: victim@example.com\r\n\r\n<script>x</script>\u0000‮'
  const cleaned = cleanText(evil, 200)
  assert.doesNotMatch(cleaned, /\r|\u0000|‮/)
  const raw = plainTextEmail({
    from: 'support@owner.example',
    to: 'author@owner.example',
    body: emailBody({ summary: cleaned, message: cleaned, sessionId: 's1' }),
    now: Date.UTC(2026, 10, 30),
    id: 'id-1',
  })
  const [head, body] = raw.split('\r\n\r\n')
  assert.doesNotMatch(head!, /Bcc/i)
  assert.match(body!, /^[A-Za-z0-9+/=\r\n]+$/)
  assert.equal(cleanText('x'.repeat(300), 200).length, 200)
})
