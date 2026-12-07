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
 * FLUX.2 klein 4B beside Janus-Pro and LCM-Dreamshaper in Settings → Images, over the BUILT app: a
 * choice of its own only where the adapter has `shader-f16` (its math is 16-bit), its row and
 * consent (the graphics chip, 512 × 512, Apache-2.0 - no use restrictions), nothing fetched before
 * the yes, exactly its pinned files - the shards of its external data too -, then "On this device ·
 * FLUX.2 klein 4B" as the maker of pictures. Downloads are of STAND-INS (as `device-lcm.spec.ts`):
 * nothing runs them, and nothing here ran the real weights (6.1 GB; SwiftShader has no
 * `shader-f16`) - `tests/device-flux.test.ts` runs the stages on fake sessions. `T1_RENDERS=<dir>`
 * writes the renders (`t1-flux2-klein-*`), dark, 1280 / 390 / 320 px.
 */

const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium'
test.use({
  launchOptions: {
    ...(existsSync(PREINSTALLED_CHROMIUM) ? { executablePath: PREINSTALLED_CHROMIUM } : {}),
  },
  colorScheme: 'dark',
  serviceWorkers: 'block',
  locale: 'en-US',
  ...(process.env.T1_RENDERS ? { deviceScaleFactor: 2 } : {}),
})

const RENDERS = process.env.T1_RENDERS
const FLUX = 'flux2-klein-4b'
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const stub = (path: string) => new TextEncoder().encode(`stand-in for ${path}`)
const stubSize = DEVICE_MODELS[FLUX].files.reduce((n, f) => n + stub(f.path).byteLength, 0)

const stubCatalogue = async (context: BrowserContext) => {
  const swaps = DEVICE_MODELS[FLUX].files.map((f) => ({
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
    DEVICE_MODELS[FLUX].files.map((f) => [modelFileUrl(FLUX, f.path), stub(f.path)] as const),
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
    await page.screenshot({ path: join(RENDERS, `t1-flux2-klein-${name}-${width}.png`) })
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

test('FLUX.2 klein 4B with shader-f16 and Chrome’s 8 GB report: chosen beside the others, its consent (the graphics chip, 512 px, Apache-2.0, the graphics memory it needs), nothing before the yes, exactly its pinned files and shards; then the maker of pictures', async ({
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
  await model.selectOption(FLUX)
  await expect(part.getByTestId('image-device-offer')).toContainText('It runs on the graphics chip')
  const card = part.getByTestId(`device-model-${FLUX}`)
  await expect(card).toContainText('Apache-2.0')
  // Over half of the 8 GB Chrome says: offered all the same, its graphics memory said honestly.
  const memory = formatBytes('en-US', DEVICE_MODELS[FLUX].gpuMemory!)
  const warning = `FLUX.2 klein 4B needs about ${memory} of graphics memory, which this browser cannot check before the download: on a weaker graphics chip it may not start.`
  expect(memory).toBe('4.5 GB')
  await expect(card.getByTestId('device-fit')).toHaveText(warning)
  await card.getByTestId('device-download').click()
  const consent = card.getByTestId('device-consent')
  await expect(consent).toContainText(formatBytes('en-US', stubSize))
  await expect(consent).toContainText('on the graphics chip')
  await expect(consent).toContainText('512 × 512 pixels')
  await expect(consent).toContainText('Apache-2.0')
  await expect(consent.getByTestId('device-consent-fit')).toHaveText(warning)
  // Apache-2.0: no use restrictions (DeepSeek's Attachment A is Janus-Pro's only).
  await expect(consent.getByTestId('device-use-restrictions')).toHaveCount(0)
  await render(page, 'consent', 'device-consent')
  expect(requests, 'nothing fetched before the yes').toEqual([])
  await card.getByTestId('device-consent-ok').click()
  await expect(card.getByTestId('device-ready')).toBeVisible()
  expect([...requests].sort()).toEqual(modelUrls(FLUX).sort())
  expect(requests.filter((u) => /transformer_q8-0000[012]\.data$/.test(u))).toHaveLength(3)
  await render(page, 'ready', `device-model-${FLUX}`)

  const select = page.getByTestId('image-provider')
  await expect(select.locator('option')).toHaveText([
    'Off',
    'Google AI',
    'On this device · FLUX.2 klein 4B',
  ])
  await select.selectOption('device')
  await expect(part.getByTestId('image-device-note')).toContainText(
    'Pictures are made by FLUX.2 klein 4B on this device',
  )
  await expect(part.getByTestId('image-device-note')).toContainText('512 × 512')
  await render(page, 'chosen', 'image-device')
})

test('below the cap (6 GB said): FLUX.2 klein 4B is listed but not offered for download', async ({
  page,
  context,
}) => {
  await context.route(/^https:\/\/([\w-]+\.)*(huggingface\.co|hf\.co)\//, () => {
    /* never answered */
  })
  await fakeGpu(page, { memory: 6 })
  await openImages(page)
  const part = page.getByTestId('image-device')
  await part.getByTestId('image-device-model').selectOption(FLUX)
  const card = part.getByTestId(`device-model-${FLUX}`)
  await expect(card.getByTestId('device-fit')).toHaveText('Too large for this device’s memory.')
  await expect(card.getByTestId('device-download')).toHaveCount(0)
})

test('no shader-f16: FLUX.2 klein 4B is not offered', async ({ page, context }) => {
  await context.route(/^https:\/\/([\w-]+\.)*(huggingface\.co|hf\.co)\//, () => {
    /* never answered */
  })
  await fakeGpu(page, { f16: false })
  await openImages(page)
  const model = page.getByTestId('image-device').getByTestId('image-device-model')
  await expect(model.locator('option')).toHaveText(['Janus-Pro-1B', 'LCM-Dreamshaper v7'])
})
