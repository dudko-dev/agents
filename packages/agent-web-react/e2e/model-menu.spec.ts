import { expect, type Page } from '@playwright/test'
// Runs in the light DOM and in a shadow root (the `shadow` project): `./test.ts`.
import { test } from './test.ts'

/**
 * The model chip's menu with sections (`ComposerModelOption.section`): the demo puts each provider's
 * models under its heading. The headings name the groups, the rows keep the order given, and the
 * menu works from the keyboard - the arrows go through the sections in order, Escape closes it
 * and gives the focus back to the chip.
 */

const open = async (page: Page) => {
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
}
const chip = (page: Page) => page.locator('.awr-popwrap--model .awr-tchip--btn').first()
const focused = (page: Page) =>
  page.evaluate(() => (window.e2eDom.active() as HTMLElement | null)?.textContent ?? '')

test('sections: a heading per group, rows in their order; the arrows go through them all', async ({
  page,
}) => {
  await open(page)
  await chip(page).click()
  const menu = page.getByRole('menu')
  const google = menu.getByRole('group', { name: 'Google · Gemini' })
  const anthropic = menu.getByRole('group', { name: 'Anthropic · Claude' })
  await expect(google).toBeVisible()
  await expect(anthropic).toBeVisible()
  await expect(google.locator('.awr-menu__sectionhead')).toHaveText('Google · Gemini')
  await expect(google.getByRole('menuitemradio').first()).toHaveText(/^Gemini/)
  await expect(anthropic.getByRole('menuitemradio').first()).toHaveText(/^Claude/)

  // The checked row has the focus when the menu opens.
  const rows = menu.getByRole('menuitemradio')
  const names = await rows.allTextContents()
  const checked = await rows.evaluateAll((els) =>
    els.findIndex((el) => el.getAttribute('aria-checked') === 'true'),
  )
  expect(checked).toBeGreaterThanOrEqual(0)
  expect(await focused(page)).toBe(names[checked])
  // Down goes to the next row - across a section's edge too - and round at the end.
  await page.keyboard.press('Home')
  expect(await focused(page)).toBe(names[0])
  for (let i = 1; i < names.length; i++) {
    await page.keyboard.press('ArrowDown')
    expect(await focused(page)).toBe(names[i])
  }
  await page.keyboard.press('ArrowDown')
  expect(await focused(page)).toBe(names[0])
  await page.keyboard.press('ArrowUp')
  expect(await focused(page)).toBe(names[names.length - 1])
  await page.keyboard.press('End')
  expect(await focused(page)).toBe(names[names.length - 1])

  // Escape closes it, and the chip has the focus again; ArrowDown on the chip opens it.
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(chip(page)).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menu')).toBeVisible()
})

test('Enter on a row of another section picks it; the chip says so', async ({ page }) => {
  await open(page)
  await chip(page).click()
  const anthropic = page.getByRole('menu').getByRole('group', { name: 'Anthropic · Claude' })
  const target = anthropic.getByRole('menuitemradio').first()
  const label = (await target.textContent()) ?? ''
  // Walk down to it with the arrows, as a keyboard user would.
  const names = await page.getByRole('menu').getByRole('menuitemradio').allTextContents()
  await page.keyboard.press('Home')
  for (let i = 0; i < names.indexOf(label); i++) await page.keyboard.press('ArrowDown')
  expect(await focused(page)).toBe(label)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(chip(page).locator('.awr-tchip__label')).toHaveText(label.split(' — ')[0])
})

test('the consent menu: the same keys', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: /^Tool consent/ }).click()
  const rows = page.getByRole('menu').getByRole('menuitemradio')
  await expect(rows.first()).toBeVisible()
  const checked = rows.and(page.locator('[aria-checked="true"]'))
  await expect(checked).toBeFocused()
  await page.keyboard.press('End')
  await expect(rows.last()).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Tool consent/ })).toBeFocused()
})

// The demo's local list starts at about 4B parameters (apps/demo/src/models.ts): the smaller
// models it once offered are gone, and a browser may still hold one of them as its choice.
const MODEL_KEY = 'agent-web-demo:model'
const REMOVED = [
  'local-gemma3-1b',
  'local-llama-1b',
  'local-qwen-0_8b',
  'local-qwen-2b',
  'local-ministral-3b',
  'local-llama-3b',
  'tjs-smolvlm',
  'tjs-gemma4-e2b',
  'kimi-k2_6',
  'mistral-medium',
]

test('a stored model the list no longer has: the default model, not a blank picker', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  for (const id of REMOVED) {
    await page.goto('/')
    await page.evaluate(([key, value]) => localStorage.setItem(key, value), [MODEL_KEY, id])
    await page.reload()
    await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
    // The picker is on a model that exists - the default - and says its name.
    const select = page.locator('.settings__select').first()
    await expect(select, id).toHaveValue('google-flash')
    await expect(page.locator('.settings__summary-value'), id).toHaveText(/^Gemini 4 Hydrogen/)
    await expect(chip(page).locator('.awr-tchip__label'), id).toHaveText('Gemini 4 Hydrogen')
    // The id that names nothing is forgotten, so it cannot come back.
    expect(await page.evaluate((key) => localStorage.getItem(key), MODEL_KEY), id).toBeNull()
  }
  expect(errors).toEqual([])
})

test('the local models: about 4B and up, said in the picker; no smaller one is offered', async ({
  page,
}) => {
  await open(page)
  const select = page.locator('.settings__select').first()
  const local = select.locator('optgroup[label^="Local · WebLLM"] option')
  await expect(local).toHaveText([
    /^Phi-4 mini 3\.8B/,
    /^Qwen3\.5 4B/,
    /^Phi-3\.5 Vision 4B/,
    /^Llama 3\.1 8B/,
    /^Qwen3\.5 9B/,
  ])
  for (const id of REMOVED) await expect(select.locator(`option[value="${id}"]`)).toHaveCount(0)
  // The intro is shown with a WebLLM model, and only then.
  await expect(page.getByTestId('local-intro')).toHaveCount(0)
  await select.selectOption('local-phi4-mini')
  await expect(page.getByTestId('local-intro')).toContainText('about 4B parameters or more')
  await expect(page.getByTestId('local-intro')).toContainText('2.5 GB and up')
  // A choice that exists is kept over a reload.
  await page.reload()
  await expect(page.locator('.settings__select').first()).toHaveValue('local-phi4-mini')
  // 320 px: the picker and its texts do not push the page sideways.
  await page.setViewportSize({ width: 320, height: 720 })
  await expect(page.getByTestId('local-intro')).toBeVisible()
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0)
})
