// Serves the test page on a secure origin that does not exist (`https://dudko-store.test`): a
// Playwright route answers it, so the page is a secure context (IndexedDB, Web Locks and
// BroadcastChannel as in production) with an IndexedDB of its own and no network.
import type { BrowserContext, LaunchOptions, Page } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

export const ORIGIN = 'https://dudko-store.test'
export const PAGE_BUNDLE = process.env.DUDKO_STORE_PAGE ?? join(here, '..', 'build', 'page.js')

/** The Chromium to launch: `DUDKO_STORE_CHROME`, else the one a sandbox preinstalls, else the download. */
export const chromiumOptions = (): LaunchOptions => {
  const preinstalled = '/opt/pw-browsers/chromium'
  const executablePath =
    process.env.DUDKO_STORE_CHROME || (existsSync(preinstalled) ? preinstalled : undefined)
  return {
    ...(executablePath ? { executablePath } : {}),
    args: process.getuid?.() === 0 ? ['--no-sandbox'] : [],
  }
}

/** Routes `ORIGIN` on a context (or page): the page's HTML and its one script. */
export const serve = async (target: BrowserContext | Page): Promise<void> => {
  await target.route(`${ORIGIN}/**`, (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/page.js') {
      return route.fulfill({
        status: 200,
        contentType: 'text/javascript',
        body: readFileSync(PAGE_BUNDLE),
      })
    }
    return route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><meta charset="utf-8"><script src="/page.js"></script>',
    })
  })
}
