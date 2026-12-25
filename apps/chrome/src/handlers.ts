import { protectedReason, tabProtectedReason } from './guard.ts'
import { clipError } from './protocol.ts'
import { createPageHandlers, type PageChromeLike, type PageHandlers } from './page-handlers.ts'
import { PAGE_OP_SCHEMAS, type PageOp } from './page-schemas.ts'
import { MAX_TITLE_CHARS, type BrowserOp, type OpInput, type TabOp } from './schemas.ts'

export { MAX_TITLE_CHARS }

/**
 * What the service worker does for each operation: a thin wrapper over one `chrome.*` call (an
 * action on a tab first reads that tab, to judge it). Takes the API as an argument, so the tests
 * run it on a fake. Arguments arrive already checked by `parseRequest`.
 *
 * Every title and address that goes back is CLIPPED (`MAX_TITLE_CHARS`, `MAX_URL_CHARS`) and a
 * list is capped (`MAX_TABS`, `MAX_WINDOWS`): a page chooses its own title, and a long one must
 * not fill the model's context. The panel's tools mark all of it as data (`tools.ts`).
 */

export const MAX_URL_CHARS = 300
export const MAX_TABS = 100
export const MAX_WINDOWS = 50

/** The parts of `chrome.tabs.Tab` that are read. */
export interface TabLike {
  id?: number
  windowId: number
  index: number
  active: boolean
  pinned: boolean
  title?: string
  url?: string
  pendingUrl?: string
  incognito?: boolean
}

/** The parts of `chrome.windows.Window` that are read. */
export interface WindowLike {
  id?: number
  focused: boolean
  type?: string
  state?: string
  incognito?: boolean
  tabs?: TabLike[]
}

/** The `chrome.*` calls the handlers make: a subset of the real API, so a fake can stand in. */
export interface ChromeLike {
  tabs: {
    query: (query: {
      windowId?: number
      active?: boolean
      lastFocusedWindow?: boolean
    }) => Promise<TabLike[]>
    get: (tabId: number) => Promise<TabLike>
    create: (props: { url: string; windowId?: number; active?: boolean }) => Promise<TabLike>
    remove: (tabId: number) => Promise<void>
    update: (tabId: number, props: { active: boolean }) => Promise<TabLike | undefined>
    move: (
      tabId: number,
      props: { index: number; windowId?: number },
    ) => Promise<TabLike | TabLike[]>
  }
  windows: {
    getAll: (query?: { populate?: boolean }) => Promise<WindowLike[]>
    get: (windowId: number, query?: { populate?: boolean }) => Promise<WindowLike>
    create: (props: { url?: string; focused?: boolean }) => Promise<WindowLike | undefined>
    update: (windowId: number, props: { focused: boolean }) => Promise<WindowLike>
    remove: (windowId: number) => Promise<void>
  }
}

export const clip = (text: string | undefined, max: number): string | undefined =>
  text === undefined ? undefined : text.length > max ? `${text.slice(0, max - 1)}…` : text

/** A tab as the model sees it. */
export interface TabView {
  tabId: number | null
  windowId: number
  index: number
  active: boolean
  pinned: boolean
  title?: string
  url?: string
  /** Set when no action may target this tab (`guard.ts`). */
  protected?: true
}

export const tabView = (tab: TabLike): TabView => ({
  tabId: tab.id ?? null,
  windowId: tab.windowId,
  index: tab.index,
  active: tab.active,
  pinned: tab.pinned,
  ...(tab.title !== undefined ? { title: clip(tab.title, MAX_TITLE_CHARS) } : {}),
  ...((tab.url ?? tab.pendingUrl) ? { url: clip(tab.url ?? tab.pendingUrl, MAX_URL_CHARS) } : {}),
  ...(tabProtectedReason(tab) ? { protected: true as const } : {}),
})

export interface WindowView {
  windowId: number | null
  focused: boolean
  type?: string
  state?: string
  tabCount?: number
  /** The active tab's title, clipped as in a tab's view ('' when it has none). */
  activeTitle?: string
}

export const windowView = (w: WindowLike): WindowView => ({
  windowId: w.id ?? null,
  focused: w.focused,
  ...(w.type ? { type: w.type } : {}),
  ...(w.state ? { state: w.state } : {}),
  ...(w.tabs ? { tabCount: w.tabs.length, activeTitle: activeTitleOf(w.tabs) } : {}),
})

/** A title as a result shows it: clipped; a tab without one counts as ''. */
export const titleView = (title: string | undefined): string =>
  clip(title ?? '', MAX_TITLE_CHARS) ?? ''

const activeTitleOf = (tabs: TabLike[]): string => titleView(tabs.find((t) => t.active)?.title)

/**
 * The consent card showed a title the model passed: the action runs only when it is the
 * target's real one (both clipped alike) - else the person allowed something other than what
 * is there. Titles are untrusted data: compared, never acted on.
 */
const checkShownTitle = (what: string, real: string | undefined, shown: string): void => {
  if (titleView(real) !== titleView(shown))
    throw new BrowserActionError(
      `${what}'s title is not the one given (it is ${JSON.stringify(titleView(real))}): nothing was done. Read tabs_list again and pass its title exactly`,
    )
}

/** A refusal the model reads: why, never a stack. */
export class BrowserActionError extends Error {
  override name = 'BrowserActionError'
}

/** Incognito is never touched: the extension is not allowed there unless the person says so. */
const refuseIncognito = (x: { incognito?: boolean }, what: string): void => {
  if (x.incognito) throw new BrowserActionError(`${what} is in an incognito window: off limits`)
}

/** Read a tab and refuse it when it is off limits. */
const targetTab = async (api: ChromeLike, tabId: number): Promise<TabLike> => {
  const tab = await api.tabs.get(tabId)
  refuseIncognito(tab, `Tab ${tabId}`)
  const reason = tabProtectedReason(tab)
  if (reason) throw new BrowserActionError(`Tab ${tabId} is off limits: ${reason}`)
  return tab
}

/** An address to open, refused when off limits (the schema let only a string through). */
const targetUrl = (url: string): string => {
  const reason = protectedReason(url)
  if (reason) throw new BrowserActionError(`That address is off limits: ${reason}`)
  return url
}

type Handlers = { [O in BrowserOp]: (args: OpInput<O>) => Promise<unknown> }

/** Without the page APIs (a test of the tab tools), every page operation refuses. */
const noPageHandlers = (): PageHandlers =>
  Object.fromEntries(
    (Object.keys(PAGE_OP_SCHEMAS) as PageOp[]).map((op) => [
      op,
      async () => {
        throw new BrowserActionError('pages are not available here')
      },
    ]),
  ) as unknown as PageHandlers

export const createHandlers = (api: ChromeLike, page?: PageChromeLike): Handlers => ({
  ...(page ? createPageHandlers(page) : noPageHandlers()),
  ...createTabHandlers(api),
})

const createTabHandlers = (
  api: ChromeLike,
): { [O in TabOp]: (args: OpInput<O>) => Promise<unknown> } => ({
  tabs_list: async ({ windowId }) => {
    const tabs = (await api.tabs.query(windowId === undefined ? {} : { windowId })).filter(
      (t) => !t.incognito,
    )
    return {
      tabs: tabs.slice(0, MAX_TABS).map(tabView),
      ...(tabs.length > MAX_TABS ? { truncated: true, total: tabs.length } : {}),
    }
  },
  tabs_get_active: async () => {
    const [tab] = await api.tabs.query({ active: true, lastFocusedWindow: true })
    return { tab: tab && !tab.incognito ? tabView(tab) : null }
  },
  tabs_open: async ({ url, windowId, active }) => {
    if (windowId !== undefined)
      refuseIncognito(await api.windows.get(windowId), `Window ${windowId}`)
    const tab = await api.tabs.create({
      url: targetUrl(url),
      ...(windowId !== undefined ? { windowId } : {}),
      active: active ?? true,
    })
    return { tab: tabView(tab) }
  },
  tabs_close: async ({ tabId, title }) => {
    const tab = await targetTab(api, tabId)
    checkShownTitle(`Tab ${tabId}`, tab.title, title)
    await api.tabs.remove(tabId)
    return { closed: tabId }
  },
  tabs_focus: async ({ tabId }) => {
    const tab = await targetTab(api, tabId)
    await api.tabs.update(tabId, { active: true })
    await api.windows.update(tab.windowId, { focused: true })
    return { focused: tabId, windowId: tab.windowId }
  },
  tabs_move: async ({ tabId, title, index, windowId }) => {
    const tab = await targetTab(api, tabId)
    checkShownTitle(`Tab ${tabId}`, tab.title, title)
    if (windowId !== undefined)
      refuseIncognito(await api.windows.get(windowId), `Window ${windowId}`)
    const moved = await api.tabs.move(tabId, {
      index,
      ...(windowId !== undefined ? { windowId } : {}),
    })
    const after = Array.isArray(moved) ? moved[0] : moved
    return { tab: after ? tabView(after) : null }
  },
  windows_list: async () => {
    const windows = (await api.windows.getAll({ populate: true })).filter((w) => !w.incognito)
    return {
      windows: windows.slice(0, MAX_WINDOWS).map(windowView),
      ...(windows.length > MAX_WINDOWS ? { truncated: true, total: windows.length } : {}),
    }
  },
  windows_create: async ({ url, focused }) => {
    const w = await api.windows.create({
      ...(url !== undefined ? { url: targetUrl(url) } : {}),
      focused: focused ?? true,
    })
    return { window: w ? windowView(w) : null }
  },
  windows_focus: async ({ windowId }) => {
    const w = await api.windows.get(windowId)
    refuseIncognito(w, `Window ${windowId}`)
    await api.windows.update(windowId, { focused: true })
    return { focused: windowId }
  },
  windows_close: async ({ windowId, tabCount, activeTitle }) => {
    // Closing a window closes every tab in it: each one is a target, and one off limits refuses
    // the whole window (a new tab page, chrome://newtab, counts - say so).
    const w = await api.windows.get(windowId, { populate: true })
    refuseIncognito(w, `Window ${windowId}`)
    const tabs = w.tabs ?? []
    if (tabs.length !== tabCount)
      throw new BrowserActionError(
        `Window ${windowId} has ${tabs.length} tabs, not ${tabCount}: nothing was done. Read windows_list again`,
      )
    checkShownTitle(
      `Window ${windowId}'s active tab`,
      tabs.find((t) => t.active)?.title,
      activeTitle,
    )
    const off = tabs.find((t) => tabProtectedReason(t))
    if (off)
      throw new BrowserActionError(
        `Window ${windowId} has a tab that is off limits (tab ${off.id}: ${tabProtectedReason(off)}); close the other tabs one by one instead`,
      )
    await api.windows.remove(windowId)
    return { closed: windowId }
  },
})

/** Run one checked request; any failure becomes `{ ok: false, error }` with a short message. */
export const runOp = async (
  handlers: Handlers,
  op: BrowserOp,
  args: unknown,
  /** Which panel asks (its document's id): DevTools is held for the panels that use it. */
  panel?: string,
): Promise<{ ok: true; result: unknown } | { ok: false; error: string }> => {
  try {
    const result = await (handlers[op] as (a: unknown, panel?: string) => Promise<unknown>)(
      args,
      panel,
    )
    return { ok: true, result }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { ok: false, error: clipError(message || 'the browser refused') }
  }
}
