import type { WebSocketRoute } from '@playwright/test'
import { existsSync } from 'node:fs'
import { startPageServer, type IPageServer } from './page-server.ts'
import { expect, test } from './test.ts'

// The ui package's OpenAI Realtime transport on the browser's own sound: its unit tests run on a
// stand-in of it. Chromium's fake microphone beeps; the test is OpenAI.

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
  server = await startPageServer('voice-realtime-page.ts')
})
test.afterAll(() => server?.close())

test('the microphone is heard, the answer plays and stops when it is spoken over, all is let go', async ({
  page,
}) => {
  let socket!: WebSocketRoute
  let closed = false
  let loudest = 0
  let samples = 0
  const sent: { type: string; [field: string]: unknown }[] = []
  const say = (event: object) => socket.send(JSON.stringify(event))
  await page.routeWebSocket(/api\.openai\.com/, (ws) => {
    socket = ws
    ws.onClose(() => (closed = true))
    ws.onMessage((data) => {
      const event = JSON.parse(String(data))
      if (event.type === 'input_audio_buffer.append') {
        const pcm = Buffer.from(event.audio, 'base64')
        samples += pcm.length / 2
        for (let i = 0; i + 1 < pcm.length; i += 2)
          loudest = Math.max(loudest, Math.abs(pcm.readInt16LE(i)))
        return
      }
      sent.push(event)
      if (event.type === 'session.update') say({ type: 'session.updated', session: event.session })
      if (event.type === 'response.create')
        say({ type: 'response.created', response: { id: 'r', metadata: event.response.metadata } })
    })
    say({ type: 'session.created' })
  })
  const ask = (item_id: string, transcript: string) => {
    const audio_end_ms = samples / 24
    say({
      type: 'input_audio_buffer.speech_started',
      audio_start_ms: Math.max(0, audio_end_ms - 500),
      item_id,
    })
    say({ type: 'input_audio_buffer.speech_stopped', audio_end_ms, item_id })
    say({
      type: 'conversation.item.input_audio_transcription.completed',
      item_id,
      transcript,
    })
  }

  await page.goto(server.url)
  await expect(page.locator('#status')).toHaveText('ready')
  await page.evaluate(() => window.realtime.start())
  const from = { at: Date.now(), samples }
  await page.waitForTimeout(3000)
  const rate = ((samples - from.samples) / (Date.now() - from.at)) * 1000
  expect(rate, '24 kHz').toBeGreaterThan(18_000)
  expect(rate).toBeLessThan(30_000)
  expect(loudest, 'the beep of the fake microphone').toBeGreaterThan(1000)

  ask('one', 'What time is it?')
  await expect.poll(() => sent.at(-1)?.type).toBe('response.create')
  say({
    type: 'response.output_audio_transcript.delta',
    response_id: 'r',
    item_id: 'answer',
    delta: 'It is noon and the sun is high above the city.',
  })
  // Ten seconds of a tone, in one piece.
  const tone = Int16Array.from({ length: 240_000 }, (_, i) => 6000 * Math.sin(i / 10))
  say({
    type: 'response.output_audio.delta',
    response_id: 'r',
    item_id: 'answer',
    delta: Buffer.from(tone.buffer).toString('base64'),
  })
  await expect.poll(() => page.evaluate(() => window.realtime.state().status)).toBe('speaking')
  await page.waitForTimeout(2000)
  ask('two', 'Thank you.')
  await expect.poll(() => page.evaluate(() => window.realtime.said)).toHaveLength(2)

  const { said, answers, bargeIns, errors } = await page.evaluate(() => {
    const { said, answers, bargeIns, errors } = window.realtime
    return { said, answers, bargeIns, errors }
  })
  expect(errors).toEqual([])
  expect(said).toEqual(['What time is it?', 'Thank you.'])
  expect(bargeIns).toBe(1)
  // About two of the ten seconds.
  expect(answers[0]).toMatch(/^It is/)
  expect(answers[0]).not.toMatch(/city/)
  const cut = sent.find((event) => event.type === 'conversation.item.truncate')!
  expect(cut.audio_end_ms).toBeGreaterThan(1000)
  expect(cut.audio_end_ms).toBeLessThan(5000)

  await page.evaluate(() => window.realtime.stop())
  await expect
    .poll(() => page.evaluate(() => window.realtime.state()))
    .toMatchObject({ microphone: 'off', live: 0, running: 0 })
  await expect.poll(() => closed).toBe(true)
})
