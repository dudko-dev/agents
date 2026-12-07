import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserContext, Page } from '@playwright/test'
import { WEBLLM_MIN_LIMITS } from '../src/device-chat/gpu.ts'
import { formatBytes } from '../src/i18n/format.ts'
import {
  DEVICE_MODELS,
  KOKORO_G2P_BYTES,
  RUNTIME_BYTES,
  WEBGPU_RUNTIME_BYTES,
  modelBytes,
  modelFileUrl,
  modelUrls,
} from '../src/device-models/models.ts'
import { connectGoogle, mockGemini, plan, sidewaysScroll, type GeminiCall } from './providers.ts'
import { expect, test } from './test.ts'

/**
 * Reading aloud with a model on this device in a voice of its own (Supertonic 3), in "Models on
 * this device" and Settings → Voice: its row (31 languages, the licence), the consent with the use
 * restrictions of OpenRAIL-M, nothing fetched before the yes; once downloaded, "A voice model on
 * this device" in "Read by", its voices, the note. Downloads are of STAND-INS through the same
 * seam as the speech-to-text spec; nothing runs them - the adapter ran on the real runtime in Node
 * (`tests/device-tts.test.ts`). `T0_RENDERS=<dir>` writes the renders (`t0-tts-*`).
 *
 * (The speech-to-text models of the T0 wave in "Models on this device" and Settings → Voice, over
 * the BUILT app: every one a row of its own with its languages ("English only" or the list), its
 * licence (Parakeet's CC-BY attribution on the row and in the consent), its graphics memory where
 * it is heavy; the ones for the graphics chip only where WebGPU gives an adapter, Granite only with
 * `shader-f16`, the heaviest only where the browser says the memory; nothing fetched before the
 * yes; Voice's picker lists the models ON the device, the others in the list under it.
 *
 * Downloads are of STAND-INS: a few bytes per file, which the test's seam (`stubCatalogue`, as
 * `device-models.spec.ts`' `fixtureCatalogue`) writes into the catalogue this browser is served -
 * the real guards check them. Nothing runs them: the adapters themselves ran on the real runtime
 * in Node (`tests/device-stt.test.ts` says which). `T0_RENDERS=<dir>` writes the renders, dark,
 * at 1280 / 390 / 320 px.
 */

const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium'
test.use({
  launchOptions: {
    ...(existsSync(PREINSTALLED_CHROMIUM) ? { executablePath: PREINSTALLED_CHROMIUM } : {}),
  },
  colorScheme: 'dark',
  serviceWorkers: 'block',
  locale: 'en-US',
  ...(process.env.T0_RENDERS || process.env.T1_RENDERS || process.env.T2_RENDERS
    ? { deviceScaleFactor: 2 }
    : {}),
})

const RENDERS = process.env.T0_RENDERS || process.env.T1_RENDERS || process.env.T2_RENDERS
const STUBBED = [
  'supertonic-3',
  'kokoro-82m-en',
  'qwen3-tts-0.6b',
  'voxcpm2',
  'kitten-tts-2-mini-en',
  'phonon-31m-en',
] as const
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const stub = (path: string) => new TextEncoder().encode(`stand-in for ${path}`)
const stubSize = (id: (typeof STUBBED)[number]) =>
  DEVICE_MODELS[id].files.reduce((n, f) => n + stub(f.path).byteLength, 0)

/** The test's seam: the two models' catalogue entries given the stand-ins' sizes and hashes. */
const stubCatalogue = async (context: BrowserContext) => {
  const swaps = STUBBED.flatMap((id) =>
    DEVICE_MODELS[id].files.map((f) => ({
      from: new RegExp(`bytes:(?:0x[0-9a-f]+|\\d+(?:e\\d+)?),sha256:([\`'"])${f.sha256}\\1`, 'g'),
      bytes: stub(f.path).byteLength,
      hash: sha256(stub(f.path)),
    })),
  )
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

/** Hugging Face, as the stand-ins: every request recorded. */
const hub = async (context: BrowserContext) => {
  const files = new Map(
    STUBBED.flatMap((id) =>
      DEVICE_MODELS[id].files.map((f) => [modelFileUrl(id, f.path), stub(f.path)] as const),
    ),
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

/** A fake WebGPU adapter (and the device's memory as the browser says it - `null`: unsaid). */
const fakeGpu = (page: Page, { f16 = true, memory = 8 as number | null } = {}) =>
  page.addInitScript(
    ({ f16, memory, limits }) => {
      const adapter = {
        features: new Set(f16 ? ['shader-f16'] : []),
        limits: { ...limits, maxBufferSize: 4 * 1024 ** 3 },
      }
      Object.defineProperty(Navigator.prototype, 'gpu', {
        get: () => ({ requestAdapter: async () => adapter }),
        configurable: true,
      })
      Object.defineProperty(Navigator.prototype, 'deviceMemory', {
        get: () => memory ?? undefined,
        configurable: true,
      })
    },
    { f16, memory, limits: { ...WEBLLM_MIN_LIMITS } },
  )

const script = (c: GeminiCall) =>
  c.stage === 'planner'
    ? plan('Answer')
    : c.stage === 'replanner'
      ? { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
      : { text: 'ok' }

const startVoice = async (page: Page) => {
  await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Voice' }).click()
  await page.getByTestId('stt-engine').getByLabel('On this device').check()
}

const render = async (page: Page, name: string, testId: string, fullPage = false) => {
  if (!RENDERS) return
  mkdirSync(RENDERS, { recursive: true })
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await page.getByTestId(testId).first().scrollIntoViewIfNeeded()
    expect(await sidewaysScroll(page), `${name} at ${width}px`).toBeLessThanOrEqual(0)
    // A later wave's render (`t1-…`) keeps its own name.
    const file = /^t[12]-/.test(name) ? name : `t0-tts-${name}`
    await page.screenshot({ path: join(RENDERS, `${file}-${width}.png`), fullPage })
  }
  await page.setViewportSize({ width: 1280, height: 900 })
}

test('Supertonic 3: its row and consent (the use restrictions), nothing before the yes; downloaded, it reads aloud in a voice of its own', async ({
  page,
  context,
}) => {
  await stubCatalogue(context)
  const requests = await hub(context)
  await startVoice(page)
  // Read aloud by the device's voice until a voice model is here: no "voice model" choice yet.
  await expect(page.locator('input[name="read-engine"][value="model"]')).toHaveCount(0)
  const more = page.getByTestId('tts-device-more')
  await more.locator('summary').click()
  const row = more.getByTestId('device-model-supertonic-3')
  await expect(row).toContainText('Supertonic 3')
  await expect(row).toContainText('Languages: English, Korean, Japanese')
  await expect(row).toContainText('OpenRAIL-M')
  await row.getByTestId('device-download').click()
  const consent = row.getByTestId('device-consent')
  await expect(consent).toContainText(formatBytes('en-US', stubSize('supertonic-3')))
  await expect(consent).toContainText('the text it reads is not sent anywhere')
  await expect(consent.getByTestId('device-use-restrictions')).toContainText(
    'impersonating someone without their consent',
  )
  expect(requests).toEqual([])
  await row.getByTestId('device-consent-ok').click()
  await expect(row.getByTestId('device-ready')).toBeVisible()
  expect([...requests].sort()).toEqual(modelUrls('supertonic-3').sort())

  // Now it is offered: chosen, its voices and its note.
  const choice = page.locator('input[name="read-engine"][value="model"]')
  await expect(choice).toHaveCount(1)
  await choice.check()
  await expect(page.getByTestId('read-model')).toHaveValue('supertonic-3')
  const voices = page.getByTestId('read-model-voice')
  await expect(voices.locator('option')).toHaveCount(10)
  await voices.selectOption('M2')
  await expect(voices).toHaveValue('M2')
  await expect(page.getByTestId('read-model-note')).toContainText(
    'Supertonic 3 reads on this device in the voice chosen',
  )
  await render(page, 'voice', 'voice', true)
  // Kept across a reload (the setting), still only while the model is here.
  await page.reload()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Voice' }).click()
  await expect(page.locator('input[name="read-engine"][value="model"]')).toBeChecked()
  await expect(page.getByTestId('read-model-voice')).toHaveValue('M2')
})

test('Models on this device: the Text to speech group lists Supertonic 3 (renders)', async ({
  page,
  context,
}) => {
  await context.route(/^https:\/\/([\w-]+\.)*(huggingface\.co|hf\.co)\//, () => {
    /* never answered */
  })
  await fakeGpu(page)
  await page.goto('./')
  await page.getByRole('button', { name: /^Chat on this device/ }).click()
  const group = page.getByTestId('device-group-text-to-speech')
  await expect(group.getByTestId('device-model-supertonic-3')).toContainText('OpenRAIL-M')
  await render(page, 'screen', 'device-group-text-to-speech')
  // Its consent with the real size, the use restrictions before the yes.
  const row = group.getByTestId('device-model-supertonic-3')
  await row.getByTestId('device-download').click()
  await expect(row.getByTestId('device-consent')).toContainText(
    formatBytes('en-US', modelBytes('supertonic-3')),
  )
  await expect(row.getByTestId('device-use-restrictions')).toBeVisible()
  await render(page, 'consent', 'device-group-text-to-speech')
})

test('Kokoro-82M (English): English only on its row, its consent says the phoneme data from this site; downloaded, its English voices by name', async ({
  page,
  context,
}) => {
  await stubCatalogue(context)
  const requests = await hub(context)
  await startVoice(page)
  const more = page.getByTestId('tts-device-more')
  await more.locator('summary').click()
  const row = more.getByTestId('device-model-kokoro-82m-en')
  await expect(row).toContainText('English only')
  await expect(row).toContainText('Apache-2.0')
  await row.getByTestId('device-download').click()
  const consent = row.getByTestId('device-consent')
  // The runtime it loads from this site: the models' runtime and Kokoro's phoneme data.
  await expect(consent).toContainText(
    `Its runtime (${formatBytes('en-US', RUNTIME_BYTES + KOKORO_G2P_BYTES)}) comes from this site`,
  )
  expect(requests).toEqual([])
  await row.getByTestId('device-consent-ok').click()
  await expect(row.getByTestId('device-ready')).toBeVisible()
  expect([...requests].sort()).toEqual(modelUrls('kokoro-82m-en').sort())
  await page.locator('input[name="read-engine"][value="model"]').check()
  const model = page.getByTestId('read-model')
  await expect(model.locator('option')).toHaveText(['Kokoro-82M (English)'])
  const voices = page.getByTestId('read-model-voice')
  await expect(voices.locator('option')).toHaveCount(28)
  await expect(voices.locator('option').first()).toHaveText('Heart · American English')
  await expect(voices.locator('option', { hasText: 'George' })).toHaveText(
    'George · British English',
  )
  await render(page, 'kokoro-voice', 'voice', true)
})

test('Kitten TTS 2 Mini (English): English only on its row, its consent says the phoneme data from this site; exactly its pinned files after the yes; its eleven voices by name', async ({
  page,
  context,
}) => {
  await stubCatalogue(context)
  const requests = await hub(context)
  await startVoice(page)
  const more = page.getByTestId('tts-device-more')
  await more.locator('summary').click()
  const row = more.getByTestId('device-model-kitten-tts-2-mini-en')
  await expect(row).toContainText('English only')
  await expect(row).toContainText('Apache-2.0')
  await row.getByTestId('device-download').click()
  const consent = row.getByTestId('device-consent')
  await expect(consent).toContainText(formatBytes('en-US', stubSize('kitten-tts-2-mini-en')))
  // The runtime it loads from this site: the models' runtime and misaki-js's phoneme data.
  await expect(consent).toContainText(
    `Its runtime (${formatBytes('en-US', RUNTIME_BYTES + KOKORO_G2P_BYTES)}) comes from this site`,
  )
  await render(page, 't2-kitten-tts-consent', 'device-consent')
  expect(requests).toEqual([])
  await row.getByTestId('device-consent-ok').click()
  await expect(row.getByTestId('device-ready')).toBeVisible()
  expect([...requests].sort()).toEqual(modelUrls('kitten-tts-2-mini-en').sort())
  await render(page, 't2-kitten-tts-ready', 'device-model-kitten-tts-2-mini-en')
  await page.locator('input[name="read-engine"][value="model"]').check()
  const model = page.getByTestId('read-model')
  await expect(model.locator('option')).toHaveText(['Kitten TTS 2 Mini (English)'])
  const voices = page.getByTestId('read-model-voice')
  await expect(voices.locator('option')).toHaveCount(11)
  await expect(voices.locator('option').first()).toHaveText('Eleanor · American English')
  await expect(voices.locator('option').last()).toHaveText('Danny · American English')
  await render(page, 't2-kitten-tts-voice', 'voice', true)
})

test('Phonon 31M (English): English only, Apache-2.0, no phoneme data; exactly its pinned files - its 25 voices among them - after the yes; its voices by name and accent', async ({
  page,
  context,
}) => {
  await stubCatalogue(context)
  const requests = await hub(context)
  await startVoice(page)
  const more = page.getByTestId('tts-device-more')
  await more.locator('summary').click()
  const row = more.getByTestId('device-model-phonon-31m-en')
  await expect(row).toContainText('English only')
  await expect(row).toContainText('Apache-2.0')
  await row.getByTestId('device-download').click()
  const consent = row.getByTestId('device-consent')
  await expect(consent).toContainText(formatBytes('en-US', stubSize('phonon-31m-en')))
  // No phoneme data: the models' runtime alone.
  await expect(consent).toContainText(`Its runtime (${formatBytes('en-US', RUNTIME_BYTES)})`)
  await render(page, 't2-phonon-consent', 'device-consent')
  expect(requests).toEqual([])
  await row.getByTestId('device-consent-ok').click()
  await expect(row.getByTestId('device-ready')).toBeVisible()
  expect([...requests].sort()).toEqual(modelUrls('phonon-31m-en').sort())
  expect(requests.filter((u) => u.includes('/voices/'))).toHaveLength(25)
  await render(page, 't2-phonon-ready', 'device-model-phonon-31m-en')
  await page.locator('input[name="read-engine"][value="model"]').check()
  await expect(page.getByTestId('read-model').locator('option')).toHaveText([
    'Phonon 31M (English)',
  ])
  const voices = page.getByTestId('read-model-voice')
  await expect(voices.locator('option')).toHaveCount(25)
  await expect(voices.locator('option').first()).toHaveText('Zoey · American English')
  await expect(voices.locator('option', { hasText: 'Elodie' })).toHaveText(
    'Elodie-Rose · British English',
  )
  await render(page, 't2-phonon-voice', 'voice', true)
})

test('Qwen3-TTS 0.6B: only with a graphics chip; its ten languages and licence on the row; its files from both pinned repositories after the yes; its nine speakers by name', async ({
  page,
  context,
}) => {
  await stubCatalogue(context)
  const requests = await hub(context)
  await fakeGpu(page, { f16: false })
  await startVoice(page)
  const more = page.getByTestId('tts-device-more')
  await more.locator('summary').click()
  const row = more.getByTestId('device-model-qwen3-tts-0.6b')
  await expect(row).toContainText('Qwen3-TTS 0.6B')
  await expect(row).toContainText('Apache-2.0')
  await expect(row).toContainText('Languages: English, Chinese, Japanese, Korean')
  await row.getByTestId('device-download').click()
  const consent = row.getByTestId('device-consent')
  await expect(consent).toContainText(formatBytes('en-US', stubSize('qwen3-tts-0.6b')))
  await expect(consent).toContainText(formatBytes('en-US', WEBGPU_RUNTIME_BYTES))
  await render(page, 'qwen-consent', 'tts-device-more')
  expect(requests, 'nothing fetched before the yes').toEqual([])
  await row.getByTestId('device-consent-ok').click()
  await expect(row.getByTestId('device-ready')).toBeVisible()
  const urls = modelUrls('qwen3-tts-0.6b')
  expect([...requests].sort()).toEqual([...urls].sort())
  // The speech decoder from the codec's own repository, at its pinned commit.
  expect(
    urls.filter((u) => u.includes('/Qwen3-TTS-Tokenizer-12Hz-ONNX-WebGPU/resolve/')),
  ).toHaveLength(1)
  await page.locator('input[name="read-engine"][value="model"]').check()
  await page.getByTestId('read-model').selectOption('qwen3-tts-0.6b')
  const voices = page.getByTestId('read-model-voice')
  await expect(voices.locator('option')).toHaveCount(9)
  await expect(voices.locator('option').first()).toHaveText('Ryan · English')
  await expect(voices.locator('option', { hasText: 'Uncle Fu' })).toHaveText('Uncle Fu · Chinese')
  await expect(voices.locator('option', { hasText: 'Sohee' })).toHaveText('Sohee · Korean')
  await render(page, 'qwen-voice', 'voice', true)
})

test('Qwen3-TTS 0.6B is not offered without a graphics chip', async ({ page, context }) => {
  await context.route(/^https:\/\/([\w-]+\.)*(huggingface\.co|hf\.co)\//, () => {
    /* never answered */
  })
  await startVoice(page)
  const more = page.getByTestId('tts-device-more')
  await more.locator('summary').click()
  await expect(more.getByTestId('device-model-supertonic-3')).toBeVisible()
  await expect(more.getByTestId('device-model-qwen3-tts-0.6b')).toHaveCount(0)
})

test('VoxCPM2: only with a graphics chip; its 30 languages, licence and memory on the row; exactly its pinned files after the yes; its four designed voices', async ({
  page,
  context,
}) => {
  await stubCatalogue(context)
  const requests = await hub(context)
  await fakeGpu(page, { f16: false })
  await startVoice(page)
  const more = page.getByTestId('tts-device-more')
  await more.locator('summary').click()
  const row = more.getByTestId('device-model-voxcpm2')
  await expect(row).toContainText('VoxCPM2')
  await expect(row).toContainText('Apache-2.0')
  await expect(row).toContainText('Languages: English, Chinese, Arabic')
  await expect(row).toContainText('2 GB')
  await row.getByTestId('device-download').click()
  const consent = row.getByTestId('device-consent')
  await expect(consent).toContainText(formatBytes('en-US', stubSize('voxcpm2')))
  await render(page, 't1-voxcpm2-consent', 'device-consent')
  expect(requests, 'nothing fetched before the yes').toEqual([])
  await row.getByTestId('device-consent-ok').click()
  await expect(row.getByTestId('device-ready')).toBeVisible()
  expect([...requests].sort()).toEqual([...modelUrls('voxcpm2')].sort())
  await render(page, 't1-voxcpm2-ready', 'device-model-voxcpm2')
  await page.locator('input[name="read-engine"][value="model"]').check()
  await page.getByTestId('read-model').selectOption('voxcpm2')
  const voices = page.getByTestId('read-model-voice')
  await expect(voices.locator('option')).toHaveText(['F1', 'F2', 'M1', 'M2'])
  await render(page, 't1-voxcpm2-voice', 'voice', true)
})

test('VoxCPM2 is not offered without a graphics chip', async ({ page, context }) => {
  await context.route(/^https:\/\/([\w-]+\.)*(huggingface\.co|hf\.co)\//, () => {
    /* never answered */
  })
  await startVoice(page)
  const more = page.getByTestId('tts-device-more')
  await more.locator('summary').click()
  await expect(more.getByTestId('device-model-supertonic-3')).toBeVisible()
  await expect(more.getByTestId('device-model-voxcpm2')).toHaveCount(0)
})
