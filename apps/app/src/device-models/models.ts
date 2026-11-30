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
 * They run with transformers.js on onnxruntime-web's WebAssembly build (CPU), in a worker of the
 * app's own (`device-models.worker.ts`). Not WebGPU: the WebGPU build's WebAssembly is 25.6 MiB, over
 * the 25 MiB a file Cloudflare serves as a static asset - and the app loads its runtime from its
 * own address only, never from a CDN.
 */

/** Where the files are: the host every model file is requested from (redirects to its CDN). */
export const MODEL_HOST = 'https://huggingface.co'

/**
 * Sizes are said as the app says every size (`formatBytes`): a "MB" is 1,048,576 bytes - as Chrome's
 * and Firefox's storage pages count them (Safari's settings count by thousands, so there the same
 * files read about 5 % larger). 129.1 MB here is 135,392,016 bytes.
 */
export const MB = 1_048_576

/**
 * The runtime, served by this site (`/app/assets/`) and fetched at the first use: the worker
 * (13,572 bytes), transformers.js with onnxruntime-web's JavaScript (537,610) and its WebAssembly
 * (14,264,838) - 14.1 MB, what the consent says. The build fails when the files it makes are more
 * than 1 % away from this (`vite.config.ts`), so the consent never says a stale size.
 */
export const RUNTIME_BYTES = 14_816_020

export type DeviceModelKind = 'embeddings' | 'transcription'

export interface ModelFile {
  /** The path in the repository. */
  path: string
  /** Its size in bytes, from the repository's listing at `revision`. */
  bytes: number
  /** Its SHA-256 (64 lowercase hex digits) at `revision`. */
  sha256: string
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
  /** transformers.js's `dtype` for these files (`q8`: the `*_quantized.onnx` weights). */
  dtype: 'q8'
}

export const DEVICE_MODEL_IDS = ['multilingual-e5-small', 'whisper-base', 'whisper-small'] as const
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
  },
}

/** The embedding model (one is offered) and the default speech-to-text model. */
export const DEVICE_EMBEDDING_MODEL: DeviceModelId = 'multilingual-e5-small'
export const DEFAULT_DEVICE_STT: DeviceModelId = 'whisper-base'
export const DEVICE_STT_MODELS: readonly DeviceModelId[] = ['whisper-base', 'whisper-small']

/** The e5 model's vectors: 384 numbers. */
export const DEVICE_EMBEDDING_DIMENSIONS = 384

/**
 * What a model's vectors are stored under (as `embeddingKey`: who, which model, the size) - WITH
 * the commit: vectors of another revision of the model are another model's, so a catalogue bump
 * clears them and everything is embedded again.
 */
export const deviceEmbeddingKey = (m: Pick<DeviceModel, 'id' | 'revision'>): string =>
  `device|${m.id}@${m.revision}|${DEVICE_EMBEDDING_DIMENSIONS}`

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
  const m = modelOf(id)
  return `${MODEL_HOST}/${m.repo}/resolve/${m.revision}/${path}`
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
export const transcribeBoundMs = (id: DeviceModelId, seconds: number): number =>
  60_000 + Math.max(0, seconds) * (id === 'whisper-small' ? 8_000 : 3_000)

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
}

export type DeviceFit =
  /** It runs here. */
  | 'ok'
  /** It runs, but it is big for this device: Settings says so before the download. */
  | 'heavy'
  /** This browser cannot run it at all (no WebAssembly with SIMD, worker or Cache API). */
  | 'unsupported'
  /** Too big for this device: not offered (Settings says why, before any download). */
  | 'too-big'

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
  const mb = modelBytes(id) / MB
  const small = ability.memoryGb !== undefined && ability.memoryGb <= 2
  if ((ability.ios || small) && mb > RESIDENT_LIMIT_MB) return 'too-big'
  if (ability.ios || (small && mb > 100)) return 'heavy'
  return 'ok'
}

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
