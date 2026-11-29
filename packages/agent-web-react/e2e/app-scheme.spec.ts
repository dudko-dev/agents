import { expect, test, type Page } from '@playwright/test'
import { travelAppHtml } from '@dudko.dev/test-servers'
import { expectHostDark, expectLightCanvas, outerOf } from './apps-shared.ts'
import { PAGE_SANDBOX_PATH, startPageServer, type IPageServer } from './page-server.ts'

/**
 * The colour scheme of an app's frame in BOTH host themes - the demo is dark only, so this runs
 * the package's own `<McpAppFrame>` (from `dist`, with its stylesheet) on a test-only page
 * (`fixtures/scheme-page.ts`) in a host of the theme the test picks, in both places an app runs:
 * the opaque frame and the sandbox page (served by the page's server, reached under the other
 * loopback name). Colours are read off screenshots of the frame: a canvas the browser paints
 * between two documents is in no computed style.
 *
 * A dark host: a dark app with a transparent body is on the host's surface; an app that declares
 * no scheme is on a light canvas (readable). A light host: both are on light, as before. A theme
 * change reaches the app and never reloads its frame. The dark host in the demo itself:
 * `apps.spec.ts`.
 */

let site: IPageServer

test.beforeAll(async () => {
  site = await startPageServer('scheme-page.ts', { sandbox: true })
})

test.afterAll(async () => {
  await site.close()
})

type Mode = 'origin' | 'opaque'
type Look = 'themed' | 'schemeless'

const appFrame = (page: Page, mode: Mode) => {
  const shell = page.frameLocator('iframe.awr-frame__iframe')
  return mode === 'origin'
    ? shell.frameLocator('#proxy').frameLocator('#app')
    : shell.frameLocator('#app')
}

const show = async (page: Page, mode: Mode, theme: 'light' | 'dark', look: Look) => {
  await page.goto(site.url)
  await expect(page.locator('#status')).toHaveText('ready')
  const port = new URL(site.origin).port
  await page.evaluate(
    (options) =>
      (window as unknown as { schemePage: { show: (o: typeof options) => void } }).schemePage.show(
        options,
      ),
    {
      html: travelAppHtml({ look }),
      theme,
      ...(mode === 'origin' ? { sandbox: `http://localhost:${port}${PAGE_SANDBOX_PATH}` } : {}),
    },
  )
  const frame = page.locator('.awr-frame--app')
  await expect(frame).toHaveAttribute('data-sandbox', mode, { timeout: 15_000 })
  const app = appFrame(page, mode)
  // The app has been told the theme (it sets `data-host` after `ui/initialize`).
  await expect(app.locator('body')).toHaveAttribute('data-host', '@dudko.dev/agent-web-react')
  if (look === 'themed') {
    await expect(app.locator('html')).toHaveAttribute('data-theme', theme)
  }
  // It reports its height; wait for the frame to keep still before reading pixels.
  let last = ''
  await expect
    .poll(
      async () => {
        const box = await outerOf(page).boundingBox()
        const now = box ? `${Math.round(box.height)}` : ''
        const still = now !== '' && now === last
        last = now
        return still
      },
      { intervals: [150], timeout: 10_000 },
    )
    .toBe(true)
  return { frame, app }
}

for (const mode of ['opaque', 'origin'] as const) {
  test(`${mode}: a dark app with a transparent body, in a dark host, is on the host's surface`, async ({
    page,
  }) => {
    await show(page, mode, 'dark', 'themed')
    await expect(outerOf(page)).toHaveAttribute('data-color-scheme', 'dark')
    await expectHostDark(page)
  })

  test(`${mode}: the same app in a light host is on light, as before`, async ({ page }) => {
    await show(page, mode, 'light', 'themed')
    await expect(outerOf(page)).toHaveAttribute('data-color-scheme', 'light')
    await expectLightCanvas(page)
  })

  test(`${mode}: an app that declares no scheme, with a transparent body, is on a light canvas in a dark host`, async ({
    page,
  }) => {
    await show(page, mode, 'dark', 'schemeless')
    await expectLightCanvas(page)
  })

  test(`${mode}: a theme change reaches the app and never reloads its frame (the scheme stays the frame's)`, async ({
    page,
  }) => {
    const { app, frame } = await show(page, mode, 'dark', 'themed')
    const sandboxPages: string[] = []
    page.on('request', (r) => {
      if (r.url().includes(PAGE_SANDBOX_PATH)) sandboxPages.push(r.url())
    })
    // A mark in the app's document: a reload would lose it.
    await app.locator('#status').evaluate((el) => (el.dataset.mark = 'kept'))
    await page.evaluate(() =>
      (window as unknown as { schemePage: { theme: (t: string) => void } }).schemePage.theme(
        'light',
      ),
    )
    await expect(app.locator('html')).toHaveAttribute('data-theme', 'light')
    await expect(app.locator('#status')).toHaveAttribute('data-mark', 'kept')
    await expect(outerOf(page)).toHaveAttribute('data-color-scheme', 'dark')
    await expect(frame).toHaveAttribute('data-sandbox', mode)
    await expect(frame.locator('.awr-frame__status--error')).toHaveCount(0)
    expect(sandboxPages).toEqual([])
  })
}
