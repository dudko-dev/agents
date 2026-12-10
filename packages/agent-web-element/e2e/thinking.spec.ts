import { expect, test, type Page } from './test.ts'
import { mockGemini } from '../../agent-web-react/e2e/gemini.ts'
import {
  createScriptedGateway,
  type ScriptedGateway,
} from '../../agent-web-ui/tests/helpers/scripted-gateway.ts'
import { answers, events, openPage, send } from './helpers.ts'
import { startPageServer, type IPageServer } from './page-server.ts'

/**
 * The thinking level for the next run: the `thinking` / `thinking-levels` attributes, the chip the
 * page turns on (`options.showThinking`), the person's pick told as `dd-agent-thinking-change`,
 * and what each request carries - a local agent's model call (Gemini's `thinkingConfig`), and an
 * agent on a server's message (`thinking`).
 */

let site: IPageServer
let gw: ScriptedGateway
test.beforeAll(async () => {
  site = await startPageServer()
})
test.beforeEach(() => {
  gw = createScriptedGateway({ script: true })
  site.api('/agent', gw.handle)
})
test.afterAll(async () => {
  await site.close()
})

const chip = (page: Page) => page.locator('#chat').locator('.awr-popwrap--model .awr-tchip--btn')
const pick = async (page: Page, name: string) => {
  await chip(page).click()
  await page.locator('#chat').getByRole('menuitemradio', { name, exact: true }).click()
}
const thinkingEvents = async (page: Page) =>
  (await events(page)).filter((e) => e.name === 'dd-agent-thinking-change').map((e) => e.detail)

test('no chip unless the page turns it on; the attribute alone sets the level', async ({
  page,
}) => {
  const calls = await mockGemini(page, answers('Done.'))
  await openPage(page, site, 'thinking-off.html', {
    body: '<dd-agent-chat id="chat" thinking="high"></dd-agent-chat>',
  })
  await expect(page.locator('#chat').getByRole('textbox')).toBeVisible()
  await expect(chip(page)).toHaveCount(0)
  await send(page.locator('#chat'), 'think')
  await expect(page.locator('#chat').getByText('Done.')).toBeVisible()
  expect(calls.length).toBeGreaterThan(0)
  expect(calls.every((c) => c.thinkingLevel === 'high')).toBe(true)
})

test('local: the chip switches the level, the next model call carries it, the page is told', async ({
  page,
}) => {
  const calls = await mockGemini(page, answers('Done.'))
  await openPage(page, site, 'thinking-local.html', {
    body: '<dd-agent-chat id="chat" thinking-levels="auto off high"></dd-agent-chat>',
    setup: `document.getElementById('chat').options = { showThinking: true }`,
  })
  const chat = page.locator('#chat')
  // 'auto' (the default) reads as the labels' "Default": nothing is asked of the model.
  await expect(chip(page)).toContainText('Default')
  await send(chat, 'one')
  await expect(chat.getByText('Done.')).toHaveCount(1)
  expect(calls.every((c) => c.thinkingLevel === undefined)).toBe(true)
  // Only the offered levels are in the menu.
  await chip(page).click()
  await expect(chat.getByRole('menuitemradio')).toHaveText(['Default', 'No thinking', 'High'])
  await page.keyboard.press('Escape')

  await pick(page, 'High')
  await expect(chip(page)).toContainText('High')
  expect(await thinkingEvents(page)).toEqual([{ thinking: 'high' }])
  expect(
    await page.evaluate(
      () => (document.getElementById('chat') as never as { thinking: string }).thinking,
    ),
  ).toBe('high')
  const before = calls.length
  await send(chat, 'two')
  await expect(chat.getByText('Done.')).toHaveCount(2)
  expect(calls.slice(before).length).toBeGreaterThan(0)
  expect(calls.slice(before).every((c) => c.thinkingLevel === 'high')).toBe(true)

  // The page's own change: taken, not told back to it.
  await page.evaluate(() => {
    ;(document.getElementById('chat') as never as { thinking: string }).thinking = 'auto'
  })
  await expect(chip(page)).toContainText('Default')
  expect(await thinkingEvents(page)).toEqual([{ thinking: 'high' }])
})

test('backend: each message carries the level picked; off is the core’s none, auto sends none', async ({
  page,
}) => {
  await openPage(page, site, 'thinking-remote.html', {
    body: '<dd-agent-chat id="chat" thinking="high"></dd-agent-chat>',
    configure: [],
    setup: `const el = document.getElementById('chat')
  el.options = { showThinking: true }
  el.backend = '/agent'`,
  })
  const chat = page.locator('#chat')
  await expect(chip(page)).toContainText('High')
  await send(chat, 'hello')
  await expect(chat.getByText('You said: hello')).toBeVisible()
  const posts = () =>
    gw.requests
      .filter((r) => r.method === 'POST' && /^\/sessions(\/[^/]+\/messages)?$/.test(r.path))
      .map((r) => r.body as Record<string, unknown>)
  expect(posts()[0]).toMatchObject({ message: 'hello', thinking: 'high' })

  await pick(page, 'No thinking')
  expect(await thinkingEvents(page)).toEqual([{ thinking: 'off' }])
  await send(chat, 'again')
  await expect(chat.getByText('You said: again')).toBeVisible()
  expect(posts()[1]).toMatchObject({ text: 'again', thinking: 'none' })

  await pick(page, 'Default')
  await send(chat, 'third')
  await expect(chat.getByText('You said: third')).toBeVisible()
  expect(posts()[2]).toMatchObject({ text: 'third' })
  expect(posts()[2]).not.toHaveProperty('thinking')
})

// A live chat offered other levels (a model or a provider changed): nothing remounted, the draft
// stays, a level no longer offered becomes 'auto', nothing is sent.
for (const how of ['property', 'attribute'] as const)
  for (const where of ['local', 'backend'] as const)
    test(`${where}: new thinking levels on a live chat (${how}) - the draft stays, the chip offers the new ones`, async ({
      page,
    }) => {
      if (where === 'local') await mockGemini(page, answers('Done.'))
      await openPage(page, site, `thinking-live-${where}-${how}.html`, {
        body: '<dd-agent-chat id="chat" thinking="high" thinking-levels="auto off high"></dd-agent-chat>',
        ...(where === 'backend' ? { configure: [] } : {}),
        setup: `const el = document.getElementById('chat')
  el.options = { showThinking: true }${where === 'backend' ? "\n  el.backend = '/agent'" : ''}`,
      })
      const chat = page.locator('#chat')
      const box = chat.getByRole('textbox')
      await expect(chip(page)).toContainText('High')
      await box.fill('a draft not sent yet')
      // The node the person types in: the same one after the change (no remount).
      await box.evaluate((node) => {
        ;(window as never as { box: unknown }).box = node
      })
      await page.evaluate((how) => {
        const el = document.getElementById('chat') as never as HTMLElement & {
          thinkingLevels: string[]
        }
        if (how === 'property') el.thinkingLevels = ['auto', 'low', 'medium']
        else el.setAttribute('thinking-levels', 'auto low medium')
      }, how)
      await expect(chip(page)).toContainText('Default')
      await expect(box).toHaveValue('a draft not sent yet')
      expect(await box.evaluate((node) => (window as never as { box: unknown }).box === node)).toBe(
        true,
      )
      expect(
        await page.evaluate(
          () =>
            (document.getElementById('chat') as never as { thinkingLevels: string[] })
              .thinkingLevels,
        ),
      ).toEqual(['auto', 'low', 'medium'])
      await chip(page).click()
      await expect(chat.getByRole('menuitemradio')).toHaveText(['Default', 'Low', 'Medium'])
      await page.keyboard.press('Escape')
      await expect(box).toHaveValue('a draft not sent yet')
      expect(await thinkingEvents(page)).toEqual([])
      if (where === 'backend') expect(gw.requests.filter((r) => r.method === 'POST')).toEqual([])
    })
