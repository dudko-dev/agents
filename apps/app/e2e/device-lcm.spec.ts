import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserContext, Page } from '@playwright/test'
import { WEBLLM_MIN_LIMITS } from '../src/device-chat/gpu.ts'
import { formatBytes } from '../src/i18n/format.ts'
import { DEVICE_MODELS, modelBytes, modelFileUrl, modelUrls } from '../src/device-models/models.ts'
import { connectGoogle, mockGemini, plan, sidewaysScroll, type GeminiCall } from './providers.ts'
import { expect, test } from './test.ts'

/**
 * LCM-Dreamshaper v7 beside Janus-Pro in Settings → Images and in "Models on this device", over the
 * BUILT app: a choice of its own (Janus-Pro the default), offered with no graphics chip (it runs on
 * the processor), its row and consent with the use restrictions of OpenRAIL-M, nothing fetched
 * before the yes, its pinned files only, then "On this device · LCM-Dreamshaper v7" as the maker
 * of pictures. Downloads are of STAND-INS (as `device-tts.spec.ts`): nothing runs them - the
 * pipeline ran on the real weights in Node (`tests/device-lcm.test.ts`). `T1_RENDERS=<dir>` writes
 * the renders (`t1-lcm-*`), dark, 1280 / 390 / 320 px.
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
const LCM = 'lcm-dreamshaper-v7'
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const stub = (path: string) => new TextEncoder().encode(`stand-in for ${path}`)
const stubSize = DEVICE_MODELS[LCM].files.reduce((n, f) => n + stub(f.path).byteLength, 0)

const stubCatalogue = async (context: BrowserContext) => {
  const swaps = DEVICE_MODELS[LCM].files.map((f) => ({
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
    DEVICE_MODELS[LCM].files.map((f) => [modelFileUrl(LCM, f.path), stub(f.path)] as const),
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

const fakeGpu = (page: Page) =>
  page.addInitScript(
    ({ limits }) => {
      const adapter = {
        features: new Set<string>(),
        limits: { ...limits, maxBufferSize: 4 * 1024 ** 3 },
      }
      Object.defineProperty(Navigator.prototype, 'gpu', {
        get: () => ({ requestAdapter: async () => adapter }),
        configurable: true,
      })
      Object.defineProperty(Navigator.prototype, 'deviceMemory', {
        get: () => 8,
        configurable: true,
      })
    },
    { limits: { ...WEBLLM_MIN_LIMITS } },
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
    await page.screenshot({ path: join(RENDERS, `t1-lcm-${name}-${width}.png`) })
  }
  await page.setViewportSize({ width: 1280, height: 900 })
}

test('LCM-Dreamshaper v7 without a graphics chip: chosen beside Janus-Pro, its consent (the processor, OpenRAIL-M’s restrictions), nothing before the yes, its pinned files; then the maker of pictures', async ({
  page,
  context,
}) => {
  await stubCatalogue(context)
  const requests = await hub(context)
  await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Images' }).click()
  const part = page.getByTestId('image-device')
  const model = part.getByTestId('image-device-model')
  await expect(model.locator('option')).toHaveText(['Janus-Pro-1B', 'LCM-Dreamshaper v7'])
  await expect(model).toHaveValue('janus-pro-1b')
  await model.selectOption(LCM)
  await expect(part.getByTestId('image-device-offer')).toContainText('It runs on the processor')
  const card = part.getByTestId(`device-model-${LCM}`)
  await card.getByTestId('device-download').click()
  const consent = card.getByTestId('device-consent')
  await expect(consent).toContainText(formatBytes('en-US', stubSize))
  await expect(consent).toContainText('on the processor')
  await expect(consent).toContainText('512 × 512 pixels')
  await expect(consent).toContainText('OpenRAIL-M')
  await expect(consent.getByTestId('device-use-restrictions')).toContainText(
    'harming minors, harassment, disinformation and discrimination',
  )
  await expect(consent.getByTestId('device-use-restrictions')).not.toContainText('military')
  await render(page, 'consent', 'image-device')
  expect(requests, 'nothing fetched before the yes').toEqual([])
  await card.getByTestId('device-consent-ok').click()
  await expect(card.getByTestId('device-ready')).toBeVisible()
  expect([...requests].sort()).toEqual(modelUrls(LCM).sort())

  // Now offered as the maker of pictures, and chosen.
  const select = page.getByTestId('image-provider')
  await expect(select.locator('option')).toHaveText([
    'Off',
    'Google AI',
    'On this device · LCM-Dreamshaper v7',
  ])
  await select.selectOption('device')
  await expect(part.getByTestId('image-device-note')).toContainText(
    'Pictures are made by LCM-Dreamshaper v7 on this device',
  )
  await expect(part.getByTestId('image-device-note')).toContainText('512 × 512')
  await render(page, 'chosen', 'image-device')
  // Kept across a reload.
  await page.reload()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Images' }).click()
  // Kept: its card (Janus-Pro is not offered without a graphics chip, so no choice is shown).
  await expect(page.getByTestId(`device-model-${LCM}`).getByTestId('device-ready')).toBeVisible()
  await expect(page.getByTestId('image-provider')).toHaveValue('device')
})

test('Models on this device: LCM-Dreamshaper v7 in the Images group next to Janus-Pro, with its size and licence', async ({
  page,
  context,
}) => {
  await context.route(/^https:\/\/([\w-]+\.)*(huggingface\.co|hf\.co)\//, () => {
    /* never answered */
  })
  await fakeGpu(page)
  await page.goto('./')
  await page.getByRole('button', { name: /^Chat on this device/ }).click()
  const group = page.getByTestId('device-group-images')
  await expect(group.getByTestId('device-model-janus-pro-1b')).toBeVisible()
  const row = group.getByTestId(`device-model-${LCM}`)
  await expect(row).toContainText('LCM-Dreamshaper v7')
  await expect(row).toContainText('OpenRAIL-M')
  await row.getByTestId('device-download').click()
  await expect(row.getByTestId('device-consent')).toContainText(
    formatBytes('en-US', modelBytes(LCM)),
  )
  await expect(row.getByTestId('device-use-restrictions')).toBeVisible()
  await render(page, 'screen', 'device-group-images')
})
