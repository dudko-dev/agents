// The flagship, "Website generator": the chain of nine nodes driven by a scripted Gemini - the real
// engine, the real provider SDK, real fs_write / fs_read / generate_image calls on the device's
// workspace (the image model answers with a small PNG) - with one round of fixes (Review routes
// fix-product, Product writes again), the tests passing, and the HUMAN step: Deploy asks the
// person. Approved: the site is published - previewed LIVE on the other origin (its image loaded, its
// component run) and
// downloaded as a .zip with img/ in it. Rejected: the run stops at Deploy and says so.
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { mockGemini } from './gemini.ts'
import { scripted, startFlagship, who } from './site-script.ts'
import { recordViolations } from './policy.ts'

const card = (page: Page, id: string) =>
  page.locator(`.st-editor .awr-canvas__node[data-awr-node="${id}"]`)

test('the website chain: nine steps, a round of fixes, tests, your approval, the site previewed and zipped', async ({
  page,
}) => {
  const violations = await recordViolations(page)
  const run = scripted()
  await mockGemini(page, run.script)
  await startFlagship(page)
  // The chain on the canvas, with its loops back.
  for (const name of [
    'Connection from Review to Product: fix-product',
    'Connection from Review to Design system: fix-design',
    'Connection from Testing to Product: fail',
  ])
    await expect(page.getByRole('button', { name })).toBeVisible()

  await page.getByRole('button', { name: 'Run', exact: true }).click()
  // The human step: the run waits on the card.
  const approval = page.getByTestId('approval')
  await expect(approval).toBeVisible({ timeout: 60_000 })
  await expect(approval).toContainText('/site')
  await expect(card(page, 'deploy').locator('.awr-pnode')).toHaveAttribute('data-status', 'running')
  await expect(card(page, 'verify').locator('.awr-pnode')).toHaveAttribute('data-status', 'idle')
  await approval.getByRole('button', { name: 'Approve and deploy' }).click()
  await expect(page.locator('.awr-presults__status')).toHaveText('Finished', { timeout: 60_000 })
  await expect(page.locator('.awr-pvisit__name')).toHaveText([
    'Idea',
    'Elaboration',
    'Design system',
    'Interfaces',
    'Product',
    'Review',
    'Product · visit 2',
    'Review · visit 2',
    'Testing',
    'Deploy',
    'Verification',
  ])
  await expect(page.locator('.awr-pvisit__route')).toHaveText([
    'route: fix-product',
    'route: approved',
    'route: pass',
  ])
  // The second Product got the review's fixes.
  const second = run.calls.filter((c) => who(c) === 'product' && c.stage === 'planner')[1]!
  expect(second.user).toContain('Fix: the h1 must name the opening date, 14 March.')
  // Each card shows what its node wrote.
  await expect(card(page, 'design').locator('.st-node__files')).toContainText('tokens.css')
  await expect(card(page, 'product').locator('.st-node__files')).toContainText('index.html')
  await expect(card(page, 'product').locator('.st-node__files')).toContainText('.png')
  await expect(card(page, 'testing').locator('.st-node__files')).toContainText('TEST-REPORT.md')

  // Deployed: the LIVE preview, on the other origin - its image loaded from the site's own files,
  // its component run, its inline script refused by the preview's policy.
  await expect(page.getByTestId('deployed')).toContainText('/site/')
  await page.getByTestId('deployed').getByRole('button', { name: 'Open preview' }).click()
  const frame = page.locator('iframe.st-preview__frame')
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin')
  await expect(frame).toHaveAttribute('src', /^http:\/\/localhost:\d+\/site-preview\/v1\/#n=/)
  await expect(page.getByTestId('preview-mode')).toHaveAttribute('data-mode', 'live')
  const inside = page.frameLocator('iframe.st-preview__frame')
  await expect(inside.locator('h1')).toHaveText('Brasa Roasters Braga - opening 14 March')
  await expect(inside.locator('h1')).toHaveCSS('color', 'rgb(184, 115, 58)')
  await expect(inside.locator('#hero')).toHaveAttribute('src', /^img\/.+\.png$/)
  await expect
    .poll(() => inside.locator('#hero').evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBe(48)
  await expect(inside.locator('hero-banner')).toHaveAttribute('data-live', 'yes')
  await expect(inside.locator('body')).not.toHaveAttribute('data-ran', 'yes')
  await expect(frame).toHaveAttribute('data-state', 'shown')
  await page.getByRole('button', { name: 'Phone', exact: true }).click()
  await expect.poll(async () => (await frame.boundingBox())!.width).toBeLessThanOrEqual(390)

  // The .zip: the whole site, images included.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download .zip' }).click(),
  ])
  expect(download.suggestedFilename()).toBe('site.zip')
  const file = join(mkdtempSync(join(tmpdir(), 'studio-site-')), 'site.zip')
  await download.saveAs(file)
  const names = execFileSync('unzip', ['-Z1', file]).toString().trim().split('\n')
  for (const name of [
    'site/index.html',
    'site/styles.css',
    'site/tokens.css',
    'site/guidelines.md',
    'site/components/hero-banner.js',
    'site/DEPENDENCIES.md',
    'site/TEST-REPORT.md',
    'site/SUMMARY.md',
  ])
    expect(names).toContain(name)
  expect(names.some((n) => /^site\/img\/.+\.png$/.test(n))).toBe(true)
  execFileSync('unzip', ['-t', file])

  // The picture is in the Files panel, with a thumbnail.
  await page.getByRole('button', { name: '← Back' }).click()
  const files = page.locator('details.st-cap[data-panel="Files"]')
  await files.locator(':scope > summary').click()
  await expect(files.locator('li[data-file^="/site/img/"] img.st-thumb').first()).toBeVisible()
  expect(await violations()).toEqual([])
})

test('rejected at Deploy: the run stops there, nothing is published', async ({ page }) => {
  const run = scripted()
  await mockGemini(page, run.script)
  await startFlagship(page)
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  const approval = page.getByTestId('approval')
  await expect(approval).toBeVisible({ timeout: 60_000 })
  await approval.getByRole('button', { name: 'Reject' }).click()
  await expect(page.locator('.awr-presults__status')).toHaveText('Stopped', { timeout: 30_000 })
  await expect(page.locator('.st-error')).toContainText('Deploy was not approved')
  await expect(page.getByTestId('approval')).toHaveCount(0)
  await expect(page.getByTestId('deployed')).toHaveCount(0)
  await expect(card(page, 'verify').locator('.awr-pnode')).toHaveAttribute('data-status', 'idle')
  expect(run.calls.some((c) => who(c) === 'verify')).toBe(false)
  // In the history: cancelled.
  await page.getByRole('tab', { name: 'Runs' }).click()
  await expect(page.locator('.st-table tbody tr').first()).toContainText('Cancelled')
})

test('phone 320: the chooser, the chain and the preview fit, no sideways scroll', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 })
  const run = scripted()
  await mockGemini(page, run.script)
  await startFlagship(page)
  const noSideways = async () => {
    const { scroll, width } = await page.evaluate(() => ({
      scroll: document.scrollingElement!.scrollWidth,
      width: window.innerWidth,
    }))
    expect(scroll).toBeLessThanOrEqual(width)
  }
  await noSideways()
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await page
    .getByTestId('approval')
    .getByRole('button', { name: 'Approve and deploy' })
    .click({ timeout: 60_000 })
  await expect(page.locator('.awr-presults__status')).toHaveText('Finished', { timeout: 60_000 })
  await noSideways()
  await page.getByTestId('deployed').getByRole('button', { name: 'Open preview' }).click()
  await page.getByRole('button', { name: 'Phone', exact: true }).click()
  await expect(page.frameLocator('iframe.st-preview__frame').locator('h1')).toBeVisible()
  await noSideways()
})
