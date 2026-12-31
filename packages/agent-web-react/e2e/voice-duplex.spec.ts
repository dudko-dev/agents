import type { WebSocketRoute } from '@playwright/test'
import { existsSync } from 'node:fs'
import { startPageServer, type IPageServer } from './page-server.ts'
import { expect, test } from './test.ts'

// The ui package's Gemini duplex transport on the browser's own sound: its unit tests run on a
// stand-in of it. Chromium's fake microphone beeps; the test is Google.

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
  server = await startPageServer('voice-duplex-page.ts')
})
test.afterAll(() => server?.close())

test('the microphone is heard, the answer plays and stops when it is spoken over, all is let go', async ({
  page,
}) => {
  let socket!: WebSocketRoute
  let closed = false
  let loudest = 0
  let samples = 0
  const sent: { event_type: string }[] = []
  const requests: { path: string; key?: string }[] = []
  const say = (event: object) => socket.send(JSON.stringify(event))
  await page.route('https://generativelanguage.googleapis.com/**', (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    // What a browser asks first when a page of another origin sends the key in a header.
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'content-type,x-goog-api-key',
    }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    requests.push({ path, key: request.headers()['x-goog-api-key'] })
    const json = path.endsWith('auth_tokens') ? { auth_token: 'a-token' } : { id: 'one' }
    return route.fulfill({ json, headers })
  })
  await page.routeWebSocket(/generativelanguage\.googleapis\.com/, (ws) => {
    socket = ws
    ws.onClose(() => (closed = true))
    ws.onMessage((data) => {
      const event = JSON.parse(String(data))
      if (event.event_type === 'input.audio.append') {
        const pcm = Buffer.from(event.data, 'base64')
        samples += pcm.length / 2
        for (let i = 0; i + 1 < pcm.length; i += 2)
          loudest = Math.max(loudest, Math.abs(pcm.readInt16LE(i)))
        return
      }
      sent.push(event)
      if (event.event_type === 'interaction.connect') say({ event_type: 'interaction.connected' })
    })
  })
  const words = (transcript_id: string, source: 'user' | 'model', text: string) => {
    say({ event_type: 'output.transcript.start', transcript_id, source })
    say({
      event_type: 'output.transcript.delta',
      transcript_id,
      text,
      transcription_type: 'final',
    })
  }

  await page.goto(server.url)
  await expect(page.locator('#status')).toHaveText('ready')
  await page.evaluate(() => window.duplex.start())
  expect(requests).toEqual([
    { path: '/v1beta/interactions', key: 'a-test-key' },
    { path: '/v1beta/interactions/one/auth_tokens', key: 'a-test-key' },
  ])
  expect(socket.url()).toContain('auth_token=a-token')
  const from = { at: Date.now(), samples }
  await page.waitForTimeout(3000)
  const rate = ((samples - from.samples) / (Date.now() - from.at)) * 1000
  expect(rate, '16 kHz').toBeGreaterThan(12_000)
  expect(rate).toBeLessThan(20_000)
  expect(loudest, 'the beep of the fake microphone').toBeGreaterThan(1000)

  words('one', 'user', 'What time is it?')
  await expect.poll(() => page.evaluate(() => window.duplex.said)).toEqual(['What time is it?'])
  words('two', 'model', 'It is noon and the sun is high above the city.')
  // Ten seconds of a tone, in one piece.
  const tone = Int16Array.from({ length: 240_000 }, (_, i) => 6000 * Math.sin(i / 10))
  say({
    event_type: 'output.audio.append',
    stream_id: 'out_0',
    data: Buffer.from(tone.buffer).toString('base64'),
  })
  await expect.poll(() => page.evaluate(() => window.duplex.state().status)).toBe('speaking')
  // Nobody can speak over the first 2.5 s of a conversation's sound.
  await page.waitForTimeout(4000)
  words('three', 'user', 'Thank you.')
  await expect.poll(() => page.evaluate(() => window.duplex.said)).toHaveLength(2)

  const { said, answers, bargeIns, errors } = await page.evaluate(() => {
    const { said, answers, bargeIns, errors } = window.duplex
    return { said, answers, bargeIns, errors }
  })
  expect(errors).toEqual([])
  expect(said).toEqual(['What time is it?', 'Thank you.'])
  expect(bargeIns).toBe(1)
  // About four of the ten seconds.
  expect(answers[0]).toMatch(/^It is/)
  expect(answers[0]).not.toMatch(/city/)

  await page.evaluate(() => window.duplex.stop())
  await expect
    .poll(() => page.evaluate(() => window.duplex.state()))
    .toMatchObject({ microphone: 'off', live: 0, running: 0 })
  await expect.poll(() => closed).toBe(true)
  expect(sent.map((event) => event.event_type)).toEqual([
    'interaction.connect',
    'interaction.complete',
  ])
})
