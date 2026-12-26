import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { startLocalLlm, type LocalLlm } from './local-llm.ts'
import { sidewaysScroll } from './providers.ts'

/**
 * The model picker over a gateway's catalogue: 3,500 models (generated: vendors as id prefixes,
 * sizes in the ids, a few embedders and 1B models). Search narrows to the right rows, the groups
 * keep their heading on top, a pin puts a model first, a choice is made by keyboard and by touch,
 * and the list is windowed - a few dozen rows in the page while it scrolls through thousands.
 * `MODEL_PICKER_RENDERS=<dir>` writes the renders (390 and 1280).
 */

const VENDORS = ['anthropic', 'google-ai-studio', 'groq', 'mistral', 'openai', 'workers-ai']
const SIZES = [7, 8, 14, 32, 70, 1]
const idOf = (i: number) =>
  `${VENDORS[i % VENDORS.length]}/model-${i}-${SIZES[Math.floor(i / VENDORS.length) % SIZES.length]}b-instruct`
const CATALOGUE = [
  ...Array.from({ length: 3480 }, (_, i) => idOf(i)),
  ...Array.from({ length: 20 }, (_, i) => `workers-ai/@cf/baai/bge-embed-${i}`),
]

const renders = process.env.MODEL_PICKER_RENDERS
const render = async (page: Page, name: string) => {
  if (!renders) return
  mkdirSync(renders, { recursive: true })
  await page.screenshot({ path: join(renders, `${name}.png`) })
}
const chip = (page: Page) => page.locator('.awr-popwrap--model .awr-tchip--btn')
const picker = (page: Page) => page.getByTestId('model-picker')
const options = (page: Page) => picker(page).getByRole('option')
const search = (page: Page) => picker(page).getByRole('combobox')

let server: LocalLlm | undefined
test.afterEach(async () => {
  await server?.close()
  server = undefined
})

const open = async (page: Page, baseURL: string, width: number) => {
  server = await startLocalLlm({ cors: new URL(baseURL).origin, models: CATALOGUE })
  await page.setViewportSize({ width, height: width < 600 ? 844 : 900 })
  await page.goto('./')
  await page.getByRole('button', { name: /^Your server/ }).click()
  await page.getByLabel('Server address').fill(server.url)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  // A list this long is not used until the person chooses of it (`models-in-use.spec.ts`).
  await page.getByRole('button', { name: 'Choose models' }).click()
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await chip(page).click()
  await page.getByRole('menuitemradio', { name: 'Search all models…' }).click()
  await expect(picker(page)).toBeVisible()
}

for (const width of [1280, 390]) {
  test(`search, groups, pins and keyboard over 3,500 models at ${width} px`, async ({
    page,
    baseURL,
  }) => {
    await open(page, baseURL!, width)
    if (width > 600) await expect(search(page)).toBeFocused()
    else await search(page).click()
    // Windowed: a few dozen rows in the page, not thousands.
    expect(await options(page).count()).toBeLessThan(60)
    await expect(picker(page).getByTestId('picker-sticky')).toHaveText(/anthropic/i)
    await render(page, `picker-groups-${width}`)
    // Scroll to the end: still a few dozen rows, and the last group's heading on top.
    await picker(page)
      .locator('.picker__list')
      .evaluate((el) => (el.scrollTop = el.scrollHeight))
    await expect(picker(page).getByTestId('picker-sticky')).toHaveText(/workers-ai/i)
    expect(await options(page).count()).toBeLessThan(60)

    // Search: separators and case do not matter; every word must match; the match is marked.
    await search(page).fill(`MODEL 1234 ${idOf(1234).split('-')[2].toUpperCase()}`)
    await expect(options(page)).toHaveCount(1)
    await expect(options(page)).toHaveAttribute('data-model', idOf(1234))
    await expect(options(page).locator('mark').first()).toBeVisible()
    await render(page, `picker-search-${width}`)
    await search(page).fill('openai model-12')
    const found = await options(page).evaluateAll((els) =>
      els.map((e) => e.getAttribute('data-model')),
    )
    expect(found.length).toBeGreaterThan(0)
    for (const id of found) expect(id).toMatch(/^openai\/model-12/)

    // A pin puts the model first, under "Pinned".
    await search(page).fill(idOf(1234).split('/')[1])
    await options(page).first().getByRole('button', { name: /^Pin / }).click()
    await search(page).fill('')
    await expect(picker(page).locator('.picker__head').first()).toHaveText(/pinned/i)
    await expect(options(page).first()).toHaveAttribute('data-model', idOf(1234))

    // Keyboard: down to the second row, Enter chooses it.
    await search(page).fill('model-2000')
    await expect(options(page)).toHaveCount(1)
    await search(page).press('ArrowDown')
    await search(page).press('Enter')
    await expect(picker(page)).toHaveCount(0)
    await expect(chip(page)).toContainText('model-2000-')
    // Escape closes without a choice.
    await chip(page).click()
    await page.getByRole('menuitemradio', { name: 'Search all models…' }).click()
    await expect(picker(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(picker(page)).toHaveCount(0)
    await expect(chip(page)).toContainText('model-2000-')
    expect(await sidewaysScroll(page)).toBe(0)
  })
}

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true })
  test('a tap chooses; the sheet fills the screen; "Show all" lists the hidden with why; no sideways scroll at 320', async ({
    page,
    baseURL,
  }) => {
    await open(page, baseURL!, 320)
    const box = await picker(page).boundingBox()
    expect(box?.height).toBeGreaterThan(800)
    const row = await options(page).first().boundingBox()
    expect(row?.height).toBeGreaterThanOrEqual(44)
    await picker(page).getByRole('button', { name: 'Show all models' }).tap()
    await search(page).fill('model-5 1b')
    await expect(options(page).first()).toContainText('too small for the agent')
    // Embedders are never a chat model, even under "Show all".
    await search(page).fill('bge-embed')
    await expect(options(page)).toHaveCount(0)
    await expect(picker(page).getByRole('status')).toContainText('No model matches')
    await search(page).fill('model-3000')
    await page.setViewportSize({ width: 390, height: 844 })
    await render(page, 'picker-show-all-390')
    await page.setViewportSize({ width: 320, height: 844 })
    expect(await sidewaysScroll(page)).toBe(0)
    await options(page).first().tap()
    await expect(picker(page)).toHaveCount(0)
    await expect(chip(page)).toContainText('model-3000')
  })
})
