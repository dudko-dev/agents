import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserContext, Page } from '@playwright/test'
import { formatBytes } from '../src/i18n/format.ts'
import { WEBLLM_MIN_LIMITS } from '../src/device-chat/gpu.ts'
import { DEVICE_MODELS, modelFileUrl, modelUrls } from '../src/device-models/models.ts'
import { connectGoogle, mockGemini, plan, sidewaysScroll, type GeminiCall } from './providers.ts'
import { expect, test } from './test.ts'

/**
 * Chatterbox Multilingual beside Chatterbox and Chatterbox-Turbo in Settings → Voice → "Your voice on this device", over the
 * BUILT app, with a graphics chip (a fake WebGPU adapter): a choice of its own (Chatterbox the
 * default), its row with its size and licence, nothing fetched before the yes, its files from the
 * pinned commit only, the choice kept. Downloads are of STAND-INS (as `device-stt.spec.ts`):
 * nothing runs them - the model ran on the real runtime in Node (`models.ts` says what was
 * measured). `T1_RENDERS=<dir>` writes the renders, dark, 1280 / 390 / 320 px.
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
const MTL = 'chatterbox-mtl'
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const stub = (path: string) => new TextEncoder().encode(`stand-in for ${path}`)
const stubSize = DEVICE_MODELS[MTL].files.reduce((n, f) => n + stub(f.path).byteLength, 0)

const stubCatalogue = async (context: BrowserContext) => {
  const swaps = DEVICE_MODELS[MTL].files.map((f) => ({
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
    DEVICE_MODELS[MTL].files.map((f) => [modelFileUrl(MTL, f.path), stub(f.path)] as const),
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
        features: new Set(['shader-f16']),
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

const openVoice = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Voice' }).click()
}

const render = async (page: Page, name: string, testId: string) => {
  if (!RENDERS) return
  mkdirSync(RENDERS, { recursive: true })
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await page.getByTestId(testId).first().scrollIntoViewIfNeeded()
    expect(await sidewaysScroll(page), `${name} at ${width}px`).toBeLessThanOrEqual(0)
    await page.screenshot({ path: join(RENDERS, `t1-chatterbox-mtl-${name}-${width}.png`) })
  }
  await page.setViewportSize({ width: 1280, height: 900 })
}

test('Chatterbox Multilingual: a third choice of your voice, its twenty languages on its row, a consent that names no single language, downloaded only after the yes, its pinned files only', async ({
  page,
  context,
}) => {
  await stubCatalogue(context)
  const requests = await hub(context)
  await fakeGpu(page)
  await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await openVoice(page)
  const part = page.getByTestId('device-voices')
  const model = part.getByTestId('device-clone-model')
  await expect(model.locator('option')).toHaveText([
    'Chatterbox',
    'Chatterbox-Turbo',
    'Chatterbox Multilingual',
  ])
  await expect(part).toContainText('English only.')
  await model.selectOption(MTL)
  await expect(part).not.toContainText('English only.')
  const card = part.getByTestId(`device-model-${MTL}`)
  await expect(card).toContainText('Languages: English, Arabic, Danish, German')
  await expect(card).not.toContainText('Hebrew')
  await expect(card).not.toContainText('Chinese')
  await card.getByTestId('device-download').click()
  const consent = card.getByTestId('device-consent')
  await expect(consent).toContainText(formatBytes('en-US', stubSize))
  await expect(consent).toContainText('MIT')
  await expect(consent).toContainText('your clip and the text it reads are not sent anywhere')
  await expect(consent).not.toContainText('English only')
  await render(page, 'consent', 'device-voices')
  expect(requests, 'nothing fetched before the yes').toEqual([])
  await card.getByTestId('device-consent-ok').click()
  await expect(card.getByTestId('device-ready')).toBeVisible()
  expect([...requests].sort()).toEqual(modelUrls(MTL).sort())
  await expect(part.getByRole('button', { name: 'Record' })).toBeVisible()
  await render(page, 'ready', 'device-voices')
  await page.reload()
  await openVoice(page)
  await expect(page.getByTestId('device-clone-model')).toHaveValue(MTL)
})
