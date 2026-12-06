import { expect, type Page } from '@playwright/test'
import { test } from './test.ts'
import { startPageServer, type IPageServer } from './page-server.ts'
import type { GraphPageApi } from './fixtures/graph-page.ts'

/**
 * The graph of agents a run in the Orchestrator mode laid out (`GraphSheet`, a test-only page:
 * `fixtures/graph-page.ts`, the reducer's state folded from a recorded sequence of the core's
 * events): the answer's "Graph of agents" button opens it; the versions' timeline draws each
 * version with what changed; a refused edit is on the timeline; Esc closes it; no sideways
 * scroll at 1280 / 390 / 320, light and dark. `ORCH_RENDERS` (a directory) saves the pictures.
 */

let site: IPageServer

test.beforeAll(async () => {
  site = await startPageServer('graph-page.ts')
})

test.afterAll(async () => {
  await site.close()
})

const show = async (page: Page, theme: 'light' | 'dark', open: boolean) => {
  await page.goto(site.url)
  await expect(page.locator('#status')).toHaveText('ready')
  await page.evaluate(
    (o) => (window as unknown as { graphPage: GraphPageApi }).graphPage.show(o),
    { theme, open },
  )
}

const sideways = (page: Page) =>
  page.evaluate(() =>
    Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
  )

const renders = process.env.ORCH_RENDERS

test('the answer opens the graph; versions, the refused edit, Esc', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await show(page, 'light', false)
  const open = page.locator('.awr-graph-open')
  await expect(open).toBeVisible()
  await open.click()
  const sheet = page.getByRole('dialog', { name: 'Graph of agents' })
  await expect(sheet).toBeVisible()
  // The newest version follows the run; the review the edit added is marked.
  await expect(sheet.locator('.awr-graph__title')).toContainText('2')
  await expect(sheet.locator('.awr-graph__node.is-added')).toHaveCount(1)
  // Two versions and the refused edit on the timeline.
  await expect(sheet.locator('.awr-graph__timeline button')).toHaveCount(2)
  await expect(sheet.locator('.awr-graph__chip--refused')).toHaveCount(1)
  // The planner's version: nothing marked.
  await sheet.locator('.awr-graph__timeline button').first().click()
  await expect(sheet.locator('.awr-graph__title')).toContainText('1')
  await expect(sheet.locator('.awr-graph__node.is-added')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
})

for (const theme of ['light', 'dark'] as const) {
  for (const width of [1280, 390, 320]) {
    test(`no sideways scroll, ${theme}, ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: width > 400 ? 800 : 760 })
      await show(page, theme, false)
      expect(await sideways(page)).toBe(0)
      if (renders) await page.screenshot({ path: `${renders}/orch-chat-${theme}-${width}.png` })
      await page.locator('.awr-graph-open').click()
      const sheet = page.locator('.awr-graph')
      await expect(sheet).toBeVisible()
      // Phone: the sheet fills the screen.
      if (width < 760) {
        const box = await sheet.locator('.awr-graph__panel').boundingBox()
        expect(box?.width ?? 0).toBeGreaterThan(width - 2)
      }
      await page.waitForTimeout(150)
      expect(await sideways(page)).toBe(0)
      if (renders) await page.screenshot({ path: `${renders}/orch-graph-${theme}-${width}.png` })
    })
  }
}
