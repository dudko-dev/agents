import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createHandlers,
  MAX_TABS,
  MAX_TITLE_CHARS,
  MAX_URL_CHARS,
  runOp,
  type TabLike,
} from '../src/handlers.ts'
import { fakeChrome, twoWindows } from './helpers/fake-chrome.ts'

test('tabs_list: every tab but incognito ones, protected ones marked', async () => {
  const api = twoWindows()
  const { tabs } = (await createHandlers(api).tabs_list({})) as { tabs: Record<string, unknown>[] }
  assert.deepEqual(
    tabs.map((t) => [t.tabId, t.protected ?? false]),
    [
      [10, false],
      [11, true],
      [12, true],
      [20, false],
    ],
  )
  assert.deepEqual(tabs[0], {
    tabId: 10,
    windowId: 1,
    index: 0,
    active: true,
    pinned: false,
    title: 'News',
    url: 'https://news.example/',
  })
  const one = (await createHandlers(api).tabs_list({ windowId: 2 })) as { tabs: unknown[] }
  assert.equal(one.tabs.length, 1)
})

test('tabs_list clips titles and addresses and caps the list', async () => {
  const tabs: Omit<TabLike, 'index'>[] = Array.from({ length: MAX_TABS + 5 }, (_, i) => ({
    id: i,
    windowId: 1,
    active: false,
    pinned: false,
    title: 'T'.repeat(5000),
    url: `https://a.example/${'p'.repeat(5000)}`,
  }))
  const api = fakeChrome({ windows: [{ id: 1, focused: true }], tabs })
  const out = (await createHandlers(api).tabs_list({})) as {
    tabs: { title: string; url: string }[]
    truncated: boolean
    total: number
  }
  assert.equal(out.tabs.length, MAX_TABS)
  assert.equal(out.truncated, true)
  assert.equal(out.total, MAX_TABS + 5)
  assert.equal(out.tabs[0].title.length, MAX_TITLE_CHARS)
  assert.equal(out.tabs[0].url.length, MAX_URL_CHARS)
})

test('tabs_get_active: the active tab of the focused window; none in incognito', async () => {
  const api = twoWindows()
  const out = (await createHandlers(api).tabs_get_active({})) as { tab: { tabId: number } }
  assert.equal(out.tab.tabId, 10)
  api.state.windows.forEach((w) => (w.focused = w.id === 3))
  assert.deepEqual(await createHandlers(api).tabs_get_active({}), { tab: null })
})

test('tabs_open: an http(s) page opens; a protected address never reaches chrome.tabs.create', async () => {
  const api = twoWindows()
  const h = createHandlers(api)
  const out = (await h.tabs_open({ url: 'https://example.com/' })) as { tab: { url: string } }
  assert.equal(out.tab.url, 'https://example.com/')
  for (const url of [
    'chrome://settings',
    'chrome-extension://abcdefghijklmnopabcdefghijklmnop/sidepanel.html',
    'https://chromewebstore.google.com/detail/x',
    'javascript:alert(1)',
    'file:///etc/passwd',
  ]) {
    const before = api.calls.filter((c) => c === 'tabs.create').length
    const r = await runOp(h, 'tabs_open', { url })
    assert.equal(r.ok, false, url)
    assert.match(!r.ok ? r.error : '', /off limits/)
    assert.equal(api.calls.filter((c) => c === 'tabs.create').length, before, url)
  }
  // Not into an incognito window.
  const r = await runOp(h, 'tabs_open', { url: 'https://example.com/', windowId: 3 })
  assert.equal(r.ok, false)
})

test('tabs_close: a web tab closes; a protected or incognito one is refused before remove', async () => {
  const api = twoWindows()
  const h = createHandlers(api)
  assert.deepEqual(await runOp(h, 'tabs_close', { tabId: 20, title: 'Docs' }), {
    ok: true,
    result: { closed: 20 },
  })
  assert.equal(
    api.state.tabs.some((t) => t.id === 20),
    false,
  )
  for (const [tabId, title] of [
    [11, 'New Tab'],
    [12, 'Store'],
    [30, 'Private'],
  ] as const) {
    const r = await runOp(h, 'tabs_close', { tabId, title })
    assert.equal(r.ok, false, String(tabId))
    assert.ok(
      api.state.tabs.some((t) => t.id === tabId),
      String(tabId),
    )
  }
  assert.equal(api.calls.filter((c) => c === 'tabs.remove').length, 1)
  // A tab that does not exist: the browser's own error, as a refusal.
  const gone = await runOp(h, 'tabs_close', { tabId: 999, title: 'x' })
  assert.deepEqual(gone, { ok: false, error: 'No tab with id: 999.' })
})

test('tabs_close: a web tab that is navigating to a browser page is refused', async () => {
  const api = twoWindows()
  api.state.tabs.find((t) => t.id === 10)!.pendingUrl = 'chrome://settings/'
  const r = await runOp(createHandlers(api), 'tabs_close', { tabId: 10, title: 'News' })
  assert.equal(r.ok, false)
})

test('tabs_focus: activates the tab and focuses its window; protected refused', async () => {
  const api = twoWindows()
  const h = createHandlers(api)
  assert.deepEqual(await h.tabs_focus({ tabId: 20 }), { focused: 20, windowId: 2 })
  assert.equal(api.state.windows.find((w) => w.id === 2)!.focused, true)
  assert.equal((await runOp(h, 'tabs_focus', { tabId: 11 })).ok, false)
})

test('tabs_move: within and across windows; protected and incognito refused', async () => {
  const api = twoWindows()
  const h = createHandlers(api)
  const out = (await h.tabs_move({ tabId: 10, title: 'News', index: -1 })) as {
    tab: { index: number }
  }
  assert.equal(out.tab.index, 2)
  const across = (await h.tabs_move({ tabId: 10, title: 'News', index: 0, windowId: 2 })) as {
    tab: { windowId: number; index: number }
  }
  assert.deepEqual([across.tab.windowId, across.tab.index], [2, 0])
  assert.equal((await runOp(h, 'tabs_move', { tabId: 12, title: 'Store', index: 0 })).ok, false)
  assert.equal(
    (await runOp(h, 'tabs_move', { tabId: 20, title: 'Docs', index: 0, windowId: 3 })).ok,
    false,
  )
  assert.equal(api.calls.filter((c) => c === 'tabs.move').length, 2)
})

test('windows_list / windows_create / windows_focus', async () => {
  const api = twoWindows()
  const h = createHandlers(api)
  const { windows } = (await h.windows_list({})) as { windows: Record<string, unknown>[] }
  assert.deepEqual(windows, [
    {
      windowId: 1,
      focused: true,
      type: 'normal',
      state: 'normal',
      tabCount: 3,
      activeTitle: 'News',
    },
    {
      windowId: 2,
      focused: false,
      type: 'normal',
      state: 'maximized',
      tabCount: 1,
      activeTitle: 'Docs',
    },
  ])
  const made = (await h.windows_create({ url: 'https://example.com/' })) as {
    window: { windowId: number; focused: boolean }
  }
  assert.equal(made.window.focused, true)
  assert.equal((await runOp(h, 'windows_create', { url: 'chrome://flags' })).ok, false)
  assert.equal(api.calls.filter((c) => c === 'windows.create').length, 1)
  assert.deepEqual(await h.windows_focus({ windowId: 2 }), { focused: 2 })
  assert.equal((await runOp(h, 'windows_focus', { windowId: 3 })).ok, false)
})

test('windows_close: refused while any tab in it is protected; closes a window of web pages', async () => {
  const api = twoWindows()
  const h = createHandlers(api)
  const refused = await runOp(h, 'windows_close', {
    windowId: 1,
    tabCount: 3,
    activeTitle: 'News',
  })
  assert.equal(refused.ok, false)
  assert.match(!refused.ok ? refused.error : '', /tab 11/)
  assert.equal(
    (await runOp(h, 'windows_close', { windowId: 3, tabCount: 1, activeTitle: 'Private' })).ok,
    false,
  )
  assert.deepEqual(
    await runOp(h, 'windows_close', { windowId: 2, tabCount: 1, activeTitle: 'Docs' }),
    {
      ok: true,
      result: { closed: 2 },
    },
  )
  assert.deepEqual(
    api.calls.filter((c) => c === 'windows.remove'),
    ['windows.remove'],
  )
})

test("tabs_close: refused, nothing closed, when the title on the card is not the tab's", async () => {
  const api = twoWindows()
  const h = createHandlers(api)
  for (const title of ['Docs!', 'docs', '', 'News']) {
    const r = await runOp(h, 'tabs_close', { tabId: 20, title })
    assert.equal(r.ok, false, title)
    assert.match(!r.ok ? r.error : '', /not the one given.*"Docs".*nothing was done/)
  }
  assert.equal(api.calls.includes('tabs.remove'), false)
  assert.ok(api.state.tabs.some((t) => t.id === 20))
})

test('the title is compared as results show it: clipped alike, a missing one as ""', async () => {
  const long = 'L'.repeat(MAX_TITLE_CHARS * 3)
  const api = fakeChrome({
    windows: [{ id: 1, focused: true }],
    tabs: [
      { id: 1, windowId: 1, active: true, pinned: false, title: long, url: 'https://a.example/' },
      { id: 2, windowId: 1, active: false, pinned: false, url: 'https://b.example/' },
    ],
  })
  const h = createHandlers(api)
  const { tabs } = (await h.tabs_list({})) as { tabs: { title?: string }[] }
  // The clipped title the model read closes the tab.
  assert.equal((await runOp(h, 'tabs_close', { tabId: 1, title: tabs[0].title! })).ok, true)
  assert.equal((await runOp(h, 'tabs_close', { tabId: 2, title: 'Untitled' })).ok, false)
  assert.equal((await runOp(h, 'tabs_close', { tabId: 2, title: '' })).ok, true)
})

test("tabs_move: refused, nothing moved, when the title on the card is not the tab's", async () => {
  const api = twoWindows()
  const r = await runOp(createHandlers(api), 'tabs_move', { tabId: 10, title: 'Docs', index: -1 })
  assert.equal(r.ok, false)
  assert.match(!r.ok ? r.error : '', /not the one given/)
  assert.equal(api.calls.includes('tabs.move'), false)
})

test('windows_close: refused, nothing closed, when the tab count or the active title differ', async () => {
  const api = twoWindows()
  const h = createHandlers(api)
  const count = await runOp(h, 'windows_close', { windowId: 2, tabCount: 2, activeTitle: 'Docs' })
  assert.equal(count.ok, false)
  assert.match(!count.ok ? count.error : '', /has 1 tabs, not 2: nothing was done/)
  const title = await runOp(h, 'windows_close', { windowId: 2, tabCount: 1, activeTitle: 'News' })
  assert.equal(title.ok, false)
  assert.match(!title.ok ? title.error : '', /active tab's title is not the one given/)
  assert.equal(api.calls.includes('windows.remove'), false)
  assert.ok(api.state.windows.some((w) => w.id === 2))
})
