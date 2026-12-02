// Steering a run going on, in the editor: a message to the step at work reaches its agent, Pause
// holds the next step until Resume, and the note written at the pause goes under that step's
// request only. The flagship on the scripted Gemini (the real engine, the real provider SDK).
import { expect, test } from './test.ts'
import { mockGemini, type GeminiCall, type GeminiReply } from './gemini.ts'
import { scripted, startFlagship, who } from './site-script.ts'

const MESSAGE = 'STEER-MESSAGE keep it short'
const NOTE = 'STEER-NOTE use British spelling'

test('a message to the step at work, a pause, a note for the next step', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const run = scripted()
  let held = false
  // The idea's first call is slow: time to send a message and to pause while it works.
  const script = (c: GeminiCall): GeminiReply => {
    const reply = run.script(c)
    if (!held && who(c) === 'idea') {
      held = true
      return { ...reply, delayMs: 2500 }
    }
    return reply
  }
  await mockGemini(page, script)
  await startFlagship(page)
  await page.getByRole('button', { name: 'Run', exact: true }).click()

  const steer = page.getByRole('group', { name: 'Steer the run' })
  await expect(steer).toBeVisible()
  await steer.getByLabel('Message to the step at work').fill(MESSAGE)
  await steer.getByRole('button', { name: 'Send' }).click()
  await expect(steer.getByRole('status')).toContainText('Sent')

  await steer.getByRole('button', { name: 'Pause before the next step' }).click()
  // The focus moves to the note, not to the page.
  await expect(steer.getByLabel('Note for the steps that start next (optional)')).toBeFocused()
  await expect(steer.getByRole('status')).toContainText(/Paused before/, {
    timeout: 30_000,
  })
  // Nothing of the next step has been asked while it is held.
  expect(run.calls.some((c) => who(c) === 'elaboration')).toBe(false)
  // Send while held: nothing is at work, and the same region says so beside the pause.
  await steer.getByLabel('Message to the step at work').fill('Too late for anyone.')
  await steer.getByRole('button', { name: 'Send' }).click()
  await expect(steer.getByRole('status')).toContainText(/Paused before .*Not sent/)
  await steer.getByLabel('Note for the steps that start next (optional)').fill(NOTE)
  await steer.getByRole('button', { name: 'Resume' }).click()
  // Resumed: what Send said about the pause is gone; the region is still there, empty.
  await expect(steer.getByRole('status')).toHaveText('')

  await page
    .getByTestId('approval')
    .getByRole('button', { name: 'Approve and deploy' })
    .click({ timeout: 60_000 })
  await expect(page.locator('.awr-presults__status')).toHaveText('Finished', { timeout: 60_000 })
  await expect(steer).toHaveCount(0)

  // The message reached the idea's agent, and no other step.
  const idea = run.calls.filter((c) => who(c) === 'idea')
  expect(idea.some((c) => c.user.includes(MESSAGE))).toBe(true)
  expect(run.calls.filter((c) => who(c) !== 'idea').some((c) => c.user.includes(MESSAGE))).toBe(
    false,
  )
  // The note went under the held step's request, and only that visit's.
  const elaboration = run.calls.filter((c) => who(c) === 'elaboration')
  expect(elaboration.some((c) => c.user.includes(NOTE))).toBe(true)
  expect(run.calls.filter((c) => who(c) !== 'elaboration').some((c) => c.user.includes(NOTE))).toBe(
    false,
  )
})
