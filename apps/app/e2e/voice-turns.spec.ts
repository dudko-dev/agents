import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import {
  connectGoogle,
  mockAnthropic,
  mockGemini,
  plan,
  sidewaysScroll,
  type GeminiCall,
  type GeminiReply,
} from './providers.ts'
import { expect, test } from './test.ts'

/**
 * Voice turn by turn in the BUILT app (the waveform button): speech to text on the person's Google
 * key, the device's voice (a stubbed `speechSynthesis` that takes as long as its words) for the
 * answers. Speech is scripted: the microphone is a sound made in the page that the test lets
 * through for as long as a phrase takes, and the transcription model answers with the phrase's
 * words. The detector, the recorder and the chat are the app's own. Also run under the site's CSP
 * (`test:e2e:site`). `TURNS_RENDERS=<dir>` writes a picture of each state (phone, dark).
 */

const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium'
test.use({
  viewport: { width: 390, height: 844 },
  colorScheme: 'dark',
  launchOptions: {
    ...(existsSync(PREINSTALLED_CHROMIUM) ? { executablePath: PREINSTALLED_CHROMIUM } : {}),
    args: ['--autoplay-policy=no-user-gesture-required'],
  },
})

const ANSWER = [
  'Here is the plan for the trip.',
  'First of all book both flights before Friday.',
  'After that reserve the hotel next to the station.',
  'Then send the whole schedule to everybody in the team.',
  'Finally check the weather on the morning you leave.',
].join(' ')

/** The microphone and the device's voice of the page. */
const scripted = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>

    const tracks: MediaStreamTrack[] = []
    let audio: AudioContext | undefined
    let gate: GainNode | undefined
    let out: MediaStreamAudioDestinationNode | undefined
    // Harmonics that swell as syllables do, behind a closed gate.
    const sound = () => {
      if (out) return out
      audio = new AudioContext()
      out = audio.createMediaStreamDestination()
      gate = audio.createGain()
      gate.gain.value = 0
      const swell = audio.createGain()
      swell.gain.value = 0.55
      const depth = audio.createGain()
      depth.gain.value = 0.45
      const syllables = audio.createOscillator()
      syllables.frequency.value = 4
      syllables.connect(depth).connect(swell.gain)
      syllables.start()
      ;[180, 360, 540, 720].forEach((hz, n) => {
        const tone = audio!.createOscillator()
        tone.frequency.value = hz
        const level = audio!.createGain()
        level.gain.value = 0.22 / (n + 1)
        tone.connect(level).connect(swell)
        tone.start()
      })
      swell.connect(gate).connect(out)
      return out
    }
    const cloneStream = MediaStream.prototype.clone
    MediaStream.prototype.clone = function () {
      const stream = cloneStream.call(this)
      tracks.push(...stream.getTracks())
      return stream
    }
    navigator.mediaDevices.getUserMedia = async () => {
      const made = sound()
      await audio!.resume()
      return made.stream.clone()
    }
    w.__gate = (ms: number) => {
      const at = audio!.currentTime
      gate!.gain.cancelScheduledValues(at)
      gate!.gain.setValueAtTime(1, at)
      gate!.gain.setValueAtTime(0, at + ms / 1000)
    }
    w.__live = () => tracks.filter((t) => t.readyState === 'live').length

    const said: string[] = []
    w.__said = said
    const speaking = new Map<SpeechSynthesisUtterance, number>()
    const synth = {
      speaking: false,
      speak(u: SpeechSynthesisUtterance) {
        said.push(u.text)
        setTimeout(() => u.onstart?.(new Event('start') as never), 0)
        speaking.set(
          u,
          window.setTimeout(
            () => {
              speaking.delete(u)
              u.onend?.(new Event('end') as never)
            },
            Math.max(300, u.text.length * 45),
          ),
        )
      },
      cancel() {
        for (const [u, timer] of speaking) {
          clearTimeout(timer)
          speaking.delete(u)
          u.onerror?.({ error: 'interrupted' } as never)
        }
      },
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

/** A run waits here while the test looks at it. */
let held: Promise<void> | undefined
let release = () => {}
const hold = () => {
  held = new Promise((done) => (release = done))
}

/** The words the next phrases are written down as. */
let phrases: string[] = []

const script = (c: GeminiCall): GeminiReply => {
  if (c.system.startsWith('You answer one closed question')) {
    if (c.user.includes('finish reading')) return { text: 'finish' }
    return { text: c.user.includes('"wait"') ? 'stop' : 'message' }
  }
  if (c.stage === 'planner') return plan('Plan the trip')
  if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
  if (c.stage === 'executor')
    return /write the notes/.test(c.user) && c.functionResponses.length === 0
      ? { call: { name: 'fs_write', args: { path: 'notes.md', content: 'hi' } } }
      : { text: 'Done.' }
  return { text: ANSWER }
}

const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const mode = (page: Page) => page.getByRole('button', { name: 'Turn by turn', exact: true })
const title = (page: Page) => page.locator('.awr-face__head b')
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Turn by turn' })
const say = async (page: Page, words: string) => {
  phrases.push(words)
  await page.evaluate(() => (window as unknown as { __gate: (ms: number) => void }).__gate(900))
}
const said = (page: Page) =>
  page.evaluate(() => (window as unknown as { __said: string[] }).__said.join(' '))
const live = (page: Page) =>
  page.evaluate(() => (window as unknown as { __live: () => number }).__live())
const height = async (page: Page) =>
  Math.round((await page.locator('.awr-composer2').boundingBox())!.height)

const open = async (page: Page) => {
  phrases = []
  held = undefined
  await scripted(page)
  const gemini = await mockGemini(page, script, { transcribe: () => phrases.shift() ?? '' })
  // Over the mock: what the chat is asked waits while the test holds it.
  await page.route('https://generativelanguage.googleapis.com/**/models/*:*', async (route) => {
    await held
    await route.fallback()
  })
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(box(page)).toBeVisible()
  return gemini
}

const turnOn = async (page: Page, how: 'Start' | 'Start without autopilot' = 'Start') => {
  await mode(page).click()
  // A button that has just appeared takes no press.
  await page.waitForTimeout(800)
  await dialog(page).getByRole('button', { name: how, exact: true }).click()
  await expect(title(page)).toHaveText('Listening')
  // The detector learns the room's quiet first.
  await page.waitForTimeout(700)
}

const RENDERS = process.env.TURNS_RENDERS
const shot = async (page: Page, name: string) => {
  if (!RENDERS) return
  mkdirSync(RENDERS, { recursive: true })
  // A dialog is pictured once it has come in, not half way.
  await page
    .locator('dialog[open]')
    .evaluateAll((all) =>
      Promise.all(all.flatMap((el) => el.getAnimations()).map((animation) => animation.finished)),
    )
  await page.screenshot({ path: join(RENDERS, `${name}.png`), scale: 'device' })
}
// The pictures are a phone's (a finger's sizes), with the page moving as it does for a person.
if (RENDERS) test.use({ deviceScaleFactor: 2, isMobile: true, hasTouch: true, motion: true })

test('a phrase is sent as a message after the countdown, the answer is read, the person’s words stop it, and the rest is read from there', async ({
  page,
}) => {
  const gemini = await open(page)
  // Independent of the Listen button's switch.
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Voice' }).click()
  await page.getByRole('switch', { name: 'A Listen button on each answer' }).click()
  // Off unless chosen: over a loudspeaker the assistant can hear itself.
  const byVoice = page.getByRole('group', { name: 'Interrupt the reading by voice' })
  await expect(byVoice.getByRole('radio', { name: 'Off' })).toBeChecked()
  await byVoice.getByRole('radio', { name: 'Smart' }).check()
  await expect(byVoice).toContainText(
    'Keep talking for a second or two to stop the reading, then speak',
  )
  await byVoice.getByRole('radio', { name: 'Always' }).check()
  await expect(byVoice).toContainText('With headphones')
  await page.getByRole('button', { name: 'Back to the chat' }).click()

  await mode(page).click()
  await expect(dialog(page)).toContainText('Recognition: Google AI')
  await expect(dialog(page)).toContainText('Voice: ')
  await expect(dialog(page)).toContainText('Autopilot will be on for this mode')
  await expect(dialog(page)).toContainText('Speak to interrupt the reading')
  await expect(dialog(page)).toContainText('more reliably with headphones')
  await shot(page, '01-start')
  await page.waitForTimeout(800)
  await dialog(page).getByRole('button', { name: 'Start', exact: true }).click()
  await expect(title(page)).toHaveText('Listening')
  await page.waitForTimeout(700)
  await expect.poll(() => live(page)).toBeGreaterThan(0)
  const listening = await height(page)
  await shot(page, '02-listening')
  // The border says whose turn it is, though the focus is on a button inside the box.
  await mode(page).focus()
  const colour = (locator: Locator, property: 'borderTopColor' | 'backgroundColor') =>
    locator.evaluate((el, name) => getComputedStyle(el)[name], property)
  expect(await colour(page.locator('.awr-composer2'), 'borderTopColor')).toBe(
    await colour(mode(page), 'backgroundColor'),
  )

  hold()
  await say(page, 'plan my trip')
  if (RENDERS) {
    await page.waitForTimeout(700)
    await shot(page, '02-speaking')
  }
  await expect(title(page)).toHaveText(/^Sending in [12] s$/)
  await expect(page.locator('.awr-face__words')).toHaveText('plan my trip')
  await expect(page.getByRole('button', { name: 'Send now' })).toBeVisible()
  if (RENDERS) await page.waitForTimeout(500)
  expect(await height(page), 'counting down').toBe(listening)
  await shot(page, '03-countdown')

  await expect(title(page)).toHaveText('The agent is working')
  expect(await height(page), 'working').toBe(listening)
  await expect(page.locator('.awr-msg--user .awr-msg__bubble')).toHaveText('plan my trip')
  await shot(page, '04-working')
  release()

  await expect(title(page)).toHaveText('Reading the answer')
  expect(await height(page), 'reading').toBe(listening)
  await expect.poll(() => said(page)).toContain('Here is the plan')
  expect(gemini.calls.find((c) => c.stage === 'planner')?.user).toContain(
    'the person said the GOAL aloud',
  )
  await page.waitForTimeout(2500)
  await shot(page, '05-reading')
  await say(page, 'wait')
  await expect(title(page)).toHaveText('Listening')
  await expect(page.locator('.awr-readmark')).toHaveText('read up to here')
  await expect(page.getByRole('button', { name: 'Finish reading' })).toBeVisible()
  await page.waitForTimeout(2600)
  await expect(page.locator('.awr-msg--user')).toHaveCount(1)
  await shot(page, '06-stopped')

  const before = await said(page)
  await say(page, 'finish reading')
  await expect(title(page)).toHaveText('Reading on')
  await expect.poll(async () => (await said(page)).length).toBeGreaterThan(before.length)
  expect((await said(page)).slice(before.length), 'from the mark').not.toContain('Here is the plan')
  await shot(page, '07-reading-on')

  // Stopped again, and a new request: the model is told where the reading stopped.
  await page.getByRole('button', { name: 'Stop reading' }).last().click()
  await expect(title(page)).toHaveText('Listening')
  const asked = gemini.calls.length
  await say(page, 'what was next')
  await expect(page.locator('.awr-msg--user')).toHaveCount(2)
  await expect
    .poll(() => gemini.calls.slice(asked).find((c) => c.stage === 'planner')?.user ?? '')
    .toContain('was being read aloud and the person stopped it')

  await mode(page).click()
  await expect(page.locator('.awr-face')).toHaveCount(0)
  await expect.poll(() => live(page)).toBe(0)
})

test('by default nothing is heard over the reading: the stop button ends it', async ({ page }) => {
  await open(page)
  await mode(page).click()
  await expect(dialog(page)).toContainText('the stop button ends the reading')
  await expect(dialog(page)).not.toContainText('headphones')
  await shot(page, '12-start-closed')
  await page.waitForTimeout(800)
  await dialog(page).getByRole('button', { name: 'Start', exact: true }).click()
  await expect(title(page)).toHaveText('Listening')
  await page.waitForTimeout(700)

  await say(page, 'plan my trip')
  await expect(title(page)).toHaveText('Reading the answer')
  await expect(page.locator('.awr-face__hint')).toHaveText('Press stop to interrupt')
  await expect.poll(() => live(page), 'no microphone').toBe(0)
  await say(page, 'wait')
  await page.waitForTimeout(2500)
  await expect(title(page)).toHaveText('Reading the answer')
  await shot(page, '13-reading-closed')
  // Nobody recorded it, so nobody writes it down.
  phrases = []

  await page.locator('.awr-face__slot').getByRole('button', { name: 'Stop reading' }).click()
  await expect(title(page)).toHaveText('Listening')
  await expect(page.locator('.awr-readmark')).toHaveText('read up to here')
  await expect.poll(() => live(page)).toBeGreaterThan(0)
  await page.waitForTimeout(2600)
  await expect(page.locator('.awr-msg--user')).toHaveCount(1)
})

test('tapping the message box pauses; the waveform button ends it; a request for approval is asked by voice', async ({
  page,
}) => {
  await open(page)
  await turnOn(page, 'Start without autopilot')
  await box(page).click()
  await expect(page.locator('.awr-turnspause')).toContainText('Voice paused')
  await shot(page, '08-paused')
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(title(page)).toHaveText('Listening')
  await page.waitForTimeout(700)

  await say(page, 'write the notes')
  await expect(page.locator('.awr-approval')).toBeVisible()
  await expect(title(page)).toHaveText('Say “yes” or “no”')
  await shot(page, '09-approval')
  await page.locator('.awr-approval').getByRole('button', { name: 'Allow once' }).click()
  await expect(title(page)).toHaveText('Reading the answer')
  expect(await sidewaysScroll(page)).toBe(0)
  await mode(page).click()
  await expect.poll(() => live(page)).toBe(0)
})

test('Settings → Voice says what each mode runs on', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Voice' }).click()
  const turns = page.getByTestId('mode-turns')
  await expect(turns).toContainText('Turn by turn')
  await expect(turns).toContainText('Recognition: Google AI · Voice: ')
  await expect(page.getByTestId('mode-conversation')).toContainText('Conversation')
  await turns.getByRole('button', { name: 'Change: Turn by turn' }).click()
  await expect(page.getByTestId('stt-provider')).toBeInViewport()
  if (RENDERS) {
    await page
      .getByTestId('mode-conversation')
      .evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await shot(page, '10-settings')
  }
  expect(await sidewaysScroll(page)).toBe(0)
})

test('with nothing that writes speech down the button says what is missing and leads to the settings', async ({
  page,
}) => {
  await scripted(page)
  await mockAnthropic(page)
  await page.goto('./')
  await page.getByRole('button', { name: /^Anthropic/ }).click()
  await page.getByLabel('API key').fill('sk-ant-turns-test-key')
  await page.getByRole('button', { name: 'Connect' }).click()
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await mode(page).click()
  await expect(dialog(page)).toContainText('speech')
  await shot(page, '11-setup')
  await page.waitForTimeout(800)
  await dialog(page).getByRole('button', { name: 'Set up recognition' }).click()
  await expect(page.getByTestId('voice')).toBeVisible()
  await expect(page.locator('.awr-face')).toHaveCount(0)
})
