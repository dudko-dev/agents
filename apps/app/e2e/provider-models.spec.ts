import type { Browser, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import {
  connectGoogle,
  mockAnthropic,
  mockGemini,
  plan,
  sidewaysScroll,
  type GeminiCall,
  type GeminiReply,
} from './providers.ts'

/**
 * A provider's own models (its card's Models in Settings), with Google AI and Anthropic connected
 * (both answered by `page.route`): what THAT provider gives each role and a list of its models
 * only; a role that runs on the other provider's model says which, and its list shows none of
 * this provider's as in use; a model picked there takes the role - in the In use card and in the
 * chat's next run, whose calls go to that provider with its own key. The In use card's Models is
 * still the roles across providers. Back and Close from both (as `settings-close.spec.ts`), and
 * phones. `PROVIDER_MODELS_RENDERS=<dir>` writes the renders (desktop 1280, phone 390, dark, at
 * twice the pixels).
 */

const GOOGLE_KEY = 'AIza-test-key'
const ANTHROPIC_KEY = 'sk-ant-test-key'

const title = (page: Page) => page.locator('.screenhead__title')
const back = (page: Page) => page.getByRole('button', { name: 'Back', exact: true })
const close = (page: Page) => page.getByRole('button', { name: 'Back to the chat' })
const composer = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const role = (page: Page, tier: string) => page.locator(`.tier[data-tier="${tier}"]`)
const list = (page: Page, tier: string) => role(page, tier).getByRole('combobox')
/** What a role's list shows as selected (its text: what a person sees in the closed list). */
const shown = (page: Page, tier: string) => list(page, tier).locator('option:checked')
const inUse = (page: Page) => page.locator('[data-roles]')
const toRoles = (page: Page) => page.getByRole('button', { name: 'Roles across all providers' })
const answer = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble').last()

const geminiScript = (c: GeminiCall): GeminiReply =>
  c.stage === 'planner'
    ? plan('Look it up')
    : c.stage === 'executor'
      ? { text: 'Paris is the capital of France.' }
      : { text: 'Paris.' }

const openSettings = async (page: Page, tab: string) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(title(page)).toHaveText('Settings')
  await page.getByRole('tab', { name: tab }).click()
}

/**
 * Google from the start screen, then Anthropic in Settings; on the roles screen a key's
 * connection lands on, Smart and Balanced are chosen on Anthropic's models (Fast stays Auto
 * across providers: Google's Flash-Lite). Ends on Settings → Models.
 */
const setUp = async (page: Page) => {
  const gemini = await mockGemini(page, geminiScript)
  const anthropic = await mockAnthropic(page)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.locator('[data-provider="anthropic"]').getByRole('button', { name: 'Connect' }).click()
  await page.getByLabel('API key').fill(ANTHROPIC_KEY)
  await page.getByRole('button', { name: 'Connect' }).click()
  // A key connected: the roles across providers, where "Auto across providers" now is.
  await expect(title(page)).toHaveText('Models')
  await expect(page.getByRole('switch', { name: 'Auto across providers' })).toBeChecked()
  await list(page, 'smart').selectOption('anthropic|claude-opus-5-5')
  await list(page, 'medium').selectOption('anthropic|claude-sonnet-5-5')
  await expect(role(page, 'medium').locator('.tier__provider')).toHaveText('Anthropic')
  await back(page).click()
  await expect(title(page)).toHaveText('Settings')
  await page.getByRole('tab', { name: 'Models' }).click()
  return { gemini, anthropic }
}

test("a provider's Models: its own picks and only its models; a role on the other provider is said; a model picked there is in use - the In use card, the next run", async ({
  page,
}) => {
  const { gemini, anthropic } = await setUp(page)
  // The In use card: the roles across providers, as the owner saw them.
  const picksOf = (tier: string) => inUse(page).locator(`[data-tier="${tier}"]`)
  await expect(picksOf('smart')).toContainText('Claude Opus 5.5')
  await expect(picksOf('smart').locator('.tier__provider')).toHaveText('Anthropic')
  await expect(picksOf('medium')).toContainText('Claude Sonnet 5.5')
  await expect(picksOf('cheap')).toContainText('Gemini 3.5 Flash Lite')
  await expect(picksOf('cheap').locator('.tier__provider')).toHaveText('Google AI')

  await page.locator('[data-models="google"]').getByRole('button', { name: 'Models' }).click()
  await expect(title(page)).toHaveText('Google AI models')
  // Google's own three - what it gives each role - not the roles across providers.
  await expect(role(page, 'smart').locator('.tier__model')).toHaveText('Gemini 3.1 Pro Preview')
  await expect(role(page, 'medium').locator('.tier__model')).toHaveText('Gemini 3.8 Flash')
  await expect(role(page, 'cheap').locator('.tier__model')).toHaveText('Gemini 3.5 Flash Lite')
  await expect(page.locator('.tier__provider')).toHaveCount(0)
  // Smart and Balanced run on Anthropic: said, and nothing of Google's list is shown in use.
  await expect(role(page, 'smart').locator('.tier__elsewhere')).toContainText(
    'In use: Claude Opus 5.5 · Anthropic',
  )
  await expect(role(page, 'smart').locator('.tier__elsewhere')).toContainText('your choice')
  await expect(role(page, 'medium').locator('.tier__elsewhere')).toContainText(
    'In use: Claude Sonnet 5.5 · Anthropic',
  )
  for (const tier of ['smart', 'medium']) {
    await expect(role(page, tier).locator('.tier__here')).toHaveCount(0)
    await expect(shown(page, tier)).toHaveText('Choose a model…')
    await expect(shown(page, tier)).toBeDisabled()
  }
  // Fast runs on Google's own pick (Auto across providers): in use here, Automatic.
  await expect(role(page, 'cheap').locator('.tier__here')).toHaveText('In use')
  await expect(role(page, 'cheap').locator('.tier__elsewhere')).toHaveCount(0)
  await expect(shown(page, 'cheap')).toHaveText('Automatic')
  // Only Google's models are offered, in one list (no group per provider); its listing only.
  const values = await list(page, 'smart')
    .locator('option')
    .evaluateAll((options) => options.map((o) => (o as HTMLOptionElement).value))
  const google = values.filter((v) => v.startsWith('google|'))
  expect(google.length).toBeGreaterThan(3)
  expect(values.filter((v) => v.includes('|') && !v.startsWith('google|'))).toEqual([])
  expect(values.some((v) => v.includes('claude'))).toBe(false)
  await expect(list(page, 'smart').locator('optgroup')).toHaveCount(0)
  await expect(page.locator('[data-listing]')).toHaveCount(1)
  await expect(page.locator('[data-listing="google"]')).toContainText(
    `${google.length} suitable models`,
  )
  // "Auto across providers" is global: not here - the roles screen is one click away.
  await expect(page.getByRole('switch')).toHaveCount(0)
  await expect(toRoles(page)).toBeVisible()

  // A Google model for Smart: the role's model now (not Google's own pick: the person's).
  await list(page, 'smart').selectOption('google|gemini-2.5-pro')
  await expect(role(page, 'smart').locator('.tier__model')).toHaveText('Gemini 2.5 Pro')
  await expect(role(page, 'smart').locator('.tier__reason')).toContainText('your choice')
  await expect(role(page, 'smart').locator('.tier__here')).toHaveText('In use')
  await expect(role(page, 'smart').locator('.tier__elsewhere')).toHaveCount(0)
  await expect(shown(page, 'smart')).toHaveText('Gemini 2.5 Pro · gemini-2.5-pro')
  // Automatic for Balanced clears its choice: Auto across providers gives it Google's Flash.
  await list(page, 'medium').selectOption('')
  await expect(role(page, 'medium').locator('.tier__here')).toHaveText('In use')
  await expect(role(page, 'medium').locator('.tier__model')).toHaveText('Gemini 3.8 Flash')
  await expect(role(page, 'medium').locator('.tier__reason')).toContainText(
    'the best of your providers for this role',
  )
  await expect(shown(page, 'medium')).toHaveText('Automatic')
  // The same setting the roles screen writes: a role's model with its provider.
  expect(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('agent-app:settings')!).roleModels as unknown,
    ),
  ).toEqual({ smart: { provider: 'google', id: 'gemini-2.5-pro' } })
  expect(await sidewaysScroll(page)).toBe(0)

  // Back in Settings: the In use card has it.
  await back(page).click()
  await expect(page.getByRole('tab', { name: 'Models' })).toHaveAttribute('aria-selected', 'true')
  await expect(picksOf('smart')).toContainText('Gemini 2.5 Pro')
  await expect(picksOf('smart').locator('.tier__provider')).toHaveText('Google AI')
  await expect(picksOf('medium')).toContainText('Gemini 3.8 Flash')
  // The In use card's Models: still the roles across providers, every provider's group.
  await inUse(page).getByRole('button', { name: 'Models' }).click()
  await expect(title(page)).toHaveText('Models')
  await expect(page.getByRole('switch', { name: 'Auto across providers' })).toBeChecked()
  await expect(list(page, 'smart').locator('optgroup')).toHaveCount(2)
  await expect(list(page, 'smart')).toHaveValue('google|gemini-2.5-pro')
  await expect(role(page, 'smart').locator('.tier__provider')).toHaveText('Google AI')
  await expect(toRoles(page)).toHaveCount(0)

  // The chat's next run: the plan on the chosen Google model, every call to Google with ITS key.
  await close(page).click()
  await expect(composer(page)).toBeFocused()
  const g0 = gemini.calls.length
  const a0 = anthropic.requests.length
  await composer(page).fill('Capital of France?')
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(answer(page)).toHaveText('Paris.')
  const run = gemini.calls.slice(g0)
  expect(run.filter((c) => c.stage === 'planner').map((c) => c.model)).toEqual(['gemini-2.5-pro'])
  expect(run.filter((c) => c.stage === 'executor').length).toBeGreaterThan(0)
  for (const c of run) expect(c.key).toBe(GOOGLE_KEY)
  // Nothing of the run went to Anthropic; no request of either carried the other's key.
  expect(anthropic.requests.slice(a0)).toEqual([])
  expect(anthropic.requests.length).toBeGreaterThan(0)
  for (const r of anthropic.requests) {
    expect(r.path).toBe('/v1/models')
    expect(r.key).toBe(ANTHROPIC_KEY)
    expect(r.raw).not.toContain(GOOGLE_KEY)
  }
  for (const r of gemini.raw) expect(r).not.toContain(ANTHROPIC_KEY)
})

test("Anthropic's Models from its row in Providers: its own models; Fast, on Google's, says so", async ({
  page,
}) => {
  await setUp(page)
  await page.getByRole('tab', { name: 'Providers' }).click()
  await page.locator('[data-provider="anthropic"]').getByRole('button', { name: 'Models' }).click()
  await expect(title(page)).toHaveText('Anthropic models')
  // The two roles chosen on Anthropic are in use here, selected.
  await expect(role(page, 'smart').locator('.tier__model')).toHaveText('Claude Opus 5.5')
  await expect(role(page, 'smart').locator('.tier__here')).toHaveText('In use')
  await expect(shown(page, 'smart')).toHaveText('Claude Opus 5.5 · claude-opus-5-5')
  await expect(shown(page, 'medium')).toHaveText('Claude Sonnet 5.5 · claude-sonnet-5-5')
  // Fast: what Anthropic would give it, and the Google model it runs on.
  await expect(role(page, 'cheap').locator('.tier__model')).toHaveText('Claude Haiku 4.5')
  await expect(role(page, 'cheap').locator('.tier__elsewhere')).toContainText(
    'In use: Gemini 3.5 Flash Lite · Google AI',
  )
  await expect(role(page, 'cheap').locator('.tier__elsewhere')).toContainText(
    'the best of your providers for this role',
  )
  await expect(shown(page, 'cheap')).toHaveText('Choose a model…')
  const values = await list(page, 'cheap')
    .locator('option')
    .evaluateAll((options) => options.map((o) => (o as HTMLOptionElement).value))
  expect(values.filter((v) => v.includes('|')).every((v) => v.startsWith('anthropic|'))).toBe(true)
  await expect(page.locator('[data-listing="anthropic"]')).toBeVisible()
  await expect(page.locator('[data-listing="google"]')).toHaveCount(0)
})

test("Back and Close from a provider's models and from the roles it links to; Esc; phones at 390 and 320", async ({
  page,
}) => {
  await setUp(page)
  const google = page.locator('[data-models="google"]').getByRole('button', { name: 'Models' })
  await google.click()
  await expect(title(page)).toHaveText('Google AI models')
  // Back: one level up, to Settings on the tab it was opened from; the browser's Back too.
  await back(page).click()
  await expect(title(page)).toHaveText('Settings')
  await expect(page.getByRole('tab', { name: 'Models' })).toHaveAttribute('aria-selected', 'true')
  await google.click()
  await page.goBack()
  await expect(title(page)).toHaveText('Settings')
  await page.goForward()
  await expect(title(page)).toHaveText('Google AI models')
  // The roles screen is one level deeper: Back returns to the provider's models.
  await toRoles(page).click()
  await expect(title(page)).toHaveText('Models')
  await expect(page.getByRole('switch', { name: 'Auto across providers' })).toBeVisible()
  await back(page).click()
  await expect(title(page)).toHaveText('Google AI models')
  // Close: the chat, from any depth - and Forward is still the way in.
  await toRoles(page).click()
  await expect(title(page)).toHaveText('Models')
  await close(page).click()
  await expect(composer(page)).toBeFocused()
  await page.goForward()
  await expect(title(page)).toHaveText('Settings')
  await page.goForward()
  await expect(title(page)).toHaveText('Google AI models')
  // Close and Esc from the provider's models itself.
  await close(page).click()
  await expect(composer(page)).toBeFocused()
  await openSettings(page, 'Models')
  await google.click()
  await expect(title(page)).toHaveText('Google AI models')
  await page.keyboard.press('Escape')
  await expect(composer(page)).toBeFocused()
  // "Start chatting" leaves every level too.
  await openSettings(page, 'Models')
  await google.click()
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(composer(page)).toBeFocused()

  // Phones: the header stays, no sideways scroll, every control at least 40 px tall.
  await openSettings(page, 'Models')
  await google.click()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 700 })
    for (const screen of ['Google AI models', 'Models']) {
      if (screen === 'Models') await toRoles(page).click()
      await expect(title(page)).toHaveText(screen)
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      expect(await sidewaysScroll(page), `${screen} at ${width}`).toBe(0)
      await expect(close(page)).toBeInViewport({ ratio: 1 })
      const controls = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('button, select, [role="switch"]')]
          .filter((el) => el.offsetParent !== null)
          .map((el) => {
            const r = el.getBoundingClientRect()
            return {
              what: el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 30) ?? '',
              height: Math.round(r.height),
              right: Math.round(r.right),
            }
          }),
      )
      expect(controls.length).toBeGreaterThan(5)
      for (const c of controls) {
        expect(c.height, `${screen} at ${width}: ${c.what}`).toBeGreaterThanOrEqual(40)
        expect(c.right, `${screen} at ${width}: ${c.what}`).toBeLessThanOrEqual(width)
      }
      if (screen === 'Models') await back(page).click()
    }
  }
})

test("one provider: its card's Models is the roles screen - no extra step", async ({ page }) => {
  await mockGemini(page, geminiScript)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await openSettings(page, 'Models')
  await page.locator('[data-models="google"]').getByRole('button', { name: 'Models' }).click()
  await expect(title(page)).toHaveText('Models')
  await expect(toRoles(page)).toHaveCount(0)
  await expect(role(page, 'smart').locator('.tier__model')).toHaveText('Gemini 3.1 Pro Preview')
  await expect(list(page, 'smart')).toHaveValue('')
  await back(page).click()
  await page.getByRole('tab', { name: 'Providers' }).click()
  await page.locator('[data-provider="google"]').getByRole('button', { name: 'Models' }).click()
  await expect(title(page)).toHaveText('Models')
  await expect(toRoles(page)).toHaveCount(0)
})

/** Where the renders go when asked for (`PROVIDER_MODELS_RENDERS=<dir>`): dark, twice the pixels. */
const RENDERS = process.env.PROVIDER_MODELS_RENDERS
const SIZES = [
  { name: 'desktop', width: 1280, height: 900 },
  { name: 'phone-390', width: 390, height: 844 },
]

const contextAt = (browser: Browser, baseURL: string | undefined, size: (typeof SIZES)[number]) =>
  browser.newContext({
    baseURL,
    viewport: { width: size.width, height: size.height },
    deviceScaleFactor: 2,
    colorScheme: 'dark',
    serviceWorkers: 'block',
    locale: 'en-US',
  })

for (const size of SIZES) {
  test(`at ${size.width} px, dark: Google's models with roles on Anthropic, and the roles - no sideways scroll`, async ({
    browser,
    baseURL,
  }) => {
    const context = await contextAt(browser, baseURL, size)
    const page = await context.newPage()
    try {
      await setUp(page)
      await page.locator('[data-models="google"]').getByRole('button', { name: 'Models' }).click()
      await expect(title(page)).toHaveText('Google AI models')
      await expect(role(page, 'smart').locator('.tier__elsewhere')).toBeVisible()
      expect(await sidewaysScroll(page)).toBe(0)
      if (RENDERS)
        await page.screenshot({ path: `${RENDERS}/google-models-${size.name}.png`, fullPage: true })
      await toRoles(page).click()
      await expect(title(page)).toHaveText('Models')
      await expect(role(page, 'smart').locator('.tier__provider')).toHaveText('Anthropic')
      expect(await sidewaysScroll(page)).toBe(0)
      if (RENDERS)
        await page.screenshot({ path: `${RENDERS}/roles-${size.name}.png`, fullPage: true })
    } finally {
      await context.close()
    }
  })
}
