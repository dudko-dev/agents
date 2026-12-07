import type { Ort, OrtSession, OrtTensor } from './nemo.ts'
import type { SaidAudio, Sayer } from './tts.ts'

/**
 * VoxCPM2 (OpenBMB, Apache-2.0) run on onnxruntime-web ITSELF - the app's own loop, written from
 * its ONNX card (danyalmalik's split, Apache-2.0: "Generation (VoxCPM2Model._inference, no
 * reference voice)") and the model's own card (OpenBMB's: voice design by a description in
 * parentheses before the text); no other app's code. transformers.js 4.3.2 has no class for it.
 * It writes continuous audio latents - a patch of four 40 ms frames at a time, no audio tokens -
 * and its AudioVAE makes 48 kHz samples of them. The parts (the files the catalogue pins):
 *
 * - `text`: text ids → embeddings (2048 wide);
 * - `base`: MiniCPM-4, 28 layers, with its KV cache (positions continue from the cache) →
 *   its hidden state after the final norm;
 * - `bridge`: the base's hidden state, a patch's embedding and whether the row is audio → the
 *   DiT's condition (`lm_hidden`), the residual LM's input and the stop head's logits;
 * - `residual`: the 8-layer residual LM (no RoPE), with its KV cache;
 * - `encoder`: a patch (4 frames × 64) → its embedding;
 * - `dit`: one Euler step of the local DiT (classifier-free guidance with CFG-zero* inside);
 * - `vae`: the latents of every frame → 48 kHz samples, 1920 a frame.
 *
 * Pure but for the runtime and the sessions handed in, so the tests run it on fake sessions; the
 * same code ran on onnxruntime-node against the pinned weights (`tests/device-voxcpm.test.ts`
 * says what).
 */

/** Its shapes and ids (its `config.json` and card at the pinned commit). */
export const VOXCPM = {
  hidden: 2_048,
  baseLayers: 28,
  residualLayers: 8,
  kvHeads: 2,
  headDim: 128,
  /** A latent frame's numbers, and frames a patch. */
  feat: 64,
  patch: 4,
  /** `<|audio_start|>`: the text's end, where speech begins. */
  audioStart: 101,
  rate: 48_000,
  samplesPerFrame: 1_920,
} as const

/** The diffusion's settings (the model card's example and the ONNX card's): 10 steps, CFG 2. */
export const VOXCPM_STEPS = 10
export const VOXCPM_CFG = 2
/** No stop before the fourth patch (`i > 2`, its reference's `min_len`). */
export const VOXCPM_MIN_PATCHES = 3

/** At most this many patches for `tokens` ids of text (its reference): 160 ms each. */
export const voxcpmMaxPatches = (tokens: number): number => Math.min(6 * tokens + 10, 2_000)

/**
 * Its voices: no preset voice ships with it - a voice is DESIGNED by a description in parentheses
 * before the text (OpenBMB's card). Named as Supertonic's are (F1, M1, …); the model makes a voice
 * of the description each time, so it may differ a little from one piece to the next (its card
 * says so).
 */
export const VOXCPM_VOICES: Readonly<Record<string, string>> = {
  F1: 'A woman, calm and clear voice, moderate pace',
  F2: 'A young woman, bright and friendly voice',
  M1: 'A man, warm and steady voice, moderate pace',
  M2: 'A middle-aged man, deep and calm voice',
}

/** The text as it is read: the voice's description in parentheses, then the text. */
export const voxcpmText = (voice: string, text: string): string => {
  const description = VOXCPM_VOICES[voice]
  if (description === undefined) throw new Error('not a voice of this model')
  // A parenthesis at its start would be read as a description: the text's own is kept apart.
  return `(${description})${text.trim()}`
}

/**
 * The timesteps of its sampler: `s` from 1 to 0 in `steps` equal steps, swayed
 * (`t = s + cos(π s / 2) − 1 + s`, its card) - pure.
 */
export const voxcpmTimes = (steps = VOXCPM_STEPS): number[] =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const s = 1 - i / steps
    return s + (Math.cos((Math.PI * s) / 2) - 1 + s)
  })

const isCjk = (c: string): boolean => {
  const p = c.codePointAt(0) ?? 0
  return (
    (p >= 0x4e00 && p <= 0x9fff) ||
    (p >= 0x3400 && p <= 0x4dbf) ||
    (p >= 0xf900 && p <= 0xfaff) ||
    (p >= 0x20000 && p <= 0x2a6df)
  )
}

/**
 * Its tokenizer's one change (`tokenization_voxcpm2.py`, its reference's
 * `mask_multichar_chinese_tokens`): a token made only of two or more Chinese characters is read as
 * its characters, one id each - the model never saw the longer ones. From the vocabulary: id →
 * the ids of its characters (only when every character has one).
 */
export const cjkSplits = (vocab: Readonly<Record<string, number>>): Map<number, number[]> => {
  const out = new Map<number, number[]>()
  for (const [token, id] of Object.entries(vocab)) {
    const chars = [...token.replaceAll('▁', '')]
    if (chars.length < 2 || !chars.every(isCjk)) continue
    const ids = chars.map((c) => vocab[c])
    if (ids.every((i) => i !== undefined)) out.set(id, ids as number[])
  }
  return out
}

/** Ids with every multi-character Chinese token split (`cjkSplits`). */
export const splitCjk = (ids: readonly number[], splits: ReadonlyMap<number, number[]>): number[] =>
  ids.flatMap((id) => splits.get(id) ?? [id])

/** The sessions of the model, by their part. */
export interface VoxCpmSessions {
  text: OrtSession
  base: OrtSession
  bridge: OrtSession
  residual: OrtSession
  encoder: OrtSession
  dit: OrtSession
  vae: OrtSession
}

/** The tokenizer: a string → its ids, no special token added (no BOS: its card). */
export type VoxCpmTokenize = (text: string) => number[]

const f32 = (t: OrtTensor): Float32Array =>
  t.data instanceof Float32Array ? t.data : Float32Array.from(t.data as ArrayLike<number>)

/** A standard normal number (Box-Muller) from `random`'s uniform ones. */
export const gaussian = (random: () => number): number => {
  const u = Math.max(random(), Number.MIN_VALUE)
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random())
}

/** A language model with a KV cache (the base, the residual): rows in, every row's hidden out. */
const lmOf = (ort: Ort, session: OrtSession, layers: number) => {
  const v = VOXCPM
  let past: Record<string, unknown> = {}
  const reset = () => {
    past = {}
    for (let l = 0; l < layers; l++)
      for (const kv of ['key', 'value'])
        past[`past_key_values.${l}.${kv}`] = new ort.Tensor('float32', new Float32Array(0), [
          1,
          v.kvHeads,
          0,
          v.headDim,
        ])
  }
  reset()
  return {
    reset,
    step: async (embeds: Float32Array, rows: number): Promise<Float32Array> => {
      const out = await session.run({
        inputs_embeds: new ort.Tensor('float32', embeds, [1, rows, v.hidden]),
        ...past,
      })
      const next: Record<string, unknown> = {}
      for (let l = 0; l < layers; l++)
        for (const kv of ['key', 'value'])
          next[`past_key_values.${l}.${kv}`] = out[`present.${l}.${kv}`]
      past = next
      return f32(out.hidden)
    },
  }
}

const lastRow = (rows: Float32Array, width: number): Float32Array => rows.slice(rows.length - width)

/**
 * One patch from the DiT: noise `[64 × 4]` brought to speech over `times` (Euler, from the second
 * step: the first has no velocity under CFG-zero*), conditioned on the LM's states and the patch
 * before. Returns the patch as `[64 × 4]` (feature-major, as the VAE takes it). Pure but for the
 * session and `random`.
 */
export const ditPatch = async (
  ort: Ort,
  dit: OrtSession,
  state: { lm: Float32Array; residual: Float32Array },
  previous: Float32Array,
  random: () => number,
  times: readonly number[] = voxcpmTimes(),
): Promise<Float32Array> => {
  const v = VOXCPM
  const x = Float32Array.from({ length: v.feat * v.patch }, () => gaussian(random))
  // The previous patch as the condition: `[4 × 64]` (frame-major).
  const cond = transposed(previous, v.feat, v.patch)
  for (let k = 1; k < times.length - 1; k++) {
    const out = await dit.run({
      x: new ort.Tensor('float32', x.slice(), [1, v.feat, v.patch]),
      lm_hidden: new ort.Tensor('float32', state.lm, [1, v.hidden]),
      residual_hidden: new ort.Tensor('float32', state.residual, [1, v.hidden]),
      cond: new ort.Tensor('float32', cond, [1, v.patch, v.feat]),
      t: new ort.Tensor('float32', Float32Array.of(times[k]), [1]),
      cfg_value: new ort.Tensor('float32', Float32Array.of(VOXCPM_CFG), []),
    })
    const vel = f32(out.v)
    const dt = times[k] - times[k + 1]
    for (let i = 0; i < x.length; i++) x[i] -= dt * vel[i]
  }
  return x
}

/** `[rows × cols]` → `[cols × rows]`. */
export const transposed = (m: Float32Array, rows: number, cols: number): Float32Array => {
  const out = new Float32Array(m.length)
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out[c * rows + r] = m[r * cols + c]
  return out
}

/** Whether the stop head says stop (`argmax == 1`) on its last row. */
export const stops = (logits: Float32Array): boolean =>
  logits[logits.length - 1] > logits[logits.length - 2]

/**
 * The speaker of VoxCPM2 over its sessions: `say(text, voice, language, name)` reads a piece in the
 * voice `name` (one of `VOXCPM_VOICES`, designed by its description; `voice` - a preset's numbers
 * - and `language` are not used: it reads its 30 languages with no tag).
 */
export const loadVoxCpm = (
  ort: Ort,
  s: VoxCpmSessions,
  tokenize: VoxCpmTokenize,
  random: () => number = Math.random,
): Sayer => {
  const v = VOXCPM
  const base = lmOf(ort, s.base, v.baseLayers)
  const residual = lmOf(ort, s.residual, v.residualLayers)
  const times = voxcpmTimes()
  const bridge = async (hidden: Float32Array, feat: Float32Array, rows: number, audio: 0 | 1) => {
    const out = await s.bridge.run({
      hidden: new ort.Tensor('float32', hidden, [1, rows, v.hidden]),
      feat_embed: new ort.Tensor('float32', feat, [1, rows, v.hidden]),
      audio_mask: new ort.Tensor('float32', new Float32Array(rows).fill(audio), [1, rows]),
    })
    return {
      lm: lastRow(f32(out.lm_hidden), v.hidden),
      residualIn: f32(out.residual_input),
      stop: f32(out.stop_logits),
    }
  }
  const say = async (text: string, name: string): Promise<SaidAudio> => {
    const ids = [...tokenize(voxcpmText(name, text)), v.audioStart]
    const max = voxcpmMaxPatches(ids.length - 1)
    base.reset()
    residual.reset()
    const embeds = f32((await s.text.run({ ids: idsTensor(ort, ids) })).embeds)
    const raw = await base.step(embeds, ids.length)
    let b = await bridge(raw, new Float32Array(raw.length), ids.length, 0)
    let res = lastRow(await residual.step(b.residualIn, ids.length), v.hidden)
    let previous: Float32Array = new Float32Array(v.feat * v.patch)
    const patches: Float32Array[] = []
    for (let i = 0; i < max; i++) {
      const patch = await ditPatch(ort, s.dit, { lm: b.lm, residual: res }, previous, random, times)
      patches.push(patch)
      if (i >= VOXCPM_MIN_PATCHES && stops(b.stop)) break
      if (i === max - 1) break
      const feats = transposed(patch, v.feat, v.patch)
      const e = f32(
        (
          await s.encoder.run({
            feats: new ort.Tensor('float32', feats, [1, 1, v.patch, v.feat]),
          })
        ).embeds,
      )
      b = await bridge(await base.step(e, 1), e, 1, 1)
      res = lastRow(await residual.step(b.residualIn, 1), v.hidden)
      previous = patch
    }
    if (patches.length === 0) throw new Error('no speech')
    return { audio: await decodeLatents(ort, s.vae, patches), rate: v.rate }
  }
  return {
    say: (text, _voice, _language, name) => say(text, name ?? ''),
    dispose: async () => {
      await Promise.all(Object.values(s).map((x: OrtSession) => x.release?.()))
    },
  }
}

const idsTensor = (ort: Ort, ids: readonly number[]) =>
  new ort.Tensor(
    'int64',
    BigInt64Array.from(ids, (i) => BigInt(i)),
    [1, ids.length],
  )

/** The patches (`[64 × 4]` each) side by side → `[64 × 4n]` latents → the VAE's samples. */
export const decodeLatents = async (
  ort: Ort,
  vae: OrtSession,
  patches: readonly Float32Array[],
): Promise<Float32Array> => {
  const v = VOXCPM
  const frames = patches.length * v.patch
  const latents = new Float32Array(v.feat * frames)
  patches.forEach((p, n) => {
    for (let d = 0; d < v.feat; d++)
      for (let f = 0; f < v.patch; f++) latents[d * frames + n * v.patch + f] = p[d * v.patch + f]
  })
  const out = await vae.run({ latents: new ort.Tensor('float32', latents, [1, v.feat, frames]) })
  return f32(out.audio).slice(0, frames * v.samplesPerFrame)
}
