// The support Worker's own admission of a write (create, message) - swarm-shared's `admit` hook,
// so it runs AFTER the visitor's credential, the session's owner and the swarm's own-caller buckets
// (per visitor, per address, per /48): a request one of them refuses spends nothing here. The
// swarm's buckets for every visitor (per minute and per day) come AFTER it: a request refused here
// spends nothing of those, and one they refuse gets the day's count back (what this returns).
// Here, in this order (security boundary, each a test):
//
//   1. the client's network (its ASN, request.cf.asn): a token bucket                 429
//   2. a new session: Turnstile (turnstile.ts)                                       403
//   3. a message to a session: its turns so far, its tokens so far                   429
//   4. the day's turn budget: an exact count per UTC day (counter.ts)                 429
//
// 429s carry Retry-After. A store that cannot be reached throws (swarm-shared: a 503 that names
// nothing). Operators (GATEWAY_TOKENS) are not visitors: only the budget applies to them.
import {
  HttpError,
  type AdmissionGiveBack,
  type IAdmission,
  type IRateLimiter,
  type ISessionView,
} from 'swarm-shared'
import type { ISupportConfig } from './config.ts'
import { dayOf, nextDayAt } from './contact.ts'
import { TURNSTILE_HEADER, type TurnstileRefusal } from './turnstile.ts'

export interface IAdmissionDeps {
  limits: ISupportConfig['limits']
  rate: IRateLimiter
  take: (key: string, cap: number, ends: number) => Promise<{ ok: boolean }>
  // Gives back one `take` under `key`.
  release: (key: string) => Promise<void>
  turnstile: (
    token: string | null,
    ip: string | undefined,
  ) => Promise<{ ok: true } | { ok: false; reason: TurnstileRefusal }>
  // The session's view (its turns): undefined when there is none.
  view: (sessionId: string) => Promise<ISessionView | undefined>
  now?: () => number
  log?: (message: string, fields?: Record<string, unknown>) => void
}

const retryIn = (ms: number): Record<string, string> => ({
  'retry-after': String(Math.max(1, Math.ceil(ms / 1000))),
})

export const asnOf = (request: Request): number | undefined => {
  const asn = (request as { cf?: { asn?: unknown } }).cf?.asn
  return typeof asn === 'number' && Number.isSafeInteger(asn) && asn > 0 ? asn : undefined
}

export const sessionTokens = (view: ISessionView): number =>
  view.turns.reduce((sum, t) => sum + (t.usage?.totalTokens ?? 0), 0)

export const createAdmission =
  (d: IAdmissionDeps) =>
  async (a: IAdmission): Promise<AdmissionGiveBack> => {
    const now = (d.now ?? Date.now)()
    const visitor = a.principal.kind === 'visitor'
    if (visitor && d.limits.asn) {
      const asn = asnOf(a.request)
      if (asn !== undefined) {
        const r = await d.rate.take(`asn:${asn}`, {
          capacity: d.limits.asn.burst,
          refillPerSecond: d.limits.asn.perMinute / 60,
        })
        if (!r.ok) {
          throw new HttpError(
            429,
            'rate_limited',
            'too many messages: try again later',
            retryIn(r.retryAfterMs),
          )
        }
      }
    }
    if (visitor && a.route === 'create') {
      const ip = a.request.headers.get('cf-connecting-ip') ?? undefined
      const t = await d.turnstile(a.request.headers.get(TURNSTILE_HEADER), ip)
      if (!t.ok) {
        d.log?.('turnstile refused', { reason: t.reason })
        throw new HttpError(
          403,
          t.reason === 'missing' ? 'turnstile_required' : 'turnstile_failed',
          'please complete the check, then send your message again',
        )
      }
    }
    if (a.route === 'message' && a.sessionId !== undefined) {
      const view = await d.view(a.sessionId)
      if (view) {
        const turns = view.turns.length + view.queued.length
        if (turns >= d.limits.turnsPerSession || sessionTokens(view) >= d.limits.sessionMaxTokens) {
          throw new HttpError(
            429,
            'session_limit',
            'this chat has reached its length: start a new chat',
            retryIn(86_400_000),
          )
        }
      }
    }
    const dayKey = `turns:${dayOf(now)}`
    const day = await d.take(dayKey, d.limits.turnsPerDay, nextDayAt(now))
    if (!day.ok) {
      throw new HttpError(
        429,
        'daily_limit',
        'the assistant has answered all it can today: try again tomorrow',
        retryIn(nextDayAt(now) - now),
      )
    }
    return () => d.release(dayKey)
  }
