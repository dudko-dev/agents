import { expect, test } from './test.ts'
import { mockGemini, plan, type GeminiCall } from '../../agent-web-react/e2e/gemini.ts'
import { answers, eventNames, events, lightDom, openPage, send } from './helpers.ts'
import { startPageServer, type IPageServer } from './page-server.ts'

/**
 * `<dd-agent-chat>` on a plain HTML page: no bundler, no React on the page - an import map, the
 * element's browser build and the core's. The model is Gemini through the real `@ai-sdk/google`,
 * only its HTTP answers scripted (the React package's `e2e/gemini.ts`).
 */

let site: IPageServer
test.beforeAll(async () => {
  site = await startPageServer()
})
test.afterAll(async () => {
  await site.close()
})

const MARKDOWN =
  'Here is **bold**, `code` and a list:\n\n- one\n- two\n\n| a | b |\n| - | - |\n| 1 | 2 |'

test('a run streams a Markdown answer, and the events tell it', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await mockGemini(page, answers(MARKDOWN))
  await openPage(page, site, 'run.html', {
    body: '<dd-agent-chat id="chat" title="Help desk"></dd-agent-chat>',
  })
  const chat = page.locator('#chat')
  await expect(chat.locator('.awr-chat__title')).toHaveText('Help desk')
  await expect.poll(() => eventNames(page)).toEqual(['dd-agent-ready'])

  await send(chat, 'hello there')
  const answer = chat.locator('.awr-msg--assistant .awr-md')
  // Markdown, drawn as elements (not as the raw text).
  await expect(answer.locator('strong')).toHaveText('bold')
  await expect(answer.locator('code')).toHaveText('code')
  await expect(answer.locator('li')).toHaveText(['one', 'two'])
  await expect(answer.locator('table td')).toHaveText(['1', '2'])
  await expect(answer).not.toContainText('**')

  await expect
    .poll(() => eventNames(page))
    .toEqual(['dd-agent-ready', 'dd-agent-message', 'dd-agent-run-start', 'dd-agent-run-end'])
  const all = await events(page)
  for (const e of all) {
    expect(e.target).toBe('chat')
    expect(e.bubbles).toBe(true)
    expect(e.composed).toBe(true)
  }
  expect(all[1].detail).toEqual({ text: 'hello there', attachments: [], steering: false })
  expect(all[2].detail.goal).toBe('hello there')
  expect(typeof all[2].detail.runId).toBe('string')
  expect(all[3].detail).toEqual({
    result: { final: MARKDOWN, stopped: false, goal: 'hello there' },
    stopped: false,
  })
  // The page has no React of its own: the element brought it.
  expect(await page.evaluate(() => 'React' in window)).toBe(false)
  expect(errors).toEqual([])
})

test('every core event goes out as dd-agent-event; el.run() resolves with the result', async ({
  page,
}) => {
  await mockGemini(page, answers('Forty-two.'))
  await openPage(page, site, 'api.html', { body: '<dd-agent-chat id="chat"></dd-agent-chat>' })
  await expect.poll(() => eventNames(page)).toEqual(['dd-agent-ready'])
  const out = await page.evaluate(async () => {
    const el = document.getElementById('chat') as HTMLElement & {
      run: (goal: string) => Promise<{ final: string } | undefined>
      status: string
      agent: unknown
    }
    const types: string[] = []
    el.addEventListener('dd-agent-event', (e) =>
      types.push((e as CustomEvent<{ event: { type: string } }>).detail.event.type),
    )
    const statusBefore = el.status
    const result = await el.run('What is the answer?')
    return { final: result?.final, types, statusBefore, hasAgent: Boolean(el.agent) }
  })
  expect(out.final).toBe('Forty-two.')
  expect(out.statusBefore).toBe('ready')
  expect(out.hasAgent).toBe(true)
  expect(out.types[0]).toBe('run.start')
  expect(out.types).toContain('final')
  // The run shows in the transcript as the person's message would.
  await expect(page.locator('#chat .awr-msg--user')).toContainText('What is the answer?')
  await expect(page.locator('#chat .awr-msg--assistant .awr-md')).toHaveText('Forty-two.')
})

test('a failing model: the error event and the run-end say so', async ({ page }) => {
  await mockGemini(page, () => ({ error: { status: 400, message: 'API key not valid' } }))
  await openPage(page, site, 'error.html', { body: '<dd-agent-chat id="chat"></dd-agent-chat>' })
  await expect.poll(() => eventNames(page)).toEqual(['dd-agent-ready'])
  await send(page.locator('#chat'), 'hi')
  await expect.poll(() => eventNames(page)).toContain('dd-agent-run-end')
  const all = await events(page)
  const error = all.find((e) => e.name === 'dd-agent-error')
  expect(error?.detail.error).toContain('API key not valid')
  expect(typeof error?.detail.phase).toBe('string')
  // The chat says it too.
  await expect(page.locator('#chat .awr-chat')).toContainText('API key not valid')
})

test('a config the agent cannot be built from: an error of phase "build"', async ({ page }) => {
  await openPage(page, site, 'build-error.html', {
    body: '<dd-agent-chat id="chat"></dd-agent-chat>',
    setup: `window.extraConfig = { chat: { model: { providerType: 'no-such-provider', model: 'x' } } }`,
  })
  await expect.poll(() => eventNames(page)).toContain('dd-agent-error')
  const error = (await events(page)).find((e) => e.name === 'dd-agent-error')
  expect(error?.detail.phase).toBe('build')
  expect(await eventNames(page)).not.toContain('dd-agent-ready')
})

/** The executor writes `/report.html` with the core's file tools, then answers. */
const writesReport = (html: string) => (c: GeminiCall) => {
  if (c.stage === 'planner') return plan('Write the report')
  if (c.stage === 'executor')
    return c.functionResponses.length === 0
      ? { call: { name: 'fs_write', args: { path: '/report.html', content: html } } }
      : { text: 'Written.' }
  return { text: 'The report is in `/report.html`.' }
}

const HOSTILE_HTML =
  '<h1 id="h">Report</h1><script>try { parent.document.body.dataset.pwned = "1" } catch (e) {}' +
  'try { top.hostSecret = localStorage.getItem("secret") } catch (e) {}</script>'

test('consent: the approval event, the prompt, and the HTML preview still sandboxed', async ({
  page,
}) => {
  await mockGemini(page, writesReport(HOSTILE_HTML))
  await openPage(page, site, 'consent.html', {
    body: '<dd-agent-chat id="chat"></dd-agent-chat>',
    setup: `
      localStorage.setItem('secret', 'HOST-SECRET')
      const { createFileTools, VirtualFileSystem } = await import('@dudko.dev/agent-web')
      const files = new VirtualFileSystem({ memory: true })
      document.getElementById('chat').files = files
      window.extraConfig = { chat: { tools: createFileTools(files), toolApproval: { mode: 'ask-writes' } } }`,
  })
  const chat = page.locator('#chat')
  await send(chat, 'Write me a report')
  // The prompt is the chat's own; the page hears it.
  await expect(chat.getByRole('button', { name: 'Allow once' })).toBeVisible()
  await expect.poll(() => eventNames(page)).toContain('dd-agent-approval-requested')
  const asked = (await events(page)).find((e) => e.name === 'dd-agent-approval-requested')
  expect(asked?.detail).toMatchObject({ name: 'fs_write', readOnly: false })
  expect((asked?.detail.input as { path: string }).path).toBe('/report.html')
  await chat.getByRole('button', { name: 'Allow once' }).click()

  const answer = chat.locator('.awr-msg--assistant').last()
  // Two buttons open the file: the answer's link to it (a dialog over the chat) and its chip under
  // the answer (the preview in the message, checked here). The link is a button only once the file
  // is found, so wait for it: `.first()` would then be the link, and the preview would not be in
  // the message.
  await expect(
    answer.locator('.awr-md').getByRole('button', { name: 'Open report.html' }),
  ).toBeVisible()
  await answer.locator('.awr-filechips').getByRole('button', { name: 'Open report.html' }).click()
  // The package's sandboxed frame, as in the React chat: no allow-same-origin, no src.
  const outer = answer.locator('iframe.awr-frame__iframe')
  await expect(outer).toHaveAttribute('sandbox', '')
  await expect(outer).not.toHaveAttribute('src', /.*/)
  const doc = page.frameLocator('#chat iframe.awr-frame__iframe').frameLocator('iframe')
  await expect(doc.locator('#h')).toHaveText('Report')
  const sandboxes = await page.$$eval('#chat iframe', (frames) =>
    frames.map((f) => f.getAttribute('sandbox')),
  )
  for (const s of sandboxes) expect(s ?? '').not.toContain('allow-same-origin')
  expect(await page.evaluate(() => document.body.dataset.pwned)).toBeUndefined()
  expect(await page.evaluate(() => (window as unknown as { hostSecret?: string }).hostSecret)).toBe(
    undefined,
  )
})

test('lang="ru": the chat in Russian; a label of the page’s own over it', async ({ page }) => {
  await mockGemini(page, answers('Привет!'))
  await openPage(page, site, 'ru.html', {
    body: '<dd-agent-chat id="chat" lang="ru"></dd-agent-chat>',
    setup: `document.getElementById('chat').labels = { newChat: 'Новая беседа' }`,
  })
  const chat = page.locator('#chat')
  await expect(chat.getByRole('button', { name: 'Отправить' })).toBeVisible()
  await expect(chat.getByRole('textbox')).toHaveAttribute('placeholder', /Сообщение ассистенту/)
  // No English while the language loads: the first frame drawn is already Russian.
  await expect(chat.getByRole('button', { name: 'Send', exact: true })).toHaveCount(0)
  await expect(chat.getByRole('button', { name: 'Новая беседа' })).toBeVisible()
  await send(chat, 'привет', 'Отправить')
  await expect(chat.locator('.awr-msg--assistant .awr-md')).toHaveText('Привет!')

  // Another language at run time; then English (no attribute).
  await page.evaluate(() => document.getElementById('chat')!.setAttribute('lang', 'de'))
  await expect(chat.getByRole('button', { name: 'Senden' })).toBeVisible()
  await page.evaluate(() => document.getElementById('chat')!.removeAttribute('lang'))
  await expect(chat.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
  // English named outright, after another language: drawn in English (not left waiting).
  await page.evaluate(() => document.getElementById('chat')!.setAttribute('lang', 'de'))
  await expect(chat.getByRole('button', { name: 'Senden' })).toBeVisible()
  await page.evaluate(() => document.getElementById('chat')!.setAttribute('lang', 'en-GB'))
  await expect(chat.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
})

test('a language set on a drawn chat keeps the chat: the conversation and the agent stay', async ({
  page,
}) => {
  await mockGemini(page, answers('Hello!'))
  await openPage(page, site, 'lang-live.html', {
    body: '<dd-agent-chat id="chat"></dd-agent-chat>',
    setup: `window.__ready = 0
      document.getElementById('chat').addEventListener('dd-agent-ready', () => (window.__ready += 1))`,
  })
  const chat = page.locator('#chat')
  await send(chat, 'hi')
  await expect(chat.locator('.awr-msg--assistant .awr-md')).toHaveText('Hello!')
  const ready = await page.evaluate(() => (window as unknown as { __ready: number }).__ready)
  // English to German: the words change, the transcript stays, no new agent is built.
  await page.evaluate(() => document.getElementById('chat')!.setAttribute('lang', 'de'))
  await expect(chat.getByRole('button', { name: 'Senden' })).toBeVisible()
  await expect(chat.locator('.awr-msg--assistant .awr-md')).toHaveText('Hello!')
  await expect(chat.locator('.awr-msg--user')).toContainText('hi')
  // German to Russian, then back to English: the same.
  await page.evaluate(() => document.getElementById('chat')!.setAttribute('lang', 'ru'))
  await expect(chat.getByRole('button', { name: 'Отправить' })).toBeVisible()
  await page.evaluate(() => document.getElementById('chat')!.removeAttribute('lang'))
  await expect(chat.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
  await expect(chat.locator('.awr-msg--assistant .awr-md')).toHaveText('Hello!')
  expect(await page.evaluate(() => (window as unknown as { __ready: number }).__ready)).toBe(ready)
})

test('lang="en" from the start: the chat is drawn (English needs nothing loaded)', async ({
  page,
}) => {
  await mockGemini(page, answers('Hello!'))
  await openPage(page, site, 'en.html', {
    body: '<dd-agent-chat id="chat" lang="en"></dd-agent-chat>',
  })
  const chat = page.locator('#chat')
  await expect(chat.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
  await send(chat, 'hi')
  await expect(chat.locator('.awr-msg--assistant .awr-md')).toHaveText('Hello!')
})

test('attributes: theme, placeholder, chat-title, markdown="off"', async ({ page }) => {
  await mockGemini(page, answers('**not bold**'))
  await openPage(page, site, 'attrs.html', {
    body: `<dd-agent-chat id="chat" theme="dark" placeholder="Ask about orders" chat-title="Orders"
      markdown="off"></dd-agent-chat>`,
  })
  const chat = page.locator('#chat')
  await expect(chat.locator('.awr-chat')).toHaveAttribute('data-awr-theme', 'dark')
  await expect(chat.getByRole('textbox')).toHaveAttribute('placeholder', 'Ask about orders')
  await expect(chat.locator('.awr-chat__title')).toHaveText('Orders')
  await send(chat, 'hi')
  // Markdown off: the text as it is.
  await expect(chat.locator('.awr-msg--assistant .awr-msg__bubble')).toHaveText('**not bold**')
  await expect(chat.locator('.awr-msg--assistant strong')).toHaveCount(0)

  await page.evaluate(() => {
    const el = document.getElementById('chat')!
    el.setAttribute('theme', 'light')
    el.setAttribute('placeholder', 'Something else')
  })
  await expect(chat.locator('.awr-chat')).toHaveAttribute('data-awr-theme', 'light')
  await expect(chat.getByRole('textbox')).toHaveAttribute('placeholder', 'Something else')
  // A theme the chat does not know is no theme: 'auto'.
  await page.evaluate(() => document.getElementById('chat')!.setAttribute('theme', 'neon'))
  await expect(chat.locator('.awr-chat')).not.toHaveAttribute('data-awr-theme', /.*/)
})

test('motion: the attribute and the property reach the chat; none makes every duration 0', async ({
  page,
}) => {
  await mockGemini(page, answers('Hi'))
  await openPage(page, site, 'motion.html', {
    body: `<dd-agent-chat id="chat" motion="none"></dd-agent-chat>`,
  })
  const chat = page.locator('#chat')
  const root = chat.locator('.awr-chat')
  await expect(root).toHaveAttribute('data-awr-motion', 'none')
  const base = () =>
    root.evaluate((n) => getComputedStyle(n).getPropertyValue('--awr-motion-duration-base').trim())
  expect(parseFloat(await base())).toBe(0)
  // The default: soft motion, the attribute absent.
  await page.evaluate(() => document.getElementById('chat')!.removeAttribute('motion'))
  await expect(root).not.toHaveAttribute('data-awr-motion', /.*/)
  expect(parseFloat(await base())).toBeGreaterThan(0)
  // The property wins over the attribute; an unknown name is 'auto'.
  await page.evaluate(() => {
    const el = document.getElementById('chat') as HTMLElement & { motion?: string }
    el.setAttribute('data-awr-motion', 'none')
    el.motion = 'reduced'
  })
  await expect(root).toHaveAttribute('data-awr-motion', 'reduced')
  await page.evaluate(() => {
    const el = document.getElementById('chat') as HTMLElement & { motion?: string }
    el.motion = 'wobbly'
    el.setAttribute('data-awr-motion', 'wobbly')
  })
  await expect(root).not.toHaveAttribute('data-awr-motion', /.*/)
})

test('slots, emptyState and a tool card from the page: nodes as they are, strings as text', async ({
  page,
}) => {
  await mockGemini(page, (c) => {
    if (c.stage === 'planner') return plan('Look it up')
    if (c.stage === 'executor')
      return c.functionResponses.length === 0
        ? { call: { name: 'fs_list', args: {} } }
        : { text: 'Listed.' }
    return { text: 'Nothing there.' }
  })
  await openPage(page, site, 'slots.html', {
    head: '<style>#help { cursor: pointer; }</style>',
    body: `<dd-agent-chat id="chat">
      <div slot="empty" id="empty"><p class="hello">Ask me about your <b>orders</b>.</p></div>
      <button slot="header-end" id="help" type="button">Help</button>
      <span slot="nonsense">ignored</span>
    </dd-agent-chat>`,
    setup: `
      const { createFileTools, VirtualFileSystem } = await import('@dudko.dev/agent-web')
      const files = new VirtualFileSystem({ memory: true })
      const el = document.getElementById('chat')
      el.renderToolCard = (call) => call.name === 'fs_list' ? '<img src=x onerror="window.pwned=1">' : null
      window.extraConfig = { chat: { tools: createFileTools(files) } }`,
  })
  const chat = page.locator('#chat')
  // The slotted nodes in the chat (the page's own nodes, the same objects): in a shadow root shown
  // by a real <slot> and still the element's children, in the light DOM moved into the chat.
  await expect(chat.locator('#empty .hello')).toHaveText('Ask me about your orders.')
  await expect(chat.locator('#help')).toBeVisible()
  const placed = await page.evaluate(() =>
    ['empty', 'help'].map((id) => {
      const el = document.getElementById(id)!
      const at = el.assignedSlot ?? el
      return {
        inChat: at.closest('.awr-chat') !== null,
        inHeader: at.closest('.awr-chat__header') !== null,
        child: el.parentElement?.id === 'chat',
        slot: el.assignedSlot?.getAttribute('name') ?? null,
      }
    }),
  )
  expect(placed[0].inChat).toBe(true)
  expect(placed[1].inHeader).toBe(true)
  for (const p of placed) expect(p.child).toBe(!lightDom())
  expect(placed.map((p) => p.slot)).toEqual(lightDom() ? [null, null] : ['empty', 'header-end'])
  // The page's CSS styles its own slotted nodes, in both.
  expect(await page.evaluate(() => getComputedStyle(document.getElementById('help')!).cursor)).toBe(
    'pointer',
  )
  await send(chat, 'list my files')
  await expect(chat.locator('.awr-msg--assistant .awr-md')).toHaveText('Nothing there.')
  // The tool card: a string is text, never markup.
  await expect(chat.locator('.awr-msg--assistant')).toContainText(
    '<img src=x onerror="window.pwned=1">',
  )
  await expect(chat.locator('.awr-msg--assistant img')).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { pwned?: number }).pwned)).toBeUndefined()
})

test('where the chat is: an open shadow root by default; light-dom keeps one element out', async ({
  page,
}) => {
  await mockGemini(page, answers('ok'))
  // `#plain` as the project has it; `#light` always with the attribute.
  await openPage(page, site, 'where.html', {
    body: `<dd-agent-chat id="plain"></dd-agent-chat>
      <dd-agent-chat id="light" light-dom></dd-agent-chat>`,
    configure: ['plain', 'light'],
  })
  await expect(
    page.locator('#plain').getByRole('button', { name: 'Send', exact: true }),
  ).toBeVisible()
  await expect(
    page.locator('#light').getByRole('button', { name: 'Send', exact: true }),
  ).toBeVisible()
  const where = await page.evaluate(() =>
    ['plain', 'light'].map((id) => {
      const el = document.getElementById(id)!
      return {
        shadow: el.shadowRoot !== null,
        // From the document, the chat's parts are in the element only in the light DOM.
        inDocument: document.querySelector(`#${id} .awr-chat`) !== null,
        inShadow: el.shadowRoot?.querySelector('.awr-chat') != null,
        mode: (el as unknown as { shadowMode: boolean }).shadowMode,
      }
    }),
  )
  expect(where[0]).toEqual({
    shadow: !lightDom(),
    inDocument: lightDom(),
    inShadow: !lightDom(),
    mode: !lightDom(),
  })
  expect(where[1]).toEqual({ shadow: false, inDocument: true, inShadow: false, mode: false })
  // The attribute is read once: taken off later, the element stays where it is.
  await page.evaluate(() => document.getElementById('light')!.removeAttribute('light-dom'))
  expect(await page.evaluate(() => document.getElementById('light')!.shadowRoot)).toBeNull()
  // A page's token on the element reaches a chat in a shadow root (the element's own rule).
  await page.addStyleTag({ content: '#plain { --awr-accent: rgb(1, 2, 3); }' })
  await page.locator('#plain').getByRole('textbox').first().fill('hi')
  if (!lightDom())
    await expect(
      page.locator('#plain').getByRole('button', { name: 'Send', exact: true }),
    ).toHaveCSS('background-color', 'rgb(1, 2, 3)')
})
