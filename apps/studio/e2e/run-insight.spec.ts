// Seeing a run of the flagship, "Website generator", end to end on the scripted Gemini (the real
// engine and provider SDK, real fs_* / generate_image calls on the device's workspace): every node
// visit opens to what it got, its output, its route AND why, its tool calls, its tokens and time
// and the files after it (a snapshot: browsed, previewed, zipped); the run's output says the site
// is built, with Preview site; the files as a tree with a preview; the canvas full screen; the
// sidebar never stretching the canvas; the budget stopping a run; and the run kept in the history
// with all of it. With STUDIO_RENDERS set it also writes the renders for review.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from './test.ts'
import { mockGemini } from './gemini.ts'
import { scripted, startFlagship } from './site-script.ts'
import { recordViolations } from './policy.ts'

const RENDERS = process.env.STUDIO_RENDERS

const shoot = async (page: Page, name: string) => {
  if (!RENDERS) return
  mkdirSync(RENDERS, { recursive: true })
  await page.waitForTimeout(200)
  await page.screenshot({ path: join(RENDERS, `studio-${name}.png`) })
}

const runToTheEnd = async (page: Page) => {
  const run = scripted()
  await mockGemini(page, run.script)
  await startFlagship(page)
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await page
    .getByTestId('approval')
    .getByRole('button', { name: 'Approve and deploy' })
    .click({ timeout: 60_000 })
  await expect(page.locator('.awr-presults__status')).toHaveText('Finished', { timeout: 60_000 })
  return run
}

const visitRow = (page: Page, nodeId: string, visit = 1) =>
  page.locator(`.st-editor .awr-pvisit[data-node="${nodeId}"][data-visit="${visit}"]`)

test('a run, step by step: what each visit got, did, chose and why, its files, its cost', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const violations = await recordViolations(page)
  await runToTheEnd(page)

  // The final answer shows what the run made - never just "Nothing yet".
  const output = page.locator('.st-editor').getByTestId('run-output')
  await expect(output).toContainText('/site/index.html')
  await expect(output.getByRole('button', { name: 'Preview site' })).toBeVisible()
  await expect(page.getByTestId('site-ready')).toContainText('/site/index.html')
  await expect(page.getByTestId('spend')).toContainText('tokens')

  // The first review: what it got (Product's output), its output, its route and WHY, its tool calls.
  const review = visitRow(page, 'review')
  await review.locator('summary.awr-pvisit__summary').click()
  await expect(review.locator('[data-part="received"]')).toContainText('Product')
  await expect(review.locator('[data-part="output"]')).toContainText('Fix: the h1 must name')
  await expect(review.locator('[data-part="route"]')).toContainText('route: fix-product')
  await expect(review.locator('[data-part="route"]')).toContainText(
    'The h1 does not name the opening date.',
  )
  await expect(review.locator('[data-part="tools"]')).toContainText('fs_read')
  await expect(review.locator('.awr-pvisit__costs')).toContainText('in ')
  // Its node is highlighted on the canvas.
  await expect(
    page.locator('.st-editor .awr-canvas__node[data-awr-node="review"] .awr-pnode'),
  ).toHaveAttribute('data-highlighted', '')
  await review.locator('[data-part="route"]').scrollIntoViewIfNeeded()
  await shoot(page, 'editor-results-desktop')

  // Product's second visit: the files it wrote, and the workspace as it was after it.
  await review.locator('summary.awr-pvisit__summary').click()
  const product2 = visitRow(page, 'product', 2)
  await product2.locator('summary.awr-pvisit__summary').click()
  await expect(product2.locator('[data-part="files"]')).toContainText('/site/index.html')
  const snapshot = product2.locator('[data-part="snapshot"]')
  await expect(snapshot).toContainText('after Product · visit 2')
  await snapshot.getByRole('button', { name: 'Open files' }).click()
  const view = page.getByRole('region', { name: /Files: Files after Product · visit 2/ })
  await expect(view).toBeVisible()
  // The tree: folders, the page marked to open in the preview.
  await expect(view.locator('[data-dir="/site/"]')).toBeVisible()
  await expect(view.locator('[data-dir="/site/components/"]')).toBeVisible()
  // Testing had not run yet after Product's second visit: no report in that snapshot.
  await expect(view.locator('[data-file="/site/TEST-REPORT.md"]')).toHaveCount(0)
  await view.locator('[data-file="/site/guidelines.md"] .st-tree__name').click()
  await expect(view.locator('.st-fileview__md')).toContainText('Using the tokens')
  await view.locator('[data-file="/site/tokens.css"] .st-tree__name').click()
  await expect(view.locator('.st-fileview__text')).toContainText('--accent')
  await view.locator('[data-file^="/site/img/"] .st-tree__name').first().click()
  await expect(view.locator('img.st-fileview__image')).toBeVisible()
  await shoot(page, 'files-tree-desktop')
  // The snapshot as a .zip.
  const [zipped] = await Promise.all([
    page.waitForEvent('download'),
    view.getByRole('button', { name: 'Download all (.zip)' }).click(),
  ])
  expect(zipped.suggestedFilename()).toBe('workspace-product-2.zip')
  const file = join(mkdtempSync(join(tmpdir(), 'studio-snap-')), 'snap.zip')
  await zipped.saveAs(file)
  const names = execFileSync('unzip', ['-Z1', file]).toString().trim().split('\n')
  expect(names).toContain('site/index.html')
  expect(names).not.toContain('site/TEST-REPORT.md')
  // A page of it in the live preview.
  await view.getByRole('button', { name: 'Preview site' }).click()
  const inside = page.frameLocator('iframe.st-preview__frame')
  await expect(inside.locator('h1')).toHaveText('Brasa Roasters Braga - opening 14 March')
  await shoot(page, 'preview-desktop')
  // Back to the Files view it was opened from, then back to the pipeline.
  await page.getByRole('button', { name: '← Back' }).click()
  await expect(view).toBeVisible()
  await page.getByRole('button', { name: '← Back' }).click()
  await expect(page.locator('.st-editor')).toBeVisible()

  // The workspace's own Files panel: Preview site at its top, the tree, one file to download.
  const files = page.locator('details.st-cap[data-panel="Files"]')
  await files.locator(':scope > summary').click()
  await expect(files.getByRole('button', { name: /Preview site/ })).toBeVisible()
  await expect(files.locator('[data-file="/site/index.html"]')).toContainText('Open preview')
  const [one] = await Promise.all([
    page.waitForEvent('download'),
    files.getByRole('button', { name: 'Download /site/styles.css' }).click(),
  ])
  expect(one.suggestedFilename()).toBe('styles.css')
  const [all] = await Promise.all([
    page.waitForEvent('download'),
    files.getByRole('button', { name: 'Download all (.zip)' }).click(),
  ])
  expect(all.suggestedFilename()).toBe('workspace.zip')

  // The sidebar has its own scroll: the open Files list does not make the canvas taller.
  const editor = page.locator('.st-editor')
  const before = (await editor.boundingBox())!.height
  for (const name of ['MCP servers', 'Skills']) {
    await page.locator(`details.st-cap[data-panel="${name}"] > summary`).click()
  }
  await expect.poll(async () => (await editor.boundingBox())!.height).toBeCloseTo(before, 0)
  const col = page.locator('.st-col')
  expect(await col.evaluate((el) => getComputedStyle(el).overflowY)).toBe('auto')

  // In the history: done, with the same details.
  await page.getByRole('tab', { name: 'Runs' }).click()
  await page.locator('.st-table tbody tr').first().getByRole('button').click()
  const panel = page.getByRole('region', { name: /^Run / })
  await expect(panel.getByTestId('run-output')).toContainText('/site/index.html')
  await panel.locator('.awr-pvisit[data-node="testing"] summary.awr-pvisit__summary').click()
  await expect(panel.locator('.awr-pvisit[data-node="testing"] [data-part="route"]')).toContainText(
    'Every check passed.',
  )
  await panel.locator('.awr-pvisit[data-node="testing"] summary.awr-pvisit__summary').click()
  const historyReview = panel.locator('.awr-pvisit[data-node="review"][data-visit="1"]')
  await historyReview.locator('summary.awr-pvisit__summary').click()
  await expect(
    panel.locator('.awr-canvas__node[data-awr-node="review"] .awr-pnode'),
  ).toHaveAttribute('data-highlighted', '')
  await historyReview.scrollIntoViewIfNeeded()
  await shoot(page, 'run-panel-desktop')
  await expect(panel.getByRole('button', { name: 'Run again from here' })).toBeVisible()
  expect(await violations()).toEqual([])
})

test('the canvas full screen: it fills the window, Escape and the button bring it back', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await runToTheEnd(page)
  const editor = page.locator('.st-editor .awr-pipeline')
  await page.getByRole('button', { name: 'Full screen', exact: true }).click()
  await expect(editor).toHaveAttribute('data-fullscreen', '')
  const box = (await editor.boundingBox())!
  // The whole window (a desktop keeps its scrollbar's room: the layout viewport).
  const { w, h } = await page.evaluate(() => ({
    w: document.documentElement.clientWidth,
    h: window.innerHeight,
  }))
  expect(Math.abs(box.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(box.y)).toBeLessThanOrEqual(1)
  // A desktop keeps its scrollbar's room (scrollbar-gutter): up to the window's whole width.
  expect(box.width).toBeGreaterThanOrEqual(w - 20)
  expect(box.width).toBeLessThanOrEqual(1441)
  expect(Math.abs(box.height - h)).toBeLessThanOrEqual(1)
  await shoot(page, 'fullscreen-desktop')
  await page.keyboard.press('Escape')
  await expect(editor).not.toHaveAttribute('data-fullscreen', '')
  await page.getByRole('button', { name: 'Full screen', exact: true }).click()
  await page.getByRole('button', { name: 'Exit full screen' }).click()
  await expect(editor).not.toHaveAttribute('data-fullscreen', '')
})

test('the budget stops a run at its limit and says so; the run is kept as stopped at a limit', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const run = scripted()
  await mockGemini(page, run.script)
  await startFlagship(page)
  // A tiny budget: the scripted calls are 930 tokens each.
  const model = page.locator('.st-model').first()
  if (!(await model.evaluate((d) => (d as HTMLDetailsElement).open)))
    await model.locator(':scope > summary').click()
  await model.getByLabel('…or at tokens').fill('5000')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.locator('.st-error')).toContainText('reached its budget of 5,000 tokens', {
    timeout: 60_000,
  })
  await expect(page.locator('.awr-presults__status')).toHaveText('Stopped')
  await page.getByRole('tab', { name: 'Runs' }).click()
  await expect(page.locator('.st-table tbody tr').first()).toContainText('Stopped at a limit')
})

for (const [width, height] of [
  [390, 844],
  [320, 700],
] as const) {
  test(`phone ${width}: the run's details, the files and full screen fit, no sideways scroll`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height })
    const phone = width === 390 ? 'phone' : `phone-${width}`
    await runToTheEnd(page)
    const noSideways = async () => {
      const { scroll, inner } = await page.evaluate(() => ({
        scroll: document.scrollingElement!.scrollWidth,
        inner: window.innerWidth,
      }))
      expect(scroll).toBeLessThanOrEqual(inner)
    }
    const review = visitRow(page, 'review')
    await review.locator('summary.awr-pvisit__summary').scrollIntoViewIfNeeded()
    await review.locator('summary.awr-pvisit__summary').click()
    await expect(review.locator('[data-part="route"]')).toContainText('opening date')
    await noSideways()
    await review.locator('[data-part="route"]').scrollIntoViewIfNeeded()
    await shoot(page, `editor-results-${phone}`)
    await review
      .locator('[data-part="snapshot"]')
      .getByRole('button', { name: 'Open files' })
      .click()
    await page
      .getByRole('region', { name: /^Files:/ })
      .locator('[data-file="/site/index.html"] .st-tree__name')
      .click()
    await expect(page.locator('.st-fileview__page')).toBeVisible()
    await noSideways()
    await shoot(page, `files-tree-${phone}`)
    await page.getByRole('button', { name: '← Back' }).click()
    await page.getByRole('button', { name: 'Full screen', exact: true }).click()
    const box = (await page.locator('.st-editor .awr-pipeline').boundingBox())!
    expect(Math.abs(box.width - width)).toBeLessThanOrEqual(1)
    await noSideways()
    await shoot(page, `fullscreen-${phone}`)
    await page.keyboard.press('Escape')
    // The run in the history, a visit opened.
    await page.getByRole('tab', { name: 'Runs' }).click()
    await page.locator('.st-table tbody tr').first().getByRole('button').click()
    const panel = page.getByRole('region', { name: /^Run / })
    const pr = panel.locator('.awr-pvisit[data-node="review"][data-visit="1"]')
    await pr.locator('summary.awr-pvisit__summary').click()
    await expect(pr.locator('[data-part="route"]')).toContainText('opening date')
    await noSideways()
    await pr.locator('summary.awr-pvisit__summary').scrollIntoViewIfNeeded()
    await shoot(page, `run-panel-${phone}`)
    await pr
      .locator('[data-part="tools"]')
      .evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await shoot(page, `run-panel-tools-${phone}`)
    await panel.getByTestId('run-output').getByRole('button', { name: 'Preview site' }).click()
    await expect(page.frameLocator('iframe.st-preview__frame').locator('h1')).toBeVisible()
    await expect(page.locator('iframe.st-preview__frame')).toBeInViewport()
    await noSideways()
    await shoot(page, `preview-${phone}`)
  })
}

for (const [width, height] of [
  [390, 844],
  [1440, 600],
] as const) {
  test(`${width} px: a Preview clicked low in a long Files list opens where the person is looking`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height })
    await runToTheEnd(page)
    const files = page.locator('details.st-cap[data-panel="Files"]')
    await files.locator(':scope > summary').click()
    // Scrolled down to the page's row (the page itself, or the sidebar's own scroll).
    const row = files.locator('[data-file="/site/index.html"]')
    await row.scrollIntoViewIfNeeded()
    await page.mouse.wheel(0, 2000)
    await row.scrollIntoViewIfNeeded()
    await row.getByRole('button', { name: 'Open preview' }).click()
    const preview = page.getByRole('region', { name: 'Preview of /site/index.html' })
    await expect(preview).toBeInViewport()
    await expect(preview).toBeFocused()
    await expect(preview.getByRole('button', { name: '← Back' })).toBeInViewport()
    // And the Files view, opened from a file of the tree, the same.
    await preview.getByRole('button', { name: '← Back' }).click()
    await row.scrollIntoViewIfNeeded()
    await row.locator('.st-tree__name').click()
    const view = page.getByRole('region', { name: 'Files: Workspace' })
    await expect(view).toBeInViewport()
    await expect(view).toBeFocused()
  })
}
