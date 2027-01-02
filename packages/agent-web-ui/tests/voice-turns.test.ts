import assert from 'node:assert/strict'
import { before, describe, test } from 'node:test'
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
  VOICE_TURNS_AFRESH_MS,
  VOICE_TURNS_SETTLE_MOST_MS,
  type VoiceFrame,
  type VoiceTurnsChat,
  type VoiceTurnsOptions,
} from '../dist/voice-session.js'
import { fakeAudio, fakeClock, frames, settled } from './helpers/voice.ts'
import { RATE, silence, speech } from './helpers/echo.ts'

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
    chatLanguage: 'app' as string,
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

/**
 * What a paused microphone gives: nothing, as the browser's detector does (and a Flutter one), or
 * frames of digital silence, its filters still ringing down in the first of them, as a copy of the
 * older worklet or a host's own detector may.
 */
type WhilePaused = 'nothing' | 'silence'
const RINGING = [1e-8, 1e-9, 1e-10]

const fakeInput = () => {
  let onFrame: ((f: VoiceFrame) => void) | undefined
  let partials: ((words: string) => void) | undefined
  const running = new Set<{ words: string[] }>()
  const state = {
    stopped: false,
    paused: false,
    recordings: 0,
    whilePaused: 'nothing' as WhilePaused,
    /** `resume` waits for this: the microphone is still being opened. */
    opening: undefined as Promise<void> | undefined,
    /** Every `resume` takes as long as this one says. */
    reopen: undefined as (() => Promise<void>) | undefined,
    pauses: 0,
  }
  let ringing = 0
  return {
    state,
    open: () => running.size,
    /** An interim text of a recognizer of the host's. */
    partial: (words: string) => partials?.(words),
    frame: (f: VoiceFrame) => {
      if (!state.paused) return onFrame?.(f)
      if (state.whilePaused === 'nothing') return
      const power = RINGING[ringing++] ?? 0
      const bands = f.bands ? { bands: [power, power, power, power] } : {}
      onFrame?.({ speech: false, ms: f.ms, ...bands })
    },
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
          state.pauses++
          ringing = 0
        },
        resume: async () => {
          const mine = state.pauses
          await state.opening
          await state.reopen?.()
          // Let go again while it was being opened: it stays let go.
          if (mine === state.pauses) state.paused = false
        },
      },
      partials: (onWords: (text: string) => void) => {
        partials = onWords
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

describe('the chat’s language', () => {
  test('a clip is recognised and the answer read with the chat’s own, from the next one', async () => {
    const asked: string[] = []
    const read: string[] = []
    const h = await setup({
      lang: 'en-US',
      transcribe: async (recorded, { lang }) => {
        asked.push(lang)
        return recorded.blob.text()
      },
      synthesize: async (text, { lang }) => {
        read.push(lang ?? '')
        return new Blob([text])
      },
    })
    await toReading(h, 'а завтра')
    await h.listenOut()
    h.state.chatLanguage = 'ru-RU'
    await h.clock.advance(1000)
    await h.feed(false, 200)
    await toReading(h, 'а завтра')
    assert.deepEqual(asked, ['en-US', 'ru-RU'])
    assert.ok(read.length >= 2, String(read))
    // The answer is in English (its letters say so): an English voice either way.
    assert.equal(read[0], 'en-US')
  })

  test('an earlier answer is read in the language it was written in, not the chat’s new one', async () => {
    const read: string[] = []
    const h = await setup({
      lang: 'en-US',
      synthesize: async (text, { lang }) => {
        read.push(lang ?? '')
        return new Blob([text])
      },
    })
    await toReading(h)
    await h.listenOut()
    const answer = h.last()
    answer.lang = 'es-ES'
    h.state.chatLanguage = 'de-DE'
    await h.clock.advance(1000)
    read.length = 0
    h.turns.read(answer.id)
    await settled()
    assert.equal(read[0], 'es-ES')
    await h.listenOut()
    // A message without one is read as the chat speaks now.
    delete h.last().lang
    await h.clock.advance(1000)
    read.length = 0
    h.turns.read(answer.id)
    await settled()
    assert.equal(read[0], 'de-DE')
  })
})

describe('a microphone that does not answer', () => {
  for (const bargeIn of ['confirmed', 'instant'] as const)
    test(`${bargeIn}: an opening still waited for holds up no later reading`, async () => {
      const h = await setup({ bargeIn })
      await toReading(h)
      h.turns.pause()
      // Resumed, the microphone is asked for and does not come: the person plays the answer again.
      h.mic.state.opening = new Promise(() => {})
      h.turns.resume()
      await settled()
      h.turns.read(h.last().id)
      await settled()
      await h.feed(false, 200)
      assert.equal(h.status(), 'reading')
      assert.equal(h.audio.element.paused, false, 'it sounds')
    })

  test('an opening let go of holds up nothing that comes after it', async () => {
    const h = await setup({ bargeIn: 'confirmed' })
    await toReading(h)
    h.turns.pause()
    h.mic.state.opening = new Promise(() => {})
    h.turns.resume()
    await settled()
    // Closed again, and the next opening answers.
    h.turns.pause()
    h.mic.state.opening = undefined
    h.turns.resume()
    await settled()
    h.turns.read(h.last().id)
    await settled()
    await h.feed(false, 200)
    assert.equal(h.audio.element.paused, false)
    assert.equal(h.mic.state.paused, false)
  })
})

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

  test('guard: a request a host leaves to a press: its card alone, no autopilot', async () => {
    const needsPress = (request: { name: string }) => request.name === 'secret'
    for (const autopilot of [false, true]) {
      const h = await working({ autopilot, needsPress })
      h.ask('a1', { name: 'secret' })
      await settled()
      await h.feed(false, 500)
      assert.equal(h.turns.getSnapshot().waiting, 'card')
      await h.say('yes')
      assert.deepEqual([h.approved, h.denied], [[], []])
    }
    // Any other request is answered by voice as before.
    const h = await working({ needsPress })
    h.ask('a1')
    await settled()
    await h.feed(false, 500)
    await h.say('yes')
    assert.deepEqual(h.approved, ['a1'])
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
  /** Another loudspeaker was taken into use at this step: nothing played before it comes of it. */
  since?: number
  /** It comes back only after so much of the reading was heard: a loudspeaker taken into use. */
  from?: number
  /** The echo's words are in what is recorded, as a recognizer would write them down. */
  words?: boolean
  /** The volume stays 1 whatever is written, as on iOS. */
  fixedVolume?: boolean
  /** The echo's gain varies by up to this many dB every 100 ms: a distorted echo. */
  jitterDb?: number
  /** The person's voice at the microphone, over its usual loudness (1). */
  personGain?: number
  /** The echo over its usual loudness (1): the device turned up. */
  echoGain?: number
  /** After so much of the reading the player is stuck: silent, and its position stands. */
  stuckFrom?: number
  /** The detector tells speech bands only after so much of a reading was heard. */
  bandsAfter?: number
}

/** What the fake microphone of the `auto` tests being run gives while it is paused. */
let whilePaused: WhilePaused = 'nothing'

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
    } else if (!element.paused && sounded < (around.stuckFrom ?? Infinity)) played += 20
    element.currentTime = played / 1000
    const volume = element.volume!
    volumes.push(volume)
    // (The fake element stays "playing" after the moment of silence that unlocks it.)
    const playing =
      h.status() === 'reading' && !element.paused && sounded < (around.stuckFrom ?? Infinity)
    const now = playing ? echoed[Math.round(played / 20) - 1] : undefined
    if (playing) sounded += 20
    out.push(now && { bands: now, volume })
    // (Read at every step: where the sound goes may change.)
    const back = out.length - 1 - Math.floor((around.delay ?? 120) / 20)
    return sounded > (around.from ?? 0) && back >= (around.since ?? 0) ? out[back] : undefined
  }
  let gain = 1
  let heardFrames = 0
  let seed = 7
  const chance = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  /** `ms` of the room, with the reading's echo while it plays, and the person when `speaking`. */
  const hear = async (ms: number, speaking = false, tone?: boolean) => {
    for (let t = 0; t < ms; t += 20) {
      const back = await step()
      if (heardFrames++ % 5 === 0)
        gain = 10 ** (((chance() - 0.5) * 2 * (around.jitterDb ?? 0)) / 10)
      const echo = back && 0.1 * back.volume * back.volume * gain * (around.echoGain ?? 1)
      const own = speaking ? PERSON[spoken++ % PERSON.length] : undefined
      const heard = [0, 1, 2, 3].map(
        (b) =>
          1e-7 + (echo ? echo * back!.bands[b]! : 0) + (own?.[b] ?? 0) * (around.personGain ?? 1),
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
        // (A sound is a voice's unless the test says it has no tone of one.)
        voiced: loud && (tone ?? true),
        ...(bands && sounded >= (around.bandsAfter ?? 0) ? { bands: heard } : {}),
      })
    }
    await settled()
  }
  /** A sound of the person's voice `ms` long, then quiet. */
  const blip = async (ms = 300) => {
    await hear(ms, true)
    await hear(1800)
  }
  /** The person speaks until the reading stops. */
  const stopIt = async () => {
    for (let t = 0; t < 3000 && h.status() === 'reading'; t += 20) await hear(20, true)
    assert.equal(h.status(), 'listening', 'their voice stopped the reading')
  }
  /** Go on in quiet until it records again. */
  const records = async () => {
    for (let t = 0; t < 6000 && h.turns.getSnapshot().settling; t += 20) await hear(20)
    assert.equal(h.turns.getSnapshot().settling, undefined)
    assert.ok(h.mic.open() > 0, 'recording')
  }
  /** The person says `words` as a turn of their own, and the countdown runs out. */
  const ask = async (words: string) => {
    await hear(300, true)
    h.mic.say(words)
    await hear(300, true)
    await hear(1500)
    await h.clock.advance(2100)
    await settled()
  }
  /** What was sent after the request that brought the reading. */
  const sent = () => h.runs.slice(1).map((r) => r.text)
  /** `ms` go by that the microphone does not deliver. */
  const missing = async (ms: number) => {
    for (let t = 0; t < ms; t += 20) await step()
    await settled()
  }
  h.mic.state.whilePaused = whilePaused
  await h.turns.start()
  await hear(600)
  /** Say the request, wait for it to go, answer it: the answer is being read. */
  const toAnswer = async (working = 0) => {
    await hear(300, true)
    h.mic.say('Sum up November')
    await hear(300, true)
    await hear(1200)
    await h.clock.advance(2100)
    // The agent's turn: the microphone is closed.
    await hear(working)
    h.answer()
    await settled()
    await hear(200)
    assert.equal(h.status(), 'reading')
    volumes.length = 0
    transcribed.length = 0
  }
  /** The steps gone by (`Room.since`). */
  const steps = () => out.length
  return {
    ...h,
    hear,
    blip,
    stopIt,
    records,
    ask,
    sent,
    missing,
    steps,
    toAnswer,
    transcribed,
    volumes,
  }
}

for (const paused of ['nothing', 'silence'] as const)
  describe(`bargeIn: auto, a paused microphone gives ${paused}`, () => {
    before(() => void (whilePaused = paused))
    type Smart = Awaited<ReturnType<typeof smart>>
    /** The reading over: every sentence of it. */
    const end = async (h: Smart) => {
      for (let i = 0; i < 3 && h.status() === 'reading'; i++) await h.audio.end()
    }

    test('the reading’s echo never stops it, is never recorded and never becomes a message', async () => {
      const h = await smart()
      await h.toAnswer()
      assert.equal(h.turns.getSnapshot().bargeIn, 'auto')
      assert.equal(h.mic.state.paused, false, 'the detector goes on')
      for (let sentence = 0; sentence < 3; sentence++) {
        await h.hear(3000)
        assert.equal(h.status(), 'reading')
        assert.equal(h.audio.element.paused, false)
        assert.equal(h.mic.open(), 0, 'nothing is recorded while it sounds')
        await h.audio.end()
      }
      await h.hear(1500)
      assert.equal(h.status(), 'listening')
      await h.hear(4000)
      await h.clock.advance(5000)
      assert.equal(h.runs.length, 1)
      assert.deepEqual(h.transcribed, [], 'not one call for the echo')
      assert.deepEqual([...new Set(h.volumes)], [1], 'never turned down')
      assert.equal(h.last().heardUpTo, undefined)
    })

    test('short sounds one after another over the reading, as knocks are, do nothing', async () => {
      const h = await smart()
      await h.toAnswer()
      await h.hear(2500)
      for (let i = 0; i < 5; i++) {
        await h.hear(120, true)
        await h.hear(200)
      }
      await h.hear(3000)
      assert.equal(h.status(), 'reading')
      assert.deepEqual(h.transcribed, [])
      assert.deepEqual([...new Set(h.volumes)], [1])
    })

    test('the person’s voice stops the reading and no more: they are asked to say it again', async () => {
      const h = await smart()
      await h.toAnswer()
      await h.hear(2500)
      await h.hear(400, true)
      assert.equal(h.audio.element.volume, 0.25, 'turned down')
      assert.equal(h.audio.element.paused, false, 'not stopped yet')
      h.mic.say('and what about December')
      await h.hear(1500, true)
      assert.equal(h.status(), 'listening', 'stopped, while they still speak')
      assert.equal(h.audio.element.paused, true)
      assert.equal(h.audio.element.volume, 1, 'its own volume again')
      assert.equal(h.turns.getSnapshot().settling, true, 'not recording yet')
      assert.equal(h.mic.open(), 0)
      await h.hear(600, true)
      assert.equal(h.mic.open(), 0, 'and not while they go on')
      await h.records()
      assert.equal(h.turns.getSnapshot().problem, 'transcribe', 'say it again')
      await h.clock.advance(5000)
      assert.deepEqual(h.transcribed, [], 'nothing said over the reading is written down')
      assert.deepEqual(h.sent(), [])
      assert.notEqual(h.last().heardUpTo, undefined, 'where it stopped is kept')
      await h.ask('and what about December')
      assert.deepEqual(h.sent(), ['and what about December'])
    })

    test('a short interruption stops it, and they are asked to say it again', async () => {
      const h = await smart()
      await h.toAnswer()
      await h.hear(2500)
      await h.stopIt()
      await h.records()
      // Whatever they said was not taken, however little of it there was.
      assert.equal(h.turns.getSnapshot().problem, 'transcribe')
      await h.ask('finish it later')
      assert.deepEqual(h.sent(), ['finish it later'])
    })

    test('stopped by their voice with no word more, they are still asked to say it again', async () => {
      // In headphones nothing follows the stop: no echo, and not a word.
      const h = await smart({}, true, READING, { from: Infinity })
      await h.toAnswer()
      await h.hear(4500)
      await h.stopIt()
      await h.records()
      assert.equal(h.turns.getSnapshot().problem, 'transcribe')
    })

    test('louder than the echo right after the end, and gone with it: they are asked to say it again', async () => {
      const h = await smart({}, true, READING, { from: Infinity })
      await h.toAnswer()
      await h.hear(4500)
      await end(h)
      await h.hear(240, true)
      await h.records()
      assert.equal(h.turns.getSnapshot().problem, 'transcribe')
      assert.deepEqual(h.sent(), [])
    })

    test('a request that begins with the reading’s words is sent as it was said', async () => {
      for (const said of [
        'North sold the most, why is that',
        'came last of all why',
        'South came second is wrong, check March',
      ]) {
        const h = await smart({}, true, READING, { words: true })
        await h.toAnswer()
        await h.hear(2500)
        await h.stopIt()
        await h.records()
        await h.ask(said)
        assert.deepEqual(h.sent(), [said])
        assert.deepEqual(h.transcribed, [said], 'nothing of the reading is in the recording')
      }
    })

    test('what began before the reading ended is never sent, in whole or in part', async () => {
      const rooms = [
        ['a loudspeaker, a long reading', 0, 4500, true],
        ['headphones, a long reading', Infinity, 4500, true],
        ['headphones, a short reading', Infinity, 800, false],
        ['a loudspeaker, a short reading', 0, 800, false],
      ] as const
      for (const [room, from, listen, told] of rooms)
        for (const before of [300, 1500]) {
          const h = await smart({}, true, READING, { from })
          await h.toAnswer()
          await h.hear(listen)
          h.mic.say('do not')
          await h.hear(before, true)
          await end(h)
          // A pause shorter than one that ends a phrase, and on.
          await h.hear(600, true)
          await h.hear(500)
          h.mic.say('delete the file')
          await h.hear(600, true)
          await h.hear(VOICE_TURNS_AFRESH_MS + 300)
          const problem = h.turns.getSnapshot().problem
          await h.clock.advance(5000)
          await h.hear(3000)
          assert.deepEqual(h.sent(), [], `${room}, ${before} ms before the end`)
          assert.deepEqual(h.transcribed, [], `${room}, ${before} ms before the end`)
          // Where the echo is known, what came after it is known to be theirs.
          if (told) assert.equal(problem, 'transcribe', `${room}, ${before} ms`)
          await h.records()
          await h.ask('do not delete the file')
          assert.deepEqual(h.sent(), ['do not delete the file'], `${room}, ${before} ms`)
        }
    })

    test('a pause just as the echo could be gone does not let the rest of a sentence in', async () => {
      // Headphones after a short reading: the echo is not known, and it is waited for.
      const h = await smart({}, true, READING, { from: Infinity })
      await h.toAnswer()
      await h.hear(800)
      h.mic.say('do not')
      await h.hear(300, true)
      await end(h)
      // On to a little before the echo could be gone, and a pause that lasts over it.
      await h.hear(ECHO_GATE_LONGEST_DELAY_MS, true)
      await h.hear(500)
      h.mic.say('delete the file')
      await h.hear(600, true)
      await h.hear(1500)
      await h.clock.advance(5000)
      await h.hear(3000)
      assert.deepEqual(h.sent(), [])
      assert.deepEqual(h.transcribed, [])
    })

    test('a detector that has told no bands yet: that reading is as with `off`', async () => {
      const h = await smart({}, true, READING, { bandsAfter: 500 })
      await h.toAnswer()
      await h.hear(2500)
      // A microphone closed over the reading gives nothing to tell the bands by.
      assert.equal(h.mic.state.paused, true)
      await end(h)
      assert.equal(h.turns.getSnapshot().settling, undefined)
      await h.hear(VOICE_TURNS_ECHO_TAIL_MS - 100)
      assert.equal(h.mic.state.paused, true)
      await h.hear(200)
      assert.ok(h.mic.open() > 0)
    })

    test('an answer after the end is heard whole once the echo has passed', async () => {
      const answer = async (from: number, listen: number, wait: number) => {
        const h = await smart({}, true, READING, { from })
        await h.toAnswer()
        await h.hear(listen)
        await end(h)
        await h.hear(wait)
        await h.ask('yes do it')
        // (Where it is to be said again, that is said after the longer quiet.)
        await h.hear(1000)
        return { sent: h.sent(), problem: h.turns.getSnapshot().problem }
      }
      // Headphones, a reading long enough to show that nothing comes back: as soon as with `off`,
      // and no sooner.
      assert.deepEqual((await answer(Infinity, 4500, 700)).sent, ['yes do it'])
      assert.deepEqual(await answer(Infinity, 4500, 300), { sent: [], problem: 'transcribe' })
      // A loudspeaker whose delay is known: after the delay, and a pause after the echo.
      assert.deepEqual((await answer(0, 4500, 1200)).sent, ['yes do it'])
      assert.deepEqual(await answer(0, 4500, 600), { sent: [], problem: 'transcribe' })
      assert.deepEqual(await answer(0, 4500, 100), { sent: [], problem: 'transcribe' })
      // A short reading says nothing of the echo: the latest one is waited for.
      assert.deepEqual((await answer(0, 800, 1500)).sent, [])
      assert.deepEqual((await answer(0, 800, ECHO_GATE_LONGEST_DELAY_MS + 400)).sent, ['yes do it'])
      // In headphones the quiet goes on showing it, and it is done sooner.
      assert.deepEqual((await answer(Infinity, 2000, 900)).sent, ['yes do it'])
    })

    test('it says that it is not recording yet, and for how long', async () => {
      const h = await smart()
      await h.toAnswer()
      await h.hear(800)
      await end(h)
      assert.equal(h.status(), 'listening')
      assert.equal(h.turns.getSnapshot().settling, true)
      await h.hear(ECHO_GATE_LONGEST_DELAY_MS)
      assert.equal(h.mic.open(), 0)
      assert.equal(h.turns.getSnapshot().settling, true)
      await h.hear(400)
      assert.equal(h.turns.getSnapshot().settling, undefined)
      assert.ok(h.mic.open() > 0)
      assert.equal(h.turns.getSnapshot().problem, undefined)
    })

    test('a distorted echo that comes late is never taken for words', async () => {
      for (const delay of [800, 1500, 2200])
        for (const jitterDb of [12, 18])
          for (const listen of [600, 3000]) {
            const h = await smart(invents(), true, READING, { delay, jitterDb, words: true })
            await h.toAnswer()
            await h.hear(listen)
            await end(h)
            await h.hear(6000)
            await h.clock.advance(5000)
            await h.hear(100)
            const how = `${delay} ms, ${jitterDb} dB, ${listen} ms heard`
            assert.deepEqual(h.transcribed, [], how)
            assert.equal(h.runs.length, 1, how)
            assert.ok(h.mic.open() > 0, how)
          }
    })

    test('how long an interruption must be, over a loudspeaker and in headphones', async () => {
      for (const [room, from, tooShort, long] of [
        ['a loudspeaker', 0, 500, 900],
        ['headphones', Infinity, 900, 1300],
      ] as const) {
        const h = await smart({}, true, READING, { from })
        await h.toAnswer()
        await h.hear(3600)
        await h.blip(tooShort)
        assert.equal(h.status(), 'reading', `${room}: ${tooShort} ms`)
        assert.ok(h.volumes.includes(0.25), `${room}: heard, and turned down meanwhile`)
        assert.equal(h.audio.element.volume, 1, `${room}: turned back up`)
        await h.blip(long)
        assert.equal(h.status(), 'listening', `${room}: ${long} ms`)
      }
    })

    test('the reading is turned back up where the sound does not go on, and still stops for them', async () => {
      const h = await smart()
      await h.toAnswer()
      await h.hear(2500)
      h.volumes.length = 0
      for (let i = 0; i < 4; i++) {
        await h.hear(500, true)
        await h.hear(1800)
        assert.equal(h.audio.element.volume, 1, `${i}: back up`)
      }
      assert.ok(h.volumes.includes(0.25), 'turned down meanwhile')
      assert.equal(h.status(), 'reading')
      assert.equal(h.turns.getSnapshot().bargeInFallback, undefined, 'no strike for short sounds')
      await h.stopIt()
    })

    test('a verdict is acted on once: a later short sound does not stop on an old one', async () => {
      const h = await smart()
      await h.toAnswer()
      await h.hear(2500)
      await h.stopIt()
      await h.records()
      await h.ask('and what about December')
      h.answer()
      await settled()
      await h.hear(2500)
      assert.equal(h.status(), 'reading')
      await h.blip(300)
      assert.equal(h.status(), 'reading')
      assert.equal(h.audio.element.paused, false)
    })

    /** Read the answer once more, for `ms`. */
    const readAgain = async (h: Smart, ms: number) => {
      h.turns.read(h.last().id)
      await settled()
      await h.hear(ms)
    }
    const again = (h: Smart) => readAgain(h, 2500)
    const oneStrike = {
      echoGate: {
        decodeReference: async () => ({ samples: READING, sampleRate: RATE }),
        strikes: 1,
      },
    }

    test('stops with nothing said after them never close the microphone over readings', async () => {
      const h = await smart(oneStrike)
      await h.toAnswer()
      await h.hear(2500)
      for (let i = 0; i < 4; i++) {
        await h.stopIt()
        await h.records()
        await h.hear(10_000)
        assert.equal(h.turns.getSnapshot().bargeInFallback, undefined, `${i}`)
        assert.equal(h.turns.getSnapshot().bargeIn, 'auto', `${i}`)
        await again(h)
        assert.equal(h.status(), 'reading')
      }
      await h.stopIt()
      assert.equal(h.runs.length, 1)
    })

    /**
     * A loudspeaker taken into use in the middle of the reading going on, when nothing came back of
     * its beginning: it is taken for a voice and turned down for, and the microphone follows.
     */
    const appears = async (h: Smart, room: Room) => {
      room.from = Infinity
      await again(h)
      await h.hear(4500)
      h.volumes.length = 0
      room.from = 0
      await h.hear(5000)
      assert.ok(h.volumes.includes(0.25), 'turned down for it')
    }
    /** An answer is being read, and `appears` can be provoked. */
    const provoked = async (options: Partial<VoiceTurnsOptions> = {}) => {
      const room: Room = { from: 4500 }
      const h = await smart(options, true, READING, room)
      await h.toAnswer()
      return { h, room }
    }

    test('what the gate then finds to be the reading is a strike: two close it over readings', async () => {
      const { h, room } = await provoked()
      await h.hear(8000)
      assert.equal(h.status(), 'reading', 'read on')
      assert.equal(h.turns.getSnapshot().bargeInFallback, undefined, 'one is not enough')
      h.turns.stopReading()
      await h.hear(3000)
      await appears(h, room)
      assert.equal(h.turns.getSnapshot().bargeInFallback, true, 'said in the state')
      assert.equal(h.turns.getSnapshot().bargeIn, undefined)
      assert.equal(h.status(), 'reading')
      assert.equal(h.mic.state.paused, true, 'closed over the reading')
      await h.clock.advance(100)
      assert.equal(h.mic.open(), 0)
      await end(h)
      // Given up: from here on as `off`, in this reading too.
      assert.equal(h.turns.getSnapshot().settling, undefined)
      await h.hear(VOICE_TURNS_ECHO_TAIL_MS - 100)
      assert.equal(h.mic.state.paused, true)
      await h.hear(300)
      assert.ok(h.mic.open() > 0)
      assert.equal(h.runs.length, 1)
      // A new session tries again.
      h.turns.stop()
      await h.turns.start()
      await h.hear(200)
      assert.equal(h.turns.getSnapshot().bargeInFallback, undefined)
    })

    test('a strike is forgotten after three readings without one', async () => {
      const { h, room } = await provoked()
      await h.hear(8000)
      h.turns.stopReading()
      await h.hear(3000)
      // Three readings with no strike, and the next one counts as the first.
      for (let i = 0; i < 3; i++) {
        await again(h)
        h.turns.stopReading()
        await h.hear(3000)
      }
      await appears(h, room)
      assert.equal(h.turns.getSnapshot().bargeInFallback, undefined)
      h.turns.stopReading()
      await h.hear(3000)
      await appears(h, room)
      assert.equal(h.turns.getSnapshot().bargeInFallback, true)
    })

    test('the strikes are an option', async () => {
      const { h } = await provoked(oneStrike)
      await h.hear(8000)
      assert.equal(h.turns.getSnapshot().bargeInFallback, true)
    })

    test('after their voice stopped a reading it records after a longer quiet than a phrase ends in', async () => {
      const h = await smart()
      await h.toAnswer()
      await h.hear(2500)
      await h.stopIt()
      await h.hear(VOICE_TURNS_AFRESH_MS - 200)
      assert.equal(h.turns.getSnapshot().settling, true)
      assert.equal(h.mic.open(), 0)
      await h.hear(400)
      assert.equal(h.turns.getSnapshot().settling, undefined)
      assert.ok(h.mic.open() > 0)
      assert.equal(h.turns.getSnapshot().problem, 'transcribe', 'their voice was not taken')
    })

    test('the rest of a sentence, after a pause, is not taken either where they are to say it again', async () => {
      const cases: [string, Room, (h: Smart) => Promise<unknown>][] = [
        [
          'the reading ran out under them',
          { from: 0 },
          async (h) => {
            h.mic.say('do not')
            await h.hear(900, true)
            await end(h)
            await h.hear(600, true)
          },
        ],
        [
          'headphones, the reading ran out under them',
          { from: Infinity },
          async (h) => {
            h.mic.say('do not')
            await h.hear(300, true)
            await end(h)
            await h.hear(600, true)
          },
        ],
        [
          'their voice stopped it, and they went on',
          { from: 0 },
          async (h) => {
            h.mic.say('do not')
            await h.stopIt()
            await h.hear(900, true)
          },
        ],
        [
          'their voice stopped it, and they paused at once',
          { from: 0 },
          async (h) => {
            h.mic.say('do not')
            await h.stopIt()
          },
        ],
        [
          'heard over its end, not long enough to stop it',
          { from: 0 },
          async (h) => {
            h.mic.say('do not')
            await h.hear(500, true)
            await h.hear(300)
            assert.equal(h.status(), 'reading')
            await end(h)
          },
        ],
      ]
      for (const [what, room, first] of cases) {
        const h = await smart({}, true, READING, room)
        await h.toAnswer()
        await h.hear(4500)
        await first(h)
        // A pause that would end a phrase, and shorter than the one it waits for.
        await h.hear(VOICE_TURNS_AFRESH_MS - 600)
        h.mic.say('delete the file')
        await h.hear(900, true)
        await h.records()
        assert.equal(h.turns.getSnapshot().problem, 'transcribe', what)
        await h.clock.advance(5000)
        assert.deepEqual(h.sent(), [], what)
        assert.deepEqual(h.transcribed, [], what)
        // Said afresh, it is taken.
        await h.ask('do not delete the file')
        assert.deepEqual(h.sent(), ['do not delete the file'], what)
      }
    })

    test('heard over the reading well before it ran out, nothing is to be said again', async () => {
      const h = await smart()
      await h.toAnswer()
      await h.hear(4500)
      await h.hear(500, true)
      await h.hear(VOICE_TURNS_AFRESH_MS + 500)
      await end(h)
      await h.records()
      assert.equal(h.turns.getSnapshot().problem, undefined)
    })

    test('they went on after the stop, and ended before it could record: say it again', async () => {
      // A late loudspeaker: the longest wait for an echo there is.
      const h = await smart({}, true, READING, { delay: 500 })
      await h.toAnswer()
      await h.hear(4500)
      await h.stopIt()
      await h.hear(820, true)
      await h.records()
      assert.equal(h.turns.getSnapshot().problem, 'transcribe')
      assert.deepEqual(h.sent(), [])
    })

    test('short sounds far apart over a reading do not add up to something said', async () => {
      const h = await smart()
      await h.toAnswer()
      await h.hear(3500)
      await h.hear(140, true)
      await h.hear(VOICE_TURNS_AFRESH_MS + 300)
      await h.hear(140, true)
      await end(h)
      await h.records()
      assert.equal(h.turns.getSnapshot().problem, undefined)
    })

    test('the reading’s button stops it as before, and what follows waits for its echo', async () => {
      const h = await smart()
      await h.toAnswer()
      await h.hear(2500)
      h.mic.say('delete the old invoices')
      h.turns.stopReading()
      assert.equal(h.turns.getSnapshot().settling, true)
      await h.records()
      await h.clock.advance(5000)
      assert.equal(h.runs.length, 1)
      await h.ask('and what about December')
      assert.deepEqual(h.sent(), ['and what about December'])
    })

    test('a phrase under way when a reading begins is dropped, not carried over it', async () => {
      const h = await smart()
      await h.hear(300, true)
      h.mic.say('Sum up November')
      await h.hear(300, true)
      await h.hear(1500)
      await h.clock.advance(2100)
      h.answer()
      await settled()
      await h.hear(200)
      await end(h)
      // They begin to speak, and the same answer is read again over them.
      await h.records()
      await h.hear(300, true)
      h.mic.say('and what about December')
      await h.hear(300, true)
      h.turns.read(h.last().id)
      await settled()
      await h.hear(100)
      assert.equal(h.turns.getSnapshot().hearing, false)
      assert.equal(h.mic.open(), 0)
      await h.hear(2500)
      await h.clock.advance(5000)
      assert.equal(h.runs.length, 1)
      assert.deepEqual(h.transcribed, ['Sum up November'])
    })

    test('a talker over a headphones reading does not end it for the session', async () => {
      const h = await smart({}, true, READING, { from: Infinity })
      await h.toAnswer()
      await h.hear(9000, true)
      assert.equal(h.turns.getSnapshot().bargeInFallback, undefined)
      assert.equal(h.turns.getSnapshot().bargeIn, 'auto')
      await end(h)
      await h.records()
      await again(h)
      await h.hear(1000)
      await h.stopIt()
    })

    test('the reading back later than it can be: never stopped, and it is waited out', async () => {
      for (const delay of [800, 1500]) {
        const h = await smart(invents(), true, READING, { delay, words: true })
        await h.toAnswer()
        await h.hear(9000)
        untouched(h)
        assert.equal(h.turns.getSnapshot().bargeInFallback, undefined, `${delay} ms`)
        await end(h)
        await h.hear(ECHO_GATE_LONGEST_DELAY_MS)
        assert.equal(h.mic.open(), 0, `${delay} ms`)
        await h.hear(400)
        assert.ok(h.mic.open() > 0, `${delay} ms`)
        await h.clock.advance(5000)
        assert.equal(h.runs.length, 1, `${delay} ms`)
        assert.deepEqual(h.transcribed, [], `${delay} ms`)
      }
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
    const untouched = (h: Smart) => {
      assert.equal(h.status(), 'reading')
      assert.equal(h.audio.element.paused, false)
      assert.equal(h.runs.length, 1, JSON.stringify(h.runs))
    }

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
      await end(h)
      await h.hear(1000)
      await again(h)
      await h.hear(6500)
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

    test('the loudspeaker taken into use mid-reading: turned down, it follows, and reads on', async () => {
      const h = await smart(invents(), true, READING, { from: 4500 })
      await h.toAnswer()
      await h.hear(8000)
      untouched(h)
      assert.ok(h.volumes.includes(0.25), 'it was taken for a voice, and turned down for it')
      assert.equal(h.audio.element.volume, 1, 'turned up again')
      assert.deepEqual(h.transcribed, [])
    })

    test('the same with one strike: closed in the middle of the reading', async () => {
      const h = await smart(
        {
          ...invents(),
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
      await h.hear(8000)
      assert.equal(h.turns.getSnapshot().bargeInFallback, true)
      assert.equal(h.mic.state.paused, true)
      assert.equal(h.mic.open(), 0)
      assert.equal(h.audio.element.volume, 1)
      untouched(h)
      assert.deepEqual(h.transcribed, [])
    })

    test('in headphones, once nothing was seen to come back, the person is heard', async () => {
      const h = await smart({}, true, READING, { from: Infinity })
      await h.toAnswer()
      await h.hear(500)
      // Not yet shown: nothing they say can be told from a late loudspeaker.
      await h.blip(1500)
      assert.equal(h.status(), 'reading')
      await h.hear(4000)
      await h.stopIt()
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
      // From here on as `'off'`: the usual tail, and no more.
      await end(h)
      await h.clock.advance(VOICE_TURNS_ECHO_TAIL_MS + 100)
      await settled()
      assert.equal(h.mic.state.paused, false)
      assert.ok(h.mic.open() > 0)
      assert.equal(h.turns.getSnapshot().settling, undefined)
    })

    /** The same as `'off'`: closed over the reading, opened after its tail, nothing said of voices. */
    const closed = async (h: Smart) => {
      assert.equal(h.turns.getSnapshot().bargeIn, undefined)
      assert.equal(h.turns.getSnapshot().bargeInFallback, undefined)
      assert.equal(h.mic.state.paused, true)
      assert.equal(h.mic.open(), 0)
      await h.hear(2000, true)
      assert.equal(h.status(), 'reading')
      assert.deepEqual(h.transcribed, [])
      await end(h)
      assert.equal(h.status(), 'listening')
      assert.equal(h.turns.getSnapshot().settling, undefined)
      await h.clock.advance(VOICE_TURNS_ECHO_TAIL_MS - 100)
      assert.equal(h.mic.state.paused, true)
      await h.clock.advance(200)
      assert.equal(h.mic.state.paused, false)
      assert.ok(h.mic.open() > 0)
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

    test('given up mid-reading, that reading is waited out as with `off`, and no less', async () => {
      const { h } = await provoked(oneStrike)
      await h.hear(8000)
      assert.equal(h.turns.getSnapshot().bargeInFallback, true)
      assert.equal(h.status(), 'reading')
      // It reads on with the microphone closed, and ends.
      await h.hear(3000)
      await end(h)
      assert.equal(h.status(), 'listening')
      assert.equal(h.turns.getSnapshot().settling, undefined)
      await h.hear(VOICE_TURNS_ECHO_TAIL_MS - 100)
      assert.equal(h.mic.state.paused, true, 'not before the tail of `off`')
      assert.equal(h.mic.open(), 0)
      await h.hear(300)
      assert.ok(h.mic.open() > 0)
      await h.hear(3000)
      await h.clock.advance(5000)
      assert.equal(h.runs.length, 1)
      assert.deepEqual(h.transcribed, [])
    })

    test('the level is 0 while the microphone is closed', async () => {
      const h = await smart()
      const levels: number[] = []
      h.turns.subscribeLevel((level) => levels.push(level))
      h.mic.frame({ speech: true, ms: 20, level: 0.8 })
      await h.hear(300, true)
      h.mic.say('Sum up November')
      await h.hear(300, true)
      await h.hear(1200)
      h.mic.frame({ speech: false, ms: 20, level: 0.3 })
      await h.clock.advance(2100)
      assert.equal(h.mic.state.paused, true)
      assert.equal(levels.at(-1), 0)
    })

    test('after a turn with the microphone closed, headphones are found as before', async () => {
      const h = await smart({}, true, READING, { from: Infinity })
      await h.toAnswer(1000)
      await h.hear(4500)
      await end(h)
      await h.hear(VOICE_TURNS_ECHO_TAIL_MS + 100)
      assert.ok(h.mic.open() > 0, 'nothing comes back: recording as soon as with `off`')
      await again(h)
      await h.hear(2000)
      await h.stopIt()
    })

    test('an opening that was overtaken leaves what the closed microphone gives unheard', async () => {
      const h = await smart({}, true, READING, { from: Infinity })
      await h.toAnswer()
      await h.hear(4500)
      await end(h)
      await h.records()
      // The microphone is asked for again, and before it is there the agent has work anew.
      await h.chat.run('typed')
      let open = () => {}
      h.mic.state.opening = new Promise<void>((resolve) => (open = resolve))
      h.answer()
      await settled()
      await h.chat.run('typed once more')
      open()
      await settled()
      h.mic.state.opening = undefined
      await h.hear(1000)
      h.answer()
      await settled()
      await h.hear(4500)
      await end(h)
      await h.hear(VOICE_TURNS_ECHO_TAIL_MS + 100)
      assert.ok(h.mic.open() > 0, 'headphones are found as before')
    })

    test('a second ask for the microphone does not make its frames heard before the first has it', async () => {
      const h = await smart({}, true, READING, { from: Infinity })
      await h.toAnswer()
      await h.hear(4500)
      await end(h)
      await h.records()
      h.turns.pause()
      let open = () => {}
      h.mic.state.opening = new Promise<void>((resolve) => (open = resolve))
      h.turns.resume()
      await settled()
      // Asked for again while it is still being opened: this one answers at once.
      h.turns.read(h.last().id)
      await settled()
      await h.hear(100)
      open()
      await settled()
      h.mic.state.opening = undefined
      await h.hear(4500)
      await end(h)
      await h.hear(VOICE_TURNS_ECHO_TAIL_MS + 100)
      assert.ok(h.mic.open() > 0, 'headphones are found as before')
    })

    test('a delay of an earlier loudspeaker does not shorten the wait of a short reading', async () => {
      for (const later of [1200, 1500, 2000]) {
        const room: Room = {}
        const h = await smart({}, true, READING, room)
        await h.toAnswer()
        await h.hear(4500)
        await end(h)
        await h.records()
        // Later, another loudspeaker, which nothing tells of, and a short answer.
        await h.hear(3000)
        room.delay = later
        await readAgain(h, 800)
        await end(h)
        for (let t = 0; t < later + 200; t += 20) {
          await h.hear(20)
          assert.equal(h.mic.open(), 0, `${later} ms: recording ${t} ms after the end`)
        }
        await h.records()
        await h.clock.advance(5000)
        assert.equal(h.runs.length, 1, `${later} ms`)
        assert.deepEqual(h.transcribed, [], `${later} ms`)
      }
    })

    test('a reading that shows the delay again is waited out by it', async () => {
      const h = await smart({}, true, READING, { delay: 300 })
      await h.toAnswer()
      await h.hear(4500)
      await end(h)
      await h.records()
      await readAgain(h, 2000)
      await end(h)
      await h.hear(1800)
      assert.equal(h.turns.getSnapshot().settling, undefined, 'the delay and a pause, no more')
    })

    test('told that the devices changed, it lets go of the delay; and stops listening at the end', async () => {
      let changed: (() => void) | undefined
      const h = await smart({
        echoGate: {
          decodeReference: async () => ({ samples: READING, sampleRate: RATE }),
          onDeviceChange: (listener) => {
            changed = listener
            return () => (changed = undefined)
          },
        },
      })
      await h.toAnswer()
      await h.hear(4500)
      await end(h)
      changed!()
      await h.hear(ECHO_GATE_LONGEST_DELAY_MS)
      assert.equal(h.turns.getSnapshot().settling, true, 'as where nothing is known')
      await h.records()
      h.turns.stop()
      assert.equal(changed, undefined)
    })

    test('by default the devices are the browser’s', async () => {
      const listeners = new Set<() => void>()
      const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator')!
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: {
          mediaDevices: {
            addEventListener: (type: string, listener: () => void) => {
              assert.equal(type, 'devicechange')
              listeners.add(listener)
            },
            removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
          },
        },
      })
      try {
        const h = await smart()
        assert.equal(listeners.size, 1)
        await h.toAnswer()
        await h.hear(4500)
        await end(h)
        for (const listener of listeners) listener()
        await h.hear(ECHO_GATE_LONGEST_DELAY_MS)
        assert.equal(h.turns.getSnapshot().settling, true)
        h.turns.stop()
        assert.equal(listeners.size, 0)
      } finally {
        Object.defineProperty(globalThis, 'navigator', before)
      }
    })

    test('whatever of theirs is not taken, they are asked to say it again', async () => {
      const cases: [string, Room, (h: Smart) => Promise<unknown>][] = [
        [
          'their voice stopped it, and that was all',
          {},
          async (h) => {
            await h.hear(2500)
            await h.stopIt()
          },
        ],
        [
          'headphones, a short reading, an answer that goes on past any echo',
          { from: Infinity },
          async (h) => {
            await h.hear(800)
            await end(h)
            await h.hear(300)
            await h.hear(ECHO_GATE_LONGEST_DELAY_MS + 700, true)
          },
        ],
        [
          'headphones, the stop button, and they speak',
          { from: Infinity },
          async (h) => {
            // (Long enough to have shown that nothing comes back.)
            await h.hear(4500)
            h.turns.stopReading()
            await h.hear(300)
            await h.hear(700, true)
          },
        ],
        [
          'a loudspeaker, a short reading, an answer right after it',
          {},
          async (h) => {
            await h.hear(1200)
            await end(h)
            await h.hear(500)
            await h.hear(700, true)
          },
        ],
      ]
      for (const [what, room, first] of cases) {
        const h = await smart({}, true, READING, room)
        await h.toAnswer()
        await first(h)
        await h.records()
        assert.equal(h.turns.getSnapshot().problem, 'transcribe', what)
        await h.clock.advance(5000)
        assert.deepEqual(h.sent(), [], what)
        assert.deepEqual(h.transcribed, [], what)
      }
    })

    test('what may still be a short reading’s echo is neither taken nor asked for again', async () => {
      const h = await smart({}, true, READING, { from: Infinity })
      await h.toAnswer()
      await h.hear(800)
      await end(h)
      await h.hear(300)
      await h.hear(700, true)
      await h.records()
      assert.equal(h.turns.getSnapshot().problem, undefined, 'it could be a loudspeaker’s')
      await h.clock.advance(5000)
      assert.deepEqual(h.transcribed, [])
      assert.deepEqual(h.sent(), [])
    })

    test('with nobody speaking they are never asked to say it again', async () => {
      for (const delay of [120, 500, 900]) {
        const h = await smart({}, true, READING, { delay })
        await h.toAnswer()
        await h.hear(4500)
        for (const listen of [4500, 2500]) {
          await end(h)
          await h.records()
          assert.equal(h.turns.getSnapshot().problem, undefined, `${delay} ms, ${listen} ms`)
          await readAgain(h, listen)
        }
        h.turns.stopReading()
        await h.records()
        assert.equal(h.turns.getSnapshot().problem, undefined, `${delay} ms, the button`)
      }
    })

    test('a pause within what they say does not let its rest in, however quiet they are', async () => {
      for (const closure of [300, 450, 700]) {
        // As loud at the microphone as the echo: nothing tells the two apart.
        const h = await smart({}, true, READING, { personGain: 0.02 })
        await h.toAnswer()
        await h.hear(3700)
        await h.hear(800, true)
        await end(h)
        await h.hear(closure, true)
        await h.hear(100)
        h.mic.say('delete the file')
        await h.hear(1500, true)
        await h.records()
        await h.clock.advance(5000)
        assert.deepEqual(h.transcribed, [], `${closure} ms`)
        assert.deepEqual(h.sent(), [], `${closure} ms`)
        assert.equal(h.turns.getSnapshot().problem, 'transcribe', `${closure} ms`)
      }
    })

    test('still speaking when the bound passes: recorded from their next pause, and asked again', async () => {
      const h = await smart()
      await h.toAnswer()
      await h.hear(4500)
      h.mic.say('do not')
      await h.hear(600, true)
      await end(h)
      await h.hear(VOICE_TURNS_SETTLE_MOST_MS - 500, true)
      assert.equal(h.turns.getSnapshot().settling, true)
      assert.equal(h.turns.getSnapshot().problem, undefined)
      await h.hear(1000, true)
      // The bound has passed, in the middle of what they say.
      assert.equal(h.turns.getSnapshot().settling, true, 'not recording yet')
      assert.equal(h.mic.open(), 0)
      assert.equal(h.turns.getSnapshot().problem, 'transcribe', 'what was said is not kept')
      await h.hear(4000, true)
      h.mic.say('delete them all')
      await h.hear(1500, true)
      assert.equal(h.mic.open(), 0, 'and not while they go on')
      await h.records()
      assert.equal(h.turns.getSnapshot().problem, 'transcribe', 'the hint stays')
      await h.clock.advance(5000)
      assert.deepEqual(h.transcribed, [])
      assert.deepEqual(h.sent(), [])
      await h.ask('do not delete them all')
      assert.deepEqual(h.sent(), ['do not delete them all'])
    })

    test('a pause within what they say that straddles the bound does not let its rest in', async () => {
      // The pause begins before the bound, or after it.
      for (const talked of [VOICE_TURNS_SETTLE_MOST_MS - 1200, VOICE_TURNS_SETTLE_MOST_MS + 600]) {
        const h = await smart()
        await h.toAnswer()
        await h.hear(4500)
        await end(h)
        h.mic.say('do not')
        await h.hear(talked, true)
        await h.hear(VOICE_TURNS_AFRESH_MS - 600)
        h.mic.say('delete them all')
        await h.hear(900, true)
        await h.records()
        await h.clock.advance(5000)
        assert.deepEqual(h.transcribed, [], `${talked} ms`)
        assert.deepEqual(h.sent(), [], `${talked} ms`)
        assert.equal(h.turns.getSnapshot().problem, 'transcribe', `${talked} ms`)
      }
    })

    test('a sound with no voice in it, after what they said, holds nothing up past the bound', async () => {
      const h = await smart()
      await h.toAnswer()
      await h.hear(4500)
      await end(h)
      await h.hear(VOICE_TURNS_SETTLE_MOST_MS - 500, true)
      await h.hear(1000, true)
      assert.equal(h.mic.open(), 0, 'a voice is under way')
      await h.hear(VOICE_TURNS_AFRESH_MS + 100, true, false)
      assert.equal(h.turns.getSnapshot().settling, undefined)
      assert.ok(h.mic.open() > 0)
    })

    for (const delay of [150, 900, 1200])
      test(`a loudspeaker taken up at the last words, ${delay} ms late: they are not taken`, async () => {
        // Six seconds, a pause, and a few last words.
        const last = silence(7.9)
        last.set(speech(6, 11, -18), 0)
        last.set(speech(0.6, 12, -18), Math.round(7.3 * RATE))
        const around: Room = { echoGain: 0 }
        const h = await smart({}, true, last, around)
        await h.toAnswer()
        for (let i = 0; i < 2; i++) {
          await h.hear(8000)
          await h.audio.end()
        }
        await h.hear(7240)
        // Nothing came back so far; from here a loudspeaker does, and no change is reported.
        around.echoGain = 1
        around.delay = delay
        await h.hear(660)
        await end(h)
        await h.hear(6000)
        await h.clock.advance(5000)
        assert.deepEqual(h.transcribed, [])
        assert.deepEqual(h.sent(), [])
        assert.equal(h.turns.getSnapshot().settling, undefined)
      })

    test('after a reading it never records sooner than with `off`, whatever was shown', async () => {
      const h = await smart({ echoTailMs: 1000 }, true, READING, { echoGain: 0 })
      await h.toAnswer()
      for (let i = 0; i < 3; i++) {
        await h.hear(3500)
        if (i < 2) await h.audio.end()
      }
      await h.audio.end()
      assert.equal(h.status(), 'listening')
      await h.hear(900)
      assert.equal(h.mic.open(), 0)
      assert.equal(h.turns.getSnapshot().settling, true)
      await h.hear(200)
      assert.ok(h.mic.open() > 0, 'nothing comes back, and `off` would have been recording')
    })

    /** How long after the reading's end it records, from the moment the sound is over. */
    const recordsAfter = async (h: Smart) => {
      let t = 0
      for (; h.mic.open() === 0 && t < 10_000; t += 20) await h.hear(20)
      return t
    }

    test('it never records sooner after a reading than `off`, however slow the microphone is', async () => {
      // Headphones: the gate itself has nothing to wait for.
      for (const slow of [0, 100, 400]) {
        const after: number[] = []
        for (const bargeIn of ['off', 'auto'] as const) {
          const h = await smart({ bargeIn }, true, READING, { from: Infinity })
          h.mic.state.reopen = () => new Promise((resolve) => h.clock.setTimer(resolve, slow))
          await h.toAnswer()
          await h.hear(4500)
          await end(h)
          after.push(await recordsAfter(h))
        }
        const [off, auto] = after as [number, number]
        assert.ok(auto >= off, `${slow} ms to open: off after ${off} ms, auto after ${auto} ms`)
        // (A microphone that gives silence while paused has `off` roll a recording before it is
        // open again.)
        if (paused === 'nothing')
          assert.ok(auto <= off + 100, `${slow} ms to open: auto is ${auto - off} ms later`)
      }
    })

    test('an answer read aloud before the microphone was ever closed is no sooner either', async () => {
      const after: number[] = []
      for (const bargeIn of ['off', 'auto'] as const) {
        const h = await smart({ bargeIn }, true, READING, { from: Infinity })
        h.mic.state.reopen = () => new Promise((resolve) => h.clock.setTimer(resolve, 300))
        h.state.messages = [{ id: 'a1', role: 'assistant', content: ANSWER, pending: false }]
        h.turns.read('a1')
        await h.hear(5000)
        assert.equal(h.status(), 'reading')
        await end(h)
        after.push(await recordsAfter(h))
      }
      const [off, auto] = after as [number, number]
      assert.ok(auto >= off, `off after ${off} ms, auto after ${auto} ms`)
    })

    // ── a late loudspeaker ──

    for (const delay of [1200, 1500, 1800])
      test(`after a pause of the reading the delay is not trusted: a loudspeaker ${delay} ms late`, async () => {
        // Six seconds, a pause, and a few last words.
        const last = silence(7.9)
        last.set(speech(6, 11, -18), 0)
        last.set(speech(0.6, 12, -18), Math.round(7.3 * RATE))
        const around: Room = { delay: 150 }
        const h = await smart({}, true, last, around)
        await h.toAnswer()
        for (let i = 0; i < 2; i++) {
          await h.hear(8000)
          await h.audio.end()
        }
        await h.hear(6600)
        // In the pause the sound goes to another loudspeaker, and no change is reported.
        around.delay = delay
        around.since = h.steps()
        await h.hear(1300)
        assert.equal(h.status(), 'reading')
        await end(h)
        await h.hear(6000)
        await h.clock.advance(5000)
        assert.deepEqual(h.transcribed, [])
        assert.deepEqual(h.sent(), [])
        assert.equal(h.turns.getSnapshot().settling, undefined)
      })

    test('a very short answer’s own late echo is not taken for the person', async () => {
      for (const delay of [500, 700, 900, 1200, 1500, 2000, 2400])
        for (const listen of [600, 900, 1300]) {
          const h = await smart({}, true, READING, { delay })
          await h.toAnswer()
          await h.hear(listen - 200)
          await end(h)
          await h.records()
          assert.equal(h.turns.getSnapshot().problem, undefined, `${delay} ms, ${listen} ms read`)
        }
    })

    /** A reading heard out, over a loudspeaker. */
    const readOut = async (h: Smart) => {
      await h.toAnswer()
      await h.hear(4500)
      await end(h)
    }

    test('short sounds now and then after a reading do not keep it from listening', async () => {
      const h = await smart()
      await readOut(h)
      for (let i = 0; i < 4; i++) {
        await h.hear(80, true)
        await h.hear(1420)
      }
      assert.equal(h.turns.getSnapshot().settling, undefined)
      assert.ok(h.mic.open() > 0, 'recording')
      assert.equal(h.turns.getSnapshot().problem, undefined, 'nobody spoke')
      await h.ask('and what about December')
      assert.deepEqual(h.sent(), ['and what about December'])
    })

    test('where the long quiet never comes, a phrase’s pause will do at twice the bound', async () => {
      const h = await smart()
      await readOut(h)
      // A sound with a tone, often enough that no long quiet comes.
      const blips = async (ms: number) => {
        for (let t = 0; t < ms; t += 1500) {
          await h.hear(260, true)
          await h.hear(1240)
        }
      }
      await blips(2 * VOICE_TURNS_SETTLE_MOST_MS - 1500)
      assert.equal(h.turns.getSnapshot().settling, true)
      assert.equal(h.mic.open(), 0)
      // Past twice the bound, with the same sounds going on: a pause that would end a phrase will do.
      for (let t = 0; h.mic.open() === 0 && t < 3000; t += 20) await h.hear(20, t % 1500 < 260)
      assert.equal(h.turns.getSnapshot().settling, undefined)
      assert.ok(h.mic.open() > 0, 'recording: “Listening” is true')
      assert.equal(h.turns.getSnapshot().problem, 'transcribe', 'it was a voice, and is not kept')
    })

    test('noise with no voice in it that does not stop: recorded at the bound, and no hint', async () => {
      const h = await smart()
      await readOut(h)
      await h.hear(VOICE_TURNS_SETTLE_MOST_MS + 200, true, false)
      assert.equal(h.turns.getSnapshot().settling, undefined)
      assert.ok(h.mic.open() > 0)
      assert.equal(h.turns.getSnapshot().problem, undefined, 'nobody spoke')
    })

    test('knocks with no voice in them are not something they said: over a reading or after', async () => {
      const h = await smart()
      await h.toAnswer()
      await h.hear(3000)
      for (let i = 0; i < 4; i++) {
        await h.hear(120, true, false)
        await h.hear(100)
      }
      await end(h)
      for (let i = 0; i < 3; i++) {
        await h.hear(300, true, false)
        await h.hear(300)
      }
      await h.hear(3000)
      assert.equal(h.turns.getSnapshot().settling, undefined)
      assert.equal(h.turns.getSnapshot().problem, undefined)
    })

    test('brief sounds far apart at the end of a reading do not add up to something said', async () => {
      const h = await smart()
      await h.toAnswer()
      await h.hear(2000)
      for (let i = 0; i < 4; i++) {
        await h.hear(80, true)
        await h.hear(900)
      }
      await h.hear(80, true)
      await end(h)
      await h.records()
      assert.equal(h.turns.getSnapshot().problem, undefined)
    })

    test('a yes right after a reading was cut for an approval is asked for again', async () => {
      const h = await smart()
      await h.toAnswer()
      await h.hear(2500)
      h.state.isRunning = true
      h.changed()
      await h.hear(300)
      h.c.ask('a1')
      await settled()
      assert.equal(h.status(), 'asking')
      await h.hear(100)
      await h.hear(300, true)
      h.mic.say('yes')
      await h.hear(100, true)
      await h.hear(4000)
      assert.deepEqual(h.approved, [], 'said while it could not be told from the reading')
      assert.equal(h.turns.getSnapshot().problem, 'transcribe', 'say it again')
      await h.ask('yes')
      assert.deepEqual(h.approved, ['a1'])
    })

    test('an opening let go of is not waited for: the next one hears the room again', async () => {
      const h = await smart()
      await h.toAnswer()
      h.turns.pause()
      // Asked for and never given, then let go; the one after it is given.
      h.mic.state.opening = new Promise(() => {})
      h.turns.resume()
      await settled()
      h.turns.pause()
      h.mic.state.opening = undefined
      h.turns.resume()
      await h.hear(3000)
      h.turns.read(h.last().id)
      await settled()
      await h.hear(2500)
      assert.equal(h.status(), 'reading')
      await h.stopIt()
    })

    test('paused in a reading for longer than the bound, nothing said: no “say it again”', async () => {
      const h = await smart()
      await h.toAnswer()
      await h.hear(2500)
      h.turns.pause()
      await h.hear(VOICE_TURNS_SETTLE_MOST_MS + 2000)
      h.turns.resume()
      await h.hear(5000)
      assert.equal(h.status(), 'listening')
      assert.ok(h.mic.open() > 0)
      assert.equal(h.turns.getSnapshot().problem, undefined)
    })

    test('a task that cut a reading and worked long, nothing said: no “say it again”', async () => {
      const h = await smart()
      await h.toAnswer()
      await h.hear(2500)
      h.state.isRunning = true
      h.changed()
      await h.hear(VOICE_TURNS_SETTLE_MOST_MS + 2000)
      h.state.isRunning = false
      h.changed()
      await h.hear(5000)
      assert.equal(h.status(), 'listening')
      assert.ok(h.mic.open() > 0)
      assert.equal(h.turns.getSnapshot().problem, undefined)
    })

    test('what a recognizer of the host’s makes of the reading is never shown as theirs', async () => {
      const h = await smart()
      await h.toAnswer()
      await h.hear(2500)
      h.mic.partial('North sold')
      await end(h)
      await h.records()
      await h.hear(300, true)
      // It comes on, late.
      h.mic.partial('north sold the most')
      assert.equal(h.turns.getSnapshot().words, '')
      h.mic.partial('and what about')
      assert.equal(h.turns.getSnapshot().words, 'and what about')
      // Their own words may begin as the reading did, once others have come between.
      h.mic.partial('north sold less in June')
      assert.equal(h.turns.getSnapshot().words, 'north sold less in June')
    })

    test('a player that is stuck shows nothing of the echo', async () => {
      const h = await smart({}, true, READING, { from: Infinity, stuckFrom: 900 })
      await h.toAnswer()
      await h.hear(5000)
      await end(h)
      await h.hear(1500)
      assert.equal(h.turns.getSnapshot().settling, true)
      await h.records()
    })
  })

describe('where a voice cannot be heard over a reading', () => {
  for (const bargeIn of ['confirmed', 'instant', 'auto'] as const)
    test(`${bargeIn}: the host says so - the microphone is closed over the reading, and it is said`, async () => {
      let blocked = true
      const h = await setup({ bargeIn, bargeInBlocked: () => blocked })
      await toReading(h)
      assert.equal(h.mic.state.paused, true, 'closed over it')
      assert.equal(h.turns.getSnapshot().bargeInUnavailable, 'speaker')
      assert.equal(h.turns.getSnapshot().bargeIn, undefined)
      // What is heard all the same (a microphone that went on) stops nothing and is not sent.
      h.mic.state.paused = false
      await h.say('stop, send this')
      assert.equal(h.status(), 'reading')
      await h.clock.advance(3000)
      assert.equal(h.runs.length, 1, 'nothing of it was sent')
      h.mic.state.paused = true
      // Asked as each reading begins: headphones on, and the next one hears the person again.
      await h.listenOut()
      await h.clock.advance(1000)
      await h.feed(false, 200)
      blocked = false
      h.turns.read(h.last().id)
      await settled()
      assert.equal(h.status(), 'reading')
      assert.notEqual(h.turns.getSnapshot().bargeInUnavailable, 'speaker')
      if (bargeIn !== 'auto') assert.equal(h.turns.getSnapshot().bargeIn, bargeIn)
    })

  for (const bargeIn of ['confirmed', 'instant'] as const)
    test(`${bargeIn}: blocked in the middle of a reading - the microphone is closed at once, and what was heard over it is not taken`, async () => {
      let blocked = false
      let held = () => {}
      const h = await setup({
        bargeIn,
        bargeInBlocked: () => blocked,
        transcribe: async (recorded) => {
          const text = await recorded.blob.text()
          if (text === 'send this') await new Promise<void>((done) => (held = done))
          return text === '~' ? '' : text
        },
      })
      await toReading(h)
      h.turns.reviewBargeIn()
      assert.equal(h.turns.getSnapshot().bargeIn, bargeIn, 'nothing said against it')
      // Words still being written down when the host finds out.
      await h.say('send this')
      blocked = true
      h.turns.reviewBargeIn()
      // `instant` has stopped the reading by then; `confirmed` goes on, closed over from here.
      assert.equal(h.mic.state.paused, bargeIn === 'confirmed')
      assert.equal(h.turns.getSnapshot().bargeInUnavailable, 'speaker')
      assert.equal(h.turns.getSnapshot().bargeIn, undefined)
      held()
      await settled()
      await h.clock.advance(3000)
      assert.equal(h.runs.length, 1, 'nothing of it was sent')
      if (bargeIn === 'confirmed') assert.equal(h.status(), 'reading')
    })

  test('off: the host’s word changes nothing, and nothing is said', async () => {
    const h = await setup({ bargeInBlocked: () => true })
    await toReading(h)
    assert.equal(h.turns.getSnapshot().bargeInUnavailable, undefined)
  })

  test('auto: an echo louder than the reference itself is learned, and a louder voice stops it', async () => {
    const h = await smart({}, true, READING, { echoGain: 30, personGain: 100 })
    await h.toAnswer()
    await h.hear(2000)
    assert.equal(h.status(), 'reading', 'its own echo, three times the reference, stops nothing')
    await h.stopIt()
  })
})
