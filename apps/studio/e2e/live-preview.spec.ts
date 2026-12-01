// The LIVE preview (src/site-preview.ts + apps/app-sandbox/public/site-preview/v1/): the site's
// files posted to the preview on ANOTHER origin (here the other loopback name, served by the
// Studio's preview server with the sandbox Worker's own files and headers), where its scripts run
// - and nothing more: no request leaves it, it cannot read the Studio's storage, and a message
// from a wrong origin is ignored on both sides. The fallback (nothing run) when it does not answer.
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { PROBE_SITE, runToDeploy } from './publish-site.ts'
import { recordViolations } from './policy.ts'

const approveHere = async (page: Page) => {
  const card = await runToDeploy(page, PROBE_SITE)
  await card.getByRole('button', { name: 'Approve and deploy' }).click()
  await expect(page.locator('.awr-presults__status')).toHaveText('Finished', { timeout: 60_000 })
  await page.getByTestId('deployed').getByRole('button', { name: 'Open preview' }).click()
}

const LOADER = /^http:\/\/localhost:\d+\/site-preview\/v1\/#n=[a-f0-9]{32}$/

test('a component runs in the preview; nothing it runs reaches the network or the Studio', async ({
  page,
}) => {
  const violations = await recordViolations(page)
  // Any request to another host - from the page or the preview - is recorded (and answered, so a
  // request that got out would say "reached").
  const outside: string[] = []
  await page.context().route('https://example.com/**', async (route) => {
    outside.push(route.request().url())
    await route.fulfill({
      status: 200,
      body: 'ok',
      headers: { 'access-control-allow-origin': '*' },
    })
  })
  await approveHere(page)
  const frame = page.locator('iframe.st-preview__frame')
  await expect(frame).toHaveAttribute('src', LOADER)
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin')
  await expect(frame).toHaveAttribute('data-state', 'shown')
  const inside = page.frameLocator('iframe.st-preview__frame')
  await expect(inside.locator('h1')).toHaveText('Probe site')
  // Its stylesheet, by its relative path.
  await expect(inside.locator('h1')).toHaveCSS('color', 'rgb(1, 2, 3)')
  // The component ran (a module script of the site, by its relative path).
  await expect(inside.locator('probe-card')).toHaveAttribute('data-live', 'yes')
  const body = inside.locator('body')
  await expect(body).toHaveAttribute('data-done', 'yes')
  // An inline script is not the site's file: refused by the preview's policy.
  await expect(body).not.toHaveAttribute('data-inline', 'ran')
  // fetch() to any URL - another site, the Studio, even its own files - fails.
  await expect(body).toHaveAttribute('data-fetch-other', 'blocked')
  await expect(body).toHaveAttribute('data-fetch-studio', 'blocked')
  await expect(body).toHaveAttribute('data-fetch-self', 'blocked')
  await expect(body).toHaveAttribute('data-xhr', 'blocked')
  // The Studio's storage is out of reach: not its window, not its databases, not its keys.
  await expect(body).toHaveAttribute('data-parent-storage', 'blocked')
  await expect(body).toHaveAttribute('data-parent-document', 'blocked')
  await expect(body).toHaveAttribute('data-own-storage', 'none')
  await expect(body).toHaveAttribute('data-databases', 'none')
  // The Studio has them (so "none" above is the preview's, not an empty browser).
  const studio = await page.evaluate(async () => ({
    storage: Object.keys(localStorage).some((k) => k.startsWith('agent-studio')),
    databases: (await indexedDB.databases()).map((d) => d.name),
  }))
  expect(studio.storage).toBe(true)
  expect(studio.databases).toContain('agent-studio-files')
  // A forged message from the site (no nonce) changed nothing: still live.
  await expect(page.getByTestId('preview-mode')).toHaveAttribute('data-mode', 'live')
  expect(outside).toEqual([])
  expect(await violations()).toEqual([])
})

test('a fresh nonce and loader on Reload; the earlier session is gone', async ({ page }) => {
  await approveHere(page)
  const frame = page.locator('iframe.st-preview__frame')
  await expect(frame).toHaveAttribute('data-state', 'shown')
  const first = await frame.getAttribute('src')
  const firstUrl = page
    .frames()
    .find((f) => f.url().includes('/site-preview/v1/s/'))!
    .url()
  await page.getByRole('button', { name: 'Reload', exact: true }).click()
  await expect.poll(() => frame.getAttribute('src')).not.toBe(first)
  await expect(frame).toHaveAttribute('data-state', 'shown')
  await expect(page.frameLocator('iframe.st-preview__frame').locator('h1')).toHaveText('Probe site')
  // The first session's address answers nothing any more (its cache was cleared).
  const gone = await page
    .frames()
    .find((f) => f.url().includes('/site-preview/v1/s/'))!
    .evaluate(async (u) => {
      const c = await caches.keys()
      return {
        caches: c.length,
        stale: c.some((n) => u.includes(n.replace('site-preview-v1-', ''))),
      }
    }, firstUrl)
  expect(gone).toEqual({ caches: 1, stale: false })
})

test('guard: the loader takes nothing from a wrong origin, and only Studio may frame it', async ({
  page,
  baseURL,
}) => {
  const port = new URL(baseURL!).port
  const loader = `http://localhost:${port}/site-preview/v1/`
  // A page on another origin (https: a secure context, as the site is) that frames the loader as it is served (frame-ancestors: Studio).
  await page.route('https://wrong.example/framed', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<iframe id="f" src="${loader}#n=${'a'.repeat(32)}"></iframe>`,
    }),
  )
  await page.goto('https://wrong.example/framed')
  await expect
    .poll(
      () =>
        page
          .frames()
          .find((f) => f !== page.mainFrame())
          ?.url() ?? '',
    )
    .not.toBe(`${loader}#n=${'a'.repeat(32)}`)
  // The same loader with frame-ancestors taken away (the policy is the first guard; the script's
  // origin check is the second): its parent on a wrong origin posts a site - it is ignored.
  await page.route(`${loader}`, async (route) => {
    const res = await route.fetch()
    const headers = res.headers()
    headers['content-security-policy'] = headers['content-security-policy']!.replace(
      /;\s*frame-ancestors[^;]*/,
      '',
    )
    await route.fulfill({ response: res, headers })
  })
  await page.goto('https://wrong.example/framed')
  const frame = page.frameLocator('#f')
  await expect(frame.locator('#status')).toHaveText(/Starting the preview/)
  await page.evaluate(() => {
    const f = document.getElementById('f') as HTMLIFrameElement
    const html = new TextEncoder().encode('<h1 id="owned">owned</h1>').buffer
    f.contentWindow!.postMessage(
      {
        protocol: 'dd-site-preview',
        version: 1,
        type: 'files',
        nonce: 'a'.repeat(32),
        entry: 'index.html',
        files: [{ path: 'index.html', data: html }],
      },
      '*',
    )
  })
  await page.waitForTimeout(1500)
  const child = page.frames().find((f) => f !== page.mainFrame())!
  expect(child.url()).toBe(`${loader}#n=${'a'.repeat(32)}`)
  expect(await child.evaluate(async () => (await caches.keys()).length)).toBe(0)
  await expect(frame.locator('#owned')).toHaveCount(0)
})

test('the fallback: when the preview site does not answer, the page is shown with nothing run', async ({
  page,
  baseURL,
}) => {
  const port = new URL(baseURL!).port
  await page.route(`http://localhost:${port}/site-preview/**`, (route) =>
    route.fulfill({ status: 503, body: 'down' }),
  )
  await approveHere(page)
  await expect(page.getByTestId('preview-mode')).toHaveAttribute('data-mode', 'static', {
    timeout: 20_000,
  })
  const frame = page.locator('iframe.st-preview__frame')
  await expect(frame).toHaveAttribute('sandbox', '')
  const inside = page.frameLocator('iframe.st-preview__frame')
  await expect(inside.locator('h1')).toHaveText('Probe site')
  await expect(inside.locator('probe-card')).not.toHaveAttribute('data-live', 'yes')
})
