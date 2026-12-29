// The page in Chromium with every provider mocked: proves the harness, not the providers.
//   NODE_PATH=$(npm root -g) node --test test/browser.test.mjs     (needs `playwright`)
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { extname } from 'node:path'
import test, { after, before } from 'node:test'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = new URL('..', import.meta.url)
const TYPES = { '.html': 'text/html', '.js': 'text/javascript' }
const KEYS = {
  google: 'AIzaTESTgoogleKEY0123456789',
  openai: 'sk-TESTopenaiKEY0123456789',
  elevenlabs: 'elevenTESTkey0123456789',
}
const MINTED = ['auth_tokens/TESTminted', 'ek_TESTminted', 'sutkn_TESTminted']
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let server, browser, url
before(async () => {
  server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname
    const file = new URL(`.${path === '/' ? '/index.html' : path}`, root)
    const body = await readFile(file).catch(() => null)
    res.writeHead(body ? 200 : 404, {
      'content-type': TYPES[extname(file.pathname)] ?? 'text/plain',
    })
    res.end(body)
  }).listen(0, '127.0.0.1')
  await new Promise((r) => server.once('listening', r))
  url = `http://localhost:${server.address().port}/`
  browser = await chromium.launch({
    // A proxy nobody listens on: whatever is not mocked cannot leave the machine.
    proxy: { server: 'http://127.0.0.1:9', bypass: 'localhost' },
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  })
})
after(async () => {
  await browser?.close()
  server?.close()
})

/** A microphone the test speaks into, and a WebRTC peer on the other side of the page. */
function pageSide() {
  const bus = () => {
    const ctx = new AudioContext()
    const out = ctx.createMediaStreamDestination()
    const gain = ctx.createGain()
    gain.gain.value = 0
    const tone = ctx.createOscillator()
    tone.frequency.value = 300
    tone.connect(gain).connect(out)
    tone.start()
    return { ctx, out, gain }
  }
  const at = () => performance.timeOrigin + performance.now()
  const sound = async ({ ctx, gain }, ms) => {
    await ctx.resume()
    gain.gain.value = 0.3
    const from = at()
    await new Promise((r) => setTimeout(r, ms))
    gain.gain.value = 0
    return { from, to: at() }
  }
  let mic
  window.constraints = []
  window.speak = (ms) => sound(mic, ms)
  window.fakeMicrophone = () => {
    navigator.mediaDevices.getUserMedia = async (c) => {
      window.constraints.push(c.audio)
      mic = bus()
      return mic.out.stream
    }
  }
  window.answerOffer = async (sdp) => {
    const pc = new RTCPeerConnection()
    const voice = bus()
    pc.addTrack(voice.out.stream.getAudioTracks()[0], voice.out.stream)
    window.peer = { pc, voice, received: [] }
    pc.ondatachannel = ({ channel }) => {
      window.peer.send = (m) => channel.send(JSON.stringify(m))
      channel.onmessage = ({ data }) => window.peer.received.push(JSON.parse(data))
    }
    await pc.setRemoteDescription({ type: 'offer', sdp })
    await pc.setLocalDescription(await pc.createAnswer())
    for (let i = 0; i < 50 && pc.iceGatheringState !== 'complete'; i++) {
      await new Promise((r) => setTimeout(r, 20))
    }
    console.log(
      'peer',
      pc.iceGatheringState,
      pc.localDescription.sdp.match(/a=candidate.*/g)?.join(' | '),
    )
    return pc.localDescription.sdp
  }
  window.peerSpeaks = (ms) => sound(window.peer.voice, ms)
  window.peerStops = () => (window.peer.voice.gain.gain.value = 0)
}

async function open({ realMicrophone = false } = {}) {
  const context = await browser.newContext({ acceptDownloads: true })
  const page = await context.newPage()
  const problems = []
  page.on('pageerror', (e) => problems.push(e.message))
  page.on('console', (m) => m.text().includes('Content Security') && problems.push(m.text()))
  if (process.env.SHOW_LOG) page.on('console', (m) => console.log('console:', m.text()))
  await page.addInitScript(pageSide)
  // Nothing may leave the machine: what a test does not mock fails here.
  await page.route(
    /^https:/,
    (route) => (problems.push(`not mocked: ${route.request().url()}`), route.abort()),
  )
  // Before the page loads, or Playwright's own hook into WebSocket is not there at all.
  await page.routeWebSocket(/^wss?:/, (ws) => {
    problems.push(`not mocked: ${ws.url()}`)
    ws.close()
  })
  await page.goto(url)
  if (!realMicrophone) await page.evaluate(() => window.fakeMicrophone())
  for (const [name, key] of Object.entries(KEYS)) await page.fill(`#key-${name}`, key)
  const choose = (options) =>
    Promise.all(
      Object.entries(options).map(([id, v]) =>
        page.locator(`#${id}`).evaluate((n, x) => {
          n.value = x
          n.dispatchEvent(new Event('change'))
        }, v),
      ),
    )
  const connect = async () => {
    await page.click('#connect')
    await sleep(150) // the buttons are drawn on the next frame
    // Connected (the tests can start) or refused (one may connect again).
    await page.waitForFunction(() => {
      const off = (id) => document.getElementById(id).disabled
      return !off('silent-test') || !off('connect')
    })
    if (process.env.SHOW_LOG) console.log(await page.locator('#log').innerText())
  }
  const results = async () => {
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save')])
    const text = await readFile(await download.path(), 'utf8')
    for (const secret of [...Object.values(KEYS), ...MINTED]) {
      assert.ok(!text.includes(secret), `${secret} is in the saved file`)
      assert.ok(
        !(await page.locator('#log').textContent()).includes(secret),
        `${secret} is in the log`,
      )
    }
    assert.equal(page.url(), url)
    assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0)
    if (process.env.SHOW_LOG) console.log(await page.locator('#log').innerText(), '\n', text)
    return JSON.parse(text)
  }
  const done = async () => {
    await context.close()
    assert.deepEqual(problems, [])
  }
  return { page, choose, connect, results, done }
}

const allow = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }
const reply = (route, body, contentType = 'application/json', status = 200) =>
  route.fulfill({
    status,
    headers: allow,
    contentType,
    body: typeof body === 'object' && !Buffer.isBuffer(body) ? JSON.stringify(body) : body,
  })
/** Speech of the mock provider: a 24 kHz tone. */
const tone = (ms) => {
  const b = Buffer.alloc(ms * 48)
  for (let i = 0; i < b.length / 2; i++) b.writeInt16LE(Math.round(9000 * Math.sin(i / 15)), i * 2)
  return b
}
const loud = (base64) => {
  const b = Buffer.from(base64, 'base64')
  let sum = 0
  for (let i = 0; i + 1 < b.length; i += 2) sum += b.readInt16LE(i) ** 2
  return Math.sqrt(sum / (b.length / 2 || 1)) > 1000
}

/** A server-side speech detector for the mocks: 300 ms of quiet after speech is the end. */
const vad = ({ start, end }) => {
  let speaking = false
  let quietSince = 0
  return (base64) => {
    if (loud(base64)) {
      if (!speaking) start?.()
      speaking = true
      quietSince = Date.now()
    } else if (speaking && Date.now() - quietSince > 300) {
      speaking = false
      end?.()
    }
  }
}

/** Gemini Live, as its documentation describes the messages (binary frames, as it sends them). */
async function mockGemini(page, { think = 250, answerMs = 600 } = {}) {
  const seen = { urls: [], setup: null, sentAt: [], toolResponses: [], texts: [] }
  await page.routeWebSocket(/generativelanguage/, (ws) => {
    seen.urls.push(ws.url())
    seen.ws = ws
    const send = (m) => ws.send(Buffer.from(JSON.stringify(m)))
    seen.send = send
    let talkingUntil = 0
    const talk = (ms, text) => {
      seen.sentAt.push(Date.now())
      talkingUntil = Date.now() + ms
      send({ serverContent: { outputTranscription: { text } } })
      const pcm = tone(ms)
      for (let i = 0; i < pcm.length; i += 9600) {
        const data = pcm.subarray(i, i + 9600).toString('base64')
        send({
          serverContent: {
            modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data } }] },
          },
        })
      }
    }
    seen.talk = talk
    const hear = vad({
      start: () => {
        if (Date.now() < talkingUntil) {
          talkingUntil = 0
          send({ serverContent: { interrupted: true } })
        }
      },
      end: async () => {
        send({ serverContent: { inputTranscription: { text: 'Подготовь ' } } })
        send({ serverContent: { inputTranscription: { text: 'отчёт' } } })
        await sleep(think)
        talk(answerMs, 'Хорошо.')
        if (seen.callTool) {
          seen.callTool = false
          send({
            toolCall: {
              functionCalls: [{ id: 'f1', name: 'task_start', args: { title: 'Отчёт' } }],
            },
          })
        }
        send({ serverContent: { turnComplete: true } })
      },
    })
    ws.onMessage((raw) => {
      const m = JSON.parse(raw)
      if (m.setup) {
        seen.setup = m.setup
        send({ setupComplete: {} })
      }
      if (m.realtimeInput?.audio) hear(m.realtimeInput.audio.data)
      if (m.realtimeInput?.text) {
        seen.texts.push(m.realtimeInput.text)
        setTimeout(() => talk(30000, 'Долгий рассказ'), 200)
      }
      if (m.toolResponse) seen.toolResponses.push(m.toolResponse)
    })
  })
  return seen
}

/** The page's number against the test's own clock (one machine: the clocks agree). */
const near = (measured, speech, answeredAt) => {
  const expected = answeredAt - speech.to
  assert.ok(
    measured >= expected - 25 && measured <= expected + 250,
    `measured ${measured} ms, the mock answered ${Math.round(expected)} ms after the speech`,
  )
}

test('Gemini: turn timing, transcript, the non-blocking task, no keys in the export', async () => {
  const { page, choose, connect, results, done } = await open()
  const seen = await mockGemini(page)
  await choose({ path: 'gemini', 'gemini-auth': 'key', 'tool-seconds': '1' })
  await connect()
  const said = []
  for (let i = 0; i < 3; i++) {
    seen.callTool = i === 1
    said.push(await page.evaluate(() => window.speak(900)))
    await sleep(2600)
  }
  const { runs } = await results()
  const [run] = runs
  assert.ok(seen.urls[0].includes(`BidiGenerateContent?key=${KEYS.google}`))
  assert.equal(seen.setup.model, 'models/gemini-live-1')
  assert.equal(seen.setup.tools[0].functionDeclarations[0].behavior, 'NON_BLOCKING')
  const voice = run.turns.filter((t) => t.kind === 'voice')
  assert.equal(voice.length, 3)
  voice.forEach((t, i) => near(t.latencyMs, said[i], seen.sentAt[i]))
  assert.equal(voice[0].recognised, 'Подготовь отчёт')
  assert.deepEqual(
    voice.map((t) => t.toolCalled),
    [false, true, false],
  )
  assert.equal(run.summary.toolRight, 3) // the phrase list expects a task on the second
  assert.equal(run.tools[0].status, 'done')
  assert.ok(run.tools[0].ranMs >= 990 && run.tools[0].ranMs < 1300)
  assert.ok(run.tools[0].agentHeardWhileRunningMs > 300)
  const [response] = seen.toolResponses[0].functionResponses
  assert.deepEqual([response.id, response.scheduling], ['f1', 'WHEN_IDLE'])
  assert.equal(run.summary.latencyMedianMs, voice.map((t) => t.latencyMs).sort((a, b) => a - b)[1])
  await done()
})

test('Gemini: the ephemeral token is minted by the page and used instead of the key', async () => {
  const { page, choose, connect, results, done } = await open()
  const seen = await mockGemini(page)
  let header
  await page.route('**/v1beta/auth_tokens', (route) => {
    header = route.request().headers()['x-goog-api-key']
    return reply(route, { name: MINTED[0] })
  })
  await choose({ path: 'gemini', 'gemini-auth': 'token' })
  await connect()
  assert.equal(header, KEYS.google)
  assert.ok(seen.urls[0].includes('BidiGenerateContentConstrained?access_token=auth_tokens%2FTEST'))
  assert.ok(!seen.urls[0].includes(KEYS.google))
  assert.deepEqual(
    (await results()).runs[0].connect.steps.map((s) => s.ok),
    [true, true],
  )
  await done()
})

test('the silent test counts an echo as a false interruption; the cue test times a real one', async () => {
  const { page, choose, connect, results, done } = await open()
  await mockGemini(page)
  await choose({
    path: 'gemini',
    'gemini-auth': 'key',
    'silent-seconds': '10',
    'interrupt-times': '1',
  })
  await connect()
  await page.click('#silent-test')
  await sleep(3000)
  await page.evaluate(() => window.speak(500)) // the "echo"
  await page.waitForFunction(() => !document.querySelector('#silent-test').disabled, null, {
    timeout: 30000,
  })
  let [run] = (await results()).runs
  assert.equal(run.summary.falseInterruptions, 1)
  assert.ok(run.interruptions[0].silentAfterMs !== null)
  assert.equal(run.interruptions[0].stage, 'silent')
  assert.ok(run.summary.silentTestAgentSpeechS >= 5)
  assert.ok(run.summary.falsePer5MinOfAgentSpeech > 20)

  await page.click('#disconnect')
  await connect()
  await page.click('#interrupt-test')
  await page.waitForSelector('#cue.now', { timeout: 20000 })
  await page.evaluate(() => window.speak(900))
  await page.waitForFunction(() => !document.querySelector('#interrupt-test').disabled, null, {
    timeout: 30000,
  })
  run = (await results()).runs[1]
  assert.equal(run.summary.realInterruptions, 1)
  assert.equal(run.summary.missedInterruptions, 0)
  assert.ok(run.summary.interruptionMedianMs < 500, `${run.summary.interruptionMedianMs} ms`)
  await done()
})

const openaiSeen = (page) => {
  const seen = { events: [], minted: [], calls: [] }
  return page
    .route('**/v1/realtime/client_secrets', (route) => {
      seen.minted.push(route.request().postDataJSON())
      return reply(route, { value: MINTED[1], expires_at: 1 })
    })
    .then(() => seen)
}

test('OpenAI over WebSocket: the minted secret, barge-in with truncation, the task', async () => {
  const { page, choose, connect, results, done } = await open()
  const seen = await openaiSeen(page)
  await page.routeWebSocket(/api\.openai\.com/, (ws) => {
    seen.protocols = ws.protocols?.()
    const send = (m) => ws.send(JSON.stringify(m))
    const talk = (ms, item_id) => {
      seen.sentAt = Date.now()
      send({ type: 'response.created' })
      send({ type: 'response.output_audio.delta', item_id, delta: tone(ms).toString('base64') })
      send({ type: 'response.output_audio_transcript.delta', delta: 'Начинаю.' })
      send({ type: 'response.done', response: { status: 'completed' } })
    }
    let n = 0
    const hear = vad({
      start: () => send({ type: 'input_audio_buffer.speech_started' }),
      end: async () => {
        send({
          type: 'conversation.item.input_audio_transcription.completed',
          transcript: 'Привет',
        })
        await sleep(200)
        talk(4000, `item${++n}`)
        const item = {
          type: 'function_call',
          call_id: 'c1',
          name: 'task_start',
          arguments: '{"title":"Отчёт"}',
        }
        if (n === 1) send({ type: 'response.output_item.done', item })
      },
    })
    ws.onMessage((raw) => {
      const m = JSON.parse(raw)
      if (m.type === 'input_audio_buffer.append') hear(m.audio)
      else seen.events.push(m)
    })
    send({ type: 'session.created' })
  })
  await choose({
    path: 'realtime',
    'realtime-transport': 'ws',
    'realtime-auth': 'secret',
    'tool-seconds': '1',
  })
  await connect()
  const first = await page.evaluate(() => window.speak(800))
  await sleep(2200)
  const answeredAt = seen.sentAt
  await page.evaluate(() => window.speak(900)) // over the four-second answer
  await sleep(1500)
  const [run] = (await results()).runs
  near(run.turns[0].latencyMs, first, answeredAt)
  assert.equal(seen.minted[0].session.audio.input.format.rate, 24000)
  assert.equal(run.interruptions.length, 1)
  assert.equal(run.interruptions[0].by, 'server')
  assert.ok(run.interruptions[0].silentAfterMs < 500)
  const cut = seen.events.find((e) => e.type === 'conversation.item.truncate')
  assert.equal(cut.item_id, 'item1')
  assert.ok(cut.audio_end_ms > 800 && cut.audio_end_ms < 3500, `${cut.audio_end_ms}`)
  const result = seen.events.findIndex((e) => e.item?.type === 'function_call_output')
  assert.ok(result >= 0 && seen.events[result + 1].type === 'response.create')
  await done()
})

test('OpenAI over WebRTC: a real loopback peer; the first sound and the cut are heard on its track', async () => {
  const { page, choose, connect, results, done } = await open()
  const seen = await openaiSeen(page)
  await page.route('**/v1/realtime/calls', async (route) => {
    seen.calls.push(route.request().headers())
    return reply(
      route,
      await page.evaluate((sdp) => window.answerOffer(sdp), route.request().postData()),
      'application/sdp',
      201,
    )
  })
  await choose({ path: 'realtime', 'realtime-transport': 'webrtc', 'realtime-auth': 'secret' })
  await connect()
  assert.equal(seen.calls[0].authorization, `Bearer ${MINTED[1]}`)
  assert.equal(seen.calls[0]['content-type'], 'application/sdp')
  const speech = await page.evaluate(() => window.speak(800))
  await sleep(600)
  const answer = page.evaluate(() => window.peerSpeaks(4000))
  await sleep(2000)
  const cut = page.evaluate(() => window.speak(1200))
  await sleep(300)
  await page.evaluate(() => {
    window.peer.send({ type: 'input_audio_buffer.speech_started' })
    window.peerStops()
    window.peer.send({ type: 'output_audio_buffer.cleared' })
  })
  const { from } = await answer
  await cut
  await sleep(1000)
  const [run] = (await results()).runs
  near(run.turns[0].latencyMs, speech, from)
  assert.equal(run.interruptions.length, 1)
  assert.ok(
    run.interruptions[0].silentAfterMs >= 250 && run.interruptions[0].silentAfterMs < 800,
    `${run.interruptions[0].silentAfterMs}`,
  )
  await done()
})

const events = (list) =>
  list.map((d) => `data: ${typeof d === 'string' ? d : JSON.stringify(d)}\n\n`).join('')

test('chained: a second request after the task call, sentences in order, the page stops itself', async () => {
  const { page, choose, connect, results, done } = await open()
  const seen = { chat: [], tts: [], stt: null }
  await page.route('**/v1/audio/transcriptions', async (route) => {
    seen.stt = route.request().postDataBuffer().toString('latin1')
    await sleep(100)
    return reply(route, { text: 'Подготовь отчёт', languages: [{ code: 'ru' }] })
  })
  await page.route('**/v1/chat/completions', async (route) => {
    const body = route.request().postDataJSON()
    seen.chat.push(body)
    const delta = (d) => ({ choices: [{ index: 0, delta: d }] })
    const call = {
      index: 0,
      id: 'c1',
      type: 'function',
      function: { name: 'task_start', arguments: '{"title":' },
    }
    const list =
      seen.chat.length === 1
        ? [
            delta({ content: 'Начи' }),
            delta({ content: 'наю. ' }),
            delta({ tool_calls: [call] }),
            delta({ tool_calls: [{ index: 0, function: { arguments: '"Отчёт"}' } }] }),
            '[DONE]',
          ]
        : [delta({ content: 'Готовлю отчёт. А пока спрашивай!' }), '[DONE]']
    return reply(route, events(list), 'text/event-stream')
  })
  await page.route('**/v1beta/interactions', async (route) => {
    const text = route.request().postDataJSON().input[0].content[0].text
    seen.tts.push(text)
    // The first sentence is slower than the second: the order must hold.
    const first = seen.tts.length === 1
    await sleep(first ? 400 : 50)
    if (first) seen.firstSentenceAt = Date.now()
    const data = tone(1500).toString('base64')
    return reply(
      route,
      events([{ event_type: 'step.delta', index: 0, delta: { type: 'audio', data } }]),
      'text/event-stream',
    )
  })
  await choose({
    path: 'chained',
    'chained-stt': 'openai',
    'chained-llm': 'openai',
    'chained-tts': 'google',
    'tool-seconds': '60',
    silence: '500',
  })
  await connect()
  const speech = await page.evaluate(() => window.speak(900))
  await sleep(2500)
  await page.evaluate(() => window.speak(700)) // over the answer
  await sleep(300)
  const { runs } = await results()
  const [run] = runs
  assert.ok(
    seen.stt.includes('RIFF') &&
      seen.stt.includes('gpt-transcribe') &&
      seen.stt.includes('languages[]'),
  )
  assert.deepEqual(seen.tts.slice(0, 3), ['Начинаю.', 'Готовлю отчёт.', 'А пока спрашивай!'])
  const roles = seen.chat[1].messages.map((m) => m.role)
  assert.deepEqual(roles, ['system', 'user', 'assistant', 'tool'])
  assert.equal(seen.chat[1].messages[2].tool_calls[0].function.arguments, '{"title":"Отчёт"}')
  near(run.turns[0].latencyMs, speech, seen.firstSentenceAt)
  assert.equal(run.turns[0].toolCalled, true)
  assert.ok(run.turns[0].partsMs.recognition >= 100)
  assert.equal(run.interruptions[0].by, 'page')
  assert.ok(run.interruptions[0].silentAfterMs < 400, `${run.interruptions[0].silentAfterMs}`)
  await done()
})

/** ElevenLabs' two sockets and the single-use token. */
async function mockEleven(page) {
  const seen = { tokens: [], stt: [], tts: [], http: [] }
  await page.route('**/v1/single-use-token/*', (route) => {
    seen.tokens.push([
      route.request().url().split('/').at(-1),
      route.request().headers()['xi-api-key'],
    ])
    return reply(route, { token: MINTED[2] })
  })
  await page.route('**/v1/text-to-speech/*/stream?*', (route) => {
    seen.http.push(route.request().headers()['xi-api-key'])
    return reply(route, tone(500), 'audio/pcm')
  })
  await page.routeWebSocket(/speech-to-text\/realtime/, (ws) => {
    seen.stt.push(ws.url())
    ws.send(JSON.stringify({ message_type: 'session_started', session_id: 's', config: {} }))
    const hear = vad({
      end: () => ws.send(JSON.stringify({ message_type: 'committed_transcript', text: 'Привет' })),
    })
    ws.onMessage((raw) => hear(JSON.parse(raw).audio_base_64))
  })
  await page.routeWebSocket(/stream-input/, (ws) => {
    const got = { url: ws.url(), messages: [] }
    seen.tts.push(got)
    ws.onMessage((raw) => {
      const m = JSON.parse(raw)
      got.messages.push(m)
      if (m.text === '') {
        ws.send(JSON.stringify({ audio: tone(500).toString('base64') }))
        ws.send(JSON.stringify({ isFinal: true }))
      }
    })
  })
  return seen
}

/** Google's chat, transcription and synthesis on the one Interactions address. */
const mockInteractions = (page, bodies = []) =>
  page.route('**/v1beta/interactions', (route) => {
    const body = route.request().postDataJSON()
    bodies.push(body)
    if (body.response_format) {
      const delta = { type: 'audio', data: tone(300).toString('base64') }
      return reply(
        route,
        events([{ event_type: 'step.delta', index: 0, delta }]),
        'text/event-stream',
      )
    }
    if (!body.stream) {
      return reply(route, {
        steps: [{ type: 'model_output', content: [{ type: 'text', text: 'а' }] }],
      })
    }
    const said = [
      { event_type: 'step.start', index: 0, step: { type: 'thought' } },
      {
        event_type: 'step.delta',
        index: 0,
        delta: { type: 'thought_signature', signature: 'sig' },
      },
      { event_type: 'step.start', index: 1, step: { type: 'model_output' } },
      { event_type: 'step.delta', index: 1, delta: { type: 'text', text: 'Привет! Слушаю.' } },
    ]
    const made = [
      {
        event_type: 'step.start',
        index: 2,
        step: { type: 'function_call', id: 'g1', name: 'task_start', arguments: {} },
      },
      {
        event_type: 'step.delta',
        index: 2,
        delta: { type: 'arguments_delta', arguments: '{"title":"Отчёт"}' },
      },
      { event_type: 'step.stop', index: 2 },
    ]
    const first = body.input.at(-1).type === 'user_input'
    return reply(route, events(first ? [...said, ...made] : said), 'text/event-stream')
  })

test('ElevenLabs chain with a Google model: tokens, turn prediction, the steps sent back whole', async () => {
  const { page, choose, connect, results, done } = await open()
  const seen = await mockEleven(page)
  const bodies = []
  await mockInteractions(page, bodies)
  await choose({
    path: 'elevenlabs',
    'elevenlabs-llm': 'google',
    'elevenlabs-mode': 'http',
    'tool-seconds': '60',
  })
  await connect()
  await page.evaluate(() => window.speak(900))
  await sleep(2500)
  const [run] = (await results()).runs
  assert.deepEqual(seen.tokens[0], ['realtime_scribe', KEYS.elevenlabs])
  assert.ok(
    seen.stt[0].includes('commit_strategy=turn_prediction') &&
      seen.stt[0].includes('model_id=scribe_v3_live'),
  )
  assert.equal(run.turns[0].recognised, 'Привет')
  assert.ok(
    run.turns[0].latencyMs > 300 && run.turns[0].latencyMs < 1500,
    `${run.turns[0].latencyMs}`,
  )
  assert.ok(seen.http.length >= 2 && seen.http.every((k) => k === KEYS.elevenlabs))
  assert.deepEqual(
    bodies[1].input.map((s) => s.type),
    ['user_input', 'thought', 'model_output', 'function_call', 'function_result'],
  )
  assert.equal(bodies[1].input[1].signature, 'sig')
  assert.deepEqual(bodies[1].input[3].arguments, { title: 'Отчёт' })
  await done()
})

test('check access: every way in is tried; what works and what fails are told apart, verbatim', async () => {
  const { page, results, done } = await open()
  await mockGemini(page)
  await mockEleven(page)
  await mockInteractions(page)
  await openaiSeen(page)
  await page.route('**/v1beta/auth_tokens', (route) => reply(route, { name: MINTED[0] }))
  await page.route('**/v1/realtime/calls', async (route) => {
    const { authorization } = route.request().headers()
    if (authorization.endsWith(KEYS.openai)) {
      assert.match(route.request().postData(), /name="session"/)
      return reply(
        route,
        { error: { message: `Incorrect API key provided: ${KEYS.openai}.` } },
        'application/json',
        401,
      )
    }
    return reply(
      route,
      await page.evaluate((sdp) => window.answerOffer(sdp), route.request().postData()),
      'application/sdp',
      201,
    )
  })
  await page.routeWebSocket(/api\.openai\.com/, (ws) =>
    ws.send(JSON.stringify({ type: 'session.created' })),
  )
  await page.route('**/v1/audio/transcriptions', (route) => reply(route, { text: '' }))
  await page.route('**/v1/chat/completions', (route) => route.abort('failed'))
  await page.route('**/v1/audio/speech', (route) => reply(route, tone(300), 'audio/pcm'))
  await page.click('#check')
  await page.waitForFunction(() => !document.querySelector('#check').disabled, null, {
    timeout: 60000,
  })
  const { access } = await results()
  assert.equal(access.length, 5 + 8 + 4)
  const failed = access.filter((a) => !a.ok)
  assert.deepEqual(
    failed.map((a) => a.name),
    ['Realtime: WebRTC with the standard key itself', 'Chat stream'],
    JSON.stringify(failed),
  )
  assert.match(failed[0].text, /HTTP 401 .*Incorrect API key provided: \[redacted\]/)
  assert.match(failed[1].text, /no response the page may read/)
  await done()
})

test('a refused connection: the close code and the reason are in the log and the results', async () => {
  const { page, choose, connect, results, done } = await open()
  await page.routeWebSocket(/generativelanguage/, (ws) => {
    ws.onMessage(() =>
      ws.close({ code: 1007, reason: 'API key not valid. Please pass a valid API key.' }),
    )
  })
  await choose({ path: 'gemini' })
  await connect()
  const [run] = (await results()).runs
  assert.equal(run.connect.ok, false)
  assert.match(run.errors[0].text, /code 1007, reason "API key not valid/)
  assert.equal(await page.locator('#connect').isDisabled(), false)
  await done()
})

test('Chromium\'s own microphone: "all" is asked for exactly and what the browser runs is recorded', async () => {
  const { page, choose, connect, results, done } = await open({ realMicrophone: true })
  await mockGemini(page)
  await choose({ path: 'gemini', echo: 'all' })
  await connect()
  const [run] = (await results()).runs
  console.log('echo cancellation in this Chromium:', JSON.stringify(run.audio))
  assert.equal(run.audio.echoCancellationAsked, 'all')
  assert.ok(run.audio.echoCancellationGot !== null)
  await done()
})
