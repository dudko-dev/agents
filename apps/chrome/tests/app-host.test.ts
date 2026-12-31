import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CONTEXT_KEY } from '../src/page-context.ts'

/**
 * The panel's side of the browser (`app-host/browser.ts`) on a stand-in for `chrome.*`: what it
 * asks the service worker when it starts and when its page goes.
 */

test('the panel registers the page-context script again at start while it is shared, and gives up only its own DevTools when it closes', async () => {
  const sent: { op: string; args: unknown }[] = []
  const event = { addListener: () => {} }
  const pageListeners = new Map<string, () => void>()
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { permissions: { query: async () => ({ state: 'prompt' }) } },
  })
  Object.assign(globalThis, {
    addEventListener: (type: string, listener: () => void) => pageListeners.set(type, listener),
    chrome: {
      storage: {
        local: { get: async () => ({ [CONTEXT_KEY]: { selection: true } }) },
        onChanged: event,
      },
      runtime: {
        id: 'x',
        onMessage: event,
        sendMessage: async (m: { op: string; args: unknown }) => {
          sent.push({ op: m.op, args: m.args })
          return { ok: true, result: {} }
        },
      },
      tabs: { query: async () => [], onActivated: event, onUpdated: event, onRemoved: event },
      windows: { onFocusChanged: event },
      permissions: {
        getAll: async () => ({ origins: [] }),
        contains: async () => false,
        onAdded: event,
        onRemoved: event,
      },
    },
  })
  const browser = await import('../src/app-host/browser.ts')
  browser.start()
  for (let i = 0; i < 100 && !browser.getSnapshot().loaded; i++)
    await new Promise((r) => setTimeout(r, 10))
  assert.deepEqual(sent, [{ op: 'context_script', args: { on: true } }])
  pageListeners.get('pagehide')!()
  assert.deepEqual(sent.at(-1), { op: 'debugger_detach', args: { own: true } })
})

// The panel shows one chat while others answer: a card of a chat that is not shown is not seen.
test('the site bar explains a card of the chat shown only, each until it is answered (mutation: any chat’s card → fails)', async () => {
  const browser = await import('../src/app-host/browser.ts')
  const shown = (chat: string) => browser.askingIn(browser.getSnapshot(), chat)
  const a = browser.askingOn('a.example', 'chat-a')
  const b = browser.askingOn('b.example', 'chat-b')
  assert.deepEqual(['chat-a', 'chat-b', 'chat-c'].map(shown), ['a.example', 'b.example', undefined])
  b()
  assert.equal(shown('chat-a'), 'a.example', 'one answered leaves the other’s')
  a()
  assert.equal(shown('chat-a'), undefined)
})
