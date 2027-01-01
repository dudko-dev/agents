import type { Page } from '@playwright/test'
import { chipLabel, connectGoogle, mockGemini, plan, type GeminiCall } from './providers.ts'
import { expect, test } from './test.ts'
import { editSettings, savedSettings } from './saved.ts'

/**
 * The chat's thinking level (the model chip's first section, `settings.thinking`): asserted on
 * the requests the real agent sends to a scripted Gemini - Default (auto) asks for no thinking at
 * all, a level is every call's `thinkingConfig`, a level the run's models are not offered is
 * never sent (the chip says it is not available), and the choice outlives a reload.
 */
const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
const answer = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble').last()
const chip = (page: Page) => page.locator('.awr-popwrap--model .awr-tchip--btn')
const sub = (page: Page) => page.locator('.awr-popwrap--model .awr-tchip__sub')
const item = (page: Page, name: string | RegExp) =>
  page.getByRole('menuitemradio', { name, exact: true })
const reply = (c: GeminiCall) =>
  c.stage === 'planner'
    ? plan('Answer it')
    : c.stage === 'executor'
      ? { text: 'worked' }
      : { text: `Answered: ${/GOAL: ([\w ]+)/.exec(c.user)?.[1] ?? '?'}` }
const stored = async (page: Page) => (await savedSettings(page)).thinking
/** The thinking level of every call of the run that answered `text`, by stage. */
const run = async (page: Page, calls: GeminiCall[], text: string) => {
  const from = calls.length
  await send(page, text)
  await expect(answer(page)).toHaveText(`Answered: ${text}`)
  const these = calls.slice(from).filter((c) => c.stage !== 'other')
  expect(these.map((c) => c.stage)).toEqual(
    expect.arrayContaining(['planner', 'executor', 'synthesizer']),
  )
  return these.map((c) => c.thinking?.thinkingLevel)
}

test('Default sends no thinking; a level is every call’s; back to Default: none again; a reload keeps it', async ({
  page,
}) => {
  const { calls } = await mockGemini(page, reply)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()

  // Default: the chip's second line, and no call asks for any thinking (the app as it was).
  await expect(sub(page)).toHaveText('Default')
  const auto = await run(page, calls, 'first')
  expect(auto.every((l) => l === undefined)).toBe(true)
  expect(calls.every((c) => c.thinking === undefined)).toBe(true)

  // The levels Gemini 4's three roles are offered: up to Extra high (Neon and Hydrogen take it),
  // no Max (no Google model does).
  await chip(page).click()
  await expect(item(page, 'Default')).toHaveAttribute('aria-checked', 'true')
  for (const level of ['No thinking', 'Low', 'Medium', 'High', 'Extra high'])
    await expect(item(page, level)).toBeVisible()
  await expect(item(page, 'Max')).toHaveCount(0)
  await item(page, 'High').click()
  await expect(sub(page)).toHaveText('High')
  // What will answer is unchanged.
  await expect(chipLabel(page)).toHaveText('Google AI · Auto')
  expect(await stored(page)).toBe('high')

  // Every call of the next run - the planner, each step, the answer - asks for High.
  const high = await run(page, calls, 'second')
  expect(high.length).toBeGreaterThan(0)
  expect(high.every((l) => l === 'high')).toBe(true)

  // A reload keeps it.
  await page.reload()
  await expect(sub(page)).toHaveText('High')
  const again = await run(page, calls, 'third')
  expect(again.every((l) => l === 'high')).toBe(true)

  // Back to Default: nothing stored, nothing asked.
  await chip(page).click()
  await item(page, 'Default').click()
  await expect(sub(page)).toHaveText('Default')
  expect(await stored(page)).toBeUndefined()
  const none = await run(page, calls, 'fourth')
  expect(none.every((l) => l === undefined)).toBe(true)
})

test('a stored level these models are not offered is not sent: Default for the run, and said', async ({
  page,
}) => {
  const { calls } = await mockGemini(page, reply)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(sub(page)).toHaveText('Default')
  // Max (stored with an Anthropic model, say): no Google model takes it.
  await editSettings(page, { thinking: 'max' })
  await page.reload()
  await expect(sub(page)).toHaveText('Default (Max not available for these models)')
  await chip(page).click()
  await expect(item(page, /^Default/)).toHaveAttribute('aria-checked', 'true')
  await expect(item(page, 'Max')).toHaveCount(0)
  await page.keyboard.press('Escape')
  const levels = await run(page, calls, 'first')
  expect(levels.every((l) => l === undefined)).toBe(true)
  // The stored level stays the person's: a run on models that take it would use it.
  expect(await stored(page)).toBe('max')
})

test('a role’s level: its own stages only, under the chip, kept and clamped when the model changes', async ({
  page,
}) => {
  const { calls } = await mockGemini(page, reply)
  await page.goto('./')
  await connectGoogle(page)
  const roles = async () => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('tab', { name: 'Models' }).click()
    await page.locator('[data-roles]').getByRole('button', { name: 'Models' }).click()
  }
  const smart = page.getByRole('combobox', { name: 'Smart Thinking' })
  const balanced = page.getByRole('combobox', { name: 'Balanced Thinking' })
  /** Each stage's level of the run that answered `text`. */
  const stages = async (text: string) => {
    const from = calls.length
    await run(page, calls, text)
    return Object.fromEntries(
      calls
        .slice(from)
        .filter((c) => c.stage !== 'other')
        .map((c) => [c.stage, c.thinking?.thinkingLevel]),
    )
  }

  await page.getByRole('button', { name: 'Start chatting' }).click()
  await roles()
  // The two cards only, each by its role's name; Smart's model (Carbon) has no Extra high.
  await expect(page.getByTestId('thinking-cheap')).toHaveCount(0)
  await expect(smart.locator('option')).toHaveText(['Auto', 'Off', 'Low', 'Medium', 'High'])
  await expect(balanced.locator('option')).toHaveText([
    'Auto',
    'Off',
    'Low',
    'Medium',
    'High',
    'Extra high',
  ])
  await expect(smart).toHaveAccessibleDescription('A level picked in the chat wins.')
  const card = page.locator('.tier[data-tier="medium"]')
  const before = await card.boundingBox()
  await smart.selectOption('high')
  await balanced.selectOption('xhigh')
  // Nothing moves as a level changes.
  expect(await card.boundingBox()).toEqual(before)
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  expect(await stages('first')).toEqual({
    planner: 'high',
    executor: 'xhigh',
    synthesizer: 'high',
  })

  // The chat's own level wins over both; back to Default: the roles' again.
  await chip(page).click()
  await item(page, 'Low').click()
  expect(await stages('second')).toEqual({ planner: 'low', executor: 'low', synthesizer: 'low' })
  await chip(page).click()
  await item(page, 'Default').click()

  // Balanced on a model without Extra high: the level stays, the run takes High.
  await roles()
  await page.locator('.tier[data-tier="medium"] .tier__pick').selectOption('google|gemini-4-carbon')
  await expect(balanced).toHaveValue('xhigh')
  await expect(balanced.locator('option:checked')).toHaveText('Extra high → High')
  await balanced.scrollIntoViewIfNeeded()
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  expect((await stages('third')).executor).toBe('high')
  expect((await savedSettings(page)).roleTuning).toEqual({
    smart: { thinking: 'high' },
    medium: { thinking: 'xhigh' },
  })

  // With a message typed the chat stays as it is under the settings: a level picked there is the
  // next run's all the same.
  await page.getByRole('textbox', { name: 'Message' }).fill('kept')
  await roles()
  await smart.selectOption('low')
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveValue('kept')
  expect((await stages('kept')).planner).toBe('low')

  // Auto for both: nothing stored, nothing asked.
  await page.reload()
  await roles()
  await expect(smart).toHaveValue('low')
  await smart.selectOption('')
  await balanced.selectOption('')
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  expect((await savedSettings(page)).roleTuning).toBeUndefined()
  const none = await stages('fourth')
  expect(Object.values(none).every((l) => l === undefined)).toBe(true)
})
