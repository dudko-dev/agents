import { findSecret } from '@dudko.dev/agent-web/secrets'

/**
 * Reading the web (Settings → Tools): the core's `web_fetch` under its egress
 * policy - one https GET of a page or an API answer, from the hosts the person lists, or from any
 * public host when the list is empty (then every request is asked, as a write is). With a list,
 * another public https site is asked about in the chat (`egress.ask`); "Always" there adds its
 * host to the list (`allowSite`), marked as from a chat. No cookies, no referrer, no redirect
 * followed, and in a browser only a site that allows cross-origin reads answers. The assistant's
 * self-configuration has no setting and no action for any of these values (`self-settings.ts`).
 * The Flutter app's switch and hosts, with the same defaults and bounds.
 *
 * The list only, with nothing of the core: the settings read it, so it is in the main chunk, where
 * the core would come with zod before its `jitless` config (a CSP violation) and with its weight.
 * What a run gets of it: `web-run.ts`.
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
export const same = (host: string): string => host.toLowerCase().replace(/\.+$/, '')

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

/** The most marks of a site added from a chat that are kept (a list holds fewer sites). */
export const CHAT_SITES_MAX = 100

/**
 * A host as "Always" in a chat stores it: one exact host as `siteOf` writes it - never a
 * wildcard, a range or a URL.
 */
export const isChatSite = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length > 253 || /[*/]/.test(value)) return false
  const read = siteOf(value)
  return 'site' in read && read.site === value
}

/** The stored marks of the sites added from a chat, as they may be kept. */
export const parseChatSites = (value: unknown): string[] =>
  Array.isArray(value) ? [...new Set(value.filter(isChatSite))].slice(-CHAT_SITES_MAX) : []

/** What Settings → Tools keeps of the sites: the list's text, and which hosts a chat added. */
export interface StoredSites {
  egressAllow: string
  egressFromChat?: string[] | undefined
}

/**
 * "Always" on a site the chat asked about: the change to the settings that keeps it, by the rules
 * of a typed site, or why it is not kept. No change where the list already has the host, or is
 * empty: that is "Any", and one host there would make it the only one read.
 */
export const allowSite = (
  stored: StoredSites,
  host: string,
): { patch: Partial<StoredSites>; refused?: Exclude<SiteRefusal, 'duplicate'> } => {
  const sites = egressHosts(stored.egressAllow)
  if (sites.length === 0) return { patch: {} }
  const read = siteOf(host)
  if ('refused' in read) return { patch: {}, refused: read.refused }
  // The host as the core asked about it, or nothing: not what a URL or a pattern would be cut to.
  if (read.site !== same(host) || !isChatSite(read.site)) return { patch: {}, refused: 'bad' }
  const next = addSite(stored.egressAllow, host)
  if ('refused' in next)
    return next.refused === 'duplicate' ? { patch: {} } : { patch: {}, refused: next.refused }
  const marks = (stored.egressFromChat ?? []).filter((h) => sites.some((s) => same(s) === h))
  return {
    patch: {
      egressAllow: next.hosts,
      egressFromChat: parseChatSites([...marks, same(host)]),
    },
  }
}

/**
 * The marks after the person's own change of the list from `before` to `after`: a site they took
 * away, or typed themselves, is not one a chat added. A change to or from "Any" keeps them, as the
 * list comes back.
 */
export const keptChatSites = (
  marks: readonly string[] | undefined,
  before: string,
  after: string,
): string[] => {
  const was = egressHosts(before).map(same)
  const is = egressHosts(after).map(same)
  if (!was.length || !is.length) return [...(marks ?? [])]
  return (marks ?? []).filter((h) => was.includes(h) && is.includes(h))
}

/**
 * Whether the list `wanted` is `built` - the one the agent going was made with - and more: no host
 * taken off, neither of them "Any". The agent going can finish its run with the shorter list (a
 * host "Always" added it reads already, another it asks about), so it is not made again under it.
 */
export const onlyAdded = (
  built: readonly string[] | undefined,
  wanted: readonly string[] | undefined,
): boolean => !!built?.length && !!wanted?.length && built.every((h) => wanted.includes(h))

/**
 * Where `web_fetch` reads, in the instruction's words. An entry that is not shaped like a host is
 * never written into the instruction (the text may come from a backup); the policy keeps it.
 */
export const readableFrom = (hosts: readonly string[]): string => {
  const named = hosts.filter((host) => HOST_SHAPE.test(host))
  if (named.length) return `from these sites without asking: ${named.join(', ')}`
  return hosts.length ? 'from the sites the user allowed' : 'from any public site'
}
