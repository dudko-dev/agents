import type { ChromeLike, TabLike, WindowLike } from '../../src/handlers.ts'

/**
 * A stand-in for `chrome.tabs` / `chrome.windows`: windows and tabs in memory, every call
 * recorded by name. Only what the handlers use.
 */
export interface FakeChrome extends ChromeLike {
  calls: string[]
  state: { windows: WindowLike[]; tabs: TabLike[] }
}

export const fakeChrome = (init: {
  windows: Omit<WindowLike, 'tabs'>[]
  tabs: Omit<TabLike, 'index'>[]
}): FakeChrome => {
  const state = {
    windows: init.windows.map((w) => ({ ...w })),
    tabs: init.tabs.map((t, i) => ({ ...t, index: i })) as TabLike[],
  }
  const calls: string[] = []
  let nextId = 1000
  const reindex = () => {
    for (const w of state.windows)
      state.tabs.filter((t) => t.windowId === w.id).forEach((t, i) => (t.index = i))
  }
  const tab = (id: number) => {
    const t = state.tabs.find((x) => x.id === id)
    if (!t) throw new Error(`No tab with id: ${id}.`)
    return t
  }
  const win = (id: number) => {
    const w = state.windows.find((x) => x.id === id)
    if (!w) throw new Error(`No window with id: ${id}.`)
    return w
  }
  return {
    calls,
    state,
    tabs: {
      query: async (q) => {
        calls.push('tabs.query')
        return state.tabs.filter(
          (t) =>
            (q.windowId === undefined || t.windowId === q.windowId) &&
            (q.active === undefined || t.active === q.active) &&
            (!q.lastFocusedWindow || state.windows.find((w) => w.id === t.windowId)?.focused),
        )
      },
      get: async (id) => {
        calls.push('tabs.get')
        return { ...tab(id) }
      },
      create: async ({ url, windowId, active }) => {
        calls.push('tabs.create')
        const w = windowId ?? state.windows.find((x) => x.focused)?.id ?? state.windows[0].id!
        const t: TabLike = {
          id: nextId++,
          windowId: w,
          index: 0,
          active: active ?? true,
          pinned: false,
          pendingUrl: url,
        }
        state.tabs.push(t)
        reindex()
        return { ...t }
      },
      remove: async (id) => {
        calls.push('tabs.remove')
        tab(id)
        state.tabs = state.tabs.filter((t) => t.id !== id)
        reindex()
      },
      update: async (id, { active }) => {
        calls.push('tabs.update')
        const t = tab(id)
        for (const o of state.tabs) if (o.windowId === t.windowId) o.active = false
        t.active = active
        return { ...t }
      },
      move: async (id, { index, windowId }) => {
        calls.push('tabs.move')
        const t = tab(id)
        if (windowId !== undefined) t.windowId = win(windowId).id!
        state.tabs = state.tabs.filter((x) => x !== t)
        const same = state.tabs.filter((x) => x.windowId === t.windowId)
        const at = index === -1 ? same.length : Math.min(index, same.length)
        const before = same[at]
        state.tabs.splice(before ? state.tabs.indexOf(before) : state.tabs.length, 0, t)
        reindex()
        return { ...t }
      },
    },
    windows: {
      getAll: async ({ populate } = {}) => {
        calls.push('windows.getAll')
        return state.windows.map((w) => ({
          ...w,
          ...(populate ? { tabs: state.tabs.filter((t) => t.windowId === w.id) } : {}),
        }))
      },
      get: async (id, { populate } = {}) => {
        calls.push('windows.get')
        const w = win(id)
        return { ...w, ...(populate ? { tabs: state.tabs.filter((t) => t.windowId === id) } : {}) }
      },
      create: async ({ url, focused }) => {
        calls.push('windows.create')
        const w: WindowLike = {
          id: nextId++,
          focused: focused ?? true,
          type: 'normal',
          state: 'normal',
        }
        state.windows.push(w)
        state.tabs.push({
          id: nextId++,
          windowId: w.id!,
          index: 0,
          active: true,
          pinned: false,
          pendingUrl: url ?? 'chrome://newtab/',
        })
        return { ...w }
      },
      update: async (id, { focused }) => {
        calls.push('windows.update')
        for (const w of state.windows) w.focused = false
        win(id).focused = focused
        return { ...win(id) }
      },
      remove: async (id) => {
        calls.push('windows.remove')
        win(id)
        state.windows = state.windows.filter((w) => w.id !== id)
        state.tabs = state.tabs.filter((t) => t.windowId !== id)
      },
    },
  }
}

/** Two windows: 1 (focused) with a web page, the new tab page and the Web Store; 2 with one page. */
export const twoWindows = () =>
  fakeChrome({
    windows: [
      { id: 1, focused: true, type: 'normal', state: 'normal' },
      { id: 2, focused: false, type: 'normal', state: 'maximized' },
      { id: 3, focused: false, type: 'normal', state: 'normal', incognito: true },
    ],
    tabs: [
      {
        id: 10,
        windowId: 1,
        active: true,
        pinned: false,
        title: 'News',
        url: 'https://news.example/',
      },
      {
        id: 11,
        windowId: 1,
        active: false,
        pinned: false,
        title: 'New Tab',
        url: 'chrome://newtab/',
      },
      {
        id: 12,
        windowId: 1,
        active: false,
        pinned: true,
        title: 'Store',
        url: 'https://chromewebstore.google.com/detail/x',
      },
      {
        id: 20,
        windowId: 2,
        active: true,
        pinned: false,
        title: 'Docs',
        url: 'https://docs.example/a',
      },
      {
        id: 30,
        windowId: 3,
        active: true,
        pinned: false,
        title: 'Private',
        url: 'https://private.example/',
        incognito: true,
      },
    ],
  })
