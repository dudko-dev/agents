import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SpeakText } from '../dist/index.js'
import { createSpeechQueue, type SpeechQueueOptions } from '../dist/voice-session.js'
import { fakeAudio, fakeClock, frames, quiet, settled, speech } from './helpers/voice.ts'

const setup = (options: Partial<SpeechQueueOptions> = {}) => {
  const audio = fakeAudio()
  const made: { text: string; signal: AbortSignal }[] = []
  const log: string[] = []
  const queue = createSpeechQueue({
    synthesize: async (text, { signal }) => {
      made.push({ text, signal })
      return new Blob([text])
    },
    createAudio: () => audio.element,
    objectUrl: audio.objectUrl,
    onSpeaking: (on) => log.push(on ? 'speaking' : 'quiet'),
    onBargeIn: () => log.push('barge-in'),
    onFailed: (item) => log.push(`failed ${item.text}`),
    ...options,
  })
  return { audio, made, log, queue }
}

test('sentences are said in order, the next one made while one plays', async () => {
  const { audio, made, log, queue } = setup()
  const items = ['One.', 'Two.', 'Three.'].map((t) => queue.enqueue(t))
  await settled()
  assert.deepEqual(
    items.map((i) => i.status),
    ['playing', 'waiting', 'waiting'],
  )
  assert.deepEqual(
    made.map((m) => m.text),
    ['One.', 'Two.'],
  )
  await audio.end()
  assert.equal(items[0].status, 'spoken')
  assert.equal(items[1].status, 'playing')
  await audio.end()
  await audio.end()
  await items[2].done
  assert.deepEqual(
    items.map((i) => i.heard),
    ['One.', 'Two.', 'Three.'],
  )
  assert.deepEqual(log, ['speaking', 'quiet'])
  assert.equal(audio.liveUrls(), 0)
})

test('barge-in: speech for long enough stops the agent, drops the rest and says what was heard', async () => {
  const { audio, made, log, queue } = setup()
  const items = ['One is done. ', 'Two is about ten words. ', 'Three.'].map((t) => queue.enqueue(t))
  await settled()
  await audio.end()
  audio.element.currentTime = 5
  assert.equal(queue.hear(speech(250)), false)
  assert.equal(queue.hear(speech(50)), true)
  assert.deepEqual(
    items.map((i) => [i.status, i.heard]),
    [
      ['spoken', 'One is done. '],
      ['cut', 'Two is about'],
      ['dropped', ''],
    ],
  )
  assert.ok(audio.element.paused)
  assert.equal(audio.liveUrls(), 0)
  assert.ok(made.every((m) => m.signal.aborted))
  assert.deepEqual(log, ['speaking', 'quiet', 'barge-in'])
  assert.equal(queue.hear(speech(500)), false, 'nothing to stop any more')
})

test('barge-in: short noises do not add up to one', async () => {
  const { queue } = setup()
  queue.enqueue('A long sentence.')
  await settled()
  for (let i = 0; i < 20; i++) {
    assert.equal(queue.hear(speech(100)), false)
    assert.equal(queue.hear(quiet(100)), false)
  }
  assert.ok(queue.speaking)
})

test('barge-in: speech before the agent began does not count, bargeInMs is the host’s', async () => {
  const { queue } = setup({ bargeInMs: 100 })
  assert.equal(queue.hear(speech(1000)), false)
  queue.enqueue('Hello.')
  await settled()
  assert.equal(queue.hear(speech(50)), false)
  assert.equal(queue.hear(speech(50)), true)
})

/** Loud, with or without the tone of a voice. */
const sound = (ms: number, voiced: boolean) => ({ speech: true, ms, voiced })

test('barge-in: loud sound with no voice in it does not stop the agent, the voice after it does', async () => {
  const { log, queue } = setup()
  queue.enqueue('A long sentence.')
  await settled()
  for (let i = 0; i < 40; i++) assert.equal(queue.hear(sound(50, false)), false)
  assert.ok(queue.doubted, 'long enough, and not a voice')
  assert.equal(queue.hear(sound(50, true)), false)
  assert.equal(queue.hear(sound(50, true)), true)
  assert.deepEqual(log, ['speaking', 'quiet', 'barge-in'])
  assert.equal(queue.doubted, false)
})

test('barge-in: a noise that sounds like a voice for a moment does not add up to one', async () => {
  const { queue } = setup()
  queue.enqueue('A long sentence.')
  await settled()
  for (let i = 0; i < 100; i++) assert.equal(queue.hear(sound(20, i % 4 === 0)), false)
  assert.ok(queue.speaking)
})

test('barge-in: bargeInVoicedMs 0, or a detector that does not tell, goes by loudness', async () => {
  for (const [options, frame] of [
    [{ bargeInVoicedMs: 0 }, sound(300, false)],
    [{}, speech(300)],
  ] as const) {
    const { queue } = setup(options)
    queue.enqueue('A long sentence.')
    await settled()
    assert.equal(queue.hear(frame), true)
  }
})

test('a question is said first, whole: neither the person nor interrupt stops it', async () => {
  const { audio, queue } = setup()
  const order: string[] = []
  const one = queue.enqueue('One.')
  await settled()
  const two = queue.enqueue('Two.')
  const ask = queue.enqueue('Send it?', {
    urgent: true,
    interruptible: false,
    onStart: () => order.push('asked'),
  })
  await settled()
  await audio.end()
  assert.equal(one.status, 'spoken')
  assert.equal(ask.status, 'playing')
  assert.deepEqual(order, ['asked'])
  assert.ok(frames(true, 1000).every((f) => !queue.hear(f)))
  queue.interrupt()
  assert.equal(ask.status, 'playing')
  assert.equal(two.status, 'dropped')
  queue.remove(ask)
  assert.equal(ask.status, 'cut')
})

test('nothing starts while canStart says no; a text with nothing to read passes', async () => {
  let may = false
  const { queue, made } = setup({ canStart: () => may })
  const code = queue.enqueue('```\nx\n```\n', { speech: '' })
  const item = queue.enqueue('After.')
  await settled()
  assert.equal(code.status, 'waiting')
  assert.equal(item.status, 'waiting')
  may = true
  queue.kick()
  await settled()
  assert.equal(code.heard, '```\nx\n```\n')
  assert.equal(item.status, 'playing')
  assert.deepEqual(
    made.map((m) => m.text),
    ['After.'],
  )
})

test('a sentence whose audio cannot be made fails and the next is said', async () => {
  const { queue, log } = setup({
    synthesize: async (text) => {
      if (text === 'Bad.') throw new Error('429')
      return new Blob([text])
    },
  })
  const bad = queue.enqueue('Bad.')
  const good = queue.enqueue('Good.')
  await settled()
  assert.deepEqual([bad.status, bad.heard, good.status], ['failed', '', 'playing'])
  assert.deepEqual(log, ['failed Bad.', 'speaking'])
})

test('a player without a position claims nothing of a cut sentence', async () => {
  let stopped = 0
  const speak: SpeakText = (_text, { onState }) => {
    onState('playing')
    let end!: () => void
    const done = new Promise<void>((resolve) => (end = resolve))
    return { pause() {}, resume() {}, stop: () => (stopped++, end()), done }
  }
  const { queue } = setup({ synthesize: undefined, speak })
  const item = queue.enqueue('Hello there.')
  assert.equal(item.status, 'playing')
  queue.interrupt()
  assert.deepEqual([item.status, item.heard, stopped], ['cut', '', 1])
  await settled()
  assert.equal(item.status, 'cut')
})

test('unlock plays silence at once, and dispose leaves nothing playing', async () => {
  const { audio, queue } = setup()
  queue.unlock()
  assert.equal(audio.sources.length, 1)
  const item = queue.enqueue('One.')
  const next = queue.enqueue('Two.')
  await settled()
  assert.equal(audio.liveUrls(), 1)
  queue.dispose()
  assert.deepEqual([item.status, next.status], ['cut', 'dropped'])
  assert.equal(audio.liveUrls(), 0)
  assert.ok(audio.element.paused)
  assert.equal(queue.enqueue('Late.').status, 'dropped')
  assert.throws(() => createSpeechQueue({}), TypeError)
})

test('an engine that throws at once fails that sentence, and the next is said', async () => {
  const speak: SpeakText = (text) => {
    if (text === 'Bad.') throw new Error('no voice')
    return { pause() {}, resume() {}, stop() {}, done: Promise.resolve() }
  }
  const { queue, log } = setup({ synthesize: undefined, speak })
  const bad = queue.enqueue('Bad.')
  const good = queue.enqueue('Good.')
  await settled()
  assert.deepEqual([bad.status, good.status], ['failed', 'spoken'])
  assert.equal(queue.speaking, false)
  assert.equal(log.at(-1), 'quiet')
})

/** A queue on an element whose volume can be set, with the timers moved by hand. */
const fading = (options: Partial<SpeechQueueOptions> = {}) => {
  const clock = fakeClock()
  const made = setup({ setTimer: clock.setTimer, ...options })
  let volume = 0.8
  const volumes: number[] = []
  Object.defineProperty(made.audio.element, 'volume', {
    get: () => volume,
    set: (v: number) => void volumes.push((volume = v)),
  })
  return { ...made, clock, volumes, volume: () => volume }
}

test('barge-in: the sentence spoken over dies away, and the agent sounds until it has', async () => {
  // As the chain does it: nothing starts while the person speaks.
  let theySpeak = false
  const { audio, log, queue, clock, volumes, volume } = fading({ canStart: () => !theySpeak })
  const item = queue.enqueue('Two is about ten words. ')
  const next = queue.enqueue('Three.')
  await settled()
  audio.element.currentTime = 5
  volumes.length = 0
  assert.equal(queue.hear(speech(300)), true)
  theySpeak = true
  // Cut where it was when the person spoke over it, and said so at once.
  assert.deepEqual([item.status, item.heard, next.status], ['cut', 'Two is about', 'dropped'])
  assert.deepEqual(log, ['speaking', 'barge-in'], 'it still sounds')
  assert.equal(queue.speaking, true)
  assert.equal(audio.element.paused, false)

  // What the host takes back right after does not cut the fade, and nothing starts over it.
  queue.remove([item, next])
  theySpeak = false
  const after = queue.enqueue('After.')
  await settled()
  assert.equal(after.status, 'waiting')
  assert.equal(audio.element.paused, false)
  assert.equal(queue.hear(speech(500)), false, 'nothing more to stop')

  await clock.advance(75)
  assert.ok(volume() > 0 && volume() < 0.8, `half way down: ${volume()}`)
  await clock.advance(90)
  assert.ok(volumes.length > 5, 'in steps')
  const down = volumes.slice(1, -1)
  assert.ok(
    down.every((v, i) => i === 0 || v <= down[i - 1]),
    `only downwards: ${down}`,
  )
  assert.equal(volume(), 0.8, 'the element is given its volume back')
  assert.equal(after.status, 'playing', 'then the next is said')
  assert.deepEqual(log, ['speaking', 'barge-in'])
})

test('barge-in: the agent is quiet only once the faded sentence is', async () => {
  const { audio, log, queue, clock } = fading()
  queue.enqueue('One two three.')
  await settled()
  queue.hear(speech(300))
  await clock.advance(140)
  assert.deepEqual([queue.speaking, audio.element.paused], [true, false])
  await clock.advance(20)
  assert.deepEqual([queue.speaking, audio.element.paused], [false, true])
  assert.deepEqual(log, ['speaking', 'barge-in', 'quiet'])
  assert.equal(clock.pending(), 0)
})

test('barge-in: interrupt and dispose stop at once, also what is dying away', async () => {
  for (const stop of ['interrupt', 'dispose'] as const) {
    const { audio, log, queue, clock, volume } = fading()
    queue.enqueue('One two three.')
    await settled()
    queue.hear(speech(300))
    assert.equal(audio.element.paused, false)
    queue[stop]()
    assert.equal(audio.element.paused, true, stop)
    assert.equal(volume(), 0.8)
    assert.equal(audio.liveUrls(), 0)
    await clock.advance(0)
    assert.equal(log.at(-1), 'quiet', stop)
    assert.equal(clock.pending(), 0, stop)
  }
  // Without a barge-in there is no fade at all.
  const { audio, queue, clock } = fading()
  queue.enqueue('One two three.')
  await settled()
  queue.interrupt()
  assert.equal(audio.element.paused, true)
  assert.equal(clock.pending(), 0)
})

test('barge-in: fadeOutMs 0, and an element that keeps its volume, stop at once', async () => {
  const none = fading({ fadeOutMs: 0 })
  none.queue.enqueue('One two three.')
  await settled()
  none.queue.hear(speech(300))
  assert.equal(none.audio.element.paused, true)
  assert.deepEqual(none.volumes, [])
  assert.deepEqual(none.log, ['speaking', 'quiet', 'barge-in'])

  // iOS: the volume of an element is 1 whatever is written.
  const fixed = setup()
  Object.defineProperty(fixed.audio.element, 'volume', { get: () => 1, set: () => {} })
  fixed.queue.enqueue('One two three.')
  await settled()
  fixed.queue.hear(speech(300))
  assert.equal(fixed.audio.element.paused, true)
  assert.deepEqual(fixed.log, ['speaking', 'quiet', 'barge-in'])

  // A longer fade, as the host sets it.
  const long = fading({ fadeOutMs: 400 })
  long.queue.enqueue('One two three.')
  await settled()
  long.queue.hear(speech(300))
  await long.clock.advance(300)
  assert.equal(long.audio.element.paused, false)
  await long.clock.advance(150)
  assert.equal(long.audio.element.paused, true)
})

test('duck: turned down over the fade, through the next sentence, and back once it is silent', async () => {
  const { audio, queue, clock, volume } = fading()
  queue.enqueue('One two three.')
  queue.enqueue('Four five six.')
  await settled()
  await audio.element.play()
  audio.element.currentTime = 1.5
  assert.deepEqual(
    { ...queue.sounding, audio: await queue.sounding!.audio.text() },
    { audio: 'One two three.', ms: 1500, volume: 0.8 },
  )
  queue.duck(0.25)
  await clock.advance(75)
  assert.ok(volume() > 0.2 && volume() < 0.8, `half way down: ${volume()}`)
  await clock.advance(100)
  assert.equal(volume(), 0.2)
  assert.equal(queue.sounding!.volume, 0.2)
  await audio.end()
  assert.equal(volume(), 0.2, 'the next sentence too')
  await audio.end()
  assert.equal(volume(), 0.8, 'its own again once the agent is silent')
  assert.equal(queue.sounding, undefined)
})

test('duck: back up on request; a fade goes on from where it was turned down', async () => {
  const { queue, clock, volume, volumes } = fading()
  queue.enqueue('One two three.')
  await settled()
  queue.duck(0.25)
  await clock.advance(200)
  queue.duck(1)
  await clock.advance(200)
  assert.equal(volume(), 0.8)
  queue.duck(0.25)
  await clock.advance(200)
  volumes.length = 0
  queue.interrupt({ fade: true })
  await clock.advance(200)
  assert.ok(volumes[0]! <= 0.2, `never louder on the way out: ${volumes[0]}`)
})

test('duck: an element that keeps its volume is left alone', async () => {
  const { audio, queue } = setup()
  Object.defineProperty(audio.element, 'volume', { get: () => 1, set: () => {} })
  queue.enqueue('One two three.')
  await settled()
  await audio.element.play()
  queue.duck(0.25)
  assert.equal(queue.sounding!.volume, 1)
  assert.equal(queue.duckable, false, 'and it is not claimed to be turned down')
})

test('sounding: nothing to tell before the sentence has begun, nor while it is paused', async () => {
  const { audio, queue } = setup()
  // Asked to play, and not yet heard.
  let begin = () => {}
  audio.element.play = () => {
    audio.element.paused = false
    return new Promise<void>((resolve) => (begin = resolve))
  }
  queue.enqueue('One two three.')
  await settled()
  assert.equal(audio.element.paused, false)
  assert.equal(queue.sounding, undefined, 'not begun')
  begin()
  await settled()
  assert.ok(queue.sounding)
  audio.element.paused = true
  assert.equal(queue.sounding, undefined, 'paused')
})

test('sounding: a position that has stood still is told as unknown', async () => {
  let now = 1000
  const { audio, queue } = setup({ now: () => now })
  queue.enqueue('One two three.')
  await settled()
  await audio.element.play()
  await settled()
  audio.element.currentTime = 1.5
  assert.equal(queue.sounding!.ms, 1500)
  now += 200
  assert.equal(queue.sounding!.ms, 1500)
  now += 100
  assert.equal(queue.sounding!.ms, undefined, 'stuck')
  audio.element.currentTime = 1.6
  assert.equal(queue.sounding!.ms, 1600, 'and moving again')
})
