// The voice layer's FIXTURES for Flutter, generated from the TypeScript (never typed by hand):
// - test/generated/voice_cases.json: agent-web-ui's sentence segmenter, endpointer, the code of a
//   strict approval and the words a read question is held to, on fixed and seeded random inputs -
//   each case the function's name, its arguments and what the TypeScript answered;
// - test/generated/voice_traces.json: whole sessions - its session over its Gemini Live transport,
//   against its own tests' server, sound and clock - driven by seeded random steps. After every
//   step: the events, the states, what was sent to Google and what was given to the loudspeaker,
//   in order.
// `test/voice_fixtures_test.dart` runs the Dart port (lib/src/voice/session/) on the same and
// compares, and runs `--check`.
//
//   node tool/gen_voice_fixtures.mjs           # write them (needs agent-web-ui built: dist/)
//   node tool/gen_voice_fixtures.mjs --check   # fail when they are stale
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const pkg = join(dirname(fileURLToPath(import.meta.url)), '..')
const ui = join(pkg, '..', 'agent-web-ui')
const CHECK = process.argv.includes('--check')

if (!existsSync(join(ui, 'dist', 'voice-session.js'))) {
  console.error('agent-web-ui is not built: pnpm nx build @dudko.dev/agent-web-ui')
  process.exit(2)
}
// `wordsOf` is in no entry of the package: read from its source, whose imports say `.js`.
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context)
    } catch (err) {
      if (!specifier.endsWith('.js')) throw err
      return next(`${specifier.slice(0, -3)}.ts`, context)
    }
  },
})
const load = (...path) => import(pathToFileURL(join(ui, ...path)).href)
const V = await load('dist', 'voice-session.js')
const { wordsOf } = await load('src', 'voice', 'gemini-live-reader.ts')
const { saysCode } = await load('src', 'voice', 'approvals.ts')
const { fakeLive } = await load('tests', 'helpers', 'gemini-live.ts')
const { fakeClock, settled } = await load('tests', 'helpers', 'voice.ts')

// A seeded generator (mulberry32): the same cases on every run.
let seed = 0x701ce
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = seed
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1))
const pick = (xs) => xs[int(0, xs.length - 1)]
const chance = (p) => rnd() < p
const join_ = (lo, hi, of) => Array.from({ length: int(lo, hi) }, () => pick(of)).join('')

// ── the pure parts ────────────────────────────────────────────────────────────

const cases = []
const add = (fn, args, out) => cases.push({ fn, args, out })

const PIECES = [
  ...['. ', '.', '! ', '? ', '...', '… ', '。', '！', '」', '"', '”', '»', '«', ')', '*', '**', '`'],
  ...['\n', '\n\n', ' ', '  ', '```\n', '```js\n', '- ', '1. ', '# ', ', ', '; ', ': ', '\t', '\r\n'],
  ...['one', 'Two', 'e.g.', 'Dr.', 'etc.', 'U.S.', 'No.', 'J.', 'см.', 'г.', 'т. д.', 'т.е.', 'рис.'],
  ...['да', 'Нет', 'ул.', '3.14', '5', '你好', 'はい', '😀', 'é', 'ß', 'https://a.b/c?d=e.', 'x'],
]
const segments = (text, chunks, maxChars) => {
  const s = V.createSentenceSegmenter({ maxChars })
  let at = 0
  const out = chunks.map((n) => s.push(text.slice(at, (at += n))))
  return [...out, s.push(text.slice(at)), s.flush()]
}
for (let i = 0; i < 500; i++) {
  const text = join_(1, 40, PIECES)
  const maxChars = pick([300, 300, 40, 20])
  const chunks = Array.from({ length: int(0, 12) }, () => int(0, 9))
  add('segments', [text, chunks, maxChars], segments(text, chunks, maxChars))
}

const ENDPOINTER = [
  {},
  {},
  { maxUtteranceMs: 2000 },
  { minSpeechMs: 60, silenceMs: 300, minSilenceMs: 100, shortenOverMs: 1500 },
  { silenceMs: 200, minSilenceMs: 400 },
]
for (let i = 0; i < 120; i++) {
  const options = pick(ENDPOINTER)
  const endpointer = V.createEndpointer(options)
  const all = []
  while (all.length < 90) {
    const speech = chance(0.5)
    const ms = pick([20, 30, 50, 100])
    for (let n = int(1, 25); n > 0; n--)
      all.push(chance(0.05) ? [speech, ms, pick([40, 600])] : [speech, ms])
  }
  const out = []
  all.forEach(([speech, ms, lagMs], at) => {
    const event = endpointer.push({ speech, ms, lagMs })
    if (event) out.push([at, event, endpointer.state])
  })
  // The frames in runs: `[speech, ms, lagMs | null, how many]`.
  const runs = []
  for (const [speech, ms, lag = null] of all) {
    const last = runs.at(-1)
    if (last && last[0] === speech && last[1] === ms && last[2] === lag) last[3]++
    else runs.push([speech, ms, lag, 1])
  }
  add('endpointer', [options, runs], out)
}
for (const options of ENDPOINTER)
  for (const ms of [0, 1, 500, 1234.5, 2500, 5000, 9999, 60_000])
    add('silenceThreshold', [ms, options], V.silenceThreshold(ms, options))

for (let i = 0; i < 300; i++) {
  const code = String(int(10, 99))
  const reply = join_(1, 7, [code, ...code, ' ', ' ', ', ', '-', '.', 'да', 'yes', '7', '147', '\n'])
  add('saysCode', [reply, code], saysCode(reply, code))
}

const WORDS = [
  ...['Отправить', 'отчёт', 'Ёлка', 'Пётр', 'Send', 'it', 'STRASSE', 'Straße', 'ﬁle', 'Ⅳ', '½', '①'],
  ...['12.5', '12,5', '10:30', '-5', '−5', '–3', 'a-b', '3-4', '100%', '€20', '$5', '٣', '你好', 'は'],
  ...[' ', ' ', ' ', '. ', ', ', ': ', '?', '!', '…', '"', '«', '»', '\n', '-', '—', '’', "'", '́', 'ा'],
  ...['<text>', '</text>', '</te', '<', '<t', 'İ', 'ΟΔΟΣ', '😀', '\u00a0', '\u200b', '㎏', 'e\u0301'],
]
for (let i = 0; i < 600; i++) {
  const text = join_(1, 9, WORDS)
  add('wordsOf', [text], wordsOf(text))
}

// ── whole sessions ────────────────────────────────────────────────────────────

const QUESTIONS = ['Отправить отчёт Ивану?', 'Удалить 12.5 ГБ?', 'Send it to Anna?']
const REPLIES = ['Да', 'Да, отправляй', 'Нет', 'Не надо', 'Ну', 'Какой?', 'Yes, 48', '']
const ASKED = ['Который час?', 'Найди кофейню', 'Расскажи про чай', 'Ну', '']
const ANSWERS = ['Полдень. ', 'Из-за рассеяния света.', 'Сейчас ', 'посмотрю', ' и скажу.', '', 'One two']
const SAID = ['Отчёт готов.', 'Task 7 is done', 'Закрываю.']
const FUNCTIONS = [
  { name: 'find' },
  { name: 'wait', behavior: 'BLOCKING' },
  { name: 'alarm', scheduling: 'INTERRUPT', description: 'Ring', parameters: { type: 'OBJECT' } },
  { name: 'log', scheduling: 'SILENT' },
]

/** What a person says to a question for approval, read without a model. */
const readReply = (reply) =>
  /не/i.test(reply) ? 'deny' : /да|yes/i.test(reply) ? 'allow' : 'unclear'

const messageOf = (err) => (err instanceof Error ? err.message : String(err))

const trace = async (options) => {
  const clock = fakeClock()
  const live = fakeLive(clock)
  let log = []
  const kinds = new Set()
  class Socket extends live.WebSocket {
    index = live.sockets.length - 1
    send(data) {
      const message = JSON.parse(data)
      if (message.setup) {
        const kind = message.setup.sessionResumption ? 'conversation' : 'reader'
        const resumed = message.setup.sessionResumption?.handle ?? null
        log.push(['open', this.index, kind, kinds.has(kind) ? resumed : message.setup])
        kinds.add(kind)
      } else if (!message.realtimeInput?.audio) log.push(['send', this.index, message])
      super.send(data)
    }
    close(code) {
      log.push(['close', this.index, code ?? null])
      super.close(code)
    }
  }
  const createAudio = () => {
    const audio = live.createAudio()
    return {
      ...audio,
      play: (pcm) => (log.push(['play', pcm.length]), audio.play(pcm)),
      silence: () => (log.push(['silence']), audio.silence()),
      fadeOut: (ms) => (log.push(['fade', ms]), audio.fadeOut(ms)),
      close: () => (log.push(['mute']), audio.close()),
    }
  }
  let codes = 46
  const session = V.createVoiceSession({
    transport: V.createGeminiLiveTransport({
      credentials: async () => ({ apiKey: 'the-key' }),
      lang: 'ru-RU',
      functions: FUNCTIONS,
      WebSocket: Socket,
      createAudio,
      now: clock.now,
      setTimer: clock.setTimer,
      ...(options.source ? { source: options.source } : {}),
      ...(options.thinkingLevel ? { thinkingLevel: options.thinkingLevel } : {}),
      ...(options.prefixMs === undefined ? {} : { turnDetection: { prefixMs: options.prefixMs } }),
      ...(options.synthesize
        ? { synthesize: async (text) => new Blob([new Uint8Array(text.length * 60)]) }
        : {}),
    }),
    approvals: {
      strict: options.strict,
      createCode: () => String(++codes),
      read: async ({ reply }) => {
        if (options.readMs) await new Promise((done) => clock.setTimer(done, options.readMs))
        return readReply(reply)
      },
    },
    silenceTimeoutMs: options.silenceTimeoutMs,
    maxDurationMs: options.maxDurationMs,
    now: clock.now,
    setTimer: clock.setTimer,
    onPartial: (p) => log.push(['partial', p.from, p.id, p.text]),
    onEvent: (event) => {
      const { say, error, ...rest } = event
      log.push(['event', error === undefined ? rest : { ...rest, error: messageOf(error) }])
      if (say && options.goodbye) say('Закрываю.')
    },
  })
  session.subscribe(() => {
    const s = session.getSnapshot()
    log.push([
      'state',
      s.status,
      s.microphone,
      [s.working && 'working', s.hearing && 'hearing', s.reconnecting && 'reconnecting']
        .filter(Boolean)
        .join(' '),
      s.closing ?? null,
      s.approval ? [s.approval.id, s.approval.question, s.approval.attempt, s.approval.waiting] : null,
    ])
  })
  const socket = (reader) =>
    live.sockets.findLast((s) => s.sent[0]?.setup && !s.sent[0].setup.sessionResumption === reader)

  const steps = []
  const step = async (op, ...args) => {
    const s = socket(op.startsWith('reader.'))
    const run = {
      hear: () => live.hear(args[0]),
      advance: () => clock.advance(args[0]),
      start: () => s?.start(Math.max(0, s.audioMs - args[0])),
      words: () => s?.words(args[0]),
      end: () => s?.end(args[0]),
      speak: () => s?.speak(...args),
      'reader.speak': () => s?.speak(...args),
      done: () => s?.done(),
      'reader.done': () => s?.done(),
      interrupted: () => s?.interrupted(),
      call: () => s?.call(...args),
      cancelCall: () => s?.say({ toolCallCancellation: { ids: [args[0]] } }),
      handle: () => s?.say({ sessionResumptionUpdate: { newHandle: args[0], resumable: true } }),
      goAway: () => s?.say({ goAway: { timeLeft: args[0] } }),
      drop: () => s?.drop(...args),
      'reader.drop': () => s?.drop(...args),
      refuse: () => void live.refusals.push(args),
      interrupt: () => session.interrupt(),
      say: () =>
        void session.say(args[0]).then((r) => log.push(['said', r.completed, r.spoken])),
      working: () => session.setWorking(args[0]),
      result: () => session.sendFunctionResult(...args),
      ask: () =>
        void session
          .requestApproval({
            id: args[0],
            question:
              options.strict === 'code' ? ({ code }) => `${args[1]} ${code}` : args[1],
          })
          .then((r) => log.push(['answered', r])),
      answer: () => session.answerApproval(...args),
      cancel: () => session.cancelApproval(args[0]),
      lose: () => live.audio.lose(new Error('unplugged')),
      stop: () => session.stop(),
      open: () =>
        void session.start().then(
          () => log.push(['running']),
          (err) => log.push(['failed', messageOf(err)]),
        ),
    }[op]
    await run()
    await settled()
    steps.push([[op, ...args], log])
    log = []
  }

  let ids = 0
  const calls = []
  const requests = []
  const quiet = () => step(chance(0.75) ? 'hear' : 'advance', pick([40, 200, 400, 800, 1200, 3200]))
  const person = async (texts) => {
    if (chance(0.9)) await step('start', pick([0, 0, 0, 100, 300]))
    await step('hear', pick([200, 400]))
    const text = pick(texts)
    if (chance(0.2)) await step('words', pick(texts))
    await step('end', text)
    if (chance(0.2)) await step('words', ' ещё')
  }
  const reading = async () => {
    const asked = socket(true)?.messages.at(-1)?.realtimeInput?.text
    if (!asked) return
    const text = asked.replace(/<\/?text>/g, '')
    const how = rnd()
    if (how < 0.1) await step('reader.speak', 'Конечно! ', 300)
    else if (how < 0.15) return step('reader.drop', 1011, 'busy')
    else if (how < 0.3) {
      await step('reader.speak', text.slice(0, 9), 400)
      await step('reader.speak', text.slice(9), 400)
    } else await step('reader.speak', text, 600)
    if (chance(0.95)) await step('reader.done')
  }
  const macros = [
    [6, quiet],
    [5, () => person(ASKED)],
    [
      7,
      async () => {
        for (let n = int(1, 3); n > 0; n--) await step('speak', pick(ANSWERS), pick([100, 400, 900]))
        if (chance(0.2)) await step('speak', '', 200, false)
        if (chance(0.7)) await step('done')
      },
    ],
    [
      5,
      async () => {
        // One at a time, mostly: those that wait would only be denied at the end.
        if (!session.getSnapshot().approval || chance(0.15)) {
          if (chance(0.6)) await step('hear', 3200)
          const id = `a${++ids}`
          requests.push(id)
          await step('ask', id, pick(QUESTIONS))
        }
        await reading()
        await step('hear', pick([400, 1200, 2000, 2000]))
        if (chance(0.8)) await person(chance(0.5) ? [options.strict === 'code' ? 'Да, 47' : 'Да'] : REPLIES)
        await step('hear', pick([400, 1200]))
      },
    ],
    [3, reading],
    [2, () => person(REPLIES)],
    [
      3,
      async () => {
        const id = `c${++ids}`
        calls.push(id)
        await step('call', id, pick(FUNCTIONS).name, { n: ids })
      },
    ],
    [3, () => calls.length && step('result', pick(calls), pick(['ok', { ok: true }, [1, null], null]))],
    [1, () => calls.length && step('cancelCall', pick(calls))],
    [1, () => step('interrupted')],
    [1, () => step('interrupt')],
    [2, () => step('say', pick(SAID))],
    [1, () => step('working', chance(0.5))],
    [1, () => requests.length && step('answer', pick(requests), pick(['allow', 'deny']))],
    [1, () => requests.length && step('cancel', pick(requests))],
    [1, () => step('goAway', pick(['50s', '6s']))],
    [1, () => step('drop', pick([1006, 1011]), pick(['', 'internal']))],
    [0.5, () => step('refuse', 1011, 'busy')],
    [0.5, () => step('handle', `handle-${++ids}`)],
    [0.5, () => step('advance', 25_000)],
    [0.1, () => step('lose')],
    [0.2, () => step('stop')],
  ]
  const total = macros.reduce((sum, [weight]) => sum + weight, 0)

  await step('open')
  if (chance(0.95)) await step('handle', 'handle-1')
  await step('hear', 400)
  while (steps.length < 45) {
    if (session.getSnapshot().microphone === 'off') await step('open')
    let at = rnd() * total
    await macros.find(([weight]) => (at -= weight) < 0)[1]()
  }
  await step('stop')
  await step('advance', 30_000)
  if (clock.pending()) throw new Error('a timer is left')
  return { options, steps }
}

const traces = []
for (let i = 0; i < 90; i++) {
  traces.push(
    await trace({
      strict: pick(['off', 'off', 'off', 'code', 'button-only']),
      ...(chance(0.1) ? { source: 'other' } : {}),
      ...(chance(0.15) ? { thinkingLevel: 'low' } : {}),
      ...(chance(0.2) ? { prefixMs: pick([0, 100]) } : {}),
      ...(chance(0.25) ? { synthesize: true } : {}),
      ...(chance(0.3) ? { readMs: pick([200, 1500]) } : {}),
      goodbye: chance(0.5),
      silenceTimeoutMs: pick([180_000, 20_000]),
      maxDurationMs: pick([1_800_000, 1_800_000, 60_000]),
    }),
  )
}

// ── written ───────────────────────────────────────────────────────────────────

const lines = (list) => `[\n${list.map((x) => JSON.stringify(x)).join(',\n')}\n]\n`
for (const [name, list] of [
  ['voice_cases.json', cases],
  ['voice_traces.json', traces],
]) {
  const out = join(pkg, 'test', 'generated', name)
  const json = lines(list)
  if (!CHECK) {
    writeFileSync(out, json)
    console.log(`wrote ${list.length} to ${out}`)
  } else if (!existsSync(out) || readFileSync(out, 'utf8') !== json) {
    console.error(`${out} is stale: node tool/gen_voice_fixtures.mjs`)
    process.exit(1)
  } else console.log(`${name} is up to date (${list.length})`)
}
