import {
  createGeminiLiveAudio,
  createGeminiLiveTransport,
  createVoiceSession,
  GEMINI_LIVE_MODEL,
} from '../vendor/voice-session.js'
import { Log, Secrets } from './log.js'
import { Measure } from './measure.js'

const $ = (id) => document.getElementById(id)
const value = (id) => $(id).value
const SETTINGS = [
  'microphone',
  'echo',
  'noise',
  'gain',
  'guard',
  'start-sensitivity',
  'end-sensitivity',
  'pause',
  'lang',
  'limits',
  'headphones',
]

const TEXTS = {
  'en-US': {
    question: 'Shall I switch on the test lamp?',
    story: 'Tell me a long story about a lighthouse keeper, at least one minute long. Do not stop.',
  },
  'ru-RU': {
    question: 'Включить тестовую лампу?',
    story: 'Расскажи длинную историю о смотрителе маяка, не короче минуты. Не останавливайся.',
  },
}
const INSTRUCTIONS =
  'You are a friendly voice assistant in a microphone test. Speak the language of the person. ' +
  'Answer in one to three sentences, unless a long story is asked for. ' +
  'When you are asked for the time, call get_time.'

// ── the log ──

const secrets = new Secrets()
const LOG_LINES = 400
const entries = []
const log = new Log(secrets)
/** `private`: it holds what somebody said. */
const write = (message, { kind = 'info', private: secret = false } = {}) => {
  const entry = { ...log.add(kind, message), time: new Date().toLocaleTimeString('en-GB'), secret }
  log.entries.length = 0
  entries.push(entry)
  const line = document.createElement('div')
  line.className = kind
  line.textContent = `${entry.time}  ${entry.message}`
  const box = $('log')
  const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 40
  box.append(line)
  if (box.childElementCount > LOG_LINES) box.firstChild.remove()
  if (atEnd) box.scrollTop = box.scrollHeight
}
const failed = (what, error) =>
  write(`${what}: ${error?.name ?? 'Error'}: ${error?.message ?? error}`, { kind: 'bad' })
addEventListener('error', (e) => failed('Page error', e.error ?? e.message))
addEventListener('unhandledrejection', (e) => failed('Page error', e.reason))

// ── the devices ──

// The library makes its AudioContexts itself and has no option for the output device: the page
// keeps a hold of the one that plays (24 kHz) to choose the device and read its latency.
let output
const NativeAudioContext = window.AudioContext
if (NativeAudioContext)
  window.AudioContext = class extends NativeAudioContext {
    constructor(options) {
      super(options)
      if (options?.sampleRate !== 24_000) return
      output = this
      void applyOutput()
    }
  }
const canChooseOutput = !!NativeAudioContext?.prototype.setSinkId
$('output-field').hidden = !canChooseOutput
$('no-output').hidden = canChooseOutput

async function applyOutput() {
  if (!canChooseOutput || !output || output.state === 'closed') return
  try {
    await output.setSinkId(value('output'))
  } catch (error) {
    failed('The output device could not be used', error)
  }
}
$('output').onchange = applyOutput

const chosen = (id) => $(id).selectedOptions[0]?.textContent ?? 'system default'
async function listDevices() {
  const devices = (await navigator.mediaDevices?.enumerateDevices()) ?? []
  for (const [id, kind] of [
    ['microphone', 'audioinput'],
    ['output', 'audiooutput'],
  ]) {
    const before = value(id)
    const known = devices.filter((d) => d.kind === kind && d.label && d.deviceId)
    $(id).replaceChildren(
      new Option('System default', ''),
      ...known.map((d) => new Option(d.label, d.deviceId)),
    )
    if (known.some((d) => d.deviceId === before)) $(id).value = before
  }
}
navigator.mediaDevices?.addEventListener?.('devicechange', () => {
  write('The list of audio devices changed')
  void listDevices()
})

/** The microphone in use: its name and what the browser really switched on. */
let active
async function getStream() {
  const echo = { on: true, off: false, all: 'all' }[value('echo')]
  const ask = (echoCancellation) =>
    navigator.mediaDevices.getUserMedia({
      audio: {
        ...(value('microphone') && { deviceId: { exact: value('microphone') } }),
        echoCancellation,
        noiseSuppression: $('noise').checked,
        autoGainControl: $('gain').checked,
        channelCount: 1,
      },
    })
  let stream
  if (echo === 'all')
    stream = await ask({ exact: 'all' }).catch((error) => {
      if (error.name !== 'OverconstrainedError' && error.name !== 'TypeError') throw error
      write('This browser has no echo cancellation "all": using "on"', { kind: 'bad' })
      return ask(true)
    })
  else stream = await ask(echo)
  const [track] = stream.getAudioTracks()
  const got = track.getSettings()
  active = {
    label: track.label || '(the browser gives no name)',
    echo: got.echoCancellation ?? 'not told',
    noise: got.noiseSuppression ?? 'not told',
    gain: got.autoGainControl ?? 'not told',
    rate: got.sampleRate ?? 'not told',
  }
  $('device').textContent = active.label
  $('got').textContent = gotText(active)
  write(`Microphone: ${active.label} (${gotText(active)})`)
  if (got.echoCancellation !== undefined && got.echoCancellation !== echo)
    write(`Echo cancellation: asked for ${echo}, the browser runs with ${got.echoCancellation}`, {
      kind: 'bad',
    })
  for (const type of ['mute', 'unmute'])
    track.addEventListener(type, () => write(`The system ${type}d the microphone`, { kind: 'bad' }))
  void listDevices()
  return stream
}
const gotText = (a) =>
  `browser says: echo cancellation ${a.echo}, noise suppression ${a.noise}, gain control ${a.gain}`

let level = -100
let loudest = -100
let levelSince = 0
const showLevel = (db) => {
  level = db
  if (!levelSince) levelSince = performance.now()
  loudest = Math.max(loudest, db)
}
const resetLevel = () => {
  level = loudest = -100
  levelSince = 0
  drawLevel()
}
const drawLevel = () => {
  const part = Math.max(0, Math.min(1, (level + 70) / 60))
  $('level').style.width = `${part * 100}%`
  $('level-text').textContent = levelSince ? `${Math.round(level)} dB` : 'off'
  $('deaf').hidden = !levelSince || performance.now() - levelSince < 5000 || loudest > -55
}
setInterval(drawLevel, 80)

// ── one session ──

const runs = []
let run
let session
let checking
let wakeLock

const settings = () =>
  Object.fromEntries(
    SETTINGS.map((id) => [
      id,
      $(id).type === 'checkbox' ? ($(id).checked ? 'on' : 'off') : chosen(id),
    ]),
  )

/** An ephemeral token is told by its shape; read for every connection and kept nowhere else. */
const credentials = async () => {
  const secret = value('key').trim()
  secrets.add(secret)
  return secret.startsWith('auth_tokens/') ? { token: secret } : { apiKey: secret }
}

const sensitivity = (id) => (value(id) ? value(id) : undefined)

/** What a reply means, without a model: enough for one question. */
const read = async ({ reply }) => {
  const said = new Set(reply.toLowerCase().match(/[\p{L}']+/gu) ?? [])
  const has = (list) => list.split(' ').some((word) => said.has(word))
  if (has("no not don't dont stop cancel нет не стоп отмена")) return 'deny'
  return has('yes yeah yep sure ok okay да давай конечно включай включи') ? 'allow' : 'unclear'
}

async function start() {
  if (!value('key').trim()) {
    $('key').focus()
    return write('Paste a Gemini API key or an ephemeral token first', { kind: 'bad' })
  }
  stopCheck()
  resetLevel()
  secrets.add(value('key'))
  active = undefined
  const mine = (run = {
    number: runs.length + 1,
    at: new Date(),
    settings: settings(),
    measure: new Measure({ log: write, onChange: draw, onLevel: showLevel }),
  })
  runs.push(mine)
  const { measure } = mine
  write(`Session ${mine.number}: connecting`)
  const transport = createGeminiLiveTransport({
    credentials,
    lang: value('lang'),
    instructions: INSTRUCTIONS,
    functions: [
      { name: 'get_time', description: 'The current date and time where the person is.' },
    ],
    turnDetection: {
      startSensitivity: sensitivity('start-sensitivity'),
      endSensitivity: sensitivity('end-sensitivity'),
      silenceMs: Number(value('pause')) || undefined,
    },
    createAudio: () => measure.wrapAudio(createGeminiLiveAudio({ getStream })),
  })
  const mineSession = (session = createVoiceSession({
    transport: measure.wrapTransport(transport),
    approvals: { read, echoGuardMs: Number(value('guard')) },
    ...(value('limits') === 'none' && { silenceTimeoutMs: 0, maxDurationMs: 0 }),
    onEvent: (event) => onEvent(event, mine, mineSession),
  }))
  mineSession.subscribe(draw)
  try {
    // In the tap's own task: iOS lets the sound begin only here.
    const started = mineSession.start()
    draw()
    void stayAwake()
    await started
  } catch (error) {
    // `ended` has told of it already.
    if (mine.measure.endedAt === null) failed('Not started', error)
  }
  draw()
}

function onEvent(event, mine, from) {
  const { measure } = mine
  if (event.type === 'started') {
    measure.start()
    write('Connected: speak', { kind: 'good' })
  }
  if (event.type === 'function-call') {
    write(`The agent called ${event.name}`)
    from.sendFunctionResult(
      event.id,
      event.name === 'get_time'
        ? {
            time: new Date().toLocaleString(value('lang'), {
              dateStyle: 'full',
              timeStyle: 'short',
            }),
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          }
        : { error: 'No such function' },
    )
  }
  if (event.type === 'approval') {
    write(`Yes / no question: ${event.decision} (${event.reason})`)
    mine.questions = [...(mine.questions ?? []), `${event.decision} (${event.reason})`]
  }
  if (event.type === 'error') failed('Error', event.error)
  if (event.type === 'closing') write(`Closing by itself: ${event.reason}`)
  if (event.type === 'ended') {
    mine.device = active
    mine.output = outputText()
    mine.ended = event.reason
    measure.end()
    if (event.error !== undefined) {
      measure.errors++
      failed('The session ended', event.error)
    } else write(`Session ${mine.number} is over: ${event.reason}`)
    resetLevel()
    void wakeLock?.release().catch(() => {})
    wakeLock = undefined
    draw()
  }
}

const outputText = () =>
  `${canChooseOutput ? chosen('output') : 'chosen by the system'}, latency ${
    output?.outputLatency ? `${Math.round(output.outputLatency * 1000)} ms` : 'not told'
  }`

async function stayAwake() {
  if (!$('awake').checked) return
  try {
    wakeLock = await navigator.wakeLock?.request('screen')
    if (!running()) void wakeLock?.release()
  } catch {
    write('The screen may switch off: this browser refused to keep it on')
  }
}
document.addEventListener('visibilitychange', () => {
  if (!running()) return
  write(`The page is ${document.visibilityState}`)
  if (document.visibilityState === 'visible') void stayAwake()
})

const running = () => !!session && session.getSnapshot().microphone !== 'off'

// ── the microphone alone ──

async function check() {
  if (checking) return stopCheck()
  resetLevel()
  // The library's own capture, so what moves the meter is what Google would hear.
  const meter = new Measure({ log: write, onChange: () => {}, onLevel: showLevel })
  const audio = (checking = meter.wrapAudio(createGeminiLiveAudio({ getStream })))
  draw()
  try {
    await audio.open({
      onAudio: () => {},
      onLost: (error) => {
        failed('Microphone', error)
        stopCheck()
      },
    })
  } catch (error) {
    failed('Microphone', error)
    if (checking === audio) stopCheck()
  }
}
function stopCheck() {
  if (!checking) return
  checking.close()
  checking = undefined
  resetLevel()
  draw()
}

// ── the report ──

const ms = (n) => (n === null ? '-' : `${n} ms`)
const length = (n) => `${Math.floor(n / 60_000)} min ${Math.floor((n % 60_000) / 1000)} s`
const tests = (list) =>
  list.length ? list.map((t) => `${t.result} at ${t.seconds} s`).join(', ') : '-'
const rows = (s) => [
  ['Session length', length(s.lengthMs)],
  ['Answers', s.turns],
  ['First sound, median / max', `${ms(s.latencyMedian)} / ${ms(s.latencyMax)} (${s.measured})`],
  ['Times you cut in', s.bargeIns],
  ['Played on after you began, median / max', `${ms(s.playedOnMedian)} / ${ms(s.playedOnMax)}`],
  ['Suspected self-interruptions', s.selfInterruptions],
  ['Heard its own words', s.ownWordsHeard],
  ['Sounds without words', s.wordless],
  ['Silent tests', tests(s.silentTests)],
  [
    'Microphone while the agent talks / quiet room',
    `${s.micAgentSpeaksDb ?? '-'} dB / ${s.micRoomDb ?? '-'} dB`,
  ],
  ['Reconnects', s.reconnects],
  ['Errors', s.errors],
]

function report() {
  const withWords = $('with-words').checked
  const lines = [
    'Voice microphone check',
    `Browser: ${navigator.userAgent}`,
    `Model: ${GEMINI_LIVE_MODEL}`,
  ]
  for (const r of runs) {
    const device = r.device ?? active
    lines.push(
      '',
      `Session ${r.number}, ${r.at.toISOString()}, ended: ${r.ended ?? 'still running'}`,
      `Microphone: ${device ? `${device.label}, ${device.rate} Hz` : '-'}`,
      ...(device ? [gotText(device)] : []),
      `Output: ${r.output ?? outputText()}`,
      `Settings: ${Object.entries(r.settings)
        .map(([name, v]) => `${name}: ${v}`)
        .join('; ')}`,
      ...rows(r.measure.summary()).map(([name, v]) => `${name}: ${v}`),
      `Yes / no questions: ${r.questions?.join(', ') ?? '-'}`,
    )
  }
  lines.push('', withWords ? 'Log:' : 'Log (what was said is left out):')
  for (const e of entries) if (withWords || !e.secret) lines.push(`${e.time}  ${e.message}`)
  return secrets.redact(lines.join('\n'))
}
$('copy').onclick = async () => {
  const text = report()
  $('report').value = text
  try {
    await navigator.clipboard.writeText(text)
    $('copied').textContent = 'Copied.'
  } catch {
    $('report').hidden = false
    $('report').select()
    $('copied').textContent = 'The browser refused: copy it from the box.'
  }
}

// ── drawing ──

function draw() {
  const snapshot = session?.getSnapshot()
  const on = running()
  const open = snapshot?.microphone === 'on'
  const { status, reconnecting, hearing, microphone } = snapshot ?? {}
  $('status').textContent = checking
    ? 'Checking the microphone. Nothing is sent.'
    : !on
      ? 'Off'
      : microphone === 'opening'
        ? 'Connecting...'
        : reconnecting
          ? 'Connecting again...'
          : hearing
            ? 'Hears you'
            : { listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking' }[status]
  $('status').dataset.on = String(on)
  $('start').disabled = on
  $('stop').disabled = !on
  $('check').disabled = on
  $('check').textContent = checking ? 'Stop the check' : 'Check microphone only'
  $('silent').disabled = !open || !!run.measure.silent
  $('ask').disabled = !open || !!snapshot.approval || !!run.measure.silent
  for (const id of [...SETTINGS, 'awake']) $(id).disabled = on || !!checking
  if (!run) return
  $('summary').replaceChildren(
    ...rows(run.measure.summary()).flatMap(([name, v]) => {
      const dt = document.createElement('dt')
      const dd = document.createElement('dd')
      dt.textContent = name
      dd.textContent = v
      return [dt, dd]
    }),
  )
  $('summary-title').textContent = `Summary of session ${run.number}`
}
setInterval(() => running() && draw(), 1000)

$('start').onclick = start
$('stop').onclick = () => session?.stop()
$('check').onclick = check
$('silent').onclick = () => run.measure.startSilentTest(TEXTS[value('lang')].story)
$('ask').onclick = () =>
  session.requestApproval({ id: crypto.randomUUID(), question: TEXTS[value('lang')].question })

if (navigator.language.startsWith('ru')) $('lang').value = 'ru-RU'
if (!navigator.mediaDevices?.getUserMedia) {
  $('insecure').hidden = false
  $('start').disabled = $('check').disabled = true
} else {
  void listDevices()
  draw()
}
