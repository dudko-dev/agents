/**
 * The models the app can run ON THIS DEVICE (Settings → Memory's "Search by meaning", Settings →
 * Voice's speech to text): what each is, where its files come from, how big they are, under which
 * licence - pure, so Settings shows the size BEFORE anything is downloaded and the tests pin it.
 *
 * Every file comes from Hugging Face at a PINNED commit (`revision`): what was checked is what is
 * downloaded, and a later push to the repository changes nothing here. The sizes and hashes are
 * the repositories' own (read 2026-11-30 from the HF API's `tree` at that commit): `bytes` its
 * `size`, `sha256` its `lfs.oid` for a weights / LFS file, and for a small file kept in git the
 * SHA-256 of the file as served there - whose git blob id matched the tree's `oid`. The download
 * keeps a file only when it is exactly that many bytes with exactly that hash (`download.ts`).
 *
 * They run with transformers.js in a worker of the app's own (`device-models.worker.ts`), each on
 * the device its entry names (`device`): the small ones on onnxruntime-web's WebAssembly build
 * (CPU, every browser with SIMD), a big one on its WebGPU build (the graphics chip) - offered only
 * where WebGPU gives an adapter, never on WebAssembly instead (too slow to be of use: said in
 * words, `od.gpuOnly`). The WebGPU build's WebAssembly is 25.6 MiB, over the 25 MiB a file
 * Cloudflare serves as a static asset: the app serves it gzipped (`WEBGPU_WASM`, 6.3 MB) and its
 * worker unpacks and checks it - the app loads its runtimes from its own address only, never a CDN.
 */

/** Where the files are: the host every model file is requested from (redirects to its CDN). */
export const MODEL_HOST = 'https://huggingface.co'

/**
 * Sizes are said as the app says every size (`formatBytes`): a "MB" is 1,048,576 bytes - as Chrome's
 * and Firefox's storage pages count them (Safari's settings count by thousands, so there the same
 * files read about 5 % larger). 129.1 MB here is 135,392,016 bytes.
 */
export const MB = 1_048_576

/** A GB as the app says it: 1,024 MB. */
export const GB = 1_024 * MB

/**
 * The runtime, served by this site (`/app/assets/`) and fetched at the first use: the worker
 * (44,606 bytes, and 26,012 of Kokoro's phonemes, loaded only for it), transformers.js with onnxruntime-web's JavaScript (537,610) and its WebAssembly
 * (14,264,838) - 14.1 MB, what the consent says. The build fails when the files it makes are more
 * than 1 % away from this (`vite.config.ts`), so the consent never says a stale size.
 */
export const RUNTIME_BYTES = 14_873_066

/**
 * onnxruntime-web's WebGPU build's WebAssembly (`ort-wasm-simd-threaded.asyncify.wasm` of the
 * pinned build transformers.js names), as the worker must find it once unpacked: exactly these
 * bytes with exactly this SHA-256 (`gate.ts`' `ownWebgpuWasm`) - the test reads the installed file.
 * The site serves it gzipped (`vite.config.ts`: one file under 25 MiB).
 */
export const WEBGPU_WASM = {
  bytes: 26_861_777,
  sha256: '49871f5a4409519797e127440868a6d1923339d9185907f301a5b2a1d90af082',
} as const

/**
 * The WebGPU runtime, a worker of its own (`device-models-gpu.worker.ts`), served by this site and
 * fetched with the first model for the graphics chip: the worker (119,955 bytes, and Kokoro's phonemes, 26,012), transformers.js with
 * onnxruntime-web's WebGPU build (582,396) and that build's WebAssembly gzipped (6,625,019) - 7 MB,
 * what that model's consent
 * says (`od.gpuFirst` while it is the first). The build fails when its files are more than 1 % away
 * from this (`vite.config.ts`). Never fetched for a model on the CPU.
 */
export const WEBGPU_RUNTIME_BYTES = 7_353_005

/**
 * Kokoro's phoneme data (misaki-js's `data/`: lexicons, its tagger, the BART fallback - both
 * accents), served by this site as assets of the worker's Kokoro chunk and fetched with Kokoro's
 * first piece. The build fails when they are more than 1 % away from this (`vite.config.ts`).
 */
export const KOKORO_G2P_BYTES = 28_289_254

/** What a model's worker loads from this site to run it (`od.consentWhat`'s runtime). */
export const runtimeBytesOf = (id: DeviceModelId | DeviceModel): number => {
  const m = typeof id === 'string' ? DEVICE_MODELS[id] : id
  return (
    (m.device === 'webgpu' ? WEBGPU_RUNTIME_BYTES : RUNTIME_BYTES) +
    (usesMisaki(m) ? KOKORO_G2P_BYTES : 0)
  )
}

export type DeviceModelKind = 'embeddings' | 'transcription' | 'image' | 'speech' | 'classifier'

export type ModelDtype = 'q8' | 'q4' | 'q4f16' | 'fp32'

export interface ModelFile {
  /** The path in the repository. */
  path: string
  /** Its size in bytes, from the repository's listing at `revision`. */
  bytes: number
  /** Its SHA-256 (64 lowercase hex digits) at `revision`. */
  sha256: string
  /**
   * A file of ANOTHER repository (Qwen3-TTS's speech decoder lives in its codec's): that
   * repository and its pinned commit, checked as the model's own are (`isModelFileUrl`). Absent:
   * the model's `repo` at its `revision`.
   */
  from?: { repo: string; revision: string }
}

export interface DeviceModel {
  id: DeviceModelId
  kind: DeviceModelKind
  /** What Settings calls it. */
  label: string
  /** The Hugging Face repository and the commit the files are taken from. */
  repo: string
  revision: string
  /** The weights' licence (the model card's), named on the terms page too. */
  license: string
  licenseUrl: string
  /** Every file downloaded - exactly what the worker loads, nothing else. */
  files: readonly ModelFile[]
  /**
   * transformers.js's `dtype` for these files (`q8`: the `*_quantized.onnx` weights; `q4`: the
   * `*_q4.onnx` ones - 4-bit weights, 32-bit math: no `shader-f16` needed) - or one per part of a
   * model of several (`sessions`).
   */
  dtype: ModelDtype | Readonly<Record<string, ModelDtype>>
  /**
   * A model of several parts (Janus: six ONNX sessions) may run a part on the CPU of the same
   * runtime (onnxruntime-web's WebGPU build carries its WebAssembly backend too): a part that runs
   * once, or never, kept off the graphics chip's memory. Absent: every part on `device`.
   */
  sessions?: Readonly<Record<string, 'wasm' | 'webgpu'>>
  /**
   * Where it runs: `wasm` - onnxruntime-web's WebAssembly (CPU), any browser with SIMD; `webgpu` -
   * its WebGPU build, the graphics chip: offered only where WebGPU gives an adapter, and NOT on
   * WebAssembly instead (`deviceFit` says `no-webgpu`).
   */
  device: 'wasm' | 'webgpu'
  /**
   * Its graph does 16-bit math (`q4f16` parts): onnxruntime-web's WebGPU runs it only where the
   * adapter has `shader-f16` - offered only there (`deviceFit` → `no-f16`), and the GPU worker
   * refuses it on an adapter without (`NoGpu`).
   */
  f16?: true
  /**
   * The graphics memory it needs to run, in bytes (its weights plus a working margin - an
   * estimate, not a measurement): said on its row, and judged as a chat model's is (`deviceFit`).
   */
  gpuMemory?: number
  /** A model of speech to text: how it is run (`stt.ts`). Absent: Whisper. */
  arch?: SttArch
  /**
   * The languages it understands (ISO 639-1), said on its row (`['en']`: "English only").
   * Absent: Whisper's (about 100).
   */
  languages?: readonly string[]
  /** The attribution its licence asks for (CC-BY): on its row, in its consent, on the terms page. */
  attribution?: string
  /**
   * A model the app runs on onnxruntime-web itself (`NEMO_ARCHS`, Qwen3-TTS): which of its files
   * is which part - each one of `files`.
   */
  nemoParts?: Readonly<Record<string, string>>
  /** Its licence restricts USES (OpenRAIL-M's Attachment A): said in the consent before the yes. */
  useRestrictions?: true
  /** A model that reads aloud in voices of its own: how it runs (`tts.ts`). Absent: none. */
  tts?: TtsArch
  /**
   * A model of your own voice the app runs itself (`mtl`: Chatterbox Multilingual,
   * `chatterbox-mtl.ts`). Absent: through transformers.js' `ChatterboxModel`.
   */
  clone?: 'mtl'
  /**
   * A model of pictures: how it is run (absent: Janus-Pro through transformers.js; `lcm`: `lcm.ts`;
   * `flux` / `sana`: `flux.ts` / `sana.ts`, three stages each in a worker of its own).
   */
  painter?: 'lcm' | 'flux' | 'sana'
  /**
   * Its text encoder is Google's Gemma (SANA-Sprint's Gemma 2 2B): the Gemma Terms of Use and its
   * Prohibited Use Policy said in the consent before the yes (`od.imageLicenceGemma`).
   */
  gemmaTerms?: true
  /**
   * A part whose external data is in SHARDS (FLUX.2 klein: each under the 2 GiB an ArrayBuffer
   * holds): the part (a `nemoParts` key) → its shards, each one of `files`, handed to its session
   * under its own name.
   */
  partData?: Readonly<Record<string, readonly string[]>>
  /** Its preset voices (each `voices/<id>.bin` among its files). */
  voices?: readonly string[]
  /**
   * A multimodal model run on text only: its config's vision and audio encoders dropped before
   * it loads (`worker-main.ts`), so only its text model's files are downloaded and loaded.
   */
  textOnly?: true
}

/** How a model of preset voices is run, by its own code in the worker (`tts.ts`). */
export type TtsArch = 'supertonic' | 'kokoro' | 'qwen3' | 'voxcpm' | 'kitten' | 'phonon'

/**
 * A model whose English phonemes are misaki-js's (Kokoro, Kitten TTS): its consent's runtime counts
 * the phoneme data, and the service worker keeps that data while one of them is here.
 */
export const usesMisaki = (m: Pick<DeviceModel, 'tts'>): boolean =>
  m.tts === 'kokoro' || m.tts === 'kitten'

/** How a model of speech to text is run, each by its own code in the worker (`stt.ts`). */
export type SttArch =
  | 'whisper'
  | 'moonshine'
  | 'moonshine-streaming'
  | 'parakeet-ctc'
  | 'parakeet-tdt'
  | 'canary'
  | 'nemotron'
  | 'cohere-asr'
  | 'granite-speech'
  | 'voxtral-realtime'
  | 'qwen3-asr'

/** The architectures the app's own adapter runs on onnxruntime-web itself (`nemo.ts`). */
export const NEMO_ARCHS: readonly SttArch[] = ['parakeet-tdt', 'canary', 'nemotron']

export const DEVICE_MODEL_IDS = [
  'multilingual-e5-small',
  'embeddinggemma-2',
  'whisper-base',
  'whisper-small',
  'whisper-large-v3-turbo',
  'moonshine-base',
  'moonshine-streaming-small',
  'parakeet-ctc-0.6b',
  'parakeet-tdt-0.6b-v3',
  'canary-1b-v2',
  'nemotron-3.5-asr',
  'cohere-transcribe',
  'granite-speech-2b',
  'voxtral-mini-realtime',
  'janus-pro-1b',
  'lcm-dreamshaper-v7',
  'chatterbox',
  'chatterbox-turbo',
  'chatterbox-mtl',
  'supertonic-3',
  'kokoro-82m-en',
  'qwen3-tts-0.6b',
  'voxcpm2',
  'flux2-klein-4b',
  'sana-sprint-0.6b',
  'kitten-tts-2-mini-en',
  'qwen3-asr-0.6b',
  'phonon-31m-en',
  'mdeberta-v3-xnli',
] as const
export type DeviceModelId = (typeof DEVICE_MODEL_IDS)[number]

export const isDeviceModelId = (v: unknown): v is DeviceModelId =>
  typeof v === 'string' && (DEVICE_MODEL_IDS as readonly string[]).includes(v)

const WHISPER_TOKENIZER: ModelFile[] = [
  {
    path: 'preprocessor_config.json',
    bytes: 339,
    sha256: 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d',
  },
  {
    path: 'tokenizer.json',
    bytes: 2_480_466,
    sha256: '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566',
  },
]

export const DEVICE_MODELS: Record<DeviceModelId, DeviceModel> = {
  /**
   * Embeddings: multilingual (about 100 languages, Russian among them - never an English-only
   * model), 384 dimensions, 12 layers. intfloat's model (MIT), Xenova's ONNX export, the 8-bit
   * weights (112.8 MB; fp16 224.4 MB, fp32 448.5 MB - the repository's listing). Alternatives checked: Xenova's port of
   * paraphrase-multilingual-MiniLM-L12-v2 is the same size and is a paraphrase model, not one
   * trained for retrieval; bge-m3 is about 540 MB at 8 bits - too much for a phone.
   */
  /**
   * The Decisions role on this device (checked 2026-12-08): a zero-shot NLI classifier answers the
   * agent's closed questions (`nli.ts`, `decision.ts`). MoritzLaurer's mDeBERTa-v3-base XNLI
   * (multilingual: about 100 languages, trained on XNLI and 2.7 million multilingual NLI pairs),
   * Xenova's ONNX at a pinned commit, its 8-bit weights on WebAssembly - 338.9 MB; MIT (the base
   * model's card; Xenova's conversion carries it). A WEAK judge next to a decision model: its
   * threshold is the one measured on the agent's own questions (`decision-threshold.ts`).
   */
  'mdeberta-v3-xnli': {
    id: 'mdeberta-v3-xnli',
    kind: 'classifier',
    label: 'mDeBERTa-v3 XNLI',
    repo: 'Xenova/mDeBERTa-v3-base-xnli-multilingual-nli-2mil7',
    revision: '0864ced79bf1ef851bfaf9dd9de0aa54d735d9d0',
    license: 'MIT',
    licenseUrl: 'https://huggingface.co/MoritzLaurer/mDeBERTa-v3-base-xnli-multilingual-nli-2mil7',
    files: [
      {
        path: 'config.json',
        bytes: 1_061,
        sha256: '6fa26b4513097fd276f824ee3eedb695eff1f96b992d2df5fcff85b6a33990a0',
      },
      {
        path: 'tokenizer_config.json',
        bytes: 492,
        sha256: '64c74bfe22b045501100885982d45e3280d33fd17e8ea576cdca4988e10a6ad9',
      },
      {
        path: 'special_tokens_map.json',
        bytes: 173,
        sha256: '311de3f4eed9d76a43bf0d71f10e62e086ca65ccce9f15d5da0d2098bf519ecc',
      },
      {
        path: 'added_tokens.json',
        bytes: 23,
        sha256: 'fb697283833d25e2c711f1bc37730ecd8b20f4bd5f015db1d84aefe0adc9155a',
      },
      {
        path: 'tokenizer.json',
        bytes: 16_316_151,
        sha256: 'e23095eb61ba944c7be3a5d3e8ec19e37ce7ced0daa03550bde03e83c21b3f8a',
      },
      {
        path: 'onnx/model_quantized.onnx',
        bytes: 338_679_132,
        sha256: 'ccb655bf617edf1d3b0ccdc5b4576a4322e28cee5ce9ab8cd21af4b1f13e6836',
      },
    ],
    dtype: 'q8',
    device: 'wasm',
  },
  'multilingual-e5-small': {
    id: 'multilingual-e5-small',
    kind: 'embeddings',
    label: 'multilingual-e5-small',
    repo: 'Xenova/multilingual-e5-small',
    revision: '761b726dd34fb83930e26aab4e9ac3899aa1fa78',
    license: 'MIT',
    licenseUrl: 'https://huggingface.co/intfloat/multilingual-e5-small',
    files: [
      {
        path: 'config.json',
        bytes: 658,
        sha256: 'cb99455288675345e1a4f411438d5d0adbba5fbd3a67ea4fb03c015433b996c1',
      },
      {
        path: 'tokenizer_config.json',
        bytes: 443,
        sha256: 'a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b',
      },
      {
        path: 'tokenizer.json',
        bytes: 17_082_730,
        sha256: '0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39',
      },
      {
        path: 'onnx/model_quantized.onnx',
        bytes: 118_308_185,
        sha256: 'f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193',
      },
    ],
    dtype: 'q8',
    device: 'wasm',
  },
  /**
   * Search by meaning, the stronger choice: Google DeepMind's EmbeddingGemma 2 (Apache-2.0; 100+
   * languages, 8K tokens, 768 numbers), onnx-community's ONNX - its TEXT model only, 4-bit on
   * WebAssembly (197.1 MB): the vision and audio encoders are not downloaded and not loaded (the
   * worker drops them from its config - `textOnly`). Its prefixes: "task: search result | query: "
   * and "title: none | text: " (its card). Another model's vectors are another model's: switching
   * re-embeds everything, and Settings asks first (`ks.semSwitchAsk`). e5 stays the default.
   */
  'embeddinggemma-2': {
    id: 'embeddinggemma-2',
    kind: 'embeddings',
    label: 'EmbeddingGemma 2',
    repo: 'onnx-community/embeddinggemma-2-ONNX',
    revision: 'daa72c51243991dfcaf9f9137d2c573d8f7790c0',
    license: 'Apache-2.0',
    licenseUrl: 'https://huggingface.co/google/embeddinggemma-2',
    files: [
      {
        path: 'config.json',
        bytes: 5_031,
        sha256: '8d011bfe08b5e345bbe0b81e5c6fd02c381920b345b986047bc2a33ce7b90d1d',
      },
      {
        path: 'tokenizer.json',
        bytes: 32_170_510,
        sha256: '4d777ef5bdc1aa36227abdfb77c3e49e7b9c892d16e1b6bda41c393504828be4',
      },
      {
        path: 'tokenizer_config.json',
        bytes: 1_599,
        sha256: '17bd5d6e9364ca49a534e1502076593317c298d4a663623091ed45388f004874',
      },
      {
        path: 'onnx/model_q4.onnx',
        bytes: 490_742,
        sha256: 'f9eeba97acddf139b8ee2ddf04bc30dceafa88de93fadf74d7644e0d61a477a9',
      },
      {
        path: 'onnx/model_q4.onnx_data',
        bytes: 174_028_800,
        sha256: 'c3975f2d1ab7a1878ae31a7d7a9b7804a827aff3800b60dfceafce21cac3df49',
      },
    ],
    dtype: 'q4',
    device: 'wasm',
    textOnly: true,
  },
  /**
   * Speech to text, the default: Whisper base, multilingual (never a `.en` model), 8-bit weights
   * (76 MB). OpenAI's paper gives it a word error rate of 20.5 % on Russian (FLEURS; 28.8 %
   * on Common Voice 9). Apache-2.0.
   */
  'whisper-base': {
    id: 'whisper-base',
    kind: 'transcription',
    label: 'Whisper base',
    repo: 'onnx-community/whisper-base',
    revision: '27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c',
    license: 'Apache-2.0',
    licenseUrl: 'https://huggingface.co/openai/whisper-base',
    files: [
      {
        path: 'config.json',
        bytes: 2_243,
        sha256: 'f4d0608f7d918166da7edb3e188de5ef1bfe70d9802e785d271fd88111e9cf4b',
      },
      {
        path: 'generation_config.json',
        bytes: 3_832,
        sha256: '61070cf8de25b1e9256e8e102ded49d8d24a8369ed36ef84fdf21549e68125a0',
      },
      ...WHISPER_TOKENIZER,
      {
        path: 'tokenizer_config.json',
        bytes: 282_682,
        sha256: '2e036e4dbacfdeb7242c7d4ec4149f4a16e86026048f94d1637e3a8ee9c6a573',
      },
      {
        path: 'onnx/encoder_model_quantized.onnx',
        bytes: 23_201_314,
        sha256: '5862993336bf33acd23736071aae2b32261d3b1b2f37780194460d4ef974dd46',
      },
      {
        path: 'onnx/decoder_model_merged_quantized.onnx',
        bytes: 53_693_315,
        sha256: 'fa3ef9902734ce5ae6f9ef2bdb2ba9a6c4b5785b09f4f420ce036573dc9d090b',
      },
    ],
    dtype: 'q8',
    device: 'wasm',
  },
  /**
   * Speech to text, the better one: Whisper small, 8-bit (240.2 MB, three times base's
   * download and its work). Russian: 11.4 % (FLEURS; 15.0 % on Common Voice 9). Apache-2.0.
   */
  'whisper-small': {
    id: 'whisper-small',
    kind: 'transcription',
    label: 'Whisper small',
    repo: 'onnx-community/whisper-small',
    revision: '36050c46d777d46dc4b5f43f6d90574fc38f8732',
    license: 'Apache-2.0',
    licenseUrl: 'https://huggingface.co/openai/whisper-small',
    files: [
      {
        path: 'config.json',
        bytes: 2_227,
        sha256: '457854d452f17661e197d74aee12b8e74fb75ba30ebfaa7426d0d61ea1e08a18',
      },
      {
        path: 'generation_config.json',
        bytes: 3_893,
        sha256: 'f538b28220c6a6d6f1af1458d4141cacb4ef4963df3de98a19490440c412ddf0',
      },
      ...WHISPER_TOKENIZER,
      {
        path: 'tokenizer_config.json',
        bytes: 282_683,
        sha256: '2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce',
      },
      {
        path: 'onnx/encoder_model_quantized.onnx',
        bytes: 92_326_160,
        sha256: 'a43a83f3c5361cd591cfa7c36f14b43cf7cb22f47a415cc14a8d557be800fa92',
      },
      {
        path: 'onnx/decoder_model_merged_quantized.onnx',
        bytes: 156_750_845,
        sha256: 'ec07c3cbb64172c39791e26ee870a65ac22b458c36722bfe2776b3dbf741e0c9',
      },
    ],
    dtype: 'q8',
    device: 'wasm',
  },
  /**
   * Speech to text, the best: Whisper large v3 turbo (OpenAI's large v3 with 4 decoder layers
   * instead of 32), multilingual, onnx-community's ONNX, the 4-bit weights of both halves (726.6
   * MB; `q4`: no 16-bit math needed, so any WebGPU adapter). On the GRAPHICS CHIP only: on
   * WebAssembly it would take minutes a sentence - not offered without WebGPU, never run there
   * instead. MIT (OpenAI's card).
   */
  'whisper-large-v3-turbo': {
    id: 'whisper-large-v3-turbo',
    kind: 'transcription',
    label: 'Whisper large v3 turbo',
    repo: 'onnx-community/whisper-large-v3-turbo',
    revision: '360ebcde2559d60bb474678be3c1de9ef347d01a',
    license: 'MIT',
    licenseUrl: 'https://huggingface.co/openai/whisper-large-v3-turbo',
    files: [
      {
        path: 'config.json',
        bytes: 1_332,
        sha256: '35cd83669f75bc2867f3b3a4461850392d5e308cd6ea951c3700539883c28df1',
      },
      {
        path: 'generation_config.json',
        bytes: 3_897,
        sha256: '16f95291d2f47c944d3c2b19390bba7965666555c1ea2a0bdc850d1fab45612f',
      },
      {
        path: 'preprocessor_config.json',
        bytes: 340,
        sha256: '7ccc62c6f2765af1f3b46c00c9b5894426835a05021c8b9c01eecb6dfb542711',
      },
      {
        path: 'tokenizer.json',
        bytes: 2_480_617,
        sha256: '6d8cbd7cd0d8d5815e478dac67b85a26bbe77c1f5e0c6d76d1ce2abc0e5f21ca',
      },
      {
        path: 'tokenizer_config.json',
        bytes: 282_843,
        sha256: '844b642c73a91359722f47b35705f7174686df33d252695d8572cf9ac03a6389',
      },
      {
        path: 'onnx/encoder_model_q4.onnx',
        bytes: 424_942_775,
        sha256: '7e64b20dd7b556cb7a2c1c65d9fbf31af985323c006f993d2a9dd10083547d78',
      },
      {
        path: 'onnx/decoder_model_merged_q4.onnx',
        bytes: 334_147_222,
        sha256: '8b933ac24074a24a1635084d06a4ed37e387ef22d980f184a5fc27418e9ceeb8',
      },
    ],
    dtype: 'q4',
    device: 'webgpu',
  },
  /**
   * Speech to text, small and quick: Useful Sensors' Moonshine base (MIT), onnx-community's ONNX,
   * the 8-bit encoder and merged decoder (63.8 MB) on WebAssembly. ENGLISH only (said on its row).
   * Made for short pieces of speech: the worker gives it the recording in 30-second pieces.
   */
  'moonshine-base': {
    id: 'moonshine-base',
    kind: 'transcription',
    label: 'Moonshine base',
    repo: 'onnx-community/moonshine-base-ONNX',
    revision: 'b1e9b6aae3c3c7298f10c3798393fdf38e8fbbad',
    license: 'MIT',
    licenseUrl: 'https://huggingface.co/UsefulSensors/moonshine-base',
    files: [
      {
        path: 'config.json',
        bytes: 922,
        sha256: 'fab7241d1e9fc6c2370c4c6dfb5da79bb54d67ed9ab6b507ac51d29d2abe01d1',
      },
      {
        path: 'generation_config.json',
        bytes: 147,
        sha256: 'f9b3f711b57be7def2e50a8942f64f36ee0a55fad5b84ff93a687b6c5bcc1d44',
      },
      {
        path: 'preprocessor_config.json',
        bytes: 128,
        sha256: 'fa43a7017ef85cd1d0fba0d9aae77c8adb16990ae6f11115631f41ec5d8aa679',
      },
      {
        path: 'special_tokens_map.json',
        bytes: 3,
        sha256: 'ca3d163bab055381827226140568f3bef7eaac187cebd76878e0b63e9e442356',
      },
      {
        path: 'tokenizer.json',
        bytes: 3_761_754,
        sha256: '7b913404bdd039af4756783218af4440bc07fb7d6d8258d677e34f95b3ec416f',
      },
      {
        path: 'tokenizer_config.json',
        bytes: 135_735,
        sha256: 'edaee394565d428ea98a663ae7209cdcfeefc5585c42d7a570ff7c986df2cd15',
      },
      {
        path: 'onnx/encoder_model_quantized.onnx',
        bytes: 20_513_063,
        sha256: '1dd9ab0a7f987113d30affcba5a068d11c8f90fa0223caa3e491ade431ad9751',
      },
      {
        path: 'onnx/decoder_model_merged_quantized.onnx',
        bytes: 42_498_870,
        sha256: 'cc9f3cd6698a369c6008b41aa60aa3fb3322e7f03c9bdf19d8e6b7200afca4f3',
      },
    ],
    dtype: 'q8',
    device: 'wasm',
    arch: 'moonshine',
    languages: ['en'],
  },
  /**
   * Speech to text, Moonshine's second generation: Moonshine Streaming small (Useful Sensors /
   * Moonshine AI, MIT; the `moonshine_streaming` architecture - a sliding-window encoder), English
   * only. Workmind's ONNX for transformers.js (MIT, its card read 2026-12-07; it declares
   * `model_type: moonshine` so transformers.js 4.3.2 runs it as Moonshine - the v2 differences are
   * in the graphs), the 8-bit encoder and merged decoder (161.7 MB) on WebAssembly. Its front end
   * reads 5 ms frames and refuses a part of one: each piece padded to whole frames
   * (`MOONSHINE_FRAME`). The other community exports (Mazino0's split decoders - Mer0vin8ian's the
   * same files -, Immortalizer's merge of them) are MIT too but made for onnxruntime alone: no
   * config or preprocessor for transformers.js. Ran FOR REAL in Node (transformers.js 4.3.2 on
   * onnxruntime-node, these pinned files, 2026-12-07): the JFK clip word for word in 0.9 s; the same
   * clip unpadded is refused by its encoder.
   */
  'moonshine-streaming-small': {
    id: 'moonshine-streaming-small',
    kind: 'transcription',
    label: 'Moonshine Streaming small',
    repo: 'Workmind/moonshine-streaming-small-ONNX',
    revision: 'bfd8beba2893ce694f67ce7c7424843ba3ae91eb',
    license: 'MIT',
    licenseUrl: 'https://huggingface.co/moonshine-ai/moonshine-streaming-small',
    files: [
      {
        path: 'config.json',
        bytes: 1_745,
        sha256: '849ca79b5af5603b1e7b8eeebf67265f931c70117434446fca6f35a26fc03df1',
      },
      {
        path: 'generation_config.json',
        bytes: 163,
        sha256: 'fd54ad15ad0a14f68db3c58a8d8e5e8f3791ef95e1ea92ee46cd71b4a5d7528c',
      },
      {
        path: 'preprocessor_config.json',
        bytes: 284,
        sha256: '58d5920c0d2ada22a7254d26727dede50aad3d5692cbe755c564a639d76af70a',
      },
      {
        path: 'tokenizer.json',
        bytes: 3_761_754,
        sha256: '7b913404bdd039af4756783218af4440bc07fb7d6d8258d677e34f95b3ec416f',
      },
      {
        path: 'tokenizer_config.json',
        bytes: 301,
        sha256: 'd84ef83190b3821f41de5cc1ee258925aff99d705d1019708c037d15829d85dd',
      },
      {
        path: 'onnx/encoder_model_quantized.onnx',
        bytes: 74_923_158,
        sha256: '69c786908794eb9e2e50d7137c4e755abdde7b4bdebffd68fe0c292eee5ffc55',
      },
      {
        path: 'onnx/decoder_model_merged_quantized.onnx',
        bytes: 90_830_447,
        sha256: '3bd2e7a7e94c608b1988fa035be1f1b1f2acdbe059f7fe5cc70d85201c2835f5',
      },
    ],
    dtype: 'q8',
    device: 'wasm',
    arch: 'moonshine-streaming',
    languages: ['en'],
  },
  /**
   * Speech to text in 25 European languages: NVIDIA's Parakeet TDT 0.6B v3 (FastConformer with a
   * Token-and-Duration Transducer; punctuation and capitals; the language detected), istupakov's
   * ONNX for onnx-asr - the 8-bit encoder, the joint network and the log-mel features
   * (`nemo128.onnx`), 639.6 MB on WebAssembly. transformers.js 4.3.2 has no TDT class: the app's own
   * adapter (`nemo.ts`) runs the three on onnxruntime-web itself (`nemoParts`). CC-BY-4.0: the
   * attribution is said on its row, in its consent and on the terms page. Ran FOR REAL in Node
   * (onnxruntime-node, these pinned files): the JFK clip word for word with punctuation (11 s in
   * 1.5 s on one CPU thread) and a Russian sentence.
   */
  'parakeet-tdt-0.6b-v3': {
    id: 'parakeet-tdt-0.6b-v3',
    kind: 'transcription',
    label: 'Parakeet TDT 0.6B v3',
    repo: 'istupakov/parakeet-tdt-0.6b-v3-onnx',
    revision: '8f23f0c03c8761650bdb5b40aaf3e40d2c15f1ce',
    license: 'CC-BY-4.0',
    licenseUrl: 'https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3',
    attribution:
      'Parakeet TDT 0.6B v3 by NVIDIA, CC-BY-4.0 (creativecommons.org/licenses/by/4.0); converted to ONNX and quantized to 8 bits by istupakov',
    files: [
      {
        path: 'config.json',
        bytes: 97,
        sha256: '666903c76b9798caf2c210afd4f6cd60b08a8dbf9800ec8d7a3bc0d2148ac466',
      },
      {
        path: 'vocab.txt',
        bytes: 93_939,
        sha256: 'd58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d',
      },
      {
        path: 'nemo128.onnx',
        bytes: 139_764,
        sha256: 'a9fde1486ebfcc08f328d75ad4610c67835fea58c73ba57e3209a6f6cf019e9f',
      },
      {
        path: 'encoder-model.int8.onnx',
        bytes: 652_183_999,
        sha256: '6139d2fa7e1b086097b277c7149725edbab89cc7c7ae64b23c741be4055aff09',
      },
      {
        path: 'decoder_joint-model.int8.onnx',
        bytes: 18_202_004,
        sha256: 'eea7483ee3d1a30375daedc8ed83e3960c91b098812127a0d99d1c8977667a70',
      },
    ],
    dtype: 'q8',
    device: 'wasm',
    arch: 'parakeet-tdt',
    nemoParts: {
      preprocessor: 'nemo128.onnx',
      encoder: 'encoder-model.int8.onnx',
      decoder_joint: 'decoder_joint-model.int8.onnx',
      vocab: 'vocab.txt',
    },
    languages: [
      'bg',
      'hr',
      'cs',
      'da',
      'nl',
      'en',
      'et',
      'fi',
      'fr',
      'de',
      'el',
      'hu',
      'it',
      'lv',
      'lt',
      'mt',
      'pl',
      'pt',
      'ro',
      'sk',
      'sl',
      'es',
      'sv',
      'ru',
      'uk',
    ],
  },
  /**
   * Speech to text in 30 languages, found by itself: Qwen's Qwen3-ASR 0.6B (Apache-2.0), rhasspy's
   * export for onnxruntime with a MERGED decoder (one graph, a KV cache and any number of new
   * positions - Apache-2.0, its card read 2026-12-07) at a pinned commit: the audio encoder and the
   * Qwen3 decoder at 4 bits (MatMulNBits), each with its `.data`, the 16-bit embedding table the
   * caller reads, the tokenizer - 749 MB on WebAssembly. `qwen-asr.ts` is the app's own loop
   * (Whisper's 128-band log-mel without the 30-second padding - `qwen-asr-mel.ts` -, the encoder's
   * rows in place of `<|audio_pad|>`, greedy until `<|im_end|>`, the text after `<asr_text>`). Ran
   * FOR REAL in Node (onnxruntime-node, the pinned files): the JFK clip, a Russian, a Chinese and a
   * German sentence, word for word.
   */
  'qwen3-asr-0.6b': {
    id: 'qwen3-asr-0.6b',
    kind: 'transcription',
    label: 'Qwen3-ASR 0.6B',
    repo: 'rhasspy/qwen3-asr-0.6b-onnx-int4-merged',
    revision: '9ea8c26bbf497ef74a84ce19202ce62246af8ab4',
    license: 'Apache-2.0',
    licenseUrl: 'https://huggingface.co/Qwen/Qwen3-ASR-0.6B',
    files: [
      {
        path: 'tokenizer.json',
        bytes: 11_429_377,
        sha256: 'bd2a97b55c8f7f9c328c73ee9b9178771037e9f566dfca8e238a063d41cbac92',
      },
      {
        path: 'embed_tokens.bin',
        bytes: 311_164_928,
        sha256: 'e80150119fa5f7e56e85aed64c3a02d5c78eb7a37cfdcb973d0987316f15bee2',
      },
      {
        path: 'encoder.int4.onnx',
        bytes: 269_239,
        sha256: 'fa42c87613923c9df9576f1bb40adbe6bf14fe5e0f249f1780d9da03d4aa4b78',
      },
      {
        path: 'encoder.int4.onnx.data',
        bytes: 121_314_432,
        sha256: '25597bfb2765ac8d82fa725cbe9fe9b8322456a8db093df941def95ebbe41edb',
      },
      {
        path: 'decoder_merged.int4.onnx',
        bytes: 938_846,
        sha256: 'c98ce48230eabc98456c4555108ec554b1cdf5838661c883c168f32d77fb19d4',
      },
      {
        path: 'decoder_merged.int4.onnx.data',
        bytes: 340_130_816,
        sha256: '5b5c847632e2d74910c81285a4cf6d2479c4d57f897242e8bb3eba772dc3208b',
      },
    ],
    dtype: 'q4',
    device: 'wasm',
    arch: 'qwen3-asr',
    nemoParts: {
      tokenizer: 'tokenizer.json',
      embed: 'embed_tokens.bin',
      encoder: 'encoder.int4.onnx',
      decoder: 'decoder_merged.int4.onnx',
    },
    languages: [
      'zh',
      'en',
      'yue',
      'ar',
      'de',
      'fr',
      'es',
      'pt',
      'id',
      'it',
      'ko',
      'ru',
      'th',
      'vi',
      'ja',
      'tr',
      'hi',
      'ms',
      'nl',
      'sv',
      'da',
      'fi',
      'pl',
      'cs',
      'fil',
      'fa',
      'el',
      'hu',
      'mk',
      'ro',
    ],
  },
  /**
   * Speech to text in 25 European languages, told the language: NVIDIA's Canary 1B v2 (a
   * FastConformer encoder and a Transformer decoder; punctuation and capitals), istupakov's ONNX for
   * onnx-asr - the 8-bit encoder and decoder, 981.6 MB on WebAssembly. Its repository ships no
   * preprocessor: the log-mel features are made by the app (`nemoFeatures`, held to onnx-asr's
   * `nemo128.onnx`). transformers.js 4.3.2 has no Canary class: the app's own adapter (`nemo.ts`,
   * `loadCanary`) on onnxruntime-web itself. CC-BY-4.0, its attribution said. Ran FOR REAL in Node
   * (onnxruntime-node, these pinned files, one thread): the JFK clip in 5 s and a Russian sentence,
   * word for word.
   */
  'canary-1b-v2': {
    id: 'canary-1b-v2',
    kind: 'transcription',
    label: 'Canary 1B v2',
    repo: 'istupakov/canary-1b-v2-onnx',
    revision: '5ebc1520cef7b6b318b3526ad17adbfe00bc1bfc',
    license: 'CC-BY-4.0',
    licenseUrl: 'https://huggingface.co/nvidia/canary-1b-v2',
    attribution:
      'Canary 1B v2 by NVIDIA, CC-BY-4.0 (creativecommons.org/licenses/by/4.0); converted to ONNX and quantized to 8 bits by istupakov',
    files: [
      {
        path: 'config.json',
        bytes: 68,
        sha256: 'f90ace8e35326dcd47c7330b230644fa0835083ed1e89e2f59aa08ba10d74f54',
      },
      {
        path: 'vocab.txt',
        bytes: 208_022,
        sha256: '2c9efe6104fd29522ea27ce0e3aef5d37c690af4e5a4232e643e23ca403ffea3',
      },
      {
        path: 'encoder-model.int8.onnx',
        bytes: 859_078_138,
        sha256: '6d96e9945898e5ace48f4efecd459ca1df81859730be27b8af6b197639403ee1',
      },
      {
        path: 'decoder-model.int8.onnx',
        bytes: 170_040_374,
        sha256: '52d83aa7aad41fbbe4f9dfcd341d784735a6eb4c6eb0d3290fc27a0d8ac39abf',
      },
    ],
    dtype: 'q8',
    device: 'wasm',
    arch: 'canary',
    nemoParts: {
      encoder: 'encoder-model.int8.onnx',
      decoder: 'decoder-model.int8.onnx',
      vocab: 'vocab.txt',
    },
    languages: [
      'bg',
      'hr',
      'cs',
      'da',
      'nl',
      'en',
      'et',
      'fi',
      'fr',
      'de',
      'el',
      'hu',
      'it',
      'lv',
      'lt',
      'mt',
      'pl',
      'pt',
      'ro',
      'sk',
      'sl',
      'es',
      'sv',
      'ru',
      'uk',
    ],
  },
  /**
   * Speech to text in 35 languages, found by itself: NVIDIA's Nemotron 3.5 ASR streaming 0.6B (a
   * cache-aware FastConformer with an RNN-T decoder), jeffpeng3's ONNX - the encoder at 4 bits with
   * a dynamic chunk, the prediction network and the joint - 823.7 MB on WebAssembly. OpenMDW-1.1
   * (its card, read 2026-12-07: "permission ... to deal in the Model Materials without restriction",
   * commercial use included; no restriction on what it makes); the ONNX conversion is tagged MIT.
   * transformers.js 4.3.2 has no class for it: the app's own adapter (`nemo.ts`, `loadNemotron`) on
   * onnxruntime-web itself, the features made by the app (not normalised, as its preprocessor), the
   * encoder fed chunk by chunk with its caches. Ran FOR REAL in Node (onnxruntime-node, these pinned
   * files, one thread): the JFK clip (11 s in 5.4 s) and a Russian sentence, word for word.
   */
  'nemotron-3.5-asr': {
    id: 'nemotron-3.5-asr',
    kind: 'transcription',
    label: 'Nemotron 3.5 ASR',
    repo: 'jeffpeng3/nemotron-3.5-asr-streaming-0.6b-onnx-int4-dynamic',
    revision: '7382e961eed43484294a5479e6e341d6ae8ce386',
    license: 'OpenMDW-1.1',
    licenseUrl: 'https://openmdw.ai/license/1-1/',
    files: [
      {
        path: 'genai_config.json',
        bytes: 1_745,
        sha256: 'c0446b05504381b3284e71eaeafe2aefdd7392018e2c24a8441b9e74a917394e',
      },
      {
        path: 'vocab.txt',
        bytes: 64_024,
        sha256: 'ca88922ac5a92c911b79985b69634d7a4c2ef604d61b71bbe2982210dd77cd43',
      },
      {
        path: 'encoder.onnx',
        bytes: 459_975,
        sha256: 'b41f0ac425656bc9510d0e61af0bbe0587b402cb9c8ccb7a3bbb879e66657bcf',
      },
      {
        path: 'encoder.onnx.data',
        bytes: 765_621_248,
        sha256: '4ef0a6a1b4143058f5139390cb5b31e93e512bb0111a10520894e614998bcfb3',
      },
      {
        path: 'decoder.onnx',
        bytes: 4_398,
        sha256: '656353e1ace4b2bea6ba0eca70b8c91bd6a93349346c2dc96b0a73a0a5475b8c',
      },
      {
        path: 'decoder.onnx.data',
        bytes: 59_760_640,
        sha256: '4f2ced2289e1a62f7576ae9b42a97b972bdbc001eca8b41c4cc4c2421c0982eb',
      },
      {
        path: 'joint.onnx',
        bytes: 1_893,
        sha256: '841c642d80036ba9ac22253b401d750f63478919930cb4e24d028834a08ced17',
      },
      {
        path: 'joint.onnx.data',
        bytes: 37_822_592,
        sha256: '5e96c9d54ee68a924f58fd734cd64ddf6fa0dd0f81c981ceb1a5bac5e860d74c',
      },
    ],
    dtype: 'q4',
    device: 'wasm',
    arch: 'nemotron',
    nemoParts: {
      encoder: 'encoder.onnx',
      decoder: 'decoder.onnx',
      joint: 'joint.onnx',
      vocab: 'vocab.txt',
    },
    languages: [
      'en',
      'es',
      'de',
      'fr',
      'it',
      'ar',
      'ja',
      'ko',
      'pt',
      'ru',
      'hi',
      'zh',
      'vi',
      'he',
      'nl',
      'cs',
      'da',
      'pl',
      'no',
      'sv',
      'th',
      'tr',
      'bg',
      'el',
      'et',
      'fi',
      'hr',
      'hu',
      'lt',
      'lv',
      'ro',
      'sk',
      'uk',
      'mt',
      'sl',
    ],
  },
  /**
   * Speech to text, English: NVIDIA's Parakeet CTC 0.6B (FastConformer, CTC - one pass, no
   * decoding loop), onnx-community's ONNX, the 8-bit weights (584.3 MB, in an external data file)
   * on WebAssembly. CC-BY-4.0: the attribution the licence asks for is said on its row, in its
   * consent and on the terms page (`attribution`). ENGLISH only.
   */
  'parakeet-ctc-0.6b': {
    id: 'parakeet-ctc-0.6b',
    kind: 'transcription',
    label: 'Parakeet CTC 0.6B',
    repo: 'onnx-community/parakeet-ctc-0.6b-ONNX',
    revision: '7df2cab7aed886b8b7f80d68a8214007e4847601',
    license: 'CC-BY-4.0',
    licenseUrl: 'https://huggingface.co/nvidia/parakeet-ctc-0.6b',
    attribution:
      'Parakeet CTC 0.6B by NVIDIA, CC-BY-4.0 (creativecommons.org/licenses/by/4.0); converted to ONNX and quantized to 8 bits by onnx-community',
    files: [
      {
        path: 'config.json',
        bytes: 1_033,
        sha256: 'ca081bf2d5eb6c769dccf3c9594ac7cb35f0457a7d836cf63bb49cd36851e399',
      },
      {
        path: 'preprocessor_config.json',
        bytes: 314,
        sha256: '7f26808482a58d8dd187c4b87364810292b91ed7721e099bdbb05ca50da37a98',
      },
      {
        path: 'special_tokens_map.json',
        bytes: 279,
        sha256: 'af8c98917af6cb493513e5f1f8a35efdc28fa82cac15b2bb5f065d64f8bc904d',
      },
      {
        path: 'tokenizer.json',
        bytes: 412_363,
        sha256: 'f3f1dd45c3889ed2b5bf67180caf05f51d7d7e4948c20e5f24d8c24df9cc47aa',
      },
      {
        path: 'tokenizer_config.json',
        bytes: 634,
        sha256: '47bf2c494c913e35cad22b0fc1474721219b643a45a5f61c1456646f94699037',
      },
      {
        path: 'onnx/model_quantized.onnx',
        bytes: 1_307_464,
        sha256: 'd307e112e6f34cf61f585cb88600599e07d680471fd8c760e1f59b682fe4bd75',
      },
      {
        path: 'onnx/model_quantized.onnx_data',
        bytes: 610_974_468,
        sha256: '6d58ef59467e9a97768d1bf642a4f9db7d78e487cff67f52bf55058892adc5ff',
      },
    ],
    dtype: 'q8',
    device: 'wasm',
    arch: 'parakeet-ctc',
    languages: ['en'],
  },
  /**
   * Speech to text in 14 languages: Cohere Labs' Cohere Transcribe 03-2026 (2B, Apache-2.0 "with
   * no addendums"), onnx-community's ONNX, the 4-bit encoder and decoder (2 GB) - 4-bit weights,
   * 32-bit math: any WebGPU adapter. On the GRAPHICS CHIP only, and heavy: its graphics memory is
   * said and judged like a chat model's (`gpuMemory`). It is GIVEN the language (the app's, when it
   * is one of its 14; else English) - it does not detect one.
   */
  'cohere-transcribe': {
    id: 'cohere-transcribe',
    kind: 'transcription',
    label: 'Cohere Transcribe 03-2026',
    repo: 'onnx-community/cohere-transcribe-03-2026-ONNX',
    revision: '31b1c6211c9000d76b077ddd23b74c9090badeba',
    license: 'Apache-2.0',
    licenseUrl: 'https://huggingface.co/CohereLabs/cohere-transcribe-03-2026',
    files: [
      {
        path: 'config.json',
        bytes: 5_102,
        sha256: '09cec8fb9a44e8c278b23efd2b8afbf29e560c2eb2b5c1a6b448d8b33a6632bf',
      },
      {
        path: 'generation_config.json',
        bytes: 233,
        sha256: 'dd575639e03b2651c2ecad52c1a51e6126d2a516780cfe85e7b4517f05bd9754',
      },
      {
        path: 'preprocessor_config.json',
        bytes: 565,
        sha256: '25dee36a3a47950bbed2e8c7332e99a87f1b3244864db23f972ccd4121eb469d',
      },
      {
        path: 'processor_config.json',
        bytes: 634,
        sha256: 'b362db9538c695d84be46232025d8488423bd47a0fa3412d6019ec32c0615940',
      },
      {
        path: 'tokenizer.json',
        bytes: 1_152_395,
        sha256: 'e263c0ba13be0f0803705b002756908f84efc6e75a4c273231a01c4371908a2b',
      },
      {
        path: 'tokenizer_config.json',
        bytes: 4_549,
        sha256: '4c8fec06c9e195180299db3baa370d0090be68ec611cadcf54c43217a306ca05',
      },
      {
        path: 'onnx/encoder_model_q4.onnx',
        bytes: 1_400_792,
        sha256: 'de0f7e2c5f4c2e46e3704704a3cb41153ed45f5af07530b4b1d34f895c36db4b',
      },
      {
        path: 'onnx/encoder_model_q4.onnx_data',
        bytes: 2_016_067_072,
        sha256: 'c5c668cc8c5951c789893ad25b06c654fc7cced7fb0989ad7ef0fb44a0554ee6',
      },
      {
        path: 'onnx/decoder_model_merged_q4.onnx',
        bytes: 193_099,
        sha256: 'a565cdfa7ad3e12e1149e8cdcf519ade36f9e76c43038471c876c25893f8f8bf',
      },
      {
        path: 'onnx/decoder_model_merged_q4.onnx_data',
        bytes: 108_855_296,
        sha256: '9223643714186378c6aa0c95439d74298ed25d40b43b6737c55c016055ceb1ee',
      },
    ],
    dtype: 'q4',
    device: 'webgpu',
    arch: 'cohere-asr',
    languages: ['en', 'de', 'fr', 'it', 'es', 'pt', 'el', 'nl', 'pl', 'ar', 'vi', 'zh', 'ja', 'ko'],
    gpuMemory: 2.5 * GB,
  },
  /**
   * Speech to text: IBM's Granite Speech 5.0 2B (Apache-2.0), IBM's own ONNX for transformers.js:
   * the audio encoder at 4 bits with 32-bit math, the embeddings and the language model at 4 bits
   * with 16-BIT math (`q4f16` - onnxruntime-web runs those only where the adapter has
   * `shader-f16`): offered only there (`f16`), refused by the worker anywhere else. 1.6 GB. It
   * finds the language itself (English, French, German, Spanish, Portuguese, Japanese).
   */
  'granite-speech-2b': {
    id: 'granite-speech-2b',
    kind: 'transcription',
    label: 'Granite Speech 5.0 2B',
    repo: 'ibm-granite/granite-speech-5.0-2b-ONNX',
    revision: 'a9cf1d13d045d65813b4bc80bde8fdd62db4c35c',
    license: 'Apache-2.0',
    licenseUrl: 'https://huggingface.co/ibm-granite/granite-speech-5.0-2b',
    files: [
      {
        path: 'chat_template.jinja',
        bytes: 193,
        sha256: 'e3219da52634178f68696475ea4518ade9d1b5c9a71b825f28312b73afc432c0',
      },
      {
        path: 'config.json',
        bytes: 2_589,
        sha256: '02b51bee4d1d43b5a97b3790b4bfa6b33eba10615b6e95a3a1b664ddc72ec793',
      },
      {
        path: 'generation_config.json',
        bytes: 234,
        sha256: '49e27b593a1057329889c68003977df06a12b1b2218568644c5bd45d5cba3e82',
      },
      {
        path: 'preprocessor_config.json',
        bytes: 335,
        sha256: '8fe82953593c3bd01c3577e5849f4c659122074e2cca632138892f378f148167',
      },
      {
        path: 'processor_config.json',
        bytes: 415,
        sha256: 'a9da8ef4f301c6d189bb5aba7ecf1fa64eee4a752853ae3533d18def74149a27',
      },
      {
        path: 'tokenizer.json',
        bytes: 4_131_268,
        sha256: '66e62df31f24dbae69a580f0eb05966504c8b5946d09bc1efbd1a2da1af5b5af',
      },
      {
        path: 'tokenizer_config.json',
        bytes: 675,
        sha256: '874a26731ee9f4f9932f8e2f21951ce08b36efb5e5b704a58d39d4c21b7a809d',
      },
      {
        path: 'onnx/audio_encoder_q4.onnx',
        bytes: 349_494,
        sha256: '65ea640f0557bc1c0bed768ed42ee12b0c0afd57ff22a1f202e91345d43f2ad4',
      },
      {
        path: 'onnx/audio_encoder_q4.onnx_data',
        bytes: 658_277_008,
        sha256: '210bf66d52d0c8aced5dd0819f5d0958cd5f2cae75acde163fc49a78c3275a58',
      },
      {
        path: 'onnx/embed_tokens_q4f16.onnx',
        bytes: 1_064,
        sha256: '5bd332cac37108126d86a686e1683bdcdc3ef62dc02caa99bdadad552a365cea',
      },
      {
        path: 'onnx/embed_tokens_q4f16.onnx_data',
        bytes: 118_817_952,
        sha256: 'b265c93bb0628ae21177033fd80bee89859210c9cc0674886ef9a8198ed5c687',
      },
      {
        path: 'onnx/decoder_model_merged_q4f16.onnx',
        bytes: 437_192,
        sha256: 'fff26602eb8fc32e8861ef730b8db8ebdcba588599a6b82f8643aab86641448c',
      },
      {
        path: 'onnx/decoder_model_merged_q4f16.onnx_data',
        bytes: 947_786_912,
        sha256: '74b722b1d979c0457049fb224b93a4d3d8b11e5c008e93d126382f080dedc38e',
      },
    ],
    dtype: { audio_encoder: 'q4', embed_tokens: 'q4f16', decoder_model_merged: 'q4f16' },
    device: 'webgpu',
    f16: true,
    arch: 'granite-speech',
    languages: ['en', 'fr', 'de', 'es', 'pt', 'ja'],
    gpuMemory: 2 * GB,
  },
  /**
   * Speech to text in 13 languages: Mistral's Voxtral Mini 4B Realtime 2602 (Apache-2.0),
   * onnx-community's ONNX, all three parts at 4 bits with 32-bit math (3 GB). The HEAVIEST model
   * here: on the graphics chip only, its graphics memory said and judged like a chat model's - not
   * offered where the browser does not say it has the memory. It finds the language itself.
   */
  'voxtral-mini-realtime': {
    id: 'voxtral-mini-realtime',
    kind: 'transcription',
    label: 'Voxtral Mini 4B Realtime',
    repo: 'onnx-community/Voxtral-Mini-4B-Realtime-2602-ONNX',
    revision: 'db34633130c460bd650644fc18dc90710d9f3e38',
    license: 'Apache-2.0',
    licenseUrl: 'https://huggingface.co/mistralai/Voxtral-Mini-4B-Realtime-2602',
    files: [
      {
        path: 'config.json',
        bytes: 2_022,
        sha256: '14c5af7a81dff48758b4eea6c91153a5ecbd7d8ebb52bda9e6f1944dcba73357',
      },
      {
        path: 'generation_config.json',
        bytes: 221,
        sha256: '56e057ccc68f076734cdf4d89f4a02a41aa937956e27a0d644f7881722d23c00',
      },
      {
        path: 'preprocessor_config.json',
        bytes: 335,
        sha256: '4e59830600a4066bcd9f5c2262c8c844ff22dfaec687241ba965c9f2845d0e39',
      },
      {
        path: 'processor_config.json',
        bytes: 384,
        sha256: '5fbc4247e0b3b72c1b501b872c4fd6432b1f0fcc1939dcdf1fa5142c6d2ce070',
      },
      {
        path: 'tokenizer.json',
        bytes: 12_603_033,
        sha256: 'fb02164f7d690cd69691afbd73d346288005eaf15dc225a1084997b0a7517a23',
      },
      {
        path: 'tokenizer_config.json',
        bytes: 178_274,
        sha256: '7112ad87c0735d90a83d41a0c2e50f5105de38c85a378670e6e5d483eb5ae0ef',
      },
      {
        path: 'onnx/audio_encoder_q4.onnx',
        bytes: 415_778,
        sha256: '637c2c207b576f68e1c5b248745452cc44eb78623014cfdb2bebc3d7494b813b',
      },
      {
        path: 'onnx/audio_encoder_q4.onnx_data',
        bytes: 661_142_528,
        sha256: '3974c1d61e76ec57eb8494204896475114981474c0db6eb6a20f54560ab3382a',
      },
      {
        path: 'onnx/embed_tokens_q4.onnx',
        bytes: 857,
        sha256: '202fb30fc3b9fd508f80ad63e6040fc38b774a75a5a3c114f27a0f910f69a915',
      },
      {
        path: 'onnx/embed_tokens_q4.onnx_data',
        bytes: 257_949_696,
        sha256: '3c683731c5e37dc210b4913f6367675855dd3e1e1fdbc2bed9c9fc65f6ae4cb1',
      },
      {
        path: 'onnx/decoder_model_merged_q4.onnx',
        bytes: 290_208,
        sha256: '86b16b9677b88d78d6a8a338120e588df696794cbd0bba9888d79ef359c5c555',
      },
      {
        path: 'onnx/decoder_model_merged_q4.onnx_data',
        bytes: 2_006_732_800,
        sha256: 'c60954299c3fb400d72b47330207e0cfeeb9d742faffde3e7dde10f09407fce3',
      },
      {
        path: 'onnx/decoder_model_merged_q4.onnx_data_1',
        bytes: 257_949_696,
        sha256: '3c683731c5e37dc210b4913f6367675855dd3e1e1fdbc2bed9c9fc65f6ae4cb1',
      },
    ],
    dtype: 'q4',
    device: 'webgpu',
    arch: 'voxtral-realtime',
    languages: ['en', 'fr', 'es', 'de', 'ru', 'zh', 'ja', 'it', 'pt', 'nl', 'ar', 'hi', 'ko'],
    gpuMemory: 3.5 * GB,
  },

  /**
   * Pictures (`generate_image` "On this device"): DeepSeek's Janus-Pro-1B, onnx-community's ONNX
   * for transformers.js (`MultiModalityCausalLM.generate_images`): 576 image tokens, one at a
   * time, with classifier-free guidance, then the VQ decoder - a 384 × 384 picture. Its parts:
   * the language model (4-bit, 32-bit math - any adapter, no `shader-f16`), the image head, the
   * image tokens' embeddings and the decoder on the graphics chip; the prompt's embeddings (8-bit,
   * run once a picture) and the text head (never run for a picture, loaded by the runtime all the
   * same) on the CPU of the same runtime - 1.5 GB in all. Chosen over SD-Turbo (2026-12-06):
   * SD-Turbo is under the Stability AI Community License (a revenue cap, registration for
   * commercial use, "Powered by Stability AI", an acceptable-use policy; its ONNX builds for the
   * web still carry the earlier non-commercial licence) and its UNet needs 16-bit math to fit
   * (1.7 GB fp16, 3.4 GB fp32). Janus-Pro's code is MIT; the weights are under the DeepSeek Model
   * License (commercial use allowed, with the use restrictions of its Attachment A - named in the
   * consent).
   */
  'janus-pro-1b': {
    id: 'janus-pro-1b',
    kind: 'image',
    label: 'Janus-Pro-1B',
    repo: 'onnx-community/Janus-Pro-1B-ONNX',
    revision: '04efdf2e36cb07a034b0d94f7322356b292f0418',
    license: 'DeepSeek Model License',
    licenseUrl: 'https://github.com/deepseek-ai/Janus/blob/main/LICENSE-MODEL',
    files: [
      {
        path: 'config.json',
        bytes: 1_888,
        sha256: '211520b35aa61bbc07db2cbdc9584abceb2b19d26ae5219998ad50037d6a9d71',
      },
      {
        path: 'generation_config.json',
        bytes: 167,
        sha256: '44328aebd31137f591cce9bf3c82a290785e18cb293e99f2410de52b78f04066',
      },
      {
        path: 'preprocessor_config.json',
        bytes: 346,
        sha256: '4dae4dc1bda762bdc84b887b2d3339f21935a15ff716b3049490d96935f7f12a',
      },
      {
        path: 'processor_config.json',
        bytes: 288,
        sha256: '0e9cc77ac444a91691215ac4e61d2c832b25c44ab006f1b7c85b91880478c5c4',
      },
      {
        path: 'special_tokens_map.json',
        bytes: 344,
        sha256: '0db13daead5880bf635018dd15996e4dbe7b4333860794cee2b5d6559edaecae',
      },
      {
        path: 'tokenizer.json',
        bytes: 4_718_995,
        sha256: 'cd187abdb6927a04ff0214b2d3fa05f4131de66298c8b3b75fbc25ce5f7faff2',
      },
      {
        path: 'tokenizer_config.json',
        bytes: 1_355,
        sha256: 'e72af0754f6460a71590afaae8e9666e709eabc35cd2a68fcd2a349f06bbd53e',
      },
      {
        path: 'onnx/prepare_inputs_embeds_quantized.onnx',
        bytes: 523_040_991,
        sha256: '2975673222d1522f3a5a9847c3c35376c7e476d5000c419fccb8217f3bf7e92a',
      },
      {
        path: 'onnx/language_model_q4.onnx',
        bytes: 779_633_963,
        sha256: 'acdf40d04c8b0a42afbc1289332ac706b9ff2a9d7dd4bbd4806a5e5c9e388ca0',
      },
      {
        path: 'onnx/lm_head_q4.onnx',
        bytes: 131_072_477,
        sha256: 'b1436d760db25589d6f27528e3841500b3294b47e69c15318182baa1aa6470e4',
      },
      {
        path: 'onnx/gen_head_q4.onnx',
        bytes: 23_669_258,
        sha256: 'f447b2f77cdfa88c0675553423fce2401a3612ee87707cd258827fa315f4c657',
      },
      {
        path: 'onnx/gen_img_embeds_q4.onnx',
        bytes: 3_205_586,
        sha256: '159725b8d897c65d83448fa098259096893410189866e78fd61750048ce0d29f',
      },
      {
        path: 'onnx/image_decode_q4.onnx',
        bytes: 170_460_670,
        sha256: '850954e84b253682a8ad8c582ffe07f0b295fbed5ff3e69e02e33f64aafd358d',
      },
    ],
    dtype: {
      prepare_inputs_embeds: 'q8',
      language_model: 'q4',
      lm_head: 'q4',
      gen_head: 'q4',
      gen_img_embeds: 'q4',
      image_decode: 'q4',
    },
    sessions: {
      prepare_inputs_embeds: 'wasm',
      language_model: 'webgpu',
      lm_head: 'wasm',
      gen_head: 'webgpu',
      gen_img_embeds: 'webgpu',
      image_decode: 'webgpu',
    },
    device: 'webgpu',
  },
  /**
   * Pictures on this device with no graphics chip: LCM-Dreamshaper v7 (a Latent Consistency Model
   * distilled from DreamShaper 7, a fine-tune of Stable Diffusion 1.5) - four steps, a 512 × 512
   * picture. davidb727's copy of SimianLuo's ONNX export with the UNet's weights at 8 bits
   * (dynamic int8 - `MatMulInteger` / `ConvInteger`, CPU kernels), the CLIP text encoder and the
   * VAE decoder unchanged - 1.4 GB, on WebAssembly. The app's own pipeline runs it (`lcm.ts`:
   * the CLIP tokenizer, LCM's scheduler, the UNet loop, the decoder; `nemoParts` names the
   * parts). Under the CreativeML OpenRAIL-M licence (the copy's LICENSE and NOTICE: the upstream
   * repository says MIT, but the weights it derives from are OpenRAIL-M, whose use restrictions
   * apply - said in the consent before the yes). Why not on the graphics chip (checked 2026-12-07):
   * the 16-bit builds are either without a licence (aislamov's) or made for DirectML (the Olive
   * build's `GroupNorm`, which neither onnxruntime's CPU nor its WebGPU backend has), and the
   * 32-bit UNet's 3.4 GB of weights do not fit the 4 GB of a WebAssembly runtime's memory.
   */
  'lcm-dreamshaper-v7': {
    id: 'lcm-dreamshaper-v7',
    kind: 'image',
    label: 'LCM-Dreamshaper v7',
    repo: 'davidb727/lcm-dreamshaper-v7-int8',
    revision: 'd3bc0838ec4708d292d867b51484dfb0c351c7e7',
    license: 'OpenRAIL-M',
    licenseUrl:
      'https://huggingface.co/davidb727/lcm-dreamshaper-v7-int8/blob/d3bc0838ec4708d292d867b51484dfb0c351c7e7/LICENSE',
    files: [
      {
        path: 'tokenizer/vocab.json',
        bytes: 1_059_962,
        sha256: 'e089ad92ba36837a0d31433e555c8f45fe601ab5c221d4f607ded32d9f7a4349',
      },
      {
        path: 'tokenizer/merges.txt',
        bytes: 524_619,
        sha256: '9fd691f7c8039210e0fced15865466c65820d09b63988b0174bfe25de299051a',
      },
      {
        path: 'text_encoder/model.onnx',
        bytes: 492_588_002,
        sha256: '767d3fad6f9d5c0067f420f7227cb2b9816b6237216d35dcad006bcad9a1f65c',
      },
      {
        path: 'unet/model.onnx',
        bytes: 3_054_356,
        sha256: '487cddff25f4e2fdf4e8f09f23e54fe4a2aa68afe710645c5441401091773745',
      },
      {
        path: 'unet/model.onnx.data',
        bytes: 860_934_400,
        sha256: '5e254ceb35b79da4ec472c282456110073e7af31a8224691af870b8f0134e4c1',
      },
      {
        path: 'vae_decoder/model.onnx',
        bytes: 198_093_688,
        sha256: '0ea3df9f76ff9de5cea29106f246bf9b71297d418b013404f91dae5a0ddba98e',
      },
    ],
    dtype: 'q8',
    device: 'wasm',
    painter: 'lcm',
    useRestrictions: true,
    nemoParts: {
      vocab: 'tokenizer/vocab.json',
      merges: 'tokenizer/merges.txt',
      text: 'text_encoder/model.onnx',
      unet: 'unet/model.onnx',
      vae: 'vae_decoder/model.onnx',
    },
  },
  /**
   * Read aloud ON THIS DEVICE in a voice of the model's own: Supertone's Supertonic 3 (OpenRAIL-M:
   * any lawful use, commercial too, with the use restrictions of its Attachment A - said in the
   * consent, `od.ttsLicence`, and on `/terms/`), open-world-group's ONNX for transformers.js (the
   * official graphs in its three-model layout, the weights unchanged). 31 languages, ten preset
   * voices (F1-F5, M1-M5), 44.1 kHz. On WebAssembly as its card advises there: the text encoder and
   * the vocoder at 32 bits, the denoiser at 8 (the same word error rate, 2.6 times faster) - 198 MB,
   * any browser. No phonemizer: its tokenizer reads the text itself (no eSpeak, no GPL).
   */
  'supertonic-3': {
    id: 'supertonic-3',
    kind: 'speech',
    label: 'Supertonic 3',
    repo: 'open-world-group/Supertonic-3-ONNX',
    revision: '0642207fc25f1a390cde0d7a4536de477d372b4a',
    license: 'OpenRAIL-M',
    licenseUrl: 'https://huggingface.co/supertone-oss-archive/supertonic-3/blob/main/LICENSE',
    useRestrictions: true,
    files: [
      {
        path: 'config.json',
        bytes: 248,
        sha256: 'c3a83525979fc6bd9364806c776dbe7b794d89f607a0583d2daaa82cf05e6f98',
      },
      {
        path: 'tokenizer.json',
        bytes: 184_532,
        sha256: 'd79d9c9d2d6f20c7aa24c90ed813cacb4ec357f9c2f205937c09c2a1daf0924a',
      },
      {
        path: 'tokenizer_config.json',
        bytes: 120,
        sha256: '3cc9ab497121c40a8e96de13b6e1182286e0718c9d7fb4741478843a25de3639',
      },
      {
        path: 'onnx/text_encoder.onnx',
        bytes: 40_268_818,
        sha256: '033c428baf08080ca9182ef31ff8d7f573abd4a0a2e20ff1027cfcc0cfcdeeba',
      },
      {
        path: 'onnx/latent_denoiser_quantized.onnx',
        bytes: 65_477_984,
        sha256: 'bc483663f05719ec82f66f7b06e18e115267b182ac436d411336f2afca9f6c44',
      },
      {
        path: 'onnx/voice_decoder.onnx',
        bytes: 101_435_767,
        sha256: '06b5f91037a6599f471b88ff458eb6db52acb0ca27caa6a6050338a7dd3c1d09',
      },
      {
        path: 'voices/F1.bin',
        bytes: 51_712,
        sha256: '019785697aca6281e17cfce81e5a2d84fd88d76a4c94b0aed68c78babeaf1583',
      },
      {
        path: 'voices/F2.bin',
        bytes: 51_712,
        sha256: '86e36ecdf30408950ef0dd1cc279cba59ba00dfc6dc7ecf1d32cddd5c507c8cb',
      },
      {
        path: 'voices/F3.bin',
        bytes: 51_712,
        sha256: 'd903a7f68bf47074f2156923e5fdf8879db61e801c96541f4750b4bd6050a0e7',
      },
      {
        path: 'voices/F4.bin',
        bytes: 51_712,
        sha256: '61c6d9eb706739bd55e12547b53b1eaa9f9afda0ddc1f7b6d4f19c6ae6a5fcc8',
      },
      {
        path: 'voices/F5.bin',
        bytes: 51_712,
        sha256: 'c2d044f0af29f6b6e8dc4982a93faeb395a9f8e8b86125d30a8dcafa886e2f05',
      },
      {
        path: 'voices/M1.bin',
        bytes: 51_712,
        sha256: '557ffde80ca66147001f1748fe28b22678ed32074ef418e5207fecfaebeb61b5',
      },
      {
        path: 'voices/M2.bin',
        bytes: 51_712,
        sha256: '49f01b6ac1194483ca75fefb046481f22e395c15fa0f8c3e3986d77369c1caeb',
      },
      {
        path: 'voices/M3.bin',
        bytes: 51_712,
        sha256: 'aa9b632f93c1f41a0e93c1f98cd64a11a0f4f7ef895b4d6aa9e79bf7584a4172',
      },
      {
        path: 'voices/M4.bin',
        bytes: 51_712,
        sha256: '4fbb02d3723ed7934b3993025dada03485f463eef93828b8782b4f54c8efd1bf',
      },
      {
        path: 'voices/M5.bin',
        bytes: 51_712,
        sha256: 'b0ace32c5912363283942a4a5b069512f54b184fdc8ea45a07bbb4e121acdaef',
      },
    ],
    dtype: { text_encoder: 'fp32', latent_denoiser: 'q8', voice_decoder: 'fp32' },
    device: 'wasm',
    tts: 'supertonic',
    languages: [
      'en',
      'ko',
      'ja',
      'ar',
      'bg',
      'cs',
      'da',
      'de',
      'el',
      'es',
      'et',
      'fi',
      'fr',
      'hi',
      'hr',
      'hu',
      'id',
      'it',
      'lt',
      'lv',
      'nl',
      'pl',
      'pt',
      'ro',
      'ru',
      'sk',
      'sl',
      'sv',
      'tr',
      'uk',
      'vi',
    ],
    voices: ['F1', 'F2', 'F3', 'F4', 'F5', 'M1', 'M2', 'M3', 'M4', 'M5'],
  },
  /**
   * Read aloud ON THIS DEVICE in English: hexgrad's Kokoro-82M (Apache-2.0), onnx-community's ONNX,
   * the 8-bit weights on WebAssembly (88.2 MB) and its English voices only - American (`a*`) and
   * British (`b*`), 28 of them; a language other than English is read by the device's voice. Its
   * phonemes come from misaki-js (Apache-2.0, Kokoro's own G2P ported to JavaScript - NEVER the npm
   * `phonemizer` or `kokoro-js`, which carry eSpeak NG under the GPL; `tests/device-kokoro.test.ts`
   * holds the lockfile and the build to that), whose data this site serves (`KOKORO_G2P_BYTES`,
   * said in its consent with the runtime).
   */
  'kokoro-82m-en': {
    id: 'kokoro-82m-en',
    kind: 'speech',
    label: 'Kokoro-82M (English)',
    repo: 'onnx-community/Kokoro-82M-v1.0-ONNX',
    revision: '1939ad2a8e416c0acfeecc08a694d14ef25f2231',
    license: 'Apache-2.0',
    licenseUrl: 'https://huggingface.co/hexgrad/Kokoro-82M',
    files: [
      {
        path: 'config.json',
        bytes: 44,
        sha256: 'df34b4f930b23447cd4dc410fabfb42eb3f24e803e6c3f97d618fb359380a36f',
      },
      {
        path: 'tokenizer.json',
        bytes: 3_497,
        sha256: '77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34',
      },
      {
        path: 'tokenizer_config.json',
        bytes: 113,
        sha256: 'be1cb066d6ef6b074b3f15e6a6dd21ac88ff3cdaedf325f0aaed686c70f75d20',
      },
      {
        path: 'onnx/model_quantized.onnx',
        bytes: 92_361_116,
        sha256: 'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478',
      },
      {
        path: 'voices/af_alloy.bin',
        bytes: 522_240,
        sha256: 'c4a6b876047fd7fb472edf4ebd63cfac7c3b958a7cae7c106e8f038ca6308c45',
      },
      {
        path: 'voices/af_aoede.bin',
        bytes: 522_240,
        sha256: '4a004c33430762e2461eedb2013fad808ef4ab3121f5300f554476caf58d8361',
      },
      {
        path: 'voices/af_bella.bin',
        bytes: 522_240,
        sha256: 'f69d836209b78eb8c66e75e3cda491e26ea838a3674257e9d4e5703cbaf55c8b',
      },
      {
        path: 'voices/af_heart.bin',
        bytes: 522_240,
        sha256: 'd583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b',
      },
      {
        path: 'voices/af_jessica.bin',
        bytes: 522_240,
        sha256: 'a240a5e3c15b43563d6e923bdca8ef5613a23471d9b77653694012435df23bd8',
      },
      {
        path: 'voices/af_kore.bin',
        bytes: 522_240,
        sha256: '9be5221b6a941c04b561959b8ff0b06e809444dcc4ab7e75a7b23606f691819e',
      },
      {
        path: 'voices/af_nicole.bin',
        bytes: 522_240,
        sha256: 'cd2191ab31b914ed7b318416b0e4440fdf392ddad9106a060819aa600a64f59a',
      },
      {
        path: 'voices/af_nova.bin',
        bytes: 522_240,
        sha256: '18778272caa0d0eebaea251c35fd635f038434f9eee5e691d02a174bd328414f',
      },
      {
        path: 'voices/af_river.bin',
        bytes: 522_240,
        sha256: '00a2bcf82b1d86e8f19902ede58c65ccf6c0e43b44b7d74fad54e5d8933c9c30',
      },
      {
        path: 'voices/af_sarah.bin',
        bytes: 522_240,
        sha256: '4409fbc125afabacc615d94db5398d847006a737b0247d6892b7a9a0007a2f0a',
      },
      {
        path: 'voices/af_sky.bin',
        bytes: 522_240,
        sha256: '4435255c9744f3f31659e0d714ab7689bf65d9e77ec1cce060f083912614f0b9',
      },
      {
        path: 'voices/am_adam.bin',
        bytes: 522_240,
        sha256: '162b035ed91cfc48b6046982184c645f72edcdd1b82843347f605d7bf7b15716',
      },
      {
        path: 'voices/am_echo.bin',
        bytes: 522_240,
        sha256: '3968b92c3c4cd1c4416dbded36c13eaa388a90d5788d02a13e4d781f5f8cf3c3',
      },
      {
        path: 'voices/am_eric.bin',
        bytes: 522_240,
        sha256: 'e8b5be17edd1e3636901ce7598baafe2dc8dd8ff707a0c23bf9e461add7e2832',
      },
      {
        path: 'voices/am_fenrir.bin',
        bytes: 522_240,
        sha256: 'c27989f741f7ee34d273a39d8a595cc0837d35f5ced9a29b7cc162614616df43',
      },
      {
        path: 'voices/am_liam.bin',
        bytes: 522_240,
        sha256: '52403be32fd047c6a44517cb0bcd6b134f2a18baa73e70ef41651e0eab921ade',
      },
      {
        path: 'voices/am_michael.bin',
        bytes: 522_240,
        sha256: '1d1f21dd8da39c30705cd4c75d039d265e9bc4a2a93ed09bc9e1b1225eb95ba1',
      },
      {
        path: 'voices/am_onyx.bin',
        bytes: 522_240,
        sha256: 'da5d135b424164916d75a68ffb4c2abce3d7d5ccc82dd1ee6cf447ce286145e6',
      },
      {
        path: 'voices/am_puck.bin',
        bytes: 522_240,
        sha256: 'fcf73c989033e9233e0b98713eca600c8c74dcc1614b37009d5450ff4a2274a0',
      },
      {
        path: 'voices/am_santa.bin',
        bytes: 522_240,
        sha256: '61150cf726ab6c5ed7a99f90a304f91f5a72c00c592e89ec94e5df11c319227a',
      },
      {
        path: 'voices/bf_alice.bin',
        bytes: 522_240,
        sha256: '08afa6ba24da61ea5e8efa139e5aadc938d83f0a6da5a900adaf763ac1da5573',
      },
      {
        path: 'voices/bf_emma.bin',
        bytes: 522_240,
        sha256: '669fe0647f9dd04fcab92f1439a40eeb4c8b4ab1f82e4996fe3d918ce4a63b73',
      },
      {
        path: 'voices/bf_isabella.bin',
        bytes: 522_240,
        sha256: '3754352c4aaa46d17f27654ab7518d65b62ad6163a0f55a5f4330c2da2c4e94f',
      },
      {
        path: 'voices/bf_lily.bin',
        bytes: 522_240,
        sha256: '5e0ee32ebe64a467124976b14e69590746f1c4ce41a12b587a50c862edfea335',
      },
      {
        path: 'voices/bm_daniel.bin',
        bytes: 522_240,
        sha256: '6b3194bbceffb746733cbc22c8f593dd44e401a71d53895a2dca891bc595a1e8',
      },
      {
        path: 'voices/bm_fable.bin',
        bytes: 522_240,
        sha256: 'f889083196807b4adb15e9204252165f503b8d33d3982e681c52443c49d798f1',
      },
      {
        path: 'voices/bm_george.bin',
        bytes: 522_240,
        sha256: 'c4b235a4c1f2cd3b939fed08b899ce9385638b763f7b73a59616c4fc9bd6c9bc',
      },
      {
        path: 'voices/bm_lewis.bin',
        bytes: 522_240,
        sha256: 'b8f671cef828c30e66fdf0b0756a76bba58f6bb3398cbbf27058642acbcedb97',
      },
    ],
    dtype: 'q8',
    device: 'wasm',
    tts: 'kokoro',
    languages: ['en'],
    voices: [
      'af_heart',
      'af_alloy',
      'af_aoede',
      'af_bella',
      'af_jessica',
      'af_kore',
      'af_nicole',
      'af_nova',
      'af_river',
      'af_sarah',
      'af_sky',
      'am_adam',
      'am_echo',
      'am_eric',
      'am_fenrir',
      'am_liam',
      'am_michael',
      'am_onyx',
      'am_puck',
      'am_santa',
      'bf_alice',
      'bf_emma',
      'bf_isabella',
      'bf_lily',
      'bm_daniel',
      'bm_fable',
      'bm_george',
      'bm_lewis',
    ],
  },
  /**
   * Read aloud ON THIS DEVICE in one of nine voices, in ten languages: Qwen's Qwen3-TTS 12 Hz 0.6B
   * CustomVoice (Apache-2.0), danyalmalik's split for onnxruntime-web's WebGPU backend (Apache-2.0;
   * ONLY its weights - the app it was made for is under another licence, and none of its code is
   * used): the text and codec embeddings, the talker (4-bit weights, 32-bit math and KV cache) and
   * the code predictor (8-bit), and the speech decoder from the codec's OWN repository (`from`) -
   * 658 MB. The app's own loop runs them (`qwen-tts.ts`, on onnxruntime-web itself: `nemoParts`
   * names the parts). WebGPU ONLY: its attention normalises Q and K inside the fused
   * GroupQueryAttention, which onnxruntime runs on WebGPU (and CUDA) only - its CPU refuses it.
   * No `shader-f16`. A language it lacks is read by the device's voice.
   */
  'qwen3-tts-0.6b': {
    id: 'qwen3-tts-0.6b',
    kind: 'speech',
    label: 'Qwen3-TTS 0.6B',
    repo: 'danyalmalik/Qwen3-TTS-12Hz-0.6B-CustomVoice-ONNX-WebGPU',
    revision: 'ccdd14012062ee383dda616d7799cc955924af8a',
    license: 'Apache-2.0',
    licenseUrl: 'https://huggingface.co/Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice',
    files: [
      {
        path: 'tokenizer.json',
        bytes: 11_423_986,
        sha256: '09267689b8362020b9763b65dd5be7e086b31e28d72e02837a9e781de9a91bc7',
      },
      {
        path: 'text_embed_q4.onnx',
        bytes: 97_239_399,
        sha256: '6a0d7fa5c29e1a60ccce507a92827ddb432ddf49dfea8c166a886c5c7d138df9',
      },
      {
        path: 'codec_embed_q4.onnx',
        bytes: 21_627_240,
        sha256: 'e5f424a00c8c565f1d660f6dffd69ff3be9bceeacdd55b5c0eb936bd72958cd5',
      },
      {
        path: 'talker/model.onnx',
        bytes: 276_512,
        sha256: '2edc5aed01da638848a17123ee0673782d6d5a406339969e4198e555a2ab8ff3',
      },
      {
        path: 'talker/model.onnx.data',
        bytes: 301_203_456,
        sha256: '026537338baf696232457b7e624a9c8794f16caa358a5a8cc88d92f61a091e3c',
      },
      {
        path: 'code_predictor/model.onnx',
        bytes: 56_354,
        sha256: '6ac4c6c4cc831ff024015537d1ae16c0d3e72b17e4ef512c4c5924a26a7b7a4c',
      },
      {
        path: 'code_predictor/model.onnx.data',
        bytes: 157_483_008,
        sha256: '35284527836a5c52836f58d4fe0e140eb3a9a442cbeed44cd8d494c5eb056bf8',
      },
      {
        path: 'tok_decoder_q4.onnx',
        bytes: 100_611_208,
        sha256: '75b53ce2ef29c390eeda17c6ffd76a34cf05cef9e0da0de05c42dfe563084a93',
        from: {
          repo: 'danyalmalik/Qwen3-TTS-Tokenizer-12Hz-ONNX-WebGPU',
          revision: 'b2aa169358f3ba36110a9c9ce7d5a75209e39b7f',
        },
      },
    ],
    dtype: 'q4',
    device: 'webgpu',
    gpuMemory: GB,
    tts: 'qwen3',
    nemoParts: {
      tokenizer: 'tokenizer.json',
      text: 'text_embed_q4.onnx',
      codec: 'codec_embed_q4.onnx',
      talker: 'talker/model.onnx',
      predictor: 'code_predictor/model.onnx',
      decoder: 'tok_decoder_q4.onnx',
    },
    languages: ['en', 'zh', 'ja', 'ko', 'de', 'fr', 'ru', 'pt', 'es', 'it'],
    voices: ['ryan', 'aiden', 'vivian', 'serena', 'uncle_fu', 'dylan', 'eric', 'ono_anna', 'sohee'],
  },
  /**
   * Read aloud ON THIS DEVICE in 30 languages, at 48 kHz: OpenBMB's VoxCPM2 (2B, Apache-2.0; a
   * diffusion autoregressive model - continuous audio latents, no audio tokens), danyalmalik's split
   * for onnxruntime-web's WebGPU backend (Apache-2.0, its LICENSE shipped; ONLY its weights and its
   * card's description of the generation - the app it was made for is under another licence, and
   * none of its code is used or read): the text embedding, the 28-layer base LM and the 8-layer
   * residual LM with their KV caches, the bridge, the patch encoder and one DiT step (4-bit
   * weights, 32-bit math), the AudioVAE decoder (8-bit convolutions) - 1.5 GB, every file pinned.
   * The app's own loop runs them (`voxcpm.ts`, on onnxruntime-web itself: `nemoParts`). No voice
   * ships with it: its voices are DESIGNED by a description before the text (its card) - four,
   * named as Supertonic's (`VOXCPM_VOICES`); a voice may differ a little from piece to piece.
   * Every part runs on onnxruntime's CPU too (Node, checked 2026-12-07), but at 2B it is offered on
   * the graphics chip only, as Whisper large is; no `shader-f16`. Ran FOR REAL in Node on these
   * pinned files (`tests/device-voxcpm.test.ts` says what).
   */
  voxcpm2: {
    id: 'voxcpm2',
    kind: 'speech',
    label: 'VoxCPM2',
    repo: 'danyalmalik/VoxCPM2-ONNX-WebGPU',
    revision: '4b9c4acdf2e6caa718be098c7e1080a25554e294',
    license: 'Apache-2.0',
    licenseUrl: 'https://huggingface.co/openbmb/VoxCPM2',
    files: [
      {
        path: 'tokenizer.json',
        bytes: 3_676_772,
        sha256: 'f8984687e4a92a3503d521396d454b7d68e9fdaab2a0288eb3536c7c1aa4bc20',
      },
      {
        path: 'onnx/text_embed_q4.onnx',
        bytes: 94_013_799,
        sha256: '1d74eabef2f84b3ee55b1924a22048022cc32762301d2019efdade11a0828347',
      },
      {
        path: 'onnx/base_lm_q4.onnx',
        bytes: 860_667_961,
        sha256: '4f169f433bf9dbf2f35beaaba7b0c27fb666c5f32b657cb246376632b8024304',
      },
      {
        path: 'onnx/bridge_q4.onnx',
        bytes: 9_209_030,
        sha256: '5b9b494640a7811e38ccd582d467b1b851eb845e0838e4bbe984899e4e1df66b',
      },
      {
        path: 'onnx/residual_lm_q4.onnx',
        bytes: 236_262_053,
        sha256: '1ad3b35969040f2e254b66dd1b016e10a5e2c2dbee2df63818f6e87edb95c032',
      },
      {
        path: 'onnx/feat_encoder_q4.onnx',
        bytes: 165_510_260,
        sha256: 'a8b7f58d769169bab18a0864457d8f12ac1f269e9c23506a3ac0c04e356701f4',
      },
      {
        path: 'onnx/dit_step_q4.onnx',
        bytes: 136_039_200,
        sha256: '6c92d7dac948c30843e784082438fe270cbb4e442069f3ba4d8a5ef3bb0367bb',
      },
      {
        path: 'onnx/vae_decoder_q4c8.onnx',
        bytes: 51_935_118,
        sha256: '1b703b656ab68c8d7546531bc367cf5442e9e1fb52c6afba08e84bd069e20f3c',
      },
    ],
    dtype: 'q4',
    device: 'webgpu',
    gpuMemory: 2 * GB,
    tts: 'voxcpm',
    nemoParts: {
      tokenizer: 'tokenizer.json',
      text: 'onnx/text_embed_q4.onnx',
      base: 'onnx/base_lm_q4.onnx',
      bridge: 'onnx/bridge_q4.onnx',
      residual: 'onnx/residual_lm_q4.onnx',
      encoder: 'onnx/feat_encoder_q4.onnx',
      dit: 'onnx/dit_step_q4.onnx',
      vae: 'onnx/vae_decoder_q4c8.onnx',
    },
    // Its card's 30 (OpenBMB's), as ISO 639-1.
    languages: [
      'en',
      'zh',
      'ar',
      'my',
      'da',
      'nl',
      'fi',
      'fr',
      'de',
      'el',
      'he',
      'hi',
      'id',
      'it',
      'ja',
      'km',
      'ko',
      'lo',
      'ms',
      'no',
      'pl',
      'pt',
      'ru',
      'es',
      'sw',
      'sv',
      'tl',
      'th',
      'tr',
      'vi',
    ],
    voices: ['F1', 'F2', 'M1', 'M2'],
  },
  /**
   * Pictures ON THIS DEVICE, the strongest: Black Forest Labs' FLUX.2 [klein] 4B (Apache-2.0; a
   * distilled flow transformer, 4 steps, its text encoder Qwen3-4B, Apache-2.0), cgb's export for
   * onnxruntime-web's WebGPU backend (Apache-2.0, its card read 2026-12-07) at a pinned commit: the
   * text encoder (28 of Qwen3's 36 layers, 4-bit), the transformer (`transformer_q8_v2`: 8-bit
   * weights with DP4A matmuls, 16-bit math), the VAE decoder (32-bit, its batch norm and unpatchify
   * folded in) and the Qwen tokenizer - 6.1 GB, every file and every shard of the external data
   * (each under the 2 GiB an ArrayBuffer holds: `partData`) pinned with its size and SHA-256.
   * `flux.ts` is the app's own pipeline. Its math is 16-bit: only where the adapter has
   * `shader-f16` (`f16`). Its three stages each run in a worker OF ITS OWN, ended after its stage
   * (`client.ts`' `stagedPicture`): onnxruntime's WebGPU backend does not free the graphics memory of
   * a session that has run (its card), so its memory is the largest stage's - the transformer's
   * 4.1 GB of weights. NOT run here on the real weights (6.1 GB, and no `shader-f16` on
   * SwiftShader): checked are the files' hashes and the graphs' inputs and outputs.
   */
  'flux2-klein-4b': {
    id: 'flux2-klein-4b',
    kind: 'image',
    label: 'FLUX.2 klein 4B',
    repo: 'cgb/flux2-klein-4b-onnx-webgpu',
    revision: '1be6b745c3fab83f318a449a88dd4895ab17ef0c',
    license: 'Apache-2.0',
    licenseUrl: 'https://huggingface.co/black-forest-labs/FLUX.2-klein-4B',
    files: [
      {
        path: 'tokenizer/tokenizer.json',
        bytes: 11_422_654,
        sha256: 'aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4',
      },
      {
        path: 'text_encoder_q4.onnx',
        bytes: 5_341_471,
        sha256: 'e1670f1d203cf2e5cadecce4b2c13d436eefa228a66b7bc6bc629074e9dc0a1b',
      },
      {
        path: 'text_encoder_q4-00000.data',
        bytes: 1_599_733_760,
        sha256: 'ed37b81331f4eda3bc150448f2d360b4e42951c57dcb9874ec8d0c7c78fa6f6d',
      },
      {
        path: 'text_encoder_q4-00001.data',
        bytes: 594_170_880,
        sha256: '89040c34be052e09698afad17bfea3e1158306369612ae347655dfbd4cfa0f3f',
      },
      {
        path: 'transformer_q8_v2.onnx',
        bytes: 4_918_638,
        sha256: 'a25aa3bdc8e5732f4838f5ea3071f4d43f915f6adddf4678567a1de65e0fafcc',
      },
      {
        path: 'transformer_q8-00000.data',
        bytes: 1_585_446_912,
        sha256: '80aa4b75cdab0395f4374c51eecb59e005a6f81b3e573dddd9826a865bcd11be',
      },
      {
        path: 'transformer_q8-00001.data',
        bytes: 1_566_572_544,
        sha256: '32576185e1f0ab3937141b0c57acad1f37f298c5e7951b3367096c129e5eca28',
      },
      {
        path: 'transformer_q8-00002.data',
        bytes: 981_258_240,
        sha256: '5062b615c62206a2dad22ce01fec6f674b0421336179cadec93fec77d1b2b455',
      },
      {
        path: 'vae_decoder.onnx',
        bytes: 760_826,
        sha256: '05f3f6de75b760d5f3b6cbd6efa40ddc8bb7bc4dad58c1dabc85e96383871a7d',
      },
      {
        path: 'vae_decoder.onnx.data',
        bytes: 198_508_544,
        sha256: '357f7da253bfb9e3d5762a4f64fd126eae53b8b79466b7da2da2784d5fce89ae',
      },
    ],
    dtype: 'q8',
    device: 'webgpu',
    f16: true,
    gpuMemory: 4.5 * GB,
    painter: 'flux',
    nemoParts: {
      tokenizer: 'tokenizer/tokenizer.json',
      encoder: 'text_encoder_q4.onnx',
      transformer: 'transformer_q8_v2.onnx',
      vae: 'vae_decoder.onnx',
    },
    partData: {
      encoder: ['text_encoder_q4-00000.data', 'text_encoder_q4-00001.data'],
      transformer: [
        'transformer_q8-00000.data',
        'transformer_q8-00001.data',
        'transformer_q8-00002.data',
      ],
    },
  },
  /**
   * Pictures ON THIS DEVICE at 1024 px: NVlabs' SANA-Sprint 0.6B 1024px (Apache-2.0; a TrigFlow
   * consistency model, two steps, its text encoder Gemma 2 2B IT under the Gemma Terms of Use and
   * the Gemma Prohibited Use Policy - `gemmaTerms`), UtopiaIA's export for onnxruntime-web's WebGPU
   * backend (Apache-2.0, its card and NOTICE read 2026-12-07) at a pinned commit: Gemma 2 (4-bit
   * weights, 32-bit math) with its token embeddings as a 4-bit table of its own, the transformer and
   * the DC-AE decoder (16-bit) - and the Gemma tokenizer from the original repository at the commit
   * the export names (`from`). 3 GB. `sana.ts` is the app's own pipeline. 16-bit math: only where
   * the adapter has `shader-f16` (`f16`). Its three stages each in a worker OF ITS OWN, as FLUX.2
   * klein's (`client.ts`' `stagedPicture`). Ran FOR REAL in Node (onnxruntime-node CPU, the pinned
   * files): "a red fox sitting in the snow, watercolor painting" → a watercolour of a red fox in
   * the snow, 1024 px, in about a minute on 4 cores.
   */
  'sana-sprint-0.6b': {
    id: 'sana-sprint-0.6b',
    kind: 'image',
    label: 'SANA-Sprint 0.6B',
    repo: 'UtopiaIA/sana-sprint-0.6b-1024px-onnx-web',
    revision: '131c0f31f7607f8e92e7209dfeb968e8b7f44374',
    license: 'Apache-2.0',
    licenseUrl: 'https://huggingface.co/Efficient-Large-Model/Sana_Sprint_0.6B_1024px_diffusers',
    files: [
      {
        path: 'tokenizer/tokenizer.json',
        bytes: 34_362_873,
        sha256: '5f7eee611703c5ce5d1eee32d9cdcfe465647b8aff0c1dfb3bed7ad7dbb05060',
        from: {
          repo: 'Efficient-Large-Model/Sana_Sprint_0.6B_1024px_diffusers',
          revision: 'aa76e7f4f4928f378716b6716a2130fba3caf5b1',
        },
      },
      {
        path: 'text_encoder/embed_tokens_q4.bin',
        bytes: 294_912_000,
        sha256: 'd35527833b24b6f06b81f7823cdd6c820ccd329b270e021e6d0862b6621eb6a2',
      },
      {
        path: 'text_encoder/embed_tokens_q4_scales.bin',
        bytes: 36_864_000,
        sha256: '383dbe086c9e40c573ac7289939889b95c43134f53e47776511203a6747faaf6',
      },
      {
        path: 'text_encoder/model_q4.onnx',
        bytes: 1_298_421_504,
        sha256: '3f39b9db293dbaa0c504811fb4164956eddc4cb8eee09a1a22496fca6ceea90e',
      },
      {
        path: 'transformer/model_fp16.onnx',
        bytes: 1_189_024_647,
        sha256: 'bfc4993efd67fd5164a8cfb981284c340a74a6b5e36deb23baea986cf0085d83',
      },
      {
        path: 'vae_decoder/model_fp16.onnx',
        bytes: 318_818_869,
        sha256: 'a1c88900bbbdc80f876ca8f7dc2735829fe16615d7acccafc4ba8eff3e6b0591',
      },
    ],
    dtype: 'q4f16',
    device: 'webgpu',
    f16: true,
    gpuMemory: 2 * GB,
    painter: 'sana',
    gemmaTerms: true,
    nemoParts: {
      tokenizer: 'tokenizer/tokenizer.json',
      table: 'text_encoder/embed_tokens_q4.bin',
      scales: 'text_encoder/embed_tokens_q4_scales.bin',
      encoder: 'text_encoder/model_q4.onnx',
      transformer: 'transformer/model_fp16.onnx',
      vae: 'vae_decoder/model_fp16.onnx',
    },
  },
  /**
   * Read aloud in English, small and quick: KittenML's Kitten TTS 2 Mini (82M, Apache-2.0 - the
   * models, voice packs and G2P files, its card read 2026-12-07), its own int8 ONNX (one graph for
   * its 16 languages) at a pinned commit, on WebAssembly, with its eleven English voices
   * (`voices_en.npz`) and its vocabulary - 84.4 MB. ENGLISH ONLY: its English phonemes are misaki's
   * (the lexicon it was trained on), from misaki-js like Kokoro's; its other languages need eSpeak
   * NG (GPL) and are not offered. `kitten.ts` is the app's own adapter. Ran FOR REAL in Node
   * (onnxruntime-node, the pinned files): Eleanor and Otis read a sentence with a year in it, and
   * Whisper base transcribed both back word for word.
   */
  'kitten-tts-2-mini-en': {
    id: 'kitten-tts-2-mini-en',
    kind: 'speech',
    label: 'Kitten TTS 2 Mini (English)',
    repo: 'KittenML/kitten-tts-2-mini',
    revision: '8e89ae2a718ee4bb893c67d67657e520e6112faf',
    license: 'Apache-2.0',
    licenseUrl: 'https://huggingface.co/KittenML/kitten-tts-2-mini',
    files: [
      {
        path: 'vocab.json',
        bytes: 1_324,
        sha256: 'b007200ac2a7973ac25c509f8346815076b9d9f33758cb0bfe4de99e2f58f851',
      },
      {
        path: 'voices_en.npz',
        bytes: 5_747_328,
        sha256: '5c18573d075f53f6f218c2056dfc84ad10e976e81e23d55e5a7a6adc6e9135a4',
      },
      {
        path: 'kitten_tts_2_mini.onnx',
        bytes: 82_711_386,
        sha256: 'fa821c1cdd8f7fbfdbd5d1cae0a767673871d62696b85af7db059a9bd26b42d2',
      },
    ],
    dtype: 'q8',
    device: 'wasm',
    tts: 'kitten',
    languages: ['en'],
    voices: [
      'eleanor',
      'martha',
      'serena',
      'iris',
      'grace',
      'edith',
      'diana',
      'otis',
      'vincent',
      'max',
      'danny',
    ],
    nemoParts: {
      vocab: 'vocab.json',
      voices: 'voices_en.npz',
      model: 'kitten_tts_2_mini.onnx',
    },
  },
  /**
   * Read aloud in English, the smallest: Gradium's Phonon 31M (Apache-2.0 - its card read
   * 2026-12-07; built on Kyutai's Pocket TTS and Mimi; Gradium's 40M models are CC BY-NC and not
   * offered), onnx-community's export at a pinned commit - the one whose graphs its card's streaming
   * snippet describes (`flow_lm` + `mimi_decoder`; the commit after it changed the graphs without its
   * card) -, 32-bit on WebAssembly (the card: faster there than 4-bit), its tokenizer and 25 of its
   * voices (gradium/phonon-voices, Apache-2.0: the card's English (US) and (UK) ones, by name -
   * `PHONON_VOICES`) - 160.3 MB. `phonon.ts` is the app's own loop. No phonemizer (a Unigram
   * tokenizer). Ran FOR REAL in Node (onnxruntime-node, the pinned files): Zoey, Easton and Maeve
   * read a sentence with a year in it, and Whisper base transcribed all three back word for word.
   */
  'phonon-31m-en': {
    id: 'phonon-31m-en',
    kind: 'speech',
    label: 'Phonon 31M (English)',
    repo: 'onnx-community/phonon-31m-en-ONNX',
    revision: '4f0cda7c60dddb4862d0e68ff9ff60c32ffdc9f4',
    license: 'Apache-2.0',
    licenseUrl: 'https://huggingface.co/gradium/phonon-31m-en',
    files: [
      {
        path: 'tokenizer.json',
        bytes: 303_009,
        sha256: '401de2690406fccc33f139921ba2d4fc22784b5c32f52c7b6db33ff0f635bf4a',
      },
      {
        path: 'onnx/flow_lm.onnx',
        bytes: 120_089_751,
        sha256: '27f933db151b81d30606b27f9a490dc9d73d93a4ee302c4f5ac29401fa858974',
      },
      {
        path: 'onnx/mimi_decoder.onnx',
        bytes: 41_267_821,
        sha256: '842ba85dc849f9ed19d2a34dfaed2985fde729de75c7647f6033707454ec1d3d',
      },
      {
        path: 'voices/NbpkqMVS3CJeq2j8.bin',
        bytes: 256000,
        sha256: '2023c0fddede488a609b911803345ebc333b406fbfb39d3444fae5c7459000db',
      },
      {
        path: 'voices/NIWIOv5vTi5eRMj8.bin',
        bytes: 256000,
        sha256: '762de2a472be583d3e358ad1c1e3fca0e16e7d0be7c96c70ff5116ce7437e633',
      },
      {
        path: 'voices/vjFyp2BcCyTlUmYb.bin',
        bytes: 256000,
        sha256: 'a2bbd50a8587c0236c0d84ed81e10d91bce89ff92bb6604f830c4dcc0fc294e2',
      },
      {
        path: 'voices/4SZHfMpw-p46Ywgs.bin',
        bytes: 256000,
        sha256: '331b969dbe31746edfdff9937fa8c27029d21c1fb3f41a6aa3dee6def0d17ce2',
      },
      {
        path: 'voices/bXwrkHhURL1VFJdG.bin',
        bytes: 256000,
        sha256: '6c0812d2a2da1659202b46b8e08c68708a6ba30cf684ffc05737a1e7eda01383',
      },
      {
        path: 'voices/nGzMHMPAWGaJFHOo.bin',
        bytes: 256000,
        sha256: 'a5e6eadb0436a229373833fe0cb790d3317e04ab227d4c8fbd2e3e68411dd329',
      },
      {
        path: 'voices/LMDIYE0Oa377Qh6Z.bin',
        bytes: 256000,
        sha256: '6467e69cb22525b9a2784f661a543c0b018cba655ccc30be2e153ed2ac0f30ef',
      },
      {
        path: 'voices/40QrMVgAxFiUnP9f.bin',
        bytes: 256000,
        sha256: '186b193668d0e53f7570d24aa0f68609b6111208740eede15c15d52861c0457a',
      },
      {
        path: 'voices/0zLApsZfVLLNaEGl.bin',
        bytes: 256000,
        sha256: 'fc996d45cca76d38aa33f9cbedf5ac9c70bd692029287c8d4c49bc2a06b90206',
      },
      {
        path: 'voices/_6Aslh2DxfmnRLmP.bin',
        bytes: 256000,
        sha256: 'c1d99829cddde28781e82aa81f020fb33a529b79c980406e0e03fb57f3dc1e08',
      },
      {
        path: 'voices/qIxlZ7Ei8KvWlyQH.bin',
        bytes: 256000,
        sha256: '1b81d1228569972a7abeb81a854d34f18f37c1f6f7243a02b31c184308ebbae7',
      },
      {
        path: 'voices/d9XCyhjo4JhkHF1d.bin',
        bytes: 256000,
        sha256: 'ab542932f553e16be04d530ea2cddf1fbfc655d13074343d416bb76efaee86ae',
      },
      {
        path: 'voices/6PWnV0Nq4wu7RVBT.bin',
        bytes: 256000,
        sha256: 'f00756d86bcd873c0ab3c240a52a7470ac7f02e8cb12718e86d7563ecd9fa932',
      },
      {
        path: 'voices/GgfEkEJtxZR7gnpy.bin',
        bytes: 256000,
        sha256: 'ad1c36dc0e9a601ee13c75a418314263b7555ab44ee4428490c27c36d9b0ffa6',
      },
      {
        path: 'voices/uem82D50GRv2Dwma.bin',
        bytes: 256000,
        sha256: 'd6f8b84bd21462f3adf3b9a1b867ed01cfb57f7bc07ec000e7745d792f6be6d3',
      },
      {
        path: 'voices/y9bQqIDnyxwqK01t.bin',
        bytes: 256000,
        sha256: '67398bd736ee16da7c4311f7810b5e4c31f7470780e36538f1a9ad5574f857ea',
      },
      {
        path: 'voices/gDT1nz7Ie36ZhL-C.bin',
        bytes: 256000,
        sha256: '3158772a170e412789815f86182f953c8b55abf1d657817b7d0c4fa80498a06c',
      },
      {
        path: 'voices/m9MxpY6IUGXtWp76.bin',
        bytes: 256000,
        sha256: '4a5e5aa843c7f0435301924a168b02578a532b4bd9e174af8036738214383625',
      },
      {
        path: 'voices/X6NceqF285Gr04gb.bin',
        bytes: 256000,
        sha256: '58792454eab6b4f10235bec6f37c50794965ad60e24af349acaf784cdae3539b',
      },
      {
        path: 'voices/YyKcxPG7iIgS3jsK.bin',
        bytes: 256000,
        sha256: 'f73e14157996adc0b4269acbe3d5b6d7d069e814452edd811686aaa913090af4',
      },
      {
        path: 'voices/zUCxzrOrugTSis03.bin',
        bytes: 256000,
        sha256: '4c24cb5301e5a0412d4db3161f76b710f6674b25226c9ea6851c900873c7c0fb',
      },
      {
        path: 'voices/JOW0vchyswkQUMDS.bin',
        bytes: 256000,
        sha256: '40de871900a04e3ba8ca5c4cb2cbff899d2c1f0e763584758fb775f0a641c99d',
      },
      {
        path: 'voices/dME3IWyZBvmh1n1q.bin',
        bytes: 256000,
        sha256: '235d93042993b414466b634d85a819525962f4eabd49f6b72bc04dcc452b493b',
      },
      {
        path: 'voices/Zn7g6NxLqXlJb7Qi.bin',
        bytes: 256000,
        sha256: 'b9e3ac95e09b85eea9bf92b79ac498bea93ab8c3c6e1402e14af5968bdcc0f14',
      },
      {
        path: 'voices/gfP44RlHwr2kEwk7.bin',
        bytes: 256000,
        sha256: '03e842cf581b6ca3071706e8314c5536dc9b0b649aef602477100e6c22406bd2',
      },
    ],
    dtype: 'fp32',
    device: 'wasm',
    tts: 'phonon',
    languages: ['en'],
    voices: [
      'Zoey',
      'Juniper',
      'Everly',
      'Harper',
      'Hadley',
      'Delia',
      'Easton',
      'Micah',
      'Trevor',
      'Russell',
      'Preston',
      'Miles',
      'Maeve',
      'Freya',
      'Pippa',
      'Elodie_Rose',
      'Imogen',
      'Lottie',
      'Alfie',
      'Hugh',
      'Edwin',
      'Spencer',
      'Toby',
      'Teddy',
      'Bryony',
    ],
    nemoParts: {
      tokenizer: 'tokenizer.json',
      flow: 'onnx/flow_lm.onnx',
      mimi: 'onnx/mimi_decoder.onnx',
    },
  },
  /**
   * A voice of your own ON THIS DEVICE (read aloud, "A voice of your own"): Resemble AI's
   * Chatterbox, onnx-community's ONNX for transformers.js (`ChatterboxModel`): zero-shot - a few
   * seconds of the person's clip (24 kHz) give the speaker; the language model writes speech
   * tokens (25 a second) and the conditional decoder makes the 24 kHz waveform. ENGLISH only:
   * transformers.js 4.3.2 runs this English checkpoint; the multilingual one ships no config for
   * it and needs classifier-free guidance it does not have. MIT (Resemble AI's card and its
   * repository's LICENSE; parts it is built on - CosyVoice's decoder, S3Tokenizer - are Apache-2.0,
   * which is where the "Apache-2.0" some listings show comes from); its text tokenizer is a plain
   * character BPE - no phonemizer, no eSpeak (GPL) anywhere. The language model at 4 bits, the
   * rest in 32-bit floats, all on the graphics chip - 1.4 GB. Resemble's own package watermarks
   * what it makes (PerTh); this ONNX path has no watermark.
   */
  chatterbox: {
    id: 'chatterbox',
    kind: 'speech',
    label: 'Chatterbox',
    repo: 'onnx-community/chatterbox-ONNX',
    revision: '3cab09af388d3f02bba43443fce88c1f4525ac43',
    license: 'MIT',
    licenseUrl: 'https://huggingface.co/ResembleAI/chatterbox',
    files: [
      {
        path: 'config.json',
        bytes: 1_097,
        sha256: 'a7d8518edd1cf6346e4d2be33201747ea4c476718db756f42e6959e4828f4955',
      },
      {
        path: 'generation_config.json',
        bytes: 93,
        sha256: '1b6fbb953861089ebe7da64df46eeef570d53f47a44b7cc1b4d543669fc9cd50',
      },
      {
        path: 'preprocessor_config.json',
        bytes: 130,
        sha256: '1c320b2eea5f45678d17d891d51c38467775091dbf26a074635ba5e98ede5950',
      },
      {
        path: 'tokenizer.json',
        bytes: 28_543,
        sha256: 'ecddf6aaae85e271610a2743409f7e447886957d0b0836687c1eaec5ccac2891',
      },
      {
        path: 'tokenizer_config.json',
        bytes: 244,
        sha256: 'b35967f93e30313d05fc9d520721ca9f671aaa5b3edbb03059aed3ff68b4c4c0',
      },
      {
        path: 'onnx/embed_tokens.onnx',
        bytes: 13_286,
        sha256: '160722ec14789f616abdb1e31916cbbf9223c03fde0ab546d64ca74fb72e430b',
      },
      {
        path: 'onnx/embed_tokens.onnx_data',
        bytes: 61_640_704,
        sha256: '898c563c3a5ca1b9ea10ce89b0cdcf252b0bb5ab460dfc4eadea003b56e5d2ee',
      },
      {
        path: 'onnx/speech_encoder.onnx',
        bytes: 1_184_608,
        sha256: '8f1c8a0f89b77bf9cd5dd8f2e034eb2c79dc00fe70d41196b28c257643b00ccb',
      },
      {
        path: 'onnx/speech_encoder.onnx_data',
        bytes: 591_274_880,
        sha256: '04431dcef6325c54b02de2219845888b464bcd1f1ac2f8839c2fecd1ed2ef294',
      },
      {
        path: 'onnx/language_model_q4.onnx',
        bytes: 227_911,
        sha256: '7f8cdca83b2493536cbf3acf421199808a3d68736f55f4eabd20ef8a99da4313',
      },
      {
        path: 'onnx/language_model_q4.onnx_data',
        bytes: 353_621_248,
        sha256: '5203d1e83c159316f9923c5c83759f6a34f87be1322ce4ad0facd9fc4aef4790',
      },
      {
        path: 'onnx/conditional_decoder.onnx',
        bytes: 6_350_448,
        sha256: '1656d0d31332bae1854839959a3139300ebb67c178651dfa3f8c5fbfa5351351',
      },
      {
        path: 'onnx/conditional_decoder.onnx_data',
        bytes: 533_970_816,
        sha256: '51d58345a272747665ec9d5bb61e01835258a940e321a288582ac4c18cf01b5a',
      },
    ],
    dtype: {
      embed_tokens: 'fp32',
      speech_encoder: 'fp32',
      language_model: 'q4',
      conditional_decoder: 'fp32',
    },
    device: 'webgpu',
  },
  /**
   * A voice of your own ON THIS DEVICE, the lighter choice: Resemble AI's Chatterbox-Turbo
   * (350M, English; a GPT-2 language model and a ONE-step decoder), Resemble's OWN ONNX
   * (`ResembleAI/chatterbox-turbo-ONNX`), run by the same `ChatterboxModel` of transformers.js
   * 4.3.2 (its config says `chatterbox`; its embeddings take the ids alone, no exaggeration) - every
   * part at 4 bits, on the graphics chip: 691.3 MB against the first one's 1.4 GB. MIT (its card).
   * Ran FOR REAL in Node (2026-12-06, these pinned files, onnxruntime-node's CPU): a clip of 10 s
   * gave the speaker, 5.8 s of speech in 15 s on 4 cores, and Moonshine base transcribed it back
   * word for word. Greedy, with its `generation_config`'s repetition penalty (1.2), as its card's
   * example. No watermark on this path (Resemble's package adds PerTh).
   */
  'chatterbox-turbo': {
    id: 'chatterbox-turbo',
    kind: 'speech',
    label: 'Chatterbox-Turbo',
    repo: 'ResembleAI/chatterbox-turbo-ONNX',
    revision: 'd21799bd0354adb85e348b8a0442a8405110a2cf',
    license: 'MIT',
    licenseUrl: 'https://huggingface.co/ResembleAI/chatterbox-turbo-ONNX',
    languages: ['en'],
    files: [
      {
        path: 'config.json',
        bytes: 1_188,
        sha256: '6b52ed838c3bc347ef519659d82fbd35b9ee805fc7a6da92fc46bc58dfa08770',
      },
      {
        path: 'generation_config.json',
        bytes: 55,
        sha256: '91d2e5ff0fd172d5e8ac4818ef8bcd9b9ee4f7e562831edc8cc3b3702e64f923',
      },
      {
        path: 'preprocessor_config.json',
        bytes: 130,
        sha256: '1c320b2eea5f45678d17d891d51c38467775091dbf26a074635ba5e98ede5950',
      },
      {
        path: 'tokenizer.json',
        bytes: 3_562_272,
        sha256: '3f04e34bea22f9144d1a19151154095bc9ce0430bf421304f5797e716288a906',
      },
      {
        path: 'tokenizer_config.json',
        bytes: 414,
        sha256: '0d637373c70a54c3c7202c0c12b40ff4f346c329960283f5a88031717d73c66f',
      },
      {
        path: 'onnx/embed_tokens_q4.onnx',
        bytes: 2_844,
        sha256: 'fd6ba1d22902e8f539d3dd6d7c1c44b98ebb4c84ebbb5e47fcb826ddcf667561',
      },
      {
        path: 'onnx/embed_tokens_q4.onnx_data',
        bytes: 37_286_384,
        sha256: 'f54a51e234b509b64c3a03bb79e1149fba7e2eba6c2d9c222f18883379e1f5d8',
      },
      {
        path: 'onnx/speech_encoder_q4.onnx',
        bytes: 1_200_346,
        sha256: '37956c20b67bed85a0da4bc83509d67b5969a1b257d1c546516a5236a17ad71e',
      },
      {
        path: 'onnx/speech_encoder_q4.onnx_data',
        bytes: 229_560_112,
        sha256: '58956db217c6443e49c91bdd54d7cf76b4a243f225c748b7bf746459fc27bc7d',
      },
      {
        path: 'onnx/language_model_q4.onnx',
        bytes: 274_572,
        sha256: 'b39d03d3f8b943b9e60c6fce3fb41191dbc1df4589f913291db1e214eef669b1',
      },
      {
        path: 'onnx/language_model_q4.onnx_data',
        bytes: 204_456_572,
        sha256: '2c029dc0acf48752473d8c74c72b5ceaaad76b9886fe106eaf2022142d5b5d5e',
      },
      {
        path: 'onnx/conditional_decoder_q4.onnx',
        bytes: 2_179_022,
        sha256: 'dccb7a6cea3472dc7f7d070eeb70ade18e6327fb4ec61a3d62cf211bfed90ea2',
      },
      {
        path: 'onnx/conditional_decoder_q4.onnx_data',
        bytes: 246_397_384,
        sha256: 'b5c5317e0b79a1a19dd3d5e2b2091ea06b15716716ab801a54eaeb906c6971ec',
      },
    ],
    dtype: {
      embed_tokens: 'q4',
      speech_encoder: 'q4',
      language_model: 'q4',
      conditional_decoder: 'q4',
    },
    device: 'webgpu',
  },
  /**
   * Your voice ON THIS DEVICE in 20 languages: Resemble AI's Chatterbox Multilingual V3 (MIT; its
   * LICENSE and NOTICE in the repository), Masterx's ONNX export with onnx-community's V2 graph
   * contract - the speech encoder, the embeddings, the language model at 4 bits, the conditional
   * decoder, each with its `.onnx_data` - 1.4 GB, all on WebGPU (32-bit math; the language model's
   * weights at 4 bits). The app's own loop runs it (`chatterbox-mtl.ts`: classifier-free guidance,
   * the reference's prompt; `nemoParts` names the parts). Its languages: those that need no text
   * front-end of their own - not Hebrew (poor, its card), Chinese or Japanese (they need Cangjie /
   * kana conversion the app does not have). No watermark on this path (Resemble's package adds
   * PerTh; the ONNX graphs do not).
   */
  'chatterbox-mtl': {
    id: 'chatterbox-mtl',
    kind: 'speech',
    label: 'Chatterbox Multilingual',
    repo: 'Masterx/chatterbox-multilingual-v3-ONNX',
    revision: '19b94afe41de738624b2f3afc75b4cd56221fbeb',
    license: 'MIT',
    licenseUrl:
      'https://huggingface.co/Masterx/chatterbox-multilingual-v3-ONNX/blob/19b94afe41de738624b2f3afc75b4cd56221fbeb/LICENSE',
    files: [
      {
        path: 'tokenizer.json',
        bytes: 72_765,
        sha256: '8763bb615f5e0ad49fbb53b65d371e37961f64bb0a55b96c0205f4a59ba5be13',
      },
      {
        path: 'onnx/speech_encoder.onnx',
        bytes: 1_204_600,
        sha256: '012a9583c0a9560afa11307b585f1e799fca0e1701bdae53fa34766da78f8eae',
      },
      {
        path: 'onnx/speech_encoder.onnx_data',
        bytes: 591_274_880,
        sha256: 'f1f663a1a03aa885f8f0fcaa730dd8dfbce8caad514093b13c9682a4a2842990',
      },
      {
        path: 'onnx/embed_tokens.onnx',
        bytes: 17_616,
        sha256: 'c8dd692ee8dfc9099baf39c8074e9bcc0a760e8c25ae1cac4a8c62c7cf4536bc',
      },
      {
        path: 'onnx/embed_tokens.onnx_data',
        bytes: 68_808_704,
        sha256: 'd263116bec8ae582953c99bdffa9ecd53914d1ae2732da8455e361ed5baa2a9a',
      },
      {
        path: 'onnx/language_model_q4.onnx',
        bytes: 228_633,
        sha256: '91846c24706116f87b39aac5b13aa1a67243b6f973bc433327d143b8eff9fde6',
      },
      {
        path: 'onnx/language_model_q4.onnx_data',
        bytes: 353_621_248,
        sha256: '621a963492f871ccc841592c6ca117bf88dbea4c0c25d61be4391197c8b878b0',
      },
      {
        path: 'onnx/conditional_decoder.onnx',
        bytes: 6_371_670,
        sha256: 'f494d8fed14f269e969a58ccbd627cdfb5eb889d0816c7fde09621fdcb160128',
      },
      {
        path: 'onnx/conditional_decoder.onnx_data',
        bytes: 533_970_816,
        sha256: 'f41f149c1a30c273133739e873294e28dbc3c4ae6376b0a501e9cd21de286835',
      },
    ],
    dtype: 'q4',
    device: 'webgpu',
    gpuMemory: 2 * GB,
    clone: 'mtl',
    nemoParts: {
      tokenizer: 'tokenizer.json',
      speech: 'onnx/speech_encoder.onnx',
      embed: 'onnx/embed_tokens.onnx',
      lm: 'onnx/language_model_q4.onnx',
      decoder: 'onnx/conditional_decoder.onnx',
    },
    languages: [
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
    ],
  },
}

/** The embedding model (one is offered) and the default speech-to-text model. */
export const DEVICE_EMBEDDING_MODEL: DeviceModelId = 'multilingual-e5-small'
export const DEFAULT_DEVICE_STT: DeviceModelId = 'whisper-base'
export const DEVICE_STT_MODELS: readonly DeviceModelId[] = [
  'whisper-base',
  'whisper-small',
  'whisper-large-v3-turbo',
  'moonshine-base',
  'moonshine-streaming-small',
  'parakeet-ctc-0.6b',
  'parakeet-tdt-0.6b-v3',
  'canary-1b-v2',
  'nemotron-3.5-asr',
  'cohere-transcribe',
  'granite-speech-2b',
  'voxtral-mini-realtime',
  'qwen3-asr-0.6b',
]

/** The model of the Decisions role on this device. */
export const DEVICE_DECISION_MODEL: DeviceModelId = 'mdeberta-v3-xnli'

/** The models of Search by meaning on this device, each a separate choice; e5 the default. */
export const DEVICE_EMBEDDING_MODELS: readonly DeviceModelId[] = [
  'multilingual-e5-small',
  'embeddinggemma-2',
]

/** The e5 model's vectors: 384 numbers. */
export const DEVICE_EMBEDDING_DIMENSIONS = 384

/** How many numbers a model's vectors have (EmbeddingGemma 2: 768, its full size). */
export const embeddingDimensionsOf = (id: DeviceModelId): number =>
  id === 'embeddinggemma-2' ? 768 : DEVICE_EMBEDDING_DIMENSIONS

/** The device's embedding model a setting names - one of the list, else the default (e5). */
export const deviceEmbeddingModelOf = (chosen: unknown): DeviceModelId =>
  DEVICE_EMBEDDING_MODELS.includes(chosen as DeviceModelId)
    ? (chosen as DeviceModelId)
    : DEVICE_EMBEDDING_MODEL

/**
 * What a model's vectors are stored under (as `embeddingKey`: who, which model, the size) - WITH
 * the commit: vectors of another revision of the model are another model's, so a catalogue bump
 * clears them and everything is embedded again.
 */
export const deviceEmbeddingKey = (m: Pick<DeviceModel, 'id' | 'revision'>): string =>
  `device|${m.id}@${m.revision}|${embeddingDimensionsOf(m.id)}`

export const DEVICE_EMBEDDING_KEY = deviceEmbeddingKey(DEVICE_MODELS[DEVICE_EMBEDDING_MODEL])

/** The bytes a model downloads (its files; the runtime comes from this site, apart). */
export const modelBytes = (id: DeviceModelId | DeviceModel): number =>
  (typeof id === 'string' ? DEVICE_MODELS[id] : id).files.reduce((n, f) => n + f.bytes, 0)

const modelOf = (id: DeviceModelId | DeviceModel): DeviceModel =>
  typeof id === 'string' ? DEVICE_MODELS[id] : id

/**
 * The address of one of a model's files: `https://huggingface.co/<repo>/resolve/<revision>/<path>`
 * - what the download requests, AND what the cache keeps it under (the runtime is given the same
 * `revision`, so it looks the file up at the same address). Another revision is another address:
 * a catalogue bump finds nothing kept and downloads again.
 */
export const modelFileUrl = (id: DeviceModelId | DeviceModel, path: string): string => {
  const { repo, revision } = fileSource(modelOf(id), path)
  return `${MODEL_HOST}/${repo}/resolve/${revision}/${path}`
}

/** The repository and commit a file of a model comes from (its own `from`, else the model's). */
export const fileSource = (
  m: Pick<DeviceModel, 'repo' | 'revision' | 'files'>,
  path: string,
): { repo: string; revision: string } =>
  m.files.find((f) => f.path === path)?.from ?? { repo: m.repo, revision: m.revision }

/** Every repository a model's files come from, each with its pinned commit (its own first). */
export const modelSources = (
  id: DeviceModelId | DeviceModel,
): { repo: string; revision: string }[] => {
  const m = modelOf(id)
  const out = [{ repo: m.repo, revision: m.revision }]
  for (const f of m.files)
    if (f.from && !out.some((s) => s.repo === f.from?.repo)) out.push({ ...f.from })
  return out
}

/** Every address of a model, in its files' order (also its cache keys). */
export const modelUrls = (id: DeviceModelId | DeviceModel): string[] =>
  modelOf(id).files.map((f) => modelFileUrl(id, f.path))

/**
 * Where every revision of a model's repository lives in the cache: what "Delete the downloaded
 * model" deletes, and what a new download clears of the revisions it replaces.
 */
export const modelPrefix = (id: DeviceModelId | DeviceModel): string =>
  `${MODEL_HOST}/${modelOf(id).repo}/resolve/`

/** The same for every repository a model's files come from (`modelSources`). */
export const modelPrefixes = (id: DeviceModelId | DeviceModel): string[] =>
  modelSources(id).map((s) => `${MODEL_HOST}/${s.repo}/resolve/`)

/**
 * e5 needs a prefix on every text: "query: " for what is searched for, "passage: " for what is
 * searched in (its model card: without them it does worse). Any language.
 */
export const e5Input = (purpose: 'document' | 'query', text: string): string =>
  `${purpose === 'query' ? 'query' : 'passage'}: ${text}`

/**
 * How much text one e5 input may carry so that NOTHING of it is cut: the model reads 512 tokens
 * (`model_max_length` of its tokenizer, `max_position_embeddings` of its config) and the pipeline
 * truncates the rest silently. Both bounds hold for a piece (`splitForWindow`):
 * - 1,000 characters: measured 2026-11-30 with the pinned tokenizer, "passage: " and the two
 *   special tokens included, over the app's own catalogs (natural text in its 30 languages, 1,000
 *   characters a piece): 261 tokens at least (German), 464 at most (Guarani) - Russian 313,
 *   Greek 320, Belarusian 344;
 * - 480 tokens by the core's estimate (`estimateTokens`: by kind of character, errs high - a
 *   Chinese character is one token there): Chinese measured 691 tokens for 1,000 characters, so
 *   the estimate cuts it at about 480 characters (~330 tokens). 32 tokens are left for the
 *   prefix and the special tokens.
 * The index's own chunks are up to 2,000 characters (`EMBEDDING_LIMITS.maxChunkChars`): a longer
 * one is embedded in pieces and its vector is their mean (`adapters.ts`).
 */
export const E5_WINDOW = { maxChars: 1_000, maxEstimatedTokens: 480 } as const

/**
 * EmbeddingGemma 2 reads 8,192 tokens: the index's chunks (2,000 characters at most,
 * `EMBEDDING_LIMITS.maxChunkChars`) go whole - the bound is only that.
 */
export const GEMMA_WINDOW = { maxChars: 2_000, maxEstimatedTokens: 4_000 } as const

/** The window of a model's input (see `E5_WINDOW`, `GEMMA_WINDOW`). */
export const embeddingWindowOf = (
  id: DeviceModelId,
): { maxChars: number; maxEstimatedTokens: number } =>
  id === 'embeddinggemma-2' ? GEMMA_WINDOW : E5_WINDOW

/**
 * A text as a model of this device takes it: e5's "query: " / "passage: "; EmbeddingGemma's search
 * prefixes (its card: "task: search result | query: " and "title: none | text: ").
 */
export const embeddingInput = (
  id: DeviceModelId,
  purpose: 'document' | 'query',
  text: string,
): string =>
  id === 'embeddinggemma-2'
    ? purpose === 'query'
      ? `task: search result | query: ${text}`
      : `title: none | text: ${text}`
    : e5Input(purpose, text)

/**
 * Whisper's languages (the codes its tokenizer has, `<|xx|>`). The app's language is given to it
 * when it is one of them - a dictation is most likely in the language the person uses the app in.
 * Else none is given, and transformers.js (4.3.2) takes English: it has no language detection.
 */
const WHISPER_LANGUAGES = new Set(
  (
    'en zh de es ru ko fr ja pt tr pl ca nl ar sv it id hi fi vi he uk el ms cs ro da hu ta no th ' +
    'ur hr bg lt la mi ml cy sk te fa lv bn sr az sl kn et mk br eu is hy ne mn bs kk sq sw gl mr ' +
    'pa si km sn yo so af oc ka be tg sd gu am yi lo uz fo ht ps tk nn mt sa lb my bo tl mg as tt ' +
    'haw ln ha ba jw su yue'
  ).split(' '),
)

/** The language for Whisper from the app's locale (`ru`, `pt-BR` → `pt`), or undefined (English). */
export const whisperLanguage = (locale: string): string | undefined => {
  const code = locale.toLowerCase().split(/[-_]/)[0]
  if (code === 'nb') return 'no'
  return WHISPER_LANGUAGES.has(code) ? code : undefined
}

/**
 * The longest a transcription may run before its worker is stopped (`client.ts`): a bound
 * against a run that never ends - a device short of memory swapping, a stuck worker - NOT a
 * measurement of speed (none was made here: no real model runs in the tests). A minute, plus
 * three times the recording for base and eight times for small (about three times base's work).
 * Whisper's own decoding is bounded too (448 tokens a 30-second window).
 */
export const transcribeBoundMs = (id: DeviceModelId, seconds: number): number => {
  const s = Math.max(0, seconds)
  const [base, perSecond] = TRANSCRIBE_BOUNDS[id] ?? [
    60_000,
    id === 'whisper-small' ? 8_000 : 3_000,
  ]
  return base + s * perSecond
}

/**
 * Per model, `[ms, ms a second of the recording]` - bounds, not measurements (none of these ran
 * on a real graphics chip here). A model on the graphics chip gets minutes first: its weights read
 * from the cache and handed to the GPU, its shaders compiled the first time - more the bigger it is.
 */
const TRANSCRIBE_BOUNDS: Partial<Record<DeviceModelId, readonly [number, number]>> = {
  'whisper-large-v3-turbo': [120_000, 4_000],
  'moonshine-base': [60_000, 2_000],
  // Three times base's weights, the same one pass a piece.
  'moonshine-streaming-small': [60_000, 3_000],
  // 0.6B on one CPU thread: one pass, but a big one.
  'parakeet-ctc-0.6b': [90_000, 10_000],
  // The same size of encoder, then a loop of small steps.
  'parakeet-tdt-0.6b-v3': [90_000, 10_000],
  // A bigger encoder, then the decoder token by token.
  'canary-1b-v2': [120_000, 15_000],
  // The encoder chunk by chunk, then a loop of small steps.
  'nemotron-3.5-asr': [120_000, 12_000],
  'cohere-transcribe': [180_000, 6_000],
  'granite-speech-2b': [180_000, 6_000],
  'voxtral-mini-realtime': [240_000, 8_000],
}

/** The languages a model of speech to text understands, or undefined for Whisper's (about 100). */
export const sttLanguages = (id: DeviceModelId): readonly string[] | undefined =>
  DEVICE_MODELS[id].languages

/** What the model is told the recording's language is, if it is told one at all. */
export const sttLanguage = (id: DeviceModelId, locale: string): string | undefined => {
  const m = DEVICE_MODELS[id]
  const arch = m.arch ?? 'whisper'
  if (arch === 'whisper') return whisperLanguage(locale)
  // Cohere and Canary are given the language and have no detection: the app's, when it is one of
  // their own.
  if (arch === 'cohere-asr' || arch === 'canary') {
    const code = locale.toLowerCase().split(/[-_]/)[0]
    return m.languages?.includes(code) ? code : 'en'
  }
  return undefined
}

/**
 * What Settings says the model listens for: a language it is given (`given`), English only
 * (`english`), or one it finds by itself among its own (`auto`).
 */
export const sttHears = (
  id: DeviceModelId,
  locale: string,
): { kind: 'given'; language: string } | { kind: 'english' } | { kind: 'auto' } => {
  const m = DEVICE_MODELS[id]
  if (m.languages?.length === 1 && m.languages[0] === 'en') return { kind: 'english' }
  const arch = m.arch ?? 'whisper'
  if (
    arch === 'granite-speech' ||
    arch === 'voxtral-realtime' ||
    arch === 'parakeet-tdt' ||
    arch === 'nemotron' ||
    arch === 'qwen3-asr'
  )
    return { kind: 'auto' }
  return { kind: 'given', language: sttLanguage(id, locale) ?? 'en' }
}

/** What a browser can do, as Settings reads it before offering a download. */
export interface DeviceAbility {
  webAssembly: boolean
  /** WebAssembly SIMD: the runtime's only build needs it (Safari before iOS 16.4 has none). */
  simd: boolean
  worker: boolean
  /** The Cache API (where the files are kept). */
  caches: boolean
  /** `navigator.deviceMemory` in GB where the browser says it (Chrome; Safari never does). */
  memoryGb?: number
  /** An iPhone or iPad (Safari kills a tab that takes too much memory, without a warning). */
  ios: boolean
  /**
   * WebGPU with an adapter (`navigator.gpu.requestAdapter()` gave one - `probeWebgpu`); absent
   * while not asked yet, which is not a yes.
   */
  webgpu?: boolean
  /** The adapter has `shader-f16` (16-bit math); absent: not known, which is not a yes. */
  f16?: boolean
  /** The adapter's `maxBufferSize` in bytes, where it was read. */
  gpuBuffer?: number
}

export type DeviceFit =
  /** It runs here. */
  | 'ok'
  /** It runs, but it is big for this device: Settings says so before the download. */
  | 'heavy'
  /** This browser cannot run it at all (no WebAssembly with SIMD, worker or Cache API). */
  | 'unsupported'
  /** It runs on the graphics chip only, and this browser has no WebGPU adapter: not offered. */
  | 'no-webgpu'
  /** It needs 16-bit math on the graphics chip (`shader-f16`), which this adapter has not. */
  | 'no-f16'
  /** Too big for this device: not offered (Settings says why, before any download). */
  | 'too-big'
  /**
   * A model of 16-bit math (`shader-f16`) past half of the memory the browser says, where it says
   * its cap (`DEVICE_MEMORY_CAP_GB`): its graphics memory cannot be judged here - offered, and its
   * row and consent say how much it needs and that it may not start (`gpuMemoryPastCap`).
   */
  | 'gpu-unsure'

/** What may be in a tab's memory at once on a device Safari closes tabs on, or one of 2 GB (in `MB`). */
export const RESIDENT_LIMIT_MB = 200

const tight = (ability: DeviceAbility) =>
  ability.ios || (ability.memoryGb !== undefined && ability.memoryGb <= 2)

/**
 * Whether a model fits this device - said BEFORE the download, never after. The weights and the
 * runtime are in the tab's memory while it runs (about twice the weights at the peak, as they are
 * read and handed to the runtime). On an iPhone, Safari kills a tab over its limit, which it does
 * not publish and which depends on the device: a model over 200 MB is not offered there; the
 * others are, with the warning. Elsewhere a device that says it has 2 GB or less gets the warning
 * for anything over 100 MB and no model over 200 MB. Two models at once are judged together
 * (`fitTogether`).
 */
export const deviceFit = (id: DeviceModelId, ability: DeviceAbility): DeviceFit => {
  if (!ability.webAssembly || !ability.simd || !ability.worker || !ability.caches)
    return 'unsupported'
  const m = DEVICE_MODELS[id]
  if (m.device === 'webgpu' && ability.webgpu !== true) return 'no-webgpu'
  if (m.f16 && ability.f16 !== true) return 'no-f16'
  if (m.gpuMemory !== undefined && !gpuMemoryFits(m.gpuMemory, ability))
    return gpuMemoryPastCap(m, ability) ? 'gpu-unsure' : 'too-big'
  const mb = modelBytes(id) / MB
  const small = ability.memoryGb !== undefined && ability.memoryGb <= 2
  if ((ability.ios || small) && mb > RESIDENT_LIMIT_MB) return 'too-big'
  if (ability.ios || (small && mb > 100)) return 'heavy'
  return 'ok'
}

/**
 * The graphics memory a browser that does not say its memory (Safari, Firefox) is trusted with:
 * 2 GB, as for the chat models (`device-chat/catalogue.ts`' `UNKNOWN_MEMORY_MB`).
 */
export const UNKNOWN_GPU_MEMORY = 2 * GB

/** Below this `maxBufferSize` the graphics chip is a phone's or a small integrated one. */
export const SMALL_GPU_BUFFER = GB

/**
 * Whether a heavy model's graphics memory fits, judged as a chat model's (`device-chat`'s `fitOf`):
 * not on a small graphics chip; at most half of the memory the browser says; where it says none,
 * at most `UNKNOWN_GPU_MEMORY`.
 */
export const gpuMemoryFits = (bytes: number, ability: DeviceAbility): boolean => {
  if (ability.gpuBuffer !== undefined && ability.gpuBuffer < SMALL_GPU_BUFFER) return false
  if (ability.memoryGb === undefined) return bytes <= UNKNOWN_GPU_MEMORY
  return bytes <= (ability.memoryGb * GB) / 2
}

/**
 * The most `navigator.deviceMemory` says: Chrome and Edge round down and cap it at 8 GB (the spec's
 * upper bound), so 8 means "8 GB or more" - a 32 GB desktop says 8 too.
 */
export const DEVICE_MEMORY_CAP_GB = 8

/**
 * Whether a heavy model that `gpuMemoryFits` refuses is offered all the same, with the warning
 * (`deviceFit` → `gpu-unsure`): ONLY a model of 16-bit math (`f16`: its adapter has `shader-f16`,
 * no phone's chip), ONLY where the browser says its cap (8 GB or more - the half-of-memory rule
 * can never let past 4 GB there, whatever the device has), and never on a small graphics chip
 * (`SMALL_GPU_BUFFER`). Every other model keeps `gpuMemoryFits` as it is.
 */
export const gpuMemoryPastCap = (m: Pick<DeviceModel, 'f16'>, ability: DeviceAbility): boolean =>
  m.f16 === true &&
  (ability.memoryGb ?? 0) >= DEVICE_MEMORY_CAP_GB &&
  !(ability.gpuBuffer !== undefined && ability.gpuBuffer < SMALL_GPU_BUFFER)

/** Fits that keep a model out of the lists (it cannot run here at all, or not on this chip). */
export const cannotRunHere = (fit: DeviceFit): boolean => fit === 'no-webgpu' || fit === 'no-f16'

/**
 * Whether models may be in the tab's memory TOGETHER (Search by meaning's and speech to text's,
 * each in its worker): on an iPhone or a device of 2 GB or less only while their weights add up
 * to at most `RESIDENT_LIMIT_MB` - e5 (129.1 MB) and Whisper base (76 MB) do not, so there one
 * runs at a time and the other's worker is stopped first (`client.ts`). Elsewhere always.
 */
export const fitTogether = (ids: readonly DeviceModelId[], ability: DeviceAbility): boolean =>
  !tight(ability) || ids.reduce((n, id) => n + modelBytes(id), 0) / MB <= RESIDENT_LIMIT_MB

/**
 * A module that uses one SIMD instruction (`v128.const` + `i8x16.popcnt`: wasm-feature-detect's
 * probe): `WebAssembly.validate` is true only where the engine has SIMD.
 */
export const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15,
  253, 98, 11,
])

/** The browser's side of `DeviceAbility` (Settings, the page). */
export const browserAbility = (): DeviceAbility => {
  const nav = typeof navigator === 'undefined' ? undefined : navigator
  const memory = (nav as { deviceMemory?: unknown } | undefined)?.deviceMemory
  const ua = nav?.userAgent ?? ''
  const webAssembly = typeof WebAssembly === 'object'
  let simd = false
  try {
    simd = webAssembly && WebAssembly.validate(SIMD_PROBE)
  } catch {
    simd = false
  }
  return {
    webAssembly,
    simd,
    worker: typeof Worker === 'function',
    caches: typeof caches === 'object',
    ...(typeof memory === 'number' && memory > 0 ? { memoryGb: memory } : {}),
    ios: /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (nav?.maxTouchPoints ?? 0) > 1),
  }
}

/** The model of pictures on this device by default (Janus-Pro). */
export const DEVICE_IMAGE_MODEL: DeviceModelId = 'janus-pro-1b'

/** The models of pictures on this device, each a separate choice (Settings → Images). */
export const DEVICE_IMAGE_MODELS: readonly DeviceModelId[] = [
  'janus-pro-1b',
  'lcm-dreamshaper-v7',
  'flux2-klein-4b',
  'sana-sprint-0.6b',
]

/** The model of pictures a setting names - one of the list, else the default (Janus-Pro). */
export const deviceImageModelOf = (chosen: unknown): DeviceModelId =>
  DEVICE_IMAGE_MODELS.includes(chosen as DeviceModelId)
    ? (chosen as DeviceModelId)
    : DEVICE_IMAGE_MODEL

/**
 * Whether Settings → Images shows its part "On this device" (the choice, the card with the
 * download). Hidden only when nobody chose the device, the model set is for the graphics chip,
 * there is no adapter and nothing else can be offered. CHOSEN, it is always shown - as Voice shows
 * its device model chosen even where it cannot run - so the person sees that the model is missing
 * (`img.deviceAbsent`), why it cannot run here, and can download another or choose a provider.
 */
export const imagesOnDeviceShown = (input: {
  chosen: boolean
  model: DeviceModelId
  webgpu: boolean | undefined
  offered: number
}): boolean =>
  input.chosen ||
  DEVICE_MODELS[input.model].device !== 'webgpu' ||
  input.webgpu === true ||
  input.offered >= 2

/** The picture Janus-Pro makes, in pixels (576 tokens of 16 × 16 → 384 × 384). */
export const DEVICE_IMAGE_SIZE = 384

/** The (square) picture a model of pictures makes, in pixels: SANA-Sprint 1024, LCM and FLUX.2 klein 512, Janus-Pro 384. */
export const imageSizeOf = (id: DeviceModelId): number =>
  DEVICE_MODELS[id].painter === 'sana' ? 1024 : DEVICE_MODELS[id].painter ? 512 : DEVICE_IMAGE_SIZE

/**
 * The longest a picture may take before its worker is stopped (`client.ts`): a bound against a
 * run that never ends, NOT a measurement. Measured 2026-12-06 on this sandbox (4 CPU cores, no
 * GPU): Chromium's SOFTWARE adapter (SwiftShader) made about one image token in 23 s - some 3.7
 * hours a picture, which no person waits for -; the same parts on onnxruntime's native CPU about
 * 3 minutes. A real graphics chip is far faster than the software one; 15 minutes leaves a slow
 * integrated one its time (the first picture also reads 1.5 GB from the cache and compiles its
 * shaders).
 */
export const IMAGE_BOUND_MS = 15 * 60_000

/** The voice of your own on this device: the default model, and what it speaks. */
export const DEVICE_SPEECH_MODEL: DeviceModelId = 'chatterbox'
/** The models that make a voice of your own from a clip, each a separate choice. */
export const DEVICE_CLONE_MODELS: readonly DeviceModelId[] = [
  'chatterbox',
  'chatterbox-turbo',
  'chatterbox-mtl',
]
/** The clone model a setting names - one of the list, else the default (Chatterbox). */
export const deviceCloneModelOf = (chosen: unknown): DeviceModelId =>
  DEVICE_CLONE_MODELS.includes(chosen as DeviceModelId)
    ? (chosen as DeviceModelId)
    : DEVICE_SPEECH_MODEL
/** Chatterbox speaks English only (this checkpoint): any other language is read by the device. */
export const CLONE_LANGUAGES: readonly string[] = ['en']
/** Whether the cloned voice reads in the app's language (`en`, `en-GB`: yes). */
export const cloneSpeaks = (locale: string): boolean =>
  CLONE_LANGUAGES.includes(locale.toLowerCase().split(/[-_]/)[0])
/** The languages a model of your own voice reads (its own list; Chatterbox's: English). */
export const cloneLanguagesOf = (id: DeviceModelId): readonly string[] =>
  DEVICE_MODELS[id].languages ?? CLONE_LANGUAGES
/** Whether a model of your own voice reads a language (`en`, `fr-CA`: by the base language). */
export const cloneSpeaksIn = (id: DeviceModelId, locale: string): boolean =>
  cloneLanguagesOf(id).includes(locale.toLowerCase().split(/[-_]/)[0])
/** Its clip and its voice: 24 kHz mono. */
export const SPEECH_RATE = 24_000
/** At most this much of the clip is given to the speaker (Chatterbox's own example: ~10 s). */
export const CLIP_SECONDS = 10
/** The longest one piece of text may be, for one call (a piece of an answer read aloud). */
export const SPEAK_MAX_CHARS = 600
/**
 * The longest a piece may take before its worker is stopped: a bound, not a measurement. On this
 * sandbox's SOFTWARE adapter (SwiftShader) "Hello there, my friend." (1.4 s of speech) took 48
 * minutes (2026-12-06: 34 speech tokens in 9 minutes, the decoder 39); a real graphics chip is far
 * faster - not measured here. Three minutes and five seconds a character.
 */
export const speakBoundMs = (chars: number): number => 180_000 + Math.max(0, chars) * 5_000

/** The models that read aloud in voices of their own, each a separate choice in Settings → Voice. */
export const DEVICE_TTS_MODELS: readonly DeviceModelId[] = [
  'supertonic-3',
  'kokoro-82m-en',
  'qwen3-tts-0.6b',
  'voxcpm2',
  'kitten-tts-2-mini-en',
  'phonon-31m-en',
]

/** Whether a model of preset voices reads a language (its own list). */
export const ttsSpeaks = (id: DeviceModelId, language: string): boolean =>
  DEVICE_MODELS[id].languages?.includes(language.toLowerCase().split(/[-_]/)[0]) === true

/**
 * The longest one piece may take before its worker is stopped: a bound, not a measurement. On
 * this sandbox's CPU (Node, 4 cores) Supertonic 3 read 4 s of speech in about 2 s, after 3.7 s to
 * load; WebAssembly on one thread is slower. A minute and a half, and a second a character.
 */
export const sayBoundMs = (chars: number): number => 90_000 + Math.max(0, chars) * 1_000
