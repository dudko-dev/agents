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

    test('a tool call’s row (its name, input and cost) never takes the transcript sideways', async ({
      page,
    }) => {
      // The executor calls the longest-named tool it is offered: the row's name, its input and
      // its cost together are wider than a 320 px chat.
      await mockGemini(page, (c) => {
        if (c.stage === 'planner') return plan('Look around')
        if (c.stage === 'replanner')
          return { text: JSON.stringify({ mode: 'continue', reason: '' }) }
        if (c.stage === 'executor' && c.functionResponses.length === 0) {
          const name = [...c.tools].sort((a, b) => b.length - a.length)[0]
          return { call: { name, args: { path: '/a-rather-long/path/to/nothing.txt' } } }
        }
        return { text: 'Done.' }
      })
      await openWithKey(page)
      await page.getByRole('textbox', { name: 'Message' }).fill('Look around')
      await page.getByRole('button', { name: 'Send' }).click()
      await expect(
        page.locator('.awr-msg--assistant:not(.is-pending) .awr-msg__usage'),
      ).toHaveCount(1, { timeout: 30_000 })
      const activity = page.locator('.awr-msg--assistant .awr-activity').last()
      if ((await activity.getAttribute('open')) === null)
        await activity.locator('.awr-activity__summary').click()
      await expect(activity.locator('.awr-tool__cost').first()).toBeVisible()
      const overflow = await page.evaluate(() => {
        const body = document.querySelector('.awr-chat__body')!
        const edge = body.getBoundingClientRect().right
        // The chat's own boxes (the demo's tab bar above the chat is the demo's, not the chat's).
        const chat = document.querySelector('.awr-chat')!
        return {
          chat: chat.scrollWidth - chat.clientWidth,
          body: body.scrollWidth - body.clientWidth,
          past: [...document.querySelectorAll('.awr-tool__row > *')].filter(
            (el) => el.getBoundingClientRect().right > edge + 0.5,
          ).length,
        }
      })
      expect(overflow).toEqual({ chat: 0, body: 0, past: 0 })
    })
  })
}
