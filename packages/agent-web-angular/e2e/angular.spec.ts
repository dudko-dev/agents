import { expect, test, type Page } from '@playwright/test'
import { mockGemini, plan, type GeminiCall } from '../../agent-web-react/e2e/gemini.ts'
import { startPageServer, type IPageServer } from './page-server.ts'

/**
 * `injectAgent` in a real Angular app in the browser: a standalone component compiled by JIT,
 * zone-less change detection, the package's built `dist`, the real core and `@ai-sdk/google`
 * with Gemini scripted (`page.route`, the React package's `e2e/gemini.ts`).
 */

let site: IPageServer
test.beforeAll(async () => {
  site = await startPageServer()
})
test.afterAll(async () => {
  await site.close()
})

/** A run that saves a note (asking first), then answers. */
const noting = (answer: string) => (c: GeminiCall) => {
  if (c.stage === 'planner' || c.stage === 'replanner') return plan('Note it')
  if (c.stage === 'executor') {
    return c.functionResponses.length === 0
      ? { call: { name: 'save_note', args: { text: 'from Angular' } } }
      : { text: 'Noted.' }
  }
  return { text: answer }
}

const open = async (page: Page) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.goto(site.url)
  await expect.poll(() => page.evaluate(() => window.angularReady === true)).toBe(true)
  return errors
}

test('a run reaches the template through the signals - status, consent, the answer (zone-less, JIT)', async ({
  page,
}) => {
  await mockGemini(page, noting('Saved it for you.'))
  const errors = await open(page)
  await expect(page.getByTestId('status')).toHaveText('ready')
  await expect(page.getByTestId('flags')).toHaveText('ready=true running=false')

  await page.getByTestId('box').fill('Note this')
  await page.getByTestId('send').click()
  // Consent: the request is drawn from pendingApprovals(); nothing ran yet.
  await expect(page.getByTestId('approval')).toContainText('save_note')
  await expect(page.getByTestId('status')).toHaveText('running')
  await expect(page.getByTestId('send')).toBeDisabled()
  expect(await page.evaluate(() => window.notes)).toEqual([])

  await page.getByTestId('allow').click()
  await expect(page.getByTestId('approval')).toHaveCount(0)
  await expect(page.locator('[data-role="assistant"]')).toHaveText('Saved it for you.')
  await expect(page.locator('[data-role="user"]')).toHaveText('Note this')
  await expect(page.getByTestId('status')).toHaveText('ready')
  expect(await page.evaluate(() => window.notes)).toEqual(['from Angular'])
  expect(errors).toEqual([])
})

test('guard: the component destroyed mid-run disposes the agent - the run aborted, the request never allowed, no more calls', async ({
  page,
}) => {
  const calls = await mockGemini(page, noting('never'))
  await open(page)
  await expect(page.getByTestId('status')).toHaveText('ready')
  await page.getByTestId('box').fill('Note this')
  await page.getByTestId('send').click()
  await expect(page.getByTestId('approval')).toBeVisible()

  await page.getByTestId('toggle').click()
  await expect(page.locator('agent-panel')).toHaveCount(0)
  expect(await page.evaluate(() => window.agents[0].controller?.disposed)).toBe(true)
  const callsAtDestroy = calls.length
  // Whatever the run would still have done, it does not: no note, no further model call.
  await page.waitForTimeout(500)
  expect(await page.evaluate(() => window.notes)).toEqual([])
  expect(calls.length).toBe(callsAtDestroy)
  expect(await page.evaluate(() => window.agents[0].isRunning())).toBe(true)

  // A new component gets a new, independent agent.
  await page.getByTestId('toggle').click()
  await expect(page.getByTestId('status')).toHaveText('ready')
  expect(await page.evaluate(() => window.agents.length)).toBe(2)
  expect(await page.evaluate(() => window.agents[1].controller?.disposed)).toBe(false)
  await expect(page.getByTestId('messages').locator('li')).toHaveCount(0)
})
