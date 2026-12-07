import { fromHalfBits } from './flux.ts'
import type { Ort, OrtSession } from './nemo.ts'

/**
 * SANA-Sprint 0.6B 1024 px (NVlabs, Apache-2.0; its text encoder Gemma 2 2B IT under the Gemma
 * Terms of Use) on onnxruntime-web ITSELF - the app's own pipeline, written from diffusers'
 * `SanaSprintPipeline` and `SCMScheduler` (Apache-2.0) and the card of UtopiaIA's export for the
 * browser (Apache-2.0); no other app's code. Three graphs, each run in a worker OF ITS OWN that is
 * ended once its stage is done (as FLUX.2 klein's: onnxruntime's WebGPU backend keeps the
 * graphics memory of a session that has run):
 *
 * 1. `encode` - Gemma 2 2B (4-bit weights): its token embeddings are a table of its own, 4-bit in
 *    blocks of 32 with a 16-bit scale each (`sanaEmbeddings` reads the prompt's rows only); the
 *    prompt in lower case after the pipeline's instruction, the hidden states of the first token
 *    and of the instruction's last token onwards (`sanaKeep`) - at most 300 rows of 2304;
 * 2. `denoise` - the 0.6B transformer (16-bit math): TrigFlow consistency sampling in two steps
 *    (timesteps π/2, 1.3, 0), guidance 4.5 embedded (× 0.1, its config's `guidance_embeds_scale`);
 * 3. `decode` - the DC-AE decoder (32 × 32 × 32 latents / 0.41407 → a 1024 × 1024 picture).
 *
 * Pure but for the runtime and the sessions handed in (`tests/device-sana.test.ts` runs every stage
 * on fake sessions).
 */
export const SANA = {
  /** The picture: 1024 × 1024, a latent per 32 × 32 pixels. */
  size: 1_024,
  side: 32,
  channels: 32,
  /** Gemma 2 2B's hidden width, vocabulary and `<bos>`. */
  embedWidth: 2_304,
  vocab: 256_000,
  bos: 2,
  /** The embedding table's 4-bit blocks: 32 values a 16-bit scale. */
  block: 32,
  /** The pipeline's `max_sequence_length`: the caption's rows. */
  maxSequence: 300,
  /** `SCMScheduler`: TrigFlow, σ_data 0.5; the pipeline's two steps. */
  sigmaData: 0.5,
  maxTimestep: 1.5708,
  intermediateTimestep: 1.3,
  guidance: 4.5,
  guidanceScale: 0.1,
  /** The DC-AE's `scaling_factor`. */
  vaeScale: 0.41407,
} as const

/** The pipeline's `complex_human_instruction`, joined by new lines, before the prompt. */
export const SANA_INSTRUCTION = [
  "Given a user prompt, generate an 'Enhanced prompt' that provides detailed visual descriptions suitable for image generation. Evaluate the level of detail in the user prompt:",
  '- If the prompt is simple, focus on adding specifics about colors, shapes, sizes, textures, and spatial relationships to create vivid and concrete scenes.',
  '- If the prompt is already detailed, refine and enhance the existing details slightly without overcomplicating.',
  'Here are examples of how to transform or refine prompts:',
  '- User Prompt: A cat sleeping -> Enhanced: A small, fluffy white cat curled up in a round shape, sleeping peacefully on a warm sunny windowsill, surrounded by pots of blooming red flowers.',
  '- User Prompt: A busy city street -> Enhanced: A bustling city street scene at dusk, featuring glowing street lamps, a diverse crowd of people in colorful clothing, and a double-decker bus passing by towering glass skyscrapers.',
  'Please generate only the enhanced description for the prompt below and avoid including any additional commentary or evaluations:',
  'User Prompt: ',
].join('\n')

/**
 * The ids the encoder reads and which of its rows the caption keeps, as the pipeline: `<bos>`, the
 * instruction and the prompt (lower case, trimmed) cut at the instruction's length + 298; kept: the
 * first row and every row from the instruction's last token on (`[0] + [-299…]` of its padded
 * sequence, the padding left out - its rows are masked there).
 */
export const sanaIds = (
  tokenize: (text: string) => number[],
  prompt: string,
): { ids: number[]; keep: number[] } => {
  const head = tokenize(SANA_INSTRUCTION).length + 1
  const all = [SANA.bos, ...tokenize(SANA_INSTRUCTION + prompt.toLowerCase().trim())]
  const ids = all.slice(0, head + SANA.maxSequence - 2)
  const keep = [0]
  for (let i = head - 1; i < ids.length; i++) keep.push(i)
  return { ids, keep }
}

/** Bytes of one row of the 4-bit table, and of its scales. */
export const SANA_ROW_BYTES = SANA.embedWidth / 2
export const SANA_SCALE_BYTES = (SANA.embedWidth / SANA.block) * 2

/**
 * The rows of the 4-bit embedding table for these ids: each value `(nibble − 8) × scale` (two a
 * byte, the even column in the low nibble), a 16-bit scale per block of 32. `rowOf(id)` gives a
 * row's bytes and scales (the worker reads them from the cached files).
 */
export const sanaEmbeddings = async (
  ids: readonly number[],
  rowOf: (id: number) => Promise<{ q: Uint8Array; scales: Uint8Array }>,
): Promise<Float32Array> => {
  const w = SANA.embedWidth
  const out = new Float32Array(ids.length * w)
  for (let r = 0; r < ids.length; r++) {
    const id = ids[r]
    if (!Number.isInteger(id) || id < 0 || id >= SANA.vocab) throw new Error('not its token')
    const { q, scales } = await rowOf(id)
    if (q.length !== SANA_ROW_BYTES || scales.length !== SANA_SCALE_BYTES)
      throw new Error('not its table')
    const sv = new DataView(scales.buffer, scales.byteOffset, scales.byteLength)
    for (let c = 0; c < w; c++) {
      const byte = q[c >> 1]
      const nibble = c & 1 ? byte >> 4 : byte & 15
      const scale = fromHalfBits(sv.getUint16(Math.floor(c / SANA.block) * 2, true))
      out[r * w + c] = (nibble - 8) * scale
    }
  }
  return out
}

/** Stage 1: the caption, `[rows × 2304]` (at most 300 rows). */
export const sanaEncode = async (
  ort: Ort,
  encoder: OrtSession,
  tokenize: (text: string) => number[],
  rowOf: (id: number) => Promise<{ q: Uint8Array; scales: Uint8Array }>,
  prompt: string,
): Promise<Float32Array> => {
  const { ids, keep } = sanaIds(tokenize, prompt)
  const w = SANA.embedWidth
  const embeds = await sanaEmbeddings(ids, rowOf)
  const out = await encoder.run({
    embeds: new ort.Tensor('float32', embeds, [1, ids.length, w]),
  })
  const hidden = out.hidden?.data as Float32Array | undefined
  if (!hidden || hidden.length !== ids.length * w) throw new Error('not its states')
  const caption = new Float32Array(keep.length * w)
  keep.forEach((row, i) => caption.set(hidden.subarray(row * w, (row + 1) * w), i * w))
  return caption
}

/** The timesteps of the two steps, then the end: π/2 (its 1.5708), 1.3, 0. */
export const sanaTimesteps = (): number[] => [SANA.maxTimestep, SANA.intermediateTimestep, 0]

/** A standard normal number (Box-Muller) from `random`'s uniform ones. */
const gaussian = (random: () => number): number => {
  const u = Math.max(random(), Number.MIN_VALUE)
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random())
}

/**
 * Stage 2: noise (× σ_data) brought to latents. Per step at time `s` (next `t`): the model's
 * input `x / σ_d × √(c² + (1−c)²)` with `c = sin s / (sin s + cos s)` given as its time; its
 * output turned into the flow (`((1−2c)·in + (1−2c+2c²)·out) / √(c² + (1−c)²) × σ_d`); the
 * clean estimate `cos s · x − sin s · flow`; then `cos t · x0 + sin t · noise × σ_d` (at t = 0:
 * x0). Returns the latents `[32 × 32 × 32]`, divided by σ_d.
 */
export const sanaDenoise = async (
  ort: Ort,
  transformer: OrtSession,
  caption: Float32Array,
  random: () => number = Math.random,
  onStep?: (done: number, total: number) => void,
): Promise<Float32Array> => {
  const w = SANA.embedWidth
  const rows = caption.length / w
  if (!Number.isInteger(rows) || rows < 1 || rows > SANA.maxSequence)
    throw new Error('not its caption')
  const n = SANA.channels * SANA.side * SANA.side
  const dims = [1, SANA.channels, SANA.side, SANA.side]
  let x = Float32Array.from({ length: n }, () => gaussian(random) * SANA.sigmaData)
  const text = new ort.Tensor('float32', caption, [1, rows, w])
  const guidance = new ort.Tensor(
    'float32',
    Float32Array.of(SANA.guidance * SANA.guidanceScale),
    [1],
  )
  const times = sanaTimesteps()
  let x0 = x
  for (let k = 0; k < times.length - 1; k++) {
    const s = times[k]
    const t = times[k + 1]
    const c = Math.sin(s) / (Math.sin(s) + Math.cos(s))
    const norm = Math.sqrt(c * c + (1 - c) * (1 - c))
    const input = Float32Array.from(x, (v) => (v / SANA.sigmaData) * norm)
    const out = await transformer.run({
      latents: new ort.Tensor('float32', input, dims),
      caption: text,
      timestep: new ort.Tensor('float32', Float32Array.of(c), [1]),
      guidance,
    })
    const v = out.velocity?.data as Float32Array | undefined
    if (!v || v.length !== n) throw new Error('not its prediction')
    x0 = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      const flow =
        (((1 - 2 * c) * input[i] + (1 - 2 * c + 2 * c * c) * v[i]) / norm) * SANA.sigmaData
      x0[i] = Math.cos(s) * x[i] - Math.sin(s) * flow
    }
    if (t > 0) {
      const next = new Float32Array(n)
      for (let i = 0; i < n; i++)
        next[i] = Math.cos(t) * x0[i] + Math.sin(t) * gaussian(random) * SANA.sigmaData
      x = next
    }
    onStep?.(k + 1, times.length - 1)
  }
  return Float32Array.from(x0, (v) => v / SANA.sigmaData)
}

/** Stage 3: the latents → the picture, RGB bytes (the decoder's −1..1 mapped to 0..255). */
export const sanaDecode = async (
  ort: Ort,
  vae: OrtSession,
  latents: Float32Array,
): Promise<{ rgb: Uint8ClampedArray; width: number; height: number }> => {
  const n = SANA.channels * SANA.side * SANA.side
  if (latents.length !== n) throw new Error('not its latents')
  const out = await vae.run({
    latents: new ort.Tensor(
      'float32',
      Float32Array.from(latents, (v) => v / SANA.vaeScale),
      [1, SANA.channels, SANA.side, SANA.side],
    ),
  })
  const image = out.image
  const [, , height, width] = image?.dims ?? []
  if (height !== SANA.size || width !== SANA.size) throw new Error('not its picture')
  const data = image.data as Float32Array
  const plane = height * width
  const rgb = new Uint8ClampedArray(plane * 3)
  for (let p = 0; p < plane; p++)
    for (let c = 0; c < 3; c++) rgb[p * 3 + c] = Math.round(((data[c * plane + p] + 1) / 2) * 255)
  return { rgb, width, height }
}
