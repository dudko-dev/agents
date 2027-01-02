import assert from 'node:assert/strict'
import { inspect } from 'node:util'
import { test } from 'node:test'
import {
  createOpenAIRealtimeTransport,
  createVoiceSession,
  OPENAI_REALTIME_CAPTURE_WORKLET,
  OpenAIRealtimeError,
  type OpenAIRealtimeTransportOptions,
  type SpokenText,
  type VoiceApprovalResult,
  type VoiceSessionEvent,
  type VoiceSessionOptions,
  type VoiceTransportHandlers,
  voiceProblemOf,
} from '../dist/voice-session.js'
import { fakeRealtime } from './helpers/openai-realtime.ts'
import { fakeClock, settled } from './helpers/voice.ts'

const setup = (
  options: Partial<OpenAIRealtimeTransportOptions> = {},
  sessionOptions: Partial<VoiceSessionOptions> = {},
) => {
  const clock = fakeClock()
  const live = fakeRealtime(clock)
  const events: VoiceSessionEvent[] = []
  const states: string[] = []
  let asked = 0
  const session = createVoiceSession({
    transport: createOpenAIRealtimeTransport({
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
  const socket = () => live.sockets.at(-1)!
  return {
    clock,
    live,
    events,
    states,
    session,
    /** The newest connection. */
    socket,
    asked: () => asked,
    of: <T extends VoiceSessionEvent['type']>(type: T) =>
      events.filter((e): e is Extract<VoiceSessionEvent, { type: T }> => e.type === type),
    said: () =>
      events.flatMap((e) => (e.type === 'agent' ? [[e.spoken, e.interrupted] as const] : [])),
    async start() {
      await session.start()
      await live.hear(1000)
    },
    /** The person says something and its words are written down. */
    async ask(text: string) {
      socket().start()
      await live.hear(400)
      socket().end(text)
      await settled()
    },
    /** A reply to a question for approval, and the time more words are waited for. */
    async reply(text: string) {
      await this.ask(text)
      await clock.advance(800)
    },
  }
}
type T = ReturnType<typeof setup>

/** The transport by itself: what it tells, whatever a session would make of it. */
const bare = () => {
  const clock = fakeClock()
  const live = fakeRealtime(clock)
  const transport = createOpenAIRealtimeTransport({
    credentials: async () => ({ apiKey: 'the-key' }),
    lang: 'ru-RU',
    WebSocket: live.WebSocket,
    createAudio: live.createAudio,
    now: clock.now,
    setTimer: clock.setTimer,
  })
  const user: string[] = []
  const agent: string[] = []
  const heard: [string, boolean | undefined][] = []
  const told: Partial<VoiceTransportHandlers> = {
    onPartialTranscript: (_, text) => void user.push(text),
    onTurnText: (_, text) => void agent.push(text),
    onTranscript: (_, text, context) => void heard.push([text, context?.incomplete]),
  }
  const handlers = new Proxy(told as VoiceTransportHandlers, {
    get: (own, name) => Reflect.get(own, name) ?? (() => {}),
  })
  return { clock, live, transport, seen: { user, agent, heard, handlers } }
}

const find = { functions: [{ name: 'find' }] }

// ── opening ──

test('nothing is opened, asked for or sent before start', async () => {
  const t = setup()
  await t.clock.advance(10_000)
  assert.equal(t.live.audio.opened, 0)
  assert.equal(t.asked(), 0)
  assert.equal(t.live.sockets.length, 0)
  t.session.dispose()
})

test('OpenAI is connected to only once the microphone may be used', async () => {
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

test('the setup: the sound, the words both ways, a voice, the functions', async () => {
  const t = setup({
    voice: 'cedar',
    instructions: 'Be brief.',
    noiseReduction: 'far_field',
    turnDetection: { silenceMs: 600, threshold: 0.6 },
    functions: [
      { name: 'find', description: 'Find', parameters: { type: 'object', properties: {} } },
    ],
  })
  await t.start()
  assert.equal(t.socket().url, 'wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1')
  assert.deepEqual(t.socket().protocols, ['realtime', 'openai-insecure-api-key.the-key'])
  const format = { type: 'audio/pcm', rate: 24000 }
  assert.deepEqual(t.socket().setup, {
    type: 'realtime',
    output_modalities: ['audio'],
    instructions: 'Be brief.',
    reasoning: { effort: 'low' },
    audio: {
      input: {
        format,
        transcription: { model: 'gpt-transcribe', languages: ['ru'] },
        noise_reduction: { type: 'far_field' },
        turn_detection: {
          type: 'server_vad',
          prefix_padding_ms: 300,
          threshold: 0.6,
          silence_duration_ms: 600,
          create_response: false,
          interrupt_response: false,
        },
      },
      output: { format, voice: 'cedar' },
    },
    tools: [
      {
        type: 'function',
        name: 'find',
        description: 'Find',
        parameters: { type: 'object', properties: {} },
      },
    ],
    tool_choice: 'auto',
  })
  assert.equal(t.socket().audioMs, 1000)
})

test('the setup: another model, transcription and turn detection', async () => {
  const t = setup({
    model: 'gpt-realtime-1.5',
    transcriptionModel: 'gpt-4o-transcribe',
    turnDetection: { type: 'semantic_vad', eagerness: 'low' },
    credentials: async () => ({ token: 'ek_1' }),
  })
  await t.start()
  assert.match(t.socket().url, /model=gpt-realtime-1\.5$/)
  assert.deepEqual(t.socket().protocols, ['realtime', 'openai-insecure-api-key.ek_1'])
  const { setup: sent } = t.socket()
  assert.equal(sent.reasoning, undefined, 'it does not reason')
  assert.equal(sent.tools, undefined)
  assert.deepEqual(sent.audio.input.transcription, { model: 'gpt-4o-transcribe', language: 'ru' })
  assert.deepEqual(sent.audio.input.turn_detection, {
    type: 'semantic_vad',
    eagerness: 'low',
    create_response: false,
    interrupt_response: false,
  })
})

test('a transcription that would leave it deaf is refused at once', () => {
  for (const transcriptionModel of ['gpt-live-transcribe', 'gpt-realtime-whisper'])
    assert.throws(() => setup({ transcriptionModel }), /turn detection/)
})

test('guard: a session that would answer by itself is not used', async () => {
  for (const turn_detection of [null, { create_response: true }]) {
    const t = setup()
    const started = assert.rejects(t.session.start(), /did not take the turn detection/)
    await Promise.resolve()
    while (!t.live.sockets.length) await Promise.resolve()
    t.socket().take = function (event) {
      if (event.type === 'session.update')
        this.say({ type: 'session.updated', session: { audio: { input: { turn_detection } } } })
    }
    await started
    assert.equal(t.socket().closed, 1000)
  }
})

test('a refused session rejects start with OpenAI’s words', async () => {
  const t = setup()
  t.live.refusals.push({ type: 'invalid_request_error', message: 'No such model.' })
  await assert.rejects(t.session.start(), (err: unknown) => {
    assert.ok(err instanceof OpenAIRealtimeError)
    assert.match(err.message, /No such model/)
    return true
  })
  assert.equal(t.live.audio.closed, 1)
  assert.equal(t.clock.pending(), 0)
})

test('an error of OpenAI’s without a code is not called a lost connection', async () => {
  for (const [refusal, problem] of [
    [{ type: 'invalid_request_error', message: 'No such model.' }, 'unknown'],
    [{ type: 'server_error', message: 'Try later.' }, 'network'],
    [{ close: 1006 }, 'network'],
  ] as const) {
    const t = setup()
    t.live.refusals.push(refusal)
    await assert.rejects(t.session.start(), (err: unknown) => {
      assert.equal(voiceProblemOf(err), problem, JSON.stringify(refusal))
      return true
    })
  }
})

test('a connection nobody answers is given up', async () => {
  const t = setup({
    WebSocket: class {
      close() {}
    } as never,
  })
  const started = assert.rejects(t.session.start(), /did not answer in time/)
  await t.clock.advance(15_000)
  await started
  assert.equal(t.clock.pending(), 0)
})

// ── the conversation ──

test('a question is answered aloud, and both sides are in the events', async () => {
  const t = setup()
  await t.start()
  await t.ask('Почему небо голубое?')
  t.socket().speak('Из-за рассеяния ', 800)
  t.socket().speak('света.', 400)
  assert.equal(t.session.getSnapshot().status, 'speaking')
  assert.equal(
    t.live.audio.given.reduce((a, b) => a + b),
    1200,
    'played as it arrives, no half of a sample lost',
  )
  t.socket().done()
  await t.clock.advance(1100)
  assert.equal(t.of('agent').length, 0, 'it is still being heard')
  await t.clock.advance(200)
  assert.deepEqual(
    t.events.map((e) => e.type),
    ['started', 'user', 'agent'],
  )
  assert.equal(t.of('user')[0].text, 'Почему небо голубое?')
  assert.equal(t.of('agent')[0].text, 'Из-за рассеяния света.')
  assert.deepEqual(t.said(), [['Из-за рассеяния света.', false]])
  assert.deepEqual(t.states, ['idle', 'listening', 'thinking', 'speaking', 'listening'])
  assert.deepEqual(
    t.socket().messages.map((m) => m.type),
    ['response.create'],
    'the model heard the question itself',
  )
  assert.deepEqual(t.live.errors, [])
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
  assert.deepEqual(t.said(), [['Сейчас скажу.', false]])
})

test('spoken over, it stops at once, and the model knows what was heard', async () => {
  const t = setup()
  await t.start()
  await t.ask('Расскажи про чай')
  t.socket().speak('Чай пьют утром. ', 1000)
  t.socket().speak('Его заваривают кипятком.', 1000)
  t.socket().speak(' И пьют горячим.', 1000)
  await t.live.hear(1200)
  t.socket().start()
  assert.equal(t.live.audio.sounding(), false)
  assert.deepEqual(
    t.events.slice(-2).map((e) => e.type),
    ['agent', 'barge-in'],
  )
  assert.deepEqual(t.said(), [['Чай пьют утром.', true]])
  await settled()
  assert.equal(t.socket().answering, undefined, 'cancelled')
  assert.match(t.socket().memory.at(-1)!, /^1200 ms of: Чай/)
  await t.live.hear(400)
  t.socket().end('А кофе?')
  await settled()
  t.socket().speak('Кофе тоже.', 400)
  t.socket().done()
  await t.clock.advance(500)
  assert.deepEqual(t.said()[1], ['Кофе тоже.', false])
  assert.equal(t.of('barge-in').length, 1)
  assert.deepEqual(t.live.errors, [])
})

test('the first sound of a conversation cannot be spoken over: OpenAI is sent silence', async () => {
  const t = setup()
  await t.start()
  await t.ask('Расскажи про чай')
  t.socket().speak('Чай пьют утром. ', 3000)
  t.socket().speak('Его заваривают кипятком.', 3000)
  const before = t.socket().loudMs
  await t.live.hear(2400, 3000)
  assert.equal(t.socket().loudMs - before, 0, 'what the echo canceller let through')
  assert.equal(t.live.audio.sounding(), true)
  await t.live.hear(600, 3000)
  assert.equal(t.socket().loudMs - before, 480, 'after 2.5 s of it, everything')
  t.session.dispose()
})

test('spoken over once all of it has come: nothing is cancelled, the rest is forgotten', async () => {
  const t = setup()
  await t.start()
  await t.ask('?')
  t.socket().speak('Раз два.', 1000)
  t.socket().endItem()
  t.socket().speak('Три четыре.', 1000)
  t.socket().done()
  await t.live.hear(520)
  t.socket().start()
  await settled()
  assert.deepEqual(t.socket().of('response.cancel'), [])
  assert.deepEqual(t.socket().memory, ['?', '520 ms of: Раз два.'])
  assert.deepEqual(t.said(), [['Раз', true]])
  assert.deepEqual(t.live.errors, [])
})

test('the words whose sound has not all arrived do not count as said', async () => {
  const t = setup()
  await t.start()
  await t.ask('?')
  t.socket().speak('одно длинное предложение из многих слов', 300)
  await t.clock.advance(290)
  t.socket().start()
  assert.equal(t.of('agent')[0].spoken, 'одно')
  assert.equal(t.of('agent')[0].text, 'одно длинное предложение из многих слов')
})

test('speech in the pause after an answer does not make it an interrupted one', async () => {
  const t = setup()
  await t.start()
  await t.ask('?')
  t.socket().speak('Готово.', 500)
  t.socket().done()
  await t.live.hear(480)
  await t.clock.advance(20)
  t.socket().start()
  assert.deepEqual(t.said(), [['Готово.', false]])
  assert.equal(t.of('barge-in').length, 0)
})

test('interrupt stops the answer, and the rest of it is never heard, nor what it calls', async () => {
  const t = setup(find)
  await t.start()
  await t.ask('?')
  const { answering } = t.socket()
  t.socket().speak('Первое.', 500)
  await t.clock.advance(200)
  // What was on its way when it was cancelled.
  t.socket().take = () => {}
  t.session.interrupt()
  assert.equal(t.live.audio.sounding(), false)
  const { length } = t.live.audio.given
  t.socket().speak('Второе.', 500, answering)
  t.socket().call('c1', 'find', {}, answering)
  await t.clock.advance(1000)
  assert.equal(t.live.audio.given.length, length)
  assert.equal(t.of('function-call').length, 0)
  const call = t.socket().items.find((i) => i.call_id === 'c1')!
  assert.ok(
    t
      .socket()
      .of('conversation.item.delete')
      .some((m) => m.item_id === call.id),
  )
  assert.equal(t.of('barge-in').length, 0)
  assert.equal(t.session.getSnapshot().status, 'listening')
})

test('interrupt before the answer began: it is not said when it comes', async () => {
  for (const lagMs of [0, 300]) {
    const t = setup()
    await t.start()
    t.socket().lagMs = lagMs
    await t.ask('?')
    t.session.interrupt()
    await t.clock.advance(400)
    assert.equal(t.socket().answering, undefined, 'cancelled as soon as it can be')
    assert.deepEqual(t.live.audio.given, [])
    assert.deepEqual(t.said(), [['', true]])
    // The next question is answered, once the last answer is out of the way.
    t.socket().lagMs *= 2
    await t.ask('И это?')
    t.session.interrupt()
    await t.ask('А это?')
    await t.clock.advance(900)
    t.socket().speak('Да.', 200)
    assert.equal(t.session.getSnapshot().status, 'speaking')
    assert.deepEqual(t.live.errors, [])
  }
})

test('interrupt while the words are written down: no answer is asked for', async () => {
  const t = setup()
  await t.start()
  t.socket().start()
  await t.live.hear(400)
  const item = t.socket().stop()
  t.session.interrupt()
  t.socket().words(item, 'Который час?')
  await t.clock.advance(1000)
  assert.equal(t.of('user')[0].text, 'Который час?')
  assert.equal(t.socket().of('response.create').length, 0)
  assert.equal(t.session.getSnapshot().status, 'listening')
  assert.deepEqual(t.socket().memory, ['Который час?'], 'the model still knows it was said')
})

test('a noise is no utterance: nothing is asked, and the model forgets it', async () => {
  const t = setup()
  await t.start()
  t.socket().start()
  await t.live.hear(200)
  t.socket().end('')
  await t.clock.advance(3000)
  assert.equal(t.of('user').length, 0)
  assert.equal(t.socket().of('response.create').length, 0)
  assert.deepEqual(t.socket().items, [])
  assert.equal(t.session.getSnapshot().hearing, false)
})

test('words come in the order they were said, whichever are written down first', async () => {
  const t = setup()
  await t.start()
  t.socket().start()
  await t.live.hear(400)
  const first = t.socket().stop()
  t.socket().start()
  await t.live.hear(400)
  const second = t.socket().stop()
  t.socket().words(second, 'Второе')
  assert.equal(t.of('user').length, 0)
  t.socket().words(first, 'Первое')
  assert.deepEqual(
    t.of('user').map((e) => e.text),
    ['Первое', 'Второе'],
  )
  await settled()
  assert.equal(t.socket().of('response.create').length, 1, 'one answer to both')
  assert.deepEqual(
    t.socket().answering!.context.map((i) => i.text),
    ['Первое', 'Второе'],
  )
})

test('speech before the answer is heard: a noise lets it go on, words take its place', async () => {
  const t = setup()
  await t.start()
  await t.ask('Который час?')
  t.socket().start()
  t.socket().speak('Полдень.', 300)
  await t.live.hear(200)
  assert.deepEqual(t.live.audio.given, [], 'not over the person')
  const noise = t.socket().stop()
  await t.live.hear(200)
  assert.deepEqual(t.live.audio.given, [], 'these may be words')
  t.socket().words(noise, '')
  assert.equal(t.live.audio.sounding(), true)
  t.socket().done()
  await t.live.hear(400)
  assert.deepEqual(t.said(), [['Полдень.', false]])

  await t.ask('А в Москве?')
  t.socket().start()
  t.socket().speak('Три часа.', 300)
  await t.live.hear(400)
  t.socket().end('Нет, в Париже.')
  await settled()
  t.socket().speak('Час.', 200)
  t.socket().done()
  await t.live.hear(400)
  assert.deepEqual(t.said().slice(1), [
    ['', true],
    ['Час.', false],
  ])
  assert.equal(t.of('barge-in').length, 0)
  assert.deepEqual(
    t.socket().memory.filter((m) => /часа/.test(m!)),
    [],
    'the model does not think it said that',
  )
  assert.deepEqual(t.live.errors, [])
})

test('words that are not written down: no answer, and the reason', async () => {
  const t = setup()
  await t.start()
  t.socket().start()
  await t.live.hear(200)
  const item_id = t.socket().stop()
  t.socket().say({
    type: 'conversation.item.input_audio_transcription.failed',
    item_id,
    error: { type: 'server_error', message: 'busy' },
  })
  assert.match(String(t.of('error')[0].error), /busy/)
  // Or nothing comes at all.
  t.socket().start()
  await t.live.hear(200)
  const late = t.socket().stop()
  await t.clock.advance(15_000)
  assert.match(String(t.of('error')[1].error), /no transcript/)
  t.socket().words(late, 'Поздно')
  assert.equal(t.of('user').length, 0)
  assert.equal(t.socket().of('response.create').length, 0)
  assert.deepEqual(t.socket().items, [])
  assert.equal(t.session.getSnapshot().status, 'listening')
})

test('an answer that never comes, or fails, ends the turn', async () => {
  const t = setup()
  await t.start()
  await t.ask('?')
  await t.clock.advance(30_100)
  assert.match(String(t.of('agent')[0].error), /no answer/)
  assert.equal(t.session.getSnapshot().status, 'listening')
  await t.ask('Ещё раз')
  t.socket().speak('Да', 300)
  t.socket().finish(t.socket().answering!, 'failed', {
    type: 'failed',
    error: { type: 'insufficient_quota', message: 'You have no quota.' },
  })
  await t.clock.advance(400)
  assert.match(String(t.of('agent')[1].error), /no quota/)
  assert.equal(t.of('agent')[1].spoken, 'Да')
  assert.equal(t.of('ended').length, 0)
  assert.deepEqual(t.live.errors, [])
})

test('an answer nobody asked for is cancelled, not heard, and calls nothing', async () => {
  const t = setup(find)
  await t.start()
  t.socket().take({ type: 'response.create', response: {} })
  const { answering } = t.socket()
  t.socket().speak('Кстати!', 300, answering)
  t.socket().call('c1', 'find', {}, answering)
  await settled()
  assert.equal(answering!.over, true)
  assert.deepEqual(t.live.audio.given, [])
  assert.equal(t.of('function-call').length, 0)
  assert.ok(!t.socket().items.some((i) => i.call_id))
})

test('what OpenAI refuses is told, and the session goes on', async () => {
  const t = setup()
  await t.start()
  t.socket().say({ type: 'error', error: { type: 'invalid_request_error', message: 'Bad.' } })
  assert.match(String(t.of('error')[0].error), /Bad/)
  await t.ask('?')
  t.socket().speak('Да.', 100)
  assert.equal(t.session.getSnapshot().status, 'speaking')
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
  const t = setup(find)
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
  t.session.sendFunctionResult('c1', 'Зелёный слон')
  await settled()
  assert.equal(t.socket().of('response.create').length, 2, 'not in the middle of an answer')
  t.socket().done()
  await t.clock.advance(400)
  assert.deepEqual(t.socket().answering!.context.at(-1), {
    id: t.socket().answering!.context.at(-1)!.id,
    type: 'function_call_output',
    call_id: 'c1',
    output: 'Зелёный слон',
  })
  t.socket().speak('Нашёл: Зелёный слон.', 500)
  t.socket().done()
  await t.clock.advance(600)
  assert.deepEqual(
    t.said().map(([spoken]) => spoken),
    ['Ищу.', 'Астана.', 'Нашёл: Зелёный слон.'],
  )
  assert.deepEqual(t.live.errors, [])
})

test('arguments that are not JSON are given as they are, a result as JSON', async () => {
  const t = setup(find)
  await t.start()
  await t.ask('?')
  t.socket().call('c1', 'find', '{"what": ')
  t.socket().call('c2', 'find', '')
  assert.deepEqual(
    t.of('function-call').map((e) => e.arguments),
    ['{"what": ', {}],
  )
  t.session.sendFunctionResult('c1', { error: 'bad' })
  t.session.sendFunctionResult('c1', 'twice')
  t.session.sendFunctionResult('unknown', 1)
  t.session.sendFunctionResult('c2', undefined)
  await settled()
  assert.deepEqual(
    t
      .socket()
      .of('conversation.item.create')
      .map((m) => m.item.output),
    ['{"error":"bad"}', 'null'],
  )
})

test('the scheduling of a result is chosen by function or by result', async () => {
  const t = setup({
    functions: [
      { name: 'log', scheduling: 'SILENT' },
      { name: 'alarm', scheduling: (out) => (out === 'fire' ? 'INTERRUPT' : 'SILENT') },
    ],
  })
  await t.start()
  await t.ask('?')
  t.socket().call('l', 'log')
  t.socket().call('a1', 'alarm')
  t.socket().call('a2', 'alarm')
  t.socket().speak('Долгая история', 2000)
  t.socket().done()
  await t.clock.advance(500)
  t.session.sendFunctionResult('l', { ok: true })
  t.session.sendFunctionResult('a1', 'quiet')
  await settled()
  assert.equal(t.live.audio.sounding(), true)
  t.session.sendFunctionResult('a2', 'fire')
  assert.equal(t.live.audio.sounding(), false)
  await settled()
  t.socket().speak('Пожар!', 300)
  t.socket().done()
  await t.clock.advance(400)
  assert.deepEqual(
    t.said().map(([, interrupted]) => interrupted),
    [true, false],
  )
  assert.equal(t.of('barge-in').length, 0)
  assert.equal(t.socket().of('response.create').length, 2)
  assert.deepEqual(t.live.errors, [])
})

test('a silent result waits for the next question', async () => {
  const t = setup({ functions: [{ name: 'log', scheduling: 'SILENT' }] })
  await t.start()
  await t.ask('?')
  t.socket().call('l', 'log')
  t.socket().done()
  t.session.sendFunctionResult('l', 'x')
  await t.clock.advance(1000)
  assert.equal(t.socket().of('response.create').length, 1)
  assert.equal(t.session.getSnapshot().status, 'listening')
  await t.ask('Что там?')
  assert.match(JSON.stringify(t.socket().answering!.context), /"output":"x"/)
})

const wait = { functions: [{ name: 'wait', behavior: 'BLOCKING' as const }, { name: 'find' }] }

test('a blocking function: the answer goes on with the result, in the same turn', async () => {
  // The result comes after the response that called, or before its end.
  for (const early of [false, true]) {
    const t = setup(wait)
    await t.start()
    await t.ask('Сколько?')
    t.socket().speak('Минуту.', 300)
    t.socket().call('w', 'wait')
    if (early) t.session.sendFunctionResult('w', 42)
    t.socket().done()
    await t.clock.advance(40_000)
    if (!early) {
      assert.equal(t.of('agent').length, 0, 'it is not over')
      t.session.sendFunctionResult('w', 42)
      await settled()
    }
    if (t.socket().answering) {
      t.socket().speak('Сорок два.', 400)
      t.socket().done()
    }
    await t.clock.advance(1000)
    if (!early) assert.deepEqual(t.said(), [['Минуту. Сорок два.', false]])
    else assert.equal(t.socket().of('response.create').length, 2)
    assert.deepEqual(t.live.errors, [])
    t.session.dispose()
  }
})

test('a blocking function whose answer broke off: its result is told after it', async () => {
  for (const lost of [true, false]) {
    const t = setup(wait)
    await t.start()
    await t.ask('Сколько?')
    t.socket().speak('Минуту, пожалуйста, я смотрю', 2000)
    t.socket().call('w', 'wait')
    if (lost) t.socket().drop(1006)
    else t.socket().finish(t.socket().answering!, 'incomplete', { reason: 'max_output_tokens' })
    await t.clock.advance(500)
    t.session.sendFunctionResult('w', 42)
    await t.clock.advance(2000)
    assert.equal(t.of('agent').length, 1)
    assert.match(JSON.stringify(t.socket().answering!.context), /"output":"42"/)
    t.socket().speak('Сорок два.', 300)
    t.socket().done()
    await t.clock.advance(400)
    assert.deepEqual(t.said()[1], ['Сорок два.', false])
    assert.deepEqual(t.live.errors, [])
    t.session.dispose()
  }
})

test('a connection lost after a blocking function’s result: the result is told all the same', async () => {
  // Before anything of the answer, its first words heard or not; and right after a second call.
  for (const [wordsMs, waitMs] of [
    [200, 500],
    [3000, 100],
    [0, 100],
  ]) {
    const t = setup(wait)
    await t.start()
    await t.ask('Сколько?')
    if (wordsMs) t.socket().speak('Минуту.', wordsMs)
    t.socket().call('w', 'wait')
    t.socket().done()
    await t.clock.advance(waitMs)
    t.session.sendFunctionResult('w', 42)
    await settled()
    assert.ok(t.socket().answering)
    t.socket().drop(1006)
    await t.live.hear(4000)
    const { answering } = t.socket()
    assert.ok(answering, `${wordsMs}: it is asked for again`)
    assert.match(JSON.stringify(answering.context), /"output":"42"/)
    t.socket().speak('Сорок два.', 300)
    t.socket().done()
    await t.clock.advance(1000)
    assert.deepEqual(t.said(), [...(wordsMs ? [['Минуту.', false]] : []), ['Сорок два.', false]])
    assert.equal(t.of('function-call').length, 1)
    assert.deepEqual(t.live.errors, [])
    t.session.dispose()
  }
})

test('a result that comes before the end of the answer that called: told though the connection is lost', async () => {
  // The words before the call: none, heard to the end, still being said.
  for (const [wordsMs, waitMs] of [
    [0, 0],
    [200, 500],
    [3000, 100],
  ]) {
    const t = setup(wait)
    await t.start()
    await t.ask('Сколько?')
    if (wordsMs) t.socket().speak('Минуту.', wordsMs)
    t.socket().call('w', 'wait')
    t.session.sendFunctionResult('w', 42)
    await t.clock.advance(waitMs)
    t.socket().drop(1006)
    await t.live.hear(4000)
    assert.equal(t.socket().of('response.create').length, 1, `${wordsMs}`)
    assert.equal(t.socket().of('response.cancel').length, 0)
    assert.match(JSON.stringify(t.socket().answering!.context), /"output":"42"/)
    t.socket().speak('Сорок два.', 300)
    t.socket().done()
    await t.clock.advance(1000)
    assert.deepEqual(t.said().at(-1), ['Сорок два.', false])
    assert.deepEqual(t.live.errors, [])
    t.session.dispose()
  }
})

test('a noise while the agent is silent takes nothing back; words do', async () => {
  // The function still runs; its result is sent and the answer to it has not begun.
  for (const sent of [false, true]) {
    for (const words of ['', 'Нет, стой']) {
      const t = setup(wait)
      await t.start()
      await t.ask('Сколько?')
      t.socket().speak('Минуту.', 300)
      t.socket().call('w', 'wait')
      t.socket().done()
      // Right after its last sound, and long after.
      await t.clock.advance(sent ? 400 : 1000)
      if (sent) {
        t.session.sendFunctionResult('w', 42)
        await settled()
      }
      t.socket().start()
      assert.equal(t.session.getSnapshot().status, 'thinking')
      await t.live.hear(400)
      t.socket().end(words)
      await settled()
      assert.equal(t.of('barge-in').length, 0)
      assert.equal(t.of('function-call-cancelled').length, words && !sent ? 1 : 0)
      if (words) {
        assert.deepEqual(t.said(), [['Минуту.', true]])
        assert.ok(t.socket().memory.includes(words))
      } else {
        assert.equal(t.of('agent').length, 0)
        if (!sent) t.session.sendFunctionResult('w', 42)
        await settled()
        t.socket().speak('Сорок два.', 300)
        t.socket().done()
        await t.clock.advance(1000)
        assert.deepEqual(t.said(), [['Минуту. Сорок два.', false]])
      }
      assert.deepEqual(t.live.errors, [])
      t.session.dispose()
    }
  }
})

test('what the host says ends, though a noise or a question comes before its end is known', async () => {
  for (const how of ['noise', 'question']) {
    const t = setup()
    await t.start()
    let first: unknown
    void t.session.say('Всё готово').then((said) => (first = said))
    const second = t.session.say('Пока')
    await settled()
    // The second is read before the first has ended, and waits for it.
    const [reading, next] = t.socket().responses
    t.socket().speak('Всё готово', 300, reading)
    t.socket().speak('Пока', 300, next)
    t.socket().done(next)
    await t.clock.advance(400)
    if (how === 'noise') await t.ask('')
    else {
      void t.session.requestApproval({ id: 'a', question: 'Удалить?' })
      await t.clock.advance(100)
    }
    assert.equal(first, undefined, 'more of it may come')
    t.socket().done(reading)
    await settled()
    assert.deepEqual(first, { completed: true, spoken: 'Всё готово' }, how)
    if (how === 'question') t.session.cancelApproval('a')
    await t.clock.advance(1000)
    assert.deepEqual(await second, { completed: true, spoken: 'Пока' })
    t.session.dispose()
  }
})

test('speech in the very moment after the last sound: the answer was said', async () => {
  const t = setup()
  await t.start()
  await t.ask('?')
  t.socket().speak('Готово.', 498)
  await t.clock.advance(495)
  t.socket().done()
  await t.clock.advance(4)
  assert.deepEqual(t.said(), [])
  t.socket().start()
  assert.deepEqual(t.said(), [['Готово.', false]])
})

test('a noise in a hesitation of the model lets it go on', async () => {
  const t = setup()
  await t.start()
  await t.ask('?')
  t.socket().speak('Сейчас', 400)
  // Its last sound was a moment ago.
  await t.clock.advance(450)
  t.socket().start()
  assert.notEqual(t.session.getSnapshot().status, 'speaking')
  t.socket().speak(' скажу.', 400)
  await t.live.hear(500)
  assert.notEqual(t.session.getSnapshot().status, 'speaking', 'not over the person')
  t.socket().end('')
  await settled()
  t.socket().done()
  await t.clock.advance(500)
  assert.deepEqual(t.said(), [['Сейчас скажу.', false]])
})

test('words without a sound of them when the connection is lost are asked for again', async () => {
  // Of an answer, and of what goes on with a result: that turn ends at once, not later.
  for (const result of [false, true]) {
    const t = setup(wait)
    await t.start()
    await t.ask('Сколько?')
    if (result) {
      t.socket().speak('Минуту.', 200)
      t.socket().call('w', 'wait')
      t.socket().done()
      await t.clock.advance(400)
      t.session.sendFunctionResult('w', 42)
      await settled()
    }
    t.socket().speak('Сорок', 0)
    // An empty piece is no sound.
    const { id: response_id, item } = t.socket().answering!
    t.socket().say({
      type: 'response.output_audio.delta',
      response_id,
      item_id: item!.id,
      delta: '',
    })
    t.socket().drop(1006)
    await settled()
    assert.deepEqual(t.said(), result ? [['Минуту.', false]] : [])
    await t.live.hear(4000)
    t.socket().speak('Сорок два.', 300)
    t.socket().done()
    await t.clock.advance(1000)
    assert.deepEqual(t.said().at(-1), ['Сорок два.', false])
    assert.equal(t.of('agent').at(-1)!.text, 'Сорок два.')
    assert.deepEqual(t.live.errors, [])
    t.session.dispose()
  }
})

test('a call of an answer the connection was lost in is made once, and not asked for again', async () => {
  const t = setup(find)
  await t.start()
  await t.ask('Удали это')
  t.socket().start()
  t.socket().call('c1', 'find')
  t.socket().drop(1006)
  await t.live.hear(4000)
  assert.equal(t.of('function-call').length, 1)
  assert.equal(t.socket().of('response.create').length, 0)
  t.session.sendFunctionResult('c1', 'x')
  await settled()
  assert.equal(t.socket().of('response.create').length, 1)
  assert.deepEqual(t.live.errors, [])
  t.session.dispose()
})

test('guard: a noise that is heard again does not end the wait for the rest', async () => {
  const t = setup(find)
  await t.start()
  await t.ask('Удали это')
  t.socket().start()
  t.socket().call('c1', 'find')
  t.socket().done()
  await t.live.hear(400)
  t.socket().drop(1006)
  await t.live.hear(400)
  t.socket().start(700)
  t.socket().end('')
  await settled()
  assert.equal(t.of('function-call').length, 0)
  t.socket().start(100)
  t.socket().end('Нет, стой!')
  await t.live.hear(4000)
  assert.equal(t.of('function-call').length, 0)
  t.session.dispose()
})

test('an answer to a result that fails before a word is an error, not silence', async () => {
  const t = setup(find)
  await t.start()
  await t.ask('Найди')
  t.socket().speak('Ищу.', 200)
  t.socket().call('c1', 'find')
  t.socket().done()
  await t.clock.advance(300)
  t.session.sendFunctionResult('c1', 'x')
  await settled()
  t.socket().finish(t.socket().answering!, 'failed', {
    type: 'failed',
    error: { type: 'insufficient_quota', message: 'You have no quota.' },
  })
  assert.match(String(t.of('error')[0]?.error), /no quota/)
  assert.equal(t.of('agent').length, 1)
  t.session.dispose()
})

test('a result is told after what the host said, whenever that reading ends', async () => {
  const t = setup(find)
  await t.start()
  await t.ask('Найди')
  t.socket().call('c1', 'find')
  t.socket().done()
  await settled()
  void t.session.say('Привет')
  await settled()
  const { reading } = t.socket()
  t.socket().speak('Привет', 300, reading)
  await t.clock.advance(400)
  t.session.sendFunctionResult('c1', 'x')
  // OpenAI tells of the end long after the last sound.
  await t.clock.advance(1000)
  assert.equal(t.socket().answering, undefined)
  t.socket().done(reading)
  await t.clock.advance(10)
  assert.ok(t.socket().answering)
  t.session.dispose()
})

test('a result spoken over before a word of it was heard is told after a noise', async () => {
  const t = setup(find)
  await t.start()
  await t.ask('Найди')
  t.socket().call('c1', 'find')
  t.socket().done()
  await settled()
  t.session.sendFunctionResult('c1', 'x')
  await settled()
  const first = t.socket().answering!
  t.socket().speak('Нашёл.', 300)
  t.socket().start()
  await t.live.hear(200)
  t.socket().end('')
  await t.clock.advance(100)
  const again = t.socket().answering!
  assert.ok(again && again !== first)
  // But not once the person wanted silence.
  t.session.interrupt()
  await t.clock.advance(1000)
  assert.equal(t.socket().answering, undefined)
  t.session.dispose()
})

test('a cancelled answer OpenAI never ends does not hold up the next for ever', async () => {
  const t = setup()
  await t.start()
  await t.ask('?')
  t.socket().speak('Да', 300)
  const { answering } = t.socket()
  t.socket().finish = () => {}
  t.session.interrupt()
  await t.ask('И это?')
  assert.equal(t.socket().of('response.create').length, 1)
  answering!.over = true
  await t.clock.advance(5100)
  assert.equal(t.socket().of('response.create').length, 2)
  t.session.dispose()
})

test('interrupt from the handler of one call: the next is not made', async () => {
  const t = setup(find)
  await t.start()
  await t.ask('Найди')
  t.socket().start()
  t.socket().call('c1', 'find')
  t.socket().call('c2', 'find')
  t.socket().done()
  const push = t.events.push.bind(t.events)
  t.events.push = (e) => {
    const { length } = t.events
    push(e)
    if (e.type === 'function-call') t.session.interrupt()
    return length + 1
  }
  t.socket().end('')
  await settled()
  assert.deepEqual(
    t.of('function-call').map((c) => c.id),
    ['c1'],
  )
  assert.ok(!t.socket().items.some((i) => i.call_id === 'c2'), 'the model did not call it')
  t.session.dispose()
})

test('a blocking call is taken back when the person goes on; a late result is nothing', async () => {
  const t = setup(wait)
  await t.start()
  await t.ask('?')
  t.socket().call('w', 'wait')
  t.socket().done()
  await t.ask('Неважно. Который час?')
  assert.deepEqual(t.of('function-call-cancelled'), [{ type: 'function-call-cancelled', id: 'w' }])
  t.session.sendFunctionResult('w', 'late')
  await settled()
  assert.match(t.socket().items.find((i) => i.output)!.output!, /Cancelled/)
  assert.equal(t.socket().items.filter((i) => i.output).length, 1, 'no call is left without one')
  t.socket().speak('Полдень.', 300)
  t.socket().done()
  await t.clock.advance(400)
  assert.deepEqual(t.said(), [
    ['', true],
    ['Полдень.', false],
  ])
})

test('guard: a call made while the person speaks waits for their words', async () => {
  for (const text of ['Нет, стой!', '']) {
    const t = setup(wait)
    await t.start()
    await t.ask('Удали это')
    t.socket().start()
    t.socket().call('c1', 'wait')
    t.socket().done()
    await t.live.hear(400)
    assert.equal(t.of('function-call').length, 0)
    t.socket().end(text)
    await settled()
    assert.equal(t.of('function-call').length, text ? 0 : 1)
    if (text) assert.ok(!t.socket().items.some((i) => i.call_id), 'the model did not call it')
    else {
      t.session.sendFunctionResult('c1', 1)
      await settled()
      t.socket().speak('Готово.', 300)
      t.socket().done()
      await t.clock.advance(400)
      assert.deepEqual(t.said(), [['Готово.', false]])
    }
    assert.deepEqual(t.live.errors, [])
    t.session.dispose()
  }
})

test('guard: a call waits for words the connection was lost in', async () => {
  for (const text of ['Нет, стой!', undefined]) {
    const t = setup(find)
    await t.start()
    await t.ask('Удали это')
    t.socket().start()
    t.socket().call('c1', 'find')
    t.socket().done()
    await t.live.hear(400)
    t.socket().drop(1006)
    await t.live.hear(1000)
    assert.equal(t.of('function-call').length, 0)
    if (text) {
      t.socket().start(1000)
      await t.live.hear(3000)
      assert.equal(t.of('function-call').length, 0, 'however long they speak')
      t.socket().end(text)
      await settled()
      assert.equal(t.of('function-call').length, 0)
      assert.ok(!t.socket().items.some((i) => i.call_id))
    } else {
      // It was no speech after all.
      await t.live.hear(2500)
      assert.equal(t.of('function-call').length, 1)
      t.session.sendFunctionResult('c1', 'x')
      await settled()
      assert.match(JSON.stringify(t.socket().answering!.context), /"output":"x"/)
    }
    assert.deepEqual(t.live.errors, [])
    t.session.dispose()
  }
})

test('guard: a call made at once on a new connection waits for what is heard again', async () => {
  const t = setup(find)
  await t.start()
  await t.ask('Удали это')
  t.socket().start()
  await t.live.hear(200)
  t.socket().drop(1006)
  await t.live.hear(200)
  // Asked again, and it calls before OpenAI tells of the speech.
  t.socket().call('c1', 'find')
  t.socket().done()
  assert.equal(t.of('function-call').length, 0)
  t.socket().start(400)
  t.socket().end('Нет, стой!')
  await t.live.hear(4000)
  assert.equal(t.of('function-call').length, 0)
  assert.deepEqual(t.live.errors, [])
  t.session.dispose()
})

test('guard: every lost connection has its own wait for what is heard again', async () => {
  const t = setup(find)
  await t.start()
  await t.ask('Удали это')
  t.socket().start()
  t.socket().call('c1', 'find')
  t.socket().done()
  await t.live.hear(400)
  for (let i = 0; i < 2; i++) {
    t.socket().drop(1006)
    await t.live.hear(2600)
    assert.equal(t.of('function-call').length, 0)
  }
  await t.live.hear(1500)
  assert.equal(t.of('function-call').length, 1)
  t.session.dispose()
})

test('two blocking calls, one answered at once: the answer goes on with both results', async () => {
  const t = setup(wait)
  await t.start()
  await t.ask('Сколько?')
  t.socket().start()
  t.socket().call('w1', 'wait')
  t.socket().call('w2', 'wait')
  t.socket().done()
  const push = t.events.push.bind(t.events)
  t.events.push = (...e) => {
    const length = push(...e)
    if (e[0].type === 'function-call' && e[0].id === 'w1') t.session.sendFunctionResult('w1', 1)
    return length
  }
  t.socket().end('')
  await t.clock.advance(1000)
  assert.equal(t.of('function-call').length, 2)
  assert.equal(t.socket().of('response.create').length, 1)
  t.session.sendFunctionResult('w2', 2)
  await settled()
  assert.equal(t.socket().answering!.context.filter((i) => i.output).length, 2)
  assert.deepEqual(t.live.errors, [])
  t.session.dispose()
})

test('the words of both are shown as they come', async () => {
  const partials: string[] = []
  const t = setup({}, { onPartial: (p) => partials.push(`${p.from}: ${p.text}`) })
  await t.start()
  await t.ask('Почему небо голубое?')
  t.socket().speak('Из-за ', 200)
  t.socket().speak('света.', 200)
  t.socket().done()
  await t.clock.advance(1000)
  assert.deepEqual(partials, [
    'user: Почему',
    'user: Почему небо',
    'user: Почему небо голубое?',
    'agent: Из-за ',
    'agent: Из-за света.',
  ])
  t.session.dispose()
})

test('words that are not of who is speaking now are not shown', async () => {
  const { clock, live, transport, seen } = bare()
  await transport.open(seen.handlers, { echoGuardMs: 250 })
  await live.hear(1000)
  const socket = live.sockets.at(-1)!
  const delta = (item_id: string, text: string) =>
    socket.say({
      type: 'conversation.item.input_audio_transcription.delta',
      item_id,
      delta: text,
    })
  socket.start()
  await live.hear(400)
  const item = socket.stop()
  delta(item, 'раз ')
  delta(item, '')
  socket.words(item, 'Раз два.')
  delta(item, 'ещё')
  assert.deepEqual(seen.user, ['раз', 'раз Раз', 'раз Раз два.'])
  transport.respond('Раз два.')
  await settled()
  const answer = socket.answering!
  socket.speak('Три ', 200, answer)
  transport.interrupt()
  socket.speak('четыре.', 200, answer)
  await clock.advance(1000)
  assert.deepEqual(seen.agent, ['Три '])
  transport.close()
})

// ── the host's own words ──

const QUESTION = 'Отправить отчёт Ивану?'
const yes = { approvals: { read: async () => 'allow' as const } }

/** The model reads a text of the host's as `said`. */
const read = async (t: T, said = QUESTION, ms = 1000) => {
  await settled()
  const { reading } = t.socket()
  t.socket().speak(said, ms, reading)
  t.socket().done(reading)
  await settled()
  return reading!
}
const approve = async (t: T) => {
  let result: VoiceApprovalResult | undefined
  void t.session.requestApproval({ id: 'a', question: QUESTION }).then((r) => (result = r))
  await read(t)
  return () => result
}

test('a question is read outside the conversation, and the model told of it', async () => {
  const t = setup(find, yes)
  await t.start()
  const result = t.session.requestApproval({ id: 'a', question: QUESTION })
  const { request } = await read(t)
  assert.equal(request.conversation, 'none')
  assert.deepEqual(request.tools, [])
  assert.equal(request.input[0].content[0].text, `<text>${QUESTION}</text>`)
  assert.equal(t.session.getSnapshot().status, 'speaking')
  await t.live.hear(1040)
  assert.equal(t.session.getSnapshot().approval?.waiting, true)
  assert.match(t.socket().memory.join(), /asked the person aloud.*Отправить отчёт Ивану/)
  await t.live.hear(800)
  await t.reply('Да, отправляй.')
  assert.deepEqual(await result, {
    id: 'a',
    decision: 'allow',
    reason: 'spoken',
    reply: 'Да, отправляй.',
  })
})

test('guard: a reply for approval is not given to the model, which forgets the sound of it', async () => {
  const t = setup(find, yes)
  await t.start()
  const result = await approve(t)
  await t.live.hear(1840)
  await t.reply('Да')
  assert.equal(result()?.decision, 'allow')
  assert.equal(t.socket().of('response.create').length, 1, 'only the reading')
  assert.doesNotMatch(t.socket().memory.join(), /Да/)
  await t.ask('Который час?')
  assert.deepEqual(
    t
      .socket()
      .answering!.context.filter((i) => i.role === 'user')
      .map((i) => i.text),
    ['Который час?'],
  )
})

test('guard: nothing is asked of the model while a reply for approval is not settled', async () => {
  // A blocking function: its answer goes on as soon as it may, held or not.
  const t = setup(wait, yes)
  await t.start()
  await t.ask('Найди')
  t.socket().call('c1', 'wait')
  t.socket().done()
  await settled()
  const result = await approve(t)
  await t.live.hear(1840)
  t.socket().start()
  await t.live.hear(200)
  const item = t.socket().stop()
  t.session.sendFunctionResult('c1', 'x')
  await t.live.hear(200)
  assert.equal(t.socket().answering, undefined)
  t.socket().words(item, 'Да')
  await t.clock.advance(1000)
  assert.equal(result()?.decision, 'allow')
  assert.match(JSON.stringify(t.socket().answering!.context), /"output":"x"/)
  assert.doesNotMatch(JSON.stringify(t.socket().answering!.context), /Да|sound/)
})

test('guard: an answer begun with words nobody released yet is made again without them', async () => {
  const t = setup(wait, yes)
  await t.start()
  await t.ask('Найди')
  t.socket().call('c1', 'wait')
  t.socket().done()
  await settled()
  await approve(t)
  await t.live.hear(1840)
  // Asked for just before the server told of the speech, begun just after it.
  t.socket().lagMs = 50
  t.session.sendFunctionResult('c1', 'x')
  await t.clock.advance(1)
  t.socket().start()
  const item = t.socket().stop()
  // What it says and calls before it can be stopped.
  const { take } = t.socket()
  t.socket().take = () => {}
  await t.clock.advance(60)
  const { length } = t.live.audio.given
  t.socket().speak('Отправляю.', 300)
  t.socket().call('c2', 'find')
  assert.equal(t.of('function-call').length, 1)
  t.socket().take = take
  t.socket().finish(t.socket().answering!, 'cancelled')
  const overheard = t.socket().responses.at(-1)!
  assert.match(JSON.stringify(overheard.context), /sound/)
  t.socket().words(item, 'Да')
  await t.clock.advance(1000)
  assert.equal(t.live.audio.given.length, length)
  assert.equal(t.socket().of('response.cancel').at(-1)!.response_id, overheard.id)
  assert.notEqual(t.socket().answering, undefined)
  assert.doesNotMatch(JSON.stringify(t.socket().answering!.context), /Да|sound/)
  assert.deepEqual(t.said(), [], 'one turn, not over yet')
  t.session.dispose()
})

test('guard: speech that may have begun under the question is no yes', async () => {
  // Noticed 200 ms after its end; 300 ms before that belong to it.
  for (const [after, late] of [
    [200, false],
    [1000, true],
  ] as const) {
    const t = setup({}, yes)
    await t.start()
    const result = await approve(t)
    await t.live.hear(1000 + after)
    if (late) await t.live.hearLate(400)
    // OpenAI heard it begin long ago, only the page was told late.
    t.socket().start(late ? 1200 : 0)
    await t.live.hear(200)
    t.socket().end('Да')
    await t.clock.advance(900)
    assert.equal(result(), undefined, `${after} ms`)
    t.session.dispose()
  }
})

test('guard: speech is dated back though OpenAI is asked not to look back', async () => {
  const t = setup({ turnDetection: { prefixMs: 0 } }, yes)
  await t.start()
  const result = await approve(t)
  await t.live.hear(1000 + 440)
  t.socket().say({
    type: 'input_audio_buffer.speech_started',
    audio_start_ms: t.socket().audioMs,
    item_id: 'speech',
  })
  t.socket().speech = 'speech'
  await t.live.hear(200)
  t.socket().end('Да')
  await t.clock.advance(900)
  // 440 ms after the question, less 300, is inside the echo's time.
  assert.equal(result(), undefined)
  t.session.dispose()
})

test('guard: a page that was busy does not make an old word a new one', async () => {
  const t = setup({}, yes)
  await t.start()
  const result = await approve(t)
  // The person spoke under the question; the page got all of the sound in one go, much later.
  await t.live.hearLate(3000)
  t.socket().start(2600)
  t.socket().end('Да')
  await t.clock.advance(900)
  assert.equal(result(), undefined)
  t.session.dispose()
})

test('guard: words of speech OpenAI did not announce are as old as they can be', async () => {
  const t = setup({}, yes)
  await t.start()
  const result = await approve(t)
  await t.live.hear(3000)
  t.socket().items.push({ id: 'speech', type: 'message', role: 'user' })
  t.socket().words('speech', 'Да')
  await t.clock.advance(900)
  assert.equal(result(), undefined)
  t.session.dispose()
})

test('guard: a question of which only empty sound came was not said: a yes to it is none', async () => {
  let replies = 0
  const read = async () => (replies++ ? 'allow' : 'unclear') as 'allow' | 'unclear'
  const t = setup({}, { approvals: { read } })
  await t.start()
  // The first asking is heard, and its reply is unclear.
  const result = await approve(t)
  await t.live.hear(1840)
  await t.reply('Ну...')
  const given = t.live.audio.given.length
  for (let i = 0; i < 3; i++) {
    const { reading } = t.socket()
    assert.ok(reading, 'it is read again')
    t.socket().speak(QUESTION, 0, reading)
    t.socket().say({
      type: 'response.output_audio.delta',
      response_id: reading.id,
      item_id: reading.item!.id,
      delta: '',
    })
    t.socket().done(reading)
    await settled()
  }
  await t.live.hear(1000)
  await t.reply('Да')
  await t.clock.advance(60_000)
  assert.equal(t.live.audio.given.length, given)
  assert.equal(result()?.decision, 'deny')
})

test('guard: a question read otherwise than written is not heard, and refused', async () => {
  const t = setup({}, yes)
  await t.start()
  const result = t.session.requestApproval({ id: 'a', question: QUESTION })
  for (let i = 0; i < 3; i++) await read(t, 'Отправить отчёт Петру?')
  await t.clock.advance(1000)
  assert.deepEqual(t.live.audio.given, [])
  assert.notEqual((await result).decision, 'allow')
})

/** Whether `text` counts as said when the model reads it as `said`, and how often it was asked. */
const readAs = async (text: string, said: string) => {
  const t = setup({}, yes)
  await t.start()
  let spoken: SpokenText | undefined
  let tries = 0
  void t.session.say(text).then((s) => (spoken = s))
  await settled()
  while (!spoken && t.socket().reading && tries < 3) {
    tries++
    await read(t, said, 400)
    await t.clock.advance(500)
  }
  await t.clock.advance(2000)
  t.session.dispose()
  return { completed: spoken?.completed, tries }
}

test('a transcript that differs in punctuation alone is the text, read once', async () => {
  for (const [text, said] of [
    ['Send it?', 'send it.'],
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
    ['Send the report, Ann.', 'Send the report, Dan.'],
  ])
    assert.equal((await readAs(text, said)).completed, false, said)
})

test('guard: a question is held to its text before a sound of it is heard', async () => {
  const t = setup({}, yes)
  await t.start()
  void t.session.requestApproval({ id: 'a', question: QUESTION })
  await settled()
  t.socket().speak('Отправить отчёт', 600, t.socket().reading)
  await t.clock.advance(100)
  assert.deepEqual(t.live.audio.given, [])
  t.socket().speak(' Ивану?', 400, t.socket().reading)
  t.socket().done(t.socket().reading)
  assert.equal(t.live.audio.sounding(), true)
  t.session.dispose()
})

test('a question for approval waits until the person has finished', async () => {
  const t = setup({}, yes)
  await t.start()
  t.socket().start()
  await approve(t)
  await t.live.hear(200)
  assert.deepEqual(t.live.audio.given, [])
  t.socket().end('')
  assert.equal(t.live.audio.sounding(), true)
  t.session.dispose()
})

test('a reading that fails or stays silent is tried again, and given up', async () => {
  const t = setup()
  await t.start()
  const said = t.session.say('Привет')
  await settled()
  t.socket().finish(t.socket().reading!, 'failed', { error: { message: 'busy' } })
  await settled()
  await t.clock.advance(8100)
  assert.equal(t.socket().responses.filter((r) => !r.over).length, 1, 'the silent one is cancelled')
  await t.clock.advance(8100)
  assert.equal((await said).completed, false)
  assert.equal(t.socket().responses.length, 3)
  assert.match(String(t.of('error')[0].error), /did not read/)
  assert.deepEqual(t.live.errors, [])
})

test('the answer under way waits for an approval, from a pause in it to its end', async () => {
  const t = setup({}, yes)
  await t.start()
  await t.ask('Расскажи')
  t.socket().speak('Начало', 700)
  t.socket().speak('', 200, t.socket().answering, false)
  t.socket().speak(' и конец.', 1000)
  t.socket().done()
  await t.clock.advance(300)
  const result = t.session.requestApproval({ id: 'a', question: QUESTION })
  await t.clock.advance(300)
  assert.equal(t.live.audio.sounding(), true, 'not cut in the middle of a word')
  await t.clock.advance(250)
  assert.equal(t.live.audio.sounding(), false, 'stopped in the pause')
  await read(t)
  await t.live.hear(1840)
  await t.reply('Да')
  await result
  await t.clock.advance(1300)
  assert.deepEqual(t.said(), [['Начало и конец.', false]])
  assert.equal(t.of('barge-in').length, 0)
})

test('with synthesize the host’s own speech is heard, and the model reads nothing', async () => {
  const t = setup({ synthesize: async (text) => new Blob([text.slice(0, 4)]) }, yes)
  await t.start()
  const said = t.session.say('Report')
  await settled()
  assert.deepEqual(t.live.audio.given, [4])
  await t.clock.advance(50)
  assert.deepEqual(await said, { completed: true, spoken: 'Report' })
  assert.equal(t.socket().responses.length, 0)
})

test('say waits for the answer, and is dropped when it is spoken over', async () => {
  const t = setup({ synthesize: async () => new Blob(['x'.repeat(1000)]) })
  await t.start()
  await t.ask('?')
  t.socket().speak('Ответ.', 200)
  const said = t.session.say('Один два три четыре')
  await t.clock.advance(100)
  const { length } = t.live.audio.given
  t.socket().done()
  await t.clock.advance(700)
  assert.deepEqual(t.live.audio.given.slice(length), [1000])
  t.socket().start()
  assert.deepEqual(await said, { completed: false, spoken: 'Один два' })
})

test('a source of several voices approves nothing', async () => {
  const t = setup({ source: 'other' }, yes)
  await t.start()
  const result = await approve(t)
  await t.live.hear(2000)
  await t.reply('Да')
  assert.equal(t.of('user')[0].source, 'other')
  await t.clock.advance(60_000)
  assert.equal(result()?.decision, 'deny')
})

// ── the life of the connection ──

test('a lost connection is made again, and told what was said', async () => {
  const t = setup(find)
  await t.start()
  await t.ask('Найди кофейню')
  t.socket().speak('Ищу.', 300)
  t.socket().call('c1', 'find', { a: 1 })
  t.socket().done()
  await t.clock.advance(400)
  const [first] = t.live.sockets
  t.live.refusals.push({ close: 1006 }, { close: 1011, reason: 'busy' })
  first.drop(1006)
  assert.equal(t.session.getSnapshot().reconnecting, true)
  assert.equal(t.session.getSnapshot().microphone, 'on')
  t.session.sendFunctionResult('c1', 'x')
  await t.live.hear(2000)
  assert.equal(t.live.sockets.length, 4, 'at once, after 0.5 s, after 1 s')
  assert.equal(t.session.getSnapshot().reconnecting, false)
  assert.equal(t.asked(), 4, 'a credential for every connection')
  const { context } = t.socket().answering!
  assert.deepEqual(
    context.map((i) => [i.type, i.role ?? i.call_id, i.text ?? i.output]),
    [
      ['message', 'user', 'Найди кофейню'],
      ['function_call', 'c1', undefined],
      ['message', 'assistant', 'Ищу.'],
      ['function_call_output', 'c1', 'x'],
    ],
  )
  assert.equal(t.of('error').length, 0)
  assert.deepEqual(t.live.errors, [])
  t.socket().speak('Нашёл.', 200)
  t.socket().done()
  await t.clock.advance(300)
  assert.equal(t.said().at(-1)![0], 'Нашёл.')
})

test('an answer the connection was lost in is said as far as it came; one not begun is asked for again', async () => {
  const t = setup()
  await t.start()
  await t.ask('Раз?')
  t.socket().speak('Начало', 500)
  t.socket().drop(1006)
  await t.clock.advance(600)
  assert.deepEqual(t.said(), [['Начало', true]])
  await t.ask('Два?')
  t.socket().drop(1006)
  await t.clock.advance(600)
  assert.deepEqual(
    t.socket().answering!.context.map((i) => i.text),
    ['Раз?', 'Начало', 'Два?'],
  )
  t.socket().speak('Да.', 200)
  t.socket().done()
  await t.clock.advance(300)
  assert.deepEqual(t.said()[1], ['Да.', false])
})

test('an answer that broke off: words whose sound never came were not said', async () => {
  const words = 'Встреча завтра в десять, потом обед с Иваном и звонок маме.'
  for (const how of ['lost', 'failed']) {
    const t = setup()
    await t.start()
    await t.ask('?')
    t.socket().speak(words, 600)
    if (how === 'lost') t.socket().drop(1006)
    else t.socket().finish(t.socket().answering!, 'failed', { type: 'failed' })
    await t.clock.advance(1000)
    assert.deepEqual(t.said(), [['Встреча', true]])
    if (how === 'lost') assert.deepEqual(t.socket().memory, ['?', 'Встреча'])
    else assert.match(t.socket().memory[1]!, /^600 ms of/)
    assert.deepEqual(t.live.errors, [])
    t.session.dispose()
  }
})

test('speech the connection was lost in is heard again', async () => {
  const t = setup()
  await t.start()
  t.socket().start()
  await t.live.hear(400)
  t.socket().drop(1006)
  assert.equal(t.session.getSnapshot().hearing, false)
  await t.live.hear(400)
  // 400 before, 300 of the server's looking back, 400 since.
  assert.ok(t.socket().audioMs >= 1100 && t.socket().audioMs <= 1200, `${t.socket().audioMs}`)
  t.socket().start(1000)
  t.socket().end('Который час?')
  assert.deepEqual(
    t.of('user').map((e) => e.text),
    ['Который час?'],
  )
  // Of a silence only the last moment is.
  await settled()
  t.socket().speak('', 10)
  t.socket().done()
  await t.live.hear(5000)
  t.socket().drop(1006)
  await t.clock.advance(600)
  assert.ok(t.socket().audioMs <= 5400, `${t.socket().audioMs}`)
})

test('guard: a reply the connection was lost in is dated as it was said', async () => {
  const t = setup({}, yes)
  await t.start()
  const result = await approve(t)
  await t.live.hear(800)
  t.socket().start()
  await t.live.hear(200)
  t.socket().drop(1006)
  await t.live.hear(4000)
  assert.equal(result()?.decision ?? 'none', 'none')
  t.socket().start(t.socket().audioMs)
  t.socket().end('Да')
  await t.clock.advance(900)
  assert.notEqual(result()?.decision, 'allow', 'begun under the question')
  t.session.dispose()
})

test('guard: speech a hanging connection never told of is heard again, and can only refuse', async () => {
  // Longer than is kept, all of it kept, and a reply of its own after a pause.
  for (const spokeMs of [12_000, 4000, 8000]) {
    const t = setup({}, yes)
    await t.start()
    const result = await approve(t)
    await t.live.hear(15_000)
    // They speak, and nothing comes from OpenAI any more.
    await t.live.hear(spokeMs)
    t.socket().drop(1006)
    await t.clock.advance(10)
    assert.ok(t.socket().audioMs >= 9000 && t.socket().audioMs <= 10_100)
    t.socket().start(Math.min(spokeMs, t.socket().audioMs))
    t.socket().end('отправляй')
    await t.clock.advance(900)
    assert.equal(result()?.decision, undefined)
    t.session.dispose()
  }
})

test('guard: speech that is not whole is not whole after a second loss either', async () => {
  const { clock, live, transport, seen } = bare()
  await transport.open(seen.handlers, { echoGuardMs: 250 })
  await live.hear(15_000)
  live.sockets.at(-1)!.drop(1006)
  await clock.advance(10)
  live.sockets.at(-1)!.start(5000)
  await live.hear(200)
  live.sockets.at(-1)!.drop(1006)
  await clock.advance(600)
  live.sockets.at(-1)!.start(live.sockets.at(-1)!.audioMs)
  live.sockets.at(-1)!.end('отправляй')
  assert.deepEqual(seen.heard, [
    ['', true],
    ['отправляй', true],
  ])
  transport.close()
})

test('guard: speech that lost its beginning can only refuse', async () => {
  const t = setup({}, yes)
  await t.start()
  const result = await approve(t)
  await t.live.hear(2000)
  t.socket().start()
  // More than is kept.
  await t.live.hear(62_000)
  t.socket().drop(1006)
  await t.clock.advance(10)
  t.socket().start(t.socket().audioMs)
  t.socket().end('да')
  await t.clock.advance(900)
  assert.notEqual(result()?.decision, 'allow')
  t.session.dispose()
})

test('guard: words that may lack some say so', async () => {
  const clock = fakeClock()
  const live = fakeRealtime(clock)
  const heard: [string, boolean | undefined][] = []
  const nothing = () => {}
  const transport = createOpenAIRealtimeTransport({
    credentials: async () => ({ apiKey: 'k' }),
    lang: 'en',
    WebSocket: live.WebSocket,
    createAudio: live.createAudio,
    now: clock.now,
    setTimer: clock.setTimer,
  })
  await transport.open({
    onUtteranceStart: nothing,
    onUtteranceEnd: nothing,
    onTranscript: (_, text, about) => void heard.push([text, about?.incomplete]),
    onAgentSpeech: nothing,
    onTurnStart: nothing,
    onTurnEnd: nothing,
    onFunctionCall: nothing,
    onFunctionCallCancelled: nothing,
    onBargeIn: nothing,
    onReconnecting: nothing,
    onError: nothing,
  })
  const socket = () => live.sockets.at(-1)!
  const say = async (text: string) => {
    socket().start()
    await live.hear(200)
    socket().end(text)
  }
  await live.hear(1000)
  await say('yes')
  await say('')
  // The connection was lost in the middle of it.
  socket().start()
  await live.hear(400)
  socket().drop(1006)
  await clock.advance(10)
  socket().start(socket().audioMs)
  socket().end('all of it')
  // More of it than is kept.
  await live.hear(1000)
  socket().start()
  await live.hear(62_000)
  socket().drop(1006)
  await clock.advance(10)
  socket().start(socket().audioMs)
  socket().end('the rest')
  await live.hear(3000)
  await say('no')
  transport.close()
  assert.deepEqual(heard, [
    ['yes', false],
    ['', true],
    ['', true],
    ['all of it', false],
    ['', true],
    ['the rest', true],
    ['no', false],
  ])
  assert.equal(clock.pending(), 0)
})

test('a long conversation is told from its end, no call without its result', async () => {
  const t = setup(find)
  await t.start()
  await t.ask('Начало')
  t.socket().call('old', 'find')
  t.socket().call('waits', 'find')
  t.socket().done()
  t.session.sendFunctionResult('old', 'x')
  await settled()
  t.socket().done()
  for (let i = 0; i < 9; i++) {
    await t.ask(`${i}`)
    t.socket().call(`c${i}`, 'find', { text: 'слово '.repeat(2000) })
    t.session.sendFunctionResult(`c${i}`, 'x')
    t.socket().done()
    await settled()
    t.socket().done()
    await settled()
  }
  t.socket().drop(1006)
  await t.clock.advance(10)
  const { items } = t.socket()
  const told = t
    .socket()
    .of('conversation.item.create')
    .map((m) => m.item)
  assert.ok(JSON.stringify(told).length < 61_000)
  assert.ok(!items.some((i) => i.text === 'Начало' || i.call_id === 'old'))
  assert.ok(items.some((i) => i.call_id === 'waits'))
  assert.equal(items.at(-1)!.call_id, 'c8')
  assert.equal(items.at(-1)!.output, 'x')
  assert.deepEqual(t.live.errors, [])
})

test('before OpenAI’s hour is over it changes over in a quiet moment', async () => {
  const t = setup({}, { silenceTimeoutMs: Infinity, maxDurationMs: Infinity } as never)
  await t.start()
  await t.clock.advance(54 * 60_000)
  await t.ask('?')
  t.socket().speak('Долгий ответ', 2 * 60_000)
  t.socket().done()
  await t.clock.advance(100_000)
  assert.equal(t.live.sockets.length, 1, 'not in the middle of an answer')
  await t.clock.advance(30_000)
  assert.equal(t.live.sockets.length, 2)
  assert.equal(t.live.sockets[0].closed, 1000)
  assert.equal(t.session.getSnapshot().reconnecting, false)
  assert.deepEqual(t.socket().memory, ['?', 'Долгий ответ'])
  // With no quiet moment, before the end all the same.
  await t.clock.advance(54 * 60_000)
  await t.ask('?')
  t.socket().speak('Очень долгий ответ', 10 * 60_000)
  await t.clock.advance(5 * 60_000)
  assert.equal(t.live.sockets.length, 3)
  assert.equal(t.live.audio.sounding(), true, 'what has come is still said')
  t.session.dispose()
})

test('an error OpenAI ends the session with for good is told, and it is not tried again', async () => {
  const t = setup()
  await t.start()
  t.socket().say({
    type: 'error',
    error: { type: 'invalid_request_error', code: 'policy', message: 'Not allowed.' },
  })
  t.socket().drop(1008)
  await t.clock.advance(1)
  assert.equal(t.live.sockets.length, 1)
  assert.match(String(t.of('ended')[0].error), /Not allowed/)
  assert.equal(t.clock.pending(), 0)
})

test('the end of OpenAI’s hour is no error', async () => {
  const t = setup()
  await t.start()
  t.socket().say({
    type: 'error',
    error: { type: 'invalid_request_error', code: 'session_expired', message: '60 minutes.' },
  })
  t.socket().drop(1001)
  await t.clock.advance(1)
  assert.equal(t.live.sockets.length, 2)
  assert.equal(t.of('error').length, 0)
})

test('it does not try for ever', async () => {
  const t = setup()
  await t.start()
  t.live.refusals.push(...Array.from({ length: 9 }, () => ({ close: 1011, reason: 'overload' })))
  t.socket().drop(1006)
  await t.clock.advance(30_000)
  assert.equal(t.live.sockets.length, 6)
  assert.match(String(t.of('ended')[0].error), /overload/)
  // Nor when each connection is lost as soon as it is made.
  const u = setup()
  await u.start()
  for (let i = 0; i < 9 && !u.of('ended').length; i++) {
    u.socket().drop(1006)
    await u.clock.advance(4000)
  }
  assert.equal(u.of('ended').length, 1)
})

// ── the end ──

test('stop closes the microphone, the sound and the connection at once; nothing late counts', async () => {
  const t = setup(find)
  await t.start()
  await t.ask('?')
  t.socket().speak('Первое второе третье', 1200)
  void t.session.say('Ещё')
  await t.clock.advance(1000)
  const socket = t.socket()
  const { onmessage, onclose } = socket
  t.session.stop()
  assert.equal(socket.closed, 1000)
  assert.equal(t.live.audio.closed, 1)
  assert.equal(t.live.audio.sounding(), false)
  assert.equal(t.clock.pending(), 0)
  assert.deepEqual(
    t.events.slice(-2).map((e) => e.type),
    ['agent', 'ended'],
  )
  const { length } = t.events
  const sent = socket.sent.length
  onmessage?.({
    data: JSON.stringify({ type: 'input_audio_buffer.speech_started', item_id: 'x' }),
  })
  onclose?.({ code: 1006, reason: '' })
  await t.live.hear(200)
  await t.clock.advance(30_000)
  assert.equal(t.events.length, length)
  assert.equal(socket.sent.length, sent)
  assert.equal(t.live.sockets.length, 1)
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

test('it can be started again, as a new conversation', async () => {
  const t = setup()
  await t.start()
  await t.ask('Секрет')
  t.session.stop()
  await t.session.start()
  assert.equal(t.live.sockets.length, 2)
  assert.deepEqual(t.socket().messages, [])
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

test('guard: the credential is in no event, error, snapshot or log', async () => {
  const logged: unknown[] = []
  const methods = ['log', 'info', 'warn', 'error', 'debug'] as const
  const before = methods.map((m) => console[m])
  for (const m of methods) console[m] = (...args: unknown[]) => void logged.push(...args)
  const seen: unknown[] = []
  try {
    for (const credential of [
      { apiKey: 'sk-proj-SECRETvalue0123456789' },
      { token: 'ek_SECRETvalue0123456789' },
      // A gateway's own, that looks like nothing.
      { token: 'SECRETvalue0123456789' },
    ]) {
      const value = 'token' in credential ? credential.token : credential.apiKey
      const quotes = [
        `bad key ${value}`,
        `bad key ${value.slice(0, 12)}`,
        `bad key '${value.slice(0, 8)}****6789'`,
        `protocol openai-insecure-api-key.${value}`,
        // Too little of it to know it by, but looking like one.
        'bad key sk-***6789',
      ]
      for (const quote of quotes) {
        const error = { type: 'server_error', code: `x ${value}`, message: quote }
        // Refused at the start...
        for (const refusal of [{ close: 1008, reason: quote }, { ...error }]) {
          const t = setup({ credentials: async () => credential })
          t.live.refusals.push(refusal)
          await t.session.start().catch((err) => seen.push(err))
          seen.push(t.events, t.session.getSnapshot())
        }
        // ... in the middle, and when it is made anew.
        const u = setup({ credentials: async () => credential })
        await u.start()
        u.socket().say({ type: 'error', error })
        await u.ask('?')
        u.socket().finish(u.socket().answering!, 'failed', { error })
        await u.clock.advance(10)
        u.live.refusals.push(...quotes.map((reason) => ({ close: 1008, reason })))
        u.socket().drop(1008, quote)
        u.live.refusals.push(...quotes.map((reason) => ({ close: 1008, reason })))
        await u.clock.advance(60_000)
        assert.equal(u.of('ended').length, 1)
        seen.push(u.events, u.session.getSnapshot(), u.session)
      }
      // A browser's error quotes the subprotocol it could not take.
      const v = setup({
        credentials: async () => credential,
        WebSocket: class {
          constructor(_: string, protocols: string[]) {
            throw new SyntaxError(`The subprotocol '${protocols[1]}' is invalid.`)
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
  assert.doesNotMatch(all, /SECRET|6789/)
})

test('the worklet gives 24 kHz', () => {
  assert.match(OPENAI_REALTIME_CAPTURE_WORKLET, /dd-openai-realtime-capture/)
  let Processor!: new () => { process(inputs: Float32Array[][]): boolean }
  const posted: number[] = []
  class AudioWorkletProcessor {
    port = { postMessage: (pcm: Int16Array) => void posted.push(pcm.length) }
  }
  new Function(
    'AudioWorkletProcessor',
    'registerProcessor',
    'sampleRate',
    OPENAI_REALTIME_CAPTURE_WORKLET,
  )(AudioWorkletProcessor, (_: string, p: typeof Processor) => (Processor = p), 48_000)
  const node = new Processor()
  for (let block = 0; block < 375; block++) node.process([[new Float32Array(128)]])
  assert.equal(posted[0], 960)
  assert.ok(posted.length >= 24 && posted.length <= 25)
})

// ── dying away ──

test('spoken over, the sound dies away, and is guarded against until it has', async () => {
  const t = setup()
  await t.start()
  await t.ask('Расскажи про чай')
  t.socket().speak('Чай пьют утром. ', 1000)
  t.socket().speak('Его заваривают кипятком.', 1000)
  await t.live.hear(1200, 3000)
  const before = t.socket().loudMs
  t.socket().start()
  assert.deepEqual(t.live.audio.fades, [150])
  assert.equal(t.live.audio.silences, 0, 'not cut off')
  // The first this long it is heard, its own sound is not sent - and it still sounds.
  await t.live.hear(120, 3000)
  assert.equal(t.socket().loudMs, before)
  await t.live.hear(200, 3000)
  assert.ok(t.socket().loudMs > before, 'after it, everything')
  t.session.dispose()
})

test('how long it dies away is the host’s, and interrupt stops at once', async () => {
  for (const [options, press, fades, silences] of [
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
    else t.socket().start()
    assert.deepEqual([t.live.audio.fades, t.live.audio.silences], [fades, silences])
    t.session.dispose()
  }
})

// ── what was not heard ──

const toldUnheard = (items: readonly (string | undefined)[]) =>
  items.filter((text) => /stopped before it was all said/.test(text ?? ''))

test('spoken over, the model is told what was not heard, before it answers the words', async () => {
  const t = setup()
  await t.start()
  await t.ask('Расскажи про чай')
  t.socket().speak('Чай пьют утром. ', 1000)
  t.socket().speak('Его заваривают кипятком.', 1000)
  await t.live.hear(1200)
  t.socket().start()
  await settled()
  assert.deepEqual(toldUnheard(t.socket().memory), [], 'a sound may be a noise')
  await t.live.hear(400)
  t.socket().end('Продолжай')
  await settled()
  const [note, ...more] = toldUnheard(t.socket().memory)
  assert.match(note!, /heard of it[^"]*"Чай пьют утром\."/)
  assert.match(note!, /did not hear the rest[^"]*"Его заваривают кипятком\."/)
  assert.deepEqual(more, [])
  const context = t.socket().answering!.context
  assert.equal(toldUnheard(context.map((i) => i.text)).length, 1, 'told when it is asked')
  // It quotes the model's own words, which may quote a mail: not the system's.
  assert.equal(context.find((i) => toldUnheard([i.text]).length)!.role, 'user')
  t.socket().speak('Его заваривают кипятком.', 400)
  t.socket().done()
  await t.clock.advance(500)
  await t.ask('Спасибо')
  assert.equal(toldUnheard(t.socket().memory).length, 1, 'once')
  t.session.dispose()
})

test('stopped by interrupt the model is told too; said to its end, it is told nothing', async () => {
  for (const press of [true, false]) {
    const t = setup()
    await t.start()
    await t.ask('Расскажи про чай')
    t.socket().speak('Чай пьют утром. ', 1000)
    t.socket().speak('Его заваривают кипятком.', 1000)
    if (press) {
      await t.live.hear(1200)
      t.session.interrupt()
    } else {
      t.socket().done()
      await t.live.hear(2600)
    }
    await t.ask('Дальше')
    assert.equal(toldUnheard(t.socket().memory).length, press ? 1 : 0)
    t.session.dispose()
  }
})

test('the chat’s language changes: the transcription is told, on the same connection', async () => {
  let lang = 'ru-RU'
  const t = setup({ lang: () => lang })
  await t.start()
  const before = t.socket().of('session.update').length
  lang = 'en-US'
  t.session.languageChanged()
  const updates = t.socket().of('session.update')
  assert.equal(updates.length, before + 1)
  assert.deepEqual(updates.at(-1)!.session, {
    type: 'realtime',
    audio: { input: { transcription: { model: 'gpt-transcribe', languages: ['en'] } } },
  })
  assert.equal(t.live.sockets.length, 1)
})
