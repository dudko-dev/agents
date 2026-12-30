import {
  createWebSearchTool,
  findSecret,
  WEB_SEARCH_TOOL,
  type AgentToolSet,
  type CredentialStore,
  type IEgressPolicy,
  type ISearchConfig,
} from '@dudko.dev/agent-web'

/**
 * Reading the web (Settings → App and data → Tools): the core's `web_fetch` under its egress
 * policy - one https GET of a page or an API answer, from the hosts the person lists, or from any
 * public host when the list is empty (then every request is asked, as a write is). No cookies, no
 * referrer, no redirect followed, and in a browser only a site that allows cross-origin reads
 * answers. The assistant's self-configuration has no setting and no action for either value
 * (`self-settings.ts`). The Flutter app's switch and hosts, with the same defaults and bounds.
 */

export const DEFAULT_EGRESS_ALLOW = 'en.wikipedia.org, api.github.com'

/** The most of the hosts' text that is kept (the Flutter app's bound). */
export const EGRESS_ALLOW_MAX = 500

/** The hosts' text as it may be kept: bounded, and never something that looks like a secret. */
export const isEgressAllow = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= EGRESS_ALLOW_MAX && !findSecret(value)

/** "a.com, *.b.org c.net" as host patterns (the Flutter app's `parseHosts`). */
export const parseHosts = (text: string): string[] => text.split(/[\s,;]+/).filter(Boolean)

/** The hosts the policy holds: the core drops an entry that is nothing but dots and brackets. */
export const egressHosts = (text: string): string[] =>
  parseHosts(text).filter((host) => /[^.[\]]/.test(host))

/** A domain name, `*.` before it or not, or an IPv4 address or range: what is named to the model. */
const HOST_SHAPE = /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+\.?$|^\d{1,3}(\.\d{1,3}){3}(\/\d{1,2})?$/i

/**
 * Where `web_fetch` reads, in the instruction's words. An entry that is not shaped like a host is
 * never written into the instruction (the text may come from a backup); the policy keeps it.
 */
export const readableFrom = (hosts: readonly string[]): string => {
  const named = hosts.filter((host) => HOST_SHAPE.test(host))
  if (named.length) return `only from these sites: ${named.join(', ')}`
  return hosts.length ? 'only from the sites the user allowed' : 'from any public site'
}

/** What a run gets of the web: the parts of its config, and the tools beside the run's own. */
export interface WebRun {
  config: { egress?: IEgressPolicy; search?: ISearchConfig; credentials?: CredentialStore }
  tools: AgentToolSet
}

export const webRun = ({
  hosts,
  deny,
  searching,
}: {
  /** The hosts `web_fetch` may read; empty: any public host. Undefined: no `web_fetch`. */
  hosts: readonly string[] | undefined
  /** Hosts no request of the run's goes to (the Chrome extension's sites set to Deny). */
  deny?: readonly string[] | undefined
  /** `searchConfig`'s result; undefined: web search is off. */
  searching: { search: ISearchConfig; credentials?: CredentialStore } | undefined
}): WebRun => {
  if (!hosts) {
    if (!searching) return { config: {}, tools: {} }
    const { search, credentials } = searching
    return { config: { search, ...(credentials ? { credentials } : {}) }, tools: {} }
  }
  const denied = deny?.length ? { deny: [...deny] } : {}
  const config = { egress: { allow: [...hosts], ...denied } }
  if (!searching) return { config, tools: {} }
  // The core keeps of a search's results only what the run's `egress` may fetch: under a short
  // list of hosts to READ, a search would find next to nothing. The two are separate switches, so
  // the search is mounted beside `web_fetch` with a policy of its own: results on any public
  // site, the denied hosts still left out.
  return {
    config,
    tools: {
      [WEB_SEARCH_TOOL]: createWebSearchTool({
        search: searching.search,
        egress: { protocols: ['https', 'http'], ...denied },
        ...(searching.credentials ? { credentials: searching.credentials } : {}),
      }),
    },
  }
}
