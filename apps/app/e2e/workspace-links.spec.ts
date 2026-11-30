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
 * A Markdown link (and an inline code span) in an answer to a file of the workspace is a BUTTON
 * that opens the file in the page (`ui/markdown/`, the React package's `WorkspaceFileLink`): a
 * picture in the image viewer, a text file in the chips' preview, in a dialog; a path the
 * workspace does not have is the link's words, nothing else. Never an `<a href>`, never a
 * navigation, never a window. `LINKS_RENDERS=<dir>` writes the renders (dark, 2x).
 */

const png64 = Buffer.from(discPng(256)).toString('base64')
const NOTES = 'Shopping list\n- apples\n- bread\n'

const setUp = async (page: Page) => {
  const answer = { text: '' }
  const script = (c: GeminiCall): GeminiReply => {
    if (c.model.includes('image')) return { image: png64 }
    if (answer.text) return c.stage === 'planner' ? plan('Find the files') : { text: answer.text }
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
    .setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from(NOTES) })
  await page.getByRole('textbox', { name: 'Message' }).fill('Draw a red disc')
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.locator('.awr-msg--assistant .awr-msg__bubble').last()).toHaveText(
    'Here is your picture.',
  )
  const made = await page
    .locator('.awr-msg--assistant button[data-awr-image]')
    .getAttribute('data-awr-image')
  expect(made).toMatch(/^\/media\/image-[\w-]+\.png$/)

  answer.text = [
    `Here is [the picture I made](${made}) and [your notes](/attachments/notes.txt).`,
    'The notes again: `/attachments/notes.txt`. And [an old one](/media/none.png) is gone,',
    '[a trick](/media/%2e%2e/notes.txt) is not a file, `/attachments/missing.txt` neither.',
  ].join('\n')
  await page.getByRole('textbox', { name: 'Message' }).fill('Show me my files')
  await page.getByRole('button', { name: 'Send' }).click()
  const bubble = page.locator('.awr-msg--assistant').last().locator('.awr-msg__bubble')
  await expect(bubble).toContainText('Here is the picture I made')
  return { bubble, made: made! }
}

test('a link to a workspace file opens it in the page: the picture in the viewer, the text in the preview; a missing path is its words', async ({
  page,
  context,
}) => {
  const { bubble, made } = await setUp(page)
  const opened: Page[] = []
  context.on('page', (p) => opened.push(p))
  const navigations: string[] = []
  page.on('framenavigated', (f) => {
    if (f === page.mainFrame()) navigations.push(f.url())
  })
  const url = page.url()

  // Buttons for the two files that are there (the link and the code span to the notes).
  const links = bubble.locator('button.awr-filelink')
  await expect(links).toHaveCount(3)
  await expect(links.nth(0)).toHaveAttribute('data-awr-file', made)
  await expect(links.nth(0)).toHaveAccessibleName(/^the picture I made - open the file image-/)
  await expect(links.nth(1)).toHaveAccessibleName('your notes - open the file notes.txt')
  await expect(links.nth(2)).toHaveAccessibleName('Open notes.txt')
  // No link to the workspace: nothing a click could navigate to.
  await expect(bubble.locator('a')).toHaveCount(0)
  // Missing, or no path at all: the words only - no brackets, no address, no button.
  await expect(bubble).toContainText('And an old one is gone,')
  await expect(bubble).toContainText('/attachments/missing.txt neither')
  await expect(bubble).not.toContainText('/media/none.png')
  await expect(bubble).not.toContainText('[an old one]')
  // A destination that is no workspace path (decoded, `..`) is text as written - no button.
  await expect(bubble).toContainText('[a trick](/media/%2e%2e/notes.txt) is not a file')
  await expect(bubble.locator('[data-awr-file="/media/none.png"]')).toHaveCount(0)
  await expect(bubble.locator('[data-awr-file="/attachments/missing.txt"]')).toHaveCount(0)
  await expect(bubble.locator('[data-awr-file*="notes.txt"]')).toHaveCount(2)

  // The picture: the image viewer, the file's own bytes.
  await links.nth(0).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toHaveAccessibleName(/^image-[\w-]+\.png$/)
  await expect
    .poll(() =>
      dialog.locator('img.awr-viewer__img').evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBe(256)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(links.nth(0)).toBeFocused()

  // The text file, from the keyboard: the chips' preview in a dialog, text as text.
  await links.nth(1).focus()
  await page.keyboard.press('Enter')
  await expect(dialog).toHaveAccessibleName('notes.txt')
  await expect(dialog.locator('.awr-source')).toContainText('Shopping list')
  await expect(dialog.locator('.awr-source')).toContainText('- bread')
  await expect(dialog.getByRole('button', { name: 'Close the preview' })).toBeFocused()
  await dialog.getByRole('button', { name: 'Close the preview' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(links.nth(1)).toBeFocused()

  // The code span opens the same file.
  await links.nth(2).click()
  await expect(dialog.locator('.awr-source')).toContainText('Shopping list')
  // The backdrop closes it.
  await page.mouse.click(4, 4)
  await expect(dialog).toHaveCount(0)

  expect(page.url()).toBe(url)
  expect(navigations, 'the page navigated').toEqual([])
  expect(opened, 'a window was opened').toHaveLength(0)
})

for (const size of [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  test.describe(`${size.width} px`, () => {
    test.use({ viewport: size, colorScheme: 'dark', deviceScaleFactor: 2 })
    test('links to files and their preview do not scroll the page sideways', async ({ page }) => {
      const { bubble } = await setUp(page)
      await expect(bubble.locator('button.awr-filelink')).toHaveCount(3)
      expect(await sidewaysScroll(page)).toBe(0)
      const dir = process.env.LINKS_RENDERS
      if (dir) await bubble.screenshot({ path: `${dir}/answer-${size.width}.png` })
      await bubble.locator('button.awr-filelink').nth(1).click()
      const panel = page.locator('.awr-filedialog__panel')
      await expect(panel.locator('.awr-source')).toContainText('Shopping list')
      const box = (await panel.boundingBox())!
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(size.width + 0.5)
      expect(await sidewaysScroll(page)).toBe(0)
      if (dir) await page.screenshot({ path: `${dir}/preview-${size.width}.png` })
    })
  })
}
