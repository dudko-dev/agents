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
 * Reading the web (Settings → Tools): the core's `web_fetch` under its egress
 * policy - one https GET of a page or an API answer, from the hosts the person lists, or from any
 * public host when the list is empty (then every request is asked, as a write is). No cookies, no
 * referrer, no redirect followed, and in a browser only a site that allows cross-origin reads
 * answers. The assistant's self-configuration has no setting and no action for either value
 * (`self-settings.ts`). The Flutter app's switch and hosts, with the same defaults and bounds.
 */

export const DEFAULT_EGRESS_ALLOW = 'en.wikipedia.org, api.github.com'

/** The most of the hosts' text that is kept (the Flutter app's bound). */
export const EGRESS_ALLOW_MAX = 500

/**
 * The hosts' text as it may be kept: bounded, never something that looks like a secret, and either
 * empty (the person's "Any") or naming a host. A text that has something in it and names none -
 * a damaged record, an edited backup - would read as "any site", so it is not one: the default
 * list is read in its place.
 */
export const isEgressAllow = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length <= EGRESS_ALLOW_MAX &&
  !findSecret(value) &&
  (value.trim() === '' || egressHosts(value).length > 0)

/** "a.com, *.b.org c.net" as host patterns (the Flutter app's `parseHosts`). */
export const parseHosts = (text: string): string[] => text.split(/[\s,;]+/).filter(Boolean)

/** The hosts the policy holds: the core drops an entry that is nothing but dots and brackets. */
export const egressHosts = (text: string): string[] =>
  parseHosts(text).filter((host) => /[^.[\]]/.test(host))

/** A domain name, `*.` before it or not, or an IPv4 address or range: what is named to the model. */
const HOST_SHAPE = /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+\.?$|^\d{1,3}(\.\d{1,3}){3}(\/\d{1,2})?$/i

/** An IPv4 range, which a URL would cut to its address. */
const IPV4_RANGE = /^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/

/** Why a typed site was not added. */
export type SiteRefusal = 'secret' | 'bad' | 'duplicate' | 'full'

/** One site as compared with another: the case and a last dot do not matter. */
const same = (host: string): string => host.toLowerCase().replace(/\.+$/, '')

/**
 * What a person types or pastes as a site, down to its host: a URL to its host name (lower case,
 * punycode, no port, no last dot), a `*.` before it kept; an IPv4 range as it is.
 */
export const siteOf = (text: string): { site: string } | { refused: 'secret' | 'bad' } => {
  const typed = text.trim()
  if (findSecret(typed)) return { refused: 'secret' }
  if (IPV4_RANGE.test(typed)) return { site: typed }
  const [, scheme = 'https://', wildcard = '', rest = ''] =
    /^([a-z][a-z0-9+.-]*:\/\/)?(\*\.)?(.*)$/i.exec(typed) ?? []
  if (!/^https?:\/\/$/i.test(scheme)) return { refused: 'bad' }
  let url: URL
  try {
    url = new URL(scheme + rest)
  } catch {
    return { refused: 'bad' }
  }
  if (url.password) return { refused: 'secret' }
  const site = wildcard + same(url.hostname)
  return !url.username && HOST_SHAPE.test(site) ? { site } : { refused: 'bad' }
}

/** The stored text with one more site, or why not. */
export const addSite = (
  stored: string,
  typed: string,
): { hosts: string } | { refused: SiteRefusal } => {
  const read = siteOf(typed)
  if ('refused' in read) return read
  const now = egressHosts(stored)
  if (now.some((host) => same(host) === read.site)) return { refused: 'duplicate' }
  const hosts = [...now, read.site].join(', ')
  if (hosts.length > EGRESS_ALLOW_MAX) return { refused: 'full' }
  return isEgressAllow(hosts) ? { hosts } : { refused: 'secret' }
}

/**
 * The stored text without its site number `at`. Undefined for the last one: a text with no site
 * means ANY public site, which only the person's own choice may say.
 */
export const removeSite = (stored: string, at: number): string | undefined => {
  const now = egressHosts(stored)
  return now.length > 1 ? now.filter((_, i) => i !== at).join(', ') : undefined
}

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
