/**
 * Whisper's log-mel features as Qwen3-ASR reads them (its feature extractor is Whisper's, without
 * the padding to 30 seconds): 16 kHz, a periodic Hann window of 400 samples every 160, centred with
 * the signal reflected at its edges, the power spectrum through 128 Slaney mel bands of 0-8 kHz
 * (librosa's `norm='slaney'`), log10 of at least 1e-10, floored at the maximum − 8, then (x + 4) / 4;
 * the last frame dropped (as `WhisperFeatureExtractor`). Pure (`tests/device-qwen-asr.test.ts`
 * holds it to librosa's numbers).
 */
export const WHISPER_MEL = {
  rate: 16_000,
  fft: 400,
  hop: 160,
  bands: 128,
  fmax: 8_000,
} as const

const BINS = WHISPER_MEL.fft / 2 + 1

const hzToMel = (f: number): number =>
  f < 1000 ? (3 * f) / 200 : 15 + (27 * Math.log(f / 1000)) / Math.log(6.4)
const melToHz = (m: number): number =>
  m < 15 ? (200 * m) / 3 : 1000 * Math.exp((Math.log(6.4) * (m - 15)) / 27)

/** The Slaney mel filter bank, `[bands × 201]`, each band's area normalised (2 / its width in Hz). */
export const slaneyBank = (bands: number = WHISPER_MEL.bands): Float32Array => {
  const top = hzToMel(WHISPER_MEL.fmax)
  const hz = Array.from({ length: bands + 2 }, (_, i) => melToHz((top * i) / (bands + 1)))
  const out = new Float32Array(bands * BINS)
  for (let b = 0; b < bands; b++) {
    const [lo, mid, hi] = [hz[b]!, hz[b + 1]!, hz[b + 2]!]
    const norm = 2 / (hi - lo)
    for (let k = 0; k < BINS; k++) {
      const f = (k * WHISPER_MEL.rate) / WHISPER_MEL.fft
      const w = Math.max(0, Math.min((f - lo) / (mid - lo), (hi - f) / (hi - mid)))
      out[b * BINS + k] = w * norm
    }
  }
  return out
}

let tables:
  { cos: Float32Array; sin: Float32Array; window: Float32Array; bank: Float32Array } | undefined
const tablesOf = () => {
  if (tables) return tables
  const N = WHISPER_MEL.fft
  const cos = new Float32Array(BINS * N)
  const sin = new Float32Array(BINS * N)
  for (let k = 0; k < BINS; k++)
    for (let n = 0; n < N; n++) {
      const a = (2 * Math.PI * k * n) / N
      cos[k * N + n] = Math.cos(a)
      sin[k * N + n] = Math.sin(a)
    }
  const window = Float32Array.from(
    { length: N },
    (_, n) => 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / N),
  )
  tables = { cos, sin, window, bank: slaneyBank() }
  return tables
}

/** The features of 16 kHz samples: `[128 × frames]`, band first. */
export const whisperMel = (samples: Float32Array): { data: Float32Array; frames: number } => {
  const { fft: N, hop, bands } = WHISPER_MEL
  const frames = Math.floor(samples.length / hop)
  if (frames < 1) return { data: new Float32Array(0), frames: 0 }
  const { cos, sin, window, bank } = tablesOf()
  const half = N / 2
  // Reflected at the edges ("reflect": the edge sample not repeated).
  const at = (i: number): number => {
    const n = samples.length
    let j = i
    if (j < 0) j = -j
    if (j >= n) j = 2 * (n - 1) - j
    return samples[Math.min(Math.max(j, 0), n - 1)]!
  }
  const data = new Float32Array(bands * frames)
  const frame = new Float32Array(N)
  const power = new Float32Array(BINS)
  let max = Number.NEGATIVE_INFINITY
  for (let t = 0; t < frames; t++) {
    for (let n = 0; n < N; n++) frame[n] = at(t * hop + n - half) * window[n]!
    for (let k = 0; k < BINS; k++) {
      let re = 0
      let im = 0
      const row = k * N
      for (let n = 0; n < N; n++) {
        re += frame[n]! * cos[row + n]!
        im -= frame[n]! * sin[row + n]!
      }
      power[k] = re * re + im * im
    }
    for (let b = 0; b < bands; b++) {
      let e = 0
      const row = b * BINS
      for (let k = 0; k < BINS; k++) e += bank[row + k]! * power[k]!
      const v = Math.log10(Math.max(e, 1e-10))
      data[b * frames + t] = v
      if (v > max) max = v
    }
  }
  for (let i = 0; i < data.length; i++) data[i] = (Math.max(data[i]!, max - 8) + 4) / 4
  return { data, frames }
}
