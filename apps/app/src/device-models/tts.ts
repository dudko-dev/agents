import type { DeviceModel, TtsArch } from './models.ts'

/**
 * Text to speech with a voice of the model's own (a preset) in the on-device worker: how each kind
 * of model (`DeviceModel.tts`) is built and run with transformers.js 4.3.2 - the adapters. Pure
 * apart from the runtime it is handed (`tf`), so the tests run each on a fake runtime; the same
 * code ran on the real runtime in Node against the pinned weights (`tests/device-tts.test.ts`).
 * The voice of one's own (Chatterbox, a clip) is the worker's `speakerOf`, apart.
 *
 * - Supertonic 3: transformers.js's `TextToAudioPipeline` (it knows `supertonic`), the text
 *   wrapped in its language's tag (`<en>…</en>`; `na` for a language it does not have), the
 *   preset's style vector as `speaker_embeddings`, 5 steps - its card's settings.
 * - Kokoro-82M (English): its phonemes from misaki-js (Kokoro's own G2P, ported to JavaScript:
 *   Apache-2.0, no eSpeak - never the npm `phonemizer` or `kokoro-js`, which carry eSpeak NG, GPL),
 *   American for its `a*` voices and British for its `b*`; transformers.js's `StyleTextToSpeech2Model`
 *   run on the token ids with the voice's style row for that many tokens (its voice file holds one
 *   per length) at speed 1, 24 kHz.
 */

export type Runtime = Record<string, unknown>

export interface Sayer {
  /**
   * One piece of text in a preset voice (its `.bin`, as numbers; `name`, its name) → samples at
   * `rate`.
   */
  say(text: string, voice: Float32Array, language?: string, name?: string): Promise<SaidAudio>
  dispose?(): Promise<void>
}

export interface SaidAudio {
  audio: Float32Array
  rate: number
}

/** Supertonic's own settings (its card): 5 denoising steps, a little faster than 1. */
export const SUPERTONIC_STEPS = 5
export const SUPERTONIC_SPEED = 1.05

/** Supertonic's tag for a language it has, else `na` ("unknown", its card). */
export const supertonicTag = (languages: readonly string[], language?: string): string =>
  language && languages.includes(language) ? language : 'na'

/** The text as Supertonic reads it: in its language's tag, tags of the text's own taken out. */
export const supertonicText = (text: string, tag: string): string =>
  `<${tag}>${text.replace(/<\/?[a-z]{2}>/gi, ' ').trim()}</${tag}>`

interface Loadable {
  from_pretrained(repo: string, options: Record<string, unknown>): Promise<unknown>
}

const cls = (tf: Runtime, name: string): Loadable => {
  const c = tf[name] as Loadable | undefined
  if (!c || typeof c.from_pretrained !== 'function') throw new Error(`no ${name}`)
  return c
}

/** Which of transformers.js's model classes loads it, per kind (Qwen3-TTS, VoxCPM2, Kitten: none - `qwen-tts.ts`, `voxcpm.ts`, `kitten.ts`). */
export const TTS_MODEL_CLASS: Readonly<
  Record<Exclude<TtsArch, 'qwen3' | 'voxcpm' | 'kitten' | 'phonon'>, string>
> = {
  supertonic: 'AutoModelForTextToWaveform',
  kokoro: 'StyleTextToSpeech2Model',
}

/** Kokoro's style vectors: 256 numbers a row, a row per input length (up to 510 tokens). */
export const KOKORO_STYLE = 256
export const KOKORO_MAX_TOKENS = 510
export const KOKORO_RATE = 24_000

/** The accent of a Kokoro voice: American for `a*` (af_heart), British for `b*` (bf_emma). */
export const kokoroAccent = (voice: string): 'us' | 'gb' | undefined =>
  voice.startsWith('a') ? 'us' : voice.startsWith('b') ? 'gb' : undefined

/** The voice's style row for `tokens` tokens (its file is rows of `KOKORO_STYLE`). Pure (tested). */
export const kokoroStyle = (voice: Float32Array, tokens: number): Float32Array => {
  const rows = Math.floor(voice.length / KOKORO_STYLE)
  const row = Math.min(Math.max(tokens, 0), rows - 1)
  return voice.slice(row * KOKORO_STYLE, (row + 1) * KOKORO_STYLE)
}

/** English phonemes for an accent (misaki-js, in the worker): loaded once per accent. */
export type G2P = (accent: 'us' | 'gb') => Promise<(text: string) => string>

export const loadSayer = async (
  tf: Runtime,
  m: Pick<DeviceModel, 'repo' | 'tts' | 'languages'>,
  options: Record<string, unknown>,
  model: Record<string, unknown>,
  deps: { g2p?: G2P } = {},
): Promise<Sayer> => {
  if (m.tts === 'kokoro') return kokoroOf(tf, m, options, model, deps)
  if (m.tts !== 'supertonic') throw new Error('not a model of preset voices')
  const [tokenizer, net] = await Promise.all([
    cls(tf, 'AutoTokenizer').from_pretrained(m.repo, options),
    cls(tf, TTS_MODEL_CLASS.supertonic).from_pretrained(m.repo, model),
  ])
  const Pipeline = tf.TextToAudioPipeline as new (o: Record<string, unknown>) => unknown
  const pipe = new Pipeline({ task: 'text-to-speech', model: net, tokenizer }) as ((
    text: string,
    o: Record<string, unknown>,
  ) => Promise<{ audio?: unknown; sampling_rate?: unknown }>) & {
    dispose?: () => Promise<void>
  }
  const languages = m.languages ?? []
  return {
    say: async (text, voice, language) => {
      const out = await pipe(supertonicText(text, supertonicTag(languages, language)), {
        speaker_embeddings: voice,
        num_inference_steps: SUPERTONIC_STEPS,
        speed: SUPERTONIC_SPEED,
      })
      if (!(out.audio instanceof Float32Array) || typeof out.sampling_rate !== 'number')
        throw new Error('no audio')
      return { audio: out.audio, rate: out.sampling_rate }
    },
    dispose: () => pipe.dispose?.() ?? Promise.resolve(),
  }
}

interface KokoroTokenizer {
  (text: string, options: Record<string, unknown>): { input_ids: { dims: number[] } }
}
type KokoroNet = ((
  inputs: Record<string, unknown>,
) => Promise<{ waveform?: { data?: unknown } }>) & {
  dispose?: () => Promise<unknown>
}

const kokoroOf = async (
  tf: Runtime,
  m: Pick<DeviceModel, 'repo'>,
  options: Record<string, unknown>,
  model: Record<string, unknown>,
  { g2p }: { g2p?: G2P },
): Promise<Sayer> => {
  if (!g2p) throw new Error('no phonemes')
  const [tokenizer, net] = await Promise.all([
    cls(tf, 'AutoTokenizer').from_pretrained(m.repo, options),
    cls(tf, TTS_MODEL_CLASS.kokoro).from_pretrained(m.repo, model),
  ])
  const Tensor = tf.Tensor as new (type: string, data: unknown, dims: number[]) => unknown
  const run = net as KokoroNet
  return {
    // `voice` here is the voice file's numbers; its NAME says the accent (the worker passes it).
    say: async (text, voice, _language, name?: string) => {
      const accent = name ? kokoroAccent(name) : undefined
      if (!accent) throw new Error('not a voice of English')
      const phonemes = (await g2p(accent))(text)
      const { input_ids } = (tokenizer as KokoroTokenizer)(phonemes, { truncation: true })
      const tokens = Math.min(Math.max((input_ids.dims.at(-1) ?? 2) - 2, 0), KOKORO_MAX_TOKENS - 1)
      const out = await run({
        input_ids,
        style: new Tensor('float32', kokoroStyle(voice, tokens), [1, KOKORO_STYLE]),
        speed: new Tensor('float32', new Float32Array([1]), [1]),
      })
      const data = out.waveform?.data
      if (!(data instanceof Float32Array)) throw new Error('no audio')
      return { audio: data, rate: KOKORO_RATE }
    },
    dispose: async () => void (await run.dispose?.()),
  }
}
