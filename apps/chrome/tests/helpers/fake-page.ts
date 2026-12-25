import type { TabLike } from '../../src/handlers.ts'
import type { PageChromeLike } from '../../src/page-handlers.ts'

/**
 * A stand-in for the page APIs the worker uses (`chrome.scripting`, `chrome.permissions`,
 * `chrome.debugger`, the tab calls of pages): tabs in memory, granted sites and DevTools as sets,
 * every call recorded. `pageAgent` answers the page agent's commands as a tab would.
 */
export interface FakePage extends PageChromeLike {
  calls: string[]
  tabs: PageChromeLike['tabs'] & { all: TabLike[] }
  granted: Set<string>
  debuggerOn: { value: boolean }
  /** The person's DevTools switch (follows `debuggerOn` unless given). */
  devtools: { value: boolean }
  injected: Set<number>
  attached: Set<number>
  /** Fire a DevTools event, as Chrome does. */
  emit: (tabId: number, method: string, params: unknown) => void
  detachFromChrome: (tabId: number) => void
  sentCommands: { tabId: number; method: string; params?: object }[]
  registered: Set<string>
  /** The document tag each tab shows (`page/refs.ts`); change it to stand for a navigation. */
  docs: Map<number, string>
  /** The person's switch for sites' own tools (WebMCP). */
  webmcp: { value: boolean }
}

export const fakePage = (opts: {
  tabs: TabLike[]
  granted?: string[]
  debuggerOn?: boolean
  devtools?: boolean
  pageAgent?: (tabId: number, cmd: Record<string, unknown>) => unknown
  webmcp?: boolean
  /** What the page's own world answers the WebMCP function (`page/webmcp-page.ts`). */
  mainWorld?: (tabId: number, cmd: Record<string, unknown>) => unknown
}): FakePage => {
  const calls: string[] = []
  const all = opts.tabs.map((t) => ({ ...t }))
  const granted = new Set(opts.granted ?? [])
  const debuggerOn = { value: opts.debuggerOn ?? false }
  const devtools = { value: opts.devtools ?? debuggerOn.value }
  const injected = new Set<number>()
  const attached = new Set<number>()
  const registered = new Set<string>()
  const docs = new Map<number, string>()
  const webmcp = { value: opts.webmcp ?? false }
  const sentCommands: FakePage['sentCommands'] = []
  const onEvent: ((s: { tabId?: number }, m: string, p?: unknown) => void)[] = []
  const onDetach: ((s: { tabId?: number }, r: string) => void)[] = []
  const tab = (id: number) => {
    const t = all.find((x) => x.id === id)
    if (!t) throw new Error(`No tab with id: ${id}.`)
    return t
  }
  const siteOfOrigin = (o: string) => o.replace(/^https?:\/\//, '').replace(/\/\*$/, '')
  return {
    calls,
    granted,
    debuggerOn,
    devtools,
    devtoolsOn: async () => devtools.value,
    webmcp,
    webmcpOn: async () => webmcp.value,
    injected,
    attached,
    registered,
    docs,
    sentCommands,
    emit: (tabId, method, params) => onEvent.forEach((cb) => cb({ tabId }, method, params)),
    detachFromChrome: (tabId) => {
      attached.delete(tabId)
      onDetach.forEach((cb) => cb({ tabId }, 'canceled_by_user'))
    },
    tabs: {
      all,
      get: async (id) => {
        calls.push('tabs.get')
        return { ...tab(id) }
      },
      update: async (id, { url }) => {
        calls.push(`tabs.update ${url}`)
        tab(id).url = url
        return { ...tab(id) }
      },
      goBack: async () => {
        calls.push('tabs.goBack')
      },
      captureVisibleTab: async () => {
        calls.push('tabs.captureVisibleTab')
        return 'data:image/png;base64,AAAA'
      },
    },
    scripting: {
      executeScript: async (inj) => {
        const tabId = inj.target.tabId
        if (inj.files) {
          calls.push(`inject ${inj.files.join(',')}`)
          injected.add(tabId)
          return [{ result: undefined }]
        }
        const cmd = (inj.args?.[0] ?? {}) as Record<string, unknown>
        if (inj.world === 'MAIN') {
          calls.push(`main ${String(cmd.cmd)}`)
          return [{ result: opts.mainWorld?.(tabId, cmd) }]
        }
        calls.push(`page ${String(cmd.cmd)}`)
        if (!injected.has(tabId)) return [{ result: { __missing: true } }]
        // As the page agent does: a command about another document than the one shown is refused.
        if (cmd.on !== undefined && cmd.on !== (docs.get(tabId) ?? 'doc01'))
          return [{ result: { error: 'The page changed since the person was asked' } }]
        const answer = opts.pageAgent?.(tabId, cmd) as Record<string, unknown> | undefined
        // The document tag, as the page agent says it, unless the test's agent says otherwise.
        if (cmd.cmd === 'doc' || cmd.cmd === 'viewport')
          return [
            {
              result: { doc: docs.get(tabId) ?? 'doc01', ...(answer ?? {}) },
              // Chrome's id of the document (`InjectionResult.documentId`).
              documentId: `id-${docs.get(tabId) ?? 'doc01'}`,
            },
          ]
        return [{ result: answer ?? { ok: true } }]
      },
      registerContentScripts: async (scripts) => {
        calls.push('register')
        for (const s of scripts) registered.add(s.id)
      },
      unregisterContentScripts: async (f) => {
        calls.push('unregister')
        for (const id of f?.ids ?? []) registered.delete(id)
      },
      getRegisteredContentScripts: async () => [...registered].map((id) => ({ id })),
    },
    permissions: {
      contains: async ({ permissions, origins }) => {
        if (permissions?.includes('debugger') && !debuggerOn.value) return false
        return (origins ?? []).every((o) => granted.has(siteOfOrigin(o)))
      },
    },
    get debugger() {
      return {
        attach: async ({ tabId }: { tabId: number }) => {
          // As Chrome: one debugger to a tab.
          if (attached.has(tabId))
            throw new Error(`Another debugger is already attached to the tab with id: ${tabId}.`)
          calls.push(`attach ${tabId}`)
          attached.add(tabId)
        },
        detach: async ({ tabId }: { tabId: number }) => {
          calls.push(`detach ${tabId}`)
          attached.delete(tabId)
        },
        sendCommand: async ({ tabId }: { tabId: number }, method: string, params?: object) => {
          sentCommands.push({ tabId, method, ...(params ? { params } : {}) })
          if (method === 'Page.getLayoutMetrics')
            return { cssVisualViewport: { clientWidth: 800, clientHeight: 600 } }
          if (method === 'Page.captureScreenshot') return { data: 'BBBB' }
          if (method === 'Runtime.evaluate') {
            // What the page prints while the code runs arrives as an event, as Chrome sends it.
            onEvent.forEach((cb) =>
              cb({ tabId }, 'Runtime.consoleAPICalled', {
                type: 'log',
                args: [{ type: 'string', value: 'printed' }],
              }),
            )
            return { result: { type: 'number', value: 2 } }
          }
          if (method === 'Accessibility.getFullAXTree')
            return {
              nodes: [
                { nodeId: '1', role: { value: 'RootWebArea' }, name: { value: 'Page' } },
                { nodeId: '2', parentId: '1', role: { value: 'button' }, name: { value: 'Go' } },
                { nodeId: '3', parentId: '1', ignored: true, role: { value: 'generic' } },
              ],
            }
          return {}
        },
        onEvent: { addListener: (cb: (typeof onEvent)[number]) => onEvent.push(cb) },
        onDetach: { addListener: (cb: (typeof onDetach)[number]) => onDetach.push(cb) },
      }
    },
    tabsQuery: async () => all.map((t) => ({ ...t })),
  }
}

export const WEB: TabLike = {
  id: 1,
  windowId: 1,
  index: 0,
  active: true,
  pinned: false,
  title: 'Shop',
  url: 'https://shop.example/cart',
}
export const BACKGROUND: TabLike = {
  ...WEB,
  id: 2,
  index: 1,
  active: false,
  title: 'Docs',
  url: 'https://docs.example/',
}
export const SETTINGS: TabLike = {
  ...WEB,
  id: 3,
  index: 2,
  active: false,
  title: 'Settings',
  url: 'chrome://settings',
}
export const STORE: TabLike = {
  ...WEB,
  id: 4,
  index: 3,
  active: false,
  title: 'Store',
  url: 'https://chromewebstore.google.com/detail/x',
}
export const INCOGNITO: TabLike = { ...WEB, id: 5, index: 0, incognito: true }
export const LEAVING: TabLike = {
  ...WEB,
  id: 6,
  index: 4,
  active: false,
  url: 'https://shop.example/',
  pendingUrl: 'chrome://settings/',
}
