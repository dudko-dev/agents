// Cloudflare Turnstile, checked by the server before a session's first turn (security boundary):
// POST /sessions carries the widget's token in `cf-turnstile-response`. The token is used ONCE
// (seen first here, before siteverify - a replay is refused even if siteverify would take it),
// sent to siteverify with the client's address, and taken only when siteverify says success for
// one of our host names. The session it creates belongs to the visitor whose cookie came with it:
// that is the binding - every later message reaches only that visitor's session.
export const TURNSTILE_HEADER = 'cf-turnstile-response'
// A token lives 300 seconds.
export const TOKEN_TTL_MS = 300_000
const TOKEN = /^[A-Za-z0-9._:-]{10,2048}$/

export type TurnstileRefusal =
  'missing' | 'malformed' | 'replayed' | 'failed' | 'hostname' | 'error'

export interface ITurnstileDeps {
  secret: string
  hostnames: string[]
  verifyUrl: string
  fetch?: typeof fetch
  once: (key: string, ends: number) => Promise<boolean>
  digest: (text: string) => Promise<string>
  now?: () => number
}

export const verifyTurnstile = async (
  d: ITurnstileDeps,
  token: string | null | undefined,
  remoteIp: string | undefined,
): Promise<{ ok: true } | { ok: false; reason: TurnstileRefusal }> => {
  if (!token) return { ok: false, reason: 'missing' }
  if (!TOKEN.test(token)) return { ok: false, reason: 'malformed' }
  const now = (d.now ?? Date.now)()
  if (!(await d.once(`turnstile:${await d.digest(token)}`, now + TOKEN_TTL_MS))) {
    return { ok: false, reason: 'replayed' }
  }
  const form = new FormData()
  form.set('secret', d.secret)
  form.set('response', token)
  if (remoteIp) form.set('remoteip', remoteIp)
  let body: { success?: unknown; hostname?: unknown }
  try {
    const res = await (d.fetch ?? fetch)(d.verifyUrl, { method: 'POST', body: form })
    if (!res.ok) return { ok: false, reason: 'error' }
    body = (await res.json()) as typeof body
  } catch {
    return { ok: false, reason: 'error' }
  }
  if (body.success !== true) return { ok: false, reason: 'failed' }
  const host = typeof body.hostname === 'string' ? body.hostname.toLowerCase() : ''
  if (!d.hostnames.includes(host)) return { ok: false, reason: 'hostname' }
  return { ok: true }
}
