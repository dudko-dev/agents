import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SpeakText } from '../dist/index.js'
import { createSpeechQueue, type SpeechQueueOptions } from '../dist/voice-session.js'
import { fakeAudio, frames, quiet, settled, speech } from './helpers/voice.ts'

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
