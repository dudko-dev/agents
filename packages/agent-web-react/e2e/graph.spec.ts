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

const show = async (page: Page, theme: 'light' | 'dark', open: boolean, versions: 2 | 3 = 2) => {
  await page.goto(site.url)
  await expect(page.locator('#status')).toHaveText('ready')
  await page.evaluate((o) => (window as unknown as { graphPage: GraphPageApi }).graphPage.show(o), {
    theme,
    open,
    versions,
  })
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
  // The run's state is in the header, once - not in a version's card; the versions are one row
  // of compact pills.
  await expect(sheet.locator('.awr-graph__head .awr-graph__state')).toHaveCount(1)
  await expect(sheet.locator('.awr-graph__timeline .awr-graph__state')).toHaveCount(0)
  const strip = await sheet.locator('.awr-graph__timeline').boundingBox()
  expect(strip!.height).toBeLessThan(56)
  // The planner's version: nothing marked.
  await sheet.locator('.awr-graph__timeline button').first().click()
  await expect(sheet.locator('.awr-graph__title')).toContainText('1')
  await expect(sheet.locator('.awr-graph__node.is-added')).toHaveCount(0)
  // A viewer's summary, not fields: nothing in the sheet can be typed into or picked.
  const summary = sheet.locator('.awr-graph__summary')
  await expect(summary).toBeVisible()
  await expect(summary).toContainText('Nodes4')
  await expect(summary).toContainText('Visits per node3')
  await expect(summary).toContainText('Runs in total48')
  await expect(summary).toContainText('Edits1 / 8')
  await expect(summary).toContainText('Research, outline, draft, publish.')
  await expect(sheet.locator('input, select, textarea')).toHaveCount(0)
  // The newest version: five nodes; the run's edits and visits are the run's, whichever is shown.
  await sheet.locator('.awr-graph__timeline button').nth(1).click()
  await expect(summary).toContainText('Nodes5')
  await expect(summary).toContainText('Edits1 / 8')
  await expect(summary).toContainText('Visits so far7 / 48')
  await expect(summary).toContainText('You asked for a review before it is published.')
  // On open the graph fills the canvas (fitted, not left small in a corner): across its width or
  // down its height, and readable.
  const canvas = await sheet.locator('.awr-pipeline__canvas').boundingBox()
  const boxes = await sheet
    .locator('.awr-graph__node')
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect))
  const across = Math.max(...boxes.map((b) => b.right)) - Math.min(...boxes.map((b) => b.left))
  const down = Math.max(...boxes.map((b) => b.bottom)) - Math.min(...boxes.map((b) => b.top))
  expect(Math.max(across / (canvas?.width ?? 1), down / (canvas?.height ?? 1))).toBeGreaterThan(0.7)
  expect(Math.min(...boxes.map((b) => b.width))).toBeGreaterThan(200)
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
})

test('on a phone the version shown is in view on the strip', async ({ page }) => {
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 760 })
    await show(page, 'light', true, 3)
    const strip = page.locator('.awr-graph__timeline')
    await expect(strip.locator('button')).toHaveCount(3)
    await expect(strip.locator('.awr-graph__chip--refused')).toHaveCount(1)
    // More than the strip holds; the newest one, shown, is in it.
    expect(await strip.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(0)
    const inView = async () => {
      const chip = (await strip.locator('button[aria-pressed="true"]').boundingBox())!
      const box = (await strip.boundingBox())!
      expect(chip.x).toBeGreaterThanOrEqual(box.x)
      expect(chip.x + chip.width).toBeLessThanOrEqual(box.x + box.width + 0.5)
    }
    await expect(strip.locator('button').nth(2)).toHaveAttribute('aria-pressed', 'true')
    await inView()
    // One picked part way out comes in whole.
    await strip.locator('button').first().dispatchEvent('click')
    await expect(strip.locator('button').first()).toHaveAttribute('aria-pressed', 'true')
    await inView()
    expect(await sideways(page)).toBe(0)
  }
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
      // Phone: the sheet fills the screen, the summary is under the canvas, folded, and the
      // graph opens readable at its first node.
      if (width < 760) {
        const box = await sheet.locator('.awr-graph__panel').boundingBox()
        expect(box?.width ?? 0).toBeGreaterThan(width - 2)
        const details = sheet.locator('details.awr-graph__summary')
        await expect(details).toHaveCount(1)
        expect(await details.evaluate((el) => (el as HTMLDetailsElement).open)).toBe(false)
        const first = await sheet.locator('.awr-graph__node').first().boundingBox()
        expect(first?.width ?? 0).toBeGreaterThan(160)
        expect(first?.x ?? -1).toBeGreaterThanOrEqual(0)
      }
      await page.waitForTimeout(150)
      expect(await sideways(page)).toBe(0)
      if (renders) await page.screenshot({ path: `${renders}/orch-graph-${theme}-${width}.png` })
    })
  }
}
