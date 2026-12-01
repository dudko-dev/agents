import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { connectGoogle, mockAnthropic, mockGemini, sidewaysScroll } from './providers.ts'

/**
 * The header of every screen above the chat - Settings, a provider's models, a key form - stays
 * in view while the screen scrolls: Back goes one level up (as the browser's Back does), Close
 * goes straight to the chat from any depth, and so does Esc.
 */

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const back = (page: Page) => page.getByRole('button', { name: 'Back', exact: true })
const close = (page: Page) => page.getByRole('button', { name: 'Back to the chat' })
const title = (page: Page) => page.locator('.screenhead__title')

const start = async (page: Page) => {
  await mockGemini(page)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(composer(page)).toBeVisible()
}
const openSettings = async (page: Page, tab?: string) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(title(page)).toHaveText('Settings')
  if (tab) await page.getByRole('tab', { name: tab }).click()
}
const toBottom = (page: Page) =>
  page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
/** The header as it is on the screen now: where it is, and how large its buttons are. */
const header = (page: Page) =>
  page.evaluate(() => {
    const head = document.querySelector('.screenhead')!
    const { top, left, right } = head.getBoundingClientRect()
    const buttons = [...head.querySelectorAll('button')].map((b) => {
      const r = b.getBoundingClientRect()
      return { width: Math.round(r.width), height: Math.round(r.height) }
    })
    return {
      top: Math.round(top),
      // Edge to edge of the layout: a desktop keeps a scrollbar's room beside it (tokens).
      edgeToEdge:
        Math.round(left) === 0 &&
        Math.round(right) === Math.round(document.documentElement.getBoundingClientRect().width),
      scrolled: Math.round(window.scrollY),
      buttons,
      // Nothing of the screen shows through: a solid background.
      solid: !/rgba\([^)]*,\s*0\)|transparent/.test(getComputedStyle(head).backgroundColor),
    }
  })

test('Settings → Models → a provider’s models, scrolled to the bottom: Close is in view, and one click is the chat', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 480 })
  await start(page)
  await openSettings(page, 'Models')
  await page.locator('[data-models="google"]').getByRole('button', { name: 'Models' }).click()
  await expect(title(page)).toHaveText('Models')
  await toBottom(page)
  const at = await header(page)
  expect(at.scrolled).toBeGreaterThan(100)
  expect(at).toMatchObject({ top: 0, edgeToEdge: true, solid: true })
  await expect(close(page)).toBeInViewport({ ratio: 1 })
  await expect(back(page)).toBeInViewport({ ratio: 1 })
  // The header's buttons come first for the keyboard: nothing can be focused before them.
  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll('button, a[href], input, select, textarea, [tabindex]')]
        .slice(0, 2)
        .map((el) => el.getAttribute('aria-label')),
    ),
  ).toEqual(['Back', 'Back to the chat'])
  await back(page).focus()
  await page.keyboard.press('Tab')
  await expect(close(page)).toBeFocused()

  await close(page).click()
  await expect(composer(page)).toBeFocused()
  // Two levels were left by going back two entries: Forward is still the way in, Back the way out.
  await page.goForward()
  await expect(title(page)).toHaveText('Settings')
  await expect(page.getByRole('tab', { name: 'Models' })).toHaveAttribute('aria-selected', 'true')
  await page.goForward()
  await expect(title(page)).toHaveText('Models')
  await expect(page.locator('.tier')).toHaveCount(3)
})

test('Back - the button and the browser’s - goes one level up, and never out of the app', async ({
  page,
}) => {
  await start(page)
  const origin = new URL(page.url()).origin
  await openSettings(page, 'Models')
  await page.locator('[data-models="google"]').getByRole('button', { name: 'Models' }).click()
  await expect(title(page)).toHaveText('Models')
  await back(page).click()
  await expect(title(page)).toHaveText('Settings')
  await expect(page.getByRole('tab', { name: 'Models' })).toHaveAttribute('aria-selected', 'true')
  await page.locator('[data-models="google"]').getByRole('button', { name: 'Models' }).click()
  await expect(title(page)).toHaveText('Models')
  // The browser's Back (the Android gesture, the iOS swipe) does the same.
  await page.goBack()
  await expect(title(page)).toHaveText('Settings')
  await page.goBack()
  await expect(composer(page)).toBeVisible()
  expect(new URL(page.url()).origin).toBe(origin)
  // "Start chatting" on the models leaves both levels too.
  await openSettings(page, 'Providers')
  await page.locator('[data-provider="google"]').getByRole('button', { name: 'Models' }).click()
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(composer(page)).toBeFocused()
  await page.goForward()
  await expect(title(page)).toHaveText('Settings')
})

test('a reload on a nested screen opens the chat, and Close still ends inside the app', async ({
  page,
}) => {
  await start(page)
  await openSettings(page, 'Models')
  await page.locator('[data-models="google"]').getByRole('button', { name: 'Models' }).click()
  await expect(title(page)).toHaveText('Models')
  await page.reload()
  await expect(composer(page)).toBeVisible()
  await openSettings(page)
  await close(page).click()
  await expect(composer(page)).toBeFocused()
  // Close went back to the app's first entry, not past it.
  expect(page.url()).toContain('/app/')
  await page.goForward()
  await expect(title(page)).toHaveText('Settings')
})

test('a nested key form: Close and Esc ask once before dropping what was typed; an empty form just closes', async ({
  page,
}) => {
  await start(page)
  await mockAnthropic(page)
  await openSettings(page)
  await page.locator('[data-provider="anthropic"]').getByRole('button', { name: 'Connect' }).click()
  await expect(title(page)).toHaveText('Connect Anthropic')
  await expect(close(page)).toBeVisible()
  await page.getByLabel('API key').fill('sk-ant-half-typed')

  const asked: string[] = []
  page.once('dialog', (dialog) => {
    asked.push(dialog.message())
    void dialog.dismiss()
  })
  await close(page).click()
  expect(asked).toEqual(['Close without saving? What you typed in the form will be lost.'])
  await expect(page.getByLabel('API key')).toHaveValue('sk-ant-half-typed')
  // Esc is the same question.
  page.once('dialog', (dialog) => {
    asked.push(dialog.message())
    void dialog.accept()
  })
  await page.keyboard.press('Escape')
  expect(asked).toHaveLength(2)
  await expect(composer(page)).toBeFocused()

  // Nothing typed: no question.
  await openSettings(page, 'Providers')
  await page.locator('[data-provider="anthropic"]').getByRole('button', { name: 'Connect' }).click()
  await expect(title(page)).toHaveText('Connect Anthropic')
  page.once('dialog', (dialog) => {
    asked.push(dialog.message())
    void dialog.dismiss()
  })
  await close(page).click()
  await expect(composer(page)).toBeFocused()
  expect(asked).toHaveLength(2)

  // A key that connects: the models take the form's place, so Back is Settings, not a done form.
  await openSettings(page)
  await page.locator('[data-provider="anthropic"]').getByRole('button', { name: 'Connect' }).click()
  await page.getByLabel('API key').fill('sk-ant-test-key')
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(title(page)).toHaveText('Models')
  await back(page).click()
  await expect(title(page)).toHaveText('Settings')
  await expect(page.locator('[data-provider="anthropic"] .badge')).toHaveText('Connected')
})

test('Esc closes Settings to the chat from every tab; a choice list keeps its own Esc', async ({
  page,
}) => {
  await start(page)
  for (const tab of ['Providers', 'Models', 'Images', 'Skills', 'MCP servers', 'App and data']) {
    await openSettings(page, tab)
    await expect(page.getByRole('tab', { name: tab })).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Escape')
    await expect(composer(page), tab).toBeFocused()
  }
  // Esc on a <select> belongs to its list: Settings stays.
  await openSettings(page, 'Images')
  await page.getByTestId('image-provider').focus()
  await page.keyboard.press('Escape')
  await expect(title(page)).toHaveText('Settings')
  await page.getByRole('tab', { name: 'Images' }).focus()
  await page.keyboard.press('Escape')
  await expect(composer(page)).toBeFocused()
})

test('no provider connected: Back leads to the start screen, and there is no Close (nor Esc) to a chat that is not there', async ({
  page,
}) => {
  await page.goto('./')
  await page.getByRole('button', { name: /^Qwen/ }).click()
  await expect(title(page)).toHaveText('Connect Qwen')
  await expect(close(page)).toHaveCount(0)
  await page.getByLabel('API key').fill('sk-half')
  await page.keyboard.press('Escape')
  await expect(page.getByLabel('API key')).toHaveValue('sk-half')
  await back(page).click()
  await expect(page.getByRole('heading', { name: 'Your assistant, in this browser' })).toBeVisible()
})

test('a desktop window keeps the tabs under the header; a phone keeps the header only', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 600 })
  await start(page)
  await openSettings(page, 'Providers')
  await toBottom(page)
  expect((await header(page)).top).toBe(0)
  const tabs = page.getByRole('tablist')
  await expect(tabs).toBeInViewport({ ratio: 1 })
  const edges = await page.evaluate(() => ({
    head: Math.round(document.querySelector('.screenhead')!.getBoundingClientRect().bottom),
    tabs: Math.round(document.querySelector('.tabs')!.getBoundingClientRect().top),
  }))
  // Right under the header: nothing of the list shows between them.
  expect(edges.tabs).toBeLessThanOrEqual(edges.head)
  await page.getByRole('tab', { name: 'App and data' }).click()
  await expect(page.getByRole('heading', { name: 'Language' })).toBeVisible()

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 640 })
    for (const tab of ['Providers', 'Models', 'Images', 'Skills', 'MCP servers', 'App and data']) {
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.getByRole('tab', { name: tab }).click()
      await toBottom(page)
      const at = await header(page)
      expect(at, `${tab} at ${width}`).toMatchObject({ top: 0, edgeToEdge: true, solid: true })
      expect(at.buttons, `${tab} at ${width}`).toHaveLength(2)
      for (const b of at.buttons) {
        expect(b.width, `${tab} at ${width}`).toBeGreaterThanOrEqual(40)
        expect(b.height, `${tab} at ${width}`).toBeGreaterThanOrEqual(40)
      }
      expect(await sidewaysScroll(page), `${tab} at ${width}`).toBe(0)
      await expect(close(page)).toBeInViewport({ ratio: 1 })
    }
    // On a phone the tabs go with the screen: the list of providers is long enough to show it.
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.getByRole('tab', { name: 'Providers' }).click()
    await toBottom(page)
    await expect(tabs).not.toBeInViewport()
    // The nested screens have the same header.
    await page.locator('[data-provider="openai"]').getByRole('button', { name: 'Connect' }).click()
    await expect(title(page)).toHaveText('Connect OpenAI')
    expect(await sidewaysScroll(page)).toBe(0)
    expect((await header(page)).buttons).toHaveLength(2)
    await back(page).click()
    await expect(title(page)).toHaveText('Settings')
  }
  await close(page).click()
  await expect(composer(page)).toBeFocused()
})
