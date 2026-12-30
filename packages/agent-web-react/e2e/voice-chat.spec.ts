import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { VOICE_DETECTOR_WORKLET } from '@dudko.dev/agent-web-ui/voice-session'
import { startPageServer, type IPageServer } from './page-server.ts'
import { expect, test } from './test.ts'

// The ui package's speech detector and voice conversation (`./voice-session`) on a real
// `getUserMedia`, AudioWorklet and audio element. Chromium's fake microphone plays the file made
// here: quiet, a second of a voice-like sound, quiet.

const RATE = 48_000
const fakeSpeech = (): string => {
  const [before, sound, after] = [3, 1.2, 6]
  const samples = RATE * (before + sound + after)
  const file = Buffer.alloc(44 + samples * 2)
  file.write('RIFF', 0)
  file.writeUInt32LE(36 + samples * 2, 4)
  file.write('WAVEfmt ', 8)
  file.writeUInt32LE(16, 16)
  file.writeUInt16LE(1, 20)
  file.writeUInt16LE(1, 22)
  file.writeUInt32LE(RATE, 24)
  file.writeUInt32LE(RATE * 2, 28)
  file.writeUInt16LE(2, 32)
  file.writeUInt16LE(16, 34)
  file.write('data', 36)
  file.writeUInt32LE(samples * 2, 40)
  for (let i = RATE * before; i < RATE * (before + sound); i++) {
    const t = i / RATE
    // Harmonics that swell four times a second, as syllables do: noise suppression keeps it.
    const tone = [180, 360, 540, 720].reduce((sum, hz, n) => {
      return sum + Math.sin(2 * Math.PI * hz * t) / (n + 1)
    }, 0)
    const swell = 0.55 + 0.45 * Math.sin(2 * Math.PI * 4 * t)
    file.writeInt16LE(Math.round(tone * swell * 7000), 44 + i * 2)
  }
  const path = join(mkdtempSync(join(tmpdir(), 'dd-fake-mic-')), 'speech.wav')
  writeFileSync(path, file)
  return path
}

const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium'
test.use({
  permissions: ['microphone'],
  launchOptions: {
    ...(existsSync(PREINSTALLED_CHROMIUM) ? { executablePath: PREINSTALLED_CHROMIUM } : {}),
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      `--use-file-for-fake-audio-capture=${fakeSpeech()}`,
      '--autoplay-policy=no-user-gesture-required',
    ],
  },
})

let server: IPageServer
/** The same page under a policy that loads no script from a `blob:` URL. */
let strict: IPageServer
test.beforeAll(async () => {
  server = await startPageServer('voice-chat-page.ts')
  strict = await startPageServer('voice-chat-page.ts', {
    headers: { 'content-security-policy': "script-src 'self'; worker-src 'self'" },
    files: { '/vad.js': { type: 'text/javascript', body: VOICE_DETECTOR_WORKLET } },
  })
})
test.afterAll(async () => {
  await server?.close()
  await strict?.close()
})

test('the detector hears the sound and not the quiet, and lets the microphone go', async ({
  page,
}) => {
  await page.goto(server.url)
  await expect(page.locator('#status')).toHaveText('ready')
  expect(await page.evaluate(() => window.voiceChat.startDetector())).toBeUndefined()
  // Echo cancellation was asked for.
  const [asked] = await page.evaluate(() => window.voiceChat.asked())
  expect(asked.audio).toMatchObject({ echoCancellation: 'all', noiseSuppression: true })

  await expect
    .poll(() => page.evaluate(() => window.voiceChat.detector().speech), { timeout: 15_000 })
    .toBeGreaterThan(10)
  await page.waitForTimeout(3000)
  const heard = await page.evaluate(() => window.voiceChat.detector())
  expect(heard.frameMs).toBeCloseTo(20, 0)
  expect(heard.quiet, 'the quiet around it is not speech').toBeGreaterThan(heard.speech)
  expect(heard.loudest).toBeGreaterThan(0.3)
  expect(heard.leastLag).toBeGreaterThanOrEqual(0)
  expect(heard.mostLag).toBeLessThan(1000)

  await page.evaluate(() => window.voiceChat.stopDetector())
  await expect.poll(() => page.evaluate(() => window.voiceChat.live())).toBe(0)
})

test('a page with no blob: for scripts serves the worklet itself', async ({ page }) => {
  await page.goto(strict.url)
  await expect(page.locator('#status')).toHaveText('ready')
  // Without `workletUrl` the policy refuses it, and the microphone is let go.
  expect(await page.evaluate(() => window.voiceChat.startDetector())).toBeTruthy()
  await expect.poll(() => page.evaluate(() => window.voiceChat.live())).toBe(0)

  expect(await page.evaluate(() => window.voiceChat.startDetector('/vad.js'))).toBeUndefined()
  await expect
    .poll(() => page.evaluate(() => window.voiceChat.detector().frames))
    .toBeGreaterThan(10)
  await page.evaluate(() => window.voiceChat.stopDetector())
  await expect.poll(() => page.evaluate(() => window.voiceChat.live())).toBe(0)
})

test('what is heard runs the chat’s agent, and its answer is said', async ({ page }) => {
  await page.goto(server.url)
  await expect(page.locator('#status')).toHaveText('ready')
  await page.evaluate(() => window.voiceChat.startChat())

  await expect
    .poll(() => page.evaluate(() => window.voiceChat.chat().spoken.join(' ')), { timeout: 30_000 })
    .toBe('I wrote the notes. They are in the files.')
  const chat = await page.evaluate(() => window.voiceChat.chat())
  expect(chat.messages).toEqual([
    'user: write the notes',
    'assistant: I wrote the notes. They are in the files.',
  ])
  expect(chat.ran, 'the file was written without a question').toEqual(['fs_write'])
  expect(chat.microphone).toBe('on')
  expect(chat.asked, 'one microphone for the detector and the recordings').toBe(1)
  expect(chat.recorded[0]).toBeGreaterThan(0.8)
  expect(chat.loudest).toBeGreaterThan(0.3)

  await page.evaluate(() => window.voiceChat.stopChat())
  await expect
    .poll(() => page.evaluate(() => window.voiceChat.chat()))
    .toMatchObject({ microphone: 'off', live: 0 })
})
