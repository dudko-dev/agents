/**
 * `@dudko.dev/agent-web/site-headers`: the rules of `egress.siteHeaders` without the agent - for a
 * settings form, or an app's first script. No `ai`, no `zod`: the rules' own file and nothing else.
 */
export {
  SITE_HEADERS_MAX,
  SITE_HEADER_MAX_CHARS,
  siteEntryProblem,
  siteHeaderNameProblem,
  siteHeaderValueProblem,
  type IEgressSiteHeaders,
  type SiteEntryProblem,
  type SiteHeadersSource,
} from './tools/site-keys.js'
