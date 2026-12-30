import { existsSync } from 'node:fs'
import { startPageServer, type IPageServer } from './page-server.ts'
import { expect, test } from './test.ts'

// The ui package's hands-free session (`./voice-session`) on a real `getUserMedia` and
// `MediaRecorder`, with Chromium's fake microphone: its unit tests run on fakes of both.

const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium'
test.use({
  permissions: ['microphone'],
  launchOptions: {
    ...(existsSync(PREINSTALLED_CHROMIUM) ? { executablePath: PREINSTALLED_CHROMIUM } : {}),
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  },
})

let server: IPageServer
test.beforeAll(async () => {
  server = await startPageServer('voice-session-page.ts')
})
test.afterAll(() => server?.close())

test('quiet, an utterance, stop: a whole recording is read, and the microphone is let go', async ({
  page,
}) => {
  await page.goto(server.url)
  await expect(page.locator('#status')).toHaveText('ready')
  await page.evaluate(() => window.voice.start())
  await page.waitForTimeout(5000)
  await page.evaluate(() => (window.voice.speech = true))
  await page.waitForTimeout(800)
  await page.evaluate(() => (window.voice.speech = false))
  await expect.poll(() => page.evaluate(() => window.voice.said)).toEqual(['hello'])

  const on = await page.evaluate(() => window.voice.state())
  expect(await page.evaluate(() => window.voice.errors)).toEqual([])
  expect(on.microphone).toBe('on')
  expect(on.asked, 'the microphone is asked for once').toBe(1)
  expect(on.recorders, 'quiet is not kept: recordings are started anew').toBeGreaterThan(2)
  expect(on.mostRecorders, 'the old one is let go when the new one runs').toBeLessThanOrEqual(2)
  expect(on.live).toBeGreaterThan(0)
  // The utterance, the pause that ended it, and little of the 5 s of quiet before it.
  expect(on.heard).toHaveLength(1)
  expect(on.heard[0].seconds).toBeGreaterThan(1)
  expect(on.heard[0].seconds).toBeLessThan(5)

  await page.evaluate(() => window.voice.stop())
  await expect
    .poll(() => page.evaluate(() => window.voice.state()))
    .toMatchObject({ microphone: 'off', live: 0, running: 0 })
  const { recorders } = await page.evaluate(() => window.voice.state())
  await page.waitForTimeout(2500)
  expect(await page.evaluate(() => window.voice.state())).toMatchObject({
    recorders,
    live: 0,
    running: 0,
  })
})
