import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { discPng } from '../tests/helpers/files.ts'
import { expect, test } from './test.ts'
import { gatewayModels } from './gateway-models.ts'
import { startLocalLlm, type LocalLlm, type LocalLlmCall } from './local-llm.ts'
import { mockGemini, sidewaysScroll } from './providers.ts'
import { editSettings, savedSettings } from './saved.ts'

/**
 * Which of a server's models the app may use, on a REAL scripted server that lists what a gateway
 * lists: 3700 ids under 58 prefixes, most of them nothing it can serve. Nothing is picked from
 * such a list until the person chooses; then only what they chose is used and offered.
 * `MODELS_SHOTS=<dir>` writes the renders; `MODELS_TIMES=1` prints how long the screens take.
 */

const png = discPng(64)

const talk = (call: LocalLlmCall): string => {
  if (call.stage === 'planner')
    return JSON.stringify({ reply: 'One step.', plan: ['Answer'], skills: [] })
  if (call.stage === 'executor') return JSON.stringify({ reply: 'Done.', actions: [] })
  if (call.stage === 'replanner') return JSON.stringify({ decision: 'finish', reason: 'Done.' })
  if (call.stage === 'synthesizer') return 'Hello from a chosen model.'
  return 'Hello'
}

let server: LocalLlm | undefined
test.afterEach(async () => {
  await server?.close()
  server = undefined
})

const start = async (baseURL: string, models = gatewayModels()): Promise<LocalLlm> =>
  (server = await startLocalLlm({
    cors: new URL(baseURL).origin,
    models,
    script: talk,
    images: { png, form: 'b64_json' },
  }))

const connect = async (page: Page, url: string) => {
  await page.goto('./')
  await page.getByRole('button', { name: /^Your server/ }).click()
  await page.getByTestId('server-name').fill('Gateway')
  await page.getByLabel('Server address').fill(url)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
}

const card = (page: Page) => page.getByTestId('models-in-use')
const rows = (page: Page) => page.locator('.inuse__row')
const groupRow = (page: Page, group: string) => page.locator(`.inuse__row[data-group="${group}"]`)
const modelRow = (page: Page, id: string) => page.locator(`.inuse__row[data-model="${id}"]`)
const groupSwitch = (page: Page, group: string) =>
  page.getByRole('switch', { name: `Use every model of ${group}`, exact: true })
const count = (page: Page) => page.getByTestId('inuse-count')
const tier = (page: Page, name: string) => page.locator(`.tier[data-tier="${name}"] .tier__model`)
const chooseNote = (page: Page) => page.getByTestId('choose-models')
const back = (page: Page) => page.getByRole('button', { name: 'Back', exact: true }).click()
const leave = (page: Page) => page.getByRole('button', { name: 'Back to the chat' }).click()

const gear = async (page: Page, tab: 'Providers' | 'Models') => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: tab }).click()
}

const modelCalls = (s: LocalLlm) =>
  s.requests.filter((r) => r.method === 'POST' && r.path.endsWith('/chat/completions'))

test('a long list is not used until chosen; then only the chosen groups are', async ({
  page,
  baseURL,
}) => {
  const s = await start(baseURL!)
  await connect(page, s.url)

  // The models screen after connecting: nothing picked, said plainly, one button.
  await expect(card(page)).toContainText('Gateway lists 3,700 models.')
  await expect(page.locator('.tier[data-tier]')).toHaveCount(0)
  expect(await sidewaysScroll(page)).toBe(0)

  // The chat says why nothing can be sent, with the same button.
  await leave(page)
  await expect(chooseNote(page)).toContainText('Gateway lists 3,700 models.')
  // Settings: the server's row and the Models tab say it too; the chat is not offered to it.
  await gear(page, 'Providers')
  const row = page.locator('.prow[data-provider^="local:"]')
  await expect(row.getByTestId('choose-models')).toContainText('3,700 models')
  await expect(row.locator('.badge')).toHaveText('Connected')
  await expect(row.getByRole('button', { name: 'Use for the chat' })).toHaveCount(0)
  await page.getByRole('tab', { name: 'Models' }).click()
  await expect(
    page.locator('.prow[data-models^="local:"]').getByTestId('choose-models'),
  ).toBeVisible()
  expect(modelCalls(s)).toHaveLength(0)

  // The choice: the groups with their counts, only the rows on screen drawn.
  await page.getByRole('tab', { name: 'Providers' }).click()
  await row.getByRole('button', { name: 'Choose models' }).click()
  await expect(count(page)).toHaveText('In use: 0 of 3,700')
  await expect(groupRow(page, 'alibaba')).toContainText('0 of 600')
  expect(await rows(page).count()).toBeLessThan(40)
  await expect(rows(page).first()).toHaveAttribute('aria-setsize', '58')
  await groupSwitch(page, 'anthropic').check()
  await page.locator('.inuse__search').fill('openai')
  // A search heading with every model of the group in it switches the whole group.
  await groupSwitch(page, 'openai').check()
  await expect(count(page)).toHaveText('In use: 160 of 3,700')
  await back(page)
  await expect(row.getByTestId('choose-models')).toHaveCount(0)
  await expect(row.locator('.badge')).toHaveText('Answers in the chat')

  // Automatic picks only inside the two groups, on the server's Models screen.
  await row.getByRole('button', { name: 'Models' }).click()
  await expect(card(page)).toContainText('In use: 160 of 3,700')
  for (const name of ['smart', 'medium', 'cheap'])
    await expect(tier(page, name)).toContainText(/^(openai|anthropic)\//)
  // The choosers offer those alone.
  const offered = await page
    .locator('.tier[data-tier="smart"] .tier__pick option')
    .allTextContents()
  expect(offered.length).toBeGreaterThan(100)
  expect(offered.filter((o) => /alibaba|openrouter|vendor/.test(o))).toEqual([])

  await leave(page)
  await expect(chooseNote(page)).toHaveCount(0)
  await page.getByRole('textbox', { name: 'Message' }).fill('hi')
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.locator('.awr-msg--assistant .awr-msg__bubble').last()).toContainText(
    'Hello from a chosen model.',
  )
  const asked = [...new Set(modelCalls(s).map((r) => String(r.body?.model)))]
  expect(asked.length).toBeGreaterThan(0)
  for (const model of asked) expect(model).toMatch(/^(openai|anthropic)\//)

  // Kept with the server's entry, and after a reload.
  const stored = (await savedSettings(page)) as { servers: { models?: unknown }[] }
  expect(stored.servers[0].models).toEqual({
    use: 'selected',
    groups: ['anthropic', 'openai'],
    models: [],
    except: [],
  })
  await page.reload()
  await gear(page, 'Providers')
  await row.getByRole('button', { name: 'Models' }).click()
  await expect(card(page)).toContainText('In use: 160 of 3,700')
})

test('single models, a search, All and None, by keyboard, at 320 px', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  const s = await start(baseURL!)
  await connect(page, s.url)
  await card(page).getByRole('button', { name: 'Choose models' }).click()
  await expect(groupRow(page, 'alibaba')).toBeVisible()
  expect(await sidewaysScroll(page)).toBe(0)

  // A group opens to its models; one of them alone.
  const open = groupRow(page, 'amazon-bedrock').getByRole('button')
  await expect(open).toHaveAttribute('aria-expanded', 'false')
  await open.focus()
  await page.keyboard.press('Enter')
  await expect(open).toHaveAttribute('aria-expanded', 'true')
  // Tab: the group's switch, then the first model's; Space switches it.
  await page.keyboard.press('Tab')
  await expect(groupSwitch(page, 'amazon-bedrock')).toBeFocused()
  await page.keyboard.press('Tab')
  const first = page.getByRole('switch', { name: 'Use amazon-bedrock/model-0', exact: true })
  await expect(first).toBeFocused()
  await page.keyboard.press('Space')
  await expect(first).toBeChecked()
  await expect(count(page)).toHaveText('In use: 1 of 3,700')
  await expect(groupRow(page, 'amazon-bedrock')).toContainText('1 of 300')
  // Tabbing on goes past what was drawn at first: the rows come as they are reached.
  for (let i = 0; i < 60; i += 1) await page.keyboard.press('Tab')
  await expect(
    page.getByRole('switch', { name: 'Use amazon-bedrock/model-60', exact: true }),
  ).toBeFocused()
  expect(await rows(page).count()).toBeLessThan(45)

  // The end of 3700 models is reached by scrolling, with no more rows drawn than a screen's.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expect(groupRow(page, 'zz-last')).toBeVisible()
  expect(await rows(page).count()).toBeLessThan(45)
  await page.evaluate(() => window.scrollTo(0, 0))

  // A search shows the matches under their groups.
  await page.locator('.inuse__search').fill('sonnet')
  await expect(modelRow(page, 'anthropic/claude-sonnet-5-5')).toBeVisible()
  await expect(groupRow(page, 'anthropic')).toContainText('0 of 40')
  await expect(groupSwitch(page, 'anthropic')).toHaveCount(0)
  await page.getByRole('switch', { name: 'Use anthropic/claude-sonnet-5-5', exact: true }).check()
  await expect(count(page)).toHaveText('In use: 2 of 3,700')
  expect(await sidewaysScroll(page)).toBe(0)
  await page.locator('.inuse__search').fill('no such model')
  await expect(page.locator('.inuse')).toContainText('No model matches')
  await page.locator('.inuse__search').fill('')

  await page.getByRole('button', { name: 'All', exact: true }).click()
  await expect(count(page)).toHaveText('All 3,700 models are in use')
  // One off in a group that is on: the rest stay.
  await page.locator('.inuse__search').fill('claude-haiku')
  await page.getByRole('switch', { name: 'Use anthropic/claude-haiku-4-5', exact: true }).uncheck()
  await expect(count(page)).toHaveText('In use: 3,699 of 3,700')
  await page.locator('.inuse__search').fill('')
  await page.getByRole('button', { name: 'None', exact: true }).click()
  await expect(count(page)).toHaveText('In use: 0 of 3,700')

  // Nothing that can chat in use: the chat says so and offers the choice.
  await back(page)
  await expect(card(page)).toContainText('None of the models in use on Gateway can chat.')
  expect(await sidewaysScroll(page)).toBe(0)
  await leave(page)
  await expect(chooseNote(page)).toContainText('None of the models in use on Gateway can chat.')
  expect(await sidewaysScroll(page)).toBe(0)
  await chooseNote(page).getByRole('button', { name: 'Choose models' }).click()
  await expect(count(page)).toHaveText('In use: 0 of 3,700')
})

test('a server connected before keeps the role picked by hand, and asks for the rest', async ({
  page,
  baseURL,
}) => {
  const s = await start(baseURL!)
  await connect(page, s.url)
  await expect(card(page)).toContainText('3,700 models')
  // As an install from before this choice left it: a role picked by hand, nothing chosen.
  const settings = (await savedSettings(page)) as { servers: { id: string }[] }
  const provider = `local:${settings.servers[0].id}`
  await editSettings(page, {
    roleModels: { smart: { provider, id: 'together/model-7' } },
  })
  await page.reload()
  await gear(page, 'Models')
  const inUse = page.locator('.prow[data-roles]')
  for (const name of ['smart', 'medium', 'cheap'])
    await expect(inUse.locator(`[data-tier="${name}"] .picks__model`)).toHaveText(
      'together/model-7',
    )
  await expect(
    page.locator('.prow[data-models^="local:"]').getByTestId('choose-models'),
  ).toBeVisible()

  // Choosing groups keeps the model picked by hand in the choice.
  await chooseNote(page).getByRole('button', { name: 'Choose models' }).click()
  await expect(count(page)).toHaveText('In use: 1 of 3,700')
  await groupSwitch(page, 'anthropic').check()
  await expect(count(page)).toHaveText('In use: 41 of 3,700')
  await back(page)
  await expect(inUse.locator('[data-tier="smart"] .picks__model')).toHaveText('together/model-7')
  await expect(inUse.locator('[data-tier="medium"] .picks__model')).toContainText('anthropic/')
})

test('the chat stays on the server it was put on until the person moves it', async ({
  page,
  baseURL,
}) => {
  const gemini = await mockGemini(page, () => ({ text: 'Hello from Google.' }))
  const s = await start(baseURL!)
  await connect(page, s.url)
  await leave(page)
  await gear(page, 'Providers')
  await page
    .locator('.prow[data-provider="google"]')
    .getByRole('button', { name: 'Connect' })
    .click()
  await page.getByLabel('API key').fill('AIza-test-key')
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(tier(page, 'smart')).toBeVisible()
  // The server was the chat's and Auto was its own (not across providers), as "Use for the chat"
  // left it: it waits for the choice, and Google does not answer in its place.
  await editSettings(page, { autoAcross: false })
  await page.reload()
  await expect(chooseNote(page)).toContainText('Gateway lists 3,700 models.')
  await gear(page, 'Providers')
  const google = page.locator('.prow[data-provider="google"]')
  await google.getByRole('button', { name: 'Use for the chat' }).click()
  await leave(page)
  await expect(chooseNote(page)).toHaveCount(0)
  await page.getByRole('textbox', { name: 'Message' }).fill('hi')
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.locator('.awr-msg--assistant .awr-msg__bubble').last()).toContainText(
    'Hello from Google.',
  )
  expect(gemini.calls.length).toBeGreaterThan(0)
  expect(modelCalls(s)).toHaveLength(0)
})

test('a short list is used whole, as before', async ({ page, baseURL }) => {
  const s = await start(baseURL!, ['llama3.3:70b', 'qwen3:32b', 'gpt-oss:20b'])
  await connect(page, s.url)
  await expect(tier(page, 'smart')).toBeVisible()
  await expect(card(page)).toContainText('All 3 models are in use')
  await expect(chooseNote(page)).toHaveCount(0)
  await card(page).getByRole('button', { name: 'Choose models' }).click()
  // One group (ids without a prefix): open, everything on.
  await expect(rows(page)).toHaveCount(4)
  await page.getByRole('switch', { name: 'Use qwen3:32b', exact: true }).uncheck()
  await expect(count(page)).toHaveText('In use: 2 of 3')
  await back(page)
  const offered = await page
    .locator('.tier[data-tier="smart"] .tier__pick option')
    .allTextContents()
  expect(offered.join()).not.toContain('qwen3:32b')
})

/** In the page: how long from a click to the first of what it opens, painted. */
const timed = (page: Page, button: string, shows: string) =>
  page.evaluate(
    ([button, shows]) =>
      new Promise<number>((done) => {
        const target = [...document.querySelectorAll<HTMLButtonElement>(button)].at(-1)!
        const from = performance.now()
        const look = () => {
          if (!document.querySelector(shows)) return void requestAnimationFrame(look)
          requestAnimationFrame(() => setTimeout(() => done(performance.now() - from)))
        }
        target.click()
        requestAnimationFrame(look)
      }),
    [button, shows] as const,
  )

test('how long the screens take with 3700 models', async ({ page, baseURL }) => {
  test.skip(!process.env.MODELS_TIMES, 'a measure, on request')
  test.setTimeout(180_000)
  await page.setViewportSize({ width: 390, height: 844 })
  const s = await start(baseURL!)
  await connect(page, s.url)
  await expect(card(page)).toBeVisible()
  await leave(page)
  const cdp = await page.context().newCDPSession(page)
  for (const rate of [1, 4]) {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate })
    for (const use of ['none chosen', 'all in use']) {
      await gear(page, 'Providers')
      const models = '.prow[data-provider^="local:"] .prow__actions button:first-of-type'
      const screen = await timed(page, models, '[data-testid="models-in-use"]')
      const choice = await timed(page, '[data-testid="models-in-use"] button', '.inuse__row')
      let toggle = 0
      if (use === 'none chosen') {
        const from = Date.now()
        await groupSwitch(page, 'alibaba').check()
        await expect(count(page)).toHaveText('In use: 600 of 3,700')
        toggle = Date.now() - from
        await page.getByRole('button', { name: 'All', exact: true }).click()
        await expect(count(page)).toHaveText('All 3,700 models are in use')
      }
      console.log(
        `CPU/${rate}, ${use}: Models screen ${Math.round(screen)} ms, choice ${Math.round(choice)} ms` +
          (toggle ? `, a group switched ${toggle} ms` : ''),
      )
      await leave(page)
    }
    await gear(page, 'Providers')
    await page
      .locator('.prow[data-provider^="local:"]')
      .getByRole('button', { name: 'Models' })
      .click()
    await card(page).getByRole('button', { name: 'Choose models' }).click()
    await page.getByRole('button', { name: 'None', exact: true }).click()
    await leave(page)
    await editSettings(page, { servers: await withoutChoice(page) })
    await page.reload()
  }
})

/** The servers with no choice made, as connected. */
const withoutChoice = async (page: Page) => {
  const { servers } = (await savedSettings(page)) as {
    servers: { id: string; name: string }[]
  }
  return servers.map(({ id, name }) => ({ id, name }))
}

const SHOTS = process.env.MODELS_SHOTS
for (const [device, viewport] of [
  ['phone', { width: 390, height: 844 }],
  ['desktop', { width: 1280, height: 800 }],
] as const) {
  test.describe(`renders, ${device}`, () => {
    test.use({ viewport, deviceScaleFactor: 2 })
    test(`the notice, the groups, a group opened, a search (${device})`, async ({
      page,
      baseURL,
    }) => {
      test.skip(!SHOTS, 'renders, on request')
      test.setTimeout(120_000)
      mkdirSync(SHOTS!, { recursive: true })
      const shot = async (name: string) => {
        // A screen comes in with a transition: the render is of what it comes to.
        await page.waitForTimeout(700)
        await page.screenshot({ path: join(SHOTS!, `${device}-${name}.png`) })
      }
      const s = await start(baseURL!)
      await connect(page, s.url)
      await expect(card(page)).toBeVisible()
      await shot('1-models-screen')
      await leave(page)
      await expect(chooseNote(page)).toBeVisible()
      await shot('2-chat-notice')
      await gear(page, 'Providers')
      await chooseNote(page).scrollIntoViewIfNeeded()
      await shot('3-server-row')
      await chooseNote(page).getByRole('button', { name: 'Choose models' }).click()
      await expect(groupRow(page, 'alibaba')).toBeVisible()
      await groupSwitch(page, 'anthropic').check()
      await shot('4-groups')
      await groupRow(page, 'anthropic').getByRole('button').click()
      await groupRow(page, 'anthropic').evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await page
        .getByRole('switch', { name: 'Use anthropic/claude-haiku-4-5', exact: true })
        .uncheck()
      await shot('5-group-open')
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.locator('.inuse__search').fill('llama 1')
      await expect(rows(page).first()).toBeVisible()
      await shot('6-search')
      await page.locator('.inuse__search').fill('')
      await editSettings(page, { appearance: 'paper' })
      await page.reload()
      await gear(page, 'Providers')
      await page
        .locator('.prow[data-provider^="local:"]')
        .getByRole('button', { name: 'Models' })
        .click()
      await shot('7-light-models-screen')
      await card(page).getByRole('button', { name: 'Choose models' }).click()
      await expect(groupRow(page, 'alibaba')).toBeVisible()
      await shot('8-light-groups')
      expect(await sidewaysScroll(page)).toBe(0)
    })
  })
}
