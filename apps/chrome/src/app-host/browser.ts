import { protectedReason } from '../guard.ts'
import {
  acceptReport,
  contextEntries,
  contextOn,
  contextScriptNeeded,
  CONTEXT_KEY,
  parseContextSwitches,
  reportsAfter,
  type ActiveTabState,
  type ContextReport,
  type ContextSwitches,
} from '../page-context.ts'
import { DEVTOOLS_KEY, request } from '../protocol.ts'
import { parseSiteRules, ruleFor, siteOf, SITE_RULES_KEY, type SiteRule } from '../site-rules.ts'
import type { SiteRules } from '../site-rules.ts'
import { WEBMCP_KEY } from '../webmcp.ts'

/**
 * What the side panel knows of the browser, for the extension's part of the app (`index.ts`): the
 * person's site rules, the page-context switches, the active tab, the sites granted, the DevTools
 * switch and the microphone - one store, started once, followed through Chrome's events, read by
 * the Browser tab, the site bar, the page tools (`rules`) and the page context (`entries`).
 *
 * Every write here is the PERSON's (a click in the panel): no tool writes a rule, a switch or a
 * grant. A grant is asked of Chrome with the site's two origins (`chrome.permissions.request`, which
 * needs the click's gesture).
 */

export interface SiteRow {
  site: string
  rule: SiteRule
  /** Chrome holds the site's permission. */
  granted: boolean
}

export interface SiteAsk {
  site: string
  /** Absent: of no chat the panel knows. */
  chat?: string
}

export interface BrowserSnapshot {
  loaded: boolean
  rules: SiteRules
  switches: ContextSwitches
  /** The active tab of the last focused window (not incognito). */
  activeTab?: ActiveTabState
  /** The active tab's site, when it is a page the agent may ever read (http(s), not protected). */
  site?: string
  /** Chrome holds that site's permission. */
  siteGranted: boolean
  /** The sites with a rule or a grant, sorted. */
  sites: SiteRow[]
  devtools: boolean
  /** The person's switch for sites' own tools (WebMCP), off by default. */
  webmcp: boolean
  /** The microphone's permission for the extension's origin. */
  mic: 'granted' | 'denied' | 'prompt' | 'unknown'
  /**
   * Cards waiting because a site's rule is Ask (the page tools' `onAsk`), the newest last, each
   * with the chat that asks.
   */
  asking?: readonly SiteAsk[]
}

const EMPTY: BrowserSnapshot = {
  loaded: false,
  rules: {},
  switches: parseContextSwitches(undefined),
  siteGranted: false,
  sites: [],
  devtools: false,
  webmcp: false,
  mic: 'unknown',
}

export const originsOf = (site: string): string[] => [`https://${site}/*`, `http://${site}/*`]

/** The sites Chrome granted one by one (a pattern such as `https://*\/*` names no site). */
export const grantedSites = (origins: readonly string[]): string[] =>
  origins
    .filter((o) => !o.includes('*.') && !/^\w+:\/\/\*\//.test(o))
    .map((o) => siteOf(o.replace(/\/\*$/, '/')))
    .filter((s): s is string => Boolean(s))

let snapshot: BrowserSnapshot = EMPTY
const listeners = new Set<() => void>()
const reports = new Map<number, ContextReport>()
let started = false

const set = (next: Partial<BrowserSnapshot>) => {
  snapshot = { ...snapshot, ...next }
  for (const l of [...listeners]) l()
}

export const subscribe = (listener: () => void): (() => void) => {
  start()
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const getSnapshot = (): BrowserSnapshot => snapshot

/** The rules as they are now (the page tools read them at each call). */
export const currentRules = (): SiteRules => snapshot.rules

const hasAccess = (site: string): Promise<boolean> =>
  chrome.permissions.contains({ origins: originsOf(site) }).catch(() => false)

/** Everything derived from Chrome's state, read again. */
const refresh = async (): Promise<void> => {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => [])
  const activeTab: ActiveTabState | undefined =
    tab?.id !== undefined && !tab.incognito
      ? { id: tab.id, url: tab.url ?? tab.pendingUrl, title: tab.title }
      : undefined
  const url = activeTab?.url
  const site = siteOf(url)
  const readable = site && !protectedReason(url) ? site : undefined
  const all = await chrome.permissions.getAll().catch(() => ({ origins: [] as string[] }))
  const names = [...new Set([...Object.keys(snapshot.rules), ...grantedSites(all.origins ?? [])])]
  const sites: SiteRow[] = []
  for (const s of names.sort())
    sites.push({
      site: s,
      rule: Object.hasOwn(snapshot.rules, s) ? snapshot.rules[s] : 'ask',
      granted: await hasAccess(s),
    })
  const stored = await chrome.storage.local.get([DEVTOOLS_KEY, WEBMCP_KEY]).catch(() => ({}))
  set({
    loaded: true,
    activeTab,
    site: readable,
    siteGranted: readable ? await hasAccess(readable) : false,
    sites,
    devtools: (stored as Record<string, unknown>)[DEVTOOLS_KEY] === true,
    webmcp: (stored as Record<string, unknown>)[WEBMCP_KEY] === true,
  })
}

const readMic = async (): Promise<void> => {
  const status = await navigator.permissions
    .query({ name: 'microphone' as PermissionName })
    .catch(() => undefined)
  set({ mic: status ? (status.state as BrowserSnapshot['mic']) : 'unknown' })
  if (status) status.onchange = () => void readMic()
}

const syncContextScript = async (): Promise<void> => {
  await chrome.runtime
    .sendMessage(request('context_script', { on: contextScriptNeeded(snapshot.switches) }))
    .catch(() => {})
}

/** Started on first use: the stored rules and switches, then Chrome's events. */
export const start = (): void => {
  if (started || typeof chrome === 'undefined' || !chrome.storage) return
  started = true
  void (async () => {
    const stored = await chrome.storage.local.get([SITE_RULES_KEY, CONTEXT_KEY])
    snapshot = {
      ...snapshot,
      rules: parseSiteRules(stored[SITE_RULES_KEY]),
      switches: parseContextSwitches(stored[CONTEXT_KEY]),
    }
    // An update of the extension drops the script it registered: put back while it is needed.
    if (contextScriptNeeded(snapshot.switches)) await syncContextScript()
    await refresh()
    void readMic()
  })()
  // A content script's report: only from this extension, a top frame, a readable page, in the
  // strict shape (`acceptReport`).
  chrome.runtime.onMessage.addListener((message, sender) => {
    const accepted = acceptReport(message, sender, chrome.runtime.id)
    if (accepted) reports.set(accepted.tabId, accepted.report)
    return false
  })
  chrome.tabs.onActivated.addListener(({ tabId }) => {
    reportsAfter(reports, { kind: 'activated', tabId })
    void refresh()
  })
  chrome.tabs.onUpdated.addListener((tabId, change) => {
    reportsAfter(reports, { kind: 'updated', tabId, change })
    if (tabId === snapshot.activeTab?.id) void refresh()
  })
  chrome.tabs.onRemoved.addListener((tabId) => reportsAfter(reports, { kind: 'removed', tabId }))
  chrome.windows.onFocusChanged.addListener(() => void refresh())
  chrome.permissions.onAdded.addListener(() => void refresh())
  chrome.permissions.onRemoved.addListener(() => void refresh())
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return
    if (changes[SITE_RULES_KEY]) set({ rules: parseSiteRules(changes[SITE_RULES_KEY].newValue) })
    if (changes[CONTEXT_KEY]) set({ switches: parseContextSwitches(changes[CONTEXT_KEY].newValue) })
    if (changes[SITE_RULES_KEY] || changes[DEVTOOLS_KEY] || changes[WEBMCP_KEY]) void refresh()
  })
  // DevTools stays attached only while a panel that used it is open (each window has its own).
  addEventListener('pagehide', () => {
    void chrome.runtime.sendMessage(request('debugger_detach', { own: true })).catch(() => {})
  })
}

const saveRules = async (next: SiteRules): Promise<void> => {
  const rules = parseSiteRules(next)
  set({ rules })
  await chrome.storage.local.set({ [SITE_RULES_KEY]: rules })
  await refresh()
}

/** The person's rule for a site (Settings → Browser, or the site bar). */
export const setRule = (site: string, rule: SiteRule): Promise<void> =>
  saveRules({ ...snapshot.rules, [site]: rule })

/** Ask Chrome for the site - from a click (the gesture Chrome requires). A new site starts at Ask. */
export const grant = async (site: string): Promise<boolean> => {
  const ok = await chrome.permissions.request({ origins: originsOf(site) })
  if (ok && !Object.hasOwn(snapshot.rules, site))
    await saveRules({ ...snapshot.rules, [site]: 'ask' })
  if (ok && contextScriptNeeded(snapshot.switches)) await syncContextScript()
  await refresh()
  return ok
}

/** Remove the site: its rule, and Chrome's permission. */
export const forget = async (site: string): Promise<void> => {
  const next = { ...snapshot.rules }
  delete next[site]
  await chrome.permissions.remove({ origins: originsOf(site) }).catch(() => false)
  await saveRules(next)
}

/** The DevTools switch (`DEVTOOLS_KEY`, read by the worker on every use). */
export const setDevtools = async (on: boolean): Promise<void> => {
  await chrome.storage.local.set({ [DEVTOOLS_KEY]: on })
  if (!on) await chrome.runtime.sendMessage(request('debugger_detach', {})).catch(() => {})
  await refresh()
}

/** The switch for sites' own tools (`WEBMCP_KEY`, read by the worker on every use). */
export const setWebmcp = async (on: boolean): Promise<void> => {
  set({ webmcp: on })
  await chrome.storage.local.set({ [WEBMCP_KEY]: on })
  await refresh()
}

/** The site tools are mounted while this is true (`withSiteTools`). */
export const webmcpOn = (): boolean => snapshot.webmcp

/** One of the three page-context switches. */
export const setSwitch = async (key: keyof ContextSwitches, on: boolean): Promise<void> => {
  const switches = { ...snapshot.switches, [key]: on }
  set({ switches })
  await chrome.storage.local.set({ [CONTEXT_KEY]: switches })
  await syncContextScript()
}

/** The microphone's page: a tab of the extension where Chrome can ask (a side panel cannot). */
export const openMicPage = (): void => {
  void chrome.tabs.create({ url: chrome.runtime.getURL('mic.html') })
}

/** What goes with the next message: only what a switch turned on (`contextEntries`). */
export const entries = (): Record<string, string | undefined> =>
  contextEntries({
    switches: snapshot.switches,
    rules: snapshot.rules,
    tab: snapshot.activeTab,
    reports,
  })

export const sharing = (s: ContextSwitches): boolean => contextOn(s)

/**
 * A page tool of the chat `chat` is asking on `site` because its rule is Ask: the site bar offers
 * the rule beside the card until it is answered (`PageToolDeps.onAsk`).
 */
export const askingOn = (site: string, chat?: string): (() => void) => {
  const ask: SiteAsk = { site, ...(chat !== undefined ? { chat } : {}) }
  set({ asking: [...(snapshot.asking ?? []), ask] })
  return () => set({ asking: snapshot.asking?.filter((other) => other !== ask) })
}

/**
 * The site the bar explains in the chat `chat`: its newest card's. A card of a chat that is not
 * shown is not seen, and nothing is offered for it.
 */
export const askingIn = (s: BrowserSnapshot, chat: string): string | undefined =>
  [...(s.asking ?? [])].reverse().find((a) => a.chat === undefined || a.chat === chat)?.site

/** The rule the site bar shows for the active tab. */
export const activeRule = (s: BrowserSnapshot): SiteRule => ruleFor(s.rules, s.activeTab?.url)
