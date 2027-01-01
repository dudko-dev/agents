import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Recording } from '../dist/index.js'
import {
  agentStateReducer,
  createInitialAgentState,
  heardTail,
  resumeOffset,
  splitAtHeard,
} from '../dist/index.js'
import {
  bandFrames,
  createVoiceTurns,
  isOwnReading,
  isReadingEcho,
  ECHO_GATE_LONGEST_DELAY_MS,
  VOICE_TURNS_ECHO_TAIL_MS,
  withoutReadingAround,
  type VoiceFrame,
  type VoiceTurnsChat,
  type VoiceTurnsOptions,
} from '../dist/voice-session.js'
import { fakeAudio, fakeClock, frames, settled } from './helpers/voice.ts'
import { RATE, speech } from './helpers/echo.ts'

// Voice turn by turn over a scripted chat: a fake microphone (frames and recordings), a fake
// audio element and a clock moved by the frames.

const ANSWER = 'North sold the most this month. South came second. West came last of all.'

/** The chat as the controller shows it, moved by hand. */
const fakeChat = () => {
  type Message = Record<string, any>
  let listeners = new Set<() => void>()
  let ids = 0
  const state = {
    sessionId: 'chat-1',
    isRunning: false,
    messages: [] as Message[],
    pendingApprovals: [] as Record<string, any>[],
    pendingQuestions: [] as Record<string, any>[],
    approvalMode: 'autopilot' as string,
  }
  const runs: { text: string; options: Record<string, any> }[] = []
  const approved: string[] = []
  const denied: [string, string | undefined][] = []
  const asked: { question: string; options: readonly { id: string }[]; context?: string }[] = []
  const script = {
    /** What the model says to a closed question; undefined: there is none to ask. */
    decide: (async () => undefined) as (q: any) => Promise<string | undefined>,
    refuse: false,
    writes: 0,
    released: 0,
  }
  const changed = () => [...listeners].forEach((l) => l())
  const chat = {
    getSnapshot: () => ({ ...state }),
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    run: async (text: string, options: Record<string, any> = {}) => {
      if (script.refuse) return undefined
      runs.push({ text, options })
      state.messages = [
        ...state.messages,
        { id: `m${++ids}`, role: 'user', content: text, pending: false },
        { id: `m${++ids}`, role: 'assistant', content: '', pending: true },
      ]
      state.isRunning = true
      changed()
      return undefined
    },
    approve: (id: string) => {
      approved.push(id)
      state.pendingApprovals = state.pendingApprovals.filter((a) => a.id !== id)
      changed()
    },
    deny: (id: string, reason?: string) => {
      denied.push([id, reason])
      state.pendingApprovals = state.pendingApprovals.filter((a) => a.id !== id)
      changed()
    },
    decide: async (question: any) => {
      asked.push(question)
      return script.decide(question)
    },
    askAboutWrites: () => {
      script.writes++
      return () => void script.released++
    },
    markHeard: (id: string, offset: number | undefined) => {
      state.messages = state.messages.map((m) => {
        if (m.id !== id) return m
        const { heardUpTo: _, ...rest } = m
        return offset === undefined ? rest : { ...rest, heardUpTo: offset }
      })
      changed()
    },
  }
  return {
    chat: chat as unknown as VoiceTurnsChat,
    state,
    runs,
    approved,
    denied,
    asked,
    script,
    listeners: () => listeners.size,
    changed,
    /** The run ends with this answer. */
    answer(content = ANSWER, more: Record<string, unknown> = {}) {
      state.messages = state.messages.map((m) =>
        m.pending ? { ...m, content, pending: false, ...more } : m,
      )
      state.isRunning = false
      state.pendingApprovals = []
      changed()
    },
    ask(id: string, more: Record<string, unknown> = {}) {
      state.pendingApprovals = [
        ...state.pendingApprovals,
        { id, name: 'fs_write', args: { path: 'a.txt' }, status: 'pending', ...more },
      ]
      changed()
    },
    last: () => state.messages.at(-1)!,
    switchChat() {
      state.sessionId = 'chat-2'
      listeners = new Set(listeners)
      changed()
    },
  }
}

const fakeInput = () => {
  let onFrame: ((f: VoiceFrame) => void) | undefined
  const running = new Set<{ words: string[] }>()
  const state = { stopped: false, paused: false, recordings: 0 }
  return {
    state,
    open: () => running.size,
    frame: (f: VoiceFrame) => onFrame?.(f),
    say: (words: string) => running.forEach((r) => r.words.push(words)),
    input: {
      detector: {
        start: (frame: (f: VoiceFrame) => void) => {
          onFrame = frame
          state.stopped = false
        },
        stop: () => {
          state.stopped = true
        },
        pause: () => {
          state.paused = true
        },
        resume: async () => {
          state.paused = false
        },
      },
      record: async (): Promise<Recording> => {
        state.recordings++
        const mine = { words: [] as string[] }
        running.add(mine)
        return {
          startedAt: 0,
          ended: Promise.resolve(),
          cancel: () => void running.delete(mine),
          stop: async () => {
            running.delete(mine)
            return {
              blob: new Blob([mine.words.join(' ') || '~']),
              mediaType: 'audio/webm',
              durationMs: 1,
            }
          },
        }
      },
    },
  }
}

const setup = async (options: Partial<VoiceTurnsOptions> = {}, start = true) => {
  const c = fakeChat()
  const mic = fakeInput()
  const audio = fakeAudio()
  const clock = fakeClock()
  const synthesized: string[] = []
  const lock = { taken: 0, released: 0 }
  const turns = createVoiceTurns({
    chat: c.chat,
    input: mic.input,
    transcribe: async (recorded) => {
      const text = await recorded.blob.text()
      return text === '~' ? '' : text
    },
    synthesize: async (text) => {
      synthesized.push(text)
      return new Blob([text])
    },
    createAudio: () => audio.element,
    objectUrl: audio.objectUrl,
    openingGuardMs: 0,
    bargeInMs: 200,
    wakeLock: async () => {
      lock.taken++
      return { release: async () => void lock.released++ }
    },
    now: clock.now,
    setTimer: clock.setTimer,
    ...options,
  })
  const feed = async (speaking: boolean, ms: number) => {
    for (const f of frames(speaking, ms)) {
      await clock.advance(f.ms)
      mic.frame(f)
    }
    await settled()
  }
  /** Somebody says `words` and falls silent long enough for the phrase to end. */
  const say = async (words: string) => {
    await feed(true, 300)
    mic.say(words)
    await feed(true, 300)
    await feed(false, 1100)
  }
  const status = () => turns.getSnapshot().status
  /** Read the answer to its end. */
  const listenOut = async () => {
    for (let i = 0; i < 10 && status() === 'reading'; i++) await audio.end()
  }
  if (start) {
    await turns.start()
    await feed(false, 200)
  }
  return { ...c, c, mic, audio, clock, synthesized, lock, turns, feed, say, status, listenOut }
}

/** Say a request, wait for it to go, answer it: the answer is being read. */
const toReading = async (h: Awaited<ReturnType<typeof setup>>, request = 'Sum up November') => {
  await h.say(request)
  await h.clock.advance(2100)
  h.answer()
  await settled()
  await h.feed(false, 200)
  assert.equal(h.status(), 'reading')
}

describe('the order of turns', () => {
  test('listen, countdown, send as the person’s message, work, read, listen', async () => {
    const h = await setup()
    assert.equal(h.status(), 'listening')
    assert.equal(h.lock.taken, 1)
    await h.say('Sum up November')
    assert.equal(h.status(), 'countdown')
    assert.equal(h.turns.getSnapshot().words, 'Sum up November')
    assert.equal(h.turns.getSnapshot().countdown?.secondsLeft, 2)
    assert.equal(h.runs.length, 0, 'nothing is sent before the countdown is over')
    await h.clock.advance(2100)
    assert.deepEqual(h.runs, [{ text: 'Sum up November', options: { byVoice: true } }])
    assert.equal(h.status(), 'working')
    h.answer()
    await settled()
    await h.feed(false, 200)
    assert.equal(h.status(), 'reading')
    assert.equal(h.turns.getSnapshot().reading?.messageId, h.last().id)
    assert.equal(h.synthesized[0], 'North sold the most this month.')
    await h.listenOut()
    assert.equal(h.status(), 'listening')
    assert.equal(h.last().heardUpTo, undefined, 'read to the end: no mark')
  })

  test('the microphone is closed while the agent works, and open again to hear over the answer', async () => {
    const h = await setup({ bargeIn: 'instant' })
    await h.say('Sum up November')
    await h.clock.advance(2100)
    assert.equal(h.status(), 'working')
    assert.equal(h.mic.state.paused, true)
    assert.equal(h.mic.open(), 0, 'no recording runs')
    // What is said now is nobody's: not heard, not kept for later.
    await h.say('and delete everything')
    assert.equal(h.turns.getSnapshot().words, '')
    h.answer()
    await settled()
    await h.feed(false, 200)
    assert.equal(h.mic.state.paused, false)
    assert.ok(h.mic.open() > 0)
    await h.listenOut()
    await h.feed(false, 3000)
    assert.equal(h.runs.length, 1)
  })

  test('Cancel drops what was said; speaking again before the end of the countdown adds to it', async () => {
    const h = await setup()
    await h.say('Delete the file')
    h.turns.cancel()
    assert.equal(h.status(), 'listening')
    await h.clock.advance(5000)
    assert.equal(h.runs.length, 0)
    await h.say('Sum up November')
    await h.feed(true, 300)
    assert.equal(h.status(), 'listening', 'the countdown stops while the person speaks')
    h.mic.say('by region')
    await h.feed(true, 2500)
    assert.equal(h.runs.length, 0)
    await h.feed(false, 1100)
    await h.clock.advance(2100)
    assert.equal(h.runs[0]?.text, 'Sum up November by region')
  })

  test('send now', async () => {
    const h = await setup()
    await h.say('Sum up November')
    h.turns.sendNow()
    assert.equal(h.runs.length, 1)
    await h.clock.advance(5000)
    assert.equal(h.runs.length, 1)
  })

  test('a refused send pauses the mode; a failed or stopped answer is not read', async () => {
    const h = await setup()
    h.script.refuse = true
    await h.say('Sum up November')
    await h.clock.advance(2100)
    assert.equal(h.status(), 'paused')
    h.script.refuse = false
    h.turns.resume()
    for (const more of [{ error: true }, { stopped: true }]) {
      await h.say('Again')
      await h.clock.advance(2100)
      h.answer('It failed.', more)
      await settled()
      await h.feed(false, 200)
      assert.equal(h.status(), 'listening')
    }
    assert.deepEqual(h.synthesized, [])
  })
})

describe('reading, and speaking over it', () => {
  test('speaking stops the reading at once and keeps where the sentence began', async () => {
    const h = await setup({ bargeIn: 'instant' })
    assert.equal(h.turns.getSnapshot().bargeIn, 'instant')
    await toReading(h)
    await h.audio.end()
    // Into the second sentence.
    await h.feed(false, 100)
    await h.feed(true, 300)
    assert.equal(h.status(), 'listening')
    assert.equal(h.audio.element.paused, true)
    assert.equal(h.last().heardUpTo, ANSWER.indexOf('South'))
    assert.equal(h.last().content, ANSWER, 'the answer stays whole')
    h.mic.say('what about west')
    await h.feed(true, 200)
    await h.feed(false, 1100)
    assert.equal(h.status(), 'countdown')
    await h.clock.advance(2100)
    assert.equal(h.runs.at(-1)?.text, 'what about west')
  })

  test('Finish reading goes on from the mark, not from the start', async () => {
    const h = await setup()
    await toReading(h)
    await h.audio.end()
    h.turns.stopReading()
    await settled()
    assert.equal(h.status(), 'listening')
    assert.equal(h.last().heardUpTo, ANSWER.indexOf('South'))
    h.synthesized.length = 0
    h.turns.finishReading(h.last().id)
    await h.feed(false, 200)
    assert.equal(h.status(), 'reading')
    assert.deepEqual(h.turns.getSnapshot().reading, {
      messageId: h.last().id,
      from: ANSWER.indexOf('South'),
      byVoice: false,
    })
    assert.equal(h.synthesized[0], 'South came second.')
    await h.listenOut()
    assert.equal(h.last().heardUpTo, undefined)
    assert.ok(!h.synthesized.some((s) => s.startsWith('North')))
  })

  test('“finish reading”, as the model understands it, reads on and is not sent', async () => {
    const h = await setup()
    h.script.decide = async () => 'finish'
    await toReading(h)
    await h.audio.end()
    h.turns.stopReading()
    await h.clock.advance(VOICE_TURNS_ECHO_TAIL_MS)
    h.synthesized.length = 0
    await h.say('go on with it')
    await h.feed(false, 200)
    assert.equal(h.status(), 'reading')
    assert.equal(h.turns.getSnapshot().reading?.byVoice, true)
    assert.equal(h.synthesized[0], 'South came second.')
    assert.deepEqual(
      h.asked.at(-1)?.options.map((o) => o.id),
      ['finish', 'stop', 'message'],
    )
    assert.match(h.asked.at(-1)!.context!, /go on with it/)
    assert.equal(h.runs.length, 1)
  })

  test('what the model takes for a request is sent; nothing is sent before it has decided', async () => {
    const h = await setup()
    let decide!: (v: string) => void
    h.script.decide = () => new Promise((resolve) => (decide = resolve))
    await toReading(h)
    h.turns.stopReading()
    await h.clock.advance(VOICE_TURNS_ECHO_TAIL_MS)
    await h.say('and what about December')
    await h.clock.advance(5000)
    assert.equal(h.runs.length, 1, 'held while undecided')
    decide('message')
    await settled()
    assert.equal(h.runs.at(-1)?.text, 'and what about December')
  })

  test('a stop word is never a message', async () => {
    const h = await setup({ bargeIn: 'instant' })
    await toReading(h)
    await h.say('stop')
    assert.equal(h.status(), 'listening')
    await h.clock.advance(5000)
    assert.equal(h.runs.length, 1)
    // Also while counting down.
    await h.say('delete the file')
    await h.say('stop')
    await h.clock.advance(5000)
    assert.equal(h.runs.length, 1)
    assert.equal(h.turns.getSnapshot().words, '')
  })

  test('its own voice come back through the microphone is not sent', async () => {
    const h = await setup({ bargeIn: 'instant' })
    await toReading(h)
    await h.say('north sold the most this month')
    assert.equal(h.status(), 'listening')
    await h.clock.advance(5000)
    assert.equal(h.runs.length, 1)
  })

  test('isOwnReading: the reading itself, not a question that uses its words', () => {
    assert.ok(isOwnReading('south came second west came', ANSWER))
    assert.ok(!isOwnReading('who came last in December of all', ANSWER))
    assert.ok(!isOwnReading('came second', ANSWER), 'too short to tell')
  })
})

/** Russian, as the echo of a loudspeaker was recognized: other endings, words of its own. */
const LETTER = 'Да, последнее письмо в ящике я прочитал. Оно от Сергея Дудко.'

describe('the reading and the person’s voice', () => {
  test('by default the microphone is closed over a reading: nothing stops it or is sent', async () => {
    const h = await setup()
    assert.equal(h.turns.getSnapshot().bargeIn, undefined)
    await toReading(h)
    assert.equal(h.mic.state.paused, true)
    assert.equal(h.mic.open(), 0, 'no recording runs')
    for (const words of ['Да, последний.', 'Алло, я Сергей.', 'stop', 'and what about December'])
      await h.say(words)
    assert.equal(h.status(), 'reading')
    assert.equal(h.audio.element.paused, false)
    await h.listenOut()
    assert.equal(h.status(), 'listening')
    await h.clock.advance(5000)
    assert.equal(h.runs.length, 1)
    assert.equal(h.turns.getSnapshot().words, '')
    assert.equal(h.last().heardUpTo, undefined)
  })

  test('the stop button ends the reading and it listens, after the tail of the reading', async () => {
    const h = await setup()
    await toReading(h)
    h.turns.stopReading()
    assert.equal(h.status(), 'listening')
    assert.equal(h.audio.element.paused, true, 'cut at once')
    // The loudspeaker's tail, and what a recognizer would make of it.
    await h.feed(true, VOICE_TURNS_ECHO_TAIL_MS - 100)
    h.mic.say('last of all')
    assert.equal(h.mic.open(), 0, 'the tail is recorded by nothing')
    await h.feed(false, 1200)
    assert.equal(h.mic.state.paused, false)
    await h.clock.advance(3000)
    assert.equal(h.runs.length, 1)
    assert.equal(h.turns.getSnapshot().words, '')
    await h.say('and what about December')
    await h.clock.advance(2100)
    assert.equal(h.runs.at(-1)?.text, 'and what about December')
  })

  test('a reading read to its end is followed by the same wait, which echoTailMs sets', async () => {
    const h = await setup({ echoTailMs: 1500 })
    await toReading(h)
    await h.listenOut()
    assert.equal(h.status(), 'listening')
    await h.clock.advance(1400)
    assert.equal(h.mic.state.paused, true)
    await h.clock.advance(200)
    assert.equal(h.mic.state.paused, false)
    assert.ok(h.mic.open() > 0)
    // Switched off while it waits: nothing is left behind.
    const off = await setup()
    await toReading(off)
    off.turns.stopReading()
    off.turns.stop()
    await settled()
    assert.equal(off.clock.pending(), 0)
    assert.equal(off.mic.open(), 0)
  })

  test('confirmed: sound alone stops nothing, and the reading’s own words are dropped', async () => {
    const h = await setup({ bargeIn: 'confirmed' })
    assert.equal(h.turns.getSnapshot().bargeIn, 'confirmed')
    await toReading(h)
    assert.equal(h.mic.state.paused, false)
    // Long, short, distorted: all of it is the sentence being read.
    for (const words of [
      'north sold the most this month',
      'the most months',
      'month',
      'North sells',
    ])
      await h.say(words)
    assert.equal(h.status(), 'reading')
    assert.equal(h.audio.element.paused, false)
    // Nothing recognized: nothing changes.
    await h.say('~')
    assert.equal(h.status(), 'reading')
    await h.listenOut()
    await h.clock.advance(5000)
    assert.equal(h.runs.length, 1)
    assert.equal(h.turns.getSnapshot().words, '')
    assert.equal(h.last().heardUpTo, undefined)
  })

  test('confirmed: what a loudspeaker’s echo was recognized as is not sent', async () => {
    const h = await setup({ bargeIn: 'confirmed' })
    await h.say('What came by post')
    await h.clock.advance(2100)
    h.answer(LETTER)
    await settled()
    await h.feed(false, 200)
    assert.equal(h.status(), 'reading')
    await h.say('Да, последний.')
    await h.audio.end()
    await h.say('Алло, я Сергей.')
    assert.equal(h.status(), 'reading')
    assert.equal(h.audio.element.paused, false)
    await h.clock.advance(5000)
    assert.equal(h.runs.length, 1)
  })

  test('confirmed: words of the person’s own stop it once they are recognized, and are sent', async () => {
    const h = await setup({ bargeIn: 'confirmed' })
    await toReading(h)
    await h.audio.end()
    // Into the second sentence.
    await h.feed(false, 100)
    await h.feed(true, 300)
    assert.equal(h.status(), 'reading', 'sound alone stops nothing')
    assert.equal(h.audio.element.paused, false)
    h.mic.say('and what about December')
    await h.feed(true, 200)
    await h.feed(false, 1100)
    assert.equal(h.status(), 'countdown')
    assert.equal(h.audio.element.paused, true)
    assert.equal(h.last().heardUpTo, ANSWER.indexOf('South'))
    assert.equal(h.last().content, ANSWER)
    await h.clock.advance(2100)
    assert.equal(h.runs.at(-1)?.text, 'and what about December')
    // The words that stopped it were judged, as after a reading that is stopped.
    assert.match(h.asked.at(-1)!.context!, /and what about December/)
  })

  test('confirmed: "stop" and "go on", said over it, are what they say', async () => {
    const h = await setup({ bargeIn: 'confirmed' })
    await toReading(h)
    await h.say('stop')
    assert.equal(h.status(), 'listening')
    assert.equal(h.audio.element.paused, true)
    await h.clock.advance(5000)
    assert.equal(h.runs.length, 1)

    const on = await setup({ bargeIn: 'confirmed' })
    on.script.decide = async () => 'finish'
    await toReading(on)
    await on.audio.end()
    await on.feed(false, 100)
    on.synthesized.length = 0
    await on.say('carry on please')
    await on.feed(false, 200)
    assert.equal(on.status(), 'reading')
    assert.equal(on.turns.getSnapshot().reading?.byVoice, true)
    assert.equal(on.synthesized[0], 'South came second.')
    await on.listenOut()
    await on.clock.advance(5000)
    assert.equal(on.runs.length, 1)
  })

  test('confirmed: the tail of a reading that ended is judged as the reading', async () => {
    const h = await setup({ bargeIn: 'confirmed' })
    await toReading(h)
    for (let i = 0; i < 3; i++) {
      await h.audio.end()
      await h.feed(false, 100)
    }
    assert.equal(h.status(), 'listening')
    await h.say('came last of all')
    await h.clock.advance(5000)
    assert.equal(h.runs.length, 1)
    assert.equal(h.turns.getSnapshot().words, '')
    // Later, the same words are the person's.
    await h.say('came last of all')
    await h.clock.advance(2100)
    assert.equal(h.runs.at(-1)?.text, 'came last of all')
  })

  /** A recognition that waits for `release` before it gives `words`. */
  const slow = (words: string) => {
    const held = {
      release: () => {},
      transcribe: (async (recorded) => {
        const text = await recorded.blob.text()
        if (text === words) await new Promise<void>((done) => (held.release = done))
        return text === '~' ? '' : text
      }) as VoiceTurnsOptions['transcribe'],
    }
    return held
  }

  test('a message with nothing to say aloud leaves the reading going, the microphone closed', async () => {
    const h = await setup()
    await toReading(h)
    h.state.messages = [
      { id: 'code', role: 'assistant', content: '```js\nlet a = 1\n```', pending: false },
      ...h.state.messages,
    ]
    h.turns.read('code')
    await settled()
    assert.equal(h.status(), 'reading')
    assert.equal(h.audio.element.paused, false)
    assert.equal(h.mic.state.paused, true, 'no microphone is open while sound plays')
    assert.equal(h.mic.open(), 0)
    // With nothing being read, it listens.
    h.turns.stopReading()
    await h.clock.advance(VOICE_TURNS_ECHO_TAIL_MS)
    h.turns.read('code')
    await settled()
    assert.equal(h.status(), 'listening')
    assert.ok(h.mic.open() > 0)
  })

  test('words recognised once a reading began stop it, and the countdown is heard', async () => {
    const recognition = slow('and December')
    const h = await setup({ transcribe: recognition.transcribe })
    await toReading(h)
    h.turns.stopReading()
    await h.clock.advance(VOICE_TURNS_ECHO_TAIL_MS)
    // Said, and still being recognised when they tap Listen.
    await h.say('and December')
    h.turns.read(h.last().id)
    await settled()
    assert.equal(h.status(), 'reading')
    assert.equal(h.mic.state.paused, true)
    recognition.release()
    await settled()
    assert.equal(h.status(), 'countdown')
    assert.equal(h.audio.element.paused, true, 'the reading stops')
    await h.clock.advance(VOICE_TURNS_ECHO_TAIL_MS)
    assert.equal(h.mic.state.paused, false)
    await h.feed(true, 300)
    assert.equal(h.status(), 'listening', 'speaking holds the countdown')
    await h.feed(false, 1100)
    assert.equal(h.status(), 'countdown')
    h.turns.cancel()
    await settled()
    assert.equal(h.status(), 'listening')
    assert.equal(h.mic.state.paused, false)
    assert.ok(h.mic.open() > 0)
  })

  test('confirmed: an echo still being recognised when a run begins is not a message', async () => {
    const echo = 'north sold the most this month'
    const recognition = slow(echo)
    const h = await setup({ bargeIn: 'confirmed', transcribe: recognition.transcribe })
    await toReading(h)
    await h.say(echo)
    await h.c.chat.run('typed meanwhile')
    await settled()
    assert.equal(h.status(), 'working')
    recognition.release()
    await settled()
    assert.equal(h.turns.getSnapshot().words, '')
    h.answer('Done.')
    await settled()
    await h.listenOut()
    await h.clock.advance(5000)
    assert.equal(h.runs.length, 2, 'the request and what was typed')
  })

  test('confirmed: a recognition that fails leaves the reading going; the button stops it at once', async () => {
    const h = await setup({
      bargeIn: 'confirmed',
      transcribe: async (recorded) => {
        const text = await recorded.blob.text()
        if (text === 'broken') throw new Error('no recognition')
        return text === '~' ? '' : text
      },
    })
    await toReading(h)
    await h.say('broken')
    assert.equal(h.status(), 'reading')
    assert.equal(h.audio.element.paused, false)
    assert.equal(h.turns.getSnapshot().problem, 'transcribe')
    h.turns.stopReading()
    assert.equal(h.audio.element.paused, true)
    assert.equal(h.status(), 'listening')
  })

  test('isReadingEcho: half of the words there, in any form; a phrase with none of them is not', () => {
    assert.ok(isReadingEcho('Да, последний.', LETTER))
    assert.ok(isReadingEcho('Алло, я Сергей.', LETTER))
    assert.ok(isReadingEcho('письма', LETTER))
    assert.ok(!isReadingEcho('стоп', LETTER))
    assert.ok(!isReadingEcho('а что там про декабрь', LETTER))
    assert.ok(!isReadingEcho('я не согласен', LETTER), 'the little words do not count')
    const HOTEL = 'After that reserve the hotel next to the station.'
    assert.ok(!isReadingEcho('what was next', HOTEL), 'one telling word claims no phrase')
    assert.ok(isReadingEcho('the next station', HOTEL))
    assert.ok(!isReadingEcho('', LETTER))
  })
})

describe('requests for approval', () => {
  const working = async (options: Partial<VoiceTurnsOptions> = {}) => {
    const h = await setup(options)
    await h.say('Save it')
    await h.clock.advance(2100)
    return h
  }

  test('a spoken yes allows once, a spoken no declines, anything else is no answer', async () => {
    const h = await working()
    h.ask('a1')
    await settled()
    await h.feed(false, 500)
    assert.equal(h.status(), 'asking')
    assert.equal(h.turns.getSnapshot().approvalId, 'a1')
    assert.equal(h.mic.state.paused, false)
    await h.say('the weather is nice')
    assert.deepEqual([h.approved, h.denied], [[], []])
    assert.equal(h.status(), 'asking')
    await h.feed(false, 500)
    await h.say('yes')
    assert.deepEqual(h.approved, ['a1'])
    assert.equal(h.status(), 'working')
    assert.equal(h.mic.state.paused, true)
    h.ask('a2')
    await settled()
    await h.feed(false, 500)
    await h.say('no')
    assert.deepEqual(h.denied, [['a2', 'denied by voice']])
    h.answer('Done.')
    await settled()
    await h.feed(false, 200)
    await h.listenOut()
    await h.feed(false, 3000)
    assert.equal(h.runs.length, 1, 'no answer to a request became a message')
  })

  test('with two cards open a spoken yes answers neither: which one is not said', async () => {
    const h = await working()
    h.ask('a1')
    h.ask('a2')
    await settled()
    await h.feed(false, 500)
    assert.equal(h.status(), 'working')
    assert.equal(h.turns.getSnapshot().waiting, 'card')
    await h.say('yes')
    assert.deepEqual([h.approved, h.denied], [[], []])
  })

  test('a press in the card answers it too, and the microphone closes again', async () => {
    const h = await working()
    h.ask('a1')
    await settled()
    h.chat.approve('a1')
    await settled()
    assert.equal(h.status(), 'working')
    assert.equal(h.mic.state.paused, true)
  })

  test('the card alone answers an app’s call, and every call with approvals by card', async () => {
    for (const [options, more] of [
      [{}, { app: { name: 'x' } }],
      [{ approvals: 'card' }, {}],
    ] as const) {
      const h = await working(options as Partial<VoiceTurnsOptions>)
      h.ask('a1', more)
      await settled()
      await h.feed(false, 500)
      assert.equal(h.status(), 'working')
      assert.equal(h.turns.getSnapshot().waiting, 'card')
      await h.say('yes')
      assert.deepEqual(h.approved, [])
    }
  })

  test('autopilot runs the call without asking; writes are asked about while on', async () => {
    const h = await working({ autopilot: true })
    assert.equal(h.script.writes, 1)
    h.ask('a1', { name: 'fs_write', args: { path: 'a.txt' } })
    await settled()
    assert.deepEqual(h.approved, ['a1'])
    assert.equal(h.turns.getSnapshot().autopilot, true)
    h.turns.stop()
    assert.equal(h.script.released, 1)
  })

  test('a question of the agent’s waits for its card', async () => {
    const h = await working()
    h.state.pendingQuestions = [{ id: 'q1' }]
    h.changed()
    assert.equal(h.turns.getSnapshot().waiting, 'question')
    assert.equal(h.status(), 'working')
  })
})

describe('typing, and switching off', () => {
  test('the message box pauses: words come back, the microphone closes, nothing is read', async () => {
    const h = await setup()
    await h.say('Sum up November')
    assert.equal(h.turns.pause(), 'Sum up November')
    assert.equal(h.status(), 'paused')
    assert.equal(h.mic.state.paused, true)
    await h.clock.advance(5000)
    assert.equal(h.runs.length, 0)
    h.turns.resume()
    await h.feed(false, 200)
    assert.equal(h.status(), 'listening')
    assert.equal(h.mic.state.paused, false)
    // Paused over a reading, which keeps its place; a typed message is answered after all.
    await toReading(h)
    h.turns.pause()
    await settled()
    assert.equal(h.audio.element.paused, true)
    assert.equal(h.last().heardUpTo, 0)
    void h.chat.run('typed')
    h.turns.resume()
    assert.equal(h.status(), 'working')
    h.answer('Typed answer.')
    await settled()
    await h.feed(false, 200)
    assert.equal(h.status(), 'reading')
  })

  test('off stops everything', async () => {
    const h = await setup()
    await toReading(h)
    h.turns.stop()
    await settled()
    assert.equal(h.status(), 'off')
    assert.equal(h.turns.getSnapshot().closed?.reason, 'stopped')
    assert.equal(h.audio.element.paused, true)
    assert.equal(h.audio.liveUrls(), 0)
    assert.equal(h.mic.state.stopped, true)
    assert.equal(h.mic.open(), 0)
    assert.equal(h.lock.released, 1)
    assert.equal(h.script.released, 1)
    assert.equal(h.listeners(), 0)
    assert.equal(h.clock.pending(), 0)
    await h.say('Sum up November')
    await h.clock.advance(5000)
    assert.equal(h.runs.length, 1)
  })

  test('off during the countdown sends nothing and gives the words back', async () => {
    const h = await setup()
    await h.say('Sum up November')
    assert.equal(h.turns.stop(), 'Sum up November')
    await h.clock.advance(5000)
    assert.equal(h.runs.length, 0)
  })

  test('another chat, a long silence, or the longest time switches it off', async () => {
    const left = await setup()
    left.switchChat()
    assert.equal(left.turns.getSnapshot().closed?.reason, 'left')
    const silent = await setup({ silenceTimeoutMs: 60_000 })
    await silent.clock.advance(61_000)
    assert.equal(silent.turns.getSnapshot().closed?.reason, 'silence')
    // Not while the agent works.
    const long = await setup({ silenceTimeoutMs: 60_000, maxDurationMs: 300_000 })
    await long.say('Sum up November')
    await long.clock.advance(120_000)
    assert.equal(long.status(), 'working')
    await long.clock.advance(200_000)
    assert.equal(long.turns.getSnapshot().closed?.reason, 'time')
  })

  test('a microphone that cannot be had: start rejects and it stays off', async () => {
    const h = await setup({}, false)
    const detector = { start: () => Promise.reject(new Error('refused')), stop: () => {} }
    const turns = createVoiceTurns({
      chat: h.chat,
      input: { ...h.mic.input, detector },
      transcribe: async () => '',
      synthesize: async () => new Blob(),
      createAudio: () => h.audio.element,
      objectUrl: h.audio.objectUrl,
      now: h.clock.now,
      setTimer: h.clock.setTimer,
    })
    await assert.rejects(turns.start(), /refused/)
    assert.equal(turns.getSnapshot().status, 'off')
    assert.equal(turns.getSnapshot().closed?.reason, 'error')
  })
})

describe('where reading stopped', () => {
  test('resumeOffset: the start of the sentence that was being said', () => {
    assert.equal(resumeOffset(ANSWER, 0), 0)
    assert.equal(resumeOffset(ANSWER, 10), 0)
    assert.equal(resumeOffset(ANSWER, ANSWER.indexOf('came second')), ANSWER.indexOf('South'))
    assert.equal(resumeOffset(ANSWER, ANSWER.length), undefined)
  })

  test('heardTail: the last words that were heard', () => {
    assert.equal(heardTail(ANSWER, ANSWER.indexOf('South')), 'North sold the most this month.')
    assert.equal(heardTail(ANSWER, ANSWER.indexOf('West'), 20), '…South came second.')
    assert.equal(heardTail(ANSWER, 0), '')
  })

  test('splitAtHeard: never through a table or a code block', () => {
    assert.deepEqual(splitAtHeard(ANSWER, ANSWER.indexOf('South')), [
      'North sold the most this month.',
      'South came second. West came last of all.',
    ])
    const table = 'Sales.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nDone.'
    assert.deepEqual(splitAtHeard(table, table.indexOf('| 1')), [
      'Sales.',
      '| a | b |\n| - | - |\n| 1 | 2 |\n\nDone.',
    ])
    const code = 'Run:\n\n```sh\nnpm i\nnpm test\n```'
    assert.deepEqual(splitAtHeard(code, code.indexOf('npm test')), [
      'Run:',
      '```sh\nnpm i\nnpm test\n```',
    ])
    const items = 'Two:\n\n- One thing. More.\n- Another.'
    assert.equal(splitAtHeard(items, items.indexOf('More'))[1], '- One thing. More.\n- Another.')
    assert.deepEqual(splitAtHeard(ANSWER, 0), ['', ANSWER])
  })
})

describe('the message keeps it', () => {
  test('a spoken message is marked through the run, and a stopped reading on its answer', () => {
    let state = createInitialAgentState()
    const act = (action: Parameters<typeof agentStateReducer>[1]) =>
      (state = agentStateReducer(state, action))
    act({ type: 'submitted', goal: 'Sum up', byVoice: true })
    assert.equal(state.messages[0]!.byVoice, true)
    // The run's own turn takes its place: the mark stays, with or without saying it again.
    act({ type: 'event', event: { type: 'run.start', goal: 'Sum up' }, byVoice: true })
    assert.equal(state.messages[0]!.byVoice, true)
    act({ type: 'event', event: { type: 'synthesize.delta', delta: ANSWER } })
    const id = state.messages[1]!.id
    act({ type: 'heard', id, offset: 5 })
    assert.equal(state.messages[1]!.heardUpTo, undefined, 'not while it is written')
    act({ type: 'load', messages: state.messages.map((m) => ({ ...m, pending: false })) })
    act({ type: 'heard', id, offset: 9999 })
    assert.equal(state.messages[1]!.heardUpTo, state.messages[1]!.content.length)
    act({ type: 'heard', id, offset: undefined })
    assert.ok(!('heardUpTo' in state.messages[1]!))
  })
})

/** What is read aloud, in the speech bands: the same for every sentence. */
const READING = speech(12, 7, -18)
/** The person's own voice, louder at the microphone than the echo, with no pauses of its own. */
const PERSON = bandFrames(speech(12, 31, -12), RATE).filter(
  (bands) => bands.reduce((sum, v) => sum + v, 0) > 1e-3,
)
/** What a recognizer makes of an echo: words, but not the ones that were read. */
const GARBLED = 'nor sol da mos dis mun'

interface Room {
  /** The echo's delay, ms (120). */
  delay?: number
  /** It comes back only after so much of the reading was heard: a loudspeaker taken into use. */
  from?: number
  /** The echo's words are in what is recorded, as a recognizer would write them down. */
  words?: boolean
  /** The volume stays 1 whatever is written, as on iOS. */
  fixedVolume?: boolean
}

/**
 * `bargeIn: 'auto'` with a microphone that hears the reading back: 120 ms late and 10 dB down,
 * over a quiet room, and the person's voice when they speak.
 */
const smart = async (
  options: Partial<VoiceTurnsOptions> = {},
  bands = true,
  reading = READING,
  around: Room = {},
) => {
  const echoed = bandFrames(reading, RATE)
  const delay = around.delay ?? 120
  /** The words of each sentence of the answer. */
  const answered = ANSWER.match(/[^.]+\./g)!.map((s) => s.trim().split(/\s+/))
  /** Which of them sounds. */
  let sounding = -1
  const transcribed: string[] = []
  const h = await setup(
    {
      bargeIn: 'auto',
      echoGate: { decodeReference: async () => ({ samples: reading, sampleRate: RATE }) },
      transcribe: async (recorded) => {
        const text = await recorded.blob.text()
        transcribed.push(text)
        return text === '~' ? GARBLED : text
      },
      ...options,
    },
    false,
  )
  if (around.fixedVolume)
    Object.defineProperty(h.audio.element, 'volume', { get: () => 1, set: () => {} })
  else h.audio.element.volume = 1
  let sentence = ''
  let played = 0
  let spoken = 0
  /** How much of the reading was heard in all. */
  let sounded = 0
  let word = 0
  /** What was played: the loudspeaker gives it back `delay` later. */
  const out: ({ bands: number[]; volume: number } | undefined)[] = []
  const volumes: number[] = []
  /** 20 ms go by: what the reading plays, and what of it comes back now. */
  const step = async () => {
    await h.clock.advance(20)
    const element = h.audio.element
    if (element.src !== sentence) {
      sentence = element.src
      played = 0
      word = 0
      if (h.status() === 'reading') sounding++
    } else if (!element.paused) played += 20
    element.currentTime = played / 1000
    const volume = element.volume!
    volumes.push(volume)
    // (The fake element stays "playing" after the moment of silence that unlocks it.)
    const playing = h.status() === 'reading' && !element.paused
    const now = playing ? echoed[Math.round(played / 20) - 1] : undefined
    if (playing) sounded += 20
    out.push(now && { bands: now, volume })
    return sounded > (around.from ?? 0) ? out.at(-1 - delay / 20) : undefined
  }
  /** `ms` of the room, with the reading's echo while it plays, and the person when `speaking`. */
  const hear = async (ms: number, speaking = false) => {
    for (let t = 0; t < ms; t += 20) {
      const back = await step()
      const echo = back && 0.1 * back.volume * back.volume
      const own = speaking ? PERSON[spoken++ % PERSON.length] : undefined
      const heard = [0, 1, 2, 3].map(
        (b) => 1e-7 + (echo ? echo * back!.bands[b]! : 0) + (own?.[b] ?? 0),
      )
      // (A reading turned down is too faint to be made out.)
      if (around.words && back && back.volume > 0.5 && out.length % 15 === 0) {
        const words = answered[Math.max(0, sounding) % answered.length]!
        h.mic.say(words[word++ % words.length]!)
      }
      const loud = heard.reduce((sum, v) => sum + v, 0) > 1e-5
      h.mic.frame({
        speech: loud,
        ms: 20,
        voiced: loud,
        ...(bands ? { bands: heard } : {}),
      })
    }
    await settled()
  }
  /** The person says `words` for about a second (`ms` past its start) and stops. */
  const interrupt = async (words: string, ms = 700) => {
    await hear(300, true)
    h.mic.say(words)
    await hear(ms, true)
    await hear(1800)
  }
  /**
   * A sound the gate takes for a voice and that is gone before turning the reading down says
   * anything; the recognizer makes `words` of it.
   */
  const blip = async (words: string) => {
    await hear(300, true)
    h.mic.say(words)
    await hear(1800)
  }
  /** `ms` go by that the microphone does not deliver. */
  const missing = async (ms: number) => {
    for (let t = 0; t < ms; t += 20) await step()
    await settled()
  }
  await h.turns.start()
  await hear(600)
  /** Say the request, wait for it to go, answer it: the answer is being read. */
  const toAnswer = async () => {
    await hear(300, true)
    h.mic.say('Sum up November')
    await hear(300, true)
    await hear(1200)
    await h.clock.advance(2100)
    h.answer()
    await settled()
    await hear(200)
    assert.equal(h.status(), 'reading')
    volumes.length = 0
    transcribed.length = 0
  }
  return { ...h, hear, interrupt, blip, missing, toAnswer, transcribed, volumes }
}

describe('bargeIn: auto', () => {
  test('the reading’s echo never stops it, is never written down and never becomes a message', async () => {
    const h = await smart()
    await h.toAnswer()
    assert.equal(h.turns.getSnapshot().bargeIn, 'auto')
    assert.equal(h.mic.state.paused, false, 'the microphone stays open')
    for (let sentence = 0; sentence < 3; sentence++) {
      await h.hear(3000)
      assert.equal(h.status(), 'reading')
      assert.equal(h.audio.element.paused, false)
      await h.audio.end()
    }
    await h.hear(1500)
    assert.equal(h.status(), 'listening')
    // Long enough a quiet for a phrase that was open to end, and for its countdown.
    await h.hear(4000)
    await h.clock.advance(5000)
    assert.equal(h.runs.length, 1)
    assert.deepEqual(h.transcribed, [], 'not one call for the echo')
    assert.deepEqual([...new Set(h.volumes)], [1], 'never turned down')
    assert.equal(h.last().heardUpTo, undefined)
  })

  test('a phrase of echo that ends while the reading goes on is never written down', async () => {
    // A reading with a long pause of its own: what was heard before it ends, as a phrase does.
    const h = await smart({}, true, speech(12, 7, -18, [[2.5, 4.5]]))
    await h.toAnswer()
    await h.hear(6000)
    assert.equal(h.status(), 'reading')
    assert.equal(h.audio.element.paused, false)
    assert.deepEqual(h.transcribed, [])
    assert.equal(h.runs.length, 1)
  })

  // Together a phrase to the endpointer, none of them long enough to be a voice to the gate.
  test('short sounds one after another over the reading, as knocks are, are not written down', async () => {
    const h = await smart()
    await h.toAnswer()
    await h.hear(2500)
    for (let i = 0; i < 5; i++) {
      await h.hear(120, true)
      await h.hear(200)
    }
    await h.hear(3000)
    assert.equal(h.status(), 'reading')
    assert.equal(h.audio.element.paused, false)
    assert.deepEqual(h.transcribed, [])
    assert.deepEqual([...new Set(h.volumes)], [1])
    assert.equal(h.runs.length, 1)
  })

  test('the person’s voice turns the reading down, and their words stop it and are sent', async () => {
    const h = await smart()
    await h.toAnswer()
    await h.hear(2500)
    await h.hear(300, true)
    await h.hear(200, true)
    assert.equal(h.audio.element.volume, 0.25, 'turned down')
    assert.equal(h.audio.element.paused, false, 'not stopped by sound')
    assert.equal(h.status(), 'reading')
    await h.interrupt('and what about December')
    assert.equal(h.status(), 'countdown')
    assert.equal(h.audio.element.paused, true)
    assert.equal(h.audio.element.volume, 1, 'its own volume again')
    assert.equal(h.transcribed.length, 1)
    await h.clock.advance(2100)
    assert.equal(h.runs.at(-1)?.text, 'and what about December')
  })

  test('the next sentence waits for the person, and stays down while they are recognised', async () => {
    let recognised = () => {}
    let slow: Promise<void> | undefined
    const h = await smart({
      transcribe: async (recorded) => {
        const text = await recorded.blob.text()
        await slow
        return text === '~' ? '' : text
      },
    })
    await h.toAnswer()
    await h.hear(2500)
    await h.hear(600, true)
    assert.equal(h.audio.element.volume, 0.25)
    const said = h.audio.sources.length
    await h.audio.end()
    await h.hear(100, true)
    assert.equal(h.audio.sources.length, said, 'nothing starts while they speak')
    slow = new Promise<void>((resolve) => (recognised = resolve))
    await h.hear(1800)
    assert.equal(h.audio.sources.length, said + 1, 'the phrase ended: the reading goes on')
    assert.equal(h.audio.element.volume, 0.25, 'what was said is not known yet')
    recognised()
    await h.hear(300)
    assert.equal(h.audio.element.volume, 1)
  })

  test('sound that is no words turns it back up, and is no strike', async () => {
    const h = await smart({
      transcribe: async (recorded) => {
        const text = await recorded.blob.text()
        return text === '~' ? '' : text
      },
    })
    await h.toAnswer()
    await h.hear(2500)
    for (let i = 0; i < 3; i++) {
      await h.hear(1200, true)
      assert.equal(h.audio.element.volume, 0.25)
      await h.hear(1800)
      assert.equal(h.audio.element.volume, 1)
      assert.equal(h.status(), 'reading')
    }
    assert.equal(h.turns.getSnapshot().bargeInFallback, undefined)
    assert.equal(h.turns.getSnapshot().bargeIn, 'auto')
    assert.equal(h.runs.length, 1)
  })

  test('twice the reading’s own words: the microphone is closed over readings from then on', async () => {
    const h = await smart()
    await h.toAnswer()
    await h.hear(2500)
    await h.blip('north sold the most this month')
    assert.equal(h.status(), 'reading', 'its own words stop nothing')
    assert.equal(h.audio.element.volume, 1, 'turned up again')
    assert.equal(h.turns.getSnapshot().bargeInFallback, undefined)
    await h.blip('north sold the most this month')
    assert.equal(h.turns.getSnapshot().bargeInFallback, true, 'said in the state')
    assert.equal(h.turns.getSnapshot().bargeIn, undefined)
    assert.equal(h.status(), 'reading', 'the reading goes on')
    assert.equal(h.audio.element.paused, false)
    assert.equal(h.audio.element.volume, 1)
    assert.equal(h.mic.state.paused, true, 'closed')
    assert.equal(h.mic.open(), 0)
    // The next reading is closed from its start, and the microphone opens after its tail.
    h.turns.stopReading()
    await h.clock.advance(VOICE_TURNS_ECHO_TAIL_MS)
    h.turns.read(h.last().id)
    await settled()
    assert.equal(h.status(), 'reading')
    assert.equal(h.mic.state.paused, true)
    await h.clock.advance(5000)
    assert.equal(h.runs.length, 1)
    // A new session tries again.
    h.turns.stop()
    await h.turns.start()
    await h.hear(200)
    assert.equal(h.turns.getSnapshot().bargeInFallback, undefined)
  })

  /** A recognizer that invents words of its own from whatever it is given. */
  const invents = (transcribed: string[] = []) => ({
    transcribe: (async (recorded) => {
      const text = await recorded.blob.text()
      transcribed.push(text)
      return 'delete the old invoices'
    }) as VoiceTurnsOptions['transcribe'],
  })

  /** Nothing of the reading was taken for the person: it goes on, and nothing was sent. */
  const untouched = (h: Awaited<ReturnType<typeof smart>>) => {
    assert.equal(h.status(), 'reading')
    assert.equal(h.audio.element.paused, false)
    assert.equal(h.runs.length, 1, JSON.stringify(h.runs))
  }

  test('a sound taken for a voice, and unrelated words made of it, sends nothing', async () => {
    const h = await smart()
    await h.toAnswer()
    await h.hear(2500)
    await h.blip('and delete the old invoices')
    assert.equal(h.transcribed.length, 1, 'the gate did take it for a voice')
    untouched(h)
    for (let i = 0; i < 3; i++) await h.audio.end()
    await h.hear(3000)
    await h.clock.advance(5000)
    assert.equal(h.runs.length, 1)
    assert.equal(h.turns.getSnapshot().bargeInFallback, undefined, 'no strike for other words')
  })

  test('the same sound with "stop" stops the reading, and sends nothing', async () => {
    const h = await smart()
    await h.toAnswer()
    await h.hear(2500)
    await h.blip('stop')
    assert.equal(h.status(), 'listening')
    await h.clock.advance(5000)
    assert.equal(h.runs.length, 1)
  })

  test('the reading back later than it can be: nothing is sent, and it says it gave up', async () => {
    for (const delay of [800, 1500]) {
      const transcribed: string[] = []
      const h = await smart(invents(transcribed), true, READING, { delay, words: true })
      await h.toAnswer()
      transcribed.length = 0
      await h.hear(9000)
      untouched(h)
      assert.equal(h.turns.getSnapshot().bargeInFallback, true, `${delay} ms`)
      assert.equal(h.mic.state.paused, true)
      for (let i = 0; i < 3; i++) await h.audio.end()
      assert.equal(h.status(), 'listening')
      // Closed for as long as the latest echo takes, not for the usual tail alone.
      await h.missing(ECHO_GATE_LONGEST_DELAY_MS)
      assert.equal(h.mic.state.paused, true)
      await h.missing(400)
      assert.equal(h.mic.state.paused, false)
      await h.hear(3000)
      await h.clock.advance(5000)
      assert.equal(h.runs.length, 1, `${delay} ms`)
      assert.deepEqual(transcribed, [], `${delay} ms`)
    }
  })

  test('a short reading and a late echo after it: nothing is sent', async () => {
    const transcribed: string[] = []
    // A second of reading, heard back 900 ms late: all of the echo comes after it.
    const h = await smart(invents(transcribed), true, READING, { delay: 900, words: true })
    await h.toAnswer()
    transcribed.length = 0
    await h.hear(800)
    for (let i = 0; i < 3; i++) await h.audio.end()
    await h.hear(4000)
    await h.clock.advance(5000)
    assert.equal(h.runs.length, 1, JSON.stringify(h.runs))
  })

  test('frames the microphone does not deliver are no voice', async () => {
    const h = await smart(invents(), true, READING, { delay: 300 })
    await h.toAnswer()
    await h.hear(4000)
    for (let i = 0; i < 4; i++) {
      await h.missing(160)
      await h.hear(1200)
    }
    untouched(h)
    assert.deepEqual([...new Set(h.volumes)], [1])
    assert.deepEqual(h.transcribed, [])
  })

  test('headphones, then the loudspeaker: the next reading proves nothing by the last', async () => {
    // Nothing comes back for the first reading (6 s of it), then it does.
    const h = await smart(invents(), true, READING, { from: 6000 })
    await h.toAnswer()
    await h.hear(5800)
    for (let i = 0; i < 3; i++) await h.audio.end()
    await h.hear(1000)
    h.turns.read(h.last().id)
    await settled()
    await h.hear(9000)
    untouched(h)
    assert.deepEqual([...new Set(h.volumes)], [1], 'never taken for a voice')
    assert.deepEqual(h.transcribed, [])
  })

  test('that nothing comes back is shown anew for each reading', async () => {
    // Headphones for the first answer; when it is read again, a loudspeaker so far behind that
    // its echo is later than any delay that is taken.
    for (const delay of [2700, 2900]) {
      const h = await smart({}, true, READING, { from: 5000, words: true, delay })
      await h.toAnswer()
      await h.hear(4800)
      h.turns.stopReading()
      await h.hear(3000)
      h.turns.read(h.last().id)
      await settled()
      h.volumes.length = 0
      await h.hear(5000)
      untouched(h)
      assert.deepEqual([...new Set(h.volumes)], [1], `${delay} ms: never taken for a voice`)
    }
  })

  test('the loudspeaker taken into use mid-reading: turned down, it follows, and is dropped', async () => {
    const h = await smart(invents(), true, READING, { from: 4500 })
    await h.toAnswer()
    await h.hear(8000)
    untouched(h)
    assert.ok(h.volumes.includes(0.25), 'it was taken for a voice, and turned down for it')
    assert.equal(h.audio.element.volume, 1, 'turned up again')
    await h.hear(2000)
    assert.equal(h.runs.length, 1)
  })

  test('the same with one strike: closed in the middle of the utterance, nothing written', async () => {
    const transcribed: string[] = []
    const h = await smart(
      {
        ...invents(transcribed),
        echoGate: {
          decodeReference: async () => ({ samples: READING, sampleRate: RATE }),
          strikes: 1,
        },
      },
      true,
      READING,
      { from: 4500 },
    )
    await h.toAnswer()
    transcribed.length = 0
    await h.hear(8000)
    assert.equal(h.turns.getSnapshot().bargeInFallback, true)
    assert.equal(h.mic.state.paused, true)
    assert.equal(h.mic.open(), 0, 'the recording is let go')
    assert.equal(h.turns.getSnapshot().hearing, false)
    assert.equal(h.audio.element.volume, 1)
    untouched(h)
    assert.deepEqual(transcribed, [])
  })

  test('"stop" and a request over the reading: its own words before them are left out', async () => {
    const h = await smart({}, true, READING, { words: true })
    await h.toAnswer()
    await h.hear(2500)
    await h.interrupt('stop')
    assert.equal(h.status(), 'listening', JSON.stringify(h.transcribed))
    await h.clock.advance(5000)
    assert.equal(h.runs.length, 1)
    // The recording began a moment before the person: a few words of the reading, not two seconds.
    const heard = h.transcribed[0]!.split(' ')
    assert.ok(heard.length <= 4, h.transcribed[0])
    assert.ok(heard.length >= 2, 'the reading’s words are in it')

    const more = await smart({}, true, READING, { words: true })
    await more.toAnswer()
    await more.hear(2500)
    await more.interrupt('and what about December')
    await more.clock.advance(2100)
    assert.equal(more.runs.at(-1)?.text, 'and what about December', more.transcribed[0])
  })

  test('a person who says the reading’s words is dropped, and counts no strike', async () => {
    const h = await smart()
    await h.toAnswer()
    await h.hear(2500)
    for (let i = 0; i < 3; i++) await h.interrupt('north sold the most this month')
    untouched(h)
    assert.equal(h.turns.getSnapshot().bargeInFallback, undefined)
    assert.equal(h.turns.getSnapshot().bargeIn, 'auto')
  })

  test('a sound made into the reading’s words and other ones is dropped, and counts no strike', async () => {
    const h = await smart()
    await h.toAnswer()
    await h.hear(2500)
    for (let i = 0; i < 3; i++) await h.blip('tomorrow north sold the most please')
    untouched(h)
    assert.equal(h.turns.getSnapshot().bargeInFallback, undefined)
    assert.equal(h.turns.getSnapshot().bargeIn, 'auto')
  })

  test('a strike is forgotten after three readings without one', async () => {
    const h = await smart()
    await h.toAnswer()
    const again = async () => {
      h.turns.stopReading()
      await h.hear(3000)
      h.turns.read(h.last().id)
      await settled()
      await h.hear(2500)
    }
    await h.hear(2500)
    await h.blip('north sold the most this month')
    // Three readings with no strike, and the next one counts as the first.
    for (let i = 0; i < 4; i++) await again()
    await h.blip('north sold the most this month')
    assert.equal(h.turns.getSnapshot().bargeInFallback, undefined)
    await again()
    await h.blip('north sold the most this month')
    assert.equal(h.turns.getSnapshot().bargeInFallback, true)
  })

  test('where the volume cannot be set it is off, and says why', async () => {
    const h = await smart({}, true, READING, { fixedVolume: true })
    await h.toAnswer()
    assert.equal(h.turns.getSnapshot().bargeInUnavailable, 'volume')
    await closed(h)
    await h.hear(3000)
    assert.equal(h.runs.length, 1)
  })

  test('without samples, or bands, it says why it is off', async () => {
    const none = await smart({ echoGate: { decodeReference: async () => undefined } })
    await none.toAnswer()
    assert.equal(none.turns.getSnapshot().bargeInUnavailable, 'reference')
    const deaf = await smart({}, false)
    assert.equal(deaf.turns.getSnapshot().bargeInUnavailable, 'reference')
  })

  test('a sentence whose samples cannot be had closes the microphone over the reading', async () => {
    let calls = 0
    let fail = () => {}
    const h = await smart({
      ...invents(),
      echoGate: {
        decodeReference: async () => {
          if (++calls < 2) return { samples: READING, sampleRate: RATE }
          await new Promise<void>((resolve) => (fail = resolve))
          throw new Error('unreadable')
        },
      },
    })
    await h.toAnswer()
    await h.hear(2500)
    assert.equal(h.turns.getSnapshot().bargeIn, 'auto')
    fail()
    await settled()
    await h.hear(200)
    assert.equal(h.turns.getSnapshot().bargeIn, undefined)
    assert.equal(h.turns.getSnapshot().bargeInUnavailable, 'reference')
    assert.equal(h.mic.state.paused, true)
    await h.hear(2000, true)
    untouched(h)
    assert.deepEqual(h.transcribed, [])
  })

  test('the reading stopped while a person speaks: their words are sent', async () => {
    const h = await smart()
    await h.toAnswer()
    await h.hear(2500)
    await h.hear(400, true)
    h.mic.say('and what about December')
    h.turns.stopReading()
    await h.hear(900, true)
    await h.hear(1800)
    await h.clock.advance(2100)
    assert.equal(h.runs.at(-1)?.text, 'and what about December')
  })

  test('stopped, read again or finished while the gate holds a sound: nothing is sent', async () => {
    const acts: ((h: Awaited<ReturnType<typeof smart>>) => void)[] = [
      (h) => h.turns.stopReading(),
      (h) => h.turns.read(h.last().id),
      (h) => {
        h.turns.stopReading()
        h.turns.finishReading()
      },
    ]
    for (const [i, act] of acts.entries()) {
      const h = await smart()
      await h.toAnswer()
      await h.hear(2500)
      await h.hear(300, true)
      h.mic.say('delete the old invoices')
      act(h)
      await settled()
      await h.hear(2500)
      await h.clock.advance(5000)
      assert.equal(h.runs.length, 1, `${i}: ${JSON.stringify(h.runs)}`)
      assert.notEqual(h.status(), 'countdown', `${i}`)
    }
  })

  test('in headphones, once nothing was seen to come back, the person is heard', async () => {
    const h = await smart({}, true, READING, { from: Infinity })
    await h.toAnswer()
    await h.hear(4000)
    // With no delay known the person is to speak longer than the latest echo takes to follow.
    await h.interrupt('west', 100)
    assert.equal(h.status(), 'reading', 'too short to be told from the reading')
    assert.equal(h.runs.length, 1)
    await h.interrupt('and what about December', 1200)
    await h.clock.advance(2100)
    assert.equal(h.runs.at(-1)?.text, 'and what about December')

    const short = await smart({}, true, READING, { from: Infinity })
    await short.toAnswer()
    await short.hear(4000)
    await short.interrupt('stop', 100)
    assert.equal(short.status(), 'listening', '"stop" needs no proof: it sends nothing')
  })

  test('the person’s words right after a reading are sent', async () => {
    const h = await smart()
    await h.toAnswer()
    await h.hear(2500)
    for (let i = 0; i < 3; i++) await h.audio.end()
    await h.hear(300)
    await h.interrupt('and what about December')
    await h.clock.advance(2100)
    assert.equal(h.runs.at(-1)?.text, 'and what about December')
  })

  test('the reading’s words around a "stop", and before a request, are left out', () => {
    const read = 'North sold the most this month. South came second.'
    const stop = ['stop', 'be quiet']
    const left = (said: string) => withoutReadingAround(said, read, stop)
    assert.equal(left('came second stop'), 'stop')
    assert.equal(left('Second. Stop.'), 'Stop.')
    assert.equal(left('came second stop the most this month'), 'stop')
    assert.equal(left('month be quiet South'), 'be quiet')
    assert.equal(
      left('sold the most this month and what about December'),
      'and what about December',
    )
    // One telling word of the reading may be the person's own.
    assert.equal(left('north region please'), 'north region please')
    assert.equal(left('show me the south'), 'show me the south')
    // What they say after is theirs, also when it was read.
    assert.equal(left('tell me why south came second'), 'tell me why south came second')
    // All of it the reading's: the caller judges that.
    assert.equal(left('south came second'), 'south came second')
    assert.equal(left(''), '')
  })

  test('the strikes are an option', async () => {
    const h = await smart({
      echoGate: {
        decodeReference: async () => ({ samples: READING, sampleRate: RATE }),
        strikes: 1,
      },
    })
    await h.toAnswer()
    await h.hear(2500)
    await h.blip('north sold the most this month')
    assert.equal(h.turns.getSnapshot().bargeInFallback, true)
  })

  /** The same as `'off'`: closed over the reading, opened after its tail, nothing said of voices. */
  const closed = async (h: Awaited<ReturnType<typeof smart>>) => {
    assert.equal(h.turns.getSnapshot().bargeIn, undefined)
    assert.equal(h.turns.getSnapshot().bargeInFallback, undefined)
    assert.equal(h.mic.state.paused, true)
    assert.equal(h.mic.open(), 0)
    await h.hear(2000, true)
    assert.equal(h.status(), 'reading')
    assert.deepEqual(h.transcribed, [])
    for (let i = 0; i < 3; i++) await h.audio.end()
    assert.equal(h.status(), 'listening')
    await h.clock.advance(VOICE_TURNS_ECHO_TAIL_MS - 100)
    assert.equal(h.mic.state.paused, true)
    await h.clock.advance(200)
    assert.equal(h.mic.state.paused, false)
  }

  test('without a reference it is off: the reading’s samples cannot be had', async () => {
    const refused = await smart({
      echoGate: {
        decodeReference: async () => {
          throw new Error('unreadable')
        },
      },
    })
    await refused.toAnswer()
    await closed(refused)
    const none = await smart({ echoGate: { decodeReference: async () => undefined } })
    await none.toAnswer()
    await closed(none)
    // Node has no Web Audio: nothing decodes by default.
    const noDecoder = await smart({ echoGate: {} })
    await noDecoder.toAnswer()
    await closed(noDecoder)
  })

  test('without a reference it is off: a voice that plays by itself, a detector without bands', async () => {
    const readings: string[] = []
    let finish = () => {}
    const own = await smart({
      synthesize: undefined,
      speak: (text) => {
        readings.push(text)
        const done = new Promise<void>((resolve) => (finish = resolve))
        return { pause() {}, resume() {}, stop: () => finish(), done }
      },
    })
    await own.toAnswer()
    assert.equal(own.turns.getSnapshot().bargeIn, undefined)
    assert.equal(own.mic.state.paused, true)
    assert.equal(readings.length, 1)

    const deaf = await smart({}, false)
    await deaf.toAnswer()
    await closed(deaf)
  })
})
