import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Recording } from '../dist/index.js'
import {
  createChainedTransport,
  createVoiceSession,
  type ChainedTransportOptions,
  type VoiceFrame,
  type VoiceInput,
  type VoiceSessionEvent,
  type VoiceSessionOptions,
  type VoiceSource,
} from '../dist/voice-session.js'
import { fakeAudio, fakeClock, frames, settled } from './helpers/voice.ts'

// The chained transport under a real session: a fake microphone (frames and recordings), fake
// models, one fake audio element, and a clock moved by the frames.

/** A microphone: each recording holds what was `said` while it ran. */
const fakeInput = (source?: VoiceSource) => {
  let onFrame: ((f: VoiceFrame) => void) | undefined
  let onError: ((err: unknown) => void) | undefined
  const running = new Set<{ words: string[] }>()
  const state = {
    stopped: false,
    recordings: 0,
    failRecord: undefined as Error | undefined,
    stopping: Promise.resolve(),
    cancelled: 0,
    starting: async () => {},
  }
  const input: VoiceInput = {
    source,
    detector: {
      start: (frame, error) => {
        onFrame = frame
        onError = error
      },
      stop: () => {
        state.stopped = true
      },
    },
    record: async (): Promise<Recording> => {
      if (state.failRecord) throw state.failRecord
      state.recordings++
      await state.starting()
      const mine = { words: [] as string[] }
      running.add(mine)
      let cancelled = false
      return {
        startedAt: 0,
        ended: Promise.resolve(),
        cancel: () => {
          state.cancelled++
          cancelled = true
          running.delete(mine)
        },
        stop: async () => {
          running.delete(mine)
          await state.stopping
          if (cancelled) throw new Error('cancelled')
          const blob = new Blob([mine.words.join(' ') || '~'])
          return { blob, mediaType: 'audio/webm', durationMs: 1 }
        },
      }
    },
  }
  return {
    input,
    state,
    recording: () => running.size,
    listening: () => onFrame !== undefined,
    frame: (f: VoiceFrame) => onFrame!(f),
    fail: (err: unknown) => onError!(err),
    say: (words: string) => running.forEach((r) => r.words.push(words)),
  }
}

const setup = (
  options: Partial<ChainedTransportOptions> = {},
  sessionOptions: Partial<VoiceSessionOptions> = {},
) => {
  const mic = fakeInput('owner')
  const call = fakeInput('other')
  const audio = fakeAudio()
  const clock = fakeClock()
  const events: VoiceSessionEvent[] = []
  const heard: { text: string; source: VoiceSource; signal: AbortSignal }[] = []
  const read: string[] = []
  const synthesized: string[] = []
  const transport = createChainedTransport({
    inputs: [mic.input, call.input],
    transcribe: async (recorded) => {
      const text = await recorded.blob.text()
      read.push(text)
      return text === '~' ? '' : text
    },
    async *respond(text, { source, signal }) {
      heard.push({ text, source, signal })
      if (source === 'other') return
      yield 'First sentence. Second '
      yield 'sentence here. Third one.'
    },
    synthesize: async (text) => {
      synthesized.push(text)
      return new Blob([text])
    },
    createAudio: () => audio.element,
    objectUrl: audio.objectUrl,
    now: clock.now,
    // Barge-in from the first word; the guard of the opening has its own test.
    openingGuardMs: 0,
    ...options,
  })
  const session = createVoiceSession({
    transport,
    now: clock.now,
    setTimer: clock.setTimer,
    onEvent: (e) => events.push(e),
    approvals: { read: async ({ reply }) => (/yes/.test(reply) ? 'allow' : 'unclear') },
    ...sessionOptions,
  })
  const feed = async (who: typeof mic, isSpeech: boolean, ms: number) => {
    for (const f of frames(isSpeech, ms)) {
      await clock.advance(f.ms)
      who.frame(f)
      // The other microphone hears nothing - and says so.
      const other = who === mic ? call : mic
      if (other.listening()) other.frame({ ...f, speech: false })
    }
    await settled()
  }
  return {
    transport,
    mic,
    call,
    audio,
    clock,
    events,
    heard,
    read,
    synthesized,
    session,
    feed,
    /** Somebody says `words` for `ms`, and falls silent. */
    say: async (words: string, who = mic, ms = 600) => {
      await feed(who, true, 200)
      who.say(words)
      await feed(who, true, ms - 200)
      await feed(who, false, 800)
    },
    of: <T extends VoiceSessionEvent['type']>(type: T) =>
      events.filter((e) => e.type === type) as Extract<VoiceSessionEvent, { type: T }>[],
  }
}

test('a turn: heard, answered sentence by sentence, said, listening again', async () => {
  const h = setup()
  await h.session.start()
  await h.say('What is new?')
  assert.deepEqual(h.of('user'), [
    {
      type: 'user',
      id: 'utterance-1',
      source: 'owner',
      text: 'What is new?',
      at: 1000,
      forApproval: false,
    },
  ])
  assert.equal(h.session.getSnapshot().status, 'speaking')
  // The first sentence plays while only the next one has been made.
  assert.deepEqual(h.synthesized, ['First sentence.', 'Second sentence here.'])
  for (let i = 0; i < 3; i++) await h.audio.end()
  assert.deepEqual(h.of('agent'), [
    {
      type: 'agent',
      id: 'turn-2',
      text: 'First sentence. Second sentence here. Third one.',
      spoken: 'First sentence. Second sentence here. Third one.',
      interrupted: false,
    },
  ])
  assert.equal(h.session.getSnapshot().status, 'listening')
  h.session.stop()
  assert.ok(h.mic.state.stopped && h.call.state.stopped)
  await settled()
  assert.equal(h.mic.recording() + h.call.recording(), 0)
  assert.equal(h.audio.liveUrls(), 0)
  assert.equal(h.clock.pending(), 0)
})

test('barge-in: the answer stops and the transcript gets exactly what was said', async () => {
  const h = setup()
  await h.session.start()
  await h.say('What is new?')
  await h.audio.end()
  h.audio.element.currentTime = 5
  await h.feed(h.mic, true, 350)
  assert.deepEqual(
    h.events.slice(-2).map((e) => e.type),
    ['agent', 'barge-in'],
  )
  const [answer] = h.of('agent')
  assert.equal(answer.interrupted, true)
  assert.equal(answer.spoken, 'First sentence. Second')
  assert.ok(h.heard[0].signal.aborted)
  // What the person said over it is the next turn.
  h.mic.say('Wait, only December')
  await h.feed(h.mic, false, 800)
  assert.equal(h.heard.at(-1)?.text, 'Wait, only December')
})

test('the first sound of a conversation cannot be spoken over', async () => {
  const h = setup({ openingGuardMs: undefined })
  await h.session.start()
  await h.say('What is new?')
  assert.equal(h.session.getSnapshot().status, 'speaking')
  await h.feed(h.mic, true, 2400)
  assert.equal(h.of('barge-in').length, 0, 'its own voice, say, come back')
  assert.equal(h.of('user').length, 1, 'and no words are made of it')
  await h.feed(h.mic, true, 600)
  assert.equal(h.of('barge-in').length, 1, 'after 2.5 s of it the person is heard')
  h.mic.say('Wait, only December')
  await h.feed(h.mic, false, 800)
  assert.equal(h.heard.at(-1)?.text, 'Wait, only December')
})

test('what is said right after the first sound is heard', async () => {
  const h = setup({ openingGuardMs: undefined })
  await h.session.start()
  await h.say('What is new?')
  for (let i = 0; i < 3; i++) await h.audio.end()
  await h.feed(h.mic, false, 400)
  await h.say('And in December?')
  assert.equal(h.heard.at(-1)?.text, 'And in December?')
})

test('an "uh-huh" under the agent’s voice does not stop it, and is not sent anywhere', async () => {
  const h = setup()
  await h.session.start()
  await h.say('What is new?')
  await h.feed(h.mic, true, 200)
  h.mic.say('uh-huh')
  await h.feed(h.mic, false, 800)
  assert.equal(h.session.getSnapshot().status, 'speaking')
  assert.deepEqual(h.read, ['What is new?'])
  assert.equal(h.heard.length, 1)
})

test('an answer that ignores its signal is left behind, and a new question replaces an old one', async () => {
  let closed = 0
  const h = setup({
    respond: (text) => ({
      [Symbol.asyncIterator]: () => ({
        next: () =>
          text === 'slow'
            ? new Promise<IteratorResult<string>>(() => {})
            : Promise.resolve({ done: true as const, value: undefined }),
        return: async () => (closed++, { done: true as const, value: undefined }),
      }),
    }),
  })
  await h.session.start()
  await h.say('slow')
  assert.equal(h.session.getSnapshot().status, 'thinking')
  await h.say('another')
  assert.equal(closed, 1)
  assert.equal(h.session.getSnapshot().status, 'listening')
  assert.deepEqual(
    h.of('agent').map((a) => [a.interrupted, a.spoken]),
    [
      [true, ''],
      [false, ''],
    ],
  )
})

test('others in a call are heard and marked, and do not stop the agent', async () => {
  const h = setup()
  await h.session.start()
  await h.say('What is new?')
  await h.feed(h.call, true, 1000)
  h.call.say('We talk about sales')
  assert.equal(h.session.getSnapshot().status, 'speaking')
  await h.feed(h.call, false, 800)
  assert.deepEqual(
    h.of('user').map((u) => [u.source, u.text]),
    [
      ['owner', 'What is new?'],
      ['other', 'We talk about sales'],
    ],
  )
  assert.equal(h.heard.length, 1, 'answered after the answer under way')
  for (let i = 0; i < 3; i++) await h.audio.end()
  assert.equal(h.heard.at(-1)?.source, 'other')
  assert.equal(h.session.getSnapshot().status, 'listening')
})

test('an approval: the answer waits, the question is said whole, a yes after it allows', async () => {
  const h = setup()
  await h.session.start()
  await h.say('Send the report')
  const result = h.session.requestApproval({ id: 'a', question: 'Send `report.pdf` to Ivan?' })
  await settled()
  await h.audio.end()
  assert.ok(h.synthesized.includes('Send `report.pdf` to Ivan?'), 'not a word is left out')
  // The person cannot stop the question by speaking over it.
  await h.feed(h.mic, true, 400)
  await h.feed(h.mic, false, 800)
  assert.equal(h.session.getSnapshot().approval?.waiting, false)
  await h.audio.end()
  assert.equal(h.session.getSnapshot().approval?.waiting, true)
  assert.equal(h.session.getSnapshot().status, 'listening')
  await h.feed(h.mic, false, 700)
  await h.say('yes')
  assert.equal((await result).decision, 'allow')
  assert.equal(h.of('user').at(-1)?.forApproval, true)
  assert.equal(h.heard.length, 1, 'the yes is not sent to the agent')
  await settled()
  assert.equal(h.session.getSnapshot().status, 'speaking', 'the answer goes on')
})

test('guard: a reply is never read with what was said before the question ended', async () => {
  const h = setup()
  await h.session.start()
  const result = h.session.requestApproval({ id: 'a', question: 'Delete everything?' })
  await settled()
  // A "yes" too short to be an utterance, over the question: it is in the recording.
  await h.feed(h.mic, true, 100)
  h.mic.say('yes')
  await h.audio.end()
  await h.feed(h.mic, false, 1000)
  // Then a cough after the question.
  await h.feed(h.mic, true, 300)
  await h.feed(h.mic, false, 800)
  assert.deepEqual(h.read, ['~'])
  assert.equal(h.session.getSnapshot().approval?.waiting, true)
  h.session.stop()
  assert.equal((await result).reason, 'closed')
})

test('guard: another participant’s yes does not approve', async () => {
  const h = setup()
  await h.session.start()
  const result = h.session.requestApproval({ id: 'a', question: 'Delete everything?' })
  await settled()
  await h.audio.end()
  await h.feed(h.mic, false, 700)
  await h.say('yes', h.call)
  assert.equal(h.of('user')[0].forApproval, false)
  assert.equal(h.session.getSnapshot().approval?.waiting, true)
  await h.clock.advance(30_000)
  assert.equal((await result).reason, 'timeout')
})

test('quiet is not kept: the recording is started anew, two at a time at most', async () => {
  const h = setup()
  await h.session.start()
  h.mic.say('something long ago')
  for (let i = 0; i < 100; i++) {
    await h.feed(h.mic, false, 100)
    assert.ok(h.mic.recording() <= 2)
  }
  await h.say('now')
  assert.deepEqual(h.read, ['now'])
})

test('a failed answer, sentence or recognition is told, and the session goes on', async () => {
  const broken = setup({
    // eslint-disable-next-line require-yield
    async *respond() {
      throw new Error('model')
    },
  })
  await broken.session.start()
  await broken.say('Hi')
  assert.match(String(broken.of('agent')[0].error), /model/)
  assert.equal(broken.session.getSnapshot().status, 'listening')

  const mute = setup({
    synthesize: async () => {
      throw new Error('tts')
    },
  })
  await mute.session.start()
  await mute.say('Hi')
  assert.match(String(mute.of('agent')[0].error), /tts/)
  assert.equal(mute.of('agent')[0].spoken, '')
  const refused = await mute.session.requestApproval({ id: 'a', question: 'Send it?' })
  assert.equal(refused.reason, 'not-spoken')

  const deaf = setup({
    transcribe: async () => {
      throw new Error('stt')
    },
  })
  await deaf.session.start()
  await deaf.say('Hi')
  assert.match(String(deaf.of('error')[0].error), /stt/)
  assert.equal(deaf.session.getSnapshot().status, 'listening')
  assert.equal(deaf.heard.length, 0)
})

test('the microphone refused: start rejects and nothing is left; lost later: the session ends', async () => {
  const h = setup()
  h.mic.state.failRecord = new Error('not-allowed')
  await assert.rejects(h.session.start(), /not-allowed/)
  assert.equal(h.session.getSnapshot().microphone, 'off')
  assert.ok(h.mic.state.stopped && h.call.state.stopped)
  assert.equal(h.call.recording(), 0)
  h.mic.state.failRecord = undefined
  await h.session.start()
  h.mic.fail(new Error('unplugged'))
  assert.equal(h.session.getSnapshot().microphone, 'off')
  assert.match(String(h.session.getSnapshot().error), /unplugged/)
  assert.deepEqual(
    h.of('ended').map((e) => e.reason),
    ['error', 'error'],
  )
})

test('say waits for the person to finish; stop cuts the answer and still tells it', async () => {
  const h = setup()
  await h.session.start()
  await h.feed(h.mic, true, 400)
  const said = h.session.say('The report is ready. Anything else?')
  await settled()
  assert.equal(h.session.getSnapshot().status, 'listening')
  await h.feed(h.mic, false, 800)
  assert.equal(h.session.getSnapshot().status, 'speaking')
  await h.audio.end()
  await h.audio.end()
  assert.deepEqual(await said, { completed: true, spoken: 'The report is ready. Anything else?' })

  await h.say('What is new?')
  await h.audio.end()
  h.session.stop()
  assert.deepEqual(
    h.events.slice(-2).map((e) => e.type),
    ['agent', 'ended'],
  )
  assert.equal(h.of('agent').at(-1)?.spoken, 'First sentence.')
  await assert.rejects(async () => h.session.say('x').then((r) => assert.ok(r.completed)))
})

test('guard: sound inside the echo window is never read with a later reply', async () => {
  // Too short to be an utterance; and one the detector never notices.
  for (const noticed of [true, false]) {
    const h = setup()
    await h.session.start()
    const result = h.session.requestApproval({ id: 'a', question: 'Delete everything?' })
    await settled()
    await h.feed(h.mic, false, 1000)
    await h.audio.end()
    await h.feed(h.mic, false, 50)
    h.mic.say('yes')
    await h.feed(h.mic, noticed, 100)
    await h.feed(h.mic, false, noticed ? 1500 : 200)
    // A cough.
    await h.feed(h.mic, true, 300)
    await h.feed(h.mic, false, 800)
    assert.deepEqual(h.read, ['~'], `noticed: ${noticed}`)
    assert.equal(h.session.getSnapshot().approval?.waiting, true)
    h.session.stop()
    await result
  }
})

test('guard: a discarded sound is not read with the next utterance', async () => {
  const h = setup()
  await h.session.start()
  await h.feed(h.mic, true, 100)
  h.mic.say('yes')
  await h.feed(h.mic, false, 800)
  await h.say('go on')
  assert.deepEqual(h.read, ['go on'])
})

test('an utterance brings little of the quiet before it, and all of its own beginning', async () => {
  const h = setup()
  await h.session.start()
  for (let quietMs = 2000; quietMs < 4000; quietMs += 50) {
    h.read.length = 0
    h.mic.say('old')
    await h.feed(h.mic, false, quietMs + 1000)
    // The detector is late: the word begins before the first frame of speech.
    h.mic.say('begin')
    await h.feed(h.mic, false, 100)
    await h.say('end')
    assert.deepEqual(h.read, ['begin end'], `${quietMs}`)
  }
})

test('guard: a detector that runs behind says so, and a yes said over the question is none', async () => {
  const h = setup()
  await h.session.start()
  const result = h.session.requestApproval({ id: 'a', question: 'Delete everything?' })
  await h.clock.advance(1000)
  await h.audio.end()
  // The frames come 600 ms late: the speech began 100 ms before the question ended.
  await h.clock.advance(550)
  for (const f of frames(true, 400)) {
    h.mic.frame({ ...f, lagMs: 600 })
    await h.clock.advance(50)
  }
  h.mic.say('yes')
  for (const f of frames(false, 800)) {
    h.mic.frame({ ...f, lagMs: 600 })
    await h.clock.advance(50)
  }
  assert.equal(h.of('user')[0].text, 'yes')
  assert.equal(h.of('approval').length, 0)
  h.session.stop()
  assert.equal((await result).decision, 'deny')
})

test('a slow recognition: every utterance has its own words, in order, and one recorder runs', async () => {
  const answers: (() => void)[] = []
  const h = setup({
    transcribe: async (recorded) => {
      const text = await recorded.blob.text()
      await new Promise<void>((resolve) => answers.push(resolve))
      return text
    },
  })
  await h.session.start()
  for (const word of ['one', 'two', 'three']) {
    await h.say(word)
    assert.ok(h.mic.recording() <= 2, `${h.mic.recording()} recorders`)
  }
  for (let i = 0; i < 3; i++) {
    answers[i]()
    await settled()
  }
  assert.deepEqual(
    h.of('user').map((u) => u.text),
    ['one', 'two', 'three'],
  )
})

test('guard: after stop no recorder runs, whatever the recognition does', async () => {
  const h = setup({ transcribe: () => new Promise<string>(() => {}) })
  await h.session.start()
  await h.say('one')
  await h.say('two')
  await h.feed(h.mic, true, 400)
  h.session.stop()
  await settled()
  assert.equal(h.mic.recording() + h.call.recording(), 0)
})

test('guard: a microphone that opens after stop is let go', async () => {
  const mic = fakeInput()
  const { record } = mic.input
  let give!: () => void
  mic.input.record = async () => {
    await new Promise<void>((resolve) => (give = resolve))
    return record!()
  }
  const h = setup({ inputs: mic.input })
  const starting = h.session.start()
  h.session.stop()
  await assert.rejects(starting)
  give()
  await settled()
  assert.equal(mic.recording(), 0)
})

test('an "uh-huh" across the end of a sentence does not stop the answer', async () => {
  const h = setup()
  await h.session.start()
  await h.say('What is new?')
  await h.feed(h.mic, true, 200)
  h.mic.say('uh-huh')
  await h.audio.end()
  await h.feed(h.mic, false, 800)
  assert.equal(h.heard.length, 1)
  assert.equal(h.session.getSnapshot().status, 'speaking')
  await h.audio.end()
  await h.audio.end()
  assert.equal(h.of('agent')[0].interrupted, false)
})

test('a question begun under the last words of a sentence is heard', async () => {
  const h = setup()
  await h.session.start()
  await h.say('What is new?')
  await h.feed(h.mic, true, 200)
  h.mic.say('And in December?')
  await h.audio.end()
  await h.feed(h.mic, true, 1000)
  await h.feed(h.mic, false, 800)
  assert.equal(h.heard.at(-1)?.text, 'And in December?')
  assert.equal(h.of('agent')[0].interrupted, true)
})

test('guard: several inputs must each say whose they are', () => {
  const nobody = fakeInput().input
  const make = (inputs: VoiceInput[]) => () =>
    createChainedTransport({
      inputs,
      transcribe: async () => '',
      respond: async function* () {},
      synthesize: async () => new Blob([]),
    })
  assert.throws(make([fakeInput('owner').input, nobody]), TypeError)
  assert.throws(make([nobody, nobody]), TypeError)
  assert.doesNotThrow(make([nobody]))
  assert.doesNotThrow(make([fakeInput('owner').input, fakeInput('other').input]))
})

test('interrupt and the end of the session start no answer that waits', async () => {
  const h = setup({}, { maxDurationMs: 20_000 })
  await h.session.start()
  await h.say('What is new?')
  await h.say('We talk about sales', h.call)
  h.session.interrupt()
  await settled()
  assert.equal(h.heard.length, 1)
  assert.equal(h.session.getSnapshot().status, 'listening')

  await h.say('What is new?')
  await h.say('And about costs', h.call)
  const before = h.heard.length
  await h.clock.advance(20_000)
  assert.equal(h.session.getSnapshot().microphone, 'off')
  assert.equal(h.heard.length, before)
})

test('the audio of the second sentence fails: the first is said to its end', async () => {
  const h = setup({
    synthesize: async (text) => {
      if (text.startsWith('Second')) throw new Error('tts')
      return new Blob([text])
    },
  })
  await h.session.start()
  await h.say('What is new?')
  assert.equal(h.session.getSnapshot().status, 'speaking')
  assert.equal(h.of('agent').length, 0)
  await h.audio.end()
  assert.equal(h.of('agent')[0].spoken, 'First sentence.')
  assert.match(String(h.of('agent')[0].error), /tts/)
})

test('a recorder slow to stop: neither it nor the next utterance loses a word', async () => {
  const h = setup()
  await h.session.start()
  let stopped!: () => void
  h.mic.state.stopping = new Promise((resolve) => (stopped = resolve))
  await h.say('one')
  await h.say('two')
  await h.feed(h.mic, false, 5000)
  stopped()
  await settled()
  await settled()
  assert.deepEqual(h.read, ['one', 'two'])
})

test('guard: stop lets go of a recorder that is still stopping', async () => {
  const h = setup()
  await h.session.start()
  h.mic.state.stopping = new Promise(() => {})
  await h.say('one')
  const before = h.mic.state.cancelled
  h.session.stop()
  await settled()
  // The one that listens on, and the one of the utterance.
  assert.equal(h.mic.state.cancelled - before, 2)
})

test('guard: a reply right after the echo window is read without what the window heard', async () => {
  for (let quietMs = 100; quietMs <= 600; quietMs += 50) {
    const h = setup()
    await h.session.start()
    const result = h.session.requestApproval({ id: 'a', question: 'Delete everything?' })
    await settled()
    await h.feed(h.mic, false, 1000)
    await h.audio.end()
    h.mic.say('yes')
    await h.feed(h.mic, false, quietMs)
    await h.feed(h.mic, true, 300)
    await h.feed(h.mic, false, 800)
    assert.equal(h.of('approval').length, 0, `${quietMs}`)
    h.session.stop()
    assert.equal((await result).decision, 'deny')
  }
})

// A recorder that takes `startupMs` to run, and somebody who says "don't send it" word by word.
// The detector notices speech `delayMs` after it began, and does not say so.
const refusal = async (
  startupMs: number,
  replyAfterMs: number,
  { lagMs = 0, delayMs = 0, first }: { lagMs?: number; delayMs?: number; first?: string } = {},
) => {
  const h = setup(
    {},
    {
      approvals: {
        read: async ({ reply }) =>
          /don't/.test(reply) ? 'deny' : /send it/.test(reply) ? 'allow' : 'unclear',
      },
    },
  )
  h.mic.state.starting = () =>
    new Promise((resolve) => void h.clock.setTimer(() => resolve(), startupMs))
  const starting = h.session.start()
  await h.clock.advance(startupMs)
  await starting
  const asking = h.session.requestApproval({ id: 'a', question: 'Send the report?' })
  // The frames of 10 ms; the detector tells of each `lagMs` after it was heard.
  const late: { speech: boolean; at: number }[] = []
  const hear = async (speech: boolean, ms: number) => {
    for (let t = 0; t < ms; t += 10) {
      await h.clock.advance(10)
      late.push({ speech, at: h.clock.now() })
      while (late.length && late[0].at + lagMs <= h.clock.now())
        h.mic.frame({ speech: late.shift()!.speech, ms: 10, lagMs })
    }
  }
  await hear(false, 1500)
  await h.audio.end()
  await hear(false, replyAfterMs)
  if (first) {
    await hear(true, 200)
    h.mic.say(first)
    // The pause that ends an utterance, and the next one begins at once.
    await hear(false, 720)
  }
  h.mic.say("don't")
  await hear(false, delayMs)
  await hear(true, 400 - delayMs)
  h.mic.say('send it')
  await hear(true, 200)
  await hear(false, 900 + lagMs)
  const answer = {
    read: [...h.read],
    attempt: h.session.getSnapshot().approval?.attempt,
    allowed: h.of('approval').some((e) => e.decision === 'allow'),
    denied: h.of('approval').some((e) => e.decision === 'deny'),
  }
  h.session.stop()
  await asking
  return answer
}

test(
  'guard: "don’t send it" without its first word is never a yes',
  { timeout: 60_000 },
  async () => {
    let clipped = 0
    for (const startupMs of [0, 80, 150, 400])
      for (const replyAfterMs of [250, 260, 300, 400, 600])
        for (const lagMs of [0, 600]) {
          const a = await refusal(startupMs, replyAfterMs, { lagMs })
          const what = JSON.stringify({ startupMs, replyAfterMs, lagMs, ...a })
          assert.equal(a.allowed, false, what)
          if (a.read.some((r) => /send it/.test(r) && !/don't/.test(r))) {
            clipped++
            assert.equal(a.attempt, 2, `asked again: ${what}`)
          } else if (/don't/.test(a.read.join())) assert.equal(a.denied, true, what)
        }
    assert.ok(clipped > 5, `${clipped} clipped`)
  },
)

test('guard: the same for a refusal right after another utterance', async () => {
  let clipped = 0
  for (const startupMs of [80, 150, 400])
    for (const lagMs of [0, 600]) {
      const a = await refusal(startupMs, 600, { lagMs, first: 'hm' })
      assert.equal(a.allowed, false, JSON.stringify({ startupMs, lagMs, ...a }))
      if (a.read.includes('send it')) clipped++
    }
  assert.ok(clipped > 0)
})

test('a slow recorder and a reply in good time: a yes allows at the first try', async () => {
  const h = setup()
  h.mic.state.starting = () => new Promise((resolve) => void h.clock.setTimer(() => resolve(), 80))
  const starting = h.session.start()
  await h.clock.advance(80)
  await starting
  const asking = h.session.requestApproval({ id: 'a', question: 'Send the report?' })
  await h.feed(h.mic, false, 1500)
  await h.audio.end()
  await h.feed(h.mic, false, 700)
  await h.say('yes')
  assert.equal((await asking).decision, 'allow')
})

test('guard: a "no" whose recognition failed does not leave the yes before it standing', async () => {
  let broken = false
  const h = setup(
    {
      transcribe: async (recorded) => {
        const text = await recorded.blob.text()
        if (broken) throw new Error('stt')
        return text
      },
    },
    {
      approvals: {
        read: async () => {
          return h.of('error').length ? 'allow' : new Promise(() => {})
        },
      },
    },
  )
  await h.session.start()
  const asking = h.session.requestApproval({ id: 'a', question: 'Send the report?' })
  await h.feed(h.mic, false, 1500)
  await h.audio.end()
  await h.feed(h.mic, false, 700)
  await h.say('yes')
  // Long enough for a recorder that has all of the next words: only the recognition fails.
  await h.feed(h.mic, false, 500)
  broken = true
  await h.say('no, wait')
  await settled()
  assert.equal(h.of('error').length, 1)
  assert.equal(h.of('approval').length, 0)
  assert.equal(h.session.getSnapshot().approval?.attempt, 2)
  h.session.stop()
  await asking
})

test(
  'guard: a detector up to 300 ms late never makes a yes of "don’t send it"',
  { timeout: 120_000 },
  async () => {
    let whole = 0
    for (const delayMs of [100, 200, 250, 300])
      for (const startupMs of [0, 50, 100, 150])
        for (const replyAfterMs of [0, 100, 200, 250, 300, 350, 400, 500, 700]) {
          const a = await refusal(startupMs, replyAfterMs, { delayMs })
          const what = JSON.stringify({ delayMs, startupMs, replyAfterMs, ...a })
          assert.equal(a.allowed, false, what)
          if (a.denied) whole++
        }
    assert.ok(whole > 16, `${whole} heard whole`)
  },
)

test('partial words are handed on while an utterance is open and the transport is', async () => {
  const mic = fakeInput('owner')
  const clock = fakeClock()
  const order: string[] = []
  const shown: string[] = []
  let words!: (text: string) => void
  const transport = createChainedTransport({
    inputs: {
      ...mic.input,
      partials: (onWords) => {
        order.push('partials')
        words = onWords
      },
      detector: {
        start: (frame, error) => {
          order.push('detector')
          return mic.input.detector.start(frame, error)
        },
        stop: () => {},
      },
    },
    transcribe: async () => '',
    async *respond() {},
    createAudio: () => fakeAudio().element,
    synthesize: async () => new Blob([]),
    now: clock.now,
  })
  const handlers = new Proxy(
    {
      onPartialTranscript: (id: string, text: string) => void shown.push(`${id} ${text}`),
    } as Record<string, unknown>,
    { get: (own, name: string) => own[name] ?? (() => {}) },
  )
  const feed = async (speech: boolean, ms: number) => {
    for (const f of frames(speech, ms)) {
      await clock.advance(f.ms)
      mic.frame(f)
    }
    await settled()
  }
  await transport.open(handlers as never, { echoGuardMs: 0 })
  assert.deepEqual(order, ['partials', 'detector'])
  words('before')
  await feed(true, 400)
  words('what is')
  words('what is new')
  await feed(false, 800)
  words('between')
  await feed(true, 400)
  words('and then')
  transport.close()
  words('after the end')
  assert.deepEqual(shown, [
    'utterance-1 what is',
    'utterance-1 what is new',
    'utterance-2 and then',
  ])
})

test('the text of the answer is shown as it is written', async () => {
  const partials: string[] = []
  const t = setup({}, { onPartial: (p) => partials.push(`${p.from}: ${p.text}`) })
  await t.session.start()
  await t.say('Hello')
  assert.deepEqual(partials, [
    'agent: First sentence. Second ',
    'agent: First sentence. Second sentence here. Third one.',
  ])
  t.session.dispose()
})

test('the detector is started before the first recording is asked of it', async () => {
  const order: string[] = []
  const mic = fakeInput('owner')
  const record = mic.input.record!
  const transport = createChainedTransport({
    inputs: {
      detector: { start: () => void order.push('start'), stop: () => {} },
      record: () => {
        order.push('record')
        return record()
      },
    },
    transcribe: async () => '',
    async *respond() {},
    createAudio: () => fakeAudio().element,
    synthesize: async () => new Blob([]),
  })
  const session = createVoiceSession({ transport })
  await session.start()
  assert.deepEqual(order, ['start', 'record'])
  session.dispose()
})

test('muted, the microphone hears and keeps nothing; opened again, its sound is guarded anew', async () => {
  const mic = fakeInput('owner')
  const audio = fakeAudio()
  const clock = fakeClock()
  const log: string[] = []
  mic.input.detector.pause = () => void log.push('pause')
  mic.input.detector.resume = async () => void log.push('resume')
  const transport = createChainedTransport({
    inputs: mic.input,
    transcribe: async (recorded) => recorded.blob.text(),
    respond: async function* () {},
    synthesize: async (text) => new Blob([text]),
    createAudio: () => audio.element,
    objectUrl: audio.objectUrl,
    now: clock.now,
  })
  const nothing = () => {}
  await transport.open(
    {
      onUtteranceStart: () => void log.push('start'),
      onUtteranceEnd: () => void log.push('end'),
      onTranscript: (_id, text) => void log.push(`heard ${text}`),
      onAgentSpeech: nothing,
      onBargeIn: () => void log.push('barge-in'),
      onTurnStart: nothing,
      onTurnEnd: nothing,
      onFunctionCall: nothing,
      onFunctionCallCancelled: nothing,
      onReconnecting: nothing,
      onError: (err) => void log.push(`error ${err}`),
    },
    { echoGuardMs: 0 },
  )
  const feed = async (isSpeech: boolean, ms: number) => {
    for (const f of frames(isSpeech, ms)) {
      await clock.advance(f.ms)
      mic.frame(f)
    }
    await settled()
  }
  await feed(true, 400)
  await transport.mute(true)
  await settled()
  assert.deepEqual(log, ['start', 'pause'])
  assert.equal(mic.recording(), 0)
  await feed(true, 2000)
  await feed(false, 2000)
  assert.deepEqual(log, ['start', 'pause'], 'the dropped utterance never ends, nothing new starts')
  await transport.mute(false)
  assert.equal(mic.recording(), 1)
  await feed(false, 500)
  mic.say('hello')
  await feed(true, 400)
  await feed(false, 800)
  assert.deepEqual(log.slice(2), ['resume', 'start', 'end', 'heard hello'])
  // The first sound of the assistant cannot be spoken over; after a reopening, a shorter while.
  log.length = 0
  void transport.say('A long sentence to say.')
  await settled()
  await feed(true, 2000)
  assert.ok(!log.includes('barge-in'), 'the opening guard')
  await feed(true, 1000)
  assert.ok(log.includes('barge-in'))
  await feed(false, 2000)
  await transport.mute(true)
  await transport.mute(false)
  log.length = 0
  void transport.say('Another one, said after it was opened again.')
  await settled()
  await feed(true, 700)
  assert.ok(!log.includes('barge-in'), 'the reopening guard')
  await feed(true, 600)
  assert.ok(log.includes('barge-in'))
  transport.close()
})

/** `ms` of loud sound with no voice in it: a breath, a whisper. */
const unvoiced = async (h: ReturnType<typeof setup>, ms: number) => {
  for (let t = 0; t < ms; t += 50) {
    await h.clock.advance(50)
    h.mic.frame({ speech: true, ms: 50, voiced: false })
    if (h.call.listening()) h.call.frame({ speech: false, ms: 50 })
  }
  await settled()
}

test('a breath into the microphone does not stop the agent, and starts no turn', async () => {
  const h = setup()
  await h.session.start()
  await h.say('What is new?')
  await unvoiced(h, 900)
  assert.equal(h.of('barge-in').length, 0)
  await h.feed(h.mic, false, 800)
  assert.equal(h.of('barge-in').length, 0, 'the recognizer heard no words in it')
  assert.equal(h.heard.length, 1)
  assert.equal(h.session.getSnapshot().status, 'speaking')
  for (let i = 0; i < 3; i++) await h.audio.end()
  assert.equal(h.of('agent')[0].interrupted, false)
  h.session.stop()
})

test('words with no voice in them stop the agent once they are recognized, however short', async () => {
  const h = setup()
  await h.session.start()
  await h.say('What is new?')
  await unvoiced(h, 400)
  h.mic.say('И')
  assert.equal(h.of('barge-in').length, 0, 'not before it is known to be words')
  await h.feed(h.mic, false, 800)
  assert.equal(h.of('barge-in').length, 1)
  assert.equal(h.of('agent')[0].interrupted, true)
  assert.equal(h.heard.at(-1)?.text, 'И')
  h.session.stop()
})

test('standing by: the detector goes on, and nothing heard then is ever taken', async () => {
  const h = setup({}, {})
  await h.session.start()
  await h.feed(h.mic, true, 300)
  h.mic.say('half a phrase')
  await h.feed(h.mic, true, 300)
  // The phrase under way is dropped, with its recording.
  const transport = h.transport
  transport.standBy(true)
  await settled()
  assert.equal(h.mic.recording(), 0)
  await h.feed(h.mic, true, 600)
  await h.feed(h.mic, false, 1500)
  assert.equal(h.read.length, 0)
  // A mute lifted meanwhile does not start it again.
  await transport.mute(true)
  await transport.mute(false)
  assert.equal(h.mic.recording(), 0)
  await h.say('said while standing by')
  assert.equal(h.read.length, 0)
  assert.equal(h.mic.listening(), true, 'the detector goes on')
  transport.standBy(false)
  await settled()
  assert.equal(h.mic.recording(), 1)
  await h.say('and now')
  assert.deepEqual(h.read, ['and now'])
  h.session.stop()
})
