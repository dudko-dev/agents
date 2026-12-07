import { piecesOf, type Transcriber } from './stt.ts'

/**
 * NVIDIA NeMo's speech models that transformers.js 4.3.2 has no class for, run on onnxruntime-web
 * ITSELF (the same module transformers.js uses in that worker - `ServedRuntime.ort`, its settings
 * the worker's), from the files the catalogue pins, read from the cache by the worker: no network.
 * Pure but for the runtime handed in, so the tests run each on fake sessions; the same code ran on
 * onnxruntime-node against the pinned weights (`tests/device-nemo.test.ts` says what).
 *
 * - Parakeet TDT 0.6B v3 (`tdt`): istupakov's ONNX for onnx-asr - `nemo128.onnx` (the log-mel
 *   features, 128 bands), the FastConformer encoder and the joint network with its prediction
 *   network (`decoder_joint`). Greedy TDT decoding: at each frame the joint gives the token's logits
 *   (the vocabulary, `<blk>` last) and the duration's (0-4 frames); a token other than the blank
 *   moves the prediction network on; the duration moves the frame on - with none, the blank (or
 *   `TDT_MAX_SYMBOLS` tokens on one frame) moves it one. As NVIDIA's greedy TDT decoder does.
 */

export interface OrtTensor {
  readonly data: ArrayLike<number | bigint>
  readonly dims: readonly number[]
}

export interface OrtSession {
  run(feeds: Record<string, unknown>): Promise<Record<string, OrtTensor>>
  release?(): Promise<void>
}

export interface Ort {
  Tensor: new (
    type: 'float32' | 'int64' | 'int32',
    data: Float32Array | BigInt64Array | Int32Array,
    dims: readonly number[],
  ) => unknown
}

/**
 * The vocabulary as `vocab.txt` lists it - `<token> <id>` a line (onnx-asr's), or one token a line,
 * its id its line (sherpa-onnx's): the token of each id.
 */
export const nemoVocab = (text: string): string[] => {
  const lines = text.split('\n').filter((l) => l.length > 0)
  if (!lines.every((l) => /^\S+ \d+$/.test(l))) return lines
  const out: string[] = []
  for (const line of lines) {
    const at = line.lastIndexOf(' ')
    if (at <= 0) continue
    const id = Number(line.slice(at + 1))
    if (Number.isInteger(id) && id >= 0 && id < 1_000_000) out[id] = line.slice(0, at)
  }
  return out
}

/** The text of token ids: SentencePiece's `▁` is a space; special tokens (`<…>`) are left out. */
export const nemoText = (vocab: readonly string[], ids: readonly number[]): string =>
  ids
    .map((id) => vocab[id] ?? '')
    .filter((t) => !/^<.*>$/.test(t))
    .join('')
    .replace(/▁/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** At most this many tokens on one frame before it moves on (NeMo's and onnx-asr's 10). */
export const TDT_MAX_SYMBOLS = 10
/** The prediction network's state: two LSTM layers of 640. */
export const TDT_STATE = [2, 1, 640] as const

const argmax = (data: ArrayLike<number>, from: number, to: number): number => {
  let best = from
  for (let i = from + 1; i < to; i++) if (data[i] > data[best]) best = i
  return best - from
}

/** One step of the joint: the frame, the last token, the state → its output and the new state. */
export type Joint = (
  frame: Float32Array,
  token: number,
  state: readonly [Float32Array, Float32Array],
) => Promise<{ out: ArrayLike<number>; state: readonly [Float32Array, Float32Array] }>

/**
 * Greedy TDT over an encoder's output (`frames(t)` the frame at `t`, `count` of them): the ids
 * written. `vocab` is the vocabulary's size with the blank (its last id); the durations follow it.
 */
export const tdtGreedy = async (
  frames: (t: number) => Float32Array,
  count: number,
  vocab: number,
  durations: readonly number[],
  joint: Joint,
): Promise<number[]> => {
  const blank = vocab - 1
  const size = TDT_STATE[0] * TDT_STATE[1] * TDT_STATE[2]
  let state: readonly [Float32Array, Float32Array] = [
    new Float32Array(size),
    new Float32Array(size),
  ]
  const tokens: number[] = []
  let t = 0
  let emitted = 0
  while (t < count) {
    const step = await joint(frames(t), tokens.at(-1) ?? blank, state)
    const token = argmax(step.out, 0, vocab)
    const skip = durations[argmax(step.out, vocab, vocab + durations.length)] ?? 0
    if (token !== blank) {
      state = step.state
      tokens.push(token)
      emitted += 1
    }
    if (skip > 0) {
      t += skip
      emitted = 0
    } else if (token === blank || emitted >= TDT_MAX_SYMBOLS) {
      t += 1
      emitted = 0
    }
  }
  return tokens
}

/** TDT's durations (Parakeet TDT v3: 0 to 4 frames). */
export const TDT_DURATIONS = [0, 1, 2, 3, 4] as const

/** The sessions of a TDT model, by their part. */
export interface TdtSessions {
  preprocessor: OrtSession
  encoder: OrtSession
  decoder_joint: OrtSession
}

const f32 = (t: OrtTensor): Float32Array =>
  t.data instanceof Float32Array ? t.data : Float32Array.from(t.data as ArrayLike<number>)

/** A Parakeet TDT transcriber over its sessions (16 kHz mono, in 30-second pieces). */
export const loadTdt = (ort: Ort, s: TdtSessions, vocab: readonly string[]): Transcriber => {
  const size = vocab.length
  if (vocab[size - 1] !== '<blk>') throw new Error('no blank')
  const piece = async (samples: Float32Array): Promise<number[]> => {
    if (samples.length === 0) return []
    const pre = await s.preprocessor.run({
      waveforms: new ort.Tensor('float32', samples, [1, samples.length]),
      waveforms_lens: new ort.Tensor('int64', BigInt64Array.of(BigInt(samples.length)), [1]),
    })
    const enc = await s.encoder.run({
      audio_signal: new ort.Tensor('float32', f32(pre.features), pre.features.dims),
      length: pre.features_lens,
    })
    const out = f32(enc.outputs)
    const [, depth, frames] = enc.outputs.dims
    const count = Math.min(frames, Number(enc.encoded_lengths.data[0] ?? frames))
    // Channels first: the frame at t is every channel's t.
    const frame = (t: number) => {
      const f = new Float32Array(depth)
      for (let d = 0; d < depth; d++) f[d] = out[d * frames + t]
      return f
    }
    return tdtGreedy(frame, count, size, TDT_DURATIONS, async (f, token, state) => {
      const r = await s.decoder_joint.run({
        encoder_outputs: new ort.Tensor('float32', f, [1, depth, 1]),
        targets: new ort.Tensor('int32', Int32Array.of(token), [1, 1]),
        target_length: new ort.Tensor('int32', Int32Array.of(1), [1]),
        input_states_1: new ort.Tensor('float32', state[0], TDT_STATE),
        input_states_2: new ort.Tensor('float32', state[1], TDT_STATE),
      })
      return {
        out: r.outputs.data as ArrayLike<number>,
        state: [f32(r.output_states_1), f32(r.output_states_2)],
      }
    })
  }
  return {
    run: async (samples) => {
      const texts: string[] = []
      for (const p of piecesOf(samples)) texts.push(nemoText(vocab, await piece(p)))
      return texts.filter(Boolean).join(' ')
    },
    dispose: async () => {
      await Promise.all(Object.values(s).map((x: OrtSession) => x.release?.()))
    },
  }
}

/**
 * NeMo's log-mel features as its 128-band preprocessor makes them (the same numbers as onnx-asr's
 * `nemo128.onnx`; `tests/device-nemo.test.ts` holds them to it on a recorded clip): pre-emphasis
 * 0.97, a centred STFT (512 points, a 400-sample symmetric Hann window, hop 160, reflected at the
 * edges), the
 * power spectrum, 128 Slaney mel bands (0-8 kHz), log(x + 2^-24), then each band normalised over
 * the clip (mean 0, the unbiased deviation + 1e-5). For a model whose repository ships no
 * preprocessor (Canary). Channels first: `data[band * frames + t]`.
 */
export const NEMO_MEL = {
  rate: 16_000,
  nFft: 512,
  win: 400,
  hop: 160,
  bands: 128,
  preemph: 0.97,
  logGuard: 2 ** -24,
  stdGuard: 1e-5,
} as const

const hzToMel = (hz: number): number => {
  // Slaney: linear below 1 kHz, logarithmic above.
  const fSp = 200 / 3
  const minLogHz = 1000
  const minLogMel = minLogHz / fSp
  const logStep = Math.log(6.4) / 27
  return hz < minLogHz ? hz / fSp : minLogMel + Math.log(hz / minLogHz) / logStep
}
const melToHz = (mel: number): number => {
  const fSp = 200 / 3
  const minLogHz = 1000
  const minLogMel = minLogHz / fSp
  const logStep = Math.log(6.4) / 27
  return mel < minLogMel ? fSp * mel : minLogHz * Math.exp(logStep * (mel - minLogMel))
}

let filters: Float32Array[] | undefined
/** The mel filter bank (librosa's `mel(sr=16000, n_fft=512, n_mels=128)`, Slaney-normalised). */
export const melFilters = (): Float32Array[] => {
  if (filters) return filters
  const { rate, nFft, bands } = NEMO_MEL
  const bins = nFft / 2 + 1
  const fft = Array.from({ length: bins }, (_, i) => (i * rate) / nFft)
  const lo = hzToMel(0)
  const hi = hzToMel(rate / 2)
  const pts = Array.from({ length: bands + 2 }, (_, i) =>
    melToHz(lo + ((hi - lo) * i) / (bands + 1)),
  )
  filters = Array.from({ length: bands }, (_, b) => {
    const f = new Float32Array(bins)
    const enorm = 2 / (pts[b + 2]! - pts[b]!)
    for (let k = 0; k < bins; k++) {
      const down = (fft[k]! - pts[b]!) / (pts[b + 1]! - pts[b]!)
      const up = (pts[b + 2]! - fft[k]!) / (pts[b + 2]! - pts[b + 1]!)
      f[k] = Math.max(0, Math.min(down, up)) * enorm
    }
    return f
  })
  return filters
}

/** An in-place radix-2 FFT of `re` / `im` (length a power of two). */
const fftInPlace = (re: Float64Array, im: Float64Array): void => {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j]!, re[i]!]
      ;[im[i], im[j]] = [im[j]!, im[i]!]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len
    for (let i = 0; i < n; i += len)
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k)
        const wi = Math.sin(ang * k)
        const a = i + k
        const b = a + len / 2
        const xr = re[b]! * wr - im[b]! * wi
        const xi = re[b]! * wi + im[b]! * wr
        re[b] = re[a]! - xr
        im[b] = im[a]! - xi
        re[a] = re[a]! + xr
        im[a] = im[a]! + xi
      }
  }
}

/** How a model's preprocessor differs from Canary's (its config): normalised or not, its log guard. */
export interface MelOptions {
  normalize?: boolean
  logGuard?: number
}

export const nemoFeatures = (
  samples: Float32Array,
  options: MelOptions = {},
): { data: Float32Array; frames: number } => {
  const { nFft, win, hop, bands, preemph, stdGuard } = NEMO_MEL
  const logGuard = options.logGuard ?? NEMO_MEL.logGuard
  const n = samples.length
  const x = new Float64Array(n)
  for (let i = 0; i < n; i++) x[i] = i === 0 ? samples[0]! : samples[i]! - preemph * samples[i - 1]!
  const frames = Math.floor(n / hop) + 1
  // The window, symmetric, centred inside the FFT's length.
  const w = new Float64Array(nFft)
  const off = (nFft - win) / 2
  for (let i = 0; i < win; i++) w[off + i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (win - 1))
  const bank = melFilters()
  const bins = nFft / 2 + 1
  const data = new Float32Array(bands * frames)
  const re = new Float64Array(nFft)
  const im = new Float64Array(nFft)
  for (let t = 0; t < frames; t++) {
    const start = t * hop - nFft / 2
    for (let i = 0; i < nFft; i++) {
      const at = start + i
      const j = at < 0 ? -at : at >= n ? 2 * n - 2 - at : at
      re[i] = j >= 0 && j < n ? x[j]! * w[i]! : 0
      im[i] = 0
    }
    fftInPlace(re, im)
    for (let b = 0; b < bands; b++) {
      const f = bank[b]!
      let e = 0
      for (let k = 0; k < bins; k++) if (f[k]) e += f[k]! * (re[k]! * re[k]! + im[k]! * im[k]!)
      data[b * frames + t] = Math.log(e + logGuard)
    }
  }
  if (options.normalize === false) return { data, frames }
  // Each band normalised over the clip's frames.
  const valid = frames
  for (let b = 0; b < bands; b++) {
    let mean = 0
    for (let t = 0; t < valid; t++) mean += data[b * frames + t]!
    mean /= valid
    let v = 0
    for (let t = 0; t < valid; t++) v += (data[b * frames + t]! - mean) ** 2
    const std = Math.sqrt(v / Math.max(1, valid - 1)) + stdGuard
    for (let t = 0; t < frames; t++)
      data[b * frames + t] = t < valid ? (data[b * frames + t]! - mean) / std : 0
  }
  return { data, frames }
}

/** Canary 2's task prompt: transcribe in the given language, punctuated, no timestamps. */
export const canaryPrompt = (language: string): string[] => [
  '<|startofcontext|>',
  '<|startoftranscript|>',
  '<|emo:undefined|>',
  `<|${language}|>`,
  `<|${language}|>`,
  '<|pnc|>',
  '<|noitn|>',
  '<|notimestamp|>',
  '<|nodiarize|>',
]
/** At most this many tokens a piece writes (onnx-asr's bound for the whole sequence). */
export const CANARY_MAX_TOKENS = 1_024

/** The sessions of a Canary model, by their part. */
export interface CanarySessions {
  encoder: OrtSession
  decoder: OrtSession
}

/**
 * A Canary transcriber (an attention encoder-decoder): the features made here (`nemoFeatures`),
 * the encoder once, then the decoder token by token on its own memories, greedy, until
 * `<|endoftext|>`. `language`: one of its languages (`sttLanguage`), else English.
 */
export const loadCanary = (ort: Ort, s: CanarySessions, vocab: readonly string[]): Transcriber => {
  const ids = new Map(vocab.map((t, i) => [t, i] as const))
  const idOf = (t: string): number => {
    const id = ids.get(t)
    if (id === undefined) throw new Error(`no ${t}`)
    return id
  }
  const eos = idOf('<|endoftext|>')
  const piece = async (samples: Float32Array, language: string): Promise<number[]> => {
    if (samples.length === 0) return []
    const prompt = canaryPrompt(language).map(idOf)
    const f = nemoFeatures(samples)
    const enc = await s.encoder.run({
      audio_signal: new ort.Tensor('float32', f.data, [1, NEMO_MEL.bands, f.frames]),
      length: new ort.Tensor('int64', BigInt64Array.of(BigInt(f.frames)), [1]),
    })
    let mems: OrtTensor = { data: new Float32Array(0), dims: [10, 1, 0, 1024] }
    let input = prompt
    const out: number[] = []
    while (out.length < CANARY_MAX_TOKENS) {
      const r = await s.decoder.run({
        input_ids: new ort.Tensor('int64', BigInt64Array.from(input, BigInt), [1, input.length]),
        encoder_embeddings: enc.encoder_embeddings,
        encoder_mask: enc.encoder_mask,
        decoder_mems: new ort.Tensor('float32', f32(mems), mems.dims),
      })
      const [, len, size] = r.logits.dims
      const next = argmax(r.logits.data as ArrayLike<number>, (len - 1) * size, len * size)
      if (next === eos) break
      out.push(next)
      mems = r.decoder_hidden_states
      input = [next]
    }
    return out
  }
  return {
    run: async (samples, language) => {
      const texts: string[] = []
      for (const p of piecesOf(samples))
        texts.push(nemoText(vocab, await piece(p, language ?? 'en')))
      return texts.filter(Boolean).join(' ')
    },
    dispose: async () => {
      await Promise.all(Object.values(s).map((x: OrtSession) => x.release?.()))
    },
  }
}

/**
 * Nemotron 3.5 ASR streaming (cache-aware FastConformer, RNN-T): jeffpeng3's 4-bit ONNX of its
 * encoder for 1,120 ms chunks, its prediction network and joint. Its features are not normalised
 * (its preprocessor's `normalize: NA`, log guard 1e-10). The encoder takes `NEMOTRON.cache` mel
 * frames of context then `NEMOTRON.chunk` new ones, time first, with its caches carried from chunk
 * to chunk and the language - `NEMOTRON.auto`: it finds it (and writes its tag, `<ru-RU>`, left out
 * of the text). Greedy RNN-T: per encoder frame, tokens until the blank, at most
 * `NEMOTRON.maxSymbols`.
 */
export const NEMOTRON = {
  cache: 9,
  chunk: 112,
  layers: 24,
  model: 1024,
  channelCache: 56,
  timeCache: 8,
  hidden: 640,
  maxSymbols: 10,
  auto: 101,
  logGuard: 1e-10,
} as const

export interface NemotronSessions {
  encoder: OrtSession
  decoder: OrtSession
  joint: OrtSession
}

export const loadNemotron = (
  ort: Ort,
  s: NemotronSessions,
  vocab: readonly string[],
): Transcriber => {
  const size = vocab.length
  const blank = size - 1
  if (vocab[blank] !== '<blank>' && vocab[blank] !== '<blk>') throw new Error('no blank')
  const N = NEMOTRON
  const piece = async (samples: Float32Array): Promise<number[]> => {
    if (samples.length === 0) return []
    const f = nemoFeatures(samples, { normalize: false, logGuard: N.logGuard })
    const window = N.cache + N.chunk
    let cch: OrtTensor = {
      data: new Float32Array(N.layers * N.channelCache * N.model),
      dims: [1, N.layers, N.channelCache, N.model],
    }
    let cct: OrtTensor = {
      data: new Float32Array(N.layers * N.model * N.timeCache),
      dims: [1, N.layers, N.model, N.timeCache],
    }
    let ccl = 0n
    let h: Float32Array<ArrayBufferLike> = new Float32Array(2 * N.hidden)
    let c: Float32Array<ArrayBufferLike> = new Float32Array(2 * N.hidden)
    let dec: Float32Array<ArrayBufferLike> = new Float32Array(N.hidden)
    const step = async (token: number) => {
      const r = await s.decoder.run({
        targets: new ort.Tensor('int64', BigInt64Array.of(BigInt(token)), [1, 1]),
        h_in: new ort.Tensor('float32', h, [2, 1, N.hidden]),
        c_in: new ort.Tensor('float32', c, [2, 1, N.hidden]),
      })
      h = f32(r.h_out)
      c = f32(r.c_out)
      dec = f32(r.decoder_output)
    }
    await step(blank)
    const out: number[] = []
    for (let base = 0; base < f.frames; base += N.chunk) {
      // Time first: the chunk's frames with the context before them (zeros before the start).
      const audio = new Float32Array(window * NEMO_MEL.bands)
      for (let i = 0; i < window; i++) {
        const t = base - N.cache + i
        if (t < 0 || t >= f.frames) continue
        for (let b = 0; b < NEMO_MEL.bands; b++)
          audio[i * NEMO_MEL.bands + b] = f.data[b * f.frames + t]!
      }
      const fresh = Math.min(N.chunk, f.frames - base)
      const r = await s.encoder.run({
        audio_signal: new ort.Tensor('float32', audio, [1, window, NEMO_MEL.bands]),
        length: new ort.Tensor('int64', BigInt64Array.of(BigInt(N.cache + fresh)), [1]),
        cache_last_channel: new ort.Tensor('float32', f32(cch), cch.dims),
        cache_last_time: new ort.Tensor('float32', f32(cct), cct.dims),
        cache_last_channel_len: new ort.Tensor('int64', BigInt64Array.of(ccl), [1]),
        lang_id: new ort.Tensor('int64', BigInt64Array.of(BigInt(N.auto)), [1]),
      })
      cch = r.cache_last_channel_next
      cct = r.cache_last_time_next
      ccl = BigInt(Number(r.cache_last_channel_len_next.data[0] ?? 0))
      const enc = f32(r.outputs)
      const count = r.outputs.dims[1] ?? 0
      for (let t = 0; t < count; t++) {
        const frame = enc.subarray(t * N.model, (t + 1) * N.model)
        for (let k = 0; k < N.maxSymbols; k++) {
          const j = await s.joint.run({
            encoder_output: new ort.Tensor('float32', frame, [1, 1, N.model]),
            decoder_output: new ort.Tensor('float32', dec, [1, 1, N.hidden]),
          })
          const token = argmax(j.joint_output.data as ArrayLike<number>, 0, size)
          if (token === blank) break
          out.push(token)
          await step(token)
        }
      }
    }
    return out
  }
  return {
    run: async (samples) => {
      const texts: string[] = []
      for (const p of piecesOf(samples)) texts.push(nemoText(vocab, await piece(p)))
      return texts.filter(Boolean).join(' ')
    },
    dispose: async () => {
      await Promise.all(Object.values(s).map((x: OrtSession) => x.release?.()))
    },
  }
}
