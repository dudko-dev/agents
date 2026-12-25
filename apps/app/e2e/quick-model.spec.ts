import type { Page } from '@playwright/test'
import {
  atRest,
  chipLabel,
  connectGoogle,
  mockAnthropic,
  mockGemini,
  modelRows,
  plan,
  sidewaysScroll,
  type GeminiCall,
} from './providers.ts'
import { expect, test } from './test.ts'
import { savedSettings } from './saved.ts'

/**
 * The model switch in the composer's menu: Auto (the three tiers) or ONE model for everything -
 * asserted on the requests the real agent sends (which model each stage's call names).
 */
const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
const answer = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble').last()
const chip = (page: Page) => page.locator('.awr-popwrap--model .awr-tchip--btn')
const item = (page: Page, name: string | RegExp) => page.getByRole('menuitemradio', { name })
const start = async (page: Page) => {
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
}
const reply = (c: GeminiCall) =>
  c.stage === 'planner'
    ? plan('Answer it')
    : c.stage === 'executor'
      ? { text: 'worked' }
      : { text: `Answered: ${/GOAL: ([\w ]+)/.exec(c.user)?.[1] ?? '?'}` }
const modelsOf = (calls: GeminiCall[], from: number) => {
  const by = (stage: GeminiCall['stage']) => [
    ...new Set(
      calls
        .slice(from)
        .filter((c) => c.stage === stage)
        .map((c) => c.model),
    ),
  ]
  return { planner: by('planner'), executor: by('executor'), synthesizer: by('synthesizer') }
}

test('Auto is the three tiers; a model chosen in the menu does every stage; back to Auto; a reload keeps the choice', async ({
  page,
}) => {
  const { calls } = await mockGemini(page, reply)
  await start(page)
  // The chip says what will answer.
  await expect(chipLabel(page)).toHaveText('Google AI · Auto')
  await send(page, 'first')
  await expect(answer(page)).toHaveText('Answered: first')
  const auto = modelsOf(calls, 0)
  expect(auto.planner).toEqual(['gemini-4-carbon'])
  expect(auto.synthesizer).toEqual(['gemini-4-carbon'])
  expect(auto.executor.every((m) => m !== 'gemini-4-carbon')).toBe(true)

  await chip(page).click()
  // Auto first, checked, naming the three picks; then the picks with their roles; then the rest.
  await expect(item(page, /^Auto/)).toHaveAttribute('aria-checked', 'true')
  await expect(item(page, /^Auto/)).toContainText(
    'Gemini 4 Carbon · Gemini 4 Neon · Gemini 4 Hydrogen',
  )
  await expect(item(page, /^Gemini 4 Carbon/)).toContainText('Smart')
  await expect(item(page, /^Gemini 4 Neon/)).toContainText('Balanced')
  await expect(item(page, /^Gemini 4 Hydrogen/)).toContainText('Fast')
  // Then the newest of the rest - Gemini's listing has no dates and names its oldest first: never
  // 2.5 Flash, 2.5 Pro or a "-latest" alias before them.
  // The model rows (the thinking levels are above them, `thinking.spec.ts`).
  await expect(modelRows(page)).toHaveText([
    // A long catalogue (Google's): the search first.
    'Search all models…',
    /^Auto/,
    /^Gemini 4 Carbon/,
    /^Gemini 4 Neon/,
    /^Gemini 4 Hydrogen/,
    /^Gemini 4 Argon/,
    /^Gemini 3\.8 Flash/,
    /^Gemini 3\.7 Flash/,
    /^Gemini 3\.6 Flash/,
    /^Gemini 3\.5 Flash/,
    'All models…',
  ])
  // One provider connected: no provider rows in the menu.
  await expect(item(page, 'Google AI')).toHaveCount(0)
  await item(page, /^Gemini 4 Hydrogen/).click()
  await expect(chipLabel(page)).toHaveText('Google AI · Gemini 4 Hydrogen')

  let from = calls.length
  await send(page, 'second')
  await expect(answer(page)).toHaveText('Answered: second')
  // ONE model for the planner, every step and the answer.
  expect(modelsOf(calls, from)).toEqual({
    planner: ['gemini-4-hydrogen'],
    executor: ['gemini-4-hydrogen'],
    synthesizer: ['gemini-4-hydrogen'],
  })

  // A reload keeps the choice; Settings says the tiers are bypassed.
  await page.reload()
  await expect(chipLabel(page)).toHaveText('Google AI · Gemini 4 Hydrogen')
  await chip(page).click()
  await expect(item(page, /^Gemini 4 Hydrogen/)).toHaveAttribute('aria-checked', 'true')
  await expect(item(page, /^Auto/)).toHaveAttribute('aria-checked', 'false')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Models' }).click()
  await expect(page.locator('[data-roles] .note')).toHaveText(
    'The chat is set to Gemini 4 Hydrogen for everything. These three apply again when you choose Auto in the chat.',
  )
  await page.getByRole('button', { name: 'Back to the chat' }).click()

  // Back to Auto: the tiers again.
  await chip(page).click()
  await item(page, /^Auto/).click()
  await expect(chipLabel(page)).toHaveText('Google AI · Auto')
  from = calls.length
  await send(page, 'third')
  await expect(answer(page)).toHaveText('Answered: third')
  expect(modelsOf(calls, from).planner).toEqual(['gemini-4-carbon'])
  expect(modelsOf(calls, from).executor).not.toContain('gemini-4-carbon')
  expect((await savedSettings(page)).chatModel).toBeUndefined()

  // "All models…" opens every model: one pressed answers, no trip to Settings.
  await chip(page).click()
  await item(page, /^All models…$/).click()
  await page.getByTestId('model-picker').locator('[data-model="gemini-4-hydrogen"]').click()
  await expect(page.getByTestId('model-picker')).toHaveCount(0)
  await expect(chipLabel(page)).toHaveText('Google AI · Gemini 4 Hydrogen')
})

test('two providers: a model of either from its section; the choice is one, for every chat', async ({
  page,
}) => {
  await mockGemini(page, reply)
  await mockAnthropic(page)
  await start(page)
  await chip(page).click()
  await item(page, /^Gemini 3\.8 Flash/).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.locator('[data-provider="anthropic"]').getByRole('button', { name: 'Connect' }).click()
  await page.getByLabel('API key').fill('sk-ant-test')
  await page.getByRole('button', { name: 'Connect' }).click()
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(chipLabel(page)).toHaveText('Google AI · Gemini 3.8 Flash')
  await chip(page).click()
  // No provider rows: Auto, Auto across providers, then each provider's models in its section.
  await expect(item(page, /^Google AI/)).toHaveCount(0)
  const anthropic = page.getByRole('menu').getByRole('group', { name: 'Anthropic' })
  await anthropic.getByRole('menuitemradio', { name: /^Claude Opus 5\.5/ }).click()
  await expect(chipLabel(page)).toHaveText('Anthropic · Claude Opus 5.5')
  await expect
    .poll(async () => (await savedSettings(page)).chatModel)
    .toEqual({ provider: 'anthropic', id: 'claude-opus-5-5' })
  await chip(page).click()
  await expect(item(page, /^Claude Opus 5\.5/)).toHaveAttribute('aria-checked', 'true')
  await item(page, /^Auto across providers/).click()
  await expect(chipLabel(page)).toHaveText('Auto across providers')
  // Google's section across providers: Gemini 4 in its roles, then the newest - the owner's menu
  // showed 2.5 Flash, 2.5 Pro and "Flash Latest" there (2026-11-30).
  await chip(page).click()
  const google = page.getByRole('menu').getByRole('group', { name: 'Google AI' })
  await expect(google.getByRole('menuitemradio')).toHaveText([
    /^Gemini 4 Carbon.*Smart/,
    /^Gemini 4 Neon.*Balanced/,
    /^Gemini 4 Hydrogen.*Fast/,
    /^Gemini 4 Argon/,
  ])
  await page.keyboard.press('Escape')

  // On a phone the chip says "Auto · all" when the full name would be cut - never a few letters
  // of it, and never plain "Auto" (that is the chat provider's Auto); the full name stays the tooltip.
  const label = page.locator('.awr-popwrap--model .awr-tchip__label')
  await page.setViewportSize({ width: 320, height: 640 })
  await expect(label).toHaveText('Auto · all')
  await expect
    .poll(() => label.evaluate((el) => el.scrollWidth > el.clientWidth + 1), 'the chip is cut')
    .toBe(false)
  await expect(chip(page)).toHaveAttribute('title', /Auto across providers/)
  expect(await sidewaysScroll(page)).toBe(0)
})

test('the menu by keyboard, and on a phone: reachable, inside the screen, rows tall enough', async ({
  page,
}) => {
  await mockGemini(page, reply)
  await start(page)
  // Keyboard: the chip opens with Enter and the first checked row has the focus - the thinking
  // level's (Default), the menu's first section; the arrows move through the thinking levels,
  // the search and Auto to the models (the rows are in the tab order too); Enter chooses.
  await chip(page).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menu')).toBeVisible()
  await expect(item(page, 'Default')).toBeFocused()
  const rows = await page.getByRole('menuitemradio').allTextContents()
  const carbon = rows.findIndex((r) => r.startsWith('Gemini 4 Carbon'))
  for (let i = 0; i < carbon; i++) await page.keyboard.press('ArrowDown')
  await expect(item(page, /^Gemini 4 Carbon/)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(chipLabel(page)).toHaveText('Google AI · Gemini 4 Carbon')
  await expect(page.getByRole('menu')).toHaveCount(0)

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 640 })
    await chip(page).click()
    const menu = page.getByRole('menu')
    await expect(menu).toBeVisible()
    await atRest(page)
    const box = (await menu.boundingBox())!
    expect(box.x, `${width}px left`).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width, `${width}px right`).toBeLessThanOrEqual(width)
    expect(box.y, `${width}px top`).toBeGreaterThanOrEqual(0)
    expect(box.y + box.height, `${width}px bottom`).toBeLessThanOrEqual(640)
    for (const h of await page
      .getByRole('menuitemradio')
      .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height)))
      expect(h, `${width}px row`).toBeGreaterThanOrEqual(40)
    expect(await sidewaysScroll(page), `${width}px`).toBe(0)
    await page
      .locator('.awr-msglist, .awr-chat')
      .first()
      .click({ position: { x: 5, y: 5 } })
  }
})

test("on a phone the header keeps the app's name and the model chip says the model, not a few letters of it", async ({
  page,
}) => {
  await mockGemini(page, reply)
  await start(page)
  // A run, so the header shows the conversation's total too.
  await send(page, 'hello there')
  await expect(answer(page)).toContainText('Answered')
  const cut = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => el.scrollWidth > el.clientWidth + 1)
  for (const width of [430, 390, 375, 360, 320]) {
    await page.setViewportSize({ width, height: 640 })
    await expect(page.locator('.awr-chat__title')).toBeVisible()
    // Polled: the chip measures itself when the composer's ResizeObserver reports the new width,
    // a frame or so after the window changed - read at once, the old label at the new width.
    await expect.poll(() => cut('.awr-chat__title'), `${width}px: the name is cut`).toBe(false)
    // Auto: the chip names the provider while it fits, and says "Auto" when it does not - never
    // "G…"; the full label stays its tooltip.
    const label = page.locator('.awr-popwrap--model .awr-tchip__label')
    await expect
      .poll(() => cut('.awr-popwrap--model .awr-tchip__label'), `${width}px: the chip is cut`)
      .toBe(false)
    // While the full label fits it is shown (a wide composer); on a phone, whatever else the
    // toolbar holds, the chip is never cut - the short label takes over when the full one would be.
    if (width >= 430) await expect(label, `${width}px`).toHaveText('Google AI · Auto')
    else await expect(label, `${width}px`).toHaveText(/^(Google AI · Auto|Auto)$/)
    if (width === 320) await expect(label, `${width}px`).toHaveText('Auto')
    await expect(chip(page)).toHaveAttribute('title', /Google AI · Auto/)
    expect(await sidewaysScroll(page), `${width}px`).toBe(0)
  }
})

test('the thinking level on the chip: the composer row never scrolls sideways, on a phone either', async ({
  page,
}) => {
  await mockGemini(page, reply)
  await start(page)
  // The longest level the run's models are offered, as the chip's second line.
  await chip(page).click()
  await item(page, 'Extra high').click()
  const sub = page.locator('.awr-popwrap--model .awr-tchip__sub')
  await expect(sub).toHaveText('Extra high')
  await expect(chip(page)).toHaveAttribute('title', 'Google AI · Auto · Extra high')
  const overflows = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => el.scrollWidth > el.clientWidth + 1)
  for (const width of [1280, 430, 390, 360, 320]) {
    await page.setViewportSize({ width, height: 640 })
    await expect
      .poll(() => overflows('.awr-toolbar'), `${width}px: the composer row scrolls`)
      .toBe(false)
    await expect
      .poll(() => overflows('.awr-popwrap--model .awr-tchip__label'), `${width}px: the chip is cut`)
      .toBe(false)
    // The chip stays inside the screen.
    const box = (await chip(page).boundingBox())!
    expect(box.x, `${width}px left`).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width, `${width}px right`).toBeLessThanOrEqual(width + 1)
    expect(await sidewaysScroll(page), `${width}px`).toBe(0)
  }
})
