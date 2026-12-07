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

/** The vocabulary as `vocab.txt` lists it (`<token> <id>` a line): the token of each id. */
export const nemoVocab = (text: string): string[] => {
  const out: string[] = []
  for (const line of text.split('\n')) {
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
