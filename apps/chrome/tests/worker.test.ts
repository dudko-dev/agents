import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CHANNEL, request } from '../src/protocol.ts'
import { createMessageHandler } from '../src/worker.ts'
import { twoWindows } from './helpers/fake-chrome.ts'

const ID = 'abcdefghijklmnopabcdefghijklmnop'
const PANEL = { id: ID, url: `chrome-extension://${ID}/sidepanel.html` }

test('a request from the panel is checked and run', async () => {
  const api = twoWindows()
  const handle = createMessageHandler(api, ID)
  assert.deepEqual(await handle(request('tabs_close', { tabId: 20, title: 'Docs' }), PANEL), {
    ok: true,
    result: { closed: 20 },
  })
})

test('another channel is left to other listeners', () => {
  const handle = createMessageHandler(twoWindows(), ID)
  assert.equal(handle({ type: 'something else' }, PANEL), undefined)
  assert.equal(handle(undefined, PANEL), undefined)
})

test('another sender gets a refusal and nothing reaches chrome', async () => {
  const api = twoWindows()
  const handle = createMessageHandler(api, ID)
  for (const sender of [
    { id: 'otherextensionidotherextensionid', url: PANEL.url },
    { id: ID, url: 'https://evil.example/' },
    { id: ID, url: `chrome-extension://${ID}/background.js` },
  ]) {
    assert.deepEqual(await handle(request('tabs_close', { tabId: 20, title: 'Docs' }), sender), {
      ok: false,
      error: 'not allowed from this sender',
    })
  }
  assert.deepEqual(api.calls, [])
})

test('bad arguments are refused before any chrome call', async () => {
  const api = twoWindows()
  const handle = createMessageHandler(api, ID)
  const r = await handle({ channel: CHANNEL, v: 1, op: 'tabs_close', args: { tabId: 'x' } }, PANEL)
  assert.equal((await r)?.ok, false)
  assert.deepEqual(api.calls, [])
})
