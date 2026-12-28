import { expect, test } from './test.ts'

// The site's header on the BUILT site: every page of the site in reach on every width - Pipeline
// Studio included (the pipeline editor that was /pipeline/ is the Studio now), on the narrowest
// phone too - each link at least 44 px tall, inside the bar,
// and no sideways scroll. The docs' sidebar links the Studio as well.

const LINKS: [string, string][] = [
  ['App', '/app/'],
  ['Studio', '/studio/'],
  ['Docs', '/docs/'],
  ['Demo', '/demo/'],
  ['Support the project', '/support/'],
]

// The words' width is the system font's (`--font-sans` is a system stack): each width runs with the
// font of the machine AND with a wide one (DejaVu Sans, CI's Linux), which once pushed the heart
// past a 320 px screen while a narrow font passed.
for (const width of [320, 390, 1280])
  test.describe(`${width} px`, () => {
    // A phone width is a phone: touch, overlay scrollbars - no scrollbar's room is kept there
    // (a desktop keeps it on every service: tokens.css, `scrollbar-gutter`).
    if (width < 768) test.use({ isMobile: true, hasTouch: true })
    for (const font of ['system', 'wide'] as const) {
      test(`the header at ${width} px (${font} font): every link in reach, inside the bar, no sideways scroll`, async ({
        page,
      }) => {
        await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort())
        await page.setViewportSize({ width, height: 800 })
        await page.goto('/')
        if (font === 'wide')
          await page.addStyleTag({
            content: ":root { --font-sans: 'DejaVu Sans', 'Verdana', sans-serif }",
          })
        const nav = page.getByRole('navigation', { name: 'Main' })
        const bar = await page.locator('.nav__bar').boundingBox()
        for (const [name, href] of LINKS) {
          const link = nav.getByRole('link', { name, exact: true })
          await expect(link, name).toBeVisible()
          await expect(link).toHaveAttribute('href', href)
          const box = (await link.boundingBox())!
          expect(box.height, name).toBeGreaterThanOrEqual(44)
          expect(box.x, name).toBeGreaterThanOrEqual(bar!.x)
          expect(box.x + box.width, name).toBeLessThanOrEqual(bar!.x + bar!.width)
        }
        const { scroll, inner } = await page.evaluate(() => ({
          scroll: document.documentElement.scrollWidth,
          inner: window.innerWidth,
        }))
        expect(scroll).toBeLessThanOrEqual(inner)
      })
    }
  })

test('the docs sidebar links Pipeline Studio', async ({ page }) => {
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort())
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/docs/')
  await expect(page.locator('nav.sidebar a[href="/studio/"]')).toHaveText(/Pipeline Studio/)
})

for (const colorScheme of ['dark', 'light'] as const) {
  test(`docs on a phone (${colorScheme} system): the search and the menu are two equal round buttons`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/docs/')
    const bar = (await page.locator('header.header').first().boundingBox())!
    const search = (await page.locator('header.header site-search > button').boundingBox())!
    const button = page.locator('button.sl-menu-button')
    const menu = (await button.boundingBox())!
    expect([menu.width, menu.height]).toEqual([44, 44])
    expect([search.width, search.height, search.y]).toEqual([44, 44, menu.y])
    expect(menu.x - (search.x + search.width)).toBeCloseTo(0, 0)
    // As far from the bar's end as from its top.
    expect(bar.x + bar.width - (menu.x + menu.width)).toBeCloseTo(menu.y - bar.y, 0)
    // The bar shows through; open, it is a shade of the bar - never a white disc.
    await expect(button).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await button.click()
    const [r, g, b] = await button.evaluate((el) =>
      getComputedStyle(el).backgroundColor.match(/\d+/g)!.map(Number),
    )
    expect(Math.max(r, g, b)).toBeLessThan(80)
  })
}
