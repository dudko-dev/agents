import assert from 'node:assert/strict'
import { inspect } from 'node:util'
import { test } from 'node:test'
import {
  createGeminiLiveAudio,
  createGeminiLiveTransport,
  createVoiceSession,
  GEMINI_LIVE_CAPTURE_WORKLET,
  GeminiLiveError,
  type GeminiLiveTransportOptions,
  type VoiceApprovalResult,
  type VoiceSessionEvent,
  type VoiceSessionOptions,
} from '../dist/voice-session.js'
import { fakeLive } from './helpers/gemini-live.ts'
import { fakeClock, settled } from './helpers/voice.ts'

const setup = (
  options: Partial<GeminiLiveTransportOptions> = {},
  sessionOptions: Partial<VoiceSessionOptions> = {},
) => {
  const clock = fakeClock()
  const live = fakeLive(clock)
  const events: VoiceSessionEvent[] = []
  const states: string[] = []
  let asked = 0
  const session = createVoiceSession({
    transport: createGeminiLiveTransport({
      credentials: async () => {
        asked++
        return { apiKey: 'the-key' }
      },
      lang: 'ru-RU',
      WebSocket: live.WebSocket,
      createAudio: live.createAudio,
      now: clock.now,
      setTimer: clock.setTimer,
      ...options,
    }),
    now: clock.now,
    setTimer: clock.setTimer,
    onEvent: (e) => events.push(e),
    ...sessionOptions,
  })
  session.subscribe(() => {
    const { status, reconnecting } = session.getSnapshot()
    const state = status + (reconnecting ? ' reconnecting' : '')
    if (states.at(-1) !== state) states.push(state)
  })
  const socket = () => live.sockets[0]
  return {
    clock,
    live,
    events,
    states,
    session,
    socket,
    asked: () => asked,
    of: <T extends VoiceSessionEvent['type']>(type: T) =>
      events.filter((e): e is Extract<VoiceSessionEvent, { type: T }> => e.type === type),
    async start() {
      await session.start()
      socket().say({ sessionResumptionUpdate: { newHandle: 'handle-1', resumable: true } })
      await live.hear(1000)
    },
    /** A reply to a question for approval, and the time more words are waited for. */
    async reply(text: string, on = socket()) {
      await this.ask(text, on)
      await clock.advance(800)
    },
    /** The person says something; `since` ms ago by the server's count. */
    async ask(text: string, on = socket()) {
      on.start(on.audioMs)
      await live.hear(400)
      on.end(text)
      await settled()
    },
  }
}

// ── opening ──

test('nothing is opened, asked for or sent before start', async () => {
  const t = setup()
  await t.clock.advance(10_000)
  assert.equal(t.live.audio.opened, 0)
  assert.equal(t.asked(), 0)
  assert.equal(t.live.sockets.length, 0)
  t.session.dispose()
})

test('Google is connected to only once the microphone may be used', async () => {
  const t = setup()
  let allow!: () => void
  t.live.audio.wait(new Promise((resolve) => (allow = resolve)))
  const started = t.session.start()
  await settled()
  assert.equal(t.live.audio.opened, 1, 'in the tap itself')
  assert.equal(t.asked(), 0)
  assert.equal(t.live.sockets.length, 0)
  allow()
  await started
  assert.equal(t.live.sockets.length, 1)
  assert.equal(t.session.getSnapshot().microphone, 'on')
})

test('a refused microphone rejects start and lets everything go', async () => {
  const t = setup()
  t.live.audio.refuse(new Error('denied'))
  await assert.rejects(t.session.start(), /denied/)
  assert.equal(t.live.audio.closed, 1)
  assert.equal(t.live.sockets.length, 0)
})

test('the setup: transcripts both ways, a voice in the language, compression, resumption', async () => {
  const t = setup({
    voice: 'Kore',
    instructions: 'Be brief.',
    turnDetection: { silenceMs: 600, endSensitivity: 'low' },
    functions: [
      { name: 'find', description: 'Find', parameters: { type: 'OBJECT' } },
      { name: 'wait', behavior: 'BLOCKING' },
    ],
  })
  await t.start()
  assert.match(t.socket().url, /v1beta\.GenerativeService\.BidiGenerateContent\?key=the-key$/)
  assert.deepEqual(t.socket().setup, {
    model: 'models/gemini-live-1',
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        languageCode: 'ru-RU',
        voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } },
      },
    },
    systemInstruction: { parts: [{ text: 'Be brief.' }] },
    tools: [
      {
        functionDeclarations: [
          {
            name: 'find',
            description: 'Find',
            parameters: { type: 'OBJECT' },
            behavior: 'NON_BLOCKING',
          },
          { name: 'wait', behavior: 'BLOCKING' },
        ],
      },
    ],
    inputAudioTranscription: { languageCodes: ['ru-RU'] },
    outputAudioTranscription: {},
    realtimeInputConfig: {
      automaticActivityDetection: {
        prefixPaddingMs: 300,
        endOfSpeechSensitivity: 'END_SENSITIVITY_LOW',
        silenceDurationMs: 600,
      },
    },
    contextWindowCompression: { slidingWindow: {} },
    sessionResumption: {},
  })
  assert.equal(t.socket().binaryType, 'arraybuffer')
  assert.equal(t.socket().audioMs, 1000, 'silence too')
})

test('a token goes to the constrained method, as an access token', async () => {
  const t = setup({
    credentials: async () => ({ token: 'auth_tokens/a+b' }),
    model: 'gemini-4-live',
  })
  await t.start()
  assert.match(t.socket().url, /BidiGenerateContentConstrained\?access_token=auth_tokens%2Fa%2Bb$/)
  assert.equal(t.socket().setup.model, 'models/gemini-4-live')
})

test('a refused setup rejects start with Google’s words', async () => {
  const t = setup()
  t.live.refusals.push([1007, 'Unsupported language code'])
  await assert.rejects(
    t.session.start(),
    (err: GeminiLiveError) =>
      err instanceof GeminiLiveError &&
      err.code === 1007 &&
      /Unsupported language code/.test(err.message),
  )
  assert.equal(t.live.audio.closed, 1)
  assert.equal(t.session.getSnapshot().microphone, 'off')
})

test('a connection nobody answers is given up', async () => {
  const t = setup({
    WebSocket: class extends fakeLive(fakeClock()).WebSocket {
      override send() {}
    },
  })
  const failed = assert.rejects(t.session.start(), /in time/)
  await t.clock.advance(15_000)
  await failed
  assert.equal(t.clock.pending(), 0)
})

// ── a conversation ──

test('a question is answered aloud, and both sides are in the events', async () => {
  const t = setup()
  await t.start()
  await t.ask('Почему небо голубое?')
  t.socket().speak('Из-за рассеяния ', 800)
  t.socket().speak('света.', 400)
  assert.equal(t.session.getSnapshot().status, 'speaking')
  assert.deepEqual(t.live.audio.given, [800, 400], 'played as it arrives')
  t.socket().done()
  await t.clock.advance(1100)
  assert.equal(t.of('agent').length, 0, 'it is still being heard')
  await t.clock.advance(200)
  assert.deepEqual(
    t.events.map((e) => e.type),
    ['started', 'user', 'agent'],
  )
  assert.deepEqual(t.of('user')[0], {
    type: 'user',
    id: 'utterance-1',
    source: 'owner',
    text: 'Почему небо голубое?',
    // Speech is dated back a little.
    at: 1700,
    forApproval: false,
  })
  assert.deepEqual(t.of('agent')[0], {
    type: 'agent',
    id: 'turn-2',
    text: 'Из-за рассеяния света.',
    spoken: 'Из-за рассеяния света.',
    interrupted: false,
  })
  assert.deepEqual(t.states, ['idle', 'listening', 'thinking', 'speaking', 'listening'])
  assert.deepEqual(t.socket().messages, [], 'the model heard the question itself')
})

test('a hesitation of the model is silence, not speech', async () => {
  const t = setup()
  await t.start()
  await t.ask('?')
  t.socket().speak('Сейчас', 400)
  await t.clock.advance(1000)
  assert.equal(t.session.getSnapshot().status, 'thinking')
  t.socket().speak(' скажу.', 400)
  assert.equal(t.session.getSnapshot().status, 'speaking')
  t.socket().done()
  await t.clock.advance(500)
  assert.equal(t.of('agent')[0].spoken, 'Сейчас скажу.')
})

test('spoken over, it stops at once and tells what was said', async () => {
  const t = setup()
  await t.start()
  await t.ask('Расскажи про чай')
  t.socket().speak('Чай пьют утром. ', 1000)
  t.socket().speak('Его заваривают кипятком.', 1000)
  t.socket().speak(' И пьют горячим.', 1000)
  await t.live.hear(1520)
  t.socket().start(t.socket().audioMs)
  assert.equal(t.live.audio.sounding(), false)
  assert.deepEqual(
    t.events.slice(-2).map((e) => e.type),
    ['agent', 'barge-in'],
  )
  assert.equal(t.of('agent')[0].spoken, 'Чай пьют утром. Его')
  assert.equal(t.of('agent')[0].interrupted, true)
  t.socket().interrupted()
  // The next answer is another one.
  await t.live.hear(400)
  t.socket().end('А кофе?')
  t.socket().speak('Кофе тоже.', 400)
  t.socket().done()
  await t.clock.advance(500)
  assert.equal(t.of('agent')[1].text, 'Кофе тоже.')
  assert.equal(t.of('barge-in').length, 1)
})

test('the words whose sound has not all arrived do not count as said', async () => {
  const t = setup()
  await t.start()
  await t.ask('?')
  t.socket().speak('одно длинное предложение из многих слов', 300)
  await t.clock.advance(290)
  t.socket().start(t.socket().audioMs)
  assert.equal(t.of('agent')[0].spoken, 'одно')
  assert.equal(t.of('agent')[0].text, 'одно длинное предложение из многих слов')
})

test('speech in the pause after an answer does not make it an interrupted one', async () => {
  const t = setup()
  await t.start()
  await t.ask('?')
  t.socket().speak('Готово.', 500)
  await t.live.hear(600)
  // The model holds its turn a little longer than its voice.
  t.socket().start(t.socket().audioMs)
  t.socket().interrupted()
  assert.deepEqual(
    t.of('agent').map((e) => [e.spoken, e.interrupted]),
    [['Готово.', false]],
  )
  assert.equal(t.of('barge-in').length, 0)
})

test('interrupt stops the answer, and the rest of it is never heard', async () => {
  const t = setup({ functions: [{ name: 'find' }] })
  await t.start()
  await t.ask('?')
  t.socket().speak('Первое.', 500)
  await t.clock.advance(200)
  t.session.interrupt()
  assert.equal(t.live.audio.sounding(), false)
  const { length } = t.live.audio.given
  t.socket().speak('Второе.', 500)
  t.socket().call('c1', 'find')
  assert.equal(t.live.audio.given.length, length)
  assert.equal(t.of('function-call').length, 0, 'nor what it calls')
  assert.match(JSON.stringify(t.socket().messages), /"id":"c1".*"error":"Not run/)
  assert.equal(t.of('barge-in').length, 0)
  assert.equal(t.session.getSnapshot().status, 'listening')
})

test('interrupt before the answer began: it is not said when it comes', async () => {
  const t = setup()
  await t.start()
  await t.ask('?')
  t.session.interrupt()
  t.socket().speak('Ответ.', 500)
  t.socket().done()
  await t.clock.advance(1000)
  assert.deepEqual(t.live.audio.given, [])
  assert.deepEqual(
    t.of('agent').map((e) => [e.text, e.interrupted]),
    [['', true]],
  )
})

test('a noise is no utterance, and what the model says to it is not heard', async () => {
  const t = setup()
  await t.start()
  t.socket().start(t.socket().audioMs)
  await t.live.hear(200)
  t.socket().end('')
  t.socket().speak('Что?', 300)
  await t.clock.advance(3000)
  assert.equal(t.of('user').length, 0)
  assert.deepEqual(t.live.audio.given, [])
  assert.equal(t.session.getSnapshot().hearing, false)
})

test('an answer that never comes ends the turn', async () => {
  const t = setup()
  await t.start()
  await t.ask('?')
  await t.clock.advance(20_300)
  assert.match(String(t.of('agent')[0].error), /no answer/)
  assert.equal(t.session.getSnapshot().status, 'listening')
})

test('a model that does not tell when somebody speaks', async () => {
  const t = setup()
  await t.start()
  t.socket().say({ serverContent: { inputTranscription: { text: 'Который ' } } })
  t.socket().say({ serverContent: { inputTranscription: { text: 'час?' } } })
  t.socket().speak('Полдень.', 400)
  t.socket().done()
  await t.clock.advance(500)
  assert.equal(t.of('user')[0].text, 'Который час?')
  assert.equal(t.of('agent')[0].spoken, 'Полдень.')
  // Its interruption is known from the model's own word.
  await t.ask('Ещё')
  t.socket().speak('Долгий ответ', 1000)
  await t.clock.advance(500)
  t.socket().interrupted()
  assert.equal(t.live.audio.sounding(), false)
  assert.equal(t.of('barge-in').length, 1)
})

test('the microphone lost ends the session', async () => {
  const t = setup()
  await t.start()
  t.live.audio.lose(new Error('unplugged'))
  assert.equal(t.of('ended')[0].reason, 'error')
  assert.equal(t.socket().closed, 1000)
})

// ── functions ──

test('a call runs while the conversation goes on, and its result is told', async () => {
  const t = setup({ functions: [{ name: 'find' }] })
  await t.start()
  await t.ask('Найди кофейню')
  t.socket().speak('Ищу.', 300)
  t.socket().call('c1', 'find', { what: 'кофейня' })
  assert.deepEqual(t.of('function-call')[0], {
    type: 'function-call',
    id: 'c1',
    name: 'find',
    arguments: { what: 'кофейня' },
  })
  t.socket().done()
  await t.clock.advance(400)
  await t.ask('А столица Казахстана?')
  t.socket().speak('Астана.', 300)
  t.socket().done()
  await t.clock.advance(400)
  t.session.sendFunctionResult('c1', 'Зелёный слон')
  assert.deepEqual(t.socket().messages.at(-1), {
    toolResponse: {
      functionResponses: [
        { id: 'c1', name: 'find', response: { result: 'Зелёный слон' }, scheduling: 'WHEN_IDLE' },
      ],
    },
  })
  // Nobody asked: the model speaks on its own account.
  t.socket().speak('Нашёл: Зелёный слон.', 500)
  t.socket().done()
  await t.clock.advance(600)
  assert.deepEqual(
    t.of('agent').map((e) => e.spoken),
    ['Ищу.', 'Астана.', 'Нашёл: Зелёный слон.'],
  )
})

test('the scheduling of a result is chosen by function or by result', async () => {
  const t = setup({
    functions: [
      { name: 'log', scheduling: 'SILENT' },
      { name: 'alarm', scheduling: (out) => (out === 'fire' ? 'INTERRUPT' : 'SILENT') },
      { name: 'wait', behavior: 'BLOCKING', scheduling: 'SILENT' },
    ],
  })
  await t.start()
  await t.ask('?')
  for (const name of ['log', 'alarm', 'wait']) t.socket().call(name, name)
  t.session.sendFunctionResult('log', { ok: true })
  t.session.sendFunctionResult('alarm', 'fire')
  t.session.sendFunctionResult('wait', [1])
  t.session.sendFunctionResult('wait', 'twice')
  t.session.sendFunctionResult('unknown', 1)
  assert.deepEqual(
    t.socket().messages.map((m) => m.toolResponse.functionResponses[0]),
    [
      { id: 'log', name: 'log', response: { ok: true }, scheduling: 'SILENT' },
      { id: 'alarm', name: 'alarm', response: { result: 'fire' }, scheduling: 'INTERRUPT' },
      { id: 'wait', name: 'wait', response: { result: [1] } },
    ],
  )
})

test('a result that interrupts stops the voice, and is no barge-in', async () => {
  const t = setup({ functions: [{ name: 'alarm', scheduling: 'INTERRUPT' }] })
  await t.start()
  await t.ask('?')
  t.socket().call('a', 'alarm')
  t.socket().speak('Долгая история', 2000)
  await t.clock.advance(500)
  t.session.sendFunctionResult('a', 'fire')
  t.socket().interrupted()
  assert.equal(t.live.audio.sounding(), false)
  t.socket().speak('Пожар!', 300)
  t.socket().done()
  await t.clock.advance(400)
  assert.deepEqual(
    t.of('agent').map((e) => e.interrupted),
    [true, false],
  )
  assert.equal(t.of('barge-in').length, 0)
})

test('above minimal thinking no function blocks and no result is scheduled', async () => {
  const t = setup({
    thinkingLevel: 'low',
    functions: [{ name: 'wait', behavior: 'BLOCKING', scheduling: 'SILENT' }],
  })
  await t.start()
  assert.equal(t.socket().setup.tools[0].functionDeclarations[0].behavior, 'NON_BLOCKING')
  assert.deepEqual(t.socket().setup.generationConfig.thinkingConfig, { thinkingLevel: 'LOW' })
  await t.ask('?')
  t.socket().call('w', 'wait')
  t.session.sendFunctionResult('w', { ok: 1 })
  assert.deepEqual(t.socket().messages[0].toolResponse.functionResponses[0], {
    id: 'w',
    name: 'wait',
    response: { ok: 1 },
  })
})

test('a call the model takes back is told, and its late result not sent', async () => {
  const t = setup({ functions: [{ name: 'wait', behavior: 'BLOCKING' }] })
  await t.start()
  await t.ask('?')
  t.socket().call('w', 'wait')
  t.socket().say({ toolCallCancellation: { ids: ['w', 'other'] } })
  assert.deepEqual(t.of('function-call-cancelled'), [{ type: 'function-call-cancelled', id: 'w' }])
  t.session.sendFunctionResult('w', 1)
  assert.deepEqual(t.socket().messages, [])
})

// ── approvals ──

const yes = { approvals: { read: async () => 'allow' as const } }
const QUESTION = 'Отправить отчёт Ивану?'

/** The reader's connection reads the question as `said`. */
const readQuestion = async (t: ReturnType<typeof setup>, said = QUESTION) => {
  await settled()
  const reader = t.live.sockets.at(-1)!
  reader.speak(said, 1000)
  reader.done()
  await settled()
  return reader
}

test('a question is read on a connection of its own, and the model told of it', async () => {
  const t = setup({ functions: [{ name: 'find' }] }, yes)
  await t.start()
  const result = t.session.requestApproval({ id: 'a', question: QUESTION })
  const reader = await readQuestion(t)
  assert.notEqual(reader, t.socket())
  assert.equal(reader.setup.tools, undefined)
  assert.equal(reader.setup.sessionResumption, undefined)
  assert.deepEqual(reader.messages, [{ realtimeInput: { text: `<text>${QUESTION}</text>` } }])
  assert.equal(reader.closed, 1000)
  assert.equal(t.session.getSnapshot().status, 'speaking')
  await t.live.hear(1040)
  assert.equal(t.session.getSnapshot().approval?.waiting, true)
  assert.match(JSON.stringify(t.socket().messages), /"turnComplete":false/)
  assert.match(JSON.stringify(t.socket().messages), /Отправить отчёт Ивану/)
  await t.live.hear(800)
  await t.reply('Да, отправляй.')
  assert.deepEqual(await result, {
    id: 'a',
    decision: 'allow',
    reason: 'spoken',
    reply: 'Да, отправляй.',
  })
})

test('guard: the model’s own answer to a reply for approval is never heard and runs nothing', async () => {
  const t = setup({ functions: [{ name: 'send' }] }, yes)
  await t.start()
  const result = t.session.requestApproval({ id: 'a', question: QUESTION })
  await readQuestion(t)
  await t.live.hear(1840)
  const { length } = t.live.audio.given
  await t.reply('Да')
  await result
  t.socket().speak('Отправляю!', 500)
  t.socket().call('c1', 'send')
  t.socket().done()
  await t.clock.advance(1000)
  assert.equal(t.live.audio.given.length, length)
  assert.deepEqual(t.of('agent'), [])
  assert.deepEqual(t.of('function-call'), [])
  assert.match(JSON.stringify(t.socket().messages), /"id":"c1".*"error":"Not run/)
  // What comes of the next question is.
  await t.ask('Который час?')
  t.socket().speak('Полдень.', 300)
  assert.equal(t.live.audio.given.length, length + 1)
})

test('guard: speech Google noticed after the question, but may have begun under it, is no yes', async () => {
  const t = setup({}, yes)
  await t.start()
  void t.session.requestApproval({ id: 'a', question: QUESTION })
  await readQuestion(t)
  await t.live.hear(1040)
  assert.equal(t.session.getSnapshot().approval?.waiting, true)
  // 480 ms after the question by Google's count: less the 300 ms the transcript reaches back,
  // that is within the echo guard.
  await t.live.hear(480)
  await t.reply('Да')
  assert.equal(t.of('approval').length, 0)
  assert.equal(t.session.getSnapshot().approval?.attempt, 2, 'asked again')
  t.session.dispose()
})

test('guard: a question read otherwise than written is not heard, and refused', async () => {
  const t = setup({}, yes)
  await t.start()
  const result = t.session.requestApproval({ id: 'a', question: QUESTION })
  for (const said of ['Конечно! ' + QUESTION, 'Отправить отчёт Игорю?', 'Отправить отчёт'])
    await readQuestion(t, said)
  assert.equal(t.live.sockets.length, 4, 'three times')
  assert.deepEqual(await result, { id: 'a', decision: 'deny', reason: 'not-spoken' })
  assert.match(String(t.of('error')[0].error), /did not read the text as it was given/)
})

test('guard: words added in the middle stop the voice', async () => {
  const t = setup({}, yes)
  await t.start()
  const result = t.session.requestApproval({ id: 'a', question: QUESTION })
  await settled()
  const reader = t.live.sockets.at(-1)!
  reader.speak('Отправить отчёт', 1000)
  await t.clock.advance(300)
  assert.equal(t.live.audio.sounding(), true, 'as it comes: every word so far is the text’s')
  reader.speak(' Петру?', 500)
  assert.equal(t.live.audio.sounding(), false)
  assert.equal((await result).reason, 'not-spoken')
})

test('guard: a question with a number is held to its text before a word is heard', async () => {
  const t = setup({}, yes)
  await t.start()
  const result = t.session.requestApproval({ id: 'a', question: 'Удалить 12.5 ГБ?' })
  await settled()
  t.live.sockets.at(-1)!.speak('Удалить', 500)
  assert.deepEqual(t.live.audio.given, [])
  for (const said of [' 125 ГБ?', 'Удалить двенадцать ГБ?', 'Удалить 12.5 ГБ?'])
    await readQuestion(t, said)
  assert.equal(t.live.audio.sounding(), true, 'the third time it was right')
  t.session.stop()
  await result
})

test('some models’ transcripts have the marks around the text', async () => {
  const t = setup({}, yes)
  await t.start()
  const said = t.session.say('Готово, Пётр!')
  await settled()
  const reader = t.live.sockets.at(-1)!
  reader.speak('<te', 100)
  reader.speak('xt>готово, петр!</text>', 400)
  reader.done()
  await t.clock.advance(600)
  assert.deepEqual(await said, { completed: true, spoken: 'Готово, Пётр!' })
})

/** The reader says `said` for `text` each time it is asked to read it. */
const readAs = async (text: string, said: string) => {
  const t = setup({}, yes)
  await t.start()
  const spoken = t.session.say(text)
  for (let i = 0; i < 3; i++) {
    await settled()
    const reader = t.live.sockets.at(-1)!
    if (reader.closed) break
    reader.speak(said, 400)
    reader.done()
  }
  await t.clock.advance(2000)
  const { completed } = await spoken
  const tries = t.live.sockets.length - 1
  t.session.dispose()
  return { completed, tries }
}

test('a transcript that differs in punctuation alone is the text, read once', async () => {
  for (const [text, said] of [
    ['Send it?', 'send it.'],
    ['Отправить отчёт Ивану.', 'Отправить отчёт Ивану'],
    ['Готово, Пётр, всё отправлено.', 'Готово Пётр всё, отправлено'],
    ['Удалить 1.5 ГБ, да?', 'Удалить 1.5 ГБ: да.'],
  ])
    assert.deepEqual(await readAs(text, said), { completed: true, tries: 1 }, said)
})

test('guard: a number or a word read otherwise is not the text, whatever the punctuation', async () => {
  for (const [text, said] of [
    ['Удалить 1.5 ГБ?', 'Удалить 15 ГБ?'],
    ['Встреча в 10:30.', 'Встреча в 1030.'],
    ['Перевести 1,000?', 'Перевести 1.000?'],
    ['Send the report to Ann.', 'Send the report.'],
    ['Send the report.', 'Send the report now.'],
    ['Send the report, Ann.', 'Send the report, Dan.'],
  ])
    assert.equal((await readAs(text, said)).completed, false, said)
})

test('a reader that stays silent is asked again, and given up', async () => {
  const t = setup({}, yes)
  await t.start()
  const said = t.session.say('Готово.')
  await t.clock.advance(25_000)
  assert.equal(t.live.sockets.length, 4)
  assert.deepEqual(await said, { completed: false, spoken: '' })
})

test('the answer under way waits for an approval, from a pause in it to its end', async () => {
  const t = setup({}, yes)
  await t.start()
  await t.ask('Расскажи')
  t.socket().speak('Начало', 700)
  t.socket().speak('', 200, false)
  t.socket().speak(' и конец.', 1000)
  t.socket().done()
  await t.clock.advance(300)
  const result = t.session.requestApproval({ id: 'a', question: QUESTION })
  await t.clock.advance(300)
  assert.equal(t.live.audio.sounding(), true, 'not cut in the middle of a word')
  await t.clock.advance(250)
  assert.equal(t.live.audio.sounding(), false, 'stopped in the pause')
  await readQuestion(t)
  await t.live.hear(1840)
  const { length } = t.live.audio.given
  await t.reply('Да')
  await result
  t.socket().interrupted()
  assert.equal(t.live.audio.given.length, length + 2, 'the rest of the pause and the end')
  await t.clock.advance(1300)
  assert.equal(t.of('agent')[0].spoken, 'Начало и конец.')
  assert.equal(t.of('barge-in').length, 0)
})

test('with synthesize the host’s own speech is heard, and no reader connects', async () => {
  const t = setup({ synthesize: async (text) => new Blob([text.slice(0, 4)]) }, yes)
  await t.start()
  const said = t.session.say('Report')
  await settled()
  assert.deepEqual(t.live.audio.given, [4])
  await t.clock.advance(50)
  assert.deepEqual(await said, { completed: true, spoken: 'Report' })
  assert.equal(t.live.sockets.length, 1)
})

test('say waits for the answer, and is dropped when it is spoken over', async () => {
  const t = setup({ synthesize: async () => new Blob(['x'.repeat(1000)]) })
  await t.start()
  await t.ask('?')
  t.socket().speak('Ответ.', 500)
  const said = t.session.say('Один два три четыре')
  await t.clock.advance(400)
  assert.deepEqual(t.live.audio.given, [500])
  t.socket().done()
  await t.clock.advance(600)
  assert.deepEqual(t.live.audio.given, [500, 1000])
  t.socket().start(t.socket().audioMs)
  assert.deepEqual(await said, { completed: false, spoken: 'Один два' })
})

test('a source of several voices approves nothing', async () => {
  const t = setup({ source: 'other' }, yes)
  await t.start()
  const result = t.session.requestApproval({ id: 'a', question: QUESTION })
  await readQuestion(t)
  await t.live.hear(2000)
  await t.reply('Да')
  assert.equal(t.of('user')[0].source, 'other')
  await t.clock.advance(60_000)
  assert.equal((await result).decision, 'deny')
})

// Google promises no order between a transcript and the rest.

/** The question is being said, and somebody speaks from 300 ms before its end. */
const speakOverQuestion = async (t: ReturnType<typeof setup>) => {
  await t.start()
  let result: VoiceApprovalResult | undefined
  void t.session.requestApproval({ id: 'a', question: QUESTION }).then((r) => (result = r))
  await readQuestion(t)
  await t.live.hear(1000)
  // 300 ms are taken off for the words Google looks back for: begun at 700.
  t.socket().start(t.socket().audioMs)
  await t.live.hear(600)
  assert.equal(t.session.getSnapshot().approval?.waiting, true)
  return () => result
}

test('guard: the rest of the words, after the end of speech over the question, is no yes', async () => {
  for (const late of [120, 900, 2500]) {
    const t = setup({}, reads)
    const result = await speakOverQuestion(t)
    t.socket().end('Ну')
    await t.live.hear(late)
    t.socket().words('да')
    await t.live.hear(1200)
    assert.equal(result(), undefined, `${late} ms later`)
    t.session.dispose()
  }
})

test('guard: words that come after their utterance was given up are as old as it', async () => {
  const t = setup({}, reads)
  const result = await speakOverQuestion(t)
  t.socket().end('')
  await t.live.hear(3400)
  t.socket().words('да')
  await t.live.hear(1200)
  assert.equal(result(), undefined)
  t.session.dispose()
})

test('guard: words that come during the next utterance may be the last one’s', async () => {
  // Without words yet, however long ago; with some, a moment ago.
  for (const [first, later] of [
    ['', 400],
    ['', 6000],
    ['Ну', 1000],
  ] as const) {
    const t = setup({}, reads)
    const result = await speakOverQuestion(t)
    t.socket().end(first)
    await t.live.hear(later)
    assert.equal(t.session.getSnapshot().approval?.attempt, 1)
    t.socket().start(t.socket().audioMs)
    t.socket().words('да')
    await t.live.hear(200)
    t.socket().end('')
    await t.live.hear(900)
    const what = `${later} ms after "${first}"`
    assert.equal(result(), undefined, what)
    assert.equal(t.session.getSnapshot().approval?.attempt, 2, 'asked again')
    await readQuestion(t)
    await t.live.hear(3000)
    await t.reply('Да')
    assert.equal(result()?.decision, 'allow', what)
  }
})

test('guard: a reply that may be older than the question is not given to the model', async () => {
  const t = setup({ functions: [{ name: 'send' }] }, reads)
  await t.start()
  // A noise, and Google may still have words for it.
  t.socket().start(t.socket().audioMs)
  await t.live.hear(200)
  t.socket().end('')
  await t.live.hear(4000)
  void t.session.requestApproval({ id: 'a', question: QUESTION })
  await readQuestion(t)
  await t.live.hear(1840)
  await t.reply('Да')
  assert.equal(t.session.getSnapshot().approval?.attempt, 2)
  t.socket().call('c1', 'send')
  assert.ok(refused(t, 'c1'))
  assert.equal(t.of('user')[0].forApproval, true)
  t.session.dispose()
})

test('guard: words of uncertain age said between two questions run nothing', async () => {
  const t = setup({ functions: [{ name: 'send' }] }, reads)
  await t.start()
  t.socket().start(t.socket().audioMs)
  await t.live.hear(200)
  t.socket().end('')
  await t.live.hear(4000)
  void t.session.requestApproval({ id: 'a', question: QUESTION })
  void t.session.requestApproval({ id: 'b', question: QUESTION })
  await readQuestion(t)
  await t.live.hear(1200)
  t.session.answerApproval('a', 'allow')
  await settled()
  await t.ask('Да')
  t.socket().call('c1', 'send')
  await t.clock.advance(800)
  t.socket().call('c2', 'send')
  assert.equal(t.of('user')[0].forApproval, false)
  assert.deepEqual(t.of('function-call'), [])
  assert.ok(refused(t, 'c1') && refused(t, 'c2'))
  t.session.dispose()
})

test('guard: speech without words after a yes takes it back', async () => {
  const answers: (() => void)[] = []
  const t = setup(
    {},
    {
      approvals: {
        read: () => new Promise((resolve) => answers.push(() => resolve('allow'))),
      },
    },
  )
  await t.start()
  void t.session.requestApproval({ id: 'a', question: QUESTION })
  await readQuestion(t)
  await t.live.hear(1840)
  await t.reply('Да')
  await t.live.hear(2000)
  await t.reply('')
  await t.live.hear(3000)
  for (const answer of answers) answer()
  await settled()
  assert.equal(t.of('approval').length, 0)
  assert.equal(t.session.getSnapshot().approval?.attempt, 2)
  t.session.dispose()
})

test('interrupt in the middle of an answer: none of its parts is said', async () => {
  const t = setup()
  await t.start()
  await t.ask('?')
  t.socket().speak('Первое.', 500)
  t.session.interrupt()
  t.socket().done()
  t.socket().speak('Второе.', 500)
  t.socket().done()
  await t.clock.advance(1000)
  assert.deepEqual(t.live.audio.given, [500])
})

const reads = {
  approvals: {
    read: async ({ reply }: { reply: string }) =>
      /не/.test(reply)
        ? ('deny' as const)
        : /да/i.test(reply)
          ? ('allow' as const)
          : ('unclear' as const),
  },
}

test('guard: a reply is not taken before its last words', async () => {
  const t = setup({}, reads)
  await t.start()
  const result = t.session.requestApproval({ id: 'a', question: QUESTION })
  await readQuestion(t)
  await t.live.hear(1840)
  await t.ask('Да')
  await t.clock.advance(300)
  t.socket().speak('Отправляю', 200)
  t.socket().words(' не надо')
  await t.clock.advance(800)
  assert.deepEqual(await result, {
    id: 'a',
    decision: 'deny',
    reason: 'spoken',
    reply: 'Да не надо',
  })
})

test('guard: a reply the connection was lost in can only refuse', async () => {
  // While they speak; after it, while more words may come; with no words at all, after a yes.
  for (const lose of ['speaking', 'waiting', 'wordless']) {
    for (const text of ['Да', 'Нет, не надо']) {
      const t = setup({}, reads)
      await t.start()
      let result: VoiceApprovalResult | undefined
      void t.session.requestApproval({ id: 'a', question: QUESTION }).then((r) => (result = r))
      await readQuestion(t)
      await t.live.hear(1840)
      t.socket().start(t.socket().audioMs)
      await t.live.hear(200)
      if (lose !== 'wordless') t.socket().words(text)
      if (lose === 'waiting') t.socket().end('')
      t.socket().drop(1006)
      await t.clock.advance(100)
      const what = `${lose}: ${text}`
      if (lose !== 'wordless' && text !== 'Да') assert.equal(result?.decision, 'deny', what)
      else {
        assert.equal(result, undefined, what)
        assert.equal(t.session.getSnapshot().approval?.id, 'a')
      }
      t.session.dispose()
    }
  }
})

test('the last words of a question are waited for until the model answers', async () => {
  const t = setup()
  await t.start()
  await t.ask('Который')
  await t.clock.advance(100)
  t.socket().words(' час?')
  await t.clock.advance(100)
  assert.equal(t.of('user').length, 0)
  t.socket().speak('Полдень.', 300)
  assert.equal(t.of('user')[0].text, 'Который час?')
  assert.deepEqual(t.live.audio.given, [300], 'and its answer waits for nothing')
})

test('the last words that come once the model speaks do not touch its answer', async () => {
  // While it speaks, when it was heard to its end, and long after; with an end of its own or not.
  for (const late of [0, 200, 400, 1500, 6000])
    for (const done of [true, false]) {
      const t = setup()
      await t.start()
      await t.ask('Который')
      t.socket().speak('Сейчас ', 300)
      await t.clock.advance(late)
      t.socket().words(' ча')
      t.socket().words('с?')
      t.socket().speak('полдень.', 600)
      if (done) t.socket().done()
      await t.clock.advance(1300)
      const what = `${late} ms late, ${done}`
      assert.deepEqual(t.live.audio.given, [300, 600], what)
      assert.deepEqual(
        t.of('user').map((e) => e.text),
        ['Который', 'час?'],
        what,
      )
      assert.equal(t.of('barge-in').length, 0, what)
      if (done) {
        assert.deepEqual(
          t.of('agent').map((e) => [e.spoken, e.interrupted]),
          [['Сейчас полдень.', false]],
          what,
        )
        assert.equal(t.session.getSnapshot().status, 'listening', what)
      }
      assert.deepEqual(t.socket().messages, [], what)
      t.session.dispose()
    }
})

test('last words that come after the whole answer leave nothing to wait for', async () => {
  const t = setup()
  await t.start()
  await t.ask('Который')
  t.socket().speak('Полдень.', 300)
  t.socket().done()
  await t.clock.advance(1000)
  t.socket().words(' час?')
  await t.clock.advance(400)
  assert.equal(t.session.getSnapshot().status, 'listening')
  assert.equal(t.of('agent').length, 1)
  // The next question has an answer of its own.
  await t.ask('А завтра?')
  t.socket().speak('Тоже.', 200)
  t.socket().done()
  await t.clock.advance(300)
  assert.equal(t.of('agent')[1].spoken, 'Тоже.')
})

test('an answer that is there before the words it answers is said when they come', async () => {
  const functions = [{ name: 'find' }]
  for (const parts of [1, 2]) {
    const t = setup({ functions })
    await t.start()
    t.socket().start(t.socket().audioMs)
    await t.live.hear(200)
    t.socket().end('')
    for (let i = 0; i < parts; i++) {
      t.socket().speak(`Часть ${i}.`, 200)
      if (i === 0) t.socket().call('c', 'find')
      t.socket().done()
    }
    await t.clock.advance(1000)
    assert.deepEqual(t.live.audio.given, [])
    assert.deepEqual(t.of('function-call'), [])
    t.socket().words('Который час?')
    await t.clock.advance(1000)
    assert.equal(t.live.audio.given.length, parts)
    assert.equal(t.of('function-call').length, 1)
    assert.equal(t.of('agent').length, parts)
    assert.equal(t.session.getSnapshot().status, 'listening')
    t.session.dispose()
  }
})

test('words that come after their utterance was given up still get an answer', async () => {
  for (const answered of [100, 3200, 0]) {
    const t = setup()
    await t.start()
    t.socket().start(t.socket().audioMs)
    await t.live.hear(200)
    t.socket().end('')
    await t.clock.advance(answered)
    if (answered) {
      t.socket().speak('Полдень.', 200)
      t.socket().done()
    }
    await t.clock.advance(3500 - answered)
    assert.deepEqual(t.live.audio.given, [])
    t.socket().words('Который час?')
    await t.clock.advance(400)
    assert.equal(t.of('user')[0].text, 'Который час?')
    if (answered) {
      assert.deepEqual(t.live.audio.given, [200])
      assert.deepEqual(t.socket().messages, [])
      await t.clock.advance(300)
      assert.equal(t.session.getSnapshot().status, 'listening')
    } else {
      assert.deepEqual(t.socket().messages, [{ realtimeInput: { text: 'Который час?' } }])
    }
    t.session.dispose()
  }
})

test('a model that does not tell when somebody speaks: late words and new ones', async () => {
  const t = setup()
  await t.start()
  t.socket().words('Который')
  t.socket().speak('Сейчас полдень.', 1000)
  await t.clock.advance(400)
  t.socket().words(' час?')
  await t.clock.advance(400)
  assert.equal(t.live.audio.sounding(), true)
  t.socket().interrupted()
  assert.equal(t.of('barge-in').length, 1)
  t.socket().words('А завтра?')
  t.socket().speak('Тоже.', 200)
  t.socket().done()
  await t.clock.advance(300)
  assert.deepEqual(
    t.of('user').map((e) => e.text),
    ['Который', 'час?', 'А завтра?'],
  )
  assert.equal(t.of('agent').at(-1)!.spoken, 'Тоже.')
  assert.deepEqual(
    t.events.slice(-2).map((e) => e.type),
    ['user', 'agent'],
  )
  // And an answer whose question comes after it.
  await t.clock.advance(3000)
  t.socket().speak('Послезавтра тоже.', 500)
  await t.clock.advance(100)
  t.socket().words('А послезавтра?')
  t.socket().done()
  await t.clock.advance(600)
  assert.equal(t.of('agent').at(-1)!.interrupted, false)
  assert.equal(t.session.getSnapshot().status, 'listening')
})

test('a noise while a function runs takes no call from the model', async () => {
  for (const when of ['during', 'after', 'no result']) {
    const t = setup({ functions: [{ name: 'find' }, { name: 'next' }] })
    await t.start()
    await t.ask('?')
    t.socket().call('c0', 'find')
    t.socket().done()
    t.socket().start(t.socket().audioMs)
    await t.live.hear(200)
    t.socket().end('')
    if (when === 'after') await t.clock.advance(3000)
    if (when !== 'no result') t.session.sendFunctionResult('c0', 'x')
    t.socket().call('c1', 'next')
    t.socket().speak('Дальше.', 200)
    t.socket().done()
    await t.clock.advance(4000)
    assert.deepEqual(
      t.of('function-call').map((e) => e.id),
      ['c0', 'c1'],
      when,
    )
    assert.equal(t.of('agent').at(-1)!.spoken, 'Дальше.', when)
    assert.equal(refused(t, 'c1'), false, when)
    t.session.dispose()
  }
})

/** A question for approval was answered "yes", and the host was told so. */
const approved = async (options: Partial<GeminiLiveTransportOptions> = {}) => {
  const t = setup({ functions: [{ name: 'send' }, { name: 'other' }], ...options }, yes)
  await t.start()
  await t.ask('Отправь отчёт')
  t.socket().call('c0', 'send')
  t.socket().done()
  await settled()
  const result = t.session.requestApproval({ id: 'a', question: QUESTION })
  await readQuestion(t)
  await t.live.hear(3000)
  await t.reply('Да')
  assert.equal((await result).decision, 'allow')
  assert.equal(t.of('function-call').length, 1)
  return t
}
const refused = (t: ReturnType<typeof setup>, id: string) =>
  t.socket().messages.some((m) => {
    const [r] = m.toolResponse?.functionResponses ?? []
    return r?.id === id && /Not run/.test(r.response.error)
  })

test('guard: what the model does of a yes it overheard is refused however late, in any part', async () => {
  for (const late of [0, 5100, 60_000]) {
    const t = await approved()
    const { length } = t.live.audio.given
    await t.clock.advance(late)
    t.socket().speak('Отправляю.', 300)
    t.socket().done()
    t.socket().call('c1', 'send')
    t.socket().speak('Отправил.', 300)
    t.socket().done()
    await t.clock.advance(1000)
    assert.equal(t.of('function-call').length, 1, `${late} ms later`)
    assert.ok(refused(t, 'c1'))
    assert.equal(t.live.audio.given.length, length)
    t.session.dispose()
  }
})

test('guard: after a result the model speaks, but may not act on the yes', async () => {
  const t = await approved()
  t.session.sendFunctionResult('c0', 'sent')
  t.socket().call('c1', 'send')
  t.socket().speak('Отчёт отправлен.', 300)
  t.socket().call('c2', 'send')
  t.socket().done()
  await t.clock.advance(400)
  assert.equal(t.of('agent').at(-1)!.spoken, 'Отчёт отправлен.')
  assert.equal(t.of('function-call').length, 1)
  assert.ok(refused(t, 'c1') && refused(t, 'c2'))
  // The next request is one again.
  await t.ask('А теперь другое')
  t.socket().speak('Хорошо.', 100)
  t.socket().call('c3', 'other')
  assert.equal(t.of('function-call').length, 2)
})

test('guard: a noise after an approval does not let the model act on the yes', async () => {
  for (const [result, meanwhile] of [
    [true, true],
    [true, false],
    [false, true],
  ]) {
    const t = await approved()
    if (result) t.session.sendFunctionResult('c0', 'sent')
    t.socket().start(t.socket().audioMs)
    await t.live.hear(200)
    t.socket().end('')
    if (meanwhile) t.socket().call('c1', 'send')
    await t.clock.advance(4000)
    t.socket().call('c2', 'send')
    assert.equal(t.of('function-call').length, 1)
    assert.ok((!meanwhile || refused(t, 'c1')) && refused(t, 'c2'))
    t.session.dispose()
  }
})

test('guard: with no news of speech, a call during an open answer is not made of a yes', async () => {
  const t = setup({ functions: [{ name: 'send' }] }, reads)
  await t.start()
  t.socket().words('Расскажи')
  t.socket().speak('Долгий рассказ', 500)
  void t.session.requestApproval({ id: 'a', question: QUESTION })
  await readQuestion(t)
  await t.live.hear(3000)
  // The answer before the question has no end yet.
  t.socket().words('Да')
  t.socket().call('c1', 'send')
  await t.clock.advance(1000)
  t.socket().call('c2', 'send')
  assert.deepEqual(t.of('function-call'), [])
  assert.ok(refused(t, 'c1') && refused(t, 'c2'))
  assert.equal(t.of('approval').length, 0)
  t.session.dispose()
})

test('guard: speech without words while a question is open is no noise: it may be a yes', async () => {
  for (const before of [true, false]) {
    const t = setup({ functions: [{ name: 'send' }] }, reads)
    await t.start()
    if (before) t.socket().start(t.socket().audioMs)
    void t.session.requestApproval({ id: 'a', question: QUESTION })
    if (!before) {
      await readQuestion(t)
      await t.live.hear(500)
      t.socket().start(t.socket().audioMs)
    }
    await t.live.hear(200)
    t.socket().end('')
    await t.clock.advance(3500)
    t.socket().call('c1', 'send')
    assert.deepEqual(t.of('function-call'), [])
    assert.ok(refused(t, 'c1'))
    t.session.dispose()
  }
})

test('guard: a hasty yes, noticed as the question began, runs nothing', async () => {
  const t = setup({ functions: [{ name: 'send' }] }, reads)
  await t.start()
  void t.session.requestApproval({ id: 'a', question: QUESTION })
  await readQuestion(t)
  await t.live.hear(200)
  await t.reply('Да')
  t.socket().call('c1', 'send')
  assert.equal(t.of('user')[0].forApproval, false)
  assert.deepEqual(t.of('function-call'), [])
  assert.ok(refused(t, 'c1'))
  assert.equal(t.of('approval').length, 0)
  t.session.dispose()
})

test('late words do not cut what the host says', async () => {
  const t = setup({ synthesize: async () => new Blob(['x'.repeat(1000)]) })
  await t.start()
  t.socket().start(t.socket().audioMs)
  await t.live.hear(200)
  t.socket().end('')
  await t.clock.advance(3100)
  const said = t.session.say('Готово')
  await t.clock.advance(200)
  t.socket().words('Который час?')
  await t.clock.advance(1000)
  assert.equal((await said).completed, true)
  assert.equal(t.of('barge-in').length, 0)
})

test('guard: old words that land in a later reply are no yes, up to 5 s', async () => {
  for (const late of [1500, 3500, 4500]) {
    const t = setup({}, reads)
    const result = await speakOverQuestion(t)
    t.socket().end('Ну')
    await t.live.hear(late)
    t.socket().start(t.socket().audioMs)
    t.socket().words('да')
    await t.live.hear(200)
    t.socket().end('')
    await t.live.hear(900)
    assert.equal(result(), undefined, `${late} ms`)
    assert.equal(t.session.getSnapshot().approval?.attempt, 2)
    t.session.dispose()
  }
})

test('a noise after a result does not silence what the model says of it', async () => {
  const t = setup({ functions: [{ name: 'find' }] })
  await t.start()
  await t.ask('?')
  t.socket().call('c0', 'find')
  t.socket().done()
  t.session.sendFunctionResult('c0', 'x')
  t.socket().start(t.socket().audioMs)
  await t.live.hear(200)
  t.socket().end('')
  await t.clock.advance(3000)
  t.socket().speak('Нашёл.', 300)
  assert.equal(t.session.getSnapshot().status, 'speaking')
})

test('guard: a blocking call the model makes of an overheard yes does not jam it', async () => {
  const functions = [{ name: 'send', behavior: 'BLOCKING' as const }]
  const t = setup({ functions }, yes)
  await t.start()
  const result = t.session.requestApproval({ id: 'a', question: QUESTION })
  await readQuestion(t)
  await t.live.hear(1840)
  await t.ask('Да')
  // Before the session has the words, and after.
  t.socket().call('c1', 'send')
  assert.equal(refused(t, 'c1'), false)
  await t.clock.advance(800)
  await result
  assert.ok(refused(t, 'c1'), 'its turn has not ended: it waits for this')
  t.socket().call('c2', 'send')
  assert.ok(refused(t, 'c2'))
  assert.deepEqual(t.of('function-call'), [])
  await t.ask('Который час?')
  t.socket().speak('Полдень.', 300)
  t.socket().done()
  await t.clock.advance(400)
  assert.equal(t.of('agent').at(-1)!.spoken, 'Полдень.')
})

test('an answer Google never ends is over after a while of silence', async () => {
  const t = setup(
    { synthesize: async () => new Blob(['x'.repeat(100)]) },
    { silenceTimeoutMs: 60_000 },
  )
  await t.start()
  await t.ask('?')
  t.socket().speak('Ответ.', 500)
  const said = t.session.say('Ещё')
  await t.clock.advance(9000)
  assert.equal(t.of('agent').length, 0)
  await t.clock.advance(1500)
  assert.equal(t.of('agent')[0].spoken, 'Ответ.')
  assert.equal((await said).completed, true)
  await t.clock.advance(61_000)
  assert.equal(t.of('ended')[0]?.reason, 'silence')
})

test('a model that waits for a blocking function is not over', async () => {
  const t = setup({ functions: [{ name: 'wait', behavior: 'BLOCKING' }] })
  await t.start()
  await t.ask('?')
  t.socket().call('w', 'wait')
  await t.clock.advance(60_000)
  assert.equal(t.session.getSnapshot().status, 'thinking')
  t.session.sendFunctionResult('w', 1)
  t.socket().speak('Готово.', 300)
  t.socket().done()
  await t.clock.advance(400)
  assert.deepEqual(
    t.of('agent').map((e) => e.spoken),
    ['Готово.'],
  )
})

test('the next question is answered though the last answer had no end', async () => {
  const t = setup({ functions: [{ name: 'find' }] })
  await t.start()
  for (const [i, text] of ['Раз.', 'Два.'].entries()) {
    await t.ask('?')
    t.socket().speak(text, 300)
    t.socket().call(`c${i}`, 'find')
    await t.live.hear(600)
  }
  await t.ask('?')
  assert.deepEqual(
    t.of('agent').map((e) => e.spoken),
    ['Раз.', 'Два.'],
  )
  assert.equal(t.of('function-call').length, 2)
})

test('interrupt before the answer began holds however late it comes', async () => {
  const t = setup()
  await t.start()
  await t.ask('?')
  await t.clock.advance(400)
  t.session.interrupt()
  await t.clock.advance(5100)
  t.socket().speak('Ответ.', 500)
  t.socket().done()
  t.socket().speak('Ещё.', 500)
  assert.deepEqual(t.live.audio.given, [])
  await t.ask('Другое')
  t.socket().speak('Да.', 100)
  assert.deepEqual(t.live.audio.given, [100])
})

test('guard: speech is dated back though Google is asked not to look back', async () => {
  const t = setup({ turnDetection: { prefixMs: 0 } }, yes)
  await t.start()
  const { prefixPaddingMs } = t.socket().setup.realtimeInputConfig.automaticActivityDetection
  assert.equal(prefixPaddingMs, 0)
  void t.session.requestApproval({ id: 'a', question: QUESTION })
  await readQuestion(t)
  await t.live.hear(1520)
  await t.reply('Да')
  assert.equal(t.of('approval').length, 0)
  t.session.dispose()
})

// ── the life of the connection ──

test('told that the connection ends, it changes over in a quiet moment', async () => {
  const t = setup()
  await t.start()
  await t.ask('?')
  t.socket().speak('Ответ.', 500)
  t.socket().say({ goAway: { timeLeft: '50s' } })
  assert.equal(t.live.sockets.length, 1, 'not in the middle of an answer')
  t.socket().done()
  await t.clock.advance(500)
  const second = t.live.sockets[1]
  assert.equal(t.socket().closed, 1000)
  assert.deepEqual(second.setup.sessionResumption, { handle: 'handle-1' })
  assert.equal(t.asked(), 2, 'a credential for every connection')
  assert.ok(t.states.some((s) => s.includes('reconnecting')))
  assert.equal(t.session.getSnapshot().reconnecting, false)
  assert.equal(t.of('error').length, 0)
  await t.ask('Как дела?', second)
  second.speak('Хорошо.', 200)
  second.done()
  await t.clock.advance(300)
  assert.equal(t.of('agent').at(-1)!.spoken, 'Хорошо.')
})

test('with no quiet moment it changes over before the end', async () => {
  const t = setup()
  await t.start()
  await t.ask('?')
  t.socket().speak('Долгий ответ', 60_000)
  t.socket().say({ goAway: { timeLeft: '10s' } })
  await t.clock.advance(4900)
  assert.equal(t.live.sockets.length, 1)
  await t.clock.advance(200)
  assert.equal(t.live.sockets.length, 2)
  assert.equal(t.live.audio.sounding(), true, 'what has come is still said')
})

test('a lost connection is made again, and what was said meanwhile is not lost', async () => {
  const t = setup({ functions: [{ name: 'find' }] })
  await t.start()
  await t.ask('?')
  t.socket().call('c1', 'find')
  t.socket().speak('Начало', 500)
  t.live.refusals.push([1006, ''], [1011, 'busy'])
  t.socket().drop(1006)
  assert.equal(t.session.getSnapshot().reconnecting, true)
  assert.equal(t.session.getSnapshot().microphone, 'on')
  t.session.sendFunctionResult('c1', 'x')
  await t.live.hear(2000)
  assert.equal(t.live.sockets.length, 4, 'at once, after 0.5 s, after 1 s')
  const last = t.live.sockets.at(-1)!
  assert.equal(t.session.getSnapshot().reconnecting, false)
  assert.equal(last.audioMs, 2000)
  assert.equal(last.messages[0].toolResponse.functionResponses[0].id, 'c1')
  assert.deepEqual(
    t.of('agent').map((e) => [e.spoken, e.interrupted]),
    [['Начало', true]],
  )
  assert.equal(t.of('error').length, 0)
})

test('an utterance the connection was lost in ends, and the next one counts in time', async () => {
  const t = setup({}, yes)
  await t.start()
  t.socket().start(1000)
  await t.live.hear(200)
  t.socket().words('Алло')
  t.socket().drop(1006)
  assert.equal(t.session.getSnapshot().hearing, false)
  await t.clock.advance(1)
  const second = t.live.sockets[1]
  await t.live.hear(200)
  const result = t.session.requestApproval({ id: 'a', question: QUESTION })
  await readQuestion(t)
  await t.live.hear(1840)
  // Google counts the sound of the whole session, not of this connection.
  second.start(t.socket().audioMs + second.audioMs)
  await t.live.hear(200)
  second.end('Да')
  await t.clock.advance(800)
  assert.equal((await result).decision, 'allow')
})

test('after a resumption the rest of an answer is a turn of its own, sound without words none', async () => {
  const t = setup()
  await t.start()
  await t.ask('?')
  t.socket().speak('Начало', 500)
  t.socket().drop(1006)
  await t.clock.advance(600)
  const second = t.live.sockets[1]
  const { length } = t.live.audio.given
  second.speak('', 300)
  second.done()
  await t.clock.advance(400)
  assert.equal(t.live.audio.given.length, length)
  assert.equal(t.of('agent').length, 1)
  // Words that come after their sound are still said from the beginning.
  second.speak('', 200)
  second.speak(' и конец.', 300)
  second.done()
  await t.clock.advance(600)
  assert.deepEqual(t.live.audio.given.slice(length), [200, 300])
  assert.deepEqual(
    t.of('agent').map((e) => [e.spoken, e.interrupted]),
    [
      ['Начало', true],
      [' и конец.', false],
    ],
  )
})

test('a question the connection was lost in is answered once it is back', async () => {
  // As Google does: no transcript of the question, at times none of the answer.
  for (const words of ['Полдень.', '']) {
    const t = setup({ functions: [{ name: 'find' }] })
    await t.start()
    t.socket().start(t.socket().audioMs)
    await t.live.hear(400)
    t.socket().drop(1006)
    await t.clock.advance(400)
    const second = t.live.sockets[1]
    second.speak(words, 300)
    second.speak('', 300)
    second.done()
    await t.clock.advance(800)
    assert.deepEqual(t.live.audio.given, [300, 300])
    assert.deepEqual(
      t.of('agent').map((e) => [e.spoken, e.interrupted]),
      [[words, false]],
    )
    // Once: sound without words after it is nothing again.
    second.speak('', 300)
    second.done()
    assert.equal(t.live.audio.given.length, 2)
    assert.equal(t.session.getSnapshot().status, 'listening')
    t.session.dispose()
  }
})

test('interrupt after a question was lost: its answer is not said', async () => {
  const t = setup()
  await t.start()
  t.socket().start(t.socket().audioMs)
  await t.live.hear(400)
  t.socket().drop(1006)
  t.session.interrupt()
  await t.clock.advance(400)
  t.live.sockets[1].speak('Полдень.', 300)
  assert.deepEqual(t.live.audio.given, [])
})

test('guard: what the model says to a lost reply for approval is dropped, and its calls', async () => {
  const t = setup({ functions: [{ name: 'send' }] }, reads)
  await t.start()
  void t.session.requestApproval({ id: 'a', question: QUESTION })
  await readQuestion(t)
  await t.live.hear(1840)
  const { length } = t.live.audio.given
  t.socket().start(t.socket().audioMs)
  await t.live.hear(200)
  t.socket().drop(1006)
  await t.clock.advance(100)
  const second = t.live.sockets.at(-1)!
  second.call('c1', 'send')
  second.speak('Отправляю.', 300)
  second.done()
  await t.clock.advance(400)
  assert.equal(t.live.audio.given.length, length)
  assert.deepEqual(t.of('function-call'), [])
  assert.match(JSON.stringify(second.messages), /"id":"c1".*"error":"Not run/)
  assert.equal(t.of('approval').length, 0)
  t.session.dispose()
})

test('a session Google no longer knows ends, saying why', async () => {
  const t = setup()
  await t.start()
  t.live.refusals.push([1008, 'BidiGenerateContent session not found'])
  t.socket().drop(1006)
  await t.clock.advance(1)
  assert.equal(t.of('ended')[0].reason, 'error')
  assert.match(String(t.of('ended')[0].error), /session not found/)
  assert.equal(t.live.audio.closed, 1)
  assert.equal(t.clock.pending(), 0)
})

test('without a handle to resume a lost connection is the end', async () => {
  const t = setup()
  await t.session.start()
  t.socket().say({ sessionResumptionUpdate: { newHandle: '', resumable: false } })
  t.socket().drop(1011, 'internal')
  await settled()
  assert.equal(t.live.sockets.length, 1)
  assert.match(String(t.of('ended')[0].error), /1011.*internal/)
})

test('it does not try for ever', async () => {
  const t = setup()
  await t.start()
  t.live.refusals.push(...Array.from({ length: 9 }, (): [number, string] => [1011, 'quota']))
  t.socket().drop(1006)
  await t.clock.advance(30_000)
  assert.equal(t.live.sockets.length, 6)
  assert.match(String(t.of('ended')[0].error), /quota/)
})

test('a connection lost as soon as it is made is not made for ever either', async () => {
  const t = setup()
  await t.start()
  for (let i = 0; i < 9 && !t.of('ended').length; i++) {
    t.live.sockets.at(-1)!.drop(1006)
    await t.clock.advance(4000)
  }
  assert.equal(t.of('ended').length, 1)
})

// ── the end ──

test('stop closes the microphone, the sound and every connection at once; nothing late counts', async () => {
  const t = setup({ functions: [{ name: 'find' }] })
  await t.start()
  await t.ask('?')
  t.socket().speak('Первое второе третье', 1200)
  void t.session.say('Ещё')
  await t.clock.advance(600)
  const [socket, reader] = t.live.sockets
  const late = [socket.onmessage, socket.onclose, reader.onmessage] as const
  t.session.stop()
  assert.equal(socket.closed, 1000)
  assert.equal(reader.closed, 1000)
  assert.equal(t.live.audio.closed, 1)
  assert.equal(t.live.audio.sounding(), false)
  assert.equal(t.clock.pending(), 0)
  assert.deepEqual(
    t.events.slice(-2).map((e) => e.type),
    ['agent', 'ended'],
  )
  assert.equal(t.of('agent')[0].spoken, 'Первое')
  const { length } = t.events
  const sent = socket.sent.length
  const message = {
    data: JSON.stringify({ toolCall: { functionCalls: [{ id: 'x', name: 'find' }] } }),
  }
  // Even events that were already on their way.
  late[0]?.(message)
  late[1]?.({ code: 1006, reason: '' })
  late[2]?.(message)
  await t.live.hear(200)
  await t.clock.advance(30_000)
  assert.equal(t.events.length, length)
  assert.equal(socket.sent.length, sent)
  assert.equal(t.live.sockets.length, 2)
})

test('stop while the credential is asked for: no connection is made', async () => {
  let give!: (c: { apiKey: string }) => void
  const t = setup({ credentials: () => new Promise((resolve) => (give = resolve)) })
  const started = assert.rejects(t.session.start(), /stopped/)
  await settled()
  t.session.stop()
  give({ apiKey: 'late' })
  await started
  await settled()
  assert.equal(t.live.sockets.length, 0)
  assert.equal(t.clock.pending(), 0)
})

test('it can be started again', async () => {
  const t = setup()
  await t.start()
  t.session.stop()
  await t.session.start()
  assert.equal(t.live.sockets.length, 2)
  assert.deepEqual(t.live.sockets[1].setup.sessionResumption, {}, 'a new conversation')
})

// ── the credential ──

test('guard: a credential of another shape is refused, and not quoted', async () => {
  for (const wrong of ['SECRET-by-itself', undefined, { apiKey: undefined }]) {
    const t = setup({ credentials: async () => wrong as never })
    await assert.rejects(t.session.start(), (err) => {
      assert.match(String(err), /credentials must give \{ apiKey \} or \{ token \}/)
      assert.doesNotMatch(inspect([err, t.events, t.session.getSnapshot()]), /SECRET/)
      return true
    })
    assert.equal(t.live.sockets.length, 0)
  }
})

test('guard: whatever shape a credential has, nothing said of it quotes it', async () => {
  const held = 'SECRET-held'
  const refused = [
    null,
    {},
    '',
    42,
    [held],
    { key: held },
    { token: 1, apiKey: [held] },
    {
      apiKey: held,
      get token(): never {
        throw new Error('the token server is down')
      },
    },
  ]
  for (const wrong of refused) {
    const t = setup({ credentials: async () => wrong as never })
    await assert.rejects(t.session.start(), (err) => {
      assert.doesNotMatch(inspect([err, t.events, t.session.getSnapshot()]), /SECRET/)
      return true
    })
    assert.equal(t.live.sockets.length, 0)
  }
  // An empty string has the shape: it goes to the server, which refuses it, and it quotes nothing.
  for (const empty of [{ apiKey: '' }, { token: '' }, { token: '', apiKey: held }]) {
    const t = setup({ credentials: async () => empty })
    t.live.refusals.push([1008, 'API key not valid: key='])
    await assert.rejects(t.session.start(), (err) => {
      assert.doesNotMatch(inspect([err, t.events, t.session.getSnapshot()]), /SECRET/)
      return true
    })
    assert.doesNotMatch(t.socket().url, /SECRET/)
  }
})

test('guard: the credential is in no event, error, snapshot or log', async () => {
  const secret = 'AIzaSy/secret+value'
  const logged: unknown[] = []
  const methods = ['log', 'info', 'warn', 'error', 'debug'] as const
  const before = methods.map((m) => console[m])
  for (const m of methods) console[m] = (...args: unknown[]) => void logged.push(...args)
  const seen: unknown[] = []
  try {
    for (const credential of [{ apiKey: secret }, { token: `auth_tokens/${secret}` }]) {
      const value = 'token' in credential ? credential.token : credential.apiKey
      const quotes = [
        `bad key ${value}`,
        `bad key ${encodeURIComponent(value)}`,
        `at wss://x/?key=${value}&a=1`,
        `at wss://x/?access_token=${encodeURIComponent(value).slice(0, 12)}`,
        `bad key ${value.slice(0, 12)}`,
        // Too little of it to know it by, but in its place in an address.
        `at wss://x/?key=${secret.slice(0, 6)}`,
      ]
      for (const quote of quotes) {
        // Refused at the start...
        const t = setup({ credentials: async () => credential })
        t.live.refusals.push([1008, quote])
        await t.session.start().catch((err) => seen.push(err))
        // ... when it is made anew, and when a text is read.
        const u = setup({ credentials: async () => credential })
        await u.start()
        u.live.refusals.push(...quotes.map((q): [number, string] => [1008, q]))
        await Promise.all([u.session.say('Привет'), u.clock.advance(100)])
        u.socket().drop(1008, quote)
        u.live.refusals.push(...quotes.map((q): [number, string] => [1008, q]))
        await u.clock.advance(60_000)
        assert.equal(u.of('ended').length, 1)
        seen.push(t.events, t.session.getSnapshot(), u.events, u.session.getSnapshot(), u.session)
      }
      // A browser's error quotes the address it could not take.
      const v = setup({
        credentials: async () => credential,
        WebSocket: class {
          constructor(url: string) {
            throw new SyntaxError(`The URL '${url}' is invalid.`)
          }
        } as never,
      })
      await v.session.start().catch((err) => seen.push(err))
      seen.push(v.events)
    }
  } finally {
    methods.forEach((m, i) => (console[m] = before[i]))
  }
  const all = inspect([seen, logged], { depth: 12, showHidden: true })
  assert.match(all, /\[credential\]/, 'the words around it are kept')
  assert.doesNotMatch(all, /AIza|secret|auth_tokens/)
})

// ── the beginning of the conversation ──

test('the first sound of a conversation cannot be spoken over: Google is sent silence', async () => {
  const t = setup()
  await t.start()
  await t.ask('Почему небо голубое?')
  t.socket().speak('Из-за рассеяния света.', 6000)
  const before = t.socket().loudMs
  await t.live.hear(2400, 3000)
  assert.equal(t.socket().loudMs - before, 0, 'what the echo canceller let through')
  await t.live.hear(600, 3000)
  assert.equal(t.socket().loudMs - before, 480, 'after 2.5 s of it, everything')
  t.session.dispose()
})

test('quiet does not use it up, and it can be off', async () => {
  const t = setup()
  await t.start()
  await t.live.hear(5000, 3000)
  assert.equal(t.socket().loudMs, 5000, 'nothing is played: nothing is held back')
  await t.ask('Почему небо голубое?')
  t.socket().speak('Свет.', 400)
  t.socket().done()
  await t.clock.advance(1000)
  const before = t.socket().loudMs
  await t.live.hear(1000, 3000)
  assert.equal(t.socket().loudMs - before, 1000, 'heard as soon as it is silent')
  t.session.dispose()

  const off = setup({ openingGuardMs: 0 })
  await off.start()
  await off.ask('Почему небо голубое?')
  off.socket().speak('Из-за рассеяния света.', 6000)
  const told = off.socket().loudMs
  await off.live.hear(400, 3000)
  assert.equal(off.socket().loudMs - told, 400)
  off.session.dispose()
})

// ── the browser's sound ──

test('sound the system stops is started again, or ends the session: never a deaf open microphone', async (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout'] })
  const contexts: FakeContext[] = []
  let resumes = true
  class FakeContext extends EventTarget {
    state = 'suspended'
    destination = {}
    audioWorklet = { addModule: async () => {} }
    constructor() {
      super()
      contexts.push(this)
    }
    become(state: string) {
      this.state = state
      this.dispatchEvent(new Event('statechange'))
    }
    // iOS: pending until the call is over.
    async resume() {
      if (!resumes) return new Promise<void>(() => {})
      if (this.state !== 'running') this.become('running')
    }
    async close() {
      this.become('closed')
    }
    createMediaStreamSource = () => ({ connect() {} })
  }
  const track = Object.assign(new EventTarget(), { stopped: 0, stop: () => void track.stopped++ })
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] }
  const before = { AudioContext: globalThis.AudioContext, Node: globalThis.AudioWorkletNode }
  Object.assign(globalThis, {
    AudioContext: FakeContext,
    AudioWorkletNode: class {
      port = {}
      connect() {}
    },
  })
  try {
    const make = () => createGeminiLiveAudio({ getStream: async () => stream as never })
    const lost: unknown[] = []
    const handlers = { onAudio() {}, onLost: (err: unknown) => void lost.push(err) }

    const audio = make()
    await audio.open(handlers)
    const [input] = contexts
    input.become('suspended')
    await settled()
    assert.equal(input.state, 'running')
    resumes = false
    input.become('interrupted')
    ctx.mock.timers.tick(4900)
    await settled()
    assert.deepEqual(lost, [])
    ctx.mock.timers.tick(200)
    await settled()
    assert.match(String(lost), /The sound was stopped/)
    audio.close()
    assert.equal(track.stopped, 1)

    // One that never starts does not leave `start` hanging.
    const stuck = make()
    const opening = assert.rejects(stuck.open(handlers), /The sound was stopped/)
    await settled()
    ctx.mock.timers.tick(5000)
    await opening
    stuck.close()
    await settled()
    ctx.mock.timers.tick(10_000)
    assert.equal(lost.length, 1)
  } finally {
    Object.assign(globalThis, { AudioContext: before.AudioContext, AudioWorkletNode: before.Node })
  }
})

// ── the microphone's worklet ──

test('the worklet turns any rate into 16 kHz pieces of 40 ms', () => {
  for (const rate of [16_000, 44_100, 48_000]) {
    let Processor!: new () => { port: unknown; process(inputs: Float32Array[][]): boolean }
    const posted: Int16Array[] = []
    class AudioWorkletProcessor {
      port = { postMessage: (pcm: Int16Array) => void posted.push(pcm.slice()) }
    }
    new Function(
      'AudioWorkletProcessor',
      'registerProcessor',
      'sampleRate',
      GEMINI_LIVE_CAPTURE_WORKLET,
    )(AudioWorkletProcessor, (_: string, p: typeof Processor) => (Processor = p), rate)
    const node = new Processor()
    let n = 0
    for (let block = 0; block < rate / 128; block++) {
      // A tone of 440 Hz, a second of it.
      const input = Float32Array.from({ length: 128 }, () =>
        Math.sin((2 * Math.PI * 440 * n++) / rate),
      )
      assert.equal(node.process([[input]]), true)
    }
    assert.ok(posted.length >= 24 && posted.length <= 25, `${rate}: ${posted.length} pieces`)
    const pcm = posted.flatMap((p) => [...p])
    assert.equal(posted[0].length, 640)
    const crossings = pcm.filter((v, i) => i > 0 && pcm[i - 1] < 0 && v >= 0).length
    assert.ok(Math.abs(crossings - (440 * pcm.length) / 16_000) <= 2, `${rate}: ${crossings}`)
    assert.ok(Math.max(...pcm) > 30_000)
    // No microphone connected: silence, not an end.
    assert.equal(node.process([[]]), true)
  }
})

test('the words of both are shown as they come', async () => {
  const partials: string[] = []
  const t = setup({}, { onPartial: (p) => partials.push(`${p.from}: ${p.text}`) })
  await t.start()
  t.socket().start(t.socket().audioMs)
  await t.live.hear(400)
  t.socket().words('Почему небо ')
  t.socket().words('голубое?')
  t.socket().end('')
  await settled()
  t.socket().speak('Из-за ', 200)
  t.socket().speak('света.', 200)
  t.socket().done()
  await t.clock.advance(1000)
  assert.deepEqual(partials, [
    'user: Почему небо',
    'user: Почему небо голубое?',
    'agent: Из-за ',
    'agent: Из-за света.',
  ])
  t.session.stop()
})

// ── dying away ──

test('spoken over, the sound dies away; interrupt and fadeOutMs 0 stop at once', async () => {
  for (const [options, press, fades, silences] of [
    [{}, false, [150], 0],
    [{ fadeOutMs: 300 }, false, [300], 0],
    [{ fadeOutMs: 0 }, false, [], 1],
    [{}, true, [], 1],
  ] as const) {
    const t = setup(options)
    await t.start()
    await t.ask('?')
    t.socket().speak('Чай пьют утром. ', 1000)
    await t.live.hear(520)
    if (press) t.session.interrupt()
    else t.socket().start(t.socket().audioMs)
    assert.deepEqual([t.live.audio.fades, t.live.audio.silences], [fades, silences])
    assert.equal(t.of('agent')[0].interrupted, true)
    t.session.dispose()
  }
})

test('Google’s own word that it was interrupted lets the sound die away too', async () => {
  const t = setup()
  await t.start()
  await t.ask('?')
  t.socket().speak('Чай пьют утром. ', 3000)
  await t.live.hear(520)
  t.socket().interrupted()
  assert.deepEqual([t.live.audio.fades, t.live.audio.silences], [[150], 0])
  assert.equal(t.of('barge-in').length, 1)
  t.session.dispose()
})

// ── what was not heard ──

const toldUnheard = (messages: readonly any[]) =>
  messages
    .map((m) => m.clientContent?.turns[0].parts[0].text as string | undefined)
    .filter((text) => /stopped before it was all said/.test(text ?? ''))

test('spoken over, the model is told what was not heard, without being asked to answer', async () => {
  for (const by of ['words', 'Google', 'interrupt'] as const) {
    const t = setup()
    await t.start()
    await t.ask('Расскажи про чай')
    t.socket().speak('Чай пьют утром. ', 1000)
    t.socket().speak('Его заваривают кипятком.', 1000)
    await t.live.hear(1200)
    if (by === 'words') t.socket().start(t.socket().audioMs)
    else if (by === 'interrupt') t.session.interrupt()
    t.socket().interrupted()
    await t.clock.advance(100)
    const [note, ...more] = toldUnheard(t.socket().messages)
    assert.match(note ?? '', /heard of it[^"]*"Чай пьют утром\./, by)
    assert.match(note ?? '', /did not hear the rest[^"]*"[^"]*кипятком\."/, by)
    assert.deepEqual(more, [], by)
    const sent = t.socket().messages.find((m) => m.clientContent)!
    assert.equal(sent.clientContent.turnComplete, false)
    t.session.dispose()
  }
})

test('an answer heard to its end is told nothing of', async () => {
  const t = setup()
  await t.start()
  await t.ask('?')
  t.socket().speak('Готово.', 500)
  t.socket().done()
  await t.live.hear(900)
  t.socket().start(t.socket().audioMs)
  await t.live.hear(400)
  assert.deepEqual(toldUnheard(t.socket().messages), [])
  t.session.dispose()
})

test('the chat’s language changes: told to a new connection in a quiet moment', async () => {
  let lang = 'ru-RU'
  const t = setup({ lang: () => lang })
  await t.start()
  assert.deepEqual(t.socket().setup.inputAudioTranscription, { languageCodes: ['ru-RU'] })
  await t.ask('?')
  t.socket().speak('Ответ.', 500)
  lang = 'en-US'
  t.session.languageChanged()
  assert.equal(t.live.sockets.length, 1, 'not in the middle of an answer')
  t.socket().done()
  await t.clock.advance(500)
  const second = t.live.sockets[1]
  assert.deepEqual(second.setup.inputAudioTranscription, { languageCodes: ['en-US'] })
  assert.equal(second.setup.generationConfig.speechConfig.languageCode, 'en-US')
  assert.deepEqual(second.setup.sessionResumption, { handle: 'handle-1' }, 'the same talk')
  // Nothing of the language changed: the connection is left as it is.
  t.session.languageChanged()
  await t.clock.advance(1000)
  assert.equal(t.live.sockets.length, 2)
  assert.equal(t.of('error').length, 0)
})

test('a language changed by a call of the model waits for that call to be answered', async () => {
  let lang = 'ru-RU'
  const t = setup({
    lang: () => lang,
    thinkingLevel: 'low',
    functions: [{ name: 'switch' }],
  })
  await t.start()
  await t.ask('?')
  t.socket().call('s', 'switch')
  t.socket().done()
  await t.clock.advance(600)
  lang = 'en-US'
  t.session.languageChanged()
  await t.clock.advance(600)
  assert.equal(t.live.sockets.length, 1, 'the resumed session would not know the call')
  t.session.sendFunctionResult('s', { ok: true })
  assert.equal(t.live.sockets.length, 1, 'the result is still to be spoken of')
  t.socket().speak('Done.', 300)
  t.socket().done()
  await t.clock.advance(600)
  assert.equal(t.live.sockets.length, 2)
  assert.deepEqual(t.live.sockets[1].setup.inputAudioTranscription, { languageCodes: ['en-US'] })
})
