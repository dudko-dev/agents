import type { Page } from '@playwright/test'
import { discPng } from '../tests/helpers/files.ts'
import { expect, test } from './test.ts'
import {
  connectGoogle,
  mockGemini,
  plan,
  sidewaysScroll,
  type GeminiCall,
  type GeminiReply,
} from './providers.ts'

/**
 * The workspace files an answer NAMES - an attachment of an earlier turn, a picture made earlier,
 * as a search over the files would find them - are chips under it, like the files it wrote
 * (the React package's `showNamedFiles`, on in the app): only the paths that are files of the
 * workspace, in the order named; a picture opens in the image viewer, the download is the file.
 */

const png64 = Buffer.from(discPng(256)).toString('base64')

/** Turn 1 attaches a picture and makes one; turn 2's answer names both, and one that is not. */
const setUp = async (page: Page) => {
  const named = { text: '' }
  const script = (c: GeminiCall): GeminiReply => {
    if (c.model.includes('image')) return { image: png64 }
    if (named.text) return c.stage === 'planner' ? plan('Find the files') : { text: named.text }
    return c.stage === 'planner'
      ? plan('Make the picture')
      : c.stage === 'executor'
        ? c.functionResponses.length === 0
          ? { call: { name: 'generate_image', args: { prompt: 'A red disc on white' } } }
          : { text: 'Made.' }
        : { text: 'Here is your picture.' }
  }
  await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page
    .locator('.awr-composer2 input[type="file"]')
    .setInputFiles({ name: 'disc.png', mimeType: 'image/png', buffer: Buffer.from(discPng(96)) })
  await page.getByRole('textbox', { name: 'Message' }).fill('Draw a red disc like this one')
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.locator('.awr-msg--assistant .awr-msg__bubble').last()).toHaveText(
    'Here is your picture.',
  )
  // Where the two pictures are in the workspace, as the chat names them.
  const attachment = await page
    .locator('.awr-msg--user button[data-awr-image]')
    .getAttribute('data-awr-image')
  const made = await page
    .locator('.awr-msg--assistant button[data-awr-image]')
    .getAttribute('data-awr-image')
  expect(attachment).toMatch(/^\/attachments\/.*disc.*\.png$/)
  expect(made).toMatch(/^\/media\/image-[\w-]+\.png$/)
  // The first turn names nothing: its own picture is shown as made, not again as a chip.
  await expect(page.locator('.awr-msg__files--named')).toHaveCount(0)

  named.text = [
    `I found two files: \`${attachment}\` (your photo) and [the picture I made](${made}).`,
    'There is no `/attachments/missing.png`, and [this one](/media/none.png) is gone too.',
    '```',
    `cat ${attachment}`,
    '```',
  ].join('\n\n')
  await page.getByRole('textbox', { name: 'Message' }).fill('Which pictures do I have?')
  await page.getByRole('button', { name: 'Send' }).click()
  const answer = page.locator('.awr-msg--assistant').last()
  await expect(answer.locator('.awr-msg__bubble')).toContainText('I found two files')
  return { answer, attachment: attachment!, made: made! }
}

test('the files an answer names are chips: in order, only those that exist; a picture opens in the viewer; the download is the file', async ({
  page,
  context,
}) => {
  const { answer, attachment, made } = await setUp(page)
  const group = answer.locator('.awr-msg__files--named')
  await expect(group.locator('.awr-msg__fileshead')).toContainText('Files in this answer: 2')
  const chips = group.locator('.awr-filechip')
  await expect(chips).toHaveCount(2)
  await expect(chips.nth(0)).toHaveAttribute('title', attachment)
  await expect(chips.nth(1)).toHaveAttribute('title', made)
  // Nothing for a path that is not a file of the workspace.
  await expect(answer.locator('.awr-filechip[title="/attachments/missing.png"]')).toHaveCount(0)
  await expect(answer.locator('.awr-filechip[title="/media/none.png"]')).toHaveCount(0)

  const opened: Page[] = []
  context.on('page', (p) => opened.push(p))
  // The made picture, by its open button: the viewer, with the answer's other picture.
  // (The thumbnail is the same button; its open button is the bigger target.)
  await chips
    .nth(1)
    .locator('.awr-filechip__actions')
    .getByRole('button', { name: /^Open picture image-/ })
    .click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveAccessibleName(/^image-[\w-]+\.png$/)
  await expect
    .poll(() =>
      dialog.locator('img.awr-viewer__img').evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBe(256)
  await expect(dialog.getByRole('button', { name: 'Next picture' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Next picture' }).click()
  await expect(dialog).toHaveAccessibleName(/disc.*\.png$/)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)

  // The attachment's download: the file under its name, the page stays.
  const url = page.url()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    chips
      .nth(0)
      .getByRole('button', { name: /^Download / })
      .click(),
  ])
  expect(download.suggestedFilename()).toBe(attachment.split('/').pop())
  // The same page (its address moves only to the chat's own once the chat is saved).
  expect(page.url().replace(/chat\/(?:[0-9a-f-]{36}|chat-[0-9a-z]+-[0-9a-z]+)$/, '')).toBe(
    url.replace(/chat\/(?:[0-9a-f-]{36}|chat-[0-9a-z]+-[0-9a-z]+)$/, ''),
  )
  expect(opened, 'a window was opened').toHaveLength(0)

  // Deleted afterwards: the chip stays, saying so, with nothing to open.
  await page.getByRole('button', { name: 'Show files' }).click()
  await page.getByRole('button', { name: `Delete ${made}` }).click()
  await expect(chips.nth(1)).toHaveClass(/\bis-gone\b/)
  await expect(chips.nth(1).getByRole('button')).toHaveCount(0)
})

for (const size of [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  test.describe(`${size.width} px`, () => {
    test.use({ viewport: size })
    test('the named files do not scroll the page sideways', async ({ page }) => {
      const { answer } = await setUp(page)
      await expect(answer.locator('.awr-msg__files--named .awr-filechip')).toHaveCount(2)
      expect(await sidewaysScroll(page)).toBe(0)
      for (const chip of await answer.locator('.awr-msg__files--named .awr-filechip').all()) {
        const box = (await chip.boundingBox())!
        expect(box.x).toBeGreaterThanOrEqual(0)
        expect(box.x + box.width).toBeLessThanOrEqual(size.width + 0.5)
      }
    })
  })
}
