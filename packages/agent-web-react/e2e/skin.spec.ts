// Runs in the light DOM and in a shadow root (the `shadow` project): `./test.ts`.
import { expect, test, type Locator, type Page } from './test.ts'
import { mockGemini, plan, type GeminiCall, type GeminiReply } from './gemini.ts'

// Skins (the ui package's styles.css, "Skins"): `<AgentChat skin>` puts `data-awr-skin` on the
// chat's root and switches the look at run time. The default look is the chat as it always was;
// `glass` blurs what is behind its surfaces, one layer at a time, readable over any page, and
// turns opaque where the device asks. The demo's settings switch it.

const openWithKey = async (page: Page) => {
  await page.goto('/')
  await page.getByPlaceholder('AIza…').fill('AIza-test-key')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
}

const chat = (page: Page) => page.locator('.awr-chat').first()

/** The demo's own switch (its settings, "Chat UI"). */
const setSkin = async (page: Page, skin: 'default' | 'glass') => {
  const panel = page.locator('.agentset')
  if (!(await panel.getByLabel('Chat skin').isVisible()))
    await page.locator('.agentset__title').click()
  await panel.getByLabel('Chat skin').selectOption(skin)
}

/** Plan one step, call `tool` once, then answer. */
const oneToolCall =
  (tool: string, args: Record<string, unknown>, answer: string) =>
  (c: GeminiCall): GeminiReply => {
    if (c.stage === 'planner') return plan('Do it')
    if (c.stage === 'executor')
      return c.functionResponses.length === 0 ? { call: { name: tool, args } } : { text: 'Done.' }
    return { text: answer }
  }

/** A chat with an answer, a tool row and a consent card waiting. */
const withConsentCard = async (page: Page) => {
  await mockGemini(page, oneToolCall('add_note', { text: 'glass' }, 'Added it.'))
  await openWithKey(page)
  await page.getByRole('button', { name: /^Tool consent: / }).click()
  await page.getByRole('menuitemradio', { name: /^Ask Run read-only/ }).click()
  await page.getByRole('textbox', { name: 'Message' }).fill('Add a note')
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.locator('.awr-approval')).toContainText('add_note')
}

/** What a part blurs: its own backdrop-filter and its ::before's. */
const blurOf = (el: Locator) =>
  el.evaluate((n) => ({
    own: getComputedStyle(n).backdropFilter,
    layer: getComputedStyle(n, '::before').backdropFilter,
    layerContent: getComputedStyle(n, '::before').content,
  }))

/** Every part of the chat that blurs (itself or its ::before), as paths, and any nesting. */
const blurredLayers = (page: Page) =>
  chat(page).evaluate((root) => {
    const blurs = (n: Element) =>
      getComputedStyle(n).backdropFilter !== 'none' ||
      getComputedStyle(n, '::before').backdropFilter !== 'none'
    const all = [root, ...root.querySelectorAll('*')].filter(blurs)
    const name = (n: Element) => `${n.tagName.toLowerCase()}.${[...n.classList].join('.')}`
    const nested = all.filter((n) => all.some((o) => o !== n && o.contains(n))).map((n) => name(n))
    return { layers: all.map(name), nested }
  })

const DEFAULT_PROBES = [
  '.awr-chat',
  '.awr-chat__header',
  '.awr-composer2',
  '.awr-msg--assistant .awr-msg__bubble',
  '.awr-approval',
]
/** Nothing focused, nothing hovered: a part's look at rest. */
const atRest = async (page: Page) => {
  await page.evaluate(() => (window.e2eDom.active() as HTMLElement | null)?.blur?.())
  await page.mouse.move(0, 0)
}

/** The computed look of a few parts (what a skin would change), at rest. */
const lookOf = async (page: Page) => {
  await atRest(page)
  return Promise.all(
    DEFAULT_PROBES.map((s) =>
      page
        .locator(s)
        .first()
        .evaluate((n) => {
          const c = getComputedStyle(n)
          const b = getComputedStyle(n, '::before')
          return [
            c.backgroundColor,
            c.backgroundImage,
            c.backdropFilter,
            c.boxShadow,
            c.borderTopColor,
            c.color,
            c.borderRadius,
            c.zIndex,
            c.isolation,
            b.content,
          ].join(' | ')
        }),
    ),
  )
}

test('switching skins at run time: default → glass → default, nothing reloaded', async ({
  page,
}) => {
  await withConsentCard(page)
  const root = chat(page)
  // Default: no attribute, nothing blurred anywhere.
  await expect(root).not.toHaveAttribute('data-awr-skin', /.*/)
  const before = await lookOf(page)
  expect((await blurredLayers(page)).layers).toEqual([])
  const marker = await page.evaluate(() => ((window as { e2eMark?: number }).e2eMark = 42))

  await setSkin(page, 'glass')
  await expect(root).toHaveAttribute('data-awr-skin', 'glass')
  expect(await root.evaluate((n) => getComputedStyle(n).backgroundImage)).toMatch(/gradient/)
  // The header and the message box blur on their ::before; the consent card itself.
  for (const s of ['.awr-chat__header', '.awr-composer2']) {
    const b = await blurOf(page.locator(s).first())
    expect(b.own, s).toBe('none')
    expect(b.layer, s).toMatch(/blur\(22px\)/)
  }
  expect((await blurOf(page.locator('.awr-approval').first())).own).toMatch(/blur\(22px\)/)
  // One layer at a time.
  const { layers, nested } = await blurredLayers(page)
  expect(layers.length).toBeGreaterThanOrEqual(3)
  expect(nested).toEqual([])
  // The run and the card are still there: switched in place.
  await expect(page.locator('.awr-approval')).toContainText('add_note')
  expect(await page.evaluate(() => (window as { e2eMark?: number }).e2eMark)).toBe(marker)

  await setSkin(page, 'default')
  await expect(root).not.toHaveAttribute('data-awr-skin', /.*/)
  expect((await blurredLayers(page)).layers).toEqual([])
  // Back to exactly the look it had.
  expect(await lookOf(page)).toEqual(before)
})

test('the default look is drawn the same before and after a round trip through glass', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await withConsentCard(page)
  await page.locator('.agentset__title').click()
  await page.locator('.agentset__title').click()
  const shot = async () => {
    await atRest(page)
    return chat(page).screenshot({ animations: 'disabled', caret: 'hide' })
  }
  const before = await shot()
  await setSkin(page, 'glass')
  await expect(chat(page)).toHaveAttribute('data-awr-skin', 'glass')
  await setSkin(page, 'default')
  await page.locator('.agentset__title').click()
  await expect(chat(page)).not.toHaveAttribute('data-awr-skin', /.*/)
  expect((await shot()).equals(before)).toBe(true)
})

/**
 * Text over glass: for every text of the chat's glass surfaces, its colour against the stack of
 * fills under it (from the surface down to the text), composited over every part of the skin's
 * own backdrop (its canvas and tints). WCAG AA (4.5:1).
 */
const glassContrast = (page: Page) =>
  chat(page).evaluate((root) => {
    const parse = (v: string) => {
      const m = /rgba?\(([^)]+)\)/.exec(v)
      if (!m) return undefined
      const p = m[1]!
        .split(/[\s,/]+/)
        .filter(Boolean)
        .map(Number)
      return { r: p[0]!, g: p[1]!, b: p[2]!, a: p[3] ?? 1 }
    }
    type C = { r: number; g: number; b: number; a: number }
    const over = (t: C, u: C): C => ({
      r: t.r * t.a + u.r * (1 - t.a),
      g: t.g * t.a + u.g * (1 - t.a),
      b: t.b * t.a + u.b * (1 - t.a),
      a: 1,
    })
    const lin = (c: number) => {
      const s = c / 255
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    }
    const lum = (c: C) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b)
    const ratio = (x: C, y: C) => {
      const a = lum(x)
      const b = lum(y)
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
    }
    const surfaces = [
      ...root.querySelectorAll(
        '.awr-chat__header, .awr-composer2, .awr-chat__sidebar, .awr-chat__files, .awr-menu, .awr-approval, .awr-question, .awr-elicit',
      ),
    ]
    // The backdrop the chat paints behind its glass: its canvas, each tint over it, both tints.
    const tokenColor = (name: string): C => {
      const probe = document.createElement('div')
      probe.style.backgroundColor = `var(${name})`
      root.append(probe)
      const c = parse(getComputedStyle(probe).backgroundColor)
      probe.remove()
      if (!c) throw new Error(`${name}: not a colour`)
      return c
    }
    const canvas = tokenColor('--awr-glass-canvas')
    const t1 = tokenColor('--awr-glass-tint-1')
    const t2 = tokenColor('--awr-glass-tint-2')
    const backdrop = [canvas, over(t1, canvas), over(t2, canvas), over(t2, over(t1, canvas))]
    const fails: string[] = []
    let checked = 0
    for (const surface of surfaces) {
      const own = parse(getComputedStyle(surface).backgroundColor)
      const layer = parse(getComputedStyle(surface, '::before').backgroundColor)
      const base = [own, layer].filter((c): c is C => !!c && c.a > 0)
      const walker = document.createTreeWalker(surface, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const el = node.parentElement
        if (!el || !node.textContent?.trim() || el.closest('[disabled], [aria-hidden="true"]'))
          continue
        const style = getComputedStyle(el)
        if (style.visibility === 'hidden' || style.display === 'none' || el.offsetParent === null)
          continue
        // The fills from the surface down to the text.
        const stack: C[] = [...base]
        const chain: Element[] = []
        for (let n: Element | null = el; n && n !== surface; n = n.parentElement) chain.unshift(n)
        let opaqueUnder = false
        for (const n of chain) {
          const bg = parse(getComputedStyle(n).backgroundColor)
          if (bg && bg.a > 0) stack.push(bg)
          if (bg && bg.a === 1) opaqueUnder = true
        }
        // An opaque fill of its own (a button, a chip): not text over glass.
        if (opaqueUnder) continue
        const text = parse(style.color)
        if (!text) continue
        let worst = Infinity
        for (const page of backdrop) {
          const under = stack.reduce((u, f) => over(f, u), page)
          worst = Math.min(worst, ratio(over(text, under), under))
        }
        checked += 1
        if (worst < 4.5)
          fails.push(
            `${el.className || el.tagName} "${node.textContent.trim().slice(0, 30)}" ${worst.toFixed(2)}`,
          )
      }
    }
    return { checked, fails }
  })

for (const scheme of ['dark', 'light'] as const)
  test(`guard contrast: text over glass is WCAG AA over the skin's backdrop (${scheme})`, async ({
    page,
  }) => {
    await withConsentCard(page)
    await setSkin(page, 'glass')
    await chat(page).evaluate((n, s) => n.setAttribute('data-awr-theme', s), scheme)
    await page.getByRole('button', { name: 'Show chats' }).click()
    const { checked, fails } = await glassContrast(page)
    expect(checked).toBeGreaterThan(5)
    expect(fails).toEqual([])
  })

/** The surfaces' backgrounds and blur under a media setting. */
const surfacesOf = (page: Page) =>
  Promise.all(
    ['.awr-chat__header', '.awr-composer2', '.awr-approval'].map((s) =>
      page
        .locator(s)
        .first()
        .evaluate((n) => {
          const own = getComputedStyle(n)
          const layer = getComputedStyle(n, '::before')
          const bg =
            own.backgroundColor === 'rgba(0, 0, 0, 0)' ? layer.backgroundColor : own.backgroundColor
          return { blur: own.backdropFilter !== 'none' || layer.backdropFilter !== 'none', bg }
        }),
    ),
  )
const isOpaque = (bg: string) => /^rgb\(/.test(bg) || /, 1\)$/.test(bg)

test('fallbacks: less transparency, more contrast and forced colours make glass opaque', async ({
  page,
}) => {
  await withConsentCard(page)
  await setSkin(page, 'glass')
  for (const s of await surfacesOf(page)) {
    expect(s.blur).toBe(true)
    expect(isOpaque(s.bg)).toBe(false)
  }
  const cdp = await page.context().newCDPSession(page)
  const emulate = (features: { name: string; value: string }[]) =>
    cdp.send('Emulation.setEmulatedMedia', { features })

  await emulate([{ name: 'prefers-reduced-transparency', value: 'reduce' }])
  for (const s of await surfacesOf(page)) {
    expect(s.blur).toBe(false)
    expect(isOpaque(s.bg), s.bg).toBe(true)
  }
  expect(await chat(page).evaluate((n) => getComputedStyle(n).backgroundImage)).toBe('none')

  await emulate([{ name: 'prefers-contrast', value: 'more' }])
  for (const s of await surfacesOf(page)) {
    expect(s.blur).toBe(false)
    expect(isOpaque(s.bg), s.bg).toBe(true)
  }
  // Every surface's edge drawn in a strong colour.
  const ring = await page
    .locator('.awr-composer2')
    .first()
    .evaluate((n) => getComputedStyle(n, '::before').boxShadow)
  expect(ring).toMatch(/rgb\(209, 213, 219\) 0px 0px 0px 1px inset/)

  await emulate([])
  await page.emulateMedia({ forcedColors: 'active' })
  for (const s of await surfacesOf(page)) expect(s.blur).toBe(false)
  await page.emulateMedia({ forcedColors: 'none' })
  for (const s of await surfacesOf(page)) expect(s.blur).toBe(true)
})

test('fallback: without backdrop-filter (the @supports rule applied) the surfaces are solid', async ({
  page,
}) => {
  await withConsentCard(page)
  await setSkin(page, 'glass')
  // Chromium supports backdrop-filter: the browser that does not is simulated by applying the
  // rules of the sheet's `@supports not (backdrop-filter …)` block unconditionally, wherever the
  // sheet is (the document, a shadow root).
  const applied = await page.evaluate(() => {
    const sheets = (root: Document | ShadowRoot): CSSStyleSheet[] => [
      ...root.styleSheets,
      ...root.adoptedStyleSheets,
    ]
    const roots: (Document | ShadowRoot)[] = [document]
    for (const el of document.querySelectorAll('*')) if (el.shadowRoot) roots.push(el.shadowRoot)
    let count = 0
    for (const root of roots) {
      let text = ''
      for (const sheet of sheets(root)) {
        let rules: CSSRuleList
        try {
          rules = sheet.cssRules
        } catch {
          continue
        }
        for (const rule of rules)
          if (rule instanceof CSSSupportsRule && /not .*backdrop-filter/.test(rule.conditionText))
            text += [...rule.cssRules].map((r) => r.cssText).join('\n')
      }
      if (!text) continue
      const extra = new CSSStyleSheet()
      extra.replaceSync(text)
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, extra]
      count += 1
    }
    return count
  })
  expect(applied).toBeGreaterThan(0)
  for (const s of await surfacesOf(page)) {
    expect(s.blur).toBe(false)
    expect(isOpaque(s.bg), s.bg).toBe(true)
  }
  // The backdrop stays: only the surfaces turn solid.
  expect(await chat(page).evaluate((n) => getComputedStyle(n).backgroundImage)).toMatch(/gradient/)
})

test.describe('phone', () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true })

  test('glass at 320 px: no sideways scroll, the side panel blurred over the chat', async ({
    page,
  }) => {
    await withConsentCard(page)
    await setSkin(page, 'glass')
    await page.locator('.agentset__title').click()
    await page.getByRole('button', { name: 'Show chats' }).click()
    const sidebar = chat(page).locator('> .awr-chat__sidebar')
    await expect(sidebar).toBeVisible()
    await expect.poll(() => sidebar.evaluate((n) => n.getAnimations().length)).toBe(0)
    expect((await blurOf(sidebar)).own).toMatch(/blur\(22px\)/)
    expect((await blurredLayers(page)).nested).toEqual([])
    const measure = () =>
      page.evaluate(() => {
        const width = document.documentElement.clientWidth
        const roots: (Document | ShadowRoot)[] = [document]
        for (let i = 0; i < roots.length; i++)
          for (const el of roots[i]!.querySelectorAll('*'))
            if (el.shadowRoot) roots.push(el.shadowRoot)
        // What reaches past the right edge - elements and the text in them (named in the failure).
        const wide: string[] = []
        for (const root of roots)
          for (const el of root.querySelectorAll('*')) {
            const r = el.getBoundingClientRect()
            const range = document.createRange()
            range.selectNodeContents(el)
            const t = range.getBoundingClientRect()
            if (r.right > width + 0.5 || (el.childElementCount === 0 && t.right > width + 0.5))
              wide.push(
                `${el.tagName.toLowerCase()}.${String(el.className).split(' ').join('.')} ${Math.round(Math.max(r.right, t.right))}`,
              )
          }
        return { overflow: document.documentElement.scrollWidth - width, wide: wide.slice(0, 8) }
      })
    // The skin adds no sideways scroll to the page: measured against the same page in the
    // default skin (the demo page's own layout is the demo's tests' business).
    const glass = await measure()
    await setSkin(page, 'default')
    const plain = await measure()
    expect(
      glass.overflow,
      `glass: ${glass.wide.join(' | ')} / default: ${plain.wide.join(' | ')}`,
    ).toBeLessThanOrEqual(Math.max(0, plain.overflow))
  })
})
