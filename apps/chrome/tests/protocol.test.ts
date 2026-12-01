import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  CHANNEL,
  isPanelSender,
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
  }
  assert.deepEqual(Object.keys(valid).sort(), [...BROWSER_OPS].sort())
  for (const [op, args] of Object.entries(valid)) {
    const parsed = parseRequest({ channel: CHANNEL, v: 1, op, args })
    assert.equal(parsed.ok, true, op)
  }
  // Missing args = an empty object (for the operations that take none).
  assert.equal(parseRequest({ channel: CHANNEL, v: 1, op: 'tabs_list' }).ok, true)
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

test('only this extension’s side panel page is a sender', () => {
  const panel = `chrome-extension://${ID}/sidepanel.html`
  assert.equal(isPanelSender({ id: ID, url: panel }, ID), true)
  assert.equal(isPanelSender({ id: ID, url: `${panel}?x=1` }, ID), true)
  for (const sender of [
    {},
    { id: ID },
    { id: 'otherextensionidotherextensionid', url: panel },
    { id: ID, url: 'https://evil.example/sidepanel.html' },
    { id: ID, url: `chrome-extension://${ID}/other.html` },
    { id: ID, url: `chrome-extension://otherextensionidotherextensionid/sidepanel.html` },
    { id: ID, url: 'not a url' },
  ])
    assert.equal(isPanelSender(sender, ID), false, JSON.stringify(sender))
})
