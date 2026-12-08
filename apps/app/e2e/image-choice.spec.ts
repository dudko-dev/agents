import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, BrowserContext, Page } from '@playwright/test'
import { discPng } from '../tests/helpers/files.ts'
import { WEBLLM_MIN_LIMITS } from '../src/device-chat/gpu.ts'
import { DEVICE_MODELS, modelFileUrl, type DeviceModelId } from '../src/device-models/models.ts'
import { pickImageModel } from '../src/models/image.ts'
import { parseGoogleModels } from '../src/providers/list/google.ts'
import {
  connectGoogle,
  fixture,
  mockGemini,
  plan,
  resultText,
  sidewaysScroll,
  type GeminiCall,
  type GeminiReply,
} from './providers.ts'
import { askAtPicker, expectChosen } from './picker.ts'
import { expect, test } from './test.ts'
import { tinyByUrl, tinyFiles } from './tiny-models.ts'

/**
 * Which image model makes a picture (the capability registry and its policy, over the BUILT app):
 * Settings → Images is Google (Nano Banana), and the person asks for FLUX in words.
 * - FLUX downloaded (stand-in files, a fake adapter with `shader-f16`): generate_image goes to the
 *   device - Google's image model is never asked.
 * - FLUX not downloaded: the tool refuses with the download named, the assistant asks; nothing
 *   is paid for.
 * - FLUX unable to run here (no adapter): it asks, and only the person's click on "Nano Banana"
 *   spends the quota - then the picture is shown under the answer (not an empty card).
 * - A model ON the device that Settings did not choose (a TINY Janus, run for real on SwiftShader),
 *   asked for as "on this device": made there, with its progress line, the picture shown.
 * `IMGC_RENDERS=<dir>` writes the renders (dark, 390 px).
 */

const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium'
test.use({
  launchOptions: {
    ...(existsSync(PREINSTALLED_CHROMIUM) ? { executablePath: PREINSTALLED_CHROMIUM } : {}),
  },
  colorScheme: 'dark',
  serviceWorkers: 'block',
  locale: 'en-US',
})

const RENDERS = process.env.IMGC_RENDERS
const FLUX: DeviceModelId = 'flux2-klein-4b'
const JANUS: DeviceModelId = 'janus-pro-1b'
const NANO_MODEL = pickImageModel('google', parseGoogleModels(fixture('google-models.json')))!.model
const NANO = NANO_MODEL.id
const HF = /^https:\/\/([\w-]+\.)*(huggingface\.co|hf\.co)\//
const DROPPED =
  /Response has been disposed|Target page, context or browser has been closed|Request context disposed|Test ended\.|Test timeout of \d+ms exceeded/
const png64 = Buffer.from(discPng()).toString('base64')
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')

/** The served scripts carry a model's catalogue entries with these files' sizes and hashes. */
const swapCatalogue = async (
  context: BrowserContext,
  id: DeviceModelId,
  files: Map<string, Uint8Array>,
) => {
  const swaps = DEVICE_MODELS[id].files.map((f) => {
    const body = files.get(f.path)!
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

const serveHub = async (context: BrowserContext, byUrl: Map<string, Uint8Array>) =>
  context.route(HF, async (route) => {
    try {
      const body = byUrl.get(route.request().url())
      await route.fulfill(
        body
          ? {
              status: 200,
              body: Buffer.from(body),
              headers: { 'access-control-allow-origin': '*' },
            }
          : { status: 404, body: 'not here' },
      )
    } catch (err) {
      if (!(err instanceof Error && DROPPED.test(err.message))) throw err
    }
  })

const fluxStubs = () =>
  new Map(
    DEVICE_MODELS[FLUX].files.map((f) => [f.path, new TextEncoder().encode(`stand-in ${f.path}`)]),
  )

/** A graphics chip with `shader-f16` and Chrome's 8 GB (FLUX.2 klein is offered). */
const fakeGpu = (page: Page) =>
  page.addInitScript(
    (limits) => {
      const adapter = {
        features: new Set<string>(['shader-f16']),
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
    { ...WEBLLM_MIN_LIMITS },
  )

const ASK = {
  question: 'FLUX is not available here. Which model should make the picture?',
  options: [
    { label: NANO_MODEL.label, description: "Google, paid with your key's image quota" },
    { label: 'Draw it as SVG', description: 'free' },
  ],
}

const last = (c: GeminiCall) => c.functionResponses[c.functionResponses.length - 1]
const asked = (c: GeminiCall) => c.functionResponses.some((r) => r.name === 'ask_user')
const QUOTE_NOT_SAID_GOAL = 'слона в стиле акварели'

/**
 * The scripted chat model: the executor calls generate_image as the person asked; refused, it asks
 * (ask_user); told "Nano Banana", it calls it by its id. The answer names what the tool said.
 */
const script = (c: GeminiCall): GeminiReply => {
  if (c.model.includes('image')) return { image: png64 }
  if (c.stage === 'planner') return plan('Make the picture')
  if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
  if (c.stage === 'executor') {
    const l = last(c)
    if (!l) {
      // What the scripted model makes of the message: the model it names, quoted - or a quote
      // the person never wrote (QUOTE_NOT_SAID), which the tool must refuse.
      const [model, quote] = c.user.includes(QUOTE_NOT_SAID_GOAL)
        ? [`google/${NANO}`, 'через Nano Banana']
        : c.user.includes('на этом устройстве')
          ? [`device:${JANUS}`, 'на этом устройстве']
          : [`device:${FLUX}`, 'через flux']
      return {
        call: {
          name: 'generate_image',
          args: { prompt: 'an elephant', model, choice: 'user-named', quote },
        },
      }
    }
    const told = resultText(l)
    if (l.name === 'generate_image' && !/"madeBy"/.test(told) && !asked(c))
      return { call: { name: 'ask_user', args: ASK } }
    if (l.name === 'ask_user' && told.includes(NANO_MODEL.label))
      return {
        call: {
          name: 'generate_image',
          args: { prompt: 'an elephant', model: `google/${NANO}`, choice: 'user-picked' },
        },
      }
    return { text: told.includes('"madeBy"') ? 'Made.' : 'Not made.' }
  }
  const made = /\/media\/image-[\w.-]+\.png/.exec(c.user)?.[0]
  const by = /made by ([^(]+) \(/.exec(c.user)?.[1]?.trim()
  return { text: made ? `Here is your elephant, made by ${by}: \`${made}\`` : 'No picture yet.' }
}

const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const answer = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble').last()
const send = async (page: Page, text: string) => {
  await box(page).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
const start = async (page: Page) => {
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(box(page)).toBeVisible()
}
const imageCalls = (calls: GeminiCall[]) => calls.filter((c) => c.model.includes('image'))
const toolResults = (calls: GeminiCall[], name: string) =>
  calls
    .filter((c) => c.stage === 'executor')
    .flatMap((c) => c.functionResponses)
    .filter((r) => r.name === name)
    .map(resultText)

const render = async (page: Page, name: string, selector: string) => {
  if (!RENDERS) return
  mkdirSync(RENDERS, { recursive: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator(selector).last().scrollIntoViewIfNeeded()
  expect(await sidewaysScroll(page), `${name} at 390px`).toBeLessThanOrEqual(0)
  await page.screenshot({ path: join(RENDERS, `${name}-390.png`) })
  await page.setViewportSize({ width: 1280, height: 900 })
}

/**
 * Download FLUX (stand-ins) at Settings → Images' picker (#368: picked there, its consent there),
 * then Settings put back on Google: FLUX is on the device but not the default.
 */
const downloadFlux = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Images' }).click()
  const card = await askAtPicker(page, 'image', FLUX)
  await card.getByTestId('device-consent-ok').click()
  await expectChosen(page, 'image', FLUX)
  await page.getByTestId('image-provider').selectOption('google')
  await expect(page.getByTestId('image-provider')).toHaveValue('google')
  await page.getByRole('button', { name: 'Back to the chat' }).click()
}

test('"через flux" with FLUX downloaded: generate_image goes to the device, Google is never asked for a picture', async ({
  page,
  context,
}) => {
  const stubs = fluxStubs()
  await swapCatalogue(context, FLUX, stubs)
  await serveHub(
    context,
    new Map(DEVICE_MODELS[FLUX].files.map((f) => [modelFileUrl(FLUX, f.path), stubs.get(f.path)!])),
  )
  await fakeGpu(page)
  const gemini = await mockGemini(page, script)
  await start(page)
  await downloadFlux(page)
  await send(page, 'картинку велика создай через flux')
  await expect(answer(page)).toBeVisible({ timeout: 60_000 })
  await expect.poll(() => toolResults(gemini.calls, 'generate_image').length).toBeGreaterThan(0)
  // The device ran it (the stand-in files cannot make a picture: the device's own failure).
  expect(toolResults(gemini.calls, 'generate_image')[0]).toContain('[device image')
  expect(imageCalls(gemini.calls)).toEqual([])
  // The planner and the executor saw the models as they are now.
  const executor = gemini.calls.find((c) => c.stage === 'executor')!
  expect(executor.user).toContain(
    'device:flux2-klein-4b - FLUX.2 klein 4B: on this device, free, ready',
  )
})

test('"через flux" with FLUX NOT downloaded: refused with the download named, the assistant asks - nothing paid', async ({
  page,
}) => {
  await fakeGpu(page)
  const gemini = await mockGemini(page, script)
  await start(page)
  await send(page, 'картинку велика создай через flux')
  const card = page.locator('.awr-question')
  await expect(card).toBeVisible({ timeout: 60_000 })
  expect(toolResults(gemini.calls, 'generate_image')[0]).toMatch(
    /not downloaded.*Settings → Images/,
  )
  expect(imageCalls(gemini.calls)).toEqual([])
  await card.getByRole('button', { name: /Draw it as SVG/ }).click()
  await expect(answer(page)).toHaveText('No picture yet.', { timeout: 60_000 })
  expect(imageCalls(gemini.calls)).toEqual([])
})

test('FLUX cannot run here: the assistant asks, and only the click on "Nano Banana" spends the quota; the picture shows', async ({
  page,
}) => {
  // The default headless browser: no WebGPU adapter - FLUX is listed but cannot run.
  const gemini = await mockGemini(page, script)
  await start(page)
  await send(page, 'картинку велика создай через flux')
  const card = page.locator('.awr-question')
  await expect(card).toBeVisible({ timeout: 60_000 })
  expect(toolResults(gemini.calls, 'generate_image')[0]).toMatch(/ask_user/)
  expect(imageCalls(gemini.calls)).toEqual([])
  await render(page, 'imgc-ask-flux-missing', '.awr-question')
  await card.getByRole('button', { name: new RegExp(NANO_MODEL.label) }).click()
  await expect(answer(page)).toContainText('made by Nano Banana', { timeout: 60_000 })
  expect(imageCalls(gemini.calls)).toHaveLength(1)
  // The picture under the answer: drawn, not an empty card.
  const picture = page.locator('.awr-msg--assistant img').last()
  await expect(picture).toBeVisible()
  expect(await picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  await render(page, 'imgc-picture-shown', '.awr-msg--assistant')
})

test('a quote the person never wrote: the paid model is refused, nothing is spent', async ({
  page,
}) => {
  const gemini = await mockGemini(page, script)
  await start(page)
  // Settings on FLUX would make Nano Banana a substitute; here the default is Nano Banana itself,
  // and the model still claims the person named it - in words they did not write.
  await send(page, `картинку ${QUOTE_NOT_SAID_GOAL}`)
  await expect(page.locator('.awr-question')).toBeVisible({ timeout: 60_000 })
  expect(toolResults(gemini.calls, 'generate_image')[0]).toContain(
    'is not in what the person wrote',
  )
  expect(imageCalls(gemini.calls)).toEqual([])
})

/** A browser with a WebGPU adapter: Chromium's software one (as `device-images.spec.ts`). */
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

test('"на этом устройстве" with a model downloaded but not chosen in Settings: made on the device, its progress line, the picture shown', async ({
  playwright,
  baseURL,
}) => {
  test.setTimeout(300_000)
  const browser = await gpuBrowser(playwright)
  try {
    const context = await browser.newContext({
      baseURL,
      colorScheme: 'dark',
      serviceWorkers: 'block',
      locale: 'en-US',
      viewport: { width: 1280, height: 900 },
    })
    await swapCatalogue(context, JANUS, tinyFiles(JANUS))
    await serveHub(context, tinyByUrl(JANUS))
    const page = await context.newPage()
    await page.goto('./')
    test.skip(
      !(await page.evaluate(async () => !!(await (navigator as any).gpu?.requestAdapter()))),
      'this browser gives no WebGPU adapter even with SwiftShader',
    )
    const gemini = await mockGemini(page, script)
    await connectGoogle(page)
    await page.getByRole('button', { name: 'Start chatting' }).click()
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('tab', { name: 'Images' }).click()
    // Downloaded at the picker (#368), then Settings put back on Google: here, not chosen.
    const card = await askAtPicker(page, 'image', JANUS)
    await card.getByTestId('device-consent-ok').click()
    await expectChosen(page, 'image', JANUS, 60_000)
    await page.getByTestId('image-provider').selectOption('google')
    await expect(page.getByTestId('image-provider')).toHaveValue('google')
    await page.getByRole('button', { name: 'Back to the chat' }).click()
    await send(page, 'нарисуй слона на этом устройстве')
    const line = page.getByTestId('device-image-progress')
    await expect(line).toBeVisible({ timeout: 60_000 })
    await expect(line.getByRole('button', { name: 'Stop' })).toBeVisible()
    await render(page, 'imgc-device-progress', '[data-testid="device-image-progress"]')
    await expect(answer(page)).toContainText('made by Janus-Pro-1B', { timeout: 240_000 })
    expect(imageCalls(gemini.calls)).toEqual([])
    const picture = page.locator('.awr-msg--assistant img').last()
    await expect(picture).toBeVisible()
    expect(await picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(384)
    await render(page, 'imgc-device-picture', '.awr-msg--assistant')
  } finally {
    await browser.close()
  }
})
