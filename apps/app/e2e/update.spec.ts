/**
 * An open or installed app comes to a new deployment (`src/pwa`): real service workers, one
 * origin, successive builds (`e2e/deploys.ts`).
 */
import type { Page } from '@playwright/test'
import { serveDeploys } from './deploys.ts'
import { connectGoogle, mockGemini } from './providers.ts'
import { expect, test } from './test.ts'

test.use({ serviceWorkers: 'allow' })

type Deploys = Awaited<ReturnType<typeof serveDeploys>>

let server: Deploys
test.beforeEach(async () => {
  server = await serveDeploys()
})
test.afterEach(() => server.close())

const build = (page: Page) => page.locator('meta[name="e2e-build"]')
const firstRun = (page: Page) =>
  page.getByRole('heading', { name: 'Your assistant, in this browser' })
const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const offer = (page: Page) =>
  page.getByRole('status').filter({ hasText: 'A new version of the app is ready' })
const reload = (page: Page) => offer(page).getByRole('button', { name: 'Reload' })
const caches_ = (page: Page) => page.evaluate(() => caches.keys())
/** Past the next half-hourly look. */
const halfAnHour = (page: Page) => page.clock.fastForward('31:00')

/**
 * Installed, and the page loaded through its worker. The browser's own check after that navigation
 * is waited for: what is deployed next is the page's to find.
 */
const install = async (page: Page) => {
  await page.goto(server.url)
  await page.evaluate(() => navigator.serviceWorker.ready)
  const before = server.asked.length
  await page.reload()
  await expect
    .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
    .toBe(true)
  await expect.poll(() => server.asked.slice(before)).toContain('/app/sw.js')
}

/** Installed, connected, on the chat. */
const chat = async (page: Page) => {
  await mockGemini(page)
  await install(page)
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(box(page)).toBeVisible()
}

/** A later build's worker installed and waiting, its files kept. */
const waits = (page: Page, of: 'B' | 'C') =>
  expect
    .poll(() =>
      page.evaluate(async (cache) => {
        const reg = await navigator.serviceWorker.getRegistration()
        return Boolean(reg?.waiting && !reg.installing) && (await caches.has(cache))
      }, server.cacheOf(of)),
    )
    .toBe(true)

test('a window left open takes a new build by itself, and then starts it with no network', async ({
  page,
}) => {
  await page.clock.install()
  await install(page)
  await expect(firstRun(page)).toBeVisible()
  await expect(build(page)).toHaveCount(0)

  server.deploy('B')
  await halfAnHour(page)
  await expect(build(page)).toHaveAttribute('content', 'B')
  await expect.poll(() => caches_(page)).toEqual([server.cacheOf('B')])

  server.answer('down')
  await page.reload()
  await expect(build(page)).toHaveAttribute('content', 'B')
  await expect(firstRun(page)).toBeVisible()
})

test('a message being written: offered and kept, and Reload takes the new build', async ({
  page,
}) => {
  await page.clock.install()
  await chat(page)
  await box(page).fill('half a thought')

  server.deploy('B')
  await halfAnHour(page)
  await expect(offer(page)).toBeVisible()
  await expect(build(page)).toHaveCount(0)
  await expect(box(page)).toHaveValue('half a thought')

  await reload(page).click()
  await expect(build(page)).toHaveAttribute('content', 'B')
  await expect.poll(() => caches_(page)).toEqual([server.cacheOf('B')])
})

test('a field typed into in Settings is kept; emptied, the update is taken without a press', async ({
  page,
}) => {
  await page.clock.install()
  await chat(page)
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'MCP servers' }).click()
  await page.getByRole('button', { name: 'Add a server' }).click()
  const address = page.getByTestId('mcp-form').getByLabel('Address')
  await address.fill('https://mcp.example.com/mcp')
  // Not the focused field any more.
  await address.blur()

  server.deploy('B')
  await halfAnHour(page)
  await expect(offer(page)).toBeVisible()
  // Longer than the page takes to look at itself again.
  await page.waitForTimeout(2500)
  await expect(build(page)).toHaveCount(0)
  await expect(address).toHaveValue('https://mcp.example.com/mcp')

  await address.fill('')
  await expect(build(page)).toHaveAttribute('content', 'B')
})

test('two deployments in a row: what waits is the latest, and Reload takes it', async ({
  page,
}) => {
  await page.clock.install()
  await chat(page)
  await box(page).fill('half a thought')

  server.deploy('B')
  await halfAnHour(page)
  await waits(page, 'B')
  await expect(offer(page)).toBeVisible()
  server.deploy('C')
  await halfAnHour(page)
  await waits(page, 'C')

  await reload(page).click()
  await expect(build(page)).toHaveAttribute('content', 'C')
  await expect.poll(() => caches_(page)).toEqual([server.cacheOf('C')])
})

test('another window takes the new build: the one with a draft offers it, and Reload works', async ({
  page,
  context,
}) => {
  await page.clock.install()
  await chat(page)
  await box(page).fill('half a thought')
  const other = await context.newPage()
  await mockGemini(other)
  await other.goto(server.url)
  await expect(box(other)).toBeVisible()

  server.deploy('B')
  await halfAnHour(page)
  await expect(build(other)).toHaveAttribute('content', 'B')
  // The new worker is in charge now; this window is still the build before, with its draft.
  await expect(offer(page)).toBeVisible()
  await expect(build(page)).toHaveCount(0)
  await expect(box(page)).toHaveValue('half a thought')

  await reload(page).click()
  await expect(build(page)).toHaveAttribute('content', 'B')
})

test('a version found before the page listens for one is taken all the same', async ({ page }) => {
  // The page hears of its registration only when the test says so: by then the new worker is
  // installing and `updatefound` has been and gone.
  await page.addInitScript(() => {
    const register = ServiceWorkerContainer.prototype.register
    let open!: () => void
    const gate = new Promise<void>((ok) => (open = ok))
    Object.assign(window, { open_: open })
    ServiceWorkerContainer.prototype.register = async function (...args) {
      const reg = await register.apply(this, args)
      if (sessionStorage.getItem('e2e-late')) {
        sessionStorage.removeItem('e2e-late')
        Object.assign(window, { registered_: true })
        await gate
      }
      return reg
    }
  })
  await install(page)
  await page.evaluate(() => sessionStorage.setItem('e2e-late', '1'))
  await page.reload()
  await page.waitForFunction(() => 'registered_' in window)

  server.deploy('B')
  const release = server.holdEntry()
  await page.evaluate(async () => {
    const reg = (await navigator.serviceWorker.getRegistration())!
    await reg.update()
    if (!reg.installing) throw new Error('the new worker is not installing')
  })
  await page.evaluate(() => (window as unknown as { open_: () => void }).open_())
  release()
  await expect(build(page)).toHaveAttribute('content', 'B')
})

test('a network that does not answer: the installed app opens, and takes the update later', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await page.clock.install()
  await install(page)
  await expect(firstRun(page)).toBeVisible()

  server.deploy('B')
  server.answer('hang')
  const before = server.asked.length
  await page.reload()
  await expect(firstRun(page)).toBeVisible()
  await expect(build(page)).toHaveCount(0)
  // The shell's scripts and styles are its own cache's: none was asked of the network.
  expect(server.asked.slice(before).filter((p) => /\/assets\/main-/.test(p))).toEqual([])

  // A sign-in's way back opens too, and its code is kept in no cache.
  await page.goto(`${server.url}?code=placeholder-code&state=placeholder-state`)
  await expect(firstRun(page)).toBeVisible()
  const kept = await page.evaluate(async () => {
    const urls: string[] = []
    for (const name of await caches.keys())
      for (const request of await (await caches.open(name)).keys()) urls.push(request.url)
    return urls
  })
  expect(kept.length).toBeGreaterThan(5)
  expect(kept.filter((url) => url.includes('placeholder'))).toEqual([])

  server.answer('ok')
  await halfAnHour(page)
  await expect(build(page)).toHaveAttribute('content', 'B')
})

test.describe('in a language whose words are not part of the install', () => {
  test.use({ locale: 'ru-RU' })

  test('a network that does not answer: the app opens in English, not blank', async ({ page }) => {
    // The first visit's chunks are fetched before the worker is there to keep them.
    await page.goto(server.url)
    await page.evaluate(() => navigator.serviceWorker.ready)
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru')
    server.answer('hang')
    await page.reload()
    await expect(firstRun(page)).toBeVisible()
  })
})
