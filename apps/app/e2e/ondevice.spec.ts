import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserContext, Page, Request } from '@playwright/test'
import {
  DEVICE_MODELS,
  modelCacheKeys,
  modelUrls,
  type DeviceModelId,
} from '../src/ondevice/models.ts'
import {
  connectGoogle,
  mockGemini,
  plan,
  sidewaysScroll,
  type GeminiCall,
  type GeminiReply,
} from './providers.ts'
import { expect, test } from './test.ts'
import { HEARD_ON_DEVICE, tinyByUrl } from './tiny-models.ts'

/**
 * Models ON THIS DEVICE, end to end over the BUILT app: the REAL transformers.js and
 * onnxruntime-web in the app's own worker, running TINY models made in the setup
 * (`e2e/tiny-models.ts`) and served under the catalogue's Hugging Face addresses by a route - no
 * model is ever downloaded. Nothing is fetched before the person confirms the size shown; the
 * download shows its progress and stops on Stop (only whole files kept); the model then embeds the
 * index (Search by meaning finds by meaning, nothing sent to a provider) and transcribes dictation
 * (nothing sent); "Delete the downloaded model" and "Delete everything" take it off the device.
 * The runtime's WebAssembly comes from `/app/assets/`, never a CDN. Under the site's headers
 * (`test:e2e:site`) every test also fails on a CSP violation. `ONDEVICE_RENDERS=<dir>` writes the
 * Settings renders at 320 / 390 / 1280 px.
 */

const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium'
test.use({
  launchOptions: {
    ...(existsSync(PREINSTALLED_CHROMIUM) ? { executablePath: PREINSTALLED_CHROMIUM } : {}),
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  },
  permissions: ['microphone'],
  colorScheme: 'dark',
  ...(process.env.ONDEVICE_RENDERS ? { deviceScaleFactor: 2 } : {}),
})

const CACHE = 'agent-app-device-models'
const RENDERS = process.env.ONDEVICE_RENDERS

/** Hugging Face, as the tiny models: every request recorded; a file can be held until released. */
const hub = async (context: BrowserContext, opts: { hold?: (url: string) => boolean } = {}) => {
  const files = new Map([...tinyByUrl('multilingual-e5-small'), ...tinyByUrl('whisper-base')])
  const requests: string[] = []
  let release: () => void = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await context.route(/^https:\/\/([\w-]+\.)*(huggingface\.co|hf\.co)\//, async (route) => {
    const url = route.request().url()
    requests.push(url)
    const body = files.get(url)
    if (!body) return route.fulfill({ status: 404, body: 'not here' })
    if (opts.hold?.(url)) await held
    await route
      .fulfill({
        status: 200,
        body: Buffer.from(body),
        headers: {
          'content-type': 'application/octet-stream',
          'content-length': String(body.byteLength),
          'access-control-allow-origin': '*',
        },
      })
      .catch(() => undefined)
  })
  return { requests, release }
}

/** Every request of the page and its workers that is not the app's own or Hugging Face. */
const watchElsewhere = (context: BrowserContext, origin: string) => {
  const seen: string[] = []
  const wasm: string[] = []
  context.on('request', (r: Request) => {
    const u = r.url()
    if (u.endsWith('.wasm')) wasm.push(u)
    if (u.startsWith(origin) || u.startsWith('data:') || u.startsWith('blob:')) return
    if (/^https:\/\/([\w-]+\.)*(huggingface\.co|hf\.co)\//.test(u)) return
    // The scripted chat provider.
    if (u.startsWith('https://generativelanguage.googleapis.com/')) return
    seen.push(u)
  })
  return { seen, wasm }
}

const cacheKeys = (page: Page) =>
  page.evaluate(async (name) => {
    if (!(await caches.has(name))) return null
    return (await (await caches.open(name)).keys()).map((r) => r.url)
  }, CACHE)

const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const answer = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble').last()

const PIPES = 'Payment for the pipe repair, settled on Friday.'
const GARDEN = 'Compost and raised beds by the shed.'
const ASK = 'find the invoice from the plumber'
const QUERY = 'plumber invoice'

const script = (c: GeminiCall): GeminiReply => {
  const asked = c.user.includes(ASK)
  if (c.stage === 'planner') return plan(asked ? 'Search' : 'Answer')
  if (c.stage === 'executor') {
    if (asked && c.functionResponses.length === 0 && c.tools.includes('search_files'))
      return { call: { name: 'search_files', args: { query: QUERY } } }
    return { text: 'ok' }
  }
  if (c.stage === 'replanner')
    return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
  return { text: asked ? 'Done.' : 'Hello.' }
}

const start = async (page: Page) => {
  const gemini = await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(box(page)).toBeVisible()
  return gemini
}

const openTab = async (page: Page, tab: 'Memory' | 'Voice') => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: tab }).click()
}
const backToChat = (page: Page) => page.getByRole('button', { name: 'Back to the chat' }).click()

const render = async (page: Page, name: string, testId: string) => {
  if (!RENDERS) return
  mkdirSync(RENDERS, { recursive: true })
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    await page.getByTestId(testId).scrollIntoViewIfNeeded()
    expect(await sidewaysScroll(page), `${name} at ${width}px`).toBeLessThanOrEqual(0)
    await page.screenshot({ path: join(RENDERS, `${name}-${width}.png`), fullPage: false })
  }
  await page.setViewportSize({ width: 1280, height: 900 })
}

const sizeOf = (id: DeviceModelId) => DEVICE_MODELS[id].files.reduce((n, f) => n + f.bytes, 0)

test('Search by meaning on this device: nothing fetched before the yes; then downloaded, the index embedded here and a search by meaning finds what words miss - nothing sent', async ({
  page,
  context,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin
  const { requests } = await hub(context)
  const elsewhere = watchElsewhere(context, origin)
  const gemini = await start(page)
  await page.getByRole('button', { name: 'Show files' }).click()
  await page.getByTestId('workspace-upload').setInputFiles({
    name: 'pipes.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from(`# Repairs\n\n${PIPES}\n`),
  })
  await page.getByTestId('workspace-upload').setInputFiles({
    name: 'garden.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from(`# Garden\n\n${GARDEN}\n`),
  })

  await openTab(page, 'Memory')
  const part = page.getByTestId('semantic-search')
  await part.getByTestId('semantic-provider').selectOption('device')
  await expect(part.getByTestId('semantic-sends')).toContainText('on this device')
  await expect(part.getByTestId('semantic-sends')).toContainText('nothing is sent')
  // No estimate of a cost: it is free.
  await expect(part.getByTestId('semantic-estimate')).toHaveCount(0)
  // The switch waits for the model.
  const toggle = part.getByRole('switch', { name: 'Search by meaning' })
  await expect(toggle).toBeDisabled()
  await expect(part.getByTestId('semantic-device-first')).toBeVisible()

  // The consent: the size, from Hugging Face, kept on this device, the licence - nothing fetched.
  const card = part.getByTestId('device-model-multilingual-e5-small')
  await card.getByTestId('device-start').click()
  const consent = card.getByTestId('device-consent')
  await expect(consent).toContainText('129.1 MB')
  await expect(consent).toContainText('huggingface.co')
  await expect(consent).toContainText('kept in this browser on this device')
  await expect(consent).toContainText('Licence: MIT')
  await render(page, 'memory-consent', 'device-model-multilingual-e5-small')
  // Cancel is no.
  await consent.getByRole('button', { name: 'Cancel' }).click()
  await expect(card.getByTestId('device-consent')).toHaveCount(0)
  await page.waitForTimeout(300)
  expect(requests, 'nothing fetched before the yes').toEqual([])
  expect(await cacheKeys(page)).toBeNull()

  await card.getByTestId('device-start').click()
  await card.getByTestId('device-confirm').click()
  await expect(card.getByTestId('device-ready')).toBeVisible()
  await expect(card.getByTestId('device-ready')).toContainText('works offline')
  // Exactly the catalogue's files, from the pinned commit.
  expect([...requests].sort()).toEqual(modelUrls('multilingual-e5-small').sort())
  expect((await cacheKeys(page))?.sort()).toEqual(modelCacheKeys('multilingual-e5-small').sort())
  await render(page, 'memory-ready', 'device-model-multilingual-e5-small')

  await expect(toggle).toBeEnabled()
  await toggle.click()
  await expect(toggle).toBeChecked()
  await expect(part.getByTestId('semantic-state')).toHaveAttribute('data-state', 'done', {
    timeout: 30_000,
  })
  await expect(part.getByTestId('semantic-sent')).toHaveCount(0)

  // The search: "plumber invoice" has no word of pipes.md - found by meaning, on this device.
  await backToChat(page)
  const before = gemini.calls.length
  await box(page).fill(ASK)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(answer(page)).toHaveText('Done.')
  const result = JSON.stringify(
    gemini.calls
      .slice(before)
      .filter((c) => c.functionResponses.some((f) => f.name === 'search_files'))
      .at(-1)!
      .functionResponses.find((f) => f.name === 'search_files')!.response,
  )
  expect(result).toContain('pipes.md')
  expect(result).toContain('meaning')
  expect(result).not.toContain('garden.md')
  // Nothing went to a provider's embedding endpoint, nor anywhere but the app and Hugging Face.
  expect(gemini.embeddings).toHaveLength(0)
  expect(elsewhere.seen).toEqual([])
  // The runtime's WebAssembly: the app's own hashed file.
  expect(
    elsewhere.wasm.some((u) => /\/app\/assets\/ort-wasm-simd-threaded-[\w-]+\.wasm$/.test(u)),
  ).toBe(true)
  expect(elsewhere.wasm.every((u) => u.startsWith(`${origin}/app/assets/`))).toBe(true)

  // Delete the model: it turns itself off, says why, and the files are gone.
  await openTab(page, 'Memory')
  await card.getByTestId('device-delete').click()
  await expect(card.getByTestId('device-start')).toBeVisible()
  await expect(toggle).not.toBeChecked()
  await expect(part.getByTestId('semantic-stopped')).toHaveAttribute('data-reason', 'device')
  expect(await cacheKeys(page)).toEqual([])
})

test('the download: progress, Stop keeps only whole files, then it goes on; "Delete everything" deletes the models too', async ({
  page,
  context,
}) => {
  const big = (u: string) => u.endsWith('/onnx/model_quantized.onnx')
  const { requests, release } = await hub(context, { hold: big })
  await start(page)
  await openTab(page, 'Memory')
  const part = page.getByTestId('semantic-search')
  await part.getByTestId('semantic-provider').selectOption('device')
  const card = part.getByTestId('device-model-multilingual-e5-small')
  await card.getByTestId('device-start').click()
  await card.getByTestId('device-confirm').click()
  await expect(card.getByTestId('device-progress')).toContainText('of 129.1 MB')
  await expect(card.locator('progress')).toBeVisible()
  await expect.poll(() => requests.some(big)).toBe(true)
  await render(page, 'memory-downloading', 'device-model-multilingual-e5-small')
  await card.getByTestId('device-stop').click()
  await expect(card.getByTestId('device-stopped')).toBeVisible()
  release()
  // The small files arrived whole and stay; the one arriving is not kept.
  const kept = (await cacheKeys(page)) ?? []
  expect(kept.some(big)).toBe(false)
  expect(kept.length).toBe(modelUrls('multilingual-e5-small').length - 1)

  // Again: only what is missing is asked for.
  const asked = requests.length
  await card.getByTestId('device-start').click()
  await card.getByTestId('device-confirm').click()
  await expect(card.getByTestId('device-ready')).toBeVisible()
  expect(requests.slice(asked)).toEqual(modelUrls('multilingual-e5-small').filter(big))
  expect(sizeOf('multilingual-e5-small')).toBe(135_392_016)

  // "Delete everything on this device" takes the downloaded models with it.
  await page.getByRole('tab', { name: 'App and data' }).click()
  await page.getByRole('button', { name: 'Delete everything on this device' }).click()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Delete everything/ })
    .last()
    .click()
  await page.waitForURL(/\/app\/$/)
  await expect.poll(() => cacheKeys(page)).toBeNull()
})

test('speech to text on this device: Whisper downloaded, dictation lands in the box, nothing sent to a provider', async ({
  page,
  context,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin
  const { requests } = await hub(context)
  const elsewhere = watchElsewhere(context, origin)
  const gemini = await mockGemini(page, script, { transcribe: () => 'from Google' })
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await openTab(page, 'Voice')
  await page.getByTestId('stt-engine').getByLabel('On this device').check()
  await expect(page.getByTestId('stt-device-model')).toHaveValue('whisper-base')
  await expect(page.getByTestId('stt-sends')).toContainText('nothing is sent')
  const card = page.getByTestId('device-model-whisper-base')
  // Until the model is here there is no speech to text at all - never the provider instead.
  await backToChat(page)
  await expect(page.getByRole('button', { name: 'Dictate', exact: true })).toHaveCount(0)
  await openTab(page, 'Voice')
  await card.getByTestId('device-start').click()
  await expect(card.getByTestId('device-consent')).toContainText('76 MB')
  await expect(card.getByTestId('device-consent')).toContainText('Apache-2.0')
  await render(page, 'voice-consent', 'device-model-whisper-base')
  expect(requests).toEqual([])
  await card.getByTestId('device-confirm').click()
  await expect(card.getByTestId('device-ready')).toBeVisible()
  await render(page, 'voice-ready', 'device-model-whisper-base')

  await backToChat(page)
  await page.getByRole('button', { name: 'Dictate', exact: true }).click()
  const listening = page.getByRole('button', { name: 'Listening — tap to finish' })
  await expect(listening).toBeVisible()
  await page.waitForTimeout(900)
  await listening.click()
  await expect(box(page)).toHaveValue(HEARD_ON_DEVICE, { timeout: 30_000 })
  expect(gemini.transcriptions).toHaveLength(0)
  expect(elsewhere.seen).toEqual([])

  // Deleted: the mic goes (no provider takes over).
  await openTab(page, 'Voice')
  await card.getByTestId('device-delete').click()
  await expect(card.getByTestId('device-start')).toBeVisible()
  await backToChat(page)
  await expect(page.getByRole('button', { name: 'Dictate', exact: true })).toHaveCount(0)
})
