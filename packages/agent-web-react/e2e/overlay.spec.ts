import { expect, test, type Page } from '@playwright/test'

// A side panel on a narrow chat lies over the transcript. A tap on the chat beside it (the
// shade), Esc or the × closes it; before this the × was the only way out, and a tap beside the
// panel did nothing (reported from an installed PWA on a phone). The demo's chat column is
// narrow even on a wide screen; the wide case (no shade, Esc leaves the panels) is in
// apps/app/e2e/overlay.spec.ts.

const openWithKey = async (page: Page) => {
  await page.goto('/')
  await page.getByPlaceholder('AIza…').fill('AIza-test-key')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
}

const chat = (page: Page) => page.locator('.awr-chat').first()

/** A point on the shade: inside the chat, beside the open panel. */
const besidePanel = async (page: Page, side: 'left' | 'right') => {
  const box = await chat(page).boundingBox()
  const panel = await chat(page)
    .locator(side === 'right' ? '> .awr-chat__sidebar' : '> .awr-chat__files')
    .boundingBox()
  if (!box || !panel) throw new Error('no chat or no panel on the page')
  const x =
    side === 'right' ? (panel.x + panel.width + box.x + box.width) / 2 : (box.x + panel.x) / 2
  return { x, y: box.y + box.height / 2 }
}

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('a tap beside the chats panel closes it, and so does Esc', async ({ page }) => {
    await openWithKey(page)
    const sidebar = chat(page).locator('> .awr-chat__sidebar')
    const scrim = chat(page).locator('> .awr-chat__scrim')
    await expect(sidebar).toHaveCount(0)
    await expect(scrim).toHaveCount(0)

    await page.getByRole('button', { name: 'Show chats' }).click()
    await expect(sidebar).toBeVisible()
    await expect(scrim).toBeVisible()
    const at = await besidePanel(page, 'right')
    await page.touchscreen.tap(at.x, at.y)
    await expect(sidebar).toHaveCount(0)
    await expect(scrim).toHaveCount(0)
    // The tap only closed the panel: nothing under the shade took it.
    await expect(page.getByRole('textbox', { name: 'Message' })).not.toBeFocused()

    await page.getByRole('button', { name: 'Show chats' }).click()
    await expect(sidebar).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(sidebar).toHaveCount(0)
    await expect(scrim).toHaveCount(0)

    // The × still closes it.
    await page.getByRole('button', { name: 'Show chats' }).click()
    await sidebar.getByRole('button', { name: 'Close' }).click()
    await expect(sidebar).toHaveCount(0)
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBe(0)
  })

  test('a tap beside the files panel closes it', async ({ page }) => {
    await openWithKey(page)
    const files = chat(page).locator('> .awr-chat__files')
    await page.getByRole('button', { name: 'Show files' }).click()
    await expect(files).toBeVisible()
    const at = await besidePanel(page, 'left')
    await page.touchscreen.tap(at.x, at.y)
    await expect(files).toHaveCount(0)
    await expect(chat(page).locator('> .awr-chat__scrim')).toHaveCount(0)
  })
})
