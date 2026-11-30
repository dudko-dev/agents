import { expect, test, type Page } from '@playwright/test'
import { startPageServer, type IPageServer } from './page-server.ts'
import type { NamedFilesPageApi, NamedFilesPageOptions } from './fixtures/named-files-page.ts'

/**
 * The files an answer NAMES, in a transcript of many answers (`<MessageList>` on a test-only page,
 * `fixtures/named-files-page.ts`, over a workspace whose `list` is counted):
 *
 * - the whole transcript lists the workspace ONCE, and once per change - not once (twice) per
 *   answer: a chat of a hundred answers re-listed it two hundred times for every file a run wrote;
 * - with the image viewer off, a named picture still opens - inline, as any other chip;
 * - `showNamedFiles` follows `showFileChips`, and a written file whose chip is hidden is named.
 *
 * The app's own (`apps/app/e2e/named-files.spec.ts`) has the viewer, the download and a deletion.
 */

let site: IPageServer

test.beforeAll(async () => {
  site = await startPageServer('named-files-page.ts')
})

test.afterAll(async () => {
  await site.close()
})

const show = async (page: Page, options: NamedFilesPageOptions) => {
  await page.goto(site.url)
  await expect(page.locator('#status')).toHaveText('ready')
  await page.evaluate(
    (o) => (window as unknown as { namedFilesPage: NamedFilesPageApi }).namedFilesPage.show(o),
    options,
  )
}

const lists = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { namedFilesPage: NamedFilesPageApi }).namedFilesPage.lists(),
  )

const answer = (page: Page, i: number) => page.locator('.awr-msg--assistant').nth(i)

test('a transcript of many answers lists the workspace once - and once per change', async ({
  page,
}) => {
  const answers = 15
  await show(page, { answers })
  const named = page.locator('.awr-msg__files--named')
  await expect(named).toHaveCount(answers)
  // Every answer's group: the picture and the notes, in the order named; never the missing path.
  await expect(named.first().locator('.awr-filechip__name')).toHaveText(['a.png', 'n.md'])
  // An answer that wrote `/out/w.md` shows it among its written chips, not again among the named.
  await expect(answer(page, 0).locator('.awr-msg__files:not(.awr-msg__files--named)')).toHaveCount(
    1,
  )
  await expect(answer(page, 0).locator('.awr-msg__files--named .awr-filechip')).toHaveCount(2)
  // The answer that names only a path the workspace lacks draws nothing.
  await expect(page.locator('.awr-msg--assistant').last().locator('.awr-msg__files')).toHaveCount(0)
  await expect(named.first().locator('img')).toHaveCount(1)
  expect(await lists(page)).toBe(1)

  // A file more (a run writing): one listing again, for everybody.
  await page.evaluate(() =>
    (window as unknown as { namedFilesPage: NamedFilesPageApi }).namedFilesPage.write(
      '/notes/later.md',
      'later',
    ),
  )
  await expect.poll(() => lists(page)).toBe(2)
  await page.waitForTimeout(300)
  expect(await lists(page)).toBe(2)
})

test('the image viewer off: a named picture opens inline, like any other chip', async ({
  page,
}) => {
  await show(page, { answers: 1, imageViewer: false })
  const group = answer(page, 0).locator('.awr-msg__files--named')
  await expect(group.locator('.awr-filechip')).toHaveCount(2)
  // The thumbnail is a picture, not a link out of the page.
  await expect(group.locator('.awr-filechip__thumb img')).toHaveCount(1)
  await expect(group.locator('.awr-filechip__thumb a')).toHaveCount(0)
  await group.getByRole('button', { name: 'Open a.png' }).click()
  const preview = group.locator('.awr-fileview__image img')
  await expect(preview).toBeVisible()
  await expect(preview).toHaveAttribute('src', /^blob:/)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await group.getByRole('button', { name: 'Close preview of a.png' }).click()
  await expect(preview).toHaveCount(0)
})

test('the image viewer on: a named picture opens in the viewer, not inline', async ({ page }) => {
  await show(page, { answers: 1 })
  const group = answer(page, 0).locator('.awr-msg__files--named')
  await group.getByRole('button', { name: 'Open image a.png' }).first().click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(group.locator('.awr-fileview')).toHaveCount(0)
})

test('showNamedFiles follows showFileChips; a written file whose chip is hidden is named', async ({
  page,
}) => {
  // File chips hidden: no named chips either, unless asked for.
  await show(page, { answers: 3, showFileChips: false })
  await expect(page.locator('.awr-filechip')).toHaveCount(0)
  await page.waitForTimeout(300)
  await expect(page.locator('.awr-msg__files')).toHaveCount(0)
  expect(await lists(page), 'nothing to list for').toBe(0)

  // Asked for: the answer that wrote `/out/w.md` (its own chip hidden) names it like any other.
  await show(page, { answers: 3, showFileChips: false, showNamedFiles: true })
  const first = answer(page, 0).locator('.awr-msg__files--named .awr-filechip__name')
  await expect(first).toHaveText(['a.png', 'n.md', 'w.md'])
  await expect(answer(page, 1).locator('.awr-msg__files--named .awr-filechip__name')).toHaveText([
    'a.png',
    'n.md',
  ])

  // Both on (the default): the written file has its chip, the named group leaves it out.
  await show(page, { answers: 3 })
  await expect(answer(page, 0).locator('.awr-msg__files--named .awr-filechip__name')).toHaveText([
    'a.png',
    'n.md',
  ])
})
