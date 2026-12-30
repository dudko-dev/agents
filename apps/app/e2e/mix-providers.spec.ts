import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { savedSettings } from './saved.ts'
import {
  DEEPSEEK_API,
  chipLabel,
  connectGoogle,
  fixture,
  mockChatApi,
  mockGemini,
  modelRows,
  plan,
  sidewaysScroll,
  type ChatCall,
  type ChatReply,
  type GeminiCall,
  type GeminiReply,
} from './providers.ts'

/**
 * Models of two providers in one run (Google AI and DeepSeek, both scripted by `page.route`): a
 * role of either provider, "Auto across providers", a helper on the other provider's model
 * (`ask_model`), a disconnected provider's role back on Auto. The real agent, the real SDKs - and
 * every request read for the key it carried: each provider gets ITS key, and never the other's.
 */

const GOOGLE_KEY = 'AIza-test-key'
const DEEPSEEK_KEY = 'sk-deepseek-test-key'

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
const answer = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble').last()
const chip = (page: Page) => page.locator('.awr-popwrap--model .awr-tchip--btn')
const role = (page: Page, tier: string) => page.locator(`.tier[data-tier="${tier}"]`)
const isHelper = (c: ChatCall) => c.system.includes('You are a helper')

/** Google from the start screen, then DeepSeek in Settings: ends on the Models screen. */
const connectBoth = async (page: Page) => {
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.locator('[data-provider="deepseek"]').getByRole('button', { name: 'Connect' }).click()
  await page.getByLabel('API key').fill(DEEPSEEK_KEY)
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByRole('heading', { name: 'Models' })).toBeVisible()
}

/** No request of one provider carried the other's key - in its URL, a header or the body. */
const keysStayHome = (google: string[], deepseek: string[]) => {
  expect(google.length).toBeGreaterThan(0)
  expect(deepseek.length).toBeGreaterThan(0)
  for (const r of google) expect(r).not.toContain(DEEPSEEK_KEY)
  for (const r of deepseek) expect(r).not.toContain(GOOGLE_KEY)
}

const geminiScript = (c: GeminiCall): GeminiReply =>
  c.stage === 'planner'
    ? plan('Look it up')
    : c.stage === 'executor'
      ? { text: 'Paris is the capital (Gemini step).' }
      : { text: 'Paris.' }
const deepseekScript = (c: ChatCall): ChatReply =>
  c.stage === 'executor' ? { text: 'Paris is the capital (DeepSeek step).' } : { text: 'x' }

test('the planner on Google, the steps on DeepSeek: each provider gets its calls with its own key, never the other', async ({
  page,
}) => {
  const gemini = await mockGemini(page, geminiScript)
  const deepseek = await mockChatApi(
    page,
    DEEPSEEK_API,
    fixture('deepseek-models.json'),
    deepseekScript,
  )
  // One provider first: no "Auto across", no helper tool.
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(chipLabel(page)).toHaveText('Google AI · Auto')
  await send(page, 'Capital of France?')
  await expect(answer(page)).toHaveText('Paris.')
  expect(gemini.calls.flatMap((c) => c.tools)).not.toContain('ask_model')

  // A second provider: the Models screen picks each role across both, and says on which.
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.locator('[data-provider="deepseek"]').getByRole('button', { name: 'Connect' }).click()
  await page.getByLabel('API key').fill(DEEPSEEK_KEY)
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByRole('heading', { name: 'Models' })).toBeVisible()
  const across = page.getByTestId('across').getByRole('switch', { name: 'Auto across providers' })
  await expect(across).toBeChecked()
  await expect(role(page, 'smart').locator('.tier__model')).toHaveText('Gemini 4 Carbon')
  await expect(role(page, 'smart').locator('.tier__provider')).toHaveText('Google AI')
  await expect(role(page, 'cheap').locator('.tier__model')).toHaveText('DeepSeek-V4.1-Flash')
  await expect(role(page, 'cheap').locator('.tier__provider')).toHaveText('DeepSeek')
  await expect(role(page, 'cheap').locator('.tier__reason')).toContainText(
    'the best of your providers for this role',
  )
  // Balanced: DeepSeek's model, chosen from its group of the list.
  const balanced = role(page, 'medium').locator('.tier__pick')
  await expect(balanced.locator('optgroup')).toHaveCount(2)
  await balanced.selectOption('deepseek|deepseek-flash')
  await expect(role(page, 'medium').locator('.tier__provider')).toHaveText('DeepSeek')
  await expect(role(page, 'medium').locator('.tier__reason')).toContainText('your choice')
  expect(await sidewaysScroll(page)).toBe(0)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(chipLabel(page)).toHaveText('Auto across providers')

  const g0 = gemini.calls.length
  const g0raw = gemini.raw.length
  await send(page, 'Capital of France again?')
  await expect(answer(page)).toHaveText('Paris.')
  const g = gemini.calls.slice(g0)
  // The plan and the answer on Google, the step on DeepSeek.
  expect(g.filter((c) => c.stage === 'planner').map((c) => c.model)).toEqual(['gemini-4-carbon'])
  expect(g.filter((c) => c.stage === 'synthesizer').length).toBeGreaterThan(0)
  expect(g.filter((c) => c.stage === 'executor')).toEqual([])
  const steps = deepseek.calls.filter((c) => c.stage === 'executor')
  expect(steps.length).toBeGreaterThan(0)
  expect(new Set(steps.map((c) => c.model))).toEqual(new Set(['deepseek-flash']))
  // Each with its own key.
  for (const c of g) expect(c.key).toBe(GOOGLE_KEY)
  for (const c of deepseek.calls) {
    expect(c.host).toBe('api.deepseek.com')
    expect(c.authorization).toBe(`Bearer ${DEEPSEEK_KEY}`)
  }
  keysStayHome(
    gemini.raw.slice(g0raw),
    deepseek.requests.map((r) => r.raw),
  )
  // With two providers the agent may ask the other's models: the tool is offered, with profiles.
  expect(steps.flatMap((c) => c.tools)).toContain('ask_model')
})

test('the composer menu: Auto, Auto across providers, each provider in its section - by keyboard too', async ({
  page,
}) => {
  await mockGemini(page, geminiScript)
  await mockChatApi(page, DEEPSEEK_API, fixture('deepseek-models.json'), deepseekScript)
  await connectBoth(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await chip(page).click()
  const menu = page.getByRole('menu')
  // The model rows (the thinking levels above them are `thinking.spec.ts`'s).
  const rows = modelRows(page)
  // A long catalogue: the search first (`ui/ModelPicker.tsx`), then Auto.
  await expect(rows.nth(0)).toHaveText('Search all models…')
  await expect(rows.nth(1)).toHaveText(/^Auto/)
  await expect(rows.nth(1)).toContainText('Google AI:')
  await expect(rows.nth(2)).toHaveText(/^Auto across providers/)
  await expect(rows.nth(2)).toHaveAttribute('aria-checked', 'true')
  await expect(rows.nth(2)).toContainText('DeepSeek: DeepSeek-V4.1-Flash')
  // The first checked row has the focus (the thinking level's, Default); each provider's models
  // under its own heading.
  const all = menu.getByRole('menuitemradio')
  await expect(all.first()).toHaveText('Default')
  await expect(all.first()).toBeFocused()
  const google = menu.getByRole('group', { name: 'Google AI' })
  const deepseek = menu.getByRole('group', { name: 'DeepSeek' })
  await expect(google.getByRole('menuitemradio').first()).toHaveText(/^Gemini 4 Carbon/)
  await expect(deepseek.getByRole('menuitemradio', { name: /^DeepSeek-V4-Pro/ })).toBeVisible()
  // Down, through the sections, to DeepSeek's first model; Enter picks it.
  const names = await all.allTextContents()
  const target = names.findIndex((n) => n.startsWith('DeepSeek-'))
  for (let i = 0; i < target; i++) await page.keyboard.press('ArrowDown')
  await expect(all.nth(target)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(menu).toHaveCount(0)
  await expect(chipLabel(page)).toHaveText(/^DeepSeek · DeepSeek-/)
  // Plain Auto: the chat provider's own three, the switch off.
  await chip(page).click()
  await rows.nth(1).click()
  await expect(chipLabel(page)).toHaveText('Google AI · Auto')
  await expect.poll(async () => (await savedSettings(page)).autoAcross).toBe(false)
  await page.reload()
  await expect(chipLabel(page)).toHaveText('Google AI · Auto')
  // A phone: inside the screen, no sideways scroll.
  await page.setViewportSize({ width: 390, height: 740 })
  await chip(page).click()
  const box = (await page.getByRole('menu').boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(390)
  expect(await sidewaysScroll(page)).toBe(0)
})

test('a provider disconnected: its role falls back to Auto, Settings says so, and no request goes to it', async ({
  page,
}) => {
  const gemini = await mockGemini(page, geminiScript)
  const deepseek = await mockChatApi(
    page,
    DEEPSEEK_API,
    fixture('deepseek-models.json'),
    deepseekScript,
  )
  await connectBoth(page)
  await role(page, 'medium').locator('.tier__pick').selectOption('deepseek|deepseek-flash')
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  page.once('dialog', (d) => void d.accept())
  await page
    .locator('[data-provider="deepseek"]')
    .getByRole('button', { name: 'Remove the key' })
    .click()
  await expect(
    page.locator('[data-provider="deepseek"]').getByRole('button', { name: 'Connect' }),
  ).toBeVisible()
  await page.getByRole('tab', { name: 'Models' }).click()
  await expect(page.locator('[data-roles] [data-fallback="medium"]')).toHaveText(
    'Balanced: Your choice, deepseek-flash (DeepSeek), is not available now, so Auto is used for this role.',
  )
  await expect(page.locator('[data-roles] [data-tier="medium"] .picks__model')).toHaveText(
    'Gemini 4 Neon',
  )
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  await expect(chipLabel(page)).toHaveText('Google AI · Auto')
  const before = deepseek.requests.length
  const g0 = gemini.calls.length
  await send(page, 'Capital of France?')
  await expect(answer(page)).toHaveText('Paris.')
  expect(deepseek.requests.length).toBe(before)
  expect(gemini.calls.slice(g0).some((c) => c.stage === 'executor')).toBe(true)
  // One provider again: no helper tool.
  expect(gemini.calls.slice(g0).flatMap((c) => c.tools)).not.toContain('ask_model')
})

test("the agent asks DeepSeek (ask_model): the helper's calls go to DeepSeek with its key, its write asks first", async ({
  page,
}) => {
  const TASK = 'Check this sentence for errors: Paris are the capital of France.'
  const gemini = await mockGemini(page, (c) =>
    c.stage === 'planner'
      ? plan('Ask DeepSeek to check it')
      : c.stage === 'executor'
        ? c.functionResponses.length === 0
          ? { call: { name: 'ask_model', args: { task: TASK, profile: 'deepseek' } } }
          : { text: 'DeepSeek checked it.' }
        : { text: 'DeepSeek says: "Paris is the capital of France."' },
  )
  const deepseek = await mockChatApi(page, DEEPSEEK_API, fixture('deepseek-models.json'), (c) => {
    if (!isHelper(c)) return { text: 'not the helper' }
    if (c.stage === 'planner') return plan('Review it') as ChatReply
    if (c.stage === 'executor')
      return c.toolResults.length === 0
        ? { call: { name: 'fs_write', args: { path: '/review.md', content: 'is -> are' } } }
        : { text: 'Fixed: Paris is the capital of France.' }
    return { text: 'Paris is the capital of France.' }
  })
  await connectBoth(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await send(page, 'Ask DeepSeek to check: Paris are the capital of France.')
  // The helper's write goes through the run's gate: the person is asked.
  const card = page.locator('.awr-approval').filter({ hasText: 'fs_write' }).first()
  await expect(card).toBeVisible()
  await expect(card).toContainText('/review.md')
  await card.getByRole('button', { name: 'Deny' }).click()
  await expect(answer(page)).toHaveText('DeepSeek says: "Paris is the capital of France."')

  // The helper ran on DeepSeek's smart model, with DeepSeek's key; it knew only its task.
  const helper = deepseek.calls.filter(isHelper)
  expect(helper.length).toBeGreaterThan(0)
  expect(new Set(helper.map((c) => c.model))).toEqual(new Set(['deepseek-v4-pro']))
  for (const c of deepseek.calls) expect(c.authorization).toBe(`Bearer ${DEEPSEEK_KEY}`)
  expect(helper.some((c) => c.user.includes(TASK))).toBe(true)
  expect(helper.some((c) => c.user.includes('Ask DeepSeek to check'))).toBe(false)
  // The denied write was not made, and the helper was told.
  expect(helper.flatMap((c) => c.toolResults).join('\n')).toMatch(/denied|refused|not allowed/i)
  // The run's own calls stayed on Google with its key; the tool's result went back to it.
  for (const c of gemini.calls) expect(c.key).toBe(GOOGLE_KEY)
  const result = gemini.calls
    .flatMap((c) => c.functionResponses)
    .find((r) => r.name === 'ask_model')
  expect(JSON.stringify(result)).toContain('Paris is the capital of France.')
  keysStayHome(
    gemini.raw,
    deepseek.requests.map((r) => r.raw),
  )
  // The helper in the activity: its profile and the model it ran on.
  const run = page.locator('.awr-msg--assistant').last()
  await run.locator('.awr-activity__summary').click()
  const sub = run.locator('.awr-subagent').first()
  await expect(sub.locator('.awr-subagent__profile')).toHaveText('deepseek')
  await expect(sub.locator('.awr-subagent__meta')).toContainText('DeepSeek-V4-Pro · DeepSeek')
})

test("a role's provider refuses (no balance): said for that role and provider, with the way to Models", async ({
  page,
}) => {
  await mockGemini(page, geminiScript)
  await mockChatApi(page, DEEPSEEK_API, fixture('deepseek-models.json'), (c) =>
    c.stage === 'executor'
      ? {
          error: {
            status: 402,
            body: { error: { message: 'Insufficient Balance', type: 'unknown_error' } },
          },
        }
      : { text: 'x' },
  )
  await connectBoth(page)
  await role(page, 'medium').locator('.tier__pick').selectOption('deepseek|deepseek-flash')
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await send(page, 'Capital of France?')
  const notice = page.locator('.unavailable [data-provider="deepseek"]')
  await expect(notice).toHaveText(
    /DeepSeek-V4\.1-Flash · DeepSeek \((Balanced|Balanced, Fast)\): the balance of the DeepSeek account is used up\./,
  )
  // Nothing was changed for the person: the role is still DeepSeek's, and Models is one click away.
  await page
    .locator('.unavailable')
    .getByRole('button', { name: 'Choose another model' })
    .first()
    .click()
  await expect(page.getByRole('heading', { name: 'Models' })).toBeVisible()
  await expect(role(page, 'medium').locator('.tier__provider')).toHaveText('DeepSeek')
})
