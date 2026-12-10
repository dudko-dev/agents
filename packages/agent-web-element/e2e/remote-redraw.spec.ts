import { expect, test, type Page } from './test.ts'
import {
  createScriptedGateway,
  type ScriptedGateway,
} from '../../agent-web-ui/tests/helpers/scripted-gateway.ts'
import { openPage, send } from './helpers.ts'
import { startPageServer, type IPageServer } from './page-server.ts'

/**
 * `<dd-agent-chat backend>`: the person's message never leaves the transcript, and is never drawn
 * again, from the moment it shows until its answer is in. Recorded at every DOM change (a
 * MutationObserver on the document and on the chat's shadow root) and every frame: the user
 * messages with the text, the nodes that showed them. The site's support chat lost a new chat's
 * first message a few seconds after the send and drew it again - the turn's start (`turn.started`,
 * seconds after the send on the real Worker) replaced the turn shown at the send with a copy under
 * new ids. Here the gateway answers a new session's first message after a while, as the support
 * Worker does (Turnstile, the classifier) - in both `session-persist` modes, and for the next
 * message, a reload's replay and another tab following.
 */

let site: IPageServer
let gw: ScriptedGateway
test.beforeAll(async () => {
  site = await startPageServer()
})
test.beforeEach(() => {
  gw = createScriptedGateway({ script: true, token: 'visitor-token' })
  site.api('/agent', async (request: Request) => {
    // A session's first message takes a while to be taken (the support Worker's checks).
    if (request.method === 'POST' && new URL(request.url).pathname.endsWith('/sessions'))
      await new Promise((r) => setTimeout(r, 400))
    return gw.handle(request)
  })
})
test.afterAll(async () => {
  await site.close()
})
// With the motion a person sees: a message drawn again would rise in once more.
test.use({ motion: true })

const openRemote = (page: Page, name: string, persist: 'tab' | 'browser') =>
  openPage(page, site, name, {
    body: `<dd-agent-chat id="chat" session-storage="support-chat" session-persist="${persist}"></dd-agent-chat>`,
    configure: [],
    setup: `const el = document.getElementById('chat')
  el.backendHeaders = async () => ({ authorization: 'Bearer visitor-token' })
  el.backend = '/agent'
  // As the site's support chat: the message box set again at every session change.
  el.addEventListener('dd-agent-session', (e) => {
    el.composer = e.detail?.sessionId ? { showTimer: false } : { showTimer: false, showAgents: false }
  })`,
  })

/** The recorder, as page code: from now, or (an init script) from the page's start. */
const RECORDER = (needle: string) => {
  const w = window as unknown as {
    shown?: {
      needle: string
      counts: number[]
      gone: number
      empty: number
      nodes: Set<Element>
    }
  }
  const rec = (w.shown = {
    needle,
    counts: [] as number[],
    gone: 0,
    empty: 0,
    nodes: new Set<Element>(),
  })
  const observed = new Set<Node>()
  const observer = new MutationObserver(() => look())
  const look = () => {
    const el = document.getElementById('chat')
    if (!el) return
    for (const root of [document, el.shadowRoot])
      if (root && !observed.has(root)) {
        observed.add(root)
        observer.observe(root, { subtree: true, childList: true, characterData: true })
      }
    const root: ParentNode = el.shadowRoot ?? el
    const found = [...root.querySelectorAll('.awr-msg--user')].filter((m) =>
      (m.textContent ?? '').includes(rec.needle),
    )
    for (const m of found) rec.nodes.add(m)
    if (rec.counts.at(-1) !== found.length) rec.counts.push(found.length)
    // Shown once: from then on it stays.
    if (rec.nodes.size > 0 && found.length === 0) rec.gone += 1
    // …and the empty state never comes back meanwhile.
    if (rec.nodes.size > 0 && root.querySelector('.awr-messages__empty')) rec.empty += 1
  }
  const frame = () => {
    look()
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', look)
  else look()
}

const watch = (page: Page, needle: string) => page.evaluate(RECORDER, needle)
const watchFromStart = (page: Page, needle: string) => page.addInitScript(RECORDER, needle)

/** What was recorded: no frame without the message once shown, and one node all along. */
const expectNeverRedrawn = async (page: Page) => {
  const shown = await page.evaluate(() => {
    const r = (
      window as unknown as {
        shown: { counts: number[]; gone: number; empty: number; nodes: Set<Element> }
      }
    ).shown
    return { counts: r.counts, gone: r.gone, empty: r.empty, nodes: r.nodes.size }
  })
  expect(shown.gone, `the message left the transcript: ${JSON.stringify(shown.counts)}`).toBe(0)
  expect(shown.empty, 'the empty state came back after the message showed').toBe(0)
  expect(shown.nodes, 'the message was drawn again (another node)').toBe(1)
  expect(shown.counts.filter((n) => n > 1)).toEqual([])
}

const answered = (page: Page, text: string) =>
  expect(page.locator('#chat').getByText(`You said: ${text}`)).toBeVisible()

for (const persist of ['tab', 'browser'] as const) {
  test(`session-persist="${persist}": a new chat's first message, the next one and a reload never take the person's message out or draw it again`, async ({
    page,
  }) => {
    await openRemote(page, `redraw-${persist}.html`, persist)
    const chat = page.locator('#chat')
    // A conversation already there, then "New chat".
    await send(chat, 'hello')
    await answered(page, 'hello')
    await page.evaluate(() =>
      (document.getElementById('chat') as never as { reset(): void }).reset(),
    )
    await expect(chat.getByText('You said: hello')).toHaveCount(0)

    // The new chat's first message: the session starts with it, its turn a while later.
    await watch(page, 'привет')
    await send(chat, 'привет')
    await answered(page, 'привет')
    await page.waitForTimeout(300)
    await expectNeverRedrawn(page)

    // The next message: a turn of the session that is there.
    await watch(page, 'and the next one')
    await send(chat, 'and the next one')
    await answered(page, 'and the next one')
    await page.waitForTimeout(300)
    await expectNeverRedrawn(page)

    // A reload: the session replayed - the message comes back once and stays.
    await watchFromStart(page, 'привет')
    await page.reload()
    await answered(page, 'привет')
    await page.waitForTimeout(500)
    await expectNeverRedrawn(page)
  })
}

// agent.dudko.dev's support chat as a visitor opens it: the page loaded on the session kept from
// before, "New chat", a message. The chat's controller re-rendered on the session the message
// started before the element handed it back, with the element's last `session` (none, since New
// chat): it took that for "no session" - a new controller, the EMPTY STATE - and a moment later
// for the new session - another controller, whose replay brought the message back seconds later.
for (const persist of ['tab', 'browser'] as const) {
  test(`session-persist="${persist}": opened on a kept session, New chat, a message - never the empty state, never drawn again`, async ({
    page,
  }) => {
    await openRemote(page, `kept-${persist}.html`, persist)
    const chat = page.locator('#chat')
    await send(chat, 'from an earlier visit')
    await answered(page, 'from an earlier visit')
    // A later page of the site: the chat opens on the kept session (its transcript replayed).
    await page.reload()
    await answered(page, 'from an earlier visit')
    await page.evaluate(() =>
      (document.getElementById('chat') as never as { reset(): void }).reset(),
    )
    await expect(chat.getByText('You said: from an earlier visit')).toHaveCount(0)

    await watch(page, 'a new question')
    await send(chat, 'a new question')
    await answered(page, 'a new question')
    await page.waitForTimeout(500)
    await expectNeverRedrawn(page)
  })
}

test('session-persist="browser": another tab following a new session shows the message once and keeps it', async ({
  page,
}) => {
  const other = await page.context().newPage()
  await openRemote(page, 'redraw-tabs.html', 'browser')
  await openRemote(other, 'redraw-tabs.html', 'browser')
  await watch(page, 'from tab A')
  await watch(other, 'from tab A')
  await send(page.locator('#chat'), 'from tab A')
  await answered(page, 'from tab A')
  await answered(other, 'from tab A')
  await page.waitForTimeout(300)
  await expectNeverRedrawn(page)
  await expectNeverRedrawn(other)
  await other.close()
})
