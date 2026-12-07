import type { Ort, OrtSession, OrtTensor } from './nemo.ts'
import type { Sayer } from './tts.ts'

/**
 * Phonon 31M (Gradium, English, Apache-2.0; built on Kyutai's Pocket TTS and Mimi) on
 * onnxruntime-web itself - the app's own loop, written from the card of onnx-community's export
 * (Apache-2.0: its streaming snippet and "How it works") and transformers.js' Phonon pull request
 * (#1811, Apache-2.0): `flow_lm` prompted once with the voice (512 × frames), then per sentence with
 * its text, then a 32-wide latent per 80 ms frame from the last one (NaN to start) and noise of
 * variance 0.3, until a few frames after its end-of-speech logit passes 4; `mimi_decoder` turns the
 * sentence's latents into 24 kHz audio, 1920 samples a frame, from an empty state. Pure but for the
 * sessions and the tokenizer handed in (`tests/device-phonon.test.ts`).
 */
export const PHONON = {
  rate: 24_000,
  frameRate: 12.5,
  latent: 32,
  voiceDim: 512,
  flow: { layers: 6, heads: 8, headDim: 64 },
  mimi: { layers: 2, heads: 8, headDim: 64 },
  /** Its decoder's convolution states, by input name (its config's `conv_states`). */
  convStates: {
    'past_conv.upsample': [1, 512, 16],
    'past_conv.init_conv': [1, 512, 6],
    'past_conv.up0': [1, 256, 6],
    'past_conv.up0.res0.conv1': [1, 256, 2],
    'past_conv.up1': [1, 128, 5],
    'past_conv.up1.res0.conv1': [1, 128, 2],
    'past_conv.up2': [1, 64, 4],
    'past_conv.up2.res0.conv1': [1, 64, 2],
    'past_conv.final_conv': [1, 64, 2],
  } as Readonly<Record<string, readonly number[]>>,
  temperature: 0.3,
  eosThreshold: 4,
  /** Frames after the end-of-speech logit: 3 for a text of four words or fewer, else 1. */
  framesAfterEos: 1,
  framesAfterEosShort: 3,
  shortWords: 4,
  /** A sentence's tokens at most (its card: about one sentence, at most 50). */
  maxTokens: 50,
  /** `num_speakers`' index (the original runtime's default) and `duration_delta`. */
  numSpeakers: 1,
} as const

/** The voices offered: its card's English (US) and English (UK) ones, by name → file and accent. */
export const PHONON_VOICES: Readonly<Record<string, { file: string; accent: 'us' | 'gb' }>> = {
  Zoey: { file: 'NbpkqMVS3CJeq2j8', accent: 'us' },
  Juniper: { file: 'NIWIOv5vTi5eRMj8', accent: 'us' },
  Everly: { file: 'vjFyp2BcCyTlUmYb', accent: 'us' },
  Harper: { file: '4SZHfMpw-p46Ywgs', accent: 'us' },
  Hadley: { file: 'bXwrkHhURL1VFJdG', accent: 'us' },
  Delia: { file: 'nGzMHMPAWGaJFHOo', accent: 'us' },
  Easton: { file: 'LMDIYE0Oa377Qh6Z', accent: 'us' },
  Micah: { file: '40QrMVgAxFiUnP9f', accent: 'us' },
  Trevor: { file: '0zLApsZfVLLNaEGl', accent: 'us' },
  Russell: { file: '_6Aslh2DxfmnRLmP', accent: 'us' },
  Preston: { file: 'qIxlZ7Ei8KvWlyQH', accent: 'us' },
  Miles: { file: 'd9XCyhjo4JhkHF1d', accent: 'us' },
  Maeve: { file: '6PWnV0Nq4wu7RVBT', accent: 'gb' },
  Freya: { file: 'GgfEkEJtxZR7gnpy', accent: 'gb' },
  Pippa: { file: 'uem82D50GRv2Dwma', accent: 'gb' },
  Elodie_Rose: { file: 'y9bQqIDnyxwqK01t', accent: 'gb' },
  Imogen: { file: 'gDT1nz7Ie36ZhL-C', accent: 'gb' },
  Lottie: { file: 'm9MxpY6IUGXtWp76', accent: 'gb' },
  Alfie: { file: 'X6NceqF285Gr04gb', accent: 'gb' },
  Hugh: { file: 'YyKcxPG7iIgS3jsK', accent: 'gb' },
  Edwin: { file: 'zUCxzrOrugTSis03', accent: 'gb' },
  Spencer: { file: 'JOW0vchyswkQUMDS', accent: 'gb' },
  Toby: { file: 'dME3IWyZBvmh1n1q', accent: 'gb' },
  Teddy: { file: 'Zn7g6NxLqXlJb7Qi', accent: 'gb' },
  Bryony: { file: 'gfP44RlHwr2kEwk7', accent: 'gb' },
}

/** A voice's file in the repository. */
export const phononVoiceFile = (name: string): string | undefined => {
  const v = Object.hasOwn(PHONON_VOICES, name) ? PHONON_VOICES[name] : undefined
  return v ? `voices/${v.file}.bin` : undefined
}

/** A sentence as its runtime reads it: one space between words, a capital first, a final stop. */
export const phononText = (sentence: string): string => {
  const t = sentence.trim().replace(/\s+/g, ' ')
  if (!t) return ''
  const capital = t.charAt(0).toUpperCase() + t.slice(1)
  return /[\p{L}\p{N}]$/u.test(capital) ? `${capital}.` : capital
}

/** A piece cut into sentences (after . ! ? and a space). */
export const phononSentences = (text: string): string[] =>
  text
    .split(/(?<=[.!?…])\s+/u)
    .map((s) => s.trim())
    .filter(Boolean)

/** Ids of at most `PHONON.maxTokens`, cut where a word starts (`▁`), longer runs cut anyway. */
export const phononChunks = (
  ids: readonly number[],
  wordStart: (id: number) => boolean,
): number[][] => {
  const out: number[][] = []
  let at = 0
  while (at < ids.length) {
    let end = Math.min(ids.length, at + PHONON.maxTokens)
    if (end < ids.length) {
      let cut = end
      while (cut > at + 1 && !wordStart(ids[cut]!)) cut--
      if (cut > at + 1) end = cut
    }
    out.push(ids.slice(at, end))
    at = end
  }
  return out
}

/** Frames a chunk of `tokens` ids may take at most (its card: (tokens / 3 + 2) seconds). */
export const phononMaxFrames = (tokens: number): number =>
  Math.ceil((tokens / 3 + 2) * PHONON.frameRate)

const f32 = (ort: Ort, dims: readonly number[], data?: Float32Array) =>
  new ort.Tensor('float32', data ?? new Float32Array(dims.reduce((a, b) => a * b, 1)), dims)
const i64 = (ort: Ort, values: readonly number[]) =>
  new ort.Tensor('int64', BigInt64Array.from(values, BigInt), [values.length])

type State = Record<string, unknown>

/** An empty cache of `layers` layers. */
const emptyCache = (ort: Ort, c: { layers: number; heads: number; headDim: number }): State =>
  Object.fromEntries(
    Array.from({ length: c.layers }, (_, i) =>
      ['key', 'value'].map((k) => [
        `past_key_values.${i}.${k}`,
        f32(ort, [1, c.heads, 0, c.headDim]),
      ]),
    ).flat(),
  )

/** A graph's `present…` outputs under their `past…` names, for its next call. */
export const nextState = (outputs: Record<string, OrtTensor>): State =>
  Object.fromEntries(
    Object.entries(outputs)
      .filter(([name]) => name.startsWith('present'))
      .map(([name, value]) => [
        name.replace('present.', 'past_key_values.').replace('present_', 'past_'),
        value,
      ]),
  )

/** A standard normal number (Box-Muller). */
const randn = (random: () => number): number =>
  Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())

export interface PhononSessions {
  flow: OrtSession
  mimi: OrtSession
}

export const loadPhonon = (
  ort: Ort,
  s: PhononSessions,
  tokenize: (text: string) => number[],
  wordStart: (id: number) => boolean,
  random: () => number = Math.random,
): Sayer => {
  const flow = (past: State, o: { text?: number[]; voice?: Float32Array; latent?: Float32Array }) =>
    s.flow.run({
      text_ids: new ort.Tensor('int64', BigInt64Array.from(o.text ?? [], BigInt), [
        1,
        o.text?.length ?? 0,
      ]),
      voice_latents: o.voice
        ? f32(ort, [1, PHONON.voiceDim, o.voice.length / PHONON.voiceDim], o.voice)
        : f32(ort, [1, PHONON.voiceDim, 0]),
      latent: o.latent
        ? f32(ort, [1, 1, PHONON.latent], o.latent)
        : f32(ort, [1, 0, PHONON.latent]),
      noise: f32(
        ort,
        [1, PHONON.latent],
        o.latent
          ? Float32Array.from(
              { length: PHONON.latent },
              () => randn(random) * Math.sqrt(PHONON.temperature),
            )
          : undefined,
      ),
      num_speakers: i64(ort, [PHONON.numSpeakers]),
      duration_delta: f32(ort, [1]),
      ...past,
    })
  // The voice's prompt, made once per voice and reused for every sentence.
  const prompts = new Map<Float32Array, Promise<State>>()
  const promptOf = (voice: Float32Array) => {
    let p = prompts.get(voice)
    if (!p) {
      p = flow(emptyCache(ort, PHONON.flow), { voice }).then(nextState)
      prompts.clear()
      prompts.set(voice, p)
    }
    return p
  }
  const chunk = async (voice: State, ids: number[], words: number): Promise<Float32Array> => {
    let state = nextState(await flow(voice, { text: ids }))
    let latent = new Float32Array(PHONON.latent).fill(Number.NaN)
    const latents: Float32Array[] = []
    const after = words <= PHONON.shortWords ? PHONON.framesAfterEosShort : PHONON.framesAfterEos
    let countdown: number | undefined
    for (let frame = 0; frame < phononMaxFrames(ids.length); frame++) {
      const step = await flow(state, { latent })
      state = nextState(step)
      latent = Float32Array.from(step.latent_out!.data as Float32Array)
      if (latent.length !== PHONON.latent) throw new Error('not its latent')
      latents.push(latent)
      const eos = Number((step.eos_logit!.data as Float32Array)[0])
      if (countdown === undefined && eos > PHONON.eosThreshold) countdown = after
      if (countdown !== undefined && countdown-- === 0) break
    }
    if (latents.length === 0) return new Float32Array(0)
    const all = new Float32Array(latents.length * PHONON.latent)
    latents.forEach((l, i) => all.set(l, i * PHONON.latent))
    const codec: State = { past_offset: i64(ort, [0]), ...emptyCache(ort, PHONON.mimi) }
    for (const [name, dims] of Object.entries(PHONON.convStates)) codec[name] = f32(ort, dims)
    const decoded = await s.mimi.run({
      latent: f32(ort, [1, latents.length, PHONON.latent], all),
      ...codec,
    })
    const audio = decoded.audio?.data
    if (!(audio instanceof Float32Array)) throw new Error('no audio')
    return audio
  }
  return {
    say: async (text, voice) => {
      if (voice.length === 0 || voice.length % PHONON.voiceDim !== 0)
        throw new Error('not its voice')
      const prompt = await promptOf(voice)
      const parts: Float32Array[] = []
      for (const sentence of phononSentences(text)) {
        const t = phononText(sentence)
        if (!t) continue
        const words = t.split(' ').length
        for (const ids of phononChunks(tokenize(t), wordStart))
          parts.push(await chunk(prompt, ids, words))
      }
      const audio = new Float32Array(parts.reduce((n, p) => n + p.length, 0))
      parts.reduce((at, p) => (audio.set(p, at), at + p.length), 0)
      return { audio, rate: PHONON.rate }
    },
    dispose: async () => {
      await s.flow.release?.()
      await s.mimi.release?.()
    },
  }
}

/**
 * Its tokenizer's byte fallback, which transformers.js does not apply (its card): a piece missing
 * from the vocabulary becomes its `<0xXX>` byte tokens, as the reference does.
 */
export const withByteFallback = (unigram: {
  encode: (tokens: string[]) => string[]
  tokens_to_ids: Map<string, number>
}): void => {
  const pieces = unigram.encode.bind(unigram)
  unigram.encode = (tokens) =>
    pieces(tokens).flatMap((piece) => {
      if (unigram.tokens_to_ids.has(piece)) return [piece]
      const bytes = Array.from(
        new TextEncoder().encode(piece),
        (b) => `<0x${b.toString(16).toUpperCase().padStart(2, '0')}>`,
      )
      return bytes.every((b) => unigram.tokens_to_ids.has(b)) ? bytes : [piece]
    })
}
