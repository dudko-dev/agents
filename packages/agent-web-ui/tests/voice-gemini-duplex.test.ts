import assert from 'node:assert/strict'
import { inspect } from 'node:util'
import { test } from 'node:test'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import {
  createGeminiDuplexTransport,
  createVoiceSession,
  GEMINI_DUPLEX_PRICE,
  GeminiDuplexError,
  type GeminiDuplexTransportOptions,
  type SpokenText,
  type VoiceApprovalResult,
  type VoiceSessionEvent,
  type VoiceSessionOptions,
  type VoiceTurn,
  voiceProblemOf,
} from '../dist/voice-session.js'
import { fakeDuplex } from './helpers/gemini-duplex.ts'
import { fakeClock, settled } from './helpers/voice.ts'

const KEY = 'AIza+the/key-of-the-host'

const setup = (
  options: Partial<GeminiDuplexTransportOptions> = {},
  sessionOptions: Partial<VoiceSessionOptions> = {},
) => {
  const clock = fakeClock()
  const google = fakeDuplex(clock)
  const events: VoiceSessionEvent[] = []
  const states: string[] = []
  const asked: Record<string, any>[] = []
  const session = createVoiceSession({
    transport: createGeminiDuplexTransport({
      credentials: async (interaction) => {
        asked.push(interaction)
        return { apiKey: KEY }
      },
      lang: 'en-US',
      WebSocket: google.WebSocket,
      fetch: google.fetch,
      createAudio: google.createAudio,
      now: clock.now,
      setTimer: clock.setTimer,
      // Barge-in from the first word; the guard of the opening has its own test.
      openingGuardMs: 0,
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
  const socket = () => google.sockets.at(-1)!
  return {
    clock,
    google,
    events,
    states,
    session,
    socket,
    asked,
    of: <T extends VoiceSessionEvent['type']>(type: T) =>
      events.filter((e): e is Extract<VoiceSessionEvent, { type: T }> => e.type === type),
    async start() {
      await session.start()
      await google.quiet(1000)
    },
    /** The person says something, and falls silent until it is known to be all. */
    async ask(text: string) {
      await google.speech(400)
      if (text) socket().transcript('user', text)
      await google.quiet(1400)
    },
  }
}
type T = ReturnType<typeof setup>
const find = { functions: [{ name: 'find', parameters: { type: 'object' } }] }

// ── opening ──

test('nothing is opened, asked for or sent before start, and Google only after the microphone', async () => {
  const t = setup()
  await t.clock.advance(10_000)
  assert.deepEqual([t.google.audio.opened, t.asked.length, t.google.requests.length], [0, 0, 0])
  let allow!: () => void
  t.google.audio.wait(new Promise((resolve) => (allow = resolve)))
  const started = t.session.start()
  await settled()
  assert.equal(t.google.audio.opened, 1, 'in the tap itself')
  assert.equal(t.asked.length, 0)
  allow()
  await started
  assert.equal(t.google.sockets.length, 1)
  t.session.dispose()
  assert.equal(t.clock.pending(), 0)
})

test('the interaction is made with the key in a header, and joined with a token', async () => {
  const t = setup({
    ...find,
    voice: 'Kore',
    instructions: 'Be brief.',
    thinkingLevel: 'low',
  })
  await t.start()
  const [create, token] = t.google.requests
  assert.equal(create.path, '/v1beta/interactions')
  assert.deepEqual(create.body, {
    model: 'gemini-live-duplex-1',
    store: false,
    system_instruction: 'Be brief.',
    generation_config: {
      thinking_level: 'low',
      speech_config: [{ voice: 'Kore', language: 'en-US' }],
      audio_config: { input_stream: 'audio/pcm;rate=16000' },
    },
    tools: [{ type: 'function', name: 'find', parameters: { type: 'object' } }],
  })
  assert.deepEqual(t.asked, [create.body], 'the host is given the same')
  assert.deepEqual([create.key, token.key], [KEY, KEY])
  assert.match(token.path, /interaction-1\/auth_tokens$/)
  assert.equal(
    t.socket().url,
    'wss://generativelanguage.googleapis.com/v1beta/interactions/live?auth_token=auth_tokens%2Fsecret-of-interaction-1',
  )
  assert.deepEqual(t.socket().sent[0], { event_type: 'interaction.connect', id: 'interaction-1' })
  t.session.stop()
  assert.deepEqual(t.socket().events.at(-1), { event_type: 'interaction.complete' })
  assert.equal(t.socket().closed, 1000)
})

test('a server may make the interaction: the page then has a token only', async () => {
  let t!: T
  t = setup({
    credentials: async (body) => {
      const interactionId = t.google.make(body)
      return { interactionId, token: `auth_tokens/secret-of-${interactionId}` }
    },
  })
  await t.start()
  assert.equal(t.google.requests.length, 0)
  assert.equal(t.session.getSnapshot().microphone, 'on')
  t.session.dispose()
})

test('credentials that are none, or a token for no interaction, are said to be so', async () => {
  for (const given of [KEY, undefined, {}, { token: 'auth_tokens/x' }]) {
    const t = setup({ credentials: async () => given as never })
    await assert.rejects(t.session.start(), TypeError)
    assert.equal(t.google.sockets.length, 0)
  }
})

test('guard: a refused key ends it, and the request follows no redirect', async () => {
  const t = setup()
  t.google.refusals.push([403, `Key ${KEY} is not allowed`])
  await assert.rejects(t.session.start(), (err: GeminiDuplexError) => {
    assert.equal(err.code, 403)
    assert.doesNotMatch(inspect(err, { depth: 9 }), /AIza/)
    return true
  })
  const { init } = t.google.requests[0]
  assert.equal(init.redirect, 'error')
  assert.equal(init.credentials, 'omit')
  assert.equal(init.referrerPolicy, 'no-referrer')
  assert.equal(t.google.audio.closed, 1)
})

test('guard: a stop while the interaction is being made opens no connection', async () => {
  // The credential, the interaction, its token: stopped while each is waited for.
  for (const step of [0, 1, 2]) {
    let go!: () => void
    const waited = new Promise<void>((resolve) => (go = resolve))
    let asked = 0
    const t = setup({
      credentials: async () => {
        if (step === 0) await waited
        return { apiKey: KEY }
      },
      fetch: async (url, init) => {
        const answer = await t.google.fetch(url, init)
        if (++asked === step) await waited
        return answer
      },
    })
    const started = t.session.start()
    started.catch(() => {})
    await settled()
    t.session.stop()
    go()
    await assert.rejects(started)
    await settled()
    assert.equal(t.google.requests.length, step, 'nothing more is asked with the key')
    assert.equal(t.google.sockets.length, 0)
    assert.equal(t.clock.pending(), 0)
  }
})

// ── a conversation ──

test('the person asks, the model answers: words, sound and turns', async () => {
  const partial: string[] = []
  const t = setup({}, { onPartial: (p) => partial.push(`${p.from}: ${p.text}`) })
  await t.start()
  await t.google.speech(400)
  assert.equal(t.session.getSnapshot().hearing, true)
  const id = t.socket().transcript('user', 'What', 'interim')
  t.socket().words(id, 'What time ', 'final')
  t.socket().words(id, 'is', 'interim')
  t.socket().words(id, 'is it?', 'final')
  await t.google.quiet(1400)
  const [said] = t.of('user')
  assert.equal(said.text, 'What time is it?')
  const answer = t.socket().speak('It is', 1000)
  t.socket().words(answer, ' noon.')
  assert.equal(t.google.audio.sounding(), true)
  assert.equal(t.session.getSnapshot().status, 'speaking')
  await t.google.quiet(8900)
  assert.equal(t.of('agent').length, 0, 'open: a call may come yet')
  await t.google.quiet(200)
  const [turn] = t.of('agent')
  assert.deepEqual(
    [turn.text, turn.spoken, turn.interrupted],
    ['It is noon.', 'It is noon.', false],
  )
  assert.deepEqual(partial, [
    'user: What',
    'user: What time',
    'user: What time is',
    'user: What time is it?',
    'agent: It is',
    'agent: It is noon.',
  ])
  assert.equal(t.session.getSnapshot().status, 'listening')
  t.session.dispose()
})

test('the first sound of a conversation cannot be spoken over', async () => {
  const t = setup({ openingGuardMs: undefined })
  await t.start()
  await t.ask('Tell me about tea')
  t.socket().speak('Tea is drunk in the morning, with water just off the boil.', 6000)
  const before = t.socket().heard.loudMs
  await t.google.speech(2400)
  assert.equal(t.socket().heard.loudMs - before, 0, 'what the echo canceller let through')
  assert.equal(t.session.getSnapshot().hearing, false, 'nobody is taken to speak')
  await t.google.speech(600)
  assert.equal(t.socket().heard.loudMs - before, 480, 'after 2.5 s of it, everything')
  assert.equal(t.session.getSnapshot().hearing, true)
  t.session.dispose()
})

test('the time an answer stays open is the host’s, and more of it is the same answer', async () => {
  const t = setup({ turnEndMs: 2000 })
  await t.start()
  await t.ask('Look it up')
  t.socket().speak('One moment.', 500)
  await t.google.quiet(1500)
  t.socket().speak('Here it is.', 500)
  await t.google.quiet(2400)
  assert.equal(t.of('agent').length, 0)
  await t.google.quiet(200)
  assert.deepEqual(
    t.of('agent').map((e) => e.text),
    ['One moment. Here it is.'],
  )
  t.session.dispose()
})

test('the person’s next words end the answer before them', async () => {
  const t = setup()
  await t.start()
  await t.ask('Hello')
  t.socket().speak('Hello!', 300)
  await t.google.quiet(1000)
  await t.ask('What is new?')
  assert.deepEqual(
    t.events.filter((e) => e.type === 'user' || e.type === 'agent').map((e) => e.text),
    ['Hello', 'Hello!', 'What is new?'],
  )
  assert.equal(t.of('agent')[0].interrupted, false)
  assert.equal(t.of('barge-in').length, 0)
  t.session.dispose()
})

test('an answer that begins before the words are written down is told after them', async () => {
  const t = setup()
  await t.start()
  await t.google.speech(400)
  t.socket().transcript('user', 'What time is it?')
  t.socket().speak('Noon, I think.', 400)
  assert.equal(t.google.audio.sounding(), true, 'heard at once')
  assert.equal(t.session.getSnapshot().status, 'speaking')
  await t.google.quiet(1400)
  await t.google.quiet(9000)
  assert.deepEqual(
    t.events.filter((e) => e.type === 'user' || e.type === 'agent').map((e) => e.text),
    ['What time is it?', 'Noon, I think.'],
  )
  t.session.dispose()
})

test('words that come late do not cut the answer to them', async () => {
  for (const still of [true, false]) {
    const t = setup()
    await t.start()
    await t.google.speech(600)
    t.socket().speak('Noon, I think.', 4000)
    if (still) await t.google.speech(400)
    else await t.google.quiet(1000)
    t.socket().transcript('user', 'What time is it?')
    assert.equal(t.google.audio.sounding(), true)
    assert.equal(t.of('barge-in').length, 0)
    t.session.dispose()
  }
})

test('"yes" right after a question is an answer', async () => {
  for (const wordsFirst of [true, false]) {
    const t = setup()
    await t.start()
    await t.google.speech(600)
    if (wordsFirst) t.socket().transcript('user', 'Is it on?')
    await t.google.quiet(200)
    t.socket().speak('Yes.', 300)
    if (!wordsFirst) t.socket().transcript('user', 'Is it on?')
    await t.google.quiet(12_000)
    assert.deepEqual(
      t.events.filter((e) => e.type === 'user' || e.type === 'agent').map((e) => e.text),
      ['Is it on?', 'Yes.'],
    )
    t.session.dispose()
  }
})

test('an answer that goes on in the same transcript keeps its words', async () => {
  // After the person's thanks, after the time it stays open, after a cough in its pause.
  for (const between of ['thanks', 'time', 'cough'] as const) {
    const t = setup()
    await t.start()
    await t.ask('Tell me about it')
    const id = t.socket().speak('First of all, this.', 500)
    await t.google.quiet(800)
    if (between === 'thanks') await t.ask('Cool, thanks')
    if (between === 'time') await t.google.quiet(9000)
    if (between === 'cough') await t.google.speech(200)
    t.socket().words(id, ' Then that.')
    t.socket().sound(500)
    await t.google.quiet(14_000)
    assert.deepEqual(
      t.of('agent').map((e) => e.text),
      ['First of all, this.', 'Then that.'],
      between,
    )
    t.session.dispose()
  }
})

test('late words of an answer that was cut off are not told as heard', async () => {
  for (const by of ['words', 'interrupt'] as const) {
    const t = setup()
    await t.start()
    await t.ask('Tell me a story')
    const id = t.socket().speak('There was a king', 6000)
    await t.google.quiet(1000)
    if (by === 'interrupt') t.session.interrupt()
    await t.ask('What time is it?')
    t.socket().words(id, ' who had three daughters')
    await t.google.quiet(12_000)
    assert.deepEqual(
      t.of('agent').map((e) => [e.text, e.interrupted]),
      [['There was a king', true]],
    )
    t.session.dispose()
  }
})

test('words of an older transcript begin no answer', async () => {
  const t = setup({ turnEndMs: 500 })
  await t.start()
  const old = t.socket().speak('One.', 300)
  await t.google.quiet(2000)
  t.socket().speak('Two.', 300)
  await t.google.quiet(2000)
  t.socket().words(old, ' Late.')
  await t.google.quiet(2000)
  assert.deepEqual(
    t.of('agent').map((e) => e.text),
    ['One.', 'Two.'],
  )
  t.session.dispose()
})

test('the final words of a guess that was told are not told again', async () => {
  const t = setup()
  await t.start()
  await t.ask('What time is it?')
  const id = t.socket().speak('It is', 500)
  t.socket().words(id, ' nearly noo', 'interim')
  await t.google.quiet(1000)
  await t.ask('Thank you')
  t.socket().words(id, ' nearly noon.')
  t.socket().words(id, ' Anything else?')
  await t.google.quiet(12_000)
  assert.deepEqual(
    t.of('agent').map((e) => e.text),
    ['It is nearly noo', 'Anything else?'],
  )
  t.session.dispose()
})

test('the sound of an answer is let go with it', async () => {
  const t = setup({ turnEndMs: 100 })
  await t.start()
  setFlagsFromString('--expose-gc')
  const gc = runInNewContext('gc') as () => void
  gc()
  const before = process.memoryUsage().arrayBuffers
  for (let i = 0; i < 20; i++) {
    t.socket().speak('An answer', 20_000)
    await t.clock.advance(21_000)
    for (const s of t.google.sockets) s.sent.length = 0
  }
  assert.equal(t.of('agent').length, 20)
  t.google.audio.given.length = 0
  // On a busy machine memory comes back a little later.
  let kept = Infinity
  for (let i = 0; i < 50 && kept >= 5e6; i++) {
    await new Promise((resolve) => setTimeout(resolve, i && 20))
    gc()
    kept = process.memoryUsage().arrayBuffers - before
  }
  assert.ok(kept < 5e6, `${kept} of 19 MB`)
  t.session.dispose()
})

test('"mm-hm" and "yeah" of the model, said while the person speaks, are heard and no turn', async () => {
  const t = setup()
  await t.start()
  await t.google.speech(400)
  const id = t.socket().transcript('user', 'I have been thinking')
  t.socket().speak('Mm-hm.', 300)
  assert.equal(t.google.audio.sounding(), true)
  await t.google.speech(400)
  t.socket().speak('Yeah, right.', 300)
  t.socket().words(id, ' about it')
  await t.google.speech(400)
  await t.google.quiet(10_000)
  assert.equal(t.of('user').length, 1)
  assert.equal(t.of('agent').length, 0)
  t.session.dispose()
})

test('"mm-hm" alone, with nobody speaking, never becomes a turn', async () => {
  const t = setup()
  await t.start()
  t.socket().speak('Mm-hmm', 300)
  await t.google.quiet(10_000)
  assert.equal(t.of('agent').length, 0)
  assert.equal(t.session.getSnapshot().status, 'listening')
  t.session.dispose()
})

test('sound whose words never come is an answer all the same', async () => {
  const t = setup()
  await t.start()
  t.socket().sound(1000)
  t.socket().sound(1000)
  await t.google.quiet(11_000)
  assert.deepEqual(
    t.of('agent').map((e) => [e.text, e.interrupted]),
    [['', false]],
  )
  t.session.dispose()
})

test('the silence the model sends is not played, but for a pause', async () => {
  const t = setup()
  await t.start()
  t.socket().sound(500, false)
  assert.deepEqual(t.google.audio.given, [])
  t.socket().speak('Well', 300)
  for (let i = 0; i < 10; i++) t.socket().sound(200, false)
  assert.deepEqual(t.google.audio.given, [300, 200, 200])
  await t.google.quiet(8200)
  assert.equal(t.of('agent').length, 0)
  await t.google.quiet(400)
  assert.equal(t.of('agent').length, 1, 'silence keeps no answer open')
  t.session.dispose()
})

test('two transcripts of one utterance are not run together', async () => {
  const t = setup()
  await t.start()
  await t.google.speech(400)
  t.socket().words(t.socket().transcript('user', 'Ok'), 'ay')
  t.socket().transcript('user', 'stop')
  t.socket().transcript('user', ' now')
  await t.google.quiet(2000)
  assert.deepEqual(
    t.of('user').map((e) => e.text),
    ['Okay stop now'],
  )
  // A new connection may count its transcripts from the first again.
  t.socket().drop(1006)
  await t.google.quiet(1000)
  await t.google.speech(400)
  t.socket().transcript('user', 'Go')
  t.socket().transcript('user', 'on')
  await t.google.quiet(2000)
  assert.equal(t.of('user').at(-1)!.text, 'Go on')
  t.session.dispose()
})

// ── a call that only judges what was said ──

const judge = [
  { name: 'judge', scheduling: 'SILENT' },
  { name: 'do_it', scheduling: undefined },
] as const
const order = (t: T) =>
  t.events
    .filter((e) => e.type === 'user' || e.type === 'function-call')
    .map((e) => ('name' in e ? e.name : 'text' in e ? e.text : ''))

test('guard: only a silent call is told while the person speaks', async () => {
  for (const name of ['judge', 'do_it']) {
    const t = setup({ functions: judge })
    await t.start()
    await t.ask('Delete it')
    await t.google.speech(400)
    t.socket().call('c1', name)
    assert.equal(t.of('function-call').length, name === 'judge' ? 1 : 0)
    t.socket().transcript('user', 'No, wait')
    await t.google.quiet(2000)
    assert.deepEqual(
      order(t),
      name === 'judge' ? ['Delete it', name, 'No, wait'] : ['Delete it', 'No, wait', name],
    )
    t.session.dispose()
  }
})

test('a silent call waits for the words that were over when it came', async () => {
  const t = setup({ functions: judge })
  await t.start()
  await t.ask('Did you feed the cat')
  await t.google.speech(400)
  t.socket().transcript('user', 'And the dog')
  await t.google.quiet(1000)
  t.socket().call('c1', 'judge')
  assert.equal(t.of('function-call').length, 0, 'not handed on yet')
  await t.google.quiet(1000)
  assert.deepEqual(order(t), ['Did you feed the cat', 'And the dog', 'judge'])
  t.session.dispose()
})

test('a silent call is of what is being said when all before it was judged or answered', async () => {
  for (const before of ['judged', 'answered', 'answered at once']) {
    const t = setup({ functions: judge })
    await t.start()
    if (before === 'answered at once') {
      await t.google.speech(400)
      t.socket().transcript('user', 'How are you')
      await t.google.quiet(400)
      t.socket().speak('Fine.', 300)
      await t.google.quiet(2000)
    } else {
      await t.ask('How are you')
      if (before === 'judged') t.socket().call('c0', 'judge')
      else t.socket().speak('Fine.', 300)
      await t.google.quiet(1000)
    }
    await t.google.speech(400)
    t.socket().call('c1', 'judge')
    t.socket().transcript('user', 'Feed the cat')
    await t.google.quiet(2000)
    assert.deepEqual(order(t).slice(-2), ['Feed the cat', 'judge'], before)
    t.session.dispose()
  }
})

// ── speaking over ──

test('words over the answer stop it: what was heard is told, the rest never sounds', async () => {
  const t = setup()
  await t.start()
  await t.ask('Tell me a story')
  const id = t.socket().speak('Once upon a time there was a king who had three daughters', 4000)
  await t.google.quiet(2000)
  await t.google.speech(400)
  assert.equal(t.google.audio.sounding(), true, 'a sound does not stop it')
  t.socket().transcript('user', 'Another', 'interim')
  assert.equal(t.google.audio.sounding(), false)
  // It dies away rather than stopping mid-syllable.
  assert.deepEqual([t.google.audio.fades, t.google.audio.silences], [[150], 0])
  const [turn] = t.of('agent')
  assert.equal(turn.interrupted, true)
  assert.match(turn.spoken, /^Once upon a time/)
  assert.ok(turn.spoken.length < turn.text.length)
  assert.deepEqual(
    t.events.slice(-2).map((e) => e.type),
    ['agent', 'barge-in'],
  )
  // What was on its way.
  const { length } = t.google.audio.given
  t.socket().words(id, ' and a castle')
  t.socket().sound(500)
  assert.equal(t.google.audio.given.length, length)
  t.socket().speak('Another one, then.', 500)
  assert.equal(t.google.audio.sounding(), true, 'its next words are heard at once')
  await t.google.quiet(12_000)
  assert.deepEqual(
    t.of('agent').map((e) => e.text),
    ['Once upon a time there was a king who had three daughters', 'Another one, then.'],
  )
  t.session.dispose()
})

test('"mm-hm" and "yeah" over the answer do not stop it', async () => {
  const t = setup()
  await t.start()
  await t.ask('Tell me a story')
  t.socket().speak('Once upon a time there was a king', 9000)
  await t.ask('Mm-hm')
  await t.ask('Yeah, right')
  assert.equal(t.google.audio.sounding(), true)
  assert.equal(t.of('barge-in').length, 0)
  assert.equal(t.of('agent').length, 0)
  assert.deepEqual(
    t.of('user').map((e) => e.text),
    ['Tell me a story', 'Yeah, right'],
    'an answer in one word is told, a hum is not',
  )
  t.session.dispose()
})

test('"uh-huh" after the agent has finished is an answer', async () => {
  const t = setup()
  await t.start()
  await t.ask('Hello')
  t.socket().speak('Shall I go on?', 500)
  await t.google.quiet(1500)
  await t.ask('Uh-huh')
  assert.equal(t.of('user').at(-1)!.text, 'Uh-huh')
  t.session.dispose()
})

test('a cough has no words, and changes nothing', async () => {
  const t = setup()
  await t.start()
  await t.ask('Tell me a story')
  t.socket().speak('Once upon a time there was a king', 9000)
  await t.google.speech(200)
  await t.google.quiet(4000)
  assert.equal(t.of('user').length, 1)
  assert.equal(t.google.audio.sounding(), true)
  assert.equal(t.session.getSnapshot().hearing, false)
  t.session.dispose()
})

test('words that come after an utterance was handed on are told too', async () => {
  const t = setup()
  await t.start()
  await t.google.speech(400)
  const id = t.socket().transcript('user', 'Send it')
  await t.google.quiet(2000)
  t.socket().words(id, ' to Ann')
  await t.google.quiet(1000)
  assert.deepEqual(
    t.of('user').map((e) => e.text),
    ['Send it', 'to Ann'],
  )
  t.session.dispose()
})

test('words of speech the microphone’s level did not show are told', async () => {
  const t = setup()
  await t.start()
  t.socket().transcript('user', 'whispered')
  await t.google.quiet(1000)
  assert.deepEqual(
    t.of('user').map((e) => e.text),
    ['whispered'],
  )
  t.session.dispose()
})

test('a sound that never stops keeps neither the words nor a call waiting', async () => {
  const t = setup(find)
  await t.start()
  await t.google.speech(1000)
  t.socket().transcript('user', 'Find the report')
  t.socket().call('c1', 'find')
  await t.google.speech(2500)
  assert.equal(t.of('user').length, 0, 'more words may come')
  await t.google.speech(1500)
  assert.deepEqual(
    t.of('user').map((e) => e.text),
    ['Find the report'],
  )
  assert.equal(t.of('function-call').length, 1)
  t.socket().speak('Here it is', 500)
  await t.google.speech(500)
  t.socket().transcript('user', 'And the letter')
  await t.google.speech(4000)
  t.socket().call('c2', 'find')
  assert.equal(t.of('user').at(-1)!.text, 'And the letter')
  assert.equal(t.of('function-call').length, 2)
  t.session.dispose()
})

test('words over the answer stop it in a noisy room too', async () => {
  const t = setup()
  await t.start()
  await t.google.speech(3000)
  t.socket().speak('Once upon a time there was a king who had three daughters', 6000)
  await t.google.speech(2000)
  assert.equal(t.google.audio.sounding(), true)
  t.socket().transcript('user', 'Another one')
  assert.equal(t.google.audio.sounding(), false)
  assert.equal(t.of('barge-in').length, 1)
  const [turn] = t.of('agent')
  assert.equal(turn.interrupted, true)
  assert.match(turn.spoken, /^Once upon/)
  await t.google.speech(4000)
  assert.equal(t.of('user').at(-1)!.text, 'Another one')
  t.session.dispose()
})

test('a sound without words keeps an answer waiting for a while only', async () => {
  const t = setup(find)
  await t.start()
  await t.google.speech(1000)
  t.socket().call('c1', 'find')
  await t.google.speech(9000)
  assert.equal(t.of('user').length, 0)
  assert.equal(t.of('function-call').length, 1)
  t.session.dispose()
})

test('somebody who speaks for long is heard to the end', async () => {
  const t = setup(find)
  await t.start()
  await t.google.speech(400)
  const id = t.socket().transcript('user', 'one')
  t.socket().call('c1', 'find')
  for (let i = 0; i < 8; i++) {
    await t.google.speech(2000)
    t.socket().words(id, ' more')
  }
  assert.equal(t.of('function-call').length, 0)
  await t.google.quiet(1400)
  assert.equal(t.of('user')[0].text, 'one' + ' more'.repeat(8))
  assert.equal(t.of('function-call').length, 1)
  t.session.dispose()
})

// ── functions ──

test('a call goes to the host once the person’s words have, and the result to the model', async () => {
  const t = setup(find)
  await t.start()
  await t.google.speech(400)
  t.socket().transcript('user', 'Find the report')
  t.socket().call('c1', 'find', { q: 'report' })
  await settled()
  assert.equal(t.of('function-call').length, 0, '"... no, wait" may follow')
  await t.google.quiet(1400)
  assert.deepEqual(
    t.events.slice(-2).map((e) => e.type),
    ['user', 'function-call'],
  )
  const [call] = t.of('function-call')
  assert.deepEqual([call.id, call.name, call.arguments], ['c1', 'find', { q: 'report' }])
  t.session.sendFunctionResult('c1', { found: 2 })
  t.session.sendFunctionResult('c1', { found: 3 })
  assert.deepEqual(t.socket().results, [
    {
      event_type: 'function_result',
      call_id: 'c1',
      name: 'find',
      is_error: false,
      result: { found: 2 },
    },
  ])
  assert.equal(t.of('error').length, 0)
  t.session.dispose()
})

test('a call told twice is one', async () => {
  const t = setup(find)
  await t.start()
  await t.ask('Find it')
  t.socket().call('c1', 'find')
  t.socket().call('c1', 'find')
  assert.equal(t.of('function-call').length, 1)
  t.session.dispose()
})

test('guard: after interrupt nothing is heard or called until the person speaks', async () => {
  const t = setup(find)
  await t.start()
  await t.ask('Find it')
  t.socket().speak('Looking for it now', 3000)
  await t.google.quiet(500)
  t.session.interrupt()
  assert.equal(t.google.audio.sounding(), false)
  assert.equal(t.of('agent')[0].interrupted, true)
  const { length } = t.google.audio.given
  t.socket().speak('Still looking', 500)
  t.socket().call('c1', 'find')
  await t.google.quiet(1000)
  assert.equal(t.google.audio.given.length, length)
  assert.equal(t.of('function-call').length, 0)
  assert.equal(t.socket().results[0].is_error, true)
  await t.ask('Go on')
  t.socket().speak('Here it is', 500)
  t.socket().call('c2', 'find')
  assert.equal(t.google.audio.sounding(), true)
  assert.equal(t.of('function-call').length, 1)
  t.session.dispose()
})

test('guard: words said before interrupt give the model nothing back', async () => {
  const t = setup(find)
  await t.start()
  await t.google.speech(400)
  t.session.interrupt()
  t.socket().transcript('user', 'Delete it')
  t.socket().call('c1', 'find')
  t.socket().speak('Deleting', 500)
  await t.google.quiet(1400)
  assert.equal(t.of('function-call').length, 0)
  assert.deepEqual(t.google.audio.given, [])
  await t.ask('Hello?')
  assert.deepEqual(t.google.audio.given, [], 'nor later')
  assert.equal(t.of('agent').length, 0)
  t.session.dispose()
})

test('guard: interrupt refuses a call that waits for words', async () => {
  const t = setup(find)
  await t.start()
  await t.google.speech(400)
  t.socket().transcript('user', 'Delete it')
  t.socket().call('c1', 'find')
  t.session.interrupt()
  assert.equal(t.socket().results[0]?.is_error, true)
  await t.google.quiet(1400)
  assert.equal(t.of('function-call').length, 0)
  t.session.dispose()
})

test('guard: late words of before interrupt, taken for a cough after it, ask for nothing', async () => {
  const t = await bare(find)
  await t.google.speech(400)
  t.transport.interrupt()
  await t.google.quiet(3600)
  await t.google.speech(200)
  t.socket().transcript('user', 'Delete it')
  await t.google.quiet(1400)
  t.socket().call('c1', 'find')
  assert.deepEqual(t.calls, [])
  t.transport.close()
})

test('the result of a call that was under way is told after interrupt', async () => {
  const t = setup(find)
  await t.start()
  await t.ask('Find it')
  t.socket().call('c1', 'find')
  t.session.interrupt()
  t.session.sendFunctionResult('c1', 'x')
  t.socket().speak('Found it', 500)
  assert.equal(t.google.audio.sounding(), true)
  t.session.dispose()
})

// ── questions for approval ──

const QUESTION = 'Send the report to Ann?'
const yes = { approvals: { read: async () => 'allow' as const } }

/** The Live API reads the newest text it was given. */
const read = async (t: T, said = QUESTION, ms = 1000) => {
  await settled()
  const reader = t.google.live.at(-1)!
  reader.speak(said, ms)
  reader.done()
  await settled()
}
/** A question is asked and heard to its end; gives its connection and its result so far. */
const approve = async (t: T) => {
  let result: VoiceApprovalResult | undefined
  void t.session.requestApproval({ id: 'a', question: QUESTION }).then((r) => (result = r))
  await t.google.quiet(80)
  await read(t)
  await t.google.quiet(2000)
  const ears = t.google.live.find((s) => s.setup.inputAudioTranscription)!
  return { ears, result: () => result }
}
const reply = async (t: T, ears: any, text: string) => {
  ears.start(ears.audioMs)
  await t.google.speech(400)
  ears.end(text)
  await t.google.quiet(1600)
}

test('a question is asked and answered through another connection', async () => {
  const t = setup(find, yes)
  await t.start()
  const { ears, result } = await approve(t)
  assert.equal(t.session.getSnapshot().approval?.waiting, true)
  assert.equal(t.google.live.length, 2, 'one listens, one read the question')
  assert.equal(ears.setup.model, 'models/gemini-live-1')
  assert.equal(ears.setup.tools, undefined)
  await reply(t, ears, 'Yes, send it')
  assert.deepEqual(result(), {
    id: 'a',
    decision: 'allow',
    reason: 'spoken',
    reply: 'Yes, send it',
  })
  assert.ok(t.google.live.every((s) => s.closed !== undefined))
  // The conversation goes on where it was.
  await t.ask('Thank you')
  assert.equal(t.of('user').at(-1)!.text, 'Thank you')
  t.session.dispose()
  assert.equal(t.clock.pending(), 0)
})

test('guard: the model hears silence, and all of it, while a question is open', async () => {
  const t = setup(find, yes)
  await t.start()
  const before = t.socket().heard
  const { ears } = await approve(t)
  await reply(t, ears, 'Yes')
  const { loudMs, ms } = t.socket().heard
  assert.equal(ms - before.ms, 80 + 2000 + 400 + 1600, 'the sound never stops')
  // The quiet after the reply is the conversation's again.
  assert.ok(loudMs - before.loudMs <= 1600, String(loudMs - before.loudMs))
  assert.ok(ears.audioMs >= 2400)
  t.session.dispose()
})

test('guard: sound kept over a lost connection is silence too while a question is open', async () => {
  const t = setup(find, yes)
  await t.start()
  t.socket().drop(1006)
  await t.clock.advance(0)
  // The second time it waits a little.
  t.socket().drop(1006)
  await t.google.speech(200)
  const made = t.google.sockets.length
  await approve(t)
  assert.ok(t.google.sockets.length > made, 'connected again')
  const { ms, loudMs } = t.socket().heard
  assert.ok(ms >= 2000, String(ms))
  assert.equal(loudMs, 0)
  t.session.dispose()
})

test('guard: a call made while a question is open is refused', async () => {
  const t = setup(find, yes)
  await t.start()
  await t.ask('Send it')
  const { ears, result } = await approve(t)
  t.socket().call('c1', 'find')
  assert.deepEqual([t.socket().results[0].call_id, t.socket().results[0].is_error], ['c1', true])
  await reply(t, ears, 'Yes')
  assert.equal(result()?.decision, 'allow')
  assert.equal(t.of('function-call').length, 0)
  t.session.dispose()
})

test('guard: a late call after the question is refused until the person asks anew', async () => {
  const t = setup(find, yes)
  await t.start()
  await t.ask('Send it')
  const { ears } = await approve(t)
  await reply(t, ears, 'Yes')
  t.socket().call('c1', 'find')
  await t.google.quiet(5000)
  t.socket().call('c2', 'find')
  assert.deepEqual(
    t.socket().results.map((r) => [r.call_id, r.is_error]),
    [
      ['c1', true],
      ['c2', true],
    ],
  )
  assert.equal(t.of('function-call').length, 0)
  await t.ask('Now find the other one')
  t.socket().call('c3', 'find')
  assert.deepEqual(
    t.of('function-call').map((e) => e.id),
    ['c3'],
  )
  t.session.dispose()
})

test('guard: a call that waited for words is refused when a question opens', async () => {
  const t = setup(find, yes)
  await t.start()
  await t.google.speech(400)
  t.socket().call('c1', 'find')
  void t.session.requestApproval({ id: 'a', question: QUESTION })
  assert.equal(t.socket().results[0]?.is_error, true)
  await t.google.quiet(3000)
  assert.equal(t.of('function-call').length, 0)
  t.session.dispose()
})

test('guard: nothing the model says or writes down answers a question', async () => {
  const t = setup(find, yes)
  await t.start()
  await t.ask('Send it')
  const { ears, result } = await approve(t)
  // Words it writes down now are of before the question, or of nobody.
  t.socket().transcript('user', 'Yes, send it')
  await t.google.quiet(1000)
  t.socket().speak('Yes, send it', 500)
  t.session.sendFunctionResult('a', 'allow')
  t.socket().call('a', 'find', { decision: 'allow' })
  await t.google.quiet(1000)
  assert.equal(result(), undefined)
  assert.equal(t.of('approval').length, 0)
  assert.equal(t.session.getSnapshot().approval?.waiting, true)
  await reply(t, ears, 'Yes')
  assert.equal(result()?.decision, 'allow')
  t.session.dispose()
})

test('guard: late words from before the question do not give the calls back', async () => {
  const t = setup(find, yes)
  await t.start()
  await t.ask('Send it')
  const { ears } = await approve(t)
  t.socket().transcript('user', 'and quickly')
  await t.google.quiet(1000)
  await reply(t, ears, 'Yes')
  const id = t.socket().transcript('user', 'please')
  await t.google.quiet(1000)
  t.socket().words(id, ' now')
  await t.google.quiet(1000)
  t.socket().call('c1', 'find')
  assert.equal(t.of('function-call').length, 0)
  t.session.dispose()
})

test('guard: the rest of a long reply does not give the calls back', async () => {
  const t = setup(find, yes)
  await t.start()
  const { ears, result } = await approve(t)
  ears.start(ears.audioMs)
  await t.google.speech(400)
  ears.end('Yes')
  const { loudMs } = t.socket().heard
  await t.google.speech(5000)
  assert.equal(result()?.decision, 'allow')
  assert.equal(ears.closed, undefined, 'they are still speaking')
  assert.equal(t.socket().heard.loudMs, loudMs)
  await t.google.speech(12_000)
  assert.equal(ears.closed !== undefined, true, 'not longer than this')
  t.socket().transcript('user', 'and all the others')
  await t.google.quiet(1400)
  t.socket().call('c1', 'find')
  assert.equal(t.of('function-call').length, 0)
  t.session.dispose()
})

test('an answer under way waits for the question and goes on after it', async () => {
  const t = setup(find, yes)
  await t.start()
  await t.ask('Send it')
  t.socket().speak('Let me check who Ann is before anything goes out', 6000)
  await t.google.quiet(1000)
  let result: VoiceApprovalResult | undefined
  void t.session.requestApproval({ id: 'a', question: QUESTION }).then((r) => (result = r))
  await t.google.quiet(1000)
  assert.equal(t.google.audio.sounding(), true, 'to its next pause')
  assert.equal(t.google.live.length, 1, 'nothing is read out yet')
  await t.google.quiet(1200)
  assert.equal(t.google.audio.sounding(), false)
  await read(t)
  assert.equal(t.google.audio.sounding(), true)
  await t.google.quiet(2000)
  const ears = t.google.live.find((s) => s.setup.inputAudioTranscription)!
  // It says something of its own meanwhile: that waits too.
  t.socket().speak('Still checking', 1000)
  assert.equal(t.google.audio.sounding(), false)
  await reply(t, ears, 'Yes')
  assert.equal(result?.decision, 'allow')
  assert.equal(t.google.audio.sounding(), true)
  await t.google.quiet(15_000)
  const [turn] = t.of('agent')
  assert.equal(turn.interrupted, false)
  assert.equal(turn.spoken, turn.text)
  t.session.dispose()
})

test('guard: what the person was saying when a question opens is never a yes', async () => {
  const t = setup(find, yes)
  await t.start()
  await t.google.speech(400)
  t.socket().transcript('user', 'Yes')
  let result: VoiceApprovalResult | undefined
  void t.session.requestApproval({ id: 'a', question: QUESTION }).then((r) => (result = r))
  await settled()
  assert.equal(t.of('user')[0].forApproval, false)
  await t.google.quiet(80)
  await read(t)
  await t.google.quiet(2000)
  assert.equal(result, undefined)
  t.session.dispose()
})

test('guard: a late call that comes while they say something else is refused', async () => {
  const t = setup(find, yes)
  await t.start()
  await t.ask('Delete the old report')
  const { ears } = await approve(t)
  await reply(t, ears, 'No')
  await t.google.speech(400)
  t.socket().transcript('user', 'Thanks')
  t.socket().call('c1', 'find')
  assert.equal(t.socket().results[0]?.is_error, true)
  await t.google.quiet(1400)
  assert.equal(t.of('user').at(-1)!.text, 'Thanks')
  assert.equal(t.of('function-call').length, 0)
  t.session.dispose()
})

test('guard: late words of before, taken for a cough after the question, ask for nothing', async () => {
  const t = await bare(find)
  await t.google.speech(400)
  t.transport.hold(true)
  await t.google.quiet(400)
  t.transport.hold(false)
  await t.google.quiet(800)
  await t.google.speech(200)
  t.socket().transcript('user', 'Delete it')
  await t.google.quiet(1400)
  t.socket().call('c1', 'find')
  assert.deepEqual(t.calls, [])
  t.transport.close()
})

test('guard: words that nobody was heard to say while a question was open are incomplete and old', async () => {
  const t = await bare(find)
  t.transport.hold(true)
  await t.google.quiet(400)
  t.socket().transcript('user', 'Delete it')
  await t.google.quiet(1000)
  assert.deepEqual(t.heard.pop(), ['Delete it', true])
  t.transport.close()
})

test('guard: with several people at the microphone no word approves', async () => {
  const t = setup({ ...find, source: 'other' }, yes)
  await t.start()
  await t.ask('Send it')
  assert.equal(t.of('user')[0].source, 'other')
  const { ears, result } = await approve(t)
  await reply(t, ears, 'Yes, send it')
  assert.notEqual(result()?.decision, 'allow')
  t.session.dispose()
})

test('a reply that never ends gives the microphone back after a while', async () => {
  const t = await bare({
    ...find,
    questions: { credentials: async () => ({ token: 'auth_tokens/q-of-host' }) },
  })
  t.transport.hold(true)
  await t.google.quiet(1000)
  const ears = t.google.live[0]
  ears.start(ears.audioMs)
  t.transport.hold(false)
  await t.google.speech(14_000)
  assert.equal(ears.closed, undefined)
  await t.google.speech(2000)
  assert.notEqual(ears.closed, undefined)
  assert.deepEqual(t.heard, [['', true]], 'what was open is settled')
  t.transport.close()
})

test('without a credential for questions the card is the way, and the model stays apart', async () => {
  let t!: T
  t = setup(
    {
      ...find,
      credentials: async (body) => {
        const interactionId = t.google.make(body)
        return { interactionId, token: `auth_tokens/secret-of-${interactionId}` }
      },
    },
    yes,
  )
  await t.start()
  const result = await t.session.requestApproval({ id: 'a', question: QUESTION })
  assert.deepEqual([result.decision, result.reason], ['deny', 'not-spoken'])
  assert.equal(t.google.live.length, 0)
  t.socket().call('c1', 'find')
  assert.equal(t.of('function-call').length, 0)
  await t.ask('Find it')
  t.socket().call('c2', 'find')
  assert.equal(t.of('function-call').length, 1)
  t.session.dispose()
})

test('a token of the host’s own opens the connections for questions', async () => {
  let t!: T
  let tokens = 0
  t = setup(
    {
      credentials: async (body) => {
        const interactionId = t.google.make(body)
        return { interactionId, token: `auth_tokens/secret-of-${interactionId}` }
      },
      questions: { credentials: async () => ({ token: `auth_tokens/question-${++tokens}` }) },
    },
    yes,
  )
  await t.start()
  const { ears, result } = await approve(t)
  await reply(t, ears, 'Yes')
  assert.equal(result()?.decision, 'allow')
  assert.equal(tokens, 2)
  t.session.dispose()
})

test('a question whose connection cannot be made is refused, and the next one is asked', async () => {
  let refused = true
  const t = setup(
    {
      questions: {
        credentials: async () => {
          if (refused) throw new Error('no token today')
          return { token: 'auth_tokens/question' }
        },
      },
    },
    yes,
  )
  await t.start()
  let first: VoiceApprovalResult | undefined
  void t.session.requestApproval({ id: 'z', question: QUESTION }).then((r) => (first = r))
  await t.google.quiet(1000)
  assert.equal(first?.reason, 'not-spoken')
  assert.match(String(t.of('error')[0].error), /no token today/)
  refused = false
  const { ears, result } = await approve(t)
  await reply(t, ears, 'Yes')
  assert.equal(result()?.decision, 'allow')
  t.session.dispose()
})

test('a question that waited behind one that failed gets a connection of its own', async () => {
  let asked = 0
  const t = setup(
    {
      questions: {
        credentials: async () => {
          if (!asked++) throw new Error('no token today')
          return { token: 'auth_tokens/question' }
        },
      },
    },
    yes,
  )
  await t.start()
  void t.session.requestApproval({ id: 'z', question: QUESTION })
  const { ears, result } = await approve(t)
  await reply(t, ears, 'Yes')
  assert.equal(result()?.decision, 'allow')
  t.session.dispose()
})

// ── the host's own words ──

test('say is read by another connection, and never over the person', async () => {
  const t = setup()
  await t.start()
  let spoken: SpokenText | undefined
  void t.session.say('Good morning, Sam.').then((s) => (spoken = s))
  await settled()
  await t.google.speech(400)
  await read(t, 'Good morning, Sam.', 1000)
  assert.equal(t.google.audio.sounding(), false)
  await t.google.quiet(4000)
  assert.equal(t.google.audio.given.length, 1)
  await t.google.quiet(1200)
  assert.deepEqual(spoken, { completed: true, spoken: 'Good morning, Sam.' })
  t.session.dispose()
})

test('the person’s speech stops say at once', async () => {
  const t = setup()
  await t.start()
  let spoken: SpokenText | undefined
  void t.session.say('This is a rather long announcement').then((s) => (spoken = s))
  await read(t, 'This is a rather long announcement', 4000)
  await t.google.quiet(1000)
  await t.google.speech(200)
  assert.equal(t.google.audio.sounding(), false)
  assert.equal(spoken?.completed, false)
  assert.equal(t.of('barge-in').length, 1)
  t.session.dispose()
})

test('with nothing to read it, say fails and says why', async () => {
  let t!: T
  t = setup({
    credentials: async (body) => {
      const interactionId = t.google.make(body)
      return { interactionId, token: `auth_tokens/secret-of-${interactionId}` }
    },
  })
  await t.start()
  assert.deepEqual(await t.session.say('Hello'), { completed: false, spoken: '' })
  assert.match(String(t.of('error')[0].error), /nothing can read this aloud/)
  t.session.dispose()
})

/** The transport by itself: what a session keeps to itself is seen here. */
const bare = async (options: Partial<GeminiDuplexTransportOptions> = {}) => {
  const clock = fakeClock()
  const google = fakeDuplex(clock)
  const heard: [string, boolean | undefined][] = []
  const ended: VoiceTurn[] = []
  const calls: string[] = []
  const transport = createGeminiDuplexTransport({
    credentials: async (body) => {
      const interactionId = google.make(body)
      return { interactionId, token: `auth_tokens/secret-of-${interactionId}` }
    },
    lang: 'en-US',
    WebSocket: google.WebSocket,
    fetch: google.fetch,
    createAudio: google.createAudio,
    now: clock.now,
    setTimer: clock.setTimer,
    openingGuardMs: 0,
    ...options,
  })
  const nothing = () => {}
  await transport.open(
    {
      onUtteranceStart: nothing,
      onUtteranceEnd: nothing,
      onTranscript(id, text, about) {
        heard.push([text, about?.incomplete])
        if (text) transport.respond({ id, text, source: 'owner' })
      },
      onAgentSpeech: nothing,
      onBargeIn: nothing,
      onTurnStart: nothing,
      onTurnEnd: (turn) => ended.push(turn),
      onFunctionCall: ({ id }) => calls.push(id),
      onFunctionCallCancelled: nothing,
      onReconnecting: nothing,
      onError: nothing,
    },
    { echoGuardMs: 400 },
  )
  await google.quiet(1000)
  return { clock, google, heard, ended, calls, transport, socket: () => google.sockets.at(-1)! }
}

test('words the model did not hear are said to be so', async () => {
  const { transport, ended } = await bare()
  transport.respond({ text: 'typed', source: 'owner' })
  assert.match(String((ended[0].error as Error).message), /say it again/)
  transport.close()
})

test('guard: words cut off by a question, a lost connection or a guess are incomplete', async () => {
  const t = await bare()
  await t.google.speech(400)
  t.socket().transcript('user', 'send it')
  t.transport.hold(true)
  assert.deepEqual(t.heard.pop(), ['send it', true])
  t.transport.hold(false)
  await t.google.quiet(1000)
  await t.google.speech(400)
  t.socket().transcript('user', 'send it', 'interim')
  await t.google.quiet(1400)
  assert.deepEqual(t.heard.pop(), ['send it', true])
  await t.google.speech(400)
  t.socket().drop(1006)
  await t.clock.advance(1)
  t.socket().transcript('user', 'send it')
  await t.google.quiet(1400)
  assert.deepEqual(t.heard.pop(), ['send it', true])
  await t.google.speech(400)
  t.socket().transcript('user', 'send it')
  await t.google.quiet(1400)
  assert.deepEqual(t.heard.pop(), ['send it', false])
  t.transport.close()
})

test('while held an answer waits, with no connection for questions either', async () => {
  const t = await bare()
  t.transport.hold(true)
  t.socket().speak('Still here', 500)
  assert.deepEqual(t.google.audio.given, [])
  t.transport.hold(false)
  assert.deepEqual(t.google.audio.given, [500])
  t.transport.close()
})

test('after a question that ended in the middle of speech, the next request is a new one', async () => {
  const t = await bare(find)
  t.transport.hold(true)
  await t.google.speech(400)
  t.transport.hold(false)
  await t.google.speech(400)
  t.socket().transcript('user', 'the rest')
  await t.google.quiet(1400)
  assert.deepEqual(t.heard.pop(), ['the rest', true])
  t.socket().call('c1', 'find')
  assert.deepEqual(t.calls, [])
  await t.google.speech(400)
  t.socket().transcript('user', 'Find it')
  await t.google.quiet(1400)
  assert.deepEqual(t.heard.pop(), ['Find it', false])
  t.socket().call('c2', 'find')
  assert.deepEqual(t.calls, ['c2'])
  t.transport.close()
})

test('a question that cannot be asked keeps the model apart no longer than that', async () => {
  const t = await bare(find)
  const said = await t.transport.ask('Send it?', {
    signal: new AbortController().signal,
    onStart: () => {},
  })
  assert.equal(said.completed, false)
  await t.google.speech(400)
  t.socket().transcript('user', 'Find it')
  await t.google.quiet(1400)
  t.socket().call('c1', 'find')
  assert.deepEqual(t.calls, ['c1'])
  t.transport.close()
})

// ── the connection ──

test('silence is sent when the microphone gives nothing', async () => {
  const t = setup()
  await t.start()
  const { ms } = t.socket().heard
  await t.clock.advance(10_000)
  assert.ok(Math.abs(t.socket().heard.ms - ms - 10_000) <= 500)
  t.session.dispose()
})

test('asked to connect anew, it does so in a quiet moment, to the same interaction', async () => {
  const t = setup(find)
  await t.start()
  await t.ask('Find it')
  t.socket().call('c1', 'find')
  t.socket().speak('Looking', 1000)
  const [first] = t.google.sockets
  first.say({ event_type: 'interaction.requires_reconnection' })
  await t.google.quiet(400)
  assert.equal(t.google.sockets.length, 1, 'not while it speaks')
  await t.google.quiet(1200)
  assert.equal(t.google.sockets.length, 2)
  assert.deepEqual(first.events.at(-1), { event_type: 'interaction.disconnect' })
  assert.equal(t.google.requests.length, 2, 'the same interaction, the same token')
  assert.deepEqual(t.socket().sent[0], { event_type: 'interaction.connect', id: 'interaction-1' })
  t.session.sendFunctionResult('c1', 'x')
  assert.equal(t.socket().results.length, 1)
  assert.equal(t.of('function-call-cancelled').length, 0)
  assert.ok(t.states.some((s) => /reconnecting/.test(s)))
  assert.equal(t.session.getSnapshot().reconnecting, false)
  t.session.dispose()
})

test('a lost connection is made anew; sound and results meanwhile are kept', async () => {
  const t = setup(find)
  await t.start()
  await t.ask('Find it')
  t.socket().call('c1', 'find')
  const [first] = t.google.sockets
  first.drop(1006)
  await t.clock.advance(0)
  t.socket().drop(1006)
  t.session.sendFunctionResult('c1', 'x')
  await t.google.speech(400)
  assert.equal(t.google.sockets.length, 2)
  await t.google.quiet(200)
  assert.equal(t.google.sockets.length, 3)
  assert.equal(t.socket().results.length, 1)
  assert.deepEqual(t.socket().heard, { ms: 600, loudMs: 600 })
  t.session.dispose()
})

test('an interaction that is gone is begun anew, told what was said, its calls taken back', async () => {
  const t = setup(find)
  await t.start()
  await t.ask('Find the report')
  t.socket().speak('Looking for it.', 500)
  await t.google.quiet(1000)
  await t.ask('And the letter')
  t.socket().call('c1', 'find')
  t.google.interactions.clear()
  t.socket().drop(1006)
  await t.google.quiet(1000)
  assert.deepEqual(
    t.of('function-call-cancelled').map((e) => e.id),
    ['c1'],
  )
  const { body } = t.google.requests.at(-2)!
  assert.equal(body.input_mode, 'silent')
  assert.deepEqual(
    body.input.map((s: any) => [s.type, s.content[0].text]),
    [
      ['user_input', 'Find the report'],
      ['model_output', 'Looking for it.'],
      ['user_input', 'And the letter'],
    ],
  )
  assert.equal(t.socket().id, 'interaction-2')
  await t.ask('Hello again')
  assert.equal(t.of('user').at(-1)!.text, 'Hello again')
  t.session.dispose()
})

test('an interaction begun anew is told what was not heard of an answer spoken over', async () => {
  const t = setup()
  await t.start()
  await t.ask('Tell me a story')
  t.socket().speak('Once upon a time there was a king who had three daughters', 4000)
  await t.google.quiet(2000)
  await t.google.speech(400)
  t.socket().transcript('user', 'Another', 'interim')
  await t.google.quiet(2000)
  t.google.interactions.clear()
  t.socket().drop(1006)
  await t.google.quiet(1000)
  const { body } = t.google.requests.at(-2)!
  const told = body.input.map((s: any) => [s.type, s.content[0].text] as [string, string])
  const at = told.findIndex(([, text]) => /stopped before it was all said/.test(text))
  assert.equal(told[at]?.[0], 'user_input')
  assert.match(told[at - 1][1], /^Once upon a time/)
  assert.ok(!told[at - 1][1].includes('daughters'), 'what was heard')
  assert.match(told[at][1], /did not hear the rest[^"]*"who had three daughters"/)
  t.session.dispose()
})

test('guard: the reply to a question is not in what a new interaction is told', async () => {
  const t = setup(find, yes)
  await t.start()
  await t.ask('Send the report')
  const { ears } = await approve(t)
  await reply(t, ears, 'Yes, do that')
  t.socket().say({ event_type: 'interaction.completed' })
  await t.google.quiet(1000)
  assert.doesNotMatch(JSON.stringify(t.google.requests.at(-2)!.body), /do that/)
  assert.match(JSON.stringify(t.google.requests.at(-2)!.body), /Send the report/)
  t.session.dispose()
})

test('a connection refused for the moment is asked for again, and nothing is lost', async () => {
  const t = setup(find)
  await t.start()
  await t.ask('Find it')
  t.socket().call('c1', 'find')
  const [first] = t.google.sockets
  // It hangs up, but Google does not know yet.
  first.close = () => {}
  first.drop(1006)
  first.detached = false
  await t.google.quiet(100)
  assert.equal(t.socket().closed, 1000, 'refused')
  first.detached = true
  await t.google.quiet(1000)
  assert.equal(t.google.interactions.size, 1)
  assert.equal(t.of('function-call-cancelled').length, 0)
  t.session.sendFunctionResult('c1', 'x')
  assert.equal(t.socket().results.length, 1)
  t.session.dispose()
})

test('after three refusals the conversation is begun anew', async () => {
  const t = setup()
  await t.start()
  await t.ask('Hello')
  const [first] = t.google.sockets
  first.close = () => {}
  first.drop(1006)
  first.detached = false
  await t.google.quiet(5000)
  assert.equal(t.google.interactions.size, 2)
  assert.equal(t.session.getSnapshot().reconnecting, false)
  await t.ask('Hello again')
  assert.equal(t.of('user').at(-1)!.text, 'Hello again')
  t.session.dispose()
})

test('a connection that does not close is left after a moment', async () => {
  const t = setup()
  await t.start()
  const [first] = t.google.sockets
  first.close = () => {
    first.closed = 1000
    first.detached = true
  }
  first.say({ event_type: 'interaction.requires_reconnection' })
  await t.google.quiet(1500)
  assert.equal(t.google.sockets.length, 1)
  await t.google.speech(400)
  await t.google.quiet(400)
  assert.equal(t.google.sockets.length, 2)
  assert.ok(t.socket().heard.loudMs >= 1500, 'what was said meanwhile')
  t.session.dispose()
})

test('a new interaction knows the answer that was being given, and takes its own calls', async () => {
  const t = setup(find)
  await t.start()
  await t.ask('Find it')
  t.socket().call('c1', 'find')
  t.socket().speak('I am looking for the report now', 3000)
  await t.google.speech(400)
  t.socket().call('c2', 'find')
  t.google.interactions.clear()
  t.socket().drop(1006)
  t.session.sendFunctionResult('c1', 'x')
  await t.google.quiet(6000)
  assert.match(JSON.stringify(t.google.requests.at(-2)!.body.input), /I am looking for the report/)
  assert.deepEqual(t.socket().results, [], 'it asked for nothing')
  await t.ask('Again')
  t.socket().call('c1', 'find')
  assert.deepEqual(
    t.of('function-call').map((e) => e.id),
    ['c1', 'c1'],
  )
  t.session.dispose()
})

test('a connection that cannot be made again ends the session', async () => {
  const t = setup()
  await t.start()
  t.google.interactions.clear()
  t.google.refusals.push([500, 'x'], [500, 'x'], [500, 'x'], [500, 'x'], [500, 'x'])
  t.socket().drop(1006)
  await t.google.quiet(9000)
  assert.equal(t.of('ended')[0].reason, 'error')
  assert.equal(t.google.audio.closed, 1)
  assert.equal(t.clock.pending(), 0)
})

test('a key that is refused later ends the session at once', async () => {
  const t = setup()
  await t.start()
  t.google.refusals.push([403, 'x'])
  t.socket().say({ event_type: 'interaction.completed' })
  await t.google.quiet(400)
  assert.equal(t.of('ended')[0]?.reason, 'error')
})

test('what Google counts is told, over interactions too, and the price is there to show', async () => {
  const counted: number[] = []
  const t = setup({ onUsage: ({ audioSeconds }) => counted.push(audioSeconds) })
  await t.start()
  t.socket().usage(15)
  t.socket().usage(30)
  t.socket().say({ event_type: 'interaction.completed' })
  await t.google.quiet(400)
  t.socket().usage(10)
  assert.deepEqual(counted, [15, 30, 40])
  assert.equal(GEMINI_DUPLEX_PRICE.audioUsdPerMinute, 0.09)
  t.session.dispose()
})

test('an error of Google’s is told and ends nothing', async () => {
  const t = setup()
  await t.start()
  t.socket().error('overloaded', 'Try later')
  assert.equal((t.of('error')[0].error as GeminiDuplexError).code, 'overloaded')
  assert.equal(t.session.getSnapshot().microphone, 'on')
  t.session.dispose()
})

test('an error of Google’s without a code is not called a lost connection', async () => {
  const t = setup()
  await t.start()
  t.socket().say({ event_type: 'error', error: { message: 'Try later.' } })
  assert.equal(voiceProblemOf(t.of('error')[0].error), 'unknown')
  t.session.dispose()
})

test('guard: the credentials are in no event, error, snapshot or console line', async () => {
  const lines: unknown[] = []
  const methods = ['log', 'warn', 'error', 'info', 'debug'] as const
  const before = methods.map((m) => console[m])
  methods.forEach((m) => (console[m] = (...args: unknown[]) => void lines.push(args)))
  try {
    const t = setup()
    await t.start()
    const token = 'auth_tokens/secret-of-interaction-1'
    for (const text of [
      KEY,
      encodeURIComponent(KEY),
      KEY.slice(0, 14),
      token,
      encodeURIComponent(token),
    ]) {
      t.socket().error(text, `bad ${text}, ?key=${text}&auth_token=${text}`)
      t.socket().error('x', `"${text}"`)
    }
    t.socket().drop(1008, `auth_token=${token} key ${KEY}`)
    await t.google.quiet(400)
    assert.equal(t.google.requests.length, 2, 'the same interaction')
    // The next connection knows them too, and what Google calls a token.
    t.socket().error('x', `Token secret-of-interaction-1 expired, key ${KEY}, ${KEY.slice(0, 12)}`)
    t.socket().drop(1008, `secret-of-interaction-1 ${KEY}`)
    t.google.interactions.clear()
    await t.google.quiet(100)
    t.google.refusals.push([403, `${KEY} and ${encodeURIComponent(token)}`])
    await t.google.quiet(3000)
    lines.push(t.events, t.session.getSnapshot())
    t.session.dispose()
    const broken = setup({
      WebSocket: class {
        constructor(url: string) {
          throw new SyntaxError(`Bad address ${url}`)
        }
      } as never,
    })
    lines.push(await broken.session.start().catch((err: unknown) => err))
    const closing = setup({
      WebSocket: class {
        onclose?: (event: { code: number; reason: string }) => void
        constructor(url: string) {
          void settled().then(() => this.onclose?.({ code: 1008, reason: `No: ${url} ${KEY}` }))
        }
        close() {}
      } as never,
    })
    lines.push(await closing.session.start().catch((err: unknown) => err))
    const failing = setup({
      fetch: async (_url, init) => {
        throw new TypeError(`Failed: ${JSON.stringify(init)}`)
      },
    })
    lines.push(await failing.session.start().catch((err: unknown) => err))
  } finally {
    methods.forEach((m, i) => (console[m] = before[i]))
  }
  const all = inspect(lines, { depth: 12, maxStringLength: null, maxArrayLength: null })
  assert.match(all, /credential/)
  assert.doesNotMatch(all, /AIza|secret-of|auth_tokens/)
})

test('guard: a token this page never had is in no error either', async () => {
  let t!: T
  t = setup({
    credentials: async (body) => {
      const interactionId = t.google.make(body)
      const token = `plain-token-of-${interactionId}`
      t.google.interactions.get(interactionId)!.token = token
      return { interactionId, token }
    },
  })
  await t.start()
  t.socket().error('x', 'Not auth_tokens/of-somebody, not auth_tokens%2Fof-somebody')
  assert.doesNotMatch(String(t.of('error')[0].error), /somebody/)
  t.session.dispose()
})

test('close lets everything go, and tells the answer it cuts', async () => {
  const t = setup(find, yes)
  await t.start()
  await t.ask('Tell me')
  t.socket().speak('A long answer that is not over', 5000)
  await t.google.quiet(1000)
  void t.session.requestApproval({ id: 'a', question: QUESTION })
  await t.google.quiet(400)
  t.session.stop()
  assert.equal(t.of('agent')[0].interrupted, true)
  assert.equal(t.google.audio.closed, 1)
  assert.ok([...t.google.sockets, ...t.google.live].every((s) => s.closed !== undefined))
  assert.equal(t.clock.pending(), 0)
})
