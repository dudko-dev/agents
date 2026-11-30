import type { Route } from '@playwright/test'
import { connectGoogle, mockGemini, plan, type GeminiCall } from './providers.ts'
import { expect, test } from './test.ts'

/**
 * A message sent while the app's agent is still being built is not lost: the composer remembers
 * it ("Sends when the assistant is ready"), keeps the text, and sends it once the agent is ready -
 * once. The build is held by the test: the core's `sandbox` module (run_js) is a chunk of its own
 * loaded while the agent is built, and the test answers its request only when it chooses. Only the
 * model is scripted.
 */

const script = (c: GeminiCall) =>
  c.stage === 'planner'
    ? plan('Answer')
    : c.stage === 'replanner'
      ? { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
      : c.stage === 'executor'
        ? { text: 'Step done.' }
        : { text: 'The answer is four.' }

test('Enter before the agent is ready: remembered, then sent once it is ready', async ({
  page,
}) => {
  const gemini = await mockGemini(page, script)
  // Hold the first request of the core's sandbox chunk: the agent's build waits on it.
  let release: () => void = () => undefined
  const held = new Promise<void>((resolve) => (release = resolve))
  let seen = 0
  await page.route(/\/assets\/sandbox-[\w-]+\.js$/, async (route: Route) => {
    seen++
    await held
    await route.continue()
  })

  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  const box = page.getByRole('textbox', { name: 'Message' })
  await expect(box).toBeVisible()
  await expect.poll(() => seen).toBeGreaterThan(0)
  await expect(page.locator('.awr-status--ready')).toHaveCount(0)

  await box.fill('What is two plus two?')
  await box.press('Enter')
  const notice = page.locator('.awr-notice', { hasText: 'Sends when the assistant is ready' })
  await expect(notice).toBeVisible()
  await expect(box).toHaveValue('What is two plus two?')
  await page.waitForTimeout(300)
  expect(gemini.calls).toHaveLength(0)

  release()
  await expect(page.getByText('The answer is four.')).toBeVisible({ timeout: 30_000 })
  await expect(box).toHaveValue('')
  await expect(notice).toHaveCount(0)
  // One run: one plan for the one message, the user's words in it.
  const planners = gemini.calls.filter((c) => c.stage === 'planner')
  expect(planners).toHaveLength(1)
  expect(planners[0].user).toContain('What is two plus two?')
})
