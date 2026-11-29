import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { connectGoogle, mockGemini, sidewaysScroll } from './providers.ts'

/**
 * The chats and files panels on a phone lie over the chat. A tap on the shaded chat beside an
 * open one, Esc or its × closes it (reported from the installed app on a phone: the × was the
 * only way out). On a wide screen they sit beside the chat, with no shade.
 */

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const chat = (page: Page) => page.locator('.awr-chat').first()
const sidebar = (page: Page) => chat(page).locator('> .awr-chat__sidebar')
const files = (page: Page) => chat(page).locator('> .awr-chat__files')
const scrim = (page: Page) => chat(page).locator('> .awr-chat__scrim')

const start = async (page: Page) => {
  await mockGemini(page)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(composer(page)).toBeVisible()
}

/** A point on the shade: inside the chat, halfway between the open panel and the chat's edge. */
const besidePanel = async (page: Page, panel: 'chats' | 'files') => {
  const box = await chat(page).boundingBox()
  const open = await (panel === 'chats' ? sidebar(page) : files(page)).boundingBox()
  if (!box || !open) throw new Error('no chat or no open panel')
  const x = panel === 'chats' ? (open.x + open.width + box.x + box.width) / 2 : (box.x + open.x) / 2
  return { x, y: box.y + box.height / 2 }
}

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('a tap beside the chats panel closes it; so do Esc and the ×', async ({ page }) => {
    await start(page)
    await expect(sidebar(page)).toHaveCount(0)
    await expect(scrim(page)).toHaveCount(0)

    await page.getByRole('button', { name: 'Show chats' }).click()
    await expect(sidebar(page)).toBeVisible()
    await expect(scrim(page)).toBeVisible()
    const at = await besidePanel(page, 'chats')
    await page.touchscreen.tap(at.x, at.y)
    await expect(sidebar(page)).toHaveCount(0)
    await expect(scrim(page)).toHaveCount(0)
    // The tap only closed the panel: the composer under the shade did not take it.
    await expect(composer(page)).not.toBeFocused()

    await page.getByRole('button', { name: 'Show chats' }).click()
    await expect(sidebar(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(sidebar(page)).toHaveCount(0)

    await page.getByRole('button', { name: 'Show chats' }).click()
    await sidebar(page).getByRole('button', { name: 'Close' }).click()
    await expect(sidebar(page)).toHaveCount(0)
    expect(await sidewaysScroll(page)).toBe(0)
  })

  test('a tap beside the files panel closes it', async ({ page }) => {
    await start(page)
    await page.getByRole('button', { name: 'Show files' }).click()
    await expect(files(page)).toBeVisible()
    await expect(scrim(page)).toBeVisible()
    const at = await besidePanel(page, 'files')
    await page.touchscreen.tap(at.x, at.y)
    await expect(files(page)).toHaveCount(0)
    await expect(scrim(page)).toHaveCount(0)
  })
})

test('a wide screen: the panels sit beside the chat, with no shade, and Esc leaves them', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 860 })
  await start(page)
  await expect(chat(page)).not.toHaveClass(/awr-chat--narrow/)
  await expect(sidebar(page)).toBeVisible()
  await page.getByRole('button', { name: 'Show files' }).click()
  await expect(files(page)).toBeVisible()
  await expect(scrim(page)).toHaveCount(0)
  await composer(page).click()
  await page.keyboard.press('Escape')
  await expect(sidebar(page)).toBeVisible()
  await expect(files(page)).toBeVisible()
})
