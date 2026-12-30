import { existsSync } from 'node:fs'
import { startPageServer, type IPageServer } from './page-server.ts'
import { expect, test } from './test.ts'

// The ui package's ElevenLabs speech on the browser's own sound: its unit tests run on a stand-in
// of it. Chromium's fake microphone beeps; the test is ElevenLabs.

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
  server = await startPageServer('voice-elevenlabs-page.ts')
})
test.afterAll(() => server?.close())

/** Half a second of a tone, as a WAV file (the browser looks at the bytes, not at the type). */
const tone = () => {
  const samples = Int16Array.from({ length: 12_000 }, (_, i) => 6000 * Math.sin(i / 10))
  const head = Buffer.alloc(44)
  head.write('RIFF', 0)
  head.writeUInt32LE(36 + samples.byteLength, 4)
  head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(24_000, 24)
  head.writeUInt32LE(48_000, 28)
  head.writeUInt16LE(2, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36)
  head.writeUInt32LE(samples.byteLength, 40)
  return Buffer.concat([head, Buffer.from(samples.buffer)])
}

test('an utterance is sent while it is spoken, the answer is read, all is let go', async ({
  page,
}) => {
  const heard = { samples: 0, loudest: 0, open: 0, connections: 0 }
  let read = ''
  let keys = 0
  await page.route(/api\.elevenlabs\.io/, (route) => {
    const request = route.request()
    if (request.headers()['xi-api-key'] === 'xi-test') keys++
    expect(new URL(request.url()).pathname).toBe('/v1/single-use-token/realtime_scribe')
    return route.fulfill({
      json: { token: 'sutkn_1' },
      headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
    })
  })
  await page.routeWebSocket(/api\.elevenlabs\.io\/v1\/speech-to-text\/realtime/, (ws) => {
    expect(new URL(ws.url()).searchParams.get('token')).toBe('sutkn_1')
    heard.open++
    heard.connections++
    ws.onClose(() => heard.open--)
    ws.onMessage((data) => {
      const message = JSON.parse(String(data))
      const pcm = Buffer.from(message.audio_base_64, 'base64')
      heard.samples += pcm.length / 2
      for (let i = 0; i + 1 < pcm.length; i += 2)
        heard.loudest = Math.max(heard.loudest, Math.abs(pcm.readInt16LE(i)))
      if (message.commit)
        ws.send(JSON.stringify({ message_type: 'committed_transcript', text: 'What time is it?' }))
    })
    ws.send(JSON.stringify({ message_type: 'session_started', session_id: 's', config: {} }))
  })
  await page.routeWebSocket(
    /api\.elevenlabs\.io\/v1\/text-to-speech\/voice\/stream-input/,
    (ws) => {
      ws.onMessage((data) => {
        const message = JSON.parse(String(data))
        read += message.text
        if (message.text !== '') return
        const audio = tone()
        for (const part of [audio.subarray(0, 9000), audio.subarray(9000)])
          ws.send(JSON.stringify({ audio: part.toString('base64') }))
        ws.send(JSON.stringify({ audio: null, isFinal: true }))
      })
    },
  )

  await page.goto(server.url)
  await expect(page.locator('#status')).toHaveText('ready')
  await page.evaluate(() => window.eleven.start())
  await page.waitForTimeout(4000)
  expect(heard.connections, 'quiet is not sent').toBe(0)
  await page.evaluate(() => (window.eleven.speech = true))
  await page.waitForTimeout(2000)
  expect(heard.samples, 'it is sent while it is spoken').toBeGreaterThan(16_000)
  await page.evaluate(() => (window.eleven.speech = false))
  await expect.poll(() => page.evaluate(() => window.eleven.said)).toEqual(['What time is it?'])
  // The utterance, the pause that ended it, and little of the 4 s of quiet before it.
  expect(heard.samples / 16_000).toBeGreaterThan(2)
  expect(heard.samples / 16_000).toBeLessThan(6.5)
  expect(heard.loudest, 'the beep of the fake microphone').toBeGreaterThan(1000)
  await expect.poll(() => page.evaluate(() => window.eleven.answers)).toEqual(['It is noon.'])
  expect(read).toBe(' It is noon. ')
  expect(keys).toBe(1)
  await expect.poll(() => heard.open).toBe(0)

  const { errors, fallbacks } = await page.evaluate(() => {
    const { errors, fallbacks } = window.eleven
    return { errors, fallbacks }
  })
  expect(errors).toEqual([])
  expect(fallbacks).toEqual([])
  expect(await page.evaluate(() => window.eleven.state())).toMatchObject({
    microphone: 'on',
    asked: 1,
  })

  await page.evaluate(() => window.eleven.stop())
  await expect
    .poll(() => page.evaluate(() => window.eleven.state()))
    .toMatchObject({ microphone: 'off', live: 0, running: 0 })
})
