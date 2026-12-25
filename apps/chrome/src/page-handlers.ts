import { tabProtectedReason } from './guard.ts'
import type { TabLike } from './handlers.ts'
import { runPageCommand, type PageCommand, type PageReply } from './page/commands.ts'
import type { PAGE_OP_SCHEMAS, PageOp } from './page-schemas.ts'
import { siteOf } from './site-rules.ts'
import { runWebMcpCommand, type WebMcpPageCommand } from './page/webmcp-page.ts'
import { NO_WEBMCP, sanitizeCallReply, sanitizeToolList, SITE_TOOL_TIMEOUT_MS } from './webmcp.ts'
import type { z } from 'zod'
import { STORE_EDITION } from './edition.ts'

/**
 * What the service worker does on PAGES (stage 2): every call first reads the tab and judges it
 * (`guard.ts`: never a browser, extension or store page, never incognito), checks that the person
 * granted the extension that site (an optional host permission, asked in the panel), then:
 *  - DOM work through the page agent (`page/agent.ts`), injected into the extension's isolated
 *    world with `chrome.scripting` - read a snapshot, describe a ref, click / type / select,
 *    scroll, wait;
 *  - pictures through `chrome.tabs.captureVisibleTab` (the visible area of the active tab);
 *  - DevTools work through `chrome.debugger` (granted at install - Chrome lets no extension ask
 *    for it later - and used only while the person's own switch in the panel is on, kept under
 *    `DEVTOOLS_KEY` (protocol.ts) and read here, never taken from a message; Chrome shows its "started debugging
 *    this browser" bar while attached): a full-page or
 *    background-tab picture, the console, the network, the full accessibility tree, and trusted
 *    input (mouse, keys, text) for canvas pages, where synthetic DOM events do not reach.
 *
 * Every read names the document the person was asked about, like every action: another one in
 * the same tab is refused.
 *
 * Holds the debugger sessions (attached tabs, their console / network buffers): the one piece of
 * state in the worker, dropped when Chrome detaches (the person pressed Cancel on the bar, the tab
 * closed), after `DEBUGGER_IDLE_MS` without use and when the last panel that used one closes. The
 * buffers are of one site: they are emptied when the tab moves to another.
 */

export const DEBUGGER_IDLE_MS = 5 * 60_000
export const MAX_BUFFERED = 200
export const MAX_RETURNED = 60
export const MAX_AX_LINES = 400
const MAX_LINE_CHARS = 300
/** What `page_run_js` returns of the value or the exception, at most. */
export const MAX_RESULT_CHARS = 4000
/** How long code run by `page_run_js` may take. */
export const EVALUATE_TIMEOUT_MS = 10_000
export const PAGE_AGENT_FILE = 'page-agent.js'
export const CONTEXT_SCRIPT_FILE = 'page-context.js'
export const CONTEXT_SCRIPT_ID = 'dd-agent-page-context'

type Target = { tabId: number }

export interface PageChromeLike {
  tabs: {
    get: (tabId: number) => Promise<TabLike>
    update: (tabId: number, props: { url: string }) => Promise<TabLike | undefined>
    goBack: (tabId: number) => Promise<void>
    captureVisibleTab: (windowId: number, options: { format: 'png' }) => Promise<string>
  }
  scripting: {
    executeScript: (injection: {
      target: { tabId: number; frameIds?: number[]; documentIds?: string[] }
      world?: 'MAIN' | 'ISOLATED'
      files?: string[]
      func?: (...args: never[]) => unknown
      args?: unknown[]
    }) => Promise<{ result?: unknown; documentId?: string }[]>
    registerContentScripts: (
      scripts: {
        id: string
        js: string[]
        matches: string[]
        runAt?: 'document_idle'
        persistAcrossSessions?: boolean
      }[],
    ) => Promise<void>
    unregisterContentScripts: (filter?: { ids: string[] }) => Promise<void>
    getRegisteredContentScripts: (filter?: { ids: string[] }) => Promise<{ id: string }[]>
  }
  permissions: {
    contains: (p: { permissions?: string[]; origins?: string[] }) => Promise<boolean>
  }
  /** The person's DevTools switch (`DEVTOOLS_KEY` in `chrome.storage.local`), read on every use. */
  devtoolsOn: () => Promise<boolean>
  /**
   * The person's switch for sites' own tools (`WEBMCP_KEY` in `chrome.storage.local`), read on
   * every use; absent = off.
   */
  webmcpOn?: () => Promise<boolean>
  debugger?: {
    attach: (target: Target, version: string) => Promise<void>
    detach: (target: Target) => Promise<void>
    sendCommand: (target: Target, method: string, params?: object) => Promise<unknown>
    onEvent: {
      addListener: (
        cb: (source: { tabId?: number }, method: string, params?: unknown) => void,
      ) => void
    }
    onDetach: { addListener: (cb: (source: { tabId?: number }, reason: string) => void) => void }
  }
  tabsQuery?: (q: object) => Promise<TabLike[]>
}

/** A refusal the model reads. */
export class PageError extends Error {
  override name = 'PageError'
}

/** The message a tool fails with when the person has not granted a site: the panel shows a Grant button on it. */
export const noAccessMessage = (site: string): string =>
  `No access to ${site} yet: the person grants it in the side panel (the "Allow on ${site}" button, or Settings → Page access). Ask them to, then try again.`

export const NO_DEBUGGER =
  'DevTools access is off: the person turns it on in the side panel (Settings → Page access → "Turn DevTools access on"). While it is used, Chrome shows a bar saying the extension started debugging the browser.'

const clipLine = (text: string, max = MAX_LINE_CHARS): string => {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max - 1)}…` : one
}

/** An address as DevTools results show it: origin and path, never the query (tokens live there). */
export const addressWithoutQuery = (address: string): string => {
  try {
    const url = new URL(address)
    if (url.protocol === 'data:') return 'data:…'
    return clipLine(`${url.origin === 'null' ? url.protocol : url.origin}${url.pathname}`, 200)
  } catch {
    return clipLine(address, 200)
  }
}

type In<O extends PageOp> = z.infer<(typeof PAGE_OP_SCHEMAS)[O]>
/** `panel`: the asking panel's document id (`worker.ts`), for what is held for it. */
export type PageHandlers = { [O in PageOp]: (args: In<O>, panel?: string) => Promise<unknown> }

interface Request {
  method: string
  url: string
  type?: string
  status?: number
  failed?: string
  /** The load it belongs to (CDP's `loaderId`): kept here, never returned. */
  loader?: string
}

interface Session {
  console: { level: string; text: string }[]
  network: Map<string, Request>
  /** The main frame's site: what the buffers are of. */
  frame?: string
  /** The panels that used this session: it is detached when the last of them closes. */
  panels: Set<string>
  /** Each domain is enabled once; a call made meanwhile waits for it. */
  watching: { console?: Promise<void>; network?: Promise<void> }
  idle?: ReturnType<typeof setTimeout>
}

const CHANGED_SITE = (tabId: number) =>
  `Tab ${tabId} moved to another site since the person was asked: nothing was done. Take a new page_snapshot or page_screenshot`

const KEY_CODES: Record<string, { code: string; keyCode: number; text?: string; key?: string }> = {
  Enter: { code: 'Enter', keyCode: 13, text: '\r' },
  Tab: { code: 'Tab', keyCode: 9 },
  Escape: { code: 'Escape', keyCode: 27 },
  Backspace: { code: 'Backspace', keyCode: 8 },
  Delete: { code: 'Delete', keyCode: 46 },
  ArrowUp: { code: 'ArrowUp', keyCode: 38 },
  ArrowDown: { code: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { code: 'ArrowRight', keyCode: 39 },
  Home: { code: 'Home', keyCode: 36 },
  End: { code: 'End', keyCode: 35 },
  PageUp: { code: 'PageUp', keyCode: 33 },
  PageDown: { code: 'PageDown', keyCode: 34 },
  Space: { code: 'Space', keyCode: 32, text: ' ', key: ' ' },
}

/** The text of a console call's arguments, as DevTools previews them. */
const consoleText = (args: unknown): string => {
  if (!Array.isArray(args)) return ''
  return args
    .map(
      (a: {
        value?: unknown
        description?: string
        type?: string
        unserializableValue?: string
      }) =>
        a.value !== undefined
          ? typeof a.value === 'string'
            ? a.value
            : JSON.stringify(a.value)
          : (a.description ?? a.unserializableValue ?? a.type ?? ''),
    )
    .join(' ')
}

export const createPageHandlers = (api: PageChromeLike) => {
  const sessions = new Map<number, Session>()
  /** Attaches on their way, by tab: two tools at once share one (Chrome refuses a second). */
  const attaching = new Map<number, Promise<Session>>()
  let listening = false

  /**
   * The tab is on another site than the buffers are of: they are emptied (but for the requests of
   * the load that took it there, `loader`), so what one site printed or asked for is never read
   * as, or with the consent for, another's.
   */
  const forget = (s: Session, loader?: string): void => {
    // A new array: whoever holds the old one keeps only the old page's lines.
    s.console = []
    for (const [id, r] of s.network) if (!loader || r.loader !== loader) s.network.delete(id)
  }

  // `chrome.debugger` exists only once the person granted it: the listeners go on at the first attach.
  const listen = (): void => {
    if (listening || !api.debugger) return
    listening = true
    api.debugger.onDetach.addListener((source) => {
      if (source.tabId !== undefined) {
        clearTimeout(sessions.get(source.tabId)?.idle)
        sessions.delete(source.tabId)
      }
    })
    api.debugger.onEvent.addListener((source, method, params) => {
      const s = source.tabId === undefined ? undefined : sessions.get(source.tabId)
      if (!s) return
      const p = (params ?? {}) as Record<string, unknown>
      const pushConsole = (level: string, text: string) => {
        s.console.push({ level: clipLine(level, 20), text: clipLine(text) })
        if (s.console.length > MAX_BUFFERED) s.console.shift()
      }
      if (method === 'Page.frameNavigated') {
        const f = (p.frame ?? {}) as { parentId?: string; url?: string; loaderId?: string }
        const site = siteOf(f.url)
        if (!f.parentId && site !== s.frame) {
          s.frame = site
          forget(s, f.loaderId)
        }
      } else if (method === 'Runtime.consoleAPICalled')
        pushConsole(String(p.type ?? 'log'), consoleText(p.args))
      else if (method === 'Runtime.exceptionThrown') {
        const d = (p.exceptionDetails ?? {}) as {
          text?: string
          exception?: { description?: string }
        }
        pushConsole('exception', d.exception?.description ?? d.text ?? 'exception')
      } else if (method === 'Log.entryAdded') {
        const e = (p.entry ?? {}) as { level?: string; text?: string; url?: string }
        pushConsole(
          e.level ?? 'log',
          `${e.text ?? ''}${e.url ? ` (${addressWithoutQuery(e.url)})` : ''}`,
        )
      } else if (method === 'Network.requestWillBeSent') {
        const r = (p.request ?? {}) as { method?: string; url?: string }
        s.network.set(String(p.requestId), {
          method: clipLine(r.method ?? 'GET', 20),
          url: addressWithoutQuery(r.url ?? ''),
          ...(typeof p.type === 'string' ? { type: p.type } : {}),
          ...(typeof p.loaderId === 'string' ? { loader: p.loaderId } : {}),
        })
        if (s.network.size > MAX_BUFFERED) s.network.delete(s.network.keys().next().value!)
      } else if (method === 'Network.responseReceived') {
        const entry = s.network.get(String(p.requestId))
        const r = (p.response ?? {}) as { status?: number }
        if (entry && typeof r.status === 'number') entry.status = r.status
      } else if (method === 'Network.loadingFailed') {
        const entry = s.network.get(String(p.requestId))
        if (entry) entry.failed = clipLine(String(p.errorText ?? 'failed'), 100)
      }
    })
  }

  /** Read the tab and refuse it when it is off limits; the site it is on. */
  const target = async (tabId: number): Promise<{ tab: TabLike; site: string }> => {
    const tab = await api.tabs.get(tabId)
    if (tab.incognito) throw new PageError(`Tab ${tabId} is in an incognito window: off limits`)
    const reason = tabProtectedReason(tab)
    if (reason) throw new PageError(`Tab ${tabId} is off limits: ${reason}`)
    const site = siteOf(tab.url ?? tab.pendingUrl)
    if (!site) throw new PageError(`Tab ${tabId} is off limits: not a web page`)
    return { tab, site }
  }

  const originsOf = (site: string) => [`https://${site}/*`, `http://${site}/*`]

  /** The tab, judged, AND the person's grant for its site. */
  const granted = async (tabId: number) => {
    const t = await target(tabId)
    if (!(await api.permissions.contains({ origins: originsOf(t.site) })))
      throw new PageError(noAccessMessage(t.site))
    return t
  }

  /** Run a page-agent command in the tab's top frame (injecting the agent the first time). */
  const page = async (tabId: number, cmd: PageCommand): Promise<PageReply> => {
    const exec = async () =>
      (
        await api.scripting.executeScript({
          target: { tabId, frameIds: [0] },
          func: runPageCommand as never,
          args: [cmd],
        })
      )[0]?.result as PageReply | undefined
    let reply = await exec()
    if (reply && (reply as { __missing?: boolean }).__missing) {
      await api.scripting.executeScript({
        target: { tabId, frameIds: [0] },
        files: [PAGE_AGENT_FILE],
      })
      reply = await exec()
    }
    if (!reply || typeof reply !== 'object') throw new PageError('the page did not answer')
    if (typeof (reply as { error?: unknown }).error === 'string')
      throw new PageError((reply as { error: string }).error)
    return reply
  }

  /** The tag of the document the tab shows now (the page agent's, `page/refs.ts`). */
  const docOf = async (tabId: number): Promise<string> => {
    const doc = (await page(tabId, { cmd: 'doc' })).doc
    if (typeof doc !== 'string') throw new PageError('the page did not answer')
    return doc
  }

  /**
   * The document's tag AND Chrome's id for that document, from ONE answer of the top frame: a call
   * made with that id runs in that document or not at all - no navigation fits in between.
   */
  const docWithId = async (tabId: number): Promise<{ doc: string; documentId?: string }> => {
    const ask = async () =>
      (
        await api.scripting.executeScript({
          target: { tabId, frameIds: [0] },
          func: runPageCommand as never,
          args: [{ cmd: 'doc' }],
        })
      )[0]
    let first = await ask()
    if (typeof (first?.result as { doc?: unknown } | undefined)?.doc !== 'string') {
      await docOf(tabId) // injects the page agent when it is not there yet
      first = await ask()
    }
    const doc = (first?.result as { doc?: unknown } | undefined)?.doc
    if (typeof doc !== 'string') throw new PageError('the page did not answer')
    return { doc, ...(first?.documentId ? { documentId: first.documentId } : {}) }
  }

  /**
   * Right before acting: the tab still shows the document the person was asked about - a page
   * that navigated (or reloaded) since is another page, and the action is refused, nothing done.
   */
  const sameDocument = async (tabId: number, doc: string): Promise<void> => {
    if ((await docOf(tabId)) !== doc)
      throw new PageError(
        `The page in tab ${tabId} changed since the person was asked (it navigated or reloaded): nothing was done. Take a new page_snapshot or page_screenshot`,
      )
  }

  /**
   * Run the WebMCP function in the page's OWN world (where `modelContext` lives), top frame only.
   * What comes back is the page's: the caller sanitizes it.
   */
  const inPage = async (
    tabId: number,
    cmd: WebMcpPageCommand,
    /** Chrome's id of the document checked: Chrome runs nothing in another one. */
    documentId?: string,
  ): Promise<unknown> =>
    (
      await withTimeout(
        api.scripting.executeScript({
          target: documentId ? { tabId, documentIds: [documentId] } : { tabId, frameIds: [0] },
          world: 'MAIN',
          func: runWebMcpCommand as never,
          args: [cmd],
        }),
        SITE_TOOL_TIMEOUT_MS + 2000,
        cmd.cmd === 'call'
          ? `The site's tool did not answer in ${SITE_TOOL_TIMEOUT_MS / 1000} s`
          : `The page did not list its tools in ${SITE_TOOL_TIMEOUT_MS / 1000} s`,
      )
    )[0]?.result

  /** Said with every call whose outcome is unknown: the site's code was started. */
  const MAY_HAVE_RUN =
    "the tool MAY HAVE RUN (the site's code was started): look at the page (page_snapshot) before calling it again, never call it again blindly"

  /** The switch, then the tab judged and granted: in this order, before the page is touched. */
  const webmcpGranted = async (tabId: number) => {
    if (!api.webmcpOn || !(await api.webmcpOn())) throw new PageError(NO_WEBMCP)
    return granted(tabId)
  }

  const debuggerGranted = async () =>
    Boolean(api.debugger) &&
    (await api.permissions.contains({ permissions: ['debugger'] })) &&
    (await api.devtoolsOn())

  /**
   * The tab's session, attached once however many calls ask for it at the same time, with `Page`
   * enabled: its `frameNavigated` tells when the buffers become another site's.
   */
  const sessionOf = (tabId: number, site: string): Promise<Session> => {
    const pending = attaching.get(tabId)
    if (pending) return pending
    const held = sessions.get(tabId)
    if (held) return Promise.resolve(held)
    const attached = (async () => {
      await api.debugger!.attach({ tabId }, '1.3')
      const s: Session = {
        console: [],
        network: new Map(),
        frame: site,
        panels: new Set(),
        watching: {},
      }
      sessions.set(tabId, s)
      await cdp(tabId, 'Page.enable').catch(async (e) => {
        sessions.delete(tabId)
        await api.debugger?.detach({ tabId }).catch(() => {})
        throw e
      })
      return s
    })().finally(() => attaching.delete(tabId))
    attaching.set(tabId, attached)
    return attached
  }

  /** Attach DevTools to a tab (judged and granted first), keep it while used. */
  const attach = async (tabId: number, panel = ''): Promise<{ s: Session; site: string }> => {
    if (!(await debuggerGranted()) || !api.debugger) throw new PageError(NO_DEBUGGER)
    const { site } = await granted(tabId)
    listen()
    const s = await sessionOf(tabId, site)
    s.panels.add(panel)
    // The tab's address says another site than the last navigation heard: nothing is kept.
    if (site !== s.frame) forget(s)
    clearTimeout(s.idle)
    s.idle = setTimeout(() => {
      sessions.delete(tabId)
      void api.debugger?.detach({ tabId }).catch(() => {})
    }, DEBUGGER_IDLE_MS)
    // In Node (the tests) a pending detach must not keep the process alive.
    ;(s.idle as { unref?: () => void }).unref?.()
    return { s, site }
  }

  const cdp = <T>(tabId: number, method: string, params?: object): Promise<T> =>
    api.debugger!.sendCommand({ tabId }, method, params) as Promise<T>

  /** The console (with Chrome's log) or the network of the tab, buffered from now on. */
  const watch = (tabId: number, s: Session, what: 'console' | 'network'): Promise<void> => {
    s.watching[what] ??= (async () => {
      if (what === 'network') return void (await cdp(tabId, 'Network.enable'))
      await cdp(tabId, 'Runtime.enable')
      await cdp(tabId, 'Log.enable')
    })().catch((e) => {
      s.watching[what] = undefined
      throw e
    })
    return s.watching[what]!
  }

  /** The buffers, watched, of the document the person was asked about, on its site. */
  const buffers = async (
    tabId: number,
    doc: string,
    what: 'console' | 'network',
    panel?: string,
  ): Promise<Session> => {
    const { s } = await attach(tabId, panel)
    await watch(tabId, s, what)
    const frame = s.frame
    await sameDocument(tabId, doc)
    // A navigation heard between that answer and here made them another site's.
    if (s.frame !== frame) throw new PageError(CHANGED_SITE(tabId))
    return s
  }

  const withTimeout = <T>(p: Promise<T>, ms: number, what: string): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    return Promise.race([
      p,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new PageError(what)), ms)
      }),
    ]).finally(() => clearTimeout(timer))
  }

  /**
   * A picture through DevTools: the viewport, or the whole page (height capped). `asked`: the
   * document the person was asked about - checked before the picture and after it.
   */
  const cdpCapture = async (tabId: number, fullPage: boolean, panel?: string, asked?: string) => {
    await attach(tabId, panel)
    if (asked !== undefined) await sameDocument(tabId, asked)
    const metrics = await cdp<{
      cssVisualViewport?: { clientWidth: number; clientHeight: number }
      cssContentSize?: { width: number; height: number }
    }>(tabId, 'Page.getLayoutMetrics')
    const view = metrics.cssVisualViewport ?? { clientWidth: 0, clientHeight: 0 }
    const content = metrics.cssContentSize ?? { width: view.clientWidth, height: view.clientHeight }
    const params = fullPage
      ? {
          format: 'png',
          captureBeyondViewport: true,
          clip: {
            x: 0,
            y: 0,
            width: Math.ceil(content.width),
            height: Math.min(Math.ceil(content.height), 12_000),
            scale: 1,
          },
        }
      : { format: 'png' }
    const shot = await withTimeout(
      cdp<{ data: string }>(tabId, 'Page.captureScreenshot', params),
      8000,
      'Chrome did not draw the tab (a background tab may not be drawn): focus it with tabs_focus and try again',
    )
    const doc = await docOf(tabId)
    if (asked !== undefined && doc !== asked) await sameDocument(tabId, asked)
    return {
      doc,
      dataUrl: `data:image/png;base64,${shot.data}`,
      viewport: { width: view.clientWidth, height: view.clientHeight },
      fullPage,
      via: 'devtools',
    }
  }

  const handlers: PageHandlers = {
    page_target: async ({ tabId, ref }) => {
      const { tab, site } = await target(tabId)
      const access = await api.permissions.contains({ origins: originsOf(site) })
      const base = {
        tabId,
        site,
        url: tab.url ?? tab.pendingUrl ?? '',
        title: tab.title ?? '',
        active: tab.active,
        access,
      }
      if (!access) {
        if (ref) throw new PageError(noAccessMessage(site))
        return base
      }
      // The document the card names: an action is checked against it again right before it runs.
      const withDoc = { ...base, doc: await docOf(tabId) }
      if (!ref) return withDoc
      return { ...withDoc, element: await page(tabId, { cmd: 'describe', ref }) }
    },
    page_focused: async ({ tabId, doc }) => {
      await granted(tabId)
      return page(tabId, { cmd: 'focused', on: doc })
    },
    page_snapshot: async ({ tabId, doc, maxChars }) => {
      await granted(tabId)
      return page(tabId, { cmd: 'snapshot', maxChars, on: doc })
    },
    page_act: async ({ tabId, ...rest }) => {
      await granted(tabId)
      return page(tabId, { cmd: 'act', ...rest })
    },
    page_scroll: async ({ tabId, doc, direction, ref }) => {
      await granted(tabId)
      return page(tabId, { cmd: 'scroll', direction, ...(ref ? { ref } : {}), on: doc })
    },
    page_wait: async ({ tabId, doc, text, timeoutMs }) => {
      await granted(tabId)
      return page(tabId, { cmd: 'wait', ...(text ? { text } : {}), timeoutMs, on: doc })
    },
    page_navigate: async ({ tabId, doc, url }) => {
      await granted(tabId)
      const reason = tabProtectedReason({ url })
      if (reason) throw new PageError(`That address is off limits: ${reason}`)
      await sameDocument(tabId, doc)
      await api.tabs.update(tabId, { url })
      return { navigating: tabId, to: addressWithoutQuery(url) }
    },
    page_back: async ({ tabId, doc }) => {
      await granted(tabId)
      await sameDocument(tabId, doc)
      await api.tabs.goBack(tabId)
      return { back: tabId }
    },
    page_semantics: async ({ tabId, doc }) => {
      await granted(tabId)
      return page(tabId, { cmd: 'semantics', on: doc })
    },
    page_capture: async ({ tabId, doc, fullPage }, panel) => {
      const { tab } = await granted(tabId)
      if (fullPage) return cdpCapture(tabId, true, panel, doc)
      if (!tab.active) {
        if (await debuggerGranted()) return cdpCapture(tabId, false, panel, doc)
        throw new PageError(
          `Tab ${tabId} is not the visible tab of its window: switch to it with tabs_focus first (or the person turns on DevTools access, which can draw a background tab)`,
        )
      }
      const viewport = await page(tabId, { cmd: 'viewport', on: doc })
      let dataUrl: string
      try {
        // Chrome draws the visible tab for an extension with `activeTab` on it (the person opened
        // the panel from the toolbar there) - a site's grant alone is not enough.
        dataUrl = await api.tabs.captureVisibleTab(tab.windowId, { format: 'png' })
      } catch (err) {
        if (await debuggerGranted()) return cdpCapture(tabId, false, panel, doc)
        throw new PageError(
          `Chrome did not let the extension draw this tab (${err instanceof Error ? err.message : String(err)}). A picture needs DevTools access (Settings → Page access), or the person opening the panel from the toolbar button on this tab.`,
        )
      }
      // The tab may have changed between the two reads: judge it again before the picture leaves.
      await granted(tabId)
      // Still the document asked about after the capture, or the picture may be of the next page.
      await sameDocument(tabId, doc)
      return { doc, dataUrl, viewport, fullPage: false, via: 'tab' }
    },
    cdp_input: async ({ tabId, doc, input }, panel) => {
      const { site } = await attach(tabId, panel)
      // The point and the keys were asked about on THIS document: a page that navigated since
      // gets nothing (its layout, its fields are another page's).
      await sameDocument(tabId, doc)
      // And keys go to what had the focus then.
      if (input.type === 'key' || input.type === 'text') {
        const now = await page(tabId, { cmd: 'focused', on: doc })
        const nowRef = typeof now.ref === 'string' ? now.ref : null
        if (nowRef !== input.focus.ref || (now.secret === true) !== input.focus.secret)
          throw new PageError(
            'The focus moved since the person was asked: nothing was done. Look at the page again (page_snapshot or page_screenshot)',
          )
      }
      if (input.type === 'click') {
        const base = { x: input.x, y: input.y, button: input.button }
        await cdp(tabId, 'Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          ...base,
          button: 'none',
        })
        for (let n = 1; n <= input.clickCount; n++) {
          await cdp(tabId, 'Input.dispatchMouseEvent', {
            type: 'mousePressed',
            ...base,
            clickCount: n,
          })
          await cdp(tabId, 'Input.dispatchMouseEvent', {
            type: 'mouseReleased',
            ...base,
            clickCount: n,
          })
        }
      } else if (input.type === 'wheel') {
        await cdp(tabId, 'Input.dispatchMouseEvent', {
          type: 'mouseWheel',
          x: input.x,
          y: input.y,
          deltaX: input.deltaX,
          deltaY: input.deltaY,
        })
      } else if (input.type === 'text') {
        await cdp(tabId, 'Input.insertText', { text: input.text })
      } else {
        const k = KEY_CODES[input.key]
        const common = {
          key: k.key ?? input.key,
          code: k.code,
          windowsVirtualKeyCode: k.keyCode,
          nativeVirtualKeyCode: k.keyCode,
        }
        await cdp(tabId, 'Input.dispatchKeyEvent', {
          type: k.text ? 'keyDown' : 'rawKeyDown',
          ...common,
          ...(k.text ? { text: k.text } : {}),
        })
        await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', ...common })
      }
      // Let the page draw what the input did, then a picture of it.
      await new Promise((r) => setTimeout(r, 400))
      // The input may have taken the tab to another site: that one was not asked about. Judged
      // before the picture and again once it is drawn.
      const siteNow = () =>
        target(tabId).then(
          (t) => t.site,
          () => 'a page that is off limits',
        )
      let now = await siteNow()
      if (now !== site) return { done: input.type, movedTo: now }
      const picture = await cdpCapture(tabId, false, panel)
      now = await siteNow()
      return now === site ? { done: input.type, picture } : { done: input.type, movedTo: now }
    },
    // Not in the Chrome Web Store's build (`edition.ts`): page_run_js is not there.
    ...((STORE_EDITION
      ? {}
      : {
          cdp_evaluate: async ({ tabId, doc, expression }, panel) => {
            const { s } = await attach(tabId, panel)
            // Asked about on THIS document: a page that navigated since gets nothing.
            await sameDocument(tabId, doc)
            await watch(tabId, s, 'console')
            // Held by name: code that takes the tab to another site starts a new buffer.
            const buffer = s.console
            const before = buffer.length
            const answer = await withTimeout(
              cdp<{
                result?: { type?: string; value?: unknown; description?: string }
                exceptionDetails?: { text?: string; exception?: { description?: string } }
              }>(tabId, 'Runtime.evaluate', {
                expression,
                // `let`, top-level `await`, a value returned by the last expression - as the console.
                replMode: true,
                awaitPromise: true,
                returnByValue: true,
                timeout: EVALUATE_TIMEOUT_MS,
              }),
              EVALUATE_TIMEOUT_MS + 2000,
              `The code did not finish in ${EVALUATE_TIMEOUT_MS / 1000} s`,
            )
            // What the run printed reaches the buffer as events: let them arrive.
            await new Promise((r) => setTimeout(r, 100))
            const printed = buffer.slice(Math.max(before, buffer.length - MAX_RETURNED))
            const r = answer.result ?? {}
            const thrown = answer.exceptionDetails
            return {
              ...(thrown
                ? {
                    exception: clipLine(
                      thrown.exception?.description ?? thrown.text ?? 'exception',
                      MAX_RESULT_CHARS,
                    ),
                  }
                : {
                    type: r.type ?? 'undefined',
                    value: clipLine(
                      r.value === undefined
                        ? (r.description ?? String(r.value))
                        : JSON.stringify(r.value),
                      MAX_RESULT_CHARS,
                    ),
                  }),
              printed,
            }
          },
        }) as Pick<PageHandlers, 'cdp_evaluate'>),
    cdp_console: async ({ tabId, doc }, panel) => {
      const s = await buffers(tabId, doc, 'console', panel)
      return {
        since:
          'DevTools attached to this tab (earlier messages are not kept by Chrome for an extension)',
        messages: s.console.slice(-MAX_RETURNED),
        ...(s.console.length > MAX_RETURNED ? { more: s.console.length - MAX_RETURNED } : {}),
      }
    },
    cdp_network: async ({ tabId, doc }, panel) => {
      const s = await buffers(tabId, doc, 'network', panel)
      const all = [...s.network.values()].map(({ loader: _loader, ...request }) => request)
      return {
        since:
          'DevTools started watching this tab: reload it (page_navigate to its address) to see every request of a page load',
        requests: all.slice(-MAX_RETURNED),
        ...(all.length > MAX_RETURNED ? { more: all.length - MAX_RETURNED } : {}),
      }
    },
    cdp_accessibility: async ({ tabId, doc }, panel) => {
      await attach(tabId, panel)
      await sameDocument(tabId, doc)
      const tree = await cdp<{
        nodes: {
          nodeId: string
          parentId?: string
          ignored?: boolean
          role?: { value?: string }
          name?: { value?: string }
        }[]
      }>(tabId, 'Accessibility.getFullAXTree')
      // A tree of the page that came meanwhile does not leave the worker.
      await sameDocument(tabId, doc)
      const depth = new Map<string, number>()
      const lines: string[] = []
      for (const n of tree.nodes ?? []) {
        const d = n.parentId !== undefined ? (depth.get(n.parentId) ?? -1) + 1 : 0
        const role = n.role?.value ?? ''
        const shown = !n.ignored && role && role !== 'none' && role !== 'generic'
        depth.set(n.nodeId, shown ? d : d - 1)
        if (!shown) continue
        if (lines.length >= MAX_AX_LINES) break
        const name = clipLine(n.name?.value ?? '', 100)
        lines.push(
          `${'  '.repeat(Math.min(Math.max(d, 0), 12))}- ${role}${name ? ` ${JSON.stringify(name)}` : ''}`,
        )
      }
      return {
        tree: lines.join('\n'),
        ...(lines.length >= MAX_AX_LINES ? { truncated: true } : {}),
      }
    },
    debugger_state: async () => ({
      granted: await debuggerGranted(),
      attached: [...sessions.keys()],
    }),
    debugger_detach: async ({ own }, panel = '') => {
      const detached: number[] = []
      for (const [tabId, s] of [...sessions]) {
        // A panel that closes gives up its share; the DevTools switch turned off takes all.
        if (own) {
          if (!s.panels.delete(panel) || s.panels.size > 0) continue
        }
        clearTimeout(s.idle)
        sessions.delete(tabId)
        detached.push(tabId)
        await api.debugger?.detach({ tabId }).catch(() => {})
      }
      return { detached }
    },
    context_script: async ({ on }) => {
      const registered = await api.scripting.getRegisteredContentScripts({
        ids: [CONTEXT_SCRIPT_ID],
      })
      if (on && registered.length === 0) {
        await api.scripting.registerContentScripts([
          {
            id: CONTEXT_SCRIPT_ID,
            js: [CONTEXT_SCRIPT_FILE],
            matches: ['https://*/*', 'http://*/*'],
            runAt: 'document_idle',
            persistAcrossSessions: true,
          },
        ])
      } else if (!on && registered.length > 0) {
        await api.scripting.unregisterContentScripts({ ids: [CONTEXT_SCRIPT_ID] })
      }
      // The tabs already open get it now (only the sites the person granted; others refuse quietly).
      if (on && api.tabsQuery) {
        for (const tab of await api.tabsQuery({})) {
          if (tab.id === undefined || tab.incognito || tabProtectedReason(tab)) continue
          const site = siteOf(tab.url)
          if (!site || !(await api.permissions.contains({ origins: originsOf(site) }))) continue
          await api.scripting
            .executeScript({
              target: { tabId: tab.id, frameIds: [0] },
              files: [CONTEXT_SCRIPT_FILE],
            })
            .catch(() => {})
        }
      }
      return { on }
    },
    webmcp_list: async ({ tabId, doc }) => {
      const { site } = await webmcpGranted(tabId)
      // The document the person was asked about, and Chrome runs the list in no other.
      const at = await docWithId(tabId)
      if (at.doc !== doc)
        throw new PageError(
          `The page in tab ${tabId} changed since the person was asked (it navigated or reloaded): nothing was done. Take a new page_snapshot or page_screenshot`,
        )
      return { site, ...sanitizeToolList(await inPage(tabId, { cmd: 'list' }, at.documentId)) }
    },
    webmcp_call: async ({ tabId, doc, site, name, input }) => {
      const t = await webmcpGranted(tabId)
      // The site and the document the person was asked about: another one gets nothing.
      if (t.site !== site)
        throw new PageError(
          `Tab ${tabId} is on ${t.site} now, not ${site} the person was asked about: nothing was done`,
        )
      const at = await docWithId(tabId)
      if (at.doc !== doc)
        throw new PageError(
          `The page in tab ${tabId} changed since the person was asked (it navigated or reloaded): nothing was done. Take a new page_snapshot or page_screenshot`,
        )
      // From here on the site's code may have run: a tool that submits a form or navigates ends
      // its document, and Chrome then gives no answer (or an error) - never "nothing happened".
      let raw: unknown
      try {
        raw = await inPage(
          tabId,
          { cmd: 'call', name, input, timeoutMs: SITE_TOOL_TIMEOUT_MS },
          at.documentId,
        )
      } catch (e) {
        throw new PageError(`${e instanceof Error ? e.message : String(e)} - ${MAY_HAVE_RUN}`)
      }
      const reply = sanitizeCallReply(raw)
      if (reply.kind === 'unavailable')
        throw new PageError(
          `The page in tab ${tabId} gave no answer from the tool (it may have navigated or reloaded) - ${MAY_HAVE_RUN}`,
        )
      if (reply.kind === 'missing')
        throw new PageError(`${site} has no tool named ${name} now: call site_tools_list`)
      if (reply.kind === 'timeout')
        throw new PageError(
          `The site's tool ${name} did not answer in ${Math.round(SITE_TOOL_TIMEOUT_MS / 1000)} s - ${MAY_HAVE_RUN}`,
        )
      // A navigation while the call ran: what it did, it did on a page the card was not about.
      const after = await docOf(tabId).catch(() => undefined)
      const changed =
        after === doc
          ? {}
          : {
              pageChanged: `The page in tab ${tabId} navigated or reloaded while the tool ran: what the result says may be about a page the person was not asked about`,
            }
      // The site's error text is the site's: passed on as data (the panel fences it), not as the
      // error's own words.
      if (reply.kind === 'failed')
        return { site, tool: name, failed: true, error: reply.error, ...changed }
      return {
        site,
        tool: name,
        result: reply.text,
        ...(reply.truncated ? { truncated: true } : {}),
        ...changed,
      }
    },
  }
  return handlers
}
