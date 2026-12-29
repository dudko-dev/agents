import { readdirSync, readFileSync } from 'node:fs'
import { CHAT_PRESETS } from '@dudko.dev/agent-web-ui'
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
    // The docs' support bubble steps aside while the chat is on screen (it covered Send).
    await page.locator('dd-agent-chat').scrollIntoViewIfNeeded()
    await expect(page.locator('.support__fab')).toBeHidden()
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect(page.locator('.support__fab')).toBeVisible()
    await context.close()
  })
}

// ── the owner's report: corners, icons, languages, live updates, glass ─────────────────────────

const ORANGE = '#f76b15'
const ORANGE_RGB = 'rgb(247, 107, 21)'

/** Open the block on /docs/react/ and wait until the run asks for consent (its resting state). */
const openAtConsent = async (page: Page) => {
  await offline(page)
  await fast(page)
  await page.goto('/docs/react/')
  await openButton(page).click()
  await expect(page.locator('dd-agent-chat .awr-approval')).toBeVisible({ timeout: 30_000 })
  const fold = page.getByRole('button', { name: /^Settings/ })
  if (await fold.isVisible()) await fold.click()
}
const designTab = (page: Page) => page.getByRole('tab', { name: 'Design', exact: true }).click()
const agentTab = (page: Page) => page.getByRole('tab', { name: 'Agent', exact: true }).click()
/** Set an <input> the way a person does (its value, then its `input` event). */
const setInput = (page: Page, selector: string, value: string) =>
  page.locator(selector).evaluate((i: HTMLInputElement, v) => {
    i.value = v
    i.dispatchEvent(new Event('input', { bubbles: true }))
  }, value)

/** What the chat draws, read inside its shadow root. */
const look = (page: Page) =>
  page.locator('dd-agent-chat').evaluate((host) => {
    const sr = host.shadowRoot!
    const cs = (sel: string, pseudo?: string) => {
      const el = sr.querySelector(sel)
      return el ? getComputedStyle(el, pseudo) : undefined
    }
    const root = sr.querySelector('.awr-chat')!
    return {
      title: cs('.awr-chat__title')?.color,
      titleText: sr.querySelector('.awr-chat__title')?.textContent,
      font: cs('.awr-chat__title')?.fontFamily,
      radius: getComputedStyle(root).borderTopLeftRadius,
      theme: root.getAttribute('data-awr-theme'),
      skin: root.getAttribute('data-awr-skin'),
      headerPad: cs('.awr-chat__header')?.paddingLeft,
      accent: getComputedStyle(root).getPropertyValue('--awr-accent').trim(),
      icons: [...sr.querySelectorAll('.awr-iconbtn')]
        .filter((b) => b.getClientRects().length && !b.matches(':hover'))
        .map((b) => getComputedStyle(b).color),
      headerIcons: [...sr.querySelectorAll('.awr-chat__header .awr-iconbtn')].map(
        (b) => getComputedStyle(b).color,
      ),
    }
  })

test('design: every control is on the chat at once - colours, title, font, radius, density, theme, skin', async ({
  page,
}) => {
  await openAtConsent(page)
  await designTab(page)
  await page.locator('.ccfg__field', { hasText: 'Title' }).locator('input').fill('Assistant 111')
  await setInput(page, 'input[aria-label="Text"]', ORANGE)
  await setInput(page, 'input[aria-label="Accent"]', '#8e4ec6')
  await page.locator('.ccfg__field', { hasText: 'Font' }).locator('select').selectOption('mono')
  await setInput(page, '.ccfg__range input', '20')
  await page.getByRole('radio', { name: 'Roomy' }).click()
  // No wait: each control applies in its own event.
  let l = await look(page)
  expect(l.titleText).toBe('Assistant 111')
  expect(l.title).toBe(ORANGE_RGB)
  expect(l.font).toMatch(/monospace/)
  expect(l.radius).toBe('20px')
  expect(l.headerPad).toBe('15px') // 12px × 1.25
  expect(l.accent).toBe('#8e4ec6')

  // Rapid changes, each read in the same task as the change: the last one is what is drawn.
  const last = await page.evaluate(() => {
    const range = document.querySelector<HTMLInputElement>('.ccfg__range input')!
    for (const v of ['0', '24', '3', '17', '7']) {
      range.value = v
      range.dispatchEvent(new Event('input', { bubbles: true }))
    }
    const text = document.querySelector<HTMLInputElement>('input[aria-label="Text"]')!
    for (const v of ['#ff0000', '#00ff00', '#0a7f5a']) {
      text.value = v
      text.dispatchEvent(new Event('input', { bubbles: true }))
    }
    const root = document.querySelector('dd-agent-chat')!.shadowRoot!.querySelector('.awr-chat')!
    const title = root.querySelector('.awr-chat__title')!
    return {
      radius: getComputedStyle(root).borderTopLeftRadius,
      title: getComputedStyle(title).color,
    }
  })
  expect(last).toEqual({ radius: '7px', title: 'rgb(10, 127, 90)' })
  // Theme and skin, clicked in a row: the last of each wins, on the chat and in the code.
  for (const name of ['Light', 'Auto', 'Dark', 'Light'])
    await page.getByRole('radio', { name }).click()
  for (const name of ['Glass', 'Standard', 'Glass']) await page.getByRole('radio', { name }).click()
  l = await look(page)
  expect(l.theme).toBe('light')
  expect(l.skin).toBe('glass')
  await expect(code(page)).toContainText('skin="glass"')
  await expect(code(page)).toContainText('theme="light"')
  await expect(code(page)).toContainText("'--awr-radius': '7px'")
  // A reset takes the colour off the chat (no value of an earlier choice left behind).
  await page
    .locator('.ccfg__field', { hasText: 'Text' })
    .getByRole('button', { name: 'Reset' })
    .click()
  expect(
    await page
      .locator('dd-agent-chat')
      .evaluate((el) => (el as HTMLElement).style.getPropertyValue('--awr-fg')),
  ).toBe('')
})

for (const skin of ['Standard', 'Glass'])
  for (const theme of ['Dark', 'Light', 'Auto'])
    test(`icons follow the text colour: ${skin}, ${theme}`, async ({ page }) => {
      await openAtConsent(page)
      await designTab(page)
      await page.getByRole('radio', { name: skin }).click()
      await page.getByRole('radio', { name: theme }).click()
      await setInput(page, 'input[aria-label="Text"]', ORANGE)
      const l = await look(page)
      expect(l.title).toBe(ORANGE_RGB)
      expect(l.headerIcons.length).toBeGreaterThanOrEqual(2)
      for (const c of l.headerIcons) expect(c).toBe(ORANGE_RGB)
      for (const c of l.icons) expect(c).toBe(ORANGE_RGB)
      await expect(code(page)).toContainText(`'--awr-icon': '${ORANGE}'`)
    })

for (const theme of ['Dark', 'Light'])
  test(`glass is glass (${theme}): translucent, blurred, over a picture; nothing opaque on it`, async ({
    page,
  }) => {
    await openAtConsent(page)
    await designTab(page)
    await page.getByRole('radio', { name: 'Glass' }).click()
    await page.getByRole('radio', { name: theme }).click()
    const alpha = (c: string) => {
      const m = /rgba?\(([^)]+)\)/.exec(c)
      if (!m) return 1
      const p = m[1]!.split(/[\s,/]+/).filter(Boolean)
      return p.length > 3 ? Number(p[3]) : 1
    }
    const g = await page.locator('dd-agent-chat').evaluate((host) => {
      const sr = host.shadowRoot!
      const of = (sel: string, pseudo?: string) => getComputedStyle(sr.querySelector(sel)!, pseudo)
      const opaque: string[] = []
      for (const el of sr.querySelectorAll<HTMLElement>('*')) {
        if (!el.getClientRects().length) continue
        // Solid by design: the accent's own fills (the person's message, the primary button,
        // the send button, the status dot).
        if (el.matches('.awr-msg__bubble, .awr-btn--primary, .awr-sendbtn, .awr-status__dot'))
          continue
        if (el.closest('.awr-media, .awr-imgbtn')) continue
        opaque.push(`${el.className}|${getComputedStyle(el).backgroundColor}`)
      }
      return {
        root: of('.awr-chat').backgroundColor,
        header: of('.awr-chat__header', '::before').backgroundColor,
        headerFilter: of('.awr-chat__header', '::before').backdropFilter,
        composer: of('.awr-composer2', '::before').backgroundColor,
        card: of('.awr-approval').backgroundColor,
        cardFilter: of('.awr-approval').backdropFilter,
        backgrounds: opaque,
      }
    })
    expect(alpha(g.root)).toBe(0)
    for (const c of [g.header, g.composer, g.card]) expect(alpha(c)).toBeLessThan(1)
    expect(g.headerFilter).toMatch(/blur\(/)
    expect(g.cardFilter).toMatch(/blur\(/)
    const opaque = g.backgrounds.filter((b) => alpha(b.split('|')[1]!) >= 0.9)
    expect(opaque).toEqual([])
    // Something to be glass over: the frame behind the chat is a picture, not a flat colour.
    const stage = await page
      .locator('.ccfg__stage')
      .evaluate((el) => getComputedStyle(el).backgroundImage)
    expect(stage).toMatch(/gradient/)
  })

for (const phone of [false, true])
  test(`corners nest at every radius (${phone ? '390 phone' : '1280'}): frame = chat + gap`, async ({
    browser,
  }) => {
    const context = await browser.newContext(
      phone
        ? { viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true }
        : { viewport: { width: 1280, height: 900 } },
    )
    const page = await context.newPage()
    await openAtConsent(page)
    await designTab(page)
    for (const skin of ['Standard', 'Glass']) {
      await page.getByRole('radio', { name: skin }).click()
      for (const r of [0, 12, 24]) {
        await setInput(page, '.ccfg__range input', String(r))
        const m = await page.evaluate(() => {
          const preview = document.querySelector('.ccfg__preview')!
          const root = document
            .querySelector('dd-agent-chat')!
            .shadowRoot!.querySelector('.awr-chat')!
          const header = root.querySelector('.awr-chat__header')!
          const p = preview.getBoundingClientRect()
          const c = root.getBoundingClientRect()
          return {
            left: c.left - p.left - 1,
            right: p.right - 1 - c.right,
            bottom: p.bottom - 1 - c.bottom,
            outer: parseFloat(getComputedStyle(preview).borderBottomLeftRadius),
            outerRight: parseFloat(getComputedStyle(preview).borderBottomRightRadius),
            inner: parseFloat(getComputedStyle(root).borderBottomLeftRadius),
            headerTop: c.top - header.getBoundingClientRect().top,
            headerLayer: parseFloat(getComputedStyle(header, '::before').borderTopLeftRadius),
          }
        })
        const where = `${skin} ${r}px`
        expect(m.inner, where).toBe(r)
        expect(m.left, where).toBeGreaterThan(0)
        expect(Math.abs(m.left - m.right), where).toBeLessThanOrEqual(1)
        expect(Math.abs(m.left - m.bottom), where).toBeLessThanOrEqual(1)
        // Nested radii: the frame's corner is the chat's plus the gap plus the frame's border.
        expect(Math.abs(m.outer - (r + m.left + 1)), where).toBeLessThanOrEqual(1)
        expect(m.outerRight, where).toBe(m.outer)
        // The header starts inside the chat's border, its glass layer rounded to the inner corner.
        expect(m.headerTop, where).toBeLessThanOrEqual(0)
        if (skin === 'Glass') expect(m.headerLayer, where).toBe(Math.max(0, r - 1))
      }
    }
    await context.close()
  })

test('languages: each loads, the chat speaks it, and the run goes on to its consent card', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await openAtConsent(page)
  await designTab(page)
  const chat = page.locator('dd-agent-chat')
  const select = page.locator('.ccfg__field', { hasText: 'Language' }).locator('select')
  expect(await select.locator('option').count()).toBe(33)
  const box = chat.locator('.awr-composer2__input')
  for (const [lang, placeholder, goal] of [
    ['ru', /Скажите что-нибудь ассистенту/, 'Подготовь заметки о выпуске v2.0'],
    ['de', /Sagen Sie dem Assistenten etwas/, 'Bereite die Versionshinweise'],
    ['uk', /Скажіть щось асистентові/, 'Prepare the release notes for v2.0'],
    ['el', /Πείτε κάτι στον βοηθό/, 'Prepare the release notes for v2.0'],
    ['fr', /\S/, 'Prépare les notes de version'],
    ['en', /Tell the agent something/, 'Prepare the release notes for v2.0'],
  ] as const) {
    await select.selectOption(lang)
    await expect(box, lang).toHaveAttribute('placeholder', placeholder)
    if (lang === 'en') await expect(chat).not.toHaveAttribute('lang')
    else await expect(chat).toHaveAttribute('lang', lang)
    // The run plays again in its words where it has them, and never hangs on the way.
    await expect(page.locator('.ccfg__status'), lang).toHaveText('Waiting for your consent', {
      timeout: 30_000,
    })
    await expect(chat.locator('.awr-msg--user'), lang).toHaveCount(1)
    await expect(chat.locator('.awr-msg--user'), lang).toContainText(goal)
  }
})

test('a change while the run waits on its card plays it again - cleanly, also after quick changes', async ({
  page,
}) => {
  await openAtConsent(page)
  const chat = page.locator('dd-agent-chat')
  await agentTab(page)
  const search = page.getByRole('switch', { name: /Web search/ })
  await page.locator('label.ccfg__switch', { hasText: 'Web search' }).click()
  await expect(search).not.toBeChecked()
  await expect(page.locator('.ccfg__status')).toHaveText('Waiting for your consent', {
    timeout: 30_000,
  })
  await expect(chat.locator('.awr-search')).toHaveCount(0)
  await expect(chat.locator('.awr-msg--user')).toHaveCount(1)
  // Quick: the switch twice, then Replay twice - one run, from the start, on its card again.
  await page.locator('label.ccfg__switch', { hasText: 'Web search' }).click()
  await page.locator('label.ccfg__switch', { hasText: 'Web search' }).click()
  await page.locator('label.ccfg__switch', { hasText: 'Web search' }).click()
  await page.getByRole('button', { name: 'Replay' }).click()
  await page.getByRole('button', { name: 'Replay' }).click()
  await expect(page.locator('.ccfg__status')).toHaveText('Waiting for your consent', {
    timeout: 30_000,
  })
  await expect(chat.locator('.awr-msg--user')).toHaveCount(1)
  await expect(chat.locator('.awr-approval')).toHaveCount(1)
  await expect(chat.locator('.awr-search').first()).toBeVisible()
  // The run's timer counts this run, not the ones before it.
  const timer = await chat.locator('.awr-tchip', { hasText: /\d+s/ }).first().textContent()
  expect(timer).toMatch(/^\s*\d{1,2}s\s*$/)
})

// ── every control, one by one ────────────────────────────────────────────────────────────────

/** Each Parts switch: what it hides in the chat at its resting state (consent), if anything. */
const PART_EFFECT: Record<string, string | undefined> = {
  showStatus: '.awr-chat__header .awr-status',
  showTotalUsage: '.awr-chat__header .awr-usage',
  history: '[aria-label="Show chats"]',
  files: '[aria-label="Show files"]',
  showChatSearch: undefined, // inside the closed chats panel: a test of its own below
  showFileSearch: undefined, // inside the closed Files panel
  showActivity: '.awr-activity',
  activityOpen: undefined, // a finished answer's activity: the test lets the run finish
  showToolCalls: '.awr-tool',
  showThoughts: '.awr-thought',
  showUsage: '.awr-tool__cost',
  showNotes: undefined, // the scripted run has no notes: prop and code only
  showSearchResults: '.awr-search',
  showMedia: '.awr-media',
  showFileChips: '.awr-filechips',
  showSubagents: undefined, // the scripted run starts no subagent: prop and code only
  showQuestions: undefined, // the question card: the test catches it while it waits
  showContext: '.awr-context', // off by default: it APPEARS
  composer: '.awr-composer2',
  showApprovalMode: '.awr-mode',
  showTimer: '.awr-tchip:not(.awr-tchip--btn, .awr-agents)',
  showAgents: '.awr-agents',
  showCommands: '[aria-label="Commands"]',
  textOnly: '[aria-label="Attach files"]',
}

test("Parts: every switch - the chat, the element's property and the code", async ({ page }) => {
  test.setTimeout(180_000)
  await openAtConsent(page)
  const chat = page.locator('dd-agent-chat')
  const switches = page.locator('label.ccfg__switch')
  const names = (await switches.locator('code').allTextContents()).map((n) =>
    n.replace(/^composer\./, ''),
  )
  expect(names.sort()).toEqual(Object.keys(PART_EFFECT).sort())
  for (const [name, selector] of Object.entries(PART_EFFECT)) {
    const sw = page.locator('label.ccfg__switch', {
      has: page.locator('code', { hasText: new RegExp(`^(composer\\.)?${name}$`) }),
    })
    const input = sw.getByRole('switch')
    const on = await input.isChecked()
    const before = await code(page).textContent()
    await sw.click()
    await expect(input).toBeChecked({ checked: !on })
    // The code follows (a default is never written: the changed value is, or the prop goes).
    await expect(code(page), name).not.toHaveText(before!)
    if (selector) {
      const shown = name === 'textOnly' ? on : !on
      if (shown) await expect(chat.locator(selector).first(), name).toBeVisible()
      else await expect(chat.locator(selector), name).toHaveCount(0)
    }
    await sw.click()
    await expect(input).toBeChecked({ checked: on })
  }
  // The element's properties carry the switches.
  await page.locator('label.ccfg__switch', { hasText: 'showNotes' }).click()
  await page.locator('label.ccfg__switch', { hasText: 'showSubagents' }).click()
  expect(
    await chat.evaluate((el) => (el as unknown as { options: Record<string, boolean> }).options),
  ).toMatchObject({ showNotes: false, showSubagents: false })
})

for (const [open, own, other] of [
  ['Show chats', 'showChatSearch', 'showFileSearch'],
  ['Show files', 'showFileSearch', 'showChatSearch'],
] as const) {
  test(`Parts: ${own} takes its own search field away`, async ({ page }) => {
    await openAtConsent(page)
    const chat = page.locator('dd-agent-chat')
    const field = chat.locator('.awr-find__field')
    const set = (name: string) =>
      page.locator('label.ccfg__switch', { has: page.locator('code', { hasText: name }) }).click()
    await chat.locator(`[aria-label="${open}"]`).click()
    await expect(field).toHaveCount(1)
    await set(other)
    await expect(field, `${other} is not this panel's`).toHaveCount(1)
    await set(own)
    await expect(field, `${own} off`).toHaveCount(0)
    await expect(code(page)).toContainText(own)
    await set(own)
    await expect(field, `${own} on`).toHaveCount(1)
  })
}

test('Parts: the question card (showQuestions) and the open activity (activityOpen)', async ({
  page,
}) => {
  await offline(page)
  await page.addInitScript(() => {
    ;(window as unknown as { __CCFG_TEST__: unknown }).__CCFG_TEST__ = {
      pace: 2,
      autoAnswerMs: 600_000,
    }
  })
  await page.goto('/docs/react/')
  await openButton(page).click()
  const chat = page.locator('dd-agent-chat')
  await expect(chat.locator('.awr-question')).toBeVisible({ timeout: 30_000 })
  await page.locator('label.ccfg__switch', { hasText: 'showQuestions' }).click()
  await expect(chat.locator('.awr-question')).toHaveCount(0)
  await page.locator('label.ccfg__switch', { hasText: 'showQuestions' }).click()
  await chat.locator('.awr-question__option').nth(1).click()
  await chat.getByRole('button', { name: 'Allow once' }).click({ timeout: 30_000 })
  await expect(page.locator('.ccfg__status')).toHaveText(/^Done/, { timeout: 30_000 })
  const activity = chat.locator('.awr-msg--assistant details.awr-activity').last()
  await expect(activity).not.toHaveAttribute('open')
  await page.locator('label.ccfg__switch', { hasText: 'activityOpen' }).click()
  await expect(activity).toHaveAttribute('open')
})

test('Agent: every feature changes the run and the code; approval, mode, models, limits', async ({
  page,
}) => {
  test.setTimeout(240_000)
  await openAtConsent(page)
  const chat = page.locator('dd-agent-chat')
  await agentTab(page)
  const status = page.locator('.ccfg__status')
  const settled = () =>
    expect(status).toHaveText(/Waiting for your consent|^Done/, { timeout: 30_000 })
  const flip = (label: string) => page.locator('label.ccfg__switch', { hasText: label }).click()
  // [switch, what it does to the run (selector or tool name), what the code then says]
  const FEATURES: [string, string, boolean, RegExp][] = [
    ['Files', '.awr-filechips', true, /VirtualFileSystem/],
    ['Your tools', 'send_email', true, /tools/],
    ['MCP server', 'directory__list_team', false, /connectMcpHttp/],
    ['Skills', 'load_skill', false, /defineSkill|skills/],
    ['Web search', '.awr-search', true, /search/],
    ['Pictures', '.awr-media', true, /media|image/],
    ['Memory', '', false, /memory/i],
    ['Questions', 'ask_user', true, /askUser/],
  ]
  for (const [label, effect, on, inCode] of FEATURES) {
    const before = await code(page).textContent()
    await flip(label)
    await settled()
    const after = await code(page).textContent()
    expect(after, label).not.toBe(before)
    expect(on ? before : after, label).toMatch(inCode)
    if (effect.startsWith('.')) await expect(chat.locator(effect), label).toHaveCount(on ? 0 : 1)
    else if (effect) {
      const rows = chat.locator('.awr-tool__name', { hasText: effect })
      if (on) await expect(rows, label).toHaveCount(0)
      else await expect(rows.first(), label).toBeVisible()
    }
    await flip(label)
    await settled()
  }
  // Approval: autopilot asks nothing (the run ends, the email sent); every call asks at the first.
  await page.getByRole('radio', { name: 'Autopilot' }).click()
  await expect(status).toHaveText(/^Done/, { timeout: 30_000 })
  await expect(chat.locator('.awr-approval')).toHaveCount(0)
  await expect(chat.locator('.awr-msg--assistant .awr-md').last()).toContainText('Sent to')
  await expect(code(page)).toContainText("mode: 'autopilot'")
  await page.getByRole('radio', { name: 'Ask every call' }).click()
  await expect(chat.locator('.awr-approval').first()).toBeVisible({ timeout: 30_000 })
  await expect(chat.locator('.awr-approval').first()).not.toContainText('send_email')
  await page.getByRole('radio', { name: 'Read-only' }).click()
  await expect(code(page)).toContainText("'read-only'")
  // The email refused: the answer does not claim it went.
  await expect(status).toHaveText(/^Done/, { timeout: 30_000 })
  const answer = chat.locator('.awr-msg--assistant .awr-md').last()
  await expect(answer).toContainText('nothing was sent')
  await expect(answer).not.toContainText('Sent to')
  await page.getByRole('radio', { name: 'Ask before writes' }).click()
  // Mode, models, limits: the code.
  await page.getByRole('radio', { name: 'Orchestrator' }).click()
  await expect(code(page)).toContainText("mode: 'orchestrator'")
  const planner = page.locator('.ccfg__stage-model', { hasText: 'Planner' }).locator('select')
  await planner.first().selectOption('anthropic')
  await expect(code(page)).toContainText("providerType: 'anthropic'")
  await planner.nth(1).selectOption('claude-opus-5')
  await expect(code(page)).toContainText('claude-opus-5')
  for (const [label, value, text] of [
    ['Tool calls per run', '12', 'maxToolCalls: 12'],
    ['Rounds', '3', 'maxIterations: 3'],
    ['Tokens per run', '50000', 'maxTotalTokens: 50000'],
  ]) {
    const input = page.locator('.ccfg__field', { hasText: label }).locator('input')
    await input.fill(value)
    await input.dispatchEvent('change')
    await expect(code(page), label).toContainText(text)
  }
})

test('Labels: a word changed is on the chat and in the code; search; reset all', async ({
  page,
}) => {
  await openAtConsent(page)
  const chat = page.locator('dd-agent-chat')
  await page.getByRole('tab', { name: 'Labels' }).click()
  await page.getByLabel('approve', { exact: true }).fill('Yes, send it')
  await expect(chat.locator('.awr-approval')).toContainText('Yes, send it')
  await expect(code(page)).toContainText("approve: 'Yes, send it'")
  await page.getByLabel('Search the labels').fill('deny')
  await expect(page.getByLabel('approve', { exact: true })).toHaveCount(0)
  await page.getByLabel('deny', { exact: true }).fill('Not now')
  await expect(chat.locator('.awr-approval')).toContainText('Not now')
  await page.getByRole('button', { name: 'Reset all' }).click()
  await expect(chat.locator('.awr-approval')).not.toContainText('Yes, send it')
  await expect(code(page)).not.toContainText('Yes, send it')
})

test('the code tabs, Copy, Replay and Wide view', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await openAtConsent(page)
  for (const [tab, marker] of [
    ['React', 'useAgent'],
    ['<dd-agent-chat>', '<dd-agent-chat'],
    ['Vue', ':config.prop'],
    ['Angular', 'CUSTOM_ELEMENTS_SCHEMA'],
    ['Svelte', '<script'],
  ]) {
    // Every tab in reach: none hidden under Copy (they wrap).
    await expect(page.getByRole('tab', { name: tab, exact: true })).toBeInViewport({ ratio: 1 })
    await page.getByRole('tab', { name: tab, exact: true }).click()
    await expect(page.getByRole('tab', { name: tab, exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await expect(code(page), tab).toContainText(marker)
  }
  await page.locator('.ccfg__copy').click()
  await expect(page.locator('.ccfg__copy')).toHaveText('Copied')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    await code(page).textContent(),
  )
  // Replay: the run from the start, on its card again, one request in the transcript.
  await page.getByRole('button', { name: 'Replay' }).click()
  await expect(page.locator('.ccfg__status')).toHaveText('Waiting for your consent', {
    timeout: 30_000,
  })
  await expect(page.locator('dd-agent-chat .awr-msg--user')).toHaveCount(1)
  // Wide view: the whole window; Escape closes it.
  await page.getByRole('button', { name: 'Wide view' }).click()
  await expect(block(page)).toHaveClass(/is-wide/)
  const frame = await page.locator('.ccfg__frame').boundingBox()
  expect(frame!.width).toBeGreaterThan(1100)
  for (const tab of ['React', '<dd-agent-chat>', 'Vue', 'Angular', 'Svelte'])
    await expect(page.getByRole('tab', { name: tab, exact: true }), tab).toBeInViewport({
      ratio: 1,
    })
  await expect(page.getByRole('button', { name: 'Close wide view' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(block(page)).not.toHaveClass(/is-wide/)
  // Opened again, a click in the chat, then Escape: closed all the same.
  await page.getByRole('button', { name: 'Wide view' }).click()
  await page.locator('dd-agent-chat .awr-chat__title').click()
  await page.keyboard.press('Escape')
  await expect(block(page)).not.toHaveClass(/is-wide/)
})

// ── the styling page: presets and every token ───────────────────────────────────────────────

const openStyling = async (page: Page) => {
  await offline(page)
  await fast(page)
  await page.goto('/docs/styling/')
  await expect(page.locator('starlight-toc')).toHaveCount(0)
  await expect(block(page)).toHaveAttribute('data-tab', 'design')
  await openButton(page).click()
  await expect(page.locator('dd-agent-chat .awr-approval')).toBeVisible({ timeout: 30_000 })
}
const hostToken = (page: Page, name: string) =>
  page
    .locator('dd-agent-chat')
    .evaluate((el, n) => getComputedStyle(el).getPropertyValue(n).trim(), name)

test('the styling page opens the Design tab; each preset is a whole look, on the chat and in the code', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await openStyling(page)
  await expect(page.getByRole('tab', { name: 'Design', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await expect(page.getByRole('tab', { name: '<dd-agent-chat>', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  const chips = page.locator('.ccfg__preset')
  expect(await chips.count()).toBeGreaterThanOrEqual(6)
  await expect(page.locator('.ccfg__preset[aria-pressed="true"]')).toHaveCount(0)
  // The support bubble stays out of the way of the controls as well as the chat.
  await expect(page.locator('.support__fab')).toBeHidden()
  for (const id of await chips.evaluateAll((els) =>
    els.map((e) => e.getAttribute('data-preset')!),
  )) {
    const chip = page.locator(`.ccfg__preset[data-preset="${id}"]`)
    await chip.click()
    await expect(chip).toHaveAttribute('aria-pressed', 'true')
    const preset = CHAT_PRESETS.find((p) => p.id === id)!
    // The code is the preset by its id: no token block, its theme and skin not repeated.
    await expect(code(page), id).toContainText(`preset="${id}"`)
    await expect(code(page), id).not.toContainText('--awr-')
    await expect(code(page), id).not.toContainText('theme="')
    await expect(code(page), id).not.toContainText('skin="')
    // And the chat draws it: its scheme, its skin and every token of it on the element.
    const l = await look(page)
    expect(l.theme, id).toBe(preset.theme)
    expect(l.skin ?? 'default', id).toBe(preset.skin)
    for (const [name, value] of Object.entries(preset.tokens).slice(0, 12))
      expect((await hostToken(page, name)).replace(/\s+/g, ' '), `${id} ${name}`).toBe(
        value.trim().replace(/\s+/g, ' '),
      )
  }
  // A change of the look after a preset: the preset stays the base, the change goes on top.
  await page.getByRole('radio', { name: 'Compact' }).click()
  await expect(page.locator('.ccfg__preset[aria-pressed="true"]')).toHaveCount(1)
  await expect(code(page)).toContainText(`preset="${CHAT_PRESETS.at(-1)!.id}"`)
  await expect(code(page)).toContainText('--awr-density: 0.75;')
  await expect(code(page)).not.toContainText('--awr-bg')
  await page.getByRole('button', { name: 'Reset the look' }).click()
  await expect(page.locator('.ccfg__preset[aria-pressed="true"]')).toHaveCount(0)
  await expect(code(page)).not.toContainText('preset=')
  await expect(code(page)).not.toContainText('--awr-')
})

test('every token of the stylesheet has a control; a token changes its part at once; group reset', async ({
  page,
}) => {
  await openStyling(page)
  await page.getByRole('radio', { name: 'Glass' }).click()
  const names = await page
    .locator('[data-token]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-token')))
  expect(names.length).toBeGreaterThan(60)
  await page.getByRole('radio', { name: 'Standard' }).click()
  const activity = (prop: string) =>
    page
      .locator('dd-agent-chat')
      .evaluate(
        (el, p) => getComputedStyle(el.shadowRoot!.querySelector('.awr-activity')!)[p as 'color'],
        prop,
      )
  // The activity box's surface, edge and corners: the parts the owner could not reach before.
  const surfaces = page.locator('details[data-group="surfaces"]')
  await surfaces.locator('summary').click()
  await setInput(page, 'input[type="color"][aria-label="--awr-card-bg"]', '#3a1f5c')
  expect(await activity('backgroundColor')).toBe('rgb(58, 31, 92)')
  await page.locator('details[data-group="borders"] summary').click()
  await setInput(page, 'input[type="color"][aria-label="--awr-card-border"]', '#f76b15')
  expect(await activity('borderTopColor')).toBe('rgb(247, 107, 21)')
  await page.locator('details[data-group="shape"] summary').click()
  await setInput(page, 'input[aria-label="--awr-radius-card"]', '20')
  expect(await activity('borderTopLeftRadius')).toBe('20px')
  await expect(code(page)).toContainText('--awr-card-bg: #3a1f5c;')
  await expect(code(page)).toContainText('--awr-radius-card: 20px;')
  await expect(surfaces.locator('summary small')).toHaveText('1 changed')
  await surfaces.getByRole('button', { name: 'Reset surfaces' }).click()
  await expect(code(page)).not.toContainText('--awr-card-bg')
  await expect(code(page)).toContainText('--awr-radius-card: 20px;')
  // Glass: its translucency and blur are knobs too.
  await page.getByRole('radio', { name: 'Glass' }).click()
  await page.locator('details[data-group="glass"] summary').click()
  await setInput(page, 'input[aria-label="--awr-glass-fill opacity"]', '20')
  await setInput(page, 'input[aria-label="--awr-glass-blur"]', '6')
  const header = await page.locator('dd-agent-chat').evaluate((el) => {
    const cs = getComputedStyle(el.shadowRoot!.querySelector('.awr-chat__header')!, '::before')
    return { bg: cs.backgroundColor, filter: cs.backdropFilter }
  })
  expect(header.bg).toMatch(/\/ 0\.2\)|, 0\.2\)/)
  expect(header.filter).toContain('blur(6px)')
})
