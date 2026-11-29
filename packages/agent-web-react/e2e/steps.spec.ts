import { expect, test, type Page } from '@playwright/test'
import { mockGemini, plan } from './gemini.ts'

/**
 * A step's row on a phone: its counter ("1/2") is one word on one line, and a long description
 * beside it is what wraps (a flex item that shrank broke the counter at its slash: "1", "/", "1"
 * on three lines).
 */

const LONG =
  'Find the three cheapest flights from Lisbon to Vienna for the second week of December, then compare their baggage rules and the times they land'

const openWithKey = async (page: Page) => {
  await page.goto('/')
  await page.getByPlaceholder('AIza…').fill('AIza-test-key')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
}

/** How many lines the text of `el` takes. */
const linesOf = (el: Element) => {
  const range = document.createRange()
  range.selectNodeContents(el)
  return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size
}

for (const width of [390, 320]) {
  test.describe(`a phone, ${width} px`, () => {
    test.use({ viewport: { width, height: 800 }, hasTouch: true, isMobile: true })

    test('a step’s counter stays on one line beside a long description', async ({ page }) => {
      await mockGemini(page, (c) =>
        c.stage === 'planner'
          ? plan(LONG, 'Write it up')
          : c.stage === 'replanner'
            ? { text: JSON.stringify({ mode: 'continue', reason: '' }) }
            : { text: 'Done.' },
      )
      await openWithKey(page)
      await page.getByRole('textbox', { name: 'Message' }).fill('Flights, please')
      await page.getByRole('button', { name: 'Send' }).click()
      await expect(
        page.locator('.awr-msg--assistant:not(.is-pending) .awr-msg__usage'),
      ).toHaveCount(1, { timeout: 30_000 })
      const activity = page.locator('.awr-msg--assistant .awr-activity').last()
      if ((await activity.getAttribute('open')) === null)
        await activity.locator('.awr-activity__summary').click()

      const index = activity.locator('.awr-step__index')
      await expect(index).toHaveText(['1/2', '2/2'])
      expect(await index.first().evaluate(linesOf), 'the counter broke over lines').toBe(1)
      // What keeps it so in every engine (Chromium does not break "1/2" at its slash; Safari did):
      // it does not shrink, it does not wrap, and the description may shrink below its words.
      expect(
        await index.first().evaluate((el) => {
          const style = getComputedStyle(el)
          const desc = getComputedStyle(el.nextElementSibling!)
          return [style.flexShrink, style.whiteSpace, desc.minWidth]
        }),
      ).toEqual(['0', 'nowrap', '0px'])
      // The description is what gives way.
      expect(await activity.locator('.awr-step__desc').first().evaluate(linesOf)).toBeGreaterThan(1)
      const [head, counter] = await Promise.all([
        activity.locator('.awr-step__head').first().boundingBox(),
        index.first().boundingBox(),
      ])
      expect(counter!.x + counter!.width).toBeLessThanOrEqual(head!.x + head!.width)
    })
  })
}
