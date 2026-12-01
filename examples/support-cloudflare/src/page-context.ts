// The page the visitor is on (security boundary): the chat on agent.dudko.dev sends the page's
// `path` and `title` with each message (the site turns on those two collectors only). Both are
// UNTRUSTED - a visitor can send anything. The Worker takes only these two keys (`contextKeys`,
// the gateway drops every other), and this check keeps a context only when its `path` is one of
// the site's own pages (`site.pages` of knowledge.generated.json, generated from the site's pages
// and its docs list); the title the model reads is then the SITE's title for that page, never the
// one that was sent. Anything else - no path, an unknown path, a query, another host - is dropped
// (the message goes on without a context).
import { KNOWLEDGE } from './skills.ts'

export const SUPPORT_CONTEXT_KEYS = ['path', 'title'] as const

export type SitePage = { path: string; title: string }

// A path as the site writes its pages ends in a slash; the page is then found by an EXACT match
// with the site's list - that match is the guard (a query, a fragment, another host, a "..", a
// path without its leading slash are simply not on the list).
const normalize = (raw: string): string => (raw.endsWith('/') ? raw : `${raw}/`)

export const sitePageOf = (
  raw: unknown,
  pages: readonly SitePage[] = KNOWLEDGE.site.pages,
): SitePage | undefined => {
  if (typeof raw !== 'string') return undefined
  if (raw.length > 512) return undefined
  const path = normalize(raw)
  return pages.find((p) => p.path === path)
}

/** swarm-shared's `checkContext`: the site's page and its own title, or nothing. */
export const checkSupportContext = (
  context: Record<string, string | number | boolean>,
  pages: readonly SitePage[] = KNOWLEDGE.site.pages,
): Record<string, string> | undefined => {
  const page = sitePageOf(context.path, pages)
  return page ? { path: page.path, title: page.title } : undefined
}
