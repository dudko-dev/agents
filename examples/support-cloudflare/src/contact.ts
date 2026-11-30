// contact_author (security boundary): the agent decides to send, the server decides whether it is
// sent. The visitor controls neither the recipient (SUPPORT_AGENT_AUTHOR_EMAIL), nor the sender,
// subject or format (fixed: plain text, UTF-8, no HTML, no attachment - a link is text). The body
// is the agent's summary, the visitor's OWN message of the turn (quoted, length-capped - never the
// model's copy) and a reply contact only if the visitor wrote it in that message. Then, in order:
// the screener (spam, advertising, SEO, services, gibberish, abuse, injection: not sent), one per
// visitor per day, a cap per day for everyone, an exact duplicate of a message sent today dropped.
// Every outcome is a short text the model tells the visitor; nothing here throws at the model.
import { tool } from 'ai'
import { z } from 'zod'
import type { EmailVerdict } from './classifier.ts'
import type { ISupportConfig } from './config.ts'
import { bindTurnInput } from './gate.ts'

export const CONTACT_TOOL = 'contact_author'
export const SUBJECT = '[agent.dudko.dev] A message from a visitor of the support chat'
export const SUMMARY_MAX = 600
export const REPLY_TO_MAX = 200

export const RESULTS = {
  sent: 'sent: the author got the message. Do not promise a reply or a date.',
  empty: 'not_sent: there is no message from the visitor to send.',
  refused:
    'not_sent: this message cannot be sent to the author (it is not about the project, or looks like advertising or spam).',
  visitorLimit:
    'not_sent: this visitor has already sent the author a message today. Suggest a GitHub issue: https://github.com/dudko-dev/agents/issues',
  dayLimit:
    'not_sent: the author has received many messages today. Suggest trying tomorrow, or a GitHub issue: https://github.com/dudko-dev/agents/issues',
  duplicate: 'not_sent: the same message was already sent today.',
  replyTo: 'not_sent: reply_to must be a contact the visitor wrote in their message - ask them.',
  failed: 'not_sent: it could not be sent now. Suggest trying later.',
} as const

// Control characters (but newline and tab), bidirectional overrides and isolates: out.
const UNSAFE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f‪-‮⁦-⁩]/g
export const cleanText = (text: string, max: number): string => {
  const t = text.replace(/\r\n?/g, '\n').replace(UNSAFE, '').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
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
  replyTo?: string
  sessionId: string
}): string =>
  [
    'A visitor of the support chat on https://agent.dudko.dev asked to send you this.',
    '',
    'Summary (written by the support assistant):',
    o.summary,
    '',
    "The visitor's message, as they wrote it:",
    ...o.message.split('\n').map((l) => `> ${l}`),
    '',
    o.replyTo ? `Reply to (as the visitor gave it): ${o.replyTo}` : 'The visitor left no contact.',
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
  // The raw message to the author (send_email binding).
  send: (raw: string) => Promise<void>
  now?: () => number
  log?: (message: string, fields?: Record<string, unknown>) => void
}

export const contactAuthorTool = (d: IContactDeps) => {
  const now = d.now ?? Date.now
  const t = tool({
    description:
      'Send the author of the project one short plain-text e-mail on behalf of the visitor (their message of this turn is quoted as they wrote it). Only for a genuine message about the project; at most one per visitor per day.',
    inputSchema: z.object({
      summary: z
        .string()
        .describe('One or two neutral sentences, in English, of what the visitor wants.'),
      reply_to: z
        .string()
        .optional()
        .describe(
          'A contact the visitor wrote themselves (e-mail, GitHub handle), if they want a reply.',
        ),
    }),
    execute: async ({ summary, reply_to }) => {
      try {
        const message = cleanText(holder.input ?? '', d.email.quoteMaxChars)
        if (!message) return RESULTS.empty
        const replyTo =
          reply_to !== undefined ? cleanText(reply_to, REPLY_TO_MAX).replace(/\s+/g, ' ') : ''
        if (replyTo && !message.toLowerCase().includes(replyTo.toLowerCase())) {
          return RESULTS.replyTo
        }
        const sum = cleanText(summary, SUMMARY_MAX)
        const verdict = await d.screen(sum, message)
        if (verdict !== 'send') {
          d.log?.('contact refused', { verdict })
          return RESULTS.refused
        }
        const at = now()
        const day = dayOf(at)
        const until = nextDayAt(at)
        const owner = (await d.owner()) ?? `session:${d.sessionId}`
        if (!(await d.take(`email:visitor:${owner}:${day}`, d.email.perVisitorPerDay, until)).ok) {
          return RESULTS.visitorLimit
        }
        if (!(await d.take(`email:all:${day}`, d.email.perDay, until)).ok) return RESULTS.dayLimit
        const digest = await sha256(message.replace(/\s+/g, ' ').toLowerCase())
        if (!(await d.once(`email:dup:${digest}:${day}`, until))) return RESULTS.duplicate
        await d.send(
          plainTextEmail({
            from: d.email.from,
            to: d.email.to,
            body: emailBody({
              summary: sum,
              message,
              ...(replyTo ? { replyTo } : {}),
              sessionId: d.sessionId,
            }),
            now: at,
            id: crypto.randomUUID(),
          }),
        )
        d.log?.('contact sent')
        return RESULTS.sent
      } catch (err) {
        d.log?.('contact failed', { error: err instanceof Error ? err.message : String(err) })
        return RESULTS.failed
      }
    },
  })
  const holder = bindTurnInput(t)
  return t
}
