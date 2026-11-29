import type { Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { connectGoogle, mockGemini, plan, sidewaysScroll } from './providers.ts'
import { expect, test } from './test.ts'

/**
 * What the app is and where its terms are: one line and two links (the site's terms of use, the
 * project's donation page) on the start screen - before any key is connected - and in Settings →
 * App and data. Each opens a tab of its own, so the app stays; each is a target of 40 px.
 */

const legal = (page: Page) => page.getByTestId('legal')

const checkLinks = async (page: Page) => {
  await expect(legal(page)).toContainText(
    'Free and non-commercial, provided as is, with no warranty.',
  )
  const terms = legal(page).getByRole('link', { name: 'Terms of use' })
  await expect(terms).toHaveAttribute('href', '/terms/')
  await expect(terms).toHaveAttribute('target', '_blank')
  const support = legal(page).getByRole('link', { name: 'Support the project' })
  await expect(support).toHaveAttribute('href', 'https://dudko.dev/donate')
  await expect(support).toHaveAttribute('target', '_blank')
  await expect(support).toHaveAttribute('rel', /noopener/)
  for (const link of [terms, support]) {
    const box = (await link.boundingBox())!
    expect(box.height).toBeGreaterThanOrEqual(40)
  }
}

const renders = async (page: Page, name: string) => {
  const dir = process.env.LEGAL_RENDERS
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: join(dir, `${name}.png`), fullPage: true })
}

test('the start screen says what the app is and links its terms and support, before any key', async ({
  page,
}) => {
  await page.goto('./')
  await checkLinks(page)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expect(legal(page)).toBeVisible()
    expect(await sidewaysScroll(page), `start ${width}`).toBe(0)
    await renders(page, `start-${width}`)
  }
})

test('Settings → App and data has the same line and links', async ({ page }) => {
  await mockGemini(page, (c) => (c.stage === 'planner' ? plan('Answer') : { text: 'Answered' }))
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'App and data' }).click()
  await checkLinks(page)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await legal(page).scrollIntoViewIfNeeded()
    expect(await sidewaysScroll(page), `settings ${width}`).toBe(0)
    await renders(page, `settings-${width}`)
  }
})
