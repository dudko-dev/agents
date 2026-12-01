// The support bot's open_site_page, on the page's side (security boundary): the chat
// (`<dd-agent-chat>`) tells every tool result (`dd-agent-tool-result`); this decides whether one is
// a page to open NOW. Only a successful open_site_page call of a turn the visitor's own message
// started in this tab (`live`: never a replay after a reload, never another tab's turn), whose URL
// is on THIS page's origin exactly and whose path is one of the site's pages (the list the build
// puts on the chat: SupportChat.astro's `data-site-paths`; a docs page may carry a #anchor). The
// support Worker checks the same (examples/support-cloudflare's src/site.ts): a hijacked stream or
// a model talked into another address sends the visitor nowhere. No imports: unit-tested as it is
// (tests/open-page.test.ts).

export const OPEN_PAGE_TOOL = 'open_site_page'
export const ANCHOR = /^[a-z0-9][a-z0-9-]{0,79}$/

/** The URL to go to, or undefined when `detail` is anything but a page of the site to open now. */
export const pageToOpen = (
  detail: unknown,
  origin: string,
  paths: readonly string[],
): string | undefined => {
  if (!detail || typeof detail !== 'object') return undefined
  const d = detail as { tool?: unknown; ok?: unknown; live?: unknown; output?: unknown }
  if (d.tool !== OPEN_PAGE_TOOL || d.ok !== true || d.live !== true) return undefined
  const url = (d.output as { url?: unknown } | null | undefined)?.url
  if (typeof url !== 'string' || !url.startsWith(`${origin}/`)) return undefined
  // The rest exactly: a listed path, then nothing or a docs page's #anchor.
  const rest = url.slice(origin.length)
  const hash = rest.indexOf('#')
  const path = hash < 0 ? rest : rest.slice(0, hash)
  if (!paths.includes(path)) return undefined
  if (hash >= 0 && (!path.startsWith('/docs/') || !ANCHOR.test(rest.slice(hash + 1)))) {
    return undefined
  }
  // Compared as strings, exactly: nothing normalised (a listed path holds only [a-z0-9/-], so the
  // browser reads the same origin and path - no "@", "\", "..", "%", "?" can be in it).
  return url
}

/** The sessionStorage key that keeps the support panel open across the navigation it made. */
export const OPEN_PANEL_KEY = 'agent-support-panel-open'

/**
 * The chat's handler of `dd-agent-tool-result`: each call id once, nothing after a navigation that
 * leaves the page (one at most - the page goes away with it); an anchor of this very page goes
 * there without leaving. `go(url, leaves)` navigates.
 */
export const createPageOpener = (o: {
  origin: string
  paths: readonly string[]
  currentPath: () => string
  go: (url: string, leaves: boolean) => void
}) => {
  const opened = new Set<string>()
  let leaving = false
  return (detail: unknown): boolean => {
    const id = (detail as { callId?: unknown } | null | undefined)?.callId
    if (leaving || typeof id !== 'string' || !id || opened.has(id)) return false
    const url = pageToOpen(detail, o.origin, o.paths)
    if (!url) return false
    opened.add(id)
    const hash = url.indexOf('#')
    const path = url.slice(o.origin.length, hash < 0 ? undefined : hash)
    const leaves = path !== o.currentPath()
    if (leaves) leaving = true
    o.go(url, leaves)
    return true
  }
}
