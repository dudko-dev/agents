// A tab left open across a deploy (src/stale-chunks.tsx): the chunks the page names are gone, so
// its next lazy import fails. Studio says so; it never reloads by itself.
import { expect, test, type Page } from './test.ts'
import { mockGemini, plan } from './gemini.ts'
import { importDefinition } from './fixtures.ts'

/** Returns "the deploy": from then on every script the page has not asked for yet answers 404. */
const watchAssets = (page: Page) => {
  const asked = new Set<string>()
  page.on('request', (r) => asked.add(r.url()))
  return async () => {
    const kept = new Set(asked)
    await page.route(/\/studio\/assets\/.+\.js$/, (route) =>
      kept.has(route.request().url())
        ? route.continue()
        : route.fulfill({ status: 404, body: 'Not found' }),
    )
  }
}

const mark = (page: Page) =>
  page.evaluate(() => void ((window as { sameDocument?: boolean }).sameDocument = true))
const sameDocument = (page: Page) =>
  page.evaluate(() => Boolean((window as { sameDocument?: boolean }).sameDocument))

// A definition on the canvas that is not saved, and a request typed.
const startUnsaved = async (page: Page) => {
  await importDefinition(page)
  await page.getByRole('textbox', { name: 'Request' }).fill('A release note for v2')
}

// The provider's SDK is imported when a key is first saved.
const saveKey = async (page: Page) => {
  // Not a key: the scripted API takes any.
  await page.getByLabel('API key').fill('AIza-e2e-not-a-real-key')
  await page.getByRole('button', { name: 'Save key' }).click()
}

test('guard: a chunk gone after a deploy is said in words, and nothing reloads by itself', async ({
  page,
}) => {
  const deploy = watchAssets(page)
  await mockGemini(page, () => plan('Do the work'))
  await page.goto('./')
  await startUnsaved(page)
  const stale = page.getByTestId('stale')
  await expect(stale).toHaveCount(0)
  await deploy()
  await mark(page)
  await saveKey(page)
  await expect(stale).toContainText('save your changes, then reload')
  const reload = stale.getByRole('button', { name: 'Reload' })
  await expect(reload).toBeEnabled()
  await page.waitForTimeout(1500)
  expect(await sameDocument(page)).toBe(true)
  const nodes = page.locator('.st-editor .awr-canvas__node')
  await expect(nodes).toHaveCount(3)

  // The person reloads: the unsaved canvas is back.
  await Promise.all([page.waitForEvent('load'), reload.click()])
  expect(await sameDocument(page)).toBe(false)
  await expect(nodes).toHaveCount(3)
  // The chunk is still gone (a broken deploy, not a new one): said again, no reload loop.
  await mark(page)
  await expect(stale).toBeVisible()
  await page.waitForTimeout(1500)
  expect(await sameDocument(page)).toBe(true)
})

test('guard: while a run goes the reload is not offered', async ({ page }) => {
  await mockGemini(page, () => ({ ...plan('Do the work'), delayMs: 8000 }))
  await page.goto('./')
  await startUnsaved(page)
  await saveKey(page)
  await expect(page.getByTestId('model-state')).toContainText('✓')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(
    page.locator('.st-editor .awr-canvas__node[data-awr-node="writer"] .awr-pnode'),
  ).toHaveAttribute('data-status', 'running')
  // What Vite dispatches when a lazy import fails.
  await page.evaluate(() => window.dispatchEvent(new Event('vite:preloadError')))
  const stale = page.getByTestId('stale')
  await expect(stale).toContainText('reload when the run has ended')
  await expect(stale.getByRole('button', { name: 'Reload' })).toBeDisabled()
  await page.getByRole('button', { name: 'Stop' }).click()
  await expect(stale.getByRole('button', { name: 'Reload' })).toBeEnabled()
  await expect(stale).toContainText('save your changes, then reload')
})
