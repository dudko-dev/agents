import { existsSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { mockGemini, plan } from './gemini.ts'

/**
 * Voice in the demo, in a real page: a voice message recorded from Chromium's FAKE microphone
 * (`--use-fake-device-for-media-stream`: a tone, no device needed) through the real
 * `MediaRecorder`, sent, transcribed by the real `@ai-sdk/google` transcription model against the
 * scripted endpoint; and the Listen button of an answer read by a stubbed `speechSynthesis` (it
 * records what it is asked to say). Every track `getUserMedia` handed out is watched: when a
 * recording ends - attached, discarded - none is live.
 */

const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium'
const launch = (args: string[]) => ({
  ...(existsSync(PREINSTALLED_CHROMIUM) ? { executablePath: PREINSTALLED_CHROMIUM } : {}),
  args,
})
test.use({
  launchOptions: launch(['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']),
  permissions: ['microphone'],
})

/** Every track of the page's `getUserMedia`, and a `speechSynthesis` that records utterances. */
const instrument = async (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>
    const tracks: MediaStreamTrack[] = []
    w.__tracks = tracks
    const md = navigator.mediaDevices
    if (md?.getUserMedia) {
      const real = md.getUserMedia.bind(md)
      md.getUserMedia = async (c) => {
        const stream = await real(c)
        tracks.push(...stream.getTracks())
        return stream
      }
    }
    const said: { text: string; lang: string }[] = []
    const queue: { onstart?: () => void; onend?: () => void; onerror?: (e: object) => void }[] = []
    w.__said = said
    w.__finishSpeech = () => {
      const was = queue.splice(0)
      for (const u of was) u.onend?.()
    }
    const synth = {
      speaking: false,
      paused: false,
      speak(u: SpeechSynthesisUtterance) {
        said.push({ text: u.text, lang: u.lang })
        queue.push(u as never)
        if (queue.length === 1) setTimeout(() => u.onstart?.(new Event('start') as never), 0)
      },
      cancel() {
        const was = queue.splice(0)
        for (const u of was) u.onerror?.({ error: 'interrupted' })
      },
      pause() {
        synth.paused = true
      },
      resume() {
        synth.paused = false
      },
      getVoices: () => [],
      addEventListener() {},
      removeEventListener() {},
    }
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true })
  })

const liveTracks = (page: Page) =>
  page.evaluate(
    () =>
      ((window as unknown as { __tracks: MediaStreamTrack[] }).__tracks ?? []).filter(
        (t) => t.readyState === 'live',
      ).length,
  )

const openWithKey = async (page: Page) => {
  await page.goto('/')
  await page.getByPlaceholder('AIza…').fill('AIza-test-key')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
}

test('a voice message: recorded, attached, transcribed before planning, played in the chat', async ({
  page,
}) => {
  await instrument(page)
  const calls = await mockGemini(
    page,
    (c) => (c.stage === 'planner' ? plan('Answer the voice message') : { text: 'Booked for two.' }),
    { transcribe: () => 'Book a table for two at seven.' },
  )
  await openWithKey(page)
  await page.getByRole('button', { name: 'Record a voice message' }).click()
  const strip = page.locator('.awr-recording')
  await expect(strip).toContainText('Recording 0:0')
  await expect(page.getByRole('button', { name: 'Attach the recording' })).toBeEnabled()
  expect(await liveTracks(page)).toBe(1)
  // Send waits for the recording.
  await expect(page.getByRole('button', { name: 'Send' })).toBeDisabled()
  await page.waitForTimeout(1200)
  await page.getByRole('button', { name: 'Attach the recording' }).click()
  await expect(strip).toHaveCount(0)
  await expect(page.locator('.awr-files .awr-file__name')).toHaveText([/^voice-.*\.webm$/])
  expect(await liveTracks(page), 'the microphone is let go').toBe(0)
  await page.getByRole('button', { name: 'Send' }).click()

  const answer = page.locator('.awr-msg--assistant').last()
  await expect(answer.locator('.awr-msg__bubble')).toHaveText('Booked for two.')
  expect(calls.transcriptions).toHaveLength(1)
  expect(calls.transcriptions[0].mimeType).toBe('audio/webm')
  expect(calls.transcriptions[0].bytes).toBeGreaterThan(100)
  expect(calls.find((c) => c.stage === 'planner')?.user).toContain('Book a table for two at seven.')
  await expect(answer.locator('.awr-transcript__summary')).toContainText(/Transcript of voice-/)
  // The person's message plays the recording, read from the workspace into a blob: URL - the
  // recording alone, no text bubble, with its length.
  const user = page.locator('.awr-msg--user').last()
  const player = user.locator('audio')
  await expect(player).toHaveAttribute('src', /^blob:/)
  await expect(user.locator('.awr-msg__bubble')).toHaveCount(0)
  await expect(user.getByRole('group', { name: 'Voice message' })).toBeVisible()
  await expect(user.locator('.awr-msg__audiolen')).toHaveText(/^0:0[1-9]$/)
  await expect.poll(() => player.evaluate((a: HTMLAudioElement) => a.duration)).toBeGreaterThan(0.5)
})

test('a discarded recording sends nothing and lets the microphone go', async ({ page }) => {
  await instrument(page)
  const calls = await mockGemini(page, () => ({ text: 'ok' }))
  await openWithKey(page)
  await page.getByRole('button', { name: 'Record a voice message' }).click()
  await expect(page.locator('.awr-recording')).toBeVisible()
  await page.waitForTimeout(400)
  await page.getByRole('button', { name: 'Discard the recording' }).click()
  await expect(page.locator('.awr-recording')).toHaveCount(0)
  await expect(page.locator('.awr-files')).toHaveCount(0)
  expect(await liveTracks(page)).toBe(0)
  expect(calls.transcriptions).toHaveLength(0)
})

test('Listen reads the answer as words, one at a time, with Pause / Resume / Stop', async ({
  page,
}) => {
  await instrument(page)
  await mockGemini(page, (c) =>
    c.stage === 'planner'
      ? plan('Answer')
      : {
          text: '## Plan\n\n- Book **Luigi** at [the site](https://luigi.example)\n\n```js\nconst secret = 1\n```\n\nDone.',
        },
  )
  await openWithKey(page)
  for (const q of ['First', 'Second']) {
    await page.getByRole('textbox', { name: 'Message' }).fill(q)
    await page.getByRole('button', { name: 'Send' }).click()
    await expect(
      page.locator('.awr-msg--assistant').last().getByRole('button', { name: 'Listen' }),
    ).toBeVisible()
  }
  const [first, second] = await page.locator('.awr-msg--assistant').all()
  await first.getByRole('button', { name: 'Listen' }).click()
  await expect(first.getByRole('button', { name: 'Pause' })).toBeVisible()
  const said = await page.evaluate(
    () => (window as unknown as { __said: { text: string }[] }).__said,
  )
  const text = said.map((s) => s.text).join(' ')
  expect(text).toContain('Book Luigi at the site.')
  expect(text).not.toMatch(/[*#`]|const secret|https?:/)
  await first.getByRole('button', { name: 'Pause' }).click()
  await expect(first.getByRole('button', { name: 'Resume' })).toBeVisible()
  await first.getByRole('button', { name: 'Resume' }).click()
  // Another answer's Listen stops the first.
  await second.getByRole('button', { name: 'Listen' }).click()
  await expect(second.getByRole('button', { name: 'Stop reading' })).toBeVisible()
  await expect(first.getByRole('button', { name: 'Listen' })).toBeVisible()
  await second.getByRole('button', { name: 'Stop reading' }).click()
  await expect(second.getByRole('button', { name: 'Listen' })).toBeVisible()
  // Read to the end: the button comes back by itself.
  await second.getByRole('button', { name: 'Listen' }).click()
  await page.evaluate(() => (window as unknown as { __finishSpeech: () => void }).__finishSpeech())
  await expect(second.getByRole('button', { name: 'Listen' })).toBeVisible()
})

test.describe('the microphone refused', () => {
  test.use({ permissions: [] })
  test('a refused microphone is said in words, with how to allow it', async ({ page }) => {
    await instrument(page)
    await page.addInitScript(() => {
      // Headless Chromium has no prompt to refuse: the browser's refusal, as it comes.
      navigator.mediaDevices.getUserMedia = () =>
        Promise.reject(new DOMException('Permission denied', 'NotAllowedError'))
    })
    await mockGemini(page, () => ({ text: 'ok' }))
    await openWithKey(page)
    await page.getByRole('button', { name: 'Record a voice message' }).click()
    await expect(page.locator('.awr-notice')).toContainText(
      "The microphone is blocked for this site. Allow it in the browser's site settings",
    )
    await expect(page.locator('.awr-recording')).toHaveCount(0)
  })
})

test("Listen reads an answer in ITS language (a Russian answer in an English interface) and sits right under the answer's text", async ({
  page,
}) => {
  await instrument(page)
  await mockGemini(page, (c) =>
    c.stage === 'planner' ? plan('Answer') : { text: 'Готово: столик на двоих в семь.' },
  )
  await openWithKey(page)
  await page.getByRole('textbox', { name: 'Message' }).fill('Book a table')
  await page.getByRole('button', { name: 'Send' }).click()
  const answer = page.locator('.awr-msg--assistant').last()
  const listen = answer.getByRole('button', { name: 'Listen' })
  await expect(listen).toBeVisible()
  // Right under the text it reads: nothing of the answer between the bubble and the button.
  const between = await answer.evaluate((el) => {
    const bubble = el.querySelector('.awr-msg__bubble')!
    const control = el.querySelector('.awr-readaloud, [data-readaloud]') ?? null
    const button = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Listen'))
    const holder = control ?? button!.parentElement!
    let n = bubble.nextElementSibling
    let count = 0
    while (n && n !== holder && !n.contains(button!)) {
      count++
      n = n.nextElementSibling
    }
    return count
  })
  expect(between).toBe(0)
  await listen.click()
  await expect(answer.getByRole('button', { name: 'Pause' })).toBeVisible()
  const said = await page.evaluate(
    () => (window as unknown as { __said: { text: string; lang: string }[] }).__said,
  )
  expect(said.length).toBeGreaterThan(0)
  for (const s of said) expect(s.lang.toLowerCase().startsWith('ru'), s.lang).toBe(true)
  await answer.getByRole('button', { name: 'Stop reading' }).click()
})

/**
 * A `SpeechRecognition` of the test's own (headless Chromium's would send the voice to
 * Google): it starts at once, and after `stop()` it waits for `__endDictation(text)` - the words
 * come and it ends - so the finishing state can be looked at.
 */
const fakeRecognition = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>
    let current: Record<string, unknown> | undefined
    class FakeRecognition {
      lang = ''
      continuous = false
      interimResults = false
      onresult: ((ev: unknown) => void) | null = null
      onerror: ((ev: unknown) => void) | null = null
      onend: (() => void) | null = null
      start() {
        current = this as unknown as Record<string, unknown>
        w.__dictation = 'listening'
      }
      stop() {
        w.__dictation = 'stopping'
      }
      abort() {
        w.__dictation = 'aborted'
        this.onend?.()
      }
    }
    // Chromium has both names now; the hook takes the unprefixed one first.
    w.SpeechRecognition = FakeRecognition
    w.webkitSpeechRecognition = FakeRecognition
    w.__endDictation = (text: string) => {
      const rec = current as unknown as FakeRecognition | undefined
      if (!rec) return
      current = undefined
      rec.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: text } }] })
      rec.onend?.()
      w.__dictation = 'ended'
    }
  })

test('dictation: the mic is unmistakable while it listens - filled, a stop square, the time running - and a tap finishes it', async ({
  page,
}) => {
  await fakeRecognition(page)
  await mockGemini(page, () => ({ text: 'ok' }))
  await openWithKey(page)
  const mic = page.locator('.awr-mic')
  await expect(mic).toHaveAttribute('aria-pressed', 'false')
  await expect(mic).toHaveAccessibleName('Dictate (speech to text)')
  const idle = await mic.evaluate((el) => getComputedStyle(el).backgroundColor)

  await mic.click()
  await expect(mic).toHaveClass(/\bis-on\b/)
  await expect(mic).toHaveAttribute('aria-pressed', 'true')
  await expect(mic).toHaveAccessibleName('Listening — tap to finish')
  await expect(mic).toHaveAttribute('title', 'Stop dictation')
  // A solid fill, not the idle button's - and it stays so under the pointer (a phone's tap
  // leaves the button hovered; the shared hover rule used to paint it back).
  await mic.hover()
  const on = await mic.evaluate((el) => {
    const s = getComputedStyle(el)
    return { bg: s.backgroundColor, ring: getComputedStyle(el, '::after').animationName }
  })
  expect(on.bg).not.toBe(idle)
  // The danger colour itself (the time beside it is written in it), not a hover's grey.
  const danger = await page.locator('.awr-mic__time').evaluate((el) => getComputedStyle(el).color)
  expect(on.bg).toBe(danger)
  expect(on.ring).toBe('awr-mic-ring')
  await expect(mic.locator('rect')).toHaveCount(1) // the stop square
  // The time beside it runs.
  const time = page.locator('.awr-mic__time')
  await expect(time).toHaveText('0:00')
  await expect(time).toHaveText('0:01', { timeout: 3000 })
  await expect(time).toHaveText('0:02', { timeout: 3000 })

  // The tap: finishing - calm, a spinner, no ring, no time - then the words, and idle again.
  await mic.click()
  await expect
    .poll(() => page.evaluate(() => (window as never as Record<string, string>).__dictation))
    .toBe('stopping')
  await expect(mic).toHaveClass(/\bis-busy\b/)
  await expect(mic).not.toHaveClass(/\bis-on\b/)
  await expect(mic).toHaveAttribute('aria-pressed', 'false')
  await expect(mic).toHaveAttribute('aria-busy', 'true')
  await expect(mic).toHaveAccessibleName('Transcribing…')
  await expect(time).toHaveCount(0)
  expect(await mic.evaluate((el) => getComputedStyle(el, '::after').content)).toBe('none')
  await page.evaluate(() =>
    (window as never as { __endDictation: (t: string) => void }).__endDictation('Book a table'),
  )
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveValue('Book a table')
  await expect(mic).not.toHaveClass(/\bis-(on|busy)\b/)
  await expect(mic).toHaveAccessibleName('Dictate (speech to text)')
})

test.describe('dictation with reduced motion', () => {
  test.use({ reducedMotion: 'reduce' })
  test('the listening ring stands still', async ({ page }) => {
    await fakeRecognition(page)
    await mockGemini(page, () => ({ text: 'ok' }))
    await openWithKey(page)
    const mic = page.locator('.awr-mic')
    await mic.click()
    await expect(mic).toHaveClass(/\bis-on\b/)
    const ring = await mic.evaluate((el) => {
      const s = getComputedStyle(el, '::after')
      return { name: s.animationName, opacity: s.opacity, content: s.content }
    })
    expect(ring).toEqual({ name: 'none', opacity: '1', content: '""' })
  })
})
