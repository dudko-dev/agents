import { expect, test, type Page } from '@playwright/test'
import { mockGemini, plan, type GeminiCall } from '../../agent-web-react/e2e/gemini.ts'
import { startPageServer, type IPageServer } from './page-server.ts'
import type { VuePageApi } from './fixtures/vue-page.ts'

/**
 * `useAgent` in a real browser: a tiny Vue 3 app (render functions, `fixtures/vue-page.ts`) over
 * the real core and `@ai-sdk/google`, Gemini's HTTP answers scripted. A run's answer reaches the
 * page; a consent request is shown and answered (Allow runs the tool, Deny does not); unmounting
 * the app disposes the agent - its run stopped, no request after it.
 */

let site: IPageServer
test.beforeAll(async () => {
  site = await startPageServer('vue-page.ts')
})
test.afterAll(async () => {
  await site.close()
})

const call = <T>(page: Page, name: keyof VuePageApi): Promise<T> =>
  page.evaluate(
    (n) => (window as unknown as { vuePage: Record<string, () => unknown> }).vuePage[n]() as T,
    name,
  )

const open = async (page: Page): Promise<void> => {
  await page.goto(site.url)
  await expect(page.locator('#page')).toHaveText('loaded')
  await call(page, 'mount')
  await expect(page.locator('#status')).toHaveText('ready')
}

const send = async (page: Page, text: string): Promise<void> => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}

const answer = (text: string) => (c: GeminiCall) =>
  c.stage === 'planner' || c.stage === 'replanner' ? plan('Answer') : { text }

test('a run streams its answer into the page: the status, the transcript', async ({ page }) => {
  const calls = await mockGemini(page, answer('Hello from Vue.'))
  await open(page)
  await send(page, 'Say hello')
  const messages = page.locator('#messages .msg')
  await expect(messages.first()).toHaveText('Say hello')
  await expect(page.locator('.msg[data-role="assistant"]')).toHaveText('Hello from Vue.')
  await expect(page.locator('#status')).toHaveText('ready')
  expect(await call<string[]>(page, 'statuses')).toEqual([
    'idle',
    'initializing',
    'ready',
    'running',
    'ready',
  ])
  expect(calls.some((c) => c.streaming)).toBe(true)
})

test('a consent request is shown and answered: Allow runs the tool, Deny does not', async ({
  page,
}) => {
  await mockGemini(page, (c) => {
    if (c.stage === 'planner' || c.stage === 'replanner') return plan('Note it')
    if (c.stage === 'executor')
      return c.functionResponses.length === 0
        ? { call: { name: 'save_note', args: { text: 'from vue' } } }
        : { text: 'Noted.' }
    return { text: 'Done.' }
  })
  await open(page)

  await send(page, 'Note it')
  const prompt = page.locator('.approval[data-tool="save_note"]')
  await expect(prompt).toBeVisible()
  expect(await call<string[]>(page, 'notes')).toEqual([])
  await prompt.getByRole('button', { name: 'Allow' }).click()
  await expect(prompt).toHaveCount(0)
  await expect(page.locator('#status')).toHaveText('ready')
  expect(await call<string[]>(page, 'notes')).toEqual(['from vue'])

  await send(page, 'Note it again')
  await expect(prompt).toBeVisible()
  await prompt.getByRole('button', { name: 'Deny' }).click()
  await expect(prompt).toHaveCount(0)
  await expect(page.locator('#status')).toHaveText('ready')
  expect(await call<string[]>(page, 'notes')).toEqual(['from vue'])
})

test('unmounting the app disposes the agent: the run stopped, no request after it', async ({
  page,
}) => {
  let release: () => void = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  const calls = await mockGemini(page, (c) =>
    // The planner's answer waits: the app is unmounted while it waits.
    c.stage === 'planner' ? { ...plan('Answer'), waitFor: held } : { text: 'too late' },
  )
  await open(page)
  await send(page, 'a slow one')
  await expect(page.locator('#status')).toHaveText('running')
  await expect.poll(() => calls.length).toBe(1)

  await call(page, 'unmount')
  await expect(page.locator('#app')).toBeEmpty()
  release()
  await page.waitForTimeout(1_000)
  expect(calls.length, 'no request after the unmount').toBe(1)

  // Mounted again: a new agent that works.
  await call(page, 'mount')
  await expect(page.locator('#status')).toHaveText('ready')
})
