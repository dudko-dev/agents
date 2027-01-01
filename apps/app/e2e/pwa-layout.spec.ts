import { devices, type Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { atRest, connectGoogle, mockGemini, plan, sidewaysScroll } from './providers.ts'

/**
 * The app as a window of its own on a phone: the chat fills the screen from the status bar to
 * the home indicator, and keeps clear of both. The insets of an iPhone are emulated
 * (`Emulation.setSafeAreaInsetsOverride`); what a real installed app adds - the status bar drawn
 * by the system, the keyboard - cannot be, and is covered by `tests/viewport.test.ts` and by
 * reasoning (apps/app/CLAUDE.md, "Installed on a phone").
 */

const iphone = devices['iPhone 15 Pro']
const phone = {
  viewport: iphone.viewport,
  userAgent: iphone.userAgent,
  deviceScaleFactor: iphone.deviceScaleFactor,
  isMobile: true,
  hasTouch: true,
}
/** A phone with a Dynamic Island, upright and on its side. */
const UPRIGHT = { top: 59, bottom: 34, left: 0, right: 0 }
const SIDEWAYS = { top: 0, bottom: 21, left: 59, right: 59 }
type Insets = typeof UPRIGHT

const insets = async (page: Page, value: Insets) => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setSafeAreaInsetsOverride' as never, { insets: value } as never)
}
const chat = async (page: Page, turns = 1) => {
  await mockGemini(page, (c) =>
    c.stage === 'planner'
      ? plan('Answer')
      : { text: Array.from({ length: 30 }, (_, i) => `Line ${i + 1} of the answer.`).join('\n\n') },
  )
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  for (let i = 0; i < turns; i++) {
    await page.getByRole('textbox', { name: 'Message' }).fill('A long answer, please')
    await page.getByRole('button', { name: 'Send' }).click()
    await expect(page.locator('.awr-msg--assistant:not(.is-pending) .awr-msg__usage')).toHaveCount(
      i + 1,
    )
  }
}
const box = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => {
      const r = el.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }
    })
/**
 * The header is the service bar (the site's tokens, `--svc-bar-top`): it floats this far under
 * whatever is above it - the status bar's inset, or the window's top - on every service alike.
 */
const BAR_TOP = 12

const layout = async (page: Page) => ({
  window: await page.evaluate(() => ({ width: innerWidth, height: innerHeight })),
  html: await page.evaluate(() => document.documentElement.getBoundingClientRect().height),
  app: await box(page, '.app'),
  header: await box(page, '.awr-chat__header'),
  body: await box(page, '.awr-chat__body'),
  footer: await box(page, '.awr-chat__footer'),
  composer: await box(page, '.awr-composer2'),
  title: await box(page, '.awr-chat__title'),
})

test.describe('a phone with a status bar and a home indicator', () => {
  test.use(phone)

  test('the chat fills the screen between them: header under the status bar, composer on the home indicator', async ({
    page,
  }) => {
    await chat(page)
    await insets(page, UPRIGHT)
    const at = await layout(page)
    // The window is the screen, top to bottom: no band under the composer.
    expect(at.html).toBe(at.window.height)
    expect(at.app.top).toBe(0)
    expect(at.app.bottom).toBe(at.window.height)
    expect(at.footer.bottom).toBe(at.window.height)
    // The header starts where the status bar ends - that inset and the bar's own offset.
    expect(at.header.top).toBe(UPRIGHT.top + BAR_TOP)
    // ...and has its whole height (it does not give way to a long transcript).
    expect(at.header.bottom - at.header.top).toBeGreaterThanOrEqual(56)
    // The transcript is between the header and the composer; nothing of it is under either.
    expect(at.body.top).toBe(at.header.bottom)
    expect(at.body.bottom).toBeLessThanOrEqual(at.footer.top + 0.5)
    const first = await box(page, '.awr-msg')
    await page.locator('.awr-chat__body').evaluate((el) => el.scrollTo(0, 0))
    expect(
      (await box(page, '.awr-msg')).top,
      'the first message is under the header',
    ).toBeGreaterThanOrEqual(at.header.bottom)
    expect(first).toBeDefined()
    // The composer's bottom edge is the bottom of the screen less the home indicator's inset.
    expect(Math.abs(at.composer.bottom - (at.window.height - UPRIGHT.bottom))).toBeLessThanOrEqual(
      1,
    )
    expect(await sidewaysScroll(page)).toBe(0)
    // The page itself does not scroll: only the transcript does.
    expect(
      await page.evaluate(() => document.documentElement.scrollHeight - innerHeight),
    ).toBeLessThanOrEqual(0)
  })

  test('without insets (a browser tab, an installed Android app) the message box keeps off the edge', async ({
    page,
  }) => {
    await chat(page)
    const at = await layout(page)
    expect(at.html).toBe(at.window.height)
    expect(at.header.top).toBe(BAR_TOP)
    expect(at.footer.bottom).toBe(at.window.height)
    expect(at.composer.bottom).toBe(at.window.height - 8)
    expect(at.body.left).toBe(0)
    expect(at.body.right).toBe(at.window.width)
    expect(
      await page.evaluate(() => document.documentElement.style.getPropertyValue('--app-height')),
    ).toBe('')
    expect(await sidewaysScroll(page)).toBe(0)
  })
})

test.describe('an on-screen keyboard', () => {
  test.use(phone)

  test('the chat is fitted to what is left above it: the header stays, the composer sits on it', async ({
    page,
  }) => {
    await chat(page)
    await insets(page, UPRIGHT)
    const full = await layout(page)
    // A keyboard cannot be opened here: the visual viewport is made to report one (the page
    // keeps its size, 336 px of it are covered), as iOS and Chrome on Android do.
    const visible = full.window.height - 336
    const keyboard = (height: number | undefined) =>
      page.evaluate((h) => {
        const viewport = window.visualViewport!
        if (h === undefined) delete (viewport as unknown as { height?: number }).height
        else Object.defineProperty(viewport, 'height', { configurable: true, get: () => h })
        viewport.dispatchEvent(new Event('resize'))
      }, height)
    await keyboard(visible)
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.style.getPropertyValue('--app-height')),
      )
      .toBe(`${visible}px`)
    const at = await layout(page)
    expect(at.header.top, 'the header was pushed away').toBe(UPRIGHT.top + BAR_TOP)
    expect(at.header.bottom - at.header.top).toBe(full.header.bottom - full.header.top)
    expect(at.app.bottom).toBe(visible)
    expect(at.composer.bottom).toBeLessThanOrEqual(visible)
    expect(await page.evaluate(() => window.scrollY)).toBe(0)
    // The transcript is still at its end.
    expect(
      await page
        .locator('.awr-chat__body')
        .evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight),
    ).toBeLessThanOrEqual(2)

    // The keyboard goes: the whole screen again, no gap.
    await keyboard(undefined)
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.style.getPropertyValue('--app-height')),
      )
      .toBe('')
    expect((await layout(page)).footer.bottom).toBe(full.window.height)
  })
})

test.describe('the phone on its side', () => {
  test.use({ ...phone, viewport: { width: iphone.viewport.height, height: iphone.viewport.width } })

  test('the header, the transcript, the composer and the side panels keep clear of the notch', async ({
    page,
  }) => {
    await chat(page)
    await insets(page, SIDEWAYS)
    const at = await layout(page)
    const width = at.window.width
    expect(at.title.left).toBeGreaterThanOrEqual(SIDEWAYS.left)
    expect(at.composer.left).toBeGreaterThanOrEqual(SIDEWAYS.left)
    expect(at.composer.right).toBeLessThanOrEqual(width - SIDEWAYS.right)
    const message = await box(page, '.awr-msg__bubble')
    expect(message.left).toBeGreaterThanOrEqual(SIDEWAYS.left)
    expect(message.right).toBeLessThanOrEqual(width - SIDEWAYS.right)
    expect(Math.abs(at.composer.bottom - (at.window.height - SIDEWAYS.bottom))).toBeLessThanOrEqual(
      1,
    )
    // The saved chats (left) and the files (right): their content is inside the safe area.
    await page.getByRole('button', { name: 'Show chats' }).click()
    await atRest(page)
    const chats = await box(page, '.awr-chat__sidebar .awr-panel__head')
    expect(chats.left).toBeGreaterThanOrEqual(SIDEWAYS.left)
    await page.locator('.awr-chat__sidebar .awr-chat__closeside').click()
    await page.getByRole('button', { name: 'Show files' }).click()
    await atRest(page)
    const files = await box(page, '.awr-chat__files .awr-panel__head')
    expect(files.right).toBeLessThanOrEqual(width - SIDEWAYS.right)
    expect(await sidewaysScroll(page)).toBe(0)
  })

  // Wide enough for both panels beside the chat (an iPhone in landscape is 844 px or more): each
  // stands between the column and the notch, so the column must not keep clear of it again.
  for (const [width, height] of [
    [844, 390],
    [852, 393],
    [932, 430],
  ] as const)
    test(`both panels beside the chat at ${width}x${height}: the header's buttons are inside it`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height })
      await chat(page)
      await insets(page, SIDEWAYS)
      for (const name of ['Show chats', 'Show files']) {
        const button = page.getByRole('button', { name, exact: true })
        if ((await button.getAttribute('aria-pressed')) === 'false') await button.click()
      }
      await atRest(page)
      await expect(page.locator('.awr-chat__sidebar')).toBeVisible()
      await expect(page.locator('.awr-chat__files')).toBeVisible()
      await expect(page.locator('.awr-chat--narrow')).toHaveCount(0)
      // The counts of a long conversation.
      await page
        .locator('.awr-chat__header .awr-usage__tokens')
        .evaluate((el) => (el.textContent = '683k↑ 33k↓'))

      const at = await page.evaluate(() => {
        const rect = (s: string) => document.querySelector(s)!.getBoundingClientRect()
        const header = document.querySelector('.awr-chat__header')!
        // Not what is said to a screen reader only: it takes no room and is not seen.
        const visible = [...header.children].filter(
          (el) => el.getBoundingClientRect().width > 0 && !el.matches('.awr-find__sr'),
        )
        const main = rect('.awr-chat__main')
        const of = (s: string) => [rect(s).left - main.left, main.right - rect(s).right]
        return {
          header: { left: rect('.awr-chat__header').left, right: rect('.awr-chat__header').right },
          parts: visible.map((el) => {
            const r = el.getBoundingClientRect()
            return { left: r.left, right: r.right }
          }),
          gaps: [...of('.awr-chat__header'), ...of('.awr-composer2')],
        }
      })
      expect(at.parts.length).toBeGreaterThan(3)
      for (const [i, part] of at.parts.entries()) {
        expect(part.left).toBeGreaterThanOrEqual(at.header.left)
        expect(part.right).toBeLessThanOrEqual(at.header.right)
        if (i > 0) expect(part.left).toBeGreaterThanOrEqual(at.parts[i - 1]!.right - 0.5)
      }
      // The name's words are whole or not there.
      const cut = await page.locator('.awr-chat__header .brand').evaluate((el) => {
        const box = el.getBoundingClientRect()
        const words = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
        const out: string[] = []
        while (words.nextNode()) {
          const range = document.createRange()
          range.selectNodeContents(words.currentNode)
          const r = range.getBoundingClientRect()
          if (r.top < box.bottom - 1 && r.right > box.right + 0.5) out.push(range.toString())
        }
        return out
      })
      expect(cut).toEqual([])
      // The column uses its room: the notch's 59 px are kept by the panels.
      for (const gap of at.gaps) expect(gap).toBeLessThanOrEqual(24)
      expect(await sidewaysScroll(page)).toBe(0)
    })
})
