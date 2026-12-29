// node test/run.mjs [filter]   Headed Chromium under Xvfb (README.md, "Running the tests").
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EXTENSION, launch, serve, sleep, worker } from './harness.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const filter = process.argv[2] ?? ''
const MIC = 700
const VOICE = 1900
const FLOOR = 3100
const BANDS = [MIC, VOICE, FLOOR]
const results = []

function check(condition, what) {
  if (!condition) throw new Error(what)
}
async function test(name, run) {
  if (!name.includes(filter)) return
  const evidence = []
  try {
    await run((label, value) => evidence.push(`${label}: ${JSON.stringify(value)}`))
    results.push([name, 'PASS'])
    console.log(`\nPASS  ${name}`)
  } catch (error) {
    results.push([name, 'FAIL'])
    console.log(`\nFAIL  ${name}\n      ${String(error.message ?? error).split('\n')[0]}`)
  }
  for (const line of evidence) console.log(`      ${line}`)
}
const x = (...args) => execFileSync('python3', [join(here, 'xinput.py'), ...args.map(String)])

const site = await serve()
let context = await launch()
let sw = await worker(context)

const tabOf = (page) =>
  page.bringToFront().then(() =>
    sw.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
      return tab.id
    }),
  )
async function open(path = '/call') {
  const page = await context.newPage()
  await page.goto(site.url + path)
  const tab = await tabOf(page)
  return {
    page,
    tab,
    set: (patch) => sw.evaluate(([t, p]) => setState(t, p), [tab, patch]),
    speak: (options) => sw.evaluate(([t, o]) => void speak(t, o), [tab, options]),
    hush: () => sw.evaluate((t) => handlers.hush({ tabId: t }), tab),
    status: () => sw.evaluate((t) => handlers.status({ tabId: t }), tab),
    join: (options) => page.evaluate((o) => call.join(o), options),
    // The loudest of a few readings: one FFT window can fall into a gap.
    async hear(bands = BANDS) {
      const all = {}
      for (let i = 0; i < 5; i++) {
        const now = await page.evaluate((b) => call.hear(b), bands)
        for (const hz of bands) all[hz] = Math.max(all[hz] ?? -200, now[hz])
        await sleep(100)
      }
      return all
    },
  }
}
const heard = (levels, hz) => levels[hz] > -65 && levels[hz] > levels[FLOOR] + 25
function expectHeard(levels, { mic, voice }) {
  const got = { mic: heard(levels, MIC), voice: heard(levels, VOICE) }
  check(
    got.mic === mic && got.voice === voice,
    `expected ${JSON.stringify({ mic, voice })}, got ${JSON.stringify(got)} ${JSON.stringify(levels)}`,
  )
}
/** Starts the voice, waits for it to arrive, checks both, stops it, checks the microphone alone. */
async function speaksAndStops(c, log, label = 'remote hears, dB', mic = true) {
  await c.speak({ kind: 'tone', hz: VOICE, ms: 8000 })
  await sleep(1500)
  const during = await c.hear()
  log(`${label}, voice playing`, during)
  await c.hush()
  await sleep(1000)
  const after = await c.hear()
  log(`${label}, voice stopped`, after)
  expectHeard(during, { mic, voice: true })
  expectHeard(after, { mic, voice: false })
}

await test('off: the page gets the original stream, remote hears the microphone only', async (log) => {
  const c = await open()
  await c.join()
  await c.speak({ kind: 'tone', hz: VOICE, ms: 4000 })
  await sleep(1500)
  const levels = await c.hear()
  log('remote hears, dB', levels)
  log('getUserMedia, ms', await c.page.evaluate(() => call.gumMs))
  log('status', await c.status())
  expectHeard(levels, { mic: true, voice: false })
  check((await c.status()).pageMixes === 0, 'nothing may be mixed')
  await c.page.close()
})

await test('track: remote hears the voice AND the microphone; off again: microphone only', async (log) => {
  const c = await open()
  await c.set({ on: true, strategy: 'track' })
  await c.join()
  await speaksAndStops(c, log)
  log('getUserMedia, ms', await c.page.evaluate(() => call.gumMs))
  log('video track live', await c.page.evaluate(() => call.remoteVideo?.readyState))
  await c.speak({ kind: 'tone', hz: VOICE, ms: 8000 })
  await sleep(1200)
  await c.set({ on: false })
  await sleep(800)
  const off = await c.hear()
  log('switched off while speaking', off)
  expectHeard(off, { mic: true, voice: false })
  await c.page.close()
})

await test("track: the page's mute silences the voice too; stop() releases the microphone", async (log) => {
  const c = await open()
  await c.set({ on: true, strategy: 'track' })
  await c.join()
  await c.speak({ kind: 'tone', hz: VOICE, ms: 6000 })
  await sleep(1200)
  await c.page.evaluate(() => void (call.mic.enabled = false))
  await sleep(600)
  const muted = await c.hear()
  log('muted by the page', muted)
  expectHeard(muted, { mic: false, voice: false })
  const states = await c.page.evaluate(() => (call.mic.stop(), call.mic.readyState))
  log('after stop()', { readyState: states, status: (await c.status()).pageMixes })
  check(states === 'ended' && (await c.status()).pageMixes === 0, 'the mix must be gone')
  await c.page.close()
})

await test('track: what the page can see of the substitution', async (log) => {
  const seen = {}
  for (const on of [false, true]) {
    const c = await open()
    await c.set({ on, strategy: 'track' })
    await c.join()
    seen[on ? 'on' : 'off'] = await c.page.evaluate(async () => {
      const facts = await call.facts()
      const clone = call.mic.clone()
      await call.mic.applyConstraints({ echoCancellation: true })
      return {
        ...facts,
        cloneLabel: clone.label,
        afterApplyConstraints: call.mic.getSettings().echoCancellation,
        streamAudioIds: call.local.getAudioTracks()[0].id === call.mic.id,
        internalTag: '__meetMicProto' in window,
      }
    })
    await c.page.close()
  }
  const differs = Object.keys(seen.on).filter(
    (key) => JSON.stringify(seen.on[key]) !== JSON.stringify(seen.off[key]),
  )
  log('seen with the extension on', seen.on)
  log('fields that differ from call mode off', differs)
  log('settings that differ [off, on]', Object.fromEntries(
    Object.keys({ ...seen.off.settings, ...seen.on.settings })
      .map((key) => [key, [seen.off.settings[key], seen.on.settings[key]]])
      .filter(([, [off, on]]) => off !== on),
  ))
  const { kind, readyState, label, deviceKnown } = seen.on
  check(kind === 'audio' && readyState === 'live' && label && deviceKnown, 'insane track')
  check(
    seen.on.afterApplyConstraints === seen.off.afterApplyConstraints,
    'applyConstraints answers differently',
  )
})

await test('track: call already in progress - the sender is swapped, then restored', async (log) => {
  const c = await open()
  await c.join()
  await sleep(500)
  await c.set({ on: true, strategy: 'track' })
  await speaksAndStops(c, log)
  const same = () => c.page.evaluate(() => call.sender.track === call.mic)
  log('page still sees its own track on the sender', await same())
  check(await same(), 'the page sees a foreign track')
  await c.set({ on: false })
  await sleep(500)
  const off = await c.hear()
  log('off again', { ...off, status: await c.status() })
  expectHeard(off, { mic: true, voice: false })
  check((await c.status()).senderMixes === 0, 'the original track must be back')
  await c.page.close()
})

await test("sender: voice after the page's own audio graph, mute and replaceTrack respected", async (log) => {
  const c = await open()
  await c.set({ on: true, strategy: 'sender' })
  await c.join({ processed: true })
  await speaksAndStops(c, log)
  await c.page.evaluate(async () => {
    const fresh = await navigator.mediaDevices.getUserMedia({ audio: true })
    await call.sender.replaceTrack((call.mic2 = fresh.getAudioTracks()[0]))
  })
  await speaksAndStops(c, log, 'after replaceTrack by the page, dB')
  await c.speak({ kind: 'tone', hz: VOICE, ms: 5000 })
  await sleep(1000)
  await c.page.evaluate(() => void (call.mic2.enabled = false))
  await sleep(600)
  const muted = await c.hear()
  log('muted by the page', muted)
  expectHeard(muted, { mic: false, voice: false })
  await c.page.evaluate(() => call.sender.replaceTrack(null))
  await sleep(300)
  log('replaceTrack(null)', { track: await c.page.evaluate(() => call.sender.track) })
  await c.page.close()
})

await test("track: through the page's own audio graph the voice is sent once", async (log) => {
  const c = await open()
  await c.set({ on: true, strategy: 'track' })
  await c.join({ processed: true })
  await speaksAndStops(c, log)
  const status = await c.status()
  log('status', status)
  check(status.senderMixes === 0 && status.pageMixes === 1, 'mixed twice')
  await c.page.close()
})

await test('track: default constraints (echo cancellation, noise suppression, gain control on)', async (log) => {
  const c = await open()
  await c.set({ on: true, strategy: 'track' })
  await c.join({ constraints: true })
  await c.speak({ kind: 'tone', hz: VOICE, ms: 12000 })
  await sleep(1500)
  log('after 1.5 s', await c.hear())
  await sleep(6000)
  const late = await c.hear()
  log('after 8 s', late)
  check(heard(late, VOICE), 'the voice was eaten')
  await c.page.close()
})

await test('delay from the command to the remote side', async (log) => {
  const c = await open()
  await c.set({ on: true, strategy: 'track' })
  await c.join()
  await sleep(1000)
  const times = []
  for (let i = 0; i < 5; i++) {
    const arrived = c.page.evaluate(
      (hz) =>
        new Promise((resolve) => {
          call.analyser.fftSize = 1024
          const timer = setInterval(() => {
            if (call.hear([hz])[hz] < -50) return
            clearInterval(timer)
            resolve(Date.now())
          }, 5)
        }),
      VOICE,
    )
    await sleep(100)
    const t0 = await sw.evaluate(
      ([t, o]) => (void speak(t, o), Date.now()),
      [c.tab, { kind: 'tone', hz: VOICE, ms: 400 }],
    )
    times.push((await arrived) - t0)
    await sleep(1200)
  }
  log('ms, five runs', times)
  await c.page.close()
})

await test('popup: its buttons switch call mode on and send the speech-like sound', async (log) => {
  const c = await open()
  await c.join({ constraints: true })
  const bands = [360, 480, 1080, 1200, FLOOR]
  const popup = await context.newPage()
  await popup.goto(`chrome-extension://${new URL(sw.url()).host}/popup.html?tab=${c.tab}`)
  await popup.click('#on')
  await sleep(1000)
  const before = await c.hear(bands)
  await popup.click('#babble')
  await sleep(1500)
  const during = await c.hear(bands)
  log('remote hears, dB, before and during', [before, during])
  const louder = bands.filter((hz) => during[hz] > before[hz] + 20 && during[hz] > -70)
  check(louder.length >= 3, 'the speech-like sound did not arrive')
  await popup.close()
  await c.page.close()
})

await test('no gesture: a page that joins by itself', async (log) => {
  // Call mode is on for the tab first, then the page reloads and calls getUserMedia untouched.
  const c = await open()
  await c.set({ on: true, strategy: 'track' })
  await c.page.goto(`${site.url}/call?auto`)
  await sleep(2500)
  const status = await c.status()
  log('before any gesture', status)
  await c.page.mouse.click(300, 300)
  await sleep(800)
  log('after a click', await c.status())
  await speaksAndStops(c, log)
  await c.page.close()
})

await test('iframe: a page that takes getUserMedia from a fresh about:blank frame', async (log) => {
  const c = await open()
  await c.set({ on: true, strategy: 'track' })
  const how = await c.page.evaluate(async () => {
    const frame = document.createElement('iframe')
    document.body.append(frame)
    const md = frame.contentWindow.navigator.mediaDevices
    const native = /native code/.test(
      frame.contentWindow.Function.prototype.toString.call(md.getUserMedia),
    )
    const stream = await md.getUserMedia({ audio: true })
    window.framed = stream
    return { nativeRightAfterAppend: native, label: stream.getAudioTracks()[0].label }
  })
  log('frame', how)
  await c.page.evaluate(() =>
    call.join({ gum: () => Promise.resolve(framed), constraints: true }),
  )
  await sleep(500)
  log('status of the top frame', await c.status())
  const after = await c.status()
  check(after.pageMixes + after.senderMixes === 1, `mixed more than once: ${JSON.stringify(after)}`)
  await speaksAndStops(c, log)
  await c.page.close()
})

await context.close()
// Chromium's fake permission UI knows only fake devices and answers tab capture with
// "NotFoundError: Requested device not found": these run without it.
context = await launch({ fakeUi: false })
sw = await worker(context)

await test('hear: optional permissions, invocation, capture', async (log) => {
  const denied = await sw.evaluate(() => ({
    tabCapture: typeof chrome.tabCapture,
    offscreen: typeof chrome.offscreen,
  }))
  log('before the request', denied)
  const c = await open('/call?music')
  await c.page.click('#join')
  const id = new URL(sw.url()).host
  const popup = await context.newPage()
  await popup.goto(`chrome-extension://${id}/popup.html?tab=${c.tab}`)
  const swRequest = await sw.evaluate(() =>
    chrome.permissions.request({ permissions: ['tabCapture'] }).then(String, String),
  )
  log('request without a click', swRequest)
  await popup.click('#listen')
  await sleep(1500)
  x('click', 768, 260) // "Allow" in Chrome's own dialog
  await sleep(1500)
  log('granted', await sw.evaluate(() => chrome.permissions.getAll()))
  log('APIs in the running worker', await sw.evaluate(() => typeof chrome.tabCapture + ' ' + typeof chrome.offscreen))
  const listen = () => sw.evaluate((t) => handlers.listen({ tabId: t }).catch(String), c.tab)
  const early = await listen()
  log('capture before the extension was invoked on the tab', early)
  check(/not been invoked|activeTab/.test(String(early)), 'expected a refusal')
  await popup.close()
  await c.page.bringToFront()
  x('click', 600, 600)
  x('key', 'Alt_L', 'Shift_L', 'j') // the action's keyboard shortcut: a real invocation
  await sleep(1500)
  const started = await listen()
  log('capture after the action was invoked', started)
  check(started?.tracks === 1, 'no stream')
  await sleep(1500)
  const meter = () =>
    sw.evaluate(() =>
      chrome.runtime.sendMessage({ to: 'offscreen', type: 'meter', bands: [1300, 3100] }),
    )
  const playing = await meter()
  log('offscreen hears', playing)
  check(Math.abs(playing.peakHz - 1300) < 12 && playing.rmsDb > -50, 'wrong sound')
  await c.page.evaluate(() => document.querySelector('#music').pause())
  await sleep(1200)
  const paused = await meter()
  log('the page paused', paused)
  check(paused.rmsDb < -80, 'should be silent')
  await sw.evaluate(() => handlers.stopListening())
  await c.page.close()
})

await test('both at once: the capture hears the remote side of the call, the call hears the voice', async (log) => {
  const c = await open()
  await c.set({ on: true, strategy: 'track' })
  await c.join()
  x('click', 600, 600)
  x('key', 'Alt_L', 'Shift_L', 'j')
  await sleep(1500)
  const started = await sw.evaluate((t) => handlers.listen({ tabId: t }).catch(String), c.tab)
  log('capture', started)
  await sleep(1000)
  const meter = () =>
    sw.evaluate(
      (bands) => chrome.runtime.sendMessage({ to: 'offscreen', type: 'meter', bands }),
      BANDS,
    )
  log('quiet', await meter())
  await c.speak({ kind: 'tone', hz: VOICE, ms: 5000 })
  await sleep(1500)
  const captured = await meter()
  log('capture while speaking (this page plays its own remote side)', captured)
  expectHeard(captured.bands, { mic: true, voice: true })
  await c.page.close()
})

await context.close()

for (const stats of [true, false]) {
  const what = stats ? 'the page polls getStats()' : 'the page never touches its connection again'
  await test(`late: extension loaded into an open call, ${what}`, async (log) => {
    context = await launch({ extension: false })
    try {
      const page = await context.newPage()
      await page.goto(`${site.url}/call${stats ? '?stats' : ''}`)
      await page.evaluate(() => call.join())
      await sleep(1000)
      const cdp = await context.browser().newBrowserCDPSession()
      const loaded = context.waitForEvent('serviceworker', { timeout: 15000 })
      await cdp.send('Extensions.loadUnpacked', { path: EXTENSION })
      sw = await loaded
      await sleep(500)
      const tab = await tabOf(page)
      await sw.evaluate((t) => setState(t, { on: true, strategy: 'track' }), tab)
      await sleep(1500)
      const status = await sw.evaluate((t) => handlers.status({ tabId: t }), tab)
      log('status', status)
      await sw.evaluate((t) => void speak(t, { kind: 'tone', hz: 1900, ms: 5000 }), tab)
      await sleep(1500)
      const levels = await page.evaluate((b) => call.hear(b), BANDS)
      log('remote hears, dB', levels)
      // Without any call on the connection there is nothing to find it by: the expected limit.
      expectHeard(levels, { mic: true, voice: stats })
    } finally {
      await context.close()
    }
  })
}

site.close()
console.log('\n' + results.map(([name, verdict]) => `${verdict}  ${name}`).join('\n'))
process.exit(results.some(([, verdict]) => verdict === 'FAIL') ? 1 : 0)
