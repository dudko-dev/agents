import { expect, test } from '@playwright/test'
import { mockGemini } from '../../agent-web-react/e2e/gemini.ts'
import { answers, eventNames, events, openPage, send } from './helpers.ts'
import { startPageServer, type IPageServer } from './page-server.ts'

/**
 * The element's life on a page: mounted when it connects, unmounted when it leaves (the run
 * stopped, nothing left behind), mounted again when it comes back; two on a page are two chats;
 * a property change re-renders and only a new `config` builds a new agent.
 */

let site: IPageServer
test.beforeAll(async () => {
  site = await startPageServer()
})
test.afterAll(async () => {
  await site.close()
})

test('removed: the chat unmounted and its run stopped; added again: a new chat that works', async ({
  page,
}) => {
  let release: () => void = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  let calls = 0
  await mockGemini(page, (c) => {
    calls += 1
    // The first run's planner waits: the element is removed while it waits.
    if (calls === 1) return { ...answers('late')(c), waitFor: held }
    return answers('Back again.')(c)
  })
  await openPage(page, site, 'remove.html', { body: '<dd-agent-chat id="chat"></dd-agent-chat>' })
  const chat = page.locator('#chat')
  await expect.poll(() => eventNames(page)).toEqual(['dd-agent-ready'])
  await send(chat, 'a slow one')
  await expect.poll(() => eventNames(page)).toContain('dd-agent-run-start')

  // Removed mid-run: React's root unmounted, the run aborted (its end told to the element).
  const ended = await page.evaluate(async () => {
    const el = document.getElementById('chat')!
    const end = new Promise<unknown>((resolve) =>
      el.addEventListener('dd-agent-run-end', (e) => resolve((e as CustomEvent).detail), {
        once: true,
      }),
    )
    ;(window as unknown as { kept: Element }).kept = el
    el.remove()
    await new Promise((r) => setTimeout(r, 50))
    return {
      end: await end,
      children: el.children.length,
      html: el.innerHTML,
      shadow: el.shadowRoot?.innerHTML ?? '',
    }
  })
  expect(ended.end).toMatchObject({ stopped: true })
  expect(ended.children).toBe(0)
  expect(ended.html).toBe('')
  // Nothing of the chat left in its shadow root either.
  expect(ended.shadow).toBe('')
  release()

  // Back on the page: mounted again, a new agent (ready again), and it runs.
  await page.evaluate(() =>
    document.body.appendChild((window as unknown as { kept: Element }).kept),
  )
  await expect
    .poll(async () => (await eventNames(page)).filter((n) => n === 'dd-agent-ready').length)
    .toBe(2)
  await send(chat, 'and now?')
  await expect(chat.locator('.awr-msg--assistant .awr-md').last()).toHaveText('Back again.')
  await expect(chat.locator('.awr-chat')).toHaveCount(1)
})

test('moved within the page in one go: the same chat goes on (no new agent)', async ({ page }) => {
  await mockGemini(page, answers('Still here.'))
  await openPage(page, site, 'move.html', {
    body: '<div id="a"><dd-agent-chat id="chat"></dd-agent-chat></div><div id="b"></div>',
  })
  const chat = page.locator('#chat')
  await send(chat, 'remember me')
  await expect(chat.locator('.awr-msg--assistant .awr-md')).toHaveText('Still here.')
  await page.evaluate(() =>
    document.getElementById('b')!.appendChild(document.getElementById('chat')!),
  )
  await expect(page.locator('#b #chat .awr-msg--user')).toHaveText('remember me')
  await page.waitForTimeout(100)
  expect((await eventNames(page)).filter((n) => n === 'dd-agent-ready')).toHaveLength(1)
})

test('two elements: two chats, each with its own agent, language and events', async ({ page }) => {
  await mockGemini(
    page,
    answers((c) => (c.user.includes('first') ? 'Answer one.' : 'Ответ два.')),
  )
  await openPage(page, site, 'two.html', {
    body: `<dd-agent-chat id="one" chat-title="One"></dd-agent-chat>
      <dd-agent-chat id="two" chat-title="Two" lang="ru"></dd-agent-chat>`,
    configure: ['one', 'two'],
  })
  const one = page.locator('#one')
  const two = page.locator('#two')
  await expect(one.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
  await expect(two.getByRole('button', { name: 'Отправить' })).toBeVisible()

  await send(one, 'the first')
  await expect(one.locator('.awr-msg--assistant .awr-md')).toHaveText('Answer one.')
  await expect(two.locator('.awr-msg')).toHaveCount(0)
  await send(two, 'the second', 'Отправить')
  await expect(two.locator('.awr-msg--assistant .awr-md')).toHaveText('Ответ два.')
  await expect(one.locator('.awr-msg')).toHaveCount(2)

  const all = await events(page)
  expect(all.filter((e) => e.target === 'one').map((e) => e.name)).toEqual([
    'dd-agent-ready',
    'dd-agent-message',
    'dd-agent-run-start',
    'dd-agent-run-end',
  ])
  expect(all.filter((e) => e.target === 'two' && e.name === 'dd-agent-message')).toHaveLength(1)
  const agents = await page.evaluate(() => {
    const [a, b] = ['one', 'two'].map(
      (id) => (document.getElementById(id) as unknown as { agent: unknown }).agent,
    )
    return a !== undefined && b !== undefined && a !== b
  })
  expect(agents).toBe(true)

  // One removed: the other goes on.
  await page.evaluate(() => document.getElementById('one')!.remove())
  await send(two, 'ещё', 'Отправить')
  await expect(two.locator('.awr-msg--assistant .awr-md')).toHaveCount(2)
})

test('a property change re-renders; only a NEW config builds a new agent', async ({ page }) => {
  await mockGemini(page, answers('ok'))
  await openPage(page, site, 'props.html', { body: '<dd-agent-chat id="chat"></dd-agent-chat>' })
  const chat = page.locator('#chat')
  await expect.poll(() => eventNames(page)).toEqual(['dd-agent-ready'])
  const first = await page.evaluate(() => {
    const el = document.getElementById('chat') as unknown as Record<string, unknown>
    ;(window as unknown as { firstAgent: unknown }).firstAgent = el.agent
    el.theme = 'dark'
    el.chatTitle = 'Renamed'
    el.labels = { send: 'Go' }
    el.emptyState = 'Nothing yet - ask away.'
    el.options = { showUsage: false, renderContent: () => null, components: {} }
    el.config = el.config // the same object: nothing
    return true
  })
  expect(first).toBe(true)
  await expect(chat.locator('.awr-chat')).toHaveAttribute('data-awr-theme', 'dark')
  await expect(chat.locator('.awr-chat__title')).toHaveText('Renamed')
  await expect(chat.getByRole('button', { name: 'Go' })).toBeVisible()
  await expect(chat.locator('.awr-chat')).toContainText('Nothing yet - ask away.')
  await page.waitForTimeout(200)
  expect(
    await page.evaluate(
      () =>
        (document.getElementById('chat') as unknown as { agent: unknown }).agent ===
        (window as unknown as { firstAgent: unknown }).firstAgent,
    ),
  ).toBe(true)
  expect((await eventNames(page)).filter((n) => n === 'dd-agent-ready')).toHaveLength(1)

  // A new config object: a new agent.
  await page.evaluate(() => {
    const el = document.getElementById('chat') as unknown as { config: object }
    el.config = { ...el.config }
  })
  await expect
    .poll(async () => (await eventNames(page)).filter((n) => n === 'dd-agent-ready').length)
    .toBe(2)
  expect(
    await page.evaluate(
      () =>
        (document.getElementById('chat') as unknown as { agent: unknown }).agent !==
        (window as unknown as { firstAgent: unknown }).firstAgent,
    ),
  ).toBe(true)
})

test('defineAgentChat: another tag name; a defined tag is never redefined', async ({ page }) => {
  await mockGemini(page, answers('From my-chat.'))
  const warnings: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'warning') warnings.push(m.text())
  })
  await openPage(page, site, 'define.html', {
    body: '<my-chat id="mine"></my-chat><other-chat id="other"></other-chat>',
    configure: [],
    setup: `
      const mod = await import('/element/agent-web-element.js')
      customElements.define('other-chat', class extends HTMLElement {})
      window.defined = {
        mine: mod.defineAgentChat('my-chat') === customElements.get('my-chat'),
        again: mod.defineAgentChat('my-chat') === customElements.get('my-chat'),
        other: mod.defineAgentChat('other-chat') === customElements.get('other-chat'),
        base: customElements.get('dd-agent-chat') !== undefined,
      }
      configure(document.getElementById('mine'))`,
  })
  expect(await page.evaluate(() => (window as unknown as { defined: unknown }).defined)).toEqual({
    mine: true,
    again: true,
    other: true,
    base: true,
  })
  // The page's own <other-chat> is left as it was.
  await expect(page.locator('#other .awr-chat')).toHaveCount(0)
  expect(warnings.some((w) => w.includes('<other-chat> is already defined'))).toBe(true)
  // <my-chat> is the chat.
  await send(page.locator('#mine'), 'hi')
  await expect(page.locator('#mine .awr-msg--assistant .awr-md')).toHaveText('From my-chat.')
})
