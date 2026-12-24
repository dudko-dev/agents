import type { Page } from '@playwright/test'
import { expect, test } from '../e2e/test.ts'
import { mockGemini } from '../e2e/providers.ts'
import { begin, box, device, everything, saved, script, send } from './app.ts'
import { newBuild, oldBuild } from './builds.ts'

/**
 * After the move the settings are in the new store, and `localStorage` still holds the old copy of
 * them: what a start shows before it has its store is the look chosen last, not that copy's.
 */

const choose = async (page: Page, look: string) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'App and data' }).click()
  await page.getByRole('radio', { name: new RegExp(`^${look}`) }).check()
  await expect(page.locator('html')).toHaveAttribute('data-appearance', look.toLowerCase())
}

test('a look chosen after the move is the only one the next start shows', async ({ page }) => {
  await mockGemini(page, script)
  await oldBuild(page)
  await begin(page)
  await send(page, 'alpha')
  await saved(page, 'agent-app-chats', 'About alpha.')
  await choose(page, 'Paper')

  await newBuild(page)
  await page.goto('./')
  await expect(box(page)).toBeVisible()
  expect((await device(page)).note).toBe('moved')
  await choose(page, 'Glass')
  // The look changes at once, the store a moment later: not before the reload below.
  // The store's record holds the settings as a JSON string of their own.
  await expect.poll(() => everything(page, 'agent-app-store')).toMatch(/appearance\W+glass/)

  // Every look the next start takes, from its first script on.
  await page.addInitScript(() => {
    const looks: (string | null)[] = []
    ;(window as unknown as { looks: typeof looks }).looks = looks
    new MutationObserver(() => {
      looks.push(document.documentElement.getAttribute('data-appearance'))
    }).observe(document, { subtree: true, attributeFilter: ['data-appearance'] })
  })
  await page.goto('./')
  await expect(box(page)).toBeVisible()
  const looks = await page.evaluate(() => (window as unknown as { looks: string[] }).looks)
  expect([...new Set(looks)]).toEqual(['glass'])
})
