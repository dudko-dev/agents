import type { Page } from '@playwright/test'
import { connectGoogle, mockGemini, plan, type GeminiCall, type GeminiReply } from './providers.ts'
import { expect, test } from './test.ts'

/**
 * Helpers the model starts itself (the core's `spawn_subagent`, `agent/helpers.ts`'
 * `dynamicSubagents`) in an ordinary chat with ONE provider: the scripted Gemini's executor starts
 * a helper, the helper runs its own loop on the task alone, its row shows in the answer's
 * activity (its role, its task, done), and its answer reaches the final answer. With Settings →
 * Models → "Helper agents" off, the tool is not in any request.
 */

const ASK = 'Double-check for me: at what temperature does water boil?'
const TASK = 'State the boiling point of water at sea level, in degrees Celsius.'
const ROLE = 'Fact checker'
const HELPER_ANSWER = 'Water boils at 100 °C at sea level.'

/** A call of the run the person started (it alone knows the message); else the helper's. */
const ofRun = (c: GeminiCall) => c.user.includes(ASK)

const script = (c: GeminiCall): GeminiReply => {
  if (c.stage === 'replanner') return { text: JSON.stringify({ mode: 'continue', reason: '' }) }
  if (ofRun(c)) {
    if (c.stage === 'planner') return plan('Have a helper check the fact')
    if (c.stage === 'executor') {
      // Without the tool (the switch off) the step is answered by the run itself.
      const done = c.functionResponses.some((r) => r.name === 'spawn_subagent')
      return done || !c.tools.includes('spawn_subagent')
        ? { text: 'The helper checked it.' }
        : { call: { name: 'spawn_subagent', args: { task: TASK, role: ROLE } } }
    }
    if (c.stage === 'synthesizer')
      return {
        text: c.user.includes(HELPER_ANSWER) ? `Checked: ${HELPER_ANSWER}` : 'No helper answer.',
      }
    return { text: 'Hello.' }
  }
  // The helper: it knows only its task.
  if (c.stage === 'planner') return plan('Look it up')
  return { text: HELPER_ANSWER }
}

const send = async (page: Page, text: string) => {
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}

const answer = (page: Page) => page.locator('.awr-msg--assistant').last()

const start = async (page: Page) => {
  const gemini = await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  return gemini
}

test('the model starts a helper: its row in the activity, its answer in the final answer, nothing asked', async ({
  page,
}) => {
  const { calls } = await start(page)
  await send(page, ASK)
  const run = answer(page)
  await expect(run).not.toHaveClass(/is-pending/, { timeout: 45_000 })
  await expect(run.locator('.awr-msg__bubble')).toHaveText(`Checked: ${HELPER_ANSWER}`)
  // Starting a helper is not a write: no card under "Ask before changes".
  await expect(page.locator('.awr-approval')).toHaveCount(0)

  // The run was offered the tool and called it; the helper ran on the task alone.
  const executor = calls.filter((c) => ofRun(c) && c.stage === 'executor')
  expect(executor[0].tools).toContain('spawn_subagent')
  const helper = calls.filter((c) => !ofRun(c) && c.user.includes(TASK))
  expect(helper.length).toBeGreaterThan(0)
  // A helper cannot start one of its own (maxDepth 1).
  for (const c of helper) expect(c.tools).not.toContain('spawn_subagent')
  const result = calls.flatMap((c) => c.functionResponses).find((r) => r.name === 'spawn_subagent')
  expect(JSON.stringify(result)).toContain(HELPER_ANSWER)

  // Its row: the role as its name, the task, done.
  await run.locator('.awr-activity__summary').click()
  const sub = run.locator('.awr-subagent--dynamic').first()
  await expect(sub).toBeVisible()
  await expect(sub.locator('.awr-subagent__name')).toHaveText(ROLE)
  await expect(sub.locator('.awr-subagent__task')).toContainText('boiling point of water')
  await expect(sub).toHaveClass(/awr-subagent--done/)
})

test('"Helper agents" off in Settings → Models: no spawn_subagent in any request, and it stays off', async ({
  page,
}) => {
  const { calls } = await start(page)
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Models' }).click()
  const setting = page.getByTestId('subagents-setting')
  await expect(setting).toContainText('spend this chat')
  const toggle = setting.getByRole('switch', { name: 'Helper agents' })
  await expect(toggle).toBeChecked()
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await page.getByRole('button', { name: 'Back to the chat' }).click()

  await send(page, ASK)
  const run = answer(page)
  await expect(run).not.toHaveClass(/is-pending/, { timeout: 45_000 })
  expect(calls.some((c) => c.stage === 'executor')).toBe(true)
  for (const c of calls) {
    expect(c.tools).not.toContain('spawn_subagent')
    expect(c.system).not.toContain('HELPERS:')
  }
  await expect(page.locator('.awr-subagent')).toHaveCount(0)

  // Kept across a reload.
  await page.reload()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Models' }).click()
  await expect(
    page.getByTestId('subagents-setting').getByRole('switch', { name: 'Helper agents' }),
  ).not.toBeChecked()
})
