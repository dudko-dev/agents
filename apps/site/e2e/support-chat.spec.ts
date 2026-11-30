import { readdirSync, readFileSync } from 'node:fs'
import { expect, test, type Page, type Request } from '@playwright/test'

// The support chat (src/components/SupportChat.astro + src/scripts/support-chat.ts) on the BUILT
// site under its own headers. The support Worker and Cloudflare Turnstile are routes here: nothing
// leaves the machine (any other outside host is refused and counted).

const BACKEND = 'https://support.agent.dudko.dev'
const TURNSTILE = 'https://challenges.cloudflare.com'

// Turnstile's API as the page uses it (appearance 'interaction-only'): render() passes invisibly
// and calls back with a token; with window.__tsInteractive set, Cloudflare "asks the visitor" -
// the widget shows (before-interactive) until the visitor answers (window.__tsAnswer()).
const TURNSTILE_STUB = `window.turnstile = {
  render(el, o) {
    window.__turnstile = { sitekey: o.sitekey, size: o.size, theme: o.theme, appearance: o.appearance }
    if (!window.__tsInteractive) {
      setTimeout(() => o.callback('test-token'), 30)
      return 'w1'
    }
    const box = document.createElement('div')
    box.className = 'ts-stub'
    box.style.cssText = 'height:65px;background:#222;width:' + (o.size === 'compact' ? 150 : 300) + 'px'
    el.append(box)
    o['before-interactive-callback']?.()
    window.__tsAnswer = () => {
      box.remove()
      o['after-interactive-callback']?.()
      o.callback('test-token')
    }
    return 'w1'
  },
  reset() {},
}`

interface Net {
  turnstile: string[]
  backend: Request[]
  elsewhere: string[]
}

const fake = async (page: Page): Promise<Net> => {
  const net: Net = { turnstile: [], backend: [], elsewhere: [] }
  const origin = new URL(test.info().project.use.baseURL!).origin
  await page.addInitScript(() => {
    ;(window as unknown as { __csp: string[] }).__csp = []
    document.addEventListener('securitypolicyviolation', (e) =>
      (window as unknown as { __csp: string[] }).__csp.push(
        `${e.violatedDirective} ${e.blockedURI}`,
      ),
    )
  })
  await page.route('**/*', async (route) => {
    const url = route.request().url()
    if (url.startsWith(origin) || url.startsWith('data:')) return route.fallback()
    if (url.startsWith(`${TURNSTILE}/`)) {
      net.turnstile.push(url)
      return route.fulfill({ contentType: 'text/javascript', body: TURNSTILE_STUB })
    }
    if (url.startsWith(`${BACKEND}/`)) {
      const req = route.request()
      const cors = {
        'access-control-allow-origin': origin,
        'access-control-allow-credentials': 'true',
        'access-control-allow-headers': 'content-type, cf-turnstile-response, accept',
        'access-control-allow-methods': 'GET, POST, OPTIONS',
      }
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
      net.backend.push(req)
      return route.fulfill({
        status: 503,
        headers: cors,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'unavailable' }),
      })
    }
    net.elsewhere.push(url)
    return route.abort()
  })
  return net
}

const cspViolations = (page: Page) =>
  page.evaluate(() => (window as unknown as { __csp: string[] }).__csp)

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    width: document.documentElement.clientWidth,
  }))

// The in-browser agent's run time - the core, the AI SDK, zod: a REMOTE chat needs none of it
// (the ui package loads the core only to build an agent in the page). Markers that only that code
// has: the core's storage channel, the AI SDK's error names, zod's.
const AGENT_RUNTIME = /@dudko\.dev\/agent-web\/storage:|AI_APICallError|ZodError/

const ASTRO = new URL('../dist/_astro/', import.meta.url)

/** The support chat's chunk and every file it imports STATICALLY (what its first open loads). */
const supportChunkGraph = (): string[] => {
  const files = readdirSync(ASTRO)
  const entry = files.find((f) => /^support-chat\.[\w-]+\.js$/.test(f))
  expect(entry, 'the support chat chunk is built').toBeTruthy()
  const seen = new Set<string>([entry!])
  const queue = [entry!]
  while (queue.length) {
    const code = readFileSync(new URL(queue.pop()!, ASTRO), 'utf8')
    for (const [, dep] of code.matchAll(/(?:\bfrom|\bimport)\s*["']\.\/([^"']+\.js)["']/g)) {
      if (!seen.has(dep)) {
        seen.add(dep)
        queue.push(dep)
      }
    }
  }
  return [...seen]
}

const fab = (page: Page) => page.locator('.support__fab')
const panel = (page: Page) => page.locator('#support-panel')

test('the support chunk carries none of the in-browser agent (static imports of the built files)', () => {
  const graph = supportChunkGraph()
  let bytes = 0
  for (const file of graph) {
    const code = readFileSync(new URL(file, ASTRO), 'utf8')
    bytes += code.length
    expect(code, `${file} carries the agent's run time`).not.toMatch(AGENT_RUNTIME)
  }
  // The element (React and the chat inside) is ~0.6 MB; with the core it was 1.35 MB. A bound so
  // growth is noticed.
  expect(bytes).toBeLessThan(900_000)
  // The core is still a lazy chunk beside it (the element's agent built in a page), never loaded
  // by this page: some built file has it.
  expect(
    readdirSync(ASTRO).some((f) => AGENT_RUNTIME.test(readFileSync(new URL(f, ASTRO), 'utf8'))),
  ).toBe(true)
})

test('closed: only the button - no element, no Turnstile, no backend', async ({ page }) => {
  const net = await fake(page)
  const scripts: string[] = []
  page.on('request', (r) => {
    if (r.resourceType() === 'script') scripts.push(r.url())
  })
  await page.goto('/')
  await page.waitForLoadState('networkidle')
  await expect(fab(page)).toBeVisible()
  await expect(fab(page)).toHaveAccessibleName(/support chat/i)
  await expect(fab(page)).toHaveAttribute('aria-expanded', 'false')
  await expect(panel(page)).toBeHidden()
  const box = (await fab(page).boundingBox())!
  expect(box.width).toBeGreaterThanOrEqual(44)
  expect(box.height).toBeGreaterThanOrEqual(44)
  const view = page.viewportSize()!
  // Bottom-right corner.
  expect(box.x + box.width).toBeGreaterThan(view.width - 40)
  expect(box.y + box.height).toBeGreaterThan(view.height - 40)
  // (a constructor does not cross evaluate(): ask for a boolean)
  expect(await page.evaluate(() => Boolean(customElements.get('dd-agent-chat')))).toBe(false)
  expect(scripts.filter((s) => /support-chat\./.test(s))).toEqual([])
  expect(net.turnstile).toEqual([])
  expect(net.backend).toEqual([])
  expect(net.elsewhere).toEqual([])
})

test('opens and closes: the button, the ×, Esc; the focus comes back; loaded once', async ({
  page,
}) => {
  const net = await fake(page)
  await page.goto('/')
  await fab(page).click()
  await expect(panel(page)).toBeVisible()
  await expect(fab(page)).toHaveAttribute('aria-expanded', 'true')
  await expect(panel(page)).toBeFocused()
  // The element, loaded now, in text-only mode against the support Worker.
  const chat = page.locator('#support-panel dd-agent-chat')
  await expect(chat).toHaveCount(1)
  expect(await page.evaluate(() => Boolean(customElements.get('dd-agent-chat')))).toBe(true)
  await expect(chat).toHaveAttribute('backend', BACKEND)
  await expect(chat).toHaveAttribute('backend-credentials', 'include')
  await expect(chat).toHaveAttribute('text-only', '')
  // Turnstile runs invisibly (interaction-only): nothing of it on screen once it passed.
  await expect
    .poll(() => page.evaluate(() => (window as any).__turnstile?.sitekey))
    .toBe('0x4AAAAAAGaApN5OvxgjFhEi')
  expect(await page.evaluate(() => (window as any).__turnstile.appearance)).toBe('interaction-only')
  await expect(page.locator('.support__check')).toBeHidden()
  // The composer: a message box, no "/" commands, no "+".
  const box = chat.locator('textarea')
  await expect(box).toBeVisible()
  await expect(chat.getByRole('button', { name: 'Commands' })).toHaveCount(0)
  await expect(chat.getByRole('button', { name: /attach/i })).toHaveCount(0)

  // Esc closes and gives the focus back to the button.
  await box.focus()
  await page.keyboard.press('Escape')
  await expect(panel(page)).toBeHidden()
  await expect(fab(page)).toBeFocused()
  // Keyboard: Enter on the button opens, the × closes.
  await page.keyboard.press('Enter')
  await expect(panel(page)).toBeVisible()
  await page.locator('.support__close').click()
  await expect(panel(page)).toBeHidden()
  await expect(fab(page)).toBeFocused()
  // The button closes it too.
  await fab(page).click()
  await expect(panel(page)).toBeVisible()
  await fab(page).click()
  await expect(panel(page)).toBeHidden()
  // One element, one Turnstile script, however often it opened.
  await expect(page.locator('dd-agent-chat')).toHaveCount(1)
  expect(net.turnstile).toHaveLength(1)
  expect(net.elsewhere).toEqual([])
})

test('the first message goes to the support Worker with the Turnstile token; no CSP violation', async ({
  page,
}) => {
  const net = await fake(page)
  // Every script the page loads while the chat opens and sends: none of the agent's run time.
  const scripts: Promise<string>[] = []
  page.on('response', (r) => {
    if (r.request().resourceType() === 'script' && r.url().includes('/_astro/'))
      scripts.push(r.text().then((code) => (AGENT_RUNTIME.test(code) ? r.url() : '')))
  })
  const res = await page.goto('/')
  // If the site's pages ever get a policy, it must let the two hosts in.
  const csp = res!.headers()['content-security-policy']
  if (csp) {
    expect(csp).toMatch(/connect-src[^;]*https:\/\/support\.agent\.dudko\.dev/)
    expect(csp).toMatch(/script-src[^;]*https:\/\/challenges\.cloudflare\.com/)
    expect(csp).toMatch(/frame-src[^;]*https:\/\/challenges\.cloudflare\.com/)
  }
  await fab(page).click()
  const box = page.locator('#support-panel dd-agent-chat textarea')
  await box.fill('How do I install the Node agent?')
  await box.press('Enter')
  await expect.poll(() => net.backend.length).toBeGreaterThan(0)
  const first = net.backend[0]!
  expect(first.method()).toBe('POST')
  expect(new URL(first.url()).pathname).toBe('/sessions')
  expect(await first.headerValue('cf-turnstile-response')).toBe('test-token')
  expect(scripts.length).toBeGreaterThan(0)
  expect((await Promise.all(scripts)).filter(Boolean)).toEqual([])
  expect(await cspViolations(page)).toEqual([])
  const reports = await (await page.request.get('/__csp-reports')).json()
  expect(reports).toEqual([])
  expect(net.elsewhere).toEqual([])
})

test('a challenge Cloudflare asks: shown instead of the chat until the visitor answers', async ({
  page,
}) => {
  const net = await fake(page)
  await page.addInitScript(() => ((window as any).__tsInteractive = true))
  await page.goto('/')
  await fab(page).click()
  await expect(page.locator('.support__check')).toBeVisible()
  await expect(page.locator('.support__check-note')).toHaveText(/quick check/)
  await expect(page.locator('.ts-stub')).toBeVisible()
  // No message box until the check has passed.
  const box = page.locator('#support-panel dd-agent-chat textarea')
  await expect(box).toBeHidden()
  await page.evaluate(() => (window as any).__tsAnswer())
  await expect(page.locator('.support__check')).toBeHidden()
  await expect(box).toBeVisible()
  await box.fill('How do I install the Node agent?')
  await box.press('Enter')
  await expect.poll(() => net.backend.length).toBeGreaterThan(0)
  expect(await net.backend[0]!.headerValue('cf-turnstile-response')).toBe('test-token')
})

test('a docs page has it too; the app does not', async ({ page }) => {
  await fake(page)
  await page.goto('/docs/')
  await expect(fab(page)).toBeVisible()
  // Clickable: nothing of Starlight's layout (the sidebars) over it.
  await fab(page).click()
  await expect(panel(page)).toBeVisible()
  await expect(page.locator('#support-panel dd-agent-chat textarea')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel(page)).toBeHidden()
  await page.goto('/app/')
  await expect(page.locator('[data-support-chat]')).toHaveCount(0)
})

for (const width of [320, 390]) {
  test(`phone ${width} px: a full-screen sheet with its own ×, no sideways scroll`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 700 })
    const net = await fake(page)
    // The widget on screen (a challenge asked), to check it fits the sheet.
    await page.addInitScript(() => ((window as any).__tsInteractive = true))
    await page.goto('/')
    let s = await noSidewaysScroll(page)
    expect(s.scroll).toBeLessThanOrEqual(s.width)
    await fab(page).click()
    await expect(panel(page)).toBeVisible()
    await expect(page.locator('.ts-stub')).toBeVisible()
    const p = (await panel(page).boundingBox())!
    expect(p.x).toBeCloseTo(0, 0)
    expect(p.y).toBeCloseTo(0, 0)
    expect(p.width).toBeCloseTo(width, 0)
    expect(p.height).toBeCloseTo(700, 0)
    // The round button is under the sheet; the sheet's × is the way out.
    await expect(fab(page)).toBeHidden()
    const close = page.locator('.support__close')
    const c = (await close.boundingBox())!
    expect(c.width).toBeGreaterThanOrEqual(44)
    expect(c.height).toBeGreaterThanOrEqual(44)
    expect(c.x + c.width).toBeLessThanOrEqual(width)
    // Nothing of the sheet goes past its edge, Turnstile included (compact at 320).
    const over = await page.evaluate(() => {
      const panel = document.getElementById('support-panel')!
      const right = panel.getBoundingClientRect().right
      return [...panel.querySelectorAll('*')]
        .filter((el) => el.getBoundingClientRect().right > right + 0.5)
        .map((el) => el.className || el.tagName)
    })
    expect(over).toEqual([])
    if (width === 320)
      expect(await page.evaluate(() => (window as any).__turnstile.size)).toBe('compact')
    s = await noSidewaysScroll(page)
    expect(s.scroll).toBeLessThanOrEqual(s.width)
    await close.click()
    await expect(panel(page)).toBeHidden()
    await expect(fab(page)).toBeFocused()
    s = await noSidewaysScroll(page)
    expect(s.scroll).toBeLessThanOrEqual(s.width)
    expect(net.elsewhere).toEqual([])
  })
}
