import { expect, test, type Locator, type Page } from '@playwright/test'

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

/** `n` saved chats in the demo's notes tab ("Chat 1" the newest), then the page again. */
const seedChats = async (page: Page, n: number) => {
  await page.evaluate(async (n) => {
    const db: IDBDatabase = await new Promise((resolve, reject) => {
      const r = indexedDB.open('agent-web-demo-chats-notes', 1)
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
  await page.reload()
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
}

const rect = (el: Locator) =>
  el.evaluate((node) => {
    const r = node.getBoundingClientRect()
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }
  })

/** At least 44×44 and nothing over its centre (`elementFromPoint` finds it). */
const reachable = async (control: Locator) => {
  const box = await rect(control)
  expect(box.right - box.left).toBeGreaterThanOrEqual(44)
  expect(box.bottom - box.top).toBeGreaterThanOrEqual(44)
  expect(
    await control.evaluate((node) => {
      const r = node.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return hit !== null && (hit === node || node.contains(hit))
    }),
  ).toBe(true)
}

// The panels' heads on a phone (reported from an iPhone: tiny, dim, hard to hit): a header bar
// with 44 px targets, the × in its row, the head staying while the list scrolls, the focus moved
// into the panel and back.
for (const width of [320, 390]) {
  test.describe(`phone ${width} px: the side panels' heads`, () => {
    test.use({ viewport: { width, height: 760 }, hasTouch: true, isMobile: true })

    test('Chats: 44 px targets in a header bar that stays while 60 chats scroll', async ({
      page,
    }) => {
      await openWithKey(page)
      await seedChats(page, 60)
      const opener = page.getByRole('button', { name: 'Show chats' })
      await opener.click()
      const panel = chat(page).locator('> .awr-chat__sidebar')
      const head = panel.locator('.awr-panel__head')
      await expect(panel).toBeVisible()
      await expect
        .poll(() => panel.evaluate((el) => el.contains(document.activeElement)))
        .toBe(true)

      const newChat = head.getByRole('button', { name: 'New chat' })
      const close = head.getByRole('button', { name: 'Close' })
      await reachable(newChat)
      await reachable(close)
      const [n, c] = [await rect(newChat), await rect(close)]
      expect(Math.abs(n.top + n.bottom - c.top - c.bottom) / 2).toBeLessThanOrEqual(2)
      const bar = await rect(head)
      expect(bar.bottom - bar.top).toBeGreaterThanOrEqual(56)
      const panelBox = await rect(panel)
      expect(panelBox.right - panelBox.left).toBeLessThanOrEqual(width * 0.88 + 0.5)

      const first = panel.locator('.awr-history__item').first()
      await reachable(first.locator('.awr-history__open'))
      await reachable(first.getByRole('button', { name: 'Delete chat: Chat 1' }))

      await expect(panel.locator('.awr-history__item')).toHaveCount(60)
      await panel.evaluate((el) => el.scrollTo(0, el.scrollHeight))
      expect(await panel.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
      expect(await rect(head)).toEqual(bar)
      const last = panel.getByRole('button', { name: /^Chat 60\b/ })
      // (The demo's page is taller than the phone: bring the end of the panel on the screen.)
      await last.scrollIntoViewIfNeeded()
      await reachable(last)
      // Nothing of the panel is past the screen's edge. (The page's own sideways scroll is not
      // checked at 320 here: the demo's tab bar is wider than that, panels or not - the app's
      // e2e/side-panels.spec.ts checks the whole page at 320 and 390.)
      for (const el of [panel, head, last])
        expect((await rect(el)).right).toBeLessThanOrEqual(width + 0.5)
      await last.tap()
      await expect(panel).toHaveCount(0)
      await expect(page.locator('.awr-msg__bubble', { hasText: 'Question 60' })).toBeVisible()
      await expect(opener).toBeFocused()
    })

    test('Files: the × a 44 px target in the head row; Esc gives the focus back', async ({
      page,
    }) => {
      await openWithKey(page)
      const opener = page.getByRole('button', { name: 'Show files' })
      await opener.click()
      const panel = chat(page).locator('> .awr-chat__files')
      await expect(panel).toBeVisible()
      await reachable(panel.locator('.awr-panel__head').getByRole('button', { name: 'Close' }))
      await page.keyboard.press('Escape')
      await expect(panel).toHaveCount(0)
      await expect(opener).toBeFocused()
    })
  })
}
