// public/recover.js: a page whose script did not arrive, as while a new version goes live.
import type { Page } from '@playwright/test'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from './test.ts'

const ENTRY = '**/app/assets/main-*.js'
const MISSING = { status: 404, contentType: 'text/html', body: 'not found' }
const SAID = 'The app did not load. Reload the page to try again.'

/** The first screen of a new install: the app is there. */
const app = (page: Page) => page.getByRole('button', { name: /^Google AI/ })
const failed = (page: Page) => page.locator('#load-failed')
const tries = (page: Page) => page.evaluate(() => sessionStorage.getItem('agent-app:load-tries'))
/** How often the page has loaded. */
const loads = (page: Page) => {
  const seen = { count: 0 }
  page.on('load', () => (seen.count += 1))
  return seen
}

test('a good start is marked before the page has loaded, forgets the tries, and is left alone', async ({
  page,
}) => {
  await page.clock.install()
  const seen = loads(page)
  await page.addInitScript(() => {
    sessionStorage.setItem('agent-app:load-tries', '2')
    addEventListener('load', () => {
      const at = window as unknown as { startedAtLoad: boolean }
      at.startedAtLoad = 'appStarted' in document.documentElement.dataset
    })
  })
  await page.goto('./')
  await expect(app(page)).toBeVisible()
  expect(
    await page.evaluate(() => (window as unknown as { startedAtLoad: boolean }).startedAtLoad),
  ).toBe(true)
  expect(await tries(page)).toBeNull()
  // Left alone from here: no try later, and none when the connection comes back.
  await page.clock.fastForward(10 * 60_000)
  await page.evaluate(() => dispatchEvent(new Event('online')))
  await page.waitForTimeout(1_000)
  expect(seen.count).toBe(1)
  await expect(failed(page)).toHaveCount(0)
})

test('the script is not there once: the app comes up by itself', async ({ page }) => {
  let asked = 0
  await page.route(ENTRY, (route) => (asked++ === 0 ? route.fulfill(MISSING) : route.fallback()))
  const seen = loads(page)
  await page.goto('./')
  await expect(app(page)).toBeVisible({ timeout: 20_000 })
  expect(seen.count).toBe(2)
  // The page's own request, the one past the browser's cache, the next page's.
  expect(asked).toBe(3)
  expect(await tries(page)).toBeNull()
  await expect(failed(page)).toHaveCount(0)
})

test('not there for good: three tries, then a line that says so, and no more', async ({ page }) => {
  await page.clock.install()
  await page.route(ENTRY, (route) => route.fulfill(MISSING))
  const seen = loads(page)
  await page.goto('./')
  for (const [made, wait] of [3_000, 10_000, 30_000].entries()) {
    await expect.poll(() => seen.count).toBe(made + 1)
    await expect(failed(page)).toHaveCount(0)
    await page.clock.fastForward(wait)
  }
  await expect.poll(() => seen.count).toBe(4)
  await expect(failed(page)).toContainText(SAID)
  await expect(page.getByRole('heading', { name: /AI assistant/ })).toBeVisible()
  await page.clock.fastForward(10 * 60_000)
  await page.waitForTimeout(500)
  expect(seen.count).toBe(4)
  // The button is the person's own try: with the file there, the app comes up.
  await page.unroute(ENTRY)
  await failed(page).getByRole('button', { name: 'Reload' }).click()
  await expect(app(page)).toBeVisible()
  expect(await tries(page)).toBeNull()
})

test('offline: no tries, the line, and the app comes up when the connection is back', async ({
  page,
  context,
}) => {
  await page.clock.install()
  // The connection goes once the page and recover.js are there.
  const there = page.waitForResponse(/\/recover\.js$/)
  let cut = true
  await page.route(ENTRY, async (route) => {
    if (!cut) return route.fallback()
    await (await there).finished()
    await context.setOffline(true)
    await route.abort('internetdisconnected')
  })
  const seen = loads(page)
  await page.goto('./')
  await expect(failed(page)).toContainText(SAID)
  await page.clock.fastForward(10 * 60_000)
  await page.waitForTimeout(500)
  expect(seen.count).toBe(1)
  cut = false
  await context.setOffline(false)
  await expect(app(page)).toBeVisible()
  expect(seen.count).toBe(2)
})

test('a connection the browser calls up but which gives nothing: the line, no reload', async ({
  page,
}) => {
  await page.clock.install()
  let asked = 0
  await page.route(ENTRY, (route) =>
    asked++ === 0 ? route.fulfill(MISSING) : route.abort('connectionreset'),
  )
  const seen = loads(page)
  await page.goto('./')
  await expect.poll(() => seen.count).toBe(1)
  await page.clock.fastForward(3_000)
  await expect(failed(page)).toContainText(SAID)
  await page.clock.fastForward(10 * 60_000)
  await page.waitForTimeout(500)
  expect(seen.count).toBe(1)
})

test('where nothing can be counted, no tries: the line at once', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'sessionStorage', {
      get: () => {
        throw new DOMException('storage refused', 'SecurityError')
      },
    })
  })
  await page.route(ENTRY, (route) => route.fulfill(MISSING))
  const seen = loads(page)
  await page.goto('./')
  await expect(failed(page)).toContainText(SAID)
  await page.waitForTimeout(4_000)
  expect(seen.count).toBe(1)
})

test('a "not found" the browser kept for the script is asked for past it', async ({ page }) => {
  // What a deploy could leave while these files were kept for a year, their 404 too. On a server
  // of its own: a routed request has no cache.
  const dist = fileURLToPath(new URL('../dist/', import.meta.url))
  const types: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript',
    '.css': 'text/css',
  }
  const kept = 'public, max-age=31536000, immutable'
  let asked = 0
  const server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://127.0.0.1').pathname.slice('/app/'.length)
    if (/^assets\/main-.*\.js$/.test(path) && asked++ === 0) {
      res.writeHead(404, { 'content-type': 'text/html', 'cache-control': kept }).end('not found')
      return
    }
    let file = join(dist, normalize(path))
    if (!existsSync(file) || !statSync(file).isFile()) file = join(dist, 'index.html')
    res
      .writeHead(200, {
        'content-type': types[extname(file)] ?? 'application/octet-stream',
        'cache-control': path.startsWith('assets/') ? kept : 'no-cache',
      })
      .end(readFileSync(file))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/app/`)
    await expect(app(page)).toBeVisible({ timeout: 20_000 })
    // The page's own request and the one past the cache; the next page reads what that one left.
    expect(asked).toBe(2)
  } finally {
    server.close()
  }
})
