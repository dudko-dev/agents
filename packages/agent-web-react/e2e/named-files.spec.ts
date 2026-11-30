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

// ── links in the answers (`WorkspaceFileLink`) ────────────────────────────────

/** One of the page's calls, in the page. */
const call = <K extends keyof NamedFilesPageApi>(
  page: Page,
  name: K,
  ...args: Parameters<NamedFilesPageApi[K]>
) =>
  page.evaluate(
    ({ name, args }) => {
      const api = (window as unknown as { namedFilesPage: NamedFilesPageApi }).namedFilesPage
      return (api[name] as (...a: unknown[]) => unknown)(...args)
    },
    { name, args: args as unknown[] },
  )

test('links in every answer read the transcript`s one listing, and a host`s new function each render does not draw them again', async ({
  page,
}) => {
  const answers = 15
  await show(page, { answers, links: true })
  // The notes and the photo are files: a link each; the missing path is its words (every
  // answer of the page draws the links, the one that names nothing too).
  const links = page.locator('.awr-filelink[role="button"]')
  await expect(links).toHaveCount((answers + 1) * 2)
  await expect(page.locator('.awr-msg--assistant').first()).toContainText(
    'Open the notes, the photo or the missing one.',
  )
  await expect(page.locator('[data-awr-file="/missing.md"]')).toHaveCount(0)
  expect(await lists(page)).toBe(1)
  await page.waitForTimeout(300)
  const before = await call(page, 'renders')
  // The transcript drawn again with a new `renderFileContent` (the app does it with every piece
  // of a streamed answer): the listing is the same, so not one link draws again.
  for (let i = 0; i < 3; i++) await call(page, 'rerender')
  await page.waitForTimeout(300)
  expect(await call(page, 'renders')).toBe(before)
  expect(await lists(page)).toBe(1)
})

test('a file deleted while its link`s dialog is open: said there, focus back, no reopening by itself', async ({
  page,
}) => {
  await show(page, { answers: 1, links: true })
  const notes = answer(page, 0).getByRole('button', { name: 'the notes - open n.md' })
  await notes.click()
  const dialog = page.getByRole('dialog', { name: 'n.md' })
  await expect(dialog).toContainText('# Notes')
  await call(page, 'remove', '/notes/n.md')
  // The dialog keeps what it opened, and says the file is gone.
  await expect(dialog).toContainText('no longer in the workspace')
  await expect(dialog).not.toContainText('# Notes')
  await expect(notes).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Close preview' }).click()
  await expect(dialog).toHaveCount(0)
  // Focus is back where the person was: the words, now plain words.
  expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('the notes')
  // Written again: a link again - and the dialog stays closed until a click.
  await call(page, 'write', '/notes/n.md', 'again')
  await expect(notes).toHaveCount(1)
  await page.waitForTimeout(300)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await notes.click()
  await expect(dialog).toContainText('again')
})

test('a picture that reads as nothing: said in words; a second click works', async ({ page }) => {
  await show(page, { answers: 1, links: true })
  await call(page, 'unreadable', '/attachments/a.png', true)
  const photo = answer(page, 0).getByRole('button', { name: 'the photo - open a.png' })
  await photo.click()
  const dialog = page.getByRole('dialog', { name: 'a.png' })
  await expect(dialog).toContainText('no longer in the workspace')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(photo).toBeFocused()
  // Readable again: the same link opens the viewer.
  await call(page, 'unreadable', '/attachments/a.png', false)
  await photo.click()
  await expect(page.locator('img.awr-viewer__img')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(photo).toBeFocused()
})
