import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { expect, test } from './test.ts'

/**
 * The app as an installable PWA: the manifest Chromium reads, its installability, the service
 * worker's app shell offline, and the in-app Install button. The worker is on here (the other
 * specs block it so `page.route` sees every request).
 */
test.use({ serviceWorkers: 'allow' })

test('Chromium finds the manifest and no installability error (a real, non-incognito profile)', async ({
  browserName,
  baseURL,
}, testInfo) => {
  test.skip(browserName !== 'chromium', 'installability is a Chromium check')
  // Playwright's own contexts are incognito, where Chromium installs nothing ("in-incognito"):
  // a persistent profile is a normal one.
  const profile = mkdtempSync(join(tmpdir(), 'app-pwa-'))
  const context = await chromium.launchPersistentContext(profile, {
    ...(testInfo.project.use.launchOptions ?? {}),
    baseURL,
    serviceWorkers: 'allow',
  })
  try {
    const page = context.pages()[0] ?? (await context.newPage())
    await page.goto('./')
    await expect(
      page.getByRole('heading', { name: 'Your assistant, in this browser' }),
    ).toBeVisible()
    await page.evaluate(() => navigator.serviceWorker.ready)
    const cdp = await context.newCDPSession(page)
    const manifest = (await cdp.send('Page.getAppManifest')) as {
      url: string
      errors: { message: string }[]
    }
    expect(manifest.url).toMatch(/\/app\/manifest\.webmanifest$/)
    expect(manifest.errors).toEqual([])
    const { installabilityErrors } = (await cdp.send('Page.getInstallabilityErrors')) as {
      installabilityErrors: { errorId: string }[]
    }
    expect(installabilityErrors).toEqual([])
    const scope = await page.evaluate(
      async () => (await navigator.serviceWorker.getRegistration())?.scope,
    )
    expect(new URL(scope!).pathname).toBe('/app/')
  } finally {
    await context.close()
    rmSync(profile, { recursive: true, force: true })
  }
})

test('offline: the app shell opens and says the provider needs a network; nothing but the app is cached', async ({
  page,
  context,
}) => {
  await page.goto('./')
  await page.evaluate(() => navigator.serviceWorker.ready)
  // Installed and controlling: the next load goes through it.
  await page.reload()
  await expect
    .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
    .toBe(true)
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Your assistant, in this browser' })).toBeVisible()
  await expect(page.getByRole('status')).toContainText('answers need a connection to the provider')
  const cached = await page.evaluate(async () => {
    const urls: string[] = []
    for (const name of await caches.keys()) {
      for (const req of await (await caches.open(name)).keys()) urls.push(req.url)
    }
    return urls
  })
  expect(cached.length).toBeGreaterThan(5)
  for (const url of cached) expect(new URL(url).pathname.startsWith('/app/')).toBe(true)
  // The New chat shortcut, a chat's own address (/app/chat/<id>: the site rewrites it to the page,
  // the worker answers it with the shell) and any other page of the app never fetched before open
  // the shell.
  for (const path of ['./?action=new-chat', './index.html', './chat/chat-mgx3k2a1-0a1b2c3d4e5f']) {
    await page.goto(path)
    await expect(
      page.getByRole('heading', { name: 'Your assistant, in this browser' }),
    ).toBeVisible()
  }
  await context.setOffline(false)
})

test('offline from the first load the worker controls: every file comes from its caches, whatever Vary the server sent', async ({
  page,
  context,
}) => {
  // Vite's preview answers `Vary: Origin` (a CDN may too; the site's own headers do not). The
  // install's copies were fetched without an Origin, a page's module requests carry one: matched
  // with Vary, they missed, the worker went to the network, and offline the app did not start
  // (it failed in CI). Under the preview this is that case; under the site's headers the same
  // first offline start.
  const failed: string[] = []
  page.on('requestfailed', (r) => {
    if (new URL(r.url()).pathname.startsWith('/app/assets/')) failed.push(new URL(r.url()).pathname)
  })
  await page.goto('./')
  await page.evaluate(() => navigator.serviceWorker.ready)
  // Installed; this page is not controlled yet. Offline now: the next load is the first one the
  // worker controls, and every file it asks for must come from the install's cache.
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Your assistant, in this browser' })).toBeVisible()
  await expect(page.getByRole('status')).toContainText('answers need a connection to the provider')
  await page.waitForLoadState('networkidle')
  expect(failed).toEqual([])
  await context.setOffline(false)
})

const cachedUrls = (page: import('@playwright/test').Page) =>
  page.evaluate(async () => {
    const urls: string[] = []
    for (const name of await caches.keys()) {
      for (const req of await (await caches.open(name)).keys()) urls.push(req.url)
    }
    return urls
  })

test('the cache never holds a page under its own URL, an HTML answer under a hashed name, or the languages not used', async ({
  page,
}) => {
  await page.goto('./')
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload()
  await expect
    .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
    .toBe(true)
  // An OAuth callback (and any page with a query) goes through the worker and is not stored.
  await page.goto('./?code=oauth-code-placeholder&state=state-placeholder')
  await page.goto('./?action=new-chat')
  // A missing hashed file the server answers with its 200 page: not kept under that name.
  const missing = await page.evaluate(async () => {
    const res = await fetch('./assets/missing-0000aaaa.js')
    return { status: res.status, type: res.headers.get('content-type') }
  })
  const urls = await cachedUrls(page)
  for (const url of urls) {
    expect(url).not.toContain('?')
    expect(url).not.toContain('missing-0000aaaa')
  }
  expect(missing.type ?? '').not.toMatch(/javascript/)
  // The workers are there from the install; of the 32 language chunks, none (English is built in).
  const assets = urls.map((u) => new URL(u).pathname.split('/').pop() ?? '')
  expect(assets.some((a) => /^sql\.worker-.+\.js$/.test(a))).toBe(true)
  expect(assets.some((a) => /^sandbox\.worker-.+\.js$/.test(a))).toBe(true)
  expect(assets.some((a) => /^sqlite3-.+\.wasm$/.test(a))).toBe(true)
  expect(assets.some((a) => /^emscripten-module-.+\.wasm$/.test(a))).toBe(true)
  expect(assets.filter((a) => /^(de|ru|fr|es|pl)-[\w-]+\.js$/.test(a))).toEqual([])
})

test('an app shell file that is not a 200 fails the install: nothing is cached, nothing controls the page', async ({
  page,
  context,
}) => {
  await context.route('**/app/icons/icon-192.png', (route) => route.fulfill({ status: 500 }))
  // The outcome of THIS page's registration, from the registration itself: the page's own
  // `register()` call is followed to its worker, and that worker to its last state. Asking
  // `getRegistration()` afterwards cannot tell "not registered yet" from "the failed install was
  // removed" - and read as the second while it was the first, the caches were counted while the
  // install was still filling them.
  await page.addInitScript(() => {
    const sw = navigator.serviceWorker
    const register = sw.register.bind(sw)
    ;(window as unknown as { installOutcome: Promise<string> }).installOutcome = new Promise(
      (resolve) => {
        sw.register = (...args: Parameters<typeof register>) =>
          register(...args).then(
            (reg) => {
              const worker = reg.installing ?? reg.waiting ?? reg.active
              const settled = () =>
                worker && (worker.state === 'redundant' || worker.state === 'activated')
              if (!worker) resolve('no worker')
              else if (settled()) resolve(worker.state)
              else
                worker.addEventListener('statechange', () => {
                  if (settled()) resolve(worker.state)
                })
              return reg
            },
            (err: unknown) => {
              resolve(`refused: ${String(err)}`)
              throw err
            },
          )
      },
    )
  })
  await page.goto('./')
  // 'redundant' is the install's rejection: the worker's `waitUntil` promise rejected - which it
  // does only after it has deleted the cache it was filling.
  const state = await page.evaluate(
    () => (window as unknown as { installOutcome: Promise<string> }).installOutcome,
  )
  expect(state).toBe('redundant')
  expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(false)
  expect(await page.evaluate(async () => (await caches.keys()).length)).toBe(0)
})

test('the Install button follows the browser: shown on its prompt, gone once installed', async ({
  page,
}) => {
  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'Your assistant, in this browser' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Install' })).toHaveCount(0)
  await page.evaluate(() => {
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: async () => {
        ;(window as unknown as { prompted: boolean }).prompted = true
      },
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    })
    window.dispatchEvent(event)
  })
  await page.getByRole('button', { name: 'Install' }).click()
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { prompted?: boolean }).prompted))
    .toBe(true)
  await expect(page.getByRole('button', { name: 'Install' })).toHaveCount(0)
})
