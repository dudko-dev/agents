import './zod-config.ts'
import { z } from 'zod'
import { protectedReason } from './guard.ts'
import { ruleFor, type SiteRules } from './site-rules.ts'

/**
 * Page context for the side panel: what the person is looking at, passed with each message they
 * send (the element's `pageContext.extra`, shown in the composer's "Sharing: …" chip). Three
 * switches in the panel's settings, each OFF by default:
 *  - `tab`: the active tab's address (no query, no fragment: they can carry tokens) and title;
 *  - `selection`: the text selected in it;
 *  - `focus`: the focused element's role, label and type - never a field's value.
 * The selection and the focus come from the content script (`page/context-script.ts`), registered
 * only while one of those two is on. Nothing is shared from a page the agent may never target
 * (`guard.ts`) or from a site whose rule is `deny`. Pure: the panel feeds it the state.
 */

import { CONTEXT_CHANNEL, MAX_SELECTION_CHARS } from './page/context-shared.ts'

export { CONTEXT_CHANNEL, MAX_SELECTION_CHARS }

/** Where the three switches are kept (`chrome.storage.local`). */
export const CONTEXT_KEY = 'dd-agent/page-context'

export interface ContextSwitches {
  tab: boolean
  selection: boolean
  focus: boolean
}

export const CONTEXT_OFF: ContextSwitches = { tab: false, selection: false, focus: false }

export const parseContextSwitches = (value: unknown): ContextSwitches => {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  return { tab: v.tab === true, selection: v.selection === true, focus: v.focus === true }
}

export const contextOn = (s: ContextSwitches): boolean => s.tab || s.selection || s.focus
/** Whether the content script is needed. */
export const contextScriptNeeded = (s: ContextSwitches): boolean => s.selection || s.focus

/** A content script's report, checked strictly: anything else is dropped. */
export const ContextReport = z
  .object({
    channel: z.literal(CONTEXT_CHANNEL),
    v: z.literal(1),
    selection: z.string().max(MAX_SELECTION_CHARS),
    focus: z
      .object({
        role: z.string().max(60),
        label: z.string().max(200),
        type: z.string().max(60),
      })
      .strict(),
  })
  .strict()
export type ContextReport = z.infer<typeof ContextReport>

export interface ContextSender {
  id?: string
  tab?: { id?: number; url?: string }
  frameId?: number
}

/**
 * A report is taken only from this extension's content script in a tab's TOP frame (an iframe's
 * focus is not what the person looks at), on a page the agent may read.
 */
export const acceptReport = (
  message: unknown,
  sender: ContextSender,
  extensionId: string,
): { tabId: number; report: ContextReport } | undefined => {
  if (sender.id !== extensionId || typeof sender.tab?.id !== 'number') return undefined
  if (sender.frameId !== undefined && sender.frameId !== 0) return undefined
  if (protectedReason(sender.tab.url)) return undefined
  const parsed = ContextReport.safeParse(message)
  return parsed.success ? { tabId: sender.tab.id, report: parsed.data } : undefined
}

/** The address as shared: http(s) only, without its query and fragment. */
export const addressForContext = (address: string | undefined): string | undefined => {
  if (!address || protectedReason(address)) return undefined
  const url = new URL(address)
  return `${url.origin}${url.pathname}`
}

export interface ActiveTabState {
  id: number
  url?: string
  title?: string
}

/**
 * The entries for the next message (the element's `pageContext.extra`): only what a switch turned
 * on, nothing for a protected page or a `deny` site, and the report only of the ACTIVE tab.
 */
export const contextEntries = (opts: {
  switches: ContextSwitches
  rules: SiteRules
  tab: ActiveTabState | undefined
  reports: ReadonlyMap<number, ContextReport>
}): Record<string, string | undefined> => {
  const { switches, tab } = opts
  if (!tab || !contextOn(switches)) return {}
  if (protectedReason(tab.url) || ruleFor(opts.rules, tab.url) === 'deny') return {}
  const out: Record<string, string | undefined> = {}
  if (switches.tab) {
    out.url = addressForContext(tab.url)
    if (tab.title) out.title = tab.title.slice(0, 300)
  }
  const report = opts.reports.get(tab.id)
  if (report) {
    if (switches.selection && report.selection.trim()) out.selection = report.selection
    if (switches.focus && report.focus.role) {
      out['focus.role'] = report.focus.role
      if (report.focus.label) out['focus.label'] = report.focus.label
      if (report.focus.type) out['focus.type'] = report.focus.type
    }
  }
  return out
}

/** What the panel hears of the tabs, for the reports it keeps. */
export type TabEvent =
  | { kind: 'updated'; tabId: number; change: { url?: string; status?: string } }
  | { kind: 'activated'; tabId: number }
  | { kind: 'removed'; tabId: number }

/**
 * The reports kept after a tab event: a tab that navigates (a new address, or a load starting -
 * a reload) loses its report, which was about the page it left; a change of the active tab drops
 * every report (each tab's script reports again when its page is shown: `visibilitychange`); a
 * closed tab's goes. A report is only ever about the page it came from.
 */
export const reportsAfter = (
  reports: Map<number, ContextReport>,
  event: TabEvent,
): Map<number, ContextReport> => {
  if (event.kind === 'activated') reports.clear()
  else if (event.kind === 'removed') reports.delete(event.tabId)
  else if (event.change.url !== undefined || event.change.status === 'loading')
    reports.delete(event.tabId)
  return reports
}
