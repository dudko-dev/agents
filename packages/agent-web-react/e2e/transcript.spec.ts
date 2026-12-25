import { expect, test, type Page } from '@playwright/test'
import { startPageServer, type IPageServer } from './page-server.ts'
import type { TranscriptHost, TranscriptPageApi } from './fixtures/transcript-page.ts'

/**
 * A long transcript while an answer streams (`<MessageList>` on a test-only page,
 * `fixtures/transcript-page.ts`, over the real reducer):
 *
 * - a piece of the answer draws the answer it belongs to and none of the earlier messages, and a
 *   finished call's input is not serialised again;
 * - everything an earlier message is drawn from still updates it: a render prop that closes over
 *   changed state (written in place or kept with `useCallback`), a switch, a label, a handler.
 */

type Api = { transcript: TranscriptPageApi }

let site: IPageServer

test.beforeAll(async () => {
  site = await startPageServer('transcript-page.ts')
})

test.afterAll(async () => {
  await site.close()
})

const show = async (page: Page, host: TranscriptHost) => {
  await page.goto(site.url)
  await expect(page.locator('#status')).toHaveText('ready')
  await page.evaluate((h) => (window as unknown as Api).transcript.show(h), host)
}
const set = (page: Page, patch: Partial<TranscriptHost>) =>
  page.evaluate((p) => (window as unknown as Api).transcript.set(p), patch)
const stream = (page: Page, n: number) =>
  page.evaluate((k) => (window as unknown as Api).transcript.stream(k), n)
const take = (page: Page) => page.evaluate(() => (window as unknown as Api).transcript.take())
const log = (page: Page) => page.evaluate(() => (window as unknown as Api).transcript.log())

const answers = (page: Page) =>
  page.locator('.awr-msg--assistant:not(.is-pending) .awr-msg__bubble')

test('a piece of the answer draws no earlier message again', async ({ page }) => {
  await show(page, { rev: 1, content: 'kept', htmlPreview: true })
  await stream(page, 1)
  await take(page)
  await stream(page, 5)
  const { asked, serialised } = await take(page)
  // The answer being written, five times - and nothing else.
  expect(asked.length).toBe(5)
  expect(new Set(asked).size).toBe(1)
  expect(asked[0]).not.toMatch(/^content [au][012]$/)
  expect(serialised).toBe(0)
  await expect(page.locator('.awr-msg.is-pending .awr-msg__bubble')).toHaveText(
    '1: more more more more more more ',
  )
})

for (const content of ['inline', 'kept'] as const) {
  test(`renderContent (${content}) that closes over changed state updates every message`, async ({
    page,
  }) => {
    await show(page, { rev: 1, content })
    await expect(answers(page).first()).toHaveText('1: answer 0')
    await set(page, { rev: 2 })
    await expect(answers(page)).toHaveText(['2: answer 0', '2: answer 1', '2: answer 2'])
    // The activity under it was not serialised for that.
    expect((await take(page)).serialised).toBe(0)
  })
}

test('the other render props update what they draw, and only that', async ({ page }) => {
  await show(page, { rev: 1, content: 'kept', toolCall: true, attachment: true })
  await expect(page.locator('.own-call')).toHaveText([
    '1: write_file',
    '1: write_file',
    '1: write_file',
  ])
  await expect(page.locator('.awr-msg__attachment')).toHaveText('1: attached')
  // New inline functions (another draw of the host): the messages they can draw in.
  await take(page)
  await set(page, { htmlPreview: false })
  const redrawn = (await take(page)).asked
  expect(redrawn).toContain('toolCall /out/0.md')
  expect(redrawn).toContain('attachment u0')
  // A message none of them can draw in is left as it is.
  expect(redrawn).not.toContain('content u1')
  expect(redrawn).not.toContain('content u2')
  await set(page, { rev: 2 })
  await expect(page.locator('.own-call')).toHaveText([
    '2: write_file',
    '2: write_file',
    '2: write_file',
  ])
  await expect(page.locator('.awr-msg__attachment')).toHaveText('2: attached')
})

test('renderMessage is asked for every message, and what is in it stays', async ({ page }) => {
  await show(page, { rev: 1, content: 'kept', message: true })
  await take(page)
  await set(page, { htmlPreview: false })
  const { asked, serialised } = await take(page)
  expect(asked.filter((a) => a.startsWith('message ')).length).toBe(8)
  expect(asked.filter((a) => a.startsWith('content '))).toEqual([])
  expect(serialised).toBe(0)
  // (`rev` changes `renderContent` too: kept with `useCallback` over it.)
  await set(page, { rev: 2 })
  await expect(page.locator('section[data-rev="2"]')).toHaveCount(8)
  await expect(answers(page).first()).toHaveText('2: answer 0')
})

test('renderToolCard is asked at every draw: what it reads need not be a prop', async ({
  page,
}) => {
  await show(page, { rev: 1, content: 'kept', toolCard: true })
  await expect(page.locator('.own-card').first()).toHaveText('card /out/0.md')
  await page.evaluate(() => (window as unknown as Api).transcript.card('undone'))
  await stream(page, 1)
  await expect(page.locator('.own-card').first()).toHaveText('undone /out/0.md')
})

test('a switch, a label and a handler reach the earlier messages', async ({ page }) => {
  await show(page, { rev: 1, content: 'kept' })
  await expect(page.locator('.awr-msg__usage')).toHaveCount(3)
  await set(page, { usageTitle: 'spent' })
  await expect(page.locator('.awr-msg__usage').first()).toHaveAttribute('title', 'spent')
  await set(page, { showUsage: false })
  await expect(page.locator('.awr-msg__usage')).toHaveCount(0)
  // The handler written in place is the latest one, though no message is drawn again for it.
  await set(page, { content: 'none' })
  await take(page)
  await set(page, { rev: 8 })
  expect((await take(page)).serialised).toBe(0)
  await page.locator('.awr-msg__fileshead button').first().click()
  expect(await log(page)).toEqual(['files 8'])
})

test('read aloud: the buttons of the message being read, and its words as they are', async ({
  page,
}) => {
  await show(page, { rev: 1, content: 'none', readAloud: true })
  // `textOf` is asked at the click: its latest, though nothing was drawn again for it.
  await set(page, { rev: 2 })
  const second = page.locator('.awr-readaloud').nth(1)
  await second.getByRole('button').click()
  expect(await log(page)).toEqual(['read 2: answer 1'])
  await expect(second).toHaveAttribute('data-state', 'loading')
  await expect(page.locator('.awr-readaloud[data-state="idle"]')).toHaveCount(2)
  await second.getByRole('button', { name: /stop/i }).click()
  await expect(page.locator('.awr-readaloud[data-state="idle"]')).toHaveCount(3)
})
