// The echo gate of `bargeIn: 'auto'` on synthetic signals: the reading's echo alone, the person
// over it, in its pauses, louder echo, a delay that moves, noise that is nobody's voice. The same
// vectors and the same expectations as `agent-flutter`'s `test/voice_echo_gate_test.dart`.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { runInNewContext } from 'node:vm'
import {
  bandFrames,
  createBandMeter,
  createEchoGate,
  ECHO_GATE_BANDS_HZ,
  ECHO_GATE_FRAME_MS,
  VOICE_DETECTOR_WORKLET,
  type EchoGate,
  type EchoGateOptions,
  type EchoGateVerdict,
} from '../dist/voice-session.js'
import { echoOf, from, mix, noise, RATE, silence, speech } from './helpers/echo.ts'

const SEEDS = [1, 2, 3, 4, 5]

/** Every frame of a microphone that hears `mic` while `ref` plays from the first moment. */
const run = (
  ref: Float64Array | undefined,
  mic: Float64Array,
  options: EchoGateOptions = {},
  gate: EchoGate = createEchoGate(options),
) => {
  const refs = ref ? bandFrames(ref, RATE) : []
  const verdicts: EchoGateVerdict[] = []
  const lags: (number | undefined)[] = []
  bandFrames(mic, RATE).forEach((bands, i) => {
    verdicts.push(
      gate.push({
        ms: ECHO_GATE_FRAME_MS,
        at: (i + 1) * ECHO_GATE_FRAME_MS,
        mic: bands,
        ref: refs[i],
      }),
    )
    lags.push(gate.lagMs)
  })
  return { verdicts, lags, gate }
}

/** Seconds of `voice` before `seconds`. */
const voiceBefore = (verdicts: EchoGateVerdict[], seconds: number) =>
  (verdicts.slice(0, seconds * 50).filter((v) => v === 'voice').length * ECHO_GATE_FRAME_MS) / 1000

/** How long after `seconds` the first `voice` came (seconds; Infinity: none). */
const voiceAfter = (verdicts: EchoGateVerdict[], seconds: number) => {
  const at = verdicts.indexOf('voice', seconds * 50)
  return at < 0 ? Infinity : (at + 1 - seconds * 50) / 50
}

const reading = (seed: number, seconds = 14, pauses?: readonly (readonly [number, number])[]) =>
  speech(seconds, seed, -18, pauses)
const room = (seed: number, seconds = 14, db = -62) => noise(seconds, 1000 + seed, db)

describe('the echo gate', () => {
  test('echo alone, 40, 120 and 250 ms late, quieter, duller, in noise: never a voice', () => {
    for (const seed of SEEDS) {
      const ref = reading(seed)
      for (const delay of [40, 120, 250]) {
        for (const gain of [0, -12, -25]) {
          const mic = mix(
            echoOf(ref, () => delay, gain),
            room(seed),
          )
          const { verdicts } = run(ref, mic)
          const what = `seed ${seed}, ${delay} ms, ${gain} dB`
          assert.equal(voiceBefore(verdicts, 14), 0, what)
          assert.ok(verdicts.includes('echo'), what)
        }
      }
    }
  })

  test('it finds the delay', () => {
    for (const seed of SEEDS) {
      for (const delay of [40, 120, 250]) {
        const ref = reading(seed)
        const { gate } = run(
          ref,
          mix(
            echoOf(ref, () => delay, -10),
            room(seed),
          ),
        )
        assert.ok(Math.abs(gate.lagMs! - delay) <= 60, `${delay}: ${gate.lagMs}`)
      }
    }
  })

  test('the person over the echo is a voice in bounded time, the louder the sooner', () => {
    for (const seed of SEEDS) {
      const ref = reading(seed)
      const echo = mix(
        echoOf(ref, () => 120, -12),
        room(seed),
      )
      // The echo is at -30 dBFS: the person 12, 18 and 24 dB above it.
      for (const [db, within] of [
        [-18, 2.5],
        [-12, 1],
        [-6, 0.8],
      ] as const) {
        const person = from(5, 14, speech(5, 100 + seed, db))
        const { verdicts } = run(ref, mix(echo, person))
        assert.equal(voiceBefore(verdicts, 5), 0, `seed ${seed}, ${db}`)
        const after = voiceAfter(verdicts, 5)
        assert.ok(after <= within, `seed ${seed}, ${db}: ${after}`)
      }
    }
  })

  test('a voice in the reading’s own pause is a voice', () => {
    for (const seed of SEEDS) {
      const ref = reading(seed, 14, [[5, 7]])
      const echo = mix(
        echoOf(ref, () => 120, -12),
        room(seed),
      )
      for (const db of [-42, -32]) {
        const person = from(5.4, 14, speech(1.4, 200 + seed, db))
        const { verdicts } = run(ref, mix(echo, person))
        assert.equal(voiceBefore(verdicts, 5.4), 0, `seed ${seed}, ${db}`)
        const after = voiceAfter(verdicts, 5.4)
        assert.ok(after <= 0.8, `seed ${seed}, ${db}: ${after}`)
      }
    }
  })

  test('with no echo at all (headphones) a quiet voice is a voice', () => {
    for (const seed of SEEDS) {
      const ref = reading(seed)
      for (const db of [-36, -24]) {
        const person = from(5, 14, speech(4, 300 + seed, db))
        const { verdicts } = run(ref, mix(room(seed), person))
        assert.equal(voiceBefore(verdicts, 5), 0)
        const after = voiceAfter(verdicts, 5)
        assert.ok(after <= 1, `seed ${seed}, ${db}: ${after}`)
      }
    }
  })

  test('an echo louder than a quiet person is not taken for one', () => {
    for (const seed of SEEDS) {
      const ref = reading(seed)
      for (const delay of [40, 120, 250]) {
        // The loudspeaker is louder at the microphone than what is played, and than the person.
        const loud = mix(
          echoOf(ref, () => delay, 6),
          room(seed),
        )
        assert.equal(voiceBefore(run(ref, loud).verdicts, 14), 0, `seed ${seed}, ${delay}`)
        const quiet = from(5, 14, speech(4, 400 + seed, -34))
        assert.equal(voiceBefore(run(ref, mix(loud, quiet)).verdicts, 14), 0, `seed ${seed}`)
      }
    }
  })

  test('a delay that moves while the reading plays is followed', () => {
    for (const seed of SEEDS) {
      const ref = reading(seed, 20)
      for (const [before, after] of [
        [80, 320],
        [320, 80],
        [60, 500],
      ] as const) {
        const mic = mix(
          echoOf(ref, (t) => (t < 8 ? before : after), -10),
          room(seed, 20),
        )
        const { verdicts, lags } = run(ref, mic)
        const what = `seed ${seed}, ${before} -> ${after}`
        assert.equal(voiceBefore(verdicts, 20), 0, what)
        assert.ok(Math.abs(lags[7 * 50]! - before) <= 60, `${what}: ${lags[7 * 50]}`)
        assert.ok(Math.abs(lags.at(-1)! - after) <= 60, `${what}: ${lags.at(-1)}`)
      }
    }
  })

  test('the volume turned up while it reads: by 9 dB never a voice, by 18 dB only for a moment', () => {
    for (const seed of SEEDS) {
      const ref = reading(seed)
      for (const delay of [40, 120, 250]) {
        for (const [before, after, most] of [
          [-18, -9, 0],
          [-24, -6, 0.6],
        ] as const) {
          const low = echoOf(ref, () => delay, before)
          const high = echoOf(ref, () => delay, after)
          const echo = low.map((x, i) => (i < 6 * RATE ? x : high[i]!))
          const heard = voiceBefore(run(ref, mix(echo, room(seed))).verdicts, 14)
          assert.ok(heard <= most, `seed ${seed}, ${delay} ms, to ${after} dB: ${heard}`)
        }
      }
    }
  })

  test('an echo far louder than what is played, from the first word, is not a voice', () => {
    for (const seed of SEEDS) {
      const ref = speech(14, seed, -30)
      for (const delay of [40, 120, 250]) {
        const { verdicts } = run(
          ref,
          mix(
            echoOf(ref, () => delay, 18),
            room(seed),
          ),
        )
        assert.equal(voiceBefore(verdicts, 14), 0, `seed ${seed}, ${delay} ms`)
      }
    }
  })

  /** Bursts of noise as loud as speech: 140 ms each, and breaths of 700 ms. */
  const bursts = (seed: number, long: number, db: number) => {
    const out = silence(14)
    for (const at of [4, 5.5, 7, 8.5, 10]) {
      const burst = from(at, 14, noise(long, seed * 10 + Math.round(at * 10), db))
      for (let i = 0; i < out.length; i++) out[i]! += burst[i]!
    }
    return out
  }

  test('a short burst of noise, or a breath with no voice in it, is not a voice', () => {
    for (const seed of SEEDS) {
      const ref = reading(seed)
      const echo = mix(
        echoOf(ref, () => 120, -12),
        room(seed),
      )
      assert.equal(voiceBefore(run(ref, mix(echo, bursts(seed, 0.14, -20))).verdicts, 14), 0)
      assert.equal(
        voiceBefore(run(undefined, mix(room(seed), bursts(seed, 0.14, -20))).verdicts, 14),
        0,
      )
      // A breath: the microphone's detector says nothing voiced is in it.
      const gate = createEchoGate()
      const refs = bandFrames(ref, RATE)
      const verdicts = bandFrames(mix(echo, bursts(seed, 0.7, -20)), RATE).map((bands, i) =>
        gate.push({
          ms: ECHO_GATE_FRAME_MS,
          at: (i + 1) * ECHO_GATE_FRAME_MS,
          mic: bands,
          ref: refs[i],
          voiced: false,
        }),
      )
      assert.equal(voiceBefore(verdicts, 14), 0, `seed ${seed}`)
    }
  })

  test('silence is silence, and a room’s own noise is never a voice', () => {
    for (const seed of SEEDS) {
      const { verdicts } = run(undefined, room(seed, 10, -55))
      assert.equal(voiceBefore(verdicts, 10), 0)
      assert.equal(new Set(verdicts.slice(100)).has('voice'), false)
    }
    assert.deepEqual([...new Set(run(undefined, silence(2)).verdicts)], ['silence'])
  })

  test('its thresholds are options, and a break in the microphone starts it afresh', () => {
    const ref = reading(1)
    const echo = mix(
      echoOf(ref, () => 120, -12),
      room(1),
    )
    const mic = mix(echo, from(5, 14, speech(5, 101, -18)))
    assert.ok(voiceAfter(run(ref, mic).verdicts, 5) <= 1)
    assert.equal(voiceAfter(run(ref, mic, { marginDb: 60, minDb: 0 }).verdicts, 5), Infinity)
    assert.equal(voiceAfter(run(ref, mic, { sustainMs: 60_000 }).verdicts, 5), Infinity)

    const gate = createEchoGate()
    const frame = { ms: ECHO_GATE_FRAME_MS, mic: [0.01, 0.01, 0.01, 0.01], ref: undefined }
    const push = (at: number) => gate.push({ ...frame, at })
    const first = Array.from({ length: 30 }, (_, i) => push((i + 1) * 20))
    assert.equal(first.at(-1), 'voice')
    assert.equal(push(10_000), 'echo', 'after a break the run is counted again')
  })

  test('the detector’s worklet measures the same bands as createBandMeter', () => {
    const posted: { bands: number[] }[] = []
    let Processor!: new () => { process(inputs: Float32Array[][]): boolean }
    runInNewContext(VOICE_DETECTOR_WORKLET, {
      sampleRate: 48_000,
      currentTime: 0,
      AudioWorkletProcessor: class {
        port = { postMessage: (message: never) => posted.push(message) }
      },
      registerProcessor: (_: string, processor: never) => (Processor = processor),
    })
    const node = new Processor()
    const meter = createBandMeter(48_000)
    const own: number[][] = []
    const samples = Float32Array.from(
      { length: 128 * 150 },
      (_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / 48_000) + 0.1 * Math.sin(i),
    )
    for (let at = 0; at < samples.length; at += 128) {
      node.process([[samples.subarray(at, at + 128)]])
    }
    for (let i = 0; i < samples.length; i++) {
      meter.add(samples[i]!)
      if ((i + 1) % 960 === 0) own.push(meter.take())
    }
    assert.equal(posted.length, own.length)
    assert.equal(posted[0]!.bands.length, ECHO_GATE_BANDS_HZ.length)
    posted.forEach(({ bands }, i) =>
      bands.forEach((power, b) => assert.ok(Math.abs(power - own[i]![b]!) < 1e-9, `${i} ${b}`)),
    )
  })
})
