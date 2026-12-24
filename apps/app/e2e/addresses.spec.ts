import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { answerSaved, putChats, savedChats } from './saved.ts'
import { connectGoogle, mockGemini, plan, type GeminiCall } from './providers.ts'

/**
 * A saved chat has an address (src/routes.ts): /app/chat/<id>. Opening it opens that chat (a
 * reload keeps it, another tab can be on another chat - each tab follows its own address), New
 * chat and switching chats move it, Back / Forward go between them with the screens' entries, and
 * an address that names a chat not on this device says so.
 */

const script = (c: GeminiCall) => {
  if (c.stage === 'planner') return plan('Answer')
  if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
  const asked = /(alpha|bravo|charlie)/i.exec(c.user)?.[1]?.toLowerCase() ?? 'something'
  return { text: `About ${asked}.` }
}

// A new chat's id is a lower-case UUID; a chat saved before keeps its `chat-<time>-<random>`.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const ADDRESS = /\/app\/chat\/([0-9a-f-]{36}|chat-[0-9a-z]+-[0-9a-z]+)$/
const chatIdOf = (page: Page) => ADDRESS.exec(new URL(page.url()).pathname)?.[1]
const pathOf = (page: Page) => new URL(page.url()).pathname

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.locator('.awr-msg.is-pending')).toHaveCount(0, { timeout: 30_000 })
}
const lastAnswer = (page: Page) => page.locator('.awr-msg--assistant').last()

/** A chat sent and saved: its address. */
const chatAbout = async (page: Page, word: string) => {
  await send(page, `Tell me about ${word}`)
  await expect(lastAnswer(page)).toContainText(`About ${word}.`)
  await expect.poll(() => chatIdOf(page)).toBeTruthy()
  // The answer shows before it is saved (MAINTAINERS.md, "A reload right after an answer").
  await expect.poll(() => answerSaved(page, `About ${word}.`)).toBe(true)
  return chatIdOf(page)!
}

const start = async (page: Page) => {
  await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
}

test('a chat by its address: saved, reloaded, switched, Back / Forward, New chat', async ({
  page,
}) => {
  await start(page)
  // A new chat is the app's own address until it is saved; then its own.
  expect(pathOf(page)).toBe('/app/')
  const alpha = await chatAbout(page, 'alpha')
  // Its address is /app/chat/<a lower-case UUID>.
  expect(alpha).toMatch(UUID)
  expect(pathOf(page)).toBe(`/app/chat/${alpha}`)
  // The first save took the place of the new chat's entry: Back does not lead to an empty chat.
  await page.getByRole('button', { name: 'New chat' }).click()
  await expect.poll(() => pathOf(page)).toBe('/app/')
  const bravo = await chatAbout(page, 'bravo')
  expect(bravo).not.toBe(alpha)
  expect(bravo).toMatch(UUID)

  // Not before the saved chat has the answer: the write takes a moment, and a page loaded within
  // it reads "Interrupted" (MAINTAINERS.md, "A reload right after an answer").
  await expect.poll(() => answerSaved(page, 'About bravo.')).toBe(true)

  // A reload opens the chat the address names, not merely the latest.
  await page.goto(`./chat/${alpha}`)
  await expect(lastAnswer(page)).toContainText('About alpha.')
  expect(chatIdOf(page)).toBe(alpha)
  await page.reload()
  await expect(lastAnswer(page)).toContainText('About alpha.')
  expect(chatIdOf(page)).toBe(alpha)

  // Switching chats in the list is a new entry; Back and Forward follow.
  const bravoRow = page.locator('.awr-history__open', { hasText: 'bravo' }).first()
  if (!(await bravoRow.isVisible())) await page.getByRole('button', { name: 'Show chats' }).click()
  await bravoRow.click()
  await expect.poll(() => chatIdOf(page)).toBe(bravo)
  await expect(lastAnswer(page)).toContainText('About bravo.')
  await page.goBack()
  await expect.poll(() => chatIdOf(page)).toBe(alpha)
  await expect(lastAnswer(page)).toContainText('About alpha.')
  await page.goForward()
  await expect.poll(() => chatIdOf(page)).toBe(bravo)
  await expect(lastAnswer(page)).toContainText('About bravo.')

  // A screen opened over the chat keeps it: Settings, then Close, is the same chat.
  await page.getByRole('button', { name: 'Settings' }).first().click()
  await expect.poll(() => chatIdOf(page)).toBe(bravo)
  await page.goBack()
  await expect(lastAnswer(page)).toContainText('About bravo.')
  expect(chatIdOf(page)).toBe(bravo)
})

/** The ids of the chats saved here. */
const savedIds = async (page: Page) => (await savedChats(page)).map((c) => c.id)

/** The saved messages of the chat `id`, as text. */
const savedText = async (page: Page, id: string) =>
  JSON.stringify((await savedChats(page)).find((c) => c.id === id) ?? null)

test('a chat saved by an earlier version keeps its address: chat-<time>-<random> still opens', async ({
  page,
}) => {
  await start(page)
  const alpha = await chatAbout(page, 'alpha')
  // A chat as an earlier version saved it: the same record under an id of the old shape, with
  // words of its own - written straight to where the chats are kept, as that version left it.
  const LEGACY = 'chat-mgx3k2a1-0a1b2c3d4e5f'
  const record = (await savedChats(page)).find((c) => c.id === alpha)!
  await putChats(page, [
    {
      ...record,
      id: LEGACY,
      title: 'Tell me about delta',
      createdAt: record.createdAt - 60_000,
      updatedAt: record.updatedAt - 60_000,
      messages: record.messages.map((m) => ({
        ...m,
        content: String(m.content).replace(/alpha/g, 'delta'),
      })),
    },
  ])
  await page.goto(`./chat/${LEGACY}`)
  await expect(lastAnswer(page)).toContainText('About delta.')
  await expect(page.getByTestId('chat-not-here')).toHaveCount(0)
  expect(pathOf(page)).toBe(`/app/chat/${LEGACY}`)
  // It goes on under its own id: a new turn is saved to it, the address stays, no copy is made.
  await send(page, 'Tell me about charlie')
  await expect(lastAnswer(page)).toContainText('About charlie.')
  // Saved once the run is over, which is after the answer shows.
  await expect.poll(() => savedText(page, LEGACY)).toContain('About charlie.')
  await page.reload()
  await expect(lastAnswer(page)).toContainText('About charlie.')
  expect(pathOf(page)).toBe(`/app/chat/${LEGACY}`)
  expect(await savedIds(page)).toEqual([alpha, LEGACY].sort())
  // And the new chat beside it is still at its UUID.
  await page.goto(`./chat/${alpha}`)
  await expect(lastAnswer(page)).toContainText('About alpha.')
})

test('/new is New chat: the address follows it, and the chat left stays whole', async ({
  page,
}) => {
  await start(page)
  const alpha = await chatAbout(page, 'alpha')
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill('/new')
  await expect(page.getByRole('option', { name: /\/new/ })).toContainText('New chat')
  await box.press('Enter')
  await expect.poll(() => pathOf(page)).toBe('/app/')
  await expect(page.locator('.awr-msg')).toHaveCount(0)
  const bravo = await chatAbout(page, 'bravo')
  expect(bravo).not.toBe(alpha)
  await expect(page.locator('.awr-msg--user')).toHaveCount(1)
  await page.goBack()
  await expect.poll(() => chatIdOf(page)).toBe(alpha)
  await expect(lastAnswer(page)).toContainText('About alpha.')
  await expect(page.locator('.awr-msg--user')).toHaveCount(1)
})

test('two tabs on two chats: each follows its own address', async ({ page, context }) => {
  await start(page)
  const alpha = await chatAbout(page, 'alpha')
  await page.getByRole('button', { name: 'New chat' }).click()
  const bravo = await chatAbout(page, 'bravo')

  const other = await context.newPage()
  await mockGemini(other, script)
  await other.goto(`./chat/${alpha}`)
  await expect(lastAnswer(other)).toContainText('About alpha.')
  // This tab is still on bravo; a new turn in the other tab does not move it.
  await send(other, 'More about alpha')
  await expect(lastAnswer(other)).toContainText('About alpha.')
  expect(chatIdOf(page)).toBe(bravo)
  await page.reload()
  await expect(lastAnswer(page)).toContainText('About bravo.')
  expect(chatIdOf(page)).toBe(bravo)
  expect(chatIdOf(other)).toBe(alpha)
  await other.close()
})

test('a chat that is not on this device says so - nothing else is read', async ({ page }) => {
  await start(page)
  await chatAbout(page, 'alpha')
  const dialogs: string[] = []
  page.on('dialog', (d) => {
    dialogs.push(d.message())
    void d.dismiss()
  })
  for (const path of [
    './chat/chat-zzzzzz-zzzzzz',
    // Well-formed, on no device: a UUID no chat has.
    './chat/00000000-0000-4000-8000-000000000000',
    // Not an id: a UUID in capitals, in braces, without its dashes.
    './chat/3F2C1B0A-9E8D-4C7B-A6F5-E4D3C2B1A098',
    './chat/%7B3f2c1b0a-9e8d-4c7b-a6f5-e4d3c2b1a098%7D',
    './chat/3f2c1b0a9e8d4c7ba6f5e4d3c2b1a098',
    './chat/%3Cscript%3Ealert(1)%3C%2Fscript%3E',
    './chat/chat-abc-def%2F..',
  ]) {
    await page.goto(path)
    await expect(page.getByTestId('chat-not-here')).toHaveText(/^This chat is not on this device\./)
    // A new chat, at the app's own address.
    await expect.poll(() => pathOf(page)).toBe('/app/')
    await expect(page.locator('.awr-msg--assistant')).toHaveCount(0)
  }
  expect(dialogs).toEqual([])
})

test.describe('offline', () => {
  test.use({ serviceWorkers: 'allow' })

  test("a chat's address offline: the service worker answers it with the app, the chat opens", async ({
    page,
    context,
  }) => {
    await start(page)
    await page.evaluate(() => navigator.serviceWorker.ready)
    const alpha = await chatAbout(page, 'alpha')
    await page.getByRole('button', { name: 'New chat' }).click()
    await chatAbout(page, 'bravo')
    await page.reload()
    await expect
      .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
      .toBe(true)
    await context.setOffline(true)
    await page.goto(`./chat/${alpha}`)
    await expect(lastAnswer(page)).toContainText('About alpha.')
    expect(chatIdOf(page)).toBe(alpha)
    await context.setOffline(false)
  })
})
