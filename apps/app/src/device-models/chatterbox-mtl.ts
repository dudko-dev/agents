import type { Ort, OrtSession, OrtTensor } from './nemo.ts'

/**
 * Chatterbox Multilingual V3 (Resemble AI, MIT) run on onnxruntime-web ITSELF - the app's own
 * loop, written from Resemble AI's `chatterbox` code (MIT: `mtl_tts.py`, `t3.py`) and the ONNX
 * card (Masterx's export, the graph contract of onnx-community's V2). transformers.js 4.3.2 runs
 * only the English checkpoint and has no classifier-free guidance. The parts:
 *
 * - `speech`: the person's clip (24 kHz) → the conditioning (`audio_features`), its speech tokens
 *   and the speaker (`speaker_embeddings`, `speaker_features`) - read once per voice;
 * - `embed`: text and speech ids → their embeddings (with their learned positions, and the
 *   exaggeration on its own token);
 * - `lm`: the Llama backbone with its KV cache → the speech tokens' logits (8194);
 * - `decoder`: the speech tokens (the clip's, then the new ones) and the speaker → 24 kHz.
 *
 * As the reference: the text normalised (`chatterboxPunc`) and tokenized as `[<lang>]text`, then
 * the exaggeration token, `<s>`, the text, `</s>` and two start-of-speech tokens; TWO rows -
 * the conditional one, and the unconditional one whose text embeddings are zero but for their
 * positions (`text_emb[1].zero_()` before the positions are added) - one batch through the model;
 * per token `cond + 0.5 × (cond - uncond)`, the repetition penalty over the tokens written,
 * temperature 0.8, min-p 0.05, until the stop token. The reference's attention-based stop
 * (its `AlignmentStreamAnalyzer`, which reads attention maps the ONNX graph does not give) is
 * not here: with its penalty of 2 the speech ran on past the text (measured: 6.6-11 s for a 3.5 s
 * sentence), so the penalty is the ONNX card's validated 1.2 (stopped on time in 6 of 6 runs), and
 * a bound on the tokens by the text's length remains. The last token's samples are dropped
 * (V3's own runtime: `wav[:(n-1)*960]`). Pure but for the runtime, the sessions and the random
 * numbers handed in; the same code ran on onnxruntime-node against the pinned weights
 * (`tests/device-chatterbox-mtl.test.ts`).
 */

export const CBM = {
  bos: 255,
  eos: 0,
  startSpeech: 6_561,
  stopSpeech: 6_562,
  exaggerationToken: 6_563,
  layers: 30,
  kvHeads: 16,
  headDim: 64,
  hidden: 1_024,
  vocab: 8_194,
  exaggeration: 0.5,
  cfg: 0.5,
  temperature: 0.8,
  penalty: 1.2,
  minP: 0.05,
  samplesPerToken: 960,
  rate: 24_000,
} as const

/**
 * The languages it reads with no text front-end of its own: Hebrew is left out (poor, its card),
 * Chinese and Japanese too (they need the reference's Cangjie / kana conversion - no front-end
 * here; without it their text is mostly unknown tokens). Korean goes through the tokenizer's NFKD.
 */
export const CBM_LANGUAGES = [
  'en',
  'ar',
  'da',
  'de',
  'el',
  'es',
  'fi',
  'fr',
  'hi',
  'it',
  'ko',
  'ms',
  'nl',
  'no',
  'pl',
  'pt',
  'ru',
  'sv',
  'sw',
  'tr',
] as const

/** The model's prompt around the text's ids (the template of its `tokenizer.json`). */
export const cbmPrompt = (text: readonly number[]): number[] => [
  CBM.exaggerationToken,
  CBM.bos,
  ...text,
  CBM.eos,
  CBM.startSpeech,
  CBM.startSpeech,
]

/** At most this many speech tokens a piece (25 a second): by the text's length, and 40 s. */
export const cbmMaxTokens = (chars: number): number => Math.min(1_000, 60 + Math.max(0, chars) * 4)

/** The reference's `punc_norm`: a capital first, single spaces, plain punctuation, an end mark. */
export const chatterboxPunc = (text: string): string => {
  let t = text.split(/\s+/).filter(Boolean).join(' ')
  if (!t) return t
  if (t[0] !== t[0].toUpperCase()) t = t[0].toUpperCase() + t.slice(1)
  const pairs: [string, string][] = [
    ['...', ', '],
    ['…', ', '],
    [':', ','],
    [' - ', ', '],
    [';', ', '],
    ['—', '-'],
    ['–', '-'],
    [' ,', ','],
    ['“', '"'],
    ['”', '"'],
    ['‘', "'"],
    ['’', "'"],
  ]
  for (const [a, b] of pairs) t = t.split(a).join(b)
  t = t.replace(/ +$/, '')
  if (!['.', '!', '?', '-', ',', '、', '，', '。', '？', '！'].some((p) => t.endsWith(p))) t += '.'
  return t
}

/**
 * Each id's position as the embedding graph counts it (transformers.js' rule for this export): a
 * text id its place among the text ids, a start-of-speech (or later) id 0.
 */
export const cbmPositions = (ids: readonly number[]): number[] => {
  let p = 0
  return ids.map((id) => (id >= CBM.startSpeech ? 0 : p++))
}

/**
 * One row of an initializer of an ONNX graph whose weights are in its external data: the graph
 * (protobuf) read for the tensor's `name`, its dims and its `offset` / `length` in the data - a
 * float32 table, row `r` returned. Only what this needs of the format: ModelProto.graph (7) →
 * GraphProto.initializer (5) → TensorProto dims (1), name (8), external_data (13).
 */
export const externalTable = (
  graph: Uint8Array,
  data: Uint8Array,
  name: string,
): { rows: number; width: number; row(r: number): Float32Array } => {
  let i = 0
  const varint = (end: number) => {
    let v = 0
    let s = 1
    for (;;) {
      if (i >= end) throw new Error('truncated graph')
      const b = graph[i++]
      v += (b & 127) * s
      s *= 128
      if (!(b & 128)) return v
    }
  }
  const text = (a: number, b: number) => new TextDecoder().decode(graph.subarray(a, b))
  // Every length-delimited field of a message between [a, b): its number and its span.
  const fields = (
    a: number,
    b: number,
    each: (f: number, s: number, e: number, v: number) => void,
  ) => {
    i = a
    while (i < b) {
      const key = varint(b)
      const f = Math.floor(key / 8)
      const w = key & 7
      if (w === 0) each(f, -1, -1, varint(b))
      else if (w === 2) {
        const len = varint(b)
        const s = i
        i += len
        each(f, s, s + len, len)
      } else if (w === 5) i += 4
      else if (w === 1) i += 8
      else throw new Error('unexpected wire type')
    }
  }
  let found: { dims: number[]; offset: number; length: number } | undefined
  fields(0, graph.length, (f, s, e) => {
    if (f !== 7 || s < 0 || found) return
    const at = i
    fields(s, e, (g, gs, ge) => {
      if (g !== 5 || gs < 0 || found) return
      const back = i
      let tname = ''
      const dims: number[] = []
      const ext: Record<string, string> = {}
      fields(gs, ge, (t, ts, te, v) => {
        if (t === 8 && ts >= 0) tname = text(ts, te)
        else if (t === 1 && ts < 0) dims.push(v)
        else if (t === 1 && ts >= 0) {
          const k = i
          i = ts
          while (i < te) dims.push(varint(te))
          i = k
        } else if (t === 13 && ts >= 0) {
          const k = i
          let key = ''
          let value = ''
          fields(ts, te, (x, xs, xe) => {
            if (x === 1) key = text(xs, xe)
            if (x === 2) value = text(xs, xe)
          })
          ext[key] = value
          i = k
        }
      })
      i = back
      if (tname === name)
        found = { dims, offset: Number(ext.offset ?? 0), length: Number(ext.length ?? 0) }
    })
    i = at
  })
  if (!found || found.dims.length !== 2) throw new Error(`no table ${name}`)
  const [rows, width] = found.dims
  if (found.length !== rows * width * 4 || found.offset + found.length > data.byteLength)
    throw new Error(`table ${name} out of its data`)
  const base = data.byteOffset + found.offset
  return {
    rows,
    width,
    row: (r) => {
      if (!(r >= 0 && r < rows)) throw new Error('row out of the table')
      return new Float32Array(data.buffer.slice(base + r * width * 4, base + (r + 1) * width * 4))
    },
  }
}

/**
 * The next token (pure but for `random`): classifier-free guidance, the repetition penalty over
 * the tokens written, temperature, min-p (the tokens under `minP` × the best's probability out),
 * then a draw.
 */
export const cbmSample = (
  cond: ArrayLike<number>,
  uncond: ArrayLike<number>,
  seen: ReadonlySet<number>,
  random: () => number,
  o: { cfg: number; penalty: number; temperature: number; minP: number } = CBM,
): number => {
  const n = cond.length
  const z = new Float64Array(n)
  for (let k = 0; k < n; k++) {
    let v = cond[k] + o.cfg * (cond[k] - uncond[k])
    if (seen.has(k)) v = v > 0 ? v / o.penalty : v * o.penalty
    z[k] = v / o.temperature
  }
  // A token the graph rules out (-Infinity: in the guidance, -∞ - -∞ is NaN) is never drawn.
  let best = -1
  for (let k = 0; k < n; k++) if (Number.isFinite(z[k]) && (best < 0 || z[k] > z[best])) best = k
  if (best < 0) throw new Error('nothing to sample')
  const p = new Float64Array(n)
  // min-p: relative to the best token's probability (1 here, before normalising).
  let kept = 0
  for (let k = 0; k < n; k++) {
    const q = Number.isFinite(z[k]) ? Math.exp(z[k] - z[best]) : 0
    p[k] = q < o.minP ? 0 : q
    kept += p[k]
  }
  let r = random() * kept
  for (let k = 0; k < n; k++) {
    r -= p[k]
    if (p[k] > 0 && r <= 0) return k
  }
  return best
}

/** The sessions of the model, by their part. */
export interface CbmSessions {
  speech: OrtSession
  embed: OrtSession
  lm: OrtSession
  decoder: OrtSession
}

/** A voice read from a clip: the speech encoder's four outputs. */
export interface CbmVoice {
  features: OrtTensor
  tokens: OrtTensor
  embedding: OrtTensor
  speaker: OrtTensor
}

const f32 = (t: OrtTensor): Float32Array =>
  t.data instanceof Float32Array ? t.data : Float32Array.from(t.data as ArrayLike<number>)

const i64 = (ids: readonly number[]) => BigInt64Array.from(ids, (x) => BigInt(x))

/**
 * The speaker of Chatterbox Multilingual over its sessions: `voice(clip)` reads a clip once,
 * `speak(text, language, voice)` reads a piece in that voice → 24 kHz samples.
 */
export const loadChatterboxMtl = (
  ort: Ort,
  s: CbmSessions,
  tokenize: (text: string) => number[],
  textPosition: (p: number) => Float32Array,
  random: () => number = Math.random,
) => {
  const H = CBM.hidden
  const embed = async (ids: number[], positions: number[], rows = 1) => {
    const n = ids.length / rows
    const out = await s.embed.run({
      input_ids: new ort.Tensor('int64', i64(ids), [rows, n]),
      position_ids: new ort.Tensor('int64', i64(positions), [rows, n]),
      exaggeration: new ort.Tensor('float32', new Float32Array(rows).fill(CBM.exaggeration), [
        rows,
      ]),
    })
    return f32(out.inputs_embeds)
  }
  const voice = async (clip: Float32Array): Promise<CbmVoice> => {
    const o = await s.speech.run({
      audio_values: new ort.Tensor('float32', clip, [1, clip.length]),
    })
    return {
      features: o.audio_features,
      tokens: o.audio_tokens,
      embedding: o.speaker_embeddings,
      speaker: o.speaker_features,
    }
  }
  const speak = async (text: string, language: string, v: CbmVoice): Promise<Float32Array> => {
    if (!(CBM_LANGUAGES as readonly string[]).includes(language))
      throw new Error('not a language of this model')
    // The template its tokenizer names (exaggeration, `<s>`, the text, `</s>`, two starts of
    // speech) written here: those ids are outside the tokenizer's own vocabulary.
    const ids = cbmPrompt(tokenize(`[${language}]${chatterboxPunc(text)}`))
    const positions = cbmPositions(ids)
    const textE = await embed(ids, positions)
    // The unconditional row: the text ids' embeddings zero but for their learned positions; the
    // exaggeration and the start-of-speech tokens as they are.
    const unE = textE.slice()
    ids.forEach((id, k) => {
      if (id < CBM.startSpeech) unE.set(textPosition(positions[k]), k * H)
    })
    const cond = f32(v.features)
    const c = cond.length / H
    const len = c + ids.length
    const both = new Float32Array(2 * len * H)
    both.set(cond, 0)
    both.set(textE, c * H)
    both.set(cond, len * H)
    both.set(unE, (len + c) * H)
    let past: Record<string, unknown> = {}
    for (let l = 0; l < CBM.layers; l++)
      for (const kv of ['key', 'value'])
        past[`past_key_values.${l}.${kv}`] = new ort.Tensor('float32', new Float32Array(0), [
          2,
          CBM.kvHeads,
          0,
          CBM.headDim,
        ])
    let total = 0
    const step = async (e: Float32Array, rows: number) => {
      total += rows
      const out = await s.lm.run({
        inputs_embeds: new ort.Tensor('float32', e, [2, rows, H]),
        attention_mask: new ort.Tensor('int64', new BigInt64Array(2 * total).fill(1n), [2, total]),
        ...past,
      })
      const next: Record<string, unknown> = {}
      for (let l = 0; l < CBM.layers; l++)
        for (const kv of ['key', 'value'])
          next[`past_key_values.${l}.${kv}`] = out[`present.${l}.${kv}`]
      past = next
      const logits = f32(out.logits)
      const V = CBM.vocab
      return {
        cond: logits.subarray((rows - 1) * V, rows * V),
        uncond: logits.subarray((2 * rows - 1) * V, 2 * rows * V),
      }
    }
    let l = await step(both, len)
    const written: number[] = []
    const seen = new Set<number>([CBM.startSpeech])
    const most = cbmMaxTokens(text.length)
    while (written.length < most) {
      const token = cbmSample(l.cond, l.uncond, seen, random)
      if (token === CBM.stopSpeech) break
      written.push(token)
      seen.add(token)
      // The token's position: its place after the last start-of-speech token.
      const e = await embed([token, token], [written.length, written.length], 2)
      l = await step(e, 1)
    }
    if (written.length === 0) throw new Error('no speech')
    const prompt = [...(v.tokens.data as BigInt64Array)].map(Number)
    const tokens = [...prompt, ...written]
    const { waveform } = await s.decoder.run({
      speech_tokens: new ort.Tensor('int64', i64(tokens), [1, tokens.length]),
      speaker_embeddings: v.embedding,
      speaker_features: v.speaker,
    })
    const wave = f32(waveform)
    return wave.slice(0, Math.max(0, wave.length - CBM.samplesPerToken))
  }
  return {
    voice,
    speak,
    dispose: async () => {
      await Promise.all(Object.values(s).map((x: OrtSession) => x.release?.()))
    },
  }
}
