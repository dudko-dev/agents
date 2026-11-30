/**
 * The models the app can run ON THIS DEVICE (Settings → Memory's "Search by meaning", Settings →
 * Voice's speech to text): what each is, where its files come from, how big they are, under which
 * licence - pure, so Settings shows the size BEFORE anything is downloaded and the tests pin it.
 *
 * Every file comes from Hugging Face at a PINNED commit (`revision`): what was checked is what is
 * downloaded, and a later push to the repository changes nothing here. The sizes are the
 * repositories' own file listings (the HF API's `tree`, checked 2026-11-30), never a guess; the
 * download refuses a file larger than its listed size.
 *
 * They run with transformers.js on onnxruntime-web's WebAssembly build (CPU), in a worker of the
 * app's own (`ondevice.worker.ts`). Not WebGPU: the WebGPU build's WebAssembly is 25.6 MiB, over
 * the 25 MiB a file Cloudflare serves as a static asset - and the app loads its runtime from its
 * own address only, never from a CDN.
 */

/** Where the files are: the host every model file is requested from (redirects to its CDN). */
export const MODEL_HOST = 'https://huggingface.co'

/** The runtime's WebAssembly, served by this site (`/app/assets/`), fetched at the first use. */
export const RUNTIME_BYTES = 14_264_838

export type DeviceModelKind = 'embeddings' | 'transcription'

export interface ModelFile {
  /** The path in the repository. */
  path: string
  /** Its size in bytes, from the repository's listing at `revision`. */
  bytes: number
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
  { path: 'preprocessor_config.json', bytes: 339 },
  { path: 'tokenizer.json', bytes: 2_480_466 },
]

export const DEVICE_MODELS: Record<DeviceModelId, DeviceModel> = {
  /**
   * Embeddings: multilingual (about 100 languages, Russian among them - never an English-only
   * model), 384 dimensions, 12 layers. intfloat's model (MIT), Xenova's ONNX export, the 8-bit
   * weights (118 MB; fp16 is 235 MB, fp32 470 MB). Alternatives checked: Xenova's port of
   * paraphrase-multilingual-MiniLM-L12-v2 is the same size and is a paraphrase model, not one
   * trained for retrieval; bge-m3 is 570 MB at 8 bits - too much for a phone.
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
      { path: 'config.json', bytes: 658 },
      { path: 'tokenizer_config.json', bytes: 443 },
      { path: 'tokenizer.json', bytes: 17_082_730 },
      { path: 'onnx/model_quantized.onnx', bytes: 118_308_185 },
    ],
    dtype: 'q8',
  },
  /**
   * Speech to text, the default: Whisper base, multilingual (never a `.en` model), 8-bit weights
   * (about 80 MB). OpenAI's paper gives it a word error rate of 20.5 % on Russian (FLEURS; 28.8 %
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
      { path: 'config.json', bytes: 2_243 },
      { path: 'generation_config.json', bytes: 3_832 },
      ...WHISPER_TOKENIZER,
      { path: 'tokenizer_config.json', bytes: 282_682 },
      { path: 'onnx/encoder_model_quantized.onnx', bytes: 23_201_314 },
      { path: 'onnx/decoder_model_merged_quantized.onnx', bytes: 53_693_315 },
    ],
    dtype: 'q8',
  },
  /**
   * Speech to text, the better one: Whisper small, 8-bit (about 250 MB, three times base's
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
      { path: 'config.json', bytes: 2_227 },
      { path: 'generation_config.json', bytes: 3_893 },
      ...WHISPER_TOKENIZER,
      { path: 'tokenizer_config.json', bytes: 282_683 },
      { path: 'onnx/encoder_model_quantized.onnx', bytes: 92_326_160 },
      { path: 'onnx/decoder_model_merged_quantized.onnx', bytes: 156_750_845 },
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

/** What the on-device vectors are stored under (as `embeddingKey`: who, which model, the size). */
export const DEVICE_EMBEDDING_KEY = `device|${DEVICE_EMBEDDING_MODEL}|${DEVICE_EMBEDDING_DIMENSIONS}`

/** The bytes a model downloads (its files; the runtime comes from this site, apart). */
export const modelBytes = (id: DeviceModelId): number =>
  DEVICE_MODELS[id].files.reduce((n, f) => n + f.bytes, 0)

/**
 * The address of one of a model's files: `https://huggingface.co/<repo>/resolve/<revision>/<path>`
 * - what the download requests and what the cache keeps it under (transformers.js reads the cache
 * by the same address).
 */
export const modelFileUrl = (id: DeviceModelId, path: string): string => {
  const m = DEVICE_MODELS[id]
  return `${MODEL_HOST}/${m.repo}/resolve/${m.revision}/${path}`
}

/** Every address of a model, in its files' order. */
export const modelUrls = (id: DeviceModelId): string[] =>
  DEVICE_MODELS[id].files.map((f) => modelFileUrl(id, f.path))

/**
 * What the cache keeps a file under: the address transformers.js READS it at - `main`, since
 * 4.3.2 reads the config and the tokenizer at `main` whatever revision it is given. The content
 * is the pinned commit's (`modelFileUrl` is what is downloaded); `main` is only the key's name,
 * and nothing is ever fetched from it (the runtime's `fetch` answers 404 to everything).
 */
export const modelCacheKey = (id: DeviceModelId, path: string): string =>
  `${MODEL_HOST}/${DEVICE_MODELS[id].repo}/resolve/main/${path}`

/** Every cache key of a model, in its files' order. */
export const modelCacheKeys = (id: DeviceModelId): string[] =>
  DEVICE_MODELS[id].files.map((f) => modelCacheKey(id, f.path))

/**
 * e5 needs a prefix on every text: "query: " for what is searched for, "passage: " for what is
 * searched in (its model card: without them it does worse). Any language.
 */
export const e5Input = (purpose: 'document' | 'query', text: string): string =>
  `${purpose === 'query' ? 'query' : 'passage'}: ${text}`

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

/** What a browser can do, as Settings reads it before offering a download. */
export interface DeviceAbility {
  webAssembly: boolean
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
  /** This browser cannot run it at all (no WebAssembly, worker or Cache API). */
  | 'unsupported'
  /** Too big for this device: not offered (Settings says why, before any download). */
  | 'too-big'

/**
 * Whether a model fits this device - said BEFORE the download, never after. The weights and the
 * runtime are in the tab's memory while it runs (about twice the weights at the peak, as they are
 * read and handed to the runtime). On an iPhone, Safari kills a tab over its limit, which it does
 * not publish and which depends on the device: a model over 200 MB is not offered there; the
 * others are, with the warning. Elsewhere a device that says it has 2 GB or less gets the warning
 * for anything over 100 MB and no model over 200 MB.
 */
export const deviceFit = (id: DeviceModelId, ability: DeviceAbility): DeviceFit => {
  if (!ability.webAssembly || !ability.worker || !ability.caches) return 'unsupported'
  const mb = modelBytes(id) / 1_000_000
  const small = ability.memoryGb !== undefined && ability.memoryGb <= 2
  if ((ability.ios || small) && mb > 200) return 'too-big'
  if (ability.ios || (small && mb > 100)) return 'heavy'
  return 'ok'
}

/** The browser's side of `DeviceAbility` (Settings, the page). */
export const browserAbility = (): DeviceAbility => {
  const nav = typeof navigator === 'undefined' ? undefined : navigator
  const memory = (nav as { deviceMemory?: unknown } | undefined)?.deviceMemory
  const ua = nav?.userAgent ?? ''
  return {
    webAssembly: typeof WebAssembly === 'object',
    worker: typeof Worker === 'function',
    caches: typeof caches === 'object',
    ...(typeof memory === 'number' && memory > 0 ? { memoryGb: memory } : {}),
    ios: /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (nav?.maxTouchPoints ?? 0) > 1),
  }
}
