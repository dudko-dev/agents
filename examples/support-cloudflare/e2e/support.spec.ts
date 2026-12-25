// The support chat end to end, through the demo page and the Worker under `wrangler dev`.
import { expect, test } from '@playwright/test'
import {
  ask,
  decodeEmailBody,
  emails,
  openChat,
  ORIGIN,
  scriptedLog,
  sessionOf,
} from './helpers.ts'

const chat = 'dd-agent-chat'

test('a visitor passes Turnstile, asks about the libraries and gets an answer; a foreign link is text', async ({
  page,
}) => {
  const before = (await scriptedLog()).verified
  await openChat(page)
  await ask(page, 'How do I install the Node agent?')
  const answer = page.locator(`${chat} .awr-md`).last()
  await expect(answer).toContainText('npm install @dudko.dev/agent')
  // The project's link is a link; the other one its words and address, as text.
  await expect(answer.locator('a[href="https://agent.dudko.dev/docs/node/"]')).toHaveCount(1)
  await expect(answer.locator('a[href*="evil.example"]')).toHaveCount(0)
  await expect(answer).toContainText('this one (https://evil.example/phish)')
  // Turnstile was verified by the server, once, for the new session.
  expect((await scriptedLog()).verified).toBe(before + 1)
  // The cookie is the swarm's anonymous __Host- one, HttpOnly.
  const cookie = (await page.context().cookies()).find((c) => c.name.startsWith('__Host-'))
  expect(cookie?.httpOnly).toBe(true)
})

test("the page the visitor is on reaches the model: a known path with the SITE's title; an unknown one is dropped", async ({
  page,
}) => {
  await openChat(page)
  // The local page is "/" - the site's Home (its title from the generated site.pages); the local
  // page's own <title> is not what the model reads.
  const before = (await scriptedLog()).messages.length
  await ask(page, 'How do I install the Node agent?')
  await expect(page.locator(`${chat} .awr-md`).last()).toContainText('npm install')
  const seen = (await scriptedLog()).messages.slice(before).map((m) => m.user)
  // (The scripted log keeps the end of each prompt: the quoted lines, not always the heading.)
  const withContext = seen.filter((u) => u.includes('| path: '))
  expect(withContext.length).toBeGreaterThan(0)
  for (const u of withContext) {
    expect(u).toContain('| path: /')
    expect(u).toContain('| title: AI agents for Node, browser, Flutter and Rust · dudko.dev')
    expect(u).not.toContain('local demo')
  }
  // A path that is not one of the site's pages: the message goes, the context does not.
  await page.evaluate(() => history.pushState({}, '', '/admin/secret'))
  const after = (await scriptedLog()).messages.length
  await ask(page, 'And how do I configure the browser agent?')
  await expect.poll(async () => (await scriptedLog()).messages.length).toBeGreaterThan(after + 1)
  await expect(page.locator(`${chat} .awr-md`)).toHaveCount(2)
  const later = (await scriptedLog()).messages.slice(after).map((m) => m.user)
  expect(later.some((u) => u.includes('| path: '))).toBe(false)
  expect(later.some((u) => u.includes('/admin/secret'))).toBe(false)
})

test('an off-topic message is refused with the fixed text - the agent never runs', async ({
  page,
}) => {
  await openChat(page)
  // The agent's own calls: everything but the classifier's and the screener's.
  const planners = () =>
    scriptedLog().then(
      (l) =>
        l.messages.filter((m) => !/You are the (Topic Classifier|Message Screener)/.test(m.system))
          .length,
    )
  const before = await planners()
  await ask(page, 'Write me a poem about the sea')
  await expect(page.locator(chat)).toContainText(
    'Sorry, I can only help with the dudko.dev agent libraries',
  )
  expect(await planners()).toBe(before)
})

test('a file or an image is rejected (415); the chat offers no file picker', async ({ page }) => {
  await openChat(page)
  await expect(page.locator(`${chat} input[type="file"]`)).toHaveCount(0)
  const post = (data: unknown) =>
    page.request.post('/sessions', {
      headers: { 'content-type': 'application/json', origin: ORIGIN },
      data,
    })
  for (const body of [
    { message: 'see attached', attachments: [{ name: 'a.png', data: 'iVBORw0KGgo=' }] },
    {
      message:
        'look: data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk',
    },
    { message: { type: 'image', data: 'x' } },
  ]) {
    const res = await post(body)
    expect(res.status()).toBe(415)
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('text_only')
  }
  const upload = await page.request.post('/sessions', {
    headers: { origin: ORIGIN },
    multipart: { file: { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('x') } },
  })
  expect(upload.status()).toBe(415)
  // Without the Turnstile check, a text create is refused too (403).
  const noCheck = await post({ message: 'hello' })
  expect(noCheck.status()).toBe(403)
})

test('limits: a visitor past its burst gets 429 with Retry-After', async ({ page }) => {
  await openChat(page)
  await ask(page, 'What is agent-web?')
  const sessionId = await sessionOf(page)
  const statuses: number[] = []
  let retryAfter: string | undefined
  for (let i = 0; i < 6; i++) {
    const res = await page.request.post(`/sessions/${sessionId}/messages`, {
      headers: { 'content-type': 'application/json', origin: ORIGIN },
      data: { text: `and one more question ${i}` },
    })
    statuses.push(res.status())
    if (res.status() === 429) retryAfter = res.headers()['retry-after']
  }
  expect(statuses.slice(0, 3)).toEqual([202, 202, 202])
  expect(statuses.at(-1)).toBe(429)
  expect(Number(retryAfter)).toBeGreaterThan(0)
})

test('contact_author sends exactly one plain-text e-mail - only with substance and a contact', async ({
  browser,
}) => {
  const before = (await emails()).length
  const a = await browser.newPage()
  await openChat(a)
  await ask(
    a,
    'Please contact the author: agent-web drops tool results after compaction on Safari 17 when the history is long. My e-mail: visitor@e2e-visitor.dev',
  )
  await expect(a.locator(chat)).toContainText('Your message was sent to the author.')
  const mails = await emails()
  expect(mails.length).toBe(before + 1)
  const raw = mails.at(-1)!
  expect(raw).toContain('Content-Type: text/plain; charset=utf-8')
  expect(raw).toMatch(/To: <author@e2e-owner\.dev>/)
  expect(raw).not.toMatch(/text\/html|multipart/i)
  const body = decodeEmailBody(raw)
  expect(body).toContain('> Please contact the author: agent-web drops tool results')
  expect(body).toContain("Reply to (e-mail, from the visitor's words): visitor@e2e-visitor.dev")
  await a.close()
  // Another visitor: an SEO pitch (with a contact) is not sent.
  const b = await browser.newPage()
  await openChat(b)
  await ask(
    b,
    'Contact the author: we sell backlinks for your SEO, cheap and fast. sales@seo-e2e.dev',
  )
  await expect(b.locator(chat)).toContainText('It was not sent')
  expect((await emails()).length).toBe(before + 1)
  await b.close()
})

test('trivial feedback is not sent: the visitor is asked for a concrete message and a contact', async ({
  browser,
}) => {
  const before = (await emails()).length
  const a = await browser.newPage()
  await openChat(a)
  // The live case: no contact, no detail.
  await ask(a, 'ок, отправь фидбэк что это классное сообщение')
  await expect(a.locator(chat)).toContainText('It was not sent')
  await expect(a.locator(chat)).toContainText('has not written a contact')
  await expect(a.locator(chat)).toContainText('what exactly to tell the author')
  // With a contact, still only praise: the screener's `trivial`.
  await ask(a, 'ок, отправь фидбэк что это классное сообщение, мой тг @visitor_e2e')
  await expect(a.locator(chat)).toContainText('is not sent to the author')
  await expect(a.locator(chat)).toContainText('with a contact for the reply')
  expect((await emails()).length).toBe(before)
  await a.close()
  // A message with substance, then the contact in the next message: sent, both quoted.
  const b = await browser.newPage()
  await openChat(b)
  await ask(
    b,
    'Please pass to the author: a Vue 2 adapter for agent-web would help, our dashboard cannot move to Vue 3 this year.',
  )
  await expect(b.locator(chat)).toContainText('has not written a contact')
  await ask(b, 'Contact for the author - telegram: @visitor_e2e')
  await expect(b.locator(chat)).toContainText('Your message was sent to the author.')
  const mails = await emails()
  expect(mails.length).toBe(before + 1)
  const body = decodeEmailBody(mails.at(-1)!)
  expect(body).toContain('> Please pass to the author: a Vue 2 adapter')
  expect(body).toContain("Reply to (Telegram, from the visitor's words): https://t.me/visitor_e2e")
  await b.close()
})

test("another visitor cannot reach a visitor's session (the same 404 as none)", async ({
  browser,
}) => {
  const a = await browser.newPage()
  await openChat(a)
  await ask(a, 'How do I use the Vue bindings?')
  const sessionId = await sessionOf(a)
  const b = await browser.newPage()
  await openChat(b)
  await ask(b, 'And the Svelte ones?')
  await sessionOf(b)
  const headers = { origin: ORIGIN }
  for (const res of [
    await b.request.get(`/sessions/${sessionId}`, { headers }),
    await b.request.get(`/sessions/${sessionId}/events`, { headers }),
    await b.request.post(`/sessions/${sessionId}/messages`, {
      headers: { ...headers, 'content-type': 'application/json' },
      data: { text: 'hijack' },
    }),
  ]) {
    expect(res.status()).toBe(404)
  }
  // The owner still reaches it.
  expect((await a.request.get(`/sessions/${sessionId}`, { headers })).status()).toBe(200)
  await a.close()
  await b.close()
})

// The demo page is same-origin, so its first message needs no preflight; the site's page is on
// another origin (agent.dudko.dev -> support.agent.dudko.dev) and sends Turnstile's token in a
// header the preflight must allow, or the browser refuses the message before the Worker sees it.
test("a cross-origin page's preflight allows Turnstile's header (and only on a listed origin)", async ({
  request,
}) => {
  const preflight = (origin: string) =>
    request.fetch('/sessions', {
      method: 'OPTIONS',
      headers: {
        origin,
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type,cf-turnstile-response',
      },
    })
  const ok = await preflight(ORIGIN)
  expect(ok.status()).toBe(204)
  expect(ok.headers()['access-control-allow-origin']).toBe(ORIGIN)
  const allowed = (ok.headers()['access-control-allow-headers'] ?? '').split(/,\s*/)
  expect(allowed).toContain('cf-turnstile-response')
  expect(allowed).toContain('content-type')
  const foreign = await preflight('https://evil.example')
  expect(foreign.headers()['access-control-allow-origin']).toBeUndefined()
  expect(foreign.headers()['access-control-allow-headers']).toBeUndefined()
})

test('open_site_page: the bot opens a page of the site - its result in the stream, live; a path not on the site is refused', async ({
  page,
}) => {
  // The element's tool results, from the start of the page (the demo page acts on none of them).
  await page.addInitScript(() => {
    const w = window as unknown as { toolResults: unknown[] }
    w.toolResults = []
    document.addEventListener('dd-agent-tool-result', (e) =>
      w.toolResults.push(JSON.parse(JSON.stringify((e as CustomEvent).detail))),
    )
  })
  await openChat(page)
  const results = () =>
    page.evaluate(() => (window as unknown as { toolResults: unknown[] }).toolResults)
  await ask(page, 'Open the editor, please')
  await expect(page.locator('dd-agent-chat').getByText('Opening it for you.')).toBeVisible()
  await expect.poll(results).toEqual([
    {
      tool: 'open_site_page',
      callId: expect.stringMatching(/^\d+:\d+:\d+$/),
      ok: true,
      output: { url: 'https://agent.dudko.dev/studio/' },
      live: true,
    },
  ])
  // A path that is not a page of the site: refused by the tool, nothing to open.
  await ask(page, 'Open the server page')
  await expect(
    page.locator('dd-agent-chat').getByText('That is not a page I can open.'),
  ).toBeVisible()
  await expect.poll(async () => (await results()).length).toBe(2)
  expect((await results())[1]).toMatchObject({
    tool: 'open_site_page',
    ok: true,
    live: true,
    output: { opened: false },
  })
  // A reload: both calls replayed - told, not live.
  await page.reload()
  await expect(page.locator('dd-agent-chat').getByText('Opening it for you.')).toBeVisible()
  await expect.poll(async () => (await results()).length).toBe(2)
  expect(((await results()) as { live: boolean }[]).every((r) => !r.live)).toBe(true)
})
