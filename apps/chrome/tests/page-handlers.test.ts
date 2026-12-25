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
/** Nothing had the focus when the person was asked. */
const NOTHING = { ref: null, secret: false }
const SITES = ['shop.example', 'docs.example', 'chromewebstore.google.com']

test('guard: no page work on a browser page, a store, incognito or a tab leaving for one - before any script runs', async () => {
  const api = fakePage({ tabs: ALL, granted: SITES, debuggerOn: true })
  const h = createPageHandlers(api)
  for (const tabId of [SETTINGS.id!, STORE.id!, INCOGNITO.id!, LEAVING.id!]) {
    await assert.rejects(
      h.page_snapshot({ tabId, doc: 'doc01', maxChars: 1000 }),
      /off limits/,
      String(tabId),
    )
    await assert.rejects(
      h.page_act({ tabId, ref: 'e1', action: 'click', expect: 'button' }),
      /off limits/,
    )
    await assert.rejects(h.page_capture({ tabId, doc: 'doc01', fullPage: false }), /off limits/)
    await assert.rejects(
      h.cdp_input({ tabId, doc: 'doc01', input: { type: 'text', text: 'x', focus: NOTHING } }),
      /off limits/,
    )
    await assert.rejects(h.cdp_console({ tabId, doc: 'doc01' }), /off limits/)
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
    h.page_snapshot({ tabId: WEB.id!, doc: 'doc01', maxChars: 1000 }),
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
  assert.deepEqual(await h.page_snapshot({ tabId: WEB.id!, doc: 'doc01', maxChars: 1000 }), {
    outline: '- button "Go" [ref=e1]',
  })
  await h.page_snapshot({ tabId: WEB.id!, doc: 'doc01', maxChars: 1000 })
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
  await assert.rejects(h.cdp_console({ tabId: WEB.id!, doc: 'doc01' }), /DevTools access is off/)
  await assert.rejects(
    h.page_capture({ tabId: WEB.id!, doc: 'doc01', fullPage: true }),
    /DevTools access is off/,
  )
  assert.equal(api.attached.size, 0)
  assert.deepEqual(await h.debugger_state({}), { granted: false, attached: [] })
  // Read on every use: the switch turned on takes effect at once, turned off again stops it.
  api.devtools.value = true
  assert.deepEqual(await h.debugger_state({}), { granted: true, attached: [] })
  api.devtools.value = false
  await assert.rejects(h.cdp_console({ tabId: WEB.id!, doc: 'doc01' }), /DevTools access is off/)
})

test('guard: DevTools work needs the debugger permission: refused, never attached, without it', async () => {
  const api = fakePage({ tabs: ALL, granted: SITES, debuggerOn: false })
  const h = createPageHandlers(api)
  await assert.rejects(
    h.cdp_console({ tabId: WEB.id!, doc: 'doc01' }),
    new RegExp(NO_DEBUGGER.slice(0, 20)),
  )
  await assert.rejects(
    h.cdp_input({
      tabId: WEB.id!,
      doc: 'doc01',
      input: { type: 'key', key: 'Enter', focus: NOTHING },
    }),
    /DevTools access is off/,
  )
  await assert.rejects(
    h.page_capture({ tabId: WEB.id!, doc: 'doc01', fullPage: true }),
    /DevTools access is off/,
  )
  // A background tab cannot be drawn by the tab API: it says how instead.
  await assert.rejects(
    h.page_capture({ tabId: BACKGROUND.id!, doc: 'doc01', fullPage: false }),
    /tabs_focus/,
  )
  assert.equal(api.attached.size, 0)
  assert.deepEqual(await h.debugger_state({}), { granted: false, attached: [] })
})

test('guard: DevTools on a site the person did not grant is refused too', async () => {
  const api = fakePage({ tabs: ALL, granted: ['docs.example'], debuggerOn: true })
  const h = createPageHandlers(api)
  await assert.rejects(
    h.cdp_console({ tabId: WEB.id!, doc: 'doc01' }),
    /No access to shop\.example/,
  )
  assert.equal(api.attached.size, 0)
})

test('the visible tab is drawn by the tab API and judged again before the picture leaves', async () => {
  const api = fakePage({
    tabs: ALL,
    granted: SITES,
    pageAgent: () => ({ width: 800, height: 600 }),
  })
  const h = createPageHandlers(api)
  const shot = (await h.page_capture({ tabId: WEB.id!, doc: 'doc01', fullPage: false })) as Record<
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
    createPageHandlers(moving).page_capture({ tabId: WEB.id!, doc: 'doc01', fullPage: false }),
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
    doc: 'doc01',
    fullPage: false,
  })) as { via: string }
  assert.equal(shot.via, 'devtools')
  const without = fakePage({ tabs: ALL, granted: SITES, debuggerOn: false, pageAgent: () => ({}) })
  without.tabs.captureVisibleTab = refuse
  await assert.rejects(
    createPageHandlers(without).page_capture({ tabId: WEB.id!, doc: 'doc01', fullPage: false }),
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
  await h.cdp_input({
    tabId: BACKGROUND.id!,
    doc: 'doc01',
    input: { type: 'text', text: 'hello', focus: NOTHING },
  })
  assert.ok(api.sentCommands.some((c) => c.method === 'Input.insertText'))
  await h.cdp_input({
    tabId: BACKGROUND.id!,
    doc: 'doc01',
    input: { type: 'key', key: 'Enter', focus: NOTHING },
  })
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
  await h.cdp_console({ tabId: WEB.id!, doc: 'doc01' })
  await h.cdp_network({ tabId: WEB.id!, doc: 'doc01' })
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
  const consoleOut = (await h.cdp_console({ tabId: WEB.id!, doc: 'doc01' })) as {
    messages: { text: string }[]
    more: number
  }
  assert.equal(consoleOut.messages.length, MAX_RETURNED)
  assert.equal(consoleOut.more, MAX_BUFFERED - MAX_RETURNED)
  assert.ok(consoleOut.messages.every((m) => m.text.length <= 300))
  assert.ok(!JSON.stringify(consoleOut).includes('other'))
  const net = (await h.cdp_network({ tabId: WEB.id!, doc: 'doc01' })) as { requests: unknown[] }
  assert.deepEqual(net.requests, [
    { method: 'POST', url: 'https://api.example/v1/login', type: 'Fetch', status: 401 },
  ])
  assert.equal(addressWithoutQuery('https://a.example/p?q=1#f'), 'https://a.example/p')
})

test('a detach by the person (Cancel on Chrome’s bar) drops the session; the next call attaches again', async () => {
  const api = fakePage({ tabs: ALL, granted: SITES, debuggerOn: true })
  const h = createPageHandlers(api)
  await h.cdp_console({ tabId: WEB.id!, doc: 'doc01' })
  api.detachFromChrome(WEB.id!)
  assert.deepEqual(await h.debugger_state({}), { granted: true, attached: [] })
  await h.cdp_console({ tabId: WEB.id!, doc: 'doc01' })
  assert.deepEqual(
    api.calls.filter((c) => c.startsWith('attach')),
    ['attach 1', 'attach 1'],
  )
  assert.deepEqual(await h.debugger_detach({}), { detached: [1] })
  assert.equal(api.attached.size, 0)
})

test('the accessibility tree: shown roles, ignored nodes left out', async () => {
  const api = fakePage({ tabs: ALL, granted: SITES, debuggerOn: true })
  const out = (await createPageHandlers(api).cdp_accessibility({
    tabId: WEB.id!,
    doc: 'doc01',
  })) as {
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
    h.cdp_input({
      tabId: BACKGROUND.id!,
      doc: 'doc01',
      input: { type: 'key', key: 'Enter', focus: NOTHING },
    }),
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
    doc: 'doc01',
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
    createPageHandlers(moving).page_capture({ tabId: WEB.id!, doc: 'doc01', fullPage: false }),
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

test('guard: every read is of the document the person was asked about - another one is refused, nothing read', async () => {
  const api = fakePage({ tabs: ALL, granted: SITES, debuggerOn: true, webmcp: true })
  const h = createPageHandlers(api)
  // The card was about doc01; the tabs now show doc02.
  api.docs.set(WEB.id!, 'doc02')
  api.docs.set(BACKGROUND.id!, 'doc02')
  const asked = { tabId: WEB.id!, doc: 'doc01' }
  for (const [name, read] of Object.entries({
    page_focused: () => h.page_focused(asked),
    page_snapshot: () => h.page_snapshot({ ...asked, maxChars: 1000 }),
    page_scroll: () => h.page_scroll({ ...asked, direction: 'down' }),
    page_wait: () => h.page_wait({ ...asked, timeoutMs: 100 }),
    page_semantics: () => h.page_semantics(asked),
    page_capture: () => h.page_capture({ ...asked, fullPage: false }),
    page_capture_full: () => h.page_capture({ ...asked, fullPage: true }),
    page_capture_background: () =>
      h.page_capture({ tabId: BACKGROUND.id!, doc: 'doc01', fullPage: false }),
    cdp_console: () => h.cdp_console(asked),
    cdp_network: () => h.cdp_network(asked),
    cdp_accessibility: () => h.cdp_accessibility(asked),
    webmcp_list: () => h.webmcp_list(asked),
  }))
    await assert.rejects(read(), /changed since the person was asked/, name)
  assert.ok(!api.calls.includes('tabs.captureVisibleTab'))
  assert.ok(!api.calls.some((c) => c.startsWith('main ')))
  assert.ok(
    !api.sentCommands.some((c) =>
      ['Page.captureScreenshot', 'Accessibility.getFullAXTree'].includes(c.method),
    ),
  )
})

test('guard: a page that changed while DevTools drew it or read its tree - nothing leaves', async () => {
  for (const [method, read] of [
    ['Page.captureScreenshot', 'page_capture'],
    ['Accessibility.getFullAXTree', 'cdp_accessibility'],
  ] as const) {
    const api = fakePage({ tabs: ALL, granted: SITES, debuggerOn: true })
    const debug = api.debugger!
    Object.defineProperty(api, 'debugger', {
      value: {
        ...debug,
        sendCommand: async (target: { tabId: number }, m: string, params?: object) => {
          if (m === method) api.docs.set(target.tabId, 'doc02')
          return debug.sendCommand(target, m, params)
        },
      },
    })
    const h = createPageHandlers(api)
    const asked = { tabId: WEB.id!, doc: 'doc01' }
    await assert.rejects(
      read === 'page_capture'
        ? h.page_capture({ ...asked, fullPage: true })
        : h.cdp_accessibility(asked),
      /changed since/,
      read,
    )
  }
})

test('guard: the console and network buffers are of one site - emptied when the main frame moves to another', async () => {
  const api = fakePage({ tabs: ALL, granted: [...SITES, 'other.example'], debuggerOn: true })
  const h = createPageHandlers(api)
  const asked = { tabId: WEB.id!, doc: 'doc01' }
  const read = async () => ({
    console: ((await h.cdp_console(asked)) as { messages: { text: string }[] }).messages.map(
      (m) => m.text,
    ),
    network: ((await h.cdp_network(asked)) as { requests: { url: string }[] }).requests.map(
      (r) => r.url,
    ),
  })
  const say = (text: string) =>
    api.emit(WEB.id!, 'Runtime.consoleAPICalled', { type: 'log', args: [{ value: text }] })
  const ask = (requestId: string, url: string, loaderId: string) =>
    api.emit(WEB.id!, 'Network.requestWillBeSent', {
      requestId,
      loaderId,
      request: { method: 'X'.repeat(500), url },
    })
  const navigate = (url: string, loaderId: string, parentId?: string) =>
    api.emit(WEB.id!, 'Page.frameNavigated', {
      frame: { url, loaderId, ...(parentId ? { parentId } : {}) },
    })
  await read()
  assert.ok(api.sentCommands.some((c) => c.method === 'Page.enable'))
  say('of the shop')
  ask('r1', 'https://shop.example/a', 'L1')
  // A frame inside, and the same site: kept.
  navigate('https://ads.example/', 'L2', 'main')
  navigate('https://shop.example/next', 'L3')
  assert.deepEqual(await read(), {
    console: ['of the shop'],
    network: ['https://shop.example/a'],
  })
  // Another site: the request of the load that took the tab there stays, nothing older does -
  // there, and back again.
  ask('r2', 'https://other.example/', 'L4')
  navigate('https://other.example/', 'L4')
  api.tabs.all[0].url = 'https://other.example/'
  say('of the other')
  assert.deepEqual(await read(), {
    console: ['of the other'],
    network: ['https://other.example/'],
  })
  navigate('https://shop.example/', 'L5')
  api.tabs.all[0].url = 'https://shop.example/'
  assert.deepEqual(await read(), { console: [], network: [] })
  // A navigation nobody told of: the tab's own address says so at the next use.
  say('of the shop again')
  api.tabs.all[0].url = 'https://other.example/'
  assert.deepEqual(await read(), { console: [], network: [] })
  // What a page chose (a request's method) is cut.
  navigate('https://other.example/', 'L6')
  ask('r3', 'https://other.example/x', 'L6')
  const net = (await h.cdp_network(asked)) as { requests: { method: string; loader?: string }[] }
  assert.ok(net.requests[0].method.length <= 20)
  assert.equal(net.requests[0].loader, undefined, 'the load id stays in the worker')
})

test('DevTools tools at once on one tab: attached once, all answered', async () => {
  const api = fakePage({ tabs: ALL, granted: SITES, debuggerOn: true })
  const h = createPageHandlers(api)
  const asked = { tabId: WEB.id!, doc: 'doc01' }
  await Promise.all([h.cdp_console(asked), h.cdp_network(asked), h.cdp_accessibility(asked)])
  assert.deepEqual(
    api.calls.filter((c) => c.startsWith('attach')),
    ['attach 1'],
  )
})

test('guard: keys and text go to what had the focus when the person was asked, or nowhere', async () => {
  let focused: Record<string, unknown> = { element: 'textbox "Name"', ref: 'e1-doc01' }
  const api = fakePage({
    tabs: ALL,
    granted: SITES,
    debuggerOn: true,
    pageAgent: (_t, cmd) => (cmd.cmd === 'focused' ? focused : {}),
  })
  const h = createPageHandlers(api)
  const type = (focus: { ref: string | null; secret: boolean }) =>
    h.cdp_input({
      tabId: WEB.id!,
      doc: 'doc01',
      input: { type: 'text', text: 'x', focus: focus as never },
    })
  // Another element, one that became secret, or none any more.
  await assert.rejects(type({ ref: 'e2-doc01', secret: false }), /The focus moved/)
  focused = { ...focused, secret: true }
  await assert.rejects(type({ ref: 'e1-doc01', secret: false }), /The focus moved/)
  focused = { element: null }
  await assert.rejects(
    h.cdp_input({
      tabId: WEB.id!,
      doc: 'doc01',
      input: { type: 'key', key: 'Enter', focus: { ref: 'e1-doc01', secret: false } },
    }),
    /The focus moved/,
  )
  assert.ok(!api.sentCommands.some((c) => c.method.startsWith('Input.')))
  focused = { element: 'textbox "Name"', ref: 'e1-doc01' }
  await type({ ref: 'e1-doc01', secret: false })
  assert.ok(api.sentCommands.some((c) => c.method === 'Input.insertText'))
})

test('guard: an input that takes the tab to another site brings back no picture of it', async () => {
  const api = fakePage({ tabs: ALL, granted: [...SITES, 'other.example'], debuggerOn: true })
  const debug = api.debugger!
  Object.defineProperty(api, 'debugger', {
    value: {
      ...debug,
      sendCommand: async (target: { tabId: number }, m: string, params?: object) => {
        if (m === 'Input.dispatchMouseEvent') api.tabs.all[0].url = 'https://other.example/'
        return debug.sendCommand(target, m, params)
      },
    },
  })
  const out = await createPageHandlers(api).cdp_input({
    tabId: WEB.id!,
    doc: 'doc01',
    input: { type: 'click', x: 1, y: 1, button: 'left', clickCount: 1 },
  })
  assert.deepEqual(out, { done: 'click', movedTo: 'other.example' })
  assert.ok(!api.sentCommands.some((c) => c.method === 'Page.captureScreenshot'))
})

test('a panel that closes gives up only the DevTools it used; the switch turned off takes all', async () => {
  const ID = 'abcdefghijklmnopabcdefghijklmnop'
  const api = fakePage({ tabs: ALL, granted: SITES, debuggerOn: true })
  const handle = createMessageHandler(twoWindows(), ID, api)
  const from = (documentId: string) => ({
    id: ID,
    url: `chrome-extension://${ID}/app/index.html`,
    documentId,
  })
  const read = (tabId: number, panel: string) =>
    handle(request('cdp_console', { tabId, doc: 'doc01' }), from(panel))
  // Each panel a tab of its own, and one tab both read.
  await read(WEB.id!, 'left')
  await read(BACKGROUND.id!, 'right')
  await read(BACKGROUND.id!, 'left')
  const close = (panel: string) => handle(request('debugger_detach', { own: true }), from(panel))
  assert.deepEqual(await close('left'), { ok: true, result: { detached: [WEB.id] } })
  assert.deepEqual([...api.attached], [BACKGROUND.id])
  assert.deepEqual(await close('unknown'), { ok: true, result: { detached: [] } })
  assert.deepEqual(await close('right'), { ok: true, result: { detached: [BACKGROUND.id] } })
  await read(WEB.id!, 'left')
  await read(BACKGROUND.id!, 'right')
  assert.deepEqual(await handle(request('debugger_detach', {}), from('left')), {
    ok: true,
    result: { detached: [WEB.id, BACKGROUND.id] },
  })
  assert.equal(api.attached.size, 0)
})
