import type { Ort, OrtSession } from './nemo.ts'
import type { G2P, Sayer } from './tts.ts'

/**
 * Kitten TTS 2 Mini (KittenML, Apache-2.0), ENGLISH, on onnxruntime-web itself - the app's own
 * adapter, written from its card and the reference package's description of its recipe (`kittenml`,
 * Apache-2.0: `input_ids [1, T], style [1, 256], speed [1] → waveform, durations`; tokens `[0] +
 * phonemes + [10] + [0]`; a voice is a pack of style rows, one per input length; the end token's
 * frames cut, 5 ms fades). Its English phonemes are misaki's - the lexicon it was trained on - from
 * misaki-js (Apache-2.0, no eSpeak NG: the same chunk as Kokoro's); its other languages need eSpeak
 * (GPL) and are not offered. Pure but for the session and the G2P handed in
 * (`tests/device-kitten.test.ts`).
 */
export const KITTEN = {
  rate: 24_000,
  /** A style row: 256 numbers; a row per token count, up to 510. */
  style: 256,
  rows: 510,
  /** The end-of-text token, then the pad (0) on both sides. */
  end: 10,
  /** The reference cuts a piece's phonemes at 350 (its training's p90). */
  maxPhonemes: 350,
  /** 5 ms fades at 24 kHz. */
  fade: 120,
} as const

/** The model's voices (its `voices_en.npz` names, the card's names lower case). */
export const KITTEN_VOICES = [
  'eleanor',
  'martha',
  'serena',
  'iris',
  'grace',
  'edith',
  'diana',
  'otis',
  'vincent',
  'max',
  'danny',
] as const

/**
 * The voice packs of an `.npz` (an uncompressed ZIP of `.npy` arrays, as `numpy.savez` writes it):
 * each `<name>.npy` of little-endian float32 `(510, 256)`. Anything else refused.
 */
export const readVoicePacks = (bytes: Uint8Array): Map<string, Float32Array> => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const out = new Map<string, Float32Array>()
  let at = 0
  while (at + 30 <= bytes.length && view.getUint32(at, true) === 0x04034b50) {
    const method = view.getUint16(at + 8, true)
    const size = view.getUint32(at + 18, true)
    const nameLength = view.getUint16(at + 26, true)
    const extra = view.getUint16(at + 28, true)
    const name = new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + nameLength))
    const start = at + 30 + nameLength + extra
    if (method !== 0 || start + size > bytes.length) throw new Error('not its voices')
    const npy = bytes.subarray(start, start + size)
    const m = /^(\w+)\.npy$/.exec(name)
    if (!m) throw new Error('not its voices')
    out.set(m[1]!, npyRows(npy))
    at = start + size
  }
  if (out.size === 0) throw new Error('not its voices')
  return out
}

const npyRows = (npy: Uint8Array): Float32Array => {
  const view = new DataView(npy.buffer, npy.byteOffset, npy.byteLength)
  const magic = String.fromCharCode(...npy.subarray(1, 6))
  if (npy[0] !== 0x93 || magic !== 'NUMPY' || npy[6] !== 1) throw new Error('not its voices')
  const headerLength = view.getUint16(8, true)
  const header = new TextDecoder().decode(npy.subarray(10, 10 + headerLength))
  if (
    !header.includes("'descr': '<f4'") ||
    !header.includes("'fortran_order': False") ||
    !header.includes(`'shape': (${KITTEN.rows}, ${KITTEN.style})`)
  )
    throw new Error('not its voices')
  const data = npy.subarray(10 + headerLength)
  if (data.byteLength !== KITTEN.rows * KITTEN.style * 4) throw new Error('not its voices')
  return new Float32Array(data.slice().buffer)
}

/** The phonemes as ids: its vocabulary's symbols only (`(` `)` read as a comma), `[0] + … + [10, 0]`. */
export const kittenTokens = (
  phonemes: string,
  vocab: Readonly<Record<string, number>>,
): number[] => {
  const ids: number[] = []
  for (const ch of phonemes.replaceAll('g', 'ɡ')) {
    // The English model reads the first vocabulary of the family (no `ʉ`, its training's).
    const id = ch === 'ʉ' ? undefined : vocab[ch]
    if (id !== undefined) ids.push(id)
    else if (ch === '(' || ch === ')') {
      const comma = vocab[',']
      if (comma !== undefined) ids.push(comma)
    }
  }
  return [0, ...ids, KITTEN.end, 0]
}

/** The voice's style row for a piece of `tokens` ids (with the pads and the end): row `tokens − 1`. */
export const kittenStyle = (pack: Float32Array, tokens: number): Float32Array => {
  const row = Math.min(Math.max(tokens - 1, 0), KITTEN.rows - 1)
  return pack.slice(row * KITTEN.style, (row + 1) * KITTEN.style)
}

/**
 * The waveform as the reference keeps it: clipped to ±1, the end token's frames cut (its duration
 * less one frame, frames of `samples / Σ durations`), 5 ms fades in and out.
 */
export const kittenTrim = (wave: Float32Array, durations: readonly number[]): Float32Array => {
  const w = Float32Array.from(wave, (v) => Math.max(-1, Math.min(1, v)))
  const total = durations.reduce((a, b) => a + b, 0)
  const spf = Math.max(1, Math.round(w.length / Math.max(total, 1)))
  const trail = Math.max(0, (durations.at(-1) ?? 0) - 1) * spf
  const out = trail && trail + spf < w.length ? w.slice(0, w.length - trail) : w
  const f = Math.min(KITTEN.fade, Math.floor(out.length / 8))
  for (let i = 0; i < f; i++) {
    out[i] = out[i]! * (i / (f - 1 || 1))
    out[out.length - 1 - i] = out[out.length - 1 - i]! * (i / (f - 1 || 1))
  }
  return out
}

/** The sayer: a piece of English in one of its voices (by name), 24 kHz. */
export const loadKitten = (
  ort: Ort,
  session: OrtSession,
  vocab: Readonly<Record<string, number>>,
  packs: ReadonlyMap<string, Float32Array>,
  g2p: G2P,
): Sayer => ({
  say: async (text, _voice, _language, name) => {
    const pack = name ? packs.get(name) : undefined
    if (!pack) throw new Error('not its voice')
    const phonemes = (await g2p('us'))(text).trim().slice(0, KITTEN.maxPhonemes)
    const tokens = kittenTokens(phonemes, vocab)
    if (tokens.length <= 3) return { audio: new Float32Array(0), rate: KITTEN.rate }
    const out = await session.run({
      input_ids: new ort.Tensor('int64', BigInt64Array.from(tokens, BigInt), [1, tokens.length]),
      style: new ort.Tensor('float32', kittenStyle(pack, tokens.length), [1, KITTEN.style]),
      speed: new ort.Tensor('float32', Float32Array.of(1), [1]),
    })
    const wave = out.waveform?.data
    const durations = out.durations?.data
    if (!(wave instanceof Float32Array) || !durations) throw new Error('no audio')
    return {
      audio: kittenTrim(wave, Array.from(durations as ArrayLike<number | bigint>, Number)),
      rate: KITTEN.rate,
    }
  },
  dispose: async () => void (await session.release?.()),
})
