import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, BrowserContext, Page } from '@playwright/test'
import { formatBytes } from '../src/i18n/format.ts'
import { DEVICE_MODELS, modelUrls, type DeviceModelId } from '../src/device-models/models.ts'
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
 * A voice of your own ON THIS DEVICE, end to end over the BUILT app: the REAL transformers.js and
 * onnxruntime-web's WebGPU build in the app's GPU worker, on Chromium's SOFTWARE adapter
 * (SwiftShader), running a TINY Chatterbox made in the setup (`e2e/tiny-models.ts`) under the
 * catalogue's Hugging Face addresses - the TEST rewrites the served catalogue's sizes and hashes
 * to the tiny files' (as `device-models.spec.ts`). Seen: Chatterbox's consent (size, licence,
 * English only) with nothing fetched before the yes; a voice made from the person's own clip,
 * chosen in Settings, under the one instruction line - the clip kept on this device and sent
 * nowhere; "Your voice on this device" under Read aloud; Listen on an English answer read by the
 * GPU worker (not the device's speech synthesis), nothing sent anywhere for it.
 * `DVOICE_RENDERS=<dir>` writes the renders (dark, 1280 / 390 / 320 px).
 */

const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium'
const RENDERS = process.env.DVOICE_RENDERS
const ID: DeviceModelId = 'chatterbox'
const HF = /^https:\/\/([\w-]+\.)*(huggingface\.co|hf\.co)\//
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const tinySize = () => [...tinyFiles(ID).values()].reduce((n, b) => n + b.byteLength, 0)
const DROPPED =
  /Response has been disposed|Target page, context or browser has been closed|Request context disposed|Test ended\.|Test timeout of \d+ms exceeded/

/** Two seconds of a tone as a WAV: the person's "clip". */
const clipWav = (): Buffer => {
  const rate = 24_000
  const n = rate * 2
  const b = Buffer.alloc(44 + n * 2)
  b.write('RIFF', 0)
  b.writeUInt32LE(36 + n * 2, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(1, 22)
  b.writeUInt32LE(rate, 24)
  b.writeUInt32LE(rate * 2, 28)
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 20) * 8000), 44 + i * 2)
  return b
}

const script = (c: GeminiCall): GeminiReply => {
  if (c.stage === 'planner') return plan('Answer')
  if (c.stage === 'executor') return { text: 'ok' }
  if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
  return { text: 'Hello there, my friend.' }
}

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

test('your voice on this device: consent, a voice made from your clip and kept here, Listen reads an English answer in it on the graphics chip - nothing sent anywhere', async ({
  playwright,
  baseURL,
}) => {
  test.setTimeout(300_000)
  const browser: Browser = await playwright.chromium.launch({
    ...(existsSync(PREINSTALLED_CHROMIUM) ? { executablePath: PREINSTALLED_CHROMIUM } : {}),
    args: [
      '--enable-unsafe-webgpu',
      '--enable-features=Vulkan',
      '--use-angle=swiftshader',
      '--use-webgpu-adapter=swiftshader',
      '--autoplay-policy=no-user-gesture-required',
    ],
  })
  const context: BrowserContext = await browser.newContext({
    baseURL,
    colorScheme: 'dark',
    serviceWorkers: 'block',
    locale: 'en-US',
    viewport: { width: 1280, height: 900 },
  })
  try {
    const origin = new URL(baseURL!).origin
    // The seam: the catalogue's sizes and hashes in the served scripts are the tiny files'.
    const tiny = tinyFiles(ID)
    const swaps = DEVICE_MODELS[ID].files.map((f) => ({
      from: new RegExp(`bytes:(?:0x[0-9a-f]+|\\d+),sha256:([\`'"])${f.sha256}\\1`, 'g'),
      bytes: tiny.get(f.path)!.byteLength,
      hash: sha256(tiny.get(f.path)!),
    }))
    await context.route(/\/app\/assets\/[^/?#]+\.js$/, async (route) => {
      try {
        const res = await route.fetch()
        let text = await res.text()
        for (const s of swaps)
          text = text.replace(
            s.from,
            (_m, q: string) => `bytes:${s.bytes},sha256:${q}${s.hash}${q}`,
          )
        await route.fulfill({ response: res, body: text })
      } catch (err) {
        if (!(err instanceof Error && DROPPED.test(err.message))) throw err
      }
    })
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
          headers: { 'content-type': 'application/octet-stream' },
        })
      } catch (err) {
        if (!(err instanceof Error && DROPPED.test(err.message))) throw err
      }
    })
    const elsewhere: string[] = []
    const assets: string[] = []
    context.on('request', (r) => {
      const u = r.url()
      if (u.startsWith(`${origin}/app/assets/`)) assets.push(new URL(u).pathname)
      if (u.startsWith(origin) || /^(data|blob):/.test(u) || HF.test(u)) return
      if (u.startsWith('https://generativelanguage.googleapis.com/')) return
      elsewhere.push(u)
    })
    const page = await context.newPage()
    // The device's own speech synthesis, counted: an English answer must not go to it.
    await page.addInitScript(() => {
      const w = window as unknown as { __synth: number }
      w.__synth = 0
      const real = window.speechSynthesis?.speak?.bind(window.speechSynthesis)
      if (real)
        window.speechSynthesis.speak = (u: SpeechSynthesisUtterance) => {
          w.__synth++
          real(u)
        }
    })
    const gemini = await mockGemini(page, script)
    await page.goto('./')
    test.skip(
      !(await page.evaluate(async () => !!(await (navigator as any).gpu?.requestAdapter()))),
      'this browser gives no WebGPU adapter even with SwiftShader',
    )
    await connectGoogle(page)
    await page.getByRole('button', { name: 'Start chatting' }).click()
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('tab', { name: 'Voice' }).click()

    const part = page.getByTestId('device-voices')
    await expect(part).toContainText('Your voice on this device')
    const card = part.getByTestId(`device-model-${ID}`)
    await card.getByTestId('device-download').click()
    const consent = card.getByTestId('device-consent')
    await expect(consent).toContainText(formatBytes('en-US', tinySize()))
    await expect(consent).toContainText('your clip and the text it reads are not sent anywhere')
    await expect(consent).toContainText('English only')
    await expect(consent).toContainText('MIT')
    await render(page, 'dvoice-consent', '[data-testid="device-consent"]')
    expect(requests).toEqual([])
    await card.getByTestId('device-consent-ok').click()
    await expect(card.getByTestId('device-ready')).toBeVisible({ timeout: 60_000 })
    expect([...requests].sort()).toEqual(modelUrls(ID).sort())

    // The person's own clip, chosen here, under the one instruction line - kept here only.
    await expect(part.getByTestId('device-voice-consent')).toHaveText(
      'Use only your own voice, or one whose speaker has allowed you to copy it.',
    )
    await part.getByTestId('device-voice-name').fill('Me')
    await part
      .getByTestId('device-voice-file')
      .setInputFiles({ name: 'me.wav', mimeType: 'audio/wav', buffer: clipWav() })
    await expect(part.getByTestId('device-voice-clip')).toContainText('It stays on this device')
    await part.getByTestId('device-voice-make').click()
    await expect(part.getByTestId('device-voice-said')).toContainText('The voice Me is ready')
    // Chosen to read aloud.
    const engine = page.getByTestId('read-engine')
    await engine.getByLabel('Your voice on this device').check()
    await expect(page.getByTestId('clone-voice')).toHaveValue('Me')
    await expect(page.getByTestId('clone-note')).toContainText('Me reads English on this device')
    await render(page, 'dvoice-settings', '[data-testid="device-voices"]')
    await page.getByRole('button', { name: 'Back to the chat' }).click()

    await page.getByRole('textbox', { name: 'Message' }).fill('Say hello')
    await page.getByRole('button', { name: 'Send' }).click()
    const answer = page.locator('.awr-msg--assistant').last()
    await expect(answer.locator('.awr-msg__bubble')).toHaveText('Hello there, my friend.')
    await answer.getByRole('button', { name: 'Listen' }).click()
    // Made on the graphics chip, then PLAYED: Pause shows only while the audio plays.
    await expect(answer.getByRole('button', { name: 'Pause' })).toBeVisible({ timeout: 120_000 })
    await render(page, 'dvoice-listen', '.awr-msg--assistant')
    await expect(answer.getByRole('button', { name: 'Listen' })).toBeVisible({ timeout: 60_000 })
    expect(await page.evaluate(() => (window as unknown as { __synth: number }).__synth)).toBe(0)
    await expect(page.getByText('could not read', { exact: false })).toHaveCount(0)
    // Read by the GPU worker; nothing to any other host, the download only once, no provider TTS.
    expect(assets.some((a) => /\/device-models-gpu\.worker-[\w-]+\.js$/.test(a))).toBe(true)
    expect(elsewhere).toEqual([])
    expect([...requests].sort()).toEqual(modelUrls(ID).sort())
    expect(gemini.calls.filter((c) => /tts/.test(c.model))).toEqual([])
  } finally {
    await browser.close()
  }
})
