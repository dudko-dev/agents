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
 */

export type Runtime = Record<string, unknown>

export interface Sayer {
  /** One piece of text in a preset voice (its `.bin`, as numbers) → samples at `rate`. */
  say(text: string, voice: Float32Array, language?: string): Promise<SaidAudio>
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

/** Which of transformers.js's model classes loads it, per kind. */
export const TTS_MODEL_CLASS: Readonly<Record<TtsArch, string>> = {
  supertonic: 'AutoModelForTextToWaveform',
}

export const loadSayer = async (
  tf: Runtime,
  m: Pick<DeviceModel, 'repo' | 'tts' | 'languages'>,
  options: Record<string, unknown>,
  model: Record<string, unknown>,
): Promise<Sayer> => {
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
