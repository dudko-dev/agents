import { expect, test } from '@playwright/test'

// The built site served as Cloudflare serves it (e2e/serve.mjs reads public/_redirects): the
// pipeline editor's old address answers a permanent redirect to Pipeline Studio, which opens.
for (const path of ['/pipeline/', '/pipeline', '/pipeline/index.html'])
  test(`${path} is a 301 to /studio/`, async ({ request }) => {
    const res = await request.get(path, { maxRedirects: 0 })
    expect(res.status()).toBe(301)
    expect(res.headers()['location']).toBe('/studio/')
  })

test('a browser at /pipeline/ lands on the Studio', async ({ page }) => {
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort())
  await page.goto('/pipeline/')
  await expect(page).toHaveURL(/\/studio\/$/)
  await expect(page).toHaveTitle(/Pipeline Studio/)
})
