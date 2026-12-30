// The page in Chromium, with Google mocked: proves the page and its counting, not the echo.
//   NODE_PATH=$(npm root -g) node --test prototypes/voice-mic-check/test/page.test.mjs
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import test, { after, before } from 'node:test'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)('playwright')
const KEY = 'AIzaTESTgoogleKEY0123456789'
const url = 'http://localhost:8766/'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let server, browser, phoneUrl
before(async () => {
  server = spawn('python3', ['-u', fileURLToPath(new URL('../serve.py', import.meta.url))])
  let out = ''
  await new Promise((resolve, reject) => {
    server.on('exit', () => reject(new Error(`serve.py ended: ${out}`)))
    server.stderr.on('data', (d) => (out += d))
    server.stdout.on('data', (d) => {
      out += d
      if (out.includes('Ctrl+C')) resolve()
    })
  })
  phoneUrl = out.match(/https:\S+/)?.[0]
  browser = await chromium.launch({
    // A proxy nobody listens on: whatever is not mocked cannot leave the machine.
    proxy: { server: 'http://127.0.0.1:9', bypass: 'localhost,*' },
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  })
})
after(async () => {
  await browser?.close()
  server?.kill()
})

async function open({ width = 1280, address = url, voice = false } = {}) {
  const context = await browser.newContext({
    viewport: { width, height: 844 },
    ignoreHTTPSErrors: address !== url,
  })
  const page = await context.newPage()
  const problems = []
  page.on('pageerror', (e) => problems.push(e.message))
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()))
  await page.routeWebSocket(/^wss?:/, (ws) => ws.close())
  // A microphone the test speaks into.
  if (voice)
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        const ctx = new AudioContext()
        const out = ctx.createMediaStreamDestination()
        const gain = new GainNode(ctx, { gain: 0 })
        const tone = new OscillatorNode(ctx, { frequency: 300 })
        tone.connect(gain).connect(out)
        tone.start()
        window.speak = (on) => (gain.gain.value = on ? 0.3 : 0)
        return out.stream
      }
    })
  await page.goto(address)
  return { page, problems, close: () => context.close() }
}

const tone = (ms) => {
  const b = Buffer.alloc(ms * 48)
  for (let i = 0; i < b.length / 2; i++) b.writeInt16LE(Math.round(9000 * Math.sin(i / 15)), i * 2)
  return b
}

/** Google, driven by the test. */
async function mockGoogle(page) {
  const google = { setups: [], texts: [], results: [], heard: 0 }
  await page.routeWebSocket(/generativelanguage/, (ws) => {
    google.url = ws.url()
    google.drop = () => ws.close({ code: 1011, reason: `gone, key=${KEY}` })
    const send = (google.send = (m) => ws.send(Buffer.from(JSON.stringify(m))))
    google.say = (text, ms) => {
      send({ serverContent: { outputTranscription: { text } } })
      const data = tone(ms).toString('base64')
      send({ serverContent: { modelTurn: { parts: [{ inlineData: { data } }] } } })
      send({ serverContent: { turnComplete: true } })
    }
    google.begin = () =>
      send({
        voiceActivity: { type: 'ACTIVITY_START', audioOffset: `${google.heard / 1000}s` },
      })
    google.end = (text) => {
      if (text) send({ serverContent: { inputTranscription: { text } } })
      send({ voiceActivity: { type: 'ACTIVITY_END' } })
    }
    ws.onMessage((raw) => {
      const m = JSON.parse(raw)
      if (m.setup) {
        google.setups.push(m.setup)
        send({ setupComplete: {} })
        send({ sessionResumptionUpdate: { newHandle: 'h', resumable: true } })
      }
      const audio = m.realtimeInput?.audio
      if (audio) google.heard += Buffer.from(audio.data, 'base64').length / 32
      if (m.realtimeInput?.text) google.texts.push(m.realtimeInput.text)
      if (m.toolResponse) google.results.push(...m.toolResponse.functionResponses)
    })
  })
  return google
}

for (const width of [390, 1280])
  test(`loads at ${width}: no console error, no sideways scroll`, async () => {
    const { page, problems, close } = await open({ width })
    await sleep(300)
    const wide = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )
    assert.equal(await wide(), 0)
    // The fake device beeps: the meter moves, nothing is sent.
    await page.click('#check')
    await page.waitForFunction(() =>
      /^-[1-4]\d dB/.test(document.querySelector('#level-text').textContent),
    )
    assert.match(await page.textContent('#device'), /Fake/i)
    assert.equal(await wide(), 0)
    if (process.env.SHOTS)
      await page.screenshot({ path: `${process.env.SHOTS}/${width}.png`, fullPage: true })
    await page.click('#check')
    assert.equal(await page.textContent('#level-text'), 'off')
    assert.deepEqual(problems, [])
    await close()
  })

test('the address for a phone is a secure context with a microphone', async () => {
  const { page, problems, close } = await open({ width: 390, address: phoneUrl })
  assert.ok(await page.evaluate(() => isSecureContext && !!navigator.mediaDevices))
  await page.click('#check')
  await page.waitForFunction(() => document.querySelector('#level-text').textContent !== 'off')
  assert.deepEqual(problems, [])
  await close()
})

test('a session is counted, and the key stays out of everything', async () => {
  const { page, problems, close } = await open({ width: 390, voice: true })
  const google = await mockGoogle(page)
  const number = async (name) =>
    page.locator('dt', { hasText: name }).locator('xpath=following-sibling::dd[1]').textContent()
  const until = (name, wanted) =>
    page.waitForFunction(
      ([n, w]) =>
        [...document.querySelectorAll('dt')]
          .find((dt) => dt.textContent.includes(n))
          ?.nextSibling.textContent.startsWith(w),
      [name, wanted],
    )
  const speak = (on) => page.evaluate((v) => window.speak(v), on)

  await page.fill('#key', KEY)
  await page.selectOption('#pause', '500')
  await page.selectOption('#start-sensitivity', 'low')
  await page.click('#start')
  await page.waitForSelector('text=Connected: speak')
  const detection = google.setups[0].realtimeInputConfig.automaticActivityDetection
  assert.equal(detection.silenceDurationMs, 500)
  assert.equal(detection.startOfSpeechSensitivity, 'START_SENSITIVITY_LOW')

  // A question and its answer.
  await sleep(500)
  await speak(true)
  await sleep(300)
  google.begin()
  await sleep(500)
  await speak(false)
  await sleep(500)
  google.end('What time is it?')
  await sleep(100)
  google.send({ toolCall: { functionCalls: [{ id: 'f1', name: 'get_time', args: {} }] } })
  google.say('It is noon and the sun is shining over the harbour', 4000)
  await until('First sound', '')
  await page.waitForSelector('text=/First sound \\d+ ms/')
  const latency = parseInt(await number('First sound'))
  assert.ok(latency > 550 && latency < 1100, `latency ${latency}`)
  assert.ok(google.results[0].response.time)

  // You cut in.
  await speak(true)
  await sleep(400)
  google.begin()
  await sleep(200)
  await speak(false)
  google.end('Stop, another question')
  await until('Times you cut in', '1')
  const playedOn = parseInt(await number('Played on'))
  assert.ok(playedOn > 250 && playedOn < 700, `played on ${playedOn}`)
  assert.equal(await number('Suspected'), '0')

  // An echo without words, and one with the agent's own.
  google.say('The lighthouse keeper climbs the stairs every evening', 5000)
  await sleep(700)
  google.begin()
  await sleep(300)
  google.end('')
  await until('Suspected', '1')
  await page.click('#silent')
  await sleep(200)
  assert.equal(google.texts.length, 1)
  google.say('Once upon a time a keeper lived by the sea', 5000)
  await sleep(1500)
  google.begin()
  await sleep(200)
  google.end('a keeper lived by the sea')
  await until('Suspected', '2')
  await until('Heard its own words', '1')
  await until('Silent tests', 'cut at 1 s')
  assert.equal(await number('Times you cut in'), '1')

  // The person speaks after an echo: the echo stays counted.
  await sleep(500)
  google.begin()
  await sleep(300)
  google.end('Go on')
  await sleep(500)
  assert.equal(await number('Suspected'), '2')
  await page.click('#silent')
  await sleep(200)
  google.say('Once upon a time a keeper lived by the sea', 25_000)
  await page.waitForSelector('text=/Silent test passed/', { timeout: 25_000 })

  // The connection goes, and comes back.
  google.drop()
  await page.waitForSelector('text=/Connected again after/')
  assert.equal(await number('Reconnects'), '1')
  assert.deepEqual(google.setups[1].sessionResumption, { handle: 'h' })

  await page.click('#stop')
  await page.waitForSelector('text=Session 1 is over: stopped')
  await page.click('#copy')
  const plain = await page.inputValue('#report')
  await page.check('#with-words')
  await page.click('#copy')
  const full = await page.inputValue('#report')
  assert.ok(!plain.includes('It is') && !plain.includes('another question'))
  assert.ok(full.includes('It is') && full.includes('another question'))
  assert.match(plain, /Suspected self-interruptions: 2/)
  if (process.env.SHOW) console.log(full)
  for (const text of [plain, full, await page.textContent('body'), page.url()])
    assert.ok(!text.includes(KEY))
  assert.ok(google.url.includes(KEY))
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0)
  assert.deepEqual(problems, [])
  await close()
})

test('a yes / no question is answered by voice', async () => {
  const { page, problems, close } = await open({ voice: true })
  const google = await mockGoogle(page)
  await page.fill('#key', 'auth_tokens/TESTtoken')
  await page.selectOption('#guard', '600')
  await page.click('#start')
  await page.waitForSelector('text=Connected: speak')
  assert.match(google.url, /Constrained\?access_token=/)
  const conversation = { begin: google.begin, end: google.end }
  await page.click('#ask')
  // The question is read on a connection of its own.
  while (google.setups.length < 2) await sleep(50)
  await sleep(200)
  google.say('Shall I switch on the test lamp?', 500)
  await sleep(2000)
  conversation.begin()
  await sleep(300)
  conversation.end('Yes, please')
  await page.waitForSelector('text=Yes / no question: allow (spoken)')
  assert.deepEqual(problems, [])
  await close()
})
