import { expect, test } from './test.ts'
import { sidewaysScroll } from './providers.ts'

/** The UI language: detected from the browser's languages, switchable, `<html lang>` with it. */

test.describe('German browser', () => {
  test.use({ locale: 'de-DE' })
  test('German UI and <html lang="de">; switching to Russian sticks across a reload', async ({
    page,
  }) => {
    await page.goto('./')
    await expect(
      page.getByRole('heading', { name: 'Ihr Assistent, direkt im Browser' }),
    ).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('de')
    await page.getByRole('combobox', { name: 'Sprache' }).selectOption('ru')
    await expect(
      page.getByRole('heading', { name: 'Ваш ассистент — прямо в браузере' }),
    ).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('ru')
    await page.reload()
    await expect(
      page.getByRole('heading', { name: 'Ваш ассистент — прямо в браузере' }),
    ).toBeVisible()
    // Back to the browser's language.
    await page.getByRole('combobox', { name: 'Язык' }).selectOption('auto')
    await expect(
      page.getByRole('heading', { name: 'Ihr Assistent, direkt im Browser' }),
    ).toBeVisible()
  })
})

test.describe('Mexican Spanish browser', () => {
  test.use({ locale: 'es-MX' })
  test('Latin American Spanish (es-419)', async ({ page }) => {
    await page.goto('./')
    await expect(page.getByText('en la configuración')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('es-419')
  })
})

for (const locale of ['de-DE', 'pl-PL', 'es-MX', 'fi-FI', 'el-GR', 'hu-HU']) {
  test.describe(`${locale} at 320 px`, () => {
    test.use({ locale, viewport: { width: 320, height: 640 } })
    test('the first screen and the key form fit without sideways scroll', async ({ page }) => {
      await page.goto('./')
      await page.locator('.provider').first().waitFor()
      expect(await sidewaysScroll(page)).toBe(0)
      await page.locator('.provider', { hasText: 'Kimi' }).click()
      await page.locator('.keyform').waitFor()
      expect(await sidewaysScroll(page)).toBe(0)
      // "Chat on this device" (the last one, no key form): its setup in the longer languages too.
      await page.goBack()
      await page.locator('.provider').last().click()
      await page.getByTestId('device-setup').waitFor()
      expect(await sidewaysScroll(page)).toBe(0)
    })
  })
}
