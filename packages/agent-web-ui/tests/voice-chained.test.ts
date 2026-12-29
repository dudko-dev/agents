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
  const state = { stopped: false, recordings: 0, failRecord: undefined as Error | undefined }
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
      const mine = { words: [] as string[] }
      running.add(mine)
      return {
        startedAt: 0,
        ended: Promise.resolve(),
        cancel: () => void running.delete(mine),
        stop: async () => {
          running.delete(mine)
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
    frame: (f: VoiceFrame) => onFrame!(f),
    fail: (err: unknown) => onError!(err),
    say: (words: string) => running.forEach((r) => r.words.push(words)),
  }
}

const setup = (
  options: Partial<ChainedTransportOptions> = {},
  sessionOptions: Partial<VoiceSessionOptions> = {},
) => {
  const mic = fakeInput()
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
    }
    await settled()
  }
  return {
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
    { type: 'user', id: 'utterance-1', source: 'owner', text: 'What is new?', forApproval: false },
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
  await h.feed(h.mic, false, 500)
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
  await h.feed(h.mic, false, 500)
  await h.say('yes', h.call)
  assert.equal(h.of('user')[0].forApproval, false)
  assert.equal(h.session.getSnapshot().approval?.waiting, true)
  await h.clock.advance(30_000)
  assert.equal((await result).reason, 'timeout')
})

test('quiet is not kept: the recording is started anew, one at a time', async () => {
  const h = setup()
  await h.session.start()
  h.mic.say('something long ago')
  await h.feed(h.mic, false, 10_000)
  assert.equal(h.mic.recording(), 1)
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
