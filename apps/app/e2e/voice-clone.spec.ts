import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { startLocalLlm, type LocalLlm, type LocalLlmCall } from './local-llm.ts'
import { sidewaysScroll } from './providers.ts'

/**
 * "A voice of your own" (Settings → Voice): a voice made on the person's OWN server from a clip of
 * theirs, read aloud with - here a REAL HTTP server on loopback (`e2e/local-llm.ts`) answering
 * the chat, the speech API and the voice APIs of vLLM-Omni (`/v1/audio/voices`) and Chatterbox
 * TTS API (`/v1/voices`). The microphone is Chromium's fake device (a tone through the real
 * `getUserMedia` / `MediaRecorder`). The consent gate: nothing recorded or sent before the box is
 * ticked; the clip to that server only; kept here only when chosen; Delete asks the server; and
 * the device's voice reads when the server does not answer.
 */

const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium'
test.use({
  launchOptions: {
    ...(existsSync(PREINSTALLED_CHROMIUM) ? { executablePath: PREINSTALLED_CHROMIUM } : {}),
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  },
  permissions: ['microphone'],
})

/** A WAV of a tenth of a second of silence (8 kHz, 16-bit mono): what the server reads with. */
const silentWav = (): Uint8Array => {
  const samples = 800
  const data = samples * 2
  const b = Buffer.alloc(44 + data)
  b.write('RIFF', 0)
  b.writeUInt32LE(36 + data, 4)
  b.write('WAVE', 8)
  b.write('fmt ', 12)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(1, 22)
  b.writeUInt32LE(8000, 24)
  b.writeUInt32LE(16000, 28)
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(data, 40)
  return new Uint8Array(b)
}
const WAV = silentWav()

/** The core's prompted JSON: one step, no tools, an answer. */
const answers = (call: LocalLlmCall): string =>
  call.stage === 'planner'
    ? JSON.stringify({ reply: 'Sure.', plan: ['Answer'], skills: [] })
    : call.stage === 'executor'
      ? JSON.stringify({ reply: 'Answered.', actions: [] })
      : call.stage === 'replanner'
        ? JSON.stringify({ decision: 'finish', reason: 'Done.' })
        : call.stage === 'synthesizer'
          ? 'The table is booked for seven.'
          : 'Table'

/** The device's voice: a `speechSynthesis` that records what it is asked to say; mic requests counted. */
const instrument = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>
    w.__micAsked = 0
    const md = navigator.mediaDevices
    if (md?.getUserMedia) {
      const real = md.getUserMedia.bind(md)
      md.getUserMedia = async (c) => {
        w.__micAsked = (w.__micAsked as number) + 1
        return real(c)
      }
    }
    w.__chunks = 0
    const Recorder = window.MediaRecorder
    if (Recorder)
      window.MediaRecorder = class extends Recorder {
        constructor(stream: MediaStream, options?: MediaRecorderOptions) {
          super(stream, options)
          this.addEventListener('dataavailable', () => {
            w.__chunks = (w.__chunks as number) + 1
          })
        }
      }
    const said: string[] = []
    w.__said = said
    const synth = {
      speaking: false,
      speak(u: SpeechSynthesisUtterance) {
        said.push(u.text)
        setTimeout(() => {
          u.onstart?.(new Event('start') as never)
          setTimeout(() => u.onend?.(new Event('end') as never), 10)
        }, 0)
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
const micAsked = (page: Page) =>
  page.evaluate(() => (window as unknown as { __micAsked: number }).__micAsked)
const said = (page: Page) =>
  page.evaluate(() => (window as unknown as { __said: string[] }).__said.join(' '))
const chunks = (page: Page) =>
  page.evaluate(() => (window as unknown as { __chunks: number }).__chunks)

/** Every request the page makes to a host that is neither the app nor the local server. */
const watchHosts = (page: Page, allowed: () => string[]) => {
  const elsewhere: string[] = []
  page.on('request', (r) => {
    const url = new URL(r.url())
    if (url.protocol === 'data:' || url.protocol === 'blob:') return
    if (!allowed().includes(url.origin)) elsewhere.push(r.url())
  })
  return elsewhere
}

/** The clips kept on this device (`agent-app-voices`), by voice name. */
const keptClips = (page: Page) =>
  page.evaluate(async () => {
    if (!(await indexedDB.databases()).some((d) => d.name === 'agent-app-voices')) return []
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('agent-app-voices')
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })
    try {
      if (!db.objectStoreNames.contains('clips')) return []
      return await new Promise<string[]>((resolve, reject) => {
        const all = db.transaction('clips').objectStore('clips').getAllKeys()
        all.onsuccess = () => resolve((all.result as IDBValidKey[]).map(String).sort())
        all.onerror = () => reject(all.error)
      })
    } finally {
      db.close()
    }
  })

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
const answer = (page: Page) => page.locator('.awr-msg--assistant').last()
const own = (page: Page) => page.getByTestId('own-voices')

/** Connect the server and open Settings → Voice. */
const connect = async (page: Page, server: LocalLlm, extra: Record<string, string> = {}) => {
  await instrument(page)
  await page.goto('./')
  await page.getByRole('button', { name: /^Local server/ }).click()
  await page.getByLabel('Server address').fill(server.url)
  for (const [label, value] of Object.entries(extra)) await page.getByLabel(label).fill(value)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByRole('button', { name: 'Start chatting' }).click()
}
const openVoice = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Voice' }).click()
  await expect(own(page)).toBeVisible()
}

/** Record a clip with the fake mic: a chunk or two of the tone, then Stop. */
const recordClip = async (page: Page) => {
  const before = await micAsked(page)
  await own(page).getByTestId('own-record').click()
  await expect.poll(() => micAsked(page)).toBe(before + 1)
  // Stopped as soon as the recorder started (a chunk comes at the stop).
  await page.waitForTimeout(600)
  await own(page).getByTestId('own-stop').click()
  await expect(own(page).getByTestId('own-clip')).toBeVisible()
  expect(await chunks(page)).toBeGreaterThan(0)
}

let server: LocalLlm | undefined
test.afterEach(async () => {
  await server?.close()
  server = undefined
})

const MODELS = ['llama3.1:70b', 'tts-1-hd']

test('the consent gate: nothing recorded or sent before the box - then the clip to that server only, made into a voice labelled cloned, read aloud with it', async ({
  page,
  baseURL,
}) => {
  const appOrigin = new URL(baseURL!).origin
  server = await startLocalLlm({
    cors: appOrigin,
    models: MODELS,
    script: answers,
    voice: { audio: WAV, type: 'audio/wav' },
  })
  const elsewhere = watchHosts(page, () => [appOrigin, new URL(server!.url).origin])
  const key = 'sk-voice-e2e-key'
  await connect(page, server, { 'API key (optional)': key })
  await openVoice(page)
  // Where the clip would go, said before anything.
  await expect(own(page)).toContainText(`at ${server.url}`)
  await own(page).getByTestId('own-name').fill('me')

  // Before the box: no Record, no file, no Make - and nothing asked or sent.
  const consent = own(page).getByTestId('own-consent')
  await expect(consent).not.toBeChecked()
  await expect(own(page)).toContainText(
    'This is my own voice, or the speaker has given me permission to copy theirs.',
  )
  await expect(own(page)).toContainText(
    'Tick the box above first: nothing is recorded or sent before.',
  )
  for (const id of ['own-record', 'own-pick', 'own-create', 'own-keep'])
    await expect(own(page).getByTestId(id), id).toBeDisabled()
  await expect(own(page).getByTestId('own-file')).toBeDisabled()
  // A click that reaches the controls anyway (forced) records and sends nothing.
  await own(page).getByTestId('own-record').click({ force: true })
  await own(page).getByTestId('own-create').click({ force: true })
  expect(await micAsked(page)).toBe(0)
  expect(server.voices).toEqual([])

  // Ticked: a clip, and unticking drops it (never sent).
  await consent.check()
  await recordClip(page)
  await consent.uncheck()
  await expect(own(page).getByTestId('own-clip')).toHaveCount(0)
  await expect(own(page).getByTestId('own-create')).toBeDisabled()
  expect(server.voices).toEqual([])

  await consent.check()
  await recordClip(page)
  await own(page).getByTestId('own-create').click()
  await expect(own(page).getByTestId('own-said')).toHaveText(
    'The voice me is ready. Choose it under Voice above.',
  )
  // vLLM-Omni's shape, to that server only, with the server's key; nothing kept here.
  expect(server.voices).toHaveLength(1)
  const made = server.voices[0]
  expect(made.method).toBe('POST')
  expect(made.path).toBe('/v1/audio/voices')
  expect(made.contentType).toMatch(/^multipart\/form-data/)
  for (const field of ['name="audio_sample"', 'name="name"', 'name="consent"'])
    expect(made.body).toContain(field)
  expect(made.body).toContain('confirmed-in-app:')
  expect(made.authorization).toBe(`Bearer ${key}`)
  expect(await keptClips(page)).toEqual([])
  await expect(own(page).getByTestId('own-voice')).toHaveText(/me \(cloned\)/)

  // Read aloud with it: the server's voice, the cloned one labelled so in the list.
  await page.getByRole('radio', { name: 'A voice of Local server' }).check()
  const voices = page.getByTestId('tts-voice')
  await expect(voices.locator('option').first()).toHaveText('me (cloned)')
  await voices.selectOption('me')
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  await send(page, 'Book it')
  await expect(answer(page).locator('.awr-msg__bubble')).toHaveText(
    'The table is booked for seven.',
  )
  await answer(page).getByRole('button', { name: 'Listen' }).click()
  await expect
    .poll(() => server!.voices.filter((v) => v.path === '/v1/audio/speech').length)
    .toBe(1)
  const speech = JSON.parse(server.voices.find((v) => v.path === '/v1/audio/speech')!.body)
  expect(speech).toMatchObject({
    model: 'tts-1-hd',
    voice: 'me',
    input: 'The table is booked for seven.',
  })
  await expect(answer(page).getByRole('button', { name: 'Listen' })).toBeVisible()
  expect(await said(page), "the device's voice said nothing").toBe('')
  expect(elsewhere).toEqual([])
})

test('a file, kept on this device by choice (Chatterbox TTS API); Delete asks first, deletes the clip here and asks the server', async ({
  page,
  baseURL,
}) => {
  const appOrigin = new URL(baseURL!).origin
  server = await startLocalLlm({
    cors: appOrigin,
    models: MODELS,
    script: answers,
    voice: { audio: WAV, type: 'audio/wav' },
  })
  await connect(page, server)
  await openVoice(page)
  await own(page).getByTestId('own-how').selectOption('chatterbox')
  await own(page).getByTestId('own-name').fill('Grandpa')
  await own(page).getByTestId('own-consent').check()
  await own(page)
    .getByTestId('own-file')
    .setInputFiles({ name: 'grandpa.wav', mimeType: 'audio/wav', buffer: Buffer.from(WAV) })
  await expect(own(page).getByTestId('own-clip')).toBeVisible()
  await own(page).getByTestId('own-keep').check()
  await own(page).getByTestId('own-create').click()
  await expect(own(page).getByTestId('own-said')).toContainText('The voice Grandpa is ready')
  expect(server.voices.map((v) => [v.method, v.path])).toEqual([['POST', '/v1/voices']])
  expect(server.voices[0].body).toContain('name="voice_file"')
  expect(server.voices[0].body).toContain('name="voice_name"')
  expect(server.voices[0].authorization).toBeUndefined()
  expect(await keptClips(page)).toEqual(['Grandpa'])
  await expect(own(page).getByTestId('own-voice')).toContainText(
    'Grandpa (cloned) · clip kept here',
  )

  // Delete: asked first; then the clip here and the voice on the server.
  await own(page).getByRole('button', { name: 'Delete Grandpa' }).click()
  await expect(own(page)).toContainText(
    'Delete Grandpa? Its clip is deleted here and your server is asked to delete the voice.',
  )
  expect(server.voices).toHaveLength(1)
  await own(page)
    .getByTestId('own-voice')
    .getByRole('button', { name: 'Delete', exact: true })
    .click()
  await expect(own(page).getByTestId('own-said')).toHaveText(
    'Grandpa is deleted, here and on your server.',
  )
  expect(server.voices.map((v) => [v.method, v.path])).toEqual([
    ['POST', '/v1/voices'],
    ['DELETE', '/v1/voices/Grandpa'],
  ])
  expect(await keptClips(page)).toEqual([])
  await expect(own(page).getByTestId('own-voice')).toHaveCount(0)
})

test('a voice the server already has: named, no consent asked, nothing sent; deleting it only forgets it here', async ({
  page,
  baseURL,
}) => {
  const appOrigin = new URL(baseURL!).origin
  server = await startLocalLlm({
    cors: appOrigin,
    models: MODELS,
    script: answers,
    voice: { audio: WAV, type: 'audio/wav' },
  })
  await connect(page, server)
  await openVoice(page)
  await own(page).getByTestId('own-how').selectOption('named')
  await expect(own(page).getByTestId('own-consent')).toHaveCount(0)
  await own(page).getByTestId('own-name').fill('xtts-me')
  await own(page).getByTestId('own-create').click()
  await expect(own(page).getByTestId('own-voice')).toHaveText(/xtts-me \(on your server\)/)
  await own(page).getByRole('button', { name: 'Delete xtts-me' }).click()
  await own(page)
    .getByTestId('own-voice')
    .getByRole('button', { name: 'Delete', exact: true })
    .click()
  await expect(own(page).getByTestId('own-said')).toHaveText(
    'xtts-me is removed from this list; the voice stays on your server.',
  )
  expect(server.voices).toEqual([])
  expect(await micAsked(page)).toBe(0)
})

test("the server does not answer when Listen is pressed: the device's voice reads it, and the chat says why", async ({
  page,
  baseURL,
}) => {
  const appOrigin = new URL(baseURL!).origin
  server = await startLocalLlm({
    cors: appOrigin,
    models: MODELS,
    script: answers,
    voice: { audio: WAV, type: 'audio/wav' },
  })
  await connect(page, server)
  await openVoice(page)
  await page.getByRole('radio', { name: 'A voice of Local server' }).check()
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  await send(page, 'Book it')
  await expect(answer(page).locator('.awr-msg__bubble')).toHaveText(
    'The table is booked for seven.',
  )
  // The speech API goes away (the chat answered already): no answer at all.
  await page.route(`${server.url}/audio/speech`, (route) => route.abort('connectionrefused'))
  await answer(page).getByRole('button', { name: 'Listen' }).click()
  await expect.poll(() => said(page)).toContain('The table is booked for seven.')
  await expect(page.getByTestId('read-fallback')).toHaveText(
    /Your server did not answer, so this answer is read with this device's voice\./,
  )
  await expect(answer(page).locator('.awr-readaloud__error')).toHaveCount(0)
})

test('the section at 320 px: no sideways scroll, every control at least 40 px tall', async ({
  page,
  baseURL,
}) => {
  const appOrigin = new URL(baseURL!).origin
  server = await startLocalLlm({
    cors: appOrigin,
    models: MODELS,
    script: answers,
    voice: { audio: WAV, type: 'audio/wav' },
  })
  await page.setViewportSize({ width: 320, height: 800 })
  await connect(page, server)
  await openVoice(page)
  await own(page).getByTestId('own-name').fill('me')
  await own(page).getByTestId('own-consent').check()
  await recordClip(page)
  expect(await sidewaysScroll(page)).toBe(0)
  for (const h of await own(page)
    .locator('select, input:not([type=checkbox]):not([type=file]), button')
    .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height)))
    expect(h).toBeGreaterThanOrEqual(40)
})

/** Where the renders go when asked for (`LSVOICE_RENDERS=<dir>`): dark, at twice the pixels. */
const RENDERS = process.env.LSVOICE_RENDERS

test.describe('renders', () => {
  test.use({ colorScheme: 'dark', deviceScaleFactor: 2 })
  for (const width of [320, 390, 1280])
    test(`Settings → Voice, a voice of your own: before the consent, a clip ready, the voice made - at ${width} px`, async ({
      page,
      baseURL,
    }) => {
      test.skip(!RENDERS, 'LSVOICE_RENDERS=<dir> writes them')
      mkdirSync(RENDERS!, { recursive: true })
      const appOrigin = new URL(baseURL!).origin
      server = await startLocalLlm({
        cors: appOrigin,
        models: MODELS,
        script: answers,
        voice: { audio: WAV, type: 'audio/wav' },
      })
      await page.setViewportSize({ width, height: 900 })
      await connect(page, server)
      await openVoice(page)
      const shot = async (name: string) => {
        await own(page).scrollIntoViewIfNeeded()
        await page.screenshot({ path: join(RENDERS!, `lsvoice-${name}-${width}.png`) })
      }
      await own(page).getByTestId('own-name').fill('me')
      await own(page).getByTestId('own-how').scrollIntoViewIfNeeded()
      await shot('consent')
      await own(page).getByTestId('own-consent').check()
      await recordClip(page)
      await own(page).getByTestId('own-keep').check()
      await own(page).getByTestId('own-create').scrollIntoViewIfNeeded()
      await page.screenshot({ path: join(RENDERS!, `lsvoice-clip-${width}.png`) })
      await own(page).getByTestId('own-create').click()
      await expect(own(page).getByTestId('own-voice')).toBeVisible()
      await page.getByRole('radio', { name: 'A voice of Local server' }).check()
      await page.getByTestId('tts-voice').selectOption('me')
      await page.getByTestId('tts-voice').scrollIntoViewIfNeeded()
      await page.screenshot({ path: join(RENDERS!, `lsvoice-made-${width}.png`) })
    })
})
