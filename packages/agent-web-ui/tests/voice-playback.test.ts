// A streamed voice on the browser's sound, with a clock of the test's own: when a piece starts,
// and how much of it was heard.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createGeminiLiveAudio, createOpenAIRealtimeAudio } from '../dist/voice-session.js'

const players = [
  ['Gemini', createGeminiLiveAudio],
  ['OpenAI', createOpenAIRealtimeAudio],
] as const

for (const [name, create] of players)
  test(`${name}: a piece starts 0.2 s ahead, later while the sound keeps running out`, async () => {
    let now = 10
    const starts: number[] = []
    class FakeContext extends EventTarget {
      state = 'running'
      destination = {}
      audioWorklet = { addModule: async () => {} }
      get currentTime() {
        return now
      }
      async resume() {}
      async close() {}
      createMediaStreamSource = () => ({ connect() {} })
      createBuffer = (_channels: number, length: number) => ({
        // The models speak at 24 kHz.
        duration: length / 24_000,
        copyToChannel() {},
      })
      createBufferSource = () => ({
        buffer: undefined,
        connect() {},
        disconnect() {},
        stop() {},
        start: (at: number) => void starts.push(Number(at.toFixed(3))),
      })
    }
    const track = Object.assign(new EventTarget(), { stop() {} })
    const stream = { getTracks: () => [track], getAudioTracks: () => [track] }
    const before = { AudioContext: globalThis.AudioContext, Node: globalThis.AudioWorkletNode }
    Object.assign(globalThis, {
      AudioContext: FakeContext,
      AudioWorkletNode: class {
        port = {}
        connect() {}
      },
    })
    try {
      const audio = create({ getStream: async () => stream as never })
      await audio.open({ onAudio() {}, onLost() {} })
      const piece = () => audio.play(new Int16Array(12_000)) // half a second
      const playedMs = () => Math.round(audio.playedMs())

      piece()
      now = 10.1
      piece()
      assert.deepEqual(starts, [10.2, 10.7], 'the next right after the one before')
      assert.equal(playedMs(), 0, 'nothing of the lead counts as heard')
      now = 10.95
      assert.equal(playedMs(), 750)

      // Ran out at 11.2: given more time, and more again, up to 0.4 s.
      now = 11.4
      assert.equal(playedMs(), 1000)
      piece()
      assert.equal(starts.at(-1), 11.7)
      assert.equal(playedMs(), 1000, 'the gap is not heard')
      now = 12.4
      piece()
      assert.equal(starts.at(-1), 12.8)
      now = 13.5
      piece()
      assert.equal(starts.at(-1), 13.9)

      // Long after: something new begins.
      now = 20
      piece()
      assert.equal(starts.at(-1), 20.2)
      // So it does after it was silenced.
      now = 21
      audio.silence()
      piece()
      assert.equal(starts.at(-1), 21.2)
      assert.equal(playedMs(), 0)
      audio.close()
    } finally {
      Object.assign(globalThis, {
        AudioContext: before.AudioContext,
        AudioWorkletNode: before.Node,
      })
    }
  })
