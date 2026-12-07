import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserContext, Page } from '@playwright/test'
import { WEBLLM_MIN_LIMITS } from '../src/device-chat/gpu.ts'
import { formatBytes } from '../src/i18n/format.ts'
import { DEVICE_MODELS, modelFileUrl, modelUrls } from '../src/device-models/models.ts'
import { connectGoogle, mockGemini, plan, sidewaysScroll, type GeminiCall } from './providers.ts'
import { expect, test } from './test.ts'

/**
 * SANA-Sprint 0.6B beside Janus-Pro, LCM-Dreamshaper and FLUX.2 klein in Settings → Images, over
 * the BUILT app: a choice of its own only where the adapter has `shader-f16` (its transformer and
 * decoder are 16-bit), its row and consent (the graphics chip, 1024 × 1024, Apache-2.0 with the
 * Gemma Terms of Use of its text encoder said before the yes), nothing fetched before the yes,
 * exactly its pinned files - the tokenizer from the original repository at its commit -, then "On
 * this device · SANA-Sprint 0.6B" as the maker of pictures. Downloads are of STAND-INS: nothing
 * runs them here (SwiftShader has no `shader-f16`) - `tests/device-sana.test.ts` runs the stages on
 * fake sessions, and the real weights ran in Node. `T2_RENDERS=<dir>` writes the renders
 * (`t2-sana-sprint-*`), dark, 1280 / 390 / 320 px.
 */

const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium'
test.use({
  launchOptions: {
    ...(existsSync(PREINSTALLED_CHROMIUM) ? { executablePath: PREINSTALLED_CHROMIUM } : {}),
  },
  colorScheme: 'dark',
  serviceWorkers: 'block',
  locale: 'en-US',
  ...(process.env.T2_RENDERS ? { deviceScaleFactor: 2 } : {}),
})

const RENDERS = process.env.T2_RENDERS
const SANA = 'sana-sprint-0.6b'
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const stub = (path: string) => new TextEncoder().encode(`stand-in for ${path}`)
const stubSize = DEVICE_MODELS[SANA].files.reduce((n, f) => n + stub(f.path).byteLength, 0)

const stubCatalogue = async (context: BrowserContext) => {
  const swaps = DEVICE_MODELS[SANA].files.map((f) => ({
    from: new RegExp(`bytes:(?:0x[0-9a-f]+|\\d+(?:e\\d+)?),sha256:([\`'"])${f.sha256}\\1`, 'g'),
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
    DEVICE_MODELS[SANA].files.map((f) => [modelFileUrl(SANA, f.path), stub(f.path)] as const),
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

// Chrome's `navigator.deviceMemory` says 8 at most, whatever the device has: a realistic report.
const fakeGpu = (page: Page, { f16 = true, memory = 8 } = {}) =>
  page.addInitScript(
    ({ limits, f16, memory }) => {
      const adapter = {
        features: new Set<string>(f16 ? ['shader-f16'] : []),
        limits: { ...limits, maxBufferSize: 4 * 1024 ** 3 },
      }
      Object.defineProperty(Navigator.prototype, 'gpu', {
        get: () => ({ requestAdapter: async () => adapter }),
        configurable: true,
      })
      Object.defineProperty(Navigator.prototype, 'deviceMemory', {
        get: () => memory,
        configurable: true,
      })
    },
    { limits: { ...WEBLLM_MIN_LIMITS }, f16, memory },
  )

const script = (c: GeminiCall) =>
  c.stage === 'planner'
    ? plan('Answer')
    : c.stage === 'replanner'
      ? { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
      : { text: 'ok' }

const render = async (page: Page, name: string, testId: string) => {
  if (!RENDERS) return
  mkdirSync(RENDERS, { recursive: true })
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await page.getByTestId(testId).first().scrollIntoViewIfNeeded()
    expect(await sidewaysScroll(page), `${name} at ${width}px`).toBeLessThanOrEqual(0)
    await page.screenshot({ path: join(RENDERS, `t2-sana-sprint-${name}-${width}.png`) })
  }
  await page.setViewportSize({ width: 1280, height: 900 })
}

const openImages = async (page: Page) => {
  await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Images' }).click()
}

test('SANA-Sprint 0.6B with shader-f16: chosen beside the others, its consent (the graphics chip, 1024 px, Apache-2.0, Gemma’s terms), nothing before the yes, exactly its pinned files; then the maker of pictures', async ({
  page,
  context,
}) => {
  await stubCatalogue(context)
  const requests = await hub(context)
  await fakeGpu(page)
  await openImages(page)
  const part = page.getByTestId('image-device')
  const model = part.getByTestId('image-device-model')
  await expect(model.locator('option')).toHaveText([
    'Janus-Pro-1B',
    'LCM-Dreamshaper v7',
    'FLUX.2 klein 4B',
    'SANA-Sprint 0.6B',
  ])
  await model.selectOption(SANA)
  await expect(part.getByTestId('image-device-offer')).toContainText('It runs on the graphics chip')
  const card = part.getByTestId(`device-model-${SANA}`)
  await expect(card).toContainText('Apache-2.0')
  // 2 GB of graphics memory: within half of the 8 GB Chrome says - no warning.
  await expect(card.getByTestId('device-fit')).toHaveCount(0)
  await card.getByTestId('device-download').click()
  const consent = card.getByTestId('device-consent')
  await expect(consent).toContainText(formatBytes('en-US', stubSize))
  await expect(consent).toContainText('on the graphics chip')
  await expect(consent).toContainText('1024 × 1024 pixels')
  await expect(consent).toContainText('Apache-2.0')
  const terms = consent.getByTestId('device-use-restrictions')
  await expect(terms).toHaveCount(1)
  await expect(terms).toContainText('Gemma 2, under the Gemma Terms of Use')
  await expect(terms).toContainText('Prohibited Use Policy')
  await render(page, 'consent', 'device-consent')
  expect(requests, 'nothing fetched before the yes').toEqual([])
  await card.getByTestId('device-consent-ok').click()
  await expect(card.getByTestId('device-ready')).toBeVisible()
  expect([...requests].sort()).toEqual(modelUrls(SANA).sort())
  expect(
    requests.filter((u) =>
      u.startsWith(
        'https://huggingface.co/Efficient-Large-Model/Sana_Sprint_0.6B_1024px_diffusers/resolve/aa76e7f4f4928f378716b6716a2130fba3caf5b1/',
      ),
    ),
  ).toHaveLength(1)
  await render(page, 'ready', `device-model-${SANA}`)

  const select = page.getByTestId('image-provider')
  await expect(select.locator('option')).toHaveText([
    'Off',
    'Google AI',
    'On this device · SANA-Sprint 0.6B',
  ])
  await select.selectOption('device')
  await expect(part.getByTestId('image-device-note')).toContainText(
    'Pictures are made by SANA-Sprint 0.6B on this device',
  )
  await expect(part.getByTestId('image-device-note')).toContainText('1024 × 1024')
  await render(page, 'chosen', 'image-device')
})

test('no shader-f16: SANA-Sprint 0.6B is not offered', async ({ page, context }) => {
  await context.route(/^https:\/\/([\w-]+\.)*(huggingface\.co|hf\.co)\//, () => {
    /* never answered */
  })
  await fakeGpu(page, { f16: false })
  await openImages(page)
  const model = page.getByTestId('image-device').getByTestId('image-device-model')
  await expect(model.locator('option')).toHaveText(['Janus-Pro-1B', 'LCM-Dreamshaper v7'])
})
