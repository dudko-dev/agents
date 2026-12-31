import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startPageServer, type IPageServer } from './page-server.ts'
import { expect, test } from './test.ts'

// Two background tasks of a voice conversation (`./voice-session`), on by default, over a real core,
// microphone and audio element. Chromium's fake microphone plays the file made here: quiet, a
// second of a voice-like sound, quiet, the sound again, and a long quiet.

const RATE = 48_000
const fakeSpeech = (): string => {
  const [sound, begins, whole] = [1.2, [3, 14], 75]
  const samples = RATE * whole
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
  for (const begin of begins)
    for (let i = RATE * begin; i < RATE * (begin + sound); i++) {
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
test.beforeAll(async () => {
  server = await startPageServer('voice-chat-page.ts')
})
test.afterAll(async () => {
  await server?.close()
})

test('two tasks at once, how they are by voice, and what became of them', async ({ page }) => {
  test.setTimeout(90_000)
  await page.goto(server.url)
  await expect(page.locator('#status')).toHaveText('ready')
  await page.evaluate(() =>
    window.voiceChat.startChat(['write the notes and look up the prices', 'how is it going']),
  )
  const begun = `I'm on it: "write the notes", "look up the prices".`
  const spoken = () => page.evaluate(() => window.voiceChat.chat().spoken)
  await expect.poll(spoken, { timeout: 30_000 }).toEqual([begun])
  await expect
    .poll(() => page.evaluate(() => window.voiceChat.chat().ran))
    .toEqual(['fs_write', 'fs_write'])
  expect(await page.evaluate(() => window.voiceChat.tasks())).toEqual([
    'Notes: running',
    'Prices: running',
  ])

  // The person speaks again while both work.
  await expect.poll(spoken, { timeout: 30_000 }).toEqual([begun, 'Both are still going.'])

  // How much of an answer was heard is known at its end: only then is it a message.
  await expect
    .poll(() => page.evaluate(() => window.voiceChat.chat().messages.length), { timeout: 30_000 })
    .toBe(4)

  await page.evaluate(() => window.voiceChat.letGo())
  await expect
    .poll(() => page.evaluate(() => window.voiceChat.tasks()))
    .toEqual(['Notes: done', 'Prices: done'])
  // Said by itself, both together, in the assistant's own words.
  await expect
    .poll(async () => (await spoken()).slice(2).join(' '), { timeout: 30_000 })
    .toBe('The notes and the prices are finished.')
  const { messages } = await page.evaluate(() => window.voiceChat.chat())
  expect(messages.slice(0, 4)).toEqual([
    'user: write the notes and look up the prices',
    `assistant: ${begun}`,
    'user: how is it going',
    'assistant: Both are still going.',
  ])
  // The chat keeps the assistant's words, not the app's record of each task.
  expect(messages.slice(4)).toEqual(['assistant: The notes and the prices are finished.'])

  await page.evaluate(() => window.voiceChat.stopChat())
  await expect.poll(() => page.evaluate(() => window.voiceChat.chat().live)).toBe(0)
})
