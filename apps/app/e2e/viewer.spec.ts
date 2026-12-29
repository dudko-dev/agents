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
 * A picture in the chat opens IN THE APP (the React package's image viewer), never in another
 * window: in the installed app a new window is the browser. The picture the assistant made and
 * the one the person attached; under the site's Content-Security-Policy with `test:e2e:site`
 * (a `blob:` / `data:` image, a download by a link - no script or style of its own).
 */

const png64 = Buffer.from(discPng(256)).toString('base64')
const script = (c: GeminiCall): GeminiReply =>
  c.model.includes('image')
    ? { image: png64 }
    : c.stage === 'planner'
      ? plan('Make the picture')
      : c.stage === 'executor'
        ? c.functionResponses.length === 0
          ? { call: { name: 'generate_image', args: { prompt: 'A red disc on white' } } }
          : { text: 'Made.' }
        : { text: 'Here is your picture.' }

const start = async (page: Page) => {
  await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
}
const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
/** A turn with a picture attached and a picture made: two pictures in two messages. */
const makePicture = async (page: Page) => {
  await start(page)
  await page
    .locator('.awr-composer2 input[type="file"]')
    .setInputFiles({ name: 'disc.png', mimeType: 'image/png', buffer: Buffer.from(discPng(96)) })
  await expect(page.locator('.awr-files .awr-file__name')).toHaveText(['disc.png'])
  await send(page, 'Draw a red disc like this one')
  await expect(page.locator('.awr-msg--assistant .awr-msg__bubble').last()).toHaveText(
    'Here is your picture.',
  )
  const made = page.locator('.awr-msg--assistant button[data-awr-image]')
  await expect(made).toHaveCount(1)
  await expect
    .poll(() => made.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBe(256)
  return made
}
const viewer = (page: Page) => page.getByRole('dialog')
const expectFitted = async (page: Page) => {
  const shown = viewer(page).locator('img.awr-viewer__img')
  // It has no size until it is loaded.
  await expect
    .poll(() => shown.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0)
  const box = (await shown.boundingBox())!
  const size = page.viewportSize()!
  expect(box.width).toBeGreaterThan(40)
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(size.width + 0.5)
  expect(box.y + box.height).toBeLessThanOrEqual(size.height + 0.5)
}

test('the picture the assistant made opens over the chat, is downloaded as a file, and no window opens', async ({
  page,
  context,
}) => {
  const made = await makePicture(page)
  const opened: Page[] = []
  context.on('page', (p) => opened.push(p))
  // No picture in the chat is a link to another window.
  await expect(page.locator('.awr-chat__body a[target="_blank"] img')).toHaveCount(0)

  await made.click()
  const dialog = viewer(page)
  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveAttribute('aria-modal', 'true')
  await expect(dialog).toHaveAccessibleName(/^image-[\w-]+\.png$/)
  // It is the picture, drawn as an <img> (and only that: no frame, no object, no markup).
  const shown = dialog.locator('img.awr-viewer__img')
  await expect.poll(() => shown.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(256)
  await expect(dialog.locator('iframe, object, embed, svg image')).toHaveCount(0)
  await expectFitted(page)
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused()
  // One picture in this message: nothing to go through.
  await expect(dialog.getByRole('button', { name: 'Next picture' })).toHaveCount(0)

  // Download: the file, under its name; the page stays, nothing opens.
  const url = page.url()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('link', { name: /^Download image-/ }).click(),
  ])
  expect(download.suggestedFilename()).toMatch(/^image-[\w-]+\.png$/)
  // The same page (its address moves only to the chat's own once the chat is saved).
  expect(page.url().replace(/chat\/(?:[0-9a-f-]{36}|chat-[0-9a-z]+-[0-9a-z]+)$/, '')).toBe(
    url.replace(/chat\/(?:[0-9a-f-]{36}|chat-[0-9a-z]+-[0-9a-z]+)$/, ''),
  )

  // Full size and back.
  const zoom = dialog.getByRole('button', { name: 'Full size' })
  await zoom.click()
  await expect(zoom).toHaveAttribute('aria-pressed', 'true')
  await zoom.click()
  await expect(zoom).toHaveAttribute('aria-pressed', 'false')

  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(made).toBeFocused()

  // The attached picture, by keyboard; a click beside it closes.
  const attached = page.locator('.awr-msg--user button[data-awr-image]')
  await attached.focus()
  await page.keyboard.press('Enter')
  await expect(dialog).toHaveAccessibleName('disc.png')
  await dialog.locator('.awr-viewer__stage').click({ position: { x: 5, y: 5 } })
  await expect(dialog).toHaveCount(0)
  await expect(attached).toBeFocused()

  expect(opened, 'a window was opened').toHaveLength(0)
  expect(context.pages()).toHaveLength(1)
})

test('a picture previewed in Files opens over the chat the same way', async ({ page, context }) => {
  await makePicture(page)
  const opened: Page[] = []
  context.on('page', (p) => opened.push(p))
  await page.getByRole('button', { name: 'Show files' }).click()
  const files = page.locator('.awr-chat__files')
  await files.locator('.awr-filelist__item[data-path^="/media/image-"] .awr-filelist__open').click()
  const preview = files.locator('.awr-filepreview button[data-awr-image]')
  await expect(preview).toHaveCount(1)
  await expect(files.locator('.awr-filepreview a[target="_blank"]')).toHaveCount(0)
  await preview.click()
  const dialog = viewer(page)
  await expect(dialog).toHaveAccessibleName(/^image-[\w-]+\.png$/)
  await expect
    .poll(() =>
      dialog.locator('img.awr-viewer__img').evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBe(256)
  await expectFitted(page)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(preview).toBeFocused()
  expect(opened, 'a window was opened').toHaveLength(0)
})

for (const size of [
  { width: 390, height: 844 },
  { width: 320, height: 568 },
]) {
  test.describe(`a phone, ${size.width} px`, () => {
    test.use({ viewport: size, hasTouch: true, isMobile: true })

    test('the viewer fits the screen, its controls are 40 px, nothing scrolls sideways', async ({
      page,
    }) => {
      const made = await makePicture(page)
      await made.tap()
      const dialog = viewer(page)
      await expect(dialog).toBeVisible()
      await expectFitted(page)
      expect(await sidewaysScroll(page)).toBe(0)
      const controls = await dialog.locator('button, a[href]').all()
      expect(controls.length).toBeGreaterThanOrEqual(3)
      for (const control of controls) {
        const box = (await control.boundingBox())!
        expect(Math.min(box.width, box.height), 'a control under 40 px').toBeGreaterThanOrEqual(40)
        expect(box.x).toBeGreaterThanOrEqual(0)
        expect(box.x + box.width).toBeLessThanOrEqual(size.width + 0.5)
      }
      // It covers the chat: the composer behind it cannot be reached.
      expect(
        await page.evaluate(() => {
          const el = document.elementFromPoint(innerWidth / 2, innerHeight - 30)
          return Boolean(el?.closest('[role="dialog"]'))
        }),
      ).toBe(true)
      await dialog.getByRole('button', { name: 'Close' }).tap()
      await expect(dialog).toHaveCount(0)
      expect(await sidewaysScroll(page)).toBe(0)
    })
  })
}
