// "Delete all files" (src/clear-files.ts, DeleteAllFiles in FilesView.tsx): the workspace in this
// browser emptied after a question that names how many files and how large, Cancel focused. Off
// while a run goes; Cancel deletes nothing; after it the Files panel, the Files view and an open
// Preview of the workspace say there is nothing - and the pipeline, its version, its run (with the
// files it kept), the key and the model stay. No sideways scroll at 320 px with the question open.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from './test.ts'
import { runToDeploy } from './publish-site.ts'

const SITE: Record<string, string> = {
  'index.html':
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Brasa</title>' +
    '<link rel="stylesheet" href="styles.css"></head><body><h1>Brasa Roasters Braga</h1>' +
    '<p>Single-origin pour-overs, opening 14 March.</p></body></html>',
  'styles.css': 'body{font-family:system-ui;background:#f7efe6;color:#2b1a10}h1{color:#b8733a}',
  'menu.md': '# On the bar\n\nEthiopia Guji on V60, a washed Colombian espresso.\n',
}

const RENDERS = process.env.STUDIO_RENDERS
test.use({ colorScheme: 'dark' })

const filesPanel = (page: Page) => page.locator('details.st-cap[data-panel="Files"]')

const openFilesPanel = async (page: Page) => {
  const panel = filesPanel(page)
  if (!(await panel.evaluate((el) => (el as HTMLDetailsElement).open)))
    await panel.locator(':scope > summary').click()
  return panel
}

const workspaceFiles = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const req = indexedDB.open('agent-studio-files')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const tx = db.transaction('files', 'readonly')
          const all = tx.objectStore('files').getAllKeys()
          all.onsuccess = () => {
            resolve((all.result as string[]).filter((k) => k.startsWith('studio:')).sort())
            db.close()
          }
          all.onerror = () => reject(all.error)
        }
      }),
  )

const noSidewaysScroll = async (page: Page) => {
  const { scroll, width } = await page.evaluate(() => ({
    scroll: document.scrollingElement!.scrollWidth,
    width: window.innerWidth,
  }))
  expect(scroll).toBeLessThanOrEqual(width)
}

const shoot = async (page: Page, name: string) => {
  if (!RENDERS) return
  mkdirSync(RENDERS, { recursive: true })
  await page.waitForTimeout(150)
  await page.screenshot({ path: join(RENDERS, `sdel-${name}.png`) })
}

/** A run that wrote the site, deployed it here and finished: three files in the workspace. */
const finishedRun = async (page: Page) => {
  const card = await runToDeploy(page, SITE)
  // While the run goes (waiting at its human step), the action is off and says why.
  const panel = await openFilesPanel(page)
  const button = panel.getByRole('button', { name: 'Delete all files' })
  await expect(button).toBeDisabled()
  await expect(panel).toContainText('Not while a run is going')
  await card.getByRole('button', { name: 'Approve and deploy' }).click()
  await expect(page.locator('.awr-presults__status')).toHaveText('Finished', { timeout: 60_000 })
  await expect(button).toBeEnabled()
  expect(await workspaceFiles(page)).toEqual([
    'studio:/site/index.html',
    'studio:/site/menu.md',
    'studio:/site/styles.css',
  ])
  return panel
}

test('Cancel deletes nothing; Delete empties the workspace and keeps everything else', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const panel = await finishedRun(page)
  await expect(panel.locator('[data-file="/site/index.html"]')).toBeVisible()

  // The question: how many, how large, where; Cancel focused.
  await panel.getByRole('button', { name: 'Delete all files' }).click()
  const dialog = page.getByTestId('delete-all-files')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('heading')).toHaveText('Delete all files in this browser?')
  await expect(dialog).toContainText(/All 3 files \(\d+(\.\d)? (B|KB)\)/)
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await expect(dialog.getByRole('button', { name: 'Delete 3 files' })).toBeVisible()
  await shoot(page, 'confirm-1280')

  // Cancel: nothing deleted. Esc too.
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(panel.getByRole('button', { name: 'Delete all files' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  expect(await workspaceFiles(page)).toHaveLength(3)
  await expect(panel.locator('[data-file="/site/index.html"]')).toBeVisible()

  // A page of the workspace open in the Preview, then the files deleted.
  await panel.getByRole('button', { name: /Preview site/ }).click()
  await expect(page.locator('section.st-preview')).toBeVisible()
  await panel.getByRole('button', { name: 'Delete all files' }).click()
  await dialog.getByRole('button', { name: 'Delete 3 files' }).click()
  await expect(dialog).toHaveCount(0)
  await expect.poll(() => workspaceFiles(page)).toEqual([])

  // The empty states: the panel, the Preview, no "built a site" note pointing at nothing.
  await expect(panel.getByTestId('files-empty')).toHaveText('No files in the workspace.')
  await expect(panel.locator('[data-file]')).toHaveCount(0)
  await expect(panel.getByRole('button', { name: 'Delete all files' })).toHaveCount(0)
  await expect(panel.getByRole('button', { name: /Preview site/ })).toHaveCount(0)
  await expect(page.getByTestId('preview-empty')).toBeVisible()
  await expect(page.locator('iframe.st-preview__frame')).toHaveCount(0)
  await shoot(page, 'empty-1280')
  await page.getByRole('button', { name: '← Back' }).click()
  await expect(page.getByTestId('site-ready')).toHaveCount(0)
  await expect(
    page.getByTestId('deployed').getByRole('button', { name: 'Open preview' }),
  ).toHaveCount(0)

  // Everything else stays: the key and the model, the pipeline and its version, its run and the
  // files that run kept - also after a reload.
  await page.reload()
  await expect(page.getByTestId('model-state')).toContainText('✓')
  const pipelines = page.getByRole('complementary', { name: 'Pipelines' })
  await expect(pipelines.getByRole('button', { name: /publish-site|Publish a site/ })).toBeVisible()
  await pipelines.getByRole('button', { name: /publish-site|Publish a site/ }).click()
  await expect(page.getByLabel('Pipeline id')).toHaveValue('publish-site')
  await page.getByRole('tab', { name: 'Runs' }).click()
  const row = page.locator('.st-table tbody tr').first()
  await expect(row).toContainText('Done')
  await row.getByRole('button').click()
  const output = page.getByTestId('run-output')
  await output.getByRole('button', { name: /Open files/ }).click()
  const view = page.getByRole('region', { name: 'Files: Files at the end of the run' })
  await expect(view.locator('[data-file="/site/index.html"]')).toBeVisible()
  // A snapshot is read-only: no Delete all there.
  await expect(view.getByRole('button', { name: 'Delete all files' })).toHaveCount(0)
  await expect.poll(() => workspaceFiles(page)).toEqual([])
  await expect(filesPanel(page).getByTestId('files-empty')).toBeAttached()
})

test('the Files view empties too; no sideways scroll at 320 px', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const panel = await finishedRun(page)
  await panel.getByRole('button', { name: 'Open files' }).click()
  const view = page.getByRole('region', { name: 'Files: Workspace' })
  await expect(view.locator('[data-file="/site/index.html"]')).toBeVisible()
  await shoot(page, 'files-1280')

  await page.setViewportSize({ width: 320, height: 700 })
  await view.scrollIntoViewIfNeeded()
  await noSidewaysScroll(page)
  await shoot(page, 'files-320')
  await view.getByRole('button', { name: 'Delete all files' }).click()
  const dialog = page.getByTestId('delete-all-files')
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await noSidewaysScroll(page)
  const box = (await dialog.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(321)
  await shoot(page, 'confirm-320')
  await dialog.getByRole('button', { name: 'Delete 3 files' }).click()
  await expect(view).toContainText('No files.')
  await expect(view.locator('[data-file]')).toHaveCount(0)
  await expect(view.getByRole('button', { name: 'Delete all files' })).toHaveCount(0)
  await expect(view.getByRole('button', { name: 'Download all (.zip)' })).toBeDisabled()
  await expect.poll(() => workspaceFiles(page)).toEqual([])
  await noSidewaysScroll(page)
  await shoot(page, 'empty-320')
  await expect(page.getByTestId('model-state')).toContainText('✓')
})
