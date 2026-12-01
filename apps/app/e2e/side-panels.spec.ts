import { devices, type Locator, type Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { atRest, connectGoogle, mockGemini, sidewaysScroll } from './providers.ts'

/**
 * The side panels on a phone (Chats on the left, Files on the right) and the window they are in,
 * with an iPhone's insets (`Emulation.setSafeAreaInsetsOverride`; a Dynamic Island: 59 px on top,
 * 34 px at the bottom). Reported from an installed iPhone app: the Chats panel's head was tiny,
 * hard to hit and went a little under the status bar.
 *
 * Here: the head is a header bar with 44 px targets that nothing covers, it stays while the
 * panel scrolls (60 chats; 30 files, an HTML preview and the workspace's buttons), the 60th chat
 * is reached and opens, the focus moves into the panel, the chat behind it is inert, and the focus
 * goes back to the button that opened it - never to the message box. And the window, in the two
 * states an installed iPhone app is in: drawn UNDER the status bar (a top inset, the document the
 * window) and drawn BELOW it (no inset, `100dvh` - as we read the report - the whole screen, taller
 * than the window by the bar): in both nothing is under the top inset and nothing is cut at the
 * bottom, also after a pan; the pages still scroll as documents.
 *
 * What no test here sees is iOS itself: `100dvh` and `innerHeight` of a real installed copy are
 * modelled (the probe app.css measures and the document's height), `display-mode: standalone`
 * cannot be emulated by this Chromium. To be checked on a device: the owner's iPhone.
 */

const iphone = devices['iPhone 15 Pro']
const INSETS = { top: 59, bottom: 34, left: 0, right: 0 }
/** The page starts below the status bar (`black`): no top inset. */
const BELOW_BAR = { top: 0, bottom: 34, left: 0, right: 0 }
/** The status bar's height over a window that starts below it. */
const STATUS_BAR = 54
type Insets = typeof INSETS

const chat = (page: Page) => page.locator('.awr-chat').first()
const sidebar = (page: Page) => chat(page).locator('> .awr-chat__sidebar')
const files = (page: Page) => chat(page).locator('> .awr-chat__files')
const head = (panel: Locator) => panel.locator('.awr-panel__head')

const insets = async (page: Page, value: Insets = INSETS) => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: value })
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

const start = async (page: Page, chats = 0, value: Insets = INSETS) => {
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
  await insets(page, value)
}

const rect = (el: Locator) =>
  el.evaluate((node) => {
    const r = node.getBoundingClientRect()
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width }
  })

/** A control's box is at least 44×44, under the top inset, and nothing covers its centre. */
const reachable = async (control: Locator, top = INSETS.top) => {
  const box = await rect(control)
  const height = box.bottom - box.top
  expect(box.width, 'a 44 px target').toBeGreaterThanOrEqual(44)
  expect(height, 'a 44 px target').toBeGreaterThanOrEqual(44)
  expect(box.top, 'under the status bar').toBeGreaterThanOrEqual(top)
  expect(
    await control.evaluate((node) => {
      const r = node.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return hit !== null && (hit === node || node.contains(hit))
    }),
    'nothing covers it',
  ).toBe(true)
}

/** The chat behind the shade takes no focus and no tap while a panel lies over it. */
const mainInert = (page: Page) =>
  chat(page)
    .locator('> .awr-chat__main')
    .evaluate((el) => el.hasAttribute('inert'))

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
      await atRest(page)
      // The focus went into the panel, which is named; the chat behind it is inert.
      await expect(page.getByRole('complementary', { name: 'Chats' })).toBeFocused()
      expect(await mainInert(page)).toBe(true)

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
      // The × is in the head row, beside "New chat" - and the only one.
      const [n, c] = [await rect(newChat), await rect(close)]
      expect(Math.abs((n.top + n.bottom) / 2 - (c.top + c.bottom) / 2)).toBeLessThanOrEqual(2)
      expect(c.right).toBeLessThanOrEqual((await rect(panel)).right)
      await expect(panel.locator('.awr-chat__closeside')).toHaveCount(1)

      // A strip of the shaded chat stays beside it (a tap there closes it).
      const panelBox = await rect(panel)
      expect(panelBox.width).toBeLessThanOrEqual(width * 0.88 + 0.5)
      expect(width - panelBox.right).toBeGreaterThan(30)

      // Each row: a 44 px target, its × a 44 px target of its own, a gap away from it.
      const first = panel.locator('.awr-history__item').first()
      const row = first.locator('.awr-history__open')
      const remove = first.getByRole('button', { name: 'Delete the chat: Chat 1' })
      await reachable(row)
      await reachable(remove)
      expect((await rect(remove)).left - (await rect(row)).right).toBeGreaterThanOrEqual(6)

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

      // A row the focus moves to is never left under the head (a keyboard going back up).
      const hidden = await panel.evaluate((el) => {
        const headBottom = el.querySelector('.awr-panel__head')!.getBoundingClientRect().bottom
        const rows = [...el.querySelectorAll<HTMLElement>('.awr-history__open')]
        return rows.filter((r) => r.getBoundingClientRect().bottom <= headBottom).length
      })
      expect(hidden, 'rows scrolled under the head').toBeGreaterThan(1)
      const under = panel.locator('.awr-history__open').nth(hidden - 1)
      await under.focus()
      expect((await rect(under)).top).toBeGreaterThanOrEqual((await rect(head(panel))).bottom - 0.5)

      await panel.evaluate((el) => el.scrollTo(0, el.scrollHeight))
      const tapAt = await last.boundingBox()
      await page.touchscreen.tap(tapAt!.x + tapAt!.width / 2, tapAt!.y + tapAt!.height / 2)
      await expect(panel).toHaveCount(0)
      await expect(page.locator('.awr-msg__bubble', { hasText: 'Question 60' })).toBeVisible()
      // The focus came back to the button that opened the panel; the chat is no longer inert.
      await expect(opener).toBeFocused()
      expect(await mainInert(page)).toBe(false)
    })

    test('the focus goes back to the button, never to the message box (iOS would raise the keyboard)', async ({
      page,
    }) => {
      await start(page, 3)
      const box = page.getByRole('textbox', { name: 'Message' })
      const opener = page.getByRole('button', { name: 'Show chats' })
      // As in Safari: the message box has the focus and a tap on the button does not take it.
      await box.focus()
      await opener.evaluate((el) => el.dispatchEvent(new MouseEvent('click', { bubbles: true })))
      const panel = sidebar(page)
      await expect(panel).toBeVisible()
      await atRest(page)
      await expect(page.getByRole('complementary', { name: 'Chats' })).toBeFocused()
      // Tab stays out of the chat behind the shade.
      for (let i = 0; i < 4; i++) {
        await page.keyboard.press('Shift+Tab')
        expect(
          await page.evaluate(() =>
            Boolean(document.activeElement?.closest('.awr-chat > .awr-chat__main')),
          ),
          'the focus went behind the shade',
        ).toBe(false)
      }
      await page.keyboard.press('Escape')
      await expect(panel).toHaveCount(0)
      await expect(box).not.toBeFocused()
      await expect(opener).toBeFocused()
    })

    test('the Files panel: the same header bar, its head over the list, the preview and the workspace buttons', async ({
      page,
    }) => {
      await start(page)
      const opener = page.getByRole('button', { name: 'Show files' })
      await opener.click()
      const panel = files(page)
      await expect(panel).toBeVisible()
      await atRest(page)
      await expect(page.getByRole('complementary', { name: 'Files' })).toBeFocused()
      // 30 files and an HTML page; its preview under the list, the workspace's buttons under it.
      await page.getByTestId('workspace-upload').setInputFiles([
        ...Array.from({ length: 30 }, (_, i) => ({
          name: `note-${String(i + 1).padStart(2, '0')}.txt`,
          mimeType: 'text/plain',
          buffer: Buffer.from(`Note ${i + 1}`),
        })),
        {
          name: 'page.html',
          mimeType: 'text/html',
          buffer: Buffer.from('<h1>A page</h1><p>Its text.</p>'),
        },
      ])
      await expect(panel.locator('.awr-filelist__item')).toHaveCount(31)
      await panel.locator('.awr-filelist__open').filter({ hasText: 'page.html' }).click()
      await expect(panel.locator('.workspace__html')).toBeVisible()

      const bar = await rect(head(panel))
      expect(bar.top).toBeGreaterThanOrEqual(INSETS.top)
      expect(bar.bottom - bar.top).toBeGreaterThanOrEqual(56)
      await reachable(head(panel).getByRole('button', { name: 'Close' }))
      // One ×: the app's panel draws the one it is given in its head, none goes in the corner.
      await expect(panel.locator('.awr-chat__closeside')).toHaveCount(1)
      await panel.evaluate((el) => el.scrollTo(0, 0))
      const row = panel.locator('.awr-filelist__item').first()
      await reachable(row.locator('.awr-filelist__open'))
      await reachable(row.getByRole('button', { name: /^Delete / }))

      // At the end of the panel the list is scrolled past, and the head is still where it was:
      // it stays over the workspace's own parts, not only over the package's list.
      await panel.evaluate((el) => el.scrollTo(0, el.scrollHeight))
      const listEnd = (await rect(panel.locator('.awr-filelist'))).bottom
      expect(listEnd, 'the list is scrolled past (else this proves nothing)').toBeLessThan(
        bar.bottom,
      )
      expect(await rect(head(panel))).toEqual(bar)
      await reachable(panel.getByRole('button', { name: 'Add files' }))
      const panelBox = await rect(panel)
      expect(panelBox.left, 'a strip of the shaded chat beside it').toBeGreaterThan(30)
      expect(await sidewaysScroll(page)).toBe(0)
      await head(panel).getByRole('button', { name: 'Close' }).click()
      await expect(panel).toHaveCount(0)
      await expect(opener).toBeFocused()
    })
  })
}

test.describe('the window of an installed iPhone app', () => {
  test.use({
    viewport: iphone.viewport,
    userAgent: iphone.userAgent,
    isMobile: true,
    hasTouch: true,
  })

  /** The chat's edges against the window. */
  const edges = (page: Page) =>
    page.evaluate(() => {
      const box = (s: string) => document.querySelector(s)!.getBoundingClientRect()
      return {
        window: innerHeight,
        html: document.documentElement.getBoundingClientRect().height,
        appHeight: document.documentElement.style.getPropertyValue('--app-height'),
        header: box('.awr-chat__header').top,
        footer: box('.awr-chat__footer').bottom,
        composer: box('.awr-composer2').bottom,
      }
    })
  /** What the probe in app.css reads as `100dvh`, made taller than the window by `extra`. */
  const dynamicTaller = (page: Page, extra: number) =>
    page.evaluate((extra) => {
      const probe = document.querySelector<HTMLElement>('.viewport-probe')!
      probe.style.height = `calc(100dvh + ${extra}px)`
    }, extra)

  test('drawn UNDER the status bar (a top inset): the document is the window and 100dvh is kept', async ({
    page,
  }) => {
    await start(page, 3, INSETS)
    // `innerHeight` short of the screen by the bar (what iOS reports there) must not shrink the
    // chat: 100dvh stays.
    await dynamicTaller(page, INSETS.top)
    await page.evaluate(() => window.dispatchEvent(new Event('resize')))
    const at = await edges(page)
    expect(at.appHeight, 'the chat was fitted to innerHeight').toBe('')
    expect(at.html).toBe(at.window)
    expect(at.header, 'the header under the status bar').toBeGreaterThanOrEqual(INSETS.top)
    expect(at.footer, 'the bottom cut off').toBeLessThanOrEqual(at.window)
    expect(at.composer, 'the composer over the home indicator').toBeLessThanOrEqual(
      at.window - INSETS.bottom,
    )
  })

  test('drawn BELOW the status bar, 100dvh the whole screen: the chat fitted to the window, as it comes and goes', async ({
    page,
  }) => {
    await mockGemini(page)
    await page.goto('./')
    await connectGoogle(page)
    await insets(page, BELOW_BAR)
    // As installed with `black` (our reading of the report): the document - `100dvh` - is the
    // screen, the window shorter by the status bar. Set before the chat appears: no resize tells
    // the app, the chat route fits it as it mounts.
    await page.evaluate((extra) => {
      document.documentElement.style.height = `var(--app-height, calc(100dvh + ${extra}px))`
    }, STATUS_BAR)
    await dynamicTaller(page, STATUS_BAR)
    await page.getByRole('button', { name: 'Start chatting' }).click()
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
    const fitted = async () => {
      const at = await edges(page)
      expect(at.appHeight).toBe(`${at.window}px`)
      expect(at.html).toBe(at.window)
      expect(at.header).toBeGreaterThanOrEqual(BELOW_BAR.top)
      expect(at.footer, 'the bottom cut off').toBeLessThanOrEqual(at.window)
      expect(at.composer).toBeLessThanOrEqual(at.window - BELOW_BAR.bottom)
    }
    await fitted()
    // Nothing to pan: the document is the window.
    await page.evaluate(() => window.scrollTo(0, 25))
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)

    // Settings is a page: no fit, it scrolls as a document.
    await page.getByRole('button', { name: 'Settings' }).click()
    await expect(page.locator('.app')).toHaveCount(0)
    expect(
      await page.evaluate(() => document.documentElement.style.getPropertyValue('--app-height')),
    ).toBe('')
    // ...and back: fitted again, with no resize either.
    await page.getByRole('button', { name: 'Back to the chat' }).click()
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
    await fitted()
  })

  test('a pan left after the keyboard, the document taller than the window: put back', async ({
    page,
  }) => {
    await start(page, 3)
    // What the fit does not foresee: the document taller than the window anyway - the browser
    // CAN pan it, as it does to show a field above the keyboard.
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
    // The panel at rest (it slides in): what is reachable is read where it stays.
    await atRest(page)
    await page.evaluate(() => window.scrollTo(0, 25))
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)
    await reachable(head(sidebar(page)).getByRole('button', { name: 'New chat' }))
    await reachable(head(sidebar(page)).getByRole('button', { name: 'Close' }))
  })

  test('the pages (the start screen, Settings) still scroll as documents', async ({ page }) => {
    const scrolls = async () => {
      const room = await page.evaluate(
        () => document.documentElement.scrollHeight - window.innerHeight,
      )
      expect(room, 'a page taller than the window (else this proves nothing)').toBeGreaterThan(150)
      await page.evaluate(() => window.scrollTo(0, 150))
      // Two frames: whatever follows the window's scroll has run.
      await page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
      )
      expect(await page.evaluate(() => window.scrollY)).toBe(150)
      await page.evaluate(() => window.scrollTo(0, 0))
    }
    await mockGemini(page)
    await page.goto('./')
    await insets(page)
    await expect(page.getByRole('button', { name: /^Google AI/ })).toBeVisible()
    await scrolls()
    await connectGoogle(page)
    await page.getByRole('button', { name: 'Start chatting' }).click()
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
    await page.getByRole('button', { name: 'Settings' }).click()
    await expect(page.locator('.app')).toHaveCount(0)
    await scrolls()
  })
})
