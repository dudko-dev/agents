import type { Ort, OrtSession, OrtTensor } from './nemo.ts'

/**
 * FLUX.2 [klein] 4B (Black Forest Labs, Apache-2.0) on onnxruntime-web ITSELF - the app's own
 * pipeline, written from diffusers' `Flux2KleinPipeline` (Apache-2.0) and the ONNX card of cgb's
 * export for the browser (Apache-2.0); no other app's code. Three graphs, each run in a worker OF
 * ITS OWN that is ended once its stage is done (the card: onnxruntime's WebGPU backend does not
 * give back the graphics memory of a session that has run - only ending the worker frees it):
 *
 * 1. `encode` - Qwen3-4B (truncated to 28 layers, 4-bit): the prompt in Qwen3's chat template
 *    (no thinking), padded to 512 ids → its hidden states of layers 9, 18 and 27 side by side
 *    (7680 wide, 16-bit floats);
 * 2. `denoise` - the 4B flow transformer (8-bit weights, 16-bit math): noise brought to latents in
 *    4 Euler steps over the DYNAMICALLY SHIFTED sigmas of its scheduler config (`fluxSigmas`); the
 *    model is distilled: no guidance, one pass a step;
 * 3. `decode` - the VAE (its batch-norm statistics and the 2 × 2 unpatchify folded in): the
 *    latents channel first → a 512 × 512 picture.
 *
 * Its math is in 16-bit floats: offered only where the adapter has `shader-f16`. Pure but for the
 * runtime and the sessions handed in (`tests/device-flux.test.ts` runs every stage on fake
 * sessions). NOT run here on the real weights: 6.5 GB, and SwiftShader has no `shader-f16`.
 */

export const FLUX = {
  /** The text encoder's input: always 512 ids, the prompt's then padding. */
  textLength: 512,
  /** Its output: three hidden states of 2560, side by side. */
  embedWidth: 7_680,
  /** A latent token: 32 channels × a 2 × 2 patch. */
  channels: 128,
  /** The picture: 512 × 512, a token per 16 × 16 pixels. */
  size: 512,
  pixelsPerToken: 16,
  steps: 4,
  /** `<|endoftext|>`, Qwen's pad. */
  padId: 151_643,
  /** Its scheduler config's dynamic shifting (`FlowMatchEulerDiscreteScheduler`). */
  baseShift: 0.5,
  maxShift: 1.15,
  baseSeq: 256,
  maxSeq: 4_096,
} as const

/** The prompt as the text encoder reads it: Qwen3's chat template, a user turn, no thinking. */
export const fluxPrompt = (prompt: string): string =>
  `<|im_start|>user\n${prompt}<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n`

/** Ids cut or padded (right, with `<|endoftext|>`) to 512, and the mask of the real ones. */
export const fluxIds = (ids: readonly number[]): { ids: BigInt64Array; mask: BigInt64Array } => {
  const n = FLUX.textLength
  const out = new BigInt64Array(n).fill(BigInt(FLUX.padId))
  const mask = new BigInt64Array(n)
  for (let i = 0; i < Math.min(n, ids.length); i++) {
    out[i] = BigInt(ids[i])
    mask[i] = 1n
  }
  return { ids: out, mask }
}

/** `mu` of the dynamic shift: linear from 0.5 at 256 image tokens to 1.15 at 4096. */
export const fluxMu = (imageTokens: number): number => {
  const slope = (FLUX.maxShift - FLUX.baseShift) / (FLUX.maxSeq - FLUX.baseSeq)
  return imageTokens * slope + (FLUX.baseShift - slope * FLUX.baseSeq)
}

/**
 * The sigmas: `steps` from 1 down to 1 / steps, each shifted (`e^mu / (e^mu + 1/σ - 1)`), then 0.
 * At 1024 image tokens and 4 steps: [1, 0.849, 0.652, 0.385, 0] (the card's).
 */
export const fluxSigmas = (imageTokens: number, steps: number = FLUX.steps): number[] => {
  const e = Math.exp(fluxMu(imageTokens))
  const out: number[] = []
  for (let i = 0; i < steps; i++) {
    const s = 1 - (i * (1 - 1 / steps)) / Math.max(1, steps - 1)
    out.push(e / (e + (1 / s - 1)))
  }
  out.push(0)
  return out
}

/** The text's positions: (t, h, w, l) = (0, 0, 0, i). */
export const fluxTextIds = (length: number = FLUX.textLength): BigInt64Array => {
  const out = new BigInt64Array(length * 4)
  for (let i = 0; i < length; i++) out[i * 4 + 3] = BigInt(i)
  return out
}

/** The picture's positions, row by row: (t, h, w, l) = (0, y, x, 0). */
export const fluxImageIds = (height: number, width: number): BigInt64Array => {
  const out = new BigInt64Array(height * width * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      out[i + 1] = BigInt(y)
      out[i + 2] = BigInt(x)
    }
  return out
}

/** Tokens `[h·w × c]` (token i: the pixel at row i / w, column i % w) → channel first `[c × h × w]`. */
export const unpackLatents = (
  tokens: Float32Array,
  height: number,
  width: number,
  channels: number = FLUX.channels,
): Float32Array => {
  const plane = height * width
  const out = new Float32Array(plane * channels)
  for (let i = 0; i < plane; i++)
    for (let c = 0; c < channels; c++) out[c * plane + i] = tokens[i * channels + c]
  return out
}

const f32buf = new Float32Array(1)
const u32buf = new Uint32Array(f32buf.buffer)

/** A number as IEEE half-precision bits (round to nearest even; overflow → ±Infinity). */
export const toHalfBits = (v: number): number => {
  f32buf[0] = v
  const x = u32buf[0]
  const sign = (x >>> 16) & 0x8000
  const exp = (x >>> 23) & 0xff
  let mant = x & 0x7fffff
  if (exp === 0xff) return sign | 0x7c00 | (mant ? 0x200 : 0)
  let e = exp - 127 + 15
  if (e >= 0x1f) return sign | 0x7c00
  if (e <= 0) {
    if (e < -10) return sign
    mant |= 0x800000
    const shift = 14 - e
    let half = mant >> shift
    const rest = mant & ((1 << shift) - 1)
    const mid = 1 << (shift - 1)
    if (rest > mid || (rest === mid && half & 1)) half++
    return sign | half
  }
  let half = (e << 10) | (mant >> 13)
  const rest = mant & 0x1fff
  if (rest > 0x1000 || (rest === 0x1000 && half & 1)) half++
  return sign | half
}

/** IEEE half-precision bits → a number. */
export const fromHalfBits = (h: number): number => {
  const sign = h & 0x8000 ? -1 : 1
  const exp = (h >> 10) & 0x1f
  const mant = h & 0x3ff
  if (exp === 0) return sign * mant * 2 ** -24
  if (exp === 0x1f) return mant ? NaN : sign * Infinity
  return sign * (1 + mant / 1024) * 2 ** (exp - 15)
}

export const toHalf = (values: ArrayLike<number>): Uint16Array =>
  Uint16Array.from({ length: values.length }, (_, i) => toHalfBits(values[i]))

/**
 * A 16-bit tensor's numbers: onnxruntime gives its bits (`Uint16Array`) - or real numbers where
 * the engine has `Float16Array`.
 */
export const halfValues = (t: OrtTensor): Float32Array =>
  t.data instanceof Uint16Array
    ? Float32Array.from(t.data, fromHalfBits)
    : Float32Array.from(t.data as ArrayLike<number>)

/** Its bits, whichever way onnxruntime gave them. */
export const halfBits = (t: OrtTensor): Uint16Array =>
  t.data instanceof Uint16Array ? t.data : toHalf(t.data as ArrayLike<number>)

type HalfOrt = Ort & {
  Tensor: new (type: 'float16', data: Uint16Array, dims: readonly number[]) => unknown
}

/** Stage 1: the prompt's embeddings, `[512 × 7680]` as 16-bit bits. */
export const fluxEncode = async (
  ort: Ort,
  encoder: OrtSession,
  tokenize: (text: string) => number[],
  prompt: string,
): Promise<Uint16Array> => {
  const { ids, mask } = fluxIds(tokenize(fluxPrompt(prompt)))
  const out = await encoder.run({
    input_ids: new ort.Tensor('int64', ids, [1, FLUX.textLength]),
    attention_mask: new ort.Tensor('int64', mask, [1, FLUX.textLength]),
  })
  const bits = halfBits(out.prompt_embeds)
  if (bits.length !== FLUX.textLength * FLUX.embedWidth) throw new Error('not its embeddings')
  return bits.slice()
}

/** The side of the picture in tokens (32 for 512 px). */
export const FLUX_SIDE = FLUX.size / FLUX.pixelsPerToken

/** A standard normal number (Box-Muller) from `random`'s uniform ones. */
const gaussian = (random: () => number): number => {
  const u = Math.max(random(), Number.MIN_VALUE)
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random())
}

/**
 * Stage 2: noise brought to latents over the sigmas - each step the transformer's prediction at
 * σ (given as the timestep), `x += (σ_next − σ) × v`. Returns the tokens `[1024 × 128]`.
 */
export const fluxDenoise = async (
  ort: Ort,
  transformer: OrtSession,
  embeds: Uint16Array,
  random: () => number = Math.random,
  onStep?: (done: number, total: number) => void,
): Promise<Float32Array> => {
  if (embeds.length !== FLUX.textLength * FLUX.embedWidth) throw new Error('not its embeddings')
  const h = (ort as HalfOrt).Tensor
  const seq = FLUX_SIDE * FLUX_SIDE
  const x = Float32Array.from({ length: seq * FLUX.channels }, () => gaussian(random))
  const sigmas = fluxSigmas(seq)
  const text = new h('float16', embeds, [1, FLUX.textLength, FLUX.embedWidth])
  const txtIds = new ort.Tensor('int64', fluxTextIds(), [1, FLUX.textLength, 4])
  const imgIds = new ort.Tensor('int64', fluxImageIds(FLUX_SIDE, FLUX_SIDE), [1, seq, 4])
  for (let k = 0; k < sigmas.length - 1; k++) {
    const out = await transformer.run({
      hidden_states: new h('float16', toHalf(x), [1, seq, FLUX.channels]),
      encoder_hidden_states: text,
      timestep: new h('float16', toHalf([sigmas[k]]), [1]),
      img_ids: imgIds,
      txt_ids: txtIds,
    })
    const v = halfValues(out.noise_pred)
    if (v.length !== x.length) throw new Error('not its prediction')
    const dt = sigmas[k + 1] - sigmas[k]
    for (let i = 0; i < x.length; i++) x[i] += dt * v[i]
    onStep?.(k + 1, sigmas.length - 1)
  }
  return x
}

/** Stage 3: the latents → the picture, RGB bytes (the VAE's -1..1 mapped to 0..255). */
export const fluxDecode = async (
  ort: Ort,
  vae: OrtSession,
  tokens: Float32Array,
): Promise<{ rgb: Uint8ClampedArray; width: number; height: number }> => {
  const seq = FLUX_SIDE * FLUX_SIDE
  if (tokens.length !== seq * FLUX.channels) throw new Error('not its latents')
  const latent = unpackLatents(tokens, FLUX_SIDE, FLUX_SIDE)
  const out = await vae.run({
    packed_latent: new ort.Tensor('float32', latent, [1, FLUX.channels, FLUX_SIDE, FLUX_SIDE]),
  })
  const sample = out.sample
  const [, , height, width] = sample.dims
  if (height !== FLUX.size || width !== FLUX.size) throw new Error('not its picture')
  const data = sample.data as Float32Array
  const plane = height * width
  const rgb = new Uint8ClampedArray(plane * 3)
  for (let p = 0; p < plane; p++)
    for (let c = 0; c < 3; c++) rgb[p * 3 + c] = Math.round(((data[c * plane + p] + 1) / 2) * 255)
  return { rgb, width, height }
}
