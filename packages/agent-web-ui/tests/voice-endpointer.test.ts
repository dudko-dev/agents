import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createEndpointer,
  silenceThreshold,
  type EndpointerEvent,
  type EndpointerOptions,
  type VoiceFrame,
} from '../dist/voice-session.js'
import { frames } from './helpers/voice.ts'

const run = (all: VoiceFrame[], options?: EndpointerOptions) => {
  const endpointer = createEndpointer(options)
  const events: EndpointerEvent[] = []
  for (const frame of all) {
    const event = endpointer.push(frame)
    if (event) events.push(event)
  }
  return { endpointer, events }
}

test('an utterance starts after enough speech, dated back to its first frame, and ends on a pause', () => {
  const { events, endpointer } = run([
    ...frames(false, 500),
    ...frames(true, 1000),
    ...frames(false, 700),
  ])
  assert.deepEqual(events, [
    { type: 'start', agoMs: 150 },
    { type: 'end', reason: 'silence', durationMs: 1000 },
  ])
  assert.equal(endpointer.state, 'quiet')
})

test('the start is dated back over the gaps in its first speech', () => {
  const { events } = run([...frames(true, 100), ...frames(false, 200), ...frames(true, 50)])
  assert.deepEqual(events, [{ type: 'start', agoMs: 350 }])
})

test('the start is dated back over the lag of the frame that made it one', () => {
  const late = frames(true, 150).map((f) => ({ ...f, lagMs: 600 }))
  assert.deepEqual(run(late).events, [{ type: 'start', agoMs: 750 }])
  const odd = frames(true, 150).map((f) => ({ ...f, lagMs: NaN }))
  assert.deepEqual(run(odd).events, [{ type: 'start', agoMs: 150 }])
})

test('a click is discarded, not an utterance', () => {
  const { events, endpointer } = run([...frames(true, 100), ...frames(false, 800)])
  assert.deepEqual(events, [{ type: 'discard' }])
  assert.equal(endpointer.state, 'quiet')
})

test('the pause that ends an utterance gets shorter as it gets longer', () => {
  assert.equal(silenceThreshold(0), 700)
  assert.equal(silenceThreshold(2500), 525)
  assert.equal(silenceThreshold(5000), 350)
  assert.equal(silenceThreshold(50_000), 350)
  // Half a second of thought ends a long utterance and not a short one.
  const pause = frames(false, 500)
  assert.equal(run([...frames(true, 500), ...pause]).events.at(-1)?.type, 'start')
  assert.equal(run([...frames(true, 6000), ...pause]).events.at(-1)?.type, 'end')
})

test('a pause within the utterance does not end it, and counts from the beginning again', () => {
  const { events } = run([
    ...frames(true, 500),
    ...frames(false, 400),
    ...frames(true, 500),
    ...frames(false, 400),
  ])
  assert.deepEqual(
    events.map((e) => e.type),
    ['start'],
  )
})

test('an utterance is cut at its longest, and what follows is the next one', () => {
  const { events } = run(frames(true, 2400), { maxUtteranceMs: 1000 })
  assert.deepEqual(
    events.map((e) => (e.type === 'end' ? e.reason : e.type)),
    ['start', 'max-length', 'start', 'max-length', 'start'],
  )
})

test('every number can be set, and a nonsense frame is nothing', () => {
  const options = { minSpeechMs: 50, silenceMs: 200, minSilenceMs: 100, shortenOverMs: 1000 }
  const { events } = run(
    [
      { speech: true, ms: NaN },
      { speech: true, ms: -50 },
      ...frames(true, 50),
      ...frames(false, 200),
    ],
    options,
  )
  assert.deepEqual(events, [
    { type: 'start', agoMs: 50 },
    { type: 'end', reason: 'silence', durationMs: 50 },
  ])
  assert.equal(silenceThreshold(1000, options), 100)
  // A floor above the threshold does not lengthen it.
  assert.equal(silenceThreshold(9000, { silenceMs: 200, minSilenceMs: 400 }), 200)
})
