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
 * A Markdown link (and an inline code span) in an answer to a file of the workspace is a control
 * that opens the file in the page (`ui/markdown/`, the React package's `WorkspaceFileLink`: a
 * `<span role="button">`, words that wrap like the text around them): a picture in the image
 * viewer, a text file in the chips' preview, in a dialog; a path the workspace does not have is
 * the link's words, nothing else. Never an `<a href>` - not even for words that are a URL -,
 * never a navigation, never a window. A Markdown file previewed there links on: the dialog
 * opened from it takes the keys until it closes. `LINKS_RENDERS=<dir>` writes the renders
 * (dark, 2x).
 */

const png64 = Buffer.from(discPng(256)).toString('base64')
const NOTES = 'Shopping list\n- apples\n- bread\n'
const PLAN = '# The plan\n\nBuy what is on [the list](/attachments/list.md) first.\n'
const LIST = '# The list\n\n- apples\n- bread\n'
const LONG =
  'the shopping list you attached to your very first message, with the apples and the bread'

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
  await page.locator('.awr-composer2 input[type="file"]').setInputFiles([
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from(NOTES) },
    { name: 'plan.md', mimeType: 'text/markdown', buffer: Buffer.from(PLAN) },
    { name: 'list.md', mimeType: 'text/markdown', buffer: Buffer.from(LIST) },
  ])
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
    '[https://evil.example/login](/attachments/notes.txt "Your notes") are your notes too,',
    `and [the plan](</attachments/plan.md>) links on. In the end, see [${LONG}](/attachments/notes.txt).`,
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

  // A control for each link to a file that is there (and the code span to the notes).
  const links = bubble.getByRole('button')
  await expect(bubble.locator('.awr-filelink')).toHaveCount(6)
  await expect(links).toHaveCount(6)
  await expect(links.nth(0)).toHaveAttribute('data-awr-file', made)
  await expect(links.nth(0)).toHaveAccessibleName(/^the picture I made - open the file image-/)
  await expect(links.nth(1)).toHaveAccessibleName('your notes - open the file notes.txt')
  await expect(links.nth(2)).toHaveAccessibleName('Open notes.txt')
  await expect(links.nth(3)).toHaveAccessibleName(
    'https://evil.example/login - open the file notes.txt',
  )
  await expect(links.nth(4)).toHaveAccessibleName('the plan - open the file plan.md')
  await expect(links.nth(5)).toHaveAccessibleName(`${LONG} - open the file notes.txt`)
  // Words, not a box: a span, never a <button> (one box: its words could not wrap).
  await expect(bubble.locator('button.awr-filelink')).toHaveCount(0)
  // No link at all: nothing a click could navigate to - words that are an address included
  // (a URL in a link's words was an <a href> inside the file's control), and its title unseen.
  await expect(bubble.locator('a')).toHaveCount(0)
  await expect(bubble).toContainText('https://evil.example/login are your notes too')
  await expect(bubble).not.toContainText('Your notes')
  // Missing, or no path at all: the words only - no brackets, no address, no button.
  await expect(bubble).toContainText('And an old one is gone,')
  await expect(bubble).toContainText('/attachments/missing.txt neither')
  await expect(bubble).not.toContainText('/media/none.png')
  await expect(bubble).not.toContainText('[an old one]')
  // A destination that is no workspace path (decoded, `..`) is text as written - no button.
  await expect(bubble).toContainText('[a trick](/media/%2e%2e/notes.txt) is not a file')
  await expect(bubble.locator('[data-awr-file="/media/none.png"]')).toHaveCount(0)
  await expect(bubble.locator('[data-awr-file="/attachments/missing.txt"]')).toHaveCount(0)
  await expect(bubble.locator('[data-awr-file*="notes.txt"]')).toHaveCount(4)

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

  // The code span opens the same file - from the keyboard with Space too.
  await links.nth(2).focus()
  await page.keyboard.press(' ')
  await expect(dialog.locator('.awr-source')).toContainText('Shopping list')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(links.nth(2)).toBeFocused()
  await links.nth(2).click()
  await expect(dialog.locator('.awr-source')).toContainText('Shopping list')
  // The backdrop closes it.
  await page.mouse.click(4, 4)
  await expect(dialog).toHaveCount(0)

  // The same page (its address moves only to the chat's own once the chat is saved).
  expect(page.url().replace(/chat\/(?:[0-9a-f-]{36}|chat-[0-9a-z]+-[0-9a-z]+)$/, '')).toBe(
    url.replace(/chat\/(?:[0-9a-f-]{36}|chat-[0-9a-z]+-[0-9a-z]+)$/, ''),
  )
  expect(navigations, 'the page navigated').toEqual([])
  expect(opened, 'a window was opened').toHaveLength(0)
})

test('a Markdown file previewed from a link links on: the dialog opened from it takes the keys', async ({
  page,
}) => {
  const { bubble } = await setUp(page)
  const plan = bubble.getByRole('button', { name: 'the plan - open the file plan.md' })
  await plan.click()
  const outer = page.getByRole('dialog', { name: 'plan.md' })
  await expect(outer).toContainText('Buy what is on the list first.')
  // The Markdown in the preview: its link is a control too, and nothing in it is an <a>.
  const inner = outer.getByRole('button', { name: 'the list - open the file list.md' })
  await expect(outer.locator('a')).toHaveCount(0)
  await inner.click()
  const second = page.getByRole('dialog', { name: 'list.md' })
  await expect(second).toContainText('apples')
  const close = second.getByRole('button', { name: 'Close the preview' })
  await expect(close).toBeFocused()
  // Tab moves on inside the dialog on top - the one below does not pull focus back to itself.
  const inTop = () =>
    page.evaluate(() =>
      document.activeElement?.closest('[role="dialog"]')?.getAttribute('aria-label'),
    )
  await page.keyboard.press('Tab')
  expect(await inTop()).toBe('list.md')
  await expect(close).not.toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(close).toBeFocused()
  // Esc closes the dialog on top only, and focus is back on the link in the one below.
  await page.keyboard.press('Escape')
  await expect(second).toHaveCount(0)
  await expect(outer).toBeVisible()
  await expect(inner).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(outer).toHaveCount(0)
  await expect(plan).toBeFocused()
})

/**
 * Where a link's words are, as plain words and as the control: a link is drawn as its words while
 * its `)` has not arrived, so the control must sit exactly where the words were - the same line
 * boxes, the same height. A `<button>` was one box: a long link jumped to the next line whole.
 */
const wordsVersusLink = (link: ReturnType<Page['locator']>) =>
  link.evaluate((el) => {
    const p = el.closest('p')!
    const at = [...p.querySelectorAll('.awr-filelink')].indexOf(el)
    const twin = p.cloneNode(true) as HTMLElement
    const words = document.createTextNode(el.textContent ?? '')
    twin.querySelectorAll('.awr-filelink')[at].replaceWith(words)
    twin.style.cssText = `position:absolute;visibility:hidden;left:0;top:0;width:${p.clientWidth}px;margin:0`
    p.parentElement!.appendChild(twin)
    const range = document.createRange()
    range.selectNodeContents(words)
    const box = (r: DOMRect, of: DOMRect) => [r.left - of.left, r.top - of.top, r.width]
    const pBox = p.getBoundingClientRect()
    const tBox = twin.getBoundingClientRect()
    const linkRects = [...el.getClientRects()].map((r) => box(r, pBox))
    const wordRects = [...range.getClientRects()].map((r) => box(r, tBox))
    twin.remove()
    return { linkRects, wordRects, height: pBox.height, twinHeight: tBox.height }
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
      await expect(bubble.locator('.awr-filelink')).toHaveCount(6)
      expect(await sidewaysScroll(page)).toBe(0)
      // The long link wraps with the text, exactly where its words would be.
      const long = bubble.getByRole('button', { name: `${LONG} - open the file notes.txt` })
      const where = await wordsVersusLink(long)
      if (size.width < 500) expect(where.linkRects.length, 'lines of the link').toBeGreaterThan(1)
      expect(Math.abs(where.height - where.twinHeight), 'the height of its paragraph').toBeLessThan(
        1,
      )
      expect(where.linkRects.length).toBe(where.wordRects.length)
      where.linkRects.forEach((r, i) =>
        r.forEach((v, k) =>
          expect(Math.abs(v - where.wordRects[i][k]), `line ${i}`).toBeLessThan(1),
        ),
      )
      const dir = process.env.LINKS_RENDERS
      if (dir) await bubble.screenshot({ path: `${dir}/answer-${size.width}.png` })
      await bubble.locator('.awr-filelink').nth(1).click()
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
