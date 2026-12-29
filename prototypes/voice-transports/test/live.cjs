// REAL calls, real money: the page in Chromium, spoken to with recorded Russian speech.
// Keys are not here: this was run where a proxy adds OpenAI's and ElevenLabs' to HTTPS requests.
// Google's comes from GEMINI_API_KEYS (comma-separated; GEMINI_KEY picks one, from 0), goes only
// into the page's key field and is never written or printed.
//   NODE_PATH=$(npm root -g) node test/live.cjs <mode> <samples dir> <out.json>
// Modes: access, google-access; the chain with synthesis by: openai, elevenlabs; google-chain;
// gemini (GEMINI_MODEL, TURNS).
const { readFileSync, writeFileSync } = require('node:fs')
const { createServer } = require('node:http')
const { join } = require('node:path')
const { chromium } = require('playwright')

const [what, samples, out] = process.argv.slice(2)
const root = join(__dirname, '..')
const TURNS = Number(process.env.TURNS ?? 20)
const PAUSE_MS = Number(process.env.PAUSE_MS ?? 0) // between turns, for low rate limits
const google = (process.env.GEMINI_API_KEYS ?? '').split(',').map((k) => k.trim())
const mask = (text) =>
  google.filter(Boolean).reduce((s, k) => s.replaceAll(k, '[key]'), String(text))
const TURN_MS = 60000
const ELEVEN_CHARACTERS = Number(process.env.ELEVEN_CHARACTERS ?? 2900) // for this run
const phrases = JSON.parse(readFileSync(join(samples, 'phrases.json'), 'utf8'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const server = createServer((req, res) => {
  try {
    const path = req.url === '/' ? '/index.html' : req.url
    const body = readFileSync(join(root, path))
    res.setHeader('content-type', path.endsWith('.js') ? 'text/javascript' : 'text/html')
    res.end(body)
  } catch {
    res.writeHead(404).end()
  }
})

/** A microphone that plays the recordings. */
function microphone() {
  let ctx, line
  navigator.mediaDevices.getUserMedia = async () => {
    ctx = new AudioContext()
    line = ctx.createMediaStreamDestination()
    return line.stream
  }
  window.speak = async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
    const pcm = new Int16Array(bytes.buffer)
    const buffer = ctx.createBuffer(1, pcm.length, 24000)
    buffer.copyToChannel(
      Float32Array.from(pcm, (v) => v / 32768),
      0,
    )
    const node = ctx.createBufferSource()
    node.buffer = buffer
    node.connect(line)
    node.start()
    await new Promise((r) => (node.onended = r))
  }
}

async function main() {
  await new Promise((r) => server.listen(8765, '127.0.0.1', r))
  const browser = await chromium.launch()
  const page = await (await browser.newContext({ acceptDownloads: true })).newPage()
  try {
    await page.addInitScript(microphone)
    await page.goto('http://localhost:8765/')
    const isGoogle = what.startsWith('g')
    const keys = isGoogle
      ? { google: google[Number(process.env.GEMINI_KEY ?? 0)] }
      : { openai: 'added-by-the-proxy', elevenlabs: 'added-by-the-proxy' }
    await page.evaluate((k) => {
      for (const [name, key] of Object.entries(k)) {
        document.getElementById(`key-${name}`).value = key
      }
    }, keys)
    await page.evaluate((list) => {
      window.voicePrototype.phrases.splice(0, Infinity, ...list)
    }, phrases)
    if (what.endsWith('access')) {
      await page.click('#check')
      await sleep(500)
      await page.waitForFunction(() => !document.querySelector('#check').disabled, null, {
        timeout: 300000,
      })
    } else await talk(page)
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save')])
    const text = readFileSync(await download.path(), 'utf8')
    if (mask(text) !== text) throw new Error('A key is in the results: nothing was written.')
    writeFileSync(out, text)
  } finally {
    await browser.close()
    server.close()
  }
}

async function talk(page) {
  const set = (id, value) =>
    page.locator(`#${id}`).evaluate((n, v) => {
      n.value = v
      n.dispatchEvent(new Event('change'))
    }, value)
  if (what === 'gemini') {
    await set('path', 'gemini')
    await set('gemini-model', process.env.GEMINI_MODEL ?? 'gemini-live-1')
  } else {
    const part = what === 'google-chain' ? 'google' : 'openai'
    await set('path', 'chained')
    await set('chained-stt', part)
    await set('chained-llm', part)
    await set('chained-tts', what === 'google-chain' ? 'google' : what)
  }
  await set('max-tokens', '64')
  await set('tool-seconds', '12')
  await page.click('#connect')
  await page.waitForFunction(() => window.voicePrototype.session()?.ready, null, { timeout: 20000 })

  /** Nothing sounds, nothing is asked for, for two seconds. */
  const idle = (tasksToo) =>
    page.waitForFunction(
      (tasksToo) => {
        const { runs, session } = window.voicePrototype
        const run = runs.at(-1)
        const t = session().transport
        const now = performance.now()
        const busy =
          run.agentTalking(now) ||
          run.segment ||
          t.answering ||
          session().audio.player.busy ||
          // A finished task is announced: give the announcement time to begin.
          (tasksToo &&
            (run.tools.some((x) => x.status === 'running' || now - x.to < 4000) ||
              t.tasksDone?.length))
        if (busy) window.busyAt = now
        return now - (window.busyAt ?? 0) > 2000
      },
      tasksToo,
      { timeout: TURN_MS, polling: 100 },
    )

  for (let i = 0; i < TURNS; i++) {
    const characters = await page.evaluate(() =>
      window.voicePrototype.usage
        .filter((u) => u.kind === 'elevenlabs speech')
        .reduce((n, u) => n + u.characters, 0),
    )
    if (characters > ELEVEN_CHARACTERS) {
      console.log(`stopped before turn ${i + 1}: ${characters} characters synthesised`)
      break
    }
    const pcm = readFileSync(join(samples, `${i % phrases.length}.pcm`)).toString('base64')
    await page.evaluate((b) => {
      window.turnsBefore = window.voicePrototype.runs.at(-1).turns.length
      return window.speak(b)
    }, pcm)
    await page
      .waitForFunction(
        () => {
          const run = window.voicePrototype.runs.at(-1)
          return run.turns.slice(window.turnsBefore).some((t) => t.latencyMs !== null)
        },
        null,
        { timeout: TURN_MS, polling: 100 },
      )
      .catch(() => console.log(`turn ${i + 1}: no answer in ${TURN_MS / 1000} s`))
    // After a task is started the next question comes while it runs; then its end is waited for.
    const toolJustAsked = phrases[i % phrases.length].tool
    await idle(!toolJustAsked).catch(() => console.log(`turn ${i + 1}: not idle`))
    const refused = await page.evaluate(
      () =>
        window.voicePrototype.runs.at(-1).errors.filter((e) => /HTTP 429|1011|quota/i.test(e.text))
          .length,
    )
    if (refused || !(await page.evaluate(() => !!window.voicePrototype.session()))) {
      console.log(`stopped after turn ${i + 1}: a rate limit, or the session was closed`)
      break
    }
    await sleep(PAUSE_MS)
  }
  if (await page.locator('#disconnect').isEnabled()) await page.click('#disconnect')
}

main().catch((e) => {
  console.error(mask(e.message))
  process.exitCode = 1
})
