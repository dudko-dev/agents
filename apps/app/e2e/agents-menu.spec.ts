import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { mockGemini, type GeminiCall, type GeminiReply, plan } from './providers.ts'
import { editSettings } from './saved.ts'

// The "Agents of this run" popover, as a Russian speaker with the Glass appearance has it: it
// stays where it opened while the chips beside its own change, keeps inside a narrow window,
// is not seen through, and says nothing in English or in Markdown's marks.
test.use({ locale: 'ru-RU' })

const open = async (page: Page, script: (c: GeminiCall) => GeminiReply) => {
  await mockGemini(page, script)
  await page.goto('./')
  await page.getByRole('button', { name: /^Google AI/ }).click()
  await page.getByLabel('API-ключ').fill('AIza-test-key')
  await page.getByRole('button', { name: 'Подключить' }).click()
  await page.getByRole('button', { name: 'Начать разговор' }).click()
  await expect(page.locator('.awr-composer2__input')).toBeVisible()
  await editSettings(page, { appearance: 'glass' })
  await page.reload()
  await expect(page.locator('.awr-composer2__input')).toBeVisible()
}

test('the agents popover: stays put, fits a phone, reads in Russian, is not seen through', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const gates: (() => void)[] = []
  const held = () => new Promise<void>((r) => gates.push(r))
  await open(page, (c) => {
    if (c.stage === 'replanner') return { text: JSON.stringify({ mode: 'continue', reason: '' }) }
    if (c.user.includes('Проверь воду')) {
      if (c.stage === 'planner') return plan('Поручить помощнику')
      if (c.stage === 'executor') {
        const spawned = c.functionResponses.some((r) => r.name === 'spawn_subagent')
        if (spawned || !c.tools.includes('spawn_subagent')) return { text: 'Готово.' }
        const args = { task: 'Найди, при какой температуре **кипит** вода.', role: '**Физик**' }
        return { call: { name: 'spawn_subagent', args } }
      }
      return { text: 'Вода кипит при 100 °C.' }
    }
    // The helper's own run.
    if (c.stage === 'planner') return plan('Свериться с `справочником`', 'Ответить')
    if (c.stage === 'executor') return { text: '**Вода** кипит при *100 °C*.', waitFor: held() }
    return { text: '**Вода** кипит при *100 °C*.' }
  })
  const box = page.locator('.awr-composer2__input')
  await box.fill('Проверь воду')
  await expect(async () => {
    if ((await box.inputValue()) !== '') await box.press('Enter')
    await expect(box).toHaveValue('', { timeout: 2_000 })
  }).toPass({ timeout: 45_000 })
  await page.locator('.awr-agents').click()
  const menu = page.locator('.awr-agentsmenu')
  const row = menu.locator('.awr-subagent').first()
  await expect(row).toContainText('шаг 1/2: Свериться с справочником', { timeout: 45_000 })
  await expect(row).toContainText('работает')
  await expect(row).toContainText('помощник')
  await expect(row.locator('.awr-subagent__name')).toHaveText('Физик')
  await expect(menu).not.toContainText(/running|helper|starting|step |tools:|\*\*/)

  // The chip before the agents' one widens (a timer gaining a digit) and the menu is placed
  // again (the transcript scrolls under the run): it has not moved.
  const before = (await menu.boundingBox())!
  await page.evaluate(() => {
    const anchor = document.querySelector('.awr-popwrap--agents') as HTMLElement
    anchor.style.marginInlineStart = '60px'
    document.querySelector('.awr-messages')!.dispatchEvent(new Event('scroll'))
  })
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))))
  expect((await menu.boundingBox())!.x).toBe(before.x)

  // A window of another width places it again - inside it.
  for (const width of [620, 390, 320]) {
    await page.setViewportSize({ width, height: 760 })
    await expect
      .poll(async () => {
        const r = (await menu.boundingBox())!
        return r.x >= 0 && r.x + r.width <= width
      }, `inside ${width} px`)
      .toBe(true)
  }
  // Nothing under it shows through.
  const fill = await menu.evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(fill).not.toMatch(/rgba\(.*,\s*0?\.\d+\)|\/\s*0?\.\d+\)/)

  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(async () => {
    gates.shift()?.()
    await expect(row).toContainText('готово', { timeout: 500 })
  }).toPass({ timeout: 45_000 })
  await expect(row.locator('.awr-subagent__activity')).toHaveText('Вода кипит при 100 °C.')
})
