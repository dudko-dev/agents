import { expect, test, type Page } from './test.ts'

// The contact page (src/pages/contact.astro + src/scripts/contact-form.ts) on the BUILT site.
// Cloudflare Turnstile and the Worker's endpoint (POST /api/contact, apps/worker - not served by
// e2e/serve.mjs) are routes here; nothing leaves the machine. The endpoint's own guards are the
// Worker's tests (apps/worker/tests/contact.test.ts): here, what a person sees and what the page
// sends.

const TURNSTILE = 'https://challenges.cloudflare.com'

// Turnstile as the page uses it (explicit render): records the options, calls back with a token,
// and reset() makes a new one - as the real widget does.
const TURNSTILE_STUB = `(() => {
  let opts, runs = 0
  const run = () => {
    runs += 1
    window.__tsRuns = runs
    setTimeout(() => opts.callback('XXXX.DUMMY.TOKEN.' + runs), 20)
  }
  window.turnstile = {
    render(el, o) {
      opts = o
      window.__turnstile = { sitekey: o.sitekey, action: o.action, theme: o.theme, size: o.size, appearance: o.appearance }
      const box = document.createElement('div')
      box.style.cssText = 'background:#222;' + (o.size === 'compact' ? 'width:150px;height:140px' : 'width:100%;min-width:300px;height:65px')
      el.append(box)
      run()
      return 'w1'
    },
    reset() { run() },
  }
})()`

interface Net {
  sent: Record<string, string>[]
  elsewhere: string[]
}

/** Turnstile and the endpoint as routes; `answer` says what the endpoint answers next. */
const fake = async (
  page: Page,
  answer: () => { status: number; body: unknown } = () => ({ status: 200, body: { ok: true } }),
): Promise<Net> => {
  const net: Net = { sent: [], elsewhere: [] }
  const origin = new URL(test.info().project.use.baseURL!).origin
  await page.route('**/*', async (route) => {
    const req = route.request()
    const url = req.url()
    if (url === `${origin}/api/contact`) {
      expect(req.method()).toBe('POST')
      expect(req.headers()['content-type']).toBe('application/json')
      net.sent.push(JSON.parse(req.postData() ?? '{}'))
      const { status, body } = answer()
      return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    }
    if (url.startsWith(origin) || url.startsWith('data:')) return route.fallback()
    if (url.startsWith(`${TURNSTILE}/turnstile/v0/api.js`)) {
      return route.fulfill({ contentType: 'text/javascript', body: TURNSTILE_STUB })
    }
    net.elsewhere.push(url)
    return route.abort()
  })
  return net
}

const MESSAGE = 'The app crashes when I open the settings.'

const fill = async (page: Page) => {
  await page.locator('#contact-product').selectOption('app-ios')
  await page.locator('#contact-kind').selectOption('bug')
  await page.locator('#contact-name').fill('Ann Example')
  await page.locator('#contact-email').fill('ann@example.com')
  await page.locator('#contact-message').fill(MESSAGE)
}

const status = (page: Page) => page.locator('[data-contact-status]')

test('fill in and send: one request with the fields and the token, then the thank-you', async ({
  page,
}) => {
  let release: () => void = () => {}
  const held = new Promise<void>((r) => (release = r))
  const net = await fake(page)
  await page.route('**/api/contact', async (route) => {
    await held
    return route.fallback()
  })
  await page.goto('/contact/')
  await expect(page.locator('[data-contact-fallback]')).toBeHidden()
  // The test key on a host that is not the site's own, the action, the site's dark theme.
  await expect
    .poll(() => page.evaluate(() => (window as any).__turnstile))
    .toEqual({
      sitekey: '1x00000000000000000000AA',
      action: 'contact',
      theme: 'dark',
      size: 'flexible',
      appearance: 'interaction-only',
    })
  // The check passed: it gives way to the Send button, as in the support chat.
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
  await expect(page.locator('[data-contact-check]')).toBeHidden()
  await expect(page.locator('[data-contact-checking]')).toBeHidden()
  await fill(page)
  await expect(page.locator('[data-contact-counter]')).toHaveText(`${MESSAGE.length} / 5,000`)
  const send = page.getByRole('button', { name: 'Send' })
  await send.click()
  // Busy while the request is out.
  await expect(page.getByRole('button', { name: 'Sending…' })).toBeDisabled()
  await expect(status(page)).toHaveText('Sending your message…')
  release()
  await expect(page.getByRole('heading', { name: /your message is on its way/ })).toBeFocused()
  await expect(page.locator('[data-contact-reply]')).toHaveText('ann@example.com')
  await expect(page.locator('form')).toBeHidden()
  expect(net.sent).toEqual([
    {
      product: 'app-ios',
      kind: 'bug',
      name: 'Ann Example',
      email: 'ann@example.com',
      message: 'The app crashes when I open the settings.',
      website: '',
      'cf-turnstile-response': 'XXXX.DUMMY.TOKEN.1',
    },
  ])
  expect(net.elsewhere).toEqual([])
})

test('?product=<slug> preselects the product; an unknown slug is ignored', async ({ page }) => {
  await fake(page)
  await page.goto('/contact/?product=chrome')
  await expect(page.locator('#contact-product')).toHaveValue('chrome')
  await page.goto('/contact/?product=nope')
  await expect(page.locator('#contact-product')).toHaveValue('')
  await page.goto('/contact/?product=app-ios&x=1')
  await expect(page.locator('#contact-product')).toHaveValue('app-ios')
})

test('the browser checks the required fields first: nothing is sent without them', async ({
  page,
}) => {
  const net = await fake(page)
  await page.goto('/contact/')
  await expect.poll(() => page.evaluate(() => (window as any).__tsRuns)).toBe(1)
  await page.getByRole('button', { name: 'Send' }).click()
  await page.locator('#contact-product').selectOption('site')
  await page.locator('#contact-email').fill('not an address')
  await page.locator('#contact-message').fill('Hello')
  await page.getByRole('button', { name: 'Send' }).click()
  expect(net.sent).toEqual([])
})

test('errors are said inline, with the address where it helps, and the check runs again', async ({
  page,
}) => {
  const answers = [
    { status: 503, body: { ok: false, error: 'unavailable' } },
    { status: 429, body: { ok: false, error: 'rate_limited' } },
  ]
  let next = 1
  const net = await fake(page, () => answers[next]!)
  await page.goto('/contact/')
  await fill(page)
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(status(page)).toContainText('Too many messages')
  await expect(status(page).getByRole('link', { name: 'support@dudko.dev' })).toHaveAttribute(
    'href',
    'mailto:support@dudko.dev',
  )
  await expect.poll(() => page.evaluate(() => (window as any).__tsRuns)).toBe(2)
  // The form stays, filled in; a second try carries the new token.
  await expect(page.locator('#contact-message')).toHaveValue(
    'The app crashes when I open the settings.',
  )
  next = 0
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(status(page)).toContainText('The form is not available right now.')
  await expect(page.getByRole('button', { name: 'Send' })).toBeDisabled()
  expect(net.sent.map((s) => s['cf-turnstile-response'])).toEqual([
    'XXXX.DUMMY.TOKEN.1',
    'XXXX.DUMMY.TOKEN.2',
  ])
  // A refused field is named and focused.
  await page.goto('/contact/')
  answers[0] = { status: 400, body: { ok: false, error: 'invalid_email' } }
  await fill(page)
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(status(page)).toContainText('Check your e-mail address')
  await expect(page.locator('#contact-email')).toBeFocused()
})

test('no Send button until the check has passed: "A quick check first…" in its place', async ({
  page,
}) => {
  await fake(page)
  // A Turnstile that never answers: the check is still running.
  await page.route(`${TURNSTILE}/turnstile/v0/api.js*`, (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: 'window.turnstile = { render: () => "w1", reset() {} }',
    }),
  )
  await page.goto('/contact/')
  await expect(page.locator('[data-contact-checking]')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Send' })).toBeHidden()
})

test('without JavaScript: the address, and no form', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false })
  const page = await context.newPage()
  await page.goto('/contact/')
  await expect(page.locator('form')).toBeHidden()
  await expect(page.locator('[data-contact-fallback]')).toBeVisible()
  await expect(page.locator('main a[href="mailto:support@dudko.dev"]').first()).toBeVisible()
  await context.close()
})

test('the honeypot is out of reach: not visible, not in the tab order', async ({ page }) => {
  await fake(page)
  await page.goto('/contact/')
  const trap = page.locator('input[name="website"]')
  await expect(trap).toHaveAttribute('tabindex', '-1')
  // Off screen: a person never sees it.
  const box = await trap.boundingBox()
  expect(box === null || box.x + box.width <= 0).toBe(true)
  await expect(page.getByRole('textbox', { name: 'Website' })).toHaveCount(0)
})

test('the footer links the page', async ({ page }) => {
  await fake(page)
  await page.goto('/')
  await expect(page.locator('footer').getByRole('link', { name: 'Contact' })).toHaveAttribute(
    'href',
    '/contact/',
  )
})

for (const width of [320, 390]) {
  test.describe(`at ${width} px (a phone)`, () => {
    test.use({ viewport: { width, height: 800 }, hasTouch: true, isMobile: true })
    test('no sideways scroll', async ({ page }) => {
      await fake(page)
      await page.goto('/contact/')
      await expect.poll(() => page.evaluate(() => (window as any).__tsRuns)).toBe(1)
      expect(await page.evaluate(() => (window as any).__turnstile.size)).toBe(
        width < 390 ? 'compact' : 'flexible',
      )
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )
      expect(overflow).toBeLessThanOrEqual(0)
    })
  })
}
