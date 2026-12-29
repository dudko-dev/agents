import { existsSync, mkdirSync } from 'node:fs'
import type { Browser, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import {
  connectGoogle,
  fixture,
  mockChatApi,
  mockGemini,
  mockOpenAIAudio,
  mockOpenRouter,
  plan,
  sidewaysScroll,
  type ChatReply,
  type GeminiCall,
  type GeminiReply,
} from './providers.ts'

/**
 * Voice in the BUILT app: the composer's mic (dictation through the person's provider), voice
 * messages (recorded, sent, transcribed by the core before planning) and the Listen button (the
 * device's voices - a stubbed `speechSynthesis` that records what it is asked to say - or a
 * provider's, played from a `blob:` URL). The microphone is Chromium's FAKE device
 * (`--use-fake-device-for-media-stream`: a tone through the real `getUserMedia` and
 * `MediaRecorder`); every track it hands out is watched, and none may be live once a recording
 * ended. Every provider is answered by `page.route`; each request is read for the other
 * provider's key. Also run under the site's CSP (`test:e2e:site`: `media-src blob:`).
 * `VOICE_RENDERS=<dir>` writes the renders (desktop 1280, phone 390, dark, twice the pixels).
 */

const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium'
const FAKE_MIC = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
test.use({
  launchOptions: {
    ...(existsSync(PREINSTALLED_CHROMIUM) ? { executablePath: PREINSTALLED_CHROMIUM } : {}),
    args: FAKE_MIC,
  },
  permissions: ['microphone'],
})

const GOOGLE_KEY = 'AIza-test-key'
const OPENAI_KEY = 'sk-openai-voice-test-key'
const HEARD = 'Book a table for two at seven.'
const ANSWER =
  '## Booked\n\n- A table for **two** at [Luigi](https://luigi.example/book)\n\n```js\nconst secret = 42\n```\n\nEnjoy the evening.'

/** Every track `getUserMedia` handed out, and a `speechSynthesis` that records utterances. */
const instrument = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>
    const tracks: MediaStreamTrack[] = []
    w.__tracks = tracks
    w.__micAsked = 0
    const md = navigator.mediaDevices
    if (md?.getUserMedia) {
      const real = md.getUserMedia.bind(md)
      md.getUserMedia = async (c) => {
        w.__micAsked = (w.__micAsked as number) + 1
        const stream = await real(c)
        tracks.push(...stream.getTracks())
        return stream
      }
    }
    // Every chunk a recorder hands over is counted: a test waits for audio, not for a clock.
    w.__chunks = 0
    const Recorder = window.MediaRecorder
    if (Recorder) {
      class Counted extends Recorder {
        constructor(stream: MediaStream, options?: MediaRecorderOptions) {
          super(stream, options)
          this.addEventListener('dataavailable', () => {
            w.__chunks = (w.__chunks as number) + 1
          })
        }
      }
      window.MediaRecorder = Counted
    }
    const said: { text: string; lang: string }[] = []
    const queue: { onstart?: () => void; onend?: () => void; onerror?: (e: object) => void }[] = []
    w.__said = said
    w.__finishSpeech = () => {
      for (const u of queue.splice(0)) u.onend?.()
    }
    const synth = {
      speaking: false,
      speak(u: SpeechSynthesisUtterance) {
        said.push({ text: u.text, lang: u.lang })
        queue.push(u as never)
        if (queue.length === 1) setTimeout(() => u.onstart?.(new Event('start') as never), 0)
      },
      cancel() {
        for (const u of queue.splice(0)) u.onerror?.({ error: 'interrupted' })
      },
      pause() {},
      resume() {},
      getVoices: () => [
        { voiceURI: 'local-en', name: 'Ava', lang: 'en-US', localService: true, default: true },
        { voiceURI: 'net-en', name: 'Google US English', lang: 'en-US', localService: false },
      ],
      addEventListener() {},
      removeEventListener() {},
    }
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true })
  })

const live = (page: Page) =>
  page.evaluate(
    () =>
      ((window as unknown as { __tracks: MediaStreamTrack[] }).__tracks ?? []).filter(
        (t) => t.readyState === 'live',
      ).length,
  )
const micAsked = (page: Page) =>
  page.evaluate(() => (window as unknown as { __micAsked: number }).__micAsked)
const said = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __said: { text: string }[] }).__said.map((s) => s.text).join(' '),
  )

/** Wait until the recorder has handed over audio once more (a chunk a second). */
const recorded = async (page: Page) => {
  const before = await page.evaluate(() => (window as unknown as { __chunks: number }).__chunks)
  await page.waitForFunction(
    (n) => (window as unknown as { __chunks: number }).__chunks > n,
    before,
  )
}

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
const answer = (page: Page) => page.locator('.awr-msg--assistant').last()
const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const openVoice = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Voice' }).click()
}
const backToChat = (page: Page) => page.getByRole('button', { name: 'Back to the chat' }).click()

const script = (c: GeminiCall): GeminiReply =>
  c.stage === 'planner'
    ? plan('Answer the message')
    : c.stage === 'replanner'
      ? { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
      : c.stage === 'executor'
        ? { text: 'A table for two at seven, booked.' }
        : { text: ANSWER }

const start = async (page: Page) => {
  await instrument(page)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(box(page)).toBeVisible()
}

test('dictation: tap, speak, tap - the words land in the box (Google, its key), nothing sent, the mic let go', async ({
  page,
}) => {
  const gemini = await mockGemini(page, script, { transcribe: () => HEARD })
  await start(page)
  await page.getByRole('button', { name: 'Dictate', exact: true }).click()
  const listening = page.getByRole('button', { name: 'Listening — tap to finish' })
  await expect(listening).toBeVisible()
  // Not a toggle: the name says the state (a name that changes takes no aria-pressed - the APG).
  await expect(listening).not.toHaveAttribute('aria-pressed')
  await expect.poll(() => live(page)).toBe(1)
  await page.waitForTimeout(900)
  await listening.click()
  await expect(box(page)).toHaveValue(HEARD)
  expect(await live(page), 'every track stopped').toBe(0)
  expect(gemini.transcriptions).toHaveLength(1)
  expect(gemini.transcriptions[0]).toMatchObject({
    model: 'gemini-3.5-transcribe',
    mimeType: 'audio/webm',
    key: GOOGLE_KEY,
  })
  expect(gemini.transcriptions[0].bytes).toBeGreaterThan(200)
  // The words are the person's to edit: nothing went to the chat model.
  expect(gemini.calls.filter((c) => c.stage === 'planner')).toHaveLength(0)
  // Dictation adds to what is typed.
  await box(page).fill('Note:')
  await page.getByRole('button', { name: 'Dictate', exact: true }).click()
  await page.waitForTimeout(500)
  await page.getByRole('button', { name: 'Listening — tap to finish' }).click()
  await expect(box(page)).toHaveValue(`Note: ${HEARD}`)
  expect(await live(page)).toBe(0)
})

test('a voice message: recorded, sent, transcribed before planning and answered; the chat plays it and shows its transcript', async ({
  page,
}) => {
  const gemini = await mockGemini(page, script, { transcribe: () => HEARD })
  await start(page)
  await page.getByRole('button', { name: 'Record a voice message' }).click()
  await expect(page.getByRole('button', { name: 'Attach the recording' })).toBeEnabled()
  await expect(page.locator('.awr-recording')).toContainText('Recording 0:0')
  expect(await live(page)).toBe(1)
  await page.waitForTimeout(1200)
  await page.getByRole('button', { name: 'Attach the recording' }).click()
  await expect(page.locator('.awr-files .awr-file__name')).toHaveText([/^voice-.*\.webm$/])
  expect(await live(page), 'the mic let go once the recording is attached').toBe(0)
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(answer(page).locator('.awr-msg__bubble')).toContainText('Enjoy the evening.')
  expect(gemini.transcriptions).toHaveLength(1)
  expect(gemini.transcriptions[0].key).toBe(GOOGLE_KEY)
  // The language model read the words, never the audio.
  const planner = gemini.calls.find((c) => c.stage === 'planner')?.user ?? ''
  expect(planner).toContain(HEARD)
  expect(planner).toContain('See the attachments.')
  expect(planner).not.toContain('(attachments)')
  expect(gemini.calls.flatMap((c) => c.images)).toHaveLength(0)
  await expect(answer(page).locator('.awr-transcript__summary')).toContainText(
    /Transcript of voice-/,
  )
  const user = page.locator('.awr-msg--user').last()
  const player = user.locator('audio')
  await expect(player).toHaveAttribute('src', /^blob:/)
  await expect(player).toHaveAttribute('aria-label', /^Voice message voice-.*\(0:0\d\)$/)
  // A message of attachments only: no text bubble ("(attachments)" no more) - the recording,
  // named as a group, and its length as the recorder measured it.
  await expect(user.locator('.awr-msg__bubble')).toHaveCount(0)
  await expect(user.getByRole('group', { name: 'Voice message' })).toBeVisible()
  await expect(user.locator('.awr-msg__audiolen')).toHaveText(/^0:0[1-9]$/)
  // Chrome's WebM carries no duration: the player is made to read it, so its time is right too.
  await expect.poll(() => player.evaluate((a: HTMLAudioElement) => a.duration)).toBeGreaterThan(0.5)
  expect(await player.evaluate((a: HTMLAudioElement) => Number.isFinite(a.duration))).toBe(true)
  expect(await player.evaluate((a: HTMLAudioElement) => a.currentTime)).toBe(0)
  // The chat is titled by what was said, once the transcript is there.
  await expect(page.locator('.awr-history__item.is-active .awr-history__title')).toHaveText(HEARD)
})

test('a voice message whose transcription failed: the chat is titled "Voice message", the failure said in words', async ({
  page,
}) => {
  const gemini = await mockGemini(page, script, { transcribe: () => ({ status: 500 }) })
  await start(page)
  await page.getByRole('button', { name: 'Record a voice message' }).click()
  await expect(page.getByRole('button', { name: 'Attach the recording' })).toBeEnabled()
  await page.waitForTimeout(800)
  await page.getByRole('button', { name: 'Attach the recording' }).click()
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(answer(page).locator('.run-error')).toContainText(
    'The provider answered with an error (500)',
  )
  expect(gemini.transcriptions).toHaveLength(1)
  // Nothing reached the chat model: the run ended before planning.
  expect(gemini.calls.filter((c) => c.stage === 'planner')).toHaveLength(0)
  const user = page.locator('.awr-msg--user').last()
  await expect(user.locator('.awr-msg__bubble')).toHaveCount(0)
  await expect(user.getByRole('group', { name: 'Voice message' })).toBeVisible()
  await expect(page.locator('.awr-history__item.is-active .awr-history__title')).toHaveText(
    'Voice message',
  )
})

test("Listen: the device's voice reads the answer as words - no markers, no code - one at a time, Pause / Resume / Stop", async ({
  page,
}) => {
  await mockGemini(page, script)
  await start(page)
  await send(page, 'Book it')
  await expect(answer(page).getByRole('button', { name: 'Listen' })).toBeVisible()
  await answer(page).getByRole('button', { name: 'Listen' }).click()
  await expect(answer(page).getByRole('button', { name: 'Pause' })).toBeVisible()
  const text = await said(page)
  expect(text).toContain('A table for two at Luigi.')
  expect(text).toContain('Enjoy the evening.')
  expect(text).not.toMatch(/[*#`]|secret|https?:/)
  await answer(page).getByRole('button', { name: 'Pause' }).click()
  await answer(page).getByRole('button', { name: 'Resume' }).click()
  await answer(page).getByRole('button', { name: 'Stop reading' }).click()
  await expect(answer(page).getByRole('button', { name: 'Listen' })).toBeVisible()
  // Read to the end: the button comes back by itself.
  await answer(page).getByRole('button', { name: 'Listen' }).click()
  await page.evaluate(() => (window as unknown as { __finishSpeech: () => void }).__finishSpeech())
  await expect(answer(page).getByRole('button', { name: 'Listen' })).toBeVisible()
})

test("Listen with Google's voice (chosen in Settings): the text to its TTS with its key, played from a blob: URL", async ({
  page,
}) => {
  const gemini = await mockGemini(page, script)
  await start(page)
  await send(page, 'Book it')
  await expect(answer(page).getByRole('button', { name: 'Listen' })).toBeVisible()
  await openVoice(page)
  await page.getByTestId('tts-provider').selectOption('google')
  await expect(page.getByTestId('tts-sends')).toContainText('Google AI')
  await page.getByTestId('tts-voice').selectOption('Puck')
  await backToChat(page)
  await answer(page).getByRole('button', { name: 'Listen' }).click()
  // The 0.2-second WAV plays through and the button comes back.
  await expect.poll(() => gemini.speeches.length).toBe(1)
  await expect(answer(page).getByRole('button', { name: 'Listen' })).toBeVisible()
  // It played (a refused blob: - the CSP's media-src - would end it with an error here).
  await expect(answer(page).locator('.awr-readaloud__error')).toHaveCount(0)
  expect(gemini.speeches[0]).toMatchObject({
    model: 'gemini-3.8-flash-lite-tts',
    voice: 'Puck',
    key: GOOGLE_KEY,
  })
  expect(gemini.speeches[0].text).toContain('A table for two at Luigi.')
  expect(gemini.speeches[0].text).not.toMatch(/secret|```/)
  expect(await said(page), "the device's voice said nothing").toBe('')
})

test('guard: Settings off - no mic, no record button, no Listen; nothing recorded or sent', async ({
  page,
}) => {
  const gemini = await mockGemini(page, script, { transcribe: () => HEARD })
  await start(page)
  await openVoice(page)
  for (const name of ['Dictation: the microphone in the message box', 'Voice messages'])
    await page.getByRole('switch', { name }).click()
  await page.getByRole('switch', { name: 'A Listen button on each answer' }).click()
  await backToChat(page)
  await send(page, 'Book it')
  await expect(answer(page).locator('.awr-msg__bubble')).toContainText('Enjoy the evening.')
  await expect(page.getByRole('button', { name: 'Dictate', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Record a voice message' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Listen' })).toHaveCount(0)
  expect(await micAsked(page)).toBe(0)
  expect(gemini.transcriptions).toHaveLength(0)
  expect(gemini.speeches).toHaveLength(0)
})

test('the microphone refused: said in words, with how to allow it - nothing recorded', async ({
  page,
}) => {
  await mockGemini(page, script)
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException('Permission denied', 'NotAllowedError'))
  })
  await start(page)
  await page.getByRole('button', { name: 'Dictate', exact: true }).click()
  await expect(page.locator('.awr-notice')).toContainText(
    "The microphone is blocked for this site. Allow it in the browser's site settings",
  )
  await page.getByRole('button', { name: 'Record a voice message' }).click()
  await expect(page.locator('.awr-recording')).toHaveCount(0)
  await expect(box(page)).toHaveValue('')
})

test('OpenAI transcribes while Google chats: each provider gets its own key, never the other', async ({
  page,
}) => {
  const gemini = await mockGemini(page, script)
  const openaiChat = await mockChatApi(
    page,
    'https://api.openai.com/v1',
    fixture('openai-models.json'),
  )
  const openai = await mockOpenAIAudio(page, () => HEARD)
  await start(page)
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.locator('[data-provider="openai"]').getByRole('button', { name: 'Connect' }).click()
  await page.getByLabel('API key').fill(OPENAI_KEY)
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByRole('heading', { name: 'Models' })).toBeVisible()
  // Back from the models is Settings, where the provider was connected.
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await page.getByRole('tab', { name: 'Voice' }).click()
  await page.getByTestId('stt-provider').selectOption('openai')
  await expect(page.getByTestId('stt-sends')).toContainText('OpenAI')
  await backToChat(page)
  await page.getByRole('button', { name: 'Dictate', exact: true }).click()
  await page.waitForTimeout(700)
  await page.getByRole('button', { name: 'Listening — tap to finish' }).click()
  await expect(box(page)).toHaveValue(HEARD)
  expect(openai.transcriptions).toHaveLength(1)
  expect(openai.transcriptions[0]).toMatchObject({ key: OPENAI_KEY, mimeType: 'audio/webm' })
  expect(gemini.transcriptions).toHaveLength(0)
  // Every request of each provider read for the other's key.
  const google = gemini.raw
  const openaiAll = [...openai.raw, ...openaiChat.requests.map((r) => r.raw)]
  expect(google.length).toBeGreaterThan(0)
  expect(openaiAll.length).toBeGreaterThan(0)
  for (const r of google) expect(r).not.toContain(OPENAI_KEY)
  for (const r of openaiAll) expect(r).not.toContain(GOOGLE_KEY)
})

/** Connect OpenAI from Settings (Google chats) and open Settings → Voice. */
const connectOpenAIForVoice = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.locator('[data-provider="openai"]').getByRole('button', { name: 'Connect' }).click()
  await page.getByLabel('API key').fill(OPENAI_KEY)
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByRole('heading', { name: 'Models' })).toBeVisible()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await page.getByRole('tab', { name: 'Voice' }).click()
}

test("OpenAI's speech models are gone though listed: Listen reads with the device's voice and says so; then OpenAI is not offered and another voice reads", async ({
  page,
}) => {
  const gemini = await mockGemini(page, script)
  await mockChatApi(page, 'https://api.openai.com/v1', fixture('openai-models.json'))
  const openai = await mockOpenAIAudio(
    page,
    () => HEARD,
    (model) => /tts/.test(model),
  )
  await start(page)
  await send(page, 'Book it')
  await expect(answer(page).getByRole('button', { name: 'Listen' })).toBeVisible()
  await connectOpenAIForVoice(page)
  await page.getByTestId('tts-provider').selectOption('openai')
  await expect(page.getByTestId('tts-sends')).toContainText('OpenAI')
  await backToChat(page)
  await answer(page).getByRole('button', { name: 'Listen' }).click()
  // Every listed speech model is asked once, then the device reads the same answer.
  await expect(page.getByTestId('read-replaced')).toContainText('OpenAI')
  await expect.poll(() => said(page)).toContain('A table for two at Luigi.')
  await expect(answer(page).locator('.awr-readaloud__error')).toHaveCount(0)
  expect(openai.speeches.map((s) => s.model).sort()).toEqual(['gpt-4o-mini-tts', 'tts-1'])
  await page.evaluate(() => (window as unknown as { __finishSpeech: () => void }).__finishSpeech())
  await expect(answer(page).getByRole('button', { name: 'Listen' })).toBeVisible()
  // The next press: the voice of another connected provider, and no more calls to OpenAI.
  await page.getByTestId('read-replaced').getByRole('button').click()
  await openVoice(page)
  await expect(page.getByTestId('tts-provider').locator('option[value="openai"]')).toHaveCount(0)
  await backToChat(page)
  await answer(page).getByRole('button', { name: 'Listen' }).click()
  await expect.poll(() => gemini.speeches.length).toBe(1)
  await expect(page.getByTestId('read-replaced')).toContainText('OpenAI')
  expect(openai.speeches).toHaveLength(2)
})

test('a transcription model that is gone: the recording goes to the next listed one, the words land in the box', async ({
  page,
}) => {
  await mockGemini(page, script)
  await mockChatApi(page, 'https://api.openai.com/v1', fixture('openai-models.json'))
  const openai = await mockOpenAIAudio(
    page,
    () => HEARD,
    (model) => model === 'gpt-transcribe',
  )
  await start(page)
  await connectOpenAIForVoice(page)
  await page.getByTestId('stt-provider').selectOption('openai')
  await backToChat(page)
  await page.getByRole('button', { name: 'Dictate', exact: true }).click()
  await recorded(page)
  await page.getByRole('button', { name: 'Listening — tap to finish' }).click()
  await expect(box(page)).toHaveValue(HEARD)
  expect(openai.transcriptions.map((c) => c.model)).toEqual(['gpt-transcribe', 'gpt-4o-transcribe'])
})

for (const width of [320, 390]) {
  test(`a phone ${width} px: recording in the composer and Settings → Voice without sideways scroll`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 760 })
    await mockGemini(page, script)
    await start(page)
    await page.getByRole('button', { name: 'Record a voice message' }).click()
    await expect(page.getByRole('button', { name: 'Attach the recording' })).toBeEnabled()
    expect(await sidewaysScroll(page)).toBe(0)
    const strip = await page.locator('.awr-recording').boundingBox()
    expect(strip!.x + strip!.width).toBeLessThanOrEqual(width)
    await page.getByRole('button', { name: 'Discard the recording' }).click()
    expect(await live(page)).toBe(0)
    // A voice message sent: its player and its length fit the column.
    await page.getByRole('button', { name: 'Record a voice message' }).click()
    await expect(page.getByRole('button', { name: 'Attach the recording' })).toBeEnabled()
    await page.waitForTimeout(1100)
    await page.getByRole('button', { name: 'Attach the recording' }).click()
    await page.getByRole('button', { name: 'Send' }).click()
    const user = page.locator('.awr-msg--user').last()
    await expect(user.locator('audio')).toBeVisible()
    await expect(user.locator('.awr-msg__audiolen')).toBeVisible()
    const player = (await user.locator('audio').boundingBox())!
    const length = (await user.locator('.awr-msg__audiolen').boundingBox())!
    expect(player.x).toBeGreaterThanOrEqual(0)
    expect(length.x + length.width).toBeLessThanOrEqual(width)
    expect(player.width, 'the player keeps a usable width').toBeGreaterThanOrEqual(150)
    expect(await sidewaysScroll(page)).toBe(0)
    await openVoice(page)
    await expect(page.getByTestId('voice')).toBeVisible()
    expect(await sidewaysScroll(page)).toBe(0)
  })
}

test("the browser's own recognition is a choice that says where the voice goes, never the default", async ({
  page,
}) => {
  await mockGemini(page, script)
  await start(page)
  await openVoice(page)
  const engine = page.getByTestId('dictation-engine')
  await expect(engine.getByRole('radio', { name: 'Google AI, with your key' })).toBeChecked()
  await expect(
    engine.getByRole('radio', { name: "The browser's own speech service" }),
  ).not.toBeChecked()
  await expect(page.getByTestId('browser-note')).toContainText('Google in Chrome, Apple in Safari')
})

// ── OpenRouter only: speech to text through a chat model that takes audio ─────

const OPENROUTER_KEY = 'sk-or-not-a-real-key'
const OR_LISTING = fixture('voice/openrouter-models-audio.json')
const orScript = (c: { stage: string }): ChatReply =>
  c.stage === 'planner'
    ? (plan('Answer the message') as ChatReply)
    : c.stage === 'replanner'
      ? { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
      : c.stage === 'executor'
        ? { text: 'A table for two at seven, booked.' }
        : { text: ANSWER }

const startOpenRouter = async (page: Page) => {
  await instrument(page)
  await page.goto('./')
  await page.getByRole('button', { name: /^OpenRouter/ }).click()
  await page.getByLabel('API key').fill(OPENROUTER_KEY)
  await page.getByRole('button', { name: 'Connect' }).click()
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(box(page)).toBeVisible()
}

test('OpenRouter only - dictation: the recording as WAV audio input of a model that takes audio, the words in the box, its key; nothing to the chat model', async ({
  page,
}) => {
  const or = await mockOpenRouter(
    page,
    OR_LISTING,
    orScript,
    () => `<transcript>${HEARD}</transcript>`,
  )
  await startOpenRouter(page)
  await page.getByRole('button', { name: 'Dictate', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Listening — tap to finish' })).toBeVisible()
  await expect.poll(() => live(page)).toBe(1)
  await recorded(page)
  await page.getByRole('button', { name: 'Listening — tap to finish' }).click()
  await expect(box(page)).toHaveValue(HEARD)
  expect(await live(page), 'every track stopped').toBe(0)
  expect(or.audio).toHaveLength(1)
  const call = or.audio[0]
  // The model whose listing bills audio at the lowest price (not the lowest TEXT price: Voxtral's).
  expect(call).toMatchObject({ model: 'google/gemini-3.5-flash-lite', format: 'wav', wav: true })
  expect(call.key).toBe(OPENROUTER_KEY)
  expect(call.temperature).toBe(0)
  expect(call.tools).toBeUndefined()
  expect(call.system).toContain('speech-to-text engine')
  // At least a second of 16 kHz 16-bit mono: the recording itself, decoded on the device.
  expect(call.bytes).toBeGreaterThan(44 + 16_000 * 2 * 0.9)
  // The words are the person's to edit: nothing went to the chat model.
  expect(or.calls.filter((c) => c.stage === 'planner')).toHaveLength(0)
})

test('OpenRouter only - guard: an answer that is not a transcript is said, and never lands in the box', async ({
  page,
}) => {
  const or = await mockOpenRouter(
    page,
    OR_LISTING,
    orScript,
    () => 'Sure! I booked a table for two.',
  )
  await startOpenRouter(page)
  await page.getByRole('button', { name: 'Dictate', exact: true }).click()
  await recorded(page)
  await page.getByRole('button', { name: 'Listening — tap to finish' }).click()
  await expect(
    page.getByText(/Speech to text did not work: The model did not answer with a transcript/),
  ).toBeVisible()
  await expect(box(page)).toHaveValue('')
  expect(or.audio).toHaveLength(1)
  expect(await live(page)).toBe(0)
})

test("OpenRouter only - a voice message transcribed before planning; Listen reads with the device's voice (OpenRouter has none here)", async ({
  page,
}) => {
  const or = await mockOpenRouter(
    page,
    OR_LISTING,
    orScript,
    () => `<transcript>${HEARD}</transcript>`,
  )
  await startOpenRouter(page)
  await page.getByRole('button', { name: 'Record a voice message' }).click()
  await expect(page.getByRole('button', { name: 'Attach the recording' })).toBeEnabled()
  await recorded(page)
  await page.getByRole('button', { name: 'Attach the recording' }).click()
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(answer(page).locator('.awr-msg__bubble')).toContainText('Enjoy the evening.')
  expect(or.audio).toHaveLength(1)
  expect(or.audio[0]).toMatchObject({ format: 'wav', wav: true, key: OPENROUTER_KEY })
  const planner = or.calls.find((c) => c.stage === 'planner')?.user ?? ''
  expect(planner).toContain(HEARD)
  // The chat models got the words, never the audio.
  for (const c of or.calls) expect(c.raw).not.toContain('input_audio')
  await answer(page).getByRole('button', { name: 'Listen' }).click()
  await expect(answer(page).getByRole('button', { name: 'Pause' })).toBeVisible()
  expect(await said(page)).toContain('Enjoy the evening.')
  await answer(page).getByRole('button', { name: 'Stop reading' }).click()
  // No speech request of any kind went to OpenRouter.
  for (const r of or.requests) expect(r.url).not.toMatch(/audio|speech/)
})

for (const width of [320, 390, 1280]) {
  test(`OpenRouter only - Settings → Voice at ${width} px: OpenRouter, its audio models, what is sent where; read aloud by the device; no sideways scroll`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await mockOpenRouter(page, OR_LISTING, orScript)
    await startOpenRouter(page)
    await openVoice(page)
    await expect(page.getByTestId('stt-none')).toHaveCount(0)
    // The one provider that can (beside "On this device"): chosen, its name in what is sent where.
    await expect(page.getByTestId('stt-provider')).toHaveValue('openrouter')
    await expect(page.getByTestId('stt-model')).toContainText('Gemini 3.5 Flash Lite')
    const options = await page.getByTestId('stt-model').locator('option').allTextContents()
    expect(options.join('|')).toContain('Voxtral')
    expect(options.join('|')).toContain('Gemini 3.8 Flash')
    expect(options.join('|')).not.toContain('Claude')
    await expect(page.getByTestId('stt-sends')).toContainText('OpenRouter')
    await expect(page.getByTestId('voice')).toContainText(
      "OpenRouter passes it to the chosen model's own provider",
    )
    await expect(
      page.getByTestId('tts-provider').locator('option', { hasText: 'A voice of' }),
    ).toHaveCount(0)
    await expect(
      page
        .getByTestId('dictation-engine')
        .getByRole('radio', { name: 'OpenRouter, with your key' }),
    ).toBeChecked()
    expect(await sidewaysScroll(page)).toBe(0)
  })
}

// ── renders ──────────────────────────────────────────────────────────────────

const RENDERS = process.env.VOICE_RENDERS
const SIZES = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'phone-390', width: 390, height: 844 },
  { name: 'phone-320', width: 320, height: 640 },
]
const contextAt = (browser: Browser, baseURL: string | undefined, size: (typeof SIZES)[number]) =>
  browser.newContext({
    baseURL,
    viewport: { width: size.width, height: size.height },
    deviceScaleFactor: 2,
    colorScheme: 'dark',
    serviceWorkers: 'block',
    locale: 'en-US',
    permissions: ['microphone'],
  })

for (const size of SIZES) {
  test(`renders at ${size.name}`, async ({ browser, baseURL }) => {
    test.skip(!RENDERS, 'VOICE_RENDERS=<dir> writes the renders')
    mkdirSync(RENDERS!, { recursive: true })
    const context = await contextAt(browser, baseURL, size)
    const page = await context.newPage()
    await mockGemini(page, script, { transcribe: () => HEARD })
    await start(page)
    await page.getByRole('button', { name: 'Record a voice message' }).click()
    await expect(page.getByRole('button', { name: 'Attach the recording' })).toBeEnabled()
    await page.waitForTimeout(2300)
    await page.screenshot({ path: `${RENDERS}/composer-recording-${size.name}.png` })
    await page.getByRole('button', { name: 'Attach the recording' }).click()
    await page.getByRole('button', { name: 'Send' }).click()
    await expect(answer(page).locator('.awr-msg__bubble')).toContainText('Enjoy the evening.')
    await answer(page).locator('.awr-transcript__summary').click()
    await page.screenshot({ path: `${RENDERS}/voice-message-${size.name}.png` })
    await answer(page).getByRole('button', { name: 'Listen' }).click()
    await expect(answer(page).getByRole('button', { name: 'Pause' })).toBeVisible()
    await answer(page).locator('.awr-readaloud').scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${RENDERS}/read-aloud-${size.name}.png` })
    await answer(page).getByRole('button', { name: 'Stop reading' }).click()
    await openVoice(page)
    await page.getByTestId('tts-provider').selectOption('google')
    // The whole tab in one picture: a window as tall as the page (the header is sticky).
    await page.setViewportSize({ width: size.width, height: 2200 })
    await page.screenshot({ path: `${RENDERS}/settings-voice-${size.name}.png` })
    await context.close()
  })
}

for (const size of SIZES) {
  test(`renders OpenRouter only at ${size.name}`, async ({ browser, baseURL }) => {
    test.skip(!RENDERS, 'VOICE_RENDERS=<dir> writes the renders')
    mkdirSync(RENDERS!, { recursive: true })
    const context = await contextAt(browser, baseURL, size)
    const page = await context.newPage()
    await mockOpenRouter(page, OR_LISTING, orScript, () => `<transcript>${HEARD}</transcript>`)
    await startOpenRouter(page)
    await page.getByRole('button', { name: 'Dictate', exact: true }).click()
    await recorded(page)
    await page.getByRole('button', { name: 'Listening — tap to finish' }).click()
    await expect(box(page)).toHaveValue(HEARD)
    await page.screenshot({ path: `${RENDERS}/openrouter-dictated-${size.name}.png` })
    await openVoice(page)
    await expect(page.getByTestId('stt-model')).toContainText('Gemini 3.5 Flash Lite')
    await page.setViewportSize({ width: size.width, height: 2200 })
    await page.screenshot({ path: `${RENDERS}/openrouter-settings-voice-${size.name}.png` })
    await context.close()
  })
}
