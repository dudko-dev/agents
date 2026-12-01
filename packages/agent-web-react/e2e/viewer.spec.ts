import { deflateSync } from 'node:zlib'
import { expect, type Page } from '@playwright/test'
// Runs in the light DOM and in a shadow root (the `shadow` project): `./test.ts`.
import { test } from './test.ts'
import { mockGemini, plan } from './gemini.ts'

/**
 * Pictures open in the page (`ImageViewer`): a thumbnail is a button, the viewer is a modal
 * dialog over the chat - never another window. Mouse, keyboard, touch; a phone.
 */

/** A PNG of one colour, `width` x `height` (the viewer is checked on real sizes). */
const png = (width: number, height: number, rgb: [number, number, number]): Buffer => {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (buf: Buffer) => {
    let c = 0xffffffff
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4)
    head.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const tail = Buffer.alloc(4)
    tail.writeUInt32BE(crc(body))
    return Buffer.concat([head, body, tail])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr.set([8, 2, 0, 0, 0], 8)
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from(rgb))])
  const raw = Buffer.concat(Array.from({ length: height }, () => row))
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const openWithKey = async (page: Page) => {
  await page.goto('/')
  await page.getByPlaceholder('AIza…').fill('AIza-test-key')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
}

/** A message with two pictures attached, answered. */
const sendTwoPictures = async (page: Page) => {
  await mockGemini(page, (c) =>
    c.stage === 'planner' ? plan('Describe the pictures') : { text: 'Two plain pictures.' },
  )
  await openWithKey(page)
  await page.locator('.awr-composer2 input[type=file]').setInputFiles([
    { name: 'wide.png', mimeType: 'image/png', buffer: png(1200, 500, [40, 120, 200]) },
    { name: 'tall.png', mimeType: 'image/png', buffer: png(400, 1100, [200, 90, 40]) },
  ])
  await expect(page.locator('.awr-files .awr-file__thumb')).toHaveCount(2)
  await page.getByRole('textbox', { name: 'Message' }).fill('What is in the pictures?')
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.locator('.awr-msg--assistant .awr-msg__bubble')).toHaveText(
    'Two plain pictures.',
  )
}

const thumbs = (page: Page) => page.locator('.awr-msg--user button[data-awr-image]')
const viewer = (page: Page) => page.getByRole('dialog')
const sideways = (page: Page) =>
  page.evaluate(() =>
    Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
  )
/** The picture is inside the window, whole. */
const expectFitted = async (page: Page) => {
  const box = await viewer(page).locator('.awr-viewer__img').boundingBox()
  const size = page.viewportSize()!
  expect(box!.width).toBeGreaterThan(40)
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.y).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(size.width + 0.5)
  expect(box!.y + box!.height).toBeLessThanOrEqual(size.height + 0.5)
}

test('a picture opens over the chat: click, arrows, Esc, the backdrop, the close button', async ({
  page,
  context,
}) => {
  await sendTwoPictures(page)
  // A thumbnail is a button; no picture is a link to another window.
  await expect(thumbs(page)).toHaveCount(2)
  await expect(page.locator('.awr-msg a[target="_blank"] img')).toHaveCount(0)

  await thumbs(page).first().click()
  const dialog = viewer(page)
  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveAttribute('aria-modal', 'true')
  await expect(dialog).toHaveAccessibleName('wide.png')
  await expect(dialog.locator('.awr-viewer__count')).toHaveText('1 of 2')
  await expectFitted(page)
  // Focus is inside, on Close; the page behind does not scroll.
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused()
  expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe('hidden')

  // Tab stays in the dialog, both ways round.
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press(i % 3 === 2 ? 'Shift+Tab' : 'Tab')
    expect(
      await page.evaluate(() => !!window.e2eDom.active()?.closest('[role="dialog"]')),
      'focus left the dialog',
    ).toBe(true)
  }

  // The other picture of the message: the arrow keys and the buttons, round and round.
  await page.keyboard.press('ArrowRight')
  await expect(dialog).toHaveAccessibleName('tall.png')
  await expect(dialog.locator('.awr-viewer__count')).toHaveText('2 of 2')
  await expectFitted(page)
  await dialog.getByRole('button', { name: 'Next image' }).click()
  await expect(dialog).toHaveAccessibleName('wide.png')
  await dialog.getByRole('button', { name: 'Previous image' }).click()
  await expect(dialog).toHaveAccessibleName('tall.png')
  await page.keyboard.press('ArrowLeft')
  await expect(dialog).toHaveAccessibleName('wide.png')

  // Zoom: at its own size it is bigger than the window, and scrolls inside the dialog.
  const fitted = (await dialog.locator('.awr-viewer__img').boundingBox())!.width
  await dialog.getByRole('button', { name: 'Zoom' }).click()
  await expect(dialog.getByRole('button', { name: 'Zoom' })).toHaveAttribute('aria-pressed', 'true')
  expect((await dialog.locator('.awr-viewer__img').boundingBox())!.width).toBeGreaterThan(fitted)
  expect(await sideways(page), 'the page behind got a sideways scroll').toBe(0)
  await dialog.locator('.awr-viewer__img').click()
  await expect(dialog.getByRole('button', { name: 'Zoom' })).toHaveAttribute(
    'aria-pressed',
    'false',
  )

  // Esc closes, and focus is back on the thumbnail it was opened from.
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(thumbs(page).first()).toBeFocused()
  expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe('')

  // By keyboard: Enter on the second thumbnail opens that one.
  await thumbs(page).nth(1).focus()
  await page.keyboard.press('Enter')
  await expect(dialog).toHaveAccessibleName('tall.png')
  // A click beside the picture (the backdrop) closes.
  await dialog.locator('.awr-viewer__stage').click({ position: { x: 6, y: 6 } })
  await expect(dialog).toHaveCount(0)
  await expect(thumbs(page).nth(1)).toBeFocused()

  // Space opens too; the close button closes.
  await page.keyboard.press('Space')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(dialog).toHaveCount(0)

  // Nothing of all this opened a window.
  expect(context.pages()).toHaveLength(1)
})

test('Download saves the file under its name and opens no window', async ({ page, context }) => {
  await sendTwoPictures(page)
  await thumbs(page).nth(1).click()
  const opened: Page[] = []
  context.on('page', (p) => opened.push(p))
  const url = page.url()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    viewer(page).getByRole('link', { name: 'Download tall.png' }).click(),
  ])
  expect(download.suggestedFilename()).toBe('tall.png')
  expect(opened, 'a window was opened').toHaveLength(0)
  expect(context.pages()).toHaveLength(1)
  expect(page.url(), 'the page navigated').toBe(url)
  // The viewer is still there.
  await expect(viewer(page)).toBeVisible()
})

for (const width of [390, 320]) {
  test.describe(`on a phone, ${width} px`, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 568 }, hasTouch: true })

    test('the viewer fits, its controls are finger-sized, a swipe goes to the next picture', async ({
      page,
    }) => {
      await sendTwoPictures(page)
      // (The demo's own page may be a few pixels wider than a 320 px screen.)
      const before = await sideways(page)
      await thumbs(page).first().tap()
      const dialog = viewer(page)
      await expect(dialog).toBeVisible()
      await expectFitted(page)
      expect(await sideways(page), 'the viewer made the page wider').toBeLessThanOrEqual(before)
      for (const control of await dialog.locator('button, a[href]').all()) {
        const box = (await control.boundingBox())!
        expect(Math.min(box.width, box.height), 'a control under 40 px').toBeGreaterThanOrEqual(40)
        expect(box.x).toBeGreaterThanOrEqual(0)
        expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5)
      }

      // A swipe to the left: the next picture; to the right: back. At a finger's pace: moves
      // sent back to back are a swipe of infinite speed, and the browser's fling after it then
      // takes the next tap to stop itself (no click) - a phone never sees that.
      const cdp = await page.context().newCDPSession(page)
      const swipe = async (from: number, to: number) => {
        const y = 300
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [{ x: from, y }],
        })
        for (let i = 1; i <= 4; i++) {
          await page.waitForTimeout(40)
          await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: [{ x: from + ((to - from) * i) / 4, y }],
          })
        }
        await page.waitForTimeout(40)
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      }
      await swipe(width - 60, 60)
      await expect(dialog).toHaveAccessibleName('tall.png')
      await expectFitted(page)
      await swipe(60, width - 60)
      await expect(dialog).toHaveAccessibleName('wide.png')

      // (What is left of the fling ends first.)
      await page.waitForTimeout(600)
      await dialog.getByRole('button', { name: 'Close' }).tap()
      await expect(dialog).toHaveCount(0)
      expect(await sideways(page)).toBeLessThanOrEqual(before)
    })
  })
}
