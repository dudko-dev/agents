import { expect, test } from './test.ts'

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

// The deep links of the app and of Pipeline Studio (public/_redirects rewrites them, 200): the
// page answers at the address asked, under its CSP, noindex, canonical to its own root - and a
// path that is none of them still answers the site's real 404.
const CHAT = 'chat-mgx3k2a1-0a1b2c3d4e5f'
const UUID = '3f2c1b0a-9e8d-4c7b-a6f5-e4d3c2b1a098'
for (const [path, canonical, csp] of [
  [`/app/chat/${CHAT}`, 'https://agent.dudko.dev/app/', "worker-src 'self'"],
  ['/app/voice', 'https://agent.dudko.dev/app/', 'wss://generativelanguage.googleapis.com'],
  [`/studio/pipeline/${UUID}`, 'https://agent.dudko.dev/studio/', 'frame-ancestors'],
  [`/studio/pipeline/${UUID}/v/2`, 'https://agent.dudko.dev/studio/', 'frame-ancestors'],
  [`/studio/import/${UUID}`, 'https://agent.dudko.dev/studio/', 'frame-ancestors'],
] as const)
  test(`${path} answers its page (200, noindex, its CSP)`, async ({ request }) => {
    const res = await request.get(path, { maxRedirects: 0 })
    expect(res.status()).toBe(200)
    expect(res.headers()['x-robots-tag']).toBe('noindex')
    expect(res.headers()['content-security-policy']).toContain(csp)
    const html = await res.text()
    expect(html).toContain(`<link rel="canonical" href="${canonical}"`)
  })

for (const path of [
  '/foo',
  '/app/foo',
  '/app/voice/',
  `/app/chat/${CHAT}/`,
  `/app/chat/${CHAT}/x`,
  '/studio/foo',
  `/studio/pipeline/${UUID}/x`,
  `/studio/pipeline/${UUID}/v/1/x`,
])
  test(`${path} is still a real 404`, async ({ request }) => {
    const res = await request.get(path, { maxRedirects: 0 })
    expect(res.status()).toBe(404)
    expect(await res.text()).toMatch(/noindex/)
  })

test('a browser at a chat of the app opens the app; at a pipeline, the Studio', async ({
  page,
}) => {
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort())
  await page.goto(`/app/chat/${CHAT}`)
  await expect(page).toHaveTitle(/Agent/)
  await expect(page).toHaveURL(new RegExp(`/app/`))
  await page.goto(`/studio/pipeline/${UUID}/v/1`)
  await expect(page).toHaveTitle(/Pipeline Studio/)
  await expect(page.getByText('No pipeline at this address in this browser.')).toBeVisible()
})
