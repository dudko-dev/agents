import { expect, test } from './test.ts'

// The privacy policy on the BUILT site, as a person reads it on a phone and a desktop: the page
// opens, its sections are there, nothing scrolls sideways, and the footer links it - on the site's
// pages and under the docs.

for (const width of [320, 390, 1280])
  test.describe(`${width} px`, () => {
    if (width < 768) test.use({ isMobile: true, hasTouch: true })
    test(`/privacy/ at ${width} px: the policy, no sideways scroll`, async ({ page }) => {
      await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort())
      await page.setViewportSize({ width, height: 800 })
      await page.goto('/privacy/')
      await expect(page.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeVisible()
      await expect(page.getByText('Effective date:')).toBeVisible()
      for (const name of ['Where your data goes', 'Permissions', 'Children', 'Contact'])
        await expect(page.getByRole('heading', { level: 2, name, exact: true })).toBeVisible()
      const { scroll, inner } = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        inner: window.innerWidth,
      }))
      expect(scroll).toBeLessThanOrEqual(inner)
    })

    for (const path of ['/', '/docs/'])
      test(`${path} at ${width} px: the footer links the privacy policy`, async ({ page }) => {
        await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort())
        await page.setViewportSize({ width, height: 800 })
        await page.goto(path)
        const footer = page.locator('footer.footer, nav.docs-legal')
        const link = footer.getByRole('link', { name: 'Privacy', exact: true })
        await link.scrollIntoViewIfNeeded()
        await expect(link).toBeVisible()
        await expect(link).toHaveAttribute('href', '/privacy/')
      })
  })
