import type { CatalogueRecord } from './catalogue.ts'

/**
 * The guards of the on-device model's Web Worker (`device-chat.worker.ts`), pure so that each is tested:
 *
 * - `guardFetch`: WebLLM fetches its files with the worker's global `fetch`. The worker replaces
 *   it with this one, CLOSED from the start: nothing at all leaves the worker until the page says
 *   the person agreed to download ONE model (`allow`), and then only GET / HEAD requests to that
 *   model's own Hugging Face repository and its model library's exact URL; when the download is
 *   over (`close`) it refuses everything again. Loading a downloaded model for a chat is done with
 *   the gate closed: a file missing from the cache is refused, never fetched behind the person's
 *   back (a few GB on their connection).
 * - `namespacedCaches`: WebLLM keeps the files in Cache Storage under fixed names
 *   (`webllm/model`, `webllm/config`, `webllm/wasm`). The origin is shared with the demo at
 *   /demo/, so the worker's `caches` is replaced by this view, which prefixes every name with the
 *   app's own (`STORAGE.deviceChatModels`): the app's models are its own, "Delete everything" finds
 *   them, and the demo's are never touched. Its caches' `add` goes through the guarded `fetch` too
 *   (`guardedCache`).
 */

export class DownloadGateError extends Error {
  readonly reason: 'closed' | 'refused'
  constructor(reason: 'closed' | 'refused') {
    super(
      reason === 'closed'
        ? 'on-device model: nothing may be downloaded without the person’s yes'
        : 'on-device model: a request outside the model’s files was refused',
    )
    this.name = 'DownloadGateError'
    this.reason = reason
  }
}

export interface DownloadGate {
  /** The person agreed to download this model: its files may be fetched until `close`. */
  allow: (record: Pick<CatalogueRecord, 'repo' | 'lib'>) => void
  close: () => void
  readonly open: boolean
}

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

const urlOf = (input: RequestInfo | URL): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url

const methodOf = (input: RequestInfo | URL, init?: RequestInit): string =>
  (init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET'))
    .toString()
    .toUpperCase()

/** The worker's `fetch`, closed until `allow` (see above). */
export const guardFetch = (real: FetchLike): { fetch: FetchLike; gate: DownloadGate } => {
  let allowed: { repo: string; lib: string } | undefined
  const gate: DownloadGate = {
    allow: (record) => {
      allowed = { repo: record.repo, lib: record.lib }
    },
    close: () => {
      allowed = undefined
    },
    get open() {
      return allowed !== undefined
    },
  }
  const fetch: FetchLike = async (input, init) => {
    if (!allowed) throw new DownloadGateError('closed')
    let url: URL
    try {
      url = new URL(urlOf(input))
    } catch {
      throw new DownloadGateError('refused')
    }
    const method = methodOf(input, init)
    const href = url.href
    const inRepo =
      url.protocol === 'https:' &&
      url.hostname === 'huggingface.co' &&
      href.startsWith(`${allowed.repo}/`)
    const isLib = url.protocol === 'https:' && href === allowed.lib
    // A URL with a user or password never matches: its href carries them before the host.
    if ((method !== 'GET' && method !== 'HEAD') || !(inRepo || isLib)) {
      throw new DownloadGateError('refused')
    }
    // No credentials or referrer: these are public files.
    return real(input, { ...init, credentials: 'omit', referrerPolicy: 'no-referrer' })
  }
  return { fetch, gate }
}

type CacheStorageLike = Pick<CacheStorage, 'open' | 'has' | 'delete' | 'keys' | 'match'>

/**
 * A cache whose `add` / `addAll` fetch through `fetch` (the guarded one): the browser's own
 * `Cache.add` makes its request without the global `fetch`, and WebLLM stores the weights with it
 * - so without this the gate would not see the download at all.
 */
export const guardedCache = (cache: Cache, fetch: FetchLike): Cache => {
  const add = async (request: RequestInfo | URL) => {
    const req = request instanceof Request ? request : new Request(urlOf(request))
    const res = await fetch(req)
    if (!res.ok) throw new TypeError(`on-device model: ${res.status} for a model file`)
    await cache.put(req, res)
  }
  return {
    add,
    addAll: async (requests: RequestInfo[]) => {
      for (const r of requests) await add(r)
    },
    put: (req, res) => cache.put(req, res),
    match: (req, options) => cache.match(req, options),
    matchAll: (req, options) => cache.matchAll(req, options),
    delete: (req, options) => cache.delete(req, options),
    keys: (req, options) => cache.keys(req, options),
  } as Cache
}

/** A view of Cache Storage whose names are all under `prefix`, its caches fetching through `fetch`. */
export const namespacedCaches = (
  real: CacheStorageLike,
  prefix: string,
  fetch: FetchLike,
): CacheStorageLike => ({
  open: async (name) => guardedCache(await real.open(prefix + name), fetch),
  has: (name) => real.has(prefix + name),
  delete: (name) => real.delete(prefix + name),
  keys: async () =>
    (await real.keys()).filter((n) => n.startsWith(prefix)).map((n) => n.slice(prefix.length)),
  // A match across every cache would read the demo's too: only the app's.
  match: async (request, options) => {
    for (const name of await real.keys()) {
      if (!name.startsWith(prefix)) continue
      const hit = await (await real.open(name)).match(request, options)
      if (hit) return hit
    }
    return undefined
  },
})
