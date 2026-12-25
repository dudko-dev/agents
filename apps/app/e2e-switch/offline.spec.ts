/**
 * A build with the storage switch loads the side it reads before anything is drawn: a start
 * without the network needs those files from the worker's install, not from a visit that happened
 * to fetch them. With real service workers, and a server that is then closed: no network at all.
 */
import { expect, test } from '../e2e/test.ts'
import { connectGoogle, mockGemini } from '../e2e/providers.ts'
import { box, device, script, send } from './app.ts'
import { serveBuilds } from './builds.ts'

test.use({ serviceWorkers: 'allow' })

test('a device with nothing yet: the network goes after the install, and the app still opens', async ({
  page,
}) => {
  const server = await serveBuilds(() => 'switch')
  try {
    await page.goto(server.url)
    await page.evaluate(() => navigator.serviceWorker.ready)
    // Installed; this page is not controlled yet: the next load is the first one the worker
    // controls, and nothing was kept of it but what the install put there.
    server.close()
    await page.reload()
    await expect(
      page.getByRole('heading', { name: 'Your assistant, in this browser' }),
    ).toBeVisible()
  } finally {
    server.close()
  }
})

test('the release with the switch is downloaded and the network goes: "Reload" moves the data and opens it', async ({
  page,
}) => {
  const served = { build: 'before' as 'before' | 'switch' }
  const server = await serveBuilds(() => served.build)
  try {
    await mockGemini(page, script)
    await page.goto(server.url)
    await page.evaluate(() => navigator.serviceWorker.ready)
    await connectGoogle(page)
    await page.getByRole('button', { name: 'Start chatting' }).click()
    await send(page, 'alpha')
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
    // Unsent text: the update waits for the person's "Reload".
    await box(page).fill('half a thought')
    served.build = 'switch'
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())!.update())
    const reload = page.getByRole('button', { name: 'Reload', exact: true })
    await expect(reload).toBeVisible({ timeout: 60_000 })
    server.close()
    page.on('dialog', (dialog) => void dialog.accept())
    await page.evaluate(() => Object.assign(window, { before: true }))
    await reload.click()
    // The next page, not this one (it shows the chat too).
    await expect
      .poll(() => page.evaluate(() => 'before' in window).catch(() => true), { timeout: 30_000 })
      .toBe(false)
    await expect(page.getByText('About alpha.').first()).toBeVisible()
    expect((await device(page)).note).toBe('moved')
  } finally {
    server.close()
  }
})

test('a lazy import that failed: the page is loaded again for another version, not with no network', async ({
  page,
}) => {
  const served = { build: 'switch' as 'switch' | 'before' | 'down' }
  const server = await serveBuilds(() => served.build)
  try {
    await page.goto(server.url)
    await page.evaluate(() => navigator.serviceWorker.ready)
    await page.reload()
    await expect(
      page.getByRole('heading', { name: 'Your assistant, in this browser' }),
    ).toBeVisible()
    await page.evaluate(() => Object.assign(window, { before: true }))
    let answered = 0
    const count = (request: { url: () => string }) => {
      if (request.url().endsWith('?deployed')) answered++
    }
    page.on('requestfinished', count)
    page.on('requestfailed', count)
    /** What Vite raises for such an import. */
    const fail = () =>
      page.evaluate(() => void window.dispatchEvent(new Event('vite:preloadError')))
    const samePage = () => page.evaluate(() => 'before' in window).catch(() => false)
    for (const [times, build] of [
      [1, 'switch'],
      [2, 'down'],
    ] as const) {
      served.build = build
      await fail()
      await expect.poll(() => answered).toBe(times)
      // A reload would follow the answer at once: a moment for one that should not come.
      await page.waitForTimeout(1_000)
      expect(await samePage(), build).toBe(true)
    }
    served.build = 'before'
    await fail()
    await expect.poll(samePage, { timeout: 30_000 }).toBe(false)
  } finally {
    server.close()
  }
})
