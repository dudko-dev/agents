import { expect, type Locator, type Page } from '@playwright/test'
// Runs in the light DOM and in a shadow root (the `shadow` project): `./test.ts`.
import { test } from './test.ts'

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
  const drawer = chat(page).locator(
    side === 'right' ? '> .awr-chat__sidebar' : '> .awr-chat__files',
  )
  // Where it stops, not where it is while it slides in: measured mid-way, "beside" is on it.
  await drawer.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
  const panel = await drawer.boundingBox()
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
      await page.evaluate(() =>
        Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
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

/** The panel's entrance (it slides in: styles.css, "Motion") over - its geometry read at rest. */
const settled = (panel: Locator) =>
  panel.evaluate((node) =>
    Promise.all(
      node
        .getAnimations({ subtree: true })
        .filter((a) => a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => null)),
    ),
  )

/** At least 44×44 and nothing over its centre (`elementFromPoint` finds it). */
const reachable = async (control: Locator) => {
  const box = await rect(control)
  expect(box.right - box.left).toBeGreaterThanOrEqual(44)
  expect(box.bottom - box.top).toBeGreaterThanOrEqual(44)
  expect(
    await control.evaluate((node) => {
      const r = node.getBoundingClientRect()
      const hit = window.e2eDom.at(r.left + r.width / 2, r.top + r.height / 2)
      return hit !== null && (hit === node || node.contains(hit))
    }),
  ).toBe(true)
}

/** The chat behind the shade takes no focus and no tap while a panel lies over it. */
const mainInert = (page: Page) =>
  chat(page)
    .locator('> .awr-chat__main')
    .evaluate((el) => el.hasAttribute('inert'))

// The panels' heads on a phone (reported from an iPhone: tiny, dim, hard to hit): a header bar
// with 44 px targets, the × in its row, the head staying while the panel scrolls, the focus moved
// into the panel (the chat behind it inert) and back to the button that opened it.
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
      await settled(panel)
      await expect(page.getByRole('complementary', { name: 'Chats' })).toBeFocused()
      expect(await mainInert(page)).toBe(true)

      const newChat = head.getByRole('button', { name: 'New chat' })
      const close = head.getByRole('button', { name: 'Close' })
      await reachable(newChat)
      await reachable(close)
      const [n, c] = [await rect(newChat), await rect(close)]
      expect(Math.abs(n.top + n.bottom - c.top - c.bottom) / 2).toBeLessThanOrEqual(2)
      await expect(panel.locator('.awr-chat__closeside')).toHaveCount(1)
      const bar = await rect(head)
      expect(bar.bottom - bar.top).toBeGreaterThanOrEqual(56)
      const panelBox = await rect(panel)
      expect(panelBox.right - panelBox.left).toBeLessThanOrEqual(width * 0.88 + 0.5)
      // What a host's `slots.sidebar` holds lays out as on a wide chat: the panel is a flex column.
      expect(await panel.evaluate((el) => getComputedStyle(el).flexDirection)).toBe('column')

      const first = panel.locator('.awr-history__item').first()
      const row = first.locator('.awr-history__open')
      const remove = first.getByRole('button', { name: 'Delete chat: Chat 1' })
      await reachable(row)
      await reachable(remove)
      // A gap between the row and its ×: a tap a little off the row deletes nothing.
      expect((await rect(remove)).left - (await rect(row)).right).toBeGreaterThanOrEqual(6)

      await expect(panel.locator('.awr-history__item')).toHaveCount(60)
      await panel.evaluate((el) => el.scrollTo(0, el.scrollHeight))
      expect(await panel.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
      expect(await rect(head)).toEqual(bar)

      // A row the focus moves to is never left under the head (a keyboard going back up).
      const hidden = await panel.evaluate((el) => {
        const headBottom = el.querySelector('.awr-panel__head')!.getBoundingClientRect().bottom
        const rows = [...el.querySelectorAll<HTMLElement>('.awr-history__open')]
        return rows.filter((r) => r.getBoundingClientRect().bottom <= headBottom).length
      })
      expect(hidden, 'rows scrolled under the head').toBeGreaterThan(1)
      const under = panel.locator('.awr-history__open').nth(hidden - 1)
      await under.focus()
      expect((await rect(under)).top).toBeGreaterThanOrEqual((await rect(head)).bottom - 0.5)

      const last = panel.getByRole('button', { name: /^Chat 60\b/ })
      await panel.evaluate((el) => el.scrollTo(0, el.scrollHeight))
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
      expect(await mainInert(page)).toBe(false)
    })

    test('Chats: the head stays over what a host adds under the list; a slot keeps its own look', async ({
      page,
    }) => {
      await openWithKey(page)
      await seedChats(page, 3)
      await page.getByRole('button', { name: 'Show chats' }).click()
      const panel = chat(page).locator('> .awr-chat__sidebar')
      await expect(panel).toBeVisible()
      await settled(panel)
      const bar = await rect(panel.locator('> .awr-history > .awr-panel__head'))
      // What `slots.sidebar` holds (in its `.awr-chat__slot`, as <AgentChat> draws it): a tall
      // block, and a panel of the host's own with a head of the package's class.
      await panel.evaluate((el) => {
        const make = (className: string, text = '') => {
          const node = document.createElement('div')
          node.className = className
          node.textContent = text
          return node
        }
        const slot = make('awr-chat__slot')
        const own = make('awr-history')
        own.append(make('awr-panel__head', 'Host'))
        const tall = make('host-part', "The host's own part")
        tall.style.height = '1600px'
        // A flex item of the panel's column, as on a wide chat: kept at its height.
        tall.style.flex = 'none'
        slot.append(own, tall)
        el.append(slot)
      })
      await panel.evaluate((el) => el.scrollTo(0, el.scrollHeight))
      const listEnd = (await rect(panel.locator('> .awr-history > .awr-history__list'))).bottom
      expect(listEnd, 'the list is scrolled past (else this proves nothing)').toBeLessThan(
        bar.bottom,
      )
      expect(await rect(panel.locator('> .awr-history > .awr-panel__head'))).toEqual(bar)
      // The slot's own head is not made a sticky header bar.
      expect(
        await panel
          .locator('.awr-chat__slot .awr-panel__head')
          .evaluate((el) => [getComputedStyle(el).position, getComputedStyle(el).minHeight]),
      ).toEqual(['static', '0px'])
    })

    test('Files: the head over 30 files and a preview that keeps its height; Esc gives the focus back', async ({
      page,
    }) => {
      await openWithKey(page)
      const opener = page.getByRole('button', { name: 'Show files' })
      await opener.click()
      const panel = chat(page).locator('> .awr-chat__files')
      await expect(panel).toBeVisible()
      await settled(panel)
      await expect(page.getByRole('complementary', { name: 'Files' })).toBeFocused()
      const head = panel.locator('.awr-panel__head')
      await reachable(head.getByRole('button', { name: 'Close' }))
      await reachable(head.getByRole('button', { name: 'Upload' }))
      await expect(panel.locator('.awr-chat__closeside')).toHaveCount(1)
      await panel.locator('input[type="file"]').setInputFiles([
        ...Array.from({ length: 30 }, (_, i) => ({
          name: `note-${String(i + 1).padStart(2, '0')}.txt`,
          mimeType: 'text/plain',
          buffer: Buffer.from(`Note ${i + 1}`),
        })),
        {
          name: 'long.txt',
          mimeType: 'text/plain',
          buffer: Buffer.from(Array.from({ length: 400 }, (_, i) => `Line ${i + 1}`).join('\n')),
        },
      ])
      await expect(panel.locator('.awr-filelist__item')).toHaveCount(31)
      const bar = await rect(head)
      const row = panel.locator('.awr-filelist__item').first()
      await reachable(row.locator('.awr-filelist__open'))
      await reachable(row.getByRole('button', { name: /^Delete / }))
      await panel.locator('.awr-filelist__open').filter({ hasText: 'long.txt' }).click()
      const preview = panel.locator('.awr-filepreview')
      await expect(preview).toBeVisible()
      // The preview is half the panel: not as tall as its text (its wrapper stepped aside, so
      // the panel is what 50% is of), and not squeezed by the 30 rows above it.
      const half = (await panel.evaluate((el) => el.clientHeight)) / 2
      const tall = await preview.evaluate((el) => el.getBoundingClientRect().height)
      expect(tall).toBeLessThanOrEqual(half + 1)
      expect(tall).toBeGreaterThanOrEqual(half - 2)
      await panel.evaluate((el) => el.scrollTo(0, el.scrollHeight))
      expect(await panel.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
      expect(await rect(head)).toEqual(bar)
      await page.keyboard.press('Escape')
      await expect(panel).toHaveCount(0)
      await expect(opener).toBeFocused()
    })
  })
}

// A wide chat: the side panels beside the transcript, no shade - and no × (it closes an overlay;
// `.awr-iconbtn`, later in the sheet, once showed it here). The demo's chat is wide when it is the
// page's one column (under 900 px) and at least 760 px.
test.describe('a wide chat', () => {
  test.use({ viewport: { width: 880, height: 900 } })

  test('the open chats panel has no ×; at 1280 neither', async ({ page }) => {
    await openWithKey(page)
    await expect(chat(page)).not.toHaveClass(/awr-chat--narrow/)
    const panel = chat(page).locator('> .awr-chat__sidebar')
    await expect(panel).toBeVisible()
    await expect(panel.getByRole('button', { name: 'New chat' })).toBeVisible()
    await expect(panel.locator('.awr-chat__closeside')).toHaveCount(1)
    await expect(panel.locator('.awr-chat__closeside')).toBeHidden()
    await expect(chat(page).locator('> .awr-chat__scrim')).toHaveCount(0)
    await page.setViewportSize({ width: 1280, height: 900 })
    await expect(page.locator('.awr-chat__closeside:visible')).toHaveCount(0)
  })
})
