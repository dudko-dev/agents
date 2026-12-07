import type { Ort, OrtSession, OrtTensor } from './nemo.ts'

/**
 * LCM-Dreamshaper v7 (a Latent Consistency Model of Stable Diffusion 1.5) run on onnxruntime-web
 * ITSELF - the app's own pipeline, written from diffusers' `LCMScheduler` /
 * `LatentConsistencyModelPipeline` (Apache-2.0) and OpenAI's CLIP tokenizer (MIT); transformers.js
 * 4.3.2 has no diffusion pipeline. The parts (the catalogue's files):
 *
 * - the CLIP tokenizer (`vocab.json`, `merges.txt`): byte-level BPE with `</w>` word ends, lower
 *   case, 77 ids - `<|startoftext|>`, at most 75 of the prompt, `<|endoftext|>`, padded with it;
 * - `text`: CLIP ViT-L/14's text encoder → the prompt's 77 × 768 hidden states;
 * - `unet`: the UNet, fed the latents, the timestep, the prompt and the guidance embedding (LCM
 *   distils classifier-free guidance into it: ONE pass a step, no unconditional row);
 * - `vae`: the VAE's decoder - the latents / 0.18215 → the picture in [-1, 1].
 *
 * Four steps of LCM's scheduler (the 50 steps it was distilled on, every 12th: 999, 759, 499,
 * 259), guidance 8.5 (its pipeline's default), 512 × 512 (64 × 64 latents). Pure but for the
 * runtime, the sessions and the random numbers handed in, so the tests run it on fake sessions;
 * the same code ran on onnxruntime-node against the pinned weights (`tests/device-lcm.test.ts`).
 */

export const LCM = {
  size: 512,
  latent: 64,
  channels: 4,
  steps: 4,
  originalSteps: 50,
  trainSteps: 1_000,
  betaStart: 0.000_85,
  betaEnd: 0.012,
  guidance: 8.5,
  embedding: 256,
  timestepScaling: 10,
  sigmaData: 0.5,
  vaeScale: 0.182_15,
  tokens: 77,
  bos: 49_406,
  eos: 49_407,
} as const

/** The timesteps of `steps` LCM steps (diffusers' `LCMScheduler.set_timesteps`, strength 1). */
export const lcmTimesteps = (steps: number = LCM.steps): number[] => {
  const k = LCM.trainSteps / LCM.originalSteps
  const origin = Array.from({ length: LCM.originalSteps }, (_, i) => (i + 1) * k - 1).reverse()
  return Array.from({ length: steps }, (_, i) => origin[Math.floor((i * origin.length) / steps)])
}

/** ᾱ_t for every training step: "scaled_linear" betas (their square roots evenly spaced). */
export const alphasCumprod = (): Float64Array => {
  const out = new Float64Array(LCM.trainSteps)
  const a = Math.sqrt(LCM.betaStart)
  const b = Math.sqrt(LCM.betaEnd)
  let prod = 1
  for (let i = 0; i < LCM.trainSteps; i++) {
    const beta = (a + ((b - a) * i) / (LCM.trainSteps - 1)) ** 2
    prod *= 1 - beta
    out[i] = prod
  }
  return out
}

/** The guidance scale as the UNet's `timestep_cond`: sin / cos of (w - 1) × 1000 (256 numbers). */
export const guidanceEmbedding = (guidance: number = LCM.guidance): Float32Array => {
  const half = LCM.embedding / 2
  const w = (guidance - 1) * 1_000
  const scale = Math.log(10_000) / (half - 1)
  const out = new Float32Array(LCM.embedding)
  for (let i = 0; i < half; i++) {
    const x = w * Math.exp(-scale * i)
    out[i] = Math.sin(x)
    out[half + i] = Math.cos(x)
  }
  return out
}

/** LCM's boundary condition at a timestep: how much of the sample, how much of the prediction. */
export const lcmScalings = (t: number): { skip: number; out: number } => {
  const s = t * LCM.timestepScaling
  const d2 = LCM.sigmaData ** 2
  return { skip: d2 / (s * s + d2), out: s / Math.sqrt(s * s + d2) }
}

/**
 * One LCM step (pure): the noise the UNet predicted at `t` → the denoised sample, and - unless it is
 * the last step - the next sample (the denoised one noised again to the next timestep with `noise`).
 */
export const lcmStep = (
  sample: Float32Array,
  eps: Float32Array,
  t: number,
  next: number | undefined,
  alphas: Float64Array,
  noise: () => number,
): { denoised: Float32Array; sample: Float32Array } => {
  const a = alphas[t]
  const { skip, out } = lcmScalings(t)
  const denoised = new Float32Array(sample.length)
  for (let i = 0; i < sample.length; i++) {
    const x0 = (sample[i] - Math.sqrt(1 - a) * eps[i]) / Math.sqrt(a)
    denoised[i] = out * x0 + skip * sample[i]
  }
  if (next === undefined) return { denoised, sample: denoised }
  const p = alphas[next]
  const noised = new Float32Array(sample.length)
  for (let i = 0; i < sample.length; i++)
    noised[i] = Math.sqrt(p) * denoised[i] + Math.sqrt(1 - p) * noise()
  return { denoised, sample: noised }
}

/** Standard normal numbers from uniform ones (Box-Muller). */
export const gaussian = (random: () => number): (() => number) => {
  let spare: number | undefined
  return () => {
    if (spare !== undefined) {
      const s = spare
      spare = undefined
      return s
    }
    const u = Math.max(random(), Number.MIN_VALUE)
    const v = random()
    const r = Math.sqrt(-2 * Math.log(u))
    spare = r * Math.sin(2 * Math.PI * v)
    return r * Math.cos(2 * Math.PI * v)
  }
}

/** GPT-2's byte → printable character map, which CLIP's BPE vocabulary is written in. */
const BYTE_CHARS = (() => {
  const keep: number[] = []
  for (let b = 33; b <= 126; b++) keep.push(b)
  for (let b = 161; b <= 172; b++) keep.push(b)
  for (let b = 174; b <= 255; b++) keep.push(b)
  const out: string[] = []
  let n = 0
  for (let b = 0; b < 256; b++) out[b] = String.fromCodePoint(keep.includes(b) ? b : 256 + n++)
  return out
})()

/** CLIP's words: its special tokens, the English contractions, letters, single digits, the rest. */
const CLIP_WORDS =
  /<\|startoftext\|>|<\|endoftext\|>|'s|'t|'re|'ve|'m|'ll|'d|[\p{L}]+|[\p{N}]|[^\s\p{L}\p{N}]+/giu

/**
 * CLIP's tokenizer (as OpenAI's `SimpleTokenizer` and Hugging Face's `CLIPTokenizer`): the text
 * with its whitespace collapsed and in lower case, cut into words, each word's UTF-8 bytes merged by
 * the BPE ranks with `</w>` on its last piece. → `tokens` ids: `<|startoftext|>`, at most
 * `tokens - 2` of the text (the rest cut), `<|endoftext|>`, then `<|endoftext|>` as padding.
 */
export const clipTokenizer = (
  vocab: Readonly<Record<string, number>>,
  merges: string,
  tokens: number = LCM.tokens,
): ((text: string) => Int32Array) => {
  const ranks = new Map<string, number>()
  merges
    .split('\n')
    .filter((l) => l && !l.startsWith('#version'))
    .forEach((l, i) => ranks.set(l, i))
  const cache = new Map<string, string[]>()
  const bpe = (word: string): string[] => {
    const had = cache.get(word)
    if (had) return had
    let parts = [...word]
    parts[parts.length - 1] += '</w>'
    for (;;) {
      let best = -1
      let rank = Infinity
      for (let i = 0; i < parts.length - 1; i++) {
        const r = ranks.get(`${parts[i]} ${parts[i + 1]}`)
        if (r !== undefined && r < rank) {
          rank = r
          best = i
        }
      }
      if (best < 0) break
      const pair = `${parts[best]} ${parts[best + 1]}`
      const merged: string[] = []
      for (let i = 0; i < parts.length; i++) {
        if (i < parts.length - 1 && `${parts[i]} ${parts[i + 1]}` === pair) {
          merged.push(parts[i] + parts[i + 1])
          i++
        } else merged.push(parts[i])
      }
      parts = merged
    }
    cache.set(word, parts)
    return parts
  }
  const encoder = new TextEncoder()
  return (text) => {
    const clean = text.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase()
    const ids: number[] = []
    for (const [word] of clean.matchAll(CLIP_WORDS)) {
      const chars = [...encoder.encode(word)].map((b) => BYTE_CHARS[b]).join('')
      for (const piece of bpe(chars)) {
        const id = vocab[piece]
        if (id !== undefined) ids.push(id)
      }
    }
    const out = new Int32Array(tokens).fill(LCM.eos)
    out[0] = LCM.bos
    const body = ids.slice(0, tokens - 2)
    out.set(body, 1)
    out[body.length + 1] = LCM.eos
    return out
  }
}

/** The sessions of the model, by their part. */
export interface LcmSessions {
  text: OrtSession
  unet: OrtSession
  vae: OrtSession
}

const f32 = (t: OrtTensor): Float32Array =>
  t.data instanceof Float32Array ? t.data : Float32Array.from(t.data as ArrayLike<number>)

/** A picture: RGB bytes, row by row. */
export interface LcmPicture {
  rgb: Uint8ClampedArray
  width: number
  height: number
}

/**
 * The painter over its sessions: a prompt → a 512 × 512 picture. `onStep(done, total)` after each
 * UNet step and after the decoder (`total` = steps + 1).
 */
export const loadLcm = (
  ort: Ort,
  s: LcmSessions,
  tokenize: (text: string) => Int32Array,
  random: () => number = Math.random,
) => {
  const alphas = alphasCumprod()
  const paint = async (
    prompt: string,
    onStep?: (done: number, total: number) => void,
  ): Promise<LcmPicture> => {
    const ids = tokenize(prompt)
    const text = await s.text.run({ input_ids: new ort.Tensor('int32', ids, [1, ids.length]) })
    const hidden = text.last_hidden_state
    const noise = gaussian(random)
    const n = LCM.channels * LCM.latent * LCM.latent
    let sample: Float32Array = new Float32Array(n)
    for (let i = 0; i < n; i++) sample[i] = noise()
    const times = lcmTimesteps()
    const cond = new ort.Tensor('float32', guidanceEmbedding(), [1, LCM.embedding])
    const shape = [1, LCM.channels, LCM.latent, LCM.latent]
    let denoised: Float32Array = sample
    for (let i = 0; i < times.length; i++) {
      const t = times[i]
      const out = await s.unet.run({
        sample: new ort.Tensor('float32', sample, shape),
        timestep: new ort.Tensor('int64', BigInt64Array.of(BigInt(t)), [1]),
        encoder_hidden_states: new ort.Tensor('float32', f32(hidden), hidden.dims),
        timestep_cond: cond,
      })
      ;({ denoised, sample } = lcmStep(sample, f32(out.out_sample), t, times[i + 1], alphas, noise))
      onStep?.(i + 1, times.length + 1)
    }
    const latents = new Float32Array(n)
    for (let i = 0; i < n; i++) latents[i] = denoised[i] / LCM.vaeScale
    const image = await s.vae.run({ latent_sample: new ort.Tensor('float32', latents, shape) })
    onStep?.(times.length + 1, times.length + 1)
    return toRgb(f32(image.sample), image.sample.dims)
  }
  return {
    paint,
    dispose: async () => {
      await Promise.all(Object.values(s).map((x: OrtSession) => x.release?.()))
    },
  }
}

/** The decoder's picture (channels first, in [-1, 1]) as RGB bytes. */
export const toRgb = (data: Float32Array, dims: readonly number[]): LcmPicture => {
  const [, channels, height, width] = dims
  if (channels !== 3) throw new Error('not a picture')
  const plane = width * height
  const rgb = new Uint8ClampedArray(plane * 3)
  for (let p = 0; p < plane; p++)
    for (let c = 0; c < 3; c++) rgb[p * 3 + c] = Math.round(((data[c * plane + p] + 1) / 2) * 255)
  return { rgb, width, height }
}
