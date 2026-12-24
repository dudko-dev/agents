import { expect, test, type Page } from './test.ts'
import {
  createScriptedGateway,
  type ScriptedGateway,
} from '../../agent-web-ui/tests/helpers/scripted-gateway.ts'
import { eventNames, events, forProject, openPage, send } from './helpers.ts'
import { pageHtml, startPageServer, type IPageServer } from './page-server.ts'

/**
 * `<dd-agent-chat backend>`: the chat with an agent on a SERVER - a scripted stand-in for the
 * swarm's gateway (the ui package's `tests/helpers/scripted-gateway.ts`: its routes, frames and
 * errors; no model, no network) served by the test's own page server under `/agent`. No `config`
 * on the page, no model, no key: the visitor's token through `backendHeaders`, the session kept in
 * sessionStorage (`session-storage`), a text-only chat, a parked approval answered through the
 * gateway (no "Always allow"), the transcript replayed after a reload, a dropped stream resumed
 * with Last-Event-ID, Stop.
 */

let site: IPageServer
let gw: ScriptedGateway
test.beforeAll(async () => {
  site = await startPageServer()
})
test.beforeEach(() => {
  gw = createScriptedGateway({ script: true, token: 'visitor-token' })
  site.api('/agent', gw.handle)
})
test.afterAll(async () => {
  await site.close()
})

/**
 * A page whose chat talks to `/agent` with the visitor's token, set before `backend`; `attrs` more
 * attributes of the element (`session-persist="browser"`).
 */
const openRemote = (page: Page, name: string, attrs = '') =>
  openPage(page, site, name, {
    body: `<dd-agent-chat id="chat" session-storage="support-chat"${attrs ? ` ${attrs}` : ''}></dd-agent-chat>`,
    configure: [],
    setup: `const el = document.getElementById('chat')
  el.backendHeaders = async () => ({ authorization: 'Bearer visitor-token' })
  el.backend = '/agent'`,
  })

test('a message goes to the gateway and its answer streams in; text only; the session is kept and replayed after a reload', async ({
  page,
}) => {
  await openRemote(page, 'remote.html')
  const chat = page.locator('#chat')
  await expect.poll(() => eventNames(page)).toEqual(['dd-agent-ready'])
  // Text only by default: no "+", no voice, no consent-mode chip; the placeholder names no paste.
  await expect(chat.getByRole('textbox')).toBeVisible()
  await expect(chat.getByRole('button', { name: 'Attach files' })).toHaveCount(0)
  await expect(chat.getByRole('button', { name: /voice message|Dictate|microphone/i })).toHaveCount(
    0,
  )
  await expect(chat.getByRole('button', { name: /Tool consent/ })).toHaveCount(0)
  expect(await chat.getByRole('textbox').getAttribute('placeholder')).not.toMatch(/paste/i)
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { chatRoot: (el: Element) => ParentNode })
          .chatRoot(document.getElementById('chat')!)
          .querySelectorAll('input[type="file"]').length,
    ),
  ).toBe(0)

  await send(chat, 'hello')
  await expect(chat.getByText('You said: hello')).toBeVisible()
  await expect
    .poll(() => eventNames(page))
    .toEqual(
      expect.arrayContaining([
        'dd-agent-message',
        'dd-agent-session',
        'dd-agent-run-start',
        'dd-agent-run-end',
      ]),
    )
  const session = (await events(page)).find((e) => e.name === 'dd-agent-session')!
  expect(session.detail).toEqual({ sessionId: 'session-1' })
  const end = (await events(page)).find((e) => e.name === 'dd-agent-run-end')!
  expect(end.detail).toMatchObject({ stopped: false, result: { final: 'You said: hello' } })
  expect(await page.evaluate(() => sessionStorage.getItem('support-chat'))).toBe('session-1')
  expect(
    await page.evaluate(
      () => (document.getElementById('chat') as never as { session: string }).session,
    ),
  ).toBe('session-1')
  // Every request carried the visitor's token; the message its id.
  expect(gw.requests.every((r) => r.headers.authorization === 'Bearer visitor-token')).toBe(true)
  const create = gw.requests.find((r) => r.method === 'POST' && r.path === '/sessions')!
  expect(create.body).toMatchObject({ message: 'hello' })

  // A reload: the session from sessionStorage, its transcript replayed - nothing posted again.
  const posts = gw.requests.filter((r) => r.method === 'POST').length
  await page.reload()
  await page.waitForFunction(() => (window as unknown as { configured?: boolean }).configured)
  await expect(chat.getByText('You said: hello')).toBeVisible()
  await expect(chat.getByText('hello', { exact: true })).toBeVisible()
  expect(gw.requests.filter((r) => r.method === 'POST').length).toBe(posts)
  // The next message goes to the same session.
  await send(chat, 'again')
  await expect(chat.getByText('You said: again')).toBeVisible()
  expect(gw.requests.some((r) => r.path === '/sessions/session-1/messages')).toBe(true)
})

test('a session replayed after a reload: no frame of the empty state before its transcript', async ({
  page,
}) => {
  await openRemote(page, 'remote-restore.html')
  const chat = page.locator('#chat')
  await send(chat, 'hello')
  await expect(chat.getByText('You said: hello')).toBeVisible()
  // Every frame from the reload on: what the chat shows - the empty state, the placeholder of a
  // restore, the messages.
  await page.addInitScript(() => {
    const w = window as unknown as {
      chatRoot?: (el: Element) => ParentNode
      shown?: string[]
    }
    const shown: string[] = (w.shown = [])
    const look = () => {
      const el = document.getElementById('chat')
      const root = el && w.chatRoot ? w.chatRoot(el) : null
      const now = !root
        ? ''
        : root.querySelector('.awr-msg')
          ? 'message'
          : root.querySelector('.awr-messages__restoring')
            ? 'restoring'
            : root.querySelector('.awr-messages__empty')
              ? 'empty'
              : ''
      if (now && shown.at(-1) !== now) shown.push(now)
      if (now !== 'message') requestAnimationFrame(look)
    }
    requestAnimationFrame(look)
  })
  await page.reload()
  await expect(chat.getByText('You said: hello')).toBeVisible()
  // The frame loop has seen the messages too (it samples once a frame).
  const shown = () => page.evaluate(() => (window as unknown as { shown: string[] }).shown)
  await expect.poll(async () => (await shown()).at(-1)).toBe('message')
  expect(await shown()).not.toContain('empty')
})

test('dd-agent-tool-result: live for a call of a message sent here, not for its replay after a reload', async ({
  page,
}) => {
  // Recorded from the start of every load (the replay comes right after the element is set up).
  await page.addInitScript(() => {
    const w = window as unknown as { toolResults: unknown[] }
    w.toolResults = []
    document.addEventListener('dd-agent-tool-result', (e) =>
      w.toolResults.push(JSON.parse(JSON.stringify((e as CustomEvent).detail))),
    )
  })
  await openRemote(page, 'remote-tool.html')
  const chat = page.locator('#chat')
  await send(chat, 'open the editor')
  await expect(chat.getByText('You said: open the editor')).toBeVisible()
  const results = () =>
    page.evaluate(() => (window as unknown as { toolResults: unknown[] }).toolResults)
  await expect.poll(results).toEqual([
    {
      tool: 'open_site_page',
      callId: expect.stringMatching(/^1:1:\d+$/),
      ok: true,
      output: { url: 'https://agent.dudko.dev/studio/' },
      live: true,
    },
  ])
  // A reload: the same call replayed from the session's log - told, but not live.
  await page.reload()
  await page.waitForFunction(() => (window as unknown as { configured?: boolean }).configured)
  await expect(chat.getByText('You said: open the editor')).toBeVisible()
  await expect
    .poll(results)
    .toEqual([expect.objectContaining({ tool: 'open_site_page', live: false })])
})

test('a parked approval: the card without "Always allow"; Allow once is posted to the gateway and the turn goes on', async ({
  page,
}) => {
  await openRemote(page, 'remote-approval.html')
  const chat = page.locator('#chat')
  await send(chat, 'please approve the deletion')
  await expect(chat.getByText('delete_order').first()).toBeVisible()
  await expect(chat.getByRole('button', { name: 'Always allow' })).toHaveCount(0)
  await expect.poll(() => eventNames(page)).toContain('dd-agent-approval-requested')
  await chat.getByRole('button', { name: 'Allow once' }).click()
  await expect(chat.getByText('Order 42 is deleted.')).toBeVisible()
  const answer = gw.requests.find((r) => r.path === '/sessions/session-1/answers/q-1')!
  expect(answer.body).toEqual({ approved: true })
  // Answered: the card is gone (the stream said how it was decided).
  await expect(chat.getByRole('button', { name: 'Allow once' })).toHaveCount(0)
})

test('a dropped stream is opened again with Last-Event-ID; Stop ends the turn', async ({
  page,
}) => {
  await openRemote(page, 'remote-stop.html')
  const chat = page.locator('#chat')
  await send(chat, 'a slow one')
  await expect(chat.getByRole('button', { name: 'Stop', exact: true })).toBeVisible()
  await expect.poll(() => gw.openStreams()).toBe(1)
  gw.dropStreams()
  await expect
    .poll(() => gw.requests.filter((r) => r.path.endsWith('/events')).length, { timeout: 15_000 })
    .toBe(2)
  const reopened = gw.requests.filter((r) => r.path.endsWith('/events'))[1]!
  expect(reopened.headers['last-event-id']).toMatch(/^1:1:\d+$/)
  await expect.poll(() => gw.openStreams()).toBe(1)
  await chat.getByRole('button', { name: 'Stop', exact: true }).click()
  await expect.poll(() => gw.requests.some((r) => r.path === '/sessions/session-1/stop')).toBe(true)
  await expect(chat.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
  const end = (await events(page)).filter((e) => e.name === 'dd-agent-run-end').at(-1)!
  expect(end.detail).toMatchObject({ stopped: true })
})

test('with `backend` the page never fetches the core: nothing of the in-browser agent is loaded', async ({
  page,
}) => {
  // A bare page - the import map and the element only (the fixtures' host script imports the core
  // for its local agents): a message goes and its answer comes, and no request asks for the core.
  const fetched: string[] = []
  page.on('request', (r) => fetched.push(new URL(r.url()).pathname))
  site.page(
    'remote-bare.html',
    pageHtml({
      body: `${forProject('<dd-agent-chat id="chat"></dd-agent-chat>')}
<script type="module">
  const el = document.getElementById('chat')
  el.backendHeaders = async () => ({ authorization: 'Bearer visitor-token' })
  el.backend = '/agent'
</script>`,
    }),
  )
  await page.goto(site.url('remote-bare.html'))
  const chat = page.locator('#chat')
  await send(chat, 'hello')
  await expect(chat.getByText('You said: hello')).toBeVisible()
  expect(fetched.some((p) => p.startsWith('/element/'))).toBe(true)
  expect(fetched.filter((p) => p.startsWith('/core/'))).toEqual([])
})

test('`backendFetch` carries every request: the base URL is never fetched by the page itself', async ({
  page,
}) => {
  // The base URL is a name that never resolves; the page's own fetch must never be called for it.
  // `backendFetch` (as a VS Code webview's postMessage bridge would) carries each request to the
  // gateway served under `/agent`, and counts them.
  const fetched: string[] = []
  page.on('request', (r) => fetched.push(new URL(r.url()).host))
  site.page(
    'remote-fetch.html',
    pageHtml({
      body: `${forProject('<dd-agent-chat id="chat"></dd-agent-chat>')}
<script type="module">
  const el = document.getElementById('chat')
  window.carried = []
  el.backendHeaders = async () => ({ authorization: 'Bearer visitor-token' })
  el.backendFetch = (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
    window.carried.push((init?.method ?? 'GET') + ' ' + url.pathname)
    return fetch('/agent' + url.pathname.replace(/^\\/via/, '') + url.search, init)
  }
  el.backend = 'https://gateway.invalid/via'
</script>`,
    }),
  )
  await page.goto(site.url('remote-fetch.html'))
  const chat = page.locator('#chat')
  await send(chat, 'hello')
  await expect(chat.getByText('You said: hello')).toBeVisible()
  const carried = await page.evaluate(() => (window as never as { carried: string[] }).carried)
  expect(carried).toContain('POST /via/sessions')
  expect(carried).toContain('GET /via/sessions/session-1/events')
  expect(gw.requests.some((r) => r.path === '/sessions' && r.method === 'POST')).toBe(true)
  expect(fetched).not.toContain('gateway.invalid')
})

const sessionOf = (page: Page) =>
  page.evaluate(() => (document.getElementById('chat') as never as { session?: string }).session)
const sessionEvents = async (page: Page) =>
  (await events(page)).filter((e) => e.name === 'dd-agent-session').map((e) => e.detail)

test('session-persist="browser": two tabs on one conversation; a new chat in one is followed by the other', async ({
  page,
}) => {
  const other = await page.context().newPage()
  await openRemote(page, 'remote-tabs.html', 'session-persist="browser"')
  await openRemote(other, 'remote-tabs.html', 'session-persist="browser"')
  const a = page.locator('#chat')
  const b = other.locator('#chat')

  // A's first message starts the session; B follows it at once, without a reload: its stream
  // replayed, the same transcript.
  await send(a, 'hello')
  await expect(a.getByText('You said: hello')).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('support-chat'))).toBe('session-1')
  expect(await page.evaluate(() => sessionStorage.getItem('support-chat'))).toBeNull()
  await expect(b.getByText('You said: hello')).toBeVisible()
  await expect(b.getByText('hello', { exact: true })).toBeVisible()
  expect(await sessionOf(other)).toBe('session-1')
  expect(await sessionEvents(other)).toEqual([{ sessionId: 'session-1' }])

  // B's message goes to the same session; A sees its turn on its own stream.
  await send(b, 'again')
  await expect(b.getByText('You said: again')).toBeVisible()
  await expect(a.getByText('You said: again')).toBeVisible()
  expect(gw.requests.filter((r) => r.method === 'POST' && r.path === '/sessions')).toHaveLength(1)
  expect(gw.requests.some((r) => r.path === '/sessions/session-1/messages')).toBe(true)

  // A new chat in A: the key removed, B is on no session either - an empty chat.
  await page.evaluate(() => (document.getElementById('chat') as never as { reset(): void }).reset())
  await expect(a.getByText('You said: hello')).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('support-chat'))).toBeNull()
  await expect(b.getByText('You said: hello')).toHaveCount(0)
  await expect(b.getByText('You said: again')).toHaveCount(0)
  expect(await sessionOf(other)).toBeUndefined()
  expect((await sessionEvents(other)).at(-1)).toEqual({ sessionId: undefined })

  // The next message (from B) starts a new session, and A follows that one.
  await send(b, 'fresh')
  await expect(b.getByText('You said: fresh')).toBeVisible()
  expect(await other.evaluate(() => localStorage.getItem('support-chat'))).toBe('session-2')
  await expect(a.getByText('You said: fresh')).toBeVisible()
  await expect(a.getByText('You said: hello')).toHaveCount(0)
  expect(await sessionOf(page)).toBe('session-2')

  // A reload of either continues it (kept in localStorage).
  await other.reload()
  await other.waitForFunction(() => (window as unknown as { configured?: boolean }).configured)
  await expect(b.getByText('You said: fresh')).toBeVisible()
  await other.close()
})

test('/new: the session is forgotten - or what a page with chats of its own does (`onNewChat`)', async ({
  page,
}) => {
  await openRemote(page, 'remote-new.html')
  const chat = page.locator('#chat')
  const box = chat.getByRole('textbox')
  const option = chat.getByRole('option', { name: /\/new/ })
  await send(chat, 'hello')
  await expect(chat.getByText('You said: hello')).toBeVisible()

  await box.fill('/new')
  await expect(option).toContainText('Start a new conversation')
  await box.press('Enter')
  await expect(chat.getByText('You said: hello')).toHaveCount(0)
  expect(await page.evaluate(() => sessionStorage.getItem('support-chat'))).toBeNull()

  await send(chat, 'again')
  await expect(chat.getByText('You said: again')).toBeVisible()
  await page.evaluate(() => {
    const el = document.getElementById('chat') as never as { composer: unknown }
    const w = window as unknown as { newChats: number }
    w.newChats = 0
    el.composer = { onNewChat: () => void w.newChats++ }
  })
  await box.fill('/new')
  await expect(option).toContainText('New chat')
  await box.press('Enter')
  await expect(box).toHaveValue('')
  expect(await page.evaluate(() => (window as unknown as { newChats: number }).newChats)).toBe(1)
  // The page decides what a new chat is: the element cleared nothing of its own.
  await expect(chat.getByText('You said: again')).toBeVisible()
})

test('the default (session-persist="tab"): each tab its own conversation', async ({ page }) => {
  const other = await page.context().newPage()
  await openRemote(page, 'remote-tab.html')
  await openRemote(other, 'remote-tab.html')
  const a = page.locator('#chat')
  const b = other.locator('#chat')
  await send(a, 'hello')
  await expect(a.getByText('You said: hello')).toBeVisible()
  expect(await page.evaluate(() => sessionStorage.getItem('support-chat'))).toBe('session-1')
  // Nothing in localStorage; the other tab stays on no session, its chat empty.
  expect(await page.evaluate(() => localStorage.getItem('support-chat'))).toBeNull()
  expect(await sessionOf(other)).toBeUndefined()
  await expect(b.getByText('You said: hello')).toHaveCount(0)
  // Its own first message starts a session of its own.
  await send(b, 'mine')
  await expect(b.getByText('You said: mine')).toBeVisible()
  expect(await sessionOf(other)).toBe('session-2')
  expect(await sessionOf(page)).toBe('session-1')
  await expect(a.getByText('You said: mine')).toHaveCount(0)
  await other.close()
})
