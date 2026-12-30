import assert from 'node:assert/strict'
import test from 'node:test'
import { createCallAudio } from '../src/voice/audio.ts'

const block = (value: number, samples: number): Buffer =>
  Buffer.from(new Int16Array(samples).fill(value).buffer)

test('the tracks of a call are mixed into even pieces, silence too', async () => {
  const { heard, audio } = createCallAudio(() => {})
  const pieces: Int16Array[] = []
  heard(1, block(9, 640))
  await audio.open({ onAudio: (pcm) => pieces.push(pcm), onLost: () => {} })
  heard(1, block(1000, 960))
  heard(2, block(200, 640))
  heard(3, block(32_000, 640))
  heard(4, block(32_000, 640))
  await new Promise((resolve) => setTimeout(resolve, 200))
  audio.close()
  const count = pieces.length
  assert.ok(count >= 4 && pieces.every((p) => p.length === 640))
  assert.equal(pieces[0]![0], 32_767, 'clipped, and nothing from before it listened')
  assert.deepEqual([pieces[1]![0], pieces[1]![319], pieces[1]![320]], [1000, 1000, 0])
  assert.ok(pieces[2]!.every((v) => v === 0))
  await new Promise((resolve) => setTimeout(resolve, 100))
  assert.equal(pieces.length, count, 'closed')
})

test('what was heard of the voice follows the clock', () => {
  let now = 0
  const sent: (number | undefined)[] = []
  const { audio } = createCallAudio(
    (pcm) => sent.push(pcm?.length),
    () => now,
  )
  audio.play(new Int16Array(24_000))
  audio.play(new Int16Array(12_000))
  assert.equal(audio.playedMs(), 0)
  now = 1200
  assert.equal(audio.playedMs(), 1200)
  now = 5000
  assert.equal(audio.playedMs(), 1500)
  audio.play(new Int16Array(24_000))
  now = 5100
  assert.equal(audio.playedMs(), 1600, 'the gap was not speech')
  audio.silence()
  assert.equal(audio.playedMs(), 0)
  assert.deepEqual(sent, [48_000, 24_000, 48_000, undefined])
})
