import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, BrowserContext, Page } from '@playwright/test'
import { formatBytes } from '../src/i18n/format.ts'
import {
  DEVICE_MODELS,
  WEBGPU_RUNTIME_BYTES,
  modelUrls,
  type DeviceModelId,
} from '../src/device-models/models.ts'
import {
  connectGoogle,
  mockGemini,
  plan,
  sidewaysScroll,
  type GeminiCall,
  type GeminiReply,
} from './providers.ts'
import { expect, test } from './test.ts'
import { tinyByUrl, tinyFiles } from './tiny-models.ts'

/**
 * Pictures ON THIS DEVICE (`generate_image` "On this device"), end to end over the BUILT app: the
 * REAL transformers.js and onnxruntime-web's WebGPU build in the app's GPU worker, on Chromium's
 * SOFTWARE adapter (SwiftShader - the flags #292 used), running a TINY Janus made in the setup
 * (`e2e/tiny-models.ts`: its six parts, 576 image tokens, a striped 384 × 384 picture) served under
 * the catalogue's Hugging Face addresses - no model is downloaded. As in `device-models.spec.ts`,
 * the TEST rewrites the catalogue's sizes and hashes in the scripts this browser is served to the
 * tiny files' (the app has no switch for it). Seen: the Images group of "Models on this device",
 * the consent (size, licence, its use restrictions, the WebGPU runtime) with nothing fetched
 * before the yes, "On this device" offered in Settings → Images only once the model is here, a
 * picture made in the GPU worker and shown in the chat - no image request to the provider, no
 * other host, the runtime from `/app/assets/` only -, its progress line, and Stop on that line.
 * If this Chromium gives no adapter even with SwiftShader, the tests skip themselves and say so.
 * `DIMG_RENDERS=<dir>` writes the renders (dark, 1280 / 390 / 320 px; the real catalogue's sizes
 * where the screen shows them).
 */

const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium'
const RENDERS = process.env.DIMG_RENDERS
const ID: DeviceModelId = 'janus-pro-1b'
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const tinySize = () => [...tinyFiles(ID).values()].reduce((n, b) => n + b.byteLength, 0)
const HF = /^https:\/\/([\w-]+\.)*(huggingface\.co|hf\.co)\//
const DROPPED =
  /Response has been disposed|Target page, context or browser has been closed|Request context disposed|Test ended\.|Test timeout of \d+ms exceeded/

/** A browser with a WebGPU adapter: Chromium's software one, for this file's tests only. */
const gpuBrowser = (playwright: { chromium: { launch: (o: object) => Promise<Browser> } }) =>
  playwright.chromium.launch({
    ...(existsSync(PREINSTALLED_CHROMIUM) ? { executablePath: PREINSTALLED_CHROMIUM } : {}),
    args: [
      '--enable-unsafe-webgpu',
      '--enable-features=Vulkan',
      '--use-angle=swiftshader',
      '--use-webgpu-adapter=swiftshader',
    ],
  })

/** The test's seam: Janus's entries in the served scripts get the tiny files' sizes and hashes. */
const fixtureCatalogue = async (context: BrowserContext, real: boolean) => {
  if (real) return
  const tiny = tinyFiles(ID)
  const swaps = DEVICE_MODELS[ID].files.map((f) => {
    const body = tiny.get(f.path)!
    return {
      from: new RegExp(`bytes:(?:0x[0-9a-f]+|\\d+),sha256:([\`'"])${f.sha256}\\1`, 'g'),
      bytes: body.byteLength,
      hash: sha256(body),
    }
  })
  await context.route(/\/app\/assets\/[^/?#]+\.js$/, async (route) => {
    try {
      const res = await route.fetch()
      let text = await res.text()
      for (const s of swaps)
        text = text.replace(s.from, (_m, q: string) => `bytes:${s.bytes},sha256:${q}${s.hash}${q}`)
      await route.fulfill({ response: res, body: text })
    } catch (err) {
      if (!(err instanceof Error && DROPPED.test(err.message))) throw err
    }
  })
}

/** Hugging Face, as the tiny Janus: every request recorded. */
const hub = async (context: BrowserContext) => {
  const files = tinyByUrl(ID)
  const requests: string[] = []
  await context.route(HF, async (route) => {
    const url = route.request().url()
    requests.push(url)
    try {
      const body = files.get(url)
      if (!body) return await route.fulfill({ status: 404, body: 'not here' })
      await route.fulfill({
        status: 200,
        body: Buffer.from(body),
        headers: { 'content-type': 'application/octet-stream', 'access-control-allow-origin': '*' },
      })
    } catch (err) {
      if (!(err instanceof Error && DROPPED.test(err.message))) throw err
    }
  })
  return { requests }
}

/** The executor makes a picture with generate_image; the answer names the file it made. */
const script = (c: GeminiCall): GeminiReply => {
  if (c.model.includes('image')) return { text: 'no image model may be asked' }
  if (c.stage === 'planner') return plan('Make the picture')
  if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
  if (c.stage === 'executor') {
    const last = c.functionResponses[c.functionResponses.length - 1]
    if (!last)
      return { call: { name: 'generate_image', args: { prompt: 'a red fox in the snow' } } }
    return { text: JSON.stringify(last.response).includes('/media/image-') ? 'Made.' : 'Failed.' }
  }
  const made = /\/media\/image-[\w.-]+\.png/.exec(c.user)?.[0]
  return { text: made ? `Here is your fox: \`${made}\`` : 'The picture could not be made.' }
}

const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const answer = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble').last()
const send = async (page: Page, text: string) => {
  await box(page).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
const openImages = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Images' }).click()
}
const backToChat = (page: Page) => page.getByRole('button', { name: 'Back to the chat' }).click()

const render = async (page: Page, name: string, selector: string) => {
  if (!RENDERS) return
  mkdirSync(RENDERS, { recursive: true })
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await page.locator(selector).last().scrollIntoViewIfNeeded()
    expect(await sidewaysScroll(page), `${name} at ${width}px`).toBeLessThanOrEqual(0)
    await page.screenshot({ path: join(RENDERS, `${name}-${width}.png`) })
  }
  await page.setViewportSize({ width: 1280, height: 900 })
}

const withGpu = async (
  playwright: Parameters<typeof gpuBrowser>[0],
  baseURL: string | undefined,
  run: (page: Page, context: BrowserContext) => Promise<void>,
  opts: { real?: boolean } = {},
) => {
  const browser = await gpuBrowser(playwright)
  const context = await browser.newContext({
    baseURL,
    colorScheme: 'dark',
    serviceWorkers: 'block',
    locale: 'en-US',
    viewport: { width: 1280, height: 900 },
  })
  try {
    await fixtureCatalogue(context, opts.real === true)
    const page = await context.newPage()
    await page.goto('./')
    test.skip(
      !(await page.evaluate(async () => !!(await (navigator as any).gpu?.requestAdapter()))),
      'this browser gives no WebGPU adapter even with SwiftShader',
    )
    await run(page, context)
  } finally {
    await browser.close()
  }
}

test('pictures on this device: the Images group and its consent, nothing fetched before the yes; "On this device" offered once it is here; a picture made on the graphics chip and shown in the chat - nothing sent anywhere for it', async ({
  playwright,
  baseURL,
}) => {
  test.setTimeout(300_000)
  await withGpu(playwright, baseURL, async (page, context) => {
    const origin = new URL(baseURL!).origin
    const { requests } = await hub(context)
    const elsewhere: string[] = []
    const assets: string[] = []
    context.on('request', (r) => {
      const u = r.url()
      if (u.startsWith(`${origin}/app/assets/`)) assets.push(new URL(u).pathname)
      if (u.startsWith(origin) || /^(data|blob):/.test(u) || HF.test(u)) return
      if (u.startsWith('https://generativelanguage.googleapis.com/')) return
      elsewhere.push(u)
    })
    const gemini = await mockGemini(page, script)
    await connectGoogle(page)
    await page.getByRole('button', { name: 'Start chatting' }).click()
    await expect(box(page)).toBeVisible()

    // Settings → Images: Google makes the pictures; "On this device" is NOT offered yet - the
    // model is not here - but its download is, with what it does.
    await openImages(page)
    const select = page.getByTestId('image-provider')
    await expect(select.locator('option')).toHaveText(['Off', 'Google AI'])
    const part = page.getByTestId('image-device')
    await expect(part.getByTestId('image-device-offer')).toContainText(
      'Pictures can also be made on this device, with no provider and nothing sent',
    )
    const card = part.getByTestId(`device-model-${ID}`)
    await card.getByTestId('device-download').click()
    const consent = card.getByTestId('device-consent')
    await expect(consent).toContainText(formatBytes('en-US', tinySize()))
    await expect(consent).toContainText('huggingface.co')
    await expect(consent).toContainText('the descriptions of your pictures are not sent anywhere')
    await expect(consent).toContainText('DeepSeek Model License')
    await expect(consent.getByTestId('device-use-restrictions')).toContainText('Attachment A')
    await expect(consent.getByTestId('device-gpu-runtime')).toContainText(
      `a runtime of its own (${formatBytes('en-US', WEBGPU_RUNTIME_BYTES)})`,
    )
    expect(requests).toEqual([])
    await card.getByTestId('device-consent-ok').click()
    await expect(card.getByTestId('device-ready')).toBeVisible({ timeout: 60_000 })
    expect([...requests].sort()).toEqual(modelUrls(ID).sort())

    // Now offered, and chosen.
    await expect(select.locator('option')).toHaveText([
      'Off',
      'Google AI',
      'On this device · Janus-Pro-1B',
    ])
    await select.selectOption('device')
    await expect(part.getByTestId('image-device-note')).toContainText(
      'Pictures are made by Janus-Pro-1B on this device',
    )
    await expect(page.getByTestId('image-pictures')).toBeVisible()
    await render(page, 'dimg-settings', '[data-testid="image-provider"]')
    await backToChat(page)

    await send(page, 'Make me a picture of a fox')
    // How far it is, while it is made (576 image tokens on the software adapter take a while).
    await expect(page.getByTestId('device-image-progress')).toBeVisible({ timeout: 60_000 })
    await expect(page.getByTestId('device-image-progress')).toContainText(
      /Loading Janus-Pro-1B on this device…|Making the picture on this device: \d+%/,
    )
    await render(page, 'dimg-progress', '[data-testid="device-image-progress"]')
    await expect(answer(page)).toContainText('Here is your fox: ', { timeout: 240_000 })
    await expect(page.getByTestId('device-image-progress')).toHaveCount(0)
    // The executor was told the picture is made here, and the tool gave the file.
    const executor = gemini.calls.find((c) => c.stage === 'executor')!
    expect(executor.system).toContain('The image model of this device (generate_image')
    expect(executor.system).toContain('made on this device by the image model "Janus-Pro-1B"')
    // No image request to the provider; nothing to any other host; the download only, once.
    expect(gemini.calls.filter((c) => c.model.includes('image'))).toEqual([])
    expect(elsewhere).toEqual([])
    expect([...requests].sort()).toEqual(modelUrls(ID).sort())
    // The GPU worker and its gzipped WebAssembly, the app's own; never the CPU runtime's.
    expect(assets.some((a) => /\/device-models-gpu\.worker-[\w-]+\.js$/.test(a))).toBe(true)
    expect(assets.some((a) => /\/ort-wasm-simd-threaded\.asyncify\.wasm-[\w-]+\.gz$/.test(a))).toBe(
      true,
    )
    // The picture: a 384 × 384 PNG in the workspace, shown under the answer.
    const picture = page.locator('.awr-msg--assistant img').last()
    await expect(picture).toBeVisible()
    const size = await picture.evaluate((img: HTMLImageElement) => [
      img.naturalWidth,
      img.naturalHeight,
    ])
    expect(size).toEqual([384, 384])
    await render(page, 'dimg-chat', '.awr-msg--assistant')
  })
})

test('Stop on the progress line stops that picture: its worker ends, the assistant is told it was stopped', async ({
  playwright,
  baseURL,
}) => {
  test.setTimeout(300_000)
  await withGpu(playwright, baseURL, async (page, context) => {
    await hub(context)
    const gemini = await mockGemini(page, script)
    await connectGoogle(page)
    await page.getByRole('button', { name: 'Start chatting' }).click()
    await openImages(page)
    const card = page.getByTestId(`device-model-${ID}`)
    await card.getByTestId('device-download').click()
    await card.getByTestId('device-consent-ok').click()
    await expect(card.getByTestId('device-ready')).toBeVisible({ timeout: 60_000 })
    await page.getByTestId('image-provider').selectOption('device')
    await backToChat(page)
    await send(page, 'Make me a picture of a fox')
    const line = page.getByTestId('device-image-progress')
    await expect(line).toBeVisible({ timeout: 60_000 })
    await line.getByRole('button', { name: 'Stop' }).click()
    await expect(line).toHaveCount(0)
    await expect(answer(page)).toHaveText('The picture could not be made.', { timeout: 60_000 })
    const told = gemini.calls
      .filter((c) => c.stage === 'executor')
      .flatMap((c) => c.functionResponses)
      .find((r) => r.name === 'generate_image')
    expect(JSON.stringify(told?.response)).toContain('[device image stopped]')
  })
})

test('renders: the Images group of "Models on this device" and its consent (the real sizes)', async ({
  playwright,
  baseURL,
}) => {
  test.skip(!RENDERS, 'DIMG_RENDERS=<dir> writes the renders')
  await withGpu(
    playwright,
    baseURL,
    async (page) => {
      await page.getByRole('button', { name: /^Chat on this device/ }).click()
      const setup = page.getByTestId('device-setup')
      await expect(setup).toBeVisible()
      const row = setup.getByTestId(`device-model-${ID}`)
      await expect(row).toBeVisible()
      await render(page, 'dimg-group', `[data-testid="device-model-${ID}"]`)
      await row.getByTestId('device-download').click()
      await expect(row.getByTestId('device-consent')).toBeVisible()
      await render(page, 'dimg-consent', '[data-testid="device-consent"]')
    },
    { real: true },
  )
})
