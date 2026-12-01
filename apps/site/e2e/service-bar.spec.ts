import { expect, test, type Page } from '@playwright/test'

// One header across the services of this origin - the site, the docs, the demo, the app and
// Pipeline Studio: the "service bar" (tokens.css, `--svc-bar-*`) is in the same place, of the same
// size, with the mark at the same spot, so a hop between them does not move or resize it. And the
// demo, the app and Studio draw that bar before their script runs (a static shell in their
// index.html): no blank frame on the way in, and no jump when the app replaces it.

/** Each service's bar and its mark, as the service draws it. */
const SERVICES: { path: string; bar: string; mark: string }[] = [
  { path: '/', bar: '.nav__bar', mark: '.nav__bar .nav__mark' },
  { path: '/docs/', bar: 'header.header', mark: 'header.header .site-title img' },
  { path: '/demo/', bar: '.app__header', mark: '.app__header .app__logo' },
  { path: '/app/', bar: '.page__bar', mark: '.page__bar .brand svg' },
  { path: '/studio/', bar: '.st-header', mark: '.st-header .st-brand img' },
]
const SHELLS = ['/demo/', '/app/', '/studio/']

type Geometry = { bar: number[]; mark: number[] }

const geometryOf = async (page: Page, bar: string, mark: string): Promise<Geometry> => {
  await expect(page.locator(bar).first()).toBeVisible()
  return page.evaluate(
    ([b, m]) => {
      const box = (sel: string) => {
        const r = document.querySelector(sel)!.getBoundingClientRect()
        return [r.left, r.top, r.width, r.height].map((n) => Math.round(n))
      }
      return { bar: box(b!), mark: box(m!) }
    },
    [bar, mark],
  )
}

for (const width of [1280, 390])
  test.describe(`${width} px`, () => {
    // A phone width is a phone (touch, overlay scrollbars); a desktop keeps a scrollbar's room.
    if (width < 768) test.use({ isMobile: true, hasTouch: true })
    test(`the service bar at ${width} px: the same box and mark on every service, and in each shell`, async ({
      page,
    }) => {
      await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort())
      // This spec reads boxes only: the services' policy reports are not sent to the test
      // server's shared list (`support-chat.spec.ts` reads it for the site's own pages).
      await page.route('**/__csp-report', (r) => r.fulfill({ status: 204, body: '' }))
      await page.setViewportSize({ width, height: 800 })
      const seen: Record<string, Geometry> = {}
      for (const { path, bar, mark } of SERVICES) {
        await page.goto(path)
        seen[path] = await geometryOf(page, bar, mark)
      }
      const site = seen['/']!
      // The site's bar: 12 px from the top, the sides' inset, 62 px tall, a 24 px mark 16 px in.
      // The layout's width: the window less a classic scrollbar's room, which every service keeps
      // the same on a desktop (`scrollbar-gutter: stable`; headless Chromium hides the bar but keeps
      // its room, so `clientWidth` does not show it - the root's box does).
      await page.goto('/')
      const room = await page.evaluate(() => document.documentElement.getBoundingClientRect().width)
      const inset = width > 640 ? 20 : 12
      expect(site.bar).toEqual([inset, 12, room - 2 * inset, 62])
      expect(site.mark[2]).toBe(24)
      for (const path of Object.keys(seen)) expect(seen[path], path).toEqual(site)

      // The shells: what the page draws before its script runs is that bar.
      await page.route(/\/(demo|app|studio)\/assets\/.*\.js$/, (r) => r.abort())
      for (const path of SHELLS) {
        await page.goto(path)
        const shell = await geometryOf(page, '.svc-shell__bar', '.svc-shell__bar svg')
        expect(shell, `${path} shell`).toEqual(site)
      }
    })
  })
