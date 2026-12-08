import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import type { BrowserContext, Page } from '@playwright/test'
import { DEVICE_MODELS, modelUrls, type DeviceModelId } from '../src/device-models/models.ts'
import { voiceModels } from '../src/models/voice.ts'
import { parseGoogleModels } from '../src/providers/list/google.ts'
import {
  connectGoogle,
  fixture,
  mockGemini,
  plan,
  type GeminiCall,
  type GeminiReply,
} from './providers.ts'
import { askAtPicker, expectChosen } from './picker.ts'
import { expect, test } from './test.ts'
import { HEARD_ON_DEVICE, tinyByUrl, tinyFiles } from './tiny-models.ts'

/**
 * Voice, search by meaning and chat on this device ROUTED BY THE CAPABILITY REGISTRY, over the
 * BUILT app (`src/capabilities/route.ts`, `now.ts`, `agent/transcribe-tool.ts`):
 *
 * - speech to text chosen on this device but not downloaded never runs: the chat offers the
 *   download (Settings → Voice), the state of the request says it; downloaded (a TINY Whisper run
 *   for real, as in `device-models.spec.ts`), dictation is transcribed on the device - nothing to
 *   the cloud; and `transcribe_audio` asked for a paid model in place of the Settings default is
 *   refused - nothing sent;
 * - read aloud by the browser's voices by default, and by a voice model on this device once it is
 *   here and chosen (stand-in files and a stand-in worker that answers `say`) - the browser's voice
 *   then says nothing;
 * - search by meaning embeds with the registry's choice, and the state names it;
 * - "Chat on this device"'s short list is in the state before it is set up, and no chunk of it -
 *   nor its worker - is loaded.
 */

const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium'
test.use({
  launchOptions: {
    ...(existsSync(PREINSTALLED_CHROMIUM) ? { executablePath: PREINSTALLED_CHROMIUM } : {}),
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  },
  permissions: ['microphone'],
  locale: 'en-US',
})

const GOOGLE_STT = (() => {
  const models = parseGoogleModels(fixture('google-models.json'))
  const id = voiceModels('transcription', 'google', models)[0]?.id
  if (!id) throw new Error('the Google fixture lists no speech-to-text model')
  return `google/${id}`
})()

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const answer = (page: Page) => page.locator('.awr-msg--assistant').last()
const send = async (page: Page, text: string) => {
  await box(page).fill(text)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
}
const openTab = async (page: Page, tab: 'Memory' | 'Voice') => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: tab }).click()
}
const backToChat = (page: Page) => page.getByRole('button', { name: 'Back to the chat' }).click()
/** The STATE the planner was given (the per-run state is in the request). */
const stateOf = (calls: GeminiCall[], from = 0): string => {
  const p = calls.slice(from).find((c) => c.stage === 'planner')
  expect(p, 'a planner request').toBeTruthy()
  return `${p!.system}\n${p!.user}`
}

const TRANSCRIBE = 'TRANSCRIBE THE MEMO'
const ANSWER = 'A table for two at seven, booked.'

const script = (c: GeminiCall): GeminiReply => {
  const asked = c.user.includes(TRANSCRIBE)
  if (c.stage === 'planner') return plan(asked ? 'Transcribe the memo' : 'Answer the message')
  if (c.stage === 'executor') {
    if (asked && c.functionResponses.length === 0 && c.tools.includes('transcribe_audio'))
      return {
        call: {
          name: 'transcribe_audio',
          // A paid model in place of the Settings default, and the person never asked for it.
          args: { path: '/attachments/memo.wav', model: GOOGLE_STT, choice: 'default' },
        },
      }
    return { text: 'ok' }
  }
  if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
  return { text: asked ? 'Could not.' : ANSWER }
}

/** The tiny Whisper's catalogue entries given its files' sizes and hashes (the test's seam). */
const fixtureWhisper = async (context: BrowserContext) => {
  const id: DeviceModelId = 'whisper-base'
  const tiny = tinyFiles(id)
  const swaps = DEVICE_MODELS[id].files.map((f) => {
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
    } catch {
      /* the page went away meanwhile */
    }
  })
  const files = tinyByUrl(id)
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
              headers: {
                'content-type': 'application/octet-stream',
                'access-control-allow-origin': '*',
              },
            }
          : { status: 404, body: 'not here' },
      )
    } catch {
      /* the page went away meanwhile */
    }
  })
  return requests
}

test('speech to text on this device, not downloaded: never run - the chat offers the download and the state says it; downloaded: dictation on the device, nothing to the cloud; a paid model in its place refused', async ({
  page,
  context,
}) => {
  const requests = await fixtureWhisper(context)
  const gemini = await mockGemini(page, script, { transcribe: () => 'from Google' })
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await openTab(page, 'Voice')
  // Whisper on this device, picked and downloaded at the picker (the person's click).
  const card = await askAtPicker(page, 'stt', 'whisper-base')
  await card.getByTestId('device-consent-ok').click()
  await expectChosen(page, 'stt', 'whisper-base')
  await backToChat(page)
  await expect(page.getByTestId('voice-pending')).toHaveCount(0)

  // Dictation through the downloaded model: transcribed here, nothing to Google.
  await page.getByRole('button', { name: 'Dictate', exact: true }).click()
  const listening = page.getByRole('button', { name: 'Listening — tap to finish' })
  await expect(listening).toBeVisible()
  await page.waitForTimeout(900)
  await listening.click()
  await expect(box(page)).toHaveValue(HEARD_ON_DEVICE, { timeout: 30_000 })
  expect(gemini.transcriptions).toHaveLength(0)

  // The assistant's audio tool: a paid model in place of the Settings default, which the person
  // never asked for - refused by the policy, nothing sent to Google.
  const asked = gemini.calls.length
  await box(page).fill('')
  await send(page, TRANSCRIBE)
  const consent = page.getByRole('button', { name: 'Allow once' })
  await expect(consent.or(answer(page).getByText('Could not.'))).toBeVisible({ timeout: 30_000 })
  if (await consent.isVisible()) await consent.click()
  await expect(answer(page)).toContainText('Could not.')
  const refused = gemini.calls
    .slice(asked)
    .flatMap((c) => c.functionResponses)
    .find((f) => f.name === 'transcribe_audio')
  expect(JSON.stringify(refused?.response)).toContain('not the model chosen in Settings')
  expect(gemini.transcriptions).toHaveLength(0)
  expect(stateOf(gemini.calls, asked)).toMatch(
    /Speech to text[^\n]*in use: device:whisper-base[^\n]*ready/,
  )

  // Deleted while still the choice: it never runs, and no cloud model takes its place.
  await openTab(page, 'Voice')
  const manage = page.getByTestId('stt-manage')
  await manage.locator('summary').click()
  const row = manage.getByTestId('device-model-whisper-base')
  await row.getByTestId('device-delete').click()
  await row.getByTestId('device-delete-confirm').click()
  await expect(page.getByTestId('stt-needs')).toBeVisible()
  await backToChat(page)
  // The chat says what is off and offers the way to download it again.
  const pending = page.getByTestId('voice-pending')
  await expect(pending).toBeVisible()
  const line = pending.locator('[data-capability="transcription"]')
  await expect(line).toHaveAttribute('data-backend', 'device:whisper-base')
  await expect(line).toHaveAttribute('data-need', 'download')
  await expect(line).toContainText(DEVICE_MODELS['whisper-base'].label)
  await expect(page.getByRole('button', { name: 'Dictate', exact: true })).toHaveCount(0)
  // The state of the request says so, from the registry: chosen, not downloaded.
  const before = gemini.calls.length
  await send(page, 'Book it')
  await expect(answer(page)).toContainText(ANSWER)
  expect(stateOf(gemini.calls, before)).toMatch(
    /Speech to text[^\n]*in use: device:whisper-base[^\n]*not downloaded/,
  )
  expect(gemini.transcriptions).toHaveLength(0)

  // The offer leads to Settings → Voice, where the download is still the person's click.
  const downloads = requests.length
  await pending.getByRole('button', { name: 'Open Voice' }).click()
  await page.getByTestId('stt-redownload').click()
  await page.getByTestId('stt-pending').getByTestId('device-consent-ok').click()
  await expectChosen(page, 'stt', 'whisper-base')
  expect(requests.length).toBeGreaterThan(downloads)
  await backToChat(page)
  await expect(page.getByTestId('voice-pending')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Dictate', exact: true })).toBeVisible()
})

/** The browser's voices, recorded: what each was asked to say. */
const recordSpeech = (page: Page) =>
  page.addInitScript(() => {
    const said: string[] = []
    ;(window as unknown as { __said: string[] }).__said = said
    const synth = {
      speaking: false,
      speak(u: SpeechSynthesisUtterance) {
        said.push(u.text)
        setTimeout(() => u.onstart?.(new Event('start') as never), 0)
        setTimeout(() => u.onend?.(new Event('end') as never), 20)
      },
      cancel() {},
      pause() {},
      resume() {},
      getVoices: () => [
        { voiceURI: 'local-en', name: 'Ava', lang: 'en-US', localService: true, default: true },
      ],
      addEventListener() {},
      removeEventListener() {},
    }
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true })
  })
const said = (page: Page) =>
  page.evaluate(() => (window as unknown as { __said: string[] }).__said.join(' '))

/**
 * A stand-in for the models' worker (`device-models.worker-*.js`): it answers `say` with a tenth of
 * a second of silence at 24 kHz and counts what it was asked to read. Nothing of a model runs.
 */
const STANDIN_WORKER = `
let says = 0
self.onmessage = (e) => {
  const m = e.data
  if (m && m.op === 'say') {
    says++
    self.postMessage({ rid: m.rid, op: 'ok', audio: new Float32Array(2400), rate: 24000 })
  } else if (m && typeof m.rid === 'number') {
    self.postMessage({ rid: m.rid, op: 'error', kind: 'failed' })
  }
}
`

test("read aloud: the browser's voices by default; a voice model on this device once here and chosen - the browser's voice then says nothing", async ({
  page,
  context,
}) => {
  const model: DeviceModelId = 'supertonic-3'
  const workers: string[] = []
  await context.route(/\/app\/assets\/device-models\.worker-[\w-]+\.js$/, async (route) => {
    workers.push(route.request().url())
    await route.fulfill({ status: 200, contentType: 'text/javascript', body: STANDIN_WORKER })
  })
  await recordSpeech(page)
  const gemini = await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await send(page, 'Book it')
  await expect(answer(page)).toContainText(ANSWER)
  // The registry's default: the browser's voices.
  expect(stateOf(gemini.calls)).toMatch(/Read aloud[^\n]*in use: device:browser-voices/)
  await answer(page).getByRole('button', { name: 'Listen' }).click()
  await expect.poll(() => said(page)).toContain('A table for two')
  await expect(answer(page).getByRole('button', { name: 'Listen' })).toBeVisible()

  // The voice model's files in the models' cache (stand-ins: its state is read from the cache).
  await page.evaluate(
    async ({ urls }) => {
      const cache = await caches.open('agent-app-device-models')
      for (const u of urls) await cache.put(u, new Response('stand-in'))
    },
    { urls: modelUrls(model) },
  )
  await page.reload()
  await openTab(page, 'Voice')
  // Here already: picking it at the picker makes it the choice at once.
  await askAtPicker(page, 'tts', model)
  await expectChosen(page, 'tts', model)
  await backToChat(page)
  const heardBefore = await said(page)
  await answer(page).getByRole('button', { name: 'Listen' }).click()
  // Read by the model on this device (its worker), not by the browser's voices.
  await expect.poll(() => workers.length).toBeGreaterThan(0)
  await expect(answer(page).getByRole('button', { name: 'Listen' })).toBeVisible()
  await expect(answer(page).locator('.awr-readaloud__error')).toHaveCount(0)
  expect(await said(page)).toBe(heardBefore)
  expect(gemini.speeches).toHaveLength(0)
})

test("search by meaning embeds with the registry's choice, and the state names it", async ({
  page,
}) => {
  const gemini = await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Show files' }).click()
  await page.getByTestId('workspace-upload').setInputFiles({
    name: 'pipes.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Repairs\n\nPayment for the pipe repair, settled on Friday.\n'),
  })
  await openTab(page, 'Memory')
  const part = page.getByTestId('semantic-search')
  await part.getByRole('switch', { name: 'Search by meaning' }).check()
  await expect(page.getByTestId('semantic-state')).toHaveAttribute('data-state', 'done', {
    timeout: 20_000,
  })
  expect(gemini.embeddings.length).toBeGreaterThan(0)
  const models = [...new Set(gemini.embeddings.map((c) => c.model))]
  expect(models).toHaveLength(1)
  await backToChat(page)
  const from = gemini.calls.length
  await send(page, 'Book it')
  await expect(answer(page)).toContainText(ANSWER)
  // The state names the very model that embedded: the registry's choice.
  expect(stateOf(gemini.calls, from)).toMatch(
    new RegExp(`Search by meaning[^\\n]*in use: google/${models[0]}`),
  )
})

test('chat on this device: its short list is in the state before it is set up - no chunk of it, nor its worker, loaded', async ({
  page,
}) => {
  const chunks: string[] = []
  page.on('request', (r) => {
    if (
      /\/assets\/[^/]*(OnDeviceSetup|catalogue|web-llm|webllm|device-chat)[^/]*\.js$/i.test(r.url())
    )
      chunks.push(r.url())
  })
  const workers: string[] = []
  page.on('worker', (w) => workers.push(w.url()))
  // WebGPU there (no adapter is ever asked for) and 8 GB said: the quick fit, deterministic.
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'gpu', {
      get: () => ({ requestAdapter: async () => null }),
      configurable: true,
    })
    Object.defineProperty(Navigator.prototype, 'deviceMemory', {
      get: () => 8,
      configurable: true,
    })
  })
  const gemini = await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await send(page, 'Book it')
  await expect(answer(page)).toContainText(ANSWER)
  const state = stateOf(gemini.calls)
  expect(state).toMatch(/Chat models on this device:[^\n]*webllm\/Qwen3-4B-q4f16_1-MLC - Qwen3 4B/)
  expect(state).toMatch(/Chat models on this device:[^\n]*not downloaded/)
  expect(chunks).toEqual([])
  expect(workers.filter((w) => /device-chat|on-device-model/.test(w))).toEqual([])
})
