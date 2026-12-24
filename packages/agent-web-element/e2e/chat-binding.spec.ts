import { expect, test } from './test.ts'
import { mockGemini } from '../../agent-web-react/e2e/gemini.ts'
import { answers, openPage, send } from './helpers.ts'
import { startPageServer, type IPageServer } from './page-server.ts'

/**
 * Saved chats bound to the page: the `chat` attribute / property names the chat to show, and
 * `dd-agent-chat-change` tells the page which saved chat is shown and why. The element never
 * changes the address; the page here binds it to `#chat=<id>` itself (the README's recipe), so a
 * reload and Back / Forward come back to the same chat. Every test runs in the shadow and the
 * light project.
 */

let site: IPageServer
test.beforeAll(async () => {
  site = await startPageServer()
})
test.afterAll(async () => {
  await site.close()
})

type Change = { chatId: string | undefined; cause: string }

/** The README's recipe: the page keeps the open chat in `#chat=<id>`. */
const BINDING = `
  const { chatIdOfFragment, chatFragment } = await import('/element/agent-web-element.js')
  const el = document.getElementById('chat')
  window.changes = []
  el.chat = chatIdOfFragment(location.hash)
  el.addEventListener('dd-agent-chat-change', (e) => {
    window.changes.push({ chatId: e.detail.chatId, cause: e.detail.cause })
    const url = location.pathname + location.search + chatFragment(e.detail.chatId)
    if (e.detail.cause === 'pick' || e.detail.cause === 'new') history.pushState(null, '', url)
    else history.replaceState(null, '', url)
  })
  const follow = () => { el.chat = chatIdOfFragment(location.hash) }
  addEventListener('popstate', follow)
  addEventListener('hashchange', follow)
`

const changes = (page: import('@playwright/test').Page) =>
  page.evaluate(() => (window as unknown as { changes: Change[] }).changes)

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

test('a page binding to #chat= round-trips a save, a reload, a new chat, a pick and Back', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mockGemini(page, answers('Noted.'))
  const body = '<dd-agent-chat id="chat" style="height: 800px"></dd-agent-chat>'
  await openPage(page, site, 'bound.html', { body, setup: BINDING })
  const chat = page.locator('#chat')
  const list = chat.locator('.awr-history')

  // A first message: the new chat's first save gives it its place - and the page its address.
  await send(chat, 'first topic')
  await expect(chat.locator('.awr-msg--assistant')).toContainText('Noted.')
  await expect.poll(() => changes(page)).toEqual([expect.objectContaining({ cause: 'saved' })])
  const [{ chatId: first }] = await changes(page)
  expect(first).toMatch(UUID)
  await expect.poll(() => page.evaluate(() => location.hash)).toBe(`#chat=${first}`)
  expect(await chat.evaluate((el) => (el as unknown as { chat?: string }).chat)).toBe(first)

  // A reload: the page names that chat, and it opens - the latest is not opened over it.
  await page.reload()
  await page.waitForFunction(() => (window as unknown as { configured?: boolean }).configured)
  await expect(chat.locator('.awr-msg--user')).toHaveText(['first topic'])
  await expect(chat.locator('.awr-msg--assistant')).toContainText('Noted.')
  expect(await changes(page)).toEqual([])

  // New chat (the person's move): told, the address pushed.
  await list.getByRole('button', { name: 'New chat' }).click()
  await expect.poll(() => changes(page)).toEqual([{ chatId: undefined, cause: 'new' }])
  await expect.poll(() => page.evaluate(() => location.hash)).toBe('')
  await send(chat, 'second topic')
  await expect(chat.locator('.awr-msg--assistant')).toContainText('Noted.')
  await expect.poll(async () => (await changes(page)).length).toBe(2)
  const second = (await changes(page))[1]
  expect(second.cause).toBe('saved')
  expect(second.chatId).toMatch(UUID)
  expect(second.chatId).not.toBe(first)

  // A pick in the list.
  await list.locator('.awr-history__open', { hasText: 'first topic' }).click()
  await expect
    .poll(async () => (await changes(page)).at(-1))
    .toEqual({
      chatId: first,
      cause: 'pick',
    })
  await expect(chat.locator('.awr-msg--user')).toHaveText(['first topic'])
  await expect.poll(() => page.evaluate(() => location.hash)).toBe(`#chat=${first}`)

  // Back: the address names the second chat again, the page sets it, the chat opens it.
  const told = (await changes(page)).length
  await page.goBack()
  await expect.poll(() => page.evaluate(() => location.hash)).toBe(`#chat=${second.chatId}`)
  await expect(chat.locator('.awr-msg--user')).toHaveText(['second topic'])
  // What the page asked for is not echoed back.
  expect((await changes(page)).length).toBe(told)
})

test('/new is the New chat button: a new saved chat, told as one; the old one stays', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mockGemini(page, answers('Noted.'))
  const body = '<dd-agent-chat id="chat" style="height: 800px"></dd-agent-chat>'
  await openPage(page, site, 'new-command.html', { body, setup: BINDING })
  const chat = page.locator('#chat')
  await send(chat, 'first topic')
  await expect(chat.locator('.awr-msg--assistant')).toContainText('Noted.')
  await expect.poll(async () => (await changes(page)).length).toBe(1)

  await chat.getByRole('textbox').fill('/new')
  await chat.getByRole('textbox').press('Enter')
  await expect(chat.locator('.awr-msg')).toHaveCount(0)
  await expect.poll(async () => (await changes(page)).at(-1)).toEqual({ cause: 'new' })
  await send(chat, 'second topic')
  await expect(chat.locator('.awr-history__title')).toHaveText(['second topic', 'first topic'])
})

test('a chat not on this device: said in words, nothing created; hostile values ignored', async ({
  page,
}) => {
  await mockGemini(page, answers('Noted.'))
  const absent = '5ac16217-8e5d-41df-b293-6f708192a3b4'
  await openPage(page, site, 'absent.html', {
    body: `<dd-agent-chat id="chat" chat="${absent}"></dd-agent-chat>`,
    setup: `
      window.changes = []
      document.getElementById('chat').addEventListener('dd-agent-chat-change', (e) =>
        window.changes.push({ chatId: e.detail.chatId, cause: e.detail.cause }))`,
  })
  const chat = page.locator('#chat')
  const notice = chat.getByRole('status').filter({ hasText: 'This chat is not on this device' })
  await expect(notice).toBeVisible()
  await expect.poll(() => changes(page)).toEqual([{ chatId: undefined, cause: 'not-here' }])
  await expect(chat.locator('.awr-msg')).toHaveCount(0)
  expect(await chat.evaluate((el) => (el as unknown as { chat?: string }).chat)).toBeUndefined()
  // Nothing was saved for it.
  const stored = await page.evaluate(async () => {
    const dbs = await indexedDB.databases()
    return dbs.map((d) => d.name)
  })
  for (const name of stored) expect(name).not.toContain(absent)
  await notice.getByRole('button', { name: 'Dismiss' }).click()
  await expect(notice).toHaveCount(0)

  // Hostile values: no notice, nothing read, the property refuses them too.
  for (const value of ['../../etc/passwd', absent.toUpperCase(), '<img src=x onerror=alert(1)>'])
    await chat.evaluate((el, v) => el.setAttribute('chat', v), value)
  await chat.evaluate((el) => {
    ;(el as unknown as { chat: string }).chat = 'javascript:alert(1)'
  })
  await page.waitForTimeout(300)
  await expect(notice).toHaveCount(0)
  expect(await changes(page)).toEqual([{ chatId: undefined, cause: 'not-here' }])

  // The chat still works: a message saves a chat of its own id.
  await send(chat, 'hello')
  await expect(chat.locator('.awr-msg--assistant')).toContainText('Noted.')
  await expect.poll(async () => (await changes(page)).at(-1)?.cause).toBe('saved')
  expect((await changes(page)).at(-1)?.chatId).not.toBe(absent)
})
