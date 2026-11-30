import { STORAGE } from '../storage.ts'
import { WEBLLM_MODELS } from './catalogue-data.ts'
import type { CatalogueRecord } from './catalogue.ts'

/**
 * The models on this device, read from the page - WITHOUT WebLLM (its 6 MB are the worker's):
 * WebLLM keeps a model's files in Cache Storage, which the worker names under the app's prefix
 * (`gate.ts`). A model is downloaded when its `tensor-cache.json` and every weight file it lists
 * are there; `partial` when the download stopped part way (what is there is kept: downloading
 * again fetches only the rest). Every cache is checked with `has` first - `open` would make it.
 */

/** WebLLM's cache scopes, as the worker names them on disk. */
export const LOCAL_CACHES = {
  model: `${STORAGE.localModels}webllm/model`,
  config: `${STORAGE.localModels}webllm/config`,
  wasm: `${STORAGE.localModels}webllm/wasm`,
} as const

type Caches = Pick<CacheStorage, 'open' | 'has' | 'delete' | 'keys'>

/** Where WebLLM fetches a model's files from: `<repo>/resolve/main/`. */
export const filesBase = (record: Pick<CatalogueRecord, 'repo'>): string =>
  `${record.repo.replace(/\/+$/, '')}/resolve/main/`

const tensorCacheUrl = (record: CatalogueRecord) => `${filesBase(record)}tensor-cache.json`

export type LocalState = 'downloaded' | 'partial'

/** Every model of the catalogue that is on the device, whole or in part. */
export const localStates = async (cs: Caches | undefined): Promise<Map<string, LocalState>> => {
  const out = new Map<string, LocalState>()
  if (!cs || !(await cs.has(LOCAL_CACHES.model))) return out
  const cache = await cs.open(LOCAL_CACHES.model)
  const keys = new Set((await cache.keys()).map((r) => r.url))
  for (const record of WEBLLM_MODELS) {
    const json = tensorCacheUrl(record)
    if (!keys.has(json)) continue
    let shards: string[] = []
    try {
      const body = (await (await cache.match(json))?.json()) as {
        records?: { dataPath?: unknown }[]
      }
      shards = (body?.records ?? [])
        .map((r) => (typeof r.dataPath === 'string' ? new URL(r.dataPath, json).href : ''))
        .filter(Boolean)
    } catch {
      shards = []
    }
    out.set(
      record.id,
      shards.length > 0 && shards.every((s) => keys.has(s)) ? 'downloaded' : 'partial',
    )
  }
  return out
}

/** The ids of the models downloaded whole. */
export const downloadedModels = async (cs: Caches | undefined): Promise<string[]> =>
  [...(await localStates(cs))].filter(([, s]) => s === 'downloaded').map(([id]) => id)

/**
 * Delete one model's files: its weights and configuration (everything under its repository) and
 * its model library - unless another model on the device uses the same one.
 */
export const deleteLocalModel = async (
  cs: Caches | undefined,
  record: CatalogueRecord,
): Promise<void> => {
  if (!cs) return
  const base = `${record.repo.replace(/\/+$/, '')}/`
  for (const name of [LOCAL_CACHES.model, LOCAL_CACHES.config]) {
    if (!(await cs.has(name))) continue
    const cache = await cs.open(name)
    for (const req of await cache.keys()) if (req.url.startsWith(base)) await cache.delete(req)
  }
  if (await cs.has(LOCAL_CACHES.wasm)) {
    const states = await localStates(cs)
    const shared = WEBLLM_MODELS.some(
      (r) => r.id !== record.id && r.lib === record.lib && states.has(r.id),
    )
    if (!shared) await (await cs.open(LOCAL_CACHES.wasm)).delete(record.lib)
  }
}

/** Every cache of the local models (the provider removed, or "Delete everything"). */
export const deleteAllLocalModels = async (cs: Caches | undefined): Promise<void> => {
  if (!cs) return
  for (const name of await cs.keys())
    if (name.startsWith(STORAGE.localModels)) await cs.delete(name)
}

/** The page's Cache Storage, where there is one. */
export const pageCaches = (): Caches | undefined =>
  typeof caches === 'undefined' ? undefined : caches
