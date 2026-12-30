import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { startLocalLlm, type LocalLlm } from './local-llm.ts'

/**
 * The chat lists offer only the models that can run the agent (`models/fitness.ts`): a server
 * listing an embedding model, a 1B and an 8B chat model shows the 8B alone; "Show all models"
 * adds the 1B with why (never the embedding model, which is no chat model); the person may still
 * choose it, and it stays, with its reason. `MODEL_LISTS_RENDERS=<dir>` writes the renders.
 */

const renders = process.env.MODEL_LISTS_RENDERS
const render = async (page: Page, name: string) => {
  if (!renders) return
  mkdirSync(renders, { recursive: true })
  await page.screenshot({ path: join(renders, `${name}.png`) })
}
const chip = (page: Page) => page.locator('.awr-popwrap--model .awr-tchip--btn')
const row = (page: Page, name: string) =>
  page.getByRole('menuitemradio', { name: new RegExp(`^${name.replace(/[.]/g, '\\.')}`) })

let server: LocalLlm | undefined
test.afterEach(async () => {
  await server?.close()
  server = undefined
})

test('only the models that can run the agent; "Show all models" adds the small one with why', async ({
  page,
  baseURL,
}) => {
  server = await startLocalLlm({
    cors: new URL(baseURL!).origin,
    models: ['nomic-embed-text', 'gemma3:1b', 'llama3.1:8b'],
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('./')
  await page.getByRole('button', { name: /^Your server/ }).click()
  await page.getByLabel('Server address').fill(server.url)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  // Settings → models per role: the 8B alone, and the switch.
  const smart = page.locator('.tier[data-tier="smart"] .tier__pick')
  await expect(smart.locator('option')).toHaveText(['Automatic', 'llama3.1:8b'])
  await expect(page.getByTestId('show-all-models')).toContainText(
    'Models that cannot run the agent are hidden: 1.',
  )
  await page.getByTestId('show-all-models').getByRole('switch').click()
  await expect(smart.locator('option')).toHaveText([
    'Automatic',
    'gemma3:1b (too small for the agent)',
    'llama3.1:8b',
  ])
  await page.getByRole('button', { name: 'Start chatting' }).click()

  await chip(page).click()
  await expect(row(page, 'llama3.1:8b')).toHaveCount(1)
  await expect(row(page, 'gemma3:1b')).toHaveCount(0)
  await expect(row(page, 'nomic-embed-text')).toHaveCount(0)
  await render(page, 'menu-default')
  await row(page, 'Show all models').click()
  await chip(page).click()
  const small = row(page, 'gemma3:1b')
  await expect(small).toContainText('too small for the agent')
  await expect(row(page, 'nomic-embed-text')).toHaveCount(0)
  await render(page, 'menu-show-all')
  // Chosen deliberately: it answers, and stays in the menu with its reason once hidden again.
  await small.click()
  await expect(chip(page)).toContainText('gemma3:1b')
  await chip(page).click()
  await row(page, 'Hide models that cannot run the agent').click()
  await chip(page).click()
  await expect(row(page, 'gemma3:1b')).toContainText('too small for the agent')
  await render(page, 'menu-chosen-small')
})
