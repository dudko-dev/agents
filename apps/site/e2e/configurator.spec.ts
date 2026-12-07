import { readdirSync, readFileSync } from 'node:fs'
import { expect, test, type Page } from './test.ts'

// The chat configurator (a README's marker -> scripts/chat-configurator.mjs -> the poster; the
// loader src/components/ChatConfigurator.astro; the block src/scripts/configurator/) on the BUILT
// site. Nothing of the chat loads before a click; the click loads the element, the core and the
// scripted model, which plays its run with no key and reaches the consent card on its own.

const ASTRO = new URL('../dist/_astro/', import.meta.url)
/** The in-browser agent's run time (the core, the AI SDK, zod): what a click loads, never a page. */
const AGENT_RUNTIME = /@dudko\.dev\/agent-web\/storage:|AI_APICallError|ZodError/

const PAGES = [
  ['/docs/react/', 'react', 'React'],
  ['/docs/element/', 'element', '<dd-agent-chat>'],
  ['/docs/vue/', 'vue', 'Vue'],
  ['/docs/angular/', 'angular', 'Angular'],
  ['/docs/svelte/', 'svelte', 'Svelte'],
] as const

/** Every request leaving the site is refused and counted (nothing here needs one). */
const offline = async (page: Page) => {
  const elsewhere: string[] = []
  await page.route('**/*', (route) => {
    const url = route.request().url()
    if (url.startsWith('http://127.0.0.1') || url.startsWith('data:') || url.startsWith('blob:'))
      return route.fallback()
    elsewhere.push(url)
    return route.abort()
  })
  return elsewhere
}

/** A faster run for the test (the block's test-only hook, `window.__CCFG_TEST__`). */
const fast = (page: Page) =>
  page.addInitScript(() => {
    ;(window as unknown as { __CCFG_TEST__: unknown }).__CCFG_TEST__ = {
      pace: 2,
      autoAnswerMs: 400,
    }
  })

const block = (page: Page) => page.locator('[data-chat-configurator]')
const openButton = (page: Page) => page.getByRole('button', { name: 'Open the configurator' })
const code = (page: Page) => page.locator('.ccfg__pre')

test('the loader carries none of the chat: its chunk imports neither the element nor the core', () => {
  const files = readdirSync(ASTRO)
  const loader = files.find((f) => /^ChatConfigurator\.astro_astro_type_script.*\.js$/.test(f))
  expect(loader, 'the loader is built').toBeTruthy()
  const text = readFileSync(new URL(loader!, ASTRO), 'utf8')
  expect(text).not.toMatch(AGENT_RUNTIME)
  expect(text.length).toBeLessThan(4_000)
  // The configurator is a chunk of its own, reached by a dynamic import only.
  expect(text).toMatch(/import\(["'`]\.\/mount\.[\w-]+\.js["'`]\)/)
  // Its static imports: Vite's preload helper only.
  const statics = [...text.matchAll(/\bfrom\s*["'`]\.\/([^"'`]+)["'`]/g)].map((m) => m[1])
  expect(
    statics.every((f) => /^preload-helper\.[\w-]+\.js$/.test(f)),
    statics.join(),
  ).toBe(true)
})

for (const path of ['/docs/vue/', '/docs/browser/', '/docs/']) {
  test(`${path}: before a click, no element, no core, no configurator chunk`, async ({ page }) => {
    const elsewhere = await offline(page)
    const scripts: string[] = []
    page.on('request', (r) => {
      if (r.resourceType() === 'script' || r.resourceType() === 'stylesheet') scripts.push(r.url())
    })
    await page.goto(path)
    await page.waitForLoadState('networkidle')
    expect(await page.evaluate(() => Boolean(customElements.get('dd-agent-chat')))).toBe(false)
    expect(scripts.filter((s) => /\/mount\.|support-chat\.|\/dist\./.test(s))).toEqual([])
    for (const url of scripts.filter((s) => s.endsWith('.js'))) {
      const body = await (await page.request.get(url)).text()
      expect(body, url).not.toMatch(AGENT_RUNTIME)
    }
    expect(elsewhere).toEqual([])
    await expect(block(page)).toHaveCount(path === '/docs/vue/' ? 1 : 0)
  })
}

test('each component page: one block, no table of contents, its own code first', async ({
  page,
}) => {
  await offline(page)
  await fast(page)
  for (const [path, framework, label] of PAGES) {
    await page.goto(path)
    await expect(block(page)).toHaveCount(1)
    await expect(block(page)).toHaveAttribute('data-framework', framework)
    await expect(page.locator('starlight-toc')).toHaveCount(0)
    await openButton(page).click()
    const tab = page.getByRole('tab', { name: label, exact: true })
    await expect(tab).toHaveAttribute('aria-selected', 'true')
  }
})

test('open, the run reaches the consent card on its own; then a part, the skin, the code', async ({
  page,
}) => {
  const elsewhere = await offline(page)
  await fast(page)
  await page.goto('/docs/react/')
  // Opened from the keyboard: the button is reached and pressed like any.
  await openButton(page).focus()
  await page.keyboard.press('Enter')
  const chat = page.locator('dd-agent-chat')
  await expect(chat).toBeVisible()
  expect(await page.evaluate(() => Boolean(customElements.get('dd-agent-chat')))).toBe(true)

  // Nobody touches it: the question is answered by the run itself, then the email asks consent.
  await expect(chat.locator('.awr-question__option').first()).toBeVisible({ timeout: 30_000 })
  await expect(chat.locator('.awr-approval')).toBeVisible({ timeout: 30_000 })
  await expect(chat.locator('.awr-approval')).toContainText('send_email')
  await expect(page.locator('.ccfg__status')).toHaveText('Waiting for your consent')

  // The React tab is first on the React page; its code is what the defaults give.
  await expect(page.getByRole('tab', { name: 'React', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await expect(code(page)).toContainText('const agent = useAgent(config)')
  await expect(code(page)).not.toContainText('showThoughts')

  // A part: thoughts off - the code says so, the chat's options too.
  await expect(page.getByRole('switch', { name: /showThoughts/ })).toBeChecked()
  await page.locator('label.ccfg__switch', { hasText: 'showThoughts' }).click()
  await expect(page.getByRole('switch', { name: /showThoughts/ })).not.toBeChecked()
  await expect(code(page)).toContainText('showThoughts={false}')
  expect(
    await chat.evaluate((el) => (el as unknown as { options: Record<string, boolean> }).options),
  ).toMatchObject({ showThoughts: false })

  // The skin: Glass on the element and in the code.
  await page.getByRole('tab', { name: 'Design' }).click()
  await page.getByRole('radio', { name: 'Glass' }).click()
  await expect
    .poll(() => chat.evaluate((el) => (el as unknown as { skin: string }).skin))
    .toBe('glass')
  await expect(code(page)).toContainText('skin="glass"')

  // Density is the token, not a zoom.
  await page.getByRole('radio', { name: 'Compact' }).click()
  await expect(code(page)).toContainText("'--awr-density': '0.75'")
  expect(
    await chat.evaluate((el) => (el as HTMLElement).style.getPropertyValue('--awr-density')),
  ).toBe('0.75')

  // Another framework's code from the same choices.
  await page.getByRole('tab', { name: 'Vue', exact: true }).click()
  await expect(code(page)).toContainText(':config.prop="config"')
  await expect(code(page)).toContainText(':options.prop="options"')
  await expect(code(page)).toContainText('skin="glass"')
  await expect(code(page)).toContainText('--awr-density: 0.75;')
  expect(elsewhere).toEqual([])
})

test('a click takes over: the question waits for the person', async ({ page }) => {
  await offline(page)
  await page.addInitScript(() => {
    ;(window as unknown as { __CCFG_TEST__: unknown }).__CCFG_TEST__ = {
      pace: 2,
      autoAnswerMs: 1500,
    }
  })
  await page.goto('/docs/element/')
  await openButton(page).click()
  const chat = page.locator('dd-agent-chat')
  await expect(chat.locator('.awr-question__option').first()).toBeVisible({ timeout: 30_000 })
  await page.locator('.ccfg__status').click()
  await page.waitForTimeout(2500)
  await expect(chat.locator('.awr-question__option').first()).toBeVisible()
  await expect(chat.locator('.awr-approval')).toHaveCount(0)
})

test('the run speaks the chat language: Russian', async ({ page }) => {
  await offline(page)
  await fast(page)
  await page.goto('/docs/svelte/')
  await openButton(page).click()
  await page.getByRole('tab', { name: 'Design' }).click()
  await page.getByLabel('Language').selectOption('ru')
  const chat = page.locator('dd-agent-chat')
  await expect(chat.locator('.awr-msg--user').first()).toContainText(
    'Подготовь заметки о выпуске v2.0',
    { timeout: 30_000 },
  )
})

test('keyboard: the focus is visible on the controls', async ({ page }) => {
  await offline(page)
  await fast(page)
  await page.goto('/docs/vue/')
  await openButton(page).click()
  const tab = page.getByRole('tab', { name: 'Design' })
  await tab.focus()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await expect(tab).toBeFocused()
  const outline = await tab.evaluate((el) => getComputedStyle(el).outlineStyle)
  expect(outline).not.toBe('none')
})

for (const width of [320, 390]) {
  test(`phone ${width} px: the poster and the open block, no sideways scroll`, async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width, height: 760 },
      isMobile: true,
      hasTouch: true,
    })
    const page = await context.newPage()
    await offline(page)
    await fast(page)
    const scroll = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )
    for (const [path] of PAGES) {
      await page.goto(path)
      expect(await scroll(), path).toBeLessThanOrEqual(0)
    }
    await openButton(page).tap()
    await expect(page.locator('dd-agent-chat')).toBeVisible()
    await page.getByRole('button', { name: /Settings/ }).tap()
    await expect(page.getByRole('tab', { name: 'Parts' })).toBeVisible()
    expect(await scroll()).toBeLessThanOrEqual(0)
    await context.close()
  })
}
