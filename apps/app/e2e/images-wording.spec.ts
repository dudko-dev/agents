import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { connectGoogle, mockGemini, sidewaysScroll } from './providers.ts'
import { startLocalLlm, type LocalLlm } from './local-llm.ts'
import { expect, test } from './test.ts'

/**
 * Settings → Images says what a picture costs by WHO makes it: a cloud provider - paid for with
 * your key; your own server (`local:<id>`) - it runs there, no key billed; this device - free and
 * offline once downloaded; nobody - every way named. Each at 1280 and 320 px, with no sideways
 * scroll. `IMGW_RENDERS=<dir>` writes the renders (`images-wording-<variant>-<width>.png`).
 */

const RENDERS = process.env.IMGW_RENDERS
const IMAGE_MODEL = 'x/z-image-turbo'
const WIDTHS = [1280, 320] as const

const openImages = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Images' }).click()
}

const lead = (page: Page) => page.getByTestId('image-lead')

const check = async (page: Page, variant: string, width: number) => {
  expect(await sidewaysScroll(page)).toBe(0)
  if (!RENDERS) return
  mkdirSync(RENDERS, { recursive: true })
  await page.screenshot({ path: join(RENDERS, `images-wording-${variant}-${width}.png`) })
}

let server: LocalLlm | undefined
test.afterEach(async () => {
  await server?.close()
  server = undefined
})

for (const width of WIDTHS) {
  test(`a cloud provider: paid for with your key; images off: every way named - ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await mockGemini(page)
    await page.goto('./')
    await connectGoogle(page)
    await page.getByRole('button', { name: 'Start chatting' }).click()
    await openImages(page)
    await expect(page.getByTestId('image-provider')).toHaveValue('google')
    await expect(lead(page)).toHaveAttribute('data-maker', 'provider')
    await expect(lead(page)).toHaveText(
      'The assistant can make pictures with an image model of a connected provider. Each picture is paid for with your key.',
    )
    await expect(page.getByTestId('image-ask-note')).toContainText('this key’s image quota')
    await check(page, 'cloud', width)

    await page.getByTestId('image-provider').selectOption('')
    await expect(lead(page)).toHaveAttribute('data-maker', 'off')
    await expect(lead(page)).toHaveText(
      'The assistant can make pictures with an image model of a connected provider (each picture paid for with your key), of your own server, or on this device.',
    )
    await check(page, 'off', width)
  })

  test(`your own server: it runs there, no key billed - ${width} px`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 900 })
    server = await startLocalLlm({
      cors: new URL(baseURL!).origin,
      models: ['llama3.1:70b', IMAGE_MODEL],
      script: () => 'Hello.',
    })
    await page.goto('./')
    await page.getByRole('button', { name: /^Your server/ }).click()
    await page.getByLabel('Server address').fill(server.url)
    await page.getByRole('button', { name: 'Test connection' }).click()
    await expect(page.getByTestId('tested-images')).toHaveText(`Makes images: ${IMAGE_MODEL}`)
    await page.getByRole('button', { name: 'Connect', exact: true }).click()
    await page.getByRole('button', { name: 'Start chatting' }).click()
    await openImages(page)
    const select = page.getByTestId('image-provider')
    await expect(select).toHaveValue(/^local:/)
    const name = (await select.locator('option:checked').textContent())!.trim()
    await expect(lead(page)).toHaveAttribute('data-maker', 'server')
    await expect(lead(page)).toHaveText(
      `The assistant makes pictures with an image model of your server, ${name}. It runs there: no provider bills a key of yours for it.`,
    )
    await expect(lead(page)).not.toContainText('paid for with your key')
    await expect(page.getByTestId('image-ask-note')).toContainText('(your server makes it)')
    await expect(page.getByTestId('image-ask-note')).not.toContainText('key')
    await check(page, 'server', width)
  })

  test(`on this device: free, offline once downloaded - ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await mockGemini(page)
    await page.goto('./')
    await connectGoogle(page)
    await page.getByRole('button', { name: 'Start chatting' }).click()
    // The device chosen for pictures (Settings → Images' "On this device", as stored): the lead
    // follows the choice even before the model is here.
    await page.evaluate(() => {
      const settings = JSON.parse(localStorage.getItem('agent-app:settings') ?? '{}')
      localStorage.setItem(
        'agent-app:settings',
        JSON.stringify({ ...settings, imageEngine: 'device' }),
      )
    })
    await page.reload()
    await openImages(page)
    await expect(page.getByTestId('image-provider')).toHaveValue('device')
    await expect(lead(page)).toHaveAttribute('data-maker', 'device')
    await expect(lead(page)).toHaveText(
      'The assistant makes pictures with Janus-Pro-1B on this device. It runs here: free, and offline once the model is downloaded.',
    )
    await expect(lead(page)).not.toContainText('key')
    // Chosen but not downloaded: the part on this device (a lazy chunk) says the model is missing
    // and offers its card - the render waits for it, never a section that ends at the select.
    const part = page.getByTestId('image-device')
    await expect(part.getByTestId('image-device-absent')).toContainText('Janus-Pro-1B is not here')
    await expect(
      part.getByRole('region', { name: 'Models on this device' }).getByRole('listitem'),
    ).toContainText('Janus-Pro-1B')
    await check(page, 'device', width)
  })
}
