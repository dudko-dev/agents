/**
 * Synthetic signals for the echo gate, the same ones as in `agent-flutter`'s
 * `test/helpers/voice_echo.dart`: a seeded generator, so that every run hears the same.
 */

export const RATE = 8000

/** mulberry32: 0 to 1, the same numbers for the same seed. */
export const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = seed
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const amplitude = (db: number) => 10 ** (db / 20)

export const silence = (seconds: number) => new Float64Array(Math.round(seconds * RATE))

/**
 * Something like speech at `db` dBFS: syllables of a voiced tone (a few of noise), each with two
 * formants of its own, and a pause now and then. `pauses`: stretches in seconds left silent.
 */
export const speech = (
  seconds: number,
  seed: number,
  db: number,
  pauses: readonly (readonly [number, number])[] = [],
) => {
  const rnd = random(seed)
  const out = silence(seconds)
  let at = 0
  let since = 0
  while (at < out.length) {
    const long = Math.round((0.09 + rnd() * 0.16) * RATE)
    const pitch = 100 + rnd() * 120
    const first = 350 + rnd() * 500
    const second = 1000 + rnd() * 1500
    const noisy = rnd() < 0.2
    const loud = amplitude(db + (rnd() - 0.5) * 8)
    const wave = new Float64Array(long)
    if (noisy) {
      let last = 0
      for (let i = 0; i < long; i++) {
        const white = rnd() * 2 - 1
        wave[i] = white - last
        last = white
      }
    } else {
      for (let f = pitch; f < 3600; f += pitch) {
        const gain =
          Math.exp(-(((f - first) / 180) ** 2)) +
          0.5 * Math.exp(-(((f - second) / 300) ** 2)) +
          0.03
        const phase = rnd() * 6.283
        const step = (2 * Math.PI * f) / RATE
        for (let i = 0; i < long; i++) wave[i]! += gain * Math.sin(step * i + phase)
      }
    }
    let squares = 0
    for (const v of wave) squares += v * v
    const scale = loud / Math.sqrt(squares / long || 1)
    for (let i = 0; i < long && at + i < out.length; i++)
      out[at + i] = wave[i]! * scale * Math.sin((Math.PI * (i + 0.5)) / long) * 1.3
    at += long + Math.round(rnd() * 0.06 * RATE)
    since += long
    if (since > (0.8 + rnd()) * RATE) {
      at += Math.round((0.2 + rnd() * 0.35) * RATE)
      since = 0
    }
  }
  for (const [from, to] of pauses) out.fill(0, Math.round(from * RATE), Math.round(to * RATE))
  return out
}

/** White noise at `db` dBFS. */
export const noise = (seconds: number, seed: number, db: number) => {
  const rnd = random(seed)
  const most = amplitude(db) * Math.sqrt(3)
  return Float64Array.from({ length: Math.round(seconds * RATE) }, () => (rnd() * 2 - 1) * most)
}

/** The loudspeaker and the room: later, quieter, duller (a low-pass), with one reflection. */
export const echoOf = (ref: Float64Array, delayMs: (seconds: number) => number, gainDb: number) => {
  const out = new Float64Array(ref.length)
  const gain = amplitude(gainDb)
  const k = 1 - Math.exp((-2 * Math.PI * 2000) / RATE)
  let low = 0
  for (let i = 0; i < out.length; i++) {
    const delay = Math.round((delayMs(i / RATE) * RATE) / 1000)
    low += k * ((ref[i - delay] ?? 0) + 0.3 * (ref[i - delay - 240] ?? 0) - low)
    out[i] = gain * low
  }
  return out
}

export const mix = (...parts: Float64Array[]) => {
  const out = new Float64Array(Math.max(...parts.map((p) => p.length)))
  for (const part of parts) for (let i = 0; i < part.length; i++) out[i]! += part[i]!
  return out
}

/** `part` begun `seconds` into a silence of `total` seconds. */
export const from = (seconds: number, total: number, part: Float64Array) => {
  const out = silence(total)
  const at = Math.round(seconds * RATE)
  for (let i = 0; i < part.length && at + i < out.length; i++) out[at + i] = part[i]!
  return out
}
