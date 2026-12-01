// open_site_page (security boundary): the bot may OPEN a page of agent.dudko.dev for the visitor -
// their browser goes there - and nothing else. The tool performs nothing itself: it checks the
// path in code and returns `{ url }`; the call and its result reach the visitor's browser in the
// session's event stream, and the site's support chat (apps/site, src/scripts/open-page.ts) checks
// the URL again before it navigates - a hijacked stream or a model talked into another address
// must not send the visitor anywhere else.
//
// The paths: exactly the site's pages of the generated knowledge (scripts/knowledge.mjs: the
// site's own pages, its docs, the builds it mounts) - no /mcp/*, no file for machines, no query.
// A docs page may carry a #anchor (a heading of it): lower-case letters, digits and dashes. Any
// other string - a scheme, a host, "//", "\", "..", "@", "%", "?", a control character, another
// path - is refused. The comparison is exact: nothing is normalised first.
import { tool } from 'ai'
import { z } from 'zod'
import { KNOWLEDGE } from './skills.ts'

export const OPEN_PAGE_TOOL = 'open_site_page'
export const SITE_ORIGIN = 'https://agent.dudko.dev'
export const SITE_PATHS: readonly string[] = KNOWLEDGE.site.pages.map((p) => p.path)
export const ANCHOR = /^[a-z0-9][a-z0-9-]{0,79}$/

/** The page's URL when `path` is one the bot may open; otherwise undefined. */
export const sitePageUrl = (
  path: unknown,
  paths: readonly string[] = SITE_PATHS,
): string | undefined => {
  if (typeof path !== 'string') return undefined
  const hash = path.indexOf('#')
  const page = hash < 0 ? path : path.slice(0, hash)
  if (!paths.includes(page)) return undefined
  if (hash >= 0) {
    if (!page.startsWith('/docs/')) return undefined
    if (!ANCHOR.test(path.slice(hash + 1))) return undefined
  }
  return SITE_ORIGIN + path
}

export const OPEN_RESULTS = {
  refused:
    'not_opened: that is not a page of the site. Use one of the paths the skill "site" lists, e.g. /pipeline/.',
} as const

export const openSitePageTool = (paths: readonly string[] = SITE_PATHS) =>
  tool({
    description:
      'Open a page of agent.dudko.dev for the visitor: their browser goes to it, in the same tab, and the chat stays open there. Only when the visitor asks to open, go to or be shown a page. `path` is exactly one of the paths the skill "site" lists (e.g. /pipeline/); a docs page may end in #anchor. Nothing else can be opened.',
    inputSchema: z.object({
      path: z.string().describe('A path of the site, e.g. /pipeline/ or /docs/react/chat/'),
    }),
    execute: async ({ path }) => {
      const url = sitePageUrl(path, paths)
      return url ? { url } : { opened: false, reason: OPEN_RESULTS.refused }
    },
  })
