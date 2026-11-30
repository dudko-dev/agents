import type { ModelInfo } from '../providers/types.ts'
import { WEBLLM_MODELS } from './catalogue-data.ts'

/**
 * "On this device": the chat models of WebLLM's catalogue (`catalogue-data.ts`, generated from
 * the installed `@mlc-ai/web-llm`), and the few Settings shows first. Pure.
 *
 * The weights come from Hugging Face (`huggingface.co/mlc-ai/<model>`, which redirects each
 * file to its CDN, `*.hf.co`), the model library - WebAssembly, fetched and instantiated, never a
 * script - from `raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs`. Nothing is fetched
 * before the person said yes (`gate.ts`).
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

/** A model's licence: what a person accepts by downloading it. */
export interface Licence {
  name: string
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

/**
 * The short list (checked 2026-11-30 against WebLLM 0.2.89's catalogue): models that follow
 * instructions, speak many languages and run on common hardware - each small enough for a
 * laptop's integrated GPU, the first two for a phone (WebLLM's `low_resource_required`). Smallest
 * first. Why each (the PR says more):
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
    licence: { name: 'Gemma Terms of Use', url: 'https://ai.google.dev/gemma/terms' },
  },
  {
    key: 'llama-3.2-3b',
    label: 'Llama 3.2 3B Instruct',
    f16: 'Llama-3.2-3B-Instruct-q4f16_1-MLC',
    f32: 'Llama-3.2-3B-Instruct-q4f32_1-MLC',
    licence: {
      name: 'Llama 3.2 Community License',
      url: 'https://www.llama.com/llama3_2/license/',
    },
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

/** Whether the device can run a model: yes, not without 16-bit floats, not enough memory. */
export type Fit = 'ok' | 'f16' | 'memory'

export const fitOf = (record: CatalogueRecord, gpu: GpuInfo): Fit => {
  if (record.f16 && !gpu.f16) return 'f16'
  if (!record.low && gpu.maxBufferSize < SMALL_GPU_BUFFER) return 'memory'
  // The browser's memory, where it says: the model may take at most half of it.
  if (gpu.memoryMB !== undefined && record.vram > gpu.memoryMB / 2) return 'memory'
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

/** The licence of a model: the short list's, else its Hugging Face page (its card names it). */
export const licenceOf = (record: CatalogueRecord): Licence =>
  SHORTLIST.find((p) => p.f16 === record.id || p.f32 === record.id)?.licence ?? {
    name: record.repo.replace(/^https:\/\/huggingface\.co\//, ''),
    url: record.repo,
  }

/**
 * The provider's listing: the models downloaded on this device - a run never downloads one.
 * Every one calls tools through the core's prompted mode (`selectToolMode` → `prompted` for the
 * `web-llm` provider); none reads images.
 */
export const localModels = (downloaded: readonly string[]): ModelInfo[] =>
  downloaded.flatMap((id) => {
    const r = recordOf(id)
    return r
      ? [{ id, label: labelOf(id), contextWindow: r.window, tools: true, vision: false }]
      : []
  })

/** Bytes as a person reads them: "1.8 GB", "870 MB". */
export const sizeText = (bytes: number): string =>
  bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`

/** WebLLM's memory figure (MB) as a person reads it. */
export const memoryText = (mb: number): string => sizeText(mb * 1e6)
