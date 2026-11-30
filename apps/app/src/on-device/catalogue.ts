import type { ModelInfo } from '../providers/types.ts'
import { WEBLLM_MODELS } from './catalogue-data.ts'

/**
 * "On this device": the chat models of WebLLM's catalogue (`catalogue-data.ts`, generated from
 * the installed `@mlc-ai/web-llm`), and the few Settings shows first. Pure.
 *
 * The weights come from Hugging Face (`huggingface.co/mlc-ai/<model>`, which redirects each
 * file to its CDN, `*.hf.co`), the model library - WebAssembly, fetched and instantiated, never a
 * script - from `raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs`. Nothing is fetched
 * before the person said yes (`gate.ts`). What is trusted: those two accounts' files as they are
 * on the day of the download - WebLLM's catalogue pins no hash (`appConfigFor`).
 */

/** One chat model of WebLLM's catalogue, as `scripts/webllm-catalogue.mjs` writes it. */
export interface CatalogueRecord {
  /** WebLLM's model id. */
  id: string
  /** Its Hugging Face repository. */
  repo: string
  /** Its model library (WebAssembly). */
  lib: string
  /** WebLLM's `vram_required_MB`: the GPU memory it takes with `window`. */
  vram: number
  /** WebLLM's `low_resource_required`: made to run on low-end devices (phones). */
  low: boolean
  /** The window WebLLM loads it with, in tokens. */
  window: number
  /** It needs the GPU's 16-bit floats (`shader-f16`). */
  f16: boolean
  /** Bytes of its weights (the library, ~6 MB, and the tokenizer come on top). */
  download: number
}

/**
 * A model's licence: what a person accepts by downloading it. `name` undefined: the app does not
 * name it - the person reads it on the model's card (`url`).
 */
export interface Licence {
  name?: string
  url: string
}

/**
 * A model Settings shows first: one family in two builds - 16-bit floats on the GPU (smaller,
 * faster) when it has `shader-f16`, else 32-bit.
 */
export interface Shortlisted {
  key: string
  label: string
  f16: string
  f32: string
  licence: Licence
}

const APACHE = (repo: string): Licence => ({
  name: 'Apache-2.0',
  url: `https://huggingface.co/${repo}/blob/main/LICENSE`,
})
const APACHE_TEXT: Licence = {
  name: 'Apache-2.0',
  url: 'https://www.apache.org/licenses/LICENSE-2.0',
}
const MIT_TEXT: Licence = { name: 'MIT', url: 'https://opensource.org/license/mit' }
const GEMMA: Licence = { name: 'Gemma Terms of Use', url: 'https://ai.google.dev/gemma/terms' }
const LLAMA = (version: '2' | '3' | '3_1' | '3_2', name: string): Licence => ({
  name,
  url: `https://www.llama.com/llama${version}/license/`,
})

/**
 * The short list (checked 2026-11-30 against WebLLM 0.2.89's catalogue): models that follow
 * instructions, speak many languages and run on common hardware - each small enough for a
 * laptop's integrated GPU. WebLLM marks four as `low_resource_required` (Qwen3 1.7B and 4B,
 * Qwen2.5 1.5B, Llama 3.2 3B): those are what a small GPU is offered (`SMALL_GPU_BUFFER`), and
 * where the browser does not say the device's memory only those up to `UNKNOWN_MEMORY_MB`.
 * Smallest first. Why each (the PR says more):
 * - Qwen3 1.7B: ~1 GB, 2 GB of GPU memory; 119 languages, trained for tool calls; low-resource.
 * - Qwen2.5 1.5B Instruct: ~0.9 GB, 1.6 GB; the smallest that still follows a tool format.
 * - Gemma 2 2B: ~1.5 GB, 1.9 GB; strong for its size in European and Asian languages.
 * - Llama 3.2 3B Instruct: ~1.8 GB, 2.3 GB; Meta's on-device model, eight official languages.
 * - Qwen3 4B: ~2.3 GB, 3.4 GB; the best of the list at instructions, for a laptop.
 * - Phi-3.5 mini: ~2.2 GB, 3.7 GB; Microsoft's, good at reasoning, MIT.
 * Qwen2.5 3B is NOT here: its licence is Qwen's research licence, not Apache (it is under "Show all").
 */
export const SHORTLIST: readonly Shortlisted[] = [
  {
    key: 'qwen3-1.7b',
    label: 'Qwen3 1.7B',
    f16: 'Qwen3-1.7B-q4f16_1-MLC',
    f32: 'Qwen3-1.7B-q4f32_1-MLC',
    licence: APACHE('Qwen/Qwen3-1.7B'),
  },
  {
    key: 'qwen2.5-1.5b',
    label: 'Qwen2.5 1.5B Instruct',
    f16: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
    f32: 'Qwen2.5-1.5B-Instruct-q4f32_1-MLC',
    licence: APACHE('Qwen/Qwen2.5-1.5B-Instruct'),
  },
  {
    key: 'gemma-2-2b',
    label: 'Gemma 2 2B',
    f16: 'gemma-2-2b-it-q4f16_1-MLC',
    f32: 'gemma-2-2b-it-q4f32_1-MLC',
    licence: GEMMA,
  },
  {
    key: 'llama-3.2-3b',
    label: 'Llama 3.2 3B Instruct',
    f16: 'Llama-3.2-3B-Instruct-q4f16_1-MLC',
    f32: 'Llama-3.2-3B-Instruct-q4f32_1-MLC',
    licence: LLAMA('3_2', 'Llama 3.2 Community License'),
  },
  {
    key: 'qwen3-4b',
    label: 'Qwen3 4B',
    f16: 'Qwen3-4B-q4f16_1-MLC',
    f32: 'Qwen3-4B-q4f32_1-MLC',
    licence: APACHE('Qwen/Qwen3-4B'),
  },
  {
    key: 'phi-3.5-mini',
    label: 'Phi-3.5 mini',
    f16: 'Phi-3.5-mini-instruct-q4f16_1-MLC',
    f32: 'Phi-3.5-mini-instruct-q4f32_1-MLC',
    licence: {
      name: 'MIT',
      url: 'https://huggingface.co/microsoft/Phi-3.5-mini-instruct/blob/main/LICENSE',
    },
  },
]

/**
 * The licence of every other model, by its family - as recalled from the upstream model cards
 * (2026-11-30, NOT read again here: no request to the model hosts from this code's tests or its
 * author's session). A family not listed, or one whose licence was not certain, names none: the
 * consent then links the model's card and says to read it there (`device.licenceOnCard`).
 * Qwen2.5 3B and Qwen2.5 Coder 3B are NOT Apache: the Qwen Research License, non-commercial.
 */
export const FAMILY_LICENCES: readonly (readonly [RegExp, Licence])[] = [
  [/^Llama-3\.2-/, LLAMA('3_2', 'Llama 3.2 Community License')],
  [/^Hermes-3-Llama-3\.2-/, LLAMA('3_2', 'Llama 3.2 Community License')],
  [/^Llama-3\.1-/, LLAMA('3_1', 'Llama 3.1 Community License')],
  [/^Hermes-3-Llama-3\.1-/, LLAMA('3_1', 'Llama 3.1 Community License')],
  [/^Llama-3-/, LLAMA('3', 'Meta Llama 3 Community License')],
  [/^Hermes-2-(Pro|Theta)-Llama-3-/, LLAMA('3', 'Meta Llama 3 Community License')],
  [/^Llama-2-/, LLAMA('2', 'Llama 2 Community License')],
  [
    /^Qwen2\.5-(Coder-)?3B-/,
    {
      name: 'Qwen Research License (non-commercial)',
      url: 'https://huggingface.co/Qwen/Qwen2.5-3B-Instruct/blob/main/LICENSE',
    },
  ],
  [/^Qwen3-/, APACHE_TEXT],
  [/^Qwen2\.5-(Coder-|Math-)?(0\.5B|1\.5B|7B)-/, APACHE_TEXT],
  [/^Qwen2-(0\.5B|1\.5B|7B)-Instruct-/, APACHE_TEXT],
  [/^gemma-2(b)?-/, GEMMA],
  [/^(Phi-3-mini|Phi-3\.5-mini|Phi-4-mini|phi-2|phi-1_5)-/, MIT_TEXT],
  [/^Mistral-7B-Instruct-v0\.[23]-/, APACHE_TEXT],
  [/^(Open|Neural)Hermes-2\.5-Mistral-7B-/, APACHE_TEXT],
  [/^Hermes-2-Pro-Mistral-7B-/, APACHE_TEXT],
  [/^SmolLM[23]-/, APACHE_TEXT],
  [/^TinyLlama-/, APACHE_TEXT],
  [/^RedPajama-INCITE-/, APACHE_TEXT],
  [/^OLMo-2-/, APACHE_TEXT],
]

/** The hosts a download may start at: the weights' and the model library's. */
export const DOWNLOAD_HOSTS = ['huggingface.co', 'raw.githubusercontent.com'] as const

/** What the browser's GPU offers, read through WebGPU (`gpu.ts`) - never the user agent. */
export interface GpuInfo {
  /** `shader-f16`. */
  f16: boolean
  /** The adapter's `maxBufferSize`, bytes. */
  maxBufferSize: number
  /** `navigator.deviceMemory` in MB where the browser says (Chrome: at most 8 GB). */
  memoryMB?: number
}

/**
 * Below this `maxBufferSize` the GPU is a phone's or a small integrated one: only WebLLM's
 * low-resource models are offered there.
 */
export const SMALL_GPU_BUFFER = 1024 * 1024 * 1024

/**
 * Where the browser does not say how much memory the device has (`navigator.deviceMemory`:
 * Safari - every iPhone and iPad -, Firefox), unknown is NOT enough: only a model that takes at
 * most this much of the GPU's memory is offered. 2 GiB: the short list's three smallest (1.6-2.0
 * GB) - a browser tab on a phone gets far less than the phone's memory, and nothing here says
 * how much (a judgement, not measured).
 */
export const UNKNOWN_MEMORY_MB = 2048

/**
 * Whether the device can run a model: yes; not without 16-bit floats; not enough memory; or the
 * browser does not say how much memory there is and the model is over `UNKNOWN_MEMORY_MB`.
 */
export type Fit = 'ok' | 'f16' | 'memory' | 'unknown-memory'

export const fitOf = (record: CatalogueRecord, gpu: GpuInfo): Fit => {
  if (record.f16 && !gpu.f16) return 'f16'
  if (!record.low && gpu.maxBufferSize < SMALL_GPU_BUFFER) return 'memory'
  if (gpu.memoryMB === undefined) return record.vram > UNKNOWN_MEMORY_MB ? 'unknown-memory' : 'ok'
  // The browser's memory: the model may take at most half of it.
  if (record.vram > gpu.memoryMB / 2) return 'memory'
  return 'ok'
}

const BY_ID = new Map(WEBLLM_MODELS.map((r) => [r.id, r]))

/** A model of the catalogue by id, or undefined. */
export const recordOf = (id: string): CatalogueRecord | undefined => BY_ID.get(id)

/** The build of a short-listed model for this GPU: 16-bit with `shader-f16`, else 32-bit. */
export const variantOf = (pick: Shortlisted, gpu: GpuInfo): CatalogueRecord =>
  recordOf(gpu.f16 ? pick.f16 : pick.f32)!

/** A row of Settings' list: the model, the build for this device, whether it runs here. */
export interface CatalogueRow {
  record: CatalogueRecord
  label: string
  licence?: Licence
  fit: Fit
}

/** The short list for this GPU, in its order. */
export const shortlistRows = (gpu: GpuInfo): CatalogueRow[] =>
  SHORTLIST.map((pick) => {
    const record = variantOf(pick, gpu)
    return { record, label: pick.label, licence: pick.licence, fit: fitOf(record, gpu) }
  })

/** Every build of a short-listed model (both builds are "the short list", never under Show all). */
const SHORT_IDS = new Set(SHORTLIST.flatMap((p) => [p.f16, p.f32]))

/**
 * "Show all": the rest of the catalogue, those that run here first, then by memory. A model
 * without 16-bit floats where a 32-bit build of it exists is left out on a GPU that has none (the
 * other build is in the list).
 */
export const otherRows = (gpu: GpuInfo): CatalogueRow[] =>
  WEBLLM_MODELS.filter((r) => !SHORT_IDS.has(r.id))
    .map((record) => ({ record, label: record.id, fit: fitOf(record, gpu) }))
    .sort(
      (a, b) =>
        Number(a.fit !== 'ok') - Number(b.fit !== 'ok') ||
        a.record.vram - b.record.vram ||
        a.record.id.localeCompare(b.record.id),
    )

/** What a person reads for a model: the short list's name, else WebLLM's id. */
export const labelOf = (id: string): string => {
  const pick = SHORTLIST.find((p) => p.f16 === id || p.f32 === id)
  return pick ? pick.label : id
}

/**
 * The licence of a model: the short list's, else its family's (`FAMILY_LICENCES`), else none named -
 * its model card (the repository's page) says it.
 */
export const licenceOf = (record: CatalogueRecord): Licence =>
  SHORTLIST.find((p) => p.f16 === record.id || p.f32 === record.id)?.licence ??
  FAMILY_LICENCES.find(([re]) => re.test(record.id))?.[1] ?? { url: record.repo }

/**
 * The provider's listing: the models downloaded on this device - a run never downloads one.
 * None has native tool calls (`tools: false`): a run with one of them in a role is prompted
 * throughout (`runFacts().prompted`, the core's prompted JSON - small models are unreliable at
 * function calling), and Auto across providers gives them a role only when nothing with native
 * tool calls is connected (`rank.ts`' `native`). None reads images.
 */
export const deviceModels = (downloaded: readonly string[]): ModelInfo[] =>
  downloaded.flatMap((id) => {
    const r = recordOf(id)
    return r
      ? [{ id, label: labelOf(id), contextWindow: r.window, tools: false, vision: false }]
      : []
  })

/**
 * The app config the worker loads a model with: the ONE record of the shipped catalogue the page
 * named, as WebLLM ships it - nothing from storage or a message decides a URL - and the Cache API
 * as its store, which the worker's guarded, namespaced `caches` serve (`gate.ts`): with
 * IndexedDB or OPFS WebLLM would keep the files where "Delete everything" and the cache names do
 * not reach. Throws for an id the catalogue does not have.
 */
export const appConfigFor = <R extends { model_id: string }>(
  id: string,
  prebuilt: { model_list: R[] },
): { model_list: R[]; cacheBackend: 'cache' } => {
  const record = recordOf(id) ? prebuilt.model_list.find((r) => r.model_id === id) : undefined
  if (!record) throw new Error('not a model of the catalogue')
  return { model_list: [record], cacheBackend: 'cache' }
}

/** Bytes as a person reads them: "1.8 GB", "870 MB". */
export const sizeText = (bytes: number): string =>
  bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`

/** WebLLM's memory figure (MB) as a person reads it. */
export const memoryText = (mb: number): string => sizeText(mb * 1e6)
