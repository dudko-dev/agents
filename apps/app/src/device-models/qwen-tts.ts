import type { Ort, OrtSession, OrtTensor } from './nemo.ts'
import type { SaidAudio, Sayer } from './tts.ts'

/**
 * Qwen3-TTS 12 Hz 0.6B CustomVoice (Qwen, Apache-2.0) run on onnxruntime-web ITSELF - the app's own
 * loop, written from the model's reference code (`qwen_tts`, Apache-2.0) and its ONNX card; no
 * other app's code. transformers.js 4.3.2 has no class for it. The parts (danyalmalik's split for
 * the WebGPU backend, Apache-2.0, the files the catalogue pins):
 *
 * - `text`: a text id → its projected embedding (the talker's text embedding and text projection,
 *   precomputed per id);
 * - `codec`: one stacked table - the talker's codec embedding (rows 0-3071) and the code
 *   predictor's 15 codebook embeddings (`3072 + (j - 1) × 2048 + code`);
 * - `talker`: the 28-layer talker with its KV cache - `inputs_embeds` in, the logits of codebook 0
 *   (3072 codec ids) and its hidden state out;
 * - `predictor`: the 5-layer code predictor, a fresh cache each frame - fed the talker's hidden
 *   state and codebook 0's embedding, then one codebook's embedding a step; its logits are the 15
 *   heads side by side (2048 columns each);
 * - `decoder`: the speech decoder (Qwen3-TTS-Tokenizer-12Hz) - the 16 codebooks of every frame →
 *   24 kHz samples, 1920 a frame.
 *
 * The prompt is the reference's "non-streaming" CustomVoice prompt (its default): the role tokens,
 * the codec prefix (think, think-bos, the language, think-eos, the speaker, pad, bos) over
 * tts-pad / tts-bos, every text token (and tts-eos) over codec pad, then tts-pad over codec bos.
 * A frame: codebook 0 sampled from the talker (temperature 0.9, top-k 50, repetition penalty 1.05,
 * the ids 2048-3071 masked but the stop code, no stop in the first two frames), codebooks 1-15
 * from the code predictor (temperature 0.9, top-k 50); the next talker input is the sum of the 16
 * codes' embeddings plus tts-pad. Pure but for the runtime and the sessions handed in, so the
 * tests run it on fake sessions; the same code ran on onnxruntime-node against the pinned weights
 * (`tests/device-qwen-tts.test.ts` says what).
 */

/** The model's ids and shapes (its `config.json` at the pinned commit). */
export const QWEN_TTS = {
  hidden: 1_024,
  kvHeads: 8,
  headDim: 128,
  talkerLayers: 28,
  predictorLayers: 5,
  codebooks: 16,
  /** Codebook 0's ids (the talker's vocabulary); 2048 and up are control ids. */
  talkerVocab: 3_072,
  codes: 2_048,
  imStart: 151_644,
  imEnd: 151_645,
  assistant: 77_091,
  ttsPad: 151_671,
  ttsBos: 151_672,
  ttsEos: 151_673,
  codecPad: 2_148,
  codecBos: 2_149,
  codecEos: 2_150,
  think: 2_154,
  nothink: 2_155,
  thinkBos: 2_156,
  thinkEos: 2_157,
  rate: 24_000,
  samplesPerFrame: 1_920,
} as const

/** Its nine speakers (the voices Settings lists), each a codec id. */
export const QWEN_SPEAKERS: Readonly<Record<string, number>> = {
  ryan: 3_061,
  aiden: 2_861,
  vivian: 3_065,
  serena: 3_066,
  uncle_fu: 3_010,
  dylan: 2_878,
  eric: 2_875,
  ono_anna: 2_873,
  sohee: 2_864,
}

/** The two that speak a Chinese dialect when they read Chinese (its `spk_is_dialect`). */
const DIALECT: Readonly<Record<string, number>> = {
  dylan: 2_074, // Beijing
  eric: 2_062, // Sichuan
}

/** Its ten languages (ISO 639-1) → their codec ids. */
export const QWEN_LANGUAGES: Readonly<Record<string, number>> = {
  zh: 2_055,
  en: 2_050,
  de: 2_053,
  it: 2_070,
  pt: 2_071,
  es: 2_054,
  ja: 2_058,
  ko: 2_064,
  fr: 2_061,
  ru: 2_069,
}

/** The native language of each speaker (said in Settings beside the name). */
export const QWEN_SPEAKER_LANGUAGE: Readonly<Record<string, string>> = {
  ryan: 'en',
  aiden: 'en',
  vivian: 'zh',
  serena: 'zh',
  uncle_fu: 'zh',
  dylan: 'zh',
  eric: 'zh',
  ono_anna: 'ja',
  sohee: 'ko',
}

/** Sampling as its `generation_config.json`: the talker's and the code predictor's alike. */
export const QWEN_SAMPLING = { temperature: 0.9, topK: 50, penalty: 1.05, minFrames: 2 } as const

/**
 * At most this many frames (80 ms each) a piece: 60 s of speech - a piece is at most
 * `SAY_MAX_CHARS`, far less; a run that never stops is cut here.
 */
export const QWEN_MAX_FRAMES = 750

/** The decoder in chunks of frames with this much left context (its card: causal, 72 frames). */
export const QWEN_DECODE_CHUNK = 300
export const QWEN_DECODE_CONTEXT = 25

/**
 * The codec prefix of the prompt: (no)think, think-bos, the language (absent: none - "auto"),
 * think-eos, the speaker, pad, bos. A dialect speaker reading Chinese takes the dialect's id, as
 * the reference does.
 */
export const qwenCodecPrefix = (speaker: string, language: string | undefined): number[] => {
  const spk = QWEN_SPEAKERS[speaker]
  if (spk === undefined) throw new Error('not a speaker of this model')
  let lang = language ? QWEN_LANGUAGES[language] : undefined
  if ((lang === undefined || language === 'zh') && DIALECT[speaker] !== undefined)
    lang = DIALECT[speaker]
  const q = QWEN_TTS
  const think =
    lang === undefined
      ? [q.nothink, q.thinkBos, q.thinkEos]
      : [q.think, q.thinkBos, lang, q.thinkEos]
  return [...think, spk, q.codecPad, q.codecBos]
}

/**
 * The prompt as rows of (text id, codec id) whose embeddings are summed - a text id of -1 is no
 * text, a codec id of -1 no codec. `role` are the ids of `<|im_start|>assistant\n`, `text` the
 * text's own.
 */
export const qwenPrompt = (
  role: readonly number[],
  text: readonly number[],
  prefix: readonly number[],
): [number, number][] => {
  const q = QWEN_TTS
  const rows: [number, number][] = role.map((id) => [id, -1])
  // tts-pad over the prefix but its last two, tts-bos over the one before last (pad).
  for (let i = 0; i < prefix.length - 1; i++)
    rows.push([i < prefix.length - 2 ? q.ttsPad : q.ttsBos, prefix[i]])
  for (const id of text) rows.push([id, q.codecPad])
  rows.push([q.ttsEos, q.codecPad])
  rows.push([q.ttsPad, prefix[prefix.length - 1]])
  return rows
}

/** The id of the code predictor's codebook `j` (1-15) for `code` in the stacked table. */
export const codebookId = (j: number, code: number): number =>
  QWEN_TTS.talkerVocab + (j - 1) * QWEN_TTS.codes + code

/**
 * One id sampled from `logits[from, to)` (pure but for `random`): the ids in `masked` left out,
 * the repetition penalty on the ids in `seen` (a positive logit divided by it, a negative one
 * multiplied - as Hugging Face's), temperature, then the `topK` best by their softmax.
 */
export const sampleTopK = (
  logits: ArrayLike<number>,
  from: number,
  to: number,
  o: {
    temperature: number
    topK: number
    penalty?: number
    seen?: ReadonlySet<number>
    masked?: (id: number) => boolean
  },
  random: () => number,
): number => {
  const scored: [number, number][] = []
  for (let id = 0; id < to - from; id++) {
    if (o.masked?.(id)) continue
    let v = logits[from + id]
    if (!Number.isFinite(v)) continue
    if (o.penalty && o.seen?.has(id)) v = v > 0 ? v / o.penalty : v * o.penalty
    scored.push([id, v / o.temperature])
  }
  if (scored.length === 0) throw new Error('nothing to sample')
  scored.sort((a, b) => b[1] - a[1])
  const top = scored.slice(0, Math.max(1, o.topK))
  const max = top[0][1]
  const weights = top.map(([, v]) => Math.exp(v - max))
  let r = random() * weights.reduce((a, b) => a + b, 0)
  for (let i = 0; i < top.length; i++) {
    r -= weights[i]
    if (r <= 0) return top[i][0]
  }
  return top[top.length - 1][0]
}

/** The sessions of the model, by their part. */
export interface QwenTtsSessions {
  text: OrtSession
  codec: OrtSession
  talker: OrtSession
  predictor: OrtSession
  decoder: OrtSession
}

/** The tokenizer: a string (its special tokens read as such) → its ids. */
export type QwenTokenize = (text: string) => number[]

const f32 = (t: OrtTensor): Float32Array =>
  t.data instanceof Float32Array ? t.data : Float32Array.from(t.data as ArrayLike<number>)

const ids64 = (ids: readonly number[]) => BigInt64Array.from(ids, (i) => BigInt(i))

/** A decoder with a KV cache (the talker, the code predictor): one call at a time. */
const decoderOf = (ort: Ort, session: OrtSession, layers: number) => {
  const q = QWEN_TTS
  let past: Record<string, unknown> = {}
  let length = 0
  const reset = () => {
    past = {}
    for (let l = 0; l < layers; l++)
      for (const kv of ['key', 'value'])
        past[`past_key_values.${l}.${kv}`] = new ort.Tensor('float32', new Float32Array(0), [
          1,
          q.kvHeads,
          0,
          q.headDim,
        ])
    length = 0
  }
  reset()
  return {
    reset,
    /** `rows` embeddings (hidden-wide each) → the last row's logits and hidden state. */
    step: async (embeds: Float32Array, rows: number) => {
      length += rows
      const out = await session.run({
        inputs_embeds: new ort.Tensor('float32', embeds, [1, rows, q.hidden]),
        attention_mask: new ort.Tensor('int64', new BigInt64Array(length).fill(1n), [1, length]),
        ...past,
      })
      const next: Record<string, unknown> = {}
      for (let l = 0; l < layers; l++)
        for (const kv of ['key', 'value'])
          next[`past_key_values.${l}.${kv}`] = out[`present.${l}.${kv}`]
      past = next
      const logits = out.logits
      const width = logits.dims[logits.dims.length - 1]
      const all = f32(logits)
      const hidden = f32(out.hidden_states)
      return {
        logits: all.subarray(all.length - width),
        hidden: hidden.slice(hidden.length - q.hidden),
      }
    },
  }
}

/** Embeddings of ids by a table (`text` or `codec`): `[ids.length × hidden]`. */
const embed = async (ort: Ort, table: OrtSession, ids: readonly number[]): Promise<Float32Array> =>
  f32((await table.run({ ids: new ort.Tensor('int64', ids64(ids), [1, ids.length]) })).embeds)

/**
 * The frames' codes → samples: in chunks of `QWEN_DECODE_CHUNK` frames, each after the first
 * given `QWEN_DECODE_CONTEXT` frames before it and their samples dropped (the decoder is causal).
 */
export const decodeFrames = async (
  ort: Ort,
  decoder: OrtSession,
  frames: readonly (readonly number[])[],
): Promise<Float32Array> => {
  const q = QWEN_TTS
  const out = new Float32Array(frames.length * q.samplesPerFrame)
  for (let start = 0; start < frames.length; start += QWEN_DECODE_CHUNK) {
    const from = Math.max(0, start - QWEN_DECODE_CONTEXT)
    const end = Math.min(frames.length, start + QWEN_DECODE_CHUNK)
    const n = end - from
    const codes = new BigInt64Array(q.codebooks * n)
    for (let t = 0; t < n; t++)
      for (let c = 0; c < q.codebooks; c++) codes[c * n + t] = BigInt(frames[from + t][c])
    const audio = f32(
      (await decoder.run({ codes: new ort.Tensor('int64', codes, [1, q.codebooks, n]) })).audio,
    )
    const skip = (start - from) * q.samplesPerFrame
    out.set(
      audio.subarray(skip, skip + (end - start) * q.samplesPerFrame),
      start * q.samplesPerFrame,
    )
  }
  return out
}

/**
 * The speaker of Qwen3-TTS over its sessions: `say(text, voice, language, name)` reads a piece in
 * the speaker `name` (one of `QWEN_SPEAKERS`; `voice` - a preset's numbers - is not used), in the
 * language given when it has it, else letting the model tell ("auto").
 */
export const loadQwenTts = (
  ort: Ort,
  s: QwenTtsSessions,
  tokenize: QwenTokenize,
  random: () => number = Math.random,
): Sayer => {
  const q = QWEN_TTS
  const talker = decoderOf(ort, s.talker, q.talkerLayers)
  const predictor = decoderOf(ort, s.predictor, q.predictorLayers)
  const say = async (text: string, name: string, language?: string): Promise<SaidAudio> => {
    const prefix = qwenCodecPrefix(
      name,
      language && QWEN_LANGUAGES[language] ? language : undefined,
    )
    // As the reference: the whole assistant turn tokenized, the role its first 3 ids, the text
    // what lies between them and the 5 of the end and the next turn's start.
    const all = tokenize(`<|im_start|>assistant\n${text}<|im_end|>\n<|im_start|>assistant\n`)
    if (all.length < 9 || all[0] !== q.imStart) throw new Error('not the expected prompt')
    const rows = qwenPrompt(all.slice(0, 3), all.slice(3, -5), prefix)
    const textIds = rows.map(([t]) => t).filter((t) => t >= 0)
    const codecIds = rows.map(([, c]) => c).filter((c) => c >= 0)
    const [textE, codecE, padE] = await Promise.all([
      embed(ort, s.text, textIds),
      embed(ort, s.codec, codecIds),
      embed(ort, s.text, [q.ttsPad]),
    ])
    const prompt = new Float32Array(rows.length * q.hidden)
    let ti = 0
    let ci = 0
    rows.forEach(([t, c], r) => {
      const row = prompt.subarray(r * q.hidden, (r + 1) * q.hidden)
      if (t >= 0) row.set(textE.subarray(ti * q.hidden, ++ti * q.hidden))
      if (c >= 0) {
        const e = codecE.subarray(ci * q.hidden, ++ci * q.hidden)
        for (let i = 0; i < q.hidden; i++) row[i] += e[i]
      }
    })
    talker.reset()
    let { logits, hidden } = await talker.step(prompt, rows.length)
    const frames: number[][] = []
    const seen = new Set<number>()
    while (frames.length < QWEN_MAX_FRAMES) {
      const early = frames.length < QWEN_SAMPLING.minFrames
      const code0 = sampleTopK(
        logits,
        0,
        q.talkerVocab,
        {
          ...QWEN_SAMPLING,
          seen,
          masked: (id) => id >= q.codes && (id !== q.codecEos || early),
        },
        random,
      )
      if (code0 === q.codecEos) break
      seen.add(code0)
      // Codebooks 1-15 from the code predictor, a fresh cache each frame.
      predictor.reset()
      const first = new Float32Array(2 * q.hidden)
      first.set(hidden)
      first.set(await embed(ort, s.codec, [code0]), q.hidden)
      let p = await predictor.step(first, 2)
      const codes = [code0]
      for (let j = 1; j < q.codebooks; j++) {
        const code = sampleTopK(
          p.logits,
          (j - 1) * q.codes,
          j * q.codes,
          { temperature: QWEN_SAMPLING.temperature, topK: QWEN_SAMPLING.topK },
          random,
        )
        codes.push(code)
        if (j < q.codebooks - 1)
          p = await predictor.step(await embed(ort, s.codec, [codebookId(j, code)]), 1)
      }
      frames.push(codes)
      // The next input: the 16 codes' embeddings summed, plus tts-pad.
      const e = await embed(ort, s.codec, [
        code0,
        ...codes.slice(1).map((c, i) => codebookId(i + 1, c)),
      ])
      const next = padE.slice()
      for (let r = 0; r < q.codebooks; r++)
        for (let i = 0; i < q.hidden; i++) next[i] += e[r * q.hidden + i]
      ;({ logits, hidden } = await talker.step(next, 1))
    }
    if (frames.length === 0) throw new Error('no speech')
    return { audio: await decodeFrames(ort, s.decoder, frames), rate: q.rate }
  }
  return {
    say: (text, _voice, language, name) => say(text, name ?? '', language),
    dispose: async () => {
      await Promise.all(Object.values(s).map((x: OrtSession) => x.release?.()))
    },
  }
}
