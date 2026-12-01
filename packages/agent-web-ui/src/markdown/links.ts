/**
 * Which links an answer may keep (a renderer's `linkAllowed`): a host's list of hosts, each
 * `host` or `host/path` - `dudko.dev`, `github.com/dudko-dev`, `npmjs.com/package/@dudko.dev`. A
 * link the list does not name is drawn as its words (and its address, as text): a public chat
 * that should only send people to its own sites (examples/support-cloudflare). Without a list,
 * nothing changes: every link `safeHref` takes stays a link.
 *
 * The rules (each a guard, `tests/markdown.test.ts`): `http(s)` only (no `mailto:`, no other
 * scheme); the host EXACTLY one of the list's, case-insensitive - no subdomain (`evil.dudko.dev`),
 * no look-alike (`dudko.dev.evil.com`); no user or password in the address (`dudko.dev@evil.com`
 * is evil.com's, `user@dudko.dev` refused anyway); the default port only; a path in the entry is a
 * prefix by whole segments (`github.com/dudko-dev` takes `/dudko-dev` and `/dudko-dev/agents`,
 * never `/dudko-devil`), compared after the URL parser's normalisation (`/x/../dudko-dev` is
 * `/dudko-dev`, `%2e%2e` too) and before any percent-decoding.
 */
export const linkHostAllowed = (href: string, hosts: readonly string[]): boolean => {
  let u: URL
  try {
    u = new URL(href.trim())
  } catch {
    return false
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false
  if (u.username !== '' || u.password !== '' || u.port !== '') return false
  const host = u.hostname.toLowerCase()
  for (const entry of hosts) {
    const e = entry.trim()
    const slash = e.indexOf('/')
    const eHost = (slash < 0 ? e : e.slice(0, slash)).toLowerCase()
    const ePath = slash < 0 ? '' : e.slice(slash).replace(/(?<!\/)\/+$/, '')
    if (!eHost || eHost !== host) continue
    if (!ePath) return true
    if (u.pathname === ePath || u.pathname.startsWith(`${ePath}/`)) return true
  }
  return false
}

/** `linkHostAllowed` bound to a list, for a renderer's `linkAllowed`. */
export const linkPolicyOf =
  (hosts: readonly string[]): ((href: string) => boolean) =>
  (href) =>
    linkHostAllowed(href, hosts)

/**
 * A list of hosts as an attribute writes it (`<dd-agent-chat link-hosts="dudko.dev
 * github.com/dudko-dev">`): separated by commas or blanks, empty entries dropped; an entry with a
 * scheme, a query, a fragment, a user or a port makes the whole list empty (the attribute is
 * wrong: no link is kept - never "every link"). No attribute: `undefined` (no allowlist).
 */
export const parseLinkHosts = (value: string | null | undefined): string[] | undefined => {
  if (value === null || value === undefined) return undefined
  const entries = value
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  const ok = entries.every((e) => /^[A-Za-z0-9.-]+(\/[A-Za-z0-9._~@%+-]+)*\/?$/.test(e))
  return ok ? entries : []
}
