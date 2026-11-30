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
