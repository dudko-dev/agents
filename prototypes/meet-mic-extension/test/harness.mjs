import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)('playwright')
const here = dirname(fileURLToPath(import.meta.url))
export const EXTENSION = join(here, '..', 'extension')
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 48 kHz mono 16-bit WAV of a sine; whole periods, so a loop has no click. */
function toneWav(hz, seconds = 2, level = 0.25) {
  const n = 48000 * seconds
  const wav = Buffer.alloc(44 + n * 2)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + n * 2, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(48000, 24)
  wav.writeUInt32LE(96000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++)
    wav.writeInt16LE(Math.round(32767 * level * Math.sin((2 * Math.PI * hz * i) / 48000)), 44 + i * 2)
  return wav
}

// The strictest policy a call page could send: nothing inline, no blob:, no eval, Trusted Types.
const CSP =
  "default-src 'none'; script-src 'self'; media-src 'self'; connect-src 'self'; frame-src 'self'; " +
  "require-trusted-types-for 'script'"

export async function serve() {
  const server = createServer((request, response) => {
    const path = new URL(request.url, 'http://x').pathname
    const headers = { 'content-security-policy': CSP }
    if (path === '/call')
      response.writeHead(200, { ...headers, 'content-type': 'text/html' })
        .end(readFileSync(join(here, 'call.html')))
    else if (path === '/call.js')
      response.writeHead(200, { 'content-type': 'text/javascript' })
        .end(readFileSync(join(here, 'call.js')))
    else if (path === '/tone-1300.wav')
      response.writeHead(200, { 'content-type': 'audio/wav' }).end(toneWav(1300))
    else response.writeHead(404).end()
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return { url: `http://localhost:${server.address().port}`, close: () => server.close() }
}

export async function launch({ extension = true, fakeUi = true, args = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'meet-mic-'))
  const mic = join(dir, 'mic.wav')
  writeFileSync(mic, toneWav(700))
  const context = await chromium.launchPersistentContext(join(dir, 'profile'), {
    channel: 'chromium',
    headless: false,
    viewport: null,
    ignoreDefaultArgs: ['--disable-extensions', '--mute-audio'],
    args: [
      '--use-fake-device-for-media-stream',
      ...(fakeUi ? ['--use-fake-ui-for-media-stream'] : []),
      `--use-file-for-fake-audio-capture=${mic}`,
      '--enable-unsafe-extension-debugging',
      '--window-position=0,0',
      '--window-size=1200,800',
      ...(extension ? [`--load-extension=${EXTENSION}`] : []),
      ...args,
    ],
  })
  if (!fakeUi) await context.grantPermissions(['microphone', 'camera'])
  return context
}

export async function worker(context) {
  return context.serviceWorkers()[0] ?? context.waitForEvent('serviceworker', { timeout: 15000 })
}
