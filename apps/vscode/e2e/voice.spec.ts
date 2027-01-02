import { expect, test, type Page } from '@playwright/test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { wavOf } from '../src/audio-self-test.ts'
import { createAgentRunner } from '../src/agent-runner.ts'
import { createLocalGateway } from '../src/gateway.ts'
import {
  FRAME_BYTES,
  createVoiceAudio,
  type NativeAudioAddon,
  type NativeAudioEvent,
} from '../src/native-audio.ts'
import type { ClosedQuestion, HostMessage, VoiceInfo } from '../src/protocol.ts'
import { createViewChannel, webviewHtml } from '../src/view-channel.ts'
import { fsHost, tempDir } from '../tests/helpers/fs-host.ts'
import { readFileScript, scriptedModel } from '../tests/helpers/scripted-model.ts'

/**
 * Voice in the webview as VS Code shows it: the built page under the view's own
 * Content-Security-Policy, the library's voice modes on the HOST's microphone and loudspeaker. The
 * native module is a stand-in that "hears" a second of a tone and then silence, and counts what it
 * is asked to play by the clock; speech to text and the voice are stand-ins too. What is checked is
 * everything between them: the frames reach the page's detector (its worklet a file, no `blob:`
 * script), an utterance is recorded from them and sent to the host as a WAV, its words become a
 * turn of the agent, the answer is played by the host, and the microphone is let go at the end.
 */

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'webview')
const TYPES: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css' }

let server: Server
let origin: string

test.beforeAll(async () => {
  server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x')
    if (url.pathname === '/view.html') {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end(
        webviewHtml({
          cspSource: origin,
          nonce: 'test-nonce',
          scriptUri: `${origin}/main.js`,
          styleUri: `${origin}/webview.css`,
          lang: 'en',
          preamble:
            'window.acquireVsCodeApi = () => ({ postMessage: (m) => window.toHost(JSON.parse(JSON.stringify(m))) })',
        }),
      )
      return
    }
    const file = path.join(dist, path.normalize(url.pathname))
    if (!file.startsWith(dist)) return void res.writeHead(404).end()
    try {
      const body = await readFile(file)
      res.writeHead(200, {
        'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      })
      res.end(body)
    } catch {
      res.writeHead(404).end()
    }
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
test.afterAll(() => new Promise<void>((r) => server.close(() => r())))

/** A microphone that hears a tone for `speechMs`, then silence; a loudspeaker that plays by the clock. */
const standInAddon = (speechMs: number) => {
  const state = {
    starts: 0,
    stops: 0,
    playedBytes: 0,
    silenced: 0,
    running: false,
    speakAt: 0,
    now: 0,
    refuse: undefined as string | undefined,
  }
  const addon: NativeAudioAddon = {
    listDevices: () => [],
    AudioEngine: class {
      timer: NodeJS.Timeout | undefined
      queued = 0
      since = 0
      start(
        _options: unknown,
        onFrame: (frame: Uint8Array) => void,
        onEvent: (event: NativeAudioEvent) => void,
      ) {
        if (state.refuse) return onEvent({ type: 'failed', kind: state.refuse })
        state.starts += 1
        state.running = true
        let n = 0
        let phase = 0
        setTimeout(() => onEvent({ type: 'started', input: 'Test mic', output: 'Test out' }), 10)
        this.timer = setInterval(() => {
          const frame = new Uint8Array(FRAME_BYTES)
          const view = new DataView(frame.buffer)
          const at = n * 20 - state.speakAt
          const loud = state.speakAt > 0 && at >= 0 && at < speechMs
          for (let i = 0; i < FRAME_BYTES / 2; i++) {
            // A tone whose pitch wobbles, as a voice's does.
            phase += (2 * Math.PI * (180 + 40 * Math.sin(n / 7))) / 16_000
            view.setInt16(i * 2, loud ? Math.round(Math.sin(phase) * 12_000) : 0, true)
          }
          n += 1
          state.now = n * 20
          onFrame(frame)
        }, 20)
      }
      play(pcm: Uint8Array, rate: number) {
        state.playedBytes += pcm.byteLength
        if (this.queued === 0) this.since = Date.now()
        this.queued += (pcm.byteLength / 2 / rate) * 1000
      }
      playedMs() {
        return Math.min(this.queued, Date.now() - this.since)
      }
      queuedMs() {
        return Math.max(0, this.queued - (Date.now() - this.since))
      }
      silence() {
        this.queued = 0
      }
      fadeOut() {
        this.queued = 0
        state.silenced += 1
      }
      stop() {
        clearInterval(this.timer)
        state.stops += 1
        state.running = false
        return true
      }
    },
  }
  return { addon, state }
}

const openVoiceView = async (page: Page, info: VoiceInfo, answerSeconds = 0.5) => {
  const root = path.join(await tempDir(), 'project')
  await mkdir(path.join(root, 'src'), { recursive: true })
  await writeFile(path.join(root, 'src', 'main.ts'), 'export const greeting = "hi"\n')
  const { model } = scriptedModel(readFileScript('src/main.ts'))
  const runner = createAgentRunner({
    settings: () => ({
      model: { provider: 'anthropic', id: 'x', baseUrl: '' },
      planner: { provider: '', id: '', baseUrl: '' },
      synthesizer: { provider: '', id: '', baseUrl: '' },
      maxIterations: 4,
    }),
    key: async () => undefined,
    host: fsHost([{ name: 'project', path: root }]),
    modelOverride: () => model,
  })
  const gateway = createLocalGateway({ runTurn: runner.runTurn })
  const mic = standInAddon(1200)
  const heard: Uint8Array[] = []
  const spoken: string[] = []
  const asked: ClosedQuestion[] = []
  let session: string | undefined
  let chain = Promise.resolve()
  const audio = createVoiceAudio({ load: () => ({ addon: mic.addon }) })
  const channel = createViewChannel({
    handler: gateway.handle,
    post: (m: HostMessage) => {
      chain = chain.then(() =>
        page.evaluate((msg) => window.postMessage(msg, '*'), m).catch(() => {}),
      )
    },
    lang: () => 'en',
    session: () => session,
    setSession: (id) => void (session = id),
    onCommand: () => {},
    speech: {
      speak: async (text) => {
        spoken.push(text)
        // A quiet tone, as a provider's voice would come.
        const pcm = new Int16Array(24_000 * answerSeconds).map((_, i) =>
          Math.round(Math.sin(i / 8) * 4000),
        )
        return { audio: wavOf(new Uint8Array(pcm.buffer), 24_000), mediaType: 'audio/wav' }
      },
    },
    voice: {
      audio,
      transcriber: {
        transcribe: async (bytes) => {
          heard.push(bytes)
          return 'What does src/main.ts export?'
        },
      },
      info: async () => info,
      speechProvider: async () => 'openai',
      refused: () => undefined,
      decide: async (question) => {
        asked.push(question)
        return 'addressed'
      },
    },
  })
  const problems: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(m.text())
  })
  page.on('pageerror', (e) => problems.push(String(e)))
  page.on('response', (r) => {
    if (r.status() >= 400 && !r.url().endsWith('/favicon.ico'))
      problems.push(`${r.status()} ${r.url()}`)
  })
  await page.exposeFunction('toHost', (raw: unknown) => channel.receive(raw))
  await page.goto(`${origin}/view.html`)
  return { channel, mic, heard, spoken, asked, audio, problems }
}

const AVAILABLE: VoiceInfo = {
  available: true,
  recognition: 'OpenAI',
  speech: 'OpenAI',
  bargeIn: 'off',
}

test('voice turn by turn: said, written down by the host, answered, read by the host', async ({
  page,
}) => {
  const view = await openVoiceView(page, AVAILABLE)
  const chat = page.locator('dd-agent-chat')
  const button = chat.locator('.awr-turnsbtn')
  await expect(button).toBeVisible()
  // Nothing is opened before the person starts a mode.
  expect(view.mic.state.starts).toBe(0)
  await button.click()
  const dialog = chat.locator('dialog[open]')
  // The start dialog says who gets the sound before anything is opened.
  await expect(dialog).toContainText('Recognition: OpenAI · Voice: OpenAI')
  await expect(dialog).toContainText('sent to the provider as a recording')
  expect(view.mic.state.starts).toBe(0)
  // The button counts a press only once it has been shown for a moment.
  await page.waitForTimeout(800)
  await dialog.getByRole('button', { name: 'Start' }).click()
  await expect.poll(() => view.mic.state.starts).toBe(1)
  await expect(button).toHaveClass(/is-on/)

  // The person speaks for a little over a second, then is silent.
  await page.waitForTimeout(600)
  view.mic.state.speakAt = view.mic.state.now + 100
  await expect.poll(() => view.heard.length, { timeout: 20_000 }).toBeGreaterThan(0)
  const wav = view.heard[0]!
  expect(Buffer.from(wav.subarray(0, 4)).toString()).toBe('RIFF')
  expect(new DataView(wav.buffer, wav.byteOffset).getUint32(24, true)).toBe(16_000)
  // About the second that was said: not nothing, not the whole session.
  const seconds = (wav.byteLength - 44) / 2 / 16_000
  expect(seconds).toBeGreaterThan(0.8)
  expect(seconds).toBeLessThan(6)

  // Its words are the person's message; the agent answers; the host reads the answer.
  await expect(chat.getByText('What does src/main.ts export?').first()).toBeVisible({
    timeout: 20_000,
  })
  await expect.poll(() => view.spoken.length, { timeout: 30_000 }).toBeGreaterThan(0)
  await expect.poll(() => view.mic.state.playedBytes, { timeout: 10_000 }).toBeGreaterThan(0)

  // The reading over, it listens again: a second thing said is written down too.
  await page.waitForTimeout(1500)
  await expect(button).toHaveClass(/is-on/)
  view.mic.state.speakAt = view.mic.state.now + 100
  await expect.poll(() => view.heard.length, { timeout: 20_000 }).toBe(2)

  // Switched off: the microphone is let go.
  await button.click()
  await expect.poll(() => view.mic.state.stops, { timeout: 10_000 }).toBe(1)
  expect(view.audio.active()).toBe(false)
  expect(view.problems).toEqual([])
})

test('a conversation by voice: the same microphone and loudspeaker, let go at the end', async ({
  page,
}) => {
  const view = await openVoiceView(page, AVAILABLE)
  const chat = page.locator('dd-agent-chat')
  // The send button has to have been the conversation's for a moment before a press counts.
  await page.waitForTimeout(1200)
  await chat.locator('.awr-voiceentry').click()
  const dialog = chat.locator('dialog[open]')
  await expect(dialog).toContainText('OpenAI hears, OpenAI reads')
  expect(view.mic.state.starts).toBe(0)
  await page.waitForTimeout(800)
  await dialog.getByRole('button', { name: /start/i }).click()
  await expect.poll(() => view.mic.state.starts).toBe(1)
  await page.waitForTimeout(1200)
  view.mic.state.speakAt = view.mic.state.now + 100
  await expect.poll(() => view.heard.length, { timeout: 20_000 }).toBeGreaterThan(0)
  await expect.poll(() => view.spoken.length, { timeout: 30_000 }).toBeGreaterThan(0)
  // Whether it was said to the assistant was asked, of what was heard.
  expect(view.asked[0]!.options.map((o) => o.id)).toContain('addressed')
  expect(view.asked[0]!.context).toContain('What does src/main.ts export?')
  await expect.poll(() => view.mic.state.playedBytes, { timeout: 10_000 }).toBeGreaterThan(0)
  await chat.getByRole('button', { name: /^end/i }).first().click()
  await expect.poll(() => view.mic.state.stops, { timeout: 10_000 }).toBe(1)
  expect(view.problems).toEqual([])
})

test('barge-in off: a voice over a reading neither stops it nor is taken', async ({ page }) => {
  const view = await openVoiceView(page, AVAILABLE, 12)
  const chat = page.locator('dd-agent-chat')
  await page.waitForTimeout(1200)
  await chat.locator('.awr-voiceentry').click()
  await page.waitForTimeout(800)
  await chat.locator('dialog[open]').getByRole('button', { name: /start/i }).click()
  await expect.poll(() => view.mic.state.starts).toBe(1)
  await page.waitForTimeout(1200)
  view.mic.state.speakAt = view.mic.state.now + 100
  // (A moment of silence is played first, as the mode starts: the answer is far longer.)
  await expect.poll(() => view.mic.state.playedBytes, { timeout: 30_000 }).toBeGreaterThan(48_000)
  const heard = view.heard.length
  const silenced = view.mic.state.silenced
  // Well inside the reading (its first seconds are guarded by the library anyway): a second of speech.
  await page.waitForTimeout(4000)
  view.mic.state.speakAt = view.mic.state.now + 100
  await page.waitForTimeout(3500)
  expect(view.mic.state.silenced).toBe(silenced)
  expect(view.heard.length).toBe(heard)
  await chat.getByRole('button', { name: /^end/i }).first().click()
  await expect.poll(() => view.mic.state.stops, { timeout: 10_000 }).toBe(1)
  expect(view.problems).toEqual([])
})

test('the microphone refused: the mode ends and says so, nothing hangs', async ({ page }) => {
  const view = await openVoiceView(page, AVAILABLE)
  view.mic.state.refuse = 'permission-denied'
  const chat = page.locator('dd-agent-chat')
  await chat.locator('.awr-turnsbtn').click()
  await page.waitForTimeout(800)
  await chat.locator('dialog[open]').getByRole('button', { name: 'Start' }).click()
  await expect(chat.locator('.awr-turnsbtn')).not.toHaveClass(/is-on/)
  await expect(chat.getByText(/microphone/i).first()).toBeVisible()
  expect(view.audio.active()).toBe(false)
  expect(view.problems).toEqual([])
})

test('without a key the button says why; without the module there is no voice button', async ({
  page,
}) => {
  const view = await openVoiceView(page, {
    available: false,
    reason: 'Voice needs an OpenAI or a Google key.',
    bargeIn: 'off',
  })
  const chat = page.locator('dd-agent-chat')
  await chat.locator('.awr-turnsbtn').click()
  await expect(chat.locator('dialog[open]')).toContainText('Voice needs an OpenAI or a Google key.')
  // No way into a conversation, and nothing was opened.
  await expect(chat.locator('.awr-voiceentry')).toHaveCount(0)
  await page.keyboard.press('Escape')

  await page.evaluate(() =>
    window.postMessage({ type: 'voice', available: false, bargeIn: 'off' }, '*'),
  )
  await expect(chat.locator('.awr-turnsbtn')).toHaveCount(0)
  await expect(chat.locator('.awr-voiceentry')).toHaveCount(0)
  expect(view.mic.state.starts).toBe(0)
  expect(view.problems).toEqual([])
})
