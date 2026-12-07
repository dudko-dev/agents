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
 * The speech-to-text models of the T0 wave in "Models on this device" and Settings → Voice, over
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
 * at 1280 / 390 / 320 px (`T1_RENDERS` the same, for the renders a later wave names `t1-…`).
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
  'moonshine-base',
  'moonshine-streaming-small',
  'parakeet-ctc-0.6b',
  'parakeet-tdt-0.6b-v3',
  'canary-1b-v2',
  'nemotron-3.5-asr',
  'qwen3-asr-0.6b',
] as const
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const stub = (path: string) => new TextEncoder().encode(`stand-in for ${path}`)
const stubSize = (id: (typeof STUBBED)[number]) =>
  DEVICE_MODELS[id].files.reduce((n, f) => n + stub(f.path).byteLength, 0)

/** The test's seam: the two models' catalogue entries given the stand-ins' sizes and hashes. */
const stubCatalogue = async (context: BrowserContext) => {
  const swaps = STUBBED.flatMap((id) =>
    DEVICE_MODELS[id].files.map((f) => ({
      from: new RegExp(`bytes:(?:0x[0-9a-f]+|\\d+),sha256:([\`'"])${f.sha256}\\1`, 'g'),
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
    const file = /^t[12]-/.test(name) ? name : `t0-${name}`
    await page.screenshot({ path: join(RENDERS, `${file}-${width}.png`), fullPage })
  }
  await page.setViewportSize({ width: 1280, height: 900 })
}

const SPEECH = [
  'Whisper base',
  'Whisper small',
  'Whisper large v3 turbo',
  'Moonshine base',
  'Moonshine Streaming small',
  'Parakeet CTC 0.6B',
  'Parakeet TDT 0.6B v3',
  'Canary 1B v2',
  'Nemotron 3.5 ASR',
  'Cohere Transcribe 03-2026',
  'Granite Speech 5.0 2B',
  'Voxtral Mini 4B Realtime',
]

test('Voice without WebGPU: Moonshine and Parakeet offered (English only, Parakeet’s attribution), the GPU ones not; a download only after the yes, then the picker lists it', async ({
  page,
  context,
}) => {
  await stubCatalogue(context)
  const requests = await hub(context)
  await startVoice(page)
  // The picker: the one chosen (not downloaded yet); the others in the list under it.
  const select = page.getByTestId('stt-device-model')
  await expect(select.locator('option')).toHaveText([/^Whisper base/])
  const more = page.getByTestId('stt-device-more')
  await more.locator('summary').click()
  const moon = more.getByTestId('device-model-moonshine-base')
  const parakeet = more.getByTestId('device-model-parakeet-ctc-0.6b')
  await expect(moon).toContainText('English only')
  await expect(parakeet).toContainText('English only')
  await expect(parakeet).toContainText('Attribution: Parakeet CTC 0.6B by NVIDIA, CC-BY-4.0')
  await expect(more.getByTestId('device-model-whisper-small')).toContainText('About 100 languages')
  for (const id of ['cohere-transcribe', 'granite-speech-2b', 'voxtral-mini-realtime'])
    await expect(more.getByTestId(`device-model-${id}`)).toHaveCount(0)

  // Parakeet's consent: its size, its licence and the attribution - and nothing fetched.
  await parakeet.getByTestId('device-download').click()
  const consent = parakeet.getByTestId('device-consent')
  await expect(consent).toContainText(formatBytes('en-US', stubSize('parakeet-ctc-0.6b')))
  await expect(consent).toContainText('CC-BY-4.0')
  await expect(consent.getByTestId('device-attribution')).toContainText('NVIDIA')
  expect(requests).toEqual([])
  await parakeet.getByRole('button', { name: 'Cancel' }).click()
  expect(requests).toEqual([])

  await moon.getByTestId('device-download').click()
  await expect(moon.getByTestId('device-consent')).toContainText('MIT')
  expect(requests).toEqual([])
  await moon.getByTestId('device-consent-ok').click()
  await expect(moon.getByTestId('device-ready')).toBeVisible()
  expect([...requests].sort()).toEqual(modelUrls('moonshine-base').sort())

  // On the device now: the picker lists it; chosen, the note says English only.
  await expect(select.locator('option')).toHaveText([/^Whisper base/, /^Moonshine base/])
  await select.selectOption('moonshine-base')
  await expect(page.getByTestId('stt-sends')).toContainText(
    'Moonshine base understands English only',
  )
  await expect(page.getByTestId('device-model-card-moonshine-base')).toBeVisible()
})

test('Models on this device: every speech model a row of its own - languages, licence, the heavy ones’ memory; Granite only with shader-f16, the heaviest only where the memory is said', async ({
  page,
  context,
}) => {
  await context.route(/^https:\/\/([\w-]+\.)*(huggingface\.co|hf\.co)\//, () => {
    /* never answered: nothing is downloaded here */
  })
  await fakeGpu(page)
  await page.goto('./')
  await page.getByRole('button', { name: /^Chat on this device/ }).click()
  const setup = page.getByTestId('device-setup')
  const speech = setup.getByTestId('device-group-speech-to-text')
  await expect(speech).toBeVisible()
  for (const name of SPEECH) await expect(speech).toContainText(name)
  const row = (id: string) => speech.getByTestId(`device-model-${id}`)
  await expect(row('cohere-transcribe')).toContainText('Languages: English, German, French')
  await expect(row('voxtral-mini-realtime')).toContainText('Russian')
  await expect(row('voxtral-mini-realtime')).toContainText('3.5 GB')
  await expect(row('granite-speech-2b')).toContainText('Japanese')
  await expect(row('parakeet-ctc-0.6b')).toContainText('CC-BY-4.0')
  await render(page, 'screen', 'device-group-speech-to-text')
  if (RENDERS) {
    await page.setViewportSize({ width: 390, height: 900 })
    await page.screenshot({ path: join(RENDERS, 't0-screen-full-390.png'), fullPage: true })
    await page.setViewportSize({ width: 1280, height: 900 })
  }
  await row('voxtral-mini-realtime').getByTestId('device-download').click()
  const consent = row('voxtral-mini-realtime').getByTestId('device-consent')
  await expect(consent).toContainText(formatBytes('en-US', 3_197_265_832))
  await expect(consent).toContainText('Apache-2.0')
  await render(page, 'consent-voxtral', 'device-group-speech-to-text')
  await row('voxtral-mini-realtime').getByRole('button', { name: 'Cancel' }).click()
  await row('parakeet-ctc-0.6b').getByTestId('device-download').click()
  await expect(row('parakeet-ctc-0.6b').getByTestId('device-attribution')).toBeVisible()
  await render(page, 'consent-parakeet', 'device-group-speech-to-text')
})

test('no shader-f16: Granite is not offered; memory not said: the heaviest are not either', async ({
  page,
}) => {
  await fakeGpu(page, { f16: false, memory: null })
  await page.goto('./')
  await page.getByRole('button', { name: /^Chat on this device/ }).click()
  const speech = page.getByTestId('device-group-speech-to-text')
  await expect(speech).toContainText('Moonshine base')
  await expect(speech.getByTestId('device-model-granite-speech-2b')).toHaveCount(0)
  // Over 2 GB of graphics memory where the browser does not say: shown as not fitting.
  for (const id of ['cohere-transcribe', 'voxtral-mini-realtime']) {
    const r = speech.getByTestId(`device-model-${id}`)
    await expect(r.getByTestId('device-download')).toHaveCount(0)
  }
})

test('Voice with WebGPU and shader-f16: the list of the other models (renders)', async ({
  page,
  context,
}) => {
  await context.route(/^https:\/\/([\w-]+\.)*(huggingface\.co|hf\.co)\//, () => {
    /* never answered */
  })
  await fakeGpu(page)
  await startVoice(page)
  const more = page.getByTestId('stt-device-more')
  await more.locator('summary').click()
  for (const id of [
    'whisper-small',
    'moonshine-base',
    'parakeet-ctc-0.6b',
    'cohere-transcribe',
    'granite-speech-2b',
    'voxtral-mini-realtime',
  ])
    await expect(more.getByTestId(`device-model-${id}`)).toBeVisible()
  await render(page, 'voice', 'voice', true)
})

test('Parakeet TDT 0.6B v3: 25 languages it finds by itself, its attribution; downloaded only after the yes, then chosen in the picker', async ({
  page,
  context,
}) => {
  await stubCatalogue(context)
  const requests = await hub(context)
  await startVoice(page)
  const more = page.getByTestId('stt-device-more')
  await more.locator('summary').click()
  const tdt = more.getByTestId('device-model-parakeet-tdt-0.6b-v3')
  await expect(tdt).toContainText('Russian')
  await expect(tdt).toContainText('Ukrainian')
  await expect(tdt).toContainText('Attribution: Parakeet TDT 0.6B v3 by NVIDIA, CC-BY-4.0')
  await tdt.getByTestId('device-download').click()
  const consent = tdt.getByTestId('device-consent')
  await expect(consent).toContainText(formatBytes('en-US', stubSize('parakeet-tdt-0.6b-v3')))
  await expect(consent).toContainText('CC-BY-4.0')
  await expect(consent.getByTestId('device-attribution')).toContainText('istupakov')
  await render(page, 'tdt-consent', 'stt-device-more')
  expect(requests).toEqual([])
  await tdt.getByTestId('device-consent-ok').click()
  await expect(tdt.getByTestId('device-ready')).toBeVisible()
  expect([...requests].sort()).toEqual(modelUrls('parakeet-tdt-0.6b-v3').sort())

  const select = page.getByTestId('stt-device-model')
  await expect(select.locator('option')).toHaveText([/^Whisper base/, /^Parakeet TDT 0.6B v3/])
  await select.selectOption('parakeet-tdt-0.6b-v3')
  await expect(page.getByTestId('stt-sends')).toContainText(
    'Parakeet TDT 0.6B v3 finds the language by itself',
  )
  await render(page, 'tdt-chosen', 'stt-sends')
})

test('Canary 1B v2: told the app’s language, its attribution; downloaded only after the yes, then chosen', async ({
  page,
  context,
}) => {
  await stubCatalogue(context)
  const requests = await hub(context)
  await startVoice(page)
  const more = page.getByTestId('stt-device-more')
  await more.locator('summary').click()
  const canary = more.getByTestId('device-model-canary-1b-v2')
  await expect(canary).toContainText('Ukrainian')
  await expect(canary).toContainText('Attribution: Canary 1B v2 by NVIDIA, CC-BY-4.0')
  await canary.getByTestId('device-download').click()
  const consent = canary.getByTestId('device-consent')
  await expect(consent).toContainText(formatBytes('en-US', stubSize('canary-1b-v2')))
  await expect(consent.getByTestId('device-attribution')).toContainText('istupakov')
  await render(page, 'canary-consent', 'stt-device-more')
  expect(requests).toEqual([])
  await canary.getByTestId('device-consent-ok').click()
  await expect(canary.getByTestId('device-ready')).toBeVisible()
  expect([...requests].sort()).toEqual(modelUrls('canary-1b-v2').sort())
  const select = page.getByTestId('stt-device-model')
  await select.selectOption('canary-1b-v2')
  // English here: Canary is told English (the app's language).
  await expect(page.getByTestId('stt-sends')).toContainText('Canary 1B v2')
  await expect(page.getByTestId('stt-sends')).toContainText('English')
  await render(page, 'canary-chosen', 'stt-sends')
})

test('Nemotron 3.5 ASR: 35 languages it finds by itself, its licence (OpenMDW-1.1); downloaded only after the yes, then chosen', async ({
  page,
  context,
}) => {
  await stubCatalogue(context)
  const requests = await hub(context)
  await startVoice(page)
  const more = page.getByTestId('stt-device-more')
  await more.locator('summary').click()
  const row = more.getByTestId('device-model-nemotron-3.5-asr')
  await expect(row).toContainText('Japanese')
  await expect(row).toContainText('OpenMDW-1.1')
  await row.getByTestId('device-download').click()
  const consent = row.getByTestId('device-consent')
  await expect(consent).toContainText(formatBytes('en-US', stubSize('nemotron-3.5-asr')))
  await expect(consent).toContainText('OpenMDW-1.1')
  await render(page, 'nemotron-consent', 'stt-device-more')
  expect(requests).toEqual([])
  await row.getByTestId('device-consent-ok').click()
  await expect(row.getByTestId('device-ready')).toBeVisible()
  expect([...requests].sort()).toEqual(modelUrls('nemotron-3.5-asr').sort())
  await page.getByTestId('stt-device-model').selectOption('nemotron-3.5-asr')
  await expect(page.getByTestId('stt-sends')).toContainText(
    'Nemotron 3.5 ASR finds the language by itself',
  )
  await render(page, 'nemotron-chosen', 'stt-sends')
})

test('Moonshine Streaming small: English only, MIT; downloaded only after the yes - exactly its pinned files -, then chosen', async ({
  page,
  context,
}) => {
  await stubCatalogue(context)
  const requests = await hub(context)
  await startVoice(page)
  const more = page.getByTestId('stt-device-more')
  await more.locator('summary').click()
  const row = more.getByTestId('device-model-moonshine-streaming-small')
  await expect(row).toContainText('Moonshine Streaming small')
  await expect(row).toContainText('English only')
  await expect(row).toContainText('MIT')
  await row.getByTestId('device-download').click()
  const consent = row.getByTestId('device-consent')
  await expect(consent).toContainText(formatBytes('en-US', stubSize('moonshine-streaming-small')))
  await expect(consent).toContainText('MIT')
  await render(page, 't1-moonshine-streaming-consent', 'stt-device-more')
  expect(requests).toEqual([])
  await row.getByTestId('device-consent-ok').click()
  await expect(row.getByTestId('device-ready')).toBeVisible()
  expect([...requests].sort()).toEqual(modelUrls('moonshine-streaming-small').sort())
  await render(page, 't1-moonshine-streaming-ready', 'stt-device-more')
  const select = page.getByTestId('stt-device-model')
  await expect(select.locator('option')).toHaveText([/^Whisper base/, /^Moonshine Streaming small/])
  await select.selectOption('moonshine-streaming-small')
  await expect(page.getByTestId('stt-sends')).toContainText(
    'Moonshine Streaming small understands English only',
  )
  await render(page, 't1-moonshine-streaming-chosen', 'stt-sends')
})

test('Qwen3-ASR 0.6B: 30 languages it finds by itself, Apache-2.0; downloaded only after the yes - exactly its pinned files -, then chosen', async ({
  page,
  context,
}) => {
  await stubCatalogue(context)
  const requests = await hub(context)
  await startVoice(page)
  const more = page.getByTestId('stt-device-more')
  await more.locator('summary').click()
  const row = more.getByTestId('device-model-qwen3-asr-0.6b')
  await expect(row).toContainText('Cantonese')
  await expect(row).toContainText('Filipino')
  await expect(row).toContainText('Apache-2.0')
  await row.getByTestId('device-download').click()
  const consent = row.getByTestId('device-consent')
  await expect(consent).toContainText(formatBytes('en-US', stubSize('qwen3-asr-0.6b')))
  await render(page, 't2-qwen3-asr-consent', 'stt-device-more')
  expect(requests).toEqual([])
  await row.getByTestId('device-consent-ok').click()
  await expect(row.getByTestId('device-ready')).toBeVisible()
  expect([...requests].sort()).toEqual(modelUrls('qwen3-asr-0.6b').sort())
  await render(page, 't2-qwen3-asr-ready', 'stt-device-more')
  await page.getByTestId('stt-device-model').selectOption('qwen3-asr-0.6b')
  await expect(page.getByTestId('stt-sends')).toContainText(
    'Qwen3-ASR 0.6B finds the language by itself',
  )
  await render(page, 't2-qwen3-asr-chosen', 'stt-sends')
})
