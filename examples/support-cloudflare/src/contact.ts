// contact_author (security boundary): the agent decides to send, the server decides whether it is
// sent. The visitor controls neither the recipient (SUPPORT_AGENT_AUTHOR_EMAIL), nor the sender,
// subject or format (fixed: plain text, UTF-8, no HTML, no attachment - a link is text). The body
// is the agent's summary, the visitor's OWN recent messages (quoted, length-capped - never the
// model's copy) and the reply contact parsed from them (reply-contact.ts - never the model's).
// Then, in order, each refusal spending nothing:
//   1. a reply contact the visitor wrote (an e-mail, Telegram, GitHub) - else not sent: ask;
//   2. at least MIN_LETTERS letters of the visitor's own words, the contact aside;
//   3. the screener: only a question, a bug report, a feature proposal, a collaboration inquiry
//      or concrete feedback (SENDABLE_VERDICTS) - trivial, spam, advertising, ...: not sent;
//   4. one per visitor per day, a cap per day for everyone, an exact duplicate of a message sent
//      today dropped - a count taken is given back when a later step refuses or the send fails.
// Every outcome is a short text the model tells the visitor; nothing here throws at the model.
import { tool } from 'ai'
import { z } from 'zod'
import type { EmailVerdict } from './classifier.ts'
import type { ISupportConfig } from './config.ts'
import { SENDABLE_VERDICTS } from './classifier.ts'
import { bindTurnInput } from './gate.ts'
import { lettersOf, parseReplyContact, type IReplyContact } from './reply-contact.ts'

export const CONTACT_TOOL = 'contact_author'
export const SUBJECT = '[agent.dudko.dev] A message from a visitor of the support chat'
export const SUMMARY_MAX = 600
// The floor of substance: letters of the visitor's own words, the contact aside.
export const MIN_LETTERS = 40

const CONTACT_LABEL: Record<IReplyContact['kind'], string> = {
  email: 'e-mail',
  telegram: 'Telegram',
  github: 'GitHub',
}

export const RESULTS = {
  sent: 'sent: the author got the message. Do not promise a reply or a date.',
  empty: 'not_sent: there is no message from the visitor to send.',
  noContact:
    "not_sent: the visitor has not written a contact for the author's reply. Ask them, in their language, to write one in the chat - an e-mail address, a Telegram @username or t.me link, or a GitHub username or github.com profile link - together with what exactly to tell the author; then call the tool again. Never make one up.",
  tooShort:
    'not_sent: the message says too little to send. Tell the visitor politely, in their language, that the author gets only messages with substance - a question, a bug with details, a proposal, concrete feedback (what and why) - and ask them to write it, with a contact for the reply.',
  trivial:
    'not_sent: thanks, praise, a test or a comment about this chat is not sent to the author. Tell the visitor politely, in their language, that only a concrete message (a question, a bug with details, a proposal, feedback saying what and why) with a contact for the reply is sent, and that they can write one.',
  refused:
    'not_sent: this message cannot be sent to the author (it is not about the project, or looks like advertising or spam).',
  visitorLimit:
    'not_sent: this visitor has already sent the author a message today. Suggest a GitHub issue: https://github.com/dudko-dev/agents/issues',
  dayLimit:
    'not_sent: the author has received many messages today. Suggest trying tomorrow, or a GitHub issue: https://github.com/dudko-dev/agents/issues',
  duplicate: 'not_sent: the same message was already sent today.',
  failed: 'not_sent: it could not be sent now. Suggest trying later.',
} as const

// Control characters (but newline and tab), bidirectional overrides and isolates: out.
const UNSAFE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f‪-‮⁦-⁩]/g
export const cleanText = (text: string, max: number): string => {
  const t = text.replace(/\r\n?/g, '\n').replace(UNSAFE, '').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

// The visitor's messages, oldest first, joined - capped from the START, so the newest words stay.
export const visitorWords = (messages: readonly string[], max: number): string => {
  const t = messages
    .map((m) => cleanText(m, max))
    .filter(Boolean)
    .join('\n\n')
  return t.length > max ? `…${t.slice(t.length - (max - 1))}` : t
}

export const dayOf = (now: number): string => new Date(now).toISOString().slice(0, 10)
export const nextDayAt = (now: number): number => {
  const d = new Date(now)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)
}

export const sha256 = async (text: string): Promise<string> => {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export const emailBody = (o: {
  summary: string
  message: string
  contact: IReplyContact
  sessionId: string
}): string =>
  [
    'A visitor of the support chat on https://agent.dudko.dev asked to send you this.',
    '',
    'Summary (written by the support assistant):',
    o.summary,
    '',
    "The visitor's messages, as they wrote them (oldest first):",
    ...o.message.split('\n').map((l) => `> ${l}`),
    '',
    `Reply to (${CONTACT_LABEL[o.contact.kind]}, from the visitor's words): ${o.contact.value}`,
    '',
    `Chat session: ${o.sessionId}`,
    '',
  ].join('\n')

const base64Lines = (text: string): string => {
  const bytes = new TextEncoder().encode(text)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return (btoa(bin).match(/.{1,76}/g) ?? []).join('\r\n')
}

// A whole RFC 5322 message: fixed headers (no header carries a visitor's text), the body base64
// so that no line of it can be read as a header or end the message.
export const plainTextEmail = (o: {
  from: string
  to: string
  body: string
  now: number
  id: string
}): string =>
  [
    `From: agent.dudko.dev support <${o.from}>`,
    `To: <${o.to}>`,
    `Subject: ${SUBJECT}`,
    `Date: ${new Date(o.now).toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${o.id}@${o.from.split('@')[1]}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    'Auto-Submitted: auto-generated',
    '',
    base64Lines(o.body),
    '',
  ].join('\r\n')

export interface IContactDeps {
  sessionId: string
  email: ISupportConfig['email']
  // The session's owner: the visitor (swarm-shared's anonymous id).
  owner: () => Promise<string | undefined>
  screen: (summary: string, message: string) => Promise<EmailVerdict>
  // An exact counter: one more under `cap` until `expiresAt`, or refused.
  take: (key: string, cap: number, expiresAt: number) => Promise<{ ok: boolean }>
  // True the first time `key` is seen before `expiresAt`.
  once: (key: string, expiresAt: number) => Promise<boolean>
  // Gives back one taken under `key` (a later step refused, or the send failed).
  release: (key: string) => Promise<void>
  // The raw message to the author (send_email binding).
  send: (raw: string) => Promise<void>
  now?: () => number
  log?: (message: string, fields?: Record<string, unknown>) => void
}

export const contactAuthorTool = (d: IContactDeps) => {
  const now = d.now ?? Date.now
  const t = tool({
    description:
      'Send the author of the project one short plain-text e-mail on behalf of the visitor (their own recent messages are quoted as they wrote them, and the reply contact is taken from them). Only for a message with substance about the project, and only once the visitor has written a contact (e-mail, Telegram, GitHub); at most one per visitor per day.',
    inputSchema: z.object({
      summary: z
        .string()
        .describe('One or two neutral sentences, in English, of what the visitor wants.'),
    }),
    execute: async ({ summary }) => {
      const taken: string[] = []
      const giveBack = async () => {
        for (const key of taken.splice(0).reverse()) await d.release(key).catch(() => {})
      }
      try {
        const own = [...(holder.earlier ?? []), holder.input ?? '']
        const message = visitorWords(own, d.email.quoteMaxChars)
        if (!message) return RESULTS.empty
        const contact = parseReplyContact(own.map((m) => cleanText(m, d.email.quoteMaxChars)))
        if (!contact) {
          d.log?.('contact refused', { verdict: 'no_contact' })
          return RESULTS.noContact
        }
        if (lettersOf(message) < MIN_LETTERS) {
          d.log?.('contact refused', { verdict: 'too_short' })
          return RESULTS.tooShort
        }
        const sum = cleanText(summary, SUMMARY_MAX)
        const verdict = await d.screen(sum, message)
        if (!SENDABLE_VERDICTS.has(verdict)) {
          d.log?.('contact refused', { verdict })
          return verdict === 'trivial' ? RESULTS.trivial : RESULTS.refused
        }
        const at = now()
        const day = dayOf(at)
        const until = nextDayAt(at)
        const owner = (await d.owner()) ?? `session:${d.sessionId}`
        const visitorKey = `email:visitor:${owner}:${day}`
        if (!(await d.take(visitorKey, d.email.perVisitorPerDay, until)).ok) {
          return RESULTS.visitorLimit
        }
        taken.push(visitorKey)
        const allKey = `email:all:${day}`
        if (!(await d.take(allKey, d.email.perDay, until)).ok) {
          await giveBack()
          return RESULTS.dayLimit
        }
        taken.push(allKey)
        const digest = await sha256(message.replace(/\s+/g, ' ').toLowerCase())
        const dupKey = `email:dup:${digest}:${day}`
        if (!(await d.once(dupKey, until))) {
          await giveBack()
          return RESULTS.duplicate
        }
        taken.push(dupKey)
        await d.send(
          plainTextEmail({
            from: d.email.from,
            to: d.email.to,
            body: emailBody({ summary: sum, message, contact, sessionId: d.sessionId }),
            now: at,
            id: crypto.randomUUID(),
          }),
        )
        d.log?.('contact sent', { kind: contact.kind })
        return RESULTS.sent
      } catch (err) {
        await giveBack()
        d.log?.('contact failed', { error: err instanceof Error ? err.message : String(err) })
        return RESULTS.failed
      }
    },
  })
  const holder = bindTurnInput(t)
  return t
}
