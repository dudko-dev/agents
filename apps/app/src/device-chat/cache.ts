import { STORAGE } from '../storage.ts'
import { WEBLLM_MODELS } from './catalogue-data.ts'
import type { CatalogueRecord } from './catalogue.ts'

/**
 * The models on this device, read from the page - WITHOUT WebLLM (its 6 MB are the worker's):
 * WebLLM keeps a model's files in Cache Storage, which the worker names under the app's prefix
 * (`gate.ts`). Every cache is checked with `has` first - `open` would make it.
 *
 * A model is DOWNLOADED only by its exact id: the app's own record that THIS model's download
 * ended well (`DEVICE_CACHES.downloads`, written by `markDownloaded` after the worker loaded it)
 * AND its files there now - the weights its `tensor-cache.json` lists and its model library.
 * Files alone are not enough: WebLLM's `-1k` builds share their repository and their library with
 * the 4k build (`gemma-2-2b-it-q4f16_1-MLC-1k`, `Phi-3.5-mini-instruct-q4f16_1-MLC-1k`), and a
 * model counted by its files would put a 1,024-token build in a role the person never downloaded.
 * The record is in Cache Storage with the files: a backup carries neither, "Delete everything"
 * deletes both. `partial`: this model's files began to arrive and its download did not end
 * (what is there is kept: downloading again fetches only the rest).
 */

/** WebLLM's cache scopes, as the worker names them on disk, and the app's record of downloads. */
export const DEVICE_CACHES = {
  model: `${STORAGE.deviceChatModels}webllm/model`,
  config: `${STORAGE.deviceChatModels}webllm/config`,
  wasm: `${STORAGE.deviceChatModels}webllm/wasm`,
  downloads: `${STORAGE.deviceChatModels}downloads`,
} as const

type Caches = Pick<CacheStorage, 'open' | 'has' | 'delete' | 'keys'>

/** Where WebLLM fetches a model's files from: `<repo>/resolve/main/`. */
export const filesBase = (record: Pick<CatalogueRecord, 'repo'>): string =>
  `${record.repo.replace(/(?<!\/)\/+$/, '')}/resolve/main/`

const tensorCacheUrl = (record: CatalogueRecord) => `${filesBase(record)}tensor-cache.json`

/** The key of a model's record of its download: a URL no request is ever made to. */
export const downloadMarkOf = (id: string): string =>
  `https://downloads.invalid/${encodeURIComponent(id)}`

export type DeviceState = 'downloaded' | 'partial'

const urlsOf = async (cs: Caches, name: string): Promise<Set<string>> =>
  (await cs.has(name)) ? new Set((await (await cs.open(name)).keys()).map((r) => r.url)) : new Set()

/** Whether every weight file a model's `tensor-cache.json` lists is in the cache. */
const weightsThere = async (cs: Caches, record: CatalogueRecord, keys: Set<string>) => {
  const json = tensorCacheUrl(record)
  if (!keys.has(json)) return false
  try {
    const body = (await (await (await cs.open(DEVICE_CACHES.model)).match(json))?.json()) as {
      records?: { dataPath?: unknown }[]
    }
    const shards = (body?.records ?? [])
      .map((r) => (typeof r.dataPath === 'string' ? new URL(r.dataPath, json).href : ''))
      .filter(Boolean)
    return shards.length > 0 && shards.every((s) => keys.has(s))
  } catch {
    return false
  }
}

/** Every model of the catalogue that is on the device, whole (by its own record) or in part. */
export const deviceStates = async (cs: Caches | undefined): Promise<Map<string, DeviceState>> => {
  const out = new Map<string, DeviceState>()
  if (!cs || !(await cs.has(DEVICE_CACHES.model))) return out
  const keys = await urlsOf(cs, DEVICE_CACHES.model)
  const marks = await urlsOf(cs, DEVICE_CACHES.downloads)
  const libs = await urlsOf(cs, DEVICE_CACHES.wasm)
  const whole = new Set<string>()
  for (const record of WEBLLM_MODELS) {
    if (!marks.has(downloadMarkOf(record.id))) continue
    if (libs.has(record.lib) && (await weightsThere(cs, record, keys))) {
      whole.add(record.repo)
      out.set(record.id, 'downloaded')
    } else out.set(record.id, 'partial')
  }
  // Begun, not ended: its weights' list is there, and no model of its repository was downloaded
  // whole (then those files are that model's, not a download of this one).
  for (const record of WEBLLM_MODELS) {
    if (out.has(record.id) || whole.has(record.repo)) continue
    if (keys.has(tensorCacheUrl(record))) out.set(record.id, 'partial')
  }
  return out
}

/** The ids of the models downloaded whole. */
export const downloadedModels = async (cs: Caches | undefined): Promise<string[]> =>
  [...(await deviceStates(cs))].filter(([, s]) => s === 'downloaded').map(([id]) => id)

/**
 * Note that THIS model's download ended well (the worker loaded it) and the window it was loaded
 * with (`windowFor`, chosen for this device): `client.ts` calls it. The chat loads it with that
 * window, and the core reads the same (`model.ts`).
 */
export const markDownloaded = async (
  cs: Caches | undefined,
  id: string,
  window?: number,
): Promise<void> => {
  if (!cs) return
  const cache = await cs.open(DEVICE_CACHES.downloads)
  await cache.put(
    new Request(downloadMarkOf(id)),
    new Response(JSON.stringify({ id, ...(window ? { window } : {}) }), {
      headers: { 'content-type': 'application/json' },
    }),
  )
}

/**
 * The window each downloaded model was recorded with (`markDownloaded`); a model downloaded
 * before windows were recorded has none (its window is chosen again: `windowOf`).
 */
export const recordedWindows = async (cs: Caches | undefined): Promise<Map<string, number>> => {
  const out = new Map<string, number>()
  if (!cs || !(await cs.has(DEVICE_CACHES.downloads))) return out
  const cache = await cs.open(DEVICE_CACHES.downloads)
  for (const record of WEBLLM_MODELS) {
    try {
      const body = (await (await cache.match(downloadMarkOf(record.id)))?.json()) as
        { window?: unknown } | undefined
      const w = body?.window
      if (typeof w === 'number' && Number.isInteger(w) && w > 0) out.set(record.id, w)
    } catch {
      /* no record, or not JSON: none recorded */
    }
  }
  return out
}

/**
 * Delete one model: its record, its weights and configuration (everything under its repository)
 * unless another model downloaded here shares that repository, and its model library unless
 * another model downloaded here uses it.
 */
export const deleteDeviceModel = async (
  cs: Caches | undefined,
  record: CatalogueRecord,
): Promise<void> => {
  if (!cs) return
  if (await cs.has(DEVICE_CACHES.downloads))
    await (await cs.open(DEVICE_CACHES.downloads)).delete(downloadMarkOf(record.id))
  const others = [...(await deviceStates(cs))]
    .filter(([id, s]) => id !== record.id && s === 'downloaded')
    .map(([id]) => WEBLLM_MODELS.find((r) => r.id === id)!)
  if (!others.some((r) => r.repo === record.repo)) {
    const base = `${record.repo.replace(/(?<!\/)\/+$/, '')}/`
    for (const name of [DEVICE_CACHES.model, DEVICE_CACHES.config]) {
      if (!(await cs.has(name))) continue
      const cache = await cs.open(name)
      for (const req of await cache.keys()) if (req.url.startsWith(base)) await cache.delete(req)
    }
  }
  if (!others.some((r) => r.lib === record.lib) && (await cs.has(DEVICE_CACHES.wasm)))
    await (await cs.open(DEVICE_CACHES.wasm)).delete(record.lib)
}

/** Every cache of the on-device models (the provider removed, or "Delete everything"). */
export const deleteAllDeviceModels = async (cs: Caches | undefined): Promise<void> => {
  if (!cs) return
  for (const name of await cs.keys())
    if (name.startsWith(STORAGE.deviceChatModels)) await cs.delete(name)
}

/** The page's Cache Storage, where there is one. */
export const pageCaches = (): Caches | undefined =>
  typeof caches === 'undefined' ? undefined : caches

/**
 * Whether the browser promised to keep what this origin stores (`navigator.storage.persist()`,
 * asked after a download): `kept` - until the person deletes it; `may-evict` - it may delete it
 * when the device runs short of space; `unknown` - the browser has no such API.
 */
export type Persistence = 'kept' | 'may-evict' | 'unknown'

export const askPersistence = async (
  storage: { persist?: () => Promise<boolean>; persisted?: () => Promise<boolean> } | undefined,
): Promise<Persistence> => {
  if (!storage || typeof storage.persist !== 'function') return 'unknown'
  try {
    if ((await storage.persisted?.()) === true) return 'kept'
    return (await storage.persist()) ? 'kept' : 'may-evict'
  } catch {
    return 'may-evict'
  }
}
