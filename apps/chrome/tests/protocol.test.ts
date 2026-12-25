import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  CHANNEL,
  isPanelSender,
  PANEL_PATH,
  MAX_ERROR_CHARS,
  parseRequest,
  parseResponse,
  request,
} from '../src/protocol.ts'
import { BROWSER_OPS } from '../src/schemas.ts'

const ID = 'abcdefghijklmnopabcdefghijklmnop'

test('a request carries the channel, the version, the operation and its arguments', () => {
  assert.deepEqual(request('tabs_close', { tabId: 3 }), {
    channel: CHANNEL,
    v: 1,
    op: 'tabs_close',
    args: { tabId: 3 },
  })
})

test('parseRequest accepts a valid request of every operation', () => {
  const valid: Record<string, unknown> = {
    tabs_list: {},
    tabs_get_active: {},
    tabs_open: { url: 'https://example.com/' },
    tabs_close: { tabId: 1, title: 'News' },
    tabs_focus: { tabId: 1 },
    tabs_move: { tabId: 1, title: 'News', index: -1, windowId: 2 },
    windows_list: {},
    windows_create: { url: 'https://example.com/', focused: false },
    windows_focus: { windowId: 2 },
    windows_close: { windowId: 2, tabCount: 1, activeTitle: 'Docs' },
    page_target: { tabId: 1, ref: 'e3-doc01' },
    page_focused: { tabId: 1, doc: 'doc01' },
    page_snapshot: { tabId: 1, doc: 'doc01', maxChars: 8000 },
    page_act: { tabId: 1, ref: 'e3-doc01', action: 'type', expect: 'textbox "Name"', text: 'Ada' },
    page_scroll: { tabId: 1, doc: 'doc01', direction: 'down' },
    page_wait: { tabId: 1, doc: 'doc01', text: 'Done', timeoutMs: 1000 },
    page_navigate: { tabId: 1, doc: 'doc01', url: 'https://example.com/' },
    page_back: { tabId: 1, doc: 'doc01' },
    page_semantics: { tabId: 1, doc: 'doc01' },
    page_capture: { tabId: 1, doc: 'doc01', fullPage: false },
    cdp_input: {
      tabId: 1,
      doc: 'doc01',
      input: { type: 'click', x: 10, y: 20, button: 'left', clickCount: 1 },
    },
    cdp_console: { tabId: 1, doc: 'doc01' },
    cdp_evaluate: { tabId: 1, doc: 'doc01', expression: 'console.log(1)' },
    cdp_network: { tabId: 1, doc: 'doc01' },
    cdp_accessibility: { tabId: 1, doc: 'doc01' },
    debugger_state: {},
    debugger_detach: {},
    context_script: { on: true },
    webmcp_list: { tabId: 1, doc: 'doc01' },
    webmcp_call: {
      tabId: 1,
      doc: 'doc01',
      site: 'example.com',
      name: 'add_to_cart',
      input: '{"item":"pizza"}',
    },
  }
  assert.deepEqual(Object.keys(valid).sort(), [...BROWSER_OPS].sort())
  for (const [op, args] of Object.entries(valid)) {
    const parsed = parseRequest({ channel: CHANNEL, v: 1, op, args })
    assert.equal(parsed.ok, true, op)
  }
  // Missing args = an empty object (for the operations that take none).
  assert.equal(parseRequest({ channel: CHANNEL, v: 1, op: 'tabs_list' }).ok, true)
})

test('the page operations are strict: refs, keys, sizes and extra keys are refused', () => {
  const bad: [string, unknown][] = [
    ['page_target', { tabId: 1, ref: 'button' }],
    ['page_target', { tabId: 1, ref: 'e0' }],
    ['page_target', { tabId: 1, ref: 'e1-doc01', extra: 1 }],
    ['page_snapshot', { tabId: 1, maxChars: 1_000_000 }],
    ['page_act', { tabId: 1, ref: 'e1-doc01', action: 'submit', expect: 'x' }],
    [
      'page_act',
      { tabId: 1, ref: 'e1-doc01', action: 'click', expect: 'x', allowSecretEverywhere: true },
    ],
    [
      'page_act',
      { tabId: 1, ref: 'e1-doc01', action: 'type', expect: 'x', text: 'a'.repeat(5001) },
    ],
    ['page_wait', { tabId: 1, timeoutMs: 60_000 }],
    ['cdp_input', { tabId: 1, doc: 'doc01', input: { type: 'key', key: 'F12' } }],
    ['cdp_input', { tabId: 1, doc: 'doc01', input: { type: 'eval', code: '1' } }],
    ['cdp_input', { tabId: 1, doc: 'doc01', input: { type: 'text', text: 'a', extra: true } }],
    ['context_script', { on: 'yes' }],
    // A read, like an action, names its document; keys and text name what had the focus.
    ['page_focused', { tabId: 1 }],
    ['page_snapshot', { tabId: 1, maxChars: 8000 }],
    ['page_scroll', { tabId: 1, direction: 'down' }],
    ['page_wait', { tabId: 1, timeoutMs: 1000 }],
    ['page_semantics', { tabId: 1 }],
    ['page_capture', { tabId: 1, fullPage: false }],
    ['cdp_console', { tabId: 1 }],
    ['cdp_network', { tabId: 1 }],
    ['cdp_accessibility', { tabId: 1 }],
    ['webmcp_list', { tabId: 1 }],
    ['cdp_input', { tabId: 1, doc: 'doc01', input: { type: 'key', key: 'Enter' } }],
    ['cdp_input', { tabId: 1, doc: 'doc01', input: { type: 'text', text: 'a' } }],
  ]
  for (const [op, args] of bad)
    assert.equal(
      parseRequest({ channel: CHANNEL, v: 1, op, args }).ok,
      false,
      `${op} ${JSON.stringify(args)}`,
    )
})

test('parseRequest refuses another channel, version, operation, or bad arguments', () => {
  const bad: unknown[] = [
    null,
    'tabs_list',
    { channel: 'other', v: 1, op: 'tabs_list', args: {} },
    { channel: CHANNEL, v: 2, op: 'tabs_list', args: {} },
    { channel: CHANNEL, v: 1, op: 'tabs_discard', args: {} },
    { channel: CHANNEL, v: 1, op: 'toString', args: {} },
    { channel: CHANNEL, v: 1, op: '__proto__', args: {} },
    { channel: CHANNEL, v: 1, op: 'tabs_close', args: {} },
    { channel: CHANNEL, v: 1, op: 'tabs_close', args: { tabId: -1 } },
    { channel: CHANNEL, v: 1, op: 'tabs_close', args: { tabId: 1.5 } },
    { channel: CHANNEL, v: 1, op: 'tabs_close', args: { tabId: '1' } },
    { channel: CHANNEL, v: 1, op: 'tabs_close', args: { tabId: 1, title: 'a', extra: true } },
    // What the card shows is required: an id alone is not enough.
    { channel: CHANNEL, v: 1, op: 'tabs_close', args: { tabId: 1 } },
    { channel: CHANNEL, v: 1, op: 'tabs_close', args: { tabId: 1, title: 3 } },
    { channel: CHANNEL, v: 1, op: 'tabs_move', args: { tabId: 1, index: 0 } },
    { channel: CHANNEL, v: 1, op: 'windows_close', args: { windowId: 2 } },
    { channel: CHANNEL, v: 1, op: 'windows_close', args: { windowId: 2, tabCount: 1 } },
    { channel: CHANNEL, v: 1, op: 'windows_close', args: { windowId: 2, activeTitle: 'Docs' } },
    {
      channel: CHANNEL,
      v: 1,
      op: 'windows_close',
      args: { windowId: 2, tabCount: -1, activeTitle: 'Docs' },
    },
    { channel: CHANNEL, v: 1, op: 'tabs_open', args: { url: 'x'.repeat(2049) } },
    { channel: CHANNEL, v: 1, op: 'tabs_move', args: { tabId: 1, title: 'a', index: -2 } },
  ]
  for (const m of bad) assert.equal(parseRequest(m).ok, false, JSON.stringify(m))
})

test('parseResponse: only the two shapes pass; errors are clipped', () => {
  assert.deepEqual(parseResponse({ ok: true, result: { a: 1 } }), { ok: true, result: { a: 1 } })
  assert.deepEqual(parseResponse({ ok: false, error: 'no' }), { ok: false, error: 'no' })
  for (const v of [undefined, null, {}, { ok: 'yes' }, { ok: false, error: 3 }])
    assert.equal(parseResponse(v).ok, false)
  const long = parseResponse({ ok: false, error: 'x'.repeat(5000) })
  assert.equal(!long.ok && long.error.length, MAX_ERROR_CHARS)
})

test('only this extension’s side panel page is a sender: the app at /app/index.html (mutation: the old /sidepanel.html, or any path → fails)', () => {
  const panel = `chrome-extension://${ID}/app/index.html`
  assert.equal(PANEL_PATH, '/app/index.html')
  assert.equal(isPanelSender({ id: ID, url: panel }, ID), true)
  assert.equal(isPanelSender({ id: ID, url: `${panel}?x=1` }, ID), true)
  for (const sender of [
    {},
    { id: ID },
    { id: 'otherextensionidotherextensionid', url: panel },
    { id: ID, url: 'https://evil.example/app/index.html' },
    { id: ID, url: `chrome-extension://${ID}/sidepanel.html` },
    { id: ID, url: `chrome-extension://${ID}/other.html` },
    { id: ID, url: `chrome-extension://${ID}/mic.html` },
    { id: ID, url: `chrome-extension://${ID}/app/` },
    { id: ID, url: `chrome-extension://${ID}/app/assets/sql.worker-abc.js` },
    { id: ID, url: `chrome-extension://${ID}/app/index.html/x` },
    { id: ID, url: `chrome-extension://otherextensionidotherextensionid/app/index.html` },
    { id: ID, url: 'not a url' },
  ])
    assert.equal(isPanelSender(sender, ID), false, JSON.stringify(sender))
})
