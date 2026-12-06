import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserContext, Page } from '@playwright/test'
import { formatBytes } from '../src/i18n/format.ts'
import { DEVICE_MODELS, modelFileUrl, modelUrls } from '../src/device-models/models.ts'
import { connectGoogle, mockGemini, plan, sidewaysScroll, type GeminiCall } from './providers.ts'
import { expect, test } from './test.ts'

/**
 * EmbeddingGemma 2 beside e5 in Settings → Memory → Search by meaning, over the BUILT app: a choice
 * of its own (e5 the default), its row with its size and licence, nothing fetched before the yes,
 * its files from the pinned commit only (its text model: no vision or audio file), the choice
 * kept; while on, another model of the device is a switch asked first - saying everything is made
 * again and the vectors so far deleted - and Cancel changes nothing.
 *
 * Downloads are of STAND-INS (a few bytes per file, written into the catalogue this browser is
 * served by the test's seam, as `device-stt.spec.ts`): nothing runs them - the model ran on the
 * real runtime in Node (`tests/device-embeddings.test.ts` says what was measured). The index is
 * empty, so nothing is embedded. `T0_RENDERS=<dir>` writes the renders, dark, 1280 / 390 / 320 px.
 */

const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium'
test.use({
  launchOptions: {
    ...(existsSync(PREINSTALLED_CHROMIUM) ? { executablePath: PREINSTALLED_CHROMIUM } : {}),
  },
  colorScheme: 'dark',
  serviceWorkers: 'block',
  locale: 'en-US',
  ...(process.env.T0_RENDERS ? { deviceScaleFactor: 2 } : {}),
})

const RENDERS = process.env.T0_RENDERS
const GEMMA = 'embeddinggemma-2'
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const stub = (path: string) => new TextEncoder().encode(`stand-in for ${path}`)
const stubSize = DEVICE_MODELS[GEMMA].files.reduce((n, f) => n + stub(f.path).byteLength, 0)

const stubCatalogue = async (context: BrowserContext) => {
  const swaps = DEVICE_MODELS[GEMMA].files.map((f) => ({
    from: new RegExp(`bytes:(?:0x[0-9a-f]+|\\d+),sha256:([\`'"])${f.sha256}\\1`, 'g'),
    bytes: stub(f.path).byteLength,
    hash: sha256(stub(f.path)),
  }))
  await context.route(/\/app\/assets\/[^/?#]+\.js$/, async (route) => {
    try {
      const res = await route.fetch()
      let text = await res.text()
      for (const s of swaps)
        text = text.replace(s.from, (_m, q: string) => `bytes:${s.bytes},sha256:${q}${s.hash}${q}`)
      await route.fulfill({ response: res, body: text })
    } catch {
      /* the page went away meanwhile */
    }
  })
}

const hub = async (context: BrowserContext) => {
  const files = new Map(
    DEVICE_MODELS[GEMMA].files.map((f) => [modelFileUrl(GEMMA, f.path), stub(f.path)] as const),
  )
  const requests: string[] = []
  await context.route(/^https:\/\/([\w-]+\.)*(huggingface\.co|hf\.co)\//, async (route) => {
    const url = route.request().url()
    requests.push(url)
    const body = files.get(url)
    try {
      await route.fulfill(
        body
          ? {
              status: 200,
              body: Buffer.from(body),
              headers: { 'access-control-allow-origin': '*' },
            }
          : { status: 404, body: 'not here' },
      )
    } catch {
      /* the page went away meanwhile */
    }
  })
  return requests
}

const script = (c: GeminiCall) =>
  c.stage === 'planner'
    ? plan('Answer')
    : c.stage === 'replanner'
      ? { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
      : { text: 'ok' }

const openMemory = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Memory' }).click()
}

const render = async (page: Page, name: string, testId: string) => {
  if (!RENDERS) return
  mkdirSync(RENDERS, { recursive: true })
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await page.getByTestId(testId).first().scrollIntoViewIfNeeded()
    expect(await sidewaysScroll(page), `${name} at ${width}px`).toBeLessThanOrEqual(0)
    await page.screenshot({ path: join(RENDERS, `t0-${name}-${width}.png`) })
  }
  await page.setViewportSize({ width: 1280, height: 900 })
}

test('EmbeddingGemma 2: a choice beside e5 (the default), downloaded only after the yes; while on, e5 again is a switch asked first, Cancel changes nothing', async ({
  page,
  context,
}) => {
  await stubCatalogue(context)
  const requests = await hub(context)
  await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await openMemory(page)
  const part = page.getByTestId('semantic-search')
  await part.getByTestId('semantic-provider').selectOption('device')

  // Both models, e5 chosen by default.
  const model = part.getByTestId('semantic-device-model')
  await expect(model.locator('option')).toHaveText(['multilingual-e5-small', 'EmbeddingGemma 2'])
  await expect(model).toHaveValue('multilingual-e5-small')
  await expect(part.getByTestId('device-model-multilingual-e5-small')).toBeVisible()

  // Off: choosing Gemma shows its row and its sentence - nothing fetched.
  await model.selectOption(GEMMA)
  await expect(part.getByTestId('semantic-sends')).toContainText(
    'by EmbeddingGemma 2 on this device',
  )
  const card = part.getByTestId(`device-model-${GEMMA}`)
  await expect(card).toBeVisible()
  await expect(part.getByTestId('device-model-multilingual-e5-small')).toHaveCount(0)
  const toggle = part.getByRole('switch', { name: 'Search by meaning' })
  await expect(toggle).toBeDisabled()
  await card.getByTestId('device-download').click()
  const consent = card.getByTestId('device-consent')
  await expect(consent).toContainText(formatBytes('en-US', stubSize))
  await expect(consent).toContainText('Apache-2.0')
  await expect(consent).toContainText('huggingface.co')
  await render(page, 'gemma-consent', 'semantic-search')
  expect(requests, 'nothing fetched before the yes').toEqual([])

  await card.getByTestId('device-consent-ok').click()
  await expect(card.getByTestId('device-ready')).toBeVisible()
  // Its text model only, from the pinned commit: no vision or audio file was asked for.
  expect([...requests].sort()).toEqual(modelUrls(GEMMA).sort())
  expect(requests.some((u) => /vision|audio/.test(u))).toBe(false)

  // The choice is kept (Settings read again from storage).
  await page.reload()
  await openMemory(page)
  await expect(part.getByTestId('semantic-device-model')).toHaveValue(GEMMA)

  // On with Gemma; then e5 is a switch: asked first, saying what it does - and not possible
  // until e5 is on the device. Cancel: Gemma stays, still on.
  await expect(toggle).toBeEnabled()
  await toggle.click()
  await expect(toggle).toBeChecked()
  await model.selectOption('multilingual-e5-small')
  const ask = part.getByTestId('semantic-switch')
  await expect(ask).toContainText('Switch to multilingual-e5-small on this device?')
  await expect(ask).toContainText('nothing is sent')
  await expect(ask).toContainText('vectors made so far are deleted')
  await expect(part.getByTestId('semantic-switch-confirm')).toHaveText('Switch and make again')
  await expect(part.getByTestId('semantic-switch-confirm')).toBeDisabled()
  await render(page, 'gemma-switch', 'semantic-search')
  await part.getByRole('button', { name: 'Cancel' }).last().click()
  await expect(ask).toHaveCount(0)
  await expect(model).toHaveValue(GEMMA)
  await expect(toggle).toBeChecked()
  await page.reload()
  await openMemory(page)
  await expect(part.getByTestId('semantic-device-model')).toHaveValue(GEMMA)
  await expect(toggle).toBeChecked()
})
