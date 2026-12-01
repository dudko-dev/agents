import { chromium, type BrowserContext, type Page, type Worker } from '@playwright/test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * The built extension (`dist/`) loaded into Chromium, and a loopback site of plain pages for its
 * tabs. Extensions need a persistent context and Chromium's NEW headless mode: Playwright's
 * headless shell cannot load one, the full Chromium binary can (`headless: true` runs it in the new
 * mode). The preinstalled Chromium of a sandbox (`/opt/pw-browsers/chromium`) is used when it is
 * there, else Playwright's own (`channel: 'chromium'`; CI). `DD_CHROME_PLAYWRIGHT_BROWSER=1` forces
 * Playwright's own.
 */

export const DIST = fileURLToPath(new URL('../dist/', import.meta.url))
const PREINSTALLED = '/opt/pw-browsers/chromium'

export interface Extension {
  context: BrowserContext
  worker: Worker
  id: string
  /** `chrome-extension://<id>/<path>` */
  url: (path: string) => string
  close: () => Promise<void>
}

export const launchExtension = async (): Promise<Extension> => {
  if (!existsSync(join(DIST, 'manifest.json')))
    throw new Error('dist/ is missing: build the extension first (pnpm nx build chrome)')
  const profile = mkdtempSync(join(tmpdir(), 'dd-agent-chrome-'))
  const context = await chromium.launchPersistentContext(profile, {
    headless: true,
    // `channel: 'chromium'` = the full Chromium build in the new headless mode (Playwright's
    // default headless shell cannot load extensions); the sandbox's own binary is the same build.
    ...(existsSync(PREINSTALLED) && !process.env.DD_CHROME_PLAYWRIGHT_BROWSER
      ? { executablePath: PREINSTALLED }
      : { channel: 'chromium' }),
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  })
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const id = new URL(worker.url()).hostname
  return {
    context,
    worker,
    id,
    url: (path) => `chrome-extension://${id}/${path}`,
    close: async () => {
      await context.close()
      rmSync(profile, { recursive: true, force: true })
    },
  }
}

export interface Site {
  origin: string
  url: (path: string) => string
  close: () => Promise<void>
}

/** Plain pages on loopback: `/<name>?title=…` answers a page with that title. */
export const startSite = async (): Promise<Site> => {
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const title = (url.searchParams.get('title') ?? url.pathname.slice(1)).replace(/[<&]/g, '')
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(`<!doctype html><title>${title}</title><h1>${title}</h1>`)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    origin,
    url: (path) => `${origin}/${path}`,
    close: () => new Promise((r) => server.close(() => r())),
  }
}

/** Open a page of the site in a new tab and wait for its title. */
export const openTab = async (ext: Extension, url: string): Promise<Page> => {
  const page = await ext.context.newPage()
  await page.goto(url)
  return page
}

/** The browser's tabs as the service worker sees them. */
export const allTabs = (ext: Extension): Promise<{ id: number; url: string; title: string }[]> =>
  ext.worker.evaluate(async () =>
    (await chrome.tabs.query({})).map((t) => ({
      id: t.id!,
      url: t.url ?? '',
      title: t.title ?? '',
    })),
  )
