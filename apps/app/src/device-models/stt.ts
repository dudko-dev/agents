import type { DeviceModel, SttArch } from './models.ts'

/**
 * Speech to text in the on-device worker: how each kind of model (`DeviceModel.arch`) is built and
 * run with transformers.js 4.3.2 - the adapters. Pure apart from the runtime it is handed (`tf`),
 * so the tests run every adapter on a fake runtime, and the same code ran on the real one in Node
 * against the real (Moonshine, Parakeet) and tiny (Granite, Voxtral) models.
 *
 * - Whisper, Moonshine (and Moonshine Streaming), Parakeet CTC, Cohere Transcribe: transformers.js's own
 *   `AutomaticSpeechRecognitionPipeline` (it knows the four), built from its parts at the pinned
 *   revision. Whisper and Cohere cut long audio themselves; Moonshine (made for short pieces) and
 *   Parakeet (its attention grows with the length) get the recording in `PIECE_SECONDS` pieces.
 * - Granite Speech: no pipeline in 4.3.2 - its processor and `generate`, as its card does it,
 *   piece by piece (its context holds the audio's tokens).
 * - Voxtral Realtime: no pipeline either - its streaming `generate` fed the recording chunk by
 *   chunk, as its processor counts them, then the silence it needs to say the last words.
 */

/** The runtime, as much of it as the adapters use (transformers.js's exports). */
export type Runtime = Record<string, unknown>

export interface Transcriber {
  /** 16 kHz mono samples → the text (trimmed). `language`: what `sttLanguage` gave, if anything. */
  run(samples: Float32Array, language?: string): Promise<string>
  dispose?(): Promise<void>
}

/** Its sample rate: every model here takes 16 kHz (the page resamples to it). */
export const STT_RATE = 16_000

/** The pieces Moonshine, Parakeet and Granite are given a long recording in. */
export const PIECE_SECONDS = 30

/** The longest answer Granite may write for a piece (30 s of fast speech is about 120 words). */
export const GRANITE_MAX_TOKENS = 400

/**
 * Moonshine Streaming's frame: its audio front end reshapes the samples into 5 ms frames (80 at 16
 * kHz) and fails on a part of one (its ONNX card; checked 2026-12-07 on the pinned weights).
 */
export const MOONSHINE_FRAME = 80

/** Granite's instruction (its card's). */
export const GRANITE_PROMPT =
  '<|audio|>transcribe the speech with proper punctuation and capitalization.'

/** A recording in pieces of `seconds` (the last one shorter); an empty one is one empty piece. */
export const piecesOf = (samples: Float32Array, seconds = PIECE_SECONDS): Float32Array[] => {
  const n = seconds * STT_RATE
  if (samples.length <= n) return [samples]
  const out: Float32Array[] = []
  for (let at = 0; at < samples.length; at += n) out.push(samples.subarray(at, at + n))
  return out
}

const joined = (parts: readonly string[]) =>
  parts
    .map((p) => p.trim())
    .filter(Boolean)
    .join(' ')

interface Loadable {
  from_pretrained(repo: string, options: Record<string, unknown>): Promise<unknown>
}
type Callable = (...args: unknown[]) => Promise<unknown>

const cls = (tf: Runtime, name: string): Loadable => {
  const c = tf[name] as Loadable | undefined
  if (!c || typeof c.from_pretrained !== 'function') throw new Error(`no ${name}`)
  return c
}

/** Which of transformers.js's model classes loads it, per kind (the pipeline's or its own). */
/** (The NeMo ones and Qwen3-ASR, which transformers.js has no class for, run apart: `nemo.ts`, `qwen-asr.ts`.) */
export const MODEL_CLASS: Readonly<
  Record<Exclude<SttArch, 'parakeet-tdt' | 'canary' | 'nemotron' | 'qwen3-asr'>, string>
> = {
  whisper: 'AutoModelForSpeechSeq2Seq',
  moonshine: 'AutoModelForSpeechSeq2Seq',
  'moonshine-streaming': 'AutoModelForSpeechSeq2Seq',
  'cohere-asr': 'AutoModelForSpeechSeq2Seq',
  'parakeet-ctc': 'AutoModelForCTC',
  'granite-speech': 'GraniteSpeechForConditionalGeneration',
  'voxtral-realtime': 'VoxtralRealtimeForConditionalGeneration',
}

/**
 * Build a model's transcriber. `model` is what the model class is given (its revision, dtype and
 * per-part devices - the worker's, checked by `gate.ts`); `options` what the tokenizer and
 * processor are (the revision).
 */
export const loadTranscriber = async (
  tf: Runtime,
  m: Pick<DeviceModel, 'repo' | 'arch'>,
  options: Record<string, unknown>,
  model: Record<string, unknown>,
): Promise<Transcriber> => {
  const arch = m.arch ?? 'whisper'
  if (arch === 'parakeet-tdt' || arch === 'canary' || arch === 'nemotron' || arch === 'qwen3-asr')
    throw new Error('not a transformers.js model')
  const net = cls(tf, MODEL_CLASS[arch])
  if (arch === 'granite-speech') {
    const [processor, gen] = await Promise.all([
      cls(tf, 'AutoProcessor').from_pretrained(m.repo, options),
      net.from_pretrained(m.repo, model),
    ])
    return graniteOf(processor as GraniteProcessor, gen as Generator)
  }
  if (arch === 'voxtral-realtime') {
    const [processor, gen] = await Promise.all([
      cls(tf, 'AutoProcessor').from_pretrained(m.repo, options),
      net.from_pretrained(m.repo, model),
    ])
    return voxtralOf(processor as VoxtralProcessor, gen as Generator)
  }
  const [tokenizer, processor, built] = await Promise.all([
    cls(tf, 'AutoTokenizer').from_pretrained(m.repo, options),
    cls(tf, 'AutoProcessor').from_pretrained(m.repo, options),
    net.from_pretrained(m.repo, model),
  ])
  const Pipeline = tf.AutomaticSpeechRecognitionPipeline as new (o: Record<string, unknown>) => {
    _call?: unknown
  }
  const pipe = new Pipeline({
    task: 'automatic-speech-recognition',
    model: built,
    tokenizer,
    processor,
  }) as unknown as Callable & { dispose?: () => Promise<void> }
  const textOf = (out: unknown) => {
    const text = (out as { text?: unknown } | undefined)?.text
    return typeof text === 'string' ? text.trim() : ''
  }
  const dispose = () => pipe.dispose?.() ?? Promise.resolve()
  if (arch === 'whisper')
    return {
      run: async (samples, language) =>
        textOf(
          await pipe(samples, {
            task: 'transcribe',
            ...(language ? { language } : {}),
            chunk_length_s: 30,
            stride_length_s: 5,
          }),
        ),
      dispose,
    }
  if (arch === 'cohere-asr')
    return {
      // It cuts the recording itself (`split_audio`); its text is the language it was given.
      run: async (samples, language) =>
        textOf(await pipe(samples, { language: language ?? 'en', max_new_tokens: 1024 })),
      dispose,
    }
  // Moonshine and Parakeet CTC: English only, no language to give - a piece at a time. Moonshine
  // Streaming's front end reads 5 ms frames and refuses a part of one: each piece padded to whole
  // frames.
  const frame = arch === 'moonshine-streaming' ? MOONSHINE_FRAME : 0
  return {
    run: async (samples) => {
      const parts: string[] = []
      for (const piece of piecesOf(samples))
        parts.push(textOf(await pipe(paddedToBlocks(piece, frame))))
      return joined(parts)
    },
    dispose,
  }
}

interface Tensorish {
  dims: number[]
  slice(...ranges: unknown[]): Tensorish
}
interface Generator {
  generate(options: Record<string, unknown>): Promise<Tensorish>
  dispose?(): Promise<unknown>
}
interface GraniteProcessor {
  feature_extractor?: { config?: { melspec_kwargs?: { hop_length?: number } } }
  (text: string, audio: Float32Array): Promise<Record<string, unknown> & { input_ids: Tensorish }>
  tokenizer: {
    apply_chat_template(messages: unknown, options: Record<string, unknown>): string
  }
  batch_decode(ids: Tensorish, options: Record<string, unknown>): string[]
}

/**
 * A piece padded with silence to a whole number of the encoder's attention blocks: its ONNX graph
 * reshapes the frames into blocks of `context_size` (two mel frames each) and refuses a length
 * that is not one (checked 2026-12-06 on the tiny test model: 11 s refused, 3 / 6 / 12 / 30 s
 * taken). Pure (tested).
 */
export const paddedToBlocks = (piece: Float32Array, block: number): Float32Array => {
  if (!(block > 0) || piece.length % block === 0) return piece
  const out = new Float32Array(Math.ceil(piece.length / block) * block)
  out.set(piece)
  return out
}

const graniteOf = (processor: GraniteProcessor, model: Generator): Transcriber => ({
  run: async (samples) => {
    const context = (model as { config?: { encoder_config?: { context_size?: number } } }).config
      ?.encoder_config?.context_size
    const hop = processor.feature_extractor?.config?.melspec_kwargs?.hop_length
    const block = typeof context === 'number' && typeof hop === 'number' ? context * 2 * hop : 0
    const text = processor.tokenizer.apply_chat_template(
      [{ role: 'user', content: GRANITE_PROMPT }],
      { add_generation_prompt: true, tokenize: false },
    )
    const parts: string[] = []
    for (const piece of piecesOf(samples)) {
      const inputs = await processor(text, paddedToBlocks(piece, block))
      const ids = await model.generate({ ...inputs, max_new_tokens: GRANITE_MAX_TOKENS })
      // Only what it wrote: the prompt (and the audio's tokens) is cut off.
      const written = ids.slice(null, [inputs.input_ids.dims.at(-1), null])
      parts.push(processor.batch_decode(written, { skip_special_tokens: true })[0] ?? '')
    }
    return joined(parts)
  },
  dispose: async () => void (await model.dispose?.()),
})

interface VoxtralProcessor {
  (
    audio: Float32Array,
    options: { is_streaming: boolean; is_first_audio_chunk: boolean },
  ): Promise<{ input_ids?: Tensorish; input_features: unknown }>
  num_samples_first_audio_chunk: number
  num_samples_per_audio_chunk: number
  num_mel_frames_first_audio_chunk: number
  audio_length_per_tok: number
  raw_audio_length_per_tok: number
  num_right_pad_tokens: number
  feature_extractor: { config: { hop_length: number; win_length?: number; n_fft: number } }
  batch_decode(ids: Tensorish, options: Record<string, unknown>): string[]
}

/** Text tokens a second of speech at most (one token is 80 ms: 12.5), with room to spare. */
const VOXTRAL_TOKENS_A_SECOND = 13

/**
 * Where each streamed chunk of a recording starts (in samples) after the first, as Voxtral's
 * processor counts them: a chunk per text token, each `audio_length_per_tok` mel frames on, read
 * from half a window before its frame. Pure (tested).
 */
export const voxtralChunkStarts = (
  length: number,
  p: Pick<
    VoxtralProcessor,
    'num_mel_frames_first_audio_chunk' | 'audio_length_per_tok' | 'num_samples_per_audio_chunk'
  > & { hop: number; window: number },
): number[] => {
  const out: number[] = []
  let frame = p.num_mel_frames_first_audio_chunk
  for (;;) {
    const start = frame * p.hop - Math.floor(p.window / 2)
    if (start + p.num_samples_per_audio_chunk > length) break
    out.push(start)
    frame += p.audio_length_per_tok
  }
  return out
}

const voxtralOf = (processor: VoxtralProcessor, model: Generator): Transcriber => ({
  run: async (recording) => {
    // The silence after the speech it needs to say the last words (the processor's own count).
    const pad = processor.num_right_pad_tokens * processor.raw_audio_length_per_tok
    const audio = new Float32Array(recording.length + pad)
    audio.set(recording)
    const first = await processor(audio.subarray(0, processor.num_samples_first_audio_chunk), {
      is_streaming: true,
      is_first_audio_chunk: true,
    })
    if (!first.input_ids) throw new Error('no input ids')
    const { hop_length, win_length, n_fft } = processor.feature_extractor.config
    const starts = voxtralChunkStarts(audio.length, {
      num_mel_frames_first_audio_chunk: processor.num_mel_frames_first_audio_chunk,
      audio_length_per_tok: processor.audio_length_per_tok,
      num_samples_per_audio_chunk: processor.num_samples_per_audio_chunk,
      hop: hop_length,
      window: win_length ?? n_fft,
    })
    async function* features() {
      yield first.input_features
      for (const start of starts) {
        const chunk = audio.subarray(start, start + processor.num_samples_per_audio_chunk)
        yield (await processor(chunk, { is_streaming: true, is_first_audio_chunk: false }))
          .input_features
      }
    }
    const seconds = audio.length / STT_RATE
    const ids = await model.generate({
      input_ids: first.input_ids,
      input_features: features(),
      max_new_tokens: Math.ceil(seconds * VOXTRAL_TOKENS_A_SECOND) + 16,
    })
    const written = ids.slice(null, [first.input_ids.dims.at(-1), null])
    return (processor.batch_decode(written, { skip_special_tokens: true })[0] ?? '').trim()
  },
  dispose: async () => void (await model.dispose?.()),
})
