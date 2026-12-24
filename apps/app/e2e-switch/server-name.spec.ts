import { expect, test } from '../e2e/test.ts'
import { startLocalLlm, type LocalLlm } from '../e2e/local-llm.ts'

/**
 * On the new storage the settings have an old copy beside them, read for the look of a start's
 * first moments: nothing else of it may reach the page. A server's name is the sign - the old copy
 * of a device that began on the new storage has no server.
 */

let server: LocalLlm | undefined
test.afterEach(async () => {
  await server?.close()
  server = undefined
})

test('a server keeps its name through a change of settings and a save of its form', async ({
  page,
  baseURL,
}) => {
  server = await startLocalLlm({ cors: new URL(baseURL!).origin, models: ['llama3.1:70b'] })
  await page.goto('./')
  await page.getByRole('button', { name: /^Your server/ }).click()
  await page.getByTestId('server-name').fill('Desk')
  await page.getByLabel('Server address').fill(server.url)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByRole('button', { name: 'Start chatting' }).click()

  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'App and data' }).click()
  await page.getByRole('radio', { name: /^Glass/ }).check()
  await expect(page.locator('html')).toHaveAttribute('data-appearance', 'glass')

  await page.getByRole('tab', { name: 'Providers' }).click()
  const row = page.locator('.prow[data-provider^="local:"]')
  await expect(row.locator('.prow__name')).toHaveText('Desk')
  await row.getByTestId('server-edit').click()
  await expect(page.getByTestId('server-name')).toHaveValue('Desk')
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(row.locator('.prow__name')).toHaveText('Desk')
})
