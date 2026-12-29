import { checks } from './access.js'
import { Log, Secrets } from './log.js'
import { exportJson } from './metrics.js'
import { PHRASES } from './phrases.js'
import { usage } from './providers.js'
import { Session } from './session.js'

const $ = (id) => document.getElementById(id)
const el = (tag, text, className) => {
  const node = document.createElement(tag)
  if (text !== undefined && text !== null) node.textContent = text
  if (className) node.className = className
  return node
}

const secrets = new Secrets()
const log = new Log(secrets, (entry) => {
  const line = el('div', `${entry.at.slice(11, 23)}  ${entry.message}`, entry.level)
  if (entry.detail) line.append(el('pre', entry.detail))
  $('log').append(line)
  $('log').scrollTop = $('log').scrollHeight
})

const runs = []
const access = []
let session = null
let phrase = 0
let busy = false

// --- the form ---

const value = (id) => $(id).value.trim()
const number = (id) => Math.max(0, Number(value(id)) || 0)

/** Read when they are needed, kept nowhere else but in memory. */
function readKeys() {
  const keys = {}
  for (const name of ['google', 'openai', 'elevenlabs']) {
    keys[name] = secrets.add(value(`key-${name}`)) ?? ''
  }
  return keys
}

const chainModels = () => ({
  openai: { ...pick('openai', ['stt', 'llm', 'tts', 'voice']) },
  google: { ...pick('google', ['stt', 'llm', 'tts', 'voice']) },
  elevenlabs: { ...pick('elevenlabs', ['stt', 'tts', 'voice']) },
})
const pick = (provider, names) =>
  Object.fromEntries(names.map((n) => [n, value(`${provider}-${n}`)]))

const geminiOptions = () => ({
  auth: value('gemini-auth'),
  model: value('gemini-model'),
  silenceMs: number('gemini-silence'),
})
const realtimeOptions = () => ({
  transport: value('realtime-transport'),
  auth: value('realtime-auth'),
  model: value('realtime-model'),
  vad: value('realtime-vad'),
  transcribe: value('realtime-transcribe'),
  silenceMs: number('realtime-silence'),
})
function chainOptions(path) {
  const models = chainModels()
  const eleven = path === 'elevenlabs'
  const stt = eleven ? 'elevenlabs' : value('chained-stt')
  const tts = eleven ? 'elevenlabs' : value('chained-tts')
  const llm = value(eleven ? 'elevenlabs-llm' : 'chained-llm')
  return {
    ...{ stt, sttModel: models[stt].stt, llm, llmModel: models[llm].llm },
    ...{ tts, ttsModel: models[tts].tts, ttsVoice: models[tts].voice },
    maxTokens: number('max-tokens') || 400,
    ...(eleven && { commit: value('elevenlabs-commit'), elevenTts: value('elevenlabs-mode') }),
  }
}

function readConfig(path) {
  const own = { gemini: geminiOptions, realtime: realtimeOptions }[path]?.() ?? chainOptions(path)
  const echo = value('echo')
  return {
    ...own,
    echo: echo === 'true' ? true : echo === 'false' ? false : echo,
    localSilenceMs: number('silence'),
    toolMs: number('tool-seconds') * 1000,
    speakers: value('speakers'),
  }
}

const needs = (path, config) =>
  ({ gemini: ['google'], realtime: ['openai'] })[path] ?? [
    ...new Set([config.stt, config.llm, config.tts]),
  ]

// --- drawing ---

let drawing = false
function draw() {
  if (drawing) return
  drawing = true
  requestAnimationFrame(() => {
    drawing = false
    drawSummary()
    drawTurns()
    drawPhrase()
    drawButtons()
  })
}

const ms = (n) => (n === null || n === undefined ? '-' : `${n} ms`)
const row = (cells) => {
  const tr = el('tr')
  for (const c of cells) tr.append(c instanceof Node ? c : el('td', c))
  return tr
}

const NAMES = {
  gemini: 'Gemini Live',
  realtime: 'OpenAI Realtime',
  chained: 'Chained',
  elevenlabs: 'ElevenLabs chain',
}
const describe = ({ path, config: c }) =>
  path === 'gemini'
    ? `${c.model}, ${c.auth}`
    : path === 'realtime'
      ? `${c.model}, ${c.transport}, ${c.auth}`
      : `${c.sttModel} + ${c.llmModel} + ${c.ttsModel}`

function drawSummary() {
  $('summary').replaceChildren(
    ...runs.map((run, i) => {
      const s = run.summary()
      return row([
        String(i + 1),
        NAMES[run.path],
        describe(run),
        s.connected === null ? '...' : s.connected ? ms(s.connectMs) : 'FAILED',
        `${s.measuredTurns} of ${s.turns}`,
        ms(s.latencyMedianMs),
        ms(s.latencyP95Ms),
        s.toolJudged ? `${s.toolRight} of ${s.toolJudged}` : '-',
        `${run.audio.echoCancellationAsked ?? '-'} → ${run.audio.echoCancellationGot ?? '-'}`,
        s.falsePer5MinOfAgentSpeech === null
          ? '-'
          : `${s.falsePer5MinOfAgentSpeech} (${s.silentTestAgentSpeechS} s tested)`,
        s.realInterruptions + s.missedInterruptions
          ? `${ms(s.interruptionMedianMs)} / ${ms(s.interruptionP95Ms)}, missed ${s.missedInterruptions}`
          : '-',
      ])
    }),
  )
}

function drawTurns() {
  const run = runs.at(-1)
  $('turns').replaceChildren(
    ...(run?.turns ?? []).map((t) =>
      row([
        String(t.n),
        t.kind === 'voice' ? t.stage : t.kind,
        t.said,
        t.recognised,
        t.answer,
        t.latencyMs === null ? (t.note ?? '-') : ms(t.latencyMs),
        Object.entries(t.parts)
          .map(([k, v]) => `${k} ${v}`)
          .join(', '),
        t.toolExpected === null
          ? t.toolCalled
            ? 'called'
            : ''
          : t.toolCalled === t.toolExpected
            ? `right (${t.toolCalled ? 'called' : 'not called'})`
            : `WRONG (${t.toolCalled ? 'called' : 'not called'})`,
      ]),
    ),
  )
  const cut = run?.interruptions.at(-1)
  $('last-cut').textContent = cut
    ? `Last interruption: by the ${cut.by}, ${cut.verdict}, silent after ${ms(cut.silentAfterMs)}`
    : 'No interruptions yet'
}

function drawPhrase() {
  const next = $('script').checked ? PHRASES[phrase % PHRASES.length] : null
  $('phrase').textContent = next
    ? `${(phrase % PHRASES.length) + 1}. «${next.text}» ${next.tool ? '(should start a task)' : ''}`
    : 'Say anything'
}

function drawButtons() {
  const on = !!session?.ready
  $('connect').disabled = !!session || busy
  $('disconnect').disabled = !session
  $('check').disabled = busy
  for (const id of ['silent-test', 'interrupt-test']) $(id).disabled = !on || busy
  const path = value('path')
  for (const box of document.querySelectorAll('[data-path]')) {
    box.hidden = !box.dataset.path.split(' ').includes(path)
  }
}

// --- actions ---

async function connect() {
  const path = value('path')
  const config = readConfig(path)
  const keys = readKeys()
  const missing = needs(path, config).filter((n) => !keys[n])
  if (missing.length) return void log.error(`This path needs a key for: ${missing.join(', ')}`)
  log.info(`Connecting: ${NAMES[path]}`, config)
  const mine = (session = new Session({
    ...{ path, config, keys, log, secrets },
    nextPhrase: () => ($('script').checked ? PHRASES[phrase++ % PHRASES.length] : null),
    ui: {
      onChange: draw,
      onLevel: ({ db, thresholdDb, speaking }) => {
        $('level').value = db + 100
        $('level-text').textContent =
          `${Math.round(db)} dB, speech above ${Math.round(thresholdDb)} dB${speaking ? ' - SPEECH' : ''}`
      },
      cue: (text, now) => {
        $('cue').textContent = text
        $('cue').className = now ? 'now' : ''
      },
      onLost: () => mine === session && disconnect(),
    },
  }))
  runs.push(mine.run)
  draw()
  try {
    await mine.open()
    log.info(`Connected in ${mine.run.connect.totalMs} ms. Speak.`, mine.run.audio)
  } catch {
    if (session === mine) session = null // the reason is in the log already
  }
  draw()
}

async function disconnect() {
  const old = session
  session = null
  await old?.close()
  log.info('Disconnected')
  draw()
}

async function test(work) {
  busy = true
  draw()
  try {
    await work(session)
  } catch (e) {
    log.info(`The test stopped: ${e.message}`)
  } finally {
    busy = false
    draw()
  }
}

async function checkAccess() {
  const list = checks(
    readKeys(),
    { gemini: geminiOptions(), realtime: realtimeOptions(), models: chainModels() },
    secrets,
  )
  if (!list.length) return void log.error('Type at least one key first')
  busy = true
  draw()
  access.length = 0
  $('access').replaceChildren()
  for (const { provider, name, run } of list) {
    const from = performance.now()
    const result = { provider, name, ok: false, ms: null, text: '' }
    try {
      result.text = secrets.redact(await run())
      result.ok = true
    } catch (e) {
      result.text = secrets.redact(e.message)
    }
    result.ms = Math.round(performance.now() - from)
    access.push(result)
    log[result.ok ? 'info' : 'error'](
      `Access: ${provider}, ${name}: ${result.ok ? 'ok' : 'FAILED'}`,
      result.text,
    )
    const verdict = el('td', result.ok ? 'works' : 'FAILS', result.ok ? 'good' : 'bad')
    $('access').append(row([provider, name, verdict, ms(result.ms), result.text]))
  }
  busy = false
  draw()
}

function save() {
  try {
    const text = exportJson({
      ...{ runs, access, secrets, log: log.entries },
      usage,
      environment: { userAgent: navigator.userAgent, platform: navigator.platform },
    })
    const a = el('a')
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
    a.download = `voice-transports-${new Date().toISOString().slice(0, 16).replace(':', '-')}.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 10000)
  } catch (e) {
    log.error('Export', e.message)
  }
}

// For `test/live.cjs`, which speaks into the page and waits for the answers.
globalThis.voicePrototype = { runs, usage, phrases: PHRASES, session: () => session }

$('connect').onclick = connect
$('disconnect').onclick = disconnect
$('check').onclick = checkAccess
$('save').onclick = save
$('silent-test').onclick = () => test((s) => s.silentTest(number('silent-seconds') || 60))
$('interrupt-test').onclick = () => test((s) => s.interruptTest(number('interrupt-times') || 5))
$('mark-false').onclick = () => runs.at(-1)?.markLastInterruption('false')
$('mark-real').onclick = () => runs.at(-1)?.markLastInterruption('real')
$('skip').onclick = () => (phrase++, draw())
$('script').onchange = draw
$('path').onchange = draw
draw()
