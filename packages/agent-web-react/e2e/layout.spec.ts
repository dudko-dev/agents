import { expect, test, type Locator } from './test.ts'

/** The demo's layout at sizes where it broke: boxes and overlaps are measured. */

/** A control is on the screen and nothing lies over its middle. */
const reachable = (target: Locator) =>
  target.evaluate((el) => {
    const b = el.getBoundingClientRect()
    const root = el.getRootNode() as Document | ShadowRoot
    const hit = root.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
    return (
      b.height > 0 &&
      b.top >= -0.5 &&
      b.bottom <= innerHeight + 0.5 &&
      !!hit &&
      (hit === el || el.contains(hit))
    )
  })

test('a wide, low window: the model’s key and Send can be reached', async ({ page }) => {
  const sizes = [
    [932, 430], // a large phone on its side
    [901, 500],
  ]
  const reach = async (target: Locator, width: number, height: number) => {
    await page.setViewportSize({ width, height })
    await target.scrollIntoViewIfNeeded()
    await expect.poll(() => reachable(target), `${width}x${height}`).toBe(true)
  }
  await page.setViewportSize({ width: 932, height: 430 })
  await page.goto('./')
  const key = page.getByPlaceholder('AIza…')
  for (const [width, height] of sizes) await reach(key, width!, height!)
  await key.fill('AIza-test-key')
  await page.getByRole('button', { name: 'Save' }).click()
  const send = page.getByRole('button', { name: 'Send' })
  for (const [width, height] of sizes) await reach(send, width!, height!)
})

test('at 320 px the header’s links are whole', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('./')
  const links = page.locator('.app__links')
  await expect(links.getByRole('link').first()).toBeVisible()
  await expect.poll(() => links.evaluate((nav) => nav.scrollWidth - nav.clientWidth)).toBe(0)
})
