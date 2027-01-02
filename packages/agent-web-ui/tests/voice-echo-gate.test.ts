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
  ECHO_GATE_MAX_LAG_MS,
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

  /** A gate fed frame by frame; `at` jumps by `gapMs` before each frame of `gaps`. */
  const fed = (
    gate: EchoGate,
    ref: Float64Array,
    mic: Float64Array,
    more: {
      gaps?: readonly number[]
      gapMs?: number
      t0?: number
      each?: (i: number) => void
    } = {},
  ) => {
    const refs = bandFrames(ref, RATE)
    let t = more.t0 ?? 0
    return bandFrames(mic, RATE).map((bands, i) => {
      if (more.gaps?.includes(i)) t += more.gapMs!
      t += ECHO_GATE_FRAME_MS
      const verdict = gate.push({ ms: ECHO_GATE_FRAME_MS, at: t, mic: bands, ref: refs[i] })
      more.each?.(i)
      return verdict
    })
  }

  test('an echo later than it takes is never a voice, and is taken for no proof', () => {
    for (const seed of [1, 2, 3, 4]) {
      // The room is quiet for a second and a half, then the reading sounds.
      const ref = from(1.5, 16, speech(14, seed, -18))
      for (const delay of [650, 750, 900, 1500]) {
        const gate = createEchoGate()
        const mic = mix(
          echoOf(ref, () => delay, -12),
          room(seed, 16),
        )
        const what = `seed ${seed}, ${delay} ms`
        assert.equal(voiceBefore(fed(gate, ref, mic), 16), 0, what)
        // 650 ms is within the margin around the longest delay taken: found and learned.
        assert.equal(gate.sure, delay <= 660, what)
      }
    }
  })

  test('that there is no echo is taken only after the longest delay of quiet', () => {
    for (const seed of SEEDS) {
      const ref = reading(seed)
      // Somebody in headphones speaks a second and a half into the reading, and again at 8 s.
      const person = mix(
        from(1.5, 14, speech(1, 300 + seed, -24)),
        from(8, 14, speech(3, seed, -24)),
      )
      const gate = createEchoGate()
      const sure: boolean[] = []
      const verdicts = fed(gate, ref, mix(room(seed), person), { each: () => sure.push(gate.sure) })
      assert.equal(voiceBefore(verdicts, 7), 0, `seed ${seed}: before it is proven`)
      assert.ok(voiceAfter(verdicts, 8) <= 1.5, `seed ${seed}: ${voiceAfter(verdicts, 8)}`)
      assert.equal(sure.indexOf(true) >= 3 * 50 - 1, true, `seed ${seed}: ${sure.indexOf(true)}`)
    }
  })

  test('how long an echo may still come after the reading: long, until it is known', () => {
    const ref = reading(1)
    const gate = createEchoGate()
    assert.ok(gate.tailMs >= 2500, `nothing known: ${gate.tailMs}`)
    const back = echoOf(ref, () => 120, -10)
    fed(gate, ref, mix(back, room(1)))
    assert.ok(gate.tailMs >= 320 && gate.tailMs < 600, `the delay known: ${gate.tailMs}`)

    const ears = createEchoGate()
    fed(ears, reading(2, 8), room(2, 8))
    assert.equal(ears.sure, true)
    assert.equal(ears.tailMs, 0, 'nothing comes back: nothing to wait for')
    ears.newReading()
    assert.ok(ears.tailMs >= 2500, `another reading: ${ears.tailMs}`)
  })

  test('a longest delay set below the lag looked for does not shorten the wait', () => {
    const short = createEchoGate({ longestDelayMs: 100 })
    assert.ok(short.tailMs >= ECHO_GATE_MAX_LAG_MS, `the lag looked for: ${short.tailMs}`)
    const long = createEchoGate({ longestDelayMs: 4000 })
    assert.ok(long.tailMs >= 4000, `a longer one is kept: ${long.tailMs}`)
  })

  test('the proof is of one reading: headphones, then the loudspeaker, and never a voice', () => {
    for (const gain of [-12, -20]) {
      for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
        const gate = createEchoGate()
        fed(gate, speech(8, seed, -18), noise(8, 40 + seed, -62))
        assert.equal(gate.sure, true)
        gate.newReading()
        assert.equal(gate.sure, false)
        const ref = speech(14, seed + 30, -18)
        const mic = mix(
          echoOf(ref, () => 120, gain),
          noise(14, 70 + seed, -62),
        )
        const verdicts = fed(gate, ref, mic, { t0: 8000 })
        assert.equal(voiceBefore(verdicts, 14), 0, `seed ${seed}, ${gain} dB`)
      }
    }
  })

  test('an echo that comes after none, later than it takes, ends the proof', () => {
    // Headphones, then a loudspeaker 900 ms late in the middle of the reading: a moment of it
    // sounds like a voice, and no more once it is seen to follow the reading.
    for (const seed of SEEDS) {
      const ref = reading(seed)
      const back = echoOf(ref, () => 900, -10)
      back.fill(0, 0, 6 * RATE)
      const gate = createEchoGate()
      const verdicts = fed(gate, ref, mix(back, room(seed)))
      assert.equal(voiceAfter(verdicts, 8), Infinity, `seed ${seed}`)
      assert.equal(gate.sure, false, `seed ${seed}`)
    }
  })

  test('that nothing comes back takes half a second of loud reading older than any delay', () => {
    // The reading is loud for `loud` seconds and silent from then on; the room is quiet.
    const sure = (loud: number) => {
      const ref = silence(10)
      ref.set(noise(loud, 7, -18), 0)
      const gate = createEchoGate()
      fed(gate, ref, room(1, 10))
      return gate.sure
    }
    assert.equal(sure(0.4), false)
    assert.equal(sure(0.6), true)
  })

  test('a delay learned before nothing came back is forgotten with the proof', () => {
    // A loudspeaker for the first four seconds, then headphones.
    for (const seed of SEEDS) {
      const ref = reading(seed)
      const back = echoOf(ref, () => 120, -10)
      back.fill(0, 4 * RATE)
      const gate = createEchoGate()
      const lags: (number | undefined)[] = []
      const person = from(11, 14, speech(3, 100 + seed, -24))
      const verdicts = fed(gate, ref, mix(back, room(seed), person), {
        each: () => lags.push(gate.lagMs),
      })
      assert.equal(lags[4 * 50 - 2], 120, `seed ${seed}: found`)
      assert.equal(lags[10 * 50], undefined, `seed ${seed}: forgotten`)
      assert.ok(voiceAfter(verdicts, 11) <= 1.5, `seed ${seed}: ${voiceAfter(verdicts, 11)}`)
    }
  })

  /**
   * A reading that shows the delay (120 ms unless said), quiet, and another one whose echo is
   * `late` ms behind, over which the person, much louder, speaks from `onset` ms on. The delay the
   * gate takes, frame by frame of that second reading.
   */
  const interrupted = (onset: number, delay = 120, late = delay) => {
    const ref = bandFrames(speech(12, 7, -18), RATE)
    const person = bandFrames(speech(12, 31, -12), RATE).filter(
      (bands) => bands.reduce((sum, v) => sum + v, 0) > 1e-3,
    )
    const gate = createEchoGate()
    let at = 0
    const push = (echo?: number[], own?: number[], played?: number[]) => {
      const mic = [0, 1, 2, 3].map((b) => 1e-7 + (echo ? 0.1 * echo[b]! : 0) + (own?.[b] ?? 0))
      gate.push({ ms: ECHO_GATE_FRAME_MS, at: (at += ECHO_GATE_FRAME_MS), mic, ref: played })
    }
    const back = (ms: number) => ms / ECHO_GATE_FRAME_MS
    for (let i = 0; i < 250; i++) push(ref[i - back(delay)], undefined, ref[i])
    for (let i = 250; i < 450; i++) push(i - back(delay) < 250 ? ref[i - back(delay)] : undefined)
    assert.equal(gate.lagMs, delay, 'the first reading shows it')
    gate.newReading()
    const first = back(onset)
    const lags: (number | undefined)[] = []
    for (let i = 0; i < first + 200; i++) {
      const own = i >= first ? person[(first * 7 + i - first) % person.length] : undefined
      push(ref[i - back(late)], own, ref[i])
      lags.push(gate.lagMs)
    }
    return { lags, first }
  }

  test('where a voice begins, the delay is not forgotten for it', () => {
    // Moments at which the reading's own beginning looks like the voice, seconds late.
    for (const [onset, delay] of [
      [1060, 120],
      [2100, 300],
    ] as const) {
      const { lags, first } = interrupted(onset, delay)
      assert.deepEqual(
        [...new Set(lags.slice(first, first + 100))],
        [delay],
        `${onset} ms, ${delay} ms late`,
      )
    }
  })

  test('digital silence is no quiet microphone: it proves nothing of the echo', () => {
    for (const seed of SEEDS) {
      const gate = createEchoGate()
      fed(gate, reading(seed, 8), silence(8))
      assert.equal(gate.sure, false, `seed ${seed}`)
      assert.ok(gate.tailMs >= 2500, `seed ${seed}: ${gate.tailMs}`)
    }
  })

  test('digital silence sets no floor: the room after it is still quiet', () => {
    // A microphone that gave nothing for the first two seconds of a reading: headphones are found
    // all the same.
    for (const seed of SEEDS) {
      const mic = room(seed, 8)
      mic.fill(0, 0, 2 * RATE)
      const gate = createEchoGate()
      fed(gate, reading(seed, 8), mic)
      assert.equal(gate.sure, true, `seed ${seed}`)
    }
  })

  test('a delay learned is not lost to a stretch of digital silence', () => {
    for (const seed of SEEDS) {
      const ref = reading(seed)
      const mic = mix(
        echoOf(ref, () => 120, -12),
        room(seed),
      )
      mic.fill(0, 6 * RATE, 9 * RATE)
      const gate = createEchoGate()
      const verdicts = fed(gate, ref, mic)
      assert.equal(voiceBefore(verdicts, 14), 0, `seed ${seed}`)
      assert.equal(gate.lagMs, 120, `seed ${seed}`)
      assert.equal(gate.sure, true, `seed ${seed}`)
    }
  })

  test('what comes up from silence after a break is not taken for the room', () => {
    // A microphone just opened again: 100 ms far below the room, then the room itself, all while
    // the reading plays. Headphones are still found, and a person heard.
    for (const seed of SEEDS) {
      const ref = reading(seed)
      const mic = mix(room(seed), from(8, 14, speech(3, 300 + seed, -24)))
      const up = noise(0.1, 7, -90)
      mic.set(up, 0)
      const gate = createEchoGate()
      const verdicts = fed(gate, ref, mic)
      assert.equal(gate.sure, true, `seed ${seed}`)
      assert.ok(voiceAfter(verdicts, 8) <= 1.5, `seed ${seed}: ${voiceAfter(verdicts, 8)}`)
    }
  })

  test('sound only a little like the reading shows nothing of the delay', () => {
    // Headphones after a loudspeaker, and somebody else talking in the room while it reads.
    const ref = reading(2)
    const gate = createEchoGate()
    fed(
      gate,
      ref,
      mix(
        echoOf(ref, () => 120, -10),
        room(2),
      ),
    )
    gate.newReading()
    fed(gate, reading(5), mix(speech(14, 102, -50), room(3)), { t0: 30_000 })
    assert.equal(gate.lagMs, 120)
    assert.ok(gate.tailMs >= 2500, `${gate.tailMs}`)
  })

  test('a proof from before a pause of the reference does not shorten the wait after it', () => {
    for (const seed of SEEDS) {
      // Nothing comes back of eight seconds; a pause; a few last words, by then to who knows where.
      const gate = createEchoGate()
      let at = 0
      const read = (ref: Float64Array) => {
        fed(gate, ref, room(seed, ref.length / RATE), { t0: at })
        at += (ref.length / RATE) * 1000
      }
      read(reading(seed, 8))
      assert.equal(gate.tailMs, 0, `seed ${seed}: nothing comes back`)
      read(silence(0.1))
      read(speech(0.6, seed + 40, -18))
      assert.equal(gate.tailMs, 0, `seed ${seed}: a breath between two words is no pause`)
      read(silence(1.3))
      assert.equal(gate.tailMs, 0, `seed ${seed}: nothing was read since`)
      read(speech(0.6, seed + 50, -18))
      assert.ok(gate.tailMs >= 2500, `seed ${seed}, after the pause: ${gate.tailMs}`)
      assert.equal(gate.sure, true, 'and a voice over it is still told as before')
      read(speech(6, seed + 60, -18))
      assert.equal(gate.tailMs, 0, `seed ${seed}: shown again by what was read since`)
    }
  })

  test('a delay seen before a pause of the reference does not shorten the wait after it', () => {
    for (const seed of SEEDS) {
      // A loudspeaker 150 ms late; a pause; a few last words, by then to who knows where.
      const gate = createEchoGate()
      let at = 0
      const read = (ref: Float64Array, echo = true) => {
        const back = echo ? echoOf(ref, () => 150, -10) : silence(ref.length / RATE)
        fed(gate, ref, mix(back, room(seed, ref.length / RATE)), { t0: at })
        at += (ref.length / RATE) * 1000
      }
      read(reading(seed, 8))
      assert.ok(gate.tailMs < 600, `seed ${seed}, shown: ${gate.tailMs}`)
      read(silence(1.3))
      assert.ok(gate.tailMs < 600, `seed ${seed}: nothing was read since`)
      // (Nothing of these is back yet.)
      read(speech(0.3, seed + 50, -18), false)
      assert.ok(gate.tailMs >= 2500, `seed ${seed}, after the pause: ${gate.tailMs}`)
      assert.ok(gate.echoedMs >= 2500, `seed ${seed}, after the pause: ${gate.echoedMs}`)
      read(speech(4, seed + 60, -18))
      assert.ok(gate.tailMs < 600, `seed ${seed}: shown again by what was read since`)
      assert.ok(gate.echoedMs < 600, `seed ${seed}: ${gate.echoedMs}`)
    }
  })

  test('with nothing seen of the echo in this reading, it may still come as late as any does', () => {
    const gate = createEchoGate()
    assert.ok(gate.echoedMs >= 2500, `nothing known: ${gate.echoedMs}`)
    // A reading too short to show anything.
    const short = reading(1, 0.8)
    fed(gate, short, room(1, 0.8))
    assert.ok(gate.echoedMs >= 2500, `a short reading: ${gate.echoedMs}`)
    // Shown that nothing comes back: nothing is on its way but what a room adds.
    gate.newReading()
    fed(gate, reading(2, 8), room(2, 8), { t0: 10_000 })
    assert.ok(gate.echoedMs <= 300, `nothing comes back: ${gate.echoedMs}`)
  })

  test('what cannot be told of the reference ends what was known: the wait is long again', () => {
    const gate = createEchoGate()
    fed(gate, reading(1, 8), room(1, 8))
    assert.equal(gate.tailMs, 0, 'nothing comes back')
    const [bands] = bandFrames(room(1, 1), RATE)
    gate.push({ ms: ECHO_GATE_FRAME_MS, at: 8000 + ECHO_GATE_FRAME_MS, mic: bands!, unknown: true })
    assert.equal(gate.sure, false)
    assert.ok(gate.tailMs >= 2500, `${gate.tailMs}`)
  })

  test('after what cannot be told, what comes back of it is no voice', () => {
    for (const seed of SEEDS) {
      const ref = reading(seed, 14)
      const gate = createEchoGate()
      const echo = mix(
        echoOf(ref, () => 300, -10),
        room(seed),
      )
      fed(gate, ref.subarray(0, 8 * RATE), echo.subarray(0, 8 * RATE))
      // A player that stops telling where it is for a second, and then falls silent: what it had
      // played meanwhile still comes back.
      const back = bandFrames(
        mix(
          echoOf(speech(2, seed + 70, -18), () => 0, -10),
          room(seed, 2),
        ),
        RATE,
      )
      let at = 8000
      let louder = 0
      back.forEach((mic, i) => {
        at += ECHO_GATE_FRAME_MS
        const unknown = i < 50
        gate.push({ ms: ECHO_GATE_FRAME_MS, at, mic, ...(unknown ? { unknown } : {}) })
        if (!unknown && i < 65 && gate.louder) louder++
      })
      assert.equal(louder, 0, `seed ${seed}`)
    }
  })

  test('the delay shortens the wait only once this reading has shown it', () => {
    const ref = reading(1)
    const back = mix(
      echoOf(ref, () => 120, -10),
      room(1),
    )
    const gate = createEchoGate()
    fed(gate, ref, back)
    assert.ok(gate.tailMs < 600, `shown: ${gate.tailMs}`)
    assert.ok(gate.echoedMs >= 320 && gate.echoedMs < 600, `${gate.echoedMs}`)
    gate.newReading()
    assert.equal(gate.lagMs, 120, 'kept')
    assert.ok(gate.tailMs >= 2500, `not shown in this one: ${gate.tailMs}`)
    assert.ok(gate.echoedMs >= 2500, `not shown in this one: ${gate.echoedMs}`)
    // Half a second of it is too little to show anything by.
    const short = reading(1, 0.5)
    fed(
      gate,
      short,
      mix(
        echoOf(short, () => 120, -10),
        room(1, 0.5),
      ),
      { t0: 20_000 },
    )
    assert.ok(gate.tailMs >= 2500, `too short: ${gate.tailMs}`)
    // Three seconds show it.
    gate.newReading()
    fed(gate, ref.slice(0, 3 * RATE), back.slice(0, 3 * RATE), { t0: 30_000 })
    assert.ok(gate.tailMs < 600, `shown again: ${gate.tailMs}`)
  })

  test('an echo at another delay shows nothing of the one learned', () => {
    const ref = reading(2)
    const gate = createEchoGate()
    fed(
      gate,
      ref,
      mix(
        echoOf(ref, () => 120, -10),
        room(2),
      ),
    )
    gate.newReading()
    // Another loudspeaker, far later than it takes: nothing of it shows the delay learned.
    const next = ref.slice(0, 3 * RATE)
    fed(
      gate,
      next,
      mix(
        echoOf(next, () => 1500, -10),
        room(2, 3),
      ),
      { t0: 20_000 },
    )
    assert.ok(gate.tailMs >= 2500, `${gate.tailMs}`)
  })

  test('another way for the sound lets go of what was learned', () => {
    const ref = reading(3)
    const gate = createEchoGate()
    fed(
      gate,
      ref,
      mix(
        echoOf(ref, () => 500, -10),
        room(3),
      ),
    )
    assert.ok(gate.sure)
    assert.ok(gate.echoedMs >= 700, `${gate.echoedMs}`)
    gate.newRoute()
    assert.equal(gate.sure, false)
    assert.equal(gate.lagMs, undefined)
    assert.ok(gate.tailMs >= 2500)
    assert.ok(gate.echoedMs >= 2500, `${gate.echoedMs}`)
  })

  test('another way for the sound lets go of the room, and of what was heard', () => {
    const ref = reading(4)
    const gate = createEchoGate()
    // Headphones in a quiet room.
    fed(gate, ref, room(4))
    assert.ok(gate.sure)
    gate.newRoute()
    // Nothing heard before it says anything of the way the sound goes now.
    const t = 14_000 + ECHO_GATE_FRAME_MS
    gate.push({
      ms: ECHO_GATE_FRAME_MS,
      at: t,
      mic: bandFrames(room(4, 1), RATE)[0]!,
      ref: bandFrames(ref, RATE)[200],
    })
    assert.equal(gate.sure, false)
    // A microphone that hears its room far louder: still headphones, and found so.
    fed(gate, ref, room(4, 14, -45), { t0: t })
    assert.equal(gate.sure, true)
  })

  test('a loudspeaker that becomes later than it takes is forgotten', () => {
    // (Nobody speaks: the onset is beyond what is heard.)
    const { lags } = interrupted(8000, 120, 900)
    assert.ok(lags.slice(0, 200).includes(undefined), 'forgotten within four seconds')
  })

  test('a probe says when it is over, and another one starts with nothing told', () => {
    const ref = reading(1)
    const person = from(5, 14, speech(3, 101, -12))
    const { gate, probed } = turnedDown(
      ref,
      (played) => echoOf(played, () => 120, -12),
      mix(room(1), person),
    )
    assert.equal(probed, 'person')
    assert.equal(gate.probing, false)
    assert.equal(gate.probed, 'person')
    gate.probe(150)
    assert.equal(gate.probed, undefined, 'nothing is left of the one before')
    assert.equal(gate.probing, true)

    // With nothing heard before it there is nothing to compare with: it gives up.
    const empty = createEchoGate()
    empty.probe(150)
    const quiet = silence(3)
    fed(empty, quiet, quiet)
    assert.equal(empty.probing, false)
    assert.equal(empty.probed, undefined)
  })

  test('frames that are missing are no voice: the reference is to be known again', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      for (const delay of [120, 300, 450]) {
        const ref = reading(seed)
        const mic = mix(
          echoOf(ref, () => delay, -12),
          room(seed),
        )
        const verdicts = fed(createEchoGate(), ref, mic, { gaps: [300, 500], gapMs: 150 })
        assert.equal(voiceBefore(verdicts, 14), 0, `seed ${seed}, ${delay} ms`)
      }
    }
  })

  test('what cannot be told of the reference is no voice, and no proof is made of it', () => {
    const gate = createEchoGate()
    const mic = bandFrames(mix(room(1, 8), from(5, 8, speech(2, 101, -18))), RATE)
    const verdicts = mic.map((bands, i) =>
      gate.push({
        ms: ECHO_GATE_FRAME_MS,
        at: (i + 1) * ECHO_GATE_FRAME_MS,
        mic: bands,
        unknown: true,
      }),
    )
    assert.deepEqual([...new Set(verdicts)], ['silence'])
    assert.equal(gate.sure, false)
  })

  test('a silent stretch of the reference is no number, and a person at a reading’s start is heard', () => {
    // A first reading gives the delay; two seconds of nothing; the person speaks as the next one
    // starts. (Where the reference is silent at some delay, the likeness is 0, not 0 / 0.)
    for (const [delay, at] of [
      [500, 0.1],
      [300, 0],
    ] as const) {
      const ref = silence(16)
      ref.set(speech(8, 3, -18), 0)
      ref.set(speech(6, 23, -18), 10 * RATE)
      const person = from(10 + at, 16, speech(2, 303, -14))
      const mic = mix(
        echoOf(ref, () => delay, -12),
        noise(16, 43, -62),
        person,
      )
      const verdicts = fed(createEchoGate(), ref, mic)
      const after = voiceAfter(verdicts, 10 + at)
      assert.ok(after <= 0.5, `${delay} ms, ${at}: ${after}`)
    }
  })

  /**
   * The gate as the engine drives it: from the first `voice` the reference is turned down to a
   * quarter, over 150 ms, and the gate is asked whether the microphone followed. `back`: what the
   * loudspeaker gives back of what is played.
   */
  const turnedDown = (
    ref: Float64Array,
    back: (played: Float64Array) => Float64Array,
    rest: Float64Array,
  ) => {
    const first = fed(createEchoGate(), ref, mix(back(ref), rest)).indexOf('voice')
    assert.ok(first >= 0, 'nothing was taken for a voice')
    const from = (first + 1) * ECHO_GATE_FRAME_MS * (RATE / 1000)
    const volume = (i: number) =>
      i < from ? 1 : Math.max(0.25, 1 - (0.75 * (i - from)) / (RATE * 0.15))
    const played = ref.map((x, i) => x * volume(i))
    const gate = createEchoGate()
    let probed: string | undefined
    const verdicts = fed(gate, played, mix(back(played), rest), {
      each: (i) => {
        if (i === first) gate.probe(150)
        else if (i > first) probed ??= gate.probed
      },
    })
    return { gate, probed, verdicts, first }
  }

  test('turned down, the echo follows and the person does not', () => {
    for (const seed of SEEDS) {
      const ref = reading(seed)
      // The person over the echo.
      const person = from(5, 14, speech(3, 100 + seed, -12))
      const over = turnedDown(
        ref,
        (played) => echoOf(played, () => 120, -12),
        mix(room(seed), person),
      )
      assert.equal(over.probed, 'person', `seed ${seed}`)
    }
  })

  test('turned down, an echo taken for a voice is told for an echo', () => {
    const told: (string | undefined)[] = []
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const ref = speech(14, seed, -18)
      const back = (played: Float64Array) => {
        const echo = echoOf(played, () => 120, -12)
        echo.fill(0, 0, 4 * RATE)
        return echo
      }
      const first = fed(createEchoGate(), ref, mix(back(ref), noise(14, 40 + seed, -62)))
      if (!first.includes('voice')) continue
      const { probed, verdicts, first: at } = turnedDown(ref, back, noise(14, 40 + seed, -62))
      told.push(probed)
      // Once told, it is not a voice again.
      if (probed === 'echo')
        assert.equal(verdicts.slice(at + 60).includes('voice'), false, `seed ${seed}`)
    }
    assert.ok(told.filter((v) => v === 'echo').length >= 3, told.join())
    assert.equal(told.includes('person'), false, told.join())
  })

  /** A loudspeaker taken into use four seconds in: its echo is what is first taken for a voice. */
  const appearing = (played: Float64Array) => {
    const echo = echoOf(played, () => 120, -12)
    echo.fill(0, 0, 4 * RATE)
    return echo
  }

  test('a volume said to be turned down that stays as it was confirms no person', () => {
    let asked = 0
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const ref = speech(14, seed, -18)
      const rest = noise(14, 40 + seed, -62)
      const echo = appearing(ref)
      if (!fed(createEchoGate(), ref, mix(echo, rest)).includes('voice')) continue
      asked++
      // Whatever is played, the loudspeaker gives back the reading as loud as before.
      const { probed } = turnedDown(ref, () => echo, rest)
      assert.notEqual(probed, 'person', `seed ${seed}`)
    }
    assert.ok(asked >= 3, `${asked}`)
  })

  test('a reading grown louder as it is turned down: what sounds in it is not the person', () => {
    // The microphone stays as loud for the echo alone, so its level says nothing of a person.
    let asked = 0
    for (let seed = 1; seed <= 16; seed++) {
      const quiet = speech(14, seed, -18)
      const rest = noise(14, 40 + seed, -62)
      const first = fed(createEchoGate(), quiet, mix(appearing(quiet), rest)).indexOf('voice')
      if (first < 0) continue
      asked++
      const at = (first + 1) * ECHO_GATE_FRAME_MS
      const louder = ((at + 100) * RATE) / 1000
      const ref = quiet.map((x, i) => (i < louder ? x : x * 4))
      const burst = from((at + 250) / 1000, 14, speech(0.5, 100 + seed, -20))
      const { probed } = turnedDown(ref, appearing, mix(rest, burst))
      assert.notEqual(probed, 'person', `seed ${seed}`)
    }
    assert.ok(asked >= 6, `${asked}`)
  })

  test('turned down, a person who stops, or a reading that ends, is not taken for the echo', () => {
    // A short word over a loudspeaker or headphones: after it there is the quiet room, or the
    // echo turned down, and neither is the word having followed the reading down.
    let asked = 0
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      for (const [gain, long, until] of [-12, undefined].flatMap((gain) =>
        [0.45, 0.5, 0.55, 0.6, 0.65, 0.7].flatMap((long) => [
          [gain, long, 14] as const,
          [gain, long, 5.35] as const,
        ]),
      )) {
        const ref = silence(14)
        ref.set(reading(seed).subarray(0, until * RATE), 0)
        const word = from(5, 14, speech(long, 100 + seed, -12))
        const back = (played: Float64Array) =>
          gain === undefined ? silence(14) : echoOf(played, () => 120, gain)
        const rest = mix(room(seed), word)
        // (Where the word is too short to be a voice at all, nothing is asked.)
        if (!fed(createEchoGate(), ref, mix(back(ref), rest)).includes('voice')) continue
        asked++
        const { probed } = turnedDown(ref, back, rest)
        assert.notEqual(probed, 'echo', `seed ${seed}, ${gain}, ${long}, ${until}`)
      }
    }
    assert.ok(asked >= 12, `${asked}`)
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
