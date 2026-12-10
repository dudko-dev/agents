import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { startLocalLlm, type LocalLlm } from './local-llm.ts'
import { sidewaysScroll } from './providers.ts'

/**
 * Fine settings (`agent/tuning.ts`): a model's window, thinking and output cap, and the agent's
 * compaction threshold - each carried by the requests the scripted server receives (`max_tokens`,
 * `reasoning_effort`), compaction at the new threshold, then "Reset to Auto" and the requests as
 * before. Against the person's own server (`e2e/local-llm.ts`, a real HTTP server on loopback).
 * `FINE_RENDERS=<dir>` writes the renders (390 and 1280 px, Auto and with overrides).
 */

const MODEL = 'qwen3-8b'
const LONG = 'This is a long essay about rivers. '.repeat(4000)

const renders = process.env.FINE_RENDERS
const render = async (page: Page, name: string) => {
  if (!renders) return
  mkdirSync(renders, { recursive: true })
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 1400 })
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.screenshot({ path: join(renders, `${name}-${width}.png`), fullPage: true })
  }
  await page.setViewportSize({ width: 390, height: 844 })
}

let server: LocalLlm | undefined
test.afterEach(async () => {
  await server?.close()
  server = undefined
})

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}

/** What the server was asked, per stage: the body's `max_tokens` and `reasoning_effort`. */
const asked = (s: LocalLlm, stage: 'PLANNER' | 'SYNTHESIZER') =>
  s.requests
    .filter((r) => r.path.endsWith('/chat/completions') && r.body)
    .filter((r) => {
      const system = ((r.body!.messages as { role: string; content: unknown }[]) ?? [])
        .filter((m) => m.role === 'system')
        .map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
        .join('\n')
      return system.includes(stage) && !system.includes('REPLANNER')
    })
    .map((r) => ({
      max: r.body!.max_tokens ?? r.body!.max_completion_tokens,
      effort: r.body!.reasoning_effort,
    }))

const openSettings = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'Models' }).click()
}

test("a model's fine settings and the agent's: in the requests, compaction at the threshold, Reset to Auto", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(180_000)
  let essays = 0
  server = await startLocalLlm({
    cors: new URL(baseURL!).origin,
    models: [MODEL],
    // The core's prompted JSON: a plan of no steps, then the answer (long the first time).
    script: (call) =>
      call.stage === 'planner'
        ? JSON.stringify({ reply: 'Answering.', plan: [], skills: [] })
        : call.stage === 'synthesizer'
          ? call.user.includes('Essay') && essays++ === 0
            ? LONG
            : 'Pong.'
          : 'Summary: the person asked for an essay about rivers and got it.',
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('./')
  await page.getByRole('button', { name: /^Your server/ }).click()
  await page.getByLabel('Server address').fill(server.url)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByRole('button', { name: 'Start chatting' }).click()

  // Auto: what the app does today - the planner's share of the assumed 4,096 window, no thinking.
  await send(page, 'Ping')
  await expect(page.locator('.awr-msg--assistant').last()).toContainText('Pong.')
  expect(asked(server, 'PLANNER').at(-1)).toEqual({ max: 256, effort: undefined })
  await expect(page.getByTestId('run-window').last()).toHaveText('window ~4.1K')

  // The model's fine settings, from its role's card.
  await openSettings(page)
  await page.locator('[data-roles]').getByRole('button', { name: 'Models' }).click()
  await page.getByTestId('tune-smart').click()
  await expect(page.getByTestId('tune-window')).toContainText(
    'Auto: ~4.1K (assumed: the server names none)',
  )
  await render(page, 'model-auto')
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await sidewaysScroll(page), `${width}px`).toBe(0)
  }
  // Refused in words; then the window, thinking and the cap.
  const field = (id: string) => page.getByTestId(id)
  await field('tune-window').getByRole('textbox').fill('1000')
  await field('tune-window').getByRole('button', { name: 'Save' }).click()
  await expect(field('tune-window').getByRole('alert')).toHaveText(
    'Use a number from 2,048 to 10,000,000.',
  )
  await field('tune-window').getByRole('textbox').fill('100000')
  await field('tune-window').getByRole('button', { name: 'Save' }).click()
  // A server of the person's own says nothing of Extra high or Max: neither is offered.
  const levels = await field('tune-thinking').locator('option').allTextContents()
  expect(levels).toContain('High')
  expect(levels).not.toContain('Extra high')
  expect(levels).not.toContain('Max')
  await field('tune-thinking').getByRole('combobox').selectOption('high')
  // A cap above the window is clamped, and said.
  await field('tune-cap').getByRole('textbox').fill('200000')
  await field('tune-cap').getByRole('button', { name: 'Save' }).click()
  await expect(field('tune-cap')).toContainText('Above the window (~100K): ~100K is used.')
  await field('tune-cap').getByRole('textbox').fill('1500')
  await field('tune-cap').getByRole('button', { name: 'Save' }).click()
  await expect(field('tune-cap')).toContainText('Reset to Auto')
  await render(page, 'model-tuned')
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await sidewaysScroll(page), `${width}px`).toBe(0)
  }
  await page.getByRole('button', { name: 'Back to the chat' }).click()

  // The requests carry them: the cap on every stage of the model, the thinking level.
  await send(page, 'Essay, please')
  await expect(page.locator('.awr-msg--assistant').last()).toContainText(
    'long essay about rivers',
    {
      timeout: 60_000,
    },
  )
  expect(asked(server, 'PLANNER').at(-1)).toEqual({ max: 1500, effort: 'high' })
  expect(asked(server, 'SYNTHESIZER').at(-1)).toEqual({ max: 1500, effort: 'high' })
  await expect(page.getByTestId('run-window').last()).toHaveText('window ~100K')
  let shown = await page.getByTestId('run-window').count()
  const summaries = () => server!.calls.filter((c) => c.stage === 'other').length
  // Two more turns at Auto (85%): the essay leaves the last four messages kept as they are, and
  // ~60k of it plus the instructions is still under 85% of 100k - nothing is summarised.
  for (const _ of [1, 2]) {
    await send(page, 'Ping')
    await expect(page.getByTestId('run-window')).toHaveCount(++shown)
  }
  expect(summaries()).toBe(0)

  // The agent's Advanced: compaction at 50% of the window. ~60k of essay is under 85% of 100k,
  // over 50%.
  await openSettings(page)
  await page.getByTestId('agent-advanced').locator('summary').click()
  await render(page, 'advanced-auto')
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await sidewaysScroll(page), `${width}px`).toBe(0)
  }
  await expect(field('adv-threshold')).toContainText('Auto: 85%')
  await field('adv-threshold').getByRole('textbox').fill('99')
  await field('adv-threshold').getByRole('button', { name: 'Save' }).click()
  await expect(field('adv-threshold').getByRole('alert')).toHaveText('Use a number from 50 to 95.')
  await field('adv-threshold').getByRole('textbox').fill('50')
  await field('adv-threshold').getByRole('button', { name: 'Save' }).click()
  await field('adv-maxPlanSteps').getByRole('textbox').fill('5')
  await field('adv-maxPlanSteps').getByRole('button', { name: 'Save' }).click()
  await render(page, 'advanced-tuned')
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  await send(page, 'Ping')
  await expect(page.locator('.awr-msg--assistant').last()).toContainText('Pong.', {
    timeout: 60_000,
  })
  expect(summaries()).toBeGreaterThan(0)
  await expect(page.getByTestId('run-window').last()).toHaveText('window ~100K · compacted')

  // Reset to Auto, both: the requests as at the start.
  await openSettings(page)
  await page
    .getByTestId('agent-advanced')
    .getByRole('button', { name: 'Reset all to Auto' })
    .click()
  await page.locator('[data-roles]').getByRole('button', { name: 'Models' }).click()
  await page.getByTestId('tune-smart').click()
  await page.getByRole('button', { name: 'Reset all to Auto' }).click()
  await expect(field('tune-cap')).not.toContainText('Reset to Auto')
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  await send(page, 'Ping')
  await expect(page.locator('.awr-msg--assistant').last()).toContainText('Pong.')
  expect(asked(server, 'PLANNER').at(-1)).toEqual({ max: 256, effort: undefined })
})
