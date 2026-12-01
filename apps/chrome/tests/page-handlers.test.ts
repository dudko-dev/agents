import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  addressWithoutQuery,
  CONTEXT_SCRIPT_ID,
  createPageHandlers,
  MAX_BUFFERED,
  MAX_RETURNED,
  NO_DEBUGGER,
  PAGE_AGENT_FILE,
} from '../src/page-handlers.ts'
import { createMessageHandler } from '../src/worker.ts'
import { request } from '../src/protocol.ts'
import { twoWindows } from './helpers/fake-chrome.ts'
import {
  BACKGROUND,
  fakePage,
  INCOGNITO,
  LEAVING,
  SETTINGS,
  STORE,
  WEB,
} from './helpers/fake-page.ts'

const ALL = [WEB, BACKGROUND, SETTINGS, STORE, INCOGNITO, LEAVING]
const SITES = ['shop.example', 'docs.example', 'chromewebstore.google.com']

test('guard: no page work on a browser page, a store, incognito or a tab leaving for one - before any script runs', async () => {
  const api = fakePage({ tabs: ALL, granted: SITES, debuggerOn: true })
  const h = createPageHandlers(api)
  for (const tabId of [SETTINGS.id!, STORE.id!, INCOGNITO.id!, LEAVING.id!]) {
    await assert.rejects(h.page_snapshot({ tabId, maxChars: 1000 }), /off limits/, String(tabId))
    await assert.rejects(
      h.page_act({ tabId, ref: 'e1', action: 'click', expect: 'button' }),
      /off limits/,
    )
    await assert.rejects(h.page_capture({ tabId, fullPage: false }), /off limits/)
    await assert.rejects(
      h.cdp_input({ tabId, doc: 'doc01', input: { type: 'text', text: 'x' } }),
      /off limits/,
    )
    await assert.rejects(h.cdp_console({ tabId }), /off limits/)
  }
  assert.deepEqual(
    api.calls.filter((c) => !c.startsWith('tabs.get')),
    [],
    'nothing but reading the tab',
  )
  assert.equal(api.attached.size, 0)
})

test('guard: a site the person did not grant is refused with the message the panel acts on', async () => {
  const api = fakePage({ tabs: ALL, granted: ['docs.example'] })
  const h = createPageHandlers(api)
  await assert.rejects(
    h.page_snapshot({ tabId: WEB.id!, maxChars: 1000 }),
    /No access to shop\.example yet/,
  )
  await assert.rejects(h.page_target({ tabId: WEB.id!, ref: 'e1' }), /No access to shop\.example/)
  // Without a ref the target says whether it may be read (no script runs).
  assert.deepEqual(await h.page_target({ tabId: WEB.id! }), {
    tabId: 1,
    site: 'shop.example',
    url: 'https://shop.example/cart',
    title: 'Shop',
    active: true,
    access: false,
  })
  assert.equal(
    api.calls.some((c) => c.startsWith('page') || c.startsWith('inject')),
    false,
  )
})

test('the page agent is injected once per document, then answers', async () => {
  const api = fakePage({
    tabs: ALL,
    granted: SITES,
    pageAgent: (_t, cmd) => (cmd.cmd === 'snapshot' ? { outline: '- button "Go" [ref=e1]' } : {}),
  })
  const h = createPageHandlers(api)
  assert.deepEqual(await h.page_snapshot({ tabId: WEB.id!, maxChars: 1000 }), {
    outline: '- button "Go" [ref=e1]',
  })
  await h.page_snapshot({ tabId: WEB.id!, maxChars: 1000 })
  assert.deepEqual(
    api.calls.filter((c) => !c.startsWith('tabs.get')),
    ['page snapshot', `inject ${PAGE_AGENT_FILE}`, 'page snapshot', 'page snapshot'],
  )
})

test('a page agent error is a refusal with its reason', async () => {
  const api = fakePage({ tabs: ALL, granted: SITES, pageAgent: () => ({ error: 'e9 is stale' }) })
  const h = createPageHandlers(api)
  await assert.rejects(
    h.page_act({ tabId: WEB.id!, ref: 'e9', action: 'click', expect: 'button "Go"' }),
    /e9 is stale/,
  )
})

test('guard: page_navigate never opens a browser, extension or store page, and leaves no protected tab', async () => {
  const api = fakePage({ tabs: ALL, granted: SITES })
  const h = createPageHandlers(api)
  for (const url of [
    'chrome://settings',
    'chrome-extension://abc/x.html',
    'https://chromewebstore.google.com/',
    'javascript:alert(1)',
    'file:///etc/passwd',
    'https://u:p@shop.example/',
  ])
    await assert.rejects(h.page_navigate({ tabId: WEB.id!, doc: 'doc01', url }), /off limits/, url)
  await assert.rejects(
    h.page_navigate({ tabId: SETTINGS.id!, doc: 'doc01', url: 'https://a.example/' }),
    /off limits/,
  )
  assert.deepEqual(
    await h.page_navigate({ tabId: WEB.id!, doc: 'doc01', url: 'https://a.example/x?t=1' }),
    {
      navigating: 1,
      to: 'https://a.example/x',
    },
  )
  assert.equal(api.calls.filter((c) => c.startsWith('tabs.update')).length, 1)
})

test("guard: with the debugger permission granted, DevTools work still needs the person's switch", async () => {
  const api = fakePage({ tabs: ALL, granted: SITES, debuggerOn: true, devtools: false })
  const h = createPageHandlers(api)
  await assert.rejects(h.cdp_console({ tabId: WEB.id! }), /DevTools access is off/)
  await assert.rejects(h.page_capture({ tabId: WEB.id!, fullPage: true }), /DevTools access is off/)
  assert.equal(api.attached.size, 0)
  assert.deepEqual(await h.debugger_state({}), { granted: false, attached: [] })
  // Read on every use: the switch turned on takes effect at once, turned off again stops it.
  api.devtools.value = true
  assert.deepEqual(await h.debugger_state({}), { granted: true, attached: [] })
  api.devtools.value = false
  await assert.rejects(h.cdp_console({ tabId: WEB.id! }), /DevTools access is off/)
})

test('guard: DevTools work needs the debugger permission: refused, never attached, without it', async () => {
  const api = fakePage({ tabs: ALL, granted: SITES, debuggerOn: false })
  const h = createPageHandlers(api)
  await assert.rejects(h.cdp_console({ tabId: WEB.id! }), new RegExp(NO_DEBUGGER.slice(0, 20)))
  await assert.rejects(
    h.cdp_input({ tabId: WEB.id!, doc: 'doc01', input: { type: 'key', key: 'Enter' } }),
    /DevTools access is off/,
  )
  await assert.rejects(h.page_capture({ tabId: WEB.id!, fullPage: true }), /DevTools access is off/)
  // A background tab cannot be drawn by the tab API: it says how instead.
  await assert.rejects(h.page_capture({ tabId: BACKGROUND.id!, fullPage: false }), /tabs_focus/)
  assert.equal(api.attached.size, 0)
  assert.deepEqual(await h.debugger_state({}), { granted: false, attached: [] })
})

test('guard: DevTools on a site the person did not grant is refused too', async () => {
  const api = fakePage({ tabs: ALL, granted: ['docs.example'], debuggerOn: true })
  const h = createPageHandlers(api)
  await assert.rejects(h.cdp_console({ tabId: WEB.id! }), /No access to shop\.example/)
  assert.equal(api.attached.size, 0)
})

test('the visible tab is drawn by the tab API and judged again before the picture leaves', async () => {
  const api = fakePage({
    tabs: ALL,
    granted: SITES,
    pageAgent: () => ({ width: 800, height: 600 }),
  })
  const h = createPageHandlers(api)
  const shot = (await h.page_capture({ tabId: WEB.id!, fullPage: false })) as Record<
    string,
    unknown
  >
  assert.equal(shot.dataUrl, 'data:image/png;base64,AAAA')
  assert.equal(shot.via, 'tab')
  // The tab moved to a browser page while it was drawn: no picture.
  const moving = fakePage({
    tabs: ALL,
    granted: SITES,
    pageAgent: () => {
      moving.tabs.all[0].url = 'chrome://settings'
      return { width: 800, height: 600 }
    },
  })
  await assert.rejects(
    createPageHandlers(moving).page_capture({ tabId: WEB.id!, fullPage: false }),
    /off limits/,
  )
})

test('a visible tab Chrome will not draw for the extension: DevTools draws it, else the refusal says how', async () => {
  const refuse = async () => {
    throw new Error("Either the '<all_urls>' or 'activeTab' permission is required.")
  }
  const withDevtools = fakePage({
    tabs: ALL,
    granted: SITES,
    debuggerOn: true,
    pageAgent: () => ({}),
  })
  withDevtools.tabs.captureVisibleTab = refuse
  const shot = (await createPageHandlers(withDevtools).page_capture({
    tabId: WEB.id!,
    fullPage: false,
  })) as { via: string }
  assert.equal(shot.via, 'devtools')
  const without = fakePage({ tabs: ALL, granted: SITES, debuggerOn: false, pageAgent: () => ({}) })
  without.tabs.captureVisibleTab = refuse
  await assert.rejects(
    createPageHandlers(without).page_capture({ tabId: WEB.id!, fullPage: false }),
    /DevTools access .* or the person opening the panel from the toolbar/,
  )
  assert.equal(without.attached.size, 0)
})

test('trusted input through DevTools: mouse, keys and text, then a picture', async () => {
  const api = fakePage({ tabs: ALL, granted: SITES, debuggerOn: true })
  const h = createPageHandlers(api)
  const out = (await h.cdp_input({
    tabId: BACKGROUND.id!,
    doc: 'doc01',
    input: { type: 'click', x: 10, y: 20, button: 'left', clickCount: 2 },
  })) as { picture: { dataUrl: string; viewport: unknown } }
  assert.deepEqual(
    api.sentCommands
      .filter((c) => c.method === 'Input.dispatchMouseEvent')
      .map((c) => (c.params as { type: string }).type),
    ['mouseMoved', 'mousePressed', 'mouseReleased', 'mousePressed', 'mouseReleased'],
  )
  assert.equal(out.picture.dataUrl, 'data:image/png;base64,BBBB')
  assert.deepEqual(out.picture.viewport, { width: 800, height: 600 })
  await h.cdp_input({ tabId: BACKGROUND.id!, doc: 'doc01', input: { type: 'text', text: 'hello' } })
  assert.ok(api.sentCommands.some((c) => c.method === 'Input.insertText'))
  await h.cdp_input({ tabId: BACKGROUND.id!, doc: 'doc01', input: { type: 'key', key: 'Enter' } })
  const keys = api.sentCommands.filter((c) => c.method === 'Input.dispatchKeyEvent')
  assert.deepEqual(
    keys.map((k) => (k.params as { type: string }).type),
    ['keyDown', 'keyUp'],
  )
  assert.deepEqual(
    api.calls.filter((c) => c.startsWith('attach')),
    ['attach 2'],
  )
})

test('guard: the console and the network are buffered with caps, addresses without their query', async () => {
  const api = fakePage({ tabs: ALL, granted: SITES, debuggerOn: true })
  const h = createPageHandlers(api)
  await h.cdp_console({ tabId: WEB.id! })
  await h.cdp_network({ tabId: WEB.id! })
  for (let i = 0; i < MAX_BUFFERED + 20; i++)
    api.emit(WEB.id!, 'Runtime.consoleAPICalled', {
      type: 'log',
      args: [{ value: `m${i} ${'x'.repeat(1000)}` }],
    })
  api.emit(WEB.id!, 'Network.requestWillBeSent', {
    requestId: 'r1',
    type: 'Fetch',
    request: { method: 'POST', url: 'https://api.example/v1/login?token=SECRET' },
  })
  api.emit(WEB.id!, 'Network.responseReceived', { requestId: 'r1', response: { status: 401 } })
  // Another tab's events are not this tab's.
  api.emit(BACKGROUND.id!, 'Runtime.consoleAPICalled', { type: 'log', args: [{ value: 'other' }] })
  const consoleOut = (await h.cdp_console({ tabId: WEB.id! })) as {
    messages: { text: string }[]
    more: number
  }
  assert.equal(consoleOut.messages.length, MAX_RETURNED)
  assert.equal(consoleOut.more, MAX_BUFFERED - MAX_RETURNED)
  assert.ok(consoleOut.messages.every((m) => m.text.length <= 300))
  assert.ok(!JSON.stringify(consoleOut).includes('other'))
  const net = (await h.cdp_network({ tabId: WEB.id! })) as { requests: unknown[] }
  assert.deepEqual(net.requests, [
    { method: 'POST', url: 'https://api.example/v1/login', type: 'Fetch', status: 401 },
  ])
  assert.equal(addressWithoutQuery('https://a.example/p?q=1#f'), 'https://a.example/p')
})

test('a detach by the person (Cancel on Chrome’s bar) drops the session; the next call attaches again', async () => {
  const api = fakePage({ tabs: ALL, granted: SITES, debuggerOn: true })
  const h = createPageHandlers(api)
  await h.cdp_console({ tabId: WEB.id! })
  api.detachFromChrome(WEB.id!)
  assert.deepEqual(await h.debugger_state({}), { granted: true, attached: [] })
  await h.cdp_console({ tabId: WEB.id! })
  assert.deepEqual(
    api.calls.filter((c) => c.startsWith('attach')),
    ['attach 1', 'attach 1'],
  )
  assert.deepEqual(await h.debugger_detach({}), { detached: [1] })
  assert.equal(api.attached.size, 0)
})

test('the accessibility tree: shown roles, ignored nodes left out', async () => {
  const api = fakePage({ tabs: ALL, granted: SITES, debuggerOn: true })
  const out = (await createPageHandlers(api).cdp_accessibility({ tabId: WEB.id! })) as {
    tree: string
  }
  assert.equal(out.tree, '- RootWebArea "Page"\n  - button "Go"')
})

test('the page-context script: registered only when asked, and injected only into granted, readable tabs', async () => {
  const api = fakePage({ tabs: ALL, granted: ['shop.example'] })
  const h = createPageHandlers(api)
  await h.context_script({ on: true })
  assert.ok(api.registered.has(CONTEXT_SCRIPT_ID))
  assert.deepEqual(
    api.calls.filter((c) => c.startsWith('inject')),
    ['inject page-context.js'],
    'the granted web tab only (not docs.example, a browser page, a store, incognito)',
  )
  await h.context_script({ on: true })
  assert.equal(api.calls.filter((c) => c === 'register').length, 1)
  await h.context_script({ on: false })
  assert.equal(api.registered.size, 0)
})

test('through the worker: page operations are answered only for the panel, with checked arguments', async () => {
  const ID = 'abcdefghijklmnopabcdefghijklmnop'
  const page = fakePage({ tabs: ALL, granted: SITES })
  const handle = createMessageHandler(twoWindows(), ID, page)
  const panel = { id: ID, url: `chrome-extension://${ID}/app/index.html` }
  assert.deepEqual(await handle(request('page_back', { tabId: WEB.id!, doc: 'doc01' }), panel), {
    ok: true,
    result: { back: 1 },
  })
  assert.deepEqual(
    await handle(request('page_back', { tabId: WEB.id!, doc: 'doc01' }), {
      id: ID,
      url: 'https://shop.example/',
    }),
    { ok: false, error: 'not allowed from this sender' },
  )
  const bad = await handle(
    request('page_act', { tabId: 1, ref: 'e1-doc01', action: 'click' }),
    panel,
  )
  assert.equal(bad?.ok, false)
  assert.match(String((bad as { error?: string }).error), /invalid arguments/)
  // Without the page APIs (the tab tools' tests) a page operation refuses.
  const noPages = createMessageHandler(twoWindows(), ID)
  assert.deepEqual(await noPages(request('page_back', { tabId: 1, doc: 'doc01' }), panel), {
    ok: false,
    error: 'pages are not available here',
  })
})

test('guard: an action runs only on the document the card named - a page that navigated since gets nothing', async () => {
  const api = fakePage({ tabs: ALL, granted: SITES, debuggerOn: true })
  const h = createPageHandlers(api)
  // The card was about doc01; the tab now shows doc02.
  api.docs.set(WEB.id!, 'doc02')
  api.docs.set(BACKGROUND.id!, 'doc02')
  await assert.rejects(
    h.cdp_input({ tabId: BACKGROUND.id!, doc: 'doc01', input: { type: 'key', key: 'Enter' } }),
    /changed since the person was asked/,
  )
  await assert.rejects(h.page_back({ tabId: WEB.id!, doc: 'doc01' }), /changed since/)
  await assert.rejects(
    h.page_navigate({ tabId: WEB.id!, doc: 'doc01', url: 'https://shop.example/x' }),
    /changed since/,
  )
  assert.equal(api.sentCommands.filter((c) => c.method.startsWith('Input.')).length, 0)
  assert.ok(!api.calls.some((c) => c === 'tabs.goBack' || c.startsWith('tabs.update')))
  // The same document: it runs.
  await h.page_back({ tabId: WEB.id!, doc: 'doc02' })
  assert.ok(api.calls.includes('tabs.goBack'))
})

test('guard: page_navigate and page_back need the site granted, like every page action', async () => {
  const api = fakePage({ tabs: ALL, granted: ['docs.example'] })
  const h = createPageHandlers(api)
  await assert.rejects(h.page_back({ tabId: WEB.id!, doc: 'doc01' }), /No access to shop\.example/)
  await assert.rejects(
    h.page_navigate({ tabId: WEB.id!, doc: 'doc01', url: 'https://docs.example/' }),
    /No access to shop\.example/,
  )
  assert.ok(!api.calls.some((c) => c === 'tabs.goBack' || c.startsWith('tabs.update')))
})

test('guard: a picture says which document it is of, and one taken while the page changed is refused', async () => {
  const api = fakePage({ tabs: ALL, granted: SITES })
  const shot = (await createPageHandlers(api).page_capture({
    tabId: WEB.id!,
    fullPage: false,
  })) as { doc: string }
  assert.equal(shot.doc, 'doc01')
  // The page changes between the viewport read and the capture.
  const moving = fakePage({ tabs: ALL, granted: SITES })
  moving.tabs.captureVisibleTab = async () => {
    moving.docs.set(WEB.id!, 'doc02')
    return 'data:image/png;base64,AAAA'
  }
  await assert.rejects(
    createPageHandlers(moving).page_capture({ tabId: WEB.id!, fullPage: false }),
    /changed since/,
  )
})

test('page_target names the document the tab shows (with access only)', async () => {
  const api = fakePage({ tabs: ALL, granted: SITES })
  api.docs.set(WEB.id!, 'abc12')
  assert.equal(
    ((await createPageHandlers(api).page_target({ tabId: WEB.id! })) as { doc: string }).doc,
    'abc12',
  )
  const none = fakePage({ tabs: ALL, granted: [] })
  assert.equal(
    ((await createPageHandlers(none).page_target({ tabId: WEB.id! })) as { doc?: string }).doc,
    undefined,
  )
})

test('guard: cdp_evaluate (page_run_js) needs the switch and the site, runs only on the document asked about', async () => {
  const off = createPageHandlers(
    fakePage({ tabs: ALL, granted: SITES, debuggerOn: true, devtools: false }),
  )
  await assert.rejects(
    off.cdp_evaluate({ tabId: WEB.id!, doc: 'doc01', expression: '1+1' }),
    /DevTools access is off/,
  )
  const notGranted = fakePage({ tabs: ALL, granted: [], debuggerOn: true })
  await assert.rejects(
    createPageHandlers(notGranted).cdp_evaluate({
      tabId: WEB.id!,
      doc: 'doc01',
      expression: '1+1',
    }),
    /No access to/,
  )
  assert.ok(!notGranted.sentCommands.some((c) => c.method === 'Runtime.evaluate'))
  const api = fakePage({ tabs: ALL, granted: SITES, debuggerOn: true })
  const h = createPageHandlers(api)
  api.docs.set(WEB.id!, 'doc02')
  await assert.rejects(
    h.cdp_evaluate({ tabId: WEB.id!, doc: 'doc01', expression: '1+1' }),
    /changed since the person was asked/,
  )
  assert.ok(!api.sentCommands.some((c) => c.method === 'Runtime.evaluate'))
  const out = (await h.cdp_evaluate({ tabId: WEB.id!, doc: 'doc02', expression: '1+1' })) as {
    type: string
    value: string
    printed: { text: string }[]
  }
  const run = api.sentCommands.find((c) => c.method === 'Runtime.evaluate')!
  assert.equal((run.params as { expression: string }).expression, '1+1')
  assert.equal(out.type, 'number')
  assert.equal(out.value, '2')
  assert.deepEqual(
    out.printed.map((p) => p.text),
    ['printed'],
  )
})
