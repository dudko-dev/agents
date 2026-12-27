import { expect, test, type Page } from './test.ts'

// The Flutter app at /app-flutter/ on the BUILT site, served as Cloudflare serves it
// (e2e/serve.mjs: public/_headers, public/_redirects, the static assets' html handling): the page
// says what it is before and without the app, Flutter starts and shows the chat under its
// settings, nothing is fetched from another host, an unknown path there is a real 404, the
// headers are the ones meant, the MCP sign-in's redirect page hands the registered address back,
// and no other page of the site loads anything of Flutter.

const BASE = '/app-flutter/'

/** Every request the page makes to another host is refused and recorded. */
const refuseOtherHosts = async (page: Page) => {
  const refused: string[] = []
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => {
    refused.push(route.request().url())
    return route.abort()
  })
  return refused
}

/**
 * Flutter draws a canvas: what a test (and a screen reader) can find is its semantics tree, built
 * when the "Enable accessibility" placeholder is activated. Waits for the app's first frame - the
 * page's own words are removed then -, turns the tree on and waits for the first node.
 */
const startFlutter = async (page: Page) => {
  await expect(page.locator('flutter-view')).toBeAttached({ timeout: 45_000 })
  await expect(page.locator('#intro')).toHaveCount(0, { timeout: 45_000 })
  await page.locator('flt-semantics-placeholder').evaluate((el: HTMLElement) => el.click())
  await expect(page.locator('flt-semantics').first()).toBeAttached()
}

test('the page in its HTML: head, one h1, the description and links, a <noscript>', async ({
  request,
}) => {
  const res = await request.get(BASE)
  expect(res.status()).toBe(200)
  const html = await res.text()
  expect(html).toContain('<html lang="en">')
  expect(html).toContain('<base href="/app-flutter/">')
  expect(html).toContain('<title>AI Agent by dudko.dev · the agent app on your own key</title>')
  expect(html).toContain('<link rel="canonical" href="https://agent.dudko.dev/app-flutter/">')
  expect(html).toContain('content="https://agent.dudko.dev/og/app-flutter.png"')
  expect(html.match(/<h1[\s>]/g)).toHaveLength(1)
  expect(html).toMatch(/<noscript><p>[^<]*JavaScript and WebAssembly/)
  expect(html).not.toMatch(/name="robots"[^>]*noindex/)
  // The card and the icon it names are in the site.
  for (const path of ['/og/app-flutter.png', `${BASE}favicon.svg`, `${BASE}manifest.json`]) {
    expect((await request.get(path)).status(), path).toBe(200)
  }
})

test('without JavaScript the page still says what it is (320 px, no sideways scroll)', async ({
  browser,
}) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 320, height: 640 },
    isMobile: true,
    hasTouch: true,
  })
  const page = await context.newPage()
  await page.goto(BASE)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/AI Agent by dudko.dev/)
  // (Playwright's text selectors skip <noscript>: the element itself is asked.)
  const noscript = page.locator('#intro noscript p')
  await expect(noscript).toBeVisible()
  await expect(noscript).toContainText('The app needs JavaScript and WebAssembly')
  // A separate app: no link to the web demo or the app.
  await expect(page.getByRole('link', { name: 'The web demo' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'The Flutter package on pub.dev' })).toBeVisible()
  const box = await page.locator('#intro').boundingBox()
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(321)
  await context.close()
})

test('while the app loads the page is not blank: its words and "Loading the app…"', async ({
  page,
}) => {
  await refuseOtherHosts(page)
  // The app's code never arrives: the loading state is what stays on the screen.
  let release = () => {}
  const held = new Promise<void>((done) => (release = done))
  await page.route(/\/app-flutter\/main\.dart\.(wasm|mjs|js)$/, async (route) => {
    await held
    await route.abort()
  })
  await page.goto(BASE)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/AI Agent by dudko.dev/)
  await expect(page.getByRole('status')).toHaveText('Loading the app…')
  release()
})

test('Flutter starts: the start screen, a provider or a server, no error, nothing from another host', async ({
  page,
}) => {
  const refused = await refuseOtherHosts(page)
  const errors: string[] = []
  const failed: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => r.status() >= 400 && failed.push(`${r.status()} ${r.url()}`))
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(BASE)
  await startFlutter(page)

  // The app's start screen: a card per provider; a provider's card asks for its key (an agent
  // on this device) ...
  const google = page.getByRole('button', { name: 'Google AI', exact: true })
  await expect(google).toBeAttached()
  await google.click()
  // The key form as the app's: the key field, Connect (the key is checked against the
  // provider's model list before it is kept).
  await expect(page.getByRole('textbox', { name: 'API key' })).toBeAttached()
  await expect(page.getByRole('button', { name: 'Connect', exact: true })).toBeAttached()
  // ... and the agent on a server asks for an address, not a key.
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  // The last card is below the fold at this size. The scroll is Flutter's own and takes a frame:
  // a click sent with it lands where the card was.
  const server = page.getByRole('button', { name: 'A server (agent backend)', exact: true })
  await server.scrollIntoViewIfNeeded()
  await expect(server).toBeInViewport({ ratio: 1 })
  await server.click()
  await expect(page.getByRole('button', { name: 'Connect', exact: true })).toBeAttached()

  expect(errors, 'console errors').toEqual([])
  expect(failed, 'failed requests').toEqual([])
  expect(refused, 'requests to other hosts').toEqual([])
  // The engine and the app come from the page's own directory, and the page is not isolated
  // (public/_headers says why): the pop-up of the MCP sign-in keeps its way back.
  expect(await page.evaluate(() => self.crossOriginIsolated)).toBe(false)
})

for (const width of [320, 390, 1280])
  test.describe(`${width} px`, () => {
    if (width < 768) test.use({ isMobile: true, hasTouch: true })
    test(`the app at ${width} px: fills the window, no sideways scroll`, async ({ page }) => {
      await refuseOtherHosts(page)
      await page.setViewportSize({ width, height: 800 })
      await page.goto(BASE)
      await startFlutter(page)
      const google = page.getByRole('button', { name: 'Google AI', exact: true })
      await expect(google).toBeAttached()
      const { scroll, inner, view } = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        inner: window.innerWidth,
        view: document.querySelector('flutter-view')!.getBoundingClientRect().width,
      }))
      expect(scroll).toBeLessThanOrEqual(inner)
      expect(Math.abs(view - inner)).toBeLessThanOrEqual(1)
      // The button a person presses is inside the window.
      const button = await google.boundingBox()
      expect(button!.x).toBeGreaterThanOrEqual(0)
      expect(button!.x + button!.width).toBeLessThanOrEqual(inner + 1)
    })
  })

test('/app-flutter goes to /app-flutter/, and an unknown path under it is a real 404', async ({
  request,
}) => {
  const bare = await request.get('/app-flutter', { maxRedirects: 0 })
  expect(bare.status()).toBe(307)
  expect(bare.headers()['location']).toBe(BASE)
  for (const path of [
    `${BASE}x`,
    `${BASE}chat/1`,
    `${BASE}index.htm`,
    `${BASE}assets/missing.js`,
    `${BASE}canvaskit/missing.wasm`,
    '/app-flutter.html',
  ]) {
    const res = await request.get(path, { maxRedirects: 0 })
    expect(res.status(), path).toBe(404)
    expect(await res.text(), path).toMatch(/noindex/)
  }
})

test("the old address /demo-flutter/ is not redirected: it is the site's 404 page", async ({
  request,
}) => {
  for (const path of ['/demo-flutter/', '/demo-flutter', '/demo-flutter/auth.html']) {
    const res = await request.get(path, { maxRedirects: 0 })
    expect(res.status(), path).toBe(404)
    const html = await res.text()
    expect(html, path).toMatch(/noindex/)
    expect(html, path).not.toContain('flutter_bootstrap')
  }
})

test('the headers: revalidated and never immutable, typed, no cross-origin isolation', async ({
  request,
}) => {
  for (const [path, type] of [
    [BASE, 'text/html'],
    [`${BASE}flutter_bootstrap.js`, 'text/javascript'],
    [`${BASE}main.dart.mjs`, 'text/javascript'],
    [`${BASE}main.dart.wasm`, 'application/wasm'],
    [`${BASE}canvaskit/skwasm.wasm`, 'application/wasm'],
    [`${BASE}assets/FontManifest.json`, 'application/json'],
    [`${BASE}manifest.json`, 'application/manifest+json'],
  ] as const) {
    const res = await request.get(path)
    expect(res.status(), path).toBe(200)
    const headers = res.headers()
    expect(headers['content-type'], path).toContain(type)
    expect(headers['cache-control'], path).toBe('public, max-age=0, must-revalidate')
    expect(headers['x-content-type-options'], path).toBe('nosniff')
    expect(headers['cross-origin-opener-policy'], path).toBeUndefined()
    expect(headers['cross-origin-embedder-policy'], path).toBeUndefined()
    expect(headers['content-security-policy'], path).toBeUndefined()
    expect(headers['x-robots-tag'], path).toBeUndefined()
  }
})

test('the MCP sign-in comes back: auth.html hands the REGISTERED address to the page that opened it', async ({
  page,
  request,
}) => {
  // As Cloudflare answers a page asked with its extension: a redirect that keeps the query.
  const asked = `${BASE}auth.html?code=abc&state=xyz`
  const res = await request.get(asked, { maxRedirects: 0 })
  expect(res.status()).toBe(307)
  expect(res.headers()['location']).toBe(`${BASE}auth?code=abc&state=xyz`)
  const served = await request.get(asked)
  expect(served.status()).toBe(200)
  expect(served.headers()['x-robots-tag']).toBe('noindex')

  await refuseOtherHosts(page)
  await page.goto(BASE)
  await page.evaluate(() => {
    const w = window as unknown as { got: unknown[] }
    w.got = []
    window.addEventListener('message', (e) => e.origin === location.origin && w.got.push(e.data))
  })
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    page.evaluate((url) => void window.open(url, '_blank', 'width=480,height=640'), asked),
  ])
  await expect.poll(() => popup.isClosed()).toBe(true)
  const origin = new URL(page.url()).origin
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { got: unknown[] }).got))
    .toEqual([{ 'flutter-web-auth-2': `${origin}${BASE}auth.html?code=abc&state=xyz` }])
})

test('the home page and the footer link the Flutter app, and no page loads anything of Flutter', async ({
  page,
}) => {
  await refuseOtherHosts(page)
  const flutter: string[] = []
  page.on('request', (r) => {
    if (/app-flutter|main\.dart|canvaskit|flutter/i.test(new URL(r.url()).pathname))
      flutter.push(r.url())
  })
  await page.setViewportSize({ width: 1280, height: 800 })
  for (const path of ['/', '/docs/', '/support/']) {
    await page.goto(path)
    await page.waitForLoadState('networkidle')
  }
  expect(flutter).toEqual([])
  await page.goto('/')
  await expect(page.getByRole('link', { name: 'a Flutter app' })).toHaveAttribute('href', BASE)
  await expect(page.locator(`footer a[href="${BASE}"]`)).toHaveText('Flutter app')
  await page.goto('/support/')
  await expect(page.locator(`a[href="${BASE}"]`)).toHaveCount(1)
  await expect(page.locator(`footer a[href="${BASE}"]`)).toHaveCount(1)
  // The docs have their own footer: no link there.
  await page.goto('/docs/')
  await expect(page.locator(`a[href="${BASE}"]`)).toHaveCount(0)
})
