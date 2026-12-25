// What keeping a run must not get wrong: "Run again from here" touches no file before it knows
// the run can start; a store that refuses a write is said; a run going on in one tab is not
// marked interrupted by another, and one a reload left behind is.
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { importDefinition } from './fixtures.ts'
import { mockGemini, plan, type GeminiCall, type GeminiReply } from './gemini.ts'
import { FAKE_KEY } from './site-script.ts'

const ONE_WRITER = {
  version: 1,
  name: 'One writer',
  entry: 'writer',
  nodes: [
    {
      id: 'writer',
      name: 'Writer',
      instructions: 'Write /notes/a.md with fs_write.',
      tools: ['files'],
      position: { x: 0, y: 40 },
    },
  ],
  edges: [],
}

const script =
  (slow: () => number = () => 0) =>
  (c: GeminiCall): GeminiReply => {
    if (c.stage === 'planner') return { ...plan('Write it'), delayMs: slow() }
    if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: '' }) }
    if (c.stage === 'synthesizer') return { text: 'Written.' }
    if (c.tools.includes('fs_write') && !c.functionResponses.length)
      return { call: { name: 'fs_write', args: { path: '/notes/a.md', content: '# A' } } }
    return { text: 'Done.' }
  }

const run = async (page: Page) => {
  await page.goto('./')
  await importDefinition(page, ONE_WRITER, 'one-writer.json')
  await page.getByLabel('Pipeline id').fill('one-writer')
  await page.getByRole('textbox', { name: 'Request' }).fill('Write')
  await page.getByLabel('API key').fill(FAKE_KEY)
  await page.getByRole('button', { name: 'Save key' }).click()
  await expect(page.getByTestId('model-state')).toContainText('✓')
  // The model is built a moment after the key's ✓: a click before that is refused.
  await expect(async () => {
    await page.getByRole('button', { name: 'Run', exact: true }).click()
    await expect(page.locator('.st-notice').first()).toContainText('started on v1', {
      timeout: 5_000,
    })
  }).toPass()
}

const status = (page: Page) => page.locator('.awr-presults__status')
const written = (page: Page) =>
  page.locator('details.st-cap[data-panel="Files"] [data-file="/notes/a.md"]')

test('Run again from here: with no model to run on, no file is touched', async ({ page }) => {
  await mockGemini(page, script())
  await run(page)
  await expect(status(page)).toHaveText('Finished', { timeout: 60_000 })
  await page.locator('details.st-cap[data-panel="Files"] > summary').click()
  await expect(written(page)).toBeVisible()
  const remove = page.getByRole('button', { name: 'Remove key' })
  if (!(await remove.isVisible()))
    await page.locator('details.st-model > summary', { hasText: 'Model' }).first().click()
  await remove.click()
  await expect(page.getByTestId('model-state')).toContainText('add a key')

  let asked = 0
  page.on('dialog', (d) => {
    asked++
    void d.accept()
  })
  const visit = page.locator('.st-editor .awr-pvisit[data-node="writer"]')
  await visit.locator('summary.awr-pvisit__summary').click()
  await visit.getByRole('button', { name: 'Run again from here' }).click()
  await expect(page.locator('.st-error')).toContainText('No model yet')
  await expect(written(page)).toBeVisible()
  expect(asked).toBe(0)

  // With the key back it asks, puts the workspace back and runs.
  await page.getByLabel('API key').fill(FAKE_KEY)
  await page.getByRole('button', { name: 'Save key' }).click()
  await expect(page.getByTestId('model-state')).toContainText('✓')
  const notice = page.locator('.st-notice').first()
  const first = await notice.innerText()
  // Refused, asking nothing, until the model is built.
  await expect(async () => {
    await visit.getByRole('button', { name: 'Run again from here' }).click()
    await expect.poll(() => asked, { timeout: 5_000 }).toBeGreaterThan(0)
  }).toPass()
  await expect(notice).not.toHaveText(first)
  await expect(notice).toContainText('started on v1')
  await expect(status(page)).toHaveText('Finished', { timeout: 60_000 })
  await expect(written(page)).toBeVisible()
})

test('a store that refuses a write is said, and the run goes on', async ({ page }) => {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      if (this.name === 'snapshots') throw new DOMException('no room', 'QuotaExceededError')
      return put.call(this, value, key)
    }
  })
  await mockGemini(page, script())
  await run(page)
  await expect(page.locator('.st-error')).toContainText('could not keep the run: no room')
  await expect(status(page)).toHaveText('Finished', { timeout: 60_000 })
})

test('a second tab leaves a live run alone; a reload interrupts its own', async ({
  page,
  context,
}) => {
  let slow = 8000
  await mockGemini(
    page,
    script(() => slow),
  )
  await run(page)

  const runsOf = async (tab: Page) => {
    await tab.getByRole('button', { name: /one-writer · v1/ }).click()
    await tab.getByRole('tab', { name: 'Runs' }).click()
    return tab.locator('.st-runs tbody tr')
  }
  const other = await context.newPage()
  // What the second tab writes over a run: the first tab's next write would hide it.
  await other.addInitScript(() => {
    const marked: string[] = []
    Object.assign(window, { marked })
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value: { status?: string }, key?: IDBValidKey) {
      if (this.name === 'runs' && value.status === 'interrupted') marked.push(this.name)
      return put.call(this, value, key)
    }
  })
  await other.goto('./')
  const rows = await runsOf(other)
  await expect(rows.first().locator('.st-chip')).toHaveClass(/st-chip--running/)
  expect(await other.evaluate(() => (window as unknown as { marked: string[] }).marked)).toEqual([])
  // Still going in the first tab: the second one looked while it was.
  await expect(status(page)).not.toHaveText('Finished')
  await other.close()
  await expect(status(page)).toHaveText('Finished', { timeout: 60_000 })

  // Run again, and reload in the middle of it: the lock went with the page.
  slow = 30_000
  const notice = page.locator('.st-notice').first()
  const first = await notice.innerText()
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(notice).not.toHaveText(first)
  await expect(notice).toContainText('started on v1')
  await page.reload()
  const after = await runsOf(page)
  await expect(after).toHaveCount(2)
  await expect(after.first().locator('.st-chip')).toHaveClass(/st-chip--interrupted/)
  // The model call the reload left waiting is not answered.
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})
