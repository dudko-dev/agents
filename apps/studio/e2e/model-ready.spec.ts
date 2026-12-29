// The model's tick comes with the model: a Run clicked at it is not refused "No model yet".
import { expect, test } from './test.ts'
import { importDefinition } from './fixtures.ts'
import { mockGemini, plan } from './gemini.ts'
import { FAKE_KEY } from './site-script.ts'

const ONE = {
  version: 1,
  name: 'One',
  entry: 'writer',
  nodes: [{ id: 'writer', name: 'Writer', instructions: 'Answer.', position: { x: 0, y: 40 } }],
  edges: [],
}

test('no tick while the model is still being built; a Run at the tick starts', async ({ page }) => {
  await mockGemini(page, (c) => {
    if (c.stage === 'planner') return plan('Answer')
    if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: '' }) }
    return { text: 'Done.' }
  })
  await page.goto('./')
  await importDefinition(page, ONE, 'one.json')
  await page.getByLabel('Pipeline id').fill('one')
  await page.getByRole('textbox', { name: 'Request' }).fill('Hi')
  // The provider's SDK is a chunk of its own, loaded to build the model: held back here.
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  let waiting = 0
  await page.route('**/assets/*.js', async (route) => {
    waiting++
    await held
    await route.continue()
  })
  await page.getByLabel('API key').fill(FAKE_KEY)
  await page.getByRole('button', { name: 'Save key' }).click()
  await expect.poll(() => waiting).toBeGreaterThan(0)
  // The key is in: only the model is missing.
  await expect(page.locator('.st-model button', { hasText: 'Remove key' })).toHaveCount(1)
  await expect(page.getByTestId('model-state')).toHaveText('not loaded')
  release()
  await expect(page.getByTestId('model-state')).toContainText('✓')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.locator('.st-notice').first()).toContainText('started on v1')
})

test("another provider's tick waits for its own model, not the one before", async ({ page }) => {
  await page.goto('./')
  await importDefinition(page, ONE, 'one.json')
  const state = page.getByTestId('model-state')
  const provider = async (id: string) => {
    const select = page.locator('select[name="provider"]')
    if (!(await select.isVisible()))
      await page.locator('details.st-model > summary', { hasText: 'Model' }).first().click()
    await select.selectOption(id)
  }
  const saveKey = async () => {
    await page.getByLabel('API key').fill(FAKE_KEY)
    await page.getByRole('button', { name: 'Save key' }).click()
    await expect(state).toContainText('✓')
  }
  // Two keys kept, then a fresh page on Google: OpenAI's code is not in it.
  await saveKey()
  await provider('openai')
  await saveKey()
  await provider('google')
  await expect(state).toContainText('✓')
  await page.reload()
  await expect(state).toContainText('✓')
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  let waiting = 0
  await page.route('**/assets/*.js', async (route) => {
    waiting++
    await held
    await route.continue()
  })
  await provider('openai')
  await expect.poll(() => waiting).toBeGreaterThan(0)
  await expect(state).toHaveText('not loaded')
  release()
  await expect(state).toContainText('✓')
})

test('a key is replaced in place: the saved one stays until the new one is saved', async ({
  page,
}) => {
  await mockGemini(page, (c) => {
    if (c.stage === 'planner') return plan('Answer')
    if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: '' }) }
    return { text: 'Done.' }
  })
  const sent = new Set<string>()
  page.on('request', (r) => {
    const key = r.headers()['x-goog-api-key']
    if (key) sent.add(key)
  })
  await page.goto('./')
  await importDefinition(page, ONE, 'one.json')
  await page.getByLabel('Pipeline id').fill('one')
  await page.getByRole('textbox', { name: 'Request' }).fill('Hi')
  const state = page.getByTestId('model-state')
  await page.getByLabel('API key').fill('AIza-expired-key')
  await page.getByRole('button', { name: 'Save key' }).click()
  await expect(state).toContainText('✓')
  await page.locator('details.st-model > summary', { hasText: 'Model' }).first().click()
  // Thought better of: the key is still there.
  await page.getByRole('button', { name: 'Replace key' }).click()
  await expect(page.getByLabel('API key')).toHaveValue('')
  await page.getByRole('button', { name: 'Keep the saved key' }).click()
  await expect(page.getByText('Key saved ✓')).toBeVisible()
  await expect(state).toContainText('✓')
  await page.getByRole('button', { name: 'Replace key' }).click()
  await page.getByLabel('API key').fill(FAKE_KEY)
  await page.getByRole('button', { name: 'Save key' }).click()
  await expect(page.getByText('Key saved ✓')).toBeVisible()
  await expect(state).toContainText('✓')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect.poll(() => [...sent]).toEqual([FAKE_KEY])
})
