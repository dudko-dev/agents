import type { Ort, OrtSession, OrtTensor } from './nemo.ts'
import { PIECE_SECONDS, STT_RATE, type Transcriber } from './stt.ts'

/**
 * Qwen3-ASR 0.6B (Qwen, Apache-2.0) on onnxruntime-web itself - the app's own loop, written from
 * the card of rhasspy's merged export and andrewleech's export tool (Apache-2.0: the prompt, the
 * mel features, the audio tokens in place of `<|audio_pad|>`): Whisper's 128-band log-mel (no
 * padding to 30 s), the encoder → one 1024-wide row per audio token; the chat prompt with that many
 * `<|audio_pad|>` whose embeddings are the encoder's rows; the merged decoder (a KV cache and any
 * number of new positions) greedy until `<|im_end|>` / `<|endoftext|>`; the answer is
 * `language <Name><asr_text><text>` - the text after `<asr_text>`. The language is found by the model
 * itself. Pure but for the sessions, the embedding table and the features handed in
 * (`tests/device-qwen-asr.test.ts`).
 */
export const QWEN_ASR = {
  hidden: 1_024,
  layers: 28,
  kvHeads: 8,
  headDim: 128,
  vocab: 151_936,
  imStart: 151_644,
  imEnd: 151_645,
  endOfText: 151_643,
  audioStart: 151_669,
  audioEnd: 151_670,
  audioPad: 151_676,
  asrText: 151_704,
  /** `system`, `user`, `assistant` and a new line, as its tokenizer writes them. */
  system: 9_125,
  user: 882,
  assistant: 77_091,
  newline: 198,
  /** New tokens a 30-second piece may take: far more than speech says in it. */
  maxTokens: 448,
} as const

/** The prompt, the audio tokens left as `<|audio_pad|>` (their embeddings are the encoder's). */
export const qwenAsrPrompt = (audioTokens: number): number[] => {
  const Q = QWEN_ASR
  return [
    Q.imStart,
    Q.system,
    Q.newline,
    Q.imEnd,
    Q.newline,
    Q.imStart,
    Q.user,
    Q.newline,
    Q.audioStart,
    ...new Array<number>(audioTokens).fill(Q.audioPad),
    Q.audioEnd,
    Q.imEnd,
    Q.newline,
    Q.imStart,
    Q.assistant,
    Q.newline,
  ]
}

/** The transcript in what the model wrote: after `<asr_text>` (all of it when there is none). */
export const qwenAsrText = (ids: readonly number[], decode: (ids: number[]) => string): string => {
  const at = ids.indexOf(QWEN_ASR.asrText)
  return decode(at < 0 ? [...ids] : ids.slice(at + 1)).trim()
}

/** A causal additive mask for `q` new positions after `past`: 0 where it may look, −∞ after. */
export const causalMask = (q: number, past: number): Float32Array => {
  const total = past + q
  const out = new Float32Array(q * total)
  for (let i = 0; i < q; i++)
    for (let j = past + i + 1; j < total; j++) out[i * total + j] = Number.NEGATIVE_INFINITY
  return out
}

const argmax = (data: ArrayLike<number>, from: number, to: number): number => {
  let best = from
  for (let i = from + 1; i < to; i++) if (data[i]! > data[best]!) best = i
  return best - from
}

export interface QwenAsrSessions {
  encoder: OrtSession
  decoder: OrtSession
}

/**
 * The transcriber. `embed(id)` is a row of the embedding table as numbers; `features(samples)` the
 * 128-band log-mel (`[128 × frames]`, band first); `decode(ids)` the tokenizer's text.
 */
export const loadQwenAsr = (
  ort: Ort,
  s: QwenAsrSessions,
  embed: (id: number) => Float32Array,
  features: (samples: Float32Array) => Promise<{ data: Float32Array; frames: number }>,
  decode: (ids: number[]) => string,
): Transcriber => {
  const Q = QWEN_ASR
  const piece = async (samples: Float32Array): Promise<string> => {
    const f = await features(samples)
    if (f.frames < 1) return ''
    const enc = await s.encoder.run({ mel: new ort.Tensor('float32', f.data, [1, 128, f.frames]) })
    const audio = enc.audio_features
    const tokens = audio?.dims[1] ?? 0
    if (!audio || tokens < 1 || audio.data.length !== tokens * Q.hidden)
      throw new Error('not its features')
    const prompt = qwenAsrPrompt(tokens)
    const first = prompt.indexOf(Q.audioPad)
    const rows = new Float32Array(prompt.length * Q.hidden)
    prompt.forEach((id, i) => {
      if (id === Q.audioPad)
        rows.set(
          (audio.data as Float32Array).subarray((i - first) * Q.hidden, (i - first + 1) * Q.hidden),
          i * Q.hidden,
        )
      else rows.set(embed(id), i * Q.hidden)
    })
    let keys: OrtTensor = {
      data: new Float32Array(0),
      dims: [Q.layers, 1, Q.kvHeads, 0, Q.headDim],
    }
    let values: OrtTensor = keys
    let input: Float32Array = rows
    let length = prompt.length
    let past = 0
    const out: number[] = []
    while (out.length < Q.maxTokens) {
      const r = await s.decoder.run({
        input_embeds: new ort.Tensor('float32', input, [1, length, Q.hidden]),
        position_ids: new ort.Tensor(
          'int64',
          BigInt64Array.from({ length }, (_, i) => BigInt(past + i)),
          [1, length],
        ),
        attention_mask: new ort.Tensor('float32', causalMask(length, past), [
          1,
          1,
          length,
          past + length,
        ]),
        past_keys: new ort.Tensor('float32', keys.data as Float32Array, keys.dims),
        past_values: new ort.Tensor('float32', values.data as Float32Array, values.dims),
      })
      const logits = r.logits
      if (!logits || logits.dims[2] !== Q.vocab) throw new Error('not its logits')
      const next = argmax(
        logits.data as ArrayLike<number>,
        (length - 1) * Q.vocab,
        length * Q.vocab,
      )
      if (next === Q.imEnd || next === Q.endOfText) break
      out.push(next)
      past += length
      keys = r.present_keys!
      values = r.present_values!
      input = embed(next)
      length = 1
    }
    return qwenAsrText(out, decode)
  }
  return {
    // The model finds the language itself; long recordings in 30-second pieces.
    run: async (samples) => {
      const step = PIECE_SECONDS * STT_RATE
      const parts: string[] = []
      for (let at = 0; at < samples.length; at += step)
        parts.push(await piece(samples.subarray(at, at + step)))
      return parts.filter(Boolean).join(' ').trim()
    },
    dispose: async () => {
      await s.encoder.release?.()
      await s.decoder.release?.()
    },
  }
}

/** A row of the 16-bit embedding table (`[vocab × 1024]`, little-endian halves) as numbers. */
export const halfRow = (table: Uint8Array, id: number, fromHalf: (h: number) => number) => {
  if (!Number.isInteger(id) || id < 0 || id >= QWEN_ASR.vocab) throw new Error('not its token')
  const view = new DataView(
    table.buffer,
    table.byteOffset + id * QWEN_ASR.hidden * 2,
    QWEN_ASR.hidden * 2,
  )
  const row = new Float32Array(QWEN_ASR.hidden)
  for (let i = 0; i < QWEN_ASR.hidden; i++) row[i] = fromHalf(view.getUint16(i * 2, true))
  return row
}
