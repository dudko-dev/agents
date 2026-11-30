import { devices, type Locator, type Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { connectGoogle, mockGemini, sidewaysScroll } from './providers.ts'

/**
 * The side panels on a phone (Chats on the left, Files on the right) with an iPhone's insets
 * (`Emulation.setSafeAreaInsetsOverride`; a Dynamic Island: 59 px on top, 34 px at the bottom).
 * Reported from an installed iPhone app: the Chats panel's head was tiny, hard to hit and went a
 * little under the status bar. Here: nothing of the app's own chrome is under the top inset - also
 * after the window was panned (what iOS leaves after a keyboard) -, the head is a header bar with
 * 44 px targets that nothing covers, it stays while the list scrolls, the 60th chat is reached
 * and opens, no sideways scroll. What no test here sees is iOS itself (and `display-mode:
 * standalone`, which this Chromium cannot emulate - the app has no rule of its own for it): checked
 * on a device.
 */

const iphone = devices['iPhone 15 Pro']
const INSETS = { top: 59, bottom: 34, left: 0, right: 0 }

const chat = (page: Page) => page.locator('.awr-chat').first()
const sidebar = (page: Page) => chat(page).locator('> .awr-chat__sidebar')
const files = (page: Page) => chat(page).locator('> .awr-chat__files')
const head = (panel: Locator) => panel.locator('.awr-panel__head')

const insets = async (page: Page) => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setSafeAreaInsetsOverride' as never, { insets: INSETS } as never)
  return cdp
}

/** `n` saved chats, newest first ("Chat 1" is the newest), written where the app keeps them. */
const seedChats = (page: Page, n: number) =>
  page.evaluate(async (n) => {
    const db: IDBDatabase = await new Promise((resolve, reject) => {
      const r = indexedDB.open('agent-app-chats', 1)
      r.onupgradeneeded = () => r.result.createObjectStore('chats', { keyPath: 'id' })
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    const tx = db.transaction('chats', 'readwrite')
    const now = Date.now()
    for (let i = 1; i <= n; i++)
      tx.objectStore('chats').put({
        id: `seeded-${i}`,
        title: `Chat ${i}`,
        createdAt: now - i * 60_000,
        updatedAt: now - i * 60_000,
        messages: [
          { id: `u${i}`, role: 'user', content: `Question ${i}`, pending: false },
          { id: `a${i}`, role: 'assistant', content: `Answer ${i}`, pending: false },
        ],
      })
    await new Promise((resolve) => (tx.oncomplete = resolve))
    db.close()
  }, n)

const start = async (page: Page, chats = 0) => {
  await mockGemini(page)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  if (chats) {
    await seedChats(page, chats)
    await page.reload()
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  }
  await insets(page)
}

const rect = (el: Locator) =>
  el.evaluate((node) => {
    const r = node.getBoundingClientRect()
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width }
  })

/** A control's box is at least 44×44, under the top inset, and nothing covers its centre. */
const reachable = async (control: Locator) => {
  const box = await rect(control)
  const height = box.bottom - box.top
  expect(box.width, 'a 44 px target').toBeGreaterThanOrEqual(44)
  expect(height, 'a 44 px target').toBeGreaterThanOrEqual(44)
  expect(box.top, 'under the status bar').toBeGreaterThanOrEqual(INSETS.top)
  expect(
    await control.evaluate((node) => {
      const r = node.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return hit !== null && (hit === node || node.contains(hit))
    }),
    'nothing covers it',
  ).toBe(true)
}

for (const width of [320, 390]) {
  test.describe(`a phone ${width} px wide`, () => {
    test.use({
      viewport: { width, height: iphone.viewport.height },
      userAgent: iphone.userAgent,
      isMobile: true,
      hasTouch: true,
    })

    test('the Chats panel: a header bar clear of the status bar, 44 px targets, the list scrolls under it', async ({
      page,
    }) => {
      await start(page, 60)
      const header = await rect(chat(page).locator('.awr-chat__header'))
      expect(header.top, 'the chat header is under the status bar').toBeGreaterThanOrEqual(
        INSETS.top,
      )
      const opener = page.getByRole('button', { name: 'Show chats' })
      await opener.click()
      const panel = sidebar(page)
      await expect(panel).toBeVisible()
      // The focus went into the panel.
      await expect
        .poll(() => panel.evaluate((el) => el.contains(document.activeElement)))
        .toBe(true)

      // A real header: the chat's header row's height (or more), its line, clear of the bar.
      const bar = await rect(head(panel))
      expect(bar.top).toBeGreaterThanOrEqual(INSETS.top)
      expect(bar.bottom - bar.top).toBeGreaterThanOrEqual(header.bottom - header.top - 1)
      expect(await head(panel).evaluate((el) => getComputedStyle(el).borderBottomStyle)).not.toBe(
        'none',
      )
      // The title at the chat title's size, not smaller.
      const size = (l: Locator) => l.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
      expect(await size(head(panel).locator('.awr-panel__title'))).toBeGreaterThanOrEqual(
        await size(chat(page).locator('.awr-chat__header .awr-chat__title')),
      )
      const newChat = head(panel).getByRole('button', { name: 'New chat' })
      const close = head(panel).getByRole('button', { name: 'Close' })
      await reachable(newChat)
      await reachable(close)
      // The × is in the head row, beside "New chat".
      const [n, c] = [await rect(newChat), await rect(close)]
      expect(Math.abs((n.top + n.bottom) / 2 - (c.top + c.bottom) / 2)).toBeLessThanOrEqual(2)
      expect(c.right).toBeLessThanOrEqual((await rect(panel)).right)

      // A strip of the shaded chat stays beside it (a tap there closes it).
      const panelBox = await rect(panel)
      expect(panelBox.width).toBeLessThanOrEqual(width * 0.88 + 0.5)
      expect(width - panelBox.right).toBeGreaterThan(30)

      // Each row: a 44 px target, its × a 44 px target of its own beside it.
      const first = panel.locator('.awr-history__item').first()
      await reachable(first.locator('.awr-history__open'))
      await reachable(first.getByRole('button', { name: 'Delete the chat: Chat 1' }))

      // 60 chats: the list scrolls, the head does not move, the last one is reached and opens.
      await expect(panel.locator('.awr-history__item')).toHaveCount(60)
      const last = panel.getByRole('button', { name: /^Chat 60\b/ })
      await last.scrollIntoViewIfNeeded()
      expect(await panel.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
      expect(await rect(head(panel))).toEqual(bar)
      expect(await page.evaluate(() => window.scrollY)).toBe(0)
      // The last row clears the home indicator when the list is at its end.
      await panel.evaluate((el) => el.scrollTo(0, el.scrollHeight))
      const lastBox = await rect(last)
      expect(lastBox.bottom).toBeLessThanOrEqual(iphone.viewport.height - INSETS.bottom)
      await reachable(last)
      expect(await sidewaysScroll(page)).toBe(0)
      const tapAt = await last.boundingBox()
      await page.touchscreen.tap(tapAt!.x + tapAt!.width / 2, tapAt!.y + tapAt!.height / 2)
      await expect(panel).toHaveCount(0)
      await expect(page.locator('.awr-msg__bubble', { hasText: 'Question 60' })).toBeVisible()
      // The focus came back to the button that opened the panel.
      await expect(opener).toBeFocused()
    })

    test('the Files panel: the same header bar, its × a 44 px target', async ({ page }) => {
      await start(page)
      await page.getByRole('button', { name: 'Show files' }).click()
      const panel = files(page)
      await expect(panel).toBeVisible()
      const bar = await rect(head(panel))
      expect(bar.top).toBeGreaterThanOrEqual(INSETS.top)
      expect(bar.bottom - bar.top).toBeGreaterThanOrEqual(56)
      await reachable(head(panel).getByRole('button', { name: 'Close' }))
      const panelBox = await rect(panel)
      expect(panelBox.left, 'a strip of the shaded chat beside it').toBeGreaterThan(30)
      expect(await sidewaysScroll(page)).toBe(0)
      await head(panel).getByRole('button', { name: 'Close' }).click()
      await expect(panel).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Show files' })).toBeFocused()
    })
  })
}

test.describe('the window moved under the status bar', () => {
  test.use({
    viewport: iphone.viewport,
    userAgent: iphone.userAgent,
    isMobile: true,
    hasTouch: true,
  })

  test('a pan left after the keyboard (installed: the document taller than the window) is put back', async ({
    page,
  }) => {
    await start(page, 3)
    // As installed on an iPhone: the document is the whole screen, the window shorter by the
    // status bar - so the browser CAN pan it, as it does to show a field above the keyboard.
    await page.evaluate((extra) => {
      document.documentElement.style.height = `${innerHeight + extra}px`
    }, INSETS.top)
    const keyboard = (height: number | undefined) =>
      page.evaluate((h) => {
        const viewport = window.visualViewport!
        if (h === undefined) delete (viewport as unknown as { height?: number }).height
        else Object.defineProperty(viewport, 'height', { configurable: true, get: () => h })
        viewport.dispatchEvent(new Event('resize'))
      }, height)
    await page.getByRole('textbox', { name: 'Message' }).focus()
    await keyboard(iphone.viewport.height - 336)
    await keyboard(undefined)
    await page.getByRole('textbox', { name: 'Message' }).blur()
    // What iOS can leave behind when the keyboard goes: the window panned up.
    await page.evaluate(() => window.scrollTo(0, 25))
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)
    const header = await rect(chat(page).locator('.awr-chat__header'))
    expect(header.top).toBeGreaterThanOrEqual(INSETS.top)

    await page.getByRole('button', { name: 'Show chats' }).click()
    await page.evaluate(() => window.scrollTo(0, 25))
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)
    await reachable(head(sidebar(page)).getByRole('button', { name: 'New chat' }))
    await reachable(head(sidebar(page)).getByRole('button', { name: 'Close' }))
  })
})
