// The code index's model ON THIS DEVICE (`dudkoAgent.codeIndex.provider: "device"`): which model,
// where its files come from, how big they are - pure, so the consent names the size BEFORE
// anything is downloaded and the tests pin it.
//
// A DELIBERATE COPY of the e5 entry of the app's catalogue (`apps/app/src/device-models/models.ts`:
// `MODEL_HOST`, `MB`, the `multilingual-e5-small` entry, `modelBytes`, `modelFileUrl`, `e5Input`,
// `E5_WINDOW`) - the app is browser code this package cannot import. CHANGE BOTH: a new revision,
// size or hash goes into both files in the same pull request (`tests/device-catalog.test.ts` reads
// the app's file and fails when they differ).
//
// Every file comes from Hugging Face at a PINNED commit (`revision`): what was checked is what is
// downloaded. `bytes` and `sha256` are the repository's own at that commit; a file is kept only
// when it is exactly that many bytes with exactly that hash (`download.ts`).

/** Where the files are: the host every model file is requested from (redirects to its CDN). */
export const MODEL_HOST = 'https://huggingface.co'

/** A "MB" is 1,048,576 bytes, as the app says every size: 129.1 MB here is 135,392,016 bytes. */
export const MB = 1_048_576

export interface ModelFile {
  /** The path in the repository. */
  path: string
  /** Its size in bytes, from the repository's listing at `revision`. */
  bytes: number
  /** Its SHA-256 (64 lowercase hex digits) at `revision`. */
  sha256: string
}

export interface DeviceModel {
  id: string
  label: string
  /** The Hugging Face repository and the commit the files are taken from. */
  repo: string
  revision: string
  /** The weights' licence (the model card's), named on the site's terms page too. */
  license: string
  licenseUrl: string
  /** Every file downloaded - exactly what the worker loads, nothing else. */
  files: readonly ModelFile[]
}

/**
 * Embeddings: multilingual (about 100 languages), 384 dimensions, 12 layers. intfloat's model
 * (MIT), Xenova's ONNX export, the 8-bit weights.
 */
export const E5_MODEL: DeviceModel = {
  id: 'multilingual-e5-small',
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
}

/** The e5 model's vectors: 384 numbers. */
export const E5_DIMENSIONS = 384

/** The bytes a model downloads (its files; the runtime is in the extension). */
export const modelBytes = (m: DeviceModel): number => m.files.reduce((n, f) => n + f.bytes, 0)

/** "129.1 MB" - the size the consent names, as the app says it. */
export const modelMegabytes = (m: DeviceModel): string => `${(modelBytes(m) / MB).toFixed(1)} MB`

/** `https://huggingface.co/<repo>/resolve/<revision>/<path>` - what the download requests. */
export const modelFileUrl = (m: DeviceModel, path: string): string =>
  `${MODEL_HOST}/${m.repo}/resolve/${m.revision}/${path}`

/**
 * e5 needs a prefix on every text: "query: " for what is searched for, "passage: " for what is
 * searched in (its model card: without them it does worse).
 */
export const e5Input = (purpose: 'document' | 'query', text: string): string =>
  `${purpose === 'query' ? 'query' : 'passage'}: ${text}`

/**
 * How much text one e5 input may carry so that NOTHING of it is cut (the model reads 512 tokens):
 * 1,000 characters AND 480 tokens by the core's estimate (`estimateTokens`, which errs high), 32
 * left for the prefix and the special tokens. The app measured it (`models.ts`'s `E5_WINDOW`).
 */
export const E5_WINDOW = { maxChars: 1_000, maxEstimatedTokens: 480 } as const

/** The model's own bound: an input over it is cut (a last guard; `splitForWindow` keeps under it). */
export const E5_MAX_TOKENS = 512
