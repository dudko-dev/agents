import { chromium, expect, type BrowserContext, type Page, type Worker } from '@playwright/test'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

/**
 * `granted: true` loads a COPY of `dist/` whose manifest asks at install for what the real one
 * asks at run time (the sites as `host_permissions`, `debugger` in `permissions`): Chrome's
 * permission prompt is browser UI that a headless test cannot press. The real `dist/` (the
 * default) is what the person loads; `tests/manifest.test.ts` pins it.
 */
export const launchExtension = async (
  opts: {
    granted?: boolean
    deviceScaleFactor?: number
    args?: string[]
    /** The unpacked extension to load (`dist/` by default), and the browser's profile: given, both stay. */
    dir?: string
    profile?: string
  } = {},
): Promise<Extension> => {
  const source = opts.dir ?? DIST
  if (!existsSync(join(source, 'manifest.json')))
    throw new Error(`no extension at ${source}: build it first (pnpm nx build chrome)`)
  const profile = opts.profile ?? mkdtempSync(join(tmpdir(), 'dd-agent-chrome-'))
  let dir = source
  if (opts.granted) {
    dir = mkdtempSync(join(tmpdir(), 'dd-agent-chrome-dist-'))
    cpSync(source, dir, { recursive: true })
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
    manifest.host_permissions = manifest.optional_host_permissions
    manifest.permissions = [...manifest.permissions, ...(manifest.optional_permissions ?? [])]
    delete manifest.optional_host_permissions
    delete manifest.optional_permissions
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest))
  }
  const context = await chromium.launchPersistentContext(profile, {
    headless: true,
    // `channel: 'chromium'` = the full Chromium build in the new headless mode (Playwright's
    // default headless shell cannot load extensions); the sandbox's own binary is the same build.
    ...(existsSync(PREINSTALLED) && !process.env.DD_CHROME_PLAYWRIGHT_BROWSER
      ? { executablePath: PREINSTALLED }
      : { channel: 'chromium' }),
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`, ...(opts.args ?? [])],
    // The docs' screenshots (`screenshots.spec.ts`) render at twice the pixels.
    ...(opts.deviceScaleFactor ? { deviceScaleFactor: opts.deviceScaleFactor } : {}),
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
      if (!opts.profile) rmSync(profile, { recursive: true, force: true })
      if (dir !== source) rmSync(dir, { recursive: true, force: true })
    },
  }
}

/** `chrome.runtime.reload()`, as an update does: the unpacked folder is read again. */
export const reloadExtension = async (ext: Extension, panel: Page) => {
  // An unpacked extension that reloads itself comes back only in developer mode.
  const manage = await ext.context.newPage()
  await manage.goto('chrome://extensions')
  await manage.evaluate(() =>
    (
      chrome as unknown as {
        developerPrivate: { updateProfileConfiguration: (o: object) => Promise<void> }
      }
    ).developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }),
  )
  const closed = panel.waitForEvent('close')
  await panel.evaluate(() => chrome.runtime.reload()).catch(() => {})
  await closed
  await expect(async () => {
    await manage.goto(ext.url('mic.html'), { timeout: 2_000 })
    await expect(manage.locator('#mic-allow')).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  await manage.close()
}

export interface Site {
  origin: string
  url: (path: string) => string
  close: () => Promise<void>
}

const PAGES = fileURLToPath(new URL('./pages/', import.meta.url))

/**
 * Plain pages on loopback: `/<name>?title=…` answers a page with that title; `/page/<name>` one of
 * `e2e/pages/<name>.html` (a form, a canvas game, a Flutter-like app).
 */
export const startSite = async (): Promise<Site> => {
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const fixture = /^\/page\/([a-z-]+)$/.exec(url.pathname)?.[1]
    if (fixture) {
      const file = join(PAGES, `${fixture}.html`)
      if (!existsSync(file)) {
        res.writeHead(404).end()
        return
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(readFileSync(file))
      return
    }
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
