import assert from 'node:assert/strict'
import { inspect } from 'node:util'
import { test } from 'node:test'
import type { RecordedAudio } from '../dist/index.js'
import {
  createChainedTransport,
  createElevenLabsSpeech,
  createVoiceSession,
  ElevenLabsError,
  type ElevenLabsInputOptions,
  type ElevenLabsSpeechOptions,
  type ElevenLabsUse,
  type VoiceFrame,
  type VoiceSessionEvent,
  type VoiceSessionOptions,
} from '../dist/voice-session.js'
import { fakeElevenLabs, fakeMicrophone } from './helpers/elevenlabs.ts'
import { fakeAudio, fakeClock, frames, settled } from './helpers/voice.ts'

// ElevenLabs under the chained transport and a real session, against a server that recognizes the
// very sound it is sent and refuses what ElevenLabs refuses (`helpers/elevenlabs.ts`).

const setup = (
  options: Partial<ElevenLabsSpeechOptions> = {},
  { host, ...sessionOptions }: Partial<VoiceSessionOptions> & { host?: string } = {},
  inputOptions: ElevenLabsInputOptions = {},
) => {
  const clock = fakeClock()
  const labs = fakeElevenLabs(clock, { host })
  const mic = fakeMicrophone()
  const audio = fakeAudio()
  const events: VoiceSessionEvent[] = []
  const asked: ElevenLabsUse[] = []
  const heard: string[] = []
  const answers: string[] = []
  const fallbacks: unknown[] = []
  let onFrame: ((f: VoiceFrame) => void) | undefined
  const detector = { stopped: 0 }
  const { credentials = () => ({ apiKey: labs.apiKey }), ...rest } = options
  const speech = createElevenLabsSpeech({
    voiceId: 'voice/1',
    ...labs.deps,
    now: clock.now,
    onFallback: (err) => fallbacks.push(err),
    ...rest,
    credentials: (use) => {
      asked.push(use)
      return credentials(use)
    },
  })
  const input = speech.input(
    {
      start: (frame) => {
        onFrame = frame
      },
      stop: () => {
        detector.stopped++
        onFrame = undefined
      },
    },
    { createAudio: mic.createAudio, ...inputOptions },
  )
  const session = createVoiceSession({
    transport: createChainedTransport({
      inputs: input,
      transcribe: speech.transcribe,
      synthesize: speech.synthesize,
      async *respond(text) {
        heard.push(text)
        const answer = answers.shift()
        if (answer) yield answer
      },
      lang: rest.lang,
      createAudio: () => audio.element,
      objectUrl: audio.objectUrl,
      now: clock.now,
    }),
    now: clock.now,
    setTimer: clock.setTimer,
    onEvent: (e) => events.push(e),
    approvals: { read: async ({ reply }) => (/yes/.test(reply) ? 'allow' : 'unclear') },
    ...sessionOptions,
  })
  /** `ms` of a word (or quiet, ''): the microphone's pieces, and the detector's frames of it. */
  const hear = async (word: string, ms: number, isSpeech = word !== '') => {
    for (const f of frames(isSpeech, ms)) {
      await clock.advance(f.ms)
      if (mic.open()) mic.hear(labs.sound(word, f.ms))
      onFrame?.(f)
    }
    await settled()
  }
  const users = () => events.flatMap((e) => (e.type === 'user' ? [e.text] : []))
  const errors = () => events.flatMap((e) => (e.type === 'error' ? [e.error] : []))
  return {
    ...{ clock, labs, mic, audio, events, asked, heard, answers, detector, speech, session },
    ...{ input, hear, users, errors, fallbacks },
    async start() {
      await session.start()
      await settled()
    },
  }
}

const recorded = (text: string, mediaType = 'audio/webm'): RecordedAudio => ({
  blob: new Blob([text], { type: mediaType }),
  mediaType,
  durationMs: 1000,
})
const context = (lang = '') => ({ lang, signal: new AbortController().signal })

// ── speech to text ──

test('an utterance is recognized while it is spoken, and answered', async () => {
  const t = setup({ lang: 'en-US' })
  await t.start()
  await t.hear('', 1000)
  await t.hear('hello', 1000)
  const [socket] = t.labs.realtime
  assert.ok(socket.soundMs > 900, 'it is there before the person has finished')
  await t.hear('', 700)
  assert.deepEqual(t.users(), ['hello'])
  assert.deepEqual(t.heard, ['hello'])
  assert.deepEqual(t.errors(), [])
  assert.deepEqual(t.labs.uploads, [], 'nothing is sent twice')
  const q = socket.url.searchParams
  assert.equal(q.get('model_id'), 'scribe_v3_live')
  assert.equal(q.get('language_code'), 'en')
  assert.equal(q.get('commit_strategy'), 'manual')
  assert.equal(q.get('enable_logging'), null)
  assert.notEqual(socket.closed, undefined, 'the connection is over with the utterance')
})

test('the words are shown while they are spoken', async () => {
  const shown: string[] = []
  const t = setup({}, { onPartial: ({ from, text }) => shown.push(`${from}: ${text}`) })
  await t.start()
  await t.hear('', 1000)
  await t.hear('first', 600)
  assert.equal(shown.at(-1), 'user: first')
  await t.hear('second', 600)
  assert.equal(shown.at(-1), 'user: first second')
  await t.hear('', 1500)
  assert.deepEqual(t.users(), ['first second'])
  await t.hear('third', 25_000)
  await t.hear('', 300)
  await t.hear('fourth', 600)
  assert.equal(shown.at(-1), 'user: third fourth', 'also those of a segment that has ended')
  await t.hear('', 1500)
  assert.deepEqual(t.labs.realtime[1].segments, ['third', 'fourth'])
  t.session.dispose()
})

test('every utterance has a connection of its own, and the words of one are not in another', async () => {
  const t = setup()
  await t.start()
  await t.hear('', 1000)
  for (const word of ['one', 'two', 'three']) {
    await t.hear(word, 600)
    await t.hear('', 1500)
  }
  assert.deepEqual(t.users(), ['one', 'two', 'three'])
  assert.equal(t.labs.realtime.length, 3)
  assert.equal(t.mic.opened.length, 1, 'the microphone is opened once')
})

test('guard: quiet and clicks are not sent, whatever their number', async () => {
  const t = setup()
  await t.start()
  await t.hear('', 10_000)
  for (let i = 0; i < 5; i++) {
    await t.hear('click', 100)
    await t.hear('', 1000)
  }
  assert.deepEqual(t.asked, [])
  assert.deepEqual(t.labs.sockets, [])
  assert.deepEqual(t.labs.requests, [])
})

test('guard: the quiet after a long utterance is not sent', async () => {
  const t = setup()
  await t.start()
  await t.hear('', 1000)
  await t.hear('hello', 5000)
  await t.hear('', 5000)
  assert.deepEqual(t.users(), ['hello'])
  assert.equal(t.labs.realtime.length, 1)
})

test('guard: little of the quiet before an utterance goes along', async () => {
  const t = setup()
  await t.start()
  await t.hear('', 20_000)
  await t.hear('hello', 1000)
  assert.ok(t.labs.realtime[0].soundMs < 4000, `${t.labs.realtime[0].soundMs}`)
})

test('what is said while the connection opens is kept, in order', async () => {
  const t = setup()
  await t.start()
  await t.hear('', 1000)
  t.labs.state.held = true
  await t.hear('first', 500)
  await t.hear('second', 500)
  assert.equal(t.labs.realtime.length, 0)
  t.labs.release()
  await t.hear('third', 300)
  await t.hear('', 700)
  assert.deepEqual(t.users(), ['first second third'])
  assert.deepEqual(t.labs.uploads, [])
})

test('an utterance that ended before the connection was there is still recognized', async () => {
  const t = setup()
  await t.start()
  await t.hear('', 1000)
  t.labs.state.held = true
  await t.hear('yes', 400)
  await t.hear('', 700)
  assert.deepEqual(t.users(), [])
  t.labs.release()
  await settled()
  assert.deepEqual(t.users(), ['yes'])
  assert.deepEqual(t.labs.uploads, [])
})

test('speech too short to be sent as it is spoken is uploaded', async () => {
  const t = setup()
  await t.start()
  await t.hear('', 1000)
  await t.hear('no', 150)
  await t.hear('', 700)
  assert.deepEqual(t.users(), ['no'])
  assert.deepEqual(t.labs.realtime, [])
  assert.equal(t.labs.uploads.length, 1)
})

test('guard: a long utterance is ended in segments before ElevenLabs does it, no word lost', async () => {
  const t = setup()
  await t.start()
  await t.hear('', 1000)
  // A pause of the speaker after 20 s, and then 40 s without one.
  await t.hear('one', 21_000)
  await t.hear('', 200)
  await t.hear('two', 32_000)
  await t.hear('three', 5000)
  await t.hear('', 700)
  assert.deepEqual(t.labs.realtime[0].segments, ['one', 'two', 'two three'])
  assert.deepEqual(t.users(), ['one two two three'])
  assert.deepEqual(t.labs.uploads, [])
})

test('guard: a segment ElevenLabs ended by itself is not taken for the last one', async () => {
  const t = setup()
  await t.start()
  await t.hear('', 1000)
  await t.hear('delete', 1000)
  t.labs.realtime[0].commit()
  await t.hear('nothing', 1000)
  await t.hear('', 700)
  assert.deepEqual(t.users(), ['delete nothing'], 'the whole recording is recognized again')
  assert.equal(t.labs.uploads.length, 1)
})

test('guard: words are taken only when the last segment has come', async () => {
  const t = setup()
  await t.start()
  await t.hear('', 1000)
  await t.hear('one', 20_500)
  t.labs.state.held = true
  await t.hear('', 100)
  await t.hear('two', 1000)
  await t.hear('', 700)
  assert.deepEqual(t.users(), [])
  t.labs.release()
  await settled()
  assert.deepEqual(t.users(), ['one two'])
})

test('guard: a connection lost on the way: the whole recording is uploaded, never a part taken', async () => {
  const t = setup()
  await t.start()
  await t.hear('', 1000)
  await t.hear('one', 21_000)
  await t.hear('', 100)
  await t.hear('two', 500)
  assert.deepEqual(t.labs.realtime[0].segments, ['one'])
  t.labs.realtime[0].drop(1006)
  await t.hear('three', 500)
  await t.hear('', 700)
  assert.deepEqual(t.users(), ['one two three'])
  const [{ form, headers, url }] = t.labs.uploads
  assert.equal(form!.get('model_id'), 'scribe_v3')
  assert.equal(form!.get('tag_audio_events'), 'false')
  assert.equal((form!.get('file') as File).name, 'audio.wav')
  assert.equal(headers['xi-api-key'], t.labs.apiKey)
  assert.equal(url.search, '')
  assert.deepEqual(t.errors(), [])
  assert.deepEqual(
    t.fallbacks.map((e) => (e as ElevenLabsError).code),
    [1006],
    'the host is told',
  )
})

test('ElevenLabs does not answer: the recording is uploaded after a while', async () => {
  const t = setup()
  await t.start()
  await t.hear('', 1000)
  await t.hear('hello', 500)
  t.labs.realtime[0].onmessage = null
  await t.hear('', 700)
  assert.deepEqual(t.users(), [])
  await t.clock.advance(5000)
  assert.deepEqual(t.users(), ['hello'])

  // Lost while the last words are awaited: at once, and no timer is left.
  await t.hear('', 1000)
  const timers = t.clock.pending()
  await t.hear('again', 500)
  t.labs.state.held = true
  await t.hear('', 700)
  t.labs.realtime[1].drop(1006)
  t.labs.release()
  await settled()
  assert.deepEqual(t.users(), ['hello', 'again'])
  assert.equal(t.clock.pending(), timers)
})

test('nothing works: the error is told, the utterance is incomplete, the session goes on', async () => {
  const t = setup({ credentials: () => ({ apiKey: 'xi-wrong' }) })
  await t.start()
  await t.hear('', 1000)
  await t.hear('hello', 500)
  await t.hear('', 700)
  assert.deepEqual(t.heard, [])
  const [error] = t.errors() as ElevenLabsError[]
  assert.ok(error instanceof ElevenLabsError)
  assert.equal(error.code, 'invalid_api_key')
  assert.equal(t.session.getSnapshot().microphone, 'on')
})

test('the host cannot give a credential: its own error is told', async () => {
  const t = setup({
    credentials: () => {
      throw new Error('signed out')
    },
  })
  await t.start()
  await t.hear('', 1000)
  await t.hear('hello', 500)
  await t.hear('', 700)
  assert.deepEqual(
    t.errors().map((e) => (e as Error).message),
    ['signed out'],
  )
})

test('any other recording is uploaded, with its language and its name', async () => {
  const t = setup({ recordingModel: 'scribe_v2' })
  assert.equal(
    await t.speech.transcribe(recorded(' hi there ', 'audio/mp4'), context('nb-NO')),
    'hi there',
  )
  const [{ form }] = t.labs.uploads
  assert.equal((form!.get('file') as File).name, 'audio.m4a')
  assert.equal(form!.get('language_code'), 'no')
  assert.equal(form!.get('model_id'), 'scribe_v2')
  await t.speech.transcribe(recorded('x'), context('x-klingon'))
  assert.equal(t.labs.uploads[1].form!.get('language_code'), null, 'not a language it could know')
})

test('an upload can be cancelled, and does not wait for ever', async () => {
  const t = setup()
  t.labs.state.held = true
  const controller = new AbortController()
  const cancelled = t.speech.transcribe(recorded('a'), { lang: '', signal: controller.signal })
  await settled()
  controller.abort(new Error('mine'))
  await assert.rejects(cancelled, /mine/)
  const late = t.speech.transcribe(recorded('a'), context())
  const failed = assert.rejects(late, (err) => err instanceof ElevenLabsError)
  await t.clock.advance(30_000)
  await failed
  assert.equal(t.clock.pending(), 0)
})

test('guard: a credential that never comes holds up neither the next words nor a cancel', async () => {
  const t = setup({
    credentials: (use) =>
      use === 'batch_scribe' ? new Promise(() => {}) : { apiKey: t.labs.apiKey },
  })
  await t.start()
  await t.hear('', 1000)
  await t.hear('one', 1000)
  t.labs.realtime[0].drop(1006)
  await t.hear('', 700)
  await t.hear('two', 1000)
  await t.hear('', 700)
  assert.deepEqual(t.users(), [], 'in their order')
  await t.clock.advance(30_000)
  assert.deepEqual(t.users(), ['two'])
  assert.match(String(t.errors()[0]), /did not answer in time/)
  t.session.dispose()
  const controller = new AbortController()
  const cancelled = t.speech.transcribe(recorded('a'), { lang: '', signal: controller.signal })
  await settled()
  controller.abort(new Error('mine'))
  await assert.rejects(cancelled, /mine/)
  assert.equal(t.clock.pending(), 0)
})

test('a host’s onFallback that throws does not cost the words', async (ctx) => {
  const logged = ctx.mock.method(console, 'error', () => {})
  const t = setup({
    onFallback: () => {
      throw new Error('mine')
    },
  })
  await t.start()
  await t.hear('', 1000)
  await t.hear('hello', 1000)
  t.labs.realtime[0].drop(1006)
  await t.hear('', 700)
  assert.deepEqual(t.users(), ['hello'])
  assert.equal(logged.mock.callCount(), 1)
})

test('a pause that ends a segment and then the utterance: nothing is paid for twice', async () => {
  for (let ms = 17_800; ms <= 20_400; ms += 200) {
    const t = setup()
    await t.start()
    await t.hear('', 1000)
    await t.hear('one', ms)
    await t.hear('', 700)
    assert.deepEqual([t.users(), t.fallbacks, t.labs.uploads], [['one'], [], []], `${ms}`)
    t.session.dispose()
  }
})

test('a recognition that failed before its end leaves no timer', async () => {
  const t = setup()
  await t.start()
  await t.hear('', 1000)
  await t.hear('hello', 1000)
  t.labs.realtime[0].drop(1006)
  t.labs.state.held = true
  await t.hear('', 700)
  t.session.stop()
  await settled()
  assert.equal(t.clock.pending(), 0)
})

test('guard: a credential that comes after the cancel uploads nothing', async () => {
  let give!: (credential: { apiKey: string }) => void
  let requests = 0
  const t = setup({
    credentials: () => new Promise((resolve) => (give = resolve)),
    fetch: async () => {
      requests++
      return new Response('{}')
    },
  })
  const controller = new AbortController()
  const { signal } = controller
  const cancelled = assert.rejects(t.speech.transcribe(recorded('a'), { lang: '', signal }), /mine/)
  controller.abort(new Error('mine'))
  await cancelled
  give({ apiKey: t.labs.apiKey })
  await settled()
  assert.equal(requests, 0)
})

test('an upload that is given up is ended, not only forgotten', async () => {
  const signals: AbortSignal[] = []
  const t = setup({
    fetch: (_, init) => {
      signals.push(init!.signal!)
      return new Promise(() => {})
    },
  })
  const late = assert.rejects(t.speech.transcribe(recorded('a'), context()), /in time/)
  await t.clock.advance(30_000)
  await late
  assert.deepEqual(
    signals.map((s) => s.aborted),
    [true],
  )
})

test('guard: nothing is asked of ElevenLabs for a recording that was cancelled before', async () => {
  const t = setup()
  const signal = AbortSignal.abort(new Error('mine'))
  await assert.rejects(t.speech.transcribe(recorded('a'), { lang: '', signal }), /mine/)
  await assert.rejects(t.speech.synthesize('a', { signal }), /mine/)
  assert.deepEqual(t.asked, [])
})

// ── approvals: what a reply was recorded with ──

test('a spoken "yes" to a question approves', async () => {
  const t = setup()
  await t.start()
  await t.hear('', 1000)
  const decision = t.session.requestApproval({ id: 'a', question: 'Send it?' })
  await settled()
  await t.audio.end()
  await t.hear('', 1000)
  await t.hear('yes', 500)
  await t.hear('', 700)
  assert.equal((await decision).decision, 'allow')
})

test('guard: a recording has nothing that was heard before it was asked for', async () => {
  const t = setup()
  await t.input.detector.start(
    () => {},
    () => {},
  )
  const first = await t.input.record!()
  // Half of this piece is older than the next recording.
  const second = await t.input.record!()
  await t.clock.advance(45)
  t.mic.hear(t.labs.sound('older', 40))
  await t.clock.advance(40)
  t.mic.hear(t.labs.sound('newer', 40))
  first.cancel()
  const { blob, durationMs, mediaType } = await second.stop()
  assert.equal(durationMs, 40)
  assert.equal(mediaType, 'audio/wav')
  assert.deepEqual(
    [...new Set(new Int16Array(await blob.arrayBuffer(), 44))],
    [...new Set(t.labs.sound('newer', 1))],
  )
  await second.ended
  await assert.rejects(first.stop())
})

test('guard: sound a busy page is given late is not of a recording asked for since', async () => {
  const t = setup()
  await t.input.detector.start(
    () => {},
    () => {},
  )
  const recording = await t.input.record!()
  // Eight pieces waited for it, half of the last one too: then the page keeps up again.
  await t.clock.advance(20)
  for (let i = 0; i < 8; i++) t.mic.hear(t.labs.sound('older', 40))
  for (let i = 0; i < 10; i++) {
    await t.clock.advance(40)
    t.mic.hear(t.labs.sound('newer', 40))
  }
  const { blob } = await recording.stop()
  const { length } = new Int16Array(await blob.arrayBuffer(), 44)
  assert.equal(length, 16 * 400)
  assert.deepEqual(
    [...new Set(new Int16Array(await blob.arrayBuffer(), 44))],
    [...new Set(t.labs.sound('newer', 1))],
  )
})

// ── text to speech ──

test('an answer is read sentence by sentence, with the voice and its settings', async () => {
  const t = setup({ voiceSettings: { stability: 0.4, speed: 1.1 } })
  t.answers.push('One two. Three four.')
  await t.start()
  await t.hear('', 1000)
  await t.hear('hello', 500)
  await t.hear('', 700)
  await t.audio.end()
  await t.audio.end()
  const agent = t.events.find((e) => e.type === 'agent')
  assert.equal(agent?.type === 'agent' && agent.spoken, 'One two. Three four.')
  assert.equal(t.labs.voices.length, 2)
  const [{ url, sent }] = t.labs.voices
  assert.equal(url.pathname, '/v1/text-to-speech/voice%2F1/stream-input')
  assert.equal(url.searchParams.get('model_id'), 'eleven_flash_v2_5')
  assert.equal(url.searchParams.get('output_format'), 'mp3_44100_128')
  assert.deepEqual(sent[0].voice_settings, { stability: 0.4, speed: 1.1 })
  assert.deepEqual(sent.slice(1), [{ text: 'One two. ' }, { text: '' }])
})

test('the audio is all of it, as one file', async () => {
  const t = setup()
  const blob = await t.speech.synthesize('Bonjour.', context('fr-CA'))
  assert.equal(blob.type, 'audio/mpeg')
  assert.equal(await blob.text(), 'mp3:Bonjour. ')
  assert.equal(t.labs.voices[0].url.searchParams.get('language_code'), 'fr')
})

test('a model that does not take a language is not given one', async () => {
  const t = setup({ speechModel: 'eleven_multilingual_v2' })
  const signal = new AbortController().signal
  assert.ok(await t.speech.synthesize('Bonjour.', { lang: 'fr', signal }))
})

test('guard: a reading that was cut off is an error, not a shorter sentence', async () => {
  const t = setup()
  t.labs.state.held = true
  const reading = t.speech.synthesize('A long one.', context())
  await settled()
  const [socket] = t.labs.voices
  socket.say({ audio: btoa('mp3:A lo') })
  socket.drop(1000)
  await assert.rejects(reading, (err) => err instanceof ElevenLabsError && err.code === 1000)
})

test('a reading that stalls or has no audio fails, and one that is stopped lets go', async () => {
  const t = setup()
  t.labs.state.held = true
  const reading = t.speech.synthesize('One.', context())
  const failed = assert.rejects(reading, ElevenLabsError)
  await t.clock.advance(9000)
  t.labs.voices[0].say({ audio: btoa('mp3:') })
  await t.clock.advance(9000)
  assert.equal(t.labs.voices[0].closed, undefined, 'it is still sending')
  await t.clock.advance(1000)
  await failed

  const empty = t.speech.synthesize('…', context())
  await settled()
  t.labs.voices[1].say({ audio: null, isFinal: true })
  await assert.rejects(empty, ElevenLabsError)

  const controller = new AbortController()
  const stopped = t.speech.synthesize('Two.', { signal: controller.signal })
  await settled()
  controller.abort(new Error('mine'))
  await assert.rejects(stopped, /mine/)
  assert.ok(t.labs.voices.every((s) => s.closed !== undefined))
  assert.equal(t.clock.pending(), 0)
})

test('a voice that cannot be had ends the answer with the error', async () => {
  const t = setup({ speechModel: 'eleven_v3' })
  t.answers.push('One.')
  await t.start()
  await t.hear('', 1000)
  await t.hear('hello', 500)
  await t.hear('', 700)
  const agent = t.events.find((e) => e.type === 'agent')
  const error = agent?.type === 'agent' ? (agent.error as ElevenLabsError) : undefined
  assert.equal(error?.code, 'invalid_model')
  assert.equal(t.session.getSnapshot().microphone, 'on')
})

// ── credentials ──

test('tokens of your server do for everything, one of the right type for each call', async () => {
  const t: ReturnType<typeof setup> = setup({
    credentials: async (use) => ({ token: t.labs.mint(use) }),
  })
  t.answers.push('Fine.')
  await t.start()
  await t.hear('', 1000)
  await t.hear('hello', 500)
  await t.hear('', 700)
  assert.equal(await t.speech.transcribe(recorded('uploaded'), context()), 'uploaded')
  assert.deepEqual(t.users(), ['hello'])
  assert.deepEqual(t.asked, ['realtime_scribe', 'tts_websocket', 'batch_scribe'])
  assert.deepEqual(t.errors(), [])
  assert.ok(t.labs.requests.every((r) => !('xi-api-key' in r.headers)))
  assert.equal(t.labs.requests.length, 1, 'no token is made in the page')
})

test('guard: the key goes to ElevenLabs only: no redirect, no address, no unknown region', async () => {
  const t = setup()
  t.answers.push('Fine.')
  await t.start()
  await t.hear('', 1000)
  await t.hear('hello', 500)
  await t.hear('', 700)
  await t.speech.transcribe(recorded('uploaded'), context())
  assert.equal(t.labs.requests.length, 2)
  for (const init of t.labs.requestInits) {
    assert.equal(init.redirect, 'error')
    assert.equal(init.credentials, 'omit')
  }
  for (const { url } of [...t.labs.requests, ...t.labs.sockets])
    assert.ok(!String(url).includes(t.labs.apiKey))
  for (const region of ['evil.example/', 'constructor', 'default2'])
    assert.throws(() => setup({ region: region as never }), TypeError)
})

test('a region, and no logging, for every call', async () => {
  const t = setup({ region: 'eu', logging: false }, { host: 'api.eu.residency.elevenlabs.io' })
  t.answers.push('Fine.')
  await t.start()
  await t.hear('', 1000)
  await t.hear('hello', 500)
  await t.hear('', 700)
  await t.speech.transcribe(recorded('uploaded'), context())
  assert.deepEqual(t.errors(), [])
  for (const { url } of [...t.labs.sockets, ...t.labs.uploads])
    assert.equal(url.searchParams.get('enable_logging'), 'false')
})

test('guard: the credential is in no event, error, snapshot or console line', async () => {
  const lines: unknown[] = []
  const methods = ['log', 'info', 'warn', 'error', 'debug'] as const
  const before = methods.map((m) => console[m])
  for (const m of methods) console[m] = (...args: unknown[]) => void lines.push(args)
  try {
    const errors: unknown[] = []
    const secrets: string[] = []
    const failing = async (options: Partial<ElevenLabsSpeechOptions>) => {
      const t: ReturnType<typeof setup> = setup({
        ...options,
        credentials: (use) => {
          const credential = options.credentials
            ? options.credentials(use)
            : { apiKey: t.labs.apiKey }
          const parts =
            typeof credential === 'string' ? [credential] : Object.values(credential ?? {})
          secrets.push(...parts.filter(Boolean))
          return credential
        },
      })
      t.answers.push('Fine.')
      await t.start()
      await t.hear('', 1000)
      await t.hear('hello', 500)
      await t.hear('', 700)
      for (const run of [
        () => t.speech.synthesize('a', context()),
        () => t.speech.transcribe(recorded('a'), context()),
      ])
        await run().catch((err) => errors.push(err))
      errors.push(...t.events, ...t.fallbacks, t.session.getSnapshot())
      return t
    }
    await failing({ credentials: () => ({ apiKey: 'xi-wrong-key' }) })
    await failing({ credentials: () => ({ token: 'sutkn_spent' }) })
    // Not what the types ask for: V8 quotes it in its error.
    for (const wrong of ['xi-bare-key', undefined, { apiKey: undefined }])
      await failing({ credentials: () => wrong as never })
    await failing({ speechModel: 'nope', realtimeModel: 'nope', recordingModel: 'nope' })
    await failing({
      fetch: async (url, init) => {
        throw new TypeError(`Failed to fetch ${url} ${inspect(init)}`)
      },
      WebSocket: class {
        constructor(url: string) {
          throw new SyntaxError(`The URL '${url}' is invalid`)
        }
      } as never,
    })
    const t = setup()
    t.labs.state.held = true
    const dropped = t.speech.synthesize('a', context()).catch((err) => errors.push(err))
    await settled()
    t.labs.voices[0].drop(1008, `Bad key ${t.labs.apiKey}`)
    await dropped
    t.labs.state.held = false
    // The key where a code should be.
    t.labs.state.refusals.push({
      path: '/v1/speech-to-text',
      status: 400,
      body: { detail: { status: t.labs.apiKey, message: t.labs.apiKey } },
    })
    await t.speech.transcribe(recorded('a'), context()).catch((err) => errors.push(err))
    secrets.push(t.labs.apiKey)

    const seen = inspect([errors, lines], { depth: 12, showHidden: true })
    assert.ok(errors.filter((e) => e instanceof ElevenLabsError).length >= 9)
    for (const secret of secrets) assert.ok(!seen.includes(secret), secret)
    assert.ok(
      !/xi-|sutkn|wss:/.test(seen.replaceAll('xi-api-key', '')),
      'nor a part, nor an address',
    )
  } finally {
    methods.forEach((m, i) => (console[m] = before[i]))
  }
})

// ── the microphone ──

test('guard: stop lets the microphone, the connections and the detector go at once', async () => {
  const t = setup()
  await t.start()
  await t.hear('', 1000)
  await t.hear('hello', 500)
  assert.equal(t.labs.realtime[0].closed, undefined)
  t.session.stop()
  assert.equal(t.mic.open(), 0)
  assert.notEqual(t.labs.realtime[0].closed, undefined)
  assert.equal(t.detector.stopped, 1)
  await settled()
  assert.equal(t.clock.pending(), 0)
  assert.deepEqual(t.users(), [])
})

test('guard: stop while the last words are awaited: nothing is kept, nothing is uploaded', async () => {
  const t = setup()
  await t.start()
  await t.hear('', 1000)
  await t.hear('hello', 500)
  t.labs.state.held = true
  await t.hear('', 700)
  t.session.stop()
  assert.notEqual(t.labs.realtime[0].closed, undefined)
  t.labs.release()
  await settled()
  assert.deepEqual(t.users(), [])
  assert.deepEqual(t.labs.uploads, [])
  assert.equal(t.clock.pending(), 0)
})

test('guard: a microphone that opens after the stop is let go', async () => {
  const t = setup()
  let opened!: () => void
  t.mic.state.opening = () => new Promise((resolve) => (opened = resolve))
  const starting = assert.rejects(t.session.start())
  await settled()
  t.session.stop()
  opened()
  await starting
  await settled()
  assert.equal(t.mic.open(), 0)
  assert.equal(t.session.getSnapshot().microphone, 'off')
})

test('it can be started again after a stop', async () => {
  const t = setup()
  await t.start()
  await t.hear('', 1000)
  await t.hear('one', 500)
  t.session.stop()
  await t.start()
  await t.hear('', 1000)
  await t.hear('two', 500)
  await t.hear('', 700)
  assert.deepEqual(t.users(), ['two'])
  assert.equal(t.mic.open(), 1)
})

test('a refused microphone says so as the other recorders do', async () => {
  const t = setup()
  t.mic.state.opening = async () => {
    throw Object.assign(new Error('no'), { name: 'NotAllowedError' })
  }
  await assert.rejects(t.session.start())
  await settled()
  const { error, microphone } = t.session.getSnapshot()
  assert.equal((error as { code?: string }).code, 'not-allowed')
  assert.equal(microphone, 'off')
  assert.equal(t.mic.open(), 0)
  // Allowed after all.
  t.mic.state.opening = async () => {}
  await t.start()
  assert.equal(t.mic.open(), 1)
})

test('guard: a lost microphone ends the session', async () => {
  const t = setup()
  await t.start()
  await t.hear('', 1000)
  t.mic.opened[0].lose(new Error('unplugged'))
  await settled()
  const { error, microphone } = t.session.getSnapshot()
  assert.match(String(error), /unplugged/)
  assert.equal(microphone, 'off')
  assert.equal(t.mic.open(), 0)
})

// The recordings of an input by themselves: the transport lets go of most of them too.
const listening = async () => {
  const t = setup()
  await t.input.detector.start(
    () => {},
    () => {},
  )
  return { ...t, record: async () => await t.input.record!() }
}

test('guard: while two recordings run none is sent; then the one that is left', async () => {
  const t = await listening()
  const first = await t.record()
  await t.hear('older', 100)
  const second = await t.record()
  await t.hear('word', 500)
  assert.deepEqual(t.labs.sockets, [])
  first.cancel()
  await t.hear('word', 500)
  const audio = await second.stop()
  assert.equal(await t.speech.transcribe(audio, context()), 'word')
  assert.deepEqual(t.labs.uploads, [])
})

test('guard: a recording that is cancelled lets its connection go', async () => {
  const t = await listening()
  const recording = await t.record()
  await t.hear('word', 500)
  recording.cancel()
  await recording.ended
  assert.notEqual(t.labs.realtime[0].closed, undefined)
  await assert.rejects(recording.stop())
})

test('guard: the end of listening ends every recording, stopped or running', async () => {
  const t = await listening()
  const stopped = await t.record()
  await t.hear('word', 500)
  t.labs.state.held = true
  await stopped.stop()
  const running = await t.record()
  await t.hear('word', 500)
  t.input.detector.stop()
  assert.notEqual(t.labs.realtime[0].closed, undefined)
  await running.ended
  await assert.rejects(running.stop())
  await settled()
  assert.equal(t.clock.pending(), 0)
})

test('guard: a recording asked for before the end of listening does not begin after it', async () => {
  const t = await listening()
  let opened!: () => void
  t.mic.state.opening = () => new Promise((resolve) => (opened = resolve))
  const late = assert.rejects(t.record(), { code: 'failed' })
  await settled()
  t.input.detector.stop()
  opened()
  await late
  assert.equal(t.mic.open(), 0)
})

test('guard: a key that comes after the stop asks for no token', async () => {
  let give!: (credential: { apiKey: string }) => void
  let requests = 0
  const t = setup({
    credentials: () => new Promise((resolve) => (give = resolve)),
    fetch: async () => {
      requests++
      return new Response('{}')
    },
  })
  await t.start()
  await t.hear('', 1000)
  await t.hear('hello', 500)
  t.session.stop()
  give({ apiKey: t.labs.apiKey })
  await settled()
  assert.equal(requests, 0)
  assert.equal(t.clock.pending(), 0)
})

test('guard: the recognition of an utterance can be cancelled', async () => {
  const t = await listening()
  const recording = await t.record()
  await t.hear('word', 500)
  t.labs.state.held = true
  const audio = await recording.stop()
  const controller = new AbortController()
  const reading = t.speech.transcribe(audio, { lang: '', signal: controller.signal })
  await settled()
  controller.abort(new Error('mine'))
  await assert.rejects(reading, /mine/)
  assert.notEqual(t.labs.realtime[0].closed, undefined)
  assert.deepEqual(t.fallbacks, [])
  assert.deepEqual(t.labs.uploads, [])
})

test('an input keeps whose it is', () => {
  const t = setup({}, {}, { source: 'other' })
  assert.equal(t.input.source, 'other')
  assert.ok(!('source' in setup().input))
})
